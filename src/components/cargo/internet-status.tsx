'use client'

// ============================================================
// InternetStatus · top-right connectivity light (user spec):
//   green  = good internet
//   amber  = slow internet
//   red    = no internet
//
// Cost: zero extra network traffic for staff — the widget listens
// for real round-trip times reported by the existing presence poll
// (PagePresenceBar). On guest screens / when presence is idle, a
// lightweight self-ping (30s, /api/presence which the service worker
// never caches) measures the true network round trip.
// Offline still renders the cached app shell (service worker); the
// red light explains why data is not refreshing.
// ============================================================
import { useCallback, useEffect, useRef, useState } from 'react'

type Quality = 'good' | 'slow' | 'offline'

// measured round trip beyond this = amber; beyond 2x = also amber but
// the label clarifies. OS-level offline or repeated probe failures = red.
const SLOW_MS = 1200
const PING_EVERY_MS = 30_000
const EVENT_STALE_MS = 45_000 // no poll events for this long -> self-ping
const FAILS_TO_OFFLINE = 2

// shared bus · PagePresenceBar calls this with the measured RTT of its
// existing 10s presence GET — no new requests are generated for staff.
export function reportNetworkProbe(ok: boolean, ms: number) {
  if (typeof window === 'undefined') return
  window.dispatchEvent(new CustomEvent('acms-net', { detail: { ok, ms } }))
}

interface NetDetail { ok: boolean; ms: number }

export function InternetStatus() {
  const [quality, setQuality] = useState<Quality>('good')
  const [rtt, setRtt] = useState<number | null>(null)
  const failsRef = useRef(0)
  const lastEventAt = useRef(0)

  const apply = useCallback((ok: boolean, ms: number) => {
    lastEventAt.current = Date.now()
    if (ok) {
      failsRef.current = 0
      setRtt(Math.round(ms))
      setQuality(ms > SLOW_MS ? 'slow' : 'good')
    } else {
      failsRef.current += 1
      if (!navigator.onLine || failsRef.current >= FAILS_TO_OFFLINE) setQuality('offline')
      else setQuality('slow') // one hiccup = degraded, not dead
    }
  }, [])

  // presence-poll probes + OS online/offline events + initial hints
  useEffect(() => {
    const onProbe = (e: Event) => {
      const d = (e as CustomEvent<NetDetail>).detail
      if (d && typeof d.ms === 'number') apply(d.ok, d.ms)
    }
    const onOffline = () => setQuality('offline')
    const onOnline = () => {
      // OS says we're back — verify with an immediate probe
      failsRef.current = 0
      void probe()
    }
    window.addEventListener('acms-net', onProbe)
    window.addEventListener('offline', onOffline)
    window.addEventListener('online', onOnline)

    // fast initial hint, no request: Network Information API + onLine
    const conn = (navigator as Navigator & { connection?: { rtt?: number; downlink?: number; effectiveType?: string } }).connection
    if (typeof navigator.onLine === 'boolean' && !navigator.onLine) setQuality('offline')
    else if (conn?.rtt != null && (conn.rtt > 800 || conn.effectiveType?.includes('2g'))) setQuality('slow')

    // fallback self-ping for screens with no presence bar (GUEST) or when
    // the poll has been silent — only then do we spend one request
    let dead = false
    let timer: ReturnType<typeof setTimeout>
    async function probe() {
      const t0 = performance.now()
      try {
        // /api/presence is network-only in the service worker: a response
        // of ANY status proves a real round trip (401s still count as up)
        await fetch(`/api/presence?ping=${Date.now()}`, { cache: 'no-store' })
        if (!dead) apply(true, performance.now() - t0)
      } catch {
        if (!dead) apply(false, performance.now() - t0)
      } finally {
        scheduleNext()
      }
    }
    // keep the fallback chain alive, but only FETCH when the shared bus
    // has gone quiet (staff screens with healthy presence never ping)
    function scheduleNext() {
      clearTimeout(timer)
      timer = setTimeout(() => {
        if (dead) return
        if (Date.now() - lastEventAt.current > EVENT_STALE_MS) void probe()
        else scheduleNext()
      }, PING_EVERY_MS)
    }
    scheduleNext()

    return () => {
      dead = true
      clearTimeout(timer)
      window.removeEventListener('acms-net', onProbe)
      window.removeEventListener('offline', onOffline)
      window.removeEventListener('online', onOnline)
    }
  }, [apply])

  const meta = {
    good: {
      cls: 'bg-secondary text-secondary-foreground',
      dot: 'bg-emerald-500',
      pulse: '',
      text: 'Good',
      label: 'Good internet',
    },
    slow: {
      cls: 'bg-amber-50 text-amber-900 ring-1 ring-amber-200',
      dot: 'bg-amber-500',
      pulse: 'animate-pulse',
      text: 'Slow',
      label: 'Slow internet',
    },
    offline: {
      cls: 'bg-red-50 text-red-900 ring-1 ring-red-200',
      dot: 'bg-red-500',
      pulse: '',
      text: 'No internet',
      label: 'No internet · cached data shown',
    },
  }[quality]

  const detail = quality === 'offline'
    ? meta.label
    : `${meta.label}${rtt != null ? ` · ${rtt < 1000 ? `${rtt}ms` : `${(rtt / 1000).toFixed(1)}s`}` : ''}`

  return (
    <span
      data-testid="internet-status"
      title={detail}
      className={`flex items-center gap-1.5 rounded-md px-2 py-1 text-[11px] font-semibold ${meta.cls}`}
    >
      <span className={`h-2 w-2 shrink-0 rounded-full ${meta.dot} ${meta.pulse}`} />
      <span className="hidden sm:inline">{meta.text}</span>
    </span>
  )
}
