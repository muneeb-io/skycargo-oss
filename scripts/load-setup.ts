// One-time load-test data setup (run with server STOPPED to avoid cross-process locks)
process.env.DATABASE_URL = 'file:/home/z/my-project/db/custom.db?connection_limit=2&socket_timeout=30'
const { PrismaClient } = await import('@prisma/client')
const prisma = new PrismaClient()

for (let i = 0; i < 8; i++) {
  const serial = String(7700000 + i)
  const num = `555-${serial}${Number(serial) % 7}`
  const existing = await prisma.awb.findUnique({ where: { number: num } })
  if (!existing) {
    await prisma.awb.create({
      data: {
        number: num, airlinePrefix: '555', serialNumber: serial, checkDigit: Number(serial) % 7,
        origin: 'LHE', destination: 'JED', pieces: 2, grossWeightKg: 60, volumeM3: 0.3,
        chargeableWeightKg: 60, status: 'RCS',
      },
    })
    console.log('created', num)
  }
}
await prisma.awb.updateMany({ where: { number: { startsWith: '555-770000' } }, data: { status: 'RCS' } })
const cnt = await prisma.awb.count({ where: { number: { startsWith: '555-770000' } } })
console.log('load AWB pool:', cnt)
await prisma.$disconnect()
