import { z } from 'zod'
import { handler, ok, fail } from '@/lib/api'
import { getCaller } from '@/lib/auth'
import { releaseLock } from '@/lib/cargo/locking'

const releaseSchema = z.object({ token: z.string().max(128).optional(), force: z.boolean().optional() }).partial()

/**
 * POST /api/locks/[id]/release · the holder says "I'm done".
 * Requires the lock token (possession proves ownership). This is the
 * endpoint the UI heartbeat hook and the load harness call; it also
 * accepts sendBeacon payloads when a tab is closed mid-edit.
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
