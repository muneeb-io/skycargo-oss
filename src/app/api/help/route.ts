import { NextResponse } from 'next/server'
import { HELP_CONTENT, helpTopicIds } from '@/lib/cargo/help-content'

/**
 * GET /api/help · the full in-app help corpus (public static content,
 * cached aggressively). Each module ships: purpose, step-by-step flow,
 * field-by-field guidance ("how to fill this in") and tips.
 */
export async function GET() {
  return NextResponse.json(
    { topics: helpTopicIds().map((id) => HELP_CONTENT[id]) },
    { headers: { 'Cache-Control': 'public, max-age=3600, stale-while-revalidate=86400' } },
  )
}
