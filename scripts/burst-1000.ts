/**
 * 1000-VU burst — the explicit "1000 users at once" question.
 * 15 seconds, 1000 concurrent virtual users, weighted endpoint mix
 * (same flows as tests/load/load-test.ts), each VU a distinct XFF.
 * Output: per-endpoint + total status distribution and latency p50/p95/p99.
 */
const BASE = 'http://localhost:3000'
const DURATION_MS = 15_000
const VUS = 1000

const staff = { 'x-user-role': 'AIRLINE_STAFF', 'x-username': 'ops.lhe', 'x-station': 'LHE' }
const agentId = 'AG-7842'

let loadAwbs: string[] = []
{
  const { PrismaClient } = await import('@prisma/client')
  const p = new PrismaClient()
  const rows = await p.awb.findMany({ where: { number: { startsWith: '555-770000' } }, select: { number: true } })
  loadAwbs = rows.map((r) => r.number)
  await p.$disconnect()
}
if (!loadAwbs.length) { console.log('no write pool — run scripts/load-setup.ts'); process.exit(1) }

const pick = <T,>(arr: T[]) => arr[Math.floor(Math.random() * arr.length)]
// per-VU flow: [weight, make request]
const flows: Array<[number, (vu: number) => { path: string; method: string; body?: unknown }]> = [
  [35, () => ({ path: '/api/flights', method: 'GET' })],
  [20, () => ({ path: '/api/awb', method: 'GET' })],
  [15, (vu) => ({ path: `/api/awb/${pick(loadAwbs)}/status`, method: 'GET' })],
  [15, () => ({ path: '/api/rates/quote', method: 'POST', body: { origin: 'LHE', destination: 'JED', pieces: 2, grossWeightKg: 80, volumeM3: 0.4 } })],
  [10, (vu) => ({ path: '/api/bookings', method: 'POST', body: { flightId: null, participantId: agentId, origin: 'LHE', destination: 'JED', pieces: 1, grossWeightKg: 25, volumeM3: 0.1, commodityCode: 'GEN' } })],
  [5, () => ({ path: `/api/awb/${pick(loadAwbs)}/status`, method: 'POST', body: { status: Math.random() > 0.5 ? 'OFLD' : 'RCS', station: 'LHE', remarks: 'load-burst' } })],
]
const total = flows.reduce((s, [w]) => s + w, 0)

const statusCount = new Map<number, number>()
const errCount = new Map<string, number>()
const latencies: number[] = []
let done = 0
const started = Date.now()

async function vu(id: number) {
  const headers = { ...staff, 'x-forwarded-for': `10.${(id >> 8) & 255}.${id & 255}.${(id * 7) % 254 + 1}` }
  while (Date.now() - started < DURATION_MS) {
    let r = Math.random() * total, flow = flows[0]
    for (const f of flows) { r -= f[0]; if (r <= 0) { flow = f; break } }
    const { path, method, body } = flow[1](id)
    const t0 = performance.now()
    try {
      const res = await fetch(`${BASE}${path}`, {
        method,
        headers: { 'Content-Type': 'application/json', ...headers },
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(9000),
      })
      await res.arrayBuffer()
      const ms = performance.now() - t0
      latencies.push(ms)
      statusCount.set(res.status, (statusCount.get(res.status) ?? 0) + 1)
    } catch (e: any) {
      const k = String(e?.name ?? e?.message ?? 'error').slice(0, 24)
      errCount.set(k, (errCount.get(k) ?? 0) + 1)
    }
    done++
  }
}

console.log(`1000-VU burst: ${VUS} users x ${DURATION_MS / 1000}s -> ${BASE}`)
await Promise.all(Array.from({ length: VUS }, (_, i) => vu(i)))
const wall = (Date.now() - started) / 1000

latencies.sort((a, b) => a - b)
const pct = (p: number) => latencies.length ? Math.round(latencies[Math.floor((p / 100) * (latencies.length - 1))]) : -1
const statuses = [...statusCount.entries()].sort((a, b) => a[0] - b[0]).map(([s, c]) => `${s}x${c}`).join(' ')
const errors = [...errCount.entries()].map(([k, c]) => `${k}x${c}`).join(' ')
const ok2xx = [...statusCount.entries()].filter(([s]) => s < 300).reduce((sum, [, c]) => sum + c, 0)
console.log(`\nwall: ${wall.toFixed(1)}s | requests: ${done} | rps: ${(done / wall).toFixed(1)}`)
console.log(`latency p50: ${pct(50)}ms | p95: ${pct(95)}ms | p99: ${pct(99)}ms`)
console.log(`statuses: ${statuses || 'none'}`)
console.log(`transport errors: ${errors || 'none'}`)
console.log(`success rate: ${(100 * ok2xx / Math.max(1, done)).toFixed(1)}%`)
