import { z } from 'zod'
import { db } from '@/lib/db'
import { handler, ok, authorize, authorizeRead } from '@/lib/api'

/** GET /api/embargoes · active & historical embargoes. */
export async function GET(req: Request) {
  return handler(async () => {
    authorizeRead(req, 'embargo.read')
    const embargoes = await db.embargo.findMany({ orderBy: { validFrom: 'desc' } })
    return ok({ embargoes })
  })
}

const createSchema = z.object({
  origin: z.string().default('*'),
  destination: z.string().default('*'),
  commodityCode: z.string().optional().nullable(),
  reason: z.string().min(3),
  validFrom: z.string().datetime().optional(),
  validTo: z.string().datetime(),
})

/** POST /api/embargoes · impose a booking embargo. */
export async function POST(req: Request) {
  return handler(async () => {
    authorize(req, 'embargo.manage') // P-20
    const body = createSchema.parse(await req.json())
    const embargo = await db.embargo.create({
      data: {
        origin: body.origin.toUpperCase(),
        destination: body.destination.toUpperCase(),
        commodityCode: body.commodityCode || null,
        reason: body.reason,
        validFrom: body.validFrom ? new Date(body.validFrom) : new Date(),
        validTo: new Date(body.validTo),
      },
    })
    return ok({ embargo }, 201)
  })
}

const patchSchema = z.object({ id: z.string(), active: z.boolean() })

/** PATCH /api/embargoes · lift/reinstate. */
export async function PATCH(req: Request) {
  return handler(async () => {
    authorize(req, 'embargo.manage') // P-20
    const body = patchSchema.parse(await req.json())
    const embargo = await db.embargo.update({ where: { id: body.id }, data: { active: body.active } })
    return ok({ embargo })
  })
}
