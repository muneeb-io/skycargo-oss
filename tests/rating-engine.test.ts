import { describe, expect, test } from 'bun:test'
import { calculateChargeableWeight, rateShipment, calculateValuationCharge } from '../src/lib/cargo/rating-engine'

const RATE_TABLE = [
  { rateType: 'M' as const, rate: 40, currency: 'USD' },
  { rateType: 'N' as const, rate: 3.5, currency: 'USD' },
  { rateType: 'Q' as const, weightBreakKg: 45, rate: 2.9, currency: 'USD' },
  { rateType: 'Q' as const, weightBreakKg: 100, rate: 2.4, currency: 'USD' },
  { rateType: 'Q' as const, weightBreakKg: 250, rate: 2.1, currency: 'USD' },
  { rateType: 'Q' as const, weightBreakKg: 500, rate: 1.9, currency: 'USD' },
  { rateType: 'Q' as const, weightBreakKg: 1000, rate: 1.75, currency: 'USD' },
]

describe('Rating Engine — M/N/Q', () => {
  test('chargeable weight: volumetric wins over gross', () => {
    // 2 cbm = 333.33 kg volumetric (2 x 1,000,000 / 6000) vs 300 kg gross
    const r = calculateChargeableWeight(300, 2)
    expect(r.chargeableWeight).toBe(333.33)
    expect(r.basis).toBe('VOLUMETRIC')
  })

  test('chargeable weight: gross wins when heavier', () => {
    const r = calculateChargeableWeight(500, 0.5)
    expect(r.chargeableWeight).toBe(500)
    expect(r.basis).toBe('GROSS')
  })

  test('small shipment below minimum -> M applies', () => {
    const r = rateShipment({ chargeableWeight: 5, rates: RATE_TABLE })
    // 5 kg x 3.5 = 17.5 < 40 minimum
    expect(r.appliedRateType).toBe('M')
    expect(r.weightCharge).toBe(40)
  })

  test('normal rate applies between M and +45', () => {
    const r = rateShipment({ chargeableWeight: 30, rates: RATE_TABLE })
    expect(r.appliedRateType).toBe('N')
    expect(r.weightCharge).toBe(105) // 30 x 3.5
  })

  test('Q rate applies at/above weight break', () => {
    const r = rateShipment({ chargeableWeight: 120, rates: RATE_TABLE })
    // Q100: 120 x 2.4 = 288 ; Q250 rating-up: 250 x 2.1 = 525 (higher)
    expect(r.appliedRateType).toBe('Q')
    expect(r.appliedWeightBreak).toBe(100)
    expect(r.weightCharge).toBe(288)
  })

  test('RATING UP: 40 kg ships at Q45 cheaper than N', () => {
    const r = rateShipment({ chargeableWeight: 40, rates: RATE_TABLE })
    // N: 40 x 3.5 = 140 ; Q45 rating-up: 45 x 2.9 = 130.5 -> Q45 wins
    expect(r.ratingUpApplied).toBe(true)
    expect(r.appliedRateType).toBe('Q')
    expect(r.appliedWeightBreak).toBe(45)
    expect(r.weightCharge).toBe(130.5)
    expect(r.chargeableWeight).toBe(40) // original chargeable weight
  })

  test('RATING UP: 95 kg ships at Q100 cheaper than Q45', () => {
    const r = rateShipment({ chargeableWeight: 95, rates: RATE_TABLE })
    // Q45: 95 x 2.9 = 275.5 ; Q100 rating-up: 100 x 2.4 = 240 -> Q100 wins
    expect(r.ratingUpApplied).toBe(true)
    expect(r.appliedWeightBreak).toBe(100)
    expect(r.weightCharge).toBe(240)
  })

  test('valuation charge: 0.50 per 100 or part thereof', () => {
    expect(calculateValuationCharge(0)).toBe(0)
    expect(calculateValuationCharge(100)).toBe(0.5)
    expect(calculateValuationCharge(101)).toBe(1) // 2 units
    expect(calculateValuationCharge(250)).toBe(1.5) // 3 units
  })

  test('total charge sums weight + valuation + other charges', () => {
    const r = rateShipment({
      chargeableWeight: 40,
      rates: RATE_TABLE,
      declaredValueForCarriage: 150,
      dueAgent: 15,
      dueCarrier: 10,
    })
    // weight 130.5 + valuation 1.0 (150 -> 2 units) + 15 + 10
    expect(r.totalCharge).toBe(156.5)
  })

  test('trace contains audit lines', () => {
    const r = rateShipment({ chargeableWeight: 40, rates: RATE_TABLE })
    expect(r.trace.length).toBeGreaterThan(2)
    expect(r.trace.join(' ')).toContain('RATING-UP')
  })
})
