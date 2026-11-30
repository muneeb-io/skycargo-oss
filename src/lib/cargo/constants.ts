// ============================================================
// Shared constants, reference-number generators and helpers
// ============================================================

export const CARRIER = {
  code: 'SQX',
  name: 'SkyCargo Express',
  prefix: '555',
  hq: 'LHE', // Lahore · home base
}

export const COMMODITY_CODES: Record<string, string> = {
  GEN: 'General Cargo',
  PER: 'Perishable',
  VAL: 'Valuable Cargo',
  HEA: 'Heavy Cargo',
  DGR: 'Dangerous Goods',
  AOG: 'Aircraft on Ground',
  HUM: 'Human Remains',
  AVI: 'Live Animals',
  EAT: 'Foodstuff (Edibles)',
  PHI: 'Pharmaceuticals',
}

export const SPECIAL_HANDLING_CODES: Record<string, string> = {
  PER: 'Perishable',
  VAL: 'Valuable',
  HEA: 'Heavy',
  DGR: 'Dangerous Goods',
  AVI: 'Live Animals',
  EAT: 'Edibles',
  ICE: 'Cool/Refrigerated',
  BIG: 'Oversized',
  CAO: 'Cargo Aircraft Only',
}

/** Reference generators · collision-safe enough for a single-node deployment. */
export function makeReference(prefix: string, seq: number, width = 5): string {
  const year = new Date().getFullYear()
  return `${prefix}-${year}-${String(seq).padStart(width, '0')}`
}

export function bookingRef(seq: number): string {
  return makeReference('BKG', seq, 5)
}
export function discrepancyRef(seq: number): string {
  return makeReference('DIS', seq, 4)
}
export function deliveryRef(seq: number): string {
  return makeReference('DO', seq, 5)
}
export function claimRef(seq: number): string {
  return makeReference('CLM', seq, 4)
}

/** Simple in-memory sequence helper per table (uses count query upstream). */
export function padSeq(n: number, width: number): string {
  return String(n).padStart(width, '0')
}

export const FLIGHT_STATUS_LABELS: Record<string, string> = {
  SCHEDULED: 'Scheduled',
  BOARDING: 'Boarding',
  DEPARTED: 'Departed',
  ARRIVED: 'Arrived',
  CLOSED: 'Closed',
}

export const BOOKING_STATUS_LABELS: Record<string, string> = {
  PENDING: 'Pending',
  CONFIRMED: 'Confirmed',
  REJECTED: 'Rejected',
  CANCELLED: 'Cancelled',
  COMPLETED: 'Completed',
}

/** Outbound protocol modes · see lib/cargo/protocol.ts (Admin → Protocol).
 * Defined here (client-safe) so UI components never import the server-side
 * db-bound protocol module. */
export type ProtocolMode = 'CIMP' | 'ONE_RECORD' | 'BOTH'
export const PROTOCOL_MODES: readonly ProtocolMode[] = ['CIMP', 'ONE_RECORD', 'BOTH'] as const

/** Role permission matrix · resource action gating (RBAC).
 * SECURITY FIX (P-16):
 *  - wildcard matching is now segment-exact: 'booking.*' matches
 *    'booking.create' but NOT 'bookinghouse.create'
 *  - '*.read' style patterns now actually work (MANAGEMENT was broken)
 *  - new GUEST role: unauthenticated callers can only track shipments
 *  - 'own' suffix (booking.*own) marks ownership-scoped permissions
 */
export type Role = 'ADMIN' | 'AIRLINE_STAFF' | 'GHA' | 'GSA' | 'AGENT' | 'MANAGEMENT' | 'GUEST'

export const RBAC: Record<Role, { can: string[] }> = {
  ADMIN: { can: ['*'] },
  AIRLINE_STAFF: {
    can: ['booking.*', 'awb.*', 'flight.*', 'uld.*', 'rate.read', 'rate.manage', 'quote.read', 'message.*', 'discrepancy.*', 'delivery.*', 'participant.read', 'participant.manage', 'claim.*', 'embargo.*', 'allotment.*', 'user.read', 'report.*', 'schedule.*', 'shipment.track', 'stock.*', 'lock.*', 'billing.read', 'billing.manage'],
  },
  GHA: { can: ['booking.read', 'awb.read', 'awb.status', 'flight.read', 'flight.manifest', 'uld.*', 'discrepancy.*', 'delivery.*', 'participant.read', 'rate.read', 'claim.read', 'embargo.read', 'report.read', 'shipment.track', 'stock.read', 'lock.read'] },
  // GSA (General Sales Agent) = airline's outsourced sales desk · sells
  // capacity on the airline's behalf (bookings + quotes) but never touches
  // warehouse acceptance or billing settlement. Created on the STAFF page
  // (GHA/GSA/Airline partition), unlike AGENT (own-tenant forwarder).
  GSA: { can: ['booking.*', 'quote.read', 'rate.read', 'flight.read', 'allotment.read', 'shipment.track', 'participant.read', 'embargo.read', 'report.read', 'stock.read', 'uld.read'] },
  AGENT: { can: ['booking.*own', 'booking.read', 'awb.read', 'awb.create', 'rate.read', 'quote.read', 'flight.read', 'shipment.track', 'claim.create', 'claim.read', 'participant.read', 'discrepancy.read', 'delivery.read', 'embargo.read', 'allotment.read', 'uld.read', 'lock.read'] },
  MANAGEMENT: { can: ['*.read', 'report.*', 'rate.read', 'quote.read', 'claim.update', 'shipment.track', 'lock.read'] },
  GUEST: { can: ['shipment.track'] },
}

/**
 * Segment-exact permission match.
 * 'booking.*'   matches 'booking.create', 'booking.cancel' (trailing wildcard)
 * '*.read'      matches 'awb.read', 'flight.read' (mid wildcard = one segment)
 * '*'           matches everything (ADMIN)
 * 'awb.status'  matches only exactly 'awb.status'
 */
function matchesPattern(pattern: string, permission: string): boolean {
  if (pattern === '*') return true
  const pSeg = pattern.split('.')
  const uSeg = permission.split('.')
  for (let i = 0; i < pSeg.length; i += 1) {
    if (pSeg[i] === '*') {
      if (i === pSeg.length - 1) return true // trailing wildcard consumes the rest
      continue // mid-pattern wildcard matches exactly one segment
    }
    if (uSeg[i] !== pSeg[i]) return false
  }
  return pSeg.length === uSeg.length
}

export function can(role: Role, permission: string): boolean {
  if (!permission) return role === 'ADMIN'
  const perms = RBAC[role]?.can ?? []
  // 'own'-suffixed patterns (booking.*own) grant the capability itself;
  // ownership enforcement happens in scopeParticipantId() at the route layer.
  return perms.some((p) => matchesPattern(p.replace(/own$/, ''), permission))
}

/** Does this role hold the permission only within its own tenant scope? */
export function isOwnScoped(role: Role, permission: string): boolean {
  const perms = RBAC[role]?.can ?? []
  return perms.some((p) => p.endsWith('own') && matchesPattern(p.replace(/own$/, ''), permission))
}

/**
 * SECURITY FIX (QA-R1): UI module visibility per role · every sidebar
 * module declares the permission it needs. The shell hides modules the
 * caller cannot use, and the API enforces the same permissions
 * server-side (defense in depth · hiding alone is NOT security).
 */
export const MODULE_ACCESS: Record<string, string> = {
  dashboard: 'shipment.track',
  tracking: 'shipment.track',
  bookings: 'booking.read',
  awb: 'awb.read',
  // Export Acceptance is performed by the GHA / airline staff holding the
  // FSU-driving 'awb.status' permission · agents cannot accept shipments.
  acceptance: 'awb.status',
  stock: 'stock.read',
  flights: 'flight.read',
  // Flight Movement Control rides flight.read: the classic tails x timeline
  // board is an ops-view over the same flight data (agents included, read-only).
  movement: 'flight.read',
  // Aircraft Profiling rides flight.read: every ops role may VIEW the default
  // load config (agents plan against it), while write access stays
  // flight.manage at the API (airline staff / admin only).
  aircraft: 'flight.read',
  ops: 'delivery.read',
  ulds: 'uld.read',
  'uld-assignment': 'uld.read',
  rates: 'rate.read',
  billing: 'report.read',
  compliance: 'embargo.read',
  // NOTE: ONE Record is no longer a sidebar module · protocol selection
  // (C-IMP vs ONE Record) is an Admin → Protocol backend setting.
  messaging: 'message.read',
  reports: 'report.read',
  admin: 'user.read',
  // The two account-creation pages (Cargospot User screen split):
  // viewing needs user.read (same gate as Admin) · creating/editing is
  // gated to user.manage (ADMIN) inside the API — hiding is not security.
  'user-accounts': 'user.read',
  'agent-users': 'user.read',
  // notification outbox rides awb.read (ops-facing), UPU mail likewise;
  // the audit screen is compliance territory (same gate as Admin).
  notifications: 'awb.read',
  upu: 'awb.read',
  audit: 'user.read',
  // ---- Operations menu split (Export / Import) · the SAME permissions as
  // the underlying transactions — the menu is an organisational view, not a
  // second security layer (the API re-checks every action server-side). ----
  // Booking / Update Booking ride the booking permission of Bookings.
  booking: 'booking.read',
  'booking-update': 'booking.read',
  'awb-verification': 'awb.read',
  arrival: 'flight.read',
  'import-awb': 'awb.read',
  'flight-checkin': 'flight.read',
  delivery: 'delivery.read',
  'general-invoice': 'report.read',
  // ---- Finance menu · cash receiving / credit limits / CRA ride the
  // billing + report gates (same as Billing / Reports) · the cashier
  // actions are gated billing.manage INSIDE the API. ----
  'cash-receiving': 'billing.read',
  'credit-limits': 'billing.read',
  cra: 'report.read',
}

/** Weight & balance sanity check for a flight load plan. */
export function checkWeightBalance(input: {
  aircraftMaxPayloadKg: number
  aircraftMaxVolumeM3: number
  totalPayloadKg: number
  totalVolumeM3: number
  uldAssignments: Array<{ position: string | null; weightKg: number }>
}): { ok: boolean; payloadUtilizationPct: number; volumeUtilizationPct: number; warnings: string[] } {
  const warnings: string[] = []
  if (input.totalPayloadKg > input.aircraftMaxPayloadKg) {
    warnings.push(`Payload ${input.totalPayloadKg}kg exceeds max ${input.aircraftMaxPayloadKg}kg · offload required`)
  }
  if (input.totalVolumeM3 > input.aircraftMaxVolumeM3) {
    warnings.push(`Volume ${input.totalVolumeM3}m3 exceeds max ${input.aircraftMaxVolumeM3}m3`)
  }
  // duplicate ULD position check
  const positions = input.uldAssignments.map((u) => u.position).filter(Boolean) as string[]
  const dupes = positions.filter((p, i) => positions.indexOf(p) !== i)
  if (dupes.length) warnings.push(`Duplicate ULD positions: ${[...new Set(dupes)].join(', ')}`)

  return {
    ok: warnings.length === 0,
    payloadUtilizationPct: input.aircraftMaxPayloadKg ? Math.round((input.totalPayloadKg / input.aircraftMaxPayloadKg) * 1000) / 10 : 0,
    volumeUtilizationPct: input.aircraftMaxVolumeM3 ? Math.round((input.totalVolumeM3 / input.aircraftMaxVolumeM3) * 1000) / 10 : 0,
    warnings,
  }
}
