// ============================================================
// Integration tests — C-IMP/SSIM inbound message switchboard
// ============================================================
import { beforeAll, describe, expect, test } from 'bun:test'
import { db } from '../../src/lib/db'
import { resetDb, seedFixture, jsonReq, DEMO_HEADERS } from '../helpers/fixture'
import { GET as listMessages, POST as postMessage } from '../../src/app/api/messages/route'

beforeAll(async () => {
  await resetDb()
  await seedFixture()
})

describe('POST /api/messages — SSIM ingestion', () => {
  const SSM = [
    'SSM',
    '1SSIM',
    '2SSM F 01JAN2601APR26 1234567 SQX501 LHEKHI A320 Y 0700 0900',
    '2SSM F 01JAN2601APR26 1234567 SQX502 LHEDXB B738 Y 0800 1130',
  ].join('\n')

  test('creates schedules from SSM', async () => {
    const res = await postMessage(jsonReq('/api/messages', 'POST', { content: SSM, channel: 'SITA' }))
    expect(res.status).toBe(201)
    const body = await res.json()
    expect(body.messageType).toBe('SSM')
    expect(body.schedulesCreated).toBe(2)
    const scheds = await db.schedule.findMany({ where: { flightNo: { startsWith: 'SQX5' } } })
    expect(scheds.length).toBe(2)
    expect(scheds[0].daysOfWeek).toBe('1234567')
  })

  test('idempotent re-ingestion (no duplicates)', async () => {
    const res = await postMessage(jsonReq('/api/messages', 'POST', { content: SSM }))
    const body = await res.json()
    expect(body.schedulesCreated).toBe(0)
  })

  test('parse errors logged as FAILED', async () => {
    const res = await postMessage(jsonReq('/api/messages', 'POST', { content: 'SSM\n1SSIM\n2SSM GARBAGE LINE' }))
    const body = await res.json()
    expect(body.parseErrors.length).toBeGreaterThan(0)
    const msg = await db.messageLog.findFirstOrThrow({ where: { id: body.messageId } })
    expect(msg.status).toBe('FAILED')
  })
})

describe('POST /api/messages — FSU inbound', () => {
  test('recognizes AWB reference in FSU payload', async () => {
    const content = 'FSU\n1SQX SQX LHEXXCA\n2FSU/RCS\n3RCS/20000005552 LHE/011230/'
    const res = await postMessage(jsonReq('/api/messages', 'POST', { content }))
    const body = await res.json()
    expect(body.messageType).toBe('FSU')
    expect(body.recognizedStatus).toBe('RCS')
    expect(body.awbNumber).toBe('555-20000002')
    expect(body.awbFound).toBe(false) // not issued yet in this fixture
  })

  test('malformed FSU logged FAILED', async () => {
    const res = await postMessage(jsonReq('/api/messages', 'POST', { content: 'FSU\nnothing useful here' }))
    const body = await res.json()
    expect(body.parseErrors).toBeTruthy()
  })
})

describe('POST /api/messages — other traffic logged', () => {
  test('unknown content stored as UNPARSED/RECEIVED', async () => {
    const res = await postMessage(jsonReq('/api/messages', 'POST', { content: 'FREE TEXT FROM SOME GDS', channel: 'EMAIL' }))
    const body = await res.json()
    expect(body.messageType).toBe('UNKNOWN')
    const msg = await db.messageLog.findFirstOrThrow({ where: { id: body.messageId } })
    expect(msg.direction).toBe('IN')
    expect(msg.status).toBe('RECEIVED')
  })
})

describe('GET /api/messages', () => {
  test('log listing with direction filter', async () => {
    const res = await listMessages(jsonReq('/api/messages?direction=IN', 'GET', undefined, DEMO_HEADERS.staff))
    const { messages } = await res.json()
    expect(messages.length).toBeGreaterThanOrEqual(3)
    for (const m of messages) expect(m.direction).toBe('IN')
  })
})
