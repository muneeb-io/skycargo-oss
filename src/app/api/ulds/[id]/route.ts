import { z } from 'zod'
import { db } from '@/lib/db'
import { handler, ok, authorize, authorizeRead, AppError } from '@/lib/api'
import { CARRIER } from '@/lib/cargo/constants'

/**
 * ULD ASSIGNMENT OPERATIONS · /api/ulds/[id]
 *
 * One screen, one endpoint: the legacy ULD assignment terminal drove every
 * action (assign / release / offload / build-up / transfer) from a single
 * form, so the API mirrors that with an explicit `action` discriminator
 * instead of scattering six micro-endpoints. Each action is guarded, runs in
 * a transaction where it touches more than one row, and writes an AuditLog
 * entry so the Admin tab can answer "who planned this ULD on SQX300 and when".
 *
 * Business rules enforced here (each has a reason):
 * - `code` is never editable (printed on tags/manifests; same rule as
 *   participant `code`).
 * - ASSIGN requires the flight to still be open (SCHEDULED/BOARDING) — you
 *   cannot plan a ULD onto a flight that already arrived/closed.
 * - ASSIGN requires at least one attached shipment — an empty ULD on a
 *   manifest is dead payload space and corrupts load planning.
 * - Every shipment row of the ULD gets the same flight: one physical ULD
 *   cannot be split across two flights (a split goes through deferDest as a
 *   separate planning decision, not by silently mixing rows).
 * - OFFLOAD stamps an FSU/OFLD event + status on each attached AWB (that is
 *   what the C-IMP feed would emit); RELEASE only detaches the plan because
 *   cancelling a pre-departure plan is not an operational offload.
 */
const include = {
  assignments: {
    orderBy: { createdAt: 'asc' as const },
    include: {
      awb: { select: { number: true, origin: true, destination: true, specialHandlingCodes: true, status: true } },
      flight: { select: { flightNo: true, origin: true, destination: true, std: true, status: true } },
    },
  },
}

/** GET /api/ulds/[id] · full ULD (form fields + shipment rows) for the Assignment screen. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  return handler(async () => {
    authorizeRead(req, 'uld.read')
    const { id } = await params
    const uld = await db.uld.findUnique({ where: { id }, include })
    if (!uld) throw new AppError('ULD not found', 404)
    return ok({ uld })
  })
}

const patchSchema = z.object({
  action: z.enum(['SAVE', 'ASSIGN', 'RELEASE', 'OFFLOAD', 'BUILD', 'UNBUILD', 'TRANSFER', 'SERVICEABILITY', 'CLOSEOUT']),
  // SAVE — field maintenance (everything except the locked business key `code`)
  type: z.string().min(2).optional(),
  owner: z.string().optional(),
  tareWeightKg: z.number().nonnegative().optional(),
  location: z.string().optional(),
  storageLocation: z.string().optional(),
  destination: z.string().optional(),
  via: z.string().optional(),
  deferDest: z.string().optional(),
  loadIndicator: z.string().optional(),
  stackUld: z.boolean().optional(),
  contourCode: z.string().optional(),
  contourDesc: z.string().optional(),
  manifestRemarks: z.string().optional(),
  scaleWeightKg: z.number().nonnegative().optional(),
  eqpWeightKg: z.number().nonnegative().optional(),
  hist: z.boolean().optional(),
  // ASSIGN
  flightId: z.string().optional(),
  // TRANSFER
  station: z.string().min(3).max(3).optional(),
  // SERVICEABILITY (ICHM 9.4.1 + App F ODLN)
  checkStage: z.enum(['PRIOR_BUILDUP', 'PRIOR_DISPATCH', 'PRIOR_LOADING', 'ON_UNLOAD', 'AFTER_BREAKDOWN', 'TRANSFER', 'INVENTORY', 'INTERLINE']).optional(),
  checkResult: z.enum(['SERVICEABLE', 'UNSERVICEABLE']).optional(),
  damageRemarks: z.string().max(500).optional(),
  // CLOSEOUT (ICHM 9.4.6)
  closeOutNotes: z.string().max(500).optional(),
  specialLoadsChecked: z.boolean().optional(),
})

const audit = (username: string, action: string, entityId: string, detail: unknown) =>
  db.auditLog.create({
    data: { userId: username, action, entity: 'Uld', entityId, detail: JSON.stringify(detail) },
  })

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  return handler(async () => {
    const caller = authorize(req, 'uld.manage') // P-20 — GHA/airline staff ramp-side role
    const { id } = await params
    const body = patchSchema.parse(await req.json())
    const uld = await db.uld.findUnique({ where: { id }, include: { assignments: true } })
    if (!uld) throw new AppError('ULD not found', 404)
    const who = caller.username ?? 'admin'

    switch (body.action) {
      // ------------------------------------------------------------
      // SAVE — plain field maintenance of the assignment form
      // ------------------------------------------------------------
      case 'SAVE': {
        const d = {
          ...(body.type !== undefined ? { type: body.type.toUpperCase().trim() } : {}),
          ...(body.owner !== undefined ? { owner: body.owner.toUpperCase().trim() } : {}),
          ...(body.tareWeightKg !== undefined ? { tareWeightKg: body.tareWeightKg } : {}),
          ...(body.location !== undefined ? { location: body.location.toUpperCase().trim() || null } : {}),
          ...(body.storageLocation !== undefined ? { storageLocation: body.storageLocation } : {}),
          ...(body.destination !== undefined ? { destination: body.destination.toUpperCase().trim() || null } : {}),
          ...(body.via !== undefined ? { via: body.via.toUpperCase().trim() || null } : {}),
          ...(body.deferDest !== undefined ? { deferDest: body.deferDest.toUpperCase().trim() || null } : {}),
          ...(body.loadIndicator !== undefined ? { loadIndicator: body.loadIndicator || null } : {}),
          ...(body.stackUld !== undefined ? { stackUld: body.stackUld } : {}),
          ...(body.contourCode !== undefined ? { contourCode: body.contourCode || null } : {}),
          ...(body.contourDesc !== undefined ? { contourDesc: body.contourDesc || null } : {}),
          ...(body.manifestRemarks !== undefined ? { manifestRemarks: body.manifestRemarks || null } : {}),
          ...(body.scaleWeightKg !== undefined ? { scaleWeightKg: body.scaleWeightKg } : {}),
          ...(body.eqpWeightKg !== undefined ? { eqpWeightKg: body.eqpWeightKg } : {}),
          ...(body.hist !== undefined ? { hist: body.hist } : {}),
        }
        if (Object.keys(d).length === 0) throw new AppError('Nothing to update', 422)
        const updated = await db.uld.update({ where: { id }, data: d, include })
        await audit(who, 'ULD.UPDATE', uld.code, { fields: Object.keys(d) })
        return ok({ uld: updated })
      }

      // ------------------------------------------------------------
      // ASSIGN — plan the whole ULD (all shipment rows) onto a flight
      // ------------------------------------------------------------
      case 'ASSIGN': {
        if (!body.flightId) throw new AppError('Select a flight to assign this ULD to', 422)
        // ICHM 9.4.1/App F: an unserviceable (or check-required) ULD must never
        // enter the build-up plan — the check happens on the EMPTY ULD first.
        if (uld.serviceabilityStatus !== 'SERVICEABLE') {
          throw new AppError(`ULD ${uld.code} is ${uld.serviceabilityStatus} · run an ODLN serviceability check (ICHM 9.4.1) before assigning`, 422)
        }
        const flight = await db.flight.findUnique({ where: { id: body.flightId } })
        if (!flight) throw new AppError('Flight not found', 404)
        if (!['SCHEDULED', 'BOARDING'].includes(flight.status)) {
          throw new AppError(`Flight ${flight.flightNo} is ${flight.status.toLowerCase()} · ULDs can only be assigned to open flights`, 422)
        }
        if (uld.assignments.length === 0) {
          throw new AppError('ULD has no shipments · attach AWBs before assigning it to a flight', 422)
        }
        const updated = await db.$transaction(async (tx) => {
          await tx.uldAssignment.updateMany({
            where: { uldId: id },
            data: { flightId: body.flightId, buildUpStatus: 'PLANNED' },
          })
          return tx.uld.update({
            where: { id },
            // status flips to IN_USE; destination prefilled from the flight
            // only when the operator has not already set a routing manually
            data: { status: 'IN_USE', ...(uld.destination ? {} : { destination: flight.destination }) },
            include,
          })
        })
        await audit(who, 'ULD.ASSIGN', uld.code, {
          flight: `${flight.flightNo} ${flight.origin}-${flight.destination}`,
          shipments: uld.assignments.length,
        })
        return ok({ uld: updated })
      }

      // ------------------------------------------------------------
      // RELEASE / OFFLOAD — detach the ULD from its flight
      // ------------------------------------------------------------
      case 'RELEASE':
      case 'OFFLOAD': {
        const active = uld.assignments.filter((a) => a.flightId)
        if (active.length === 0) throw new AppError('ULD is not assigned to any flight', 422)
        const flight = active[0].flightId
          ? await db.flight.findUnique({ where: { id: active[0].flightId } })
          : null
        const updated = await db.$transaction(async (tx) => {
          await tx.uldAssignment.updateMany({
            where: { uldId: id, flightId: { not: null } },
            data: { flightId: null, buildUpStatus: 'PLANNED' },
          })
          if (body.action === 'OFFLOAD') {
            // operational offload → FSU/OFLD per AWB (C-IMP feed parity);
            // release only cancels the plan, so no FSU is emitted there.
            for (const a of active.filter((x) => x.awbId)) {
              await tx.shipmentEvent.create({
                data: {
                  awbId: a.awbId as string,
                  status: 'OFLD',
                  station: uld.location ?? CARRIER.hq,
                  remarks: `Offloaded from ${flight?.flightNo ?? 'flight'} (ULD ${uld.code})`,
                  eventTime: new Date(),
                },
              })
              await tx.awb.update({ where: { id: a.awbId as string }, data: { status: 'OFLD' } })
            }
          }
          return tx.uld.update({
            where: { id },
            data: { status: uld.assignments.length > 0 ? 'IN_USE' : 'AVAILABLE' },
            include,
          })
        })
        await audit(who, body.action === 'OFFLOAD' ? 'ULD.OFFLOAD' : 'ULD.RELEASE', uld.code, {
          flight: flight?.flightNo ?? null,
          shipments: active.length,
          awbsOffloaded: body.action === 'OFFLOAD' ? active.filter((x) => x.awbId).length : 0,
        })
        return ok({ uld: updated })
      }

      // ------------------------------------------------------------
      // BUILD / UNBUILD — build-up complete flag
      // ------------------------------------------------------------
      case 'BUILD':
      case 'UNBUILD': {
        if (uld.assignments.length === 0) {
          throw new AppError('Attach shipments before marking build-up complete', 422)
        }
        if (body.action === 'BUILD' && uld.serviceabilityStatus !== 'SERVICEABLE') {
          throw new AppError(`ULD ${uld.code} is ${uld.serviceabilityStatus} · ODLN check required before build-up (ICHM 9.4.1)`, 422)
        }
        const target = body.action === 'BUILD' ? 'BUILT' : 'PLANNED'
        await db.uldAssignment.updateMany({ where: { uldId: id }, data: { buildUpStatus: target } })
        const updated = await db.uld.findUnique({ where: { id }, include })
        await audit(who, 'ULD.BUILDUP', uld.code, { buildUpStatus: target, shipments: uld.assignments.length })
        return ok({ uld: updated })
      }

      // ------------------------------------------------------------
      // TRANSFER — send the ULD to another station (road/flight recovery)
      // ------------------------------------------------------------
      case 'TRANSFER': {
        if (!body.station) throw new AppError('Destination station is required for a ULD transfer', 422)
        const station = body.station.toUpperCase()
        if (station === uld.location) throw new AppError(`ULD ${uld.code} is already at ${station}`, 422)
        const updated = await db.uld.update({
          where: { id },
          // storage location belongs to the origin station → cleared on transfer
          data: { location: station, status: 'IN_TRANSIT', storageLocation: null },
          include,
        })
        await audit(who, 'ULD.TRANSFER', uld.code, { from: uld.location, to: station })
        return ok({ uld: updated })
      }

      // ------------------------------------------------------------
      // SERVICEABILITY — record an ODLN check (ICHM 9.4.1 + Appendix F).
      // Complete check on the empty ULD before build-up; visual damage
      // checks at every later stage per the ODLN stage matrix.
      // ------------------------------------------------------------
      case 'SERVICEABILITY': {
        if (!body.checkStage) throw new AppError('Select the ODLN check stage', 422)
        if (!body.checkResult) throw new AppError('Record the check result (SERVICEABLE / UNSERVICEABLE)', 422)
        if (body.checkResult === 'UNSERVICEABLE' && !body.damageRemarks) {
          throw new AppError('Damage remarks are required when declaring a ULD UNSERVICEABLE', 422)
        }
        const updated = await db.uld.update({
          where: { id },
          data: {
            serviceabilityStatus: body.checkResult,
            lastCheckStage: body.checkStage,
            lastCheckAt: new Date(),
            lastCheckBy: who,
            damageRemarks: body.checkResult === 'UNSERVICEABLE' ? body.damageRemarks ?? null : null,
          },
          include,
        })
        await audit(who, 'ULD.SERVICEABILITY', uld.code, {
          stage: body.checkStage, result: body.checkResult,
          remarks: body.damageRemarks ?? null,
        })
        return ok({ uld: updated })
      }

      // ------------------------------------------------------------
      // CLOSEOUT — ICHM 9.4.6: final confirmation on the built ULD
      // (totals + special-loads recheck) before it goes to the ramp.
      // ------------------------------------------------------------
      case 'CLOSEOUT': {
        const active = uld.assignments.find((a) => a.flightId)
        if (!active) throw new AppError('ULD has no active flight plan to close out', 422)
        if (active.buildUpStatus === 'PLANNED') {
          throw new AppError('Build-up is not complete · run BUILD before close-out (ICHM 9.4.6)', 422)
        }
        await db.uldAssignment.update({
          where: { id: active.id },
          data: {
            closeOutBy: who,
            closeOutAt: new Date(),
            closeOutNotes: body.closeOutNotes ?? null,
            specialLoadsChecked: body.specialLoadsChecked ?? true,
          },
        })
        const updated = await db.uld.findUnique({ where: { id }, include })
        await audit(who, 'ULD.CLOSEOUT', uld.code, {
          assignment: active.id,
          specialLoadsChecked: body.specialLoadsChecked ?? true,
          notes: body.closeOutNotes ?? null,
        })
        return ok({ uld: updated })
      }
    }
  })
}
