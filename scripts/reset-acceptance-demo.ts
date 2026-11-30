/**
 * Reset the acceptance-demo AWBs to BKD after API testing.
 * Keeps the issuance (FWB message) history but removes the test
 * FOH/RCS events, FSU messages, accepted-* stamps and received
 * quantities, so the Export Acceptance queue shows a healthy
 * BKD/FOH/RCS mix for manual walkthroughs.
 */
import { PrismaClient } from '@prisma/client'

const db = new PrismaClient()

const RESET_NUMBERS = ['555-45600203', '555-45600214', '555-45600225', '555-45600170']

async function main() {
  for (const number of RESET_NUMBERS) {
    const awb = await db.awb.findUnique({ where: { number }, select: { id: true } })
    if (!awb) { console.log(`skip ${number} (missing)`); continue }
    await db.shipmentEvent.deleteMany({ where: { awbId: awb.id, status: { in: ['FOH', 'RCS'] } } })
    await db.messageLog.deleteMany({ where: { awbNumber: number, messageType: 'FSU' } })
    await db.discrepancy.deleteMany({ where: { awbId: awb.id } })
    await db.awb.update({
      where: { id: awb.id },
      data: {
        status: 'BKD',
        acceptedAt: null, acceptedBy: null, acceptedLocation: null,
        rcvPieces: null, rcvWeightKg: null, rcvVolumeM3: null, slacPieces: null,
        xrayDone: false, dgrChecked: false, securityStatus: null, unCount: null,
      },
    })
    console.log(`reset ${number} -> BKD`)
  }
}

main().finally(() => process.exit(0))
