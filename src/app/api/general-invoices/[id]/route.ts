import { z } from 'zod'
import { db } from '@/lib/db'
import { handler, ok, authorize, AppError } from '@/lib/api'

// ============================================================
// GENERAL INVOICE STATUS · accounting documents are never deleted and never
// edited after posting — only legal transitions OPEN -> PAID / CANCELLED.
// ============================================================

const patchSchema = z.object({
  status: z.enum(['PAID', 'CANCELLED']),
})

/** PATCH · mark an OPEN invoice PAID (payment received) or CANCELLED (void). */
export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  return handler(async () => {
    const caller = authorize(req, 'billing.manage')
    const { id } = await ctx.params // Next 16: params is a Promise
    const body = patchSchema.parse(await req.json())

    const invoice = await db.generalInvoice.findUnique({ where: { id }, include: { lines: true } })
    if (!invoice) throw new AppError('General invoice not found', 404)
    if (invoice.status !== 'OPEN') {
      throw new AppError(`Invoice ${invoice.invoiceNo} is ${invoice.status} · only OPEN invoices can change status`, 409)
    }

    const updated = await db.generalInvoice.update({
      where: { id },
      data: { status: body.status, ...(body.status === 'PAID' ? { paidAt: new Date() } : {}) },
      include: { lines: { orderBy: { seq: 'asc' } }, participant: { select: { code: true, name: true } } },
    })

    await db.auditLog.create({
      data: {
        userId: caller.username ?? 'billing',
        action: 'GENERAL_INVOICE.STATUS',
        entity: 'GeneralInvoice',
        entityId: updated.id,
        detail: JSON.stringify({ invoiceNo: updated.invoiceNo, before: invoice.status, after: body.status }),
      },
    })
    return ok({ invoice: updated })
  })
}
