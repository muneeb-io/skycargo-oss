import { db } from '@/lib/db'
import { handler, ok, fail, authorizeRead, authorize, AppError } from '@/lib/api'

/**
 * GET /api/airports · IATA station master data for selects + the time-display
 * modes (BASE/LOCAL/UTC needs the timezone of every station) and the Admin →
 * Airports screen.
 * Master data · read is available to every authenticated role
 * (same gate as tracking) · contains no business or PII data.
 */
export async function GET(req: Request) {
  return handler(async () => {
    authorizeRead(req, 'shipment.track')
    const airports = await db.airport.findMany({
      select: { iata: true, name: true, city: true, country: true, timezone: true, zoneCode: true, eCustoms: true },
      orderBy: { iata: 'asc' },
    })
    return ok({ airports })
  })
}

const IATA_RE = /^[A-Z]{3}$/
const ICAO_TZ_RE = /^[A-Za-z_]+\/[A-Za-z_+-]+$/ // IANA zone like Asia/Karachi

/**
 * POST /api/airports · NEW AIRPORT (user spec: "new airports add krny ka
 * option bhi do"). Admin-only (master.manage): creates an IATA station
 * master record. Uniqueness of the 3-letter IATA code is enforced here with
 * a clean 409 (same pattern as the profile API: SQLite treats NULL columns
 * as distinct, so composite DB indexes alone would not give a clean error).
 */
export async function POST(req: Request) {
  return handler(async () => {
    const caller = authorize(req, 'master.manage')
    const body = (await req.json()) as Record<string, unknown>
    const iata = String(body.iata ?? '').trim().toUpperCase()
    const name = String(body.name ?? '').trim()
    const city = String(body.city ?? '').trim()
    const country = String(body.country ?? '').trim()
    const timezone = String(body.timezone ?? 'UTC').trim()
    const zoneCode = body.zoneCode ? String(body.zoneCode).trim() || null : null
    const eCustoms = Boolean(body.eCustoms)

    if (!IATA_RE.test(iata)) throw new AppError('IATA code must be exactly 3 letters (e.g. LHE, MUL, SKT)', 422)
    if (!name || !city || !country) throw new AppError('Name, city and country are required', 422)
    if (timezone !== 'UTC' && !ICAO_TZ_RE.test(timezone)) {
      throw new AppError('Timezone must be an IANA zone (e.g. Asia/Karachi) or UTC', 422)
    }
    if (zoneCode) {
      const zone = await db.zone.findUnique({ where: { code: zoneCode } })
      if (!zone) throw new AppError(`Unknown zone code ${zoneCode}`, 422)
    }
    const existing = await db.airport.findUnique({ where: { iata } })
    if (existing) return fail(`Airport ${iata} already exists (${existing.name})`, 409)

    const created = await db.airport.create({ data: { iata, name, city, country, timezone, zoneCode, eCustoms } })
    return ok({ airport: created, message: `Airport ${iata} added` }, 201)
  })
}

/**
 * PATCH /api/airports · update an existing station (Admin → Airports edit).
 * Admin-only. The IATA code itself is immutable — flights, AWBs and
 * manifests reference it as a string; renaming would orphan history.
 */
export async function PATCH(req: Request) {
  return handler(async () => {
    authorize(req, 'master.manage')
    const body = (await req.json()) as Record<string, unknown>
    const iata = String(body.iata ?? '').trim().toUpperCase()
    if (!IATA_RE.test(iata)) throw new AppError('IATA code must be exactly 3 letters', 422)
    const existing = await db.airport.findUnique({ where: { iata } })
    if (!existing) throw new AppError(`Airport ${iata} not found`, 404)

    const data: Record<string, unknown> = {}
    if (body.name !== undefined) data.name = String(body.name).trim()
    if (body.city !== undefined) data.city = String(body.city).trim()
    if (body.country !== undefined) data.country = String(body.country).trim()
    if (body.timezone !== undefined) {
      const tz = String(body.timezone).trim()
      if (tz !== 'UTC' && !ICAO_TZ_RE.test(tz)) throw new AppError('Timezone must be an IANA zone (e.g. Asia/Karachi) or UTC', 422)
      data.timezone = tz
    }
    if (body.zoneCode !== undefined) {
      const zc = body.zoneCode ? String(body.zoneCode).trim() : null
      if (zc) {
        const zone = await db.zone.findUnique({ where: { code: zc } })
        if (!zone) throw new AppError(`Unknown zone code ${zc}`, 422)
      }
      data.zoneCode = zc
    }
    if (body.eCustoms !== undefined) data.eCustoms = Boolean(body.eCustoms)

    const updated = await db.airport.update({ where: { iata }, data })
    return ok({ airport: updated, message: `Airport ${iata} updated` })
  })
}
