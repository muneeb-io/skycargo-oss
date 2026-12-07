/**
 * Live tracking simulator — socket.io mini service (port 3003).
 *
 * Streams operational telemetry to the dashboard:
 *   snapshot    -> on connect: active shipments + KPIs
 *   track:update-> movement/progress ticks for individual AWBs (every 2.5s)
 *   fsu:event   -> real FSU status transitions (persisted to DB, every ~9s)
 *   placi:alert -> customs risk alerts from PLACI programs (every ~14s)
 *   kpi:tick    -> live counters (every 5s)
 *
 * Path is "/" so Caddy can forward /?XTransformPort=3003 transparently.
 */
import { Server } from 'socket.io'
import { PrismaClient } from '@prisma/client'

const PORT = 3003
const db = new PrismaClient({
  datasources: { db: { url: process.env.DATABASE_URL ?? 'file:./db/custom.db' } },
  log: ['error'],
})

const FLOW = ['BKD', 'FOH', 'RCS', 'MAN', 'DEP', 'ARR', 'RCF', 'NFD', 'DLV']
const STATION_REMARKS: Record<string, string[]> = {
  BKD: ['Booking confirmed in system', 'Space protected on flight'],
  FOH: ['Freight received at warehouse', 'Shipment dropped at GHA counter'],
  RCS: ['Shipment accepted, docs verified', 'Acceptance check complete, security screened'],
  MAN: ['Built into ULD, manifested', 'Loaded on pallet AKE', 'Manifest closed'],
  DEP: ['Airborne — departed origin', 'Wheels up, enroute'],
  ARR: ['Touched down at destination', 'Landed, offload in progress'],
  RCF: ['Recovered from aircraft', 'ULD broken down at import shed'],
  NFD: ['Notified consignee — ready for pickup', 'Arrival notice sent'],
  DLV: ['Delivered to consignee', 'DO released, proof of delivery signed'],
}

// SECURITY FIX (AUDIT-R1-HIGH-1): the socket previously accepted any origin
// with no authentication — anyone who could reach port 3003 got live AWB
// telemetry, FSU events and KPIs. Two gates now:
//   1. CORS restricted to TRACKING_ALLOWED_ORIGINS (comma-separated; default
//      localhost:3000). Set it to your dashboard origin when deployed.
//   2. If TRACKING_TOKEN is set, every client must present it in the
//      socket.io handshake auth ({ auth: { token: "..." } }). Unset keeps the
//      zero-config local demo working.
const allowedOrigins = (process.env.TRACKING_ALLOWED_ORIGINS ?? 'http://localhost:3000,http://127.0.0.1:3000')
  .split(',').map((s) => s.trim()).filter(Boolean)
const requiredToken = process.env.TRACKING_TOKEN ?? null

const io = new Server(PORT, {
  path: '/',
  cors: { origin: allowedOrigins, methods: ['GET', 'POST'] },
  maxHttpBufferSize: 1e6,
})

io.use((socket, next) => {
  if (!requiredToken) return next()
  if (socket.handshake.auth?.token === requiredToken) return next()
  next(new Error('unauthorized: missing/invalid tracking token'))
})

let timer: ReturnType<typeof setInterval> | null = null
let fsuTimer: ReturnType<typeof setInterval> | null = null
let alertTimer: ReturnType<typeof setInterval> | null = null
let kpiTimer: ReturnType<typeof setInterval> | null = null

async function activeShipments() {
  return db.awb.findMany({
    where: { status: { notIn: ['DLV', 'CAN'] } },
    include: { statusEvents: { orderBy: { eventTime: 'desc' }, take: 1 } },
    orderBy: { updatedAt: 'desc' },
    take: 60,
  })
}

async function emitSnapshot(socket: { emit: (ev: string, d: unknown) => void }) {
  const [shipments, delivered, kpis] = await Promise.all([
    activeShipments(),
    db.awb.count({ where: { status: 'DLV', updatedAt: { gte: new Date(Date.now() - 86400000) } } }),
    db.awb.aggregate({ where: { status: 'DEP' }, _sum: { chargeableWeightKg: true }, _count: true }),
  ])
  socket.emit('snapshot', {
    serverTime: new Date().toISOString(),
    shipments: shipments.map((a) => ({
      number: a.number, origin: a.origin, destination: a.destination,
      status: a.status, pieces: a.pieces, weightKg: a.chargeableWeightKg,
      commodity: a.commodityCode, isDgr: a.isDgr,
      lastStation: a.statusEvents[0]?.station ?? a.origin,
      lastEventTime: a.statusEvents[0]?.eventTime ?? a.createdAt,
    })),
    kpis: {
      active: shipments.length,
      inAir: shipments.filter((s) => s.status === 'DEP').length,
      delivered24h: delivered,
      tonnageInAir: Math.round((kpis._sum.chargeableWeightKg ?? 0) / 100) / 10,
    },
  })
}

function pick<T>(arr: T[]): T | undefined {
  return arr[Math.floor(Math.random() * arr.length)]
}

/** Advance one shipment through the FSU flow and persist it. */
async function advanceOne() {
  const candidates = await db.awb.findMany({
    where: { status: { in: FLOW.slice(0, -1) } },
    include: { statusEvents: { orderBy: { eventTime: 'desc' }, take: 1 } },
    orderBy: { updatedAt: 'asc' },
    take: 12,
  })
  const target = pick(candidates)
  if (!target) {
    // every shipment delivered -> recycle one back to BKD to keep the board alive
    await recycleOne()
    return
  }
  const next = FLOW[FLOW.indexOf(target.status) + 1]
  if (!next) return

  const station = ['DEP', 'RCS', 'MAN', 'FOH', 'BKD'].includes(next) ? target.origin
    : ['ARR', 'RCF', 'NFD', 'DLV'].includes(next) ? target.destination
    : target.origin
  const eventTime = new Date()
  const remarks = pick(STATION_REMARKS[next] ?? ['Status updated'])

  await db.shipmentEvent.create({
    data: { awbId: target.id, status: next, station, remarks, eventTime },
  })
  await db.awb.update({ where: { id: target.id }, data: { status: next } })

  io.emit('fsu:event', {
    number: target.number,
    from: target.status,
    to: next,
    station,
    remarks,
    eventTime: eventTime.toISOString(),
    route: `${target.origin}-${target.destination}`,
  })

  // when one lands, occasionally book a fresh cycle for a delivered AWB
  if (next === 'DLV' && Math.random() < 0.6) await recycleOne()
}

/** Reopen a delivered shipment as a new booking cycle (demo continuity). */
async function recycleOne() {
  const delivered = await db.awb.findMany({
    where: { status: 'DLV' },
    orderBy: { updatedAt: 'asc' },
    take: 5,
  })
  const target = pick(delivered)
  if (!target) return
  const eventTime = new Date()
  await db.shipmentEvent.create({
    data: { awbId: target.id, status: 'BKD', station: target.origin, remarks: 'New booking cycle — AWB rebooked for next flight', eventTime },
  })
  await db.awb.update({ where: { id: target.id }, data: { status: 'BKD' } })
  io.emit('fsu:event', {
    number: target.number,
    from: 'DLV',
    to: 'BKD',
    station: target.origin,
    remarks: 'New booking cycle — AWB rebooked for next flight',
    eventTime: eventTime.toISOString(),
    route: `${target.origin}-${target.destination}`,
  })
}

async function movementTick() {
  const shipments = await activeShipments()
  if (shipments.length === 0) return
  const n = Math.min(shipments.length, 1 + Math.floor(Math.random() * 2))
  for (let i = 0; i < n; i += 1) {
    const s = shipments[Math.floor(Math.random() * shipments.length)]
    const pctByStatus: Record<string, number> = { BKD: 5, FOH: 12, RCS: 20, MAN: 35, DEP: 60, ARR: 82, RCF: 88, NFD: 94, DLV: 100 }
    const jitter = s.status === 'DEP' ? Math.floor(Math.random() * 18) : Math.floor(Math.random() * 4)
    io.emit('track:update', {
      number: s.number,
      status: s.status,
      progressPct: Math.min(99, (pctByStatus[s.status] ?? 10) + jitter),
      station: s.statusEvents[0]?.station ?? s.origin,
      route: `${s.origin}-${s.destination}`,
      ts: Date.now(),
    })
  }
}

async function placiAlert() {
  const programs = ['ICS2_EU', 'PACT_CA', 'PLACI_GB', 'PLACI_UAE']
  const candidates = await db.awb.findMany({
    where: { status: { in: ['BKD', 'FOH', 'RCS', 'MAN', 'DEP'] } },
    take: 15,
  })
  const target = pick(candidates)
  if (!target) return
  const program = pick(programs)
  const alerts = [
    { risk: 'MEDIUM', msg: 'Targeted screening advised before uplift' },
    { risk: 'HIGH', msg: 'Do-Not-Load expected — goods description too generic' },
    { risk: 'MEDIUM', msg: 'EORI of house consignee missing — resubmit before departure' },
    { risk: 'LOW', msg: 'Pre-load data accepted, MRN issued' },
  ]
  const alert = { ...pick(alerts)!, program, awb: target.number, route: `${target.origin}-${target.destination}`, ts: new Date().toISOString() }
  io.emit('placi:alert', alert)
}

async function kpiTick() {
  const [active, inAir, delivered24h] = await Promise.all([
    db.awb.count({ where: { status: { notIn: ['DLV', 'CAN'] } } }),
    db.awb.count({ where: { status: 'DEP' } }),
    db.awb.count({ where: { status: 'DLV', updatedAt: { gte: new Date(Date.now() - 86400000) } } }),
  ])
  io.emit('kpi:tick', { active, inAir, delivered24h, ts: Date.now() })
}

io.on('connection', async (socket) => {
  await emitSnapshot(socket)
  socket.on('track:subscribe', (awb: string) => {
    void (async () => {
      const a = await db.awb.findUnique({
        where: { number: String(awb).toUpperCase() },
        include: { statusEvents: { orderBy: { eventTime: 'asc' } } },
      })
      if (!a) return socket.emit('track:error', { awb, message: 'AWB not found' })
      socket.emit('track:detail', {
        number: a.number,
        origin: a.origin,
        destination: a.destination,
        status: a.status,
        pieces: a.pieces,
        weightKg: a.chargeableWeightKg,
        events: a.statusEvents.map((e) => ({ status: e.status, station: e.station, remarks: e.remarks, eventTime: e.eventTime })),
      })
    })()
  })
})

function start() {
  if (timer) return
  timer = setInterval(() => void movementTick().catch(() => {}), 2500)
  fsuTimer = setInterval(() => void advanceOne().catch(() => {}), 9000)
  alertTimer = setInterval(() => void placiAlert().catch(() => {}), 14000)
  kpiTimer = setInterval(() => void kpiTick().catch(() => {}), 5000)
  console.log(`[tracking-service] live on :${PORT} (path=/)`)
}

start()

process.on('SIGINT', () => {
  if (timer) clearInterval(timer)
  if (fsuTimer) clearInterval(fsuTimer)
  if (alertTimer) clearInterval(alertTimer)
  if (kpiTimer) clearInterval(kpiTimer)
  void db.$disconnect()
  process.exit(0)
})
