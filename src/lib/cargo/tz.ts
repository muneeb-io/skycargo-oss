/**
 * Timezone helpers · IANA tz math on the browser AND the server (Node).
 * Used by the three time-display modes (BASE / LOCAL / UTC) and by the
 * schedule expander when SSIM local STD/STA times are materialised into
 * UTC Flight rows.
 */

/**
 * Offset of `timeZone` from UTC (minutes, positive east of Greenwich)
 * at the given instant. Runs on Intl.formatToParts, so DST is honoured
 * on both the Node runtime and the browser without any tz database.
 */
export function tzOffsetMinutes(date: Date, timeZone: string): number {
  try {
    const dtf = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    })
    const parts = dtf.formatToParts(date)
    const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? '0')
    const asUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second'))
    return Math.round((asUtc - date.getTime()) / 60_000)
  } catch {
    return 0 // unknown tz -> UTC
  }
}

/**
 * Convert a LOCAL wall-clock time in `timeZone` to the UTC instant.
 * Used by the schedule expander: SSIM STD 0830 LHE (Asia/Karachi) ->
 * the correct UTC Date. `extraMinutes` rolls the clock forward first
 * (block time) before the conversion, so overnight STA (+1 day) lands
 * on the right calendar day.
 */
export function localToUtc(
  year: number,
  month1: number,
  day: number,
  hour: number,
  minute: number,
  timeZone: string,
  extraMinutes = 0,
): Date {
  // first guess: treat the wall clock as UTC
  const guessMs = Date.UTC(year, month1 - 1, day, hour, minute, 0) + extraMinutes * 60_000
  const guess = new Date(guessMs)
  // then correct by the real offset at that instant (two-pass for DST edges)
  const off1 = tzOffsetMinutes(guess, timeZone)
  const corrected = new Date(guessMs - off1 * 60_000)
  const off2 = tzOffsetMinutes(corrected, timeZone)
  return off1 === off2 ? corrected : new Date(guessMs - off2 * 60_000)
}

/** "Asia/Karachi" -> "+05:00" style label at the given instant. */
export function tzOffsetLabel(date: Date, timeZone: string): string {
  const mins = tzOffsetMinutes(date, timeZone)
  const sign = mins < 0 ? '-' : '+'
  const abs = Math.abs(mins)
  const hh = String(Math.floor(abs / 60)).padStart(2, '0')
  const mm = String(abs % 60).padStart(2, '0')
  return `${sign}${hh}:${mm}`
}

/** Hour-of-day (0-23) of a Date inside the given IANA zone — used by the
 *  movement board hour header so tick labels follow the display mode. */
export function hourInZone(date: Date, timeZone: string): number {
  try {
    const h = new Intl.DateTimeFormat('en-GB', { timeZone, hourCycle: 'h23', hour: '2-digit' }).format(date)
    return Number(h)
  } catch {
    return date.getHours()
  }
}

/** Format a Date in a given IANA zone ("HHmm", "HHmm ddMMM", ...). */
export function fmtInZone(
  date: Date,
  timeZone: string,
  opts: { hour?: boolean; day?: boolean; hour12?: boolean } = { hour: true, day: false },
): string {
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone,
      hourCycle: 'h23',
      ...(opts.day ? { weekday: 'short', day: '2-digit', month: 'short' } : {}),
      ...(opts.hour !== false ? { hour: '2-digit', minute: '2-digit' } : { day: '2-digit', month: 'short' }),
    }).formatToParts(date)
    const get = (t: string) => parts.find((p) => p.type === t)?.value ?? ''
    if (opts.hour === false) return `${get('day')} ${get('month')}`
    const hm = `${get('hour')}:${get('minute')}`
    if (!opts.day) return hm
    return `${get('weekday')} ${get('day')} ${get('month')} ${hm}`
  } catch {
    return date.toISOString().slice(0, 16).replace('T', ' ')
  }
}

/**
 * Built-in timezone plate for the demo network — a fallback so the UI
 * renders correct times even before /api/airports answers, and so the
 * seed can expand SSIM local times without a DB round-trip per lane.
 * Keyed by IATA code. The Airports master (Admin → Airports) remains the
 * source of truth; unknown codes fall back to UTC.
 */
export const STATION_TZ: Record<string, string> = {
  LHE: 'Asia/Karachi', KHI: 'Asia/Karachi', ISB: 'Asia/Karachi', PEW: 'Asia/Karachi',
  SKT: 'Asia/Karachi', OPL: 'Asia/Karachi', GIL: 'Asia/Karachi',
  DXB: 'Asia/Dubai', AUH: 'Asia/Dubai', DMM: 'Asia/Riyadh',
  RUH: 'Asia/Riyadh', JED: 'Asia/Riyadh', MED: 'Asia/Riyadh',
  MCT: 'Asia/Muscat', KWI: 'Asia/Kuwait', BAH: 'Asia/Bahrain', DOH: 'Asia/Qatar',
  BKK: 'Asia/Bangkok', KUL: 'Asia/Kuala_Lumpur', SIN: 'Asia/Singapore',
  HKG: 'Asia/Hong_Kong', PVG: 'Asia/Shanghai', PEK: 'Asia/Shanghai',
  DEL: 'Asia/Kolkata', BOM: 'Asia/Kolkata', CMB: 'Asia/Colombo',
  DAC: 'Asia/Dhaka', KTM: 'Asia/Kathmandu',
  LHR: 'Europe/London', FRA: 'Europe/Berlin', CDG: 'Europe/Paris',
  AMS: 'Europe/Amsterdam', MXP: 'Europe/Rome', IST: 'Europe/Istanbul',
  NBO: 'Africa/Nairobi', CAI: 'Africa/Cairo', JNB: 'Africa/Johannesburg',
  YYZ: 'America/Toronto', JFK: 'America/New_York',
}
