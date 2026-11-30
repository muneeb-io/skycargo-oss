// ============================================================
// RECORD EDIT LOCKS · CargoSpot-style single-editor control
//
// FUNDAMENTAL: optimistic concurrency is not enough for cargo ops.
// Two ramp agents editing the same AWB produce silent overwrites
// (lost updates). A first-writer-wins LOCK with heartbeat + TTL
// makes contention visible and cooperative:
//
//   acquire  -> POST /api/locks            (200 token | 423 holder)
//   keep     -> heartbeat every 20s        (token proves ownership)
//   leave    -> release on unmount/close   (or TTL cleans up)
//   enforce  -> mutation routes call assertNotLockedByOther()
//
// TTL (90s) = 3 missed heartbeats: a crashed browser cannot
// deadlock the record forever. Same-user re-acquire refreshes the
// lock AND rotates the token so only one live tab holds it.
// ============================================================
import { randomBytes } from 'node:crypto'
import { db } from '@/lib/db'
import { AppError } from '@/lib/api'

export const LOCK_TTL_MS = 90_000
export const HEARTBEAT_INTERVAL_MS = 20_000

/** SECURITY (R2-P22): one user cannot squat more than this many locks
 * (prevents a rogue session from freezing the whole warehouse). */
export const MAX_LOCKS_PER_USER = 25

export type LockEntityType = 'AWB' | 'FLIGHT' | 'BOOKING'
export const LOCK_ENTITY_TYPES: LockEntityType[] = ['AWB', 'FLIGHT', 'BOOKING']

export interface LockHolderInfo {
  lockedBy: string
  lockedByName: string
  station: string
  expiresAt: Date
  acquiredAt?: Date
}

export interface LockIdentityInput {
  entityType: string
  entityId: string
}

export function lockKeyFor(entityType: string, entityId: string): string {
  const t = String(entityType ?? '').toUpperCase()
  return `${t}|${String(entityId ?? '').trim()}`
}

export function computeExpiry(now = Date.now()): Date {
  return new Date(now + LOCK_TTL_MS)
}

export function isExpired(lock: { expiresAt: Date | string }, now = Date.now()): boolean {
  return new Date(lock.expiresAt).getTime() <= now
}

export function describeHold(lock: { lockedBy: string; lockedByName?: string | null; station?: string | null; acquiredAt?: Date | string | null }): string {
  const who = lock.lockedByName && lock.lockedByName !== lock.lockedBy ? `${lock.lockedByName} (${lock.lockedBy})` : lock.lockedBy
  const station = lock.station ? ` · station ${lock.station}` : ''
  return `${who}${station} is currently editing this record`
}

export class LockConflictError extends Error {
  status = 423
  holder: LockHolderInfo
  constructor(entityType: string, entityId: string, holder: LockHolderInfo) {
    super(`Record is locked · ${describeHold(holder)}. Wait for them to finish or ask an admin to take over (${entityType} ${entityId}).`)
    this.name = 'LockConflictError'
    this.holder = holder
  }
}

function asHolder(lock: { lockedBy: string; lockedByName: string; station: string; expiresAt: Date; acquiredAt: Date }): LockHolderInfo {
  return { lockedBy: lock.lockedBy, lockedByName: lock.lockedByName, station: lock.station, expiresAt: lock.expiresAt, acquiredAt: lock.acquiredAt }
}

function normalizeEntityType(t: string): LockEntityType {
  const up = String(t ?? '').toUpperCase()
  if (!LOCK_ENTITY_TYPES.includes(up as LockEntityType)) {
    throw new AppError(`entityType must be one of ${LOCK_ENTITY_TYPES.join(', ')}`, 422)
  }
  return up as LockEntityType
}

function normalizeEntityId(id: string): string {
  const trimmed = String(id ?? '').trim()
  if (!trimmed || trimmed.length > 64) {
    throw new AppError('entityId is required (max 64 chars)', 422)
  }
  return trimmed
}

/** Drop every expired lock (cheap; called by acquire/list/assert). */
export async function cleanupExpiredLocks(): Promise<number> {
  const gone = await db.editLock.deleteMany({ where: { expiresAt: { lte: new Date() } } })
  return gone.count
}

/**
 * Acquire (or refresh) the lock for one entity.
 * - free / expired  -> create, return token
 * - held by ME      -> refresh TTL, ROTATE token (single live tab wins)
 * - held by OTHER   -> 423 LockConflictError with holder details
 */
export async function acquireLock(input: LockIdentityInput, user: { username: string; name?: string | null; station?: string | null }) {
  const entityType = normalizeEntityType(input.entityType)
  const entityId = normalizeEntityId(input.entityId)
  const username = user.username
  if (!username) throw new AppError('A username is required to acquire an edit lock', 401)

  await cleanupExpiredLocks()

  // R2-P22: squatter guard · count this user's live locks first
  if (username) {
    const held = await db.editLock.count({ where: { lockedBy: username } })
    const alreadyOwns = await db.editLock.findUnique({ where: { entityType_entityId: { entityType, entityId } } })
    if (held >= MAX_LOCKS_PER_USER && (!alreadyOwns || alreadyOwns.lockedBy !== username)) {
      throw new AppError(`Edit-lock quota exceeded (${MAX_LOCKS_PER_USER} concurrent locks per user) · release something first`, 429)
    }
  }

  const existing = await db.editLock.findUnique({ where: { entityType_entityId: { entityType, entityId } } })
  const token = randomBytes(24).toString('hex')

  if (existing && !isExpired(existing)) {
    if (existing.lockedBy === username) {
      // same user, possibly a second tab · refresh + rotate token
      const refreshed = await db.editLock.update({
        where: { id: existing.id },
        data: { token, heartbeatAt: new Date(), expiresAt: computeExpiry(), station: user.station ?? existing.station },
      })
      return { ...refreshed, reacquired: true }
    }
    throw new LockConflictError(entityType, entityId, asHolder(existing))
  }

  if (existing) {
    // expired remnant · replace atomically
    const created = await db.editLock
      .update({
        where: { id: existing.id },
        data: { lockedBy: username, lockedByName: user.name ?? username, station: user.station ?? '-', token, acquiredAt: new Date(), heartbeatAt: new Date(), expiresAt: computeExpiry() },
      })
      .catch(async (e) => {
        // another user won the replace race
        if (String((e as { code?: string }).code) === 'P2002') {
          const winner = await db.editLock.findUnique({ where: { entityType_entityId: { entityType, entityId } } })
          if (winner && winner.lockedBy === username) return winner
          if (winner && !isExpired(winner)) throw new LockConflictError(entityType, entityId, asHolder(winner))
          // winner already expired/released · retry once (load-fix L-3: a
          // torn race must surface as a clean retry, never a raw 409)
          return db.editLock.update({
            where: { id: existing.id },
            data: { lockedBy: username, lockedByName: user.name ?? username, station: user.station ?? '-', token: randomBytes(24).toString('hex'), acquiredAt: new Date(), heartbeatAt: new Date(), expiresAt: computeExpiry() },
          })
        }
        throw e
      })
    return { ...created, reacquired: false }
  }

  const created = await db.editLock
    .create({
      data: {
        entityType, entityId, lockedBy: username, lockedByName: user.name ?? username,
        station: user.station ?? '-', token, expiresAt: computeExpiry(),
      },
    })
    .catch(async (e) => {
      if (String((e as { code?: string }).code) === 'P2002') {
        const winner = await db.editLock.findUnique({ where: { entityType_entityId: { entityType, entityId } } })
        if (winner && winner.lockedBy === username) return winner
        if (winner && !isExpired(winner)) throw new LockConflictError(entityType, entityId, asHolder(winner))
        // torn race vs an expiring lock · clean retry instead of raw 409 (L-3)
        return db.editLock.update({
          where: { entityType_entityId: { entityType, entityId } },
          data: { lockedBy: username, lockedByName: user.name ?? username, station: user.station ?? '-', token: randomBytes(24).toString('hex'), acquiredAt: new Date(), heartbeatAt: new Date(), expiresAt: computeExpiry() },
        })
      }
      throw e
    })
  return { ...created, reacquired: false }
}

/**
 * Heartbeat: prove the session is alive, extend the TTL.
 * Wrong token / released / expired -> 410 so the UI drops to read-only.
 */
export async function heartbeatLock(id: string, token: string): Promise<{ expiresAt: Date }> {
  const res = await db.editLock.updateMany({
    where: { id, token },
    data: { heartbeatAt: new Date(), expiresAt: computeExpiry() },
  })
  if (res.count !== 1) throw new AppError('Your edit lock is no longer active (expired, released or taken over) · reload the record', 410)
  const lock = await db.editLock.findUniqueOrThrow({ where: { id } })
  return { expiresAt: lock.expiresAt }
}

/**
 * Release: the SECRET TOKEN proves ownership (an old tab with a rotated-out
 * token cannot release · by design). ADMIN bypasses via forceRelease.
 * Returns true when a lock was actually removed.
 */
export async function releaseLock(id: string, token: string | null, opts: { isAdmin: boolean; username: string | null }): Promise<boolean> {
  const lock = await db.editLock.findUnique({ where: { id } })
  if (!lock) throw new AppError('Lock not found (already released?)', 404)
  const isHolder = token !== null && token === lock.token
  if (!isHolder && !opts.isAdmin) {
    throw new AppError('Only the lock holder (valid token) or an admin can release this lock', 403)
  }
  await db.editLock.delete({ where: { id } })
  return true
}

/** Route-side guard: refuse mutations on records locked by someone else. */
export async function assertNotLockedByOther(entityType: string, entityId: string, caller: { username: string | null }): Promise<void> {
  const lock = await db.editLock.findUnique({ where: { entityType_entityId: { entityType: normalizeEntityType(entityType), entityId: normalizeEntityId(entityId) } } })
  if (!lock) return
  if (isExpired(lock)) {
    await db.editLock.deleteMany({ where: { id: lock.id } })
    return
  }
  if (caller.username && lock.lockedBy === caller.username) return // holder may mutate
  throw new LockConflictError(entityType, entityId, asHolder(lock))
}

/** All live locks (who-is-editing-what board). */
export async function activeLocks() {
  await cleanupExpiredLocks()
  return db.editLock.findMany({ orderBy: { acquiredAt: 'desc' }, take: 200 })
}
