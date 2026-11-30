'use client'

import { useEffect, useState } from 'react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { FileSpreadsheet, Landmark, ReceiptText, Scale, ScrollText } from 'lucide-react'
import { useToast } from '@/hooks/use-toast'
import { api, fmtDate, fmtMoney } from './client-api'
import { PrintButton } from './PrintDocs'
import { TagBadge } from './shared'
import { GeneralInvoiceTab } from './GeneralInvoice'

// ---------------- CASS ----------------

interface CassFileRow {
  id: string
  period: string
  airlineCode: string
  direction: string
  awbCount: number
  totalWeightKg: number
  totalAmount: number
  currency: string
  status: string
  createdAt: string
}

function currentPeriod(): string {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
}

function CassTab() {
  const [files, setFiles] = useState<CassFileRow[]>([])
  const [period, setPeriod] = useState(currentPeriod())
  const [preview, setPreview] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const { toast } = useToast()

  const load = () => api<{ files: CassFileRow[] }>('/api/billing/cass').then((d) => setFiles(d.files)).catch(() => {})
  useEffect(() => { load() }, [])

  const generate = async () => {
    setBusy(true)
    try {
      const res = await api<{ file: CassFileRow; fileContent: string; totals: { awbCount: number; totalWeightKg: number; totalAmount: number } }>('/api/billing/cass', { method: 'POST', body: { period } })
      toast({ title: `CASS file generated · ${res.totals.awbCount} AWBs`, description: `${fmtMoney(res.totals.totalAmount)} · ${res.totals.totalWeightKg} kg chargeable` })
      setPreview(res.fileContent)
      load()
    } catch (e) {
      toast({ title: 'Generation failed', description: (e as Error).message, variant: 'destructive' })
    } finally {
      setBusy(false)
    }
  }

  const download = async (id: string) => {
    const res = await fetch(`/api/billing/cass/${id}/file`)
    const text = await res.text()
    setPreview(text)
  }

  return (
    <div className="space-y-4">
      <Card className="p-4">
        <div className="flex flex-wrap items-end gap-2">
          <div>
            <p className="mb-1 text-[11px] text-muted-foreground">Billing period (YYYY-MM)</p>
            <Input value={period} onChange={(e) => setPeriod(e.target.value)} className="h-9 w-36 font-mono text-xs" />
          </div>
          <Button onClick={generate} disabled={busy} className="h-9 gap-1.5"><FileSpreadsheet className="h-4 w-4" /> Generate CASS file</Button>
          <p className="ml-auto max-w-md text-[11px] text-muted-foreground">
            Aggregates every CASS-settled AWB of the period per agent into a CASSLink-ready pipe-delimited billing file (header · AWB detail · totals trailer).
          </p>
        </div>
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-sm">Billing files</CardTitle></CardHeader>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="text-[11px]">Period</TableHead>
                  <TableHead className="text-[11px]">AWBs</TableHead>
                  <TableHead className="text-[11px]">Weight</TableHead>
                  <TableHead className="text-[11px]">Amount</TableHead>
                  <TableHead className="text-[11px]">Status</TableHead>
                  <TableHead className="text-right text-[11px]">File</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {files.map((f) => (
                  <TableRow key={f.id}>
                    <TableCell className="py-1.5 font-mono text-xs">{f.period}</TableCell>
                    <TableCell className="py-1.5 text-xs">{f.awbCount}</TableCell>
                    <TableCell className="py-1.5 text-xs">{f.totalWeightKg.toLocaleString()} kg</TableCell>
                    <TableCell className="py-1.5 text-xs">{fmtMoney(f.totalAmount, f.currency)}</TableCell>
                    <TableCell className="py-1.5"><TagBadge label={f.status} /></TableCell>
                    <TableCell className="py-1.5 text-right">
                      <div className="flex items-center justify-end gap-1">
                        <Button variant="outline" size="sm" className="h-7 text-[11px]" onClick={() => download(f.id)}>View</Button>
                        <PrintButton kind="cass-file" refId={f.id} label="" compact />
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
                {files.length === 0 && <TableRow><TableCell colSpan={6} className="py-6 text-center text-xs text-muted-foreground">No files yet · generate one above</TableCell></TableRow>}
              </TableBody>
            </Table>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2"><CardTitle className="flex items-center gap-2 text-sm"><ScrollText className="h-4 w-4 text-primary" /> File preview (CASSLink layout)</CardTitle></CardHeader>
          <CardContent>
            <pre className="max-h-72 overflow-auto scroll-thin whitespace-pre rounded-md bg-stone-950 p-3 text-[10.5px] leading-relaxed text-amber-100">
              {preview ?? 'Generate or View a file to preview the billing record layout'}
            </pre>
          </CardContent>
        </Card>
      </div>
    </div>
  )
}

// ---------------- Non-CASS ----------------

interface Invoice {
  id: string
  invoiceNo: string
  period: string
  awbCount: number
  amount: number
  currency: string
  status: string
  dueDate: string
  participant: { code: string; name: string; cassAgent: boolean }
}

function NonCassTab() {
  const [invoices, setInvoices] = useState<Invoice[]>([])
  const [totals, setTotals] = useState<{ open: number; overdue: number; paid: number; count: number } | null>(null)
  const [period, setPeriod] = useState(currentPeriod())
  const [busy, setBusy] = useState(false)
  const { toast } = useToast()

  const load = () => api<{ invoices: Invoice[]; totals: { open: number; overdue: number; paid: number; count: number } }>('/api/billing/noncass')
    .then((d) => { setInvoices(d.invoices); setTotals(d.totals) })
    .catch(() => {})
  useEffect(() => { load() }, [])

  const issue = async () => {
    setBusy(true)
    try {
      const res = await api<{ count: number }>('/api/billing/noncass', { method: 'POST', body: { period } })
      toast({ title: `${res.count} invoice(s) issued`, description: `Direct accounts billed for ${period}` })
      load()
    } catch (e) {
      toast({ title: 'Issuing failed', description: (e as Error).message, variant: 'destructive' })
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {[
          { label: 'Open', value: totals ? fmtMoney(totals.open) : '-' },
          { label: 'Overdue', value: totals ? fmtMoney(totals.overdue) : '-' },
          { label: 'Paid', value: totals ? fmtMoney(totals.paid) : '-' },
          { label: 'Invoices', value: totals ? totals.count : '-' },
        ].map((k) => (
          <Card key={k.label} className="p-4">
            <p className="text-xs text-muted-foreground">{k.label}</p>
            <p className="mt-1 text-xl font-semibold">{k.value}</p>
          </Card>
        ))}
      </div>

      <Card className="p-4">
        <div className="flex flex-wrap items-end gap-2">
          <div>
            <p className="mb-1 text-[11px] text-muted-foreground">Billing period</p>
            <Input value={period} onChange={(e) => setPeriod(e.target.value)} className="h-9 w-36 font-mono text-xs" />
          </div>
          <Button onClick={issue} disabled={busy} className="h-9 gap-1.5"><ReceiptText className="h-4 w-4" /> Issue invoices</Button>
          <p className="ml-auto max-w-md text-[11px] text-muted-foreground">
            Non-CASS accounts (direct shippers &amp; non-interline agents) are invoiced directly with 30-day credit terms · AWB charges roll up per participant.
          </p>
        </div>
      </Card>

      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-sm">Direct-billing invoices</CardTitle></CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="text-[11px]">Invoice</TableHead>
                <TableHead className="text-[11px]">Account</TableHead>
                <TableHead className="text-[11px]">Period</TableHead>
                <TableHead className="text-[11px]">AWBs</TableHead>
                <TableHead className="text-[11px]">Amount</TableHead>
                <TableHead className="text-[11px]">Due</TableHead>
                <TableHead className="text-[11px]">Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {invoices.map((i) => (
                <TableRow key={i.id}>
                  <TableCell className="py-1.5 font-mono text-xs font-semibold">{i.invoiceNo}</TableCell>
                  <TableCell className="py-1.5 text-xs">{i.participant.name} <span className="font-mono text-muted-foreground">({i.participant.code})</span></TableCell>
                  <TableCell className="py-1.5 font-mono text-xs">{i.period}</TableCell>
                  <TableCell className="py-1.5 text-xs">{i.awbCount}</TableCell>
                  <TableCell className="py-1.5 text-xs">{fmtMoney(i.amount, i.currency)}</TableCell>
                  <TableCell className="py-1.5 text-xs">{fmtDate(i.dueDate)}</TableCell>
                  <TableCell className="py-1.5"><div className="flex items-center gap-1.5"><TagBadge label={i.status} /><PrintButton kind="invoice" refId={i.invoiceNo} label="" compact /></div></TableCell>
                </TableRow>
              ))}
              {invoices.length === 0 && <TableRow><TableCell colSpan={7} className="py-6 text-center text-xs text-muted-foreground">No invoices · issue for a period above</TableCell></TableRow>}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  )
}

// ---------------- ICH ----------------

interface IchRow {
  id: string
  period: string
  counterpartyCode: string
  billedToThem: number
  owedByUs: number
  netAmount: number
  invoicesCount: number
  status: string
  settlementDate: string | null
}

function IchTab() {
  const [rows, setRows] = useState<IchRow[]>([])
  const [summary, setSummary] = useState<{ counterparties: number; grossReceivable: number; grossPayable: number; settlementLines: number; clearingFee?: number } | null>(null)
  const [period, setPeriod] = useState(currentPeriod())
  const [cps, setCps] = useState<string[]>(['EK', 'TK', 'BA'])
  const [busy, setBusy] = useState(false)
  const { toast } = useToast()

  const CP_OPTIONS = ['EK', 'TK', 'BA', 'QR', 'SQ', 'EK2'.slice(0, 2) === 'EK' ? 'LH' : 'LH', 'AA']

  const load = () => api<{ settlements: IchRow[]; summary: { counterparties: number; grossReceivable: number; grossPayable: number; settlementLines: number } }>('/api/billing/ich')
    .then((d) => { setRows(d.settlements); setSummary(d.summary) })
    .catch(() => {})
  useEffect(() => { load() }, [])

  const run = async () => {
    setBusy(true)
    try {
      const res = await api<{ summary: { clearingFee?: number } }>('/api/billing/ich', { method: 'POST', body: { period, counterparties: cps.length ? cps : ['EK'] } })
      toast({ title: 'ICH netting complete', description: `Clearing fee ${fmtMoney(res.summary.clearingFee ?? 0)} on net settled value` })
      load()
    } catch (e) {
      toast({ title: 'Netting failed', description: (e as Error).message, variant: 'destructive' })
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {[
          { label: 'Counterparties', value: summary ? summary.counterparties : '-' },
          { label: 'Gross receivable', value: summary ? fmtMoney(summary.grossReceivable) : '-' },
          { label: 'Gross payable', value: summary ? fmtMoney(summary.grossPayable) : '-' },
          { label: 'Settlement lines', value: summary ? summary.settlementLines : '-' },
        ].map((k) => (
          <Card key={k.label} className="p-4">
            <p className="text-xs text-muted-foreground">{k.label}</p>
            <p className="mt-1 text-xl font-semibold">{k.value}</p>
          </Card>
        ))}
      </div>

      <Card className="p-4">
        <div className="flex flex-wrap items-end gap-2">
          <div>
            <p className="mb-1 text-[11px] text-muted-foreground">Clearing period</p>
            <Input value={period} onChange={(e) => setPeriod(e.target.value)} className="h-9 w-36 font-mono text-xs" />
          </div>
          <div>
            <p className="mb-1 text-[11px] text-muted-foreground">Interline partners</p>
            <div className="flex gap-1">
              {CP_OPTIONS.map((cp) => (
                <button
                  key={cp}
                  onClick={() => setCps((p) => (p.includes(cp) ? p.filter((x) => x !== cp) : [...p, cp]))}
                  className={`rounded-md border px-2.5 py-1.5 font-mono text-[11px] transition-colors ${cps.includes(cp) ? 'border-primary bg-primary text-primary-foreground' : 'bg-background'}`}
                >
                  {cp}
                </button>
              ))}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button onClick={run} disabled={busy} className="h-9 gap-1.5"><Scale className="h-4 w-4" /> Run netting</Button>
            <PrintButton kind="ich-statement" refId="-" label="Print ICH statement" />
          </div>
          <p className="ml-auto max-w-md text-[11px] text-muted-foreground">
            Bilateral netting per IATA Clearing House session: receivables and payables per partner collapse to one net line · gross flows never hit the bank.
          </p>
        </div>
      </Card>

      <Card>
        <CardHeader className="pb-2"><CardTitle className="flex items-center gap-2 text-sm"><Landmark className="h-4 w-4 text-primary" /> Netting results · {period}</CardTitle></CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="text-[11px]">Partner</TableHead>
                <TableHead className="text-right text-[11px]">Billed to them</TableHead>
                <TableHead className="text-right text-[11px]">Owed by us</TableHead>
                <TableHead className="text-right text-[11px]">Net</TableHead>
                <TableHead className="text-[11px]">Direction</TableHead>
                <TableHead className="text-[11px]">Invoices</TableHead>
                <TableHead className="text-[11px]">Settlement date</TableHead>
                <TableHead className="text-[11px]">Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.id}>
                  <TableCell className="py-1.5 font-mono text-xs font-bold">{r.counterpartyCode}</TableCell>
                  <TableCell className="py-1.5 text-right text-xs">{fmtMoney(r.billedToThem)}</TableCell>
                  <TableCell className="py-1.5 text-right text-xs">{fmtMoney(r.owedByUs)}</TableCell>
                  <TableCell className={`py-1.5 text-right text-xs font-semibold ${r.netAmount >= 0 ? 'text-green-700' : 'text-red-600'}`}>{fmtMoney(r.netAmount)}</TableCell>
                  <TableCell className="py-1.5"><Badge variant="outline" className={`text-[10px] ${r.netAmount >= 0 ? 'border-green-200 bg-green-50 text-green-700' : 'border-red-200 bg-red-50 text-red-700'}`}>{r.netAmount >= 0 ? 'WE RECEIVE' : 'WE PAY'}</Badge></TableCell>
                  <TableCell className="py-1.5 text-xs">{r.invoicesCount}</TableCell>
                  <TableCell className="py-1.5 text-xs">{fmtDate(r.settlementDate)}</TableCell>
                  <TableCell className="py-1.5"><TagBadge label={r.status} /></TableCell>
                </TableRow>
              ))}
              {rows.length === 0 && <TableRow><TableCell colSpan={8} className="py-6 text-center text-xs text-muted-foreground">No clearing rows · run netting above</TableCell></TableRow>}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  )
}

// ---------------- wrapper ----------------

export function BillingModule({ refreshToken }: { refreshToken: number }) {
  return (
    <Tabs defaultValue="cass" key={refreshToken}>
      <TabsList>
        <TabsTrigger value="cass" className="gap-1.5"><FileSpreadsheet className="h-3.5 w-3.5" /> CASS</TabsTrigger>
        <TabsTrigger value="noncass" className="gap-1.5"><ReceiptText className="h-3.5 w-3.5" /> Non-CASS</TabsTrigger>
        <TabsTrigger value="ich" className="gap-1.5"><Landmark className="h-3.5 w-3.5" /> ICH Clearing</TabsTrigger>
        {/* General Invoice · legacy free-form station billing (Gen.Invoice) */}
        <TabsTrigger value="geninv" className="gap-1.5"><ScrollText className="h-3.5 w-3.5" /> General Invoice</TabsTrigger>
      </TabsList>
      <TabsContent value="cass" className="mt-4"><CassTab /></TabsContent>
      <TabsContent value="noncass" className="mt-4"><NonCassTab /></TabsContent>
      <TabsContent value="ich" className="mt-4"><IchTab /></TabsContent>
      <TabsContent value="geninv" className="mt-4"><GeneralInvoiceTab /></TabsContent>
    </Tabs>
  )
}
