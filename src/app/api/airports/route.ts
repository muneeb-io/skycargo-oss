import { db } from '@/lib/db'
import { handler, ok, authorizeRead } from '@/lib/api'

/**
 * GET /api/airports · IATA station master data for selects
 * (acceptance location, manifest destination, routing inputs).
 * Master data · read is available to every authenticated role
 * (same gate as tracking) · contains no business or PII data.
 */
export async function GET(req: Request) {
  return handler(async () => {
    authorizeRead(req, 'shipment.track')
    const airports = await db.airport.findMany({
      select: { iata: true, name: true, city: true, country: true },
      orderBy: { iata: 'asc' },
    })
    return ok({ airports })
  })
}
