'use client'

/**
 * PERF (fast loading): the ONLY file that imports recharts (~100 KB gzip).
 * Dashboard.tsx pulls these two cards in via next/dynamic, so the app shell
 * + KPI strip render first and the charts stream in one beat later from
 * this lazy chunk. JSX is byte-identical to the previous inline version —
 * zero visual change, the skeleton only covers the chunk fetch.
 */

import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid, PieChart, Pie, Cell, Legend } from 'recharts'

// chart palette: ink + muted semantics only, no rainbow
const INK = '#10192b'
const SLATE = '#64748b'
const AMBER = '#b45309'
const GRID = '#e1e5ec'
const PIE_COLORS = [INK, SLATE, AMBER, '#b91c1c', '#0f766e', '#94a3b8', '#475569']

// mount animations are off: charts render in final state immediately
const NO_ANIM = { isAnimationActive: false } as const

export function TonnageRevenueChart({ days, title }: { days: Array<{ date: string; tonnage: number; revenue: number; awbs: number }>; title?: string }) {
  return (
    <Card className="lg:col-span-2">
      <CardHeader className="pb-2"><CardTitle className="text-sm">{title ?? 'Daily Tonnage & Revenue (last 7 days)'}</CardTitle></CardHeader>
      <CardContent className="h-64">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={days} margin={{ top: 4, right: 8, left: 0, bottom: 0 }}>
            <CartesianGrid strokeDasharray="3 3" stroke={GRID} vertical={false} />
            <XAxis dataKey="date" tick={{ fontSize: 10 }} tickFormatter={(v: string) => v.slice(5)} />
            <YAxis yAxisId="l" tick={{ fontSize: 10 }} />
            <YAxis yAxisId="r" orientation="right" tick={{ fontSize: 10 }} />
            <Tooltip formatter={(v: number, name: string) => (name === 'revenue' ? [`$${Number(v).toFixed(2)}`, 'Revenue'] : [`${v} t`, 'Tonnage'])} />
            <Legend wrapperStyle={{ fontSize: 11 }} />
            <Bar yAxisId="l" dataKey="tonnage" fill={INK} radius={[3, 3, 0, 0]} {...NO_ANIM} />
            <Bar yAxisId="r" dataKey="revenue" fill={AMBER} radius={[3, 3, 0, 0]} {...NO_ANIM} />
          </BarChart>
        </ResponsiveContainer>
      </CardContent>
    </Card>
  )
}

export function StatusMixChart({ statusData }: { statusData: Array<{ name: string; value: number }> }) {
  return (
    <Card>
      <CardHeader className="pb-2"><CardTitle className="text-sm">Shipment Status Mix</CardTitle></CardHeader>
      <CardContent className="h-64">
        <ResponsiveContainer width="100%" height="100%">
          <PieChart>
            <Pie data={statusData} dataKey="value" nameKey="name" innerRadius={45} outerRadius={75} paddingAngle={2} {...NO_ANIM}>
              {statusData.map((_, i) => <Cell key={i} fill={PIE_COLORS[i % PIE_COLORS.length]} />)}
            </Pie>
            <Tooltip />
            <Legend wrapperStyle={{ fontSize: 11 }} formatter={(v: string) => <span className="font-mono">{v}</span>} />
          </PieChart>
        </ResponsiveContainer>
      </CardContent>
    </Card>
  )
}
