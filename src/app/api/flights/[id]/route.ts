import { z } from 'zod'
import { db } from '@/lib/db'
import { handler, ok, fail, authorize } from '@/lib/api'
import { assertNotLockedByOther } from '@/lib/cargo/locking'
import { FLIGHT_STATUS_LABELS } from '@/lib/cargo/constants'

/**
 * GET /api/flights/[id] · flight detail with bookings + ULD plan.
 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  return handler(async () => {
    await authorize(req, 'flight.read')
    const { id } = await params
    const flight = await db.flight.findUnique({
      where: { id },
      include: {
        bookings: { include: { participant: { select: { code: true, name: true } } }, orderBy: { createdAt: 'asc' } },
        uldAssignments: { include: { uld: true, awb: { select: { number: true } } } },
        schedule: { select: { flightNo: true, daysOfWeek: true } },
      },
    })
    if (!flight) return fail('Flight not found', 404)
    return ok({ flight })
  })
}

// ============================================================
// PATCH /api/flights/[id] · edit flight (std/sta/status) with a
// CargoSpot-style edit lock enforced: while user A has the flight
// open for editing, user B receives 423 with the holder's identity.
// ============================================================
const patchFlightSchema = z.object({
  std: z.string().datetime().optional(),
  sta: z.string().datetime().optional(),
  status: z.enum(['SCHEDULED', 'BOARDING', 'DEPARTED', 'ARRIVED', 'CLOSED']).optional(),
  maxPayloadKg: z.number().positive().optional(),
  maxVolumeM3: z.number().positive().optional(),
})

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  return handler(async () => {
    const caller = authorize(req, 'flight.edit')
    const { id } = await params

    await assertNotLockedByOther('FLIGHT', id, { username: caller.username })

    const flight = await db.flight.findUnique({ where: { id } })
    if (!flight) return fail('Flight not found', 404)

    const body = patchFlightSchema.parse(await req.json())
    if (flight.status === 'CLOSED' && body.status !== 'CLOSED') {
      return fail('Flight is CLOSED · reopen is not allowed (manifest already final)', 409)
    }

    const data: Record<string, unknown> = {}
    if (body.std) data.std = new Date(body.std)
    if (body.sta) data.sta = new Date(body.sta)
    if (body.status) data.status = body.status
    if (body.maxPayloadKg) data.maxPayloadKg = body.maxPayloadKg
    if (body.maxVolumeM3) data.maxVolumeM3 = body.maxVolumeM3

    const updated = await db.flight.update({ where: { id }, data })
    await db.auditLog.create({
      data: {
        userId: caller.username ?? 'system', action: 'FLIGHT_EDIT', entity: 'Flight', entityId: `${flight.flightNo} ${flight.origin}-${flight.destination}`,
        detail: `changed: ${Object.keys(body).join(', ') || 'none'}${body.status ? ` -> ${FLIGHT_STATUS_LABELS[body.status]}` : ''}`,
      },
    })
    return ok({ flight: updated })
  })
}
