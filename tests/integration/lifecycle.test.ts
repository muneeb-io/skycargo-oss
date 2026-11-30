// ============================================================
// Integration tests — Shipment lifecycle (FSU state machine + FSU msgs)
// and delivery orders (partial release -> DLV)
// ============================================================
import { beforeAll, describe, expect, test } from 'bun:test'
import { db } from '../../src/lib/db'
import { resetDb, seedFixture, jsonReq, DEMO_HEADERS } from '../helpers/fixture'
import { POST as createBooking } from '../../src/app/api/bookings/route'
import { POST as confirmBooking } from '../../src/app/api/bookings/[id]/confirm/route'
import { POST as issueAwb } from '../../src/app/api/awb/route'
import { POST as postStatus, GET as getStatus } from '../../src/app/api/awb/[number]/status/route'
import { POST as createDO } from '../../src/app/api/delivery-orders/route'
import { POST as releaseDO } from '../../src/app/api/delivery-orders/[id]/release/route'

let fx: Awaited<ReturnType<typeof seedFixture>>
let awbNumber: string
let awbId: string

async function postStatusFor(status: string, station = 'LHE', extra: Record<string, unknown> = {}) {
  return postStatus(
    jsonReq(`/api/awb/${awbNumber}/status`, 'POST', { status, station, ...extra }, DEMO_HEADERS.staff),
    { params: Promise.resolve({ number: awbNumber }) },
  )
}

beforeAll(async () => {
  await resetDb()
  fx = await seedFixture()
  const bres = await createBooking(
    jsonReq('/api/bookings', 'POST', { participantId: fx.agent1.id, origin: 'LHE', destination: 'JED', pieces: 5, grossWeightKg: 250, volumeM3: 1 }, DEMO_HEADERS.staff),
  )
  const { booking } = await bres.json()
  await confirmBooking(jsonReq(`/api/bookings/${booking.id}/confirm`, 'POST', {}, DEMO_HEADERS.staff), { params: Promise.resolve({ id: booking.id }) })
  const ares = await issueAwb(jsonReq('/api/awb', 'POST', { bookingId: booking.id, consigneeName: 'Jeddah Cargo LLC' }, DEMO_HEADERS.staff))
  const { awb } = await ares.json()
  awbNumber = awb.number
  awbId = awb.id
})

describe('FSU lifecycle walk', () => {
  test('BKD -> FOH -> RCS -> MAN -> DEP -> ARR -> RCF -> NFD each accepted', async () => {
    const seq = ['FOH', 'RCS', 'MAN', 'DEP', 'ARR', 'RCF', 'NFD']
    for (const [i, status] of seq.entries()) {
      const res = await postStatusFor(status, i < 4 ? 'LHE' : 'JED', { flightNo: i >= 2 && i <= 4 ? 'SQX9001' : undefined })
      expect(res.status).toBe(201)
      const body = await res.json()
      expect(body.fsuMessage).toContain(`2FSU/${status}`)
      expect(body.newStatus).toBe(status)
    }
    const awb = await db.awb.findUniqueOrThrow({ where: { id: awbId } })
    expect(awb.status).toBe('NFD')
  })

  test('each step logged an OUT FSU message + shipment event', async () => {
    const msgs = await db.messageLog.count({ where: { awbNumber, messageType: 'FSU', direction: 'OUT' } })
    expect(msgs).toBeGreaterThanOrEqual(7)
    const events = await db.shipmentEvent.findMany({ where: { awbId }, orderBy: { eventTime: 'asc' } })
    expect(events.map((e) => e.status)).toEqual(['BKD', 'FOH', 'RCS', 'MAN', 'DEP', 'ARR', 'RCF', 'NFD'])
  })

  test('illegal jump returns 409 with allowed transitions', async () => {
    const res = await postStatusFor('BKD', 'JED') // NFD -> BKD illegal
    expect(res.status).toBe(409)
    const body = await res.json()
    expect(body.error).toContain('Invalid transition')
    expect(body.error).toContain('DLV')
  })

  test('unknown FSU code rejected', async () => {
    const res = await postStatusFor('TELEPORTED', 'JED')
    expect([400, 422]).toContain(res.status)
  })

  test('GET status timeline with next-status hints', async () => {
    const res = await getStatus(jsonReq(`/api/awb/${awbNumber}/status`, 'GET'), { params: Promise.resolve({ number: awbNumber }) })
    const body = await res.json()
    expect(body.status).toBe('NFD')
    expect(body.events.length).toBe(8)
  })

  test('OFLD recovery path: RCS -> OFLD -> MAN re-manifests', async () => {
    // create a second AWB for the offload scenario
    const bres = await createBooking(
      jsonReq('/api/bookings', 'POST', { participantId: fx.agent2.id, origin: 'LHE', destination: 'JED', pieces: 2, grossWeightKg: 90, volumeM3: 0.4 }, DEMO_HEADERS.staff),
    )
    const { booking } = await bres.json()
    await confirmBooking(jsonReq(`/api/bookings/${booking.id}/confirm`, 'POST', {}, DEMO_HEADERS.staff), { params: Promise.resolve({ id: booking.id }) })
    const ares = await issueAwb(jsonReq('/api/awb', 'POST', { bookingId: booking.id }, DEMO_HEADERS.staff))
    const { awb } = await ares.json()
    const post = (status: string) =>
      postStatus(jsonReq(`/api/awb/${awb.number}/status`, 'POST', { status, station: 'LHE' }, DEMO_HEADERS.staff), { params: Promise.resolve({ number: awb.number }) })
    expect((await post('FOH')).status).toBe(201)
    expect((await post('RCS')).status).toBe(201)
    expect((await post('OFLD')).status).toBe(201)
    const man = await post('MAN')
    expect(man.status).toBe(201)
  })
})

describe('Delivery orders — partial then final release', () => {
  let do1Id: string
  let do2Id: string

  test('create partial DO (2 of 5 pieces)', async () => {
    const res = await createDO(
      jsonReq('/api/delivery-orders', 'POST', { awbNumber, consigneeName: 'Jeddah Cargo LLC', piecesReleased: 2, warehouseCharges: 25 }, DEMO_HEADERS.staff),
    )
    expect(res.status).toBe(201)
    const { deliveryOrder } = await res.json()
    do1Id = deliveryOrder.id
    expect(deliveryOrder.isPartial).toBe(true)
    expect(deliveryOrder.status).toBe('PENDING')
  })

  test('release partial DO — AWB stays NFD (not DLV)', async () => {
    const res = await releaseDO(jsonReq(`/api/delivery-orders/${do1Id}/release`, 'POST', { releasedBy: 'warehouse-lhe' }, DEMO_HEADERS.gha), { params: Promise.resolve({ id: do1Id }) })
    expect(res.status).toBe(200)
    const { deliveryOrder, allPiecesReleased } = await res.json()
    expect(deliveryOrder.status).toBe('RELEASED')
    expect(allPiecesReleased).toBe(false)
    const awb = await db.awb.findUniqueOrThrow({ where: { id: awbId } })
    expect(awb.status).toBe('NFD')
  })

  test('double release rejected', async () => {
    const res = await releaseDO(jsonReq(`/api/delivery-orders/${do1Id}/release`, 'POST', {}, DEMO_HEADERS.gha), { params: Promise.resolve({ id: do1Id }) })
    expect(res.status).toBe(400)
    expect((await res.json()).error).toContain('already released')
  })

  test('final DO (3 more) completes the shipment -> DLV + booking COMPLETED', async () => {
    const res = await createDO(
      jsonReq('/api/delivery-orders', 'POST', { awbNumber, consigneeName: 'Jeddah Cargo LLC', piecesReleased: 3 }, DEMO_HEADERS.staff),
    )
    const { deliveryOrder } = await res.json()
    do2Id = deliveryOrder.id
    const rel = await releaseDO(jsonReq(`/api/delivery-orders/${do2Id}/release`, 'POST', {}, DEMO_HEADERS.gha), { params: Promise.resolve({ id: do2Id }) })
    expect(rel.status).toBe(200)
    const { allPiecesReleased } = await rel.json()
    expect(allPiecesReleased).toBe(true)
    const awb = await db.awb.findUniqueOrThrow({ where: { id: awbId } })
    expect(awb.status).toBe('DLV')
    const dlvEvent = await db.shipmentEvent.findFirst({ where: { awbId, status: 'DLV' } })
    expect(dlvEvent).not.toBeNull()
    const booking = await db.booking.findFirstOrThrow({ where: { awbId } })
    expect(booking.status).toBe('COMPLETED')
  })

  test('DO for unknown AWB rejected 404', async () => {
    const res = await createDO(jsonReq('/api/delivery-orders', 'POST', { awbNumber: '555-99999999', consigneeName: 'Ghost Consignee', piecesReleased: 1 }, DEMO_HEADERS.staff))
    expect(res.status).toBe(404)
  })
})
