// ============================================================
// USER-ACCOUNT DOMAIN · pure helpers shared by the API routes
// (server-side enforcement) and the two creation pages
// (User Accounts staff form / Agent Users page).
//
// Why a pure lib: the zod schemas live inside route files and cannot be
// unit-tested in isolation; these functions are the single source of
// truth for password policy, name composition and role partitioning.
// The UI validators in components/cargo/field-help.tsx mirror the same
// rules (the face advises, THIS lib enforces).
// ============================================================

/**
 * Role partition of the two account pages (user request: the full
 * Cargospot form belongs to airline-side staff — GHA/GSA/Airline — while
 * agent portal accounts get their own simplified page).
 *  - STAFF page roles: the operator-side identities
 *  - AGENT page role : cargo agent / forwarder portal logins
 *  - GUEST           : never creatable from either page (public tracking only)
 */
export const STAFF_ROLES = ['ADMIN', 'AIRLINE_STAFF', 'GHA', 'GSA', 'MANAGEMENT'] as const
export type StaffRole = (typeof STAFF_ROLES)[number]

export function isStaffRole(role: string): role is StaffRole {
  return (STAFF_ROLES as readonly string[]).includes(role)
}

/** UI language options of the account form (Cargospot "Language" select). */
export const USER_LANGUAGES = [
  { value: 'EN', label: 'English' },
  { value: 'UR', label: 'Urdu (اردو)' },
  { value: 'AR', label: 'Arabic (العربية)' },
] as const

/** Cargospot permit scale for duty assignments (0 = observe … 9 = unrestricted). */
export const MAX_DUTY_PERMIT = 9

/**
 * PASSWORD POLICY · admin-configurable (Setting key 'password_policy',
 * edited from Admin → Password Policy · persisted by PUT /api/auth/policy).
 *
 * User spec (G-9): passwords are stored scrypt-hashed and the length is
 * NEVER above 16 characters by default; the ADMIN may retune every knob
 * ("jo bhi wo set kr dy"). The login route additionally reads the lockout
 * thresholds from the same config — ADMIN accounts lock at a stricter
 * threshold than everyone else (per-account, DB-backed, survives restarts).
 */
export interface PasswordPolicyConfig {
  minLength: number
  maxLength: number // default 16 · hard ceiling 72 (scrypt handles any length, the cap is operator choice)
  requireLetter: boolean
  requireDigit: boolean
  requireSpecial: boolean
  expiryDays: number // password age limit · 0 = never (per-account pwdNoExpiration still wins)
  lockoutAttempts: number // failed sign-ins before the account locks (non-admin)
  lockoutMinutes: number
  adminLockoutAttempts: number // ADMIN accounts · stricter (user spec: rate limiting on the admin id)
  adminLockoutMinutes: number
}

/** Setting key under which the live policy JSON is stored (Setting table). */
export const PASSWORD_POLICY_KEY = 'password_policy'

export const DEFAULT_PASSWORD_POLICY: PasswordPolicyConfig = {
  minLength: 8,
  maxLength: 16,
  requireLetter: true,
  requireDigit: true,
  requireSpecial: false,
  expiryDays: 90,
  lockoutAttempts: 8,
  lockoutMinutes: 10,
  adminLockoutAttempts: 3,
  adminLockoutMinutes: 15,
}

/**
 * Validate + clamp an incoming policy object (PUT body or stored JSON).
 * Returns `error` instead of throwing so callers can 422 cleanly.
 */
export function sanitizePolicyConfig(raw: unknown): { config?: PasswordPolicyConfig; error?: string } {
  if (typeof raw !== 'object' || raw === null) return { error: 'Policy must be an object' }
  const r = raw as Record<string, unknown>
  const num = (k: string, lo: number, hi: number, fallback: number): number | string => {
    const v = Number(r[k] ?? fallback)
    if (!Number.isFinite(v) || v < lo || v > hi) return `${k} must be ${lo}–${hi}`
    return Math.round(v)
  }
  const minLength = num('minLength', 4, 72, DEFAULT_PASSWORD_POLICY.minLength)
  const maxLength = num('maxLength', 6, 72, DEFAULT_PASSWORD_POLICY.maxLength)
  const expiryDays = num('expiryDays', 0, 3650, DEFAULT_PASSWORD_POLICY.expiryDays)
  const lockoutAttempts = num('lockoutAttempts', 1, 100, DEFAULT_PASSWORD_POLICY.lockoutAttempts)
  const lockoutMinutes = num('lockoutMinutes', 1, 1440, DEFAULT_PASSWORD_POLICY.lockoutMinutes)
  const adminLockoutAttempts = num('adminLockoutAttempts', 1, 100, DEFAULT_PASSWORD_POLICY.adminLockoutAttempts)
  const adminLockoutMinutes = num('adminLockoutMinutes', 1, 1440, DEFAULT_PASSWORD_POLICY.adminLockoutMinutes)
  for (const v of [minLength, maxLength, expiryDays, lockoutAttempts, lockoutMinutes, adminLockoutAttempts, adminLockoutMinutes]) {
    if (typeof v === 'string') return { error: v }
  }
  if ((maxLength as number) < (minLength as number)) return { error: 'maxLength must be ≥ minLength' }
  const bool = (k: string, fallback: boolean): boolean =>
    typeof r[k] === 'boolean' ? (r[k] as boolean) : fallback
  return {
    config: {
      minLength: minLength as number,
      maxLength: maxLength as number,
      requireLetter: bool('requireLetter', DEFAULT_PASSWORD_POLICY.requireLetter),
      requireDigit: bool('requireDigit', DEFAULT_PASSWORD_POLICY.requireDigit),
      requireSpecial: bool('requireSpecial', DEFAULT_PASSWORD_POLICY.requireSpecial),
      expiryDays: expiryDays as number,
      lockoutAttempts: lockoutAttempts as number,
      lockoutMinutes: lockoutMinutes as number,
      adminLockoutAttempts: adminLockoutAttempts as number,
      adminLockoutMinutes: adminLockoutMinutes as number,
    },
  }
}

/**
 * Pure validator shared by every password set/change path (server routes)
 * and mirrored by the UI forms. Pass the DB-loaded config when enforcing;
 * the default enforces the shipped policy: 8–16 chars, letter + digit,
 * common-password blocklist.
 */
export function passwordPolicy(
  pw: string,
  cfg: PasswordPolicyConfig = DEFAULT_PASSWORD_POLICY,
): { ok: boolean; msg?: string } {
  if (pw.length < cfg.minLength) return { ok: false, msg: `Password must be at least ${cfg.minLength} characters` }
  if (pw.length > cfg.maxLength) {
    return { ok: false, msg: `Password must not exceed ${cfg.maxLength} characters` }
  }
  if (cfg.requireLetter && !/[A-Za-z]/.test(pw)) {
    return { ok: false, msg: 'Password must contain at least one letter' }
  }
  if (cfg.requireDigit && !/[0-9]/.test(pw)) {
    return { ok: false, msg: 'Password must contain at least one digit' }
  }
  if (cfg.requireSpecial && !/[^A-Za-z0-9]/.test(pw)) {
    return { ok: false, msg: 'Password must contain at least one special character' }
  }
  if (/^(?:password|12345678|qwertyui)/i.test(pw)) {
    return { ok: false, msg: 'That password is on the common-password blocklist' }
  }
  return { ok: true }
}

/** Human one-liner for form hints (login page · change-password dialog). */
export function policyHint(cfg: PasswordPolicyConfig): string {
  const parts = [`${cfg.minLength}–${cfg.maxLength} chars`]
  if (cfg.requireLetter) parts.push('letters')
  if (cfg.requireDigit) parts.push('digits')
  if (cfg.requireSpecial) parts.push('special char')
  return parts.join(' · ')
}

/** Default password validity window (days) when "No Pwd Expiration" is
 * unchecked. Admin password policy may pass a different value to
 * pwdExpired(); this constant is the shared default (single source of truth). */
export const PWD_TTL_DAYS = 90

export function pwdExpired(pwdSetAt: Date | null | undefined, noExpiration: boolean, days = PWD_TTL_DAYS): boolean {
  if (!pwdSetAt || noExpiration) return false
  if (days <= 0) return false
  return Date.now() - new Date(pwdSetAt).getTime() > days * 24 * 3600 * 1000
}

/**
 * Display-name composer · Cargospot stores Last / First / Middle-Initial
 * separately but every list in this system renders a single `name`.
 * "Raza, Ahmed K." — middle initial keeps the dot only when present.
 */
export function composeName(lastName: string, firstName: string, middleInitial?: string | null): string {
  const last = lastName.trim()
  const first = firstName.trim()
  const mi = (middleInitial ?? '').trim().replace(/\.$/, '').toUpperCase()
  const head = `${last}, ${first}`
  return mi ? `${head} ${mi}.` : head
}

/** Username normaliser · lowercase, strip spaces (the rule the face shows). */
export function normalizeUsername(v: string): string {
  return v.toLowerCase().replace(/\s+/g, '')
}

/**
 * Landing-module whitelist · the account form "Module" select may only
 * point at module ids that actually exist in the navigation. Kept as a
 * plain list here (client-safe; no import of the UI registry) and kept
 * in sync with MODULE_ACCESS keys — validated server-side on create.
 */
export const LANDING_MODULES = [
  'dashboard', 'tracking', 'bookings', 'awb', 'acceptance', 'stock', 'flights',
  'aircraft', 'ops', 'ulds', 'uld-assignment', 'rates', 'billing', 'compliance',
  'messaging', 'reports', 'admin', 'user-accounts', 'agent-users',
] as const

export function isLandingModule(v: string): boolean {
  return (LANDING_MODULES as readonly string[]).includes(v)
}

/** Station code guard (IATA 3 letters, uppercase) for the station list box. */
export function isStationCode(v: string): boolean {
  return /^[A-Z]{3}$/.test(v)
}
