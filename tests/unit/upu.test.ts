import { describe, expect, test } from 'bun:test'
import {
  isValidS10,
  looksLikeImpc,
  upuDispatchNo,
  UPU_CLASS_RULES,
  upuClassRule,
  validateUpuItem,
} from '../../src/lib/cargo/upu-rules'

/** S10 check digit (UPU std): weights 8,6,4,2,3,5,9,7 · 11→5 · 10→0. */
function s10CheckDigit(digits: string): number {
  const w = [8, 6, 4, 2, 3, 5, 9, 7]
  let sum = 0
  for (let i = 0; i < 8; i++) sum += Number(digits[i]) * w[i]
  const rem = sum % 11
  const expected = rem === 0 ? 5 : rem === 1 ? 0 : 11 - rem
  return expected % 10
}

describe('upu · S10 item identifiers', () => {
  test('valid S10 number passes (RR + 8 digits + check + country)', () => {
    const digits = '12345678'
    const id = `RR${digits}${s10CheckDigit(digits)}PK`
    expect(isValidS10(id)).toBe(true)
    expect(isValidS10(id.toLowerCase())).toBe(true) // case-insensitive
  })

  test('wrong check digit fails', () => {
    const digits = '12345678'
    const wrong = (s10CheckDigit(digits) + 1) % 10
    expect(isValidS10(`RR${digits}${wrong}PK`)).toBe(false)
  })

  test('garbage formats fail closed', () => {
    expect(isValidS10('')).toBe(false)
    expect(isValidS10('RR12345PK')).toBe(false) // too short
    expect(isValidS10('RR123456789PK')).toBe(false) // wrong check digit (9 ≠ 5)
    expect(isValidS10('RR12345678PP')).toBe(false) // wrong country slot? no — wrong cd
    expect(isValidS10('!!123456785PK')).toBe(false) // non-alpha service code
  })
})

describe('upu · IMPC exchange-office codes', () => {
  test('6-char country+office+function passes', () => {
    expect(looksLikeImpc('PKLHEA')).toBe(true)
    expect(looksLikeImpc('pkjeda')).toBe(true)
    expect(looksLikeImpc('PKLHE')).toBe(false)
    expect(looksLikeImpc('PKLH123A')).toBe(false)
  })
})

describe('upu · dispatch numbers', () => {
  test('RE + origin OE + destination OE + padded sequence', () => {
    expect(upuDispatchNo('LHEKHI', 'JEDOE', 7)).toBe('RELHEKHIJEDOEX0007') // 5-char OE pads with X
    expect(upuDispatchNo('ISBKHA', 'KHIJEB', 1234)).toBe('REISBKHAKHIJEB1234')
  })
})

describe('upu · mail item validation (class rules, customs, prohibited)', () => {
  test('every class rule carries the UPU standard limits', () => {
    expect(UPU_CLASS_RULES.length).toBeGreaterThanOrEqual(4)
    expect(upuClassRule('LETTER')?.maxWeightG).toBe(2000)
    expect(upuClassRule('EMS')?.maxWeightG).toBe(30_000)
    expect(upuClassRule('PARCEL')?.maxWeightG).toBe(30_000)
    expect(upuClassRule('NOPE')).toBeUndefined()
  })

  test('overweight item errors with the class limit', () => {
    const r = validateUpuItem({ mailClass: 'LETTER', weightG: 2500, cn22Url: true })
    expect(r.ok).toBe(false)
    expect(r.errors[0]).toContain('2000 g')
  })

  test('declared value above 300 SDR demands a CN 23', () => {
    const bad = validateUpuItem({ mailClass: 'EMS', weightG: 500, declaredValueSdr: 400, cn22Url: true })
    expect(bad.ok).toBe(false)
    expect(bad.errors.join(' ')).toContain('CN 23')
    const good = validateUpuItem({ mailClass: 'EMS', weightG: 500, declaredValueSdr: 400, cn23Form: true })
    expect(good.ok).toBe(true)
  })

  test('prohibited-articles keywords raise a warning, not a hard block', () => {
    const r = validateUpuItem({ mailClass: 'PARCEL', weightG: 1000, cn23Form: true, contentsDescription: 'phone LITHIUM BATTERY pack' })
    expect(r.ok).toBe(true)
    expect(r.warnings.join(' ')).toContain('lithium battery')
  })

  test('girth over 300 cm warns for PARCEL/EMS', () => {
    const r = validateUpuItem({ mailClass: 'PARCEL', weightG: 1000, cn23Form: true, dimsCm: '150x80x80' }) // 150+320
    expect(r.warnings.join(' ')).toContain('300 cm')
    const fine = validateUpuItem({ mailClass: 'PARCEL', weightG: 1000, cn23Form: true, dimsCm: '100x40x40' })
    expect(fine.warnings.join(' ')).not.toContain('300 cm')
  })

  test('unparseable dims warn instead of crashing', () => {
    const r = validateUpuItem({ mailClass: 'EMS', weightG: 100, dimsCm: 'nonsense' })
    expect(r.warnings.join(' ')).toContain('not parseable')
  })

  test('unknown mail class errors immediately', () => {
    const r = validateUpuItem({ mailClass: 'CARRIER_PIGEON', weightG: 1 })
    expect(r.ok).toBe(false)
    expect(r.errors[0]).toContain('Unknown mail class')
  })
})
