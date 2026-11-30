// ============================================================
// AWB numbering · IATA standard 11-digit air waybill
// Format: prefix(3) + serial(7) + check digit
// Check digit = serial number MOD 7
// ============================================================

export const AIRLINE_PREFIX = '555' // fictional carrier "SQX" demo prefix

export interface AwbNumberParts {
  prefix: string
  serial: string // 7-digit
  checkDigit: number
  number: string // "555-12345675"
}

/** Check digit = serial mod 7 (IATA). */
export function checkDigitFor(serial: string | number): number {
  return Number(serial) % 7
}

export function formatAwbNumber(prefix: string, serial: string, checkDigit: number): string {
  return `${prefix}-${serial}${checkDigit}`
}

export function buildAwbNumber(prefix: string, serial: string): AwbNumberParts {
  const cd = checkDigitFor(serial)
  return { prefix, serial, checkDigit: cd, number: formatAwbNumber(prefix, serial, cd) }
}

/** Validate a full AWB number "555-12345675" or "55512345675". */
export function validateAwbNumber(input: string): { valid: boolean; error?: string; parts?: AwbNumberParts } {
  const cleaned = input.replace(/[-\s]/g, '')
  if (!/^\d{11}$/.test(cleaned)) return { valid: false, error: 'AWB must be 11 digits (prefix + serial + check digit)' }
  const prefix = cleaned.slice(0, 3)
  const serial = cleaned.slice(3, 10)
  const cd = Number(cleaned.slice(10))
  if (checkDigitFor(serial) !== cd) {
    return { valid: false, error: `Check digit mismatch: expected ${checkDigitFor(serial)}, got ${cd}` }
  }
  return { valid: true, parts: { prefix, serial, checkDigit: cd, number: formatAwbNumber(prefix, serial, cd) } }
}
