'use client'

/**
 * IMPORT AWB (Operations → Import) · the import processing list for the
 * caller's station. Every AWB inbound here shows its import pipeline
 * position — RCF (received at destination) → NFD (notified / ready for
 * pickup) → DLV (delivered) — plus customs-relevant facts (nature, SHC,
 * declared value) and the open irregularities that block handover.
 * The warehouse performs the physical receiving on ULD Breakdown; this
 * screen is the document-side control desk.
 */

import { useCallback, useEffect, useMemo, useState } from 'react'
import { Card, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { useToast } from '@/hooks/use-toast'
import { PackageSearch, RefreshCw } from 'lucide-react'
import { StatusBadge, TagBadge, DgrBadge } from './shared'
import { fmtDate, fmtKg, api, type DemoUser } from './client-api'
import { STATUS_DESCRIPTIONS } from '@/lib/cargo/state-machine'

interface ImportAwbRow {
  id: string
  number: string
  origin: string
  destination: string
  pieces: number
  grossWeightKg: number
  chargeableWeightKg: number
  commodityCode: string
  specialHandlingCodes: string
  status: string
  declaredValueCustoms: number
  currency: string
  paymentTerms: string
  isDgr: boolean
  agent: { code: string; name: string } | null
  shipperName: string
  consigneeName: string
  _count: { statusEvents: number; discrepancies: number }
  updatedAt: string
}

const IMPORT_STAGES = [
  { code: 'PRE-ARRIVAL', statuses: ['BKD', 'FOH', 'RCS', 'MAN'], desc: 'still at origin — documents ahead of the cargo' },
  { code: 'IN AIR', statuses: ['DEP'], desc: 'departed origin — breakdown crew standby' },
  { code: 'ARRIVED', statuses: ['ARR'], desc: 'flight landed, cargo not yet received' },
  { code: 'RCF', statuses: ['RCF'], desc: 'received at destination warehouse' },
  { code: 'NFD', statuses: ['NFD'], desc: 'consignee notified — ready for delivery order' },
  { code: 'DLV', statuses: ['DLV'], desc: 'delivered — import complete' },
]

export function ImportAwb({ user, refreshToken }: { user: DemoUser; refreshToken?: number }) {
  const { toast } = useToast()
  const [rows, setRows] = useState<ImportAwbRow[]>([])
  const [station, setStation] = useState(user.station === '—' ? 'LHE' : user.station)
  const [stage, setStage] = useState('all')
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    if (!/^[A-Z]{3}$/.test(station)) return
    setBusy(true)
    try {
      const r = await api<{ awbs: ImportAwbRow[] }>(`/api/awb?dest=${station}`)
      setRows(r.awbs)
    } catch (e) {
      toast({ title: 'Load failed', description: (e as Error).message, variant: 'destructive' })
    } finally {
      setBusy(false)
    }
  }, [station, toast])

  useEffect(() => { load() }, [load, refreshToken])

  const filtered = useMemo(() => {
    if (stage === 'all') return rows
    const def = IMPORT_STAGES.find((s) => s.code === stage)
    return rows.filter((r) => def?.statuses.includes(r.status))
  }, [rows, stage])

  const stageCounts = useMemo(() => IMPORT_STAGES.map((s) => ({
    ...s,
    count: rows.filter((r) => s.statuses.includes(r.status)).length,
  })), [rows])

  const blocked = filtered.filter((r) => r._count.discrepancies > 0)

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex flex-wrap gap-1.5">
          {stageCounts.map((s) => (
            <button key={s.code}
              onClick={() => setStage(s.code === stage ? 'all' : s.code)}
              title={`${s.desc} · click to filter`}
              className={`rounded-md border px-2.5 py-1.5 text-[11px] font-semibold transition-colors ${
                stage === s.code ? 'border-primary bg-primary text-primary-foreground' : s.count > 0 ? 'border-border bg-background hover:bg-sidebar-accent' : 'border-border bg-background text-muted-foreground/60'
              }`}>
              {s.code} <span className="font-mono">{s.count}</span>
            </button>
          ))}
        </div>
        <div className="ml-auto flex items-center gap-2">
          <Input value={station} onChange={(e) => setStation(e.target.value.toUpperCase())} placeholder="Station" className="h-9 w-20 font-mono text-xs uppercase" maxLength={3} />
          <Button variant="outline" size="icon" className="h-9 w-9" onClick={load} disabled={busy} title="Reload"><RefreshCw className="h-4 w-4" /></Button>
        </div>
      </div>

      {stage !== 'all' && (
        <p className="text-[11px] text-muted-foreground">{IMPORT_STAGES.find((s) => s.code === stage)?.desc}</p>
      )}

      <Card>
        <CardContent className="p-0">
          <div className="max-h-[62vh] overflow-auto scroll-thin">
            <Table>
              <TableHeader className="sticky top-0 bg-card z-10">
                <TableRow>
                  <TableHead>AWB</TableHead>
                  <TableHead>From → Here</TableHead>
                  <TableHead>Agent</TableHead>
                  <TableHead>Consignee</TableHead>
                  <TableHead>Nature / SHC</TableHead>
                  <TableHead className="text-right">Pcs / Weight</TableHead>
                  <TableHead className="text-right">Customs value</TableHead>
                  <TableHead>Import status</TableHead>
                  <TableHead>Flags</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filtered.length === 0 && (
                  <TableRow><TableCell colSpan={9} className="py-8 text-center text-xs text-muted-foreground">
                    <PackageSearch className="mx-auto mb-2 h-8 w-8 opacity-30" />No AWBs inbound at {station} for this stage
                  </TableCell></TableRow>
                )}
                {filtered.map((a) => (
                  <TableRow key={a.id}>
                    <TableCell className="font-mono text-xs font-semibold">{a.number}</TableCell>
                    <TableCell className="font-mono text-xs">{a.origin} → {a.destination}</TableCell>
                    <TableCell className="text-xs">{a.agent?.name ?? '-'}<div className="font-mono text-[10px] text-muted-foreground">{a.agent?.code}</div></TableCell>
                    <TableCell className="max-w-40 truncate text-xs" title={a.consigneeName}>{a.consigneeName || '-'}</TableCell>
                    <TableCell className="text-xs">{a.commodityCode}{a.specialHandlingCodes && <span className="ml-1 font-mono text-[10px] text-muted-foreground">{a.specialHandlingCodes}</span>}</TableCell>
                    <TableCell className="text-right text-xs">{a.pieces} pcs<div className="text-[10px] text-muted-foreground">{fmtKg(a.chargeableWeightKg)} chg</div></TableCell>
                    <TableCell className="text-right text-xs">{a.declaredValueCustoms > 0 ? `${a.declaredValueCustoms.toLocaleString('en-US')} ${a.currency}` : <span className="text-muted-foreground">NVD</span>}</TableCell>
                    <TableCell>
                      <div className="flex flex-col gap-1 items-start">
                        <StatusBadge status={a.status} />
                        <span className="text-[10px] text-muted-foreground" title={STATUS_DESCRIPTIONS[a.status as keyof typeof STATUS_DESCRIPTIONS]}>{fmtDate(a.updatedAt)}</span>
                      </div>
                    </TableCell>
                    <TableCell>
                      <div className="flex items-center gap-1">
                        {a.isDgr && <DgrBadge />}
                        {a._count.discrepancies > 0 && <TagBadge label="IRREGULARITY" text={`${a._count.discrepancies} disr.`} />}
                        {a.paymentTerms === 'COLLECT' && <TagBadge label="COLLECT" text="collect" />}
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>

      {blocked.length > 0 && (
        <Card className="border-red-200 bg-red-50/40 dark:border-red-900 dark:bg-red-950/20">
          <CardContent className="px-4 py-3 text-xs">
            <p className="font-semibold text-red-700">{blocked.length} AWB(s) carry open irregularities — resolve on Terminal Ops → Discrepancies before delivery:</p>
            <p className="mt-1 font-mono text-[11px] text-red-600">{blocked.map((b) => b.number).join(' · ')}</p>
          </CardContent>
        </Card>
      )}
    </div>
  )
}
