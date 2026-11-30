// ============================================================
// NOTOC generator · Notification to Captain (IATA DGR doc)
// Standard cross-reference: the NOTOC standards live in the Airport
// Handling Manual chapter 5 as AHM 593-596 (relocated from AHM 381-384 /
// chapter 3 in AHM 45th edition, effective 1 Jan 2025 · current in the
// 46th edition 2026). The document itself is defined by the IATA
// Dangerous Goods Regulations — always cite the current DGR edition.
// Produced from a flight's DGR shipments + ULD load plan.
// ============================================================

export interface DgrDetails {
  unNumber: string // "UN 1263"
  properShippingName: string // "Paint"
  hazardClass: string // "3"
  subsidiaryRisk?: string
  packingGroup: string // "I" | "II" | "III"
  packingInstruction: string // e.g. "PAX 353 / CAO 364"
  quantityPerPieceKg: number
  pieces: number
  erGCode: string // emergency response guidance code
  additionalHandling?: string
}

export interface NotocUldContext {
  uldCode: string
  position: string
}

export interface NotocItem {
  awbNumber: string
  dgr: DgrDetails
  uld?: NotocUldContext
  stationOfLoading: string
  stationOfUnloading: string
}

export interface NotocFlightContext {
  flightNo: string
  date: string // ISO
  aircraftType: string
  registration?: string
  captainName?: string
  portOfLoading?: string
}

/**
 * IATA NOTOC requires the document to identify WHO prepared it.
 * QA FIX: "Prepared By" must carry the printing user's printed NAME and
 * STAFF/EMPLOYEE NUMBER (DGs Preparation Certification block, printed
 * name + signature field on the standard NOTOC form).
 */
export interface NotocPreparedBy {
  name: string
  staffNumber?: string | null
  role?: string
}

export interface NotocDocument {
  flight: NotocFlightContext
  preparedBy?: NotocPreparedBy
  items: NotocItem[]
  renderedAt: string
  totalItems: number
  text: string
}

const CLASS_HANDLING: Record<string, string> = {
  '1': 'EXPLOSIVES · HANDLE WITH CARE',
  '2': 'COMPRESSED GAS · KEEP UPRIGHT',
  '3': 'FLAMMABLE LIQUID · KEEP AWAY FROM HEAT',
  '4': 'FLAMMABLE SOLID · KEEP DRY',
  '5': 'OXIDIZER · SEPARATE FROM FLAMMABLES',
  '6': 'TOXIC · NO ENTRY WITHOUT PPE',
  '7': 'RADIOACTIVE · MAINTAIN DISTANCE, REFER TO TRANSPORT INDEX',
  '8': 'CORROSIVE · AVOID CONTACT',
  '9': 'MISCELLANEOUS DGR',
}

/**
 * Build a structured NOTOC + rendered text document for a flight.
 * Segregation checks (compatibility of classes in the same ULD) are enforced
 * at acceptance time; the NOTOC lists position-level DGR info for the captain.
 *
 * Layout follows the standard NOTOC form (uploaded reference):
 *   1. Header: port of loading / flight number / date / aircraft reg
 *   2. DGs PREPARATION CERTIFICATION — Prepared By: printed name + staff no.
 *   3. DANGEROUS GOODS table (UN, class, PG, packages, net qty, ERG, ULD pos)
 *   4. SPECIAL LOAD section
 *   5. ACCEPTANCE BY CAPTAIN + CERTIFICATION BY PERSON SUPERVISING LOADING
 */
export function generateNotoc(flight: NotocFlightContext, items: NotocItem[], preparedBy?: NotocPreparedBy): NotocDocument {
  const lines: string[] = []
  lines.push('='.repeat(60))
  lines.push('NOTOC · NOTIFICATION TO CAPTAIN (IATA DGR)'.padEnd(59))
  lines.push('='.repeat(60))
  lines.push('Distribution: TOP copy (white) Captain · MIDDLE copy (green) Station File · BOTTOM copy (yellow) Freight Agent')
  lines.push(`Port of Loading: ${flight.portOfLoading ?? items[0]?.stationOfLoading ?? '-'}   Flight No: ${flight.flightNo}   Date: ${flight.date}`)
  lines.push(`Aircraft Reg   : ${flight.aircraftType}${flight.registration ? ` (${flight.registration})` : ''}`)
  if (flight.captainName) lines.push(`Captain        : ${flight.captainName}`)
  lines.push('-'.repeat(60))
  if (items.length === 0) {
    lines.push('NO DANGEROUS GOODS CARRIED ON THIS FLIGHT')
  }
  items.forEach((it, idx) => {
    const d = it.dgr
    lines.push(`ITEM ${idx + 1}`)
    lines.push(`  Destination   : ${it.stationOfUnloading}`)
    lines.push(`  AWB           : ${it.awbNumber}`)
    lines.push(`  ULD / Position: ${it.uld ? `${it.uld.uldCode} @ ${it.uld.position}` : 'LOOSE LOAD'}`)
    lines.push(`  UN            : ${d.unNumber}  ${d.properShippingName.toUpperCase()}`)
    lines.push(`  Class         : ${d.hazardClass}${d.subsidiaryRisk ? ` (Sub-risk ${d.subsidiaryRisk})` : ''}  PG ${d.packingGroup}`)
    lines.push(`  Packages      : ${d.pieces}   Net Qty: ${d.pieces * d.quantityPerPieceKg} KG`)
    lines.push(`  Packing Inst. : ${d.packingInstruction}`)
    lines.push(`  ERG Code      : ${d.erGCode}`)
    lines.push(`  Handling      : ${CLASS_HANDLING[d.hazardClass] ?? 'CONSULT IATA DGR'}${d.additionalHandling ? ` · ${d.additionalHandling}` : ''}`)
    lines.push('-'.repeat(60))
  })
  lines.push(`Total DGR items: ${items.length}`)
  lines.push('')
  lines.push('DGs PREPARATION CERTIFICATION')
  lines.push('I certify that this NOTOC has been prepared in compliance with the')
  lines.push('procedures for the acceptance and dispatch of dangerous goods as')
  lines.push('detailed in the current IATA Dangerous Goods Regulations.')
  lines.push(`Prepared By (print name): ${preparedBy?.name ?? '____________________'}`)
  lines.push(`Staff / Employee No     : ${preparedBy?.staffNumber || '____________________'}`)
  lines.push(`Role                    : ${preparedBy?.role ?? 'Freight Handling Agent'}`)
  lines.push('Signature               : ____________________')
  lines.push('')
  lines.push('ACCEPTANCE BY CAPTAIN')
  lines.push('I accept the loading locations of the items specified on this NOTOC.')
  lines.push(`Captain's Name (print)  : ${flight.captainName ?? '____________________'}`)
  lines.push('Captain\'s Signature     : ____________________')
  return {
    flight,
    preparedBy,
    items,
    renderedAt: new Date().toISOString(),
    totalItems: items.length,
    text: lines.join('\n'),
  }
}

/** Basic segregation matrix: hazard classes that may NOT share the same ULD. */
const SEGREGATION_CONFLICTS: Record<string, string[]> = {
  '1': ['5', '8'],
  '3': ['5'],
  '5': ['1', '3', '8'],
  '7': ['1'],
  '8': ['1', '5'],
}

export function segregationConflict(classA: string, classB: string): boolean {
  return (SEGREGATION_CONFLICTS[classA] ?? []).includes(classB)
}

/** Validate a DGR payload before acceptance. */
export function validateDgrDetails(d: unknown): { valid: boolean; error?: string } {
  const x = d as DgrDetails
  if (!x?.unNumber || !/^UN\s?\d{4}$/i.test(x.unNumber)) return { valid: false, error: 'UN number required (e.g. UN 1263)' }
  if (!x?.properShippingName) return { valid: false, error: 'Proper shipping name required' }
  if (!x?.hazardClass || !/^[1-9]$/.test(x.hazardClass)) return { valid: false, error: 'Hazard class 1-9 required' }
  if (!['I', 'II', 'III'].includes(x?.packingGroup)) return { valid: false, error: 'Packing group I/II/III required' }
  if (!x?.pieces || x.pieces < 1) return { valid: false, error: 'Pieces required' }
  if (!x?.quantityPerPieceKg || x.quantityPerPieceKg <= 0) return { valid: false, error: 'Quantity per piece required' }
  return { valid: true }
}
