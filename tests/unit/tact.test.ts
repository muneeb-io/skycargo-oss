// ============================================================
// TACT engine tests — every worked example from the operator's
// uploaded TACT training document (June 2019, Chapter 4) is
// reproduced here as an executable regression test.
// ============================================================
import { describe, expect, test } from 'bun:test'
import {
  tactRoundWeightKg,
  tactRoundWeightLb,
  tactRoundDim,
  tactVolumetricWeight,
  tactChargeableWeight,
  calculateBew,
  rateShipmentTact,
  aviClassRate,
  valClassRate,
  humClassRate,
  nwpClassRate,
  bagClassRate,
  type TactSectorRateTable,
  type TactPiece,
} from '../../src/lib/iata/tact'

// Sector rate display used across the document (ADD/JED, Worldwide Feb 2008 ed.)
const ADD_JED: TactSectorRateTable = {
  origin: 'ADD',
  destination: 'JED',
  currency: 'USD',
  rows: [
    { class: 'M', rate: 29.0 },
    { class: 'N', rate: 2.55 },
    { class: 'Q', weightBreakKg: 45, rate: 1.53 },
    { class: 'C', itemNo: '0007', weightBreakKg: 500, rate: 0.85 },
    { class: 'C', itemNo: '0007', weightBreakKg: 1000, rate: 0.62 },
    { class: 'C', itemNo: '0300', weightBreakKg: 1000, rate: 0.65 },
    { class: 'C', itemNo: '0600', weightBreakKg: 1000, rate: 0.75 },
    { class: 'C', itemNo: '1200', weightBreakKg: 1000, rate: 0.97 },
  ],
}

// LON/NBO sector (GBP) used by the class-rate examples
const LON_NBO: TactSectorRateTable = {
  origin: 'LON',
  destination: 'NBO',
  currency: 'GBP',
  rows: [
    { class: 'M', rate: 60.0 },
    { class: 'N', rate: 6.45 },
    { class: 'Q', weightBreakKg: 45, rate: 5.37 },
    { class: 'C', itemNo: '4110', weightBreakKg: 250, rate: 4.31 },
    { class: 'C', itemNo: '4327', weightBreakKg: 100, rate: 4.88 },
  ],
}

describe('TACT rounding rules', () => {
  test('kg rounds UP to next higher half kilogram', () => {
    expect(tactRoundWeightKg(4.15)).toBe(4.5)
    expect(tactRoundWeightKg(8.8)).toBe(9.0)
    expect(tactRoundWeightKg(4.7)).toBe(5.0) // deck Example 1: 4.70 => 5 kg
    expect(tactRoundWeightKg(30.4)).toBe(30.5) // deck Example 5
    expect(tactRoundWeightKg(60.4)).toBe(60.5) // deck Example 5 total gross
  })

  test('lb rounds UP to next higher full pound', () => {
    expect(tactRoundWeightLb(10.4)).toBe(11)
    expect(tactRoundWeightLb(25.81)).toBe(26)
  })

  test('dimensions round to nearest, ties up (deck worked examples)', () => {
    expect(tactRoundDim(150.2)).toBe(150)
    expect(tactRoundDim(125.5)).toBe(126)
    expect(tactRoundDim(100.6)).toBe(101)
    expect(tactRoundDim(75.125)).toBe(75) // 75 1/8
    expect(tactRoundDim(65.5)).toBe(66) // 65 1/2
    expect(tactRoundDim(55.75)).toBe(56) // 55 3/4
  })
})

describe('TACT volumetric weight (deck examples)', () => {
  test('deck Example 1: 1 pc 60x20x20 cm, gross 4.70kg', () => {
    const vol = tactVolumetricWeight([{ qty: 1, l: 60, w: 20, h: 20, unit: 'CM' }])
    expect(vol.volumetricKg).toBe(4.0) // 24000/6000 = 4.00 kg
    const cw = tactChargeableWeight(4.7, vol.volumetricKg)
    expect(cw.chargeableKg).toBe(5) // gross 4.70 → 5 kg wins
    expect(cw.basis).toBe('GROSS')
  })

  test('deck Example 3: 150.2 x 125.5 x 100.6 cm → 318.5 kg', () => {
    const vol = tactVolumetricWeight([{ qty: 1, l: 150.2, w: 125.5, h: 100.6, unit: 'CM' }])
    expect(vol.roundedDims[0]).toMatchObject({ l: 150, w: 126, h: 101 })
    expect(vol.volumetricKg).toBe(318.5) // 150×126×101 = 1911300 / 6000 = 318.55 → 318.5
  })

  test('deck Example 4: 75 1/8 x 65 1/2 x 55 3/4 in³ → 1670 lb', () => {
    const vol = tactVolumetricWeight(
      [{ qty: 1, l: 75.125, w: 65.5, h: 55.75, unit: 'IN' }],
      { inPounds: true },
    )
    // deck: 75×66×56 = 277200 / 166 = 1669.88 → 1670 lbs
    expect(vol.volumetricLb).toBe(1670)
    // kg route: 277200 / 366 = 757.4 → 757.5
    expect(vol.volumetricKg).toBe(757.5)
  })

  test('deck Example 5: multi-package TOTAL rule, not per package', () => {
    const pieces: TactPiece[] = [
      { qty: 1, l: 90, w: 50, h: 60, unit: 'CM' }, // A: 30.4 kg, 270000 cm³
      { qty: 1, l: 60, w: 50, h: 40, unit: 'CM' }, // B: 30.0 kg, 120000 cm³
    ]
    const vol = tactVolumetricWeight(pieces)
    expect(vol.volumetricKg).toBe(65) // 390000/6000 = 65
    const cw = tactChargeableWeight(60.4, vol.volumetricKg)
    expect(cw.chargeableKg).toBe(65) // total volume weight wins
    expect(cw.basis).toBe('VOLUMETRIC')
  })
})

describe('BEW — break-even weight rule', () => {
  test('deck formula: BEW = HW × LR / HR', () => {
    expect(calculateBew(45, 2.0, 3.0)).toBe(30)
  })

  test('40 kg @ N 3.00 vs rating-up 45 kg @ Q 2.00 → AWB shows gross 40, chargeable 45', () => {
    const table: TactSectorRateTable = {
      origin: 'A', destination: 'B', currency: 'USD',
      rows: [
        { class: 'M', rate: 20 },
        { class: 'N', rate: 3.0 },
        { class: 'Q', weightBreakKg: 45, rate: 2.0 },
      ],
    }
    const r = rateShipmentTact({ table, chargeableKg: 40, grossKg: 40 })
    expect(r.ratingUpApplied).toBe(true)
    expect(r.weightCharge).toBe(90) // 45 × 2.00 — deck: USD 90.00
    expect(r.awbLine.grossWeightKg).toBe(40)
    expect(r.awbLine.chargeableWeightKg).toBe(45)
    expect(r.bewChecked).toBe(true)
  })
})

describe('GCR examples (ADD/JED sector)', () => {
  test('GCR Example 1: 25 kg ceramic kitchen wares → N 2.55 → 63.75', () => {
    const r = rateShipmentTact({ table: ADD_JED, chargeableKg: 25, grossKg: 25 })
    expect(r.appliedBasis).toBe('N')
    expect(r.weightCharge).toBe(63.75)
    expect(r.currency).toBe('USD')
  })

  test('GCR Example 2: 125 kg → Q45 1.53 → 191.25', () => {
    const r = rateShipmentTact({ table: ADD_JED, chargeableKg: 125, grossKg: 125 })
    expect(r.appliedBasis).toBe('Q45')
    expect(r.weightCharge).toBe(191.25)
  })

  test('GCR Example 3: 2.5 kg → charge 6.375 < M 29 → minimum applies', () => {
    const r = rateShipmentTact({ table: ADD_JED, chargeableKg: 2.5, grossKg: 2.5 })
    expect(r.minimumApplied).toBe(true)
    expect(r.appliedClass).toBe('M')
    expect(r.weightCharge).toBe(29.0)
  })
})

describe('Class rates — AVI (TACT Rules 3.7.2)', () => {
  test('Illustration 1: live monkey ADD/JED, 40.5 kg, Area2↔Area2 → SN175', () => {
    const rule = aviClassRate(2, 2)
    expect(rule.percentOfN).toBe(175)
    expect(rule.percentOfM).toBe(200)
    const r = rateShipmentTact({
      table: ADD_JED, chargeableKg: 40.5, grossKg: 40, classCommodity: 'AVI',
      fromArea: 2, toArea: 2,
    })
    // full precision: 40.5 × 4.4625 = 180.73. The deck shows 180.63 because it
    // rounds the intermediate rate 4.4625 → 4.46 first; engine keeps precision.
    expect(r.weightCharge).toBe(180.73)
    // M surcharged 200% = 58 < 180.73 → weight charge stands
    expect(r.minimumApplied).toBe(false)
    expect(r.awbLine.rateClass).toBe('S')
  })

  test('Illustration 2: live cat LON/HKG Area2↔Area3 150%, charge < SM200 → SM200 applies', () => {
    const table: TactSectorRateTable = {
      origin: 'LON', destination: 'HKG', currency: 'GBP',
      rows: [{ class: 'M', rate: 58.0 }, { class: 'N', rate: 7.78 }],
    }
    const rule = aviClassRate(2, 3)
    expect(rule.percentOfN).toBe(150)
    const r = rateShipmentTact({
      table, chargeableKg: 4.5, grossKg: 2.8, classCommodity: 'AVI', fromArea: 2, toArea: 3,
    })
    // 4.5 × 11.67 = 52.52 < SM200 = 116 → minimum applies
    expect(r.minimumApplied).toBe(true)
    expect(r.weightCharge).toBe(116)
  })

  test('Illustration 3: baby poultry KUL/YVR Area3↔Area1 SN100 → weight charge', () => {
    const table: TactSectorRateTable = {
      origin: 'KUL', destination: 'YVR', currency: 'MYR',
      rows: [{ class: 'M', rate: 110.0 }, { class: 'N', rate: 18.95 }],
    }
    const rule = aviClassRate(3, 1)
    expect(rule.percentOfN).toBe(100)
    const r = rateShipmentTact({
      table, chargeableKg: 120, grossKg: 120, classCommodity: 'AVI', fromArea: 3, toArea: 1,
    })
    expect(r.weightCharge).toBe(2274.0) // 120 × 18.95 > SM200 220
    expect(r.minimumApplied).toBe(false)
  })
})

describe('Class rates — VAL (TACT Rules 3.7.6)', () => {
  test('Illustration 1: gold watches LON/NBO 15 kg → SN200 → 193.5', () => {
    const r = rateShipmentTact({
      table: LON_NBO, chargeableKg: 15, grossKg: 15, classCommodity: 'VAL', fromArea: 2, toArea: 2,
    })
    expect(r.weightCharge).toBe(193.5) // 15 × 12.90
    expect(r.awbLine.rateClass).toBe('S')
  })

  test('Exercise: gold bars ADD/FRA 1200 kg → 12,600 USD (SM200 72 loses)', () => {
    const table: TactSectorRateTable = {
      origin: 'ADD', destination: 'FRA', currency: 'USD',
      rows: [{ class: 'M', rate: 36 }, { class: 'N', rate: 5.25 }],
    }
    const r = rateShipmentTact({
      table, chargeableKg: 1200, grossKg: 1200, classCommodity: 'VAL', fromArea: 2, toArea: 2,
    })
    expect(r.weightCharge).toBe(12600)
    expect(r.minimumApplied).toBe(false)
  })

  test('VAL minimum floor: 200% M but never below USD 50', () => {
    const rule = valClassRate(2, 2)
    expect(rule.minimumFloorUsd).toBe(50)
    expect(valClassRate(2, 2, true).percentOfM).toBe(400) // France exception
  })
})

describe('Class rates — HUM (TACT Rules 3.7.9)', () => {
  test('Illustration 1: coffin LON/NBO 135 kg, Area2↔Area2 → SN200 → 1741.5', () => {
    const r = rateShipmentTact({
      table: LON_NBO, chargeableKg: 135, grossKg: 135, classCommodity: 'HUM', fromArea: 2, toArea: 2,
    })
    expect(r.weightCharge).toBe(1741.5) // 135 × 12.90
  })

  test('Exercise: ashes ADD/HKG 3 kg → 27.54 < floor USD 65 → 65 applies', () => {
    const table: TactSectorRateTable = {
      origin: 'ADD', destination: 'HKG', currency: 'USD',
      rows: [{ class: 'M', rate: 40 }, { class: 'N', rate: 9.18 }],
    }
    const r = rateShipmentTact({
      table, chargeableKg: 3, grossKg: 2.8, classCommodity: 'HUM_ASH', fromArea: 2, toArea: 3, humAshes: true,
    })
    expect(r.minimumApplied).toBe(true)
    expect(r.weightCharge).toBe(65)
  })
})

describe('Class rates — NWP rebate (TACT Rules 3.7.7)', () => {
  test('Illustration 1: football magazines LON/NBO 150 kg → RN50 → 483.75', () => {
    const rule = nwpClassRate()
    expect(rule.percentOfN).toBe(50)
    const r = rateShipmentTact({
      table: LON_NBO, chargeableKg: 150, grossKg: 150, classCommodity: 'NWP', fromArea: 2, toArea: 2,
    })
    expect(r.weightCharge).toBe(483.75) // 150 × 3.225
    expect(r.awbLine.rateClass).toBe('R')
  })

  test('Exercise: fashion magazines ADD/JED 120 kg → RN50 → 153 (> RM 29)', () => {
    const r = rateShipmentTact({
      table: ADD_JED, chargeableKg: 120, grossKg: 120, classCommodity: 'NWP', fromArea: 2, toArea: 2,
    })
    expect(r.weightCharge).toBe(153)
    expect(r.minimumApplied).toBe(false)
  })
})

describe('Class rates — BAG (TACT Rules 3.7.8)', () => {
  test('Illustration 1: baggage as cargo LON/NBO 25 kg → 100% N → 161.25', () => {
    const rule = bagClassRate()
    expect(rule.percentOfN).toBe(100)
    const r = rateShipmentTact({
      table: LON_NBO, chargeableKg: 25, grossKg: 25, classCommodity: 'BAG', fromArea: 2, toArea: 2,
    })
    expect(r.weightCharge).toBe(161.25)
  })
})

describe('SCR — specific commodity rates (class C)', () => {
  test('Illustration 1: aircraft tyres LON/NBO, vol 312.5 kg wins over gross 306', () => {
    const vol = tactVolumetricWeight([{ qty: 4, l: 125, w: 125, h: 30, unit: 'CM' }])
    expect(vol.volumetricKg).toBe(312.5) // 4×125×125×30 = 1875000/6000
    const r = rateShipmentTact({
      table: LON_NBO, chargeableKg: 312.5, grossKg: 306, scrItemNo: '4110',
    })
    expect(r.appliedClass).toBe('C')
    expect(r.weightCharge).toBe(1346.88) // 312.5 × 4.31 (deck prose figures)
    expect(r.awbLine.commodityItemNo).toBe('4110')
  })

  test('Illustration 2: photocopy machine — SCR min break 100 kg beats GCR', () => {
    const r = rateShipmentTact({
      table: LON_NBO, chargeableKg: 100, grossKg: 86, scrItemNo: '4327',
    })
    // SCR4327: 100 × 4.88 = 488 vs GCR rating-up Q45: 100 × 5.37 = 537 → SCR wins
    expect(r.weightCharge).toBe(488)
    expect(r.appliedClass).toBe('C')
  })
})

describe('Precedence — TACT Rules 3.3', () => {
  test('Bananas MGQ/CTA: SCR 0420 (+500) beats cheaper-looking GCR via rating-up', () => {
    const table: TactSectorRateTable = {
      origin: 'MGQ', destination: 'CTA', currency: 'USD',
      rows: [
        { class: 'M', rate: 53 },
        { class: 'N', rate: 5.4 },
        { class: 'Q', weightBreakKg: 45, rate: 4.82 },
        { class: 'C', itemNo: '0420', weightBreakKg: 500, rate: 1.01 },
      ],
    }
    const r = rateShipmentTact({
      table, chargeableKg: 360, grossKg: 360, scrItemNo: '0420',
    })
    expect(r.weightCharge).toBe(505) // 500 × 1.01 — deck answer
    expect(r.ratingUpApplied).toBe(true)
    expect(r.awbLine.commodityItemNo).toBe('0420')
    expect(r.awbLine.chargeableWeightKg).toBe(500)
  })

  test('Text books MIL/SYR: no SCR claimed → Q break applies (deck exercise 1)', () => {
    const table: TactSectorRateTable = {
      origin: 'MIL', destination: 'SYR', currency: 'EUR',
      rows: [
        { class: 'M', rate: 40 },
        { class: 'N', rate: 3.1 },
        { class: 'Q', weightBreakKg: 45, rate: 2.26 },
      ],
    }
    const r = rateShipmentTact({ table, chargeableKg: 368, grossKg: 368 })
    expect(r.weightCharge).toBe(831.68) // 368 × 2.26
  })

  test('Live shellfish TUN/AMS: AVI SN175 (deck exercise 2 answer 176.4)', () => {
    const table: TactSectorRateTable = {
      origin: 'TUN', destination: 'AMS', currency: 'TND',
      rows: [
        { class: 'M', rate: 30 },
        { class: 'N', rate: 1.4 },
        { class: 'Q', weightBreakKg: 45, rate: 1.0 },
      ],
    }
    const r = rateShipmentTact({
      table, chargeableKg: 72, grossKg: 72, classCommodity: 'AVI', fromArea: 2, toArea: 2,
    })
    // deck: 72 × 2.45 = 176.4 — SN175 × N 1.40 = 2.45 (TUN and AMS are BOTH Area 2)
    expect(r.weightCharge).toBe(176.4)
    expect(r.awbLine.rateClass).toBe('S')
  })

  test('TACT 3.3 Rule 1: SCR takes precedence over CR/GCR on a CR-covered item', () => {
    const table: TactSectorRateTable = {
      origin: 'X', destination: 'Y', currency: 'USD',
      rows: [
        { class: 'M', rate: 10 },
        { class: 'N', rate: 2.0 },
        { class: 'C', itemNo: '2210', weightBreakKg: 100, rate: 1.8 }, // SCR on a CR-covered item
      ],
    }
    const r = rateShipmentTact({
      table, chargeableKg: 120, grossKg: 120, scrItemNo: '2210',
      classCommodity: 'AVI', fromArea: 2, toArea: 2,
    })
    // Rule 1: SCR > CR — the SCR applies even though the mandatory SN175 is pricier
    expect(r.appliedClass).toBe('C')
    expect(r.weightCharge).toBe(216) // 120 × 1.80
    expect(r.trace.some((t) => t.includes('Rule 1: SCR takes precedence'))).toBe(true)
  })

  test('valuation charge: 0.50 per 100.00 OR PART THEREOF (ceil)', () => {
    const r = rateShipmentTact({
      table: ADD_JED, chargeableKg: 25, grossKg: 25, declaredValueForCarriage: 250,
    })
    expect(r.valuationCharge).toBe(1.5) // 250.00 = 3 commenced 100s × 0.50
  })

  test('AWB rating line mirrors deck format (GCR Example 1)', () => {
    const r = rateShipmentTact({ table: ADD_JED, chargeableKg: 25, grossKg: 25 })
    expect(r.awbLine).toEqual({
      pieces: 0,
      grossWeightKg: 25,
      rateClass: 'N',
      commodityItemNo: '',
      chargeableWeightKg: 25,
      rate: 2.55,
      total: 63.75,
    })
  })
})
