import { z } from 'zod'
import { db } from '@/lib/db'
import { handler, ok, fail, authorize, authorizeRead } from '@/lib/api'
import { deliveryRef } from '@/lib/cargo/constants'
import { nextSeq, createWithUniqueRef } from '@/lib/refs'

/** GET /api/delivery-orders · list. */
export async function GET(req: Request) {
  return handler(async () => {
    authorizeRead(req, 'delivery.read')
    const deliveryOrders = await db.deliveryOrder.findMany({
      include: { awb: { select: { number: true, destination: true, pieces: true, status: true } } },
      orderBy: { createdAt: 'desc' },
    })
    return ok({ deliveryOrders })
  })
}

const createSchema = z.object({
  awbNumber: z.string().min(11),
  consigneeName: z.string().min(2),
  consigneeCode: z.string().optional(),
  piecesReleased: z.number().int().positive(),
  warehouseCharges: z.number().nonnegative().default(0),
  remarks: z.string().optional(),
})

/** POST /api/delivery-orders · create delivery order (cargo must be at destination). */
export async function POST(req: Request) {
  return handler(async () => {
    authorize(req, 'delivery.create')
    const body = createSchema.parse(await req.json())
    const awb = await db.awb.findUnique({
      where: { number: body.awbNumber },
      include: { deliveryOrders: true },
    })
    if (!awb) return fail('AWB not found', 404)
    if (!['RCF', 'NFD'].includes(awb.status)) {
      throw new Error(`Cargo not ready for delivery: AWB status is ${awb.status} (needs RCF or NFD)`)
    }
    const alreadyReleased = awb.deliveryOrders.reduce((s, d) => s + d.piecesReleased, 0)
    if (alreadyReleased + body.piecesReleased > awb.pieces) {
      throw new Error(`Only ${awb.pieces - alreadyReleased} of ${awb.pieces} pieces remain to be released`)
    }

    const isPartial = alreadyReleased + body.piecesReleased < awb.pieces
    const deliveryOrder = await createWithUniqueRef(
      () => nextSeq(db, 'delivery_order'),
      (seq) => deliveryRef(seq),
      (doNumber) =>
        db.deliveryOrder.create({
          data: {
            doNumber,
            awbId: awb.id,
            consigneeName: body.consigneeName,
            consigneeCode: body.consigneeCode,
            piecesReleased: body.piecesReleased,
            isPartial,
            warehouseCharges: body.warehouseCharges,
            chargesCollected: awb.paymentTerms === 'COLLECT' ? awb.totalCharge : 0,
            status: 'PENDING',
            remarks: body.remarks,
          },
          include: { awb: { select: { number: true } } },
        }),
    )
    return ok({ deliveryOrder }, 201)
  })
}
