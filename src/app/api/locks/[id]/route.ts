import { z } from 'zod'
import { handler, ok, fail } from '@/lib/api'
import { getCaller } from '@/lib/auth'
import { releaseLock } from '@/lib/cargo/locking'

const releaseSchema = z.object({ token: z.string().max(128).optional(), force: z.boolean().optional() }).partial()

/**
 * POST /api/locks/[id]/release · the holder says "I'm done".
 * Requires the lock token (or the same username).
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  return handler(async () => {
    const caller = getCaller(req)
    if (caller.role === 'GUEST') return fail('Authentication required', 401)
    const { id } = await params
    const body = releaseSchema.parse(await req.json().catch(() => ({})))
    const released = await releaseLock(id, body.token ?? null, {
      isAdmin: caller.role === 'ADMIN',
      username: caller.username,
    })
    return ok({ ok: true, released })
  })
}

/**
 * DELETE /api/locks/[id] · ADMIN force takeover.
 * CargoSpot parity: supervisors can break a stale/abandoned lock
 * (e.g. holder went off shift). The action is audit-logged.
 */
export async function DELETE(req: Request, { params }: { params: Promise<{ id: string }> }) {
  return handler(async () => {
    const caller = getCaller(req)
    if (caller.role !== 'ADMIN') return fail('Only ADMIN can force-release a lock', 403)
    const { id } = await params
    const released = await releaseLock(id, null, { isAdmin: true, username: caller.username })
    return ok({ ok: true, released })
  })
}
