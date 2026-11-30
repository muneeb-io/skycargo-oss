import { z } from 'zod'
import { db } from '@/lib/db'
import { handler, ok, authorize, AppError } from '@/lib/api'
import { getCaller } from '@/lib/auth'
import { requireDuty } from '@/lib/cargo/duty'

// ============================================================
// AIRCRAFT PROFILE ITEM API
// PATCH  /api/aircraft-profiles/[id]  -> full-profile update (layout replace)
// DELETE /api/aircraft-profiles/[id]  -> remove profile (+ cascade positions)
// Both are flight.manage (airline staff / admin) · same gate as POST so an
// agent can never edit the capacity plan even with a crafted request.
// DUTY LAYER (Round 4): deletion additionally requires the Cargospot
// duty AIRCRAFT_TYPE_ (xlsx: "Allow change of Aircraft Types") at permit
// ≥ 1 for non-ADMIN callers — role RBAC is coarse, duties refine it.
// ============================================================

const optText = (max: number, label: string) =>
  z.preprocess(
    (v) => (typeof v === 'string' && !v.trim() ? null : v),
    z.string().trim().max(max, `${label} max ${max} chars`).nullable().optional(),
  )

const optStation = (label: string) =>
  z.preprocess(
    (v) => (typeof v === 'string' && !v.trim() ? null : typeof v === 'string' ? v.trim().toUpperCase() : v),
    z
      .string()
      .regex(/^[A-Z]{3}$/, `${label} must be a 3-letter IATA station (LHE)`)
      .nullable()
      .optional(),
  )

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

// PATCH carries the FULL profile (the editor dialog submits everything it
// showed) · full-replace semantics keep the API and the UI perfectly in
// sync: what the operator saw is what gets stored, no patch-merge drift.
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

function lane(o: string | null | undefined, d: string | null | undefined) {
  return o && d ? `${o}-${d}` : 'type-wide'
}

/** PATCH · update profile; deck layout rows are replaced wholesale (atomic
 * nested write, no orphan positions even on partial failure). */
export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  return handler(async () => {
    const caller = authorize(req, 'flight.manage')
    const { id } = await ctx.params // Next 16: params is a Promise
    const body = profileSchema.parse(await req.json())

    const before = await db.aircraftProfile.findUnique({ where: { id } })
    if (!before) throw new AppError('Aircraft profile not found', 404)

    // Business key still unique · a lane edit must not collide with another profile.
    const dupe = await db.aircraftProfile.findFirst({
      where: { id: { not: id }, code: body.code, origin: body.origin ?? null, destination: body.destination ?? null },
      select: { id: true },
    })
    if (dupe) {
      throw new AppError(`Profile already exists for ${body.code} on ${lane(body.origin, body.destination)}`, 409)
    }

    const profile = await db.aircraftProfile.update({
      where: { id },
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
        positions: { deleteMany: {}, create: positionData(body) },
      },
      include: { positions: { orderBy: [{ deck: 'asc' }, { seq: 'asc' }] } },
    })

    await db.auditLog.create({
      data: {
        userId: caller.username ?? 'admin',
        action: 'AIRCRAFT_PROFILE.UPDATE',
        entity: 'AircraftProfile',
        entityId: profile.id,
        detail: JSON.stringify({
          before: { code: before.code, lane: lane(before.origin, before.destination), maxPayloadKg: before.maxPayloadKg, maxVolumeM3: before.maxVolumeM3, category: before.category },
          after: { code: profile.code, lane: lane(profile.origin, profile.destination), maxPayloadKg: profile.maxPayloadKg, maxVolumeM3: profile.maxVolumeM3, category: profile.category },
        }),
      },
    })
    return ok({ profile })
  })
}

/** DELETE · flights reference the type by CODE (soft), so deleting a profile
 * never breaks flight history · the audit row keeps the removed config. */
export async function DELETE(req: Request, ctx: { params: Promise<{ id: string }> }) {
  return handler(async () => {
    const caller = authorize(req, 'flight.manage')
    // Cargospot parity: AIRCRAFT_TYPE_ duty refines the coarse flight.manage
    // role gate · ADMIN passes unconditionally (SUPER_ analogue)
    await requireDuty(getCaller(req), 'AIRCRAFT_TYPE_', 1)
    const { id } = await ctx.params
    const profile = await db.aircraftProfile.findUnique({ where: { id } })
    if (!profile) throw new AppError('Aircraft profile not found', 404)

    await db.aircraftProfile.delete({ where: { id } })
    await db.auditLog.create({
      data: {
        userId: caller.username ?? 'admin',
        action: 'AIRCRAFT_PROFILE.DELETE',
        entity: 'AircraftProfile',
        entityId: profile.id,
        detail: JSON.stringify({ code: profile.code, lane: lane(profile.origin, profile.destination) }),
      },
    })
    return ok({ deleted: true })
  })
}
