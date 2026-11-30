// ============================================================
// Unit tests — IATA AHM 744 standard delay codes
// Reconciliation against the operator's uploaded summary chart
// (upload/iata-delay-codes-summary-sheet_compress.pdf, Aug 2009)
// ============================================================
import { describe, expect, test } from 'bun:test'
import {
  DELAY_CODES,
  DELAY_GROUPS,
  delayCodeByAlpha,
  delayCodeByNumeric,
  delayCodesGrouped,
  isValidDelayCode,
  resolveDelayCode,
} from '../../src/lib/iata/delay-codes'

describe('AHM 744 catalogue completeness', () => {
  test('every 1x-9x group exists and codes are 2-digit', () => {
    const prefixes = new Set(DELAY_CODES.map((c) => c.code[0]))
    for (const g of DELAY_GROUPS) {
      if (g.prefix === '0') continue // internal — optional presence
      expect(prefixes.has(g.prefix)).toBe(true)
    }
    for (const c of DELAY_CODES) expect(c.code).toMatch(/^\d{2}$/)
  })

  test('alphanumeric codes are unique', () => {
    const seen = new Map<string, string>()
    for (const c of DELAY_CODES) {
      const prev = seen.get(c.alpha)
      // 11 PD vs 18 PD style collisions existed on the 2009 chart; the
      // current standard assigns unique alphas — enforce that.
      expect(prev).toBeUndefined()
      seen.set(c.alpha, c.code)
    }
  })

  test('numeric codes are unique', () => {
    expect(new Set(DELAY_CODES.map((c) => c.code)).size).toBe(DELAY_CODES.length)
  })

  test('grouped view covers every reportable code exactly once', () => {
    const grouped = delayCodesGrouped()
    const total = grouped.reduce((n, g) => n + g.codes.length, 0)
    expect(total).toBe(DELAY_CODES.length)
  })
})

describe('uploaded chart reconciliation (Aug 2009 → current AHM 744)', () => {
  test('18 is PB baggage processing (chart printed PD)', () => {
    expect(delayCodeByNumeric('18')?.alpha).toBe('PB')
  })

  test('24 is CI inadequate packing (chart printed CL)', () => {
    expect(delayCodeByNumeric('24')?.alpha).toBe('CI')
  })

  test('97 is MI industrial action within airline (chart printed M)', () => {
    expect(delayCodeByNumeric('97')?.alpha).toBe('MI')
  })

  test('codes added since the chart exist: 19 PW, 48 TV, 58 EO, 26 CU', () => {
    expect(delayCodeByNumeric('19')?.alpha).toBe('PW')
    expect(delayCodeByNumeric('48')?.alpha).toBe('TV')
    expect(delayCodeByNumeric('58')?.alpha).toBe('EO')
    expect(delayCodeByNumeric('26')?.alpha).toBe('CU')
  })

  test('codes still matching the chart: 11 PD, 15 PH, 21 CD, 41 TD, 71 WO, 99 MX', () => {
    expect(delayCodeByNumeric('11')?.alpha).toBe('PD')
    expect(delayCodeByNumeric('15')?.alpha).toBe('PH')
    expect(delayCodeByNumeric('21')?.alpha).toBe('CD')
    expect(delayCodeByNumeric('41')?.alpha).toBe('TD')
    expect(delayCodeByNumeric('71')?.alpha).toBe('WO')
    expect(delayCodeByNumeric('99')?.alpha).toBe('MX')
  })

  test('06 OA and 09 SG present (0x internal group)', () => {
    expect(delayCodeByNumeric('06')?.alpha).toBe('OA')
    expect(delayCodeByNumeric('09')?.alpha).toBe('SG')
  })
})

describe('AHM 744 lookups', () => {
  test('by numeric and alpha, case-insensitive', () => {
    expect(delayCodeByNumeric('93')?.title).toBe('AIRCRAFT ROTATION')
    expect(delayCodeByAlpha('ra')?.code).toBe('93')
    expect(delayCodeByAlpha(' GD')?.code).toBe('31')
  })

  test('isValidDelayCode accepts numeric + alpha, rejects reserved/unknown', () => {
    expect(isValidDelayCode('99')).toBe(true)
    expect(isValidDelayCode('mx')).toBe(true)
    expect(isValidDelayCode('74')).toBe(false)
    expect(isValidDelayCode('ZZ')).toBe(false)
    expect(isValidDelayCode('1')).toBe(false)
  })
})

describe('DL element payload resolution', () => {
  test('code + HHMM duration → minutes', () => {
    expect(resolveDelayCode('72/0120')).toEqual({ code: '72', alpha: 'WT', minutes: 80 })
    expect(resolveDelayCode('13/81/0020/0015'.split('/')[0] + '/0020')).toEqual({ code: '13', alpha: 'PE', minutes: 20 })
  })

  test('bare code without duration', () => {
    expect(resolveDelayCode('91')).toEqual({ code: '91', alpha: 'RL', minutes: undefined })
    expect(resolveDelayCode('GD')).toEqual({ code: '31', alpha: 'GD', minutes: undefined })
  })

  test('rejects malformed, reserved and internal codes', () => {
    expect(resolveDelayCode('7')).toMatchObject({ error: expect.any(String) })
    expect(resolveDelayCode('74')).toMatchObject({ error: expect.any(String) })
    expect(resolveDelayCode('XX')).toMatchObject({ error: expect.any(String) })
    expect(resolveDelayCode('72/9999')).toMatchObject({ error: expect.any(String) })
    const internal = resolveDelayCode('07')
    if (!('error' in internal)) throw new Error('internal code 07 must not resolve for transmission')
    expect(internal.error).toContain('internal')
  })
})
