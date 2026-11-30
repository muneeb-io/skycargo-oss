import { z } from 'zod'
import { db } from '@/lib/db'
import { handler, ok, authorize, AppError } from '@/lib/api'
import { getProtocolMode, PROTOCOL_MODES, isValidProtocolMode } from '@/lib/cargo/protocol'

/**
 * GET  /api/settings · runtime system settings (staff+ read).
 * PUT  /api/settings · change a system setting (ADMIN only, audit-logged).
 *
 * protocol_mode decides which outbound cargo protocol carries partner
 * messaging · SITA Type B C-IMP, IATA ONE Record, or both. This is a
 * BACKEND setting by design (spec: open-source operators choose their
 * protocol), so it lives in Admin → Protocol, not in the main menu.
 */

export async function GET(req: Request) {
  return handler(async () => {
    authorize(req, 'user.read') // staff+ may see config; only ADMIN may change
    const protocolMode = await getProtocolMode()
    return ok({
      settings: {
        protocol_mode: protocolMode,
        effect: {
          CIMP: 'Outbound FWB/FHL/FSU/FMA flow over SITA Type B (Cargo-IMP). ONE Record REST API remains available for query partners.',
          ONE_RECORD: 'Business events publish as ONE Record JSON-LD objects (Waybill, Piece, LogisticsEvent); SITA Type B queueing is switched off.',
          BOTH: 'Dual-run for cutover/migration · Cargo-IMP over SITA Type B AND ONE Record publishing stay active together.',
        } as Record<string, string>,
      },
      allowed: PROTOCOL_MODES,
    })
  })
}

const putSchema = z.object({ protocol_mode: z.string() })

export async function PUT(req: Request) {
  return handler(async () => {
    // 'settings.manage' is carried by ADMIN's '*' only · server-side RBAC
    // means a forged demo header / stolen staff token still gets 403.
    const caller = authorize(req, 'settings.manage')
    const body = putSchema.parse(await req.json())
    if (!isValidProtocolMode(body.protocol_mode)) {
      throw new AppError(`Invalid protocol_mode · allowed: ${PROTOCOL_MODES.join(', ')}`, 422)
    }
    const before = await getProtocolMode()
    await db.setting.upsert({
      where: { key: 'protocol_mode' },
      create: { key: 'protocol_mode', value: body.protocol_mode, updatedBy: caller.username ?? 'admin' },
      update: { value: body.protocol_mode, updatedBy: caller.username ?? 'admin' },
    })
    await db.auditLog.create({
      data: {
        userId: caller.username ?? 'admin', action: 'SETTINGS.PROTOCOL_MODE', entity: 'Setting',
        entityId: 'protocol_mode', detail: JSON.stringify({ before, after: body.protocol_mode }),
      },
    })
    return ok({ protocol_mode: body.protocol_mode })
  })
}
