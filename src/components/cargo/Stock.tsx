'use client'

// ============================================================
// AWB STOCK ALLOCATION · register blocks, allocate to agents or
// stations, watch utilization, act on low-stock alerts.
// ============================================================
import { useCallback, useEffect, useState } from 'react'
import { Card, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Progress } from '@/components/ui/progress'
import { useToast } from '@/hooks/use-toast'
import { AlertTriangle, Archive, PackageOpen, Plus, RefreshCw, UserCheck, Printer } from 'lucide-react'
import { printStockReport } from './PrintDocs'
import { TagBadge } from './shared'
import { api, fmtDate, type DemoUser } from './client-api'
import { HelpField, FIELD_RULES } from './field-help'

interface StockRow {
  id: string
  prefix: string
  rangeStart: string
  rangeEnd: string
  nextSerial: string
  assignedTo: string | null
  status: string
  createdAt: string
  serialsLeft: number
  rangeSizeDocs: number
  utilizationPct: number
  lowStock: boolean
  nextAwb: string | null
}

interface StockSummary {
  totalRanges: number
  totalRemaining: number
  lowRanges: number
  exhaustedRanges: number
  lostRanges: number
  threshold: number
}

const STATIONS = ['LHE', 'KHI', 'ISB', 'DXB', 'JED', 'FRA']

const STATUS_STYLE: Record<string, { label: string; cls: string }> = {
  IN_STOCK: { label: 'IN STOCK', cls: 'bg-emerald-100 text-emerald-800' },
  IN_USE: { label: 'IN USE', cls: 'bg-sky-100 text-sky-800' },
  EXHAUSTED: { label: 'EXHAUSTED', cls: 'bg-zinc-200 text-zinc-700' },
  LOST: { label: 'LOST', cls: 'bg-red-100 text-red-800' },
}

export function StockModule({ user, refreshToken }: { user: DemoUser; refreshToken: number }) {
  const { toast } = useToast()
  const [stocks, setStocks] = useState<StockRow[]>([])
  const [summary, setSummary] = useState<StockSummary | null>(null)
  const [participants, setParticipants] = useState<Array<{ code: string; name: string }>>([])
  const [newOpen, setNewOpen] = useState(false)
  const [allocRow, setAllocRow] = useState<StockRow | null>(null)
  const [allocTarget, setAllocTarget] = useState('')
  const [busy, setBusy] = useState(false)
  const [form, setForm] = useState({ prefix: '555', rangeStart: '', rangeEnd: '', assignee: 'NONE' })

  const canManage = user.role === 'ADMIN' || user.role === 'AIRLINE_STAFF'

  const load = useCallback(async () => {
    try {
      const [s, p] = await Promise.all([
        api<{ stocks: StockRow[]; summary: StockSummary }>('/api/awb-stock'),
        api<{ participants: Array<{ code: string; name: string }> }>('/api/participants'),
      ])
      setStocks(s.stocks)
      setSummary(s.summary)
      setParticipants(p.participants.filter((x) => x.code.startsWith('AG-') || x.code.startsWith('GHA-')))
    } catch (e) {
      toast({ title: 'Stock load failed', description: (e as Error).message, variant: 'destructive' })
    }
  }, [toast])

  useEffect(() => {
    load()
  }, [load, refreshToken])

  const createRange = async () => {
    setBusy(true)
    try {
      await api('/api/awb-stock', {
        method: 'POST',
        body: {
          prefix: form.prefix,
          rangeStart: form.rangeStart,
          rangeEnd: form.rangeEnd,
          assignee: form.assignee !== 'NONE' ? form.assignee : null,
        },
        user,
      })
      toast({ title: 'Stock block registered', description: `${form.prefix} ${form.rangeStart}–${form.rangeEnd}` })
      setNewOpen(false)
      setForm({ prefix: '555', rangeStart: '', rangeEnd: '', assignee: 'NONE' })
      load()
    } catch (e) {
      toast({ title: 'Register failed', description: (e as Error).message, variant: 'destructive' })
    } finally {
      setBusy(false)
    }
  }

  const patch = async (id: string, action: string, assignee?: string) => {
    setBusy(true)
    try {
      await api(`/api/awb-stock/${id}`, { method: 'PATCH', body: { action, assignee }, user })
      toast({ title: `Stock ${action.toLowerCase()}d` })
      setAllocRow(null)
      setAllocTarget('')
      load()
    } catch (e) {
      toast({ title: 'Action failed', description: (e as Error).message, variant: 'destructive' })
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-4">
      {/* summary cards */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Card className="p-4">
          <div className="flex items-center gap-2 text-xs text-muted-foreground"><Archive className="h-4 w-4" /> Documents remaining</div>
          <p className="mt-1 text-2xl font-bold tabular-nums">{summary?.totalRemaining?.toLocaleString() ?? '-'}</p>
        </Card>
        <Card className="p-4">
          <div className="flex items-center gap-2 text-xs text-muted-foreground"><PackageOpen className="h-4 w-4" /> Registered blocks</div>
          <p className="mt-1 text-2xl font-bold tabular-nums">{summary?.totalRanges ?? '-'}</p>
        </Card>
        <Card className={`p-4 ${summary && summary.lowRanges > 0 ? 'border-amber-300 bg-amber-50' : ''}`}>
          <div className="flex items-center gap-2 text-xs text-muted-foreground"><AlertTriangle className="h-4 w-4" /> Low-stock blocks (≤{summary?.threshold ?? 25})</div>
          <p className="mt-1 text-2xl font-bold tabular-nums">{summary?.lowRanges ?? '-'}</p>
        </Card>
        <Card className="p-4">
          <div className="flex items-center gap-2 text-xs text-muted-foreground"><PackageOpen className="h-4 w-4" /> Exhausted / lost</div>
          <p className="mt-1 text-2xl font-bold tabular-nums">{summary?.exhaustedRanges ?? 0} / {summary?.lostRanges ?? 0}</p>
        </Card>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-muted-foreground">
          Blocks are consumed FIFO by AWB issuance. The check digit (serial mod 7) is stamped automatically.
        </p>
        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="icon"
            title="Print stock control report"
            onClick={() => void printStockReport().catch((e) => toast({ title: 'Print failed', description: (e as Error).message, variant: 'destructive' }))}
          >
            <Printer className="h-4 w-4" />
          </Button>
          <Button variant="outline" size="icon" onClick={() => load()} title="Refresh"><RefreshCw className="h-4 w-4" /></Button>
          {canManage && (
            <Dialog open={newOpen} onOpenChange={setNewOpen}>
              <DialogTrigger asChild><Button><Plus className="h-4 w-4 mr-1" /> Register stock block</Button></DialogTrigger>
              <DialogContent className="max-w-md">
                <DialogHeader><DialogTitle>New AWB stock block</DialogTitle></DialogHeader>
                <div className="grid gap-3">
                  <div className="space-y-1.5">
                    <HelpField label="Airline prefix" rule="stockPrefix" required mono inputMode="numeric" maxLength={3} value={form.prefix} onChange={(v) => setForm({ ...form, prefix: v })} placeholder="555" hint="IATA cargo accounting prefix · e.g. 020, 555" />
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <HelpField label="Range start" rule="awbSerial7" required mono inputMode="numeric" maxLength={7} value={form.rangeStart} onChange={(v) => setForm({ ...form, rangeStart: v })} placeholder="3000000" />
                    <HelpField label="Range end" rule="awbSerial7" required mono inputMode="numeric" maxLength={7} value={form.rangeEnd} onChange={(v) => setForm({ ...form, rangeEnd: v })} placeholder="3000099" />
                  </div>
                  <div className="space-y-1.5">
                    <Label>Pre-allocate to (optional)</Label>
                    <Select value={form.assignee} onValueChange={(v) => setForm({ ...form, assignee: v })}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="NONE">Central pool (unallocated)</SelectItem>
                        {participants.map((p) => <SelectItem key={p.code} value={p.code}>{p.code} · {p.name}</SelectItem>)}
                        {STATIONS.map((s) => <SelectItem key={s} value={s}>Station {s}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  </div>
                </div>
                <DialogFooter>
                  <Button variant="outline" onClick={() => setNewOpen(false)}>Cancel</Button>
                  <Button onClick={createRange} disabled={busy || !FIELD_RULES.stockPrefix(form.prefix).ok || !FIELD_RULES.awbSerial7(form.rangeStart).ok || !FIELD_RULES.awbSerial7(form.rangeEnd).ok || Number(form.rangeEnd) < Number(form.rangeStart)}>
                    {busy ? 'Saving...' : 'Register block'}
                  </Button>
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
                  <TableHead>Block</TableHead>
                  <TableHead>Assigned to</TableHead>
                  <TableHead>Next document</TableHead>
                  <TableHead className="w-48">Utilization</TableHead>
                  <TableHead>Status</TableHead>
                  {canManage && <TableHead className="text-right">Actions</TableHead>}
                </TableRow>
              </TableHeader>
              <TableBody>
                {stocks.length === 0 && (
                  <TableRow><TableCell colSpan={canManage ? 7 : 6} className="py-8 text-center text-muted-foreground">No stock registered yet</TableCell></TableRow>
                )}
                {stocks.map((s) => (
                  <TableRow key={s.id} className={s.lowStock ? 'bg-amber-50/60' : ''}>
                    <TableCell className="font-mono text-xs font-semibold">
                      {s.prefix}-{s.rangeStart}…{s.rangeEnd}
                      {s.lowStock && <span className="ml-2 inline-flex items-center gap-1 text-[10px] font-sans text-amber-700"><AlertTriangle className="h-3 w-3" /> LOW ({s.serialsLeft} left)</span>}
                      <div className="font-sans text-[10px] font-normal text-muted-foreground">added {fmtDate(s.createdAt)}</div>
                    </TableCell>
                    <TableCell className="text-xs">{s.assignedTo ? <TagBadge label={s.assignedTo.startsWith('AG-') ? 'AGENT' : 'STATION'} text={s.assignedTo} /> : <span className="text-muted-foreground">Central pool</span>}</TableCell>
                    <TableCell className="font-mono text-xs">{s.nextAwb ?? <span className="text-muted-foreground">-</span>}</TableCell>
                    <TableCell>
                      <div className="flex items-center gap-2">
                        <Progress value={s.utilizationPct} className="h-2 flex-1" />
                        <span className="w-20 text-right text-[11px] tabular-nums text-muted-foreground">{s.utilizationPct}% · {s.serialsLeft} left</span>
                      </div>
                    </TableCell>
                    <TableCell>
                      <span className={`inline-flex rounded px-1.5 py-0.5 text-[10px] font-semibold ${STATUS_STYLE[s.status]?.cls ?? ''}`}>{STATUS_STYLE[s.status]?.label ?? s.status}</span>
                    </TableCell>
                    {canManage && (
                      <TableCell className="text-right">
                        <div className="flex justify-end gap-1">
                          <Button size="sm" variant="outline" className="h-7 text-[11px]" disabled={busy || s.status === 'LOST' || s.status === 'EXHAUSTED'} onClick={() => { setAllocRow(s); setAllocTarget(s.assignedTo ?? 'NONE') }}>
                            <UserCheck className="h-3 w-3 mr-1" /> Allocate
                          </Button>
                          {s.assignedTo && (
                            <Button size="sm" variant="outline" className="h-7 text-[11px]" disabled={busy} onClick={() => patch(s.id, 'RELEASE')}>Release</Button>
                          )}
                          {s.status !== 'LOST' && (
                            <Button size="sm" variant="outline" className="h-7 text-[11px] text-red-700" disabled={busy} onClick={() => patch(s.id, 'MARK_LOST')}>Lost</Button>
                          )}
                        </div>
                      </TableCell>
                    )}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>

      {/* allocate dialog */}
      <Dialog open={!!allocRow} onOpenChange={(o) => !o && setAllocRow(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Allocate stock block</DialogTitle>
          </DialogHeader>
          {allocRow && (
            <div className="grid gap-3">
              <p className="font-mono text-sm">{allocRow.prefix}-{allocRow.rangeStart}…{allocRow.rangeEnd} <span className="font-sans text-xs text-muted-foreground">({allocRow.serialsLeft} documents left)</span></p>
              <div className="space-y-1.5">
                <Label>Allocate to *</Label>
                <Select value={allocTarget} onValueChange={setAllocTarget}>
                  <SelectTrigger><SelectValue placeholder="Choose agent or station" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="NONE">Central pool (unallocated)</SelectItem>
                    {participants.map((p) => <SelectItem key={p.code} value={p.code}>{p.code} · {p.name}</SelectItem>)}
                    {STATIONS.map((s) => <SelectItem key={s} value={s}>Station {s}</SelectItem>)}
                  </SelectContent>
                </Select>
                <p className="text-[10px] text-muted-foreground">Agents get issuance priority on their allocated blocks; stations hold stationery at the counter.</p>
              </div>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setAllocRow(null)}>Cancel</Button>
            <Button
              disabled={busy || !allocTarget || allocTarget === 'NONE'}
              onClick={() => allocRow && patch(allocRow.id, 'ALLOCATE', allocTarget)}
            >
              {busy ? 'Working...' : 'Allocate'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
