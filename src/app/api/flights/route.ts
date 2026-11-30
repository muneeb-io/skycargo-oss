import { z } from 'zod'
import { db } from '@/lib/db'
import { handler, ok, authorize, authorizeRead } from '@/lib/api'

const createSchema = z.object({
  flightNo: z.string().min(4),
  origin: z.string().length(3),
  destination: z.string().length(3),
  std: z.string().datetime(),
  sta: z.string().datetime(),
  aircraftTypeCode: z.string().min(3),
})

/** GET /api/flights · list flights with load status. */
export async function GET(req: Request) {
  return handler(async () => {
    authorizeRead(req, 'flight.read')
    const url = new URL(req.url)
    const from = url.searchParams.get('from')
    const to = url.searchParams.get('to')

    const flights = await db.flight.findMany({
      where: { std: { gte: from ? new Date(from) : undefined, lte: to ? new Date(to) : undefined } },
      include: {
        bookings: { where: { awbId: { not: null }, status: { in: ['CONFIRMED', 'COMPLETED'] } }, include: { awb: { select: { number: true, chargeableWeightKg: true, isDgr: true, status: true } } } },
        uldAssignments: { include: { uld: { select: { code: true, type: true } } } },
        _count: { select: { bookings: true, uldAssignments: true, manifests: true, notocs: true } },
      },
      orderBy: { std: 'asc' },
      take: 100,
    })

    const data = flights.map((f) => {
      const booked = f.bookings.reduce((s, b) => s + (b.awb?.chargeableWeightKg ?? 0), 0)
      const loaded = f.uldAssignments.reduce((s, u) => s + u.weightKg, 0)
      return {
        id: f.id,
        flightNo: f.flightNo,
        origin: f.origin,
        destination: f.destination,
        std: f.std,
        sta: f.sta,
        aircraftTypeCode: f.aircraftTypeCode,
        status: f.status,
        maxPayloadKg: f.maxPayloadKg,
        maxVolumeM3: f.maxVolumeM3,
        uldPositions: f.uldPositions,
        manifestedAwbs: f.bookings.length,
        dgrCount: f.bookings.filter((b) => b.awb?.isDgr).length,
        bookedWeightKg: Math.round(booked),
        loadedWeightKg: Math.round(loaded),
        loadFactorPct: f.maxPayloadKg ? Math.round((booked / f.maxPayloadKg) * 1000) / 10 : 0,
        uldCount: f.uldAssignments.length,
        hasManifest: f._count.manifests > 0,
        hasNotoc: f._count.notocs > 0,
      }
    })
    return ok({ flights: data })
  })
}

/** POST /api/flights · create a single flight manually (ad-hoc / charter). */
export async function POST(req: Request) {
  return handler(async () => {
    authorize(req, 'flight.manage') // P-20
    const body = createSchema.parse(await req.json())
    const at = await db.aircraftType.findUnique({ where: { code: body.aircraftTypeCode } })
    const defaults = at
      ? { maxPayloadKg: at.maxPayloadKg, maxVolumeM3: at.maxVolumeM3, uldPositions: at.uldPositions }
      : { maxPayloadKg: 20000, maxVolumeM3: 120, uldPositions: 14 }

    const flight = await db.flight.create({
      data: {
        flightNo: body.flightNo.toUpperCase(),
        origin: body.origin,
        destination: body.destination,
        std: new Date(body.std),
        sta: new Date(body.sta),
        aircraftTypeCode: body.aircraftTypeCode,
        ...defaults,
      },
    })
    return ok({ flight }, 201)
  })
}
