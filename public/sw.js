/* ============================================================
   SkyCargo OSS · service worker — the slow-network performance
   layer ("slow internet per bhi fast load ho, jaise local server").

   Strategies:
   · /_next/static/*, /fonts/*, /logo.svg  -> cache-first  (immutable
     hashed build assets: served from disk, zero network on repeats)
   · page navigations                      -> stale-while-revalidate:
     the cached app shell paints INSTANTLY, the fresh copy downloads
     in the background for the next visit
   · /api/* GET (data reads)               -> stale-while-revalidate
     with a 15s freshness window: repeat views render from cache at
     disk speed (perceived local-server latency) while the network
     copy silently replaces it; past the window we wait for fresh
     data like normal. v2: this is the big slow-3G win — previously
     every module open waited a full round trip before painting.
   · /api/presence, /api/locks, /api/auth/*   -> network-only: ephemeral
     who-is-editing state and the signed-in identity / password policy
     must never be served from disk
   · non-GET is NEVER cached — bookings, locks, presence and every
     write must always reach the server for real. v3 SYNC FIX: the
     instant a write passes through, the whole API read-cache is
     invalidated and every open tab is broadcast an invalidation
     event — this was the user-reported "ek jagah kaam hota hai to
     dusri jagah reflect nahi hota": a 15s-fresh cached GET used to
     serve pre-write data right after a successful write.

   Bump VERSION to discard every cache on the next activation.
   ============================================================ */

const VERSION = 'skycargo-v4'
const STATIC_CACHE = `${VERSION}-static`
const PAGE_CACHE = `${VERSION}-pages`
const API_CACHE = `${VERSION}-api`
const API_CACHE_LIMIT = 300
// how long a cached API GET may be served instantly (ms) before we
// wait for the network again. Short enough that ops data (bookings,
// flight status, AWB states) stays trustworthy; long enough that
// back-to-back screen opens on a slow link paint instantly.
const API_FRESH_MS = 15_000
// endpoints whose GET responses are ephemeral state — never cached
// (auth endpoints included: the signed session user and the admin-tuned
// password policy must always be read live, never from a disk cache)
const API_NEVER_CACHE = ['/api/presence', '/api/locks', '/api/auth/']
// endpoints whose WRITES must NOT trigger a global cache purge +
// invalidation broadcast: constant heartbeats (presence every 15s, lock
// renewals, screen-history and preference saves) would otherwise defeat
// the 15s freshness window entirely. Must mirror the client bus list in
// src/components/cargo/sync-bus.ts.
const WRITE_NEVER_INVALIDATE = ['/api/presence', '/api/locks', '/api/history', '/api/prefs']

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    // warm the app shell so the very first offline visit still opens
    try {
      const cache = await caches.open(PAGE_CACHE)
      await cache.addAll([new Request('/', { cache: 'reload' })])
    } catch (_) { /* first paint will populate it anyway */ }
    await self.skipWaiting()
  })())
})

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const names = await caches.keys()
    await Promise.all(
      names.filter((n) => !n.startsWith(VERSION)).map((n) => caches.delete(n)),
    )
    await self.clients.claim()
  })())
})

async function trimCache(cacheName, maxEntries) {
  const cache = await caches.open(cacheName)
  const keys = await cache.keys()
  if (keys.length > maxEntries) {
    await Promise.all(keys.slice(0, keys.length - maxEntries).map((k) => cache.delete(k)))
  }
}

/* immutable assets: disk-speed responses, network only on first ever load */
async function cacheFirst(req, cacheName) {
  const cache = await caches.open(cacheName)
  const hit = await cache.match(req)
  if (hit) return hit
  try {
    const res = await fetch(req)
    if (res && res.ok) cache.put(req, res.clone())
    return res
  } catch (err) {
    return new Response('', { status: 504, statusText: 'Offline' })
  }
}

/* app shell: instant paint from cache, fresh copy fetched behind it */
async function staleWhileRevalidate(req, cacheName) {
  const cache = await caches.open(cacheName)
  const hit = await cache.match(req)
  const network = fetch(req)
    .then((res) => {
      if (res && res.ok) cache.put(req, res.clone())
      return res
    })
    .catch(() => null)
  if (hit) return hit // instant paint; `network` keeps updating the cache
  const res = await network
  if (res) return res
  const shell = await cache.match('/')
  if (shell) return shell
  return new Response('Offline', { status: 503, headers: { 'Content-Type': 'text/plain' } })
}

/* API reads (data): instant paint from cache within the freshness
 * window, fresh copy fetched behind it; past the window we wait for
 * the network so ops screens never show long-stale data. */
function cacheAge(hit) {
  if (!hit) return Infinity
  const ts = Number(hit.headers.get('x-sw-date') || 0)
  return ts ? Date.now() - ts : Infinity
}
function stamp(res) {
  const copy = new Response(res.clone().body, {
    status: res.status,
    statusText: res.statusText,
    headers: new Headers(res.headers),
  })
  copy.headers.set('x-sw-date', String(Date.now()))
  return copy
}

async function apiStaleWhileRevalidate(event, req, cacheName) {
  const cache = await caches.open(cacheName)
  const hit = await cache.match(req)
  const fresh = cacheAge(hit) < API_FRESH_MS
  const network = fetch(req)
    .then((res) => {
      if (res && res.ok) {
        void cache.put(req, stamp(res))
        if (cacheName === API_CACHE) void trimCache(API_CACHE, API_CACHE_LIMIT)
      }
      return res
    })
    .catch(() => null)
  if (hit && fresh) {
    // keep the background refresh alive past the immediate response
    event.waitUntil(network.then(() => {}, () => {}))
    return hit // instant paint: perceived local-server latency
  }
  // stale (or first-ever): fresh data wins; fall back to stale copy if
  // the link drops, so slow networks still render last-known state
  const res = await network
  if (res) return res
  if (hit) return hit
  return new Response(
    JSON.stringify({ error: 'Offline · no cached data for this request' }),
    { status: 503, headers: { 'Content-Type': 'application/json' } },
  )
}

self.addEventListener('fetch', (event) => {
  const req = event.request
  if (req.method !== 'GET') {
    // SYNC FIX (v3): a write just passed through. Do not intercept the
    // response (the page owns it), but afterwards: invalidate the whole
    // API read-cache and tell every open tab "data changed" so mounted
    // screens refetch instead of showing pre-write values. Heartbeat /
    // bookkeeping writes (presence, locks, history, prefs) are excluded —
    // they fire constantly and must not defeat the freshness window.
    let path = ''
    try { path = new URL(req.url).pathname } catch (_) { /* keep '' */ }
    if (!WRITE_NEVER_INVALIDATE.some((p) => path.startsWith(p))) {
      event.waitUntil((async () => {
        try {
          const cache = await caches.open(API_CACHE)
          await cache.keys().then((keys) => Promise.all(keys.map((k) => cache.delete(k))))
        } catch (_) { /* cache ops must never break the write */ }
        await broadcastInvalidate()
      })())
    }
    return
  }
  const url = new URL(req.url)
  if (url.origin !== self.location.origin) return

  if (url.pathname.startsWith('/api/')) {
    if (API_NEVER_CACHE.some((p) => url.pathname.startsWith(p))) return // ephemeral: plain network
    event.respondWith(apiStaleWhileRevalidate(event, req, API_CACHE))
    return
  }
  if (
    url.pathname.startsWith('/_next/static/') ||
    url.pathname.startsWith('/fonts/') ||
    url.pathname === '/logo.svg'
  ) {
    event.respondWith(cacheFirst(req, STATIC_CACHE))
    return
  }
  if (req.mode === 'navigate') {
    event.respondWith(staleWhileRevalidate(req, PAGE_CACHE))
  }
  // anything else same-origin: untouched, plain network
})

/* ---- cross-tab data sync (v3) --------------------------------------
 * One channel, two directions:
 *  · SW -> tabs  : after any write, every tab hears 'skycargo:invalidate'
 *  · tabs -> SW  : a manual 'SKYCARGO_PURGE_API' message clears the API
 *                  read-cache on demand (refresh button / bus fallback)
 * Tabs receive the broadcast BOTH via BroadcastChannel (fast path) and
 * via the SW 'message' event (fallback when the channel is unavailable).
 */
const SYNC_CHANNEL = 'skycargo-sync'

function broadcastInvalidate() {
  const payload = { type: 'skycargo:invalidate', ts: Date.now() }
  return Promise.allSettled([
    (async () => {
      const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
      for (const client of clients) client.postMessage(payload)
    })(),
    (async () => {
      // BroadcastChannel inside the SW reaches tabs whose SW postMessage
      // might miss (e.g. bfcache restore); harmless duplicate on the tabs.
      const bc = new BroadcastChannel(SYNC_CHANNEL)
      bc.postMessage(payload)
      bc.close()
    })(),
  ]).then(() => {})
}

self.addEventListener('message', (event) => {
  if (event.data?.type !== 'SKYCARGO_PURGE_API') return
  event.waitUntil((async () => {
    try {
      const cache = await caches.open(API_CACHE)
      await cache.keys().then((keys) => Promise.all(keys.map((k) => cache.delete(k))))
    } catch (_) { /* ignore */ }
  })())
})
