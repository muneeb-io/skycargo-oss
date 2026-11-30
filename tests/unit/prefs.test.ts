// ============================================================
// UNIT · Per-page user preferences (customization engine)
//
// "mery software k ander jitny bhi page or tool batay hain sub ko
//  customize krny ka option banao" — every page persists a per-user
// preference blob. Server-side sanitizer is the security boundary:
// clients may POST hostile JSON (XSS bombs, 16MB payloads, prototype-
// pollution keys) — sanitizePrefs() must reduce it to a safe shape.
// ============================================================
import { describe, expect, test } from 'bun:test'
import {
  sanitizePrefs,
  mergePrefs,
  DEFAULT_PAGE_PREFS,
  PREFS_MAX_BYTES,
  PAGE_KEY_RE,
  type PagePrefs,
} from '../../src/lib/cargo/prefs'

describe('page key validation', () => {
  test('module ids pass', () => {
    for (const k of ['dashboard', 'bookings', 'uld-assignment', 'awb']) expect(PAGE_KEY_RE.test(k)).toBe(true)
  })
  test('injection / traversal rejected', () => {
    for (const k of ['../settings', 'bookings; DROP', 'a'.repeat(33), 'A_b', '']) expect(PAGE_KEY_RE.test(k)).toBe(false)
  })
})

describe('sanitizePrefs — hostile input reduction', () => {
  test('valid prefs round-trip', () => {
    const prefs: PagePrefs = {
      density: 'compact',
      columns: { awbNumber: { hidden: true, width: 140 }, status: { hidden: false } },
      columnOrder: ['status', 'awbNumber'],
      defaultQuery: { origin: 'LHE', flightNo: 'SQX' },
      defaultValues: { pieces: '2' },
      deleteConfirm: false,
      quickLinks: ['bookings', 'flights'],
      labels: { agent: 'Forwarder' },
    }
    const out = sanitizePrefs(prefs)
    expect(out).toEqual(prefs)
  })
  test('non-object / array / null → defaults', () => {
    expect(sanitizePrefs(null)).toEqual(DEFAULT_PAGE_PREFS)
    expect(sanitizePrefs([1, 2])).toEqual(DEFAULT_PAGE_PREFS)
    expect(sanitizePrefs('boom')).toEqual(DEFAULT_PAGE_PREFS)
  })
  test('unknown keys are stripped (shape cap)', () => {
    const out = sanitizePrefs({ density: 'normal', rogue: 'x', __proto__: { admin: true }, nested: { deep: 1 } })
    expect(out).toEqual(DEFAULT_PAGE_PREFS)
  })
  test('oversized payload rejected', () => {
    const big = { defaultQuery: { q: 'A'.repeat(PREFS_MAX_BYTES) } }
    expect(() => sanitizePrefs(big)).toThrow()
  })
  test('XSS payloads in labels/values are rejected field-by-field', () => {
    expect(() => sanitizePrefs({ labels: { agent: '<script>alert(1)</script>' } })).toThrow()
    expect(() => sanitizePrefs({ defaultQuery: { origin: '"><img onerror=1>' } })).toThrow()
    expect(() => sanitizePrefs({ defaultValues: { remark: 'javascript:void(0)' } })).toThrow()
  })
  test('enum fields out of range → fallback', () => {
    expect(sanitizePrefs({ density: 'gigantic' }).density).toBe('normal')
  })
  test('column entry with hostile name dropped silently', () => {
    const out = sanitizePrefs({ columns: { 'ok_col': { hidden: true }, '<bad>': { hidden: true } } })
    expect(Object.keys(out.columns)).toEqual(['ok_col'])
  })
  test('quickLinks limited to known module ids', () => {
    const out = sanitizePrefs({ quickLinks: ['bookings', 'flights', 'not-a-module', '../etc'] })
    expect(out.quickLinks).toEqual(['bookings', 'flights'])
  })
})

describe('mergePrefs — stored overrides defaults', () => {
  test('partial stored fills from defaults', () => {
    const out = mergePrefs({ ...DEFAULT_PAGE_PREFS }, sanitizePrefs({ density: 'compact', deleteConfirm: false }))
    expect(out.density).toBe('compact')
    expect(out.deleteConfirm).toBe(false)
    expect(out.columnOrder).toEqual([])
    expect(out.defaultQuery).toEqual({})
  })
  test('stored never widens beyond sanitized shape', () => {
    const out = mergePrefs(DEFAULT_PAGE_PREFS, sanitizePrefs({ columns: { a: { hidden: true } } }))
    expect(out.columns).toEqual({ a: { hidden: true } })
  })
})
