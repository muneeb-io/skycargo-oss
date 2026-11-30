// ============================================================
// Cargo iQ QA benchmark tests — pure computation + vocabulary
// ============================================================
import { describe, expect, test } from 'bun:test'
import {
  CARGO_IQ_MILESTONES,
  ICHFA_DOMAINS,
  ISO_9001_MAP,
  computeQaBenchmark,
  type QaSnapshot,
} from '../../src/lib/iata/cargo-iq'

const BASE: QaSnapshot = {
  totalEvents: 1000,
  duplicateEvents: 5,
  messagesSent: 500,
  messagesFailed: 4,
  awbsWithTrail: 99,
  totalAwbs: 100,
  openDiscrepancies: 2,
  deliveredAwbs: 40,
  deliveredWithinSla: 39,
  unflaggedExceptions: 0,
  agedOpenClaims: 1,
  totalClaims: 20,
  agedOpenCcas: 2,
  totalCcas: 30,
  unitTests: 607,
  integrationTests: 94,
  routesVerified: 88,
  routesTotal: 88,
}

describe('CARGO iQ milestone vocabulary', () => {
  test('MOP milestone chain is complete and ordered', () => {
    expect(CARGO_IQ_MILESTONES.map((m) => m.code)).toEqual([
      'BKD', 'FOH', 'RCS', 'MAN', 'DEP', 'RCF', 'NFD', 'DLV',
    ])
  })

  test('every milestone maps to an ACMS module and an ICHM chapter', () => {
    for (const m of CARGO_IQ_MILESTONES) {
      expect(m.acmsModule.length).toBeGreaterThan(0)
      expect(m.ichmChapter).toBeGreaterThanOrEqual(1)
      expect(m.ichmChapter).toBeLessThanOrEqual(19)
    }
  })

  test('DLV delivery window covers the 48h door-to-door expectation', () => {
    expect(CARGO_IQ_MILESTONES.find((m) => m.code === 'DLV')?.slaHours).toBe(48)
  })
})

describe('QA benchmark KPI computation', () => {
  test('healthy snapshot passes all nine KPIs', () => {
    const kpis = computeQaBenchmark(BASE)
    expect(kpis.length).toBe(9)
    const failed = kpis.filter((k) => !k.pass)
    expect(failed).toEqual([])
  })

  test('five benchmark domains are all represented', () => {
    const kpis = computeQaBenchmark(BASE)
    const domains = new Set(kpis.map((k) => k.domain))
    expect(domains).toEqual(
      new Set([
        'Data & Message Accuracy',
        'Inventory & Traceability Accuracy',
        'SLA & Milestone Adherence',
        'System Reliability & Test Coverage',
        'Audit & Corrective Action Closure',
      ]),
    )
  })

  test('duplicate event rate breach flags Data & Message Accuracy', () => {
    const kpis = computeQaBenchmark({ ...BASE, totalEvents: 1000, duplicateEvents: 20 })
    const dup = kpis.find((k) => k.kpi.includes('Duplicate'))
    expect(dup?.value).toBe(2)
    expect(dup?.pass).toBe(false)
  })

  test('trail coverage shortfall flags Inventory & Traceability', () => {
    const kpis = computeQaBenchmark({ ...BASE, awbsWithTrail: 90, totalAwbs: 100 })
    const trail = kpis.find((k) => k.kpi.includes('event trail'))
    expect(trail?.value).toBe(90)
    expect(trail?.pass).toBe(false)
  })

  test('SLA adherence below 95% flags', () => {
    const kpis = computeQaBenchmark({ ...BASE, deliveredAwbs: 100, deliveredWithinSla: 94 })
    const sla = kpis.find((k) => k.kpi.includes('end-to-end SLA'))
    expect(sla?.pass).toBe(false)
  })

  test('zero deliveries do not divide by zero', () => {
    const kpis = computeQaBenchmark({ ...BASE, deliveredAwbs: 0, deliveredWithinSla: 0 })
    const sla = kpis.find((k) => k.kpi.includes('end-to-end SLA'))
    expect(sla?.value).toBe(100)
  })

  test('message failure rate computes on sent volume', () => {
    const kpis = computeQaBenchmark({ ...BASE, messagesSent: 200, messagesFailed: 10 })
    const fail = kpis.find((k) => k.kpi.includes('message failure'))
    expect(fail?.value).toBe(5)
    expect(fail?.pass).toBe(false)
  })

  test('empty DB yields 100% rates, not NaN', () => {
    const kpis = computeQaBenchmark({
      ...BASE,
      totalEvents: 0, duplicateEvents: 0, messagesSent: 0, messagesFailed: 0,
      awbsWithTrail: 0, totalAwbs: 0, deliveredAwbs: 0, deliveredWithinSla: 0,
      totalClaims: 0, agedOpenClaims: 0, totalCcas: 0, agedOpenCcas: 0,
      routesVerified: 0, routesTotal: 0,
    })
    for (const k of kpis) {
      expect(Number.isFinite(k.value)).toBe(true)
    }
  })
})

describe('ICHFA + ISO 9001 reference data', () => {
  test('ICHFA covers facility, equipment, procedures, competency', () => {
    expect(ICHFA_DOMAINS.map((d) => d.code)).toEqual(['FAC', 'EQP', 'PRC', 'CMP'])
    for (const d of ICHFA_DOMAINS) {
      expect(d.checks.length).toBeGreaterThanOrEqual(3)
      expect(d.ichmRef).toContain('ICHM')
    }
  })

  test('ISO 9001 map anchors every clause to an ACMS feature', () => {
    expect(ISO_9001_MAP.length).toBeGreaterThanOrEqual(6)
    for (const c of ISO_9001_MAP) {
      expect(c.acms.length).toBeGreaterThan(0)
    }
  })
})
