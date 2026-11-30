import { z } from 'zod'
import { db } from '@/lib/db'
import { handler, ok, authorize, AppError } from '@/lib/api'

/**
 * PATCH /api/placi/[id] · authority-side workflow actions on a submission:
 *   action: RELEASE | CLEAR | HOLD
 * Mirrors the authority decision arriving via CUSRES / pre-load API callback.
 */

const patchSchema = z.object({
  action: z.enum(['RELEASE', 'CLEAR', 'HOLD']),
  remark: z.string().optional(),
})

export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params
  return handler(async () => {
    const caller = await authorize(req, 'awb.read')
    const { action, remark } = patchSchema.parse(await req.json())
    const sub = await db.placiSubmission.findUnique({ where: { id } })
    if (!sub) throw new AppError('Submission not found', 404)

    const now = new Date()
    const statusByAction: Record<string, string> = {
      RELEASE: 'RELEASED', CLEAR: 'CLEARED', HOLD: 'HOLD',
    }
    const response = JSON.parse(sub.response ?? '{}') as Record<string, unknown>
    response.lastAction = action
    response.lastActionAt = now.toISOString()
    if (remark) response.lastActionRemark = remark

    const updated = await db.placiSubmission.update({
      where: { id },
      data: {
        status: statusByAction[action],
        response: JSON.stringify(response),
        decidedAt: now,
      },
    })
    await db.auditLog.create({
      data: {
        userId: caller.username ?? 'system', action: `PLACI_${action}`, entity: 'PlaciSubmission',
        entityId: id, detail: `${sub.program} ${sub.awbNumber} -> ${statusByAction[action]}`,
      },
    })
    return ok({ submission: updated })
  })
}
