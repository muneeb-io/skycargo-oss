'use client'

/**
 * UPU POSTAL MAIL MODULE
 * ("1 key open to dia he nai tum ny UPU postal mail or un k rules")
 *
 * The Universal Postal Union module that was never opened before:
 * mail dispatches (CN 38 dossiers) between offices of exchange,
 * individual mail items with S10 identifiers + CN22/CN23 customs data,
 * and the UPU rules pack — class weight limits, dimension rules,
 * prohibited-articles highlights and the dispatch/item lifecycle.
 */

import { useCallback, useEffect, useState } from 'react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Checkbox } from '@/components/ui/checkbox'
import { Textarea } from '@/components/ui/textarea'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useToast } from '@/hooks/use-toast'
import { Mailbox, Package, RefreshCw, ScrollText, ShieldAlert, Plus, Scale } from 'lucide-react'
import { api, fmtDate, type DemoUser } from './client-api'

interface UpuItem {
  id: string
  itemId: string
  mailClass: string
  category: string
  weightG: number
  dimsCm: string | null
  addressee: string
  contentsDescription: string
  declaredValueSdr: number
  cn22Url: boolean
  cn23Form: boolean
  insured: boolean
  status: string
  remarks: string
}

interface UpuDispatch {
  id: string
  dispatchNo: string
  category: string
  mailClass: string
  originOe: string
  destOe: string
  flightNo: string | null
  dispatchDate: string
  sealNo: string | null
  bagCount: number
  totalItems: number
  totalWeightKg: number
  status: string
  remarks: string
  items: UpuItem[]
  _count?: { items: number }
}

interface UpuRules {
  classes: Array<{ code: string; label: string; maxWeightG: number; dimsNote: string; customsNote: string; handling: string }>
  dispatchFlow: Array<{ code: string; label: string; note: string }>
  itemFlow: string[]
  prohibited: string[]
}

const DISPATCH_BADGE: Record<string, string> = {
  PREPARED: 'border-slate-300 bg-slate-50 text-slate-700',
  TENDERED: 'border-sky-300 bg-sky-50 text-sky-800',
  LOADED: 'border-violet-300 bg-violet-50 text-violet-800',
  IN_TRANSIT: 'border-amber-300 bg-amber-50 text-amber-800',
  ARRIVED: 'border-teal-300 bg-teal-50 text-teal-800',
  DELIVERED: 'border-emerald-300 bg-emerald-50 text-emerald-800',
  RETURNED: 'border-red-300 bg-red-50 text-red-800',
}

export function UpuMail({ user, refreshToken }: { user: DemoUser; refreshToken: number }) {
  const { toast } = useToast()
  const [dispatches, setDispatches] = useState<UpuDispatch[]>([])
  const [summary, setSummary] = useState<Record<string, number>>({})
  const [rules, setRules] = useState<UpuRules | null>(null)
  const [q, setQ] = useState('')
  const [statusFilter, setStatusFilter] = useState('ALL')
  const [busy, setBusy] = useState<string | null>(null)
  const [detail, setDetail] = useState<UpuDispatch | null>(null)
  const [createOpen, setCreateOpen] = useState(false)
  const [itemOpen, setItemOpen] = useState<UpuDispatch | null>(null)

  const [createForm, setCreateForm] = useState({ mailClass: 'LETTER', category: 'A', originOe: 'PKLHE', destOe: 'AEDXB', dispatchDate: '', sealNo: '', bagCount: '1', remarks: '' })
  const [itemForm, setItemForm] = useState({ itemId: '', weightG: '', dimsCm: '', addressee: '', senderName: '', senderAddress: '', contentsDescription: '', declaredValueSdr: '0', cn22Url: false, cn23Form: false, insured: false, remarks: '' })

  const load = useCallback(async () => {
    try {
      const res = await api<{ dispatches: UpuDispatch[]; summary: Record<string, number>; rules: UpuRules }>(
        `/api/upu?status=${statusFilter}${q ? `&q=${encodeURIComponent(q)}` : ''}`,
        { user },
      )
      setDispatches(res.dispatches)
      setSummary(res.summary)
      setRules(res.rules)
      setDetail((cur) => (cur ? res.dispatches.find((d) => d.id === cur.id) ?? null : null))
    } catch (e) {
      toast({ title: 'UPU load failed', description: (e as Error).message, variant: 'destructive' })
    }
  }, [statusFilter, q, user, toast])

  useEffect(() => { void load() }, [load, refreshToken])

  const createDispatch = async () => {
    setBusy('create')
    try {
      const res = await api<{ dispatch: UpuDispatch }>('/api/upu', {
        method: 'POST',
        body: {
          action: 'create-dispatch',
          mailClass: createForm.mailClass,
          category: createForm.category,
          originOe: createForm.originOe.trim().toUpperCase(),
          destOe: createForm.destOe.trim().toUpperCase(),
          dispatchDate: createForm.dispatchDate || undefined,
          sealNo: createForm.sealNo || undefined,
          bagCount: Number(createForm.bagCount) || 1,
          remarks: createForm.remarks || undefined,
        },
        user,
      })
      toast({ title: 'Dispatch opened', description: res.dispatch.dispatchNo })
      setCreateOpen(false)
      await load()
    } catch (e) {
      toast({ title: 'Create failed', description: (e as Error).message, variant: 'destructive' })
    } finally { setBusy(null) }
  }

  const addItem = async () => {
    if (!itemOpen) return
    setBusy('item')
    try {
      const res = await api<{ item: UpuItem; warnings: string[] }>('/api/upu', {
        method: 'POST',
        body: {
          action: 'add-item',
          dispatchId: itemOpen.id,
          itemId: itemForm.itemId.trim().toUpperCase(),
          weightG: Number(itemForm.weightG) || 0,
          dimsCm: itemForm.dimsCm || undefined,
          addressee: itemForm.addressee,
          senderName: itemForm.senderName,
          senderAddress: itemForm.senderAddress,
          contentsDescription: itemForm.contentsDescription,
          declaredValueSdr: Number(itemForm.declaredValueSdr) || 0,
          cn22Url: itemForm.cn22Url,
          cn23Form: itemForm.cn23Form,
          insured: itemForm.insured,
          remarks: itemForm.remarks || undefined,
        },
        user,
      })
      toast({
        title: `Item ${res.item.itemId} added`,
        description: res.warnings.length > 0 ? `UPU rule warnings: ${res.warnings.join('; ')}` : 'All UPU checks passed',
      })
      setItemOpen(null)
      setItemForm({ itemId: '', weightG: '', dimsCm: '', addressee: '', senderName: '', senderAddress: '', contentsDescription: '', declaredValueSdr: '0', cn22Url: false, cn23Form: false, insured: false, remarks: '' })
      await load()
    } catch (e) {
      toast({ title: 'Item rejected by UPU rules', description: (e as Error).message, variant: 'destructive' })
    } finally { setBusy(null) }
  }

  const patchDispatch = async (dispatch: UpuDispatch, status: string) => {
    setBusy(dispatch.id)
    try {
      await api('/api/upu', { method: 'POST', body: { action: 'patch-dispatch', id: dispatch.id, status }, user })
      toast({ title: `${dispatch.dispatchNo} → ${status}` })
      await load()
    } catch (e) {
      toast({ title: 'Status change failed', description: (e as Error).message, variant: 'destructive' })
    } finally { setBusy(null) }
  }

  const classRule = (code: string) => rules?.classes.find((c) => c.code === code)
  const flowNext = (status: string) => {
    const order = rules?.dispatchFlow.map((f) => f.code) ?? []
    const idx = order.indexOf(status)
    return idx >= 0 && idx < order.length - 1 ? order[idx + 1] : null
  }

  return (
    <div className="space-y-4">
      {/* counters + actions */}
      <Card>
        <CardContent className="flex flex-wrap items-center gap-3 p-3">
          <Badge variant="outline" className="border-sky-300 bg-sky-50 text-sky-800"><Mailbox className="h-3 w-3" /> Dispatches <b>{summary.total ?? 0}</b></Badge>
          <Badge variant="outline" className="border-violet-300 bg-violet-50 text-violet-800"><Package className="h-3 w-3" /> Items <b>{summary.items ?? 0}</b></Badge>
          <Badge variant="outline" className="border-emerald-300 bg-emerald-50 text-emerald-800"><Scale className="h-3 w-3" /> Weight <b>{summary.weightKg ?? 0} kg</b></Badge>
          {['PREPARED', 'TENDERED', 'LOADED', 'IN_TRANSIT', 'ARRIVED', 'DELIVERED'].map((s) =>
            summary[s] ? <Badge key={s} variant="outline" className={DISPATCH_BADGE[s]}>{s.replace('_', ' ')} <b>{summary[s]}</b></Badge> : null,
          )}
          <span className="ml-auto flex items-center gap-2">
            <Select value={statusFilter} onValueChange={setStatusFilter}>
              <SelectTrigger className="h-8 w-40 text-xs"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="ALL">All statuses</SelectItem>
                {(rules?.dispatchFlow.map((f) => f.code) ?? []).map((s) => <SelectItem key={s} value={s}>{s.replace('_', ' ')}</SelectItem>)}
              </SelectContent>
            </Select>
            <Input value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') void load() }} placeholder="Dispatch no / OE / flight" className="h-8 w-44 text-xs" />
            <Button variant="outline" size="sm" className="h-8" onClick={() => void load()}><RefreshCw className={`h-3.5 w-3.5 ${busy === 'load' ? 'animate-spin' : ''}`} /> Refresh</Button>
            <Button size="sm" className="h-8 gap-1" onClick={() => setCreateOpen(true)}><Plus className="h-3.5 w-3.5" /> New dispatch</Button>
          </span>
        </CardContent>
      </Card>

      <div className="grid gap-4 xl:grid-cols-[1fr_360px]">
        {/* dispatches */}
        <Card>
          <CardHeader className="pb-2"><CardTitle className="flex items-center gap-2 text-sm"><Mailbox className="h-4 w-4 text-primary" /> Mail dispatches (CN 38 dossiers)</CardTitle></CardHeader>
          <CardContent className="space-y-3">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Dispatch</TableHead>
                  <TableHead>Class</TableHead>
                  <TableHead>Route (OE → OE)</TableHead>
                  <TableHead>Flight</TableHead>
                  <TableHead>Date</TableHead>
                  <TableHead className="text-right">Items</TableHead>
                  <TableHead className="text-right">Weight</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead />
                </TableRow>
              </TableHeader>
              <TableBody>
                {dispatches.map((d) => (
                  <TableRow key={d.id} className={`cursor-pointer ${detail?.id === d.id ? 'bg-muted/50' : ''}`} onClick={() => setDetail(d)}>
                    <TableCell className="font-mono text-xs font-semibold">{d.dispatchNo}</TableCell>
                    <TableCell><Badge variant="secondary" className="text-[10px]">{d.mailClass}</Badge> <Badge variant="outline" className="text-[10px]">cat {d.category}</Badge></TableCell>
                    <TableCell className="font-mono text-xs">{d.originOe} → {d.destOe}</TableCell>
                    <TableCell className="font-mono text-xs">{d.flightNo ?? '—'}</TableCell>
                    <TableCell className="text-xs">{fmtDate(d.dispatchDate)}</TableCell>
                    <TableCell className="text-right text-xs">{d._count?.items ?? d.items.length}</TableCell>
                    <TableCell className="text-right text-xs">{Math.round(d.totalWeightKg * 1000) / 1000} kg</TableCell>
                    <TableCell><Badge variant="outline" className={DISPATCH_BADGE[d.status] ?? ''}>{d.status.replace('_', ' ')}</Badge></TableCell>
                    <TableCell onClick={(e) => e.stopPropagation()}>
                      {flowNext(d.status) && (
                        <Button variant="outline" size="sm" className="h-7 text-xs" onClick={() => void patchDispatch(d, flowNext(d.status)!)} disabled={busy === d.id}>
                          → {flowNext(d.status)?.replace('_', ' ')}
                        </Button>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
                {dispatches.length === 0 && (
                  <TableRow><TableCell colSpan={9} className="py-8 text-center text-sm text-muted-foreground">
                    No postal dispatches yet — open one from the origin office of exchange (IMPC code, e.g. PKLHE).
                  </TableCell></TableRow>
                )}
              </TableBody>
            </Table>

            {/* selected dispatch items */}
            {detail && (
              <div className="rounded-lg border bg-muted/20 p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="text-xs font-semibold">Items on <span className="font-mono">{detail.dispatchNo}</span></p>
                  <Badge variant="outline" className={DISPATCH_BADGE[detail.status] ?? ''}>{detail.status}</Badge>
                  {detail.sealNo && <Badge variant="secondary" className="text-[10px]">seal {detail.sealNo}</Badge>}
                  <Button size="sm" className="ml-auto h-7 text-xs" onClick={() => setItemOpen(detail)} disabled={['ARRIVED', 'DELIVERED', 'RETURNED'].includes(detail.status)}>
                    <Plus className="h-3 w-3 mr-1" /> Add item
                  </Button>
                </div>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Item ID (S10)</TableHead>
                      <TableHead>Weight</TableHead>
                      <TableHead>Dims</TableHead>
                      <TableHead>Contents</TableHead>
                      <TableHead>Customs</TableHead>
                      <TableHead>Status</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {detail.items.map((it) => (
                      <TableRow key={it.id}>
                        <TableCell className="font-mono text-xs">{it.itemId}{it.insured ? ' ·INS' : ''}</TableCell>
                        <TableCell className="text-xs">{it.weightG} g</TableCell>
                        <TableCell className="text-xs">{it.dimsCm ?? '—'}</TableCell>
                        <TableCell className="max-w-[220px] truncate text-xs" title={it.contentsDescription}>{it.contentsDescription || '—'}</TableCell>
                        <TableCell className="text-[10px]">
                          {it.cn23Form ? 'CN 23' : it.cn22Url ? 'CN 22' : '—'}
                          {it.declaredValueSdr > 0 && <span className="text-muted-foreground"> · {it.declaredValueSdr} SDR</span>}
                        </TableCell>
                        <TableCell className="text-xs">{it.status}</TableCell>
                      </TableRow>
                    ))}
                    {detail.items.length === 0 && <TableRow><TableCell colSpan={6} className="py-4 text-center text-xs text-muted-foreground">No items yet · add the first mail item (13-char S10 barcode).</TableCell></TableRow>}
                  </TableBody>
                </Table>
              </div>
            )}
          </CardContent>
        </Card>

        {/* UPU rules pack */}
        <Card>
          <CardHeader className="pb-2"><CardTitle className="flex items-center gap-2 text-sm"><ScrollText className="h-4 w-4 text-primary" /> UPU rules · postal carriage</CardTitle></CardHeader>
          <CardContent className="space-y-3 text-xs">
            <Tabs defaultValue="classes">
              <TabsList className="h-8"><TabsTrigger value="classes" className="text-xs">Class limits</TabsTrigger><TabsTrigger value="customs" className="text-xs">Customs</TabsTrigger><TabsTrigger value="prohibited" className="text-xs">Prohibited</TabsTrigger></TabsList>
              <TabsContent value="classes" className="space-y-2 pt-2">
                {(rules?.classes ?? []).map((c) => (
                  <div key={c.code} className="rounded-md border p-2">
                    <p className="font-semibold">{c.label}</p>
                    <p className="text-muted-foreground">Max weight: <b>{c.maxWeightG >= 1000 ? `${c.maxWeightG / 1000} kg` : `${c.maxWeightG} g`}</b></p>
                    <p className="text-muted-foreground">{c.dimsNote}</p>
                  </div>
                ))}
                <p className="text-[10px] text-muted-foreground">Standard UPU Convention limits · individual administrations may file country variations.</p>
              </TabsContent>
              <TabsContent value="customs" className="space-y-2 pt-2">
                <div className="rounded-md border p-2"><p className="font-semibold">CN 22</p><p className="text-muted-foreground">Green label — letter-post items up to 300 SDR in value. Recorded per item on this screen.</p></div>
                <div className="rounded-md border p-2"><p className="font-semibold">CN 23</p><p className="text-muted-foreground">Detailed declaration — mandatory above 300 SDR and for all parcel-post items. The item gate enforces this rule.</p></div>
                <div className="rounded-md border p-2"><p className="font-semibold">CN 38 / CN 46</p><p className="text-muted-foreground">Air mail bill raised per dispatch by the origin OE; CN 46 exchange receipt closes the loop at destination.</p></div>
              </TabsContent>
              <TabsContent value="prohibited" className="space-y-2 pt-2">
                <p className="flex items-center gap-1.5 font-semibold text-amber-700"><ShieldAlert className="h-3.5 w-3.5" /> Highlights — full list per UPU convention</p>
                {(rules?.prohibited ?? []).map((p, i) => <p key={i} className="rounded-md border bg-amber-50/50 p-2 text-muted-foreground">{p}</p>)}
              </TabsContent>
            </Tabs>
            <div className="rounded-md border p-2">
              <p className="font-semibold">Dispatch lifecycle</p>
              <p className="text-muted-foreground">{(rules?.dispatchFlow ?? []).map((f) => f.code).join(' → ')}</p>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* create dispatch dialog */}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader><DialogTitle>New mail dispatch (CN 38)</DialogTitle></DialogHeader>
          <div className="grid gap-3">
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5"><Label>Mail class</Label>
                <Select value={createForm.mailClass} onValueChange={(v) => setCreateForm((f) => ({ ...f, mailClass: v }))}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>{(rules?.classes ?? []).map((c) => <SelectItem key={c.code} value={c.code}>{c.code} · max {c.maxWeightG >= 1000 ? `${c.maxWeightG / 1000}kg` : `${c.maxWeightG}g`}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5"><Label>UPU category</Label>
                <Select value={createForm.category} onValueChange={(v) => setCreateForm((f) => ({ ...f, category: v }))}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent><SelectItem value="A">A · priority (air)</SelectItem><SelectItem value="B">B · surface/economy</SelectItem></SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5"><Label>Origin OE (IMPC)</Label><Input className="font-mono" value={createForm.originOe} onChange={(e) => setCreateForm((f) => ({ ...f, originOe: e.target.value }))} placeholder="PKLHE" /></div>
              <div className="space-y-1.5"><Label>Dest OE (IMPC)</Label><Input className="font-mono" value={createForm.destOe} onChange={(e) => setCreateForm((f) => ({ ...f, destOe: e.target.value }))} placeholder="AEDXB" /></div>
              <div className="space-y-1.5"><Label>Dispatch date</Label><Input type="date" value={createForm.dispatchDate} onChange={(e) => setCreateForm((f) => ({ ...f, dispatchDate: e.target.value }))} /></div>
              <div className="space-y-1.5"><Label>Bag seal no.</Label><Input value={createForm.sealNo} onChange={(e) => setCreateForm((f) => ({ ...f, sealNo: e.target.value }))} /></div>
              <div className="space-y-1.5"><Label>Bags</Label><Input type="number" min={1} value={createForm.bagCount} onChange={(e) => setCreateForm((f) => ({ ...f, bagCount: e.target.value }))} /></div>
              <div className="space-y-1.5 sm:col-span-2"><Label>Remarks</Label><Input value={createForm.remarks} onChange={(e) => setCreateForm((f) => ({ ...f, remarks: e.target.value }))} /></div>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCreateOpen(false)}>Cancel</Button>
            <Button onClick={createDispatch} disabled={busy === 'create' || createForm.originOe.length < 4 || createForm.destOe.length < 4}>Open dispatch</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* add item dialog */}
      <Dialog open={itemOpen !== null} onOpenChange={(o) => { if (!o) setItemOpen(null) }}>
        <DialogContent className="max-w-lg">
          <DialogHeader><DialogTitle>Add mail item · {itemOpen?.dispatchNo ?? ''} ({itemOpen?.mailClass ?? ''})</DialogTitle></DialogHeader>
          <div className="grid gap-3">
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5"><Label>Item ID (S10 barcode)</Label><Input className="font-mono" value={itemForm.itemId} onChange={(e) => setItemForm((f) => ({ ...f, itemId: e.target.value }))} placeholder="RR123456789PK" /></div>
              <div className="space-y-1.5"><Label>INSITU weight (g)</Label><Input type="number" min={0} value={itemForm.weightG} onChange={(e) => setItemForm((f) => ({ ...f, weightG: e.target.value }))} placeholder="1500" /></div>
              <div className="space-y-1.5"><Label>Dims L×W×H (cm)</Label><Input value={itemForm.dimsCm} onChange={(e) => setItemForm((f) => ({ ...f, dimsCm: e.target.value }))} placeholder="30x20x10" /></div>
              <div className="space-y-1.5"><Label>Declared value (SDR)</Label><Input type="number" min={0} value={itemForm.declaredValueSdr} onChange={(e) => setItemForm((f) => ({ ...f, declaredValueSdr: e.target.value }))} /></div>
              <div className="space-y-1.5"><Label>Sender</Label><Input value={itemForm.senderName} onChange={(e) => setItemForm((f) => ({ ...f, senderName: e.target.value }))} /></div>
              <div className="space-y-1.5"><Label>Addressee</Label><Input value={itemForm.addressee} onChange={(e) => setItemForm((f) => ({ ...f, addressee: e.target.value }))} /></div>
            </div>
            <div className="space-y-1.5"><Label>Contents description (CN 22/23 line)</Label><Textarea rows={2} value={itemForm.contentsDescription} onChange={(e) => setItemForm((f) => ({ ...f, contentsDescription: e.target.value }))} placeholder="e.g. Documents · contract papers" /></div>
            <div className="flex flex-wrap gap-4 text-sm">
              <label className="flex items-center gap-2"><Checkbox checked={itemForm.cn22Url} onCheckedChange={(v) => setItemForm((f) => ({ ...f, cn22Url: v === true }))} /> CN 22 applied</label>
              <label className="flex items-center gap-2"><Checkbox checked={itemForm.cn23Form} onCheckedChange={(v) => setItemForm((f) => ({ ...f, cn23Form: v === true }))} /> CN 23 filed</label>
              <label className="flex items-center gap-2"><Checkbox checked={itemForm.insured} onCheckedChange={(v) => setItemForm((f) => ({ ...f, insured: v === true }))} /> Insured mail</label>
            </div>
            {classRule(itemOpen?.mailClass ?? '') && (
              <p className="rounded-md border bg-muted/40 p-2 text-[11px] text-muted-foreground">
                Rule check on save: max {classRule(itemOpen!.mailClass)!.maxWeightG >= 1000 ? `${classRule(itemOpen!.mailClass)!.maxWeightG / 1000} kg` : `${classRule(itemOpen!.mailClass)!.maxWeightG} g`} per item · {classRule(itemOpen!.mailClass)!.customsNote}
              </p>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setItemOpen(null)}>Cancel</Button>
            <Button onClick={addItem} disabled={busy === 'item' || itemForm.itemId.length < 6 || itemForm.weightG === ''}>Validate &amp; add</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
