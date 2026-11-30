'use client'

/**
 * REPORTS — Power-BI-style suite ("Reports ko Microsoft BI level ki banao
 * bohat sari report banao, past ki current ki future ki").
 *
 * · TIMELINE slicer: PAST (trend/performance) · CURRENT (live state) ·
 *   FUTURE (forward bookings / load forecast) — 26 reports.
 * · KPI summary cards, auto-chart, drill table.
 * · Multi-format downloads: PDF / XLSX / CSV / TXT via
 *   /api/reports/export (server composes the SAME dataset as the screen).
 */

import { useEffect, useMemo, useState } from 'react'
import dynamic from 'next/dynamic'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Skeleton } from '@/components/ui/skeleton'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { BarChart3, Clock3, Download, History, Printer, Radar } from 'lucide-react'
import { api, fmtDate, fmtMoney, loadUser } from './client-api'
import { printReport } from './PrintDocs'
import { StatusBadge, TagBadge } from './shared'
import { Button } from '@/components/ui/button'

// PERF (fast loading): the chart card (only recharts consumer of this
// module) is a lazy chunk — report catalog, slicer, KPI cards and table
// render immediately while the ~100 KB chart library streams in.
const chartLoading = () => (
  <Card>
    <CardHeader className="pb-2"><Skeleton className="h-4 w-52" /></CardHeader>
    <CardContent className="h-60"><Skeleton className="h-full w-full" /></CardContent>
  </Card>
)
const ReportChart = dynamic(() => import('./report-chart').then((m) => ({ default: m.ReportChart })), { ssr: false, loading: chartLoading })

interface ReportDef {
  code: string
  title: string
  group: string
  timeline: 'PAST' | 'CURRENT' | 'FUTURE'
  description: string
}

const TIMELINES = [
  { key: 'PAST', label: 'Past', icon: History, tint: 'border-sky-300 bg-sky-50 text-sky-800' },
  { key: 'CURRENT', label: 'Current', icon: Radar, tint: 'border-emerald-300 bg-emerald-50 text-emerald-800' },
  { key: 'FUTURE', label: 'Future', icon: Clock3, tint: 'border-violet-300 bg-violet-50 text-violet-800' },
] as const

function isNumeric(v: unknown): boolean {
  return typeof v === 'number' && Number.isFinite(v)
}

/** Blob download with the demo-auth headers (api() returns JSON only). */
async function downloadExport(code: string, format: string, title: string) {
  const user = loadUser()
  const headers: Record<string, string> = {}
  if (user) {
    const hdr = (v: string) => v.replace(/[^\x20-\x7E]/g, '').trim()
    headers['x-user-role'] = hdr(user.role)
    headers['x-username'] = hdr(user.username)
    if (user.station) headers['x-station'] = hdr(user.station)
    if (user.participantId) headers['x-participant-id'] = hdr(user.participantId)
  }
  const res = await fetch(`/api/reports/export?code=${encodeURIComponent(code)}&format=${format}`, { headers, cache: 'no-store' })
  if (!res.ok) {
    let msg = `Export failed (${res.status})`
    try { msg = ((await res.json()) as { error?: string }).error ?? msg } catch { /* binary */ }
    throw new Error(msg)
  }
  const blob = await res.blob()
  const disposition = res.headers.get('Content-Disposition') ?? ''
  const match = /filename="?([^"]+)"?/.exec(disposition)
  const filename = match?.[1] ?? `${code}.${format}`
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  URL.revokeObjectURL(url)
  void title
}

export function ReportsModule({ refreshToken }: { refreshToken: number }) {
  const [catalog, setCatalog] = useState<ReportDef[]>([])
  const [timeline, setTimeline] = useState<'PAST' | 'CURRENT' | 'FUTURE'>('CURRENT')
  const [group, setGroup] = useState<string>('Operations')
  const [code, setCode] = useState<string>('tonnage-by-lane')
  const [rows, setRows] = useState<Record<string, unknown>[]>([])
  const [summary, setSummary] = useState<Record<string, number> | null>(null)
  const [def, setDef] = useState<ReportDef | null>(null)
  const [loading, setLoading] = useState(false)
  const [exporting, setExporting] = useState<string | null>(null)
  const [exportErr, setExportErr] = useState<string | null>(null)

  useEffect(() => {
    api<{ catalog: ReportDef[] }>('/api/reports').then((d) => setCatalog(d.catalog)).catch(() => {})
  }, [refreshToken])

  // keep the selected report consistent with the timeline slicer
  const timelineReports = useMemo(() => catalog.filter((r) => r.timeline === timeline), [catalog, timeline])
  const groupsForTimeline = useMemo(() => [...new Set(timelineReports.map((r) => r.group))], [timelineReports])

  useEffect(() => {
    if (groupsForTimeline.length === 0) return
    if (!groupsForTimeline.includes(group)) {
      setGroup(groupsForTimeline[0])
      const first = timelineReports.find((r) => r.group === groupsForTimeline[0])
      if (first) setCode(first.code)
    }
  }, [groupsForTimeline, timelineReports, group])

  useEffect(() => {
    let cancelled = false
    queueMicrotask(() => { if (!cancelled) setLoading(true) })
    api<{ def?: ReportDef; rows?: Record<string, unknown>[]; summary?: Record<string, number> }>(`/api/reports?code=${code}`)
      .then((d) => {
        if (cancelled) return
        setDef(d.def ?? null)
        setRows(d.rows ?? [])
        setSummary(d.summary ?? null)
      })
      .catch(() => {})
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [code])

  const groupReports = useMemo(() => timelineReports.filter((r) => r.group === group), [timelineReports, group])

  const columns = useMemo(() => {
    if (rows.length === 0) return []
    return Object.keys(rows[0])
  }, [rows])

  const chartData = useMemo(() => {
    if (rows.length === 0) return null
    const keys = Object.keys(rows[0])
    const plotCol = keys.find((k) => rows.some((r) => isNumeric(r[k]) && (r[k] as number) > 0))
    if (!plotCol) return null
    const labelCol = keys.find((k) => !isNumeric(rows[0][k])) ?? keys[0]
    return {
      labelCol,
      plotCol,
      data: rows.slice(0, 14).map((r) => ({ name: String(r[labelCol]).slice(0, 20), value: Number(r[plotCol]) || 0 })),
    }
  }, [rows])

  const doExport = async (format: string) => {
    setExporting(format)
    setExportErr(null)
    try {
      await downloadExport(code, format, def?.title ?? code)
    } catch (e) {
      setExportErr(e instanceof Error ? e.message : String(e))
    } finally {
      setExporting(null)
    }
  }

  const fmtVal = (c: string, v: unknown): string => {
    if (v === null || v === undefined) return '-'
    if (typeof v === 'number') {
      const lc = c.toLowerCase()
      if (lc.includes('revenue') || lc.includes('charge') || lc.includes('amount') || lc.includes('claimed') || lc.includes('settled')) return fmtMoney(v)
      return String(Math.round(v * 10) / 10)
    }
    if (typeof v === 'string' && (c.toLowerCase().includes('at') || c.toLowerCase().includes('date') || c.toLowerCase().includes('std') || c.toLowerCase().includes('day'))) {
      if (!Number.isNaN(Date.parse(v))) return fmtDate(v)
    }
    return String(v)
  }

  return (
    <div className="space-y-4">
      {/* ---------- timeline slicer (PAST / CURRENT / FUTURE) ---------- */}
      <div className="flex flex-wrap items-center gap-2">
        {TIMELINES.map((t) => {
          const count = catalog.filter((r) => r.timeline === t.key).length
          const active = timeline === t.key
          return (
            <button
              key={t.key}
              onClick={() => setTimeline(t.key)}
              className={`flex items-center gap-2 rounded-lg border px-3.5 py-2 text-sm font-semibold transition-colors ${
                active ? `${t.tint} shadow-sm` : 'border-border bg-card text-muted-foreground hover:bg-muted'
              }`}
            >
              <t.icon className="h-4 w-4" />
              {t.label}
              <Badge variant="outline" className={`text-[10px] ${active ? t.tint : ''}`}>{count}</Badge>
            </button>
          )
        })}
        <p className="ml-2 text-[11px] text-muted-foreground">
          {timeline === 'PAST' && 'Historical trend & performance · month-by-month'}
          {timeline === 'CURRENT' && 'Live operational state · warehouse, revenue, compliance, engagement'}
          {timeline === 'FUTURE' && 'Forward bookings, load forecast & capacity alerts'}
        </p>
      </div>

      {/* group tabs */}
      <div className="flex flex-wrap gap-2">
        {groupsForTimeline.map((g) => (
          <button
            key={g}
            onClick={() => {
              setGroup(g)
              const first = timelineReports.find((r) => r.group === g)
              if (first) setCode(first.code)
            }}
            className={`rounded-md border px-3 py-1.5 text-xs font-medium transition-colors ${group === g ? 'border-primary bg-primary text-primary-foreground' : 'bg-background hover:bg-muted'}`}
          >
            {g}
            <span className="ml-1.5 text-[10px] opacity-70">{timelineReports.filter((r) => r.group === g).length}</span>
          </button>
        ))}
      </div>

      <div className="grid gap-4 lg:grid-cols-4">
        {/* catalog */}
        <Card className="lg:col-span-1">
          <CardHeader className="pb-2"><CardTitle className="text-sm">{group} · {timeline.toLowerCase()}</CardTitle></CardHeader>
          <CardContent className="space-y-1">
            {groupReports.map((r) => (
              <button
                key={r.code}
                onClick={() => setCode(r.code)}
                className={`w-full rounded-md px-2.5 py-2 text-left transition-colors ${code === r.code ? 'bg-primary/10 ring-1 ring-primary/40' : 'hover:bg-muted'}`}
              >
                <p className="text-xs font-semibold">{r.title}</p>
                <p className="text-[10.5px] leading-snug text-muted-foreground">{r.description}</p>
              </button>
            ))}
            {groupReports.length === 0 && <p className="p-3 text-xs text-muted-foreground">Loading…</p>}
          </CardContent>
        </Card>

        {/* report */}
        <div className="space-y-4 lg:col-span-3">
          <Card className="p-4">
            <div className="flex flex-wrap items-center gap-2">
              <BarChart3 className="h-4 w-4 text-primary" />
              <p className="text-sm font-bold">{def?.title ?? 'Report'}</p>
              <Badge variant="outline" className="text-[10px]">{def?.group}</Badge>
              <Badge variant="outline" className={`text-[10px] ${TIMELINES.find((t) => t.key === def?.timeline)?.tint}`}>{def?.timeline}</Badge>
              <span className="ml-auto text-[11px] text-muted-foreground">{rows.length} rows</span>
              <span className="flex items-center gap-1.5">
                <Button
                  variant="outline"
                  size="sm"
                  className="h-8 gap-1.5"
                  disabled={rows.length === 0}
                  onClick={() =>
                    printReport({
                      title: def?.title ?? code,
                      meta: { group: def?.group ?? '', description: def?.description ?? '' },
                      columns,
                      rows: rows.map((r) => columns.map((c) => (typeof r[c] === 'number' ? (r[c] as number) : String(r[c] ?? '')))),
                    })
                  }
                >
                  <Printer className="h-3.5 w-3.5" /> Print
                </Button>
                {/* multi-format downloads */}
                {(['pdf', 'xlsx', 'csv', 'txt'] as const).map((f) => (
                  <Button key={f} variant="outline" size="sm" className="h-8 gap-1.5 font-mono text-[11px] uppercase" disabled={exporting !== null} onClick={() => void doExport(f)} title={`Download ${f.toUpperCase()}`}>
                    <Download className={`h-3.5 w-3.5 ${exporting === f ? 'animate-bounce' : ''}`} /> {f}
                  </Button>
                ))}
              </span>
            </div>
            {exportErr && <p className="mt-2 text-[11px] font-medium text-destructive">{exportErr}</p>}
          </Card>

          {/* KPI cards */}
          {summary && Object.keys(summary).length > 0 && (
            <div className="grid gap-3 sm:grid-cols-4">
              {Object.entries(summary).map(([k, v]) => (
                <Card key={k} className="p-3">
                  <p className="text-[10.5px] uppercase tracking-wide text-muted-foreground">{k.replace(/([A-Z])/g, ' $1').trim()}</p>
                  <p className="mt-0.5 text-lg font-bold">{k.toLowerCase().includes('pct') ? `${v}%` : v.toLocaleString()}</p>
                </Card>
              ))}
            </div>
          )}

          {loading && <Skeleton className="h-72" />}

          {!loading && chartData && <ReportChart chartData={chartData} />}

          {!loading && rows.length > 0 && (
            <Card>
              <CardContent className="max-h-96 overflow-y-auto scroll-thin">
                <Table>
                  <TableHeader>
                    <TableRow>
                      {columns.map((c) => (
                        <TableHead key={c} className={`text-[11px] ${isNumeric(rows[0][c]) ? 'text-right' : ''}`}>{c.replace(/([A-Z])/g, ' $1').replace(/_/g, ' ').trim()}</TableHead>
                      ))}
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {rows.map((r, i) => (
                      <TableRow key={i}>
                        {columns.map((c) => {
                          const v = r[c]
                          return (
                            <TableCell key={c} className={`py-1.5 text-xs ${isNumeric(v) ? 'text-right' : ''}`}>
                              {c === 'status' ? <StatusBadge status={String(v)} /> :
                               c === 'sla24h' ? <TagBadge label={String(v)} /> :
                               c === 'direction' ? <TagBadge label={String(v) === 'RECEIVE' ? 'APPROVED' : 'OPEN'} text={String(v)} /> :
                               fmtVal(c, v)}
                            </TableCell>
                          )
                        })}
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          )}

          {!loading && rows.length === 0 && (
            <Card className="p-10 text-center text-sm text-muted-foreground">No data for this report yet.</Card>
          )}
        </div>
      </div>
    </div>
  )
}
