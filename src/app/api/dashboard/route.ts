import { db } from '@/lib/db'
import { handler, ok, authorizeRead } from '@/lib/api'

/**
 * GET /api/dashboard            → legacy full overview (all sections · kept for compat)
 * GET /api/dashboard?view=…     → ROLE DASHBOARDS (user requirement: every role gets
 *   its own organized dashboard):
 *   operations — flights board (departures, load, discrepancies, FSU feed)
 *   revenue    — management view (revenue / tonnage / yield / top lanes / payment mix)
 *   invoicing  — pending invoices (CASS files, non-CASS, general) + aging
 *   audit      — auditor view (audit trail, screen history per user, activity)
 * Each view authorizes against its own permission (defense in depth — the shell
 * also hides the tabs, but hiding alone is not security).
 */

export async function GET(req: Request) {
  return handler(async () => {
    const view = new URL(req.url).searchParams.get('view')
    if (view === 'operations') return operationsView(req)
    if (view === 'revenue') return revenueView(req)
    if (view === 'invoicing') return invoicingView(req)
    if (view === 'audit') return auditView(req)
    return legacyOverview(req)
  })
}

// ---------------------------------------------------------------- OPERATIONS
async function operationsView(req: Request) {
  return handler(async () => {
    authorizeRead(req, 'flight.read')
    const now = new Date()
    const dayEnd = new Date(now.getTime() + 24 * 36e5)

    const [flights, discrepancies, recentEvents, pendingBookings, uldsInBuild] = await Promise.all([
      db.flight.findMany({
        where: { std: { gte: new Date(now.getTime() - 12 * 36e5), lte: new Date(now.getTime() + 48 * 36e5) } },
        orderBy: { std: 'asc' },
        take: 16,
        include: {
          bookings: { where: { awbId: { not: null }, status: { in: ['CONFIRMED', 'COMPLETED'] } }, include: { awb: { select: { chargeableWeightKg: true, pieces: true, status: true } } } },
          uldAssignments: { select: { uldId: true } },
        },
      }),
      db.discrepancy.findMany({
        where: { status: { in: ['OPEN', 'INVESTIGATING'] } },
        orderBy: { updatedAt: 'desc' },
        take: 8,
        include: { awb: { select: { number: true } } },
      }),
      db.shipmentEvent.findMany({
        orderBy: { eventTime: 'desc' },
        take: 10,
        include: { awb: { select: { number: true, origin: true, destination: true } } },
      }),
      db.booking.count({ where: { status: 'PENDING' } }),
      db.uld.count({ where: { status: { in: ['IN_USE', 'IN_TRANSIT'] } } }),
    ])

    const flightsToday = flights.filter((f) => f.std <= dayEnd).length
    const departures24h = flights.filter((f) => f.std >= now && f.std <= dayEnd).length
    const boarding = flights.filter((f) => f.status === 'BOARDING').length
    const bookedKg24h = flights
      .filter((f) => f.std >= now && f.std <= dayEnd)
      .flatMap((f) => f.bookings.map((b) => b.awb?.chargeableWeightKg ?? 0))
      .reduce((s, w) => s + w, 0)

    return ok({
      view: 'operations',
      kpis: {
        flightsToday,
        departures24h,
        arrivals24h: flights.filter((f) => f.sta >= now && f.sta <= dayEnd).length,
        boarding,
        bookedKg24h: Math.round(bookedKg24h),
        openDiscrepancies: discrepancies.length,
        pendingBookings,
        uldsInBuild,
      },
      flights: flights.map((f) => {
        const booked = f.bookings.reduce((s, b) => s + (b.awb?.chargeableWeightKg ?? b.grossWeightKg), 0)
        return {
          id: f.id, flightNo: f.flightNo, origin: f.origin, destination: f.destination,
          std: f.std, sta: f.sta, status: f.status, aircraftTypeCode: f.aircraftTypeCode,
          bookedWeightKg: Math.round(booked), pieces: f.bookings.reduce((s, b) => s + (b.awb?.pieces ?? 0), 0),
          maxPayloadKg: f.maxPayloadKg,
          loadFactorPct: f.maxPayloadKg ? Math.round((booked / f.maxPayloadKg) * 1000) / 10 : 0,
          uldCount: f.uldAssignments.length,
          awbCount: f.bookings.length,
        }
      }),
      discrepancies: discrepancies.map((d) => ({
        id: d.id, reference: d.reference, type: d.type, status: d.status, station: d.station,
        pieces: d.piecesAffected, description: d.description, awbNumber: d.awb?.number ?? null, flightNo: d.flightNo,
      })),
      recentEvents: recentEvents.map((e) => ({
        id: e.id, status: e.status, station: e.station, eventTime: e.eventTime, remarks: e.remarks,
        awb: e.awb ? { number: e.awb.number, origin: e.awb.origin, destination: e.awb.destination } : null,
      })),
    })
  })
}

// ------------------------------------------------------------------- REVENUE
async function revenueView(req: Request) {
  return handler(async () => {
    authorizeRead(req, 'report.read')
    const now = new Date()
    const days30 = new Date(now.getTime() - 30 * 86_400_000)
    days30.setHours(0, 0, 0, 0)
    const days7 = new Date(now.getTime() - 7 * 86_400_000)
    days7.setHours(0, 0, 0, 0)

    const [awbs30, laneRows, terms] = await Promise.all([
      db.awb.findMany({
        where: { createdAt: { gte: days30 } },
        select: { createdAt: true, chargeableWeightKg: true, totalCharge: true, origin: true, destination: true, paymentTerms: true },
      }),
      db.awb.groupBy({ by: ['origin', 'destination'], _count: { _all: true }, _sum: { totalCharge: true, chargeableWeightKg: true }, where: { createdAt: { gte: days7 } } }),
      db.awb.groupBy({ by: ['paymentTerms'], _sum: { totalCharge: true }, _count: { _all: true }, where: { createdAt: { gte: days30 } } }),
    ])

    const days: Array<{ date: string; tonnage: number; revenue: number; awbs: number }> = []
    for (let i = 29; i >= 0; i -= 1) {
      const d = new Date(now.getTime() - i * 86_400_000)
      const key = d.toISOString().slice(0, 10)
      const rows = awbs30.filter((a) => a.createdAt.toISOString().slice(0, 10) === key)
      days.push({
        date: key,
        tonnage: Math.round((rows.reduce((s, r) => s + r.chargeableWeightKg, 0) / 1000) * 100) / 100,
        revenue: Math.round(rows.reduce((s, r) => s + r.totalCharge, 0) * 100) / 100,
        awbs: rows.length,
      })
    }

    const revenue7d = days.slice(-7).reduce((s, d) => s + d.revenue, 0)
    const revenue30d = days.reduce((s, d) => s + d.revenue, 0)
    const tonnage30d = days.reduce((s, d) => s + d.tonnage, 0)
    const awb30d = days.reduce((s, d) => s + d.awbs, 0)

    const topLanes = laneRows
      .map((l) => ({ lane: `${l.origin}-${l.destination}`, revenue: Math.round((l._sum.totalCharge ?? 0) * 100) / 100, awbs: l._count._all, kg: Math.round(l._sum.chargeableWeightKg ?? 0) }))
      .sort((a, b) => b.revenue - a.revenue)
      .slice(0, 6)

    const mix = { PREPAID: { count: 0, amount: 0 }, COLLECT: { count: 0, amount: 0 } } as Record<string, { count: number; amount: number }>
    for (const t of terms) {
      const key = t.paymentTerms === 'COLLECT' ? 'COLLECT' : 'PREPAID'
      mix[key] = { count: t._count._all, amount: Math.round(t._sum.totalCharge ?? 0) }
    }

    return ok({
      view: 'revenue',
      kpis: {
        revenue7d: Math.round(revenue7d * 100) / 100,
        revenue30d: Math.round(revenue30d * 100) / 100,
        tonnage30d: Math.round(tonnage30d * 100) / 100,
        awb30d,
        yield7d: days.slice(-7).reduce((s, d) => s + d.tonnage, 0) > 0
          ? Math.round((revenue7d / (days.slice(-7).reduce((s, d) => s + d.tonnage, 0) * 1000)) * 100) / 100
          : 0, // USD per kg chargeable
        avgPerAwb: awb30d ? Math.round((revenue30d / awb30d) * 100) / 100 : 0,
      },
      days,
      topLanes,
      paymentMix: mix,
    })
  })
}

// ---------------------------------------------------------------- INVOICING
async function invoicingView(req: Request) {
  return handler(async () => {
    authorizeRead(req, 'report.read')
    const today = new Date()

    const [nonCass, general, cassFiles, ich] = await Promise.all([
      db.nonCassInvoice.findMany({
        where: { status: { in: ['OPEN', 'OVERDUE'] } },
        orderBy: { dueDate: 'asc' },
        include: { participant: { select: { name: true, code: true } } },
      }),
      db.generalInvoice.findMany({
        where: { status: 'OPEN' },
        orderBy: { dueDate: 'asc' },
        include: { lines: true, participant: { select: { name: true, code: true } } },
      }),
      db.cassFile.findMany({ orderBy: { createdAt: 'desc' }, take: 8 }),
      db.ichSettlement.findMany({ orderBy: { createdAt: 'desc' }, take: 8 }),
    ])

    const giAmount = (inv: (typeof general)[number]) =>
      Math.round(inv.lines.reduce((s, l) => s + (l.calcSign === '-' ? -l.amount : l.amount), 0) * 100) / 100

    // aging buckets on unpaid invoices: days PAST DUE (0-30 / 31-60 / 61-90 / 90+)
    const aging = { current: 0, d30: 0, d60: 0, d90: 0 }
    for (const inv of nonCass) {
      const past = Math.floor((today.getTime() - inv.dueDate.getTime()) / 86_400_000)
      if (past <= 0) aging.current += inv.amount
      else if (past <= 30) aging.d30 += inv.amount
      else if (past <= 60) aging.d60 += inv.amount
      else aging.d90 += inv.amount
    }
    for (const inv of general) {
      const amt = giAmount(inv)
      const past = Math.floor((today.getTime() - inv.dueDate.getTime()) / 86_400_000)
      if (past <= 0) aging.current += amt
      else if (past <= 30) aging.d30 += amt
      else if (past <= 60) aging.d60 += amt
      else aging.d90 += amt
    }
    for (const k of Object.keys(aging) as Array<keyof typeof aging>) aging[k] = Math.round(aging[k] * 100) / 100

    const nonCassOpen = nonCass.reduce((s, i) => s + i.amount, 0)
    const generalOpen = general.reduce((s, i) => s + giAmount(i), 0)

    return ok({
      view: 'invoicing',
      kpis: {
        pendingCount: nonCass.length + general.length,
        pendingAmount: Math.round((nonCassOpen + generalOpen) * 100) / 100,
        nonCassCount: nonCass.length,
        nonCassAmount: Math.round(nonCassOpen * 100) / 100,
        generalCount: general.length,
        generalAmount: Math.round(generalOpen * 100) / 100,
        cassPending: cassFiles.filter((c) => c.status === 'DRAFT' || c.status === 'SUBMITTED').length,
        ichPending: ich.filter((i) => i.status !== 'SETTLED').length,
      },
      aging,
      nonCass: nonCass.slice(0, 8).map((i) => ({
        invoiceNo: i.invoiceNo, participant: i.participant?.name ?? '-', period: i.period,
        awbCount: i.awbCount, amount: i.amount, currency: i.currency, dueDate: i.dueDate, status: i.status,
      })),
      general: general.slice(0, 8).map((i) => ({
        invoiceNo: i.invoiceNo, station: i.station, invoiceType: i.invoiceType,
        participant: i.participant?.name ?? i.invoiceTo ?? 'Walk-in',
        amount: giAmount(i), currency: i.currency, dueDate: i.dueDate, status: i.status,
      })),
      cass: cassFiles.map((c) => ({ id: c.id, period: c.period, direction: c.direction, awbCount: c.awbCount, amount: c.totalAmount, status: c.status })),
      ich: ich.map((i) => ({ id: i.id, period: i.period, counterparty: i.counterpartyCode, net: i.netAmount, status: i.status })),
    })
  })
}

// -------------------------------------------------------------------- AUDIT
async function auditView(req: Request) {
  return handler(async () => {
    authorizeRead(req, 'user.read')
    const day24 = new Date(Date.now() - 86_400_000)

    const [auditLogs, visitsByUser, recentVisits, activeUsers, visitsByPage] = await Promise.all([
      db.auditLog.findMany({ orderBy: { createdAt: 'desc' }, take: 14 }),
      db.pageVisit.groupBy({ by: ['username', 'name', 'role'], _count: { _all: true }, _sum: { durationMs: true } }),
      db.pageVisit.findMany({ orderBy: { enteredAt: 'desc' }, take: 14 }),
      db.pageVisit.groupBy({ by: ['username'], where: { enteredAt: { gte: day24 } } }),
      db.pageVisit.groupBy({ by: ['pageTitle'], _count: { _all: true } }),
    ])

    return ok({
      view: 'audit',
      kpis: {
        auditEntries: await db.auditLog.count(),
        pageVisits: await db.pageVisit.count(),
        activeUsers24h: activeUsers.length,
        screensTracked: visitsByPage.length,
      },
      visitsByUser: visitsByUser
        .map((v) => ({ username: v.username, name: v.name, role: v.role, visits: v._count._all, minutes: Math.round((v._sum.durationMs ?? 0) / 60_000) }))
        .sort((a, b) => b.visits - a.visits)
        .slice(0, 10),
      recentAudit: auditLogs.map((a) => ({ id: a.id, userId: a.userId, action: a.action, entity: a.entity, entityId: a.entityId, detail: a.detail, createdAt: a.createdAt })),
      recentVisits: recentVisits.map((v) => ({
        id: v.id, username: v.username, name: v.name, role: v.role, station: v.station,
        pageTitle: v.pageTitle, recordRef: v.recordRef, enteredAt: v.enteredAt, leftAt: v.leftAt,
        minutes: Math.round(v.durationMs / 60_000),
      })),
      visitsByPage: visitsByPage.map((p) => ({ page: p.pageTitle, visits: p._count._all })).sort((a, b) => b.visits - a.visits).slice(0, 10),
    })
  })
}

// ------------------------------------------------- LEGACY OVERVIEW (compat)
async function legacyOverview(req: Request) {
  return handler(async () => {
    authorizeRead(req, 'report.read')
    const weekAgo = new Date()
    weekAgo.setDate(weekAgo.getDate() - 7)
    weekAgo.setHours(0, 0, 0, 0)

    const [awbTotal, awbStatusRaw, openDiscrepancies, bookingsPending, flightsUpcoming, recentEvents, awbsForTonnage, uldStatusRaw, messageRecent] =
      await Promise.all([
        db.awb.count(),
        db.awb.groupBy({ by: ['status'], _count: { status: true } }),
        db.discrepancy.count({ where: { status: { in: ['OPEN', 'INVESTIGATING'] } } }),
        db.booking.count({ where: { status: 'PENDING' } }),
        db.flight.findMany({
          where: { std: { gte: new Date() } },
          orderBy: { std: 'asc' },
          take: 8,
          include: {
            bookings: { where: { awbId: { not: null }, status: { in: ['CONFIRMED', 'COMPLETED'] } }, include: { awb: true } },
            uldAssignments: true,
          },
        }),
        db.shipmentEvent.findMany({
          orderBy: { eventTime: 'desc' },
          take: 12,
          include: { awb: { select: { number: true, origin: true, destination: true } } },
        }),
        db.awb.findMany({
          where: { createdAt: { gte: weekAgo } },
          select: { createdAt: true, chargeableWeightKg: true, totalCharge: true, agentId: true },
        }),
        db.uld.groupBy({ by: ['status'], _count: { status: true } }),
        db.messageLog.findMany({ orderBy: { createdAt: 'desc' }, take: 8 }),
      ])

    // daily tonnage + revenue, last 7 days
    const days: Array<{ date: string; tonnage: number; revenue: number; awbs: number }> = []
    for (let i = 6; i >= 0; i -= 1) {
      const d = new Date()
      d.setDate(d.getDate() - i)
      const key = d.toISOString().slice(0, 10)
      const rows = awbsForTonnage.filter((a) => a.createdAt.toISOString().slice(0, 10) === key)
      days.push({
        date: key,
        tonnage: Math.round((rows.reduce((s, r) => s + r.chargeableWeightKg, 0) / 1000) * 100) / 100,
        revenue: Math.round(rows.reduce((s, r) => s + r.totalCharge, 0) * 100) / 100,
        awbs: rows.length,
      })
    }

    // upcoming flights with utilization
    const flights = flightsUpcoming.map((f) => {
      const booked = f.bookings.reduce((s, b) => s + (b.awb?.chargeableWeightKg ?? b.grossWeightKg), 0)
      return {
        id: f.id,
        flightNo: f.flightNo,
        origin: f.origin,
        destination: f.destination,
        std: f.std,
        sta: f.sta,
        aircraftTypeCode: f.aircraftTypeCode,
        status: f.status,
        bookedWeightKg: Math.round(booked),
        maxPayloadKg: f.maxPayloadKg,
        loadFactorPct: f.maxPayloadKg ? Math.round((booked / f.maxPayloadKg) * 1000) / 10 : 0,
        uldCount: f.uldAssignments.length,
      }
    })

    const awbStatus: Record<string, number> = {}
    for (const g of awbStatusRaw) awbStatus[g.status] = g._count.status

    const uldStatus: Record<string, number> = {}
    for (const g of uldStatusRaw) uldStatus[g.status] = g._count.status

    const totalTonnage = awbsForTonnage.reduce((s, r) => s + r.chargeableWeightKg, 0) / 1000
    const revenue7d = awbsForTonnage.reduce((s, r) => s + r.totalCharge, 0)

    return ok({
      kpis: {
        awbTotal,
        tonnage7d: Math.round(totalTonnage * 100) / 100,
        revenue7d: Math.round(revenue7d * 100) / 100,
        openDiscrepancies,
        bookingsPending,
        flightsUpcoming: flights.length,
      },
      awbStatus,
      uldStatus,
      days,
      flights,
      recentEvents,
      recentMessages: messageRecent,
    })
  })
}


