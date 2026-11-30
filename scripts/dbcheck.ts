import { PrismaClient } from '@prisma/client'
const db = new PrismaClient()
async function main() {
  const byStatus = await db.awb.groupBy({ by: ['status'], _count: true })
  console.log('AWB by status:', JSON.stringify(byStatus))
  const bookings = await db.booking.findMany({ take: 5, select: { id: true, reference: true, status: true, awbId: true } })
  console.log('Bookings sample:', JSON.stringify(bookings))
  const awbs = await db.awb.findMany({ take: 6, select: { number: true, status: true, origin: true, destination: true, pieces: true, grossWeightKg: true, agent: { select: { name: true } } } })
  console.log('AWBs sample:', JSON.stringify(awbs))
  const flights = await db.flight.findMany({ take: 4, select: { id: true, flightNo: true, std: true, origin: true, destination: true } })
  console.log('Flights sample:', JSON.stringify(flights))
}
main().finally(() => process.exit(0))
