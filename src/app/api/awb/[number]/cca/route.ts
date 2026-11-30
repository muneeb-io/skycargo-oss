import { z } from 'zod'
import { db } from '@/lib/db'
import { handler, ok, authorize } from '@/lib/api'
import { buildFsuMessage } from '@/lib/cargo/cimp'
import { getProtocolMode, channelFor } from '@/lib/cargo/protocol'
import { calculateValuationCharge } from '@/lib/cargo/rating-engine'

const ccaSchema = z.object({
  pieces: z.number().int().positive().optional(),
  grossWeightKg: z.number().positive().optional(),
  chargeableWeightKg: z.number().positive().optional(),
  weightCharge: z.number().nonnegative().optional(),
  otherChargesDueAgent: z.number().nonnegative().optional(),
  otherChargesDueCarrier: z.number().nonnegative().optional(),
  consigneeName: z.string().optional(),
  handlingInfo: z.string().optional(),
  reason: z.string().min(3),
})

/**
 * POST /api/awb/[number]/cca · Cargo Charges/Correction Advice.
 * Amends AWB data after issuance and logs a CCA FSU + FMA message.
 */
export async function POST(req: Request, { params }: { params: Promise<{ number: string }> }) {
  return handler(async () => {
    authorize(req, 'awb.cca') // correction advice = airline staff/admin
    const { number } = await params
    const num = decodeURIComponent(number)
    const body = ccaSchema.parse(await req.json())

    const awb = await db.awb.findUnique({ where: { number: num } })
    if (!awb) throw new Error('AWB not found')
    if (awb.status === 'DLV') throw new Error('Cannot amend a delivered AWB')

    const before: Record<string, unknown> = {
      pieces: awb.pieces,
      grossWeightKg: awb.grossWeightKg,
      chargeableWeightKg: awb.chargeableWeightKg,
      weightCharge: awb.weightCharge,
      totalCharge: awb.totalCharge,
    }

    const data: Record<string, unknown> = { ccaCount: { increment: 1 } }
    if (body.pieces !== undefined) data.pieces = body.pieces
    if (body.grossWeightKg !== undefined) data.grossWeightKg = body.grossWeightKg
    if (body.chargeableWeightKg !== undefined) data.chargeableWeightKg = body.chargeableWeightKg
    if (body.weightCharge !== undefined) {
      data.weightCharge = body.weightCharge
      data.totalCharge =
        body.weightCharge + awb.valuationCharge + (body.otherChargesDueAgent ?? awb.otherChargesDueAgent) + awb.otherChargesDueCarrier
    }
    if (body.otherChargesDueAgent !== undefined) {
      data.otherChargesDueAgent = body.otherChargesDueAgent
      data.totalCharge = awb.weightCharge + awb.valuationCharge + body.otherChargesDueAgent + awb.otherChargesDueCarrier
    }
    if (body.consigneeName !== undefined) data.consigneeName = body.consigneeName
    if (body.handlingInfo !== undefined) data.handlingInfo = body.handlingInfo

    const updated = await db.awb.update({ where: { id: awb.id }, data })

    const after: Record<string, unknown> = {
      pieces: updated.pieces,
      grossWeightKg: updated.grossWeightKg,
      chargeableWeightKg: updated.chargeableWeightKg,
      weightCharge: updated.weightCharge,
      totalCharge: updated.totalCharge,
    }

    // CCA event + FMA-style message
    const fmaContent = [
      'FMA',
      `1CCA ${awb.airlinePrefix} OPS`,
      `2FMA/AWB ${awb.number}`,
      `3CCA/${awb.ccaCount + 1}`,
      `4REASON/${body.reason.toUpperCase().slice(0, 60)}`,
      `5BEFORE/${JSON.stringify(before)}`,
      `6AFTER/${JSON.stringify(after)}`,
    ].join('\n')

    await db.messageLog.create({
      data: { direction: 'OUT', messageType: 'FMA', standard: 'CIMP', channel: channelFor(await getProtocolMode()), reference: awb.number, awbNumber: awb.number, status: 'SENT', content: fmaContent },
    })
    await db.shipmentEvent.create({
      data: { awbId: awb.id, status: 'CCA', station: awb.origin, eventTime: new Date(), remarks: `CCA #${awb.ccaCount + 1}: ${body.reason}` },
    })

    return ok({ awb: updated, before, after, ccaNumber: awb.ccaCount + 1 })
  })
}
