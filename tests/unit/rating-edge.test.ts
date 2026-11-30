// ============================================================
// Unit tests — rating engine edge cases (beyond the base suite)
// ============================================================
import { describe, expect, test } from 'bun:test'
import {
  calculateChargeableWeight,
  calculateValuationCharge,
  rateShipment,
  volumetricWeight,
  type RateEntry,
} from '../../src/lib/cargo/rating-engine'

const T = { M: 40, N: 3.5 } as const
const RATE_TABLE: RateEntry[] = [
  { rateType: 'M', rate: T.M, currency: 'USD' },
  { rateType: 'N', rate: T.N, currency: 'USD' },
  { rateType: 'Q', weightBreakKg: 45, rate: 2.9, currency: 'USD' },
  { rateType: 'Q', weightBreakKg: 100, rate: 2.4, currency: 'USD' },
  { rateType: 'Q', weightBreakKg: 250, rate: 2.1, currency: 'USD' },
  { rateType: 'Q', weightBreakKg: 500, rate: 1.9, currency: 'USD' },
  { rateType: 'Q', weightBreakKg: 1000, rate: 1.75, currency: 'USD' },
]

describe('Rating engine — input validation', () => {
  test('zero chargeable weight throws', () => {
    expect(() => rateShipment({ chargeableWeight: 0, rates: RATE_TABLE })).toThrow()
  })

  test('negative chargeable weight throws', () => {
    expect(() => rateShipment({ chargeableWeight: -10, rates: RATE_TABLE })).toThrow()
  })

  test('missing N rate throws', () => {
    expect(() => rateShipment({ chargeableWeight: 10, rates: [{ rateType: 'M', rate: 40 }] })).toThrow(/N rate/)
  })
})

describe('Rating engine — M floor behaviour', () => {
  test('M applies even when N is marginally above it', () => {
    // 12 kg x 3.5 = 42 > 40 -> N wins
    const r = rateShipment({ chargeableWeight: 12, rates: RATE_TABLE })
    expect(r.appliedRateType).toBe('N')
    expect(r.weightCharge).toBe(42)
  })

  test('M is a floor, never a discount below weight-based total', () => {
    // 1000 kg: Q1000 total 1750 >> M 40 — M must NOT apply
    const r = rateShipment({ chargeableWeight: 1000, rates: RATE_TABLE })
    expect(r.appliedRateType).toBe('Q')
    expect(r.weightCharge).toBe(1750)
  })

  test('M ignores rating-up candidates below it', () => {
    // 20kg: N=70, Q45 rating-up=130.5 -> N; both above M
    const r = rateShipment({ chargeableWeight: 20, rates: RATE_TABLE })
    expect(r.weightCharge).toBe(70)
  })
})

describe('Rating engine — rating-up + ties', () => {
  test('tie between N and Q45 total favours lower billed weight (no phantom weight)', () => {
    // 130.5/3.5 ≈ 37.28... choose 36kg: N = 126, Q45 = 130.5 -> N
    // exact tie scenario: N=2.9/kg rate -> 45kg N=130.5 equals Q45=130.5
    const tieTable: RateEntry[] = [
      { rateType: 'N', rate: 2.9, currency: 'USD' },
      { rateType: 'Q', weightBreakKg: 45, rate: 2.9, currency: 'USD' },
    ]
    const r = rateShipment({ chargeableWeight: 45, rates: tieTable })
    expect(r.appliedRateType).toBe('N') // same total 130.5, N bills 45 = same; first candidate kept
  })

  test('rating-up chain: 400kg ships at Q500 when cheaper', () => {
    // Q250: 400x2.1=840 ; Q500 rating-up: 500x1.9=950 -> Q250 wins. Build a case where Q500 wins:
    const t: RateEntry[] = [
      { rateType: 'N', rate: 5, currency: 'USD' },
      { rateType: 'Q', weightBreakKg: 250, rate: 2.5, currency: 'USD' },
      { rateType: 'Q', weightBreakKg: 500, rate: 1.5, currency: 'USD' },
    ]
    const r = rateShipment({ chargeableWeight: 400, rates: t })
    // Q250: 400*2.5=1000 ; Q500 RU: 500*1.5=750 -> Q500
    expect(r.ratingUpApplied).toBe(true)
    expect(r.appliedWeightBreak).toBe(500)
    expect(r.weightCharge).toBe(750)
  })

  test('trace records the rating-up decision', () => {
    const r = rateShipment({ chargeableWeight: 40, rates: RATE_TABLE })
    expect(r.trace.some((l) => l.includes('RATING-UP'))).toBe(true)
  })

  test('Q rows without weight break are ignored safely', () => {
    const t: RateEntry[] = [
      { rateType: 'N', rate: 3, currency: 'USD' },
      { rateType: 'Q', rate: 0.01, currency: 'USD' }, // no break
    ]
    const r = rateShipment({ chargeableWeight: 10, rates: t })
    expect(r.weightCharge).toBe(30)
  })
})

describe('Valuation charge (IATA 0.50 per 100 or part thereof)', () => {
  test('ceil behaviour on part hundreds', () => {
    expect(calculateValuationCharge(0)).toBe(0)
    expect(calculateValuationCharge(-5)).toBe(0)
    expect(calculateValuationCharge(1)).toBe(0.5)
    expect(calculateValuationCharge(100)).toBe(0.5)
    expect(calculateValuationCharge(100.01)).toBe(1)
    expect(calculateValuationCharge(250)).toBe(1.5)
    expect(calculateValuationCharge(1250, 0.5)).toBe(6.5)
  })

  test('valuation flows into total', () => {
    const r = rateShipment({
      chargeableWeight: 500,
      rates: RATE_TABLE,
      declaredValueForCarriage: 1000,
      dueAgent: 15,
      dueCarrier: 5,
    })
    // Q500: 500*1.9=950 ; valuation 1000 -> 5.00 ; total 950+5+15+5
    expect(r.weightCharge).toBe(950)
    expect(r.valuationCharge).toBe(5)
    expect(r.totalCharge).toBe(975)
  })
})

describe('Chargeable weight + volumetric helper', () => {
  test('custom divisor (sea-air 1:7000 style) supported', () => {
    const r = calculateChargeableWeight(100, 1, 7000)
    expect(r.volumetricWeightKg).toBe(142.86)
    expect(r.basis).toBe('VOLUMETRIC')
  })

  test('volumetricWeight helper: 2 pieces 120x80x60cm = 192 kg', () => {
    // 120*80*60 = 576,000 cm3/piece; x2 = 1,152,000; /6000 = 192 kg
    expect(volumetricWeight(2, 120, 80, 60)).toBe(192)
    expect(volumetricWeight(1, 10, 10, 10)).toBe(0.17)
  })
})
