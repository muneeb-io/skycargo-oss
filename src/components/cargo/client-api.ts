'use client'

import type { ReactNode } from 'react'
import { publishDataChanged, purgeApiCache } from '@/components/cargo/sync-bus'

export type DemoRole = 'ADMIN' | 'AIRLINE_STAFF' | 'GHA' | 'GSA' | 'AGENT' | 'MANAGEMENT' | 'GUEST'

export interface DemoUser {
  id: string
  username: string
  name: string
  role: DemoRole
  station: string
  participantId?: string | null
}

export const DEMO_USERS: DemoUser[] = [
  { id: 'u1', username: 'admin', name: 'System Administrator', role: 'ADMIN', station: 'LHE' },
  { id: 'u2', username: 'ops.lhe', name: 'Cargo Ops (Lahore)', role: 'AIRLINE_STAFF', station: 'LHE' },
  { id: 'u6', username: 'ops.khi', name: 'Cargo Ops (Karachi)', role: 'AIRLINE_STAFF', station: 'KHI' },
  { id: 'u3', username: 'agent.alnoor', name: 'Imran (Al-Noor Cargo)', role: 'AGENT', station: 'LHE', participantId: 'AG-7842' },
  { id: 'u7', username: 'agent.fasttrack', name: 'Sana (FastTrack DXB)', role: 'AGENT', station: 'DXB', participantId: 'AG-9121' },
  { id: 'u4', username: 'gha.lhe', name: 'Rashid (GHA)', role: 'GHA', station: 'LHE' },
  { id: 'u5', username: 'manager', name: 'Revenue Manager', role: 'MANAGEMENT', station: 'ISB' },
  // QA-R1: guest = unauthenticated portal visitor · sees ONLY public tracking
  { id: 'u0', username: 'guest', name: 'Guest (public tracking)', role: 'GUEST', station: '-' },
]

export const USER_STORAGE_KEY = 'skycargo-demo-user'

// ============================================================
// REAL SESSION (login page · /login): the signed HMAC token returned
// by POST /api/auth/login + the signed-in user. When a session exists
// every api() call sends `Authorization: Bearer <token>` and the
// SERVER decides the identity — demo headers are ignored by the token
// path, so a user sees exactly the areas their role allows.
// ============================================================
const SESSION_KEY = 'skycargo-session'

export interface Session {
  token: string
  user: DemoUser
  at: number
}

export function loadSession(): Session | null {
  if (typeof window === 'undefined') return null
  try {
    const raw = window.localStorage.getItem(SESSION_KEY)
    if (!raw) return null
    const s = JSON.parse(raw) as Session
    return s?.token && s?.user?.role ? s : null
  } catch {
    return null
  }
}

export function saveSession(token: string, user: DemoUser): void {
  if (typeof window === 'undefined') return
  window.localStorage.setItem(SESSION_KEY, JSON.stringify({ token, user, at: Date.now() } satisfies Session))
}

export function clearSession(): void {
  if (typeof window === 'undefined') return
  window.localStorage.removeItem(SESSION_KEY)
}

export function loadUser(): DemoUser {
  // signed-in session wins · demo fallback keeps dev RBAC switchers alive
  const session = loadSession()
  if (session) return session.user
  if (typeof window !== 'undefined') {
    const raw = window.localStorage.getItem(USER_STORAGE_KEY)
    if (raw) {
      try {
        return JSON.parse(raw) as DemoUser
      } catch {
        /* fallthrough */
      }
    }
  }
  return DEMO_USERS[1]
}

export function saveUser(u: DemoUser) {
  if (typeof window !== 'undefined') window.localStorage.setItem(USER_STORAGE_KEY, JSON.stringify(u))
}

export async function api<T = unknown>(
  path: string,
  options: { method?: string; body?: unknown; user?: DemoUser } = {},
): Promise<T> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  const session = loadSession()
  if (session) {
    // REAL session · Bearer token decides identity server-side. Demo
    // headers are deliberately NOT sent alongside (the token path in
    // getCaller would win anyway — sending both would only confuse logs).
    headers['Authorization'] = `Bearer ${session.token}`
  } else {
    const user = options.user ?? (typeof window !== 'undefined' ? loadUser() : undefined)
    if (user) {
      // HTTP header values must stay within ISO-8859-1 · fetch throws
      // "String contains non ISO-8859-1 code point" otherwise (e.g. the em-dash
      // '-' used as GUEST's station marker). Sanitize every user-derived value.
      const hdr = (v: string) => v.replace(/[^\x20-\x7E]/g, '').trim()
      const station = hdr(user.station ?? '')
      headers['x-user-role'] = hdr(user.role)
      headers['x-username'] = hdr(user.username)
      if (station) headers['x-station'] = station
      if (user.participantId) headers['x-participant-id'] = hdr(user.participantId)
    }
  }
  const method = options.method ?? 'GET'
  const res = await fetch(path, {
    method,
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    cache: 'no-store',
  })
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>
  if (!res.ok) {
    // expired/invalidated token (401 while holding a session) -> back to
    // the login page once, not on every screen individually
    if (res.status === 401 && session && typeof window !== 'undefined') {
      clearSession()
      window.location.href = '/login'
      throw new Error('Session expired · redirecting to sign-in')
    }
    const err = new Error((data.error as string) || `Request failed (${res.status})`) as Error & { holder?: unknown; status?: number }
    // lock conflicts (423) carry the holder identity for the UI banner
    if (data.holder) err.holder = data.holder
    err.status = res.status
    throw err
  }
  // DATA-SYNC (v3): every successful write publishes a global invalidation —
  // same-tab screens refetch via the shell refreshToken and OTHER TABS get
  // the same event through the service worker / BroadcastChannel. Skips
  // ephemeral endpoints (presence/locks/history/prefs) inside the bus.
  if (method !== 'GET') {
    publishDataChanged(path)
    purgeApiCache()
  }
  return data as T
}

export function fmtDate(d: string | Date | null | undefined): string {
  if (!d) return '-'
  const date = typeof d === 'string' ? new Date(d) : d
  return date.toLocaleString('en-GB', { day: '2-digit', month: 'short', year: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false })
}

export function fmtMoney(n: number | null | undefined, ccy?: string): string {
  if (n === null || n === undefined) return '-'
  return `${ccy ?? 'USD'} ${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

export function fmtKg(n: number | null | undefined): string {
  if (n === null || n === undefined) return '-'
  return `${n.toLocaleString('en-US', { maximumFractionDigits: 1 })} kg`
}
