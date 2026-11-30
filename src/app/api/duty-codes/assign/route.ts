// ============================================================
// DUTY CODES · assignment to operators (the Operator Code "Duty Code
// table" in Cargospot terms)
//
// Authority (Admin Guide DUTY_CODE_CTRL semantics, implemented in
// canGrantDuty()):
//   · ADMIN grants anything (SUPER_/GLOBAL analogue)
//   · a holder of DUTY_CODE_CTRL permit N grants permits ≤ N
//     (permit 0 = read-only → grants nothing)
//   · superOnly codes (trailing '_', e.g. HIST_AWB_) additionally require
//     ADMIN or the ADMIN_ duty at permit ≥ 5 ("can only be given by a
//     user with SUPER_ access rights")
//   · non-ADMIN grantors may never touch ADMIN-role users (no self- or
//     peer-escalation into the superuser tier)
// The code must exist ACTIVE in the catalog — nobody can invent duties.
// ============================================================
import { z } from 'zod'
import { db } from '@/lib/db'
import { handler, ok, authorizeRead, AppError } from '@/lib/api'
import { getCaller } from '@/lib/auth'
import { auditLog } from '@/lib/audit'
import { requireDuty, canGrantDuty, resolveUserDuties, holdsSuperDuty, MAX_PERMIT } from '@/lib/cargo/duty'

const assignSchema = z.object({
  userId: z.string().min(1).max(64),
  code: z.string().min(1).max(40),
  permit: z.number().int().min(0).max(MAX_PERMIT).default(0),
})

/** GET /api/duty-codes/assign?userId=... · effective duties (expanded). */
export async function GET(req: Request) {
  return handler(async () => {
    authorizeRead(req, 'user.read')
    const userId = new URL(req.url).searchParams.get('userId')
    if (!userId) throw new AppError('userId query parameter is required', 422)
    const user = await db.user.findUnique({ where: { id: userId }, select: { id: true, username: true, name: true, role: true, active: true } })
    if (!user) throw new AppError('User not found', 404)
    const duties = await resolveUserDuties(userId)
    return ok({ user, duties })
  })
}

/** POST /api/duty-codes/assign · grant {userId, code, permit}. */
export async function POST(req: Request) {
  return handler(async () => {
    const caller = getCaller(req)
    const body = assignSchema.parse(await req.json())
    const isAdmin = caller.role === 'ADMIN'

    // granter authority — duty-gated, with the granter's own permit captured
    let granterPermit = MAX_PERMIT
    let hasSuper = false
    if (!isAdmin) {
      const duties = await requireDuty(caller, 'DUTY_CODE_CTRL', 1)
      granterPermit = duties.find((d) => d.code === 'DUTY_CODE_CTRL')?.permit ?? 0
      hasSuper = await holdsSuperDuty(caller.username ?? '')
    }

    const target = await db.user.findUnique({ where: { id: body.userId }, select: { id: true, username: true, role: true, active: true } })
    if (!target) throw new AppError('User not found', 404)
    if (!target.active) throw new AppError('Cannot assign duties to a deactivated user', 409)
    if (!isAdmin && target.role === 'ADMIN') {
      throw new AppError('Only an ADMIN may assign duties to an ADMIN user', 403)
    }

    const catalog = await db.dutyCode.findUnique({ where: { code: body.code } })
    if (!catalog || !catalog.active) throw new AppError(`Duty code ${body.code} is not in the active catalog`, 422)

    if (!canGrantDuty(granterPermit, body.permit, { superOnly: catalog.superOnly }, { isAdmin, hasSuperDuty: hasSuper })) {
      if (catalog.superOnly && !isAdmin && !hasSuper) {
        throw new AppError(`${body.code} ends with an underscore · only SUPER_ authority (ADMIN or ADMIN_ duty ≥ 5) may grant it`, 403)
      }
      throw new AppError(
        `Your DUTY_CODE_CTRL permit (${granterPermit}) may only grant permit levels ≤ ${granterPermit} · requested ${body.permit}`,
        403,
      )
    }

    const grant = await db.userDuty.upsert({
      where: { userId_code: { userId: body.userId, code: body.code } },
      create: { userId: body.userId, code: body.code, permit: body.permit, grantedBy: caller.username ?? 'system' },
      update: { permit: body.permit, grantedBy: caller.username ?? 'system' },
    })
    await auditLog(caller, 'DUTYCODE.GRANT', 'User', target.username, { code: body.code, permit: body.permit })
    return ok({ grant }, 201)
  })
}

/** DELETE /api/duty-codes/assign?userId=...&code=... · revoke one duty. */
export async function DELETE(req: Request) {
  return handler(async () => {
    const caller = getCaller(req)
    const url = new URL(req.url)
    const userId = url.searchParams.get('userId')
    const code = url.searchParams.get('code')
    if (!userId || !code) throw new AppError('userId and code query parameters are required', 422)
    const isAdmin = caller.role === 'ADMIN'
    if (!isAdmin) {
      await requireDuty(caller, 'DUTY_CODE_CTRL', 1)
      const target = await db.user.findUnique({ where: { id: userId }, select: { role: true } })
      if (!target) throw new AppError('User not found', 404)
      if (target.role === 'ADMIN') throw new AppError('Only an ADMIN may revoke duties from an ADMIN user', 403)
    }
    const gone = await db.userDuty.deleteMany({ where: { userId, code } })
    if (gone.count === 0) throw new AppError('That duty assignment does not exist', 404)
    await auditLog(caller, 'DUTYCODE.REVOKE', 'User', userId, { code })
    return ok({ userId, code, revoked: true })
  })
}
