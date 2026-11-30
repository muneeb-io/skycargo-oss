/**
 * UPU (Universal Postal Union) postal mail rules — reference data +
 * validation for the postal-mail module.
 *
 * Airlines and GHAs carry mail for postal administrations under the UPU
 * Convention and the Air Mail Manual. The rules encoded here are the
 * standard published limits; postal administrations may file stricter
 * country variations — the UI flags them as such.
 */

export type UpuMailClass = 'LETTER' | 'EMS' | 'PARCEL' | 'IAPS'

export interface UpuClassRule {
  code: UpuMailClass
  label: string
  /** Standard maximum weight per item (grams) under the UPU Convention. */
  maxWeightG: number
  /** Standard max dimensions text (per-item). */
  dimsNote: string
  /** Customs declaration form required by value. */
  customsNote: string
  /** Handling notes for the cargo operator. */
  handling: string
}

export const UPU_CLASS_RULES: UpuClassRule[] = [
  {
    code: 'LETTER',
    label: 'Letter Post (letters, small packets, printed matter)',
    maxWeightG: 2000,
    dimsNote: 'Roll: length 2×diameter + length ≤ 104 cm, max dimension 90 cm. Rectangular: longest side ≤ 60 cm; L+2(W+H) ≤ 90 cm',
    customsNote: 'CN 22 label on items up to 300 SDR in value · CN 23 detailed declaration above 300 SDR',
    handling: 'Carried under UPU category A (priority air) or B (surface/economy) as tendered · keep segregated from freight, first-on-first-off per category',
  },
  {
    code: 'EMS',
    label: 'EMS (Express Mail Service)',
    maxWeightG: 30000,
    dimsNote: 'Length ≤ 1.50 m · length + 2×(width + height) ≤ 3.00 m (standard EMS dimensions document)',
    customsNote: 'CN 23 with EMS waybill (EV label) · electronic EDI (ITMATT) exchange with the OE',
    handling: 'Tendered as priority category A · track by S10 event codes end-to-end (EMT/EMD operational messages)',
  },
  {
    code: 'PARCEL',
    label: 'Parcel Post',
    maxWeightG: 30000,
    dimsNote: 'Length ≤ 1.50 m · length + 2×(width + height) ≤ 3.00 m (standard limits; heavier limits need bilateral agreement)',
    customsNote: 'CN 23 customs declaration mandatory · CN 22 not valid for parcels',
    handling: 'Sealed bags/bulk on pallets · CN 38 air mail bill per dispatch · damage/returns via CP 72/CN 24 documentation',
  },
  {
    code: 'IAPS',
    label: 'IAPS (International Air Parcel Service / bulk)',
    maxWeightG: 30000,
    dimsNote: 'Per pallet/bulk load plan of the carrying aircraft',
    customsNote: 'CN 23 per item · manifest-level customs (electronic CAPTI/ITMATTI feeds where agreed)',
    handling: 'Bulk tenders between designated offices of exchange only · weights verified at OE handover (INSITU)',
  },
]

export const upuClassRule = (code: string) => UPU_CLASS_RULES.find((r) => r.code === code)

export interface UpuStatusFlow {
  code: string
  label: string
  note: string
}

/** Dispatch lifecycle on the carrying operator side. */
export const UPU_DISPATCH_FLOW: UpuStatusFlow[] = [
  { code: 'PREPARED', label: 'Prepared', note: 'Bags built, CN 38 raised by the origin office of exchange (OE)' },
  { code: 'TENDERED', label: 'Tendered', note: 'Handed to the carrier at the OE — INSITU weights verified, receipt signed' },
  { code: 'LOADED', label: 'Loaded', note: 'Loaded on the flight; mail noted on the NOTOC-free general section of the load plan' },
  { code: 'IN_TRANSIT', label: 'In transit', note: 'DEP/RCF events relayed to the postal network (IATA C-IMP or UPU messaging)' },
  { code: 'ARRIVED', label: 'Arrived', note: 'Received at the destination OE — exchange receipt (CN 46) issued' },
  { code: 'DELIVERED', label: 'Delivered', note: 'Handed over to the destination postal administration' },
  { code: 'RETURNED', label: 'Returned', note: 'Undeliverable mail returned to origin under CN 15/CN 16' },
]

export const UPU_ITEM_FLOW = ['POSTED', 'DISPATCHED', 'ARRIVED', 'DELIVERED', 'RETURNED', 'DAMAGED', 'LOST'] as const

/** Widely-published prohibited/restricted highlights (full list per UPU/operation manual). */
export const UPU_PROHIBITED_HIGHLIGHTS: string[] = [
  'Explosives, flammables, radioactive material — prohibited in MAIL (IATA DGR §10.8.1: mail never carries dangerous goods)',
  'Narcotics and psychotropic substances except officially permitted medical shipments',
  'Live animals (except approved bees/leeches/silkworms/parasites per individual postal rules)',
  'Obscene or immoral articles; publications against the destination state',
  'Counterfeit / pirated goods; fraudulent articles',
  'Perishable biological material unless the destination administration permits',
  'Lithium batteries standalone — prohibited in air mail (equipment-contained limits per country)',
]

export interface UpuValidation {
  ok: boolean
  errors: string[]
  warnings: string[]
}

/**
 * Validate a mail item against the class rules. The prohibited-articles
 * check is keyword-based on the contents description — an advisory gate,
 * the OE's own screening remains authoritative.
 */
export function validateUpuItem(input: {
  mailClass: string
  weightG: number
  dimsCm?: string | null
  contentsDescription?: string
  declaredValueSdr?: number
  cn22Url?: boolean
  cn23Form?: boolean
}): UpuValidation {
  const errors: string[] = []
  const warnings: string[] = []
  const rule = upuClassRule(input.mailClass)
  if (!rule) {
    errors.push(`Unknown mail class ${input.mailClass}`)
    return { ok: false, errors, warnings }
  }
  if (input.weightG > rule.maxWeightG) {
    errors.push(`${rule.label} weight ${input.weightG} g exceeds the UPU standard limit ${rule.maxWeightG} g — split the item or use a different class`)
  }
  if (input.weightG <= 0) warnings.push('INSITU weight missing — verify at the office of exchange before dispatch')
  if ((input.declaredValueSdr ?? 0) > 300) {
    if (!input.cn23Form) errors.push('Declared value above 300 SDR — CN 23 detailed customs declaration is mandatory (CN 22 alone is not valid)')
  } else if (!input.cn22Url && !input.cn23Form) {
    warnings.push('No customs declaration recorded (CN 22 / CN 23) — required for international mail items')
  }
  const desc = (input.contentsDescription ?? '').toLowerCase()
  const flagged = UPU_PROHIBITED_HIGHLIGHTS_KEYWORDS.filter((k) => desc.includes(k))
  if (flagged.length > 0) {
    warnings.push(`Prohibited-articles keyword match in contents: ${flagged.join(', ')} — verify against the prohibited list before dispatch`)
  }
  if (input.dimsCm) {
    const dims = input.dimsCm.split(/[xX*]/).map((n) => Number.parseFloat(n.trim()))
    if (dims.length === 3 && dims.every((d) => Number.isFinite(d) && d > 0)) {
      const [l, w, h] = dims
      const girth = l + 2 * (w + h)
      if (input.mailClass === 'LETTER' && l > 60) warnings.push('Letter-post longest side above 60 cm — check the letter-post format rules')
      if ((input.mailClass === 'PARCEL' || input.mailClass === 'EMS') && girth > 300) warnings.push(`Length + 2×(W+H) = ${girth} cm exceeds the 300 cm standard limit`)
    } else {
      warnings.push('Dimensions not parseable (expected "L×W×H" in cm)')
    }
  }
  return { ok: errors.length === 0, errors, warnings }
}

const UPU_PROHIBITED_HIGHLIGHTS_KEYWORDS = [
  'explosive', 'firework', 'flammable', 'gas cylinder', 'radioactive',
  'narcotic', 'cannabis', 'cocaine', 'heroin',
  'live animal', 'python', 'snake',
  'lithium battery', 'powerbank', 'power bank',
  'counterfeit', 'replica watch',
]

/**
 * S10 format check: 2 service indicators + 8 digits + 1 check digit + 2-letter
 * country code (UPU S10 standard, e.g. RR123456789PK).
 */
export function isValidS10(id: string): boolean {
  const m = /^[A-Z]{2}\d{8}[0-9X][A-Z]{2}$/.exec(id.trim().toUpperCase())
  if (!m) return false
  const digits = id.slice(2, 10)
  const cd = id[10]
  // S10 check digit: weighted sum 8,6,4,2,3,5,9,7 mod 11; 11→5, 10→0? (X used for 0)
  const weights = [8, 6, 4, 2, 3, 5, 9, 7]
  let sum = 0
  for (let i = 0; i < 8; i++) sum += Number(digits[i]) * weights[i]
  const rem = sum % 11
  const expected = rem === 0 ? 5 : rem === 1 ? 0 : 11 - rem
  return cd === String(expected % 10) || (expected === 0 && cd === '0')
}

/** IMPC exchange-office code sanity: 6 characters, 2-letter country + 3-letter office + function char. */
export function looksLikeImpc(code: string): boolean {
  return /^[A-Z]{2}[A-Z]{3}[A-Z0-9]$/.test(code.trim().toUpperCase())
}

/** Generate the next dispatch number: RE + originOE + destOE + seq (RE LHEKHI 0001). */
export function upuDispatchNo(originOe: string, destOe: string, seq: number): string {
  return `RE${originOe.toUpperCase().padEnd(6, 'X').slice(0, 6)}${destOe.toUpperCase().padEnd(6, 'X').slice(0, 6)}${String(seq).padStart(4, '0')}`
}
