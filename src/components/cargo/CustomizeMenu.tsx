'use client'

// ============================================================
// CustomizeMenu · the per-page customization popover
//   · column show/hide          (Record List panes)
//   · Set Default Value         → auto-fill on new records
//   · Set Default Queries       → pre-filled query fields
//   · Delete Confirmation Switch (right-click toggle)
//   · Quick Links               → favourite screens (menu screen)
// Everything persists per (user, page) via /api/preferences.
// ============================================================
import { useMemo, useState } from 'react'
import { SlidersHorizontal, RotateCcw, Plus, X } from 'lucide-react'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { Label } from '@/components/ui/label'
import { useToast } from '@/hooks/use-toast'
import { usePagePrefs } from './usePagePrefs'
import { MODULE_ACCESS } from '@/lib/cargo/constants'
import type { PagePrefs } from '@/lib/cargo/prefs'

const DENSITIES: Array<{ id: PagePrefs['density']; label: string }> = [
  { id: 'compact', label: 'Compact' },
  { id: 'normal', label: 'Normal' },
  { id: 'comfortable', label: 'Comfortable' },
]

const MODULE_LABELS: Record<string, string> = {
  dashboard: 'Dashboard', tracking: 'Live Tracking', bookings: 'Bookings', awb: 'AWB & Docs',
  acceptance: 'Export Acceptance', stock: 'AWB Stock', flights: 'Flights', aircraft: 'Aircraft Profiling',
  ops: 'Terminal Ops', ulds: 'ULD Fleet', 'uld-assignment': 'ULD Assignment', rates: 'Rates',
  billing: 'Billing & ICH', compliance: 'PLACI / ACI', messaging: 'Messaging', reports: 'Reports', admin: 'Admin',
}

function KvEditor({ title, rows, onChange }: { title: string; rows: Record<string, string>; onChange: (next: Record<string, string>) => void }) {
  const [k, setK] = useState('')
  const [v, setV] = useState('')
  const entries = Object.entries(rows)
  return (
    <div className="space-y-1.5">
      <Label className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">{title}</Label>
      {entries.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {entries.map(([key, value]) => (
            <span key={key} className="inline-flex items-center gap-1 rounded bg-secondary px-1.5 py-0.5 text-[10.5px] font-mono">
              {key}={value}
              <button onClick={() => onChange(Object.fromEntries(entries.filter(([kk]) => kk !== key)))} className="text-muted-foreground hover:text-destructive"><X className="h-3 w-3" /></button>
            </span>
          ))}
        </div>
      )}
      <div className="flex gap-1">
        <Input value={k} onChange={(e) => setK(e.target.value)} placeholder="field" className="h-7 w-24 text-[11px]" maxLength={40} />
        <Input value={v} onChange={(e) => setV(e.target.value)} placeholder="value" className="h-7 flex-1 text-[11px]" maxLength={120} />
        <Button size="sm" variant="outline" className="h-7 px-2"
          onClick={() => { if (k.trim() && v.trim()) { onChange({ ...rows, [k.trim().replace(/[^A-Za-z0-9_]/g, '')]: v.trim() }); setK(''); setV('') } }}>
          <Plus className="h-3 w-3" />
        </Button>
      </div>
    </div>
  )
}

export function CustomizeMenu({ pageKey, label }: { pageKey: string; label?: string }) {
  const { prefs, save, reset } = usePagePrefs(pageKey)
  const { toast } = useToast()
  const [open, setOpen] = useState(false)
  const moduleIds = useMemo(() => Object.keys(MODULE_ACCESS), [])

  const toggleQuickLink = (id: string) => {
    const next = prefs.quickLinks.includes(id) ? prefs.quickLinks.filter((q) => q !== id) : [...prefs.quickLinks, id].slice(0, 12)
    save({ quickLinks: next })
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="outline" size="sm" className="h-8 gap-1.5 text-xs" title={`Customize the ${label ?? pageKey} screen (saved for your login)`}>
          <SlidersHorizontal className="h-3.5 w-3.5" /> Customize
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 space-y-4">
        <div>
          <p className="text-xs font-semibold">Customize · {label ?? pageKey}</p>
          <p className="text-[10.5px] text-muted-foreground">Saved for your login · personal defaults &amp; quick links</p>
        </div>

        {/* density */}
        <div className="space-y-1.5">
          <Label className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Screen density</Label>
          <div className="grid grid-cols-3 gap-1">
            {DENSITIES.map((d) => (
              <button key={d.id} onClick={() => save({ density: d.id })}
                className={`rounded border px-2 py-1 text-[11px] transition-colors ${prefs.density === d.id ? 'border-primary bg-primary/10 font-semibold text-primary' : 'hover:bg-muted'}`}>
                {d.label}
              </button>
            ))}
          </div>
        </div>

        {/* delete confirmation switch */}
        <div className="flex items-center justify-between">
          <div>
            <Label className="text-xs">Delete confirmation</Label>
            <p className="text-[10px] text-muted-foreground">Ask before deleting records on this screen</p>
          </div>
          <Switch checked={prefs.deleteConfirm} onCheckedChange={(v) => save({ deleteConfirm: v })} />
        </div>

        {/* quick links (sidebar menu shortcuts) */}
        <div className="space-y-1.5">
          <Label className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Quick links (sidebar pins)</Label>
          <div className="flex flex-wrap gap-1">
            {moduleIds.map((id) => (
              <button key={id} onClick={() => toggleQuickLink(id)}
                className={`rounded-full border px-2 py-0.5 text-[10.5px] transition-colors ${prefs.quickLinks.includes(id) ? 'border-primary bg-primary/10 font-semibold text-primary' : 'text-muted-foreground hover:bg-muted'}`}>
                {MODULE_LABELS[id] ?? id}
              </button>
            ))}
          </div>
        </div>

        <KvEditor title="Default query values (pre-filled search)" rows={prefs.defaultQuery} onChange={(defaultQuery) => save({ defaultQuery })} />
        <KvEditor title="Default values for new records" rows={prefs.defaultValues} onChange={(defaultValues) => save({ defaultValues })} />

        <div className="flex items-center justify-between border-t pt-3">
          <Button variant="ghost" size="sm" className="h-7 text-[11px] text-destructive"
            onClick={async () => { await reset(); toast({ title: 'Customization reset', description: `Defaults restored for ${label ?? pageKey}` }) }}>
            <RotateCcw className="h-3 w-3 mr-1" /> Reset to defaults
          </Button>
          <span className="text-[10px] text-muted-foreground">auto-saved</span>
        </div>
      </PopoverContent>
    </Popover>
  )
}
