// ============================================================
// USER PREFERENCES · per-page customization store
// ("sub ko customize krny ka option banao")
//
// Every page/tool persists a per-(user, page) preference blob through
// this route. The blob is UNTRUSTED client JSON: sanitizePrefs() caps
// size/shape, strips unknown keys and rejects markup — so the stored
// payload can never act as a stored-XSS vector when other sessions of
// the same user render it. Prefs are scoped to the CALLER (no userId
// parameter is honoured) → IDOR-proof by construction.
// ============================================================
import { db } from '@/lib/db'
import { handler, ok, authorize, AppError } from '@/lib/api'
import { getCaller } from '@/lib/auth'
import { auditLog } from '@/lib/audit'
import { sanitizePrefs, PAGE_KEY_RE, mergePrefs, DEFAULT_PAGE_PREFS } from '@/lib/cargo/prefs'

/**
 * Preference identity. Demo-header sessions carry x-username; token
 * sessions carry the verified username; a fully anonymous demo session
 * falls back to a per-role key so the UI stays usable in the sandbox.
 */
function prefUser(caller: { username: string | null; role: string }): string {
  const u = caller.username?.trim()
  if (u) return u.slice(0, 64)
  return `demo:${caller.role}`
}

/** GET /api/preferences · all stored pages for the caller (+ merged defaults). */
export async function GET(req: Request) {
  return handler(async () => {
    const caller = authorize(req, 'shipment.track') // any authenticated role
    const user = prefUser(caller)
    const rows = await db.userPreference.findMany({ where: { username: user } })
    const byPage: Record<string, unknown> = {}
    for (const r of rows) {
      try {
        byPage[r.pageKey] = mergePrefs(DEFAULT_PAGE_PREFS, sanitizePrefs(JSON.parse(r.prefs)))
      } catch {
        byPage[r.pageKey] = { ...DEFAULT_PAGE_PREFS } // corrupt blob → defaults, never crash the page
      }
    }
    return ok({ user, pages: byPage })
  })
}

/** PUT /api/preferences?page=... · upsert (sanitized) prefs for one page. */
export async function PUT(req: Request) {
  return handler(async () => {
    const caller = authorize(req, 'shipment.track')
    const user = prefUser(caller)
    const pageKey = new URL(req.url).searchParams.get('page') ?? ''
    if (!PAGE_KEY_RE.test(pageKey)) throw new AppError('page must be a module id (lowercase, digits, hyphen)', 422)
    let raw: unknown
    try {
      raw = await req.json()
    } catch {
      throw new AppError('Body must be JSON', 422)
    }
    const prefs = sanitizePrefs(raw) // throws on hostile/oversized payloads → 422 via handler? (Error → 400)
    await db.userPreference.upsert({
      where: { username_pageKey: { username: user, pageKey } },
      create: { username: user, pageKey, prefs: JSON.stringify(prefs) },
      update: { prefs: JSON.stringify(prefs) },
    })
    await auditLog(caller, 'PREFS.SAVE', 'UserPreference', pageKey, null) // no PII in detail
    return ok({ pageKey, prefs })
  })
}

/** DELETE /api/preferences?page=... · reset one page (or all with page=all). */
export async function DELETE(req: Request) {
  return handler(async () => {
    const caller = authorize(req, 'shipment.track')
    const user = prefUser(caller)
    const pageKey = new URL(req.url).searchParams.get('page') ?? ''
    if (pageKey === 'all') {
      const gone = await db.userPreference.deleteMany({ where: { username: user } })
      await auditLog(caller, 'PREFS.RESET_ALL', 'UserPreference', null, { count: gone.count })
      return ok({ reset: gone.count })
    }
    if (!PAGE_KEY_RE.test(pageKey)) throw new AppError('page must be a module id (or "all")', 422)
    const gone = await db.userPreference.deleteMany({ where: { username: user, pageKey } })
    await auditLog(caller, 'PREFS.RESET', 'UserPreference', pageKey, null)
    return ok({ reset: gone.count })
  })
}
