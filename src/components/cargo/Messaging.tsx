'use client'

import { useCallback, useEffect, useState } from 'react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Textarea } from '@/components/ui/textarea'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useToast } from '@/hooks/use-toast'
import { RefreshCw, Inbox, Send, Mail } from 'lucide-react'
import { TagBadge } from './shared'
import { fmtDate, api, type DemoUser } from './client-api'

interface MessageLog {
  id: string
  direction: string
  messageType: string
  standard: string
  channel: string
  reference: string | null
  status: string
  content: string
  error: string | null
  createdAt: string
}
interface Notification { id: string; to: string; subject: string; body: string; status: string; templateCode: string | null; createdAt: string }
interface Template { id: string; code: string; subject: string; active: boolean }

export function Messaging({ user, refreshToken }: { user: DemoUser; refreshToken: number }) {
  const { toast } = useToast()
  const [messages, setMessages] = useState<MessageLog[]>([])
  const [notifications, setNotifications] = useState<Notification[]>([])
  const [templates, setTemplates] = useState<Template[]>([])
  const [dirFilter, setDirFilter] = useState('all')
  const [typeFilter, setTypeFilter] = useState('all')
  const [selected, setSelected] = useState<MessageLog | null>(null)
  const [inboundText, setInboundText] = useState(`FSU
1SQX SQX LHEXXCA
2FSU/RCS
3RCS/45600122 LHE/010930/
5WT/12P/480K`)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    try {
      const qs = new URLSearchParams()
      if (dirFilter !== 'all') qs.set('direction', dirFilter)
      if (typeFilter !== 'all') qs.set('messageType', typeFilter)
      const r = await api<{ messages: MessageLog[]; notifications: Notification[]; templates: Template[] }>(`/api/messages?${qs}`)
      setMessages(r.messages)
      setNotifications(r.notifications)
      setTemplates(r.templates)
    } catch (e) {
      toast({ title: 'Load failed', description: (e as Error).message, variant: 'destructive' })
    }
  }, [dirFilter, typeFilter, toast])

  useEffect(() => {
    load()
  }, [load, refreshToken])

  const sendInbound = async () => {
    setBusy(true)
    try {
      const r = await api<{ messageType: string; schedulesCreated?: number; awbFound?: boolean; recognizedStatus?: string; parseErrors?: string[] }>('/api/messages', {
        method: 'POST',
        body: { content: inboundText },
        user,
      })
      toast({ title: `Inbound ${r.messageType} processed`, description: r.parseErrors?.length ? `Errors: ${r.parseErrors[0]}` : 'Switchboard routed the message' })
      load()
    } catch (e) {
      toast({ title: 'Failed', description: (e as Error).message, variant: 'destructive' })
    } finally {
      setBusy(false)
    }
  }

  return (
    <Tabs defaultValue="log" className="space-y-4">
      <div className="flex items-center justify-between">
        <TabsList>
          <TabsTrigger value="log"><Send className="h-3.5 w-3.5 mr-1" /> C-IMP Log</TabsTrigger>
          <TabsTrigger value="inbound"><Inbox className="h-3.5 w-3.5 mr-1" /> Inbound Simulator</TabsTrigger>
          <TabsTrigger value="email"><Mail className="h-3.5 w-3.5 mr-1" /> Email Outbox</TabsTrigger>
        </TabsList>
        <Button variant="outline" size="icon" onClick={() => load()}><RefreshCw className="h-4 w-4" /></Button>
      </div>

      <TabsContent value="log" className="space-y-3">
        <div className="flex gap-2">
          <Select value={dirFilter} onValueChange={setDirFilter}>
            <SelectTrigger className="w-36"><SelectValue /></SelectTrigger>
            <SelectContent><SelectItem value="all">Both directions</SelectItem><SelectItem value="OUT">Outbound</SelectItem><SelectItem value="IN">Inbound</SelectItem></SelectContent>
          </Select>
          <Select value={typeFilter} onValueChange={setTypeFilter}>
            <SelectTrigger className="w-36"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All types</SelectItem>
              {['FSU', 'FWB', 'FHL', 'FFR', 'FMA', 'SSM', 'ASM', 'UNPARSED'].map((t) => <SelectItem key={t} value={t}>{t}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        <Card>
          <CardContent className="p-0">
            <div className="max-h-[60vh] overflow-auto scroll-thin">
              <Table>
                <TableHeader className="sticky top-0 bg-card z-10">
                  <TableRow><TableHead>Dir</TableHead><TableHead>Type</TableHead><TableHead>Reference</TableHead><TableHead>Status</TableHead><TableHead>Time</TableHead><TableHead className="text-right">Content</TableHead></TableRow>
                </TableHeader>
                <TableBody>
                  {messages.length === 0 && <TableRow><TableCell colSpan={6} className="text-center py-8 text-muted-foreground">No messages</TableCell></TableRow>}
                  {messages.map((m) => (
                    <TableRow key={m.id} className="cursor-pointer" onClick={() => setSelected(m)}>
                      <TableCell><TagBadge label={m.direction === 'OUT' ? 'SENT' : 'RECEIVED'} text={m.direction} /></TableCell>
                      <TableCell className="font-mono text-xs font-semibold">{m.messageType}<div className="text-[10px] text-muted-foreground">{m.standard}</div></TableCell>
                      <TableCell className="font-mono text-xs">{m.reference ?? '-'}</TableCell>
                      <TableCell><TagBadge label={m.status} />{m.error && <div className="text-[10px] text-red-600 max-w-40 truncate" title={m.error}>{m.error}</div>}</TableCell>
                      <TableCell className="text-[11px] text-muted-foreground">{fmtDate(m.createdAt)}</TableCell>
                      <TableCell className="text-right text-[11px] text-muted-foreground">{m.content.length} chars</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </CardContent>
        </Card>

        <Dialog open={!!selected} onOpenChange={(o) => !o && setSelected(null)}>
          <DialogContent className="max-w-xl">
            {selected && (
              <>
                <DialogHeader>
                  <DialogTitle className="font-mono text-sm">{selected.direction} · {selected.messageType} · {selected.reference ?? '-'}</DialogTitle>
                </DialogHeader>
                <div className="rounded-md border bg-secondary/40 p-3 teletext max-h-96 overflow-auto scroll-thin">{selected.content}</div>
              </>
            )}
          </DialogContent>
        </Dialog>
      </TabsContent>

      <TabsContent value="inbound" className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-sm">Simulate inbound SITA Type-B message</CardTitle></CardHeader>
          <CardContent className="space-y-3">
            <p className="text-xs text-muted-foreground">Paste an FSU, FWB, FHL, SSM or ASM message. The switchboard detects the type and routes it (SSM/ASM ingest schedules, FSU references AWBs).</p>
            <Textarea value={inboundText} onChange={(e) => setInboundText(e.target.value)} className="font-mono text-xs h-56" />
            <Button onClick={sendInbound} disabled={busy}>Process inbound message</Button>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-sm">Notification templates</CardTitle></CardHeader>
          <CardContent className="space-y-1.5">
            {templates.map((t) => (
              <div key={t.id} className="flex items-center justify-between rounded-md border px-2 py-1.5 text-xs">
                <span className="font-mono">{t.code}</span>
                <span className="text-muted-foreground truncate max-w-56">{t.subject}</span>
                <TagBadge label={t.active ? 'CONFIRMED' : 'CANCELLED'} text={t.active ? 'active' : 'off'} />
              </div>
            ))}
          </CardContent>
        </Card>
      </TabsContent>

      <TabsContent value="email">
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-sm">Email outbox (SMTP worker hook)</CardTitle></CardHeader>
          <CardContent className="p-0">
            <div className="max-h-[60vh] overflow-auto scroll-thin">
              <Table>
                <TableHeader className="sticky top-0 bg-card z-10"><TableRow><TableHead>To</TableHead><TableHead>Subject</TableHead><TableHead>Template</TableHead><TableHead>Status</TableHead><TableHead>Time</TableHead></TableRow></TableHeader>
                <TableBody>
                  {notifications.map((n) => (
                    <TableRow key={n.id}>
                      <TableCell className="text-xs">{n.to}</TableCell>
                      <TableCell className="text-xs">{n.subject}</TableCell>
                      <TableCell className="font-mono text-[10px] text-muted-foreground">{n.templateCode ?? '-'}</TableCell>
                      <TableCell><TagBadge label={n.status} /></TableCell>
                      <TableCell className="text-[11px] text-muted-foreground">{fmtDate(n.createdAt)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </CardContent>
        </Card>
      </TabsContent>
    </Tabs>
  )
}
