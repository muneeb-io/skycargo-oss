import { z } from 'zod'
import { db } from '@/lib/db'
import { handler, ok, authorize, authorizeRead } from '@/lib/api'

const createSchema = z.object({
  origin: z.string().default('*'),
  destination: z.string().default('*'),
  commodityCode: z.string().default('GEN'),
  rateType: z.enum(['M', 'N', 'Q']),
  weightBreakKg: z.number().positive().optional().nullable(),
  rate: z.number().positive(),
  currency: z.string().default('USD'),
  validFrom: z.string().datetime().optional(),
  validTo: z.string().datetime().optional(),
}).refine((b) => b.rateType !== 'Q' || (b.weightBreakKg ?? 0) > 0, { message: 'Q rates require weightBreakKg' })

/** GET /api/rates · tariff table. */
export async function GET(req: Request) {
  return handler(async () => {
    authorizeRead(req, 'rate.read')
    const url = new URL(req.url)
    const origin = url.searchParams.get('origin')
    const destination = url.searchParams.get('destination')
    const rates = await db.rate.findMany({
      where: {
        ...(origin ? { origin: { in: [origin, '*'] } } : {}),
        ...(destination ? { destination: { in: [destination, '*'] } } : {}),
      },
      orderBy: [{ origin: 'asc' }, { destination: 'asc' }, { weightBreakKg: 'asc' }],
    })
    const contractRates = await db.contractRate.findMany({ include: { participant: { select: { code: true, name: true } } } })
    return ok({ rates, contractRates })
  })
}

/** POST /api/rates · add a rate row (M/N/Q). */
export async function POST(req: Request) {
  return handler(async () => {
    authorize(req, 'rate.manage') // P-03: tariff edits = staff/admin only
    const body = createSchema.parse(await req.json())
    const rate = await db.rate.create({
      data: {
        origin: body.origin.toUpperCase(),
        destination: body.destination.toUpperCase(),
        commodityCode: body.commodityCode,
        rateType: body.rateType,
        weightBreakKg: body.weightBreakKg ?? null,
        rate: body.rate,
        currency: body.currency,
        validFrom: body.validFrom ? new Date(body.validFrom) : new Date(),
        validTo: body.validTo ? new Date(body.validTo) : new Date(Date.now() + 365 * 24 * 3600 * 1000),
      },
    })
    return ok({ rate }, 201)
  })
}
