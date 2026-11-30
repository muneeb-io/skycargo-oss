/* Quick audit-log check for Participant entity (Task A verification). */
import { PrismaClient } from '@prisma/client'

const db = new PrismaClient()

async function main() {
  const rows = await db.auditLog.findMany({
    where: { entity: 'Participant' },
    orderBy: { createdAt: 'desc' },
    take: 3,
  })
  rows.forEach((r) => console.log(r.action, '|', r.entityId, '|', r.userId, '|', r.detail.slice(0, 160)))
  if (rows.length === 0) console.log('NO PARTICIPANT AUDIT ROWS FOUND')
}

main().finally(() => db.$disconnect())
