import { z } from 'zod'
import { db } from '@/lib/db'
import { handler, ok, fail, authorize, authorizeRead, AppError, scopeParticipantId } from '@/lib/api'
import { getCaller } from '@/lib/auth'
import { AIRLINE_PREFIX, buildAwbNumber } from '@/lib/cargo/awb'
import { calculateChargeableWeight, rateShipment, type RateEntry } from '@/lib/cargo/rating-engine'
import { buildFwbMessage } from '@/lib/cargo/cimp'
import { getProtocolMode, wantsOneRecord, channelFor, syncAwbToOneRecord } from '@/lib/cargo/protocol'
import { validateDgrDetails } from '@/lib/cargo/notoc'
import { createWithUniqueRef } from '@/lib/refs'

const issueSchema = z
  .object({
    bookingId: z.string().optional(),
    agentId: z.string().optional().nullable(),
    origin: z.string().length(3).optional(),
    destination: z.string().length(3).optional(),
    shipperName: z.string().default(''),
    shipperAddress: z.string().default(''),
    consigneeName: z.string().default(''),
    consigneeAddress: z.string().default(''),
    // email notification routing (shipper / consignee status mails)
    shipperEmail: z.string().max(120).default(''),
    consigneeEmail: z.string().max(120).default(''),
    notifyShipper: z.boolean().default(false),
    notifyConsignee: z.boolean().default(false),
    handlingInfo: z.string().default(''),
    pieces: z.number().int().positive().optional(),
    grossWeightKg: z.number().positive().optional(),
    volumeM3: z.number().nonnegative().optional(),
    commodityCode: z.string().optional(),
    commodityDescription: z.string().optional(),
    declaredValueCarriage: z.number().nonnegative().default(0),
    insuranceValue: z.number().nonnegative().default(0),
    paymentTerms: z.enum(['PREPAID', 'COLLECT']).optional(),
    isNeutral: z.boolean().default(false),
  })
  .refine((b) => b.bookingId || (b.origin && b.destination && b.pieces && b.grossWeightKg), {
    message: 'Either bookingId or full AWB data (origin, destination, pieces, grossWeightKg) is required',
  })

/** GET /api/awb · list AWBs. AGENT callers only see their own AWBs (P-06). */
export async function GET(req: Request) {
  return handler(async () => {
    const caller = authorizeRead(req, 'awb.read')
    const url = new URL(req.url)
    const status = url.searchParams.get('status')
    const q = url.searchParams.get('q')
    // dest: import-processing filter — AWBs inbound at the caller's station
    // (Import AWB screen · server-side filter, not client-side).
    const dest = url.searchParams.get('dest')?.toUpperCase()
    if (dest && !/^[A-Z]{3}$/.test(dest)) return fail('dest must be a 3-letter IATA station', 422)
    const awbs = await db.awb.findMany({
      where: {
        ...(status ? { status } : {}),
        ...(dest ? { destination: dest } : {}),
        ...(q ? { OR: [{ number: { contains: q } }, { consigneeName: { contains: q } }, { shipperName: { contains: q } }] } : {}),
        ...(caller.role === 'AGENT' ? { agentId: caller.participantId } : {}),
      },
      include: {
        agent: { select: { code: true, name: true } },
        booking: { select: { reference: true } },
        _count: { select: { statusEvents: true, houseAwbs: true, discrepancies: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 200,
    })
    return ok({ awbs })
  })
}

/**
 * POST /api/awb · issue an Air Waybill.
 * 1. Reserve the next serial from AWB stock
 * 2. Rate the shipment through the rating engine (M/N/Q + rating-up)
 * 3. Persist the AWB with the full rating audit trail
 * 4. Emit FWB (e-AWB) message + BKD status event
 */
export async function POST(req: Request) {
  return handler(async () => {
    authorize(req, 'awb.create')
    const body = issueSchema.parse(await req.json())

    let source = {
      origin: body.origin ?? '',
      destination: body.destination ?? '',
      pieces: body.pieces ?? 0,
      grossWeightKg: body.grossWeightKg ?? 0,
      volumeM3: body.volumeM3 ?? 0,
      commodityCode: body.commodityCode ?? 'GEN',
      commodityDescription: body.commodityDescription ?? '',
      paymentTerms: (body.paymentTerms ?? 'PREPAID') as 'PREPAID' | 'COLLECT',
      agentId: body.agentId ?? null as string | null,
      bookingId: null as string | null,
      isDgr: false,
      dgrDetails: null as string | null,
      specialHandlingCodes: '',
    }

    const caller = getCaller(req)
    if (body.bookingId) {
      const booking = await db.booking.findUnique({ where: { id: body.bookingId }, include: { participant: true } })
      if (!booking) throw new AppError('Booking not found', 404)
      if (caller.role === 'AGENT' && booking.participantId !== caller.participantId) {
        throw new AppError('Forbidden: you can only issue AWBs for your own bookings', 403)
      }
      if (booking.awbId) throw new Error(`AWB already issued for booking ${booking.reference}`)
      if (booking.status !== 'CONFIRMED') throw new Error(`Booking must be CONFIRMED before AWB issuance (current: ${booking.status})`)
      source = {
        origin: booking.origin,
        destination: booking.destination,
        pieces: booking.pieces,
        grossWeightKg: booking.grossWeightKg,
        volumeM3: booking.volumeM3,
        commodityCode: booking.commodityCode,
        commodityDescription: booking.commodityDescription,
        paymentTerms: booking.paymentTerms as 'PREPAID' | 'COLLECT',
        agentId: booking.participantId,
        bookingId: booking.id,
        isDgr: booking.isDgr,
        dgrDetails: booking.dgrDetails,
        specialHandlingCodes: booking.specialHandlingCodes,
      }
      if (body.shipperName === '') body.shipperName = booking.participant.name
    }

    // 1. reserve AWB stock serial · OPTIMISTIC LOCK (security fix P-12):
    //    updateMany only succeeds when nextSerial is unchanged, so two
    //    concurrent issuances can never claim the same serial.
    let parts: ReturnType<typeof buildAwbNumber> | null = null
    let stockId: string | null = null
    for (let attempt = 0; attempt < 10 && !parts; attempt += 1) {
      const stock = await db.awbStock.findFirst({
        where: { status: { in: ['IN_STOCK', 'IN_USE'] } },
        orderBy: { createdAt: 'asc' },
      })
      if (!stock) throw new Error('AWB stock exhausted · add a new stock range')
      const serial = stock.nextSerial
      const nextSerialNum = Number(serial) + 1
      const exhausted = nextSerialNum > Number(stock.rangeEnd)
      const claimed = await db.awbStock.updateMany({
        where: { id: stock.id, nextSerial: serial },
        data: { nextSerial: String(nextSerialNum), status: exhausted ? 'EXHAUSTED' : 'IN_USE' },
      })
      if (claimed.count === 1) {
        parts = buildAwbNumber(stock.prefix, serial)
        stockId = stock.id
      }
    }
    if (!parts || !stockId) throw new Error('AWB stock contention · please retry')

    // 2. chargeable weight + rating
    const cw = calculateChargeableWeight(source.grossWeightKg, source.volumeM3)
    const now = new Date()
    const rateRows = await db.rate.findMany({
      where: {
        active: true,
        validFrom: { lte: now },
        validTo: { gte: now },
        commodityCode: { in: [source.commodityCode, 'GEN'] },
        origin: { in: [source.origin, '*'] },
        destination: { in: [source.destination, '*'] },
      },
    })
    const rates: RateEntry[] = rateRows.map((r) => ({
      rateType: r.rateType as RateEntry['rateType'],
      weightBreakKg: r.weightBreakKg,
      rate: r.rate,
      currency: r.currency,
    }))
    const rating = rateShipment({
      chargeableWeight: cw.chargeableWeight,
      rates,
      declaredValueForCarriage: body.declaredValueCarriage,
      dueAgent: 15,
      dueCarrier: 5,
    })

    // 3. DGR validation
    let dgrJson: string | null = null
    if (source.isDgr && source.dgrDetails) {
      const parsed = JSON.parse(source.dgrDetails)
      const v = validateDgrDetails(parsed)
      if (!v.valid) throw new Error(`DGR validation failed: ${v.error}`)
      dgrJson = source.dgrDetails
    }

    // 4. create AWB
    const awb = await db.awb.create({
      data: {
        number: parts.number,
        airlinePrefix: parts.prefix,
        serialNumber: parts.serial,
        checkDigit: parts.checkDigit,
        isNeutral: body.isNeutral,
        stockId,
        origin: source.origin,
        destination: source.destination,
        agentId: source.agentId,
        shipperName: body.shipperName,
        shipperAddress: body.shipperAddress,
        consigneeName: body.consigneeName,
        consigneeAddress: body.consigneeAddress,
        shipperEmail: body.shipperEmail,
        consigneeEmail: body.consigneeEmail,
        notifyShipper: body.notifyShipper,
        notifyConsignee: body.notifyConsignee,
        handlingInfo: body.handlingInfo,
        pieces: source.pieces,
        grossWeightKg: source.grossWeightKg,
        volumeM3: source.volumeM3,
        chargeableWeightKg: cw.chargeableWeight,
        volumetricWeightKg: cw.volumetricWeightKg,
        commodityCode: source.commodityCode,
        specialHandlingCodes: source.specialHandlingCodes,
        declaredValueCarriage: body.declaredValueCarriage,
        insuranceValue: body.insuranceValue,
        currency: rating.currency,
        weightCharge: rating.weightCharge,
        valuationCharge: rating.valuationCharge,
        otherChargesDueAgent: rating.otherChargesDueAgent,
        otherChargesDueCarrier: rating.otherChargesDueCarrier,
        totalCharge: rating.totalCharge,
        paymentTerms: source.paymentTerms,
        ratingDetails: JSON.stringify({ appliedRateType: rating.appliedRateType, appliedWeightBreak: rating.appliedWeightBreak, ratePerKg: rating.ratePerKg, ratingUpApplied: rating.ratingUpApplied, trace: rating.trace }),
        status: 'BKD',
        isDgr: source.isDgr,
        dgrDetails: dgrJson,
      },
    })

    // link booking -> awb
    if (source.bookingId) {
      await db.booking.update({ where: { id: source.bookingId }, data: { awbId: awb.id } })
    }

    // 5. FWB message + BKD event
    const fwb = buildFwbMessage({
      awbNumber: parts.number,
      origin: source.origin,
      destination: source.destination,
      shipper: { name: body.shipperName },
      consignee: { name: body.consigneeName },
      pieces: source.pieces,
      grossWeightKg: source.grossWeightKg,
      chargeableWeightKg: cw.chargeableWeight,
      commodityCode: source.commodityCode,
      commodityDescription: source.commodityDescription,
      paymentTerms: source.paymentTerms,
      currency: rating.currency,
      weightCharge: rating.weightCharge,
      valuationCharge: rating.valuationCharge,
      otherChargesDueAgent: rating.otherChargesDueAgent,
      declaredValueCarriage: body.declaredValueCarriage,
      handlingInfo: body.handlingInfo,
      dgr: source.isDgr ? `DGR:${JSON.parse(dgrJson ?? '{}').unNumber ?? ''}` : undefined,
    })
    // protocol_mode (Admin → Protocol setting) decides the outbound channel:
    // SITA Type B C-IMP, ONE Record publishing, or both (cutover mode).
    const protocol = await getProtocolMode()
    await db.messageLog.create({
      data: { direction: 'OUT', messageType: 'FWB', standard: 'CIMP', channel: channelFor(protocol), reference: parts.number, awbNumber: parts.number, status: 'SENT', content: fwb },
    })
    await db.shipmentEvent.create({
      data: { awbId: awb.id, status: 'BKD', station: source.origin, eventTime: now, remarks: 'AWB issued, shipment booked' },
    })
    if (wantsOneRecord(protocol)) {
      // ONE Record publishing must never fail the operational issuance -
      // the JSON-LD graph can be re-synced from the audit console.
      try {
        await syncAwbToOneRecord(parts.number, caller.username)
      } catch (e) {
        console.error('[onerecord] auto-publish failed for', parts.number, e)
      }
    }

    const created = await db.awb.findUnique({
      where: { number: parts.number },
      include: { agent: { select: { code: true, name: true } }, booking: { select: { reference: true } }, statusEvents: true },
    })
    return ok({ awb: created, rating, chargeableWeight: cw }, 201)
  })
}
