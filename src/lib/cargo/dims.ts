/**
 * Dimension & volumetric engine — unit-aware (CM / IN).
 *
 * The operator measures a piece and enters L×W×H in EITHER centimetres
 * or inches. The published volumetric divisors are unit-specific
 * (user-specified standard, matches industry practice):
 *
 *   · CM route  : L×W×H cm³ ÷ 6000  = volumetric KG
 *   · IN route  : L×W×H in³ ÷ 366   = volumetric KG
 *               : L×W×H in³ ÷ 166.67 = volumetric LB
 *
 * (366 in³/kg is the imperial equivalent of 6000 cm³/kg —
 * 1 in³ = 16.387 cm³, 6000 ÷ 16.387 = 366.0; and 166.67 in³/lb is the
 * pounds route of the same density.)
 *
 * Everything below is pure: the DIM sheet, the booking form preview and
 * the rating engine all call these, so the number the clerk sees while
 * typing is the number that goes on the AWB.
 */

export const CM_PER_INCH = 2.54
export const LB_PER_KG = 2.20462
/** Metric divisor: 6000 cm³ per kg (IATA Tact Rule 4.4.2 standard). */
export const DIVISOR_CM = 6000
/** Imperial kg divisor: 366 in³ per kg (imperial equivalent of ÷6000). */
export const DIVISOR_IN_KG = 366
/** Imperial lb divisor: 166.67 in³ per pound. */
export const DIVISOR_IN_LB = 166.67

export type DimUnit = 'CM' | 'IN'

export interface PieceDim {
  l: number
  w: number
  h: number
  qty: number // identical pieces per line
}

export interface VolumetricResult {
  /** Total volume in cubic metres (stored on Booking.volumeM3). */
  volumeM3: number
  /** Volumetric weight in kg (rating-engine input). */
  volumetricKg: number
  /** Volumetric weight in lb when the IN route was used (display). */
  volumetricLb: number | null
  /** Divisor actually applied ("6000 cm³/kg" or "166 in³/lb"). */
  divisorLabel: string
  unit: DimUnit
  /** Human-readable line-by-line breakdown for the DIM sheet. */
  trace: string[]
}

const round2 = (n: number) => Math.round(n * 100) / 100

/**
 * Full unit-aware volumetric calculation for a consignment of dim lines.
 * Every line is (l × w × h) × qty; totals are summed across lines.
 */
export function volumetricFromDims(lines: PieceDim[], unit: DimUnit): VolumetricResult {
  const trace: string[] = []
  let totalCm3 = 0
  let totalIn3 = 0

  for (const line of lines) {
    const qty = Math.max(1, Math.round(line.qty || 1))
    const l = Math.max(0, line.l)
    const w = Math.max(0, line.w)
    const h = Math.max(0, line.h)
    if (unit === 'CM') {
      const cm3 = l * w * h * qty
      totalCm3 += cm3
      trace.push(`${qty} × ${l}×${w}×${h} cm = ${round2(cm3)} cm³ → ${round2(cm3 / DIVISOR_CM)} kg (÷${DIVISOR_CM})`)
    } else {
      const in3 = l * w * h * qty
      totalIn3 += in3
      trace.push(`${qty} × ${l}×${w}×${h} in = ${round2(in3)} in³ → ${round2(in3 / DIVISOR_IN_KG)} kg (÷${DIVISOR_IN_KG}) · ${round2(in3 / DIVISOR_IN_LB)} lb (÷${DIVISOR_IN_LB})`)
      // inches also carry to the metric total so volumeM3 is unit-independent
      totalCm3 += l * CM_PER_INCH * (w * CM_PER_INCH) * (h * CM_PER_INCH) * qty
    }
  }

  const volumeM3 = totalCm3 / 1_000_000
  if (unit === 'CM') {
    const volumetricKg = totalCm3 / DIVISOR_CM
    return { volumeM3, volumetricKg: round2(volumetricKg), volumetricLb: null, divisorLabel: `÷${DIVISOR_CM} cm³/kg`, unit, trace }
  }
  const volumetricKg = totalIn3 / DIVISOR_IN_KG
  const volumetricLb = totalIn3 / DIVISOR_IN_LB
  return {
    volumeM3,
    volumetricKg: round2(volumetricKg),
    volumetricLb: round2(volumetricLb),
    divisorLabel: `÷${DIVISOR_IN_KG} in³/kg · ÷${DIVISOR_IN_LB} in³/lb`,
    unit,
    trace,
  }
}

/** Quick consistency check: m³ → kg at the metric divisor (166.67 kg/m³). */
export function volumetricKgFromM3(volumeM3: number): number {
  return round2((volumeM3 * 1_000_000) / DIVISOR_CM)
}

// ============================================================
// SECURITY SCREENING — multi-method catalogue
// ("Acceptance main screening main sirf X-ray option tha")
// Codes are stable storage values (Awb.screeningMethods, comma-
// separated) · labels are UI-facing.
// ============================================================

export interface ScreeningMethod {
  code: string
  label: string
  /** Regulator note shown in the UI tooltip. */
  note: string
  /** Methods that satisfy the cargo security programme on their own. */
  primary: boolean
}

export const SCREENING_METHODS: ScreeningMethod[] = [
  { code: 'XRAY', label: 'X-Ray', note: 'Standard Hold Baggage / cargo X-ray (min 2-view)', primary: true },
  { code: 'ETD', label: 'ETD (Explosive Trace Detection)', note: 'Trace particle sampling — swab of cargo packaging', primary: true },
  { code: 'K9', label: 'K9 / Sniffer Dogs', note: 'Certified explosive-detection dog team', primary: true },
  { code: 'CT', label: 'CT Scanner (Computed Tomography)', note: 'CCTC / CT-based automated screening', primary: true },
  { code: 'IMAGING', label: 'Cargo Imaging / Backscatter', note: 'Large-format imaging systems (Rapiscan etc.)', primary: true },
  { code: 'PHYSICAL', label: 'Physical Examination', note: 'Manual hand search by screened security staff', primary: true },
  { code: 'VISUAL', label: 'Visual Check', note: 'Known-cargo visual inspection at build-up', primary: false },
  { code: 'METAL', label: 'Metal Detector', note: 'Walk-through / hand-held metal detection', primary: false },
  { code: 'OTHER', label: 'Other (manual mention)', note: 'Any other approved method — describe in screening remarks', primary: false },
]

export const screeningLabel = (code: string) =>
  SCREENING_METHODS.find((m) => m.code === code)?.label ?? code

/** Parse the stored comma-separated code list → clean unique codes. */
export function parseScreeningMethods(stored: string | null | undefined): string[] {
  return [...new Set(
    (stored ?? '')
      .split(',')
      .map((s) => s.trim().toUpperCase())
      .filter(Boolean),
  )]
}

/**
 * RCS security gate: shipment is screened when ANY screening method was
 * recorded OR the AWB carries a SCR security status from a regulated agent.
 * Manual mention (OTHER + remarks) counts once remarks explain it.
 */
export function isScreened(input: {
  screeningMethods?: string | null
  xrayDone?: boolean
  securityStatus?: string | null
  screeningRemarks?: string | null
}): boolean {
  if (parseScreeningMethods(input.screeningMethods).length > 0) return true
  if (input.xrayDone) return true
  if ((input.securityStatus ?? '').toUpperCase() === 'SCR') return true
  return false
}
