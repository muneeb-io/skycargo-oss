import { z } from 'zod'
import { db } from '@/lib/db'
import { handler, ok, fail, authorize, authorizeRead, AppError } from '@/lib/api'
import { canTransition, type ShipmentStatus } from '@/lib/cargo/state-machine'
import { buildFsuMessage, buildFwbMessage, splitAwb } from '@/lib/cargo/cimp'
import { getProtocolMode, channelFor } from '@/lib/cargo/protocol'
import { discrepancyRef } from '@/lib/cargo/constants'
import { parseScreeningMethods, SCREENING_METHODS, isScreened } from '@/lib/cargo/dims'
import { queueStatusEmailsAsync } from '@/lib/cargo/notify'
import { nextSeq, createWithUniqueRef } from '@/lib/refs'
import type { Caller } from '@/lib/auth'

// ============================================================
// EXPORT ACCEPTANCE · origin-terminal workflow
//
// The acceptance clerk opens an AWB that was issued (FWB fed,
// status BKD), physically counts/weighs the consignment and:
//   FOH  -> "Freight On Hand"  · shipment received at the terminal
//   RCS  -> "Ready For Carriage" · accepted after security screening
//           and document checks · THE export acceptance moment.
// Each transition emits a C-IMP FSU message (MessageLog) plus a
// ShipmentEvent, so downstream partners (GHA, trucker, carrier)
// see the same status the warehouse just produced.
// A received-vs-AWB quantity mismatch auto-raises a Discrepancy
// (OVER/SHORT/MISMATCH) instead of silently accepting bad cargo.
// ============================================================

/** AWB statuses that make up the acceptance pipeline view. */
const QUEUE_STATUSES = ['BKD', 'FOH', 'RCS'] as const

/**
 * GET /api/acceptance · acceptance queue.
 * Returns every AWB sitting in BKD/FOH/RCS plus the counters the
 * header chips need (BKD pending, FOH pending, RCS accepted today).
 * Permission: awb.status — GHA (ground handler) and airline staff
 * perform acceptance; agents/readers have no business here.
 */
export async function GET(req: Request) {
  return handler(async () => {
    authorizeRead(req, 'awb.status')
    const url = new URL(req.url)
    const q = url.searchParams.get('q')?.trim()

    const awbs = await db.awb.findMany({
      where: {
        status: { in: [...QUEUE_STATUSES] },
        ...(q ? { OR: [{ number: { contains: q } }, { shipperName: { contains: q } }, { consigneeName: { contains: q } }] } : {}),
      },
      include: {
        agent: { select: { code: true, name: true } },
        booking: {
          select: {
            reference: true, shipmentType: true, slac: true, priority: true,
            product: true, priceClass: true, placiStatus: true, osi: true,
            flight: { select: { flightNo: true, std: true } },
          },
        },
        statusEvents: { orderBy: { eventTime: 'desc' }, take: 1, select: { status: true, eventTime: true, station: true } },
        _count: { select: { statusEvents: true, discrepancies: true } },
      },
      orderBy: [{ status: 'asc' }, { createdAt: 'asc' }], // BKD group first · oldest waiting first
      take: 200,
    })

    // counters for the queue header (accepted today = RCS with acceptedAt today)
    const startOfDay = new Date()
    startOfDay.setHours(0, 0, 0, 0)
    const [bkd, foh, rcsToday] = await Promise.all([
      db.awb.count({ where: { status: 'BKD' } }),
      db.awb.count({ where: { status: 'FOH' } }),
      db.awb.count({ where: { status: 'RCS', acceptedAt: { gte: startOfDay } } }),
    ])

    return ok({ awbs, summary: { bkd, foh, rcsToday } })
  })
}

const actionSchema = z.object({
  awbNumber: z.string().min(9).max(20),
  action: z.enum(['SAVE', 'FOH', 'RCS', 'FWB']),
  // acceptance measurements (optional · merged over stored values)
  slacPieces: z.number().int().nonnegative().max(100000).optional(),
  rcvPieces: z.number().int().nonnegative().max(100000).optional(),
  rcvWeightKg: z.number().nonnegative().max(500000).optional(),
  rcvVolumeM3: z.number().nonnegative().max(5000).optional(),
  manifestDest: z.string().max(3).optional(),
  securityStatus: z.enum(['SCR', 'NSR']).optional(),
  xrayDone: z.boolean().optional(),
  // multi-method security screening (X-Ray is only ONE of the options)
  screeningMethods: z.array(z.string().max(12)).max(9).optional(),
  screeningRemarks: z.string().max(400).optional(),
  dgrChecked: z.boolean().optional(),
  unCount: z.number().int().nonnegative().max(999).optional(),
  osiInfo: z.string().max(500).optional(),
  acceptanceRemarks: z.string().max(500).optional(),
  manifestRemarks: z.string().max(300).optional(),
  fblOriginInfo: z.string().max(300).optional(),
  priority: z.enum(['N', 'T1', 'T2']).optional(),
  acceptedLocation: z.string().max(10).optional(),
  eventTime: z.string().optional(), // ISO · acceptance timestamp from the operator
  // confirmation flag: RCS with a quantity mismatch only succeeds when the
  // clerk explicitly confirms (force) · the mismatch then auto-raises a
  // Discrepancy record instead of failing the acceptance.
  force: z.boolean().optional(),
})

/** Merge of the stored acceptance fields with the fields sent now. */
type AcceptancePatch = Partial<Record<
  'slacPieces' | 'rcvPieces' | 'rcvWeightKg' | 'rcvVolumeM3' | 'manifestDest' |
  'securityStatus' | 'xrayDone' | 'dgrChecked' | 'unCount' | 'osiInfo' |
  'acceptanceRemarks' | 'manifestRemarks' | 'fblOriginInfo' | 'priority' | 'acceptedLocation' |
  'screeningMethods' | 'screeningRemarks',
  unknown
>>

function mergePatch(awb: AcceptancePatch, body: z.infer<typeof actionSchema>): AcceptancePatch {
  const methods = body.screeningMethods
    ? [...new Set(body.screeningMethods.map((m) => m.trim().toUpperCase()).filter((m) => SCREENING_METHODS.some((s) => s.code === m)))]
    : undefined
  return {
    slacPieces: body.slacPieces ?? awb.slacPieces,
    rcvPieces: body.rcvPieces ?? awb.rcvPieces,
    rcvWeightKg: body.rcvWeightKg ?? awb.rcvWeightKg,
    rcvVolumeM3: body.rcvVolumeM3 ?? awb.rcvVolumeM3,
    manifestDest: body.manifestDest ?? awb.manifestDest,
    securityStatus: body.securityStatus ?? awb.securityStatus,
    xrayDone: body.xrayDone ?? ((methods?.includes('XRAY') ?? false) || awb.xrayDone),
    screeningMethods: methods ? methods.join(',') : awb.screeningMethods,
    screeningRemarks: body.screeningRemarks ?? awb.screeningRemarks,
    dgrChecked: body.dgrChecked ?? awb.dgrChecked,
    unCount: body.unCount ?? awb.unCount,
    osiInfo: body.osiInfo ?? awb.osiInfo,
    acceptanceRemarks: body.acceptanceRemarks ?? awb.acceptanceRemarks,
    manifestRemarks: body.manifestRemarks ?? awb.manifestRemarks,
    fblOriginInfo: body.fblOriginInfo ?? awb.fblOriginInfo,
    priority: body.priority ?? awb.priority,
    acceptedLocation: body.acceptedLocation ?? awb.acceptedLocation,
  }
}

/** Received-vs-AWB quantity comparison (the core acceptance check). */
function quantityMismatch(awb: { pieces: number; grossWeightKg: number }, rcv: { rcvPieces: number; rcvWeightKg: number }) {
  const pieceDiff = rcv.rcvPieces - awb.pieces
  // weight tolerance: 1% of gross (scale drift, rounding on pallets)
  const weightDiffKg = rcv.rcvWeightKg - awb.grossWeightKg
  const weightToleranceKg = Math.max(awb.grossWeightKg * 0.01, 0.5)
  return {
    pieceDiff,
    weightDiffKg,
    weightToleranceKg,
    mismatch: pieceDiff !== 0 || Math.abs(weightDiffKg) > weightToleranceKg,
  }
}

/** Emit the FSU status message for a transition (C-IMP out via MessageLog). */
async function emitFsu(
  awb: { number: string; origin: string; pieces: number; grossWeightKg: number },
  status: ShipmentStatus,
  station: string,
  eventTime: Date,
  opts?: { pieces?: number; weightKg?: number; flightNo?: string; remarks?: string },
) {
  const content = buildFsuMessage({
    status,
    awbNumber: awb.number,
    station,
    eventTime,
    pieces: opts?.pieces ?? awb.pieces,
    weightKg: opts?.weightKg ?? awb.grossWeightKg,
    flightNo: opts?.flightNo,
    remarks: opts?.remarks,
  })
  const protocol = await getProtocolMode()
  await db.messageLog.create({
    data: {
      direction: 'OUT', messageType: 'FSU', standard: 'CIMP', channel: channelFor(protocol),
      reference: awb.number, awbNumber: awb.number, flightNo: opts?.flightNo ?? null,
      status: 'SENT', content,
    },
  })
  return content
}

/** POST /api/acceptance · acceptance actions on one AWB. */
export async function POST(req: Request) {
  return handler(async () => {
    const caller = authorize(req, 'awb.status')
    const body = actionSchema.parse(await req.json())

    const awb = await db.awb.findUnique({
      where: { number: body.awbNumber },
      include: { booking: { include: { flight: { select: { flightNo: true } } } }, agent: { select: { code: true } } },
    })
    if (!awb) return fail('AWB not found', 404)
    if (awb.status === 'DLV' || awb.status === 'CAN' || awb.status === 'CCA') {
      return fail(`AWB is ${awb.status} (terminal) · acceptance no longer possible`, 409)
    }

    const eventTime = body.eventTime ? new Date(body.eventTime) : new Date()
    if (Number.isNaN(eventTime.getTime())) return fail('eventTime is not a valid ISO date', 422)
    const station = body.acceptedLocation?.trim().toUpperCase() || caller.station?.toUpperCase() || awb.origin
    const patch = mergePatch(awb as unknown as AcceptancePatch, body)

    // ---------- SAVE · draft (no status change) ----------
    if (body.action === 'SAVE') {
      const updated = await db.awb.update({
        where: { id: awb.id },
        data: patch as Record<string, unknown>,
      })
      await db.auditLog.create({
        data: {
          userId: caller.username ?? 'system', action: 'ACCEPTANCE_SAVE', entity: 'Awb', entityId: awb.number,
          detail: `acceptance draft saved (rcv: ${patch.rcvPieces ?? '-'}p/${patch.rcvWeightKg ?? '-'}kg)`,
        },
      })
      return ok({ awb: updated, status: updated.status })
    }

    // ---------- FOH · freight on hand (received at terminal) ----------
    if (body.action === 'FOH') {
      if (!canTransition(awb.status as ShipmentStatus, 'FOH')) {
        throw new AppError(`Invalid status transition ${awb.status} -> FOH (state machine)`, 409)
      }
      const updated = await db.awb.update({
        where: { id: awb.id },
        data: { ...patch as Record<string, unknown>, status: 'FOH' },
      })
      await db.shipmentEvent.create({
        data: { awbId: awb.id, status: 'FOH', station, eventTime, remarks: `Freight on hand · ${patch.rcvPieces ?? awb.pieces} pieces received` },
      })
      const content = await emitFsu(awb, 'FOH', station, eventTime, {
        pieces: (patch.rcvPieces as number | null) ?? awb.pieces,
        weightKg: (patch.rcvWeightKg as number | null) ?? awb.grossWeightKg,
        flightNo: awb.booking?.flight?.flightNo ?? undefined,
        remarks: 'RECEIVED AT ORIGIN TERMINAL',
      })
      await db.auditLog.create({
        data: {
          userId: caller.username ?? 'system', action: 'ACCEPTANCE_FOH', entity: 'Awb', entityId: awb.number,
          detail: `FOH at ${station} · FSU emitted`,
        },
      })
      return ok({ awb: updated, status: 'FOH', fsu: content })
    }

    // ---------- RCS · ready for carriage (THE export acceptance) ----------
    if (body.action === 'RCS') {
      if (!canTransition(awb.status as ShipmentStatus, 'RCS')) {
        throw new AppError(`Invalid status transition ${awb.status} -> RCS (state machine)`, 409)
      }
      const rcvPieces = (patch.rcvPieces as number | null) ?? null
      const rcvWeightKg = (patch.rcvWeightKg as number | null) ?? null
      if (rcvPieces === null || rcvWeightKg === null) {
        throw new AppError('Received pieces and received weight are mandatory for acceptance (RCS)', 422)
      }
      // SECURITY GATE: acceptance without screening is the classic export
      // breach · ANY screening method (X-Ray / ETD / K9 / physical / …)
      // or a SCR security status from a regulated agent satisfies it.
      const methodsRecorded = parseScreeningMethods(patch.screeningMethods as string | null)
      const screened = isScreened({ screeningMethods: patch.screeningMethods as string | null, xrayDone: patch.xrayDone as boolean, securityStatus: patch.securityStatus as string | null })
      if (!screened) {
        throw new AppError('Security screening required before RCS · record a screening method (X-Ray, ETD, K9, physical…) or a SCR security status', 409)
      }
      // DGR GATE: dangerous goods need the explicit acceptance check.
      if (awb.isDgr && !(patch.dgrChecked as boolean)) {
        throw new AppError('DGR acceptance check required · verify UN/class/PG before accepting dangerous goods', 409)
      }

      const mismatch = quantityMismatch(awb, { rcvPieces, rcvWeightKg })
      if (mismatch.mismatch && !body.force) {
        // fail closed: the UI shows the confirm dialog and re-sends force:true
        return fail(
          `Quantity mismatch · AWB ${awb.pieces}p/${awb.grossWeightKg}kg vs received ${rcvPieces}p/${rcvWeightKg}kg · confirm to accept with discrepancy`,
          409,
          {
            mismatch: {
              pieceDiff: mismatch.pieceDiff,
              weightDiffKg: Math.round(mismatch.weightDiffKg * 100) / 100,
              awbPieces: awb.pieces,
              awbWeightKg: awb.grossWeightKg,
              rcvPieces,
              rcvWeightKg,
            },
          },
        )
      }

      // auto-discrepancy when accepting confirmed mismatched cargo
      let discrepancyRefNo: string | null = null
      if (mismatch.mismatch && body.force) {
        const type = mismatch.pieceDiff > 0 ? 'OVER' : mismatch.pieceDiff < 0 ? 'SHORT' : 'MISMATCH'
        const disc = await createWithUniqueRef(
          () => nextSeq(db, 'discrepancy'),
          (seq) => discrepancyRef(seq),
          (reference) =>
            db.discrepancy.create({
              data: {
                reference,
                awbId: awb.id,
                flightNo: awb.booking?.flight?.flightNo ?? null,
                station,
                type,
                piecesAffected: Math.abs(mismatch.pieceDiff),
                description: `Export acceptance RCS: AWB declared ${awb.pieces}p/${awb.grossWeightKg}kg, received ${rcvPieces}p/${rcvWeightKg}kg (diff ${mismatch.pieceDiff > 0 ? '+' : ''}${mismatch.pieceDiff}p / ${Math.round(mismatch.weightDiffKg * 100) / 100}kg)`,
                reportedBy: caller.username,
              },
            }),
        )
        discrepancyRefNo = disc.reference
      }

      const updated = await db.awb.update({
        where: { id: awb.id },
        data: {
          ...patch as Record<string, unknown>,
          status: 'RCS',
          acceptedAt: eventTime,
          acceptedBy: caller.username,
          acceptedLocation: station,
          eAwb: true, // accepted shipments fly e-AWB · the FWB was fed at issuance
        },
      })
      await db.shipmentEvent.create({
        data: {
          awbId: awb.id, status: 'RCS', station, eventTime,
          remarks: discrepancyRefNo
            ? `Accepted with discrepancy ${discrepancyRefNo}`
            : 'Export acceptance complete · screened, docs OK',
        },
      })
      const content = await emitFsu(awb, 'RCS', station, eventTime, {
        pieces: rcvPieces,
        weightKg: rcvWeightKg,
        flightNo: awb.booking?.flight?.flightNo ?? undefined,
        remarks: discrepancyRefNo ? `ACCEPTED WITH DISCREPANCY ${discrepancyRefNo}` : 'READY FOR CARRIAGE',
      })
      await db.auditLog.create({
        data: {
          userId: caller.username ?? 'system', action: 'ACCEPTANCE_RCS', entity: 'Awb', entityId: awb.number,
          detail: `RCS at ${station} · rcv ${rcvPieces}p/${rcvWeightKg}kg${methodsRecorded.length ? ` · screening: ${methodsRecorded.join('+')}` : ''}${discrepancyRefNo ? ` · discrepancy ${discrepancyRefNo}` : ''}`,
        },
      })
      // shipper/consignee status mail (only when the AWB has notification on)
      queueStatusEmailsAsync({
        awbNumber: awb.number,
        status: 'RCS',
        shipperEmail: (awb as unknown as { shipperEmail?: string | null }).shipperEmail,
        consigneeEmail: (awb as unknown as { consigneeEmail?: string | null }).consigneeEmail,
        notifyShipper: (awb as unknown as { notifyShipper?: boolean }).notifyShipper,
        notifyConsignee: (awb as unknown as { notifyConsignee?: boolean }).notifyConsignee,
        origin: awb.origin,
        destination: awb.destination,
        pieces: rcvPieces,
        weightKg: rcvWeightKg,
        flightNo: awb.booking?.flight?.flightNo ?? null,
        station,
        extra: discrepancyRefNo ? `Accepted with discrepancy ${discrepancyRefNo}` : undefined,
      })
      return ok({ awb: updated, status: 'RCS', fsu: content, discrepancy: discrepancyRefNo })
    }

    // ---------- FWB · re-transmit the e-AWB (FWB feeding) ----------
    if (body.action === 'FWB') {
      if (awb.status === 'CAN') return fail('AWB is cancelled · no FWB re-transmission', 409)
      const { prefix, serial, checkDigit } = splitAwb(awb.number)
      let dgr: string | undefined
      if (awb.isDgr && awb.dgrDetails) {
        try {
          const d = JSON.parse(awb.dgrDetails) as { unNumber?: string; un?: string; hazardClass?: string; packingGroup?: string }
          dgr = `UN${d.unNumber ?? d.un ?? ''},${d.hazardClass ?? ''},${d.packingGroup ?? ''}`
        } catch { /* malformed DGR JSON · skip the element, FWB still flies */ }
      }
      const line = awb.booking?.commodityDescription ?? ''
      const content = buildFwbMessage({
        awbNumber: awb.number,
        origin: awb.origin,
        destination: awb.destination,
        agentCode: awb.agent?.code ?? undefined,
        shipper: { name: awb.shipperName || '-' },
        consignee: { name: awb.consigneeName || '-' },
        pieces: awb.pieces,
        grossWeightKg: awb.grossWeightKg,
        chargeableWeightKg: awb.chargeableWeightKg,
        commodityCode: awb.commodityCode,
        commodityDescription: line || 'GENERAL CARGO',
        paymentTerms: awb.paymentTerms === 'COLLECT' ? 'COLLECT' : 'PREPAID',
        currency: awb.currency,
        weightCharge: awb.weightCharge,
        valuationCharge: awb.valuationCharge,
        otherChargesDueAgent: awb.otherChargesDueAgent,
        otherChargesDueCarrier: awb.otherChargesDueCarrier,
        declaredValueCarriage: awb.declaredValueCarriage,
        handlingInfo: awb.handlingInfo,
        dgr,
      })
      await db.messageLog.create({
        data: {
          direction: 'OUT', messageType: 'FWB', standard: 'CIMP',
          channel: channelFor(await getProtocolMode()),
          reference: awb.number, awbNumber: awb.number, status: 'SENT', content,
        },
      })
      await db.awb.update({ where: { id: awb.id }, data: { eAwb: true } })
      await db.auditLog.create({
        data: {
          userId: caller.username ?? 'system', action: 'AWB_FWB_RESEND', entity: 'Awb', entityId: awb.number,
          detail: `FWB re-transmitted (${prefix}-${serial}${checkDigit})`,
        },
      })
      return ok({ fsu: content, awbNumber: awb.number })
    }

    return fail('Unknown action', 422)
  })
}
