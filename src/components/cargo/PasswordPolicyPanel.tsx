'use client'

// ============================================================
// PASSWORD POLICY PANEL · Admin → Password Policy tab.
// The admin-facing control for the user-spec requirement
// "password policy admin ko option dy do jo bhi wo set kr dy" +
// "password length 16 characters say uper na ho" (shipped default
// maxLength = 16) + "admin id k liay rate limiting" (the stricter
// ADMIN lockout thresholds live here too).
//
// Reads GET /api/auth/policy · writes PUT /api/auth/policy
// ('settings.manage' = ADMIN only, server-side enforced · audit-logged
// as SETTINGS.PASSWORD_POLICY). Change takes effect on the NEXT
// password check — no redeploy.
// ============================================================
import { useCallback, useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Loader2, Save, ShieldCheck } from 'lucide-react'
import { api, type DemoUser } from './client-api'
import { can } from '@/lib/cargo/constants'
import { policyHint, type PasswordPolicyConfig } from '@/lib/cargo/user-account'

const FIELDS: { key: keyof PasswordPolicyConfig; label: string; help: string }[] = [
  { key: 'lockoutAttempts', label: 'Lockout attempts (staff)', help: 'Failed sign-ins before a staff/GHA/agent account locks' },
  { key: 'lockoutMinutes', label: 'Lockout minutes (staff)', help: 'How long a locked staff account stays locked' },
  { key: 'adminLockoutAttempts', label: 'Lockout attempts (ADMIN)', help: 'ADMIN accounts lock stricter — default 3' },
  { key: 'adminLockoutMinutes', label: 'Lockout minutes (ADMIN)', help: 'How long the ADMIN account stays locked' },
]

export function PasswordPolicyPanel({ user }: { user: DemoUser }) {
  const [policy, setPolicy] = useState<PasswordPolicyConfig | null>(null)
  const [busy, setBusy] = useState(false)
  const [savedAt, setSavedAt] = useState<string | null>(null)
  const mayManage = can(user.role, 'settings.manage')

  useEffect(() => {
    fetch('/api/auth/policy', { cache: 'no-store' })
      .then((r) => r.json())
      .then((d) => setPolicy(d?.policy ?? null))
      .catch(() => setPolicy(null))
  }, [])

  const set = useCallback((key: keyof PasswordPolicyConfig, value: number | boolean) => {
    setPolicy((p) => (p ? { ...p, [key]: value } : p))
  }, [])

  const save = async () => {
    if (!policy) return
    setBusy(true)
    try {
      const res = await api<{ policy: PasswordPolicyConfig }>('/api/auth/policy', { method: 'PUT', body: policy, user })
      setPolicy(res.policy)
      setSavedAt(new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit' }))
    } finally {
      setBusy(false)
    }
  }

  if (!policy) {
    return <p className="flex items-center gap-2 text-xs text-muted-foreground"><Loader2 className="h-3.5 w-3.5 animate-spin" /> Loading password policy…</p>
  }

  const invalid =
    policy.minLength < 4 || policy.maxLength < policy.minLength || policy.maxLength > 72 ||
    policy.lockoutAttempts < 1 || policy.lockoutMinutes < 1 ||
    policy.adminLockoutAttempts < 1 || policy.adminLockoutMinutes < 1 || policy.expiryDays < 0

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <div className="flex items-center gap-2">
          <ShieldCheck className="h-4 w-4 text-primary" />
          <div>
            <p className="text-sm font-semibold">Password & sign-in policy</p>
            <p className="text-[11px] text-muted-foreground">Current rule: {policyHint(policy)} · expiry {policy.expiryDays === 0 ? 'never' : `${policy.expiryDays} days`} · enforced server-side on every set/change/login</p>
          </div>
        </div>
        <div className="ml-auto flex items-center gap-2">
          {savedAt && <span className="text-[11px] text-emerald-600 dark:text-emerald-400">Saved {savedAt} · audit-logged</span>}
          <Button size="sm" className="h-8 text-xs" disabled={!mayManage || busy || invalid} onClick={save}>
            {busy ? <Loader2 className="h-3.5 w-3.5 mr-1 animate-spin" /> : <Save className="h-3.5 w-3.5 mr-1" />}
            Save policy
          </Button>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="space-y-1">
          <Label htmlFor="pp-min" className="text-xs">Minimum length</Label>
          <Input id="pp-min" type="number" min={4} max={72} value={policy.minLength} disabled={!mayManage}
            onChange={(e) => set('minLength', Number(e.target.value))} className="h-9 text-xs" />
          <p className="text-[10px] text-muted-foreground">4–72 · default 8</p>
        </div>
        <div className="space-y-1">
          <Label htmlFor="pp-max" className="text-xs">Maximum length</Label>
          <Input id="pp-max" type="number" min={6} max={72} value={policy.maxLength} disabled={!mayManage}
            onChange={(e) => set('maxLength', Number(e.target.value))} className="h-9 text-xs" />
          <p className="text-[10px] text-muted-foreground">default 16 · never above 16 unless you change it here</p>
        </div>
        <div className="space-y-1">
          <Label htmlFor="pp-exp" className="text-xs">Password expiry (days)</Label>
          <Input id="pp-exp" type="number" min={0} max={3650} value={policy.expiryDays} disabled={!mayManage}
            onChange={(e) => set('expiryDays', Number(e.target.value))} className="h-9 text-xs" />
          <p className="text-[10px] text-muted-foreground">0 = never · per-account “No Pwd Expiration” still wins</p>
        </div>
      </div>

      <div className="grid gap-2 sm:grid-cols-3">
        {([
          ['requireLetter', 'Require a letter'],
          ['requireDigit', 'Require a digit'],
          ['requireSpecial', 'Require a special character'],
        ] as const).map(([key, label]) => (
          <div key={key} className="flex items-center justify-between rounded-lg border p-2.5">
            <span className="text-xs font-medium">{label}</span>
            <Switch checked={policy[key] as boolean} disabled={!mayManage} onCheckedChange={(v) => set(key, v)} aria-label={label} />
          </div>
        ))}
      </div>

      <div className="border-t pt-4">
        <p className="mb-2 text-sm font-semibold">Sign-in rate limiting · account lockout</p>
        <p className="mb-3 text-[11px] text-muted-foreground">Counters live in the database (survive restarts) and span every source IP — rotating IPs cannot reset them. Locked accounts answer 423 with the remaining minutes.</p>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {FIELDS.map((f) => (
            <div key={f.key} className="space-y-1">
              <Label htmlFor={`pp-${f.key}`} className="text-xs">{f.label}</Label>
              <Input id={`pp-${f.key}`} type="number" min={1} value={policy[f.key] as number} disabled={!mayManage}
                onChange={(e) => set(f.key, Number(e.target.value))} className="h-9 text-xs" />
              <p className="text-[10px] text-muted-foreground">{f.help}</p>
            </div>
          ))}
        </div>
      </div>

      {!mayManage && (
        <p className="text-[11px] text-muted-foreground">Read-only · changing the policy needs ADMIN (settings.manage).</p>
      )}
      {invalid && (
        <p className="text-[11px] text-red-600">Invalid values · fix lengths (4 ≤ min ≤ max ≤ 72) and positive lockout numbers before saving.</p>
      )}
    </div>
  )
}
