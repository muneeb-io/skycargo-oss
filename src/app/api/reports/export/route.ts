import { handler, fail, authorize } from '@/lib/api'
import { buildReport, REPORT_COLUMNS } from '@/lib/cargo/report-data'
import { exportReport, EXPORT_MIME, type ExportFormat } from '@/lib/export/exporters'

/**
 * GET /api/reports/export?code=<report>&format=pdf|xlsx|csv|txt
 *
 * Download endpoint for the report suite — one dataset builder, four
 * file formats ("reports download k multiple options do .pdf .xlsx
 * .csv .txt"). Returns the file as a binary stream with a
 * Content-Disposition attachment header.
 */
export async function GET(req: Request) {
  return handler(async () => {
    authorize(req, 'report.read')
    const url = new URL(req.url)
    const code = url.searchParams.get('code')
    const format = (url.searchParams.get('format') ?? 'csv').toLowerCase() as ExportFormat
    if (!code) return fail('code query parameter is required (?code=tonnage-by-lane)', 422)
    if (!['csv', 'txt', 'xlsx', 'pdf'].includes(format)) {
      return fail(`Unsupported format "${format}" · use pdf | xlsx | csv | txt`, 422)
    }

    const result = await buildReport(code)
    if (!result) return fail(`Unknown report ${code}`, 404)

    const { def, rows } = result
    // pull the "recent mails" companion table out of the email-outbox report
    const dataRows: Record<string, unknown>[] = Array.isArray((result as { recent?: unknown }).recent)
      ? ((result as unknown as { recent: Record<string, unknown>[] }).recent)
      : def.code === 'email-outbox'
        ? [] // summary rows only
        : rows

    const columns = REPORT_COLUMNS[def.code] ?? deriveColumns(dataRows)
    const stamped = rows.length ? `${def.title} · ${rows.length} row(s)` : def.title

    const buf = exportReport(
      format,
      stamped,
      columns.map((c) => ({ ...c, width: c.label.length + 6 })),
      dataRows,
    )

    const stamp = new Date().toISOString().slice(0, 10)
    const filename = `${code}-${stamp}.${format}`
    return new Response(new Uint8Array(buf), {
      status: 200,
      headers: {
        'Content-Type': EXPORT_MIME[format],
        'Content-Disposition': `attachment; filename="${filename}"`,
        'Cache-Control': 'no-store',
      },
    })
  })
}

/** Derive column set from the first data row when the report has no explicit map. */
function deriveColumns(rows: Record<string, unknown>[]): Array<{ key: string; label: string }> {
  if (rows.length === 0) return [{ key: 'value', label: 'Value' }]
  return Object.keys(rows[0]).map((k) => ({
    key: k,
    label: k
      .replace(/([a-z])([A-Z])/g, '$1 $2')
      .replace(/_/g, ' ')
      .replace(/\b\w/g, (c) => c.toUpperCase()),
  }))
}
