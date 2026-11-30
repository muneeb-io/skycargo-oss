import { db } from '@/lib/db'
import { handler, ok, authorizeRead } from '@/lib/api'
import { PLACI_PROGRAM_LIST, type PlaciProgramId } from '@/lib/cargo/placi'

/** GET /api/placi · PLACI/ACI submissions (filter ?program=, ?status=, ?risk=). */
export async function GET(req: Request) {
  return handler(async () => {
    await authorizeRead(req, 'awb.read')
    const url = new URL(req.url)
    const program = url.searchParams.get('program')
    const status = url.searchParams.get('status')
    const subs = await db.placiSubmission.findMany({
      where: {
        ...(program ? { program } : {}),
        ...(status ? { status } : {}),
      },
      orderBy: { createdAt: 'desc' },
      take: 150,
    })
    const stats = {
      total: subs.length,
      byRisk: subs.reduce<Record<string, number>>((acc, s) => { acc[s.riskLevel] = (acc[s.riskLevel] ?? 0) + 1; return acc }, {}),
      byStatus: subs.reduce<Record<string, number>>((acc, s) => { acc[s.status] = (acc[s.status] ?? 0) + 1; return acc }, {}),
      holds: subs.filter((s) => s.status === 'HOLD').length,
    }
    return ok({ submissions: subs, stats, programs: PLACI_PROGRAM_LIST.map((p) => ({ id: p.id, code: p.code, name: p.name })) })
  })
}

export type { PlaciProgramId }
