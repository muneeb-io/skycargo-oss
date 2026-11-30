// Smoke-test data setup: link the seeded DGR AWB to a confirmed booking on
// flight SQX101 so the NOTOC print has a real DGR line to render.
// Run: bun scripts/seed-dgr-booking.ts
import { PrismaClient } from '@prisma/client'

const db = new PrismaClient()
async function main() {
  const awb = await db.awb.findFirst({
    where: { isDgr: true },
    select: { id: true, number: true, origin: true, destination: true, pieces: true, grossWeightKg: true, volumeM3: true, commodityCode: true, agentId: true, dgrDetails: true },
  })
  if (!awb) throw new Error('No DGR AWB found in DB')
  const flight = await db.flight.findFirst({ where: { flightNo: 'SQX101' }, orderBy: { std: 'desc' }, select: { id: true, flightNo: true } })
  if (!flight) throw new Error('No SQX101 flight found')
  const participant = await db.participant.findFirst({ where: { type: 'AGENT' }, select: { id: true, name: true } })
  if (!participant) throw new Error('No AGENT participant found')

  const existing = await db.booking.findUnique({ where: { reference: 'SRN-DGR-TEST1' } })
  if (existing) { console.log('booking already exists:', existing.id); return }
  const b = await db.booking.create({
    data: {
      reference: 'SRN-DGR-TEST1',
      participantId: awb.agentId ?? participant.id,
      flightId: flight.id,
      origin: awb.origin, destination: awb.destination,
      pieces: awb.pieces, grossWeightKg: awb.grossWeightKg, volumeM3: awb.volumeM3,
      commodityCode: awb.commodityCode, commodityDescription: 'Paint, flammable liquid',
      status: 'CONFIRMED',
      awbId: awb.id,
      isDgr: true,
      dgrDetails: awb.dgrDetails,
      createdBy: 'ops.lhe',
    },
  })
  console.log('booking created:', b.id, b.reference, '→ flight', flight.flightNo, '· awb', awb.number)
}
main().finally(() => db.$disconnect())
