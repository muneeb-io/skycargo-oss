import { z } from 'zod'
import { db } from '@/lib/db'
import { handler, ok, authorize, AppError } from '@/lib/api'

const patchSchema = z.object({
  action: z.enum(['ALLOCATE', 'RELEASE', 'MARK_LOST']),
  assignee: z.string().trim().max(24).optional(),
})

/**
 * PATCH /api/awb-stock/[id] · stock allocation lifecycle.
 *   ALLOCATE  {assignee}  hand the block to an agent (AG-xxxx) or station (IATA)
 *   RELEASE              return it to the central pool
 *   MARK_LOST            block reported lost at audit (never issuable again)
 * Every action is audit-logged (who/what/when).
 */
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  return handler(async () => {
    const caller = await authorize(req, 'stock.manage')
    const { id } = await params
    const body = patchSchema.parse(await req.json())

    const stock = await db.awbStock.findUnique({ where: { id } })
    if (!stock) throw new AppError('Stock range not found', 404)

    let data: { assignedTo: string | null; status?: string }
    let detail: string
    switch (body.action) {
      case 'ALLOCATE': {
        if (!body.assignee) throw new AppError('assignee is required for ALLOCATE (participant code or station IATA)', 422)
        if (stock.status === 'LOST') throw new AppError('Lost stock cannot be allocated', 409)
        if (stock.status === 'EXHAUSTED') throw new AppError('Exhausted stock cannot be allocated', 409)
        data = { assignedTo: body.assignee, status: stock.status === 'EXHAUSTED' ? stock.status : 'IN_STOCK' }
        detail = `allocated to ${body.assignee}`
        break
      }
      case 'RELEASE': {
        data = { assignedTo: null, status: stock.status === 'LOST' ? 'LOST' : stock.status }
        detail = 'released back to central stock pool'
        break
      }
      case 'MARK_LOST': {
        data = { assignedTo: stock.assignedTo, status: 'LOST' }
        detail = 'marked LOST · removed from issuance'
        break
      }
    }

    const updated = await db.awbStock.update({ where: { id }, data })
    await db.auditLog.create({
      data: {
        userId: caller.username ?? 'system', action: `STOCK_${body.action}`, entity: 'AwbStock', entityId: id,
        detail: `${stock.prefix} ${stock.rangeStart}–${stock.rangeEnd}: ${detail}`,
      },
    })
    return ok({ stock: updated })
  })
}
