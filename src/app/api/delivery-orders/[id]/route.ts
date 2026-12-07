import { db } from '@/lib/db'
import { handler, ok, authorizeRead, AppError } from '@/lib/api'

/**
 * GET /api/delivery-orders/[id] · single DO for the print pipeline
 * (PrintDocs "delivery-order") and the POD record display (ICHM Ch 19).
 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  return handler(async () => {
    const caller = authorizeRead(req, 'delivery.read')
    const { id } = await params
    const order = await db.deliveryOrder.findUnique({
      where: { id },
      include: { awb: { select: { number: true, pieces: true, agentId: true } } },
    })
    if (!order) throw new AppError('Delivery order not found', 404)
    // SECURITY FIX (AUDIT-R2-2.1): AGENT may only open DOs on its own AWBs (IDOR).
    if (caller.role === 'AGENT' && caller.participantId && order.awb.agentId !== caller.participantId) {
      throw new AppError('Forbidden: delivery order belongs to another participant', 403)
    }
    return ok({
      order: {
        ...order,
        awbNumber: order.awb.number,
        totalPieces: order.awb.pieces,
      },
    })
  })
}
