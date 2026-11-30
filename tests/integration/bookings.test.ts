// ============================================================
// Integration tests — Booking API (quote, embargo, capacity)
// ============================================================
import { beforeAll, describe, expect, test } from 'bun:test'
import { db } from '../../src/lib/db'
import { resetDb, seedFixture, jsonReq, DEMO_HEADERS } from '../helpers/fixture'
import { GET as listBookings, POST as createBooking } from '../../src/app/api/bookings/route'

let fx: Awaited<ReturnType<typeof seedFixture>>

beforeAll(async () => {
  await resetDb()
  fx = await seedFixture()
})

const validBody = (over: Record<string, unknown> = {}) => ({
  participantId: fx.agent1.id,
  origin: 'LHE',
  destination: 'JED',
  pieces: 10,
  grossWeightKg: 300,
  volumeM3: 1.2,
  commodityCode: 'GEN',
  ...over,
})

describe('POST /api/bookings', () => {
  test('creates a booking with a live M/N/Q quote', async () => {
    const res = await createBooking(jsonReq('/api/bookings', 'POST', validBody(), DEMO_HEADERS.staff))
    expect(res.status).toBe(201)
    const { booking, quote, chargeableWeight } = await res.json()
    expect(booking.reference).toMatch(/^BKG-\d{4}-\d{5}$/)
    expect(booking.status).toBe('PENDING')
    expect(booking.quotedCurrency).toBe('USD')
    // 300kg: N=1050, Q45=870, Q100=720, Q250 direct=630, Q500 RU=950 -> Q250 wins
    expect(quote.appliedRateType).toBe('Q')
    expect(quote.appliedWeightBreak).toBe(250)
    expect(quote.weightCharge).toBe(630)
    expect(chargeableWeight.chargeableWeight).toBe(300)
  })

  test('volumetric cargo is rated on chargeable weight', async () => {
    // 60 kg gross, 2.4 m3 -> 400 kg volumetric -> Q250 rating-up? 400x2.1=840 vs Q500 RU 950 -> Q250
    const res = await createBooking(jsonReq('/api/bookings', 'POST', validBody({ pieces: 5, grossWeightKg: 60, volumeM3: 2.4 }), DEMO_HEADERS.staff))
    const { quote, chargeableWeight } = await res.json()
    expect(chargeableWeight.basis).toBe('VOLUMETRIC')
    expect(chargeableWeight.chargeableWeight).toBe(400)
    expect(quote.appliedWeightBreak).toBe(250)
  })

  test('flight capacity enforcement — overbooking rejected', async () => {
    const res = await createBooking(
      jsonReq('/api/bookings', 'POST', validBody({ flightId: fx.smallFlight.id, grossWeightKg: 500 }), DEMO_HEADERS.staff),
    )
    expect(res.status).toBe(400)
    const body = await res.json()
    expect(body.error).toContain('Overbooking')
  })

  test('flight route mismatch rejected', async () => {
    // book KHI->DXB but assign an LHE->JED flight
    const res = await createBooking(
      jsonReq('/api/bookings', 'POST', validBody({ origin: 'KHI', destination: 'DXB', flightId: fx.flight1.id }), DEMO_HEADERS.staff),
    )
    expect(res.status).toBe(400)
    expect((await res.json()).error).toContain('operates')
  })

  test('unknown participant rejected', async () => {
    const res = await createBooking(jsonReq('/api/bookings', 'POST', validBody({ participantId: 'nope' }), DEMO_HEADERS.staff))
    expect([400, 404]).toContain(res.status)
    expect((await res.json()).error).toContain('Participant')
  })

  test('validation errors return 422 with issues', async () => {
    const res = await createBooking(
      jsonReq('/api/bookings', 'POST', { origin: 'LHE', destination: 'JED' }, DEMO_HEADERS.staff),
    )
    expect(res.status).toBe(422)
    const body = await res.json()
    expect(body.issues.length).toBeGreaterThan(0)
  })

  test('embargo blocks matching lane', async () => {
    await db.embargo.create({
      data: { origin: 'LHE', destination: 'DXB', reason: 'Flood relief priority — space reserved', validFrom: new Date(Date.now() - 3600_000), validTo: new Date(Date.now() + 86400_000) },
    })
    const res = await createBooking(jsonReq('/api/bookings', 'POST', validBody({ destination: 'DXB' }), DEMO_HEADERS.staff))
    expect(res.status).toBe(400)
    expect((await res.json()).error).toContain('Embargo')
    // JED unaffected
    const okRes = await createBooking(jsonReq('/api/bookings', 'POST', validBody(), DEMO_HEADERS.staff))
    expect(okRes.status).toBe(201)
  })
})

describe('GET /api/bookings', () => {
  test('lists bookings with filters', async () => {
    const res = await listBookings(jsonReq('/api/bookings?status=PENDING', 'GET', undefined, DEMO_HEADERS.staff))
    expect(res.status).toBe(200)
    const { bookings } = await res.json()
    expect(bookings.length).toBeGreaterThanOrEqual(2)
    for (const b of bookings) expect(b.status).toBe('PENDING')
    expect(bookings[0].participant.code).toBe('AG-7842')
  })
})
