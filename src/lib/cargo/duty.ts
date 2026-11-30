// ============================================================
// DUTY-CODE ENGINE · Cargospot-style fine-grained user rights
//
// Reference material (uploaded by the operator):
//   · "All user duty code user rights.xlsx" — the live Champ Cargospot
//     catalog (420+ codes) with prefix semantics and permit-level remarks
//   · CHAMP_CSP_183_Admin_Guide.pdf, Chapter 2 "Managing User Profiles":
//     "Access to different screens, features, and functionalities are
//     controlled by duty codes." Prefixes:
//        _FULL_AWB   screen duty        (underscore prefix)
//        .BOOKING    duty GROUP         (dot prefix, "group duty code")
//        *AWB_...    client-specific    (asterisk prefix)
//        HIST_AWB_   SUPER_-only grant  (trailing underscore)
//     "DUTY_CODE_CTRL permit 1 … not allowed to add/edit a permit
//      higher (2 and above); permit 9 … no restrictions."
//
// Design decisions:
//   1. ROLES STAY. The 6-role RBAC layer (constants.ts) remains the coarse
//      gate for API permissions; duty codes are the fine layer on top for
//      sensitive actions (Cargospot parity). Defense in depth, not a swap.
//   2. ADMIN bypasses duty checks entirely — the SUPER_/GLOBAL analogue.
//   3. Permit levels 0..9 mirror Cargospot exactly; a duty at permit 0 is
//      "view only", higher permits unlock documented powers per code.
//   4. Group expansion is transitive with a cycle guard; the EFFECTIVE
//      permit of a member code is the max(direct, via-groups).
//   5. Catalog is DB-backed so a deployment can import the real xlsx
//      (prisma/data/duty-codes.json seeds the imported catalog).
// ============================================================
import { db } from '@/lib/db'
import { AppError } from '@/lib/api'

export const MAX_PERMIT = 9

/** Cargospot duty-code kinds, derived from the catalog prefix. */
export type DutyKind = 'SCREEN' | 'GROUP' | 'CLIENT' | 'STANDALONE'

export interface DutyCodeMeta {
  kind: DutyKind
  superOnly: boolean
  clientTag: string | null
}

/**
 * Classify one duty code by its prefix (xlsx semantics).
 * Precedence: dot (group) > asterisk (client) > trailing underscore (superOnly).
 */
export function classifyDutyCode(code: string): DutyCodeMeta {
  const c = String(code ?? '')
  if (c.startsWith('.')) return { kind: 'GROUP', superOnly: false, clientTag: null }
  if (c.startsWith('*')) {
    return { kind: 'CLIENT', superOnly: c.endsWith('_'), clientTag: c.slice(1).split('_')[0] || '*' }
  }
  if (c.startsWith('_')) return { kind: 'SCREEN', superOnly: false, clientTag: null }
  if (c.endsWith('_')) return { kind: 'STANDALONE', superOnly: true, clientTag: null }
  return { kind: 'STANDALONE', superOnly: false, clientTag: null }
}

/** Shape guard for any catalog-supplied code (integrity / injection). */
export function validateDutyCodeInput(code: unknown): { ok: true; value: string } | { ok: false; error: string } {
  const c = String(code ?? '').trim()
  if (!c) return { ok: false, error: 'Duty code is required' }
  if (c.length > 40) return { ok: false, error: 'Duty code exceeds 40 characters' }
  if (!/^[A-Za-z0-9_.*-]+$/.test(c)) return { ok: false, error: 'Duty code may only contain A-Z a-z 0-9 _ . * -' }
  if (!/[A-Za-z0-9]/.test(c)) return { ok: false, error: 'Duty code must contain an alphanumeric character' }
  return { ok: true, value: c }
}

// ---------- effective-duty resolution ----------

export interface DutyGrant {
  code: string
  permit: number
}

/** One row of a group's "Contains Duty Codes" table. */
export interface MemberGrant {
  memberCode: string
  permit: number
}

/** groupCode -> member list (as stored in GroupDutyMember). */
export type GroupMembershipMap = Record<string, MemberGrant[]>

/**
 * Expand direct grants through group membership (transitive, cycle-safe).
 * A member that is itself a group expands further; leaf member codes take
 * the permit recorded ON THE MEMBERSHIP ROW (not the chain permit), which
// matches Cargospot where each group row documents the member's permit.
 */
export function expandDuties(direct: DutyGrant[], groups: GroupMembershipMap): DutyGrant[] {
  const effective = new Map<string, number>()
  const add = (code: string, permit: number) => {
    const cur = effective.get(code)
    if (cur === undefined || permit > cur) effective.set(code, Math.max(0, Math.min(MAX_PERMIT, permit)))
  }
  for (const d of direct) add(d.code, d.permit)

  const visited = new Set<string>()
  const queue: string[] = []
  for (const d of direct) if (groups[d.code]) queue.push(d.code)
  while (queue.length) {
    const g = queue.shift() as string
    if (visited.has(g)) continue // cycle guard — a malformed .A -> .B -> .A chain terminates
    visited.add(g)
    for (const m of groups[g] ?? []) {
      add(m.memberCode, m.permit)
      if (groups[m.memberCode]) queue.push(m.memberCode)
    }
  }
  return Array.from(effective.entries()).map(([code, permit]) => ({ code, permit }))
}

/** Effective permit of `code`: highest grant, or -1 when not held. */
export function effectivePermit(duties: DutyGrant[], code: string): number {
  let best = -1
  for (const d of duties) if (d.code === code && d.permit > best) best = d.permit
  return best
}

/** Does the duty set grant `code` at `minPermit` or above? */
export function hasDuty(duties: DutyGrant[], code: string, minPermit = 0): boolean {
  return effectivePermit(duties, code) >= Math.max(0, minPermit)
}

/**
 * DUTY_CODE_CTRL authority rule (Admin Guide): a holder of permit N may
 * grant permits ≤ N; permit 0 is read-only and grants nothing.
 * superOnly codes (trailing '_') additionally require ADMIN or the
 * ADMIN_/SUPER_ duty itself — "a duty code that ends with an underscore
 * can only be given to an operator by a user with SUPER_ access rights".
 */
export function canGrantDuty(
  granterPermit: number,
  requestedPermit: number,
  codeMeta?: { superOnly: boolean },
  opts?: { isAdmin?: boolean; hasSuperDuty?: boolean },
): boolean {
  if (codeMeta?.superOnly) return Boolean(opts?.isAdmin || opts?.hasSuperDuty)
  if (granterPermit < 1) return false // permit 0 = read-only (guide)
  return requestedPermit >= 0 && requestedPermit <= granterPermit
}

// ---------- DB-backed resolution for route guards ----------

/** All active group memberships (small table; safe to cache per request). */
async function loadGroups(): Promise<GroupMembershipMap> {
  const rows = await db.groupDutyMember.findMany()
  const map: GroupMembershipMap = {}
  for (const r of rows) {
    ;(map[r.groupCode] ??= []).push({ memberCode: r.memberCode, permit: r.permit })
  }
  return map
}

/**
 * Effective duty set for a user id (direct + group expansion).
 * Inactive users resolve to no duties — rights die with the account.
 */
export async function resolveUserDuties(userId: string): Promise<DutyGrant[]> {
  const user = await db.user.findUnique({ where: { id: userId }, select: { active: true } })
  if (!user || !user.active) return []
  const [direct, groups] = await Promise.all([
    db.userDuty.findMany({ where: { userId }, select: { code: true, permit: true } }),
    loadGroups(),
  ])
  return expandDuties(direct.map((d) => ({ code: d.code, permit: d.permit })), groups)
}

/**
 * Route guard: the caller's user record must hold `code` at `minPermit`.
 * ADMIN passes unconditionally (SUPER_ analogue); GUEST 401s; other roles
 * 403 with the Cargospot-style message naming the missing duty.
 */
export async function requireDuty(
  caller: { role: string; username: string | null },
  code: string,
  minPermit = 0,
): Promise<DutyGrant[]> {
  if (caller.role === 'ADMIN') return [{ code, permit: MAX_PERMIT }]
  if (!caller.username) throw new AppError('Authentication required · login at POST /api/auth/login', 401)
  const user = await db.user.findUnique({ where: { username: caller.username }, select: { id: true, active: true } })
  if (!user || !user.active) throw new AppError(`Duty ${code} required (permit ≥ ${minPermit}) · your account has no duty assignment`, 403)
  const duties = await resolveUserDuties(user.id)
  if (!hasDuty(duties, code, minPermit)) {
    throw new AppError(`Duty ${code} (permit ≥ ${minPermit}) required · contact the administrator (Options > Admin > Duty Codes)`, 403)
  }
  return duties
}

/** Does this caller hold the ADMIN_/SUPER_ duty (needed to grant superOnly codes)? */
export async function holdsSuperDuty(username: string): Promise<boolean> {
  const user = await db.user.findUnique({ where: { username }, select: { id: true, active: true } })
  if (!user || !user.active) return false
  const duties = await resolveUserDuties(user.id)
  return hasDuty(duties, 'ADMIN_', 5) // ADMIN_ permit ≥ 5 == Cargospot SUPER_ grant authority
}
