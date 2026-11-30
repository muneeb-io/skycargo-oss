'use client'

import { useEffect, useMemo, useState } from 'react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { PrintButton } from './PrintDocs'
import { CheckCircle2, ChevronDown, FileWarning, Gavel, Send, ShieldCheck, XCircle } from 'lucide-react'
import { useToast } from '@/hooks/use-toast'
import { api, fmtDate } from './client-api'
import { TagBadge } from './shared'

// ---------------- types ----------------

interface PlaciElement {
  key: string
  label: string
  source: string
  required: boolean
  hint: string
}

interface Program {
  id: string
  code: string
  name: string
  authority: string
  scope: string
  timeline: string
  filingChannel: string
  responseArtefact: string
  destinationCountries: string[]
  elements: PlaciElement[]
}

interface Submission {
  id: string
  program: string
  awbNumber: string
  houseAwbNumber: string | null
  flightNo: string | null
  origin: string
  destination: string
  status: string
  riskLevel: string
  elements: string
  missingElements: string
  response: string | null
  lodgedAt: string | null
  createdAt: string
}

const RISK_STYLES: Record<string, string> = {
  HIGH: 'border-red-300 bg-red-50 text-red-700',
  MEDIUM: 'border-amber-300 bg-amber-50 text-amber-700',
  LOW: 'border-green-300 bg-green-50 text-green-700',
  UNKNOWN: 'border-gray-200 bg-gray-50 text-gray-600',
}

const STATUS_STYLES: Record<string, string> = {
  LODGED: 'bg-cyan-50 text-cyan-700 border-cyan-200',
  ACCEPTED: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  CLEARED: 'bg-green-100 text-green-800 border-green-300',
  RELEASED: 'bg-green-100 text-green-800 border-green-300',
  HOLD: 'bg-red-50 text-red-700 border-red-200',
  DRAFT: 'bg-gray-100 text-gray-600 border-gray-200',
}

function RiskBadge({ level }: { level: string }) {
  return <Badge variant="outline" className={`text-[11px] font-semibold ${RISK_STYLES[level] ?? RISK_STYLES.UNKNOWN}`}>{level}</Badge>
}

function StatusChip({ status }: { status: string }) {
  return <Badge variant="outline" className={`text-[11px] ${STATUS_STYLES[status] ?? 'bg-gray-100 text-gray-700 border-gray-200'}`}>{status}</Badge>
}

// ---------------- component ----------------

export function ComplianceModule({ refreshToken }: { refreshToken: number }) {
  const [programs, setPrograms] = useState<Program[]>([])
  const [subs, setSubs] = useState<Submission[]>([])
  const [stats, setStats] = useState<{ total: number; byRisk: Record<string, number>; byStatus: Record<string, number>; holds: number } | null>(null)
  const [openProgram, setOpenProgram] = useState<string | null>(null)
  const [detail, setDetail] = useState<Submission | null>(null)
  const [lodgeOpen, setLodgeOpen] = useState(false)
  const [awbs, setAwbs] = useState<Array<{ number: string; origin: string; destination: string }>>([])
  const [lodgeAwb, setLodgeAwb] = useState('')
  const [lodgeProgram, setLodgeProgram] = useState('ICS2_EU')
  const [busy, setBusy] = useState(false)
  const { toast } = useToast()

  const load = () => {
    api<{ programs: Program[] }>('/api/placi/programs').then((d) => setPrograms(d.programs)).catch(() => {})
    api<{ submissions: Submission[]; stats: typeof stats }>('/api/placi')
      .then((d) => { setSubs(d.submissions); setStats(d.stats) })
      .catch(() => {})
  }

  useEffect(load, [refreshToken])

  useEffect(() => {
    if (lodgeOpen) {
      api<{ awbs: Array<{ number: string; origin: string; destination: string; status: string }> }>('/api/awb')
        .then((d) => setAwbs(d.awbs.slice(0, 50)))
        .catch(() => {})
    }
  }, [lodgeOpen])

  const lodge = async () => {
    if (!lodgeAwb) {
      toast({ title: 'Select an AWB first', variant: 'destructive' })
      return
    }
    setBusy(true)
    try {
      const res = await api<{ risk: { level: string; reasons: string[] }; missing: string[]; response: Record<string, unknown> }>('/api/placi/submit', { method: 'POST', body: { awbNumber: lodgeAwb, program: lodgeProgram } })
      const decision = String(res.response.decision ?? '')
      toast({
        title: `${lodgeProgram.replace('_', '-')} → ${decision}`,
        description: `Risk ${res.risk.level}${res.missing.length ? ` · missing: ${res.missing.join(', ')}` : ''}`,
        variant: res.missing.length || decision.includes('DO_NOT') ? 'destructive' : 'default',
      })
      setLodgeOpen(false)
      load()
    } catch (e) {
      toast({ title: 'Lodging failed', description: (e as Error).message, variant: 'destructive' })
    } finally {
      setBusy(false)
    }
  }

  const act = async (id: string, action: 'RELEASE' | 'CLEAR' | 'HOLD') => {
    try {
      await api(`/api/placi/${id}`, { method: 'PATCH', body: { action } })
      toast({ title: `Authority decision: ${action}`, description: 'Submission updated + audit trail written' })
      setDetail(null)
      load()
    } catch (e) {
      toast({ title: 'Action failed', description: (e as Error).message, variant: 'destructive' })
    }
  }

  const detailElements = useMemo(() => {
    if (!detail) return []
    try { return Object.entries(JSON.parse(detail.elements) as Record<string, string>) } catch { return [] }
  }, [detail])

  const detailMissing = useMemo(() => {
    if (!detail) return [] as string[]
    try { return JSON.parse(detail.missingElements) as string[] } catch { return [] }
  }, [detail])

  const detailResponse = useMemo(() => {
    if (!detail?.response) return null
    try { return JSON.stringify(JSON.parse(detail.response), null, 2) } catch { return detail.response }
  }, [detail])

  return (
    <div className="space-y-4">
      {/* stats strip */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {[
          { label: 'Submissions', value: stats?.total ?? '-', icon: Gavel },
          { label: 'Customs holds', value: stats?.holds ?? '-', icon: FileWarning },
          { label: 'High risk', value: stats?.byRisk?.HIGH ?? 0, icon: ShieldCheck },
          { label: 'Cleared / released', value: (stats?.byStatus?.CLEARED ?? 0) + (stats?.byStatus?.RELEASED ?? 0), icon: CheckCircle2 },
        ].map((k) => (
          <Card key={k.label} className="p-4">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-xs text-muted-foreground">{k.label}</p>
                <p className="mt-1 text-2xl font-semibold">{k.value}</p>
              </div>
              <k.icon className="h-5 w-5 text-primary/60" />
            </div>
          </Card>
        ))}
      </div>

      {/* programs with element checklists */}
      <div className="grid gap-4 md:grid-cols-2">
        {programs.map((p) => (
          <Card key={p.id}>
            <CardHeader
              className="cursor-pointer pb-2"
              onClick={() => setOpenProgram(openProgram === p.id ? null : p.id)}
            >
              <div className="flex items-center gap-2">
                <Badge variant="outline" className="bg-primary/10 font-mono text-[11px] font-bold">{p.code}</Badge>
                <CardTitle className="text-sm">{p.name}</CardTitle>
                <ChevronDown className={`ml-auto h-4 w-4 text-muted-foreground transition-transform ${openProgram === p.id ? 'rotate-180' : ''}`} />
              </div>
              <p className="text-[11px] text-muted-foreground">{p.authority}</p>
            </CardHeader>
            <CardContent>
              <div className="space-y-1.5 text-[11px]">
                <p><span className="font-semibold">Scope:</span> {p.scope}</p>
                <p><span className="font-semibold">Timeline:</span> {p.timeline}</p>
                <p><span className="font-semibold">Channel:</span> {p.filingChannel}</p>
                <p><span className="font-semibold">Response:</span> {p.responseArtefact}</p>
              </div>
              {openProgram === p.id && (
                <div className="mt-3 rounded-md border">
                  <div className="border-b bg-muted/60 px-3 py-1.5 text-[11px] font-semibold">
                    Required data elements ({p.elements.filter((e) => e.required).length} mandatory · {p.elements.filter((e) => !e.required).length} conditional)
                  </div>
                  <ScrollArea className="max-h-60">
                    <div className="divide-y">
                      {p.elements.map((e) => (
                        <div key={e.key} className="flex items-start gap-2 px-3 py-1.5">
                          {e.required ? <CheckCircle2 className="mt-0.5 h-3 w-3 shrink-0 text-primary" /> : <span className="mt-0.5 h-3 w-3 shrink-0 rounded-full border border-dashed" />}
                          <div className="min-w-0">
                            <p className="text-[11.5px] font-medium">{e.label} {e.required ? '' : <span className="text-[10px] text-muted-foreground">(conditional)</span>}</p>
                            <p className="font-mono text-[10px] text-muted-foreground">{e.key} · source: {e.source}{e.hint ? ` · ${e.hint}` : ''}</p>
                          </div>
                        </div>
                      ))}
                    </div>
                  </ScrollArea>
                </div>
              )}
            </CardContent>
          </Card>
        ))}
      </div>

      {/* submissions */}
      <Card>
        <CardHeader className="flex-row items-center justify-between space-y-0 pb-2">
          <CardTitle className="text-sm">Pre-load submissions</CardTitle>
          <Dialog open={lodgeOpen} onOpenChange={setLodgeOpen}>
            <DialogTrigger asChild>
              <Button size="sm" className="gap-1.5"><Send className="h-3.5 w-3.5" /> Lodge submission</Button>
            </DialogTrigger>
            <DialogContent className="sm:max-w-md">
              <DialogHeader>
                <DialogTitle>Lodge PLACI / ACI submission</DialogTitle>
                <DialogDescription>
                  Elements are composed from the AWB, HAWB and flight data; the risk engine pre-assesses before the authority response.
                </DialogDescription>
              </DialogHeader>
              <div className="space-y-3">
                <div>
                  <p className="mb-1 text-[11px] text-muted-foreground">AWB</p>
                  <Select value={lodgeAwb} onValueChange={setLodgeAwb}>
                    <SelectTrigger className="font-mono text-xs"><SelectValue placeholder="Select AWB" /></SelectTrigger>
                    <SelectContent className="max-h-60">
                      {awbs.map((a) => <SelectItem key={a.number} value={a.number}>{a.number} · {a.origin}-{a.destination}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <p className="mb-1 text-[11px] text-muted-foreground">Program</p>
                  <Select value={lodgeProgram} onValueChange={setLodgeProgram}>
                    <SelectTrigger className="text-xs"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {programs.map((p) => <SelectItem key={p.id} value={p.id}>{p.code} · {p.name.split('-')[1]?.trim() ?? p.name}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
                <Button onClick={lodge} disabled={busy} className="w-full gap-1.5"><Send className="h-4 w-4" /> Lodge &amp; screen</Button>
              </div>
            </DialogContent>
          </Dialog>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="text-[11px]">Program</TableHead>
                <TableHead className="text-[11px]">AWB</TableHead>
                <TableHead className="text-[11px]">Route</TableHead>
                <TableHead className="text-[11px]">Status</TableHead>
                <TableHead className="text-[11px]">Risk</TableHead>
                <TableHead className="text-[11px]">Lodged</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {subs.map((s) => (
                <TableRow key={s.id} className="cursor-pointer" onClick={() => setDetail(s)}>
                  <TableCell className="py-1.5"><Badge variant="outline" className="font-mono text-[10px]">{s.program.replace('_', '-')}</Badge></TableCell>
                  <TableCell className="py-1.5 font-mono text-xs font-semibold">{s.awbNumber}</TableCell>
                  <TableCell className="py-1.5 font-mono text-[11px] text-muted-foreground">{s.origin}-{s.destination}</TableCell>
                  <TableCell className="py-1.5"><StatusChip status={s.status} /></TableCell>
                  <TableCell className="py-1.5"><RiskBadge level={s.riskLevel} /></TableCell>
                  <TableCell className="py-1.5 text-[11px]">{s.lodgedAt ? fmtDate(s.lodgedAt) : '-'}</TableCell>
                </TableRow>
              ))}
              {subs.length === 0 && <TableRow><TableCell colSpan={6} className="py-6 text-center text-xs text-muted-foreground">No submissions yet · lodge one above</TableCell></TableRow>}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      {/* detail dialog */}
      <Dialog open={!!detail} onOpenChange={(open) => !open && setDetail(null)}>
        <DialogContent className="sm:max-w-2xl">
          {detail && (
            <>
              <DialogHeader>
                <DialogTitle className="flex items-center gap-2">
                  <span className="font-mono">{detail.awbNumber}</span>
                  <Badge variant="outline" className="font-mono text-[10px]">{detail.program.replace('_', '-')}</Badge>
                  <StatusChip status={detail.status} />
                  <RiskBadge level={detail.riskLevel} />
                  <span className="ml-auto"><PrintButton kind="filing-receipt" refId={detail.id} compact /></span>
                </DialogTitle>
                <DialogDescription>
                  {detail.origin} → {detail.destination}{detail.flightNo ? ` · ${detail.flightNo}` : ''} · lodged {detail.lodgedAt ? fmtDate(detail.lodgedAt) : '- (incomplete draft)'}
                </DialogDescription>
              </DialogHeader>
              <div className="max-h-[55vh] space-y-3 overflow-y-auto scroll-thin pr-1">
                <div className="rounded-md border">
                  <p className="border-b bg-muted/60 px-3 py-1.5 text-[11px] font-semibold">Lodged elements</p>
                  <div className="grid grid-cols-1 gap-x-4 gap-y-1 p-3 sm:grid-cols-2">
                    {detailElements.map(([k, v]) => (
                      <div key={k} className="flex items-baseline gap-1.5 text-[11px]">
                        <CheckCircle2 className="h-3 w-3 shrink-0 translate-y-0.5 text-green-600" />
                        <span className="font-mono text-[10px] text-muted-foreground">{k}:</span>
                        <span className="truncate" title={v}>{v}</span>
                      </div>
                    ))}
                    {detailMissing.map((m) => (
                      <div key={m} className="flex items-baseline gap-1.5 text-[11px]">
                        <XCircle className="h-3 w-3 shrink-0 translate-y-0.5 text-red-500" />
                        <span className="font-mono text-[10px] text-muted-foreground">{m}:</span>
                        <span className="text-red-600">missing</span>
                      </div>
                    ))}
                  </div>
                </div>
                {detailResponse && (
                  <div className="rounded-md border">
                    <p className="border-b bg-muted/60 px-3 py-1.5 text-[11px] font-semibold">Authority response</p>
                    <pre className="max-h-40 overflow-auto scroll-thin whitespace-pre-wrap p-3 text-[10.5px] leading-relaxed">{detailResponse}</pre>
                  </div>
                )}
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" variant="outline" className="h-8 gap-1" onClick={() => act(detail.id, 'RELEASE')}><CheckCircle2 className="h-3.5 w-3.5" /> Release</Button>
                  <Button size="sm" variant="outline" className="h-8 gap-1" onClick={() => act(detail.id, 'CLEAR')}><ShieldCheck className="h-3.5 w-3.5" /> Clear</Button>
                  <Button size="sm" variant="outline" className="h-8 gap-1 text-red-600 hover:text-red-700" onClick={() => act(detail.id, 'HOLD')}><FileWarning className="h-3.5 w-3.5" /> Hold</Button>
                  <TagBadge label={detail.status} />
                </div>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  )
}
