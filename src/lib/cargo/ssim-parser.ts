// ============================================================
// SSIM parser · ingests IATA SSM / ASM messages (Type 2 envelope)
// and produces Schedule records + concrete Flight instances.
//
// Two formats are auto-detected:
//
// 1. Simplified SSM/ASM (documented in README):
//
//   SSM
//   1SSIM
//   2SSM F 01DEC2631DEC26 1234567 SQX101 LHEJED B738 Y 0830 1130
//   /PERISHABLES PRIORITY
//
//   ASM (advisory):
//   2ASM CNL 01DEC2631DEC26 1234567 SQX101 LHEJED
//
// 2. Airline-local "LOCAL FOR CARGO" SSIM (reverse-engineered from a real
//    airline W26 file · 200-char fixed-width CRLF lines, seq no. in the
//    last 6 columns). Every type-3 record is ONE LEG OF ONE AIRCRAFT
//    ROTATION (rot01..rot49) carrying its own validity period:
//
//   3 SQX 1490101J06NOV2606NOV26    5   MUX21152115+0500  DMM23152315+0300  320
//     | |   | |||  |      |         |   |   |    |         |   |    |
//     | |   | |||  |      |         |   |   |    |         |   |    +-- aircraft [72:75]
//     | |   | |||  |      |         |   |   |    |         |   +-- arr UTC offset [65:70]
//     | |   | |||  |      |         |   |   |    |         +-- STA [57:61]
//     | |   | |||  |      |         |   |   |    +-- arr station [54:57]
//     | |   | |||  |      |         |   |   +-- dep UTC offset [47:52]
//     | |   | |||  |      |         |   +-- STD [39:43]
//     | |   | |||  |      |         +-- dep station [36:39]
//     | |   | |||  |      +-- days of operation [28:35] (digit = day 1..7)
//     | |   | |||  +-- periodTo [21:28]
//     | |   | ||+-- periodFrom [14:21]
//     | |   | |+-- service flag [13] (J/Y/C/G)
//     | |   | +-- leg no [11:13]
//     | |   +-- rotation [9:11]
//     | +-- flight no [5:9] (right-justified)
//     +-- airline [2:5]
//
//    Legs with dep==arr station are "aircraft availability blocks"
//    (e.g. KHI->KHI grounded windows) · counted but NOT materialized
//    as bookable flights (see docs/ssim-samples/README.md).
//
// Days of operation: digits 1-7 (1 = Monday ... 7 = Sunday).
// ============================================================

export type SsimFormat = 'SSM' | 'LOCAL_CARGO'

export interface ParsedSchedule {
  flightNo: string
  origin: string
  destination: string
  daysOfWeek: string // e.g. "12345"
  aircraftTypeCode: string
  stdTime: string // HHMM
  staTime: string // HHMM
  validFrom: Date
  validTo: Date
  serviceType: string // F (freighter) | P (passenger) | local-cargo flag J/Y/C/G
  remarks: string
  /** LOCAL_CARGO extras */
  rotation?: string
  legNo?: string
  depUtcOffset?: string
  arrUtcOffset?: string
  serviceFlag?: string
}

export interface ParsedAdvisory {
  action: 'NEW' | 'CNL' | 'RPL' | 'TIM'
  flightNo: string
  origin: string
  destination: string
  validFrom: Date
  validTo: Date
}

export interface SsimSeason {
  code: string | null // e.g. "W26"
  from: Date | null
  to: Date | null
  fileDate: Date | null
}

export interface SsimParseResult {
  format: SsimFormat
  schedules: ParsedSchedule[]
  advisories: ParsedAdvisory[]
  errors: string[]
  raw: string
  /** LOCAL_CARGO: header-2 season block */
  season?: SsimSeason
  /** LOCAL_CARGO: same-station availability windows skipped (not bookable) */
  availabilityBlocks: number
  /** exact duplicate records collapsed during parse */
  duplicates: number
  stats?: { legs: number; uniqueFlights: number; stations: number; aircraftTypes: string[] }
}

const MONTHS: Record<string, number> = {
  JAN: 0, FEB: 1, MAR: 2, APR: 3, MAY: 4, JUN: 5,
  JUL: 6, AUG: 7, SEP: 8, OCT: 9, NOV: 10, DEC: 11,
}

/** Parse DDMMMYY (e.g. 01DEC26) into a Date at 00:00 UTC. */
export function parseSsimDate(token: string): Date | null {
  const m = token.match(/^(\d{2})([A-Z]{3})(\d{2})$/i)
  if (!m) return null
  const day = Number(m[1])
  const mon = MONTHS[m[2].toUpperCase()]
  if (mon === undefined) return null
  const year = 2000 + Number(m[3])
  if (day < 1 || day > 31) return null
  const d = new Date(Date.UTC(year, mon, day))
  if (Number.isNaN(d.getTime())) return null
  return d
}

/** Parse HHMM local time into "0830"-style string. */
function parseTime(token: string): string | null {
  if (!/^\d{4}$/.test(token)) return null
  const h = Number(token.slice(0, 2))
  const min = Number(token.slice(2))
  if (h > 23 || min > 59) return null
  return token
}

/** Auto-detect the SSIM flavour. LOCAL_CARGO lines are 200 chars fixed-width.
 * NOTE: only '\r' is stripped · trailing space padding is significant
 * for the fixed-width measurement (some files carry no trailing seq no.). */
export function detectSsimFormat(raw: string): SsimFormat {
  const lines = raw.split(/\r?\n/).map((l) => l.replace(/\r$/, ''))
  const wide = lines.filter((l) => l.length >= 150 && /^[0-9]/.test(l)).length
  return wide > 0 ? 'LOCAL_CARGO' : 'SSM'
}

export function parseSsim(raw: string): SsimParseResult {
  const format = detectSsimFormat(raw)
  if (format === 'LOCAL_CARGO') return parseLocalCargoSsim(raw)
  return parseSsmMessage(raw)
}

function parseSsmMessage(raw: string): SsimParseResult {
  const result: SsimParseResult = { format: 'SSM', schedules: [], advisories: [], errors: [], raw, availabilityBlocks: 0, duplicates: 0 }
  const lines = raw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0)

  let currentSchedule: ParsedSchedule | null = null
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]

    // envelope lines
    if (/^SSM$/i.test(line) || /^ASM$/i.test(line) || /^1SSIM/i.test(line)) continue
    // continuation line · attaches to the PREVIOUS SSM schedule
    if (line.startsWith('/')) {
      if (currentSchedule) {
        const extra = line.replace(/^\/+/, '').trim()
        currentSchedule.remarks = currentSchedule.remarks
          ? `${currentSchedule.remarks} ${extra}`.trim()
          : extra
      }
      continue
    }

    const tokens = line.split(/\s+/)

    // 2SSM F 01DEC2631DEC26 1234567 SQX101 LHEJED B738 Y 0830 1130
    if (/^2SSM$/i.test(tokens[0] ?? '')) {
      const sched = parseSsmTokens(tokens, '', result.errors, i + 1)
      if (sched) {
        result.schedules.push(sched)
        currentSchedule = sched
      }
      continue
    }

    // 2ASM CNL 01DEC2631DEC26 1234567 SQX101 LHEJED
    if (/^2ASM$/i.test(tokens[0] ?? '')) {
      currentSchedule = null
      const adv = parseAsmTokens(tokens, result.errors, i + 1)
      if (adv) result.advisories.push(adv)
      continue
    }

    // Unknown / header line
    if (!/^(2SSM|2ASM)/i.test(tokens[0] ?? '')) {
      result.errors.push(`Line ${i + 1}: unrecognized "${line.slice(0, 40)}" (expected 2SSM or 2ASM)`)
    }
  }

  if (result.schedules.length === 0 && result.advisories.length === 0 && result.errors.length === 0) {
    result.errors.push('No SSM/ASM lines found in message')
  }
  return result
}

function parseSsmTokens(tokens: string[], remarks: string, errors: string[], lineNo: number): ParsedSchedule | null {
  // tokens[1]=F/P, tokens[2]=from+to dates joined, tokens[3]=days, tokens[4]=flightNo,
  // tokens[5]=route, tokens[6]=aircraft type, tokens[7]=J/L/Y, tokens[8]=STD, tokens[9]=STA
  const serviceType = (tokens[1] ?? 'F').toUpperCase()
  const dateRange = tokens[2] ?? ''
  const days = tokens[3] ?? ''
  const flightNo = tokens[4] ?? ''
  const route = tokens[5] ?? ''
  const aircraftTypeCode = tokens[6] ?? ''
  const std = parseTime(tokens[8] ?? '')
  const sta = parseTime(tokens[9] ?? '')

  if (!/^\d{2}[A-Z]{3}\d{2}\d{2}[A-Z]{3}\d{2}$/i.test(dateRange)) {
    errors.push(`Line ${lineNo}: invalid date range "${dateRange}" (expected DDMMMYYDDMMMYY)`)
    return null
  }
  const validFrom = parseSsimDate(dateRange.slice(0, 7))
  const validTo = parseSsimDate(dateRange.slice(7))
  if (!validFrom || !validTo) {
    errors.push(`Line ${lineNo}: unparseable dates "${dateRange}"`)
    return null
  }
  if (validTo < validFrom) {
    errors.push(`Line ${lineNo}: validTo before validFrom`)
    return null
  }
  if (!/^[1-7]{1,7}$/.test(days)) {
    errors.push(`Line ${lineNo}: invalid days of operation "${days}"`)
    return null
  }
  const flightNoMatch = flightNo.match(/^([A-Z]{2,3}\d{3,4})$/i)
  if (!flightNoMatch) {
    errors.push(`Line ${lineNo}: invalid flight number "${flightNo}" (e.g. SQX101)`)
    return null
  }
  const routeMatch = route.match(/^([A-Z]{3})([A-Z]{3})$/i)
  if (!routeMatch) {
    errors.push(`Line ${lineNo}: invalid route "${route}" (e.g. LHEJED)`)
    return null
  }
  if (!std || !sta) {
    errors.push(`Line ${lineNo}: invalid STD/STA times`)
    return null
  }

  return {
    flightNo: flightNo.toUpperCase(),
    origin: routeMatch[1].toUpperCase(),
    destination: routeMatch[2].toUpperCase(),
    daysOfWeek: days,
    aircraftTypeCode: aircraftTypeCode.toUpperCase(),
    stdTime: std,
    staTime: sta,
    validFrom,
    validTo,
    serviceType,
    remarks,
  }
}

function parseAsmTokens(tokens: string[], errors: string[], lineNo: number): ParsedAdvisory | null {
  const action = (tokens[1] ?? '').toUpperCase()
  if (!['NEW', 'CNL', 'RPL', 'TIM'].includes(action)) {
    errors.push(`Line ${lineNo}: unsupported ASM action "${action}"`)
    return null
  }
  const dateRange = tokens[2] ?? ''
  const flightNo = tokens[4] ?? ''
  const route = tokens[5] ?? ''
  if (!/^\d{2}[A-Z]{3}\d{2}\d{2}[A-Z]{3}\d{2}$/i.test(dateRange)) {
    errors.push(`Line ${lineNo}: invalid ASM date range "${dateRange}"`)
    return null
  }
  const validFrom = parseSsimDate(dateRange.slice(0, 7))
  const validTo = parseSsimDate(dateRange.slice(7))
  if (!validFrom || !validTo) {
    errors.push(`Line ${lineNo}: unparseable ASM dates`)
    return null
  }
  const routeMatch = route.match(/^([A-Z]{3})([A-Z]{3})$/i)
  if (!routeMatch) {
    errors.push(`Line ${lineNo}: invalid ASM route "${route}"`)
    return null
  }
  return {
    action: action as ParsedAdvisory['action'],
    flightNo: flightNo.toUpperCase(),
    origin: routeMatch[1],
    destination: routeMatch[2],
    validFrom,
    validTo,
  }
}

/**
 * Expand a schedule into concrete Flight instances between two dates,
 * honouring days-of-week (1=Mon..7=Sun).
 */
export function expandScheduleToFlights(
  sched: ParsedSchedule,
  fromDate: Date,
  toDate: Date,
  aircraftDefaults: { maxPayloadKg: number; maxVolumeM3: number; uldPositions: number },
): Array<{
  flightNo: string
  origin: string
  destination: string
  std: Date
  sta: Date
  aircraftTypeCode: string
  serviceType: string | null // SSIM Appendix C code, persisted for FMC display
  maxPayloadKg: number
  maxVolumeM3: number
  uldPositions: number
}> {
  const flights: ReturnType<typeof expandScheduleToFlights> = []
  const cursor = new Date(fromDate)
  cursor.setUTCHours(0, 0, 0, 0)

  const stdH = Number(sched.stdTime.slice(0, 2))
  const stdM = Number(sched.stdTime.slice(2))
  const staH = Number(sched.staTime.slice(0, 2))
  const staM = Number(sched.staTime.slice(2))

  while (cursor <= toDate) {
    const dow = cursor.getUTCDay() === 0 ? 7 : cursor.getUTCDay() // JS Sunday=0 -> 7
    if (sched.daysOfWeek.includes(String(dow)) && cursor >= sched.validFrom && cursor <= sched.validTo) {
      const std = new Date(cursor)
      std.setUTCHours(stdH, stdM, 0, 0)
      const sta = new Date(cursor)
      sta.setUTCHours(staH, staM, 0, 0)
      if (sta <= std) sta.setUTCDate(sta.getUTCDate() + 1) // overnight flight (+1)
      flights.push({
        flightNo: sched.flightNo,
        origin: sched.origin,
        destination: sched.destination,
        std,
        sta,
        aircraftTypeCode: sched.aircraftTypeCode,
        serviceType: sched.serviceType ?? null,
        ...aircraftDefaults,
      })
    }
    cursor.setUTCDate(cursor.getUTCDate() + 1)
  }
  return flights
}

// ============================================================
// Airline-local "LOCAL FOR CARGO" SSIM parser (200-char fixed-width variant;
// stored format token: LOCAL_CARGO)
// Field positions reverse-engineered from a real airline W26 file
// and documented in docs/ssim-samples/README.md.
// ============================================================

const LOCAL_MONTHS = MONTHS // same DDMMMYY tokens

/** DDMMMYY -> Date (UTC midnight). */
function localCargoDate(token: string): Date | null {
  const m = token.match(/^(\d{2})([A-Z]{3})(\d{2})$/i)
  if (!m) return null
  const mon = LOCAL_MONTHS[m[2].toUpperCase()]
  if (mon === undefined) return null
  const day = Number(m[1])
  if (day < 1 || day > 31) return null
  const d = new Date(Date.UTC(2000 + Number(m[3]), mon, day))
  return Number.isNaN(d.getTime()) ? null : d
}

/** LOCAL_CARGO times use the 00-23 clock in the W26 file; accept 00-47 per SSIM. */
function localCargoTime(token: string): string | null {
  if (!/^\d{4}$/.test(token)) return null
  const h = Number(token.slice(0, 2))
  const min = Number(token.slice(2))
  if (h > 47 || min > 59) return null
  return token
}

const isZeroFillLine = (l: string) => l.includes('0') && /^0*$/.test(l.replace(/ /g, ''))

export function parseLocalCargoSsim(raw: string): SsimParseResult {
  const result: SsimParseResult = { format: 'LOCAL_CARGO', schedules: [], advisories: [], errors: [], raw, availabilityBlocks: 0, duplicates: 0 }
  const lines = raw.split(/\r?\n/).map((l) => l.replace(/\r$/, ''))
  while (lines.length > 0 && lines[lines.length - 1].trim() === '') lines.pop()

  // ---- header records -------------------------------------------------
  const seen = new Set<string>()
  const uniqueFlights = new Set<string>()
  const stations = new Set<string>()
  const aircraft = new Set<string>()
  let season: SsimSeason = { code: null, from: null, to: null, fileDate: null }

  for (let li = 0; li < lines.length; li += 1) {
    const line = lines[li]
    if (line.length === 0 || isZeroFillLine(line)) continue
    const t = line[0]
    if (t === '1') continue // file header "1AIRLINE STANDARD SCHEDULE DATA SET"
    if (t === '2') {
      // 2LSQX     W26 06NOV2627MAR2702NOV26SSIM
      const h2 = line
      season = {
        code: h2.slice(10, 13).trim() || null,
        from: localCargoDate(h2.slice(14, 21)),
        to: localCargoDate(h2.slice(21, 28)),
        fileDate: localCargoDate(h2.slice(28, 35)),
      }
      continue
    }
    if (t === '5') continue // trailer (count + 'E' + next seq)
    if (t !== '3') continue

    if (line.length < 100) {
      result.errors.push(`Line ${li + 1}: type-3 record too short (${line.length} chars)`)
      continue
    }
    const g = (a: number, b: number) => line.slice(a, b)
    const airline = g(2, 5).trim()
    const flight = g(5, 9).trim()
    const rotation = g(9, 11)
    const legNo = g(11, 13)
    const svc = g(13, 14)
    const periodFrom = localCargoDate(g(14, 21))
    const periodTo = localCargoDate(g(21, 28))
    const daysRaw = g(28, 35)
    const dep = g(36, 39)
    const std = localCargoTime(g(39, 43))
    const offD = g(47, 52)
    const arr = g(54, 57)
    const sta = localCargoTime(g(57, 61))
    const offA = g(65, 70)
    const ac = g(72, 75)
    const lineNo = li + 1

    // same-station records are aircraft availability / grounding windows -
    // their "flight number" field may carry the aircraft type instead
    // (e.g. "A320", "BGY" with KHI->KHI), so this check runs BEFORE the
    // field validation below and swallows such records silently.
    if (dep === arr && /^[A-Z]{3}$/.test(dep) && /^[A-Z]{3}$/.test(arr)) {
      result.availabilityBlocks += 1
      continue
    }

    // structural validation (fatal fields)
    if (!/^[0-9A-Z]{2,3}$/.test(airline)) result.errors.push(`Line ${lineNo}: bad airline code "${g(2, 5)}"`)
    if (!/^[0-9][0-9A-Z]{0,3}$/.test(flight)) result.errors.push(`Line ${lineNo}: bad flight number "${g(5, 9)}"`)
    if (!periodFrom || !periodTo) result.errors.push(`Line ${lineNo}: bad period "${g(14, 21)}-${g(21, 28)}"`)
    else if (periodTo < periodFrom) result.errors.push(`Line ${lineNo}: periodTo before periodFrom`)
    if (!/^[1-7 ]{7}$/.test(daysRaw) || !/[1-7]/.test(daysRaw)) result.errors.push(`Line ${lineNo}: bad days field "${daysRaw}"`)
    if (!/^[A-Z]{3}$/.test(dep)) result.errors.push(`Line ${lineNo}: bad departure station "${dep}"`)
    if (!/^[A-Z]{3}$/.test(arr)) result.errors.push(`Line ${lineNo}: bad arrival station "${arr}"`)
    if (!std) result.errors.push(`Line ${lineNo}: bad STD "${g(39, 43)}"`)
    if (!sta) result.errors.push(`Line ${lineNo}: bad STA "${g(57, 61)}"`)
    if (!/^[A-Z0-9]{2,3}$/.test(ac)) result.errors.push(`Line ${lineNo}: bad aircraft type "${ac}"`)
    if (result.errors.length > 400) break // runaway garbage guard
    if (result.errors.some((e) => e.startsWith(`Line ${lineNo}:`))) continue // skip structurally-bad leg

    const days = [...daysRaw].map((ch, i) => (ch === ' ' ? null : i + 1)).filter((d): d is number => d !== null)
    const sched: ParsedSchedule = {
      flightNo: `${airline}${flight}`,
      origin: dep,
      destination: arr,
      daysOfWeek: days.join(''),
      aircraftTypeCode: ac,
      stdTime: std ?? g(39, 43),
      staTime: sta ?? g(57, 61),
      validFrom: periodFrom ?? season.from ?? new Date(),
      validTo: periodTo ?? season.to ?? new Date(),
      serviceType: svc || 'J',
      remarks: `LOCAL_CARGO rot${rotation} leg${legNo}${offD || offA ? ` UTC ${offD}/${offA}` : ''}`,
      rotation,
      legNo,
      depUtcOffset: /^\d{4}$/.test(offD.slice(1)) ? offD : undefined,
      arrUtcOffset: /^\d{4}$/.test(offA.slice(1)) ? offA : undefined,
      serviceFlag: svc,
    }

    const key = `${sched.flightNo}|${rotation}|${legNo}|${sched.validFrom.toISOString()}|${dep}${sched.stdTime}`
    if (seen.has(key)) {
      result.duplicates += 1
      continue
    }
    seen.add(key)
    result.schedules.push(sched)
    uniqueFlights.add(sched.flightNo)
    stations.add(dep)
    stations.add(arr)
    aircraft.add(ac)
  }

  // fall back to leg-derived season if header was missing
  if (!season.from && result.schedules.length > 0) {
    season.from = result.schedules.reduce((min, s) => (s.validFrom < min ? s.validFrom : min), result.schedules[0].validFrom)
    season.to = result.schedules.reduce((max, s) => (s.validTo > max ? s.validTo : max), result.schedules[0].validTo)
  }
  result.season = season
  result.stats = {
    legs: result.schedules.length + result.availabilityBlocks + result.duplicates,
    uniqueFlights: uniqueFlights.size,
    stations: stations.size,
    aircraftTypes: [...aircraft].sort(),
  }
  if (result.schedules.length === 0 && result.errors.length === 0) {
    result.errors.push('No type-3 leg records found in LOCAL_CARGO file')
  }
  return result
}
