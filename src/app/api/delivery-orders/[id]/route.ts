import { db } from '@/lib/db'
import { handler, ok, authorizeRead, AppError } from '@/lib/api'

/**
 * GET /api/delivery-orders/[id] · single DO for the print pipeline
 * (PrintDocs "delivery-order") and the POD record display (ICHM Ch 19).
 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  return handler(async () => {
    authorizeRead(req, 'delivery.read')
    const { id } = await params
    const order = await db.deliveryOrder.findUnique({
      where: { id },
      include: { awb: { select: { number: true, pieces: true } } },
    })
    if (!order) throw new AppError('Delivery order not found', 404)
    return ok({
      order: {
        ...order,
        awbNumber: order.awb.number,
        totalPieces: order.awb.pieces,
      },
    })
  })
}
