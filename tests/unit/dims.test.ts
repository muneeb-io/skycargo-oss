import { describe, expect, test } from 'bun:test'
import {
  CM_PER_INCH,
  DIVISOR_CM,
  DIVISOR_IN_KG,
  DIVISOR_IN_LB,
  parseScreeningMethods,
  screeningLabel,
  SCREENING_METHODS,
  volumetricFromDims,
  volumetricKgFromM3,
  type PieceDim,
} from '../../src/lib/cargo/dims'
import { calculateChargeableWeight } from '../../src/lib/cargo/rating-engine'

/**
 * VOLUMETRIC ENGINE — the user-specified unit-aware divisors:
 *   CM route : L×W×H cm³ ÷ 6000  = volumetric KG
 *   IN route : L×W×H in³ ÷ 366   = volumetric KG
 *            : L×W×H in³ ÷ 166.67 = volumetric LB
 * These are the numbers the clerk sees while typing AND the number that
 * lands on the AWB — a regression here is a billing incident.
 */
describe('dims · volumetricFromDims (user-specified divisors)', () => {
  test('CM route divides by 6000 and reports m³ volume', () => {
    const lines: PieceDim[] = [{ l: 100, w: 100, h: 100, qty: 2 }]
    const r = volumetricFromDims(lines, 'CM')
    expect(r.volumeM3).toBe(2)
    expect(r.volumetricKg).toBeCloseTo(2_000_000 / DIVISOR_CM, 2) // 333.33 kg
    expect(r.volumetricLb).toBeNull()
    expect(r.divisorLabel).toContain('6000')
  })

  test('IN route divides by 366 for KG and 166.67 for LB simultaneously', () => {
    const lines: PieceDim[] = [{ l: 40, w: 40, h: 40, qty: 1 }] // 64 000 in³
    const r = volumetricFromDims(lines, 'IN')
    expect(r.volumetricKg).toBeCloseTo(64_000 / DIVISOR_IN_KG, 2) // 174.86 kg
    expect(r.volumetricLb).toBeCloseTo(64_000 / DIVISOR_IN_LB, 2) // 384 lb
    expect(r.volumeM3).toBeCloseTo((64_000 * CM_PER_INCH ** 3) / 1_000_000, 4)
  })

  test('multi-line consignments sum before dividing (not per line rounding)', () => {
    const r = volumetricFromDims(
      [{ l: 50, w: 50, h: 50, qty: 3 }, { l: 60, w: 40, h: 40, qty: 1 }],
      'CM',
    )
    const total = 3 * 125_000 + 96_000
    expect(r.volumetricKg).toBe(Math.round((total / DIVISOR_CM) * 100) / 100)
  })

  test('identical physical box gives the same m³ in CM and IN routes', () => {
    // 2 × (120×80×60 cm) = 1.152 m³ — IN equivalent: 47.244×31.496×23.622 in
    const cm = volumetricFromDims([{ l: 120, w: 80, h: 60, qty: 2 }], 'CM')
    const inch = volumetricFromDims([{ l: 47.244, w: 31.496, h: 23.622, qty: 2 }], 'IN')
    expect(inch.volumeM3).toBeCloseTo(cm.volumeM3, 1) // tolerance for the rounded inch inputs
  })

  test('zero/missing dimensions are clamped, never NaN', () => {
    const r = volumetricFromDims([{ l: 0, w: -5, h: 30, qty: 0 }], 'CM')
    expect(Number.isFinite(r.volumetricKg)).toBe(true)
    expect(r.volumetricKg).toBe(0)
  })
})

describe('dims · volumetricKgFromM3 (quick preview)', () => {
  test('1 m³ = 166.67 kg at the metric divisor', () => {
    expect(volumetricKgFromM3(1)).toBeCloseTo(1_000_000 / DIVISOR_CM, 2)
  })
})

describe('dims · security screening catalogue (batch item 6)', () => {
  test('every manual/technical method from the requirement exists', () => {
    const codes = new Set(SCREENING_METHODS.map((m) => m.code))
    for (const want of ['XRAY', 'ETD', 'K9', 'PHYSICAL', 'OTHER']) {
      expect(codes.has(want)).toBe(true)
    }
  })

  test('parseScreeningMethods dedupes and uppercases stored values', () => {
    expect(parseScreeningMethods('xray, etd,XRAY,, k9')).toEqual(['XRAY', 'ETD', 'K9'])
    expect(parseScreeningMethods(null)).toEqual([])
  })

  test('unknown code falls back to the raw code (never blank)', () => {
    expect(screeningLabel('MAGIC')).toBe('MAGIC')
    expect(screeningLabel('XRAY')).toBe('X-Ray')
  })
})

describe('rating-engine · calculateChargeableWeight (higher of gross vs volumetric)', () => {
  test('dense cargo charges on GROSS weight', () => {
    const r = calculateChargeableWeight(500, 0.5) // 0.5 m³ → 83.3 kg volumetric
    expect(r.basis).toBe('GROSS')
    expect(r.chargeableWeight).toBe(500)
  })

  test('light bulky cargo charges on VOLUMETRIC weight', () => {
    const r = calculateChargeableWeight(80, 4) // 4 m³ → 666.67 kg volumetric
    expect(r.basis).toBe('VOLUMETRIC')
    expect(r.chargeableWeight).toBe(666.67)
  })

  test('custom divisor is honoured (imperial flows re-use the engine)', () => {
    const r = calculateChargeableWeight(10, 1, 366)
    expect(r.divisor).toBe(366)
  })
})
