// ============================================================
// PLACI / ACI · Pre-loading Advance Cargo Information programs
// ------------------------------------------------------------
// Implemented programs (air cargo regime):
//   * ICS2-EU     · EU Import Control System 2 (ENS, H7 declarant)
//   * PACT-CA     · CBSA Canada Preload Air Cargo Targeting (eManifest)
//   * PLACI-GB    · UK pre-loading ACI (post-Brexit Home Office DIT)
//   * PLACI-UAE   · UAE pre-loading ACI (customs pre-load mandate)
// Each program defines: filing timeline, required data elements,
// and the response artefact (MRN / CCN / DoD-DNL / risk decision).
// ============================================================

export type PlaciProgramId = 'ICS2_EU' | 'PACT_CA' | 'PLACI_GB' | 'PLACI_UAE'

export interface PlaciElement {
  key: string
  label: string
  /** where the value comes from when auto-composing a submission */
  source: 'AWB' | 'HAWB' | 'FLIGHT' | 'MANUAL' | 'DERIVED'
  required: boolean
  hint: string
}

export interface PlaciProgram {
  id: PlaciProgramId
  code: string // authority-facing code
  name: string
  authority: string
  scope: string
  timeline: string
  filingChannel: string
  responseArtefact: string
  destinationCountries: string[] // ISO codes that trigger the program
  elements: PlaciElement[]
}

/** Shared core element set · every program wants who/what/where/how much. */
const CORE: Omit<PlaciElement, 'hint'>[] = [
  { key: 'mawbNumber', label: 'Master AWB number', source: 'AWB', required: true },
  { key: 'hawbNumber', label: 'House AWB number', source: 'HAWB', required: false },
  { key: 'flightNumber', label: 'Flight number + date', source: 'FLIGHT', required: true },
  { key: 'originAirport', label: 'Airport of loading', source: 'AWB', required: true },
  { key: 'destinationAirport', label: 'Airport of unloading', source: 'AWB', required: true },
  { key: 'pieces', label: 'Number of pieces', source: 'AWB', required: true },
  { key: 'grossWeightKg', label: 'Gross mass (kg)', source: 'AWB', required: true },
  { key: 'goodsDescription', label: 'Goods description (specific)', source: 'AWB', required: true },
]

function el(e: Partial<PlaciElement> & Pick<PlaciElement, 'key' | 'label' | 'source' | 'hint'> & { required?: boolean }): PlaciElement {
  return { required: true, ...e }
}

export const PLACI_PROGRAMS: Record<PlaciProgramId, PlaciProgram> = {
  ICS2_EU: {
    id: 'ICS2_EU',
    code: 'ICS2',
    name: 'ICS2 · EU Import Control System 2',
    authority: 'European Commission (DG TAXUD / OLAF)',
    scope: 'All cargo flying to, from or through the EU · ENS lodged by carrier (H7) at house-consignment level',
    timeline: 'Air: pre-loading (before departure); pre-arrival for remaining transport legs',
    filingChannel: 'ENS via ICS2 SWE / Exchange gateway (JSON-LD or C-IMP CUSRES-acknowledged)',
    responseArtefact: 'MRN (Master Reference Number) + risk decision (DoD / DNL hold)',
    destinationCountries: ['DE', 'FR', 'IT', 'NL', 'ES', 'BE', 'AT', 'PL', 'SE', 'DK', 'IE', 'PT', 'FI', 'CZ', 'GR', 'HU', 'RO', 'LU', 'MT', 'CY', 'SI', 'SK', 'EE', 'LV', 'LT', 'HR', 'BG'],
    elements: [
      ...CORE.map((c) => el({ ...c, hint: '' })),
      el({ key: 'houseConsignor', label: 'House consignor (name + address)', source: 'HAWB', hint: 'House-level parties are mandatory for consolidations' }),
      el({ key: 'houseConsignee', label: 'House consignee (name + address)', source: 'HAWB', hint: '' }),
      el({ key: 'eoriConsignor', label: 'EORI / TIN of consignor', source: 'MANUAL', hint: 'EORI preferred; TIN + address fallback' }),
      el({ key: 'eoriConsignee', label: 'EORI of consignee', source: 'MANUAL', hint: '' }),
      el({ key: 'hsCode', label: 'HS/CN commodity code (6-digit)', source: 'AWB', hint: 'Combined Nomenclature for EU' }),
      el({ key: 'unNumber', label: 'UN dangerous goods code', source: 'AWB', required: false, hint: 'Conditional · DGR only, with UN class' }),
      el({ key: 'countryOfOrigin', label: 'Country of origin', source: 'MANUAL', hint: '' }),
      el({ key: 'eoriDeclarant', label: 'Declarant EORI (H7)', source: 'DERIVED', hint: 'Carrier/ house- filer identification' }),
    ],
  },
  PACT_CA: {
    id: 'PACT_CA',
    code: 'PACT',
    name: 'PACT · Preload Air Cargo Targeting (Canada)',
    authority: 'Canada Border Services Agency (CBSA)',
    scope: 'All commercial air cargo destined to or transiting Canada · house-level eManifest',
    timeline: 'House-level data no later than 11 hours before arrival at first CBSA office (wheels-up allowed for short-haul ≤ 2h)',
    filingChannel: 'eManifest Air (EDIFACT/FNAP + CNSN) via CBSA SWI II',
    responseArtefact: 'CCN linkage + CBSA risk notification (hold / nohold, Do-Not-Load)',
    destinationCountries: ['CA'],
    elements: [
      ...CORE.map((c) => el({ ...c, hint: '' })),
      el({ key: 'ccn', label: 'Cargo Control Number (CCN)', source: 'DERIVED', hint: 'Barcode number that moves with the shipment' }),
      el({ key: 'shipperNameAddress', label: 'Shipper name + full address', source: 'AWB', hint: 'CBSA rejects PO-box-only addresses' }),
      el({ key: 'consigneeNameAddress', label: 'Consignee name + full address', source: 'AWB', hint: '' }),
      el({ key: 'sellerBuyer', label: 'Seller / buyer (if different from parties)', source: 'MANUAL', required: false, hint: '' }),
      el({ key: 'importerCode', label: 'CBSA importer code (BN15)', source: 'MANUAL', hint: 'Business Number of the importer of record' }),
      el({ key: 'provinceOfDestination', label: 'Province of destination', source: 'MANUAL', hint: 'e.g. ON, BC, QC' }),
      el({ key: 'countryOfOrigin', label: 'Country of origin', source: 'MANUAL', hint: '' }),
      el({ key: 'hsCode', label: 'HS commodity code (6+ digits)', source: 'AWB', hint: '' }),
      el({ key: 'unNumber', label: 'UN dangerous goods code', source: 'AWB', required: false, hint: 'Conditional · DGR only' }),
    ],
  },
  PLACI_GB: {
    id: 'PLACI_GB',
    code: 'UK-PLACI',
    name: 'PLACI-GB · UK Pre-loading Advance Cargo Information',
    authority: 'UK Home Office (Digital Intelligence & Targeting · "pre-DICT")',
    scope: 'Cargo on flights departing for the UK · house-level pre-load screening, independent of EU ICS2',
    timeline: 'Pre-loading: before departure of the aircraft to the UK',
    filingChannel: 'UK pre-load API (JSON) · GB EORI required where applicable',
    responseArtefact: 'Risk decision: Load / Do-Not-Load (DNL) + UK MRN at import',
    destinationCountries: ['GB'],
    elements: [
      ...CORE.map((c) => el({ ...c, hint: '' })),
      el({ key: 'houseConsignor', label: 'House consignor (name + address)', source: 'HAWB', hint: 'House-level filing mirrors ICS2 pattern' }),
      el({ key: 'houseConsignee', label: 'House consignee (name + address)', source: 'HAWB', hint: '' }),
      el({ key: 'eoriConsignee', label: 'GB EORI of consignee', source: 'MANUAL', hint: 'Mandatory for commercial imports into GB' }),
      el({ key: 'hsCode', label: 'HS commodity code (6-digit)', source: 'AWB', hint: '' }),
      el({ key: 'securityStatus', label: 'Security screening status (RA/KC)', source: 'MANUAL', hint: 'Regulated Agent / Known Consignor chain' }),
      el({ key: 'unNumber', label: 'UN dangerous goods code', source: 'AWB', required: false, hint: 'Conditional · DGR only' }),
    ],
  },
  PLACI_UAE: {
    id: 'PLACI_UAE',
    code: 'AE-PLACI',
    name: 'PLACI-UAE · UAE Pre-loading Advance Cargo Information',
    authority: 'UAE Federal Customs (Dubai Customs / FCA)',
    scope: 'All air cargo loaded for the UAE · AWB-level pre-load mandate',
    timeline: 'Pre-loading: data lodged before uplift at origin',
    filingChannel: 'Dubai Trade / Mirsal 2 pre-load API',
    responseArtefact: 'Pre-load clearance number + inspection directive',
    destinationCountries: ['AE'],
    elements: [
      ...CORE.map((c) => el({ ...c, hint: '' })),
      el({ key: 'shipperNameAddress', label: 'Shipper name + full address', source: 'AWB', hint: '' }),
      el({ key: 'consigneeNameAddress', label: 'Consignee name + full address', source: 'AWB', hint: 'Local UAE address required for customs' }),
      el({ key: 'hsCode', label: 'HS commodity code (6-digit)', source: 'AWB', hint: 'GCCI harmonised tariff' }),
      el({ key: 'countryOfOrigin', label: 'Country of origin', source: 'MANUAL', hint: '' }),
      el({ key: 'unNumber', label: 'UN dangerous goods code', source: 'AWB', required: false, hint: 'Conditional · DGR only' }),
      el({ key: 'specialHandling', label: 'Special handling codes', source: 'AWB', required: false, hint: 'PER / VAL / CAO ...' }),
    ],
  },
}

export const PLACI_PROGRAM_LIST = Object.values(PLACI_PROGRAMS)

// ------------------------------------------------------------
// SUBMISSION COMPOSITION · derive elements from operational data
// ------------------------------------------------------------

export interface PlaciSourceData {
  awbNumber: string
  houseAwbNumber?: string | null
  flightNo?: string | null
  origin: string
  destination: string
  pieces: number
  grossWeightKg: number
  commodityDescription: string
  hsCode?: string | null
  shipperName: string
  shipperAddress: string
  consigneeName: string
  consigneeAddress: string
  unNumber?: string | null
  specialHandlingCodes?: string | null
  countryOfOrigin?: string | null
  eoriConsignor?: string | null
  eoriConsignee?: string | null
  importerCode?: string | null
  provinceOfDestination?: string | null
  securityStatus?: string | null
}

/** Vague / generic descriptions that regulators explicitly reject. */
const VAGUE_DESCRIPTIONS = [
  'consolidation', 'consolidated', 'spare parts', 'general cargo',
  'samples', 'gifts', 'personal effects', 'accessories', 'parts',
  'foodstuff', 'merchandise', 'commodities',
]

const WATCHLIST_KEYWORDS = [
  'explosive', 'ammunition', 'weapon', 'firearm', 'detonator',
  'dual use', 'gyroscope', 'night vision', 'uranium', 'precision',
]

function pickProgramForRoute(programId: PlaciProgramId, destinationCountry: string): boolean {
  return PLACI_PROGRAMS[programId].destinationCountries.includes(destinationCountry)
}

/** ISO country code from an airport IATA (lookup via Airport.country). */
export interface AirportCountry { iata: string; country: string }

export function resolvePrograms(args: {
  destinationCountry: string
  transitCountries?: string[]
}): PlaciProgramId[] {
  const transit = args.transitCountries ?? []
  return PLACI_PROGRAM_LIST.filter(
    (p) =>
      p.destinationCountries.includes(args.destinationCountry) ||
      transit.some((c) => p.destinationCountries.includes(c)),
  ).map((p) => p.id)
}

/**
 * Compose the element map for a program from available source data,
 * returning { elements, missing } · missing = required keys absent.
 */
export function composeSubmission(programId: PlaciProgramId, data: PlaciSourceData) {
  const program = PLACI_PROGRAMS[programId]
  const elements: Record<string, string> = {}
  const has = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0

  for (const e of program.elements) {
    switch (e.key) {
      case 'mawbNumber': elements[e.key] = data.awbNumber; break
      case 'hawbNumber': if (has(data.houseAwbNumber)) elements[e.key] = data.houseAwbNumber; break
      case 'flightNumber': if (has(data.flightNo)) elements[e.key] = data.flightNo; break
      case 'originAirport': elements[e.key] = data.origin; break
      case 'destinationAirport': elements[e.key] = data.destination; break
      case 'pieces': elements[e.key] = String(data.pieces); break
      case 'grossWeightKg': elements[e.key] = String(data.grossWeightKg); break
      case 'goodsDescription': if (has(data.commodityDescription)) elements[e.key] = data.commodityDescription; break
      case 'hsCode': if (has(data.hsCode)) elements[e.key] = data.hsCode; break
      case 'unNumber': if (has(data.unNumber)) elements[e.key] = data.unNumber; break
      case 'shipperNameAddress':
        if (has(data.shipperName)) elements[e.key] = `${data.shipperName}, ${data.shipperAddress}`
        break
      case 'consigneeNameAddress':
        if (has(data.consigneeName)) elements[e.key] = `${data.consigneeName}, ${data.consigneeAddress}`
        break
      case 'houseConsignor':
        if (has(data.houseAwbNumber) && has(data.shipperName)) elements[e.key] = data.shipperName
        break
      case 'houseConsignee':
        if (has(data.houseAwbNumber) && has(data.consigneeName)) elements[e.key] = data.consigneeName
        break
      case 'eoriConsignor': if (has(data.eoriConsignor)) elements[e.key] = data.eoriConsignor; break
      case 'eoriConsignee': if (has(data.eoriConsignee)) elements[e.key] = data.eoriConsignee; break
      case 'eoriDeclarant': elements[e.key] = 'GB-PREFIX-SQX-DECLARANT'; break
      case 'ccn': elements[e.key] = `CCN-${data.awbNumber.replace(/-/g, '')}`; break
      case 'importerCode': if (has(data.importerCode)) elements[e.key] = data.importerCode; break
      case 'provinceOfDestination': if (has(data.provinceOfDestination)) elements[e.key] = data.provinceOfDestination; break
      case 'countryOfOrigin': if (has(data.countryOfOrigin)) elements[e.key] = data.countryOfOrigin; break
      case 'securityStatus': if (has(data.securityStatus)) elements[e.key] = data.securityStatus; break
      case 'specialHandling': if (has(data.specialHandlingCodes)) elements[e.key] = data.specialHandlingCodes; break
      case 'sellerBuyer': break // manual-only
      default: break
    }
  }

  const missing = program.elements
    .filter((e) => e.required && !(e.key in elements))
    .map((e) => e.key)

  return { elements, missing }
}

// ------------------------------------------------------------
// RISK ENGINE · rule-based pre-assessment mirroring authority logic
// ------------------------------------------------------------

export interface RiskAssessment {
  level: 'HIGH' | 'MEDIUM' | 'LOW'
  score: number
  reasons: string[]
}

/**
 * Transparent rule-based scoring (0-100):
 *   HIGH   >= 60   -> Do-Not-Load expected, manual review
 *   MEDIUM >= 30   -> targeted screening likely
 *   LOW    <  30   -> routine flow
 */
export function assessRisk(args: {
  programId: PlaciProgramId
  data: PlaciSourceData
  missingElements: string[]
}): RiskAssessment {
  let score = 0
  const reasons: string[] = []
  const desc = (args.data.commodityDescription ?? '').toLowerCase()

  for (const w of WATCHLIST_KEYWORDS) {
    if (desc.includes(w)) {
      score += 45
      reasons.push(`Watchlist keyword in goods description: "${w}"`)
      break
    }
  }
  if (VAGUE_DESCRIPTIONS.some((v) => desc === v || desc.includes(v))) {
    score += 30
    reasons.push('Goods description is generic · authorities require a specific description')
  }
  if (args.data.unNumber) {
    score += 20
    reasons.push(`Dangerous goods onboard (UN ${args.data.unNumber})`)
  }
  if (args.missingElements.length > 0) {
    score += Math.min(30, args.missingElements.length * 10)
    reasons.push(`Incomplete filing · missing: ${args.missingElements.join(', ')}`)
  }
  if (desc.includes('pharma') || desc.includes('medicine')) {
    score += 10
    reasons.push('Temperature-controlled / regulated pharma lane · extra screening')
  }

  const level = score >= 60 ? 'HIGH' : score >= 30 ? 'MEDIUM' : 'LOW'
  return { level, score, reasons }
}

/** Should this program apply to the given destination country? */
export function programApplies(programId: PlaciProgramId, destinationCountry: string): boolean {
  return pickProgramForRoute(programId, destinationCountry)
}

export function programForCountry(countryIso: string): PlaciProgramId | null {
  const found = PLACI_PROGRAM_LIST.find((p) => p.destinationCountries.includes(countryIso))
  return found?.id ?? null
}
