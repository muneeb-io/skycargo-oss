import { z } from 'zod'
import { db } from '@/lib/db'
import { handler, ok, authorize, AppError } from '@/lib/api'
import { nextSeq, createWithUniqueRef } from '@/lib/refs'

/**
 * CASH RECEIVING (Finance) · counter collections at the station.
 *
 * GET  /api/finance/cash-receipts            -> receipts (newest first) + day/period totals
 *      ?participantId=  filter by account
 * POST /api/finance/cash-receipts            -> record a receipt
 *      { participantId?, payerName?, awbNumber?, amount, currency, method, reference?, remarks? }
 *
 * The receipt number (CR-YYYY-NNNNN) is allocated through the atomic Counter
 * table (collision-free under the 1000-user concurrency target). Viewing
 * rides billing.read; recording a receipt needs billing.manage — the cashier
 * roles are airline staff / admin, agents can never mark money received.
 */

const createSchema = z.object({
  participantId: z.string().optional().nullable(),
  payerName: z.string().max(120).optional().nullable(),
  awbNumber: z.string().regex(/^\d{3}-?\d{8}$/, 'AWB number must be 3-digit prefix + 8-digit serial').optional().nullable(),
  amount: z.number().positive('Amount must be greater than zero'),
  currency: z.string().regex(/^[A-Z]{3}$/, 'ISO 3-letter currency').default('PKR'),
  method: z.enum(['CASH', 'CHEQUE', 'BANK', 'CARD', 'ONLINE']).default('CASH'),
  reference: z.string().max(60).optional().nullable(),
  remarks: z.string().max(300).optional().nullable(),
})

export async function GET(req: Request) {
  return handler(async () => {
    await authorize(req, 'billing.read')
    const url = new URL(req.url)
    const participantId = url.searchParams.get('participantId')
    const receipts = await db.cashReceipt.findMany({
      where: participantId ? { participantId } : {},
      include: { participant: { select: { code: true, name: true } } },
      orderBy: { receivedAt: 'desc' },
      take: 100,
    })

    // reconciliation helper: today's collection per payment method + period total
    const startOfDay = new Date()
    startOfDay.setHours(0, 0, 0, 0)
    const period = new Date().toISOString().slice(0, 7)
    const allForTotals = await db.cashReceipt.findMany({
      where: participantId ? { participantId } : {},
      select: { amount: true, currency: true, method: true, receivedAt: true },
    })
    const totals = {
      today: allForTotals.filter((r) => r.receivedAt >= startOfDay).reduce((s, r) => s + r.amount, 0),
      period: allForTotals.filter((r) => r.receivedAt.toISOString().startsWith(period)).reduce((s, r) => s + r.amount, 0),
      byMethod: ['CASH', 'CHEQUE', 'BANK', 'CARD', 'ONLINE'].map((m) => ({
        method: m,
        today: allForTotals.filter((r) => r.method === m && r.receivedAt >= startOfDay).reduce((s, r) => s + r.amount, 0),
        count: allForTotals.filter((r) => r.method === m).length,
      })),
      count: receipts.length,
    }
    return ok({ receipts, totals })
  })
}

export async function POST(req: Request) {
  return handler(async () => {
    const caller = authorize(req, 'billing.manage')
    const body = createSchema.parse(await req.json())

    if (!body.participantId && !body.payerName) {
      throw new AppError('A receipt must name a participant account or a walk-in payer', 422)
    }
    if (body.participantId) {
      const p = await db.participant.findUnique({ where: { id: body.participantId } })
      if (!p) throw new AppError('Participant account not found', 404)
    }
    if (body.awbNumber) {
      const awb = await db.awb.findUnique({ where: { number: body.awbNumber } })
      if (!awb) throw new AppError(`AWB ${body.awbNumber} not found`, 404)
    }

    const receipt = await createWithUniqueRef(
      () => nextSeq(db, 'cash_receipt'),
      (seq) => `CR-${new Date().getFullYear()}-${String(seq).padStart(5, '0')}`,
      (receiptNo) =>
        db.cashReceipt.create({
          data: {
            receiptNo,
            participantId: body.participantId ?? null,
            payerName: body.payerName ?? null,
            awbNumber: body.awbNumber ?? null,
            amount: body.amount,
            currency: body.currency,
            method: body.method,
            reference: body.reference ?? null,
            remarks: body.remarks ?? null,
            station: caller.station ?? 'LHE',
            receivedBy: caller.username ?? 'system',
          },
          include: { participant: { select: { code: true, name: true } } },
        }),
    )

    await db.auditLog.create({
      data: {
        userId: caller.username ?? 'system',
        action: 'CASH_RECEIPT',
        entity: 'CashReceipt',
        entityId: receipt.receiptNo,
        detail: `${body.method} ${body.currency} ${body.amount}${body.awbNumber ? ` vs AWB ${body.awbNumber}` : ''}`,
      },
    })

    return ok({ receipt }, 201)
  })
}
