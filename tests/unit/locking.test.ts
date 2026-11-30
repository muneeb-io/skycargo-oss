// ============================================================
// Unit tests — record edit locking (CargoSpot-style) pure logic
// TDD RED phase: contract for src/lib/cargo/locking.ts
// ============================================================
import { describe, expect, test } from 'bun:test'
import {
  HEARTBEAT_INTERVAL_MS,
  LOCK_TTL_MS,
  LockConflictError,
  computeExpiry,
  describeHold,
  isExpired,
  lockKeyFor,
} from '../../src/lib/cargo/locking'

describe('lock timing', () => {
  test('TTL is 3 heartbeat intervals (fail-safe)', () => {
    expect(LOCK_TTL_MS).toBeGreaterThanOrEqual(HEARTBEAT_INTERVAL_MS * 2)
    expect(HEARTBEAT_INTERVAL_MS).toBeLessThanOrEqual(30_000) // UI heartbeat budget
  })

  test('computeExpiry stamps now + TTL', () => {
    const before = Date.now()
    const exp = computeExpiry()
    expect(exp.getTime()).toBeGreaterThanOrEqual(before + LOCK_TTL_MS - 50)
  })

  test('isExpired', () => {
    expect(isExpired({ expiresAt: new Date(Date.now() - 1000) })).toBe(true)
    expect(isExpired({ expiresAt: new Date(Date.now() + 60_000) })).toBe(false)
    expect(isExpired({ expiresAt: new Date(Date.now() + 60_000) }, Date.now() + 120_000)).toBe(true)
  })
})

describe('lock identity', () => {
  test('lockKeyFor normalises entity ids (case, whitespace)', () => {
    expect(lockKeyFor('AWB', ' 555-12345675 ')).toBe('AWB|555-12345675')
    expect(lockKeyFor('flight', 'sqx9001')).toBe('FLIGHT|sqx9001')
  })

  test('describeHold names the holder + station (UI banner text)', () => {
    const text = describeHold({ lockedBy: 'ops.khi', lockedByName: 'Bilal', station: 'KHI', acquiredAt: new Date() })
    expect(text).toContain('ops.khi')
    expect(text).toContain('KHI')
  })

  test('LockConflictError carries 423 + holder info', () => {
    const e = new LockConflictError('AWB', '555-12345675', {
      lockedBy: 'ops.lhe',
      lockedByName: 'Ops LHE',
      station: 'LHE',
      expiresAt: new Date(Date.now() + 50_000),
    })
    expect(e.status).toBe(423)
    expect(e.holder.lockedBy).toBe('ops.lhe')
    expect(e.message).toContain('ops.lhe')
  })
})
