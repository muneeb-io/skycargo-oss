// ============================================================
// UNIT · Duty-code engine (Cargospot user-rights model)
//
// Reference: "All user duty code user rights.xlsx" (Champ Cargospot
// catalog, 420+ codes) + Admin Guide Chapter 2 "Managing User Profiles":
//   _prefix   → screen-specific duty      (_FULL_AWB)
//   .prefix   → duty GROUP               (.BOOKING)
//   *prefix   → client-specific duty     (*AWB_CHG_SHP_)
//   trailing_ → grantable only by SUPER_ (HIST_AWB_)
// A duty assignment carries a PERMIT LEVEL 0..9. DUTY_CODE_CTRL permit N
// may grant permits ≤ N (permit 9 unrestricted) — Admin Guide §DUTY_CODE_CTRL.
// Roles stay the coarse layer; duties refine them. ADMIN bypasses duty
// checks (the Cargospot SUPER_/GLOBAL analogue).
// ============================================================
import { describe, expect, test } from 'bun:test'
import {
  classifyDutyCode,
  validateDutyCodeInput,
  expandDuties,
  hasDuty,
  effectivePermit,
  canGrantDuty,
  MAX_PERMIT,
  type GroupMembershipMap,
} from '../../src/lib/cargo/duty'

describe('duty-code classification (xlsx prefix semantics)', () => {
  test('dot prefix → GROUP', () => {
    const c = classifyDutyCode('.BOOKING')
    expect(c.kind).toBe('GROUP')
    expect(c.superOnly).toBe(false)
  })
  test('underscore prefix → SCREEN', () => {
    expect(classifyDutyCode('_FULL_AWB').kind).toBe('SCREEN')
  })
  test('asterisk prefix → CLIENT with client tag', () => {
    const c = classifyDutyCode('*AWB_CHG_SHP_')
    expect(c.kind).toBe('CLIENT')
    expect(c.superOnly).toBe(true) // xlsx row 2: *AWB_CHG_SHP_ also ends with _
  })
  test('trailing underscore → superOnly', () => {
    const c = classifyDutyCode('HIST_AWB_')
    expect(c.kind).toBe('STANDALONE')
    expect(c.superOnly).toBe(true)
  })
  test('plain control code → STANDALONE, not superOnly', () => {
    const c = classifyDutyCode('DUTY_CODE_CTRL')
    expect(c.kind).toBe('STANDALONE')
    expect(c.superOnly).toBe(false)
  })
  test('GROUP beats other signals (dot wins)', () => {
    expect(classifyDutyCode('.ACCOUNTING2').kind).toBe('GROUP')
  })
})

describe('duty-code validation (catalog integrity)', () => {
  test('accepts every real catalog shape', () => {
    for (const code of ['_FULL_AWB', '.BOOKING', '*AGENT_', 'ADMIN_', 'DUTY_CODE_CTRL', 'SELL_PRICE_AP1_']) {
      expect(validateDutyCodeInput(code).ok).toBe(true)
    }
  })
  test('rejects empty / oversized / injection payloads', () => {
    expect(validateDutyCodeInput('').ok).toBe(false)
    expect(validateDutyCodeInput('A'.repeat(41)).ok).toBe(false)
    expect(validateDutyCodeInput('<script>alert(1)</script>').ok).toBe(false)
    expect(validateDutyCodeInput('CODE DROP TABLE').ok).toBe(false)
    expect(validateDutyCodeInput("X'); --").ok).toBe(false)
    expect(validateDutyCodeInput('code\nnewline').ok).toBe(false)
  })
})

describe('group expansion + permit resolution', () => {
  const groups: GroupMembershipMap = {
    '.BOOKING': [
      { memberCode: '_AWB_BOOK', permit: 2 },
      { memberCode: '_BOOK_VIEW', permit: 1 },
    ],
    '.ACCEPT': [{ memberCode: '_AWB_ACC', permit: 3 }],
  }

  test('direct duties pass through', () => {
    const eff = expandDuties([{ code: 'ADMIN_', permit: 9 }], groups)
    expect(effectivePermit(eff, 'ADMIN_')).toBe(9)
  })
  test('group membership grants member codes with group permit', () => {
    const eff = expandDuties([{ code: '.BOOKING', permit: 0 }], groups)
    expect(effectivePermit(eff, '_AWB_BOOK')).toBe(2)
    expect(effectivePermit(eff, '_BOOK_VIEW')).toBe(1)
    expect(hasDuty(eff, '_AWB_BOOK', 2)).toBe(true)
    expect(hasDuty(eff, '_AWB_BOOK', 3)).toBe(false)
    expect(hasDuty(eff, '_AWB_ACC', 1)).toBe(false)
  })
  test('direct permit higher than group permit wins (max)', () => {
    const eff = expandDuties(
      [
        { code: '.BOOKING', permit: 0 },
        { code: '_AWB_BOOK', permit: 5 },
      ],
      groups,
    )
    expect(effectivePermit(eff, '_AWB_BOOK')).toBe(5)
  })
  test('nested group chain resolves transitively', () => {
    const nested: GroupMembershipMap = {
      '.BOOKING': [{ memberCode: '_AWB_BOOK', permit: 2 }],
      '.RESAGENT': [{ memberCode: '.BOOKING', permit: 4 }],
    }
    const eff = expandDuties([{ code: '.RESAGENT', permit: 0 }], nested)
    expect(effectivePermit(eff, '_AWB_BOOK')).toBe(2) // member permit, not chain permit
    expect(hasDuty(eff, '_AWB_BOOK', 2)).toBe(true)
  })
  test('cyclic group definitions cannot loop forever', () => {
    const cyc: GroupMembershipMap = {
      '.A': [{ memberCode: '.B', permit: 1 }],
      '.B': [{ memberCode: '.A', permit: 1 }],
    }
    const eff = expandDuties([{ code: '.A', permit: 0 }], cyc)
    expect(eff.length).toBeGreaterThanOrEqual(1) // terminates
  })
})

describe('permit-level grant authority (DUTY_CODE_CTRL semantics)', () => {
  test('MAX_PERMIT is 9', () => expect(MAX_PERMIT).toBe(9))
  test('permit N holder may grant permits ≤ N', () => {
    expect(canGrantDuty(1, 1)).toBe(true)
    expect(canGrantDuty(1, 2)).toBe(false) // guide: permit 1 cannot add permit 2+
    expect(canGrantDuty(2, 2)).toBe(true)
    expect(canGrantDuty(2, 3)).toBe(false)
    expect(canGrantDuty(9, 9)).toBe(true)
  })
  test('superOnly codes are grantable only by ADMIN (or SUPER_ duty holder)', () => {
    expect(canGrantDuty(9, 9, { code: 'HIST_AWB_', superOnly: true }, { isAdmin: false, hasSuperDuty: true })).toBe(true)
    expect(canGrantDuty(9, 9, { code: 'HIST_AWB_', superOnly: true }, { isAdmin: false, hasSuperDuty: false })).toBe(false)
    expect(canGrantDuty(9, 9, { code: 'HIST_AWB_', superOnly: true }, { isAdmin: true, hasSuperDuty: false })).toBe(true)
  })
})
