'use client'

/**
 * EXPORT ACCEPTANCE · origin-terminal acceptance screen (CargoPot-style).
 *
 * Flow (state machine BKD -> FOH -> RCS):
 *   1. AWB is issued at "AWB & Docs"  · the FWB message is fed there
 *      (status BKD · e-AWB flag on).
 *   2. HERE the clerk physically checks the consignment: received
 *      (Rcv.) pieces / SLAC / weight / volume vs the AWB declaration,
 *      security screening (SEC / X-Ray / DGR check), location + time.
 *   3. "Send FOH"  · freight on hand   -> FSU/FOH message out.
 *      "Accept"      · ready for carriage -> FSU/RCS message out.
 *   A received-vs-AWB mismatch must be explicitly confirmed and then
 *   auto-raises a Discrepancy (OVER/SHORT/MISMATCH) · never silently.
 */

import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  ClipboardCheck, RefreshCw, Send, ShieldCheck, MessagesSquare, History,
  TriangleAlert, Printer, Plane, Ruler, Save, CheckCircle2, Search, PackageCheck, FileText,
} from 'lucide-react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Badge } from '@/components/ui/badge'
import { Checkbox } from '@/components/ui/checkbox'
import { Textarea } from '@/components/ui/textarea'
import { Separator } from '@/components/ui/separator'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { useToast } from '@/hooks/use-toast'
import { StatusBadge } from './shared'
import { api, fmtDate, type DemoUser } from './client-api'
import { AwbPrintMenu } from './PrintDocs'
import { COMMODITY_CODES } from '@/lib/cargo/constants'
import { SCREENING_METHODS, volumetricFromDims, type DimUnit } from '@/lib/cargo/dims'

// ------------------------------------------------------------
// types (wire format of the acceptance API + AWB detail API)
// ------------------------------------------------------------
interface QueueAwb {
  id: string
  number: string
  status: string
  origin: string
  destination: string
  pieces: number
  grossWeightKg: number
  volumeM3: number
  slacPieces: number | null
  rcvPieces: number | null
  rcvWeightKg: number | null
  rcvVolumeM3: number | null
  manifestDest: string | null
  securityStatus: string | null
  xrayDone: boolean
  screeningMethods: string
  screeningRemarks: string
  dgrChecked: boolean
  unCount: number | null
  osiInfo: string
  acceptanceRemarks: string
  manifestRemarks: string
  fblOriginInfo: string
  priority: string
  acceptedLocation: string | null
  acceptedAt: string | null
  eAwb: boolean
  isDgr: boolean
  specialHandlingCodes: string
  commodityCode: string
  shipperName: string
  consigneeName: string
  handlingInfo: string
  declaredValueCustoms: number
  currency: string
  agent: { code: string; name: string } | null
  booking: {
    reference: string
    shipmentType: string
    slac: string | null
    priority: string
    product: string | null
    priceClass: string
    placiStatus: string | null
    osi: string
    flight: { flightNo: string; std: string } | null
  } | null
  statusEvents: Array<{ status: string; eventTime: string; station: string }>
  // queue rows carry _count aggregates · detail rows carry the full arrays
  _count?: { statusEvents: number; discrepancies: number }
}

interface AwbDetail {
  awb: Omit<QueueAwb, 'statusEvents'> & {
    chargeableWeightKg: number
    acceptedBy: string | null
    statusEvents: Array<{ id: string; status: string; station: string; eventTime: string; remarks: string | null }>
    awbLines: Array<{ lineNo: number; natureOfGoods: string; dimensions: string; pieces: number; rateClass: string }>
    discrepancies: Array<{ id: string; reference: string; type: string; status: string; description: string }>
  }
  tracking: { status: string; progressPct: number; allowedNext: string[] }
}

interface EdiMessage {
  id: string
  direction: string
  messageType: string
  channel: string
  awbNumber: string | null
  status: string
  content: string
  createdAt: string
}

interface Airport { iata: string; name: string; city: string; country: string }

/** Acceptance form state · mirrors the editable server-side fields. */
interface FormState {
  slacPieces: string
  rcvPieces: string
  rcvWeightKg: string
  rcvVolumeM3: string
  manifestDest: string
  securityStatus: string
  xrayDone: boolean
  screeningMethods: string[]
  screeningRemarks: string
  dgrChecked: boolean
  unCount: string
  osiInfo: string
  acceptanceRemarks: string
  manifestRemarks: string
  fblOriginInfo: string
  priority: string
  acceptedLocation: string
  eventTime: string
}

const EMPTY_FORM: FormState = {
  slacPieces: '', rcvPieces: '', rcvWeightKg: '', rcvVolumeM3: '',
  manifestDest: '', securityStatus: '', xrayDone: false, screeningMethods: [], screeningRemarks: '', dgrChecked: false,
  unCount: '', osiInfo: '', acceptanceRemarks: '', manifestRemarks: '', fblOriginInfo: '',
  priority: 'N', acceptedLocation: '', eventTime: '',
}

/** now -> <input type="datetime-local"> value (local time, minutes precision). */
function nowLocal(): string {
  const d = new Date()
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`
}

/** Client mirror of the server quantity-mismatch rule (1% weight tolerance). */
function mismatchOf(awb: { pieces: number; grossWeightKg: number }, rcvPieces: string, rcvWeightKg: string) {
  const p = Number(rcvPieces)
  const w = Number(rcvWeightKg)
  if (!Number.isFinite(p) || !Number.isFinite(w) || rcvPieces === '' || rcvWeightKg === '') return null
  const pieceDiff = p - awb.pieces
  const weightDiffKg = w - awb.grossWeightKg
  const tol = Math.max(awb.grossWeightKg * 0.01, 0.5)
  return { pieceDiff, weightDiffKg, tol, mismatch: pieceDiff !== 0 || Math.abs(weightDiffKg) > tol }
}

// ------------------------------------------------------------
// component
// ------------------------------------------------------------
export function ExportAcceptance({ user, refreshToken, onChanged }: {
  user: DemoUser
  refreshToken: number
  onChanged: () => void
}) {
  const { toast } = useToast()
  const [queue, setQueue] = useState<QueueAwb[]>([])
  const [summary, setSummary] = useState({ bkd: 0, foh: 0, rcsToday: 0 })
  const [selected, setSelected] = useState<string | null>(null)
  const [detail, setDetail] = useState<AwbDetail | null>(null)
  const [form, setForm] = useState<FormState>(EMPTY_FORM)
  const [airports, setAirports] = useState<Airport[]>([])
  const [search, setSearch] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const [msgsOpen, setMsgsOpen] = useState(false)
  const [msgs, setMsgs] = useState<EdiMessage[]>([])
  const [historyOpen, setHistoryOpen] = useState(false)
  const [discOpen, setDiscOpen] = useState(false)
  const [discForm, setDiscForm] = useState({ type: 'SHORT', piecesAffected: '0', description: '' })
  const [dimOpen, setDimOpen] = useState(false)
  const [dimUnit, setDimUnit] = useState<DimUnit>('CM')
  const [dim, setDim] = useState({ l: '', w: '', h: '', qty: '' })
  const [mismatchInfo, setMismatchInfo] = useState<{ pieceDiff: number; weightDiffKg: number; awbPieces: number; awbWeightKg: number; rcvPieces: number; rcvWeightKg: number } | null>(null)

  const set = <K extends keyof FormState>(key: K, value: FormState[K]) => setForm((f) => ({ ...f, [key]: value }))

  const loadQueue = useCallback(async (q?: string) => {
    try {
      const res = await api<{ awbs: QueueAwb[]; summary: { bkd: number; foh: number; rcsToday: number } }>(
        `/api/acceptance${q ? `?q=${encodeURIComponent(q)}` : ''}`, { user },
      )
      setQueue(res.awbs)
      setSummary(res.summary)
      // keep a valid selection when the queue shrinks
      setSelected((cur) => (cur && res.awbs.some((a) => a.number === cur) ? cur : res.awbs[0]?.number ?? null))
    } catch (e) {
      toast({ title: 'Queue load failed', description: e instanceof Error ? e.message : String(e), variant: 'destructive' })
    }
  }, [user, toast])

  const loadDetail = useCallback(async (number: string) => {
    try {
      const res = await api<AwbDetail>(`/api/awb/${encodeURIComponent(number)}`, { user })
      setDetail(res)
      const a = res.awb
      setForm({
        slacPieces: a.slacPieces != null ? String(a.slacPieces) : (a.booking?.slac ?? ''),
        rcvPieces: a.rcvPieces != null ? String(a.rcvPieces) : '',
        rcvWeightKg: a.rcvWeightKg != null ? String(a.rcvWeightKg) : '',
        rcvVolumeM3: a.rcvVolumeM3 != null ? String(a.rcvVolumeM3) : '',
        manifestDest: a.manifestDest ?? '',
        securityStatus: a.securityStatus ?? '',
        xrayDone: a.xrayDone,
        screeningMethods: (a.screeningMethods ?? '').split(',').map((s: string) => s.trim()).filter(Boolean),
        screeningRemarks: a.screeningRemarks ?? '',
        dgrChecked: a.dgrChecked,
        unCount: a.unCount != null ? String(a.unCount) : '',
        osiInfo: a.osiInfo || a.booking?.osi || '',
        acceptanceRemarks: a.acceptanceRemarks ?? '',
        manifestRemarks: a.manifestRemarks ?? '',
        fblOriginInfo: a.fblOriginInfo ?? '',
        priority: a.priority || 'N',
        acceptedLocation: a.acceptedLocation ?? user.station ?? a.origin,
        eventTime: nowLocal(),
      })
    } catch (e) {
      toast({ title: 'AWB load failed', description: e instanceof Error ? e.message : String(e), variant: 'destructive' })
    }
  }, [user, toast])

  // queue loads on mount and on every refresh cycle from the parent shell
  useEffect(() => { void loadQueue(search) }, [refreshToken])
  useEffect(() => { void api<{ airports: Airport[] }>('/api/airports', { user }).then((r) => setAirports(r.airports)).catch(() => {}) }, [user])
  useEffect(() => { if (selected) void loadDetail(selected) }, [selected, loadDetail])

  // ---------- actions ----------
  const post = async (action: 'SAVE' | 'FOH' | 'RCS' | 'FWB', extra: Record<string, unknown> = {}) => {
    if (!selected || !detail) return
    setBusy(action)
    try {
      const res = await api<{ status?: string; fsu?: string; discrepancy?: string | null }>('/api/acceptance', {
        method: 'POST',
        body: {
          awbNumber: selected,
          action,
          slacPieces: form.slacPieces === '' ? undefined : Number(form.slacPieces),
          rcvPieces: form.rcvPieces === '' ? undefined : Number(form.rcvPieces),
          rcvWeightKg: form.rcvWeightKg === '' ? undefined : Number(form.rcvWeightKg),
          rcvVolumeM3: form.rcvVolumeM3 === '' ? undefined : Number(form.rcvVolumeM3),
          manifestDest: form.manifestDest || undefined,
          securityStatus: form.securityStatus || undefined,
          xrayDone: form.xrayDone,
          screeningMethods: form.screeningMethods.length > 0 ? form.screeningMethods : undefined,
          screeningRemarks: form.screeningRemarks || undefined,
          dgrChecked: form.dgrChecked,
          unCount: form.unCount === '' ? undefined : Number(form.unCount),
          osiInfo: form.osiInfo,
          acceptanceRemarks: form.acceptanceRemarks,
          manifestRemarks: form.manifestRemarks,
          fblOriginInfo: form.fblOriginInfo,
          priority: form.priority,
          acceptedLocation: form.acceptedLocation || undefined,
          eventTime: form.eventTime ? new Date(form.eventTime).toISOString() : undefined,
          ...extra,
        },
        user,
      })
      await loadQueue(search)
      await loadDetail(selected)
      onChanged()
      return res
    } catch (e) {
      const err = e as Error & { status?: number }
      // 409 + "mismatch" message = server gate · open the confirmation dialog
      // (the dialog re-sends with force:true, which auto-raises the discrepancy)
      if (err.status === 409 && /mismatch/i.test(err.message) && detail) {
        const m = mismatchOf(detail.awb, form.rcvPieces, form.rcvWeightKg)
        if (m) {
          setMismatchInfo({
            pieceDiff: m.pieceDiff,
            weightDiffKg: Math.round(m.weightDiffKg * 100) / 100,
            awbPieces: detail.awb.pieces,
            awbWeightKg: detail.awb.grossWeightKg,
            rcvPieces: Number(form.rcvPieces),
            rcvWeightKg: Number(form.rcvWeightKg),
          })
          return undefined
        }
      }
      toast({ title: `${action} failed`, description: err.message, variant: 'destructive' })
      return undefined
    } finally {
      setBusy(null)
    }
  }

  const onSave = async () => { const r = await post('SAVE'); if (r) toast({ title: 'Acceptance draft saved' }) }

  const onFoh = async () => {
    const r = await post('FOH')
    if (r) {
      toast({ title: 'FOH sent', description: `Freight on hand · FSU/FOH message emitted for ${selected}` })
      openMsgs()
    }
  }

  const onRcs = async (force = false) => {
    // client-side pre-check mirrors the server rule · confirm dialog first
    const m = detail ? mismatchOf(detail.awb, form.rcvPieces, form.rcvWeightKg) : null
    if (m?.mismatch && !force) {
      setMismatchInfo({
        pieceDiff: m.pieceDiff,
        weightDiffKg: Math.round(m.weightDiffKg * 100) / 100,
        awbPieces: detail!.awb.pieces,
        awbWeightKg: detail!.awb.grossWeightKg,
        rcvPieces: Number(form.rcvPieces),
        rcvWeightKg: Number(form.rcvWeightKg),
      })
      return
    }
    const r = await post('RCS', force ? { force: true } : {})
    if (r) {
      toast({
        title: 'Shipment accepted · RCS',
        description: `FSU/RCS emitted for ${selected}${r.discrepancy ? ` · discrepancy ${r.discrepancy} raised` : ''}`,
      })
      setMismatchInfo(null)
      openMsgs()
    }
  }

  const onFwb = async () => {
    const r = await post('FWB')
    if (r) {
      toast({ title: 'FWB re-transmitted', description: `e-AWB message fed for ${selected}` })
      openMsgs()
    }
  }

  const openMsgs = async () => {
    if (!selected) return
    try {
      const res = await api<{ messages: EdiMessage[] }>(`/api/messages?awbNumber=${encodeURIComponent(selected)}`, { user })
      setMsgs(res.messages)
      setMsgsOpen(true)
    } catch (e) {
      toast({ title: 'Messages load failed', description: e instanceof Error ? e.message : String(e), variant: 'destructive' })
    }
  }

  const openDiscrepancy = (type = 'SHORT') => {
    const m = detail ? mismatchOf(detail.awb, form.rcvPieces, form.rcvWeightKg) : null
    setDiscForm({
      type,
      piecesAffected: type === 'DAMAGED' ? '0' : String(m ? Math.abs(m.pieceDiff) : 0),
      description: type === 'DAMAGED'
        ? 'Damage found during export acceptance'
        : m?.mismatch
          ? `Received ${m.pieceDiff > 0 ? 'more' : 'fewer'} pieces than declared (diff ${m.pieceDiff})`
          : '',
    })
    setDiscOpen(true)
  }

  const submitDiscrepancy = async () => {
    if (!detail) return
    setBusy('DISC')
    try {
      await api('/api/discrepancies', {
        method: 'POST',
        body: {
          awbNumber: detail.awb.number,
          station: form.acceptedLocation || user.station || detail.awb.origin,
          type: discForm.type,
          piecesAffected: Number(discForm.piecesAffected) || 0,
          description: discForm.description,
          reportedBy: user.username,
        },
        user,
      })
      toast({ title: 'Discrepancy recorded', description: 'Ops has been alerted' })
      setDiscOpen(false)
      await loadDetail(detail.awb.number)
    } catch (e) {
      toast({ title: 'Discrepancy failed', description: e instanceof Error ? e.message : String(e), variant: 'destructive' })
    } finally { setBusy(null) }
  }

  const applyDim = () => {
    const l = Number(dim.l), w = Number(dim.w), h = Number(dim.h), qty = Number(dim.qty)
    if (!l || !w || !h || !qty) return
    const res = volumetricFromDims([{ l, w, h, qty }], dimUnit)
    set('rcvVolumeM3', res.volumeM3.toFixed(3))
    setDimOpen(false)
    toast({
      title: 'Volume + volumetric weight calculated',
      description: `${qty} × ${l}×${w}×${h} ${dimUnit.toLowerCase()} → ${res.volumeM3.toFixed(3)} m³ · vol ${res.volumetricKg} kg (${res.divisorLabel})${res.volumetricLb ? ` · ${res.volumetricLb} lb` : ''}`,
    })
  }

  const awb = detail?.awb
  const canFoh = detail?.tracking.allowedNext.includes('FOH') ?? false
  const canRcs = detail?.tracking.allowedNext.includes('RCS') ?? false
  const mismatch = awb ? mismatchOf(awb, form.rcvPieces, form.rcvWeightKg) : null
  const screenedOk = form.screeningMethods.length > 0 || form.xrayDone || form.securityStatus === 'SCR'
  const shcList = (awb?.specialHandlingCodes ?? '').split(',').map((s) => s.trim()).filter(Boolean)

  return (
    <div className="space-y-4">
      {/* ---------- queue header · counters + AWB picker ---------- */}
      <Card>
        <CardContent className="flex flex-wrap items-center gap-2 p-3 md:gap-3">
          <div className="flex items-center gap-1.5">
            <Badge variant="outline" className="gap-1 border-amber-300 bg-amber-50 text-amber-800" title="AWBs waiting for freight-on-hand">BKD <b>{summary.bkd}</b></Badge>
            <Badge variant="outline" className="gap-1 border-sky-300 bg-sky-50 text-sky-800" title="Received at terminal · awaiting acceptance">FOH <b>{summary.foh}</b></Badge>
            <Badge variant="outline" className="gap-1 border-emerald-300 bg-emerald-50 text-emerald-800" title="Accepted (ready for carriage) today">RCS today <b>{summary.rcsToday}</b></Badge>
          </div>
          <Separator orientation="vertical" className="hidden h-6 md:block" />
          <Select value={selected ?? ''} onValueChange={setSelected}>
            <SelectTrigger className="h-9 w-56 font-mono text-sm"><SelectValue placeholder="Select AWB from queue" /></SelectTrigger>
            <SelectContent className="max-h-72">
              {queue.map((a) => (
                <SelectItem key={a.id} value={a.number}>
                  <span className="font-mono">{a.number}</span> · {a.origin}→{a.destination} · {a.pieces}p · <b>{a.status}</b>
                </SelectItem>
              ))}
              {queue.length === 0 && <div className="px-3 py-2 text-xs text-muted-foreground">Queue empty · no BKD/FOH/RCS AWBs</div>}
            </SelectContent>
          </Select>
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') void loadQueue(search) }}
              placeholder="Search AWB / shipper / consignee"
              className="h-9 w-52 pl-8"
            />
          </div>
          <Button variant="outline" size="sm" onClick={() => void loadQueue(search)} className="h-9">
            <RefreshCw className={`h-4 w-4 ${busy === 'QUEUE' ? 'animate-spin' : ''}`} /> Refresh
          </Button>
          {awb && (
            <div className="ml-auto flex items-center gap-2">
              {awb.booking?.placiStatus && <Badge variant="outline" className="border-violet-300 bg-violet-50 text-violet-800" title="PLACI regime enrolled">{awb.booking.placiStatus}</Badge>}
              <Badge variant={awb.eAwb ? 'default' : 'destructive'} className={awb.eAwb ? 'bg-emerald-600' : ''} title={awb.eAwb ? 'FWB message fed at issuance' : 'No FWB · re-transmit below'}>
                {awb.eAwb ? 'FWB ✓' : 'NO FWB'}
              </Badge>
              <StatusBadge status={awb.status} />
            </div>
          )}
        </CardContent>
      </Card>

      {/* ---------- quick-pick strip · queue chips ---------- */}
      {queue.length > 0 && (
        <div className="flex gap-1.5 overflow-x-auto pb-1">
          {queue.map((a) => (
            <button
              key={a.id}
              onClick={() => setSelected(a.number)}
              className={`flex shrink-0 items-center gap-2 rounded-lg border px-2.5 py-1.5 text-xs transition-colors ${
                selected === a.number ? 'border-primary bg-primary/10 font-semibold' : 'bg-card hover:bg-accent'
              }`}
              title={`${a.shipperName || 'shipper n/a'} · ${a.pieces}p / ${a.grossWeightKg}kg · ${a.status}`}
            >
              <span className="font-mono">{a.number}</span>
              <span className="text-muted-foreground">{a.origin}→{a.destination}</span>
              <StatusBadge status={a.status} />
              {(a._count?.discrepancies ?? 0) > 0 && <TriangleAlert className="h-3 w-3 text-amber-500" />}
            </button>
          ))}
        </div>
      )}

      {!selected || !awb ? (
        <div className="flex flex-col items-center justify-center gap-3 rounded-xl border border-dashed bg-card p-14 text-center">
          <PackageCheck className="h-10 w-10 text-muted-foreground/40" />
          <h3 className="text-base font-semibold">No AWB selected</h3>
          <p className="max-w-md text-sm text-muted-foreground">
            Pick an AWB from the acceptance queue above. Shipments arrive here from &quot;AWB &amp; Docs&quot; after the FWB
            feed (status BKD) and leave this screen accepted (RCS) — with FSU/FOH messages flying to the partners.
          </p>
        </div>
      ) : (
        <>
          {/* ---------- progress strip · FSU lifecycle ---------- */}
          <div className="flex flex-wrap items-center gap-1.5 rounded-lg border bg-card px-3 py-2 text-[11px]">
            <ClipboardCheck className="mr-1 h-3.5 w-3.5 text-primary" />
            {['BKD', 'FOH', 'RCS', 'MAN', 'DEP', 'ARR', 'RCF', 'NFD', 'DLV'].map((s, i, arr) => {
              const idx = arr.indexOf(awb.status)
              const done = idx >= 0 && i <= idx
              return (
                <span key={s} className="flex items-center gap-1.5">
                  <span className={`rounded px-1.5 py-0.5 font-mono font-semibold ${done ? 'bg-primary/15 text-primary' : 'bg-muted text-muted-foreground/60'}`}>{s}</span>
                  {i < arr.length - 1 && <span className="text-muted-foreground/40">→</span>}
                </span>
              )
            })}
            {awb.acceptedAt && <span className="ml-auto text-muted-foreground">accepted {fmtDate(awb.acceptedAt)} by <b>{awb.acceptedBy ?? '-'}</b></span>}
          </div>

          <div className="grid gap-4 xl:grid-cols-2">
            {/* ================= AWB & PARTIES ================= */}
            <Card>
              <CardHeader className="pb-3"><CardTitle className="flex items-center gap-2 text-sm"><FileText className="h-4 w-4 text-primary" /> AWB &amp; Parties</CardTitle></CardHeader>
              <CardContent className="space-y-3">
                <div className="flex flex-wrap items-end gap-3">
                  <div>
                    <Label className="text-[11px] text-muted-foreground">AWB (prefix · serial · check digit)</Label>
                    <p className="font-mono text-xl font-bold tracking-wide">
                      {awb.number.slice(0, 3)}-<span className="rounded bg-cyan-100 px-1">{awb.number.slice(3, 10)}</span>{awb.number.slice(10)}
                    </p>
                  </div>
                  <Badge variant="outline" className="mb-1">{awb.booking?.shipmentType === 'MASTER' || awb.booking?.shipmentType === 'DIRECT' ? 'Is Master ✓' : (awb.booking?.shipmentType ?? 'MASTER')}</Badge>
                  <label className="mb-1 flex items-center gap-1.5 text-xs text-muted-foreground" title="e-AWB · FWB exchanged electronically">
                    <Checkbox checked={awb.eAwb} disabled /> e-AWB
                  </label>
                  {awb.booking?.slac && <Badge variant="outline" className="mb-1" title="Shipper's Load And Count from booking">SLAC: {awb.booking.slac}</Badge>}
                </div>
                <div className="grid gap-3 sm:grid-cols-3">
                  <div>
                    <Label className="text-[11px] text-muted-foreground">Agent</Label>
                    <p className="truncate text-sm font-medium">{awb.agent ? `${awb.agent.code} · ${awb.agent.name}` : '-'}</p>
                  </div>
                  <div>
                    <Label className="text-[11px] text-muted-foreground">Shipper</Label>
                    <p className="truncate text-sm font-medium">{awb.shipperName || '-'}</p>
                  </div>
                  <div>
                    <Label className="text-[11px] text-muted-foreground">Consignee</Label>
                    <p className="truncate text-sm font-medium">{awb.consigneeName || '-'}</p>
                  </div>
                </div>
                {awb.booking?.product && (
                  <p className="text-xs text-muted-foreground">Product: <b className="text-foreground">{awb.booking.product}</b> · price class {awb.booking.priceClass}</p>
                )}
              </CardContent>
            </Card>

            {/* ================= ROUTING & FLIGHT ================= */}
            <Card>
              <CardHeader className="pb-3"><CardTitle className="flex items-center gap-2 text-sm"><Plane className="h-4 w-4 text-primary" /> Routing &amp; Flight</CardTitle></CardHeader>
              <CardContent className="grid gap-3 sm:grid-cols-3">
                <div>
                  <Label className="text-[11px] text-muted-foreground">AWB Origin</Label>
                  <p className="font-mono text-sm font-semibold">{awb.origin}</p>
                </div>
                <div>
                  <Label className="text-[11px] text-muted-foreground">AWB Dest</Label>
                  <p className="font-mono text-sm font-semibold">{awb.destination}</p>
                </div>
                <div>
                  <Label className="text-[11px]">Manifest Dest</Label>
                  <Input value={form.manifestDest} onChange={(e) => set('manifestDest', e.target.value.toUpperCase().slice(0, 3))} placeholder="= AWB dest" className="h-9 font-mono uppercase" maxLength={3} />
                </div>
                <div>
                  <Label className="text-[11px] text-muted-foreground">Carrier</Label>
                  <p className="font-mono text-sm font-semibold">SQX · SkyCargo Express</p>
                </div>
                <div className="sm:col-span-2">
                  <Label className="text-[11px] text-muted-foreground">Flight + Date (from booking)</Label>
                  <p className="text-sm font-semibold">
                    {awb.booking?.flight ? `${awb.booking.flight.flightNo} · ${fmtDate(awb.booking.flight.std)}` : 'not planned yet'}
                    {awb.booking ? <span className="ml-2 font-mono text-xs text-muted-foreground">{awb.booking.reference}</span> : null}
                  </p>
                </div>
                <div>
                  <Label className="text-[11px]">Priority</Label>
                  <Select value={form.priority} onValueChange={(v) => set('priority', v)}>
                    <SelectTrigger className="h-9"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="N">N · normal</SelectItem>
                      <SelectItem value="T1">T1 · time critical</SelectItem>
                      <SelectItem value="T2">T2 · priority</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </CardContent>
            </Card>

            {/* ================= QUANTITIES · AWB vs RCV ================= */}
            <Card className="xl:col-span-2">
              <CardHeader className="pb-3">
                <CardTitle className="flex flex-wrap items-center gap-2 text-sm">
                  <ClipboardCheck className="h-4 w-4 text-primary" /> Quantities · AWB declaration vs physically received
                  {mismatch && (
                    <Badge variant="destructive" className="gap-1"><TriangleAlert className="h-3 w-3" /> mismatch · confirm below</Badge>
                  )}
                  {mismatch === null && <Badge variant="outline" className="text-muted-foreground">enter Rcv. values</Badge>}
                  {mismatch && !mismatch.mismatch && (
                    <Badge className="gap-1 bg-emerald-600"><CheckCircle2 className="h-3 w-3" /> quantities match</Badge>
                  )}
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="w-28">Measure</TableHead>
                      <TableHead>AWB (declared · FWB)</TableHead>
                      <TableHead>Rcv. (physically received)</TableHead>
                      <TableHead className="w-40">Check</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    <TableRow>
                      <TableCell className="font-medium">Pieces</TableCell>
                      <TableCell className="font-mono">{awb.pieces}</TableCell>
                      <TableCell><Input type="number" min={0} value={form.rcvPieces} onChange={(e) => set('rcvPieces', e.target.value)} placeholder="count" className="h-8 w-28" /></TableCell>
                      <TableCell className="text-xs">
                        {mismatch && mismatch.pieceDiff !== 0
                          ? <span className="font-semibold text-destructive">diff {mismatch.pieceDiff > 0 ? '+' : ''}{mismatch.pieceDiff} p</span>
                          : mismatch ? <span className="text-emerald-600">OK</span> : '—'}
                      </TableCell>
                    </TableRow>
                    <TableRow>
                      <TableCell className="font-medium">SLAC</TableCell>
                      <TableCell className="font-mono text-xs text-muted-foreground">{awb.booking?.slac || (awb.slacPieces != null ? String(awb.slacPieces) : '—')}</TableCell>
                      <TableCell><Input type="number" min={0} value={form.slacPieces} onChange={(e) => set('slacPieces', e.target.value)} placeholder="SLAC count" className="h-8 w-28" /></TableCell>
                      <TableCell className="text-xs text-muted-foreground">shipper&apos;s load &amp; count</TableCell>
                    </TableRow>
                    <TableRow>
                      <TableCell className="font-medium">Weight</TableCell>
                      <TableCell className="font-mono">{awb.grossWeightKg} kg</TableCell>
                      <TableCell><Input type="number" min={0} step="0.1" value={form.rcvWeightKg} onChange={(e) => set('rcvWeightKg', e.target.value)} placeholder="scale kg" className="h-8 w-28" /></TableCell>
                      <TableCell className="text-xs">
                        {mismatch && Math.abs(mismatch.weightDiffKg) > mismatch.tol
                          ? <span className="font-semibold text-destructive">diff {mismatch.weightDiffKg > 0 ? '+' : ''}{mismatch.weightDiffKg} kg</span>
                          : mismatch ? <span className="text-emerald-600">OK (±{mismatch.tol.toFixed(1)})</span> : '—'}
                      </TableCell>
                    </TableRow>
                    <TableRow>
                      <TableCell className="font-medium">Volume</TableCell>
                      <TableCell className="font-mono">{awb.volumeM3} m³</TableCell>
                      <TableCell>
                        <div className="flex items-center gap-1.5">
                          <Input type="number" min={0} step="0.001" value={form.rcvVolumeM3} onChange={(e) => set('rcvVolumeM3', e.target.value)} placeholder="m³" className="h-8 w-28" />
                          <Button type="button" variant="outline" size="sm" className="h-8" onClick={() => { setDim({ l: '', w: '', h: '', qty: String(awb.pieces) }); setDimOpen(true) }}>
                            <Ruler className="h-3.5 w-3.5" /> DIM
                          </Button>
                        </div>
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground">DIM sheet / volumizer</TableCell>
                    </TableRow>
                  </TableBody>
                </Table>
                <p className="text-[11px] text-muted-foreground">
                  Acceptance rule: pieces must equal the AWB; weight within ±1% (min 0.5 kg). Any mismatch is accepted only after
                  explicit confirmation and auto-raises a discrepancy (OVER/SHORT/MISMATCH).
                </p>
              </CardContent>
            </Card>

            {/* ================= ACCEPTANCE & SECURITY ================= */}
            <Card>
              <CardHeader className="pb-3"><CardTitle className="flex items-center gap-2 text-sm"><ShieldCheck className="h-4 w-4 text-primary" /> Acceptance &amp; Security</CardTitle></CardHeader>
              <CardContent className="grid gap-3 sm:grid-cols-2">
                <div>
                  <Label className="text-[11px]">Date/Time (acceptance)</Label>
                  <Input type="datetime-local" value={form.eventTime} onChange={(e) => set('eventTime', e.target.value)} className="h-9" />
                </div>
                <div>
                  <Label className="text-[11px]">Location (station / warehouse)</Label>
                  <Select value={form.acceptedLocation} onValueChange={(v) => set('acceptedLocation', v)}>
                    <SelectTrigger className="h-9 font-mono"><SelectValue placeholder="select station" /></SelectTrigger>
                    <SelectContent className="max-h-64">
                      {airports.map((ap) => (
                        <SelectItem key={ap.iata} value={ap.iata}><span className="font-mono">{ap.iata}</span> · {ap.city}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="sm:col-span-2 grid gap-2 rounded-lg border bg-muted/30 p-3">
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Security screening · performed methods (multi-select)</p>
                  <div className="grid grid-cols-2 gap-x-3 gap-y-1.5 sm:grid-cols-3">
                    {SCREENING_METHODS.map((m) => (
                      <label key={m.code} className="flex items-center gap-2 text-xs" title={m.note}>
                        <Checkbox
                          checked={form.screeningMethods.includes(m.code)}
                          onCheckedChange={(v) =>
                            set('screeningMethods', v === true ? [...form.screeningMethods, m.code] : form.screeningMethods.filter((c) => c !== m.code))
                          }
                        />
                        <span className="truncate">{m.label}</span>
                      </label>
                    ))}
                  </div>
                  <Textarea
                    placeholder="Screening remarks — manual mention, exemption reference, regulated-agent ID, screener name…"
                    value={form.screeningRemarks}
                    onChange={(e) => set('screeningRemarks', e.target.value)}
                    rows={2}
                    className="resize-none text-xs"
                  />
                  <label className="flex items-center gap-2 text-sm">
                    <Checkbox checked={form.securityStatus === 'SCR'} onCheckedChange={(v) => set('securityStatus', v ? 'SCR' : (form.xrayDone ? '' : 'NSR'))} /> SEC · SCR (regulated agent)
                  </label>
                  <label className="flex items-center gap-2 text-sm">
                    <Checkbox checked={form.dgrChecked} onCheckedChange={(v) => set('dgrChecked', v === true)} /> DGR check (UN/class/PG)
                  </label>
                  <div className="flex items-center gap-2 text-sm">
                    <span className="text-muted-foreground">UN count:</span>
                    <Input type="number" min={0} value={form.unCount} onChange={(e) => set('unCount', e.target.value)} className="h-8 w-20" />
                    {awb.isDgr && <Badge variant="destructive" className="ml-1">DGR AWB</Badge>}
                  </div>
                  {!screenedOk && <p className="text-[11px] font-medium text-amber-600">RCS needs screening: tick at least one method, or SEC SCR.</p>}
                  {awb.isDgr && !form.dgrChecked && <p className="text-[11px] font-medium text-amber-600">Dangerous goods: DGR acceptance check is mandatory before RCS.</p>}
                </div>
                <div>
                  <Label className="text-[11px] text-muted-foreground">Nature of Goods</Label>
                  <p className="text-sm font-medium">{COMMODITY_CODES[awb.commodityCode] ?? awb.commodityCode}{awb.awbLines[0]?.natureOfGoods ? ` · ${awb.awbLines[0].natureOfGoods}` : ''}</p>
                </div>
                <div>
                  <Label className="text-[11px] text-muted-foreground">Value Customs (declared)</Label>
                  <p className="font-mono text-sm">{awb.declaredValueCustoms > 0 ? `${awb.currency} ${awb.declaredValueCustoms.toLocaleString()}` : 'NVD'}</p>
                </div>
              </CardContent>
            </Card>

            {/* ================= SHC ================= */}
            <Card>
              <CardHeader className="pb-3"><CardTitle className="flex items-center gap-2 text-sm"><PackageCheck className="h-4 w-4 text-primary" /> SHC · Special Handling Codes</CardTitle></CardHeader>
              <CardContent className="space-y-3">
                <div className="flex flex-wrap gap-1.5">
                  {shcList.length > 0 ? shcList.map((s) => <Badge key={s} variant="secondary" className="font-mono">{s}</Badge>)
                    : <span className="text-xs text-muted-foreground">no special handling codes</span>}
                </div>
                <p className="text-[11px] text-muted-foreground">SHC codes are edited on the AWB (edit-locked) · here they inform the acceptance decision.</p>
                <Separator />
                <div className="flex flex-wrap gap-2">
                  <Button variant="outline" size="sm" onClick={() => setDimOpen(true)}><Ruler className="h-3.5 w-3.5" /> DIM</Button>
                  <Button variant="outline" size="sm" onClick={() => openDiscrepancy('MISMATCH')}><TriangleAlert className="h-3.5 w-3.5" /> Irregular</Button>
                  <Button variant="outline" size="sm" onClick={() => openDiscrepancy('DAMAGED')}><TriangleAlert className="h-3.5 w-3.5" /> Damage</Button>
                </div>
              </CardContent>
            </Card>

            {/* ================= FREE TEXT ================= */}
            <Card className="xl:col-span-2">
              <CardHeader className="pb-3"><CardTitle className="text-sm">Handling · OSI · Remarks</CardTitle></CardHeader>
              <CardContent className="grid gap-3 md:grid-cols-2">
                <div className="md:col-span-2">
                  <Label className="text-[11px] text-muted-foreground">Handling (from AWB · read-only here)</Label>
                  <Textarea value={awb.handlingInfo || '—'} readOnly rows={2} className="resize-none bg-muted/40 text-xs" />
                </div>
                <div>
                  <Label className="text-[11px]">OSI (other service information)</Label>
                  <Textarea value={form.osiInfo} onChange={(e) => set('osiInfo', e.target.value)} rows={2} className="resize-none" placeholder="e.g. SSM/OSI KEEP WITH NEXT FLIGHT" />
                </div>
                <div>
                  <Label className="text-[11px]">Remarks</Label>
                  <Textarea value={form.acceptanceRemarks} onChange={(e) => set('acceptanceRemarks', e.target.value)} rows={2} className="resize-none" placeholder="acceptance remarks" />
                </div>
                <div>
                  <Label className="text-[11px]">Manifest Rem. (carried onto the flight manifest)</Label>
                  <Input value={form.manifestRemarks} onChange={(e) => set('manifestRemarks', e.target.value)} className="h-9" />
                </div>
                <div>
                  <Label className="text-[11px]">FBL origin info (booking fed from origin station)</Label>
                  <Input value={form.fblOriginInfo} onChange={(e) => set('fblOriginInfo', e.target.value)} className="h-9" placeholder="FBL reference / remarks from origin" />
                </div>
              </CardContent>
            </Card>
          </div>

          {/* ================= ACTION BAR ================= */}
          <Card className="sticky bottom-2 z-10 border-primary/30 shadow-lg">
            <CardContent className="flex flex-wrap items-center gap-2 p-3">
              <Button variant="outline" size="sm" onClick={onSave} disabled={busy !== null || awb.status === 'DLV' || awb.status === 'CAN'}>
                <Save className="h-4 w-4" /> Save Draft
              </Button>
              <Button variant="outline" size="sm" onClick={onFoh} disabled={!canFoh || busy !== null} title={canFoh ? 'Freight on hand · FSU/FOH out' : `FOH not allowed from status ${awb.status}`}>
                <Send className="h-4 w-4" /> Send FOH
              </Button>
              <Button size="sm" onClick={() => void onRcs(false)} disabled={!canRcs || busy !== null} title={canRcs ? 'Accept shipment · FSU/RCS out' : `RCS not allowed from status ${awb.status}`} className="bg-emerald-600 hover:bg-emerald-700">
                <ShieldCheck className="h-4 w-4" /> Accept Shipment · Send FSU (RCS)
              </Button>
              <Button variant="outline" size="sm" onClick={onFwb} disabled={busy !== null} title="Re-transmit the e-AWB FWB message">
                <FileText className="h-4 w-4" /> Send FWB
              </Button>
              <span className="mx-1 hidden h-6 w-px bg-border md:block" />
              <Button variant="ghost" size="sm" onClick={openMsgs}><MessagesSquare className="h-4 w-4" /> Show Msgs {msgs.length > 0 ? `(${msgs.length})` : ''}</Button>
              <Button variant="ghost" size="sm" onClick={() => setHistoryOpen(true)}><History className="h-4 w-4" /> History</Button>
              <Button variant="ghost" size="sm" onClick={() => openDiscrepancy('SHORT')}><TriangleAlert className="h-4 w-4" /> Discrepancy{(awb.discrepancies?.length ?? awb._count?.discrepancies ?? 0) > 0 ? ` (${awb.discrepancies?.length ?? awb._count?.discrepancies ?? 0})` : ''}</Button>
              <div className="ml-auto"><AwbPrintMenu awbNumber={awb.number} compact /></div>
            </CardContent>
          </Card>
        </>
      )}

      {/* ================= DIALOGS ================= */}
      {/* Show Msgs · per-AWB EDI log */}
      <Dialog open={msgsOpen} onOpenChange={setMsgsOpen}>
        <DialogContent className="max-w-2xl">
          <DialogHeader><DialogTitle>Messages · {selected ?? ''} <span className="text-xs font-normal text-muted-foreground">(C-IMP log)</span></DialogTitle></DialogHeader>
          <div className="max-h-80 space-y-2 overflow-y-auto">
            {msgs.length === 0 && <p className="py-6 text-center text-sm text-muted-foreground">No messages for this AWB yet.</p>}
            {msgs.map((m) => (
              <div key={m.id} className="rounded-lg border p-2.5">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <Badge variant="outline" className="font-mono">{m.messageType}</Badge>
                  <Badge variant="outline">{m.direction === 'OUT' ? '→ OUT' : '← IN'}</Badge>
                  <Badge variant={m.status === 'FAILED' ? 'destructive' : 'secondary'}>{m.status}</Badge>
                  <span className="text-muted-foreground">{m.channel}</span>
                  <span className="ml-auto text-muted-foreground">{fmtDate(m.createdAt)}</span>
                </div>
                <pre className="mt-1.5 max-h-32 overflow-auto whitespace-pre-wrap rounded bg-muted/50 p-2 font-mono text-[11px] leading-snug">{m.content}</pre>
              </div>
            ))}
          </div>
          <DialogFooter><Button variant="outline" onClick={() => setMsgsOpen(false)}>Close</Button></DialogFooter>
        </DialogContent>
      </Dialog>

      {/* History · FSU event timeline */}
      <Dialog open={historyOpen} onOpenChange={setHistoryOpen}>
        <DialogContent className="max-w-xl">
          <DialogHeader><DialogTitle>History · {awb?.number ?? ''}</DialogTitle></DialogHeader>
          <div className="max-h-80 space-y-2 overflow-y-auto">
            {(awb?.statusEvents ?? []).length === 0 && <p className="py-6 text-center text-sm text-muted-foreground">No status events yet.</p>}
            {(awb?.statusEvents ?? []).map((ev) => (
              <div key={ev.id} className="flex items-start gap-3 rounded-lg border p-2.5">
                <StatusBadge status={ev.status} />
                <div className="min-w-0 flex-1 text-xs">
                  <p className="font-medium">{ev.station} · {fmtDate(ev.eventTime)}</p>
                  {ev.remarks && <p className="text-muted-foreground">{ev.remarks}</p>}
                </div>
              </div>
            ))}
          </div>
          <DialogFooter><Button variant="outline" onClick={() => setHistoryOpen(false)}>Close</Button></DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Discrepancy form */}
      <Dialog open={discOpen} onOpenChange={setDiscOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader><DialogTitle>Record discrepancy · {awb?.number ?? ''}</DialogTitle></DialogHeader>
          <div className="space-y-3">
            <div>
              <Label>Type</Label>
              <Select value={discForm.type} onValueChange={(v) => setDiscForm((f) => ({ ...f, type: v }))}>
                <SelectTrigger className="h-9"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {['SHORT', 'OVER', 'DAMAGED', 'MISMATCH', 'MISSING', 'FOUND'].map((t) => <SelectItem key={t} value={t}>{t}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label>Pieces affected</Label>
              <Input type="number" min={0} value={discForm.piecesAffected} onChange={(e) => setDiscForm((f) => ({ ...f, piecesAffected: e.target.value }))} />
            </div>
            <div>
              <Label>Description</Label>
              <Textarea value={discForm.description} onChange={(e) => setDiscForm((f) => ({ ...f, description: e.target.value }))} rows={3} />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDiscOpen(false)}>Cancel</Button>
            <Button onClick={submitDiscrepancy} disabled={busy !== null || discForm.description.length < 3}>Record &amp; alert ops</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* DIM · volume + volumetric calculator (CM / IN unit-aware) */}
      <Dialog open={dimOpen} onOpenChange={setDimOpen}>
        <DialogContent className="max-w-sm">
          <DialogHeader><DialogTitle>DIM · volume &amp; volumetric weight</DialogTitle></DialogHeader>
          <div className="flex items-center gap-2">
            <span className="text-xs font-medium">Measure unit:</span>
            {(['CM', 'IN'] as DimUnit[]).map((u) => (
              <button
                key={u}
                onClick={() => setDimUnit(u)}
                className={`rounded-md border px-3 py-1 text-xs font-semibold transition-colors ${dimUnit === u ? 'border-primary bg-primary/10 text-primary' : 'bg-card text-muted-foreground hover:bg-accent'}`}
              >
                {u === 'CM' ? 'cm (÷6000)' : 'in (÷166 lb)'}
              </button>
            ))}
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div><Label>Length ({dimUnit.toLowerCase()})</Label><Input type="number" min={0} value={dim.l} onChange={(e) => setDim((d) => ({ ...d, l: e.target.value }))} /></div>
            <div><Label>Width ({dimUnit.toLowerCase()})</Label><Input type="number" min={0} value={dim.w} onChange={(e) => setDim((d) => ({ ...d, w: e.target.value }))} /></div>
            <div><Label>Height ({dimUnit.toLowerCase()})</Label><Input type="number" min={0} value={dim.h} onChange={(e) => setDim((d) => ({ ...d, h: e.target.value }))} /></div>
            <div><Label>Pieces</Label><Input type="number" min={1} value={dim.qty} onChange={(e) => setDim((d) => ({ ...d, qty: e.target.value }))} /></div>
          </div>
          <div className="rounded-md border bg-muted/40 p-2.5 text-xs">
            {dim.l && dim.w && dim.h && dim.qty ? (() => {
              const res = volumetricFromDims([{ l: Number(dim.l), w: Number(dim.w), h: Number(dim.h), qty: Number(dim.qty) }], dimUnit)
              return (
                <>
                  <p className="font-mono">{res.trace[0]}</p>
                  <p className="mt-1">Volume <b>{res.volumeM3.toFixed(3)} m³</b> · volumetric <b>{res.volumetricKg} kg</b>{res.volumetricLb ? ` (${res.volumetricLb} lb)` : ''}</p>
                </>
              )
            })() : 'Enter dimensions to preview the IATA volumetric calculation.'}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDimOpen(false)}>Cancel</Button>
            <Button onClick={applyDim} disabled={!dim.l || !dim.w || !dim.h || !dim.qty}>Apply to Rcv. Volume</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Mismatch confirmation · server says the quantities differ */}
      <AlertDialog open={mismatchInfo !== null} onOpenChange={(o) => { if (!o) setMismatchInfo(null) }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="flex items-center gap-2"><TriangleAlert className="h-5 w-5 text-amber-500" /> Quantity mismatch · accept with discrepancy?</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-2 text-sm">
                <p>The received consignment does not match the AWB declaration:</p>
                <div className="rounded-lg border bg-muted/40 p-3 font-mono text-xs">
                  <p>AWB declared&nbsp; : {mismatchInfo?.awbPieces}p / {mismatchInfo?.awbWeightKg}kg</p>
                  <p>Received&nbsp;&nbsp;&nbsp;&nbsp; : {mismatchInfo?.rcvPieces}p / {mismatchInfo?.rcvWeightKg}kg</p>
                  <p className={mismatchInfo && mismatchInfo.pieceDiff !== 0 ? 'font-bold text-destructive' : ''}>
                    Piece diff&nbsp;&nbsp;&nbsp;: {mismatchInfo && (mismatchInfo.pieceDiff > 0 ? '+' : '')}{mismatchInfo?.pieceDiff}
                  </p>
                  <p className={mismatchInfo && Math.abs(mismatchInfo.weightDiffKg) > 0 ? 'font-bold text-destructive' : ''}>
                    Weight diff&nbsp; : {mismatchInfo && (mismatchInfo.weightDiffKg > 0 ? '+' : '')}{mismatchInfo?.weightDiffKg} kg
                  </p>
                </div>
                <p>Accepting will emit the FSU/RCS message <b>and auto-raise a discrepancy</b> (OVER/SHORT) reported to ops.</p>
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel onClick={() => setMismatchInfo(null)}>Cancel · re-check cargo</AlertDialogCancel>
            <AlertDialogAction onClick={() => void onRcs(true)} className="bg-amber-600 hover:bg-amber-700">Accept with discrepancy</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
