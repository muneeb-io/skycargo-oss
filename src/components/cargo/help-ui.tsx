'use client'

// Shared lock + help UI pieces used across modules.
import { useCallback, useEffect, useState } from 'react'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Button } from '@/components/ui/button'
import { CircleAlert, HelpCircle, LockKeyhole, PencilLine, ShieldX } from 'lucide-react'
import type { LockHolder, LockState } from './useEditLock'

/** Green banner while YOU hold the edit lock. */
export function LockHeldBanner({ until }: { until?: string }) {
  return (
    <Alert className="border-emerald-300 bg-emerald-50 py-2">
      <LockKeyhole className="h-4 w-4 text-emerald-700" />
      <AlertTitle className="text-sm text-emerald-900">Edit lock is yours</AlertTitle>
      <AlertDescription className="text-xs text-emerald-800">
        Nobody else can edit this record while you work. Keep-alive every 20s; the lock frees itself 90s after you leave.{until ? ` Valid until ${new Date(until).toLocaleTimeString()}.` : ''}
      </AlertDescription>
    </Alert>
  )
}

/** Red banner when someone else holds it · names holder + station. */
export function LockConflictBanner({ holder, isAdmin, onForceRelease }: { holder: LockHolder | null; isAdmin?: boolean; onForceRelease?: () => void }) {
  if (!holder) return null
  const who = holder.lockedByName && holder.lockedByName !== holder.lockedBy ? `${holder.lockedByName} (${holder.lockedBy})` : holder.lockedBy
  return (
    <Alert className="border-red-300 bg-red-50 py-2">
      <ShieldX className="h-4 w-4 text-red-700" />
      <AlertTitle className="text-sm text-red-900">Read-only · record is locked by another user</AlertTitle>
      <AlertDescription className="flex flex-wrap items-center gap-2 text-xs text-red-800">
        <span>
          <b>{who}</b>{holder.station ? ` · station ${holder.station}` : ''} is editing right now. Wait for them to finish
          (auto-release after 90s idle) or ask a supervisor to take over.
        </span>
        {isAdmin && onForceRelease && (
          <Button size="sm" variant="outline" className="h-6 border-red-300 text-red-800 hover:bg-red-100" onClick={onForceRelease}>
            Force release (admin)
          </Button>
        )}
      </AlertDescription>
    </Alert>
  )
}

/** Amber banner when the heartbeat found the lock gone (410). */
export function LockLostBanner() {
  return (
    <Alert className="border-amber-300 bg-amber-50 py-2">
      <CircleAlert className="h-4 w-4 text-amber-700" />
      <AlertTitle className="text-sm text-amber-900">Edit lock lost</AlertTitle>
      <AlertDescription className="text-xs text-amber-800">
        Your lock expired or was taken over. Save your changes elsewhere, then re-click Edit to acquire the lock again.
      </AlertDescription>
    </Alert>
  )
}

export interface HelpTopicShape {
  title: string
  purpose: string
  flow: Array<{ step: string; text: string }>
  fields: Array<{ name: string; guidance: string }>
  tips: string[]
}

/**
 * Floating help · "?" button + F1 shortcut. Shows purpose, the
 * step-by-step flow, field-by-field guidance and tips for ONE module.
 *
 * PERF (fast loading): the ~48 KB help corpus is NOT part of the initial
 * bundle any more — it is dynamically imported, once, when the button
 * checks whether the current page has a topic (and cached afterwards).
 * Button visibility and dialog content are exactly as before.
 */
export function HelpButton({ topicId }: { topicId: string }) {
  const [open, setOpen] = useState(false)
  const [topic, setTopic] = useState<HelpTopicShape | null>(null)
  const [hasTopic, setHasTopic] = useState(false)

  const loadTopic = useCallback(() => {
    void import('@/lib/cargo/help-content')
      .then((m) => setTopic(m.HELP_CONTENT[topicId] ?? null))
      .catch(() => {})
  }, [topicId])

  // visibility check · same rule as before (button hidden without a topic)
  useEffect(() => {
    let disposed = false
    void import('@/lib/cargo/help-content')
      .then((m) => { if (!disposed) setHasTopic(m.helpTopicIds().includes(topicId)) })
      .catch(() => {})
    return () => { disposed = true }
  }, [topicId])

  // pre-load the content the moment the page is known to have help, so the
  // F1 shortcut opens the dialog instantly instead of waiting a round-trip
  useEffect(() => {
    if (hasTopic) loadTopic()
  }, [hasTopic, loadTopic])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'F1' && topic) {
        e.preventDefault()
        setOpen((o) => !o)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [topic])

  if (!topic) return null

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline" size="sm" className="gap-1.5 text-xs" title={`Help: ${topic.title} (F1)`}>
          <HelpCircle className="h-3.5 w-3.5" /> Help
        </Button>
      </DialogTrigger>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto scroll-thin">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><PencilLine className="h-4 w-4 text-primary" /> {topic.title}</DialogTitle>
          <DialogDescription>{topic.purpose}</DialogDescription>
        </DialogHeader>
        <Tabs defaultValue="flow">
          <TabsList>
            <TabsTrigger value="flow">Flow</TabsTrigger>
            <TabsTrigger value="fields">Fields</TabsTrigger>
            <TabsTrigger value="tips">Tips</TabsTrigger>
          </TabsList>
          <TabsContent value="flow" className="space-y-2">
            {topic.flow.map((s) => (
              <div key={s.step} className="flex gap-2.5 rounded-md border p-2.5 text-sm">
                <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-primary text-[10px] font-bold text-primary-foreground">{s.step}</span>
                <p>{s.text}</p>
              </div>
            ))}
          </TabsContent>
          <TabsContent value="fields" className="space-y-2">
            {topic.fields.map((f) => (
              <div key={f.name} className="rounded-md border p-2.5 text-sm">
                <p className="font-mono text-xs font-semibold text-primary">{f.name}</p>
                <p className="text-muted-foreground">{f.guidance}</p>
              </div>
            ))}
          </TabsContent>
          <TabsContent value="tips" className="space-y-2">
            {topic.tips.map((t, i) => (
              <div key={i} className="rounded-md bg-secondary/60 p-2.5 text-sm">💡 {t}</div>
            ))}
            <p className="pt-1 text-[11px] text-muted-foreground">Press F1 on any screen to open its help. Lock rule: one editor per AWB/flight at a time · others see read-only with the holder&apos;s name and station.</p>
          </TabsContent>
        </Tabs>
      </DialogContent>
    </Dialog>
  )
}
