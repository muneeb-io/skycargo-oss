import { authorizeRead, handler, ok } from '@/lib/api'
import {
  CARGO_IQ_MILESTONES,
  ICHFA_DOMAINS,
  ISO_9001_MAP,
  computeQaBenchmarkFromDb,
} from '@/lib/iata/cargo-iq'

/**
 * GET /api/iata/qa-benchmark · CARGO iQ / ICHFA / ISO 9001 QA benchmark.
 * Returns the live KPI evaluation (five benchmark domains), the CARGO iQ
 * MOP milestone map with SLA windows, the ICHFA assessment checklist and
 * the ISO 9001 clause anchors. Read-only for staff with report access.
 */
export async function GET(req: Request) {
  return handler(async () => {
    authorizeRead(req, 'report.read')
    const kpis = await computeQaBenchmarkFromDb()
    const failed = kpis.filter((k) => !k.pass)
    return ok({
      framework: {
        standards: ['CARGO iQ (IATA)', 'ICHFA (IATA Cargo Handling Facility Assessment)', 'ISO 9001'],
        ichmEdition: 'Edition 8 (Effective 1 Jan - 31 Dec 2024)',
        generatedAt: new Date().toISOString(),
      },
      summary: {
        total: kpis.length,
        passed: kpis.length - failed.length,
        failed: failed.length,
        status: failed.length === 0 ? 'PASS' : 'ATTENTION',
      },
      kpis,
      cargoIqMilestones: CARGO_IQ_MILESTONES,
      ichfaDomains: ICHFA_DOMAINS,
      iso9001Map: ISO_9001_MAP,
    })
  })
}
