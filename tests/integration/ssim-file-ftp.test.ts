// ============================================================
// Integration tests — SSIM file upload / FTP ingest / export
// Covers the QA fixes:
//  1. SSIM FILE UPLOAD (multipart) — airline "LOCAL FOR CARGO" format
//  2. NO 14-DAY RESTRICTION — full season materialized by default
//  3. SSIM EXPORT — schedules & materialized flights, round-trip safe
//  4. FTP ingest — ftp:// fetch against an in-process FTP server
//  5. RBAC — schedule.import/export denied for non-airline roles
// ============================================================
import { beforeAll, afterAll, describe, expect, test } from 'bun:test'
import net from 'node:net'
import { db } from '../../src/lib/db'
import { resetDb, seedFixture, DEMO_HEADERS } from '../helpers/fixture'
import { parseSsim } from '../../src/lib/cargo/ssim-parser'
import { POST as importSsim } from '../../src/app/api/flights/import-ssim/route'
import { GET as exportSsimRoute } from '../../src/app/api/flights/export-ssim/route'

// ---------------------------------------------------------------
// Synthetic W26 "LOCAL FOR CARGO" season file (deterministic).
// The suite used to import a real operator file straight from disk —
// machine-specific, unshippable and not committed. The generator
// below emits the same shape: 200-char CRLF records, type-1/2 header,
// 2646 single-day rotation legs spread over 06NOV26..27MAR27 (incl.
// AT5 / 777 / 320 equipment) and 22 same-station availability blocks
// → 2668 type-3 records, ~1 materialized flight per leg.
// ---------------------------------------------------------------
const SEASON_FROM = new Date(Date.UTC(2026, 10, 6)) // 06NOV26
const SEASON_DAYS = 142 // 06NOV26 .. 27MAR27 inclusive

const pad200 = (s: string) => (s.length > 194 ? s.slice(0, 194) : s.padEnd(194, ' '))
const seqOf = (s: string, n: number) => pad200(s) + String(n).padStart(6, '0')

const ROUTE_POOL = [
  ['MUX', 'DMM'], ['KHI', 'JED'], ['LHE', 'DXB'], ['ISB', 'DXB'], ['KHI', 'DXB'],
  ['LHE', 'BKK'], ['KHI', 'FRA'], ['LHE', 'LHR'], ['KHI', 'RUH'], ['ISB', 'JED'],
  ['MUX', 'KHI'], ['GIL', 'ISB'], ['LHE', 'KHI'], ['KHI', 'BKK'], ['DXB', 'LHE'],
] as const

const MONTHS = 'JANFEBMARAPRMAYJUNJULAUGSEPOCTNOVDEC'
const ddmmyy = (d: Date) => {
  const mon = MONTHS.slice(d.getUTCMonth() * 3, d.getUTCMonth() * 3 + 3)
  return `${String(d.getUTCDate()).padStart(2, '0')}${mon}${String(d.getUTCFullYear() % 100).padStart(2, '0')}`
}
/** SSIM day-of-operation digit (1=Mon .. 7=Sun) of a UTC date. */
const dayDigit = (d: Date) => ((d.getUTCDay() + 6) % 7) + 1
/** 7-column days field with the digit at the weekday position. */
const daysField = (d: Date) => {
  const wd = dayDigit(d)
  return ' '.repeat(wd - 1) + String(wd) + ' '.repeat(7 - wd)
}

const seasonLeg = (o: { flight: string; rot: string; legNo?: string; svc?: string; from: string; to: string; days: string; dep: string; std: string; arr: string; sta: string; ac: string }) =>
  '3 SQX' + o.flight.padStart(4, ' ') + o.rot + (o.legNo ?? '01') + (o.svc ?? 'J') + o.from + o.to +
  o.days.padEnd(7, ' ').slice(0, 7) + ' ' + o.dep + o.std + o.std + '+0500  ' + o.arr + o.sta + o.sta + '+0300  ' + o.ac

/** Deterministic LCG (stable across runs and machines). */
function makeRng(seed: number) {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 4294967296
  }
}

function buildSeasonFile(): string {
  const rand = makeRng(2026)
  const BOOKABLE = 2646
  const AVAILABILITY = 22
  const legs: string[] = []
  // SQX149 rot01 leg01 — the export round-trip test anchors on this leg
  legs.push(seasonLeg({ flight: '149', rot: '01', from: '06NOV26', to: '06NOV26', days: '    5  ', dep: 'MUX', std: '2115', arr: 'DMM', sta: '2315', ac: '320' }))
  // 22 same-station availability windows (counted, never materialized)
  for (let i = 0; i < AVAILABILITY; i++) {
    const day = new Date(SEASON_FROM.getTime() + Math.floor((i * SEASON_DAYS) / AVAILABILITY) * 86400000)
    legs.push(seasonLeg({ flight: 'A320', rot: String((i % 49) + 1).padStart(2, '0'), svc: 'Y', from: ddmmyy(day), to: ddmmyy(day), days: '1234567', dep: 'KHI', std: '1200', arr: 'KHI', sta: '0659', ac: '32A' }))
  }
  // bookable legs — unique (flight, rotation) per index, dates spread over the season
  for (let i = 0; legs.length < BOOKABLE + AVAILABILITY; i++) {
    const day = new Date(SEASON_FROM.getTime() + ((i * 37) % SEASON_DAYS) * 86400000)
    const from = ddmmyy(day)
    const [dep, arr] = ROUTE_POOL[i % ROUTE_POOL.length]
    const rot = String((Math.floor(i / ROUTE_POOL.length) % 49) + 1).padStart(2, '0')
    const flight = String(100 + (i % 900))
    const stdH = Math.floor(rand() * 24)
    const std = String(stdH).padStart(2, '0') + ['00', '15', '30', '45'][i % 4]
    const staH = (stdH + 2 + (i % 4)) % 24
    const sta = String(staH).padStart(2, '0') + ['30', '45', '00', '15'][i % 4]
    // deterministic equipment mix — AT5 and 777 must exist (payload-fallback assertions)
    const ac = i % 97 === 0 ? 'AT5' : i % 53 === 0 ? '777' : i % 31 === 0 ? '388' : ['320', '77W', '77E', '77F', '773', 'A332'][i % 6]
    legs.push(seasonLeg({ flight, rot, from, to: from, days: daysField(day), dep, std, arr, sta, ac }))
  }
  const lines: string[] = []
  let seq = 1
  lines.push(seqOf('1AIRLINE STANDARD SCHEDULE DATA SET', seq++))
  for (let i = 0; i < 13; i++) lines.push(seqOf('0'.repeat(200), 0)) // zero fillers (no seq)
  lines.push(seqOf('2LSQX     W26 06NOV2627MAR2702NOV26SSIM ', seq++))
  for (const l of legs) lines.push(seqOf(l, seq++))
  const lastDataSeq = seq - 1
  lines.push(pad200(`5 SQX`) + `${String(lastDataSeq).padStart(6, '0')}E${String(seq).padStart(6, '0')}`)
  return lines.join('\r\n') + '\r\n'
}

const SEASON_FILE = buildSeasonFile()

const importReq = {
  json: (body: unknown, role = 'staff') =>
    new Request('http://test.local/api/flights/import-ssim', {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...DEMO_HEADERS[role] },
      body: JSON.stringify(body),
    }),
  multipart: (filename: string, content: string, role = 'staff', extra: Record<string, string> = {}) => {
    const fd = new FormData()
    fd.append('file', new File([content], filename, { type: 'text/plain' }))
    for (const [k, v] of Object.entries(extra)) fd.append(k, v)
    return new Request('http://test.local/api/flights/import-ssim', {
      method: 'POST',
      headers: { ...DEMO_HEADERS[role] },
      body: fd,
    })
  },
}

beforeAll(async () => {
  await resetDb()
  await seedFixture()
})

// ---------------------------------------------------------------
// 1+2. multipart file upload of the synthetic W26 season file — no 14-day cap
// ---------------------------------------------------------------
describe('POST /api/flights/import-ssim — file upload (LOCAL_CARGO format)', () => {
  test('imports the synthetic W26 season file: full season materialized', async () => {
    const res = await importSsim(importReq.multipart('SSIM SQX W26.txt', SEASON_FILE))
    expect(res.status).toBe(201)
    const body = await res.json()

    expect(body.format).toBe('LOCAL_CARGO')
    expect(body.filename).toBe('SSIM SQX W26.txt')
    // 2,646 bookable legs + 22 availability blocks = 2,668 type-3 records
    expect(body.stats.legs).toBe(2668)
    expect(body.availabilityBlocks).toBe(22)
    expect(body.errors.length).toBe(0)
    // window = FULL season 06NOV26 -> 27MAR27 (14-day cap would be ~now+14d)
    expect(body.window.source).toBe('file')
    expect(body.window.from.startsWith('2026-11-06')).toBe(true)
    expect(body.window.to.startsWith('2027-03-27')).toBe(true)
    // schedules for every rotation leg
    expect(body.schedulesCreated).toBe(2646)

    const flightsCreated = body.flightsCreated
    expect(flightsCreated).toBeGreaterThan(2600) // ~1 flight per leg on its period days
    expect(flightsCreated).toBeLessThan(20000)

    // no 14-day window: flights must exist FAR beyond 14 days from import
    const lateFlights = await db.flight.count({
      where: { flightNo: { startsWith: 'SQX' }, std: { gte: new Date('2027-03-01T00:00:00Z') } },
    })
    expect(lateFlights).toBeGreaterThan(50) // March 2027 flights materialized

    // materialized flights carry the file aircraft codes + payload fallbacks
    const atr = await db.flight.findFirst({ where: { aircraftTypeCode: 'AT5' } })
    expect(atr).not.toBeNull()
    expect(atr!.maxPayloadKg).toBe(1000) // AT5 fallback (NOT the generic 20t)
    const wide = await db.flight.findFirst({ where: { aircraftTypeCode: '777' } })
    expect(wide!.maxPayloadKg).toBe(22000)
  }, 60000)

  test('re-import is idempotent (updates, no duplicates)', async () => {
    const res = await importSsim(importReq.multipart('SSIM SQX W26.txt', SEASON_FILE))
    const body = await res.json()
    expect(res.status).toBe(201)
    expect(body.schedulesCreated).toBe(0)
    expect(body.schedulesUpdated).toBe(2646)
    expect(body.flightsCreated).toBe(0)
    const schedCount = await db.schedule.count({ where: { flightNo: { startsWith: 'SQX' } } })
    expect(schedCount).toBe(2646)
  }, 60000)

  test('same-station availability windows are NOT bookable flights', async () => {
    // KHI->KHI availability records must not exist as flights at all
    const sameStation = (await db.$queryRawUnsafe<{ n: number }[]>(`SELECT COUNT(*) as n FROM Flight WHERE origin = destination`)) as Array<{ n: number }>
    expect(Number(sameStation[0].n)).toBe(0)
  })

  test('RBAC: agent cannot import schedules (403), guest gets 401', async () => {
    const agentRes = await importSsim(importReq.multipart('x.txt', SEASON_FILE, 'agent1'))
    expect(agentRes.status).toBe(403)
    const noneRes = await importSsim(importReq.multipart('x.txt', SEASON_FILE, 'none'))
    expect(noneRes.status).toBe(401)
  }, 30000)
})

// ---------------------------------------------------------------
// window override still available (explicit, optional)
// ---------------------------------------------------------------
describe('POST /api/flights/import-ssim — optional explicit window', () => {
  test('explicit window narrows materialization when requested', async () => {
    // day marker '4' (Thursday): 10DEC26 is a Thursday -> 1 flight in a 10-11 DEC window
    const singleLeg = '3 SQX 8110101J10DEC2614DEC26   4    KHI09000900+0500  DXB10301030+0400  773               '
    const header = '1AIRLINE STANDARD SCHEDULE DATA SET'.padEnd(200) + '\r\n2LSQX     W26 06NOV2627MAR2702NOV26SSIM '.padEnd(200) + '\r\n'
    const content = header + singleLeg.padEnd(200) + '\r\n'
    // window: 10-11 DEC only -> Thu 10DEC26 matches -> exactly 1 flight
    const res = await importSsim(importReq.multipart('mini.txt', content, 'staff', {
      fromDate: new Date('2026-12-10T00:00:00Z').toISOString(),
      toDate: new Date('2026-12-11T00:00:00Z').toISOString(),
    }))
    expect(res.status).toBe(201)
    const body = await res.json()
    expect(body.window.source).toBe('explicit')
    expect(body.flightsCreated).toBe(1)
    expect(body.window.from.startsWith('2026-12-10')).toBe(true)
  })
})

// ---------------------------------------------------------------
// 3. export — round-trip safe
// ---------------------------------------------------------------
describe('GET /api/flights/export-ssim', () => {
  test('schedules export re-parses to the same schedules (round-trip)', async () => {
    const res = await exportSsimRoute(new Request('http://test.local/api/flights/export-ssim?mode=schedules', { headers: DEMO_HEADERS.staff }))
    expect(res.status).toBe(200)
    expect(res.headers.get('content-disposition')).toContain('attachment; filename="SSIM_')
    const text = await res.text()
    const lines = text.split('\r\n').filter((l) => l.length > 0)
    expect(lines[0].startsWith('1AIRLINE STANDARD SCHEDULE DATA SET')).toBe(true)
    const type3 = lines.filter((l) => l.startsWith('3'))
    expect(type3.length).toBe(2646 + 1) // season legs + the SQX811 mini file

    // round-trip through the parser
    const rt = parseSsim(text)
    expect(rt.format).toBe('LOCAL_CARGO')
    expect(rt.errors.length).toBe(0)
    expect(rt.schedules.length).toBe(2646 + 1)
    const sqx149 = rt.schedules.find((s) => s.flightNo === 'SQX149' && s.origin === 'MUX')
    expect(sqx149).toBeDefined()
    expect(sqx149!.stdTime).toBe('2115')
    expect(sqx149!.staTime).toBe('2315')
    expect(sqx149!.daysOfWeek).toBe('5')
    expect(sqx149!.rotation).toBe('01')
  }, 60000)

  test('flights export emits one record per materialized flight', async () => {
    const res = await exportSsimRoute(new Request('http://test.local/api/flights/export-ssim?mode=flights', { headers: DEMO_HEADERS.staff }))
    expect(res.status).toBe(200)
    const text = await res.text()
    const rt = parseSsim(text)
    expect(rt.errors.length).toBe(0)
    const totalFlights = await db.flight.count()
    expect(rt.schedules.length).toBe(totalFlights)
  }, 60000)

  test('RBAC: GHA cannot export (403)', async () => {
    const res = await exportSsimRoute(new Request('http://test.local/api/flights/export-ssim', { headers: DEMO_HEADERS.gha }))
    const body = await res.json()
    expect(res.status).toBe(403)
    void body
  })
})

// ---------------------------------------------------------------
// 4. FTP ingest — in-process RFC959 mini server (passive mode)
// ---------------------------------------------------------------
function startMiniFtp(fileContent: string, opts?: { requireAuth?: boolean }) {
  let dataServer: net.Server | null = null
  let dataPort = 0
  let dataSock: net.Socket | null = null

  const server = net.createServer((socket) => {
    let passOk = !opts?.requireAuth
    socket.write('220 ACMS mini FTP ready\r\n')
    let buf = ''
    socket.on('data', (chunk) => {
      buf += chunk.toString()
      let idx: number
      while ((idx = buf.indexOf('\r\n')) !== -1) {
        const cmd = buf.slice(0, idx).trim()
        buf = buf.slice(idx + 2)
        const verb = cmd.split(' ')[0].toUpperCase()
        if (verb === 'USER') {
          socket.write(opts?.requireAuth && cmd.split(' ')[1] !== 'cargo' ? '530 bad user\r\n' : '331 send pass\r\n')
        } else if (verb === 'PASS') {
          if (opts?.requireAuth && cmd.split(' ')[1] !== 'ssim2026') socket.write('530 bad pass\r\n')
          else { passOk = true; socket.write('230 logged in\r\n') }
        } else if (verb === 'TYPE') {
          socket.write('200 type set\r\n')
        } else if (verb === 'PASV') {
          dataServer = net.createServer((dsock) => { dataSock = dsock })
          dataServer.listen(0, '127.0.0.1', () => {
            dataPort = (dataServer!.address() as net.AddressInfo).port
            const p1 = Math.floor(dataPort / 256)
            const p2 = dataPort % 256
            socket.write(`227 Entering Passive Mode (127,0,0,1,${p1},${p2})\r\n`)
          })
        } else if (verb === 'RETR') {
          if (!passOk) { socket.write('530 not logged in\r\n'); continue }
          if (cmd.split(' ')[1] !== 'outbound/W26.txt') { socket.write('550 no such file\r\n'); continue }
          socket.write('150 opening data connection\r\n')
          const timer = setInterval(() => {
            if (dataSock && dataPort) {
              clearInterval(timer)
              const dsock = dataSock
              dataSock = null
              dsock.on('close', () => socket.write('226 transfer complete\r\n'))
              dsock.end(fileContent, 'utf8')
            }
          }, 5)
        } else if (verb === 'QUIT') {
          socket.write('221 bye\r\n')
          socket.end()
        } else {
          socket.write('502 not implemented\r\n')
        }
      }
    })
  })
  return new Promise<{ server: net.Server; port: number }>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve({ server, port: (server.address() as net.AddressInfo).port }))
  })
}

describe('POST /api/flights/import-ssim — ftp:// ingest', () => {
  let ftp: { server: net.Server; port: number }

  beforeAll(async () => {
    ftp = await startMiniFtp(SEASON_FILE)
  })
  afterAll(() => {
    ftp?.server.close()
  })

  test('fetches the SSIM file over ftp:// and imports it', async () => {
    const res = await importSsim(importReq.json({ url: `ftp://ops:secret@127.0.0.1:${ftp.port}/outbound/W26.txt` }))
    expect(res.status).toBe(201)
    const body = await res.json()
    expect(body.format).toBe('LOCAL_CARGO')
    expect(body.filename).toBe('W26.txt')
    // the first import already stored everything — this must be pure update
    expect(body.schedulesCreated).toBe(0)
    expect(body.flightsCreated).toBe(0)
  }, 30000)

  test('non-ftp schemes are rejected', async () => {
    const res = await importSsim(importReq.json({ url: `http://127.0.0.1:${ftp.port}/W26.txt` }))
    const body = await res.json()
    expect(res.status).toBe(422)
    expect(body.error).toContain('ftp://')
  })

  test('wrong credentials surface a clean FTP error', async () => {
    const authFtp = await startMiniFtp(SEASON_FILE, { requireAuth: true })
    try {
      // valid USER (cargo) -> 331, then bad PASS -> 530
      const res = await importSsim(importReq.json({ url: `ftp://cargo:WRONG@127.0.0.1:${authFtp.port}/outbound/W26.txt` }))
      const body = await res.json()
      expect(res.status).toBeGreaterThanOrEqual(400)
      expect(body.error).toContain('PASS')
      expect(JSON.stringify(body)).not.toContain('WRONG@') // credentials never echoed
    } finally {
      authFtp.server.close()
    }
  }, 30000)

  test('missing file returns 550-based error', async () => {
    const res = await importSsim(importReq.json({ url: `ftp://127.0.0.1:${ftp.port}/nope/missing.txt` }))
    const body = await res.json()
    expect(res.status).toBe(400)
    expect(body.error).toContain('RETR')
  }, 30000)
})
