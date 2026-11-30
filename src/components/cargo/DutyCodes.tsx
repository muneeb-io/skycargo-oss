'use client'

// ============================================================
// DutyCodes · Admin tab for the Cargospot-style duty-code system
//
// Three panes, mirroring Champ Cargospot's Options > Admin > Duty Codes
// + the Operator Code "Duty Code table":
//   1. CATALOG   · 844 imported codes (search + kind filter), create new
//   2. ASSIGN    · pick a user, grant {code, permit 0..9}, revoke
//   3. EFFECTIVE · the user's expanded duty set (group members included)
// Authority is server-enforced (DUTY_CODE_CTRL permit ladder, superOnly
// guard) — the UI disables write controls it expects the caller to lack.
// ============================================================
import { useCallback, useEffect, useMemo, useState } from 'react'
import { KeyRound, Plus, RefreshCw, Search, Trash2 } from 'lucide-react'
import { Card, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { useToast } from '@/hooks/use-toast'
import { api, type DemoUser } from './client-api'
import { TagBadge } from './shared'

interface DutyCodeRow { id: string; code: string; name: string; kind: string; clientTag: string | null; superOnly: boolean; remarks: string | null; active: boolean; source: string }
interface UserRow { id: string; username: string; name: string; role: string; active: boolean }
interface DutyGrantRow { code: string; permit: number }

const KIND_STYLES: Record<string, string> = {
  GROUP: 'bg-violet-100 text-violet-800',
  SCREEN: 'bg-sky-100 text-sky-800',
  CLIENT: 'bg-orange-100 text-orange-800',
  STANDALONE: 'bg-slate-100 text-slate-700',
}

export function DutyCodes({ user, refreshToken }: { user: DemoUser; refreshToken: number }) {
  const { toast } = useToast()
  const [codes, setCodes] = useState<DutyCodeRow[]>([])
  const [users, setUsers] = useState<UserRow[]>([])
  const [search, setSearch] = useState('')
  const [kindFilter, setKindFilter] = useState('ALL')
  const [selectedUser, setSelectedUser] = useState<string>('')
  const [grants, setGrants] = useState<DutyGrantRow[]>([])
  const [busy, setBusy] = useState(false)
  const [createOpen, setCreateOpen] = useState(false)
  const [form, setForm] = useState({ code: '', name: '', remarks: '' })

  const mayWrite = user.role === 'ADMIN' // server re-checks DUTY_CODE_CTRL permit ≥ 2

  const load = useCallback(async () => {
    try {
      const data = await api<{ codes: DutyCodeRow[]; members: unknown[] }>('/api/duty-codes', { user })
      setCodes(data.codes ?? [])
    } catch (e) {
      toast({ title: 'Duty catalog unavailable', description: (e as Error).message, variant: 'destructive' })
    }
  }, [toast, user])

  useEffect(() => {
    load()
  }, [load, refreshToken])

  useEffect(() => {
    api<{ users: UserRow[] }>('/api/users', { user })
      .then((d) => setUsers((d.users ?? []).filter((u) => u.active)))
      .catch(() => undefined)
  }, [user])

  const loadGrants = useCallback(async (userId: string) => {
    if (!userId) return setGrants([])
    try {
      const d = await api<{ duties: DutyGrantRow[] }>(`/api/duty-codes/assign?userId=${encodeURIComponent(userId)}`, { user })
      setGrants(d.duties ?? [])
    } catch {
      setGrants([])
    }
  }, [user])

  useEffect(() => {
    loadGrants(selectedUser)
  }, [selectedUser, loadGrants])

  const filtered = useMemo(() => {
    const q = search.trim().toUpperCase()
    return codes.filter(
      (c) => (kindFilter === 'ALL' || c.kind === kindFilter) && (!q || c.code.toUpperCase().includes(q) || (c.name ?? '').toUpperCase().includes(q)),
    )
  }, [codes, search, kindFilter])

  const createCode = async () => {
    setBusy(true)
    try {
      await api('/api/duty-codes', { method: 'POST', body: { code: form.code.trim(), name: form.name.trim(), remarks: form.remarks.trim() || null }, user })
      toast({ title: 'Duty code created', description: `${form.code} added to the catalog` })
      setCreateOpen(false)
      setForm({ code: '', name: '', remarks: '' })
      load()
    } catch (e) {
      toast({ title: 'Create failed', description: (e as Error).message, variant: 'destructive' })
    } finally {
      setBusy(false)
    }
  }

  const grant = async (code: string, permit: number) => {
    if (!selectedUser) return
    setBusy(true)
    try {
      await api('/api/duty-codes/assign', { method: 'POST', body: { userId: selectedUser, code, permit }, user })
      toast({ title: 'Duty granted', description: `${code} · permit ${permit}` })
      await loadGrants(selectedUser)
    } catch (e) {
      toast({ title: 'Grant refused', description: (e as Error).message, variant: 'destructive' })
    } finally {
      setBusy(false)
    }
  }

  const revoke = async (code: string) => {
    if (!selectedUser) return
    setBusy(true)
    try {
      // revoke the DIRECT assignment (not expanded group members)
      await api(`/api/duty-codes/assign?userId=${encodeURIComponent(selectedUser)}&code=${encodeURIComponent(code)}`, { method: 'DELETE', user })
      toast({ title: 'Duty revoked', description: code })
      await loadGrants(selectedUser)
    } catch (e) {
      toast({ title: 'Revoke failed', description: (e as Error).message, variant: 'destructive' })
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-3">
      <p className="text-xs text-muted-foreground">
        Screen duty codes refine the coarse role layer: <span className="font-mono">_CODE</span> screen duty ·{' '}
        <span className="font-mono">.GROUP</span> expands to member duties · <span className="font-mono">*CLIENT</span> deployment-specific · trailing{' '}
        <span className="font-mono">_</span> grants only with SUPER_ authority. Permit levels 0–9 mirror the imported Champ catalog (844 codes).
      </p>

      {/* CATALOG */}
      <Card>
        <CardContent className="p-3 space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <KeyRound className="h-4 w-4 text-muted-foreground" />
            <p className="text-xs font-semibold">Catalog · {codes.length} codes</p>
            <div className="relative ml-auto">
              <Search className="pointer-events-none absolute left-2 top-1.5 h-3.5 w-3.5 text-muted-foreground" />
              <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search code or name…" className="h-7 w-48 pl-7 text-[11px]" />
            </div>
            <Select value={kindFilter} onValueChange={setKindFilter}>
              <SelectTrigger className="h-7 w-32 text-[11px]"><SelectValue /></SelectTrigger>
              <SelectContent>
                {['ALL', 'SCREEN', 'GROUP', 'CLIENT', 'STANDALONE'].map((k) => <SelectItem key={k} value={k}>{k}</SelectItem>)}
              </SelectContent>
            </Select>
            {mayWrite && (
              <Dialog open={createOpen} onOpenChange={setCreateOpen}>
                <DialogTrigger asChild><Button size="sm" className="h-7 text-[11px]"><Plus className="h-3 w-3 mr-1" /> New duty</Button></DialogTrigger>
                <DialogContent>
                  <DialogHeader><DialogTitle>New duty code</DialogTitle></DialogHeader>
                  <div className="space-y-3">
                    <div className="space-y-1"><Label>Code *</Label><Input value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} placeholder=".MYGROUP / _SCREEN / HIST_AWB_" className="font-mono" maxLength={40} /></div>
                    <div className="space-y-1"><Label>Name *</Label><Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} maxLength={120} /></div>
                    <div className="space-y-1"><Label>Remarks (permit documentation)</Label><Input value={form.remarks} onChange={(e) => setForm({ ...form, remarks: e.target.value })} maxLength={200} /></div>
                    <p className="text-[10px] text-muted-foreground">Kind and superOnly derive from the prefix automatically and cannot be set manually.</p>
                  </div>
                  <DialogFooter>
                    <Button variant="outline" onClick={() => setCreateOpen(false)}>Cancel</Button>
                    <Button onClick={createCode} disabled={busy || !form.code.trim() || !form.name.trim()}>Create</Button>
                  </DialogFooter>
                </DialogContent>
              </Dialog>
            )}
            <Button variant="outline" size="icon" className="h-7 w-7" onClick={() => load()}><RefreshCw className="h-3 w-3" /></Button>
          </div>
          <div className="max-h-56 overflow-y-auto scroll-thin rounded border">
            <Table>
              <TableHeader><TableRow><TableHead>Code</TableHead><TableHead>Name</TableHead><TableHead>Kind</TableHead><TableHead className="text-center">Super-only</TableHead><TableHead>Source</TableHead></TableRow></TableHeader>
              <TableBody>
                {filtered.slice(0, 200).map((c) => (
                  <TableRow key={c.id}>
                    <TableCell className="font-mono text-[11px] font-semibold">{c.code}</TableCell>
                    <TableCell className="text-[11px]">{c.name}</TableCell>
                    <TableCell><span className={`rounded px-1.5 py-0.5 text-[9.5px] font-bold ${KIND_STYLES[c.kind] ?? ''}`}>{c.kind}</span></TableCell>
                    <TableCell className="text-center text-[11px]">{c.superOnly ? '🔒' : '—'}</TableCell>
                    <TableCell className="text-[10px] text-muted-foreground">{c.source}</TableCell>
                  </TableRow>
                ))}
                {filtered.length === 0 && <TableRow><TableCell colSpan={5} className="py-6 text-center text-xs text-muted-foreground">No codes match</TableCell></TableRow>}
              </TableBody>
            </Table>
          </div>
          {filtered.length > 200 && <p className="text-[10px] text-muted-foreground">Showing first 200 of {filtered.length} matches — refine the search.</p>}
        </CardContent>
      </Card>

      {/* ASSIGNMENT */}
      <Card>
        <CardContent className="p-3 space-y-3">
          <p className="text-xs font-semibold">Assign duties to an operator</p>
          <div className="grid gap-3 md:grid-cols-2">
            <div className="space-y-1.5">
              <Label className="text-[11px]">Operator</Label>
              <Select value={selectedUser} onValueChange={setSelectedUser}>
                <SelectTrigger className="h-8 text-xs"><SelectValue placeholder="Select user…" /></SelectTrigger>
                <SelectContent>
                  {users.map((u) => <SelectItem key={u.id} value={u.id}>{u.name} · {u.role} · @{u.username}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            {selectedUser && (
              <div className="space-y-1.5">
                <Label className="text-[11px]">Grant from catalog (top matches)</Label>
                <div className="flex gap-1">
                  <Input id="grant-code" placeholder="e.g. DUTY_CODE_CTRL" className="h-8 flex-1 font-mono text-[11px]" list="catalog-codes" maxLength={40} />
                  <Input id="grant-permit" placeholder="permit" type="number" min={0} max={9} defaultValue={1} className="h-8 w-20 text-[11px]" />
                  <Button size="sm" className="h-8 text-[11px]" disabled={busy}
                    onClick={() => {
                      const el = document.getElementById('grant-code') as HTMLInputElement | null
                      const p = document.getElementById('grant-permit') as HTMLInputElement | null
                      const code = el?.value.trim().toUpperCase()
                      const permit = Math.max(0, Math.min(9, Number(p?.value ?? 0)))
                      if (code) grant(code, permit).then(() => { if (el) el.value = '' })
                    }}>
                    Grant
                  </Button>
                </div>
                <datalist id="catalog-codes">{codes.slice(0, 300).map((c) => <option key={c.id} value={c.code}>{c.name}</option>)}</datalist>
              </div>
            )}
          </div>
          {selectedUser && (
            <div className="rounded border">
              <Table>
                <TableHeader><TableRow><TableHead>Effective duty</TableHead><TableHead className="text-right">Permit</TableHead><TableHead /></TableRow></TableHeader>
                <TableBody>
                  {grants.length === 0 && <TableRow><TableCell colSpan={3} className="py-5 text-center text-xs text-muted-foreground">No duties assigned to this operator</TableCell></TableRow>}
                  {grants.map((g) => (
                    <TableRow key={g.code}>
                      <TableCell><TagBadge label={g.code} text={g.code.startsWith('.') ? 'group · expands to members' : 'duty'} /></TableCell>
                      <TableCell className="text-right font-mono text-xs tabular-nums">{g.permit}</TableCell>
                      <TableCell className="text-right">
                        <Button size="sm" variant="outline" className="h-6 px-2 text-[10px] text-red-700" disabled={busy} onClick={() => revoke(g.code)}>
                          <Trash2 className="h-3 w-3 mr-1" /> Revoke
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
          <p className="text-[10px] text-muted-foreground">
            Permit ladder (Admin Guide): a holder of DUTY_CODE_CTRL permit N grants N and below · trailing-underscore codes need SUPER_ authority · ADMIN grants anything.
          </p>
        </CardContent>
      </Card>
    </div>
  )
}
