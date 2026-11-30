import { z } from 'zod'
import { db } from '@/lib/db'
import { handler, ok, authorize, AppError } from '@/lib/api'

/**
 * /api/ulds/[id]/shipments/[shipmentId]
 * - PATCH · ramp-delivery handover toggle (rampDelivery flag + optional
 *   load position). Used while the ULD is at the ramp/warehouse.
 * - DELETE · detach the AWB from the ULD (rebuild decision). If the ULD ends
 *   up empty it returns to the free pool; a ULD still planned on a flight
 *   stays IN_USE — the load plan must be released/offloaded separately, an
 *   explicit operator action, never a silent side effect of a detach.
 */

const patchSchema = z.object({
  rampDelivery: z.boolean().optional(),
  position: z.string().max(6).optional(),
})

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string; shipmentId: string }> }) {
  return handler(async () => {
    const caller = authorize(req, 'uld.manage') // P-20
    const { id, shipmentId } = await params
    const body = patchSchema.parse(await req.json())

    const shipment = await db.uldAssignment.findUnique({ where: { id: shipmentId } })
    if (!shipment || shipment.uldId !== id) throw new AppError('Shipment not found on this ULD', 404)

    const updated = await db.uldAssignment.update({
      where: { id: shipmentId },
      data: {
        ...(body.rampDelivery !== undefined ? { rampDelivery: body.rampDelivery } : {}),
        ...(body.position !== undefined ? { position: body.position || null } : {}),
      },
      include: {
        awb: { select: { number: true, origin: true, destination: true, specialHandlingCodes: true } },
        flight: { select: { flightNo: true, origin: true, destination: true, std: true, status: true } },
      },
    })

    await db.auditLog.create({
      data: {
        userId: caller.username ?? 'admin',
        action: 'ULD.SHIPMENT.UPDATE',
        entity: 'Uld',
        entityId: shipmentId,
        detail: JSON.stringify({ rampDelivery: body.rampDelivery, position: body.position }),
      },
    })
    return ok({ shipment: updated })
  })
}

export async function DELETE(req: Request, { params }: { params: Promise<{ id: string; shipmentId: string }> }) {
  return handler(async () => {
    const caller = authorize(req, 'uld.manage') // P-20
    const { id, shipmentId } = await params

    const shipment = await db.uldAssignment.findUnique({
      where: { id: shipmentId },
      include: { awb: { select: { number: true } } },
    })
    if (!shipment || shipment.uldId !== id) throw new AppError('Shipment not found on this ULD', 404)

    await db.uldAssignment.delete({ where: { id: shipmentId } })

    const remaining = await db.uldAssignment.count({ where: { uldId: id } })
    if (remaining === 0) {
      await db.uld.update({ where: { id }, data: { status: 'AVAILABLE' } })
    }

    await db.auditLog.create({
      data: {
        userId: caller.username ?? 'admin',
        action: 'ULD.SHIPMENT.REMOVE',
        entity: 'Uld',
        entityId: shipment.awb?.number ?? shipmentId,
        detail: JSON.stringify({ awb: shipment.awb?.number, pieces: shipment.pieces, weightKg: shipment.weightKg, remainingOnUld: remaining }),
      },
    })
    return ok({ removed: true, remaining })
  })
}
