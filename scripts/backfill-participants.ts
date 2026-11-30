// Backfill legacy client-master fields on the LIVE database (the DB is
// already seeded, seed.ts only fills empty DBs). Idempotent: only fills
// fields that are still empty, never overwrites operator-entered data.
// CASS numbering (user spec): 7-digit CASS ID + 4-digit branch code in
// front. Dummy-but-format-real values for the seeded demo agents.
import { PrismaClient } from '@prisma/client'
const db = new PrismaClient()

const BACKFILL: Record<string, Record<string, unknown>> = {
  'AG-7842': {
    cassId: '1145678', branchCode: '4021', misCode: 'LHE-AN-01', zip: '54000',
    fax: '+92 42 111 223', accountNo: 'ACC-102938', vatNo: 'PK-3298-7',
    taxNo: '1234567-8', iataCommissionPct: 5, currency: 'USD', invoiceDueDays: 30,
    billingAgent: 'Al-Noor Head Office', signedEdiAgreement: true,
  },
  'AG-9121': {
    cassId: '2098113', branchCode: '4002', misCode: 'KHI-FT-02', zip: '75700',
    iataCommissionPct: 5, currency: 'PKR', invoiceDueDays: 21, importAgent: true,
  },
  'AG-3390': {
    iataCommissionPct: 3, currency: 'USD', invoiceDueDays: 45, signedEdiAgreement: true,
  },
}

for (const [code, data] of Object.entries(BACKFILL)) {
  const p = await db.participant.findUnique({ where: { code } })
  if (!p) { console.log(`skip ${code}: not found`); continue }
  // only set fields that are at their default/empty · never clobber real data
  const patch: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(data)) {
    const cur = (p as Record<string, unknown>)[k]
    if (cur === null || cur === undefined || cur === '' || (typeof cur === 'number' && cur === 0 && k !== 'creditLimit')) {
      patch[k] = v
    }
  }
  if (Object.keys(patch).length === 0) { console.log(`skip ${code}: nothing to fill`); continue }
  await db.participant.update({ where: { code }, data: patch })
  console.log(`backfilled ${code}:`, Object.keys(patch).join(', '))
}
await db.$disconnect()
