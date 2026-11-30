// ============================================================
// POST /api/auth/change-password · SELF-SERVICE password change.
//
// Body: { currentPassword, newPassword, retype }
// Gates:
//   · caller must be a signed-in user (Bearer token from /api/auth/login)
//   · currentPassword must verify against the stored scrypt hash (401 otherwise)
//   · newPassword must satisfy the ADMIN-configurable policy
//     (default: 8–16 chars, letter + digit · user spec: length never > 16)
//   · 5 attempts / 5 min rate limit per account
// Audit trail: PASSWORD.SELF_CHANGE (length only — never the secret).
// Used by the login page's "password expired" flow and the header
// "Change password" dialog.
// ============================================================
import { z } from 'zod'
import { db } from '@/lib/db'
import { handler, ok, AppError } from '@/lib/api'
import { getCaller, hashPassword, verifyPassword } from '@/lib/auth'
import { clientIp } from '@/lib/ip'
import { getPasswordPolicy } from '@/lib/cargo/policy-store'
import { passwordPolicy } from '@/lib/cargo/user-account'

const bodySchema = z.object({
  currentPassword: z.string().min(1).max(128),
  newPassword: z.string().min(1).max(128),
  retype: z.string().min(1).max(128),
})

export async function POST(req: Request) {
  return handler(async () => {
    const caller = getCaller(req)
    if (caller.role === 'GUEST' || !caller.username) {
      throw new AppError('Authentication required · sign in first', 401)
    }
    const { rateLimit } = await import('@/lib/ratelimit')
    if (!rateLimit(`pwchange:${caller.username}:${clientIp(req)}`, 5, 300)) {
      throw new AppError('Too many password changes · try again in a few minutes', 429)
    }

    const body = bodySchema.parse(await req.json())
    if (body.retype !== body.newPassword) throw new AppError('Retyped password does not match', 422)

    const user = await db.user.findUnique({ where: { username: caller.username } })
    if (!user || !user.active) throw new AppError('Account not found or disabled', 404)
    if (!user.passwordHash) {
      throw new AppError(
        'This account has no password set · ask an administrator to create the credential from the User Accounts screen',
        422,
      )
    }
    if (!verifyPassword(body.currentPassword, user.passwordHash)) {
      throw new AppError('Current password is incorrect', 401)
    }

    const policy = await getPasswordPolicy()
    const check = passwordPolicy(body.newPassword, policy)
    if (!check.ok) throw new AppError(check.msg ?? 'Password does not meet the policy', 422)
    if (verifyPassword(body.newPassword, user.passwordHash)) {
      throw new AppError('New password must differ from the current password', 422)
    }

    await db.user.update({
      where: { id: user.id },
      data: {
        passwordHash: hashPassword(body.newPassword),
        pwdSetAt: new Date(),
        failedLoginCount: 0,
        lockedUntil: null,
      },
    })
    await db.auditLog.create({
      data: {
        userId: caller.username,
        action: 'PASSWORD.SELF_CHANGE',
        entity: 'User',
        entityId: user.id,
        detail: JSON.stringify({ length: body.newPassword.length, ip: clientIp(req) }),
      },
    })
    return ok({ changed: true, policy })
  })
}
