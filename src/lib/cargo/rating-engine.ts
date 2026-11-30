// ============================================================
// Rating Engine · IATA general cargo rates (M / N / Q)
// Implements "rating up" logic: charge a higher weight break
// when it produces a LOWER total charge.
// ============================================================

export type RateType = 'M' | 'N' | 'Q'

export interface RateEntry {
  rateType: RateType
  weightBreakKg?: number | null // required for Q
  rate: number // per kg (N/Q), flat amount (M)
  currency?: string
  origin?: string
  destination?: string
  commodityCode?: string
}

export interface RatingInput {
  chargeableWeight: number // kg
  rates: RateEntry[] // applicable rate table (M/N/Q rows)
  /** IATA valuation charge: default 0.50 per 100.00 USD or part thereof */
  declaredValueForCarriage?: number
  valuationChargePer100?: number
  /** flat charges, box 23 */
  dueAgent?: number
  dueCarrier?: number
}

export interface RatingResult {
  chargeableWeight: number
  appliedRateType: RateType
  appliedWeightBreak: number | null
  ratePerKg: number | null
  weightCharge: number
  ratingUpApplied: boolean
  valuationCharge: number
  otherChargesDueAgent: number
  otherChargesDueCarrier: number
  totalCharge: number
  currency: string
  trace: string[] // human-readable audit trail
}

export interface ChargeableWeightResult {
  grossWeightKg: number
  volumetricWeightKg: number
  chargeableWeight: number
  divisor: number
  basis: 'GROSS' | 'VOLUMETRIC'
}

/**
 * Chargeable weight = higher of gross weight and volumetric weight.
 * IATA volumetric rule: 6000 cm³ = 1 kg  =>  1 m³ = 166.67 kg (divisor 6000).
 */
export function calculateChargeableWeight(
  grossWeightKg: number,
  volumeM3: number,
  divisor = 6000,
): ChargeableWeightResult {
  const volumetricWeightKg = round2((volumeM3 * 1_000_000) / divisor)
  const chargeableWeight = Math.max(grossWeightKg, volumetricWeightKg)
  return {
    grossWeightKg: round2(grossWeightKg),
    volumetricWeightKg,
    chargeableWeight: round2(chargeableWeight),
    divisor,
    basis: volumetricWeightKg > grossWeightKg ? 'VOLUMETRIC' : 'GROSS',
  }
}

/**
 * Core rating logic.
 *
 * 1. Build candidate options:
 *    - M  (minimum charge): flat amount, applies if weight-based total < M
 *    - N  (normal rate, under 45 kg)
 *    - Q  breaks <= chargeable weight
 *    - Q  breaks > chargeable weight ("rating up": weight break with lower total)
 * 2. Choose the option with the lowest total charge.
 * 3. If a higher weight break was chosen, chargeable weight is raised to that break.
 */
export function rateShipment(input: RatingInput): RatingResult {
  const trace: string[] = []
  const { chargeableWeight, rates } = input

  if (chargeableWeight <= 0) throw new Error('Chargeable weight must be > 0')

  const mRates = rates.filter((r) => r.rateType === 'M')
  const nRates = rates.filter((r) => r.rateType === 'N')
  const qRates = rates
    .filter((r) => r.rateType === 'Q' && r.weightBreakKg)
    .sort((a, b) => (a.weightBreakKg ?? 0) - (b.weightBreakKg ?? 0))

  if (nRates.length === 0) throw new Error('Rate table must include an N rate')

  const nRate = nRates[0]
  const currency = nRate.currency ?? 'USD'

  interface Candidate {
    rateType: RateType
    weightBreak: number | null
    ratePerKg: number | null
    billedWeight: number
    total: number
    ratingUp: boolean
  }

  const candidates: Candidate[] = []

  // N · normal rate
  const nTotal = chargeableWeight * nRate.rate
  candidates.push({
    rateType: 'N',
    weightBreak: null,
    ratePerKg: nRate.rate,
    billedWeight: chargeableWeight,
    total: nTotal,
    ratingUp: false,
  })
  trace.push(`N @ ${nRate.rate.toFixed(2)}/kg x ${chargeableWeight}kg = ${fmt(nTotal)}`)
  // Q · quantity rates at or below chargeable weight
  for (const q of qRates) {
    const breakKg = q.weightBreakKg as number
    if (breakKg <= chargeableWeight) {
      const total = chargeableWeight * q.rate
      candidates.push({
        rateType: 'Q',
        weightBreak: breakKg,
        ratePerKg: q.rate,
        billedWeight: chargeableWeight,
        total,
        ratingUp: false,
      })
      trace.push(`Q${breakKg} @ ${q.rate.toFixed(2)}/kg x ${chargeableWeight}kg = ${fmt(total)}`)
    } else {
      // RATING UP · bill the higher break weight at the lower rate
      const total = breakKg * q.rate
      candidates.push({
        rateType: 'Q',
        weightBreak: breakKg,
        ratePerKg: q.rate,
        billedWeight: breakKg,
        total,
        ratingUp: true,
      })
      trace.push(
        `Q${breakKg} RATING-UP: ${breakKg}kg @ ${q.rate.toFixed(2)}/kg = ${fmt(total)} (vs ${fmt(chargeableWeight)}kg basis)`,
      )
    }
  }

  // pick lowest total among weight-based options; ties favour lower billed weight
  let best = candidates[0]
  for (const c of candidates) {
    if (c.total < best.total - 1e-9) best = c
    else if (Math.abs(c.total - best.total) < 1e-9 && c.billedWeight < best.billedWeight) best = c
  }

  // M · minimum charge is a FLOOR, not a discount option:
  // if the best weight-based total is below M, the minimum charge applies.
  const mRate = mRates[0]
  if (mRate && best.total < mRate.rate - 1e-9) {
    trace.push(`M (minimum) applies: ${fmt(mRate.rate)} > best weight-based ${fmt(best.total)}`)
    best = {
      rateType: 'M',
      weightBreak: null,
      ratePerKg: null,
      billedWeight: chargeableWeight,
      total: mRate.rate,
      ratingUp: false,
    }
  } else if (mRate) {
    trace.push(`M (minimum) ${fmt(mRate.rate)} does not apply (weight-based total is higher)`)
  }

  const valuationCharge = calculateValuationCharge(
    input.declaredValueForCarriage ?? 0,
    input.valuationChargePer100 ?? 0.5,
  )
  const dueAgent = round2(input.dueAgent ?? 0)
  const dueCarrier = round2(input.dueCarrier ?? 0)
  const weightCharge = round2(best.total)
  const totalCharge = round2(weightCharge + valuationCharge + dueAgent + dueCarrier)

  if (best.ratingUp) trace.push(`Selected Q${best.weightBreak} via RATING-UP (lowest total)`)
  else trace.push(`Selected ${best.rateType}${best.weightBreak ? best.weightBreak : ''}`)

  return {
    chargeableWeight: round2(chargeableWeight),
    appliedRateType: best.rateType,
    appliedWeightBreak: best.weightBreak,
    ratePerKg: best.ratePerKg,
    weightCharge,
    ratingUpApplied: best.ratingUp,
    valuationCharge,
    otherChargesDueAgent: dueAgent,
    otherChargesDueCarrier: dueCarrier,
    totalCharge,
    currency,
    trace,
  }
}

/** IATA valuation charge: 0.50 per 100.00 (or part thereof) of declared value. */
export function calculateValuationCharge(
  declaredValue: number,
  per100 = 0.5,
): number {
  if (declaredValue <= 0) return 0
  const units = Math.ceil(declaredValue / 100)
  return round2(units * per100)
}

/** Volumetric conversion helper for quick quotes (cm -> kg at divisor). */
export function volumetricWeight(pieces: number, lCm: number, wCm: number, hCm: number, divisor = 6000): number {
  const cubicCm = lCm * wCm * hCm * pieces
  return round2(cubicCm / divisor)
}

function round2(n: number): number {
  return Math.round(n * 100) / 100
}
function fmt(n: number): string {
  return round2(n).toFixed(2)
}
