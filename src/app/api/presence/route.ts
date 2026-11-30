// ============================================================
// PAGE PRESENCE · "who is working on this page right now"
//
// The 1000-user requirement: when two users work the same page BOTH must
// see (a) who else is on the page, (b) who is actively EDITING which
// record (EditLock board), (c) what changed recently (audit feed).
//
//   heartbeat : every open tab POSTs {pageKey, recordRef?} every 15s
//   snapshot  : GET ?pageKey= prunes rows older than 60s and returns
//               users + live locks + the last 12 audit events for the
//               entity types that live on this page
//
// Guests get 401 (presence lists staff identities — business metadata).
// pageKey/recordRef are validated (regex + length) and the table is
// pruned on read so it can never grow unbounded under load.
// ============================================================
import { db } from '@/lib/db'
import { handler, ok, authorize, AppError } from '@/lib/api'
import { getCaller } from '@/lib/auth'
import { PAGE_KEY_RE } from '@/lib/cargo/prefs'

/** Presence TTL — a tab that stops heartbeating disappears after 60s. */
export const PRESENCE_TTL_MS = 60_000

// L4-2 (load fix): under 1000 VUs every heartbeat became a WRITE and
// SQLite's single writer saturated (p50 5.7s). A fresh heartbeat that
// changes nothing is now a READ — the row still lives until TTL. This
// cuts presence writes by ~5x without weakening the awareness window.
const HEARTBEAT_REFRESH_MS = 25_000

/** Which audit entity types surface on which page (the update feed). */
export const PAGE_ENTITIES: Record<string, string[]> = {
  dashboard: [],
  tracking: ['Awb', 'ShipmentEvent'],
  bookings: ['Booking', 'Allotment', 'Flight'],
  awb: ['Awb', 'Cca', 'HouseAwb', 'ShipmentEvent'],
  acceptance: ['Awb', 'ShipmentEvent'],
  stock: ['AwbStock'],
  flights: ['Flight', 'Schedule', 'Manifest', 'Notoc', 'AircraftProfile'],
  aircraft: ['AircraftProfile', 'AircraftType'],
  ops: ['DeliveryOrder', 'Discrepancy', 'Awb', 'GeneralInvoice'],
  ulds: ['Uld'],
  'uld-assignment': ['UldAssignment', 'Uld', 'Flight'],
  rates: ['Rate', 'ContractRate'],
  billing: ['CassFile', 'NonCassInvoice', 'IchSettlement', 'GeneralInvoice'],
  compliance: ['PlaciSubmission', 'Embargo'],
  messaging: ['MessageLog', 'Setting', 'EdiAddress', 'RoutingRule'],
  reports: [],
  admin: ['User', 'Participant', 'Setting', 'DutyCode', 'UserDuty', 'PrintLog'],
  // the two account pages · USER.* and PASSWORD.* audit events surface in
  // the "recent updates" strip so two admins editing accounts see each
  // other's changes live (1000-user awareness requirement)
  'user-accounts': ['User', 'UserDuty', 'UserStation'],
  'agent-users': ['User', 'UserDuty', 'Participant'],
}

/** Which EditLock entity types are relevant per page (the "editing" badges). */
export const PAGE_LOCK_TYPES: Record<string, string[]> = {
  bookings: ['BOOKING'],
  awb: ['AWB'],
  acceptance: ['AWB'],
  ops: ['AWB'],
  'uld-assignment': ['AWB', 'FLIGHT'],
  flights: ['FLIGHT'],
}

function pruneCutoff(now = Date.now()): Date {
  return new Date(now - PRESENCE_TTL_MS)
}

// L4-2 (load fix): the old code ran deleteMany on EVERY snapshot read —
// a write per read, colliding with the single SQLite writer. Prune is
// now gated to at most once per 5s process-wide; stale rows are still
// excluded from every read via the updatedAt filter.
let lastPruneAt = 0
async function pruneIfDue(): Promise<void> {
  const now = Date.now()
  if (now - lastPruneAt < 5_000) return
  lastPruneAt = now
  await db.pagePresence.deleteMany({ where: { updatedAt: { lte: pruneCutoff(now) } } })
}

/** POST /api/presence · heartbeat {pageKey, recordRef?}. */
export async function POST(req: Request) {
  return handler(async () => {
    const caller = authorize(req, 'shipment.track')
    let body: { pageKey?: unknown; recordRef?: unknown }
    try {
      body = (await req.json()) as typeof body
    } catch {
      throw new AppError('Body must be JSON', 422)
    }
    const pageKey = typeof body.pageKey === 'string' ? body.pageKey : ''
    if (!PAGE_KEY_RE.test(pageKey)) throw new AppError('pageKey must be a module id', 422)
    const recordRef = typeof body.recordRef === 'string' && body.recordRef.length <= 64 && !/[<>]/.test(body.recordRef) ? body.recordRef : null

    const username = caller.username?.trim().slice(0, 64) || `demo:${caller.role}`

    // L4-2 fast path: fresh row with identical recordRef → pure read, no write
    const existing = await db.pagePresence.findUnique({ where: { username_pageKey: { username, pageKey } } })
    if (existing && Date.now() - new Date(existing.updatedAt).getTime() < HEARTBEAT_REFRESH_MS && (existing.recordRef ?? null) === recordRef) {
      return ok({ ok: true, updatedAt: existing.updatedAt, cached: true })
    }

    let name = username
    try {
      // piggyback: this is the system's periodic authenticated call, so the
      // same write refreshes User.lastUseAt — the "Last Use" column of the
      // user-account form. Runs only on the SLOW path (fresh heartbeats
      // return earlier, cached); a demo-header user that does not exist
      // throws P2025 and is swallowed below.
      const u = await db.user.update({
        where: { username: caller.username ?? '' },
        data: { lastUseAt: new Date() },
        select: { name: true },
      })
      if (u?.name) name = u.name
    } catch {
      // demo-header users may not exist in DB — keep username as display name
    }

    const row = await db.pagePresence.upsert({
      where: { username_pageKey: { username, pageKey } },
      create: { pageKey, username, name, role: caller.role, station: caller.station ?? '-', recordRef },
      update: { name, role: caller.role, station: caller.station ?? '-', recordRef, updatedAt: new Date() },
    })
    return ok({ ok: true, updatedAt: row.updatedAt })
  })
}

/** GET /api/presence?pageKey=... · who is here + live locks + recent changes. */
export async function GET(req: Request) {
  return handler(async () => {
    authorize(req, 'shipment.track')
    const pageKey = new URL(req.url).searchParams.get('page') ?? ''
    if (!PAGE_KEY_RE.test(pageKey)) throw new AppError('page must be a module id', 422)

    await pruneIfDue()
    const [users, recent, locks] = await Promise.all([
      db.pagePresence.findMany({
        where: { pageKey, updatedAt: { gt: pruneCutoff() } },
        orderBy: { updatedAt: 'desc' },
        take: 100,
      }),
      db.auditLog.findMany({
        where: { entity: { in: PAGE_ENTITIES[pageKey] ?? [] } },
        orderBy: { createdAt: 'desc' },
        take: 12,
      }),
      PAGE_LOCK_TYPES[pageKey]?.length
        ? db.editLock.findMany({ where: { entityType: { in: PAGE_LOCK_TYPES[pageKey] }, expiresAt: { gt: new Date() } }, take: 50 })
        : Promise.resolve([]),
    ])
    return ok({
      pageKey,
      users: users.map((u) => ({ username: u.username, name: u.name, role: u.role, station: u.station, recordRef: u.recordRef, updatedAt: u.updatedAt })),
      locks: locks.map((l) => ({ entityType: l.entityType, entityId: l.entityId, lockedBy: l.lockedBy, lockedByName: l.lockedByName, station: l.station, expiresAt: l.expiresAt })),
      recent: recent.map((a) => ({ at: a.createdAt, user: a.userId, action: a.action, entity: a.entity, entityId: a.entityId, detail: a.detail })),
      ttlMs: PRESENCE_TTL_MS,
    })
  })
}
