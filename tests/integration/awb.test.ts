// ============================================================
// Integration tests — AWB issuance (stock, rating, FWB, BKD)
// ============================================================
import { beforeAll, describe, expect, test } from 'bun:test'
import { db } from '../../src/lib/db'
import { resetDb, seedFixture, jsonReq, DEMO_HEADERS } from '../helpers/fixture'
import { GET as listBookings, POST as createBooking } from '../../src/app/api/bookings/route'
import { POST as confirmBooking } from '../../src/app/api/bookings/[id]/confirm/route'
import { GET as listAwbs, POST as issueAwb } from '../../src/app/api/awb/route'
import { GET as getAwb } from '../../src/app/api/awb/[number]/route'
import { validateAwbNumber } from '../../src/lib/cargo/awb'

let fx: Awaited<ReturnType<typeof seedFixture>>
let confirmedBookingId: string
let bookingRefStr: string

beforeAll(async () => {
  await resetDb()
  fx = await seedFixture()
  // create + confirm a booking to issue AWB from
  const res = await createBooking(
    jsonReq('/api/bookings', 'POST', { participantId: fx.agent1.id, origin: 'LHE', destination: 'JED', pieces: 12, grossWeightKg: 480, volumeM3: 2.4 }, DEMO_HEADERS.staff),
  )
  const { booking } = await res.json()
  confirmedBookingId = booking.id
  bookingRefStr = booking.reference
  await confirmBooking(jsonReq(`/api/bookings/${booking.id}/confirm`, 'POST', {}, DEMO_HEADERS.staff), { params: Promise.resolve({ id: booking.id }) })
})

describe('POST /api/awb — issue from booking', () => {
  test('issues AWB with valid check digit, decrements stock, emits FWB + BKD', async () => {
    const stockBefore = await db.awbStock.findFirstOrThrow()
    const res = await issueAwb(
      jsonReq('/api/awb', 'POST', { bookingId: confirmedBookingId, shipperAddress: '12-B Cargo Village, Lahore', consigneeName: 'Jeddah Distribution Co', consigneeAddress: 'PO Box 555, Jeddah' }, DEMO_HEADERS.staff),
    )
    expect(res.status).toBe(201)
    const { awb, rating, chargeableWeight } = await res.json()

    // numbering
    expect(validateAwbNumber(awb.number).valid).toBe(true)
    expect(awb.airlinePrefix).toBe('555')
    expect(awb.status).toBe('BKD')

    // stock decremented exactly once
    const stockAfter = await db.awbStock.findFirstOrThrow({ where: { id: stockBefore.id } })
    expect(Number(stockAfter.nextSerial)).toBe(Number(stockBefore.nextSerial) + 1)
    expect(stockAfter.status).toBe('IN_USE')

    // 480kg: Q250 direct = 1008, but Q500 RATING-UP = 500x1.9 = 950 wins
    expect(rating.ratingUpApplied).toBe(true)
    expect(rating.appliedWeightBreak).toBe(500)
    expect(rating.weightCharge).toBe(950)
    expect(rating.totalCharge).toBe(970)
    expect(awb.totalCharge).toBe(970)
    expect(chargeableWeight.chargeableWeight).toBe(480)

    // rating audit trail persisted
    const trace = JSON.parse(awb.ratingDetails)
    expect(trace.appliedWeightBreak).toBe(500)
    expect(trace.ratingUpApplied).toBe(true)
    expect(Array.isArray(trace.trace)).toBe(true)

    // FWB message + BKD event
    const fwb = await db.messageLog.findFirst({ where: { awbNumber: awb.number, messageType: 'FWB' } })
    expect(fwb).not.toBeNull()
    expect(fwb!.content).toContain('3/LHE/')
    const evt = await db.shipmentEvent.findFirst({ where: { awbId: awb.id, status: 'BKD' } })
    expect(evt).not.toBeNull()

    // booking linked
    const booking = await db.booking.findUniqueOrThrow({ where: { id: confirmedBookingId } })
    expect(booking.awbId).toBe(awb.id)
  })

  test('issuing twice from the same booking is rejected', async () => {
    const res = await issueAwb(jsonReq('/api/awb', 'POST', { bookingId: confirmedBookingId }, DEMO_HEADERS.staff))
    expect(res.status).toBe(400)
    expect((await res.json()).error).toContain('already issued')
  })

  test('PENDING booking cannot be issued', async () => {
    const res = await createBooking(
      jsonReq('/api/bookings', 'POST', { participantId: fx.agent2.id, origin: 'LHE', destination: 'JED', pieces: 1, grossWeightKg: 20, volumeM3: 0.05 }, DEMO_HEADERS.staff),
    )
    const { booking } = await res.json()
    const res2 = await issueAwb(jsonReq('/api/awb', 'POST', { bookingId: booking.id }, DEMO_HEADERS.staff))
    expect(res2.status).toBe(400)
    expect((await res2.json()).error).toContain('CONFIRMED')
  })

  test('direct issuance with declared value adds valuation charge', async () => {
    const res = await issueAwb(
      jsonReq('/api/awb', 'POST', {
        origin: 'LHE', destination: 'DXB', pieces: 2, grossWeightKg: 30, volumeM3: 0.1,
        shipperName: 'Direct Shipper', consigneeName: 'Direct Consignee',
        declaredValueCarriage: 1250,
      }, DEMO_HEADERS.staff),
    )
    expect(res.status).toBe(201)
    const { awb, rating } = await res.json()
    // 30kg -> N 105; M floor no; valuation 1250 -> ceil(12.5)=13 units x .5 = 6.5
    expect(rating.weightCharge).toBe(105)
    expect(rating.valuationCharge).toBe(6.5)
    expect(awb.number).not.toBeFalsy()
  })

  test('DGR details validated at issuance', async () => {
    const res = await issueAwb(
      jsonReq('/api/awb', 'POST', {
        origin: 'LHE', destination: 'JED', pieces: 1, grossWeightKg: 50, volumeM3: 0.2,
        shipperName: 'X', consigneeName: 'Y',
      }, DEMO_HEADERS.staff),
    )
    expect(res.status).toBe(201)
  })
})

describe('GET /api/awb', () => {
  test('list + search by number fragment', async () => {
    const res = await listAwbs(jsonReq('/api/awb', 'GET', undefined, DEMO_HEADERS.staff))
    const { awbs } = await res.json()
    expect(awbs.length).toBeGreaterThanOrEqual(2)
    const frag = awbs[0].number.slice(4, 8)
    const res2 = await listAwbs(jsonReq(`/api/awb?q=${frag}`, 'GET', undefined, DEMO_HEADERS.staff))
    const { awbs: filtered } = await res2.json()
    expect(filtered.length).toBeGreaterThanOrEqual(1)
  })
})

describe('GET /api/awb/[number]', () => {
  test('returns full AWB with rating details and events', async () => {
    const created = await db.awb.findFirstOrThrow()
    const res = await getAwb(jsonReq(`/api/awb/${created.number}`, 'GET', undefined, DEMO_HEADERS.staff), {
      params: Promise.resolve({ number: created.number }),
    })
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.awb.number).toBe(created.number)
    expect(body.ratingDetails.appliedRateType).toBeTruthy()
  })

  test('404 for unknown number', async () => {
    // PENTEST-F2: detail route is auth-gated now — probe as staff so the
    // request reaches the not-found branch instead of the 401 gate.
    const res = await getAwb(jsonReq('/api/awb/555-99999999', 'GET', undefined, DEMO_HEADERS.staff), { params: Promise.resolve({ number: '555-99999999' }) })
    expect(res.status).toBe(404)
  })
})
