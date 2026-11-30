'use client'

/**
 * EMAIL NOTIFICATION OUTBOX
 * Shipper/consignee status mails: every FSU event on an AWB with the
 * notification option enabled lands here — queued, sent or failed — with
 * resend / flush / test-send actions for the operator.
 */

import { useCallback, useEffect, useState } from 'react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { useToast } from '@/hooks/use-toast'
import { Mail, MailCheck, MailX, RefreshCw, Send, Zap } from 'lucide-react'
import { api, fmtDate, type DemoUser } from './client-api'
import { StatusBadge } from './shared'

interface MailRow {
  id: string
  to: string
  subject: string
  body: string
  awbNumber: string | null
  recipientType: string
  eventStatus: string | null
  status: string
  sentAt: string | null
  error: string | null
  createdAt: string
}

export function Notifications({ user, refreshToken }: { user: DemoUser; refreshToken: number }) {
  const { toast } = useToast()
  const [mails, setMails] = useState<MailRow[]>([])
  const [summary, setSummary] = useState<Record<string, number>>({})
  const [status, setStatus] = useState('ALL')
  const [recipientType, setRecipientType] = useState('ALL')
  const [q, setQ] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const [expanded, setExpanded] = useState<string | null>(null)

  const load = useCallback(async () => {
    try {
      const res = await api<{ mails: MailRow[]; summary: Record<string, number> }>(
        `/api/notifications?status=${status}&recipientType=${recipientType}${q ? `&q=${encodeURIComponent(q)}` : ''}`,
        { user },
      )
      setMails(res.mails)
      setSummary(res.summary)
    } catch (e) {
      toast({ title: 'Outbox load failed', description: (e as Error).message, variant: 'destructive' })
    }
  }, [status, recipientType, q, user, toast])

  useEffect(() => { void load() }, [load, refreshToken])

  const act = async (action: 'resend' | 'send-all' | 'send-test', extra: Record<string, unknown> = {}) => {
    setBusy(action)
    try {
      const res = await api<{ result?: { status: string }; sent?: number; flushed?: number }>('/api/notifications', {
        method: 'POST',
        body: { action, ...extra },
        user,
      })
      if (action === 'send-all') toast({ title: 'Queue flushed', description: `${res.sent ?? 0} of ${res.flushed ?? 0} queued mails sent` })
      else toast({ title: 'Mail sent', description: `status: ${res.result?.status ?? 'SENT'}` })
      await load()
    } catch (e) {
      toast({ title: 'Action failed', description: (e as Error).message, variant: 'destructive' })
    } finally { setBusy(null) }
  }

  const statusBadge = (s: string) =>
    s === 'SENT' ? <Badge className="gap-1 bg-emerald-600"><MailCheck className="h-3 w-3" /> SENT</Badge>
      : s === 'QUEUED' ? <Badge variant="outline" className="gap-1 border-amber-300 bg-amber-50 text-amber-800"><Mail className="h-3 w-3" /> QUEUED</Badge>
        : <Badge variant="destructive" className="gap-1"><MailX className="h-3 w-3" /> FAILED</Badge>

  return (
    <div className="space-y-4">
      {/* counters */}
      <Card>
        <CardContent className="flex flex-wrap items-center gap-3 p-3">
          <Badge variant="outline" className="border-sky-300 bg-sky-50 text-sky-800">Total <b>{summary.total ?? 0}</b></Badge>
          <Badge variant="outline" className="border-emerald-300 bg-emerald-50 text-emerald-800">Sent <b>{summary.SENT ?? 0}</b></Badge>
          <Badge variant="outline" className="border-amber-300 bg-amber-50 text-amber-800">Queued <b>{summary.QUEUED ?? 0}</b></Badge>
          <Badge variant="outline" className="border-red-300 bg-red-50 text-red-800">Failed <b>{summary.FAILED ?? 0}</b></Badge>
          <span className="ml-auto flex flex-wrap items-center gap-2">
            <Select value={status} onValueChange={setStatus}>
              <SelectTrigger className="h-8 w-28 text-xs"><SelectValue /></SelectTrigger>
              <SelectContent>{['ALL', 'QUEUED', 'SENT', 'FAILED'].map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}</SelectContent>
            </Select>
            <Select value={recipientType} onValueChange={setRecipientType}>
              <SelectTrigger className="h-8 w-32 text-xs"><SelectValue /></SelectTrigger>
              <SelectContent>{['ALL', 'SHIPPER', 'CONSIGNEE', 'AGENT', 'OTHER'].map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}</SelectContent>
            </Select>
            <Input value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') void load() }} placeholder="Search to / subject / AWB" className="h-8 w-48 text-xs" />
            <Button variant="outline" size="sm" className="h-8" onClick={() => void load()}><RefreshCw className={`h-3.5 w-3.5 ${busy === 'load' ? 'animate-spin' : ''}`} /> Refresh</Button>
            <Button size="sm" className="h-8 gap-1 bg-amber-600 hover:bg-amber-700" onClick={() => void act('send-all')} disabled={busy !== null || (summary.QUEUED ?? 0) === 0}>
              <Zap className="h-3.5 w-3.5" /> Flush queue ({summary.QUEUED ?? 0})
            </Button>
          </span>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="flex items-center gap-2 text-sm"><Mail className="h-4 w-4 text-primary" /> Outbox · shipper / consignee status mails</CardTitle>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>To</TableHead>
                <TableHead>Type</TableHead>
                <TableHead>AWB</TableHead>
                <TableHead>Event</TableHead>
                <TableHead className="min-w-[260px]">Subject</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>When</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {mails.map((m) => (
                <TableRow key={m.id} className="cursor-pointer" onClick={() => setExpanded(expanded === m.id ? null : m.id)}>
                  <TableCell className="font-mono text-xs">{m.to}</TableCell>
                  <TableCell><Badge variant="secondary" className="text-[10px]">{m.recipientType}</Badge></TableCell>
                  <TableCell className="font-mono text-xs">{m.awbNumber ?? '-'}</TableCell>
                  <TableCell>{m.eventStatus ? <StatusBadge status={m.eventStatus} /> : '-'}</TableCell>
                  <TableCell className="max-w-[280px] truncate text-xs" title={m.subject}>{m.subject}</TableCell>
                  <TableCell>{statusBadge(m.status)}</TableCell>
                  <TableCell className="text-xs text-muted-foreground">{fmtDate(m.sentAt ?? m.createdAt)}</TableCell>
                  <TableCell onClick={(e) => e.stopPropagation()}>
                    {m.status !== 'SENT' && (
                      <Button variant="outline" size="sm" className="h-7 text-xs" onClick={() => void act('resend', { id: m.id })} disabled={busy !== null}>
                        <Send className="h-3 w-3" /> Resend
                      </Button>
                    )}
                  </TableCell>
                </TableRow>
              ))}
              {mails.length === 0 && (
                <TableRow><TableCell colSpan={8} className="py-8 text-center text-sm text-muted-foreground">
                  No mails yet — enable “Notify shipper/consignee” on an AWB (AWB &amp; Docs → Edit) and the FSU events will queue here.
                </TableCell></TableRow>
              )}
            </TableBody>
          </Table>
          {expanded && mails.some((m) => m.id === expanded) && (
            <div className="mt-3 rounded-md border bg-muted/30 p-3">
              <Label className="text-[11px] text-muted-foreground">Body · {mails.find((m) => m.id === expanded)?.subject}</Label>
              <pre className="mt-1 max-h-56 overflow-auto whitespace-pre-wrap font-mono text-[11px]">{mails.find((m) => m.id === expanded)?.body}</pre>
              {mails.find((m) => m.id === expanded)?.error && <p className="mt-2 text-[11px] text-destructive">error: {mails.find((m) => m.id === expanded)?.error}</p>}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
