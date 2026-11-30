'use client'

import { useEffect, useState } from 'react'
import dynamic from 'next/dynamic'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Progress } from '@/components/ui/progress'
import { Package, Plane, AlertTriangle, DollarSign, Weight, Activity, Angry } from 'lucide-react'
import { StatusBadge, TagBadge } from './shared'
import { fmtDate, fmtMoney, api, type DemoUser } from './client-api'

/**
 * ROLE-AWARE DASHBOARD · "dashboard sub k liay alag alag kro" (user spec):
 *   operations  → flights board        (AIRLINE_STAFF / GHA / GSA / AGENT)
 *   revenue     → management KPIs      (MANAGEMENT)
 *   invoicing   → pending invoices     (billing desk · admin tabs)
 *   audit       → auditor view         (compliance · admin tabs)
 *   ADMIN       → ALL of the above as tabs.
 * GUEST keeps the legacy overview flow (its 401 carries the public-tracking
 * guidance card). The four role views live in role-dashboards.tsx — their
 * own lazy chunk, fetched only when actually shown.
 */

export type DashView = 'operations' | 'revenue' | 'invoicing' | 'audit' | 'overview'

const dashLoading = () => () => (
  <div className="space-y-4">
    <div className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border bg-border sm:grid-cols-3 xl:grid-cols-6">
      {[...Array(6)].map((_, i) => <div key={i} className="bg-card p-4"><Skeleton className="h-16 w-full" /></div>)}
    </div>
    <Skeleton className="h-56 w-full" />
    <div className="grid gap-4 lg:grid-cols-2"><Skeleton className="h-52" /><Skeleton className="h-52" /></div>
  </div>
)
const OperationsDashboard = dynamic(() => import('./role-dashboards').then((m) => ({ default: m.OperationsDashboard })), { loading: dashLoading() })
const RevenueDashboard = dynamic(() => import('./role-dashboards').then((m) => ({ default: m.RevenueDashboard })), { loading: dashLoading() })
const InvoicingDashboard = dynamic(() => import('./role-dashboards').then((m) => ({ default: m.InvoicingDashboard })), { loading: dashLoading() })
const AuditDashboard = dynamic(() => import('./role-dashboards').then((m) => ({ default: m.AuditDashboard })), { loading: dashLoading() })

const VIEW_LABEL: Record<Exclude<DashView, 'overview'>, string> = {
  operations: 'Operations · Flights',
  revenue: 'Management · Revenue',
  invoicing: 'Invoicing · Pending',
  audit: 'Auditor · Compliance',
}

/** Which dashboards the signed-in role may see · ADMIN sees all (user spec). */
function viewsForRole(role?: string): Array<Exclude<DashView, 'overview'>> {
  switch (role) {
    case 'ADMIN': return ['operations', 'revenue', 'invoicing', 'audit']
    case 'MANAGEMENT': return ['revenue']
    case 'AIRLINE_STAFF': case 'GHA': case 'GSA': case 'AGENT': return ['operations']
    default: return [] // GUEST → legacy overview (public tracking guidance)
  }
}

export function Dashboard({ refreshToken, user }: { refreshToken: number; user?: DemoUser }) {
  const views = viewsForRole(user?.role)
  // DERIVED VIEW (no setState-in-effect): the tab click stores an override;
  // a role switch that invalidates the override falls back to that role's
  // primary dashboard automatically — the same behaviour the old reset
  // effect produced, without the cascading render.
  const [viewOverride, setViewOverride] = useState<DashView | null>(null)
  const view = views.includes(viewOverride as Exclude<DashView, 'overview'>) ? viewOverride : (views[0] ?? 'overview')

  return (
    <div className="space-y-4">
      {/* role tabs · classic segmented control (only when more than one dashboard) */}
      {views.length > 1 && (
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex overflow-hidden rounded-md border">
            {views.map((v) => (
              <button key={v} onClick={() => setViewOverride(v)}
                className={`px-3 py-1.5 text-xs font-medium transition-colors ${view === v ? 'bg-primary text-primary-foreground' : 'bg-background hover:bg-secondary'}`}>
                {VIEW_LABEL[v]}
              </button>
            ))}
          </div>
          <span className="text-[11px] text-muted-foreground">All dashboards for System Administrator · organized per desk</span>
        </div>
      )}
      {view === 'operations' && <OperationsDashboard refreshToken={refreshToken} />}
      {view === 'revenue' && <RevenueDashboard refreshToken={refreshToken} />}
      {view === 'invoicing' && <InvoicingDashboard refreshToken={refreshToken} />}
      {view === 'audit' && <AuditDashboard refreshToken={refreshToken} />}
      {view === 'overview' && <OverviewDashboard refreshToken={refreshToken} />}
    </div>
  )
}

// ---------------------------------------------------------------------------
// LEGACY OVERVIEW · full mixed KPI page. Kept for GUEST (public tracking 401
// guidance) and as the fallback landing dashboard.
// ---------------------------------------------------------------------------

// PERF (fast loading): charts live in dashboard-charts.tsx (the only file
// importing recharts) and stream in via next/dynamic — the KPI strip,
// tables and event feeds paint first, the ~100 KB chart library follows.
const chartLoading = (wide: boolean) => () => (
  <Card className={wide ? 'lg:col-span-2' : undefined}>
    <CardContent className="h-64 p-4"><Skeleton className="h-full w-full" /></CardContent>
  </Card>
)
const TonnageRevenueChart = dynamic(() => import('./dashboard-charts').then((m) => ({ default: m.TonnageRevenueChart })), { ssr: false, loading: chartLoading(true) })
const StatusMixChart = dynamic(() => import('./dashboard-charts').then((m) => ({ default: m.StatusMixChart })), { ssr: false, loading: chartLoading(false) })

interface DashboardData {
  kpis: { awbTotal: number; tonnage7d: number; revenue7d: number; openDiscrepancies: number; bookingsPending: number; flightsUpcoming: number }
  awbStatus: Record<string, number>
  uldStatus: Record<string, number>
  days: Array<{ date: string; tonnage: number; revenue: number; awbs: number }>
  flights: Array<{ id: string; flightNo: string; origin: string; destination: string; std: string; aircraftTypeCode: string; status: string; bookedWeightKg: number; maxPayloadKg: number; loadFactorPct: number; uldCount: number }>
  recentEvents: Array<{ id: string; status: string; station: string; eventTime: string; remarks: string | null; awb: { number: string; origin: string; destination: string } | null }>
  recentMessages: Array<{ id: string; direction: string; messageType: string; status: string; createdAt: string; reference: string | null }>
}

function OverviewDashboard({ refreshToken }: { refreshToken: number }) {
  const [data, setData] = useState<DashboardData | null>(null)
  const [error, setError] = useState<(Error & { status?: number }) | null>(null)
  const [retry, setRetry] = useState(0)

  useEffect(() => {
    api<DashboardData>('/api/dashboard')
      .then(setData)
      .catch((e) => setError(e))
  }, [refreshToken, retry])

  if (error) {
    // 401 = browsing as GUEST (public tracking only). Guide the user to the
    // fix instead of a bare error: state the problem, then "do it like this"
    // with a concrete example.
    const guest401 = error.status === 401
    return (
      <Card>
        <CardContent className="flex flex-col items-start gap-3 p-6">
          <p className="flex items-center gap-2 font-semibold text-red-600">
            <Angry className="h-5 w-5 shrink-0" /> {error.message}
          </p>
          {guest401 && (
            <div className="rounded-md bg-secondary p-3 text-sm leading-relaxed text-secondary-foreground">
              <p>You are browsing as <b>Guest</b>: public tracking only; KPIs are staff-only.</p>
              <p className="mt-1">Do it like this: top-right <code className="rounded bg-background px-1 py-0.5 text-xs">Demo user (RBAC)</code> selector, choose <b>Cargo Ops (Lahore)</b> or <b>System Administrator</b>, then press Retry.</p>
            </div>
          )}
          <Button size="sm" variant="outline" onClick={() => { setError(null); setRetry((r) => r + 1) }}>Retry</Button>
        </CardContent>
      </Card>
    )
  }
  if (!data) {
    // static skeleton (no pulse): communicates loading without looping animation
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border bg-border sm:grid-cols-3 xl:grid-cols-6">
          {[...Array(6)].map((_, i) => <div key={i} className="bg-card p-4"><Skeleton className="h-16 w-full" /></div>)}
        </div>
        <div className="grid gap-6 lg:grid-cols-3">
          <div className="rounded-xl border bg-card p-4 lg:col-span-2"><Skeleton className="h-56 w-full" /></div>
          <div className="rounded-xl border bg-card p-4"><Skeleton className="h-56 w-full" /></div>
        </div>
      </div>
    )
  }

  const statusData = Object.entries(data.awbStatus).map(([name, value]) => ({ name, value }))
  const kpis = [
    { title: 'AWBs Issued', value: String(data.kpis.awbTotal), icon: Package, sub: 'all time' },
    { title: 'Tonnage (7d)', value: `${data.kpis.tonnage7d} t`, icon: Weight, sub: 'chargeable weight' },
    { title: 'Revenue (7d)', value: fmtMoney(data.kpis.revenue7d), icon: DollarSign, sub: 'rated charges' },
    { title: 'Flights Ahead', value: String(data.kpis.flightsUpcoming), icon: Plane, sub: 'next 7 days' },
    { title: 'Pending Bookings', value: String(data.kpis.bookingsPending), icon: Activity, sub: 'awaiting confirm' },
    { title: 'Open Discrepancies', value: String(data.kpis.openDiscrepancies), icon: AlertTriangle, sub: 'ops attention' },
  ]

  return (
    <div className="space-y-6">
      {/* KPI strip: one surface, 1px internal dividers (no cards in a row) */}
      <div className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border bg-border sm:grid-cols-3 xl:grid-cols-6">
        {kpis.map((k) => (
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

      <div className="grid gap-6 lg:grid-cols-3">
        <TonnageRevenueChart days={data.days} />
        <StatusMixChart statusData={statusData} />
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-sm">Upcoming Flights, Load Factor</CardTitle></CardHeader>
          <CardContent className="max-h-72 overflow-y-auto scroll-thin">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Flight</TableHead>
                  <TableHead>STD</TableHead>
                  <TableHead className="w-36">Load</TableHead>
                  <TableHead className="text-right">ULDs</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.flights.length === 0 && (
                  <TableRow><TableCell colSpan={4} className="text-center text-muted-foreground py-6">No upcoming flights: import SSIM to populate schedules</TableCell></TableRow>
                )}
                {data.flights.map((f) => (
                  <TableRow key={f.id}>
                    <TableCell className="font-mono text-xs font-medium">{f.flightNo}<span className="text-muted-foreground"> {f.origin}-{f.destination}</span></TableCell>
                    <TableCell className="text-xs">{fmtDate(f.std)}</TableCell>
                    <TableCell>
                      <div className="flex items-center gap-2">
                        <Progress value={Math.min(100, f.loadFactorPct)} className="h-2" />
                        <span className={`text-[11px] w-12 text-right ${f.loadFactorPct > 90 ? 'text-red-600 font-semibold' : 'text-muted-foreground'}`}>{f.loadFactorPct}%</span>
                      </div>
                    </TableCell>
                    <TableCell className="text-right text-xs">{f.uldCount}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-sm">Latest Shipment Events (FSU)</CardTitle></CardHeader>
          {/* one surface, 1px dividers between items (no bordered chips inside a card) */}
          <CardContent className="max-h-72 overflow-y-auto scroll-thin p-0">
            <ul className="divide-y">
              {data.recentEvents.map((e) => (
                <li key={e.id} className="flex items-start justify-between gap-2 px-6 py-2.5">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <StatusBadge status={e.status} />
                      <span className="font-mono text-xs font-medium">{e.awb?.number ?? '-'}</span>
                    </div>
                    <p className="mt-0.5 truncate text-[11px] text-muted-foreground">{e.awb ? `${e.awb.origin} → ${e.awb.destination} · ` : ''}{e.remarks ?? ''}</p>
                  </div>
                  <div className="text-right shrink-0">
                    <p className="font-mono text-[11px] text-muted-foreground">{e.station}</p>
                    <p className="text-[11px] text-muted-foreground">{fmtDate(e.eventTime)}</p>
                  </div>
                </li>
              ))}
              {data.recentEvents.length === 0 && (
                <li className="px-6 py-8 text-center text-sm text-muted-foreground">No shipment events yet</li>
              )}
            </ul>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-sm">Message Traffic (C-IMP / SSIM)</CardTitle></CardHeader>
        <CardContent>
          <div className="flex flex-wrap gap-2">
            {data.recentMessages.map((m) => (
              <div key={m.id} className="flex items-center gap-1.5 rounded-md border px-2 py-1 text-[11px]">
                <TagBadge label={m.direction === 'OUT' ? 'SENT' : 'RECEIVED'} text={m.direction} />
                <span className="font-mono font-semibold">{m.messageType}</span>
                <span className="text-muted-foreground">{m.reference ?? ''}</span>
                <span className="text-muted-foreground">· {fmtDate(m.createdAt)}</span>
              </div>
            ))}
            {data.recentMessages.length === 0 && <p className="text-sm text-muted-foreground">No messages yet</p>}
          </div>
        </CardContent>
      </Card>
    </div>
  )
}
