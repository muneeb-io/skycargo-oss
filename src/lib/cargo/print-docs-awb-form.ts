// ============================================================
// 1) IATA STANDARD AWB FORM · faithful replica of the neutral
//    master Air Waybill ("Air Consignment note") paper document.
//    Layout contract: upload/Air waybill form.pdf (QA-R3).
//    Data model: IATA Resolution 600a (src/lib/cargo/awb-600a.ts).
//    The printout must look exactly like the airline's standard
//    blank AWB, filled in · same boxes, same order, same wording.
// ============================================================

export interface AwbFormDoc {
  number: string
  airlinePrefix: string
  serialNumber: string
  checkDigit: number
  origin: string
  destination: string
  status: string
  currency: string
  paymentTerms: string
  chargesCode?: string
  shipperName: string
  shipperAddress?: string
  shipperAccountNumber?: string
  consigneeName: string
  consigneeAddress?: string
  consigneeAccountNumber?: string
  agentName?: string
  agentCity?: string
  agentIataCode?: string
  agentAccountNumber?: string
  requestedRouting?: string
  accountingInformation?: string
  routingTo1?: string
  routingBy1?: string
  routingTo2?: string
  routingBy2?: string
  routingAirportOfDest?: string
  issuingCarrierName?: string
  issuingCarrierAddress?: string
  declaredValueCarriage: number
  declaredValueCustoms: number
  insuranceValue: number
  handlingInfo?: string
  weightCharge: number
  valuationCharge: number
  otherChargesDueAgent: number
  otherChargesDueCarrier: number
  totalCharge: number
  pieces: number
  grossWeightKg: number
  chargeableWeightKg: number
  awbFlightNo?: string
  awbFlightDate?: string | null
  executionDate?: string | null
  executionPlace?: string
  shipperSignature?: string
  carrierSignature?: string
  eAwb?: boolean
  isDgr?: boolean
  /** Security declaration for customs (box: Optional Shipping Information) */
  sci?: string
  /** Statistic/commodity tax printed in the charges staircase (box: Tax) */
  taxCharge?: number
  /** Currency conversion note printed under Total Prepaid/Collect */
  currencyConversion?: string
  awbLines?: Array<{ lineNo: number; pieces: number; uldRef?: string; weightCode: string; grossWeightKg: number; rateClass: string; commodityItemNo?: string; chargeableWeightKg: number; ratePerKg: number; total: number; natureOfGoods: string; hsCode?: string; dimensions?: string }>
  otherCharges?: Array<{ code: string; description?: string; amount: number; dueTo: string; paymentTerms: string }>
}

const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC']

/** Local escaper (kept module-private so this file stays dependency-free). */
function esc(s: unknown): string {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

/** DDMMMYY · the date style used on the paper AWB (e.g. 05NOV26). */
function ddmmmyy(d: Date): string {
  return `${String(d.getUTCDate()).padStart(2, '0')}${MONTHS[d.getUTCMonth()]}${String(d.getUTCFullYear()).slice(2)}`
}

/** Paper-form checkbox · filled square when ticked. */
function tick(on: boolean): string {
  return `<span class="tck${on ? ' on' : ''}"></span>`
}

export function awbFormHtml(a: AwbFormDoc): string {
  const lines = a.awbLines && a.awbLines.length > 0 ? a.awbLines : [{
    lineNo: 1, pieces: a.pieces, weightCode: 'K', grossWeightKg: a.grossWeightKg,
    rateClass: 'N', chargeableWeightKg: a.chargeableWeightKg, ratePerKg: a.chargeableWeightKg ? a.weightCharge / a.chargeableWeightKg : 0,
    total: a.weightCharge, natureOfGoods: 'GENERAL CARGO', commodityItemNo: '',
  }]
  const ocs = a.otherCharges ?? []

  const carrier = a.issuingCarrierName || 'SkyCargo Express'
  const carrierAddr = a.issuingCarrierAddress || 'Allama Iqbal Intl. Airport, Lahore, Pakistan'
  const prepaid = a.paymentTerms === 'PREPAID'
  const tax = a.taxCharge ?? 0
  const ocAgent = a.otherChargesDueAgent ?? 0
  const ocCarrier = a.otherChargesDueCarrier ?? 0
  const grand = a.totalCharge || (a.weightCharge + a.valuationCharge + tax + ocAgent + ocCarrier)

  // staircase amounts · the whole charge set follows the WT/VAL PPD/COLL election
  const P = prepaid ? 'x' : ''
  const C = prepaid ? '' : 'x'
  const wvPPD = prepaid ? a.weightCharge + a.valuationCharge : 0
  const wvCOLL = prepaid ? 0 : a.weightCharge + a.valuationCharge
  const taxPPD = prepaid ? tax : 0
  const taxCOLL = prepaid ? 0 : tax
  const oaPPD = prepaid ? ocAgent : 0
  const oaCOLL = prepaid ? 0 : ocAgent
  const ocPPD = prepaid ? ocCarrier : 0
  const ocCOLL = prepaid ? 0 : ocCarrier
  const totPPD = prepaid ? grand : 0
  const totCOLL = prepaid ? 0 : grand

  const otherPPD = ocs.length > 0 && ocs.every((o) => o.paymentTerms !== 'COLLECT')
  const otherCOLL = ocs.length > 0 && ocs.every((o) => o.paymentTerms === 'COLLECT')

  const flightDate = a.awbFlightDate ? ddmmmyy(new Date(a.awbFlightDate)) : ''
  const fd1 = a.awbFlightNo ? `${a.awbFlightNo}${flightDate ? '/' + flightDate : ''}` : ''

  const money = (v: number): string => v.toFixed(2)
  const dv = (v: number): string => (v ? `${esc(a.currency)} ${money(v)}` : '')
  const ocList = ocs.length
    ? ocs.map((o) => `<tr><td style="border:none;padding:0.5px 0"><b>${esc(o.code)}</b> ${esc(o.description || '')} <span class="rt">${money(o.amount)} ${esc(a.currency)} · ${o.dueTo === 'A' ? 'Due Agent' : 'Due Carrier'} · ${o.paymentTerms === 'COLLECT' ? 'COLL' : 'PPD'}</span></td></tr>`).join('')
    : '<tr><td style="border:none;padding:0.5px 0" class="dim">- none -</td></tr>'

  const lineRows = lines.map((l, i) => `<tr>
      <td class="ctr tall"><div class="fill">${l.uldRef ? esc(l.uldRef) : ''}<b>${l.pieces}</b></div></td>
      <td class="rt tall"><div class="fill"><b>${l.grossWeightKg.toFixed(1)}</b></div></td>
      <td class="ctr"><div class="kglb"><span class="u">kg</span><span>lb</span></div></td>
      <td class="ctr tall"><div class="fill"><b>${esc(l.rateClass)}</b>${l.commodityItemNo ? `<br/><span class="rt">${esc(l.commodityItemNo)}</span>` : ''}</div></td>
      <td class="rt tall"><div class="fill"><b>${l.chargeableWeightKg.toFixed(1)}</b></div></td>
      <td class="rt tall"><div class="fill">${l.ratePerKg ? money(l.ratePerKg) : 'M'}</div></td>
      <td class="rt tall"><div class="fill"><b>${money(l.total)}</b></div></td>
      <td class="tall"><div class="fill">${esc(l.natureOfGoods)}${l.hsCode ? `<br/><span class="rt">HS ${esc(l.hsCode)}</span>` : ''}${l.dimensions ? `<br/><span class="rt">DIM: ${esc(l.dimensions)}</span>` : ''}</div></td>
    </tr>`).join('')

  // spares rows so the goods grid keeps paper-form height even for 1 line
  const spareRows = Math.max(0, 2 - lines.length)
  const filler = Array.from({ length: spareRows }, () => `<tr><td class="tall">&nbsp;</td><td class="tall"></td><td></td><td class="tall"></td><td class="tall"></td><td class="tall"></td><td class="tall"></td><td class="tall"></td></tr>`).join('')

  return `<!doctype html>
<html><head><meta charset="utf-8"/>
<title>Air Waybill ${esc(a.number)}</title>
<style>
  @page { size: A4 portrait; margin: 7mm 7mm; }
  * { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  body { font-family: Arial, Helvetica, sans-serif; color: #000; margin: 0; font-size: 9px; }
  table { border-collapse: collapse; width: 100%; table-layout: fixed; }
  td { border: 0.9px solid #000; vertical-align: top; padding: 2.5px 4px; overflow: hidden; }
  .lbl { display: block; font-size: 6.8px; letter-spacing: 0.2px; margin-bottom: 2.5px; }
  .val { display: block; font-size: 9.5px; line-height: 1.35; }
  .rt { font-size: 7px; color: #222; }
  .dim { color: #666; }
  .ctr { text-align: center; } .rtx { text-align: right; }
  .fill { min-height: 52px; }
  .tall { height: 54px; }
  /* title cell */
  .notneg { font-size: 8.5px; text-align: center; margin: 1px 0 2px; }
  .ttl { font-size: 20px; font-weight: 800; text-align: center; line-height: 1.05; }
  .ttlsub { font-size: 9.5px; font-weight: 700; text-align: center; margin-bottom: 4px; }
  .issuedby { font-size: 8.5px; text-align: center; margin-bottom: 4px; }
  .copies { font-size: 6.6px; text-align: center; border-top: 0.6px solid #000; padding-top: 2px; margin-top: 3px; }
  .conds { font-size: 5.9px; line-height: 1.42; text-align: justify; }
  /* routing band */
  .mini { font-size: 8.8px; font-weight: 700; text-align: center; }
  .mlbl { font-size: 6.4px; }
  .tck { display: inline-block; width: 7px; height: 7px; border: 0.9px solid #000; vertical-align: -1px; margin: 0 2px 0 3px; }
  .tck.on { background: #000; }
  .wv td { border: none; padding: 0.5px 0; font-size: 7.2px; }
  /* thick box for Airport of Destination, as on the paper form */
  .thick { border: 2.2px solid #000 !important; }
  /* kg/lb boxes */
  .kglb { display: inline-block; border: 0.8px solid #000; font-size: 6.8px; line-height: 1.5; padding: 1px 2px; }
  .kglb span { display: block; text-align: center; }
  .kglb .u { border-bottom: 0.8px solid #000; font-weight: 700; }
  /* staircase */
  .stair td { height: 12.5px; font-size: 8px; }
  .stair .h { font-weight: 700; font-size: 8.2px; text-align: center; }
  .stair .amt { text-align: right; padding-right: 4px; font-variant-numeric: tabular-nums; }
  .stair .big { font-weight: 800; }
  .cert { font-size: 7.6px; line-height: 1.45; }
  .dotline { border-bottom: 1px dotted #000; height: 13px; margin: 6px 2px 2px; }
  .siglbl { text-align: center; font-size: 7.6px; }
  .note { font-size: 7.4px; margin-top: 4px; color: #222; }
</style></head>
<body>
<div>
<!-- ======== BAND 1 : SHIPPER / ACCOUNT / TITLE + CONSIGNEE + CONDITIONS ======== -->
<table>
  <colgroup><col style="width:44%"/><col style="width:14%"/><col style="width:42%"/></colgroup>
  <tr>
    <td rowspan="2" style="height:74px"><span class="lbl">Shipper's Name and Address</span><span class="val"><b>${esc(a.shipperName)}</b>${a.shipperAddress ? `<br/>${esc(a.shipperAddress)}` : ''}</span></td>
    <td rowspan="2" style="height:74px"><span class="lbl">Shipper's Account Number</span><span class="val">${esc(a.shipperAccountNumber || '')}</span></td>
    <td style="height:66px">
      <div class="notneg">Not negotiable</div>
      <div class="ttl">Air Waybill</div>
      <div class="ttlsub">(Air Consignment note)</div>
      <div class="issuedby"><i>issued by</i>&nbsp; <b>${esc(carrier)}</b><br/><span class="rt">${esc(carrierAddr)}</span></div>
      <div class="copies">Copies 1, 2 and 3 of this Air Waybill are originals and have the same validity</div>
    </td>
  </tr>
  <tr>
    <td rowspan="2" class="conds">${esc("It is agreed that the goods described herein are accepted in apparent good order and condition (except as noted) for carriage SUBJECT TO THE CONDITIONS OF CONTRACT ON THE REVERSE HEREOF. ALL GOODS MAY BE CARRIED BY ANY OTHER MEANS INCLUDING ROAD OR ANY OTHER CARRIER UNLESS SPECIFIC CONTRARY INSTRUCTIONS ARE GIVEN HEREON BY THE SHIPPER, AND SHIPPER AGREES THAT THE SHIPMENT MAY BE CARRIED VIA INTERMEDIATE STOPPING PLACES WHICH THE CARRIER DEEMS APPROPRIATE. THE SHIPPER'S ATTENTION IS DRAWN TO THE NOTICE CONCERNING CARRIER'S LIMITATION OF LIABILITY. Shipper may increase such limitation of liability by declaring a higher value for carriage and paying a supplemental charge if required.")}</td>
  </tr>
  <tr>
    <td style="height:46px"><span class="lbl">Consignee's Name and Address</span><span class="val"><b>${esc(a.consigneeName)}</b>${a.consigneeAddress ? `<br/>${esc(a.consigneeAddress)}` : ''}</span></td>
    <td style="height:46px"><span class="lbl">Consignee's Account Number</span><span class="val">${esc(a.consigneeAccountNumber || '')}</span></td>
  </tr>
</table>
<!-- ======== BAND 2 : AGENT / ACCOUNTING ======== -->
<table>
  <colgroup><col style="width:44%"/><col style="width:14%"/><col style="width:42%"/></colgroup>
  <tr>
    <td colspan="2"><span class="lbl">Issuing Carrier's Agent Name and City</span><span class="val">${esc(a.agentName || '')}${a.agentCity ? `, ${esc(a.agentCity)}` : ''}</span></td>
    <td rowspan="2" style="height:34px"><span class="lbl">Accounting Information</span><span class="val">${esc(a.accountingInformation || '')}</span></td>
  </tr>
  <tr>
    <td><span class="lbl">Agent's IATA Code</span><span class="val">${esc(a.agentIataCode || '')}</span></td>
    <td><span class="lbl">Account No.</span><span class="val">${esc(a.agentAccountNumber || '')}</span></td>
  </tr>
</table>
<!-- ======== BAND 3 : DEPARTURE / REFERENCE / OPTIONAL INFO ======== -->
<table>
  <colgroup><col style="width:58%"/><col style="width:17%"/><col style="width:25%"/></colgroup>
  <tr>
    <td><span class="lbl">Airport of Departure (Addr. of First Carrier) and Requested Routing</span><span class="val"><b>${esc(a.origin)}</b>${a.requestedRouting ? ` &nbsp;${esc(a.requestedRouting)}` : ''}</span></td>
    <td><span class="lbl">Reference Number</span><span class="val"><b>${esc(a.number)}</b></span></td>
    <td><span class="lbl">Optional Shipping Information</span><span class="val">${esc(a.sci || '')}</span></td>
  </tr>
</table>
<!-- ======== BAND 4 : ROUTING / CURRENCY / CHGS / WT-VAL / DECLARED VALUES ======== -->
<table>
  <colgroup><col style="width:5%"/><col style="width:8%"/><col style="width:10%"/><col style="width:5%"/><col style="width:5%"/><col style="width:5%"/><col style="width:5%"/><col style="width:7%"/><col style="width:6%"/><col style="width:14%"/><col style="width:15%"/><col style="width:15%"/></colgroup>
  <tr>
    <td><span class="lbl">To</span><span class="mini">${esc(a.routingTo1 || a.destination)}</span></td>
    <td><span class="lbl">By First Carrier</span><span class="mini">${esc(a.routingBy1 || carrier.slice(0, 3).toUpperCase())}</span></td>
    <td><span class="lbl">Routing and Destination</span><span class="mini" style="font-size:7px">${esc(a.requestedRouting || '')}</span></td>
    <td><span class="lbl">To</span><span class="mini">${esc(a.routingTo2 || '')}</span></td>
    <td><span class="lbl">By</span><span class="mini">${esc(a.routingBy2 || '')}</span></td>
    <td><span class="lbl">To</span><span class="mini">${esc('')}</span></td>
    <td><span class="lbl">By</span><span class="mini">${esc('')}</span></td>
    <td><span class="lbl">Currency</span><span class="mini">${esc(a.currency)}</span></td>
    <td><span class="lbl">CHGS Code</span><span class="mini">${esc(a.chargesCode || '')}</span></td>
    <td><span class="lbl">WT/VAL</span>
      <table class="wv"><tr><td>${tick(prepaid)}PPD</td><td>${tick(!prepaid)}COLL</td></tr></table>
      <span class="lbl" style="margin-top:1px">Other</span>
      <table class="wv"><tr><td>${tick(otherPPD)}PPD</td><td>${tick(otherCOLL)}COLL</td></tr></table>
    </td>
    <td><span class="lbl">Declared Value for Carriage</span><span class="val">${dv(a.declaredValueCarriage) || 'NVD'}</span></td>
    <td><span class="lbl">Declared Value for Customs</span><span class="val">${dv(a.declaredValueCustoms) || 'NVV'}</span></td>
  </tr>
</table>
<!-- ======== BAND 5 : DESTINATION / FLIGHT-DATE / INSURANCE ======== -->
<table>
  <colgroup><col style="width:23%"/><col style="width:14%"/><col style="width:11%"/><col style="width:10%"/><col style="width:13%"/><col style="width:29%"/></colgroup>
  <tr>
    <td class="thick"><span class="lbl"><b>Airport of Destination</b></span><span class="val"><b>${esc(a.routingAirportOfDest || a.destination)}</b></span></td>
    <td><span class="lbl">Flight/Date</span><span class="val">${esc(fd1)}</span></td>
    <td><span class="lbl">For Carrier Use Only</span><span class="val"></span></td>
    <td><span class="lbl">Flight/Date</span><span class="val"></span></td>
    <td><span class="lbl">Amount of Insurance</span><span class="val">${a.insuranceValue ? `${esc(a.currency)} ${money(a.insuranceValue)}` : 'NIL'}</span></td>
    <td><span class="rt">INSURANCE – If Carrier offers insurance, and such insurance is requested in accordance with the conditions thereof, indicate amount to be insured in figures in box marked "Amount of Insurance".</span></td>
  </tr>
</table>
<!-- ======== BAND 6 : HANDLING INFORMATION + SCI ======== -->
<table>
  <tr>
    <td style="height:44px"><span class="lbl">Handling information</span><span class="val">${esc(a.handlingInfo || '')}${a.isDgr ? `${a.handlingInfo ? ' · ' : ''}<b>DANGEROUS GOODS · see NOTOC</b>` : ''}</span></td>
    <td style="width:12%"><span class="lbl">SCI</span><span class="val" style="font-size:8px">${esc(a.sci || '')}</span></td>
  </tr>
  <tr><td colspan="2" style="border-top:none;padding-top:1px"><span class="rt">(For U.S.A. use only) These commodities, technology or software were exported from the United States in accordance with the Export Administration Regulations. Diversion contrary to U.S.A. law prohibited.</span></td></tr>
</table>
<!-- ======== BAND 7 : GOODS ======== -->
<table>
  <colgroup><col style="width:7%"/><col style="width:9%"/><col style="width:4%"/><col style="width:8%"/><col style="width:9%"/><col style="width:6%"/><col style="width:7%"/><col style="width:9%"/><col style="width:41%"/></colgroup>
  <tr>
    <td class="ctr"><span class="lbl">No of Pieces<br/>RCP</span></td>
    <td class="ctr"><span class="lbl">Gross<br/>Weight</span></td>
    <td class="ctr"><span class="lbl">kg<br/>lb</span></td>
    <td class="ctr"><span class="lbl">Rate Class<br/>Commodity Item No.</span></td>
    <td class="ctr"><span class="lbl">Chargeable<br/>Weight</span></td>
    <td class="ctr"><span class="lbl">Rate</span></td>
    <td class="ctr"><span class="lbl">Charge</span></td>
    <td class="ctr"><span class="lbl">Total</span></td>
    <td class="ctr"><span class="lbl">Nature and Quantity of Goods<br/>(incl. Dimensions or Volume)</span></td>
  </tr>
  ${lineRows}
  ${filler}
</table>
<!-- ======== BAND 8 : CHARGES STAIRCASE + CERTIFICATIONS ======== -->
<table>
  <colgroup><col style="width:52%"/><col style="width:48%"/></colgroup>
  <tr>
    <td style="padding:0; border-top:none">
      <table class="stair">
        <colgroup><col style="width:26%"/><col style="width:48%"/><col style="width:26%"/></colgroup>
        <tr><td class="h">Prepaid</td><td class="h">Weight Charge</td><td class="h">Collect</td></tr>
        <tr><td class="amt">${P && a.weightCharge ? money(a.weightCharge) : ''}</td><td class="amt"></td><td class="amt">${C && a.weightCharge ? money(a.weightCharge) : ''}</td></tr>
        <tr><td class="amt">${P && a.valuationCharge ? money(a.valuationCharge) : ''}</td><td class="h">Valuation Charge</td><td class="amt">${C && a.valuationCharge ? money(a.valuationCharge) : ''}</td></tr>
        <tr><td class="amt">${P && tax ? money(tax) : ''}</td><td class="h">Tax</td><td class="amt">${C && tax ? money(tax) : ''}</td></tr>
        <tr><td class="amt">${P ? money(ocAgent) : ''}</td><td class="h">Total Other Charges Due Agent</td><td class="amt">${C ? money(ocAgent) : ''}</td></tr>
        <tr><td class="amt">${P ? money(ocCarrier) : ''}</td><td class="h">Total Other Charges Due Carrier</td><td class="amt">${C ? money(ocCarrier) : ''}</td></tr>
        <tr><td class="amt big">${P ? money(totPPD) : ''}</td><td class="h">${prepaid ? '<u>Total Prepaid</u>' : '<u>Total Collect</u>'}</td><td class="amt big">${C ? money(totCOLL) : ''}</td></tr>
        <tr><td colspan="2" class="lbl" style="border-top:none">Currency Conversion Rates</td><td class="lbl" style="border-top:none">CC Charges in Dest. Currency</td></tr>
        <tr><td colspan="2" style="height:14px">${esc(a.currencyConversion || '')}</td><td></td></tr>
        <tr><td class="lbl">For Carrier's Use only<br/>at Destination</td><td class="lbl">Charges at Destination</td><td class="lbl">Total Collect Charges</td></tr>
        <tr><td style="height:15px"></td><td></td><td class="amt">${C ? money(grand) : ''}</td></tr>
      </table>
    </td>
    <td style="padding:0">
      <table>
        <tr><td style="height:38px"><span class="lbl">Other Charges</span><table style="border:none">${ocList}</table></td></tr>
        <tr><td class="cert" style="height:66px">${esc('Shipper certifies that the particulars on the face hereof are correct and that insofar as any part of the consignment contains dangerous goods, such part is properly described by name and is in proper condition for carriage by air according to the applicable Dangerous Goods Regulations.')}<div class="dotline"></div><div class="siglbl">Signature of Shipper or his Agent</div></td></tr>
        <tr><td class="cert" style="height:52px"><span class="rt">Executed on (date)&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; at (place)</span><br/><span class="val" style="font-size:8.6px">${a.executionDate ? esc(ddmmmyy(new Date(a.executionDate))) : ''}${a.executionPlace ? ` &nbsp;at ${esc(a.executionPlace)}` : ''}</span><div class="dotline"></div><div class="siglbl">Signature of issuing Carrier or its Agent</div></td></tr>
      </table>
    </td>
  </tr>
</table>
${a.eAwb ? '<div class="note"><b>e-AWB</b> · Freight is carried under the Conditions of Contract available at the issuing carrier\'s cargo portal. The Air Waybill is transmitted as an electronic record (FWB/CXML); this printout is a paper rendering of the electronic Air Waybill.</div>' : '<div class="note">Conditions of Contract on the reverse · this is the face of a non-negotiable Air Waybill issued in exchange for the Shipper\'s Air Waybill.</div>'}
</div>
</body></html>`
}
