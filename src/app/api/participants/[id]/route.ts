import { z } from 'zod'
import { Prisma } from '@prisma/client'
import { db } from '@/lib/db'
import { handler, ok, authorize, AppError } from '@/lib/api'

/**
 * PATCH /api/participants/[id] · admin edits a participant (agent / GHA /
 * shipper / consignee / interline partner) — Admin → Participants → Edit.
 *
 * DESIGN NOTES (each rule has a reason):
 * - Permission 'participant.manage' · same gate as POST /api/participants.
 * - The participant CODE (the "participants id", e.g. AG-7842) IS editable:
 *   every relation (bookings, AWBs, users, rates) references the stable
 *   cuid `id`, so re-numbering the human-facing code is safe and audit-
 *   logged (user request: "participants id bhi edit krny ka option").
 * - CASS ID / branch code stay optional here and mandatory only when
 *   cassAgent=true (checked against the MERGED before+patch state in the
 *   handler · numbering rule: 7-digit id + 4-digit branch, composite
 *   cassId-branchCode, e.g. 1145678-4021).
 * - Type-change guard: `type` drives tenant isolation (AGENT users are
 *   scoped to their participant) and module access. Renaming AGENT→SHIPPER
 *   on a participant that already has users/bookings/AWBs would silently
 *   orphan that scoping, so it is rejected until the dependants are moved.
 * - Code uniqueness maps Prisma P2002 to a 409 the UI can show.
 * - Every change is audit-logged with before/after (PARTICIPANT.UPDATE).
 */
const patchSchema = z
  .object({
    code: z.string().min(2).max(10).optional(),
    name: z.string().min(2).optional(),
    type: z.enum(['AGENT', 'GHA', 'SHIPPER', 'CONSIGNEE', 'INTERLINE']).optional(),
    contactName: z.string().max(80).optional().nullable(),
    email: z.string().email().optional().or(z.literal('')).or(z.null()),
    phone: z.string().max(40).optional().nullable(),
    fax: z.string().max(40).optional().nullable(),
    address: z.string().max(500).optional().nullable(),
    zip: z.string().max(12).optional().nullable(),
    city: z.string().optional().nullable(),
    country: z.string().optional().nullable(),
    cassAgent: z.boolean().optional(),
    cassId: z.string().regex(/^\d{7}$/, 'CASS ID must be exactly 7 digits').optional().or(z.literal('')).or(z.null()),
    branchCode: z.string().regex(/^\d{4}$/, 'Branch code must be exactly 4 digits').optional().or(z.literal('')).or(z.null()),
    misCode: z.string().max(20).optional().nullable(),
    accountNo: z.string().max(40).optional().nullable(),
    vatNo: z.string().max(40).optional().nullable(),
    taxNo: z.string().max(40).optional().nullable(),
    iataCommissionPct: z.number().min(0).max(100).optional(),
    currency: z.string().regex(/^[A-Z]{3}$/, 'ISO 4217 currency code').optional(),
    invoiceDueDays: z.number().int().min(0).max(365).optional(),
    billingAgent: z.string().max(120).optional().nullable(),
    signedEdiAgreement: z.boolean().optional(),
    importAgent: z.boolean().optional(),
    noInvoice: z.boolean().optional(),
    remarks: z.string().max(2000).optional().nullable(),
    creditLimit: z.number().nonnegative().optional(),
    active: z.boolean().optional(),
  })
  .refine((p) => Object.keys(p).length > 0, { message: 'Nothing to update' })
  // NOTE: the CASS numbering rule (7-digit id + 4-digit branch, mandatory
  // when cassAgent=true) is checked against the MERGED before+patch state
  // inside the handler below — a schema refine here could only see the
  // patch fragment and would wrongly reject a legit toggle that carries
  // the numbers.

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  return handler(async () => {
    const caller = authorize(req, 'participant.manage')
    const { id } = await params
    const body = patchSchema.parse(await req.json())

    const before = await db.participant.findUnique({
      where: { id },
      include: { _count: { select: { users: true, bookings: true, awbs: true, allotments: true } } },
    })
    if (!before) throw new AppError('Participant not found', 404)

    // ---- type-change guard (see DESIGN NOTES) ----
    if (body.type && body.type !== before.type) {
      const dependants = before._count.users + before._count.bookings + before._count.awbs + before._count.allotments
      if (dependants > 0) {
        throw new AppError(
          `Cannot change type while this partner still has ${before._count.users} user(s), ${before._count.bookings} booking(s), ${before._count.awbs} AWB(s), ${before._count.allotments} allotment(s) · move or close those records first`,
          422,
        )
      }
    }

    // ---- merged CASS state (see refine note above) ----
    const mergedCassAgent = body.cassAgent ?? before.cassAgent
    const mergedCassId = body.cassId !== undefined && body.cassId !== null ? body.cassId : before.cassId
    const mergedBranch = body.branchCode !== undefined && body.branchCode !== null ? body.branchCode : before.branchCode
    if (mergedCassAgent && (!/^\d{7}$/.test(mergedCassId ?? '') || !/^\d{4}$/.test(mergedBranch ?? ''))) {
      throw new AppError('A CASS agent needs the 7-digit CASS ID and the 4-digit branch code (composite 1145678-4021)', 422)
    }

    try {
      const participant = await db.participant.update({
        where: { id },
        data: {
          ...(body.code !== undefined ? { code: body.code.trim().toUpperCase() } : {}),
          ...(body.name !== undefined ? { name: body.name.trim() } : {}),
          ...(body.type !== undefined ? { type: body.type } : {}),
          ...(body.contactName !== undefined ? { contactName: body.contactName || null } : {}),
          ...(body.email !== undefined ? { email: body.email || null } : {}),
          ...(body.phone !== undefined ? { phone: body.phone || null } : {}),
          ...(body.fax !== undefined ? { fax: body.fax || null } : {}),
          ...(body.address !== undefined ? { address: body.address || null } : {}),
          ...(body.zip !== undefined ? { zip: body.zip || null } : {}),
          ...(body.city !== undefined ? { city: body.city || null } : {}),
          ...(body.country !== undefined ? { country: body.country || null } : {}),
          ...(body.cassAgent !== undefined ? { cassAgent: body.cassAgent } : {}),
          ...(body.cassId !== undefined ? { cassId: body.cassId || null } : {}),
          ...(body.branchCode !== undefined ? { branchCode: body.branchCode || null } : {}),
          ...(body.misCode !== undefined ? { misCode: body.misCode || null } : {}),
          ...(body.accountNo !== undefined ? { accountNo: body.accountNo || null } : {}),
          ...(body.vatNo !== undefined ? { vatNo: body.vatNo || null } : {}),
          ...(body.taxNo !== undefined ? { taxNo: body.taxNo || null } : {}),
          ...(body.iataCommissionPct !== undefined ? { iataCommissionPct: body.iataCommissionPct } : {}),
          ...(body.currency !== undefined ? { currency: body.currency } : {}),
          ...(body.invoiceDueDays !== undefined ? { invoiceDueDays: body.invoiceDueDays } : {}),
          ...(body.billingAgent !== undefined ? { billingAgent: body.billingAgent || null } : {}),
          ...(body.signedEdiAgreement !== undefined ? { signedEdiAgreement: body.signedEdiAgreement } : {}),
          ...(body.importAgent !== undefined ? { importAgent: body.importAgent } : {}),
          ...(body.noInvoice !== undefined ? { noInvoice: body.noInvoice } : {}),
          ...(body.remarks !== undefined ? { remarks: body.remarks || null } : {}),
          ...(body.creditLimit !== undefined ? { creditLimit: body.creditLimit } : {}),
          ...(body.active !== undefined ? { active: body.active } : {}),
        },
      })
      await db.auditLog.create({
        data: {
          userId: caller.username ?? 'admin',
          action: 'PARTICIPANT.UPDATE',
          entity: 'Participant',
          entityId: participant.code,
          detail: JSON.stringify({
            before: { code: before.code, name: before.name, type: before.type, cassId: before.cassId, branchCode: before.branchCode, active: before.active },
            after: { code: participant.code, name: participant.name, type: participant.type, cassId: participant.cassId, branchCode: participant.branchCode, active: participant.active },
          }),
        },
      })
      return ok({ participant })
    } catch (e) {
      // P2002 = unique constraint (participant code) · friendly 409 for the UI
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        throw new AppError('That participant code is already in use by another partner', 409)
      }
      throw e
    }
  })
}
