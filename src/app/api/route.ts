import { NextResponse } from 'next/server'
import { CARRIER } from '@/lib/cargo/constants'

/** GET /api · service info (health check). */
export async function GET() {
  return NextResponse.json({
    service: `${CARRIER.name} · Air Cargo Management System (OSS)`,
    version: '2.0.0',
    standards: ['IATA C-IMP (simplified)', 'SSIM/SSM/ASM', 'e-AWB (FWB)', 'FHL', 'FSU', 'FFR', 'NOTOC (DGR)'],
    modules: ['Bookings', 'AWB', 'Flights & Load Control', 'ULD', 'Rating Engine', 'Messaging', 'Ops', 'Admin'],
    endpoints: '/docs (see docs/openapi.yaml)',
    time: new Date().toISOString(),
  })
}
