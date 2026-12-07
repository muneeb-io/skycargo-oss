import { z } from 'zod'
import { db } from '@/lib/db'
import { handler, ok, fail, authorize, authorizeRead } from '@/lib/api'
import { claimRef } from '@/lib/cargo/constants'
import { createWithUniqueRef, nextSeq } from '@/lib/refs'

/** GET /api/claims · cargo claims. */
export async function GET(req: Request) {
  return handler(async () => {
    const caller = authorizeRead(req, 'claim.read')
    // SECURITY FIX (AUDIT-R2-2.1): AGENT sees only claims on its own AWBs.
    const claims = await db.claim.findMany({
      where: caller.role === 'AGENT' && caller.participantId
        ? { awb: { agentId: caller.participantId } }
        : {},
      include: { awb: { select: { number: true, origin: true, destination: true } } },
      orderBy: { createdAt: 'desc' },
    })
    return ok({ claims })
  })
}

const createSchema = z.object({
  awbNumber: z.string().min(11),
  type: z.enum(['LOSS', 'DAMAGE', 'DELAY', 'OTHER']),
  claimedAmount: z.number().positive(),
  description: z.string().min(3),
})

/** POST /api/claims · file a claim against an AWB. */
export async function POST(req: Request) {
  return handler(async () => {
    authorize(req, 'claim.create')
    const body = createSchema.parse(await req.json())
    const awb = await db.awb.findUnique({ where: { number: body.awbNumber } })
    if (!awb) return fail('AWB not found', 404)
    const claim = await createWithUniqueRef(
      () => nextSeq(db, 'claim'),
      (seq) => claimRef(seq),
      (reference) =>
        db.claim.create({
          data: {
            reference,
            awbId: awb.id,
            type: body.type,
            claimedAmount: body.claimedAmount,
            description: body.description,
          },
          include: { awb: { select: { number: true } } },
        }),
    )
    return ok({ claim }, 201)
  })
}

const patchSchema = z.object({
  id: z.string(),
  status: z.enum(['OPEN', 'UNDER_REVIEW', 'APPROVED', 'REJECTED', 'SETTLED']).optional(),
  settledAmount: z.number().nonnegative().optional(),
})

/** PATCH /api/claims · progress/settle. */
export async function PATCH(req: Request) {
  return handler(async () => {
    authorize(req, 'claim.update') // P-03: settlement = staff/management only
    const body = patchSchema.parse(await req.json())
    const { id, ...data } = body
    const claim = await db.claim.update({ where: { id }, data })
    return ok({ claim })
  })
}
