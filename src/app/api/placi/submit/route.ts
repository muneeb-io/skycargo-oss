import { z } from 'zod'
import { db } from '@/lib/db'
import { safeJsonParse } from '@/lib/utils'
import { handler, ok, authorize, AppError } from '@/lib/api'
import {
  PLACI_PROGRAMS,
  assessRisk,
  composeSubmission,
  type PlaciProgramId,
} from '@/lib/cargo/placi'

/**
 * POST /api/placi/submit · lodge a pre-loading ACI submission.
 * Body: { awbNumber, program, overrides? }
 * The engine composes the element map from operational data, validates the
 * program checklist, runs the rule-based risk pre-assessment and stores the
 * submission with the simulated authority response (MRN / CCN / DNL).
 */

const submitSchema = z.object({
  awbNumber: z.string().min(6),
  program: z.enum(['ICS2_EU', 'PACT_CA', 'PLACI_GB', 'PLACI_UAE']),
  overrides: z.record(z.string(), z.string()).optional(), // manual elements (EORI, BN15, province...)
})

export async function POST(req: Request) {
  return handler(async () => {
    const caller = await authorize(req, 'awb.read')
    const { awbNumber, program, overrides } = submitSchema.parse(await req.json())
    const programDef = PLACI_PROGRAMS[program as PlaciProgramId]

    const awb = await db.awb.findUnique({
      where: { number: awbNumber },
      include: {
        houseAwbs: { take: 1, orderBy: { createdAt: 'desc' } },
        booking: { select: { flightId: true } },
      },
    })
    if (!awb) throw new AppError(`AWB ${awbNumber} not found`, 404)

    // derive flight number from ULD assignments -> flight, if any
    const ua = await db.uldAssignment.findFirst({
      where: { awbId: awb.id },
      include: { flight: { select: { flightNo: true } } },
    })

    const data = {
      awbNumber: awb.number,
      houseAwbNumber: awb.houseAwbs[0]?.number ?? null,
      flightNo: ua?.flight?.flightNo ?? null, // flight nullable: ULD may be built-up but not yet planned
      origin: awb.origin,
      destination: awb.destination,
      pieces: awb.pieces,
      grossWeightKg: awb.grossWeightKg,
      commodityDescription: awb.commodityCode === 'GEN' ? 'General Cargo' : awb.commodityCode,
      hsCode: overrides?.hsCode ?? null,
      shipperName: awb.shipperName,
      shipperAddress: awb.shipperAddress,
      consigneeName: awb.consigneeName,
      consigneeAddress: awb.consigneeAddress,
      unNumber: awb.isDgr && awb.dgrDetails ? String((safeJsonParse<{ un?: number }>(awb.dgrDetails, {})).un ?? '') : null,
      specialHandlingCodes: awb.specialHandlingCodes,
      countryOfOrigin: overrides?.countryOfOrigin ?? null,
      eoriConsignor: overrides?.eoriConsignor ?? null,
      eoriConsignee: overrides?.eoriConsignee ?? null,
      importerCode: overrides?.importerCode ?? null,
      provinceOfDestination: overrides?.provinceOfDestination ?? null,
      securityStatus: overrides?.securityStatus ?? 'RA-KC chain intact',
    }

    const { elements, missing } = composeSubmission(program, data)
    const risk = assessRisk({ programId: program as PlaciProgramId, data, missingElements: missing })

    // simulated authority response · timing/decision per program rules
    const blocked = missing.length > 0 || risk.level === 'HIGH'
    const response: Record<string, unknown> = blocked
      ? {
          decision: missing.length > 0 ? 'REJECTED_INCOMPLETE' : 'DO_NOT_LOAD',
          reason: missing.length > 0 ? `Missing required elements: ${missing.join(', ')}` : risk.reasons.join('; '),
          ...(program === 'ICS2_EU' ? { mrn: null } : {}),
          ...(program === 'PACT_CA' ? { ccn: elements.ccn ?? null, cbsaNotification: 'HOLD' } : {}),
          ...(program === 'PLACI_GB' ? { dnl: true } : {}),
          ...(program === 'PLACI_UAE' ? { preloadClearance: null, inspectionDirective: 'PENDING_DATA' } : {}),
        }
      : {
          decision: risk.level === 'MEDIUM' ? 'ACCEPTED_TARGET_SCREENING' : 'ACCEPTED',
          riskLevel: risk.level,
          score: risk.score,
          reasons: risk.reasons,
          ...(program === 'ICS2_EU' ? { mrn: `24${periodStamp()}ABCDEF${Math.floor(Math.random() * 90 + 10)}` } : {}),
          ...(program === 'PACT_CA' ? { ccn: elements.ccn, cbsaNotification: 'NO_HOLD', etaWindow: 'T-11H' } : {}),
          ...(program === 'PLACI_GB' ? { dnl: false, loadAuthorised: true } : {}),
          ...(program === 'PLACI_UAE' ? { preloadClearance: `PC-${Date.now().toString(36).toUpperCase()}`, inspectionDirective: 'NONE' } : {}),
        }

    const sub = await db.placiSubmission.create({
      data: {
        program,
        awbNumber: awb.number,
        houseAwbNumber: awb.houseAwbs[0]?.number ?? null,
        flightNo: data.flightNo,
        origin: awb.origin,
        destination: awb.destination,
        status: blocked ? (missing.length > 0 ? 'DRAFT' : 'HOLD') : 'LODGED',
        riskLevel: risk.level,
        elements: JSON.stringify(elements),
        missingElements: JSON.stringify(missing),
        response: JSON.stringify(response),
        lodgedAt: missing.length > 0 ? null : new Date(),
        decidedAt: missing.length > 0 ? null : new Date(),
        createdBy: caller.username ?? 'system',
      },
    })
    await db.auditLog.create({
      data: {
        userId: caller.username ?? 'system', action: 'PLACI_LODGE', entity: 'PlaciSubmission',
        entityId: sub.id, detail: `${program} ${awbNumber}: ${risk.level} risk, ${response.decision}`,
      },
    })
    await db.messageLog.create({
      data: {
        direction: 'OUT', messageType: programDef.code, standard: 'PLACI',
        channel: 'API', reference: awb.number, awbNumber: awb.number,
        status: blocked ? 'FAILED' : 'SENT', content: JSON.stringify(response).slice(0, 500),
        error: missing.length > 0 ? `Missing: ${missing.join(', ')}` : null,
      },
    })
    return ok({ submission: sub, risk, missing, response }, 201)
  })
}

function periodStamp(): string {
  const d = new Date()
  return `${String(d.getFullYear()).slice(2)}${String(d.getMonth() + 1).padStart(2, '0')}`
}
