import { db } from '@/lib/db'
import { authorize, AppError } from '@/lib/api'
import { handler } from '@/lib/api'
import { CARRIER } from '@/lib/cargo/constants'

export const runtime = 'nodejs'

/**
 * GET /api/flights/export-ssim?mode=schedules|flights
 *
 * Exports the schedule data back out as an SSIM file in the airline's
 * "LOCAL FOR CARGO" 200-char fixed-width layout (the same flavour the
 * import accepts · round-trip safe):
 *
 *   mode=schedules  one type-3 record per Schedule row (full validity
 *                   period + days of operation) · the planning view
 *   mode=flights    one type-3 record per materialized Flight instance
 *                   (period = its own operating date) · the rotation view
 *
 * RBAC: schedule.export (AIRLINE_STAFF via schedule.*, ADMIN via *).
 */
const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC']

const ddmmmyy = (d: Date) =>
  `${String(d.getUTCDate()).padStart(2, '0')}${MONTHS[d.getUTCMonth()]}${String(d.getUTCFullYear() % 100).padStart(2, '0')}`

const padLine = (line: string) => line.padEnd(194, ' ').slice(0, 194)

/** Build the 7-char days-of-operation field from "135" style input. */
const daysField = (daysOfWeek: string) => {
  const chars = new Array<string>(7).fill(' ')
  for (const ch of daysOfWeek) {
    const n = Number(ch)
    if (n >= 1 && n <= 7) chars[n - 1] = ch
  }
  return chars.join('')
}

interface Type3Input {
  airline: string
  flight: string // numeric/alpha tail, right-justified into 4
  rotation: string
  legNo: string
  serviceFlag: string
  from: Date
  to: Date
  daysOfWeek: string
  dep: string
  std: string
  arr: string
  sta: string
  depOffset: string
  arrOffset: string
  aircraft: string
}

function type3(o: Type3Input): string {
  const line =
    '3' +
    ' ' +
    o.airline.padEnd(3, ' ').slice(0, 3) +
    o.flight.padStart(4, ' ').slice(0, 4) +
    (o.rotation || '01').padStart(2, '0').slice(0, 2) +
    (o.legNo || '01').padStart(2, '0').slice(0, 2) +
    (o.serviceFlag || 'J').slice(0, 1) +
    ddmmmyy(o.from) +
    ddmmmyy(o.to) +
    daysField(o.daysOfWeek) +
    ' ' +
    o.dep.padEnd(3, ' ').slice(0, 3) +
    o.std.padStart(4, '0').slice(0, 4) +
    '    ' + // duplicate-time field (as filed by the airline, unused)
    (o.depOffset || '+0000').slice(0, 5) +
    '  ' +
    o.arr.padEnd(3, ' ').slice(0, 3) +
    o.sta.padStart(4, '0').slice(0, 4) +
    '    ' +
    (o.arrOffset || '+0000').slice(0, 5) +
    '  ' +
    o.aircraft.padEnd(3, ' ').slice(0, 3)
  return padLine(line)
}

/** Season code (W/S + yy) from a date · IATA season convention. */
function seasonCode(d: Date): string {
  const m = d.getUTCMonth() + 1
  const winter = m >= 10 || m <= 3
  return `${winter ? 'W' : 'S'}${String(d.getUTCFullYear() % 100).padStart(2, '0')}`
}

export async function GET(req: Request) {
  return handler(async () => {
    authorize(req, 'schedule.export')
    const url = new URL(req.url)
    const mode = url.searchParams.get('mode') === 'flights' ? 'flights' : 'schedules'

    // split "SQX149" into ["SQX", "149"] (airline prefix letters + tail)
    const splitFlight = (flightNo: string): [string, string] => {
      const m = flightNo.match(/^([A-Z]{1,3})\s*(.+)$/)
      return m ? [m[1], m[2]] : [CARRIER.code, flightNo]
    }

    const rows: Type3Input[] = []
    let earliest: Date | null = null
    let latest: Date | null = null

    if (mode === 'schedules') {
      const schedules = await db.schedule.findMany({ where: { status: 'ACTIVE' }, orderBy: [{ flightNo: 'asc' }, { validFrom: 'asc' }] })
      for (const s of schedules) {
        const [airline, tail] = splitFlight(s.flightNo)
        rows.push({
          airline,
          flight: tail,
          rotation: s.rotation ?? '01',
          legNo: s.legNo ?? '01',
          serviceFlag: 'J',
          from: s.validFrom,
          to: s.validTo,
          daysOfWeek: s.daysOfWeek,
          dep: s.origin,
          std: s.stdTime,
          arr: s.destination,
          sta: s.staTime,
          depOffset: s.depUtcOffset ?? '+0000',
          arrOffset: s.arrUtcOffset ?? '+0000',
          aircraft: s.aircraftTypeCode,
        })
        if (!earliest || s.validFrom < earliest) earliest = s.validFrom
        if (!latest || s.validTo > latest) latest = s.validTo
      }
    } else {
      const flights = await db.flight.findMany({ orderBy: [{ std: 'asc' }, { flightNo: 'asc' }] })
      for (const f of flights) {
        const [airline, tail] = splitFlight(f.flightNo)
        const dayDate = new Date(f.std)
        dayDate.setUTCHours(0, 0, 0, 0)
        const dow = dayDate.getUTCDay() === 0 ? 7 : dayDate.getUTCDay()
        rows.push({
          airline,
          flight: tail,
          rotation: '01',
          legNo: '01',
          serviceFlag: 'J',
          from: dayDate,
          to: dayDate,
          daysOfWeek: String(dow),
          dep: f.origin,
          std: `${String(f.std.getUTCHours()).padStart(2, '0')}${String(f.std.getUTCMinutes()).padStart(2, '0')}`,
          arr: f.destination,
          sta: `${String(f.sta.getUTCHours()).padStart(2, '0')}${String(f.sta.getUTCMinutes()).padStart(2, '0')}`,
          depOffset: '+0000',
          arrOffset: '+0000',
          aircraft: f.aircraftTypeCode,
        })
        if (!earliest || dayDate < earliest) earliest = dayDate
        if (!latest || dayDate > latest) latest = dayDate
      }
    }

    if (rows.length === 0) {
      throw new AppError('Nothing to export · import an SSIM file first', 422)
    }

    // ---- assemble the file ------------------------------------------------
    const lines: string[] = []
    let seq = 1
    const push = (body: string) => {
      lines.push(`${padLine(body)}${String(seq).padStart(6, '0')}`)
      seq += 1
    }

    push('1AIRLINE STANDARD SCHEDULE DATA SET')
    const now = new Date()
    const season = earliest ? seasonCode(earliest) : seasonCode(now)
    const periodFrom = ddmmmyy(earliest ?? now)
    const periodTo = ddmmmyy(latest ?? now)
    push(`2L${CARRIER.code.slice(0, 3).padEnd(3, ' ')}     ${season.padEnd(3, ' ').slice(0, 3)} ${periodFrom}${periodTo}${ddmmmyy(now)}SSIM `)
    for (const r of rows) push(type3(r))
    const lastDataSeq = seq - 1
    // trailer: type-5 with record count + 'E' + next sequence (airline convention)
    lines.push(`${padLine(`5 ${CARRIER.code.slice(0, 2)}`)}${String(lastDataSeq).padStart(6, '0')}E${String(seq).padStart(6, '0')}`)

    const filename = `SSIM_${CARRIER.code}_${season}_Eff${periodFrom}_${periodTo}_${mode.toUpperCase()}.txt`
    return new Response(lines.join('\r\n') + '\r\n', {
      status: 200,
      headers: {
        'Content-Type': 'text/plain; charset=utf-8',
        'Content-Disposition': `attachment; filename="${filename}"`,
        'Cache-Control': 'no-store',
      },
    })
  })
}
