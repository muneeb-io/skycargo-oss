// ============================================================
// Unit tests — AWB numbering (IATA 11-digit, serial mod 7)
// ============================================================
import { describe, expect, test } from 'bun:test'
import {
  AIRLINE_PREFIX,
  buildAwbNumber,
  checkDigitFor,
  formatAwbNumber,
  validateAwbNumber,
} from '../../src/lib/cargo/awb'

describe('AWB check digit (serial mod 7)', () => {
  test('known vectors', () => {
    expect(checkDigitFor('1234567')).toBe(5) // 1234567 % 7 = 5
    expect(checkDigitFor('0000001')).toBe(1)
    expect(checkDigitFor('0000007')).toBe(0)
    expect(checkDigitFor(9999999)).toBe(9999999 % 7)
  })

  test('format is prefix-serial+checkdigit', () => {
    expect(formatAwbNumber('555', '1234567', 5)).toBe('555-12345675')
    expect(AIRLINE_PREFIX).toBe('555')
  })

  test('buildAwbNumber computes check digit', () => {
    const p = buildAwbNumber('555', '1234567')
    expect(p.checkDigit).toBe(5)
    expect(p.number).toBe('555-12345675')
    expect(p.serial).toBe('1234567')
  })
})

describe('AWB validation', () => {
  test('accepts valid dashed and dashed-free forms', () => {
    expect(validateAwbNumber('555-12345675').valid).toBe(true)
    expect(validateAwbNumber('55512345675').valid).toBe(true)
    expect(validateAwbNumber('555 12345675').valid).toBe(true)
    const r = validateAwbNumber('555-12345675')
    expect(r.parts?.prefix).toBe('555')
    expect(r.parts?.serial).toBe('1234567')
    expect(r.parts?.checkDigit).toBe(5)
  })

  test('rejects wrong check digit with expected value in message', () => {
    const r = validateAwbNumber('555-12345674')
    expect(r.valid).toBe(false)
    expect(r.error).toContain('Check digit mismatch')
    expect(r.error).toContain('5')
  })

  test('rejects structural garbage', () => {
    for (const bad of ['', '555', '555-123456', '555-123456755', 'ABC-12345675', '555-1234567X', '55-123456755']) {
      expect(validateAwbNumber(bad).valid).toBe(false)
    }
  })

  test('check digit consistency: every serial 1..50 yields valid number', () => {
    for (let i = 1; i <= 50; i++) {
      const serial = String(i).padStart(7, '0')
      const num = buildAwbNumber('555', serial).number
      expect(validateAwbNumber(num).valid).toBe(true)
    }
  })
})
