// ============================================================
// Integration test fixture — resets the test DB and seeds the
// minimum master data needed by API route tests.
// Run `bunx prisma db push` against the test DB before use
// (done by tests/run.sh).
// ============================================================
import { db } from '../../src/lib/db'
import { buildAwbNumber } from '../../src/lib/cargo/awb'
import { hashPassword } from '../../src/lib/auth'

export async function resetDb() {
  // child-most first (FK order) — kept in sync with the FK map:
  //   Participant <- [User, Booking, ContractRate, Allotment, NonCassInvoice,
  //                   GeneralInvoice(+Line), CashReceipt]
  //   User <- [UserDuty, UserStation]
  //   Awb <- [Booking, AwbLine, OtherCharge, Cca, UldAssignment, Claim,
  //           ShipmentEvent, Discrepancy, DeliveryOrder, HouseAwb]
  //   Flight <- [Booking, UldAssignment, Notoc, Manifest, UpuDispatch]
  //   Schedule <- [Flight] · Uld <- [UldAssignment] · UpuDispatch <- [UpuMailItem]
  await db.editLock.deleteMany()
  await db.claim.deleteMany()
  await db.deliveryOrder.deleteMany()
  await db.discrepancy.deleteMany()
  await db.shipmentEvent.deleteMany()
  await db.messageLog.deleteMany()
  await db.emailNotification.deleteMany()
  await db.cca.deleteMany()
  await db.awbLine.deleteMany()
  await db.otherCharge.deleteMany()
  await db.houseAwb.deleteMany()
  await db.notoc.deleteMany()
  await db.manifest.deleteMany()
  await db.uldAssignment.deleteMany()
  await db.upuMailItem.deleteMany()
  await db.upuDispatch.deleteMany()
  await db.uld.deleteMany()
  await db.booking.deleteMany()
  await db.awb.deleteMany()
  await db.awbStock.deleteMany()
  await db.flight.deleteMany()
  await db.schedule.deleteMany()
  await db.allotment.deleteMany()
  await db.embargo.deleteMany()
  await db.contractRate.deleteMany()
  await db.rate.deleteMany()
  await db.cashReceipt.deleteMany()
  await db.generalInvoiceLine.deleteMany()
  await db.generalInvoice.deleteMany()
  await db.nonCassInvoice.deleteMany()
  await db.ichSettlement.deleteMany()
  await db.cassFile.deleteMany()
  await db.printLog.deleteMany()
  await db.oneRecordObject.deleteMany()
  await db.placiSubmission.deleteMany()
  await db.notificationTemplate.deleteMany()
  await db.setting.deleteMany()
  await db.pagePresence.deleteMany()
  await db.pageVisit.deleteMany()
  await db.userPreference.deleteMany()
  await db.userDuty.deleteMany()
  await db.userStation.deleteMany()
  await db.groupDutyMember.deleteMany()
  await db.dutyCode.deleteMany()
  await db.auditLog.deleteMany()
  await db.user.deleteMany()
  await db.participant.deleteMany()
  await db.aircraftProfilePosition.deleteMany()
  await db.aircraftProfile.deleteMany()
  await db.aircraftType.deleteMany()
  await db.airport.deleteMany()
  await db.odlnLimit.deleteMany()
  await db.iataManual.deleteMany()
  await db.counter.deleteMany()
}

export async function seedFixture() {
  const now = new Date()
  const yearLater = new Date(Date.now() + 365 * 24 * 3600 * 1000)

  for (const [iata, name, city, country] of [
    ['LHE', 'Allama Iqbal Intl', 'Lahore', 'PK'],
    ['JED', 'King Abdulaziz Intl', 'Jeddah', 'SA'],
    ['DXB', 'Dubai Intl', 'Dubai', 'AE'],
    ['KHI', 'Jinnah Intl', 'Karachi', 'PK'],
    ['ISB', 'Islamabad Intl', 'Islamabad', 'PK'],
  ] as const) {
    await db.airport.create({ data: { iata, name, city, country } })
  }

  const acType = await db.aircraftType.create({
    data: { code: 'B738F', name: 'Boeing 737-800BCF Freighter', maxPayloadKg: 23000, maxVolumeM3: 110, uldPositions: 18, allowedUldTypes: '["AKE","PMC","PAG"]' },
  })

  const agent1 = await db.participant.create({
    data: { code: 'AG-7842', name: 'Al-Noor Cargo Services', type: 'AGENT', email: 'imran@alnoorcargo.pk', cassAgent: true, creditLimit: 50000, loyaltyScore: 88 },
  })
  const agent2 = await db.participant.create({
    data: { code: 'AG-9121', name: 'FastTrack Logistics', type: 'AGENT', email: 'sana@fasttracklogistics.com', cassAgent: true, creditLimit: 30000, loyaltyScore: 74 },
  })

  await db.user.createMany({
    data: [
      { username: 'admin', name: 'System Administrator', role: 'ADMIN', passwordHash: hashPassword('demo123') },
      { username: 'ops.lhe', name: 'Cargo Ops LHE', role: 'AIRLINE_STAFF', passwordHash: hashPassword('demo123') },
      { username: 'agent.alnoor', name: 'Imran (Al-Noor)', role: 'AGENT', participantId: agent1.id, passwordHash: hashPassword('demo123') },
      { username: 'gha.lhe', name: 'Rashid (GHA)', role: 'GHA', passwordHash: hashPassword('demo123') },
    ],
  })

  // tariff
  const rateRows = [
    { rateType: 'M', weightBreakKg: null as number | null, rate: 40 },
    { rateType: 'N', weightBreakKg: null as number | null, rate: 3.5 },
    { rateType: 'Q', weightBreakKg: 45, rate: 2.9 },
    { rateType: 'Q', weightBreakKg: 100, rate: 2.4 },
    { rateType: 'Q', weightBreakKg: 250, rate: 2.1 },
    { rateType: 'Q', weightBreakKg: 500, rate: 1.9 },
    { rateType: 'Q', weightBreakKg: 1000, rate: 1.75 },
  ]
  for (const r of rateRows) {
    await db.rate.create({
      data: { origin: '*', destination: '*', commodityCode: 'GEN', rateType: r.rateType, weightBreakKg: r.weightBreakKg, rate: r.rate, currency: 'USD', validFrom: new Date(now.getTime() - 3600_000), validTo: yearLater },
    })
  }

  // AWB stock — 50k serials from 2000000
  await db.awbStock.create({
    data: { prefix: '555', rangeStart: '2000000', rangeEnd: '2049999', nextSerial: '2000000', status: 'IN_STOCK' },
  })

  // flights
  const makeFlight = (flightNo: string, stdOffsetH: number, payloadKg: number) =>
    db.flight.create({
      data: {
        flightNo,
        origin: 'LHE',
        destination: 'JED',
        std: new Date(now.getTime() + stdOffsetH * 3600_000),
        sta: new Date(now.getTime() + (stdOffsetH + 4) * 3600_000),
        aircraftTypeCode: 'B738F',
        status: 'SCHEDULED',
        maxPayloadKg: payloadKg,
        maxVolumeM3: 110,
        uldPositions: 18,
      },
    })
  const flight1 = await makeFlight('SQX9001', 48, 23000)
  const flight2 = await makeFlight('SQX9002', 72, 23000)
  const smallFlight = await makeFlight('SQX9003', 96, 100) // tiny payload for capacity tests

  await db.notificationTemplate.createMany({
    data: [
      { code: 'BOOKING_CONFIRMED', subject: 'Booking {{reference}} confirmed', body: 'Dear {{agent}}, booking {{reference}} confirmed for {{pieces}} pcs / {{weight}}.' },
      { code: 'ARRIVAL_NOTICE', subject: 'Shipment {{awb}} arrived at {{station}}', body: 'Consignee {{consignee}}: shipment {{awb}} ready for collection ({{status}}).' },
      { code: 'DELIVERY_CONFIRMED', subject: 'Delivery {{doNumber}} confirmed', body: 'AWB {{awb}}: {{pieces}} pcs released to {{consignee}}.' },
      { code: 'OFFLOAD_ALERT', subject: 'Offload alert {{awb}}', body: 'AWB {{awb}} offloaded at {{station}} from {{flight}}: {{remarks}}' },
    ],
  })

  return { agent1, agent2, flight1, flight2, smallFlight, acType }
}

/** Build a Request with JSON body + headers. */
export function jsonReq(url: string, method: string, body?: unknown, headers: Record<string, string> = {}): Request {
  return new Request(`http://test.local${url}`, {
    method,
    headers: { 'content-type': 'application/json', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
}

export const DEMO_HEADERS: Record<string, Record<string, string>> = {
  admin: { 'x-user-role': 'ADMIN', 'x-username': 'admin' },
  staff: { 'x-user-role': 'AIRLINE_STAFF', 'x-username': 'ops.lhe', 'x-station': 'LHE' },
  staffB: { 'x-user-role': 'AIRLINE_STAFF', 'x-username': 'ops.khi', 'x-station': 'KHI' },
  gha: { 'x-user-role': 'GHA', 'x-username': 'gha.lhe' },
  agent1: { 'x-user-role': 'AGENT', 'x-username': 'agent.alnoor', 'x-participant-id': 'AG-7842' },
  agent2: { 'x-user-role': 'AGENT', 'x-username': 'agent.fasttrack', 'x-participant-id': 'AG-9121' },
  none: {},
}

export { buildAwbNumber }
