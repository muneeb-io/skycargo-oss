// ============================================================
// TACT — The Air Cargo Tariff & Rules · calculation engine
// Source: operator-uploaded TACT training extract (June 2019
// deck, "Calculation of Air Freight", Chapter 4) aligned to
// IATA TACT Rules structure. Every worked example in the
// uploaded document is reproduced as a unit test in
// tests/unit/tact.test.ts.
//
// NOTE on "latest version": IATA stopped publishing the paper
// TACT Tariff Manuals (North America / Worldwide) with the
// October 2021 edition — the live product is TACT Online,
// updated in real time. The CALCULATION RULES implemented here
// (chargeable weight, divisors 6000/366/166.67, BEW, class-rate
// percentages TACT Rules §3.7, precedence §3.3) are edition-
// stable. Live RATE DATA is sector/carrier specific and comes
// from the ACMS Rates module (Pricing And Other Charges), not
// from this engine.
//
// Rate classes implemented:
//   M — minimum charge (flat floor)
//   N — normal general cargo rate (< 45 kg)
//   Q — quantity rate (45/100/250/300/500/1000 kg breaks)
//   C — Specific Commodity Rate (SCR, 4-digit item number)
//   S — class-rate SURCHARGE (AVI, VAL, HUM)  — TACT Rules 3.7
//   R — class-rate REBATE (NWP, BAG)          — TACT Rules 3.7
// ============================================================

export type TactRateClass = 'M' | 'N' | 'Q' | 'C' | 'S' | 'R'

/** IATA areas (TACT area codes used by the class-rate tables). */
export type IataArea = 1 | 2 | 3

// ------------------------------------------------------------
// TACT rounding rules (document §"Chargeable Weight")
// ------------------------------------------------------------

/**
 * Gross/chargeable weight in KG: fractions round UP to the next
 * higher HALF kilogram. 4.15→4.5 · 4.70→5.0 · 8.80→9.0
 */
export function tactRoundWeightKg(kg: number): number {
  return Math.ceil(kg * 2 - 1e-9) / 2
}

/**
 * Weight in LB: fractions round UP to the next higher FULL pound.
 * 10.40→11 · 25.81→26
 */
export function tactRoundWeightLb(lb: number): number {
  return Math.ceil(lb - 1e-9)
}

/**
 * Package dimensions: fractions round to the nearest higher/lower
 * half centimetre or inch — the uploaded deck's worked examples
 * (150.2→150, 125.5→126, 100.6→101, 75 1/8→75, 65 1/2→66, 55 3/4→56)
 * all resolve to nearest-whole with ties up, which is what this
 * function reproduces.
 */
export function tactRoundDim(dim: number): number {
  return Math.round(dim)
}

// ------------------------------------------------------------
// Volumetric weight (document §"The calculation formula for
// volumetric weight")
//   cm  : L×W×H ÷ 6000  = kg
//   in  : L×W×H ÷ 366   = kg
//   in+lb: L×W×H ÷ 166  = lb  (deck uses 166; dims.ts uses the
//          precise 166.67 for the DIM sheet — both accepted, the
//          deck's 166 is the exam/book figure)
// ------------------------------------------------------------

export interface TactPiece {
  qty: number
  l: number
  w: number
  h: number
  unit: 'CM' | 'IN'
}

export interface TactVolumetricResult {
  /** dims after TACT rounding, per line (deck rule applied first) */
  roundedDims: Array<{ qty: number; l: number; w: number; h: number; unit: 'CM' | 'IN' }>
  /** volumetric KG (for CM and IN routes) */
  volumetricKg: number
  /** volumetric LB (only when unit = IN and pounds requested) */
  volumetricLb: number | null
  divisorLabel: string
  trace: string[]
}

function roundVolKg(kg: number): number {
  return tactRoundWeightKg(kg)
}
function roundVolLb(lb: number): number {
  return tactRoundWeightLb(lb)
}

/**
 * Volumetric weight over a multi-piece shipment. Per the document,
 * when the whole consignment travels on ONE waybill at ONE rate the
 * chargeable weight comes from the TOTAL gross vs TOTAL volume —
 * never per package.
 */
export function tactVolumetricWeight(
  pieces: TactPiece[],
  opts: { inPounds?: boolean; kgDivisorIn?: number; lbDivisorIn?: number } = {},
): TactVolumetricResult {
  const kgDivisorIn = opts.kgDivisorIn ?? 366
  const lbDivisorIn = opts.lbDivisorIn ?? 166
  const roundedDims: TactVolumetricResult['roundedDims'] = []
  const trace: string[] = []
  let totalCubicCm = 0
  let totalCubicIn = 0
  let sawIn = false

  for (const p of pieces) {
    const l = tactRoundDim(p.l)
    const w = tactRoundDim(p.w)
    const h = tactRoundDim(p.h)
    roundedDims.push({ qty: p.qty, l, w, h, unit: p.unit })
    if (p.unit === 'CM') {
      totalCubicCm += p.qty * l * w * h
      trace.push(`${p.qty}(${l}x${w}x${h}cm) = ${(p.qty * l * w * h).toLocaleString()} cm³`)
    } else {
      sawIn = true
      totalCubicIn += p.qty * l * w * h
      trace.push(`${p.qty}(${l}x${w}x${h}in) = ${(p.qty * l * w * h).toLocaleString()} in³`)
    }
  }

  let volumetricKg = 0
  let volumetricLb: number | null = null
  let divisorLabel = ''

  if (totalCubicCm > 0) {
    volumetricKg += totalCubicCm / 6000
    divisorLabel = '÷6000 (cm³→kg)'
  }
  if (totalCubicIn > 0) {
    volumetricKg += totalCubicIn / kgDivisorIn
    divisorLabel = divisorLabel
      ? `${divisorLabel} + ÷${kgDivisorIn} (in³→kg)`
      : `÷${kgDivisorIn} (in³→kg)`
    if (opts.inPounds && sawIn) {
      volumetricLb = roundVolLb(totalCubicIn / lbDivisorIn)
      trace.push(`in³ ÷ ${lbDivisorIn} = ${totalCubicIn / lbDivisorIn} lb → ${volumetricLb} lb`)
    }
  }
  volumetricKg = roundVolKg(volumetricKg)
  trace.push(`volumetric = ${volumetricKg} kg`)

  return { roundedDims, volumetricKg, volumetricLb, divisorLabel, trace }
}

/**
 * Chargeable weight = higher of total gross weight and total
 * volumetric weight (weights pre-rounded with the TACT rules).
 */
export function tactChargeableWeight(
  grossKg: number,
  volumetricKg: number,
): { chargeableKg: number; basis: 'GROSS' | 'VOLUMETRIC' } {
  const g = tactRoundWeightKg(grossKg)
  const v = volumetricKg
  return g >= v
    ? { chargeableKg: g, basis: 'GROSS' }
    : { chargeableKg: v, basis: 'VOLUMETRIC' }
}

// ------------------------------------------------------------
// BEW — break-even weight rule (document §"Method 3 Charging
// by BEW"):  BEW = HW × LR / HR
//   HW = higher minimum weight break, LR = lower rate, HR = higher rate
// Above BEW the lower-rate break is cheaper; the AWB then shows
// the ACTUAL gross weight as gross and the BEW-implied break as
// chargeable (rating-up).
// ------------------------------------------------------------

export function calculateBew(higherBreakKg: number, lowerRate: number, higherRate: number): number {
  if (higherRate <= 0) throw new Error('Higher rate must be > 0')
  return Math.round(((higherBreakKg * lowerRate) / higherRate) * 100) / 100
}

// ------------------------------------------------------------
// Rate table entries (sector rate display, e.g. ADD/JED)
// ------------------------------------------------------------

export interface TactRateRow {
  class: TactRateClass
  /** Q/SCR weight break ("45", "100", "500") */
  weightBreakKg?: number
  /** SCR 4-digit commodity item number ("0007", "0420") */
  itemNo?: string
  /** carrier prefix for flagged carrier-specific rates ("ET") */
  carrier?: string
  rate: number
  currency?: string
}

export interface TactSectorRateTable {
  origin: string
  destination: string
  currency: string
  rows: TactRateRow[]
}

// ------------------------------------------------------------
// Class rates (CR) — TACT Rules 3.7 surcharge/rebate tables
// Percentages below reproduce the uploaded document's worked
// examples (TACT Rule 3.7.2/3.7.6/3.7.7/3.7.8/3.7.9 tables).
// ------------------------------------------------------------

export type ClassCommodity = 'AVI' | 'VAL' | 'HUM' | 'HUM_ASH' | 'NWP' | 'BAG'

export interface ClassRateRule {
  commodity: ClassCommodity
  /** true → S surcharge, false → R rebate */
  surcharge: boolean
  /** % of the applicable GCR (N) — e.g. 175 = 175% of N */
  percentOfN: number
  /** % applied to the published minimum M */
  percentOfM: number
  /** absolute floor for the minimum charge (USD-equivalent) */
  minimumFloorUsd?: number
  spec: string
}

/**
 * TACT Rules 3.7.2 — live animals (AVI). Rows selected by IATA
 * area pair; baby poultry < 72 h uses its own row (deck ex. KUL/YVR
 * Area3↔Area1 = 100% of N).
 */
export function aviClassRate(fromArea: IataArea, toArea: IataArea): ClassRateRule {
  const same = fromArea === toArea
  const bothArea2 = fromArea === 2 && toArea === 2
  let pct: number
  if (bothArea2) pct = 175
  else if (same) pct = 175
  else if ([fromArea, toArea].includes(2) && [fromArea, toArea].includes(3)) pct = 150
  else pct = 100
  return {
    commodity: 'AVI',
    surcharge: true,
    percentOfN: pct,
    percentOfM: 200,
    spec: `TACT Rules 3.7.2 (Area ${fromArea}↔Area ${toArea}: ${pct}% of N, M surcharged 200%)`,
  }
}

/** TACT Rules 3.7.6 — valuable cargo (declared value ≥ USD 1000/gross kg). */
export function valClassRate(_fromArea: IataArea, _toArea: IataArea, fromFrance = false): ClassRateRule {
  return {
    commodity: 'VAL',
    surcharge: true,
    percentOfN: 200,
    percentOfM: fromFrance ? 400 : 200,
    minimumFloorUsd: 50,
    spec: `TACT Rules 3.7.6 (SN200, M ${fromFrance ? 400 : 200}% not less than USD 50)`,
  }
}

/** TACT Rules 3.7.9 — human remains. Coffin within Area 2: SN200. Ashes: normal GCR. */
export function humClassRate(fromArea: IataArea, toArea: IataArea, ashes = false): ClassRateRule {
  if (ashes) {
    return {
      commodity: 'HUM_ASH',
      surcharge: false,
      percentOfN: 100,
      percentOfM: 100,
      minimumFloorUsd: 65,
      spec: 'TACT Rules 3.7.9 (ashes: applicable GCR, M 100% not less than USD 65)',
    }
  }
  const withinArea2 = fromArea === 2 && toArea === 2
  return {
    commodity: 'HUM',
    surcharge: true,
    percentOfN: withinArea2 ? 200 : 100,
    percentOfM: withinArea2 ? 200 : 100,
    minimumFloorUsd: 65,
    spec: withinArea2
      ? 'TACT Rules 3.7.9 (coffin within Area 2: SN200, M 200% not less than USD 65)'
      : 'TACT Rules 3.7.9 (coffin outside Area 2 pair: applicable GCR, M not less than USD 65)',
  }
}

/** TACT Rules 3.7.7 — newspapers, magazines, periodicals, books (NWP): 50% of N rebate. */
export function nwpClassRate(): ClassRateRule {
  return {
    commodity: 'NWP',
    surcharge: false,
    percentOfN: 50,
    percentOfM: 100,
    spec: 'TACT Rules 3.7.7 (RN50, M 100%; apply cheaper GCR where lower)',
  }
}

/** TACT Rules 3.7.8 — baggage shipped as cargo: 100% of N, ticket + flight details on AWB. */
export function bagClassRate(): ClassRateRule {
  return {
    commodity: 'BAG',
    surcharge: false,
    percentOfN: 100,
    percentOfM: 100,
    spec: 'TACT Rules 3.7.8 (100% of N from all IATA areas, M 100%)',
  }
}

// ------------------------------------------------------------
// Full TACT rating — precedence engine (TACT Rules 3.3)
//   Rule 1: SCR > CR > GCR
//   Rule 2: CR > GCR
//   Rule 3: GCR may undercut SCR EXCEPT when the SCR covers an
//           item for which a CR applies
//   Rule 4: for R-items (NWP/BAG) a cheaper GCR may be applied
// ------------------------------------------------------------

export interface TactRatingInput {
  table: TactSectorRateTable
  /** TACT-rounded chargeable weight (tactChargeableWeight output) */
  chargeableKg: number
  grossKg: number
  /** 'GROSS' | 'VOLUMETRIC' — carried through to the result */
  _basis?: 'GROSS' | 'VOLUMETRIC'
  /** internal: class-rate rule threaded for the M-floor step */
  _lastClassRule?: ClassRateRule
  /** specific commodity rate item claimed for this shipment */
  scrItemNo?: string
  /** class-rate commodity (AVI/VAL/HUM/NWP/BAG) */
  classCommodity?: ClassCommodity
  /** class-rate rule override (defaults from 3.7 helpers) */
  classRule?: ClassRateRule
  /** IATA areas of origin/destination (needed for AVI/HUM percentages) */
  fromArea?: IataArea
  toArea?: IataArea
  /** TACT Rules 3.7.6 France exception */
  valFromFrance?: boolean
  /** human remains shipped as ashes (3.7.9) */
  humAshes?: boolean
  /** valuation charge input */
  declaredValueForCarriage?: number
  valuationChargePer100?: number
  dueAgent?: number
  dueCarrier?: number
}

export interface AwbRatingLine {
  pieces: number
  grossWeightKg: number
  /** AWB box 22B rate class: M | N | Q | C | S | R */
  rateClass: TactRateClass
  /** box 22C commodity item number (SCR) or class basis (SN200, RN50, N175…) */
  commodityItemNo: string
  chargeableWeightKg: number
  rate: number | null
  total: number
  description?: string
}

export interface TactRatingResult {
  chargeableKg: number
  basis: 'GROSS' | 'VOLUMETRIC'
  appliedClass: TactRateClass
  appliedRate: number | null
  appliedBasis: string // "N", "Q45", "SCR4110", "SN200", "RN50"…
  weightCharge: number
  minimumApplied: boolean
  ratingUpApplied: boolean
  valuationCharge: number
  otherChargesDueAgent: number
  otherChargesDueCarrier: number
  total: number
  currency: string
  bewChecked: boolean
  /** human-readable audit trail (TACT clause references included) */
  trace: string[]
  /** AWB box 22 rating portion line */
  awbLine: AwbRatingLine
}

const EPS = 1e-9

function r2(n: number): number {
  // +1e-9 guards the classic FP truncation: 312.5 × 4.31 = 1346.875
  // must round to 1346.88, not 1346.87.
  return Math.round(n * 100 + 1e-9) / 100
}

interface Candidate {
  class: TactRateClass
  basis: string
  itemNo: string
  rate: number | null
  billedWeight: number
  total: number
  ratingUp: boolean
  note: string
}

/**
 * Rate a shipment under TACT rules with full precedence evaluation.
 * Every candidate (SCR / CR / GCR incl. rating-up) is charged and the
 * LOWEST total wins, subject to the 3.3 exceptions encoded below.
 */
export function rateShipmentTact(input: TactRatingInput): TactRatingResult {
  const { table, chargeableKg } = input
  if (chargeableKg <= 0) throw new Error('Chargeable weight must be > 0')

  const trace: string[] = [`Sector ${table.origin}/${table.destination}, chargeable ${chargeableKg} kg (gross ${input.grossKg} kg)`]
  const candidates: Candidate[] = []

  const mRow = table.rows.find((r) => r.class === 'M')
  const nRow = table.rows.find((r) => r.class === 'N')
  if (!nRow) throw new Error('Rate table must include an N rate')
  const currency = table.currency ?? nRow.currency ?? 'USD'

  // ---- GCR: N + Q breaks (incl. rating-up, the BEW rule in action) ----
  const qRows = table.rows
    .filter((r) => r.class === 'Q' && r.weightBreakKg)
    .sort((a, b) => (a.weightBreakKg ?? 0) - (b.weightBreakKg ?? 0))
  let bewChecked = false

  candidates.push({
    class: 'N', basis: 'N', itemNo: '',
    rate: nRow.rate, billedWeight: chargeableKg,
    total: chargeableKg * nRow.rate, ratingUp: false,
    note: 'GCR normal rate',
  })
  trace.push(`N @ ${nRow.rate.toFixed(2)} × ${chargeableKg} = ${r2(chargeableKg * nRow.rate)}`)

  for (const q of qRows) {
    const hw = q.weightBreakKg as number
    if (hw <= chargeableKg) {
      candidates.push({
        class: 'Q', basis: `Q${hw}`, itemNo: '',
        rate: q.rate, billedWeight: chargeableKg,
        total: chargeableKg * q.rate, ratingUp: false,
        note: `quantity rate +${hw}kg`,
      })
      trace.push(`Q${hw} @ ${q.rate.toFixed(2)} × ${chargeableKg} = ${r2(chargeableKg * q.rate)}`)
    } else {
      // BEW check: is the higher break at the lower rate cheaper?
      const bew = calculateBew(hw, q.rate, nRow.rate)
      bewChecked = true
      const total = hw * q.rate
      candidates.push({
        class: 'Q', basis: `Q${hw}`, itemNo: '',
        rate: q.rate, billedWeight: hw,
        total, ratingUp: true,
        note: `rating-up (BEW ${bew} kg)`,
      })
      trace.push(
        `Q${hw} rating-up: BEW = ${hw} × ${q.rate.toFixed(2)} ÷ ${nRow.rate.toFixed(2)} = ${bew} kg → ${hw}kg @ ${q.rate.toFixed(2)} = ${r2(total)}`,
      )
    }
  }

  // ---- SCR (class C): item must match AND minimum weight break satisfied ----
  if (input.scrItemNo) {
    const scrRows = table.rows.filter((r) => r.class === 'C' && r.itemNo === input.scrItemNo)
    const usable = scrRows.filter((r) => (r.weightBreakKg ?? 0) <= chargeableKg)
    if (usable.length === 0 && scrRows.length > 0) {
      // rating-up at SCR minimum break is permitted (deck banana ex.: 360 kg billed at +500 break)
      const lowest = scrRows.reduce((a, b) => ((a.weightBreakKg ?? 0) <= (b.weightBreakKg ?? 0) ? a : b))
      const hw = lowest.weightBreakKg as number
      candidates.push({
        class: 'C', basis: `SCR${input.scrItemNo}(+${hw})`, itemNo: input.scrItemNo,
        rate: lowest.rate, billedWeight: hw,
        total: hw * lowest.rate, ratingUp: true,
        note: `SCR item ${input.scrItemNo} billed at its +${hw}kg break (TACT 3.6/3.3)`,
      })
      trace.push(`SCR ${input.scrItemNo}: min break ${hw}kg → billed ${hw} × ${lowest.rate.toFixed(2)} = ${r2(hw * lowest.rate)}`)
    } else {
      for (const s of usable) {
        const total = chargeableKg * s.rate
        candidates.push({
          class: 'C', basis: `SCR${input.scrItemNo}(+${s.weightBreakKg ?? 0})`, itemNo: input.scrItemNo,
          rate: s.rate, billedWeight: chargeableKg,
          total, ratingUp: false,
          note: `specific commodity rate item ${input.scrItemNo}`,
        })
        trace.push(`SCR ${input.scrItemNo}(+${s.weightBreakKg ?? 0}) @ ${s.rate.toFixed(2)} × ${chargeableKg} = ${r2(total)}`)
      }
    }
  }

  // ---- Class rate (CR): surcharge (S) or rebate (R) over the applicable GCR ----
  if (input.classCommodity) {
    const rule =
      input.classRule ??
      (input.classCommodity === 'AVI'
        ? aviClassRate(input.fromArea ?? 2, input.toArea ?? 2)
        : input.classCommodity === 'VAL'
          ? valClassRate(input.fromArea ?? 2, input.toArea ?? 2, input.valFromFrance)
          : input.classCommodity === 'HUM' || input.classCommodity === 'HUM_ASH'
            ? humClassRate(input.fromArea ?? 2, input.toArea ?? 2, input.humAshes)
            : input.classCommodity === 'NWP'
              ? nwpClassRate()
              : bagClassRate())
    const pct = rule.percentOfN / 100
    // full precision — deck NWP example bills 150 × 3.225 = 483.75;
    // intermediate rounding of the rate would give 484.5 (wrong)
    const rate = nRow.rate * pct
    const total = r2(chargeableKg * rate)
    const code = `${rule.surcharge ? 'S' : 'R'}N${rule.percentOfN}`
    candidates.push({
      class: rule.surcharge ? 'S' : 'R', basis: code, itemNo: rule.commodity,
      rate, billedWeight: chargeableKg,
      total, ratingUp: false,
      note: rule.spec,
    })
    trace.push(`${code} (${rule.commodity}) @ ${rate.toFixed(2)} × ${chargeableKg} = ${r2(total)} — ${rule.spec}`)
    input._lastClassRule = rule
  }

  // ---- precedence selection (TACT Rules 3.3) ----
  const rule = input._lastClassRule
  const classApplies = input.classCommodity != null && rule != null
  const classIsSurcharge = classApplies && rule.surcharge === true
  let best: Candidate

  if (classApplies && classIsSurcharge && input.scrItemNo) {
    // Rule 1: SCR takes precedence over CR and GCR. Rule 3 exception:
    // because the SCR covers an item subject to a CR, the cheaper GCR
    // may NOT be applied.
    best = candidates.find((c) => c.class === 'C') ?? candidates.find((c) => c.class === 'S')!
    trace.push(
      'TACT 3.3 Rule 1: SCR takes precedence over CR/GCR — Rule 3 exception blocks the cheaper GCR',
    )
  } else if (classApplies && classIsSurcharge) {
    // AVI / VAL / HUM: the class SURCHARGE is mandatory — the plain GCR
    // is not an option for surcharge commodities (TACT Rules 3.7).
    best = candidates.find((c) => c.class === 'S')!
    trace.push(`Class surcharge ${best.basis} is MANDATORY for ${best.itemNo} (TACT Rules 3.7) — plain GCR not applicable`)
  } else {
    // Rule 3 normal + Rule 4 (rebate items): lowest total wins; ties favour lower billed weight
    best = candidates[0]
    for (const c of candidates) {
      if (c.total < best.total - EPS) best = c
      else if (Math.abs(c.total - best.total) < EPS && c.billedWeight < best.billedWeight) best = c
    }
  }

  // ---- minimum charge (M) as floor, with class-rate surcharged M ----
  let minimumApplied = false
  if (mRow) {
    let mAmount = mRow.rate
    let mNote = 'M (published minimum)'
    const rule = input._lastClassRule
    if (rule && (input.classCommodity != null)) {
      const surchargedM = r2((mRow.rate * rule.percentOfM) / 100)
      const floor = rule.minimumFloorUsd ?? 0
      mAmount = Math.max(surchargedM, floor)
      mNote = `${rule.surcharge ? 'S' : 'R'}M${rule.percentOfM} = ${surchargedM}${floor ? ` (floor ${floor})` : ''}`
      if (rule.commodity === 'NWP' || rule.commodity === 'BAG') mNote += ' — rebate items keep published M (100%)'
    }
    if (best.total < mAmount - EPS) {
      trace.push(`${mNote} applies: ${mAmount.toFixed(2)} > best weight-based ${r2(best.total)}`)
      best = {
        class: mRow.class, basis: 'M', itemNo: '',
        rate: mAmount, billedWeight: chargeableKg,
        total: mAmount, ratingUp: false,
        note: mNote,
      }
      minimumApplied = true
    } else {
      trace.push(`${mNote} ${mAmount.toFixed(2)} does not apply (weight-based total is higher)`)
    }
  }

  const valuationCharge = calculateValuationCharge(
    input.declaredValueForCarriage ?? 0,
    input.valuationChargePer100 ?? 0.5,
  )
  const dueAgent = r2(input.dueAgent ?? 0)
  const dueCarrier = r2(input.dueCarrier ?? 0)
  const weightCharge = r2(best.total)
  const total = r2(weightCharge + valuationCharge + dueAgent + dueCarrier)

  if (best.ratingUp) trace.push(`SELECTED ${best.basis} via rating-up (lowest total, TACT 3.3)`)
  else trace.push(`SELECTED ${best.basis}${minimumApplied ? ' (minimum charge)' : ''}`)

  return {
    chargeableKg,
    basis: input._basis ?? 'GROSS',
    appliedClass: best.class,
    appliedRate: best.rate,
    appliedBasis: best.basis,
    weightCharge,
    minimumApplied,
    ratingUpApplied: best.ratingUp,
    valuationCharge,
    otherChargesDueAgent: dueAgent,
    otherChargesDueCarrier: dueCarrier,
    total,
    currency,
    bewChecked,
    trace,
    awbLine: {
      pieces: 0,
      grossWeightKg: input.grossKg,
      rateClass: best.class,
      commodityItemNo: best.itemNo,
      chargeableWeightKg: best.billedWeight,
      rate: best.rate,
      total: weightCharge,
    },
  }
}

function calculateValuationCharge(declaredValue: number, per100 = 0.5): number {
  if (declaredValue <= 0) return 0
  const units = Math.ceil(declaredValue / 100)
  return r2(units * per100)
}
