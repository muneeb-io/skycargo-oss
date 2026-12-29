import { NextRequest, NextResponse } from 'next/server'
import { clientIp } from '@/lib/ip'

// ============================================================
// Global API proxy (Node runtime) · per-IP fixed-window rate limiting
// (security fix P-19). Single-node in-memory counters; swap for
// Redis in multi-node deployments.
// ============================================================

const buckets = new Map<string, { count: number; windowStart: number }>()

const WRITE_LIMIT = { max: 120, windowMs: 60_000 } // writes / minute / IP
const READ_LIMIT = { max: 600, windowMs: 60_000 } // reads / minute / IP

function allow(key: string, max: number, windowMs: number): boolean {
  const now = Date.now()
  const b = buckets.get(key)
  if (!b || now - b.windowStart > windowMs) {
    buckets.set(key, { count: 1, windowStart: now })
    if (buckets.size > 20_000) {
      // prevent unbounded growth under IP-spoofing floods
      for (const [k, v] of buckets) {
        if (now - v.windowStart > windowMs) buckets.delete(k)
      }
    }
    return true
  }
  b.count += 1
  return b.count <= max
}

export default function proxy(req: NextRequest) {
  // PENTEST FIX F4: trust x-real-ip / LAST XFF entry · the first XFF entry is
  // client-typed and rotating it defeated this limiter entirely.
  const ip = clientIp(req)
  const isWrite = !['GET', 'HEAD', 'OPTIONS'].includes(req.method)
  const limit = isWrite ? WRITE_LIMIT : READ_LIMIT
  if (!allow(`${ip}:${isWrite ? 'w' : 'r'}`, limit.max, limit.windowMs)) {
    return NextResponse.json({ error: 'Too many requests · slow down' }, { status: 429 })
  }
  return NextResponse.next()
}

export const config = {
  matcher: '/api/:path*',
}
