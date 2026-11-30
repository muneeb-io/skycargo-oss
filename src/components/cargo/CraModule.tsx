'use client'

/**
 * CRA · CARGO REVENUE ACCOUNTING (Finance) · the full revenue picture.
 * Revenue recognition follows the flight: every AWB is attributed to the
 * flight it flies (booking flight, else the ULD build-up flight, else the
 * issue date), then split into freight revenue (weight + valuation),
 * carrier other-charges, agent commission (participant IATA commission %)
 * and NET revenue. Views: period summary KPIs, per-flight roll-up,
 * per-account settlement (CASS vs direct) and the full AWB line detail.
 * Export: CSV download of the period's lines for the accounting system.
 */

import { useCallback, useEffect, useMemo, useState } from 'react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { useToast } from '@/hooks/use-toast'
import { Calculator, Download, Plane, RefreshCw, TrendingUp, Wallet } from 'lucide-react'
import { TagBadge } from './shared'
import { StatusBadge } from './shared'
import { fmtDate, fmtMoney, api } from './client-api'

interface CraLine {
  awbNumber: string
  route: string
  flightNo: string | null
  flightStd: string | null
  flightStatus: string | null
  agentCode: string | null
  agentName: string | null
  chargeableWeightKg: number
  pieces: number
  currency: string
  weightCharge: number
  valuationCharge: number
  otherDueAgent: number
  otherDueCarrier: number
  totalCharge: number
  commissionPct: number
  commission: number
  netRevenue: number
  paymentTerms: string
  cassSettled: boolean
  status: string
  recognizedAt: string | null
}

interface CraSummary {
  period: string
  awbCount: number
  freightRevenue: number
  otherRevenue: number
  commissions: number
  netRevenue: number
  prepaid: number
  collect: number
  cassSettled: number
  pendingSettlement: number
}

interface FlightRollup { flightNo: string; std: string; status: string; awbCount: number; chargeableKg: number; revenue: number; commission: number; net: number }
interface AccountRollup { agentCode: string; agentName: string; awbCount: number; revenue: number; commission: number; net: number; settled: number; outstanding: number }

function currentPeriod(): string {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
}

export function CraModule({ refreshToken }: { refreshToken?: number }) {
  const { toast } = useToast()
  const [period, setPeriod] = useState(currentPeriod())
  const [summary, setSummary] = useState<CraSummary | null>(null)
  const [lines, setLines] = useState<CraLine[]>([])
  const [byFlight, setByFlight] = useState<FlightRollup[]>([])
  const [byAccount, setByAccount] = useState<AccountRollup[]>([])
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    setBusy(true)
    try {
      const r = await api<{ summary: CraSummary; lines: CraLine[]; byFlight: FlightRollup[]; byAccount: AccountRollup[] }>(`/api/finance/cra?period=${period}`)
      setSummary(r.summary)
      setLines(r.lines)
      setByFlight(r.byFlight)
      setByAccount(r.byAccount)
    } catch (e) {
      toast({ title: 'CRA load failed', description: (e as Error).message, variant: 'destructive' })
    } finally {
      setBusy(false)
    }
  }, [period, toast])

  useEffect(() => { load() }, [load, refreshToken])

  const exportCsv = () => {
    const header = 'AWB,Route,Flight,STD,Agent,Chargeable kg,Weight charge,Valuation,Other agent,Other carrier,Total,Commission %,Commission,Net revenue,Terms,CASS settled,Status,Recognized at'
    const body = lines.map((l) => [
      l.awbNumber, l.route, l.flightNo ?? 'NOT-FLOWN', l.flightStd ? new Date(l.flightStd).toISOString() : '',
      `${l.agentCode ?? 'WALK-IN'} ${l.agentName ?? ''}`, l.chargeableWeightKg, l.weightCharge, l.valuationCharge,
      l.otherDueAgent, l.otherDueCarrier, l.totalCharge, l.commissionPct, l.commission, l.netRevenue,
      l.paymentTerms, l.cassSettled ? 'YES' : 'NO', l.status, l.recognizedAt ?? '',
    ].map((v) => `"${String(v).replaceAll('"', '""')}"`).join(',')).join('\n')
    const blob = new Blob([`${header}\n${body}\n`], { type: 'text/csv;charset=utf-8' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = `CRA-${period}.csv`
    a.click()
    URL.revokeObjectURL(a.href)
    toast({ title: `CRA-${period}.csv exported`, description: `${lines.length} revenue lines for the accounting system` })
  }

  const kpis = useMemo(() => [
    { label: 'Freight revenue', value: summary ? fmtMoney(summary.freightRevenue) : '-', icon: TrendingUp, cls: 'text-primary' },
    { label: 'Other-carrier charges', value: summary ? fmtMoney(summary.otherRevenue) : '-', icon: Wallet, cls: '' },
    { label: 'Agent commissions', value: summary ? fmtMoney(-summary.commissions) : '-', icon: Wallet, cls: 'text-amber-600' },
    { label: 'NET revenue', value: summary ? fmtMoney(summary.netRevenue) : '-', icon: Calculator, cls: 'text-emerald-700' },
  ], [summary])

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <div>
          <p className="mb-1 text-[11px] text-muted-foreground">Accounting period (YYYY-MM) · revenue recognized on flight STD</p>
          <Input value={period} onChange={(e) => setPeriod(e.target.value)} className="h-9 w-36 font-mono text-xs" />
        </div>
        <Button onClick={load} disabled={busy} className="h-9 gap-1.5"><RefreshCw className="h-4 w-4" /> Run CRA</Button>
        <Button onClick={exportCsv} disabled={lines.length === 0} variant="outline" className="h-9 gap-1.5"><Download className="h-4 w-4" /> Export CSV</Button>
        <p className="ml-auto max-w-md text-[11px] text-muted-foreground">
          Commission = booking agent&apos;s IATA % on freight revenue · carrier other-charges add to net · agent pass-throughs excluded.
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {kpis.map((k) => (
          <Card key={k.label} className="p-4">
            <p className="flex items-center gap-1.5 text-xs text-muted-foreground"><k.icon className={`h-3.5 w-3.5 ${k.cls}`} /> {k.label}</p>
            <p className={`mt-1 text-xl font-semibold ${k.cls}`}>{k.value}</p>
          </Card>
        ))}
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {[
          { label: 'Prepaid', value: summary?.prepaid },
          { label: 'Collect', value: summary?.collect },
          { label: 'CASS settled', value: summary?.cassSettled },
          { label: 'Pending settlement', value: summary?.pendingSettlement },
        ].map((k) => (
          <Card key={k.label} className="px-4 py-3">
            <p className="text-[11px] text-muted-foreground">{k.label}</p>
            <p className="text-sm font-semibold">{k.value !== undefined ? fmtMoney(k.value) : '-'}</p>
          </Card>
        ))}
      </div>

      <Tabs defaultValue="flights">
        <TabsList>
          <TabsTrigger value="flights" className="gap-1.5"><Plane className="h-3.5 w-3.5" /> By flight</TabsTrigger>
          <TabsTrigger value="accounts">By account</TabsTrigger>
          <TabsTrigger value="lines">AWB detail ({lines.length})</TabsTrigger>
        </TabsList>

        <TabsContent value="flights" className="mt-4">
          <Card>
            <CardHeader className="pb-2"><CardTitle className="text-sm">Revenue per operating flight · {period}</CardTitle></CardHeader>
            <CardContent className="p-0">
              <div className="max-h-[52vh] overflow-auto scroll-thin">
                <Table>
                  <TableHeader className="sticky top-0 bg-card z-10">
                    <TableRow>
                      <TableHead>Flight</TableHead><TableHead>STD</TableHead><TableHead>Status</TableHead>
                      <TableHead className="text-right">AWBs</TableHead><TableHead className="text-right">Chargeable</TableHead>
                      <TableHead className="text-right">Revenue</TableHead><TableHead className="text-right">Commission</TableHead>
                      <TableHead className="text-right">Net</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {byFlight.length === 0 && <TableRow><TableCell colSpan={8} className="py-6 text-center text-xs text-muted-foreground">No revenue in {period}</TableCell></TableRow>}
                    {byFlight.map((f) => (
                      <TableRow key={f.flightNo}>
                        <TableCell className="font-mono text-xs font-semibold">{f.flightNo}</TableCell>
                        <TableCell className="text-xs">{f.std ? fmtDate(f.std) : '-'}</TableCell>
                        <TableCell>{f.status !== '-' ? <TagBadge label={f.status} /> : <span className="text-[11px] text-muted-foreground">unflown</span>}</TableCell>
                        <TableCell className="text-right text-xs">{f.awbCount}</TableCell>
                        <TableCell className="text-right text-xs">{Math.round(f.chargeableKg).toLocaleString('en-US')} kg</TableCell>
                        <TableCell className="text-right text-xs">{fmtMoney(f.revenue)}</TableCell>
                        <TableCell className="text-right text-xs text-amber-600">{fmtMoney(-f.commission)}</TableCell>
                        <TableCell className="text-right text-xs font-semibold text-emerald-700">{fmtMoney(f.net)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="accounts" className="mt-4">
          <Card>
            <CardHeader className="pb-2"><CardTitle className="text-sm">Settlement per booking account · {period}</CardTitle></CardHeader>
            <CardContent className="p-0">
              <div className="max-h-[52vh] overflow-auto scroll-thin">
                <Table>
                  <TableHeader className="sticky top-0 bg-card z-10">
                    <TableRow>
                      <TableHead>Agent</TableHead><TableHead className="text-right">AWBs</TableHead>
                      <TableHead className="text-right">Revenue</TableHead><TableHead className="text-right">Commission</TableHead>
                      <TableHead className="text-right">Net</TableHead><TableHead className="text-right">Settled</TableHead>
                      <TableHead className="text-right">Outstanding</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {byAccount.length === 0 && <TableRow><TableCell colSpan={7} className="py-6 text-center text-xs text-muted-foreground">No account revenue in {period}</TableCell></TableRow>}
                    {byAccount.map((a) => (
                      <TableRow key={a.agentCode}>
                        <TableCell>
                          <div className="text-xs font-semibold">{a.agentName}</div>
                          <div className="font-mono text-[10px] text-muted-foreground">{a.agentCode}</div>
                        </TableCell>
                        <TableCell className="text-right text-xs">{a.awbCount}</TableCell>
                        <TableCell className="text-right text-xs">{fmtMoney(a.revenue)}</TableCell>
                        <TableCell className="text-right text-xs text-amber-600">{fmtMoney(-a.commission)}</TableCell>
                        <TableCell className="text-right text-xs font-semibold">{fmtMoney(a.net)}</TableCell>
                        <TableCell className="text-right text-xs text-emerald-700">{fmtMoney(a.settled)}</TableCell>
                        <TableCell className="text-right text-xs text-red-600">{fmtMoney(a.outstanding)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="lines" className="mt-4">
          <Card>
            <CardContent className="p-0">
              <div className="max-h-[52vh] overflow-auto scroll-thin">
                <Table>
                  <TableHeader className="sticky top-0 bg-card z-10">
                    <TableRow>
                      <TableHead>AWB</TableHead><TableHead>Flight</TableHead><TableHead>Agent</TableHead>
                      <TableHead className="text-right">Chg. kg</TableHead><TableHead className="text-right">Freight</TableHead>
                      <TableHead className="text-right">Other C</TableHead><TableHead className="text-right">Commission</TableHead>
                      <TableHead className="text-right">Net</TableHead><TableHead>Status</TableHead><TableHead>Settled</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {lines.length === 0 && <TableRow><TableCell colSpan={10} className="py-6 text-center text-xs text-muted-foreground">No AWB lines in {period}</TableCell></TableRow>}
                    {lines.map((l) => (
                      <TableRow key={l.awbNumber}>
                        <TableCell className="font-mono text-xs font-semibold">{l.awbNumber}<div className="text-[10px] text-muted-foreground">{l.route}</div></TableCell>
                        <TableCell className="font-mono text-xs">{l.flightNo ?? <span className="text-muted-foreground">not flown</span>}<div className="text-[10px] text-muted-foreground">{l.flightStd ? fmtDate(l.flightStd) : ''}</div></TableCell>
                        <TableCell className="text-xs">{l.agentName ?? 'Walk-in'}<div className="font-mono text-[10px] text-muted-foreground">{l.agentCode ?? ''}</div></TableCell>
                        <TableCell className="text-right text-xs">{l.chargeableWeightKg.toLocaleString('en-US')}</TableCell>
                        <TableCell className="text-right text-xs">{fmtMoney(l.weightCharge + l.valuationCharge, l.currency)}</TableCell>
                        <TableCell className="text-right text-xs">{fmtMoney(l.otherDueCarrier)}</TableCell>
                        <TableCell className="text-right text-xs text-amber-600">{fmtMoney(-l.commission)} <span className="text-[10px] text-muted-foreground">{l.commissionPct}%</span></TableCell>
                        <TableCell className="text-right text-xs font-semibold text-emerald-700">{fmtMoney(l.netRevenue)}</TableCell>
                        <TableCell><StatusBadge status={l.status} /></TableCell>
                        <TableCell>{l.cassSettled ? <TagBadge label="CASS" text="CASS" /> : <TagBadge label="DIRECT" text="direct" />}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  )
}
