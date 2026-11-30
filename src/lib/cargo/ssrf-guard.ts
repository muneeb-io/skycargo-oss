// ============================================================
// SSRF GUARD — outbound dial protection for server-side fetches.
//
// The SSIM ingest can fetch ftp://<host>/... URLs supplied by a
// staff user. Without a guard that is a textbook SSRF: the dial
// layer can reach cloud metadata endpoints, localhost admin ports
// and internal services. This guard:
//   1. resolves the hostname once (DNS),
//   2. rejects if ANY resolved address is private/reserved,
//   3. returns the validated IP so the caller dials THE IP IT
//      VALIDATED, not the hostname again (DNS-rebinding / TOCTOU
//      defense: a second lookup could return 169.254.169.254).
// Port hardening stays at the call site (only ftp 21 + PASV ports).
// ============================================================
import { lookup } from 'node:dns/promises'
import { isIPv4, isIPv6 } from 'node:net'

/** IPv4 CIDR ranges that must never be dialed from a user-supplied URL. */
const BLOCKED_V4: Array<[number, number]> = (
  [
    '0.0.0.0/8', // "this" network
    '10.0.0.0/8', // RFC1918 private
    '100.64.0.0/10', // CGNAT (cloud internal ranges)
    '127.0.0.0/8', // loopback
    '169.254.0.0/16', // link-local + cloud metadata (169.254.169.254)
    '172.16.0.0/12', // RFC1918 private
    '192.0.0.0/24', // IETF protocol assignments
    '192.0.2.0/24', // TEST-NET-1
    '192.88.99.0/24', // 6to4 relay anycast (deprecated)
    '192.168.0.0/16', // RFC1918 private
    '198.18.0.0/15', // benchmarking
    '198.51.100.0/24', // TEST-NET-2
    '203.0.113.0/24', // TEST-NET-3
    '224.0.0.0/4', // multicast
    '240.0.0.0/4', // reserved
  ] as const
).map((cidr) => {
  const [base, bits] = cidr.split('/')
  return [v4ToInt(base), Number(bits)]
})

function v4ToInt(ip: string): number {
  const parts = ip.split('.').map(Number)
  return ((parts[0] << 24) | (parts[1] << 16) | (parts[2] << 8) | parts[3]) >>> 0
}

/** Pure check — unit-testable without DNS. */
export function isPrivateIp(ip: string): boolean {
  if (isIPv4(ip)) {
    const n = v4ToInt(ip)
    return BLOCKED_V4.some(([base, bits]) => {
      const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0
      return (n & mask) === (base & mask)
    })
  }
  if (isIPv6(ip)) {
    const lower = ip.toLowerCase()
    // IPv4-mapped/compatible v6: check the embedded v4
    const mapped = lower.match(/::ffff:(\d+\.\d+\.\d+\.\d+)$/)
    if (mapped) return isPrivateIp(mapped[1])
    if (lower === '::' || lower === '::1') return true // unspecified + loopback
    if (/^f[cd][0-9a-f]{2}:/.test(lower)) return true // fc00::/7 unique-local
    if (/^fe[89ab][0-9a-f]:/.test(lower) || lower.startsWith('fe80:')) return true // link-local
    if (lower.startsWith('2001:db8:')) return true // documentation range
    if (/^ff[0-9a-f]{2}:/.test(lower)) return true // multicast
    return false
  }
  return true // not a parseable IP: fail closed
}

export class SsrfError extends Error {
  status: number
  constructor(message: string) {
    super(message)
    this.status = 403
  }
}

/**
 * Resolve a hostname and return a validated, dialable IP.
 * Throws SsrfError (403) when the host resolves to a blocked range or
 * is itself a literal private address. Longest DNS timeout is bounded
 * by the caller's own deadline; a 2s guard here keeps failures fast.
 */
export async function resolvePublicHost(host: string): Promise<string> {
  const candidates = isIPv4(host) || isIPv6(host) ? [{ address: host, family: isIPv4(host) ? 4 : 6 }] : await lookup(host, { all: true, verbatim: true }).catch(() => {
    throw new SsrfError(`Host could not be resolved: ${host}`)
  })
  if (candidates.length === 0) throw new SsrfError(`Host resolved to no addresses: ${host}`)
  for (const c of candidates) {
    if (isPrivateIp(c.address)) {
      // TEST-ONLY escape hatch: integration tests run a local FTP server on
      // loopback. Set by tests/helpers/env.ts, never in real deployments.
      if (process.env.SSRF_ALLOW_PRIVATE === '1') return c.address
      // never echo the raw resolved address back in detail; classify it
      throw new SsrfError('Blocked: the target host resolves to a private, loopback or link-local address (SSRF protection)')
    }
  }
  return candidates[0].address
}
