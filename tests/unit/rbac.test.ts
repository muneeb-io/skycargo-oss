// ============================================================
// Unit tests — RBAC permission matrix (`can`) + reference generators
// ============================================================
import { describe, expect, test } from 'bun:test'
import { bookingRef, can, checkWeightBalance, claimRef, makeReference, padSeq, type Role } from '../../src/lib/cargo/constants'

describe('RBAC matrix — legitimate access', () => {
  const cases: Array<[Role, string, boolean]> = [
    ['ADMIN', 'anything.at.all', true],
    ['ADMIN', 'user.manage', true],
    ['AIRLINE_STAFF', 'booking.create', true],
    ['AIRLINE_STAFF', 'awb.create', true],
    ['AIRLINE_STAFF', 'awb.status', true],
    ['AIRLINE_STAFF', 'rate.read', true],
    ['AIRLINE_STAFF', 'user.manage', false], // admin only
    ['GHA', 'uld.build', true],
    ['GHA', 'awb.status', true],
    ['GHA', 'awb.create', false],
    ['GHA', 'booking.create', false],
    ['AGENT', 'booking.create', true], // own-scoped
    ['AGENT', 'awb.create', true],
    ['AGENT', 'awb.status', false], // only GHA/staff post FSU
    ['AGENT', 'flight.create', false],
    ['MANAGEMENT', 'awb.read', true],
    ['MANAGEMENT', 'awb.create', false],
    ['MANAGEMENT', 'report.read', true],
  ]
  for (const [role, perm, expected] of cases) {
    test(`${role} ${expected ? 'CAN' : 'CANNOT'} ${perm}`, () => {
      expect(can(role, perm)).toBe(expected)
    })
  }
})

describe('RBAC — wildcard safety (security regression)', () => {
  test('booking.* must NOT match permissions outside the booking namespace', () => {
    // regression: startsWith('booking') used to match 'bookinghouse.create'
    expect(can('AIRLINE_STAFF', 'bookinghouse.create')).toBe(false)
    expect(can('GHA', 'uldx.create')).toBe(false)
  })

  test('unknown role is denied by default', () => {
    expect(can('GUEST' as Role, 'awb.read')).toBe(false)
    expect(can('GUEST' as Role, 'shipment.track')).toBe(true) // public tracking only
  })

  test('empty permission string denied (except ADMIN)', () => {
    expect(can('AGENT', '')).toBe(false)
    expect(can('ADMIN', '')).toBe(true)
  })
})

describe('Reference generators', () => {
  test('format with year and zero padding', () => {
    expect(bookingRef(1)).toMatch(/^BKG-\d{4}-00001$/)
    expect(claimRef(42)).toMatch(/^CLM-\d{4}-0042$/)
    expect(makeReference('TST', 123456, 5)).toMatch(/^TST-\d{4}-123456$/) // overflows width gracefully
  })

  test('padSeq', () => {
    expect(padSeq(7, 4)).toBe('0007')
    expect(padSeq(123456, 3)).toBe('123456')
  })
})

describe('Weight & balance check', () => {
  const base = {
    aircraftMaxPayloadKg: 24000,
    aircraftMaxVolumeM3: 120,
    totalPayloadKg: 20000,
    totalVolumeM3: 100,
    uldAssignments: [{ position: '1L', weightKg: 5000 }],
  }
  test('ok within limits, utilization percentages sane', () => {
    const r = checkWeightBalance(base)
    expect(r.ok).toBe(true)
    expect(r.warnings).toEqual([])
    expect(r.payloadUtilizationPct).toBeCloseTo(83.3, 1)
  })

  test('payload overload warned', () => {
    const r = checkWeightBalance({ ...base, totalPayloadKg: 25000 })
    expect(r.ok).toBe(false)
    expect(r.warnings[0]).toContain('exceeds max')
  })

  test('volume overload warned', () => {
    const r = checkWeightBalance({ ...base, totalVolumeM3: 130 })
    expect(r.ok).toBe(false)
    expect(r.warnings[0]).toContain('Volume')
  })

  test('duplicate ULD positions detected', () => {
    const r = checkWeightBalance({
      ...base,
      uldAssignments: [
        { position: '1L', weightKg: 1000 },
        { position: '1L', weightKg: 2000 },
        { position: '2R', weightKg: 1000 },
      ],
    })
    expect(r.ok).toBe(false)
    expect(r.warnings.join(' ')).toContain('Duplicate ULD positions: 1L')
  })
})
