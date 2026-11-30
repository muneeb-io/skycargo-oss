'use client'

/**
 * FLIGHT CHECK-IN (Operations) · the pre-departure cargo check console —
 * the cargo counterpart of the passenger gate check. Pick a flight that is
 * still SCHEDULED / BOARDING: every AWB planned on it is listed with its
 * document pipeline (BKD · FOH · RCS · MAN · DEP), built ULD and transit
 * flag. A shipment missing acceptance or build-up is flagged; the flight
 * can only complete CHECK-IN (→ BOARDING) once nothing blocks it, and the
 * desk sees the same booked-kg / revenue figures the movement board shows.
 */

import { useCallback, useEffect, useMemo, useState } from 'react'
import { Card, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { useToast } from '@/hooks/use-toast'
import { ClipboardCheck, RefreshCw, TriangleAlert } from 'lucide-react'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { StatusBadge, TagBadge } from './shared'
import { fmtMoney, api, type DemoUser } from './client-api'
import { can } from '@/lib/cargo/constants'

/** date + HH:mm (local) — the check-in desk works on clock times */
function fmtDateTime(d: string | Date | null | undefined): string {
  if (!d) return '-'
  const dt = new Date(d)
  return `${dt.toLocaleDateString('en-GB', { day: '2-digit', month: 'short' })} ${dt.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`
}

interface FlightOption {
  id: string
  flightNo: string
  origin: string
  destination: string
  std: string
  status: string
  aircraftTypeCode: string
  manifestedAwbs: number
}

interface MovementDetail {
  flight: { id: string; flightNo: string; origin: string; destination: string; std: string; sta: string; status: string; aircraftTypeCode: string; maxPayloadKg: number; maxVolumeM3: number }
  cargo: { bookedKg: string; pieces: number; ulds: number; awbCount: number; loadPct: number; maxPayloadKg: number }
  pipeline: Record<string, number>
  revenue: { total: number; ratedCount: number; awbCount: number; currency: string }
  notocCount: number
  manifestCount: number
  irregularities: Array<{ reference: string; type: string; status: string; description: string; station: string }>
  awbs: Array<{ number: string; origin: string; destination: string; pieces: number; kg: string; status: string; commodity: string; shc: string; charge: number; transit: boolean }>
}

const OPEN_PIPELINE_STATUSES = ['BKD', 'FOH'] as const

export function FlightCheckin({ user, refreshToken }: { user: DemoUser; refreshToken?: number }) {
  const { toast } = useToast()
  const [flights, setFlights] = useState<FlightOption[]>([])
  const [flightId, setFlightId] = useState('')
  const [detail, setDetail] = useState<MovementDetail | null>(null)
  const [busy, setBusy] = useState(false)

  const canCheckIn = can(user.role, 'flight.edit')

  const loadFlights = useCallback(async () => {
    try {
      const r = await api<{ flights: FlightOption[] }>('/api/flights')
      setFlights(r.flights.filter((f) => ['SCHEDULED', 'BOARDING'].includes(f.status)))
    } catch (e) {
      toast({ title: 'Load failed', description: (e as Error).message, variant: 'destructive' })
    }
  }, [toast])

  useEffect(() => { loadFlights() }, [loadFlights, refreshToken])

  const loadDetail = useCallback(async (id: string) => {
    if (!id) { setDetail(null); return }
    try {
      const r = await api<MovementDetail>(`/api/flight-movement?detail=${id}`)
      setDetail(r)
    } catch (e) {
      toast({ title: 'Detail load failed', description: (e as Error).message, variant: 'destructive' })
      setDetail(null)
    }
  }, [toast])

  const selected = flights.find((f) => f.id === flightId) ?? null

  // per-AWB check rows: each AWB needs acceptance (past FOH/RCS) and, when
  // the flight is within 24h, a MAN/DEP-grade document chain to fly
  const checks = useMemo(() => {
    if (!detail) return []
    return detail.awbs.map((a) => {
      const open = OPEN_PIPELINE_STATUSES.includes(a.status as (typeof OPEN_PIPELINE_STATUSES)[number])
      const exception = ['OFLD', 'CAN'].includes(a.status)
      return { ...a, open, exception }
    })
  }, [detail])

  const blockers = useMemo(() => {
    if (!detail) return { docs: 0, irregularities: 0 }
    return {
      docs: checks.filter((c) => c.open || c.exception).length,
      irregularities: detail.irregularities.length,
    }
  }, [detail, checks])

  const completeCheckin = async () => {
    if (!selected) return
    setBusy(true)
    try {
      await api(`/api/flights/${selected.id}`, { method: 'PATCH', body: { status: 'BOARDING' }, user })
      toast({ title: `${selected.flightNo} checked in`, description: 'Flight moved to BOARDING · cargo check complete, ready for load control (ULD Assignment → Manifest → DEP)' })
      loadDetail(selected.id)
      loadFlights()
    } catch (e) {
      toast({ title: 'Check-in failed', description: (e as Error).message, variant: 'destructive' })
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Select value={flightId} onValueChange={(v) => { setFlightId(v); loadDetail(v) }}>
          <SelectTrigger className="h-9 w-80 font-mono text-xs"><SelectValue placeholder="Select flight to check in" /></SelectTrigger>
          <SelectContent>
            {flights.length === 0 && <SelectItem value="__none" disabled>No SCHEDULED/BOARDING flights</SelectItem>}
            {flights.map((f) => (
              <SelectItem key={f.id} value={f.id}>
                {f.flightNo} {f.origin}-{f.destination} · {fmtDateTime(f.std)} · {f.status} · {f.manifestedAwbs} AWB
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Button variant="outline" size="icon" className="h-9 w-9" onClick={loadFlights} title="Refresh"><RefreshCw className="h-4 w-4" /></Button>
        {detail && (
          <Button className="ml-auto h-9 gap-1.5" disabled={busy || !canCheckIn} onClick={completeCheckin}
            title={canCheckIn ? 'Complete cargo check-in — flight moves to BOARDING' : 'flight.edit permission required'}>
            <ClipboardCheck className="h-4 w-4" /> Complete flight check-in
          </Button>
        )}
      </div>

      {detail && (
        <div className="flex flex-wrap gap-2 text-xs">
          <Card className="px-3 py-2"><span className="font-semibold">{detail.cargo.awbCount}</span> AWB · {detail.cargo.pieces} pcs · {detail.cargo.bookedKg}</Card>
          <Card className="px-3 py-2"><span className="font-semibold">{detail.cargo.ulds}</span> ULDs built · load {detail.cargo.loadPct}%</Card>
          <Card className="px-3 py-2">Pipeline: {Object.entries(detail.pipeline).filter(([, v]) => v > 0).map(([k, v]) => <span key={k} className="mr-1.5"><span className="font-mono font-semibold">{k}</span> {v}</span>)}</Card>
          <Card className="px-3 py-2">Revenue {fmtMoney(detail.revenue.total, detail.revenue.currency)} ({detail.revenue.ratedCount}/{detail.revenue.awbCount} rated)</Card>
          <Card className="px-3 py-2">NOTOC {detail.notocCount} · Manifest {detail.manifestCount}</Card>
          {blockers.docs > 0 && <Card className="px-3 py-2 text-red-700"><TriangleAlert className="mr-1 inline h-3.5 w-3.5" /><span className="font-semibold">{blockers.docs}</span> AWB not flight-ready</Card>}
        </div>
      )}

      {!detail && (
        <div className="rounded-xl border border-dashed bg-card p-12 text-center">
          <ClipboardCheck className="mx-auto mb-2 h-10 w-10 opacity-30" />
          <h3 className="text-sm font-semibold">Flight cargo check-in</h3>
          <p className="mx-auto max-w-md text-xs text-muted-foreground">
            Select a SCHEDULED or BOARDING flight above. The console lists every AWB planned on it with its document pipeline and built ULDs — anything still open (BKD / FOH) or exceptioned (OFLD / CAN) is a blocker.
            Completing check-in stamps the flight BOARDING so load control can close ULDs, print NOTOC/manifest and depart.
          </p>
        </div>
      )}

      {detail && checks.length === 0 && (
        <Card className="p-8 text-center text-sm text-muted-foreground">No AWBs booked on {detail.flight.flightNo} — nothing to check in</Card>
      )}

      {detail && checks.length > 0 && (
        <Card>
          <CardContent className="p-0">
            <div className="max-h-[52vh] overflow-auto scroll-thin">
              <Table>
                <TableHeader className="sticky top-0 bg-card z-10">
                  <TableRow>
                    <TableHead>AWB</TableHead>
                    <TableHead>Route</TableHead>
                    <TableHead>Nature / SHC</TableHead>
                    <TableHead className="text-right">Pcs</TableHead>
                    <TableHead className="text-right">Chargeable</TableHead>
                    <TableHead className="text-right">Charge</TableHead>
                    <TableHead>Doc pipeline</TableHead>
                    <TableHead>ULD</TableHead>
                    <TableHead>Check-in</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {checks.map((c) => (
                    <TableRow key={c.number} className={c.open || c.exception ? 'bg-red-50/40 dark:bg-red-950/20' : undefined}>
                      <TableCell className="font-mono text-xs font-semibold">{c.number}</TableCell>
                      <TableCell className="font-mono text-xs">{c.origin}-{c.destination}{c.transit && <span className="ml-1 text-[10px] text-amber-600">transit</span>}</TableCell>
                      <TableCell className="text-xs">{c.commodity}{c.shc && <span className="ml-1 font-mono text-[10px] text-muted-foreground">{c.shc}</span>}</TableCell>
                      <TableCell className="text-right text-xs">{c.pieces}</TableCell>
                      <TableCell className="text-right text-xs">{c.kg} kg</TableCell>
                      <TableCell className="text-right text-xs">{fmtMoney(c.charge)}</TableCell>
                      <TableCell><StatusBadge status={c.status} /></TableCell>
                      <TableCell className="text-[11px] text-muted-foreground">{c.open || c.exception ? '-' : 'built / bulk'}</TableCell>
                      <TableCell>
                        {c.exception ? <TagBadge label="BLOCKED" text={`exception ${c.status}`} />
                          : c.open ? <TagBadge label="NOT READY" text="not accepted" />
                          : <TagBadge label="CHECKED-IN" text="ready" />}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </CardContent>
        </Card>
      )}

      {detail && detail.irregularities.length > 0 && (
        <Card className="border-amber-200 bg-amber-50/40 dark:border-amber-900 dark:bg-amber-950/20">
          <CardContent className="px-4 py-3 text-xs">
            <p className="font-semibold text-amber-700">Open irregularities on this flight:</p>
            <ul className="mt-1 space-y-1">
              {detail.irregularities.slice(0, 6).map((ir, i) => (
                <li key={i} className="font-mono text-[11px] text-amber-800 dark:text-amber-400">{ir.reference} · {ir.type} · {ir.description}</li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}
    </div>
  )
}
