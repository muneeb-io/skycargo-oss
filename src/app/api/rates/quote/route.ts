import { z } from 'zod'
import { db } from '@/lib/db'
import { handler, ok, authorizeRead } from '@/lib/api'
import { calculateChargeableWeight, rateShipment, volumetricWeight, type RateEntry } from '@/lib/cargo/rating-engine'
import { COMMODITY_CODES } from '@/lib/cargo/constants'

const quoteSchema = z.object({
  origin: z.string().length(3),
  destination: z.string().length(3),
  commodityCode: z.string().max(10).default('GEN'),
  // PENTEST-FIX R5-P1: every number is bounded. An unbounded weight (1e308)
  // turned the rating engine into an Infinity quote — totals became Infinity,
  // JSON null on the wire and NaN revenue on every dashboard that summed it.
  // Caps mirror the booking schema (the quote must never price what booking
  // would reject anyway): 500 t consignment, 10 000 m³ ULD-load, 100 k pieces.
  pieces: z.number().int().positive().max(100_000),
  grossWeightKg: z.number().positive().max(500_000),
  volumeM3: z.number().nonnegative().max(10_000).default(0),
  dimensionsCm: z.array(z.object({ l: z.number().positive().max(5_000), w: z.number().positive().max(5_000), h: z.number().positive().max(5_000) })).max(500).optional(),
  participantId: z.string().max(64).optional().nullable(),
  declaredValue: z.number().nonnegative().max(50_000_000).default(0),
})

/**
 * POST /api/rates/quote · standalone rating engine endpoint.
 * Uses contract rates (agent) if available, falls back to the general tariff.
 * SECURITY FIX (QA-R2): auth-gated ('quote.read' · agents, staff, management).
 */
export async function POST(req: Request) {
  return handler(async () => {
    authorizeRead(req, 'quote.read')
    const body = quoteSchema.parse(await req.json())
    const now = new Date()

    // volumetric from piece dimensions if provided
    let volumeM3 = body.volumeM3
    if (body.dimensionsCm && body.dimensionsCm.length > 0) {
      volumeM3 = body.dimensionsCm.reduce((s, d) => s + (d.l * d.w * d.h) / 1_000_000, 0)
      volumeM3 = Math.round(volumeM3 * 1e6) / 1e6
    }

    const cw = calculateChargeableWeight(body.grossWeightKg, volumeM3)

    const rateRows = await db.rate.findMany({
      where: {
        active: true,
        validFrom: { lte: now },
        validTo: { gte: now },
        commodityCode: { in: [body.commodityCode, 'GEN'] },
        origin: { in: [body.origin, '*'] },
        destination: { in: [body.destination, '*'] },
      },
    })

    // contract rates take precedence when the agent has them for this lane
    let contractApplied = false
    let rates: RateEntry[] = rateRows.map((r) => ({
      rateType: r.rateType as RateEntry['rateType'],
      weightBreakKg: r.weightBreakKg,
      rate: r.rate,
      currency: r.currency,
    }))

    if (body.participantId) {
      const contracts = await db.contractRate.findMany({
        where: {
          participantId: body.participantId,
          active: true,
          validFrom: { lte: now },
          validTo: { gte: now },
          commodityCode: { in: [body.commodityCode, 'GEN'] },
          origin: { in: [body.origin, '*'] },
          destination: { in: [body.destination, '*'] },
        },
      })
      if (contracts.length > 0) {
        const contractRates: RateEntry[] = contracts.map((c) => ({
          rateType: c.rateType as RateEntry['rateType'],
          weightBreakKg: c.weightBreakKg,
          rate: c.rate,
          currency: c.currency,
        }))
        // contract replaces weight-based rows; keep general M floor
        const generalM = rates.filter((r) => r.rateType === 'M')
        rates = [...contractRates, ...generalM]
        contractApplied = true
      }
    }

    const rating = rateShipment({
      chargeableWeight: cw.chargeableWeight,
      rates,
      declaredValueForCarriage: body.declaredValue,
      dueAgent: 15,
      dueCarrier: 5,
    })

    return ok({
      quote: {
        origin: body.origin,
        destination: body.destination,
        commodityCode: body.commodityCode,
        commodityName: COMMODITY_CODES[body.commodityCode] ?? body.commodityCode,
        pieces: body.pieces,
        grossWeightKg: cw.grossWeightKg,
        volumeM3,
        volumetricWeightKg: cw.volumetricWeightKg,
        chargeableWeightKg: cw.chargeableWeight,
        weightBasis: cw.basis,
        contractApplied,
        ...rating,
      },
    })
  })
}
