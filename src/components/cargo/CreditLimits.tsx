'use client'

/**
 * CREDIT LIMITS (Finance) · the credit-control desk. Every account shows
 * its approved limit, current open exposure (unpaid non-CASS + general
 * invoices), utilization and remaining headroom — accounts over limit are
 * pinned to the top with a red flag so the acceptance desk can demand
 * prepayment before uplift. Limits are edited inline by billing.manage
 * holders; every change writes an audit entry.
 */

import { useCallback, useEffect, useMemo, useState } from 'react'
import { Card, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { useToast } from '@/hooks/use-toast'
import { Gauge, RefreshCw, TriangleAlert, Wallet } from 'lucide-react'
import { TagBadge } from './shared'
import { fmtMoney, api, type DemoUser } from './client-api'
import { can } from '@/lib/cargo/constants'

interface AccountRow {
  id: string
  code: string
  name: string
  type: string
  cassAgent: boolean
  currency: string
  invoiceDueDays: number
  creditLimit: number
  nonCassOpen: number
  generalOpen: number
  exposure: number
  remaining: number
  utilizationPct: number | null
  overLimit: boolean
}

interface Summary {
  accounts: number
  overLimit: number
  noLimit: number
  totalLimit: number
  totalExposure: number
}

export function CreditLimits({ user, refreshToken }: { user: DemoUser; refreshToken?: number }) {
  const { toast } = useToast()
  const [accounts, setAccounts] = useState<AccountRow[]>([])
  const [summary, setSummary] = useState<Summary | null>(null)
  const [editing, setEditing] = useState<string | null>(null)
  const [editValue, setEditValue] = useState('')
  const [filter, setFilter] = useState<'all' | 'over' | 'nolimit'>('all')
  const [busy, setBusy] = useState(false)

  const canEdit = can(user.role, 'billing.manage')

  const load = useCallback(async () => {
    try {
      const r = await api<{ accounts: AccountRow[]; summary: Summary }>('/api/finance/credit-limits')
      setAccounts(r.accounts)
      setSummary(r.summary)
    } catch (e) {
      toast({ title: 'Load failed', description: (e as Error).message, variant: 'destructive' })
    }
  }, [toast])

  useEffect(() => { load() }, [load, refreshToken])

  const filtered = useMemo(() => {
    const sorted = [...accounts].sort((a, b) => Number(b.overLimit) - Number(a.overLimit) || b.utilizationPct! - a.utilizationPct!)
    if (filter === 'over') return sorted.filter((a) => a.overLimit)
    if (filter === 'nolimit') return sorted.filter((a) => a.creditLimit === 0)
    return sorted
  }, [accounts, filter])

  const saveLimit = async (a: AccountRow) => {
    setBusy(true)
    try {
      await api('/api/finance/credit-limits', { method: 'PATCH', body: { participantId: a.id, creditLimit: Number(editValue) }, user })
      toast({ title: `Credit limit updated · ${a.code}`, description: `New limit ${fmtMoney(Number(editValue), a.currency)} (was ${fmtMoney(a.creditLimit, a.currency)})` })
      setEditing(null)
      load()
    } catch (e) {
      toast({ title: 'Update failed', description: (e as Error).message, variant: 'destructive' })
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex flex-wrap gap-2 text-xs">
          <Card className="px-3 py-2"><Wallet className="mr-1 inline h-3.5 w-3.5 text-primary" /> Total approved <span className="font-semibold">{fmtMoney(summary?.totalLimit ?? 0)}</span></Card>
          <Card className="px-3 py-2">Open exposure <span className="font-semibold">{fmtMoney(summary?.totalExposure ?? 0)}</span></Card>
          <Card className={`px-3 py-2 ${summary && summary.overLimit > 0 ? 'text-red-700' : ''}`}><TriangleAlert className="mr-1 inline h-3.5 w-3.5" /> Over limit <span className="font-semibold">{summary?.overLimit ?? 0}</span></Card>
          <Card className="px-3 py-2">No limit set <span className="font-semibold">{summary?.noLimit ?? 0}</span></Card>
        </div>
        <div className="ml-auto flex items-center gap-1.5">
          {(['all', 'over', 'nolimit'] as const).map((f) => (
            <button key={f} onClick={() => setFilter(f)}
              className={`rounded-md border px-2.5 py-1.5 text-[11px] font-semibold transition-colors ${filter === f ? 'border-primary bg-primary text-primary-foreground' : 'bg-background hover:bg-sidebar-accent'}`}>
              {f === 'all' ? 'All accounts' : f === 'over' ? 'Over limit' : 'No limit'}
            </button>
          ))}
          <Button variant="outline" size="icon" className="h-9 w-9" onClick={load} title="Refresh"><RefreshCw className="h-4 w-4" /></Button>
        </div>
      </div>

      <Card>
        <CardContent className="p-0">
          <div className="max-h-[62vh] overflow-auto scroll-thin">
            <Table>
              <TableHeader className="sticky top-0 bg-card z-10">
                <TableRow>
                  <TableHead>Account</TableHead>
                  <TableHead>Type</TableHead>
                  <TableHead className="text-right">Credit limit</TableHead>
                  <TableHead className="text-right">Non-CASS open</TableHead>
                  <TableHead className="text-right">Gen. invoice open</TableHead>
                  <TableHead className="text-right">Exposure</TableHead>
                  <TableHead>Utilization</TableHead>
                  <TableHead className="text-right">Remaining</TableHead>
                  <TableHead>Status</TableHead>
                  {canEdit && <TableHead className="text-right">Edit limit</TableHead>}
                </TableRow>
              </TableHeader>
              <TableBody>
                {filtered.length === 0 && <TableRow><TableCell colSpan={canEdit ? 10 : 9} className="py-8 text-center text-xs text-muted-foreground">No accounts in this filter</TableCell></TableRow>}
                {filtered.map((a) => (
                  <TableRow key={a.id} className={a.overLimit ? 'bg-red-50/40 dark:bg-red-950/20' : undefined}>
                    <TableCell>
                      <div className="text-xs font-semibold">{a.name}</div>
                      <div className="font-mono text-[10px] text-muted-foreground">{a.code} · terms {a.invoiceDueDays}d{a.cassAgent ? ' · CASS' : ''}</div>
                    </TableCell>
                    <TableCell className="text-xs">{a.type}</TableCell>
                    <TableCell className="text-right text-xs font-semibold">
                      {editing === a.id ? (
                        <Input value={editValue} onChange={(e) => setEditValue(e.target.value)} className="h-7 w-28 font-mono text-xs" inputMode="decimal" autoFocus />
                      ) : (
                        fmtMoney(a.creditLimit, a.currency)
                      )}
                    </TableCell>
                    <TableCell className="text-right text-xs">{fmtMoney(a.nonCassOpen)}</TableCell>
                    <TableCell className="text-right text-xs">{fmtMoney(a.generalOpen)}</TableCell>
                    <TableCell className="text-right text-xs font-semibold">{fmtMoney(a.exposure)}</TableCell>
                    <TableCell>
                      <div className="flex items-center gap-2">
                        <div className="h-2 w-20 overflow-hidden rounded-full bg-muted">
                          <div className={`h-full rounded-full ${a.utilizationPct === null ? 'bg-muted-foreground/40' : a.overLimit ? 'bg-red-500' : a.utilizationPct > 80 ? 'bg-amber-500' : 'bg-emerald-500'}`}
                            style={{ width: `${Math.min(100, a.utilizationPct ?? 0)}%` }} />
                        </div>
                        <span className="font-mono text-[11px]">{a.utilizationPct === null ? 'n/a' : `${a.utilizationPct}%`}</span>
                      </div>
                    </TableCell>
                    <TableCell className={`text-right text-xs font-semibold ${a.remaining < 0 ? 'text-red-600' : a.remaining < a.creditLimit * 0.2 && a.creditLimit > 0 ? 'text-amber-600' : 'text-emerald-700'}`}>
                      {fmtMoney(a.remaining)}
                    </TableCell>
                    <TableCell>
                      {a.overLimit ? <TagBadge label="OVER LIMIT" /> : a.creditLimit === 0 ? <TagBadge label="NO LIMIT" /> : a.utilizationPct !== null && a.utilizationPct > 80 ? <TagBadge label="WATCH" /> : <TagBadge label="OK" />}
                    </TableCell>
                    {canEdit && (
                      <TableCell className="text-right">
                        {editing === a.id ? (
                          <div className="flex items-center justify-end gap-1">
                            <Button size="sm" className="h-7 text-xs" disabled={busy || editValue === ''} onClick={() => saveLimit(a)}>Save</Button>
                            <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => setEditing(null)}>Cancel</Button>
                          </div>
                        ) : (
                          <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => { setEditing(a.id); setEditValue(String(a.creditLimit || '')) }}>Set limit</Button>
                        )}
                      </TableCell>
                    )}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>

      <p className="flex items-start gap-1.5 text-[11px] text-muted-foreground">
        <Gauge className="mt-0.5 h-3.5 w-3.5 shrink-0" />
        Exposure = OPEN + OVERDUE non-CASS invoices + OPEN general invoices. A red account must settle (see Cash Receiving) before new credit business — the acceptance desk checks this screen before uplift.
        {!canEdit && ' Limit edits require the billing.manage permission.'}
      </p>
    </div>
  )
}
