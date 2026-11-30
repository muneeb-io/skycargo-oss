// ============================================================
// FINANCIAL SETTLEMENT · CASS, non-CASS invoicing, ICH netting
// ------------------------------------------------------------
//  * CASS    · IATA Cargo Accounts Settlement System: periodic
//              billing file per agent (CASSLink import layout).
//  * nonCASS · direct invoicing for non-interline accounts.
//  * ICH     · IATA Clearing House: bilateral netting of
//              interline payables/receivables per clearing period.
// ============================================================

import type { Awb } from '@prisma/client'
import { CARRIER } from './constants'

// ---------------- CASS ----------------

export interface CassRow {
  awbNumber: string
  origin: string
  destination: string
  agentCode: string
  agentName: string
  pieces: number
  grossWeightKg: number
  chargeableWeightKg: number
  weightCharge: number
  valuationCharge: number
  otherDueAgent: number
  otherDueCarrier: number
  total: number
  currency: string
  paymentTerms: string
  status: string
}

/** Flatten an issued AWB into a CASS billing row. */
export function awbToCassRow(awb: Awb, agentCode: string, agentName: string): CassRow {
  return {
    awbNumber: awb.number,
    origin: awb.origin,
    destination: awb.destination,
    agentCode,
    agentName,
    pieces: awb.pieces,
    grossWeightKg: Math.round(awb.grossWeightKg * 10) / 10,
    chargeableWeightKg: Math.round(awb.chargeableWeightKg * 10) / 10,
    weightCharge: awb.weightCharge,
    valuationCharge: awb.valuationCharge,
    otherDueAgent: awb.otherChargesDueAgent,
    otherDueCarrier: awb.otherChargesDueCarrier,
    total: awb.totalCharge,
    currency: awb.currency,
    paymentTerms: awb.paymentTerms,
    status: awb.status,
  }
}

/**
 * Render the CASS billing file (CASSLink-compatible CSV).
 * Layout: header record, per-AWB detail records, totals trailer.
 */
export function renderCassFile(rows: CassRow[], period: string): string {
  const head = [
    `1|CASS|${CARRIER.code}|${CARRIER.prefix}|${period}|USD`,
    '2|AWB|ORIGIN|DEST|AGENT|AGENT NAME|PCS|GROSS KG|CHG KG|WT CHG|VAL CHG|OTH AGT|OTH CRS|TOTAL|CUR|TERMS|STATUS',
  ]
  const body = rows.map((r) =>
    [
      '3', r.awbNumber, r.origin, r.destination, r.agentCode, r.agentName,
      r.pieces, r.grossWeightKg, r.chargeableWeightKg,
      r.weightCharge.toFixed(2), r.valuationCharge.toFixed(2),
      r.otherDueAgent.toFixed(2), r.otherDueCarrier.toFixed(2),
      r.total.toFixed(2), r.currency, r.paymentTerms, r.status,
    ].join('|'),
  )
  const totalAmount = rows.reduce((s, r) => s + r.total, 0)
  const totalWt = rows.reduce((s, r) => s + r.chargeableWeightKg, 0)
  const tail = `9|TOTAL|${rows.length}|${totalWt.toFixed(1)}|${totalAmount.toFixed(2)}|USD`
  return [...head, ...body, tail].join('\n')
}

export function cassTotals(rows: CassRow[]) {
  return {
    awbCount: rows.length,
    totalWeightKg: Math.round(rows.reduce((s, r) => s + r.chargeableWeightKg, 0) * 10) / 10,
    totalAmount: Math.round(rows.reduce((s, r) => s + r.total, 0) * 100) / 100,
  }
}

// ---------------- non-CASS invoicing ----------------

export function invoiceNumber(period: string, seq: number): string {
  return `INV-${period.replace('-', '')}-${String(seq).padStart(4, '0')}`
}

export function dueDateFor(period: string, creditDays = 30): Date {
  const [y, m] = period.split('-').map(Number)
  const end = new Date(Date.UTC(y, m, 0)) // last day of the period month
  end.setDate(end.getDate() + creditDays)
  return end
}

// ---------------- ICH netting ----------------

export interface IchInput {
  counterpartyCode: string
  billedToThem: number // receivable: interline partner owes us
  owedByUs: number // payable: we owe the partner
  invoicesCount: number
}

export interface IchNetResult {
  counterpartyCode: string
  billedToThem: number
  owedByUs: number
  netAmount: number
  direction: 'RECEIVE' | 'PAY' | 'NIL'
  invoicesCount: number
}

/** Netting rule: net = receivable - payable; sign decides direction. */
export function netIch(rows: IchInput[]): IchNetResult[] {
  return rows.map((r) => {
    const net = Math.round((r.billedToThem - r.owedByUs) * 100) / 100
    return {
      counterpartyCode: r.counterpartyCode,
      billedToThem: r.billedToThem,
      owedByUs: r.owedByUs,
      netAmount: net,
      direction: net > 0 ? 'RECEIVE' : net < 0 ? 'PAY' : 'NIL',
      invoicesCount: r.invoicesCount,
    }
  })
}

export function ichSummary(net: IchNetResult[]) {
  const receive = net.filter((n) => n.direction === 'RECEIVE')
  const pay = net.filter((n) => n.direction === 'PAY')
  return {
    counterparties: net.length,
    grossReceivable: Math.round(receive.reduce((s, n) => s + n.netAmount, 0) * 100) / 100,
    grossPayable: Math.round(Math.abs(pay.reduce((s, n) => s + n.netAmount, 0)) * 100) / 100,
    /** true ICH benefit: netting removes gross flows from the bank window */
    settlementLines: receive.length + pay.length,
  }
}

/** ICH clearing fee · 0.15% on net settled value (demo rate). */
export function ichClearingFee(netValue: number): number {
  return Math.round(Math.abs(netValue) * 0.0015 * 100) / 100
}
