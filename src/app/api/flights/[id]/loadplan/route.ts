import { z } from 'zod'
import { db } from '@/lib/db'
import { handler, ok, fail, authorize, authorizeRead } from '@/lib/api'
import { checkWeightBalance } from '@/lib/cargo/constants'

/**
 * GET /api/flights/[id]/loadplan · ULD load plan + weight & balance summary.
 * SECURITY FIX (QA-R2): auth-gated ('flight.read').
 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  return handler(async () => {
    const { id } = await params
    authorizeRead(req, 'flight.read')
    const flight = await db.flight.findUnique({
      where: { id },
      include: {
        uldAssignments: { include: { uld: true, awb: { select: { number: true, pieces: true } } } },
        bookings: { where: { awbId: { not: null }, status: { in: ['CONFIRMED', 'COMPLETED'] } }, include: { awb: { select: { id: true, number: true, grossWeightKg: true } } } },
      },
    })
    if (!flight) return fail('Flight not found', 404)

    const loadedWeight = flight.uldAssignments.reduce((s, u) => s + u.weightKg, 0)
    const assignedAwbIds = new Set(flight.uldAssignments.filter((u) => u.awbId).map((u) => u.awbId as string))
    const looseAwbs = flight.bookings.filter((b) => !assignedAwbIds.has(b.awbId!))
    const looseWeight = looseAwbs.reduce((s, b) => s + (b.awb?.grossWeightKg ?? 0), 0)

    const wb = checkWeightBalance({
      aircraftMaxPayloadKg: flight.maxPayloadKg,
      aircraftMaxVolumeM3: flight.maxVolumeM3,
      totalPayloadKg: loadedWeight + looseWeight,
      totalVolumeM3: flight.uldAssignments.reduce((s, u) => s + u.volumeM3, 0),
      uldAssignments: flight.uldAssignments.map((u) => ({ position: u.position, weightKg: u.weightKg })),
    })

    // available ULDs (not on an active flight assignment)
    const busyUldIds = await db.uldAssignment.findMany({
      where: { flight: { status: { in: ['SCHEDULED', 'BOARDING'] } } },
      select: { uldId: true },
    })
    const availableUlds = await db.uld.findMany({
      where: { status: 'AVAILABLE', id: { notIn: busyUldIds.map((b) => b.uldId) } },
      orderBy: { code: 'asc' },
    })

    // AWBs on flight not yet assigned to a ULD
    const unassignedAwbs = looseAwbs.map((b) => ({ awbId: b.awb!.id, awbNumber: b.awb!.number, pieces: b.pieces, grossWeightKg: b.grossWeightKg, volumeM3: b.volumeM3 }))

    return ok({
      flight: { id: flight.id, flightNo: flight.flightNo, aircraftTypeCode: flight.aircraftTypeCode, uldPositions: flight.uldPositions },
      assignments: flight.uldAssignments,
      availableUlds,
      unassignedAwbs,
      weightBalance: wb,
    })
  })
}

const assignSchema = z.object({
  uldId: z.string(),
  awbId: z.string().optional().nullable(),
  position: z.string().optional().nullable(),
  pieces: z.number().int().positive(),
  weightKg: z.number().positive(),
  volumeM3: z.number().nonnegative().default(0),
  buildUpStatus: z.enum(['PLANNED', 'BUILT', 'LOADED']).default('PLANNED'),
})

/**
 * POST /api/flights/[id]/loadplan · assign a shipment to a ULD position.
 * Validates ULD/aircraft compatibility and ULD gross weight limits.
 * SECURITY FIX (QA-R2): was unauthenticated · load-plan writes need 'uld.manage'.
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  return handler(async () => {
    const { id } = await params
    authorize(req, 'uld.manage')
    const body = assignSchema.parse(await req.json())

    const flight = await db.flight.findUnique({ where: { id } })
    if (!flight) return fail('Flight not found', 404)
    if (!['SCHEDULED', 'BOARDING'].includes(flight.status)) throw new Error(`Flight is ${flight.status} · load plan closed`)

    const uld = await db.uld.findUnique({ where: { id: body.uldId } })
    if (!uld) throw new Error('ULD not found')

    // aircraft compatibility
    const compatible = JSON.parse(uld.compatibleAircraft || '[]') as string[]
    if (compatible.length > 0 && !compatible.includes(flight.aircraftTypeCode)) {
      throw new Error(`ULD ${uld.code} (${uld.type}) is not compatible with ${flight.aircraftTypeCode}`)
    }
    // ULD gross weight limit (payload + tare)
    if (body.weightKg + uld.tareWeightKg > uld.maxGrossWeightKg) {
      throw new Error(`ULD ${uld.code} gross weight exceeded: ${body.weightKg + uld.tareWeightKg} > ${uld.maxGrossWeightKg} kg`)
    }
    // flight capacity
    const flightBookings = await db.booking.aggregate({
      where: { flightId: flight.id, status: { in: ['PENDING', 'CONFIRMED', 'COMPLETED'] } },
      _sum: { grossWeightKg: true },
    })
    const existingAssignments = await db.uldAssignment.aggregate({ where: { flightId: flight.id }, _sum: { weightKg: true } })
    const totalWeight = (flightBookings._sum.grossWeightKg ?? 0) + (existingAssignments._sum.weightKg ?? 0) + body.weightKg
    if (totalWeight > flight.maxPayloadKg) {
      throw new Error(`Flight payload exceeded: ${Math.round(totalWeight)} > ${flight.maxPayloadKg} kg · offload or re-plan required`)
    }

    const assignment = await db.uldAssignment.create({
      data: {
        uldId: uld.id,
        flightId: flight.id,
        awbId: body.awbId ?? null,
        position: body.position ?? null,
        pieces: body.pieces,
        weightKg: body.weightKg,
        volumeM3: body.volumeM3,
        buildUpStatus: body.buildUpStatus,
      },
      include: { uld: true, awb: { select: { number: true } } },
    })
    await db.uld.update({ where: { id: uld.id }, data: { status: 'IN_USE', location: flight.origin } })

    return ok({ assignment }, 201)
  })
}

const patchSchema = z.object({
  assignmentId: z.string(),
  buildUpStatus: z.enum(['PLANNED', 'BUILT', 'LOADED']),
})

/** PATCH /api/flights/[id]/loadplan · update build-up status. SECURITY FIX (QA-R2): auth-gated. */
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  return handler(async () => {
    const { id } = await params
    authorize(req, 'uld.manage')
    const body = patchSchema.parse(await req.json())
    const assignment = await db.uldAssignment.update({
      where: { id: body.assignmentId },
      data: { buildUpStatus: body.buildUpStatus },
      include: { uld: true, awb: { select: { number: true } } },
    })
    return ok({ assignment })
  })
}

const deleteSchema = z.object({ assignmentId: z.string().min(1) })

/**
 * DELETE /api/flights/[id]/loadplan · unassign a ULD assignment from the
 * load plan (ops build-up correction).
 *
 * WHY A HARD DELETE IS SAFE HERE: a UldAssignment row is the load-plan link
 * between a ULD, a flight and an AWB — removing it does not touch the AWB,
 * the booking or any FSU history; the ULD simply returns to the available
 * pool (status AVAILABLE when its last assignment row goes away). Only while
 * the flight is SCHEDULED/BOARDING (load plan still open) — after DEPARTED
 * the manifested plan must be corrected through a CCA, not silently edited.
 * SECURITY (QA-R2): gated behind 'uld.manage' like POST/PATCH.
 */
export async function DELETE(req: Request, { params }: { params: Promise<{ id: string }> }) {
  return handler(async () => {
    const { id } = await params
    authorize(req, 'uld.manage')
    const body = deleteSchema.parse(await req.json())

    const assignment = await db.uldAssignment.findUnique({ where: { id: body.assignmentId } })
    if (!assignment) return fail('Assignment not found', 404)
    if (assignment.flightId !== id) return fail('Assignment does not belong to this flight', 400)

    const flight = await db.flight.findUnique({ where: { id } })
    if (!flight) return fail('Flight not found', 404)
    if (!['SCHEDULED', 'BOARDING'].includes(flight.status)) {
      return fail(`Flight is ${flight.status} · load plan closed · raise a CCA for corrections`)
    }

    await db.uldAssignment.delete({ where: { id: body.assignmentId } })

    // return the ULD to the pool only when no other assignment still uses it
    const remaining = await db.uldAssignment.count({ where: { uldId: assignment.uldId } })
    if (remaining === 0) {
      await db.uld.update({ where: { id: assignment.uldId }, data: { status: 'AVAILABLE' } })
    }

    return ok({ unassigned: true, uldId: assignment.uldId })
  })
}
