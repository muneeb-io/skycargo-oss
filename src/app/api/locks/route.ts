import { z } from 'zod'
import { handler, ok, authorize, authorizeRead } from '@/lib/api'
import { acquireLock, activeLocks } from '@/lib/cargo/locking'

/**
 * GET /api/locks · live "who is editing what" board.
 * Shows holder, display name, station, remaining TTL.
 */
export async function GET(req: Request) {
  return handler(async () => {
    await authorizeRead(req, 'lock.read')
    const locks = await activeLocks()
    return ok({
      locks: locks.map((l) => ({
        id: l.id,
        entityType: l.entityType,
        entityId: l.entityId,
        lockedBy: l.lockedBy,
        lockedByName: l.lockedByName,
        station: l.station,
        acquiredAt: l.acquiredAt,
        expiresAt: l.expiresAt,
        secondsLeft: Math.max(0, Math.round((new Date(l.expiresAt).getTime() - Date.now()) / 1000)),
        token: undefined, // never broadcast tokens
      })),
    })
  })
}

const acquireSchema = z.object({
  entityType: z.enum(['AWB', 'FLIGHT', 'BOOKING']),
  entityId: z.string().trim().min(1).max(64),
})

/**
 * POST /api/locks · acquire an edit lock.
 * 200 { lock: { id, token, ... } } on success;
 * 423 { holder } when another user holds the record.
 * The token is a secret: only the holder can heartbeat/release.
 */
export async function POST(req: Request) {
  return handler(async () => {
    const caller = await authorize(req, 'lock.acquire')
    const body = acquireSchema.parse(await req.json())
    const lock = await acquireLock(body, {
      username: caller.username ?? '',
      name: caller.username,
      station: caller.station,
    })
    return ok({
      lock: {
        id: lock.id,
        entityType: lock.entityType,
        entityId: lock.entityId,
        lockedBy: lock.lockedBy,
        lockedByName: lock.lockedByName,
        station: lock.station,
        acquiredAt: lock.acquiredAt,
        expiresAt: lock.expiresAt,
        token: lock.token,
        reacquired: lock.reacquired,
      },
    })
  })
}
