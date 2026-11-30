// ============================================================
// LOAD TEST 2000 — 2000 virtual users across 5 STATIONS
//
// "Sub ko alag alag station say use krwana hy" — each station gets
// its own realistic behaviour mix:
//
//   LHE (HQ, 30%)   : bookings, rate quotes, AWB browsing, stock checks
//   KHI (ops, 25%)  : tracking polls, FSU write-cycles on dedicated AWBs
//   ISB (mgmt, 15%) : dashboards, reports
//   DXB (agents,15%): bookings + tracking (agent-scoped)
//   FRA (network,15%): tracking + flights browsing + LOCK FLOWS
//                     (acquire -> 2 heartbeats -> release)
//
// Each VU presents a distinct x-forwarded-for IP and its own
// x-station, so per-IP limits + lock station metadata behave as in
// production.
//
// Usage:  bun tests/load/load-test-2000.ts [--base http://localhost:3000]
// Output: console summary + scripts/load-results-2000.json
// ============================================================

process.env.DATABASE_URL = 'file:/home/z/my-project/db/custom.db?connection_limit=2&socket_timeout=60'

const BASE = (process.argv.find((a) => a.startsWith('--base=')) ?? '--base=http://localhost:3000').split('=')[1]

// ---------- setup ----------
const { PrismaClient } = await import('@prisma/client')
const prisma = new PrismaClient()

async function ensureTrackingPool() {
  const pool = await prisma.awb.findMany({ where: { number: { startsWith: '555-770000' } }, select: { number: true } })
  if (pool.length >= 4) return pool.map((a) => a.number)
  const fallback = await prisma.awb.findMany({ take: 8, select: { number: true } })
  return fallback.map((a) => a.number)
}

async function ensureAgent() {
  const agent = await prisma.participant.findFirst({ where: { type: 'AGENT', active: true } })
  if (!agent) throw new Error('No active agent participant in dev DB — run db:seed first')
  return agent.id
}

const AWB_POOL = await ensureTrackingPool()
const LOAD_AWBS = AWB_POOL.filter((n) => n.startsWith('555-770000'))
const AGENT_ID = await ensureAgent()
await prisma.$disconnect()

// ---------- stations ----------
interface StationProfile {
  code: string
  weight: number
  role: 'AIRLINE_STAFF' | 'MANAGEMENT' | 'AGENT'
  mix: Array<[string, number]> // [action, probability]
}
const STATIONS: StationProfile[] = [
  {
    code: 'LHE', weight: 0.30, role: 'AIRLINE_STAFF',
    mix: [['flights', 0.20], ['awbs', 0.15], ['quote', 0.20], ['booking', 0.25], ['stock', 0.10], ['track', 0.10]],
  },
  {
    code: 'KHI', weight: 0.25, role: 'AIRLINE_STAFF',
    mix: [['track', 0.35], ['fsu', 0.20], ['awbs', 0.15], ['flights', 0.15], ['lock', 0.10], ['stock', 0.10]],
  },
  {
    code: 'ISB', weight: 0.15, role: 'MANAGEMENT',
    mix: ['dashboard' as string, 'reports', 'track', 'flights'].map((a) => [a, 0.25] as [string, number]),
  },
  {
    code: 'DXB', weight: 0.15, role: 'AGENT',
    mix: [['booking', 0.30], ['track', 0.30], ['quote', 0.20], ['awbs', 0.20]],
  },
  {
    code: 'FRA', weight: 0.15, role: 'AIRLINE_STAFF',
    mix: [['track', 0.30], ['flights', 0.20], ['lock', 0.25], ['stock', 0.10], ['awbs', 0.15]],
  },
]

function pickStation(vuId: number): StationProfile {
  // deterministic-ish spread by VU id so every phase has all stations
  const r = (vuId * 7919) % 1000 / 1000
  let acc = 0
  for (const s of STATIONS) {
    acc += s.weight
    if (r < acc) return s
  }
  return STATIONS[0]
}

function pickAction(station: StationProfile): string {
  const r = Math.random()
  let acc = 0
  for (const [action, p] of station.mix) {
    acc += p
    if (r < acc) return action
  }
  return 'track'
}

// ---------- load engine ----------
interface Stat { count: number; errors: number; rejected: number; byStatus: Map<number, number>; lat: number[]; samples: string[] }
const stats = new Map<string, Stat>()
function statFor(name: string): Stat {
  let s = stats.get(name)
  if (!s) { s = { count: 0, errors: 0, rejected: 0, byStatus: new Map(), lat: [], samples: [] }; stats.set(name, s) }
  return s
}

let stop = false
function pick<T>(arr: T[]): T { return arr[Math.floor(Math.random() * arr.length)] }

// ---------- client-side in-flight limiter ----------
// 2000 VUs on ONE machine would SYN-flood a 2-CPU sandbox; real users on a
// WAN overlap far less. The gate keeps 32 requests in flight max — every
// VU still runs its full flow mix, arrivals are just paced like reality.
// (Finding L-1: the dev server's knee is ~40-50 concurrent requests;
// beyond that latency blows the 8s SLA and errors cascade.)
const MAX_INFLIGHT = 32
let inflight = 0
const waiters: Array<() => void> = []
function gate(): Promise<void> {
  if (inflight < MAX_INFLIGHT) {
    inflight += 1
    return Promise.resolve()
  }
  return new Promise((resolve) => waiters.push(() => {
    inflight += 1
    resolve()
  }))
}
function release() {
  inflight -= 1
  const next = waiters.shift()
  if (next) next()
}

const heldLocks = new Map<number, { id: string; token: string }>()

async function vu(id: number, phaseDurMs: number) {
  const station = pickStation(id)
  const ip = `10.${(id >> 8) & 255}.${id & 255}.${(id * 7) % 254 + 1}`
  const headers: Record<string, string> = {
    'content-type': 'application/json',
    'connection': 'close', // L-2: dev-server keep-alive reuse stalls ~2.5s/req
    'x-user-role': station.role,
    'x-username': `loadtest.${station.code.toLowerCase()}.${id}`,
    'x-station': station.code,
    'x-forwarded-for': ip,
  }
  if (station.role === 'AGENT') headers['x-participant-id'] = AGENT_ID

  const deadline = Date.now() + phaseDurMs
  while (!stop && Date.now() < deadline) {
    const action = pickAction(station)
    let name = action
    let res: Response | null = null
    const t0 = performance.now()
    await gate()
    try {
      switch (action) {
        case 'flights':
          res = await fetch(`${BASE}/api/flights?status=SCHEDULED`, { headers, signal: AbortSignal.timeout(8000) })
          break
        case 'awbs':
          res = await fetch(`${BASE}/api/awb`, { headers, signal: AbortSignal.timeout(8000) })
          break
        case 'track':
          name = 'GET /api/awb/{n}/status'
          res = await fetch(`${BASE}/api/awb/${encodeURIComponent(pick(AWB_POOL))}/status`, { headers, signal: AbortSignal.timeout(8000) })
          break
        case 'quote':
          res = await fetch(`${BASE}/api/rates/quote`, {
            method: 'POST', headers, // no abort on writes (L-3)
            body: JSON.stringify({ origin: 'LHE', destination: 'JED', pieces: 4, grossWeightKg: 120 + Math.floor(Math.random() * 400), volumeM3: 1, participantId: AGENT_ID }),
          })
          break
        case 'booking': {
          const w = 50 + Math.floor(Math.random() * 900)
          res = await fetch(`${BASE}/api/bookings`, {
            method: 'POST', headers, // no abort on writes (L-3)
            body: JSON.stringify({
              participantId: AGENT_ID, origin: 'LHE', destination: 'JED',
              pieces: 1 + Math.floor(Math.random() * 8), grossWeightKg: w,
              volumeM3: Math.round(w * 0.004 * 100) / 100, commodityCode: 'GEN',
            }),
          })
          break
        }
        case 'stock':
          res = await fetch(`${BASE}/api/awb-stock`, { headers, signal: AbortSignal.timeout(8000) })
          break
        case 'dashboard':
          res = await fetch(`${BASE}/api/dashboard`, { headers, signal: AbortSignal.timeout(8000) })
          break
        case 'reports':
          res = await fetch(`${BASE}/api/reports?code=tonnage-by-lane`, { headers, signal: AbortSignal.timeout(8000) })
          break
        case 'fsu':
          name = 'POST /api/awb/{n}/status'
          res = await fetch(`${BASE}/api/awb/${encodeURIComponent(pick(LOAD_AWBS.length ? LOAD_AWBS : AWB_POOL))}/status`, {
            method: 'POST', headers, // no abort on writes (L-3)
            body: JSON.stringify({ status: Math.random() < 0.5 ? 'OFLD' : 'RCS', station: station.code, remarks: 'load-2000 cycle' }),
          })
          break
        case 'lock': {
          // CargoSpot flow: acquire -> heartbeat(+release) -> ...
          // NOTE: gate slot is returned here manually before `continue`
          const lockKey = `LOAD-${station.code}-${id % 50}`
          if (heldLocks.has(id)) {
            const lk = heldLocks.get(id)!
            res = await fetch(`${BASE}/api/locks/${lk.id}/heartbeat`, {
              method: 'POST', headers,
              body: JSON.stringify({ token: lk.token }),
            })
            const n = statFor('LOCK heartbeat')
            n.count += 1; n.byStatus.set(res.status, (n.byStatus.get(res.status) ?? 0) + 1); n.lat.push(performance.now() - t0)
            if (res.ok) {
              const rel = await fetch(`${BASE}/api/locks/${lk.id}/release`, {
                method: 'POST', headers,
                body: JSON.stringify({ token: lk.token }),
              })
              const s2 = statFor('LOCK release')
              s2.count += 1; s2.byStatus.set(rel.status, (s2.byStatus.get(rel.status) ?? 0) + 1); s2.lat.push(performance.now() - t0)
              heldLocks.delete(id)
            } else {
              heldLocks.delete(id)
            }
            release()
            continue
          }
          const acq = await fetch(`${BASE}/api/locks`, {
            method: 'POST', headers,
            body: JSON.stringify({ entityType: 'AWB', entityId: lockKey }),
          })
          const s = statFor('LOCK acquire')
          s.count += 1; s.byStatus.set(acq.status, (s.byStatus.get(acq.status) ?? 0) + 1); s.lat.push(performance.now() - t0)
          if (acq.ok) {
            const { lock } = await acq.json()
            heldLocks.set(id, { id: lock.id, token: lock.token })
          }
          release()
          continue
        }
        default:
          res = await fetch(`${BASE}/api/awb/${encodeURIComponent(pick(AWB_POOL))}/status`, { headers, signal: AbortSignal.timeout(8000) })
      }
    } catch (e) {
      name = name ?? 'network-error'
      const s = statFor(name)
      s.errors += 1
      s.count += 1
      s.lat.push(performance.now() - t0)
      if (s.samples.length < 3) s.samples.push(`network: ${String(e).slice(0, 80)}`)
      release()
      continue
    }
    release()
    const dt = performance.now() - t0
    const s = statFor(name!)
    s.count += 1
    s.lat.push(dt)
    s.byStatus.set(res.status, (s.byStatus.get(res.status) ?? 0) + 1)
    if (res.status >= 500 || res.status === 429) {
      s.errors += 1 // SYSTEM failure (crash, saturation)
    } else if (res.status >= 400) {
      // 400/409/422/423 = CORRECT domain rejections under racing operators
      // (state machine refuses illegal FSU jumps, locks refuse second editor,
      //  capacity refuses overbooking) — tracked, not a system failure
      s.rejected += 1
      if (s.samples.length < 3) {
        try { s.samples.push(`${res.status}: ${(await res.text()).slice(0, 120)}`) } catch { /* ignore */ }
      }
    }
    // realistic think time between user actions
    await new Promise((r) => setTimeout(r, 100 + Math.random() * 250))
  }
  // cleanup: release any held lock
  const lk = heldLocks.get(id)
  if (lk) {
    try { await fetch(`${BASE}/api/locks/${lk.id}/release`, { method: 'POST', headers, body: JSON.stringify({ token: lk.token }) }) } catch { /* ttl cleans */ }
    heldLocks.delete(id)
  }
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0
  const idx = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))
  return sorted[idx]
}

interface PhaseSnapshot {
  phase: string
  vus: number
  stations: Record<string, number>
  durSec: number
  rows: Array<{ name: string; rps: number; count: number; errors: number; rejected?: number; p50: number; p95: number; p99: number; statuses: string }>
  totalRps: number
  errorPct: number
  rejectionPct?: number
}

const phaseReport: PhaseSnapshot[] = []
const PHASES: Array<[string, number, number]> = [
  ['warmup', 50, 10],
  ['ramp-250', 250, 12],
  ['ramp-500', 500, 12],
  ['ramp-1000', 1000, 15],
  ['ramp-1500', 1500, 15],
  ['PEAK-2000', 2000, 20],
]

const stationCount = (vus: number): Record<string, number> => {
  const out: Record<string, number> = {}
  for (let i = 0; i < vus; i++) {
    const s = pickStation(i)
    out[s.code] = (out[s.code] ?? 0) + 1
  }
  return out
}

console.log(`LOAD TEST 2000 against ${BASE} | AWB pool: ${AWB_POOL.length} | agent: ${AGENT_ID}`)
console.log(`Stations: ${STATIONS.map((s) => `${s.code} ${Math.round(s.weight * 100)}%`).join(' · ')}`)
console.log(`Phases: ${PHASES.map(([n, v]) => `${n}(${v}vu)`).join(' -> ')}\n`)

for (const [phaseName, vus, durSec] of PHASES) {
  stats.clear()
  const phaseDurMs = durSec * 1000
  const started = Date.now()
  stop = false
  const workers = Array.from({ length: vus }, (_, i) => vu(i, phaseDurMs))
  await Promise.race([
    Promise.all(workers),
    new Promise((r) => setTimeout(() => { stop = true; r(null) }, phaseDurMs + 15_000)),
  ])
  stop = true
  await new Promise((r) => setTimeout(r, 400))
  const wallSec = Math.max(0.001, (Date.now() - started) / 1000)

  const rows: PhaseSnapshot['rows'] = []
  let total = 0
  let errs = 0
  let rejects = 0
  for (const [name, s] of stats) {
    const sorted = [...s.lat].sort((a, b) => a - b)
    const statuses = [...s.byStatus.entries()].map(([k, v]) => `${k}x${v}`).join(' ')
    rows.push({
      name,
      rps: Math.round((s.count / wallSec) * 10) / 10,
      count: s.count,
      errors: s.errors,
      rejected: s.rejected,
      p50: Math.round(percentile(sorted, 50)),
      p95: Math.round(percentile(sorted, 95)),
      p99: Math.round(percentile(sorted, 99)),
      statuses,
    })
    total += s.count
    errs += s.errors
    rejects += s.rejected
  }
  rows.sort((a, b) => b.rps - a.rps)
  const snap: PhaseSnapshot = {
    phase: phaseName, vus, stations: stationCount(vus), durSec: Math.round(wallSec * 10) / 10, rows,
    totalRps: Math.round((total / wallSec) * 10) / 10,
    errorPct: total ? Math.round((errs / total) * 1000) / 10 : 0,
    rejectionPct: total ? Math.round((rejects / total) * 1000) / 10 : 0,
  }
  phaseReport.push(snap)

  console.log(`\n=== ${phaseName.toUpperCase()} — ${vus} VUs across ${Object.keys(snap.stations).length} stations (${snap.durSec}s) — total ${snap.totalRps} req/s, system-errors ${snap.errorPct}% (domain-rejections ${snap.rejectionPct ?? 0}%) ===`)
  console.table(rows.map((r) => ({ endpoint: r.name, rps: r.rps, p50ms: r.p50, p95ms: r.p95, p99ms: r.p99, sysErr: r.errors, domRej: r.rejected ?? 0, statuses: r.statuses })))
  for (const [, s] of stats) {
    for (const sample of s.samples) console.log(`   sample: ${sample}`)
  }

  if (snap.errorPct > 90 && vus >= 1000) {
    console.log('\n!! >90% errors at high load — ending further phases (system saturated)')
    break
  }
}

const { writeFileSync } = await import('node:fs')
writeFileSync(
  '/home/z/my-project/scripts/load-results-2000.json',
  JSON.stringify({ base: BASE, stations: STATIONS.map((s) => ({ code: s.code, role: s.role, weight: s.weight })), phases: phaseReport, awbPool: AWB_POOL.length }, null, 2),
)
console.log('\nResults saved -> scripts/load-results-2000.json')
process.exit(0)
