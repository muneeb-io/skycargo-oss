import { z } from 'zod'
import { db } from '@/lib/db'
import { handler, ok, fail, authorize, authorizeRead, AppError } from '@/lib/api'
import { isOwnScoped } from '@/lib/cargo/constants'
import { calculateChargeableWeight, rateShipment, type RateEntry } from '@/lib/cargo/rating-engine'
import { validateAwbNumber } from '@/lib/cargo/awb'

// Split groups (CargoSpot right-hand Group/Weight/Volume/ULD panel) — same
// shape as POST /api/bookings. JSON column, never queried independently.
const cargoPartSchema = z.object({
  group: z.string().max(40).default(''),
  pieces: z.number().int().min(0).max(100_000),
  weightKg: z.number().min(0).max(500_000),
  volumeM3: z.number().min(0).max(10_000),
  uld: z.string().max(20).optional().default(''),
})

/**
 * PATCH schema — every field optional (partial update of the Current Booking
 * page). Mirrors the POST createSchema so the edit form can send the same
 * payload shape; nullable fields accept explicit null to clear a value
 * (CargoSpot clears PLACI/customs/charge-weight the same way).
 */
const patchSchema = z.object({
  participantId: z.string().min(1).optional(),
  flightId: z.string().nullable().optional(),
  origin: z.string().length(3).optional(),
  destination: z.string().length(3).optional(),
  pieces: z.number().int().positive().max(100_000).optional(),
  grossWeightKg: z.number().positive().max(500_000).optional(),
  volumeM3: z.number().nonnegative().max(10_000).optional(),
  commodityCode: z.string().max(10).optional(),
  commodityDescription: z.string().max(500).optional(),
  specialHandlingCodes: z.string().max(100).optional(),
  paymentTerms: z.enum(['PREPAID', 'COLLECT']).optional(),
  isAllotment: z.boolean().optional(),
  isDgr: z.boolean().optional(),
  dgrDetails: z.record(z.string(), z.unknown()).nullable().optional(),
  // ---- CargoSpot header extras ----
  requestedAwbNumber: z.string().max(20).nullable().optional(), // mod-7 validated below
  srn: z.string().max(50).nullable().optional(),
  externalRef: z.string().max(50).nullable().optional(),
  placiStatus: z.enum(['PACT-CA', 'PLACI-GB', 'PLACI-UAE']).nullable().optional(),
  customsStatus: z.enum(['CLEARED', 'IN_BOND', 'TRANSIT', 'FREE_ZONE']).nullable().optional(),
  shipmentType: z.enum(['DIRECT', 'CONSOL', 'MASTER']).optional(),
  slac: z.string().max(20).nullable().optional(),
  priority: z.enum(['LOW', 'NORMAL', 'HIGH', 'CRITICAL']).optional(),
  chargeWeightOverrideKg: z.number().positive().max(500_000).nullable().optional(),
  shipperName: z.string().max(200).optional(),
  consigneeName: z.string().max(200).optional(),
  product: z.string().max(100).nullable().optional(),
  priceClass: z.enum(['STANDARD', 'CONTRACT', 'SPOT']).optional(),
  handlingNotes: z.string().max(500).optional(),
  osi: z.string().max(500).optional(),
  iataNote: z.string().max(200).optional(),
  remarks: z.string().max(1000).optional(),
  eAwb: z.boolean().optional(),
  cargoParts: z.array(cargoPartSchema).max(20).nullable().optional(),
})

/** PATCH /api/bookings/[id] · amend a booked shipment (the "Current Booking"
 * page — used before Full AWB issuance and FOH acceptance).
 * SECURITY FIX (QA-R2): was unauthenticated · now gated. Own-scoped roles
 * (AGENT) may only amend bookings belonging to their own participant.
 * Guards kept: AWB issued → CCA workflow; CANCELLED/COMPLETED → immutable.
 * Flight changes re-run the transactional capacity check; every rating input
 * change re-prices the booking so stored quote ≈ what the AWB will charge. */
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  return handler(async () => {
    const { id } = await params
    const caller = authorize(req, 'booking.update')
    const body = patchSchema.parse(await req.json())
    const booking = await db.booking.findUnique({ where: { id }, include: { awb: true, flight: true } })
    if (!booking) throw new Error('Booking not found')
    if (isOwnScoped(caller.role, 'booking.update') && booking.participantId !== caller.participantId) {
      throw new AppError('Forbidden: you can only amend bookings of your own participant', 403)
    }
    if (booking.awbId) throw new AppError('Booking already has an AWB issued · use CCA workflow to amend', 409)
    if (['CANCELLED', 'COMPLETED'].includes(booking.status)) throw new AppError(`Booking is ${booking.status} · no longer amendable`, 409)

    // merged view of the shipment after this patch (for routing + rating)
    const origin = body.origin ?? booking.origin
    const destination = body.destination ?? booking.destination
    const pieces = body.pieces ?? booking.pieces
    const grossWeightKg = body.grossWeightKg ?? booking.grossWeightKg
    const volumeM3 = body.volumeM3 ?? booking.volumeM3
    const commodityCode = body.commodityCode ?? booking.commodityCode
    const chargeWeightOverrideKg =
      body.chargeWeightOverrideKg === undefined
        ? booking.chargeWeightOverrideKg
        : body.chargeWeightOverrideKg

    // AWB typed here must be a real IATA number (mod-7 check digit); explicit
    // null / empty string clears the field.
    let requestedAwb: string | null | undefined
    if (body.requestedAwbNumber !== undefined) {
      const raw = body.requestedAwbNumber
      if (raw === null || raw.trim() === '') {
        requestedAwb = null
      } else {
        const v = validateAwbNumber(raw.trim())
        if (!v.valid) throw new AppError(v.error ?? 'Invalid AWB number', 422)
        requestedAwb = v.parts!.number
      }
    }

    // participant reassignment (staff use): target must exist and be active.
    // Own-scoped callers (AGENT) may not reassign at all — moving the booking
    // to another participant would break the scope this handler just enforced.
    if (body.participantId !== undefined) {
      if (isOwnScoped(caller.role, 'booking.update') && body.participantId !== caller.participantId) {
        throw new AppError('Forbidden: you cannot reassign bookings to another participant', 403)
      }
      const target = await db.participant.findUnique({ where: { id: body.participantId }, select: { active: true } })
      if (!target || !target.active) throw new AppError('Participant not found or inactive', 404)
    }

    // embargo check when the route changed
    if (body.origin !== undefined || body.destination !== undefined) {
      const now = new Date()
      const embargoes = await db.embargo.findMany({
        where: { active: true, validFrom: { lte: now }, validTo: { gte: now } },
      })
      const hit = embargoes.find(
        (e) =>
          (e.origin === '*' || e.origin === origin) &&
          (e.destination === '*' || e.destination === destination) &&
          (!e.commodityCode || e.commodityCode === commodityCode),
      )
      if (hit) throw new AppError(`Embargo active: ${hit.reason} (${hit.origin}-${hit.destination}${hit.commodityCode ? ` ${hit.commodityCode}` : ''})`, 422)
    }

    // flight change must actually serve the (possibly new) route
    const flightChanged = body.flightId !== undefined && body.flightId !== null && body.flightId !== booking.flightId
    if (flightChanged && body.flightId) {
      const flight = await db.flight.findUnique({
        where: { id: body.flightId },
        select: { flightNo: true, origin: true, destination: true },
      })
      if (!flight) throw new AppError('Flight not found', 404)
      if (flight.origin !== origin || flight.destination !== destination) {
        throw new AppError(`Flight ${flight.flightNo} operates ${flight.origin}-${flight.destination}, not ${origin}-${destination}`, 422)
      }
    }

    // re-price whenever any rating input is part of the patch
    let quote: { totalCharge: number; currency: string } | null = null
    const ratingTouched =
      body.pieces !== undefined || body.grossWeightKg !== undefined || body.volumeM3 !== undefined ||
      body.commodityCode !== undefined || body.origin !== undefined || body.destination !== undefined ||
      body.chargeWeightOverrideKg !== undefined
    if (ratingTouched) {
      const now = new Date()
      const cw = calculateChargeableWeight(grossWeightKg, volumeM3)
      const rateRows = await db.rate.findMany({
        where: {
          active: true,
          validFrom: { lte: now },
          validTo: { gte: now },
          commodityCode: { in: [commodityCode, 'GEN'] },
          origin: { in: [origin, '*'] },
          destination: { in: [destination, '*'] },
        },
      })
      const rates: RateEntry[] = rateRows.map((r) => ({
        rateType: r.rateType as RateEntry['rateType'],
        weightBreakKg: r.weightBreakKg,
        rate: r.rate,
        currency: r.currency,
      }))
      const rating = rateShipment({ chargeableWeight: chargeWeightOverrideKg ?? cw.chargeableWeight, rates })
      quote = { totalCharge: rating.totalCharge, currency: rating.currency }
    }

    const data: Record<string, unknown> = {
      ...body,
      // normalise optionals: '' → null (explicit clear), JSON blobs stringified
      requestedAwbNumber: requestedAwb,
      srn: body.srn === undefined ? undefined : body.srn?.trim() || null,
      externalRef: body.externalRef === undefined ? undefined : body.externalRef?.trim() || null,
      slac: body.slac === undefined ? undefined : body.slac?.trim() || null,
      product: body.product === undefined ? undefined : body.product?.trim() || null,
      cargoParts:
        body.cargoParts === undefined ? undefined : body.cargoParts && body.cargoParts.length > 0 ? JSON.stringify(body.cargoParts) : null,
      dgrDetails: body.dgrDetails === undefined ? undefined : body.dgrDetails ? JSON.stringify(body.dgrDetails) : null,
      ...(quote ? { quotedTotalCharge: quote.totalCharge, quotedCurrency: quote.currency } : {}),
    }
    // flightId: allow explicit null (unassign) — handled directly by the spread

    const updated = await db.$transaction(
      async (tx) => {
        // capacity re-check on the target flight when the flight changed —
        // other bookings on that flight (this one excluded) + this shipment
        // must still fit, mirroring POST /api/bookings
        if (flightChanged && body.flightId) {
          const flight = await tx.flight.findUnique({
            where: { id: body.flightId },
            include: {
              bookings: {
                where: { status: { in: ['PENDING', 'CONFIRMED', 'COMPLETED'] }, id: { not: booking.id } },
                select: { grossWeightKg: true, volumeM3: true },
              },
            },
          })
          if (flight) {
            const bookedWeight = flight.bookings.reduce((s, b) => s + b.grossWeightKg, 0)
            const bookedVolume = flight.bookings.reduce((s, b) => s + b.volumeM3, 0)
            if (bookedWeight + grossWeightKg > flight.maxPayloadKg) {
              throw new AppError(`Overbooking: only ${Math.max(0, Math.round(flight.maxPayloadKg - bookedWeight))} kg available on ${flight.flightNo}`, 422)
            }
            if (bookedVolume + volumeM3 > flight.maxVolumeM3) {
              throw new AppError(`Volume exceeded: only ${Math.max(0, Math.round((flight.maxVolumeM3 - bookedVolume) * 100) / 100)} m3 available on ${flight.flightNo}`, 422)
            }
          }
        }
        return tx.booking.update({
          where: { id },
          data,
          include: { participant: { select: { code: true, name: true } }, flight: true, awb: true },
        })
      },
      { timeout: 15_000, maxWait: 10_000 },
    )

    return ok({ booking: updated, ...(quote ? { quote } : {}) })
  })
}

/** GET /api/bookings/[id] · detail. SECURITY FIX (QA-R2): auth-gated.
 * SECURITY FIX (PENTEST-F3): own-scope added · an AGENT could read the full
 * detail (contact, pricing) of ANY booking by id, while PATCH was already
 * scoped. GET now mirrors the PATCH own-scope check. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  return handler(async () => {
    const { id } = await params
    const caller = authorizeRead(req, 'booking.read')
    const booking = await db.booking.findUnique({
      where: { id },
      include: { participant: true, flight: true, awb: true },
    })
    if (!booking) return fail('Booking not found', 404)
    if (isOwnScoped(caller.role, 'booking.read') && booking.participantId !== caller.participantId) {
      throw new AppError('Forbidden: you can only view bookings of your own participant', 403)
    }
    return ok({ booking })
  })
}
