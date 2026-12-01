// ============================================================
// Unit tests — SSIM parser (SSM/ASM) + schedule expansion
// ============================================================
import { describe, expect, test } from 'bun:test'
import {
  expandScheduleToFlights,
  parseSsim,
  parseSsimDate,
} from '../../src/lib/cargo/ssim-parser'

const VALID_SSM = [
  'SSM',
  '1SSIM',
  '2SSM F 01JAN2601APR26 127 SQX701 LHEDXB B738 Y 0830 1130',
  '/PERISHABLES PRIORITY',
  '2SSM F 01JAN2601APR26 1234567 SQX101 LHEJED B738 Y 0830 1130',
].join('\n')

describe('SSIM date parsing', () => {
  test('DDMMMYY tokens', () => {
    const d = parseSsimDate('01DEC26')
    expect(d).not.toBeNull()
    expect(d!.getUTCFullYear()).toBe(2026)
    expect(d!.getUTCMonth()).toBe(11)
    expect(d!.getUTCDate()).toBe(1)
  })

  test('case insensitive months, invalid tokens rejected', () => {
    expect(parseSsimDate('15feb27')?.getUTCMonth()).toBe(1)
    expect(parseSsimDate('32DEC26')).toBeNull()
    expect(parseSsimDate('00DEC26')).toBeNull()
    expect(parseSsimDate('15XXX26')).toBeNull()
    expect(parseSsimDate('15DEC')).toBeNull()
    expect(parseSsimDate('')).toBeNull()
  })
})

describe('SSM schedule parsing', () => {
  test('parses two schedules with continuation remarks', () => {
    const r = parseSsim(VALID_SSM)
    expect(r.errors).toEqual([])
    expect(r.schedules.length).toBe(2)
    const s1 = r.schedules[0]
    expect(s1.flightNo).toBe('SQX701')
    expect(s1.origin).toBe('LHE')
    expect(s1.destination).toBe('DXB')
    expect(s1.daysOfWeek).toBe('127')
    expect(s1.aircraftTypeCode).toBe('B738')
    expect(s1.stdTime).toBe('0830')
    expect(s1.staTime).toBe('1130')
    expect(s1.serviceType).toBe('F')
    expect(s1.remarks).toBe('PERISHABLES PRIORITY')
    expect(s1.validFrom.getUTCDate()).toBe(1)
  })

  test('rejects malformed date ranges, days, flight numbers, routes and times', () => {
    const cases: Array<[string, string]> = [
      ['bad date range', '2SSM F XX 1234567 SQX101 LHEJED B738 Y 0830 1130'],
      ['reversed dates', '2SSM F 01APR2601JAN26 1234567 SQX101 LHEJED B738 Y 0830 1130'],
      ['invalid days', '2SSM F 01JAN2601APR26 189 SQX101 LHEJED B738 Y 0830 1130'],
      ['invalid flight no', '2SSM F 01JAN2601APR26 1234567 1X101 LHEJED B738 Y 0830 1130'],
      ['invalid route', '2SSM F 01JAN2601APR26 1234567 SQX101 LHEJEDX B738 Y 0830 1130'],
      ['invalid times', '2SSM F 01JAN2601APR26 1234567 SQX101 LHEJED B738 Y 2430 1130'],
    ]
    for (const [label, line] of cases) {
      const r = parseSsim(`SSM\n1SSIM\n${line}`)
      expect(r.errors.length).toBeGreaterThan(0)
      expect(r.schedules.length).toBe(0)
    }
  })

  test('empty message reports an error', () => {
    expect(parseSsim('').errors.length).toBe(1)
    expect(parseSsim('SSM\n1SSIM').errors[0]).toContain('No SSM/ASM lines')
  })
})

describe('ASM advisory parsing', () => {
  test('CNL advisory parsed', () => {
    const r = parseSsim('ASM\n1SSIM\n2ASM CNL 01JAN2601APR26 1234567 SQX101 LHEJED')
    expect(r.errors).toEqual([])
    expect(r.advisories.length).toBe(1)
    expect(r.advisories[0].action).toBe('CNL')
    expect(r.advisories[0].flightNo).toBe('SQX101')
    expect(r.advisories[0].origin).toBe('LHE')
  })

  test('unsupported action rejected', () => {
    const r = parseSsim('2ASM DEL 01JAN2601APR26 1234567 SQX101 LHEJED')
    expect(r.advisories.length).toBe(0)
    expect(r.errors[0]).toContain('unsupported ASM action')
  })
})

describe('Schedule expansion (days of operation)', () => {
  const sched = parseSsim('2SSM F 01JAN2601APR26 127 SQX701 LHEDXB B738 Y 0830 1130').schedules[0]
  const defaults = { maxPayloadKg: 24000, maxVolumeM3: 120, uldPositions: 20 }

  test('Jan 1-11 2026 with days 127 yields Mon, Tue, Sun only (4 flights)', () => {
    // 2026-01-01 is a Thursday. Matching days: Jan 4 (Sun), Jan 5 (Mon), Jan 6 (Tue), Jan 11 (Sun)
    const flights = expandScheduleToFlights(sched, new Date(Date.UTC(2026, 0, 1)), new Date(Date.UTC(2026, 0, 11)), defaults)
    expect(flights.length).toBe(4)
    for (const f of flights) {
      const dow = f.std.getUTCDay() === 0 ? 7 : f.std.getUTCDay()
      expect([1, 2, 7]).toContain(dow)
    }
  })

  test('STD/STA applied, overnight rollover (+1) when STA <= STD', () => {
    const overnight = parseSsim('2SSM F 01JAN2601APR26 1 SQX901 LHEDXB B738 Y 2330 0030').schedules[0]
    const flights = expandScheduleToFlights(overnight, new Date(Date.UTC(2026, 0, 5)), new Date(Date.UTC(2026, 0, 5)), defaults)
    expect(flights.length).toBe(1)
    expect(flights[0].std.getUTCHours()).toBe(23)
    expect(flights[0].sta.getUTCDate()).toBe(6) // next day
    expect(flights[0].sta.getUTCHours()).toBe(0)
  })

  test('expansion respects schedule validity window', () => {
    // request flights in Feb but schedule also valid — fine; request before validFrom
    const limited = parseSsim('2SSM F 10JAN2601FEB26 1234567 SQX102 LHEISB A320 Y 0900 1000').schedules[0]
    const flights = expandScheduleToFlights(limited, new Date(Date.UTC(2026, 0, 1)), new Date(Date.UTC(2026, 0, 31)), defaults)
    // Jan 1-9 excluded by validFrom
    for (const f of flights) expect(f.std.getUTCDate()).toBeGreaterThanOrEqual(10)
    expect(flights.length).toBe(22) // Jan 10-31 inclusive = 22 days, all days of week
  })
})

// ============================================================
// Airline "LOCAL FOR CARGO" 200-char fixed-width SSIM format
// ============================================================
import { detectSsimFormat, type ParsedSchedule } from '../../src/lib/cargo/ssim-parser'

const pad200 = (s: string) => (s.length > 194 ? s.slice(0, 194) : s.padEnd(194, ' '))
const seqOf = (s: string, n: number) => pad200(s) + String(n).padStart(6, '0')

/** Build a synthetic LOCAL_CARGO file: header, season line, type-3 legs, trailer. */
function buildLocalCargoFile(legs: string[]): string {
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

const leg = (o: { flight: string; rot: string; legNo?: string; svc?: string; from: string; to: string; days: string; dep: string; std: string; arr: string; sta: string; ac: string }) =>
  '3 SQX' + o.flight.padStart(4, ' ') + o.rot + (o.legNo ?? '01') + (o.svc ?? 'J') + o.from + o.to +
  o.days.padEnd(7, ' ').slice(0, 7) + ' ' + o.dep + o.std + o.std + '+0500  ' + o.arr + o.sta + o.sta + '+0300  ' + o.ac

describe('LOCAL_CARGO format detection', () => {
  test('200-char lines detected as LOCAL_CARGO', () => {
    const sample = buildLocalCargoFile([leg({ flight: '149', rot: '01', from: '06NOV26', to: '06NOV26', days: '    5  ', dep: 'MUX', std: '2115', arr: 'DMM', sta: '2315', ac: '320' })])
    expect(detectSsimFormat(sample)).toBe('LOCAL_CARGO')
    expect(detectSsimFormat(VALID_SSM)).toBe('SSM')
  })
})

describe('LOCAL_CARGO parsing', () => {
  const SEASON = buildLocalCargoFile([
    // rotation 01: MUX->DMM on Friday 06NOV26 (one-day period)
    leg({ flight: '149', rot: '01', from: '06NOV26', to: '06NOV26', days: '    5  ', dep: 'MUX', std: '2115', arr: 'DMM', sta: '2315', ac: '320' }),
    // rotation 01 leg 02: return DMM->MUX departing early Saturday 07NOV26
    leg({ flight: '149', rot: '01', legNo: '02', from: '07NOV26', to: '07NOV26', days: '     6 ', dep: 'DMM', std: '0030', arr: 'MUX', sta: '0530', ac: '320' }),
    // weekly rotation across a month: KHI->JED daily (days 1234567) 01DEC26..07DEC26
    leg({ flight: '301', rot: '07', from: '01DEC26', to: '07DEC26', days: '1234567', dep: 'KHI', std: '0500', arr: 'JED', sta: '0830', ac: '777' }),
    // availability block: KHI->KHI with aircraft type in the flight field
    '3 SQXA3200101Y09NOV2609NOV261       KHI12001200+0500  KHI06590659+0500  32A',
    // availability block with valid-looking flight number, same station
    leg({ flight: 'BGY', rot: '01', from: '10DEC26', to: '14JAN27', days: '1234567', dep: 'KHI', std: '0500', arr: 'KHI', sta: '0459', ac: '777' }),
  ])

  const result = parseSsim(SEASON)

  test('format, season header and counts', () => {
    expect(result.format).toBe('LOCAL_CARGO')
    expect(result.season?.code).toBe('W26')
    expect(result.season?.from?.toISOString()).toBe('2026-11-06T00:00:00.000Z')
    expect(result.season?.to?.toISOString()).toBe('2027-03-27T00:00:00.000Z')
    expect(result.season?.fileDate?.toISOString()).toBe('2026-11-02T00:00:00.000Z')
    expect(result.errors.length).toBe(0)
    expect(result.availabilityBlocks).toBe(2)
    expect(result.schedules.length).toBe(3)
  })

  test('type-3 fields decoded at the right offsets', () => {
    const s = result.schedules[0] as ParsedSchedule
    expect(s.flightNo).toBe('SQX149')
    expect(s.origin).toBe('MUX')
    expect(s.destination).toBe('DMM')
    expect(s.stdTime).toBe('2115')
    expect(s.staTime).toBe('2315')
    expect(s.daysOfWeek).toBe('5')
    expect(s.aircraftTypeCode).toBe('320')
    expect(s.rotation).toBe('01')
    expect(s.legNo).toBe('01')
    expect(s.depUtcOffset).toBe('+0500')
    expect(s.arrUtcOffset).toBe('+0300')
    expect(s.validFrom.toISOString()).toBe('2026-11-06T00:00:00.000Z')
  })

  test('both legs of one rotation survive (per-leg upsert key)', () => {
    const legs = result.schedules.filter((s) => s.flightNo === 'SQX149')
    expect(legs.length).toBe(2)
    expect(legs.map((l) => l.legNo).sort()).toEqual(['01', '02'])
    // leg-02 is the overnight return (STA 0530 next morning)
    expect(legs[1].stdTime).toBe('0030')
  })

  test('stats aggregated', () => {
    expect(result.stats?.uniqueFlights).toBe(2) // SQX149 + SQX301
    expect(result.stats?.stations).toBe(4) // MUX, DMM, KHI, JED
    expect(result.stats?.aircraftTypes).toContain('777')
  })

  test('availability blocks are not materialized as flights', () => {
    // 7 days x 1 leg + 1 + 1 = 9 flights total expected from 3 schedules
    const defaults = { maxPayloadKg: 20000, maxVolumeM3: 120, uldPositions: 14 }
    const all = result.schedules.flatMap((s) => expandScheduleToFlights(s, new Date(Date.UTC(2026, 10, 6)), new Date(Date.UTC(2026, 11, 7)), defaults))
    expect(all.length).toBe(9)
    expect(all.every((f) => f.origin !== f.destination)).toBe(true)
  })

  test('idempotent duplicate collapse', () => {
    const dup = parseSsim(SEASON + SEASON)
    expect(dup.schedules.length).toBe(3) // schedule records collapse
    expect(dup.duplicates).toBe(3) // SQX149 leg01 + leg02 + SQX301
    expect(dup.availabilityBlocks).toBe(4) // availability counted per occurrence (2 per copy)
  })
})
