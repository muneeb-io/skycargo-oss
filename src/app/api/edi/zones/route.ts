import { z } from 'zod'
import { db } from '@/lib/db'
import { handler, ok, authorize, authorizeRead, AppError } from '@/lib/api'
import { auditLog } from '@/lib/audit'

/**
 * /api/edi/zones · regional groupings of stations used as routing fallback.
 *   POST   create a zone            (ADMIN · 'edi.manage')
 *   PATCH  rename / notes / active  (ADMIN)
 * Station membership is managed via PATCH /api/edi (op: assign-zone).
 */

const createSchema = z.object({
  code: z.string().trim().toUpperCase().regex(/^[A-Z0-9-]{2,12}$/, 'zone code: 2-12 uppercase letters/digits/hyphens (e.g. PK-NORTH)'),
  name: z.string().trim().min(2).max(60),
  notes: z.string().trim().max(200).nullable().optional(),
})

const patchSchema = z.object({
  id: z.string().min(1),
  name: z.string().trim().min(2).max(60).optional(),
  notes: z.string().trim().max(200).nullable().optional(),
})

/** GET · zone list for the Admin → Airports zone selector and EDI Routing.
 *  Master data · same read gate as stations (shipment.track). */
export async function GET(req: Request) {
  return handler(async () => {
    authorizeRead(req, 'shipment.track')
    const zones = await db.zone.findMany({ select: { code: true, name: true }, orderBy: { code: 'asc' } })
    return ok({ zones })
  })
}

export async function POST(req: Request) {
  return handler(async () => {
    const caller = authorize(req, 'edi.manage')
    const body = createSchema.parse(await req.json())
    const existing = await db.zone.findUnique({ where: { code: body.code } })
    if (existing) throw new AppError(`Zone ${body.code} already exists`, 409)
    const zone = await db.zone.create({ data: { code: body.code, name: body.name, notes: body.notes ?? null } })
    await auditLog(caller, 'EDI.ZONE.CREATE', 'Zone', zone.code, { name: zone.name })
    return ok({ zone }, 201)
  })
}

export async function PATCH(req: Request) {
  return handler(async () => {
    const caller = authorize(req, 'edi.manage')
    const body = patchSchema.parse(await req.json())
    const existing = await db.zone.findUnique({ where: { id: body.id } })
    if (!existing) throw new AppError('Zone not found', 404)
    const data: Record<string, unknown> = {}
    for (const k of ['name', 'notes'] as const) if (body[k] !== undefined) data[k] = body[k]
    const zone = await db.zone.update({ where: { id: body.id }, data })
    await auditLog(caller, 'EDI.ZONE.UPDATE', 'Zone', existing.code, data)
    return ok({ zone })
  })
}
