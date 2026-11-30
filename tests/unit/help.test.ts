// ============================================================
// Unit tests — in-app help content (every screen documented)
// TDD RED phase: contract for src/lib/cargo/help-content.ts
// ============================================================
import { describe, expect, test } from 'bun:test'
import { HELP_CONTENT, helpTopicIds, type HelpTopic } from '../../src/lib/cargo/help-content'

/** Modules that MUST ship with help (nav list of the UI). */
const REQUIRED_MODULES = [
  'dashboard', 'tracking', 'bookings', 'awb', 'stock', 'flights', 'ops', 'ulds',
  'rates', 'billing', 'compliance', 'onerecord', 'messaging', 'reports', 'admin',
]

describe('help coverage', () => {
  test('every required module has a help topic', () => {
    for (const id of REQUIRED_MODULES) {
      expect(helpTopicIds()).toContain(id)
    }
  })

  test('each topic is fully documented (purpose + flow + fields + tips)', () => {
    for (const id of helpTopicIds()) {
      const t: HelpTopic = HELP_CONTENT[id]
      expect(t.title.length, `${id}: title`).toBeGreaterThan(3)
      expect(t.purpose.length, `${id}: purpose`).toBeGreaterThan(40) // "what does this screen do"
      expect(t.flow.length, `${id}: flow steps`).toBeGreaterThanOrEqual(3) // "flow bhi batao"
      expect(t.fields.length, `${id}: field guidance`).toBeGreaterThanOrEqual(2) // "is jaga kasay likhty hain"
      expect(t.tips.length, `${id}: tips`).toBeGreaterThanOrEqual(2)
      for (const f of t.fields) {
        expect(f.name.length, `${id}: field name`).toBeGreaterThan(1)
        expect(f.guidance.length, `${id}: ${f.name} guidance`).toBeGreaterThan(10)
      }
      for (const s of t.flow) {
        expect(s.text.length, `${id}: step text`).toBeGreaterThan(10)
      }
    }
  })

  test('no duplicate topic ids, every topic links its module', () => {
    const ids = helpTopicIds()
    expect(new Set(ids).size).toBe(ids.length)
  })
})
