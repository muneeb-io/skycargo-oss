import { db } from '@/lib/db'
import { handler, ok, authorizeRead, AppError } from '@/lib/api'

/**
 * FLIGHT MOVEMENT CONTROL board (classic tails x timeline chart).
 *
 * GET /api/flight-movement?back=12&ahead=36  → movement board:
 *   every flight inside the window grouped on an AIRCRAFT TAIL row
 *   (deterministic rotation planning: a tail flies the next leg out of
 *   its arrival station after turnaround), each leg carrying the cargo
 *   totals (booked kg / pieces / ULDs / load %), the documentation
 *   pipeline counts (BKD / FOH / PRE / MAN / DEP / other), the projected
 *   revenue and its open irregularities.
 *
 * GET /api/flight-movement?detail=<flightId> → the selected flight's
 *   detail block: cargo booked, doc pipeline, revenue projection,
 *   CONNECTIONS (transit cargo mapped onto the next flight out of the
 *   landing station) and the irregularity list.
 *
 * Tails: the fleet table (AircraftProfile.registration) is the primary
 * source; profiles without a registration get a deterministic planned
 * tail from the SQX fleet plate (XX-Cxx) — same flights always produce
 * the same tails, so the board never jumps between refreshes.
 */

const TURNAROUND_MIN = 90 // minimum ground time at a station (same-station reuse)
const FERRY_MIN = 240 // repositioning slack when the tail lands elsewhere
const DAY_MS = 86_400_000

function fmtKg(n: number): number {
  return Math.round(n * 10) / 10
}

/** One tail in the rotation pool. */
interface TailSlot {
  tail: string
  type: string
  nextFreeAt: number
  loc: string
}

/** SQX fleet plate: XX-CMA, XX-CMB, ... deterministic per type pool index. */
function plannedTail(_type: string, idx: number): string {
  const a = String.fromCharCode(77 + Math.floor(idx / 26)) // M, N, O...
  const b = String.fromCharCode(65 + (idx % 26)) // A..Z
  return `XX-C${a}${b}`
}

/** Doc pipeline bucket for an AWB's latest FSU status (user vocabulary: FOH, PRE, MAN, DEP). */
function pipelineBucket(status: string): string {
  switch (status) {
    case 'BKD': return 'BKD'
    case 'FOH': return 'FOH'
    case 'RCS': return 'PRE' // premanifest / ramp handled
    case 'MAN': return 'MAN'
    case 'DEP': return 'DEP'
    case 'ARR': case 'RCF': case 'NFD': case 'DLV': return 'POST'
    default: return 'OTHER' // OFLD · CAN · CCA ...
  }
}

const IRREG_AWB_STATUSES = ['OFLD', 'CAN']

interface IrregularityRow {
  reference: string
  type: string
  status: string
  pieces: number
  description: string
  station: string
  createdAt: Date
}

export async function GET(req: Request) {
  return handler(async () => {
    authorizeRead(req, 'flight.read')
    const url = new URL(req.url)
    const detailId = url.searchParams.get('detail')

    // ---------- DETAIL: the clicked flight's cargo / pipeline / connections ----------
    if (detailId) {
      const flight = await db.flight.findUnique({
        where: { id: detailId },
        include: {
          bookings: {
            where: { awbId: { not: null }, status: { in: ['CONFIRMED', 'COMPLETED'] } },
            orderBy: { createdAt: 'asc' },
            include: {
              awb: {
                select: {
                  id: true, number: true, origin: true, destination: true, pieces: true,
                  chargeableWeightKg: true, totalCharge: true, status: true,
                  commodityCode: true, specialHandlingCodes: true,
                },
              },
            },
          },
          uldAssignments: {
            select: {
              uldId: true, awbId: true, weightKg: true, buildUpStatus: true,
              awb: {
                select: {
                  id: true, number: true, origin: true, destination: true, pieces: true,
                  chargeableWeightKg: true, totalCharge: true, status: true,
                  commodityCode: true, specialHandlingCodes: true,
                },
              },
            },
          },
        },
      })
      if (!flight) throw new AppError('Flight not found', 404)

      // cargo on the flight = booking-linked AWBs PLUS AWBs physically built
      // into assigned ULDs (the build-up chain) · deduped by AWB id
      const byId = new Map<string, NonNullable<(typeof flight.uldAssignments)[number]['awb']>>()
      for (const b of flight.bookings) if (b.awb) byId.set(b.awb.id, b.awb)
      for (const u of flight.uldAssignments) if (u.awb) byId.set(u.awb.id, u.awb)
      const awbs = [...byId.values()]
      const awbIds = awbs.map((a) => a.id)
      const bookedKg = awbs.reduce((s, a) => s + a!.chargeableWeightKg, 0)
      const pieces = awbs.reduce((s, a) => s + a!.pieces, 0)
      const revenue = Math.round(awbs.reduce((s, a) => s + a!.totalCharge, 0) * 100) / 100
      const ratedCount = awbs.filter((a) => a!.totalCharge > 0).length

      // doc pipeline: BKD · FOH · PRE · MAN · DEP · POST · OTHER
      const pipeline: Record<string, number> = { BKD: 0, FOH: 0, PRE: 0, MAN: 0, DEP: 0, POST: 0, OTHER: 0 }
      for (const a of awbs) pipeline[pipelineBucket(a!.status)] += 1

      // irregularities: open discrepancies on this flight or its AWBs + offloaded/cancelled cargo + load warnings
      const discrepancies = await db.discrepancy.findMany({
        where: {
          OR: [{ flightNo: flight.flightNo }, ...(awbIds.length ? [{ awbId: { in: awbIds } }] : [])],
          status: { in: ['OPEN', 'INVESTIGATING'] },
        },
        orderBy: { createdAt: 'desc' },
        take: 20,
      })
      const irregularities: IrregularityRow[] = discrepancies.map((d) => ({
        reference: d.reference, type: d.type, status: d.status,
        pieces: d.piecesAffected, description: d.description,
        station: d.station, createdAt: d.createdAt,
      }))
      for (const a of awbs) {
        if (IRREG_AWB_STATUSES.includes(a!.status)) {
          irregularities.unshift({
            reference: a!.number, type: a!.status, status: a!.status,
            pieces: a!.pieces, description: `Cargo ${a!.status} — not travelling on this flight`,
            station: flight.origin, createdAt: flight.std,
          })
        }
      }
      const loadPct = flight.maxPayloadKg ? Math.round((bookedKg / flight.maxPayloadKg) * 1000) / 10 : 0
      if (loadPct > 100) {
        irregularities.push({
          reference: flight.flightNo, type: 'OVERBOOK', status: 'OPEN', pieces: 0,
          description: `Payload ${fmtKg(bookedKg)} kg exceeds max payload ${fmtKg(flight.maxPayloadKg)} kg — offload required`,
          station: flight.origin, createdAt: flight.std,
        })
      }

      // connections: transit cargo (final destination beyond this leg) mapped
      // onto the NEXT flight out of the landing station within 7 days
      const transitAwbs = awbs.filter((a) => a!.destination !== flight.destination)
      const connections: Array<{
        awb: string; viaTo: string; pieces: number; kg: number
        nextFlight: string | null; nextStd: string | null; nextTo: string | null; layoverH: number | null
      }> = []
      if (transitAwbs.length) {
        const candidates = await db.flight.findMany({
          where: {
            origin: flight.destination,
            destination: { in: [...new Set(transitAwbs.map((a) => a!.destination))] },
            std: { gt: flight.sta, lte: new Date(flight.sta.getTime() + 7 * DAY_MS) },
          },
          orderBy: { std: 'asc' },
        })
        const firstByDest = new Map<string, (typeof candidates)[number]>()
        for (const c of candidates) if (!firstByDest.has(c.destination)) firstByDest.set(c.destination, c)
        for (const a of transitAwbs) {
          const next = firstByDest.get(a!.destination)
          connections.push({
            awb: a!.number, viaTo: a!.destination, pieces: a!.pieces, kg: fmtKg(a!.chargeableWeightKg),
            nextFlight: next?.flightNo ?? null, nextStd: next?.std.toISOString() ?? null, nextTo: next?.destination ?? null,
            layoverH: next ? Math.round(((next.std.getTime() - flight.sta.getTime()) / 36e5) * 10) / 10 : null,
          })
        }
      }

      const [notocCount, manifestCount] = await Promise.all([
        db.notoc.count({ where: { flightId: flight.id } }),
        db.manifest.count({ where: { flightId: flight.id } }),
      ])

      return ok({
        flight: {
          id: flight.id, flightNo: flight.flightNo, origin: flight.origin, destination: flight.destination,
          std: flight.std, sta: flight.sta, status: flight.status, aircraftTypeCode: flight.aircraftTypeCode,
          serviceType: flight.serviceType,
          maxPayloadKg: flight.maxPayloadKg, maxVolumeM3: flight.maxVolumeM3,
        },
        cargo: { bookedKg: fmtKg(bookedKg), pieces, ulds: flight.uldAssignments.length, awbCount: awbs.length, loadPct, maxPayloadKg: flight.maxPayloadKg },
        pipeline,
        revenue: { total: revenue, ratedCount, awbCount: awbs.length, currency: 'USD' },
        notocCount,
        manifestCount,
        connections,
        irregularities,
        awbs: awbs.map((a) => ({
          number: a!.number, origin: a!.origin, destination: a!.destination, pieces: a!.pieces,
          kg: fmtKg(a!.chargeableWeightKg), status: a!.status, commodity: a!.commodityCode,
          shc: a!.specialHandlingCodes, charge: a!.totalCharge, transit: a!.destination !== flight.destination,
        })),
      })
    }

    // ---------- BOARD: the tails x timeline window ----------
    const now = new Date()
    // default 12 h back / 36 h ahead · clamp 1..168 h (a missing param must
    // fall back to the default, not to 1: Number(null) === 0)
    const clampH = (v: number, d: number) => (Number.isFinite(v) && v > 0 ? Math.min(168, Math.max(1, Math.round(v))) : d)
    const backH = clampH(Number(url.searchParams.get('back')), 12)
    const aheadH = clampH(Number(url.searchParams.get('ahead')), 36)
    const from = new Date(now.getTime() - backH * 36e5)
    const to = new Date(now.getTime() + aheadH * 36e5)

    const [flights, openDisc] = await Promise.all([
      db.flight.findMany({
        where: { std: { gte: from, lte: to } },
        orderBy: { std: 'asc' },
        include: {
          bookings: {
            where: { awbId: { not: null }, status: { in: ['CONFIRMED', 'COMPLETED'] } },
            include: { awb: { select: { id: true, status: true, pieces: true, chargeableWeightKg: true, totalCharge: true } } },
          },
          uldAssignments: {
            select: { uldId: true, awbId: true, awb: { select: { id: true, status: true, pieces: true, chargeableWeightKg: true, totalCharge: true } } },
          },
        },
      }),
      db.discrepancy.findMany({
        where: { status: { in: ['OPEN', 'INVESTIGATING'] } },
        select: { flightNo: true },
      }),
    ])

    const discByFlight = new Map<string, number>()
    for (const d of openDisc) {
      if (d.flightNo) discByFlight.set(d.flightNo, (discByFlight.get(d.flightNo) ?? 0) + 1)
    }

    // deterministic tail rotation (same flights → same tails, board never jumps)
    const poolByType = new Map<string, TailSlot[]>()
    const tailOf = new Map<string, string>()
    for (const f of flights) {
      const stdMs = f.std.getTime()
      const staMs = f.sta.getTime()
      let pool = poolByType.get(f.aircraftTypeCode)
      if (!pool) { pool = []; poolByType.set(f.aircraftTypeCode, pool) }
      const turnaroundMs = TURNAROUND_MIN * 60_000
      const pick =
        pool.find((t) => t.loc === f.origin && t.nextFreeAt <= stdMs - turnaroundMs) ??
        pool.find((t) => t.nextFreeAt <= stdMs - FERRY_MIN * 60_000)
      let slot = pick
      if (!slot) {
        slot = { tail: plannedTail(f.aircraftTypeCode, pool.length), type: f.aircraftTypeCode, nextFreeAt: 0, loc: '' }
        pool.push(slot)
      }
      slot.nextFreeAt = staMs
      slot.loc = f.destination
      tailOf.set(f.id, slot.tail)
    }

    // group legs onto tail rows
    const rowsMap = new Map<string, { tail: string; type: string; legs: Array<Record<string, unknown>> }>()
    for (const f of flights) {
      const tail = tailOf.get(f.id)!
      let row = rowsMap.get(tail)
      if (!row) { row = { tail, type: f.aircraftTypeCode, legs: [] }; rowsMap.set(tail, row) }
      // cargo on the leg = booking AWBs + AWBs built into assigned ULDs (deduped)
      const byId = new Map<string, NonNullable<(typeof f.uldAssignments)[number]['awb']>>()
      for (const b of f.bookings) if (b.awb) byId.set(b.awb.id, b.awb)
      for (const u of f.uldAssignments) if (u.awb) byId.set(u.awb.id, u.awb)
      const awbs = [...byId.values()]
      const bookedKg = awbs.reduce((s, a) => s + a.chargeableWeightKg, 0)
      const pipeline: Record<string, number> = { BKD: 0, FOH: 0, PRE: 0, MAN: 0, DEP: 0, POST: 0, OTHER: 0 }
      for (const a of awbs) pipeline[pipelineBucket(a.status)] += 1
      const irr = (discByFlight.get(f.flightNo) ?? 0) + awbs.filter((a) => IRREG_AWB_STATUSES.includes(a.status)).length +
        (f.maxPayloadKg && bookedKg > f.maxPayloadKg ? 1 : 0)
      row.legs.push({
        id: f.id, flightNo: f.flightNo, origin: f.origin, destination: f.destination,
        std: f.std, sta: f.sta, status: f.status,
        bookedKg: fmtKg(bookedKg), pieces: awbs.reduce((s, a) => s + a.pieces, 0),
        ulds: f.uldAssignments.length, awbCount: awbs.length,
        revenue: Math.round(awbs.reduce((s, a) => s + a.totalCharge, 0) * 100) / 100,
        loadPct: f.maxPayloadKg ? Math.round((bookedKg / f.maxPayloadKg) * 1000) / 10 : 0,
        irr, pipeline,
      })
    }

    const rows = [...rowsMap.values()]
      .map((r) => ({ ...r, legs: [...r.legs].sort((a, b) => new Date(a.std as string).getTime() - new Date(b.std as string).getTime()) }))
      .sort((a, b) => a.tail.localeCompare(b.tail))

    const allAwbs = flights.flatMap((f) => {
      const seen = new Map<string, NonNullable<(typeof f.uldAssignments)[number]['awb']>>()
      for (const b of f.bookings) if (b.awb) seen.set(b.awb.id, b.awb)
      for (const u of f.uldAssignments) if (u.awb) seen.set(u.awb.id, u.awb)
      return [...seen.values()]
    })
    return ok({
      now, from, to,
      rows,
      summary: {
        flights: flights.length,
        tails: rows.length,
        bookedKg: fmtKg(allAwbs.reduce((s, a) => s + a.chargeableWeightKg, 0)),
        revenue: Math.round(allAwbs.reduce((s, a) => s + a.totalCharge, 0) * 100) / 100,
        irregularLegs: rows.reduce((s, r) => s + r.legs.filter((l) => (l.irr as number) > 0).length, 0),
      },
    })
  })
}
