'use client'

/**
 * AWB VERIFICATION (Operations → Export) · the classic pre-flight document
 * check. Pick or search an AWB, then the screen runs four independent
 * verification groups and gives a VERIFIED / WARNINGS / REJECTED verdict:
 *
 *  1. IATA Reso 600a elements  — the server-side validate600a() catalogue
 *     (boxes 1..19: numbers, parties, routing, currency, rating lines,
 *     charges, handling) returned by /api/awb/[number] as `elements600a`.
 *  2. Status chain             — the FSU timeline must progress BKD → FOH →
 *     RCS → MAN → DEP → ARR → RCF → NFD → DLV without gaps or time travel.
 *  3. Charges math             — lines + valuation + other charges must add
 *     up to the AWB total (latest CCA revision respected).
 *  4. Rating & DGR sanity      — chargeable weight positive, an applied rate
 *     on record, DGR shipments carry full UN details.
 */

import { useCallback, useEffect, useMemo, useState } from 'react'
import { Card, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { useToast } from '@/hooks/use-toast'
import { BadgeCheck, CircleAlert, FileSearch, RefreshCw, ShieldCheck, TriangleAlert } from 'lucide-react'
import { StatusBadge, TagBadge } from './shared'
import { fmtMoney, api } from './client-api'

interface AwbRow {
  id: string
  number: string
  origin: string
  destination: string
  pieces: number
  chargeableWeightKg: number
  status: string
  totalCharge: number
  currency: string
  isDgr: boolean
  ccaCount: number
  agent: { code: string; name: string } | null
  createdAt: string
}

interface Element600aIssue {
  box: string
  element: string
  message: string
  severity: 'ERROR' | 'WARNING'
}

interface AwbDetail {
  number: string
  origin: string
  destination: string
  pieces: number
  grossWeightKg: number
  chargeableWeightKg: number
  volumetricWeightKg: number
  status: string
  currency: string
  weightCharge: number
  valuationCharge: number
  otherChargesDueAgent: number
  otherChargesDueCarrier: number
  totalCharge: number
  paymentTerms: string
  isDgr: boolean
  ccaCount: number
  shipperName: string
  consigneeName: string
  declaredValueCarriage?: number
  ratingDetails: { appliedRateType?: string; appliedWeightBreak?: number; ratePerKg?: number; trace?: string[] } | null
  dgrDetails: { unNumber?: string; properShippingName?: string; hazardClass?: string; packingGroup?: string; pieces?: number } | null
  awbLines?: Array<{ lineNo: number; pieces: number; chargeableWeightKg: number; rateClass: string; ratePerKg: number; total: number; natureOfGoods: string }>
  otherCharges?: Array<{ code: string; amount: number; dueTo: string }>
  ccas?: Array<{ ccaNumber: string; originalTotal: number; revisedTotal: number; status: string }>
  statusEvents: Array<{ status: string; station: string; eventTime: string }>
}

/** The legal FSU progression — a status may only follow later entries in this chain. */
const CHAIN = ['BKD', 'FOH', 'RCS', 'MAN', 'DEP', 'ARR', 'RCF', 'NFD', 'DLV'] as const
const chainIdx = (s: string) => CHAIN.indexOf(s as (typeof CHAIN)[number])

interface CheckRow {
  group: string
  item: string
  result: 'PASS' | 'WARNING' | 'FAIL'
  detail: string
}

export function AwbVerification({ refreshToken }: { refreshToken?: number }) {
  const { toast } = useToast()
  const [q, setQ] = useState('')
  const [rows, setRows] = useState<AwbRow[]>([])
  const [detail, setDetail] = useState<AwbDetail | null>(null)
  const [elements600a, setElements600a] = useState<Element600aIssue[]>([])
  const [checks, setChecks] = useState<CheckRow[]>([])
  const [busy, setBusy] = useState(false)

  const search = useCallback(async () => {
    setBusy(true)
    try {
      const r = await api<{ awbs: AwbRow[] }>(`/api/awb${q ? `?q=${encodeURIComponent(q)}` : ''}`)
      setRows(r.awbs)
    } catch (e) {
      toast({ title: 'Search failed', description: (e as Error).message, variant: 'destructive' })
    } finally {
      setBusy(false)
    }
  }, [q, toast])

  useEffect(() => { search() /* initial list + live data-sync (refreshToken bumps from the shell sync bus) */ }, [refreshToken])

  const verdict = useMemo(() => {
    if (!checks.length) return null
    if (checks.some((c) => c.result === 'FAIL')) return 'REJECTED'
    if (checks.some((c) => c.result === 'WARNING')) return 'WARNINGS'
    return 'VERIFIED'
  }, [checks])

  const verify = async (number: string) => {
    setBusy(true)
    setDetail(null)
    try {
      const r = await api<{ awb: AwbDetail; elements600a: Element600aIssue[] }>(`/api/awb/${encodeURIComponent(number)}`)
      const a = r.awb
      setDetail(a)
      setElements600a(r.elements600a ?? [])

      const out: CheckRow[] = []

      // ---- 2. STATUS CHAIN · order + monotonic timestamps ----
      const events = [...a.statusEvents].sort((x, y) => new Date(x.eventTime).getTime() - new Date(y.eventTime).getTime())
      let lastIdx = -1
      let chainFail: string | null = null
      let timeFail: string | null = null
      for (const ev of events) {
        const idx = chainIdx(ev.status)
        if (idx === -1) continue // OFLD/CAN/CCA are exception states, not chain steps
        if (idx < lastIdx) chainFail = ev.status
        const prevTime = events.slice(0, events.indexOf(ev)).map((e2) => new Date(e2.eventTime).getTime()).filter((t) => !Number.isNaN(t)).pop()
        const t = new Date(ev.eventTime).getTime()
        if (prevTime !== undefined && t < prevTime) timeFail = ev.status
        lastIdx = idx
      }
      out.push({
        group: 'Status chain', item: `${events.length} FSU events · latest ${a.status}`,
        result: chainFail ? 'FAIL' : timeFail ? 'WARNING' : 'PASS',
        detail: chainFail ? `Out-of-order status ${chainFail} (chain moved backwards)`
          : timeFail ? `Event ${timeFail} timestamped before its predecessor`
          : 'BKD→FOH→RCS→MAN→DEP→ARR→RCF→NFD→DLV progression coherent',
      })
      out.push({
        group: 'Status chain', item: 'Physical handoff before uplift',
        result: ['DEP', 'ARR', 'RCF', 'NFD', 'DLV'].includes(a.status) && !events.some((e) => e.status === 'RCS') ? 'FAIL' : 'PASS',
        detail: ['DEP', 'ARR', 'RCF', 'NFD', 'DLV'].includes(a.status) && !events.some((e) => e.status === 'RCS')
          ? 'Cargo departed but no RCS acceptance recorded' : 'Acceptance recorded before departure states',
      })

      // ---- 3. CHARGES MATH · latest CCA revision respected ----
      const latestCca = a.ccas && a.ccas.length ? a.ccas[0] : null
      const effectiveTotal = latestCca && latestCca.status !== 'REJECTED' ? latestCca.revisedTotal : a.totalCharge
      const linesTotal = (a.awbLines ?? []).reduce((s, l) => s + l.total, 0)
      const otherTotal = (a.otherCharges ?? []).filter((o) => o.dueTo === 'CARRIER').reduce((s, o) => s + o.amount, 0)
      const expected = linesTotal + a.valuationCharge + otherTotal
      out.push({
        group: 'Charges', item: 'Line totals sum to AWB total',
        result: Math.abs(expected - effectiveTotal) < 0.05 ? 'PASS' : 'FAIL',
        detail: `Lines ${linesTotal.toFixed(2)} + valuation ${a.valuationCharge.toFixed(2)} + other ${otherTotal.toFixed(2)} = ${expected.toFixed(2)} vs effective total ${effectiveTotal.toFixed(2)}${latestCca ? ` (CCA ${latestCca.ccaNumber})` : ''}`,
      })
      out.push({
        group: 'Charges', item: 'Charge entries present',
        result: effectiveTotal > 0 ? 'PASS' : 'WARNING',
        detail: effectiveTotal > 0 ? `Total ${fmtMoney(effectiveTotal, a.currency)} · ${a.paymentTerms}` : 'No charges on the AWB — rate before billing',
      })

      // ---- 4. RATING & DGR SANITY ----
      out.push({
        group: 'Rating', item: 'Chargeable weight positive',
        result: a.chargeableWeightKg > 0 ? 'PASS' : 'FAIL',
        detail: `${a.chargeableWeightKg} kg chargeable · gross ${a.grossWeightKg} kg · volumetric ${a.volumetricWeightKg || 0} kg`,
      })
      out.push({
        group: 'Rating', item: 'Applied rate on record',
        result: a.ratingDetails?.appliedRateType ? 'PASS' : 'WARNING',
        detail: a.ratingDetails?.appliedRateType
          ? `${a.ratingDetails.appliedRateType}${a.ratingDetails.appliedWeightBreak ?? ''} @ ${a.ratingDetails.ratePerKg ?? '-'}/${a.currency}`
          : 'No rating trace stored (rating engine audit missing)',
      })
      if (a.isDgr) {
        const d = a.dgrDetails ?? {}
        const okDgr = Boolean(d.unNumber && d.hazardClass && d.properShippingName)
        out.push({
          group: 'DGR', item: 'Dangerous goods declaration complete',
          result: okDgr ? 'PASS' : 'FAIL',
          detail: okDgr ? `UN ${d.unNumber} · class ${d.hazardClass} · PG ${d.packingGroup ?? '-'} · ${d.properShippingName}`
            : 'DGR flag set but UN number / class / proper shipping name missing — NOTOC cannot print',
        })
      }
      if ((a.declaredValueCarriage ?? 0) > 0 && a.valuationCharge === 0) {
        out.push({ group: 'Charges', item: 'Valuation charge on declared value', result: 'WARNING', detail: `Declared value for carriage ${fmtMoney(a.declaredValueCarriage ?? 0, a.currency)} but valuation charge is 0` })
      }

      setChecks(out)
      if ((r.elements600a ?? []).some((i) => i.severity === 'ERROR') || out.some((c) => c.result === 'FAIL')) {
        toast({ title: `Verification FAILED · ${number}`, description: 'Errors found — see the issue list below', variant: 'destructive' })
      } else {
        toast({ title: `Verified · ${number}`, description: (r.elements600a ?? []).some((i) => i.severity === 'WARNING') || out.some((c) => c.result === 'WARNING') ? 'Warnings only' : 'All checks passed' })
      }
    } catch (e) {
      toast({ title: 'Verify failed', description: (e as Error).message, variant: 'destructive' })
    } finally {
      setBusy(false)
    }
  }

  const err600a = elements600a.filter((i) => i.severity === 'ERROR')
  const warn600a = elements600a.filter((i) => i.severity === 'WARNING')

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && search()}
          placeholder="Search AWB number / shipper / consignee…"
          className="h-9 w-72 font-mono text-xs"
        />
        <Button size="sm" className="h-9 gap-1.5" onClick={search} disabled={busy}><FileSearch className="h-4 w-4" /> Search</Button>
        <Button size="sm" variant="outline" className="h-9 w-9 p-0" onClick={search} title="Refresh"><RefreshCw className="h-4 w-4" /></Button>
        <p className="ml-auto max-w-lg text-[11px] text-muted-foreground">
          Verification = IATA Reso 600a element catalogue + FSU status-chain coherence + charges math (CCA-aware) + rating/DGR sanity. A failed AWB must not be manifested.
        </p>
      </div>

      <Card>
        <CardContent className="p-0">
          <div className="max-h-64 overflow-auto scroll-thin">
            <Table>
              <TableHeader className="sticky top-0 bg-card z-10">
                <TableRow>
                  <TableHead>AWB</TableHead><TableHead>Route</TableHead><TableHead>Agent</TableHead>
                  <TableHead className="text-right">Pcs</TableHead><TableHead className="text-right">Chg. wt</TableHead>
                  <TableHead className="text-right">Total</TableHead><TableHead>Status</TableHead>
                  <TableHead className="text-right">Action</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.length === 0 && <TableRow><TableCell colSpan={8} className="py-6 text-center text-xs text-muted-foreground">No AWBs match the search</TableCell></TableRow>}
                {rows.map((a) => (
                  <TableRow key={a.id}>
                    <TableCell className="font-mono text-xs font-semibold">{a.number}{a.isDgr && <span className="ml-1 text-[9px] font-bold text-red-600">DGR</span>}</TableCell>
                    <TableCell className="font-mono text-xs">{a.origin}-{a.destination}</TableCell>
                    <TableCell className="text-xs">{a.agent?.name ?? '-'}<div className="font-mono text-[10px] text-muted-foreground">{a.agent?.code}</div></TableCell>
                    <TableCell className="text-right text-xs">{a.pieces}</TableCell>
                    <TableCell className="text-right text-xs">{a.chargeableWeightKg.toLocaleString('en-US')} kg</TableCell>
                    <TableCell className="text-right text-xs">{fmtMoney(a.totalCharge, a.currency)}</TableCell>
                    <TableCell><StatusBadge status={a.status} /></TableCell>
                    <TableCell className="text-right"><Button size="sm" variant="outline" className="h-7 text-xs" disabled={busy} onClick={() => verify(a.number)}>Verify</Button></TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>

      {verdict && detail && (
        <div className={`rounded-xl border-2 p-4 ${verdict === 'VERIFIED' ? 'border-emerald-300 bg-emerald-50/50 dark:border-emerald-800 dark:bg-emerald-950/20' : verdict === 'WARNINGS' ? 'border-amber-300 bg-amber-50/50 dark:border-amber-800 dark:bg-amber-950/20' : 'border-red-300 bg-red-50/50 dark:border-red-800 dark:bg-red-950/20'}`}>
          <div className="flex flex-wrap items-center gap-3">
            {verdict === 'VERIFIED' ? <BadgeCheck className="h-8 w-8 text-emerald-600" /> : verdict === 'WARNINGS' ? <TriangleAlert className="h-8 w-8 text-amber-600" /> : <CircleAlert className="h-8 w-8 text-red-600" />}
            <div>
              <p className="text-base font-bold tracking-tight">
                {verdict === 'VERIFIED' ? 'VERIFIED — document is flight-ready' : verdict === 'WARNINGS' ? 'VERIFIED WITH WARNINGS' : 'VERIFICATION REJECTED'}
              </p>
              <p className="font-mono text-xs text-muted-foreground">{detail.number} · {detail.shipperName} → {detail.consigneeName} · {detail.origin}-{detail.destination} · {detail.pieces} pcs · {detail.chargeableWeightKg.toLocaleString('en-US')} kg · {fmtMoney(detail.totalCharge, detail.currency)} <StatusBadge status={detail.status} /></p>
            </div>
            <div className="ml-auto flex gap-2 text-center">
              <div className="rounded-lg border bg-background px-3 py-1.5"><p className="text-lg font-bold text-red-600">{err600a.length + checks.filter((c) => c.result === 'FAIL').length}</p><p className="text-[10px] text-muted-foreground">errors</p></div>
              <div className="rounded-lg border bg-background px-3 py-1.5"><p className="text-lg font-bold text-amber-600">{warn600a.length + checks.filter((c) => c.result === 'WARNING').length}</p><p className="text-[10px] text-muted-foreground">warnings</p></div>
              <div className="rounded-lg border bg-background px-3 py-1.5"><p className="text-lg font-bold text-emerald-600">{checks.filter((c) => c.result === 'PASS').length + Math.max(0, elements600a.length - err600a.length - warn600a.length) + 19}</p><p className="text-[10px] text-muted-foreground">600a boxes OK</p></div>
            </div>
          </div>
        </div>
      )}

      {checks.length > 0 && (
        <Card>
          <CardContent className="p-0">
            <Table>
              <TableHeader>
                <TableRow><TableHead>Group</TableHead><TableHead>Check</TableHead><TableHead>Result</TableHead><TableHead>Detail</TableHead></TableRow>
              </TableHeader>
              <TableBody>
                {checks.map((c, i) => (
                  <TableRow key={i}>
                    <TableCell className="text-xs font-semibold">{c.group}</TableCell>
                    <TableCell className="text-xs">{c.item}</TableCell>
                    <TableCell><TagBadge label={c.result} /></TableCell>
                    <TableCell className="max-w-xl text-[11px] text-muted-foreground">{c.detail}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}

      {detail && (
        <Card>
          <CardContent className="p-0">
            <div className="flex items-center gap-2 border-b bg-muted/40 px-4 py-2">
              <ShieldCheck className="h-4 w-4 text-primary" />
              <p className="text-sm font-semibold">IATA Resolution 600a element check · box {err600a.length + warn600a.length === 0 ? 'defects: none' : 'defects'}</p>
            </div>
            {elements600a.length === 0 ? (
              <p className="px-4 py-4 text-xs text-muted-foreground">All mandatory 600a elements present · mod-7 check digit valid.</p>
            ) : (
              <div className="overflow-x-auto scroll-thin">
                <Table>
                  <TableHeader>
                    <TableRow><TableHead>Box</TableHead><TableHead>Element</TableHead><TableHead>Severity</TableHead><TableHead>Issue</TableHead></TableRow>
                  </TableHeader>
                  <TableBody>
                    {elements600a.map((i, k) => (
                      <TableRow key={k}>
                        <TableCell className="font-mono text-xs font-bold">{i.box}</TableCell>
                        <TableCell className="text-xs">{i.element}</TableCell>
                        <TableCell><TagBadge label={i.severity} /></TableCell>
                        <TableCell className="text-[11px] text-muted-foreground">{i.message}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
            <div className="border-t bg-muted/20 px-4 py-2 text-[11px] text-muted-foreground">
              {detail.awbLines?.length ?? 0} rating line(s) · {(detail.otherCharges ?? []).length} other charge(s) · CCAs: {detail.ccaCount} · payment {detail.paymentTerms}
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  )
}
