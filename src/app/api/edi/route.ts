import { z } from 'zod'
import { db } from '@/lib/db'
import { handler, ok, authorize, authorizeRead, AppError } from '@/lib/api'
import { auditLog } from '@/lib/audit'
import { EDI_CHANNELS, LEGS, SCOPES, ROUTE_MESSAGE_TYPES } from '@/lib/cargo/edi-routing'

/**
 * GET   /api/edi — the full EDI network config bundle:
 *   zones (with member airports), the partner address book
 *   (EdiAddress), routing rules and the airport->zone map.
 *   Staff+ readable; only ADMIN ('edi.manage') may write.
 *
 * This is WHERE EDI addresses are saved: the EdiAddress table
 * (station / zone / global scoped) + RoutingRule for
 * origin/destination delivery. Nothing is hardcoded in message
 * dispatch code.
 *
 * PATCH /api/edi — assign a station (airport) to a zone (ADMIN,
 * audit-logged). Route preview lives at POST /api/edi/resolve.
 */
export async function GET(req: Request) {
  return handler(async () => {
    authorizeRead(req, 'user.read')
    const [zones, addresses, rules, airports] = await Promise.all([
      db.zone.findMany({
        orderBy: { code: 'asc' },
        include: { airports: { orderBy: { iata: 'asc' }, select: { iata: true, name: true, city: true, country: true } } },
      }),
      db.ediAddress.findMany({ orderBy: [{ code: 'asc' }] }),
      db.routingRule.findMany({ orderBy: [{ messageType: 'asc' }, { priority: 'asc' }], include: { address: { select: { code: true, channel: true } } } }),
      db.airport.findMany({ orderBy: { iata: 'asc' }, select: { iata: true, name: true, city: true, country: true, zoneCode: true } }),
    ])
    const zoneByAirport: Record<string, string> = {}
    for (const a of airports) if (a.zoneCode) zoneByAirport[a.iata] = a.zoneCode
    return ok({
      zones,
      addresses,
      rules,
      airports,
      zoneByAirport,
      meta: {
        channels: EDI_CHANNELS,
        legs: LEGS,
        scopes: SCOPES,
        messageTypes: ROUTE_MESSAGE_TYPES,
      },
    })
  })
}

const assignSchema = z.object({
  op: z.literal('assign-zone'),
  airport: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/),
  zoneCode: z.string().trim().nullable(),
})

export async function PATCH(req: Request) {
  return handler(async () => {
    const caller = authorize(req, 'edi.manage')
    const body = assignSchema.parse(await req.json())
    const airport = await db.airport.findUnique({ where: { iata: body.airport } })
    if (!airport) throw new AppError(`Unknown station ${body.airport}`, 404)
    if (body.zoneCode) {
      const zone = await db.zone.findUnique({ where: { code: body.zoneCode } })
      if (!zone) throw new AppError(`Unknown zone ${body.zoneCode}`, 422)
    }
    const updated = await db.airport.update({ where: { iata: body.airport }, data: { zoneCode: body.zoneCode } })
    await auditLog(caller, 'EDI.STATION.ZONE', 'Airport', body.airport, { from: airport.zoneCode, to: body.zoneCode })
    return ok({ airport: updated })
  })
}
