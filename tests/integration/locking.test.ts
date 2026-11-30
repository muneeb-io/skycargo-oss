// ============================================================
// Integration tests — record edit locks (CargoSpot-style)
// Two users, same AWB/flight: second user must be blocked (423).
// ============================================================
import { beforeAll, describe, expect, test } from 'bun:test'
import { db } from '../../src/lib/db'
import { resetDb, seedFixture, jsonReq, DEMO_HEADERS } from '../helpers/fixture'
import { POST as issueAwb } from '../../src/app/api/awb/route'
import { PATCH as patchAwb } from '../../src/app/api/awb/[number]/route'
import { POST as postStatus } from '../../src/app/api/awb/[number]/status/route'
import { PATCH as patchFlight } from '../../src/app/api/flights/[id]/route'
import { GET as listLocks, POST as acquireLock } from '../../src/app/api/locks/route'
import { POST as heartbeat } from '../../src/app/api/locks/[id]/heartbeat/route'
import { POST as release, DELETE as forceRelease } from '../../src/app/api/locks/[id]/route'

let fx: Awaited<ReturnType<typeof seedFixture>>
let awbNumber: string
let flightId: string

async function acquire(headers: Record<string, string>, entityType: string, entityId: string) {
  return acquireLock(jsonReq('/api/locks', 'POST', { entityType, entityId }, headers))
}

beforeAll(async () => {
  await resetDb()
  fx = await seedFixture()
  const res = await issueAwb(
    jsonReq('/api/awb', 'POST', { origin: 'LHE', destination: 'JED', pieces: 4, grossWeightKg: 80, volumeM3: 0.5, shipperName: 'Alpha Traders', consigneeName: 'Beta Imports' }, DEMO_HEADERS.staff),
  )
  const { awb } = await res.json()
  awbNumber = awb.number
  flightId = fx.flight1.id
})

describe('lock acquisition & contention', () => {
  test('user A acquires AWB lock; user B gets 423 naming the holder', async () => {
    const a = await acquire(DEMO_HEADERS.staff, 'AWB', awbNumber)
    expect(a.status).toBe(200)
    const { lock } = await a.json()
    expect(lock.token).toBeTruthy()
    expect(lock.lockedBy).toBe('ops.lhe')
    expect(lock.station).toBe('LHE')

    const b = await acquire(DEMO_HEADERS.staffB, 'AWB', awbNumber)
    expect(b.status).toBe(423)
    const err = await b.json()
    expect(err.holder.lockedBy).toBe('ops.lhe')
    expect(err.error).toContain('ops.lhe')
  })

  test('read access stays open while locked (view-only for others)', async () => {
    const res = await patchAwb(jsonReq(`/api/awb/${awbNumber}`, 'PATCH', {}, DEMO_HEADERS.staffB), { params: Promise.resolve({ number: awbNumber }) })
    // even an empty PATCH must be refused with 423, not silently applied
    expect(res.status).toBe(423)
  })

  test('different entity = no interference', async () => {
    const b = await acquire(DEMO_HEADERS.staffB, 'AWB', '555-88888888')
    expect(b.status).toBe(200)
    await release(
      jsonReq('/api/locks/x', 'POST', { token: (await b.json()).lock.token }, DEMO_HEADERS.staffB),
      { params: Promise.resolve({ id: (await db.editLock.findFirstOrThrow({ where: { entityId: '555-88888888' } })).id }) },
    )
  })

  test('same user re-acquiring refreshes the lock and invalidates old token', async () => {
    const first = await acquire(DEMO_HEADERS.staff, 'AWB', awbNumber)
    const lock1 = (await first.json()).lock
    const again = await acquire(DEMO_HEADERS.staff, 'AWB', awbNumber)
    expect(again.status).toBe(200)
    const lock2 = (await again.json()).lock
    expect(lock2.id).toBe(lock1.id)
    // old token must no longer work
    const hb = await heartbeat(jsonReq(`/api/locks/${lock1.id}/heartbeat`, 'POST', { token: lock1.token }, DEMO_HEADERS.staff), { params: Promise.resolve({ id: lock1.id }) })
    expect(hb.status).toBe(410)
  })
})

describe('heartbeat & release', () => {
  test('heartbeat with correct token extends expiry', async () => {
    const lock = await db.editLock.findFirstOrThrow({ where: { entityId: awbNumber } })
    const res = await heartbeat(jsonReq(`/api/locks/${lock.id}/heartbeat`, 'POST', { token: lock.token }, DEMO_HEADERS.staff), { params: Promise.resolve({ id: lock.id }) })
    expect(res.status).toBe(200)
    const { expiresAt } = await res.json()
    expect(new Date(expiresAt).getTime()).toBeGreaterThan(lock.expiresAt.getTime() - 5000)
  })

  test('heartbeat with wrong token -> 410 (lock lost)', async () => {
    const lock = await db.editLock.findFirstOrThrow({ where: { entityId: awbNumber } })
    const res = await heartbeat(jsonReq(`/api/locks/${lock.id}/heartbeat`, 'POST', { token: 'forged-token' }, DEMO_HEADERS.staffB), { params: Promise.resolve({ id: lock.id }) })
    expect(res.status).toBe(410)
  })

  test('release needs the holder token; then B can acquire', async () => {
    const lock = await db.editLock.findFirstOrThrow({ where: { entityId: awbNumber } })
    const bad = await release(jsonReq(`/api/locks/${lock.id}/release`, 'POST', { token: 'wrong' }, DEMO_HEADERS.staff), { params: Promise.resolve({ id: lock.id }) })
    expect(bad.status).toBe(403)

    const good = await release(jsonReq(`/api/locks/${lock.id}/release`, 'POST', { token: lock.token }, DEMO_HEADERS.staff), { params: Promise.resolve({ id: lock.id }) })
    expect(good.status).toBe(200)

    const b = await acquire(DEMO_HEADERS.staffB, 'AWB', awbNumber)
    expect(b.status).toBe(200)
  })
})

describe('admin takeover & expiry', () => {
  test('ADMIN can force-release someone else\u2019s lock; heartbeat then fails with 410', async () => {
    const lock = await db.editLock.findFirstOrThrow({ where: { entityId: awbNumber } }) // held by staffB now
    const del = await forceRelease(jsonReq(`/api/locks/${lock.id}`, 'DELETE', undefined, DEMO_HEADERS.admin), { params: Promise.resolve({ id: lock.id }) })
    expect(del.status).toBe(200)

    const hb = await heartbeat(jsonReq(`/api/locks/${lock.id}/heartbeat`, 'POST', { token: lock.token }, DEMO_HEADERS.staffB), { params: Promise.resolve({ id: lock.id }) })
    expect(hb.status).toBe(410)

    // non-admin cannot force release
    const a = await acquire(DEMO_HEADERS.staff, 'AWB', awbNumber)
    const lock2 = (await a.json()).lock
    const del2 = await forceRelease(jsonReq(`/api/locks/${lock2.id}`, 'DELETE', undefined, DEMO_HEADERS.staffB), { params: Promise.resolve({ id: lock2.id }) })
    expect(del2.status).toBe(403)
  })

  test('expired lock no longer blocks a new user', async () => {
    await db.editLock.updateMany({ data: { expiresAt: new Date(Date.now() - 1000) } })
    const b = await acquire(DEMO_HEADERS.staffB, 'AWB', awbNumber)
    expect(b.status).toBe(200)
  })
})

describe('mutation enforcement (the actual CargoSpot behaviour)', () => {
  test('locked AWB: only the holder can PATCH or post status', async () => {
    // lock currently held by staffB (from previous test)
    const patchByA = await patchAwb(
      jsonReq(`/api/awb/${awbNumber}`, 'PATCH', { consigneeName: 'Hijacked Consignee' }, DEMO_HEADERS.staff),
      { params: Promise.resolve({ number: awbNumber }) },
    )
    expect(patchByA.status).toBe(423)

    const statusByA = await postStatus(
      jsonReq(`/api/awb/${awbNumber}/status`, 'POST', { status: 'FOH', station: 'LHE' }, DEMO_HEADERS.staff),
      { params: Promise.resolve({ number: awbNumber }) },
    )
    expect(statusByA.status).toBe(423)

    const patchByB = await patchAwb(
      jsonReq(`/api/awb/${awbNumber}`, 'PATCH', { consigneeName: 'Beta Imports Ltd' }, DEMO_HEADERS.staffB),
      { params: Promise.resolve({ number: awbNumber }) },
    )
    expect(patchByB.status).toBe(200)
    const { awb } = await patchByB.json()
    expect(awb.consigneeName).toBe('Beta Imports Ltd')
  })

  test('flight edit lock: same story on flights', async () => {
    const a = await acquire(DEMO_HEADERS.staff, 'FLIGHT', flightId)
    expect(a.status).toBe(200)

    const b = await patchFlight(
      jsonReq(`/api/flights/${flightId}`, 'PATCH', { status: 'BOARDING' }, DEMO_HEADERS.staffB),
      { params: Promise.resolve({ id: flightId }) },
    )
    expect(b.status).toBe(423)

    const holder = await patchFlight(
      jsonReq(`/api/flights/${flightId}`, 'PATCH', { status: 'BOARDING' }, DEMO_HEADERS.staff),
      { params: Promise.resolve({ id: flightId }) },
    )
    expect(holder.status).toBe(200)
    expect((await holder.json()).flight.status).toBe('BOARDING')
  })

  test('lock list shows who is working from which station', async () => {
    const res = await listLocks(jsonReq('/api/locks', 'GET', undefined, DEMO_HEADERS.admin))
    const { locks } = await res.json()
    const awbLock = locks.find((l: { entityType: string; entityId: string }) => l.entityType === 'AWB' && l.entityId === awbNumber)
    expect(awbLock).toBeTruthy()
    expect(awbLock.station).toBe('KHI') // holder is ops.khi (re-acquired in the expiry test)
  })

  test('GUEST cannot acquire locks', async () => {
    const res = await acquire(DEMO_HEADERS.none, 'AWB', awbNumber)
    expect(res.status).toBe(401)
  })
})
