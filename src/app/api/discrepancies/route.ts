import { z } from 'zod'
import { db } from '@/lib/db'
import { handler, ok, authorize, authorizeRead } from '@/lib/api'
import { nextSeq, createWithUniqueRef } from '@/lib/refs'
import { discrepancyRef } from '@/lib/cargo/constants'
import { queueNotification } from '@/lib/notify'

/** GET /api/discrepancies · list. */
export async function GET(req: Request) {
  return handler(async () => {
    const caller = authorizeRead(req, 'discrepancy.read')
    const url = new URL(req.url)
    const status = url.searchParams.get('status')
    // SECURITY FIX (AUDIT-R2-2.1): AGENT sees only discrepancies on its own AWBs.
    const discrepancies = await db.discrepancy.findMany({
      where: {
        ...(status ? { status } : {}),
        ...(caller.role === 'AGENT' && caller.participantId
          ? { awb: { agentId: caller.participantId } }
          : {}),
      },
      include: { awb: { select: { number: true, origin: true, destination: true } } },
      orderBy: { createdAt: 'desc' },
    })
    return ok({ discrepancies })
  })
}

const createSchema = z.object({
  awbNumber: z.string().optional(),
  flightNo: z.string().optional(),
  station: z.string().length(3),
  type: z.enum(['MISSING', 'FOUND', 'DAMAGED', 'OVER', 'SHORT', 'OFFLOAD', 'MISMATCH']),
  piecesAffected: z.number().int().nonnegative().default(0),
  description: z.string().min(3),
  reportedBy: z.string().optional(),
})

/** POST /api/discrepancies · record discrepancy (OFL/MISS/DAM...), alert ops. */
export async function POST(req: Request) {
  return handler(async () => {
    authorize(req, 'discrepancy.create')
    const body = createSchema.parse(await req.json())
    let awbId: string | null = null
    if (body.awbNumber) {
      const awb = await db.awb.findUnique({ where: { number: body.awbNumber } })
      if (!awb) throw new Error('AWB not found')
      awbId = awb.id
    }
    const discrepancy = await createWithUniqueRef(
      () => nextSeq(db, 'discrepancy'),
      (seq) => discrepancyRef(seq),
      (reference) =>
        db.discrepancy.create({
          data: {
            reference,
            awbId,
            flightNo: body.flightNo,
            station: body.station,
            type: body.type,
            piecesAffected: body.piecesAffected,
            description: body.description,
            reportedBy: body.reportedBy,
          },
          include: { awb: { select: { number: true } } },
        }),
    )
    await queueNotification('DISCREPANCY_ALERT', 'ops@skycargo.example', {
      reference: discrepancy.reference,
      type: discrepancy.type,
      awb: discrepancy.awb?.number ?? '-',
      station: discrepancy.station,
      pieces: String(discrepancy.piecesAffected),
      description: discrepancy.description,
    })
    return ok({ discrepancy }, 201)
  })
}

const patchSchema = z.object({
  id: z.string(),
  status: z.enum(['OPEN', 'INVESTIGATING', 'RESOLVED', 'CLOSED']),
  resolution: z.string().optional(),
})

/** PATCH /api/discrepancies · progress/close a discrepancy. */
export async function PATCH(req: Request) {
  return handler(async () => {
    authorize(req, 'discrepancy.update')
    const body = patchSchema.parse(await req.json())
    const { id, ...data } = body
    const discrepancy = await db.discrepancy.update({ where: { id }, data })
    return ok({ discrepancy })
  })
}
