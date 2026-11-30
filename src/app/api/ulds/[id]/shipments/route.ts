import { z } from 'zod'
import { db } from '@/lib/db'
import { handler, ok, authorize, AppError } from '@/lib/api'

/**
 * POST /api/ulds/[id]/shipments · attach an AWB to a ULD (build-up).
 *
 * Operator ergonomics: AWB numbers are typed on a keyboard all day, so the
 * endpoint accepts both the stored form (555-12345675) and the compact
 * 11-digit form (55512345675) and normalizes before lookup.
 *
 * Guards (each with a reason):
 * - ULD must exist → 404 (else the shipment row would orphan silently).
 * - AWB must exist in the system → 404 with a pointer to the AWB module:
 *   the legacy screen allowed free-text AWB entry, but here every AWB is the
 *   financial + tracking source of truth, so unknown numbers are rejected
 *   instead of inventing cargo that billing cannot invoice.
 * - Same AWB twice on the same ULD → 409 (double-counting weight).
 * - AWB already built into ANOTHER ULD → 409 naming that ULD (one physical
 *   consignment cannot sit in two containers; moving it means detaching
 *   first — an explicit operator decision).
 * - First shipment prefills the ULD routing destination from the AWB when
 *   the operator has not set one (saves a keystroke on the ramp).
 */
const attachSchema = z.object({
  awbNumber: z.string().min(11).max(14),
})

function normalizeAwb(raw: string): string {
  const digits = raw.replace(/[^0-9]/g, '')
  if (/^\d{11}$/.test(digits)) return `${digits.slice(0, 3)}-${digits.slice(3)}` // 55512345675 → 555-12345675
  return raw.replace(/\s/g, '').toUpperCase()
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  return handler(async () => {
    const caller = authorize(req, 'uld.manage') // P-20
    const { id } = await params
    const { awbNumber } = attachSchema.parse(await req.json())
    const number = normalizeAwb(awbNumber)

    const uld = await db.uld.findUnique({ where: { id } })
    if (!uld) throw new AppError('ULD not found', 404)

    const awb = await db.awb.findUnique({ where: { number } })
    if (!awb) throw new AppError(`AWB ${number} not found · issue it first in AWB & Docs`, 404)

    const dupe = await db.uldAssignment.findFirst({ where: { uldId: id, awbId: awb.id } })
    if (dupe) throw new AppError(`AWB ${awb.number} is already attached to ULD ${uld.code}`, 409)

    const elsewhere = await db.uldAssignment.findFirst({
      where: { awbId: awb.id, uldId: { not: id } },
      include: { uld: { select: { code: true } } },
    })
    if (elsewhere) throw new AppError(`AWB ${awb.number} is already built into ULD ${elsewhere.uld.code} · detach it there first`, 409)

    const shipment = await db.$transaction(async (tx) => {
      const row = await tx.uldAssignment.create({
        data: {
          uldId: id,
          awbId: awb.id,
          pieces: awb.pieces,
          weightKg: awb.grossWeightKg,
          volumeM3: awb.volumeM3,
          shc: awb.specialHandlingCodes,
          buildUpStatus: 'PLANNED',
        },
        include: {
          awb: { select: { number: true, origin: true, destination: true, specialHandlingCodes: true } },
          flight: { select: { flightNo: true, origin: true, destination: true, std: true, status: true } },
        },
      })
      await tx.uld.update({
        where: { id },
        data: { status: 'IN_USE', ...(uld.destination ? {} : { destination: awb.destination }) },
      })
      return row
    })

    await db.auditLog.create({
      data: {
        userId: caller.username ?? 'admin',
        action: 'ULD.SHIPMENT.ADD',
        entity: 'Uld',
        entityId: uld.code,
        detail: JSON.stringify({ awb: awb.number, pieces: awb.pieces, weightKg: awb.grossWeightKg }),
      },
    })
    return ok({ shipment }, 201)
  })
}
