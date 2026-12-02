// ============================================================
// QA ROUND 3 — USER-REPORTED FINDING #1 REGRESSION SUITE
// "AWB jo mny dia print krny per phr bhi old file a rahi hy"
//
// Layout contract = the user's standard AWB document
// (upload/Air waybill form.pdf). The printed form must contain
// every box of the paper AWB, in the paper wording. The old
// summarized table layout is gone — these assertions lock the
// standard layout in place.
// ============================================================
import { describe, expect, test } from 'bun:test'
import { awbFormHtml } from '../../src/lib/cargo/print-docs'

const BASE = {
  number: '214-49173854',
  airlinePrefix: '214',
  serialNumber: '4917385',
  checkDigit: 4,
  origin: 'KHI',
  destination: 'LHR',
  status: 'RCS',
  currency: 'USD',
  paymentTerms: 'PREPAID',
  chargesCode: 'PP',
  shipperName: 'Sitara Textile Mills',
  shipperAddress: 'Plot 25, SITE Area, Karachi, Pakistan',
  shipperAccountNumber: 'ACC-7781',
  consigneeName: 'High Street Fashion Ltd',
  consigneeAddress: '12 Oxford Street, London, UK',
  consigneeAccountNumber: 'HSF-2210',
  agentName: 'Speedex Cargo Agency',
  agentCity: 'Karachi',
  agentIataCode: '21412345',
  agentAccountNumber: 'SPD-0091',
  requestedRouting: 'KHI-LHE-LHR',
  accountingInformation: 'CASS — AGENT 21412345',
  routingTo1: 'LHE', routingBy1: 'PK', routingTo2: 'LHR', routingBy2: 'PK',
  routingAirportOfDest: 'LHR',
  issuingCarrierName: 'SkyCargo Intl. Cargo (demo)',
  issuingCarrierAddress: 'Jinnah Intl Airport, Karachi',
  declaredValueCarriage: 0,
  declaredValueCustoms: 0,
  insuranceValue: 0,
  handlingInfo: 'KEEP COOL STORE',
  weightCharge: 2840.5,
  valuationCharge: 0,
  otherChargesDueAgent: 15,
  otherChargesDueCarrier: 120,
  totalCharge: 2975.5,
  pieces: 24,
  grossWeightKg: 811.5,
  chargeableWeightKg: 811.5,
  awbFlightNo: 'SQX711',
  awbFlightDate: '2026-11-05T10:00:00Z',
  executionDate: '2026-11-03T09:30:00Z',
  executionPlace: 'Karachi',
  shipperSignature: 'M. Aslam',
  carrierSignature: 'SQX Cargo Counter 4',
  eAwb: true,
  isDgr: false,
  awbLines: [
    { lineNo: 1, pieces: 24, weightCode: 'K', grossWeightKg: 811.5, rateClass: 'Q', commodityItemNo: 'X100', chargeableWeightKg: 811.5, ratePerKg: 3.5, total: 2840.5, natureOfGoods: 'READYMADE GARMENTS', hsCode: '6204', dimensions: '80x60x50 cm x 24' },
  ],
  otherCharges: [
    { code: 'AWC', description: 'AWB fee — carrier', amount: 15, dueTo: 'A', paymentTerms: 'PREPAID' },
    { code: 'XT', description: 'Fuel surcharge', amount: 120, dueTo: 'C', paymentTerms: 'PREPAID' },
  ],
}

describe('Standard AWB print form — layout contract (user document)', () => {
  const html = awbFormHtml(BASE as never)

  test('title block: Not negotiable / Air Waybill / Air Consignment note / issued by', () => {
    expect(html).toContain('Not negotiable')
    expect(html).toContain('Air Waybill')
    expect(html).toContain('(Air Consignment note)')
    expect(html).toContain('issued by')
    expect(html).toContain('Copies 1, 2 and 3 of this Air Waybill are originals and have the same validity')
    expect(html).toContain('SkyCargo Intl. Cargo (demo)')
  })

  test('shipper / consignee / agent / accounting boxes with paper labels', () => {
    expect(html).toContain("Shipper's Name and Address")
    expect(html).toContain("Shipper's Account Number")
    expect(html).toContain("Consignee's Name and Address")
    expect(html).toContain("Consignee's Account Number")
    expect(html).toContain("Issuing Carrier's Agent Name and City")
    expect(html).toContain("Agent's IATA Code")
    expect(html).toContain('Accounting Information')
    expect(html).toContain('Account No.')
  })

  test('conditions of contract paragraph present', () => {
    expect(html).toContain('Conditions of Contract')
    expect(html).toContain("THE SHIPPER'S ATTENTION IS DRAWN TO THE NOTICE CONCERNING CARRIER'S LIMITATION OF LIABILITY")
  })

  test('routing band: To/By First Carrier, Currency, CHGS Code, WT/VAL + Other PPD/COLL', () => {
    expect(html).toContain('By First Carrier')
    expect(html).toContain('Routing and Destination')
    expect(html).toContain('CHGS Code')
    expect(html).toContain('WT/VAL')
    expect(html).toContain('PPD')
    expect(html).toContain('COLL')
    expect(html).toContain('Optional Shipping Information')
    expect(html).toContain('Reference Number')
  })

  test('declared values: NVD and NVV when zero', () => {
    expect(html).toContain('NVD')
    expect(html).toContain('NVV')
  })

  test('destination / flight-date / insurance band', () => {
    expect(html).toContain('Airport of Destination')
    expect(html).toContain('Flight/Date')
    expect(html).toContain('For Carrier Use Only')
    expect(html).toContain('Amount of Insurance')
    expect(html).toContain('NIL')
    expect(html).toContain('INSURANCE')
    expect(html).toContain('SQX711/05NOV26')
  })

  test('handling information + USA export notice', () => {
    expect(html).toContain('Handling information')
    expect(html).toContain('KEEP COOL STORE')
    expect(html).toContain('(For U.S.A. use only)')
  })

  test('goods grid: RCP, Gross Weight, kg/lb, Rate Class, Chargeable Weight, Rate, Charge, Total, Nature and Quantity', () => {
    expect(html).toContain('No of Pieces')
    expect(html).toContain('RCP')
    expect(html).toContain('Gross')
    expect(html).toContain('Rate Class')
    expect(html).toContain('Commodity Item No.')
    expect(html).toContain('Chargeable')
    expect(html).toContain('Nature and Quantity of Goods')
    expect(html).toContain('READYMADE GARMENTS')
    expect(html).toContain('6204')
    expect(html).toContain('80x60x50 cm x 24')
    expect(html).toContain('811.5')
  })

  test('charges staircase: Weight Charge / Valuation / Tax / Due Agent / Due Carrier / Totals / conversion / carrier boxes', () => {
    expect(html).toContain('Weight Charge')
    expect(html).toContain('Valuation Charge')
    expect(html).toContain('Tax')
    expect(html).toContain('Total Other Charges Due Agent')
    expect(html).toContain('Total Other Charges Due Carrier')
    expect(html).toContain('Total Prepaid')
    expect(html).toContain('Total Collect')
    expect(html).toContain('Currency Conversion Rates')
    expect(html).toContain('CC Charges in Dest. Currency')
    expect(html).toContain("For Carrier's Use only")
    expect(html).toContain('Charges at Destination')
    expect(html).toContain('Total Collect Charges')
  })

  test('prepaid election: amounts land on the prepaid side with the PPD tick filled', () => {
    // PREPAID → filled tick span carries the .on class next to PPD
    expect(html).toMatch(/tck on"><\/span>PPD/)
    // weight charge amount appears in the staircase
    expect(html).toContain('2840.50')
    expect(html).toContain('2975.50')
    // other charge codes listed in the Other Charges box
    expect(html).toContain('AWC')
    expect(html).toContain('XT')
  })

  test('certification block: shipper DG certification + both signature lines', () => {
    expect(html).toContain('Shipper certifies that the particulars on the face hereof are correct')
    expect(html).toContain('Signature of Shipper or his Agent')
    expect(html).toContain('Executed on (date)')
    expect(html).toContain('Signature of issuing Carrier or its Agent')
    expect(html).toContain('03NOV26')
    expect(html).toContain('Karachi')
  })

  test('collect AWB puts amounts on the collect side instead', () => {
    const collect = awbFormHtml({ ...BASE, paymentTerms: 'COLLECT' } as never)
    expect(collect).toMatch(/tck on"><\/span>COLL/)
    expect(collect).toMatch(/tck"><\/span>PPD/)
  })

  test('DGR handling note appears for dangerous goods', () => {
    const dgr = awbFormHtml({ ...BASE, isDgr: true } as never)
    expect(dgr).toContain('DANGEROUS GOODS')
  })

  test('old summarized layout is gone (no title-strip / awb-grid artifacts)', () => {
    expect(html).not.toContain('title-strip')
    expect(html).not.toContain('awb-grid')
    expect(html).not.toContain('numbox')
  })

  test('XSS safety retained on every echoed field', () => {
    const evil = awbFormHtml({ ...BASE, shipperName: '<script>alert(1)</script>', shipperAddress: '<img src=x onerror=alert(2)>' } as never)
    expect(evil).not.toContain('<script>')
    expect(evil).not.toContain('<img src=x')
    expect(evil).toContain('&lt;script&gt;')
  })
})
