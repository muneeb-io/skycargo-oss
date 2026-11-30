// ============================================================
// LOAD TEST 1000 · PAGE-AWARE — 1000 virtual users, every one sitting
// on a PAGE (Cargospot-style screens) with:
//   · presence heartbeats  (who is on the page — the awareness feed)
//   · per-page preferences (Customize menu saves)
//   · duty catalog reads   (rights resolution under load)
//   · the normal ops mix   (flights/AWBs/track/quote/booking/FSU/locks)
//   · CONCURRENCY AWARENESS CHECKS: two VUs work the SAME AWB — the
//     loser MUST receive 423 with the winner's identity, and both must
//     appear in each other's presence snapshot ("dono users ko pata hu
//     kia update hu raha hy ya kon us page per kam kr raha hy").
//
// Usage:  bun tests/load/load-test-1000-pages.ts [--base http://localhost:3000]
// Output: console summary + scripts/load-results-1000-pages.json
// ============================================================

process.env.DATABASE_URL = 'file:/home/z/my-project/db/custom.db?connection_limit=2&socket_timeout=60'

const BASE = (process.argv.find((a) => a.startsWith('--base=')) ?? '--base=http://localhost:3000').split('=')[1]

const { PrismaClient } = await import('@prisma/client')
const prisma = new PrismaClient()

async function ensureData() {
  const pool = await prisma.awb.findMany({ take: 12, select: { number: true } })
  if (pool.length === 0) throw new Error('No AWBs in dev DB — run db:seed first')
  const agent = await prisma.participant.findFirst({ where: { type: 'AGENT', active: true }, select: { id: true } })
  if (!agent) throw new Error('No active agent in dev DB — run db:seed first')
  return { awbs: pool.map((a) => a.number), agentId: agent.id }
}
const { awbs: AWB_POOL, agentId: AGENT_ID } = await ensureData()
await prisma.$disconnect()

// ---------- page assignment per VU (station -> possible pages) ----------
const STATIONS: Array<{ code: string; weight: number; role: string; pages: string[] }> = [
  { code: 'LHE', weight: 0.30, role: 'AIRLINE_STAFF', pages: ['bookings', 'flights', 'awb', 'movement'] },
  { code: 'KHI', weight: 0.25, role: 'AIRLINE_STAFF', pages: ['awb', 'acceptance', 'ulds', 'movement'] },
  { code: 'ISB', weight: 0.15, role: 'MANAGEMENT', pages: ['dashboard', 'reports', 'billing'] },
  { code: 'DXB', weight: 0.15, role: 'AGENT', pages: ['bookings', 'tracking'] },
  { code: 'FRA', weight: 0.15, role: 'AIRLINE_STAFF', pages: ['flights', 'stock', 'awb'] },
]
function stationFor(vuId: number) {
  const r = (vuId * 7919) % 1000 / 1000
  let acc = 0
  for (const s of STATIONS) {
    acc += s.weight
    if (r < acc) return s
  }
  return STATIONS[0]
}

interface Stat { count: number; errors: number; rejected: number; byStatus: Map<number, number>; lat: number[]; samples: string[] }
const stats = new Map<string, Stat>()
function statFor(name: string): Stat {
  let s = stats.get(name)
  if (!s) { s = { count: 0, errors: 0, rejected: 0, byStatus: new Map(), lat: [], samples: [] }; stats.set(name, s) }
  return s
}
function rec(name: string, res: Response | null, t0: number, err?: string) {
  const s = statFor(name)
  s.count += 1
  s.lat.push(performance.now() - t0)
  if (!res) {
    s.errors += 1
    if (s.samples.length < 3) s.samples.push(`network: ${String(err).slice(0, 80)}`)
    return
  }
  s.byStatus.set(res.status, (s.byStatus.get(res.status) ?? 0) + 1)
  if (res.status >= 500 || res.status === 429) s.errors += 1
  else if (res.status >= 400) {
    s.rejected += 1
    // clone() so the CALLER can still read the original body (423 holder JSON)
    if (s.samples.length < 3) {
      res.clone().text().then((t) => { if (s.samples.length < 3) s.samples.push(`${res.status}: ${t.slice(0, 100)}`) }).catch(() => undefined)
    }
  }
}

// client-side in-flight limiter (same finding L-1 as the 2000 script)
const MAX_INFLIGHT = 32
let inflight = 0
const waiters: Array<() => void> = []
async function gate(): Promise<void> {
  if (inflight < MAX_INFLIGHT) { inflight += 1; return }
  await new Promise<void>((resolve) => waiters.push(() => { inflight += 1; resolve() }))
}
function release() {
  inflight -= 1
  const next = waiters.shift()
  if (next) next()
}

let stop = false
const pick = <T,>(arr: T[]): T => arr[Math.floor(Math.random() * arr.length)]

// ---------- awareness verification counters ----------
const awareness = {
  lockLoserGot423WithHolder: 0,
  lockLoserMissingHolder: 0,
  mutationBlockedWhileLocked: 0,
  mutationLeakedWhileLocked: 0,
  presenceShowedBothUsers: 0,
  presenceMissingPeer: 0,
  presenceShowedLockHolder: 0,
  holderFlipAfterRelease: 0,
  holderFlipFailed: 0,
}

async function contentionPair(vuA: number, vuB: number, awb: string, durMs: number) {
  const mkHeaders = (vuId: number, user: string) => ({
    'content-type': 'application/json',
    connection: 'close',
    'x-user-role': 'AIRLINE_STAFF',
    'x-username': user,
    'x-station': vuId % 2 === 0 ? 'LHE' : 'KHI',
    'x-forwarded-for': `10.${(vuId >> 8) & 255}.${vuId & 255}.1`,
  })
  const userA = `qa.lockerA.${vuA}`
  const userB = `qa.lockerB.${vuB}`
  const deadline = Date.now() + durMs
  while (!stop && Date.now() < deadline) {
    // 1) A acquires the AWB lock (PER-PAIR AWB — L4-3: 8 pairs sharing one
    // record fought each other and polluted the holder-flip signal)
    const acq = await fetch(`${BASE}/api/locks`, { method: 'POST', headers: mkHeaders(vuA, userA), body: JSON.stringify({ entityType: 'AWB', entityId: awb }) })
    rec('CONTENTION A acquire', acq, performance.now())
    if (!acq.ok) { await new Promise((r) => setTimeout(r, 300)); continue }
    const { lock } = (await acq.json()) as { lock: { id: string; token: string } }
    await new Promise((r) => setTimeout(r, 120))
    // 2) B tries to acquire → must get 423 with A's identity
    const t0 = performance.now()
    const deny = await fetch(`${BASE}/api/locks`, { method: 'POST', headers: mkHeaders(vuB, userB), body: JSON.stringify({ entityType: 'AWB', entityId: awb }) })
    rec('CONTENTION B denied', deny, t0)
    if (deny.status === 423) {
      const body = (await deny.json()) as { holder?: { lockedBy?: string } }
      if (body.holder?.lockedBy === userA) awareness.lockLoserGot423WithHolder += 1
      else awareness.lockLoserMissingHolder += 1
    }
    // 3) both heartbeat presence on the AWB page, then B reads the snapshot
    await fetch(`${BASE}/api/presence`, { method: 'POST', headers: mkHeaders(vuA, userA), body: JSON.stringify({ pageKey: 'awb', recordRef: awb }) })
    await fetch(`${BASE}/api/presence`, { method: 'POST', headers: mkHeaders(vuB, userB), body: JSON.stringify({ pageKey: 'awb', recordRef: awb }) })
    const t1 = performance.now()
    const snap = await fetch(`${BASE}/api/presence?page=awb`, { headers: mkHeaders(vuB, userB) })
    rec('CONTENTION presence snapshot', snap, t1)
    if (snap.ok) {
      const s = (await snap.json()) as { users: Array<{ username: string }>; locks: Array<{ lockedBy: string }> }
      const names = new Set(s.users.map((u) => u.username))
      if (names.has(userA) && names.has(userB)) awareness.presenceShowedBothUsers += 1
      else awareness.presenceMissingPeer += 1
      if (s.locks.some((l) => l.lockedBy === userA)) awareness.presenceShowedLockHolder += 1
    }
    // 4) B attempts a mutation while A holds the lock → must be refused 423
    const t2 = performance.now()
    const mut = await fetch(`${BASE}/api/awb/${encodeURIComponent(awb)}/status`, {
      method: 'POST', headers: mkHeaders(vuB, userB),
      body: JSON.stringify({ status: 'FOH', station: 'KHI', remarks: 'awareness probe' }),
    })
    rec('CONTENTION B mutation blocked?', mut, t2)
    if (mut.status === 423) awareness.mutationBlockedWhileLocked += 1
    else if (mut.ok) awareness.mutationLeakedWhileLocked += 1 // LOST-UPDATE BUG if this ever fires
    // 5) A releases → B acquires (holder flip)
    const rel = await fetch(`${BASE}/api/locks/${lock.id}/release`, { method: 'POST', headers: mkHeaders(vuA, userA), body: JSON.stringify({ token: lock.token }) })
    rec('CONTENTION A release', rel, performance.now())
    if (rel.ok) {
      const flip = await fetch(`${BASE}/api/locks`, { method: 'POST', headers: mkHeaders(vuB, userB), body: JSON.stringify({ entityType: 'AWB', entityId: awb }) })
      rec('CONTENTION B re-acquire', flip, performance.now())
      if (flip.ok) awareness.holderFlipAfterRelease += 1
      else awareness.holderFlipFailed += 1
      const got = (await flip.json()) as { lock?: { id: string; token: string } }
      if (got.lock) await fetch(`${BASE}/api/locks/${got.lock.id}/release`, { method: 'POST', headers: mkHeaders(vuB, userB), body: JSON.stringify({ token: got.lock.token }) })
    }
    await new Promise((r) => setTimeout(r, 200 + Math.random() * 200))
  }
}

async function vu(id: number, durMs: number) {
  const station = stationFor(id)
  const page = station.pages[id % station.pages.length]
  const headers: Record<string, string> = {
    'content-type': 'application/json',
    connection: 'close',
    'x-user-role': station.role,
    'x-username': `loadtest.${station.code.toLowerCase()}.${id}`,
    'x-station': station.code,
    'x-forwarded-for': `10.${(id >> 8) & 255}.${id & 255}.${(id * 7) % 254 + 1}`,
  }
  if (station.role === 'AGENT') headers['x-participant-id'] = AGENT_ID
  const deadline = Date.now() + durMs
  let beat = 0
  while (!stop && Date.now() < deadline) {
    // PAGE LAYER: heartbeat + snapshot every 3rd cycle (≈ every few seconds of wall time)
    if (beat % 3 === 0) {
      const t0 = performance.now()
      await gate()
      try {
        const hb = await fetch(`${BASE}/api/presence`, { method: 'POST', headers, body: JSON.stringify({ pageKey: page }) })
        rec(`PRESENCE heartbeat [${page}]`, hb, t0)
      } catch (e) { rec(`PRESENCE heartbeat [${page}]`, null, t0, String(e)) }
      release()
      const t1 = performance.now()
      await gate()
      try {
        const snap = await fetch(`${BASE}/api/presence?page=${page}`, { headers, signal: AbortSignal.timeout(8000) })
        rec(`PRESENCE snapshot [${page}]`, snap, t1)
      } catch (e) { rec(`PRESENCE snapshot [${page}]`, null, t1, String(e)) }
      release()
    }
    beat += 1

    // PREFERENCES: every VU saves its Customize state twice per phase
    if (beat % 7 === 0) {
      const t0 = performance.now()
      await gate()
      try {
        const put = await fetch(`${BASE}/api/preferences?page=${page}`, {
          method: 'PUT', headers,
          body: JSON.stringify({ density: 'compact', defaultQuery: { origin: 'LHE' }, quickLinks: ['bookings', 'flights'], deleteConfirm: false }),
        })
        rec(`PREFS save [${page}]`, put, t0)
      } catch (e) { rec(`PREFS save [${page}]`, null, t0, String(e)) }
      release()
    }

    // RATING QUOTES: agents price shipments continuously (bounded bodies only)
    if (station.role === 'AGENT' && beat % 9 === 0) {
      const t0 = performance.now()
      await gate()
      try {
        const q = await fetch(`${BASE}/api/rates/quote`, {
          method: 'POST', headers,
          body: JSON.stringify({ origin: 'LHE', destination: 'DXB', pieces: 3, grossWeightKg: 180, volumeM3: 1.2, declaredValue: 500 }),
          signal: AbortSignal.timeout(8000),
        })
        rec('OPS quote (agent)', q, t0)
      } catch (e) { rec('OPS quote (agent)', null, t0, String(e)) }
      release()
    }

    // DUTY catalog read (Admin / rights resolution)
    if (beat % 11 === 0 && station.role === 'AIRLINE_STAFF') {
      const t0 = performance.now()
      await gate()
      try {
        const d = await fetch(`${BASE}/api/duty-codes`, { headers, signal: AbortSignal.timeout(8000) })
        rec('DUTY catalog read', d, t0)
      } catch (e) { rec('DUTY catalog read', null, t0, String(e)) }
      release()
    }

    // OPERATIONS MIX on the page's backend
    let res: Response | null = null
    let name = `OPS ${page}`
    const t0 = performance.now()
    await gate()
    try {
      switch (page) {
        case 'bookings':
          res = await fetch(`${BASE}/api/bookings`, { headers, signal: AbortSignal.timeout(8000) })
          break
        case 'flights':
          res = await fetch(`${BASE}/api/flights?status=SCHEDULED`, { headers, signal: AbortSignal.timeout(8000) })
          break
        case 'awb':
          name = 'OPS awb list'
          res = await fetch(`${BASE}/api/awb`, { headers, signal: AbortSignal.timeout(8000) })
          break
        case 'acceptance':
          name = 'OPS track (acceptance)'
          res = await fetch(`${BASE}/api/awb/${encodeURIComponent(pick(AWB_POOL))}/status`, { headers, signal: AbortSignal.timeout(8000) })
          break
        case 'ulds':
          res = await fetch(`${BASE}/api/ulds`, { headers, signal: AbortSignal.timeout(8000) })
          break
        case 'movement':
          name = 'OPS movement board'
          res = await fetch(`${BASE}/api/flight-movement`, { headers, signal: AbortSignal.timeout(8000) })
          break
        case 'dashboard':
          // role dashboards: MANAGEMENT → revenue, staff → operations board
          name = `OPS dashboard (${station.role === 'MANAGEMENT' ? 'revenue' : 'operations'})`
          res = await fetch(`${BASE}/api/dashboard?view=${station.role === 'MANAGEMENT' ? 'revenue' : 'operations'}`, { headers, signal: AbortSignal.timeout(8000) })
          break
        case 'reports':
          res = await fetch(`${BASE}/api/reports?code=tonnage-by-lane`, { headers, signal: AbortSignal.timeout(8000) })
          break
        case 'billing':
          res = await fetch(`${BASE}/api/billing/cass`, { headers, signal: AbortSignal.timeout(8000) })
          break
        case 'tracking':
          name = 'OPS track'
          res = await fetch(`${BASE}/api/awb/${encodeURIComponent(pick(AWB_POOL))}/status`, { headers, signal: AbortSignal.timeout(8000) })
          break
        case 'stock':
          res = await fetch(`${BASE}/api/awb-stock`, { headers, signal: AbortSignal.timeout(8000) })
          break
        default:
          res = await fetch(`${BASE}/api/dashboard`, { headers, signal: AbortSignal.timeout(8000) })
      }
    } catch (e) { res = null; rec(name, null, t0, String(e)) }
    release()
    if (res) rec(name, res, t0)

    await new Promise((r) => setTimeout(r, 100 + Math.random() * 250))
  }
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0
  return sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))]
}

const phaseReport: unknown[] = []
const PHASES: Array<[string, number, number]> = [
  ['warmup', 50, 8],
  ['ramp-250', 250, 10],
  ['ramp-500', 500, 10],
  ['PEAK-1000', 1000, 15],
]

console.log(`LOAD TEST 1000 (page-aware) against ${BASE} | AWB pool ${AWB_POOL.length} | 8 contention pairs on separate AWBs`)
for (const [phase, vus, durSec] of PHASES) {
  stats.clear()
  const durMs = durSec * 1000
  const started = Date.now()
  stop = false
  // 8 contention pairs run THROUGHOUT every phase — each pair on its OWN
  // AWB so the awareness checks measure one A-vs-B battle, not cross-pair noise
  const pairs = Array.from({ length: 8 }, (_, i) => contentionPair(9000 + i * 2, 9001 + i * 2, AWB_POOL[i % AWB_POOL.length], durMs))
  const workers = Array.from({ length: vus }, (_, i) => vu(i, durMs))
  await Promise.race([
    Promise.all([...workers, ...pairs]),
    new Promise((r) => setTimeout(() => { stop = true; r(null) }, durMs + 20_000)),
  ])
  stop = true
  await new Promise((r) => setTimeout(r, 500))
  const wallSec = Math.max(0.001, (Date.now() - started) / 1000)

  const rows: Array<Record<string, unknown>> = []
  let total = 0, errs = 0, rejects = 0
  for (const [name, s] of stats) {
    const sorted = [...s.lat].sort((a, b) => a - b)
    rows.push({
      name, rps: Math.round((s.count / wallSec) * 10) / 10, count: s.count, errors: s.errors, rejected: s.rejected,
      p50: Math.round(percentile(sorted, 50)), p95: Math.round(percentile(sorted, 95)), p99: Math.round(percentile(sorted, 99)),
      statuses: [...s.byStatus.entries()].map(([k, v]) => `${k}x${v}`).join(' '),
    })
    total += s.count; errs += s.errors; rejects += s.rejected
  }
  rows.sort((a, b) => (b.rps as number) - (a.rps as number))
  const errorPct = total ? Math.round((errs / total) * 1000) / 10 : 0
  phaseReport.push({ phase, vus, durSec: Math.round(wallSec * 10) / 10, totalRps: Math.round((total / wallSec) * 10) / 10, errorPct, rejectionPct: total ? Math.round((rejects / total) * 1000) / 10 : 0, rows, awareness: { ...awareness } })
  console.log(`\n=== ${phase.toUpperCase()} — ${vus} VUs (${Math.round(wallSec)}s) · ${Math.round((total / wallSec) * 10) / 10} req/s · sysErr ${errorPct}% · domRej ${Math.round((rejects / Math.max(1, total)) * 1000) / 10}% ===`)
  console.table(rows.map((r) => ({ endpoint: r.name as string, rps: r.rps, p50: r.p50, p95: r.p95, p99: r.p99, sysErr: r.errors, domRej: r.rejected, statuses: r.statuses })))
}

console.log('\n=== CONCURRENCY AWARENESS VERIFICATION (8 pairs, all phases) ===')
console.table([
  { check: 'loser lock attempt → 423 WITH holder identity', ok: awareness.lockLoserGot423WithHolder, bad: awareness.lockLoserMissingHolder },
  { check: 'mutation while another holds lock → 423 (no lost update)', ok: awareness.mutationBlockedWhileLocked, bad: awareness.mutationLeakedWhileLocked },
  { check: 'presence snapshot shows BOTH users on the page', ok: awareness.presenceShowedBothUsers, bad: awareness.presenceMissingPeer },
  { check: 'presence snapshot shows the lock holder', ok: awareness.presenceShowedLockHolder, bad: null },
  { check: 'after release, second user acquires (holder flip)', ok: awareness.holderFlipAfterRelease, bad: awareness.holderFlipFailed },
])

const { writeFileSync } = await import('node:fs')
writeFileSync('/home/z/my-project/scripts/load-results-1000-pages.json', JSON.stringify({ base: BASE, phases: phaseReport, awareness }, null, 2))
console.log('\nResults saved -> scripts/load-results-1000-pages.json')
process.exit(0)
