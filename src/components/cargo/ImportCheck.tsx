'use client'

// ============================================================
// ULD BREAKDOWN (IMPORT) · the legacy "actual vs manifested" check
// Pick a DEPARTED/ARRIVED flight, open its ULDs and receive every shipment
// row: MAN = what the build-up manifested, RCV = what the warehouse actually
// saw. Mismatches auto-raise SHORT/OVER discrepancies and post the
// ARR -> RCF FSU chain on the AWB (server-side, /api/import-check).
// ============================================================

import { useCallback, useEffect, useState } from 'react'
import { Card, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { useToast } from '@/hooks/use-toast'
import { Plane, Boxes, PackageCheck, TriangleAlert } from 'lucide-react'
import { TagBadge } from './shared'
import { api, type DemoUser } from './client-api'
import { HelpField } from './field-help'

interface FlightCandidate {
  id: string
  flightNo: string
  origin: string
  destination: string
  std: string
  status: string
  aircraftTypeCode: string
  uldCount: number
}

interface ShipmentRow {
  id: string
  awbNumber: string | null
  origin: string | null
  destination: string | null
  natureGoods: string | null
  shc: string
  awbStatus: string | null
  isDgr: boolean
  manPieces: number
  manWeightKg: number
  rcvPieces: number | null
  rcvWeightKg: number | null
  importStatus: string
  receivedAt: string | null
  receivedBy: string | null
}

interface UldGroup {
  uldCode: string
  uldType: string
  position: string
  shipments: ShipmentRow[]
}

const IMPORT_LABELS: Record<string, { label: string; cls: string }> = {
  OPEN: { label: 'OPEN', cls: 'bg-secondary text-secondary-foreground' },
  RECEIVED: { label: 'RECEIVED', cls: 'bg-emerald-100 text-emerald-800' },
  SHORT: { label: 'SHORT', cls: 'bg-red-100 text-red-800' },
  OVER: { label: 'OVER', cls: 'bg-amber-100 text-amber-800' },
}

function ImportBadge({ status }: { status: string }) {
  const m = IMPORT_LABELS[status] ?? IMPORT_LABELS.OPEN
  return <span className={`inline-flex rounded-full px-2 py-0.5 text-[10px] font-semibold ${m.cls}`}>{m.label}</span>
}

export function ImportCheck({ user }: { user: DemoUser }) {
  const { toast } = useToast()
  const [flights, setFlights] = useState<FlightCandidate[]>([])
  const [flightId, setFlightId] = useState('')
  const [flight, setFlight] = useState<{ flightNo: string; origin: string; destination: string; std: string; status: string } | null>(null)
  const [ulds, setUlds] = useState<UldGroup[]>([])
  const [busy, setBusy] = useState(false)

  // receive dialog state
  const [recvOpen, setRecvOpen] = useState(false)
  const [recvRow, setRecvRow] = useState<ShipmentRow | null>(null)
  const [recvUld, setRecvUld] = useState('')
  const [recvForm, setRecvForm] = useState({ pieces: '', weightKg: '', remarks: '' })

  const canReceive = ['ADMIN', 'AIRLINE_STAFF', 'GHA'].includes(user.role)

  const loadFlights = useCallback(async () => {
    try {
      const r = await api<{ flights: FlightCandidate[] }>('/api/import-check')
      setFlights(r.flights)
    } catch (e) {
      toast({ title: 'Load failed', description: (e as Error).message, variant: 'destructive' })
    }
  }, [toast])

  const loadBreakdown = useCallback(async (id: string) => {
    if (!id) {
      setFlight(null)
      setUlds([])
      return
    }
    try {
      const r = await api<{ flight: { flightNo: string; origin: string; destination: string; std: string; status: string }; ulds: UldGroup[] }>(`/api/import-check?flightId=${id}`)
      setFlight(r.flight)
      setUlds(r.ulds)
    } catch (e) {
      toast({ title: 'Load failed', description: (e as Error).message, variant: 'destructive' })
    }
  }, [toast])

  useEffect(() => {
    loadFlights()
  }, [loadFlights])

  const openReceive = (row: ShipmentRow, uldCode: string) => {
    setRecvRow(row)
    setRecvUld(uldCode)
    // prefill with manifested values: the operator confirms or corrects
    setRecvForm({ pieces: String(row.manPieces), weightKg: String(row.manWeightKg), remarks: '' })
    setRecvOpen(true)
  }

  const submitReceive = async () => {
    if (!recvRow) return
    setBusy(true)
    try {
      const r = await api<{ discrepancy: { reference: string; type: string; piecesAffected: number } | null; fsuPosted: string[]; importStatus: string }>('/api/import-check', {
        method: 'POST',
        body: {
          uldAssignmentId: recvRow.id,
          receivedPieces: Number(recvForm.pieces),
          receivedWeightKg: Number(recvForm.weightKg) || 0,
          remarks: recvForm.remarks || undefined,
        },
        user,
      })
      if (r.discrepancy) {
        toast({
          title: `MISMATCH · ${r.discrepancy.type} ${r.discrepancy.reference}`,
          description: `Manifested ${recvRow.manPieces} pcs vs received ${recvForm.pieces} pcs · discrepancy ${r.discrepancy.reference} auto-raised`,
          variant: 'destructive',
        })
      } else {
        toast({ title: `${recvRow.awbNumber} received`, description: r.fsuPosted.length ? `FSU posted: ${r.fsuPosted.join(' -> ')}` : 'Recorded on ULD breakdown' })
      }
      setRecvOpen(false)
      loadBreakdown(flightId)
    } catch (e) {
      toast({ title: 'Receive failed', description: (e as Error).message, variant: 'destructive' })
    } finally {
      setBusy(false)
    }
  }

  const allRows = ulds.flatMap((u) => u.shipments)
  const receivedCount = allRows.filter((r) => r.importStatus !== 'OPEN').length
  const mismatchCount = allRows.filter((r) => r.importStatus === 'SHORT' || r.importStatus === 'OVER').length

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-2 text-xs">
          <Card className="px-3 py-2"><Plane className="mr-1 inline h-3.5 w-3.5" /> <span className="font-semibold">{flights.length}</span> flights to check</Card>
          {flight && <Card className="px-3 py-2"><PackageCheck className="mr-1 inline h-3.5 w-3.5" /> <span className="font-semibold">{receivedCount}</span>/{allRows.length} shipments received</Card>}
          {mismatchCount > 0 && <Card className="px-3 py-2 text-red-700"><TriangleAlert className="mr-1 inline h-3.5 w-3.5" /> <span className="font-semibold">{mismatchCount}</span> manifest mismatch</Card>}
        </div>
        <div className="flex gap-2">
          <Select value={flightId} onValueChange={(v) => { setFlightId(v); loadBreakdown(v) }}>
            <SelectTrigger className="h-9 w-72 font-mono text-xs"><SelectValue placeholder="Select arrived flight" /></SelectTrigger>
            <SelectContent>
              {flights.length === 0 && <SelectItem value="__none" disabled>No DEPARTED/ARRIVED flights</SelectItem>}
              {flights.map((f) => (
                <SelectItem key={f.id} value={f.id}>
                  {f.flightNo} {f.origin}-{f.destination} · {new Date(f.std).toLocaleDateString()} · {f.status} · {f.uldCount} ULD
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      {!flight && (
        <div className="rounded-xl border border-dashed bg-card p-12 text-center">
          <Boxes className="mx-auto mb-2 h-10 w-10 opacity-30" />
          <h3 className="text-sm font-semibold">Import ULD breakdown</h3>
          <p className="mx-auto max-w-md text-xs text-muted-foreground">
            Pick a departed or arrived flight above · every ULD on the flight is listed with its cargo for the ACTUAL vs MANIFESTED check (legacy: ULD screen, Man/Rcv columns). Receiving posts ARR/RCF FSU and auto-raises discrepancies on mismatch.
          </p>
        </div>
      )}

      {flight && ulds.length === 0 && (
        <Card className="p-8 text-center text-sm text-muted-foreground">No ULD assignments manifested on {flight.flightNo}</Card>
      )}

      {flight && ulds.map((u) => (
        <Card key={u.uldCode}>
          <CardContent className="p-0">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b bg-muted/40 px-4 py-2">
              <div className="flex items-center gap-3">
                <span className="font-mono text-sm font-bold">{u.uldCode}</span>
                <span className="font-mono text-[11px] text-muted-foreground">{u.uldType} · POS {u.position}</span>
                {u.shipments.some((s) => s.isDgr) && <TagBadge label="DGR" text="DGR" />}
              </div>
              <span className="text-[11px] text-muted-foreground">
                {u.shipments.filter((s) => s.importStatus !== 'OPEN').length}/{u.shipments.length} received
              </span>
            </div>
            <div className="overflow-x-auto scroll-thin">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>AWB</TableHead>
                    <TableHead>Route</TableHead>
                    <TableHead>Nature of goods</TableHead>
                    <TableHead className="text-right">Man. Pcs</TableHead>
                    <TableHead className="text-right">Man. Wt (kg)</TableHead>
                    <TableHead className="text-right">Rcv. Pcs</TableHead>
                    <TableHead className="text-right">Rcv. Wt (kg)</TableHead>
                    <TableHead>Check</TableHead>
                    <TableHead className="text-right">Action</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {u.shipments.map((s) => (
                    <TableRow key={s.id}>
                      <TableCell className="font-mono text-xs font-semibold">
                        {s.awbNumber ?? <span className="text-muted-foreground">bulk / no AWB</span>}
                        {s.isDgr && <span className="ml-1 text-[9px] font-bold text-red-600">DGR</span>}
                      </TableCell>
                      <TableCell className="font-mono text-xs">{s.origin}-{s.destination}</TableCell>
                      <TableCell className="max-w-40 truncate text-xs" title={s.natureGoods ?? ''}>
                        {s.natureGoods ?? '-'}
                        {s.shc && <span className="ml-1 font-mono text-[10px] text-muted-foreground">{s.shc}</span>}
                      </TableCell>
                      <TableCell className="text-right text-xs font-medium">{s.manPieces}</TableCell>
                      <TableCell className="text-right text-xs">{s.manWeightKg.toLocaleString('en-US')}</TableCell>
                      <TableCell className="text-right text-xs font-medium">{s.rcvPieces ?? <span className="text-muted-foreground">-</span>}</TableCell>
                      <TableCell className="text-right text-xs">{s.rcvWeightKg !== null ? s.rcvWeightKg.toLocaleString('en-US') : '-'}</TableCell>
                      <TableCell><ImportBadge status={s.importStatus} /></TableCell>
                      <TableCell className="text-right">
                        {s.awbNumber && s.importStatus === 'OPEN' && canReceive ? (
                          <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => openReceive(s, u.uldCode)}>Receive</Button>
                        ) : s.importStatus !== 'OPEN' ? (
                          <span className="text-[10px] text-muted-foreground" title={s.receivedBy ? `by ${s.receivedBy}` : ''}>{s.receivedAt ? new Date(s.receivedAt).toLocaleDateString() : ''}</span>
                        ) : (
                          <span className="text-[10px] text-muted-foreground">read-only</span>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </CardContent>
        </Card>
      ))}

      {/* receive dialog · confirm/correct the manifested figures */}
      <Dialog open={recvOpen} onOpenChange={setRecvOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Receive shipment · {recvRow?.awbNumber}</DialogTitle>
          </DialogHeader>
          {recvRow && (
            <div className="space-y-3">
              <div className="rounded-md border bg-muted/40 p-3 text-xs">
                <p><span className="text-muted-foreground">ULD:</span> <span className="font-mono font-semibold">{recvUld}</span> · <span className="text-muted-foreground">Route:</span> <span className="font-mono">{recvRow.origin}-{recvRow.destination}</span></p>
                <p className="mt-1"><span className="text-muted-foreground">Manifested:</span> <span className="font-semibold">{recvRow.manPieces} pcs / {recvRow.manWeightKg.toLocaleString('en-US')} kg</span> · <span className="text-muted-foreground">Status on AWB:</span> <span className="font-mono">{recvRow.awbStatus}</span></p>
                {recvRow.natureGoods && <p className="mt-1 text-muted-foreground">{recvRow.natureGoods}</p>}
              </div>
              <p className="text-[11px] text-muted-foreground">Enter the ACTUAL figures seen at breakdown · a mismatch with the manifest auto-raises a SHORT/OVER discrepancy.</p>
              <div className="grid grid-cols-2 gap-3">
                <HelpField label="Received pieces" rule="pieces" inputMode="numeric" required value={recvForm.pieces} onChange={(v) => setRecvForm({ ...recvForm, pieces: v })} placeholder="4" />
                <HelpField label="Received weight (kg)" rule="weight" inputMode="decimal" required value={recvForm.weightKg} onChange={(v) => setRecvForm({ ...recvForm, weightKg: v })} placeholder="113.0" />
              </div>
              <div className="space-y-1.5">
                <Label>Remarks</Label>
                <Input value={recvForm.remarks} onChange={(e) => setRecvForm({ ...recvForm, remarks: e.target.value })} placeholder="seal intact, 1 pc torn carton..." maxLength={200} />
              </div>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setRecvOpen(false)}>Cancel</Button>
            <Button onClick={submitReceive} disabled={busy || recvForm.pieces === '' || recvForm.weightKg === ''}>Confirm receive</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
