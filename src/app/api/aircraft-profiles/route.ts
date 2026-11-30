import { z } from 'zod'
import { db } from '@/lib/db'
import { handler, ok, authorize, authorizeRead, AppError } from '@/lib/api'

// ============================================================
// AIRCRAFT PROFILING API · default load configuration per type/route
// GET  /api/aircraft-profiles      -> list (+ flights using each code)
// POST /api/aircraft-profiles      -> create profile with deck positions
// Access: read = flight.read (ops visibility) · write = flight.manage
// (airline staff / admin) — profiles feed flight build-up and W/B checks,
// so only the same roles that create flights may change them.
// ============================================================

/** '' from an empty form input normalises to null · optional text field. */
const optText = (max: number, label: string) =>
  z.preprocess(
    (v) => (typeof v === 'string' && !v.trim() ? null : v),
    z.string().trim().max(max, `${label} max ${max} chars`).nullable().optional(),
  )

/** Optional IATA station code · '' -> null, otherwise exactly 3 letters. */
const optStation = (label: string) =>
  z.preprocess(
    (v) => (typeof v === 'string' && !v.trim() ? null : typeof v === 'string' ? v.trim().toUpperCase() : v),
    z
      .string()
      .regex(/^[A-Z]{3}$/, `${label} must be a 3-letter IATA station (LHE)`)
      .nullable()
      .optional(),
  )

/** Optional number · '' -> null (cap not set), negatives rejected. */
const optNum = (max: number) =>
  z.preprocess(
    (v) => (v === '' || v === undefined ? null : v),
    z.number().nonnegative().max(max).nullable().optional(),
  )

const positionSchema = z.object({
  deck: z.enum(['MAIN', 'LOWER']).default('LOWER'),
  name: z.string().trim().min(1, 'Position name required').max(10),
  uldType: optText(6, 'ULD type'),
  maxWeightKg: optNum(500000),
  maxVolumeM3: optNum(100000),
  seq: z.number().int().min(0).optional(),
})

const profileSchema = z.object({
  code: z
    .string()
    .trim()
    .min(2, 'Aircraft type code required (77W)')
    .max(10)
    .transform((s) => s.toUpperCase()),
  name: z.string().trim().min(2, 'Aircraft name required').max(80),
  iataCode: optText(3, 'IATA code'),
  category: z.enum(['PASSENGER', 'CARGO', 'COMBI']).default('PASSENGER'),
  carrierCode: optText(4, 'Carrier'),
  registration: optText(12, 'Registration'),
  origin: optStation('Origin'),
  destination: optStation('Destination'),
  effectiveFrom: z
    .preprocess((v) => (typeof v === 'string' && !v.trim() ? null : v), z.string().datetime().nullable().optional()),
  defaultWeightKg: z.number().nonnegative().max(1000000).default(0),
  defaultVolumeM3: z.number().nonnegative().max(1000000).default(0),
  freeSaleWeightKg: z.number().nonnegative().max(1000000).default(0),
  freeSaleVolumeM3: z.number().nonnegative().max(1000000).default(0),
  ffrWeightKg: z.number().nonnegative().max(1000000).default(0),
  ffrVolumeM3: z.number().nonnegative().max(1000000).default(0),
  maxPayloadKg: z.number().nonnegative().max(1000000).default(0),
  maxVolumeM3: z.number().nonnegative().max(1000000).default(0),
  overbookWeightPct: z.number().min(0).max(100).default(0),
  overbookVolumePct: z.number().min(0).max(100).default(0),
  allowedUldTypes: z.array(z.string().trim().min(2).max(6)).max(20).optional().default([]),
  positions: z.array(positionSchema).max(100).optional().default([]),
})

type ProfileInput = z.infer<typeof profileSchema>

/** Build the Prisma nested-create for deck positions (display order = array order). */
function positionData(input: ProfileInput) {
  return input.positions.map((p, i) => ({
    deck: p.deck,
    name: p.name.toUpperCase(),
    uldType: p.uldType ? p.uldType.toUpperCase() : null,
    maxWeightKg: p.maxWeightKg ?? null,
    maxVolumeM3: p.maxVolumeM3 ?? null,
    seq: p.seq ?? i,
  }))
}

/** Human-readable lane label for toasts/audit (LHE-RUH or type-wide). */
function lane(o: string | null | undefined, d: string | null | undefined) {
  return o && d ? `${o}-${d}` : 'type-wide'
}

/** GET · list every profile with its deck layout + how many flights use the code. */
export async function GET(req: Request) {
  return handler(async () => {
    authorizeRead(req, 'flight.read')
    const profiles = await db.aircraftProfile.findMany({
      include: { positions: { orderBy: [{ deck: 'asc' }, { seq: 'asc' }, { name: 'asc' }] } },
      orderBy: [{ code: 'asc' }, { origin: 'asc' }, { destination: 'asc' }],
    })
    // Soft reference (code string, no FK) -> usage count comes from a grouped
    // flight query instead of an include; one round-trip for the whole list.
    const flightsByType = await db.flight.groupBy({
      by: ['aircraftTypeCode'],
      _count: { _all: true },
    })
    const usage = new Map(flightsByType.map((f) => [f.aircraftTypeCode, f._count._all]))
    return ok({
      profiles: profiles.map((p) => ({ ...p, flightsUsingCode: usage.get(p.code) ?? 0 })),
    })
  })
}

/** POST · create a profile (duplicate type+lane rejected with a clean 409). */
export async function POST(req: Request) {
  return handler(async () => {
    const caller = authorize(req, 'flight.manage')
    const body = profileSchema.parse(await req.json())

    // (code + origin + destination) is the business key of a profile · the
    // API-level check gives a clear message; SQLite NULL semantics would make
    // a composite unique index silently accept duplicates (see schema notes).
    const dupe = await db.aircraftProfile.findFirst({
      where: { code: body.code, origin: body.origin ?? null, destination: body.destination ?? null },
      select: { id: true },
    })
    if (dupe) {
      throw new AppError(`Profile already exists for ${body.code} on ${lane(body.origin, body.destination)}`, 409)
    }

    const profile = await db.aircraftProfile.create({
      data: {
        code: body.code,
        name: body.name,
        iataCode: body.iataCode ?? null,
        category: body.category,
        carrierCode: body.carrierCode ?? null,
        registration: body.registration ?? null,
        origin: body.origin ?? null,
        destination: body.destination ?? null,
        effectiveFrom: body.effectiveFrom ? new Date(body.effectiveFrom) : null,
        defaultWeightKg: body.defaultWeightKg,
        defaultVolumeM3: body.defaultVolumeM3,
        freeSaleWeightKg: body.freeSaleWeightKg,
        freeSaleVolumeM3: body.freeSaleVolumeM3,
        ffrWeightKg: body.ffrWeightKg,
        ffrVolumeM3: body.ffrVolumeM3,
        maxPayloadKg: body.maxPayloadKg,
        maxVolumeM3: body.maxVolumeM3,
        overbookWeightPct: body.overbookWeightPct,
        overbookVolumePct: body.overbookVolumePct,
        allowedUldTypes: JSON.stringify(body.allowedUldTypes),
        positions: { create: positionData(body) },
      },
      include: { positions: { orderBy: [{ deck: 'asc' }, { seq: 'asc' }] } },
    })

    await db.auditLog.create({
      data: {
        userId: caller.username ?? 'admin',
        action: 'AIRCRAFT_PROFILE.CREATE',
        entity: 'AircraftProfile',
        entityId: profile.id,
        detail: JSON.stringify({ code: profile.code, lane: lane(profile.origin, profile.destination), category: profile.category }),
      },
    })
    return ok({ profile }, 201)
  })
}
