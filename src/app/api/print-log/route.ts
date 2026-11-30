import { z } from 'zod'
import { db } from '@/lib/db'
import { handler, ok, authorize } from '@/lib/api'

/** POST /api/print-log · record every printed document (audit trail). */
const bodySchema = z.object({
  docType: z.string().min(2).max(40),
  refId: z.string().min(1).max(80),
  refLabel: z.string().max(160).optional(),
  station: z.string().max(4).optional(),
  copies: z.number().int().min(1).max(50).optional(),
})

export async function POST(req: Request) {
  return handler(async () => {
    const caller = authorize(req, 'awb.read')
    const body = bodySchema.parse(await req.json())
    const log = await db.printLog.create({
      data: {
        docType: body.docType.toUpperCase(),
        refId: body.refId,
        refLabel: body.refLabel ?? '',
        printedBy: caller.username ?? 'system',
        station: body.station ?? '',
        copies: body.copies ?? 1,
      },
    })
    await db.auditLog.create({
      data: {
        userId: caller.username ?? 'system',
        action: 'PRINT',
        entity: 'PrintLog',
        entityId: body.refId,
        detail: `${body.docType.toUpperCase()} · station ${body.station ?? caller.station ?? '-'}`,
      },
    })
    return ok({ log }, 201)
  })
}

/** GET /api/print-log · recent print audit (ops/management visibility). */
export async function GET(req: Request) {
  return handler(async () => {
    authorize(req, 'report.read')
    const logs = await db.printLog.findMany({ orderBy: { createdAt: 'desc' }, take: 100 })
    return ok({ logs })
  })
}
