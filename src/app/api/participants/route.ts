import { z } from 'zod'
import { db } from '@/lib/db'
import { handler, ok, authorize, authorizeRead } from '@/lib/api'

/** GET /api/participants · agents, handlers, consignees, interline partners. */
export async function GET(req: Request) {
  return handler(async () => {
    authorizeRead(req, 'participant.read')
    const url = new URL(req.url)
    const type = url.searchParams.get('type')
    const participants = await db.participant.findMany({
      where: type ? { type } : {},
      include: { _count: { select: { bookings: true, awbs: true, contractRates: true } } },
      orderBy: { code: 'asc' },
    })
    return ok({ participants })
  })
}

/**
 * POST /api/participants · register a participant.
 *
 * Field set mirrors the legacy GHA client-master form (user-provided
 * screenshot): identity, contact block, CASS/EDI agreement flags and the
 * financial block (commission %, currency, payment terms, tax numbers).
 *
 * CASS numbering rule (user spec, enforced server-side · the UI face only
 * advises, this guard decides):
 *   - the 7-digit CASS ID + 4-digit branch code pair is accepted for CASS
 *     AND non-CASS partners alike (a pending/non-settlement agent can still
 *     carry the numbers) · MANDATORY only when cassAgent=true,
 *   - composite display = cassId-branchCode, i.e. AGENT ID FIRST then the
 *     branch code (user spec: 1145678-4021, NOT 4021-1145678).
 */
const createSchema = z
  .object({
    code: z.string().min(2).max(10),
    name: z.string().min(2),
    type: z.enum(['AGENT', 'GHA', 'SHIPPER', 'CONSIGNEE', 'INTERLINE']),
    contactName: z.string().optional(),
    email: z.string().email().optional().or(z.literal('')),
    phone: z.string().max(40).optional(),
    fax: z.string().max(40).optional(),
    address: z.string().max(500).optional(),
    zip: z.string().max(12).optional(),
    city: z.string().optional(),
    country: z.string().optional(),
    cassAgent: z.boolean().default(false),
    cassId: z.string().regex(/^\d{7}$/, 'CASS ID must be exactly 7 digits').optional().or(z.literal('')),
    branchCode: z.string().regex(/^\d{4}$/, 'Branch code must be exactly 4 digits').optional().or(z.literal('')),
    misCode: z.string().max(20).optional(),
    accountNo: z.string().max(40).optional(),
    vatNo: z.string().max(40).optional(),
    taxNo: z.string().max(40).optional(),
    iataCommissionPct: z.number().min(0).max(100).default(5),
    currency: z.string().regex(/^[A-Z]{3}$/, 'ISO 4217 currency code').default('USD'),
    invoiceDueDays: z.number().int().min(0).max(365).default(30),
    billingAgent: z.string().max(120).optional(),
    signedEdiAgreement: z.boolean().default(false),
    importAgent: z.boolean().default(false),
    noInvoice: z.boolean().default(false),
    remarks: z.string().max(2000).optional(),
    creditLimit: z.number().nonnegative().default(0),
  })
  .refine((p) => !p.cassAgent || /^\d{7}$/.test(p.cassId ?? ''), {
    message: 'A CASS agent needs the 7-digit CASS ID',
    path: ['cassId'],
  })
  .refine((p) => !p.cassAgent || /^\d{4}$/.test(p.branchCode ?? ''), {
    message: 'A CASS agent needs the 4-digit branch code (shown after the 7-digit CASS ID, e.g. 1234567-4021)',
    path: ['branchCode'],
  })

/** POST /api/participants · register a participant. */
export async function POST(req: Request) {
  return handler(async () => {
    authorize(req, 'participant.manage') // P-20
    const body = createSchema.parse(await req.json())
    const participant = await db.participant.create({
      data: {
        ...body,
        email: body.email || null,
        cassId: body.cassId || null,
        branchCode: body.branchCode || null,
        misCode: body.misCode || null,
        accountNo: body.accountNo || null,
        vatNo: body.vatNo || null,
        taxNo: body.taxNo || null,
        billingAgent: body.billingAgent || null,
        remarks: body.remarks || null,
      },
    })
    return ok({ participant }, 201)
  })
}
