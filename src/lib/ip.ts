// ============================================================
// Client IP resolution · PENTEST FIX F4.
//
// The old code took the FIRST (leftmost) X-Forwarded-For entry, which is the
// one the CLIENT typed. Verified live: rotating a spoofed XFF per request
// defeated the login brute-force guard (14 wrong passwords, zero 429) and
// the global per-IP write limiter.
//
// Trust order (fail-safe):
//   1. x-real-ip        · set by our own gateway (Caddy) to the TCP peer;
//                         clients cannot influence it through the proxy.
//   2. LAST XFF entry   · each proxy appends the peer it saw, so the
//                         rightmost entry is the closest trusted hop;
//                         leftmost entries are client-controlled.
//   3. 'local'          · direct dev access without any proxy.
//
// DEPLOYMENT INVARIANT: the app port must never be exposed directly · always
// behind the gateway that overwrites X-Forwarded-For (see Caddyfile
// `header_up X-Forwarded-For {remote_host}`). Direct-to-port attackers can
// still type any header they like; that is why x-real-ip wins when present.
// Edge-runtime safe (no node imports) · middleware.ts uses this too.
// ============================================================

export function clientIp(req: Request): string {
  const real = req.headers.get('x-real-ip')?.trim()
  if (real) return real
  const xff = req.headers.get('x-forwarded-for')
  if (xff) {
    const parts = xff.split(',').map((s) => s.trim()).filter(Boolean)
    if (parts.length) return parts[parts.length - 1]
  }
  return 'local'
}
