'use client'

/**
 * CARGO HELPER FACE · live-per-keystroke field validation widget.
 *
 * Behaviour: while the user types into a field the value is validated on
 * EVERY keystroke · no submit needed. A procedural face reacts emotionally:
 *   empty  → neutral face  (nothing typed yet, nothing wrong)
 *   valid  → calm green face
 *   invalid→ red face + the rule AND a concrete example of correct input
 *             ("do it like this: 020-12345675")
 *
 * Design rules:
 *  - validation is pure functions (FIELD_RULES) so dialogs can reuse them to
 *    hard-disable their submit buttons · the face advises, the guard enforces;
 *  - the face is decorative SVG (aria-hidden); the real a11y signal lives on
 *    the input (aria-invalid) and in the message text;
 *  - empty REQUIRED fields never show the red face · the user has not done
 *    anything wrong yet; the disabled submit covers emptiness.
 */

import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

/* ------------------------------------------------------------------ */
/* Procedural face                                                     */
/* ------------------------------------------------------------------ */

export type FaceMood = 'idle' | 'happy' | 'angry'

export function CargoFace({ mood, className = 'h-4.5 w-4.5' }: { mood: FaceMood; className?: string }) {
  const color =
    mood === 'angry' ? 'text-red-500' : mood === 'happy' ? 'text-emerald-500' : 'text-muted-foreground/35'
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className={`${className} shrink-0 ${color} ${mood === 'angry' ? 'face-angry' : ''}`}
    >
      <rect x="2" y="2" width="20" height="20" rx="7.5" fill="currentColor" />
      {mood === 'angry' ? (
        <>
          {/* V-brows pressing down + squeezed eyes + frown = red angry face */}
          <path d="M6.4 9.4 L10.6 11.1" stroke="#fff" strokeWidth="1.7" strokeLinecap="round" />
          <path d="M17.6 9.4 L13.4 11.1" stroke="#fff" strokeWidth="1.7" strokeLinecap="round" />
          <circle cx="9" cy="12.7" r="1.05" fill="#fff" />
          <circle cx="15" cy="12.7" r="1.05" fill="#fff" />
          <path d="M8.5 17.9 Q12 15.5 15.5 17.9" stroke="#fff" strokeWidth="1.6" strokeLinecap="round" />
        </>
      ) : mood === 'happy' ? (
        <>
          <circle cx="9" cy="10.4" r="1.2" fill="#fff" />
          <circle cx="15" cy="10.4" r="1.2" fill="#fff" />
          <path d="M8 14.8 Q12 18.4 16 14.8" stroke="#fff" strokeWidth="1.6" strokeLinecap="round" />
        </>
      ) : (
        <>
          <circle cx="9" cy="10.4" r="1.2" fill="#fff" />
          <circle cx="15" cy="10.4" r="1.2" fill="#fff" />
          <path d="M8.6 15.6 L15.4 15.6" stroke="#fff" strokeWidth="1.6" strokeLinecap="round" />
        </>
      )}
    </svg>
  )
}

/* ------------------------------------------------------------------ */
/* Validators · pure, single source of truth (face + submit guards)    */
/* ------------------------------------------------------------------ */

export interface FieldCheck {
  ok: boolean
  /** what is wrong / the rule, shown under the field next to the angry face */
  msg?: string
  /** concrete correct example · the "do it like this" suggestion */
  example?: string
}

const ok: FieldCheck = { ok: true }
const bad = (msg: string, example: string): FieldCheck => ({ ok: false, msg, example })

/** IATA air waybill check digit: the 8th digit equals the 7-digit serial mod 7. */
export const awbCheckDigit = (serial7: string): number => (Number(serial7) % 7)

export const FIELD_RULES = {
  /** IATA airport / station code */
  airport: (v: string): FieldCheck =>
    /^[A-Z]{3}$/.test(v) ? ok : bad('IATA station code is exactly 3 uppercase letters (A-Z).', 'KHI'),

  /** airline designator + flight number, e.g. SQX101 / SQX201 (dummy airline) */
  flightNo: (v: string): FieldCheck =>
    /^[A-Z]{2}[0-9]{1,4}[A-Z]?$/.test(v)
      ? ok
      : bad('Flight number = 2-letter airline designator + 1-4 digits.', 'SQX101'),

  /** bare 7-digit AWB serial (stock ranges) */
  awbSerial7: (v: string): FieldCheck =>
    /^[0-9]{7}$/.test(v) ? ok : bad('AWB serial is exactly 7 digits (0-9).', '3000001'),

  /** 3-digit airline prefix */
  stockPrefix: (v: string): FieldCheck =>
    /^[0-9]{3}$/.test(v) ? ok : bad('Airline prefix is exactly 3 digits · the IATA cargo accounting code.', '020'),

  /**
   * Full AWB number: optional prefix + 7-digit serial + check digit.
   * The check digit is validated for real (serial mod 7), same rule the
   * backend refuses to issue without · the face catches it before the API does.
   */
  awbFull: (v: string): FieldCheck => {
    const m = /^([0-9]{3})-?([0-9]{7})([0-9])$/.exec(v)
    if (!m) return bad('AWB number = 3-digit prefix + 7-digit serial + check digit.', '020-12345675')
    const serial = m[2]
    const expected = awbCheckDigit(serial)
    if (Number(m[3]) !== expected)
      return bad(`Check digit mismatch · serial ${serial} mod 7 is ${expected}, not ${m[3]}.`, `020-${serial}${expected}`)
    return ok
  },

  /** IATA ULD tag: type(3 letters) + number(4-5 digits) + owner(2 letters) [+ status letter] */
  uldTag: (v: string): FieldCheck =>
    /^[A-Z]{3}[0-9]{4,5}[A-Z]{2}[A-Z]?$/.test(v)
      ? ok
      : bad('ULD tag = 3-letter type + 4-5 digits + 2-letter owner code (status letter optional).', 'AKE12345SQ'),

  pieces: (v: string): FieldCheck => {
    if (!/^[0-9]+$/.test(v)) return bad('Pieces must be a whole number.', '4')
    const n = Number(v)
    if (n < 1 || n > 99999) return bad('Pieces must be between 1 and 99 999.', '4')
    return ok
  },

  weight: (v: string): FieldCheck => {
    if (!/^[0-9]{1,6}(\.[0-9]{1,2})?$/.test(v)) return bad('Weight in kilograms · digits only, up to 2 decimals.', '320.5')
    const n = Number(v)
    if (n <= 0) return bad('Weight must be greater than zero.', '320.5')
    if (n > 500000) return bad('Weight above 500 000 kg · split the shipment or book a charter.', '320.5')
    return ok
  },

  volume: (v: string): FieldCheck => {
    if (!/^[0-9]{1,5}(\.[0-9]{1,3})?$/.test(v)) return bad('Volume in cubic metres · digits only, up to 3 decimals.', '2.4')
    if (Number(v) <= 0) return bad('Volume must be greater than zero.', '2.4')
    return ok
  },

  money: (v: string): FieldCheck => {
    if (!/^[0-9]{1,9}(\.[0-9]{1,2})?$/.test(v)) return bad('Amount · digits only, up to 2 decimals, no separators.', '1250.50')
    return ok
  },

  email: (v: string): FieldCheck =>
    /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v) ? ok : bad('That does not look like a working email address.', 'ahmed@airline.com'),

  /** lowercase · digits · dots · underscores — the ops-identity copy style */
  username: (v: string): FieldCheck =>
    /^[a-z0-9._]{3,24}$/.test(v)
      ? ok
      : bad('Username: lowercase letters, digits, dots or underscores · 3 to 24 characters.', 'ops.khi'),

  participantCode: (v: string): FieldCheck =>
    /^[A-Z]{2}-[0-9]{4}$/.test(v)
      ? ok
      : bad('Participant code = 2-letter type + dash + 4 digits.', 'AG-1234'),

  /**
   * CASS agent ID · exactly 7 digits (user spec: "cass agent ki id 7 digit
   * ki hoti hy"). The IATA CASS settlement number issued per agent.
   */
  cassId: (v: string): FieldCheck =>
    /^[0-9]{7}$/.test(v)
      ? ok
      : bad('CASS agent ID is exactly 7 digits.', '1234567'),

  /**
   * CASS branch code · exactly 4 digits, displayed AFTER the 7-digit CASS
   * ID (user spec: composite 1145678-4021 · agent ID first, branch code
   * after).
   */
  branchCode: (v: string): FieldCheck =>
    /^[0-9]{4}$/.test(v)
      ? ok
      : bad('Branch code is exactly 4 digits · it goes after the 7-digit CASS ID (1234567-4021).', '4021'),

  /** IATA commission percent 0-100, up to 2 decimals. */
  percent: (v: string): FieldCheck => {
    if (!/^[0-9]{1,3}(\.[0-9]{1,2})?$/.test(v)) return bad('Percent · digits only, up to 2 decimals.', '5')
    if (Number(v) > 100) return bad('Percent cannot exceed 100.', '5')
    return ok
  },

  /** Invoice payment terms in days (0-365). */
  invoiceDays: (v: string): FieldCheck => {
    if (!/^[0-9]{1,3}$/.test(v)) return bad('Payment terms · whole number of days.', '30')
    if (Number(v) > 365) return bad('Payment terms max 365 days.', '30')
    return ok
  },

  /** comma-separated special handling codes */
  shc: (v: string): FieldCheck =>
    /^[A-Z]{1,3}(\s*,\s*[A-Z]{1,3})*$/.test(v)
      ? ok
      : bad('Handling codes are 1-3 uppercase letters each, separated by commas.', 'PER, VAL'),

  /** lower/main deck position: row number + side letter */
  deckPos: (v: string): FieldCheck =>
    /^[0-9]{1,2}[A-Z]$/.test(v)
      ? ok
      : bad('Deck position = row number + side letter (L / R / P / Q).', '1L'),

  unNumber: (v: string): FieldCheck =>
    /^[0-9]{4}$/.test(v) ? ok : bad('UN number is exactly 4 digits (IATA DGR list).', '1950'),

  /** user-account phone: international style, +, digits, spaces, dashes, brackets */
  phone: (v: string): FieldCheck =>
    /^\+?[0-9 ()-]{7,20}$/.test(v)
      ? ok
      : bad('Phone: 7-20 characters, digits with optional +, spaces, dashes.', '+92 300 841 2244'),

  /** HR employee number of the user-account form */
  employeeNo: (v: string): FieldCheck =>
    /^[A-Za-z0-9-]{2,16}$/.test(v)
      ? ok
      : bad('Employee # = letters, digits or dashes · 2-16 characters.', 'SQX-10241'),
} as const

export type FieldRule = keyof typeof FIELD_RULES | ((v: string) => FieldCheck)

/* ------------------------------------------------------------------ */
/* HelpField · labelled input with live face + example suggestion      */
/* ------------------------------------------------------------------ */

export interface HelpFieldProps {
  label: string
  rule: FieldRule
  value: string
  onChange: (v: string) => void
  required?: boolean
  placeholder?: string
  /** font-mono styling (codes, numbers) */
  mono?: boolean
  /** auto-uppercase what the user types (station codes, ULD tags…) */
  upper?: boolean
  maxLength?: number
  inputMode?: 'numeric' | 'decimal' | 'email' | 'text'
  /** static helper shown while the field is idle/valid · muted hint slot under the label */
  hint?: string
  className?: string
}

export function HelpField({
  label,
  rule,
  value,
  onChange,
  required,
  placeholder,
  mono,
  upper,
  maxLength,
  inputMode,
  hint,
  className,
}: HelpFieldProps) {
  const fn = typeof rule === 'string' ? FIELD_RULES[rule] : rule
  const typed = value.trim() !== ''
  const check = typed ? fn(value.trim()) : ok
  // empty field is never "wrong" · the face only reacts to what was typed
  const mood: FaceMood = !typed ? 'idle' : check.ok ? 'happy' : 'angry'

  return (
    <div className={`space-y-1.5 ${className ?? ''}`}>
      <Label>
        {label} {required && <span className="text-red-500">*</span>}
      </Label>
      <div className="relative">
        <Input
          value={value}
          aria-invalid={mood === 'angry'}
          onChange={(e) => onChange(upper ? e.target.value.toUpperCase() : e.target.value)}
          placeholder={placeholder}
          maxLength={maxLength}
          inputMode={inputMode}
          className={`${mono ? 'font-mono' : ''} ${mono && upper ? 'uppercase' : ''} pr-9 ${
            mood === 'angry' ? 'border-red-400 focus-visible:ring-red-300' : ''
          }`}
        />
        <span className="pointer-events-none absolute inset-y-0 right-2.5 flex items-center">
          <CargoFace mood={mood} className="h-4.5 w-4.5" />
        </span>
      </div>
      {mood === 'angry' && check.msg ? (
        <p className="text-[11px] leading-snug text-red-600">
          {check.msg}{' '}
          <span className="font-semibold">
            Do it like this: <span className="font-mono">{check.example}</span>
          </span>
        </p>
      ) : (
        hint && <p className="text-[10px] text-muted-foreground">{hint}</p>
      )}
    </div>
  )
}

/** Helper-text line for fields the face cannot watch (Select, checkbox…). */
export function RuleHint({ children }: { children: React.ReactNode }) {
  return <p className="text-[10px] text-muted-foreground">{children}</p>
}

/** Convenience guard: true when every provided (value, rule) pair passes. */
export const fieldsOk = (pairs: Array<[string, FieldRule]>): boolean =>
  pairs.every(([v, r]) => (typeof r === 'string' ? FIELD_RULES[r] : r)(v.trim()).ok)
