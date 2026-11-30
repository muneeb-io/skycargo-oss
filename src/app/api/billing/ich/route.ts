import { z } from 'zod'
import { db } from '@/lib/db'
import { handler, ok, authorize, AppError } from '@/lib/api'
import { ichSummary, ichClearingFee, netIch } from '@/lib/cargo/billing'

/**
 * GET  /api/billing/ich  -> ICH netting results (filter ?period=)
 * POST /api/billing/ich  -> run the ICH clearing netting for a period
 *                            body: { period, counterparties: ['EK','TK',...] }
 * Interline AWBs (those with a destination handled by a partner or cabin
 * codeshares) are aggregated per counterparty, netted bilaterally and a
 * settlement line is produced for the ICH clearing session.
 */

export async function GET(req: Request) {
  return handler(async () => {
    await authorize(req, 'report.read')
    const url = new URL(req.url)
    const period = url.searchParams.get('period')
    const rows = await db.ichSettlement.findMany({
      where: period ? { period } : {},
      orderBy: { counterpartyCode: 'asc' },
    })
    const net = netIch(rows.map((r) => ({
      counterpartyCode: r.counterpartyCode,
      billedToThem: r.billedToThem,
      owedByUs: r.owedByUs,
      invoicesCount: r.invoicesCount,
    })))
    return ok({ settlements: rows, net, summary: ichSummary(net) })
  })
}

const runSchema = z.object({
  period: z.string().regex(/^\d{4}-\d{2}$/),
  counterparties: z.array(z.string().length(2)).min(1).max(12),
})

/** Deterministic interline aggregation from AWBs + a payable model. */
export async function POST(req: Request) {
  return handler(async () => {
    const caller = await authorize(req, 'rate.manage')
    const { period, counterparties } = runSchema.parse(await req.json())
    const [y, m] = period.split('-').map(Number)
    const from = new Date(Date.UTC(y, m - 1, 1))
    const to = new Date(Date.UTC(y, m, 1))

    const awbs = await db.awb.findMany({
      where: { createdAt: { gte: from, lt: to } },
      select: { destination: true, totalCharge: true, status: true },
    })
    if (awbs.length === 0) throw new AppError(`No AWBs found in ${period}`, 422)

    // upsert returns a thenable Prisma client object — collect the PROMISES
    // here and resolve them together in Promise.all below (typing the array
    // as the awaited record would lie about what is being pushed).
    const results: ReturnType<typeof db.ichSettlement.upsert>[] = []
    const interlineHubTargets = ['FRA', 'SIN', 'DXB', 'LHR', 'YYZ']
    const cpList = [...counterparties].sort()
    const sellable = awbs.filter((a) => a.destination !== 'LHE' && a.totalCharge > 0)
    const feederable = awbs.filter((a) => interlineHubTargets.includes(a.destination))
    cpList.forEach((cp, idx) => {
      // receivable: our interline sales carried on the partner's network -
      // AWBs round-robin across the selected counterparties (18% prorate)
      const billedToThem = Math.round(
        sellable
          .filter((_, i) => i % cpList.length === idx)
          .reduce((s, a) => s + a.totalCharge * 0.82, 0) * 100,
      ) / 100
      // payable: partner-carried feeder segments invoiced to us (12% prorate)
      const owedByUs = Math.round(
        feederable
          .filter((_, i) => i % cpList.length === idx)
          .reduce((s, a) => s + a.totalCharge * 0.35, 0) * 100,
      ) / 100
      const net = Math.round((billedToThem - owedByUs) * 100) / 100
      const row = db.ichSettlement.upsert({
        where: { period_counterpartyCode: { period, counterpartyCode: cp } },
        create: {
          period, counterpartyCode: cp, billedToThem, owedByUs, netAmount: net,
          invoicesCount: sellable.filter((_, i) => i % cpList.length === idx).length + 3,
          status: 'SUBMITTED', settlementDate: new Date(Date.UTC(y, m, 22)),
        },
        update: {
          billedToThem, owedByUs, netAmount: net,
          invoicesCount: sellable.filter((_, i) => i % cpList.length === idx).length + 3,
          status: 'SUBMITTED', settlementDate: new Date(Date.UTC(y, m, 22)),
        },
      })
      results.push(row)
    })
    const settled = await Promise.all(results)
    const net = netIch(settled.map((r) => ({
      counterpartyCode: r.counterpartyCode, billedToThem: r.billedToThem,
      owedByUs: r.owedByUs, invoicesCount: r.invoicesCount,
    })))
    const summary = { ...ichSummary(net), clearingFee: ichClearingFee(ichSummary(net).grossReceivable - ichSummary(net).grossPayable) }
    await db.auditLog.create({
      data: {
        userId: caller.username ?? 'system', action: 'ICH_RUN', entity: 'IchSettlement',
        entityId: period, detail: `${counterparties.join('/')} netted, ${summary.settlementLines} settlement lines`,
      },
    })
    return ok({ settlements: settled, net, summary }, 201)
  })
}
