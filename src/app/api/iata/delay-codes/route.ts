import { handler, ok, authorizeRead } from '@/lib/api'
import { delayCodesGrouped } from '@/lib/iata/delay-codes'

export const runtime = 'nodejs'

/**
 * GET /api/iata/delay-codes
 * AHM 744 standard delay-code catalogue (current set, reconciled with the
 * operator's uploaded summary chart). Grouped for picker/reference UIs.
 */
export async function GET(req: Request) {
  return handler(async () => {
    authorizeRead(req, 'flight.read')
    return ok({ standard: 'AHM 744', groups: delayCodesGrouped() })
  })
}
