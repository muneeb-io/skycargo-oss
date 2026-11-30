import { db } from '@/lib/db'
import { handler, ok, authorizeRead } from '@/lib/api'

/**
 * GET /api/iata/manuals · IATA manual registry (ICHM workflow Phase 0).
 * Read-only for any staff role; the registry records which edition is in use,
 * the latest edition IATA has announced, and whether an update is required.
 */
export async function GET(req: Request) {
  return handler(async () => {
    authorizeRead(req, 'settings.read')
    const manuals = await db.iataManual.findMany({ orderBy: [{ code: 'asc' }, { edition: 'desc' }] })
    return ok({
      manuals: manuals.map((m) => ({
        ...m,
        updateRequired: m.latestKnownEdition != null && m.latestKnownEdition > m.edition,
      })),
    })
  })
}
