// ============================================================
// Integration tests — AWB stock API (create, allocate, issue, alert)
// ============================================================
import { beforeAll, describe, expect, test } from 'bun:test'
import { db } from '../../src/lib/db'
import { resetDb, seedFixture, jsonReq, DEMO_HEADERS } from '../helpers/fixture'
import { GET as listStock, POST as createStock } from '../../src/app/api/awb-stock/route'
import { PATCH as patchStock } from '../../src/app/api/awb-stock/[id]/route'
import { POST as issueAwb } from '../../src/app/api/awb/route'
import { validateAwbNumber } from '../../src/lib/cargo/awb'

let fx: Awaited<ReturnType<typeof seedFixture>>

beforeAll(async () => {
  await resetDb()
  fx = await seedFixture()
})

describe('POST /api/awb-stock — range creation', () => {
  test('admin creates a range', async () => {
    const res = await createStock(jsonReq('/api/awb-stock', 'POST', { prefix: '555', rangeStart: '3000000', rangeEnd: '3000099' }, DEMO_HEADERS.admin))
    expect(res.status).toBe(201)
    const { stock } = await res.json()
    expect(stock.nextSerial).toBe('3000000')
    expect(stock.status).toBe('IN_STOCK')
  })

  test('staff can create; overlapping range rejected; malformed rejected', async () => {
    const okRes = await createStock(jsonReq('/api/awb-stock', 'POST', { prefix: '555', rangeStart: '3100000', rangeEnd: '3100049' }, DEMO_HEADERS.staff))
    expect(okRes.status).toBe(201)

    const overlap = await createStock(jsonReq('/api/awb-stock', 'POST', { prefix: '555', rangeStart: '3100040', rangeEnd: '3100060' }, DEMO_HEADERS.staff))
    expect(overlap.status).toBe(409)

    const bad = await createStock(jsonReq('/api/awb-stock', 'POST', { prefix: '555', rangeStart: '3200000', rangeEnd: '3200000X' }, DEMO_HEADERS.staff))
    expect(bad.status).toBe(422)
  })

  test('RBAC: AGENT and GUEST cannot create ranges', async () => {
    const r1 = await createStock(jsonReq('/api/awb-stock', 'POST', { prefix: '555', rangeStart: '3300000', rangeEnd: '3300099' }, DEMO_HEADERS.agent1))
    expect(r1.status).toBe(403)
    const r2 = await createStock(jsonReq('/api/awb-stock', 'POST', { prefix: '555', rangeStart: '3300000', rangeEnd: '3300099' }, DEMO_HEADERS.none))
    expect(r2.status).toBe(401)
  })
})

describe('PATCH /api/awb-stock/[id] — allocation lifecycle', () => {
  test('allocate range to agent, then release, then mark lost', async () => {
    const created = await db.awbStock.findFirstOrThrow({ where: { rangeStart: '3100000' } })

    const alloc = await patchStock(
      jsonReq(`/api/awb-stock/${created.id}`, 'PATCH', { action: 'ALLOCATE', assignee: 'AG-7842' }, DEMO_HEADERS.staff),
      { params: Promise.resolve({ id: created.id }) },
    )
    expect(alloc.status).toBe(200)
    expect((await alloc.json()).stock.assignedTo).toBe('AG-7842')

    const rel = await patchStock(
      jsonReq(`/api/awb-stock/${created.id}`, 'PATCH', { action: 'RELEASE' }, DEMO_HEADERS.staff),
      { params: Promise.resolve({ id: created.id }) },
    )
    expect(rel.status).toBe(200)
    expect((await rel.json()).stock.assignedTo).toBeNull()

    const lost = await patchStock(
      jsonReq(`/api/awb-stock/${created.id}`, 'PATCH', { action: 'MARK_LOST' }, DEMO_HEADERS.staff),
      { params: Promise.resolve({ id: created.id }) },
    )
    expect(lost.status).toBe(200)
    expect((await lost.json()).stock.status).toBe('LOST')

    // audit trail written for allocation
    const audits = await db.auditLog.findMany({ where: { entity: 'AwbStock', entityId: created.id } })
    expect(audits.length).toBeGreaterThanOrEqual(3)
  })

  test('AGENT cannot allocate ranges (IDOR guard)', async () => {
    const created = await db.awbStock.findFirstOrThrow({ where: { rangeStart: '3000000' } })
    const res = await patchStock(
      jsonReq(`/api/awb-stock/${created.id}`, 'PATCH', { action: 'ALLOCATE', assignee: 'AG-7842' }, DEMO_HEADERS.agent1),
      { params: Promise.resolve({ id: created.id }) },
    )
    expect(res.status).toBe(403)
  })
})

describe('GET /api/awb-stock — utilization + alerts', () => {
  test('lists ranges with computed utilization and low-stock flag', async () => {
    const res = await listStock(jsonReq('/api/awb-stock', 'GET', undefined, DEMO_HEADERS.staff))
    expect(res.status).toBe(200)
    const { stocks, summary } = await res.json()
    expect(stocks.length).toBeGreaterThanOrEqual(2)
    const mine = stocks.find((s: { rangeStart: string }) => s.rangeStart === '3000000')
    expect(mine.utilizationPct).toBe(0)
    expect(mine.serialsLeft).toBe(100)
    expect(typeof summary.totalRemaining).toBe('number')
  })
})

describe('stock consumption via AWB issuance', () => {
  test('issuing consumes the next serial with correct check digit', async () => {
    // isolate: only our 3000000 block exists (issuance takes FIFO order)
    await db.awbStock.deleteMany()
    const block = await db.awbStock.create({ data: { prefix: '555', rangeStart: '3000000', rangeEnd: '3000099', nextSerial: '3000000', status: 'IN_STOCK' } })
    const res = await issueAwb(
      jsonReq('/api/awb', 'POST', { origin: 'LHE', destination: 'JED', pieces: 5, grossWeightKg: 70, volumeM3: 0.4, shipperName: 'S', consigneeName: 'C' }, DEMO_HEADERS.staff),
    )
    expect(res.status).toBe(201)
    const { awb } = await res.json()
    expect(validateAwbNumber(awb.number).valid).toBe(true)
    expect(awb.number.startsWith('555-3000000')).toBe(true)

    const after = await db.awbStock.findFirstOrThrow({ where: { id: block.id } })
    expect(Number(after.nextSerial)).toBe(3000001)
    expect(after.status).toBe('IN_USE')
  })

  test('exhausted range blocks issuance with a clear error', async () => {
    await db.awbStock.deleteMany() // only the tiny range exists
    await db.awbStock.create({ data: { prefix: '555', rangeStart: '4000000', rangeEnd: '4000001', nextSerial: '4000000', status: 'IN_STOCK' } })
    for (let i = 0; i < 2; i++) {
      const r = await issueAwb(
        jsonReq('/api/awb', 'POST', { origin: 'LHE', destination: 'KHI', pieces: 1, grossWeightKg: 10, volumeM3: 0.02, shipperName: 'S', consigneeName: 'C' }, DEMO_HEADERS.staff),
      )
      expect(r.status).toBe(201)
    }
    const third = await issueAwb(
      jsonReq('/api/awb', 'POST', { origin: 'LHE', destination: 'KHI', pieces: 1, grossWeightKg: 10, volumeM3: 0.02, shipperName: 'S', consigneeName: 'C' }, DEMO_HEADERS.staff),
    )
    expect(third.status).toBe(400)
    expect((await third.json()).error).toContain('stock')
  })
})
