import { z } from 'zod'
import { Prisma } from '@prisma/client'
import { db } from '@/lib/db'
import { handler, ok, authorize, authorizeRead, AppError } from '@/lib/api'
import { CARRIER } from '@/lib/cargo/constants'

/**
 * ULD ASSIGNMENT QUERIES — legacy terminal screen parity.
 *
 * The classic ULD assignment screen works with four canned queries and the
 * vocabulary matters to ramp/GHA operators, so the mapping below is kept
 * explicit and conservative:
 *
 *  assigned     → ULD has at least one shipment row planned on an OPEN flight
 *                 (SCHEDULED / BOARDING / DEPARTED — same window the ULD Fleet
 *                 view uses). A ULD whose flight already arrived/closed is no
 *                 longer "assigned" for planning purposes.
 *  lying        → ULD physically at the station WITH cargo built in but NO
 *                 open flight yet (the classic "lying list": built, awaiting
 *                 a flight).
 *  free         → empty ULD (zero shipment rows, status AVAILABLE) — usable
 *                 for a new build-up.
 *  free-foreign → free ULDs owned by a DIFFERENT carrier (interline pool).
 *                 The carrier is taken from the ?carrier= param so the UI can
 *                 reuse the same endpoint for any home carrier; defaults to
 *                 this airline's code (CARRIER.code).
 */

const shipmentInclude = {
  awb: { select: { number: true, origin: true, destination: true, specialHandlingCodes: true } },
  flight: { select: { flightNo: true, origin: true, destination: true, std: true, status: true } },
}

const uldInclude = {
  assignments: {
    orderBy: { createdAt: 'asc' as const },
    include: shipmentInclude,
  },
}

const ACTIVE_FLIGHT = { status: { in: ['SCHEDULED', 'BOARDING', 'DEPARTED'] } }

/** GET /api/ulds · ULD inventory + assignment query modes (?query=assigned|lying|free|free-foreign|all). */
export async function GET(req: Request) {
  return handler(async () => {
    authorizeRead(req, 'uld.read')
    const url = new URL(req.url)
    const status = url.searchParams.get('status') // legacy param · ULD Fleet page (must keep working)
    const query = url.searchParams.get('query') // assignment ops screen
    const station = url.searchParams.get('station')
    const carrier = (url.searchParams.get('carrier') ?? CARRIER.code).toUpperCase()

    const where: Prisma.UldWhereInput = {}
    if (station) where.location = station.toUpperCase()

    if (status) {
      where.status = status
    } else if (query === 'assigned') {
      where.assignments = { some: { flightId: { not: null }, flight: ACTIVE_FLIGHT } }
    } else if (query === 'lying') {
      where.assignments = { some: {} }
      where.NOT = { assignments: { some: { flightId: { not: null }, flight: ACTIVE_FLIGHT } } }
    } else if (query === 'free') {
      where.status = 'AVAILABLE'
      where.assignments = { none: {} }
    } else if (query === 'free-foreign') {
      where.status = 'AVAILABLE'
      where.assignments = { none: {} }
      where.owner = { not: carrier }
    }
    // no query/status → full inventory (both screens rely on this)

    const ulds = await db.uld.findMany({ where, include: uldInclude, orderBy: { code: 'asc' } })
    return ok({ ulds })
  })
}

const createSchema = z.object({
  code: z.string().min(6).max(12),
  type: z.string().min(2),
  owner: z.string().default('SQX'),
  tareWeightKg: z.number().nonnegative().default(0),
  maxGrossWeightKg: z.number().positive().default(1588),
  maxVolumeM3: z.number().positive().default(4.3),
  compatibleAircraft: z.array(z.string()).default([]),
  location: z.string().optional(),
  // extended · assignment screen registration
  storageLocation: z.string().optional(),
  destination: z.string().optional(),
  via: z.string().optional(),
  deferDest: z.string().optional(),
  loadIndicator: z.string().optional(),
  stackUld: z.boolean().default(false),
  contourCode: z.string().optional(),
  contourDesc: z.string().optional(),
  manifestRemarks: z.string().optional(),
})

const upper = (v?: string) => (v ? v.toUpperCase().trim() || null : null)

/** POST /api/ulds · register a new ULD (Fleet page or Assignment screen). */
export async function POST(req: Request) {
  return handler(async () => {
    const caller = authorize(req, 'uld.manage') // P-20
    const body = createSchema.parse(await req.json())
    const uld = await db.uld.create({
      data: {
        code: body.code.toUpperCase(),
        type: body.type.toUpperCase(),
        owner: body.owner.toUpperCase(),
        tareWeightKg: body.tareWeightKg,
        maxGrossWeightKg: body.maxGrossWeightKg,
        maxVolumeM3: body.maxVolumeM3,
        compatibleAircraft: JSON.stringify(body.compatibleAircraft),
        location: upper(body.location),
        storageLocation: body.storageLocation ?? null,
        destination: upper(body.destination),
        via: upper(body.via),
        deferDest: upper(body.deferDest),
        loadIndicator: body.loadIndicator ?? null,
        stackUld: body.stackUld,
        contourCode: body.contourCode ?? null,
        contourDesc: body.contourDesc ?? null,
        manifestRemarks: body.manifestRemarks ?? null,
      },
    })
    await db.auditLog.create({
      data: {
        userId: caller.username ?? 'admin',
        action: 'ULD.REGISTER',
        entity: 'Uld',
        entityId: uld.code,
        detail: JSON.stringify({ code: uld.code, type: uld.type, owner: uld.owner, location: uld.location }),
      },
    })
    return ok({ uld }, 201)
  })
}

const patchSchema = z.object({
  id: z.string(),
  status: z.enum(['AVAILABLE', 'IN_USE', 'IN_TRANSIT', 'MAINTENANCE', 'DAMAGED']).optional(),
  location: z.string().optional(),
  remarks: z.string().optional(),
  // extended · assignment screen field maintenance
  type: z.string().optional(),
  owner: z.string().optional(),
  tareWeightKg: z.number().nonnegative().optional(),
  storageLocation: z.string().optional(),
  destination: z.string().optional(),
  via: z.string().optional(),
  deferDest: z.string().optional(),
  loadIndicator: z.string().optional(),
  stackUld: z.boolean().optional(),
  contourCode: z.string().optional(),
  contourDesc: z.string().optional(),
  manifestRemarks: z.string().optional(),
  scaleWeightKg: z.number().nonnegative().optional(),
  eqpWeightKg: z.number().nonnegative().optional(),
  hist: z.boolean().optional(),
})

/**
 * PATCH /api/ulds · update ULD status/location/ops fields.
 * Used by BOTH the ULD Fleet page ({id, status}) and the Assignment screen
 * (field maintenance). The business key `code` is deliberately NOT editable —
 * it is printed on tags, manifests and messages (same rule as participant code).
 */
export async function PATCH(req: Request) {
  return handler(async () => {
    const caller = authorize(req, 'uld.manage') // P-20
    const body = patchSchema.parse(await req.json())
    const { id, ...raw } = body
    const before = await db.uld.findUnique({ where: { id } })
    if (!before) throw new AppError('ULD not found', 404)

    const data: Prisma.UldUpdateInput = {}
    if (raw.status !== undefined) data.status = raw.status
    if (raw.location !== undefined) data.location = raw.location.toUpperCase().trim() || null
    if (raw.remarks !== undefined) data.remarks = raw.remarks
    if (raw.type !== undefined) data.type = raw.type.toUpperCase().trim()
    if (raw.owner !== undefined) data.owner = raw.owner.toUpperCase().trim()
    if (raw.tareWeightKg !== undefined) data.tareWeightKg = raw.tareWeightKg
    if (raw.storageLocation !== undefined) data.storageLocation = raw.storageLocation
    if (raw.destination !== undefined) data.destination = raw.destination.toUpperCase().trim() || null
    if (raw.via !== undefined) data.via = raw.via.toUpperCase().trim() || null
    if (raw.deferDest !== undefined) data.deferDest = raw.deferDest.toUpperCase().trim() || null
    if (raw.loadIndicator !== undefined) data.loadIndicator = raw.loadIndicator || null
    if (raw.stackUld !== undefined) data.stackUld = raw.stackUld
    if (raw.contourCode !== undefined) data.contourCode = raw.contourCode || null
    if (raw.contourDesc !== undefined) data.contourDesc = raw.contourDesc || null
    if (raw.manifestRemarks !== undefined) data.manifestRemarks = raw.manifestRemarks || null
    if (raw.scaleWeightKg !== undefined) data.scaleWeightKg = raw.scaleWeightKg
    if (raw.eqpWeightKg !== undefined) data.eqpWeightKg = raw.eqpWeightKg
    if (raw.hist !== undefined) data.hist = raw.hist

    const uld = await db.uld.update({ where: { id }, data, include: uldInclude })
    await db.auditLog.create({
      data: {
        userId: caller.username ?? 'admin',
        action: 'ULD.UPDATE',
        entity: 'Uld',
        entityId: uld.code,
        detail: JSON.stringify({ before: { status: before.status, location: before.location }, after: { status: uld.status, location: uld.location } }),
      },
    })
    return ok({ uld })
  })
}
