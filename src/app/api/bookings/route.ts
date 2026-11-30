import { z } from 'zod'
import { db } from '@/lib/db'
import { handler, ok, authorize, scopeParticipantId, AppError } from '@/lib/api'
import { calculateChargeableWeight, rateShipment, type RateEntry } from '@/lib/cargo/rating-engine'
import { validateAwbNumber } from '@/lib/cargo/awb'
import { bookingRef } from '@/lib/cargo/constants'
import { nextSeq, createWithUniqueRef } from '@/lib/refs'

// CargoSpot-parity split groups (right-hand Group/Weight/Volume/ULD panel).
// Kept as a JSON column instead of a child table: parts are a presentation-time
// breakdown of the same shipment, never queried independently, and stay
// transactionally consistent with the booking row they belong to.
const cargoPartSchema = z.object({
  group: z.string().max(40).default(''),
  pieces: z.number().int().min(0).max(100_000),
  weightKg: z.number().min(0).max(500_000),
  volumeM3: z.number().min(0).max(10_000),
  uld: z.string().max(20).optional().default(''),
})

const createSchema = z.object({
  participantId: z.string().min(1),
  flightId: z.string().optional().nullable(),
  origin: z.string().length(3),
  destination: z.string().length(3),
  pieces: z.number().int().positive().max(100_000),
  grossWeightKg: z.number().positive().max(500_000),
  volumeM3: z.number().nonnegative().max(10_000),
  commodityCode: z.string().max(10).default('GEN'),
  commodityDescription: z.string().max(500).default(''),
  specialHandlingCodes: z.string().max(100).default(''),
  paymentTerms: z.enum(['PREPAID', 'COLLECT']).default('PREPAID'),
  isAllotment: z.boolean().default(false),
  isTemplate: z.boolean().default(false),
  templateName: z.string().max(100).optional(),
  isDgr: z.boolean().default(false),
  dgrDetails: z.record(z.string(), z.unknown()).optional(),
  createdBy: z.string().max(64).optional(),
  // ---- CargoSpot-style header extras (all optional) ----
  requestedAwbNumber: z.string().max(20).optional(), // validated as a real IATA AWB (mod-7 check digit) below
  srn: z.string().max(50).optional(),
  externalRef: z.string().max(50).optional(),
  placiStatus: z.enum(['PACT-CA', 'PLACI-GB', 'PLACI-UAE']).optional(),
  customsStatus: z.enum(['CLEARED', 'IN_BOND', 'TRANSIT', 'FREE_ZONE']).optional(),
  shipmentType: z.enum(['DIRECT', 'CONSOL', 'MASTER']).default('DIRECT'),
  slac: z.string().max(20).optional(),
  priority: z.enum(['LOW', 'NORMAL', 'HIGH', 'CRITICAL']).default('NORMAL'),
  chargeWeightOverrideKg: z.number().positive().max(500_000).optional(),
  shipperName: z.string().max(200).default(''),
  consigneeName: z.string().max(200).default(''),
  product: z.string().max(100).optional(),
  priceClass: z.enum(['STANDARD', 'CONTRACT', 'SPOT']).default('STANDARD'),
  handlingNotes: z.string().max(500).default(''),
  osi: z.string().max(500).default(''),
  iataNote: z.string().max(200).default(''),
  remarks: z.string().max(1000).default(''),
  eAwb: z.boolean().default(true),
  cargoParts: z.array(cargoPartSchema).max(20).optional(),
  // ---- DIM entry (CM / IN unit-aware volumetric) ----
  dimUnit: z.enum(['CM', 'IN']).default('CM'),
  dimensions: z
    .array(
      z.object({
        l: z.number().min(0).max(1000),
        w: z.number().min(0).max(1000),
        h: z.number().min(0).max(1000),
        qty: z.number().int().min(1).max(100_000).default(1),
      }),
    )
    .max(30)
    .optional(),
})

/** GET /api/bookings · list with optional filters (status, participantId, flightId).
 * SECURITY (P-06): AGENT callers only ever see their own participant's bookings. */
export async function GET(req: Request) {
  return handler(async () => {
    const caller = authorize(req, 'booking.read')
    const url = new URL(req.url)
    const status = url.searchParams.get('status')
    const participantId = url.searchParams.get('participantId')
    const flightId = url.searchParams.get('flightId')

    const scopedParticipant = caller.role === 'AGENT' ? caller.participantId : participantId

    const bookings = await db.booking.findMany({
      where: {
        ...(status ? { status } : {}),
        ...(scopedParticipant ? { participantId: scopedParticipant } : {}),
        ...(flightId ? { flightId } : {}),
      },
      include: {
        participant: { select: { code: true, name: true } },
        flight: { select: { flightNo: true, origin: true, destination: true, std: true, maxPayloadKg: true } },
        awb: { select: { number: true, status: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 200,
    })
    return ok({ bookings })
  })
}

/** POST /api/bookings · create booking with live quote, embargo & capacity checks.
 * SECURITY (P-01/P-06): requires booking.create; AGENT callers are locked to
 * their own participant (staff may book on behalf of any agent). */
export async function POST(req: Request) {
  return handler(async () => {
    const caller = authorize(req, 'booking.create')
    const body = createSchema.parse(await req.json())
    const participantId = scopeParticipantId(caller, body.participantId, 'booking.create')

    // AWB typed at booking time must be a real IATA number (mod-7 check digit).
    // Rejecting here beats discovering the typo at AWB issuance days later.
    let requestedAwb: string | null = null
    if (body.requestedAwbNumber && body.requestedAwbNumber.trim() !== '') {
      const v = validateAwbNumber(body.requestedAwbNumber.trim())
      if (!v.valid) throw new AppError(v.error ?? 'Invalid AWB number', 422)
      requestedAwb = v.parts!.number
    }

    // 1. embargo check
    const now = new Date()
    const embargoes = await db.embargo.findMany({
      where: { active: true, validFrom: { lte: now }, validTo: { gte: now } },
    })
    const hit = embargoes.find(
      (e) =>
        (e.origin === '*' || e.origin === body.origin) &&
        (e.destination === '*' || e.destination === body.destination) &&
        (!e.commodityCode || e.commodityCode === body.commodityCode),
    )
    if (hit) throw new Error(`Embargo active: ${hit.reason} (${hit.origin}-${hit.destination}${hit.commodityCode ? ` ${hit.commodityCode}` : ''})`)

    // 2. participant must exist and be active
    const participant = await db.participant.findUnique({ where: { id: participantId } })
    if (!participant || !participant.active) throw new Error('Participant not found or inactive')

    // route existence sanity (authoritative capacity check runs inside the tx below)
    if (body.flightId) {
      const flightExists = await db.flight.findUnique({ where: { id: body.flightId }, select: { origin: true, destination: true, flightNo: true } })
      if (!flightExists) throw new AppError('Flight not found', 404)
      if (flightExists.origin !== body.origin || flightExists.destination !== body.destination) {
        throw new Error(`Flight ${flightExists.flightNo} operates ${flightExists.origin}-${flightExists.destination}, not ${body.origin}-${body.destination}`)
      }
    }

    // 4. live quote via rating engine
    // Manual charge-weight override (CargoSpot "Charge Weight") wins when the
    // agent knows the rated weight better than the volumetric formula — e.g.
    // after a DIM survey — but capacity checks below still use real gross weight.
    const cw = calculateChargeableWeight(body.grossWeightKg, body.volumeM3)
    const effectiveChargeableKg = body.chargeWeightOverrideKg ?? cw.chargeableWeight
    const rateRows = await db.rate.findMany({
      where: {
        active: true,
        validFrom: { lte: now },
        validTo: { gte: now },
        commodityCode: { in: [body.commodityCode, 'GEN'] },
        origin: { in: [body.origin, '*'] },
        destination: { in: [body.destination, '*'] },
      },
    })
    const rates: RateEntry[] = rateRows.map((r) => ({
      rateType: r.rateType as RateEntry['rateType'],
      weightBreakKg: r.weightBreakKg,
      rate: r.rate,
      currency: r.currency,
    }))
    const rating = rateShipment({ chargeableWeight: effectiveChargeableKg, rates })

    // 5. create with collision-safe reference + transactional capacity check
    //    (fixes P-11 reference races and P-13 lost-update overbooking)
    const booking = await createWithUniqueRef(
      () => nextSeq(db, 'booking'),
      (seq) => bookingRef(seq),
      (reference) =>
        db.$transaction(
          async (tx) => {
          if (body.flightId) {
            const flight = await tx.flight.findUnique({
              where: { id: body.flightId },
              include: { bookings: { where: { status: { in: ['PENDING', 'CONFIRMED', 'COMPLETED'] } } } },
            })
            const bookedWeight = (flight?.bookings ?? []).reduce((s, b) => s + b.grossWeightKg, 0)
            const bookedVolume = (flight?.bookings ?? []).reduce((s, b) => s + b.volumeM3, 0)
            if (flight && bookedWeight + body.grossWeightKg > flight.maxPayloadKg) {
              throw new Error(`Overbooking: only ${Math.max(0, Math.round(flight.maxPayloadKg - bookedWeight))} kg available on ${flight.flightNo}`)
            }
            if (flight && bookedVolume + body.volumeM3 > flight.maxVolumeM3) {
              throw new Error(`Volume exceeded: only ${Math.max(0, Math.round((flight.maxVolumeM3 - bookedVolume) * 100) / 100)} m3 available on ${flight.flightNo}`)
            }
          }
          const booking = await tx.booking.create({
            data: {
              reference,
              participantId,
              flightId: body.flightId ?? null,
              origin: body.origin,
              destination: body.destination,
              pieces: body.pieces,
              grossWeightKg: body.grossWeightKg,
              volumeM3: body.volumeM3,
              commodityCode: body.commodityCode,
              commodityDescription: body.commodityDescription,
              specialHandlingCodes: body.specialHandlingCodes,
              paymentTerms: body.paymentTerms,
              isAllotment: body.isAllotment,
              isTemplate: body.isTemplate,
              templateName: body.templateName,
              isDgr: body.isDgr,
              dgrDetails: body.dgrDetails ? JSON.stringify(body.dgrDetails) : null,
              createdBy: body.createdBy,
              quotedTotalCharge: rating.totalCharge,
              quotedCurrency: rating.currency,
              status: 'PENDING',
              // ---- CargoSpot header extras (empty strings → null for real optionals) ----
              requestedAwbNumber: requestedAwb,
              srn: body.srn?.trim() || null,
              externalRef: body.externalRef?.trim() || null,
              placiStatus: body.placiStatus ?? null,
              customsStatus: body.customsStatus ?? null,
              shipmentType: body.shipmentType,
              slac: body.slac?.trim() || null,
              priority: body.priority,
              chargeWeightOverrideKg: body.chargeWeightOverrideKg ?? null,
              shipperName: body.shipperName,
              consigneeName: body.consigneeName,
              product: body.product?.trim() || null,
              priceClass: body.priceClass,
              handlingNotes: body.handlingNotes,
              osi: body.osi,
              iataNote: body.iataNote,
              remarks: body.remarks,
              eAwb: body.eAwb,
              cargoParts: body.cargoParts && body.cargoParts.length > 0 ? JSON.stringify(body.cargoParts) : null,
              dimUnit: body.dimUnit,
              dimensions: body.dimensions && body.dimensions.length > 0 ? JSON.stringify(body.dimensions) : null,
            },
            include: { participant: { select: { code: true, name: true } }, flight: true },
          })
          // PENTEST-FIX R5-P8 (silent undercharging): `chargeWeightOverrideKg` is
          // a legitimate CargoSpot feature (post-DIM-survey corrections), but an
          // override BELOW the engine-computed chargeable weight directly reduces
          // the freight bill — the same fraud class pentest P-03 attacked. The
          // booking is not blocked (the ramp really does know better), but every
          // reduction leaves an audit line the auditor dashboard surfaces.
          if (body.chargeWeightOverrideKg != null && body.chargeWeightOverrideKg < cw.chargeableWeight) {
            await tx.auditLog.create({
              data: {
                userId: caller.username ?? 'system',
                action: 'CHARGE_WEIGHT_OVERRIDE',
                entity: 'Booking',
                entityId: booking.reference,
                detail: `override ${body.chargeWeightOverrideKg} kg < computed ${cw.chargeableWeight} kg · quoted ${rating.totalCharge} ${rating.currency}`,
              },
            })
          }
          return booking
          },
          { timeout: 15_000, maxWait: 10_000 },
        ),
    )

    return ok({ booking, quote: rating, chargeableWeight: cw }, 201)
  })
}
