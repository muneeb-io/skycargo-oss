// ============================================================
// IATA ONE Record · linked-data (JSON-LD) logistics objects
// Aligned with the OFFICIAL IATA-Cargo/ONE-Record standard
// (2025-07 release, cargo ontology v3.2 · user-provided clone:
// one-record-reference/ONE-Record-master).
// ------------------------------------------------------------
// ONE Record replaces point-to-point Cargo-IMP EDI with a REST
// API over shared logistics objects. Implemented spec points:
//   * URI structure   <server>/lr/<object-type>/<object-id>
//   * JSON-LD @context = official cargo ontology namespace
//   * Classes and properties below were verified 1:1 against the
//     official ontology file working_draft/ontology/
//     IATA-1R-DM-Ontology.ttl (v3.2): e.g. ULD (not "Uld"),
//     Ratings (not "Rating"), OtherCharge, VolumetricWeight,
//     locationCodes (CodeListElement[]), grossWeightForRate /
//     chargeableWeightForRate on WaybillLineItem, currencyUnit
//     on CurrencyValue, recordingOrganization on LogisticsEvent,
//     ofShipment Piece->Shipment link, modularCheckNumber on
//     Waybill, involvedParties on Shipment.
//   * C-IMP FSU status codes mapped to the event vocabulary
// Reference: IATA-Cargo/ONE-Record 2025-07-standard
// (Data-Model/IATA-1R-DM-Ontology.ttl, version 3.2)
// ============================================================

export const ONE_RECORD_SERVER =
  process.env.ONE_RECORD_SERVER ?? 'https://skycargo.example'
export const ONE_RECORD_CONTEXT = 'https://onerecord.iata.org/ns/cargo#'
export const ONE_RECORD_VERSION = '3.2 (2025-07 standard)'

/**
 * Logistics object classes implemented · every name verified against
 * `rdf:type owl:Class` in the official IATA-1R-DM-Ontology.ttl v3.2.
 * (Airport/Station are code-list values reached via Location, not
 * classes; "HandlingInformation" is a property usage, not a class;
 * ULD and Ratings use the official all-caps/plural spellings.)
 */
export const ONE_RECORD_TYPES = [
  'LogisticsObject',
  'PhysicalLogisticsObject',
  'Waybill',
  'WaybillLineItem',
  'Piece',
  'PieceGroup',
  'Item',
  'Shipment',
  'Booking',
  'BookingOption',
  'BookingShipment',
  'Party',
  'Company',
  'Person',
  'LogisticsAgent',
  'Address',
  'Location',
  'CodeListElement',
  'Carrier',
  'LogisticsEvent',
  'TransportMovement',
  'TransportLegs',
  'TransportMeans',
  'ULD',
  'LoadingUnit',
  'LoosePiece',
  'UnitComposition',
  'DgDeclaration',
  'DgProductRadioactive',
  'CustomsInformation',
  'SecurityDeclaration',
  'BillingDetails',
  'AccountingNote',
  'AccountNumber',
  'Insurance',
  'Ratings',
  'OtherCharge',
  'Product',
  'ProductDg',
  'Dimensions',
  'Value',
  'CurrencyValue',
  'VolumetricWeight',
  'ExternalReference',
  'RegulatedEntity',
  'ContactDetail',
  'CO2Emissions',
] as const
export type OneRecordType = (typeof ONE_RECORD_TYPES)[number]

export function isOneRecordType(t: string): t is OneRecordType {
  return (ONE_RECORD_TYPES as readonly string[]).includes(t)
}

/** Canonical object URI · <server>/lr/<type kebab-case>/<id> */
export function oneRecordUri(type: OneRecordType, id: string): string {
  const kebab = type.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase()
  return `${ONE_RECORD_SERVER}/lr/${kebab}/${id}`
}

/**
 * C-IMP FSU status -> ONE Record event vocabulary mapping.
 * (FSU codes stay as eventCode for backward compatibility with
 * the messaging switchboard; eventName follows the ontology.)
 */
export const FSU_TO_ONERECORD_EVENT: Record<string, string> = {
  BKD: 'BookingConfirmed',
  FOH: 'Storage',
  RCS: 'Storage',
  MAN: 'Loading',
  DEP: 'Departure',
  RCF: 'Arrival',
  ARR: 'Arrival',
  NFD: 'Notification',
  OFLD: 'Unloading',
  DLV: 'Delivery',
  CCA: 'Amendment',
  CAN: 'Cancellation',
}

export function mapFsuEvent(fsuCode: string): string | undefined {
  return FSU_TO_ONERECORD_EVENT[fsuCode.toUpperCase()]
}

// ---------------- JSON-LD builders (official v3.2 properties) ----------------

export interface PieceInput {
  pieceId: string
  description: string
  pieces?: number
  grossWeightKg: number
  volumeM3?: number
  uldRef?: string | null
  awbNumber: string
  coload?: boolean
  securityStatus?: string // SECURED | CARGO_SCREENED | UNKNOWN
  hsCode?: string
  unNumber?: string
  specialHandlingCodes?: string
  slac?: number
}

/** cargo:Piece · the central physical object in ONE Record. */
export function buildPiece(input: PieceInput) {
  const uri = oneRecordUri('Piece', input.pieceId)
  const payload: Record<string, unknown> = {
    '@context': ONE_RECORD_CONTEXT,
    '@type': 'Piece',
    '@id': uri,
    'goodsDescription': input.description,
    ...(input.hsCode ? { 'hsCode': input.hsCode } : {}),
    ...(input.specialHandlingCodes ? { 'specialHandlingCodes': input.specialHandlingCodes.split(',').filter(Boolean) } : {}),
    ...(input.slac ? { 'slac': input.slac } : {}),
    'grossWeight': { '@type': 'Value', 'numericalValue': input.grossWeightKg, 'unit': 'KGM' },
    'coload': input.coload ?? false,
    // codes:SecurityStatus values: SECURED | CARGO_SCREENED | UNKNOWN -
    // securityStatus lives on SecurityDeclaration (official v3.2)
    'securityDeclarations': [
      { '@type': 'SecurityDeclaration', 'securityStatus': input.securityStatus ?? 'CARGO_SCREENED' },
    ],
    ...(input.unNumber || input.hsCode
      ? {
          'contentProducts': [
            input.unNumber
              ? { '@type': 'ProductDg', ...(input.hsCode ? { 'hsCode': input.hsCode } : {}), 'unNumber': input.unNumber }
              : { '@type': 'Product', 'hsCode': input.hsCode },
          ],
        }
      : {}),
    ...(input.uldRef ? { 'loadingUnit': { '@type': 'ULD', 'uldSerialNumber': input.uldRef } } : {}),
    // official Piece -> Shipment link (range :Shipment)
    'ofShipment': { '@id': oneRecordUri('Shipment', input.awbNumber.replace('-', '')), '@type': 'Shipment' },
  }
  return { uri, payload }
}

export interface PartyInput {
  companyId: string
  name: string
  addressLines: string
  city: string
  countryCode: string
  role: string // SHIPPER | CONSIGNEE | AGENT | CARRIER
  accountNumber?: string
}

/**
 * cargo:Party { partyRole, partyDetails: cargo:Company } · official
 * v3.2 pattern: Party has exactly two properties (partyRole,
 * partyDetails; range LogisticsAgent, Company is its concrete
 * subclass). Account numbers are Resolution 600a boxes 3/5/8 data
 * and stay in the system of record / FWB exchange.
 */
export function buildParty(input: PartyInput) {
  const uri = oneRecordUri('Party', input.companyId)
  const payload = {
    '@context': ONE_RECORD_CONTEXT,
    '@type': 'Party',
    '@id': uri,
    'partyRole': input.role, // SHIPPER | CONSIGNEE | AGENT | CARRIER
    'partyDetails': {
      '@type': 'Company',
      '@id': oneRecordUri('Company', input.companyId),
      'name': input.name,
      ...(input.role === 'AGENT' && input.accountNumber
        ? { 'iataCargoAgentCode': input.accountNumber }
        : {}),
    },
  }
  return { uri, payload }
}

export interface WaybillInput {
  awbNumber: string // 555-12345675
  awbPrefix: string
  serialNumber: string
  checkDigit: number
  origin: string
  destination: string
  pieces: number
  grossWeightKg: number
  chargeableWeightKg: number
  volumeM3: number
  commodityDescription: string
  specialHandlingCodes: string
  shipperName: string
  consigneeName: string
  totalCharge: number
  currency: string
  status: string
  pieceUris: string[]
  // official v3.2 extensions (optional · 600a mapping)
  routingTo1?: string
  routingBy1?: string
  routingTo2?: string
  routingBy2?: string
  chargesCode?: string
  accountingInformation?: string
  declaredValueForCarriage?: number
  declaredValueForCustoms?: number
  otherChargesDueAgent?: number
  otherChargesDueCarrier?: number
  paymentTerms?: string // PREPAID | COLLECT (600a box 14)
  executionDate?: string | Date | null
  houseWaybillNumbers?: string[]
}

/**
 * cargo:Waybill · the e-AWB as a ONE Record object (FWB equivalent).
 * Property set verified against the official ontology v3.2 (Domain
 * :Waybill): waybillPrefix, waybillNumber, waybillType,
 * modularCheckNumber, departureLocation/arrivalLocation (Location with
 * locationCodes: CodeListElement[]), shippingInfo (xsd:string · 600a
 * box 11 routing text), shipment, waybillLineItems
 * (grossWeightForRate/chargeableWeightForRate/rateCharge),
 * weightValuationIndicator + otherChargesIndicator
 * (codes:PrepaidCollectIndicator P|C), otherCharges (OtherCharge[]),
 * declaredValueForCarriage/Customs (CurrencyValue, 0 = NVD),
 * accountingInformation, billingDetails (awbExecutionDate,
 * awbUseIndicator), houseWaybills. Pieces link back via Piece->ofShipment.
 */
export function buildWaybill(input: WaybillInput) {
  const id = input.awbNumber.replace('-', '')
  const uri = oneRecordUri('Waybill', id)
  const cv = (n: number) => ({ '@type': 'CurrencyValue', 'numericalValue': n, 'currencyUnit': input.currency })
  const lineItem = {
    '@type': 'WaybillLineItem',
    'lineItemNumber': 1,
    'rcp': input.pieces,
    'rateClassCode': 'N', // codes:RateClassCode
    'grossWeightForRate': { '@type': 'Value', 'numericalValue': input.grossWeightKg, 'unit': 'KGM' },
    'chargeableWeightForRate': { '@type': 'Value', 'numericalValue': input.chargeableWeightKg, 'unit': 'KGM' },
    'rateCharge': cv(input.totalCharge),
  }
  const indicator = (input.paymentTerms ?? 'PREPAID').toUpperCase().startsWith('C') ? 'C' : 'P'
  const routing = [
    input.routingTo1 && `TO1/${input.routingTo1}`, input.routingBy1 && `BY1/${input.routingBy1}`,
    input.routingTo2 && `TO2/${input.routingTo2}`, input.routingBy2 && `BY2/${input.routingBy2}`,
  ].filter(Boolean).join(' ')
  const otherCharges = [
    ...(input.otherChargesDueAgent ? [{ code: 'XT', amount: input.otherChargesDueAgent, entitlement: 'A' }] : []),
    ...(input.otherChargesDueCarrier ? [{ code: 'SC', amount: input.otherChargesDueCarrier, entitlement: 'C' }] : []),
  ].map((oc) => ({
    '@type': 'OtherCharge',
    'otherChargeCode': oc.code, // codes:OtherChargeCode
    'otherChargeAmount': cv(oc.amount),
    'entitlement': oc.entitlement, // codes:EntitlementCode A=due agent, C=due carrier
    'chargePaymentType': indicator, // codes:PrepaidCollectIndicator
  }))
  const payload: Record<string, unknown> = {
    '@context': ONE_RECORD_CONTEXT,
    '@type': 'Waybill',
    '@id': uri,
    'waybillPrefix': input.awbPrefix,
    'waybillNumber': `${input.serialNumber}${input.checkDigit}`,
    'waybillType': 'S', // S = master shipment set (Res 600a)
    'modularCheckNumber': true, // mod-7 check digit included in waybillNumber
    'departureLocation': {
      '@type': 'Location',
      'locationCodes': [{ '@type': 'CodeListElement', 'code': input.origin, 'codeListName': 'IATA airport code' }],
      'locationType': 'AIRPORT',
    },
    'arrivalLocation': {
      '@type': 'Location',
      'locationCodes': [{ '@type': 'CodeListElement', 'code': input.destination, 'codeListName': 'IATA airport code' }],
      'locationType': 'AIRPORT',
    },
    // 600a box 11 · routing text (official property is xsd:string)
    ...(routing ? { 'shippingInfo': routing } : {}),
    'shipment': {
      '@type': 'Shipment',
      'totalGrossWeight': { '@type': 'Value', 'numericalValue': input.grossWeightKg, 'unit': 'KGM' },
      'totalVolume': { '@type': 'Value', 'numericalValue': input.volumeM3, 'unit': 'MTQ' },
      'goodsDescription': input.commodityDescription,
      ...(input.specialHandlingCodes
        ? { 'specialHandlingCodes': input.specialHandlingCodes.split(',').filter(Boolean) }
        : {}),
      'involvedParties': [
        { '@type': 'Party', 'partyRole': 'SHIPPER', 'partyDetails': { '@type': 'Company', 'name': input.shipperName } },
        { '@type': 'Party', 'partyRole': 'CONSIGNEE', 'partyDetails': { '@type': 'Company', 'name': input.consigneeName } },
      ],
      'waybill': { '@id': uri, '@type': 'Waybill' },
    },
    'waybillLineItems': [lineItem],
    'weightValuationIndicator': indicator, // P = prepaid, C = collect
    'otherChargesIndicator': indicator,
    ...(otherCharges.length ? { 'otherCharges': otherCharges } : {}),
    ...(input.chargesCode ? { 'carrierChargeCode': input.chargesCode } : {}),
    // Declared values (600a boxes 20/21): 0 means NVD / NVV · the
    // CurrencyValue carries no nvd flag in the official ontology
    'declaredValueForCarriage': cv(input.declaredValueForCarriage ?? 0),
    'declaredValueForCustoms': cv(input.declaredValueForCustoms ?? 0),
    ...(input.accountingInformation ? { 'accountingInformation': input.accountingInformation } : {}),
    'billingDetails': {
      '@type': 'BillingDetails',
      'awbExecutionDate': input.executionDate ? new Date(input.executionDate).toISOString() : new Date().toISOString(),
      'awbUseIndicator': 'R', // codes:AWBUseIndicator · R = revenue
    },
    ...(input.houseWaybillNumbers?.length
      ? { 'houseWaybills': input.houseWaybillNumbers.map((h) => ({ '@type': 'Waybill', 'waybillNumber': h, 'waybillType': 'H' })) }
      : {}),
  }
  return { uri, payload }
}

export interface EventInput {
  eventCode: string // FSU code (RCS, DEP...)
  objectUri: string // @id of the object the event happened to
  objectType: string
  station: string
  eventTime: Date | string
  remarks?: string | null
  actor?: string
}

/**
 * cargo:LogisticsEvent · embeddable on any logistics object. Official
 * v3.2 properties: eventCode, eventName, eventDate, eventFor,
 * eventLocation, creationDate, recordingActor/recordingOrganization.
 * Free-text remarks stay in the system MessageLog (the ontology has
 * no remarks property on LogisticsEvent).
 */
export function buildLogisticsEvent(input: EventInput) {
  const eventName = mapFsuEvent(input.eventCode) ?? 'GenericEvent'
  const payload: Record<string, unknown> = {
    '@context': ONE_RECORD_CONTEXT,
    '@type': 'LogisticsEvent',
    'eventCode': input.eventCode.toUpperCase(),
    'eventName': eventName,
    'eventDate': new Date(input.eventTime).toISOString(),
    'eventLocation': {
      '@type': 'Location',
      'locationCodes': [{ '@type': 'CodeListElement', 'code': input.station, 'codeListName': 'IATA airport code' }],
      'locationType': 'AIRPORT',
    },
    'eventFor': { '@id': input.objectUri, '@type': input.objectType },
    ...(input.actor ? { 'recordingOrganization': { '@type': 'Company', 'name': input.actor } } : {}),
  }
  return payload
}

/** Aggregated ONE Record view of an operational AWB (used by the explorer). */
export function buildAwbGraph(awb: {
  number: string
  airlinePrefix: string
  serialNumber: string
  checkDigit: number
  origin: string
  destination: string
  pieces: number
  grossWeightKg: number
  chargeableWeightKg: number
  volumeM3: number
  commodityCode: string
  specialHandlingCodes: string
  shipperName: string
  consigneeName: string
  totalCharge: number
  currency: string
  status: string
  // optional 600a extensions
  routingTo1?: string
  routingBy1?: string
  routingTo2?: string
  routingBy2?: string
  chargesCode?: string
  accountingInformation?: string
  declaredValueCarriage?: number
  declaredValueCustoms?: number
  otherChargesDueAgent?: number
  otherChargesDueCarrier?: number
  paymentTerms?: string
  executionDate?: Date | null
  houseAwbs?: Array<{ number: string }>
}, events: Array<{ status: string; station: string; eventTime: Date; remarks: string | null }>) {
  const waybill = buildWaybill({
    awbNumber: awb.number,
    awbPrefix: awb.airlinePrefix,
    serialNumber: awb.serialNumber,
    checkDigit: awb.checkDigit,
    origin: awb.origin,
    destination: awb.destination,
    pieces: awb.pieces,
    grossWeightKg: awb.grossWeightKg,
    chargeableWeightKg: awb.chargeableWeightKg,
    volumeM3: awb.volumeM3,
    commodityDescription: awb.commodityCode,
    specialHandlingCodes: awb.specialHandlingCodes,
    shipperName: awb.shipperName,
    consigneeName: awb.consigneeName,
    totalCharge: awb.totalCharge,
    currency: awb.currency,
    status: awb.status,
    paymentTerms: awb.paymentTerms,
    routingTo1: awb.routingTo1,
    routingBy1: awb.routingBy1,
    routingTo2: awb.routingTo2,
    routingBy2: awb.routingBy2,
    chargesCode: awb.chargesCode,
    accountingInformation: awb.accountingInformation,
    declaredValueForCarriage: awb.declaredValueCarriage,
    declaredValueForCustoms: awb.declaredValueCustoms,
    otherChargesDueAgent: awb.otherChargesDueAgent,
    otherChargesDueCarrier: awb.otherChargesDueCarrier,
    executionDate: awb.executionDate,
    houseWaybillNumbers: awb.houseAwbs?.map((h) => h.number),
    pieceUris: [oneRecordUri('Piece', `piece-${awb.number.replace('-', '')}`)],
  })
  const piece = buildPiece({
    pieceId: `piece-${awb.number.replace('-', '')}`,
    description: `${awb.commodityCode} shipment`,
    pieces: awb.pieces,
    grossWeightKg: awb.grossWeightKg,
    volumeM3: awb.volumeM3,
    awbNumber: awb.number,
  })
  const timeline = events.map((e) =>
    buildLogisticsEvent({
      eventCode: e.status,
      objectUri: waybill.uri,
      objectType: 'Waybill',
      station: e.station,
      eventTime: e.eventTime,
      remarks: e.remarks,
    }),
  )
  return { waybill, piece, timeline }
}
