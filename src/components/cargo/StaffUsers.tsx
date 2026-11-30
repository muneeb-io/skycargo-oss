'use client'

/**
 * USER ACCOUNTS · staff page (Airline / GHA / GSA)
 *
 * The full Cargospot "User" screen port — every field of the legacy form
 * lives here, split into the same sections (user info · employee info ·
 * contact · business access · station list box · duty code list box ·
 * password block). AGENT accounts are deliberately NOT created here:
 * they have their own page (AgentUsers) per the operator's request —
 * this screen filters them out of the table and the form enforces the
 * staff role set.
 *
 * Concurrency awareness (the 1000-user requirement): the shell renders
 * the presence strip above this component for pageKey "user-accounts",
 * and USER.* / PASSWORD.* audit events surface in its update feed, so two
 * admins maintaining accounts see each other and each other's changes.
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
import { RefreshCw, UserPlus, Pencil, KeyRound, Eye, UsersRound, X } from 'lucide-react'
import { TagBadge } from './shared'
import { fmtDate, api, type DemoUser } from './client-api'
import { HelpField, FIELD_RULES } from './field-help'
import { can } from '@/lib/cargo/constants'
import {
  STAFF_ROLES, USER_LANGUAGES, MAX_DUTY_PERMIT,
  passwordPolicy, normalizeUsername, LANDING_MODULES,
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
  agentParticipantId: string | null
  agentParticipant: { code: string; name: string } | null
  lastName: string | null
  firstName: string | null
  middleInitial: string | null
  allowNonSso: boolean
  employeeNo: string | null
  managerEmployeeNo: string | null
  jobTitle: string | null
  language: string
  phone: string | null
  remarks: string | null
  dutyText: string | null
  untilDate: string | null
  lastUseAt: string | null
  forCarrier: string | null
  defaultCarrier: string | null
  carrierGroup: string | null
  cashBox: string | null
  moduleKey: string | null
  isGuest: boolean
  customsRef: string | null
  office: string | null
  station: string | null
  accountStationList: boolean
  pwdNoExpiration: boolean
  pwdSetAt: string | null
  passwordSet: boolean
  stations: Array<{ station: string; seq: number }>
  duties: Array<{ code: string; permit: number }>
}

interface ParticipantLite { id: string; code: string; name: string; type: string }
interface AirportLite { iata: string; name: string; city: string }
interface DutyLite { code: string; name: string; active: boolean }

const emptyForm = {
  role: 'AIRLINE_STAFF',
  lastName: '', firstName: '', middleInitial: '',
  allowNonSso: true,
  employeeNo: '', managerEmployeeNo: '', jobTitle: '',
  language: 'EN', phone: '', email: '', remarks: '', dutyText: '',
  untilDate: '',
  forCarrier: '', defaultCarrier: '', carrierGroup: '', cashBox: '',
  moduleKey: '', agentParticipantId: '', isGuest: false, customsRef: '',
  station: '', office: '', accountStationList: false,
  noPwdExpiration: false,
}

export function StaffUsers({ user, refreshToken }: { user: DemoUser; refreshToken?: number }) {
  const { toast } = useToast()
  const mayManage = can(user.role, 'user.manage') // ADMIN only · same gate as the API

  const [users, setUsers] = useState<UserRow[]>([])
  const [participants, setParticipants] = useState<ParticipantLite[]>([])
  const [airports, setAirports] = useState<AirportLite[]>([])
  const [dutyCatalog, setDutyCatalog] = useState<DutyLite[]>([])
  const [busy, setBusy] = useState(false)

  // create/edit dialog
  const [open, setOpen] = useState(false)
  const [editId, setEditId] = useState<string | null>(null)
  const [form, setForm] = useState(emptyForm)
  const [username, setUsername] = useState('')
  const [pw1, setPw1] = useState('')
  const [pw2, setPw2] = useState('')
  const [stationRows, setStationRows] = useState<string[]>([])
  const [dutyRows, setDutyRows] = useState<Array<{ code: string; permit: number }>>([])
  const [stPick, setStPick] = useState('')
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

  // staff table = everything except agent portal logins and guests · the
  // agent rows belong to the separate Agent Users page (user request)
  const staffUsers = useMemo(() => users.filter((u) => u.role !== 'AGENT' && u.role !== 'GUEST'), [users])
  const agentOffices = useMemo(() => participants.filter((p) => p.type === 'AGENT'), [participants])

  const openCreate = () => {
    setEditId(null)
    setUsername('')
    setPw1(''); setPw2('')
    setStationRows([])
    setDutyRows([])
    setForm(emptyForm)
    setOpen(true)
  }

  const openEdit = (u: UserRow) => {
    setEditId(u.id)
    setUsername(u.username)
    setPw1(''); setPw2('')
    setStationRows(u.stations.map((s) => s.station))
    setDutyRows(u.duties.map((d) => ({ code: d.code, permit: d.permit })))
    setForm({
      role: u.role,
      lastName: u.lastName ?? '', firstName: u.firstName ?? '', middleInitial: u.middleInitial ?? '',
      allowNonSso: u.allowNonSso,
      employeeNo: u.employeeNo ?? '', managerEmployeeNo: u.managerEmployeeNo ?? '', jobTitle: u.jobTitle ?? '',
      language: u.language || 'EN', phone: u.phone ?? '', email: u.email ?? '', remarks: u.remarks ?? '', dutyText: u.dutyText ?? '',
      untilDate: u.untilDate ? u.untilDate.slice(0, 10) : '',
      forCarrier: u.forCarrier ?? '', defaultCarrier: u.defaultCarrier ?? '', carrierGroup: u.carrierGroup ?? '', cashBox: u.cashBox ?? '',
      moduleKey: u.moduleKey ?? '', agentParticipantId: u.agentParticipantId ?? '', isGuest: u.isGuest, customsRef: u.customsRef ?? '',
      station: u.station ?? '', office: u.office ?? '', accountStationList: u.accountStationList,
      noPwdExpiration: u.pwdNoExpiration,
    })
    setOpen(true)
  }

  const addStation = () => {
    if (!stPick || stationRows.includes(stPick)) return
    setStationRows([...stationRows, stPick])
    setStPick('')
  }
  const addDuty = () => {
    if (!dutyPick || dutyRows.some((d) => d.code === dutyPick)) return
    setDutyRows([...dutyRows, { code: dutyPick, permit: Number(permitPick) || 0 }])
    setDutyPick('')
    setPermitPick('0')
  }

  /** create OR save · POST /api/users (staff, full form) vs PATCH /api/users/[id] */
  const save = async () => {
    setBusy(true)
    try {
      const payload = {
        username: normalizeUsername(username),
        ...form,
        email: form.email.trim(),
        untilDate: form.untilDate || '',
        stations: stationRows,
        dutyCodes: dutyRows,
      }
      if (editId) {
        const { username: _u, ...patch } = payload
        await api(`/api/users/${editId}`, { method: 'PATCH', body: patch, user })
        toast({ title: 'Account updated', description: `${username} · changes audit-logged` })
      } else {
        await api('/api/users', {
          method: 'POST',
          // password travels with the create · policy enforced server-side
          body: { ...payload, password: pw1 || undefined, noPwdExpiration: form.noPwdExpiration },
          user,
        })
        toast({ title: 'Staff account created', description: `${username} (${form.role}) can sign in now` })
      }
      setOpen(false)
      load()
    } catch (e) {
      toast({ title: 'Failed', description: (e as Error).message, variant: 'destructive' })
    } finally {
      setBusy(false)
    }
  }

  /** password actions (edit mode) · POST /api/users/[id]/password */
  const setPassword = async (action: 'set' | 'clear') => {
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
    if (!editId) return // create mode · travels with the create payload
    try {
      await api(`/api/users/${editId}/password`, { method: 'POST', body: { action: 'policy', noExpiration: checked }, user })
    } catch (e) {
      toast({ title: 'Policy change failed', description: (e as Error).message, variant: 'destructive' })
    }
  }

  // ---- submit guards (the face advises, these disable the button) ----
  const emailOk = form.email.trim() === '' || FIELD_RULES.email(form.email.trim()).ok
  const phoneOk = form.phone.trim() === '' || FIELD_RULES.phone(form.phone.trim()).ok
  const empOk = form.employeeNo.trim() === '' || FIELD_RULES.employeeNo(form.employeeNo.trim()).ok
  const nameOk = form.lastName.trim() !== '' && form.firstName.trim() !== ''
  const userOk = FIELD_RULES.username(normalizeUsername(username)).ok
  const pwOk = pw1 === '' ? true : passwordPolicy(pw1).ok
  const pwMatch = pw1 === pw2
  const canSave = mayManage && !busy && nameOk && userOk && emailOk && phoneOk && empOk && pwOk && pwMatch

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
          Staff account maintenance · the full staff user form for <span className="font-semibold text-foreground">Airline / GHA / GSA</span> identities.
          Agent portal logins are maintained on the separate <span className="font-semibold text-foreground">Agent Users</span> page.
          Creating and editing needs <span className="font-mono">user.manage</span> (ADMIN).
        </p>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" className="h-8 text-xs" onClick={() => { window.location.hash = '#/agent-users' }}>
            <UsersRound className="h-3.5 w-3.5 mr-1" /> Agent Users page
          </Button>
          {mayManage ? (
            <Button size="sm" className="h-8 text-xs" onClick={openCreate}>
              <UserPlus className="h-3.5 w-3.5 mr-1" /> New Staff User
            </Button>
          ) : (
            <span className="flex items-center gap-1.5 text-[11px] text-muted-foreground"><Eye className="h-3.5 w-3.5" /> Read-only · user.manage (ADMIN) required</span>
          )}
          <Button variant="outline" size="icon" className="h-8 w-8" onClick={() => load()} aria-label="Reload accounts"><RefreshCw className="h-3.5 w-3.5" /></Button>
        </div>
      </div>

      <Card>
        <CardContent className="p-0">
          <div className="max-h-[62vh] overflow-auto scroll-thin">
            <Table>
              <TableHeader className="sticky top-0 bg-card z-10">
                <TableRow>
                  <TableHead>User ID</TableHead><TableHead>Name</TableHead><TableHead>Role</TableHead>
                  <TableHead>Employee</TableHead><TableHead>Stations</TableHead><TableHead>Duty codes</TableHead>
                  <TableHead>Until</TableHead><TableHead>Last use</TableHead><TableHead>Password</TableHead>
                  <TableHead>Active</TableHead><TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {staffUsers.map((u) => (
                  <TableRow key={u.id}>
                    <TableCell className="font-mono text-xs font-semibold">{u.username}
                      <div className="text-[10px] font-normal text-muted-foreground">{u.language} · {u.allowNonSso ? 'non-SSO allowed' : 'SSO only'}</div>
                    </TableCell>
                    <TableCell className="text-xs">{u.name}
                      <div className="text-[10px] text-muted-foreground">{[u.office, u.station].filter(Boolean).join(' · ') || '-'}</div>
                    </TableCell>
                    <TableCell><TagBadge label={u.role} /></TableCell>
                    <TableCell className="text-xs">{u.employeeNo ?? '-'}<div className="text-[10px] text-muted-foreground">{u.jobTitle ?? ''}</div></TableCell>
                    <TableCell className="font-mono text-[11px]">{u.stations.map((s) => s.station).join(', ') || u.station || '-'}</TableCell>
                    <TableCell>
                      <div className="flex flex-wrap gap-1">
                        {u.duties.slice(0, 3).map((d) => <TagBadge key={d.code} label={d.code} text={`P${d.permit}`} />)}
                        {u.duties.length > 3 && <span className="text-[10px] text-muted-foreground">+{u.duties.length - 3}</span>}
                        {u.duties.length === 0 && <span className="text-[10px] text-muted-foreground">-</span>}
                      </div>
                    </TableCell>
                    <TableCell className="text-[11px]">{u.untilDate ? new Date(u.untilDate).toLocaleDateString('en-GB') : '∞'}</TableCell>
                    <TableCell className="text-[11px] text-muted-foreground">{fmtDate(u.lastUseAt)}</TableCell>
                    <TableCell>
                      <TagBadge label={u.passwordSet ? 'SET' : 'NO PWD'} text={u.passwordSet ? (u.pwdNoExpiration ? 'no exp' : '90d') : 'demo login'} />
                    </TableCell>
                    <TableCell><TagBadge label={u.active ? 'CONFIRMED' : 'CANCELLED'} text={u.active ? 'yes' : 'no'} /></TableCell>
                    <TableCell className="text-right">
                      {mayManage ? (
                        <Button variant="ghost" size="sm" className="h-7 px-2 text-[11px]" onClick={() => openEdit(u)} aria-label={`Edit account ${u.username}`}>
                          <Pencil className="h-3 w-3 mr-1" /> Edit
                        </Button>
                      ) : (
                        <span className="text-[10px] text-muted-foreground">-</span>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
                {staffUsers.length === 0 && (
                  <TableRow><TableCell colSpan={11} className="py-8 text-center text-xs text-muted-foreground">No staff accounts yet · create the first one.</TableCell></TableRow>
                )}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>

      {/* ----------------------------------------------------------
          FULL STAFF FORM · legacy-standard account layout
      ----------------------------------------------------------- */}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[88vh] max-w-4xl overflow-y-auto scroll-thin">
          <DialogHeader>
            <DialogTitle>{editId ? `Edit staff account · ${username}` : 'New staff user · Airline / GHA / GSA'}</DialogTitle>
            <p className="text-xs text-muted-foreground">
              Every field of the staff user screen · sections top-to-bottom: user info, employee info,
              contact, business access, station &amp; duty list boxes, password. Changes are audit-logged.
            </p>
          </DialogHeader>

          <div className="space-y-4">
            {/* 1 · user information */}
            <section className="space-y-3">
              <p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">User information</p>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                <HelpField label="User ID · login" rule="username" required mono maxLength={24}
                  value={username}
                  onChange={(v) => setUsername(normalizeUsername(v))}
                  placeholder="ops.khi"
                  hint={editId ? 'Login ID is fixed · audit trail stability' : 'Lowercase letters, digits, dots, underscores'}
                  className={editId ? 'opacity-80' : ''}
                />
                <div className="space-y-1.5">
                  <Label>Until date <span className="text-[10px] text-muted-foreground">(account expiry)</span></Label>
                  <Input type="date" value={form.untilDate} onChange={(e) => setForm({ ...form, untilDate: e.target.value })} className="text-xs" />
                  <p className="text-[10px] text-muted-foreground">Empty = the account never expires</p>
                </div>
                <div className="space-y-1.5">
                  <Label>Last use</Label>
                  <Input value={editId ? fmtDate(selectedEdit?.lastUseAt) : '—'} disabled className="font-mono text-xs" />
                  <p className="text-[10px] text-muted-foreground">Refreshed by page activity (presence heartbeat)</p>
                </div>
                <HelpField label="Last name" rule={() => ({ ok: form.lastName.trim().length > 0 })} required value={form.lastName} onChange={(v) => setForm({ ...form, lastName: v })} placeholder="Raza" />
                <HelpField label="First name" rule={() => ({ ok: form.firstName.trim().length > 0 })} required value={form.firstName} onChange={(v) => setForm({ ...form, firstName: v })} placeholder="Ahmed" />
                <HelpField label="Middle initial" rule={() => ({ ok: true })} maxLength={2} value={form.middleInitial} onChange={(v) => setForm({ ...form, middleInitial: v.replace(/[^A-Za-z]/g, '').toUpperCase() })} placeholder="K" hint="One letter, optional" />
                <div className="space-y-1.5">
                  <Label>Role *</Label>
                  <Select value={form.role} onValueChange={(v) => setForm({ ...form, role: v })}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>{STAFF_ROLES.map((r) => <SelectItem key={r} value={r}>{r}</SelectItem>)}</SelectContent>
                  </Select>
                  <p className="text-[10px] text-muted-foreground">Airline staff · GHA · GSA · MANAGEMENT · ADMIN (agent logins live on the agent page)</p>
                </div>
                <label className="flex items-center gap-2 pt-5 text-xs">
                  <Switch checked={form.allowNonSso} onCheckedChange={(v) => setForm({ ...form, allowNonSso: v })} aria-label="Allow Non-SSO access" />
                  Allow Non-SSO Access
                </label>
                <p className="pt-5 text-[10px] text-muted-foreground">Off = the login only works through the company SSO · on this open-source deployment SSO is not wired, keep it on.</p>
              </div>
            </section>

            {/* 2 · employee information */}
            <section className="space-y-3 border-t pt-4">
              <p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Employee information</p>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                <HelpField label="Employee #" rule="employeeNo" mono value={form.employeeNo} onChange={(v) => setForm({ ...form, employeeNo: v })} placeholder="SQX-10241" />
                <HelpField label="Manager Employee ID" rule="employeeNo" mono value={form.managerEmployeeNo} onChange={(v) => setForm({ ...form, managerEmployeeNo: v })} placeholder="SQX-01007" hint="Approval chain · the manager's employee number" />
                <HelpField label="Job title" rule={() => ({ ok: true })} value={form.jobTitle} onChange={(v) => setForm({ ...form, jobTitle: v })} placeholder="Cargo Operations Officer" />
              </div>
            </section>

            {/* 3 · contact & duty */}
            <section className="space-y-3 border-t pt-4">
              <p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Contact &amp; duty</p>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                <div className="space-y-1.5">
                  <Label>Language</Label>
                  <Select value={form.language} onValueChange={(v) => setForm({ ...form, language: v })}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>{USER_LANGUAGES.map((l) => <SelectItem key={l.value} value={l.value}>{l.label}</SelectItem>)}</SelectContent>
                  </Select>
                </div>
                <HelpField label="Phone" rule="phone" value={form.phone} onChange={(v) => setForm({ ...form, phone: v })} placeholder="+92 300 841 2244" />
                <HelpField label="E-mail" rule="email" inputMode="email" value={form.email} onChange={(v) => setForm({ ...form, email: v })} placeholder="ahmed.raza@airline.com" />
                <HelpField label="Duty · position summary" rule={() => ({ ok: true })} value={form.dutyText} onChange={(v) => setForm({ ...form, dutyText: v })} placeholder="Export acceptance, manifest, ULD control" className="sm:col-span-2" hint="Free text · the formal permissions live in the duty-code list box below" />
              </div>
              <div className="space-y-1.5">
                <Label>Remarks</Label>
                <Textarea value={form.remarks} onChange={(e) => setForm({ ...form, remarks: e.target.value })} placeholder="Internal notes · backfill, temporary privileges, handover context..." className="min-h-14 text-xs" />
              </div>
            </section>

            {/* 4 · business access */}
            <section className="space-y-3 border-t pt-4">
              <p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Business access</p>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                <HelpField label="For carrier" rule={() => ({ ok: true })} mono upper maxLength={8} value={form.forCarrier} onChange={(v) => setForm({ ...form, forCarrier: v.toUpperCase() })} placeholder="SQX" hint="Carrier code(s) this user acts for · interline desk" />
                <HelpField label="Default carrier" rule={() => ({ ok: true })} mono upper maxLength={8} value={form.defaultCarrier} onChange={(v) => setForm({ ...form, defaultCarrier: v.toUpperCase() })} placeholder="SQX" hint="Preselected on carrier-bound screens" />
                <HelpField label="Carrier group" rule={() => ({ ok: true })} value={form.carrierGroup} onChange={(v) => setForm({ ...form, carrierGroup: v })} placeholder="U2-GROUP" hint="Commercial carrier-group membership label" />
                <HelpField label="Cash box" rule={() => ({ ok: true })} value={form.cashBox} onChange={(v) => setForm({ ...form, cashBox: v })} placeholder="LHE-CASH-02" hint="Station cash drawer for counter / CASS sales" />
                <div className="space-y-1.5">
                  <Label>Module · landing screen</Label>
                  <Select value={form.moduleKey || 'none'} onValueChange={(v) => setForm({ ...form, moduleKey: v === 'none' ? '' : v })}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">Default (Dashboard)</SelectItem>
                      {LANDING_MODULES.filter((m) => m !== 'dashboard').map((m) => <SelectItem key={m} value={m}>{m}</SelectItem>)}
                    </SelectContent>
                  </Select>
                  <p className="text-[10px] text-muted-foreground">The screen this account opens after sign-in</p>
                </div>
                <div className="space-y-1.5">
                  <Label>Agent · office link</Label>
                  <Select value={form.agentParticipantId || 'none'} onValueChange={(v) => setForm({ ...form, agentParticipantId: v === 'none' ? '' : v })}>
                    <SelectTrigger><SelectValue placeholder="None" /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">None</SelectItem>
                      {agentOffices.map((p) => <SelectItem key={p.id} value={p.id}>{p.code} · {p.name}</SelectItem>)}
                    </SelectContent>
                  </Select>
                  <p className="text-[10px] text-muted-foreground">The agent office this staff user handles bookings for</p>
                </div>
                <HelpField label="Customs ref." rule={() => ({ ok: true })} value={form.customsRef} onChange={(v) => setForm({ ...form, customsRef: v })} placeholder="CUS-LHE-88231" hint="Customs registration of this user / office" />
                <div className="space-y-1.5">
                  <Label>Station · home</Label>
                  <Select value={form.station || 'none'} onValueChange={(v) => setForm({ ...form, station: v === 'none' ? '' : v })}>
                    <SelectTrigger><SelectValue placeholder="None" /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">None</SelectItem>
                      {airports.map((a) => <SelectItem key={a.iata} value={a.iata}>{a.iata} · {a.name}</SelectItem>)}
                    </SelectContent>
                  </Select>
                  <p className="text-[10px] text-muted-foreground">Echoed on edit locks &amp; presence</p>
                </div>
                <HelpField label="Office" rule={() => ({ ok: true })} value={form.office} onChange={(v) => setForm({ ...form, office: v })} placeholder="Cargo Village, Lahore" />
                <label className="flex items-center gap-2 pt-1 text-xs sm:col-span-2">
                  <Switch checked={form.accountStationList} onCheckedChange={(v) => setForm({ ...form, accountStationList: v })} aria-label="Account station list" />
                  Account Station List · the station list below also defines this user&apos;s ACCOUNTING stations (CASS billing view)
                </label>
                <label className="flex items-center gap-2 pt-1 text-xs">
                  <Switch checked={form.isGuest} onCheckedChange={(v) => setForm({ ...form, isGuest: v })} aria-label="Is guest" />
                  Is Guest · restricted read-only visitor flag
                </label>
              </div>
            </section>

            {/* 5 · list boxes (station / duty code) — the Cargospot two-column block */}
            <section className="space-y-3 border-t pt-4">
              <p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Station &amp; duty code lists</p>
              <div className="grid gap-4 sm:grid-cols-2">
                {/* station list box */}
                <div className="space-y-2">
                  <Label>Station list <span className="text-[10px] text-muted-foreground">({stationRows.length} rows)</span></Label>
                  <div className="min-h-28 rounded-md border divide-y">
                    {stationRows.length === 0 && <p className="p-3 text-[11px] text-muted-foreground">No stations · the account falls back to its home station only.</p>}
                    {stationRows.map((s, i) => (
                      <div key={s} className="flex items-center gap-2 px-2.5 py-1.5 text-xs">
                        <span className="w-5 text-muted-foreground">{i + 1}.</span>
                        <span className="font-mono font-semibold">{s}</span>
                        <span className="truncate text-[10px] text-muted-foreground">{airports.find((a) => a.iata === s)?.name ?? ''}</span>
                        <button className="ml-auto rounded p-0.5 text-muted-foreground hover:bg-destructive/10 hover:text-destructive" onClick={() => setStationRows(stationRows.filter((x) => x !== s))} aria-label={`Remove station ${s}`}><X className="h-3.5 w-3.5" /></button>
                      </div>
                    ))}
                  </div>
                  <div className="flex gap-2">
                    <Select value={stPick || 'none'} onValueChange={(v) => setStPick(v === 'none' ? '' : v)}>
                      <SelectTrigger className="h-8 flex-1 text-xs"><SelectValue placeholder="Pick station…" /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="none" disabled>Pick station…</SelectItem>
                        {airports.filter((a) => !stationRows.includes(a.iata)).map((a) => <SelectItem key={a.iata} value={a.iata}>{a.iata} · {a.city}</SelectItem>)}
                      </SelectContent>
                    </Select>
                    <Button variant="outline" size="sm" className="h-8" disabled={!stPick} onClick={addStation}>Add</Button>
                  </div>
                </div>
                {/* duty code list box */}
                <div className="space-y-2">
                  <Label>Duty code list <span className="text-[10px] text-muted-foreground">({dutyRows.length} rows · permit 0-9)</span></Label>
                  <div className="min-h-28 rounded-md border divide-y">
                    {dutyRows.length === 0 && <p className="p-3 text-[11px] text-muted-foreground">No duty codes · the account runs on its role permission matrix only.</p>}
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
                  <p className="text-[10px] text-muted-foreground">Catalog from Admin → Duty Codes · unknown codes are rejected by the API (422)</p>
                </div>
              </div>
            </section>

            {/* 6 · password block */}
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
                    <Button variant="outline" size="sm" className="h-8 text-xs" disabled={busy || pw1 === '' || !passwordPolicy(pw1).ok || !pwMatch} onClick={() => setPassword('set')}>
                      <KeyRound className="h-3.5 w-3.5 mr-1" /> Set new password
                    </Button>
                    <Button variant="destructive" size="sm" className="h-8 text-xs" disabled={busy} onClick={() => setPassword('clear')}>
                      Clear Password
                    </Button>
                  </>
                )}
                <p className="text-[10px] text-muted-foreground">
                  {editId
                    ? 'Set / clear is a separate credential request (PASSWORD.SET · PASSWORD.CLEAR in the audit trail).'
                    : 'Leave empty for a passwordless demo login · policy: 8–16 chars, letters and digits (Admin → Password Policy).'}
                </p>
              </div>
            </section>
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
            <Button
              onClick={save}
              disabled={!canSave}
              title={!mayManage ? 'user.manage (ADMIN) required' : !nameOk ? 'Last + first name required' : !userOk ? 'User ID format invalid' : !pwMatch ? 'Passwords do not match' : undefined}
            >
              {editId ? 'Save changes' : 'Create staff user'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
