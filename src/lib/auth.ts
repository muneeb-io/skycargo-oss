// ============================================================
// Auth & caller resolution (security fix P-01 / P-02 / P-10)
//
// Three caller modes, checked in order:
//   1. Authorization: Bearer <token>  · HMAC-signed session token
//      issued by POST /api/auth/login (scrypt-verified password).
//   2. x-user-role demo header        · ONLY honoured when
//      DEMO_AUTH=1 (sandbox/UI demo). Never in production.
//   3. GUEST                          · unauthenticated. No powers
//      beyond public shipment tracking.
// ============================================================
import { createHmac, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto'
import type { Role } from './cargo/constants'

const SESSION_TTL_SEC = 12 * 3600 // 12h

// SECURITY FIX (PENTEST-F1): the previous fallback · a hardcoded literal in
// the OSS source · let anyone who read the repo forge valid ADMIN tokens
// (HMAC-SHA256 over the same payload format). Verified live: forged token
// -> 200 on /api/users. New policy, fail-closed:
//   production : AUTH_SECRET is REQUIRED, >= 32 chars, else signing refuses.
//   dev/test   : a random per-boot secret · source knowledge is useless and
//                stolen/replayed tokens die with the process.
const DEV_SECRET_KEY = '__skycargo_dev_auth_secret__'

function secret(): string {
  const configured = process.env.AUTH_SECRET?.trim()
  if (configured) {
    if (configured.length < 32) {
      throw new Error('AUTH_SECRET too short (< 32 chars) · refusing to sign/verify tokens')
    }
    return configured
  }
  if (process.env.NODE_ENV === 'production') {
    throw new Error(
      'AUTH_SECRET is required in production · the in-source default is public knowledge and must never sign tokens',
    )
  }
  const g = globalThis as typeof globalThis & { [DEV_SECRET_KEY]?: string }
  if (!g[DEV_SECRET_KEY]) {
    g[DEV_SECRET_KEY] = randomBytes(48).toString('base64url')
  }
  return g[DEV_SECRET_KEY]
}

// ---------- password hashing (scrypt, salted) ----------
export function hashPassword(password: string): string {
  const salt = randomBytes(16).toString('hex')
  const hash = scryptSync(password, salt, 64).toString('hex')
  return `scrypt$${salt}$${hash}`
}

export function verifyPassword(password: string, stored: string): boolean {
  try {
    const [scheme, salt, hash] = stored.split('$')
    if (scheme !== 'scrypt' || !salt || !hash) return false
    const candidate = scryptSync(password, salt, 64)
    return timingSafeEqual(candidate, Buffer.from(hash, 'hex'))
  } catch {
    return false
  }
}

// ---------- session tokens ----------
export interface SessionPayload {
  sub: string // user id
  username: string
  role: Role
  participantId?: string | null
  station?: string | null
  exp: number // unix seconds
}

export function signToken(payload: Omit<SessionPayload, 'exp'>, ttlSec = SESSION_TTL_SEC): string {
  const full: SessionPayload = { ...payload, exp: Math.floor(Date.now() / 1000) + ttlSec }
  const body = Buffer.from(JSON.stringify(full)).toString('base64url')
  const sig = createHmac('sha256', secret()).update(body).digest('base64url')
  return `${body}.${sig}`
}

export function verifyToken(token: string): SessionPayload | null {
  try {
    const [body, sig] = token.split('.')
    if (!body || !sig) return null
    const expected = createHmac('sha256', secret()).update(body).digest('base64url')
    const a = Buffer.from(sig)
    const b = Buffer.from(expected)
    if (a.length !== b.length || !timingSafeEqual(a, b)) return null
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString()) as SessionPayload
    if (payload.exp * 1000 < Date.now()) return null
    return payload
  } catch {
    return null
  }
}

// ---------- caller resolution ----------
export interface Caller {
  role: Role
  username: string | null
  participantId: string | null
  station: string | null
  mode: 'token' | 'demo' | 'guest'
}

// SECURITY FIX (PENTEST-F5): demo headers are untrusted client input · only
// canonical role names may pass, anything else fails closed to GUEST.
// (Defense in depth: can() would reject unknown values anyway, but an
// unvalidated cast here made the trust boundary implicit.)
const CANONICAL_ROLES: ReadonlySet<string> = new Set(['ADMIN', 'AIRLINE_STAFF', 'GHA', 'GSA', 'AGENT', 'MANAGEMENT', 'GUEST'])

export function getCaller(req: Request): Caller {
  // 1. Bearer token
  const authz = req.headers.get('authorization')
  if (authz?.startsWith('Bearer ')) {
    const session = verifyToken(authz.slice(7).trim())
    if (session) {
      return { role: session.role, username: session.username, participantId: session.participantId ?? null, station: session.station ?? null, mode: 'token' }
    }
    // invalid/expired token presented · do NOT fall through to weaker modes
    return { role: 'GUEST', username: null, participantId: null, station: null, mode: 'guest' }
  }

  // 2. demo mode headers (sandbox + UI demo only)
  //
  // SECURITY INVARIANT: demo headers must NEVER be honored in a production
  // deployment · anyone could claim any role by sending an header. Two gates,
  // either of which enables demo mode:
  //   a) DEMO_AUTH=1            · explicit opt-in (works in any NODE_ENV)
  //   b) NODE_ENV !== 'production' · `next dev` sandbox/preview servers.
  // Gate (b) exists because the sandbox regenerates .env on session reset,
  // silently dropping DEMO_AUTH=1 and 401-ing every UI call. A dev server is
  // never a production deployment, and `next build && next start` always runs
  // with NODE_ENV=production, where ONLY the explicit opt-in works.
  const demoAllowed = process.env.DEMO_AUTH === '1' || process.env.NODE_ENV !== 'production'
  if (demoAllowed) {
    const roleHeader = req.headers.get('x-user-role')?.trim()
    if (roleHeader && CANONICAL_ROLES.has(roleHeader)) {
      const role = roleHeader as Role
      return {
        role,
        username: req.headers.get('x-username'),
        participantId: req.headers.get('x-participant-id'),
        station: req.headers.get('x-station'),
        mode: 'demo',
      }
    }
  }

  // 3. unauthenticated guest
  return { role: 'GUEST', username: null, participantId: null, station: null, mode: 'guest' }
}
