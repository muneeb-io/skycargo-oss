// ============================================================
// QA ROUND 3 — USER-REPORTED FINDING #2 REGRESSION SUITE
// "admin waly action bhi sub k liay available hain — user right
//  management bari mistake hy"
//
// Every test = one hole that used to be open. Before the fix the
// unauthenticated/guest/agent calls below returned 2xx (RED);
// after the authorize() gates they MUST return 401/403 (GREEN).
// Also locks the UI module visibility matrix (MODULE_ACCESS).
// ============================================================
import { beforeAll, describe, expect, test } from 'bun:test'
import { db } from '../../src/lib/db'
import { resetDb, seedFixture, jsonReq, DEMO_HEADERS } from '../helpers/fixture'
import { MODULE_ACCESS, can } from '../../src/lib/cargo/constants'

import { POST as importSsim } from '../../src/app/api/flights/import-ssim/route'
import { PATCH as patchBooking, GET as getBooking } from '../../src/app/api/bookings/[id]/route'
import { GET as getManifest } from '../../src/app/api/flights/[id]/manifest/route'
import { GET as getLoadplan, POST as postLoadplan } from '../../src/app/api/flights/[id]/loadplan/route'
import { POST as postNotoc } from '../../src/app/api/flights/[id]/notoc/route'
import { GET as getCassFile } from '../../src/app/api/billing/cass/[id]/file/route'
import { POST as quoteRate } from '../../src/app/api/rates/quote/route'

const p = <T,>(v: T) => ({ params: Promise.resolve(v) })

let agent1Id = ''
let agent2Id = ''
const agent1Own = () => ({ 'x-user-role': 'AGENT', 'x-username': 'agent.alnoor', 'x-participant-id': agent1Id })
const agent2Own = () => ({ 'x-user-role': 'AGENT', 'x-username': 'agent.fasttrack', 'x-participant-id': agent2Id })

describe('QA-R2 setup', () => {
  beforeAll(async () => {
    await resetDb()
    const f = await seedFixture()
    agent1Id = f.agent1.id
    agent2Id = f.agent2.id
    await db.booking.create({
      data: {
        reference: 'BKG-QA-RBAC-001', participantId: f.agent1.id,
        origin: 'LHE', destination: 'JED', pieces: 2, grossWeightKg: 120, volumeM3: 1, paymentTerms: 'PREPAID', status: 'PENDING',
      },
    })
  })

  test('fixture ready', async () => {
    expect(await db.booking.count()).toBe(1)
  })
})

describe('schedule ingest (SSIM) — was fully open', () => {
  // valid minimal SSM — the tests exercise the AUTH GATE, not the parser
  const VALID_SSM = 'SSM\n1SSIM\n2SSM F 01JAN2601APR26 1234567 SQX701 LHEKHI B738 Y 0630 0755'
  test('guest gets 401', async () => {
    const r = await importSsim(jsonReq('/api/flights/import-ssim', 'POST', { content: VALID_SSM }), p({}))
    expect(r.status).toBe(401)
  })
  test('GHA gets 403', async () => {
    const r = await importSsim(jsonReq('/api/flights/import-ssim', 'POST', { content: VALID_SSM }, DEMO_HEADERS.gha), p({}))
    expect(r.status).toBe(403)
  })
  test('AGENT gets 403', async () => {
    const r = await importSsim(jsonReq('/api/flights/import-ssim', 'POST', { content: VALID_SSM }, DEMO_HEADERS.agent1), p({}))
    expect(r.status).toBe(403)
  })
  test('AIRLINE_STAFF passes the gate', async () => {
    const r = await importSsim(jsonReq('/api/flights/import-ssim', 'POST', { content: VALID_SSM }, DEMO_HEADERS.staff), p({}))
    expect(r.status).toBe(201)
  })
  test('unparseable content is rejected with 422 (staff)', async () => {
    const r = await importSsim(jsonReq('/api/flights/import-ssim', 'POST', { content: 'SSM/1 TESTDATA' }, DEMO_HEADERS.staff), p({}))
    expect(r.status).toBe(422)
  })
})

describe('booking detail / amend — was fully open', () => {
  test('guest GET gets 401', async () => {
    const b = await db.booking.findFirst()
    const r = await getBooking(jsonReq('/api/bookings/x', 'GET'), p({ id: b!.id }))
    expect(r.status).toBe(401)
  })
  test('guest PATCH gets 401', async () => {
    const b = await db.booking.findFirst()
    const r = await patchBooking(jsonReq('/api/bookings/x', 'PATCH', { pieces: 9 }), p({ id: b!.id }))
    expect(r.status).toBe(401)
  })
  test('AGENT cannot amend another agent\'s booking (own-scope)', async () => {
    const b = await db.booking.findFirst()
    const r = await patchBooking(jsonReq('/api/bookings/x', 'PATCH', { pieces: 9 }, agent2Own()), p({ id: b!.id }))
    expect(r.status).toBe(403)
  })
  test('owning AGENT may amend own booking', async () => {
    const b = await db.booking.findFirst()
    const r = await patchBooking(jsonReq('/api/bookings/x', 'PATCH', { pieces: 3 }, agent1Own()), p({ id: b!.id }))
    expect(r.status).toBe(200)
  })
  test('staff may amend on behalf of agents', async () => {
    const b = await db.booking.findFirst()
    const r = await patchBooking(jsonReq('/api/bookings/x', 'PATCH', { pieces: 4 }, DEMO_HEADERS.staff), p({ id: b!.id }))
    expect(r.status).toBe(200)
  })
})

describe('cargo manifest — was fully open', () => {
  test('guest gets 401', async () => {
    const f = await db.flight.findFirst()
    const r = await getManifest(jsonReq('/api/flights/x/manifest', 'GET'), p({ id: f!.id }))
    expect(r.status).toBe(401)
  })
  test('AGENT read gets 403 (agents have no flight.read? yes they do — but manifest list is flight.read) -> 200', async () => {
    const f = await db.flight.findFirst()
    const r = await getManifest(jsonReq('/api/flights/x/manifest', 'GET', undefined, DEMO_HEADERS.agent1), p({ id: f!.id }))
    expect(r.status).toBe(200)
  })
  test('AGENT cannot persist the official manifest (403)', async () => {
    const f = await db.flight.findFirst()
    const r = await getManifest(jsonReq('/api/flights/x/manifest?persist=1', 'GET', undefined, DEMO_HEADERS.agent1), p({ id: f!.id }))
    expect(r.status).toBe(403)
  })
  test('GHA may persist (builds the manifest on the ramp)', async () => {
    const f = await db.flight.findFirst()
    const r = await getManifest(jsonReq('/api/flights/x/manifest?persist=1', 'GET', undefined, DEMO_HEADERS.gha), p({ id: f!.id }))
    expect(r.status).toBe(200)
  })
})

describe('load plan — was fully open', () => {
  test('guest GET gets 401', async () => {
    const f = await db.flight.findFirst()
    const r = await getLoadplan(jsonReq('/api/flights/x/loadplan', 'GET'), p({ id: f!.id }))
    expect(r.status).toBe(401)
  })
  test('AGENT POST (ULD assignment) gets 403', async () => {
    const f = await db.flight.findFirst()
    const r = await postLoadplan(jsonReq('/api/flights/x/loadplan', 'POST', { uldId: 'x', pieces: 1, weightKg: 10 }, DEMO_HEADERS.agent1), p({ id: f!.id }))
    expect(r.status).toBe(403)
  })
})

describe('NOTOC (DGR legal doc) — was fully open', () => {
  test('guest gets 401', async () => {
    const f = await db.flight.findFirst()
    const r = await postNotoc(jsonReq('/api/flights/x/notoc', 'POST', {}), p({ id: f!.id }))
    expect(r.status).toBe(401)
  })
  test('AGENT gets 403', async () => {
    const f = await db.flight.findFirst()
    const r = await postNotoc(jsonReq('/api/flights/x/notoc', 'POST', {}, DEMO_HEADERS.agent1), p({ id: f!.id }))
    expect(r.status).toBe(403)
  })
})

describe('CASS billing file download — was fully open', () => {
  test('guest gets 401', async () => {
    const r = await getCassFile(jsonReq('/api/billing/cass/x/file', 'GET'), p({ id: 'whatever' }))
    expect(r.status).toBe(401)
  })
  test('AGENT gets 403', async () => {
    const r = await getCassFile(jsonReq('/api/billing/cass/x/file', 'GET', undefined, DEMO_HEADERS.agent1), p({ id: 'whatever' }))
    expect(r.status).toBe(403)
  })
})

describe('rating quote endpoint — was fully open', () => {
  const body = { origin: 'LHE', destination: 'JED', commodityCode: 'GEN', pieces: 2, grossWeightKg: 90, volumeM3: 0.5 }
  test('guest gets 401', async () => {
    const r = await quoteRate(jsonReq('/api/rates/quote', 'POST', body))
    expect(r.status).toBe(401)
  })
  test('GHA gets 403 (no quote.read)', async () => {
    const r = await quoteRate(jsonReq('/api/rates/quote', 'POST', body, DEMO_HEADERS.gha))
    expect(r.status).toBe(403)
  })
  test('AGENT gets a quote (200)', async () => {
    const r = await quoteRate(jsonReq('/api/rates/quote', 'POST', body, DEMO_HEADERS.agent1))
    expect(r.status).toBe(200)
  })
})

describe('MODULE_ACCESS — sidebar visibility matrix', () => {
  test('every sidebar module declares a permission', () => {
    // ONE Record is no longer a sidebar module — the C-IMP vs ONE Record
    // choice is an Admin → Protocol BACKEND setting (user finding this round).
    const required = ['dashboard', 'tracking', 'bookings', 'awb', 'stock', 'flights', 'ops', 'ulds', 'rates', 'billing', 'compliance', 'messaging', 'reports', 'admin']
    for (const id of required) expect(MODULE_ACCESS[id], `module ${id} missing access mapping`).toBeTruthy()
    expect('onerecord' in MODULE_ACCESS).toBe(false)
  })
  test('GUEST sees only tracking surfaces', () => {
    expect(can('GUEST', MODULE_ACCESS.tracking)).toBe(true)
    expect(can('GUEST', MODULE_ACCESS.dashboard)).toBe(true)
    expect(can('GUEST', MODULE_ACCESS.admin)).toBe(false)
    expect(can('GUEST', MODULE_ACCESS.bookings)).toBe(false)
    expect(can('GUEST', MODULE_ACCESS.billing)).toBe(false)
  })
  test('AGENT/GHA do NOT see Admin or Messaging; AGENT not even Billing (GHA read-only)', () => {
    for (const role of ['AGENT', 'GHA'] as const) {
      expect(can(role, MODULE_ACCESS.admin)).toBe(false)
      expect(can(role, MODULE_ACCESS.messaging)).toBe(false)
    }
    expect(can('AGENT', MODULE_ACCESS.billing)).toBe(false)
    expect(can('GHA', MODULE_ACCESS.billing)).toBe(true) // read-only CASS visibility
  })
  test('ADMIN sees everything; MANAGEMENT read-only incl. Admin list but no manage', () => {
    for (const id of Object.keys(MODULE_ACCESS)) expect(can('ADMIN', MODULE_ACCESS[id])).toBe(true)
    expect(can('MANAGEMENT', MODULE_ACCESS.admin)).toBe(true)
    expect(can('MANAGEMENT', 'user.manage')).toBe(false)
    expect(can('MANAGEMENT', 'participant.manage')).toBe(false)
    expect(can('MANAGEMENT', 'embargo.manage')).toBe(false)
  })
  test('staff may run admin-duty actions; agents may not', () => {
    expect(can('AIRLINE_STAFF', 'schedule.import')).toBe(true)
    expect(can('AIRLINE_STAFF', 'flight.notoc')).toBe(true)
    expect(can('AIRLINE_STAFF', 'uld.manage')).toBe(true)
    expect(can('AIRLINE_STAFF', 'flight.manifest')).toBe(true) // via flight.*
    expect(can('GHA', 'flight.manifest')).toBe(true)
    expect(can('AGENT', 'schedule.import')).toBe(false)
    expect(can('AGENT', 'flight.notoc')).toBe(false)
    expect(can('AGENT', 'uld.manage')).toBe(false)
  })
})
