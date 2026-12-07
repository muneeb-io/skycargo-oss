import { z } from 'zod'
import { db } from '@/lib/db'
import { handler, ok, fail, authorize, authorizeRead } from '@/lib/api'
import { buildFhlMessage } from '@/lib/cargo/cimp'
import { getProtocolMode, channelFor } from '@/lib/cargo/protocol'

/** GET /api/house-awbs · list house AWBs (consolidations). */
export async function GET(req: Request) {
  return handler(async () => {
    const caller = authorizeRead(req, 'awb.read')
    // SECURITY FIX (AUDIT-R2-2.1): AGENT is own-scoped for AWB data · never
    // list consolidations across tenants (shipper/consignee PII leak).
    const houses = await db.houseAwb.findMany({
      where: caller.role === 'AGENT' && caller.participantId
        ? { masterAwb: { agentId: caller.participantId } }
        : {},
      include: { masterAwb: { select: { number: true, origin: true, destination: true } } },
      orderBy: { createdAt: 'desc' },
    })
    return ok({ houses })
  })
}

const createSchema = z.object({
  masterAwbNumber: z.string().min(11),
  number: z.string().min(5),
  forwarderCode: z.string().optional(),
  pieces: z.number().int().positive(),
  grossWeightKg: z.number().positive(),
  volumeM3: z.number().nonnegative().default(0),
  shipperName: z.string().default(''),
  consigneeName: z.string().default(''),
  commodityDescription: z.string().default(''),
  /** if true, emit an FHL message to the airline */
  sendFhl: z.boolean().default(true),
})

/**
 * POST /api/house-awbs · register a house AWB under a master (consolidation),
 * optionally emitting the FHL (house manifest) message.
 */
export async function POST(req: Request) {
  return handler(async () => {
    authorize(req, 'awb.create')
    const body = createSchema.parse(await req.json())
    const master = await db.awb.findUnique({ where: { number: body.masterAwbNumber } })
    if (!master) return fail('Master AWB not found', 404)

    const house = await db.houseAwb.create({
      data: {
        number: body.number,
        masterAwbId: master.id,
        forwarderCode: body.forwarderCode,
        pieces: body.pieces,
        grossWeightKg: body.grossWeightKg,
        volumeM3: body.volumeM3,
        shipperName: body.shipperName,
        consigneeName: body.consigneeName,
        commodityDescription: body.commodityDescription,
        status: 'CONSOLIDATED',
      },
    })

    let fhl: string | null = null
    if (body.sendFhl) {
      const houses = await db.houseAwb.findMany({ where: { masterAwbId: master.id } })
      fhl = buildFhlMessage({
        masterAwbNumber: master.number,
        origin: master.origin,
        destination: master.destination,
        houses: houses.map((h) => ({
          number: h.number,
          pieces: h.pieces,
          grossWeightKg: h.grossWeightKg,
          shipperName: h.shipperName,
          consigneeName: h.consigneeName,
        })),
      })
      await db.messageLog.create({
        data: { direction: 'OUT', messageType: 'FHL', standard: 'CIMP', channel: channelFor(await getProtocolMode()), reference: master.number, awbNumber: master.number, status: 'SENT', content: fhl },
      })
    }

    return ok({ house, fhl }, 201)
  })
}
