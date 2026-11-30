import { z } from 'zod'
import { db } from '@/lib/db'
import { handler, ok, authorize, AppError } from '@/lib/api'
import { validateStockRange, serialsLeft, rangeSize, utilizationPct, isLowStock, nextAwbPreview, LOW_STOCK_THRESHOLD } from '@/lib/cargo/stock'

/**
 * GET /api/awb-stock · all stock ranges with computed utilization,
 * low-stock alerts and a fleet-wide summary for the dashboard cards.
 */
export async function GET(req: Request) {
  return handler(async () => {
    await authorize(req, 'stock.read')
    const stocks = await db.awbStock.findMany({
      orderBy: [{ status: 'asc' }, { createdAt: 'asc' }],
      take: 500,
    })
    const enriched = stocks.map((s) => ({
      ...s,
      serialsLeft: serialsLeft(s),
      rangeSizeDocs: rangeSize(s),
      utilizationPct: utilizationPct(s),
      lowStock: isLowStock(s),
      nextAwb: s.status === 'EXHAUSTED' || s.status === 'LOST' ? null : nextAwbPreview(s).number,
    }))
    const totalRemaining = enriched
      .filter((s) => s.status === 'IN_STOCK' || s.status === 'IN_USE')
      .reduce((acc, s) => acc + s.serialsLeft, 0)
    const summary = {
      totalRanges: enriched.length,
      totalRemaining,
      lowRanges: enriched.filter((s) => s.lowStock).length,
      exhaustedRanges: enriched.filter((s) => s.status === 'EXHAUSTED').length,
      lostRanges: enriched.filter((s) => s.status === 'LOST').length,
      threshold: LOW_STOCK_THRESHOLD,
    }
    return ok({ stocks: enriched, summary })
  })
}

const createSchema = z.object({
  prefix: z.string().trim(),
  rangeStart: z.string().trim(),
  rangeEnd: z.string().trim(),
  assignee: z.string().trim().max(24).optional().nullable(),
})

/**
 * POST /api/awb-stock · receive a new stock block from IATA print.
 * Overlap with an existing range is rejected (409): the same serial
 * must never be issuable twice.
 */
export async function POST(req: Request) {
  return handler(async () => {
    const caller = await authorize(req, 'stock.manage')
    const body = createSchema.parse(await req.json())

    const v = validateStockRange(body)
    if (!v.valid) throw new AppError(v.error ?? 'Invalid stock range', 422)

    const overlap = await db.awbStock.findFirst({
      where: {
        prefix: body.prefix,
        AND: [{ rangeStart: { lte: body.rangeEnd } }, { rangeEnd: { gte: body.rangeStart } }],
      },
    })
    if (overlap) {
      throw new AppError(`Range overlaps existing block ${overlap.rangeStart}–${overlap.rangeEnd} (status ${overlap.status})`, 409)
    }

    const stock = await db.awbStock.create({
      data: {
        prefix: body.prefix,
        rangeStart: body.rangeStart,
        rangeEnd: body.rangeEnd,
        nextSerial: body.rangeStart,
        assignedTo: body.assignee ?? null,
        status: 'IN_STOCK',
      },
    })
    await db.auditLog.create({
      data: {
        userId: caller.username ?? 'system', action: 'STOCK_CREATE', entity: 'AwbStock', entityId: stock.id,
        detail: `${body.prefix} ${body.rangeStart}–${body.rangeEnd} (${v.span} docs)${body.assignee ? ` pre-assigned to ${body.assignee}` : ''}`,
      },
    })
    return ok({ stock }, 201)
  })
}
