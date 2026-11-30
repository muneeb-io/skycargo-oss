// ============================================================
// Unit tests — AWB stock allocation engine (pure logic)
// TDD RED phase: defines the contract for src/lib/cargo/stock.ts
// ============================================================
import { describe, expect, test } from 'bun:test'
import {
  LOW_STOCK_THRESHOLD,
  MAX_RANGE_SPAN,
  isLowStock,
  nextAwbPreview,
  rangeSize,
  serialsLeft,
  utilizationPct,
  validateStockRange,
} from '../../src/lib/cargo/stock'

describe('validateStockRange', () => {
  test('accepts a valid range', () => {
    const r = validateStockRange({ prefix: '555', rangeStart: '3000000', rangeEnd: '3000099' })
    expect(r.valid).toBe(true)
    expect(r.span).toBe(100)
  })

  test('rejects malformed prefix / serials', () => {
    for (const bad of [
      { prefix: '55', rangeStart: '3000000', rangeEnd: '3000099' },
      { prefix: '5555', rangeStart: '3000000', rangeEnd: '3000099' },
      { prefix: 'ABC', rangeStart: '3000000', rangeEnd: '3000099' },
      { prefix: '555', rangeStart: '300000', rangeEnd: '3000099' },
      { prefix: '555', rangeStart: '30000000', rangeEnd: '3000099' },
      { prefix: '555', rangeStart: '300000X', rangeEnd: '3000099' },
    ]) {
      expect(validateStockRange(bad).valid).toBe(false)
    }
  })

  test('rejects inverted range', () => {
    const r = validateStockRange({ prefix: '555', rangeStart: '3000005', rangeEnd: '3000000' })
    expect(r.valid).toBe(false)
    expect(r.error).toContain('rangeStart')
  })

  test('rejects oversized blocks (fraud / typo guard)', () => {
    const r = validateStockRange({ prefix: '555', rangeStart: '1000000', rangeEnd: '9999999' })
    expect(r.valid).toBe(false)
    expect(r.error).toContain(String(MAX_RANGE_SPAN))
  })

  test('rejects serials above 9999999 (7-digit ceiling)', () => {
    expect(validateStockRange({ prefix: '555', rangeStart: '9999998', rangeEnd: '10000000' }).valid).toBe(false)
  })
})

describe('stock arithmetic', () => {
  test('serialsLeft', () => {
    expect(serialsLeft({ rangeEnd: '3000099', nextSerial: '3000000' })).toBe(100)
    expect(serialsLeft({ rangeEnd: '3000099', nextSerial: '3000098' })).toBe(2)
    expect(serialsLeft({ rangeEnd: '3000099', nextSerial: '3000100' })).toBe(0) // exhausted
    expect(serialsLeft({ rangeEnd: '3000099', nextSerial: '3000200' })).toBe(0) // over-run safe
  })

  test('rangeSize', () => {
    expect(rangeSize({ rangeStart: '3000000', rangeEnd: '3000099' })).toBe(100)
  })

  test('utilizationPct', () => {
    expect(utilizationPct({ rangeStart: '3000000', rangeEnd: '3000099', nextSerial: '3000000' })).toBe(0)
    expect(utilizationPct({ rangeStart: '3000000', rangeEnd: '3000099', nextSerial: '3000050' })).toBe(50)
    expect(utilizationPct({ rangeStart: '3000000', rangeEnd: '3000099', nextSerial: '3000100' })).toBe(100)
  })

  test('isLowStock', () => {
    const almostFull = { rangeStart: '3000000', rangeEnd: '3000099', nextSerial: '3000090', status: 'IN_USE' }
    expect(isLowStock(almostFull)).toBe(true) // 10 left <= threshold
    const healthy = { rangeStart: '3000000', rangeEnd: '3000099', nextSerial: '3000010', status: 'IN_USE' }
    expect(isLowStock(healthy)).toBe(false)
    const exhausted = { rangeStart: '3000000', rangeEnd: '3000099', nextSerial: '3000100', status: 'EXHAUSTED' }
    expect(isLowStock(exhausted)).toBe(false) // already terminal — not an "alert"
    expect(LOW_STOCK_THRESHOLD).toBeGreaterThan(0)
  })
})

describe('nextAwbPreview', () => {
  test('renders the next full AWB number with check digit', () => {
    const p = nextAwbPreview({ prefix: '555', nextSerial: '3000000' })
    expect(p.number).toBe('555-30000003') // 3000000 % 7 = 3
    const p2 = nextAwbPreview({ prefix: '555', nextSerial: '4560012' })
    expect(p2.number).toBe(`555-4560012${4560012 % 7}`)
  })
})
