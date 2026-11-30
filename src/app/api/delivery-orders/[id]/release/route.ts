import { db } from '@/lib/db'
import { handler, ok, fail, authorize } from '@/lib/api'
import { buildFsuMessage } from '@/lib/cargo/cimp'
import { getProtocolMode, wantsOneRecord, channelFor, syncAwbToOneRecord } from '@/lib/cargo/protocol'
import { queueNotification } from '@/lib/notify'
import { canTransition, type ShipmentStatus } from '@/lib/cargo/state-machine'

/**
 * POST /api/delivery-orders/[id]/release · release cargo to the consignee,
 * post DLV status + FSU, notify the agent.
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  return handler(async () => {
    const caller = authorize(req, 'delivery.release') // P-05: controlled op
    const { id } = await params
    const body = await req.json().catch(() => ({}))
    const releasedBy = typeof (body as { releasedBy?: string }).releasedBy === 'string' ? (body as { releasedBy?: string }).releasedBy : 'warehouse'
    // ICHM Chapter 19 · POD capture: who physically received the freight,
    // on what ID, in which vehicle. Stored on the DO so the printed POD
    // and any later claim trace back to a real handover record.
    const pod = (body as { pod?: Record<string, unknown> }).pod ?? {}
    const str = (v: unknown, max: number) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null)
    // accept "CNIC 42101-1234567-8" shorthand as well as separate fields
    const idBoth = str(pod.idTypeAndNumber, 92)
    const idParts = idBoth ? idBoth.split(/\s+/) : []
    const podData = {
      podName: str(pod.name, 120),
      podIdType: str(pod.idType, 30) ?? (idParts.length > 1 ? idParts[0] : null),
      podIdNumber: str(pod.idNumber, 60) ?? (idParts.length > 1 ? idParts.slice(1).join(' ') : idParts[0] ?? null),
      podVehicle: str(pod.vehicle, 30),
      podSignatureRef: str(pod.signatureRef, 120),
      podRemarks: str(pod.remarks, 400),
      podCapturedAt: new Date(),
    }

    const deliveryOrder = await db.deliveryOrder.findUnique({
      where: { id },
      include: { awb: { include: { agent: { select: { code: true, email: true } } } } },
    })
    if (!deliveryOrder) return fail('Delivery order not found', 404)
    if (deliveryOrder.status === 'RELEASED') throw new Error('Delivery order already released')
    if (deliveryOrder.status === 'CANCELLED') throw new Error('Delivery order is cancelled')

    const awb = deliveryOrder.awb
    const updated = await db.deliveryOrder.update({
      where: { id },
      data: { status: 'RELEASED', releasedAt: new Date(), releasedBy, ...podData },
      include: { awb: { select: { number: true } } },
    })

    // if all pieces released -> DLV status + FSU
    // (P-15: only via a legal state-machine transition; otherwise status stays untouched)
    const allDos = await db.deliveryOrder.findMany({ where: { awbId: awb.id, status: 'RELEASED' } })
    const releasedPieces = allDos.reduce((s, d) => s + d.piecesReleased, 0)
    if (releasedPieces >= awb.pieces && awb.status !== 'DLV' && canTransition(awb.status as ShipmentStatus, 'DLV')) {
      const fsu = buildFsuMessage({
        status: 'DLV',
        awbNumber: awb.number,
        station: awb.destination,
        eventTime: new Date(),
        remarks: `DELIVERED AGAINST ${updated.doNumber}`,
        pieces: awb.pieces,
        weightKg: awb.grossWeightKg,
      })
      const message = await db.messageLog.create({
        data: { direction: 'OUT', messageType: 'FSU', standard: 'CIMP', channel: channelFor(await getProtocolMode()), reference: awb.number, awbNumber: awb.number, status: 'SENT', content: fsu },
      })
      await db.shipmentEvent.create({
        data: { awbId: awb.id, status: 'DLV', station: awb.destination, eventTime: new Date(), remarks: `Released via ${updated.doNumber}`, fsuMessageId: message.id },
      })
      await db.awb.update({ where: { id: awb.id }, data: { status: 'DLV' } })
      await db.booking.updateMany({ where: { awbId: awb.id }, data: { status: 'COMPLETED' } })
      if (wantsOneRecord(await getProtocolMode())) {
        try {
          await syncAwbToOneRecord(awb.number, caller.username)
        } catch (e) {
          console.error('[onerecord] auto-publish failed for', awb.number, e)
        }
      }
    }

    await queueNotification('DELIVERY_CONFIRMED', awb.agent?.email ?? 'ops@skycargo.example', {
      awb: awb.number,
      doNumber: updated.doNumber,
      consignee: updated.consigneeName,
      pieces: String(updated.piecesReleased),
      station: awb.destination,
    })

    return ok({ deliveryOrder: updated, allPiecesReleased: releasedPieces >= awb.pieces })
  })
}
