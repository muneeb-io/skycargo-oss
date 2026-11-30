import { db } from '@/lib/db'
import { handler, ok, authorizeRead } from '@/lib/api'

/**
 * GET /api/tracking/live · live operations snapshot for the tracking view.
 * Active AWBs (not yet delivered/cancelled) with journey progress derived
 * from their latest FSU status; consumed by the dashboard + polling fallback.
 */

const STAGE_ORDER = ['BKD', 'FOH', 'RCS', 'MAN', 'DEP', 'ARR', 'RCF', 'NFD', 'DLV']
const STAGE_PCT: Record<string, number> = {
  BKD: 5, FOH: 12, RCS: 20, MAN: 35, DEP: 45, ARR: 80, RCF: 86, NFD: 92, DLV: 100,
}

export async function GET(req: Request) {
  return handler(async () => {
    await authorizeRead(req, 'shipment.track')
    const awbs = await db.awb.findMany({
      where: { status: { notIn: ['DLV', 'CAN'] } },
      include: {
        statusEvents: { orderBy: { eventTime: 'desc' }, take: 1 },
        agent: { select: { code: true, name: true } },
        _count: { select: { statusEvents: true } },
      },
      orderBy: { updatedAt: 'desc' },
      take: 60,
    })
    const live = awbs.map((a) => {
      const idx = STAGE_ORDER.indexOf(a.status)
      const pct = a.status === 'DEP' ? 60 : STAGE_PCT[a.status] ?? 10
      return {
        id: a.id,
        number: a.number,
        origin: a.origin,
        destination: a.destination,
        status: a.status,
        stageIndex: idx < 0 ? 0 : idx,
        progressPct: pct,
        pieces: a.pieces,
        weightKg: a.chargeableWeightKg,
        commodity: a.commodityCode,
        isDgr: a.isDgr,
        lastEvent: a.statusEvents[0]
          ? { status: a.statusEvents[0].status, station: a.statusEvents[0].station, eventTime: a.statusEvents[0].eventTime, remarks: a.statusEvents[0].remarks }
          : null,
        agent: a.agent ? { code: a.agent.code, name: a.agent.name } : null,
        eventCount: a._count.statusEvents,
        updatedAt: a.updatedAt,
      }
    })
    const stats = {
      active: live.length,
      inAir: live.filter((l) => l.status === 'DEP').length,
      deliveredToday: 0, // enriched client-side from socket ticks
      tonnageInAir: Math.round(live.filter((l) => l.status === 'DEP').reduce((s, l) => s + l.weightKg, 0) / 100) / 10,
    }
    // `kpis` mirrors the socket snapshot shape so the UI can consume either
    return ok({
      shipments: live,
      stats,
      kpis: { active: stats.active, inAir: stats.inAir, delivered24h: stats.deliveredToday, tonnageInAir: stats.tonnageInAir },
      stageOrder: STAGE_ORDER,
      serverTime: new Date().toISOString(),
    })
  })
}
