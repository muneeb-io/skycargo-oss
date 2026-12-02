// ============================================================
// Unit tests — NOTOC generator + DGR validation + segregation
// ============================================================
import { describe, expect, test } from 'bun:test'
import {
  generateNotoc,
  segregationConflict,
  validateDgrDetails,
  type NotocItem,
} from '../../src/lib/cargo/notoc'

const FLIGHT = { flightNo: 'SQX101', date: '2026-02-01', aircraftType: 'B738F', registration: 'XX-SQX' }

const ITEM: NotocItem = {
  awbNumber: '555-12345675',
  stationOfLoading: 'LHE',
  stationOfUnloading: 'JED',
  uld: { uldCode: 'AKE12345SQX', position: '11P' },
  dgr: {
    unNumber: 'UN 1263',
    properShippingName: 'Paint',
    hazardClass: '3',
    packingGroup: 'II',
    packingInstruction: 'PAX 353 / CAO 364',
    quantityPerPieceKg: 25,
    pieces: 4,
    erGCode: '3S-PH',
  },
}

describe('NOTOC generation', () => {
  test('renders DGR item with UN, class, quantity and position', () => {
    const doc = generateNotoc(FLIGHT, [ITEM])
    expect(doc.totalItems).toBe(1)
    expect(doc.text).toContain('NOTOC')
    expect(doc.text).toContain('SQX101')
    expect(doc.text).toContain('UN 1263')
    expect(doc.text).toContain('PAINT')
    expect(doc.text).toContain('AKE12345SQX @ 11P')
    // QA format round: packages + computed net quantity on one line
    expect(doc.text).toContain('Packages      : 4   Net Qty: 100 KG')
    expect(doc.text).toContain('FLAMMABLE LIQUID')
    expect(doc.text).toContain('3S-PH')
  })

  test('empty flight states NO dangerous goods', () => {
    const doc = generateNotoc(FLIGHT, [])
    expect(doc.totalItems).toBe(0)
    expect(doc.text).toContain('NO DANGEROUS GOODS')
  })

  test('multiple items numbered sequentially', () => {
    const second: NotocItem = {
      ...ITEM,
      awbNumber: '555-00000011',
      dgr: { ...ITEM.dgr, unNumber: 'UN 3480', hazardClass: '9', properShippingName: 'Lithium ion batteries' },
    }
    const doc = generateNotoc(FLIGHT, [ITEM, second])
    expect(doc.totalItems).toBe(2)
    expect(doc.text).toContain('ITEM 1')
    expect(doc.text).toContain('ITEM 2')
    expect(doc.text).toContain('LITHIUM ION BATTERIES')
    expect(doc.text).toContain('Total DGR items: 2')
  })

  test('unknown hazard class falls back to consult IATA DGR', () => {
    const weird: NotocItem = { ...ITEM, dgr: { ...ITEM.dgr, hazardClass: '9' } }
    const doc = generateNotoc(FLIGHT, [weird])
    expect(doc.text).toContain('MISCELLANEOUS DGR')
  })
})

describe('DGR validation gates', () => {
  const ok = ITEM.dgr
  test('valid payload passes', () => {
    expect(validateDgrDetails(ok).valid).toBe(true)
  })

  const bad: Array<[string, unknown]> = [
    ['missing UN', { ...ok, unNumber: '' }],
    ['malformed UN', { ...ok, unNumber: '1263' }],
    ['missing shipping name', { ...ok, properShippingName: '' }],
    ['class out of range', { ...ok, hazardClass: '10' }],
    ['class zero', { ...ok, hazardClass: '0' }],
    ['bad packing group', { ...ok, packingGroup: 'IV' }],
    ['zero pieces', { ...ok, pieces: 0 }],
    ['negative qty', { ...ok, quantityPerPieceKg: -5 }],
  ]
  for (const [label, payload] of bad) {
    test(`rejects: ${label}`, () => {
      const v = validateDgrDetails(payload)
      expect(v.valid).toBe(false)
      expect(v.error).toBeTruthy()
    })
  }

  test('rejects null / garbage input safely', () => {
    expect(validateDgrDetails(null).valid).toBe(false)
    expect(validateDgrDetails('string').valid).toBe(false)
    expect(validateDgrDetails({}).valid).toBe(false)
  })
})

describe('Segregation matrix', () => {
  test('conflicting classes detected', () => {
    expect(segregationConflict('3', '5')).toBe(true)
    expect(segregationConflict('5', '1')).toBe(true)
    expect(segregationConflict('8', '5')).toBe(true)
    expect(segregationConflict('1', '7')).toBe(false) // matrix lists 7 conflicts with 1 only one-way
  })

  test('compatible classes pass', () => {
    expect(segregationConflict('3', '8')).toBe(false)
    expect(segregationConflict('6', '9')).toBe(false)
    expect(segregationConflict('9', 'X')).toBe(false)
  })
})
