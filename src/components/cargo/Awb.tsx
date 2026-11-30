'use client'

import { useCallback, useEffect, useState } from 'react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useToast } from '@/hooks/use-toast'
import { Progress } from '@/components/ui/progress'
import { Checkbox } from '@/components/ui/checkbox'
import { FileText, PencilLine, RefreshCw, Search, ArrowLeft } from 'lucide-react'
import { StatusBadge, TagBadge, DgrBadge } from './shared'
import { fmtDate, fmtMoney, api, type DemoUser } from './client-api'
import { HelpField, FIELD_RULES } from './field-help'
import { useEditLock } from './useEditLock'
import { LockConflictBanner, LockHeldBanner, LockLostBanner } from './help-ui'
import { AwbPrintMenu } from './PrintDocs'
import { STATUS_DESCRIPTIONS, type ShipmentStatus } from '@/lib/cargo/state-machine'

interface AwbRow {
  id: string
  number: string
  // IATA check digit (serial mod 7) · both list and detail endpoints return
  // the full Prisma row, so this is always present
  checkDigit: number
  origin: string
  destination: string
  pieces: number
  grossWeightKg: number
  chargeableWeightKg: number
  commodityCode: string
  status: string
  totalCharge: number
  currency: string
  paymentTerms: string
  isDgr: boolean
  eAwb: boolean
  ccaCount: number
  agent: { code: string; name: string } | null
  booking: { reference: string; flight?: { flightNo: string; std: string } } | null
  _count: { statusEvents: number; houseAwbs: number; discrepancies: number }
  createdAt: string
}

interface AwbDetail extends AwbRow {
  shipperName: string
  consigneeName: string
  handlingInfo: string
  shipperEmail?: string
  consigneeEmail?: string
  notifyShipper?: boolean
  notifyConsignee?: boolean
  volumetricWeightKg: number
  volumeM3?: number
  weightCharge: number
  valuationCharge: number
  otherChargesDueAgent: number
  otherChargesDueCarrier: number
  // IATA 600a elements (full set, defaults "" in DB)
  issuingCarrierName?: string
  issuingCarrierAddress?: string
  shipperAccountNumber?: string
  shipperTel?: string
  consigneeAccountNumber?: string
  consigneeTel?: string
  agentName?: string
  agentCity?: string
  agentIataCode?: string
  agentAccountNumber?: string
  requestedRouting?: string
  accountingInformation?: string
  routingTo1?: string
  routingBy1?: string
  routingTo2?: string
  routingBy2?: string
  routingAirportOfDest?: string
  chargesCode?: string
  awbFlightNo?: string
  awbFlightDate?: string | null
  executionDate?: string | null
  executionPlace?: string
  shipperSignature?: string
  carrierSignature?: string
  declaredValueCarriage?: number
  declaredValueCustoms?: number
  insuranceValue?: number
  awbLines?: Array<{ id?: string; lineNo: number; pieces: number; grossWeightKg: number; weightCode: string; rateClass: string; chargeableWeightKg: number; ratePerKg: number; total: number; natureOfGoods: string; hsCode?: string; dimensions?: string }>
  otherCharges?: Array<{ id: string; code: string; description?: string; amount: number; dueTo: string; paymentTerms: string }>
  ccas?: Array<{ id: string; ccaNumber: string; reasonCode: string; originalTotal: number; revisedTotal: number; diffAmount: number; currency: string; status: string; createdAt: string }>
  ratingDetails: { appliedRateType?: string; appliedWeightBreak?: number; ratePerKg?: number; ratingUpApplied?: boolean; trace?: string[] } | null
  dgrDetails: { unNumber?: string; properShippingName?: string; hazardClass?: string; packingGroup?: string; pieces?: number } | null
  statusEvents: Array<{ id: string; status: string; station: string; eventTime: string; remarks: string | null }>
  houseAwbs: Array<{ id: string; number: string; pieces: number; grossWeightKg: number; consigneeName: string; status: string }>
  uldAssignments: Array<{ id: string; uld: { code: string }; position: string | null; flight: { flightNo: string } }>
}

const EMPTY_ISSUE = {
  bookingId: '',
  shipperName: '',
  consigneeName: '',
  handlingInfo: '',
  declaredValueCarriage: '0',
  isNeutral: false,
}

const EMPTY_HOUSE = {
  masterAwbNumber: '',
  number: '',
  forwarderCode: '',
  pieces: '1',
  grossWeightKg: '',
  volumeM3: '',
  shipperName: '',
  consigneeName: '',
  commodityDescription: '',
  sendFhl: true,
}

export function AwbModule({ user, refreshToken, onChanged }: { user: DemoUser; refreshToken: number; onChanged: () => void }) {
  const { toast } = useToast()
  const [awbs, setAwbs] = useState<AwbRow[]>([])
  const [pendingBookings, setPendingBookings] = useState<Array<{ id: string; reference: string; origin: string; destination: string; pieces: number; grossWeightKg: number; volumeM3: number; commodityCode: string; participant: { name: string } }>>([])
  const [q, setQ] = useState('')
  const [issueOpen, setIssueOpen] = useState(false)
  const [issueForm, setIssueForm] = useState(EMPTY_ISSUE)
  // MASTER = standard (master) AWB from a confirmed booking · HOUSE = house
  // AWB registered under an existing master (consolidation, FHL to airline)
  const [issueMode, setIssueMode] = useState<'MASTER' | 'HOUSE'>('MASTER')
  const [houseForm, setHouseForm] = useState(EMPTY_HOUSE)
  const [detail, setDetail] = useState<AwbDetail | null>(null)
  const [ccaOpen, setCcaOpen] = useState(false)
  const [ccaReason, setCcaReason] = useState('')
  const [ccaCharge, setCcaCharge] = useState('')
  const [busy, setBusy] = useState(false)

  // --- CargoSpot-style edit lock -------------------------------------
  const lock = useEditLock(user)
  const [editing, setEditing] = useState(false)
  const [editForm, setEditForm] = useState({ shipperName: '', shipperAddress: '', consigneeName: '', consigneeAddress: '', handlingInfo: '', pieces: '0', grossWeightKg: '0', volumeM3: '0', declaredValueCarriage: '0', shipperEmail: '', consigneeEmail: '', notifyShipper: false, notifyConsignee: false })
  const canEditAwb = user.role === 'ADMIN' || user.role === 'AIRLINE_STAFF'

  const startEdit = async () => {
    if (!detail) return
    const got = await lock.acquire('AWB', detail.number)
    if (got) {
      setEditForm({
        shipperName: detail.shipperName ?? '',
        shipperAddress: '',
        consigneeName: detail.consigneeName ?? '',
        consigneeAddress: '',
        handlingInfo: detail.handlingInfo ?? '',
        pieces: String(detail.pieces),
        grossWeightKg: String(detail.grossWeightKg),
        volumeM3: String(detail.volumeM3),
        declaredValueCarriage: '0',
        shipperEmail: detail.shipperEmail ?? '',
        consigneeEmail: detail.consigneeEmail ?? '',
        notifyShipper: detail.notifyShipper ?? false,
        notifyConsignee: detail.notifyConsignee ?? false,
      })
      setEditing(true)
    }
  }

  const saveEdit = async () => {
    if (!detail) return
    setBusy(true)
    try {
      const res = await api<{ awb: AwbDetail; ccaRaised: boolean }>(`/api/awb/${encodeURIComponent(detail.number)}`, {
        method: 'PATCH',
        body: {
          shipperName: editForm.shipperName,
          consigneeName: editForm.consigneeName,
          handlingInfo: editForm.handlingInfo,
          pieces: Number(editForm.pieces) || undefined,
          grossWeightKg: Number(editForm.grossWeightKg) || undefined,
          volumeM3: Number(editForm.volumeM3) || undefined,
          shipperEmail: editForm.shipperEmail.trim(),
          consigneeEmail: editForm.consigneeEmail.trim(),
          notifyShipper: editForm.notifyShipper,
          notifyConsignee: editForm.notifyConsignee,
        },
        user,
      })
      toast({
        title: `AWB ${detail.number} updated`,
        description: res.ccaRaised ? 'Charges changed · a CCA flag was raised automatically' : 'Saved to the audit trail',
      })
      setEditing(false)
      await lock.release()
      await openDetail(detail.number)
      onChanged()
    } catch (e) {
      toast({ title: 'Save failed', description: (e as Error).message, variant: 'destructive' })
    } finally {
      setBusy(false)
    }
  }

  const cancelEdit = async () => {
    setEditing(false)
    await lock.release()
  }

  const load = useCallback(async () => {
    try {
      const [a, b] = await Promise.all([
        api<{ awbs: AwbRow[] }>(`/api/awb${q ? `?q=${encodeURIComponent(q)}` : ''}`),
        api<{ bookings: AwbRow[] & { id: string }[] }>('/api/bookings?status=CONFIRMED'),
      ])
      setAwbs(a.awbs)
      setPendingBookings(
        (b.bookings as unknown as Array<{ id: string; awbId: string | null; reference: string; origin: string; destination: string; pieces: number; grossWeightKg: number; volumeM3: number; commodityCode: string; participant: { name: string } }>)
          .filter((x) => !x.awbId)
          .map((x) => ({ id: x.id, reference: x.reference, origin: x.origin, destination: x.destination, pieces: x.pieces, grossWeightKg: x.grossWeightKg, volumeM3: x.volumeM3, commodityCode: x.commodityCode, participant: x.participant })),
      )
    } catch (e) {
      toast({ title: 'Load failed', description: (e as Error).message, variant: 'destructive' })
    }
  }, [q, toast])

  useEffect(() => {
    load()
  }, [load, refreshToken])

  const openDetail = async (number: string) => {
    try {
      const r = await api<{ awb: AwbDetail }>(`/api/awb/${encodeURIComponent(number)}`)
      setDetail(r.awb)
    } catch (e) {
      toast({ title: 'Detail failed', description: (e as Error).message, variant: 'destructive' })
    }
  }

  const closeDetail = async () => {
    if (editing) {
      setEditing(false)
      await lock.release()
    }
    setDetail(null)
  }

  const issueAwb = async () => {
    setBusy(true)
    try {
      const res = await api<{ awb: { number: string }; rating: { totalCharge: number; appliedRateType: string; ratingUpApplied: boolean; trace: string[] } }>('/api/awb', {
        method: 'POST',
        body: {
          bookingId: issueForm.bookingId || undefined,
          shipperName: issueForm.shipperName,
          consigneeName: issueForm.consigneeName,
          handlingInfo: issueForm.handlingInfo,
          declaredValueCarriage: Number(issueForm.declaredValueCarriage) || 0,
          isNeutral: issueForm.isNeutral,
        },
        user,
      })
      toast({ title: `AWB ${res.awb.number} issued`, description: `Rated ${fmtMoney(res.rating.totalCharge)} · FWB transmitted` })
      setIssueOpen(false)
      setIssueForm(EMPTY_ISSUE)
      onChanged()
      load()
    } catch (e) {
      toast({ title: 'AWB issuance failed', description: (e as Error).message, variant: 'destructive' })
    } finally {
      setBusy(false)
    }
  }

  const issueHouseAwb = async () => {
    setBusy(true)
    try {
      const res = await api<{ house: { number: string; masterAwbId: string }; fhl: string | null }>('/api/house-awbs', {
        method: 'POST',
        body: {
          masterAwbNumber: houseForm.masterAwbNumber,
          number: houseForm.number.trim(),
          forwarderCode: houseForm.forwarderCode.trim() || undefined,
          pieces: Number(houseForm.pieces) || 1,
          grossWeightKg: Number(houseForm.grossWeightKg) || 0,
          volumeM3: Number(houseForm.volumeM3) || 0,
          shipperName: houseForm.shipperName.trim(),
          consigneeName: houseForm.consigneeName.trim(),
          commodityDescription: houseForm.commodityDescription.trim(),
          sendFhl: houseForm.sendFhl,
        },
        user,
      })
      toast({
        title: `House AWB ${res.house.number} registered`,
        description: `Consolidated under master ${houseForm.masterAwbNumber}${houseForm.sendFhl && res.fhl ? ' · FHL message transmitted' : ''}`,
      })
      setIssueOpen(false)
      setIssueMode('MASTER')
      setHouseForm(EMPTY_HOUSE)
      onChanged()
      load()
    } catch (e) {
      toast({ title: 'House AWB registration failed', description: (e as Error).message, variant: 'destructive' })
    } finally {
      setBusy(false)
    }
  }

  const submitCca = async () => {
    if (!detail || !ccaReason) return
    setBusy(true)
    try {
      const res = await api<{ ccaNumber: number }>(`/api/awb/${encodeURIComponent(detail.number)}/cca`, {
        method: 'POST',
        body: {
          reason: ccaReason,
          ...(ccaCharge ? { weightCharge: Number(ccaCharge) } : {}),
        },
        user,
      })
      toast({ title: `CCA #${res.ccaNumber} issued`, description: 'FMA message logged, AWB amended' })
      setCcaOpen(false)
      setCcaReason('')
      setCcaCharge('')
      await openDetail(detail.number)
    } catch (e) {
      toast({ title: 'CCA failed', description: (e as Error).message, variant: 'destructive' })
    } finally {
      setBusy(false)
    }
  }

  const selectedBooking = pendingBookings.find((b) => b.id === issueForm.bookingId)

  return (
    <div className="space-y-4">
      {/* list mode · hidden while the full-width AWB workspace is open */}
      {!detail && (
        <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <div className="relative">
            <Search className="absolute left-2 top-2.5 h-4 w-4 text-muted-foreground" />
            <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search AWB / shipper / consignee" className="pl-8 w-72" />
          </div>
          <Button variant="outline" size="icon" onClick={() => load()} title="Refresh"><RefreshCw className="h-4 w-4" /></Button>
        </div>
        <Dialog open={issueOpen} onOpenChange={(o) => { setIssueOpen(o); if (!o) setIssueMode('MASTER') }}>
          <DialogTrigger asChild>
            <Button><FileText className="h-4 w-4 mr-1" /> Create AWB</Button>
          </DialogTrigger>
          <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto scroll-thin">
            <DialogHeader>
              <DialogTitle>{issueMode === 'MASTER' ? 'Issue Air Waybill (e-AWB)' : 'Create House AWB (consolidation)'}</DialogTitle>
            </DialogHeader>
            {/* MASTER / HOUSE mode switch — both creation flows live in this one dialog */}
            <div className="grid grid-cols-2 gap-2">
              <button onClick={() => setIssueMode('MASTER')}
                className={`rounded-md border px-3 py-2 text-xs font-semibold transition-colors ${issueMode === 'MASTER' ? 'border-primary bg-primary/10 text-primary' : 'text-muted-foreground hover:bg-muted'}`}>
                Master AWB<div className="text-[10px] font-normal opacity-80">airline document · from a booking</div>
              </button>
              <button onClick={() => setIssueMode('HOUSE')}
                className={`rounded-md border px-3 py-2 text-xs font-semibold transition-colors ${issueMode === 'HOUSE' ? 'border-primary bg-primary/10 text-primary' : 'text-muted-foreground hover:bg-muted'}`}>
                House AWB<div className="text-[10px] font-normal opacity-80">forwarder document · under a master</div>
              </button>
            </div>
            {issueMode === 'MASTER' ? (
              <div className="grid gap-3">
                <div className="space-y-1.5">
                  <Label>From confirmed booking *</Label>
                  <Select value={issueForm.bookingId} onValueChange={(v) => setIssueForm({ ...issueForm, bookingId: v })}>
                    <SelectTrigger><SelectValue placeholder="Select booking" /></SelectTrigger>
                    <SelectContent>
                      {pendingBookings.map((b) => (
                        <SelectItem key={b.id} value={b.id}>
                          {b.reference} · {b.origin}-{b.destination} · {b.pieces} pcs / {b.grossWeightKg} kg ({b.participant.name})
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {selectedBooking && (
                    <p className="text-[11px] text-muted-foreground">
                      {selectedBooking.pieces} pcs · {selectedBooking.grossWeightKg} kg · {selectedBooking.volumeM3} m³ · commodity {selectedBooking.commodityCode} · serial will be drawn from AWB stock, FWB sent on issuance.
                    </p>
                  )}
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label>Shipper</Label>
                    <Input value={issueForm.shipperName} onChange={(e) => setIssueForm({ ...issueForm, shipperName: e.target.value })} />
                  </div>
                  <div className="space-y-1.5">
                    <Label>Consignee</Label>
                    <Input value={issueForm.consigneeName} onChange={(e) => setIssueForm({ ...issueForm, consigneeName: e.target.value })} />
                  </div>
                </div>
                <div className="space-y-1.5">
                  <Label>Handling info (box 10/11)</Label>
                  <Input value={issueForm.handlingInfo} onChange={(e) => setIssueForm({ ...issueForm, handlingInfo: e.target.value })} placeholder="e.g. KEEP UPRIGHT / NOTIFY CONSIGNEE" />
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <HelpField label="Declared value for carriage" rule="money" inputMode="decimal" value={issueForm.declaredValueCarriage} onChange={(v) => setIssueForm({ ...issueForm, declaredValueCarriage: v })} placeholder="0" hint="0 = NVD; valuation charge 0.50/100 USD applies" />
                  </div>
                  <label className="flex items-end gap-2 text-sm pb-1">
                    <input type="checkbox" checked={issueForm.isNeutral} onChange={(e) => setIssueForm({ ...issueForm, isNeutral: e.target.checked })} className="accent-emerald-700" />
                    Neutral AWB
                  </label>
                </div>
              </div>
            ) : (
              <div className="grid gap-3">
                <div className="space-y-1.5">
                  <Label>Master AWB *</Label>
                  <Select value={houseForm.masterAwbNumber} onValueChange={(v) => setHouseForm({ ...houseForm, masterAwbNumber: v })}>
                    <SelectTrigger><SelectValue placeholder="Select master AWB to consolidate under" /></SelectTrigger>
                    <SelectContent>
                      {awbs.map((a) => (
                        <SelectItem key={a.id} value={a.number}>
                          {a.number} · {a.origin}-{a.destination} · {a.pieces} pcs{a._count.houseAwbs > 0 ? ` · ${a._count.houseAwbs} house(s)` : ''}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label>House AWB number *</Label>
                    <Input value={houseForm.number} onChange={(e) => setHouseForm({ ...houseForm, number: e.target.value })} placeholder="forwarder's own HAWB no." className="font-mono" />
                  </div>
                  <div className="space-y-1.5">
                    <Label>Forwarder code</Label>
                    <Input value={houseForm.forwarderCode} onChange={(e) => setHouseForm({ ...houseForm, forwarderCode: e.target.value })} placeholder="e.g. FF-XXXX" />
                  </div>
                </div>
                <div className="grid gap-3 sm:grid-cols-3">
                  <div className="space-y-1.5">
                    <Label>Pieces *</Label>
                    <Input inputMode="numeric" value={houseForm.pieces} onChange={(e) => setHouseForm({ ...houseForm, pieces: e.target.value.replace(/[^0-9]/g, '') })} />
                  </div>
                  <div className="space-y-1.5">
                    <Label>Gross weight (kg) *</Label>
                    <Input inputMode="decimal" value={houseForm.grossWeightKg} onChange={(e) => setHouseForm({ ...houseForm, grossWeightKg: e.target.value.replace(/[^0-9.]/g, '') })} />
                  </div>
                  <div className="space-y-1.5">
                    <Label>Volume (m³)</Label>
                    <Input inputMode="decimal" value={houseForm.volumeM3} onChange={(e) => setHouseForm({ ...houseForm, volumeM3: e.target.value.replace(/[^0-9.]/g, '') })} />
                  </div>
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label>Shipper</Label>
                    <Input value={houseForm.shipperName} onChange={(e) => setHouseForm({ ...houseForm, shipperName: e.target.value })} />
                  </div>
                  <div className="space-y-1.5">
                    <Label>Consignee</Label>
                    <Input value={houseForm.consigneeName} onChange={(e) => setHouseForm({ ...houseForm, consigneeName: e.target.value })} />
                  </div>
                </div>
                <div className="space-y-1.5">
                  <Label>Commodity description</Label>
                  <Input value={houseForm.commodityDescription} onChange={(e) => setHouseForm({ ...houseForm, commodityDescription: e.target.value })} placeholder="nature of goods (per house)" />
                </div>
                <label className="flex items-center gap-2 text-sm">
                  <Checkbox checked={houseForm.sendFhl} onCheckedChange={(v) => setHouseForm({ ...houseForm, sendFhl: v === true })} />
                  Send FHL (house manifest) message to the airline
                </label>
                <p className="text-[11px] text-muted-foreground">
                  A house AWB travels inside the master's consolidation · the master keeps its own FWB rating, each house keeps its own shipper/consignee. FHL lists every house on the master for the receiving station.
                </p>
              </div>
            )}
            <DialogFooter>
              <Button variant="outline" onClick={() => setIssueOpen(false)}>Cancel</Button>
              {issueMode === 'MASTER' ? (
                <Button onClick={issueAwb} disabled={busy || !issueForm.bookingId}>{busy ? 'Issuing...' : 'Issue Master AWB'}</Button>
              ) : (
                <Button onClick={issueHouseAwb} disabled={busy || !houseForm.masterAwbNumber || !houseForm.number.trim()}>{busy ? 'Registering...' : 'Register House AWB'}</Button>
              )}
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </div>

      <Card>
        <CardContent className="p-0">
          <div className="max-h-[68vh] overflow-auto scroll-thin">
            <Table>
              <TableHeader className="sticky top-0 bg-card z-10">
                <TableRow>
                  <TableHead>AWB Number</TableHead>
                  <TableHead>Route</TableHead>
                  <TableHead className="text-right">Pieces / CHW</TableHead>
                  <TableHead className="text-right">Total charge</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right">Docs</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {awbs.length === 0 && (
                  <TableRow><TableCell colSpan={6} className="text-center py-8 text-muted-foreground">No AWBs · confirm a booking then issue the AWB</TableCell></TableRow>
                )}
                {awbs.map((a) => (
                  <TableRow key={a.id} className="cursor-pointer" onClick={() => openDetail(a.number)}>
                    <TableCell className="font-mono text-xs font-semibold">{a.number}{a.isDgr && <DgrBadge />}{a.ccaCount > 0 && <span className="ml-1 text-[10px] text-amber-600">CCA×{a.ccaCount}</span>}<div className="text-[10px] text-muted-foreground">{a.agent?.name ?? '-'}</div></TableCell>
                    <TableCell className="font-mono text-xs">{a.origin}-{a.destination}<div className="text-[10px] text-muted-foreground">{a.commodityCode}</div></TableCell>
                    <TableCell className="text-right text-xs">{a.pieces} pcs<div className="text-[10px] text-muted-foreground">{a.chargeableWeightKg} kg chw</div></TableCell>
                    <TableCell className="text-right text-xs">{fmtMoney(a.totalCharge, a.currency)}<div className="text-[10px] text-muted-foreground">{a.paymentTerms.toLowerCase()}</div></TableCell>
                    <TableCell><StatusBadge status={a.status} /></TableCell>
                    <TableCell className="text-right text-[11px] text-muted-foreground">
                      {a.eAwb && 'FWB '}
                      {a._count.houseAwbs > 0 && `FHL×${a._count.houseAwbs} `}
                      {a._count.statusEvents} events
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>
        </>
      )}

      {detail && (
        <>
          {/* ============ FULL-WIDTH AWB WORKSPACE ============
              LAYOUT FIX (ops feedback): the AWB used to open in a 768px
              modal · now the whole content column belongs to the document. */}
          <div className="flex flex-wrap items-center gap-3 rounded-xl border bg-card p-4 shadow-sm">
            <Button variant="outline" size="sm" onClick={() => void closeDetail()}>
              <ArrowLeft className="h-4 w-4 mr-1" /> AWB list
            </Button>
            <div className="h-9 w-px bg-border" aria-hidden />
            <div className="min-w-0">
              <p className="truncate font-mono text-lg font-bold leading-tight">{detail.number}</p>
              <p className="text-xs text-muted-foreground">
                {detail.origin} → {detail.destination} · {detail.pieces} pcs · {detail.grossWeightKg} kg · {detail.commodityCode}
                {detail.booking?.reference ? ` · booking ${detail.booking.reference}` : ''}
                {detail.booking?.flight ? ` · flight ${detail.booking.flight.flightNo}` : ''}
              </p>
            </div>
            <div className="ml-auto flex flex-wrap items-center gap-2">
              <StatusBadge status={detail.status} />
              {detail.isDgr && <DgrBadge />}
              {detail.ccaCount > 0 && <TagBadge label="INVESTIGATING" text={`CCA ×${detail.ccaCount}`} />}
              <AwbPrintMenu awbNumber={detail.number} />
            </div>
          </div>

          <Tabs defaultValue="overview" className="space-y-4">
                <TabsList>
                  <TabsTrigger value="overview">Overview</TabsTrigger>
                  <TabsTrigger value="iata600a">IATA 600a</TabsTrigger>
                  <TabsTrigger value="tracking">Tracking ({detail.statusEvents.length})</TabsTrigger>
                  <TabsTrigger value="rating">Rating</TabsTrigger>
                </TabsList>

                <TabsContent value="overview" className="space-y-3 text-sm">
                  {/* lock banners */}
                  {lock.state === 'held' && editing && <LockHeldBanner until={undefined} />}
                  {lock.state === 'conflict' && !editing && <LockConflictBanner holder={lock.holder} isAdmin={user.role === 'ADMIN'} />}
                  {lock.state === 'lost' && editing && <LockLostBanner />}

                  {!editing && canEditAwb && detail.status !== 'DLV' && detail.status !== 'CAN' && (
                    <div className="flex justify-end">
                      <Button size="sm" variant="outline" onClick={startEdit} disabled={lock.state === 'acquiring'}>
                        <PencilLine className="h-3.5 w-3.5 mr-1" /> {lock.state === 'acquiring' ? 'Acquiring lock…' : 'Edit AWB (locks record)'}
                      </Button>
                    </div>
                  )}

                  {editing ? (
                    <div className="grid gap-3 rounded-md border p-3">
                      <div className="grid gap-3 sm:grid-cols-2">
                        <div className="space-y-1.5"><Label>Shipper</Label><Input value={editForm.shipperName} onChange={(e) => setEditForm({ ...editForm, shipperName: e.target.value })} /></div>
                        <div className="space-y-1.5"><Label>Consignee</Label><Input value={editForm.consigneeName} onChange={(e) => setEditForm({ ...editForm, consigneeName: e.target.value })} /></div>
                        <HelpField label="Pieces" rule="pieces" inputMode="numeric" value={editForm.pieces} onChange={(v) => setEditForm({ ...editForm, pieces: v })} placeholder="4" />
                        <HelpField label="Gross weight (kg)" rule="weight" inputMode="decimal" value={editForm.grossWeightKg} onChange={(v) => setEditForm({ ...editForm, grossWeightKg: v })} placeholder="320" />
                        <HelpField label="Volume (m³)" rule="volume" inputMode="decimal" value={editForm.volumeM3} onChange={(v) => setEditForm({ ...editForm, volumeM3: v })} placeholder="2.4" />
                        <div className="space-y-1.5"><Label>Handling info</Label><Input value={editForm.handlingInfo} onChange={(e) => setEditForm({ ...editForm, handlingInfo: e.target.value })} /></div>
                      </div>
                      <p className="text-[10px] text-muted-foreground">Changing weight/volume re-runs the rating engine · if the total moves, a CCA is raised automatically for billing.</p>
                      <div className="grid gap-3 rounded-md border bg-muted/30 p-3 sm:grid-cols-2">
                        <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground sm:col-span-2">Email notifications · shipper &amp; consignee status mails on every FSU event</p>
                        <div className="space-y-1.5"><Label>Shipper email</Label><Input type="email" value={editForm.shipperEmail} onChange={(e) => setEditForm({ ...editForm, shipperEmail: e.target.value })} placeholder="shipper@company.com" /></div>
                        <div className="space-y-1.5"><Label>Consignee email</Label><Input type="email" value={editForm.consigneeEmail} onChange={(e) => setEditForm({ ...editForm, consigneeEmail: e.target.value })} placeholder="consignee@company.com" /></div>
                        <label className="flex items-center gap-2 text-sm">
                          <Checkbox checked={editForm.notifyShipper} onCheckedChange={(v) => setEditForm({ ...editForm, notifyShipper: v === true })} /> Notify shipper on status change
                        </label>
                        <label className="flex items-center gap-2 text-sm">
                          <Checkbox checked={editForm.notifyConsignee} onCheckedChange={(v) => setEditForm({ ...editForm, notifyConsignee: v === true })} /> Notify consignee on status change
                        </label>
                        <p className="text-[11px] text-muted-foreground sm:col-span-2">Mails land in the Notifications outbox — sent automatically on RCS / DEP / ARR / NFD / DLV events.</p>
                      </div>
                      <div className="flex justify-end gap-2">
                        <Button size="sm" variant="outline" onClick={cancelEdit} disabled={busy}>Release lock & cancel</Button>
                        <Button size="sm" onClick={saveEdit} disabled={busy || !FIELD_RULES.pieces(editForm.pieces).ok || !FIELD_RULES.weight(editForm.grossWeightKg).ok || !FIELD_RULES.volume(editForm.volumeM3).ok}>{busy ? 'Saving…' : 'Save (keeps lock until you close)'}</Button>
                      </div>
                    </div>
                  ) : (
                    <div className="grid gap-3 sm:grid-cols-2">
                      <Card className="p-3">
                        <p className="text-[11px] text-muted-foreground uppercase">Shipper</p>
                        <p className="font-medium">{detail.shipperName || '-'}</p>
                        <p className="text-[11px] text-muted-foreground">Agent: {detail.agent?.name ?? '-'} ({detail.agent?.code ?? '-'})</p>
                      </Card>
                      <Card className="p-3">
                        <p className="text-[11px] text-muted-foreground uppercase">Consignee</p>
                        <p className="font-medium">{detail.consigneeName || '-'}</p>
                        <p className="text-[11px] text-muted-foreground">Booking: {detail.booking?.reference ?? '-'}</p>
                      </Card>
                    </div>
                  )}
                  <div className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
                    <div className="rounded-md border p-2"><p className="text-muted-foreground">Pieces</p><p className="font-semibold">{detail.pieces}</p></div>
                    <div className="rounded-md border p-2"><p className="text-muted-foreground">Gross / Vol</p><p className="font-semibold">{detail.grossWeightKg} kg · {detail.volumeM3} m³</p></div>
                    <div className="rounded-md border p-2"><p className="text-muted-foreground">Chargeable</p><p className="font-semibold">{detail.chargeableWeightKg} kg</p></div>
                    <div className="rounded-md border p-2"><p className="text-muted-foreground">Volumetric</p><p className="font-semibold">{detail.volumetricWeightKg} kg</p></div>
                    <div className="rounded-md border p-2"><p className="text-muted-foreground">Weight charge</p><p className="font-semibold">{fmtMoney(detail.weightCharge, detail.currency)}</p></div>
                    <div className="rounded-md border p-2"><p className="text-muted-foreground">Valuation</p><p className="font-semibold">{fmtMoney(detail.valuationCharge, detail.currency)}</p></div>
                    <div className="rounded-md border p-2"><p className="text-muted-foreground">Other (agent/carrier)</p><p className="font-semibold">{detail.otherChargesDueAgent} / {detail.otherChargesDueCarrier}</p></div>
                    <div className="rounded-md border p-2"><p className="text-muted-foreground">Total ({detail.paymentTerms.toLowerCase()})</p><p className="font-semibold">{fmtMoney(detail.totalCharge, detail.currency)}</p></div>
                  </div>
                  {detail.handlingInfo && <p className="text-xs text-muted-foreground">Handling: {detail.handlingInfo}</p>}
                  {detail.dgrDetails && (
                    <div className="rounded-md border border-red-200 bg-red-50 p-3 text-xs">
                      <p className="font-semibold text-red-800">DGR · {detail.dgrDetails.unNumber} {detail.dgrDetails.properShippingName}</p>
                      <p className="text-red-700">Class {detail.dgrDetails.hazardClass} · PG {detail.dgrDetails.packingGroup} · {detail.dgrDetails.pieces} pcs · NOTOC required at flight level</p>
                    </div>
                  )}
                  {detail.houseAwbs.length > 0 && (
                    <div>
                      <p className="text-[11px] text-muted-foreground uppercase mb-1">House AWBs (consolidation)</p>
                      <div className="space-y-1">
                        {detail.houseAwbs.map((h) => (
                          <div key={h.id} className="flex items-center justify-between rounded-md border px-2 py-1 text-xs">
                            <span className="font-mono">{h.number}</span>
                            <span>{h.pieces} pcs · {h.grossWeightKg} kg</span>
                            <span className="text-muted-foreground">{h.consigneeName}</span>
                            <TagBadge label={h.status} />
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                  {detail.uldAssignments.length > 0 && (
                    <p className="text-xs text-muted-foreground">Loaded: {detail.uldAssignments.map((u) => `${u.uld.code}@${u.position ?? '-'}`).join(', ')}</p>
                  )}
                </TabsContent>

                <TabsContent value="iata600a" className="space-y-2 text-xs">
                  <p className="text-[11px] text-muted-foreground">All data elements per IATA Resolution 600a · box numbers in brackets match the paper AWB. Print the full form from the printer icon above.</p>
                  <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3 xl:grid-cols-4">
                    <div className="rounded-md border p-2"><p className="text-muted-foreground">[1A/1B] AWB Number</p><p className="font-mono font-semibold">{detail.number} <span className="text-[9px] text-muted-foreground">(CD {detail.checkDigit} = serial mod 7)</span></p></div>
                    <div className="rounded-md border p-2"><p className="text-muted-foreground">[1] Airport of Departure</p><p className="font-semibold">{detail.origin}</p></div>
                    <div className="rounded-md border p-2"><p className="text-muted-foreground">[1C] Issuing Carrier</p><p className="font-semibold">{detail.issuingCarrierName || 'SkyCargo Express'}</p></div>
                    <div className="rounded-md border p-2"><p className="text-muted-foreground">[2/3] Shipper + Account</p><p className="font-semibold">{detail.shipperName || '-'}<span className="block text-[10px] text-muted-foreground">Acct: {detail.shipperAccountNumber || '-'}</span></p></div>
                    <div className="rounded-md border p-2"><p className="text-muted-foreground">[4/5] Consignee + Account</p><p className="font-semibold">{detail.consigneeName || '-'}<span className="block text-[10px] text-muted-foreground">Acct: {detail.consigneeAccountNumber || '-'}</span></p></div>
                    <div className="rounded-md border p-2"><p className="text-muted-foreground">[6/7/8] Agent / IATA Code</p><p className="font-semibold">{detail.agentName || detail.agent?.name || '-'}<span className="block text-[10px] text-muted-foreground">IATA: {detail.agentIataCode || '-'} · Acct: {detail.agentAccountNumber || '-'}</span></p></div>
                    <div className="rounded-md border p-2"><p className="text-muted-foreground">[9] Requested Routing</p><p className="font-semibold">{detail.requestedRouting || 'Direct'}</p></div>
                    <div className="rounded-md border p-2"><p className="text-muted-foreground">[10] Accounting Information</p><p className="font-semibold">{detail.accountingInformation || '-'}</p></div>
                    <div className="rounded-md border p-2"><p className="text-muted-foreground">[11A-11F] Routing To/By</p><p className="font-mono font-semibold">{detail.routingTo1 || '-'}/{detail.routingBy1 || '-'} · {detail.routingTo2 || '-'}/{detail.routingBy2 || '-'} → {detail.routingAirportOfDest || detail.destination}</p></div>
                    <div className="rounded-md border p-2"><p className="text-muted-foreground">[12] Currency · [13] Charges Code</p><p className="font-semibold">{detail.currency} · {detail.chargesCode || '-'}</p></div>
                    <div className="rounded-md border p-2"><p className="text-muted-foreground">[14] WT/VAL ({detail.paymentTerms === 'PREPAID' ? 'PPD' : 'COLL'})</p><p className="font-semibold">{detail.weightCharge} + {detail.valuationCharge} valuation</p></div>
                    <div className="rounded-md border p-2"><p className="text-muted-foreground">[15-18] Other Charges</p><p className="font-semibold">Agent {detail.otherChargesDueAgent} · Carrier {detail.otherChargesDueCarrier}</p></div>
                    <div className="rounded-md border p-2"><p className="text-muted-foreground">[20/21] Declared Values</p><p className="font-semibold">{detail.declaredValueCarriage ? detail.declaredValueCarriage : 'NVD'} / {detail.declaredValueCustoms ? detail.declaredValueCustoms : 'NVV'}</p></div>
                    <div className="rounded-md border p-2"><p className="text-muted-foreground">[21A/21B] Flight/Date</p><p className="font-semibold">{detail.awbFlightNo || detail.booking?.flight?.flightNo || '-'} {detail.awbFlightDate ? new Date(detail.awbFlightDate).toISOString().slice(0, 10) : ''}</p></div>
                    <div className="rounded-md border p-2"><p className="text-muted-foreground">[22A-22L] Rating Lines</p><p className="font-semibold">{(detail.awbLines ?? []).length || 1} line(s) · {(detail.awbLines ?? []).map((l) => `${l.pieces}×${l.rateClass}`).join(', ') || `${detail.pieces}×N`}</p></div>
                    <div className="rounded-md border p-2"><p className="text-muted-foreground">[23] Handling / OCI</p><p className="font-semibold">{detail.handlingInfo || '-'}</p></div>
                    <div className="rounded-md border p-2"><p className="text-muted-foreground">[24/25] Insurance</p><p className="font-semibold">{detail.insuranceValue ? detail.insuranceValue : 'NIL'}</p></div>
                    <div className="rounded-md border p-2"><p className="text-muted-foreground">[30] Execution</p><p className="font-semibold">{detail.executionDate ? new Date(detail.executionDate).toISOString().slice(0, 10) : '-'} · {detail.executionPlace || detail.origin}</p></div>
                  </div>
                  {(detail.awbLines ?? []).length > 0 && (
                    <div className="rounded-md border p-2">
                      <p className="mb-1 text-muted-foreground">Box 22 · Nature and Quantity of Goods (rating lines)</p>
                      <div className="space-y-0.5 font-mono text-[10.5px]">
                        {(detail.awbLines ?? []).map((l) => (
                          <p key={l.id ?? l.lineNo}>{String(l.lineNo).padStart(2, '0')} · {l.pieces} pcs · {l.grossWeightKg} kg {l.weightCode} · class {l.rateClass} · CHW {l.chargeableWeightKg} · rate {l.ratePerKg} · total {l.total} · {l.natureOfGoods}{l.hsCode ? ` [HS ${l.hsCode}]` : ''}{l.dimensions ? ` · DIM ${l.dimensions}` : ''}</p>
                        ))}
                      </div>
                    </div>
                  )}
                  <p className="text-[10px] text-muted-foreground">FWB (600a electronic form) is regenerated server-side · GET /api/awb/{detail.number} returns \"fwb600a\".</p>
                </TabsContent>

                <TabsContent value="tracking">
                  <div className="mb-2"><Progress value={trackingPct(detail.status)} className="h-2" /></div>
                  <div className="space-y-1.5">
                    {detail.statusEvents.map((e) => (
                      <div key={e.id} className="flex items-start gap-2 rounded-md border p-2 text-xs">
                        <StatusBadge status={e.status} />
                        <div className="min-w-0 flex-1">
                          <p className="text-muted-foreground">{STATUS_DESCRIPTIONS[e.status as ShipmentStatus] ?? ''}</p>
                          {e.remarks && <p className="truncate">{e.remarks}</p>}
                        </div>
                        <div className="text-right shrink-0"><p className="font-mono">{e.station}</p><p className="text-muted-foreground">{fmtDate(e.eventTime)}</p></div>
                      </div>
                    ))}
                  </div>
                </TabsContent>

                <TabsContent value="rating" className="space-y-2 text-xs">
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                    <div className="rounded-md border p-2"><p className="text-muted-foreground">Applied rate</p><p className="font-mono font-semibold">{detail.ratingDetails?.appliedRateType}{detail.ratingDetails?.appliedWeightBreak ?? ''}</p></div>
                    <div className="rounded-md border p-2"><p className="text-muted-foreground">Rate / kg</p><p className="font-semibold">{detail.ratingDetails?.ratePerKg ?? '-'}</p></div>
                    <div className="rounded-md border p-2"><p className="text-muted-foreground">Rating-up</p><p className="font-semibold">{detail.ratingDetails?.ratingUpApplied ? 'Yes' : 'No'}</p></div>
                    <div className="rounded-md border p-2"><p className="text-muted-foreground">Weight charge</p><p className="font-semibold">{fmtMoney(detail.weightCharge)}</p></div>
                    <div className="rounded-md border p-2"><p className="text-muted-foreground">Total charge</p><p className="font-semibold">{fmtMoney(detail.totalCharge, detail.currency)}</p></div>
                    <div className="rounded-md border p-2"><p className="text-muted-foreground">Payment</p><p className="font-semibold">{detail.paymentTerms}</p></div>
                  </div>
                  <div className="rounded-md bg-secondary/50 p-2 font-mono text-[10px] space-y-0.5">
                    {(detail.ratingDetails?.trace ?? []).map((t, i) => <p key={i}>{t}</p>)}
                  </div>
                  <Button variant="outline" size="sm" onClick={() => setCcaOpen(true)}>Issue CCA (correction advice)</Button>
                </TabsContent>
              </Tabs>
        </>
      )}

      {/* CCA issue dialog · small form, stays a modal (opened from Rating tab) */}
      <Dialog open={ccaOpen} onOpenChange={setCcaOpen}>
        <DialogContent className="max-w-md">
                  <DialogHeader><DialogTitle>CCA · Cargo Correction Advice</DialogTitle></DialogHeader>
                  <div className="space-y-3">
                    <div className="space-y-1.5">
                      <Label>Reason *</Label>
                      <Input value={ccaReason} onChange={(e) => setCcaReason(e.target.value)} placeholder="e.g. Actual weight verified at RCS · 340 kg not 320 kg" />
                    </div>
                    <div className="space-y-1.5">
                      <Label>New weight charge (optional)</Label>
                      <Input type="number" min={0} step="0.01" value={ccaCharge} onChange={(e) => setCcaCharge(e.target.value)} />
                    </div>
                  </div>
                  <DialogFooter>
                    <Button variant="outline" onClick={() => setCcaOpen(false)}>Cancel</Button>
                    <Button onClick={submitCca} disabled={busy || ccaReason.length < 3}>Issue CCA</Button>
                  </DialogFooter>
                </DialogContent>
      </Dialog>
    </div>
  )
}

function trackingPct(status: string): number {
  const map: Record<string, number> = { BKD: 10, FOH: 25, RCS: 40, MAN: 50, DEP: 62, ARR: 74, RCF: 86, NFD: 93, DLV: 100, OFLD: 40, CCA: 40, CAN: 0 }
  return map[status] ?? 0
}
