// ============================================================
// Rate limiter · fixed-window counters, in-memory (single node).
// Security fix P-19: brute-force & flood protection.
// For multi-node deployments swap the Map for Redis.
// ============================================================
const buckets = new Map<string, { count: number; windowStart: number }>()

// periodic cleanup so the Map never grows unbounded
let lastSweep = Date.now()
function sweep(now: number) {
  if (now - lastSweep < 60_000) return
  lastSweep = now
  for (const [key, b] of buckets) {
    if (now - b.windowStart > 600_000) buckets.delete(key)
  }
}

/**
 * Fixed-window rate limit.
 * @returns true if allowed, false if the caller exceeded `max` requests in `windowSec`.
 */
export function rateLimit(key: string, max: number, windowSec: number): boolean {
  const now = Date.now()
  sweep(now)
  const b = buckets.get(key)
  if (!b || now - b.windowStart > windowSec * 1000) {
    buckets.set(key, { count: 1, windowStart: now })
    return true
  }
  b.count += 1
  return b.count <= max
}

/** Presets used by route handlers. */
export const LIMITS = {
  read: { max: 600, windowSec: 60 },
  write: { max: 120, windowSec: 60 },
  quote: { max: 240, windowSec: 60 },
  login: { max: 8, windowSec: 300 },
  gateway: { max: 2000, windowSec: 60 },
} as const
