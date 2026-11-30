'use client'

/**
 * Admin → EDI Routing · the partner address book and the origin/destination
 * delivery rules.
 *
 * Where are EDI addresses saved? In the EdiAddress table (station-wise =
 * airport IATA, zone-wise = Zone.code, or global), and RoutingRule maps
 * "message type + leg + scope" to them. The Route Preview panel proves the
 * chain live: pick FWB/FSU/... + origin + destination and see exactly which
 * recipients dispatch would deliver to, in order.
 *
 * UI rules honoured here: one surface per section (tables get 1px internal
 * dividers, no cards inside cards), Lucide line icons only, no looping
 * animations (skeletons are static), writes are ADMIN-only ('edi.manage')
 * with the same gate enforced server-side on every mutation endpoint.
 */

import { useCallback, useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Switch } from '@/components/ui/switch'
import { Skeleton } from '@/components/ui/skeleton'
import { useToast } from '@/hooks/use-toast'
import { Plus, RefreshCw, Route, Trash2, Eye, Network } from 'lucide-react'
import { api, type DemoUser } from './client-api'
import { can } from '@/lib/cargo/constants'
import { HelpField, FIELD_RULES } from './field-help'
import { TagBadge } from './shared'

interface Zone { id: string; code: string; name: string; notes: string | null; createdAt: string; airports: Array<{ iata: string; name: string; city: string; country: string }> }
interface EdiAddress { id: string; code: string; channel: string; endpoint: string; partyName: string; airlineCode: string; station: string | null; zoneCode: string | null; priority: number; active: boolean; notes: string | null; createdAt: string }
interface RoutingRule { id: string; messageType: string; leg: string; scope: string; scopeValue: string; priority: number; active: boolean; notes: string | null; address: { code: string; channel: string } }
interface AirportRef { iata: string; name: string; city: string; country: string; zoneCode: string | null }
interface EdiConfig { zones: Zone[]; addresses: EdiAddress[]; rules: RoutingRule[]; airports: AirportRef[]; zoneByAirport: Record<string, string>; meta: { channels: string[]; legs: string[]; scopes: string[]; messageTypes: string[] } }
interface RouteHit { code: string; channel: string; endpoint: string; partyName: string; via: { leg: string; scope: string; scopeValue: string }; priority: number }

export function EdiRouting({ user, refreshToken }: { user: DemoUser; refreshToken: number }) {
  const { toast } = useToast()
  // SERVER-MIRROR: POST/PATCH/DELETE /api/edi/* enforce 'edi.manage' (ADMIN)
  // again · hiding the buttons here is UX, not security.
  const mayManage = can(user.role, 'edi.manage')

  const [cfg, setCfg] = useState<EdiConfig | null>(null)
  const [busy, setBusy] = useState(false)

  // route preview
  const [msgType, setMsgType] = useState('FWB')
  const [origin, setOrigin] = useState('LHE')
  const [destination, setDestination] = useState('DXB')
  const [hits, setHits] = useState<RouteHit[] | null>(null)
  const [hitNote, setHitNote] = useState<string | null>(null)

  // dialogs
  const [aOpen, setAOpen] = useState(false)
  const [aForm, setAForm] = useState({ code: '', channel: 'SITA', endpoint: '', partyName: '', station: '', zoneCode: '', priority: '100' })
  const [zOpen, setZOpen] = useState(false)
  const [zForm, setZForm] = useState({ code: '', name: '', notes: '' })
  const [rOpen, setROpen] = useState(false)
  const [rForm, setRForm] = useState({ messageType: 'FWB', leg: 'DESTINATION', scope: 'STATION', scopeValue: '', addressCode: '', priority: '100' })

  const load = useCallback(async () => {
    try {
      const data = await api<EdiConfig>('/api/edi')
      setCfg(data)
    } catch (e) {
      toast({ title: 'Load failed', description: (e as Error).message, variant: 'destructive' })
    }
  }, [toast])

  useEffect(() => {
    load()
  }, [load, refreshToken])

  const runResolve = async () => {
    setBusy(true)
    try {
      const res = await api<{ recipients: RouteHit[]; note?: string }>('/api/edi/resolve', {
        method: 'POST',
        body: { messageType: msgType, origin: origin.toUpperCase(), destination: destination.toUpperCase() },
      })
      setHits(res.recipients)
      setHitNote(res.note ?? null)
    } catch (e) {
      toast({ title: 'Resolve failed', description: (e as Error).message, variant: 'destructive' })
    } finally {
      setBusy(false)
    }
  }

  const createAddress = async () => {
    setBusy(true)
    try {
      await api('/api/edi/addresses', {
        method: 'POST',
        body: {
          code: aForm.code.trim().toUpperCase(),
          channel: aForm.channel,
          endpoint: aForm.endpoint.trim(),
          partyName: aForm.partyName.trim(),
          station: aForm.station.trim().toUpperCase() || null,
          zoneCode: aForm.zoneCode.trim().toUpperCase() || null,
          priority: Number(aForm.priority) || 100,
        },
        user,
      })
      toast({ title: 'Address saved to the book' })
      setAOpen(false)
      setAForm({ code: '', channel: 'SITA', endpoint: '', partyName: '', station: '', zoneCode: '', priority: '100' })
      load()
    } catch (e) {
      toast({ title: 'Rejected', description: (e as Error).message, variant: 'destructive' })
    } finally {
      setBusy(false)
    }
  }

  const toggleAddress = async (id: string, active: boolean) => {
    try {
      await api('/api/edi/addresses', { method: 'PATCH', body: { id, active }, user })
      load()
    } catch (e) {
      toast({ title: 'Failed', description: (e as Error).message, variant: 'destructive' })
    }
  }

  const deleteAddress = async (id: string, code: string) => {
    try {
      await api('/api/edi/addresses', { method: 'DELETE', body: { id }, user })
      toast({ title: `${code} removed` })
      load()
    } catch (e) {
      toast({ title: 'Delete refused', description: (e as Error).message, variant: 'destructive' })
    }
  }

  const createZone = async () => {
    setBusy(true)
    try {
      await api('/api/edi/zones', {
        method: 'POST',
        body: { code: zForm.code.trim().toUpperCase(), name: zForm.name.trim(), notes: zForm.notes.trim() || null },
        user,
      })
      toast({ title: 'Zone created' })
      setZOpen(false)
      setZForm({ code: '', name: '', notes: '' })
      load()
    } catch (e) {
      toast({ title: 'Rejected', description: (e as Error).message, variant: 'destructive' })
    } finally {
      setBusy(false)
    }
  }

  const assignZone = async (airport: string, zoneCode: string | null) => {
    try {
      await api('/api/edi', { method: 'PATCH', body: { op: 'assign-zone', airport, zoneCode }, user })
      load()
    } catch (e) {
      toast({ title: 'Failed', description: (e as Error).message, variant: 'destructive' })
    }
  }

  const createRule = async () => {
    setBusy(true)
    try {
      await api('/api/edi/rules', {
        method: 'POST',
        body: {
          messageType: rForm.messageType,
          leg: rForm.leg,
          scope: rForm.scope,
          scopeValue: rForm.scope === 'GLOBAL' ? '*' : rForm.scopeValue.trim().toUpperCase(),
          addressCode: rForm.addressCode.trim().toUpperCase(),
          priority: Number(rForm.priority) || 100,
        },
        user,
      })
      toast({ title: 'Routing rule added' })
      setROpen(false)
      setRForm({ messageType: 'FWB', leg: 'DESTINATION', scope: 'STATION', scopeValue: '', addressCode: '', priority: '100' })
      load()
    } catch (e) {
      toast({ title: 'Rejected', description: (e as Error).message, variant: 'destructive' })
    } finally {
      setBusy(false)
    }
  }

  const toggleRule = async (id: string, active: boolean) => {
    try {
      await api('/api/edi/rules', { method: 'PATCH', body: { id, active }, user })
      load()
    } catch (e) {
      toast({ title: 'Failed', description: (e as Error).message, variant: 'destructive' })
    }
  }

  const deleteRule = async (id: string) => {
    try {
      await api('/api/edi/rules', { method: 'DELETE', body: { id }, user })
      load()
    } catch (e) {
      toast({ title: 'Failed', description: (e as Error).message, variant: 'destructive' })
    }
  }

  if (!cfg) {
    return (
      <div className="space-y-6">
        {[0, 1, 2].map((i) => (
          <div key={i} className="rounded-xl border bg-card p-4 space-y-2.5">
            <Skeleton className="h-4 w-40" />
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-4 w-2/3" />
          </div>
        ))}
      </div>
    )
  }

  const endpointRuleFor = (channel: string) =>
    channel === 'SMTP'
      ? FIELD_RULES.email
      : (v: string) =>
          /^https:\/\/[^\s/@]+(\.[^\s/@]+)+(\/[^\s]*)?$/.test(v.trim())
            ? { ok: true }
            : { ok: false, msg: 'ONE Record / webhook endpoints are public https URLs.', example: 'https://onerecord.skycargo.example/api' }

  const addressByCode = new Map(cfg.addresses.map((a) => [a.code, a]))
  const ruleTargetOk =
    rForm.addressCode.trim().toUpperCase().length >= 5 && addressByCode.has(rForm.addressCode.trim().toUpperCase())
  const ruleScopeOk =
    rForm.scope === 'GLOBAL' ||
    (rForm.scope === 'STATION' && FIELD_RULES.airport(rForm.scopeValue.trim().toUpperCase()).ok) ||
    (rForm.scope === 'ZONE' && /^[A-Z0-9-]{2,12}$/.test(rForm.scopeValue.trim().toUpperCase()))

  return (
    <div className="space-y-6">
      <p className="max-w-3xl text-xs leading-relaxed text-muted-foreground">
        EDI addresses are saved in the <span className="font-semibold text-foreground">address book</span> (EdiAddress table), scoped
        station-wise, zone-wise or global. Routing rules decide who receives each message type on the origin and destination side;
        the resolver walks them station first, then zone, then the global fallback. Every write is ADMIN-only and audit-logged.
        {!mayManage && (
          <span className="mt-1 flex items-center gap-1.5"><Eye className="h-3.5 w-3.5" /> Read-only view: managing EDI addressing needs ADMIN.</span>
        )}
      </p>

      {/* ---- Route preview ---- */}
      <section className="space-y-3">
        <h3 className="text-sm font-semibold">Route preview</h3>
        <div className="rounded-xl border bg-card">
          <div className="grid items-end gap-3 p-4 sm:grid-cols-4">
            <div className="space-y-1.5">
              <Label>Message type</Label>
              <Select value={msgType} onValueChange={setMsgType}>
                <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                <SelectContent>{cfg.meta.messageTypes.map((t) => <SelectItem key={t} value={t}>{t}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <HelpField label="Origin" rule="airport" required mono upper maxLength={3} value={origin} onChange={setOrigin} placeholder="LHE" />
            <HelpField label="Destination" rule="airport" required mono upper maxLength={3} value={destination} onChange={setDestination} placeholder="DXB" />
            <Button onClick={runResolve} disabled={busy || !FIELD_RULES.airport(origin).ok || !FIELD_RULES.airport(destination).ok}>
              <Route className="h-4 w-4 mr-1" /> Resolve
            </Button>
          </div>
          {hits !== null && (
            <div className="border-t">
              {hits.length === 0 ? (
                <p className="p-4 text-xs text-muted-foreground">{hitNote ?? 'No recipient matched.'}</p>
              ) : (
                <ul className="divide-y">
                  {hits.map((h, i) => (
                    <li key={h.code} className="flex items-center gap-3 px-4 py-2.5">
                      <span className="w-6 text-xs font-semibold tabular-nums text-muted-foreground">{i + 1}.</span>
                      <span className="font-mono text-xs font-semibold">{h.code}</span>
                      <TagBadge label={h.channel} />
                      <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">{h.partyName}</span>
                      <span className="font-mono text-[10px] text-muted-foreground">
                        via {h.via.leg} / {h.via.scope}
                        {h.via.scopeValue !== '*' ? `:${h.via.scopeValue}` : ''}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      </section>

      {/* ---- Address book ---- */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold">Address book</h3>
          {mayManage ? (
            <Dialog open={aOpen} onOpenChange={setAOpen}>
              <DialogTrigger asChild><Button size="sm"><Plus className="h-4 w-4 mr-1" /> Save address</Button></DialogTrigger>
              <DialogContent className="max-w-md">
                <DialogHeader><DialogTitle>Save EDI address</DialogTitle></DialogHeader>
                <div className="grid grid-cols-2 gap-3">
                  <HelpField
                    label="Address code"
                    rule={(v) => (/^[A-Z0-9]{5,8}$/.test(v.trim().toUpperCase()) ? { ok: true } : { ok: false, msg: '5-8 uppercase letters/digits (SITA Type B style).', example: 'LHESQXA' })}
                    required mono upper maxLength={8}
                    value={aForm.code}
                    onChange={(v) => setAForm({ ...aForm, code: v })}
                    placeholder="LHESQXA"
                  />
                  <div className="space-y-1.5">
                    <Label>Channel</Label>
                    <Select value={aForm.channel} onValueChange={(v) => setAForm({ ...aForm, channel: v })}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>{cfg.meta.channels.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}</SelectContent>
                    </Select>
                  </div>
                  <div className="sm:col-span-2">
                    <HelpField
                      label={aForm.channel === 'SMTP' ? 'Email endpoint' : aForm.channel === 'SITA' ? 'Type B endpoint' : 'https endpoint'}
                      rule={aForm.channel === 'SITA'
                        ? (v) => (/^[A-Z0-9]{5,8}$/.test(v.trim().toUpperCase()) ? { ok: true } : { ok: false, msg: 'Type B endpoint is 5-8 uppercase letters/digits.', example: 'LHESQXA' })
                        : endpointRuleFor(aForm.channel)}
                      required={aForm.channel !== 'SITA'}
                      mono={aForm.channel !== 'SMTP'}
                      upper={aForm.channel === 'SITA'}
                      maxLength={255}
                      value={aForm.endpoint}
                      onChange={(v) => setAForm({ ...aForm, endpoint: aForm.channel === 'SITA' ? v.toUpperCase() : v })}
                      placeholder={aForm.channel === 'SMTP' ? 'ops@partner.example' : aForm.channel === 'SITA' ? 'LHESQXA' : 'https://onerecord.partner.example/api'}
                      hint={aForm.channel === 'SITA' ? 'Defaults to the address code itself' : undefined}
                    />
                  </div>
                  <div className="space-y-1.5 sm:col-span-2"><Label>Party *</Label><Input value={aForm.partyName} onChange={(e) => setAForm({ ...aForm, partyName: e.target.value })} placeholder="SkyCargo LHE Cargo Office" /></div>
                  <HelpField label="Station (airport)" rule="airport" mono upper maxLength={3} value={aForm.station} onChange={(v) => setAForm({ ...aForm, station: v, zoneCode: v ? '' : aForm.zoneCode })} placeholder="LHE" hint="Station-wise scope" />
                  <div className="space-y-1.5">
                    <Label>Zone</Label>
                    <Select value={aForm.zoneCode || 'none'} onValueChange={(v) => setAForm({ ...aForm, zoneCode: v === 'none' ? '' : v, station: v !== 'none' ? '' : aForm.station })}>
                      <SelectTrigger><SelectValue placeholder="Global" /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="none">Global (no zone)</SelectItem>
                        {cfg.zones.map((z) => <SelectItem key={z.id} value={z.code}>{z.code}</SelectItem>)}
                      </SelectContent>
                    </Select>
                    <p className="text-[10px] text-muted-foreground">Zone-wise scope (station wins if both set)</p>
                  </div>
                  <HelpField label="Priority" rule={(v) => (/^[0-9]{1,3}$/.test(v) ? { ok: true } : { ok: false, msg: '1-999, lower fires earlier.', example: '10' })} inputMode="numeric" value={aForm.priority} onChange={(v) => setAForm({ ...aForm, priority: v })} placeholder="100" />
                </div>
                <DialogFooter>
                  <Button variant="outline" onClick={() => setAOpen(false)}>Cancel</Button>
                  <Button
                    onClick={createAddress}
                    disabled={busy || aForm.partyName.trim().length < 2 || !/^[A-Z0-9]{5,8}$/.test(aForm.code.trim().toUpperCase()) || (aForm.channel !== 'SITA' && !endpointRuleFor(aForm.channel)(aForm.endpoint).ok) || (!!aForm.station && !!aForm.zoneCode)}
                  >
                    Save address
                  </Button>
                </DialogFooter>
              </DialogContent>
            </Dialog>
          ) : (
            <span className="flex items-center gap-1.5 text-[11px] text-muted-foreground"><Eye className="h-3.5 w-3.5" /> Read-only</span>
          )}
        </div>
        <div className="rounded-xl border bg-card">
          <div className="max-h-[60vh] overflow-auto scroll-thin">
            <Table>
              <TableHeader className="sticky top-0 bg-card z-10"><TableRow>
                <TableHead>Code</TableHead><TableHead>Channel</TableHead><TableHead>Party</TableHead><TableHead>Scope</TableHead><TableHead>Endpoint</TableHead><TableHead className="text-right">Priority</TableHead><TableHead className="text-right">Active</TableHead>{mayManage && <TableHead />}
              </TableRow></TableHeader>
              <TableBody>
                {cfg.addresses.map((a) => (
                  <TableRow key={a.id}>
                    <TableCell className="font-mono text-xs font-semibold">{a.code}</TableCell>
                    <TableCell><TagBadge label={a.channel} /></TableCell>
                    <TableCell className="text-xs max-w-52"><p className="truncate">{a.partyName}</p></TableCell>
                    <TableCell className="font-mono text-xs">
                      {a.station ? <span>STN {a.station}</span> : a.zoneCode ? <span>ZONE {a.zoneCode}</span> : <span className="text-muted-foreground">GLOBAL</span>}
                    </TableCell>
                    <TableCell className="font-mono text-[11px] text-muted-foreground max-w-56"><p className="truncate">{a.endpoint}</p></TableCell>
                    <TableCell className="text-right text-xs tabular-nums">{a.priority}</TableCell>
                    <TableCell className="text-right"><Switch checked={a.active} disabled={!mayManage} onCheckedChange={(v) => toggleAddress(a.id, v)} /></TableCell>
                    {mayManage && (
                      <TableCell className="text-right">
                        <Button size="icon" variant="ghost" className="h-7 w-7 text-muted-foreground hover:text-destructive" disabled={busy} onClick={() => deleteAddress(a.id, a.code)} title="Remove address">
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </TableCell>
                    )}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </div>
      </section>

      {/* ---- Zones & station assignment ---- */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold">Zones &amp; station assignment</h3>
          {mayManage && (
            <Dialog open={zOpen} onOpenChange={setZOpen}>
              <DialogTrigger asChild><Button size="sm" variant="outline"><Plus className="h-4 w-4 mr-1" /> New zone</Button></DialogTrigger>
              <DialogContent className="max-w-md">
                <DialogHeader><DialogTitle>Create zone</DialogTitle></DialogHeader>
                <div className="grid grid-cols-2 gap-3">
                  <HelpField label="Zone code" rule={(v) => (/^[A-Z0-9-]{2,12}$/.test(v.trim().toUpperCase()) ? { ok: true } : { ok: false, msg: '2-12 uppercase letters/digits/hyphens.', example: 'PK-NORTH' })} required mono upper maxLength={12} value={zForm.code} onChange={(v) => setZForm({ ...zForm, code: v })} placeholder="PK-NORTH" />
                  <div className="space-y-1.5"><Label>Name *</Label><Input value={zForm.name} onChange={(e) => setZForm({ ...zForm, name: e.target.value })} placeholder="Pakistan North" /></div>
                  <div className="space-y-1.5 sm:col-span-2"><Label>Notes</Label><Input value={zForm.notes} onChange={(e) => setZForm({ ...zForm, notes: e.target.value })} /></div>
                </div>
                <DialogFooter>
                  <Button variant="outline" onClick={() => setZOpen(false)}>Cancel</Button>
                  <Button onClick={createZone} disabled={busy || zForm.name.trim().length < 2 || !/^[A-Z0-9-]{2,12}$/.test(zForm.code.trim().toUpperCase())}>Create</Button>
                </DialogFooter>
              </DialogContent>
            </Dialog>
          )}
        </div>
        <div className="rounded-xl border bg-card">
          <ul className="divide-y">
            {cfg.zones.map((z) => (
              <li key={z.id} className="flex items-center gap-3 px-4 py-2.5">
                <Network className="h-4 w-4 shrink-0 text-muted-foreground" />
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-semibold"><span className="font-mono">{z.code}</span> {z.name}</p>
                  <p className="truncate text-[11px] text-muted-foreground">{z.notes ?? ''}</p>
                </div>
                <div className="flex flex-wrap justify-end gap-1.5">
                  {z.airports.length === 0 && <span className="text-[11px] text-muted-foreground">no stations yet</span>}
                  {z.airports.map((ap) => <TagBadge key={ap.iata} label={ap.iata} />)}
                </div>
              </li>
            ))}
          </ul>
        </div>
        <div className="rounded-xl border bg-card">
          <div className="p-4 space-y-1.5">
            <p className="text-xs font-semibold">Assign stations to zones</p>
            <p className="text-[11px] text-muted-foreground">Zone membership drives the zone-wise fallback: a rule on zone GCC applies to every station mapped here.</p>
          </div>
          <ul className="divide-y">
            {cfg.airports.map((ap) => (
              <li key={ap.iata} className="flex items-center gap-3 px-4 py-2">
                <span className="w-12 font-mono text-xs font-semibold">{ap.iata}</span>
                <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">{ap.name}, {ap.city}</span>
                <Select value={ap.zoneCode ?? 'none'} onValueChange={(v) => assignZone(ap.iata, v === 'none' ? null : v)} disabled={!mayManage || busy}>
                  <SelectTrigger className="h-8 w-44 text-xs"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">No zone</SelectItem>
                    {cfg.zones.map((z) => <SelectItem key={z.id} value={z.code}>{z.code}</SelectItem>)}
                  </SelectContent>
                </Select>
              </li>
            ))}
          </ul>
        </div>
      </section>

      {/* ---- Routing rules ---- */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold">Routing rules</h3>
          {mayManage ? (
            <Dialog open={rOpen} onOpenChange={setROpen}>
              <DialogTrigger asChild><Button size="sm"><Plus className="h-4 w-4 mr-1" /> Add rule</Button></DialogTrigger>
              <DialogContent className="max-w-md">
                <DialogHeader><DialogTitle>Add routing rule</DialogTitle></DialogHeader>
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <Label>Message type</Label>
                    <Select value={rForm.messageType} onValueChange={(v) => setRForm({ ...rForm, messageType: v })}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>{cfg.meta.messageTypes.map((t) => <SelectItem key={t} value={t}>{t}</SelectItem>)}</SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-1.5">
                    <Label>Leg</Label>
                    <Select value={rForm.leg} onValueChange={(v) => setRForm({ ...rForm, leg: v })}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>{cfg.meta.legs.map((l) => <SelectItem key={l} value={l}>{l}</SelectItem>)}</SelectContent>
                    </Select>
                    <p className="text-[10px] text-muted-foreground">Which side of the shipment this recipient sits on</p>
                  </div>
                  <div className="space-y-1.5">
                    <Label>Scope</Label>
                    <Select value={rForm.scope} onValueChange={(v) => setRForm({ ...rForm, scope: v, scopeValue: v === 'GLOBAL' ? '*' : '' })}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>{cfg.meta.scopes.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}</SelectContent>
                    </Select>
                  </div>
                  {rForm.scope === 'STATION' && (
                    <HelpField label="Station" rule="airport" required mono upper maxLength={3} value={rForm.scopeValue} onChange={(v) => setRForm({ ...rForm, scopeValue: v })} placeholder="DXB" />
                  )}
                  {rForm.scope === 'ZONE' && (
                    <div className="space-y-1.5">
                      <Label>Zone *</Label>
                      <Select value={rForm.scopeValue || 'none'} onValueChange={(v) => setRForm({ ...rForm, scopeValue: v === 'none' ? '' : v })}>
                        <SelectTrigger><SelectValue placeholder="Pick zone" /></SelectTrigger>
                        <SelectContent>
                          {cfg.zones.map((z) => <SelectItem key={z.id} value={z.code}>{z.code}</SelectItem>)}
                        </SelectContent>
                      </Select>
                    </div>
                  )}
                  {rForm.scope === 'GLOBAL' && (
                    <div className="space-y-1.5"><Label>Scope value</Label><Input value="*" disabled className="font-mono" /></div>
                  )}
                  <HelpField
                    label="Target address"
                    rule={(v) => (addressByCode.has(v.trim().toUpperCase()) ? { ok: true } : { ok: false, msg: 'Pick a code that exists in the address book.', example: cfg.addresses[0]?.code ?? 'LHESQXA' })}
                    required mono upper maxLength={8}
                    value={rForm.addressCode}
                    onChange={(v) => setRForm({ ...rForm, addressCode: v })}
                    placeholder="DXBSQXA"
                  />
                  <HelpField label="Priority" rule={(v) => (/^[0-9]{1,3}$/.test(v) ? { ok: true } : { ok: false, msg: '1-999, lower fires earlier.', example: '10' })} inputMode="numeric" value={rForm.priority} onChange={(v) => setRForm({ ...rForm, priority: v })} placeholder="100" />
                </div>
                <DialogFooter>
                  <Button variant="outline" onClick={() => setROpen(false)}>Cancel</Button>
                  <Button onClick={createRule} disabled={busy || !ruleTargetOk || !ruleScopeOk || (rForm.scope !== 'GLOBAL' && rForm.scopeValue.trim().length < 2)}>Add rule</Button>
                </DialogFooter>
              </DialogContent>
            </Dialog>
          ) : (
            <span className="flex items-center gap-1.5 text-[11px] text-muted-foreground"><Eye className="h-3.5 w-3.5" /> Read-only</span>
          )}
        </div>
        <div className="rounded-xl border bg-card">
          <Table>
            <TableHeader><TableRow>
              <TableHead>Type</TableHead><TableHead>Leg</TableHead><TableHead>Scope</TableHead><TableHead>Recipient</TableHead><TableHead className="text-right">Priority</TableHead><TableHead className="text-right">Active</TableHead>{mayManage && <TableHead />}
            </TableRow></TableHeader>
            <TableBody>
              {cfg.rules.length === 0 && <TableRow><TableCell colSpan={7} className="py-8 text-center text-muted-foreground">No rules yet: add a GLOBAL fallback so no message is ever undeliverable</TableCell></TableRow>}
              {cfg.rules.map((r) => (
                <TableRow key={r.id}>
                  <TableCell className="font-mono text-xs font-semibold">{r.messageType}</TableCell>
                  <TableCell className="text-xs">{r.leg === 'ANY' ? <span className="text-muted-foreground">ANY</span> : <TagBadge label={r.leg === 'ORIGIN' ? 'ORIGIN' : 'DESTINATION'} text={r.leg === 'ORIGIN' ? 'origin' : 'dest'} />}</TableCell>
                  <TableCell className="font-mono text-xs">
                    {r.scope === 'GLOBAL' ? <span className="text-muted-foreground">GLOBAL</span> : <span>{r.scope} {r.scopeValue}</span>}
                  </TableCell>
                  <TableCell className="text-xs"><span className="font-mono font-semibold">{r.address.code}</span><span className="text-muted-foreground"> · {r.address.channel}</span></TableCell>
                  <TableCell className="text-right text-xs tabular-nums">{r.priority}</TableCell>
                  <TableCell className="text-right"><Switch checked={r.active} disabled={!mayManage} onCheckedChange={(v) => toggleRule(r.id, v)} /></TableCell>
                  {mayManage && (
                    <TableCell className="text-right">
                      <Button size="icon" variant="ghost" className="h-7 w-7 text-muted-foreground hover:text-destructive" disabled={busy} onClick={() => deleteRule(r.id)} title="Remove rule">
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </TableCell>
                  )}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
        <p className="text-[11px] text-muted-foreground">Order of application: STATION rules beat ZONE rules, ZONE beats GLOBAL; within the same scope the lower priority number fires first. Active toggles take effect on the next outbound message.</p>
      </section>
    </div>
  )
}
