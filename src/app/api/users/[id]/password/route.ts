import { z } from 'zod'
import { db } from '@/lib/db'
import { handler, ok, authorize, AppError } from '@/lib/api'
import { auditLog } from '@/lib/audit'
import { hashPassword } from '@/lib/auth'
import { getPasswordPolicy } from '@/lib/cargo/policy-store'
import { passwordPolicy } from '@/lib/cargo/user-account'

/**
 * PASSWORD ADMIN · "Set new password" / "Clear Password" / "No Pwd
 * Expiration" block of the Cargospot user form, split into its own
 * endpoint so the profile PATCH and the credential change can never be
 * smuggled through one request.
 *
 * POST /api/users/[id]/password
 *   { action: 'set',   newPassword, retype, noExpiration? }
 *   { action: 'clear' }
 *   { action: 'policy', noExpiration }        · toggle expiry only
 *
 * Gates:
 *   - 'user.manage' (ADMIN) — same gate as account creation; a stolen
 *     staff/GHA/agent token must not be able to reset anyone's credential
 *   - self-protection: the admin MAY reset their own password but MAY NOT
 *     clear it (a login without password = account that cannot sign in;
 *     doing that to yourself with no other admin would lock the system)
 * Audit trail: PASSWORD.SET / PASSWORD.CLEAR / PASSWORD.POLICY — the
 * secret itself NEVER enters the log (only length + policy outcome).
 */
const bodySchema = z.object({
  action: z.enum(['set', 'clear', 'policy']),
  newPassword: z.string().optional(),
  retype: z.string().optional(),
  noExpiration: z.boolean().optional(),
})

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  return handler(async () => {
    const caller = authorize(req, 'user.manage')
    const { id } = await params
    const body = bodySchema.parse(await req.json())

    const target = await db.user.findUnique({ where: { id }, select: { id: true, username: true, active: true } })
    if (!target) throw new AppError('User not found', 404)

    const self = caller.username === target.username

    if (body.action === 'clear') {
      if (self) throw new AppError('You cannot clear your own password — you would be unable to sign back in', 422)
      await db.user.update({
        where: { id },
        data: { passwordHash: '', pwdSetAt: null },
      })
      await auditLog(caller, 'PASSWORD.CLEAR', 'User', target.username)
      return ok({ cleared: true })
    }

    if (body.action === 'policy') {
      if (body.noExpiration === undefined) throw new AppError('noExpiration flag required for policy action', 422)
      await db.user.update({ where: { id }, data: { pwdNoExpiration: body.noExpiration } })
      await auditLog(caller, 'PASSWORD.POLICY', 'User', target.username, { noExpiration: body.noExpiration })
      return ok({ noExpiration: body.noExpiration })
    }

    // ---- action === 'set' ----
    if (!body.newPassword) throw new AppError('New password is required', 422)
    if (body.retype !== undefined && body.retype !== body.newPassword) {
      throw new AppError('Retyped password does not match', 422)
    }
    const pol = passwordPolicy(body.newPassword, await getPasswordPolicy())
    if (!pol.ok) throw new AppError(pol.msg ?? 'Weak password', 422)

    await db.user.update({
      where: { id },
      data: {
        passwordHash: hashPassword(body.newPassword),
        pwdSetAt: new Date(),
        ...(body.noExpiration !== undefined ? { pwdNoExpiration: body.noExpiration } : {}),
      },
    })
    // detail records only the policy outcome — never the secret
    await auditLog(caller, 'PASSWORD.SET', 'User', target.username, {
      length: body.newPassword.length,
      noExpiration: body.noExpiration ?? null,
      self,
    })
    return ok({ set: true })
  })
}
