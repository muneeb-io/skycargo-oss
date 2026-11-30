// ============================================================
// EDI ROUTING RESOLVER
//
// Answers: "origin/destination per messages kahan bhejne hain?"
//
// Given a message type (FWB, FSU, FHL...) and the shipment's
// origin/destination stations, this walks the admin-configured
// RoutingRule table and returns the ordered recipient list from
// the EdiAddress address book.
//
// Precedence (most specific first):
//   1. STATION  · rule.scopeValue matches the leg's station exactly
//   2. ZONE     · rule.scopeValue is the zone of the leg's station
//   3. GLOBAL   · scopeValue '*', the network-wide default
// Legs:
//   ORIGIN      · recipient is the shipper-side (origin) station
//   DESTINATION · recipient is the consignee-side (downline) station
//   ANY         · fires for either leg (e.g. HQ network control)
//
// Pure functions + plain row shapes: no Prisma dependency, so the
// unit test suite can exercise the logic without a database.
// ============================================================

/** Scope specificity · lower sorts earlier. */
const SCOPE_RANK: Record<string, number> = { STATION: 0, ZONE: 1, GLOBAL: 2 }

export const LEGS = ['ORIGIN', 'DESTINATION', 'ANY'] as const
export const SCOPES = ['STATION', 'ZONE', 'GLOBAL'] as const
export const EDI_CHANNELS = ['SITA', 'SMTP', 'ONERECORD', 'WEBHOOK'] as const

/** Plain row shape · API routes map Prisma rows onto these. */
export interface RoutingRuleRow {
  id: string
  messageType: string
  leg: string
  scope: string
  scopeValue: string
  addressId: string
  priority: number
  active: boolean
}

export interface EdiAddressRow {
  id: string
  code: string
  channel: string
  endpoint: string
  partyName: string
  station: string | null
  zoneCode: string | null
  priority: number
  active: boolean
}

export interface ResolveInput {
  messageType: string
  origin: string // origin station IATA
  destination: string // destination station IATA
}

export interface RouteHit {
  addressId: string
  code: string
  channel: string
  endpoint: string
  partyName: string
  /** how this recipient was matched · shown in the admin route preview */
  via: { leg: string; scope: string; scopeValue: string; ruleId: string }
  priority: number
}

const isLegMatched = (ruleLeg: string, leg: 'ORIGIN' | 'DESTINATION'): boolean =>
  ruleLeg === leg || ruleLeg === 'ANY'

const isScopeMatched = (
  scope: string,
  scopeValue: string,
  station: string,
  zoneOfStation: string | undefined,
): boolean => {
  if (scope === 'GLOBAL') return true
  if (scope === 'STATION') return scopeValue === station
  if (scope === 'ZONE') return !!zoneOfStation && scopeValue === zoneOfStation
  return false
}

/**
 * Resolve the recipient list for one message.
 * Deduplicates by address id (an FSU to a station that is both origin AND
 * destination delivers once), sorts STATION > ZONE > GLOBAL then priority.
 */
export function resolveRoutes(
  rules: RoutingRuleRow[],
  addresses: EdiAddressRow[],
  zoneByAirport: Record<string, string>,
  input: ResolveInput,
): RouteHit[] {
  const addrById = new Map(addresses.map((a) => [a.id, a]))
  const hits: RouteHit[] = []
  const seen = new Set<string>()

  const evaluateLeg = (leg: 'ORIGIN' | 'DESTINATION', station: string): void => {
    const zone = zoneByAirport[station]
    const matching = rules
      .filter((r) => r.active && r.messageType === input.messageType && isLegMatched(r.leg, leg))
      .filter((r) =>
        isScopeMatched(r.scope, r.scopeValue, station, zone),
      )
      // scope specificity first, then admin priority, then rule age
      .sort(
        (a, b) =>
          (SCOPE_RANK[a.scope] ?? 9) - (SCOPE_RANK[b.scope] ?? 9) ||
          a.priority - b.priority,
      )
    for (const r of matching) {
      const addr = addrById.get(r.addressId)
      if (!addr || !addr.active) continue // rule points at a dead address: skip
      if (seen.has(addr.id)) continue
      seen.add(addr.id)
      hits.push({
        addressId: addr.id,
        code: addr.code,
        channel: addr.channel,
        endpoint: addr.endpoint,
        partyName: addr.partyName,
        via: { leg, scope: r.scope, scopeValue: r.scopeValue, ruleId: r.id },
        priority: r.priority,
      })
    }
  }

  evaluateLeg('ORIGIN', input.origin)
  evaluateLeg('DESTINATION', input.destination)
  return hits
}

/**
 * Which message types does the rule engine know? Kept in lockstep with the
 * MessageLog traffic the system generates (FWB/FHL/FFM/FSU/FMA out; CCA).
 */
export const ROUTE_MESSAGE_TYPES = ['FWB', 'FHL', 'FFM', 'FSU', 'FMA', 'CCA'] as const
