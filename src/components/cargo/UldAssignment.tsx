'use client'

/**
 * ULD ASSIGNMENT SCREEN — rebuild of the classic cargo-terminal ULD
 * assignment page for SkyCargo OSS.
 *
 * Screen anatomy (mirrors the legacy layout, modern shadcn shell):
 *  1. Query bar      — the four canned legacy queries (Assigned / Lying /
 *                      Free / Free Foreign ULDs) + load-by-number + register.
 *  2. ULD form       — every field of the legacy terminal form: ULD Number,
 *                      Carrier, Type, Airport, Destination/Via/Defer Dest,
 *                      Flight, Assigned, Build-Up Complete, Storage Location,
 *                      Load Indicator, Stack ULD, Contour/Load Desc, Contour
 *                      Code, Manifest Remarks, Manifest/Scale/Tare/Eqp
 *                      weights, Hist.
 *  3. Action bar     — Assign to <flight>, Release, Offload ULD, ULD
 *                      Transfer, Save, Manifest by ULD.
 *  4. Shipments      — the AWB table of the selected ULD (AWB Number,
 *                      Pieces, Weight, Volume, SHC, Ramp Delivery) with
 *                      attach/detach and ramp handover toggles.
 *
 * Data source: /api/ulds (query modes), /api/ulds/[id] (actions),
 * /api/ulds/[id]/shipments (build-up rows). Mutations gated by the
 * 'uld.manage' permission (GHA/airline staff/admin) — AGENT is read-only.
 */

import { useCallback, useEffect, useState } from 'react'
import { Card, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Checkbox } from '@/components/ui/checkbox'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { useToast } from '@/hooks/use-toast'
import { RefreshCw, Search, Save, PlaneTakeoff, ArrowRightLeft, Printer, Plus, X } from 'lucide-react'
import { TagBadge } from './shared'
import { api, type DemoUser } from './client-api'
import { FIELD_RULES } from './field-help'
import { can, CARRIER } from '@/lib/cargo/constants'

interface ShipmentRow {
  id: string
  pieces: number
  weightKg: number
  volumeM3: number
  shc: string
  rampDelivery: boolean
  buildUpStatus: string
  awbId: string | null
  awb: { number: string; origin: string; destination: string; specialHandlingCodes: string } | null
  flight: { flightNo: string; origin: string; destination: string; std: string; status: string } | null
}

interface UldRow {
  id: string
  code: string
  type: string
  owner: string
  tareWeightKg: number
  maxGrossWeightKg: number
  maxVolumeM3: number
  location: string | null
  status: string
  storageLocation: string | null
  destination: string | null
  via: string | null
  deferDest: string | null
  loadIndicator: string | null
  stackUld: boolean
  contourCode: string | null
  contourDesc: string | null
  manifestRemarks: string | null
  scaleWeightKg: number
  eqpWeightKg: number
  hist: boolean
  // ICHM 9.4.1 + App F ODLN serviceability
  serviceabilityStatus?: string
  lastCheckStage?: string | null
  lastCheckAt?: string | null
  lastCheckBy?: string | null
  damageRemarks?: string | null
  assignments: ShipmentRow[]
}

interface FlightRow {
  id: string
  flightNo: string
  origin: string
  destination: string
  std: string
  status: string
}

/** Legacy query vocabulary, verbatim from the terminal screen. */
const QUERIES = [
  { id: 'assigned', label: 'Query for Assigned ULDs' },
  { id: 'lying', label: 'Query for Lying ULDs' },
  { id: 'free', label: 'Query for Free ULDs' },
  { id: 'free-foreign', label: 'Query Free Foreign ULDs' },
  { id: 'all', label: 'All ULDs' },
] as const

type QueryMode = (typeof QUERIES)[number]['id']

const ULD_TYPES = ['AKE', 'AKH', 'PMC', 'PAG', 'PLA', 'AMA', 'RKN']

/** "SQX300 23NOV" style stamp the legacy screen used for flights. */
function ddmmm(iso: string): string {
  const d = new Date(iso)
  return `${String(d.getDate()).padStart(2, '0')}${d.toLocaleString('en-GB', { month: 'short' }).toUpperCase()}`
}

function Field({ label, children, className = '' }: { label: string; children: React.ReactNode; className?: string }) {
  return (
    <div className={`space-y-1.5 ${className}`}>
      <Label className="text-[11px] text-muted-foreground">{label}</Label>
      {children}
    </div>
  )
}

export function UldAssignment({ user, refreshToken }: { user: DemoUser; refreshToken: number }) {
  const { toast } = useToast()
  const canManage = can(user.role, 'uld.manage')

  const [mode, setMode] = useState<QueryMode>('all')
  const [ulds, setUlds] = useState<UldRow[]>([])
  const [sel, setSel] = useState<UldRow | null>(null)
  const [flights, setFlights] = useState<FlightRow[]>([])
  const [quickCode, setQuickCode] = useState('')
  const [flightPick, setFlightPick] = useState('')
  const [attach, setAttach] = useState('')
  const [busy, setBusy] = useState(false)
  const [newOpen, setNewOpen] = useState(false)
  const [nf, setNf] = useState({ code: '', type: 'AKE', owner: CARRIER.code, tareWeightKg: '65', location: (user.station || CARRIER.hq).toUpperCase(), storageLocation: '' })
  const [transferOpen, setTransferOpen] = useState(false)
  const [transferStation, setTransferStation] = useState('')
  const [odlnStage, setOdlnStage] = useState('PRIOR_BUILDUP')
  const [manifestOpen, setManifestOpen] = useState(false)

  // ------------------------------------------------------------ loaders
  const loadUlds = useCallback(async (m: QueryMode) => {
    try {
      const r = await api<{ ulds: UldRow[] }>(`/api/ulds?query=${m}`)
      setUlds(r.ulds)
    } catch (e) {
      toast({ title: 'Load failed', description: (e as Error).message, variant: 'destructive' })
    }
  }, [toast])

  const loadFlights = useCallback(async () => {
    try {
      const r = await api<{ flights: FlightRow[] }>('/api/flights')
      setFlights(r.flights)
    } catch {
      /* flight dropdown is auxiliary · silence keeps the form usable */
    }
  }, [])

  useEffect(() => {
    loadUlds(mode)
  }, [loadUlds, mode, refreshToken])

  useEffect(() => {
    loadFlights()
  }, [loadFlights, refreshToken])

  const openUld = useCallback(async (id: string) => {
    try {
      const r = await api<{ uld: UldRow }>(`/api/ulds/${id}`)
      setSel(r.uld)
      setFlightPick('')
    } catch (e) {
      toast({ title: 'Load failed', description: (e as Error).message, variant: 'destructive' })
    }
  }, [toast])

  // ------------------------------------------------------------ derived
  const shipments = sel?.assignments ?? []
  const manifestWeight = shipments.reduce((s, a) => s + a.weightKg, 0)
  const totalPieces = shipments.reduce((s, a) => s + a.pieces, 0)
  const activeFlight = shipments.find((a) => a.flight)?.flight ?? null
  const isAssigned = !!activeFlight
  const buildComplete = shipments.length > 0 && shipments.every((a) => a.buildUpStatus !== 'PLANNED')
  // assignment dropdown = open flights departing from the ULD's station
  const openFlights = flights.filter(
    (f) => ['SCHEDULED', 'BOARDING'].includes(f.status) && (!sel?.location || f.origin === sel.location),
  )

  // ------------------------------------------------------------ mutations
  const act = async (action: string, extra: Record<string, unknown>, msg?: string) => {
    if (!sel) return
    setBusy(true)
    try {
      const r = await api<{ uld: UldRow }>(`/api/ulds/${sel.id}`, { method: 'PATCH', body: { action, ...extra }, user })
      setSel(r.uld)
      if (msg) toast({ title: msg })
      loadUlds(mode)
    } catch (e) {
      toast({ title: 'Failed', description: (e as Error).message, variant: 'destructive' })
    } finally {
      setBusy(false)
    }
  }

  const up = (patch: Partial<UldRow>) => setSel((s) => (s ? { ...s, ...patch } : s))

  const save = async () => {
    if (!sel) return
    await act(
      'SAVE',
      {
        type: sel.type,
        owner: sel.owner,
        tareWeightKg: sel.tareWeightKg,
        location: sel.location ?? '',
        storageLocation: sel.storageLocation ?? '',
        destination: sel.destination ?? '',
        via: sel.via ?? '',
        deferDest: sel.deferDest ?? '',
        loadIndicator: sel.loadIndicator ?? '',
        stackUld: sel.stackUld,
        contourCode: sel.contourCode ?? '',
        contourDesc: sel.contourDesc ?? '',
        manifestRemarks: sel.manifestRemarks ?? '',
        scaleWeightKg: sel.scaleWeightKg,
        eqpWeightKg: sel.eqpWeightKg,
        hist: sel.hist,
      },
      `ULD ${sel.code} saved`,
    )
  }

  const assign = async () => {
    if (!sel || !flightPick) return
    const f = flights.find((x) => x.id === flightPick)
    await act('ASSIGN', { flightId: flightPick }, `ULD ${sel.code} assigned to ${f ? `${f.flightNo} ${ddmmm(f.std)}` : 'flight'}`)
    setFlightPick('')
  }

  const quickLoad = async () => {
    const code = quickCode.trim().toUpperCase()
    if (!code) return
    let found = ulds.find((u) => u.code === code)
    if (!found) {
      try {
        const r = await api<{ ulds: UldRow[] }>('/api/ulds')
        setUlds(r.ulds)
        found = r.ulds.find((u) => u.code === code)
      } catch {
        /* handled below as not-found */
      }
    }
    if (found) {
      setQuickCode('')
      openUld(found.id)
    } else {
      toast({ title: `No ULD ${code}`, description: 'Check the tag (format AKE12345SQ) or register it first.', variant: 'destructive' })
    }
  }

  const registerUld = async () => {
    setBusy(true)
    try {
      const r = await api<{ uld: UldRow }>('/api/ulds', {
        method: 'POST',
        body: {
          code: nf.code.toUpperCase(),
          type: nf.type,
          owner: nf.owner.toUpperCase(),
          tareWeightKg: Number(nf.tareWeightKg) || 0,
          location: nf.location.toUpperCase(),
          storageLocation: nf.storageLocation || undefined,
        },
        user,
      })
      toast({ title: `ULD ${r.uld.code} registered` })
      setNewOpen(false)
      openUld(r.uld.id)
      loadUlds(mode)
    } catch (e) {
      toast({ title: 'Failed', description: (e as Error).message, variant: 'destructive' })
    } finally {
      setBusy(false)
    }
  }

  const transfer = async () => {
    if (!sel || !transferStation.trim()) return
    await act('TRANSFER', { station: transferStation.trim().toUpperCase() }, `ULD ${sel.code} transferred to ${transferStation.trim().toUpperCase()}`)
    setTransferOpen(false)
    setTransferStation('')
  }

  const attachShipment = async () => {
    if (!sel || !attach.trim()) return
    setBusy(true)
    try {
      await api(`/api/ulds/${sel.id}/shipments`, { method: 'POST', body: { awbNumber: attach.trim() }, user })
      toast({ title: `AWB ${attach.trim()} attached to ${sel.code}` })
      setAttach('')
      const r = await api<{ uld: UldRow }>(`/api/ulds/${sel.id}`)
      setSel(r.uld)
      loadUlds(mode)
    } catch (e) {
      toast({ title: 'Attach failed', description: (e as Error).message, variant: 'destructive' })
    } finally {
      setBusy(false)
    }
  }

  const rampToggle = async (shipmentId: string, v: boolean) => {
    if (!sel) return
    try {
      await api(`/api/ulds/${sel.id}/shipments/${shipmentId}`, { method: 'PATCH', body: { rampDelivery: v }, user })
      setSel((s) => (s ? { ...s, assignments: s.assignments.map((a) => (a.id === shipmentId ? { ...a, rampDelivery: v } : a)) } : s))
    } catch (e) {
      toast({ title: 'Failed', description: (e as Error).message, variant: 'destructive' })
    }
  }

  const detach = async (shipmentId: string) => {
    if (!sel) return
    setBusy(true)
    try {
      await api(`/api/ulds/${sel.id}/shipments/${shipmentId}`, { method: 'DELETE', user })
      toast({ title: 'Shipment detached' })
      const r = await api<{ uld: UldRow }>(`/api/ulds/${sel.id}`)
      setSel(r.uld)
      loadUlds(mode)
    } catch (e) {
      toast({ title: 'Failed', description: (e as Error).message, variant: 'destructive' })
    } finally {
      setBusy(false)
    }
  }

  // ------------------------------------------------------------ render
  return (
    <div className="space-y-4">
      {/* 1 · QUERY BAR — the legacy canned queries, verbatim labels */}
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-semibold text-muted-foreground mr-1">ULD queries:</span>
        {QUERIES.map((q) => (
          <Button
            key={q.id}
            size="sm"
            variant={mode === q.id ? 'default' : 'outline'}
            className="h-7 text-xs font-bold"
            onClick={() => setMode(q.id)}
          >
            {q.label}
          </Button>
        ))}
        <div className="flex-1" />
        <div className="flex items-center gap-1">
          <Input
            placeholder="ULD number…"
            className="h-8 w-44 font-mono uppercase text-xs"
            value={quickCode}
            onChange={(e) => setQuickCode(e.target.value.toUpperCase())}
            onKeyDown={(e) => e.key === 'Enter' && quickLoad()}
          />
          <Button variant="outline" size="sm" className="h-8 text-xs" onClick={quickLoad}>
            <Search className="h-3.5 w-3.5" /> Load
          </Button>
          <Button variant="outline" size="icon" className="h-8 w-8" onClick={() => loadUlds(mode)} title="Refresh">
            <RefreshCw className="h-3.5 w-3.5" />
          </Button>
          {canManage && (
            <Button size="sm" className="h-8 text-xs" onClick={() => setNewOpen(true)}>
              <Plus className="h-3.5 w-3.5" /> Register ULD
            </Button>
          )}
        </div>
      </div>

      {/* 2 · ULD FORM — legacy terminal field layout */}
      <Card>
        <CardContent className="p-4 space-y-3">
          {!sel ? (
            <div className="text-xs text-muted-foreground py-8 text-center">
              Load a ULD by number or pick one from the query results below — then build it, weigh it and plan it onto a flight.
            </div>
          ) : (
            <>
              <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-6 gap-3">
                <Field label="ULD Number">
                  <Input value={sel.code} readOnly className="font-mono text-sm font-bold" title="Business key · not editable (printed on tag & manifest)" />
                </Field>
                <Field label="Carrier">
                  <Input value={sel.owner} disabled={!canManage} onChange={(e) => up({ owner: e.target.value.toUpperCase() })} className="font-mono uppercase" maxLength={5} />
                </Field>
                <Field label="ULD Type">
                  <Select value={sel.type} disabled={!canManage} onValueChange={(v) => up({ type: v })}>
                    <SelectTrigger className="font-mono text-xs"><SelectValue /></SelectTrigger>
                    <SelectContent>{ULD_TYPES.map((t) => <SelectItem key={t} value={t}>{t}</SelectItem>)}</SelectContent>
                  </Select>
                </Field>
                <Field label="Airport">
                  <Input value={sel.location ?? ''} disabled={!canManage} onChange={(e) => up({ location: e.target.value.toUpperCase() })} className="font-mono uppercase" maxLength={3} placeholder="KHI" />
                </Field>
                <Field label="Destination">
                  <Input value={sel.destination ?? ''} disabled={!canManage} onChange={(e) => up({ destination: e.target.value.toUpperCase() })} className="font-mono uppercase" maxLength={3} placeholder="JED" />
                </Field>
                <Field label="Via">
                  <Input value={sel.via ?? ''} disabled={!canManage} onChange={(e) => up({ via: e.target.value.toUpperCase() })} className="font-mono uppercase" maxLength={3} placeholder="—" />
                </Field>
                <Field label="Defer Dest">
                  <Input value={sel.deferDest ?? ''} disabled={!canManage} onChange={(e) => up({ deferDest: e.target.value.toUpperCase() })} className="font-mono uppercase" maxLength={3} placeholder="—" />
                </Field>
                <Field label="Flight">
                  {activeFlight ? (
                    <div className="h-8 flex items-center text-xs font-mono font-semibold text-blue-600">
                      {activeFlight.flightNo} {ddmmm(activeFlight.std)}
                      <span className="text-muted-foreground font-sans font-normal ml-1">· {activeFlight.origin}→{activeFlight.destination}</span>
                    </div>
                  ) : (
                    <Select value={flightPick} disabled={!canManage} onValueChange={setFlightPick}>
                      <SelectTrigger className="text-xs"><SelectValue placeholder="Select flight…" /></SelectTrigger>
                      <SelectContent>
                        {openFlights.length === 0 && <div className="px-3 py-2 text-xs text-muted-foreground">No open flights from {sel.location ?? 'station'}</div>}
                        {openFlights.map((f) => (
                          <SelectItem key={f.id} value={f.id} className="text-xs font-mono">
                            {f.flightNo} {ddmmm(f.std)} · {f.origin}→{f.destination}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )}
                </Field>
                <Field label="Assigned">
                  <div className="h-8 flex items-center"><Checkbox checked={isAssigned} disabled /></div>
                </Field>
                <Field label="Build-Up Complete">
                  <div className="h-8 flex items-center">
                    <Checkbox
                      checked={buildComplete}
                      disabled={!canManage || shipments.length === 0 || busy}
                      onCheckedChange={(v) => act(v === true ? 'BUILD' : 'UNBUILD', {}, v === true ? `ULD ${sel.code} build-up complete` : `ULD ${sel.code} back to build-up`)}
                    />
                  </div>
                </Field>
                <Field label="Serviceability (ODLN)">
                  <div className="h-8 flex items-center gap-1.5">
                    <span
                      className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${
                        (sel.serviceabilityStatus ?? 'SERVICEABLE') === 'SERVICEABLE'
                          ? 'bg-green-100 text-green-700'
                          : 'bg-red-100 text-red-700'
                      }`}
                      title={sel.damageRemarks ? `Damage: ${sel.damageRemarks}` : 'ICHM 9.4.1 / Appendix F'}
                    >
                      {sel.serviceabilityStatus ?? 'SERVICEABLE'}
                    </span>
                    {sel.lastCheckStage && (
                      <span className="text-[10px] text-muted-foreground" title={`${sel.lastCheckBy ?? ''} @ ${sel.lastCheckAt ?? ''}`}>
                        {sel.lastCheckStage.replace(/_/g, ' ')}
                      </span>
                    )}
                  </div>
                </Field>
                <Field label="ODLN Check Stage">
                  <Select value={odlnStage} disabled={!canManage || busy} onValueChange={setOdlnStage}>
                    <SelectTrigger className="text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {[
                        ['PRIOR_BUILDUP', 'Prior to build-up (complete check)'],
                        ['PRIOR_DISPATCH', 'Prior to dispatch to aircraft'],
                        ['PRIOR_LOADING', 'Prior to loading aboard aircraft'],
                        ['ON_UNLOAD', 'When unloading from aircraft'],
                        ['AFTER_BREAKDOWN', 'After ULD break-down'],
                        ['TRANSFER', 'Transfer to/from storage'],
                        ['INVENTORY', 'During inventory check'],
                        ['INTERLINE', 'Interline / handover'],
                      ].map(([v, l]) => (
                        <SelectItem key={v} value={v} className="text-xs">{l}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </Field>
                <Field label="ODLN Result">
                  <div className="h-8 flex items-center gap-1.5">
                    <Button
                      size="sm" variant="outline"
                      disabled={!canManage || busy}
                      onClick={() => {
                        const d = window.prompt('Damage remarks (required when unserviceable)')
                        if (d === null) return
                        if (!d.trim()) {
                          toast({ title: 'Damage remarks required', variant: 'destructive' })
                          return
                        }
                        act('SERVICEABILITY', { checkStage: odlnStage, checkResult: 'UNSERVICEABLE', damageRemarks: d.trim() }, `ULD ${sel.code} marked UNSERVICEABLE`)
                      }}
                    >
                      Unserviceable
                    </Button>
                    <Button
                      size="sm"
                      disabled={!canManage || busy}
                      onClick={() => act('SERVICEABILITY', { checkStage: odlnStage, checkResult: 'SERVICEABLE' }, `ULD ${sel.code} serviceable · ${odlnStage.replace(/_/g, ' ').toLowerCase()}`)}
                    >
                      Serviceable
                    </Button>
                  </div>
                </Field>
                <Field label="ULD Close-Out (9.4.6)">
                  <div className="h-8 flex items-center">
                    <Button
                      size="sm" variant="outline"
                      disabled={!canManage || busy || !isAssigned || !buildComplete}
                      onClick={() => act('CLOSEOUT', { specialLoadsChecked: true }, `ULD ${sel.code} closed out · ready for ramp`)}
                      title="Final totals + special-loads recheck confirmation before the ULD goes to the ramp (ICHM 9.4.6)"
                    >
                      Close Out
                    </Button>
                  </div>
                </Field>
                <Field label="Storage Location">
                  <Input value={sel.storageLocation ?? ''} disabled={!canManage} onChange={(e) => up({ storageLocation: e.target.value.toUpperCase() })} className="font-mono uppercase" placeholder="RACK-A12" />
                </Field>
                <Field label="Load Indicator">
                  <Input value={sel.loadIndicator ?? ''} disabled={!canManage} onChange={(e) => up({ loadIndicator: e.target.value.toUpperCase() })} className="font-mono uppercase" placeholder="HEAVY" />
                </Field>
                <Field label="Stack ULD">
                  <div className="h-8 flex items-center"><Checkbox checked={sel.stackUld} disabled={!canManage} onCheckedChange={(v) => up({ stackUld: v === true })} /></div>
                </Field>
                <Field label="Contour/Load Desc" className="lg:col-span-2">
                  <Input value={sel.contourDesc ?? ''} disabled={!canManage} onChange={(e) => up({ contourDesc: e.target.value })} placeholder="Lower deck contour, half pallet…" />
                </Field>
                <Field label="Contour Code">
                  <Input value={sel.contourCode ?? ''} disabled={!canManage} onChange={(e) => up({ contourCode: e.target.value.toUpperCase() })} className="font-mono uppercase" placeholder="D2" maxLength={4} />
                </Field>
                <Field label="Manifest Remarks" className="lg:col-span-2">
                  <Input value={sel.manifestRemarks ?? ''} disabled={!canManage} onChange={(e) => up({ manifestRemarks: e.target.value })} placeholder="Printed on the ULD manifest" />
                </Field>
              </div>

              <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-6 gap-3">
                <Field label="Manifest Weight (auto)">
                  <Input readOnly value={`${manifestWeight.toFixed(1)} kg`} className="font-mono text-muted-foreground" title="Sum of attached shipments · computed" />
                </Field>
                <Field label="Scale Weight (kg)">
                  <Input
                    inputMode="decimal"
                    value={sel.scaleWeightKg || ''}
                    disabled={!canManage}
                    onChange={(e) => up({ scaleWeightKg: Number(e.target.value) || 0 })}
                    className="font-mono" placeholder="0"
                  />
                </Field>
                <Field label="Tare Weight (kg)">
                  <Input
                    inputMode="decimal"
                    value={sel.tareWeightKg || ''}
                    disabled={!canManage}
                    onChange={(e) => up({ tareWeightKg: Number(e.target.value) || 0 })}
                    className="font-mono" placeholder="65"
                  />
                </Field>
                <Field label="Eqp Weight (kg)">
                  <Input
                    inputMode="decimal"
                    value={sel.eqpWeightKg || ''}
                    disabled={!canManage}
                    onChange={(e) => up({ eqpWeightKg: Number(e.target.value) || 0 })}
                    className="font-mono" placeholder="0"
                  />
                </Field>
                <Field label="Hist">
                  <div className="h-8 flex items-center gap-2">
                    <Checkbox checked={sel.hist} disabled={!canManage} onCheckedChange={(v) => up({ hist: v === true })} />
                    <span className="text-[11px] text-muted-foreground">history report</span>
                  </div>
                </Field>
                <Field label="Gross (manifest + tare + eqp)">
                  <Input readOnly value={`${(manifestWeight + sel.tareWeightKg + sel.eqpWeightKg).toFixed(1)} kg`} className="font-mono text-muted-foreground" />
                </Field>
              </div>

              {/* 3 · ACTION BAR */}
              <div className="flex flex-wrap items-center gap-2 border-t pt-3">
                <span className="text-xs text-muted-foreground">{totalPieces} pcs · {shipments.length} AWB(s)</span>
                <div className="flex-1" />
                {canManage && (
                  <>
                    <Button size="sm" className="h-8 text-xs" onClick={save} disabled={busy}><Save className="h-3.5 w-3.5" /> Save</Button>
                    <div className="flex items-center gap-1 border rounded-md px-2 py-1">
                      <span className="text-xs font-bold">Assign to:</span>
                      {activeFlight ? (
                        <span className="text-xs font-mono font-bold text-blue-600">{activeFlight.flightNo} {ddmmm(activeFlight.std)}</span>
                      ) : (
                        <>
                          <Select value={flightPick} onValueChange={setFlightPick}>
                            <SelectTrigger className="h-7 w-44 text-xs"><SelectValue placeholder="Flight…" /></SelectTrigger>
                            <SelectContent>
                              {openFlights.map((f) => (
                                <SelectItem key={f.id} value={f.id} className="text-xs font-mono">{f.flightNo} {ddmmm(f.std)} · {f.origin}→{f.destination}</SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                          <Button size="sm" className="h-7 text-xs" onClick={assign} disabled={!flightPick || busy}><PlaneTakeoff className="h-3.5 w-3.5" /> Assign</Button>
                        </>
                      )}
                    </div>
                    <Button size="sm" variant="outline" className="h-8 text-xs" onClick={() => act('RELEASE', {}, `ULD ${sel.code} released from flight`)} disabled={!isAssigned || busy}>Release</Button>
                    <Button size="sm" variant="outline" className="h-8 text-xs" onClick={() => act('OFFLOAD', {}, `ULD ${sel.code} offloaded · FSU/OFLD out`)} disabled={!isAssigned || busy}>Offload ULD</Button>
                    <Button size="sm" variant="outline" className="h-8 text-xs" onClick={() => { setTransferStation(''); setTransferOpen(true) }} disabled={busy}><ArrowRightLeft className="h-3.5 w-3.5" /> ULD Transfer</Button>
                  </>
                )}
                <Button size="sm" variant="outline" className="h-8 text-xs" onClick={() => setManifestOpen(true)}><Printer className="h-3.5 w-3.5" /> Manifest by ULD</Button>
              </div>
            </>
          )}
        </CardContent>
      </Card>

      {/* QUERY RESULTS — click a row to load the ULD into the form */}
      <Card>
        <CardContent className="p-0">
          <div className="px-3 py-2 border-b flex items-center justify-between">
            <span className="text-xs font-bold">{QUERIES.find((q) => q.id === mode)?.label} — {ulds.length} ULD(s)</span>
            <span className="text-[10px] text-muted-foreground">click a row to load it into the form</span>
          </div>
          <div className="max-h-64 overflow-auto scroll-thin">
            <Table>
              <TableHeader className="sticky top-0 bg-card z-10">
                <TableRow>
                  <TableHead>ULD</TableHead><TableHead>Type</TableHead><TableHead>Carrier</TableHead>
                  <TableHead>Airport</TableHead><TableHead>Dest</TableHead><TableHead>Storage</TableHead>
                  <TableHead>Flight</TableHead><TableHead className="text-right">Pcs</TableHead>
                  <TableHead className="text-right">Weight</TableHead><TableHead>Status</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {ulds.length === 0 && (
                  <TableRow><TableCell colSpan={10} className="text-center text-xs text-muted-foreground py-4">No ULDs for this query</TableCell></TableRow>
                )}
                {ulds.map((u) => {
                  const f = u.assignments[0]?.flight
                  const pcs = u.assignments.reduce((s, a) => s + a.pieces, 0)
                  const kg = u.assignments.reduce((s, a) => s + a.weightKg, 0)
                  return (
                    <TableRow
                      key={u.id}
                      className={`cursor-pointer ${sel?.id === u.id ? 'bg-muted/60' : ''}`}
                      onClick={() => openUld(u.id)}
                    >
                      <TableCell className="font-mono text-xs font-semibold">{u.code}</TableCell>
                      <TableCell className="font-mono text-xs">{u.type}</TableCell>
                      <TableCell className="font-mono text-xs">{u.owner}</TableCell>
                      <TableCell className="font-mono text-xs">{u.location ?? '-'}</TableCell>
                      <TableCell className="font-mono text-xs">{u.destination ?? '-'}</TableCell>
                      <TableCell className="text-xs">{u.storageLocation ?? '-'}</TableCell>
                      <TableCell className="text-xs">{f ? <span className="font-mono">{f.flightNo} {ddmmm(f.std)}</span> : <span className="text-muted-foreground">-</span>}</TableCell>
                      <TableCell className="text-right text-xs">{pcs}</TableCell>
                      <TableCell className="text-right text-xs">{kg.toFixed(1)} kg</TableCell>
                      <TableCell><TagBadge label={u.status} /></TableCell>
                    </TableRow>
                  )
                })}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>

      {/* 4 · SHIPMENTS — the AWB table of the loaded ULD */}
      <Card>
        <CardContent className="p-0">
          <div className="px-3 py-2 border-b flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-bold">
              Shipments — {sel?.code ?? 'no ULD loaded'}
              {activeFlight ? ` · ${activeFlight.flightNo} ${ddmmm(activeFlight.std)}` : ''}
            </span>
            {sel && canManage && (
              <div className="flex gap-1">
                <Input
                  placeholder="AWB 555-12345675"
                  className="h-7 w-48 font-mono text-xs"
                  value={attach}
                  onChange={(e) => setAttach(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && attachShipment()}
                />
                <Button size="sm" className="h-7 text-xs" onClick={attachShipment} disabled={!attach.trim() || busy}>Attach</Button>
              </div>
            )}
          </div>
          <div className="max-h-72 overflow-auto scroll-thin">
            <Table>
              <TableHeader className="sticky top-0 bg-card z-10">
                <TableRow>
                  <TableHead>AWB Number</TableHead>
                  <TableHead className="text-right">Pieces</TableHead>
                  <TableHead className="text-right">Weight</TableHead>
                  <TableHead className="text-right">Volume</TableHead>
                  <TableHead>SHC</TableHead>
                  <TableHead>Ramp Delivery</TableHead>
                  {canManage && <TableHead className="w-8" />}
                </TableRow>
              </TableHeader>
              <TableBody>
                {!sel && (
                  <TableRow><TableCell colSpan={7} className="text-center text-xs text-muted-foreground py-4">Load a ULD to see its shipments</TableCell></TableRow>
                )}
                {sel && shipments.length === 0 && (
                  <TableRow><TableCell colSpan={7} className="text-center text-xs text-muted-foreground py-4">No shipments attached yet · type an AWB number above to build this ULD</TableCell></TableRow>
                )}
                {shipments.map((a) => (
                  <TableRow key={a.id}>
                    <TableCell className="font-mono text-xs font-semibold">
                      {a.awb?.number ?? '—'}
                      <div className="text-[10px] text-muted-foreground font-sans font-normal">
                        {a.awb ? `${a.awb.origin}→${a.awb.destination}` : 'manual row'}
                        {a.flight ? ` · planned ${a.flight.flightNo}` : ' · not planned'}
                        {` · ${a.buildUpStatus.toLowerCase()}`}
                      </div>
                    </TableCell>
                    <TableCell className="text-right text-xs">{a.pieces}</TableCell>
                    <TableCell className="text-right text-xs">{a.weightKg.toFixed(1)} kg</TableCell>
                    <TableCell className="text-right text-xs">{a.volumeM3.toFixed(2)} m³</TableCell>
                    <TableCell className="text-xs">{a.shc || '—'}</TableCell>
                    <TableCell>
                      <div className="flex items-center gap-2">
                        <Checkbox checked={a.rampDelivery} disabled={!canManage} onCheckedChange={(v) => rampToggle(a.id, v === true)} />
                        <span className="text-[10px] text-muted-foreground">{a.rampDelivery ? 'handed to ramp' : 'at warehouse'}</span>
                      </div>
                    </TableCell>
                    {canManage && (
                      <TableCell className="text-right">
                        <Button variant="ghost" size="icon" className="h-6 w-6" onClick={() => detach(a.id)} disabled={busy} title="Detach AWB from ULD">
                          <X className="h-3.5 w-3.5" />
                        </Button>
                      </TableCell>
                    )}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>

      {/* REGISTER ULD */}
      <Dialog open={newOpen} onOpenChange={setNewOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader><DialogTitle>Register ULD (assignment screen)</DialogTitle></DialogHeader>
          <div className="grid grid-cols-2 gap-3">
            <Field label="ULD Number" className="col-span-2">
              <Input className="font-mono uppercase" maxLength={11} value={nf.code} onChange={(e) => setNf({ ...nf, code: e.target.value.toUpperCase() })} placeholder="AKE12350SQ" />
            </Field>
            <Field label="ULD Type">
              <Select value={nf.type} onValueChange={(v) => setNf({ ...nf, type: v })}>
                <SelectTrigger className="text-xs"><SelectValue /></SelectTrigger>
                <SelectContent>{ULD_TYPES.map((t) => <SelectItem key={t} value={t}>{t}</SelectItem>)}</SelectContent>
              </Select>
            </Field>
            <Field label="Carrier (owner)">
              <Input className="font-mono uppercase" maxLength={5} value={nf.owner} onChange={(e) => setNf({ ...nf, owner: e.target.value.toUpperCase() })} />
            </Field>
            <Field label="Tare (kg)">
              <Input inputMode="decimal" value={nf.tareWeightKg} onChange={(e) => setNf({ ...nf, tareWeightKg: e.target.value })} placeholder="65" />
            </Field>
            <Field label="Airport">
              <Input className="font-mono uppercase" maxLength={3} value={nf.location} onChange={(e) => setNf({ ...nf, location: e.target.value.toUpperCase() })} />
            </Field>
            <Field label="Storage Location" className="col-span-2">
              <Input className="font-mono uppercase" value={nf.storageLocation} onChange={(e) => setNf({ ...nf, storageLocation: e.target.value.toUpperCase() })} placeholder="RACK-A12" />
            </Field>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setNewOpen(false)}>Cancel</Button>
            <Button onClick={registerUld} disabled={busy || !FIELD_RULES.uldTag(nf.code).ok || !FIELD_RULES.weight(nf.tareWeightKg).ok}>Register</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ULD TRANSFER */}
      <Dialog open={transferOpen} onOpenChange={setTransferOpen}>
        <DialogContent className="max-w-sm">
          <DialogHeader><DialogTitle>ULD Transfer — {sel?.code}</DialogTitle></DialogHeader>
          <p className="text-xs text-muted-foreground">
            Moves the ULD to another station and flags it IN_TRANSIT. Storage location is cleared (it belongs to the origin station).
          </p>
          <Field label="Destination station (IATA)">
            <Input className="font-mono uppercase" maxLength={3} value={transferStation} onChange={(e) => setTransferStation(e.target.value.toUpperCase())} placeholder="DXB" />
          </Field>
          <DialogFooter>
            <Button variant="outline" onClick={() => setTransferOpen(false)}>Cancel</Button>
            <Button onClick={transfer} disabled={transferStation.trim().length !== 3 || busy}>Transfer</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* MANIFEST BY ULD */}
      <Dialog open={manifestOpen} onOpenChange={setManifestOpen}>
        <DialogContent className="max-w-xl">
          <DialogHeader><DialogTitle>Manifest by ULD — {sel?.code ?? ''}</DialogTitle></DialogHeader>
          {sel && (
            <div className="space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-x-4 gap-y-1">
                <div>Flight: <b className="font-mono">{activeFlight ? `${activeFlight.flightNo} ${ddmmm(activeFlight.std)}` : 'not assigned'}</b></div>
                <div>Routing: <b className="font-mono">{sel.location ?? '—'} → {sel.destination ?? '—'}</b>{sel.via ? ` via ${sel.via}` : ''}</div>
                <div>ULD: <b className="font-mono">{sel.type} · {sel.owner}</b></div>
                <div>Contour: <b className="font-mono">{sel.contourCode ?? '—'}</b>{sel.contourDesc ? ` · ${sel.contourDesc}` : ''}</div>
                <div>Tare: <b className="font-mono">{sel.tareWeightKg.toFixed(1)} kg</b></div>
                <div>Scale: <b className="font-mono">{sel.scaleWeightKg.toFixed(1)} kg</b> · Eqp: <b className="font-mono">{sel.eqpWeightKg.toFixed(1)} kg</b></div>
              </div>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>AWB</TableHead><TableHead className="text-right">Pcs</TableHead>
                    <TableHead className="text-right">Weight</TableHead><TableHead className="text-right">Volume</TableHead><TableHead>SHC</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {shipments.map((a) => (
                    <TableRow key={a.id}>
                      <TableCell className="font-mono text-xs">{a.awb?.number ?? '—'}<div className="text-[10px] text-muted-foreground">{a.awb ? `${a.awb.origin}→${a.awb.destination}` : ''}</div></TableCell>
                      <TableCell className="text-right text-xs">{a.pieces}</TableCell>
                      <TableCell className="text-right text-xs">{a.weightKg.toFixed(1)} kg</TableCell>
                      <TableCell className="text-right text-xs">{a.volumeM3.toFixed(2)} m³</TableCell>
                      <TableCell className="text-xs">{a.shc || '—'}</TableCell>
                    </TableRow>
                  ))}
                  <TableRow className="border-t-2">
                    <TableCell className="font-bold text-xs">TOTAL</TableCell>
                    <TableCell className="text-right font-bold text-xs">{totalPieces}</TableCell>
                    <TableCell className="text-right font-bold text-xs">{manifestWeight.toFixed(1)} kg</TableCell>
                    <TableCell className="text-right font-bold text-xs">{shipments.reduce((s, a) => s + a.volumeM3, 0).toFixed(2)} m³</TableCell>
                    <TableCell />
                  </TableRow>
                </TableBody>
              </Table>
              {sel.manifestRemarks && <div className="text-[11px] text-muted-foreground">Remarks: {sel.manifestRemarks}</div>}
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setManifestOpen(false)}>Close</Button>
            <Button onClick={() => window.print()}><Printer className="h-3.5 w-3.5" /> Print</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
