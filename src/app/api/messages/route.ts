import { z } from 'zod'
import { db } from '@/lib/db'
import { handler, ok, authorizeRead, fail } from '@/lib/api'
import { detectMessageType } from '@/lib/cargo/cimp'
import { parseSsim } from '@/lib/cargo/ssim-parser'

/** GET /api/messages · C-IMP message log (filter: direction, messageType, awbNumber). */
export async function GET(req: Request) {
  return handler(async () => {
    const url = new URL(req.url)
    const direction = url.searchParams.get('direction')
    const messageType = url.searchParams.get('messageType')
    const awbNumber = url.searchParams.get('awbNumber')

    // PERMISSION MODEL: the full switchboard (all traffic, no AWB filter) is
    // message.read · messaging module territory. A per-AWB history ("Show
    // Msgs" on Export Acceptance) is AWB documentation · awb.read suffices,
    // scoped: AGENT callers only see messages of AWBs their participant filed.
    if (!awbNumber) authorizeRead(req, 'message.read')
    else {
      const caller = authorizeRead(req, 'awb.read')
      if (caller.role === 'AGENT' && !caller.participantId) {
        return fail('Forbidden: agent account has no participant linked', 403)
      }
      if (caller.role === 'AGENT') {
        const awb = await db.awb.findUnique({ where: { number: awbNumber }, select: { agentId: true } })
        if (awb && awb.agentId !== caller.participantId) {
          return fail('Forbidden: agents can only view messages of AWBs filed by their own participant', 403)
        }
      }
    }

    const messages = await db.messageLog.findMany({
      where: {
        ...(direction ? { direction } : {}),
        ...(messageType ? { messageType } : {}),
        // per-AWB message history ("Show Msgs" on the acceptance screen)
        ...(awbNumber ? { awbNumber } : {}),
      },
      orderBy: { createdAt: 'desc' },
      take: 100,
    })
    // notifications/templates are messaging-module content · only load them
    // for switchboard readers (per-AWB history responses stay AWB-scoped)
    if (!awbNumber) {
      const notifications = await db.emailNotification.findMany({ orderBy: { createdAt: 'desc' }, take: 30 })
      const templates = await db.notificationTemplate.findMany({ orderBy: { code: 'asc' } })
      return ok({ messages, notifications, templates })
    }
    return ok({ messages })
  })
}

const inboundSchema = z.object({
  content: z.string().min(5).max(20_000),
  channel: z.string().max(32).default('SITA'),
})

/**
 * POST /api/messages · inbound message switchboard.
 * Detects the C-IMP/SSIM type and routes it:
 *  - SSM/ASM  -> schedule ingestion
 *  - FSU      -> status update application (best effort)
 *  - others   -> logged for manual processing
 */
export async function POST(req: Request) {
  return handler(async () => {
    // inbound switchboard: in production this is the SITA Type-B gateway.
    // If GATEWAY_TOKEN is configured, the peer must present it.
    const gwToken = process.env.GATEWAY_TOKEN
    if (gwToken && req.headers.get('x-gateway-token') !== gwToken) {
      return fail('Gateway authentication failed', 401)
    }
    const raw = await req.text()
    if (raw.length > 50_000) return fail('Message payload too large (max ~50KB)', 413) // P-14
    const body = inboundSchema.parse(JSON.parse(raw))
    const type = detectMessageType(body.content)

    const base = {
      direction: 'IN' as const,
      messageType: type === 'UNKNOWN' ? 'UNPARSED' : type,
      standard: type === 'SSM' || type === 'ASM' ? 'SSIM' : 'CIMP',
      channel: body.channel,
      content: body.content.slice(0, 4000),
    }

    if (type === 'SSM' || type === 'ASM') {
      const parsed = parseSsim(body.content)
      let schedulesCreated = 0
      let flightsCreated = 0
      for (const s of parsed.schedules) {
        const existing = await db.schedule.findFirst({ where: { flightNo: s.flightNo, validFrom: s.validFrom } })
        if (!existing) {
          await db.schedule.create({
            data: {
              flightNo: s.flightNo, origin: s.origin, destination: s.destination,
              daysOfWeek: s.daysOfWeek, stdTime: s.stdTime, staTime: s.staTime,
              aircraftTypeCode: s.aircraftTypeCode, validFrom: s.validFrom, validTo: s.validTo,
            },
          })
          schedulesCreated += 1
        }
      }
      const msg = await db.messageLog.create({
        data: { ...base, status: parsed.errors.length ? 'FAILED' : 'PROCESSED', error: parsed.errors.join(' | ').slice(0, 400) || null },
      })
      return ok({ messageType: type, messageId: msg.id, schedulesCreated, flightsCreated, parseErrors: parsed.errors }, 201)
    }

    if (type === 'FSU') {
      // best-effort FSU application: find "3XXX/<serial(7)><prefix(3)><cd(1)>" line
      const m = body.content.match(/3([A-Z]{3})\/(\d{7})(\d{3})(\d)/)
      if (m) {
        const status = m[1]
        const serial = m[2]
        const prefix = m[3]
        const awbNumber = `${prefix}-${serial}${m[4]}`
        const awb = await db.awb.findUnique({ where: { number: awbNumber } })
        const msg = await db.messageLog.create({
          data: { ...base, status: awb ? 'PROCESSED' : 'FAILED', reference: awbNumber, awbNumber, error: awb ? null : `AWB ${awbNumber} not found` },
        })
        return ok({ messageType: type, messageId: msg.id, awbNumber, recognizedStatus: status, awbFound: !!awb, note: 'Apply via POST /api/awb/{number}/status' }, 201)
      }
      const msg = await db.messageLog.create({ data: { ...base, status: 'FAILED', error: 'FSU payload line 3 not recognized' } })
      return ok({ messageType: type, messageId: msg.id, parseErrors: ['FSU payload not recognized'] }, 201)
    }

    const msg = await db.messageLog.create({ data: { ...base, status: 'RECEIVED' } })
    return ok({ messageType: type, messageId: msg.id, note: 'Logged for manual processing' }, 201)
  })
}
