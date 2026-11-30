/**
 * GET /api/health
 *
 * Unauthenticated liveness/readiness probe for load balancers, uptime monitors
 * and container orchestrators. Health endpoints are intentionally public —
 * standard practice (Kubernetes liveness probes, ALB target checks) — and leak
 * no business data: the response only confirms process + database reachability.
 *
 * A failing database returns 503 so orchestrators can restart/circuit-break,
 * while the process itself staying up keeps /api/health distinguishable from
 * a dead pod.
 */
import { NextResponse } from 'next/server'

import { db } from '@/lib/db'

export async function GET() {
  try {
    // Cheap round-trip: proves the Prisma client can reach the SQLite file.
    await db.$queryRaw`SELECT 1`
    return NextResponse.json({
      status: 'ok',
      service: 'acms',
      time: new Date().toISOString(),
    })
  } catch (error) {
    console.error('[api/health] database check failed:', error)
    return NextResponse.json(
      { status: 'degraded', service: 'acms', database: 'unreachable' },
      { status: 503 },
    )
  }
}
