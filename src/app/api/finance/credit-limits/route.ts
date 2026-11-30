import { z } from 'zod'
import { db } from '@/lib/db'
import { handler, ok, authorize, AppError } from '@/lib/api'

/**
 * CREDIT LIMITS (Finance) · exposure vs approved limit per account.
 *
 * GET   /api/finance/credit-limits  -> every active participant with
 *        creditLimit, open exposure (unpaid non-CASS + general invoices)
 *        and remaining headroom.
 * PATCH /api/finance/credit-limits  -> { participantId, creditLimit }
 *        updates the approved limit (billing.manage · finance desk).
 *
 * Exposure = OPEN + OVERDUE non-CASS invoices + OPEN general invoices of the
 * account. A participant over limit is flagged so the acceptance desk can
 * demand prepayment before uplift (classic GHA credit-control rule).
 */

export async function GET(req: Request) {
  return handler(async () => {
    await authorize(req, 'billing.read')

      const participants = await db.participant.findMany({
      where: { active: true },
      select: {
        id: true, code: true, name: true, type: true, cassAgent: true,
        creditLimit: true, currency: true, invoiceDueDays: true,
        nonCassInvoices: { select: { amount: true, status: true, currency: true } },
        generalInvoices: {
          select: {
            excludeTax: true, taxPct: true, status: true, currency: true,
            lines: { select: { amount: true, calcSign: true, taxPct: true } },
          },
          // totals are computed from lines on read (never stored · see
          // /api/general-invoices computeTotals) so exposure stays honest
        },
      },
      orderBy: { code: 'asc' },
    })

    const genInvoiceTotal = (inv: { excludeTax: boolean; taxPct: number }) => {
      const invFull = inv as unknown as { lines: Array<{ amount: number; calcSign: string; taxPct: number }> }
      const beforeTax = invFull.lines.reduce((s, l) => s + (l.calcSign === '-' ? -l.amount : l.amount), 0)
      const tax = inv.excludeTax ? 0 : invFull.lines.reduce((s, l) => s + l.amount * (l.taxPct > 0 ? l.taxPct : inv.taxPct) / 100, 0)
      return Math.round((beforeTax + tax) * 100) / 100
    }

    const sumOpen = (rows: Array<{ amount?: number; status: string }>) =>
      rows.filter((r) => r.status === 'OPEN' || r.status === 'OVERDUE').reduce((s, r) => s + (r.amount ?? 0), 0)

    const accounts = participants.map((p) => {
      const nonCassOpen = sumOpen(p.nonCassInvoices)
      const generalOpen = p.generalInvoices
        .filter((i) => i.status === 'OPEN')
        .reduce((s, i) => s + genInvoiceTotal(i as never), 0)
      const exposure = nonCassOpen + generalOpen
      const limit = p.creditLimit
      return {
        id: p.id,
        code: p.code,
        name: p.name,
        type: p.type,
        cassAgent: p.cassAgent,
        currency: p.currency,
        invoiceDueDays: p.invoiceDueDays,
        creditLimit: limit,
        nonCassOpen,
        generalOpen,
        exposure,
        remaining: limit - exposure,
        utilizationPct: limit > 0 ? Math.min(999, Math.round((exposure / limit) * 1000) / 10) : null,
        overLimit: limit > 0 && exposure > limit,
      }
    })

    const summary = {
      accounts: accounts.length,
      overLimit: accounts.filter((a) => a.overLimit).length,
      noLimit: accounts.filter((a) => a.creditLimit === 0).length,
      totalLimit: accounts.reduce((s, a) => s + a.creditLimit, 0),
      totalExposure: accounts.reduce((s, a) => s + a.exposure, 0),
    }
    return ok({ accounts, summary })
  })
}

const patchSchema = z.object({
  participantId: z.string().min(1),
  creditLimit: z.number().min(0, 'Credit limit cannot be negative'),
})

export async function PATCH(req: Request) {
  return handler(async () => {
    const caller = authorize(req, 'billing.manage')
    const { participantId, creditLimit } = patchSchema.parse(await req.json())

    const p = await db.participant.findUnique({ where: { id: participantId } })
    if (!p) throw new AppError('Participant account not found', 404)

    const updated = await db.participant.update({
      where: { id: participantId },
      data: { creditLimit },
    })
    await db.auditLog.create({
      data: {
        userId: caller.username ?? 'system',
        action: 'CREDIT_LIMIT_UPDATE',
        entity: 'Participant',
        entityId: p.code,
        detail: `credit limit ${p.creditLimit} -> ${creditLimit} ${p.currency}`,
      },
    })
    return ok({ participant: { id: updated.id, code: updated.code, creditLimit: updated.creditLimit } })
  })
}
