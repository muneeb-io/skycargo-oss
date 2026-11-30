/**
 * Export Acceptance demo seed · adds 3 BKD AWBs to the acceptance queue.
 * Mirrors POST /api/awb issuance: stock serial consumption (optimistic lock),
 * rating left at demo zeros, FWB message + BKD ShipmentEvent per AWB.
 * Idempotent: skips AWBs that already exist.
 */
import { PrismaClient } from '@prisma/client'
import { buildAwbNumber } from '../src/lib/cargo/awb'
import { buildFwbMessage } from '../src/lib/cargo/cimp'

const db = new PrismaClient()

interface DemoAwb {
  serial: string
  origin: string
  destination: string
  pieces: number
  weightKg: number
  volumeM3: number
  commodity: string
  shc: string
  shipper: string
  consignee: string
  agentCode: string
}

const DEMOS: DemoAwb[] = [
  { serial: '4560020', origin: 'LHE', destination: 'DXB', pieces: 14, weightKg: 630, volumeM3: 2.4, commodity: 'PER', shc: 'PER', shipper: 'Fresh Farms Pakistan', consignee: 'Emirates Fresh Trading', agentCode: 'AG-9121' },
  { serial: '4560021', origin: 'LHE', destination: 'FRA', pieces: 6, weightKg: 210, volumeM3: 1.1, commodity: 'GEN', shc: '', shipper: 'Textile Exports Ltd', consignee: 'Frankfurt Textile GmbH', agentCode: 'AG-7842' },
  { serial: '4560022', origin: 'LHE', destination: 'SIN', pieces: 25, weightKg: 1250, volumeM3: 5.8, commodity: 'GEN', shc: 'BIG', shipper: 'Pak Machinery Corp', consignee: 'Sinagpore Trading Pte', agentCode: 'AG-9121' },
]

async function main() {
  const stock = await db.awbStock.findFirst({ where: { status: { in: ['IN_STOCK', 'IN_USE'] } }, orderBy: { createdAt: 'asc' } })
  if (!stock) throw new Error('no AWB stock available')

  const agents = await db.participant.findMany({ select: { id: true, code: true } })
  const agentByCode = new Map(agents.map((a) => [a.code, a.id]))

  for (const d of DEMOS) {
    const parts = buildAwbNumber(stock.prefix, d.serial)
    const exists = await db.awb.findUnique({ where: { number: parts.number }, select: { id: true } })
    if (exists) {
      console.log(`skip ${parts.number} (already issued)`)
      continue
    }
    // consume the serial from stock (optimistic lock, same pattern as the API)
    const claimed = await db.awbStock.updateMany({
      where: { id: stock.id, nextSerial: d.serial },
      data: { nextSerial: String(Number(d.serial) + 1), status: 'IN_USE' },
    })
    if (claimed.count !== 1) {
      console.log(`skip ${parts.number} (stock serial ${d.serial} already consumed)`)
      continue
    }
    const awb = await db.awb.create({
      data: {
        number: parts.number,
        airlinePrefix: parts.prefix,
        serialNumber: parts.serial,
        checkDigit: parts.checkDigit,
        origin: d.origin,
        destination: d.destination,
        agentId: agentByCode.get(d.agentCode) ?? null,
        shipperName: d.shipper,
        consigneeName: d.consignee,
        pieces: d.pieces,
        grossWeightKg: d.weightKg,
        volumeM3: d.volumeM3,
        chargeableWeightKg: Math.max(d.weightKg, (d.volumeM3 * 1000) / 6),
        volumetricWeightKg: (d.volumeM3 * 1000) / 6,
        commodityCode: d.commodity,
        specialHandlingCodes: d.shc,
        status: 'BKD',
        eAwb: true,
        paymentTerms: 'PREPAID',
        currency: 'USD',
      },
    })
    const fwb = buildFwbMessage({
      awbNumber: parts.number,
      origin: d.origin,
      destination: d.destination,
      shipper: { name: d.shipper },
      consignee: { name: d.consignee },
      pieces: d.pieces,
      grossWeightKg: d.weightKg,
      chargeableWeightKg: awb.chargeableWeightKg,
      commodityCode: d.commodity,
      commodityDescription: d.commodity === 'PER' ? 'PERISHABLE FRESH PRODUCE' : 'GENERAL CARGO',
      paymentTerms: 'PREPAID',
      currency: 'USD',
      weightCharge: 0,
    })
    await db.messageLog.create({
      data: { direction: 'OUT', messageType: 'FWB', standard: 'CIMP', channel: 'SITA', reference: parts.number, awbNumber: parts.number, status: 'SENT', content: fwb },
    })
    await db.shipmentEvent.create({
      data: { awbId: awb.id, status: 'BKD', station: d.origin, eventTime: new Date(), remarks: 'AWB issued, shipment booked (demo seed)' },
    })
    console.log(`seeded ${parts.number} ${d.origin}->${d.destination} ${d.pieces}p/${d.weightKg}kg`)
  }
}

main().finally(() => process.exit(0))
