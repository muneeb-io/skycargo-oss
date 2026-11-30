import { handler, ok, authorizeRead } from '@/lib/api'
import { REPORT_CATALOG, buildReport } from '@/lib/cargo/report-data'

/**
 * GET /api/reports · report catalogue + dataset.
 * Catalogue is defined once in lib/cargo/report-data.ts together with
 * the row builders — /api/reports/export composes the SAME builders for
 * the PDF / XLSX / CSV / TXT downloads, so screen and file always agree.
 *
 * Filters: ?code=<report code> · ?timeline=PAST|CURRENT|FUTURE
 * (past / current / future reports, user requirement "past ki current
 * ki future ki").
 */
export async function GET(req: Request) {
  return handler(async () => {
    await authorizeRead(req, 'report.read')
    const url = new URL(req.url)
    const code = url.searchParams.get('code')
    const timeline = url.searchParams.get('timeline')

    if (!code) {
      return ok({
        catalog: timeline ? REPORT_CATALOG.filter((r) => r.timeline === timeline) : REPORT_CATALOG,
      })
    }

    const result = await buildReport(code)
    if (!result) return ok({ error: `Unknown report ${code}` })
    return ok(result)
  })
}
