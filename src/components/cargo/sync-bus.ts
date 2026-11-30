'use client'

/**
 * GLOBAL DATA-SYNC BUS · fixes "ek jagah kaam hota hai to dusri jagah
 * reflect nahi hota" (a change made in one screen did not show up in
 * another screen or browser tab).
 *
 * Three layers, all feeding the same subscriber set:
 *  1. SAME TAB  · client-api.ts calls publishDataChanged() after every
 *     successful non-GET request (writes, deletes, status changes).
 *  2. SERVICE WORKER · sw.js v3 invalidates its API read-cache the moment
 *     any write passes through and postMessages 'skycargo:invalidate' to
 *     every open tab — covers writes issued by other code paths.
 *  3. CROSS TAB · the SW broadcast + BroadcastChannel 'skycargo-sync'
 *     carries the same event to OTHER browser tabs so a booking created
 *     in tab 1 instantly refreshes the screens in tab 2.
 *
 * The app shell (src/app/page.tsx) subscribes once and bumps its
 * refreshToken — every mounted module re-fetches from the network (the
 * SW cache is already purged, so nothing stale can be served).
 *
 * Deliberately NOT published for ephemeral endpoints (presence, locks,
 * history, prefs) — they fire constantly and would cause refresh storms.
 */

const SYNC_CHANNEL = 'skycargo-sync'
const INVALIDATE = 'skycargo:invalidate'

/** Endpoints whose writes must NOT trigger a global data refresh. */
const NEVER_BROADCAST: readonly string[] = [
  '/api/presence',
  '/api/locks',
  '/api/history',
  '/api/prefs',
]

type Listener = () => void

const subscribers = new Set<Listener>()
let channel: BroadcastChannel | null = null
let swBound = false
let started = false
let flushTimer: ReturnType<typeof setTimeout> | null = null

/** Collapses bursts (write + onChanged + SW echo) into one refresh. */
function scheduleNotify() {
  if (flushTimer) return
  flushTimer = setTimeout(() => {
    flushTimer = null
    for (const cb of subscribers) {
      try { cb() } catch { /* a broken subscriber must not kill the bus */ }
    }
  }, 120)
}

/** Subscribe to global data invalidation. Returns an unsubscribe fn. */
export function onDataInvalidated(cb: Listener): () => void {
  subscribers.add(cb)
  return () => { subscribers.delete(cb) }
}

/**
 * Fire a global invalidation · same-tab subscribers refetch and the event
 * is relayed to other tabs through the BroadcastChannel (the service
 * worker mirrors it independently — the bus deduplicates by debounce).
 * `path` lets callers skip ephemeral endpoints; omit to force publish.
 */
export function publishDataChanged(path?: string) {
  if (path && NEVER_BROADCAST.some((p) => path.startsWith(p))) return
  scheduleNotify()
  try {
    channel?.postMessage({ type: INVALIDATE, ts: Date.now() })
  } catch { /* channel closed — SW broadcast still covers other tabs */ }
}

/** Manually ask the service worker to drop its API read-cache. */
export function purgeApiCache() {
  try {
    navigator.serviceWorker?.controller?.postMessage({ type: 'SKYCARGO_PURGE_API' })
  } catch { /* SW not installed yet — nothing cached either */ }
}

/**
 * Idempotent bus bootstrap · wires the BroadcastChannel and the service
 * worker message listener. Returns a stop() for effect cleanups (though
 * the shell keeps it alive for the whole session).
 */
export function initSyncBus(): () => void {
  if (typeof window === 'undefined') return () => {}
  if (!started) {
    started = true
    try {
      channel = new BroadcastChannel(SYNC_CHANNEL)
      channel.onmessage = (ev: MessageEvent) => {
        if (ev.data?.type === INVALIDATE) scheduleNotify()
      }
    } catch { /* BroadcastChannel unavailable (old browser) — SW path only */ }
    if (navigator.serviceWorker) {
      swBound = true
      navigator.serviceWorker.addEventListener('message', (ev: MessageEvent) => {
        if (ev.data?.type === INVALIDATE) scheduleNotify()
      })
    }
  }
  return () => {
    // keep listeners alive across route changes; only a hard teardown
    // (never used today) closes the channel
    if (channel) { channel.close(); channel = null; started = false; swBound = false }
  }
}
