import { z } from 'zod'
import { db } from '@/lib/db'
import { handler, ok, authorize, AppError } from '@/lib/api'
import { dueDateFor, invoiceNumber } from '@/lib/cargo/billing'

/**
 * GET  /api/billing/noncass  -> direct-billing invoices (filter ?period=)
 * POST /api/billing/noncass  -> issue invoices for a participant's non-CASS AWBs
 *                                body: { period, participantId? }
 */

export async function GET(req: Request) {
  return handler(async () => {
    await authorize(req, 'report.read')
    const url = new URL(req.url)
    const period = url.searchParams.get('period')
    const invoices = await db.nonCassInvoice.findMany({
      where: period ? { period } : {},
      include: { participant: { select: { code: true, name: true, cassAgent: true } } },
      orderBy: { createdAt: 'desc' },
      take: 100,
    })
    const totals = {
      open: invoices.filter((i) => i.status === 'OPEN').reduce((s, i) => s + i.amount, 0),
      overdue: invoices.filter((i) => i.status === 'OVERDUE').reduce((s, i) => s + i.amount, 0),
      paid: invoices.filter((i) => i.status === 'PAID').reduce((s, i) => s + i.amount, 0),
      count: invoices.length,
    }
    return ok({ invoices, totals })
  })
}

const issueSchema = z.object({
  period: z.string().regex(/^\d{4}-\d{2}$/),
  participantId: z.string().optional(),
})

export async function POST(req: Request) {
  return handler(async () => {
    const caller = await authorize(req, 'rate.manage')
    const { period, participantId } = issueSchema.parse(await req.json())
    const [y, m] = period.split('-').map(Number)
    const from = new Date(Date.UTC(y, m - 1, 1))
    const to = new Date(Date.UTC(y, m, 1))

    const agents = await db.participant.findMany({
      where: {
        cassAgent: false,
        active: true,
        ...(participantId ? { id: participantId } : {}),
      },
      include: {
        awbs: { where: { createdAt: { gte: from, lt: to }, cassSettled: false } },
      },
    })
    const candidates = agents.filter((a) => a.awbs.length > 0)
    if (candidates.length === 0) {
      throw new AppError(`No non-CASS AWBs found in ${period} for the selected account`, 422)
    }

    const existing = await db.nonCassInvoice.count()
    const issued: Awaited<ReturnType<typeof db.nonCassInvoice.create>>[] = []
    let seq = existing + 1
    for (const p of candidates) {
      const amount = Math.round(p.awbs.reduce((s, a) => s + a.totalCharge, 0) * 100) / 100
      const invoice = await db.nonCassInvoice.create({
        data: {
          invoiceNo: invoiceNumber(period, seq),
          participantId: p.id,
          period,
          awbCount: p.awbs.length,
          amount,
          currency: 'USD',
          status: 'OPEN',
          dueDate: dueDateFor(period, 30),
        },
      })
      issued.push(invoice)
      seq += 1
      await db.auditLog.create({
        data: {
          userId: caller.username ?? 'system', action: 'INVOICE_ISSUE', entity: 'NonCassInvoice',
          entityId: invoice.invoiceNo, detail: `${p.code}: ${p.awbs.length} AWBs, ${amount} USD`,
        },
      })
    }
    return ok({ issued, count: issued.length }, 201)
  })
}
