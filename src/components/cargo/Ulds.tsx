'use client'

import { useCallback, useEffect, useState } from 'react'
import { Card, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { useToast } from '@/hooks/use-toast'
import { Plus, RefreshCw, AlertTriangle } from 'lucide-react'
import { TagBadge } from './shared'
import { api, type DemoUser } from './client-api'
import { HelpField, FIELD_RULES } from './field-help'

interface Uld {
  id: string
  code: string
  type: string
  owner: string
  tareWeightKg: number
  maxGrossWeightKg: number
  maxVolumeM3: number
  location: string | null
  status: string
  assignments: Array<{ id: string; flight: { flightNo: string; origin: string; destination: string; std: string } | null }>
}

export function Ulds({ user, refreshToken }: { user: DemoUser; refreshToken: number }) {
  const { toast } = useToast()
  const [ulds, setUlds] = useState<Uld[]>([])
  const [open, setOpen] = useState(false)
  const [form, setForm] = useState({ code: '', type: 'AKE', tareWeightKg: '65', maxGrossWeightKg: '1588', maxVolumeM3: '4.3', location: 'LHE' })
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    try {
      const r = await api<{ ulds: Uld[] }>('/api/ulds')
      setUlds(r.ulds)
    } catch (e) {
      toast({ title: 'Load failed', description: (e as Error).message, variant: 'destructive' })
    }
  }, [toast])

  useEffect(() => {
    load()
  }, [load, refreshToken])

  const create = async () => {
    setBusy(true)
    try {
      await api('/api/ulds', {
        method: 'POST',
        body: {
          code: form.code.toUpperCase(),
          type: form.type,
          tareWeightKg: Number(form.tareWeightKg) || 0,
          maxGrossWeightKg: Number(form.maxGrossWeightKg),
          maxVolumeM3: Number(form.maxVolumeM3),
          location: form.location,
        },
        user,
      })
      toast({ title: `ULD ${form.code.toUpperCase()} registered` })
      setOpen(false)
      load()
    } catch (e) {
      toast({ title: 'Failed', description: (e as Error).message, variant: 'destructive' })
    } finally {
      setBusy(false)
    }
  }

  const setStatus = async (id: string, status: string) => {
    try {
      await api('/api/ulds', { method: 'PATCH', body: { id, status }, user })
      load()
    } catch (e) {
      toast({ title: 'Failed', description: (e as Error).message, variant: 'destructive' })
    }
  }

  const available = ulds.filter((u) => u.status === 'AVAILABLE').length
  const inFlight = ulds.filter((u) => u.assignments.length > 0).length
  const maintenance = ulds.filter((u) => ['MAINTENANCE', 'DAMAGED'].includes(u.status)).length

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div className="flex gap-2 text-xs">
          <Card className="px-3 py-2"><span className="font-semibold">{available}</span> available</Card>
          <Card className="px-3 py-2"><span className="font-semibold">{inFlight}</span> on flights</Card>
          <Card className="px-3 py-2"><span className="font-semibold">{maintenance}</span> out of service</Card>
          {maintenance > 0 && <Card className="px-3 py-2 flex items-center gap-1 text-amber-700"><AlertTriangle className="h-3.5 w-3.5" /> stock low · plan recovery</Card>}
        </div>
        <div className="flex gap-2">
          <Button variant="outline" size="icon" onClick={() => load()}><RefreshCw className="h-4 w-4" /></Button>
          <Dialog open={open} onOpenChange={setOpen}>
            <DialogTrigger asChild><Button><Plus className="h-4 w-4 mr-1" /> Add ULD</Button></DialogTrigger>
            <DialogContent className="max-w-md">
              <DialogHeader><DialogTitle>Register ULD</DialogTitle></DialogHeader>
              <div className="grid gap-3">
                <div className="grid grid-cols-2 gap-3">
                  <HelpField label="Code" rule="uldTag" required mono upper maxLength={11} value={form.code} onChange={(v) => setForm({ ...form, code: v })} placeholder="AKE12350SQ" hint="IATA ULD: type + number + owner (+ status)" />
                  <div className="space-y-1.5">
                    <Label>Type</Label>
                    <Select value={form.type} onValueChange={(v) => setForm({ ...form, type: v })}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>{['AKE', 'AKH', 'PMC', 'PAG', 'PLA', 'AMA', 'RKN'].map((t) => <SelectItem key={t} value={t}>{t}</SelectItem>)}</SelectContent>
                    </Select>
                  </div>
                  <HelpField label="Tare (kg)" rule="weight" inputMode="decimal" value={form.tareWeightKg} onChange={(v) => setForm({ ...form, tareWeightKg: v })} placeholder="110" />
                  <HelpField label="Max gross (kg)" rule="weight" inputMode="decimal" value={form.maxGrossWeightKg} onChange={(v) => setForm({ ...form, maxGrossWeightKg: v })} placeholder="1588" />
                  <div className="space-y-1.5"><Label>Max volume (m³)</Label><Input type="number" step="0.1" value={form.maxVolumeM3} onChange={(e) => setForm({ ...form, maxVolumeM3: e.target.value })} /></div>
                  <div className="space-y-1.5"><Label>Location</Label><Input value={form.location} onChange={(e) => setForm({ ...form, location: e.target.value.toUpperCase() })} className="font-mono uppercase" /></div>
                </div>
              </div>
              <DialogFooter>
                <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
                <Button onClick={create} disabled={busy || !FIELD_RULES.uldTag(form.code).ok || !FIELD_RULES.weight(form.tareWeightKg).ok || !FIELD_RULES.weight(form.maxGrossWeightKg).ok}>Register</Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </div>
      </div>

      <Card>
        <CardContent className="p-0">
          <div className="max-h-[68vh] overflow-auto scroll-thin">
            <Table>
              <TableHeader className="sticky top-0 bg-card z-10">
                <TableRow><TableHead>ULD</TableHead><TableHead>Type</TableHead><TableHead className="text-right">Tare / Max</TableHead><TableHead>Location</TableHead><TableHead>Current flight</TableHead><TableHead>Status</TableHead><TableHead className="text-right">Set status</TableHead></TableRow>
              </TableHeader>
              <TableBody>
                {ulds.map((u) => {
                  // ULD assignment rows may sit on a ULD before any flight is
                  // planned (build-up state) → flight can be null now.
                  const f = u.assignments[0]?.flight
                  return (
                  <TableRow key={u.id}>
                    <TableCell className="font-mono text-xs font-semibold">{u.code}</TableCell>
                    <TableCell className="font-mono text-xs">{u.type}</TableCell>
                    <TableCell className="text-right text-xs">{u.tareWeightKg} / {u.maxGrossWeightKg} kg<div className="text-[10px] text-muted-foreground">{u.maxVolumeM3} m³</div></TableCell>
                    <TableCell className="font-mono text-xs">{u.location ?? '-'}</TableCell>
                    <TableCell className="text-xs">{f ? <><span className="font-mono">{f.flightNo}</span><div className="text-[10px] text-muted-foreground">{f.origin}-{f.destination}</div></> : u.assignments.length > 0 ? <span className="text-[10px] text-muted-foreground">{u.assignments.length} shipment(s) · not planned</span> : <span className="text-muted-foreground">-</span>}</TableCell>
                    <TableCell><TagBadge label={u.status} /></TableCell>
                    <TableCell className="text-right">
                      <Select onValueChange={(v) => setStatus(u.id, v)}>
                        <SelectTrigger className="h-7 w-32 text-xs"><SelectValue placeholder="Change..." /></SelectTrigger>
                        <SelectContent>{['AVAILABLE', 'IN_TRANSIT', 'MAINTENANCE', 'DAMAGED'].map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}</SelectContent>
                      </Select>
                    </TableCell>
                  </TableRow>
                  )
                })}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>
    </div>
  )
}
