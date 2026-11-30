#!/usr/bin/env python3
"""Splice print-docs.ts: replace the old AWB form section (lines 92-251)
with a re-export of the new standard-form replica module (QA-R3)."""
import io

PATH = '/home/z/my-project/src/lib/cargo/print-docs.ts'
REPLACEMENT = '''// ============================================================
// 1) IATA STANDARD AWB FORM — moved to print-docs-awb-form.ts:
//    faithful replica of the carrier's standard AWB document
//    (upload/Air waybill form.pdf). Re-exported so every importer
//    keeps the single '@/lib/cargo/print-docs' module surface.
// ============================================================

export { awbFormHtml } from './print-docs-awb-form'
export type { AwbFormDoc } from './print-docs-awb-form'
'''

with io.open(PATH, 'r', encoding='utf-8') as f:
    lines = f.readlines()

# sanity anchors
assert lines[91].startswith('// ============'), f"line 92 mismatch: {lines[91]!r}"
assert 'IATA AWB FORM' in lines[92], f"line 93 mismatch: {lines[92]!r}"
assert lines[249].startswith("  return docShell({ title: 'Air Waybill"), f"line 250 mismatch: {lines[249]!r}"
assert lines[250] == '}\n', f"line 251 mismatch: {lines[250]!r}"

new = lines[:91] + [REPLACEMENT] + lines[251:]
with io.open(PATH, 'w', encoding='utf-8') as f:
    f.writelines(new)
print('spliced OK — old AWB section replaced with re-export')
