// ============================================================
// AHM 780 · AIRCRAFT MOVEMENT MESSAGE (MVT / MVA)
// Parser + builders implemented element-exact against the
// Airport Handling Manual "Table of Format" (Parts 1-5) and the
// 12 worked message examples of the manual.
//
// Conventions enforced by this module:
//  · All dates/times UTC (manual: "All dates/times expressed in UTC").
//  · Flight identifier: airline designator (2-3) + flight number
//    (3-4) + optional operational suffix, "/" + 2-digit scheduled
//    UTC date of departure out of the originating station.
//  · Registration (element 3) and airport of movement (element 4)
//    each preceded by a full stop, elements 2-4 on one line,
//    registration WITHOUT hyphens.
//  · Delay codes in DL/EDL are NUMERIC two-character AHM 744
//    codes only; alphanumeric sub-codes live in the DLA element
//    (four 3-char fields, all three separators present).
//  · Corrections are a complete new message with COR on the first
//    text line and MVT/MVA on the second (Part 5); an unavailable
//    corrected date/time group is transmitted as all-9s ("9999",
//    "999999") which ERASES the previous data.
// ============================================================

import { resolveDelayCode } from './delay-codes'

export type MvtMessageKind =
  | 'DEPARTURE'
  | 'ARRIVAL'
  | 'TAXI_VARIANCE'
  | 'DELAY'
  | 'DELAYED_TAKEOFF'
  | 'RETURN_TO_RAMP'
  | 'RETURN_FROM_AIRBORNE'
  | 'REVISED_ETA'
  | 'UNKNOWN'

export interface MvtFlightRecord {
  airline: string
  flightNo: string
  suffix?: string
  /** 2-digit scheduled UTC date of departure out of the origin ("15") */
  dayOfMonth: string
  /** aircraft registration, no hyphens ("DABYD") */
  registration?: string
  /** IATA airport of movement ("FRA") */
  airport?: string
}

export interface MvtDelayEntry {
  code: string // numeric AHM 744 code
  alpha: string
  minutes?: number
}

export interface ParsedMvt {
  msgType: 'MVT' | 'MVA' | 'UNKNOWN'
  /** COR wrapper present (Part 5 correction of a previously sent message) */
  correction: boolean
  kind: MvtMessageKind
  flight: MvtFlightRecord
  departure?: {
    offBlock?: string // HHMM or DDHHMM as transmitted
    airborne?: string
    estimatedTakeoff?: string // EO (delayed take-off)
    returnToRamp?: string | true // RR(ffff) · true when bare "RR"
    forcedReturn?: { touchdown?: string; onBlock?: string } // FR
  }
  arrival?: {
    touchdown?: string
    onBlock?: string
    estimated?: string // EA in revised-ETA / forced-return context
    destination?: string
  }
  delays: MvtDelayEntry[]
  extraDelays: MvtDelayEntry[] // EDL
  subDelays: string[] // DLA fields (max 4)
  passengers?: string // PX
  reclearance?: { time: string; airport: string } // RC
  estimatedOnBlock?: string // EB
  legDate?: string // FLD ff
  crewReport?: string // CRT
  movementAfterPushback?: string // MAP
  takeoffFuel?: string // TOF
  takeoffWeight?: string // TOW
  zeroFuelWeight?: string // ZFW
  categoryOfOperation?: string // ALC
  estimatedDeparture?: string // ED ffffff (delay message)
  nextInfo?: string // NI ffffff (indefinite delay)
  supplementaryInfo?: string // SI
  /** elements erased through the all-9s convention */
  erasures: string[]
  errors: string[]
  warnings: string[]
}

const ERASE4 = '9999'
const ERASE6 = '999999'

const isErasure = (v: string) => v === ERASE4 || v === ERASE6
const isTime4 = (v: string) => /^\d{4}$/.test(v) && Number(v.slice(0, 2)) <= 48 // tolerate 00-47 (dwell)
const isTime6 = (v: string) => /^\d{6}$/.test(v)

// element identifiers · identifiers are glued to their data groups
// ("AD1230"), so the guard is "not followed by a letter" — NOT \b.
const ELEMENT_IDS = 'AD|AA|EA|EB|EO|EDL|ED|NI|DL|DLA|PX|RC|FLD|CRT|MAP|TOF|TOW|ZFW|ALC|RR|FR|SI'
const ELEMENT_START = new RegExp(`^(?:${ELEMENT_IDS})(?![A-Za-z])`)

// message-kind specificity · the more specialised the movement, the higher
// the rank (a delayed take-off message carries AD too, but it is a DELAYED
// TAKE-OFF, not a plain DEPARTURE).
const KIND_RANK: Record<MvtMessageKind, number> = {
  UNKNOWN: 0,
  REVISED_ETA: 1,
  ARRIVAL: 2,
  TAXI_VARIANCE: 2,
  DELAY: 2,
  DEPARTURE: 2,
  DELAYED_TAKEOFF: 3,
  RETURN_TO_RAMP: 4,
  RETURN_FROM_AIRBORNE: 4,
}

// ------------------------------------------------------------
// PARSER
// ------------------------------------------------------------

/**
 * Parse a complete MVT/MVA message text (COR wrapper supported).
 * Never throws: unknown/invalid elements land in `errors`/`warnings`
 * so operations can still eyeball the original telex.
 */
export function parseMvt(raw: string): ParsedMvt {
  const errors: string[] = []
  const warnings: string[] = []
  const erasures: string[] = []
  const lines = raw
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 0)

  let msgType: 'MVT' | 'MVA' | 'UNKNOWN' = 'UNKNOWN'
  let correction = false
  let idx = 0

  // Part 5: COR on the first text line, MVT/MVA on the second
  if (lines[0] === 'COR') {
    correction = true
    idx = 1
  }
  if (lines[idx] === 'MVT' || lines[idx] === 'MVA') {
    msgType = lines[idx] as 'MVT' | 'MVA'
    idx += 1
  } else if (!correction) {
    // tolerate a missing identifier line when the flight record is unambiguous
    if (!/^[A-Z0-9]{2,3}\s*\d{3,4}[A-Z]?\/\d{2}/i.test(lines[idx] ?? '')) {
      errors.push('Missing standard message identifier (MVT or MVA) on the first text line')
    }
  }

  // ---- Element 2-4 · flight record (one line) ----
  const flightLine = lines[idx] ?? ''
  const fm = /^(?:\d)?\s*([A-Z]{2,3})\s*(\d{3,4})([A-Z]?)\s*\/\s*(\d{2})\s*(?:\.([A-Z0-9-]{2,11}))?(?:\.\s*([A-Z]{3}))?$/i.exec(
    flightLine.replace(/^MVT|MVA|COR\b/gi, '').trim(),
  )
  if (!fm) {
    errors.push(`Flight record does not match element 2-4 format "mm(a)fff(f)(a)/ff.rrrrrr.aaa": "${flightLine}"`)
  }
  const flight: MvtFlightRecord = {
    airline: (fm?.[1] ?? '').toUpperCase(),
    flightNo: fm?.[2] ?? '',
    suffix: fm?.[3]?.toUpperCase() || undefined,
    dayOfMonth: fm?.[4] ?? '',
    registration: fm?.[5]?.replace(/-/g, '').toUpperCase() || undefined,
    airport: fm?.[6]?.toUpperCase() || undefined,
  }
  idx += 1

  const out: ParsedMvt = {
    msgType,
    correction,
    kind: 'UNKNOWN',
    flight,
    delays: [],
    extraDelays: [],
    subDelays: [],
    erasures,
    errors,
    warnings,
  }

  const timeOf = (v: string): string | undefined => {
    if (!v) return undefined
    const t = v.replace(/\s+/g, '')
    if (isErasure(t)) {
      erasures.push(t)
      return t // keep the erasure marker so callers can react
    }
    if (!isTime4(t) && !isTime6(t)) {
      warnings.push(`Time group "${v}" is not a valid 4-digit HHMM or 6-digit DDHHMM group`)
      return undefined
    }
    return t
  }

  let lastWasSi = false
  for (; idx < lines.length; idx++) {
    const line = lines[idx]

    // SI · must begin a new line with the indicator SI followed by a space;
    // plain-language continuation lines follow the SI line (manual example 8).
    if (/^SI(?![A-Za-z])/.test(line)) {
      out.supplementaryInfo = line.slice(2).trim()
      lastWasSi = true
      continue
    }
    if (lastWasSi && !ELEMENT_START.test(line)) {
      out.supplementaryInfo = `${out.supplementaryInfo ?? ''} ${line}`.trim()
      continue
    }
    lastWasSi = false

    // Split an element line into identifier tokens. AD and EA share a line
    // on departure messages (elements 5 + 6); AA and EB share a line on
    // taxi-time variance messages (elements 22 + 23).
    const tokens = line.split(new RegExp(`\\s+(?=(?:${ELEMENT_IDS})(?![A-Za-z]))`))
    for (const tok of tokens) handleElement(tok, line)
  }

  // ---- element dispatch ----
  function handleElement(tok: string, line: string) {
    const m = new RegExp(`^(AD|AA|EA|EB|EO|EDL|ED|NI|DL|DLA|PX|RC|FLD|CRT|MAP|TOF|TOW|ZFW|ALC|RR|FR)(?![A-Za-z])\\s*(.*)$`, 'i').exec(tok)
    if (!m) {
      errors.push(`Unrecognised element line: "${tok.slice(0, 60)}"`)
      return
    }
    const id = m[1].toUpperCase()
    const rest = m[2].trim()

    switch (id) {
      case 'AD': {
        // AD(ff)ffff(/(ff)ffff) — off-block + optional airborne
        const am = /^([0-9]{4,6})(?:\s*\/\s*([0-9]{4,6}))?$/.exec(rest.replace(/\s/g, ''))
        if (!am) {
          errors.push(`AD element "${tok}" does not match AD(ff)ffff(/(ff)ffff)`)
          return
        }
        out.kind = kindOr(out.kind, 'DEPARTURE')
        out.departure = out.departure ?? {}
        out.departure.offBlock = timeOf(am[1])
        if (am[2]) out.departure.airborne = timeOf(am[2])
        break
      }
      case 'EO': {
        // 14 · estimated take-off (delayed take-off message)
        const em = /^([0-9]{4})$/.exec(rest.replace(/\s/g, ''))
        if (!em) {
          errors.push(`EO element "${tok}" does not match EOffff`)
          return
        }
        out.kind = kindOr(out.kind, 'DELAYED_TAKEOFF')
        out.departure = out.departure ?? {}
        out.departure.estimatedTakeoff = timeOf(em[1])
        break
      }
      case 'RR': {
        // 18 · return to ramp RR(ffff) — bare RR is legal
        const rm = /^([0-9]{4})?$/.exec(rest.replace(/\s/g, ''))
        if (!rm) {
          errors.push(`RR element "${tok}" does not match RR(ffff)`)
          return
        }
        out.kind = kindOr(out.kind, 'RETURN_TO_RAMP')
        out.departure = out.departure ?? {}
        out.departure.returnToRamp = rm[1] ? timeOf(rm[1]) : true
        break
      }
      case 'FR': {
        // 20 · forced return FR(ffff)(/ffff)
        const rm = /^([0-9]{4})?(?:\s*\/\s*([0-9]{4}))?$/.exec(rest.replace(/\s/g, ''))
        if (!rm) {
          errors.push(`FR element "${tok}" does not match FR(ffff)(/ffff)`)
          return
        }
        out.kind = kindOr(out.kind, 'RETURN_FROM_AIRBORNE')
        out.departure = out.departure ?? {}
        out.departure.forcedReturn = {
          touchdown: rm[1] ? timeOf(rm[1]) : undefined,
          onBlock: rm[2] ? timeOf(rm[2]) : undefined,
        }
        break
      }
      case 'AA': {
        // 9 · AA((ff)ffff/)(/(ff)ffff) — touchdown and/or on-block;
        // 22/23 · AA + EB on one line = arrival taxi time variance
        const am = /^([0-9]{4,6})?(?:\/([0-9]{4,6}))?$/.exec(rest.replace(/\s/g, ''))
        if (!am || (!am[1] && !am[2])) {
          errors.push(`AA element "${tok}" does not match AA((ff)ffff/)(/(ff)ffff)`)
          return
        }
        out.arrival = out.arrival ?? {}
        out.arrival.touchdown = am[1] ? timeOf(am[1]) : undefined
        out.arrival.onBlock = am[2] ? timeOf(am[2]) : undefined
        out.kind = kindOr(out.kind, /\sEB(?![A-Za-z])[0-9]/.test(line) ? 'TAXI_VARIANCE' : 'ARRIVAL')
        break
      }
      case 'EA': {
        // 6/15/20.4/21 · estimated arrival (touchdown) + optional destination
        const em = /^(?:([0-9]{4,6})\s*)?([A-Z]{3})?$/i.exec(rest.trim())
        if (!em || (!em[1] && !em[2])) {
          errors.push(`EA element "${tok}" does not match EAffff aaa`)
          return
        }
        out.arrival = out.arrival ?? {}
        if (em[1]) {
          out.arrival.estimated = timeOf(em[1])
          out.kind = kindOr(out.kind, out.departure ? 'DEPARTURE' : 'REVISED_ETA')
        }
        if (em[2]) out.arrival.destination = em[2].toUpperCase()
        break
      }
      case 'EB': {
        // 8.2/16.2/19.1/20.5/21.3/23.2 · estimated on-block
        const em = /^([0-9]{4})$/.exec(rest.replace(/\s/g, ''))
        if (!em) {
          errors.push(`EB element "${tok}" does not match EBffff`)
          return
        }
        out.estimatedOnBlock = timeOf(em[1])
        if (out.kind === 'UNKNOWN') out.kind = 'REVISED_ETA'
        break
      }
      case 'DL':
      case 'EDL': {
        // 7/12/16/19 · DLmm(/mm)/ffff(/ffff) · 8.4/12.4 EDL — same grammar
        const parts = rest.replace(/\s/g, '').split('/').filter(Boolean)
        if (parts.length === 0) {
          errors.push(`${id} element "${tok}" carries no delay codes`)
          return
        }
        // grammar: code(2) code(2)? duration(4) duration(4)?
        const codes: string[] = []
        const durs: string[] = []
        for (const p of parts) (/^\d{4}$/.test(p) ? durs : codes).push(p)
        if (codes.length === 0 || codes.length > 2) {
          errors.push(`${id} element "${tok}" must carry one or two delay codes`)
          return
        }
        if (durs.length > codes.length) {
          errors.push(`${id} element "${tok}" carries more duration groups than delay codes`)
          return
        }
        const entries: MvtDelayEntry[] = []
        codes.forEach((cd, i) => {
          const dur = durs[i]
          const r = resolveDelayCode(dur ? `${cd}/${dur}` : cd)
          if ('error' in r) errors.push(`${id} element: ${r.error}`)
          else entries.push({ code: r.code, alpha: r.alpha, minutes: r.minutes })
        })
        if (id === 'DL') out.delays.push(...entries)
        else out.extraDelays.push(...entries)
        if (out.kind === 'UNKNOWN') out.kind = 'DELAY'
        break
      }
      case 'DLA': {
        // 8.7/12.5 · DLA + four 3-char fields, all three separators present
        const dm = /^([A-Z0-9]{0,3})\/([A-Z0-9]{0,3})\/([A-Z0-9]{0,3})\/([A-Z0-9]{0,3})\/?$/i.exec(rest.replace(/\s/g, ''))
        if (!dm) {
          errors.push(`DLA element "${tok}" must be DLA + four 3-character fields separated by three slashes`)
          return
        }
        out.subDelays.push(...[dm[1], dm[2], dm[3], dm[4]].filter(Boolean))
        break
      }
      case 'PX': {
        out.passengers = rest.replace(/\s/g, '')
        break
      }
      case 'RC': {
        // 8.1 · RCffff aaa
        const rm = /^([0-9]{4})\s+([A-Z]{3})$/i.exec(rest.trim())
        if (!rm) {
          errors.push(`RC element "${tok}" does not match RCffff aaa`)
          return
        }
        out.reclearance = { time: rm[1], airport: rm[2].toUpperCase() }
        break
      }
      case 'FLD': {
        // 8.3/9.4/12.3 · FLDff
        const lm = /^([0-9]{2})$/.exec(rest)
        if (!lm) {
          errors.push(`FLD element "${tok}" does not match FLDff`)
          return
        }
        out.legDate = lm[1]
        break
      }
      case 'CRT':
        out.crewReport = rest.replace(/\s/g, '')
        break
      case 'MAP':
        out.movementAfterPushback = rest.replace(/\s/g, '')
        break
      case 'TOF':
      case 'TOW':
      case 'ZFW': {
        const vm = /^([0-9]{4,6})$/.exec(rest.replace(/\s/g, ''))
        if (!vm) {
          errors.push(`${id} element "${tok}" must be 4-6 digits`)
          return
        }
        if (id === 'TOF') out.takeoffFuel = vm[1]
        else if (id === 'TOW') out.takeoffWeight = vm[1]
        else out.zeroFuelWeight = vm[1]
        break
      }
      case 'ALC': {
        const am2 = /^([A-Z0-9]{1,2})(?:\s*\/\s*([A-Z0-9]{1,2}))?$/i.exec(rest)
        if (!am2) {
          errors.push(`ALC element "${tok}" does not match ALCm(m)(/m(m))`)
          return
        }
        out.categoryOfOperation = am2[2] ? `${am2[1].toUpperCase()}/${am2[2].toUpperCase()}` : am2[1].toUpperCase()
        break
      }
      case 'ED': {
        // 10 · EDffffff — UTC date + time of estimated departure
        const em = /^([0-9]{6})$/.exec(rest.replace(/\s/g, ''))
        if (!em) {
          errors.push(`ED element "${tok}" does not match EDffffff`)
          return
        }
        out.estimatedDeparture = timeOf(em[1])
        out.kind = kindOr(out.kind, 'DELAY')
        break
      }
      case 'NI': {
        // 11 · NIffffff — next information (indefinite delay)
        const em = /^([0-9]{6})$/.exec(rest.replace(/\s/g, ''))
        if (!em) {
          errors.push(`NI element "${tok}" does not match NIffffff`)
          return
        }
        out.nextInfo = timeOf(em[1])
        out.kind = kindOr(out.kind, 'DELAY')
        break
      }
    }
  }

  if (out.kind === 'UNKNOWN' && out.supplementaryInfo) out.kind = 'DELAY'
  return out
}

/** keep the more specific message kind (see KIND_RANK) */
function kindOr(current: MvtMessageKind, next: MvtMessageKind): MvtMessageKind {
  return KIND_RANK[next] > KIND_RANK[current] ? next : current
}

// ------------------------------------------------------------
// BUILDERS
// ------------------------------------------------------------

export interface MvtLegBase {
  airline: string // "SQX"
  flightNo: string // "149"
  suffix?: string
  /** scheduled UTC date of departure out of origin (1-31) — element 2.3 */
  dayOfMonthUtc: number
  registration?: string
  /** airport of movement for THIS message (departure or arrival station) */
  airport: string
  si?: string
}

export interface MvtDepartureInput extends MvtLegBase {
  /** destination airport for the EA element (mandatory for sectors > 3h) */
  destination?: string
  estimatedArrival?: Date
  offBlock: Date
  airborne?: Date
  /** numeric AHM 744 delay codes with durations (max 2 · rest go to EDL) */
  delays?: { code: string; minutes: number }[]
  passengers?: string
  reclearance?: { time: string; airport: string }
  estimatedOnBlock?: Date
  legDate?: number
  crewReport?: Date
  movementAfterPushback?: Date
  subDelays?: string[]
  takeoffFuelKg?: number
  takeoffWeightKg?: number
  zeroFuelWeightKg?: number
  categoryOfOperation?: string
}

export interface MvtArrivalInput extends MvtLegBase {
  touchdown?: Date
  onBlock?: Date
  legDate?: number
}

export interface MvtDelayInput extends MvtLegBase {
  /** estimated departure · element 10 EDffffff */
  estimatedDeparture?: Date
  /** indefinite delay · element 11 NIffffff (used instead of ED) */
  nextInfo?: Date
  /** delay reason codes, max two (element 12) */
  delays: string[]
  extraDelays?: string[]
  subDelays?: string[]
  legDate?: number
}

const p2 = (n: number) => String(n).padStart(2, '0')
/** 4-digit UTC HHMM group */
const hhmm = (d: Date) => `${p2(d.getUTCHours())}${p2(d.getUTCMinutes())}`
/** 6-digit UTC DDHHMM group */
const ddhhmm = (d: Date) => `${p2(d.getUTCDate())}${p2(d.getUTCHours())}${p2(d.getUTCMinutes())}`
/** flight record line · elements 2-4 on one line */
const flightLine = (b: MvtLegBase) =>
  `${b.airline.toUpperCase()}${b.flightNo}${b.suffix?.toUpperCase() ?? ''}/${p2(b.dayOfMonthUtc)}.${(b.registration ?? '').replace(/-/g, '').toUpperCase()}.${b.airport.toUpperCase()}`

/** duration 4-digit group from minutes */
const dur4 = (minutes: number) => `${p2(Math.floor(minutes / 60))}${p2(minutes % 60)}`

/** Element 7/16/19 grammar: one or two codes each optionally followed by duration */
function dlElement(delays: { code: string; minutes?: number }[]): string {
  const codes = delays.map((d) => d.code)
  const durs = delays.filter((d) => d.minutes !== undefined).map((d) => dur4(d.minutes as number))
  const hasDur = delays.every((d) => d.minutes !== undefined) && delays.length > 0
  if (!hasDur) return `DL${codes.join('/')}`
  return `DL${[...codes, ...durs].join('/')}`
}

/**
 * Build a Part 3A DEPARTURE message · element order per Table of Format:
 * 5+6 (AD/EA one line), 7 (DL), 8 (PX), 8.1 RC, 8.2 EB, 8.3 FLD, 8.4 EDL,
 * 8.5 CRT, 8.6 MAP, 8.7 DLA, 8.8 TOF, 8.9 TOW, 8.10 ZFW, 8.11 ALC, 24 SI.
 */
export function buildMvtDeparture(input: MvtDepartureInput): string {
  const lines: string[] = ['MVT', flightLine(input)]
  // element 5 + 6 — AD and EA on one line
  let l3 = `AD${hhmm(input.offBlock)}`
  if (input.airborne) l3 += `/${hhmm(input.airborne)}`
  if (input.destination && input.estimatedArrival) l3 += ` EA${hhmm(input.estimatedArrival)} ${input.destination.toUpperCase()}`
  lines.push(l3)
  // element 7 — actual delay information (max 2 codes; further codes → EDL)
  const withDur = (input.delays ?? []).filter((d) => Number.isFinite(d.minutes))
  if (withDur.length > 0) lines.push(dlElement(withDur.slice(0, 2)))
  if (withDur.length > 2) lines.push(`EDL${dlElement(withDur.slice(2)).slice(2)}`)
  if (input.passengers) lines.push(`PX${input.passengers}`)
  if (input.reclearance) lines.push(`RC${input.reclearance.time} ${input.reclearance.airport.toUpperCase()}`)
  if (input.estimatedOnBlock) lines.push(`EB${hhmm(input.estimatedOnBlock)}`)
  if (input.legDate) lines.push(`FLD${p2(input.legDate)}`)
  if (input.crewReport) lines.push(`CRT${ddhhmm(input.crewReport)}`)
  if (input.movementAfterPushback) lines.push(`MAP${ddhhmm(input.movementAfterPushback)}`)
  if (input.subDelays?.length) {
    const f = [...input.subDelays, '', '', ''].slice(0, 4)
    lines.push(`DLA${f.join('/')}`)
  }
  if (input.takeoffFuelKg) lines.push(`TOF${String(Math.round(input.takeoffFuelKg))}`)
  if (input.takeoffWeightKg) lines.push(`TOW${String(Math.round(input.takeoffWeightKg))}`)
  if (input.zeroFuelWeightKg) lines.push(`ZFW${String(Math.round(input.zeroFuelWeightKg))}`)
  if (input.categoryOfOperation) lines.push(`ALC${input.categoryOfOperation}`)
  if (input.si) lines.push(`SI ${input.si.trim()}`)
  return lines.join('\n')
}

/**
 * Build a Part 3B ARRIVAL message · element 9 (+ 9.4 FLD, 24 SI):
 * AA((ff)ffff/)(/(ff)ffff) — touchdown and/or on-block; either or both.
 */
export function buildMvtArrival(input: MvtArrivalInput): string {
  const lines: string[] = ['MVT', flightLine(input)]
  if (!input.touchdown && !input.onBlock) {
    throw new Error('Arrival message requires a touchdown or on-block time (element 9.2/9.3)')
  }
  let l3 = 'AA'
  if (input.touchdown) l3 += hhmm(input.touchdown)
  if (input.onBlock) l3 += `/${hhmm(input.onBlock)}`
  lines.push(l3)
  if (input.legDate) lines.push(`FLD${p2(input.legDate)}`)
  if (input.si) lines.push(`SI ${input.si.trim()}`)
  return lines.join('\n')
}

/**
 * Build a Part 3C DELAY message · elements 10 (ED) / 11 (NI), 12 (DL),
 * 12.4 EDL, 12.5 DLA, 12.3 FLD, 24 SI. NI is used instead of ED for an
 * indefinite delay.
 */
export function buildMvtDelay(input: MvtDelayInput): string {
  const lines: string[] = ['MVT', flightLine(input)]
  if (input.nextInfo) lines.push(`NI${ddhhmm(input.nextInfo)}`)
  else if (input.estimatedDeparture) lines.push(`ED${ddhhmm(input.estimatedDeparture)}`)
  else throw new Error('Delay message requires ED (estimated departure) or NI (next information)')
  const codes = input.delays.map((d) => resolveDelayCode(d))
  const bad = codes.find((c) => 'error' in c)
  if (bad && 'error' in bad) throw new Error(bad.error)
  if (input.delays.length > 0) {
    lines.push(`DL${(codes as { code: string }[]).map((r) => r.code).join('/')}`)
  }
  if (input.extraDelays?.length) lines.push(`EDL${input.extraDelays.join('/')}`)
  if (input.subDelays?.length) {
    const f = [...input.subDelays, '', '', ''].slice(0, 4)
    lines.push(`DLA${f.join('/')}`)
  }
  if (input.legDate) lines.push(`FLD${p2(input.legDate)}`)
  if (input.si) lines.push(`SI ${input.si.trim()}`)
  return lines.join('\n')
}

/** Wrap a rebuilt message as a Part 5 correction (COR + MVT). */
export function wrapCorrection(messageBody: string): string {
  return `COR\n${messageBody}`
}
