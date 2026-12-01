import { db } from '@/lib/db'
import { handler, ok, fail, authorizeRead, authorize, AppError } from '@/lib/api'

/**
 * AIRLINE MASTER · Admin → Airlines ("airlines add krny ka option bhi do").
 * Carrier partners the operator interlines with: 2-letter IATA designator,
 * 3-digit AWB accounting prefix (Resolution 600a), country, alliance label,
 * cargo capability. The operator's own carrier is seeded here too (SQX/555).
 *
 * GET   · master data, no business/PII — same read gate as airports.
 * POST  · create (master.manage · ADMIN-only, mirrored server-side).
 * PATCH · update (master.manage · the iataCode itself is immutable, same
 *         rule as airport codes: manifests/messages reference the string).
 */

export async function GET(req: Request) {
  return handler(async () => {
    authorizeRead(req, 'shipment.track')
    const airlines = await db.airline.findMany({
      select: { id: true, iataCode: true, prefix: true, name: true, country: true, alliance: true, cargo: true, active: true, remarks: true },
      orderBy: { iataCode: 'asc' },
    })
    return ok({ airlines })
  })
}

const IATA2_RE = /^[A-Z0-9]{2}$/
const PREFIX_RE = /^\d{3}$/

export async function POST(req: Request) {
  return handler(async () => {
    authorize(req, 'master.manage')
    const body = (await req.json()) as Record<string, unknown>
    const iataCode = String(body.iataCode ?? '').trim().toUpperCase()
    const prefix = String(body.prefix ?? '').trim()
    const name = String(body.name ?? '').trim()
    const country = String(body.country ?? '').trim()
    const alliance = body.alliance ? String(body.alliance).trim() || null : null
    const cargo = body.cargo === undefined ? true : Boolean(body.cargo)
    const remarks = body.remarks ? String(body.remarks).trim() || null : null

    if (!IATA2_RE.test(iataCode)) throw new AppError('Airline code must be exactly 2 letters/digits (e.g. SQX)', 422)
    if (!PREFIX_RE.test(prefix)) throw new AppError('AWB prefix must be exactly 3 digits (IATA Resolution 600a, e.g. 555)', 422)
    if (!name || !country) throw new AppError('Name and country are required', 422)

    const clashCode = await db.airline.findUnique({ where: { iataCode } })
    if (clashCode) return fail(`Airline code ${iataCode} already exists (${clashCode.name})`, 409)
    const clashPrefix = await db.airline.findUnique({ where: { prefix } })
    if (clashPrefix) return fail(`AWB prefix ${prefix} already belongs to ${clashPrefix.name}`, 409)

    const created = await db.airline.create({ data: { iataCode, prefix, name, country, alliance, cargo, remarks } })
    return ok({ airline: created, message: `Airline ${iataCode} · ${name} added` }, 201)
  })
}

export async function PATCH(req: Request) {
  return handler(async () => {
    authorize(req, 'master.manage')
    const body = (await req.json()) as Record<string, unknown>
    const iataCode = String(body.iataCode ?? '').trim().toUpperCase()
    if (!IATA2_RE.test(iataCode)) throw new AppError('Airline code must be exactly 2 letters/digits', 422)
    const existing = await db.airline.findUnique({ where: { iataCode } })
    if (!existing) throw new AppError(`Airline ${iataCode} not found`, 404)

    const data: Record<string, unknown> = {}
    if (body.name !== undefined) {
      const name = String(body.name).trim()
      if (!name) throw new AppError('Name cannot be empty', 422)
      data.name = name
    }
    if (body.country !== undefined) {
      const country = String(body.country).trim()
      if (!country) throw new AppError('Country cannot be empty', 422)
      data.country = country
    }
    if (body.prefix !== undefined) {
      const prefix = String(body.prefix).trim()
      if (!PREFIX_RE.test(prefix)) throw new AppError('AWB prefix must be exactly 3 digits', 422)
      if (prefix !== existing.prefix) {
        const clash = await db.airline.findUnique({ where: { prefix } })
        if (clash) return fail(`AWB prefix ${prefix} already belongs to ${clash.name}`, 409)
      }
      data.prefix = prefix
    }
    if (body.alliance !== undefined) data.alliance = body.alliance ? String(body.alliance).trim() || null : null
    if (body.cargo !== undefined) data.cargo = Boolean(body.cargo)
    if (body.active !== undefined) data.active = Boolean(body.active)
    if (body.remarks !== undefined) data.remarks = body.remarks ? String(body.remarks).trim() || null : null

    const updated = await db.airline.update({ where: { iataCode }, data })
    return ok({ airline: updated, message: `Airline ${iataCode} updated` })
  })
}
