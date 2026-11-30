// ============================================================
// IATA RESOLUTION 600a · STANDARD AIR WAYBILL DATA ELEMENTS
// ------------------------------------------------------------
// The paper AWB has 12 main numbered boxes containing 30+
// data elements. This module is the single source of truth for
// those elements in the system:
//   * AWB_600A_ELEMENTS · full catalog (box -> name -> FWB ref)
//   * validate600a()    · element-level validation
//   * buildFwb600a()    · Cargo-IMP FWB message from 600a data
//   * code lists        · rate classes, other charges, charges codes
// References: IATA Resolution 600a (AWB), Cargo-IMP FWB (MHA),
// Cargo-XML XFWB. Aligned with ONE Record cargo:Waybill.
// ============================================================

// ---------------- Box catalog ----------------

export interface Awb600aElement {
  box: string // "1A" ... "30" (grouped where the paper form groups)
  name: string
  required: boolean
  fwb: string // Cargo-IMP FWB element/section reference
  description: string
  maxLength?: number
}

export const AWB_600A_ELEMENTS: Awb600aElement[] = [
  { box: '1A', name: 'Airline Code Number (AWB Prefix)', required: true, fwb: 'MOV/AWB identification', maxLength: 3, description: '3-digit IATA numeric code of the issuing carrier (e.g. 555 = SQX). First part of the 11-digit AWB number.' },
  { box: '1B', name: 'Serial Number + Check Digit', required: true, fwb: 'MOV/AWB identification', maxLength: 8, description: '7-digit serial; last digit is the check digit = serial MOD 7. Prefix + serial + CD = 11-digit AWB (e.g. 555-12345675).' },
  { box: '1', name: 'Airport of Departure', required: true, fwb: 'FD01 (origin)', maxLength: 3, description: '3-letter IATA city/airport code where the shipment originates.' },
  { box: '1C', name: "Issuing Carrier's Name and Address", required: true, fwb: 'FWB carrier data', description: 'Name and head-office address of the airline issuing the AWB.' },
  { box: '2', name: "Shipper's Name and Address", required: true, fwb: 'SHP (FWB)', maxLength: 35, description: 'Full name and address of the shipper. FWB limits a name line to 35 characters.' },
  { box: '3', name: "Shipper's Account Number", required: false, fwb: 'SHP +AC Account', description: "Issuing carrier's reserved field · billing reference for the shipper." },
  { box: '4', name: "Consignee's Name and Address", required: true, fwb: 'CNS (FWB)', maxLength: 35, description: "Full name, address and country of the consignee; telephone number recommended for notification." },
  { box: '5', name: "Consignee's Account Number", required: false, fwb: 'CNS +AC Account', description: "Delivering carrier's reserved field." },
  { box: '6', name: "Issuing Carrier's Agent Name and City", required: false, fwb: 'AGT (FWB)', description: 'IATA cargo agent who booked the shipment (commission recipient).' },
  { box: '7', name: "Agent's IATA Code", required: false, fwb: 'AGT +IE/IATA code', maxLength: 8, description: '7-digit IATA agent numeric code (e.g. 78420011). Optional +CASS suffix in FWB.' },
  { box: '8', name: 'Account Number (Agent)', required: false, fwb: 'AGT +AC Account', description: "Agent's account number with the carrier." },
  { box: '9', name: 'Airport of Departure and Requested Routing', required: true, fwb: 'RTG (FWB)', description: 'Departure city code plus any routing requested by the shipper.' },
  { box: '10', name: 'Accounting Information', required: false, fwb: 'CI (FWB)', maxLength: 80, description: 'Payment method (cash/cheque/GIRO), settlement (STL), service type (ExW, A2A) and special accounting instructions.' },
  { box: '11A-11F', name: 'Routing and Destination', required: true, fwb: 'RTG +to/by pairs', description: 'To1/By1, To2/By2 carrier codes; first carrier indication is mandatory, rest optional.' },
  { box: '12', name: 'Currency', required: true, fwb: 'CUR (FWB)', maxLength: 3, description: 'ISO 3-letter currency of the AWB charges (USD, PKR...). All amounts except destination-collected ones.' },
  { box: '13', name: 'Charges Code', required: false, fwb: 'TXD/charge code', maxLength: 2, description: 'Carrier accounting-office code: CA partial collect, PP prepaid, PC, CC, XC...' },
  { box: '14', name: 'WT/VAL Charges (Prepaid/Collect)', required: true, fwb: 'LIC/charge amounts', description: 'Weight charge (chargeable weight x rate) + valuation charge, in PPD or COLL column.' },
  { box: '15-18', name: 'Other Charges (Prepaid/Collect)', required: false, fwb: 'OSI/other charges', description: 'Due-agent (A) vs due-carrier (C) other charges with 2-letter C-IMP codes (XT, XF, IN...).' },
  { box: '20', name: 'Declared Value for Carriage', required: true, fwb: 'VAL +DVC', description: "Value declared for carriage; 'NVD' (No Value Declared) if none. Drives valuation charge (0.50/100)." },
  { box: '21', name: 'Declared Value for Customs', required: true, fwb: 'VAL +DVC (customs)', description: "Value declared for customs; 'NVV' if none." },
  { box: '21A/21B', name: 'Flight / Date', required: false, fwb: 'carrier use', description: 'Requested flight and date (carrier use only).' },
  { box: '22A-22L', name: 'Nature and Quantity of Goods (rating lines)', required: true, fwb: 'RTD/LIC lines', description: 'Per line: pieces (RCP), weight code (K/L), gross weight, rate class (M/N/Q/...), commodity item no, chargeable weight, rate/charge, total, description, HS code, dimensions.' },
  { box: '23', name: 'Handling Information / OCI', required: false, fwb: 'OSI + handling', description: 'Special handling instructions (Keep Cool, Live Animals...) and Other Service Information (customs/security/transport).' },
  { box: '24', name: 'Insurance (carrier offers)', required: false, fwb: 'INS', description: 'Carrier-offered insurance value + rate; NIL if not taken.' },
  { box: '25', name: 'Amount of Insurance', required: false, fwb: 'INS', description: 'Insurance value in currency; NIL when carrier insurance is declined.' },
  { box: '26', name: 'Signature of Shipper / Execution', required: true, fwb: 'signature', description: 'Shipper authorization signature · the contract element of the AWB.' },
  { box: '27', name: 'Carrier Execution + Issuing Date', required: true, fwb: 'DAT (execution)', description: 'Issue date (execution date), place, and carrier/agent authorized signature.' },
  { box: '30', name: 'Execution Date (consignment)', required: true, fwb: 'DAT', description: 'Date the AWB is executed at origin station (FWB DAT +D).' },
]

/** Paper-form grouping used by the print template and UI form. */
export const AWB_600A_BOXES: Array<{ box: string; label: string; fields: string[] }> = [
  { box: '1A/1B', label: 'AWB Number (prefix + serial + check digit)', fields: ['airlinePrefix', 'serialNumber', 'checkDigit'] },
  { box: '1', label: 'Airport of Departure', fields: ['origin'] },
  { box: '1C', label: "Issuing Carrier's Name and Address", fields: ['issuingCarrierName', 'issuingCarrierAddress'] },
  { box: '2/3', label: "Shipper's Name, Address, Account No", fields: ['shipperName', 'shipperAddress', 'shipperAccountNumber', 'shipperTel'] },
  { box: '4/5', label: "Consignee's Name, Address, Account No", fields: ['consigneeName', 'consigneeAddress', 'consigneeAccountNumber', 'consigneeTel'] },
  { box: '6/7/8', label: 'Agent · Name/City, IATA Code, Account No', fields: ['agentName', 'agentCity', 'agentIataCode', 'agentAccountNumber'] },
  { box: '9', label: 'Airport of Departure and Requested Routing', fields: ['requestedRouting'] },
  { box: '10', label: 'Accounting Information', fields: ['accountingInformation'] },
  { box: '11A-11F', label: 'Routing and Destination (To/By)', fields: ['routingTo1', 'routingBy1', 'routingTo2', 'routingBy2', 'routingAirportOfDest'] },
  { box: '12', label: 'Currency', fields: ['currency'] },
  { box: '13', label: 'Charges Code', fields: ['chargesCode'] },
  { box: '14', label: 'WT/VAL Charges (Prepaid / Collect)', fields: ['weightCharge', 'valuationCharge', 'paymentTerms'] },
  { box: '15-18', label: 'Other Charges (Due Agent / Due Carrier)', fields: ['otherChargesDueAgent', 'otherChargesDueCarrier'] },
  { box: '20/21', label: 'Declared Values (Carriage / Customs)', fields: ['declaredValueCarriage', 'declaredValueCustoms'] },
  { box: '21A/21B', label: 'Flight / Date', fields: ['awbFlightNo', 'awbFlightDate'] },
  { box: '22A-22L', label: 'Rating Lines · Nature and Quantity of Goods', fields: ['awbLines'] },
  { box: '23', label: 'Handling Information / OCI', fields: ['handlingInfo', 'ociData'] },
  { box: '24/25', label: 'Insurance', fields: ['insuranceValue'] },
  { box: '26/27/30', label: 'Execution + Signatures', fields: ['executionDate', 'executionPlace', 'shipperSignature', 'carrierSignature'] },
]

// ---------------- Code lists ----------------

/** Box 22D rate classes (Cargo-IMP / Res 600a). */
export const RATE_CLASSES: Record<string, string> = {
  M: 'Minimum rate (flat, below minimum weight)',
  N: 'Normal rate (under 45 kg)',
  Q: 'Quantity rate (weight break: Q45, Q100, Q250...)',
  C: 'Specific commodity rate',
  R: 'Class rate reduction (e.g. -50%)',
  S: 'Class rate surcharge',
  U: 'FAK unit load device rate',
  E: 'Unit load device private/airline rate',
  X: 'ULD extra rate',
}

/** C-IMP other-charge codes (boxes 15-18) · the common ones. */
export const OTHER_CHARGE_CODES: Record<string, string> = {
  XT: 'Fuel surcharge',
  XF: 'Airport transfer charge',
  IN: 'Insurance premium',
  LA: 'Live animals service',
  DB: 'Disbursement fee',
  PK: 'Packaging service',
  PU: 'Pickup service',
  CD: 'Clearance and delivery',
  DD: 'Duty, fee or tax at destination',
  GT: 'Government tax',
  SC: 'Security charge',
  AN: 'Animals accept or furnish container',
  AW: 'AWB preparation fee',
  HR: 'Human remains service',
  RA: 'Dangerous goods fee',
  MC: 'Mail charge',
  MY: 'Mail fee',
}

/** Box 13 charges codes (carrier accounting office). */
export const CHARGES_CODES: Record<string, string> = {
  CA: 'Partial collect · weight/valuation charges collect',
  PC: 'Partial credit',
  PP: 'All charges prepaid',
  CC: 'All charges collect',
  XC: 'Special arrangements (see accounting information)',
}

// ---------------- Element shape (matches the Prisma Awb model) ----------------

export interface Awb600aData {
  // identification
  number: string
  airlinePrefix: string
  serialNumber: string
  checkDigit: number
  origin: string
  destination: string
  // parties
  shipperName: string
  shipperAddress?: string
  shipperAccountNumber?: string
  shipperTel?: string
  consigneeName: string
  consigneeAddress?: string
  consigneeAccountNumber?: string
  consigneeTel?: string
  agentName?: string
  agentCity?: string
  agentIataCode?: string
  agentAccountNumber?: string
  // routing / accounting
  requestedRouting?: string
  accountingInformation?: string
  routingTo1?: string
  routingBy1?: string
  routingTo2?: string
  routingBy2?: string
  routingAirportOfDest?: string
  // charges
  currency: string
  chargesCode?: string
  weightCharge?: number
  valuationCharge?: number
  otherChargesDueAgent?: number
  otherChargesDueCarrier?: number
  totalCharge?: number
  paymentTerms?: string
  declaredValueCarriage?: number
  declaredValueCustoms?: number
  insuranceValue?: number
  // goods
  pieces: number
  grossWeightKg: number
  chargeableWeightKg?: number
  volumeM3?: number
  commodityCode?: string
  natureOfGoods?: string
  hsCode?: string
  handlingInfo?: string
  // execution
  executionDate?: Date | string | null
  executionPlace?: string
  carrierName?: string
}

// ---------------- Validation ----------------

export interface ValidationIssue {
  box: string
  element: string
  message: string
  severity: 'ERROR' | 'WARNING'
}

const ISO3 = /^[A-Z]{3}$/
const IATA3 = /^[A-Z]{3}$/

/**
 * Validate a full 600a element set. Required elements must be present;
 * format rules per Resolution 600a / FWB are enforced where defined.
 * Returns an empty array for a fully compliant AWB.
 */
export function validate600a(a: Awb600aData): ValidationIssue[] {
  const issues: ValidationIssue[] = []
  const add = (box: string, element: string, message: string, severity: 'ERROR' | 'WARNING' = 'ERROR') =>
    issues.push({ box, element, message, severity })

  // Box 1A/1B · AWB number + mod-7 check digit
  const serial = a.serialNumber ?? ''
  if (!/^\d{7}$/.test(serial)) add('1B', 'Serial Number', 'Serial must be exactly 7 digits')
  if (typeof a.checkDigit === 'number' && /^\d{7}$/.test(serial)) {
    const expected = Number(serial) % 7
    if (expected !== a.checkDigit) add('1B', 'Check Digit', `Mod-7 check digit mismatch: expected ${expected}, got ${a.checkDigit}`)
  }
  if (!/^\d{3}$/.test(a.airlinePrefix ?? '')) add('1A', 'Airline Code Number', 'Prefix must be a 3-digit IATA code')

  // Box 1 / 11 · airport codes
  if (!IATA3.test(a.origin ?? '')) add('1', 'Airport of Departure', '3-letter IATA code required')
  if (!IATA3.test(a.destination ?? '')) add('11F', 'Airport of Destination', '3-letter IATA code required')
  for (const [box, val] of [['11A', a.routingTo1], ['11B', a.routingBy1], ['11C', a.routingTo2], ['11D', a.routingBy2]] as const) {
    if (val && !/^[A-Z0-9]{2,3}$/.test(val)) add(box, 'Routing', `Invalid code "${val}" · 2-3 letter IATA carrier/city code expected`)
  }

  // Box 2 / 4 · parties
  if (!a.shipperName?.trim()) add('2', "Shipper's Name", 'Required by Res 600a')
  if (!a.consigneeName?.trim()) add('4', "Consignee's Name", 'Required by Res 600a')
  if ((a.shipperName?.length ?? 0) > 35) add('2', "Shipper's Name", 'FWB limits a name line to 35 characters', 'WARNING')
  if ((a.consigneeName?.length ?? 0) > 35) add('4', "Consignee's Name", 'FWB limits a name line to 35 characters', 'WARNING')
  if (a.agentIataCode && !/^\d{7,8}(CASS)?$/.test(a.agentIataCode)) add('7', "Agent's IATA Code", '7-8 digit IATA agent code expected (optional CASS suffix)')

  // Box 12 · currency
  if (!ISO3.test(a.currency ?? '')) add('12', 'Currency', 'ISO 3-letter currency code required')

  // Box 13 · charges code
  if (a.chargesCode && !CHARGES_CODES[a.chargesCode]) add('13', 'Charges Code', `Unknown code "${a.chargesCode}" · use ${Object.keys(CHARGES_CODES).join('/')}`)

  // Box 14 · WT/VAL
  if ((a.weightCharge ?? 0) <= 0 && (a.chargeableWeightKg ?? 0) > 0) add('14', 'WT/VAL Charges', 'Weight charge missing although chargeable weight is present')

  // Box 20/21 · declared values
  const dvCarriage = a.declaredValueCarriage ?? 0
  if (dvCarriage < 0) add('20', 'Declared Value for Carriage', 'Cannot be negative (use 0 = NVD)')

  // Box 22 · goods lines
  if (a.pieces <= 0) add('22A', 'Pieces (RCP)', 'At least 1 piece required')
  if (a.grossWeightKg <= 0) add('22C', 'Gross Weight', 'Gross weight must be positive')

  // Box 30 · execution
  if (!a.executionDate) add('30', 'Execution Date', 'Required · the AWB is a contract dated document', 'WARNING')

  return issues
}

/** NVD / NVV display per IATA convention. */
export function declaredValueLabel(value: number | null | undefined, kind: 'carriage' | 'customs'): string {
  if (!value) return kind === 'carriage' ? 'NVD' : 'NVV'
  return value.toFixed(2)
}

// ---------------- FWB builder (Cargo-IMP, full 600a) ----------------

const fwb = (s: string) => s.replace(/[\r\n+']/g, ' ').trim()

/**
 * Build a complete Cargo-IMP FWB (MHA) from 600a elements.
 * Sections: MOV/SHF, SHP, CNS, AGT, RTG, CI, CUR, LIC, RTD, OSIDAT.
 */
export function buildFwb600a(a: Awb600aData, lines?: Array<{ pieces: number; grossWeightKg: number; rateClass: string; commodityItemNo?: string; chargeableWeightKg?: number; ratePerKg?: number; total?: number; natureOfGoods?: string; hsCode?: string; dimensions?: string }>): string {
  const out: string[] = []
  out.push('FWB')
  out.push(`1/${a.airlinePrefix} ${fwb(a.serialNumber)}${a.checkDigit}`)
  out.push(`2/SHF/${fwb(a.origin)}/${fwb(a.destination)}`)
  // SHP · shipper (box 2/3): two name lines + address line + account
  out.push(`3/SHP/${fwb(a.shipperName).slice(0, 35)}`)
  out.push(`4/SHP/${fwb(a.shipperAddress ?? '').slice(0, 35)}`)
  if (a.shipperAccountNumber) out.push(`+AC/${fwb(a.shipperAccountNumber)}`)
  // CNS · consignee (box 4/5)
  out.push(`5/CNS/${fwb(a.consigneeName).slice(0, 35)}`)
  out.push(`6/CNS/${fwb(a.consigneeAddress ?? '').slice(0, 35)}`)
  if (a.consigneeAccountNumber) out.push(`+AC/${fwb(a.consigneeAccountNumber)}`)
  // AGT · agent (box 6/7/8)
  if (a.agentName) {
    out.push(`7/AGT/${fwb(a.agentName).slice(0, 35)}`)
    if (a.agentIataCode) out.push(`+IE/${fwb(a.agentIataCode)}`)
    if (a.agentAccountNumber) out.push(`+AC/${fwb(a.agentAccountNumber)}`)
  }
  // RTG · routing (boxes 9/11)
  const rtg = ['RTG', fwb(a.routingTo1 ?? '') || fwb(a.destination), fwb(a.routingBy1 ?? '')].filter(Boolean).join('/')
  out.push(rtg)
  if (a.routingTo2) out.push(`${fwb(a.routingTo2)}/${fwb(a.routingBy2 ?? '')}`)
  // CI · accounting information (box 10)
  if (a.accountingInformation) out.push(`8/CI/${fwb(a.accountingInformation).slice(0, 80)}`)
  // CUR · currency (box 12)
  out.push(`9/CUR/${fwb(a.currency)}${a.chargesCode ? `/${fwb(a.chargesCode)}` : ''}`)
  // VAL · declared values (boxes 20/21)
  out.push(`10/VAL${a.declaredValueCarriage ? `/DVC${a.declaredValueCarriage.toFixed(2)}` : '/NVD'}${a.declaredValueCustoms ? `/DVC${a.declaredValueCustoms.toFixed(2)}` : '/NVV'}`)
  // LIC/RTD · rating lines (box 22A-22L)
  if (lines?.length) {
    lines.forEach((l, i) => {
      const n = i + 1
      const chw = l.chargeableWeightKg ?? l.grossWeightKg
      const rate = l.ratePerKg ?? 0
      const tot = l.total ?? Math.round(chw * rate * 100) / 100
      out.push(`11/RTD/${l.pieces}/${l.grossWeightKg.toFixed(1)}/${l.rateClass}/${fwb(l.commodityItemNo ?? '')}/${chw.toFixed(1)}/${rate.toFixed(2)}/${tot.toFixed(2)}`)
      out.push(`12/RTD/${fwb(l.natureOfGoods ?? '').slice(0, 60)}${l.hsCode ? `/HS:${fwb(l.hsCode)}` : ''}`)
    })
  } else {
    const chw = a.chargeableWeightKg ?? a.grossWeightKg
    out.push(`11/RTD/${a.pieces}/${a.grossWeightKg.toFixed(1)}/N//${chw.toFixed(1)}//`)
    out.push(`12/RTD/${fwb(a.natureOfGoods ?? a.commodityCode ?? 'GENERAL CARGO').slice(0, 60)}`)
  }
  // charges (box 14) · WT/VAL + totals
  const wt = a.weightCharge ?? 0
  const val = a.valuationCharge ?? 0
  const ocA = a.otherChargesDueAgent ?? 0
  const ocC = a.otherChargesDueCarrier ?? 0
  const wtval = Math.round((wt + val) * 100) / 100
  out.push(`13/LIC/${wt.toFixed(2)}/${val.toFixed(2)}/${(ocA + ocC).toFixed(2)}/${(a.totalCharge ?? wtval + ocA + ocC).toFixed(2)}`)
  // OSIDAT · handling info (box 23)
  if (a.handlingInfo) out.push(`14/OSIDAT/${fwb(a.handlingInfo).slice(0, 120)}`)
  // DAT · execution (box 30)
  const exec = a.executionDate ? new Date(a.executionDate) : new Date()
  out.push(`15/DAT/${exec.toISOString().slice(0, 10).replace(/-/g, '')}`)
  return out.join("'") + "'"
}

// ---------------- House manifest (official ONE Record structure) ----------------

export interface HouseManifestRow {
  hawbNumber: string
  pieces: number
  slac?: number
  grossWeightKg: number
  shipperName: string
  consigneeName: string
  natureOfGoods: string
}

/**
 * House Manifest · aligned with the official ONE Record
 * `house-manifest` object (IATA-Cargo/ONE-Record):
 * MasterAWBDetails + HouseWaybillDetails[] + totals.
 */
export function buildHouseManifest(input: {
  masterAwbNumber: string
  masterOrigin: string
  masterDestination: string
  flightNo?: string
  forwarderCode?: string
  rows: HouseManifestRow[]
}): {
  houseManifestId: string
  masterAwb: string
  route: string
  totalPieceCount: number
  totalSlac: number
  totalGrossWeightKg: number
  rows: HouseManifestRow[]
  text: string
} {
  const totalPieceCount = input.rows.reduce((s, r) => s + r.pieces, 0)
  const totalSlac = input.rows.reduce((s, r) => s + (r.slac ?? r.pieces), 0)
  const totalGrossWeightKg = Math.round(input.rows.reduce((s, r) => s + r.grossWeightKg, 0) * 100) / 100
  const lines: string[] = []
  const sep = '='.repeat(76)
  lines.push(sep)
  lines.push(`HOUSE MANIFEST · MASTER AWB ${input.masterAwbNumber}`)
  lines.push(`Route: ${input.masterOrigin} -> ${input.masterDestination}${input.flightNo ? `   Flight: ${input.flightNo}` : ''}${input.forwarderCode ? `   Forwarder: ${input.forwarderCode}` : ''}`)
  lines.push(sep)
  lines.push('HAWB'.padEnd(18), 'PCS'.padStart(5), 'SLAC'.padStart(6), 'GW KG'.padStart(9), 'SHIPPER'.padEnd(22), 'CONSIGNEE'.padEnd(22), 'GOODS')
  lines.push('-'.repeat(76))
  for (const r of input.rows) {
    lines.push(r.hawbNumber.padEnd(18), String(r.pieces).padStart(5), String(r.slac ?? r.pieces).padStart(6), r.grossWeightKg.toFixed(1).padStart(9), r.shipperName.slice(0, 21).padEnd(22), r.consigneeName.slice(0, 21).padEnd(22), r.natureOfGoods.slice(0, 12))
  }
  if (!input.rows.length) lines.push('(no house waybills)')
  lines.push('-'.repeat(76))
  lines.push(`TOTAL HAWBs: ${input.rows.length}   Pieces: ${totalPieceCount}   SLAC: ${totalSlac}   GW: ${totalGrossWeightKg}kg`)
  lines.push(sep)
  return {
    houseManifestId: `HM-${input.masterAwbNumber.replace('-', '')}`,
    masterAwb: input.masterAwbNumber,
    route: `${input.masterOrigin}-${input.masterDestination}`,
    totalPieceCount,
    totalSlac,
    totalGrossWeightKg,
    rows: input.rows,
    text: lines.join('\n'),
  }
}
