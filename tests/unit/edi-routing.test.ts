// ============================================================
// UNIT — EDI routing resolver (station > zone > global, legs)
// Admin story: "origin/destination per messages send karne hain;
// station/zone/airport-wise settings chahiye."
// ============================================================
import { describe, expect, test } from 'bun:test'
import {
  resolveRoutes,
  type RoutingRuleRow,
  type EdiAddressRow,
} from '../../src/lib/cargo/edi-routing'

const addr = (
  id: string,
  code: string,
  station: string | null,
  zoneCode: string | null,
  channel = 'SITA',
): EdiAddressRow => ({
  id,
  code,
  channel,
  endpoint: channel === 'SMTP' ? `${code.toLowerCase()}@skycargo.example` : code,
  partyName: `Party ${code}`,
  station,
  zoneCode,
  priority: 100,
  active: true,
})

const rule = (
  id: string,
  messageType: string,
  leg: string,
  scope: string,
  scopeValue: string,
  addressId: string,
  priority = 100,
): RoutingRuleRow => ({
  id,
  messageType,
  leg,
  scope,
  scopeValue,
  addressId,
  priority,
  active: true,
})

const BOOK: EdiAddressRow[] = [
  addr('a-lhe', 'LHESQXA', 'LHE', null),
  addr('a-khi', 'KHISQXA', 'KHI', null),
  addr('a-dxb', 'DXBSQXA', 'DXB', null),
  addr('a-gcc', 'GCCSQXA', null, 'GCC'),
  addr('a-hq', 'LHESQXC', null, null), // global network control
  { ...addr('a-old', 'OLDSQXA', 'LHE', null), active: false },
]

// zones: LHE in PK-NORTH, KHI in PK-SOUTH, DXB in GCC
const ZONES: Record<string, string> = {
  LHE: 'PK-NORTH',
  KHI: 'PK-SOUTH',
  DXB: 'GCC',
  FRA: 'EUROPE',
}

const RULES: RoutingRuleRow[] = [
  rule('r1', 'FWB', 'DESTINATION', 'STATION', 'DXB', 'a-dxb', 10),
  rule('r2', 'FWB', 'DESTINATION', 'ZONE', 'PK-SOUTH', 'a-khi', 20),
  rule('r3', 'FWB', 'DESTINATION', 'GLOBAL', '*', 'a-hq', 90),
  rule('r4', 'FSU', 'ORIGIN', 'GLOBAL', '*', 'a-hq', 10),
  rule('r5', 'FSU', 'DESTINATION', 'ZONE', 'GCC', 'a-gcc', 20),
  rule('r6', 'FSU', 'ANY', 'STATION', 'LHE', 'a-lhe', 30),
  rule('r7', 'FMA', 'ORIGIN', 'STATION', 'LHE', 'a-lhe', 5),
]

describe('edi routing resolver', () => {
  test('FWB LHE->DXB hits destination station rule first, then global fallback', () => {
    const hits = resolveRoutes(RULES, BOOK, ZONES, { messageType: 'FWB', origin: 'LHE', destination: 'DXB' })
    expect(hits.map((h) => h.code)).toEqual(['DXBSQXA', 'LHESQXC'])
    expect(hits[0].via.scope).toBe('STATION')
    expect(hits[0].via.leg).toBe('DESTINATION')
    expect(hits[1].via.scope).toBe('GLOBAL')
  })

  test('FSU LHE->KHI: origin station rule, HQ global, then destination zone rule (PK-SOUTH)', () => {
    const hits = resolveRoutes(RULES, BOOK, ZONES, { messageType: 'FSU', origin: 'LHE', destination: 'KHI' })
    expect(hits.map((h) => h.code)).toEqual(['LHESQXA', 'LHESQXC'])
  })

  test('FSU LHE->DXB: station rule beats global on origin leg, GCC zone on destination leg', () => {
    const hits = resolveRoutes(RULES, BOOK, ZONES, { messageType: 'FSU', origin: 'LHE', destination: 'DXB' })
    expect(hits.map((h) => h.code)).toEqual(['LHESQXA', 'LHESQXC', 'GCCSQXA'])
  })

  test('ANY-leg station rule fires on origin side too', () => {
    const hits = resolveRoutes(RULES, BOOK, ZONES, { messageType: 'FSU', origin: 'LHE', destination: 'KHI' })
    expect(hits.some((h) => h.code === 'LHESQXA')).toBe(true)
  })

  test('no matching rule yields empty recipient list (not an error)', () => {
    const hits = resolveRoutes(RULES, BOOK, ZONES, { messageType: 'CCA', origin: 'SIN', destination: 'FRA' })
    expect(hits).toEqual([])
  })

  test('inactive addresses are skipped even when a rule targets them', () => {
    const rules: RoutingRuleRow[] = [rule('rx', 'FHL', 'DESTINATION', 'STATION', 'DXB', 'a-old')]
    const hits = resolveRoutes(rules, BOOK, ZONES, { messageType: 'FHL', origin: 'LHE', destination: 'DXB' })
    expect(hits).toEqual([])
  })

  test('origin == destination delivers the station address once (dedupe)', () => {
    const rules: RoutingRuleRow[] = [
      rule('ry', 'FSU', 'ANY', 'STATION', 'KHI', 'a-khi'),
    ]
    const hits = resolveRoutes(rules, BOOK, ZONES, { messageType: 'FSU', origin: 'KHI', destination: 'KHI' })
    expect(hits).toHaveLength(1)
    expect(hits[0].code).toBe('KHISQXA')
  })

  test('zone match only fires when the station actually belongs to that zone', () => {
    const rules: RoutingRuleRow[] = [rule('rz', 'FMA', 'DESTINATION', 'ZONE', 'GCC', 'a-gcc')]
    const toFRA = resolveRoutes(rules, BOOK, ZONES, { messageType: 'FMA', origin: 'LHE', destination: 'FRA' })
    expect(toFRA).toEqual([]) // FRA is EUROPE, not GCC
    const toDXB = resolveRoutes(rules, BOOK, ZONES, { messageType: 'FMA', origin: 'LHE', destination: 'DXB' })
    expect(toDXB.map((h) => h.code)).toEqual(['GCCSQXA'])
  })
})
