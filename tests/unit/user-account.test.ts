// ============================================================
// Unit tests · user-account pure lib (lib/cargo/user-account.ts)
// The shared validation brain of the two account pages: password
// policy, name composition, username normalisation, role partition.
// ============================================================
import { describe, expect, test } from 'bun:test'
import {
  STAFF_ROLES, isStaffRole, passwordPolicy, pwdExpired, PWD_TTL_DAYS,
  composeName, normalizeUsername, isLandingModule, isStationCode,
} from '../../src/lib/cargo/user-account'

describe('passwordPolicy', () => {
  test('accepts a compliant password', () => {
    expect(passwordPolicy('CargoOps123').ok).toBe(true)
    expect(passwordPolicy('demo1234').ok).toBe(true)
  })
  test('rejects short passwords', () => {
    const r = passwordPolicy('ab1')
    expect(r.ok).toBe(false)
    expect(r.msg).toContain('8')
  })
  test('rejects letters-only and digits-only', () => {
    expect(passwordPolicy('abcdefgh').ok).toBe(false)
    expect(passwordPolicy('12345678').ok).toBe(false)
  })
  test('rejects common-password blocklist entries', () => {
    expect(passwordPolicy('password1').ok).toBe(false)
    expect(passwordPolicy('12345678x').ok).toBe(false)
    expect(passwordPolicy('Qwertyui9').ok).toBe(false)
  })
})

describe('pwdExpired (No Pwd Expiration + 90d TTL)', () => {
  const daysAgo = (n: number) => new Date(Date.now() - n * 24 * 3600 * 1000)
  test('never set → not expired', () => {
    expect(pwdExpired(null, false)).toBe(false)
  })
  test('no-expiration flag suppresses expiry', () => {
    expect(pwdExpired(daysAgo(PWD_TTL_DAYS + 30), true)).toBe(false)
  })
  test('fresh password → not expired', () => {
    expect(pwdExpired(daysAgo(10), false)).toBe(false)
  })
  test('older than the TTL → expired', () => {
    expect(pwdExpired(daysAgo(PWD_TTL_DAYS + 1), false)).toBe(true)
  })
})

describe('composeName (Last, First M.I.)', () => {
  test('with middle initial → dot appended, uppercased', () => {
    expect(composeName('Raza', 'Ahmed', 'k')).toBe('Raza, Ahmed K.')
    expect(composeName('Raza', 'Ahmed', 'K.')).toBe('Raza, Ahmed K.')
  })
  test('without middle initial → no trailing dot', () => {
    expect(composeName('Sheikh', 'Imran', '')).toBe('Sheikh, Imran')
    expect(composeName('Sheikh', 'Imran', null)).toBe('Sheikh, Imran')
  })
})

describe('normalizeUsername', () => {
  test('lowercases and strips whitespace', () => {
    expect(normalizeUsername(' Ops.KHI ')).toBe('ops.khi')
    expect(normalizeUsername('New User')).toBe('newuser')
  })
})

describe('role partition of the two pages', () => {
  test('staff roles cover airline-side identities incl. GSA', () => {
    expect(STAFF_ROLES).toContain('AIRLINE_STAFF')
    expect(STAFF_ROLES).toContain('GHA')
    expect(STAFF_ROLES).toContain('GSA')
    expect(STAFF_ROLES).not.toContain('AGENT')
    expect(STAFF_ROLES).not.toContain('GUEST')
  })
  test('isStaffRole gate agrees with the list', () => {
    expect(isStaffRole('GSA')).toBe(true)
    expect(isStaffRole('AGENT')).toBe(false)
    expect(isStaffRole('nope')).toBe(false)
  })
})

describe('whitelists', () => {
  test('landing modules accept known ids and reject junk', () => {
    expect(isLandingModule('bookings')).toBe(true)
    expect(isLandingModule('user-accounts')).toBe(true)
    expect(isLandingModule('agent-users')).toBe(true)
    expect(isLandingModule('../secret')).toBe(false)
    expect(isLandingModule('')).toBe(false)
  })
  test('station codes are IATA 3-letter uppercase', () => {
    expect(isStationCode('LHE')).toBe(true)
    expect(isStationCode('lhe')).toBe(false)
    expect(isStationCode('LHEX')).toBe(false)
    expect(isStationCode('')).toBe(false)
  })
})
