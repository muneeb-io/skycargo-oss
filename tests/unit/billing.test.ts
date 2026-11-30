import { describe, expect, test } from 'bun:test'
import {
  awbToCassRow,
  cassTotals,
  dueDateFor,
  ichClearingFee,
  ichSummary,
  invoiceNumber,
  netIch,
  renderCassFile,
  type CassRow,
} from '../../src/lib/cargo/billing'

const row = (over: Partial<CassRow> = {}): CassRow => ({
  awbNumber: '555-30000015', origin: 'LHE', destination: 'DXB',
  agentCode: 'AG001', agentName: 'Sky Agents', pieces: 4,
  grossWeightKg: 100.44, chargeableWeightKg: 120, weightCharge: 240,
  valuationCharge: 12.5, otherDueAgent: 5, otherDueCarrier: 15,
  total: 272.5, currency: 'USD', paymentTerms: 'PREPAID', status: 'DEP',
  ...over,
})

describe('billing · CASS file', () => {
  test('awbToCassRow rounds weights to 1 decimal', () => {
    const r = awbToCassRow({
      number: '555-30000015', origin: 'LHE', destination: 'DXB',
      pieces: 2, grossWeightKg: 10.25, chargeableWeightKg: 30, weightCharge: 60,
      valuationCharge: 0, otherChargesDueAgent: 0, otherChargesDueCarrier: 0,
      totalCharge: 60, currency: 'USD', paymentTerms: 'PREPAID', status: 'RCS',
    } as Parameters<typeof awbToCassRow>[0], 'AG001', 'Sky Agents')
    expect(r.grossWeightKg).toBe(10.3) // 10.25 → banker-free round-half-up at 1dp
    expect(r.chargeableWeightKg).toBe(30)
    expect(r.total).toBe(60)
  })

  test('renderCassFile produces header + per-AWB detail + totals trailer', () => {
    const file = renderCassFile([row(), row({ awbNumber: '555-30000022', total: 100 })], '2026-02')
    const lines = file.split('\n')
    expect(lines[0]).toBe('1|CASS|SQX|555|2026-02|USD')
    expect(lines[1]).toContain('2|AWB|')
    expect(lines).toHaveLength(5) // 2 headers + 2 details + trailer
    expect(lines[4]).toBe('9|TOTAL|2|240.0|372.50|USD')
    // pipes inside the values must not exist (field injection)
    expect(file).not.toMatch(/555-\d+\|\d+\|/)
  })

  test('cassTotals rounds the money sum to 2 decimals', () => {
    const t = cassTotals([row({ total: 10.005 }), row({ total: 20.1 })])
    expect(t.awbCount).toBe(2)
    expect(t.totalWeightKg).toBe(240)
    expect(t.totalAmount).toBe(30.11) // 30.105 → 30.11
  })
})

describe('billing · non-CASS invoicing', () => {
  test('invoiceNumber pads the sequence to 4 digits', () => {
    expect(invoiceNumber('2026-02', 7)).toBe('INV-202602-0007')
    expect(invoiceNumber('2026-12', 1234)).toBe('INV-202612-1234')
  })

  test('dueDateFor = last day of the period month + credit days', () => {
    expect(dueDateFor('2026-03', 30).toISOString().slice(0, 10)).toBe('2026-04-30')
    expect(dueDateFor('2026-02', 0).toISOString().slice(0, 10)).toBe('2026-02-28')
  })
})

describe('billing · ICH netting', () => {
  test('net = receivable − payable; sign decides direction', () => {
    const net = netIch([
      { counterpartyCode: 'EK', billedToThem: 1000, owedByUs: 400, invoicesCount: 3 },
      { counterpartyCode: 'QR', billedToThem: 200, owedByUs: 900, invoicesCount: 2 },
      { counterpartyCode: 'TK', billedToThem: 500, owedByUs: 500, invoicesCount: 1 },
    ])
    expect(net[0]).toMatchObject({ netAmount: 600, direction: 'RECEIVE' })
    expect(net[1]).toMatchObject({ netAmount: -700, direction: 'PAY' })
    expect(net[2]).toMatchObject({ netAmount: 0, direction: 'NIL' })
  })

  test('ichSummary sums receive/pay absolutes', () => {
    const net = netIch([
      { counterpartyCode: 'EK', billedToThem: 1000, owedByUs: 400, invoicesCount: 1 },
      { counterpartyCode: 'QR', billedToThem: 200, owedByUs: 900, invoicesCount: 1 },
    ])
    const s = ichSummary(net)
    expect(s.grossReceivable).toBe(600)
    expect(s.grossPayable).toBe(700)
    expect(s.settlementLines).toBe(2)
  })

  test('ichClearingFee = 0.15% of the net value, 2 decimals', () => {
    expect(ichClearingFee(10_000)).toBe(15)
    expect(ichClearingFee(333.33)).toBe(0.5)
    expect(ichClearingFee(-500)).toBe(0.75) // absolute value
  })
})
