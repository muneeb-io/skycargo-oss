import { db } from '@/lib/db'
import { handler, ok, fail, authorizeRead } from '@/lib/api'
import { NextResponse } from 'next/server'

/** GET /api/billing/cass/[id]/file · download the raw CASS billing file.
 * SECURITY FIX (QA-R2): was unauthenticated · CASS files contain
 * financial settlement data; same permission as the CASS list ('report.read'). */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params
  return handler(async () => {
    authorizeRead(req, 'report.read')
    const file = await db.cassFile.findUnique({ where: { id } })
    if (!file) return fail('CASS file not found', 404)
    return new NextResponse(file.fileContent, {
      status: 200,
      headers: {
        'Content-Type': 'text/plain; charset=utf-8',
        'Content-Disposition': `attachment; filename="CASS-${file.airlineCode}-${file.period}-${file.direction}.txt"`,
      },
    })
  })
}
