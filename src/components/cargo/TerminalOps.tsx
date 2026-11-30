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
import { Textarea } from '@/components/ui/textarea'
import { PrintButton } from './PrintDocs'
import { useToast } from '@/hooks/use-toast'
import { RefreshCw, Radio, PackageX, PackageCheck, ScrollText, Container } from 'lucide-react'
import { ImportCheck } from './ImportCheck'
import { StatusBadge, TagBadge } from './shared'
import { fmtDate, fmtMoney, api, type DemoUser } from './client-api'
import { STATUS_DESCRIPTIONS } from '@/lib/cargo/state-machine'

interface AwbLite { number: string; origin: string; destination: string; status: string; pieces: number; consigneeName: string; totalCharge: number; currency: string; paymentTerms: string }
interface Discrepancy { id: string; reference: string; type: string; station: string; piecesAffected: number; description: string; status: string; resolution: string | null; awb: { number: string } | null; flightNo: string | null; createdAt: string }
interface DeliveryOrder { id: string; doNumber: string; consigneeName: string; piecesReleased: number; isPartial: boolean; warehouseCharges: number; chargesCollected: number; status: string; releasedAt: string | null; podName?: string | null; podIdType?: string | null; podIdNumber?: string | null; podVehicle?: string | null; awb: { number: string; destination: string; pieces: number } }
interface Claim { id: string; reference: string; type: string; claimedAmount: number; settledAmount: number | null; status: string; description: string; awb: { number: string } }

export function TerminalOps({ user, refreshToken, onChanged, initialTab = 'status' }: { user: DemoUser; refreshToken: number; onChanged: () => void; initialTab?: string }) {
  const { toast } = useToast()
  // the Operations menu opens this module from "Delivery" as well — the
  // initialTab prop lands the desk straight on that tab (default: status console)
  const [tab, setTab] = useState(initialTab)
  const [awbs, setAwbs] = useState<AwbLite[]>([])
  const [discrepancies, setDiscrepancies] = useState<Discrepancy[]>([])
  const [dos, setDos] = useState<DeliveryOrder[]>([])
  const [claims, setClaims] = useState<Claim[]>([])

  // status console state
  const [selectedAwb, setSelectedAwb] = useState('')
  const [newStatus, setNewStatus] = useState('')
  const [station, setStation] = useState('')
  const [remarks, setRemarks] = useState('')
  const [busy, setBusy] = useState(false)

  // discrepancy dialog
  const [disOpen, setDisOpen] = useState(false)
  const [disForm, setDisForm] = useState({ awbNumber: '', station: 'LHE', type: 'MISSING', piecesAffected: '1', description: '' })

  // delivery dialog
  const [doOpen, setDoOpen] = useState(false)
  const [doForm, setDoForm] = useState({ awbNumber: '', consigneeName: '', piecesReleased: '1', warehouseCharges: '0' })

  const load = useCallback(async () => {
    try {
      const [a, d, o, c] = await Promise.all([
        api<{ awbs: AwbLite[] }>('/api/awb'),
        api<{ discrepancies: Discrepancy[] }>('/api/discrepancies'),
        api<{ deliveryOrders: DeliveryOrder[] }>('/api/delivery-orders'),
        api<{ claims: Claim[] }>('/api/claims'),
      ])
      setAwbs(a.awbs)
      setDiscrepancies(d.discrepancies)
      setDos(o.deliveryOrders)
      setClaims(c.claims)
      if (!selectedAwb && a.awbs.length > 0) {
        setSelectedAwb(a.awbs[0].number)
        setStation(a.awbs[0].origin)
      }
    } catch (e) {
      toast({ title: 'Load failed', description: (e as Error).message, variant: 'destructive' })
    }
  }, [selectedAwb, toast])

  useEffect(() => {
    load()
  }, [load, refreshToken])

  const selected = awbs.find((a) => a.number === selectedAwb)

  const ALLOWED_NEXT: Record<string, string[]> = {
    BKD: ['FOH', 'RCS'], FOH: ['RCS'], RCS: ['MAN', 'OFLD'], MAN: ['DEP', 'OFLD'],
    DEP: ['ARR', 'OFLD'], ARR: ['RCF'], RCF: ['NFD', 'DLV'], NFD: ['DLV'],
    DLV: [], OFLD: ['MAN', 'RCS'], CCA: [], CAN: [],
  }

  const postStatus = async () => {
    if (!selectedAwb || !newStatus || !station) return
    setBusy(true)
    try {
      const r = await api<{ fsuMessage: string }>(`/api/awb/${encodeURIComponent(selectedAwb)}/status`, {
        method: 'POST',
        body: { status: newStatus, station, remarks: remarks || undefined },
        user,
      })
      toast({ title: `${selectedAwb} → ${newStatus}`, description: 'FSU message transmitted' })
      console.log('FSU sent:', r.fsuMessage)
      setNewStatus('')
      setRemarks('')
      onChanged()
      load()
    } catch (e) {
      toast({ title: 'Status update failed', description: (e as Error).message, variant: 'destructive' })
    } finally {
      setBusy(false)
    }
  }

  const createDiscrepancy = async () => {
    setBusy(true)
    try {
      const r = await api<{ discrepancy: Discrepancy }>('/api/discrepancies', {
        method: 'POST',
        body: {
          awbNumber: disForm.awbNumber || undefined,
          station: disForm.station,
          type: disForm.type,
          piecesAffected: Number(disForm.piecesAffected) || 0,
          description: disForm.description,
        },
        user,
      })
      toast({ title: `Discrepancy ${r.discrepancy.reference} logged`, description: 'Ops alert email queued' })
      setDisOpen(false)
      setDisForm({ awbNumber: '', station: 'LHE', type: 'MISSING', piecesAffected: '1', description: '' })
      load()
    } catch (e) {
      toast({ title: 'Failed', description: (e as Error).message, variant: 'destructive' })
    } finally {
      setBusy(false)
    }
  }

  const resolveDiscrepancy = async (id: string, status: string) => {
    try {
      await api('/api/discrepancies', { method: 'PATCH', body: { id, status, resolution: status === 'RESOLVED' ? 'Resolved by ops' : undefined }, user })
      toast({ title: `Discrepancy → ${status}` })
      load()
    } catch (e) {
      toast({ title: 'Failed', description: (e as Error).message, variant: 'destructive' })
    }
  }

  const createDo = async () => {
    setBusy(true)
    try {
      const r = await api<{ deliveryOrder: DeliveryOrder }>('/api/delivery-orders', {
        method: 'POST',
        body: {
          awbNumber: doForm.awbNumber,
          consigneeName: doForm.consigneeName,
          piecesReleased: Number(doForm.piecesReleased),
          warehouseCharges: Number(doForm.warehouseCharges) || 0,
        },
        user,
      })
      toast({ title: `DO ${r.deliveryOrder.doNumber} created`, description: 'Ready for release' })
      setDoOpen(false)
      load()
    } catch (e) {
      toast({ title: 'Failed', description: (e as Error).message, variant: 'destructive' })
    } finally {
      setBusy(false)
    }
  }

  const releaseDo = async (id: string) => {
    // ICHM Chapter 19 · POD capture: who received the freight (name required),
    // ID and vehicle optional but recorded when provided.
    const podName = window.prompt('POD · Receiver name (required):')
    if (podName === null) return
    if (!podName.trim()) {
      toast({ title: 'POD receiver name is required', description: 'ICHM Ch 19 · proof of delivery must identify who took the freight', variant: 'destructive' })
      return
    }
    const podId = window.prompt('POD · ID type & number (optional, e.g. CNIC 42101-...):')
    const podVehicle = window.prompt('POD · Pickup vehicle registration (optional):')
    try {
      const r = await api<{ allPiecesReleased: boolean }>(`/api/delivery-orders/${id}/release`, {
        method: 'POST',
        body: { releasedBy: user.username, pod: { name: podName.trim(), idTypeAndNumber: podId?.trim() || undefined, vehicle: podVehicle?.trim() || undefined } },
        user,
      })
      toast({ title: 'Cargo released', description: r.allPiecesReleased ? 'Final release · AWB marked DLV, FSU sent, POD recorded' : 'Partial release · POD recorded' })
      onChanged()
      load()
    } catch (e) {
      toast({ title: 'Release failed', description: (e as Error).message, variant: 'destructive' })
    }
  }

  const nextOptions = selected ? ALLOWED_NEXT[selected.status] ?? [] : []

  return (
    <Tabs value={tab} onValueChange={setTab} className="space-y-4">
      <div className="flex items-center justify-between">
        <TabsList>
          <TabsTrigger value="status"><Radio className="h-3.5 w-3.5 mr-1" /> Status Console</TabsTrigger>
          {/* Import ULD breakdown · legacy actual-vs-manifested check screen */}
          <TabsTrigger value="import"><Container className="h-3.5 w-3.5 mr-1" /> ULD Breakdown</TabsTrigger>
          <TabsTrigger value="discrepancies"><PackageX className="h-3.5 w-3.5 mr-1" /> Discrepancies</TabsTrigger>
          <TabsTrigger value="delivery"><PackageCheck className="h-3.5 w-3.5 mr-1" /> Delivery</TabsTrigger>
          <TabsTrigger value="claims"><ScrollText className="h-3.5 w-3.5 mr-1" /> Claims</TabsTrigger>
        </TabsList>
        <Button variant="outline" size="icon" onClick={() => load()}><RefreshCw className="h-4 w-4" /></Button>
      </div>

      <TabsContent value="import" className="space-y-4">
        <ImportCheck user={user} />
      </TabsContent>

      <TabsContent value="status" className="space-y-4">
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-sm">Post shipment status (FSU)</CardTitle></CardHeader>
          <CardContent className="grid gap-3 sm:grid-cols-4">
            <div className="space-y-1.5 sm:col-span-2">
              <Label>AWB</Label>
              <Select value={selectedAwb} onValueChange={(v) => {
                setSelectedAwb(v)
                const a = awbs.find((x) => x.number === v)
                setStation(a ? (['ARR', 'RCF', 'NFD', 'DLV'].includes(a.status) ? a.destination : a.origin) : '')
                setNewStatus('')
              }}>
                <SelectTrigger><SelectValue placeholder="Select AWB" /></SelectTrigger>
                <SelectContent>
                  {awbs.map((a) => <SelectItem key={a.number} value={a.number}>{a.number} ({a.origin}-{a.destination}) · {a.status}</SelectItem>)}
                </SelectContent>
              </Select>
              {selected && <p className="text-[11px] text-muted-foreground">{STATUS_DESCRIPTIONS[selected.status as keyof typeof STATUS_DESCRIPTIONS]}</p>}
            </div>
            <div className="space-y-1.5">
              <Label>Next status</Label>
              <Select value={newStatus} onValueChange={setNewStatus} disabled={!selected}>
                <SelectTrigger><SelectValue placeholder={selected ? 'Choose' : 'Pick AWB first'} /></SelectTrigger>
                <SelectContent>
                  {nextOptions.map((s) => <SelectItem key={s} value={s} className="font-mono">{s}</SelectItem>)}
                  {nextOptions.length === 0 && <SelectItem value="__none" disabled>{selected ? 'Terminal state' : '-'}</SelectItem>}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label>Station</Label>
              <Input value={station} onChange={(e) => setStation(e.target.value.toUpperCase())} maxLength={3} className="font-mono uppercase" />
            </div>
            <div className="space-y-1.5 sm:col-span-3">
              <Label>Remarks (optional)</Label>
              <Input value={remarks} onChange={(e) => setRemarks(e.target.value)} placeholder="e.g. ULD AKE12345SQX" />
            </div>
            <div className="flex items-end">
              <Button onClick={postStatus} disabled={busy || !newStatus || !station} className="w-full">Transmit FSU</Button>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-0">
            <div className="max-h-72 overflow-auto scroll-thin">
              <Table>
                <TableHeader className="sticky top-0 bg-card z-10">
                  <TableRow><TableHead>AWB</TableHead><TableHead>Route</TableHead><TableHead>Consignee</TableHead><TableHead>Status</TableHead><TableHead className="text-right">Pieces</TableHead></TableRow>
                </TableHeader>
                <TableBody>
                  {awbs.map((a) => (
                    <TableRow key={a.number} className="cursor-pointer" onClick={() => { setSelectedAwb(a.number); setStation(a.origin); setNewStatus('') }}>
                      <TableCell className="font-mono text-xs">{a.number}</TableCell>
                      <TableCell className="font-mono text-xs">{a.origin}-{a.destination}</TableCell>
                      <TableCell className="text-xs">{a.consigneeName || '-'}</TableCell>
                      <TableCell><StatusBadge status={a.status} /></TableCell>
                      <TableCell className="text-right text-xs">{a.pieces}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </CardContent>
        </Card>
      </TabsContent>

      <TabsContent value="discrepancies" className="space-y-4">
        <div className="flex justify-end">
          <Dialog open={disOpen} onOpenChange={setDisOpen}>
            <DialogTrigger asChild><Button><PackageX className="h-4 w-4 mr-1" /> Log Discrepancy</Button></DialogTrigger>
            <DialogContent className="max-w-md">
              <DialogHeader><DialogTitle>Record discrepancy</DialogTitle></DialogHeader>
              <div className="grid gap-3">
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <Label>Type</Label>
                    <Select value={disForm.type} onValueChange={(v) => setDisForm({ ...disForm, type: v })}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>{['MISSING', 'FOUND', 'DAMAGED', 'OVER', 'SHORT', 'OFFLOAD', 'MISMATCH'].map((t) => <SelectItem key={t} value={t}>{t}</SelectItem>)}</SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-1.5">
                    <Label>Station</Label>
                    <Input value={disForm.station} onChange={(e) => setDisForm({ ...disForm, station: e.target.value.toUpperCase() })} maxLength={3} className="font-mono uppercase" />
                  </div>
                </div>
                <div className="space-y-1.5">
                  <Label>AWB (optional)</Label>
                  <Select value={disForm.awbNumber} onValueChange={(v) => setDisForm({ ...disForm, awbNumber: v })}>
                    <SelectTrigger><SelectValue placeholder="Not AWB-specific" /></SelectTrigger>
                    <SelectContent>{awbs.map((a) => <SelectItem key={a.number} value={a.number}>{a.number}</SelectItem>)}</SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <Label>Pieces affected</Label>
                  <Input type="number" min={0} value={disForm.piecesAffected} onChange={(e) => setDisForm({ ...disForm, piecesAffected: e.target.value })} />
                </div>
                <div className="space-y-1.5">
                  <Label>Description *</Label>
                  <Textarea value={disForm.description} onChange={(e) => setDisForm({ ...disForm, description: e.target.value })} placeholder="What happened, searches done, SPD raised..." />
                </div>
              </div>
              <DialogFooter>
                <Button variant="outline" onClick={() => setDisOpen(false)}>Cancel</Button>
                <Button onClick={createDiscrepancy} disabled={busy || disForm.description.length < 3}>Log</Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </div>
        <Card>
          <CardContent className="p-0">
            <div className="max-h-[60vh] overflow-auto scroll-thin">
              <Table>
                <TableHeader className="sticky top-0 bg-card z-10">
                  <TableRow><TableHead>Ref</TableHead><TableHead>Type</TableHead><TableHead>AWB / Flight</TableHead><TableHead>Description</TableHead><TableHead>Status</TableHead><TableHead className="text-right">Actions</TableHead></TableRow>
                </TableHeader>
                <TableBody>
                  {discrepancies.length === 0 && <TableRow><TableCell colSpan={6} className="text-center py-8 text-muted-foreground">No discrepancies</TableCell></TableRow>}
                  {discrepancies.map((d) => (
                    <TableRow key={d.id}>
                      <TableCell className="font-mono text-xs">{d.reference}<div className="text-[10px] text-muted-foreground">{d.station} · {fmtDate(d.createdAt)}</div></TableCell>
                      <TableCell><TagBadge label={d.type} /></TableCell>
                      <TableCell className="text-xs font-mono">{d.awb?.number ?? '-'}<div className="text-[10px] text-muted-foreground">{d.flightNo ?? ''}</div></TableCell>
                      <TableCell className="text-xs max-w-64"><p className="truncate" title={d.description}>{d.description}</p>{d.resolution && <p className="text-[10px] text-emerald-600">{d.resolution}</p>}</TableCell>
                      <TableCell><TagBadge label={d.status} /></TableCell>
                      <TableCell className="text-right">
                        {d.status === 'OPEN' && <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => resolveDiscrepancy(d.id, 'INVESTIGATING')}>Investigate</Button>}
                        {d.status === 'INVESTIGATING' && <Button size="sm" variant="outline" className="h-7 text-xs text-emerald-700" onClick={() => resolveDiscrepancy(d.id, 'RESOLVED')}>Resolve</Button>}
                        {(d.status === 'RESOLVED' || d.status === 'OPEN') && <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => resolveDiscrepancy(d.id, 'CLOSED')}>Close</Button>}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </CardContent>
        </Card>
      </TabsContent>

      <TabsContent value="delivery" className="space-y-4">
        <div className="flex justify-end">
          <Dialog open={doOpen} onOpenChange={setDoOpen}>
            <DialogTrigger asChild><Button><PackageCheck className="h-4 w-4 mr-1" /> New Delivery Order</Button></DialogTrigger>
            <DialogContent className="max-w-md">
              <DialogHeader><DialogTitle>Create delivery order</DialogTitle></DialogHeader>
              <div className="grid gap-3">
                <div className="space-y-1.5">
                  <Label>AWB (must be RCF/NFD at destination)</Label>
                  <Select value={doForm.awbNumber} onValueChange={(v) => {
                    const a = awbs.find((x) => x.number === v)
                    setDoForm({ ...doForm, awbNumber: v, consigneeName: a?.consigneeName ?? '', piecesReleased: String(a?.pieces ?? 1) })
                  }}>
                    <SelectTrigger><SelectValue placeholder="Select AWB" /></SelectTrigger>
                    <SelectContent>{awbs.filter((a) => ['RCF', 'NFD'].includes(a.status)).map((a) => <SelectItem key={a.number} value={a.number}>{a.number} · {a.status}</SelectItem>)}</SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5"><Label>Consignee *</Label><Input value={doForm.consigneeName} onChange={(e) => setDoForm({ ...doForm, consigneeName: e.target.value })} /></div>
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1.5"><Label>Pieces released</Label><Input type="number" min={1} value={doForm.piecesReleased} onChange={(e) => setDoForm({ ...doForm, piecesReleased: e.target.value })} /></div>
                  <div className="space-y-1.5"><Label>Warehouse charges</Label><Input type="number" min={0} value={doForm.warehouseCharges} onChange={(e) => setDoForm({ ...doForm, warehouseCharges: e.target.value })} /></div>
                </div>
              </div>
              <DialogFooter>
                <Button variant="outline" onClick={() => setDoOpen(false)}>Cancel</Button>
                <Button onClick={createDo} disabled={busy || !doForm.awbNumber || doForm.consigneeName.length < 2}>Create</Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </div>
        <Card>
          <CardContent className="p-0">
            <div className="max-h-[60vh] overflow-auto scroll-thin">
              <Table>
                <TableHeader className="sticky top-0 bg-card z-10">
                  <TableRow><TableHead>DO #</TableHead><TableHead>AWB</TableHead><TableHead>Consignee</TableHead><TableHead className="text-right">Pieces</TableHead><TableHead className="text-right">Charges</TableHead><TableHead>Status</TableHead><TableHead className="text-right">Action</TableHead></TableRow>
                </TableHeader>
                <TableBody>
                  {dos.length === 0 && <TableRow><TableCell colSpan={7} className="text-center py-8 text-muted-foreground">No delivery orders · cargo must be RCF/NFD first</TableCell></TableRow>}
                  {dos.map((d) => (
                    <TableRow key={d.id}>
                      <TableCell className="font-mono text-xs">{d.doNumber}</TableCell>
                      <TableCell className="font-mono text-xs">{d.awb.number}<div className="text-[10px] text-muted-foreground">{d.awb.destination}</div></TableCell>
                      <TableCell className="text-xs">{d.consigneeName}</TableCell>
                      <TableCell className="text-right text-xs">{d.piecesReleased}{d.isPartial && <span className="text-amber-600"> (partial)</span>}</TableCell>
                      <TableCell className="text-right text-xs">{fmtMoney(d.warehouseCharges)}<div className="text-[10px] text-muted-foreground">collected {fmtMoney(d.chargesCollected)}</div></TableCell>
                      <TableCell><TagBadge label={d.status} />{d.releasedAt && <div className="text-[10px] text-muted-foreground">{fmtDate(d.releasedAt)}</div>}{d.podName && <div className="text-[10px] text-emerald-700" title={[d.podIdType, d.podIdNumber, d.podVehicle].filter(Boolean).join(' · ')}>POD: {d.podName}</div>}</TableCell>
                      <TableCell className="text-right">
                        <div className="flex items-center justify-end gap-1">
                          {d.status === 'PENDING' && <Button size="sm" className="h-7 text-xs" onClick={() => releaseDo(d.id)}>Release</Button>}
                          <PrintButton kind="delivery-order" refId={d.id} label="" compact />
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </CardContent>
        </Card>
      </TabsContent>

      <TabsContent value="claims">
        <Card>
          <CardContent className="p-0">
            <Table>
              <TableHeader><TableRow><TableHead>Ref</TableHead><TableHead>AWB</TableHead><TableHead>Type</TableHead><TableHead className="text-right">Claimed</TableHead><TableHead>Description</TableHead><TableHead>Status</TableHead></TableRow></TableHeader>
              <TableBody>
                {claims.length === 0 && <TableRow><TableCell colSpan={6} className="text-center py-8 text-muted-foreground">No claims filed</TableCell></TableRow>}
                {claims.map((c) => (
                  <TableRow key={c.id}>
                    <TableCell className="font-mono text-xs">{c.reference}</TableCell>
                    <TableCell className="font-mono text-xs">{c.awb.number}</TableCell>
                    <TableCell><TagBadge label={c.type} /></TableCell>
                    <TableCell className="text-right text-xs">{fmtMoney(c.claimedAmount)}{c.settledAmount !== null && <div className="text-[10px] text-emerald-600">settled {fmtMoney(c.settledAmount)}</div>}</TableCell>
                    <TableCell className="text-xs max-w-72"><p className="truncate" title={c.description}>{c.description}</p></TableCell>
                    <TableCell><TagBadge label={c.status} /></TableCell>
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
