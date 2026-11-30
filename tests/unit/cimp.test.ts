// ============================================================
// Unit tests — C-IMP message builders + inbound detection
// ============================================================
import { describe, expect, test } from 'bun:test'
import {
  buildFfrMessage,
  buildFhlMessage,
  buildFsuMessage,
  buildFwbMessage,
  detectMessageType,
  splitAwb,
} from '../../src/lib/cargo/cimp'

describe('FSU builder', () => {
  test('structure: header, status line, payload with serial+prefix+cd', () => {
    const msg = buildFsuMessage({
      status: 'RCS',
      awbNumber: '555-12345675',
      station: 'LHE',
      eventTime: new Date(Date.UTC(2026, 1, 1, 12, 30)),
      pieces: 4,
      weightKg: 100.4,
    })
    const lines = msg.split('\n')
    expect(lines[0]).toBe('FSU')
    expect(lines[1]).toContain('SQX')
    expect(lines[1]).toContain('LHE')
    expect(lines[2]).toBe('2FSU/RCS')
    // payload: RCS/<serial><prefix><cd> <station>/<ddhhmm>/
    expect(lines[3]).toMatch(/^3RCS\/12345675555 LHE\/011230\/$/) // DDHHMM
    expect(lines).toEqual(expect.arrayContaining([expect.stringContaining('5WT/4P/100.4K')]))
  })

  test('flight and remarks lines included when provided', () => {
    const msg = buildFsuMessage({
      status: 'DEP',
      awbNumber: '555-12345675',
      station: 'LHE',
      eventTime: new Date(),
      flightNo: 'SQX101',
      remarks: 'offload 2 pieces due weight',
    })
    expect(msg).toContain('4FLT/SQX101')
    expect(msg).toContain('6RMK/OFFLOAD 2 PIECES DUE WEIGHT') // uppercased
  })

  test('remarks truncated to 60 chars', () => {
    const msg = buildFsuMessage({
      status: 'DLV',
      awbNumber: '555-12345675',
      station: 'JED',
      eventTime: new Date(),
      remarks: 'X'.repeat(200),
    })
    expect(msg).toContain('6RMK/' + 'X'.repeat(60))
    expect(msg).not.toContain('X'.repeat(61))
  })
})

describe('FWB builder', () => {
  const base = {
    awbNumber: '555-12345675',
    origin: 'LHE',
    destination: 'JED',
    shipper: { name: 'Al-Noor Cargo Services' },
    consignee: { name: 'Jeddah Distribution Co' },
    pieces: 12,
    grossWeightKg: 480,
    chargeableWeightKg: 480,
    commodityCode: 'GEN',
    commodityDescription: 'Home textiles',
    paymentTerms: 'PREPAID' as const,
    currency: 'USD',
    weightCharge: 1392,
  }

  test('core boxes present, NVD when no declared value', () => {
    const msg = buildFwbMessage(base)
    expect(msg).toContain('FWB')
    expect(msg).toContain('3/LHE/12345675555')
    expect(msg).toContain('12/JEDDAH DISTRIBUTION CO')
    expect(msg).toContain('15/JED')
    expect(msg).toContain('22/USD/12P/480K/GEN')
    expect(msg).toContain('22A/P/1392.00')
    expect(msg).toContain('22C/0.00')
    expect(msg).toContain('11/NVD') // no declared value
    expect(msg).toContain('8/HOME TEXTILES')
  })

  test('COLLECT terms + declared value rendered', () => {
    const msg = buildFwbMessage({ ...base, paymentTerms: 'COLLECT', declaredValueCarriage: 1250 })
    expect(msg).toContain('22A/C/')
    expect(msg).toContain('11/1250.00')
  })

  test('shipper/consignee names truncated at 35 chars', () => {
    const msg = buildFwbMessage({ ...base, shipper: { name: 'S'.repeat(80) } })
    expect(msg).toContain('7/' + 'S'.repeat(35))
    expect(msg).not.toContain('S'.repeat(36))
  })

  test('DGR annotation included when provided', () => {
    const msg = buildFwbMessage({ ...base, dgr: 'UN3480,C9,PGII' })
    expect(msg).toContain('DGR:UN3480,C9,PGII')
  })
})

describe('FHL + FFR builders', () => {
  test('FHL lists houses under master', () => {
    const msg = buildFhlMessage({
      masterAwbNumber: '555-12345675',
      origin: 'LHE',
      destination: 'DXB',
      houses: [
        { number: 'FTL-88101', pieces: 8, grossWeightKg: 450.6, shipperName: 'Karachi Leather Exports', consigneeName: 'DXB Apparel LLC' },
        { number: 'FTL-88102', pieces: 12, grossWeightKg: 700, shipperName: 'Sialkot Sports Corp', consigneeName: 'DXB Sports Hub' },
      ],
    })
    expect(msg).toContain('FHL')
    expect(msg).toContain('3/LHEDXB/12345675555')
    expect(msg).toContain('4/FTL-88101/8P/451K/KARACHI LEATHER EXPO/DXB APPAREL LLC')
    expect(msg).toContain('4/FTL-88102/12P/700K/')
  })

  test('FFR financial record with total', () => {
    const msg = buildFfrMessage({
      awbNumber: '555-12345675',
      origin: 'LHE',
      destination: 'JED',
      agentCode: 'AG-7842',
      currency: 'USD',
      weightCharge: 1392,
      valuationCharge: 5,
      otherCharges: 20,
      total: 1417,
      paymentTerms: 'PREPAID',
    })
    expect(msg).toContain('FFR')
    expect(msg).toContain('4/AG-7842')
    expect(msg).toContain('6/WT/1392.00')
    expect(msg).toContain('9/TT/1417.00')
  })
})

describe('AWB split + inbound detection', () => {
  test('splitAwb tolerates separators', () => {
    expect(splitAwb('555-12345675')).toEqual({ prefix: '555', serial: '1234567', checkDigit: 5 })
    expect(splitAwb('555 12345675')).toEqual({ prefix: '555', serial: '1234567', checkDigit: 5 })
  })

  test('detects all inbound types incl. lowercase and SSM/ASM patterns', () => {
    expect(detectMessageType('FSU\n2FSU/RCS')).toBe('FSU')
    expect(detectMessageType('fwb\n2FWB/')).toBe('FWB')
    expect(detectMessageType('FHL\n2FHL/')).toBe('FHL')
    expect(detectMessageType('FFR\n2FFR/A')).toBe('FFR')
    expect(detectMessageType('SSM\n1SSIM\n2SSM F 01JAN26 SQX101')).toBe('SSM')
    expect(detectMessageType('1SSIM\n2ASM CNL ...')).toBe('ASM')
    expect(detectMessageType('hello world')).toBe('UNKNOWN')
    expect(detectMessageType('')).toBe('UNKNOWN')
  })
})
