import { z } from 'zod'
import { db } from '@/lib/db'
import { handler, ok, authorizeRead, authorize, AppError } from '@/lib/api'
import { padSeq } from '@/lib/cargo/constants'
import { nextSeq, createWithUniqueRef } from '@/lib/refs'

// ============================================================
// GENERAL INVOICE · legacy "Gen.Invoice" free-form station billing
// GET  /api/general-invoices            -> list with computed totals
// POST /api/general-invoices            -> create invoice with product lines
// PATCH /api/general-invoices/[id]      -> status transitions only (PAID /
//                                          CANCELLED) — accounting documents
//                                          are never deleted, never edited
//                                          after posting.
// ============================================================

export interface InvoiceTotals {
  beforeTax: number
  tax: number
  total: number
}

/** Totals are computed from lines on every read — stored amounts can never
 * drift from the header summary (lines are the single source of truth). */
export function computeTotals(invoice: { excludeTax: boolean; taxPct: number; lines: Array<{ amount: number; calcSign: string; taxPct: number }> }): InvoiceTotals {
  let beforeTax = 0
  let tax = 0
  for (const l of invoice.lines) {
    const net = l.calcSign === '-' ? -l.amount : l.amount
    const effTax = invoice.excludeTax ? 0 : l.taxPct > 0 ? l.taxPct : invoice.taxPct
    beforeTax += net
    tax += Math.round(((net * effTax) / 100) * 100) / 100
  }
  return { beforeTax: Math.round(beforeTax * 100) / 100, tax: Math.round(tax * 100) / 100, total: Math.round((beforeTax + tax) * 100) / 100 }
}

const lineSchema = z.object({
  product: z
    .string()
    .trim()
    .min(2, 'Product code required (WHC)')
    .max(8)
    .transform((s) => s.toUpperCase()),
  description: z.string().trim().min(2, 'Description required').max(120),
  shc: z.preprocess((v) => (typeof v === 'string' && !v.trim() ? null : typeof v === 'string' ? v.trim().toUpperCase() : v), z.string().max(6).nullable().optional()),
  quantity: z.number().positive('Quantity must be positive').max(1000000),
  unitPrice: z.number().nonnegative().max(100000000),
  calcSign: z.enum(['+', '-']).default('+'),
  taxPct: z.number().min(0).max(100).optional().default(0),
  seq: z.number().int().min(0).optional(),
})

const invoiceSchema = z.object({
  station: z
    .string()
    .trim()
    .transform((s) => s.toUpperCase())
    .pipe(z.string().regex(/^[A-Z]{3}$/, 'Station must be a 3-letter IATA code (LHE)')),
  currency: z
    .string()
    .trim()
    .transform((s) => s.toUpperCase())
    .pipe(z.string().regex(/^[A-Z]{3}$/, 'Currency must be a 3-letter ISO code (PKR)')),
  invoiceType: z.enum(['GEN', 'WAREHOUSE', 'STORAGE', 'DOC']).default('GEN'),
  invoiceDate: z.string().datetime(),
  dueDate: z.string().datetime(),
  participantId: z.preprocess((v) => (typeof v === 'string' && !v.trim() ? null : v), z.string().nullable().optional()),
  awbNumber: z.preprocess((v) => (typeof v === 'string' && !v.trim() ? null : typeof v === 'string' ? v.trim().toUpperCase() : v), z.string().max(16).nullable().optional()),
  customerRef: z.preprocess((v) => (typeof v === 'string' && !v.trim() ? null : v), z.string().trim().max(40).nullable().optional()),
  invoiceTo: z.preprocess((v) => (typeof v === 'string' && !v.trim() ? null : v), z.string().trim().max(120).nullable().optional()),
  excludeTax: z.boolean().default(false),
  taxPct: z.number().min(0).max(100).default(0),
  office: z.preprocess((v) => (typeof v === 'string' && !v.trim() ? null : v), z.string().trim().max(40).nullable().optional()),
  remarks: z.preprocess((v) => (typeof v === 'string' && !v.trim() ? null : v), z.string().trim().max(400).nullable().optional()),
  deliveryOrderId: z.preprocess((v) => (typeof v === 'string' && !v.trim() ? null : v), z.string().nullable().optional()),
  lines: z.array(lineSchema).min(1, 'At least one product line is required').max(50),
})

/** GET · all general invoices with computed totals (newest first). */
export async function GET(req: Request) {
  return handler(async () => {
    authorizeRead(req, 'billing.read')
    const invoices = await db.generalInvoice.findMany({
      include: {
        lines: { orderBy: { seq: 'asc' } },
        participant: { select: { code: true, name: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 200,
    })
    return ok({
      invoices: invoices.map((inv) => ({
        ...inv,
        totals: computeTotals(inv),
      })),
    })
  })
}

/** POST · create a general invoice · reference GI-YYYY-NNNNN is allocated
 * atomically (Counter + retry on unique violation, same as bookings). */
export async function POST(req: Request) {
  return handler(async () => {
    const caller = authorize(req, 'billing.manage')
    const body = invoiceSchema.parse(await req.json())

    if (body.participantId) {
      const participant = await db.participant.findUnique({ where: { id: body.participantId }, select: { id: true } })
      if (!participant) throw new AppError('Billing participant not found', 404)
    }
    if (body.deliveryOrderId) {
      const deliveryOrder = await db.deliveryOrder.findUnique({ where: { id: body.deliveryOrderId }, select: { id: true } })
      if (!deliveryOrder) throw new AppError('Source delivery order not found', 404)
    }

    // line amount is authoritative server-side: quantity * unitPrice, so a
    // tampered client can never post a line whose amount disagrees with its
    // own quantity/price
    const year = new Date().getFullYear()
    const created = await createWithUniqueRef(
      () => nextSeq(db, 'generalInvoice'),
      (seq) => `GI-${year}-${padSeq(seq, 5)}`,
      (invoiceNo) =>
        db.generalInvoice.create({
          data: {
            invoiceNo,
            station: body.station,
            currency: body.currency,
            invoiceType: body.invoiceType,
            invoiceDate: new Date(body.invoiceDate),
            dueDate: new Date(body.dueDate),
            participantId: body.participantId ?? null,
            awbNumber: body.awbNumber ?? null,
            customerRef: body.customerRef ?? null,
            invoiceTo: body.invoiceTo ?? null,
            excludeTax: body.excludeTax,
            taxPct: body.taxPct,
            office: body.office ?? null,
            remarks: body.remarks ?? null,
            deliveryOrderId: body.deliveryOrderId ?? null,
            lines: {
              create: body.lines.map((l, i) => ({
                product: l.product,
                description: l.description,
                shc: l.shc ?? null,
                quantity: l.quantity,
                unitPrice: l.unitPrice,
                amount: Math.round(l.quantity * l.unitPrice * 100) / 100,
                calcSign: l.calcSign,
                taxPct: l.taxPct ?? 0,
                seq: l.seq ?? i,
              })),
            },
          },
          include: { lines: { orderBy: { seq: 'asc' } }, participant: { select: { code: true, name: true } } },
        }),
    )

    const totals = computeTotals(created)
    await db.auditLog.create({
      data: {
        userId: caller.username ?? 'billing',
        action: 'GENERAL_INVOICE.CREATE',
        entity: 'GeneralInvoice',
        entityId: created.id,
        detail: JSON.stringify({ invoiceNo: created.invoiceNo, awb: created.awbNumber, currency: created.currency, totals, lines: created.lines.length }),
      },
    })
    return ok({ invoice: { ...created, totals } }, 201)
  })
}
