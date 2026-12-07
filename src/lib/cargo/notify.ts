import { db } from '@/lib/db'

/**
 * SHIPPER / CONSIGNEE EMAIL NOTIFICATION
 * ("email notification ka option do shipper consignee main jo email
 *   hoti us per status jana chiay")
 *
 * Every FSU shipment event can queue a notification to the shipper and
 * the consignee of the AWB. Transport is pluggable: in this open-source
 * build the default transport LOGS the message and marks it SENT — an
 * SMTP/SES adapter only needs to implement `sendEmail`. Queued mails
 * live in EmailNotification so the outbox screen can retry or audit.
 */

export type RecipientType = 'SHIPPER' | 'CONSIGNEE' | 'AGENT' | 'OTHER'

export interface SendEmailInput {
  to: string
  subject: string
  body: string
  awbNumber?: string | null
  recipientType?: RecipientType
  eventStatus?: string | null
  templateCode?: string | null
}

export interface EmailTransport {
  (mail: SendEmailInput): Promise<void>
}

/** Default transport: log + success (SMTP adapter plugs in here via env). */
export const defaultTransport: EmailTransport = async (mail) => {
  const safe = (s: string) => s.replace(/[\r\n\t]+/g, ' ') // log-injection guard (CodeQL #5)
  console.log(`[email] → ${safe(mail.to)} · ${safe(mail.subject)} (${mail.awbNumber ?? 'n/a'})`)
}

const isEmail = (v: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)

/** FSU code → operator-English status line used in the mail body. */
const STATUS_TEXT: Record<string, string> = {
  BKD: 'Booked',
  FOH: 'Freight on hand — received at origin terminal',
  RCS: 'Accepted for carriage — security screened, documents OK',
  MAN: 'Manifested on flight',
  DEP: 'Departed from origin',
  RCF: 'Received at destination',
  ARR: 'Arrived at destination',
  NFD: 'Not found / notified — awaiting collection',
  OFLD: 'Offloaded — rescheduled',
  DLV: 'Delivered to consignee',
  CAN: 'Cancelled',
  CCA: 'Charges correction advice issued',
}

export function statusText(status: string): string {
  return STATUS_TEXT[status.toUpperCase()] ?? status
}

export function buildStatusSubject(awbNumber: string, status: string, flightNo?: string | null): string {
  const base = `Shipment ${awbNumber} — ${statusText(status)}`
  return flightNo ? `${base} (${flightNo})` : base
}

export function buildStatusBody(input: {
  awbNumber: string
  status: string
  recipient: string // "Shipper" | "Consignee"
  origin?: string
  destination?: string
  pieces?: number
  weightKg?: number
  flightNo?: string | null
  station?: string
  extra?: string
}): string {
  const lines = [
    `Dear ${input.recipient},`,
    '',
    `Shipment status update for Air Waybill ${input.awbNumber}:`,
    '',
    `  Status   : ${statusText(input.status)} (${input.status.toUpperCase()})`,
    input.flightNo ? `  Flight   : ${input.flightNo}` : null,
    input.origin && input.destination ? `  Route    : ${input.origin} → ${input.destination}` : null,
    input.pieces != null ? `  Pieces   : ${input.pieces}` : null,
    input.weightKg != null ? `  Weight   : ${input.weightKg} kg` : null,
    input.station ? `  Station  : ${input.station}` : null,
    input.extra ? `  Detail   : ${input.extra}` : null,
    '',
    'You are receiving this because the shipper/consignee notification option',
    'was enabled for this shipment at booking or acceptance.',
    '',
    '— SkyCargo ACMS (automated notification, do not reply)',
  ]
  return lines.filter((l) => l !== null).join('\n')
}

/**
 * Queue + send a notification. Validation: unknown/blank address → row is
 * FAILED with error (auditable), never silently dropped.
 */
export async function sendEmail(mail: SendEmailInput, transport: EmailTransport = defaultTransport): Promise<{ id: string; status: string }> {
  if (!isEmail(mail.to.trim())) {
    const row = await db.emailNotification.create({
      data: {
        to: mail.to.trim() || '(missing address)',
        subject: mail.subject,
        body: mail.body,
        awbNumber: mail.awbNumber ?? null,
        recipientType: mail.recipientType ?? 'OTHER',
        eventStatus: mail.eventStatus ?? null,
        templateCode: mail.templateCode ?? null,
        status: 'FAILED',
        error: 'invalid email address',
      },
    })
    return { id: row.id, status: 'FAILED' }
  }
  const row = await db.emailNotification.create({
    data: {
      to: mail.to.trim(),
      subject: mail.subject,
      body: mail.body,
      awbNumber: mail.awbNumber ?? null,
      recipientType: mail.recipientType ?? 'OTHER',
      eventStatus: mail.eventStatus ?? null,
      templateCode: mail.templateCode ?? null,
      status: 'QUEUED',
    },
  })
  try {
    await transport(mail)
    await db.emailNotification.update({ where: { id: row.id }, data: { status: 'SENT', sentAt: new Date() } })
    return { id: row.id, status: 'SENT' }
  } catch (err) {
    await db.emailNotification.update({ where: { id: row.id }, data: { status: 'FAILED', error: err instanceof Error ? err.message : String(err) } })
    return { id: row.id, status: 'FAILED' }
  }
}

/**
 * Queue shipper/consignee mails for an AWB after a status event.
 * Called from every route that writes a ShipmentEvent (acceptance,
 * status endpoint, delivery release, …). Never throws: mail must not
 * fail the operational transaction.
 */
export async function queueStatusEmails(input: {
  awbNumber: string
  status: string
  shipperEmail?: string | null
  consigneeEmail?: string | null
  notifyShipper?: boolean
  notifyConsignee?: boolean
  origin?: string
  destination?: string
  pieces?: number
  weightKg?: number
  flightNo?: string | null
  station?: string
  extra?: string
}): Promise<{ queued: number; results: Array<{ to: string; type: string; status: string }> }> {
  const results: Array<{ to: string; type: string; status: string }> = []
  if (input.notifyShipper && input.shipperEmail) {
    const r = await sendEmail({
      to: input.shipperEmail,
      subject: buildStatusSubject(input.awbNumber, input.status, input.flightNo),
      body: buildStatusBody({ ...input, recipient: 'Shipper' }),
      awbNumber: input.awbNumber,
      recipientType: 'SHIPPER',
      eventStatus: input.status,
      templateCode: 'FSU_STATUS',
    })
    results.push({ to: input.shipperEmail, type: 'SHIPPER', status: r.status })
  }
  if (input.notifyConsignee && input.consigneeEmail) {
    const r = await sendEmail({
      to: input.consigneeEmail,
      subject: buildStatusSubject(input.awbNumber, input.status, input.flightNo),
      body: buildStatusBody({ ...input, recipient: 'Consignee' }),
      awbNumber: input.awbNumber,
      recipientType: 'CONSIGNEE',
      eventStatus: input.status,
      templateCode: 'FSU_STATUS',
    })
    results.push({ to: input.consigneeEmail, type: 'CONSIGNEE', status: r.status })
  }
  return { queued: results.length, results }
}

/** Fire-and-forget wrapper for routes that must not await mail I/O. */
export function queueStatusEmailsAsync(input: Parameters<typeof queueStatusEmails>[0]): void {
  void queueStatusEmails(input).catch((e) => console.error('[email] queue failed', e))
}
