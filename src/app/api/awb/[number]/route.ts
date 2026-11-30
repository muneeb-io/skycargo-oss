import { z } from 'zod'
import { db } from '@/lib/db'
import { handler, ok, fail, authorize, authorizeRead, AppError } from '@/lib/api'
import { assertNotLockedByOther } from '@/lib/cargo/locking'
import { nextStatuses, statusProgress, type ShipmentStatus } from '@/lib/cargo/state-machine'
import { calculateChargeableWeight, rateShipment, type RateEntry } from '@/lib/cargo/rating-engine'
import { validate600a, buildFwb600a, type Awb600aData } from '@/lib/cargo/awb-600a'

/** GET /api/awb/[number] · full AWB detail: events, houses, ULDs, DOs, discrepancies.
 * SECURITY FIX (PENTEST-F2): was COMPLETELY unauthenticated · anyone could
 * read shipper/consignee PII, commercial rating, claims for any AWB number.
 * Now: gated (guest -> 401), and agents are scoped to AWBs filed by their own
 * participant · mirroring the list route's agentId filter. */
export async function GET(req: Request, { params }: { params: Promise<{ number: string }> }) {
  return handler(async () => {
    const caller = authorizeRead(req, 'awb.read')
    const { number } = await params
    const num = decodeURIComponent(number)
    const awb = await db.awb.findUnique({
      where: { number: num },
      include: {
        agent: { select: { code: true, name: true, email: true } },
        booking: { select: { reference: true, flightId: true, flight: { select: { flightNo: true, std: true } } } },
        statusEvents: { orderBy: { eventTime: 'asc' } },
        houseAwbs: true,
        uldAssignments: { include: { uld: true, flight: { select: { flightNo: true, std: true } } } },
        discrepancies: true,
        deliveryOrders: true,
        claims: true,
        // IATA 600a elements · rating lines (22A-22L), other charges (15-18), CCAs
        awbLines: { orderBy: { lineNo: 'asc' } },
        otherCharges: { orderBy: { createdAt: 'asc' } },
        ccas: { orderBy: { createdAt: 'desc' } },
      },
    })
    if (!awb) return fail('AWB not found', 404)

    // Own-scope (PENTEST-F2): an agent may only open AWBs its participant filed.
    // Strict match · airline-filed AWBs (agentId null) are staff/GHA territory.
    if (caller.role === 'AGENT' && awb.agentId !== caller.participantId) {
      throw new AppError('Forbidden: agents can only view AWBs filed by their own participant', 403)
    }

    const ratingDetails = awb.ratingDetails ? JSON.parse(awb.ratingDetails) : null
    const dgrDetails = awb.dgrDetails ? JSON.parse(awb.dgrDetails) : null
    const ociData = awb.ociData ? JSON.parse(awb.ociData) : null
    const elements600a = validate600a(awb as unknown as Awb600aData)

    return ok({
      awb,
      ratingDetails,
      dgrDetails,
      ociData,
      elements600a,
      fwb600a: buildFwb600a(awb as unknown as Awb600aData, awb.awbLines as never),
      tracking: {
        status: awb.status,
        progressPct: statusProgress(awb.status as ShipmentStatus),
        allowedNext: nextStatuses(awb.status as ShipmentStatus),
      },
    })
  })
}

// ============================================================
// PATCH /api/awb/[number] · edit AWB details (CargoSpot-style lock
// enforced). Changing pieces/weights/volume/declared value AFTER
// issuance re-runs the rating engine; if the charges move, the AWB
// is flagged with a CCA (Cargo Charges Adjustment) counter so
// billing never silently diverges from the original AWB.
// ============================================================
const patchSchema = z.object({
  shipperName: z.string().max(200).optional(),
  shipperAddress: z.string().max(400).optional(),
  consigneeName: z.string().max(200).optional(),
  consigneeAddress: z.string().max(400).optional(),
  // email notification option (shipper / consignee status mails)
  shipperEmail: z.string().max(120).optional(),
  consigneeEmail: z.string().max(120).optional(),
  notifyShipper: z.boolean().optional(),
  notifyConsignee: z.boolean().optional(),
  handlingInfo: z.string().max(500).optional(),
  pieces: z.number().int().positive().max(100000).optional(),
  grossWeightKg: z.number().positive().max(500000).optional(),
  volumeM3: z.number().nonnegative().max(5000).optional(),
  declaredValueCarriage: z.number().nonnegative().optional(),
  paymentTerms: z.enum(['PREPAID', 'COLLECT']).optional(),
  specialHandlingCodes: z.string().max(100).optional(),
  commodityCode: z.string().max(10).optional(),
  // IATA 600a elements · parties (boxes 2-8)
  shipperAccountNumber: z.string().max(40).optional(),
  shipperTel: z.string().max(30).optional(),
  consigneeAccountNumber: z.string().max(40).optional(),
  consigneeTel: z.string().max(30).optional(),
  agentName: z.string().max(100).optional(),
  agentCity: z.string().max(40).optional(),
  agentIataCode: z.string().max(12).optional(),
  agentAccountNumber: z.string().max(40).optional(),
  // routing/accounting (boxes 9-11)
  requestedRouting: z.string().max(60).optional(),
  accountingInformation: z.string().max(80).optional(),
  routingTo1: z.string().max(3).optional(),
  routingBy1: z.string().max(3).optional(),
  routingTo2: z.string().max(3).optional(),
  routingBy2: z.string().max(3).optional(),
  routingAirportOfDest: z.string().max(3).optional(),
  // charges (boxes 12-13)
  chargesCode: z.string().max(2).optional(),
  declaredValueCustoms: z.number().nonnegative().optional(),
  insuranceValue: z.number().nonnegative().optional(),
  // execution (box 30)
  executionDate: z.string().datetime({ offset: true }).or(z.string().date()).optional(),
  executionPlace: z.string().max(30).optional(),
  shipperSignature: z.string().max(60).optional(),
  carrierSignature: z.string().max(60).optional(),
})

export async function PATCH(req: Request, { params }: { params: Promise<{ number: string }> }) {
  return handler(async () => {
    const caller = authorize(req, 'awb.create')
    const { number } = await params
    const num = decodeURIComponent(number)

    await assertNotLockedByOther('AWB', num, { username: caller.username })

    const awb = await db.awb.findUnique({ where: { number: num } })
    if (!awb) return fail('AWB not found', 404)
    if (awb.status === 'DLV' || awb.status === 'CAN') {
      return fail(`AWB is ${awb.status} (terminal) · no further edits`, 409)
    }

    const body = patchSchema.parse(await req.json())

    const next = {
      shipperName: body.shipperName ?? awb.shipperName,
      shipperAddress: body.shipperAddress ?? awb.shipperAddress,
      consigneeName: body.consigneeName ?? awb.consigneeName,
      consigneeAddress: body.consigneeAddress ?? awb.consigneeAddress,
      handlingInfo: body.handlingInfo ?? awb.handlingInfo,
      // notification routing (plain merge · not rating-relevant)
      ...(body.shipperEmail !== undefined && { shipperEmail: body.shipperEmail.trim() }),
      ...(body.consigneeEmail !== undefined && { consigneeEmail: body.consigneeEmail.trim() }),
      ...(body.notifyShipper !== undefined && { notifyShipper: body.notifyShipper }),
      ...(body.notifyConsignee !== undefined && { notifyConsignee: body.notifyConsignee }),
      pieces: body.pieces ?? awb.pieces,
      grossWeightKg: body.grossWeightKg ?? awb.grossWeightKg,
      volumeM3: body.volumeM3 ?? awb.volumeM3,
      declaredValueCarriage: body.declaredValueCarriage ?? awb.declaredValueCarriage,
      paymentTerms: body.paymentTerms ?? awb.paymentTerms,
      specialHandlingCodes: body.specialHandlingCodes ?? awb.specialHandlingCodes,
      commodityCode: body.commodityCode ?? awb.commodityCode,
      // IATA 600a element patching (non-rating fields, safe to merge)
      ...(body.shipperAccountNumber !== undefined && { shipperAccountNumber: body.shipperAccountNumber }),
      ...(body.shipperTel !== undefined && { shipperTel: body.shipperTel }),
      ...(body.consigneeAccountNumber !== undefined && { consigneeAccountNumber: body.consigneeAccountNumber }),
      ...(body.consigneeTel !== undefined && { consigneeTel: body.consigneeTel }),
      ...(body.agentName !== undefined && { agentName: body.agentName }),
      ...(body.agentCity !== undefined && { agentCity: body.agentCity }),
      ...(body.agentIataCode !== undefined && { agentIataCode: body.agentIataCode }),
      ...(body.agentAccountNumber !== undefined && { agentAccountNumber: body.agentAccountNumber }),
      ...(body.requestedRouting !== undefined && { requestedRouting: body.requestedRouting }),
      ...(body.accountingInformation !== undefined && { accountingInformation: body.accountingInformation }),
      ...(body.routingTo1 !== undefined && { routingTo1: body.routingTo1 }),
      ...(body.routingBy1 !== undefined && { routingBy1: body.routingBy1 }),
      ...(body.routingTo2 !== undefined && { routingTo2: body.routingTo2 }),
      ...(body.routingBy2 !== undefined && { routingBy2: body.routingBy2 }),
      ...(body.routingAirportOfDest !== undefined && { routingAirportOfDest: body.routingAirportOfDest }),
      ...(body.chargesCode !== undefined && { chargesCode: body.chargesCode }),
      ...(body.declaredValueCustoms !== undefined && { declaredValueCustoms: body.declaredValueCustoms }),
      ...(body.insuranceValue !== undefined && { insuranceValue: body.insuranceValue }),
      ...(body.executionDate !== undefined && { executionDate: new Date(body.executionDate) }),
      ...(body.executionPlace !== undefined && { executionPlace: body.executionPlace }),
      ...(body.shipperSignature !== undefined && { shipperSignature: body.shipperSignature }),
      ...(body.carrierSignature !== undefined && { carrierSignature: body.carrierSignature }),
    }

    // re-rate when any rating-relevant input changed
    const rerating =
      next.pieces !== awb.pieces ||
      next.grossWeightKg !== awb.grossWeightKg ||
      next.volumeM3 !== awb.volumeM3 ||
      next.declaredValueCarriage !== awb.declaredValueCarriage ||
      next.commodityCode !== awb.commodityCode

    const patchData: Record<string, unknown> = { ...next }
    let ccaRaised = false
    if (rerating) {
      const cw = calculateChargeableWeight(next.grossWeightKg, next.volumeM3)
      const now = new Date()
      const rateRows = await db.rate.findMany({
        where: {
          active: true, validFrom: { lte: now }, validTo: { gte: now },
          commodityCode: { in: [next.commodityCode, 'GEN'] },
          origin: { in: [awb.origin, '*'] }, destination: { in: [awb.destination, '*'] },
        },
      })
      const rates: RateEntry[] = rateRows.map((r) => ({
        rateType: r.rateType as RateEntry['rateType'], weightBreakKg: r.weightBreakKg, rate: r.rate, currency: r.currency,
      }))
      const rating = rateShipment({
        chargeableWeight: cw.chargeableWeight, rates,
        declaredValueForCarriage: next.declaredValueCarriage,
        dueAgent: awb.otherChargesDueAgent, dueCarrier: awb.otherChargesDueCarrier,
      })
      if (rating.totalCharge !== awb.totalCharge) {
        ccaRaised = true
        patchData.ccaCount = awb.ccaCount + 1
      }
      patchData.chargeableWeightKg = cw.chargeableWeight
      patchData.volumetricWeightKg = cw.volumetricWeightKg
      patchData.weightCharge = rating.weightCharge
      patchData.valuationCharge = rating.valuationCharge
      patchData.currency = rating.currency
      patchData.totalCharge = rating.totalCharge
      patchData.ratingDetails = JSON.stringify({
        appliedRateType: rating.appliedRateType, appliedWeightBreak: rating.appliedWeightBreak,
        ratePerKg: rating.ratePerKg, ratingUpApplied: rating.ratingUpApplied, trace: rating.trace,
        reRatedBy: caller.username, reason: 'AWB detail edit after issuance',
      })
    }

    const updated = await db.awb.update({ where: { id: awb.id }, data: patchData })
    await db.auditLog.create({
      data: {
        userId: caller.username ?? 'system', action: 'AWB_EDIT', entity: 'Awb', entityId: awb.number,
        detail: `fields: ${Object.keys(body).join(', ') || 'none'}${ccaRaised ? ` · CCA raised (charges changed to ${updated.totalCharge})` : ''}`,
      },
    })
    return ok({ awb: updated, ccaRaised })
  })
}
