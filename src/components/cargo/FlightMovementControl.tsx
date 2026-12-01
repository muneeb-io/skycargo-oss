'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { AlertTriangle, Copy, Link2, MessageSquareText, Plane, RefreshCw, Send, Waypoints } from 'lucide-react'
import { TagBadge } from './shared'
import { api } from './client-api'
import { useTimeDisplay } from './time-mode'
import { hourInZone } from '@/lib/cargo/tz'
import { decodeServiceType } from '@/lib/iata/ssim-reference'

/** SSIM Appendix C service-type decode for the detail header chip. */
function svcInfo(code: string) {
  return decodeServiceType(code)
}

/**
 * FLIGHT MOVEMENT CONTROL — the classic tails x timeline board.
 * Left column = aircraft tails (rotation-planned), top = the time axis,
 * bars = flight legs positioned by STD/STA, the red line = NOW and it
 * keeps moving with the clock (line re-renders every 30 s, board data
 * polls every 60 s). Clicking a leg opens the classic detail block:
 * cargo booked · doc pipeline (BKD/FOH/PRE/MAN/DEP) · revenue projection
 * · connections onto the next flight · irregularities.
 */

interface Leg {
  id: string
  flightNo: string
  origin: string
  destination: string
  std: string
  sta: string
  status: string
  bookedKg: number
  pieces: number
  ulds: number
  awbCount: number
  revenue: number
  loadPct: number
  irr: number
  pipeline: Record<string, number>
}

interface Board {
  now: string
  from: string
  to: string
  rows: Array<{ tail: string; type: string; legs: Leg[] }>
  summary: { flights: number; tails: number; bookedKg: number; revenue: number; irregularLegs: number }
}

interface Detail {
  flight: { id: string; flightNo: string; origin: string; destination: string; std: string; sta: string; status: string; aircraftTypeCode: string; serviceType?: string | null; maxPayloadKg: number }
  cargo: { bookedKg: number; pieces: number; ulds: number; awbCount: number; loadPct: number; maxPayloadKg: number }
  pipeline: Record<string, number>
  revenue: { total: number; ratedCount: number; awbCount: number; currency: string }
  notocCount: number
  manifestCount: number
  connections: Array<{ awb: string; viaTo: string; pieces: number; kg: number; nextFlight: string | null; nextStd: string | null; nextTo: string | null; layoverH: number | null }>
  irregularities: Array<{ reference: string; type: string; status: string; pieces: number; description: string; station: string; createdAt: string }>
  awbs: Array<{ number: string; origin: string; destination: string; pieces: number; kg: number; status: string; commodity: string; shc: string; charge: number; transit: boolean }>
}

/** AHM 780 aircraft movement message data · GET /api/flight-movement/mvt */
interface MvtData {
  flight: {
    id: string
    flightNo: string
    origin: string
    destination: string
    std: string
    sta: string
    status: string
    aircraftTypeCode: string
    actualOffBlock: string | null
    actualAirborne: string | null
    actualTouchdown: string | null
    actualOnBlock: string | null
    movementDelays: { code: string; alpha: string; minutes?: number }[]
    movementSource: string | null
  }
  messages: { departure?: string; arrival?: string; delay?: string }
}

interface MvtIngestResult {
  applied: { field: string; from: string | null; to: string }[]
  acknowledged: string
  parsed: { kind: string; correction: boolean; errors: string[]; warnings: string[] }
}

/** AHM 744 delay-code catalogue · GET /api/iata/delay-codes */
interface DelayCatalogEntry { code: string; alpha: string; title: string; description: string }
interface DelayCatalog { groups: { group: string; codes: DelayCatalogEntry[] }[] }

// classic status palette: muted, 1px darker border, white legible label
const LEG_STYLE: Record<string, string> = {
  SCHEDULED: 'bg-blue-600/85 border-blue-700 text-white',
  BOARDING: 'bg-amber-500/90 border-amber-600 text-white',
  DEPARTED: 'bg-emerald-600/85 border-emerald-700 text-white',
  ARRIVED: 'bg-slate-500/85 border-slate-600 text-white',
  CLOSED: 'bg-zinc-400/80 border-zinc-500 text-zinc-900',
}
const LEG_FALLBACK = 'bg-secondary border-border text-secondary-foreground'

const WINDOWS = [
  { label: '24H', back: 6, ahead: 18 },
  { label: '48H', back: 12, ahead: 36 },
  { label: '7D', back: 24, ahead: 144 },
]
const ZOOMS = [28, 48, 96]
const LABEL_COL = 156 // px, sticky left column

const money = (n: number, ccy = 'USD') => `${ccy} ${n.toLocaleString([], { maximumFractionDigits: 0 })}`

export function FlightMovementControl({ refreshToken }: { refreshToken: number }) {
  // GLOBAL TIME DISPLAY (user spec: base station / local station / UTC).
  // The board grid + day header render on the ACTIVE MODE's zone; every leg
  // detail renders STD in the ORIGIN station time and STA in the DESTINATION
  // station time when LOCAL mode is selected (LOCAL mode = "origin per
  // origin, destination per destination"). UTC mode shows Zulu everywhere.
  const tf = useTimeDisplay()
  const utcAxis = tf.mode === 'UTC'
  const fmtDTS = (iso: string | Date, station?: string | null) => tf.fmt(iso, station, 'dt')
  const [winIdx, setWinIdx] = useState(1) // 48H default
  const [zoomIdx, setZoomIdx] = useState(1) // 48 px/h default
  const [board, setBoard] = useState<Board | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [selected, setSelected] = useState<string | null>(null)
  const [detail, setDetail] = useState<Detail | null>(null)
  const [detailErr, setDetailErr] = useState<string | null>(null)
  const [mvt, setMvt] = useState<MvtData | null>(null)
  const [mvtPaste, setMvtPaste] = useState('')
  const [mvtBusy, setMvtBusy] = useState(false)
  const [mvtNote, setMvtNote] = useState<{ ok: boolean; text: string } | null>(null)
  // AHM 744 catalogue — resolves delay chips to their official titles
  const [delayCat, setDelayCat] = useState<Map<string, DelayCatalogEntry>>(new Map())
  const [tick, setTick] = useState(() => Date.now())
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const autoScrolled = useRef(false)

  const win = WINDOWS[winIdx]
  const px = ZOOMS[zoomIdx]

  const fetchBoard = useCallback(async () => {
    try {
      const b = await api<Board>(`/api/flight-movement?back=${win.back}&ahead=${win.ahead}`)
      setBoard(b)
      setError(null)
      setUpdatedAt(new Date())
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load movement board')
    }
  }, [win.back, win.ahead])

  // board data: refresh on mount / window change / outer refresh + 60s poll (auto-follows the clock)
  useEffect(() => { autoScrolled.current = false; void fetchBoard() }, [fetchBoard, refreshToken])
  useEffect(() => {
    const t = setInterval(() => { if (document.visibilityState === 'visible') void fetchBoard() }, 60_000)
    return () => clearInterval(t)
  }, [fetchBoard])
  // NOW line: moves with the clock, re-render every 30 s
  useEffect(() => {
    const t = setInterval(() => setTick(Date.now()), 30_000)
    return () => clearInterval(t)
  }, [])
  // AHM 744 delay-code catalogue (loaded once · powers delay chip titles)
  useEffect(() => {
    api<DelayCatalog>('/api/iata/delay-codes')
      .then((c) => setDelayCat(new Map(c.groups.flatMap((g) => g.codes).map((e) => [e.code, e]))))
      .catch(() => setDelayCat(new Map())) // chips degrade to raw codes
  }, [])
  // selected leg detail
  useEffect(() => {
    setDetail(null)
    setDetailErr(null)
    setMvt(null)
    setMvtNote(null)
    setMvtPaste('')
    if (!selected) return
    api<Detail>(`/api/flight-movement?detail=${selected}`)
      .then(setDetail)
      .catch((e) => setDetailErr(e instanceof Error ? e.message : 'Failed to load flight detail'))
    api<MvtData>(`/api/flight-movement/mvt?flightId=${selected}`)
      .then(setMvt)
      .catch(() => setMvt(null)) // MVT block degrades silently
  }, [selected])

  const copyText = (t: string) => {
    void navigator.clipboard?.writeText(t).then(() => setMvtNote({ ok: true, text: 'Copied to clipboard' }))
  }

  const ingestMvt = async () => {
    if (!selected || mvtPaste.trim().length < 10) return
    setMvtBusy(true)
    setMvtNote(null)
    try {
      const r = await api<MvtIngestResult>('/api/flight-movement/mvt', { method: 'POST', body: { text: mvtPaste, flightId: selected } })
      const kind = r.parsed?.kind ? ` (${r.parsed.kind})` : ''
      const errs = r.parsed?.errors?.length ? ` · ${r.parsed.errors.length} element warning(s)` : ''
      setMvtNote({ ok: true, text: `${r.acknowledged ?? 'MVT accepted'}${kind}${errs}` })
      setMvtPaste('')
      const [d, m] = await Promise.all([
        api<Detail>(`/api/flight-movement?detail=${selected}`),
        api<MvtData>(`/api/flight-movement/mvt?flightId=${selected}`),
      ])
      setDetail(d)
      setMvt(m)
      void fetchBoard()
    } catch (e) {
      setMvtNote({ ok: false, text: e instanceof Error ? e.message : 'MVT ingest failed' })
    } finally {
      setMvtBusy(false)
    }
  }

  // geometry
  const fromMs = board ? new Date(board.from).getTime() : 0
  const toMs = board ? new Date(board.to).getTime() : 0
  const gridWidth = Math.max(1, Math.round(((toMs - fromMs) / 36e5) * px))
  const nowX = Math.round(((tick - fromMs) / 36e5) * px)

  // day boundary cells for the classic date header (grid zone follows the
  // selected time display: UTC midnights in UTC mode, browser-local in BASE)
  const dayCells = useMemo(() => {
    if (!board) return []
    const cells: Array<{ label: string; x: number; w: number }> = []
    const d = new Date(fromMs)
    if (utcAxis) d.setUTCHours(0, 0, 0, 0)
    else d.setHours(0, 0, 0, 0)
    while (d.getTime() < toMs) {
      const end = Math.min(d.getTime() + 86_400_000, toMs)
      const x = Math.max(0, Math.round(((d.getTime() - fromMs) / 36e5) * px))
      const w = Math.round(((end - Math.max(d.getTime(), fromMs)) / 36e5) * px)
      if (w > 0) cells.push({ label: tf.fmt(d, null, 'd').toUpperCase(), x, w })
      if (utcAxis) d.setUTCHours(0, 0, 0, 0)
      else d.setHours(0, 0, 0, 0)
      d.setTime(d.getTime() + 86_400_000)
      if (utcAxis) d.setUTCHours(0, 0, 0, 0)
      else d.setHours(0, 0, 0, 0)
    }
    return cells
  }, [board, fromMs, toMs, px, tf, utcAxis])

  // hour ticks on the classic hour header — labels follow the display mode
  // (UTC hour in UTC mode, base-station hour otherwise; skip labels that do
  // not fit at the current zoom)
  const hourTicks = useMemo(() => {
    if (!board) return []
    const step = px >= 48 ? 1 : px >= 28 ? 2 : 4
    const ticks: Array<{ label: string; x: number; major: boolean }> = []
    const d = new Date(fromMs)
    if (utcAxis) d.setUTCMinutes(0, 0, 0)
    else d.setMinutes(0, 0, 0)
    while (d.getTime() <= toMs) {
      const h = utcAxis ? d.getUTCHours() : hourInZone(d, tf.zoneOf(null))
      ticks.push({
        label: String(h).padStart(2, '0'),
        x: Math.round(((d.getTime() - fromMs) / 36e5) * px),
        major: h === 0,
      })
      d.setTime(d.getTime() + step * 36e5)
    }
    return ticks
  }, [board, fromMs, toMs, px, tf, utcAxis])

  // auto-scroll the board so NOW sits near the left third (classic view opens on today)
  useEffect(() => {
    if (board && !autoScrolled.current && scrollRef.current) {
      autoScrolled.current = true
      const el = scrollRef.current
      el.scrollLeft = Math.max(0, nowX - (el.clientWidth - LABEL_COL) / 3)
    }
  }, [board, nowX])

  const scrollTopx = () => {
    const el = scrollRef.current
    if (el) el.scrollLeft = Math.max(0, nowX - (el.clientWidth - LABEL_COL) / 3)
  }

  const summary = board?.summary
  const loading = !board && !error

  return (
    <div className="space-y-4">
      {/* toolbar · classic board controls */}
      <div className="flex flex-wrap items-center gap-2 rounded-xl border bg-card p-3">
        <Waypoints className="h-4 w-4 shrink-0 text-muted-foreground" />
        <span className="text-xs font-semibold uppercase tracking-wide">Window</span>
        <div className="flex overflow-hidden rounded-md border">
          {WINDOWS.map((w, i) => (
            <button key={w.label} onClick={() => setWinIdx(i)}
              className={`px-2.5 py-1 text-xs font-medium transition-colors ${i === winIdx ? 'bg-primary text-primary-foreground' : 'bg-background hover:bg-secondary'}`}>
              {w.label}
            </button>
          ))}
        </div>
        <span className="ml-2 text-xs font-semibold uppercase tracking-wide">Zoom</span>
        <div className="flex overflow-hidden rounded-md border">
          {ZOOMS.map((z, i) => (
            <button key={z} onClick={() => setZoomIdx(i)} title={`${z} px per hour`}
              className={`px-2.5 py-1 text-xs font-medium transition-colors ${i === zoomIdx ? 'bg-primary text-primary-foreground' : 'bg-background hover:bg-secondary'}`}>
              {z}px/h
            </button>
          ))}
        </div>
        <Button size="sm" variant="outline" className="h-7 gap-1.5 text-xs" onClick={scrollTopx}>
          <Plane className="h-3.5 w-3.5" /> Now
        </Button>
        <Button size="sm" variant="outline" className="h-7 gap-1.5 text-xs" onClick={() => void fetchBoard()}>
          <RefreshCw className="h-3.5 w-3.5" /> Refresh
        </Button>
        {summary && (
          <div className="ml-auto flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-[11px] text-muted-foreground">
            <span>{summary.flights} legs · {summary.tails} tails</span>
            <span>booked {summary.bookedKg.toLocaleString()} kg</span>
            <span>{money(summary.revenue)}</span>
            {summary.irregularLegs > 0 && <span className="font-semibold text-red-600">{summary.irregularLegs} irregular</span>}
            {updatedAt && <span>upd {tf.fmt(updatedAt, null, 'hm')}</span>}
          </div>
        )}
      </div>

      {/* legend */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
        <span className="font-semibold uppercase tracking-wide">Legend:</span>
        {Object.entries(LEG_STYLE).map(([k, v]) => (
          <span key={k} className="inline-flex items-center gap-1.5">
            <span className={`inline-block h-3 w-5 rounded-[2px] border ${v}`} /> {k}
          </span>
        ))}
        <span className="inline-flex items-center gap-1.5">
          <span className="inline-block h-3 w-5 rounded-[2px] border bg-red-600/85 border-red-700" /> irregular (disc / offload / overbook)
        </span>
        <span className="inline-flex items-center gap-1.5"><span className="inline-block h-3.5 w-0.5 bg-red-500" /> NOW</span>
      </div>

      {error && (
        <Card><CardContent className="flex flex-col items-start gap-3 p-6">
          <p className="flex items-center gap-2 font-semibold text-red-600"><AlertTriangle className="h-5 w-5" /> {error}</p>
          <Button size="sm" variant="outline" onClick={() => void fetchBoard()}>Retry</Button>
        </CardContent></Card>
      )}

      {/* THE BOARD · tails x timeline */}
      <div className="overflow-hidden rounded-xl border bg-card">
        <div ref={scrollRef} className="overflow-x-auto scroll-thin">
          <div className="relative" style={{ width: LABEL_COL + gridWidth }}>
            {/* date header (day cells) + hour header — classic two-row time axis */}
            <div className="sticky top-0 z-30 border-b bg-card">
              <div className="flex">
                <div className="sticky left-0 z-40 flex shrink-0 items-end border-r bg-card px-3 pb-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground" style={{ width: LABEL_COL }}>
                  Tails · fleet
                </div>
                <div className="relative" style={{ width: gridWidth }}>
                  {dayCells.map((c) => (
                    <div key={c.label + c.x} className="absolute top-0 h-6 border-l border-foreground/30 text-center text-[10px] font-bold leading-6 tracking-wide"
                      style={{ left: c.x, width: c.w }}>
                      {c.label}
                    </div>
                  ))}
                </div>
              </div>
              <div className="flex border-t border-border/60">
                <div className="sticky left-0 z-40 shrink-0 border-r bg-card" style={{ width: LABEL_COL }} />
                <div className="relative h-5" style={{ width: gridWidth }}>
                  {hourTicks.map((t, i) => (
                    <div key={i} className={`absolute top-0 text-[9px] leading-5 ${t.major ? 'font-bold text-foreground' : 'text-muted-foreground'}`}
                      style={{ left: t.x + 2 }}>
                      {t.label}
                    </div>
                  ))}
                </div>
              </div>
            </div>

            {loading && (
              <div className="space-y-2 p-4">
                {[...Array(4)].map((_, i) => <Skeleton key={i} className="h-10 w-full" />)}
              </div>
            )}

            {board && board.rows.length === 0 && (
              <p className="px-6 py-10 text-center text-sm text-muted-foreground">
                No flights inside the {win.label} window · import SSIM or create flights in the Flights module to populate the movement board
              </p>
            )}

            {board && board.rows.map((row) => (
              <div key={row.tail} className="flex border-b border-border/60 last:border-b-0">
                {/* tail column · sticky left */}
                <div className="sticky left-0 z-20 shrink-0 border-r bg-card px-3 py-2" style={{ width: LABEL_COL }}>
                  <p className="font-mono text-xs font-bold tracking-wide">{row.tail}</p>
                  <p className="text-[10px] text-muted-foreground">{row.type} · {row.legs.length} leg{row.legs.length === 1 ? '' : 's'}</p>
                </div>
                {/* timeline lane · hour grid */}
                <div className="relative h-11"
                  style={{
                    width: gridWidth,
                    backgroundImage: `repeating-linear-gradient(to right, var(--border) 0, var(--border) 1px, transparent 1px, transparent ${px}px)`,
                  }}>
                  {row.legs.map((leg) => {
                    const x = Math.round(((new Date(leg.std).getTime() - fromMs) / 36e5) * px)
                    const w = Math.max(26, Math.round(((new Date(leg.sta).getTime() - new Date(leg.std).getTime()) / 36e5) * px))
                    const style = LEG_STYLE[leg.status] ?? LEG_FALLBACK
                    const isIrregular = leg.irr > 0
                    return (
                      <button key={leg.id}
                        onClick={() => setSelected(leg.id === selected ? null : leg.id)}
                        title={`${leg.flightNo} ${leg.origin}-${leg.destination} · STD ${tf.fmt(leg.std, leg.origin, 'hm')} STA ${tf.fmt(leg.sta, leg.destination, 'hm')} · ${leg.status}\nBooked ${leg.bookedKg.toLocaleString()} kg · ${leg.awbCount} AWB · ${leg.ulds} ULD · LF ${leg.loadPct}%\nRevenue ${money(leg.revenue)}${isIrregular ? `\nIrregularities: ${leg.irr}` : ''}`}
                        className={`absolute flex flex-col justify-center overflow-hidden rounded-[3px] border px-1.5 text-left transition-shadow hover:shadow-md ${style} ${isIrregular ? 'ring-2 ring-red-500 ring-offset-0' : ''} ${selected === leg.id ? 'outline outline-2 outline-offset-1 outline-foreground' : ''}`}
                        style={{ left: x, width: w, top: 7, height: 30 }}>
                        <span className="truncate font-mono text-[10px] font-bold leading-tight">{leg.flightNo}{isIrregular ? ' ⚠' : ''}</span>
                        {w >= 74 && <span className="truncate text-[9px] leading-tight opacity-90">{leg.origin}-{leg.destination} · {(leg.bookedKg / 1000).toFixed(1)}t</span>}
                      </button>
                    )
                  })}
                </div>
              </div>
            ))}

            {/* NOW line · moves with the clock (board data itself re-polls every 60 s) */}
            {board && nowX >= 0 && nowX <= gridWidth && (
              <div className="pointer-events-none absolute top-0 z-25" style={{ left: LABEL_COL + nowX, height: '100%' }}>
                <div className="h-full w-0.5 bg-red-500" />
                <div className="absolute -left-3.5 top-0 rounded-b-sm bg-red-500 px-1 py-0.5 text-[8px] font-bold leading-none text-white">NOW</div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* DETAIL · classic flight block (cargo · pipeline · revenue · connections · irregularities) */}
      {selected && (
        <Card className="border-foreground/25">
          <CardHeader className="flex flex-row items-center justify-between gap-2 border-b bg-secondary/40 pb-3">
            <div>
              <CardTitle className="flex flex-wrap items-center gap-2 text-sm">
                <Plane className="h-4 w-4" />
                {detail ? (
                  <>
                    <span className="font-mono text-base">{detail.flight.flightNo}</span>
                    <span className="font-mono">{detail.flight.origin} → {detail.flight.destination}</span>
                    <span className="text-muted-foreground">STD {fmtDTS(detail.flight.std, detail.flight.origin)} · STA {fmtDTS(detail.flight.sta, detail.flight.destination)}</span>
                    <TagBadge label={detail.flight.status} />
                    <span className="text-muted-foreground">· {detail.flight.aircraftTypeCode}</span>
                    {detail.flight.serviceType && (
                      <span className="rounded border border-border bg-background px-1.5 py-0.5 font-mono text-[10px] font-semibold" title={svcInfo(detail.flight.serviceType)?.description ?? ''}>
                        SVC {detail.flight.serviceType}
                      </span>
                    )}
                  </>
                ) : 'Flight details…'}
              </CardTitle>
              <p className="mt-0.5 text-[11px] text-muted-foreground">Cargo booked · documentation pipeline · revenue projection · connections · irregularities</p>
            </div>
            <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => setSelected(null)}>Close</Button>
          </CardHeader>
          <CardContent className="space-y-4 p-4">
            {detailErr && <p className="flex items-center gap-2 text-sm font-semibold text-red-600"><AlertTriangle className="h-4 w-4" /> {detailErr}</p>}
            {!detail && !detailErr && (
              <div className="grid gap-3 md:grid-cols-3">
                <Skeleton className="h-28" /><Skeleton className="h-28" /><Skeleton className="h-28" />
              </div>
            )}
            {detail && (
              <>
                {/* top blocks: cargo · pipeline · revenue */}
                <div className="grid gap-px overflow-hidden rounded-lg border bg-border md:grid-cols-3">
                  <div className="bg-card p-3">
                    <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Cargo booked</p>
                    <div className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 font-mono text-xs">
                      <span className="text-muted-foreground">AWBs</span><span className="text-right font-bold">{detail.cargo.awbCount}</span>
                      <span className="text-muted-foreground">Pieces</span><span className="text-right font-bold">{detail.cargo.pieces}</span>
                      <span className="text-muted-foreground">Chargeable</span><span className="text-right font-bold">{detail.cargo.bookedKg.toLocaleString()} kg</span>
                      <span className="text-muted-foreground">ULDs</span><span className="text-right font-bold">{detail.cargo.ulds}</span>
                    </div>
                    <div className="mt-2 flex items-center gap-2">
                      <div className="h-2 flex-1 overflow-hidden rounded-full bg-secondary">
                        <div className={`h-full rounded-full ${detail.cargo.loadPct > 100 ? 'bg-red-600' : detail.cargo.loadPct > 90 ? 'bg-amber-500' : 'bg-emerald-600'}`}
                          style={{ width: `${Math.min(100, detail.cargo.loadPct)}%` }} />
                      </div>
                      <span className={`font-mono text-[11px] font-bold ${detail.cargo.loadPct > 100 ? 'text-red-600' : ''}`}>{detail.cargo.loadPct}% / {detail.cargo.maxPayloadKg.toLocaleString()} kg</span>
                    </div>
                    <p className="mt-1.5 font-mono text-[10px] text-muted-foreground">NOTOC {detail.notocCount} · MANIFEST {detail.manifestCount}</p>
                  </div>
                  <div className="bg-card p-3">
                    <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Documentation pipeline (AWBs)</p>
                    <div className="mt-2 space-y-1">
                      {['BKD', 'FOH', 'PRE', 'MAN', 'DEP', 'POST', 'OTHER'].map((k) => {
                        const n = detail.pipeline[k] ?? 0
                        const pct = detail.cargo.awbCount ? (n / detail.cargo.awbCount) * 100 : 0
                        const label = k === 'PRE' ? 'PRE (RCS)' : k === 'POST' ? 'POST-FLIGHT' : k
                        return (
                          <div key={k} className="flex items-center gap-2">
                            <span className="w-20 shrink-0 font-mono text-[10px] text-muted-foreground">{label}</span>
                            <div className="h-2 flex-1 overflow-hidden rounded-full bg-secondary">
                              <div className={`h-full rounded-full ${k === 'OTHER' ? 'bg-red-500' : 'bg-primary/70'}`} style={{ width: `${pct}%` }} />
                            </div>
                            <span className="w-6 text-right font-mono text-[11px] font-bold">{n}</span>
                          </div>
                        )
                      })}
                    </div>
                  </div>
                  <div className="bg-card p-3">
                    <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Revenue projection</p>
                    <p className="mt-2 font-mono text-2xl font-bold tracking-tight">{money(detail.revenue.total, detail.revenue.currency)}</p>
                    <p className="mt-1 text-[11px] text-muted-foreground">
                      rated charges on {detail.revenue.ratedCount} of {detail.revenue.awbCount} AWB{detail.revenue.awbCount === 1 ? '' : 's'} (AWB box 22 total)
                    </p>
                    <p className="mt-2 text-[11px] text-muted-foreground">Connections: <b className="text-foreground">{detail.connections.length}</b> transit AWB{detail.connections.length === 1 ? '' : 's'} · Irregularities: <b className={detail.irregularities.length ? 'text-red-600' : 'text-emerald-700'}>{detail.irregularities.length}</b></p>
                  </div>
                </div>

                {/* connections: transit cargo mapped onto the NEXT flight */}
                <div className="rounded-lg border">
                  <p className="flex items-center gap-1.5 border-b bg-secondary/40 px-3 py-1.5 text-[10px] font-semibold uppercase tracking-wider">
                    <Link2 className="h-3.5 w-3.5" /> Connections · next flight out of {detail.flight.destination}
                  </p>
                  {detail.connections.length === 0 ? (
                    <p className="px-3 py-4 text-center text-xs text-muted-foreground">No transit cargo — every AWB on this leg is delivered at {detail.flight.destination}</p>
                  ) : (
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead className="font-mono">AWB</TableHead>
                          <TableHead>Final dst</TableHead>
                          <TableHead className="text-right">Pieces</TableHead>
                          <TableHead className="text-right">Kg</TableHead>
                          <TableHead>Next flight</TableHead>
                          <TableHead>Departure</TableHead>
                          <TableHead className="text-right">Layover</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {detail.connections.map((c) => (
                          <TableRow key={c.awb}>
                            <TableCell className="font-mono text-xs font-medium">{c.awb}</TableCell>
                            <TableCell className="font-mono text-xs">{c.viaTo}</TableCell>
                            <TableCell className="text-right text-xs">{c.pieces}</TableCell>
                            <TableCell className="text-right font-mono text-xs">{c.kg.toLocaleString()}</TableCell>
                            <TableCell className="font-mono text-xs font-semibold">
                              {c.nextFlight ? <span className="text-primary">{c.nextFlight} → {c.nextTo}</span> : <span className="text-red-600 font-semibold">NO FLIGHT IN 7D</span>}
                            </TableCell>
                            <TableCell className="text-xs">{c.nextStd ? fmtDTS(c.nextStd, detail.flight.destination) : '—'}</TableCell>
                            <TableCell className="text-right font-mono text-xs">{c.layoverH !== null ? `${c.layoverH} h` : '—'}</TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  )}
                </div>

                {/* irregularities */}
                <div className="rounded-lg border">
                  <p className="flex items-center gap-1.5 border-b bg-secondary/40 px-3 py-1.5 text-[10px] font-semibold uppercase tracking-wider">
                    <AlertTriangle className={`h-3.5 w-3.5 ${detail.irregularities.length ? 'text-red-600' : ''}`} /> Irregularities · {detail.irregularities.length}
                  </p>
                  {detail.irregularities.length === 0 ? (
                    <p className="px-3 py-4 text-center text-xs text-muted-foreground">No irregularities · flight is clean</p>
                  ) : (
                    <ul className="divide-y">
                      {detail.irregularities.map((ir, i) => (
                        <li key={`${ir.reference}-${i}`} className="flex items-start justify-between gap-2 px-3 py-2">
                          <div className="min-w-0">
                            <p className="flex items-center gap-1.5 text-xs">
                              <TagBadge label={ir.type} />
                              <span className="font-mono font-semibold">{ir.reference}</span>
                            </p>
                            <p className="mt-0.5 text-[11px] text-muted-foreground">{ir.description}</p>
                          </div>
                          <div className="shrink-0 text-right text-[10px] text-muted-foreground">
                            <p className="font-mono">{ir.station}</p>
                            <p>{fmtDTS(ir.createdAt, ir.station)}</p>
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                {/* AHM 780 · aircraft movement messages (MVT/MVA) */}
                <div className="rounded-lg border">
                  <p className="flex items-center gap-1.5 border-b bg-secondary/40 px-3 py-1.5 text-[10px] font-semibold uppercase tracking-wider">
                    <MessageSquareText className="h-3.5 w-3.5" /> Movement Messages · AHM 780 (MVT)
                    {mvt?.flight.movementSource && (
                      <span className="ml-auto rounded bg-primary/10 px-1.5 py-0.5 font-mono text-[9px] font-bold text-primary">LAST IN: {mvt.flight.movementSource}</span>
                    )}
                  </p>
                  <div className="space-y-3 px-3 py-3">
                    {/* actual movement times + registered delays */}
                    {mvt && (
                      <div className="flex flex-wrap items-center gap-1.5 font-mono text-[10px]">
                        <span className="rounded border px-1.5 py-0.5">AD {mvt.flight.actualOffBlock ? new Date(mvt.flight.actualOffBlock).toISOString().slice(11, 16).replace(':', '') + 'Z' : '—'}</span>
                        <span className="rounded border px-1.5 py-0.5">TD {mvt.flight.actualTouchdown ? new Date(mvt.flight.actualTouchdown).toISOString().slice(11, 16).replace(':', '') + 'Z' : '—'}</span>
                        <span className="rounded border px-1.5 py-0.5">EB {mvt.flight.actualOnBlock ? new Date(mvt.flight.actualOnBlock).toISOString().slice(11, 16).replace(':', '') + 'Z' : '—'}</span>
                        {mvt.flight.movementDelays.map((d, i) => (
                          <span key={i} className="rounded bg-red-50 px-1.5 py-0.5 font-bold text-red-700 border border-red-200" title={delayCat.get(d.code) ? `AHM 744 · ${delayCat.get(d.code)!.title} — ${delayCat.get(d.code)!.description}` : 'AHM 744 delay code'}>
                            DL{d.code} {d.alpha}{d.minutes !== undefined ? ` ${d.minutes}m` : ''}
                          </span>
                        ))}
                      </div>
                    )}
                    {/* outbound messages */}
                    {(['departure', 'arrival', 'delay'] as const).map((k) => {
                      const txt = mvt?.messages[k]
                      if (!txt) return null
                      const label = k === 'delay' ? 'DELAY ADVISORY' : k.toUpperCase()
                      return (
                        <div key={k}>
                          <div className="mb-1 flex items-center justify-between">
                            <span className="text-[9px] font-bold uppercase tracking-wider text-muted-foreground">Outbound · {label}</span>
                            <button type="button" onClick={() => copyText(txt)} className="flex items-center gap-1 rounded border px-1.5 py-0.5 text-[9px] hover:bg-secondary" title="Copy message">
                              <Copy className="h-2.5 w-2.5" /> COPY
                            </button>
                          </div>
                          <pre className="max-h-32 overflow-auto scroll-thin rounded bg-muted/60 p-2 font-mono text-[10px] leading-relaxed">{txt}</pre>
                        </div>
                      )
                    })}
                    {mvt && !mvt.messages.departure && !mvt.messages.arrival && !mvt.messages.delay && (
                      <p className="text-[11px] text-muted-foreground">No movement times recorded yet — paste an inbound MVT below or dispatch from ramp ops.</p>
                    )}
                    {/* inbound paste · ingest */}
                    <div>
                      <div className="mb-1 flex items-center justify-between">
                        <span className="text-[9px] font-bold uppercase tracking-wider text-muted-foreground">Inbound · paste MVT / MVA / COR</span>
                        <button
                          type="button"
                          onClick={() => void ingestMvt()}
                          disabled={mvtBusy || mvtPaste.trim().length < 10}
                          className="flex items-center gap-1 rounded bg-primary px-2 py-0.5 text-[9px] font-bold text-primary-foreground disabled:opacity-40"
                        >
                          <Send className="h-2.5 w-2.5" /> {mvtBusy ? 'INGESTING…' : 'INGEST'}
                        </button>
                      </div>
                      <textarea
                        value={mvtPaste}
                        onChange={(e) => setMvtPaste(e.target.value)}
                        rows={4}
                        spellCheck={false}
                        placeholder={"MVT\nSQX149/06.AP-CID.MUX\nAD1615/1620 EA2015 DMM\nDL32/0010\nSI DEICING"}
                        className="w-full rounded border bg-muted/30 p-2 font-mono text-[10px] outline-none focus:ring-1 focus:ring-ring"
                      />
                      {mvtNote && (
                        <p className={`mt-1 text-[10px] ${mvtNote.ok ? 'text-emerald-700' : 'text-red-600'}`}>{mvtNote.text}</p>
                      )}
                    </div>
                  </div>
                </div>

                {/* all AWBs on the leg */}
                {detail.awbs.length > 0 && (
                  <div className="rounded-lg border">
                    <p className="border-b bg-secondary/40 px-3 py-1.5 text-[10px] font-semibold uppercase tracking-wider">Onboard AWBs · {detail.awbs.length}</p>
                    <div className="max-h-56 overflow-y-auto scroll-thin">
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead className="font-mono">AWB</TableHead>
                            <TableHead>Routing</TableHead>
                            <TableHead className="text-right">Pcs</TableHead>
                            <TableHead className="text-right">Kg</TableHead>
                            <TableHead>Status</TableHead>
                            <TableHead>Commodity</TableHead>
                            <TableHead className="text-right">Charge</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {detail.awbs.map((a) => (
                            <TableRow key={a.number}>
                              <TableCell className="font-mono text-xs font-medium">{a.number}{a.transit && <span className="ml-1 rounded bg-amber-50 px-1 text-[9px] font-bold text-amber-700 border border-amber-200">TRANSIT</span>}</TableCell>
                              <TableCell className="font-mono text-xs">{a.origin}-{a.destination}</TableCell>
                              <TableCell className="text-right text-xs">{a.pieces}</TableCell>
                              <TableCell className="text-right font-mono text-xs">{a.kg.toLocaleString()}</TableCell>
                              <TableCell><TagBadge label={a.status} /></TableCell>
                              <TableCell className="text-xs">{a.commodity}{a.shc ? ` · ${a.shc}` : ''}</TableCell>
                              <TableCell className="text-right font-mono text-xs">{a.charge ? a.charge.toLocaleString() : '—'}</TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </div>
                  </div>
                )}
              </>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  )
}
