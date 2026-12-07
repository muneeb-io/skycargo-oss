// Quick validation of the hand-rolled exporters (run with: bun scripts/test-exporters.ts)
import { exportReport } from '../src/lib/export/exporters'
import { writeFileSync } from 'node:fs'

const columns = [
  { key: 'lane', label: 'Lane', width: 14 },
  { key: 'tonnage', label: 'Tonnage (t)' },
  { key: 'revenue', label: 'Revenue USD' },
  { key: 'note', label: 'Notes', width: 30 },
]
const rows = Array.from({ length: 42 }, (_, i) => ({
  lane: `LHE-DXB-${i}`,
  tonnage: 12.5 + i,
  revenue: 15400.55 * (i + 1),
  note: 'Screened at LHE-WH1 with X-Ray + ETD before RCS · loaded ULD AKE12345SQX',
}))

for (const fmt of ['csv', 'txt', 'xlsx', 'pdf'] as const) {
  const buf = exportReport(fmt, 'Tonnage by Lane', columns, rows)
  // CodeQL #6 fix: mkdtemp instead of a predictable /tmp path
  const { mkdtempSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const dir = mkdtempSync(join(tmpdir(), 'report-test-'))
  const out = join(dir, `report-test.${fmt}`)
  writeFileSync(out, buf)
  console.log(fmt, buf.length, 'bytes →', out)
}

// structural asserts
const { readFileSync } = require('node:fs')
const xlsx = readFileSync('/tmp/report-test.xlsx')
console.log('xlsx zip magic:', xlsx[0] === 0x50 && xlsx[1] === 0x4b)
const pdf = readFileSync('/tmp/report-test.pdf')
console.log('pdf magic:', pdf.slice(0, 8).toString('latin1').startsWith('%PDF-1.4'))
console.log('pdf has xref:', pdf.includes('startxref'), '· pages:', (pdf.toString('latin1').match(/\/Type \/Page[^s]/g) || []).length)
