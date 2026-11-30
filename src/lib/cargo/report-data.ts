import { db } from '@/lib/db'
import { safeJsonParse } from '@/lib/utils'
import { parseScreeningMethods, screeningLabel } from '@/lib/cargo/dims'

/**
 * Report data engine — single source for the catalogue AND the row
 * builders. Both /api/reports (JSON view) and /api/reports/export
 * (PDF/XLSX/CSV/TXT download) compose from here so the screen never
 * disagrees with the file.
 *
 * Timeline split (user request: "past ki current ki future ki"):
 *   PAST    — historical trend & performance reports
 *   CURRENT — live operational state of the warehouse/board right now
 *   FUTURE  — forward bookings, load forecast, upcoming pipeline
 */

export type Timeline = 'PAST' | 'CURRENT' | 'FUTURE'
export type ReportGroup = 'Operations' | 'Revenue' | 'Compliance' | 'Stock & Assets' | 'SLA' | 'Engagement'

export interface ReportDef {
  code: string
  title: string
  group: ReportGroup
  timeline: Timeline
  description: string
}

export const REPORT_CATALOG: ReportDef[] = [
  // ---------- PAST ----------
  { code: 'monthly-tonnage', title: 'Monthly Tonnage Trend', group: 'Operations', timeline: 'PAST', description: 'AWB count, tonnage and revenue per month (last 12 months)' },
  { code: 'monthly-revenue', title: 'Monthly Revenue Trend', group: 'Revenue', timeline: 'PAST', description: 'Revenue, average yield and AWBs per month' },
  { code: 'booking-lead-time', title: 'Booking Lead Time', group: 'Operations', timeline: 'PAST', description: 'Days between booking and flight departure (buckets)' },
  { code: 'discrepancy-history', title: 'Discrepancy History', group: 'Operations', timeline: 'PAST', description: 'Raised vs resolved discrepancies per month' },
  { code: 'delivery-performance', title: 'Delivery Performance (SLA)', group: 'SLA', timeline: 'PAST', description: 'ARR→DLV hours vs 24h target per delivered AWB' },
  { code: 'claim-summary', title: 'Claims Summary', group: 'SLA', timeline: 'PAST', description: 'Claims by type and status with values' },
  // ---------- CURRENT ----------
  { code: 'tonnage-by-lane', title: 'Tonnage by Lane', group: 'Operations', timeline: 'CURRENT', description: 'Chargeable weight per origin-destination pair' },
  { code: 'status-mix', title: 'Shipment Status Mix', group: 'Operations', timeline: 'CURRENT', description: 'AWB count per FSU status' },
  { code: 'discrepancy-aging', title: 'Discrepancy Aging', group: 'Operations', timeline: 'CURRENT', description: 'Open discrepancies by age bucket' },
  { code: 'warehouse-on-hand', title: 'Warehouse On-Hand', group: 'Operations', timeline: 'CURRENT', description: 'Freight currently sitting in terminals (FOH/RCS)' },
  { code: 'screening-profile', title: 'Screening Methods Profile', group: 'Compliance', timeline: 'CURRENT', description: 'Accepted AWBs per security screening method (X-Ray, ETD, K9…)' },
  { code: 'uld-utilisation', title: 'ULD Utilisation', group: 'Stock & Assets', timeline: 'CURRENT', description: 'ULD fleet status and assignment counts' },
  { code: 'awb-stock', title: 'AWB Stock Utilisation', group: 'Stock & Assets', timeline: 'CURRENT', description: 'Issued vs remaining per stock range' },
  { code: 'dgr-manifest', title: 'Dangerous Goods Ledger', group: 'Compliance', timeline: 'CURRENT', description: 'DGR AWBs with UN numbers and classes' },
  { code: 'placi-risk', title: 'PLACI Risk Profile', group: 'Compliance', timeline: 'CURRENT', description: 'Risk level distribution per program' },
  { code: 'placi-holds', title: 'Customs Holds Register', group: 'Compliance', timeline: 'CURRENT', description: 'All holds with program and reason' },
  { code: 'revenue-by-agent', title: 'Revenue by Agent', group: 'Revenue', timeline: 'CURRENT', description: 'Total charges per participant' },
  { code: 'revenue-by-commodity', title: 'Revenue by Commodity', group: 'Revenue', timeline: 'CURRENT', description: 'Yield mix across commodity codes' },
  { code: 'cass-vs-noncass', title: 'CASS vs Non-CASS Split', group: 'Revenue', timeline: 'CURRENT', description: 'Settlement channel revenue comparison' },
  { code: 'email-outbox', title: 'Email Notification Outbox', group: 'Engagement', timeline: 'CURRENT', description: 'Shipper/consignee notification mails by status and recipient' },
  { code: 'user-activity-today', title: 'User Screen Activity (Today)', group: 'Engagement', timeline: 'CURRENT', description: 'Which user worked on which screens today, minutes per module' },
  { code: 'page-presence', title: 'Live Page Presence', group: 'Engagement', timeline: 'CURRENT', description: 'Who is on which screen right now' },
  // ---------- FUTURE ----------
  { code: 'flight-load', title: 'Upcoming Flight Loads', group: 'Operations', timeline: 'FUTURE', description: 'Payload utilisation per next scheduled flight' },
  { code: 'forward-bookings', title: 'Forward Bookings (14-day)', group: 'Operations', timeline: 'FUTURE', description: 'Confirmed bookings per departure day vs payload capacity' },
  { code: 'load-forecast', title: 'Load Forecast (next 10 flights)', group: 'Operations', timeline: 'FUTURE', description: 'Weight & volume forecast with capacity headroom per flight' },
  { code: 'capacity-alerts', title: 'Capacity Alerts', group: 'Operations', timeline: 'FUTURE', description: 'Flights at or above 90% booked payload — waitlist risk' },
  { code: 'upu-dispatch-pipeline', title: 'UPU Mail Dispatch Pipeline', group: 'Engagement', timeline: 'FUTURE', description: 'Postal mail dispatches by lifecycle stage and upcoming tenders' },
]

export interface ReportResult {
  def: ReportDef
  rows: Record<string, unknown>[]
  summary?: Record<string, number>
}

const monthKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
const monthLabel = (key: string) => {
  const [y, m] = key.split('-').map(Number)
  return new Date(y, m - 1, 1).toLocaleString('en', { month: 'short', year: '2-digit' })
}

export async function buildReport(code: string): Promise<ReportResult | null> {
  const def = REPORT_CATALOG.find((r) => r.code === code)
  if (!def) return null

  const awbs = await db.awb.findMany({
    include: { agent: { select: { code: true, name: true } }, _count: { select: { statusEvents: true } } },
    take: 800,
  })

  switch (code) {
    // ================= PAST =================
    case 'monthly-tonnage': {
      const map = new Map<string, { month: string; awbs: number; tonnage: number; revenue: number }>()
      const now = new Date()
      for (let i = 11; i >= 0; i--) {
        const d = new Date(now.getFullYear(), now.getMonth() - i, 1)
        map.set(monthKey(d), { month: monthLabel(monthKey(d)), awbs: 0, tonnage: 0, revenue: 0 })
      }
      for (const a of awbs) {
        const key = monthKey(new Date(a.createdAt))
        const cur = map.get(key)
        if (!cur) continue
        cur.awbs += 1
        cur.tonnage += a.chargeableWeightKg / 1000
        cur.revenue += a.totalCharge
      }
      return { def, rows: [...map.values()].map((r) => ({ ...r, tonnage: Math.round(r.tonnage * 10) / 10, revenue: Math.round(r.revenue) })) }
    }
    case 'monthly-revenue': {
      const res = await buildReport('monthly-tonnage')
      const rows = (res?.rows ?? []).map((r) => ({
        month: String(r.month ?? ''),
        revenue: Number(r.revenue ?? 0),
        awbs: Number(r.awbs ?? 0),
        avgPerAwb: Number(r.awbs ?? 0) > 0 ? Math.round(Number(r.revenue ?? 0) / Number(r.awbs)) : 0,
      }))
      return { def, rows, summary: { totalRevenue: rows.reduce((s, r) => s + r.revenue, 0) } }
    }
    case 'booking-lead-time': {
      const bookings = await db.booking.findMany({
        where: { flightId: { not: null }, status: { in: ['CONFIRMED', 'COMPLETED'] } },
        include: { flight: { select: { std: true } } },
        take: 500,
      })
      const buckets = { 'same-day': 0, '1-2d': 0, '3-7d': 0, '8-14d': 0, '15d+': 0 }
      for (const b of bookings) {
        if (!b.flight) continue
        const days = Math.floor((new Date(b.flight.std).getTime() - new Date(b.createdAt).getTime()) / 86400000)
        if (days <= 0) buckets['same-day'] += 1
        else if (days <= 2) buckets['1-2d'] += 1
        else if (days <= 7) buckets['3-7d'] += 1
        else if (days <= 14) buckets['8-14d'] += 1
        else buckets['15d+'] += 1
      }
      return { def, rows: Object.entries(buckets).map(([bucket, count]) => ({ bucket, count })) }
    }
    case 'discrepancy-history': {
      const discs = await db.discrepancy.findMany({ take: 1000 })
      const map = new Map<string, { month: string; raised: number; resolved: number; open: number }>()
      const now = new Date()
      for (let i = 5; i >= 0; i--) {
        const d = new Date(now.getFullYear(), now.getMonth() - i, 1)
        map.set(monthKey(d), { month: monthLabel(monthKey(d)), raised: 0, resolved: 0, open: 0 })
      }
      for (const d of discs) {
        const key = monthKey(new Date(d.createdAt))
        const cur = map.get(key)
        if (!cur) continue
        cur.raised += 1
        if (d.status === 'RESOLVED' || d.status === 'CLOSED') cur.resolved += 1
        else cur.open += 1
      }
      return { def, rows: [...map.values()] }
    }
    case 'delivery-performance': {
      const delivered = await db.awb.findMany({
        where: { status: 'DLV' },
        include: { statusEvents: { orderBy: { eventTime: 'asc' } } },
        take: 200,
      })
      const rows = delivered.map((a) => {
        const arr = a.statusEvents.find((e) => e.status === 'ARR')
        const dlv = a.statusEvents.find((e) => e.status === 'DLV')
        const hours = arr && dlv ? Math.round(((new Date(dlv.eventTime).getTime() - new Date(arr.eventTime).getTime()) / 3600000) * 10) / 10 : null
        return { number: a.number, lane: `${a.origin}-${a.destination}`, arrivalToDeliveryHrs: hours, sla24h: hours !== null ? (hours <= 24 ? 'MET' : 'MISSED') : 'NO_DATA' }
      })
      const met = rows.filter((r) => r.sla24h === 'MET').length
      const evaluated = rows.filter((r) => r.sla24h !== 'NO_DATA').length
      return { def, rows: rows.slice(0, 40), summary: { evaluated, met, compliancePct: evaluated ? Math.round((met / evaluated) * 100) : 0 } }
    }
    case 'claim-summary': {
      const claims = await db.claim.findMany({ include: { awb: { select: { number: true } } } })
      const map = new Map<string, { type: string; count: number; claimed: number; settled: number }>()
      for (const c of claims) {
        const cur = map.get(c.type) ?? { type: c.type, count: 0, claimed: 0, settled: 0 }
        cur.count += 1
        cur.claimed += c.claimedAmount
        cur.settled += c.settledAmount ?? 0
        map.set(c.type, cur)
      }
      return { def, rows: [...map.values()], open: claims.filter((c) => c.status !== 'SETTLED' && c.status !== 'REJECTED').length, summary: { open: claims.filter((c) => c.status !== 'SETTLED' && c.status !== 'REJECTED').length } } as unknown as ReportResult
    }
    // ================= CURRENT =================
    case 'tonnage-by-lane': {
      const map = new Map<string, { lane: string; tonnage: number; awbs: number; revenue: number }>()
      for (const a of awbs) {
        const key = `${a.origin}-${a.destination}`
        const cur = map.get(key) ?? { lane: key, tonnage: 0, awbs: 0, revenue: 0 }
        cur.tonnage += a.chargeableWeightKg / 1000
        cur.awbs += 1
        cur.revenue += a.totalCharge
        map.set(key, cur)
      }
      return { def, rows: [...map.values()].sort((x, y) => y.tonnage - x.tonnage).slice(0, 25).map((r) => ({ ...r, tonnage: Math.round(r.tonnage * 10) / 10, revenue: Math.round(r.revenue) })) }
    }
    case 'status-mix': {
      const map = new Map<string, number>()
      for (const a of awbs) map.set(a.status, (map.get(a.status) ?? 0) + 1)
      return { def, rows: [...map.entries()].map(([status, count]) => ({ status, count })).sort((x, y) => y.count - x.count) }
    }
    case 'discrepancy-aging': {
      const discs = await db.discrepancy.findMany({ where: { status: { in: ['OPEN', 'INVESTIGATING'] } } })
      const buckets = { '0-2d': 0, '3-7d': 0, '8-14d': 0, '15d+': 0 }
      for (const d of discs) {
        const age = Math.floor((Date.now() - new Date(d.createdAt).getTime()) / 86400000)
        if (age <= 2) buckets['0-2d'] += 1
        else if (age <= 7) buckets['3-7d'] += 1
        else if (age <= 14) buckets['8-14d'] += 1
        else buckets['15d+'] += 1
      }
      return { def, rows: Object.entries(buckets).map(([bucket, count]) => ({ bucket, count })) }
    }
    case 'warehouse-on-hand': {
      const onHand = await db.awb.findMany({
        where: { status: { in: ['FOH', 'RCS'] } },
        select: { origin: true, status: true, pieces: true, grossWeightKg: true, volumeM3: true, acceptedLocation: true },
      })
      const map = new Map<string, { station: string; awbs: number; pieces: number; weightKg: number; volumeM3: number; rcs: number }>()
      for (const a of onHand) {
        const st = a.acceptedLocation || a.origin
        const cur = map.get(st) ?? { station: st, awbs: 0, pieces: 0, weightKg: 0, volumeM3: 0, rcs: 0 }
        cur.awbs += 1
        cur.pieces += a.pieces
        cur.weightKg += a.grossWeightKg
        cur.volumeM3 += a.volumeM3
        if (a.status === 'RCS') cur.rcs += 1
        map.set(st, cur)
      }
      const rows = [...map.values()].map((r) => ({ ...r, weightKg: Math.round(r.weightKg), volumeM3: Math.round(r.volumeM3 * 10) / 10 }))
      return { def, rows, summary: { stations: rows.length, onHandAwb: onHand.length } }
    }
    case 'screening-profile': {
      const accepted = await db.awb.findMany({ where: { status: { in: ['RCS', 'MAN', 'DEP', 'ARR', 'RCF', 'NFD', 'DLV', 'OFLD'] } }, select: { screeningMethods: true, xrayDone: true }, take: 800 })
      const map = new Map<string, { method: string; awbs: number }>()
      for (const a of accepted) {
        const methods = parseScreeningMethods(a.screeningMethods)
        for (const m of methods.length ? methods : a.xrayDone ? ['XRAY'] : []) {
          const cur = map.get(m) ?? { method: screeningLabel(m), awbs: 0 }
          cur.awbs += 1
          map.set(m, cur)
        }
      }
      return { def, rows: [...map.values()].sort((x, y) => y.awbs - x.awbs), summary: { screenedAwb: accepted.length } }
    }
    case 'uld-utilisation': {
      const ulds = await db.uld.findMany({ include: { _count: { select: { assignments: true } } } })
      const map = new Map<string, { type: string; total: number; available: number; inUse: number; transit: number; maintenance: number }>()
      for (const u of ulds) {
        const cur = map.get(u.type) ?? { type: u.type, total: 0, available: 0, inUse: 0, transit: 0, maintenance: 0 }
        cur.total += 1
        if (u.status === 'AVAILABLE') cur.available += 1
        else if (u.status === 'IN_USE') cur.inUse += 1
        else if (u.status === 'IN_TRANSIT') cur.transit += 1
        else cur.maintenance += 1
        map.set(u.type, cur)
      }
      return { def, rows: [...map.values()] }
    }
    case 'awb-stock': {
      const stocks = await db.awbStock.findMany({ include: { _count: { select: { awbs: true } } } })
      const rows = stocks.map((s) => {
        const start = Number.parseInt(s.rangeStart, 10)
        const end = Number.parseInt(s.rangeEnd, 10)
        const size = end - start + 1
        const used = s._count.awbs
        return { prefix: s.prefix, range: `${s.rangeStart}-${s.rangeEnd}`, size, used, remaining: Math.max(0, size - used), status: s.status, assignedTo: s.assignedTo ?? '-' }
      })
      return { def, rows }
    }
    case 'dgr-manifest': {
      const rows = awbs.filter((a) => a.isDgr).map((a) => {
        const dgr = safeJsonParse<Record<string, unknown>>(a.dgrDetails, {})
        return { number: a.number, un: String(dgr.un ?? ''), class: String(dgr.class ?? ''), pg: String(dgr.pg ?? ''), description: String(dgr.description ?? a.commodityCode), weightKg: a.grossWeightKg, status: a.status }
      })
      return { def, rows }
    }
    case 'placi-risk': {
      const subs = await db.placiSubmission.findMany()
      const map = new Map<string, { program: string; HIGH: number; MEDIUM: number; LOW: number; total: number }>()
      for (const s of subs) {
        const cur = map.get(s.program) ?? { program: s.program, HIGH: 0, MEDIUM: 0, LOW: 0, total: 0 }
        if (s.riskLevel in cur) (cur as unknown as Record<string, number>)[s.riskLevel] += 1
        cur.total += 1
        map.set(s.program, cur)
      }
      return { def, rows: [...map.values()] }
    }
    case 'placi-holds': {
      const subs = await db.placiSubmission.findMany({ where: { status: 'HOLD' }, orderBy: { createdAt: 'desc' } })
      const rows = subs.map((s) => {
        const resp = safeJsonParse<Record<string, unknown>>(s.response, {})
        return { program: s.program, awb: s.awbNumber, route: `${s.origin}-${s.destination}`, reason: String(resp.reason ?? ''), lodgedAt: s.lodgedAt }
      })
      return { def, rows }
    }
    case 'revenue-by-agent': {
      const map = new Map<string, { agent: string; awbs: number; revenue: number; avgPerAwb: number }>()
      for (const a of awbs) {
        const key = a.agent?.code ?? 'DIRECT'
        const cur = map.get(key) ?? { agent: `${key}${a.agent ? ` · ${a.agent.name}` : ''}`, awbs: 0, revenue: 0, avgPerAwb: 0 }
        cur.awbs += 1
        cur.revenue += a.totalCharge
        map.set(key, cur)
      }
      const rows = [...map.values()].map((r) => ({ ...r, revenue: Math.round(r.revenue), avgPerAwb: r.awbs ? Math.round(r.revenue / r.awbs) : 0 })).sort((x, y) => y.revenue - x.revenue)
      return { def, rows }
    }
    case 'revenue-by-commodity': {
      const map = new Map<string, { commodity: string; awbs: number; revenue: number; tonnage: number }>()
      for (const a of awbs) {
        const cur = map.get(a.commodityCode) ?? { commodity: a.commodityCode, awbs: 0, revenue: 0, tonnage: 0 }
        cur.awbs += 1
        cur.revenue += a.totalCharge
        cur.tonnage += a.chargeableWeightKg / 1000
        map.set(a.commodityCode, cur)
      }
      return { def, rows: [...map.values()].sort((x, y) => y.revenue - x.revenue).map((r) => ({ ...r, revenue: Math.round(r.revenue), tonnage: Math.round(r.tonnage * 10) / 10 })) }
    }
    case 'cass-vs-noncass': {
      const cass = awbs.filter((a) => a.cassSettled)
      const nonCass = awbs.filter((a) => !a.cassSettled)
      return {
        def,
        rows: [
          { channel: 'CASS', awbs: cass.length, revenue: Math.round(cass.reduce((s, a) => s + a.totalCharge, 0) * 100) / 100 },
          { channel: 'Non-CASS', awbs: nonCass.length, revenue: Math.round(nonCass.reduce((s, a) => s + a.totalCharge, 0) * 100) / 100 },
        ],
      }
    }
    case 'email-outbox': {
      const [mails, sentToday] = await Promise.all([
        db.emailNotification.findMany({ orderBy: { createdAt: 'desc' }, take: 300 }),
        db.emailNotification.count({ where: { status: 'SENT', createdAt: { gte: new Date(new Date().setHours(0, 0, 0, 0)) } } }),
      ])
      const byType = new Map<string, number>()
      for (const m of mails) byType.set(m.recipientType, (byType.get(m.recipientType) ?? 0) + 1)
      const rows = [...byType.entries()].map(([recipientType, count]) => ({
        recipientType,
        total: count,
        sent: mails.filter((m) => m.recipientType === recipientType && m.status === 'SENT').length,
        queued: mails.filter((m) => m.recipientType === recipientType && m.status === 'QUEUED').length,
        failed: mails.filter((m) => m.recipientType === recipientType && m.status === 'FAILED').length,
      }))
      const recent = mails.slice(0, 25).map((m) => ({ to: m.to, recipientType: m.recipientType, awbNumber: m.awbNumber ?? '-', eventStatus: m.eventStatus ?? '-', status: m.status, createdAt: m.createdAt }))
      const result: ReportResult & { recent: typeof recent } = { def, rows, summary: { total: mails.length, sentToday }, recent }
      return result
    }
    case 'user-activity-today': {
      const startOfDay = new Date()
      startOfDay.setHours(0, 0, 0, 0)
      const visits = await db.pageVisit.findMany({ where: { enteredAt: { gte: startOfDay } }, take: 1000 })
      const map = new Map<string, { user: string; role: string; stations: string; pages: number; minutes: number }>()
      for (const v of visits) {
        const cur = map.get(v.username) ?? { user: `${v.username} · ${v.name}`, role: v.role, stations: v.station, pages: 0, minutes: 0 }
        cur.pages += 1
        cur.minutes += Math.round(v.durationMs / 60000 * 10) / 10
        map.set(v.username, cur)
      }
      const rows = [...map.values()].sort((x, y) => y.minutes - x.minutes).map((r) => ({ ...r, minutes: Math.round(r.minutes) }))
      return { def, rows, summary: { activeUsers: rows.length, visits: visits.length } }
    }
    case 'page-presence': {
      const cutoff = new Date(Date.now() - 120000)
      const presences = await db.pagePresence.findMany({ where: { updatedAt: { gte: cutoff } }, orderBy: { pageKey: 'asc' } })
      const map = new Map<string, { page: string; users: number; names: string }>()
      for (const p of presences) {
        const cur = map.get(p.pageKey) ?? { page: p.pageKey, users: 0, names: '' }
        cur.users += 1
        cur.names = cur.names ? `${cur.names}, ${p.name}` : p.name
        map.set(p.pageKey, cur)
      }
      return { def, rows: [...map.values()], summary: { online: presences.length } }
    }
    // ================= FUTURE =================
    case 'flight-load': {
      const flights = await db.flight.findMany({
        include: { bookings: { select: { grossWeightKg: true } }, uldAssignments: true, _count: { select: { bookings: true } } },
        orderBy: { std: 'asc' },
        take: 20,
      })
      const rows = flights.map((f) => {
        const booked = f.bookings.reduce((s, b) => s + b.grossWeightKg, 0)
        return {
          flight: `${f.flightNo} ${f.origin}-${f.destination}`,
          std: f.std,
          status: f.status,
          bookedKg: Math.round(booked),
          maxPayloadKg: f.maxPayloadKg,
          loadPct: f.maxPayloadKg ? Math.round((booked / f.maxPayloadKg) * 100) : 0,
          ulds: f.uldAssignments.length,
        }
      })
      return { def, rows }
    }
    case 'forward-bookings': {
      const now = new Date()
      const in14 = new Date(now.getTime() + 14 * 86400000)
      const bookings = await db.booking.findMany({
        where: { status: { in: ['PENDING', 'CONFIRMED'] }, flight: { std: { gte: now, lte: in14 } } },
        include: { flight: { select: { std: true, flightNo: true, maxPayloadKg: true } } },
        take: 500,
      })
      const map = new Map<string, { departDay: string; bookings: number; pieces: number; weightKg: number; flights: number }>()
      for (const b of bookings) {
        if (!b.flight) continue
        const key = new Date(b.flight.std).toISOString().slice(0, 10)
        const cur = map.get(key) ?? { departDay: key, bookings: 0, pieces: 0, weightKg: 0, flights: 0 }
        cur.bookings += 1
        cur.pieces += b.pieces
        cur.weightKg += b.grossWeightKg
        map.set(key, cur)
      }
      // flights per day for capacity context
      const flights = await db.flight.findMany({ where: { std: { gte: now, lte: in14 } }, select: { std: true, maxPayloadKg: true } })
      for (const f of flights) {
        const key = new Date(f.std).toISOString().slice(0, 10)
        const cur = map.get(key)
        if (cur) cur.flights += 1
      }
      const rows = [...map.values()].sort((x, y) => x.departDay.localeCompare(y.departDay)).map((r) => ({ ...r, weightKg: Math.round(r.weightKg) }))
      return { def, rows, summary: { totalWeightKg: rows.reduce((s, r) => s + r.weightKg, 0) } }
    }
    case 'load-forecast': {
      const now = new Date()
      const flights = await db.flight.findMany({
        where: { std: { gte: now } },
        include: { bookings: { where: { status: { in: ['PENDING', 'CONFIRMED'] } }, select: { grossWeightKg: true, volumeM3: true, pieces: true } } },
        orderBy: { std: 'asc' },
        take: 10,
      })
      const rows = flights.map((f) => {
        const bookedKg = f.bookings.reduce((s, b) => s + b.grossWeightKg, 0)
        const bookedM3 = f.bookings.reduce((s, b) => s + b.volumeM3, 0)
        const pieces = f.bookings.reduce((s, b) => s + b.pieces, 0)
        const headroomKg = Math.round(Math.max(0, f.maxPayloadKg - bookedKg))
        return {
          flight: `${f.flightNo} ${f.origin}-${f.destination}`,
          std: f.std,
          status: f.status,
          bookings: f.bookings.length,
          pieces,
          forecastKg: Math.round(bookedKg),
          forecastM3: Math.round(bookedM3 * 10) / 10,
          maxPayloadKg: f.maxPayloadKg,
          headroomKg,
          loadPct: f.maxPayloadKg ? Math.round((bookedKg / f.maxPayloadKg) * 100) : 0,
        }
      })
      return { def, rows, summary: { flights: rows.length, avgLoadPct: rows.length ? Math.round(rows.reduce((s, r) => s + r.loadPct, 0) / rows.length) : 0 } }
    }
    case 'capacity-alerts': {
      const res = await buildReport('load-forecast')
      const rows = (res?.rows ?? []).filter((r) => (r.loadPct as number) >= 90).map((r) => ({ ...r, risk: (r.loadPct as number) >= 100 ? 'OVERBOOKED' : 'AT_CAPACITY' }))
      return { def, rows, summary: { alerts: rows.length } }
    }
    case 'upu-dispatch-pipeline': {
      const [dispatches, byStatus] = await Promise.all([
        db.upuDispatch.findMany({
          where: { status: { in: ['PREPARED', 'TENDERED', 'LOADED'] } },
          include: { _count: { select: { items: true } } },
          orderBy: { dispatchDate: 'asc' },
          take: 40,
        }),
        db.upuDispatch.groupBy({ by: ['status'], _count: true, _sum: { totalItems: true } }),
      ])
      const rows = dispatches.map((d) => ({
        dispatch: d.dispatchNo,
        class: d.mailClass,
        category: d.category,
        route: `${d.originOe} → ${d.destOe}`,
        dispatchDate: d.dispatchDate,
        items: d._count.items,
        status: d.status,
      }))
      const summary = Object.fromEntries(byStatus.map((s) => [s.status, s._count])) as Record<string, number>
      return { def, rows, summary: { pipeline: dispatches.length, ...summary } }
    }
    default:
      return { def, rows: [] }
  }
}

/** Column definitions per report (export + table headers). Falls back to row keys. */
export const REPORT_COLUMNS: Record<string, Array<{ key: string; label: string }>> = {
  'monthly-tonnage': [{ key: 'month', label: 'Month' }, { key: 'awbs', label: 'AWBs' }, { key: 'tonnage', label: 'Tonnage (t)' }, { key: 'revenue', label: 'Revenue USD' }],
  'forward-bookings': [{ key: 'departDay', label: 'Departure Day' }, { key: 'flights', label: 'Flights' }, { key: 'bookings', label: 'Bookings' }, { key: 'pieces', label: 'Pieces' }, { key: 'weightKg', label: 'Weight kg' }],
}
