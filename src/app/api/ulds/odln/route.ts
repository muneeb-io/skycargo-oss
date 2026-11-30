import { db } from '@/lib/db'
import { handler, ok, authorizeRead } from '@/lib/api'
import { ODLN_CHECK_STAGES, ODLN_COMPONENTS } from '@/lib/cargo/odln'

/**
 * GET /api/ulds/odln · ODLN reference data for the ULD serviceability screens:
 * the check-stage matrix (complete vs visual per stage) + component catalog
 * with damage rules. Limits rows seeded in DB carry manufacturer-specific
 * values once Appendix F tables are extracted from the remaining parts.
 */
export async function GET(req: Request) {
  return handler(async () => {
    authorizeRead(req, 'uld.read')
    const limits = await db.odlnLimit.findMany({ orderBy: [{ uldType: 'asc' }, { component: 'asc' }] })
    return ok({ stages: ODLN_CHECK_STAGES, components: ODLN_COMPONENTS, limits })
  })
}
