// Live-DB demo state for the Import Check + General Invoice features.
// Idempotent: only patches rows when the demo state is missing.
import { PrismaClient } from '@prisma/client'

const db = new PrismaClient()

async function main() {
  // 1. an ARRIVED flight with ULD assignments -> import-check candidate
  const flights = await db.flight.findMany({
    where: { status: { in: ['DEPARTED', 'ARRIVED'] } },
    include: { uldAssignments: { include: { awb: true } } },
    orderBy: { std: 'asc' },
  })
  let target = flights.find((f) => f.uldAssignments.length > 0 && f.uldAssignments.some((a) => a.importStatus === 'OPEN' && a.awbId))
  if (!target) {
    // promote the flight that holds ULD assignments
    const withUlds = await db.flight.findFirst({ where: { uldAssignments: { some: { awbId: { not: null } } } }, orderBy: { std: 'asc' } })
    if (!withUlds) {
      console.log('NO-FLIGHT-WITH-ULDS: nothing to promote')
    } else {
      target = await db.flight.update({ where: { id: withUlds.id }, data: { status: 'ARRIVED' }, include: { uldAssignments: { include: { awb: true } } } })
      console.log(`promoted flight ${target.flightNo} -> ARRIVED`)
    }
  }
  if (target) {
    const open = target.uldAssignments.filter((a) => a.importStatus === 'OPEN' && a.awbId)
    // first OPEN row pre-marked RECEIVED so the screen shows both states
    if (open.length >= 2) {
      const a = open[0]
      await db.uldAssignment.update({
        where: { id: a.id },
        data: { receivedPieces: a.pieces, receivedWeightKg: a.weightKg, receivedAt: new Date(), receivedBy: 'gha.lhe', importStatus: 'RECEIVED' },
      })
      console.log(`pre-received assignment ${a.id} (${a.awb?.number})`)
    }
    console.log(`import-check target: ${target.flightNo} ${target.origin}-${target.destination} · open rows: ${open.length}`)
  }

  // 2. sample general invoice (PKR, lines incl. a discount calc sign)
  const existing = await db.generalInvoice.findFirst()
  if (!existing) {
    const agent = await db.participant.findFirst({ where: { type: 'AGENT' } })
    const awb = await db.awb.findFirst({ orderBy: { createdAt: 'asc' } })
    if (agent) {
      const seq = await db.counter.upsert({ where: { name: 'generalInvoice' }, update: { value: { increment: 1 } }, create: { name: 'generalInvoice', value: 1 } })
      const invoiceNo = `GI-${new Date().getFullYear()}-${String(seq.value).padStart(5, '0')}`
      await db.generalInvoice.create({
        data: {
          invoiceNo,
          station: 'LHE',
          currency: 'PKR',
          invoiceType: 'WAREHOUSE',
          invoiceDate: new Date(),
          dueDate: new Date(Date.now() + 14 * 86400000),
          participantId: agent.id,
          awbNumber: awb?.number ?? null,
          customerRef: 'DOM CRC 2026',
          invoiceTo: agent.name,
          taxPct: 5,
          office: 'HO',
          remarks: 'Import warehouse handling + documentation',
          lines: {
            create: [
              { product: 'WHC', description: `Warehouse handling import · ${awb?.pieces ?? 0} pcs`, quantity: 1, unitPrice: 4500, amount: 4500, calcSign: '+', taxPct: 0, seq: 0 },
              { product: 'DOC', description: 'Documentation & AWB fee', quantity: 1, unitPrice: 500, amount: 500, calcSign: '+', taxPct: 0, seq: 1 },
              { product: 'STC', description: 'Storage days 2-3', quantity: 2, unitPrice: 750, amount: 1500, calcSign: '+', taxPct: 0, seq: 2 },
              { product: 'DISC', description: 'Loyalty discount', quantity: 1, unitPrice: 500, amount: 500, calcSign: '-', taxPct: 0, seq: 3 },
            ],
          },
        },
      })
      console.log(`created sample invoice ${invoiceNo}`)
    }
  } else {
    console.log(`invoice already present: ${existing.invoiceNo}`)
  }
  process.exit(0)
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
