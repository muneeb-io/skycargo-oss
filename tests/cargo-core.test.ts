import { describe, expect, test } from 'bun:test'
import { parseSsim, parseSsimDate, expandScheduleToFlights } from '../src/lib/cargo/ssim-parser'
import { canTransition, nextStatuses, isTerminal } from '../src/lib/cargo/state-machine'
import { validateAwbNumber, buildAwbNumber, checkDigitFor } from '../src/lib/cargo/awb'
import { generateNotoc, validateDgrDetails, segregationConflict } from '../src/lib/cargo/notoc'
import { buildFsuMessage, buildFwbMessage, detectMessageType, splitAwb } from '../src/lib/cargo/cimp'
import { buildCargoManifest } from '../src/lib/cargo/manifest'

describe('SSIM parser', () => {
  const MSG = [
    'SSM',
    '1SSIM',
    '2SSM F 01DEC2631DEC26 1234567 SQX101 LHEJED B738 Y 0830 1130',
    '/PRIORITY PERISHABLES',
    '2SSM F 01DEC2631DEC26 135 SQX202 KHIISB A320 Y 1015 1145',
    '2ASM CNL 01DEC2631DEC26 12 SQX999 LHEISB',
  ].join('\n')

  test('parses SSM schedule lines', () => {
    const r = parseSsim(MSG)
    expect(r.errors).toHaveLength(0)
    expect(r.schedules).toHaveLength(2)
    const s1 = r.schedules[0]
    expect(s1.flightNo).toBe('SQX101')
    expect(s1.origin).toBe('LHE')
    expect(s1.destination).toBe('JED')
    expect(s1.daysOfWeek).toBe('1234567')
    expect(s1.aircraftTypeCode).toBe('B738')
    expect(s1.stdTime).toBe('0830')
    expect(s1.remarks).toBe('PRIORITY PERISHABLES')
  })

  test('parses subset day-of-operation', () => {
    const r = parseSsim(MSG)
    expect(r.schedules[1].daysOfWeek).toBe('135')
  })

  test('parses ASM cancel advisory', () => {
    const r = parseSsim(MSG)
    expect(r.advisories).toHaveLength(1)
    expect(r.advisories[0].action).toBe('CNL')
    expect(r.advisories[0].flightNo).toBe('SQX999')
  })

  test('rejects invalid lines with useful errors', () => {
    const r = parseSsim('SSM\n1SSIM\n2SSM F BADDATE 1234567 SQX101 LHEJED B738 Y 0830 1130')
    expect(r.schedules).toHaveLength(0)
    expect(r.errors.length).toBeGreaterThan(0)
  })

  test('date parsing', () => {
    const d = parseSsimDate('01DEC26')
    expect(d?.getUTCFullYear()).toBe(2026)
    expect(d?.getUTCMonth()).toBe(11)
    expect(parseSsimDate('32DEC26')).toBeNull()
  })

  test('expands schedule into concrete flights by day-of-week', () => {
    const r = parseSsim(MSG)
    const flights = expandScheduleToFlights(
      r.schedules[1],
      new Date(Date.UTC(2026, 11, 1)),
      new Date(Date.UTC(2026, 11, 14)),
      { maxPayloadKg: 15000, maxVolumeM3: 35, uldPositions: 8 },
    )
    // 01DEC26 is a Tuesday; days 1,3,5 = Mon/Wed/Fri -> 6 flights over 2 weeks
    expect(flights).toHaveLength(6)
    for (const f of flights) {
      expect([1, 3, 5]).toContain(f.std.getUTCDay() === 0 ? 7 : f.std.getUTCDay())
    }
  })
})

describe('Shipment state machine', () => {
  test('standard happy path', () => {
    const path = ['BKD', 'FOH', 'RCS', 'MAN', 'DEP', 'ARR', 'RCF', 'NFD', 'DLV']
    for (let i = 0; i < path.length - 1; i += 1) {
      expect(canTransition(path[i] as never, path[i + 1] as never)).toBe(true)
    }
  })

  test('rejects illegal jumps', () => {
    expect(canTransition('BKD', 'DEP')).toBe(false)
    expect(canTransition('FOH', 'DLV')).toBe(false)
    expect(canTransition('DLV', 'RCF')).toBe(false)
  })

  test('offload recovery', () => {
    expect(canTransition('MAN', 'OFLD')).toBe(true)
    expect(canTransition('DEP', 'OFLD')).toBe(true)
    expect(canTransition('OFLD', 'MAN')).toBe(true)
    expect(nextStatuses('OFLD')).toContain('MAN')
  })

  test('terminal statuses', () => {
    expect(isTerminal('DLV')).toBe(true)
    expect(isTerminal('DEP')).toBe(false)
  })
})

describe('AWB numbers', () => {
  test('check digit is serial mod 7', () => {
    expect(checkDigitFor('1234567')).toBe(5)
  })
  test('build and validate round-trip', () => {
    const p = buildAwbNumber('555', '1234567')
    expect(p.number).toBe('555-12345675')
    expect(validateAwbNumber(p.number).valid).toBe(true)
  })
  test('rejects bad check digit', () => {
    expect(validateAwbNumber('555-12345670').valid).toBe(false)
  })
  test('rejects wrong length', () => {
    expect(validateAwbNumber('555-12345').valid).toBe(false)
  })
  test('splitAwb handles dashed input', () => {
    const s = splitAwb('555-12345675')
    expect(s.prefix).toBe('555')
    expect(s.serial).toBe('1234567')
    expect(s.checkDigit).toBe(5)
  })
})

describe('NOTOC generator', () => {
  const dgr = {
    unNumber: 'UN 1263',
    properShippingName: 'Paint',
    hazardClass: '3',
    packingGroup: 'II',
    packingInstruction: 'PAX 353 / CAO 364',
    quantityPerPieceKg: 50,
    pieces: 4,
    erGCode: '3YE',
  }

  test('renders NOTOC with items', () => {
    const doc = generateNotoc(
      { flightNo: 'SQX101', date: '2026-12-01', aircraftType: 'B738' },
      [{ awbNumber: '555-12345675', dgr, uld: { uldCode: 'AKE12345SQX', position: '1L' }, stationOfLoading: 'LHE', stationOfUnloading: 'JED' }],
    )
    expect(doc.totalItems).toBe(1)
    expect(doc.text).toContain('NOTOC')
    expect(doc.text).toContain('UN 1263')
    expect(doc.text).toContain('1L')
  })

  test('renders empty NOTOC', () => {
    const doc = generateNotoc({ flightNo: 'SQX202', date: '2026-12-01', aircraftType: 'A320' }, [])
    expect(doc.totalItems).toBe(0)
    expect(doc.text).toContain('NO DANGEROUS GOODS')
  })

  test('validates DGR payload', () => {
    expect(validateDgrDetails(dgr).valid).toBe(true)
    expect(validateDgrDetails({ ...dgr, unNumber: '1263' }).valid).toBe(false)
    expect(validateDgrDetails({ ...dgr, packingGroup: 'IV' }).valid).toBe(false)
  })

  test('segregation matrix', () => {
    expect(segregationConflict('3', '5')).toBe(true)
    expect(segregationConflict('3', '8')).toBe(false)
  })
})

describe('C-IMP builders', () => {
  test('FSU message structure', () => {
    const msg = buildFsuMessage({
      status: 'RCS',
      awbNumber: '555-12345675',
      station: 'LHE',
      eventTime: new Date(Date.UTC(2026, 11, 1, 9, 30)),
      pieces: 4,
      weightKg: 200,
    })
    expect(msg).toContain('FSU')
    expect(msg).toContain('2FSU/RCS')
    expect(msg).toContain('3RCS/12345675555 LHE/010930/')
    expect(msg).toContain('5WT/4P/200K')
  })

  test('FWB message structure', () => {
    const msg = buildFwbMessage({
      awbNumber: '555-12345675',
      origin: 'LHE',
      destination: 'JED',
      shipper: { name: 'Textile Exports Ltd' },
      consignee: { name: 'Jeddah Trading Co' },
      pieces: 10,
      grossWeightKg: 320,
      chargeableWeightKg: 320,
      commodityCode: 'GEN',
      commodityDescription: 'Textiles',
      paymentTerms: 'PREPAID',
      currency: 'USD',
      weightCharge: 768,
    })
    expect(msg).toContain('FWB')
    expect(msg).toContain('3/LHE/12345675555')
    expect(msg).toContain('22/USD/10P/320K/GEN')
    expect(msg).toContain('22A/P/768.00')
  })

  test('inbound type detection', () => {
    expect(detectMessageType('FSU\n1SQX ...')).toBe('FSU')
    expect(detectMessageType('SSM\n1SSIM\n2SSM F ...')).toBe('SSM')
    expect(detectMessageType('hello world')).toBe('UNKNOWN')
  })
})

describe('Cargo manifest', () => {
  test('totals and rendering', () => {
    const doc = buildCargoManifest({
      flightNo: 'SQX101',
      origin: 'LHE',
      destination: 'JED',
      std: '2026-12-01T08:30Z',
      aircraftType: 'B738',
      awbs: [
        { awbNumber: '555-12345675', origin: 'LHE', destination: 'JED', pieces: 10, grossWeightKg: 320, chargeableWeightKg: 320, commodityCode: 'GEN', specialHandlingCodes: '', isDgr: false, uldCode: 'AKE12345SQX', position: '1L', paymentTerms: 'PREPAID', status: 'MAN' },
        { awbNumber: '555-12345682', origin: 'LHE', destination: 'JED', pieces: 2, grossWeightKg: 90, chargeableWeightKg: 108, commodityCode: 'PER', specialHandlingCodes: 'PER', isDgr: false, uldCode: null, position: null, paymentTerms: 'COLLECT', status: 'MAN' },
      ],
    })
    expect(doc.totalPieces).toBe(12)
    expect(doc.totalGrossWeightKg).toBe(410)
    expect(doc.totalUlds).toBe(1)
    expect(doc.text).toContain('CARGO MANIFEST · SQX101')
    expect(doc.text).toContain('TOTAL AWBs: 2')
  })
})
