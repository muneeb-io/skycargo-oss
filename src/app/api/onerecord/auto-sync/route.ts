import { z } from 'zod'
import { db } from '@/lib/db'
import { handler, ok, authorize } from '@/lib/api'
import {
  getAutoSyncConfig,
  setAutoSyncConfig,
  runAutoSyncCatchUp,
  INTERVAL_CHOICES,
} from '@/lib/cargo/autosync'

/**
 * ONE Record AUTO-SYNC control plane (the missing "auto" next to the
 * manual sync box in the ONE Record console).
 *
 * GET  /api/onerecord/auto-sync · current config + last run result
 *      (staff+ readable · same gate as the ONE Record object index).
 * PUT  /api/onerecord/auto-sync · toggle ON/OFF and/or set the interval
 *      (ADMIN only · 'settings.manage' · audit-logged, same policy as
 *      protocol_mode).
 * POST /api/onerecord/auto-sync · run one catch-up pass NOW ("Run now").
 *      Idempotent: missing AWBs are synced, changed AWBs re-versioned.
 *
 * The scheduled worker itself lives server-side (src/instrumentation.ts
 * → src/lib/cargo/autosync.ts) and re-reads config every tick, so PUT
 * takes effect at runtime without a restart.
 */

export async function GET(req: Request) {
  return handler(async () => {
    authorize(req, 'awb.read')
    const cfg = await getAutoSyncConfig()
    return ok({ autoSync: cfg, intervalChoices: INTERVAL_CHOICES })
  })
}

const putSchema = z.object({
  enabled: z.boolean(),
  intervalMin: z.number().int().optional(),
})

export async function PUT(req: Request) {
  return handler(async () => {
    // 'settings.manage' is carried by ADMIN's '*' only · server-side RBAC
    const caller = authorize(req, 'settings.manage')
    const body = putSchema.parse(await req.json())
    if (body.intervalMin !== undefined && !(INTERVAL_CHOICES as readonly number[]).includes(body.intervalMin)) {
      return ok({ error: `intervalMin must be one of ${INTERVAL_CHOICES.join(', ')}` }, 422)
    }
    const before = await getAutoSyncConfig()
    await setAutoSyncConfig(body.enabled, body.intervalMin, caller.username ?? 'admin')
    await db.auditLog.create({
      data: {
        userId: caller.username ?? 'admin',
        action: 'SETTINGS.ONERECORD_AUTO_SYNC',
        entity: 'Setting',
        entityId: 'onr_auto_sync',
        detail: JSON.stringify({
          before: { enabled: before.enabled, intervalMin: before.intervalMin },
          after: { enabled: body.enabled, intervalMin: body.intervalMin ?? before.intervalMin },
        }),
      },
    })
    const cfg = await getAutoSyncConfig()
    return ok({ autoSync: cfg })
  })
}

/** Manual "Run now" · same permission as POST /api/onerecord (awb.read). */
export async function POST(req: Request) {
  return handler(async () => {
    const caller = authorize(req, 'awb.read')
    const result = await runAutoSyncCatchUp(caller.username ?? 'manual')
    return ok({ result })
  })
}
