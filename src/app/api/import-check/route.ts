import { z } from 'zod'
import { db } from '@/lib/db'
import { handler, ok, authorizeRead, authorize, AppError } from '@/lib/api'
import { buildFsuMessage } from '@/lib/cargo/cimp'
import { getProtocolMode, channelFor } from '@/lib/cargo/protocol'
import { canTransition, type ShipmentStatus } from '@/lib/cargo/state-machine'
import { discrepancyRef } from '@/lib/cargo/constants'
import { nextSeq, createWithUniqueRef } from '@/lib/refs'

// ============================================================
// IMPORT CHECK · the legacy "actual vs manifested" breakdown screen
// GET  /api/import-check            -> candidate flights (DEPARTED/ARRIVED)
// GET  /api/import-check?flightId=  -> full ULD breakdown of one flight
// POST /api/import-check            -> receive one ULD shipment row
// Receiving = destination-warehouse work, so the write gate is 'awb.status'
// (same permission as export acceptance · GHA + airline staff, agents 403).
// ============================================================

/** Post one FSU status on the AWB via the legal state-machine path.
 * Skips silently when the transition is not legal (cargo already further
 * along the lifecycle) — the receipt is still recorded on the ULD row. */
async function postFsu(awbId: string, awbNumber: string, from: ShipmentStatus, to: ShipmentStatus, station: string, remarks: string, pieces: number, weightKg: number): Promise<ShipmentStatus | null> {
  if (!canTransition(from, to)) return null
  const fsu = buildFsuMessage({
    status: to,
    awbNumber,
    station,
    eventTime: new Date(),
    remarks,
    pieces,
    weightKg,
  })
  const message = await db.messageLog.create({
    data: { direction: 'OUT', messageType: 'FSU', standard: 'CIMP', channel: channelFor(await getProtocolMode()), reference: awbNumber, awbNumber, status: 'SENT', content: fsu },
  })
  await db.shipmentEvent.create({
    data: { awbId, status: to, station, eventTime: new Date(), remarks, fsuMessageId: message.id },
  })
  await db.awb.update({ where: { id: awbId }, data: { status: to } })
  return to
}

/** GET · flights to check, or the full breakdown of one flight. */
export async function GET(req: Request) {
  return handler(async () => {
    authorizeRead(req, 'flight.read')
    const flightId = new URL(req.url).searchParams.get('flightId')

    if (!flightId) {
      const flights = await db.flight.findMany({
        where: { status: { in: ['DEPARTED', 'ARRIVED'] } },
        include: { _count: { select: { uldAssignments: true } } },
        orderBy: { std: 'desc' },
        take: 50,
      })
      return ok({
        flights: flights.map((f) => ({
          id: f.id,
          flightNo: f.flightNo,
          origin: f.origin,
          destination: f.destination,
          std: f.std,
          sta: f.sta,
          status: f.status,
          aircraftTypeCode: f.aircraftTypeCode,
          uldCount: f._count.uldAssignments,
        })),
      })
    }

    const flight = await db.flight.findUnique({
      where: { id: flightId },
      include: {
        uldAssignments: {
          include: {
            uld: { select: { code: true, type: true, storageLocation: true } },
            awb: { select: { number: true, origin: true, destination: true, pieces: true, grossWeightKg: true, commodityCode: true, specialHandlingCodes: true, status: true, isDgr: true } },
          },
          orderBy: { position: 'asc' },
        },
      },
    })
    if (!flight) throw new AppError('Flight not found', 404)

    // Group the shipment rows by physical ULD · rows without a ULD are bulk
    // (BULK position in legacy vocabulary) and keep their own group.
    const groups = new Map<string, typeof flight.uldAssignments>()
    for (const a of flight.uldAssignments) {
      const key = a.uld?.code ?? 'BULK'
      const list = groups.get(key) ?? []
      list.push(a)
      groups.set(key, list)
    }

    const ulds = [...groups.entries()].map(([uldCode, rows]) => ({
      uldCode,
      uldType: rows[0]?.uld?.type ?? 'BULK',
      position: rows[0]?.position ?? 'BULK',
      shipments: rows.map((a) => ({
        id: a.id,
        awbNumber: a.awb?.number ?? null,
        origin: a.awb?.origin ?? null,
        destination: a.awb?.destination ?? null,
        natureGoods: a.awb?.commodityCode ?? null,
        shc: a.awb?.specialHandlingCodes ?? '',
        awbStatus: a.awb?.status ?? null,
        isDgr: a.awb?.isDgr ?? false,
        // MAN = manifested (build-up figures) · RCV = actual (breakdown)
        manPieces: a.pieces,
        manWeightKg: a.weightKg,
        rcvPieces: a.receivedPieces,
        rcvWeightKg: a.receivedWeightKg,
        importStatus: a.importStatus,
        receivedAt: a.receivedAt,
        receivedBy: a.receivedBy,
      })),
    }))
    return ok({ flight: { id: flight.id, flightNo: flight.flightNo, origin: flight.origin, destination: flight.destination, std: flight.std, status: flight.status }, ulds })
  })
}

const receiveSchema = z.object({
  uldAssignmentId: z.string().min(5),
  receivedPieces: z.number().int().min(0, 'Received pieces cannot be negative').max(100000),
  receivedWeightKg: z.number().min(0).max(1000000),
  remarks: z.string().trim().max(200).optional(),
})

/** POST · receive one shipment row off a ULD · compares ACTUAL vs MANIFESTED,
 * auto-raises SHORT/OVER discrepancies and posts the ARR -> RCF FSU chain. */
export async function POST(req: Request) {
  return handler(async () => {
    const caller = authorize(req, 'awb.status')
    const body = receiveSchema.parse(await req.json())

    const assignment = await db.uldAssignment.findUnique({
      where: { id: body.uldAssignmentId },
      include: {
        uld: { select: { code: true } },
        awb: { select: { id: true, number: true, status: true, pieces: true, grossWeightKg: true, destination: true } },
        flight: { select: { id: true, flightNo: true, destination: true } },
      },
    })
    if (!assignment) throw new AppError('ULD assignment not found', 404)
    if (!assignment.awb) throw new AppError('This ULD row has no AWB attached (bulk/mail rows are received on the warehouse console)', 400)
    // Strict one-shot receive: corrections go through the discrepancy screen,
    // otherwise a typo would silently re-trigger discrepancy creation.
    if (assignment.importStatus !== 'OPEN') {
      throw new AppError(`Shipment already received (${assignment.importStatus}) · corrections via the discrepancy screen`, 409)
    }

    const awb = assignment.awb
    const station = assignment.flight?.destination ?? awb.destination
    const mismatch = body.receivedPieces !== assignment.pieces

    // ---- auto discrepancy on manifest mismatch (actual != manifested) ----
    let discrepancy: { reference: string; type: string; piecesAffected: number } | null = null
    if (mismatch) {
      const type = body.receivedPieces < assignment.pieces ? 'SHORT' : 'OVER'
      const diff = Math.abs(body.receivedPieces - assignment.pieces)
      const reference = await createWithUniqueRef(
        () => nextSeq(db, 'discrepancy'),
        (seq) => discrepancyRef(seq),
        (ref) =>
          db.discrepancy.create({
            data: {
              reference: ref,
              awbId: awb.id,
              flightNo: assignment.flight?.flightNo ?? null,
              station,
              type,
              piecesAffected: diff,
              description: `ULD breakdown ${assignment.uld?.code ?? 'BULK'} on ${assignment.flight?.flightNo ?? 'flight'}: manifested ${assignment.pieces} pcs / received ${body.receivedPieces} pcs${body.remarks ? ` · ${body.remarks}` : ''}`,
              reportedBy: caller.username ?? 'warehouse',
            },
          }),
      )
      discrepancy = { reference: reference.reference, type, piecesAffected: diff }
    }

    // ---- FSU chain: DEP -> ARR -> RCF (skip steps already done) ----
    const fsuPosted: string[] = []
    const awbRow = await db.awb.findUnique({ where: { id: awb.id }, select: { status: true } })
    let status = (awbRow?.status ?? 'BKD') as ShipmentStatus
    const posted = await postFsu(awb.id, awb.number, status, 'ARR', station, `Flight ${assignment.flight?.flightNo ?? ''} arrived · ULD ${assignment.uld?.code ?? 'BULK'}`, awb.pieces, awb.grossWeightKg)
    if (posted) {
      fsuPosted.push(posted)
      status = posted
    }
    const rcf = await postFsu(awb.id, awb.number, status, 'RCF', station, `Received from flight ${assignment.flight?.flightNo ?? ''} · ULD ${assignment.uld?.code ?? 'BULK'} breakdown`, body.receivedPieces, body.receivedWeightKg)
    if (rcf) {
      fsuPosted.push(rcf)
      status = rcf
    }

    const importStatus = mismatch ? (body.receivedPieces < assignment.pieces ? 'SHORT' : 'OVER') : 'RECEIVED'
    const updated = await db.uldAssignment.update({
      where: { id: assignment.id },
      data: {
        receivedPieces: body.receivedPieces,
        receivedWeightKg: body.receivedWeightKg,
        receivedAt: new Date(),
        receivedBy: caller.username ?? 'warehouse',
        importStatus,
      },
    })

    await db.auditLog.create({
      data: {
        userId: caller.username ?? 'warehouse',
        action: 'IMPORT.RECEIVE',
        entity: 'UldAssignment',
        entityId: assignment.id,
        detail: JSON.stringify({
          awb: awb.number,
          uld: assignment.uld?.code ?? 'BULK',
          flight: assignment.flight?.flightNo ?? null,
          man: { pieces: assignment.pieces, weightKg: assignment.weightKg },
          rcv: { pieces: body.receivedPieces, weightKg: body.receivedWeightKg },
          result: importStatus,
          discrepancy: discrepancy?.reference ?? null,
          fsu: fsuPosted,
        }),
      },
    })

    return ok({ assignment: updated, discrepancy, fsuPosted, importStatus })
  })
}
