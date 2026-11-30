// ============================================================
// LOAD TEST — 1000 virtual users against the live SkyCargo API
//
// Simulates the real user flows with a weighted mix:
//   35% browse flights (GET /api/flights)
//   20% list AWBs      (GET /api/awb)
//   15% track shipment (GET /api/awb/{n}/status)
//   15% rate quote     (POST /api/rates/quote — rating engine)
//   10% create booking (POST /api/bookings — write)
//    5% warehouse FSU  (POST /api/awb/{n}/status — write, legal RCS<->OFLD cycle)
//
// Each VU presents a distinct x-forwarded-for IP (realistic: 1000
// separate clients), so per-IP rate limits behave as in production.
//
// Usage:  bun tests/load/load-test.ts [--base http://localhost:3000]
// Output: console summary + scripts/load-results.json
// ============================================================

process.env.DATABASE_URL = 'file:/home/z/my-project/db/custom.db?connection_limit=2&socket_timeout=60'

const BASE = (process.argv.find((a) => a.startsWith('--base=')) ?? '--base=http://localhost:3000').split('=')[1]

// ---------- setup: ensure AWB pool for write flows ----------
const { PrismaClient } = await import('@prisma/client')
const prisma = new PrismaClient()

async function ensureTrackingPool() {
  // read-only: the dedicated 555-77000xx pool is pre-seeded by scripts/load-setup.ts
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
const LOAD_AWBS = AWB_POOL.filter((n) => n.startsWith('555-770000')) // dedicated write-cycle AWBs (RCS<->OFLD)
const AGENT_ID = await ensureAgent()
await prisma.$disconnect()

// ---------- load engine ----------
interface Stat {
  count: number
  errors: number
  byStatus: Map<number, number>
  lat: number[]
  samples: string[] // first few error bodies
}
const stats = new Map<string, Stat>()
function statFor(name: string): Stat {
  let s = stats.get(name)
  if (!s) {
    s = { count: 0, errors: 0, byStatus: new Map(), lat: [], samples: [] }
    stats.set(name, s)
  }
  return s
}

let stop = false
function pick<T>(arr: T[]): T {
  return arr[Math.floor(Math.random() * arr.length)]
}

// one virtual user loop
async function vu(id: number, phaseDurMs: number) {
  const ip = `10.${(id >> 8) & 255}.${id & 255}.${(id * 7) % 254 + 1}` // stable fake IP per VU
  const headers = {
    'content-type': 'application/json',
    'x-user-role': 'AIRLINE_STAFF', // demo mode header (server DEMO_AUTH=1)
    'x-forwarded-for': ip,
  }
  const deadline = Date.now() + phaseDurMs
  while (!stop && Date.now() < deadline) {
    const roll = Math.random()
    let name: string, res: Response | null = null
    const t0 = performance.now()
    try {
      if (roll < 0.35) {
        name = 'GET /api/flights'
        res = await fetch(`${BASE}/api/flights?status=SCHEDULED`, { headers, signal: AbortSignal.timeout(8000) })
      } else if (roll < 0.55) {
        name = 'GET /api/awb'
        res = await fetch(`${BASE}/api/awb`, { headers, signal: AbortSignal.timeout(8000) })
      } else if (roll < 0.7) {
        name = 'GET /api/awb/{n}/status'
        res = await fetch(`${BASE}/api/awb/${encodeURIComponent(pick(AWB_POOL))}/status`, { headers, signal: AbortSignal.timeout(8000) })
      } else if (roll < 0.85) {
        name = 'POST /api/rates/quote'
        res = await fetch(`${BASE}/api/rates/quote`, {
          method: 'POST', headers, signal: AbortSignal.timeout(8000),
          body: JSON.stringify({ origin: 'LHE', destination: 'JED', pieces: 4, grossWeightKg: 120 + Math.floor(Math.random() * 400), volumeM3: 1, participantId: AGENT_ID }),
        })
      } else if (roll < 0.95) {
        name = 'POST /api/bookings'
        const w = 50 + Math.floor(Math.random() * 900)
        res = await fetch(`${BASE}/api/bookings`, {
          method: 'POST', headers, signal: AbortSignal.timeout(8000),
          body: JSON.stringify({
            participantId: AGENT_ID, origin: 'LHE', destination: 'JED',
            pieces: 1 + Math.floor(Math.random() * 8), grossWeightKg: w,
            volumeM3: Math.round(w * 0.004 * 100) / 100, commodityCode: 'GEN',
          }),
        })
      } else {
        name = 'POST /api/awb/{n}/status'
        res = await fetch(`${BASE}/api/awb/${encodeURIComponent(pick(LOAD_AWBS.length ? LOAD_AWBS : AWB_POOL))}/status`, {
          method: 'POST', headers, signal: AbortSignal.timeout(8000),
          body: JSON.stringify({ status: Math.random() < 0.5 ? 'OFLD' : 'RCS', station: 'LHE', remarks: 'load-test cycle' }),
        })
      }
    } catch (e) {
      name = name ?? 'network-error'
      const s = statFor(name)
      s.errors += 1
      s.count += 1
      s.lat.push(performance.now() - t0)
      if (s.samples.length < 3) s.samples.push(`network: ${String(e).slice(0, 80)}`)
      continue
    }
    const dt = performance.now() - t0
    const s = statFor(name!)
    s.count += 1
    s.lat.push(dt)
    s.byStatus.set(res.status, (s.byStatus.get(res.status) ?? 0) + 1)
    if (res.status >= 400) {
      s.errors += 1
      if (s.samples.length < 3) {
        try {
          s.samples.push(`${res.status}: ${(await res.text()).slice(0, 120)}`)
        } catch { /* ignore */ }
      }
    }
    // small think time
    await new Promise((r) => setTimeout(r, 5 + Math.random() * 20))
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
  durSec: number
  rows: Array<{ name: string; rps: number; count: number; errors: number; p50: number; p95: number; p99: number; statuses: string }>
  totalRps: number
  errorPct: number
}

const phaseReport: PhaseSnapshot[] = []
const PHASES: Array<[string, number, number]> = [
  ['warmup', 10, 10],
  ['ramp-50', 50, 12],
  ['ramp-100', 100, 12],
  ['ramp-250', 250, 15],
  ['ramp-500', 500, 15],
  ['PEAK-1000', 1000, 20],
]

console.log(`Load test against ${BASE} | AWB pool: ${AWB_POOL.length} | agent: ${AGENT_ID}`)
console.log(`Phases: ${PHASES.map(([n, v]) => `${n}(${v}vu)`).join(' -> ')}\n`)

for (const [phaseName, vus, durSec] of PHASES) {
  // reset counters per phase
  stats.clear()
  const phaseDurMs = durSec * 1000
  const started = Date.now()
  stop = false
  const workers = Array.from({ length: vus }, (_, i) => vu(i, phaseDurMs))
  await Promise.race([
    Promise.all(workers),
    new Promise((r) => setTimeout(() => { stop = true; r(null) }, phaseDurMs + 10_000)),
  ])
  stop = true
  await new Promise((r) => setTimeout(r, 300)) // let sockets settle
  const wallSec = Math.max(0.001, (Date.now() - started) / 1000)

  const rows: PhaseSnapshot['rows'] = []
  let total = 0
  let errs = 0
  for (const [name, s] of stats) {
    const sorted = [...s.lat].sort((a, b) => a - b)
    const statuses = [...s.byStatus.entries()].map(([k, v]) => `${k}x${v}`).join(' ')
    rows.push({
      name,
      rps: Math.round((s.count / wallSec) * 10) / 10,
      count: s.count,
      errors: s.errors,
      p50: Math.round(percentile(sorted, 50)),
      p95: Math.round(percentile(sorted, 95)),
      p99: Math.round(percentile(sorted, 99)),
      statuses,
    })
    total += s.count
    errs += s.errors
  }
  rows.sort((a, b) => b.rps - a.rps)
  const snap: PhaseSnapshot = {
    phase: phaseName, vus, durSec: Math.round(wallSec * 10) / 10, rows,
    totalRps: Math.round((total / wallSec) * 10) / 10,
    errorPct: total ? Math.round((errs / total) * 1000) / 10 : 0,
  }
  phaseReport.push(snap)

  console.log(`\n=== ${phaseName.toUpperCase()} — ${vus} VUs (${snap.durSec}s) — total ${snap.totalRps} req/s, errors ${snap.errorPct}% ===`)
  console.table(rows.map((r) => ({ endpoint: r.name, rps: r.rps, p50ms: r.p50, p95ms: r.p95, p99ms: r.p99, errors: r.errors, statuses: r.statuses })))
  for (const [, s] of stats) {
    for (const sample of s.samples) console.log(`   sample: ${sample}`)
  }

  if (snap.errorPct > 90 && vus >= 500) {
    console.log('\n!! >90% errors at high load — ending further phases (system saturated)')
    break
  }
}

const { writeFileSync } = await import('node:fs')
writeFileSync(
  '/home/z/my-project/scripts/load-results.json',
  JSON.stringify({ base: BASE, phases: phaseReport, awbPool: AWB_POOL.length }, null, 2),
)
console.log('\nResults saved -> scripts/load-results.json')
process.exit(0)
