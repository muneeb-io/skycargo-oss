'use client'

/**
 * AUDIT & HISTORY — two SEPARATE views (user requirement: screen history
 * per user AND a separate audit trail):
 *
 * · Screen History — "jo user jis screen per kam kry us ki history":
 *   every PageVisit row (who opened which module, when, how long),
 *   per-user and per-page aggregates.
 * · Audit Trail — the compliance-grade AuditLog: every data mutation
 *   (ACCEPTANCE_RCS, AWB_FWB_RESEND, USER_CREATE, …) filterable by
 *   user / entity / action / free text, with manual audit notes.
 */

import { useCallback, useEffect, useState } from 'react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Textarea } from '@/components/ui/textarea'
import { useToast } from '@/hooks/use-toast'
import { Activity, Footprints, History, ScrollText, Pin } from 'lucide-react'
import { api, fmtDate, type DemoUser } from './client-api'

interface Visit {
  id: string
  username: string
  name: string
  role: string
  station: string
  pageKey: string
  pageTitle: string
  recordRef: string | null
  enteredAt: string
  leftAt: string | null
  durationMs: number
}

interface AuditRow {
  id: string
  userId: string
  action: string
  entity: string
  entityId: string | null
  detail: string | null
  createdAt: string
}

const mins = (ms: number) => (ms < 60000 ? `${Math.round(ms / 1000)}s` : `${Math.round(ms / 60000)}m`)

export function AuditHistory({ user, refreshToken }: { user: DemoUser; refreshToken: number }) {
  const { toast } = useToast()
  const [tab, setTab] = useState('history')

  // ----- screen history state -----
  const [visits, setVisits] = useState<Visit[]>([])
  const [byUser, setByUser] = useState<Array<{ username: string; name: string; role: string; visits: number; minutes: number }>>([])
  const [byPage, setByPage] = useState<Array<{ pageKey: string; title: string; visits: number; minutes: number }>>([])
  const [histSummary, setHistSummary] = useState<{ visits: number; users: number; pages: number } | null>(null)
  const [histUser, setHistUser] = useState('ALL')
  const [histDays, setHistDays] = useState('7')
  const [histQ, setHistQ] = useState('')

  // ----- audit trail state -----
  const [rows, setRows] = useState<AuditRow[]>([])
  const [auditTotal, setAuditTotal] = useState(0)
  const [auditPages, setAuditPages] = useState(1)
  const [page, setPage] = useState(1)
  const [facets, setFacets] = useState<{ entities: string[]; actions: string[]; users: string[] }>({ entities: [], actions: [], users: [] })
  const [byUserAudit, setByUserAudit] = useState<Array<{ userId: string; events: number }>>([])
  const [fUser, setFUser] = useState('ALL')
  const [fEntity, setFEntity] = useState('ALL')
  const [fAction, setFAction] = useState('ALL')
  const [auditDays, setAuditDays] = useState('7')
  const [auditQ, setAuditQ] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)

  const loadHistory = useCallback(async () => {
    try {
      const res = await api<{
        visits: Visit[]
        byUser: Array<{ username: string; name: string; role: string; visits: number; minutes: number }>
        byPage: Array<{ pageKey: string; title: string; visits: number; minutes: number }>
        summary: { visits: number; users: number; pages: number }
      }>(`/api/history?days=${histDays}${histUser !== 'ALL' ? `&username=${encodeURIComponent(histUser)}` : ''}${histQ ? `&q=${encodeURIComponent(histQ)}` : ''}`, { user })
      setVisits(res.visits)
      setByUser(res.byUser)
      setByPage(res.byPage)
      setHistSummary(res.summary)
    } catch (e) {
      toast({ title: 'History load failed', description: (e as Error).message, variant: 'destructive' })
    }
  }, [histDays, histUser, histQ, user, toast])

  const loadAudit = useCallback(async () => {
    try {
      const res = await api<{
        rows: AuditRow[]
        total: number
        pages: number
        facets: { entities: string[]; actions: string[]; users: string[] }
        byUser: Array<{ userId: string; events: number }>
      }>(`/api/audit?days=${auditDays}&page=${page}${fUser !== 'ALL' ? `&userId=${encodeURIComponent(fUser)}` : ''}${fEntity !== 'ALL' ? `&entity=${encodeURIComponent(fEntity)}` : ''}${fAction !== 'ALL' ? `&action=${encodeURIComponent(fAction)}` : ''}${auditQ ? `&q=${encodeURIComponent(auditQ)}` : ''}`, { user })
      setRows(res.rows)
      setAuditTotal(res.total)
      setAuditPages(res.pages)
      setFacets(res.facets)
      setByUserAudit(res.byUser)
    } catch (e) {
      toast({ title: 'Audit load failed', description: (e as Error).message, variant: 'destructive' })
    }
  }, [auditDays, page, fUser, fEntity, fAction, auditQ, user, toast])

  useEffect(() => { if (tab === 'history') void loadHistory() }, [tab, loadHistory, refreshToken])
  useEffect(() => { if (tab === 'audit') void loadAudit() }, [tab, loadAudit, refreshToken])

  const addNote = async () => {
    setBusy(true)
    try {
      await api('/api/audit', { method: 'POST', body: { note }, user })
      toast({ title: 'Audit note recorded' })
      setNote('')
      await loadAudit()
    } catch (e) {
      toast({ title: 'Note failed', description: (e as Error).message, variant: 'destructive' })
    } finally { setBusy(false) }
  }

  return (
    <div className="space-y-4">
      <Tabs value={tab} onValueChange={setTab}>
        <TabsList className="h-9">
          <TabsTrigger value="history" className="gap-1.5 text-xs"><Footprints className="h-3.5 w-3.5" /> Screen History</TabsTrigger>
          <TabsTrigger value="audit" className="gap-1.5 text-xs"><ScrollText className="h-3.5 w-3.5" /> Audit Trail</TabsTrigger>
        </TabsList>

        {/* ================= SCREEN HISTORY ================= */}
        <TabsContent value="history" className="space-y-4">
          <Card>
            <CardContent className="flex flex-wrap items-center gap-3 p-3">
              <Badge variant="outline" className="border-sky-300 bg-sky-50 text-sky-800"><Activity className="h-3 w-3" /> Visits <b>{histSummary?.visits ?? 0}</b></Badge>
              <Badge variant="outline" className="border-violet-300 bg-violet-50 text-violet-800">Users <b>{histSummary?.users ?? 0}</b></Badge>
              <Badge variant="outline" className="border-emerald-300 bg-emerald-50 text-emerald-800">Screens <b>{histSummary?.pages ?? 0}</b></Badge>
              <span className="ml-auto flex items-center gap-2">
                <Select value={histUser} onValueChange={setHistUser}>
                  <SelectTrigger className="h-8 w-40 text-xs"><SelectValue /></SelectTrigger>
                  <SelectContent><SelectItem value="ALL">All users</SelectItem>{byUser.map((u) => <SelectItem key={u.username} value={u.username}>{u.username}</SelectItem>)}</SelectContent>
                </Select>
                <Select value={histDays} onValueChange={setHistDays}>
                  <SelectTrigger className="h-8 w-28 text-xs"><SelectValue /></SelectTrigger>
                  <SelectContent>{['1', '7', '14', '30', '90'].map((d) => <SelectItem key={d} value={d}>{d === '1' ? 'today' : `last ${d}d`}</SelectItem>)}</SelectContent>
                </Select>
                <Input value={histQ} onChange={(e) => setHistQ(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') void loadHistory() }} placeholder="user / screen / record" className="h-8 w-44 text-xs" />
                <Button variant="outline" size="sm" className="h-8" onClick={() => void loadHistory()}>Refresh</Button>
              </span>
            </CardContent>
          </Card>

          <div className="grid gap-4 lg:grid-cols-2">
            <Card>
              <CardHeader className="pb-2"><CardTitle className="flex items-center gap-2 text-sm"><Footprints className="h-4 w-4 text-primary" /> Time per user</CardTitle></CardHeader>
              <CardContent>
                <Table>
                  <TableHeader><TableRow><TableHead>User</TableHead><TableHead>Role</TableHead><TableHead className="text-right">Visits</TableHead><TableHead className="text-right">Minutes</TableHead></TableRow></TableHeader>
                  <TableBody>
                    {byUser.map((u) => (
                      <TableRow key={u.username}>
                        <TableCell className="text-xs font-medium">{u.name} <span className="font-mono text-muted-foreground">({u.username})</span></TableCell>
                        <TableCell><Badge variant="secondary" className="text-[10px]">{u.role}</Badge></TableCell>
                        <TableCell className="text-right text-xs">{u.visits}</TableCell>
                        <TableCell className="text-right text-xs font-semibold">{u.minutes}</TableCell>
                      </TableRow>
                    ))}
                    {byUser.length === 0 && <TableRow><TableCell colSpan={4} className="py-6 text-center text-xs text-muted-foreground">No visits in this window — open some modules to build the trail.</TableCell></TableRow>}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2"><CardTitle className="flex items-center gap-2 text-sm"><History className="h-4 w-4 text-primary" /> Time per screen</CardTitle></CardHeader>
              <CardContent>
                <Table>
                  <TableHeader><TableRow><TableHead>Screen</TableHead><TableHead className="text-right">Visits</TableHead><TableHead className="text-right">Minutes</TableHead></TableRow></TableHeader>
                  <TableBody>
                    {byPage.map((p) => (
                      <TableRow key={p.pageKey}>
                        <TableCell className="text-xs">{p.title || p.pageKey} <span className="font-mono text-[10px] text-muted-foreground">{p.pageKey}</span></TableCell>
                        <TableCell className="text-right text-xs">{p.visits}</TableCell>
                        <TableCell className="text-right text-xs font-semibold">{p.minutes}</TableCell>
                      </TableRow>
                    ))}
                    {byPage.length === 0 && <TableRow><TableCell colSpan={3} className="py-6 text-center text-xs text-muted-foreground">No screen activity in this window.</TableCell></TableRow>}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader className="pb-2"><CardTitle className="text-sm">Visit trail · newest first</CardTitle></CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>User</TableHead><TableHead>Station</TableHead><TableHead>Screen</TableHead><TableHead>Record</TableHead><TableHead>Entered</TableHead><TableHead>Left</TableHead><TableHead className="text-right">Duration</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {visits.map((v) => (
                    <TableRow key={v.id}>
                      <TableCell className="text-xs">{v.name} <span className="font-mono text-[10px] text-muted-foreground">{v.username}</span></TableCell>
                      <TableCell className="font-mono text-xs">{v.station}</TableCell>
                      <TableCell className="text-xs">{v.pageTitle || v.pageKey}</TableCell>
                      <TableCell className="font-mono text-xs">{v.recordRef ?? '—'}</TableCell>
                      <TableCell className="text-xs text-muted-foreground">{fmtDate(v.enteredAt)}</TableCell>
                      <TableCell className="text-xs text-muted-foreground">{v.leftAt ? fmtDate(v.leftAt) : 'open'}</TableCell>
                      <TableCell className="text-right text-xs font-semibold">{mins(v.durationMs)}</TableCell>
                    </TableRow>
                  ))}
                  {visits.length === 0 && <TableRow><TableCell colSpan={7} className="py-6 text-center text-xs text-muted-foreground">Nothing recorded yet.</TableCell></TableRow>}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </TabsContent>

        {/* ================= AUDIT TRAIL ================= */}
        <TabsContent value="audit" className="space-y-4">
          <Card>
            <CardContent className="flex flex-wrap items-center gap-2 p-3">
              <Badge variant="outline" className="border-sky-300 bg-sky-50 text-sky-800"><ScrollText className="h-3 w-3" /> Events <b>{auditTotal}</b></Badge>
              <span className="flex items-center gap-2">
                <Select value={fUser} onValueChange={(v) => { setFUser(v); setPage(1) }}>
                  <SelectTrigger className="h-8 w-36 text-xs"><SelectValue /></SelectTrigger>
                  <SelectContent><SelectItem value="ALL">All users</SelectItem>{facets.users.map((u) => <SelectItem key={u} value={u}>{u}</SelectItem>)}</SelectContent>
                </Select>
                <Select value={fEntity} onValueChange={(v) => { setFEntity(v); setPage(1) }}>
                  <SelectTrigger className="h-8 w-36 text-xs"><SelectValue /></SelectTrigger>
                  <SelectContent><SelectItem value="ALL">All entities</SelectItem>{facets.entities.map((e) => <SelectItem key={e} value={e}>{e}</SelectItem>)}</SelectContent>
                </Select>
                <Select value={fAction} onValueChange={(v) => { setFAction(v); setPage(1) }}>
                  <SelectTrigger className="h-8 w-44 text-xs"><SelectValue /></SelectTrigger>
                  <SelectContent><SelectItem value="ALL">All actions</SelectItem>{facets.actions.map((a) => <SelectItem key={a} value={a}>{a}</SelectItem>)}</SelectContent>
                </Select>
                <Select value={auditDays} onValueChange={(v) => { setAuditDays(v); setPage(1) }}>
                  <SelectTrigger className="h-8 w-28 text-xs"><SelectValue /></SelectTrigger>
                  <SelectContent>{['1', '7', '30', '90', '180'].map((d) => <SelectItem key={d} value={d}>{d === '1' ? 'today' : `last ${d}d`}</SelectItem>)}</SelectContent>
                </Select>
                <Input value={auditQ} onChange={(e) => setAuditQ(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { setPage(1); void loadAudit() } }} placeholder="search detail / entity" className="h-8 w-44 text-xs" />
                <Button variant="outline" size="sm" className="h-8" onClick={() => void loadAudit()}>Refresh</Button>
              </span>
            </CardContent>
          </Card>

          <div className="grid gap-4 lg:grid-cols-[1fr_300px]">
            <Card>
              <CardHeader className="pb-2"><CardTitle className="text-sm">Audit trail · page {page}/{auditPages}</CardTitle></CardHeader>
              <CardContent>
                <Table>
                  <TableHeader>
                    <TableRow><TableHead>When</TableHead><TableHead>User</TableHead><TableHead>Action</TableHead><TableHead>Entity</TableHead><TableHead className="min-w-[240px]">Detail</TableHead></TableRow>
                  </TableHeader>
                  <TableBody>
                    {rows.map((r) => (
                      <TableRow key={r.id}>
                        <TableCell className="whitespace-nowrap text-xs text-muted-foreground">{fmtDate(r.createdAt)}</TableCell>
                        <TableCell className="font-mono text-xs">{r.userId}</TableCell>
                        <TableCell><Badge variant="secondary" className="text-[10px]">{r.action}</Badge></TableCell>
                        <TableCell className="text-xs">{r.entity}{r.entityId ? <span className="font-mono text-[10px] text-muted-foreground"> · {r.entityId}</span> : null}</TableCell>
                        <TableCell className="max-w-[320px] truncate text-xs" title={r.detail ?? ''}>{r.detail ?? '—'}</TableCell>
                      </TableRow>
                    ))}
                    {rows.length === 0 && <TableRow><TableCell colSpan={5} className="py-6 text-center text-xs text-muted-foreground">No audit events for this filter.</TableCell></TableRow>}
                  </TableBody>
                </Table>
                <div className="mt-3 flex items-center justify-between">
                  <Button variant="outline" size="sm" onClick={() => setPage((p) => Math.max(1, p - 1))} disabled={page <= 1}>Prev</Button>
                  <Button variant="outline" size="sm" onClick={() => setPage((p) => Math.min(auditPages, p + 1))} disabled={page >= auditPages}>Next</Button>
                </div>
              </CardContent>
            </Card>

            <div className="space-y-4">
              <Card>
                <CardHeader className="pb-2"><CardTitle className="text-sm">Event volume per user</CardTitle></CardHeader>
                <CardContent className="space-y-1.5">
                  {byUserAudit.map((u) => {
                    const max = Math.max(...byUserAudit.map((x) => x.events), 1)
                    return (
                      <div key={u.userId} className="text-xs">
                        <div className="flex justify-between"><span className="font-mono">{u.userId}</span><span>{u.events}</span></div>
                        <div className="h-1.5 rounded bg-muted"><div className="h-1.5 rounded bg-primary" style={{ width: `${(u.events / max) * 100}%` }} /></div>
                      </div>
                    )
                  })}
                  {byUserAudit.length === 0 && <p className="text-xs text-muted-foreground">No events in window.</p>}
                </CardContent>
              </Card>
              <Card>
                <CardHeader className="pb-2"><CardTitle className="flex items-center gap-2 text-sm"><Pin className="h-4 w-4 text-primary" /> Manual audit note</CardTitle></CardHeader>
                <CardContent className="space-y-2">
                  <Label className="text-[11px] text-muted-foreground">Security-officer annotation (stored in the trail)</Label>
                  <Textarea rows={3} value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Investigated RCS surge at LHE — confirmed legitimate backlog clearance." />
                  <Button size="sm" className="w-full" onClick={addNote} disabled={busy || note.trim().length < 3}>Record note</Button>
                </CardContent>
              </Card>
            </div>
          </div>
        </TabsContent>
      </Tabs>
    </div>
  )
}
