import { z } from 'zod'
import { db } from '@/lib/db'
import { handler, ok, authorizeRead, authorize } from '@/lib/api'
import {
  ONE_RECORD_TYPES,
  isOneRecordType,
} from '@/lib/cargo/onerecord'
import { syncAwbToOneRecord } from '@/lib/cargo/protocol'

/**
 * ONE Record official REST endpoints (v3.2, 2025-07 standard).
 *   GET  /api/onerecord  -> object index (filter: ?type=, ?awb=)
 *   POST /api/onerecord  -> sync an AWB into Piece + Waybill JSON-LD objects
 * Objects are content-negotiable as application/ld+json payloads.
 */

export async function GET(req: Request) {
  return handler(async () => {
    authorizeRead(req, 'awb.read')
    const url = new URL(req.url)
    const type = url.searchParams.get('type')
    const awb = url.searchParams.get('awb')
    const objects = await db.oneRecordObject.findMany({
      where: {
        ...(type && isOneRecordType(type) ? { type } : {}),
        ...(awb ? { awbNumber: { contains: awb } } : {}),
      },
      orderBy: { updatedAt: 'desc' },
      take: 100,
      select: { id: true, uri: true, type: true, version: true, awbNumber: true, updatedAt: true, payload: true },
    })
    const counts = await db.oneRecordObject.groupBy({ by: ['type'], _count: { type: true } })
    return ok({
      server: 'ONE Record v3.2 (official IATA-Cargo/ONE-Record)',
      context: 'https://onerecord.iata.org/ns/cargo',
      types: ONE_RECORD_TYPES,
      counts: counts.map((c) => ({ type: c.type, count: c._count.type })),
      objects,
    })
  })
}

const syncSchema = z.object({ awbNumber: z.string().min(6) })

/** POST · materialise ONE Record objects (Waybill + Piece + events) from an AWB. */
export async function POST(req: Request) {
  return handler(async () => {
    const caller = authorize(req, 'awb.read')
    const body = syncSchema.parse(await req.json())
    // single shared sync path (also used by the auto-publish when the
    // admin's protocol_mode includes ONE Record)
    const result = await syncAwbToOneRecord(body.awbNumber, caller.username)
    return ok(result, 201)
  })
}
