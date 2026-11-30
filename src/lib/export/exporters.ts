import zlib from 'node:zlib'

/**
 * Dependency-free report exporters — PDF / XLSX / CSV / TXT.
 * ("reports download k multiple options do .pdf .xlsx .csv .txt")
 *
 * · CSV  — RFC 4180 quoting.
 * · TXT  — aligned monospace table (terminal / notepad friendly).
 * · XLSX — minimal OOXML workbook written by a hand-rolled ZIP writer
 *          (node:zlib deflateRaw). No exceljs needed. Opens in Excel /
 *          LibreOffice / Google Sheets.
 * · PDF  — hand-rolled PDF 1.4 with base-14 Helvetica: title block,
 *          multi-page table with repeating header, footer page numbers.
 */

export interface ExportColumn {
  key: string
  label: string
  width?: number // xlsx column width (chars)
}

// ============================================================
// shared helpers
// ============================================================

function fmtCell(v: unknown): string {
  if (v === null || v === undefined) return ''
  if (v instanceof Date) return v.toISOString().slice(0, 16).replace('T', ' ')
  if (typeof v === 'boolean') return v ? 'YES' : 'NO'
  if (typeof v === 'number') return Number.isInteger(v) ? String(v) : String(Math.round(v * 1000) / 1000)
  if (typeof v === 'object') return JSON.stringify(v)
  return String(v)
}

// ============================================================
// CSV
// ============================================================

// PENTEST-FIX R5-P2 (spreadsheet formula injection): a cell whose VALUE
// begins with = + - @ or TAB executes as a formula when the exported CSV is
// opened in Excel/LibreOffice (=HYPERLINK / =cmd pipes / DDE @...). Classic
// OWASP CSV-injection. Neutralize with a leading apostrophe — Excel hides it
// and treats the rest as text. PURE NUMBERS are exempt so financial columns
// (negative adjustments, credits) stay numeric and sum correctly.
const FORMULA_LEAD = /^[=+@\t\r]|^-/

function isPureNumeric(s: string): boolean {
  return /^-?\d+(\.\d+)?([eE][+-]?\d+)?$/.test(s.trim())
}

export function makeCsv(title: string, columns: ExportColumn[], rows: Record<string, unknown>[]): string {
  const esc = (s: string) => `"${s.replace(/"/g, '""')}"`
  const guard = (raw: string): string =>
    raw.length && FORMULA_LEAD.test(raw) && !isPureNumeric(raw) ? `'${raw}` : raw
  const head = [`# ${title}`, `# generated ${new Date().toISOString()}`, '']
  const header = columns.map((c) => esc(c.label)).join(',')
  const body = rows.map((r) => columns.map((c) => esc(guard(fmtCell(r[c.key])))).join(','))
  return [...head, header, ...body, ''].join('\r\n')
}

// ============================================================
// TXT (aligned monospace table)
// ============================================================

export function makeTxt(title: string, columns: ExportColumn[], rows: Record<string, unknown>[]): string {
  const widthFor = (c: ExportColumn) => {
    const data = rows.length ? Math.max(...rows.map((r) => fmtCell(r[c.key]).length)) : 0
    return Math.min(Math.max(c.label.length, data, 4), 48)
  }
  const widths = columns.map(widthFor)
  const line = (l: string, m: string, r: string) => l + widths.map((w) => '─'.repeat(w + 2)).join(m) + r
  const rowLine = (cells: string[]) =>
    ' ' + cells.map((c, i) => c.padEnd(widths[i]).slice(0, widths[i])).join(' │ ').trimEnd() + ' '
  const top = line('┌', '┬', '┐')
  const mid = line('├', '┼', '┤')
  const bot = line('└', '┴', '┘')
  const out: string[] = [
    title.toUpperCase(),
    `generated ${new Date().toISOString()} · ${rows.length} row(s)`,
    '',
    top,
    rowLine(columns.map((c) => c.label)),
    mid,
    ...rows.map((r) => rowLine(columns.map((c) => fmtCell(r[c.key])))),
    bot,
    '',
  ]
  return out.join('\n')
}

// ============================================================
// XLSX — hand-rolled OOXML in a ZIP container
// ============================================================

// ---- CRC32 (node does not expose zlib.crc32; table implementation) ----
const CRC_TABLE = (() => {
  const t = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    t[n] = c >>> 0
  }
  return t
})()

function crc32(buf: Buffer): number {
  let c = 0xffffffff
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

interface ZipEntry {
  name: string
  data: Buffer
}

/** Store (method 0) every entry — simplest correct ZIP; XLSX readers accept stored parts. */
function zipSync(entries: ZipEntry[]): Buffer {
  const chunks: Buffer[] = []
  const central: Buffer[] = []
  let offset = 0
  const u32 = (n: number) => {
    const b = Buffer.alloc(4)
    b.writeUInt32LE(n >>> 0, 0)
    return b
  }
  for (const e of entries) {
    const nameBuf = Buffer.from(e.name, 'utf8')
    const crc = crc32(e.data)
    const local = Buffer.concat([
      u32(0x04034b50),
      Buffer.from([20, 0, 0, 0, 0, 0, 0, 0, 0, 0]), // version 2.0, flags 0, method 0(store), time/date 0
      u32(crc),
      u32(e.data.length),
      u32(e.data.length),
      Buffer.from([nameBuf.length & 0xff, (nameBuf.length >> 8) & 0xff, 0, 0]), // name len, extra len
      nameBuf,
      e.data,
    ])
    chunks.push(local)
    central.push(
      Buffer.concat([
        u32(0x02014b50),
        Buffer.from([20, 0, 20, 0, 0, 0, 0, 0, 0, 0, 0, 0]), // versions, flags, method 0, time/date
        u32(crc),
        u32(e.data.length),
        u32(e.data.length),
        // name len(2) · extra len(2) · comment len(2) · disk start(2) · int attrs(2) · ext attrs(4)
        Buffer.from([nameBuf.length & 0xff, (nameBuf.length >> 8) & 0xff, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]),
        u32(offset),
        nameBuf,
      ]),
    )
    offset += local.length
  }
  const centralBuf = Buffer.concat(central)
  const eocd = Buffer.concat([
    u32(0x06054b50),
    Buffer.from([0, 0, 0, 0]),
    Buffer.from([entries.length & 0xff, (entries.length >> 8) & 0xff, entries.length & 0xff, (entries.length >> 8) & 0xff]),
    u32(centralBuf.length),
    u32(offset),
    Buffer.from([0, 0]),
  ])
  return Buffer.concat([...chunks, centralBuf, eocd])
}

const xmlEsc = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '')

function xlsxSheetXml(columns: ExportColumn[], rows: Record<string, unknown>[]): string {
  const colName = (i: number) => {
    let s = ''
    let n = i + 1
    while (n > 0) {
      const rem = (n - 1) % 26
      s = String.fromCharCode(65 + rem) + s
      n = Math.floor((n - 1) / 26)
    }
    return s
  }
  const cell = (ref: string, value: unknown): string => {
    if (typeof value === 'number' && Number.isFinite(value)) return `<c r="${ref}"><v>${value}</v></c>`
    return `<c r="${ref}" t="inlineStr" s="1"><is><t xml:space="preserve">${xmlEsc(fmtCell(value))}</t></is></c>`
  }
  const headerRow = `<row r="1">${columns.map((c, i) => cell(`${colName(i)}1`, c.label.toUpperCase())).join('')}</row>`
  const dataRows = rows
    .map((r, ri) => `<row r="${ri + 2}">${columns.map((c, ci) => cell(`${colName(ci)}${ri + 2}`, r[c.key])).join('')}</row>`)
    .join('')
  const cols = `<cols>${columns
    .map((c, i) => `<col min="${i + 1}" max="${i + 1}" width="${c.width ?? Math.min(Math.max(c.label.length + 4, 12), 42)}" customWidth="1"/>`)
    .join('')}</cols>`
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>${cols}<sheetData>${headerRow}${dataRows}</sheetData></worksheet>`
}

export function makeXlsx(title: string, columns: ExportColumn[], rows: Record<string, unknown>[], sheetName = 'Report'): Buffer {
  const sheetXml = xlsxSheetXml(columns, rows)
  const safeSheet = sheetName.replace(/[\\/*?:[\]]/g, '').slice(0, 28) || 'Report'
  const files: ZipEntry[] = [
    {
      name: '[Content_Types].xml',
      data: Buffer.from(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>`),
    },
    {
      name: '_rels/.rels',
      data: Buffer.from(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`),
    },
    {
      name: 'xl/workbook.xml',
      data: Buffer.from(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="${xmlEsc(safeSheet)}" sheetId="1" r:id="rId1"/></sheets></workbook>`),
    },
    {
      name: 'xl/_rels/workbook.xml.rels',
      data: Buffer.from(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`),
    },
    { name: 'xl/worksheets/sheet1.xml', data: Buffer.from(sheetXml) },
  ]
  return zipSync(files)
}

// ============================================================
// PDF — hand-rolled PDF 1.4, base-14 Helvetica
// ============================================================

const PAGE_W = 842 // A4 landscape
const PAGE_H = 595
const MARGIN = 36
const USABLE = PAGE_W - MARGIN * 2

function pdfEscape(s: string): string {
  return s
    .replace(/[^\x20-\x7e]/g, '?') // WinAnsi-only · strip outside ASCII subset
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)')
}

interface PdfLine {
  text: string
  x: number
  y: number
  size: number
  bold?: boolean
}

interface PdfRect {
  x: number
  y: number
  w: number
  h: number
  gray: number
}

function buildPdf(pages: Array<{ rects: PdfRect[]; lines: PdfLine[] }>): Buffer {
  const nPages = pages.length
  const fontRegId = 2 + nPages * 2 + 1
  const fontBoldId = fontRegId + 1

  const contentFor = (p: { rects: PdfRect[]; lines: PdfLine[] }) => {
    const parts: string[] = []
    for (const r of p.rects) parts.push(`${r.gray} g ${r.x} ${r.y} ${r.w} ${r.h} re f`)
    for (const l of p.lines) parts.push(`BT /${l.bold ? 'F2' : 'F1'} ${l.size} Tf 0 g ${l.x} ${l.y} Td (${pdfEscape(l.text)}) Tj ET`)
    return parts.join('\n')
  }

  const objects: string[] = []
  const pageIds: number[] = []
  // object 1 catalog · object 2 pages · objects 3.. per page (content, page) pairs · fonts last
  for (let i = 0; i < nPages; i++) {
    const content = contentFor(pages[i])
    pageIds.push(3 + i * 2 + 1)
    objects.push(`<< /Length ${Buffer.byteLength(content, 'latin1')} >>\nstream\n${content}\nendstream`)
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] /Resources << /Font << /F1 ${fontRegId} 0 R /F2 ${fontBoldId} 0 R >> >> /Contents ${3 + i * 2} 0 R >>`,
    )
  }
  objects.push(`<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>`)
  objects.push(`<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>`)
  objects.unshift('') // reserve slot for catalog
  objects.unshift('') // reserve slot for pages
  objects[0] = `<< /Type /Catalog /Pages 2 0 R >>`
  objects[1] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${nPages} >>`

  const out: Buffer[] = []
  out.push(Buffer.from('%PDF-1.4\n%\u00B5\u00B5\u00B5\u00B5\n', 'latin1'))
  const offsets: number[] = []
  for (let i = 0; i < objects.length; i++) {
    offsets.push(Buffer.byteLength(Buffer.concat(out), 'latin1'))
    out.push(Buffer.from(`${i + 1} 0 obj\n`, 'latin1'))
    out.push(Buffer.from(objects[i], 'latin1'))
    out.push(Buffer.from('\nendobj\n', 'latin1'))
  }
  const xrefStart = Buffer.byteLength(Buffer.concat(out), 'latin1')
  const xref = [`xref`, `0 ${objects.length + 1}`, `0000000000 65535 f `]
  for (const off of offsets) xref.push(`${String(off).padStart(10, '0')} 00000 n `)
  xref.push(`trailer`, `<< /Size ${objects.length + 1} /Root 1 0 R >>`, `startxref`, `${xrefStart}`, `%%EOF`, '')
  out.push(Buffer.from(xref.join('\n'), 'latin1'))
  return Buffer.concat(out)
}

interface PdfTableOptions {
  title: string
  subtitle?: string
  columns: ExportColumn[]
  rows: Record<string, unknown>[]
}

/** Multi-page landscape table report with repeating header + footer. */
export function makePdf({ title, subtitle, columns, rows }: PdfTableOptions): Buffer {
  // column widths: distribute by max content length, min 55, max 230 pt
  const colW = columns.map((c) => {
    const dataMax = rows.length ? Math.max(...rows.slice(0, 200).map((r) => Math.min(fmtCell(r[c.key]).length, 60))) : 0
    return Math.max(Math.min(Math.max(c.label.length, dataMax) * 4.6 + 12, 230), 58)
  })
  const totalW = colW.reduce((a, b) => a + b, 0)
  if (totalW > USABLE) for (let i = 0; i < colW.length; i++) colW[i] = Math.max((colW[i] / totalW) * USABLE, 44)

  const wrap = (text: string, widthPt: number, size: number): string[] => {
    const maxChars = Math.max(Math.floor(widthPt / (size * 0.5)), 6)
    const words = text.split(/\s+/)
    const lines: string[] = []
    let cur = ''
    for (const w of words) {
      if ((cur + ' ' + w).trim().length > maxChars) {
        if (cur) lines.push(cur)
        cur = w.slice(0, maxChars)
      } else cur = (cur + ' ' + w).trim()
    }
    if (cur) lines.push(cur)
    return lines.length ? lines : ['']
  }

  const pages: Array<{ rects: PdfRect[]; lines: PdfLine[] }> = []
  const HEADER_H = 56
  const ROW_H = 15
  const rowsPerPage = Math.floor((PAGE_H - MARGIN * 2 - HEADER_H - ROW_H - 26) / ROW_H)

  for (let start = 0; start < Math.max(rows.length, 1); start += rowsPerPage) {
    const pageRows = rows.slice(start, start + rowsPerPage)
    const rects: PdfRect[] = []
    const lines: PdfLine[] = []
    // title block
    lines.push({ text: title, x: MARGIN, y: PAGE_H - 30, size: 14, bold: true })
    lines.push({ text: subtitle ?? `generated ${new Date().toISOString().slice(0, 19).replace('T', ' ')} UTC · ${rows.length} row(s)`, x: MARGIN, y: PAGE_H - 44, size: 8 })
    let y = PAGE_H - HEADER_H - 4
    // table header band
    rects.push({ x: MARGIN, y: y - ROW_H, w: USABLE, h: ROW_H, gray: 0.92 })
    let x = MARGIN + 4
    columns.forEach((c, i) => {
      lines.push({ text: c.label.toUpperCase(), x, y: y - ROW_H + 4, size: 7.5, bold: true })
      x += colW[i]
    })
    y -= ROW_H
    // data rows
    for (const r of pageRows) {
      x = MARGIN + 4
      const wrapped: string[][] = columns.map((c, i) => wrap(fmtCell(r[c.key]), colW[i] - 8, 7.5))
      const lineCount = Math.max(...wrapped.map((wl) => wl.length))
      const rowH = ROW_H * 0.4 + lineCount * 9
      columns.forEach((c, i) => {
        wrapped[i].forEach((wl, li) => lines.push({ text: wl, x, y: y - rowH + 4 + (lineCount - 1 - li) * 9, size: 7.5 }))
        x += colW[i]
      })
      y -= rowH
    }
    // footer
    const pageNo = Math.floor(start / rowsPerPage) + 1
    const totalPages = Math.ceil(Math.max(rows.length, 1) / rowsPerPage)
    lines.push({ text: `ACMS report · page ${pageNo} of ${totalPages} · ${title}`, x: MARGIN, y: 18, size: 7 })
    pages.push({ rects, lines })
  }

  return buildPdf(pages)
}

// ============================================================
// dispatcher
// ============================================================

export type ExportFormat = 'csv' | 'txt' | 'xlsx' | 'pdf'

export const EXPORT_MIME: Record<ExportFormat, string> = {
  csv: 'text/csv; charset=utf-8',
  txt: 'text/plain; charset=utf-8',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pdf: 'application/pdf',
}

export function exportReport(
  format: ExportFormat,
  title: string,
  columns: ExportColumn[],
  rows: Record<string, unknown>[],
): Buffer {
  switch (format) {
    case 'csv':
      return Buffer.from(makeCsv(title, columns, rows), 'utf8')
    case 'txt':
      return Buffer.from(makeTxt(title, columns, rows), 'utf8')
    case 'xlsx':
      return makeXlsx(title, columns, rows)
    case 'pdf':
      return makePdf({ title, columns, rows })
  }
}
