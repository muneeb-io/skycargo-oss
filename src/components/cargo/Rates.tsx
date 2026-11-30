'use client'

import { useCallback, useEffect, useState } from 'react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useToast } from '@/hooks/use-toast'
import { Plus, RefreshCw, Calculator } from 'lucide-react'
import { fmtDate, api, type DemoUser } from './client-api'

interface Rate {
  id: string
  origin: string
  destination: string
  commodityCode: string
  rateType: string
  weightBreakKg: number | null
  rate: number
  currency: string
  validFrom: string
  validTo: string
  active: boolean
}
interface ContractRate extends Rate {
  participant: { code: string; name: string }
}
interface Quote {
  chargeableWeightKg: number
  volumetricWeightKg: number
  weightBasis: string
  appliedRateType: string
  appliedWeightBreak: number | null
  ratePerKg: number | null
  weightCharge: number
  valuationCharge: number
  otherChargesDueAgent: number
  otherChargesDueCarrier: number
  totalCharge: number
  currency: string
  ratingUpApplied: boolean
  contractApplied: boolean
  trace: string[]
}

export function Rates({ user, refreshToken }: { user: DemoUser; refreshToken: number }) {
  const { toast } = useToast()
  const [rates, setRates] = useState<Rate[]>([])
  const [contracts, setContracts] = useState<ContractRate[]>([])
  const [open, setOpen] = useState(false)
  const [form, setForm] = useState({ origin: '', destination: '', commodityCode: 'GEN', rateType: 'Q', weightBreakKg: '45', rate: '', currency: 'USD' })
  const [busy, setBusy] = useState(false)

  // quote tester
  const [q, setQ] = useState({ origin: 'LHE', destination: 'DXB', commodityCode: 'GEN', pieces: '1', grossWeightKg: '40', volumeM3: '0.2', declaredValue: '0' })
  const [quote, setQuote] = useState<Quote | null>(null)

  const load = useCallback(async () => {
    try {
      const r = await api<{ rates: Rate[]; contractRates: ContractRate[] }>('/api/rates')
      setRates(r.rates)
      setContracts(r.contractRates)
    } catch (e) {
      toast({ title: 'Load failed', description: (e as Error).message, variant: 'destructive' })
    }
  }, [toast])

  useEffect(() => {
    load()
  }, [load, refreshToken])

  const testQuote = async () => {
    try {
      const r = await api<{ quote: Quote }>('/api/rates/quote', {
        method: 'POST',
        body: {
          origin: q.origin, destination: q.destination, commodityCode: q.commodityCode,
          pieces: Number(q.pieces), grossWeightKg: Number(q.grossWeightKg),
          volumeM3: Number(q.volumeM3), declaredValue: Number(q.declaredValue) || 0,
        },
        user,
      })
      setQuote(r.quote)
    } catch (e) {
      toast({ title: 'Quote failed', description: (e as Error).message, variant: 'destructive' })
    }
  }

  const createRate = async () => {
    setBusy(true)
    try {
      await api('/api/rates', {
        method: 'POST',
        body: {
          origin: form.origin.toUpperCase() || '*',
          destination: form.destination.toUpperCase() || '*',
          commodityCode: form.commodityCode,
          rateType: form.rateType,
          weightBreakKg: form.rateType === 'Q' ? Number(form.weightBreakKg) : null,
          rate: Number(form.rate),
          currency: form.currency,
        },
        user,
      })
      toast({ title: 'Rate added' })
      setOpen(false)
      load()
    } catch (e) {
      toast({ title: 'Failed', description: (e as Error).message, variant: 'destructive' })
    } finally {
      setBusy(false)
    }
  }

  return (
    <Tabs defaultValue="tariff" className="space-y-4">
      <div className="flex items-center justify-between">
        <TabsList>
          <TabsTrigger value="tariff">General Tariff (M/N/Q)</TabsTrigger>
          <TabsTrigger value="contracts">Contract Rates ({contracts.length})</TabsTrigger>
          <TabsTrigger value="tester"><Calculator className="h-3.5 w-3.5 mr-1" /> Quote Tester</TabsTrigger>
        </TabsList>
        <div className="flex gap-2">
          <Button variant="outline" size="icon" onClick={() => load()}><RefreshCw className="h-4 w-4" /></Button>
          <Dialog open={open} onOpenChange={setOpen}>
            <DialogTrigger asChild><Button><Plus className="h-4 w-4 mr-1" /> Add Rate</Button></DialogTrigger>
            <DialogContent className="max-w-md">
              <DialogHeader><DialogTitle>Add tariff row</DialogTitle></DialogHeader>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5"><Label>Origin (* any)</Label><Input value={form.origin} onChange={(e) => setForm({ ...form, origin: e.target.value.toUpperCase() })} placeholder="LHE" className="font-mono uppercase" /></div>
                <div className="space-y-1.5"><Label>Destination (* any)</Label><Input value={form.destination} onChange={(e) => setForm({ ...form, destination: e.target.value.toUpperCase() })} placeholder="DXB" className="font-mono uppercase" /></div>
                <div className="space-y-1.5">
                  <Label>Rate type</Label>
                  <Select value={form.rateType} onValueChange={(v) => setForm({ ...form, rateType: v })}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="M">M · Minimum</SelectItem>
                      <SelectItem value="N">N · Normal (&lt;45kg)</SelectItem>
                      <SelectItem value="Q">Q · Quantity break</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                {form.rateType === 'Q' && (
                  <div className="space-y-1.5">
                    <Label>Weight break (kg)</Label>
                    <Select value={form.weightBreakKg} onValueChange={(v) => setForm({ ...form, weightBreakKg: v })}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>{[45, 100, 250, 500, 1000].map((w) => <SelectItem key={w} value={String(w)}>+{w}</SelectItem>)}</SelectContent>
                    </Select>
                  </div>
                )}
                <div className="space-y-1.5"><Label>Rate ({form.rateType === 'M' ? 'flat' : 'per kg'})</Label><Input type="number" step="0.01" value={form.rate} onChange={(e) => setForm({ ...form, rate: e.target.value })} /></div>
                <div className="space-y-1.5">
                  <Label>Commodity</Label>
                  <Select value={form.commodityCode} onValueChange={(v) => setForm({ ...form, commodityCode: v })}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>{['GEN', 'PER', 'VAL', 'HEA', 'DGR', 'PHI'].map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}</SelectContent>
                  </Select>
                </div>
              </div>
              <DialogFooter>
                <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
                <Button onClick={createRate} disabled={busy || !form.rate}>Add</Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </div>
      </div>

      <TabsContent value="tariff">
        <Card>
          <CardContent className="p-0">
            <div className="max-h-[65vh] overflow-auto scroll-thin">
              <Table>
                <TableHeader className="sticky top-0 bg-card z-10">
                  <TableRow><TableHead>Route</TableHead><TableHead>Cmdt</TableHead><TableHead>Type</TableHead><TableHead className="text-right">Break</TableHead><TableHead className="text-right">Rate</TableHead><TableHead>Valid</TableHead></TableRow>
                </TableHeader>
                <TableBody>
                  {rates.map((r) => (
                    <TableRow key={r.id}>
                      <TableCell className="font-mono text-xs">{r.origin}-{r.destination}</TableCell>
                      <TableCell className="font-mono text-xs">{r.commodityCode}</TableCell>
                      <TableCell className="font-mono text-xs font-semibold">{r.rateType}</TableCell>
                      <TableCell className="text-right font-mono text-xs">{r.weightBreakKg ? `+${r.weightBreakKg}` : '-'}</TableCell>
                      <TableCell className="text-right font-mono text-xs">{r.rate.toFixed(2)} <span className="text-muted-foreground">{r.currency}/kg</span>{r.rateType === 'M' && <span className="text-muted-foreground"> flat</span>}</TableCell>
                      <TableCell className="text-[11px] text-muted-foreground">{fmtDate(r.validFrom)} → {fmtDate(r.validTo)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </CardContent>
        </Card>
      </TabsContent>

      <TabsContent value="contracts">
        <Card>
          <CardContent className="p-0">
            {contracts.length === 0 ? <p className="p-6 text-sm text-muted-foreground text-center">No contract rates · agent-specific pricing appears here</p> : (
              <Table>
                <TableHeader><TableRow><TableHead>Agent</TableHead><TableHead>Route</TableHead><TableHead>Type</TableHead><TableHead className="text-right">Break</TableHead><TableHead className="text-right">Rate</TableHead><TableHead>Valid</TableHead></TableRow></TableHeader>
                <TableBody>
                  {contracts.map((c) => (
                    <TableRow key={c.id}>
                      <TableCell className="text-xs">{c.participant.name}<div className="font-mono text-[10px] text-muted-foreground">{c.participant.code}</div></TableCell>
                      <TableCell className="font-mono text-xs">{c.origin}-{c.destination}</TableCell>
                      <TableCell className="font-mono text-xs font-semibold">{c.rateType}</TableCell>
                      <TableCell className="text-right font-mono text-xs">{c.weightBreakKg ? `+${c.weightBreakKg}` : '-'}</TableCell>
                      <TableCell className="text-right font-mono text-xs">{c.rate.toFixed(2)} {c.currency}/kg</TableCell>
                      <TableCell className="text-[11px] text-muted-foreground">{fmtDate(c.validFrom)} → {fmtDate(c.validTo)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>
      </TabsContent>

      <TabsContent value="tester" className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-sm">Rating engine test</CardTitle></CardHeader>
          <CardContent className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5"><Label>Origin</Label><Input value={q.origin} onChange={(e) => setQ({ ...q, origin: e.target.value.toUpperCase() })} className="font-mono uppercase" /></div>
            <div className="space-y-1.5"><Label>Destination</Label><Input value={q.destination} onChange={(e) => setQ({ ...q, destination: e.target.value.toUpperCase() })} className="font-mono uppercase" /></div>
            <div className="space-y-1.5">
              <Label>Commodity</Label>
              <Select value={q.commodityCode} onValueChange={(v) => setQ({ ...q, commodityCode: v })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>{['GEN', 'PER', 'VAL', 'HEA', 'DGR'].map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5"><Label>Pieces</Label><Input type="number" min={1} value={q.pieces} onChange={(e) => setQ({ ...q, pieces: e.target.value })} /></div>
            <div className="space-y-1.5"><Label>Gross weight (kg)</Label><Input type="number" value={q.grossWeightKg} onChange={(e) => setQ({ ...q, grossWeightKg: e.target.value })} /></div>
            <div className="space-y-1.5"><Label>Volume (m³)</Label><Input type="number" step="0.01" value={q.volumeM3} onChange={(e) => setQ({ ...q, volumeM3: e.target.value })} /></div>
            <div className="space-y-1.5 sm:col-span-2"><Button onClick={testQuote} className="w-full"><Calculator className="h-4 w-4 mr-1" /> Calculate</Button></div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-sm">Result</CardTitle></CardHeader>
          <CardContent>
            {!quote && <p className="text-sm text-muted-foreground">Enter shipment details and calculate · the engine evaluates M, N, all Q breaks (including rating-up) and picks the lowest charge.</p>}
            {quote && (
              <div className="space-y-2 text-xs">
                <div className="grid grid-cols-2 gap-2">
                  <div className="rounded-md border p-2"><p className="text-muted-foreground">Chargeable</p><p className="font-semibold">{quote.chargeableWeightKg} kg ({quote.weightBasis.toLowerCase()})</p></div>
                  <div className="rounded-md border p-2"><p className="text-muted-foreground">Volumetric</p><p className="font-semibold">{quote.volumetricWeightKg} kg</p></div>
                  <div className="rounded-md border p-2"><p className="text-muted-foreground">Applied rate</p><p className="font-mono font-semibold">{quote.appliedRateType}{quote.appliedWeightBreak ?? ''}{quote.ratingUpApplied ? ' ⬆ rating-up' : ''}</p></div>
                  <div className="rounded-md border p-2"><p className="text-muted-foreground">Weight charge</p><p className="font-semibold">{quote.currency} {quote.weightCharge.toFixed(2)}</p></div>
                  <div className="rounded-md border p-2"><p className="text-muted-foreground">Valuation</p><p className="font-semibold">{quote.currency} {quote.valuationCharge.toFixed(2)}</p></div>
                  <div className="rounded-md border p-2"><p className="text-muted-foreground">Total</p><p className="font-semibold text-primary">{quote.currency} {quote.totalCharge.toFixed(2)}</p></div>
                </div>
                <div className="rounded-md bg-secondary/50 p-2 font-mono text-[10px] space-y-0.5">
                  {quote.trace.map((t, i) => <p key={i}>{t}</p>)}
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      </TabsContent>
    </Tabs>
  )
}
