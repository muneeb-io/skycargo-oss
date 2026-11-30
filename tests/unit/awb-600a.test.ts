// ============================================================
// Unit tests — IATA Resolution 600a full AWB element set,
// validation, FWB 600a builder, house manifest, print templates
// ============================================================
import { describe, expect, test } from 'bun:test'
import {
  AWB_600A_BOXES,
  AWB_600A_ELEMENTS,
  buildFwb600a,
  buildHouseManifest,
  CHARGES_CODES,
  OTHER_CHARGE_CODES,
  RATE_CLASSES,
  validate600a,
  type Awb600aData,
} from '../../src/lib/cargo/awb-600a'
import { awbFormHtml, cargoManifestHtml, docShell, genericReportHtml, houseManifestHtml, notocHtml } from '../../src/lib/cargo/print-docs'
import { ONE_RECORD_CONTEXT, ONE_RECORD_TYPES, buildAwbGraph, buildWaybill, oneRecordUri } from '../../src/lib/cargo/onerecord'

const VALID: Awb600aData = {
  number: '555-12345675',
  airlinePrefix: '555',
  serialNumber: '1234567',
  checkDigit: 5,
  origin: 'LHE',
  destination: 'DXB',
  shipperName: 'Al-Noor Textiles',
  shipperAddress: 'Cargo Village, Lahore',
  consigneeName: 'Emirates General Trading LLC',
  consigneeAddress: 'Deira, Dubai',
  agentName: 'Al-Noor Cargo',
  agentCity: 'Lahore',
  agentIataCode: '78420011',
  currency: 'USD',
  chargesCode: 'PP',
  weightCharge: 1250,
  valuationCharge: 0,
  pieces: 12,
  grossWeightKg: 640,
  chargeableWeightKg: 640,
  executionDate: new Date('2026-11-01'),
}

describe('Resolution 600a element catalog', () => {
  test('catalog covers boxes 1A to 30 and required elements', () => {
    expect(AWB_600A_ELEMENTS.length).toBeGreaterThanOrEqual(24)
    const boxes = AWB_600A_ELEMENTS.map((e) => e.box)
    for (const b of ['1A', '1B', '1C', '2', '4', '7', '9', '11A-11F', '12', '13', '20', '22A-22L', '30']) {
      expect(boxes).toContain(b)
    }
    // mandatory per Res 600a
    for (const box of ['1A', '1B', '1', '1C', '2', '4', '12', '20', '26', '27', '30']) {
      const el = AWB_600A_ELEMENTS.find((e) => e.box === box)
      expect(el?.required).toBe(true)
    }
    expect(AWB_600A_BOXES.length).toBeGreaterThanOrEqual(15)
  })

  test('code lists are populated', () => {
    expect(RATE_CLASSES['M']).toContain('Minimum')
    expect(RATE_CLASSES['Q']).toContain('Quantity')
    expect(OTHER_CHARGE_CODES['XT']).toContain('Fuel')
    expect(CHARGES_CODES['PP']).toContain('prepaid')
  })
})

describe('validate600a — element-level compliance', () => {
  test('fully valid AWB produces zero errors', () => {
    expect(validate600a(VALID)).toEqual([])
  })

  test('missing required elements are flagged per box', () => {
    const issues = validate600a({ ...VALID, shipperName: '', consigneeName: '', currency: '', origin: 'XX', pieces: 0, grossWeightKg: 0 })
    const boxes = issues.map((i) => i.box)
    expect(boxes).toContain('2')
    expect(boxes).toContain('4')
    expect(boxes).toContain('12')
    expect(boxes).toContain('1')
    expect(boxes).toContain('22A')
    expect(boxes).toContain('22C')
  })

  test('check digit mismatch detected (box 1B)', () => {
    const issues = validate600a({ ...VALID, checkDigit: 3 })
    const cd = issues.find((i) => i.box === '1B')
    expect(cd).toBeDefined()
    expect(cd!.message).toContain('expected 5')
  })

  test('agent IATA code format (box 7)', () => {
    const bad = validate600a({ ...VALID, agentIataCode: 'ABC' })
    expect(bad.find((i) => i.box === '7')).toBeDefined()
    const good = validate600a({ ...VALID, agentIataCode: '78420011CASS' })
    expect(good.find((i) => i.box === '7')).toBeUndefined()
  })

  test('unknown charges code (box 13) rejected', () => {
    const issues = validate600a({ ...VALID, chargesCode: 'ZZ' })
    expect(issues.find((i) => i.box === '13')).toBeDefined()
  })

  test('NVD convention (box 20) — zero is allowed, negative is not', () => {
    expect(validate600a({ ...VALID, declaredValueCarriage: 0 })).toEqual([])
    expect(validate600a({ ...VALID, declaredValueCarriage: -1 }).find((i) => i.box === '20')).toBeDefined()
  })
})

describe('FWB 600a builder (Cargo-IMP MHA)', () => {
  test('contains all 600a sections in order', () => {
    const fwb = buildFwb600a(VALID, [
      { pieces: 12, grossWeightKg: 640, rateClass: 'N', chargeableWeightKg: 640, ratePerKg: 1.95, total: 1248, natureOfGoods: 'TEXTILE GOODS', hsCode: '630260' },
    ])
    expect(fwb.startsWith('FWB')).toBe(true)
    expect(fwb).toContain('1/555 12345675')
    expect(fwb).toContain('2/SHF/LHE/DXB')
    expect(fwb).toContain('3/SHP/Al-Noor Textiles')
    expect(fwb).toContain('5/CNS/Emirates General Trading LLC')
    expect(fwb).toContain('7/AGT/Al-Noor Cargo')
    expect(fwb).toContain('+IE/78420011')
    expect(fwb).toContain('9/CUR/USD/PP')
    expect(fwb).toContain('/NVD')
    expect(fwb).toContain('11/RTD/12/640.0/N//640.0/1.95/1248.00')
    expect(fwb).toContain('HS:630260')
    expect(fwb).toContain('13/LIC/1250.00/0.00/0.00/1250.00')
    expect(fwb.endsWith("'")).toBe(true)
  })

  test('specials stripped from free-text (+ becomes space)', () => {
    const fwbMsg = buildFwb600a({ ...VALID, accountingInformation: 'STL CHEQUE + STORAGE\'S FEE' })
    // free-text specials must be stripped inside the element...
    expect(fwbMsg).toContain('STL CHEQUE   STORAGE S FEE')
    expect(fwbMsg).not.toContain('CHEQUE +')
    // ...while structural FWB markers (' segment terminator, +IE service element) remain
    expect(fwbMsg.endsWith("'")).toBe(true)
    expect(fwbMsg).toContain("+IE/78420011")
  })
})

describe('House manifest (official ONE Record structure)', () => {
  test('totals and structure', () => {
    const hm = buildHouseManifest({
      masterAwbNumber: '555-12345675',
      masterOrigin: 'LHE',
      masterDestination: 'DXB',
      forwarderCode: 'AG-9121',
      rows: [
        { hawbNumber: 'FTL-88101', pieces: 8, slac: 8, grossWeightKg: 450, shipperName: 'Karachi Leather', consigneeName: 'DXB Apparel', natureOfGoods: 'Leather jackets' },
        { hawbNumber: 'FTL-88102', pieces: 12, slac: 12, grossWeightKg: 700, shipperName: 'Sialkot Sports', consigneeName: 'DXB Sports Hub', natureOfGoods: 'Gloves' },
      ],
    })
    expect(hm.houseManifestId).toBe('HM-55512345675')
    expect(hm.totalPieceCount).toBe(20)
    expect(hm.totalSlac).toBe(20)
    expect(hm.totalGrossWeightKg).toBe(1150)
    expect(hm.text).toContain('HOUSE MANIFEST')
    expect(hm.text).toContain('555-12345675')
  })
})

describe('Print templates — AWB 600a form and documents', () => {
  test('AWB form renders numbered boxes and values', () => {
    const html = awbFormHtml({
      ...VALID,
      status: 'RCS',
      paymentTerms: 'PREPAID',
      eAwb: true,
      declaredValueCarriage: 0,
      declaredValueCustoms: 0,
      insuranceValue: 0,
      otherChargesDueAgent: 12.5,
      otherChargesDueCarrier: 168,
      totalCharge: 1430.5,
      awbLines: [{ lineNo: 1, pieces: 12, weightCode: 'K', grossWeightKg: 640, rateClass: 'N', chargeableWeightKg: 640, ratePerKg: 1.95, total: 1248, natureOfGoods: 'TEXTILE GOODS', hsCode: '630260', dimensions: '80x60x40 cm x 12' }],
      otherCharges: [
        { code: 'XT', description: 'Fuel surcharge', amount: 160, dueTo: 'C', paymentTerms: 'PREPAID' },
        { code: 'XF', description: 'Airport transfer', amount: 12.5, dueTo: 'A', paymentTerms: 'PREPAID' },
      ],
    })
    expect(html).toContain('Air Waybill')
    expect(html).toContain('(Air Consignment note)')
    expect(html).toContain("Shipper's Name and Address")
    expect(html).toContain('Consignee\'s Name and Address')
    expect(html).toContain('Conditions of Contract')
    expect(html).toContain('Not negotiable')
    expect(html).toContain('Airport of Destination')
    expect(html).toContain('Total Other Charges Due Agent')
    expect(html).toContain('Total Collect Charges')
    expect(html).toContain('Signature of issuing Carrier or its Agent')
    expect(html).toContain('555-12345675')
    expect(html).toContain('NVD')
    expect(html).toContain('630260')
    expect(html).toContain('e-AWB')
  })

  test('cargo manifest renders rows and totals', () => {
    const html = cargoManifestHtml({
      flightNo: 'SQX101', route: 'LHE-DXB', std: '2026-11-03T08:30:00Z', aircraftType: 'B77F',
      totalPieces: 12, totalGrossWeightKg: 640, totalChargeableWeightKg: 640, totalUlds: 1, dgrItems: 1,
      rows: [{ awbNumber: '555-12345675', origin: 'LHE', destination: 'DXB', pieces: 12, grossWeightKg: 640, chargeableWeightKg: 640, commodityCode: 'GEN', specialHandlingCodes: '', isDgr: true, uldCode: 'AKE12345SQX', position: '1L', paymentTerms: 'PREPAID', status: 'MAN' }],
    })
    expect(html).toContain('Cargo Manifest')
    expect(html).toContain('555-12345675')
    expect(html).toContain('DGR')
    expect(html).toContain('NOTOC attached')
  })

  test('house manifest + NOTOC + generic report render', () => {
    const hm = houseManifestHtml({ houseManifestId: 'HM-55512345675', masterAwb: '555-12345675', route: 'LHE-DXB', totalPieceCount: 20, totalSlac: 20, totalGrossWeightKg: 1150, rows: [] })
    expect(hm).toContain('House Manifest')
    const nt = notocHtml({ flightNo: 'SQX202', route: 'KHI-FRA', std: '2026-11-03T04:00:00Z', aircraft: 'A320F', items: [{ awbNumber: '555-11111111', uldCode: 'PMC65432SQX', unNumber: 'UN 3480', properShippingName: 'Lithium ion batteries', hazardClass: '9', packingGroup: 'II', quantityPerPackage: '20 kg x 2', numberOfPackages: 2, packingInstruction: 'CAO 965', handling: 'MISCELLANEOUS DGR' }] })
    expect(nt).toContain('NOTOC')
    expect(nt).toContain('UN 3480')
    const rpt = genericReportHtml({ title: 'Tonnage by lane', columns: ['Lane', 'AWBs', 'Weight'], rows: [['LHE-DXB', 12, 640]], totalsRow: ['TOTAL', 12, 640] })
    expect(rpt).toContain('Tonnage by lane')
    expect(docShell({ title: 't' }, 'x')).toContain('@page')
  })

  test('HTML escaping prevents injection via data fields', () => {
    const html = awbFormHtml({
      ...VALID,
      shipperName: '<script>alert(1)</script>',
      status: 'RCS',
      paymentTerms: 'PREPAID',
      declaredValueCarriage: 0,
      declaredValueCustoms: 0,
      insuranceValue: 0,
      otherChargesDueAgent: 0,
      otherChargesDueCarrier: 0,
      totalCharge: 1250,
    })
    expect(html).not.toContain('<script>')
    expect(html).toContain('&lt;script&gt;')
  })
})

describe('ONE Record v3.2 official alignment', () => {
  test('official namespace and class list (verified against IATA-1R-DM-Ontology.ttl)', () => {
    expect(ONE_RECORD_CONTEXT).toBe('https://onerecord.iata.org/ns/cargo#')
    expect(ONE_RECORD_TYPES).toContain('Waybill')
    expect(ONE_RECORD_TYPES).toContain('WaybillLineItem')
    expect(ONE_RECORD_TYPES).toContain('BillingDetails')
    expect(ONE_RECORD_TYPES).toContain('DgDeclaration')
    expect(ONE_RECORD_TYPES).toContain('LogisticsEvent')
    // official v3.2 spellings (not Uld/Rating/Charge/Weight/Airport/Station)
    expect(ONE_RECORD_TYPES).toContain('ULD')
    expect(ONE_RECORD_TYPES).toContain('Ratings')
    expect(ONE_RECORD_TYPES).toContain('OtherCharge')
    expect(ONE_RECORD_TYPES).toContain('VolumetricWeight')
    expect(ONE_RECORD_TYPES).toContain('CurrencyValue')
    expect(ONE_RECORD_TYPES).toContain('CodeListElement')
    expect(ONE_RECORD_TYPES).not.toContain('Airport')
    expect(ONE_RECORD_TYPES).not.toContain('Station')
    expect(ONE_RECORD_TYPES).not.toContain('HandlingInformation')
  })

  test('URI pattern is <server>/lr/<kebab-type>/<id>', () => {
    expect(oneRecordUri('Waybill', '55512345675')).toBe('https://skycargo.example/lr/waybill/55512345675')
    expect(oneRecordUri('TransportMovement', 'tm-1')).toContain('/lr/transport-movement/tm-1')
  })

  test('Waybill JSON-LD uses official v3.2 properties (Domain :Waybill set)', () => {
    const wb = buildWaybill({
      awbNumber: '555-12345675', awbPrefix: '555', serialNumber: '1234567', checkDigit: 5,
      origin: 'LHE', destination: 'DXB', pieces: 12, grossWeightKg: 640, chargeableWeightKg: 640,
      volumeM3: 2.4, commodityDescription: 'GEN', specialHandlingCodes: '', shipperName: 'A', consigneeName: 'B',
      totalCharge: 1250, currency: 'USD', status: 'RCS', pieceUris: ['https://skycargo.example/lr/piece/p1'],
      routingTo1: 'LHE', routingBy1: '555', otherChargesDueAgent: 40, paymentTerms: 'PREPAID',
      declaredValueForCarriage: 0, declaredValueForCustoms: 0, houseWaybillNumbers: ['FTL-88101'],
    })
    const p = wb.payload as Record<string, unknown>
    expect(p['@type']).toBe('Waybill')
    expect(p['waybillPrefix']).toBe('555')
    expect(p['waybillNumber']).toBe('12345675')
    expect(p['waybillType']).toBe('S')
    expect(p['modularCheckNumber']).toBe(true)
    expect(Array.isArray(p['waybillLineItems'])).toBe(true)
    // official v3.2 line-item property names
    const li = (p['waybillLineItems'] as Array<Record<string, unknown>>)[0]
    expect(li['grossWeightForRate']).toBeDefined()
    expect(li['chargeableWeightForRate']).toBeDefined()
    expect((li['rateCharge'] as Record<string, unknown>)['currencyUnit']).toBe('USD')
    expect((p['billingDetails'] as Record<string, unknown>)['awbUseIndicator']).toBe('R')
    // NVD is expressed by numericalValue 0 (no nvd flag in official CurrencyValue)
    expect((p['declaredValueForCarriage'] as Record<string, unknown>)['numericalValue']).toBe(0)
    expect((p['declaredValueForCarriage'] as Record<string, unknown>)['currencyUnit']).toBe('USD')
    // shippingInfo is an xsd:string routing text (600a box 11), not an object
    expect(p['shippingInfo']).toBe('TO1/LHE BY1/555')
    // prepaid indicator from paymentTerms (codes:PrepaidCollectIndicator)
    expect(p['weightValuationIndicator']).toBe('P')
    // otherCharges as official OtherCharge[] with entitlement A/C
    const oc = (p['otherCharges'] as Array<Record<string, unknown>>)[0]
    expect(oc['@type']).toBe('OtherCharge')
    expect(oc['entitlement']).toBe('A')
    // parties live on Shipment with partyRole + partyDetails:Company
    const shipment = p['shipment'] as Record<string, unknown>
    expect(shipment['totalGrossWeight']).toBeDefined()
    const parties = shipment['involvedParties'] as Array<Record<string, unknown>>
    expect(parties[0]['partyRole']).toBe('SHIPPER')
    expect((parties[0]['partyDetails'] as Record<string, unknown>)['@type']).toBe('Company')
    expect(Array.isArray(p['houseWaybills'])).toBe(true)
  })

  test('buildAwbGraph produces Waybill + Piece + event timeline (official links)', () => {
    const g = buildAwbGraph(
      {
        number: '555-12345675', airlinePrefix: '555', serialNumber: '1234567', checkDigit: 5,
        origin: 'LHE', destination: 'DXB', pieces: 12, grossWeightKg: 640, chargeableWeightKg: 640,
        volumeM3: 2.4, commodityCode: 'GEN', specialHandlingCodes: '', shipperName: 'A', consigneeName: 'B',
        totalCharge: 1250, currency: 'USD', status: 'RCS',
      },
      [
        { status: 'BKD', station: 'LHE', eventTime: new Date('2026-11-01T08:00:00Z'), remarks: null },
        { status: 'RCS', station: 'LHE', eventTime: new Date('2026-11-01T10:00:00Z'), remarks: 'Received' },
      ],
    )
    const piece = g.piece.payload as Record<string, unknown>
    expect((g.waybill.payload as Record<string, unknown>)['@type']).toBe('Waybill')
    expect(piece['@type']).toBe('Piece')
    // official Piece -> Shipment link + SecurityDeclaration shape
    expect((piece['ofShipment'] as Record<string, unknown>)['@type']).toBe('Shipment')
    const sec = (piece['securityDeclarations'] as Array<Record<string, unknown>>)[0]
    expect(sec['@type']).toBe('SecurityDeclaration')
    expect(sec['securityStatus']).toBe('CARGO_SCREENED')
    // events use eventDate + CodeListElement station location
    expect(g.timeline).toHaveLength(2)
    expect(g.timeline[0]).toMatchObject({ eventCode: 'BKD', eventName: 'BookingConfirmed' })
    expect(g.timeline[1]).toMatchObject({ eventCode: 'RCS', eventName: 'Storage' })
    const evt = g.timeline[1] as unknown as Record<string, unknown>
    const loc = evt['eventLocation'] as Record<string, unknown>
    expect((loc['locationCodes'] as Array<Record<string, unknown>>)[0]['code']).toBe('LHE')
    expect(evt['eventDate']).toBe('2026-11-01T10:00:00.000Z')
  })
})
