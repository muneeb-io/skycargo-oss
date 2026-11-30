'use client'

/**
 * CASH RECEIVING (Finance) · the station counter collection desk.
 * Records money received — against a participant account, a specific AWB,
 * or a walk-in payer — with method + reference for the day-end
 * reconciliation (CR receipt numbers from the atomic counter).
 * POST is gated billing.manage server-side; GHA/agents see read-only.
 */

import { useCallback, useEffect, useMemo, useState } from 'react'
import { Card, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { useToast } from '@/hooks/use-toast'
import { Banknote, Plus, RefreshCw, ReceiptText } from 'lucide-react'
import { TagBadge } from './shared'
import { api, fmtMoney, type DemoUser } from './client-api'
import { can } from '@/lib/cargo/constants'
import { HelpField } from './field-help'

/** date + HH:mm (local) — the counter desk timestamps collections */
function fmtDateTime(d: string | Date | null | undefined): string {
  if (!d) return '-'
  const dt = new Date(d)
  return `${dt.toLocaleDateString('en-GB', { day: '2-digit', month: 'short' })} ${dt.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`
}

interface ReceiptRow {
  id: string
  receiptNo: string
  participantId: string | null
  participant: { code: string; name: string } | null
  payerName: string | null
  awbNumber: string | null
  amount: number
  currency: string
  method: string
  reference: string | null
  remarks: string | null
  station: string
  receivedBy: string
  receivedAt: string
}

interface Totals {
  today: number
  period: number
  byMethod: Array<{ method: string; today: number; count: number }>
  count: number
}

const METHODS = ['CASH', 'CHEQUE', 'BANK', 'CARD', 'ONLINE'] as const

export function CashReceiving({ user, refreshToken }: { user: DemoUser; refreshToken?: number }) {
  const { toast } = useToast()
  const [rows, setRows] = useState<ReceiptRow[]>([])
  const [totals, setTotals] = useState<Totals | null>(null)
  const [participants, setParticipants] = useState<Array<{ id: string; code: string; name: string }>>([])
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)

  const canReceive = can(user.role, 'billing.manage')

  const [form, setForm] = useState({
    participantId: '', payerName: '', awbNumber: '', amount: '', currency: 'PKR',
    method: 'CASH', reference: '', remarks: '',
  })

  const load = useCallback(async () => {
    try {
      const r = await api<{ receipts: ReceiptRow[]; totals: Totals }>('/api/finance/cash-receipts')
      setRows(r.receipts)
      setTotals(r.totals)
    } catch (e) {
      toast({ title: 'Load failed', description: (e as Error).message, variant: 'destructive' })
    }
  }, [toast])

  useEffect(() => { load() }, [load, refreshToken])

  useEffect(() => {
    api<{ participants: Array<{ id: string; code: string; name: string }> }>('/api/participants')
      .then((r) => setParticipants(r.participants))
      .catch(() => {})
  }, [])

  const submit = async () => {
    if (!form.participantId && form.payerName.trim().length < 2) {
      toast({ title: 'Missing payer', description: 'Select an account or enter a walk-in payer name', variant: 'destructive' })
      return
    }
    setBusy(true)
    try {
      const r = await api<{ receipt: ReceiptRow }>('/api/finance/cash-receipts', {
        method: 'POST',
        body: {
          participantId: form.participantId || null,
          payerName: form.participantId ? null : form.payerName.trim(),
          awbNumber: form.awbNumber.trim() || null,
          amount: Number(form.amount),
          currency: form.currency,
          method: form.method,
          reference: form.reference.trim() || null,
          remarks: form.remarks.trim() || null,
        },
        user,
      })
      toast({ title: `Receipt ${r.receipt.receiptNo} recorded`, description: `${form.method} ${fmtMoney(r.receipt.amount, r.receipt.currency)}${r.receipt.participant ? ` · ${r.receipt.participant.name}` : ''}` })
      setOpen(false)
      setForm({ participantId: '', payerName: '', awbNumber: '', amount: '', currency: 'PKR', method: 'CASH', reference: '', remarks: '' })
      load()
    } catch (e) {
      toast({ title: 'Receipt failed', description: (e as Error).message, variant: 'destructive' })
    } finally {
      setBusy(false)
    }
  }

  const todayByMethod = useMemo(() => totals?.byMethod ?? [], [totals])

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex flex-wrap gap-2 text-xs">
          <Card className="px-3 py-2"><Banknote className="mr-1 inline h-3.5 w-3.5 text-emerald-600" /> Today collected <span className="font-semibold">{fmtMoney(totals?.today ?? 0)}</span></Card>
          <Card className="px-3 py-2">This month <span className="font-semibold">{fmtMoney(totals?.period ?? 0)}</span></Card>
          {todayByMethod.filter((m) => m.today > 0).map((m) => (
            <Card key={m.method} className="px-3 py-2">{m.method} <span className="font-semibold">{fmtMoney(m.today)}</span></Card>
          ))}
        </div>
        <div className="ml-auto flex items-center gap-2">
          <Button variant="outline" size="icon" className="h-9 w-9" onClick={load} title="Refresh"><RefreshCw className="h-4 w-4" /></Button>
          {canReceive && (
            <Dialog open={open} onOpenChange={setOpen}>
              <DialogTrigger asChild><Button className="h-9 gap-1.5"><Plus className="h-4 w-4" /> Record receipt</Button></DialogTrigger>
              <DialogContent className="max-w-lg">
                <DialogHeader><DialogTitle>Record cash receipt</DialogTitle></DialogHeader>
                <div className="grid gap-3">
                  <div className="space-y-1.5">
                    <Label>Account (or walk-in below)</Label>
                    <Select value={form.participantId} onValueChange={(v) => setForm({ ...form, participantId: v === '__walkin' ? '' : v })}>
                      <SelectTrigger><SelectValue placeholder="Select participant account" /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="__walkin">Walk-in customer (no account)</SelectItem>
                        {participants.map((p) => <SelectItem key={p.id} value={p.id}>{p.code} · {p.name}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  </div>
                  {!form.participantId && (
                    <div className="space-y-1.5">
                      <Label>Walk-in payer name *</Label>
                      <Input value={form.payerName} onChange={(e) => setForm({ ...form, payerName: e.target.value })} placeholder="Full name printed on the receipt" maxLength={120} />
                    </div>
                  )}
                  <div className="grid grid-cols-2 gap-3">
                    <HelpField label="Amount *" rule="money" inputMode="decimal" required value={form.amount} onChange={(v) => setForm({ ...form, amount: v })} placeholder="12500" />
                    <div className="space-y-1.5">
                      <Label>Currency</Label>
                      <Select value={form.currency} onValueChange={(v) => setForm({ ...form, currency: v })}>
                        <SelectTrigger><SelectValue /></SelectTrigger>
                        <SelectContent>{['PKR', 'USD', 'AED', 'GBP', 'EUR'].map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}</SelectContent>
                      </Select>
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1.5">
                      <Label>Method</Label>
                      <Select value={form.method} onValueChange={(v) => setForm({ ...form, method: v })}>
                        <SelectTrigger><SelectValue /></SelectTrigger>
                        <SelectContent>{METHODS.map((m) => <SelectItem key={m} value={m}>{m}</SelectItem>)}</SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-1.5">
                      <Label>{form.method === 'CHEQUE' ? 'Cheque number' : 'Reference (bank txn / auth code)'}</Label>
                      <Input value={form.reference} onChange={(e) => setForm({ ...form, reference: e.target.value })} placeholder={form.method === 'CASH' ? 'optional' : 'e.g. HSBC-8812345'} maxLength={60} className="font-mono text-xs" />
                    </div>
                  </div>
                  <HelpField label="AWB settled (optional)" rule="awbFull" value={form.awbNumber} onChange={(v) => setForm({ ...form, awbNumber: v.toUpperCase() })} placeholder="555-12345675" mono upper />
                  <div className="space-y-1.5">
                    <Label>Remarks</Label>
                    <Input value={form.remarks} onChange={(e) => setForm({ ...form, remarks: e.target.value })} placeholder="warehouse charges, storage dues…" maxLength={300} />
                  </div>
                </div>
                <DialogFooter>
                  <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
                  <Button onClick={submit} disabled={busy || form.amount === ''}><ReceiptText className="h-4 w-4 mr-1" /> Record receipt</Button>
                </DialogFooter>
              </DialogContent>
            </Dialog>
          )}
        </div>
      </div>

      <Card>
        <CardContent className="p-0">
          <div className="max-h-[62vh] overflow-auto scroll-thin">
            <Table>
              <TableHeader className="sticky top-0 bg-card z-10">
                <TableRow>
                  <TableHead>Receipt</TableHead>
                  <TableHead>Received at</TableHead>
                  <TableHead>Account / payer</TableHead>
                  <TableHead>AWB</TableHead>
                  <TableHead>Method</TableHead>
                  <TableHead>Reference</TableHead>
                  <TableHead className="text-right">Amount</TableHead>
                  <TableHead>By</TableHead>
                  <TableHead className="text-right">Doc</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.length === 0 && <TableRow><TableCell colSpan={9} className="py-8 text-center text-xs text-muted-foreground">No receipts recorded yet — collections appear here in real time</TableCell></TableRow>}
                {rows.map((r) => (
                  <TableRow key={r.id}>
                    <TableCell className="font-mono text-xs font-semibold">{r.receiptNo}</TableCell>
                    <TableCell className="text-xs">{fmtDateTime(r.receivedAt)}<div className="font-mono text-[10px] text-muted-foreground">{r.station}</div></TableCell>
                    <TableCell className="text-xs">{r.participant?.name ?? r.payerName}{r.participant && <div className="font-mono text-[10px] text-muted-foreground">{r.participant.code}</div>}</TableCell>
                    <TableCell className="font-mono text-xs">{r.awbNumber ?? '-'}</TableCell>
                    <TableCell><TagBadge label={r.method} /></TableCell>
                    <TableCell className="max-w-32 truncate font-mono text-[11px] text-muted-foreground" title={r.reference ?? ''}>{r.reference ?? '-'}</TableCell>
                    <TableCell className="text-right text-xs font-semibold">{fmtMoney(r.amount, r.currency)}</TableCell>
                    <TableCell className="text-xs">{r.receivedBy}</TableCell>
                    <TableCell className="text-right font-mono text-[10px] text-muted-foreground">{r.receiptNo}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>

      {!canReceive && (
        <p className="text-[11px] text-muted-foreground">
          Your role holds read-only access to collections. Recording receipts requires the billing.manage permission (airline finance desk / admin).
        </p>
      )}
    </div>
  )
}
