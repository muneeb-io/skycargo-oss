// ============================================================
// USER FINDING (this round) — TWO FIXES LOCKED BY THIS SUITE
//
// 1. "ONE Record ek backend setting hai — left menu se hatao; admin
//    ke andar C-IMP vs ONE Record ka option do (open source hai,
//    operator ki marzi)."
//    -> GET/PUT /api/settings (protocol_mode) + channel switching +
//       ONE Record auto-publish. ONE Record is no longer a sidebar
//       module (page.tsx MODULE_ACCESS lock below).
//
// 2. "Users & RBAC me profile creation ka option hi nahi dia."
//    -> POST /api/users profile creation regression (ADMIN gate).
// ============================================================
import { beforeAll, describe, expect, test } from 'bun:test'
import { db } from '../../src/lib/db'
import { resetDb, seedFixture, jsonReq, DEMO_HEADERS } from '../helpers/fixture'
import { MODULE_ACCESS } from '../../src/lib/cargo/constants'
import { GET as getSettings, PUT as putSettings } from '../../src/app/api/settings/route'
import { POST as createBooking } from '../../src/app/api/bookings/route'
import { POST as confirmBooking } from '../../src/app/api/bookings/[id]/confirm/route'
import { POST as issueAwb } from '../../src/app/api/awb/route'
import { POST as postStatus } from '../../src/app/api/awb/[number]/status/route'
import { GET as listUsers, POST as postUser } from '../../src/app/api/users/route'
import { POST as createAgent } from '../../src/app/api/users/agent/route'

let fx: Awaited<ReturnType<typeof seedFixture>>

beforeAll(async () => {
  await resetDb()
  fx = await seedFixture()
})

const p = <T,>(v: T) => ({ params: Promise.resolve(v) })

/** Create + confirm a booking, return its id. */
async function confirmedBooking(pieces = 5, weightKg = 200): Promise<string> {
  const res = await createBooking(
    jsonReq('/api/bookings', 'POST', { participantId: fx.agent1.id, origin: 'LHE', destination: 'JED', pieces, grossWeightKg: weightKg, volumeM3: 1 }, DEMO_HEADERS.staff),
  )
  const { booking } = await res.json()
  await confirmBooking(jsonReq(`/api/bookings/${booking.id}/confirm`, 'POST', {}, DEMO_HEADERS.staff), p({ id: booking.id }))
  return booking.id as string
}

describe('ONE Record is NOT a sidebar module anymore', () => {
  test('MODULE_ACCESS has no onerecord key — protocol lives in Admin → Protocol', () => {
    expect('onerecord' in MODULE_ACCESS).toBe(false)
    expect(MODULE_ACCESS['admin']).toBe('user.read')
  })
})

describe('GET/PUT /api/settings — protocol mode (backend setting)', () => {
  test('default is CIMP — legacy Type B partners unaffected after upgrade', async () => {
    const r = await getSettings(jsonReq('/api/settings', 'GET', undefined, DEMO_HEADERS.staff))
    expect(r.status).toBe(200)
    const { settings, allowed } = await r.json()
    expect(settings.protocol_mode).toBe('CIMP')
    expect(allowed).toContain('ONE_RECORD')
    expect(allowed).toContain('BOTH')
  })

  test('guest gets 401; staff/management may read; agent (no user.read) gets 403', async () => {
    expect((await getSettings(jsonReq('/api/settings', 'GET'))).status).toBe(401)
    expect((await getSettings(jsonReq('/api/settings', 'GET', undefined, DEMO_HEADERS.agent1))).status).toBe(403)
    expect((await getSettings(jsonReq('/api/settings', 'GET', undefined, { 'x-user-role': 'MANAGEMENT', 'x-username': 'mgmt' }))).status).toBe(200)
    expect((await getSettings(jsonReq('/api/settings', 'GET', undefined, DEMO_HEADERS.staff))).status).toBe(200)
  })

  test('staff CANNOT change the protocol (403) — ADMIN-only', async () => {
    const r = await putSettings(jsonReq('/api/settings', 'PUT', { protocol_mode: 'ONE_RECORD' }, DEMO_HEADERS.staff))
    expect(r.status).toBe(403)
    expect((await getSettings(jsonReq('/api/settings', 'GET', undefined, DEMO_HEADERS.staff))).status).toBe(200)
    const { settings } = await (await getSettings(jsonReq('/api/settings', 'GET', undefined, DEMO_HEADERS.staff))).json()
    expect(settings.protocol_mode).toBe('CIMP') // unchanged
  })

  test('invalid mode rejected with 422', async () => {
    const r = await putSettings(jsonReq('/api/settings', 'PUT', { protocol_mode: 'SMTP' }, DEMO_HEADERS.admin))
    expect(r.status).toBe(422)
  })

  test('admin switches to ONE_RECORD — persists and audit-logs the change', async () => {
    const r = await putSettings(jsonReq('/api/settings', 'PUT', { protocol_mode: 'ONE_RECORD' }, DEMO_HEADERS.admin))
    expect(r.status).toBe(200)
    const { settings } = await (await getSettings(jsonReq('/api/settings', 'GET', undefined, DEMO_HEADERS.staff))).json()
    expect(settings.protocol_mode).toBe('ONE_RECORD')
    const audit = await db.auditLog.findFirst({ where: { action: 'SETTINGS.PROTOCOL_MODE' }, orderBy: { createdAt: 'desc' } })
    expect(audit).not.toBeNull()
    expect(audit!.detail).toContain('"before":"CIMP"')
    expect(audit!.detail).toContain('"after":"ONE_RECORD"')
  })
})

describe('protocol_mode drives outbound messaging (it is REAL, not cosmetic)', () => {
  test('ONE_RECORD mode: FWB channel = ONE_RECORD + JSON-LD objects auto-publish', async () => {
    const bookingId = await confirmedBooking(5, 200)
    const issue = await issueAwb(
      jsonReq('/api/awb', 'POST', { bookingId, shipperAddress: '12-B Cargo Village', consigneeName: 'Jeddah Distribution Co', consigneeAddress: 'PO Box 555' }, DEMO_HEADERS.staff),
    )
    expect(issue.status).toBe(201)
    const { awb } = await issue.json()
    const fwb = await db.messageLog.findFirstOrThrow({ where: { awbNumber: awb.number, messageType: 'FWB' } })
    expect(fwb.channel).toBe('ONE_RECORD')
    const objects = await db.oneRecordObject.findMany({ where: { awbNumber: awb.number } })
    const types = objects.map((o) => o.type)
    expect(types).toContain('Waybill')
    expect(types).toContain('Piece')
  })

  test('FSU under ONE_RECORD mode: event joins the JSON-LD graph', async () => {
    const awb = await db.awb.findFirstOrThrow({ where: { status: 'BKD' } })
    const r = await postStatus(
      jsonReq(`/api/awb/${encodeURIComponent(awb.number)}/status`, 'POST', { status: 'FOH', station: 'LHE' }, DEMO_HEADERS.gha),
      p({ number: awb.number }),
    )
    expect(r.status).toBe(201)
    const fsu = await db.messageLog.findFirstOrThrow({ where: { awbNumber: awb.number, messageType: 'FSU' } })
    expect(fsu.channel).toBe('ONE_RECORD')
    const events = await db.oneRecordObject.count({ where: { awbNumber: awb.number, type: 'LogisticsEvent' } })
    expect(events).toBeGreaterThanOrEqual(1)
  })

  test('back to CIMP: channel reverts to SITA and no new ONE Record rows appear', async () => {
    await putSettings(jsonReq('/api/settings', 'PUT', { protocol_mode: 'CIMP' }, DEMO_HEADERS.admin))
    const objectsBefore = await db.oneRecordObject.count()
    const bookingId = await confirmedBooking(3, 90)
    const issue = await issueAwb(
      jsonReq('/api/awb', 'POST', { bookingId, shipperAddress: 'X', consigneeName: 'Y', consigneeAddress: 'Z' }, DEMO_HEADERS.staff),
    )
    expect(issue.status).toBe(201)
    const { awb } = await issue.json()
    const fwb = await db.messageLog.findFirstOrThrow({ where: { awbNumber: awb.number, messageType: 'FWB' } })
    expect(fwb.channel).toBe('SITA')
    expect(await db.oneRecordObject.count()).toBe(objectsBefore)
  })
})

describe('POST /api/users — profile creation (two-page contract)', () => {
  /**
   * UPDATED for the Cargospot account-form split (user request): the
   * generic route serves STAFF roles (Airline/GHA/GSA) with the full
   * form; AGENT logins move to POST /api/users/agent (separate page,
   * office-bound, role forced server-side). Legacy name-only bodies are
   * still accepted here for backwards compatibility.
   */
  test('admin creates a GHA staff profile (legacy name-only body still accepted)', async () => {
    const r = await postUser(jsonReq('/api/users', 'POST', { username: 'gha.khi', name: 'Karachi Warehouse', email: 'gha.khi@skycargo.example', role: 'GHA' }, DEMO_HEADERS.admin))
    expect(r.status).toBe(201)
    const { user } = await r.json()
    expect(user.username).toBe('gha.khi')
    expect(user.role).toBe('GHA')
    expect(user.passwordHash).toBeUndefined() // never leak the hash
  })

  test('AGENT role is NOT creatable on the staff route (separate page)', async () => {
    const r = await postUser(jsonReq('/api/users', 'POST', { username: 'agent.wrong', name: 'Wrong Desk', role: 'AGENT', participantId: fx.agent2.id }, DEMO_HEADERS.admin))
    expect(r.status).toBe(422)
    expect(await db.user.count({ where: { username: 'agent.wrong' } })).toBe(0)
  })

  test('admin creates an AGENT profile on the agent endpoint (tenant isolation)', async () => {
    const r = await createAgent(jsonReq('/api/users/agent', 'POST', { username: 'agent.fasttrack2', lastName: 'FastTrack', firstName: 'Desk', participantId: fx.agent2.id }, DEMO_HEADERS.admin))
    expect(r.status).toBe(201)
    const { user } = await r.json()
    expect(user.role).toBe('AGENT') // forced server-side
    expect(user.participantId).toBe(fx.agent2.id)
  })

  test('staff cannot mint users (403) — ADMIN-only capability', async () => {
    const r = await postUser(jsonReq('/api/users', 'POST', { username: 'hacker', name: 'Nope', role: 'ADMIN' }, DEMO_HEADERS.staff))
    expect(r.status).toBe(403)
    expect(await db.user.count({ where: { username: 'hacker' } })).toBe(0)
  })

  test('duplicate username rejected (409)', async () => {
    const r = await postUser(jsonReq('/api/users', 'POST', { username: 'gha.khi', name: 'Duplicate', role: 'GHA' }, DEMO_HEADERS.admin))
    expect(r.status).toBe(409)
  })

  test('validation: short username/name rejected (422)', async () => {
    expect((await postUser(jsonReq('/api/users', 'POST', { username: 'ab', name: 'Ok Name', role: 'GHA' }, DEMO_HEADERS.admin))).status).toBe(422)
    expect((await postUser(jsonReq('/api/users', 'POST', { username: 'okname', name: 'X', role: 'GHA' }, DEMO_HEADERS.admin))).status).toBe(422)
  })

  test('GET /api/users lists the created profiles', async () => {
    const r = await listUsers(jsonReq('/api/users', 'GET', undefined, DEMO_HEADERS.staff))
    expect(r.status).toBe(200)
    const { users } = await r.json()
    const names = users.map((u: { username: string }) => u.username)
    expect(names).toContain('gha.khi')
    expect(names).toContain('agent.fasttrack2')
  })
})
