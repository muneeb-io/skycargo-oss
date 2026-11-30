// ============================================================
// Unit tests — Shipment lifecycle state machine (IATA FSU codes)
// ============================================================
import { describe, expect, test } from 'bun:test'
import {
  SHIPMENT_STATUSES,
  TERMINAL_STATUSES,
  canTransition,
  isTerminal,
  isValidStatus,
  nextStatuses,
  statusProgress,
  type ShipmentStatus,
} from '../../src/lib/cargo/state-machine'

describe('State machine — happy path', () => {
  const happy: ShipmentStatus[] = ['BKD', 'FOH', 'RCS', 'MAN', 'DEP', 'ARR', 'RCF', 'NFD', 'DLV']

  test('full standard lifecycle is walkable', () => {
    for (let i = 0; i < happy.length - 1; i++) {
      expect(canTransition(happy[i], happy[i + 1])).toBe(true)
    }
  })

  test('BKD -> RCS shortcut allowed (pre-cleared cargo)', () => {
    expect(canTransition('BKD', 'RCS')).toBe(true)
  })

  test('direct pickup RCF -> DLV allowed', () => {
    expect(canTransition('RCF', 'DLV')).toBe(true)
  })

  test('OFLD recovery paths: MAN and RCS', () => {
    expect(canTransition('OFLD', 'MAN')).toBe(true)
    expect(canTransition('OFLD', 'RCS')).toBe(true)
  })

  test('offload possible after manifest and even after departure', () => {
    expect(canTransition('MAN', 'OFLD')).toBe(true)
    expect(canTransition('DEP', 'OFLD')).toBe(true)
  })
})

describe('State machine — illegal transitions must be rejected', () => {
  const illegal: Array<[ShipmentStatus, ShipmentStatus]> = [
    ['BKD', 'DLV'],
    ['BKD', 'DEP'],
    ['FOH', 'DEP'],
    ['RCS', 'DLV'],
    ['RCS', 'ARR'],
    ['DEP', 'DLV'],
    ['ARR', 'DEP'],
    ['DLV', 'BKD'],
    ['CAN', 'BKD'],
    ['CCA', 'RCS'],
    ['NFD', 'DEP'],
  ]
  for (const [from, to] of illegal) {
    test(`${from} -> ${to} is forbidden`, () => {
      expect(canTransition(from, to)).toBe(false)
    })
  }
})

describe('State machine — metadata', () => {
  test('all 12 FSU statuses defined', () => {
    expect(SHIPMENT_STATUSES.length).toBe(12)
    expect(isValidStatus('RCS')).toBe(true)
    expect(isValidStatus('XYZ')).toBe(false)
    expect(isValidStatus('')).toBe(false)
    expect(isValidStatus('rcs')).toBe(false) // case sensitive, callers must normalize
  })

  test('terminal statuses cannot move anywhere', () => {
    expect(TERMINAL_STATUSES).toEqual(['DLV', 'CCA', 'CAN'])
    for (const t of TERMINAL_STATUSES) {
      expect(isTerminal(t)).toBe(true)
      expect(nextStatuses(t)).toEqual([])
    }
  })

  test('progress is monotonic along the happy path', () => {
    const happy: ShipmentStatus[] = ['BKD', 'FOH', 'RCS', 'MAN', 'DEP', 'ARR', 'RCF', 'NFD', 'DLV']
    let last = -1
    for (const s of happy) {
      const p = statusProgress(s)
      expect(p).toBeGreaterThan(last)
      expect(p).toBeLessThanOrEqual(100)
      last = p
    }
    expect(statusProgress('DLV')).toBe(100)
  })

  test('unknown status progress is 0, OFLD maps to 40', () => {
    expect(statusProgress('OFLD')).toBe(40)
    expect(statusProgress('ZZZ' as ShipmentStatus)).toBe(0)
  })
})
