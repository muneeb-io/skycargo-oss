import { z } from 'zod'
import { db } from '@/lib/db'
import { handler, ok, authorize, fail } from '@/lib/api'
import { parseSsim, expandScheduleToFlights } from '@/lib/cargo/ssim-parser'
import { ftpFetch, FtpError, FTP_MAX_BYTES } from '@/lib/cargo/ftp-client'

export const runtime = 'nodejs' // FTP ingest needs node:net sockets

/** Aircraft-type fleet fallbacks · used when the aircraft type is not in the
 * AircraftType master table (common W26 file types: 320/32A/772/773/777/77A/789/AT5).
 * Payload/volume are conservative cargo-deck estimates. */
const AIRCRAFT_FALLBACKS: Record<string, { maxPayloadKg: number; maxVolumeM3: number; uldPositions: number }> = {
  '320': { maxPayloadKg: 4500, maxVolumeM3: 34, uldPositions: 4 },
  '32A': { maxPayloadKg: 4500, maxVolumeM3: 34, uldPositions: 4 },
  'AT5': { maxPayloadKg: 1000, maxVolumeM3: 12, uldPositions: 2 },
  '772': { maxPayloadKg: 22000, maxVolumeM3: 130, uldPositions: 27 },
  '773': { maxPayloadKg: 23000, maxVolumeM3: 140, uldPositions: 30 },
  '777': { maxPayloadKg: 22000, maxVolumeM3: 130, uldPositions: 27 },
  '77A': { maxPayloadKg: 22000, maxVolumeM3: 130, uldPositions: 27 },
  '789': { maxPayloadKg: 19000, maxVolumeM3: 120, uldPositions: 24 },
}
const GENERIC_FALLBACK = { maxPayloadKg: 20000, maxVolumeM3: 120, uldPositions: 14 }
const MAX_UPLOAD_BYTES = FTP_MAX_BYTES // same 20 MB cap for direct file uploads

const importSchema = z.object({
  content: z.string().min(10).optional(),
  /** ftp://[user[:pass]@]host[:port]/path · server-side fetch */
  url: z.string().optional(),
  /** optional explicit materialization window · DEFAULT IS THE FULL
   * VALIDITY SPAN OF THE FILE (season). There is deliberately NO 14-day
   * cap: SSIM files cover a whole season and every operating day is
   * materialized. */
  fromDate: z.string().datetime().optional(),
  toDate: z.string().datetime().optional(),
})

interface IngestInput {
  content: string
  channel: 'FILE_UPLOAD' | 'FTP' | 'API'
  filename?: string
}

/**
 * POST /api/flights/import-ssim
 * Ingests an SSIM file in any supported flavour -
 *  - multipart/form-data with a `file` field (UI upload / drag & drop)
 *  - JSON { url: "ftp://..." }  (server-side FTP fetch, passive mode)
 *  - JSON { content: "..." }    (pasted SSM/ASM message)
 * Creates/updates Schedule records (upsert key flightNo+periodFrom+
 * rotation+legNo), applies ASM cancel advisories and materializes
 * concrete Flights over the FULL validity span of the file unless an
 * explicit window is passed.
 * SECURITY (QA-R2): schedule writing is airline-staff/admin duty only.
 */
export async function POST(req: Request) {
  return handler(async () => {
    authorize(req, 'schedule.import')

    // ---- accept multipart file upload OR JSON (url / pasted content) ----
    let input: IngestInput
    let explicitWindow: { from?: string; to?: string } = {}
    const contentType = req.headers.get('content-type') ?? ''
    if (contentType.includes('multipart/form-data')) {
      const form = await req.formData()
      const file = form.get('file')
      if (!file || typeof file === 'string') return fail('No file uploaded · attach the SSIM file in the "file" field', 422)
      if (file.size > MAX_UPLOAD_BYTES) return fail(`File too large (${Math.round(file.size / 1024)} KB) · max 20 MB`, 413)
      const content = await file.text()
      if (content.trim().length < 10) return fail('Uploaded file is empty or not an SSIM file', 422)
      const f = form.get('fromDate')
      const t = form.get('toDate')
      if (typeof f === 'string' && typeof t === 'string' && f && t) explicitWindow = { from: f, to: t }
      input = { content, channel: 'FILE_UPLOAD', filename: file.name }
    } else {
      const body = importSchema.parse(await req.json())
      if (body.url) {
        try {
          const fetched = await ftpFetch(body.url)
          if (fetched.content.trim().length < 10) return fail(`FTP file "${fetched.filename}" is empty or not an SSIM file`, 422)
          input = { content: fetched.content, channel: 'FTP', filename: fetched.filename }
        } catch (e) {
          if (e instanceof FtpError) return fail(e.message, e.status)
          throw e
        }
      } else if (body.content) {
        input = { content: body.content, channel: 'API' }
      } else {
        return fail('Provide either a multipart "file", an ftp:// "url" or pasted "content"', 422)
      }
      if (body.fromDate && body.toDate) explicitWindow = { from: body.fromDate, to: body.toDate }
    }

    // ---- parse (format auto-detected: airline-local 200-char | simplified SSM) ----
    const parsed = parseSsim(input.content)
    if (parsed.schedules.length === 0 && parsed.advisories.length === 0) {
      return fail(`SSIM parse failed: ${parsed.errors[0] ?? 'no SSM/ASM records found'}`, 422)
    }

    // SECURITY FIX (AUDIT-R2-EXH-1): materialization window capped — an
    // unbounded file span let one request materialize a multi-year schedule
    // season (hundreds of thousands of Flight rows -> SQLite DoS).
    // Raise SSIM_MAX_SPAN_DAYS in the environment if you really need more.
    const maxSpanDays = Math.max(1, Number(process.env.SSIM_MAX_SPAN_DAYS ?? 400))
    // ---- materialization window: FULL file span by default (capped below) ----
    const fullSpan = () => ({
      from: parsed.schedules.reduce((min, s) => (s.validFrom < min ? s.validFrom : min), parsed.schedules[0]?.validFrom ?? new Date()),
      to: parsed.schedules.reduce((max, s) => (s.validTo > max ? s.validTo : max), parsed.schedules[0]?.validTo ?? new Date()),
    })
    let from: Date
    let to: Date
    let windowSource: 'file' | 'explicit'
    if (explicitWindow.from && explicitWindow.to) {
      from = new Date(explicitWindow.from)
      to = new Date(explicitWindow.to)
      if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || to < from) {
        return fail('Invalid materialization window (fromDate must be before toDate)', 422)
      }
      windowSource = 'explicit'
    } else {
      ;({ from, to } = fullSpan())
      windowSource = 'file'
    }
    // clamp the resolved window to the configured maximum span
    if (to.getTime() - from.getTime() > maxSpanDays * 86400000) {
      to = new Date(from.getTime() + maxSpanDays * 86400000)
    }

    // log the inbound file/message
    await db.messageLog.create({
      data: {
        direction: 'IN',
        messageType: parsed.format === 'LOCAL_CARGO' ? 'SSIM' : parsed.advisories.length > 0 ? 'ASM' : 'SSM',
        standard: parsed.format,
        channel: input.channel,
        status: 'PROCESSED',
        content: `FILE: ${input.filename ?? '(pasted)'}\n${input.content.slice(0, 4000)}`,
        error: parsed.errors.length ? parsed.errors.slice(0, 10).join(' | ').slice(0, 500) : null,
      },
    })

    // ---- schedule upsert (batched) --------------------------------------
    type UpsertKey = string
    const keyOf = (fn: string, vf: Date, rot: string | null, leg: string | null): UpsertKey =>
      `${fn}|${vf.toISOString()}|${rot ?? ''}|${leg ?? ''}`
    const flightNos = [...new Set(parsed.schedules.map((s) => s.flightNo))]
    const existingSchedules = await db.schedule.findMany({
      where: { flightNo: { in: flightNos }, validFrom: { gte: new Date(from.getTime() - 36 * 3600_000), lte: new Date(to.getTime() + 36 * 3600_000) } },
    })
    const scheduleByKey = new Map<UpsertKey, string>()
    for (const s of existingSchedules) scheduleByKey.set(keyOf(s.flightNo, s.validFrom, s.rotation, s.legNo), s.id)

    let schedulesCreated = 0
    let schedulesUpdated = 0
    const aircraftTypes = [...new Set(parsed.schedules.map((s) => s.aircraftTypeCode))]
    const acRows = await db.aircraftType.findMany({ where: { code: { in: aircraftTypes } } })
    const acDefaults = new Map(acRows.map((a) => [a.code, { maxPayloadKg: a.maxPayloadKg, maxVolumeM3: a.maxVolumeM3, uldPositions: a.uldPositions }]))

    type Capacity = { maxPayloadKg: number; maxVolumeM3: number; uldPositions: number }
    const upserted: Array<{ s: (typeof parsed.schedules)[number]; scheduleId: string; defaults: Capacity }> = []
    for (const s of parsed.schedules) {
      const defaults = acDefaults.get(s.aircraftTypeCode) ?? AIRCRAFT_FALLBACKS[s.aircraftTypeCode] ?? GENERIC_FALLBACK
      const kf = keyOf(s.flightNo, s.validFrom, s.rotation ?? null, s.legNo ?? null)
      const data = {
        flightNo: s.flightNo,
        origin: s.origin,
        destination: s.destination,
        daysOfWeek: s.daysOfWeek,
        stdTime: s.stdTime,
        staTime: s.staTime,
        aircraftTypeCode: s.aircraftTypeCode,
        validFrom: s.validFrom,
        validTo: s.validTo,
        rotation: s.rotation ?? null,
        legNo: s.legNo ?? null,
        depUtcOffset: s.depUtcOffset ?? null,
        arrUtcOffset: s.arrUtcOffset ?? null,
        serviceType: s.serviceType ?? null,
        status: 'ACTIVE',
        source: parsed.format,
        remarks: s.remarks,
      }
      const existingId = scheduleByKey.get(kf)
      let scheduleId: string
      if (existingId) {
        await db.schedule.update({ where: { id: existingId }, data })
        schedulesUpdated += 1
        scheduleId = existingId
      } else {
        const created = await db.schedule.create({ data })
        schedulesCreated += 1
        scheduleId = created.id
        scheduleByKey.set(kf, scheduleId)
      }
      upserted.push({ s, scheduleId, defaults })
    }

    // ---- materialize concrete flights over the window (batched) ---------
    // planned[0..n] deduped in-batch by flightNo+STD, then diffed against
    // the DB in ONE query and inserted with createMany (chunked).
    const plannedByKey = new Map<string, {
      flightNo: string; origin: string; destination: string; std: Date; sta: Date
      aircraftTypeCode: string; serviceType: string | null; maxPayloadKg: number; maxVolumeM3: number; uldPositions: number; scheduleId: string
    }>()
    for (const { s, scheduleId, defaults } of upserted) {
      const planned = expandScheduleToFlights(s, from, to, defaults)
      for (const f of planned) {
        plannedByKey.set(`${f.flightNo}|${f.std.toISOString()}`, { ...f, scheduleId })
      }
    }
    let flightsCreated = 0
    if (plannedByKey.size > 0) {
      const plannedFlightNos = [...new Set([...plannedByKey.values()].map((f) => f.flightNo))]
      const existingFlights = await db.flight.findMany({
        where: { flightNo: { in: plannedFlightNos }, std: { gte: new Date(from.getTime() - 36 * 3600_000), lte: new Date(to.getTime() + 36 * 3600_000) } },
        select: { flightNo: true, std: true },
      })
      const existingKeys = new Set(existingFlights.map((f) => `${f.flightNo}|${f.std.toISOString()}`))
      const toCreate = [...plannedByKey.values()].filter((f) => !existingKeys.has(`${f.flightNo}|${f.std.toISOString()}`))
      for (let i = 0; i < toCreate.length; i += 250) {
        const chunk = toCreate.slice(i, i + 250)
        const res = await db.flight.createMany({ data: chunk })
        flightsCreated += res.count
      }
    }

    // ---- apply ASM cancel advisories ------------------------------------
    let advisoriesApplied = 0
    for (const a of parsed.advisories) {
      if (a.action === 'CNL') {
        const scheds = await db.schedule.findMany({
          where: { flightNo: a.flightNo, validFrom: { lte: a.validTo }, validTo: { gte: a.validFrom }, status: 'ACTIVE' },
        })
        for (const s of scheds) {
          await db.schedule.update({ where: { id: s.id }, data: { status: 'CANCELLED' } })
          await db.flight.updateMany({
            where: { flightNo: a.flightNo, std: { gte: a.validFrom, lte: a.validTo }, status: 'SCHEDULED' },
            data: { status: 'CLOSED' },
          })
          advisoriesApplied += 1
        }
      }
    }

    return ok(
      {
        format: parsed.format,
        filename: input.filename ?? null,
        window: { from: from.toISOString(), to: to.toISOString(), source: windowSource },
        schedulesCreated,
        schedulesUpdated,
        flightsCreated,
        advisoriesApplied,
        availabilityBlocks: parsed.availabilityBlocks,
        duplicates: parsed.duplicates,
        errors: parsed.errors.slice(0, 50),
        stats: parsed.stats ?? null,
        summary: parsed.schedules.slice(0, 25).map((s) => `${s.flightNo}${s.rotation ? ` r${s.rotation}/l${s.legNo}` : ''} ${s.origin}-${s.destination} days:${s.daysOfWeek} ${s.stdTime}-${s.staTime} ${s.aircraftTypeCode}`),
      },
      201,
    )
  })
}
