import { z } from 'zod'
import { handler, ok, authorize } from '@/lib/api'
import { getCaller } from '@/lib/auth'
import { heartbeatLock } from '@/lib/cargo/locking'

const hbSchema = z.object({ token: z.string().min(8).max(128) })

/**
 * POST /api/locks/[id]/heartbeat · keep-alive from the lock holder's UI
 * (every 20s). Extends the TTL. 410 when the lock was lost/expired/
 * taken over so the UI can drop to read-only immediately.
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  return handler(async () => {
    await authorize(req, 'lock.read') // must at least be an authed role
    const { id } = await params
    const { token } = hbSchema.parse(await req.json())
    const { expiresAt } = await heartbeatLock(id, token)
    return ok({ ok: true, expiresAt })
  })
}
