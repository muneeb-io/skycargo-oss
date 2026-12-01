// ============================================================
// Unit tests — IATA reference data extracted from the uploaded
// manuals (SSIM 2011 → Ed36 reconciliation, IGOM Ed 12, ICHM sample)
// ============================================================
import { describe, expect, test } from 'bun:test'
import {
  AIRCRAFT_TYPES,
  POST_2011_ADDITIONS,
  REJECT_REASONS,
  SERVICE_TYPES,
  decodeServiceType,
  isKnownAircraftType,
  lookupAircraftType,
} from '../../src/lib/iata/ssim-reference'
import {
  ICAO_NUMBER_PRONUNCIATION,
  ICAO_PHONETIC_ALPHABET,
  IGOM_LOAD_CONTROL_MESSAGES,
  IGOM_TURNAROUND_PHASES,
  phoneticReadback,
} from '../../src/lib/iata/igom'
import {
  ICHM_PROCESS_CHAIN,
  ICHM_SLA_MEASUREMENT_METHODS,
  ICHM_STANDARD_LABELS,
  ichmChaptersForModule,
} from '../../src/lib/iata/ichm'
import { parseSsim, expandScheduleToFlights } from '../../src/lib/cargo/ssim-parser'

// ---------- SSIM Appendix C · service types ----------
describe('SSIM service types (Appendix C)', () => {
  test('full 2011/Ed36 code set present', () => {
    const codes = SERVICE_TYPES.map((s) => s.code)
    for (const c of ['J', 'S', 'U', 'F', 'V', 'M', 'Q', 'G', 'B', 'A', 'R', 'C', 'O', 'H', 'L', 'P', 'T', 'K', 'D', 'E', 'W', 'X', 'I', 'N']) {
      expect(codes).toContain(c)
    }
    expect(codes.length).toBe(new Set(codes).size) // unique
  })

  test('cargo-critical descriptions decode', () => {
    const f = decodeServiceType('F')
    expect(f?.operation).toBe('Cargo/Mail')
    expect(f?.description).toContain('Loose loaded')
    expect(decodeServiceType('M')?.description).toBe('Mail only')
    expect(decodeServiceType('H')?.application).toBe('Charter')
    // case-insensitive + unknown
    expect(decodeServiceType('j')?.code).toBe('J')
    expect(decodeServiceType('Z')).toBeUndefined()
    expect(decodeServiceType(null)).toBeUndefined()
    expect(decodeServiceType('')).toBeUndefined()
  })
})

// ---------- SSIM Appendix E · reject reasons ----------
describe('SSIM reject reasons (Appendix E)', () => {
  test('standard texts present and unique', () => {
    expect(REJECT_REASONS).toContain('SERVICE TYPE CODE INVALID')
    expect(REJECT_REASONS).toContain('STATION CODE INVALID')
    expect(REJECT_REASONS).toContain('UNAUTHORISED TO AMEND THIS FLIGHT')
    expect(REJECT_REASONS.length).toBe(new Set(REJECT_REASONS).size)
    expect(REJECT_REASONS.length).toBeGreaterThanOrEqual(85)
  })
})

// ---------- SSIM Appendix A · aircraft types ----------
describe('SSIM aircraft types (Appendix A)', () => {
  test('2011 encoding list extracted with groups', () => {
    const w = lookupAircraftType('77W')
    expect(w?.name).toContain('777-300ER')
    expect(w?.group).toBe('777')
    expect(lookupAircraftType('74N')?.name).toContain('747-8F')
    expect(lookupAircraftType('32A')?.group).toBe('32S')
    expect(lookupAircraftType('388')?.name).toContain('A380')
  })

  test('post-2011 additions merged into catalogue', () => {
    expect(lookupAircraftType('7M8')?.name).toContain('MAX 8')
    expect(lookupAircraftType('78X')?.name).toContain('787-10')
    expect(lookupAircraftType('32Q')?.name).toContain('A321neo')
    expect(lookupAircraftType('77F')?.name).toContain('Freighter')
    expect(POST_2011_ADDITIONS.every((a) => !AIRCRAFT_TYPES.some((b) => b.code === a.code))).toBe(true)
  })

  test('lookup helpers robust', () => {
    expect(isKnownAircraftType('77W')).toBe(true)
    expect(isKnownAircraftType(' 32q ')).toBe(true)
    expect(isKnownAircraftType('ZZZ')).toBe(false)
    expect(lookupAircraftType(null)).toBeUndefined()
    expect(lookupAircraftType('')).toBeUndefined()
    // all codes unique across merged catalogue
    const all = [...AIRCRAFT_TYPES, ...POST_2011_ADDITIONS].map((a) => a.code)
    expect(all.length).toBe(new Set(all).size)
  })
})

// ---------- IGOM Ed 12 ----------
describe('IGOM turnaround phases', () => {
  test('covers arrival → unload → load → departure with refs', () => {
    expect(IGOM_TURNAROUND_PHASES.map((p) => p.key)).toEqual(['ARRIVAL', 'UNLOAD', 'LOAD', 'DEPARTURE'])
    expect(IGOM_TURNAROUND_PHASES.every((p) => p.igomRef.startsWith('IGOM '))).toBe(true)
    expect(IGOM_TURNAROUND_PHASES.find((p) => p.key === 'LOAD')?.checks.join(' ')).toContain('LIR')
    expect(IGOM_TURNAROUND_PHASES.find((p) => p.key === 'UNLOAD')?.checks.join(' ')).toContain('LDM/CPM/OIR')
  })

  test('phonetic alphabet + readback', () => {
    expect(Object.keys(ICAO_PHONETIC_ALPHABET).length).toBe(26)
    expect(ICAO_PHONETIC_ALPHABET.A).toBe('ALFA')
    expect(Object.keys(ICAO_NUMBER_PRONUNCIATION).length).toBe(10)
    expect(phoneticReadback('SQX149')).toBe('SIERRA QUEBEC XRAY WUN FOW-ER NIN-ER')
    expect(phoneticReadback('')).toBe('')
  })

  test('load control message vocabulary', () => {
    const codes = IGOM_LOAD_CONTROL_MESSAGES.map((m) => m.code)
    expect(codes).toEqual(['LIR', 'LDM', 'CPM', 'OIR'])
    expect(IGOM_LOAD_CONTROL_MESSAGES.every((m) => m.acmsUse.length > 3)).toBe(true)
  })
})

// ---------- ICHM process chain ----------
describe('ICHM process chain', () => {
  test('19 chapters with module mapping', () => {
    expect(ICHM_PROCESS_CHAIN.length).toBe(19)
    expect(ICHM_PROCESS_CHAIN.map((c) => c.chapter)).toEqual(Array.from({ length: 19 }, (_, i) => i + 1))
    const ch6 = ICHM_PROCESS_CHAIN.find((c) => c.chapter === 6)!
    expect(ch6.edi).toContain('FWB')
    expect(ch6.edi).toContain('FHL')
    const ch10 = ICHM_PROCESS_CHAIN.find((c) => c.chapter === 10)!
    expect(ch10.edi).toContain('FFM')
  })

  test('labels + SLA methods', () => {
    expect(ICHM_STANDARD_LABELS.length).toBe(7)
    expect(ICHM_STANDARD_LABELS.some((l) => l.spec.includes('Resolution 606'))).toBe(true)
    expect(ICHM_STANDARD_LABELS.some((l) => l.label.startsWith('Dangerous Goods'))).toBe(true)
    expect(ICHM_SLA_MEASUREMENT_METHODS.map((m) => m.method)).toEqual([
      'Specific Measurements', 'Carrier Feedback', 'Random Sampling',
    ])
  })

  test('module → chapters reverse lookup', () => {
    const booking = ichmChaptersForModule('Booking')
    expect(booking.some((c) => c.chapter === 1)).toBe(true)
  })
})

// ---------- parser integration ----------
describe('serviceType persistence through materialization', () => {
  test('SSM schedules carry service type into expanded flights', () => {
    const msg = [
      'SSM',
      '1SSIM',
      '2SSM F 01DEC2631DEC26 127 SQX101 LHEJED B738 Y 0830 1130',
      '2SSM F 01DEC2631DEC26 127 SQX201 LHEJED B77W F 0900 1200',
    ].join('\n')
    const r = parseSsim(msg)
    expect(r.errors).toEqual([])
    expect(r.schedules.length).toBe(2)
    const defaults = { maxPayloadKg: 20000, maxVolumeM3: 120, uldPositions: 14 }
    const flights = expandScheduleToFlights(
      r.schedules[0],
      new Date('2026-12-07T00:00:00Z'), // a Monday
      new Date('2026-12-07T00:00:00Z'),
      defaults,
    )
    expect(flights.length).toBe(1)
    expect(flights[0].serviceType).toBe('F')
  })
})
