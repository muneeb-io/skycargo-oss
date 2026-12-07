/**
 * Seed script · realistic demo dataset for the Air Cargo Management System.
 * Run: bun prisma/seed.ts
 *
 * Uses the real core engines (SSIM parser, AWB numbering, rating engine,
 * C-IMP builders) so seeded data matches production behaviour exactly.
 */
import { PrismaClient } from '@prisma/client'
import { parseSsim, expandScheduleToFlights } from '../src/lib/cargo/ssim-parser'
import { buildAwbNumber } from '../src/lib/cargo/awb'
import { calculateChargeableWeight, rateShipment, type RateEntry } from '../src/lib/cargo/rating-engine'
import { buildFsuMessage, buildFwbMessage, buildFhlMessage } from '../src/lib/cargo/cimp'
import { bookingRef, discrepancyRef, deliveryRef, claimRef, CARRIER } from '../src/lib/cargo/constants'
import { hashPassword } from '../src/lib/auth'
import { buildAwbGraph } from '../src/lib/cargo/onerecord'
import { composeSubmission, assessRisk, type PlaciProgramId } from '../src/lib/cargo/placi'
import { awbToCassRow, cassTotals, renderCassFile } from '../src/lib/cargo/billing'

const db = new PrismaClient()

function daysAgo(n: number, h = 9): Date {
  const d = new Date()
  d.setDate(d.getDate() - n)
  d.setHours(h, 0, 0, 0)
  return d
}
function daysAhead(n: number, h = 9): Date {
  return daysAgo(-n, h)
}

async function main() {
  console.log(`Seeding ${CARRIER.name} (${CARRIER.code}) dataset...`)

  // clean slate (order matters for FKs)
  await db.routingRule.deleteMany()
  await db.ediAddress.deleteMany()
  await db.zone.deleteMany()
  await db.oneRecordObject.deleteMany()
  await db.placiSubmission.deleteMany()
  await db.ichSettlement.deleteMany()
  await db.nonCassInvoice.deleteMany()
  await db.cassFile.deleteMany()
  await db.emailNotification.deleteMany()
  await db.notificationTemplate.deleteMany()
  await db.messageLog.deleteMany()
  await db.auditLog.deleteMany()
  await db.claim.deleteMany()
  await db.deliveryOrder.deleteMany()
  await db.discrepancy.deleteMany()
  await db.shipmentEvent.deleteMany()
  await db.notoc.deleteMany()
  await db.manifest.deleteMany()
  await db.uldAssignment.deleteMany()
  await db.uld.deleteMany()
  await db.houseAwb.deleteMany()
  // SEED-F1 (QA round 4): Cca / AwbLine / OtherCharge hold FK-restrict
  // references to Awb and were missing here — any dev DB that ever
  // accumulated CCAs or priced lines crashed `bun prisma/seed.ts` with
  // P2003 at awb.deleteMany(). Children first, always.
  await db.cca.deleteMany()
  await db.awbLine.deleteMany()
  await db.otherCharge.deleteMany()
  await db.awb.deleteMany()
  await db.booking.deleteMany()
  await db.allotment.deleteMany()
  await db.embargo.deleteMany()
  await db.contractRate.deleteMany()
  await db.rate.deleteMany()
  await db.flight.deleteMany()
  await db.schedule.deleteMany()
  await db.generalInvoiceLine.deleteMany()
  await db.generalInvoice.deleteMany()
  await db.aircraftProfilePosition.deleteMany()
  await db.aircraftProfile.deleteMany()
  await db.aircraftType.deleteMany()
  // SEED-IDEMPOTENT (setup log round 2): the clean-slate list was missing
  // 15 child tables — rerunning the seed crashed with P2002/P2003 because
  // user-bound rows (UserStation, UserDuty, duty catalog, UPU mail, edit
  // locks, presence pings…) survived the wipe and collided with the fresh
  // creates. Children first, always — every User/Participant-referencing
  // table is cleared BEFORE its parent.
  await db.printLog.deleteMany()
  await db.upuMailItem.deleteMany()
  await db.upuDispatch.deleteMany()
  await db.pageVisit.deleteMany()
  await db.pagePresence.deleteMany()
  await db.userPreference.deleteMany()
  await db.groupDutyMember.deleteMany()
  await db.userDuty.deleteMany()
  await db.editLock.deleteMany()
  await db.counter.deleteMany()
  await db.userStation.deleteMany()
  await db.odlnLimit.deleteMany()
  await db.iataManual.deleteMany()
  await db.setting.deleteMany()
  await db.dutyCode.deleteMany()
  await db.awbStock.deleteMany()
  await db.user.deleteMany()
  await db.participant.deleteMany()
  await db.airport.deleteMany()

  // ---------------- EDI zones (station groupings for routing fallback) ----------------
  // Created BEFORE airports so Airport.zoneCode can link on insert.
  const zoneData = [
    { code: 'PK-NORTH', name: 'Pakistan North', notes: 'Islamabad + Lahore corridor' },
    { code: 'PK-SOUTH', name: 'Pakistan South', notes: 'Karachi gateway (sea/air hub)' },
    { code: 'GCC', name: 'Gulf Cooperation Council', notes: 'Gulf stations handled via DXB regional office' },
    { code: 'APAC', name: 'Asia Pacific', notes: 'Far East online stations' },
    { code: 'EUROPE', name: 'Europe', notes: 'EU gateway; ICS2 pre-lodgement applies' },
  ]
  for (const z of zoneData) await db.zone.create({ data: z })
  console.log(`  EDI zones: ${zoneData.length}`)

  // ---------------- Airports ----------------
  const airportData = [
    { iata: 'LHE', name: 'Allama Iqbal International', city: 'Lahore', country: 'Pakistan', timezone: 'Asia/Karachi', zoneCode: 'PK-NORTH' },
    { iata: 'KHI', name: 'Jinnah International', city: 'Karachi', country: 'Pakistan', timezone: 'Asia/Karachi', zoneCode: 'PK-SOUTH' },
    { iata: 'ISB', name: 'Islamabad International', city: 'Islamabad', country: 'Pakistan', timezone: 'Asia/Karachi', zoneCode: 'PK-NORTH' },
    { iata: 'DXB', name: 'Dubai International', city: 'Dubai', country: 'UAE', timezone: 'Asia/Dubai', zoneCode: 'GCC' },
    { iata: 'JED', name: 'King Abdulaziz International', city: 'Jeddah', country: 'Saudi Arabia', timezone: 'Asia/Riyadh', zoneCode: 'GCC' },
    { iata: 'SIN', name: 'Changi Airport', city: 'Singapore', country: 'Singapore', timezone: 'Asia/Singapore', zoneCode: 'APAC' },
    { iata: 'FRA', name: 'Frankfurt Airport', city: 'Frankfurt', country: 'Germany', timezone: 'Europe/Berlin', zoneCode: 'EUROPE' },
  ]
  for (const a of airportData) await db.airport.create({ data: a })

  // ---------------- Airlines ----------------
  // AIRLINE MASTER (Admin → Airlines): the operator's own carrier plus the
  // interline partners it handles freight for. The 3-digit AWB accounting
  // prefix (Resolution 600a) of the own carrier matches the seeded AWB stock.
  // IDEMPOTENT: upserts keyed on the designator — safe on every re-run.
  const AIRLINES = [
    { iataCode: CARRIER.code, prefix: '555', name: CARRIER.name, country: 'Pakistan', alliance: 'own fleet', cargo: true, remarks: 'Demo operator · owns AWB stock 555-456xxxx' },
    { iataCode: 'KX', prefix: '222', name: 'Karavan Air Cargo', country: 'Pakistan', alliance: 'interline partner', cargo: true, remarks: 'Domestic trucking + short-haul feeder' },
    { iataCode: 'VV', prefix: '777', name: 'Verde Cargo', country: 'UAE', alliance: 'interline partner', cargo: true, remarks: 'Gulf freighter operator' },
    { iataCode: 'RB', prefix: '888', name: 'Meridian Air', country: 'Germany', alliance: 'block-space partner', cargo: false, remarks: 'EU belly-carrier partner' },
    { iataCode: 'GT', prefix: '666', name: 'AeroGlobal Cargo', country: 'Singapore', alliance: 'interline partner', cargo: true, remarks: 'Far-East freighter partner' },
  ]
  for (const al of AIRLINES) await db.airline.upsert({ where: { iataCode: al.iataCode }, update: {}, create: al })
  console.log(`  airlines: ${AIRLINES.length} (own carrier + interline partners)`)

  // ---------------- Aircraft types ----------------
  const b738f = await db.aircraftType.create({
    data: { code: 'B738', name: 'Boeing 737-800BCF Freighter', maxPayloadKg: 23000, maxVolumeM3: 130, uldPositions: 14, allowedUldTypes: JSON.stringify(['AKE', 'PMC', 'PAG']) },
  })
  const a320 = await db.aircraftType.create({
    data: { code: 'A320', name: 'Airbus A320 (belly)', maxPayloadKg: 4500, maxVolumeM3: 30, uldPositions: 4, allowedUldTypes: JSON.stringify(['AKE', 'AKH']) },
  })
  await db.aircraftType.create({
    data: { code: 'B77F', name: 'Boeing 777F', maxPayloadKg: 102000, maxVolumeM3: 650, uldPositions: 43, allowedUldTypes: JSON.stringify(['AKE', 'PMC', 'PAG', 'AMA']) },
  })

  // ---------------- Aircraft profiles (Aircraft Profiling module) ----------------
  // Default load configurations consumed by flight build-up: the 77W lane
  // profile mirrors the classic profiling screen (default 15000/80,
  // free-sale 100/1, FFR 15000/80, full 67440/405, lower-deck positions),
  // plus a freighter profile for the 737-800BCF.
  await db.aircraftProfile.create({
    data: {
      code: '77W',
      name: 'Boeing 777-300',
      iataCode: 'W',
      category: 'PASSENGER',
      carrierCode: 'SQX',
      origin: 'LHE',
      destination: 'RUH',
      effectiveFrom: new Date('2026-09-17T17:45:00.000Z'),
      defaultWeightKg: 15000,
      defaultVolumeM3: 80,
      freeSaleWeightKg: 100,
      freeSaleVolumeM3: 1,
      ffrWeightKg: 15000,
      ffrVolumeM3: 80,
      maxPayloadKg: 67440,
      maxVolumeM3: 405,
      overbookWeightPct: 5,
      overbookVolumePct: 5,
      allowedUldTypes: JSON.stringify(['AKE', 'PMC', 'PAG']),
      positions: {
        create: [
          { deck: 'LOWER', name: '11P', uldType: 'AKE', maxWeightKg: 1588, maxVolumeM3: 4.3, seq: 0 },
          { deck: 'LOWER', name: '12P', uldType: 'AKE', maxWeightKg: 1588, maxVolumeM3: 4.3, seq: 1 },
          { deck: 'LOWER', name: '21P', uldType: 'PMC', maxWeightKg: 6804, maxVolumeM3: 11.5, seq: 2 },
          { deck: 'LOWER', name: '22P', uldType: 'PMC', maxWeightKg: 6804, maxVolumeM3: 11.5, seq: 3 },
          { deck: 'LOWER', name: '31P', uldType: 'PAG', maxWeightKg: 6033, maxVolumeM3: 9.8, seq: 4 },
          { deck: 'LOWER', name: '41L', uldType: 'AKE', maxWeightKg: 1588, maxVolumeM3: 4.3, seq: 5 },
          { deck: 'LOWER', name: '41R', uldType: 'AKE', maxWeightKg: 1588, maxVolumeM3: 4.3, seq: 6 },
        ],
      },
    },
  })
  await db.aircraftProfile.create({
    data: {
      code: 'B738',
      name: 'Boeing 737-800BCF Freighter',
      iataCode: 'F',
      category: 'CARGO',
      carrierCode: 'SQX',
      defaultWeightKg: 18000,
      defaultVolumeM3: 95,
      freeSaleWeightKg: 5000,
      freeSaleVolumeM3: 35,
      ffrWeightKg: 0,
      ffrVolumeM3: 0,
      maxPayloadKg: 23000,
      maxVolumeM3: 130,
      overbookWeightPct: 0,
      overbookVolumePct: 0,
      allowedUldTypes: JSON.stringify(['AKE', 'PMC', 'PAG']),
      positions: {
        create: [
          { deck: 'MAIN', name: 'M1', uldType: 'PMC', maxWeightKg: 6804, maxVolumeM3: 11.5, seq: 0 },
          { deck: 'MAIN', name: 'M2', uldType: 'PMC', maxWeightKg: 6804, maxVolumeM3: 11.5, seq: 1 },
          { deck: 'MAIN', name: 'M3', uldType: 'PAG', maxWeightKg: 6033, maxVolumeM3: 9.8, seq: 2 },
          { deck: 'MAIN', name: 'M4', uldType: 'AKE', maxWeightKg: 1588, maxVolumeM3: 4.3, seq: 3 },
        ],
      },
    },
  })

  // ---------------- EDI address book (Admin → EDI Routing) ----------------
  // The answer to "EDI address kahan save hoga?": HERE · EdiAddress rows,
  // scoped station-wise (airport IATA), zone-wise, or global. Endpoints are
  // fully fictional: RFC 2606 .example domains, dummy Type B addresses.
  const ediAddressData = [
    // SkyCargo own station offices (SITA Type B: station + airline + unit letter)
    { code: 'LHESQXA', channel: 'SITA', endpoint: 'LHESQXA', partyName: 'SkyCargo LHE Cargo Office', station: 'LHE', zoneCode: null, priority: 10, notes: 'Station AFT office, Type B unit A' },
    { code: 'KHISQXA', channel: 'SITA', endpoint: 'KHISQXA', partyName: 'SkyCargo KHI Cargo Office', station: 'KHI', zoneCode: null, priority: 10, notes: null },
    { code: 'ISBSQXA', channel: 'SITA', endpoint: 'ISBSQXA', partyName: 'SkyCargo ISB Cargo Office', station: 'ISB', zoneCode: null, priority: 10, notes: null },
    { code: 'DXBSQXA', channel: 'SITA', endpoint: 'DXBSQXA', partyName: 'SkyCargo DXB Cargo Office', station: 'DXB', zoneCode: null, priority: 10, notes: null },
    { code: 'JEDSQXA', channel: 'SITA', endpoint: 'JEDSQXA', partyName: 'SkyCargo JED Cargo Office', station: 'JED', zoneCode: null, priority: 20, notes: 'Seasonal peak: Haj ops only' },
    { code: 'SINSQXA', channel: 'SITA', endpoint: 'SINSQXA', partyName: 'SkyCargo SIN Cargo Office', station: 'SIN', zoneCode: null, priority: 20, notes: null },
    { code: 'FRASQXA', channel: 'SITA', endpoint: 'FRASQXA', partyName: 'SkyCargo FRA Cargo Office', station: 'FRA', zoneCode: null, priority: 10, notes: null },
    // Zone-level regional office (fallback when no station address matches)
    { code: 'GCCSQXB', channel: 'SITA', endpoint: 'GCCSQXB', partyName: 'SkyCargo Gulf Regional Control', station: null, zoneCode: 'GCC', priority: 20, notes: 'GCC zone fallback (DXB regional desk)' },
    // Global default (network control at HQ)
    { code: 'LHESQXC', channel: 'SITA', endpoint: 'LHESQXC', partyName: 'SkyCargo Network Control (HQ LHE)', station: null, zoneCode: null, priority: 90, notes: 'GLOBAL fallback for every message type' },
    // Partners: agents / GHA / interline
    { code: 'LHEAG78', channel: 'SITA', endpoint: 'LHEAG78', partyName: 'Al-Noor Cargo Services (AG-7842)', station: 'LHE', zoneCode: null, priority: 40, notes: 'Origin agent FSU copies' },
    { code: 'DXBAG91', channel: 'SITA', endpoint: 'DXBAG91', partyName: 'FastTrack Logistics (AG-9121)', station: 'DXB', zoneCode: null, priority: 40, notes: null },
    { code: 'FRAAG33', channel: 'SITA', endpoint: 'FRAAG33', partyName: 'Star Freight Forwarders (AG-3390)', station: 'FRA', zoneCode: null, priority: 40, notes: null },
    { code: 'GHAGHA1', channel: 'SITA', endpoint: 'GHAGHA1', partyName: 'LHE Ground Handling Co.', station: 'LHE', zoneCode: null, priority: 30, notes: 'Warehouse OPS: RCS/FOH/OFLD events' },
    { code: 'GSKXX44', channel: 'SITA', endpoint: 'GSKXX44', partyName: 'Gulf Sky Cargo (Interline)', station: null, zoneCode: 'GCC', priority: 50, notes: 'Interline partner, GCC traffic' },
    // Email + ONE Record channels
    { code: 'FSULHEML', channel: 'SMTP', endpoint: 'fsu.desk@skycargo.example', partyName: 'SkyCargo FSU Mail Desk', station: null, zoneCode: null, priority: 80, notes: 'Email copy of every FSU' },
    { code: 'SQX1RNODE', channel: 'ONERECORD', endpoint: 'https://onerecord.skycargo.example/api', partyName: 'SkyCargo ONE Record Node', station: null, zoneCode: null, priority: 10, notes: '1R v3.2 REST base URL (fictional)' },
  ]
  for (const a of ediAddressData) await db.ediAddress.create({ data: { ...a } })
  console.log(`  EDI addresses: ${ediAddressData.length}`)

  // ---------------- EDI routing rules (origin/destination delivery) ----------------
  // station > zone > GLOBAL precedence; ORIGIN vs DESTINATION legs.
  const addrId = async (code: string) => (await db.ediAddress.findUniqueOrThrow({ where: { code } })).id
  const ruleData = [
    // FWB · house file goes DOWNLINE: destination station first, zone then global
    { messageType: 'FWB', leg: 'DESTINATION', scope: 'STATION', scopeValue: 'DXB', addressCode: 'DXBSQXA', priority: 10 },
    { messageType: 'FWB', leg: 'DESTINATION', scope: 'STATION', scopeValue: 'FRA', addressCode: 'FRASQXA', priority: 10 },
    { messageType: 'FWB', leg: 'DESTINATION', scope: 'ZONE', scopeValue: 'PK-SOUTH', addressCode: 'KHISQXA', priority: 20 },
    { messageType: 'FWB', leg: 'DESTINATION', scope: 'ZONE', scopeValue: 'GCC', addressCode: 'GCCSQXB', priority: 25 },
    { messageType: 'FWB', leg: 'DESTINATION', scope: 'GLOBAL', scopeValue: '*', addressCode: 'LHESQXC', priority: 90 },
    // FHL · house waybills follow the same downline pattern
    { messageType: 'FHL', leg: 'DESTINATION', scope: 'GLOBAL', scopeValue: '*', addressCode: 'LHESQXC', priority: 90 },
    // FFM · manifest to the downline station handling the arrival
    { messageType: 'FFM', leg: 'DESTINATION', scope: 'STATION', scopeValue: 'DXB', addressCode: 'DXBSQXA', priority: 10 },
    { messageType: 'FFM', leg: 'DESTINATION', scope: 'GLOBAL', scopeValue: '*', addressCode: 'LHESQXC', priority: 90 },
    // FSU · status events go UP the chain: origin agent, destination zone, HQ
    { messageType: 'FSU', leg: 'ORIGIN', scope: 'STATION', scopeValue: 'LHE', addressCode: 'LHEAG78', priority: 15, notes: 'Origin agent event copies' },
    { messageType: 'FSU', leg: 'ORIGIN', scope: 'STATION', scopeValue: 'FRA', addressCode: 'FRAAG33', priority: 15 },
    { messageType: 'FSU', leg: 'ANY', scope: 'STATION', scopeValue: 'LHE', addressCode: 'LHESQXA', priority: 30 },
    { messageType: 'FSU', leg: 'DESTINATION', scope: 'ZONE', scopeValue: 'GCC', addressCode: 'GCCSQXB', priority: 20 },
    { messageType: 'FSU', leg: 'ORIGIN', scope: 'GLOBAL', scopeValue: '*', addressCode: 'LHESQXC', priority: 10 },
    { messageType: 'FSU', leg: 'ORIGIN', scope: 'GLOBAL', scopeValue: '*', addressCode: 'FSULHEML', priority: 80, notes: 'Email mirror of every FSU' },
    // FMA · charges advisory to the origin side
    { messageType: 'FMA', leg: 'ORIGIN', scope: 'STATION', scopeValue: 'LHE', addressCode: 'LHEAG78', priority: 10 },
    { messageType: 'FMA', leg: 'ORIGIN', scope: 'GLOBAL', scopeValue: '*', addressCode: 'LHESQXC', priority: 90 },
    // CCA · cargo charges adjustment: destination station + HQ
    { messageType: 'CCA', leg: 'DESTINATION', scope: 'ZONE', scopeValue: 'EUROPE', addressCode: 'FRASQXA', priority: 20 },
    { messageType: 'CCA', leg: 'ANY', scope: 'GLOBAL', scopeValue: '*', addressCode: 'LHESQXC', priority: 90 },
  ]
  for (const r of ruleData) {
    const { addressCode, ...rest } = r
    await db.routingRule.create({ data: { ...rest, addressId: await addrId(addressCode) } })
  }
  console.log(`  EDI routing rules: ${ruleData.length}`)

  // ---------------- Participants ----------------
  // CASS numbering (user spec): 7-digit CASS ID + 4-digit branch code shown
  // IN FRONT of it. Values are dummy but format-real.
  // IDEMPOTENT (setup log round 2): every UNIQUE-keyed create below is an
  // upsert — rerunning the seed can never crash with P2002 again, even if
  // a concurrent process re-created the row between the wipe and here.
  const agent1 = await db.participant.upsert({ where: { code: 'AG-7842' }, update: {}, create: { code: 'AG-7842', name: 'Al-Noor Cargo Services', type: 'AGENT', contactName: 'Imran Sheikh', email: 'imran@alnoorcargo.example', phone: '+92 300 555 0100', fax: '+92 42 555 01 223', address: '12-B, Cargo Village, Walton Road', zip: '54000', city: 'Lahore', country: 'Pakistan', cassAgent: true, cassId: '1145678', branchCode: '4021', misCode: 'LHE-AN-01', accountNo: 'ACC-102938', vatNo: 'PK-3298-7', taxNo: '1234567-8', iataCommissionPct: 5, currency: 'USD', invoiceDueDays: 30, billingAgent: 'Al-Noor Head Office', signedEdiAgreement: true, importAgent: false, noInvoice: false, creditLimit: 50000, loyaltyScore: 88 } })
  const agent2 = await db.participant.upsert({ where: { code: 'AG-9121' }, update: {}, create: { code: 'AG-9121', name: 'FastTrack Logistics', type: 'AGENT', contactName: 'Sana Malik', email: 'sana@fasttracklogistics.com', phone: '+92 321 555 0100', address: 'Plot 44, SITE Area', zip: '75700', city: 'Karachi', country: 'Pakistan', cassAgent: true, cassId: '2098113', branchCode: '4002', misCode: 'KHI-FT-02', iataCommissionPct: 5, currency: 'PKR', invoiceDueDays: 21, signedEdiAgreement: false, importAgent: true, creditLimit: 30000, loyaltyScore: 74 } })
  const agent3 = await db.participant.upsert({ where: { code: 'AG-3390' }, update: {}, create: { code: 'AG-3390', name: 'Star Freight Forwarders', type: 'AGENT', contactName: 'Bilal Ahmed', email: 'bilal@starfreight.example', phone: '+92 333 555 0100', address: 'Blue Area, Block G-8', city: 'Islamabad', country: 'Pakistan', cassAgent: false, signedEdiAgreement: true, iataCommissionPct: 3, currency: 'USD', invoiceDueDays: 45, creditLimit: 15000, loyaltyScore: 61 } })
  const gha1 = await db.participant.upsert({ where: { code: 'GHA-LHE' }, update: {}, create: { code: 'GHA-LHE', name: 'LHE Ground Handling Co.', type: 'GHA', contactName: 'Rashid Mahmood', email: 'ops@lhegha.example', phone: '+92 42 555 01 222', address: 'Allama Iqbal Intl Airport', city: 'Lahore', country: 'Pakistan', loyaltyScore: 80 } })
  const interline1 = await db.participant.upsert({ where: { code: 'XX-4411' }, update: {}, create: { code: 'XX-4411', name: 'Gulf Sky Cargo (Interline)', type: 'INTERLINE', contactName: 'Faisal Al-Rashid', email: 'cargo@gulfsky.example', city: 'Dubai', country: 'UAE', loyaltyScore: 70 } })

  // ---------------- Users (RBAC demo) ----------------
  // Staff users carry the Cargospot account-form fields (employee block,
  // business access, station list); the agent user is office-bound.
  await db.user.upsert({ where: { username: 'admin' }, update: {}, create: {
    username: 'admin', name: 'System Administrator', email: 'admin@skycargo.example', role: 'ADMIN',
    lastName: 'Administrator', firstName: 'System', allowNonSso: true,
    employeeNo: 'SQX-0001', jobTitle: 'System Administrator', language: 'EN',
    station: 'LHE', office: 'HQ Lahore', forCarrier: 'SQX', defaultCarrier: 'SQX',
    pwdNoExpiration: true, pwdSetAt: new Date(), passwordHash: hashPassword('admin'),
  } })
  const opsLhe = await db.user.upsert({ where: { username: 'ops.lhe' }, update: {}, create: {
    username: 'ops.lhe', name: 'Cargo Ops (Lahore)', email: 'ops.lhe@skycargo.example', role: 'AIRLINE_STAFF',
    lastName: 'Ops', firstName: 'Lahore', employeeNo: 'SQX-10241', managerEmployeeNo: 'SQX-01007',
    jobTitle: 'Cargo Operations Officer', language: 'EN', dutyText: 'Export acceptance, manifest, ULD control',
    station: 'LHE', office: 'Cargo Village, Lahore', forCarrier: 'SQX', defaultCarrier: 'SQX',
    pwdSetAt: new Date(), passwordHash: hashPassword('demo123'),
  } })
  // station list box: ops.lhe works LHE + ISB (rows 1, 2 like the Cargospot screen)
  await db.userStation.createMany({ data: [
    { userId: opsLhe.id, station: 'LHE', seq: 0 },
    { userId: opsLhe.id, station: 'ISB', seq: 1 },
  ] })
  await db.user.upsert({ where: { username: 'agent.alnoor' }, update: {}, create: {
    username: 'agent.alnoor', name: 'Sheikh, Imran', email: 'imran@alnoorcargo.example', role: 'AGENT',
    lastName: 'Sheikh', firstName: 'Imran', participantId: agent1.id,
    phone: '+92 300 555 0100', language: 'EN', station: 'LHE', office: 'Al-Noor Cargo Services',
    pwdSetAt: new Date(), passwordHash: hashPassword('demo123'),
  } })
  await db.user.upsert({ where: { username: 'gha.lhe' }, update: {}, create: {
    username: 'gha.lhe', name: 'Mahmood, Rashid', email: 'ops@lhegha.example', role: 'GHA',
    lastName: 'Mahmood', firstName: 'Rashid', participantId: gha1.id,
    employeeNo: 'GHA-2211', jobTitle: 'Warehouse Supervisor', language: 'EN',
    station: 'LHE', office: 'LHE Ground Handling Co.', dutyText: 'Acceptance, build-up, delivery',
    pwdSetAt: new Date(), passwordHash: hashPassword('demo123'),
  } })

  // CORE LOGINS (user spec G-8): the three first-run accounts the operator
  // signed off — admin/admin · gha/gha · agent/agent (scrypt-hashed at seed).
  // seed-if-empty re-asserts these on every boot (without overwriting a
  // password the operator actually changed).
  await db.user.upsert({ where: { username: 'gha' }, update: {}, create: {
    username: 'gha', name: 'GHA Operations', email: 'gha@skycargo.example', role: 'GHA',
    lastName: 'Operations', firstName: 'GHA', participantId: gha1.id,
    employeeNo: 'GHA-0002', jobTitle: 'Ground Handling', language: 'EN',
    station: 'LHE', office: 'LHE Ground Handling Co.',
    pwdSetAt: new Date(), passwordHash: hashPassword('gha'),
  } })
  await db.user.upsert({ where: { username: 'agent' }, update: {}, create: {
    username: 'agent', name: 'Cargo Agent (Portal)', email: 'agent@skycargo.example', role: 'AGENT',
    lastName: 'Portal', firstName: 'Agent', participantId: agent1.id,
    employeeNo: 'AGT-0003', jobTitle: 'Forwarder Portal', language: 'EN',
    station: 'LHE', office: 'Al-Noor Cargo Services',
    pwdSetAt: new Date(), passwordHash: hashPassword('agent'),
  } })

  // ---------------- AWB stock ----------------
  await db.awbStock.upsert({ where: { id: (await db.awbStock.findFirst({ where: { prefix: '555' } }))?.id ?? '__none__' }, update: {}, create: { prefix: '555', rangeStart: '4560000', rangeEnd: '4560999', nextSerial: '4560012', status: 'IN_USE' } })

  // ---------------- Rates (general tariff) ----------------
  const now = new Date()
  const yearLater = new Date(Date.now() + 365 * 24 * 3600 * 1000)
  const rateSeed = [
    { origin: 'LHE', destination: 'DXB', n: 3.2, m: 45, q: [[45, 2.65], [100, 2.3], [250, 2.05], [500, 1.85], [1000, 1.7]] },
    { origin: 'LHE', destination: 'JED', n: 3.6, m: 50, q: [[45, 3.0], [100, 2.6], [250, 2.3], [500, 2.1], [1000, 1.95]] },
    { origin: 'LHE', destination: 'FRA', n: 4.8, m: 65, q: [[45, 4.1], [100, 3.6], [250, 3.2], [500, 2.9], [1000, 2.7]] },
    { origin: 'KHI', destination: 'SIN', n: 4.2, m: 60, q: [[45, 3.6], [100, 3.1], [250, 2.8], [500, 2.5], [1000, 2.3]] },
    { origin: 'ISB', destination: 'DXB', n: 3.4, m: 45, q: [[45, 2.8], [100, 2.45], [250, 2.15], [500, 1.95], [1000, 1.8]] },
    { origin: '*', destination: '*', n: 5.0, m: 70, q: [[45, 4.2], [100, 3.7], [250, 3.3], [500, 3.0], [1000, 2.8]] },
  ]
  for (const r of rateSeed) {
    await db.rate.create({ data: { origin: r.origin, destination: r.destination, commodityCode: 'GEN', rateType: 'M', rate: r.m, validFrom: now, validTo: yearLater } })
    await db.rate.create({ data: { origin: r.origin, destination: r.destination, commodityCode: 'GEN', rateType: 'N', rate: r.n, validFrom: now, validTo: yearLater } })
    for (const [breakKg, rate] of r.q) {
      await db.rate.create({ data: { origin: r.origin, destination: r.destination, commodityCode: 'GEN', rateType: 'Q', weightBreakKg: breakKg, rate, validFrom: now, validTo: yearLater } })
    }
  }
  // perishable premium LHE-DXB
  await db.rate.create({ data: { origin: 'LHE', destination: 'DXB', commodityCode: 'PER', rateType: 'N', rate: 4.1, validFrom: now, validTo: yearLater } })
  await db.rate.create({ data: { origin: 'LHE', destination: 'DXB', commodityCode: 'PER', rateType: 'Q', weightBreakKg: 100, rate: 3.2, validFrom: now, validTo: yearLater } })

  // contract rates for top agent
  await db.contractRate.create({ data: { participantId: agent1.id, origin: 'LHE', destination: 'DXB', commodityCode: 'GEN', rateType: 'Q', weightBreakKg: 100, rate: 2.15, validFrom: now, validTo: yearLater } })
  await db.contractRate.create({ data: { participantId: agent1.id, origin: 'LHE', destination: 'DXB', commodityCode: 'GEN', rateType: 'Q', weightBreakKg: 250, rate: 1.9, validFrom: now, validTo: yearLater } })
  await db.contractRate.create({ data: { participantId: agent2.id, origin: 'KHI', destination: 'SIN', commodityCode: 'GEN', rateType: 'Q', weightBreakKg: 250, rate: 2.55, validFrom: now, validTo: yearLater } })

  // ---------------- Schedules + flights via real SSIM parser ----------------
  const ssimContent = [
    'SSM',
    '1SSIM',
    '2SSM F 01JAN2631DEC26 1234567 SQX101 LHEJED B738 Y 0830 1130',
    '/FREIGHTER PRIORITY',
    '2SSM F 01JAN2631DEC26 1234567 SQX102 JEDLHE B738 Y 1500 1815',
    '/FREIGHTER RETURN',
    '2SSM F 01JAN2631DEC26 246 SQX201 LHKDXB B738 Y 0915 1100',
    '',
  ].join('\n')
  // NOTE: LHKDXB above is intentionally LHE->DXB? No · fix: use LHE then DXB
  const fixedSsim = ssimContent.replace('LHKDXB', 'LHEDXB')
  const parsed = parseSsim(fixedSsim)
  const from = daysAhead(0, 0)
  const to = daysAhead(6, 0)
  let flightCount = 0
  const createdFlights: { id: string; flightNo: string; origin: string; destination: string; std: Date; sta: Date }[] = []
  for (const s of parsed.schedules) {
    const defaults = { maxPayloadKg: b738f.maxPayloadKg, maxVolumeM3: b738f.maxVolumeM3, uldPositions: b738f.uldPositions }
    const flights = expandScheduleToFlights(s, from, to, defaults)
    for (const f of flights) {
      const created = await db.flight.create({
        data: { flightNo: f.flightNo, origin: f.origin, destination: f.destination, std: f.std, sta: f.sta, aircraftTypeCode: f.aircraftTypeCode, maxPayloadKg: f.maxPayloadKg, maxVolumeM3: f.maxVolumeM3, uldPositions: f.uldPositions },
      })
      createdFlights.push(created)
      flightCount += 1
    }
  }
  console.log(`  Schedules: ${parsed.schedules.length}, flights created: ${flightCount}`)

  const lheJedFlights = createdFlights.filter((f) => f.flightNo === 'SQX101').sort((a, b) => a.std.getTime() - b.std.getTime())
  const lheDxbFlights = createdFlights.filter((f) => f.flightNo === 'SQX201').sort((a, b) => a.std.getTime() - b.std.getTime())
  const flight1 = lheJedFlights[0] // today
  const flight2 = lheDxbFlights[0]
  const flight3 = lheJedFlights[1] // tomorrow

  // ---------------- ULDs ----------------
  const uldSeed = [
    { code: 'AKE12345SQX', type: 'AKE', tare: 65, maxG: 1588, vol: 4.3, loc: 'LHE' },
    { code: 'AKE12346SQX', type: 'AKE', tare: 65, maxG: 1588, vol: 4.3, loc: 'LHE' },
    { code: 'AKE12347SQX', type: 'AKE', tare: 65, maxG: 1588, vol: 4.3, loc: 'LHE' },
    { code: 'AKE23401SQX', type: 'AKE', tare: 70, maxG: 1588, vol: 4.3, loc: 'JED' },
    { code: 'PMC65432SQX', type: 'PMC', tare: 110, maxG: 6804, vol: 17.6, loc: 'LHE' },
    { code: 'PMC65433SQX', type: 'PMC', tare: 110, maxG: 6804, vol: 17.6, loc: 'LHE' },
    { code: 'PAG78900SQX', type: 'PAG', tare: 105, maxG: 6033, vol: 9.9, loc: 'DXB' },
    { code: 'AKE90001SQX', type: 'AKE', tare: 65, maxG: 1588, vol: 4.3, loc: 'DXB' },
    { code: 'AKE90002SQX', type: 'AKE', tare: 65, maxG: 1588, vol: 4.3, loc: 'LHE', status: 'MAINTENANCE' },
    { code: 'PMC80001SQX', type: 'PMC', tare: 110, maxG: 6804, vol: 17.6, loc: 'JED', status: 'IN_TRANSIT' },
  ]
  const ulds: Record<string, { id: string; code: string }> = {}
  for (const u of uldSeed) {
    const created = await db.uld.create({
      data: { code: u.code, type: u.type, owner: 'SQX', tareWeightKg: u.tare, maxGrossWeightKg: u.maxG, maxVolumeM3: u.vol, location: u.loc, status: (u.status as string | undefined) ?? 'AVAILABLE', compatibleAircraft: u.type === 'AKE' ? '[]' : '[]' },
    })
    ulds[u.code] = { id: created.id, code: created.code }
  }

  // ---------------- Helper: rating lookup (same logic as API) ----------------
  async function ratesFor(origin: string, destination: string, commodity: string, participantId?: string | null): Promise<RateEntry[]> {
    const rows = await db.rate.findMany({
      where: { active: true, validFrom: { lte: now }, validTo: { gte: now }, commodityCode: { in: [commodity, 'GEN'] }, origin: { in: [origin, '*'] }, destination: { in: [destination, '*'] } },
    })
    const rates: RateEntry[] = rows.map((r) => ({ rateType: r.rateType as RateEntry['rateType'], weightBreakKg: r.weightBreakKg, rate: r.rate, currency: r.currency }))
    if (participantId) {
      const contracts = await db.contractRate.findMany({
        where: { participantId, active: true, validFrom: { lte: now }, validTo: { gte: now }, origin: { in: [origin, '*'] }, destination: { in: [destination, '*'] } },
      })
      if (contracts.length) {
        const cr: RateEntry[] = contracts.map((c) => ({ rateType: c.rateType as RateEntry['rateType'], weightBreakKg: c.weightBreakKg, rate: c.rate, currency: c.currency }))
        return [...cr, ...rates.filter((r) => r.rateType === 'M')]
      }
    }
    return rates
  }

  // ---------------- Bookings ----------------
  const bookingSeed: {
    participant: typeof agent1 | typeof agent2 | typeof agent3
    flight: typeof flight1 | null
    origin: string
    destination: string
    pieces: number
    gross: number
    vol: number
    commodity: string
    commodityDesc: string
    ssr: string
    status: string
    dgr?: boolean
    template?: boolean
  }[] = [
    { participant: agent1, flight: flight1, origin: 'LHE', destination: 'JED', pieces: 12, gross: 480, vol: 2.4, commodity: 'GEN', commodityDesc: 'Home textiles · bed linen', ssr: '', status: 'PENDING' },
    { participant: agent1, flight: flight1, origin: 'LHE', destination: 'JED', pieces: 4, gross: 220, vol: 1.2, commodity: 'PER', commodityDesc: 'Fresh mangoes (Sindhri)', ssr: 'PER', status: 'PENDING' },
    { participant: agent2, flight: flight2, origin: 'LHE', destination: 'DXB', pieces: 20, gross: 1150, vol: 6.5, commodity: 'GEN', commodityDesc: 'Leather garments & accessories', ssr: '', status: 'PENDING' },
    { participant: agent3, flight: null, origin: 'ISB', destination: 'DXB', pieces: 2, gross: 65, vol: 0.4, commodity: 'DGR', commodityDesc: 'Lithium-ion batteries (UN 3480)', ssr: 'DGR', status: 'PENDING', dgr: true },
    { participant: agent1, flight: flight3, origin: 'LHE', destination: 'JED', pieces: 8, gross: 640, vol: 3.2, commodity: 'GEN', commodityDesc: 'Sports goods · footballs', ssr: '', status: 'PENDING' },
    { participant: agent2, flight: flight2, origin: 'LHE', destination: 'DXB', pieces: 5, gross: 310, vol: 2.1, commodity: 'GEN', commodityDesc: 'Surgical instruments', ssr: '', status: 'PENDING' },
    { participant: agent1, flight: null, origin: 'LHE', destination: 'DXB', pieces: 1, gross: 2, vol: 0.01, commodity: 'GEN', commodityDesc: 'Documents (courier)', ssr: '', status: 'PENDING', template: true },
    { participant: agent3, flight: flight3, origin: 'LHE', destination: 'JED', pieces: 15, gross: 980, vol: 5.8, commodity: 'HEA', commodityDesc: 'Auto parts · engine components', ssr: 'HEA', status: 'PENDING' },
  ]

  const bookings: { id: string; reference: string; origin: string; destination: string; pieces: number; gross: number; vol: number; commodity: string; participantId: string; participantName: string; participantEmail: string | null; flightId: string | null }[] = []
  let bSeq = 1
  for (const b of bookingSeed) {
    const rateList = await ratesFor(b.origin, b.destination, b.commodity, b.participant.id)
    const cw = calculateChargeableWeight(b.gross, b.vol)
    let rating: ReturnType<typeof rateShipment> | null = null
    try {
      rating = rateShipment({ chargeableWeight: cw.chargeableWeight, rates: rateList })
    } catch {
      rating = null
    }
    const created = await db.booking.create({
      data: {
        reference: bookingRef(bSeq),
        participantId: b.participant.id,
        flightId: b.flight?.id ?? null,
        origin: b.origin,
        destination: b.destination,
        pieces: b.pieces,
        grossWeightKg: b.gross,
        volumeM3: b.vol,
        commodityCode: b.commodity,
        commodityDescription: b.commodityDesc,
        specialHandlingCodes: b.ssr,
        status: b.status,
        paymentTerms: b.participant.id === agent2.id ? 'COLLECT' : 'PREPAID',
        isTemplate: !!b.template,
        templateName: b.template ? 'Daily Docs LHE-DXB' : null,
        isDgr: !!b.dgr,
        dgrDetails: b.dgr ? JSON.stringify({ unNumber: 'UN 3480', properShippingName: 'Lithium ion batteries', hazardClass: '9', packingGroup: 'II', packingInstruction: 'CAO 965', quantityPerPieceKg: 20, pieces: 2, erGCode: '9FZ' }) : null,
        quotedTotalCharge: rating?.totalCharge ?? null,
        quotedCurrency: rating?.currency ?? 'USD',
        createdBy: 'agent.alnoor',
      },
    })
    bookings.push({
      id: created.id,
      reference: created.reference,
      origin: b.origin,
      destination: b.destination,
      pieces: b.pieces,
      gross: b.gross,
      vol: b.vol,
      commodity: b.commodity,
      participantId: b.participant.id,
      participantName: b.participant.name,
      participantEmail: b.participant.email,
      flightId: b.flight?.id ?? null,
    })
    bSeq += 1
  }

  // ---------------- Issue AWBs for confirmed flow (4 bookings) ----------------
  const awbFlow = [
    { bookingIdx: 0, statuses: ['BKD', 'FOH', 'RCS', 'MAN', 'DEP', 'ARR', 'RCF', 'NFD'], station: 'JED', flight: flight1 },
    { bookingIdx: 2, statuses: ['BKD', 'FOH', 'RCS', 'MAN', 'DEP', 'ARR', 'RCF'], station: 'DXB', flight: flight2 },
    { bookingIdx: 1, statuses: ['BKD', 'FOH', 'RCS'], station: 'LHE', flight: flight1 },
    { bookingIdx: 4, statuses: ['BKD', 'FOH', 'RCS', 'MAN', 'DEP', 'ARR', 'RCF', 'NFD', 'DLV'], station: 'JED', flight: flight3 },
  ]
  let serial = 4560012
  const awbs: { id: string; number: string; destination: string; origin: string; status: string; pieces: number; gross: number; isDgr: boolean; dgr: string | null }[] = []
  let idx = 0
  for (const flow of awbFlow) {
    const booking = bookings[flow.bookingIdx]
    const parts = buildAwbNumber('555', String(serial))
    serial += 1
    const cw = calculateChargeableWeight(booking.gross, booking.vol)
    const rateList = await ratesFor(booking.origin, booking.destination, booking.commodity, booking.participantId)
    const rating = rateShipment({ chargeableWeight: cw.chargeableWeight, rates: rateList, declaredValueForCarriage: idx === 1 ? 5000 : 0, dueAgent: 15, dueCarrier: 5 })

    const created = await db.awb.create({
      data: {
        number: parts.number,
        airlinePrefix: parts.prefix,
        serialNumber: parts.serial,
        checkDigit: parts.checkDigit,
        origin: booking.origin,
        destination: booking.destination,
        agentId: booking.participantId,
        shipperName: booking.participantName,
        shipperAddress: 'Cargo Village, Lahore',
        consigneeName: idx === 0 ? 'Jeddah Textiles Trading' : idx === 1 ? 'Emirates General Trading LLC' : idx === 2 ? 'Gulf Fresh Produce Co' : 'Jeddah Sports House',
        consigneeAddress: booking.destination,
        pieces: booking.pieces,
        grossWeightKg: booking.gross,
        volumeM3: booking.vol,
        chargeableWeightKg: cw.chargeableWeight,
        volumetricWeightKg: cw.volumetricWeightKg,
        commodityCode: booking.commodity,
        specialHandlingCodes: booking.commodity === 'PER' ? 'PER' : '',
        declaredValueCarriage: idx === 1 ? 5000 : 0,
        currency: rating.currency,
        weightCharge: rating.weightCharge,
        valuationCharge: rating.valuationCharge,
        otherChargesDueAgent: rating.otherChargesDueAgent,
        otherChargesDueCarrier: rating.otherChargesDueCarrier,
        totalCharge: rating.totalCharge,
        paymentTerms: booking.participantId === agent2.id ? 'COLLECT' : 'PREPAID',
        ratingDetails: JSON.stringify({ appliedRateType: rating.appliedRateType, appliedWeightBreak: rating.appliedWeightBreak, ratePerKg: rating.ratePerKg, ratingUpApplied: rating.ratingUpApplied, trace: rating.trace }),
        status: flow.statuses[flow.statuses.length - 1],
        isDgr: false,
        dgrDetails: null,
        createdAt: daysAgo(5 - idx, 8),
        // ===== IATA Resolution 600a full elements =====
        issuingCarrierName: 'SkyCargo Express',
        issuingCarrierAddress: 'Allama Iqbal Intl. Airport, Lahore 54000, Pakistan',
        shipperAccountNumber: `ACC-${booking.participantId.slice(-4)}`,
        shipperTel: '+92 42 555 01 789 789',
        consigneeAccountNumber: `CNS-${1000 + idx}`,
        consigneeTel: '+971 4 500 0000',
        agentName: booking.participantName,
        agentCity: booking.origin === 'LHE' ? 'Lahore' : booking.origin === 'KHI' ? 'Karachi' : 'Dubai',
        agentIataCode: idx % 2 === 0 ? '78420011' : '91210042',
        agentAccountNumber: `AG-${7000 + idx}`,
        requestedRouting: idx === 1 ? 'VIA DOH' : '',
        accountingInformation: idx % 2 === 0 ? 'STL PAYMENT BY CERTIFIED CHEQUE / FREIGHT PREPAID' : 'FREIGHT COLLECT / EXW WORKS',
        routingTo1: booking.destination === 'JED' ? 'JED' : 'DXB',
        routingBy1: 'SQX',
        routingTo2: '',
        routingBy2: '',
        routingAirportOfDest: booking.destination,
        chargesCode: idx === 1 ? 'CC' : 'PP',
        awbFlightNo: flow.flight?.flightNo ?? '',
        awbFlightDate: flow.flight?.std ?? null,
        executionDate: daysAgo(5 - idx, 8),
        executionPlace: booking.origin,
        shipperSignature: 'SIGNED BY SHIPPER/AGENT',
        carrierSignature: 'SKYCARGO EXPRESS CARGO OFFICE',
        declaredValueCustoms: idx === 1 ? 5000 : 0,
        insuranceValue: 0,
        ociData: JSON.stringify([
          { line: 'CUS/PK CUSTOMS REGULATED', type: 'CUS', info: 'EXPORT DECLARATION LHE-2026-0001' },
          { line: 'SRC/SC SECURED CARGO', type: 'SRC', info: 'RA-555-12345675' },
        ]),
      },
    })
    // Box 22A-22L · rating line (per shipment section)
    await db.awbLine.create({
      data: {
        awbId: created.id,
        lineNo: 1,
        pieces: booking.pieces,
        weightCode: 'K',
        grossWeightKg: booking.gross,
        rateClass: rating.appliedRateType ?? 'N',
        commodityItemNo: rating.appliedWeightBreak ? String(rating.appliedWeightBreak) : '',
        chargeableWeightKg: cw.chargeableWeight,
        ratePerKg: rating.ratePerKg ?? 0,
        total: rating.weightCharge,
        natureOfGoods: booking.commodity === 'PER' ? 'FRESH FRUITS AND VEGETABLES' : booking.commodity === 'VAL' ? 'WATCHES AND JEWELLERY' : 'TEXTILE GOODS, GENERAL MERCHANDISE',
        hsCode: booking.commodity === 'PER' ? '081090' : booking.commodity === 'VAL' ? '711319' : '630260',
        dimensions: `80x60x${40 + idx * 5} cm x ${booking.pieces}`,
      },
    })
    // Boxes 15-18 · other charges (due agent / due carrier)
    await db.otherCharge.create({ data: { awbId: created.id, code: 'XT', description: 'Fuel surcharge (FSC)', amount: Math.round(cw.chargeableWeight * 0.25 * 100) / 100, dueTo: 'C', paymentTerms: booking.participantId === agent2.id ? 'COLLECT' : 'PREPAID' } })
    await db.otherCharge.create({ data: { awbId: created.id, code: 'XF', description: 'Airport transfer charge', amount: 12.5, dueTo: 'A', paymentTerms: 'PREPAID' } })
    await db.otherCharge.create({ data: { awbId: created.id, code: 'SC', description: 'Security charge', amount: 8, dueTo: 'C', paymentTerms: 'PREPAID' } })
    await db.booking.update({ where: { id: booking.id }, data: { awbId: created.id, status: 'CONFIRMED' } })
    awbs.push({ id: created.id, number: created.number, destination: created.destination, origin: created.origin, status: created.status, pieces: created.pieces, gross: created.grossWeightKg, isDgr: false, dgr: null })

    // FWB + FSU messages + events
    const fwb = buildFwbMessage({
      awbNumber: created.number, origin: created.origin, destination: created.destination,
      shipper: { name: booking.participantName }, consignee: { name: 'Consignee ' + (idx + 1) },
      pieces: booking.pieces, grossWeightKg: booking.gross, chargeableWeightKg: cw.chargeableWeight,
      commodityCode: booking.commodity, commodityDescription: booking.commodity ?? 'GEN',
      paymentTerms: 'PREPAID', currency: rating.currency, weightCharge: rating.weightCharge, valuationCharge: rating.valuationCharge,
    })
    await db.messageLog.create({ data: { direction: 'OUT', messageType: 'FWB', standard: 'CIMP', channel: 'SITA', reference: created.number, awbNumber: created.number, status: 'SENT', content: fwb, createdAt: daysAgo(5 - idx, 8) } })

    let t = daysAgo(5 - idx, 8)
    for (let si = 0; si < flow.statuses.length; si += 1) {
      const status = flow.statuses[si]
      t = new Date(t.getTime() + 4 * 3600 * 1000)
      const station = si === 0 ? created.origin : ['DEP'].includes(status) ? created.origin : ['ARR', 'RCF', 'NFD', 'DLV'].includes(status) ? created.destination : created.origin
      const fsu = buildFsuMessage({ status: status as never, awbNumber: created.number, station, eventTime: t, flightNo: flow.flight?.flightNo, pieces: created.pieces, weightKg: created.grossWeightKg })
      const msg = await db.messageLog.create({ data: { direction: 'OUT', messageType: 'FSU', standard: 'CIMP', channel: 'SITA', reference: created.number, awbNumber: created.number, status: 'SENT', content: fsu, createdAt: t } })
      await db.shipmentEvent.create({ data: { awbId: created.id, status, station, eventTime: t, remarks: status === 'BKD' ? 'AWB issued, shipment booked' : `Flight ${flow.flight?.flightNo ?? ''}`.trim(), fsuMessageId: msg.id } })
    }
    idx += 1
  }
  await db.awbStock.update({ where: { id: (await db.awbStock.findFirst())!.id }, data: { nextSerial: String(serial) } })

  // ---------------- House AWBs (consolidation on AWB #2) ----------------
  const consolidatingAwb = awbs[1]
  const h1 = await db.houseAwb.create({ data: { number: 'FTL-88101', masterAwbId: consolidatingAwb.id, forwarderCode: agent2.code, pieces: 8, grossWeightKg: 450, volumeM3: 2.6, shipperName: 'Karachi Leather Exports', consigneeName: 'DXB Apparel LLC', commodityDescription: 'Leather jackets', status: 'CONSOLIDATED' } })
  const h2 = await db.houseAwb.create({ data: { number: 'FTL-88102', masterAwbId: consolidatingAwb.id, forwarderCode: agent2.code, pieces: 12, grossWeightKg: 700, volumeM3: 3.9, shipperName: 'Sialkot Sports Corp', consigneeName: 'DXB Sports Hub', commodityDescription: 'Sports gloves', status: 'CONSOLIDATED' } })
  const fhl = buildFhlMessage({
    masterAwbNumber: consolidatingAwb.number, origin: consolidatingAwb.origin, destination: consolidatingAwb.destination,
    houses: [
      { number: h1.number, pieces: h1.pieces, grossWeightKg: h1.grossWeightKg, shipperName: h1.shipperName, consigneeName: h1.consigneeName },
      { number: h2.number, pieces: h2.pieces, grossWeightKg: h2.grossWeightKg, shipperName: h2.shipperName, consigneeName: h2.consigneeName },
    ],
  })
  await db.messageLog.create({ data: { direction: 'OUT', messageType: 'FHL', standard: 'CIMP', channel: 'SITA', reference: consolidatingAwb.number, awbNumber: consolidatingAwb.number, status: 'SENT', content: fhl } })

  // ---------------- ULD assignments on flight1 ----------------
  const awb1 = awbs[0]
  const awb3 = awbs[2]
  await db.uldAssignment.create({ data: { uldId: ulds['AKE12345SQX'].id, flightId: flight1.id, awbId: awb1.id, position: '1L', pieces: awb1.pieces, weightKg: awb1.gross, volumeM3: 2.4, buildUpStatus: 'LOADED' } })
  await db.uldAssignment.create({ data: { uldId: ulds['AKE12346SQX'].id, flightId: flight1.id, awbId: awb3.id, position: '2L', pieces: awb3.pieces, weightKg: awb3.gross, volumeM3: 1.2, buildUpStatus: 'BUILT' } })
  await db.uldAssignment.create({ data: { uldId: ulds['PMC65432SQX'].id, flightId: flight2.id, awbId: awbs[1].id, position: '11P', pieces: awbs[1].pieces, weightKg: awbs[1].gross, volumeM3: 6.5, buildUpStatus: 'LOADED' } })
  await db.uld.update({ where: { code: 'AKE12345SQX' }, data: { status: 'IN_USE' } })
  await db.uld.update({ where: { code: 'AKE12346SQX' }, data: { status: 'IN_USE' } })
  await db.uld.update({ where: { code: 'PMC65432SQX' }, data: { status: 'IN_USE' } })

  // ---------------- Import breakdown demo (actual vs manifested) ----------------
  // flight1 has landed at JED · its first ULD is already broken down (fully
  // received, matching the manifest), the second stays OPEN for the
  // ULD Breakdown screen so the receive flow can be exercised live.
  await db.flight.update({ where: { id: flight1.id }, data: { status: 'ARRIVED' } })
  const firstAssignment = await db.uldAssignment.findFirst({ where: { flightId: flight1.id, uldId: ulds['AKE12345SQX'].id } })
  if (firstAssignment) {
    await db.uldAssignment.update({
      where: { id: firstAssignment.id },
      data: { receivedPieces: awb1.pieces, receivedWeightKg: awb1.gross, receivedAt: new Date(), receivedBy: 'gha.lhe', importStatus: 'RECEIVED' },
    })
  }

  // ---------------- General invoice sample (Billing → General Invoice) ----
  const giYear = new Date().getFullYear()
  await db.generalInvoice.create({
    data: {
      invoiceNo: `GI-${giYear}-00001`,
      station: 'LHE',
      currency: 'PKR',
      invoiceType: 'WAREHOUSE',
      invoiceDate: new Date(),
      dueDate: new Date(Date.now() + 14 * 86400000),
      participantId: agent1.id,
      awbNumber: awb1.number,
      customerRef: 'DOM CRC 2026',
      invoiceTo: agent1.name,
      taxPct: 5,
      office: 'HO',
      remarks: 'Import warehouse handling + documentation',
      lines: {
        create: [
          { product: 'WHC', description: `Warehouse handling import · ${awb1.pieces} pcs`, quantity: 1, unitPrice: 4500, amount: 4500, calcSign: '+', taxPct: 0, seq: 0 },
          { product: 'DOC', description: 'Documentation & AWB fee', quantity: 1, unitPrice: 500, amount: 500, calcSign: '+', taxPct: 0, seq: 1 },
          { product: 'STC', description: 'Storage days 2-3', quantity: 2, unitPrice: 750, amount: 1500, calcSign: '+', taxPct: 0, seq: 2 },
          { product: 'DISC', description: 'Loyalty discount', quantity: 1, unitPrice: 500, amount: 500, calcSign: '-', taxPct: 0, seq: 3 },
        ],
      },
    },
  })

  // ---------------- Manifest + NOTOC for flight1 ----------------
  const manifestText = [
    '========================================================================',
    `CARGO MANIFEST · ${flight1.flightNo}   ${flight1.origin} -> ${flight1.destination}`,
    `STD: ${flight1.std.toISOString()}   Aircraft: B738`,
    '========================================================================',
    'AWB NUMBER        PCS   GW KG   CHW KG CMDT  SSR      ULD/POS         PPD/COLL',
    '------------------------------------------------------------------------',
    `${awb1.number}  ${String(awb1.pieces).padStart(3)}    480.0   480.0 GEN   -        AKE12345SQX@1L  PPD`,
    `${awb3.number}   ${String(awb3.pieces).padStart(3)}    220.0   220.0 PER   PER      AKE12346SQX@2L  PPD`,
    '------------------------------------------------------------------------',
    'TOTAL AWBs: 2  PCS: 16  GW: 700kg  CHW: 700kg  ULDs: 2  DGR items: 0',
    '========================================================================',
  ].join('\n')
  await db.manifest.create({ data: { flightId: flight1.id, type: 'CARGO_MANIFEST', document: manifestText, totalPieces: 16, totalWeightKg: 700, totalUlds: 2 } })

  // ---------------- Discrepancies ----------------
  const d1 = await db.discrepancy.create({
    data: { reference: discrepancyRef(1), awbId: awbs[1].id, flightNo: flight2.flightNo, station: 'DXB', type: 'SHORT', piecesAffected: 2, description: '2 pieces short on arrival vs manifest · searched ULD area, not found. SPD raised to LHE.', status: 'INVESTIGATING', reportedBy: 'gha.lhe' },
  })
  await db.discrepancy.create({
    data: { reference: discrepancyRef(2), station: 'LHE', type: 'FOUND', piecesAffected: 1, description: 'Unidentified carton found in build-up area, tag torn. Awaiting identification.', status: 'OPEN', reportedBy: 'ops.lhe' },
  })

  // ---------------- Delivery orders ----------------
  const do1 = await db.deliveryOrder.create({
    data: { doNumber: deliveryRef(1), awbId: awbs[3].id, consigneeName: 'Jeddah Sports House', piecesReleased: awbs[3].pieces, isPartial: false, warehouseCharges: 25, status: 'PENDING' },
  })
  await db.deliveryOrder.update({ where: { id: do1.id }, data: { status: 'RELEASED', releasedAt: new Date(), releasedBy: 'gha.lhe' } })

  // ---------------- Claims ----------------
  await db.claim.create({
    data: { reference: claimRef(1), awbId: awbs[1].id, type: 'DAMAGE', claimedAmount: 1850, description: '2 cartons water-damaged on arrival DXB (rain exposure during transfer). Photos on file.', status: 'UNDER_REVIEW' },
  })

  // ---------------- Embargo + Allotment ----------------
  await db.embargo.create({
    data: { origin: 'LHE', destination: 'FRA', commodityCode: 'PER', reason: 'EU seasonal import restriction on fresh produce', validFrom: now, validTo: new Date(Date.now() + 30 * 24 * 3600 * 1000) },
  })
  await db.allotment.create({
    data: { participantId: agent1.id, flightNo: 'SQX101', origin: 'LHE', destination: 'JED', validFrom: now, validTo: new Date(Date.now() + 30 * 24 * 3600 * 1000), weightKg: 3000, volumeM3: 18, usedWeightKg: 700 },
  })

  // ---------------- Notification templates ----------------
  const templates = [
    { code: 'BOOKING_CONFIRMED', subject: 'Booking {{reference}} confirmed · {{route}}', body: 'Dear {{agent}},\n\nYour booking {{reference}} for {{pieces}} piece(s) / {{weight}} on {{flight}} has been CONFIRMED.\nQuoted total: {{total}}\n\nThank you for flying with SkyCargo Express.' },
    { code: 'BOOKING_CANCELLED', subject: 'Booking {{reference}} cancelled', body: 'Dear {{agent}},\n\nYour booking {{reference}} ({{route}}) has been cancelled. Space has been released.' },
    { code: 'ARRIVAL_NOTICE', subject: 'Cargo arrived · AWB {{awb}} ready at {{station}}', body: 'Dear Partner,\n\nCargo for AWB {{awb}} ({{pieces}} pcs / {{weight}}) has arrived at {{station}}.\nStatus: {{status}}\nConsignee: {{consignee}}\n\nPlease arrange collection.' },
    { code: 'DISCREPANCY_ALERT', subject: 'Discrepancy {{reference}} · {{type}} at {{station}}', body: 'Ops alert: {{type}} discrepancy {{reference}} for AWB {{awb}} at {{station}} ({{pieces}} pcs).\nDetails: {{description}}' },
    { code: 'OFFLOAD_ALERT', subject: 'Offload · AWB {{awb}} at {{station}}', body: 'AWB {{awb}} was offloaded from {{flight}} at {{station}}. Remarks: {{remarks}}. Please re-manifest.' },
    { code: 'DELIVERY_CONFIRMED', subject: 'Delivered · AWB {{awb}} (DO {{doNumber}})', body: 'AWB {{awb}} delivered to {{consignee}} at {{station}} against delivery order {{doNumber}} ({{pieces}} pcs).' },
  ]
  for (const t of templates) await db.notificationTemplate.create({ data: t })

  // ---------------- Emails outbox samples ----------------
  await db.emailNotification.create({ data: { to: agent1.email ?? 'imran@alnoorcargo.example', subject: 'Booking BKG-2026-00001 confirmed · LHE-JED', body: 'Your booking has been confirmed...', templateCode: 'BOOKING_CONFIRMED', status: 'SENT', createdAt: daysAgo(4) } })
  await db.emailNotification.create({ data: { to: agent2.email ?? 'sana@fasttracklogistics.com', subject: 'Cargo arrived · AWB ' + awbs[1].number + ' ready at DXB', body: 'Cargo has arrived...', templateCode: 'ARRIVAL_NOTICE', status: 'QUEUED', createdAt: daysAgo(1) } })

  // ---------------- Inbound SSIM message log ----------------
  await db.messageLog.create({ data: { direction: 'IN', messageType: 'SSM', standard: 'SSIM', channel: 'SITA', status: 'PROCESSED', content: fixedSsim, createdAt: daysAgo(6) } })

  // ============================================================
  // REGULATORY EXTENSIONS · PLACI / CASS / ICH / ONE Record
  // ============================================================

  // ---- extra AWBs covering the four regulatory regimes ----
  const extraAwbSeed: {
    origin: string; destination: string; pieces: number; gross: number; vol: number
    commodity: string; desc: string; status: string; agent: typeof agent1 | typeof agent2 | typeof agent3
    dgr?: boolean
  }[] = [
    { origin: 'LHE', destination: 'FRA', pieces: 6, gross: 180, vol: 1.2, commodity: 'PHI', desc: 'Pharmaceuticals · vaccines (cold chain 2-8C)', status: 'RCS', agent: agent1 },
    { origin: 'LHE', destination: 'LHR', pieces: 10, gross: 420, vol: 2.8, commodity: 'GEN', desc: 'Spare parts', status: 'BKD', agent: agent2 },
    { origin: 'LHE', destination: 'YYZ', pieces: 15, gross: 700, vol: 4.1, commodity: 'PER', desc: 'Fresh mangoes (Sindhri)', status: 'FOH', agent: agent3 },
    { origin: 'LHE', destination: 'DXB', pieces: 2, gross: 40, vol: 0.3, commodity: 'DGR', desc: 'Lithium-ion batteries (UN 3480)', status: 'MAN', agent: agent3, dgr: true },
  ]
  const regAwbs: { id: string; number: string; destination: string; origin: string; status: string; gross: number; pieces: number; desc: string; dgr: boolean; isDgr: boolean }[] = []
  for (const x of extraAwbSeed) {
    const parts = buildAwbNumber('555', String(serial))
    serial += 1
    const cw = calculateChargeableWeight(x.gross, x.vol)
    const rateList = await ratesFor(x.origin, x.destination, x.commodity, x.agent.id)
    const rating = rateShipment({ chargeableWeight: cw.chargeableWeight, rates: rateList, dueAgent: 10, dueCarrier: 5 })
    const created = await db.awb.create({
      data: {
        number: parts.number, airlinePrefix: parts.prefix, serialNumber: parts.serial, checkDigit: parts.checkDigit,
        origin: x.origin, destination: x.destination, agentId: x.agent.id,
        shipperName: x.agent.name, shipperAddress: 'Cargo Village, Lahore',
        consigneeName: x.destination === 'FRA' ? 'EuroPharma Distribution GmbH' : x.destination === 'LHR' ? 'UK Motors Ltd' : x.destination === 'YYZ' ? 'Maple Fresh Imports Inc' : 'Gulf Electronics FZE',
        consigneeAddress: x.destination === 'FRA' ? 'Frankfurt am Main, DE' : x.destination === 'LHR' ? 'Birmingham, GB' : x.destination === 'YYZ' ? 'Toronto, ON, CA' : 'Jebel Ali Free Zone, AE',
        pieces: x.pieces, grossWeightKg: x.gross, volumeM3: x.vol,
        chargeableWeightKg: cw.chargeableWeight, volumetricWeightKg: cw.volumetricWeightKg,
        commodityCode: x.commodity, specialHandlingCodes: x.commodity === 'PER' ? 'PER,ICE' : x.commodity === 'DGR' ? 'DGR,CAO' : '',
        currency: rating.currency, weightCharge: rating.weightCharge, valuationCharge: rating.valuationCharge,
        otherChargesDueAgent: rating.otherChargesDueAgent, otherChargesDueCarrier: rating.otherChargesDueCarrier,
        totalCharge: rating.totalCharge,
        ratingDetails: JSON.stringify({ appliedRateType: rating.appliedRateType, appliedWeightBreak: rating.appliedWeightBreak, ratePerKg: rating.ratePerKg, ratingUpApplied: rating.ratingUpApplied, trace: rating.trace }),
        status: x.status, isDgr: !!x.dgr,
        dgrDetails: x.dgr ? JSON.stringify({ unNumber: 'UN 3480', properShippingName: 'Lithium ion batteries', hazardClass: '9', packingGroup: 'II', packingInstruction: 'CAO 965', quantityPerPieceKg: 20, pieces: 2, erGCode: '9FZ' }) : null,
        createdAt: daysAgo(2, 10),
        // 600a light enrichment (international flows)
        issuingCarrierName: 'SkyCargo Express',
        issuingCarrierAddress: 'Allama Iqbal Intl. Airport, Lahore 54000, Pakistan',
        agentName: x.agent.name,
        agentCity: x.origin === 'LHE' ? 'Lahore' : 'Karachi',
        agentIataCode: '78420011',
        routingTo1: x.destination,
        routingBy1: 'SQX',
        routingAirportOfDest: x.destination,
        chargesCode: x.status === 'BKD' ? 'PP' : 'PC',
        executionDate: daysAgo(2, 10),
        executionPlace: x.origin,
        carrierSignature: 'SKYCARGO EXPRESS CARGO OFFICE',
      },
    })
    await db.awbLine.create({
      data: {
        awbId: created.id, lineNo: 1, pieces: x.pieces, weightCode: 'K', grossWeightKg: x.gross,
        rateClass: rating.appliedRateType ?? 'N', chargeableWeightKg: cw.chargeableWeight,
        ratePerKg: rating.ratePerKg ?? 0, total: rating.weightCharge,
        natureOfGoods: x.desc.toUpperCase().slice(0, 60),
        hsCode: x.commodity === 'DGR' ? '348011' : x.commodity === 'PER' ? '081090' : '854370',
        dimensions: `120x100x${60 + x.pieces} cm x ${x.pieces}`,
      },
    })
    regAwbs.push({ id: created.id, number: created.number, destination: created.destination, origin: created.origin, status: created.status, gross: created.grossWeightKg, pieces: created.pieces, desc: x.desc, dgr: !!x.dgr, isDgr: created.isDgr })
  }
  const fraAwb = regAwbs[0]
  const lhrAwb = regAwbs[1]
  const yyzAwb = regAwbs[2]
  const dgrAwb = regAwbs[3]
  await db.awbStock.update({ where: { id: (await db.awbStock.findFirst())!.id }, data: { nextSerial: String(serial) } })

  // CASS-settled flag: top agent settles via CASS, others are non-CASS direct accounts
  await db.awb.updateMany({ where: { agentId: agent1.id }, data: { cassSettled: true } })

  // ---- PLACI submissions via the real compose + risk engine ----
  async function lodgePlaci(
    program: PlaciProgramId,
    awb: { id: string; number: string; destination: string; origin: string; gross: number; pieces: number; desc: string; dgr: boolean },
    opts: { status: string; overrides?: Record<string, string>; hsCode?: string; daysAgoVal?: number },
  ) {
    const awbRow = await db.awb.findUniqueOrThrow({ where: { number: awb.number }, include: { houseAwbs: { take: 1 } } })
    const data = {
      awbNumber: awb.number,
      houseAwbNumber: awbRow.houseAwbs[0]?.number ?? null,
      flightNo: 'SQX101',
      origin: awb.origin,
      destination: awb.destination,
      pieces: awb.pieces,
      grossWeightKg: awb.gross,
      commodityDescription: awb.desc,
      hsCode: opts.hsCode ?? null,
      shipperName: awbRow.shipperName,
      shipperAddress: awbRow.shipperAddress,
      consigneeName: awbRow.consigneeName,
      consigneeAddress: awbRow.consigneeAddress,
      unNumber: awbRow.isDgr && awbRow.dgrDetails ? String((JSON.parse(awbRow.dgrDetails) as { unNumber?: string }).unNumber ?? '').replace('UN ', '') : null,
      specialHandlingCodes: awbRow.specialHandlingCodes,
      countryOfOrigin: opts.overrides?.countryOfOrigin ?? 'PK',
      eoriConsignor: opts.overrides?.eoriConsignor ?? null,
      eoriConsignee: opts.overrides?.eoriConsignee ?? null,
      importerCode: opts.overrides?.importerCode ?? null,
      provinceOfDestination: opts.overrides?.provinceOfDestination ?? null,
      securityStatus: 'RA-KC chain intact',
    }
    const { elements, missing } = composeSubmission(program, data)
    const risk = assessRisk({ programId: program, data, missingElements: missing })
    const blocked = missing.length > 0 || risk.level === 'HIGH'
    const lodgedAt = daysAgo(opts.daysAgoVal ?? 1, 11)
    let response: Record<string, unknown>
    if (missing.length > 0) {
      response = { decision: 'REJECTED_INCOMPLETE', reason: `Missing required elements: ${missing.join(', ')}` }
    } else if (risk.level === 'HIGH') {
      response = { decision: 'DO_NOT_LOAD', reason: risk.reasons.join('; '), dnl: true }
    } else {
      response = {
        decision: risk.level === 'MEDIUM' ? 'ACCEPTED_TARGET_SCREENING' : 'ACCEPTED',
        riskLevel: risk.level, score: risk.score,
        ...(program === 'ICS2_EU' ? { mrn: `24${lodgedAt.getFullYear().toString().slice(2)}10MRN00${Math.floor(Math.random() * 900 + 100)}` } : {}),
        ...(program === 'PACT_CA' ? { ccn: elements.ccn, cbsaNotification: opts.status === 'RELEASED' ? 'RELEASED_AFTER_SCREENING' : 'NO_HOLD' } : {}),
        ...(program === 'PLACI_GB' ? { loadAuthorised: true } : {}),
        ...(program === 'PLACI_UAE' ? { preloadClearance: `PC-${Math.random().toString(36).slice(2, 10).toUpperCase()}`, inspectionDirective: 'NONE' } : {}),
      }
    }
    const created = await db.placiSubmission.create({
      data: {
        program, awbNumber: awb.number, flightNo: 'SQX101',
        origin: awb.origin, destination: awb.destination,
        status: missing.length > 0 ? 'DRAFT' : opts.status,
        riskLevel: risk.level,
        elements: JSON.stringify(elements),
        missingElements: JSON.stringify(missing),
        response: JSON.stringify(response),
        lodgedAt: missing.length > 0 ? null : lodgedAt,
        decidedAt: missing.length > 0 ? null : lodgedAt,
        createdBy: 'ops.lhe',
        createdAt: lodgedAt,
      },
    })
    await db.messageLog.create({
      data: {
        direction: 'OUT', messageType: program, standard: 'PLACI', channel: 'API',
        reference: awb.number, awbNumber: awb.number,
        status: missing.length > 0 ? 'FAILED' : 'SENT',
        content: JSON.stringify(response).slice(0, 500),
        error: missing.length > 0 ? `Missing: ${missing.join(', ')}` : null,
        createdAt: lodgedAt,
      },
    })
    return { created, risk, missing }
  }

  await lodgePlaci('PLACI_UAE', { id: awbs[1].id, number: awbs[1].number, destination: awbs[1].destination, origin: awbs[1].origin, gross: awbs[1].gross, pieces: awbs[1].pieces, desc: 'Leather garments & accessories', dgr: false }, { status: 'LODGED', hsCode: '4203', daysAgoVal: 2 })
  await lodgePlaci('PLACI_UAE', { id: dgrAwb.id, number: dgrAwb.number, destination: dgrAwb.destination, origin: dgrAwb.origin, gross: dgrAwb.gross, pieces: dgrAwb.pieces, desc: dgrAwb.desc, dgr: true }, { status: 'HOLD', hsCode: '8507', daysAgoVal: 1 })
  await lodgePlaci('ICS2_EU', { id: fraAwb.id, number: fraAwb.number, destination: fraAwb.destination, origin: fraAwb.origin, gross: fraAwb.gross, pieces: fraAwb.pieces, desc: fraAwb.desc, dgr: false }, { status: 'CLEARED', hsCode: '3002', overrides: { eoriConsignor: 'PK1234567890000', eoriConsignee: 'DE9876543210000' }, daysAgoVal: 2 })
  await lodgePlaci('PLACI_GB', { id: lhrAwb.id, number: lhrAwb.number, destination: lhrAwb.destination, origin: lhrAwb.origin, gross: lhrAwb.gross, pieces: lhrAwb.pieces, desc: lhrAwb.desc, dgr: false }, { status: 'HOLD', daysAgoVal: 1 })
  await lodgePlaci('PACT_CA', { id: yyzAwb.id, number: yyzAwb.number, destination: yyzAwb.destination, origin: yyzAwb.origin, gross: yyzAwb.gross, pieces: yyzAwb.pieces, desc: yyzAwb.desc, dgr: false }, { status: 'RELEASED', hsCode: '0804', overrides: { importerCode: '123456789RM0001', provinceOfDestination: 'ON' }, daysAgoVal: 2 })

  // ---- CASS billing files (current period via real generator, previous accepted) ----
  const period = `${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, '0')}`
  const prevDate = new Date()
  prevDate.setMonth(prevDate.getMonth() - 1)
  const prevPeriod = `${prevDate.getFullYear()}-${String(prevDate.getMonth() + 1).padStart(2, '0')}`
  const cassAwbs = await db.awb.findMany({
    where: { cassSettled: true },
    include: { agent: { select: { code: true, name: true } } },
    orderBy: { number: 'asc' },
  })
  if (cassAwbs.length > 0) {
    const cassRows = cassAwbs.map((a) => awbToCassRow(a, a.agent?.code ?? 'DIRECT', a.agent?.name ?? 'Direct'))
    const totals = cassTotals(cassRows)
    await db.cassFile.create({
      data: {
        period, airlineCode: CARRIER.code, direction: 'OUT', ...totals,
        currency: 'USD', status: 'DRAFT', fileContent: renderCassFile(cassRows, period),
      },
    })
  }
  const prevRows = [
    { awbNumber: '555-45599012', origin: 'LHE', destination: 'JED', agentCode: 'AG-7842', agentName: 'Al-Noor Cargo Services', pieces: 9, grossWeightKg: 380, chargeableWeightKg: 380, weightCharge: 1064, valuationCharge: 0, otherDueAgent: 12, otherDueCarrier: 5, total: 1081, currency: 'USD', paymentTerms: 'PREPAID', status: 'DLV' },
    { awbNumber: '555-45599013', origin: 'LHE', destination: 'DXB', agentCode: 'AG-7842', agentName: 'Al-Noor Cargo Services', pieces: 4, grossWeightKg: 96, chargeableWeightKg: 96, weightCharge: 254.4, valuationCharge: 0, otherDueAgent: 12, otherDueCarrier: 5, total: 271.4, currency: 'USD', paymentTerms: 'PREPAID', status: 'DLV' },
    { awbNumber: '555-45599014', origin: 'ISB', destination: 'DXB', agentCode: 'AG-9181', agentName: 'Indus Freight (ISB)', pieces: 3, grossWeightKg: 210, chargeableWeightKg: 210, weightCharge: 516.6, valuationCharge: 0, otherDueAgent: 10, otherDueCarrier: 5, total: 531.6, currency: 'USD', paymentTerms: 'PREPAID', status: 'DLV' },
  ]
  const prevTotals = cassTotals(prevRows)
  await db.cassFile.create({
    data: {
      period: prevPeriod, airlineCode: CARRIER.code, direction: 'OUT', ...prevTotals,
      currency: 'USD', status: 'ACCEPTED', fileContent: renderCassFile(prevRows, prevPeriod),
    },
  })

  // ---- Non-CASS direct invoices ----
  const nonCassAccounts = await db.participant.findMany({
    where: { cassAgent: false, active: true },
    include: { awbs: { where: { cassSettled: false } } },
  })
  let invSeq = 1
  for (const p of nonCassAccounts) {
    if (p.awbs.length === 0) continue
    const amount = Math.round(p.awbs.reduce((s, a) => s + a.totalCharge, 0) * 100) / 100
    const due = new Date()
    due.setDate(due.getDate() + 21)
    await db.nonCassInvoice.create({
      data: {
        invoiceNo: `INV-${period.replace('-', '')}-${String(invSeq).padStart(4, '0')}`,
        participantId: p.id, period, awbCount: p.awbs.length,
        amount, currency: 'USD', status: invSeq === 1 ? 'OPEN' : 'OVERDUE', dueDate: due,
      },
    })
    invSeq += 1
  }
  await db.nonCassInvoice.create({
    data: {
      invoiceNo: `INV-${prevPeriod.replace('-', '')}-0009`,
      participantId: agent2.id, period: prevPeriod, awbCount: 3, amount: 2148.5,
      currency: 'USD', status: 'PAID', dueDate: daysAgo(5),
    },
  })

  // ---- ICH interline netting ----
  const ichSeed = [
    { counterpartyCode: 'EK', billedToThem: 18420.5, owedByUs: 12310.0, invoicesCount: 14 },
    { counterpartyCode: 'TK', billedToThem: 9260.0, owedByUs: 11780.25, invoicesCount: 9 },
    { counterpartyCode: 'BA', billedToThem: 5340.75, owedByUs: 2185.5, invoicesCount: 6 },
  ]
  for (const row of ichSeed) {
    await db.ichSettlement.create({
      data: {
        period, counterpartyCode: row.counterpartyCode,
        billedToThem: row.billedToThem, owedByUs: row.owedByUs,
        netAmount: Math.round((row.billedToThem - row.owedByUs) * 100) / 100,
        invoicesCount: row.invoicesCount, status: 'SUBMITTED',
        settlementDate: new Date(Date.now() + 12 * 24 * 3600 * 1000),
      },
    })
  }

  // ---- ONE Record objects for two flagship AWBs ----
  for (const target of [awbs[0], fraAwb]) {
    const awbRow = await db.awb.findUniqueOrThrow({
      where: { number: target.number },
      include: { statusEvents: { orderBy: { eventTime: 'asc' } } },
    })
    const graph = buildAwbGraph(awbRow, awbRow.statusEvents)
    await db.oneRecordObject.create({ data: { uri: graph.waybill.uri, type: 'Waybill', payload: JSON.stringify(graph.waybill.payload), awbNumber: awbRow.number } })
    await db.oneRecordObject.create({ data: { uri: graph.piece.uri, type: 'Piece', payload: JSON.stringify(graph.piece.payload), awbNumber: awbRow.number } })
    for (const evt of graph.timeline) {
      // buildLogisticsEvent emits a ONE Record payload whose time key is
      // 'eventDate' (ISO string) — mirror it in the URI so event links carry
      // a real epoch suffix, never NaN.
      await db.oneRecordObject.create({
        data: {
          uri: `${graph.waybill.uri}/events/${evt.eventCode}-${new Date(evt.eventDate as string).getTime()}`,
          type: 'LogisticsEvent', payload: JSON.stringify(evt), awbNumber: awbRow.number,
        },
      })
    }
  }

  console.log(`  PLACI submissions: 5, CASS files: 2, ICH rows: 3, ONE Record objects: 2 AWBs synced`)

  // ---- Duty-code catalog (Cargospot user-rights model, Round 4) ----
  // The full 844-code catalog is imported from the operator's
  // "All user duty code user rights.xlsx" (Champ Cargospot) via
  // scripts/parse_duty_codes.py. Seeding is idempotent (upsert by code).
  // A few demo users receive duties so the Admin > Duty Codes screen and
  // the enforcement paths are populated out of the box.
  // Catalog is sharded into 3 JSON parts (contents-API friendly publish;
  // see scripts/split_duty_codes.py). Shards concatenate in index order.
  const dutyParts = await Promise.all(
    ['prisma/data/duty-codes.part1.json', 'prisma/data/duty-codes.part2.json', 'prisma/data/duty-codes.part3.json'].map(async (p) =>
      (JSON.parse(await import('node:fs').then((fs) => fs.readFileSync(p, 'utf8'))) as {
        codes: Array<{ code: string; name: string; kind: string; clientTag: string | null; superOnly: boolean; remarks: string | null; source: string }>
      }).codes,
    ),
  )
  const dutyCatalog = { codes: dutyParts.flat() }
  for (const c of dutyCatalog.codes) {
    await db.dutyCode.upsert({
      where: { code: c.code },
      create: { code: c.code, name: c.name, kind: c.kind, clientTag: c.clientTag, superOnly: c.superOnly, remarks: c.remarks, source: c.source },
      update: { name: c.name, remarks: c.remarks },
    })
  }
  // demo group wiring (documented example from the Admin Guide: .BOOKING)
  const demoGroupMembers = [
    { groupCode: '.BOOKING', memberCode: '_AWB_BOOK', permit: 2 },
    { groupCode: '.BOOKING', memberCode: '_BOOK_VIEW', permit: 1 },
    { groupCode: '.ACCEPT', memberCode: '_AWB_ACC', permit: 3 },
  ]
  for (const m of demoGroupMembers) {
    await db.groupDutyMember.upsert({
      where: { groupCode_memberCode: { groupCode: m.groupCode, memberCode: m.memberCode } },
      create: m,
      update: { permit: m.permit },
    })
  }
  // demo assignments: admin = superuser tier; LHE ops = duty admin + booking group
  const adminUser = await db.user.findUnique({ where: { username: 'admin' }, select: { id: true } })
  const opsUser = await db.user.findUnique({ where: { username: 'ops.lhe' }, select: { id: true } })
  if (adminUser) {
    for (const [code, permit] of [['ADMIN_', 9], ['DUTY_CODE_CTRL', 9], ['AIRCRAFT_TYPE_', 9]] as const) {
      await db.userDuty.upsert({
        where: { userId_code: { userId: adminUser.id, code } },
        create: { userId: adminUser.id, code, permit, grantedBy: 'system' },
        update: { permit },
      })
    }
  }
  if (opsUser) {
    for (const [code, permit] of [['DUTY_CODE_CTRL', 2], ['.BOOKING', 0]] as const) {
      await db.userDuty.upsert({
        where: { userId_code: { userId: opsUser.id, code } },
        create: { userId: opsUser.id, code, permit, grantedBy: 'admin' },
        update: { permit },
      })
    }
  }
  console.log(`  Duty codes: ${dutyCatalog.codes.length} catalog entries imported, 3 demo group rows, demo duties assigned`)

  console.log('  Seed complete.')
  console.log(`  Flights: ${flightCount}, Bookings: ${bookings.length}, AWBs: ${awbs.length}, ULDs: ${Object.keys(ulds).length}`)
  console.log(`  Sample AWB: ${awbs[0].number} (${awbs[0].status})`)
}

main()
  .catch((e) => {
    console.error(e)
    process.exit(1)
  })
  .finally(async () => {
    await db.$disconnect()
  })
