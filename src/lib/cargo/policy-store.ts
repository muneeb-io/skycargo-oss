// ============================================================
// PASSWORD POLICY STORE · server-side accessor for the
// admin-configurable policy persisted in the Setting table
// (key 'password_policy'). Every password set/change/check path
// loads through here so a policy change takes effect immediately
// without a redeploy. Falls back to the shipped defaults when the
// row is absent or malformed (fail-safe, never fail-open).
// ============================================================
import { db } from '@/lib/db'
import {
  DEFAULT_PASSWORD_POLICY,
  PASSWORD_POLICY_KEY,
  sanitizePolicyConfig,
  type PasswordPolicyConfig,
} from '@/lib/cargo/user-account'

export async function getPasswordPolicy(): Promise<PasswordPolicyConfig> {
  try {
    const row = await db.setting.findUnique({ where: { key: PASSWORD_POLICY_KEY } })
    if (!row) return DEFAULT_PASSWORD_POLICY
    // the Setting table stores the policy as a JSON STRING · parse before
    // validating (a raw string would fail the object check and silently
    // fall back to the shipped defaults — caught in live testing)
    let parsed: unknown = row.value
    if (typeof parsed === 'string') {
      try {
        parsed = JSON.parse(parsed)
      } catch {
        return DEFAULT_PASSWORD_POLICY
      }
    }
    const { config } = sanitizePolicyConfig(parsed)
    if (!config) console.error('[policy-store] stored policy malformed · using defaults')
    return config ?? DEFAULT_PASSWORD_POLICY
  } catch (e) {
    console.error('[policy-store] read failed · using defaults:', e instanceof Error ? e.message : e)
    return DEFAULT_PASSWORD_POLICY
  }
}

export async function savePasswordPolicy(config: PasswordPolicyConfig, updatedBy: string): Promise<void> {
  await db.setting.upsert({
    where: { key: PASSWORD_POLICY_KEY },
    create: { key: PASSWORD_POLICY_KEY, value: JSON.stringify(config), updatedBy },
    update: { value: JSON.stringify(config), updatedBy },
  })
}
