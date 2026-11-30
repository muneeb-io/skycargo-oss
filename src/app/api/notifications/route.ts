import { z } from 'zod'
import { db } from '@/lib/db'
import { handler, ok, fail, authorize, authorizeRead } from '@/lib/api'
import { sendEmail, buildStatusBody, buildStatusSubject, statusText, type RecipientType } from '@/lib/cargo/notify'

/**
 * EMAIL NOTIFICATION OUTBOX
 * ("email notification ka option do shipper consignee main jo email
 *   hoti us per status jana chiay")
 *
 * GET  /api/notifications            · outbox list (filters: status,
 *                                      recipientType, awbNumber, q) + counters
 * POST /api/notifications            · actions: resend (retry a queued/
 *                                      failed mail), send-all (flush queue),
 *                                      send-test (operator sample mail)
 */

export async function GET(req: Request) {
  return handler(async () => {
    authorizeRead(req, 'awb.read')
    const url = new URL(req.url)
    const status = url.searchParams.get('status')
    const recipientType = url.searchParams.get('recipientType')
    const awbNumber = url.searchParams.get('awbNumber')
    const q = url.searchParams.get('q')?.trim()

    const [mails, counts] = await Promise.all([
      db.emailNotification.findMany({
        where: {
          ...(status && status !== 'ALL' ? { status } : {}),
          ...(recipientType && recipientType !== 'ALL' ? { recipientType } : {}),
          ...(awbNumber ? { awbNumber } : {}),
          ...(q ? { OR: [{ to: { contains: q } }, { subject: { contains: q } }, { awbNumber: { contains: q } }] } : {}),
        },
        orderBy: { createdAt: 'desc' },
        take: 150,
      }),
      db.emailNotification.groupBy({ by: ['status'], _count: true }),
    ])

    const summary = Object.fromEntries(counts.map((c) => [c.status, c._count])) as Record<string, number>
    return ok({ mails, summary: { total: mails.length, ...summary } })
  })
}

const actionSchema = z.object({
  action: z.enum(['resend', 'send-all', 'send-test']),
  id: z.string().optional(), // for resend
  to: z.string().optional(), // for send-test
  awbNumber: z.string().optional(), // for send-test
})

/** POST /api/notifications · outbox actions. */
export async function POST(req: Request) {
  return handler(async () => {
    const caller = authorize(req, 'awb.read')
    const body = actionSchema.parse(await req.json())

    if (body.action === 'resend') {
      if (!body.id) return fail('id is required for resend', 422)
      const mail = await db.emailNotification.findUnique({ where: { id: body.id } })
      if (!mail) return fail('Mail not found', 404)
      if (mail.status === 'SENT') return fail('Mail already sent', 409)
      const result = await sendEmail({
        to: mail.to,
        subject: mail.subject,
        body: mail.body,
        awbNumber: mail.awbNumber,
        recipientType: mail.recipientType as RecipientType,
        eventStatus: mail.eventStatus,
        templateCode: mail.templateCode,
      })
      await db.emailNotification.update({ where: { id: mail.id }, data: { status: 'FAILED', error: null } }).catch(() => {})
      // mark the old attempt superseded so the outbox shows one live row
      if (result.status === 'SENT') {
        await db.emailNotification.update({ where: { id: mail.id }, data: { status: 'SENT', error: `resent by ${caller.username}` } })
      }
      return ok({ result })
    }

    if (body.action === 'send-all') {
      const queued = await db.emailNotification.findMany({ where: { status: 'QUEUED' }, take: 200 })
      let sent = 0
      for (const mail of queued) {
        const result = await sendEmail({
          to: mail.to,
          subject: mail.subject,
          body: mail.body,
          awbNumber: mail.awbNumber,
          recipientType: mail.recipientType as RecipientType,
          eventStatus: mail.eventStatus,
          templateCode: mail.templateCode,
        })
        if (result.status === 'SENT') {
          sent += 1
          await db.emailNotification.update({ where: { id: mail.id }, data: { status: 'SENT' } })
        }
      }
      return ok({ flushed: queued.length, sent })
    }

    // send-test: operator sample for an AWB (uses live shipper/consignee data when present)
    const awbNumber = body.awbNumber
    const to = body.to?.trim()
    if (!to) return fail('to is required for send-test', 422)
    const awb = awbNumber ? await db.awb.findUnique({ where: { number: awbNumber } }) : null
    const result = await sendEmail({
      to,
      subject: awb ? buildStatusSubject(awb.number, awb.status) : 'ACMS notification test',
      body: awb
        ? buildStatusBody({ awbNumber: awb.number, status: awb.status, recipient: 'Shipper', origin: awb.origin, destination: awb.destination, pieces: awb.pieces, weightKg: awb.grossWeightKg, extra: 'TEST message — confirms the notification path for this shipment.' })
        : `ACMS notification test at ${new Date().toISOString()}\n\nStatus pipeline works: ${statusText('RCS')} is an example mapping.`,
      awbNumber: awb?.number ?? null,
      recipientType: 'OTHER',
      eventStatus: awb?.status ?? null,
      templateCode: 'TEST',
    })
    return ok({ result })
  })
}
