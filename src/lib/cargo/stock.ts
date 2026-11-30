// ============================================================
// AWB STOCK ENGINE · range validation, utilization, low-stock alerts
//
// IATA: an airline receives AWB stock in blocks (prefix + 7-digit
// serial range). This module guards block hygiene BEFORE the DB is
// touched and derives the numbers the UI shows (remaining, % used,
// next number with check digit).
// ============================================================
import { buildAwbNumber } from './awb'

/** Warn operations when an in-use range falls to this many serials or fewer. */
export const LOW_STOCK_THRESHOLD = 25

/** Fraud/typo guard: no single range may exceed this many documents. */
export const MAX_RANGE_SPAN = 100_000

const PREFIX_RE = /^\d{3}$/
const SERIAL_RE = /^\d{7}$/

export interface StockRangeInput {
  prefix: string
  rangeStart: string
  rangeEnd: string
}

export interface StockRangeValidation {
  valid: boolean
  error?: string
  span?: number
}

export function validateStockRange(input: StockRangeInput): StockRangeValidation {
  const { prefix, rangeStart, rangeEnd } = input
  if (!PREFIX_RE.test(prefix)) {
    return { valid: false, error: 'Airline prefix must be exactly 3 digits (IATA cargo accounting prefix, e.g. 555)' }
  }
  if (!SERIAL_RE.test(rangeStart) || !SERIAL_RE.test(rangeEnd)) {
    return { valid: false, error: 'Serial numbers must be exactly 7 digits (e.g. 3000000)' }
  }
  const start = Number(rangeStart)
  const end = Number(rangeEnd)
  if (end > 9_999_999) {
    return { valid: false, error: 'rangeEnd exceeds the 7-digit serial ceiling (9999999)' }
  }
  if (start > end) {
    return { valid: false, error: 'rangeStart must be less than or equal to rangeEnd' }
  }
  const span = end - start + 1
  if (span > MAX_RANGE_SPAN) {
    return { valid: false, error: `A single stock range may not exceed ${MAX_RANGE_SPAN} documents · split it into smaller blocks` }
  }
  return { valid: true, span }
}

/** Serials still un-issued in the range (0 when over-drawn). */
export function serialsLeft(s: { rangeEnd: string; nextSerial: string }): number {
  return Math.max(0, Number(s.rangeEnd) - Number(s.nextSerial) + 1)
}

/** Total documents the block ever contained. */
export function rangeSize(s: { rangeStart: string; rangeEnd: string }): number {
  return Math.max(0, Number(s.rangeEnd) - Number(s.rangeStart) + 1)
}

/** % of the block already issued (1 decimal). */
export function utilizationPct(s: { rangeStart: string; rangeEnd: string; nextSerial: string }): number {
  const size = rangeSize(s)
  if (size === 0) return 0
  const issued = Math.min(size, Math.max(0, Number(s.nextSerial) - Number(s.rangeStart)))
  return Math.round((issued / size) * 1000) / 10
}

/** Alert flag for the UI (terminal ranges never alert). */
export function isLowStock(s: { rangeStart: string; rangeEnd: string; nextSerial: string; status: string }): boolean {
  if (s.status === 'EXHAUSTED' || s.status === 'LOST') return false
  return serialsLeft(s) <= LOW_STOCK_THRESHOLD
}

/** The next document number this block will produce, check digit included. */
export function nextAwbPreview(s: { prefix: string; nextSerial: string }): { number: string } {
  return buildAwbNumber(s.prefix, s.nextSerial)
}
