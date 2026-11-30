'use client'

// ============================================================
// CLIENT PRINT ENGINE · renders any print-doc template in a
// hidden iframe and invokes the browser print dialog. Every
// print is logged to /api/print-log (audit trail).
// ============================================================

import { useState } from 'react'
import { Printer, Loader } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { api, loadUser, type DemoUser } from './client-api'
import { buildHouseManifest } from '@/lib/cargo/awb-600a'
import {
  awbFormHtml, cargoManifestHtml, houseManifestHtml, notocHtml, ccaHtml, deliveryOrderHtml,
  labelsHtml, stockReportHtml, invoiceHtml, cassFileHtml, ichStatementHtml, filingReceiptHtml, genericReportHtml,
  type ManifestRow,
} from '@/lib/cargo/print-docs'

/** Print an HTML document string via a hidden iframe (no routes needed). */
export function printHtml(html: string) {
  const frame = document.createElement('iframe')
  frame.setAttribute('aria-hidden', 'true')
  frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden'
  document.body.appendChild(frame)
  const doc = frame.contentDocument
  if (!doc) return
  doc.open()
  doc.write(html)
  doc.close()
  const go = () => {
    setTimeout(() => {
      try {
        frame.contentWindow?.focus()
        frame.contentWindow?.print()
      } finally {
        setTimeout(() => frame.remove(), 1500)
      }
    }, 300)
  }
  if (doc.readyState === 'complete') go()
  else frame.onload = go
}

async function logPrint(docType: string, refId: string, refLabel: string, user?: DemoUser) {
  const u = user ?? loadUser()
  try {
    await api('/api/print-log', { method: 'POST', body: { docType, refId, refLabel, station: u?.station }, user: u })
  } catch {
    /* print must never fail because of the audit log */
  }
}

// ---------------- Data fetch + template per doc kind ----------------

export type PrintKind =
  | 'awb-form' | 'house-manifest' | 'labels' | 'cca'
  | 'manifest' | 'notoc'
  | 'delivery-order'
  | 'stock-report' | 'invoice' | 'cass-file' | 'ich-statement' | 'filing-receipt'

interface AwbDetailPayload {
  awb: Record<string, unknown> & {
    number: string; airlinePrefix: string; serialNumber: string; checkDigit: number
    origin: string; destination: string; status: string; currency: string; paymentTerms: string
    shipperName: string; consigneeName: string
    pieces: number; grossWeightKg: number; chargeableWeightKg: number
    awbLines?: Array<Record<string, unknown>>
    otherCharges?: Array<Record<string, unknown>>
    ccas?: Array<Record<string, unknown>>
    houseAwbs?: Array<{ number: string; pieces: number; grossWeightKg: number; shipperName: string; consigneeName: string; commodityDescription?: string }>
    // optional 600a elements (default "" in DB)
    shipperAddress?: string; shipperAccountNumber?: string; shipperTel?: string
    consigneeAddress?: string; consigneeAccountNumber?: string; consigneeTel?: string
    agentName?: string; agentCity?: string; agentIataCode?: string; agentAccountNumber?: string
    requestedRouting?: string; accountingInformation?: string
    routingTo1?: string; routingBy1?: string; routingTo2?: string; routingBy2?: string; routingAirportOfDest?: string
    issuingCarrierName?: string; issuingCarrierAddress?: string
    chargesCode?: string; handlingInfo?: string; specialHandlingCodes?: string
    declaredValueCarriage?: number; declaredValueCustoms?: number; insuranceValue?: number
    weightCharge?: number; valuationCharge?: number; otherChargesDueAgent?: number; otherChargesDueCarrier?: number; totalCharge?: number
    awbFlightNo?: string; awbFlightDate?: string | null; executionDate?: string | null
    executionPlace?: string; shipperSignature?: string; carrierSignature?: string
    eAwb?: boolean; isDgr?: boolean
  }
}

interface NotocPayload {
  document?: {
    flight: { flightNo: string; date: string; aircraftType: string; registration?: string; captainName?: string; portOfLoading?: string }
    preparedBy?: { name: string; staffNumber?: string | null; role?: string }
    items: Array<{
      awbNumber: string
      dgr: { unNumber: string; properShippingName: string; hazardClass: string; subsidiaryRisk?: string; packingGroup: string; packingInstruction: string; quantityPerPieceKg: number; pieces: number; erGCode?: string; additionalHandling?: string }
      uld?: { uldCode: string; position: string }
      stationOfLoading: string
      stationOfUnloading: string
    }>
  }
}

interface ManifestPayload {
  manifest: {
    flightNo: string
    route: string
    std: string
    aircraftType: string
    totalPieces: number
    totalGrossWeightKg: number
    totalChargeableWeightKg: number
    totalUlds: number
    dgrItems: number
    rows: ManifestRow[]
  }
}

/** Fetch the data for a doc kind and print it. */
export async function printDoc(kind: PrintKind, refId: string, opts?: { user?: DemoUser; ccaId?: string }) {
  const user = opts?.user ?? loadUser()
  if (kind === 'awb-form' || kind === 'house-manifest' || kind === 'labels') {
    const d = await api<AwbDetailPayload>(`/api/awb/${encodeURIComponent(refId)}`, { user })
    const a = d.awb
    const carrier = 'SkyCargo Express'
    if (kind === 'awb-form') {
      printHtml(awbFormHtml({
        number: a.number, airlinePrefix: a.airlinePrefix, serialNumber: a.serialNumber, checkDigit: a.checkDigit,
        origin: a.origin, destination: a.destination, status: a.status, currency: a.currency, paymentTerms: a.paymentTerms,
        chargesCode: a.chargesCode as string | undefined, shipperName: a.shipperName, shipperAddress: a.shipperAddress as string,
        shipperAccountNumber: a.shipperAccountNumber as string, consigneeName: a.consigneeName, consigneeAddress: a.consigneeAddress as string,
        consigneeAccountNumber: a.consigneeAccountNumber as string, agentName: a.agentName as string, agentCity: a.agentCity as string,
        agentIataCode: a.agentIataCode as string, agentAccountNumber: a.agentAccountNumber as string,
        requestedRouting: a.requestedRouting as string, accountingInformation: a.accountingInformation as string,
        routingTo1: a.routingTo1 as string, routingBy1: a.routingBy1 as string, routingTo2: a.routingTo2 as string, routingBy2: a.routingBy2 as string,
        routingAirportOfDest: a.routingAirportOfDest as string, issuingCarrierName: a.issuingCarrierName as string, issuingCarrierAddress: a.issuingCarrierAddress as string,
        declaredValueCarriage: a.declaredValueCarriage as number, declaredValueCustoms: a.declaredValueCustoms as number,
        insuranceValue: a.insuranceValue as number, handlingInfo: a.handlingInfo as string,
        weightCharge: a.weightCharge as number, valuationCharge: a.valuationCharge as number,
        otherChargesDueAgent: a.otherChargesDueAgent as number, otherChargesDueCarrier: a.otherChargesDueCarrier as number,
        totalCharge: a.totalCharge as number, pieces: a.pieces as number, grossWeightKg: a.grossWeightKg as number,
        chargeableWeightKg: a.chargeableWeightKg as number, awbFlightNo: a.awbFlightNo as string,
        awbFlightDate: a.awbFlightDate as string | null, executionDate: a.executionDate as string | null,
        executionPlace: a.executionPlace as string, shipperSignature: a.shipperSignature as string, carrierSignature: a.carrierSignature as string,
        eAwb: a.eAwb as boolean, isDgr: a.isDgr as boolean,
        sci: a.sci as string | undefined, taxCharge: a.taxCharge as number | undefined,
        awbLines: (a.awbLines ?? []) as never, otherCharges: (a.otherCharges ?? []) as never,
      }))
      return logPrint('AWB_FORM', a.number, `${a.number} standard AWB form`, user)
    }
    if (kind === 'house-manifest') {
      const houses = a.houseAwbs ?? []
      if (!houses.length) throw new Error('No house waybills on this AWB · nothing to manifest')
      const hm = buildHouseManifest({
        masterAwbNumber: a.number, masterOrigin: a.origin, masterDestination: a.destination,
        forwarderCode: houses.length ? 'FF' : undefined,
        rows: houses.map((h) => ({ hawbNumber: h.number, pieces: h.pieces, slac: h.pieces, grossWeightKg: h.grossWeightKg, shipperName: h.shipperName, consigneeName: h.consigneeName, natureOfGoods: h.commodityDescription ?? '' })),
      })
      printHtml(houseManifestHtml(hm))
      return logPrint('HOUSE_MANIFEST', a.number, hm.houseManifestId, user)
    }
    // labels
    const lines = (a.awbLines ?? []) as Array<{ pieces: number; natureOfGoods: string; hsCode?: string }>
    printHtml(labelsHtml({
      number: a.number, origin: a.origin, destination: a.destination, pieces: a.pieces as number,
      grossWeightKg: a.grossWeightKg as number, consigneeName: a.consigneeName, awbLines: lines as never,
      isDgr: a.isDgr as boolean, specialHandlingCodes: a.specialHandlingCodes as string,
    }))
    return logPrint('LABELS', a.number, `Piece labels x${a.pieces}`, user)
  }

  if (kind === 'cca') {
    const d = await api<AwbDetailPayload>(`/api/awb/${encodeURIComponent(refId)}`, { user })
    const ccas = (d.awb.ccas ?? []) as Array<Record<string, unknown>>
    const c = (opts?.ccaId ? ccas.find((x) => x.id === opts.ccaId) : ccas[0]) as Record<string, unknown> | undefined
    if (!c) throw new Error('No CCA found on this AWB · raise one from AWB detail first')
    printHtml(ccaHtml({
      ccaNumber: String(c.ccaNumber), awbNumber: d.awb.number, reasonCode: String(c.reasonCode),
      originalTotal: c.originalTotal as number, revisedTotal: c.revisedTotal as number, diffAmount: c.diffAmount as number,
      currency: String(c.currency), reason: String(c.reason ?? ''), status: String(c.status), issuedBy: String(c.issuedBy ?? ''),
      originalJson: c.originalJson as string, revisedJson: c.revisedJson as string, createdAt: String(c.createdAt),
    }))
    return logPrint('CCA', String(c.ccaNumber), d.awb.number, user)
  }

  if (kind === 'manifest') {
    const d = await api<ManifestPayload>(`/api/flights/${refId}/manifest`, { user })
    printHtml(cargoManifestHtml(d.manifest))
    return logPrint('MANIFEST', d.manifest.flightNo, d.manifest.route, user)
  }

  if (kind === 'notoc') {
    // QA FIX: POST generates a fresh, stored NOTOC and returns the structured
    // document INCLUDING `preparedBy` (issuing user's name + staff number) —
    // the old GET returned the raw DB record, which crashed the print engine.
    const d = await api<NotocPayload>(`/api/flights/${refId}/notoc`, { method: 'POST', user })
    const doc = d.document
    if (!doc || !doc.items.length) throw new Error('No NOTOC · no dangerous goods booked on this flight')
    printHtml(notocHtml({
      flightNo: doc.flight.flightNo, route: `${doc.items[0]?.stationOfLoading ?? ''} → ${doc.items[0]?.stationOfUnloading ?? ''}`,
      std: doc.flight.date, aircraft: doc.flight.aircraftType, registration: doc.flight.registration,
      preparedBy: doc.preparedBy,
      items: doc.items.map((it) => ({
        awbNumber: it.awbNumber, uldCode: it.uld?.uldCode, uldPosition: it.uld?.position,
        unNumber: it.dgr.unNumber, properShippingName: it.dgr.properShippingName,
        hazardClass: it.dgr.hazardClass, subRisk: it.dgr.subsidiaryRisk, packingGroup: it.dgr.packingGroup,
        quantityPerPackage: `${it.dgr.quantityPerPieceKg} kg × ${it.dgr.pieces}`, numberOfPackages: it.dgr.pieces,
        packingInstruction: it.dgr.packingInstruction, handling: it.dgr.additionalHandling, erGCode: it.dgr.erGCode,
        destination: it.stationOfUnloading,
        isCargoAircraftOnly: /CAO/i.test(it.dgr.additionalHandling ?? ''),
      })),
    }))
    return logPrint('NOTOC', doc.flight.flightNo, `Notification to captain · prepared by ${doc.preparedBy?.name ?? 'unknown'}`, user)
  }

  if (kind === 'delivery-order') {
    const d = await api<{ order: { doNumber: string; awb?: { number: string }; awbNumber?: string; consigneeName: string; piecesReleased: number; chargesCollected: number; warehouseCharges: number; status: string; releasedAt?: string | null; remarks?: string; podName?: string | null; podIdType?: string | null; podIdNumber?: string | null; podVehicle?: string | null; podCapturedAt?: string | null } }>(`/api/delivery-orders/${refId}`, { user })
    printHtml(deliveryOrderHtml({
      doNumber: d.order.doNumber, awbNumber: d.order.awb?.number ?? d.order.awbNumber ?? '', consigneeName: d.order.consigneeName,
      piecesReleased: d.order.piecesReleased, chargesCollected: d.order.chargesCollected, warehouseCharges: d.order.warehouseCharges,
      status: d.order.status, releasedAt: d.order.releasedAt, remarks: d.order.remarks,
      podName: d.order.podName, podIdType: d.order.podIdType, podIdNumber: d.order.podIdNumber,
      podVehicle: d.order.podVehicle, podCapturedAt: d.order.podCapturedAt,
    }))
    return logPrint('DELIVERY_ORDER', d.order.doNumber, d.order.consigneeName, user)
  }

  if (kind === 'stock-report') {
    const d = await api<{ summary: { total: number; inStock: number; allocated: number; inUse: number; exhausted: number; usedCount: number; utilisationPct: number }; stocks: Array<{ prefix: string; rangeStart: string; rangeEnd: string; status: string; assignedTo?: string; usedCount?: number; total: number }> }>('/api/awb-stock', { user })
    printHtml(stockReportHtml(d))
    return logPrint('STOCK_REPORT', 'all', 'Stock control report', user)
  }

  if (kind === 'invoice') {
    const d = await api<{ invoices: Array<Record<string, unknown>> }>('/api/billing/noncass', { user })
    const inv = d.invoices.find((x) => x.invoiceNo === refId || x.id === refId)
    if (!inv) throw new Error('Invoice not found')
    printHtml(invoiceHtml({
      invoiceNo: String(inv.invoiceNo), participant: inv.participant as string | undefined,
      period: String(inv.period), awbCount: inv.awbCount as number, amount: inv.amount as number,
      currency: inv.currency as string | undefined, status: String(inv.status), dueDate: inv.dueDate as string | undefined,
      entries: (inv.entries as Array<{ awbNumber: string; description?: string; amount: number }>) ?? undefined,
    }))
    return logPrint('INVOICE', String(inv.invoiceNo), String(inv.participant ?? ''), user)
  }

  if (kind === 'cass-file') {
    const d = await api<{ files: Array<Record<string, unknown>> }>('/api/billing/cass', { user })
    const f = d.files.find((x) => x.id === refId || x.period === refId)
    if (!f) throw new Error('CASS file not found')
    printHtml(cassFileHtml({
      period: String(f.period), airlineCode: String(f.airlineCode), direction: String(f.direction),
      awbCount: f.awbCount as number, totalWeightKg: f.totalWeightKg as number, totalAmount: f.totalAmount as number,
      currency: f.currency as string | undefined, status: String(f.status), fileContent: String(f.fileContent ?? ''),
    }))
    return logPrint('CASS_FILE', String(f.period), String(f.airlineCode), user)
  }

  if (kind === 'ich-statement') {
    const d = await api<{ settlements: Array<{ counterpartyCode: string; billedToThem: number; owedByUs: number; netAmount: number; currency: string; invoicesCount: number; status: string }>; net: number }>('/api/billing/ich', { user })
    printHtml(ichStatementHtml({ period: new Date().toISOString().slice(0, 7), net: d.net, settlements: d.settlements }))
    return logPrint('ICH_STATEMENT', 'current-period', 'ICH netting statement', user)
  }

  if (kind === 'filing-receipt') {
    const d = await api<{ submissions: Array<Record<string, unknown>> }>('/api/placi', { user })
    const s = d.submissions.find((x) => x.id === refId)
    if (!s) throw new Error('Filing not found')
    printHtml(filingReceiptHtml({
      program: String(s.program), awbNumber: String(s.awbNumber), status: String(s.status), riskLevel: String(s.riskLevel ?? 'UNKNOWN'),
      mrn: (s.response as Record<string, unknown> | null)?.mrn as string | undefined,
      lodgedAt: s.lodgedAt as string | undefined, decidedAt: s.decidedAt as string | undefined,
      missingElements: s.missingElements as string[] | undefined,
    }))
    return logPrint('FILING_RECEIPT', String(s.program), String(s.awbNumber), user)
  }
}

/** Print a report that the Reports module already fetched (no refetch). */
export function printReport(r: { title: string; meta?: Record<string, string>; columns: string[]; rows: Array<Array<string | number>>; totalsRow?: Array<string | number | null> }) {
  printHtml(genericReportHtml(r))
  void logPrint('REPORT', r.title, `${r.rows.length} rows`, undefined)
}

/** Fetch stock data and print the stock control report. */
export async function printStockReport(user?: DemoUser) {
  const d = await api<{ summary: { total: number; inStock: number; allocated: number; inUse: number; exhausted: number; usedCount: number; utilisationPct: number }; stocks: Array<{ prefix: string; rangeStart: string; rangeEnd: string; status: string; assignedTo?: string; usedCount?: number; total: number }> }>('/api/awb-stock', { user })
  printHtml(stockReportHtml(d))
  return logPrint('STOCK_REPORT', 'all', 'AWB stock control report', user)
}

// ---------------- UI ----------------

const AWB_DOCS: Array<{ kind: PrintKind; label: string }> = [
  { kind: 'awb-form', label: 'Standard AWB (paper form)' },
  { kind: 'house-manifest', label: 'House Manifest' },
  { kind: 'labels', label: 'Piece Labels' },
  { kind: 'cca', label: 'CCA (latest)' },
]

const FLIGHT_DOCS: Array<{ kind: PrintKind; label: string }> = [
  { kind: 'manifest', label: 'Cargo Manifest' },
  { kind: 'notoc', label: 'NOTOC (Captain)' },
]

export function PrintMenuButton({ docs, refId, label = 'Print', compact }: { docs: Array<{ kind: PrintKind; label: string }>; refId: string; label?: string; compact?: boolean }) {
  const [busy, setBusy] = useState(false)
  const doIt = async (kind: PrintKind) => {
    setBusy(true)
    try {
      await printDoc(kind, refId)
    } catch (e) {
      window.alert(e instanceof Error ? e.message : 'Print failed')
    } finally {
      setBusy(false)
    }
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size={compact ? 'sm' : 'default'} disabled={busy} className="gap-1.5">
          {busy ? <Loader className="h-4 w-4" /> : <Printer className="h-4 w-4" />}
          {compact ? '' : label}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        <DropdownMenuLabel>Print documents</DropdownMenuLabel>
        <DropdownMenuSeparator />
        {docs.map((d) => (
          <DropdownMenuItem key={d.kind} onClick={() => void doIt(d.kind)}>
            <Printer className="mr-2 h-3.5 w-3.5 text-muted-foreground" /> {d.label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** Single-doc print button. */
export function PrintButton({ kind, refId, label = 'Print', compact }: { kind: PrintKind; refId: string; label?: string; compact?: boolean }) {
  return <PrintMenuButton docs={[{ kind, label }]} refId={refId} label={label} compact={compact} />
}

/** Convenience: docs for an AWB row/detail. */
export function AwbPrintMenu({ awbNumber, compact }: { awbNumber: string; compact?: boolean }) {
  return <PrintMenuButton docs={AWB_DOCS} refId={awbNumber} label="Print" compact={compact} />
}

/** Convenience: docs for a flight. */
export function FlightPrintMenu({ flightId, compact }: { flightId: string; compact?: boolean }) {
  return <PrintMenuButton docs={FLIGHT_DOCS} refId={flightId} label="Print" compact={compact} />
}
