'use client'

import { useEffect, useMemo, useState } from 'react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Braces, CloudDownload, Globe, Plus, RefreshCw } from 'lucide-react'
import { useToast } from '@/hooks/use-toast'
import { api, fmtDate } from './client-api'

interface OneRecordObject {
  id: string
  uri: string
  type: string
  version: number
  awbNumber: string | null
  updatedAt: string
  payload: string
}

interface OneRecordIndex {
  server: string
  context: string
  types: string[]
  counts: Array<{ type: string; count: number }>
  objects: OneRecordObject[]
}

// shape of GET /api/onerecord/auto-sync (src/lib/cargo/autosync.ts)
interface AutoSyncState {
  enabled: boolean
  intervalMin: number
  lastRun: string | null
}

const ENDPOINTS = [
  { method: 'GET', path: '/api/onerecord?type={Type}&awb={AWB}', desc: 'Object index · filter by class or AWB' },
  { method: 'POST', path: '/api/onerecord { awbNumber }', desc: 'Sync AWB → Waybill + Piece JSON-LD (idempotent upsert, version++)' },
  { method: 'GET', path: '/api/onerecord/events', desc: 'Standalone LogisticsEvent objects' },
  { method: 'POST', path: '/api/onerecord/events { objectUri, eventCode, station }', desc: 'Attach LogisticsEvent (C-IMP FSU → ONE Record vocabulary)' },
]

const FSU_CODES = ['BKD', 'FOH', 'RCS', 'MAN', 'DEP', 'ARR', 'RCF', 'NFD', 'DLV']

export function OneRecordModule({ refreshToken }: { refreshToken: number }) {
  const [data, setData] = useState<OneRecordIndex | null>(null)
  const [typeFilter, setTypeFilter] = useState<string>('ALL')
  const [selectedUri, setSelectedUri] = useState<string | null>(null)
  const [syncAwb, setSyncAwb] = useState('')
  const [busy, setBusy] = useState(false)
  const [auto, setAuto] = useState<AutoSyncState | null>(null)
  const [evCode, setEvCode] = useState('RCS')
  const [evStation, setEvStation] = useState('LHE')
  const [evRemark, setEvRemark] = useState('')
  const { toast } = useToast()

  const load = () => {
    api<OneRecordIndex>(`/api/onerecord${typeFilter !== 'ALL' ? `?type=${typeFilter}` : ''}`)
      .then((d) => {
        setData(d)
        setSelectedUri((prev) => prev ?? d.objects[0]?.uri ?? null)
      })
      .catch((e) => toast({ title: 'Load failed', description: (e as Error).message, variant: 'destructive' }))
    // scheduler state · best-effort read so the header always shows truth
    api<{ autoSync: AutoSyncState }>('/api/onerecord/auto-sync')
      .then((r) => setAuto(r.autoSync))
      .catch(() => setAuto(null))
  }

  useEffect(load, [refreshToken, typeFilter])

  const selected = useMemo(() => data?.objects.find((o) => o.uri === selectedUri) ?? null, [data, selectedUri])
  const prettyPayload = useMemo(() => {
    if (!selected) return ''
    try { return JSON.stringify(JSON.parse(selected.payload), null, 2) } catch { return selected.payload }
  }, [selected])

  const sync = async () => {
    if (!syncAwb.trim()) {
      toast({ title: 'Enter an AWB number to sync', variant: 'destructive' })
      return
    }
    setBusy(true)
    try {
      const res = await api<{ waybill: { uri: string }; piece: { uri: string }; events: number }>('/api/onerecord', { method: 'POST', body: { awbNumber: syncAwb.trim() } })
      toast({ title: `Synced · Waybill + Piece + ${res.events} events` })
      setSyncAwb('')
      load()
    } catch (e) {
      toast({ title: 'Sync failed', description: (e as Error).message, variant: 'destructive' })
    } finally {
      setBusy(false)
    }
  }

  const postEvent = async () => {
    if (!selected) return
    setBusy(true)
    try {
      await api('/api/onerecord/events', { method: 'POST', body: { objectUri: selected.uri, eventCode: evCode, station: evStation, remarks: evRemark || null } })
      toast({ title: `LogisticsEvent ${evCode} attached`, description: 'Object version bumped, message logged to the switchboard' })
      setEvRemark('')
      load()
    } catch (e) {
      toast({ title: 'Event failed', description: (e as Error).message, variant: 'destructive' })
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-4">
      {/* header strip */}
      <Card className="p-4">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2">
            <Globe className="h-5 w-5 text-primary" />
            <div>
              <p className="text-sm font-semibold">IATA ONE Record v3.2 · official data model</p>
              <p className="font-mono text-[11px] text-muted-foreground">{data?.context ?? 'https://onerecord.iata.org/ns/cargo'}</p>
            </div>
          </div>
          <div className="ml-auto flex flex-wrap items-center gap-2">
            {(data?.counts ?? []).map((c) => (
              <Badge key={c.type} variant="outline" className="text-[11px]">{c.type}: <span className="ml-1 font-semibold">{c.count}</span></Badge>
            ))}
            {/* genuine state badge (not decoration) · mirrors the Admin →
                Protocol toggle so operators see the sync mode here too */}
            <Badge variant="outline" className="text-[11px]" title={auto?.enabled ? `Scheduled catch-up runs every ${auto.intervalMin} min (server worker)` : 'Scheduler off · sync manually below or enable it in Admin → Protocol'}>
              {auto?.enabled ? `Auto sync · every ${auto.intervalMin} min` : 'Auto sync off'}
            </Badge>
          </div>
        </div>
      </Card>

      <div className="grid gap-4 lg:grid-cols-5">
        {/* left: endpoints + sync + object list */}
        <div className="space-y-4 lg:col-span-2">
          <Card>
            <CardHeader className="pb-2"><CardTitle className="flex items-center gap-2 text-sm"><Braces className="h-4 w-4 text-primary" /> REST endpoints</CardTitle></CardHeader>
            <CardContent className="space-y-2">
              {ENDPOINTS.map((e) => (
                <div key={e.path} className="rounded-md border p-2">
                  <p className="font-mono text-[11px]"><Badge variant="outline" className={`mr-1.5 text-[10px] ${e.method === 'GET' ? 'border-emerald-200 bg-emerald-50 text-emerald-700' : 'border-amber-200 bg-amber-50 text-amber-700'}`}>{e.method}</Badge>{e.path}</p>
                  <p className="mt-1 text-[11px] text-muted-foreground">{e.desc}</p>
                </div>
              ))}
              <p className="text-[10.5px] leading-relaxed text-muted-foreground">
                Production deployments secure these endpoints with OAuth2 client-credentials and serve
                <span className="font-mono"> application/ld+json</span> content negotiation, per the ONE Record official API spec (IATA-Cargo/ONE-Record).
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm">Manual sync (single AWB)</CardTitle>
              <p className="text-[10.5px] leading-relaxed text-muted-foreground">
                One-off catch-up for a specific AWB. When auto sync is ON (Admin → Protocol), the server scheduler covers every changed and missing AWB automatically; each run is logged to the switchboard as SYNC.
              </p>
            </CardHeader>
            <CardContent className="flex gap-2">
              <Input value={syncAwb} onChange={(e) => setSyncAwb(e.target.value)} placeholder="555-45600122" className="h-9 font-mono text-xs" />
              <Button onClick={sync} disabled={busy} size="sm" className="h-9 gap-1"><CloudDownload className="h-3.5 w-3.5" /> Sync</Button>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-sm">Logistics objects</CardTitle>
              <div className="flex items-center gap-1.5">
                <Select value={typeFilter} onValueChange={setTypeFilter}>
                  <SelectTrigger className="h-7 w-36 text-[11px]"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="ALL">All types</SelectItem>
                    {(data?.types ?? ['Piece', 'Shipment', 'Waybill', 'Party', 'LogisticsEvent']).map((t) => <SelectItem key={t} value={t}>{t}</SelectItem>)}
                  </SelectContent>
                </Select>
                <Button variant="outline" size="icon" className="h-7 w-7" onClick={load}><RefreshCw className="h-3.5 w-3.5" /></Button>
              </div>
            </CardHeader>
            <CardContent className="max-h-72 overflow-y-auto scroll-thin">
              {!data && <Skeleton className="h-40" />}
              {data && (
                <Table>
                  <TableHeader>
                    <TableRow><TableHead className="text-[11px]">Object</TableHead><TableHead className="text-[11px]">Type</TableHead><TableHead className="text-right text-[11px]">v</TableHead></TableRow>
                  </TableHeader>
                  <TableBody>
                    {data.objects.map((o) => (
                      <TableRow key={o.id} onClick={() => setSelectedUri(o.uri)} className={`cursor-pointer ${selectedUri === o.uri ? 'bg-primary/5' : ''}`}>
                        <TableCell className="max-w-52 truncate py-1.5 font-mono text-[10.5px]" title={o.uri}>{o.uri}</TableCell>
                        <TableCell className="py-1.5"><Badge variant="outline" className="text-[10px]">{o.type}</Badge></TableCell>
                        <TableCell className="py-1.5 text-right font-mono text-[11px]">{o.version}</TableCell>
                      </TableRow>
                    ))}
                    {data.objects.length === 0 && <TableRow><TableCell colSpan={3} className="py-6 text-center text-xs text-muted-foreground">No objects · sync an AWB above</TableCell></TableRow>}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>
        </div>

        {/* right: payload viewer + event composer */}
        <div className="space-y-4 lg:col-span-3">
          <Card>
            <CardHeader className="flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-sm">JSON-LD payload</CardTitle>
              {selected && <Badge variant="outline" className="font-mono text-[10px]">{selected.type} · v{selected.version} · {fmtDate(selected.updatedAt)}</Badge>}
            </CardHeader>
            <CardContent>
              {!selected && <p className="py-10 text-center text-sm text-muted-foreground">Select an object to inspect its JSON-LD</p>}
              {selected && (
                <pre className="max-h-96 overflow-auto scroll-thin rounded-md bg-stone-950 p-3 text-[11px] leading-relaxed text-emerald-200">
                  {prettyPayload}
                </pre>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-2"><CardTitle className="flex items-center gap-2 text-sm"><Plus className="h-4 w-4 text-primary" /> Attach a LogisticsEvent</CardTitle></CardHeader>
            <CardContent className="grid gap-2 sm:grid-cols-4">
              <Select value={evCode} onValueChange={setEvCode}>
                <SelectTrigger className="h-9 text-xs"><SelectValue placeholder="FSU code" /></SelectTrigger>
                <SelectContent>{FSU_CODES.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}</SelectContent>
              </Select>
              <Input value={evStation} onChange={(e) => setEvStation(e.target.value.toUpperCase())} placeholder="Station" className="h-9 font-mono text-xs" maxLength={3} />
              <Input value={evRemark} onChange={(e) => setEvRemark(e.target.value)} placeholder="Remark (optional)" className="h-9 text-xs sm:col-span-2" />
              <Button onClick={postEvent} disabled={busy || !selected} className="h-9 sm:col-span-4">POST event → {selected ? selected.type : 'select object'}</Button>
              <p className="text-[10.5px] text-muted-foreground sm:col-span-4">C-IMP FSU codes map to the ONE Record event vocabulary automatically (RCS → Storage, DEP → Departure, DLV → Delivery…).</p>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  )
}
