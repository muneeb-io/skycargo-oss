import { z } from 'zod'
import { db } from '@/lib/db'
import { handler, ok, authorizeRead } from '@/lib/api'
import { resolveRoutes, type RoutingRuleRow, type EdiAddressRow } from '@/lib/cargo/edi-routing'

/**
 * POST /api/edi/resolve — route preview (no mutation).
 * Given messageType + origin + destination, return the recipient chain
 * exactly as outbound dispatch would deliver it: STATION rules first,
 * then ZONE, then the GLOBAL fallback, deduplicated per address.
 * Staff+ readable (user.read); every write path stays ADMIN-only.
 */

const resolveSchema = z.object({
  messageType: z.string().min(2).max(6),
  origin: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/, 'origin must be a 3-letter station code'),
  destination: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/, 'destination must be a 3-letter station code'),
})

export async function POST(req: Request) {
  return handler(async () => {
    authorizeRead(req, 'user.read')
    const body = resolveSchema.parse(await req.json())
    const [rules, addresses, airports] = await Promise.all([
      db.routingRule.findMany(),
      db.ediAddress.findMany(),
      db.airport.findMany({ select: { iata: true, zoneCode: true } }),
    ])
    const zoneByAirport: Record<string, string> = {}
    for (const a of airports) if (a.zoneCode) zoneByAirport[a.iata] = a.zoneCode
    const hits = resolveRoutes(
      rules as unknown as RoutingRuleRow[],
      addresses as unknown as EdiAddressRow[],
      zoneByAirport,
      { messageType: body.messageType.toUpperCase(), origin: body.origin, destination: body.destination },
    )
    return ok({
      request: body,
      recipients: hits,
      count: hits.length,
      note:
        hits.length === 0
          ? 'No active rule matched. Add a routing rule for this message type or a GLOBAL fallback in Admin, EDI Routing.'
          : undefined,
    })
  })
}
