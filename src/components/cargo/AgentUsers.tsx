'use client'

/**
 * AGENT USERS · the SEPARATE agent-account page (user request:
 * "agent k liay alag page hu").
 *
 * Agent portal logins are office-bound identities: every account MUST
 * belong to an AGENT-type participant (forwarder office) and inherits
 * that office's data scope. The form is intentionally simpler than the
 * staff screen — identity, contact, portal window, duties and password;
 * the carrier/cash-box/SSO machinery of the staff form does not apply
 * to forwarder logins. Creation posts to POST /api/users/agent, whose
 * role field is FORCED server-side (no privilege escalation).
 */

import { useCallback, useEffect, useMemo, useState } from 'react'
import { Card, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Textarea } from '@/components/ui/textarea'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Switch } from '@/components/ui/switch'
import { useToast } from '@/hooks/use-toast'
import { RefreshCw, UserPlus, Pencil, KeyRound, Eye, X } from 'lucide-react'
import { TagBadge } from './shared'
import { fmtDate, api, type DemoUser } from './client-api'
import { HelpField, FIELD_RULES } from './field-help'
import { can } from '@/lib/cargo/constants'
import {
  USER_LANGUAGES, MAX_DUTY_PERMIT,
  passwordPolicy, normalizeUsername,
} from '@/lib/cargo/user-account'

interface UserRow {
  id: string
  username: string
  name: string
  email: string | null
  role: string
  active: boolean
  participantId: string | null
  participant: { code: string; name: string; type: string } | null
  lastName: string | null
  firstName: string | null
  middleInitial: string | null
  language: string
  phone: string | null
  remarks: string | null
  untilDate: string | null
  lastUseAt: string | null
  station: string | null
  office: string | null
  pwdNoExpiration: boolean
  pwdSetAt: string | null
  passwordSet: boolean
  duties: Array<{ code: string; permit: number }>
}

interface ParticipantLite { id: string; code: string; name: string; type: string; active: boolean }
interface AirportLite { iata: string; name: string; city: string }
interface DutyLite { code: string; name: string; active: boolean }

export function AgentUsers({ user, refreshToken }: { user: DemoUser; refreshToken?: number }) {
  const { toast } = useToast()
  const mayManage = can(user.role, 'user.manage') // ADMIN only · mirrored server-side

  const [users, setUsers] = useState<UserRow[]>([])
  const [participants, setParticipants] = useState<ParticipantLite[]>([])
  const [airports, setAirports] = useState<AirportLite[]>([])
  const [dutyCatalog, setDutyCatalog] = useState<DutyLite[]>([])
  const [busy, setBusy] = useState(false)

  const [open, setOpen] = useState(false)
  const [editId, setEditId] = useState<string | null>(null)
  const [username, setUsername] = useState('')
  const [form, setForm] = useState({
    participantId: '',
    lastName: '', firstName: '', middleInitial: '',
    email: '', phone: '', language: 'EN', station: '', office: '',
    remarks: '', untilDate: '', noPwdExpiration: false,
  })
  const [pw1, setPw1] = useState('')
  const [pw2, setPw2] = useState('')
  const [dutyRows, setDutyRows] = useState<Array<{ code: string; permit: number }>>([])
  const [dutyPick, setDutyPick] = useState('')
  const [permitPick, setPermitPick] = useState('0')

  const load = useCallback(async () => {
    try {
      const [u, p, a, d] = await Promise.all([
        api<{ users: UserRow[] }>('/api/users'),
        api<{ participants: ParticipantLite[] }>('/api/participants').catch(() => ({ participants: [] })),
        api<{ airports: AirportLite[] }>('/api/airports').catch(() => ({ airports: [] })),
        api<{ codes: DutyLite[] }>('/api/duty-codes').catch(() => ({ codes: [] })),
      ])
      setUsers(u.users)
      setParticipants(p.participants)
      setAirports(a.airports)
      setDutyCatalog(d.codes.filter((c) => c.active))
    } catch (e) {
      toast({ title: 'Load failed', description: (e as Error).message, variant: 'destructive' })
    }
  }, [toast])

  useEffect(() => {
    load()
  }, [load, refreshToken])

  // THIS page lists ONLY agent portal logins · staff identities live on
  // the User Accounts page (guests are the public role, listed nowhere)
  const agentUsers = useMemo(() => users.filter((u) => u.role === 'AGENT'), [users])
  const agentOffices = useMemo(() => participants.filter((p) => p.type === 'AGENT'), [participants])

  const openCreate = () => {
    setEditId(null)
    setUsername('')
    setPw1(''); setPw2('')
    setDutyRows([])
    setForm({
      participantId: agentOffices[0]?.id ?? '',
      lastName: '', firstName: '', middleInitial: '',
      email: '', phone: '', language: 'EN', station: '', office: '',
      remarks: '', untilDate: '', noPwdExpiration: false,
    })
    setOpen(true)
  }

  const openEdit = (u: UserRow) => {
    setEditId(u.id)
    setUsername(u.username)
    setPw1(''); setPw2('')
    setDutyRows(u.duties.map((d) => ({ code: d.code, permit: d.permit })))
    setForm({
      participantId: u.participantId ?? '',
      lastName: u.lastName ?? '', firstName: u.firstName ?? '', middleInitial: u.middleInitial ?? '',
      email: u.email ?? '', phone: u.phone ?? '', language: u.language || 'EN',
      station: u.station ?? '', office: u.office ?? '',
      remarks: u.remarks ?? '', untilDate: u.untilDate ? u.untilDate.slice(0, 10) : '',
      noPwdExpiration: u.pwdNoExpiration,
    })
    setOpen(true)
  }

  const addDuty = () => {
    if (!dutyPick || dutyRows.some((d) => d.code === dutyPick)) return
    setDutyRows([...dutyRows, { code: dutyPick, permit: Number(permitPick) || 0 }])
    setDutyPick('')
    setPermitPick('0')
  }

  /** create (POST /api/users/agent · role forced) or profile save (PATCH) */
  const save = async () => {
    setBusy(true)
    try {
      if (editId) {
        await api(`/api/users/${editId}`, {
          method: 'PATCH',
          // role is NOT part of this form · agent stays agent
          body: { ...form, email: form.email.trim(), untilDate: form.untilDate || '', dutyCodes: dutyRows },
          user,
        })
        toast({ title: 'Agent account updated', description: `${username} · changes audit-logged` })
      } else {
        await api('/api/users/agent', {
          method: 'POST',
          body: {
            username: normalizeUsername(username),
            ...form,
            email: form.email.trim(),
            untilDate: form.untilDate || '',
            dutyCodes: dutyRows,
            password: pw1 || undefined,
          },
          user,
        })
        toast({ title: 'Agent account created', description: `${username} → ${agentOffices.find((p) => p.id === form.participantId)?.code ?? ''} office` })
      }
      setOpen(false)
      load()
    } catch (e) {
      toast({ title: 'Failed', description: (e as Error).message, variant: 'destructive' })
    } finally {
      setBusy(false)
    }
  }

  /** password actions · POST /api/users/[id]/password (set | clear | policy) */
  const passwordAction = async (action: 'set' | 'clear') => {
    if (!editId) return
    setBusy(true)
    try {
      await api(`/api/users/${editId}/password`, {
        method: 'POST',
        body: action === 'set' ? { action, newPassword: pw1, retype: pw2, noExpiration: form.noPwdExpiration } : { action },
        user,
      })
      toast({ title: action === 'set' ? 'New password set' : 'Password cleared', description: `${username} · credential change audit-logged` })
      setPw1(''); setPw2('')
      load()
    } catch (e) {
      toast({ title: 'Failed', description: (e as Error).message, variant: 'destructive' })
    } finally {
      setBusy(false)
    }
  }

  const toggleNoExpiration = async (checked: boolean) => {
    setForm({ ...form, noPwdExpiration: checked })
    if (!editId) return
    try {
      await api(`/api/users/${editId}/password`, { method: 'POST', body: { action: 'policy', noExpiration: checked }, user })
    } catch (e) {
      toast({ title: 'Policy change failed', description: (e as Error).message, variant: 'destructive' })
    }
  }

  const emailOk = form.email.trim() === '' || FIELD_RULES.email(form.email.trim()).ok
  const phoneOk = form.phone.trim() === '' || FIELD_RULES.phone(form.phone.trim()).ok
  const nameOk = form.lastName.trim() !== '' && form.firstName.trim() !== ''
  const officeOk = form.participantId !== ''
  const userOk = FIELD_RULES.username(normalizeUsername(username)).ok
  const pwOk = pw1 === '' ? true : passwordPolicy(pw1).ok
  const pwMatch = pw1 === pw2
  const canSave = mayManage && !busy && nameOk && emailOk && phoneOk && pwOk && pwMatch && (editId ? true : officeOk && userOk)

  const selectedEdit = editId ? users.find((u) => u.id === editId) : null
  const pwdStatus = selectedEdit
    ? selectedEdit.passwordSet
      ? selectedEdit.pwdNoExpiration
        ? `Set ${fmtDate(selectedEdit.pwdSetAt)} · never expires`
        : `Set ${fmtDate(selectedEdit.pwdSetAt)} · expires after 90 days`
      : 'No password · demo login only'
    : ''

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="max-w-2xl text-xs text-muted-foreground">
          Agent portal accounts · the <span className="font-semibold text-foreground">separate page</span> for forwarder logins.
          Every account is bound to an AGENT office and inherits its data scope; the role is forced server-side.
          Airline / GHA / GSA staff accounts live on the <span className="font-semibold text-foreground">User Accounts</span> page.
        </p>
        <div className="flex items-center gap-2">
          {mayManage ? (
            <Button size="sm" className="h-8 text-xs" onClick={openCreate} disabled={agentOffices.length === 0}
              title={agentOffices.length === 0 ? 'Register an AGENT participant first (Admin → Participants)' : undefined}>
              <UserPlus className="h-3.5 w-3.5 mr-1" /> New Agent User
            </Button>
          ) : (
            <span className="flex items-center gap-1.5 text-[11px] text-muted-foreground"><Eye className="h-3.5 w-3.5" /> Read-only · user.manage (ADMIN) required</span>
          )}
          <Button variant="outline" size="icon" className="h-8 w-8" onClick={() => load()} aria-label="Reload agent users"><RefreshCw className="h-3.5 w-3.5" /></Button>
        </div>
      </div>

      <Card>
        <CardContent className="p-0">
          <div className="max-h-[62vh] overflow-auto scroll-thin">
            <Table>
              <TableHeader className="sticky top-0 bg-card z-10">
                <TableRow>
                  <TableHead>User ID</TableHead><TableHead>Name</TableHead><TableHead>Agent office</TableHead>
                  <TableHead>Contact</TableHead><TableHead>Duty codes</TableHead>
                  <TableHead>Until</TableHead><TableHead>Last use</TableHead><TableHead>Password</TableHead>
                  <TableHead>Active</TableHead><TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {agentUsers.map((u) => (
                  <TableRow key={u.id}>
                    <TableCell className="font-mono text-xs font-semibold">{u.username}<div className="text-[10px] font-normal text-muted-foreground">{u.language}</div></TableCell>
                    <TableCell className="text-xs">{u.name}<div className="text-[10px] text-muted-foreground">{[u.office, u.station].filter(Boolean).join(' · ') || '-'}</div></TableCell>
                    <TableCell className="text-xs">{u.participant ? <><span className="font-mono font-semibold">{u.participant.code}</span> · {u.participant.name}</> : '-'}</TableCell>
                    <TableCell className="text-xs">{u.email ?? '-'}<div className="text-[10px] text-muted-foreground">{u.phone ?? ''}</div></TableCell>
                    <TableCell>
                      <div className="flex flex-wrap gap-1">
                        {u.duties.slice(0, 3).map((d) => <TagBadge key={d.code} label={d.code} text={`P${d.permit}`} />)}
                        {u.duties.length > 3 && <span className="text-[10px] text-muted-foreground">+{u.duties.length - 3}</span>}
                        {u.duties.length === 0 && <span className="text-[10px] text-muted-foreground">role matrix</span>}
                      </div>
                    </TableCell>
                    <TableCell className="text-[11px]">{u.untilDate ? new Date(u.untilDate).toLocaleDateString('en-GB') : '∞'}</TableCell>
                    <TableCell className="text-[11px] text-muted-foreground">{fmtDate(u.lastUseAt)}</TableCell>
                    <TableCell><TagBadge label={u.passwordSet ? 'SET' : 'NO PWD'} text={u.passwordSet ? (u.pwdNoExpiration ? 'no exp' : '90d') : 'demo login'} /></TableCell>
                    <TableCell><TagBadge label={u.active ? 'CONFIRMED' : 'CANCELLED'} text={u.active ? 'yes' : 'no'} /></TableCell>
                    <TableCell className="text-right">
                      {mayManage ? (
                        <Button variant="ghost" size="sm" className="h-7 px-2 text-[11px]" onClick={() => openEdit(u)} aria-label={`Edit agent account ${u.username}`}>
                          <Pencil className="h-3 w-3 mr-1" /> Edit
                        </Button>
                      ) : (
                        <span className="text-[10px] text-muted-foreground">-</span>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
                {agentUsers.length === 0 && (
                  <TableRow><TableCell colSpan={10} className="py-8 text-center text-xs text-muted-foreground">No agent accounts yet · register an AGENT participant, then create its logins here.</TableCell></TableRow>
                )}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>

      {/* ----------------------------------------------
          AGENT FORM · simplified office-bound screen
      ----------------------------------------------- */}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[88vh] w-[calc(100vw-2rem)] sm:max-w-3xl overflow-y-auto scroll-thin">
          <DialogHeader>
            <DialogTitle>{editId ? `Edit agent account · ${username}` : 'New agent user · portal login'}</DialogTitle>
            <p className="text-xs text-muted-foreground">
              Office-bound account · the login scopes to the selected agent office (bookings, AWBs and claims it
              creates belong to that participant). The role is always AGENT — staff roles are on the User Accounts page.
            </p>
          </DialogHeader>

          <div className="space-y-4">
            {/* identity & office */}
            <section className="space-y-3">
              <p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Identity &amp; office</p>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                {editId ? (
                  <div className="space-y-1.5">
                    <Label>User ID (fixed)</Label>
                    <Input value={username} disabled className="font-mono text-xs" />
                  </div>
                ) : (
                  <HelpField label="User ID · login" rule="username" required mono maxLength={24}
                    value={username} onChange={(v) => setUsername(normalizeUsername(v))} placeholder="agent.alnoor2" />
                )}
                <div className="space-y-1.5">
                  <Label>Agent office *</Label>
                  <Select value={form.participantId || 'none'} onValueChange={(v) => setForm({ ...form, participantId: v === 'none' ? '' : v })} disabled={Boolean(editId)}>
                    <SelectTrigger className="w-full min-w-0 [&>span]:truncate [&>span]:block [&>span]:overflow-hidden"><SelectValue placeholder="Pick office…" /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none" disabled>Pick office…</SelectItem>
                      {agentOffices.map((p) => <SelectItem key={p.id} value={p.id}>{p.code} · {p.name}</SelectItem>)}
                    </SelectContent>
                  </Select>
                  <p className="text-[10px] text-muted-foreground">{editId ? 'Office link is fixed · re-registration scope' : 'Only AGENT-type participants (Admin → Participants)'}</p>
                </div>
                <div className="space-y-1.5">
                  <Label className="whitespace-nowrap"><span>Until date</span> <span className="whitespace-nowrap text-[10px] font-normal text-muted-foreground">· portal access window</span></Label>
                  <Input type="date" value={form.untilDate} onChange={(e) => setForm({ ...form, untilDate: e.target.value })} className="w-full text-xs" />
                </div>
                <HelpField label="Last name" rule={() => ({ ok: form.lastName.trim().length > 0 })} required value={form.lastName} onChange={(v) => setForm({ ...form, lastName: v })} placeholder="Sheikh" />
                <HelpField label="First name" rule={() => ({ ok: form.firstName.trim().length > 0 })} required value={form.firstName} onChange={(v) => setForm({ ...form, firstName: v })} placeholder="Imran" />
                <HelpField label="Middle initial" rule={() => ({ ok: true })} maxLength={2} value={form.middleInitial} onChange={(v) => setForm({ ...form, middleInitial: v.replace(/[^A-Za-z]/g, '').toUpperCase() })} placeholder="A" />
              </div>
            </section>

            {/* contact */}
            <section className="space-y-3 border-t pt-4">
              <p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Contact</p>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                <div className="space-y-1.5">
                  <Label>Language</Label>
                  <Select value={form.language} onValueChange={(v) => setForm({ ...form, language: v })}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>{USER_LANGUAGES.map((l) => <SelectItem key={l.value} value={l.value}>{l.label}</SelectItem>)}</SelectContent>
                  </Select>
                </div>
                <HelpField label="Phone" rule="phone" value={form.phone} onChange={(v) => setForm({ ...form, phone: v })} placeholder="+92 321 745 9911" />
                <HelpField label="E-mail" rule="email" inputMode="email" value={form.email} onChange={(v) => setForm({ ...form, email: v })} placeholder="imran@alnoorcargo.pk" />
                <div className="space-y-1.5">
                  <Label>Station</Label>
                  <Select value={form.station || 'none'} onValueChange={(v) => setForm({ ...form, station: v === 'none' ? '' : v })}>
                    <SelectTrigger><SelectValue placeholder="None" /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">None</SelectItem>
                      {airports.map((a) => <SelectItem key={a.iata} value={a.iata}>{a.iata} · {a.city}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
                <HelpField label="Office / branch" rule={() => ({ ok: true })} value={form.office} onChange={(v) => setForm({ ...form, office: v })} placeholder="Al-Noor, Branch 2" className="sm:col-span-2" />
              </div>
              <div className="space-y-1.5">
                <Label>Remarks</Label>
                <Textarea value={form.remarks} onChange={(e) => setForm({ ...form, remarks: e.target.value })} placeholder="Office notes · who owns this login, counter hours..." className="min-h-14 text-xs" />
              </div>
            </section>

            {/* duty codes */}
            <section className="space-y-3 border-t pt-4">
              <p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Duty codes <span className="text-[10px] font-normal text-muted-foreground">(portal screens · permit 0-9)</span></p>
              <div className="min-h-20 rounded-md border divide-y">
                {dutyRows.length === 0 && <p className="p-3 text-[11px] text-muted-foreground">No duty codes · the account runs on the AGENT role permission matrix (booking.*own, awb.read, track…).</p>}
                {dutyRows.map((d, i) => (
                  <div key={d.code} className="flex items-center gap-2 px-2.5 py-1.5 text-xs">
                    <span className="w-5 text-muted-foreground">{i + 1}.</span>
                    <span className="font-mono font-semibold">{d.code}</span>
                    <span className="truncate text-[10px] text-muted-foreground">{dutyCatalog.find((c) => c.code === d.code)?.name ?? ''}</span>
                    <span className="ml-auto rounded bg-secondary px-1.5 py-0.5 font-mono text-[10px] font-semibold text-secondary-foreground">P{d.permit}</span>
                    <button className="rounded p-0.5 text-muted-foreground hover:bg-destructive/10 hover:text-destructive" onClick={() => setDutyRows(dutyRows.filter((x) => x.code !== d.code))} aria-label={`Remove duty ${d.code}`}><X className="h-3.5 w-3.5" /></button>
                  </div>
                ))}
              </div>
              <div className="flex gap-2">
                <Select value={dutyPick || 'none'} onValueChange={(v) => setDutyPick(v === 'none' ? '' : v)}>
                  <SelectTrigger className="h-8 flex-1 text-xs"><SelectValue placeholder="Duty code…" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none" disabled>Duty code…</SelectItem>
                    {dutyCatalog.filter((c) => !dutyRows.some((r) => r.code === c.code)).map((c) => <SelectItem key={c.code} value={c.code}>{c.code} · {c.name}</SelectItem>)}
                  </SelectContent>
                </Select>
                <Select value={permitPick} onValueChange={setPermitPick}>
                  <SelectTrigger className="h-8 w-16 text-xs"><SelectValue /></SelectTrigger>
                  <SelectContent>{Array.from({ length: MAX_DUTY_PERMIT + 1 }, (_, i) => <SelectItem key={i} value={String(i)}>P{i}</SelectItem>)}</SelectContent>
                </Select>
                <Button variant="outline" size="sm" className="h-8" disabled={!dutyPick} onClick={addDuty}>Add</Button>
              </div>
            </section>

            {/* password block */}
            <section className="space-y-3 border-t pt-4">
              <div className="flex items-center justify-between">
                <p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Password</p>
                {editId && <p className="text-[11px] text-muted-foreground">{pwdStatus}</p>}
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label>New password</Label>
                  <Input type="password" value={pw1} onChange={(e) => setPw1(e.target.value)} autoComplete="new-password" className="text-xs" />
                  {pw1 !== '' && !passwordPolicy(pw1).ok && <p className="text-[11px] text-red-600">{passwordPolicy(pw1).msg}</p>}
                </div>
                <div className="space-y-1.5">
                  <Label>Retype password</Label>
                  <Input type="password" value={pw2} onChange={(e) => setPw2(e.target.value)} autoComplete="new-password" className={`text-xs ${pw2 !== '' && !pwMatch ? 'border-red-400' : ''}`} />
                  {pw2 !== '' && !pwMatch && <p className="text-[11px] text-red-600">Does not match the new password</p>}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                <label className="flex items-center gap-2 text-xs">
                  <Switch checked={form.noPwdExpiration} onCheckedChange={toggleNoExpiration} aria-label="No password expiration" />
                  No Pwd Expiration
                </label>
                {editId && (
                  <>
                    <Button variant="outline" size="sm" className="h-8 text-xs" disabled={busy || pw1 === '' || !passwordPolicy(pw1).ok || !pwMatch} onClick={() => passwordAction('set')}>
                      <KeyRound className="h-3.5 w-3.5 mr-1" /> Set new password
                    </Button>
                    <Button variant="destructive" size="sm" className="h-8 text-xs" disabled={busy} onClick={() => passwordAction('clear')}>
                      Clear Password
                    </Button>
                  </>
                )}
                <p className="text-[10px] text-muted-foreground">
                  {editId ? 'Credential changes are separate audit events (PASSWORD.SET · PASSWORD.CLEAR).' : 'Leave empty for a passwordless demo login · policy: 8–16 chars, letters and digits (Admin → Password Policy).'}
                </p>
              </div>
            </section>
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
            <Button
              onClick={save}
              disabled={!canSave}
              title={!mayManage ? 'user.manage (ADMIN) required' : !officeOk ? 'Agent office required' : !nameOk ? 'Last + first name required' : !userOk ? 'User ID format invalid' : !pwMatch ? 'Passwords do not match' : undefined}
            >
              {editId ? 'Save changes' : 'Create agent user'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
