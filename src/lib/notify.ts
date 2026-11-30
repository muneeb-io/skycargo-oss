import { db } from '@/lib/db'

/**
 * Notification service · outbox pattern.
 * Renders a NotificationTemplate and queues an EmailNotification row.
 * A production deployment adds a worker that flushes the outbox via SMTP/API.
 */
export async function queueNotification(
  templateCode: string,
  to: string,
  variables: Record<string, string>,
): Promise<boolean> {
  const template = await db.notificationTemplate.findUnique({ where: { code: templateCode } })
  if (!template || !template.active || !to) return false

  let subject = template.subject
  let body = template.body
  for (const [key, value] of Object.entries(variables)) {
    subject = subject.replaceAll(`{{${key}}}`, value)
    body = body.replaceAll(`{{${key}}}`, value)
  }
  // strip unmatched placeholders
  subject = subject.replace(/{{[a-zA-Z]+}}/g, '-').replace(/ {2}/g, ' ')
  body = body.replace(/{{[a-zA-Z]+}}/g, '-')

  await db.emailNotification.create({
    data: { to, subject, body, templateCode, status: 'QUEUED' },
  })
  return true
}
