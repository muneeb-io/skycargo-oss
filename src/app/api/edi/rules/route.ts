import { z } from 'zod'
import { db } from '@/lib/db'
import { handler, ok, authorize, AppError } from '@/lib/api'
import { auditLog } from '@/lib/audit'
import { LEGS, ROUTE_MESSAGE_TYPES, SCOPES } from '@/lib/cargo/edi-routing'

/**
 * /api/edi/rules · map "message type + leg + scope" to an address book entry.
 *   POST   create rule   (ADMIN · 'edi.manage')
 *   PATCH  toggle / reprioritize (ADMIN)
 *   DELETE remove rule   (ADMIN)
 *
 * Validation is referential: scopeValue must point at a real station/zone;
 * addressId at a real, non-deleted address. The resolver then guarantees
 * FWB/FSU/FHL/FFM/FMA reach the configured origin/destination recipients.
 */

const ruleBase = z.object({
  messageType: z.enum(ROUTE_MESSAGE_TYPES),
  leg: z.enum(LEGS),
  scope: z.enum(SCOPES),
  priority: z.number().int().min(1).max(999).default(100),
  active: z.boolean().default(true),
  notes: z.string().trim().max(200).nullable().optional(),
})

const createSchema = ruleBase
  .extend({
    scopeValue: z.string().trim().max(12).default('*'),
    addressId: z.string().min(1),
    addressCode: z.string().trim().toUpperCase().max(12).optional(), // alternative to addressId for the UI
  })
  .superRefine((val, ctx) => {
    if (val.scope === 'GLOBAL' && val.scopeValue !== '*') {
      ctx.addIssue({ code: 'custom', message: 'GLOBAL rules use "*" as scopeValue', path: ['scopeValue'] })
    }
    if (val.scope !== 'GLOBAL' && val.scopeValue === '*') {
      ctx.addIssue({ code: 'custom', message: `${val.scope} rules need a concrete scopeValue`, path: ['scopeValue'] })
    }
  })

const patchSchema = z.object({
  id: z.string().min(1),
  active: z.boolean().optional(),
  priority: z.number().int().min(1).max(999).optional(),
})

const deleteSchema = z.object({ id: z.string().min(1) })

export async function POST(req: Request) {
  return handler(async () => {
    const caller = authorize(req, 'edi.manage')
    const body = createSchema.parse(await req.json())

    // referential checks (string columns, so we enforce them here)
    if (body.scope === 'STATION') {
      const ap = await db.airport.findUnique({ where: { iata: body.scopeValue } })
      if (!ap) throw new AppError(`Unknown station ${body.scopeValue} · register the airport first`, 422)
    }
    if (body.scope === 'ZONE') {
      const zn = await db.zone.findUnique({ where: { code: body.scopeValue } })
      if (!zn) throw new AppError(`Unknown zone ${body.scopeValue} · create it first`, 422)
    }
    const address = body.addressId
      ? await db.ediAddress.findUnique({ where: { id: body.addressId } })
      : await db.ediAddress.findUnique({ where: { code: body.addressCode ?? '' } })
    if (!address) throw new AppError('Target address not found in the address book', 422)
    if (!address.active) throw new AppError(`Address ${address.code} is inactive · activate it before wiring rules`, 422)

    const rule = await db.routingRule.create({
      data: {
        messageType: body.messageType,
        leg: body.leg,
        scope: body.scope,
        scopeValue: body.scopeValue,
        addressId: address.id,
        priority: body.priority,
        active: body.active,
        notes: body.notes ?? null,
      },
    })
    await auditLog(caller, 'EDI.RULE.CREATE', 'RoutingRule', `${body.messageType}/${body.leg}/${body.scope}:${body.scopeValue}`, { address: address.code })
    return ok({ rule }, 201)
  })
}

export async function PATCH(req: Request) {
  return handler(async () => {
    const caller = authorize(req, 'edi.manage')
    const body = patchSchema.parse(await req.json())
    const existing = await db.routingRule.findUnique({ where: { id: body.id }, include: { address: true } })
    if (!existing) throw new AppError('Rule not found', 404)
    const data: Record<string, unknown> = {}
    for (const k of ['active', 'priority'] as const) if (body[k] !== undefined) data[k] = body[k]
    const rule = await db.routingRule.update({ where: { id: body.id }, data })
    await auditLog(caller, 'EDI.RULE.UPDATE', 'RoutingRule', `${existing.messageType}/${existing.leg}/${existing.scope}:${existing.scopeValue}`, data)
    return ok({ rule })
  })
}

export async function DELETE(req: Request) {
  return handler(async () => {
    const caller = authorize(req, 'edi.manage')
    const body = deleteSchema.parse(await req.json())
    const existing = await db.routingRule.findUnique({ where: { id: body.id } })
    if (!existing) throw new AppError('Rule not found', 404)
    await db.routingRule.delete({ where: { id: body.id } })
    await auditLog(caller, 'EDI.RULE.DELETE', 'RoutingRule', `${existing.messageType}/${existing.leg}/${existing.scope}:${existing.scopeValue}`, {
      addressId: existing.addressId,
    })
    return ok({ deleted: true })
  })
}
