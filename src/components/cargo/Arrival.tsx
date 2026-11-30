'use client'

/**
 * ARRIVAL (Operations → Import) · the inbound flight arrival console.
 * Every flight inbound to the caller's station appears here with its
 * schedule, booked cargo and ULD count. Staff holding flight.edit declare
 * the arrival (BOARDING/DEPARTED → ARRIVED) — the act stamps the flight and
 * releases the import chain: ULD breakdown (Import AWB), FSU ARR to the
 * origin, then receiving at the warehouse.
 */

import { useCallback, useEffect, useMemo, useState } from 'react'
import { Card, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { useToast } from '@/hooks/use-toast'
import { PlaneLanding, RefreshCw } from 'lucide-react'
import { TagBadge } from './shared'
import { api, type DemoUser } from './client-api'
import { can } from '@/lib/cargo/constants'
import { HelpField } from './field-help'

interface FlightRow {
  id: string
  flightNo: string
  origin: string
  destination: string
  std: string
  sta: string | null
  status: string
  aircraftTypeCode: string
  bookedWeightKg: number
  manifestedAwbs: number
  uldCount: number
}

const INBOUND_STATUSES = ['SCHEDULED', 'BOARDING', 'DEPARTED', 'ARRIVED']

/** date + HH:mm (local) — arrival boards always show the clock, not just the day */
function fmtDateTime(d: string | Date | null | undefined): string {
  if (!d) return '-'
  const dt = new Date(d)
  return `${dt.toLocaleDateString('en-GB', { day: '2-digit', month: 'short' })} ${dt.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`
}

export function Arrival({ user, refreshToken }: { user: DemoUser; refreshToken?: number }) {
  const { toast } = useToast()
  const [flights, setFlights] = useState<FlightRow[]>([])
  const [station, setStation] = useState('')
  const [busyId, setBusyId] = useState<string | null>(null)

  const canDeclare = can(user.role, 'flight.edit')

  const load = useCallback(async () => {
    try {
      const r = await api<{ flights: FlightRow[] }>('/api/flights')
      setFlights(r.flights)
    } catch (e) {
      toast({ title: 'Load failed', description: (e as Error).message, variant: 'destructive' })
    }
  }, [toast])

  useEffect(() => { load() }, [load, refreshToken])

  // inbound = flights landing at MY station (or the whole network for admins
  // to control any station) · newest scheduled first, arrivals pinned on top
  const inbound = useMemo(() => {
    const rows = flights.filter((f) => INBOUND_STATUSES.includes(f.status) && (station ? f.destination === station : true))
    const rank = (s: string) => (s === 'DEPARTED' ? 0 : s === 'BOARDING' ? 1 : s === 'SCHEDULED' ? 2 : 3)
    return rows.sort((a, b) => rank(a.status) - rank(b.status) || new Date(a.sta || a.std).getTime() - new Date(b.sta || b.std).getTime())
  }, [flights, station])

  const arrivedToday = useMemo(() => flights.filter((f) => f.status === 'ARRIVED'), [flights])

  const declareArrival = async (f: FlightRow) => {
    setBusyId(f.id)
    try {
      await api(`/api/flights/${f.id}`, { method: 'PATCH', body: { status: 'ARRIVED' }, user })
      toast({
        title: `${f.flightNo} ARRIVED at ${f.destination}`,
        description: 'Import chain released — ULD breakdown and FSU ARR/RCF can proceed. Import AWB screen now lists its cargo.',
      })
      load()
    } catch (e) {
      toast({ title: 'Arrival failed', description: (e as Error).message, variant: 'destructive' })
    } finally {
      setBusyId(null)
    }
  }

  const stats = useMemo(() => ({
    expected: inbound.filter((f) => f.status === 'SCHEDULED' || f.status === 'BOARDING').length,
    inAir: inbound.filter((f) => f.status === 'DEPARTED').length,
    arrived: arrivedToday.length,
    cargoAwaiting: inbound.filter((f) => f.status === 'DEPARTED').reduce((s, f) => s + f.manifestedAwbs, 0),
  }), [inbound, arrivedToday])

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex flex-wrap gap-2 text-xs">
          <Card className="px-3 py-2"><span className="font-semibold">{stats.expected}</span> inbound expected</Card>
          <Card className="px-3 py-2 text-amber-700"><PlaneLanding className="mr-1 inline h-3.5 w-3.5" /> <span className="font-semibold">{stats.inAir}</span> in air · {stats.cargoAwaiting} AWBs awaiting breakdown</Card>
          <Card className="px-3 py-2 text-emerald-700"><span className="font-semibold">{stats.arrived}</span> arrived (all stations)</Card>
        </div>
        <div className="ml-auto flex items-center gap-2">
          <HelpField label="Station filter" rule="airport" value={station} onChange={setStation} placeholder="LHE · blank = all" className="w-44" upper mono />
          <Button variant="outline" size="icon" className="h-9 w-9" onClick={load} title="Refresh"><RefreshCw className="h-4 w-4" /></Button>
        </div>
      </div>

      <Card>
        <CardContent className="p-0">
          <div className="max-h-[62vh] overflow-auto scroll-thin">
            <Table>
              <TableHeader className="sticky top-0 bg-card z-10">
                <TableRow>
                  <TableHead>Flight</TableHead>
                  <TableHead>From</TableHead>
                  <TableHead>Destination</TableHead>
                  <TableHead>STD → STA</TableHead>
                  <TableHead>Type</TableHead>
                  <TableHead className="text-right">Cargo</TableHead>
                  <TableHead className="text-right">ULDs</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right">Arrival action</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {inbound.length === 0 && <TableRow><TableCell colSpan={9} className="py-8 text-center text-xs text-muted-foreground">No inbound flights {station ? `to ${station}` : 'for this view'}</TableCell></TableRow>}
                {inbound.map((f) => (
                  <TableRow key={f.id}>
                    <TableCell className="font-mono text-xs font-bold">{f.flightNo}</TableCell>
                    <TableCell className="font-mono text-xs">{f.origin}</TableCell>
                    <TableCell className="font-mono text-xs">{f.destination}</TableCell>
                    <TableCell className="text-xs">{fmtDateTime(f.std)}<div className="text-[10px] text-muted-foreground">STA {f.sta ? fmtDateTime(f.sta) : '-'}</div></TableCell>
                    <TableCell className="font-mono text-xs">{f.aircraftTypeCode}</TableCell>
                    <TableCell className="text-right text-xs">{f.manifestedAwbs} AWB<div className="text-[10px] text-muted-foreground">{f.bookedWeightKg.toLocaleString('en-US')} kg</div></TableCell>
                    <TableCell className="text-right text-xs">{f.uldCount}</TableCell>
                    <TableCell><TagBadge label={f.status} /></TableCell>
                    <TableCell className="text-right">
                      {f.status === 'ARRIVED' ? (
                        <span className="text-[10px] text-emerald-700 font-semibold">arrived · breakdown open</span>
                      ) : f.status === 'DEPARTED' ? (
                        canDeclare ? (
                          <Button size="sm" className="h-7 text-xs" disabled={busyId === f.id} onClick={() => declareArrival(f)}>Declare arrival</Button>
                        ) : (
                          <span className="text-[10px] text-muted-foreground">awaiting arrival stamp</span>
                        )
                      ) : (
                        <span className="text-[10px] text-muted-foreground">{f.status === 'DEPARTED' ? 'in air' : 'not departed'}</span>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>

      <p className="text-[11px] text-muted-foreground">
        Arrival declares the flight landed: {canDeclare
          ? 'you hold flight.edit · the DEPARTED → ARRIVED stamp releases the import workflow at the destination station.'
          : 'your role holds read-only access · arrival stamps are applied by airline staff / admin (flight.edit).'}
        {' '}After arrival, continue on <span className="font-semibold">Import AWB</span> and <span className="font-semibold">ULD Breakdown (Terminal Ops)</span>.
      </p>
    </div>
  )
}
