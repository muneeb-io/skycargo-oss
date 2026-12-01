'use client'

import { useCallback, useEffect, useState } from 'react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Textarea } from '@/components/ui/textarea'
import { Checkbox } from '@/components/ui/checkbox'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { useToast } from '@/hooks/use-toast'
import { useEditLock } from './useEditLock'
import { can } from '@/lib/cargo/constants'
import { LockConflictBanner, LockHeldBanner, LockLostBanner } from './help-ui'
import { Progress } from '@/components/ui/progress'
import { Plane, RefreshCw, Upload, ClipboardList, ShieldAlert, Forklift, Download, FileUp, Server, ClipboardPaste, CheckCircle2, AlertTriangle, ArrowLeft, Copy, ScrollText, Search, Boxes } from 'lucide-react'
import { TagBadge, DgrBadge } from './shared'
import { FlightPrintMenu } from './PrintDocs'
import { fmtDate, api, loadUser, type DemoUser } from './client-api'
import { useTimeDisplay } from './time-mode'
import { FIELD_RULES } from './field-help'

interface FlightRow {
  id: string
  flightNo: string
  origin: string
  destination: string
  std: string
  sta: string
  aircraftTypeCode: string
  status: string
  maxPayloadKg: number
  manifestedAwbs: number
  dgrCount: number
  bookedWeightKg: number
  loadedWeightKg: number
  loadFactorPct: number
  uldCount: number
  hasManifest: boolean
  hasNotoc: boolean
}

interface LoadPlan {
  flight: { id: string; flightNo: string; aircraftTypeCode: string; uldPositions: number }
  assignments: Array<{ id: string; uld: { code: string; type: string }; position: string | null; pieces: number; weightKg: number; buildUpStatus: string; awb?: { number: string } | null }>
  availableUlds: Array<{ id: string; code: string; type: string; maxGrossWeightKg: number; tareWeightKg: number }>
  unassignedAwbs: Array<{ awbId: string; awbNumber: string; pieces: number; grossWeightKg: number }>
  weightBalance: { ok: boolean; payloadUtilizationPct: number; volumeUtilizationPct: number; warnings: string[] }
}

/** manifest endpoint summary block (kept beside the teletext for the chips row) */
interface ManifestSummary { text: string; totalPieces: number; totalGrossWeightKg: number; totalUlds: number; dgrItems: number }
/** NOTOC endpoint summary block */
interface NotocSummary { text: string; totalItems: number }

const FLIGHT_STATUSES = ['SCHEDULED', 'BOARDING', 'DEPARTED', 'ARRIVED', 'CLOSED']
const NEXT_BUILD_STATUS: Record<string, 'BUILT' | 'LOADED'> = { PLANNED: 'BUILT', BUILT: 'LOADED' }

const SAMPLE_SSIM = `SSM
1SSIM
2SSM F 01JAN2631DEC26 1234567 SQX301 LHEKHI B738 Y 0630 0755
/FEEDER SERVICE
2SSM F 01JAN2631DEC26 135 SQX501 LHEFRA B77F Y 0245 0730
/WIDE-BODY FREIGHTER`

interface SsimImportResult {
  format: string
  filename: string | null
  window: { from: string; to: string; source: string }
  schedulesCreated: number
  schedulesUpdated: number
  flightsCreated: number
  advisoriesApplied: number
  availabilityBlocks: number
  duplicates: number
  errors: string[]
  stats: { legs: number; uniqueFlights: number; stations: number; aircraftTypes: string[] } | null
}

const MAX_SSIM_BYTES = 20 * 1024 * 1024

function authHeaders(): Record<string, string> {
  const user = loadUser()
  const h: Record<string, string> = {}
  if (user) {
    h['x-user-role'] = user.role
    h['x-username'] = user.username
    if (user.station) h['x-station'] = user.station
    if (user.participantId) h['x-participant-id'] = user.participantId
  }
  return h
}

export function Flights({ user, refreshToken, onChanged }: { user: DemoUser; refreshToken: number; onChanged: () => void }) {
  const { toast } = useToast()
  // global time display (user spec: base station / local station / UTC) ·
  // the origin/destination split means each leg renders its own side's time
  const fmtT = useTimeDisplay(user.station)
  const [flights, setFlights] = useState<FlightRow[]>([])
  const [ssimOpen, setSsimOpen] = useState(false)
  const [ssimText, setSsimText] = useState(SAMPLE_SSIM)
  const [importing, setImporting] = useState(false)
  const [importResult, setImportResult] = useState<SsimImportResult | null>(null)
  // file-upload tab state
  const [ssimFile, setSsimFile] = useState<File | null>(null)
  const [dragOver, setDragOver] = useState(false)
  // ftp tab state
  const [ftpUrl, setFtpUrl] = useState('ftp://')
  // optional explicit materialization window (default: FULL file span)
  const [limitWindow, setLimitWindow] = useState(false)
  const [winFrom, setWinFrom] = useState('')
  const [winTo, setWinTo] = useState('')
  const [exporting, setExporting] = useState(false)
  const [detailId, setDetailId] = useState<string | null>(null)
  const [manifest, setManifest] = useState<string | null>(null)
  const [notoc, setNotoc] = useState<string | null>(null)
  const [manifestData, setManifestData] = useState<ManifestSummary | null>(null)
  const [notocData, setNotocData] = useState<NotocSummary | null>(null)
  // flight-list filters (ops complaint: list cramped at 40vh with no search)
  const [flightSearch, setFlightSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState('ALL')
  // pre-manifest AWB search inside the detail workspace
  const [preSearch, setPreSearch] = useState('')
  const [loadPlan, setLoadPlan] = useState<LoadPlan | null>(null)
  const [assignForm, setAssignForm] = useState({ uldId: '', awbId: '', position: '', pieces: '1', weightKg: '' })
  const [busy, setBusy] = useState(false)
  const [ssimTab, setSsimTab] = useState<'file' | 'ftp' | 'paste'>('file')

  // --- CargoSpot-style flight edit lock ------------------------------
  const flightLock = useEditLock(user)
  const [flightEditing, setFlightEditing] = useState(false)
  const [flightForm, setFlightForm] = useState({ status: 'SCHEDULED', std: '', sta: '' })

  const startFlightEdit = async () => {
    if (!detailId) return
    const got = await flightLock.acquire('FLIGHT', detailId)
    if (got && flight) {
      setFlightForm({
        status: flight.status,
        std: new Date(flight.std).toISOString().slice(0, 16),
        sta: new Date(flight.sta).toISOString().slice(0, 16),
      })
      setFlightEditing(true)
    }
  }

  const saveFlightEdit = async () => {
    if (!detailId) return
    setBusy(true)
    try {
      await api(`/api/flights/${detailId}`, {
        method: 'PATCH',
        body: {
          status: flightForm.status,
          ...(flightForm.std ? { std: new Date(flightForm.std).toISOString() } : {}),
          ...(flightForm.sta ? { sta: new Date(flightForm.sta).toISOString() } : {}),
        },
        user,
      })
      toast({ title: 'Flight updated', description: 'Change is in the audit trail' })
      setFlightEditing(false)
      await flightLock.release()
      onChanged()
      load()
    } catch (e) {
      toast({ title: 'Flight update failed', description: (e as Error).message, variant: 'destructive' })
    } finally {
      setBusy(false)
    }
  }

  const cancelFlightEdit = async () => {
    setFlightEditing(false)
    await flightLock.release()
  }

  const load = useCallback(async () => {
    try {
      const f = await api<{ flights: FlightRow[] }>('/api/flights')
      setFlights(f.flights)
    } catch (e) {
      toast({ title: 'Load failed', description: (e as Error).message, variant: 'destructive' })
    }
  }, [toast])

  useEffect(() => {
    load()
  }, [load, refreshToken])

  const openDetail = async (id: string) => {
    setDetailId(id)
    setManifest(null)
    setNotoc(null)
    setManifestData(null)
    setNotocData(null)
    setPreSearch('')
    setLoadPlan(null)
    try {
      const lp = await api<LoadPlan>(`/api/flights/${id}/loadplan`)
      setLoadPlan(lp)
    } catch (e) {
      toast({ title: 'Load plan failed', description: (e as Error).message, variant: 'destructive' })
    }
  }

  const pickFile = (f: File | null | undefined) => {
    if (!f) return
    if (f.size > MAX_SSIM_BYTES) {
      toast({ title: 'File too large', description: `${(f.size / 1024 / 1024).toFixed(1)} MB · the limit is 20 MB`, variant: 'destructive' })
      return
    }
    setSsimFile(f)
    setImportResult(null)
  }

  const windowParams = (): [string, string] | null => {
    if (!limitWindow) return null
    if (!winFrom || !winTo) {
      toast({ title: 'Window incomplete', description: 'Set both dates or untick the custom window', variant: 'destructive' })
      return null
    }
    return [new Date(winFrom).toISOString(), new Date(winTo).toISOString()]
  }

  const importSsim = async () => {
    setImporting(true)
    setImportResult(null)
    try {
      const win = windowParams()
      if (limitWindow && !win) return
      let r: SsimImportResult
      if (ssimFile) {
        // file upload · multipart/form-data (browser sets the boundary)
        const fd = new FormData()
        fd.append('file', ssimFile)
        if (win) { fd.append('fromDate', win[0]); fd.append('toDate', win[1]) }
        const res = await fetch('/api/flights/import-ssim', { method: 'POST', headers: authHeaders(), body: fd })
        const data = await res.json()
        if (!res.ok) throw new Error((data as { error?: string }).error || `Upload failed (${res.status})`)
        r = data as SsimImportResult
      } else if (ssimTab === 'ftp') {
        if (!/^ftp:\/\//i.test(ftpUrl.trim())) throw new Error('Enter an ftp:// URL · e.g. ftp://user:pass@ftp.skycargo.example/out/W26.txt')
        r = await api<SsimImportResult>('/api/flights/import-ssim', { method: 'POST', body: { url: ftpUrl.trim() }, user })
      } else {
        if (ssimText.trim().length < 10) throw new Error('Paste an SSM/ASM message first')
        r = await api<SsimImportResult>('/api/flights/import-ssim', { method: 'POST', body: { content: ssimText }, user })
      }
      setImportResult(r)
      toast({
        title: `SSIM ${r.format} processed · ${r.flightsCreated} flights created`,
        description: `${r.schedulesCreated} schedules new, ${r.schedulesUpdated} updated, ${r.availabilityBlocks} availability blocks skipped${r.errors.length ? `, ${r.errors.length} errors` : ''}`,
      })
      onChanged()
      load()
    } catch (e) {
      toast({ title: 'SSIM import failed', description: (e as Error).message, variant: 'destructive' })
    } finally {
      setImporting(false)
    }
  }

  const exportSsim = async (mode: 'schedules' | 'flights') => {
    setExporting(true)
    try {
      const res = await fetch(`/api/flights/export-ssim?mode=${mode}`, { headers: authHeaders() })
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string }
        throw new Error(data.error || `Export failed (${res.status})`)
      }
      const blob = await res.blob()
      const cd = res.headers.get('content-disposition') ?? ''
      const m = cd.match(/filename="([^"]+)"/)
      const a = document.createElement('a')
      a.href = URL.createObjectURL(blob)
      a.download = m?.[1] ?? `SSIM_${mode}.txt`
      document.body.appendChild(a)
      a.click()
      a.remove()
      URL.revokeObjectURL(a.href)
      toast({ title: 'SSIM exported', description: a.download })
    } catch (e) {
      toast({ title: 'SSIM export failed', description: (e as Error).message, variant: 'destructive' })
    } finally {
      setExporting(false)
    }
  }

  const buildManifest = async (persist: boolean) => {
    if (!detailId) return
    try {
      const r = await api<{ manifest: ManifestSummary }>(`/api/flights/${detailId}/manifest${persist ? '?persist=1' : ''}`)
      setManifest(r.manifest.text)
      setManifestData(r.manifest)
      if (persist) toast({ title: 'Manifest stored', description: `${r.manifest.totalPieces} pcs / ${r.manifest.totalGrossWeightKg} kg / ${r.manifest.totalUlds} ULDs` })
    } catch (e) {
      toast({ title: 'Manifest failed', description: (e as Error).message, variant: 'destructive' })
    }
  }

  const genNotoc = async () => {
    if (!detailId) return
    try {
      const r = await api<{ document: NotocSummary }>(`/api/flights/${detailId}/notoc`, { method: 'POST' })
      setNotoc(r.document.text)
      setNotocData(r.document)
      toast({ title: r.document.totalItems > 0 ? `NOTOC generated (${r.document.totalItems} DGR items)` : 'NOTOC generated · no DGR on flight' })
    } catch (e) {
      toast({ title: 'NOTOC failed', description: (e as Error).message, variant: 'destructive' })
    }
  }

  const assignUld = async () => {
    if (!detailId || !loadPlan) return
    setBusy(true)
    try {
      const awb = loadPlan.unassignedAwbs.find((a) => a.awbId === assignForm.awbId)
      await api(`/api/flights/${detailId}/loadplan`, {
        method: 'POST',
        body: {
          uldId: assignForm.uldId,
          awbId: assignForm.awbId || null,
          position: assignForm.position || null,
          pieces: Number(assignForm.pieces) || awb?.pieces || 1,
          weightKg: Number(assignForm.weightKg) || awb?.grossWeightKg || 1,
        },
        user,
      })
      toast({ title: 'ULD assigned' })
      setAssignForm({ uldId: '', awbId: '', position: '', pieces: '1', weightKg: '' })
      await openDetail(detailId)
      onChanged()
    } catch (e) {
      toast({ title: 'Assignment failed', description: (e as Error).message, variant: 'destructive' })
    } finally {
      setBusy(false)
    }
  }

  const flight = flights.find((f) => f.id === detailId)

  // --- full-width workspace helpers (replaces the old cramped dialog) ---
  const closeDetail = async () => {
    if (flightEditing) {
      setFlightEditing(false)
      await flightLock.release()
    }
    setDetailId(null)
  }

  const advanceBuildUp = async (assignmentId: string, uldCode: string, current: string) => {
    const next = NEXT_BUILD_STATUS[current]
    if (!next || !detailId) return
    setBusy(true)
    try {
      await api(`/api/flights/${detailId}/loadplan`, {
        method: 'PATCH',
        body: { assignmentId, buildUpStatus: next },
        user,
      })
      toast({ title: `${uldCode} → ${next}` })
      await openDetail(detailId)
      onChanged()
    } catch (e) {
      toast({ title: 'Build-up update failed', description: (e as Error).message, variant: 'destructive' })
    } finally {
      setBusy(false)
    }
  }

  const unassignUld = async (assignmentId: string, uldCode: string) => {
    if (!detailId) return
    setBusy(true)
    try {
      await api(`/api/flights/${detailId}/loadplan`, {
        method: 'DELETE',
        body: { assignmentId },
        user,
      })
      toast({ title: `ULD ${uldCode} unassigned`, description: 'Returned to the available pool' })
      await openDetail(detailId)
      onChanged()
    } catch (e) {
      toast({ title: 'Unassign failed', description: (e as Error).message, variant: 'destructive' })
    } finally {
      setBusy(false)
    }
  }

  const copyToClipboard = async (label: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text)
      toast({ title: `${label} copied to clipboard` })
    } catch {
      toast({ title: 'Clipboard blocked by browser', description: 'Select the text and copy manually', variant: 'destructive' })
    }
  }

  const downloadTxt = (filename: string, text: string) => {
    const blob = new Blob([text], { type: 'text/plain' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = filename
    document.body.appendChild(a)
    a.click()
    a.remove()
    URL.revokeObjectURL(a.href)
    toast({ title: 'Downloaded', description: filename })
  }

  // --- pre-manifest derived numbers (stat strip + AWB board) ---
  const assignments = loadPlan?.assignments ?? []
  const looseAwbs = loadPlan?.unassignedAwbs ?? []
  const totalPcs = assignments.reduce((s, a) => s + a.pieces, 0)
  const totalKg = assignments.reduce((s, a) => s + a.weightKg, 0)
  const uniqueUlds = new Set(assignments.map((a) => a.uld.code)).size
  const canManageLoad = can(user.role, 'uld.manage') && detailId != null

  const preMatches = (s: string) => {
    const q = preSearch.trim().toLowerCase()
    if (!q) return true
    return s.toLowerCase().includes(q)
  }
  const filteredAssignments = assignments.filter((a) => preMatches(`${a.uld.code} ${a.position ?? ''} ${a.awb?.number ?? ''}`))
  const filteredLoose = looseAwbs.filter((a) => preMatches(a.awbNumber))

  /** client-composed pre-manifest summary (copy/download option on the board) */
  const buildPreManifestText = () => {
    if (!flight) return ''
    const head = [
      `PRE-MANIFEST · ${flight.flightNo} ${flight.origin}-${flight.destination}`,
      `STD ${fmtT.fmt(flight.std, flight.origin, 'dt')} · ${flight.aircraftTypeCode} · status ${flight.status}`,
      `Built up: ${uniqueUlds} ULDs · ${totalPcs} pcs · ${Math.round(totalKg).toLocaleString()} kg`,
      ''.padEnd(72, '-'),
    ]
    const rows = filteredAssignments.map((a) =>
      `${a.uld.code.padEnd(10)}@${(a.position ?? 'loose').padEnd(8)}${(a.awb?.number ?? '').padEnd(16)}${String(a.pieces).padStart(4)} pcs ${String(Math.round(a.weightKg)).padStart(7)} kg  ${a.buildUpStatus}`,
    )
    const looseHead = filteredLoose.length > 0
      ? ['', ''.padEnd(72, '-'), `NOT BUILT UP (${filteredLoose.length} AWBs):`]
      : ['', 'No loose AWBs · everything is built up.']
    const looseRows = filteredLoose.map((a) =>
      `${'(LOOSE)'.padEnd(10)}${'—'.padEnd(9)}${a.awbNumber.padEnd(16)}${String(a.pieces).padStart(4)} pcs ${String(Math.round(a.grossWeightKg)).padStart(7)} kg`,
    )
    return [...head, ...rows, ...looseHead, ...looseRows].join('\n')
  }

  const filteredFlights = flights.filter((f) =>
    (statusFilter === 'ALL' || f.status === statusFilter) &&
    (flightSearch.trim() === '' ||
      `${f.flightNo} ${f.origin} ${f.destination} ${f.aircraftTypeCode}`.toLowerCase().includes(flightSearch.trim().toLowerCase())),
  )

  return (
    <div className="space-y-4">
      {detailId && flight ? (
        <>
          {/* ============ FULL-WIDTH FLIGHT WORKSPACE ============
              LAYOUT FIX (ops feedback): the flight used to open in a 768px
              modal ("itni sari jaga hy lakin congested sa open hota hy") —
              now the whole content column (1400-3200px) belongs to the
              flight, with an inline back-to-list button instead of a modal. */}
          <div className="flex flex-wrap items-center gap-3 rounded-xl border bg-card p-4 shadow-sm">
            <Button variant="outline" size="sm" onClick={() => void closeDetail()}>
              <ArrowLeft className="h-4 w-4 mr-1" /> Flight list
            </Button>
            <div className="h-9 w-px bg-border" aria-hidden />
            <div className="min-w-0">
              <p className="truncate font-mono text-lg font-bold leading-tight">
                {flight.flightNo} <span className="text-muted-foreground">{flight.origin} → {flight.destination}</span>
              </p>
              <p className="text-xs text-muted-foreground">STD {fmtT.fmt(flight.std, flight.origin, 'dt')} · STA {fmtT.fmt(flight.sta, flight.destination, 'dt')} · {fmtT.offsetTag(flight.std, flight.origin)} · {flight.aircraftTypeCode} · payload {flight.maxPayloadKg.toLocaleString()} kg</p>
            </div>
            <div className="ml-auto flex flex-wrap items-center gap-2">
              <TagBadge label={flight.status} />
              {flight.dgrCount > 0 && <DgrBadge />}
              <FlightPrintMenu flightId={flight.id} />
            </div>
          </div>

          {/* edit-lock area · CargoSpot-style single writer on the record */}
          <div className="space-y-2">
            {flightLock.state === 'held' && flightEditing && <LockHeldBanner />}
            {flightLock.state === 'conflict' && !flightEditing && <LockConflictBanner holder={flightLock.holder} isAdmin={user.role === 'ADMIN'} />}
            {flightLock.state === 'lost' && flightEditing && <LockLostBanner />}
            {!flightEditing && (user.role === 'ADMIN' || user.role === 'AIRLINE_STAFF') && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-card px-4 py-2.5">
                <p className="text-xs text-muted-foreground">Status: <b className="text-foreground">{flight.status}</b> · single-editor lock applies to schedule &amp; status edits</p>
                <Button size="sm" variant="outline" onClick={startFlightEdit} disabled={flightLock.state === 'acquiring'}>
                  {flightLock.state === 'acquiring' ? 'Acquiring lock…' : 'Edit flight (locks record)'}
                </Button>
              </div>
            )}
            {flightEditing && (
              <div className="grid gap-3 rounded-lg border bg-card p-4 sm:grid-cols-2 xl:grid-cols-4">
                <div className="space-y-1.5"><Label className="text-xs">Status</Label>
                  <Select value={flightForm.status} onValueChange={(v) => setFlightForm({ ...flightForm, status: v })}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>{FLIGHT_STATUSES.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}</SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5"><Label className="text-xs">STD</Label><Input type="datetime-local" value={flightForm.std} onChange={(e) => setFlightForm({ ...flightForm, std: e.target.value })} /></div>
                <div className="space-y-1.5"><Label className="text-xs">STA</Label><Input type="datetime-local" value={flightForm.sta} onChange={(e) => setFlightForm({ ...flightForm, sta: e.target.value })} /></div>
                <div className="flex items-end gap-2">
                  <Button variant="outline" onClick={cancelFlightEdit} disabled={busy}>Release</Button>
                  <Button onClick={saveFlightEdit} disabled={busy}>{busy ? 'Saving…' : 'Save'}</Button>
                </div>
              </div>
            )}
          </div>

          {/* flight stat strip · payload / volume / build-up snapshot */}
          {loadPlan && (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-5">
              <div className="rounded-lg border bg-card p-3.5">
                <p className="text-[11px] uppercase tracking-wide text-muted-foreground">Payload</p>
                <p className={`text-lg font-bold ${loadPlan.weightBalance.payloadUtilizationPct > 100 ? 'text-red-600' : ''}`}>{loadPlan.weightBalance.payloadUtilizationPct}%</p>
                <Progress value={Math.min(100, loadPlan.weightBalance.payloadUtilizationPct)} className="mt-1.5 h-1.5" />
                <p className="mt-1 text-[10.5px] text-muted-foreground">{Math.round(totalKg).toLocaleString()} / {flight.maxPayloadKg.toLocaleString()} kg</p>
              </div>
              <div className="rounded-lg border bg-card p-3.5">
                <p className="text-[11px] uppercase tracking-wide text-muted-foreground">Volume</p>
                <p className="text-lg font-bold">{loadPlan.weightBalance.volumeUtilizationPct}%</p>
                <Progress value={Math.min(100, loadPlan.weightBalance.volumeUtilizationPct)} className="mt-1.5 h-1.5" />
                <p className="mt-1 text-[10.5px] text-muted-foreground">{loadPlan.flight.uldPositions} deck positions</p>
              </div>
              <div className="rounded-lg border bg-card p-3.5">
                <p className="text-[11px] uppercase tracking-wide text-muted-foreground">Built up</p>
                <p className="text-lg font-bold">{uniqueUlds} <span className="text-xs font-normal text-muted-foreground">ULDs</span></p>
                <p className="mt-1 text-[10.5px] text-muted-foreground">{totalPcs} pcs · {Math.round(totalKg).toLocaleString()} kg</p>
              </div>
              <div className="rounded-lg border bg-card p-3.5">
                <p className="text-[11px] uppercase tracking-wide text-muted-foreground">Loose AWBs</p>
                <p className={`text-lg font-bold ${looseAwbs.length > 0 ? 'text-amber-600' : 'text-emerald-600'}`}>{looseAwbs.length}</p>
                <p className="mt-1 text-[10.5px] text-muted-foreground">{looseAwbs.length > 0 ? 'awaiting build-up' : 'everything built up'}</p>
              </div>
              <div className="rounded-lg border bg-card p-3.5">
                <p className="text-[11px] uppercase tracking-wide text-muted-foreground">Dangerous goods</p>
                <p className={`text-lg font-bold ${flight.dgrCount > 0 ? 'text-red-600' : ''}`}>{flight.dgrCount}</p>
                <p className="mt-1 text-[10.5px] text-muted-foreground">{flight.dgrCount > 0 ? 'NOTOC required' : 'no DGR manifested'}</p>
              </div>
            </div>
          )}

          {/* the four ops documents · Pre-Manifest | Manifest | ULD | NOTOC */}
          <Tabs defaultValue="premanifest" className="space-y-4">
            <TabsList className="h-auto flex-wrap">
              <TabsTrigger value="premanifest"><ClipboardList className="mr-1 h-3.5 w-3.5" /> Pre-Manifest</TabsTrigger>
              <TabsTrigger value="manifest"><ScrollText className="mr-1 h-3.5 w-3.5" /> Manifest</TabsTrigger>
              <TabsTrigger value="ulds"><Forklift className="mr-1 h-3.5 w-3.5" /> ULD Load Plan</TabsTrigger>
              <TabsTrigger value="notoc"><ShieldAlert className="mr-1 h-3.5 w-3.5" /> NOTOC</TabsTrigger>
            </TabsList>

            {/* ---------- PRE-MANIFEST · AWB-centric pre-departure board ---------- */}
            <TabsContent value="premanifest" className="space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search className="absolute left-2 top-2.5 h-4 w-4 text-muted-foreground" />
                  <Input value={preSearch} onChange={(e) => setPreSearch(e.target.value)} placeholder="Search AWB / ULD / position" className="pl-8 w-64" />
                </div>
                <p className="text-xs text-muted-foreground">{uniqueUlds} ULDs · {totalPcs} pcs · {Math.round(totalKg).toLocaleString()} kg built · {looseAwbs.length} loose</p>
                <div className="ml-auto flex gap-2">
                  <Button size="sm" variant="outline" onClick={() => void copyToClipboard('Pre-manifest', buildPreManifestText())} disabled={!flight}>
                    <Copy className="h-3.5 w-3.5 mr-1" /> Copy
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => downloadTxt(`${flight?.flightNo ?? 'FLIGHT'}_PREMANIFEST.txt`, buildPreManifestText())} disabled={!flight}>
                    <Download className="h-3.5 w-3.5 mr-1" /> Download .txt
                  </Button>
                </div>
              </div>
              <Card>
                <CardContent className="p-0">
                  <div className="max-h-[46vh] overflow-auto scroll-thin">
                    <Table>
                      <TableHeader className="sticky top-0 bg-card z-10">
                        <TableRow>
                          <TableHead>AWB</TableHead>
                          <TableHead>ULD @ position</TableHead>
                          <TableHead className="text-right">PCS</TableHead>
                          <TableHead className="text-right">Gross kg</TableHead>
                          <TableHead>Build-up</TableHead>
                          <TableHead className="text-right">Actions</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {filteredAssignments.length === 0 && filteredLoose.length === 0 && (
                          <TableRow><TableCell colSpan={6} className="text-center py-8 text-muted-foreground">Nothing built up yet · assign shipments in the ULD Load Plan tab</TableCell></TableRow>
                        )}
                        {filteredAssignments.map((a) => (
                          <TableRow key={a.id}>
                            <TableCell className="font-mono text-xs font-semibold">{a.awb?.number ?? '—'}</TableCell>
                            <TableCell className="font-mono text-xs">{a.uld.code} <span className="text-muted-foreground">@ {a.position ?? 'loose'}</span></TableCell>
                            <TableCell className="text-right text-xs">{a.pieces}</TableCell>
                            <TableCell className="text-right text-xs">{Math.round(a.weightKg).toLocaleString()}</TableCell>
                            <TableCell>
                              <div className="flex items-center gap-1.5">
                                <TagBadge label={a.buildUpStatus} />
                                {canManageLoad && NEXT_BUILD_STATUS[a.buildUpStatus] && flight && ['SCHEDULED', 'BOARDING'].includes(flight.status) && (
                                  <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" disabled={busy} onClick={() => void advanceBuildUp(a.id, a.uld.code, a.buildUpStatus)}>
                                    → {NEXT_BUILD_STATUS[a.buildUpStatus]}
                                  </Button>
                                )}
                              </div>
                            </TableCell>
                            <TableCell className="text-right">
                              {canManageLoad && flight && ['SCHEDULED', 'BOARDING'].includes(flight.status) && (
                                <Button size="sm" variant="outline" className="h-7 px-2 text-xs" disabled={busy} onClick={() => void unassignUld(a.id, a.uld.code)}>
                                  Unassign
                                </Button>
                              )}
                            </TableCell>
                          </TableRow>
                        ))}
                        {filteredLoose.map((a) => (
                          <TableRow key={`loose-${a.awbId}`} className="bg-amber-50/50 dark:bg-amber-950/20">
                            <TableCell className="font-mono text-xs font-semibold">{a.awbNumber}</TableCell>
                            <TableCell className="font-mono text-xs text-amber-700 dark:text-amber-400">(LOOSE) @ —</TableCell>
                            <TableCell className="text-right text-xs">{a.pieces}</TableCell>
                            <TableCell className="text-right text-xs">{Math.round(a.grossWeightKg).toLocaleString()}</TableCell>
                            <TableCell><TagBadge label="NOT BUILT" /></TableCell>
                            <TableCell className="text-right text-[11px] text-muted-foreground">assign in ULD tab</TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                </CardContent>
              </Card>
              <p className="text-[11px] text-muted-foreground">Pre-manifest = every shipment planned on this flight BEFORE departure · amber rows are still loose (not built into a ULD). Build-up advances PLANNED → BUILT → LOADED.</p>
            </TabsContent>

            {/* ---------- MANIFEST ---------- */}
            <TabsContent value="manifest" className="space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <Button size="sm" variant="outline" onClick={() => void buildManifest(false)}>Preview manifest</Button>
                <Button size="sm" onClick={() => void buildManifest(true)}>Generate &amp; store</Button>
                {manifest && (
                  <>
                    <Button size="sm" variant="outline" onClick={() => void copyToClipboard('Manifest', manifest)}><Copy className="h-3.5 w-3.5 mr-1" /> Copy</Button>
                    <Button size="sm" variant="outline" onClick={() => downloadTxt(`${flight?.flightNo ?? 'FLIGHT'}_MANIFEST.txt`, manifest)}><Download className="h-3.5 w-3.5 mr-1" /> Download .txt</Button>
                  </>
                )}
                {manifestData && (
                  <div className="ml-auto flex flex-wrap gap-2 text-xs">
                    <span className="rounded-md border bg-secondary/60 px-2 py-1">{manifestData.totalPieces} pcs</span>
                    <span className="rounded-md border bg-secondary/60 px-2 py-1">{Math.round(manifestData.totalGrossWeightKg).toLocaleString()} kg</span>
                    <span className="rounded-md border bg-secondary/60 px-2 py-1">{manifestData.totalUlds} ULDs</span>
                    <span className={`rounded-md border px-2 py-1 ${manifestData.dgrItems > 0 ? 'border-red-300 bg-red-50 font-semibold text-red-700 dark:bg-red-950/40 dark:text-red-300' : 'bg-secondary/60'}`}>{manifestData.dgrItems} DGR</span>
                  </div>
                )}
              </div>
              {manifest ? (
                <pre className="teletext max-h-[56vh] overflow-auto scroll-thin rounded-lg border bg-secondary/40 p-4 text-xs leading-relaxed">{manifest}</pre>
              ) : (
                <div className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">Preview or generate the IATA C-IMP manifest · stored copy goes to the flight record and print queue.</div>
              )}
            </TabsContent>

            {/* ---------- ULD LOAD PLAN · equipment-centric build-up board ---------- */}
            <TabsContent value="ulds" className="space-y-4">
              {loadPlan && (
                <>
                  {/* weight & balance panel */}
                  <div className="rounded-lg border bg-card p-4">
                    <div className="grid gap-4 sm:grid-cols-2">
                      <div className="space-y-1.5">
                        <div className="flex justify-between text-xs"><span className="text-muted-foreground">Payload utilization</span><span className={`font-semibold ${loadPlan.weightBalance.payloadUtilizationPct > 100 ? 'text-red-600' : ''}`}>{loadPlan.weightBalance.payloadUtilizationPct}%</span></div>
                        <Progress value={Math.min(100, loadPlan.weightBalance.payloadUtilizationPct)} className="h-2" />
                      </div>
                      <div className="space-y-1.5">
                        <div className="flex justify-between text-xs"><span className="text-muted-foreground">Volume utilization</span><span className="font-semibold">{loadPlan.weightBalance.volumeUtilizationPct}%</span></div>
                        <Progress value={Math.min(100, loadPlan.weightBalance.volumeUtilizationPct)} className="h-2" />
                      </div>
                    </div>
                    {loadPlan.weightBalance.warnings.map((w, i) => <p key={i} className="mt-2 font-medium text-red-600">⚠ {w}</p>)}
                    {loadPlan.weightBalance.ok && loadPlan.weightBalance.warnings.length === 0 && <p className="mt-2 text-sm text-emerald-600">Within limits</p>}
                  </div>

                  {/* assignments table */}
                  <Card>
                    <CardContent className="p-0">
                      <div className="max-h-[46vh] overflow-auto scroll-thin">
                        <Table>
                          <TableHeader className="sticky top-0 bg-card z-10">
                            <TableRow>
                              <TableHead>ULD</TableHead>
                              <TableHead>Type</TableHead>
                              <TableHead>Position</TableHead>
                              <TableHead>AWB</TableHead>
                              <TableHead className="text-right">PCS</TableHead>
                              <TableHead className="text-right">kg</TableHead>
                              <TableHead>Build-up</TableHead>
                              <TableHead className="text-right">Actions</TableHead>
                            </TableRow>
                          </TableHeader>
                          <TableBody>
                            {assignments.length === 0 && <TableRow><TableCell colSpan={8} className="text-center py-8 text-muted-foreground">No ULDs assigned · build one below</TableCell></TableRow>}
                            {assignments.map((a) => (
                              <TableRow key={a.id}>
                                <TableCell className="font-mono text-xs font-bold">{a.uld.code}</TableCell>
                                <TableCell className="text-xs text-muted-foreground">{a.uld.type}</TableCell>
                                <TableCell className="font-mono text-xs">{a.position ?? 'loose'}</TableCell>
                                <TableCell className="font-mono text-xs">{a.awb?.number ?? '—'}</TableCell>
                                <TableCell className="text-right text-xs">{a.pieces}</TableCell>
                                <TableCell className="text-right text-xs">{Math.round(a.weightKg).toLocaleString()}</TableCell>
                                <TableCell>
                                  <div className="flex items-center gap-1.5">
                                    <TagBadge label={a.buildUpStatus} />
                                    {canManageLoad && NEXT_BUILD_STATUS[a.buildUpStatus] && flight && ['SCHEDULED', 'BOARDING'].includes(flight.status) && (
                                      <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" disabled={busy} onClick={() => void advanceBuildUp(a.id, a.uld.code, a.buildUpStatus)}>
                                        → {NEXT_BUILD_STATUS[a.buildUpStatus]}
                                      </Button>
                                    )}
                                  </div>
                                </TableCell>
                                <TableCell className="text-right">
                                  {canManageLoad && flight && ['SCHEDULED', 'BOARDING'].includes(flight.status) && (
                                    <Button size="sm" variant="outline" className="h-7 px-2 text-xs" disabled={busy} onClick={() => void unassignUld(a.id, a.uld.code)}>
                                      Unassign
                                    </Button>
                                  )}
                                </TableCell>
                              </TableRow>
                            ))}
                          </TableBody>
                        </Table>
                      </div>
                    </CardContent>
                  </Card>

                  {/* assign shipment form · 3-across on wide screens */}
                  {loadPlan.unassignedAwbs.length > 0 && (
                    <Card className="p-4 space-y-3">
                      <CardTitle className="text-sm">Assign shipment to ULD</CardTitle>
                      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                        <div className="space-y-1.5">
                          <Label className="text-xs">ULD</Label>
                          <Select value={assignForm.uldId} onValueChange={(v) => setAssignForm({ ...assignForm, uldId: v })}>
                            <SelectTrigger><SelectValue placeholder="Select ULD" /></SelectTrigger>
                            <SelectContent>
                              {loadPlan.availableUlds.map((u) => (
                                <SelectItem key={u.id} value={u.id}>{u.code} ({u.type}, max {u.maxGrossWeightKg} kg)</SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </div>
                        <div className="space-y-1.5">
                          <Label className="text-xs">AWB</Label>
                          <Select value={assignForm.awbId} onValueChange={(v) => {
                            const a = loadPlan.unassignedAwbs.find((x) => x.awbId === v)
                            setAssignForm({ ...assignForm, awbId: v, pieces: String(a?.pieces ?? 1), weightKg: String(a?.grossWeightKg ?? '') })
                          }}>
                            <SelectTrigger><SelectValue placeholder="Select AWB" /></SelectTrigger>
                            <SelectContent>
                              {loadPlan.unassignedAwbs.map((a) => (
                                <SelectItem key={a.awbId} value={a.awbId}>{a.awbNumber} ({a.pieces} pcs / {a.grossWeightKg} kg)</SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </div>
                        <div className="space-y-1.5">
                          <Label className="text-xs">Position</Label>
                          <Input value={assignForm.position} onChange={(e) => setAssignForm({ ...assignForm, position: e.target.value.toUpperCase() })} placeholder="1L / 11P..." className={`font-mono ${assignForm.position && !FIELD_RULES.deckPos(assignForm.position).ok ? 'border-red-400' : ''}`} />
                          {assignForm.position.trim() !== '' && !FIELD_RULES.deckPos(assignForm.position).ok && (
                            <p className="flex items-center gap-1 text-[10px] leading-snug text-red-600"><span className="font-semibold">Do it like this:</span> <span className="font-mono">1L</span> · row number + side letter</p>
                          )}
                        </div>
                        <div className="space-y-1.5">
                          <Label className="text-xs">Pieces</Label>
                          <Input type="number" min={1} value={assignForm.pieces} onChange={(e) => setAssignForm({ ...assignForm, pieces: e.target.value })} />
                        </div>
                        <div className="space-y-1.5">
                          <Label className="text-xs">Weight (kg)</Label>
                          <Input type="number" value={assignForm.weightKg} onChange={(e) => setAssignForm({ ...assignForm, weightKg: e.target.value })} className={`${assignForm.weightKg && !FIELD_RULES.weight(assignForm.weightKg).ok ? 'border-red-400' : ''}`} />
                          {assignForm.weightKg.trim() !== '' && !FIELD_RULES.weight(assignForm.weightKg).ok && (
                            <p className="text-[10px] leading-snug text-red-600">Weight must be a positive number, <span className="font-semibold">do it like this:</span> <span className="font-mono">320.5</span></p>
                          )}
                        </div>
                        <div className="flex items-end">
                          <Button onClick={assignUld} disabled={busy || !assignForm.uldId || !assignForm.awbId || (assignForm.position.trim() !== '' && !FIELD_RULES.deckPos(assignForm.position).ok) || (assignForm.weightKg.trim() !== '' && !FIELD_RULES.weight(assignForm.weightKg).ok)}>Assign to load plan</Button>
                        </div>
                      </div>
                    </Card>
                  )}

                  {/* available ULD pool */}
                  {loadPlan.availableUlds.length > 0 && (
                    <p className="text-xs text-muted-foreground">
                      <Boxes className="mr-1 inline h-3.5 w-3.5" />
                      Available ULD pool ({loadPlan.availableUlds.length}): {loadPlan.availableUlds.slice(0, 12).map((u) => u.code).join(', ')}{loadPlan.availableUlds.length > 12 ? ' …' : ''}
                    </p>
                  )}
                </>
              )}
            </TabsContent>

            {/* ---------- NOTOC · dangerous goods declaration ---------- */}
            <TabsContent value="notoc" className="space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <Button size="sm" onClick={() => void genNotoc()}>Generate NOTOC</Button>
                {notoc && (
                  <>
                    <Button size="sm" variant="outline" onClick={() => void copyToClipboard('NOTOC', notoc)}><Copy className="h-3.5 w-3.5 mr-1" /> Copy</Button>
                    <Button size="sm" variant="outline" onClick={() => downloadTxt(`${flight?.flightNo ?? 'FLIGHT'}_NOTOC.txt`, notoc)}><Download className="h-3.5 w-3.5 mr-1" /> Download .txt</Button>
                  </>
                )}
                {flight && flight.dgrCount === 0 && <span className="text-xs text-muted-foreground">No DGR AWBs manifested on this flight</span>}
                {notocData && (
                  <span className={`ml-auto rounded-md border px-2 py-1 text-xs ${notocData.totalItems > 0 ? 'border-red-300 bg-red-50 font-semibold text-red-700 dark:bg-red-950/40 dark:text-red-300' : 'bg-secondary/60'}`}>
                    {notocData.totalItems} DGR item(s)
                  </span>
                )}
              </div>
              {notoc ? (
                <pre className="teletext max-h-[56vh] overflow-auto scroll-thin rounded-lg border bg-secondary/40 p-4 text-xs leading-relaxed">{notoc}</pre>
              ) : (
                <div className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">Generate the NOTOC (Notification to Captain) · lists every dangerous-goods ULD position on this flight.</div>
              )}
            </TabsContent>
          </Tabs>
        </>
      ) : (
        <>
          {/* ============ FLIGHT LIST ============ */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="absolute left-2 top-2.5 h-4 w-4 text-muted-foreground" />
              <Input value={flightSearch} onChange={(e) => setFlightSearch(e.target.value)} placeholder="Search flight / route / aircraft" className="pl-8 w-64" />
            </div>
            <Select value={statusFilter} onValueChange={setStatusFilter}>
              <SelectTrigger className="w-40"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="ALL">All statuses</SelectItem>
                {FLIGHT_STATUSES.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}
              </SelectContent>
            </Select>
            <Button variant="outline" size="icon" onClick={() => load()} title="Refresh"><RefreshCw className="h-4 w-4" /></Button>
            <div className="ml-auto flex flex-wrap items-center gap-2">
        {/* SECURITY FIX (QA-R1): SSIM ingest is airline-staff duty · hidden from agents/GHA */}
        {can(user.role, 'schedule.export') && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" disabled={exporting}>
                <Download className="h-4 w-4 mr-1" /> Export SSIM
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onClick={() => exportSsim('schedules')}>Schedules (planning view)</DropdownMenuItem>
              <DropdownMenuItem onClick={() => exportSsim('flights')}>Materialized flights (rotation view)</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
        {can(user.role, 'schedule.import') && (
        <Dialog open={ssimOpen} onOpenChange={(o) => { setSsimOpen(o); if (!o) setImportResult(null) }}>
          <Button onClick={() => setSsimOpen(true)}><Upload className="h-4 w-4 mr-1" /> Import SSIM</Button>
          <DialogContent className="max-w-4xl max-h-[92vh] overflow-y-auto scroll-thin">
            <DialogHeader><DialogTitle>Import SSIM schedule file</DialogTitle></DialogHeader>
            <Tabs value={ssimTab} onValueChange={(v) => { const t = v as 'file' | 'ftp' | 'paste'; setSsimTab(t); if (t !== 'file') setSsimFile(null) }}>
              <TabsList className="grid grid-cols-3">
                <TabsTrigger value="file"><FileUp className="h-3.5 w-3.5 mr-1" /> Upload file</TabsTrigger>
                <TabsTrigger value="ftp"><Server className="h-3.5 w-3.5 mr-1" /> FTP server</TabsTrigger>
                <TabsTrigger value="paste"><ClipboardPaste className="h-3.5 w-3.5 mr-1" /> Paste</TabsTrigger>
              </TabsList>

              <TabsContent value="file" className="space-y-2">
                <p className="text-xs text-muted-foreground">Upload the SSIM file (.txt) · airline &quot;LOCAL FOR CARGO&quot; 200-char format and standard SSM/ASM are auto-detected.</p>
                <div
                  className={`rounded-lg border-2 border-dashed p-6 text-center cursor-pointer transition-colors ${dragOver ? 'border-primary bg-primary/5' : 'border-muted-foreground/30 hover:border-primary/60'}`}
                  onClick={() => document.getElementById('ssim-file-input')?.click()}
                  onDragOver={(e) => { e.preventDefault(); setDragOver(true) }}
                  onDragLeave={() => setDragOver(false)}
                  onDrop={(e) => { e.preventDefault(); setDragOver(false); pickFile(e.dataTransfer.files?.[0]) }}
                >
                  <input
                    id="ssim-file-input"
                    type="file"
                    accept=".txt,.ssim,.ssm,.asm,.dat,text/plain"
                    className="hidden"
                    onChange={(e) => pickFile(e.target.files?.[0])}
                  />
                  {ssimFile ? (
                    <div className="space-y-1">
                      <CheckCircle2 className="h-8 w-8 mx-auto text-emerald-600" />
                      <p className="text-sm font-medium">{ssimFile.name}</p>
                      <p className="text-xs text-muted-foreground">{(ssimFile.size / 1024).toFixed(1)} KB · click to choose another file</p>
                    </div>
                  ) : (
                    <div className="space-y-1">
                      <Upload className="h-8 w-8 mx-auto text-muted-foreground" />
                      <p className="text-sm font-medium">Drop the SSIM file here or click to browse</p>
                      <p className="text-xs text-muted-foreground">e.g. &quot;SSIM SKYCARGO WINTER SCHEDULE 2026 LOCAL FOR CARGO … .txt&quot; · max 20 MB</p>
                    </div>
                  )}
                </div>
              </TabsContent>

              <TabsContent value="ftp" className="space-y-2">
                <p className="text-xs text-muted-foreground">Fetch the SSIM file directly from the airline&apos;s FTP server (passive mode, binary transfer, 25 s timeout).</p>
                <Input
                  value={ftpUrl}
                  onChange={(e) => setFtpUrl(e.target.value)}
                  placeholder="ftp://user:pass@ftp.airline.com/outbound/W26_SSIM.txt"
                  className="font-mono text-xs"
                />
                <p className="text-[11px] text-muted-foreground">Anonymous login is used when no credentials are given. FTPS is not supported.</p>
              </TabsContent>

              <TabsContent value="paste" className="space-y-2">
                <p className="text-xs text-muted-foreground">Paste a Type-2 SSM/ASM teletype message (secondary option).</p>
                <Textarea value={ssimText} onChange={(e) => setSsimText(e.target.value)} className="font-mono text-xs h-40" />
                <Button variant="outline" size="sm" onClick={() => setSsimText(SAMPLE_SSIM)}>Reset sample</Button>
              </TabsContent>
            </Tabs>

            {/* materialization window · full file span by default, no restrictions */}
            <div className="rounded-md border p-3 space-y-2">
              <div className="flex items-center gap-2">
                <Checkbox id="ssim-limit-window" checked={limitWindow} onCheckedChange={(c) => setLimitWindow(c === true)} />
                <Label htmlFor="ssim-limit-window" className="text-xs cursor-pointer">Limit materialization to a custom window (optional)</Label>
              </div>
              {limitWindow ? (
                <div className="grid grid-cols-2 gap-2">
                  <div className="space-y-1"><Label className="text-[11px]">From</Label><Input type="date" className="h-8" value={winFrom} onChange={(e) => setWinFrom(e.target.value)} /></div>
                  <div className="space-y-1"><Label className="text-[11px]">To</Label><Input type="date" className="h-8" value={winTo} onChange={(e) => setWinTo(e.target.value)} /></div>
                </div>
              ) : (
                <p className="text-[11px] text-muted-foreground">Every operating day of the whole file (full season) is materialized · no date restriction.</p>
              )}
            </div>

            {/* result panel */}
            {importResult && (
              <div className="rounded-md border bg-secondary/40 p-3 text-xs space-y-1">
                <p className="font-semibold flex items-center gap-1"><CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" /> {importResult.format} processed{importResult.filename ? ` · ${importResult.filename}` : ''}</p>
                <div className="grid grid-cols-2 gap-x-4 gap-y-0.5 sm:grid-cols-3">
                  <span>Schedules: <b>{importResult.schedulesCreated}</b> new / {importResult.schedulesUpdated} updated</span>
                  <span>Flights: <b>{importResult.flightsCreated}</b> created</span>
                  <span>Window: {fmtDate(importResult.window.from)} → {fmtDate(importResult.window.to)}</span>
                  {importResult.stats && <span>Legs: {importResult.stats.legs} · {importResult.stats.uniqueFlights} flights · {importResult.stats.stations} stations</span>}
                  <span>Aircraft: {importResult.stats?.aircraftTypes.join(', ') ?? '-'}</span>
                  <span>Availability blocks skipped: {importResult.availabilityBlocks}</span>
                </div>
                {importResult.errors.length > 0 && (
                  <div className="pt-1">
                    <p className="font-medium text-red-600 flex items-center gap-1"><AlertTriangle className="h-3.5 w-3.5" /> {importResult.errors.length} parse errors (first 5):</p>
                    <ul className="list-disc list-inside text-red-600/90">{importResult.errors.slice(0, 5).map((e, i) => <li key={i}>{e}</li>)}</ul>
                  </div>
                )}
              </div>
            )}

            <DialogFooter>
              <Button onClick={importSsim} disabled={importing || (ssimTab === 'file' && !ssimFile)}>
                {importing ? 'Processing…' : ssimTab === 'ftp' ? 'Fetch from FTP & import' : 'Import'}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
        )}
      </div>
          </div>

      <Card>
        <CardContent className="p-0">
          <div className="max-h-[62vh] overflow-auto scroll-thin">
            <Table>
              <TableHeader className="sticky top-0 bg-card z-10">
                <TableRow>
                  <TableHead>Flight</TableHead>
                  <TableHead>STD / STA</TableHead>
                  <TableHead>Acft</TableHead>
                  <TableHead className="w-40">Booked load</TableHead>
                  <TableHead>Docs</TableHead>
                  <TableHead>Status</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {flights.length === 0 && <TableRow><TableCell colSpan={6} className="text-center py-8 text-muted-foreground">No flights · import SSIM to create schedules</TableCell></TableRow>}
                {flights.length > 0 && filteredFlights.length === 0 && <TableRow><TableCell colSpan={6} className="text-center py-8 text-muted-foreground">No flights match the search / status filter</TableCell></TableRow>}
                {filteredFlights.map((f) => (
                  <TableRow key={f.id} className="cursor-pointer" onClick={() => openDetail(f.id)}>
                    <TableCell className="font-mono text-xs font-semibold">
                      {f.flightNo} <span className="text-muted-foreground">{f.origin}-{f.destination}</span>
                      {f.dgrCount > 0 && <DgrBadge />}
                    </TableCell>
                    <TableCell className="text-xs">{fmtT.fmt(f.std, f.origin, 'dt')}<div className="text-[10px] text-muted-foreground">STA {fmtT.fmt(f.sta, f.destination, 'dt')}</div></TableCell>
                    <TableCell className="font-mono text-xs">{f.aircraftTypeCode}</TableCell>
                    <TableCell>
                      <div className="flex items-center gap-2">
                        <Progress value={Math.min(100, f.loadFactorPct)} className="h-2" />
                        <span className={`text-[11px] w-12 text-right ${f.loadFactorPct > 90 ? 'text-red-600 font-semibold' : 'text-muted-foreground'}`}>{f.loadFactorPct}%</span>
                      </div>
                      <p className="text-[10px] text-muted-foreground">{f.bookedWeightKg} / {f.maxPayloadKg} kg · {f.manifestedAwbs} AWB · {f.uldCount} ULD</p>
                    </TableCell>
                    <TableCell className="text-[11px] text-muted-foreground">{f.hasManifest && <span>M ✓</span>} {f.hasNotoc && <span>N ✓</span>}{!f.hasManifest && !f.hasNotoc && <span>-</span>}</TableCell>
                    <TableCell><TagBadge label={f.status} /></TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>
        </>
      )}

      {/* flight detail · superseded by the full-width workspace rendered when detailId is set */}
    </div>
  )
}
