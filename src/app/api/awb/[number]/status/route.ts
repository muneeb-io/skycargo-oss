import { z } from 'zod'
import { db } from '@/lib/db'
import { handler, ok, fail, authorize, authorizeRead } from '@/lib/api'
import { getCaller } from '@/lib/auth'
import { assertNotLockedByOther } from '@/lib/cargo/locking'
import { canTransition, isValidStatus, type ShipmentStatus } from '@/lib/cargo/state-machine'
import { buildFsuMessage, statusLabel } from '@/lib/cargo/cimp'
import { getProtocolMode, wantsOneRecord, channelFor, syncAwbToOneRecord } from '@/lib/cargo/protocol'
import { queueNotification } from '@/lib/notify'
import { queueStatusEmailsAsync } from '@/lib/cargo/notify'

const postSchema = z.object({
  status: z.string(),
  station: z.string().length(3),
  eventTime: z.string().datetime().optional(),
  flightNo: z.string().optional(),
  remarks: z.string().optional(),
  pieces: z.number().int().optional(),
  weightKg: z.number().optional(),
})

/**
 * GET /api/awb/[number]/status · tracking timeline + allowed next statuses.
 */
export async function GET(req: Request, { params }: { params: Promise<{ number: string }> }) {
  return handler(async () => {
    authorizeRead(req, 'shipment.track') // public tracking for authed roles + guests
    const { number } = await params
    const awb = await db.awb.findUnique({
      where: { number: decodeURIComponent(number) },
      include: { statusEvents: { orderBy: { eventTime: 'asc' } } },
    })
    if (!awb) return fail('AWB not found', 404)
    return ok({
      awbNumber: awb.number,
      status: awb.status,
      events: awb.statusEvents,
    })
  })
}

/**
 * POST /api/awb/[number]/status · post a shipment status update.
 * Validates the transition against the state machine, emits the FSU message,
 * and queues arrival notifications when cargo reaches destination.
 */
export async function POST(req: Request, { params }: { params: Promise<{ number: string }> }) {
  return handler(async () => {
    authorize(req, 'awb.status') // P-04: FSU posting = GHA / airline staff only
    const { number } = await params
    const num = decodeURIComponent(number)
    const body = postSchema.parse(await req.json())

    // RECORD LOCK (CargoSpot behaviour): while user A has this AWB open
    // in edit mode, user B cannot post FSU statuses against it either.
    const caller = getCaller(req)
    await assertNotLockedByOther('AWB', num, { username: caller.username })

    if (!isValidStatus(body.status)) throw new Error(`Unknown FSU status code: ${body.status}`)
    const newStatus = body.status as ShipmentStatus

    const awb = await db.awb.findUnique({
      where: { number: num },
      include: { agent: { select: { code: true, email: true } }, uldAssignments: true },
    })
    if (!awb) return fail('AWB not found', 404)

    if (!canTransition(awb.status as ShipmentStatus, newStatus)) {
      return fail(`Invalid transition: ${awb.status} -> ${newStatus}. Allowed: ${await allowedFor(awb.status)}`, 409)
    }

    const eventTime = body.eventTime ? new Date(body.eventTime) : new Date()

    // build FSU message
    const fsu = buildFsuMessage({
      status: newStatus,
      awbNumber: awb.number,
      station: body.station,
      eventTime,
      flightNo: body.flightNo,
      remarks: body.remarks,
      pieces: body.pieces ?? awb.pieces,
      weightKg: body.weightKg ?? awb.grossWeightKg,
    })
    // protocol_mode (Admin → Protocol setting) decides the outbound channel
    const protocol = await getProtocolMode()
    const message = await db.messageLog.create({
      data: { direction: 'OUT', messageType: 'FSU', standard: 'CIMP', channel: channelFor(protocol), reference: awb.number, awbNumber: awb.number, status: 'SENT', content: fsu },
    })

    const event = await db.shipmentEvent.create({
      data: {
        awbId: awb.id,
        status: newStatus,
        station: body.station,
        eventTime,
        remarks: body.remarks,
        fsuMessageId: message.id,
      },
    })

    await db.awb.update({ where: { id: awb.id }, data: { status: newStatus } })

    // SHIPPER / CONSIGNEE STATUS MAIL — fires when the AWB has the
    // notification option enabled (editable on the AWB screen).
    queueStatusEmailsAsync({
      awbNumber: awb.number,
      status: newStatus,
      shipperEmail: awb.shipperEmail,
      consigneeEmail: awb.consigneeEmail,
      notifyShipper: awb.notifyShipper,
      notifyConsignee: awb.notifyConsignee,
      origin: awb.origin,
      destination: awb.destination,
      pieces: body.pieces ?? awb.pieces,
      weightKg: body.weightKg ?? awb.grossWeightKg,
      flightNo: body.flightNo ?? null,
      station: body.station,
      extra: body.remarks,
    })

    // ONE Record publishing runs AFTER the event row exists so the new
    // LogisticsEvent is part of the synced graph (never fails the FSU).
    if (wantsOneRecord(protocol)) {
      try {
        await syncAwbToOneRecord(awb.number, caller.username)
      } catch (e) {
        console.error('[onerecord] auto-publish failed for', awb.number, e)
      }
    }

    // destination arrival -> notify agent for consignee collection
    if (newStatus === 'NFD' || newStatus === 'RCF') {
      await queueNotification('ARRIVAL_NOTICE', awb.agent?.email ?? 'ops@skycargo.example', {
        awb: awb.number,
        consignee: awb.consigneeName,
        station: body.station,
        pieces: String(awb.pieces),
        weight: `${awb.grossWeightKg} kg`,
        status: statusLabel(newStatus),
      })
    }
    if (newStatus === 'OFLD') {
      await queueNotification('OFFLOAD_ALERT', 'ops@skycargo.example', {
        awb: awb.number,
        station: body.station,
        flight: body.flightNo ?? '-',
        remarks: body.remarks ?? '',
      })
    }

    return ok({ event, fsuMessage: fsu, newStatus }, 201)
  })
}

async function allowedFor(status: string): Promise<string> {
  const { nextStatuses } = await import('@/lib/cargo/state-machine')
  return nextStatuses(status as ShipmentStatus).join(', ')
}
