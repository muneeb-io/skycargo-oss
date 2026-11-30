// ============================================================
// PASSWORD POLICY · admin-configurable password & lockout policy.
//
// GET /api/auth/policy
//   Public (safe: only requirement text, no secrets) — the login page
//   and change-password dialogs render the live rules from here.
// PUT /api/auth/policy
//   ADMIN only ('settings.manage') · persists the whole config as the
//   'password_policy' Setting row · audit-logged with before/after.
//   Takes effect on the NEXT password check — no redeploy needed.
// ============================================================
import { z } from 'zod'
import { db } from '@/lib/db'
import { handler, ok, authorize, AppError } from '@/lib/api'
import { getPasswordPolicy, savePasswordPolicy } from '@/lib/cargo/policy-store'
import { PASSWORD_POLICY_KEY, sanitizePolicyConfig, DEFAULT_PASSWORD_POLICY, type PasswordPolicyConfig } from '@/lib/cargo/user-account'

export async function GET() {
  return handler(async () => {
    const config = await getPasswordPolicy()
    return ok({ policy: config, key: PASSWORD_POLICY_KEY, defaults: DEFAULT_PASSWORD_POLICY })
  })
}

const putSchema = z.object({
  minLength: z.number(),
  maxLength: z.number(),
  requireLetter: z.boolean(),
  requireDigit: z.boolean(),
  requireSpecial: z.boolean(),
  expiryDays: z.number(),
  lockoutAttempts: z.number(),
  lockoutMinutes: z.number(),
  adminLockoutAttempts: z.number(),
  adminLockoutMinutes: z.number(),
})

export async function PUT(req: Request) {
  return handler(async () => {
    // carried by ADMIN's '*' permission · a stolen staff/GHA/agent token
    // cannot retune the security policy
    const caller = authorize(req, 'settings.manage')
    const raw = putSchema.parse(await req.json())
    const { config, error } = sanitizePolicyConfig(raw)
    if (!config) throw new AppError(error ?? 'Invalid policy', 422)

    const before: PasswordPolicyConfig = await getPasswordPolicy()
    await savePasswordPolicy(config, caller.username ?? 'admin')
    await db.auditLog.create({
      data: {
        userId: caller.username ?? 'admin',
        action: 'SETTINGS.PASSWORD_POLICY',
        entity: 'Setting',
        entityId: PASSWORD_POLICY_KEY,
        detail: JSON.stringify({ before, after: config }),
      },
    })
    return ok({ policy: config })
  })
}
