'use client'

// ============================================================
// SIGN-IN PAGE · the real login (user spec: "ab is k login page bana
// do, passwords hash main save, rights ke mutabiq areas").
//
// Flow:
//   1. POST /api/auth/login -> HMAC session token (12h) -> saved in
//      localStorage ('skycargo-session') -> redirect to the app shell,
//      where RBAC (modulesForRole) shows ONLY the signed-in role's areas.
//   2. passwordExpired=true (90-day policy, admin-configurable) -> the
//      page switches to the "set a new password" panel and continues
//      after POST /api/auth/change-password succeeds.
//   3. Locked / rate-limited accounts get 423/429 with the remaining
//      minutes surfaced as a friendly banner (no enumeration leaks —
//      unknown usernames and wrong passwords return the same message).
//
// Responsive: single column, full-width card on phones (the first-run
// target), comfortable max-w on desktop, 16px inputs (no iOS zoom) and
// 44px touch targets.
// ============================================================
import { useCallback, useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { PlaneTakeoff, Lock, Eye, EyeOff, AlertTriangle, Loader2, ShieldCheck, KeyRound } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { CARRIER } from '@/lib/cargo/constants'
import { loadSession, saveSession, clearSession } from '@/components/cargo/client-api'
import { policyHint, type PasswordPolicyConfig } from '@/lib/cargo/user-account'

type Stage = 'signin' | 'expired'

interface LoginResponse {
  token: string
  passwordExpired?: boolean
  user: {
    id: string
    username: string
    name: string
    role: string
    participantId?: string | null
    station?: string | null
    email?: string | null
  }
}

export default function LoginPage() {
  const router = useRouter()
  const [stage, setStage] = useState<Stage>('signin')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [retype, setRetype] = useState('')
  const [showPw, setShowPw] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [policy, setPolicy] = useState<PasswordPolicyConfig | null>(null)

  useEffect(() => {
    // already signed in -> straight to the console
    if (loadSession()) {
      router.replace('/')
      return
    }
    // live policy text (admin-configurable · public endpoint, secrets-free)
    fetch('/api/auth/policy', { cache: 'no-store' })
      .then((r) => r.json())
      .then((d) => setPolicy(d?.policy ?? null))
      .catch(() => setPolicy(null))
  }, [router])

  const submit = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault()
      setBusy(true)
      setError(null)
      try {
        const res = await fetch('/api/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username: username.trim(), password }),
          cache: 'no-store',
        })
        const data = (await res.json().catch(() => ({}))) as LoginResponse & { error?: string }
        if (!res.ok) {
          setError(data.error || `Sign-in failed (${res.status})`)
          return
        }
        saveSession(data.token, {
          id: data.user.id,
          username: data.user.username,
          name: data.user.name,
          role: data.user.role as never,
          station: data.user.station ?? '-',
          participantId: data.user.participantId ?? null,
        })
        if (data.passwordExpired) {
          setStage('expired')
          setNewPassword('')
          setRetype('')
          return
        }
        router.replace('/')
      } catch {
        setError('Network error · check your connection and retry')
      } finally {
        setBusy(false)
      }
    },
    [username, password, router],
  )

  const changeExpired = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault()
      setBusy(true)
      setError(null)
      try {
        const session = loadSession()
        if (!session) {
          setStage('signin')
          return
        }
        const res = await fetch('/api/auth/change-password', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.token}` },
          body: JSON.stringify({ currentPassword: password, newPassword, retype }),
          cache: 'no-store',
        })
        const data = (await res.json().catch(() => ({}))) as { error?: string }
        if (!res.ok) {
          setError(data.error || `Password change failed (${res.status})`)
          return
        }
        // credential rotated · stale token/header caches must not survive
        clearSession()
        router.replace('/')
      } catch {
        setError('Network error · check your connection and retry')
      } finally {
        setBusy(false)
      }
    },
    [password, newPassword, retype, router],
  )

  const pwMismatch = stage === 'expired' && retype !== '' && retype !== newPassword
  const canSubmitExpired = newPassword !== '' && retype !== '' && !pwMismatch && !busy

  return (
    <main className="flex min-h-dvh flex-col items-center justify-center bg-gradient-to-br from-slate-950 via-slate-900 to-sky-950 px-4 py-8 text-slate-100">
      {/* faint radar rings · same aviation mood as the console sidebar */}
      <div aria-hidden className="pointer-events-none fixed inset-0 overflow-hidden">
        <div className="absolute left-1/2 top-1/2 h-[42rem] w-[42rem] -translate-x-1/2 -translate-y-1/2 rounded-full border border-sky-400/10" />
        <div className="absolute left-1/2 top-1/2 h-[30rem] w-[30rem] -translate-x-1/2 -translate-y-1/2 rounded-full border border-sky-400/10" />
        <div className="absolute left-1/2 top-1/2 h-[18rem] w-[18rem] -translate-x-1/2 -translate-y-1/2 rounded-full border border-sky-400/10" />
      </div>

      <div className="relative w-full max-w-sm">
        {/* brand */}
        <div className="mb-5 flex flex-col items-center text-center">
          <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-sky-500 text-white shadow-lg shadow-sky-500/30">
            <PlaneTakeoff className="h-6 w-6" />
          </div>
          <h1 className="mt-3 text-lg font-bold tracking-tight text-white">{CARRIER.name}</h1>
          <p className="text-[11px] text-slate-400">Air Cargo Management System · operator sign-in</p>
        </div>

        <div className="rounded-2xl border border-slate-700/60 bg-slate-900/80 p-5 shadow-2xl backdrop-blur sm:p-6">
          {stage === 'signin' ? (
            <form onSubmit={submit} className="space-y-4" autoComplete="on">
              <div className="space-y-1.5">
                <Label htmlFor="username" className="text-slate-300">User ID</Label>
                <Input
                  id="username"
                  name="username"
                  autoComplete="username"
                  autoCapitalize="none"
                  spellCheck={false}
                  required
                  maxLength={64}
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="e.g. admin"
                  className="h-11 border-slate-700 bg-slate-800/70 text-base text-slate-100 placeholder:text-slate-500 focus-visible:ring-sky-400"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="password" className="text-slate-300">Password</Label>
                <div className="relative">
                  <Input
                    id="password"
                    name="password"
                    type={showPw ? 'text' : 'password'}
                    autoComplete="current-password"
                    required
                    maxLength={128}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••"
                    className="h-11 border-slate-700 bg-slate-800/70 pr-10 text-base text-slate-100 placeholder:text-slate-500 focus-visible:ring-sky-400"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPw((v) => !v)}
                    aria-label={showPw ? 'Hide password' : 'Show password'}
                    className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md p-1.5 text-slate-400 hover:bg-slate-700/60 hover:text-slate-200"
                  >
                    {showPw ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>

              {error && (
                <div role="alert" className="flex items-start gap-2 rounded-lg border border-red-500/40 bg-red-500/10 p-2.5 text-[12.5px] leading-snug text-red-300">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{error}</span>
                </div>
              )}

              <Button type="submit" disabled={busy || username === '' || password === ''} className="h-11 w-full bg-sky-500 text-base font-semibold text-white hover:bg-sky-400">
                {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Lock className="h-4 w-4" />}
                {busy ? 'Signing in…' : 'Sign in'}
              </Button>

              <p className="flex items-center justify-center gap-1.5 text-[11px] text-slate-500">
                <ShieldCheck className="h-3.5 w-3.5" />
                Passwords are scrypt-hashed · sessions are signed tokens (12h)
              </p>
            </form>
          ) : (
            <form onSubmit={changeExpired} className="space-y-4" autoComplete="off">
              <div className="flex items-start gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 p-2.5 text-[12.5px] leading-snug text-amber-300">
                <KeyRound className="mt-0.5 h-4 w-4 shrink-0" />
                <span>Your password has expired under the current policy. Set a new one to continue — this screen keeps your session for the change only.</span>
              </div>
              {policy && (
                <p className="text-[11px] text-slate-400">Policy: {policyHint(policy)}</p>
              )}
              <div className="space-y-1.5">
                <Label htmlFor="npass" className="text-slate-300">New password</Label>
                <Input
                  id="npass"
                  type={showPw ? 'text' : 'password'}
                  autoComplete="new-password"
                  required
                  maxLength={72}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  className="h-11 border-slate-700 bg-slate-800/70 text-base text-slate-100 focus-visible:ring-sky-400"
                />
                {newPassword !== '' && policy && newPassword.length > policy.maxLength && (
                  <p className="text-[11px] text-red-400">Must not exceed {policy.maxLength} characters</p>
                )}
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="npass2" className="text-slate-300">Retype new password</Label>
                <Input
                  id="npass2"
                  type={showPw ? 'text' : 'password'}
                  autoComplete="new-password"
                  required
                  maxLength={72}
                  value={retype}
                  onChange={(e) => setRetype(e.target.value)}
                  className={`h-11 border-slate-700 bg-slate-800/70 text-base text-slate-100 focus-visible:ring-sky-400 ${pwMismatch ? 'border-red-500/60' : ''}`}
                />
                {pwMismatch && <p className="text-[11px] text-red-400">Does not match the new password</p>}
              </div>

              {error && (
                <div role="alert" className="flex items-start gap-2 rounded-lg border border-red-500/40 bg-red-500/10 p-2.5 text-[12.5px] leading-snug text-red-300">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{error}</span>
                </div>
              )}

              <Button type="submit" disabled={!canSubmitExpired} className="h-11 w-full bg-sky-500 text-base font-semibold text-white hover:bg-sky-400">
                {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <KeyRound className="h-4 w-4" />}
                {busy ? 'Saving…' : 'Set new password & continue'}
              </Button>
              <button
                type="button"
                onClick={() => { setStage('signin'); setError(null); clearSession() }}
                className="w-full text-center text-[11px] text-slate-400 underline-offset-2 hover:underline"
              >
                Back to sign-in
              </button>
            </form>
          )}
        </div>

        {/* first-run hint · documented in README §Logins; remove after onboarding */}
        <div className="mt-4 rounded-xl border border-slate-700/50 bg-slate-900/50 p-3 text-[11px] leading-relaxed text-slate-400">
          <p className="mb-1 font-semibold text-slate-300">First-run logins (change after first sign-in)</p>
          <p><code className="text-sky-300">admin / admin</code> · administrator · <code className="text-sky-300">gha / gha</code> · ground handling · <code className="text-sky-300">agent / agent</code> · forwarder portal</p>
          <p className="mt-1 text-slate-500">Seeded demo staff (ops.lhe, agent.alnoor…) use <code className="text-slate-400">demo123</code>. Failed attempts lock the account (admin: 3 · others: 8).</p>
        </div>
      </div>
    </main>
  )
}
