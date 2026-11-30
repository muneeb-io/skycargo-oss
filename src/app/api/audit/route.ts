import { z } from 'zod'
import { db } from '@/lib/db'
import { handler, ok, authorize, authorizeRead } from '@/lib/api'

/**
 * AUDIT TRAIL — SEPARATE from the screen history
 * ("audit trail alag say honi chiay")
 *
 * AuditLog rows are written by every mutating route (ACCEPTANCE_RCS,
 * AWB_FWB_RESEND, USER_CREATE, booking edits, locks, …). This endpoint
 * is the dedicated read view for the compliance / security team:
 * filterable by user, entity, action, date window and free text, with
 * per-user and per-entity aggregates.
 *
 * POST /api/audit · annotate an external audit note (manual entries by
 * the security officer, marked AUDIT_MANUAL in the trail).
 */

export async function GET(req: Request) {
  return handler(async () => {
    authorizeRead(req, 'user.read')
    const url = new URL(req.url)
    const userId = url.searchParams.get('userId')
    const entity = url.searchParams.get('entity')
    const action = url.searchParams.get('action')
    const days = Number.parseInt(url.searchParams.get('days') ?? '7', 10)
    const q = url.searchParams.get('q')?.trim()
    const page = Math.max(Number.parseInt(url.searchParams.get('page') ?? '1', 10), 1)
    const take = 100

    const since = new Date(Date.now() - Math.min(Math.max(days, 1), 180) * 86400000)
    const where = {
      createdAt: { gte: since },
      ...(userId && userId !== 'ALL' ? { userId } : {}),
      ...(entity && entity !== 'ALL' ? { entity } : {}),
      ...(action && action !== 'ALL' ? { action } : {}),
      ...(q ? { OR: [{ userId: { contains: q } }, { entity: { contains: q } }, { entityId: { contains: q } }, { detail: { contains: q } }, { action: { contains: q } }] } : {}),
    }

    const [rows, total, entities, actions, users] = await Promise.all([
      db.auditLog.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (page - 1) * take, take }),
      db.auditLog.count({ where }),
      db.auditLog.findMany({ select: { entity: true }, distinct: ['entity'] }),
      db.auditLog.findMany({ select: { action: true }, distinct: ['action'], take: 200 }),
      db.auditLog.findMany({ select: { userId: true }, distinct: ['userId'], take: 100 }),
    ])

    // per-user activity mix over the same window (for the summary panel)
    const byUser = new Map<string, { userId: string; events: number }>()
    const windowRows = await db.auditLog.findMany({ where: { createdAt: { gte: since } }, select: { userId: true }, take: 5000 })
    for (const r of windowRows) byUser.set(r.userId, { userId: r.userId, events: (byUser.get(r.userId)?.events ?? 0) + 1 })

    return ok({
      rows,
      total,
      page,
      pages: Math.max(Math.ceil(total / take), 1),
      facets: {
        entities: entities.map((e) => e.entity).sort(),
        actions: actions.map((a) => a.action).sort(),
        users: users.map((u) => u.userId).sort(),
      },
      byUser: [...byUser.values()].sort((a, b) => b.events - a.events).slice(0, 12),
      summary: { total, windowDays: days },
    })
  })
}

const noteSchema = z.object({
  note: z.string().min(3).max(500),
  entityId: z.string().max(80).optional(),
})

/** POST /api/audit · manual audit annotation by the security officer. */
export async function POST(req: Request) {
  return handler(async () => {
    const caller = authorize(req, 'user.read')
    const body = noteSchema.parse(await req.json())
    const row = await db.auditLog.create({
      data: {
        userId: caller.username ?? 'system',
        action: 'AUDIT_MANUAL',
        entity: 'AUDIT_NOTE',
        entityId: body.entityId ?? null,
        detail: body.note,
      },
    })
    return ok({ row })
  })
}
