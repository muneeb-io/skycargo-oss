import { z } from 'zod'
import { db } from '@/lib/db'
import { handler, ok, authorize, authorizeRead } from '@/lib/api'

/** GET /api/allotments · capacity allotments per agent. */
export async function GET(req: Request) {
  return handler(async () => {
    authorizeRead(req, 'allotment.read')
    const allotments = await db.allotment.findMany({
      include: { participant: { select: { code: true, name: true } } },
      orderBy: { validFrom: 'desc' },
    })
    return ok({ allotments })
  })
}

const createSchema = z.object({
  participantId: z.string(),
  flightNo: z.string().min(4),
  origin: z.string().length(3),
  destination: z.string().length(3),
  validFrom: z.string().datetime(),
  validTo: z.string().datetime(),
  weightKg: z.number().positive(),
  volumeM3: z.number().nonnegative(),
})

/** POST /api/allotments · allot capacity to a POS/agent. */
export async function POST(req: Request) {
  return handler(async () => {
    authorize(req, 'allotment.manage') // P-20
    const body = createSchema.parse(await req.json())
    const allotment = await db.allotment.create({
      data: {
        participantId: body.participantId,
        flightNo: body.flightNo.toUpperCase(),
        origin: body.origin,
        destination: body.destination,
        validFrom: new Date(body.validFrom),
        validTo: new Date(body.validTo),
        weightKg: body.weightKg,
        volumeM3: body.volumeM3,
      },
      include: { participant: { select: { code: true, name: true } } },
    })
    return ok({ allotment }, 201)
  })
}
