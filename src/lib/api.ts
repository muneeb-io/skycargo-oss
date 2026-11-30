import { NextResponse } from 'next/server'
import { ZodError } from 'zod'
import { Prisma } from '@prisma/client'
import { can, isOwnScoped, type Role } from '@/lib/cargo/constants'
import { getCaller, type Caller } from '@/lib/auth'

/** Uniform JSON success response. */
export function ok<T>(data: T, init?: number) {
  return NextResponse.json(data as Record<string, unknown>, { status: init ?? 200 })
}

/** Uniform JSON error response. */
export function fail(message: string, status = 400, extra?: Record<string, unknown>) {
  return NextResponse.json({ error: message, ...extra }, { status })
}

/** Error with an explicit HTTP status (safe to surface to clients). */
export class AppError extends Error {
  status: number
  constructor(message: string, status = 400) {
    super(message)
    this.status = status
  }
}

/**
 * SECURITY FIX (P-17): never leak internal error strings (Prisma messages
 * contain table/column names; JS runtime errors leak paths/shapes).
 * - AppError / ZodError: client-safe by design
 * - Prisma known errors: mapped to safe messages
 * - plain Error: treated as an intentional business message (this codebase
 *   throws e.g. 'Overbooking: only 120 kg available') BUT crash-signature
 *   strings are replaced with a generic 500.
 */
const INTERNAL_SIGNATURES = /cannot read propert|is not a function|is not defined|unexpected token|null pointer|econnrefused|sqlite_|prisma has crashed|invalid `[^`]+`|unknown argument|invocation/i

function sanitize(e: unknown): { message: string; status: number; holder?: unknown } {
  if (e instanceof AppError) return { message: e.message, status: e.status }
  if (e instanceof ZodError) return { message: 'Validation error', status: 422 }
  // Custom domain errors that carry their own HTTP status (e.g. SsrfError 403
  // from the SSRF guard): their messages are written to be client-safe.
  if (typeof e === 'object' && e !== null && 'status' in e && !('holder' in e)) {
    const ce = e as { status: unknown; message: unknown }
    if (typeof ce.status === 'number' && ce.status >= 400 && ce.status < 600 && typeof ce.message === 'string' && ce.message) {
      return { message: ce.message, status: ce.status }
    }
  }
  // LockConflictError (edit locks): carries its own HTTP status (423) + holder
  if (typeof e === 'object' && e !== null && 'status' in e && 'holder' in e) {
    const le = e as { status: number; holder: unknown; message: string }
    if (typeof le.status === 'number' && le.status === 423) {
      return { message: le.message, status: le.status, holder: le.holder }
    }
  }
  if (e instanceof Prisma.PrismaClientKnownRequestError) {
    if (e.code === 'P2002') return { message: 'Duplicate record · the value already exists', status: 409 }
    if (e.code === 'P2025') return { message: 'Record not found', status: 404 }
    return { message: 'Database constraint error', status: 409 }
  }
  if (typeof e === 'object' && e !== null && 'code' in e && String((e as { code: string }).code).toUpperCase() === 'SQLITE_BUSY') {
    return { message: 'System busy · retry shortly', status: 503 }
  }
  if (e instanceof Error) {
    if (INTERNAL_SIGNATURES.test(e.message)) {
      console.error('[api]', e)
      return { message: 'Internal error', status: 500 }
    }
    // intentional business message · legacy status mapping
    const status = /not found/i.test(e.message) ? 404 : /unauthorized|forbidden/i.test(e.message) ? 403 : 400
    return { message: e.message, status }
  }
  console.error('[api]', e)
  return { message: 'Internal error', status: 500 }
}

// PENTEST FIX F4: real implementation moved to @/lib/ip.ts (trust order:
// x-real-ip -> LAST XFF entry -> 'local'). Re-exported here so existing
// route imports keep working.
export { clientIp } from '@/lib/ip'

/** Wrap a route handler with unified error handling.
 * (Global per-IP rate limiting lives in src/middleware.ts.) */
export async function handler<T>(fn: () => Promise<T>): Promise<T | NextResponse> {
  try {
    return await fn()
  } catch (e) {
    const { message, status, holder } = sanitize(e)
    if (status === 422 && e instanceof ZodError) {
      return fail(message, status, { issues: e.issues })
    }
    if (status === 423) {
      return fail(message, status, { holder })
    }
    return fail(message, status)
  }
}

/**
 * Permission gate. GUEST (unauthenticated) -> 401, insufficient role -> 403.
 */
export function authorize(req: Request, permission: string): Caller {
  const caller = getCaller(req)
  if (caller.role === ('GUEST' as Role)) {
    throw new AppError('Authentication required · login at POST /api/auth/login', 401)
  }
  if (!can(caller.role, permission)) {
    throw new AppError(`Forbidden: role ${caller.role} cannot perform ${permission}`, 403)
  }
  return caller
}

/** Like authorize but succeeds for guests with read permissions (tracking). */
export function authorizeRead(req: Request, permission: string): Caller {
  const caller = getCaller(req)
  if (!can(caller.role, permission)) {
    if (caller.role === ('GUEST' as Role)) throw new AppError('Authentication required', 401)
    throw new AppError(`Forbidden: role ${caller.role} cannot perform ${permission}`, 403)
  }
  return caller
}

/**
 * SECURITY FIX (P-06): ownership scoping for own-scoped roles (AGENT).
 * If the caller may only act on its own participant, enforce it:
 *  - no participantId given -> forced to caller's
 *  - a different participantId -> 403
 */
export function scopeParticipantId(caller: Caller, requested: string | null | undefined, permission: string): string {
  if (isOwnScoped(caller.role, permission) && caller.role !== 'ADMIN') {
    if (!caller.participantId) {
      throw new AppError('Your agent login has no participant linked · contact the airline', 403)
    }
    if (requested && requested !== caller.participantId) {
      throw new AppError('Forbidden: you can only act on behalf of your own participant', 403)
    }
    return caller.participantId
  }
  if (!requested) throw new AppError('participantId is required', 422)
  return requested
}

export function parseId(param: string | undefined): string {
  if (!param) throw new AppError('Missing id parameter', 400)
  return param
}
