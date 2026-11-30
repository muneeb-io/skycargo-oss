import { z } from 'zod'
import { db } from '@/lib/db'
import { handler, ok, authorize, AppError } from '@/lib/api'
import { auditLog } from '@/lib/audit'
import { EDI_CHANNELS } from '@/lib/cargo/edi-routing'

/**
 * /api/edi/addresses · the partner EDI ADDRESS BOOK (Admin → EDI Routing).
 *
 *   POST   create an address      (ADMIN · 'edi.manage', carried by '*')
 *   PATCH  toggle active / edit   (ADMIN)
 *   DELETE remove an address      (ADMIN; refuses while rules reference it)
 *
 * Endpoint format is validated PER CHANNEL:
 *   SITA      → 6-8 char Type B address (e.g. LHESQXA)
 *   SMTP      → RFC-style email
 *   ONERECORD → https base URL of the participant's ONE Record node
 *   WEBHOOK   → https callback URL
 * Outbound URLs are https-only and never IP literals (SSRF hygiene);
 * the website does not fetch them, but stored config must still be safe
 * to export to the dispatch layer.
 */

// SSRF hygiene for stored endpoints: https only, no IP-literal or
// localhost-style hosts, no credentials-in-URL.
const httpsUrl = z
  .string()
  .trim()
  .max(255)
  .refine((v) => /^https:\/\/[^\s/@]+(\.[^\s/@]+)+(\/[^\s]*)?$/.test(v), 'must be a valid https URL')
  .refine((v) => {
    try {
      const u = new URL(v)
      return !/^(\d{1,3}\.){3}\d{1,3}$/.test(u.hostname) && !u.hostname.includes('localhost') && u.username === '' && u.password === ''
    } catch {
      return false
    }
  }, 'host must be a public domain (no IP literals, no localhost, no embedded credentials)')

const baseSchema = z.object({
  code: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9]{5,8}$/, 'address code: 5-8 uppercase letters/digits (SITA Type B style, e.g. LHESQXA)'),
  channel: z.enum(EDI_CHANNELS),
  partyName: z.string().trim().min(2).max(80),
  airlineCode: z.string().trim().toUpperCase().regex(/^[A-Z0-9]{2}$/, '2-letter airline designator').default('SQX'),
  station: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/).nullable().optional(),
  zoneCode: z.string().trim().toUpperCase().regex(/^[A-Z0-9-]{2,12}$/).nullable().optional(),
  priority: z.number().int().min(1).max(999).default(100),
  active: z.boolean().default(true),
  notes: z.string().trim().max(200).nullable().optional(),
})

const createSchema = baseSchema
  .extend({
    endpoint: z.string().trim().min(4).max(255),
  })
  .superRefine((val, ctx) => {
    // endpoint format is channel-specific
    if (val.channel === 'SITA' && !/^[A-Z0-9]{5,8}$/.test(val.endpoint)) {
      ctx.addIssue({ code: 'custom', message: 'SITA endpoint must be a 5-8 char Type B address', path: ['endpoint'] })
    }
    if (val.channel === 'SMTP' && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(val.endpoint)) {
      ctx.addIssue({ code: 'custom', message: 'SMTP endpoint must be a valid email address', path: ['endpoint'] })
    }
    if ((val.channel === 'ONERECORD' || val.channel === 'WEBHOOK') && !httpsUrl.safeParse(val.endpoint).success) {
      ctx.addIssue({ code: 'custom', message: 'ONE Record / webhook endpoint must be a public https URL', path: ['endpoint'] })
    }
    // scope exclusivity: an address is station-scoped OR zone-scoped OR global
    if (val.station && val.zoneCode) {
      ctx.addIssue({ code: 'custom', message: 'Pick one scope: station or zone (leave the other empty)', path: ['station'] })
    }
  })

const patchSchema = z.object({
  id: z.string().min(1),
  active: z.boolean().optional(),
  priority: z.number().int().min(1).max(999).optional(),
  endpoint: z.string().trim().min(4).max(255).optional(),
  partyName: z.string().trim().min(2).max(80).optional(),
  notes: z.string().trim().max(200).nullable().optional(),
})

const deleteSchema = z.object({ id: z.string().min(1) })

/** Validate that referenced scope targets exist (FK-style checks the string
 * columns can't express). Throws 422 with a safe message on failure. */
async function assertScopeTargets(station?: string | null, zoneCode?: string | null) {
  if (station) {
    const hit = await db.airport.findUnique({ where: { iata: station } })
    if (!hit) throw new AppError(`Unknown station ${station} · add the airport first`, 422)
  }
  if (zoneCode) {
    const hit = await db.zone.findUnique({ where: { code: zoneCode } })
    if (!hit) throw new AppError(`Unknown zone ${zoneCode}`, 422)
  }
}

export async function POST(req: Request) {
  return handler(async () => {
    const caller = authorize(req, 'edi.manage')
    const body = createSchema.parse(await req.json())
    await assertScopeTargets(body.station ?? null, body.zoneCode ?? null)
    const address = await db.ediAddress.create({
      data: {
        code: body.code,
        channel: body.channel,
        endpoint: body.endpoint,
        partyName: body.partyName,
        airlineCode: body.airlineCode,
        station: body.station ?? null,
        zoneCode: body.zoneCode ?? null,
        priority: body.priority,
        active: body.active,
        notes: body.notes ?? null,
      },
    })
    await auditLog(caller, 'EDI.ADDRESS.CREATE', 'EdiAddress', address.code, { channel: body.channel, station: body.station, zone: body.zoneCode })
    return ok({ address }, 201)
  })
}

export async function PATCH(req: Request) {
  return handler(async () => {
    const caller = authorize(req, 'edi.manage')
    const body = patchSchema.parse(await req.json())
    const existing = await db.ediAddress.findUnique({ where: { id: body.id } })
    if (!existing) throw new AppError('Address not found', 404)
    const data: Record<string, unknown> = {}
    for (const k of ['active', 'priority', 'endpoint', 'partyName', 'notes'] as const) {
      if (body[k] !== undefined) data[k] = body[k]
    }
    const address = await db.ediAddress.update({ where: { id: body.id }, data })
    await auditLog(caller, 'EDI.ADDRESS.UPDATE', 'EdiAddress', existing.code, data)
    return ok({ address })
  })
}

export async function DELETE(req: Request) {
  return handler(async () => {
    const caller = authorize(req, 'edi.manage')
    const body = deleteSchema.parse(await req.json())
    const existing = await db.ediAddress.findUnique({ where: { id: body.id }, include: { _count: { select: { rules: true } } } })
    if (!existing) throw new AppError('Address not found', 404)
    if (existing._count.rules > 0) {
      // cascade would silently rewire routing · refuse and tell the admin
      throw new AppError(`Address ${existing.code} is used by ${existing._count.rules} routing rule(s) · delete or retarget those rules first`, 409)
    }
    await db.ediAddress.delete({ where: { id: body.id } })
    await auditLog(caller, 'EDI.ADDRESS.DELETE', 'EdiAddress', existing.code, { channel: existing.channel })
    return ok({ deleted: existing.code })
  })
}
