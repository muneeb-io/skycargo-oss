'use client'

/**
 * ROLE DASHBOARDS — "dashboard sub k liay alag alag" (user requirement):
 * every role opens the dashboard that matches its job, fully organized:
 *
 *   OperationsDashboard — flights board for the ops floor (departures,
 *     load factor, discrepancies, FSU feed)
 *   RevenueDashboard    — management view (revenue / tonnage / yield /
 *     top lanes / payment mix)
 *   InvoicingDashboard  — pending invoices (non-CASS, general) with
 *     aging buckets, CASS files and ICH settlements
 *   AuditDashboard      — auditor view (audit trail, screen history per
 *     user, activity by page)
 *
 * ADMIN gets ALL of them as tabs in Dashboard.tsx. Each component fetches
 * its own /api/dashboard?view=… payload (the API authorizes each view too).
 */

import { useEffect, useState } from 'react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Progress } from '@/components/ui/progress'
import { Activity, AlertTriangle, DollarSign, FileStack, Landmark, Plane, ScrollText, UserCheck, Weight } from 'lucide-react'
import { StatusBadge, TagBadge } from './shared'
import { fmtDate, fmtMoney, api } from './client-api'
import { TonnageRevenueChart } from './dashboard-charts'

const dashLoading = () => (
  <div className="space-y-4">
    <div className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border bg-border sm:grid-cols-3 xl:grid-cols-6">
      {[...Array(6)].map((_, i) => <div key={i} className="bg-card p-4"><Skeleton className="h-16 w-full" /></div>)}
    </div>
    <Skeleton className="h-56 w-full" />
    <div className="grid gap-4 lg:grid-cols-2"><Skeleton className="h-52" /><Skeleton className="h-52" /></div>
  </div>
)

/** classic KPI strip: one surface, 1px internal dividers */
function KpiStrip({ items }: { items: Array<{ title: string; value: string; sub: string; icon: typeof Plane }> }) {
  return (
    <div className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border bg-border sm:grid-cols-3 xl:grid-cols-6">
      {items.map((k) => (
        <div key={k.title} className="flex items-start justify-between gap-2 bg-card p-4">
          <div>
            <p className="text-xs text-muted-foreground">{k.title}</p>
            <p className="mt-0.5 text-2xl font-semibold tracking-tight">{k.value}</p>
            <p className="mt-0.5 text-[11px] text-muted-foreground">{k.sub}</p>
          </div>
          <k.icon className="h-5 w-5 shrink-0 text-muted-foreground" />
        </div>
      ))}
    </div>
  )
}

function ErrorCard({ error, retry }: { error: (Error & { status?: number }) | null; retry: () => void }) {
  return (
    <Card><CardContent className="flex flex-col items-start gap-3 p-6">
      <p className="flex items-center gap-2 font-semibold text-red-600"><AlertTriangle className="h-5 w-5" /> {error?.message ?? 'Failed to load'}</p>
      {error?.status === 401 && (
        <div className="rounded-md bg-secondary p-3 text-sm leading-relaxed text-secondary-foreground">
          You are browsing as <b>Guest</b>: dashboards are staff-only. Do it like this: top-right <code className="rounded bg-background px-1 py-0.5 text-xs">Demo user (RBAC)</code> selector, choose a staff role, then press Retry.
        </div>
      )}
      <Button size="sm" variant="outline" onClick={retry}>Retry</Button>
    </CardContent></Card>
  )
}

// ==================================================== OPERATIONS (ops floor)
interface OpsData {
  kpis: { flightsToday: number; departures24h: number; arrivals24h: number; boarding: number; bookedKg24h: number; openDiscrepancies: number; pendingBookings: number; uldsInBuild: number }
  flights: Array<{ id: string; flightNo: string; origin: string; destination: string; std: string; sta: string; status: string; aircraftTypeCode: string; bookedWeightKg: number; pieces: number; maxPayloadKg: number; loadFactorPct: number; uldCount: number; awbCount: number }>
  discrepancies: Array<{ id: string; reference: string; type: string; status: string; station: string; pieces: number; description: string; awbNumber: string | null; flightNo: string | null }>
  recentEvents: Array<{ id: string; status: string; station: string; eventTime: string; remarks: string | null; awb: { number: string; origin: string; destination: string } | null }>
}

export function OperationsDashboard({ refreshToken }: { refreshToken: number }) {
  const [data, setData] = useState<OpsData | null>(null)
  const [error, setError] = useState<(Error & { status?: number }) | null>(null)
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    api<OpsData>('/api/dashboard?view=operations').then(setData).catch(setError)
  }, [refreshToken, retry])

  if (error) return <ErrorCard error={error} retry={() => { setError(null); setRetry((r) => r + 1) }} />
  if (!data) return dashLoading()

  const kpis = [
    { title: 'Departures (24h)', value: String(data.kpis.departures24h), sub: `${data.kpis.flightsToday} on the board`, icon: Plane },
    { title: 'Arrivals (24h)', value: String(data.kpis.arrivals24h), sub: 'next 24 hours', icon: Activity },
    { title: 'Boarding Now', value: String(data.kpis.boarding), sub: 'cargo being built', icon: UserCheck },
    { title: 'Booked (24h)', value: `${(data.kpis.bookedKg24h / 1000).toFixed(1)} t`, sub: 'chargeable weight', icon: Weight },
    { title: 'Open Discrepancies', value: String(data.kpis.openDiscrepancies), sub: 'ops attention', icon: AlertTriangle },
    { title: 'Pending Bookings', value: String(data.kpis.pendingBookings), sub: `${data.kpis.uldsInBuild} ULDs in build`, icon: Activity },
  ]

  return (
    <div className="space-y-6">
      <KpiStrip items={kpis} />
      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-sm">Flight Board · next 48 hours (load factor)</CardTitle></CardHeader>
        <CardContent className="max-h-96 overflow-y-auto scroll-thin p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Flight</TableHead><TableHead>STD</TableHead><TableHead>Status</TableHead>
                <TableHead className="w-32">Load</TableHead>
                <TableHead className="text-right">AWB</TableHead><TableHead className="text-right">ULD</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.flights.length === 0 && (
                <TableRow><TableCell colSpan={6} className="py-6 text-center text-muted-foreground">No flights in the 48 h window</TableCell></TableRow>
              )}
              {data.flights.map((f) => (
                <TableRow key={f.id}>
                  <TableCell className="font-mono text-xs font-medium">{f.flightNo}<span className="text-muted-foreground"> {f.origin}-{f.destination}</span></TableCell>
                  <TableCell className="text-xs">{fmtDate(f.std)}</TableCell>
                  <TableCell><TagBadge label={f.status} /></TableCell>
                  <TableCell>
                    <div className="flex items-center gap-2">
                      <Progress value={Math.min(100, f.loadFactorPct)} className="h-2" />
                      <span className={`w-11 text-right text-[11px] ${f.loadFactorPct > 90 ? 'font-semibold text-red-600' : 'text-muted-foreground'}`}>{f.loadFactorPct}%</span>
                    </div>
                  </TableCell>
                  <TableCell className="text-right text-xs">{f.awbCount}</TableCell>
                  <TableCell className="text-right text-xs">{f.uldCount}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-sm">Open Discrepancies</CardTitle></CardHeader>
          <CardContent className="max-h-64 overflow-y-auto scroll-thin p-0">
            <ul className="divide-y">
              {data.discrepancies.map((d) => (
                <li key={d.id} className="flex items-start justify-between gap-2 px-6 py-2.5">
                  <div className="min-w-0">
                    <p className="flex items-center gap-2"><StatusBadge status={d.status} /><span className="font-mono text-xs font-medium">{d.reference}</span></p>
                    <p className="mt-0.5 truncate text-[11px] text-muted-foreground">{d.type} · {d.description}{d.awbNumber ? ` · ${d.awbNumber}` : ''}{d.flightNo ? ` · ${d.flightNo}` : ''}</p>
                  </div>
                  <span className="shrink-0 font-mono text-[11px] text-muted-foreground">{d.station}</span>
                </li>
              ))}
              {data.discrepancies.length === 0 && <li className="px-6 py-8 text-center text-sm text-muted-foreground">No open discrepancies · warehouse is clean</li>}
            </ul>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-sm">Latest Shipment Events (FSU)</CardTitle></CardHeader>
          <CardContent className="max-h-64 overflow-y-auto scroll-thin p-0">
            <ul className="divide-y">
              {data.recentEvents.map((e) => (
                <li key={e.id} className="flex items-start justify-between gap-2 px-6 py-2.5">
                  <div className="min-w-0">
                    <p className="flex items-center gap-2"><StatusBadge status={e.status} /><span className="font-mono text-xs font-medium">{e.awb?.number ?? '-'}</span></p>
                    <p className="mt-0.5 truncate text-[11px] text-muted-foreground">{e.awb ? `${e.awb.origin} → ${e.awb.destination} · ` : ''}{e.remarks ?? ''}</p>
                  </div>
                  <div className="shrink-0 text-right">
                    <p className="font-mono text-[11px] text-muted-foreground">{e.station}</p>
                    <p className="text-[11px] text-muted-foreground">{fmtDate(e.eventTime)}</p>
                  </div>
                </li>
              ))}
              {data.recentEvents.length === 0 && <li className="px-6 py-8 text-center text-sm text-muted-foreground">No shipment events yet</li>}
            </ul>
          </CardContent>
        </Card>
      </div>
    </div>
  )
}

// ==================================================== REVENUE (management)
interface RevData {
  kpis: { revenue7d: number; revenue30d: number; tonnage30d: number; awb30d: number; yield7d: number; avgPerAwb: number }
  days: Array<{ date: string; tonnage: number; revenue: number; awbs: number }>
  topLanes: Array<{ lane: string; revenue: number; awbs: number; kg: number }>
  paymentMix: Record<string, { count: number; amount: number }>
}

export function RevenueDashboard({ refreshToken }: { refreshToken: number }) {
  const [data, setData] = useState<RevData | null>(null)
  const [error, setError] = useState<(Error & { status?: number }) | null>(null)
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    api<RevData>('/api/dashboard?view=revenue').then(setData).catch(setError)
  }, [refreshToken, retry])

  if (error) return <ErrorCard error={error} retry={() => { setError(null); setRetry((r) => r + 1) }} />
  if (!data) return dashLoading()

  const kpis = [
    { title: 'Revenue (7d)', value: fmtMoney(data.kpis.revenue7d), sub: 'rated charges', icon: DollarSign },
    { title: 'Revenue (30d)', value: fmtMoney(data.kpis.revenue30d), sub: 'rated charges', icon: DollarSign },
    { title: 'Tonnage (30d)', value: `${data.kpis.tonnage30d} t`, sub: 'chargeable weight', icon: Weight },
    { title: 'Yield (7d)', value: `$${data.kpis.yield7d}`, sub: 'per chargeable kg', icon: Activity },
    { title: 'Avg per AWB', value: fmtMoney(data.kpis.avgPerAwb), sub: '30-day average', icon: FileStack },
    { title: 'AWBs (30d)', value: String(data.kpis.awb30d), sub: 'documents issued', icon: FileStack },
  ]

  return (
    <div className="space-y-6">
      <KpiStrip items={kpis} />
      <div className="grid gap-6 lg:grid-cols-3">
        <TonnageRevenueChart days={data.days} title="Daily Tonnage & Revenue (last 30 days)" />
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-sm">Top Revenue Lanes (7d)</CardTitle></CardHeader>
          <CardContent className="p-0">
            <Table>
              <TableHeader>
                <TableRow><TableHead>Lane</TableHead><TableHead className="text-right">AWB</TableHead><TableHead className="text-right">Kg</TableHead><TableHead className="text-right">Revenue</TableHead></TableRow>
              </TableHeader>
              <TableBody>
                {data.topLanes.length === 0 && <TableRow><TableCell colSpan={4} className="py-6 text-center text-muted-foreground">No rated AWBs in the last 7 days</TableCell></TableRow>}
                {data.topLanes.map((l) => (
                  <TableRow key={l.lane}>
                    <TableCell className="font-mono text-xs font-semibold">{l.lane}</TableCell>
                    <TableCell className="text-right text-xs">{l.awbs}</TableCell>
                    <TableCell className="text-right font-mono text-xs">{l.kg.toLocaleString()}</TableCell>
                    <TableCell className="text-right font-mono text-xs font-semibold">{fmtMoney(l.revenue)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      </div>
      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-sm">Payment Mix (30d)</CardTitle></CardHeader>
        <CardContent>
          <div className="grid gap-px overflow-hidden rounded-lg border bg-border sm:grid-cols-2">
            {['PREPAID', 'COLLECT'].map((k) => {
              const m = data.paymentMix[k] ?? { count: 0, amount: 0 }
              return (
                <div key={k} className="flex items-center justify-between gap-2 bg-card p-4">
                  <div>
                    <p className="flex items-center gap-2 text-xs text-muted-foreground"><TagBadge label={k} /> {m.count} AWB{m.count === 1 ? '' : 's'}</p>
                    <p className="mt-1 font-mono text-xl font-semibold">{fmtMoney(m.amount)}</p>
                  </div>
                  <Landmark className="h-5 w-5 text-muted-foreground" />
                </div>
              )
            })}
          </div>
        </CardContent>
      </Card>
    </div>
  )
}

// ==================================================== INVOICING (billing desk)
interface InvData {
  kpis: { pendingCount: number; pendingAmount: number; nonCassCount: number; nonCassAmount: number; generalCount: number; generalAmount: number; cassPending: number; ichPending: number }
  aging: { current: number; d30: number; d60: number; d90: number }
  nonCass: Array<{ invoiceNo: string; participant: string; period: string; awbCount: number; amount: number; currency: string; dueDate: string; status: string }>
  general: Array<{ invoiceNo: string; station: string; invoiceType: string; participant: string; amount: number; currency: string; dueDate: string; status: string }>
  cass: Array<{ id: string; period: string; direction: string; awbCount: number; amount: number; status: string }>
  ich: Array<{ id: string; period: string; counterparty: string; net: number; status: string }>
}

export function InvoicingDashboard({ refreshToken }: { refreshToken: number }) {
  const [data, setData] = useState<InvData | null>(null)
  const [error, setError] = useState<(Error & { status?: number }) | null>(null)
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    api<InvData>('/api/dashboard?view=invoicing').then(setData).catch(setError)
  }, [refreshToken, retry])

  if (error) return <ErrorCard error={error} retry={() => { setError(null); setRetry((r) => r + 1) }} />
  if (!data) return dashLoading()

  const kpis = [
    { title: 'Pending Invoices', value: String(data.kpis.pendingCount), sub: fmtMoney(data.kpis.pendingAmount), icon: FileStack },
    { title: 'Non-CASS Open', value: String(data.kpis.nonCassCount), sub: fmtMoney(data.kpis.nonCassAmount), icon: FileStack },
    { title: 'General Open', value: String(data.kpis.generalCount), sub: fmtMoney(data.kpis.generalAmount), icon: FileStack },
    { title: 'CASS Pending', value: String(data.kpis.cassPending), sub: 'draft / submitted files', icon: Landmark },
    { title: 'ICH Pending', value: String(data.kpis.ichPending), sub: 'unsettled settlements', icon: Landmark },
    { title: 'Aging 60d+', value: fmtMoney(data.kpis.pendingAmount - data.aging.current - data.aging.d30), sub: 'collection risk', icon: AlertTriangle },
  ]

  const agingRows = [
    { label: 'Not due yet', value: data.aging.current, tone: 'bg-emerald-600' },
    { label: '1-30 d past due', value: data.aging.d30, tone: 'bg-amber-500' },
    { label: '31-60 d past due', value: data.aging.d60, tone: 'bg-orange-600' },
    { label: '60 d + past due', value: data.aging.d90, tone: 'bg-red-600' },
  ]
  const agingTotal = agingRows.reduce((s, r) => s + r.value, 0) || 1

  return (
    <div className="space-y-6">
      <KpiStrip items={kpis} />
      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-sm">Receivables Aging</CardTitle></CardHeader>
          <CardContent className="space-y-2.5">
            {agingRows.map((r) => (
              <div key={r.label} className="flex items-center gap-3">
                <span className="w-28 shrink-0 text-xs text-muted-foreground">{r.label}</span>
                <div className="h-3 flex-1 overflow-hidden rounded-full bg-secondary">
                  <div className={`h-full rounded-full ${r.tone}`} style={{ width: `${Math.round((r.value / agingTotal) * 100)}%` }} />
                </div>
                <span className="w-24 text-right font-mono text-xs font-semibold">{fmtMoney(r.value)}</span>
              </div>
            ))}
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-sm">CASS Files &amp; ICH Settlements</CardTitle></CardHeader>
          <CardContent className="p-0">
            <Table>
              <TableHeader><TableRow><TableHead>Type</TableHead><TableHead>Period</TableHead><TableHead>Counter</TableHead><TableHead className="text-right">Amount</TableHead><TableHead>Status</TableHead></TableRow></TableHeader>
              <TableBody>
                {data.cass.length === 0 && data.ich.length === 0 && (
                  <TableRow><TableCell colSpan={5} className="py-6 text-center text-muted-foreground">No CASS / ICH periods yet — generate them in Billing &amp; ICH</TableCell></TableRow>
                )}
                {data.cass.map((c) => (
                  <TableRow key={c.id}>
                    <TableCell className="text-xs font-semibold">CASS {c.direction}</TableCell>
                    <TableCell className="font-mono text-xs">{c.period}</TableCell>
                    <TableCell className="text-xs text-muted-foreground">{c.awbCount} AWB</TableCell>
                    <TableCell className="text-right font-mono text-xs">{fmtMoney(c.amount)}</TableCell>
                    <TableCell><TagBadge label={c.status} /></TableCell>
                  </TableRow>
                ))}
                {data.ich.map((i) => (
                  <TableRow key={i.id}>
                    <TableCell className="text-xs font-semibold">ICH</TableCell>
                    <TableCell className="font-mono text-xs">{i.period}</TableCell>
                    <TableCell className="font-mono text-xs">{i.counterparty}</TableCell>
                    <TableCell className={`text-right font-mono text-xs ${i.net >= 0 ? 'text-emerald-700' : 'text-red-600'}`}>{fmtMoney(i.net)}</TableCell>
                    <TableCell><TagBadge label={i.status} /></TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      </div>
      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-sm">Pending Non-CASS Invoices</CardTitle></CardHeader>
          <CardContent className="p-0">
            <Table>
              <TableHeader><TableRow><TableHead>Invoice</TableHead><TableHead>Agent</TableHead><TableHead>Due</TableHead><TableHead className="text-right">Amount</TableHead><TableHead>Status</TableHead></TableRow></TableHeader>
              <TableBody>
                {data.nonCass.length === 0 && <TableRow><TableCell colSpan={5} className="py-6 text-center text-muted-foreground">Nothing pending · all non-CASS invoices settled</TableCell></TableRow>}
                {data.nonCass.map((i) => (
                  <TableRow key={i.invoiceNo}>
                    <TableCell className="font-mono text-xs font-medium">{i.invoiceNo}<span className="block text-[10px] text-muted-foreground">{i.period} · {i.awbCount} AWB</span></TableCell>
                    <TableCell className="max-w-40 truncate text-xs">{i.participant}</TableCell>
                    <TableCell className="text-xs">{fmtDate(i.dueDate)}</TableCell>
                    <TableCell className="text-right font-mono text-xs">{i.currency} {i.amount.toLocaleString()}</TableCell>
                    <TableCell><TagBadge label={i.status} /></TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-sm">Pending General Invoices</CardTitle></CardHeader>
          <CardContent className="p-0">
            <Table>
              <TableHeader><TableRow><TableHead>Invoice</TableHead><TableHead>Station</TableHead><TableHead>Billed to</TableHead><TableHead className="text-right">Amount</TableHead><TableHead>Status</TableHead></TableRow></TableHeader>
              <TableBody>
                {data.general.length === 0 && <TableRow><TableCell colSpan={5} className="py-6 text-center text-muted-foreground">Nothing pending · all general invoices settled</TableCell></TableRow>}
                {data.general.map((i) => (
                  <TableRow key={i.invoiceNo}>
                    <TableCell className="font-mono text-xs font-medium">{i.invoiceNo}<span className="block text-[10px] text-muted-foreground">{i.invoiceType}</span></TableCell>
                    <TableCell className="font-mono text-xs">{i.station}</TableCell>
                    <TableCell className="max-w-40 truncate text-xs">{i.participant}</TableCell>
                    <TableCell className="text-right font-mono text-xs">{i.currency} {i.amount.toLocaleString()}</TableCell>
                    <TableCell><TagBadge label={i.status} /></TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      </div>
    </div>
  )
}

// ==================================================== AUDIT (auditor)
interface AuditData {
  kpis: { auditEntries: number; pageVisits: number; activeUsers24h: number; screensTracked: number }
  visitsByUser: Array<{ username: string; name: string; role: string; visits: number; minutes: number }>
  recentAudit: Array<{ id: string; userId: string; action: string; entity: string; entityId: string | null; detail: string | null; createdAt: string }>
  recentVisits: Array<{ id: string; username: string; name: string; role: string; station: string; pageTitle: string; recordRef: string | null; enteredAt: string; leftAt: string | null; minutes: number }>
  visitsByPage: Array<{ page: string; visits: number }>
}

export function AuditDashboard({ refreshToken }: { refreshToken: number }) {
  const [data, setData] = useState<AuditData | null>(null)
  const [error, setError] = useState<(Error & { status?: number }) | null>(null)
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    api<AuditData>('/api/dashboard?view=audit').then(setData).catch(setError)
  }, [refreshToken, retry])

  if (error) return <ErrorCard error={error} retry={() => { setError(null); setRetry((r) => r + 1) }} />
  if (!data) return dashLoading()

  const kpis = [
    { title: 'Audit Entries', value: String(data.kpis.auditEntries), sub: 'compliance trail', icon: ScrollText },
    { title: 'Screen Visits', value: String(data.kpis.pageVisits), sub: 'history recorded', icon: Activity },
    { title: 'Active Users (24h)', value: String(data.kpis.activeUsers24h), sub: 'distinct operators', icon: UserCheck },
    { title: 'Screens Tracked', value: String(data.kpis.screensTracked), sub: 'unique pages used', icon: Plane },
  ]

  return (
    <div className="space-y-6">
      <KpiStrip items={kpis} />
      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-sm">Screen History per User</CardTitle></CardHeader>
          <CardContent className="p-0">
            <Table>
              <TableHeader><TableRow><TableHead>User</TableHead><TableHead>Role</TableHead><TableHead className="text-right">Visits</TableHead><TableHead className="text-right">Time on screens</TableHead></TableRow></TableHeader>
              <TableBody>
                {data.visitsByUser.length === 0 && <TableRow><TableCell colSpan={4} className="py-6 text-center text-muted-foreground">No screen history recorded yet</TableCell></TableRow>}
                {data.visitsByUser.map((v) => (
                  <TableRow key={v.username}>
                    <TableCell className="text-xs font-medium">{v.name}<span className="block font-mono text-[10px] text-muted-foreground">{v.username}</span></TableCell>
                    <TableCell><TagBadge label={v.role} /></TableCell>
                    <TableCell className="text-right text-xs">{v.visits}</TableCell>
                    <TableCell className="text-right font-mono text-xs">{v.minutes} min</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-sm">Most-Used Screens</CardTitle></CardHeader>
          <CardContent>
            <div className="flex flex-wrap gap-2">
              {data.visitsByPage.length === 0 && <p className="text-sm text-muted-foreground">No activity yet</p>}
              {data.visitsByPage.map((p) => (
                <span key={p.page} className="rounded-md border bg-secondary px-2 py-1 text-[11px]">
                  {p.page} <b className="font-mono text-muted-foreground">×{p.visits}</b>
                </span>
              ))}
            </div>
          </CardContent>
        </Card>
      </div>
      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-sm">Latest Screen Visits (who was where)</CardTitle></CardHeader>
          <CardContent className="max-h-72 overflow-y-auto scroll-thin p-0">
            <ul className="divide-y">
              {data.recentVisits.map((v) => (
                <li key={v.id} className="flex items-start justify-between gap-2 px-6 py-2.5">
                  <div className="min-w-0">
                    <p className="text-xs font-medium">{v.name} <span className="font-mono text-[10px] text-muted-foreground">{v.username} · {v.station}</span></p>
                    <p className="mt-0.5 text-[11px] text-muted-foreground">{v.pageTitle}{v.recordRef ? ` · ${v.recordRef}` : ''}</p>
                  </div>
                  <div className="shrink-0 text-right">
                    <p className="text-[11px] text-muted-foreground">{fmtDate(v.enteredAt)}</p>
                    <p className="font-mono text-[11px] text-muted-foreground">{v.leftAt ? `${v.minutes} min` : 'active'}</p>
                  </div>
                </li>
              ))}
              {data.recentVisits.length === 0 && <li className="px-6 py-8 text-center text-sm text-muted-foreground">No visits recorded yet</li>}
            </ul>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-sm">Audit Trail (latest actions)</CardTitle></CardHeader>
          <CardContent className="max-h-72 overflow-y-auto scroll-thin p-0">
            <ul className="divide-y">
              {data.recentAudit.map((a) => (
                <li key={a.id} className="flex items-start justify-between gap-2 px-6 py-2.5">
                  <div className="min-w-0">
                    <p className="font-mono text-xs font-medium">{a.action} <span className="text-muted-foreground">· {a.entity}</span>{a.entityId && <span className="font-mono text-[10px] text-muted-foreground"> {a.entityId}</span>}</p>
                    <p className="mt-0.5 truncate text-[11px] text-muted-foreground">{a.detail ?? ''}</p>
                  </div>
                  <span className="shrink-0 text-[11px] text-muted-foreground">{fmtDate(a.createdAt)}</span>
                </li>
              ))}
              {data.recentAudit.length === 0 && (
                <li className="px-6 py-8 text-center text-sm text-muted-foreground">
                  No audit entries yet — destructive &amp; privileged actions (user changes, CCA, voids) are logged here as they happen
                </li>
              )}
            </ul>
          </CardContent>
        </Card>
      </div>
    </div>
  )
}
