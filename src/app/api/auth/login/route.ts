// ============================================================
// POST /api/auth/login · credential sign-in -> HMAC-signed session
// token (12h). The UI login page (src/app/login/page.tsx) stores the
// token and every subsequent call sends Authorization: Bearer.
//
// RATE LIMITING LAYERS (user spec: "admin id k liay rate limiting"):
//   L1 · username+IP in-memory bucket   8 attempts / 5 min   (single-source flood)
//   L2 · username across ALL IPs        12 attempts / 5 min   (rotating IPs / distributed)
//   L3 · DB-backed ACCOUNT lock         configurable per policy:
//         ADMIN accounts : 3 failed -> locked 15 min (stricter, user spec)
//         everyone else  : 8 failed -> locked 10 min
//       Counters live on the User row (failedLoginCount / lockedUntil),
//       so they survive restarts and cannot be reset by rotating IPs.
// Every failure on an unknown username still pays one scrypt verify
// (decoy hash) — no response-time oracle for username enumeration.
// ============================================================
import { z } from 'zod'
import { db } from '@/lib/db'
import { handler, ok, fail } from '@/lib/api'
import { clientIp } from '@/lib/ip'
import { signToken, verifyPassword, hashPassword } from '@/lib/auth'
import { getPasswordPolicy } from '@/lib/cargo/policy-store'
import { pwdExpired } from '@/lib/cargo/user-account'

/** Lazily-built constant decoy scrypt hash — timing equalizer (R5-P3). */
let decoy: string | null = null
function decoyHash(): string {
  decoy ??= hashPassword('decoy:timing-equalizer')
  return decoy
}

const loginSchema = z.object({
  username: z.string().min(1).max(64),
  password: z.string().min(1).max(128),
})

export async function POST(req: Request) {
  return handler(async () => {
    const { username, password } = loginSchema.parse(await req.json())
    const uname = username.toLowerCase().trim()
    const ip = clientIp(req)
    const { rateLimit } = await import('@/lib/ratelimit')

    // L1 · per username+IP (PENTEST FIX F4: trusted IP, not client-typed XFF)
    if (!rateLimit(`login:${uname}:${ip}`, 8, 300)) {
      return fail('Too many login attempts · try again in a few minutes', 429)
    }
    // L2 · per username regardless of source IP
    if (!rateLimit(`login-user:${uname}`, 12, 300)) {
      return fail('Too many login attempts for this account · try again later', 429)
    }

    const policy = await getPasswordPolicy()
    const user = await db.user.findUnique({ where: { username: uname } })

    // unknown username: burn the same scrypt budget, same generic answer
    if (!user) {
      await verifyPassword(password, decoyHash())
      return fail('Invalid credentials', 401)
    }

    // L3 · persisted account lock (checked BEFORE password work)
    if (user.lockedUntil && user.lockedUntil.getTime() > Date.now()) {
      const mins = Math.ceil((user.lockedUntil.getTime() - Date.now()) / 60_000)
      return fail(
        `Account temporarily locked after repeated failed sign-ins · try again in ${mins} minute${mins === 1 ? '' : 's'}`,
        423,
      )
    }

    const okPassword = !!user.passwordHash && verifyPassword(password, user.passwordHash)
    if (!user.active || !okPassword) {
      // count wrong-password attempts; a correct password on a disabled
      // account is an admin problem, not a brute-force signal
      if (!okPassword) {
        const attempts = user.failedLoginCount + 1
        const isAdmin = user.role === 'ADMIN'
        const threshold = isAdmin ? policy.adminLockoutAttempts : policy.lockoutAttempts
        const lockMins = isAdmin ? policy.adminLockoutMinutes : policy.lockoutMinutes
        const lock = attempts >= threshold
        await db.user.update({
          where: { id: user.id },
          data: {
            failedLoginCount: lock ? 0 : attempts,
            lastFailedLoginAt: new Date(),
            ...(lock ? { lockedUntil: new Date(Date.now() + lockMins * 60_000) } : {}),
          },
        })
        await db.auditLog.create({
          data: {
            userId: user.username,
            action: lock ? 'LOGIN.LOCKED' : 'LOGIN.FAILED',
            entity: 'User',
            entityId: user.id,
            detail: JSON.stringify({ attempts, threshold, isAdmin, ip }),
          },
        })
        if (lock) {
          return fail(
            `Account temporarily locked after ${attempts} failed sign-ins · try again in ${lockMins} minute${lockMins === 1 ? '' : 's'}`,
            423,
          )
        }
      }
      return fail(user.active ? 'Invalid credentials' : 'Account disabled · contact the administrator', 401)
    }

    // success: clear the failure state, refresh last-use, mint the token
    const expired = pwdExpired(user.pwdSetAt, user.pwdNoExpiration, policy.expiryDays)
    await db.user.update({
      where: { id: user.id },
      data: { failedLoginCount: 0, lastFailedLoginAt: null, lockedUntil: null, lastUseAt: new Date() },
    })
    await db.auditLog.create({
      data: {
        userId: user.username,
        action: 'LOGIN.OK',
        entity: 'User',
        entityId: user.id,
        detail: JSON.stringify({ ip, passwordExpired: expired }),
      },
    })

    const token = signToken({
      sub: user.id,
      username: user.username,
      role: user.role as Parameters<typeof signToken>[0]['role'],
      participantId: user.participantId,
      station: user.station,
    })

    return ok({
      token,
      passwordExpired: expired,
      user: {
        id: user.id,
        username: user.username,
        name: user.name,
        role: user.role,
        participantId: user.participantId,
        station: user.station,
        email: user.email,
      },
    })
  })
}
