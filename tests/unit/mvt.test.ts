// ============================================================
// Unit tests — AHM 780 Aircraft Movement Message (MVT/MVA)
// All 12 worked message examples reproduced VERBATIM from the
// manual (upload/aircraft-movement-message_compress.pdf).
// ============================================================
import { describe, expect, test } from 'bun:test'
import {
  buildMvtArrival,
  buildMvtDeparture,
  buildMvtDelay,
  parseMvt,
  wrapCorrection,
} from '../../src/lib/iata/mvt'

// ---- Example 1 · departure incl. optional TOW and TOF ----
const EX1 = ['MVT', 'LH404/15.DABYD.FRA', 'AD1230/1240 EA1640 JFK', 'PX293', 'TOF 100000', 'TOW 325000'].join('\n')

// ---- Example 2 · departure incl. delay, TOW, TOF ----
const EX2 = ['MVT', 'LH404/09.DABTC.FRA', 'AD1250/1305 EA1910 JFK', 'DL81/0020', 'PX79', 'TOF 97000', 'TOW 323700'].join('\n')

// ---- Example 3 · departure incl. ALL optional elements ----
const EX3 = [
  'MVT',
  'LH404/09.DABTC.JFK',
  'AD1230/1240 EA0145 HNL',
  'DL93/81/0015/0015',
  'PX293/050',
  'RC1800 SFO',
  'EB1930',
  'FLD10',
  'EDL11/73/0005/0005',
  'CRT100830',
  'MAP101232',
  'DLA93B//11C/',
  'TOF120000',
  'TOW403246',
  'ZFW283246',
  'ALC3B/2',
  'SI OPERATING WITH RECLEARANCE FLT PLN',
].join('\n')

// ---- Example 4 · arrival ----
const EX4A = ['MVT', 'LH404/09.DABYD.JFK', 'AA1647/1653'].join('\n')
const EX4B = ['MVT', 'LH404/09.DABYD.JFK', 'AA091647/091653'].join('\n')

// ---- Example 5 · delay + indefinite delay ----
const EX5A = ['MVT', 'LH404/12.DABYC.FRA', 'ED121300', 'DL75', 'DLA75C///'].join('\n')
const EX5B = ['MVT', 'LH404/25.DABYC.FRA', 'NI251330', 'SI GENERATOR TROUBLE'].join('\n')

// ---- Example 6 · delayed take-off ----
const EX6A = ['MVT', 'AF808/20.FGCDA.CDG', 'AD0830 EO0925', 'SI DEICING'].join('\n')
const EX6B = ['MVT', 'AF808/20.FGCDA.CDG', 'AD0840 EO0945 EA1035 LHR', 'DL72', 'SI DEICING'].join('\n')

// ---- Example 7 · return to ramp ----
const EX7A = ['MVT', 'KL123/20.PHABC.AMS', 'AD0830 RR0845', 'SI ABORTED TAKE OFF'].join('\n')
const EX7B = ['MVT', 'KL123/20.PHABC.AMS', 'AD0830 RR0845', 'DL71/0010', 'SI ABORTED TAKE OFF'].join('\n')
const EX7C = ['MVT', 'KL123/20.PHABC.AMS', 'AD0830 RR', 'EB0915', 'SI ABORTED TAKE OFF - UNDERCARRIAGE INSPECTION ON TAXIWAY BEFORE PROCEEDING TO GATE'].join('\n')

// ---- Example 8 · return from airborne ----
const EX8A = ['MVT', 'KL456/20.PHDEF.AMS', 'FR0915/0925', 'SI BIRD STRIKE ENG 2'].join('\n')
const EX8B = ['MVT', 'KL456/20.PHDEF.AMS', 'FR', 'EA0945', 'SI BIRD STRIKE ENG 2', 'A/C DUMPING FUEL TO REDUCE LANDING WEIGHT'].join('\n')

// ---- Example 9 · revised ETA ----
const EX9 = ['MVT', 'BA678/20.GBABC.LHR', 'EA1615', 'EB1630', 'SI HOLDING DUE TO ATC RADAR FAILURE'].join('\n')

// ---- Example 10 · arrival taxi time variance ----
const EX10 = ['MVT', 'BA789/20.GBDEF.JFK', 'AA2018 EB2100', 'SI NO STAND AVAILABLE'].join('\n')

// ---- Example 11 · correction of message ----
const EX11 = ['COR', 'MVT', 'LH404/15.DABYD.FRA', 'AD1235/1240 EA1640 JFK', 'DL11/0005', 'PX293', 'TOF100000', 'TOW 325000'].join('\n')

// ---- Example 12 · correction deleting date/time groups ----
const EX12 = ['COR', 'MVT', 'LH404/09.DABYD.JFK', 'AA999999/999999'].join('\n')

describe('AHM 780 example 1-3 · departure messages', () => {
  test('example 1 parses off-block/airborne, EA + destination, PX, TOF, TOW', () => {
    const p = parseMvt(EX1)
    expect(p.errors).toEqual([])
    expect(p.msgType).toBe('MVT')
    expect(p.kind).toBe('DEPARTURE')
    expect(p.flight).toMatchObject({ airline: 'LH', flightNo: '404', dayOfMonth: '15', registration: 'DABYD', airport: 'FRA' })
    expect(p.departure?.offBlock).toBe('1230')
    expect(p.departure?.airborne).toBe('1240')
    expect(p.arrival?.estimated).toBe('1640')
    expect(p.arrival?.destination).toBe('JFK')
    expect(p.passengers).toBe('PX293'.slice(2))
    expect(p.takeoffFuel).toBe('100000')
    expect(p.takeoffWeight).toBe('325000')
  })

  test('example 2 parses DL81/0020 as code 81 (ATC demand/capacity) for 20 minutes', () => {
    const p = parseMvt(EX2)
    expect(p.errors).toEqual([])
    expect(p.delays).toEqual([{ code: '81', alpha: 'AT', minutes: 20 }])
  })

  test('example 3 parses every optional element incl. two DL codes and EDL pair', () => {
    const p = parseMvt(EX3)
    expect(p.errors).toEqual([])
    expect(p.delays).toEqual([
      { code: '93', alpha: 'RA', minutes: 15 },
      { code: '81', alpha: 'AT', minutes: 15 },
    ])
    expect(p.extraDelays).toEqual([
      { code: '11', alpha: 'PD', minutes: 5 },
      { code: '73', alpha: 'WR', minutes: 5 },
    ])
    expect(p.reclearance).toEqual({ time: '1800', airport: 'SFO' })
    expect(p.estimatedOnBlock).toBe('1930')
    expect(p.legDate).toBe('10')
    expect(p.crewReport).toBe('100830')
    expect(p.movementAfterPushback).toBe('101232')
    expect(p.subDelays).toEqual(['93B', '11C'])
    expect(p.takeoffFuel).toBe('120000')
    expect(p.takeoffWeight).toBe('403246')
    expect(p.zeroFuelWeight).toBe('283246')
    expect(p.categoryOfOperation).toBe('3B/2')
    expect(p.supplementaryInfo).toBe('OPERATING WITH RECLEARANCE FLT PLN')
  })
})

describe('AHM 780 example 4 · arrival messages', () => {
  test('example 4A parses touchdown/on-block (4-digit groups)', () => {
    const p = parseMvt(EX4A)
    expect(p.errors).toEqual([])
    expect(p.kind).toBe('ARRIVAL')
    expect(p.arrival?.touchdown).toBe('1647')
    expect(p.arrival?.onBlock).toBe('1653')
  })

  test('example 4B parses 6-digit date/time groups', () => {
    const p = parseMvt(EX4B)
    expect(p.errors).toEqual([])
    expect(p.arrival?.touchdown).toBe('091647')
    expect(p.arrival?.onBlock).toBe('091653')
  })
})

describe('AHM 780 example 5 · delay messages', () => {
  test('example 5A parses ED + DL75 + DLA75C///', () => {
    const p = parseMvt(EX5A)
    expect(p.errors).toEqual([])
    expect(p.kind).toBe('DELAY')
    expect(p.estimatedDeparture).toBe('121300')
    expect(p.delays).toEqual([{ code: '75', alpha: 'WI', minutes: undefined }])
    expect(p.subDelays).toEqual(['75C'])
  })

  test('example 5B indefinite delay via NI + SI', () => {
    const p = parseMvt(EX5B)
    expect(p.errors).toEqual([])
    expect(p.nextInfo).toBe('251330')
    expect(p.supplementaryInfo).toBe('GENERATOR TROUBLE')
  })
})

describe('AHM 780 example 6 · delayed take-off', () => {
  test('example 6A AD + EO', () => {
    const p = parseMvt(EX6A)
    expect(p.errors).toEqual([])
    expect(p.kind).toBe('DELAYED_TAKEOFF')
    expect(p.departure?.offBlock).toBe('0830')
    expect(p.departure?.estimatedTakeoff).toBe('0925')
  })

  test('example 6B AD + EO + EA + DL72', () => {
    const p = parseMvt(EX6B)
    expect(p.errors).toEqual([])
    expect(p.kind).toBe('DELAYED_TAKEOFF')
    expect(p.departure?.estimatedTakeoff).toBe('0945')
    expect(p.arrival?.estimated).toBe('1035')
    expect(p.arrival?.destination).toBe('LHR')
    expect(p.delays).toEqual([{ code: '72', alpha: 'WT', minutes: undefined }])
  })
})

describe('AHM 780 example 7 · return to ramp', () => {
  test('example 7A AD + RR0845', () => {
    const p = parseMvt(EX7A)
    expect(p.errors).toEqual([])
    expect(p.kind).toBe('RETURN_TO_RAMP')
    expect(p.departure?.returnToRamp).toBe('0845')
  })

  test('example 7B adds DL71/0010', () => {
    const p = parseMvt(EX7B)
    expect(p.delays).toEqual([{ code: '71', alpha: 'WO', minutes: 10 }])
  })

  test('example 7C bare RR + EB', () => {
    const p = parseMvt(EX7C)
    expect(p.departure?.returnToRamp).toBe(true)
    expect(p.estimatedOnBlock).toBe('0915')
  })
})

describe('AHM 780 example 8 · return from airborne', () => {
  test('example 8A FR0915/0925', () => {
    const p = parseMvt(EX8A)
    expect(p.errors).toEqual([])
    expect(p.kind).toBe('RETURN_FROM_AIRBORNE')
    expect(p.departure?.forcedReturn).toEqual({ touchdown: '0915', onBlock: '0925' })
  })

  test('example 8B bare FR + EA estimate', () => {
    const p = parseMvt(EX8B)
    expect(p.departure?.forcedReturn).toEqual({ touchdown: undefined, onBlock: undefined })
    expect(p.arrival?.estimated).toBe('0945')
  })
})

describe('AHM 780 example 9 · revised ETA', () => {
  test('EA + EB classified REVISED_ETA', () => {
    const p = parseMvt(EX9)
    expect(p.errors).toEqual([])
    expect(p.kind).toBe('REVISED_ETA')
    expect(p.arrival?.estimated).toBe('1615')
    expect(p.estimatedOnBlock).toBe('1630')
  })
})

describe('AHM 780 example 10 · arrival taxi time variance', () => {
  test('AA + EB on one line', () => {
    const p = parseMvt(EX10)
    expect(p.errors).toEqual([])
    expect(p.arrival?.touchdown).toBe('2018')
    expect(p.estimatedOnBlock).toBe('2100')
  })
})

describe('AHM 780 Part 5 · corrections (examples 11-12)', () => {
  test('example 11 COR wrapper with corrected times', () => {
    const p = parseMvt(EX11)
    expect(p.correction).toBe(true)
    expect(p.msgType).toBe('MVT')
    expect(p.departure?.offBlock).toBe('1235')
    expect(p.delays).toEqual([{ code: '11', alpha: 'PD', minutes: 5 }])
    expect(p.erasures).toEqual([])
  })

  test('example 12 COR erasing arrival times via all-9s groups', () => {
    const p = parseMvt(EX12)
    expect(p.correction).toBe(true)
    expect(p.erasures).toEqual(['999999', '999999'])
    expect(p.arrival?.touchdown).toBe('999999')
    expect(p.arrival?.onBlock).toBe('999999')
  })
})

describe('MVA designator (aircraft initiated · ACARS)', () => {
  test('MVA messages parse like MVT', () => {
    const p = parseMvt(['MVA', 'LH404/15.DABYD.FRA', 'AD1230/1240 EA1640 JFK'].join('\n'))
    expect(p.msgType).toBe('MVA')
    expect(p.kind).toBe('DEPARTURE')
  })
})

describe('round-trip · builders emit spec-exact text', () => {
  test('departure builder reproduces example 1 element order', () => {
    // 15 Nov · AD 12:30Z airborne 12:40Z · EA 16:40Z JFK
    const txt = buildMvtDeparture({
      airline: 'LH',
      flightNo: '404',
      dayOfMonthUtc: 15,
      registration: 'DABYD',
      airport: 'FRA',
      destination: 'JFK',
      estimatedArrival: new Date(Date.UTC(2026, 10, 15, 16, 40)),
      offBlock: new Date(Date.UTC(2026, 10, 15, 12, 30)),
      airborne: new Date(Date.UTC(2026, 10, 15, 12, 40)),
      takeoffFuelKg: 100000,
      takeoffWeightKg: 325000,
    })
    const p = parseMvt(txt)
    expect(p.errors).toEqual([])
    expect(p.flight).toMatchObject({ airline: 'LH', flightNo: '404', dayOfMonth: '15', registration: 'DABYD', airport: 'FRA' })
    expect(p.departure?.offBlock).toBe('1230')
    expect(p.arrival?.destination).toBe('JFK')
    expect(txt.split('\n')[2]).toBe('AD1230/1240 EA1640 JFK')
  })

  test('departure builder puts >2 delays into EDL per element 8.4', () => {
    const txt = buildMvtDeparture({
      airline: 'SQX',
      flightNo: '149',
      dayOfMonthUtc: 6,
      airport: 'MUX',
      offBlock: new Date(Date.UTC(2026, 10, 6, 16, 15)),
      delays: [
        { code: '31', minutes: 5 },
        { code: '62', minutes: 15 },
        { code: '93', minutes: 20 },
      ],
    })
    const p = parseMvt(txt)
    expect(p.delays).toHaveLength(2)
    expect(p.extraDelays).toEqual([{ code: '93', alpha: 'RA', minutes: 20 }])
  })

  test('arrival builder produces AA touchdown/on-block line', () => {
    const txt = buildMvtArrival({
      airline: 'LH',
      flightNo: '404',
      dayOfMonthUtc: 9,
      airport: 'JFK',
      touchdown: new Date(Date.UTC(2026, 10, 9, 16, 47)),
      onBlock: new Date(Date.UTC(2026, 10, 9, 16, 53)),
    })
    expect(txt.split('\n')).toEqual(['MVT', 'LH404/09..JFK', 'AA1647/1653'])
    expect(parseMvt(txt).arrival).toMatchObject({ touchdown: '1647', onBlock: '1653' })
  })

  test('delay builder emits ED + DL with numeric codes and NI for indefinite', () => {
    const ed = buildMvtDelay({
      airline: 'LH',
      flightNo: '404',
      dayOfMonthUtc: 12,
      airport: 'FRA',
      estimatedDeparture: new Date(Date.UTC(2026, 10, 12, 13, 0)),
      delays: ['75'],
      subDelays: ['75C'],
    })
    expect(ed.split('\n')).toEqual(['MVT', 'LH404/12..FRA', 'ED121300', 'DL75', 'DLA75C///'])
    const ni = buildMvtDelay({
      airline: 'LH',
      flightNo: '404',
      dayOfMonthUtc: 25,
      airport: 'FRA',
      nextInfo: new Date(Date.UTC(2026, 10, 25, 13, 30)),
      delays: [],
      si: 'GENERATOR TROUBLE',
    })
    expect(ni.split('\n')).toEqual(['MVT', 'LH404/25..FRA', 'NI251330', 'SI GENERATOR TROUBLE'])
  })

  test('wrapCorrection prefixes COR', () => {
    expect(wrapCorrection('MVT\nLH404/09..JFK\nAA999999/999999').startsWith('COR\nMVT')).toBe(true)
  })
})

describe('rejection paths', () => {
  test('unknown flight record shape is reported, not thrown', () => {
    const p = parseMvt('MVT\nNOT A MESSAGE\nAD1230')
    expect(p.errors.length).toBeGreaterThan(0)
    expect(p.flight.airline).toBe('')
  })

  test('non-standard DL payload rejected (no valid AHM 744 code derivable)', () => {
    const p = parseMvt(['MVT', 'LH404/09.DABTC.FRA', 'AD1230', 'DLZZ/0020'].join('\n'))
    expect(p.delays).toEqual([])
    expect(p.errors.length).toBeGreaterThan(0)
  })

  test('reserved code 74 rejected', () => {
    const p = parseMvt(['MVT', 'LH404/09.DABTC.FRA', 'AD1230', 'DL74/0010'].join('\n'))
    expect(p.errors.some((e) => e.includes('reserved'))).toBe(true)
  })

  test('non-numeric weight rejected', () => {
    const p = parseMvt(['MVT', 'LH404/09.DABTC.FRA', 'AD1230', 'TOW 32.5T'].join('\n'))
    expect(p.errors.some((e) => e.includes('TOW'))).toBe(true)
  })

  test('arrival builder requires touchdown or on-block', () => {
    expect(() =>
      buildMvtArrival({ airline: 'LH', flightNo: '404', dayOfMonthUtc: 9, airport: 'JFK' }),
    ).toThrow(/touchdown or on-block/)
  })
})

describe('operator-real-world tolerance', () => {
  test('hyphenated registration (AP-CID style) accepted and stripped to spec form', () => {
    const p = parseMvt(['MVT', 'SQX149/06.AP-CID.MUX', 'AD1615/1620 EA2015 DMM', 'DL32/0010', 'SI DEICING'].join('\n'))
    expect(p.errors).toEqual([])
    expect(p.flight).toMatchObject({ airline: 'SQX', flightNo: '149', dayOfMonth: '06', registration: 'APCID', airport: 'MUX' })
    expect(p.delays).toEqual([{ code: '32', alpha: 'GL', minutes: 10 }])
    expect(p.supplementaryInfo).toBe('DEICING')
  })
})
