'use client'

/**
 * PERF (fast loading): the ONLY recharts import for the Reports module.
 * Reports.tsx renders this card via next/dynamic, so the 26-report
 * catalog, timeline slicer, KPI cards and the drill table paint first
 * while the chart library streams in from this lazy chunk. JSX is
 * byte-identical to the previous inline chart card — zero visual change.
 */

import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { LineChart as LineChartIcon } from 'lucide-react'
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid, LineChart, Line, PieChart, Pie, Cell, Legend } from 'recharts'

const CHART_COLORS = ['#0e8467', '#2563eb', '#d97706', '#7c3aed', '#dc2626', '#0891b2', '#65a30d', '#db2777']

export interface ReportChartData {
  labelCol: string
  plotCol: string
  data: Array<{ name: string; value: number }>
}

export function ReportChart({ chartData }: { chartData: ReportChartData }) {
  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="flex items-center gap-2 text-sm"><LineChartIcon className="h-4 w-4 text-primary" /> {chartData.plotCol.replace(/([A-Z])/g, ' $1').trim()} · top {chartData.data.length}</CardTitle>
      </CardHeader>
      <CardContent className="h-60">
        <ResponsiveContainer width="100%" height="100%">
          {chartData.data.length > 3 && typeof chartData.data[0]?.name === 'string' && /^\d{4}-\d{2}/.test(chartData.data[0].name) ? (
            <LineChart data={chartData.data} margin={{ top: 4, right: 8, left: 0, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#e2e8e5" />
              <XAxis dataKey="name" tick={{ fontSize: 9 }} />
              <YAxis tick={{ fontSize: 10 }} />
              <Tooltip />
              <Line type="monotone" dataKey="value" stroke="#0e8467" strokeWidth={2.5} dot={{ r: 3 }} />
            </LineChart>
          ) : chartData.data.length <= 6 && chartData.data.every((d) => d.value >= 0) ? (
            <PieChart>
              <Pie data={chartData.data} dataKey="value" nameKey="name" innerRadius={45} outerRadius={85} paddingAngle={2}>
                {chartData.data.map((_, i) => <Cell key={i} fill={CHART_COLORS[i % CHART_COLORS.length]} />)}
              </Pie>
              <Legend wrapperStyle={{ fontSize: 11 }} />
              <Tooltip />
            </PieChart>
          ) : (
            <BarChart data={chartData.data} margin={{ top: 4, right: 8, left: 0, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#e2e8e5" />
              <XAxis dataKey="name" tick={{ fontSize: 9 }} interval={0} angle={-18} textAnchor="end" height={48} />
              <YAxis tick={{ fontSize: 10 }} />
              <Tooltip />
              <Bar dataKey="value" radius={[3, 3, 0, 0]}>
                {chartData.data.map((_, i) => <Cell key={i} fill={CHART_COLORS[i % CHART_COLORS.length]} />)}
              </Bar>
            </BarChart>
          )}
        </ResponsiveContainer>
      </CardContent>
    </Card>
  )
}

/** Placeholder with the exact box size of the chart card (no layout shift). */
export function ReportChartSkeleton() {
  return (
    <Card>
      <CardHeader className="pb-2"><Skeleton className="h-4 w-52" /></CardHeader>
      <CardContent className="h-60"><Skeleton className="h-full w-full" /></CardContent>
    </Card>
  )
}
