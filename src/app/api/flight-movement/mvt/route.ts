import { z } from 'zod'
import { db } from '@/lib/db'
import { handler, ok, authorizeRead, authorize, AppError } from '@/lib/api'
import {
  parseMvt,
  buildMvtDeparture,
  buildMvtArrival,
  buildMvtDelay,
  type ParsedMvt,
  type MvtDelayEntry,
} from '@/lib/iata/mvt'

export const runtime = 'nodejs'

/**
 * AHM 780 · AIRCRAFT MOVEMENT MESSAGE integration for Flight Movement.
 *
 * GET /api/flight-movement/mvt?flightId=...[&registration=AP-BID]
 *   → flight movement data + outbound MVT texts (departure / arrival /
 *     delay) built element-exact from the stored actuals.
 *
 * POST /api/flight-movement/mvt  { text, flightId?, dryRun? }
 *   → ingest an inbound airline/ACARS movement message (MVT, MVA or a COR
 *     correction). Locates the flight by the flight record (airline+number
 *     + scheduled UTC day of departure, elements 2-4), applies off-block /
 *     airborne / touchdown / on-block times, flips the flight status and
 *     registers numeric AHM 744 delay codes (DL / EDL elements).
 */

const ingestSchema = z.object({
  text: z.string().min(10, 'Movement message text is required'),
  flightId: z.string().optional(),
  dryRun: z.boolean().optional(),
})

interface AppliedChange {
  field: string
  from: string | null
  to: string
}

// ---- helpers -------------------------------------------------

const normalizeFlightNo = (s: string) => s.replace(/[\s-]/g, '').toUpperCase()
/** Attach an HHMM group to the flight's UTC std date, picking the UTC day
 *  (std date -1 / std / +1) that lands closest — arrival on-block frequently
 *  falls after UTC midnight. 6-digit DDHHMM groups carry their own date. */
function resolveTime(hhmm: string, stdUtc: Date): Date | null {
  if (hhmm === '9999' || hhmm === '999999') return null // erasure marker
  let day = stdUtc.getUTCDate()
  let month = stdUtc.getUTCMonth()
  let year = stdUtc.getUTCFullYear()
  if (hhmm.length === 6) {
    day = Number(hhmm.slice(0, 2))
    hhmm = hhmm.slice(2)
  }
  const make = (d: number) => new Date(Date.UTC(year, month, d, Number(hhmm.slice(0, 2)), Number(hhmm.slice(2))))
  const candidates = [make(day), make(day + 1), make(day - 1)]
  let best = candidates[0]
  let bestGap = Math.abs(candidates[0].getTime() - stdUtc.getTime())
  for (const c of candidates.slice(1)) {
    const gap = Math.abs(c.getTime() - stdUtc.getTime())
    if (gap < bestGap) {
      best = c
      bestGap = gap
    }
  }
  return best
}

function delayJson(json: string | null | undefined): MvtDelayEntry[] {
  if (!json) return []
  try {
    const v = JSON.parse(json)
    return Array.isArray(v) ? (v as MvtDelayEntry[]) : []
  } catch {
    return []
  }
}

// ---- GET · build outbound messages ---------------------------

export async function GET(req: Request) {
  return handler(async () => {
    authorizeRead(req, 'flight.read')
    const url = new URL(req.url)
    const flightId = url.searchParams.get('flightId')
    const registration = url.searchParams.get('registration')?.replace(/-/g, '') || undefined
    if (!flightId) throw new AppError('flightId query parameter is required', 422)

    const f = await db.flight.findUnique({ where: { id: flightId } })
    if (!f) throw new AppError('Flight not found', 404)

    const delays = delayJson(f.movementDelays)
    const base = {
      airline: f.flightNo.replace(/[^A-Z]/gi, '').slice(0, 3) || 'XX',
      flightNo: f.flightNo.replace(/[^0-9]/g, '') || '0',
      dayOfMonthUtc: f.std.getUTCDate(),
      registration,
      airport: f.origin,
      si: undefined as string | undefined,
    }

    let departure: string | undefined
    if (f.actualOffBlock) {
      departure = buildMvtDeparture({
        ...base,
        airport: f.origin,
        destination: f.destination,
        estimatedArrival: f.sta,
        offBlock: f.actualOffBlock,
        airborne: f.actualAirborne ?? undefined,
        delays: delays.filter((d) => d.minutes !== undefined).map((d) => ({ code: d.code, minutes: d.minutes as number })),
        estimatedOnBlock: f.actualOnBlock ?? undefined,
      })
    }
    let arrival: string | undefined
    if (f.actualTouchdown || f.actualOnBlock) {
      arrival = buildMvtArrival({
        ...base,
        airport: f.destination,
        touchdown: f.actualTouchdown ?? undefined,
        onBlock: f.actualOnBlock ?? undefined,
      })
    }
    let delayMsg: string | undefined
    if (delays.length > 0 && !f.actualOffBlock) {
      // pre-departure delay advisory · ED/NI group approximated on the STD day
      delayMsg = buildMvtDelay({
        ...base,
        estimatedDeparture: f.actualOffBlock ?? f.std,
        delays: delays.map((d) => d.code),
      })
    }

    return ok({
      flight: {
        id: f.id,
        flightNo: f.flightNo,
        origin: f.origin,
        destination: f.destination,
        std: f.std,
        sta: f.sta,
        status: f.status,
        aircraftTypeCode: f.aircraftTypeCode,
        actualOffBlock: f.actualOffBlock,
        actualAirborne: f.actualAirborne,
        actualTouchdown: f.actualTouchdown,
        actualOnBlock: f.actualOnBlock,
        movementDelays: delays,
        movementSource: f.movementSource,
      },
      messages: { departure, arrival, delay: delayMsg },
    })
  })
}

// ---- POST · ingest an inbound message ------------------------

export async function POST(req: Request) {
  return handler(async () => {
    authorize(req, 'flight.edit')
    const body = ingestSchema.parse(await req.json())
    const parsed: ParsedMvt = parseMvt(body.text)
    if (parsed.errors.length > 0 && !parsed.flight.airline) {
      throw new AppError(parsed.errors[0], 422)
    }

    // ---- locate the flight (elements 2-4) ----
    const composed = normalizeFlightNo(`${parsed.flight.airline}${parsed.flight.flightNo}${parsed.flight.suffix ?? ''}`)
    const all = await db.flight.findMany({ where: { flightNo: { contains: composed.slice(0, 2) } }, take: 500 })
    const matching = all.filter((f) => normalizeFlightNo(f.flightNo) === composed)
    let target = body.flightId ? matching.find((f) => f.id === body.flightId) : undefined
    if (!target) {
      const day = Number(parsed.flight.dayOfMonth)
      const byDay = matching.filter((f) => f.std.getUTCDate() === day)
      if (byDay.length === 1) target = byDay[0]
      else if (byDay.length > 1) {
        throw new AppError(
          `Flight ${composed}/${parsed.flight.dayOfMonth} matches ${byDay.length} legs on that UTC day — pass flightId to disambiguate`,
          409,
        )
      } else if (matching.length === 1) {
        target = matching[0]
      } else if (body.flightId) {
        const f = await db.flight.findUnique({ where: { id: body.flightId } })
        if (f) target = f
      }
    }
    if (!target) {
      throw new AppError(
        `No flight leg found for ${composed}/${parsed.flight.dayOfMonth} — import the SSIM schedule or pass an explicit flightId`,
        404,
      )
    }
    if (body.flightId && target.id !== body.flightId) {
      throw new AppError('flightId belongs to a different flight than the message flight record', 409)
    }

    // ---- build the update payload from the parsed elements ----
    const data: Record<string, unknown> = { movementSource: parsed.msgType }
    const applied: AppliedChange[] = []
    const push = (field: string, from: unknown, to: unknown) => applied.push({ field, from: from === null || from === undefined ? null : String(from), to: String(to) })

    const dep = parsed.departure
    const arr = parsed.arrival
    const kind = parsed.kind

    if (dep?.offBlock !== undefined) {
      if (dep.offBlock === '9999' || dep.offBlock === '999999') {
        push('actualOffBlock', target.actualOffBlock, null)
        data.actualOffBlock = null
      } else {
        const t = resolveTime(dep.offBlock, target.std)
        if (t) {
          push('actualOffBlock', target.actualOffBlock, t.toISOString())
          data.actualOffBlock = t
          if (target.status !== 'ARRIVED' && target.status !== 'CLOSED') {
            push('status', target.status, 'DEPARTED')
            data.status = 'DEPARTED'
          }
        }
      }
    }
    if (dep?.airborne !== undefined) {
      const t = resolveTime(dep.airborne, target.std)
      if (t) {
        push('actualAirborne', target.actualAirborne, t.toISOString())
        data.actualAirborne = t
      }
    }
    if (arr?.touchdown !== undefined) {
      if (arr.touchdown === '9999' || arr.touchdown === '999999') {
        push('actualTouchdown', target.actualTouchdown, null)
        data.actualTouchdown = null
      } else {
        const t = resolveTime(arr.touchdown, target.sta)
        if (t) {
          push('actualTouchdown', target.actualTouchdown, t.toISOString())
          data.actualTouchdown = t
          if (target.status !== 'CLOSED') {
            push('status', target.status, 'ARRIVED')
            data.status = 'ARRIVED'
          }
        }
      }
    }
    if (arr?.onBlock !== undefined) {
      const t = resolveTime(arr.onBlock, target.sta)
      if (t) {
        push('actualOnBlock', target.actualOnBlock, t.toISOString())
        data.actualOnBlock = t
        if (target.status !== 'CLOSED' && target.status !== 'ARRIVED' && data.status === undefined) {
          push('status', target.status, 'ARRIVED')
          data.status = 'ARRIVED'
        }
      }
    }

    // delays · DL + EDL numeric codes (movementDelays JSON column)
    const mergedDelays: MvtDelayEntry[] = [...parsed.delays, ...parsed.extraDelays]
    if (parsed.correction && mergedDelays.length === 0) {
      // a correction that drops the DL line erases previously reported delays
      if (target.movementDelays) {
        push('movementDelays', target.movementDelays, null)
        data.movementDelays = null
      }
    } else if (mergedDelays.length > 0) {
      const json = JSON.stringify(mergedDelays)
      push('movementDelays', target.movementDelays, json)
      data.movementDelays = json
    }

    if (body.dryRun) {
      return ok({
        dryRun: true,
        flight: { id: target.id, flightNo: target.flightNo, std: target.std, status: target.status },
        parsed,
        wouldApply: applied,
      })
    }

    const updated = await db.flight.update({ where: { id: target.id }, data })
    return ok({
      applied,
      parsed,
      flight: {
        id: updated.id,
        flightNo: updated.flightNo,
        status: updated.status,
        std: updated.std,
        actualOffBlock: updated.actualOffBlock,
        actualAirborne: updated.actualAirborne,
        actualTouchdown: updated.actualTouchdown,
        actualOnBlock: updated.actualOnBlock,
        movementDelays: delayJson(updated.movementDelays),
        movementSource: updated.movementSource,
      },
      acknowledged: `MVT accepted for ${updated.flightNo} · kind ${kind}${parsed.correction ? ' · CORRECTION' : ''}`,
    })
  })
}

