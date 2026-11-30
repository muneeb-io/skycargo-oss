'use client'

// ============================================================
// GENERAL INVOICE · legacy "Gen.Invoice" free-form station billing
// Any charge the warehouse/station raises outside the AWB rating flow:
// warehouse handling, storage, documentation fees. Product lines carry SHC
// grouping, calc sign (+ charge / - credit) and per-line tax; the header
// has the Exclude-from-accounting flag. Totals are computed from the lines
// on every read (server does the same, /api/general-invoices).
// Write access mirrors the API: billing.manage (airline staff / admin).
// ============================================================

import { useCallback, useEffect, useState } from 'react'
import { Card, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { useToast } from '@/hooks/use-toast'
import { Plus, RefreshCw, ReceiptText, Banknote, Ban, Trash2 } from 'lucide-react'
import { TagBadge } from './shared'
import { api, loadUser, fmtMoney } from './client-api'
import { HelpField } from './field-help'

interface InvLine {
  id?: string
  product: string
  description: string
  shc: string
  quantity: string
  unitPrice: string
  calcSign: '+' | '-'
  taxPct: string
}

interface GeneralInvoice {
  id: string
  invoiceNo: string
  station: string
  currency: string
  invoiceType: string
  invoiceDate: string
  dueDate: string
  awbNumber: string | null
  customerRef: string | null
  invoiceTo: string | null
  excludeTax: boolean
  taxPct: number
  office: string | null
  remarks: string | null
  status: string
  participant: { code: string; name: string } | null
  deliveryOrderId: string | null
  lines: Array<{ id: string; product: string; description: string; shc: string | null; quantity: number; unitPrice: number; amount: number; calcSign: string; taxPct: number }>
  totals: { beforeTax: number; tax: number; total: number }
}

interface DeliveryOrderLite {
  id: string
  doNumber: string
  awb: { number: string; pieces: number }
  warehouseCharges: number
  chargesCollected: number
  status: string
}

const EMPTY_LINE: InvLine = { product: 'WHC', description: '', shc: '', quantity: '1', unitPrice: '', calcSign: '+', taxPct: '' }

function toLocalInput(iso: string): string {
  const d = new Date(iso)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`
}

/** Client-side mirror of the server totals (preview while typing). */
function previewTotals(lines: InvLine[], excludeTax: boolean, headerTaxPct: string) {
  let beforeTax = 0
  let tax = 0
  for (const l of lines) {
    const amount = (Number(l.quantity) || 0) * (Number(l.unitPrice) || 0)
    const net = l.calcSign === '-' ? -amount : amount
    const eff = excludeTax ? 0 : Number(l.taxPct) > 0 ? Number(l.taxPct) : Number(headerTaxPct) || 0
    beforeTax += net
    tax += (net * eff) / 100
  }
  const round = (n: number) => Math.round(n * 100) / 100
  return { beforeTax: round(beforeTax), tax: round(tax), total: round(beforeTax + tax) }
}

export function GeneralInvoiceTab({ refreshToken }: { refreshToken?: number }) {
  const { toast } = useToast()
  const [invoices, setInvoices] = useState<GeneralInvoice[]>([])
  const [dos, setDos] = useState<DeliveryOrderLite[]>([])
  const [dialogOpen, setDialogOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [cancelTarget, setCancelTarget] = useState<GeneralInvoice | null>(null)

  const [form, setForm] = useState({
    station: 'LHE',
    currency: 'PKR',
    invoiceType: 'GEN',
    invoiceDate: '',
    dueDate: '',
    awbNumber: '',
    customerRef: '',
    invoiceTo: '',
    excludeTax: false,
    taxPct: '0',
    office: '',
    remarks: '',
    sourceDo: '',
  })
  const [lines, setLines] = useState<InvLine[]>([{ ...EMPTY_LINE, description: '' }])

  const canManage = ['ADMIN', 'AIRLINE_STAFF'].includes(loadUser().role)

  const load = useCallback(async () => {
    try {
      const r = await api<{ invoices: GeneralInvoice[] }>('/api/general-invoices')
      setInvoices(r.invoices)
      const d = await api<{ deliveryOrders: DeliveryOrderLite[] }>('/api/delivery-orders')
      setDos(d.deliveryOrders.filter((x) => x.status === 'PENDING' || x.status === 'PARTIAL' || x.warehouseCharges > 0))
    } catch (e) {
      toast({ title: 'Load failed', description: (e as Error).message, variant: 'destructive' })
    }
  }, [toast])

  useEffect(() => {
    load()
  }, [load, refreshToken])

  const openCreate = () => {
    const now = new Date()
    const due = new Date(now.getTime() + 14 * 86400000)
    const p = (n: number) => String(n).padStart(2, '0')
    setForm((f) => ({
      ...f,
      invoiceDate: toLocalInput(now.toISOString()),
      dueDate: `${due.getFullYear()}-${p(due.getMonth() + 1)}-${p(due.getDate())}`,
      sourceDo: '',
    }))
    setLines([{ ...EMPTY_LINE, description: '' }])
    setDialogOpen(true)
  }

  const setLine = (i: number, patch: Partial<InvLine>) => setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)))

  const prefillFromDelivery = (doId: string) => {
    setForm((f) => ({ ...f, sourceDo: doId }))
    const d = dos.find((x) => x.id === doId)
    if (!d) return
    setLines([
      {
        product: 'WHC',
        description: `Warehouse handling ${d.awb.number} · ${d.awb.pieces} pcs (from ${d.doNumber})`,
        shc: '',
        quantity: '1',
        unitPrice: String(d.warehouseCharges || 0),
        calcSign: '+',
        taxPct: '',
      },
    ])
    setForm((f) => ({ ...f, awbNumber: d.awb.number, invoiceType: 'WAREHOUSE' }))
  }

  const submit = async () => {
    setBusy(true)
    try {
      const payload = {
        station: form.station,
        currency: form.currency,
        invoiceType: form.invoiceType,
        invoiceDate: new Date(form.invoiceDate).toISOString(),
        dueDate: new Date(`${form.dueDate}T23:59:59`).toISOString(),
        awbNumber: form.awbNumber || null,
        customerRef: form.customerRef || null,
        invoiceTo: form.invoiceTo || null,
        excludeTax: form.excludeTax,
        taxPct: Number(form.taxPct) || 0,
        office: form.office || null,
        remarks: form.remarks || null,
        deliveryOrderId: form.sourceDo || null,
        lines: lines
          .filter((l) => l.product.trim() && l.description.trim())
          .map((l, i) => ({
            product: l.product,
            description: l.description,
            shc: l.shc || null,
            quantity: Number(l.quantity) || 1,
            unitPrice: Number(l.unitPrice) || 0,
            calcSign: l.calcSign,
            taxPct: Number(l.taxPct) || 0,
            seq: i,
          })),
      }
      const r = await api<{ invoice: GeneralInvoice }>('/api/general-invoices', { method: 'POST', body: payload })
      toast({ title: `Invoice ${r.invoice.invoiceNo} created`, description: `Total ${fmtMoney(r.invoice.totals.total, r.invoice.currency)}` })
      setDialogOpen(false)
      load()
    } catch (e) {
      toast({ title: 'Save failed', description: (e as Error).message, variant: 'destructive' })
    } finally {
      setBusy(false)
    }
  }

  const setStatus = async (inv: GeneralInvoice, status: 'PAID' | 'CANCELLED') => {
    try {
      await api(`/api/general-invoices/${inv.id}`, { method: 'PATCH', body: { status } })
      toast({ title: status === 'PAID' ? `Invoice ${inv.invoiceNo} marked PAID` : `Invoice ${inv.invoiceNo} cancelled` })
      setCancelTarget(null)
      load()
    } catch (e) {
      toast({ title: 'Update failed', description: (e as Error).message, variant: 'destructive' })
    }
  }

  const totals = previewTotals(lines, form.excludeTax, form.taxPct)
  const outstanding = invoices.filter((i) => i.status === 'OPEN').reduce((s, i) => s + i.totals.total, 0)

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-2 text-xs">
          <Card className="px-3 py-2"><ReceiptText className="mr-1 inline h-3.5 w-3.5" /> <span className="font-semibold">{invoices.length}</span> invoices</Card>
          <Card className="px-3 py-2"><Banknote className="mr-1 inline h-3.5 w-3.5" /> outstanding <span className="font-semibold">{outstanding.toLocaleString('en-US', { minimumFractionDigits: 2 })}</span> <span className="text-[10px] text-muted-foreground">(sum · all currencies)</span></Card>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" size="icon" onClick={() => load()}><RefreshCw className="h-4 w-4" /></Button>
          <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
            <DialogTrigger asChild><Button onClick={openCreate}><Plus className="h-4 w-4 mr-1" /> New Invoice</Button></DialogTrigger>
            <DialogContent className="max-h-[88vh] max-w-4xl overflow-y-auto scroll-thin">
              <DialogHeader><DialogTitle>New general invoice</DialogTitle></DialogHeader>

              <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
                <HelpField label="Station" rule={(v) => ({ ok: /^[A-Z]{3}$/.test(v.trim()), msg: '3-letter IATA station', example: 'LHE' })} mono upper maxLength={3} value={form.station} onChange={(v) => setForm({ ...form, station: v })} />
                <HelpField label="Currency" rule={(v) => ({ ok: /^[A-Z]{3}$/.test(v.trim()), msg: '3-letter ISO code', example: 'PKR' })} mono upper maxLength={3} value={form.currency} onChange={(v) => setForm({ ...form, currency: v })} />
                <div className="space-y-1.5">
                  <Label>Invoice Type</Label>
                  <Select value={form.invoiceType} onValueChange={(v) => setForm({ ...form, invoiceType: v })}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>{['GEN', 'WAREHOUSE', 'STORAGE', 'DOC'].map((t) => <SelectItem key={t} value={t}>{t}</SelectItem>)}</SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <Label>Invoice Date <span className="text-red-500">*</span></Label>
                  <Input type="datetime-local" value={form.invoiceDate} onChange={(e) => setForm({ ...form, invoiceDate: e.target.value })} />
                </div>
                <div className="space-y-1.5">
                  <Label>Due Date <span className="text-red-500">*</span></Label>
                  <Input type="date" value={form.dueDate} onChange={(e) => setForm({ ...form, dueDate: e.target.value })} />
                </div>
                <HelpField label="AWB" rule={(v) => v.trim() === '' || /^\d{3}[- ]?\d{8}$/.test(v.trim().replace(/\s/g, '')) ? { ok: true, msg: '', example: '' } : { ok: false, msg: 'AWB = 3+8 digits', example: '555-12345675' }} mono value={form.awbNumber} onChange={(v) => setForm({ ...form, awbNumber: v })} placeholder="555-12345675" />
                <HelpField label="Customer Ref." rule={(v) => ({ ok: true, msg: '', example: '' })} value={form.customerRef} onChange={(v) => setForm({ ...form, customerRef: v })} placeholder="DOM CRC 2026" />
                <HelpField label="Invoice To" rule={(v) => ({ ok: true, msg: '', example: '' })} value={form.invoiceTo} onChange={(v) => setForm({ ...form, invoiceTo: v })} placeholder="payee name (blank = participant)" />
                <HelpField label="Tax %" rule="percent" inputMode="decimal" value={form.taxPct} onChange={(v) => setForm({ ...form, taxPct: v })} hint="applies to lines without own tax" />
                <HelpField label="Office" rule={(v) => ({ ok: true, msg: '', example: '' })} value={form.office} onChange={(v) => setForm({ ...form, office: v })} placeholder="HO" />
                <div className="space-y-1.5">
                  <Label>Prefill from delivery</Label>
                  <Select value={form.sourceDo} onValueChange={prefillFromDelivery}>
                    <SelectTrigger className="text-xs"><SelectValue placeholder="optional" /></SelectTrigger>
                    <SelectContent>
                      {dos.length === 0 && <SelectItem value="__none" disabled>no delivery orders</SelectItem>}
                      {dos.map((d) => <SelectItem key={d.id} value={d.id}>{d.doNumber} · {d.awb.number} · WHC {fmtMoney(d.warehouseCharges)}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
                <label className="flex cursor-pointer items-end gap-2 pb-1 text-xs">
                  <Checkbox checked={form.excludeTax} onCheckedChange={(v) => setForm({ ...form, excludeTax: !!v })} /> Exclude from accounting runs
                </label>
              </div>

              {/* ---- product lines ---- */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Products</p>
                  <Button variant="outline" size="sm" onClick={() => setLines([...lines, { ...EMPTY_LINE, description: '' }])}><Plus className="h-3.5 w-3.5 mr-1" /> Add line</Button>
                </div>
                <div className="overflow-hidden rounded-md border">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead className="w-20">Product</TableHead>
                        <TableHead>Description</TableHead>
                        <TableHead className="w-16">SHC</TableHead>
                        <TableHead className="w-16 text-right">Qty</TableHead>
                        <TableHead className="w-24 text-right">Unit</TableHead>
                        <TableHead className="w-24 text-right">Amount</TableHead>
                        <TableHead className="w-14">Sign</TableHead>
                        <TableHead className="w-16 text-right">Tax %</TableHead>
                        <TableHead className="w-8" />
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {lines.map((l, i) => {
                        const amt = (Number(l.quantity) || 0) * (Number(l.unitPrice) || 0)
                        return (
                          <TableRow key={i}>
                            <TableCell><Input className="h-8 font-mono uppercase" maxLength={8} value={l.product} onChange={(e) => setLine(i, { product: e.target.value.toUpperCase() })} placeholder="WHC" /></TableCell>
                            <TableCell><Input className="h-8" value={l.description} onChange={(e) => setLine(i, { description: e.target.value })} placeholder="Warehouse handling" /></TableCell>
                            <TableCell><Input className="h-8 font-mono uppercase" maxLength={6} value={l.shc} onChange={(e) => setLine(i, { shc: e.target.value.toUpperCase() })} /></TableCell>
                            <TableCell><Input className="h-8 text-right" type="number" min="0" value={l.quantity} onChange={(e) => setLine(i, { quantity: e.target.value })} /></TableCell>
                            <TableCell><Input className="h-8 text-right" type="number" min="0" value={l.unitPrice} onChange={(e) => setLine(i, { unitPrice: e.target.value })} /></TableCell>
                            <TableCell className="text-right text-xs font-medium">{l.calcSign === '-' ? '-' : ''}{amt.toLocaleString('en-US', { maximumFractionDigits: 2 })}</TableCell>
                            <TableCell>
                              <Select value={l.calcSign} onValueChange={(v) => setLine(i, { calcSign: v as '+' | '-' })}>
                                <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
                                <SelectContent><SelectItem value="+">+</SelectItem><SelectItem value="-">-</SelectItem></SelectContent>
                              </Select>
                            </TableCell>
                            <TableCell><Input className="h-8 text-right" type="number" min="0" max="100" value={l.taxPct} onChange={(e) => setLine(i, { taxPct: e.target.value })} placeholder="0" /></TableCell>
                            <TableCell><Button variant="ghost" size="icon" className="h-8 w-8 text-destructive" disabled={lines.length === 1} onClick={() => setLines(lines.filter((_, j) => j !== i))}><Trash2 className="h-3.5 w-3.5" /></Button></TableCell>
                          </TableRow>
                        )
                      })}
                    </TableBody>
                  </Table>
                </div>
                {/* totals summary · mirrors the legacy summary block */}
                <div className="flex justify-end gap-4 rounded-md border bg-muted/40 px-4 py-2 text-xs">
                  <span>Before tax: <b>{totals.beforeTax.toLocaleString('en-US', { minimumFractionDigits: 2 })}</b></span>
                  <span>Tax: <b>{totals.tax.toLocaleString('en-US', { minimumFractionDigits: 2 })}</b></span>
                  <span className="text-sm">Total: <b>{totals.total.toLocaleString('en-US', { minimumFractionDigits: 2 })} {form.currency}</b></span>
                </div>
                <div className="space-y-1.5">
                  <Label>Invoice Remarks</Label>
                  <Input value={form.remarks} onChange={(e) => setForm({ ...form, remarks: e.target.value })} placeholder="internal note printed on the invoice" />
                </div>
              </div>

              <DialogFooter>
                <Button variant="outline" onClick={() => setDialogOpen(false)}>Cancel</Button>
                <Button onClick={submit} disabled={busy || !form.invoiceDate || !form.dueDate || lines.every((l) => !l.description.trim())}>Create invoice</Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </div>
      </div>

      <Card>
        <CardContent className="p-0">
          <div className="max-h-[60vh] overflow-auto scroll-thin">
            <Table>
              <TableHeader className="sticky top-0 bg-card z-10">
                <TableRow>
                  <TableHead>Invoice #</TableHead>
                  <TableHead>Date</TableHead>
                  <TableHead>Type</TableHead>
                  <TableHead>Invoice to</TableHead>
                  <TableHead>AWB</TableHead>
                  <TableHead className="text-right">Before tax</TableHead>
                  <TableHead className="text-right">Tax</TableHead>
                  <TableHead className="text-right">Total</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {invoices.length === 0 ? (
                  <TableRow><TableCell colSpan={10} className="py-10 text-center text-sm text-muted-foreground">No general invoices yet · create the first one above.</TableCell></TableRow>
                ) : (
                  invoices.map((inv) => (
                    <TableRow key={inv.id}>
                      <TableCell className="font-mono text-xs font-semibold">
                        {inv.invoiceNo}
                        {inv.excludeTax && <div className="text-[9px] text-amber-600">excl. accounting</div>}
                      </TableCell>
                      <TableCell className="text-xs">{new Date(inv.invoiceDate).toLocaleDateString()}</TableCell>
                      <TableCell><TagBadge label={inv.invoiceType} /></TableCell>
                      <TableCell className="max-w-40 truncate text-xs" title={inv.invoiceTo ?? inv.participant?.name ?? ''}>
                        {inv.invoiceTo ?? inv.participant?.name ?? <span className="text-muted-foreground">walk-in</span>}
                        {inv.office && <div className="text-[10px] text-muted-foreground">office {inv.office}</div>}
                      </TableCell>
                      <TableCell className="font-mono text-xs">{inv.awbNumber ?? '-'}</TableCell>
                      <TableCell className="text-right text-xs">{fmtMoney(inv.totals.beforeTax, inv.currency)}</TableCell>
                      <TableCell className="text-right text-xs">{fmtMoney(inv.totals.tax, inv.currency)}</TableCell>
                      <TableCell className="text-right text-xs font-semibold">{fmtMoney(inv.totals.total, inv.currency)}</TableCell>
                      <TableCell><TagBadge label={inv.status} /></TableCell>
                      <TableCell className="text-right">
                        {inv.status === 'OPEN' && canManage ? (
                          <div className="flex justify-end gap-1">
                            <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => setStatus(inv, 'PAID')}><Banknote className="h-3 w-3 mr-1" /> Payment</Button>
                            <Button size="sm" variant="outline" className="h-7 text-xs text-destructive" onClick={() => setCancelTarget(inv)}><Ban className="h-3 w-3 mr-1" /> Void</Button>
                          </div>
                        ) : (
                          <span className="text-[10px] text-muted-foreground">{inv.status === 'PAID' && inv.lines ? 'paid' : 'read-only'}</span>
                        )}
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>

      <p className="text-[11px] text-muted-foreground">
        View: every role with billing visibility · Payment/void: airline staff &amp; admin only (API-enforced). Invoices are never deleted — void status keeps the audit trail.
      </p>

      <AlertDialog open={cancelTarget !== null} onOpenChange={(o) => !o && setCancelTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Void invoice {cancelTarget?.invoiceNo}?</AlertDialogTitle>
            <AlertDialogDescription>
              The invoice stays in the ledger with status CANCELLED (never deleted). This cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep invoice</AlertDialogCancel>
            <AlertDialogAction className="bg-destructive text-destructive-foreground hover:bg-destructive/90" onClick={() => cancelTarget && setStatus(cancelTarget, 'CANCELLED')}>Void invoice</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
