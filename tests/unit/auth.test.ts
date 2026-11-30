import { afterAll, describe, expect, test } from 'bun:test'
import {
  getCaller,
  hashPassword,
  signToken,
  verifyPassword,
  verifyToken,
} from '../../src/lib/auth'
import { can } from '../../src/lib/cargo/constants'

const savedEnv = { NODE_ENV: process.env.NODE_ENV, DEMO_AUTH: process.env.DEMO_AUTH }
afterAll(() => {
  process.env.NODE_ENV = savedEnv.NODE_ENV
  if (savedEnv.DEMO_AUTH === undefined) delete process.env.DEMO_AUTH
  else process.env.DEMO_AUTH = savedEnv.DEMO_AUTH
})

describe('auth · password hashing (scrypt, salted)', () => {
  test('hash verifies for the right password only', () => {
    const stored = hashPassword('Correct-Horse-42!')
    expect(stored.startsWith('scrypt$')).toBe(true)
    expect(verifyPassword('Correct-Horse-42!', stored)).toBe(true)
    expect(verifyPassword('wrong', stored)).toBe(false)
  })

  test('same password hashes differently (unique salt)', () => {
    expect(hashPassword('x')).not.toBe(hashPassword('x'))
  })

  test('corrupted/malformed stored values never throw', () => {
    expect(verifyPassword('x', '')).toBe(false)
    expect(verifyPassword('x', 'plain')).toBe(false)
    expect(verifyPassword('x', 'md5$aa$bb')).toBe(false)
    expect(verifyPassword('x', 'scrypt$zz$$')).toBe(false)
  })
})

describe('auth · HMAC session tokens', () => {
  const payload = { sub: 'u1', username: 'ops1', role: 'AIRLINE_STAFF' as const, station: 'LHE' }

  test('sign → verify roundtrip', () => {
    const tok = signToken(payload, 60)
    const p = verifyToken(tok)
    expect(p?.username).toBe('ops1')
    expect(p?.role).toBe('AIRLINE_STAFF')
    expect(p?.exp).toBeGreaterThan(Math.floor(Date.now() / 1000))
  })

  test('expired token rejected (ttl 0 seconds)', () => {
    const tok = signToken(payload, -1)
    expect(verifyToken(tok)).toBeNull()
  })

  test('tampered payload/signature rejected — no weak-mode fallback', () => {
    const tok = signToken(payload, 60)
    const [body, sig] = tok.split('.')
    const evil = Buffer.from(JSON.stringify({ ...payload, role: 'ADMIN' })).toString('base64url')
    expect(verifyToken(`${evil}.${sig}`)).toBeNull() // body swapped
    expect(verifyToken(`${body}.AAAA${sig}`)).toBeNull() // sig mutated
    expect(verifyToken('garbage')).toBeNull()
    expect(verifyToken('')).toBeNull()
  })
})

describe('auth · getCaller trust boundary (PENTEST-F5)', () => {
  test('valid Bearer token wins', () => {
    const tok = signToken({ sub: 'u1', username: 'mgmt1', role: 'MANAGEMENT' }, 60)
    const req = new Request('http://x/', { headers: { authorization: `Bearer ${tok}` } })
    const c = getCaller(req)
    expect(c.mode).toBe('token')
    expect(c.role).toBe('MANAGEMENT')
  })

  test('INVALID Bearer token fails CLOSED to guest — never falls through to demo headers', () => {
    const req = new Request('http://x/', {
      headers: { authorization: 'Bearer tampered', 'x-user-role': 'ADMIN' },
    })
    const c = getCaller(req)
    expect(c.mode).toBe('guest')
    expect(c.role).toBe('GUEST')
  })

  test('canonical demo role honored only when demo mode is allowed', () => {
    process.env.NODE_ENV = 'test' // non-production → demo allowed
    const req = new Request('http://x/', { headers: { 'x-user-role': 'GHA', 'x-username': 'gha1', 'x-station': 'LHE' } })
    const c = getCaller(req)
    expect(c.mode).toBe('demo')
    expect(c.role).toBe('GHA')
    expect(c.username).toBe('gha1')
  })

  test('non-canonical role header fails closed to GUEST (spoof attempt)', () => {
    process.env.NODE_ENV = 'test'
    const req = new Request('http://x/', { headers: { 'x-user-role': 'SUPERADMIN' } })
    expect(getCaller(req).role).toBe('GUEST')
  })

  test('PRODUCTION gate: demo headers ignored unless DEMO_AUTH=1 is explicitly set', () => {
    const req = new Request('http://x/', { headers: { 'x-user-role': 'ADMIN' } })
    process.env.NODE_ENV = 'production'
    delete process.env.DEMO_AUTH
    expect(getCaller(req).mode).toBe('guest') // spoof blocked in prod
    process.env.DEMO_AUTH = '1'
    expect(getCaller(req).mode).toBe('demo') // explicit opt-in works
  })
})

describe('rbac · can() permission matrix', () => {
  test('ADMIN is a superset; GUEST nearly empty', () => {
    expect(can('ADMIN', 'user.manage')).toBe(true)
    expect(can('ADMIN', 'anything.at.all')).toBe(true)
    expect(can('GUEST', 'booking.read')).toBe(false)
    expect(can('GUEST', 'shipment.track')).toBe(true) // public tracking only
  })

  test('AGENT owns bookings but cannot manage users or billing', () => {
    expect(can('AGENT', 'booking.create')).toBe(true)
    expect(can('AGENT', 'user.manage')).toBe(false)
    expect(can('AGENT', 'billing.manage')).toBe(false)
    expect(can('AGENT', 'quote.read')).toBe(true)
  })

  test('GHA builds manifests but cannot update rates', () => {
    expect(can('GHA', 'flight.manifest')).toBe(true)
    expect(can('GHA', 'rate.manage')).toBe(false)
  })
})
