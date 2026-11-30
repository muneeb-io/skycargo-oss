import { z } from 'zod'
import { db } from '@/lib/db'
import { handler, ok, fail, authorize, authorizeRead } from '@/lib/api'

/**
 * USER SCREEN HISTORY
 * ("jo user jis screen per kam kry us ki history honi chiay")
 *
 * POST /api/history  · record a page visit: ENTER when the user opens a
 *                      module, LEAVE (with measured duration) when they
 *                      navigate away or the tab closes.
 * GET  /api/history  · per-user screen history with filters
 *                      (username, pageKey, since, days, q) — the Audit
 *                      & History screen reads this.
 */

const enterSchema = z.object({
  action: z.literal('enter'),
  pageKey: z.string().min(1).max(60),
  pageTitle: z.string().max(120).default(''),
})

const leaveSchema = z.object({
  action: z.literal('leave'),
  visitId: z.string().min(1),
  recordRef: z.string().max(60).optional(),
})

const bodySchema = z.discriminatedUnion('action', [enterSchema, leaveSchema])

export async function POST(req: Request) {
  return handler(async () => {
    const caller = authorize(req, 'shipment.track')
    const body = bodySchema.parse(await req.json())
    const username = caller.username ?? 'demo'

    if (body.action === 'enter') {
      const visit = await db.pageVisit.create({
        data: {
          username,
          name: username,
          role: caller.role ?? '-',
          station: caller.station ?? '-',
          pageKey: body.pageKey,
          pageTitle: body.pageTitle || body.pageKey,
          enteredAt: new Date(),
        },
      })
      return ok({ visitId: visit.id })
    }

    // leave: close the visit and store the measured duration
    const visit = await db.pageVisit.findUnique({ where: { id: body.visitId } })
    if (!visit) return ok({ visitId: body.visitId, closed: false }) // idempotent on unknown id
    const now = Date.now()
    const durationMs = Math.min(Math.max(now - new Date(visit.enteredAt).getTime(), 0), 12 * 3600 * 1000)
    await db.pageVisit.update({
      where: { id: visit.id },
      data: { leftAt: new Date(now), durationMs, recordRef: body.recordRef ?? visit.recordRef },
    })
    return ok({ visitId: visit.id, closed: true, durationMs })
  })
}

export async function GET(req: Request) {
  return handler(async () => {
    authorizeRead(req, 'user.read')
    const url = new URL(req.url)
    const username = url.searchParams.get('username')
    const pageKey = url.searchParams.get('pageKey')
    const days = Number.parseInt(url.searchParams.get('days') ?? '7', 10)
    const q = url.searchParams.get('q')?.trim()

    const since = new Date(Date.now() - Math.min(Math.max(days, 1), 90) * 86400000)
    const visits = await db.pageVisit.findMany({
      where: {
        enteredAt: { gte: since },
        ...(username && username !== 'ALL' ? { username } : {}),
        ...(pageKey && pageKey !== 'ALL' ? { pageKey } : {}),
        ...(q ? { OR: [{ username: { contains: q } }, { pageTitle: { contains: q } }, { recordRef: { contains: q } }] } : {}),
      },
      orderBy: { enteredAt: 'desc' },
      take: 300,
    })

    // per-user + per-page aggregates for the summary chips
    const byUser = new Map<string, { username: string; name: string; role: string; visits: number; minutes: number }>()
    const byPage = new Map<string, { pageKey: string; title: string; visits: number; minutes: number }>()
    for (const v of visits) {
      const u = byUser.get(v.username) ?? { username: v.username, name: v.name, role: v.role, visits: 0, minutes: 0 }
      u.visits += 1
      u.minutes += v.durationMs / 60000
      byUser.set(v.username, u)
      const p = byPage.get(v.pageKey) ?? { pageKey: v.pageKey, title: v.pageTitle, visits: 0, minutes: 0 }
      p.visits += 1
      p.minutes += v.durationMs / 60000
      byPage.set(v.pageKey, p)
    }

    return ok({
      visits,
      byUser: [...byUser.values()].map((u) => ({ ...u, minutes: Math.round(u.minutes) })).sort((a, b) => b.minutes - a.minutes),
      byPage: [...byPage.values()].map((p) => ({ ...p, minutes: Math.round(p.minutes) })).sort((a, b) => b.visits - a.visits),
      summary: { visits: visits.length, users: byUser.size, pages: byPage.size },
    })
  })
}
