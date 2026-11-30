// ============================================================
// Audit helper · one call per mutation, append-only trail.
// Wraps db.auditLog.create; the DB-side trigger makes rows
// immutable (see aircargo backend for the same pattern).
// Kept tiny so routes stay readable; never throws · an audit
// failure must not break the business mutation AFTER it happened.
// ============================================================
import { db } from '@/lib/db'

interface AuditActor {
  username?: string | null
  role?: string | null
}

export async function auditLog(
  actor: AuditActor,
  action: string,
  entity: string,
  entityId: string | null | undefined,
  detail?: unknown,
): Promise<void> {
  try {
    await db.auditLog.create({
      data: {
        userId: actor.username ?? actor.role ?? 'system',
        action,
        entity,
        entityId: entityId ?? null,
        detail: detail === undefined ? null : JSON.stringify(detail),
      },
    })
  } catch (e) {
    // audit is best-effort on the website tier; log for ops, never block
    console.error('[audit] failed to record', action, e)
  }
}
