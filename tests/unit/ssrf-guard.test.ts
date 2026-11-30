// ============================================================
// UNIT — SSRF guard: private/reserved IP classification (pure fn)
// Regression lock: the SSIM ftp:// ingest must never dial internal
// ranges (metadata 169.254.169.254, loopback admin ports, RFC1918).
// ============================================================
import { describe, expect, test } from 'bun:test'
import { isPrivateIp } from '../../src/lib/cargo/ssrf-guard'

describe('ssrf guard isPrivateIp', () => {
  test('blocks RFC1918 + loopback + metadata ranges', () => {
    for (const ip of [
      '10.1.2.3',
      '172.16.0.1',
      '172.31.255.255',
      '192.168.1.1',
      '127.0.0.1',
      '169.254.169.254', // cloud metadata
      '100.64.0.10', // CGNAT
      '0.0.0.0',
      '224.0.0.1', // multicast
      '240.0.0.1', // reserved
      '192.0.2.44', // TEST-NET-1
    ]) {
      expect(isPrivateIp(ip)).toBe(true)
    }
  })

  test('allows public addresses', () => {
    for (const ip of ['8.8.8.8', '1.1.1.1', '93.184.216.34', '203.0.113.255' /* TEST-NET-3 is blocked: see below */]) {
      // 203.0.113.0/24 is documentation-reserved: it must be blocked
      if (ip === '203.0.113.255') {
        expect(isPrivateIp(ip)).toBe(true)
      } else {
        expect(isPrivateIp(ip)).toBe(false)
      }
    }
  })

  test('blocks IPv6 loopback, unique-local and link-local', () => {
    for (const ip of ['::1', '::', 'fc00::1', 'fd12:3456:789a::1', 'fe80::1', '2001:db8::10', 'ff02::1']) {
      expect(isPrivateIp(ip)).toBe(true)
    }
  })

  test('blocks IPv4-mapped IPv6 carrying a private v4', () => {
    expect(isPrivateIp('::ffff:169.254.169.254')).toBe(true)
    expect(isPrivateIp('::ffff:10.0.0.5')).toBe(true)
    expect(isPrivateIp('::ffff:8.8.8.8')).toBe(false)
  })

  test('fails closed on garbage input', () => {
    expect(isPrivateIp('not-an-ip')).toBe(true)
    expect(isPrivateIp('')).toBe(true)
    expect(isPrivateIp('300.300.300.300')).toBe(true)
  })
})
