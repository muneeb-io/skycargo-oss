'use client'

// ============================================================
// CHANGE PASSWORD DIALOG · self-service credential rotation for the
// signed-in user (header key button). Enforces the ADMIN-configurable
// policy live (GET /api/auth/policy) and posts to
// POST /api/auth/change-password · current password is re-verified
// server-side against the scrypt hash.
// ============================================================
import { useEffect, useState } from 'react'
import { KeyRound, Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { api } from '@/components/cargo/client-api'
import { passwordPolicy, policyHint, type PasswordPolicyConfig } from '@/lib/cargo/user-account'

export function ChangePasswordDialog({ username }: { username: string }) {
  const [open, setOpen] = useState(false)
  const [policy, setPolicy] = useState<PasswordPolicyConfig | null>(null)
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [retype, setRetype] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState(false)

  useEffect(() => {
    if (!open || policy) return
    fetch('/api/auth/policy', { cache: 'no-store' })
      .then((r) => r.json())
      .then((d) => setPolicy(d?.policy ?? null))
      .catch(() => setPolicy(null))
  }, [open, policy])

  const check = next !== '' && policy ? passwordPolicy(next, policy) : { ok: true }
  const mismatch = retype !== '' && retype !== next
  const canSubmit = current !== '' && next !== '' && retype !== '' && check.ok && !mismatch && !busy

  const submit = async () => {
    setBusy(true)
    setError(null)
    try {
      await api('/api/auth/change-password', { method: 'POST', body: { currentPassword: current, newPassword: next, retype } })
      setDone(true)
      setCurrent('')
      setNext('')
      setRetype('')
      setTimeout(() => { setDone(false); setOpen(false) }, 1600)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Password change failed')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={(v) => { setOpen(v); if (!v) { setError(null); setDone(false) } }}>
      <DialogTrigger asChild>
        <Button variant="ghost" size="sm" className="h-8 w-8 px-0" title={`Change password (${username})`}>
          <KeyRound className="h-4 w-4" />
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle className="text-sm">Change password · {username}</DialogTitle>
          <DialogDescription className="text-xs">
            {done
              ? 'Password changed · audit-logged as PASSWORD.SELF_CHANGE.'
              : policy
                ? `Policy: ${policyHint(policy)} · current password is re-verified server-side.`
                : 'Current password is re-verified server-side.'}
          </DialogDescription>
        </DialogHeader>
        {done ? (
          <div className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 p-3 text-xs text-emerald-700 dark:text-emerald-300">
            New password saved · next sign-in uses it.
          </div>
        ) : (
          <div className="space-y-3">
            <div className="space-y-1">
              <Label htmlFor="cp-current" className="text-xs">Current password</Label>
              <Input id="cp-current" type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} className="h-9 text-xs" />
            </div>
            <div className="space-y-1">
              <Label htmlFor="cp-next" className="text-xs">New password</Label>
              <Input id="cp-next" type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} className={`h-9 text-xs ${next !== '' && !check.ok ? 'border-red-400' : ''}`} />
              {next !== '' && policy && !check.ok && <p className="text-[11px] text-red-600">{check.msg}</p>}
            </div>
            <div className="space-y-1">
              <Label htmlFor="cp-retype" className="text-xs">Retype new password</Label>
              <Input id="cp-retype" type="password" autoComplete="new-password" value={retype} onChange={(e) => setRetype(e.target.value)} className={`h-9 text-xs ${mismatch ? 'border-red-400' : ''}`} />
              {mismatch && <p className="text-[11px] text-red-600">Does not match the new password</p>}
            </div>
            {error && <p role="alert" className="text-[11px] text-red-600">{error}</p>}
          </div>
        )}
        <DialogFooter>
          <Button size="sm" className="h-8 text-xs" disabled={!canSubmit || done} onClick={submit}>
            {busy && <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />}
            Save new password
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
