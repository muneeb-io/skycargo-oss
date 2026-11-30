// ============================================================
// Cargo-IMP (C-IMP) message builders · simplified subset
// FSU (Flight Status Update), FWB (e-AWB), FHL (House manifest),
// FFR (Freight Financial Record), FMA (AWB amendment).
//
// NOTE: this is a community-friendly simplified encoding that keeps
// the C-IMP line structure (header / addressing / detail) so teams can
// wire it to SITA Type-B gateways with light adaptation.
// ============================================================

import { STATUS_DESCRIPTIONS, type ShipmentStatus } from './state-machine'

export const CARRIER_CODE = 'SQX'
export const AIRLINE_PREFIX = '555'

function ddhhmm(d: Date): string {
  const dd = String(d.getUTCDate()).padStart(2, '0')
  const hh = String(d.getUTCHours()).padStart(2, '0')
  const mm = String(d.getUTCMinutes()).padStart(2, '0')
  return `${dd}${hh}${mm}`
}

export interface FsuBuildInput {
  status: ShipmentStatus
  awbNumber: string // 555-12345675
  station: string
  eventTime: Date
  flightNo?: string
  remarks?: string
  pieces?: number
  weightKg?: number
}

/** FSU message, e.g. RCS/4567897555  LHE/011123/ */
export function buildFsuMessage(input: FsuBuildInput): string {
  const { prefix, serial, checkDigit } = splitAwb(input.awbNumber)
  const lines: string[] = []
  lines.push('FSU')
  lines.push(`1SQX ${CARRIER_CODE} ${input.station}XXCA`)
  lines.push(`2FSU/${input.status}`)
  const detail = `${input.status}/${serial}${prefix}${checkDigit} ${input.station}/${ddhhmm(input.eventTime)}/`
  lines.push(`3${detail}`)
  if (input.flightNo) lines.push(`4FLT/${input.flightNo}`)
  if (input.pieces && input.weightKg) {
    lines.push(`5WT/${input.pieces}P/${input.weightKg}K`)
  }
  if (input.remarks) lines.push(`6RMK/${input.remarks.toUpperCase().slice(0, 60)}`)
  return lines.join('\n')
}

export interface FwbBuildInput {
  awbNumber: string
  origin: string
  destination: string
  agentCode?: string
  shipper: { name: string; address?: string }
  consignee: { name: string; address?: string }
  pieces: number
  grossWeightKg: number
  chargeableWeightKg: number
  commodityCode: string
  commodityDescription: string
  paymentTerms: 'PREPAID' | 'COLLECT'
  currency: string
  weightCharge: number
  valuationCharge?: number
  otherChargesDueAgent?: number
  otherChargesDueCarrier?: number
  declaredValueCarriage?: number
  handlingInfo?: string
  dgr?: string // "UN1263,C3,PGII"
}

/** FWB · electronic air waybill (simplified). */
export function buildFwbMessage(a: FwbBuildInput): string {
  const { prefix, serial, checkDigit } = splitAwb(a.awbNumber)
  const lines: string[] = []
  lines.push('FWB')
  lines.push(`1SQX ${CARRIER_CODE} ${a.origin}XXCA`)
  lines.push(`2FWB/`)
  // box 3-6: AWB identification, agent, airport of departure
  lines.push(`3/${a.origin}/${serial}${prefix}${checkDigit}`)
  if (a.agentCode) lines.push(`4/${a.agentCode}`)
  // box 7-9: shipper
  lines.push(`7/${a.shipper.name.toUpperCase().slice(0, 35)}`)
  // box 12-14: consignee
  lines.push(`12/${a.consignee.name.toUpperCase().slice(0, 35)}`)
  // box 15: airport of destination + flight/requested routing
  lines.push(`15/${a.destination}`)
  // box 16-19: handling info
  if (a.handlingInfo || a.dgr) {
    lines.push(`19/${(a.handlingInfo ?? '').toUpperCase().slice(0, 60)}${a.dgr ? ` DGR:${a.dgr}` : ''}`)
  }
  // box 22: rating info
  lines.push(`22/${a.currency}/${a.pieces}P/${Math.round(a.chargeableWeightKg)}K/${a.commodityCode}`)
  lines.push(`22A/${a.paymentTerms === 'PREPAID' ? 'P' : 'C'}/${a.weightCharge.toFixed(2)}`)
  lines.push(`22C/${(a.valuationCharge ?? 0).toFixed(2)}`)
  lines.push(`22Z/${(a.otherChargesDueAgent ?? 0).toFixed(2)}/${(a.otherChargesDueCarrier ?? 0).toFixed(2)}`)
  lines.push(`11/${a.declaredValueCarriage ? a.declaredValueCarriage.toFixed(2) : 'NVD'}`)
  lines.push(`8/${a.commodityDescription.toUpperCase().slice(0, 40)}`)
  return lines.join('\n')
}

export interface FhlBuildInput {
  masterAwbNumber: string
  origin: string
  destination: string
  houses: Array<{
    number: string
    pieces: number
    grossWeightKg: number
    shipperName: string
    consigneeName: string
  }>
}

/** FHL · house waybill manifest for consolidated shipments. */
export function buildFhlMessage(f: FhlBuildInput): string {
  const { prefix, serial, checkDigit } = splitAwb(f.masterAwbNumber)
  const lines: string[] = []
  lines.push('FHL')
  lines.push(`1SQX ${CARRIER_CODE} ${f.origin}XXCA`)
  lines.push(`2FHL/`)
  lines.push(`3/${f.origin}${f.destination}/${serial}${prefix}${checkDigit}`)
  for (const h of f.houses) {
    lines.push(`4/${h.number}/${h.pieces}P/${Math.round(h.grossWeightKg)}K/${h.shipperName.toUpperCase().slice(0, 20)}/${h.consigneeName.toUpperCase().slice(0, 20)}`)
  }
  return lines.join('\n')
}

export interface FfrBuildInput {
  awbNumber: string
  origin: string
  destination: string
  agentCode: string
  currency: string
  weightCharge: number
  valuationCharge: number
  otherCharges: number
  total: number
  paymentTerms: 'PREPAID' | 'COLLECT'
}

/** FFR · freight financial record (for CASS settlement). */
export function buildFfrMessage(f: FfrBuildInput): string {
  const { prefix, serial, checkDigit } = splitAwb(f.awbNumber)
  const lines: string[] = []
  lines.push('FFR')
  lines.push(`1SQX ${CARRIER_CODE} ${f.origin}XXCA`)
  lines.push(`2FFR/A`)
  lines.push(`3/${f.origin}${f.destination}/${serial}${prefix}${checkDigit}`)
  lines.push(`4/${f.agentCode}`)
  lines.push(`5/${f.currency}/${f.paymentTerms === 'PREPAID' ? 'P' : 'C'}`)
  lines.push(`6/WT/${f.weightCharge.toFixed(2)}`)
  lines.push(`7/VC/${f.valuationCharge.toFixed(2)}`)
  lines.push(`8/OC/${f.otherCharges.toFixed(2)}`)
  lines.push(`9/TT/${f.total.toFixed(2)}`)
  return lines.join('\n')
}

/** Split a full AWB number into parts (tolerates dashes/spaces). */
export function splitAwb(number: string): { prefix: string; serial: string; checkDigit: number } {
  const clean = number.replace(/[-\s]/g, '')
  return {
    prefix: clean.slice(0, 3),
    serial: clean.slice(3, 10),
    checkDigit: Number(clean.slice(10)),
  }
}

/** Status label used in notifications. */
export function statusLabel(s: ShipmentStatus): string {
  return STATUS_DESCRIPTIONS[s] ?? s
}

/**
 * Inbound C-IMP envelope detection · identifies message type from content.
 * Used by POST /api/messages to route inbound traffic.
 */
export function detectMessageType(content: string): 'FSU' | 'FWB' | 'FHL' | 'FFR' | 'SSM' | 'ASM' | 'UNKNOWN' {
  const head = content.trim().slice(0, 200).toUpperCase()
  if (head.startsWith('FSU')) return 'FSU'
  if (head.startsWith('FWB')) return 'FWB'
  if (head.startsWith('FHL')) return 'FHL'
  if (head.startsWith('FFR')) return 'FFR'
  if (/\b2SSM\b/.test(head)) return 'SSM'
  if (/\b2ASM\b/.test(head)) return 'ASM'
  return 'UNKNOWN'
}
