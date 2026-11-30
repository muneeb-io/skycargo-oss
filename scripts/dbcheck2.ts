import { PrismaClient } from '@prisma/client'
const db = new PrismaClient()
async function main() {
  const airports = await db.airport.findMany({ select: { iata: true, name: true, city: true } })
  console.log('Airports:', JSON.stringify(airports))
  const stock = await db.awbStock.findMany({ select: { prefix: true, nextSerial: true, rangeStart: true, rangeEnd: true, status: true } })
  console.log('Stock:', JSON.stringify(stock))
}
main().finally(() => process.exit(0))
