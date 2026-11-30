import { z } from 'zod'
import { db } from '@/lib/db'
import { handler, ok, authorize, AppError } from '@/lib/api'
import { buildLogisticsEvent } from '@/lib/cargo/onerecord'

/**
 * GET  /api/onerecord/events  -> latest standalone LogisticsEvent objects
 * POST /api/onerecord/events  -> attach a LogisticsEvent to a stored object
 */

export async function GET(req: Request) {
  return handler(async () => {
    await authorize(req, 'awb.read')
    const events = await db.oneRecordObject.findMany({
      where: { type: 'LogisticsEvent' },
      orderBy: { updatedAt: 'desc' },
      take: 50,
      select: { uri: true, awbNumber: true, payload: true, updatedAt: true },
    })
    return ok({ events })
  })
}

const eventSchema = z.object({
  objectUri: z.string().min(1),
  eventCode: z.string().min(2).max(4),
  station: z.string().length(3),
  remarks: z.string().optional().nullable(),
})

export async function POST(req: Request) {
  return handler(async () => {
    await authorize(req, 'awb.read')
    const body = eventSchema.parse(await req.json())
    const obj = await db.oneRecordObject.findUnique({ where: { uri: body.objectUri } })
    if (!obj) throw new AppError('Object not found', 404)

    const payload = JSON.parse(obj.payload) as Record<string, unknown>
    const event = buildLogisticsEvent({
      eventCode: body.eventCode,
      objectUri: obj.uri,
      objectType: obj.type,
      station: body.station,
      eventTime: new Date(),
      remarks: body.remarks ?? null,
    })
    const events = Array.isArray(payload.logisticsEvents) ? payload.logisticsEvents : []
    events.push(event)
    payload.logisticsEvents = events
    const updated = await db.oneRecordObject.update({
      where: { uri: obj.uri },
      data: { payload: JSON.stringify(payload), version: { increment: 1 } },
    })
    await db.messageLog.create({
      data: {
        direction: 'OUT', messageType: 'LOGISTICS_EVENT', standard: 'ONERECORD',
        channel: 'API', reference: obj.awbNumber ?? obj.uri, status: 'SENT',
        content: JSON.stringify(event),
      },
    })
    return ok({ uri: updated.uri, version: updated.version, event }, 201)
  })
}
