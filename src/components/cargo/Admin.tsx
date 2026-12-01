'use client'

import { useCallback, useEffect, useState } from 'react'
import { Card, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { Textarea } from '@/components/ui/textarea'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Switch } from '@/components/ui/switch'
import { useToast } from '@/hooks/use-toast'
import { Plus, RefreshCw, Users, Ban, Handshake, ShieldCheck, LockKeyhole, Eye, Globe2, UserPlus, Route, Pencil, KeyRound, MapPin, Plane } from 'lucide-react'
import { TagBadge } from './shared'
import { fmtDate, api, type DemoUser } from './client-api'
import { can, RBAC, PROTOCOL_MODES } from '@/lib/cargo/constants'
import { OneRecordModule } from './OneRecord'
import { EdiRouting } from './EdiRouting'
import { DutyCodes } from './DutyCodes'
import { PasswordPolicyPanel } from './PasswordPolicyPanel'
import { HelpField, FIELD_RULES } from './field-help'

interface ActiveLockRow {
  id: string; entityType: string; entityId: string; lockedBy: string; lockedByName: string
  station: string; acquiredAt: string; expiresAt: string; secondsLeft: number
}

interface Participant {
  id: string; code: string; name: string; type: string; contactName: string | null; email: string | null
  address: string | null
  city: string | null; country: string | null; cassAgent: boolean; creditLimit: number; loyaltyScore: number; active: boolean
  phone: string | null
  cassId: string | null; branchCode: string | null; misCode: string | null; zip: string | null; fax: string | null
  accountNo: string | null; vatNo: string | null; taxNo: string | null; iataCommissionPct: number
  currency: string; invoiceDueDays: number; billingAgent: string | null
  signedEdiAgreement: boolean; importAgent: boolean; noInvoice: boolean; remarks: string | null
}
interface UserRow { id: string; username: string; name: string; email: string | null; role: string; active: boolean; participantId: string | null; participant: { code: string; name: string } | null }
interface Embargo { id: string; origin: string; destination: string; commodityCode: string | null; reason: string; validFrom: string; validTo: string; active: boolean }

// shape returned by GET/PUT /api/onerecord/auto-sync (src/lib/cargo/autosync.ts)
interface AutoSyncCfg {
  enabled: boolean
  intervalMin: number
  lastRun: string | null
  lastResult: { at: string; actor: string; scanned: number; synced: number; failed: number; durationMs: number } | null
}
interface Allotment { id: string; participant: { code: string; name: string }; flightNo: string; origin: string; destination: string; weightKg: number; usedWeightKg: number; validFrom: string; validTo: string }

// Airport master (Admin → Airports · user spec: "new airports add krny ka option")
interface AirportRow { iata: string; name: string; city: string; country: string; timezone: string; zoneCode: string | null; eCustoms: boolean }
interface ZoneRow { code: string; name: string }

// Airline master (Admin → Airlines · user spec: "airlines add krny ka option bhi nai hy")
interface AirlineRow { id: string; iataCode: string; prefix: string; name: string; country: string; alliance: string | null; cargo: boolean; active: boolean; remarks: string | null }

export function Admin({ user, refreshToken, onChanged }: { user: DemoUser; refreshToken: number; onChanged: () => void }) {
  const { toast } = useToast()
  // SECURITY FIX (QA-R1): admin actions are permission-gated, not just hidden -
  // the API enforces the same matrix server-side (403 for insufficient roles).
  const may = (perm: string) => can(user.role, perm)
  const mayManageParticipants = may('participant.manage')
  const mayManageEmbargoes = may('embargo.manage')
  const mayManageAllotments = may('allotment.create')
  const mayManageUsers = may('user.manage') // ADMIN-only · same gate as POST /api/users
  const mayManageAirports = may('master.manage') // ADMIN-only · airport master data
  const mayManageAirlines = may('master.manage') // ADMIN-only · airline master data
  const [tab, setTab] = useState('participants')
  const [participants, setParticipants] = useState<Participant[]>([])
  const [users, setUsers] = useState<UserRow[]>([])
  const [embargoes, setEmbargoes] = useState<Embargo[]>([])
  const [allotments, setAllotments] = useState<Allotment[]>([])
  const [airports, setAirports] = useState<AirportRow[]>([])
  const [airlines, setAirlines] = useState<AirlineRow[]>([])
  const [zones, setZones] = useState<ZoneRow[]>([])
  const [locks, setLocks] = useState<ActiveLockRow[]>([])
  const [busy, setBusy] = useState(false)

  // airport add/edit dialog state (dual-mode like the participant dialog)
  const [apOpen, setApOpen] = useState(false)
  const [editingAp, setEditingAp] = useState<AirportRow | null>(null)
  const emptyApForm = { iata: '', name: '', city: '', country: '', timezone: 'UTC', zoneCode: '', eCustoms: false }
  const [apForm, setApForm] = useState(emptyApForm)

  // airline add/edit dialog state (dual-mode, same pattern as airports)
  const [alOpen, setAlOpen] = useState(false)
  const [editingAl, setEditingAl] = useState<AirlineRow | null>(null)
  const emptyAlForm = { iataCode: '', prefix: '', name: '', country: '', alliance: '', cargo: true, active: true, remarks: '' }
  const [alForm, setAlForm] = useState(emptyAlForm)

  // protocol setting (Admin → Protocol · backend outbound C-IMP vs ONE Record)
  const [protocolMode, setProtocolMode] = useState<string>('CIMP')
  const [protocolEffect, setProtocolEffect] = useState<Record<string, string>>({})

  // ONE Record auto sync (scheduled catch-up · the "auto" next to manual sync)
  const [autoSync, setAutoSync] = useState<AutoSyncCfg | null>(null)

  // edit-user dialog (Users & RBAC · admin amends an existing profile)
  // · profile CREATION moved to the dedicated pages: User Accounts (staff
  //   full form) and Agent Users (office-bound form) — the two buttons in
  //   the tab header deep-link there via the hash router.
  const [editUOpen, setEditUOpen] = useState(false)
  const [editTarget, setEditTarget] = useState<UserRow | null>(null)
  const [euForm, setEuForm] = useState({ name: '', email: '', role: 'AGENT', participantId: '', active: true })

  const [pOpen, setPOpen] = useState(false)
  // dual-mode dialog: editingP=null → register · set → edit that participant
  // (user request: the participant CODE itself is editable · relations use
  // the cuid, so re-numbering the human-facing id is safe + audit-logged)
  const [editingP, setEditingP] = useState<Participant | null>(null)
  // full legacy client-master field set (GHA agent form port · user screenshot):
  // identity + contact + CASS/agreement flags + financial block
  const emptyPForm = {
    code: '', name: '', type: 'AGENT', contactName: '', email: '', phone: '', fax: '',
    address: '', zip: '', city: '', country: '',
    cassAgent: false, cassId: '', branchCode: '', misCode: '',
    accountNo: '', vatNo: '', taxNo: '',
    iataCommissionPct: '5', currency: 'USD', invoiceDueDays: '30', billingAgent: '',
    signedEdiAgreement: false, importAgent: false, noInvoice: false,
    remarks: '', creditLimit: '0',
  }
  const [pForm, setPForm] = useState(emptyPForm)

  const [eOpen, setEOpen] = useState(false)
  const [eForm, setEForm] = useState({ origin: '*', destination: '*', commodityCode: 'GEN', reason: '', validTo: '' })

  const [aOpen, setAOpen] = useState(false)
  const [aForm, setAForm] = useState({ participantId: '', flightNo: '', origin: '', destination: '', weightKg: '1000', volumeM3: '6' })

  const load = useCallback(async () => {
    try {
      const [p, u, e, a, l, s, sync, ap, zn, al] = await Promise.all([
        api<{ participants: Participant[] }>('/api/participants'),
        api<{ users: UserRow[] }>('/api/users'),
        api<{ embargoes: Embargo[] }>('/api/embargoes'),
        api<{ allotments: Allotment[] }>('/api/allotments'),
        api<{ locks: ActiveLockRow[] }>('/api/locks').catch(() => ({ locks: [] as ActiveLockRow[] })),
        api<{ settings: { protocol_mode: string; effect: Record<string, string> } }>('/api/settings')
          .catch(() => ({ settings: { protocol_mode: 'CIMP', effect: {} } })),
        api<{ autoSync: AutoSyncCfg }>('/api/onerecord/auto-sync').catch(() => null),
        api<{ airports: AirportRow[] }>('/api/airports'),
        api<{ zones: ZoneRow[] }>('/api/edi/zones').catch(() => ({ zones: [] as ZoneRow[] })),
        api<{ airlines: AirlineRow[] }>('/api/airlines').catch(() => ({ airlines: [] as AirlineRow[] })),
      ])
      setParticipants(p.participants)
      setUsers(u.users)
      setEmbargoes(e.embargoes)
      setAllotments(a.allotments)
      setAirports(ap.airports)
      setZones(zn.zones)
      setAirlines(al.airlines)
      setLocks(l.locks)
      setProtocolMode(s.settings.protocol_mode)
      setProtocolEffect(s.settings.effect)
      setAutoSync(sync?.autoSync ?? null)
    } catch (err) {
      toast({ title: 'Load failed', description: (err as Error).message, variant: 'destructive' })
    }
  }, [toast])

  const forceReleaseLock = async (lock: ActiveLockRow) => {
    setBusy(true)
    try {
      await api(`/api/locks/${lock.id}`, { method: 'DELETE', user })
      toast({ title: 'Lock force-released', description: `${lock.entityType} ${lock.entityId} freed (was held by ${lock.lockedBy})` })
      load()
    } catch (e) {
      toast({ title: 'Takeover failed', description: (e as Error).message, variant: 'destructive' })
    } finally {
      setBusy(false)
    }
  }

  useEffect(() => {
    load()
  }, [load, refreshToken])

  /** Open the participant dialog in EDIT mode, pre-filled from the row. */
  const openEditParticipant = (p: Participant) => {
    setEditingP(p)
    setPForm({
      code: p.code, name: p.name, type: p.type, contactName: p.contactName ?? '', email: p.email ?? '', phone: p.phone ?? '', fax: p.fax ?? '',
      address: p.address ?? '', zip: p.zip ?? '', city: p.city ?? '', country: p.country ?? '',
      cassAgent: p.cassAgent, cassId: p.cassId ?? '', branchCode: p.branchCode ?? '', misCode: p.misCode ?? '',
      accountNo: p.accountNo ?? '', vatNo: p.vatNo ?? '', taxNo: p.taxNo ?? '',
      iataCommissionPct: String(p.iataCommissionPct), currency: p.currency, invoiceDueDays: String(p.invoiceDueDays), billingAgent: p.billingAgent ?? '',
      signedEdiAgreement: p.signedEdiAgreement, importAgent: p.importAgent, noInvoice: p.noInvoice,
      remarks: p.remarks ?? '', creditLimit: String(p.creditLimit),
    })
    setPOpen(true)
  }

  /** Create OR update a participant (Admin → Participants).
   * POST /api/participants + PATCH /api/participants/[id] both re-check
   * 'participant.manage' server-side; the PATCH audit-logs before/after. */
  const saveParticipant = async () => {
    setBusy(true)
    try {
      const payload = {
        ...pForm,
        email: pForm.email || undefined,
        // CASS ID + branch code are accepted for CASS AND non-CASS partners
        // (user request) · the server-side refine decides when they are
        // mandatory: only for cassAgent=true. UI face advises, API enforces.
        cassId: pForm.cassId,
        branchCode: pForm.branchCode,
        iataCommissionPct: Number(pForm.iataCommissionPct) || 0,
        invoiceDueDays: Number(pForm.invoiceDueDays) || 0,
        creditLimit: Number(pForm.creditLimit) || 0,
      }
      if (editingP) {
        await api(`/api/participants/${editingP.id}`, { method: 'PATCH', body: payload, user })
      } else {
        await api('/api/participants', { method: 'POST', body: payload, user })
      }
      // composite = agent ID first, then branch code (user spec 1145678-4021)
      const composite = FIELD_RULES.cassId(pForm.cassId).ok && FIELD_RULES.branchCode(pForm.branchCode).ok
        ? ` · ${pForm.cassId}-${pForm.branchCode}`
        : ''
      toast({
        title: editingP ? 'Participant updated' : 'Participant registered',
        description: `${pForm.code}${composite}${editingP ? ' · changes audit-logged' : ''}`,
      })
      setPOpen(false)
      setEditingP(null)
      setPForm(emptyPForm)
      load()
      onChanged()
    } catch (e) {
      toast({ title: 'Failed', description: (e as Error).message, variant: 'destructive' })
    } finally {
      setBusy(false)
    }
  }

  /** Open the AIRPORT dialog in EDIT mode, pre-filled from the row. */
  const openEditAirport = (a: AirportRow) => {
    setEditingAp(a)
    setApForm({ iata: a.iata, name: a.name, city: a.city, country: a.country, timezone: a.timezone, zoneCode: a.zoneCode ?? '', eCustoms: a.eCustoms })
    setApOpen(true)
  }

  /** Create OR update an airport (Admin → Airports).
   *  POST /api/airports + PATCH both re-check master.manage server-side.
   *  The IATA code is immutable after creation — flights / AWBs / manifests
   *  reference it as a string everywhere. */
  const saveAirport = async () => {
    setBusy(true)
    try {
      const payload = {
        iata: apForm.iata.toUpperCase().trim(),
        name: apForm.name,
        city: apForm.city,
        country: apForm.country,
        timezone: apForm.timezone,
        zoneCode: apForm.zoneCode || null,
        eCustoms: apForm.eCustoms,
      }
      if (editingAp) {
        const { iata: _ignored, ...patchable } = payload
        void _ignored
        await api('/api/airports', { method: 'PATCH', body: { ...patchable, iata: editingAp.iata }, user })
      } else {
        await api('/api/airports', { method: 'POST', body: payload, user })
      }
      toast({
        title: editingAp ? 'Airport updated' : 'Airport added',
        description: `${payload.iata} · ${payload.city} (${payload.timezone}) · time display + booking selects refresh automatically`,
      })
      setApOpen(false)
      setEditingAp(null)
      setApForm(emptyApForm)
      load()
      onChanged()
    } catch (e) {
      toast({ title: 'Failed', description: (e as Error).message, variant: 'destructive' })
    } finally {
      setBusy(false)
    }
  }

  const openEditAirline = (al: AirlineRow) => {
    setEditingAl(al)
    setAlForm({ iataCode: al.iataCode, prefix: al.prefix, name: al.name, country: al.country, alliance: al.alliance ?? '', cargo: al.cargo, active: al.active, remarks: al.remarks ?? '' })
    setAlOpen(true)
  }

  /** Create OR update an airline (Admin → Airlines).
   *  POST /api/airlines + PATCH both re-check master.manage server-side.
   *  The 2-letter designator is immutable after creation (same rule as
   *  airport codes) — AWB prefixes and flight references use it. */
  const saveAirline = async () => {
    setBusy(true)
    try {
      const payload = {
        iataCode: alForm.iataCode.toUpperCase().trim(),
        prefix: alForm.prefix.trim(),
        name: alForm.name,
        country: alForm.country,
        alliance: alForm.alliance || null,
        cargo: alForm.cargo,
        active: alForm.active,
        remarks: alForm.remarks || null,
      }
      if (editingAl) {
        const { iataCode: _ignored, ...patchable } = payload
        void _ignored
        await api('/api/airlines', { method: 'PATCH', body: { ...patchable, iataCode: editingAl.iataCode }, user })
      } else {
        await api('/api/airlines', { method: 'POST', body: payload, user })
      }
      toast({
        title: editingAl ? 'Airline updated' : 'Airline added',
        description: `${payload.iataCode} · prefix ${payload.prefix} · ${payload.name}`,
      })
      setAlOpen(false)
      setEditingAl(null)
      setAlForm(emptyAlForm)
      load()
      onChanged()
    } catch (e) {
      toast({ title: 'Failed', description: (e as Error).message, variant: 'destructive' })
    } finally {
      setBusy(false)
    }
  }

  const createEmbargo = async () => {
    setBusy(true)
    try {
      await api('/api/embargoes', {
        method: 'POST',
        body: {
          origin: eForm.origin.toUpperCase() || '*',
          destination: eForm.destination.toUpperCase() || '*',
          commodityCode: eForm.commodityCode || null,
          reason: eForm.reason,
          validTo: new Date(eForm.validTo || Date.now() + 14 * 864e5).toISOString(),
        },
        user,
      })
      toast({ title: 'Embargo imposed' })
      setEOpen(false)
      load()
    } catch (e) {
      toast({ title: 'Failed', description: (e as Error).message, variant: 'destructive' })
    } finally {
      setBusy(false)
    }
  }

  const toggleEmbargo = async (id: string, active: boolean) => {
    try {
      await api('/api/embargoes', { method: 'PATCH', body: { id, active }, user })
      load()
    } catch (e) {
      toast({ title: 'Failed', description: (e as Error).message, variant: 'destructive' })
    }
  }

  const createAllotment = async () => {
    setBusy(true)
    try {
      await api('/api/allotments', {
        method: 'POST',
        body: {
          participantId: aForm.participantId,
          flightNo: aForm.flightNo.toUpperCase(),
          origin: aForm.origin.toUpperCase(),
          destination: aForm.destination.toUpperCase(),
          validFrom: new Date().toISOString(),
          validTo: new Date(Date.now() + 30 * 864e5).toISOString(),
          weightKg: Number(aForm.weightKg),
          volumeM3: Number(aForm.volumeM3),
        },
        user,
      })
      toast({ title: 'Allotment created' })
      setAOpen(false)
      load()
    } catch (e) {
      toast({ title: 'Failed', description: (e as Error).message, variant: 'destructive' })
    } finally {
      setBusy(false)
    }
  }

  /** Protocol mode change · server-side ADMIN gate ('settings.manage'),
   * audit-logged; UI merely mirrors the decision the API enforces. */
  const changeProtocol = async (mode: string) => {
    if (mode === protocolMode) return
    setBusy(true)
    try {
      await api('/api/settings', { method: 'PUT', body: { protocol_mode: mode }, user })
      setProtocolMode(mode)
      toast({ title: 'Protocol updated', description: `Outbound partner messaging now runs in ${mode} mode` })
      onChanged()
    } catch (e) {
      toast({ title: 'Change rejected', description: (e as Error).message, variant: 'destructive' })
    } finally {
      setBusy(false)
    }
  }

  /** Auto sync toggle/interval · PUT /api/onerecord/auto-sync enforces
   * 'settings.manage' server-side (ADMIN), audit-logged like protocol_mode. */
  const changeAutoSync = async (enabled: boolean, intervalMin?: number) => {
    setBusy(true)
    try {
      const res = await api<{ autoSync: AutoSyncCfg }>('/api/onerecord/auto-sync', {
        method: 'PUT',
        body: { enabled, ...(intervalMin !== undefined ? { intervalMin } : {}) },
        user,
      })
      setAutoSync(res.autoSync)
      toast({
        title: enabled ? 'Auto sync turned ON' : 'Auto sync turned OFF',
        description: `ONE Record catch-up ${enabled ? `runs every ${res.autoSync.intervalMin} min` : 'scheduler idle · manual sync still available'}`,
      })
      // bump the global refresh token so the ONE Record console badge
      // (fetched inside OneRecordModule) re-reads the new state at once
      onChanged()
    } catch (e) {
      toast({ title: 'Change rejected', description: (e as Error).message, variant: 'destructive' })
    } finally {
      setBusy(false)
    }
  }

  /** Run one catch-up pass now · POST /api/onerecord/auto-sync. */
  const runAutoSyncNow = async () => {
    setBusy(true)
    try {
      const res = await api<{ result: { synced: number; failed: number; scanned: number; durationMs: number } }>(
        '/api/onerecord/auto-sync',
        { method: 'POST', user },
      )
      toast({
        title: `Catch-up done · synced ${res.result.synced}`,
        description: `scanned ${res.result.scanned} · failed ${res.result.failed} · ${res.result.durationMs}ms`,
        variant: res.result.failed > 0 ? 'destructive' : 'default',
      })
      load()
      onChanged()
    } catch (e) {
      toast({ title: 'Run failed', description: (e as Error).message, variant: 'destructive' })
    } finally {
      setBusy(false)
    }
  }

  /** Open the edit dialog pre-filled with the target profile. */
  const openEditUser = (u: UserRow) => {
    setEditTarget(u)
    setEuForm({ name: u.name, email: u.email ?? '', role: u.role, participantId: u.participantId ?? '', active: u.active })
    setEditUOpen(true)
  }

  /** Edit a user profile (Users & RBAC) · PATCH /api/users/[id] enforces
   * 'user.manage' server-side and audit-logs before/after. Username is
   * immutable (login identifier + audit actor string). */
  const updateUser = async () => {
    if (!editTarget) return
    setBusy(true)
    try {
      await api(`/api/users/${editTarget.id}`, {
        method: 'PATCH',
        body: {
          name: euForm.name.trim(),
          email: euForm.email.trim(),
          role: euForm.role,
          participantId: euForm.participantId || null,
          active: euForm.active,
        },
        user,
      })
      toast({
        title: 'Profile updated',
        description: `${editTarget.username} · role ${euForm.role}${euForm.active ? '' : ' · DEACTIVATED (no sign-in)'}`,
      })
      setEditUOpen(false)
      setEditTarget(null)
      load()
      onChanged()
    } catch (e) {
      toast({ title: 'Update failed', description: (e as Error).message, variant: 'destructive' })
    } finally {
      setBusy(false)
    }
  }

  return (
    <Tabs value={tab} onValueChange={setTab} className="space-y-4">
      <div className="flex items-center justify-between">
        <TabsList>
          <TabsTrigger value="participants"><Users className="h-3.5 w-3.5 mr-1" /> Participants</TabsTrigger>
          <TabsTrigger value="airports"><MapPin className="h-3.5 w-3.5 mr-1" /> Airports</TabsTrigger>
          <TabsTrigger value="airlines"><Plane className="h-3.5 w-3.5 mr-1" /> Airlines</TabsTrigger>
          <TabsTrigger value="users"><ShieldCheck className="h-3.5 w-3.5 mr-1" /> Users & RBAC</TabsTrigger>
          <TabsTrigger value="duties"><KeyRound className="h-3.5 w-3.5 mr-1" /> Duty Codes</TabsTrigger>
          <TabsTrigger value="protocol"><Globe2 className="h-3.5 w-3.5 mr-1" /> Protocol</TabsTrigger>
          <TabsTrigger value="password-policy"><KeyRound className="h-3.5 w-3.5 mr-1" /> Password Policy</TabsTrigger>
          <TabsTrigger value="edi"><Route className="h-3.5 w-3.5 mr-1" /> EDI Routing</TabsTrigger>
          <TabsTrigger value="embargoes"><Ban className="h-3.5 w-3.5 mr-1" /> Embargoes</TabsTrigger>
          <TabsTrigger value="allotments"><Handshake className="h-3.5 w-3.5 mr-1" /> Allotments</TabsTrigger>
          <TabsTrigger value="locks"><LockKeyhole className="h-3.5 w-3.5 mr-1" /> Active Locks {locks.length > 0 && <span className="ml-1 rounded-full bg-amber-100 px-1.5 text-[10px] font-bold text-amber-800">{locks.length}</span>}</TabsTrigger>
        </TabsList>
        <Button variant="outline" size="icon" onClick={() => load()}><RefreshCw className="h-4 w-4" /></Button>
      </div>

      <TabsContent value="participants" className="space-y-3">
        <div className="flex justify-end">
          {mayManageParticipants ? (
            <Dialog open={pOpen} onOpenChange={(o) => { setPOpen(o); if (!o) setEditingP(null) }}>
              <DialogTrigger asChild><Button><Plus className="h-4 w-4 mr-1" /> Register Participant</Button></DialogTrigger>
            <DialogContent className="max-h-[85vh] max-w-2xl overflow-y-auto scroll-thin">
              <DialogHeader><DialogTitle>{editingP ? 'Edit participant' : 'Register participant'}</DialogTitle>
                <p className="text-xs text-muted-foreground">
                  {editingP ? (
                    <>Editing <span className="font-mono font-semibold">{editingP.code}</span> · the participant ID/code itself is editable (all records stay linked, changes are audit-logged). CASS ID + branch code work for CASS AND non-CASS partners · composite displays agent ID first: 1145678-4021.</>
                  ) : (
                    <>Legacy client-master field set. The 7-digit CASS ID plus 4-digit branch code can be saved for CASS AND non-CASS partners (required only when the CASS Agent switch is on) · composite displays agent ID first: 1145678-4021.</>
                  )}
                </p>
              </DialogHeader>
              <div className="space-y-4">
                {/* identity */}
                <section className="space-y-3">
                  <p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Identity</p>
                  <div className="grid grid-cols-2 gap-3">
                    <HelpField label="Code · participant ID" rule="participantCode" required mono upper maxLength={7} value={pForm.code} onChange={(v) => setPForm({ ...pForm, code: v })} placeholder="AG-1234" hint={editingP ? 'Editable · bookings/AWBs stay linked, renumbering is audit-logged' : '2-letter type + 4-digit number'} />
                    <div className="space-y-1.5">
                      <Label>Client type *</Label>
                      <Select value={pForm.type} onValueChange={(v) => setPForm({ ...pForm, type: v })}>
                        <SelectTrigger><SelectValue /></SelectTrigger>
                        <SelectContent>{['AGENT', 'GHA', 'SHIPPER', 'CONSIGNEE', 'INTERLINE'].map((t) => <SelectItem key={t} value={t}>{t}</SelectItem>)}</SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-1.5 sm:col-span-2"><Label>Name *</Label><Input value={pForm.name} onChange={(e) => setPForm({ ...pForm, name: e.target.value })} placeholder="Al-Noor Cargo Services" /></div>
                    <HelpField label="MIS code" rule={() => ({ ok: true })} value={pForm.misCode} onChange={(v) => setPForm({ ...pForm, misCode: v })} placeholder="LHE-OPS-01" hint="Legacy back-office identifier (optional)" className="sm:col-span-2" />
                  </div>
                </section>
                {/* contact */}
                <section className="space-y-3 border-t pt-4">
                  <p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Contact</p>
                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1.5 sm:col-span-2"><Label>Address</Label><Input value={pForm.address} onChange={(e) => setPForm({ ...pForm, address: e.target.value })} placeholder="12-B, Cargo Village, Walton Road" /></div>
                    <div className="space-y-1.5"><Label>ZIP</Label><Input value={pForm.zip} onChange={(e) => setPForm({ ...pForm, zip: e.target.value })} placeholder="54000" /></div>
                    <div className="space-y-1.5"><Label>City</Label><Input value={pForm.city} onChange={(e) => setPForm({ ...pForm, city: e.target.value })} placeholder="Lahore" /></div>
                    <div className="space-y-1.5"><Label>Country</Label><Input value={pForm.country} onChange={(e) => setPForm({ ...pForm, country: e.target.value })} placeholder="Pakistan" /></div>
                    <div className="space-y-1.5"><Label>Contact person</Label><Input value={pForm.contactName} onChange={(e) => setPForm({ ...pForm, contactName: e.target.value })} placeholder="Imran Sheikh" /></div>
                    <div className="space-y-1.5"><Label>Phone</Label><Input value={pForm.phone} onChange={(e) => setPForm({ ...pForm, phone: e.target.value })} placeholder="+92 300 841 2244" /></div>
                    <div className="space-y-1.5"><Label>Fax</Label><Input value={pForm.fax} onChange={(e) => setPForm({ ...pForm, fax: e.target.value })} placeholder="+92 42 111 223" /></div>
                    <HelpField label="Email" rule="email" inputMode="email" value={pForm.email} onChange={(v) => setPForm({ ...pForm, email: v })} placeholder="ops@agent.com" className="sm:col-span-2" />
                  </div>
                </section>
                {/* CASS & agreements */}
                <section className="space-y-3 border-t pt-4">
                  <p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">CASS &amp; agreements</p>
                  <div className="grid grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-4">
                    {([
                      ['cassAgent', 'CASS Agent'],
                      ['signedEdiAgreement', 'Signed EDI Agreement'],
                      ['importAgent', 'Import Agent'],
                      ['noInvoice', 'No Invoice'],
                    ] as Array<[keyof typeof pForm, string]>).map(([key, label]) => (
                      <label key={key} className="flex items-center gap-2 text-xs">
                        <Switch
                          checked={pForm[key] as boolean}
                          onCheckedChange={(v) => setPForm({ ...pForm, [key]: v })}
                          aria-label={label}
                        />
                        {label}
                      </label>
                    ))}
                  </div>
                  {/* shown for CASS AND non-CASS partners (user request) ·
                      required only when the CASS Agent switch is on */}
                  <div className="grid grid-cols-2 gap-3">
                    <HelpField label="CASS ID · 7 digits" rule="cassId" required={pForm.cassAgent} mono inputMode="numeric" maxLength={7} value={pForm.cassId} onChange={(v) => setPForm({ ...pForm, cassId: v.replace(/\D/g, '') })} placeholder="1234567" hint={pForm.cassAgent ? 'IATA CASS settlement number · required for CASS agents' : 'IATA settlement number · optional for non-CASS partners'} />
                    <HelpField label="Branch code · 4 digits" rule="branchCode" required={pForm.cassAgent} mono inputMode="numeric" maxLength={4} value={pForm.branchCode} onChange={(v) => setPForm({ ...pForm, branchCode: v.replace(/\D/g, '') })} placeholder="4021" hint="Displays after the CASS ID · composite = 1145678-4021" />
                    {FIELD_RULES.cassId(pForm.cassId).ok && FIELD_RULES.branchCode(pForm.branchCode).ok && (
                      <p className="font-mono text-[11px] text-muted-foreground sm:col-span-2">
                        Registered composite: <span className="font-semibold text-foreground">{pForm.cassId}-{pForm.branchCode}</span>
                      </p>
                    )}
                  </div>
                </section>
                {/* financial */}
                <section className="space-y-3 border-t pt-4">
                  <p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Financial</p>
                  <div className="grid grid-cols-2 gap-3">
                    <HelpField label="IATA commission %" rule="percent" inputMode="decimal" value={pForm.iataCommissionPct} onChange={(v) => setPForm({ ...pForm, iataCommissionPct: v })} placeholder="5" />
                    <div className="space-y-1.5">
                      <Label>Currency</Label>
                      <Select value={pForm.currency} onValueChange={(v) => setPForm({ ...pForm, currency: v })}>
                        <SelectTrigger><SelectValue /></SelectTrigger>
                        <SelectContent>{['USD', 'PKR', 'EUR', 'GBP', 'AED'].map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}</SelectContent>
                      </Select>
                    </div>
                    <HelpField label="Invoice due (days)" rule="invoiceDays" inputMode="numeric" maxLength={3} value={pForm.invoiceDueDays} onChange={(v) => setPForm({ ...pForm, invoiceDueDays: v })} placeholder="30" hint="Payment terms after invoicing" />
                    <div className="space-y-1.5"><Label>Billing agent</Label><Input value={pForm.billingAgent} onChange={(e) => setPForm({ ...pForm, billingAgent: e.target.value })} placeholder="Al-Noor Head Office" /></div>
                    <HelpField label="Credit limit (USD)" rule="money" inputMode="decimal" value={pForm.creditLimit} onChange={(v) => setPForm({ ...pForm, creditLimit: v })} placeholder="50000" />
                    <div className="space-y-1.5"><Label>Account #</Label><Input value={pForm.accountNo} onChange={(e) => setPForm({ ...pForm, accountNo: e.target.value })} placeholder="ACC-102938" /></div>
                    <div className="space-y-1.5"><Label>VAT #</Label><Input value={pForm.vatNo} onChange={(e) => setPForm({ ...pForm, vatNo: e.target.value })} placeholder="PK-3298-7" /></div>
                    <div className="space-y-1.5"><Label>Tax # (NTN)</Label><Input value={pForm.taxNo} onChange={(e) => setPForm({ ...pForm, taxNo: e.target.value })} placeholder="1234567-8" /></div>
                  </div>
                </section>
                {/* remarks */}
                <section className="space-y-1.5 border-t pt-4">
                  <Label>Remarks</Label>
                  <Textarea value={pForm.remarks} onChange={(e) => setPForm({ ...pForm, remarks: e.target.value })} placeholder="Internal notes, settlement quirks, seasonal arrangements..." className="min-h-16 text-xs" />
                </section>
              </div>
                <DialogFooter>
                  <Button variant="outline" onClick={() => { setPOpen(false); setEditingP(null) }}>Cancel</Button>
                  <Button
                    onClick={saveParticipant}
                    disabled={
                      busy ||
                      pForm.name.length < 2 ||
                      !FIELD_RULES.participantCode(pForm.code).ok ||
                      (pForm.email.trim() !== '' && !FIELD_RULES.email(pForm.email).ok) ||
                      (pForm.cassAgent && (!FIELD_RULES.cassId(pForm.cassId).ok || !FIELD_RULES.branchCode(pForm.branchCode).ok)) ||
                      !FIELD_RULES.percent(pForm.iataCommissionPct || '0') ||
                      !FIELD_RULES.invoiceDays(pForm.invoiceDueDays || '0')
                    }
                  >
                    {editingP ? 'Save changes' : 'Register'}
                  </Button>
                </DialogFooter>
            </DialogContent>
          </Dialog>
          ) : (
            <span className="flex items-center gap-1.5 text-[11px] text-muted-foreground"><Eye className="h-3.5 w-3.5" /> Read-only · participant.manage required</span>
          )}
        </div>
        <Card>
          <CardContent className="p-0">
            <div className="max-h-[60vh] overflow-auto scroll-thin">
              <Table>
                <TableHeader className="sticky top-0 bg-card z-10"><TableRow><TableHead>Code</TableHead><TableHead>Name</TableHead><TableHead>Type</TableHead><TableHead>Contact</TableHead><TableHead className="text-right">Credit / Loyalty</TableHead><TableHead>Flags</TableHead><TableHead className="text-right">Actions</TableHead></TableRow></TableHeader>
                <TableBody>
                  {participants.map((p) => (
                    <TableRow key={p.id}>
                      <TableCell className="font-mono text-xs font-semibold">{p.code}
                        {/* composite = agent ID first, then branch code (user spec
                            1145678-4021) · shown for CASS and non-CASS holders */}
                        {(p.cassAgent || p.branchCode || p.cassId) && (p.branchCode || p.cassId) && (
                          <div className="font-mono text-[10px] font-normal text-muted-foreground">
                            {p.cassAgent ? 'CASS ' : 'ID '}{p.cassId ?? '???????'}-{p.branchCode ?? '????'}
                          </div>
                        )}
                        {p.misCode && <div className="text-[10px] font-normal text-muted-foreground">MIS {p.misCode}</div>}
                      </TableCell>
                      <TableCell className="text-xs">{p.name}<div className="text-[10px] text-muted-foreground">{p.city ?? ''} {p.country ?? ''}</div></TableCell>
                      <TableCell><TagBadge label={p.type} /></TableCell>
                      <TableCell className="text-xs">{p.contactName ?? '-'}<div className="text-[10px] text-muted-foreground">{p.email ?? ''}</div>
                        {(p.phone || p.fax) && <div className="text-[10px] text-muted-foreground">{[p.phone, p.fax].filter(Boolean).join(' · ')}</div>}
                      </TableCell>
                      <TableCell className="text-right text-xs">${p.creditLimit.toLocaleString()}<div className="text-[10px] text-muted-foreground">score {p.loyaltyScore} · {p.currency} · {p.iataCommissionPct}%</div></TableCell>
                      <TableCell className="text-[11px]">
                        {p.cassAgent && <TagBadge label="APPROVED" text="CASS" />}
                        {p.signedEdiAgreement && <TagBadge label="EDI OK" text="signed" />}
                        {p.importAgent && <TagBadge label="IMPORT" text="agent" />}
                        {p.noInvoice && <TagBadge label="NO INV" text="credit-only" />}
                        {!p.active && <TagBadge label="INACTIVE" text="off" />}
                      </TableCell>
                      <TableCell className="text-right">
                        {mayManageParticipants ? (
                          <Button variant="ghost" size="sm" className="h-7 px-2 text-[11px]" onClick={() => openEditParticipant(p)} aria-label={`Edit participant ${p.code}`}>
                            <Pencil className="h-3 w-3 mr-1" /> Edit
                          </Button>
                        ) : (
                          <span className="text-[10px] text-muted-foreground">-</span>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </CardContent>
        </Card>
      </TabsContent>

      {/* ---- AIRPORTS (user spec: "new airports add krny ka option bhi do") ----
          IATA station master data: name, city, country, IANA timezone (drives
          the BASE/LOCAL/UTC time display) and the EDI zone. Adding a station
          makes it instantly bookable + selectable on every screen. */}
      <TabsContent value="airports" className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="max-w-2xl text-xs leading-relaxed text-muted-foreground">
            IATA station master · the timezone here drives the global time display
            (base / local / UTC) and SSIM materialization. New airports become
            immediately bookable and selectable on every screen.
          </p>
          {mayManageAirports ? (
            <Dialog open={apOpen} onOpenChange={(o) => { setApOpen(o); if (!o) setEditingAp(null) }}>
              <DialogTrigger asChild><Button><Plus className="h-4 w-4 mr-1" /> Add Airport</Button></DialogTrigger>
              <DialogContent className="max-w-lg">
                <DialogHeader><DialogTitle>{editingAp ? `Edit airport ${editingAp.iata}` : 'Add airport'}</DialogTitle></DialogHeader>
                <div className="grid grid-cols-2 gap-3">
                  <HelpField label="IATA code" rule={(v) => (/^[A-Za-z]{3}$/.test(v) ? { ok: true } : { ok: false, msg: 'exactly 3 letters' })} mono upper maxLength={3} value={apForm.iata} onChange={(v) => setApForm({ ...apForm, iata: v })} placeholder="MUL" hint={editingAp ? 'Immutable · history references it' : 'e.g. MUL / SKT / RUH'} />
                  <div className="space-y-1.5"><Label>Name *</Label><Input value={apForm.name} onChange={(e) => setApForm({ ...apForm, name: e.target.value })} placeholder="Multan International" /></div>
                  <div className="space-y-1.5"><Label>City *</Label><Input value={apForm.city} onChange={(e) => setApForm({ ...apForm, city: e.target.value })} placeholder="Multan" /></div>
                  <div className="space-y-1.5"><Label>Country *</Label><Input value={apForm.country} onChange={(e) => setApForm({ ...apForm, country: e.target.value })} placeholder="Pakistan" /></div>
                  <div className="space-y-1.5">
                    <Label>Timezone</Label>
                    <Select value={apForm.timezone} onValueChange={(v) => setApForm({ ...apForm, timezone: v })}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent className="max-h-64">
                        <SelectItem value="UTC">UTC</SelectItem>
                        {['Asia/Karachi', 'Asia/Dubai', 'Asia/Riyadh', 'Asia/Muscat', 'Asia/Kuwait', 'Asia/Bahrain', 'Asia/Qatar', 'Asia/Bangkok', 'Asia/Kuala_Lumpur', 'Asia/Singapore', 'Asia/Hong_Kong', 'Asia/Shanghai', 'Asia/Kolkata', 'Asia/Colombo', 'Asia/Dhaka', 'Asia/Kathmandu', 'Europe/London', 'Europe/Berlin', 'Europe/Paris', 'Europe/Amsterdam', 'Europe/Rome', 'Europe/Istanbul', 'Africa/Nairobi', 'Africa/Cairo', 'America/Toronto', 'America/New_York'].map((tz) => <SelectItem key={tz} value={tz}>{tz}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-1.5">
                    <Label>EDI zone</Label>
                    <Select value={apForm.zoneCode || 'NONE'} onValueChange={(v) => setApForm({ ...apForm, zoneCode: v === 'NONE' ? '' : v })}>
                      <SelectTrigger><SelectValue placeholder="— none —" /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="NONE">— none —</SelectItem>
                        {zones.map((z) => <SelectItem key={z.code} value={z.code}>{z.code} · {z.name}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="flex items-center gap-2 sm:col-span-2">
                    <Switch checked={apForm.eCustoms} onCheckedChange={(v) => setApForm({ ...apForm, eCustoms: v })} aria-label="Electronic customs" />
                    <Label className="cursor-pointer">Electronic customs integration (ICS2 / PLACI pre-lodgement)</Label>
                  </div>
                </div>
                <DialogFooter>
                  <Button variant="outline" onClick={() => setApOpen(false)}>Cancel</Button>
                  <Button
                    onClick={saveAirport}
                    disabled={busy || apForm.name.length < 3 || apForm.city.length < 2 || apForm.country.length < 3 || (!editingAp && !/^[A-Za-z]{3}$/.test(apForm.iata))}
                  >
                    {editingAp ? 'Save changes' : 'Add airport'}
                  </Button>
                </DialogFooter>
              </DialogContent>
            </Dialog>
          ) : (
            <span className="flex items-center gap-1.5 text-[11px] text-muted-foreground"><Eye className="h-3.5 w-3.5" /> Read-only · master.manage (ADMIN) required to add airports</span>
          )}
        </div>
        <Card>
          <CardContent className="p-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>IATA</TableHead>
                  <TableHead>Name</TableHead>
                  <TableHead>City / Country</TableHead>
                  <TableHead>Timezone</TableHead>
                  <TableHead>Zone</TableHead>
                  <TableHead>Customs</TableHead>
                  {mayManageAirports && <TableHead className="text-right">Edit</TableHead>}
                </TableRow>
              </TableHeader>
              <TableBody>
                {airports.map((a) => (
                  <TableRow key={a.iata}>
                    <TableCell className="font-mono font-bold">{a.iata}</TableCell>
                    <TableCell className="text-xs">{a.name}</TableCell>
                    <TableCell className="text-xs">{a.city} · {a.country}</TableCell>
                    <TableCell className="font-mono text-xs">{a.timezone}</TableCell>
                    <TableCell>{a.zoneCode ? <TagBadge label="ZONE" text={a.zoneCode} /> : <span className="text-xs text-muted-foreground">—</span>}</TableCell>
                    <TableCell>{a.eCustoms ? <TagBadge label="ICS2" text="e-customs" /> : <span className="text-xs text-muted-foreground">manual</span>}</TableCell>
                    {mayManageAirports && (
                      <TableCell className="text-right">
                        <Button variant="ghost" size="sm" className="h-7 px-2" onClick={() => openEditAirport(a)} title={`Edit ${a.iata}`}>
                          <Pencil className="h-3 w-3" />
                        </Button>
                      </TableCell>
                    )}
                  </TableRow>
                ))}
                {airports.length === 0 && (
                  <TableRow><TableCell colSpan={7} className="py-6 text-center text-xs text-muted-foreground">No airports loaded yet.</TableCell></TableRow>
                )}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      </TabsContent>

      {/* ---- AIRLINES (user spec: "airlines add krny ka option bhi nai hy") ----
          Carrier master: 2-letter designator + 3-digit AWB accounting prefix
          (Resolution 600a) + country + alliance/cargo flags. The operator's
          own carrier (SQX · 555) sits here alongside interline partners. */}
      <TabsContent value="airlines" className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="max-w-2xl text-xs leading-relaxed text-muted-foreground">
            Airline master · carriers the operator interlines with. The 3-digit
            AWB prefix (IATA Resolution 600a) drives the cargo accounting number
            block; the 2-letter designator labels flights and messages.
          </p>
          {mayManageAirlines ? (
            <Dialog open={alOpen} onOpenChange={(o) => { setAlOpen(o); if (!o) setEditingAl(null) }}>
              <DialogTrigger asChild><Button><Plus className="h-4 w-4 mr-1" /> Add Airline</Button></DialogTrigger>
              <DialogContent className="w-[calc(100vw-2rem)] sm:max-w-2xl">
                <DialogHeader><DialogTitle>{editingAl ? `Edit airline ${editingAl.iataCode}` : 'Add airline'}</DialogTitle></DialogHeader>
                <div className="grid grid-cols-2 gap-3">
                  <HelpField label="Airline code" rule={(v) => (/^[A-Za-z0-9]{2}$/.test(v) ? { ok: true } : { ok: false, msg: 'exactly 2 letters/digits' })} mono upper maxLength={2} value={alForm.iataCode} onChange={(v) => setAlForm({ ...alForm, iataCode: v })} placeholder="SQX" hint={editingAl ? 'Immutable · flights + messages reference it' : '2-letter IATA designator'} />
                  <HelpField label="AWB prefix" rule={(v) => (/^\d{3}$/.test(v) ? { ok: true } : { ok: false, msg: 'exactly 3 digits' })} mono inputMode="numeric" maxLength={3} value={alForm.prefix} onChange={(v) => setAlForm({ ...alForm, prefix: v.replace(/\D/g, '') })} placeholder="555" hint="IATA Resolution 600a · cargo accounting prefix" />
                  <div className="space-y-1.5"><Label>Name *</Label><Input value={alForm.name} onChange={(e) => setAlForm({ ...alForm, name: e.target.value })} placeholder="SkyCargo Express" /></div>
                  <div className="space-y-1.5"><Label>Country *</Label><Input value={alForm.country} onChange={(e) => setAlForm({ ...alForm, country: e.target.value })} placeholder="Pakistan" /></div>
                  <div className="space-y-1.5"><Label>Alliance / partnership</Label><Input value={alForm.alliance} onChange={(e) => setAlForm({ ...alForm, alliance: e.target.value })} placeholder="e.g. interline partner" /></div>
                  <div className="space-y-1.5"><Label>Remarks</Label><Input value={alForm.remarks} onChange={(e) => setAlForm({ ...alForm, remarks: e.target.value })} placeholder="optional note" /></div>
                  <div className="flex items-center gap-2">
                    <Switch checked={alForm.cargo} onCheckedChange={(v) => setAlForm({ ...alForm, cargo: v })} aria-label="Operates cargo" />
                    <Label className="cursor-pointer">Operates cargo</Label>
                  </div>
                  <div className="flex items-center gap-2">
                    <Switch checked={alForm.active} onCheckedChange={(v) => setAlForm({ ...alForm, active: v })} aria-label="Active" />
                    <Label className="cursor-pointer">Active</Label>
                  </div>
                </div>
                <DialogFooter>
                  <Button variant="outline" onClick={() => setAlOpen(false)}>Cancel</Button>
                  <Button
                    onClick={saveAirline}
                    disabled={busy || alForm.name.length < 3 || alForm.country.length < 3 || !/^\d{3}$/.test(alForm.prefix) || (!editingAl && !/^[A-Za-z0-9]{2}$/.test(alForm.iataCode))}
                  >
                    {editingAl ? 'Save changes' : 'Add airline'}
                  </Button>
                </DialogFooter>
              </DialogContent>
            </Dialog>
          ) : (
            <span className="flex items-center gap-1.5 text-[11px] text-muted-foreground"><Eye className="h-3.5 w-3.5" /> Read-only · master.manage (ADMIN) required to add airlines</span>
          )}
        </div>
        <Card>
          <CardContent className="p-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Code</TableHead>
                  <TableHead>AWB prefix</TableHead>
                  <TableHead>Name</TableHead>
                  <TableHead>Country</TableHead>
                  <TableHead>Alliance</TableHead>
                  <TableHead>Cargo</TableHead>
                  <TableHead>Status</TableHead>
                  {mayManageAirlines && <TableHead className="text-right">Edit</TableHead>}
                </TableRow>
              </TableHeader>
              <TableBody>
                {airlines.map((al) => (
                  <TableRow key={al.id}>
                    <TableCell className="font-mono font-bold">{al.iataCode}</TableCell>
                    <TableCell className="font-mono text-xs">{al.prefix}</TableCell>
                    <TableCell className="text-xs">{al.name}</TableCell>
                    <TableCell className="text-xs">{al.country}</TableCell>
                    <TableCell className="text-xs">{al.alliance ?? <span className="text-muted-foreground">—</span>}</TableCell>
                    <TableCell>{al.cargo ? <TagBadge label="CARGO" text="yes" /> : <span className="text-xs text-muted-foreground">no</span>}</TableCell>
                    <TableCell>{al.active ? <TagBadge label="ACTIVE" text="yes" /> : <TagBadge label="INACTIVE" text="no" />}</TableCell>
                    {mayManageAirlines && (
                      <TableCell className="text-right">
                        <Button variant="ghost" size="sm" className="h-7 px-2" onClick={() => openEditAirline(al)} title={`Edit ${al.iataCode}`}>
                          <Pencil className="h-3 w-3" />
                        </Button>
                      </TableCell>
                    )}
                  </TableRow>
                ))}
                {airlines.length === 0 && (
                  <TableRow><TableCell colSpan={8} className="py-6 text-center text-xs text-muted-foreground">No airlines loaded yet · add the first carrier above.</TableCell></TableRow>
                )}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      </TabsContent>

      <TabsContent value="users" className="space-y-3">
        <div className="flex flex-wrap items-center justify-end gap-2">
          {mayManageUsers ? (
            <>
              {/* creation lives on the dedicated pages (user request: the
                  full staff form for Airline/GHA/GSA staff, a separate
                  page for agents) · deep-link through the hash router */}
              <Button size="sm" className="h-8 text-xs" onClick={() => { window.location.hash = '#/user-accounts' }}>
                <UserPlus className="h-3.5 w-3.5 mr-1" /> New Staff User (Airline/GHA/GSA)
              </Button>
              <Button size="sm" variant="outline" className="h-8 text-xs" onClick={() => { window.location.hash = '#/agent-users' }}>
                <UserPlus className="h-3.5 w-3.5 mr-1" /> New Agent User (separate page)
              </Button>
            </>
          ) : (
            <span className="flex items-center gap-1.5 text-[11px] text-muted-foreground"><Eye className="h-3.5 w-3.5" /> Read-only · user.manage (ADMIN) required</span>
          )}
        </div>

        {/* edit-user dialog · username read-only (login identifier + audit
            actor string); API re-checks user.manage + self/last-admin guards */}
        <Dialog open={editUOpen} onOpenChange={setEditUOpen}>
          <DialogContent className="max-w-md">
            <DialogHeader><DialogTitle>Edit user profile</DialogTitle>
              <p className="text-xs text-muted-foreground">
                {editTarget ? (
                  <>Profile <span className="font-mono font-semibold">{editTarget.username}</span> · changes are audit-logged (before → after). Username cannot be changed.</>
                ) : (
                  'Changes are audit-logged.'
                )}
              </p>
            </DialogHeader>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label>Username (fixed)</Label>
                <Input value={editTarget?.username ?? ''} disabled className="font-mono text-xs" />
              </div>
              <div className="space-y-1.5">
                <Label>Role *</Label>
                <Select value={euForm.role} onValueChange={(v) => setEuForm({ ...euForm, role: v })}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>{['ADMIN', 'AIRLINE_STAFF', 'GHA', 'GSA', 'AGENT', 'MANAGEMENT'].map((r) => <SelectItem key={r} value={r}>{r}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5 sm:col-span-2"><Label>Full name *</Label><Input value={euForm.name} onChange={(e) => setEuForm({ ...euForm, name: e.target.value })} placeholder="Ahmed Raza" /></div>
              <HelpField label="Email" rule="email" inputMode="email" value={euForm.email} onChange={(v) => setEuForm({ ...euForm, email: v })} placeholder="ahmed@airline.com" className="sm:col-span-2" />
              <div className="space-y-1.5 sm:col-span-2">
                <Label>Linked participant (agents)</Label>
                <Select value={euForm.participantId || 'none'} onValueChange={(v) => setEuForm({ ...euForm, participantId: v === 'none' ? '' : v })}>
                  <SelectTrigger><SelectValue placeholder="None · airline staff" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">None · airline staff</SelectItem>
                    {participants.map((p) => <SelectItem key={p.id} value={p.id}>{p.code} · {p.name}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <label className="flex items-center gap-2 text-xs sm:col-span-2">
                <Switch checked={euForm.active} onCheckedChange={(v) => setEuForm({ ...euForm, active: v })} aria-label="Account active" />
                Account active · inactive profiles cannot sign in
              </label>
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={() => setEditUOpen(false)}>Cancel</Button>
              <Button
                onClick={updateUser}
                disabled={busy || euForm.name.trim().length < 2 || (euForm.email.trim() !== '' && !FIELD_RULES.email(euForm.email).ok)}
              >
                Save changes
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
        <Card>
          <CardContent className="p-0">
            <Table>
              <TableHeader><TableRow><TableHead>Username</TableHead><TableHead>Name</TableHead><TableHead>Email</TableHead><TableHead>Role</TableHead><TableHead>Linked participant</TableHead><TableHead>Active</TableHead><TableHead className="text-right">Actions</TableHead></TableRow></TableHeader>
              <TableBody>
                {users.map((u) => (
                  <TableRow key={u.id}>
                    <TableCell className="font-mono text-xs">{u.username}</TableCell>
                    <TableCell className="text-xs">{u.name}</TableCell>
                    <TableCell className="text-xs text-muted-foreground">{u.email ?? '-'}</TableCell>
                    <TableCell><TagBadge label={u.role} /></TableCell>
                    <TableCell className="text-xs">{u.participant?.name ?? '-'}</TableCell>
                    <TableCell><TagBadge label={u.active ? 'CONFIRMED' : 'CANCELLED'} text={u.active ? 'yes' : 'no'} /></TableCell>
                    <TableCell className="text-right">
                      {mayManageUsers ? (
                        <Button variant="ghost" size="sm" className="h-7 px-2 text-[11px]" onClick={() => openEditUser(u)} aria-label={`Edit profile ${u.username}`}>
                          <Pencil className="h-3 w-3 mr-1" /> Edit
                        </Button>
                      ) : (
                        <span className="text-[10px] text-muted-foreground">-</span>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-3 space-y-1.5">
            <p className="text-xs font-semibold">Role → permission matrix <span className="font-normal text-muted-foreground">(enforced server-side on every API route)</span></p>
            {Object.entries(RBAC).map(([role, def]) => (
              <div key={role} className="flex gap-2 text-[11px] leading-relaxed">
                <span className="w-28 shrink-0 font-mono font-semibold">{role}</span>
                <span className="break-all font-mono text-muted-foreground">{def.can.join(' · ')}</span>
              </div>
            ))}
          </CardContent>
        </Card>
        <p className="text-[11px] text-muted-foreground">Roles: ADMIN (full), AIRLINE_STAFF (ops), GHA (warehouse), GSA (sales desk), AGENT (own bookings), MANAGEMENT (read/reports). Enforced in API via permission matrix (src/lib/cargo/constants.ts). Full account maintenance: User Accounts (staff) and Agent Users (agent portal) pages.</p>
      </TabsContent>

      <TabsContent value="protocol" className="space-y-3">
        <p className="text-xs text-muted-foreground">
          Backend integration setting · this open-source system lets every operator choose how outbound partner messaging is carried.
          The choice drives FWB / FHL / FSU / FMA channel tagging and ONE Record publishing across the API (audit-logged on every change).
        </p>
        {/* Integration path · the exact code route each protocol takes, so an
            operator can see WHERE the SITA gateway and the ONE Record API
            plug in without reading the source tree. */}
        <div className="rounded-lg border p-3">
          <p className="mb-2 text-xs font-semibold">Integration path · where ONE Record and SITA connect</p>
          <div className="space-y-1 font-mono text-[11px] leading-relaxed">
            <p><span className="text-muted-foreground">1 · AWB issued   </span>POST /api/awb → FWB built (lib/cargo/cimp) → MessageLog (channel SITA) → SITA Type B gateway</p>
            <p><span className="text-muted-foreground">2 · Status post  </span>POST /api/awb/[number]/status → FSU → EDI Routing rules (Admin → EDI Routing) → partner addresses</p>
            <p><span className="text-muted-foreground">3 · Same events  </span>lib/cargo/protocol → syncAwbToOneRecord → OneRecordObject store → REST /api/onerecord (JSON-LD)</p>
            <p><span className="text-muted-foreground">4 · Scheduled    </span>server worker (instrumentation.ts → lib/cargo/autosync) → catch-up sync every N min → /api/onerecord</p>
          </div>
        </div>
        <div className="grid gap-3 md:grid-cols-3">
          {PROTOCOL_MODES.map((m) => {
            const active = protocolMode === m
            const title = m === 'CIMP' ? 'Cargo-IMP (SITA Type B)' : m === 'ONE_RECORD' ? 'ONE Record (JSON-LD)' : 'Both · cutover mode'
            const desc = m === 'CIMP'
              ? 'Classic Type B messaging: FWB, FHL, FFM, FSU over the SITA network. Legacy partners keep working unchanged.'
              : m === 'ONE_RECORD'
                ? 'IATA ONE Record: AWB issuance & status events publish as Waybill / Piece / LogisticsEvent JSON-LD objects; SITA queueing off.'
                : 'Dual-run during migration · every event goes out on Type B AND publishes to ONE Record.'
            return (
              <button
                key={m}
                disabled={busy || !mayManageUsers}
                onClick={() => changeProtocol(m)}
                className={`rounded-lg border p-3 text-left transition-colors ${
                  active ? 'border-primary bg-primary/5 ring-1 ring-primary' : 'border-border hover:border-primary/40'
                } ${!mayManageUsers ? 'cursor-not-allowed opacity-70' : ''}`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold">{title}</span>
                  {active && <TagBadge label="ACTIVE" text={m} />}
                </div>
                <p className="mt-1.5 text-[11px] leading-relaxed text-muted-foreground">{desc}</p>
              </button>
            )
          })}
        </div>
        {!mayManageUsers && (
          <p className="flex items-center gap-1.5 text-[11px] text-muted-foreground"><Eye className="h-3.5 w-3.5" /> Read-only: changing the protocol needs user.manage (ADMIN)</p>
        )}
        {protocolEffect[protocolMode] && (
          <p className="rounded-md bg-secondary/60 p-2.5 text-[11px] leading-relaxed text-secondary-foreground">{protocolEffect[protocolMode]}</p>
        )}
        {/* AUTO SYNC · scheduled catch-up next to the event-driven publish.
            Same divider pattern as the console below (no nested cards). */}
        <div className="border-t pt-4">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <div className="flex items-center gap-2">
              <RefreshCw className="h-4 w-4 text-primary" />
              <div>
                <p className="text-sm font-semibold">ONE Record auto sync</p>
                <p className="text-[11px] text-muted-foreground">Server-side scheduler re-syncs changed and missing AWBs. Event-driven publish (issuance, FSU, delivery) always runs; this is the periodic safety net.</p>
              </div>
            </div>
            <div className="ml-auto flex items-center gap-2">
              <Select
                value={String(autoSync?.intervalMin ?? 15)}
                onValueChange={(v) => changeAutoSync(autoSync?.enabled ?? false, Number(v))}
                disabled={!mayManageUsers || busy}
              >
                <SelectTrigger className="h-8 w-[112px] text-xs"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {[5, 10, 15, 30, 60].map((m) => <SelectItem key={m} value={String(m)}>every {m} min</SelectItem>)}
                </SelectContent>
              </Select>
              <Button variant="outline" size="sm" className="h-8 text-xs" onClick={runAutoSyncNow} disabled={busy || !autoSync}>
                Run now
              </Button>
              <Switch
                checked={autoSync?.enabled ?? false}
                onCheckedChange={(v) => changeAutoSync(v)}
                disabled={!mayManageUsers || busy}
                aria-label="Toggle ONE Record auto sync"
              />
            </div>
          </div>
          <p className="mt-2 text-[11px] text-muted-foreground">
            {autoSync?.lastRun
              ? `Last run ${fmtDate(autoSync.lastRun)} by ${autoSync.lastResult?.actor ?? 'scheduler'} · scanned ${autoSync.lastResult?.scanned ?? 0} · synced ${autoSync.lastResult?.synced ?? 0} · failed ${autoSync.lastResult?.failed ?? 0}`
              : 'Never run yet · turn the switch on or press Run now.'}
          </p>
          {!mayManageUsers && (
            <p className="mt-1 flex items-center gap-1.5 text-[11px] text-muted-foreground"><Eye className="h-3.5 w-3.5" /> Toggling auto sync needs user.manage (ADMIN)</p>
          )}
        </div>
        {/* ONE Record console as its own section: separated by a divider, not
            nested inside another bordered surface (no cards inside cards) */}
        <div className="border-t pt-4">
          <p className="mb-3 text-sm font-semibold">ONE Record console <span className="font-normal text-muted-foreground">· logistics object graph &amp; event log (REST API: /api/onerecord)</span></p>
          <OneRecordModule refreshToken={refreshToken} />
        </div>
      </TabsContent>

      <TabsContent value="password-policy" className="mt-4">
        <PasswordPolicyPanel user={user} />
      </TabsContent>

      <TabsContent value="edi" className="mt-4">
        <EdiRouting user={user} refreshToken={refreshToken} />
      </TabsContent>

      <TabsContent value="embargoes" className="space-y-3">
        <div className="flex justify-end">
          {mayManageEmbargoes ? (
            <Dialog open={eOpen} onOpenChange={setEOpen}>
              <DialogTrigger asChild><Button><Plus className="h-4 w-4 mr-1" /> Impose Embargo</Button></DialogTrigger>
            <DialogContent className="max-w-md">
              <DialogHeader><DialogTitle>Impose embargo</DialogTitle></DialogHeader>
              <div className="grid grid-cols-2 gap-3">
                <HelpField label="Origin" rule={(v) => (v === '*' ? { ok: true } : FIELD_RULES.airport(v))} mono upper maxLength={3} value={eForm.origin} onChange={(v) => setEForm({ ...eForm, origin: v })} placeholder="*" hint="* = any station" />
                <HelpField label="Destination" rule={(v) => (v === '*' ? { ok: true } : FIELD_RULES.airport(v))} mono upper maxLength={3} value={eForm.destination} onChange={(v) => setEForm({ ...eForm, destination: v })} placeholder="*" hint="* = any station" />
                <div className="space-y-1.5">
                  <Label>Commodity</Label>
                  <Select value={eForm.commodityCode} onValueChange={(v) => setEForm({ ...eForm, commodityCode: v })}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent><SelectItem value="">All commodities</SelectItem>{['GEN', 'PER', 'VAL', 'HEA', 'DGR'].map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}</SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5"><Label>Valid until</Label><Input type="date" value={eForm.validTo} onChange={(e) => setEForm({ ...eForm, validTo: e.target.value })} /></div>
                <div className="space-y-1.5 sm:col-span-2"><Label>Reason *</Label><Input value={eForm.reason} onChange={(e) => setEForm({ ...eForm, reason: e.target.value })} placeholder="e.g. Runway maintenance, seasonal restriction..." /></div>
              </div>
                <DialogFooter><Button variant="outline" onClick={() => setEOpen(false)}>Cancel</Button><Button onClick={createEmbargo} disabled={busy || eForm.reason.length < 3 || !FIELD_RULES.airport(eForm.origin === '*' ? 'KHI' : eForm.origin).ok || !FIELD_RULES.airport(eForm.destination === '*' ? 'KHI' : eForm.destination).ok}>Impose</Button></DialogFooter>
            </DialogContent>
          </Dialog>
          ) : (
            <span className="flex items-center gap-1.5 text-[11px] text-muted-foreground"><Eye className="h-3.5 w-3.5" /> Read-only · embargo.manage required</span>
          )}
        </div>
        <Card>
          <CardContent className="p-0">
            <Table>
              <TableHeader><TableRow><TableHead>Route</TableHead><TableHead>Commodity</TableHead><TableHead>Reason</TableHead><TableHead>Valid</TableHead><TableHead className="text-right">Active</TableHead></TableRow></TableHeader>
              <TableBody>
                {embargoes.map((e) => (
                  <TableRow key={e.id}>
                    <TableCell className="font-mono text-xs">{e.origin}-{e.destination}</TableCell>
                    <TableCell className="font-mono text-xs">{e.commodityCode ?? 'ALL'}</TableCell>
                    <TableCell className="text-xs max-w-72"><p className="truncate">{e.reason}</p></TableCell>
                    <TableCell className="text-[11px] text-muted-foreground">{fmtDate(e.validFrom)} → {fmtDate(e.validTo)}</TableCell>
                    <TableCell className="text-right"><Switch checked={e.active} disabled={!mayManageEmbargoes} onCheckedChange={(v) => toggleEmbargo(e.id, v)} /></TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      </TabsContent>

      <TabsContent value="allotments" className="space-y-3">
        <div className="flex justify-end">
          {mayManageAllotments ? (
            <Dialog open={aOpen} onOpenChange={setAOpen}>
              <DialogTrigger asChild><Button><Plus className="h-4 w-4 mr-1" /> Create Allotment</Button></DialogTrigger>
            <DialogContent className="max-w-md">
              <DialogHeader><DialogTitle>Allot capacity to agent</DialogTitle></DialogHeader>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5 sm:col-span-2">
                  <Label>Agent</Label>
                  <Select value={aForm.participantId} onValueChange={(v) => setAForm({ ...aForm, participantId: v })}>
                    <SelectTrigger><SelectValue placeholder="Select participant" /></SelectTrigger>
                    <SelectContent>{participants.filter((p) => p.type === 'AGENT').map((p) => <SelectItem key={p.id} value={p.id}>{p.code} · {p.name}</SelectItem>)}</SelectContent>
                  </Select>
                </div>
                <HelpField label="Flight no" rule="flightNo" required mono upper maxLength={7} value={aForm.flightNo} onChange={(v) => setAForm({ ...aForm, flightNo: v })} placeholder="SQX207" className="sm:col-span-2" />
                <HelpField label="Weight (kg)" rule="weight" inputMode="decimal" value={aForm.weightKg} onChange={(v) => setAForm({ ...aForm, weightKg: v })} placeholder="1000" />
                <div className="space-y-1.5"><Label>Volume (m³)</Label><Input type="number" value={aForm.volumeM3} onChange={(e) => setAForm({ ...aForm, volumeM3: e.target.value })} /></div>
                <HelpField label="Origin" rule="airport" mono upper maxLength={3} value={aForm.origin} onChange={(v) => setAForm({ ...aForm, origin: v })} placeholder="KHI" />
                <HelpField label="Destination" rule="airport" mono upper maxLength={3} value={aForm.destination} onChange={(v) => setAForm({ ...aForm, destination: v })} placeholder="DXB" />
              </div>
                <DialogFooter><Button variant="outline" onClick={() => setAOpen(false)}>Cancel</Button><Button onClick={createAllotment} disabled={busy || !aForm.participantId || !FIELD_RULES.flightNo(aForm.flightNo).ok || !FIELD_RULES.airport(aForm.origin).ok || !FIELD_RULES.airport(aForm.destination).ok || !FIELD_RULES.weight(aForm.weightKg).ok}>Create</Button></DialogFooter>
            </DialogContent>
          </Dialog>
          ) : (
            <span className="flex items-center gap-1.5 text-[11px] text-muted-foreground"><Eye className="h-3.5 w-3.5" /> Read-only · allotment.create required</span>
          )}
        </div>
        <Card>
          <CardContent className="p-0">
            <Table>
              <TableHeader><TableRow><TableHead>Agent</TableHead><TableHead>Flight</TableHead><TableHead>Route</TableHead><TableHead className="text-right">Allotted / Used</TableHead><TableHead>Valid</TableHead></TableRow></TableHeader>
              <TableBody>
                {allotments.map((a) => (
                  <TableRow key={a.id}>
                    <TableCell className="text-xs">{a.participant.name}</TableCell>
                    <TableCell className="font-mono text-xs">{a.flightNo}</TableCell>
                    <TableCell className="font-mono text-xs">{a.origin}-{a.destination}</TableCell>
                    <TableCell className="text-right text-xs">{a.weightKg} kg<div className="text-[10px] text-muted-foreground">used {a.usedWeightKg} kg</div></TableCell>
                    <TableCell className="text-[11px] text-muted-foreground">{fmtDate(a.validFrom)} → {fmtDate(a.validTo)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      </TabsContent>

      <TabsContent value="duties" className="space-y-3">
        <DutyCodes user={user} refreshToken={refreshToken} />
      </TabsContent>

      <TabsContent value="locks" className="space-y-3">
        <p className="text-xs text-muted-foreground">
          Live single-editor locks. While a lock is held, nobody else can edit that AWB/flight or post statuses against it.
          Auto-released 90s after the holder stops heartbeating. ADMIN may force-release an abandoned lock (audit-logged).
        </p>
        <Card>
          <CardContent className="p-0">
            <Table>
              <TableHeader><TableRow><TableHead>Record</TableHead><TableHead>Held by</TableHead><TableHead>Station</TableHead><TableHead>Acquired</TableHead><TableHead className="text-right">Time left</TableHead><TableHead /></TableRow></TableHeader>
              <TableBody>
                {locks.length === 0 && <TableRow><TableCell colSpan={6} className="py-8 text-center text-muted-foreground">No active edit locks · all records are free</TableCell></TableRow>}
                {locks.map((l) => (
                  <TableRow key={l.id}>
                    <TableCell className="text-xs"><TagBadge label={l.entityType} text={l.entityId} /></TableCell>
                    <TableCell className="text-xs">{l.lockedByName || l.lockedBy}<div className="text-[10px] text-muted-foreground">@{l.lockedBy}</div></TableCell>
                    <TableCell className="font-mono text-xs">{l.station}</TableCell>
                    <TableCell className="text-[11px] text-muted-foreground">{fmtDate(l.acquiredAt)}</TableCell>
                    <TableCell className="text-right text-xs tabular-nums">{l.secondsLeft}s</TableCell>
                    <TableCell className="text-right">
                      {may('user.manage') && (
                        <Button size="sm" variant="outline" className="h-7 text-[11px] text-red-700" disabled={busy} onClick={() => forceReleaseLock(l)}>Take over</Button>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      </TabsContent>
    </Tabs>
  )
}
