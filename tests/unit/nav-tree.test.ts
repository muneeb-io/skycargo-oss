import { describe, expect, test } from 'bun:test'
import {
  ancestorsOf,
  accordionNext,
  autoExtendNext,
  type NavNode,
} from '../../src/lib/nav-tree'

/**
 * Fixture mirrors the real SKYCARGO menu tree shape:
 * two root groups (ops has Export/Import subgroups, finance is flat).
 */
const icon = (() => null) as never
const tree: NavNode[] = [
  { type: 'item', id: 'dashboard' },
  {
    type: 'group', id: 'operations', label: 'Operations', icon,
    items: [],
    subgroups: [
      { id: 'export', label: 'Export', icon, items: [{ id: 'booking' }, { id: 'awb' }] },
      { id: 'import', label: 'Import', icon, items: [{ id: 'arrival' }] },
    ],
  },
  {
    type: 'group', id: 'finance', label: 'Finance', icon,
    items: [{ id: 'billing' }, { id: 'cra' }],
    subgroups: [],
  },
]

describe('nav-tree · ancestorsOf (auto-extend path)', () => {
  test('leaf inside a subgroup returns group + subgroup in order', () => {
    expect(ancestorsOf(tree, 'booking')).toEqual(['operations', 'export'])
  })

  test('leaf in a flat group returns just the group', () => {
    expect(ancestorsOf(tree, 'billing')).toEqual(['finance'])
  })

  test('top-level item has no ancestors', () => {
    expect(ancestorsOf(tree, 'dashboard')).toEqual([])
  })

  test('unknown id returns empty (no crash)', () => {
    expect(ancestorsOf(tree, 'nope')).toEqual([])
  })

  test('a leaf may appear under two menus — all ancestors returned', () => {
    const dual: NavNode[] = [
      { type: 'item', id: 'billing' },
      { type: 'group', id: 'import-menu', label: 'Import', icon, items: [{ id: 'billing' }], subgroups: [] },
    ]
    expect(ancestorsOf(dual, 'billing')).toEqual(['import-menu'])
  })
})

describe('nav-tree · accordionNext (auto-retract siblings)', () => {
  test('opening a root group closes the other root groups', () => {
    const prev = { operations: true, finance: false }
    const next = accordionNext(prev, 'finance', tree)
    expect(next.finance).toBe(true)
    expect(next.operations).toBe(false)
  })

  test('opening a subgroup closes its sibling subgroups but keeps parents', () => {
    const prev = { operations: true, export: true }
    const next = accordionNext(prev, 'import', tree)
    expect(next.import).toBe(true)
    expect(next.export).toBe(false)
    expect(next.operations).toBe(true) // parent stays open
  })

  test('closing (retract) a group does not touch siblings', () => {
    const prev = { operations: true, finance: false }
    const next = accordionNext(prev, 'operations', tree)
    expect(next.operations).toBe(false)
    expect(next.finance).toBe(false) // untouched
  })

  test('opening a subgroup whose siblings are closed keeps them closed', () => {
    const prev = { operations: true, export: false, import: false }
    const next = accordionNext(prev, 'export', tree)
    expect(next.export).toBe(true)
    expect(next.import).toBe(false)
  })
})

describe('nav-tree · autoExtendNext (open active branch)', () => {
  test('opens the whole parent chain of the active leaf', () => {
    const prev = { operations: false, export: false }
    const next = autoExtendNext(prev, 'awb', tree)
    expect(next).not.toBeNull()
    expect(next!.operations).toBe(true)
    expect(next!.export).toBe(true)
  })

  test('returns null when nothing needs to change (no re-render)', () => {
    const prev = { operations: true, export: true }
    expect(autoExtendNext(prev, 'awb', tree)).toBeNull()
  })

  test('deep-link straight to a flat-group leaf opens only that group', () => {
    const prev = { finance: false }
    const next = autoExtendNext(prev, 'cra', tree)
    expect(next).toEqual({ finance: true })
  })

  test('top-level active item never mutates state', () => {
    const prev = { operations: false }
    expect(autoExtendNext(prev, 'dashboard', tree)).toBeNull()
  })
})
