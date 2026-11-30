import { z } from 'zod'
import { db } from '@/lib/db'
import { handler, ok, authorize, AppError } from '@/lib/api'
import { awbToCassRow, cassTotals, renderCassFile } from '@/lib/cargo/billing'
import { CARRIER } from '@/lib/cargo/constants'

/**
 * GET  /api/billing/cass          -> billing files (filter ?period=YYYY-MM)
 * POST /api/billing/cass          -> generate the CASS billing file for a period
 *                                     body: { period: '2026-10' }
 * The file aggregates every CASS-settled AWB whose latest event or creation
 * falls inside the period, grouped per agent, rendered in a CASSLink-style
 * pipe-delimited layout ready for upload.
 */

export async function GET(req: Request) {
  return handler(async () => {
    await authorize(req, 'report.read')
    const url = new URL(req.url)
    const period = url.searchParams.get('period')
    const files = await db.cassFile.findMany({
      where: period ? { period } : {},
      orderBy: { createdAt: 'desc' },
      take: 60,
    })
    return ok({ files })
  })
}

const genSchema = z.object({ period: z.string().regex(/^\d{4}-\d{2}$/, 'period must be YYYY-MM') })

export async function POST(req: Request) {
  return handler(async () => {
    const caller = await authorize(req, 'rate.manage')
    const { period } = genSchema.parse(await req.json())
    const [y, m] = period.split('-').map(Number)
    if (m < 1 || m > 12) throw new AppError('Invalid month in period', 422)
    const from = new Date(Date.UTC(y, m - 1, 1))
    const to = new Date(Date.UTC(y, m, 1))

    const awbs = await db.awb.findMany({
      where: { createdAt: { gte: from, lt: to }, cassSettled: true },
      include: { agent: { select: { code: true, name: true } } },
      orderBy: { number: 'asc' },
    })
    if (awbs.length === 0) {
      throw new AppError(`No CASS AWBs found in ${period} · nothing to bill`, 422)
    }

    const rows = awbs.map((a) =>
      awbToCassRow(a, a.agent?.code ?? 'DIRECT', a.agent?.name ?? 'Direct shipper'),
    )
    const totals = cassTotals(rows)
    const fileContent = renderCassFile(rows, period)

    const file = await db.cassFile.upsert({
      where: { period_airlineCode_direction: { period, airlineCode: CARRIER.code, direction: 'OUT' } },
      create: {
        period, airlineCode: CARRIER.code, direction: 'OUT',
        ...totals, currency: 'USD', status: 'DRAFT', fileContent,
      },
      update: { ...totals, fileContent, status: 'DRAFT' },
    })
    await db.auditLog.create({
      data: {
        userId: caller.username ?? 'system', action: 'CASS_GENERATE', entity: 'CassFile',
        entityId: `${period}-${CARRIER.code}`, detail: `${totals.awbCount} AWBs, ${totals.totalAmount} USD`,
      },
    })
    return ok({
      file: { ...file, fileContent: undefined },
      fileContent,
      totals,
    }, 201)
  })
}
