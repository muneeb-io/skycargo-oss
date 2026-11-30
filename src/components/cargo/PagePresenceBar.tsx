'use client'

// ============================================================
// PagePresenceBar · "who is working on this page right now"
//
// The 1000-user requirement in one strip:
//   · green chips  → users currently on THIS page (60s presence TTL)
//   · amber badges → records under edit lock, with the holder's name
//                    (two users editing the same record both see it)
//   · Activity feed → the last 12 changes on this page's entity types
//                     (user, action, record, when) — everyone sees
//                     what update just landed.
// Heartbeats every 15s; snapshot polls every 10s. Guests see nothing
// (presence is authenticated business metadata).
// ============================================================
import { useCallback, useEffect, useRef, useState } from 'react'
import { Activity, Lock, Users } from 'lucide-react'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Button } from '@/components/ui/button'
import { api, type DemoUser } from './client-api'
import { reportNetworkProbe } from './internet-status'

interface PresenceUser { username: string; name: string; role: string; station: string; recordRef: string | null; updatedAt: string }
interface PresenceLock { entityType: string; entityId: string; lockedBy: string; lockedByName: string; station: string; expiresAt: string }
interface PresenceEvent { at: string; user: string; action: string; entity: string; entityId: string | null; detail: string | null }
interface Snapshot { users: PresenceUser[]; locks: PresenceLock[]; recent: PresenceEvent[] }

function ago(iso: string): string {
  const s = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000))
  if (s < 60) return `${s}s ago`
  if (s < 3600) return `${Math.floor(s / 60)}m ago`
  return `${Math.floor(s / 3600)}h ago`
}

export function PagePresenceBar({ pageKey, user }: { pageKey: string; user: DemoUser }) {
  const [snap, setSnap] = useState<Snapshot>({ users: [], locks: [], recent: [] })
  const [openFeed, setOpenFeed] = useState(false)
  const pageRef = useRef(pageKey)
  // sync the latest pageKey into the ref from an effect (React rule: no ref
  // writes during render — the poll/heartbeat callbacks read this ref)
  useEffect(() => {
    pageRef.current = pageKey
  }, [pageKey])

  const refresh = useCallback(async () => {
    if (user.role === 'GUEST') return
    // the header internet light reads these real measured RTTs —
    // this poll is the only network traffic the light costs
    const t0 = performance.now()
    try {
      const data = await api<Snapshot>(`/api/presence?page=${encodeURIComponent(pageRef.current)}`)
      reportNetworkProbe(true, performance.now() - t0)
      setSnap({ users: data.users ?? [], locks: data.locks ?? [], recent: data.recent ?? [] })
    } catch {
      reportNetworkProbe(false, performance.now() - t0)
      // transient (rate limit / restart) — keep last snapshot
    }
  }, [user.role])

  useEffect(() => {
    if (user.role === 'GUEST') return
    // immediate heartbeat + poll cycles
    const beat = () => api('/api/presence', { method: 'POST', body: { pageKey: pageRef.current } }).catch(() => undefined)
    beat()
    // first snapshot runs in a macrotask so the effect body itself never
    // setState()s synchronously (react-hooks/set-state-in-effect)
    const first = setTimeout(() => void refresh(), 0)
    const beatTimer = setInterval(beat, 15_000)
    const pollTimer = setInterval(refresh, 10_000)
    return () => {
      clearTimeout(first)
      clearInterval(beatTimer)
      clearInterval(pollTimer)
    }
  }, [refresh, user.role, pageKey])

  if (user.role === 'GUEST') return null

  const others = snap.users.filter((u) => u.username !== user.username)
  const editingLocks = snap.locks.filter((l) => l.lockedBy !== user.username)

  return (
    <div className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-lg border bg-card px-3 py-1.5">
      <span className="inline-flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
        <Users className="h-3 w-3" /> On this screen
      </span>
      {/* self chip (always) + other users */}
      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[10.5px] font-medium text-emerald-800 ring-1 ring-emerald-200">
        <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" /> You · {user.station}
      </span>
      {others.slice(0, 6).map((u) => (
        <span key={u.username} className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[10.5px] font-medium text-emerald-800 ring-1 ring-emerald-200">
          <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
          {u.name || u.username} · {u.station}
          {u.recordRef && <span className="font-mono text-[9.5px] text-emerald-600">({u.recordRef})</span>}
        </span>
      ))}
      {others.length > 6 && <span className="text-[10.5px] text-muted-foreground">+{others.length - 6} more</span>}
      {others.length === 0 && <span className="text-[10.5px] text-muted-foreground">no one else right now</span>}

      {/* live edit-lock badges: two users on the same record both see this */}
      {editingLocks.slice(0, 3).map((l) => (
        <span key={`${l.entityType}-${l.entityId}`} className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-[10.5px] font-medium text-amber-900 ring-1 ring-amber-200">
          <Lock className="h-2.5 w-2.5" /> {l.lockedByName || l.lockedBy} editing {l.entityType} {l.entityId}
        </span>
      ))}

      {/* update feed */}
      <Popover open={openFeed} onOpenChange={setOpenFeed}>
        <PopoverTrigger asChild>
          <Button variant="ghost" size="sm" className="ml-auto h-6 gap-1 px-2 text-[10.5px] text-muted-foreground">
            <Activity className="h-3 w-3" /> Activity {snap.recent.length > 0 && `(${snap.recent.length})`}
          </Button>
        </PopoverTrigger>
        <PopoverContent align="end" className="w-96">
          <p className="mb-2 text-xs font-semibold">Recent updates on this screen</p>
          {snap.recent.length === 0 && <p className="py-3 text-center text-[11px] text-muted-foreground">No changes recorded yet on this page.</p>}
          <div className="max-h-64 space-y-1.5 overflow-y-auto scroll-thin">
            {snap.recent.map((e, i) => (
              <div key={`${e.at}-${i}`} className="rounded border px-2 py-1.5 text-[11px]">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-[10px] font-semibold text-foreground">{e.action}</span>
                  <span className="text-[10px] text-muted-foreground">{ago(e.at)}</span>
                </div>
                <p className="text-[10.5px] text-muted-foreground">
                  by <span className="font-medium text-foreground">{e.user}</span>
                  {e.entityId ? <> · <span className="font-mono">{e.entityId}</span></> : null}
                </p>
                {e.detail && <p className="mt-0.5 line-clamp-2 text-[10px] text-muted-foreground">{e.detail}</p>}
              </div>
            ))}
          </div>
          <p className="mt-2 border-t pt-1.5 text-[10px] text-muted-foreground">Live awareness: edits lock records (90s TTL) · everyone on the screen sees the same feed.</p>
        </PopoverContent>
      </Popover>
    </div>
  )
}
