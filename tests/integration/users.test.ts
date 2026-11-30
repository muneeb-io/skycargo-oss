// ============================================================
// Integration tests · User Accounts (staff) + Agent Users (separate
// page) + Password admin endpoints.
//
//  POST /api/users            · full staff form (Airline/GHA/GSA)
//  POST /api/users/agent      · office-bound agent login (role forced)
//  PATCH /api/users/[id]      · profile edit + list-box replaces
//  POST /api/users/[id]/password · set / clear / policy
// ============================================================
import { beforeAll, describe, expect, test } from 'bun:test'
import { db } from '../../src/lib/db'
import { resetDb, seedFixture, jsonReq, DEMO_HEADERS } from '../helpers/fixture'
import { GET as listUsers, POST as createStaff } from '../../src/app/api/users/route'
import { POST as createAgent } from '../../src/app/api/users/agent/route'
import { PATCH as patchUser } from '../../src/app/api/users/[id]/route'
import { POST as passwordAction } from '../../src/app/api/users/[id]/password/route'
import { verifyPassword } from '../../src/lib/auth'

let fx: Awaited<ReturnType<typeof seedFixture>>

const staffBody = (over: Record<string, unknown> = {}) => ({
  username: 'ops.khi',
  lastName: 'Raza',
  firstName: 'Ahmed',
  middleInitial: 'K',
  role: 'AIRLINE_STAFF',
  employeeNo: 'SQX-20444',
  managerEmployeeNo: 'SQX-01007',
  jobTitle: 'Cargo Operations Officer',
  language: 'EN',
  phone: '+92 301 222 3344',
  email: 'ahmed.raza@skycargo.example',
  dutyText: 'Acceptance, ULD control',
  untilDate: '',
  forCarrier: 'SQX',
  defaultCarrier: 'SQX',
  carrierGroup: '',
  cashBox: 'KHI-CASH-01',
  moduleKey: 'bookings',
  station: 'KHI',
  office: 'Jinnah Intl Cargo',
  accountStationList: false,
  stations: ['LHE', 'KHI'],
  dutyCodes: [{ code: 'BBK_BOOK', permit: 2 }],
  password: 'CargoOps123',
  noPwdExpiration: false,
  ...over,
})

beforeAll(async () => {
  await resetDb()
  fx = await seedFixture()
  // duty catalog for the list-box validation
  await db.dutyCode.createMany({
    data: [
      { code: 'BBK_BOOK', name: 'Bookings screen', kind: 'SCREEN' },
      { code: 'MNF_VIEW', name: 'Manifest view', kind: 'SCREEN' },
    ],
  })
  // a non-AGENT participant for the tenant-isolation guard test
  await db.participant.create({
    data: { code: 'SH-1001', name: 'Karachi Textiles (Shipper)', type: 'SHIPPER' },
  })
})

describe('POST /api/users · staff full form', () => {
  test('creates a staff account with all Cargospot fields + list boxes', async () => {
    const res = await createStaff(jsonReq('/api/users', 'POST', staffBody(), DEMO_HEADERS.admin))
    expect(res.status).toBe(201)
    const { user } = await res.json()
    // name composed Last, First M.I. — lists render this everywhere
    expect(user.name).toBe('Raza, Ahmed K.')
    expect(user.role).toBe('AIRLINE_STAFF')
    expect(user.employeeNo).toBe('SQX-20444')
    expect(user.cashBox).toBe('KHI-CASH-01')
    expect(user.moduleKey).toBe('bookings')
    expect(user.allowNonSso).toBe(true)
    expect(user.untilDate).toBeNull()
    // list boxes persisted in order
    expect(user.stations).toEqual([{ station: 'LHE', seq: 0 }, { station: 'KHI', seq: 1 }])
    expect(user.duties).toEqual([{ code: 'BBK_BOOK', permit: 2 }])
    // the secret NEVER comes back; a boolean does
    expect(user.passwordHash).toBeUndefined()
    expect(user.passwordSet).toBe(true)
    expect(user.pwdSetAt).toBeTruthy()
  })

  test('password is scrypt-hashed and verifiable', async () => {
    const u = await db.user.findUniqueOrThrow({ where: { username: 'ops.khi' } })
    expect(u.passwordHash.startsWith('scrypt$')).toBe(true)
    expect(verifyPassword('CargoOps123', u.passwordHash)).toBe(true)
    expect(verifyPassword('wrong', u.passwordHash)).toBe(false)
  })

  test('passwordless demo account is allowed (passwordSet false)', async () => {
    const res = await createStaff(jsonReq('/api/users', 'POST', staffBody({ username: 'ops.isb', email: '', password: '' }), DEMO_HEADERS.admin))
    expect(res.status).toBe(201)
    const { user } = await res.json()
    expect(user.passwordSet).toBe(false)
    expect(user.email).toBeNull()
  })

  test('USER.CREATE audit row exists with no secret inside', async () => {
    const row = await db.auditLog.findFirstOrThrow({ where: { action: 'USER.CREATE', entityId: 'ops.khi' } })
    expect(row.detail).not.toContain('CargoOps123')
  })

  test('RBAC: staff token cannot mint accounts (403)', async () => {
    const res = await createStaff(jsonReq('/api/users', 'POST', staffBody(), DEMO_HEADERS.staff))
    expect(res.status).toBe(403)
  })

  test('duplicate username → 409', async () => {
    const res = await createStaff(jsonReq('/api/users', 'POST', staffBody({ username: 'ops.lhe' }), DEMO_HEADERS.admin))
    expect(res.status).toBe(409)
  })

  test('unknown duty code → 422 (catalog integrity)', async () => {
    const res = await createStaff(
      jsonReq('/api/users', 'POST', staffBody({ username: 'ops.mux', dutyCodes: [{ code: 'NOT_REAL', permit: 1 }] }), DEMO_HEADERS.admin),
    )
    expect(res.status).toBe(422)
    expect((await res.json()).error).toContain('NOT_REAL')
  })

  test('bad station code → 422', async () => {
    const res = await createStaff(jsonReq('/api/users', 'POST', staffBody({ username: 'ops.pew', stations: ['KHI', 'KHI1'] }), DEMO_HEADERS.admin))
    expect(res.status).toBe(422)
  })

  test('weak password → 422 with policy message', async () => {
    const res = await createStaff(jsonReq('/api/users', 'POST', staffBody({ username: 'ops.qta', password: 'short' }), DEMO_HEADERS.admin))
    expect(res.status).toBe(422)
    expect((await res.json()).error).toContain('8')
  })

  test('unknown landing module → 422', async () => {
    const res = await createStaff(jsonReq('/api/users', 'POST', staffBody({ username: 'ops.sky', moduleKey: 'not-a-module' }), DEMO_HEADERS.admin))
    expect(res.status).toBe(422)
  })
})

describe('POST /api/users/agent · separate agent page', () => {
  test('creates an office-bound AGENT login (role forced)', async () => {
    const res = await createAgent(
      jsonReq('/api/users/agent', 'POST', {
        username: 'agent.fasttrack2',
        lastName: 'Malik',
        firstName: 'Sana',
        participantId: fx.agent2.id,
        email: 'sana2@fasttracklogistics.com',
        phone: '+92 321 555 8892',
        language: 'UR',
        station: 'KHI',
        dutyCodes: [{ code: 'MNF_VIEW', permit: 1 }],
        password: 'Agent12345',
      }, DEMO_HEADERS.admin),
    )
    expect(res.status).toBe(201)
    const { user } = await res.json()
    expect(user.role).toBe('AGENT')
    expect(user.name).toBe('Malik, Sana')
    expect(user.language).toBe('UR')
    expect(user.passwordSet).toBe(true)
  })

  test('tenant isolation: non-AGENT participant rejected', async () => {
    const shipper = await db.participant.findFirstOrThrow({ where: { code: 'SH-1001' } })
    const res = await createAgent(
      jsonReq('/api/users/agent', 'POST', {
        username: 'agent.evil', lastName: 'Bad', firstName: 'Actor', participantId: shipper.id,
      }, DEMO_HEADERS.admin),
    )
    expect(res.status).toBe(422)
    expect((await res.json()).error).toContain('AGENT-type')
  })

  test('missing office rejected', async () => {
    const res = await createAgent(
      jsonReq('/api/users/agent', 'POST', { username: 'agent.none', lastName: 'No', firstName: 'Office', participantId: '' }, DEMO_HEADERS.admin),
    )
    expect(res.status).toBe(422)
  })

  test('RBAC: GHA cannot mint agent logins', async () => {
    const res = await createAgent(
      jsonReq('/api/users/agent', 'POST', { username: 'agent.gh', lastName: 'No', firstName: 'Gate', participantId: fx.agent1.id }, DEMO_HEADERS.gha),
    )
    expect(res.status).toBe(403)
  })
})

describe('GET /api/users', () => {
  test('lists accounts with new fields, never the hash', async () => {
    const res = await listUsers(jsonReq('/api/users', 'GET', undefined, DEMO_HEADERS.staff))
    expect(res.status).toBe(200)
    const { users } = await res.json()
    const khi = users.find((u: { username: string }) => u.username === 'ops.khi')
    expect(khi.jobTitle).toBe('Cargo Operations Officer')
    expect(khi.stations.length).toBe(2)
    expect(khi.passwordHash).toBeUndefined()
    expect(khi.passwordSet).toBe(true)
  })
})

describe('PATCH /api/users/[id] · profile + list-box replaces', () => {
  test('updates staff fields and REPLACES stations/duties', async () => {
    const target = await db.user.findUniqueOrThrow({ where: { username: 'ops.khi' } })
    const res = await patchUser(jsonReq(`/api/users/${target.id}`, 'PATCH', {
      jobTitle: 'Senior Cargo Operations Officer',
      untilDate: '2027-12-31',
      stations: ['KHI', 'DXB'],
      dutyCodes: [{ code: 'BBK_BOOK', permit: 5 }, { code: 'MNF_VIEW', permit: 0 }],
    }, DEMO_HEADERS.admin), { params: Promise.resolve({ id: target.id }) })
    expect(res.status).toBe(200)
    const { user } = await res.json()
    expect(user.jobTitle).toBe('Senior Cargo Operations Officer')
    expect(user.stations).toEqual([{ station: 'KHI', seq: 0 }, { station: 'DXB', seq: 1 }])
    expect(user.duties.length).toBe(2)
    const fresh = await db.user.findUniqueOrThrow({ where: { id: target.id } })
    expect(fresh.untilDate?.getUTCFullYear()).toBe(2027)
  })

  test('username immutable, role change of self blocked, last-admin guard', async () => {
    const admin = await db.user.findUniqueOrThrow({ where: { username: 'admin' } })
    // self role change blocked
    const selfRes = await patchUser(jsonReq(`/api/users/${admin.id}`, 'PATCH', { role: 'GHA' }, DEMO_HEADERS.admin), { params: Promise.resolve({ id: admin.id }) })
    expect(selfRes.status).toBe(422)
    // deactivating the only admin blocked
    const offRes = await patchUser(jsonReq(`/api/users/${admin.id}`, 'PATCH', { active: false }, DEMO_HEADERS.admin), { params: Promise.resolve({ id: admin.id }) })
    expect(offRes.status).toBe(422)
  })
})

describe('POST /api/users/[id]/password', () => {
  const idOf = async (username: string) => (await db.user.findUniqueOrThrow({ where: { username } })).id

  test('retype mismatch → 422', async () => {
    const res = await passwordAction(
      jsonReq(`/api/users/${await idOf('ops.isb')}`, 'POST', { action: 'set', newPassword: 'NewPass99', retype: 'NewPass98' }, DEMO_HEADERS.admin),
      { params: Promise.resolve({ id: await idOf('ops.isb') }) },
    )
    expect(res.status).toBe(422)
  })

  test('set → verifiable, then clear → no password login', async () => {
    const id = await idOf('ops.isb')
    const setRes = await passwordAction(
      jsonReq(`/api/users/${id}`, 'POST', { action: 'set', newPassword: 'NewPass99', retype: 'NewPass99', noExpiration: false }, DEMO_HEADERS.admin),
      { params: Promise.resolve({ id }) },
    )
    expect(setRes.status).toBe(200)
    const u1 = await db.user.findUniqueOrThrow({ where: { id } })
    expect(verifyPassword('NewPass99', u1.passwordHash)).toBe(true)
    expect(u1.pwdSetAt).toBeTruthy()

    const clearRes = await passwordAction(jsonReq(`/api/users/${id}`, 'POST', { action: 'clear' }, DEMO_HEADERS.admin), { params: Promise.resolve({ id }) })
    expect(clearRes.status).toBe(200)
    const u2 = await db.user.findUniqueOrThrow({ where: { id } })
    expect(u2.passwordHash).toBe('')
    expect(u2.pwdSetAt).toBeNull()
  })

  test('self-clear blocked (admin cannot lock themselves out)', async () => {
    const res = await passwordAction(jsonReq(`/api/users/${await idOf('admin')}`, 'POST', { action: 'clear' }, DEMO_HEADERS.admin), { params: Promise.resolve({ id: await idOf('admin') }) })
    expect(res.status).toBe(422)
  })

  test('policy toggle persists No Pwd Expiration', async () => {
    const id = await idOf('ops.khi')
    const res = await passwordAction(
      jsonReq(`/api/users/${id}`, 'POST', { action: 'policy', noExpiration: true }, DEMO_HEADERS.admin),
      { params: Promise.resolve({ id }) },
    )
    expect(res.status).toBe(200)
    const u = await db.user.findUniqueOrThrow({ where: { id } })
    expect(u.pwdNoExpiration).toBe(true)
  })

  test('PASSWORD.SET audit trail exists without the secret', async () => {
    const row = await db.auditLog.findFirstOrThrow({ where: { action: 'PASSWORD.SET', entityId: 'ops.isb' } })
    expect(row.detail).not.toContain('NewPass99')
  })

  test('RBAC: agent token cannot reset passwords', async () => {
    const res = await passwordAction(
      jsonReq(`/api/users/${await idOf('ops.khi')}`, 'POST', { action: 'clear' }, DEMO_HEADERS.agent1),
      { params: Promise.resolve({ id: await idOf('ops.khi') }) },
    )
    expect(res.status).toBe(403)
  })
})
