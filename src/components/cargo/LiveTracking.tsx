'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { io, type Socket } from 'socket.io-client'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Progress } from '@/components/ui/progress'
import { Activity, AlertTriangle, Plane, PlaneTakeoff, Radio, Search, ShieldAlert, Weight } from 'lucide-react'
import { StatusBadge, DgrBadge, TagBadge } from './shared'
import { api, fmtDate } from './client-api'

// ---------------- types ----------------

interface LiveShipment {
  number: string
  origin: string
  destination: string
  status: string
  pieces: number
  weightKg: number
  commodity: string
  isDgr: boolean
  lastStation?: string
  lastEventTime?: string
}

interface Snapshot {
  serverTime: string
  shipments: LiveShipment[]
  kpis: { active: number; inAir: number; delivered24h: number; tonnageInAir: number }
}

interface FeedItem {
  id: string
  kind: 'FSU' | 'MOVE' | 'ALERT'
  number?: string
  route?: string
  title: string
  detail?: string
  station?: string
  risk?: string
  program?: string
  ts: string
}

interface TrackDetail {
  number: string
  origin: string
  destination: string
  status: string
  pieces: number
  weightKg: number
  events: Array<{ status: string; station: string; remarks: string | null; eventTime: string }>
}

const STAGES = ['BKD', 'FOH', 'RCS', 'MAN', 'DEP', 'ARR', 'RCF', 'NFD', 'DLV']

function stagePct(status: string): number {
  const idx = STAGES.indexOf(status)
  if (idx < 0) return 4
  return Math.round((idx / (STAGES.length - 1)) * 100)
}

export function LiveTracking({ refreshToken }: { refreshToken: number }) {
  const [snap, setSnap] = useState<Snapshot | null>(null)
  const [live, setLive] = useState<Record<string, LiveShipment & { progressPct?: number; pulse?: boolean }>>({})
  const [feed, setFeed] = useState<FeedItem[]>([])
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState<string | null>(null)
  const [detail, setDetail] = useState<TrackDetail | null>(null)
  const [connected, setConnected] = useState(false)
  const socketRef = useRef<Socket | null>(null)
  const feedId = useRef(0)

  const toggleSelect = (n: string) => {
    if (selected === n) {
      setSelected(null)
      setDetail(null)
    } else {
      setSelected(n)
      setDetail(null)
    }
  }

  const pushFeed = useCallback((item: Omit<FeedItem, 'id'>) => {
    feedId.current += 1
    const withId: FeedItem = { ...item, id: `f${feedId.current}-${Date.now()}` }
    setFeed((prev) => [withId, ...prev].slice(0, 40))
  }, [])

  // initial snapshot via REST
  useEffect(() => {
    api<Snapshot>('/api/tracking/live')
      .then((d) => {
        setSnap(d)
        setLive(Object.fromEntries(d.shipments.map((s) => [s.number, { ...s, progressPct: stagePct(s.status) }])))
      })
      .catch(() => {})
  }, [refreshToken])

  // socket live stream
  useEffect(() => {
    let cancelled = false
    const socket = io('/?XTransformPort=3003', { path: '/', transports: ['polling', 'websocket'], reconnectionDelay: 2000 })
    socketRef.current = socket

    socket.on('connect', () => { if (!cancelled) setConnected(true) })
    socket.on('disconnect', () => { if (!cancelled) setConnected(false) })

    socket.on('snapshot', (d: Snapshot) => {
      if (cancelled) return
      setSnap(d)
      setLive((prev) => ({
        ...Object.fromEntries(d.shipments.map((s) => [s.number, { ...s, progressPct: stagePct(s.status) }])),
        // keep live progress of shipments the snapshot may have missed
        ...Object.fromEntries(Object.entries(prev).filter(([, v]) => v.status === 'DEP').filter(([k]) => d.shipments.some((s) => s.number === k))),
      }))
    })

    socket.on('track:update', (d: { number: string; status: string; progressPct: number; station: string; route: string; ts: number }) => {
      if (cancelled) return
      setLive((prev) => ({
        ...prev,
        [d.number]: {
          ...(prev[d.number] ?? { number: d.number, origin: d.route.split('-')[0], destination: d.route.split('-')[1], status: d.status, pieces: 0, weightKg: 0, commodity: 'GEN', isDgr: false }),
          status: d.status,
          progressPct: d.progressPct,
          pulse: true,
        },
      }))
      pushFeed({ kind: 'MOVE', number: d.number, route: d.route, title: `${d.number} · ${d.status}`, detail: `in-flight progress ${d.progressPct}%`, station: d.station, ts: new Date(d.ts).toISOString() })
      setTimeout(() => setLive((prev) => (prev[d.number] ? { ...prev, [d.number]: { ...prev[d.number], pulse: false } } : prev)), 1200)
    })

    socket.on('fsu:event', (d: { number: string; from: string; to: string; station: string; remarks: string; eventTime: string; route: string }) => {
      if (cancelled) return
      setLive((prev) => ({
        ...prev,
        [d.number]: {
          ...(prev[d.number] ?? { number: d.number, origin: d.route.split('-')[0], destination: d.route.split('-')[1], pieces: 0, weightKg: 0, commodity: 'GEN', isDgr: false }),
          status: d.to,
          progressPct: stagePct(d.to),
          pulse: true,
        },
      }))
      pushFeed({ kind: 'FSU', number: d.number, route: d.route, title: `${d.number} · ${d.from} → ${d.to}`, detail: d.remarks, station: d.station, ts: d.eventTime })
      if (selected === d.number) socket.emit('track:subscribe', d.number)
      setTimeout(() => setLive((prev) => (prev[d.number] ? { ...prev, [d.number]: { ...prev[d.number], pulse: false } } : prev)), 1500)
    })

    socket.on('placi:alert', (d: { risk: string; msg: string; program: string; awb: string; route: string; ts: string }) => {
      if (cancelled) return
      pushFeed({ kind: 'ALERT', number: d.awb, route: d.route, title: `${d.program.replace('_', '-')} · ${d.risk} risk`, detail: d.msg, risk: d.risk, program: d.program, ts: d.ts })
    })

    socket.on('kpi:tick', (d: { active: number; inAir: number; delivered24h: number }) => {
      if (cancelled) return
      setSnap((prev) => (prev ? { ...prev, kpis: { active: d.active, inAir: d.inAir, delivered24h: d.delivered24h, tonnageInAir: prev.kpis.tonnageInAir } } : prev))
    })

    return () => {
      cancelled = true
      socket.close()
      socketRef.current = null
    }
  }, [pushFeed, selected])

  // detail subscription
  useEffect(() => {
    if (!selected) return
    const socket = socketRef.current
    if (!socket) return
    const handler = (d: TrackDetail) => { if (d.number === selected) setDetail(d) }
    socket.on('track:detail', handler)
    socket.emit('track:subscribe', selected)
    return () => { socket.off('track:detail', handler) }
  }, [selected])

  const shipments = useMemo(() => {
    const rows = Object.values(live)
    const filtered = query ? rows.filter((r) => r.number.toLowerCase().includes(query.toLowerCase()) || `${r.origin}-${r.destination}`.toLowerCase().includes(query.toLowerCase())) : rows
    return filtered.sort((a, b) => (b.progressPct ?? 0) - (a.progressPct ?? 0))
  }, [live, query])

  const alertCount = feed.filter((f) => f.kind === 'ALERT').length

  if (!snap) {
    return (
      <div className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">{[...Array(4)].map((_, i) => <Skeleton key={i} className="h-24" />)}</div>
        <Skeleton className="h-96" />
      </div>
    )
  }

  const kpis = [
    { title: 'Active shipments', value: snap.kpis.active, icon: Activity, sub: 'live board' },
    { title: 'In the air', value: snap.kpis.inAir, icon: Plane, sub: 'DEP status' },
    { title: 'Delivered (24h)', value: snap.kpis.delivered24h, icon: PlaneTakeoff, sub: 'DLV events' },
    { title: 'Tonnage airborne', value: `${snap.kpis.tonnageInAir} t`, icon: Weight, sub: 'chargeable' },
  ]

  return (
    <div className="space-y-4">
      {/* connection + KPIs */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {kpis.map((k) => (
          <Card key={k.title} className="p-4">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-xs text-muted-foreground">{k.title}</p>
                <p className="mt-1 text-2xl font-semibold tracking-tight">{k.value}</p>
                <p className="text-[11px] text-muted-foreground">{k.sub}</p>
              </div>
              <k.icon className="h-5 w-5 text-primary/60" />
            </div>
          </Card>
        ))}
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        {/* board */}
        <Card className="lg:col-span-2">
          <CardHeader className="flex-row items-center justify-between space-y-0 pb-3">
            <CardTitle className="flex items-center gap-2 text-sm">
              Live Operations Board
              <Badge variant="outline" className={connected ? 'border-green-300 bg-green-50 text-green-700' : 'border-amber-300 bg-amber-50 text-amber-700'}>
                <Radio className="mr-1 h-3 w-3" />{connected ? 'LIVE socket' : 'reconnecting…'}
              </Badge>
              {alertCount > 0 && <Badge variant="outline" className="border-red-300 bg-red-50 text-red-700"><ShieldAlert className="mr-1 h-3 w-3" />{alertCount} alerts</Badge>}
            </CardTitle>
            <div className="relative w-44 sm:w-60">
              <Search className="absolute left-2 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
              <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="AWB / route…" className="h-8 pl-7 text-xs" />
            </div>
          </CardHeader>
          <CardContent className="max-h-[560px] space-y-2.5 overflow-y-auto scroll-thin pr-2">
            {shipments.length === 0 && <p className="py-8 text-center text-sm text-muted-foreground">No active shipments · issue an AWB or wait for the simulator.</p>}
            {shipments.map((s) => (
              <button
                key={s.number}
                onClick={() => toggleSelect(s.number)}
                className={`w-full rounded-lg border p-3 text-left transition-all hover:border-primary/40 hover:shadow-sm ${selected === s.number ? 'border-primary/60 bg-primary/5' : ''} ${s.pulse ? 'ring-2 ring-primary/30' : ''}`}
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-xs font-bold">{s.number}</span>
                  {s.isDgr && <DgrBadge />}
                  <StatusBadge status={s.status} />
                  <span className="ml-auto text-[11px] text-muted-foreground">{s.origin} → {s.destination}</span>
                </div>
                <div className="mt-2 flex items-center gap-2">
                  <span className="font-mono text-[10px] text-muted-foreground">{s.origin}</span>
                  <div className="relative flex-1">
                    <Progress value={s.progressPct ?? stagePct(s.status)} className="h-1.5" />
                    <PlaneTakeoff className="absolute -top-1 h-3.5 w-3.5 text-primary transition-all" style={{ left: `calc(${Math.min(96, s.progressPct ?? stagePct(s.status))}% - 7px)` }} />
                  </div>
                  <span className="font-mono text-[10px] text-muted-foreground">{s.destination}</span>
                </div>
                <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
                  <span>{s.pieces} pcs</span>
                  <span>{s.weightKg ? `${s.weightKg.toLocaleString()} kg` : ''}</span>
                  <span className="font-mono">{s.commodity}</span>
                  {s.lastStation && <span>· {s.lastStation}</span>}
                </div>

                {selected === s.number && (
                  <div className="mt-3 space-y-1.5 rounded-md bg-muted/50 p-2.5" onClick={(e) => e.stopPropagation()}>
                    {!detail && <p className="text-[11px] text-muted-foreground">Loading journey…</p>}
                    {detail?.events.map((e, i) => (
                      <div key={i} className="flex items-start gap-2 text-[11px]">
                        <StatusBadge status={e.status} />
                        <div className="min-w-0 flex-1">
                          <p className="truncate">{e.remarks ?? '-'}</p>
                          <p className="text-[10px] text-muted-foreground">{e.station} · {fmtDate(e.eventTime)}</p>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </button>
            ))}
          </CardContent>
        </Card>

        {/* feed + alerts */}
        <div className="space-y-4">
          <Card>
            <CardHeader className="pb-2"><CardTitle className="flex items-center gap-2 text-sm"><Activity className="h-4 w-4 text-primary" /> Live Event Feed</CardTitle></CardHeader>
            <CardContent className="max-h-72 space-y-1.5 overflow-y-auto scroll-thin">
              {feed.length === 0 && <p className="py-4 text-center text-xs text-muted-foreground">Waiting for live events…</p>}
              {feed.map((f) => (
                <div key={f.id} className={`rounded-md border p-2 ${f.kind === 'ALERT' ? (f.risk === 'HIGH' ? 'border-red-200 bg-red-50' : 'border-amber-200 bg-amber-50') : ''}`}>
                  <div className="flex items-center gap-1.5">
                    {f.kind === 'FSU' && <StatusBadge status={f.title.split(' · ')[1] ?? ''} />}
                    {f.kind === 'MOVE' && <TagBadge label="PROCESSED" text="MOVE" />}
                    {f.kind === 'ALERT' && <ShieldAlert className={`h-3.5 w-3.5 ${f.risk === 'HIGH' ? 'text-red-600' : 'text-amber-600'}`} />}
                    <span className="truncate font-mono text-[11px] font-semibold">{f.title}</span>
                    <span className="ml-auto shrink-0 text-[10px] text-muted-foreground">{fmtDate(f.ts)}</span>
                  </div>
                  {f.detail && <p className="mt-0.5 text-[11px] text-muted-foreground">{f.detail}</p>}
                </div>
              ))}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-2"><CardTitle className="flex items-center gap-2 text-sm"><AlertTriangle className="h-4 w-4 text-amber-500" /> PLACI / Customs Watch</CardTitle></CardHeader>
            <CardContent>
              <p className="text-[11px] text-muted-foreground">Risk alerts from ICS2-EU · PACT-CA · PLACI-GB · PLACI-UAE pre-load screening appear here in real time.</p>
              {feed.filter((f) => f.kind === 'ALERT').length === 0 && <p className="mt-3 rounded-md border border-dashed p-3 text-center text-[11px] text-muted-foreground">No customs alerts right now</p>}
              <div className="mt-3 space-y-1.5">
                {feed.filter((f) => f.kind === 'ALERT').slice(0, 5).map((f) => (
                  <div key={f.id} className={`rounded-md border p-2 text-[11px] ${f.risk === 'HIGH' ? 'border-red-200 bg-red-50' : 'border-amber-200 bg-amber-50'}`}>
                    <p className="font-mono font-semibold">{f.program?.replace('_', '-')} · {f.number}</p>
                    <p className="text-muted-foreground">{f.detail}</p>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  )
}
