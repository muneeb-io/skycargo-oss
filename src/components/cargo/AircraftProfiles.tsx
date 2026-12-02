'use client'

// ============================================================
// AIRCRAFT PROFILING · default load configuration per type & route lane
// Mirrors the classic profiling screen: identity (type/name/IATA code),
// route + effective stamp, the capacity plan (default / free-sale / FFR /
// full capacity), overbooking parameters, permitted ULD types and the
// deck/position layout. The saved plan feeds flight build-up and the
// load-plan W/B check.
// Access mirrors the API: view = flight.read · edit = flight.manage
// (buttons stay visible but the API rejects callers without the permission
// · defense in depth, the shell only hides whole modules).
// ============================================================

import { useCallback, useEffect, useState } from 'react'
import { Card, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { useToast } from '@/hooks/use-toast'
import { Plus, RefreshCw, Pencil, Trash2, Plane } from 'lucide-react'
import { TagBadge } from './shared'
import { api, type DemoUser } from './client-api'
import { HelpField, RuleHint } from './field-help'

interface ProfilePosition {
  id: string
  deck: string
  name: string
  uldType: string | null
  maxWeightKg: number | null
  maxVolumeM3: number | null
  seq: number
}

interface Profile {
  id: string
  code: string
  name: string
  iataCode: string | null
  category: string
  carrierCode: string | null
  registration: string | null
  origin: string | null
  destination: string | null
  effectiveFrom: string | null
  defaultWeightKg: number
  defaultVolumeM3: number
  freeSaleWeightKg: number
  freeSaleVolumeM3: number
  ffrWeightKg: number
  ffrVolumeM3: number
  maxPayloadKg: number
  maxVolumeM3: number
  overbookWeightPct: number
  overbookVolumePct: number
  allowedUldTypes: string // JSON array
  positions: ProfilePosition[]
  flightsUsingCode: number
  updatedAt: string
}

/** Editable deck-position row (strings while the operator types). */
interface FormPos {
  deck: string
  name: string
  uldType: string
  maxWeightKg: string
  maxVolumeM3: string
}

interface ProfileForm {
  code: string
  name: string
  iataCode: string
  category: string
  carrierCode: string
  registration: string
  origin: string
  destination: string
  effectiveFrom: string // datetime-local value
  defaultWeightKg: string
  defaultVolumeM3: string
  freeSaleWeightKg: string
  freeSaleVolumeM3: string
  ffrWeightKg: string
  ffrVolumeM3: string
  maxPayloadKg: string
  maxVolumeM3: string
  overbookWeightPct: string
  overbookVolumePct: string
  uldTypes: string[]
  positions: FormPos[]
}

const ULD_TYPES = ['AKE', 'AKH', 'PMC', 'PAG', 'PLA', 'AMA', 'RKN', 'APE']
const CATEGORIES = ['PASSENGER', 'CARGO', 'COMBI'] as const

const EMPTY_POS: FormPos = { deck: 'LOWER', name: '', uldType: 'AKE', maxWeightKg: '', maxVolumeM3: '' }

const EMPTY_FORM: ProfileForm = {
  code: '',
  name: '',
  iataCode: '',
  category: 'PASSENGER',
  carrierCode: '',
  registration: '',
  origin: '',
  destination: '',
  effectiveFrom: '',
  defaultWeightKg: '',
  defaultVolumeM3: '',
  freeSaleWeightKg: '',
  freeSaleVolumeM3: '',
  ffrWeightKg: '',
  ffrVolumeM3: '',
  maxPayloadKg: '',
  maxVolumeM3: '',
  overbookWeightPct: '',
  overbookVolumePct: '',
  uldTypes: [],
  positions: [],
}

/** ISO timestamp -> datetime-local input value (local time). */
function toLocalInput(iso: string | null): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`
}

const fmtW = (n: number) => (n ? n.toLocaleString('en-US') : '0')
const fmtV = (n: number) => (n ? n.toFixed(3) : '0.000')

function fmtStamp(iso: string | null): string {
  if (!iso) return '-'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return '-'
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}

export function AircraftProfiles({ user, refreshToken }: { user: DemoUser; refreshToken: number }) {
  const { toast } = useToast()
  const [profiles, setProfiles] = useState<Profile[]>([])
  const [dialogOpen, setDialogOpen] = useState(false)
  const [editId, setEditId] = useState<string | null>(null)
  const [form, setForm] = useState<ProfileForm>(EMPTY_FORM)
  const [busy, setBusy] = useState(false)
  const [deleteTarget, setDeleteTarget] = useState<Profile | null>(null)

  const load = useCallback(async () => {
    try {
      const r = await api<{ profiles: Profile[] }>('/api/aircraft-profiles')
      setProfiles(r.profiles)
    } catch (e) {
      toast({ title: 'Load failed', description: (e as Error).message, variant: 'destructive' })
    }
  }, [toast])

  useEffect(() => {
    load()
  }, [load, refreshToken])

  const set = (patch: Partial<ProfileForm>) => setForm((f) => ({ ...f, ...patch }))

  const openCreate = () => {
    setEditId(null)
    setForm(EMPTY_FORM)
    setDialogOpen(true)
  }

  const openEdit = (p: Profile) => {
    setEditId(p.id)
    setForm({
      code: p.code,
      name: p.name,
      iataCode: p.iataCode ?? '',
      category: p.category,
      carrierCode: p.carrierCode ?? '',
      registration: p.registration ?? '',
      origin: p.origin ?? '',
      destination: p.destination ?? '',
      effectiveFrom: toLocalInput(p.effectiveFrom),
      defaultWeightKg: String(p.defaultWeightKg || ''),
      defaultVolumeM3: String(p.defaultVolumeM3 || ''),
      freeSaleWeightKg: String(p.freeSaleWeightKg || ''),
      freeSaleVolumeM3: String(p.freeSaleVolumeM3 || ''),
      ffrWeightKg: String(p.ffrWeightKg || ''),
      ffrVolumeM3: String(p.ffrVolumeM3 || ''),
      maxPayloadKg: String(p.maxPayloadKg || ''),
      maxVolumeM3: String(p.maxVolumeM3 || ''),
      overbookWeightPct: String(p.overbookWeightPct || ''),
      overbookVolumePct: String(p.overbookVolumePct || ''),
      uldTypes: (() => {
        try {
          const arr = JSON.parse(p.allowedUldTypes) as string[]
          return Array.isArray(arr) ? arr : []
        } catch {
          return []
        }
      })(),
      positions: p.positions.map((x) => ({
        deck: x.deck,
        name: x.name,
        uldType: x.uldType ?? '',
        maxWeightKg: x.maxWeightKg === null ? '' : String(x.maxWeightKg),
        maxVolumeM3: x.maxVolumeM3 === null ? '' : String(x.maxVolumeM3),
      })),
    })
    setDialogOpen(true)
  }

  const toggleUldType = (t: string) =>
    setForm((f) => ({
      ...f,
      uldTypes: f.uldTypes.includes(t) ? f.uldTypes.filter((x) => x !== t) : [...f.uldTypes, t],
    }))

  const submit = async () => {
    setBusy(true)
    try {
      const payload = {
        code: form.code,
        name: form.name,
        iataCode: form.iataCode || null,
        category: form.category,
        carrierCode: form.carrierCode || null,
        registration: form.registration || null,
        origin: form.origin || null,
        destination: form.destination || null,
        effectiveFrom: form.effectiveFrom ? new Date(form.effectiveFrom).toISOString() : null,
        defaultWeightKg: Number(form.defaultWeightKg) || 0,
        defaultVolumeM3: Number(form.defaultVolumeM3) || 0,
        freeSaleWeightKg: Number(form.freeSaleWeightKg) || 0,
        freeSaleVolumeM3: Number(form.freeSaleVolumeM3) || 0,
        ffrWeightKg: Number(form.ffrWeightKg) || 0,
        ffrVolumeM3: Number(form.ffrVolumeM3) || 0,
        maxPayloadKg: Number(form.maxPayloadKg) || 0,
        maxVolumeM3: Number(form.maxVolumeM3) || 0,
        overbookWeightPct: Number(form.overbookWeightPct) || 0,
        overbookVolumePct: Number(form.overbookVolumePct) || 0,
        allowedUldTypes: form.uldTypes,
        // unnamed rows are dropped · they were never a real position
        positions: form.positions
          .filter((p) => p.name.trim() !== '')
          .map((p, i) => ({
            deck: p.deck,
            name: p.name,
            uldType: p.uldType || null,
            maxWeightKg: p.maxWeightKg === '' ? null : Number(p.maxWeightKg),
            maxVolumeM3: p.maxVolumeM3 === '' ? null : Number(p.maxVolumeM3),
            seq: i,
          })),
      }
      if (editId) {
        await api(`/api/aircraft-profiles/${editId}`, { method: 'PATCH', body: payload, user })
        toast({ title: `Profile ${form.code.toUpperCase()} updated` })
      } else {
        await api('/api/aircraft-profiles', { method: 'POST', body: payload, user })
        toast({ title: `Profile ${form.code.toUpperCase()} created`, description: 'Default load config is ready for flight build-up' })
      }
      setDialogOpen(false)
      load()
    } catch (e) {
      toast({ title: 'Save failed', description: (e as Error).message, variant: 'destructive' })
    } finally {
      setBusy(false)
    }
  }

  const remove = async (p: Profile) => {
    try {
      await api(`/api/aircraft-profiles/${p.id}`, { method: 'DELETE', user })
      toast({ title: `Profile ${p.code} deleted` })
      setDeleteTarget(null)
      load()
    } catch (e) {
      toast({ title: 'Delete failed', description: (e as Error).message, variant: 'destructive' })
    }
  }

  const passengerCount = profiles.filter((p) => p.category === 'PASSENGER').length
  const cargoCount = profiles.filter((p) => p.category !== 'PASSENGER').length
  const withDeck = profiles.filter((p) => p.positions.length > 0).length
  const canEdit = ['ADMIN', 'AIRLINE_STAFF'].includes(user.role)

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-2 text-xs">
          <Card className="px-3 py-2"><span className="font-semibold">{profiles.length}</span> profiles</Card>
          <Card className="px-3 py-2"><span className="font-semibold">{passengerCount}</span> passenger</Card>
          <Card className="px-3 py-2"><span className="font-semibold">{cargoCount}</span> cargo/combi</Card>
          <Card className="px-3 py-2"><span className="font-semibold">{withDeck}</span> with deck layout</Card>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" size="icon" onClick={() => load()}><RefreshCw className="h-4 w-4" /></Button>
          <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
            <DialogTrigger asChild><Button onClick={openCreate}><Plus className="h-4 w-4 mr-1" /> New Profile</Button></DialogTrigger>
            <DialogContent className="max-h-[88vh] max-w-4xl overflow-y-auto scroll-thin">
              <DialogHeader>
                <DialogTitle>{editId ? `Edit profile · ${form.code}` : 'New aircraft profile'}</DialogTitle>
              </DialogHeader>

              {/* ---- identity & route ---- */}
              <div className="space-y-3">
                <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Basic information</p>
                <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
                  <HelpField label="Aircraft Type" rule={(v) => ({ ok: v.trim().length >= 2, msg: 'Type code, 2+ chars', example: '77W' })} required mono upper maxLength={10} value={form.code} onChange={(v) => set({ code: v })} placeholder="77W" hint="IATA type code · matches the fleet catalogue when present" />
                  <div className="space-y-1.5 md:col-span-2">
                    <Label>Aircraft Name <span className="text-red-500">*</span></Label>
                    <Input value={form.name} onChange={(e) => set({ name: e.target.value })} placeholder="Boeing 777-300" />
                  </div>
                  <HelpField label="IATA Code" rule={(v) => ({ ok: /^[A-Z0-9]{1,3}$/.test(v.trim()), msg: '1-3 alphanumeric group letter', example: 'W' })} mono upper maxLength={3} value={form.iataCode} onChange={(v) => set({ iataCode: v })} placeholder="W" />
                  <div className="space-y-1.5">
                    <Label>Category</Label>
                    <Select value={form.category} onValueChange={(v) => set({ category: v })}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>{CATEGORIES.map((c) => <SelectItem key={c} value={c}>{c.charAt(0) + c.slice(1).toLowerCase()}</SelectItem>)}</SelectContent>
                    </Select>
                  </div>
                  <HelpField label="Carrier" rule={(v) => ({ ok: /^[A-Z0-9]{2,4}$/.test(v.trim()), msg: 'Airline designator 2-4 chars', example: 'SQX' })} mono upper maxLength={4} value={form.carrierCode} onChange={(v) => set({ carrierCode: v })} placeholder="SQX" />
                  <HelpField label="Registration" rule={(v) => ({ ok: v.trim().length >= 3, msg: 'Tail number, 3+ chars', example: 'XX-CMS' })} mono upper maxLength={12} value={form.registration} onChange={(v) => set({ registration: v })} placeholder="XX-CMS" hint="Fill only when profiling a specific airframe" />
                  <div className="space-y-1.5">
                    <Label>Effective from</Label>
                    <Input type="datetime-local" value={form.effectiveFrom} onChange={(e) => set({ effectiveFrom: e.target.value })} />
                  </div>
                  <HelpField label="Origin" rule={(v) => ({ ok: /^[A-Z]{3}$/.test(v.trim()), msg: '3-letter IATA station', example: 'LHE' })} mono upper maxLength={3} value={form.origin} onChange={(v) => set({ origin: v })} placeholder="LHE" hint="Empty = type-wide default" />
                  <HelpField label="Destination" rule={(v) => ({ ok: /^[A-Z]{3}$/.test(v.trim()), msg: '3-letter IATA station', example: 'RUH' })} mono upper maxLength={3} value={form.destination} onChange={(v) => set({ destination: v })} placeholder="RUH" />
                </div>
              </div>

              {/* ---- capacity plan ---- */}
              <div className="space-y-3">
                <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Capacity plan (kg / m³)</p>
                <RuleHint>Default = planned payload for flight build-up · Free sale = commercial capacity outside blocked space · FFR = blocked-space allotment · Full capacity = physical ceiling used by the load-plan check.</RuleHint>
                <div className="overflow-hidden rounded-md border">
                  <Table>
                    <TableHeader>
                      <TableRow><TableHead className="w-44">Plan</TableHead><TableHead>Weight (kg)</TableHead><TableHead>Volume (m³)</TableHead></TableRow>
                    </TableHeader>
                    <TableBody>
                      <TableRow>
                        <TableCell className="text-xs font-medium">Default</TableCell>
                        <TableCell><Input type="number" min="0" value={form.defaultWeightKg} onChange={(e) => set({ defaultWeightKg: e.target.value })} placeholder="15000" /></TableCell>
                        <TableCell><Input type="number" min="0" step="0.001" value={form.defaultVolumeM3} onChange={(e) => set({ defaultVolumeM3: e.target.value })} placeholder="80.000" /></TableCell>
                      </TableRow>
                      <TableRow>
                        <TableCell className="text-xs font-medium">Free sale</TableCell>
                        <TableCell><Input type="number" min="0" value={form.freeSaleWeightKg} onChange={(e) => set({ freeSaleWeightKg: e.target.value })} placeholder="100" /></TableCell>
                        <TableCell><Input type="number" min="0" step="0.001" value={form.freeSaleVolumeM3} onChange={(e) => set({ freeSaleVolumeM3: e.target.value })} placeholder="1.000" /></TableCell>
                      </TableRow>
                      <TableRow>
                        <TableCell className="text-xs font-medium">FFR (blocked space)</TableCell>
                        <TableCell><Input type="number" min="0" value={form.ffrWeightKg} onChange={(e) => set({ ffrWeightKg: e.target.value })} placeholder="15000" /></TableCell>
                        <TableCell><Input type="number" min="0" step="0.001" value={form.ffrVolumeM3} onChange={(e) => set({ ffrVolumeM3: e.target.value })} placeholder="80.000" /></TableCell>
                      </TableRow>
                      <TableRow>
                        <TableCell className="text-xs font-medium">Full capacity</TableCell>
                        <TableCell><Input type="number" min="0" value={form.maxPayloadKg} onChange={(e) => set({ maxPayloadKg: e.target.value })} placeholder="67440" /></TableCell>
                        <TableCell><Input type="number" min="0" step="0.001" value={form.maxVolumeM3} onChange={(e) => set({ maxVolumeM3: e.target.value })} placeholder="405.000" /></TableCell>
                      </TableRow>
                    </TableBody>
                  </Table>
                </div>
              </div>

              {/* ---- overbooking + ULD types ---- */}
              <div className="space-y-3">
                <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Overbooking & permitted ULD types</p>
                <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
                  <HelpField label="Overbook weight %" rule="percent" inputMode="decimal" value={form.overbookWeightPct} onChange={(v) => set({ overbookWeightPct: v })} placeholder="5" />
                  <HelpField label="Overbook volume %" rule="percent" inputMode="decimal" value={form.overbookVolumePct} onChange={(v) => set({ overbookVolumePct: v })} placeholder="5" />
                </div>
                <div className="flex flex-wrap gap-x-5 gap-y-2">
                  {ULD_TYPES.map((t) => (
                    <label key={t} className="flex cursor-pointer items-center gap-1.5 text-xs font-mono">
                      <Checkbox checked={form.uldTypes.includes(t)} onCheckedChange={() => toggleUldType(t)} /> {t}
                    </label>
                  ))}
                </div>
                <RuleHint>Tick every ULD type this aircraft may carry · drives the ULD Assignment compatibility list.</RuleHint>
              </div>

              {/* ---- deck / position layout ---- */}
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Deck / Position</p>
                  <Button variant="outline" size="sm" onClick={() => set({ positions: [...form.positions, { ...EMPTY_POS }] })}><Plus className="h-3.5 w-3.5 mr-1" /> Add position</Button>
                </div>
                <RuleHint>One row per ULD position (lower deck 11P/12L…, main deck M1…). Per-position caps are optional — leave empty and the aircraft full capacity governs.</RuleHint>
                {form.positions.length === 0 ? (
                  <p className="rounded-md border border-dashed p-3 text-xs text-muted-foreground">No deck positions defined · add rows to map the layout for ULD assignment.</p>
                ) : (
                  <div className="overflow-hidden rounded-md border">
                    <Table>
                      <TableHeader>
                        <TableRow><TableHead className="w-28">Deck</TableHead><TableHead>Position</TableHead><TableHead className="w-32">ULD type</TableHead><TableHead>Max kg</TableHead><TableHead>Max m³</TableHead><TableHead className="w-10" /></TableRow>
                      </TableHeader>
                      <TableBody>
                        {form.positions.map((p, i) => (
                          <TableRow key={i}>
                            <TableCell>
                              <Select value={p.deck} onValueChange={(v) => { const next = [...form.positions]; next[i] = { ...p, deck: v }; set({ positions: next }) }}>
                                <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
                                <SelectContent>{['LOWER', 'MAIN'].map((d) => <SelectItem key={d} value={d}>{d.charAt(0) + d.slice(1).toLowerCase()}</SelectItem>)}</SelectContent>
                              </Select>
                            </TableCell>
                            <TableCell>
                              <Input className="h-8 font-mono uppercase" maxLength={10} value={p.name} onChange={(e) => { const next = [...form.positions]; next[i] = { ...p, name: e.target.value.toUpperCase() }; set({ positions: next }) }} placeholder="11P" />
                            </TableCell>
                            <TableCell>
                              <Select value={p.uldType} onValueChange={(v) => { const next = [...form.positions]; next[i] = { ...p, uldType: v }; set({ positions: next }) }}>
                                <SelectTrigger className="h-8 text-xs"><SelectValue placeholder="any" /></SelectTrigger>
                                <SelectContent><SelectItem value="any">any</SelectItem>{ULD_TYPES.map((t) => <SelectItem key={t} value={t}>{t}</SelectItem>)}</SelectContent>
                              </Select>
                            </TableCell>
                            <TableCell><Input className="h-8" type="number" min="0" value={p.maxWeightKg} onChange={(e) => { const next = [...form.positions]; next[i] = { ...p, maxWeightKg: e.target.value }; set({ positions: next }) }} /></TableCell>
                            <TableCell><Input className="h-8" type="number" min="0" step="0.1" value={p.maxVolumeM3} onChange={(e) => { const next = [...form.positions]; next[i] = { ...p, maxVolumeM3: e.target.value }; set({ positions: next }) }} /></TableCell>
                            <TableCell>
                              <Button variant="ghost" size="icon" className="h-8 w-8 text-destructive" onClick={() => set({ positions: form.positions.filter((_, j) => j !== i) })}><Trash2 className="h-3.5 w-3.5" /></Button>
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                )}
              </div>

              <DialogFooter>
                <Button variant="outline" onClick={() => setDialogOpen(false)}>Cancel</Button>
                <Button onClick={submit} disabled={busy || form.code.trim().length < 2 || form.name.trim().length < 2}>
                  {editId ? 'Save changes' : 'Create profile'}
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </div>
      </div>

      <Card>
        <CardContent className="p-0">
          <div className="max-h-[68vh] overflow-auto scroll-thin">
            <Table>
              <TableHeader className="sticky top-0 bg-card z-10">
                <TableRow>
                  <TableHead>Type</TableHead>
                  <TableHead>Aircraft</TableHead>
                  <TableHead>Category</TableHead>
                  <TableHead>Route</TableHead>
                  <TableHead>Effective</TableHead>
                  <TableHead className="text-right">Default</TableHead>
                  <TableHead className="text-right">Free sale</TableHead>
                  <TableHead className="text-right">FFR</TableHead>
                  <TableHead className="text-right">Full capacity</TableHead>
                  <TableHead>Deck</TableHead>
                  <TableHead className="text-right">Flights</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {profiles.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={12} className="py-10 text-center text-sm text-muted-foreground">
                      <Plane className="mx-auto mb-2 h-8 w-8 opacity-30" />
                      No aircraft profiles yet · create the first default config above.
                    </TableCell>
                  </TableRow>
                ) : (
                  profiles.map((p) => {
                    const route = p.origin && p.destination ? `${p.origin}-${p.destination}` : null
                    const uldList = (() => { try { const a = JSON.parse(p.allowedUldTypes) as string[]; return Array.isArray(a) ? a.join(', ') : '-' } catch { return '-' } })()
                    return (
                      <TableRow key={p.id}>
                        <TableCell>
                          <div className="font-mono text-xs font-bold">{p.code}</div>
                          {p.iataCode && <div className="text-[10px] text-muted-foreground">IATA {p.iataCode}</div>}
                        </TableCell>
                        <TableCell className="text-xs">{p.name}{p.registration && <div className="font-mono text-[10px] text-muted-foreground">{p.registration}</div>}</TableCell>
                        <TableCell><TagBadge label={p.category} /></TableCell>
                        <TableCell className="font-mono text-xs">{route ?? <span className="text-muted-foreground">type-wide</span>}</TableCell>
                        <TableCell className="text-xs">{fmtStamp(p.effectiveFrom)}</TableCell>
                        <TableCell className="text-right text-xs">{fmtW(p.defaultWeightKg)} kg<div className="text-[10px] text-muted-foreground">{fmtV(p.defaultVolumeM3)} m³</div></TableCell>
                        <TableCell className="text-right text-xs">{fmtW(p.freeSaleWeightKg)}<div className="text-[10px] text-muted-foreground">{fmtV(p.freeSaleVolumeM3)} m³</div></TableCell>
                        <TableCell className="text-right text-xs">{fmtW(p.ffrWeightKg)}<div className="text-[10px] text-muted-foreground">{fmtV(p.ffrVolumeM3)} m³</div></TableCell>
                        <TableCell className="text-right text-xs font-semibold">{fmtW(p.maxPayloadKg)} kg<div className="text-[10px] font-normal text-muted-foreground">{fmtV(p.maxVolumeM3)} m³</div></TableCell>
                        <TableCell className="text-xs">
                          {p.positions.length === 0 ? <span className="text-muted-foreground">-</span> : (
                            <span title={p.positions.map((x) => `${x.deck.charAt(0)}D ${x.name}${x.uldType ? ` (${x.uldType})` : ''}`).join(', ')}>
                              {p.positions.length} pos.
                            </span>
                          )}
                          <div className="text-[10px] text-muted-foreground">{uldList || 'no ULD filter'}</div>
                        </TableCell>
                        <TableCell className="text-right text-xs">{p.flightsUsingCode || '-'}</TableCell>
                        <TableCell className="text-right">
                          <div className="flex justify-end gap-1">
                            <Button variant="outline" size="icon" className="h-7 w-7" onClick={() => openEdit(p)} title="Edit profile"><Pencil className="h-3.5 w-3.5" /></Button>
                            <Button variant="outline" size="icon" className="h-7 w-7 text-destructive" onClick={() => setDeleteTarget(p)} title="Delete profile"><Trash2 className="h-3.5 w-3.5" /></Button>
                          </div>
                        </TableCell>
                      </TableRow>
                    )
                  })
                )}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>

      <p className="text-[11px] text-muted-foreground">
        View permission: every ops role · Edit permission: airline staff & admin{!canEdit && ' · you are in read-only view for this module'}.
      </p>

      {/* destructive delete gets an explicit confirm · profiles drive flight build-up */}
      <AlertDialog open={deleteTarget !== null} onOpenChange={(o) => !o && setDeleteTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete profile {deleteTarget?.code}?</AlertDialogTitle>
            <AlertDialogDescription>
              The default load configuration for {deleteTarget?.code}{deleteTarget?.origin && deleteTarget?.destination ? ` on ${deleteTarget.origin}-${deleteTarget.destination}` : ''} will be removed. Flights already created keep their copied capacity · this only affects future build-ups.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep profile</AlertDialogCancel>
            <AlertDialogAction className="bg-destructive text-destructive-foreground hover:bg-destructive/90" onClick={() => deleteTarget && remove(deleteTarget)}>Delete</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
