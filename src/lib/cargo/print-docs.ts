// ============================================================
// PRINT DOCUMENT BUILDERS · print-ready HTML for every doc in
// the system. Pure functions: data in -> full HTML string out.
// Rendered by the client engine in components/cargo/PrintDocs.tsx
// (hidden iframe + window.print · zero extra routes needed).
//
// Documents:
//   AWB_FORM · MANIFEST · HOUSE_MANIFEST · NOTOC · CCA ·
//   DELIVERY_ORDER · LABELS · STOCK_REPORT · INVOICE ·
//   CASS_FILE · ICH_STATEMENT · FILING_RECEIPT · REPORT
// ============================================================

export interface DocMeta {
  title: string
  subtitle?: string
  docNo?: string
  footer?: string
  landscape?: boolean
}

/** Shared print shell · A4, print-optimised CSS, header + footer. */
export function docShell(meta: DocMeta, bodyHtml: string): string {
  return `<!doctype html>
<html><head><meta charset="utf-8"/>
<title>${esc(meta.title)}</title>
<style>
  @page { size: A4 ${meta.landscape ? 'landscape' : 'portrait'}; margin: 10mm 9mm; }
  * { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  body { font-family: "Segoe UI", Arial, Helvetica, sans-serif; font-size: 10.5px; color: #111; margin: 0; }
  .doc-head { display: flex; justify-content: space-between; align-items: flex-end; border-bottom: 2.5px solid #111; padding-bottom: 5px; margin-bottom: 8px; }
  .doc-head h1 { font-size: 16px; margin: 0; letter-spacing: 0.5px; text-transform: uppercase; }
  .doc-head .sub { font-size: 10px; color: #444; margin-top: 2px; }
  .doc-head .brand { font-size: 15px; font-weight: 800; letter-spacing: 1px; }
  .doc-head .brand span { color: #b45309; }
  .meta { font-size: 9.5px; color: #333; margin-bottom: 6px; }
  table { border-collapse: collapse; width: 100%; }
  .grid td, .grid th { border: 0.7px solid #999; padding: 3px 5px; font-size: 9.8px; text-align: left; vertical-align: top; }
  .grid th { background: #eef1f4; font-size: 9px; text-transform: uppercase; letter-spacing: 0.4px; }
  .num { text-align: right; font-variant-numeric: tabular-nums; }
  .ctr { text-align: center; }
  .tot td { font-weight: 700; background: #f6f7f9; }
  .boxrow { display: flex; gap: 6px; margin-bottom: 6px; }
  .grow { flex: 1; }
  .panel { border: 1.2px solid #111; margin-bottom: 7px; }
  .panel .hd { background: #111; color: #fff; font-size: 8.6px; font-weight: 700; letter-spacing: 0.8px; padding: 2px 6px; text-transform: uppercase; }
  .panel .bd { padding: 5px 6px; }
  .kv { display: grid; grid-template-columns: 130px 1fr; row-gap: 1.5px; font-size: 9.8px; }
  .kv b { font-weight: 600; color: #333; }
  .bn { font-size: 7.5px; color: #666; vertical-align: super; margin-right: 2px; font-family: monospace; }
  .stamp { margin-top: 8px; border: 1.6px dashed #444; padding: 6px 8px; font-size: 9px; color: #333; display: flex; justify-content: space-between; }
  .doc-foot { margin-top: 10px; border-top: 1px solid #999; padding-top: 4px; font-size: 8.4px; color: #555; display: flex; justify-content: space-between; }
  .sig { margin-top: 14px; display: flex; gap: 30px; }
  .sig div { flex: 1; border-top: 1px solid #111; padding-top: 3px; font-size: 9px; }
  .awbform { font-size: 9.3px; }
  .awbform .cell { border: 0.9px solid #111; padding: 2.5px 4px; }
  .awbform .lbl { font-size: 6.8px; text-transform: uppercase; color: #333; letter-spacing: 0.2px; display: block; }
  .awbform .val { font-size: 10px; display: block; min-height: 10px; }
  .awbform .numbox { font-family: monospace; font-size: 7px; color: #555; }
  .awb-grid { display: grid; grid-template-columns: repeat(24, 1fr); gap: 0; border: 1.4px solid #111; }
  .awb-grid > div { border: 0.5px solid #556; padding: 2.5px 4px; overflow: hidden; }
  .title-strip { background: #111; color: #fff; text-align: center; font-weight: 800; font-size: 12.5px; letter-spacing: 3px; padding: 4px; }
  .barcode { font-family: "Libre Barcode 39", monospace; letter-spacing: 2px; }
  @media print { .noprint { display: none !important; } }
</style></head>
<body>
  <div class="doc-head">
    <div>
      <h1>${esc(meta.title)}</h1>
      ${meta.subtitle ? `<div class="sub">${esc(meta.subtitle)}</div>` : ''}
    </div>
    <div style="text-align:right">
      <div class="brand">SKY<span>CARGO</span> EXPRESS</div>
      ${meta.docNo ? `<div class="meta" style="margin:2px 0 0">${esc(meta.docNo)}</div>` : ''}
    </div>
  </div>
  ${bodyHtml}
  <div class="doc-foot">
    <span>${esc(meta.footer ?? 'SkyCargo Express · Air Cargo Management System (open-source demo)')}</span>
    <span>Printed: ${new Date().toLocaleString('en-GB')} · Doc: ${esc(meta.docNo ?? '-')}</span>
  </div>
</body></html>`
}

function esc(s: unknown): string {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

function nvd(v: number | null | undefined, nil: string): string {
  return v ? Number(v).toFixed(2) : nil
}

// ============================================================
// 1) IATA STANDARD AWB FORM · moved to print-docs-awb-form.ts:
//    faithful replica of the carrier's standard AWB document
//    (upload/Air waybill form.pdf). Re-exported so every importer
//    keeps the single '@/lib/cargo/print-docs' module surface.
// ============================================================

export { awbFormHtml } from './print-docs-awb-form'
export type { AwbFormDoc } from './print-docs-awb-form'

// ============================================================
// 2) CARGO MANIFEST
// ============================================================

export interface ManifestRow {
  awbNumber: string
  origin: string
  destination: string
  pieces: number
  grossWeightKg: number
  chargeableWeightKg: number
  commodityCode: string
  specialHandlingCodes: string
  isDgr: boolean
  uldCode?: string | null
  position?: string | null
  paymentTerms: string
  status: string
}

export function cargoManifestHtml(m: {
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
}): string {
  const rows = m.rows.map((r, i) => `<tr>
    <td class="ctr">${i + 1}</td>
    <td><b>${esc(r.awbNumber)}</b></td><td class="ctr">${esc(r.origin)}</td><td class="ctr">${esc(r.destination)}</td>
    <td class="num">${r.pieces}</td><td class="num">${r.grossWeightKg.toFixed(1)}</td><td class="num">${r.chargeableWeightKg.toFixed(1)}</td>
    <td class="ctr">${esc(r.commodityCode)}</td><td>${esc(r.specialHandlingCodes || '-')}</td>
    <td>${r.uldCode ? `${esc(r.uldCode)} @ ${esc(r.position ?? '-')}` : 'LOOSE'}</td>
    <td class="ctr">${r.paymentTerms === 'PREPAID' ? 'PPD' : 'COLL'}</td>
    <td class="ctr">${r.isDgr ? '<b style="color:#b91c1c">DGR</b>' : ''}</td></tr>`).join('')
  const body = `
  <div class="meta"><b>Flight:</b> ${esc(m.flightNo)} &nbsp;·&nbsp; <b>Route:</b> ${esc(m.route)} &nbsp;·&nbsp; <b>STD:</b> ${esc(m.std)} &nbsp;·&nbsp; <b>Aircraft:</b> ${esc(m.aircraftType)}</div>
  <table class="grid">
    <thead><tr><th>#</th><th>AWB Number</th><th>Org</th><th>Dst</th><th class="num">PCS</th><th class="num">GW KG</th><th class="num">CHW KG</th><th>CMDT</th><th>SHC</th><th>ULD / Position</th><th>PPD/CLL</th><th>DGR</th></tr></thead>
    <tbody>${rows || '<tr><td colspan="12" class="ctr">- no manifested shipments -</td></tr>'}</tbody>
    <tr class="tot"><td colspan="4">TOTAL · ${m.rows.length} AWB(s) · ${m.totalUlds} ULD(s)</td><td class="num">${m.totalPieces}</td><td class="num">${m.totalGrossWeightKg.toFixed(1)}</td><td class="num">${m.totalChargeableWeightKg.toFixed(1)}</td><td colspan="5">DGR items: <b>${m.dgrItems}</b>${m.dgrItems ? ' · NOTOC attached' : ''}</td><td></td></tr>
  </table>
  <div class="sig"><div>Load Control Officer</div><div>Station Manager / GHA Representative</div></div>`
  return docShell({ title: 'Cargo Manifest', subtitle: `General Declaration attachment · all cargo on board ${m.flightNo}`, docNo: `CM-${m.flightNo}`, landscape: true }, body)
}

// ============================================================
// 3) HOUSE MANIFEST (ONE Record official structure)
// ============================================================

export function houseManifestHtml(hm: {
  houseManifestId: string
  masterAwb: string
  route: string
  totalPieceCount: number
  totalSlac: number
  totalGrossWeightKg: number
  rows: Array<{ hawbNumber: string; pieces: number; slac?: number; grossWeightKg: number; shipperName: string; consigneeName: string; natureOfGoods: string }>
}): string {
  const rows = hm.rows.map((r, i) => `<tr>
    <td class="ctr">${i + 1}</td><td><b>${esc(r.hawbNumber)}</b></td><td class="num">${r.pieces}</td><td class="num">${r.slac ?? r.pieces}</td>
    <td class="num">${r.grossWeightKg.toFixed(1)}</td><td>${esc(r.shipperName)}</td><td>${esc(r.consigneeName)}</td><td>${esc(r.natureOfGoods)}</td></tr>`).join('')
  const body = `
  <div class="meta"><b>Master AWB:</b> ${esc(hm.masterAwb)} &nbsp;·&nbsp; <b>Route:</b> ${esc(hm.route)} &nbsp;·&nbsp; <b>Structure:</b> IATA ONE Record house-manifest</div>
  <table class="grid">
    <thead><tr><th>#</th><th>House Waybill</th><th class="num">Pieces</th><th class="num">SLAC</th><th class="num">Gross Weight</th><th>Shipper</th><th>Consignee</th><th>Nature of Goods</th></tr></thead>
    <tbody>${rows || '<tr><td colspan="8" class="ctr">- no house waybills on this master -</td></tr>'}</tbody>
    <tr class="tot"><td colspan="2">TOTAL (${hm.rows.length} HAWBs)</td><td class="num">${hm.totalPieceCount}</td><td class="num">${hm.totalSlac}</td><td class="num">${hm.totalGrossWeightKg.toFixed(1)} kg</td><td colspan="3"></td></tr>
  </table>`
  return docShell({ title: 'House Manifest', subtitle: `Consolidation manifest for master AWB ${hm.masterAwb}`, docNo: hm.houseManifestId }, body)
}

// ============================================================
// 4) NOTOC · DGR captain's notification
// ============================================================

/**
 * NOTOC · NOTIFICATION TO CAPTAIN — IATA-standard layout rebuilt from the
 * uploaded reference form (FOD-018-style):
 *   · copy distribution strip (Captain / Station File / Freight Agent)
 *   · header boxes: port of loading, flight number, date, aircraft reg
 *   · DGs PREPARATION CERTIFICATION with Prepared By = printed NAME + STAFF
 *     NUMBER of the issuing user (QA FIX: was a bare "Prepared by (DGR
 *     Specialist)" signature line with no identity — rejected by QA because
 *     the document did not identify who prepared it)
 *   · DANGEROUS GOODS table with the standard numbered columns
 *   · SPECIAL LOAD section
 *   · ACCEPTANCE BY CAPTAIN + CERTIFICATION BY PERSON SUPERVISING LOADING
 */
export function notocHtml(d: {
  flightNo: string
  route: string
  std: string
  aircraft: string
  registration?: string
  preparedBy?: { name: string; staffNumber?: string | null; role?: string }
  items: Array<{ awbNumber: string; uldCode?: string; uldPosition?: string; unNumber: string; properShippingName: string; hazardClass: string; subRisk?: string; packingGroup?: string; quantityPerPackage: string; numberOfPackages: number; packingInstruction?: string; handling?: string; erGCode?: string; origin?: string; destination?: string; isCargoAircraftOnly?: boolean }>
  specialLoad?: Array<{ awbNumber: string; destination?: string; description: string; numberOfPackages?: number; quantity?: string; supplementary?: string; uldCode?: string; uldPosition?: string }>
  remarks?: string
}): string {
  const dgRows = d.items.map((it) => `<tr>
    <td class="ctr">${esc(it.destination || '')}</td><td><b>${esc(it.awbNumber)}</b></td><td class="ctr">${esc(it.unNumber)}</td>
    <td>${esc(it.properShippingName)}</td><td class="ctr"><b>${esc(it.hazardClass)}</b></td><td class="ctr">${esc(it.subRisk || '-')}</td>
    <td class="num">${it.numberOfPackages}</td><td class="num">${esc(it.quantityPerPackage)}</td>
    <td class="ctr">${esc(it.packingGroup || '-')}</td><td class="ctr">${esc(it.packingInstruction || '-')}</td>
    <td class="ctr">${it.isCargoAircraftOnly ? 'CAO' : '-'}</td><td class="ctr">${esc(it.erGCode || '-')}</td>
    <td>${esc(it.uldCode || 'LOOSE')}${it.uldPosition ? ` @ ${esc(it.uldPosition)}` : ''}</td></tr>`).join('')
  const slRows = (d.specialLoad ?? []).map((s) => `<tr>
    <td class="ctr">${esc(s.destination || '')}</td><td><b>${esc(s.awbNumber)}</b></td><td>${esc(s.description)}</td>
    <td class="num">${s.numberOfPackages ?? '-'}</td><td>${esc(s.quantity ?? '-')}</td><td>${esc(s.supplementary || '-')}</td>
    <td>${esc(s.uldCode || 'LOOSE')}${s.uldPosition ? ` @ ${esc(s.uldPosition)}` : ''}</td></tr>`).join('')
  const staffNo = d.preparedBy?.staffNumber || '____________'
  const body = `
  <div class="panel" style="margin-bottom:6px"><div class="hd">NOTOC Distribution</div><div class="bd" style="font-size:9px">
    <b>1. Top Copy (white)</b> : Captain &nbsp;&nbsp;·&nbsp;&nbsp; <b>2. Middle Copy (green)</b> : Station File &nbsp;&nbsp;·&nbsp;&nbsp; <b>3. Bottom Copy (yellow)</b> : Freight Agent
  </div></div>
  <table class="grid" style="margin-bottom:7px">
    <tr>
      <td style="width:30%"><span class="lbl" style="font-size:7.5px;text-transform:uppercase;color:#555">Port of Loading</span><div style="font-weight:700">${esc(d.route.split('→')[0]?.trim() || '-')}</div></td>
      <td style="width:25%"><span class="lbl" style="font-size:7.5px;text-transform:uppercase;color:#555">Flight Number</span><div style="font-weight:700">${esc(d.flightNo)}</div></td>
      <td style="width:20%"><span class="lbl" style="font-size:7.5px;text-transform:uppercase;color:#555">Date</span><div style="font-weight:700">${esc(d.std)}</div></td>
      <td style="width:25%"><span class="lbl" style="font-size:7.5px;text-transform:uppercase;color:#555">Aircraft Reg</span><div style="font-weight:700">${esc(d.aircraft)}${d.registration ? ` · ${esc(d.registration)}` : ''}</div></td>
    </tr>
  </table>
  <div class="panel" style="margin-bottom:7px"><div class="hd">DGs Preparation Certification · completed by the person who prepared this NOTOC</div><div class="bd" style="font-size:9px">
    <div style="margin-bottom:4px">I certify that this NOTOC has been prepared in compliance with the procedures for the acceptance and dispatch of dangerous goods as detailed in the current IATA Dangerous Goods Regulations (Technical Instructions Doc 9284).</div>
    <table style="width:100%"><tr>
      <td style="width:40%"><b>Prepared By (print name):</b> ${esc(d.preparedBy?.name || '____________________')}</td>
      <td style="width:30%"><b>Staff / Employee No:</b> ${esc(staffNo)}</td>
      <td style="width:30%"><b>Role:</b> ${esc(d.preparedBy?.role || 'Freight Handling Agent')}</td>
    </tr><tr>
      <td colspan="3" style="padding-top:4px"><b>Signature:</b> <span style="display:inline-block;width:220px;border-bottom:1px solid #111">&nbsp;</span></td>
    </tr></table>
  </div></div>
  <div class="panel" style="margin-bottom:7px"><div class="hd">Dangerous Goods</div><div class="bd" style="padding:0">
    <table class="grid">
      <thead><tr><th>1 Destination</th><th>2 Air Waybill Number</th><th>3 UN or ID Number</th><th>4 Proper Shipping Name</th><th>5 Class or Division</th><th>6 Sub-risk</th><th>7 No. of Packages</th><th>8 Net Quantity (Non-Radioactive)</th><th>9 Packing Group</th><th>10 Packing Instruction</th><th>11 CAO</th><th>12 Emergency Response Code</th><th>ULD Position Loaded</th></tr></thead>
      <tbody>${dgRows || '<tr><td colspan="13" class="ctr">- no dangerous goods on this flight -</td></tr>'}</tbody>
    </table>
  </div></div>
  <div class="panel" style="margin-bottom:7px"><div class="hd">Special Load</div><div class="bd" style="padding:0">
    <table class="grid">
      <thead><tr><th>Destination</th><th>Air Waybill Number</th><th>Contents and Description</th><th>No. of Packages</th><th>Quantity</th><th>Supplementary Information</th><th>ULD Position Loaded</th></tr></thead>
      <tbody>${slRows || '<tr><td colspan="7" class="ctr">- no special load items -</td></tr>'}</tbody>
    </table>
  </div></div>
  ${d.remarks ? `<div class="meta" style="margin-bottom:6px"><b>Remarks:</b> ${esc(d.remarks)}</div>` : ''}
  <div style="display:flex;gap:10px">
    <div class="panel grow" style="margin-bottom:0"><div class="hd">Acceptance by Captain</div><div class="bd" style="font-size:9px">
      <div style="margin-bottom:4px">I accept the loading locations of the items specified on this NOTOC.</div>
      <b>Captain's Name (print):</b> <span style="display:inline-block;width:150px;border-bottom:1px solid #111">&nbsp;</span><br/>
      <b>Captain's Signature:</b> <span style="display:inline-block;width:150px;border-bottom:1px solid #111">&nbsp;</span>
    </div></div>
    <div class="panel grow" style="margin-bottom:0"><div class="hd">Certification by Person Supervising Loading Operations</div><div class="bd" style="font-size:9px">
      <div style="margin-bottom:4px">I certify that this aircraft has been loaded in accordance with the applicable Airport Handling and Dangerous Goods Manuals, and that the items have been checked, and that this NOTOC accurately reflects the locations of the DGs and/or special load items on this aircraft.</div>
      <b>(1) Freight Agent:</b> <span style="display:inline-block;width:120px;border-bottom:1px solid #111">&nbsp;</span> &nbsp; <b>(2) Pit Crew Leader:</b> <span style="display:inline-block;width:120px;border-bottom:1px solid #111">&nbsp;</span>
    </div></div>
  </div>`
  return docShell({ title: 'Notification to Captain (NOTOC)', subtitle: `Dangerous goods & special load · ${d.flightNo}`, docNo: `NTC-${d.flightNo}`, landscape: true, footer: 'IATA DGR · Technical Instructions (Doc 9284) compliant form' }, body)
}

// ============================================================
// 5) CCA · Cargo Charges Adjustment
// ============================================================

export function ccaHtml(c: {
  ccaNumber: string
  awbNumber: string
  reasonCode: string
  originalTotal: number
  revisedTotal: number
  diffAmount: number
  currency: string
  reason: string
  status: string
  issuedBy: string
  originalJson?: string
  revisedJson?: string
  createdAt: string
}): string {
  const parse = (s?: string) => { try { return Object.entries(JSON.parse(s || '{}')) } catch { return [] as [string, unknown][] } }
  const kvRows = (label: string, s?: string) => parse(s).map(([k, v]) => `<tr><td>${label}</td><td>${esc(k)}</td><td class="num">${esc(String(v))}</td></tr>`).join('')
  const body = `
  <div class="meta"><b>AWB:</b> ${esc(c.awbNumber)} &nbsp;·&nbsp; <b>Reason:</b> ${esc(c.reasonCode)} &nbsp;·&nbsp; <b>Issued:</b> ${esc(c.createdAt)} &nbsp;·&nbsp; <b>By:</b> ${esc(c.issuedBy)}</div>
  <table class="grid">
    <thead><tr><th></th><th>Field</th><th class="num">Amount</th></tr></thead>
    <tbody>
      <tr><td><b>Original</b></td><td>WT/VAL + Other charges</td><td class="num">${c.originalTotal.toFixed(2)} ${esc(c.currency)}</td></tr>
      ${kvRows('Original', c.originalJson)}
      <tr><td><b>Revised</b></td><td>WT/VAL + Other charges</td><td class="num">${c.revisedTotal.toFixed(2)} ${esc(c.currency)}</td></tr>
      ${kvRows('Revised', c.revisedJson)}
      <tr class="tot"><td colspan="2"><b>DIFFERENCE ${c.diffAmount >= 0 ? '(COLLECT FROM AGENT)' : '(REFUND DUE)'}</b></td><td class="num"><b>${c.diffAmount.toFixed(2)}</b></td></tr>
    </tbody>
  </table>
  <div class="panel" style="margin-top:8px"><div class="hd">Reason for adjustment</div><div class="bd">${esc(c.reason || '-')}</div></div>
  <div class="stamp"><span>CCA status: <b>${esc(c.status)}</b></span><span>${c.diffAmount >= 0 ? 'Debit' : 'Credit'} advice to agent account</span></div>
  <div class="sig"><div>Revenue Accounting</div><div>Agent Acknowledgement (C-IMP CCA cable)</div></div>`
  return docShell({ title: 'Cargo Charges Adjustment (CCA)', subtitle: 'Charges correction advice after AWB issuance', docNo: c.ccaNumber }, body)
}

// ============================================================
// 6) DELIVERY ORDER
// ============================================================

export function deliveryOrderHtml(d: { doNumber: string; awbNumber: string; consigneeName: string; piecesReleased: number; totalPieces?: number; chargesCollected: number; warehouseCharges: number; status: string; releasedAt?: string | null; remarks?: string; podName?: string | null; podIdType?: string | null; podIdNumber?: string | null; podVehicle?: string | null; podCapturedAt?: string | null }): string {
  const podCaptured = !!d.podName
  const podLine = [d.podIdType, d.podIdNumber, d.podVehicle].filter(Boolean).join(' · ')
  const body = `
  <div class="meta"><b>AWB:</b> ${esc(d.awbNumber)} &nbsp;·&nbsp; <b>Pieces released:</b> ${d.piecesReleased}${d.totalPieces ? ` of ${d.totalPieces}` : ''} &nbsp;·&nbsp; <b>Status:</b> ${esc(d.status)}</div>
  <table class="grid">
    <tr><td style="width:35%"><b>Release to (Consignee)</b></td><td>${esc(d.consigneeName)}</td></tr>
    <tr><td><b>Identification verified</b></td><td>${d.status === 'RELEASED' ? 'YES · consignee ID / LOI checked' : 'PENDING'}</td></tr>
    <tr><td><b>POD · Received by (ICHM Ch 19)</b></td><td>${podCaptured ? `${esc(d.podName as string)}${podLine ? ` — ${esc(podLine)}` : ''}${d.podCapturedAt ? ` · at ${esc(String(d.podCapturedAt).slice(0, 16).replace('T', ' '))}` : ''}` : 'NOT CAPTURED'}</td></tr>
    <tr><td><b>Import charges collected</b></td><td>${d.chargesCollected.toFixed(2)} USD</td></tr>
    <tr><td><b>Warehouse / storage charges</b></td><td>${d.warehouseCharges.toFixed(2)} USD</td></tr>
    <tr><td><b>Remarks</b></td><td>${esc(d.remarks || '-')}</td></tr>
  </table>
  <div class="sig"><div>Warehouse Officer (release)</div><div>Consignee / Representative (signature)</div></div>`
  return docShell({ title: 'Cargo Delivery Order', subtitle: 'Import release authorisation document', docNo: d.doNumber }, body)
}

// ============================================================
// 7) PIECE LABELS (IATA cargo label sheet · 6 per page)
// ============================================================

export function labelsHtml(a: { number: string; origin: string; destination: string; pieces: number; grossWeightKg: number; consigneeName: string; awbLines?: Array<{ pieces: number; natureOfGoods: string; hsCode?: string }>; isDgr?: boolean; specialHandlingCodes?: string }): string {
  const goods = a.awbLines?.[0]?.natureOfGoods ?? 'GENERAL CARGO'
  const total = Math.max(1, Math.min(a.pieces, 60))
  let labels = ''
  for (let i = 1; i <= total; i += 1) {
    labels += `<div style="border:1.6px solid #111;padding:6px 8px;margin-bottom:5px;page-break-inside:avoid">
      <div style="display:flex;justify-content:space-between;font-size:8px;color:#333"><span>SkyCargo Express · ${esc(a.origin)} → ${esc(a.destination)}</span><span>Piece <b>${i} / ${total}</b></span></div>
      <div style="font-size:14px;font-weight:800;margin:2px 0">${esc(a.number)}</div>
      <div style="display:flex;gap:10px;font-size:9px"><span><b>To:</b> ${esc(a.destination)}</span><span><b>Consignee:</b> ${esc(a.consigneeName.slice(0, 30))}</span><span><b>GW:</b> ${(a.grossWeightKg / total).toFixed(1)} kg</span></div>
      <div style="font-size:9px;margin-top:2px"><b>Goods:</b> ${esc(goods.slice(0, 46))}</div>
      <div style="display:flex;gap:6px;margin-top:3px">
        ${a.isDgr ? '<span style="border:1.5px solid #b91c1c;color:#b91c1c;font-weight:800;font-size:8px;padding:1px 5px">DANGEROUS GOODS</span>' : ''}
        ${a.specialHandlingCodes ? a.specialHandlingCodes.split(',').filter(Boolean).map((s) => `<span style="border:1px solid #333;font-size:8px;padding:1px 5px">${esc(s)}</span>`).join('') : ''}
        <span style="margin-left:auto;font-family:monospace;font-size:9px">||${esc(a.number.replace('-', ''))}${String(i).padStart(2, '0')}||</span>
      </div>
    </div>`
  }
  return docShell({ title: 'Cargo Piece Labels', subtitle: `${a.number} · ${total} labels`, docNo: `LBL-${a.number}`, footer: 'Attach one label per piece · visible side. Barcode is Code-39 style mock.' }, labels)
}

// ============================================================
// 8) STOCK REPORT
// ============================================================

export function stockReportHtml(s: {
  summary: { total: number; inStock: number; allocated: number; inUse: number; exhausted: number; usedCount: number; utilisationPct: number }
  stocks: Array<{ prefix: string; rangeStart: string; rangeEnd: string; status: string; assignedTo?: string; usedCount?: number; total: number }>
}): string {
  const rows = s.stocks.map((r) => `<tr>
    <td class="ctr"><b>${esc(r.prefix)}</b></td><td class="ctr">${esc(r.rangeStart)}</td><td class="ctr">${esc(r.rangeEnd)}</td>
    <td class="num">${r.total}</td><td class="num">${r.usedCount ?? 0}</td><td class="ctr">${esc(r.status)}</td><td>${esc(r.assignedTo || 'HQ stock')}</td></tr>`).join('')
  const body = `
  <table class="grid" style="margin-bottom:6px">
    <tr><td><b>Total blocks</b></td><td class="num">${s.summary.total}</td><td><b>In stock</b></td><td class="num">${s.summary.inStock}</td><td><b>Allocated</b></td><td class="num">${s.summary.allocated}</td></tr>
    <tr><td><b>In use</b></td><td class="num">${s.summary.inUse}</td><td><b>Exhausted</b></td><td class="num">${s.summary.exhausted}</td><td><b>Serials used</b></td><td class="num">${s.summary.usedCount} (${s.summary.utilisationPct}%)</td></tr>
  </table>
  <table class="grid">
    <thead><tr><th>Prefix</th><th>Range Start</th><th>Range End</th><th class="num">Serials</th><th class="num">Used</th><th>Status</th><th>Holder</th></tr></thead>
    <tbody>${rows}</tbody>
  </table>`
  return docShell({ title: 'AWB Stock Control Report', subtitle: 'IATA CASS-compliant AWB stock utilisation', docNo: `STK-${new Date().toISOString().slice(0, 10)}` }, body)
}

// ============================================================
// 9) INVOICE (non-CASS)
// ============================================================

export function invoiceHtml(i: { invoiceNo: string; participant?: string; period: string; awbCount: number; amount: number; currency?: string; status: string; dueDate?: string; entries?: Array<{ awbNumber: string; description?: string; amount: number }> }): string {
  const rows = (i.entries ?? []).map((e) => `<tr><td><b>${esc(e.awbNumber)}</b></td><td>${esc(e.description || 'Freight charges')}</td><td class="num">${e.amount.toFixed(2)}</td></tr>`).join('')
  const body = `
  <div class="meta"><b>Bill to:</b> ${esc(i.participant ?? '-')} &nbsp;·&nbsp; <b>Period:</b> ${esc(i.period)} &nbsp;·&nbsp; <b>Due:</b> ${esc(i.dueDate?.slice(0, 10) ?? '-')} &nbsp;·&nbsp; <b>Status:</b> ${esc(i.status)}</div>
  <table class="grid">
    <thead><tr><th>AWB Number</th><th>Description</th><th class="num">Amount</th></tr></thead>
    <tbody>${rows || `<tr><td colspan="2">Freight charges · ${i.awbCount} AWB(s), period ${esc(i.period)}</td><td class="num">${i.amount.toFixed(2)}</td></tr>`}</tbody>
    <tr class="tot"><td colspan="2"><b>TOTAL DUE (${esc(i.currency ?? 'USD')})</b></td><td class="num"><b>${i.amount.toFixed(2)}</b></td></tr>
  </table>
  <div class="stamp"><span>Non-CASS settlement · direct airline billing.</span><span>Payment within credit terms; overdue invoicing carries IATA late-payment rules.</span></div>`
  return docShell({ title: 'Air Cargo Invoice', subtitle: 'Non-CASS direct billing', docNo: i.invoiceNo }, body)
}

// ============================================================
// 10) CASS FILE
// ============================================================

export function cassFileHtml(f: { period: string; airlineCode: string; direction: string; awbCount: number; totalWeightKg: number; totalAmount: number; currency?: string; status: string; fileContent: string }): string {
  const body = `
  <div class="meta"><b>Airline:</b> ${esc(f.airlineCode)} &nbsp;·&nbsp; <b>Period:</b> ${esc(f.period)} &nbsp;·&nbsp; <b>Direction:</b> ${esc(f.direction)} &nbsp;·&nbsp; <b>AWBs:</b> ${f.awbCount} &nbsp;·&nbsp; <b>GW:</b> ${f.totalWeightKg.toFixed(1)} kg &nbsp;·&nbsp; <b>Amount:</b> ${f.totalAmount.toFixed(2)} ${esc(f.currency ?? 'USD')} &nbsp;·&nbsp; <b>Status:</b> ${esc(f.status)}</div>
  <div class="panel"><div class="hd">CASS billing file (submitted to IATA CASS)</div><div class="bd"><pre style="margin:0;font-size:8.4px;white-space:pre-wrap">${esc(f.fileContent)}</pre></div></div>
  <div class="stamp"><span>CASS settlement · billing period ${esc(f.period)}.</span><span>Generated from operational AWB charges by the billing module.</span></div>`
  return docShell({ title: 'CASS Billing File', subtitle: 'IATA Cargo Accounts Settlement System export', docNo: `CASS-${f.airlineCode}-${f.period}` }, body)
}

// ============================================================
// 11) ICH STATEMENT
// ============================================================

export function ichStatementHtml(s: { period: string; net: number; settlements: Array<{ counterpartyCode: string; billedToThem: number; owedByUs: number; netAmount: number; currency: string; invoicesCount: number; status: string }> }): string {
  const rows = s.settlements.map((r) => `<tr>
    <td><b>${esc(r.counterpartyCode)}</b></td><td class="num">${r.billedToThem.toFixed(2)}</td><td class="num">${r.owedByUs.toFixed(2)}</td>
    <td class="num"><b>${r.netAmount >= 0 ? '+' : ''}${r.netAmount.toFixed(2)}</b></td><td class="num">${r.invoicesCount}</td><td class="ctr">${esc(r.status)}</td></tr>`).join('')
  const body = `
  <div class="meta"><b>Clearing period:</b> ${esc(s.period)} &nbsp;·&nbsp; <b>Clearing house:</b> IATA Interline Clearing House (ICH) &nbsp;·&nbsp; <b>Net position:</b> <b>${s.net >= 0 ? 'RECEIVE' : 'PAY'} ${Math.abs(s.net).toFixed(2)} USD</b></div>
  <table class="grid">
    <thead><tr><th>Counterparty</th><th class="num">Billed to them</th><th class="num">Owed by us</th><th class="num">Net</th><th class="num">Invoices</th><th>Status</th></tr></thead>
    <tbody>${rows}</tbody>
    <tr class="tot"><td>NET ICH POSITION</td><td colspan="2"></td><td class="num"><b>${s.net >= 0 ? '+' : ''}${s.net.toFixed(2)}</b></td><td colspan="2">${s.net >= 0 ? 'We receive' : 'We pay'} at clearing</td></tr>
  </table>`
  return docShell({ title: 'ICH Interline Statement', subtitle: 'Interline clearance · net position per counterparty', docNo: `ICH-${s.period}` }, body)
}

// ============================================================
// 12) PLACI FILING RECEIPT
// ============================================================

export function filingReceiptHtml(f: { program: string; awbNumber: string; status: string; riskLevel: string; mrn?: string; lodgedAt?: string; decidedAt?: string; missingElements?: string[] }): string {
  const missing = (f.missingElements ?? []).filter(Boolean)
  const body = `
  <div class="meta"><b>Program:</b> ${esc(f.program)} &nbsp;·&nbsp; <b>AWB:</b> ${esc(f.awbNumber)} &nbsp;·&nbsp; <b>Status:</b> ${esc(f.status)} &nbsp;·&nbsp; <b>Risk:</b> <b>${esc(f.riskLevel)}</b></div>
  <table class="grid">
    <tr><td style="width:35%"><b>Lodged at</b></td><td>${esc(f.lodgedAt?.slice(0, 19).replace('T', ' ') ?? '-')} UTC</td></tr>
    <tr><td><b>Decision at</b></td><td>${esc(f.decidedAt?.slice(0, 19).replace('T', ' ') ?? '-')}</td></tr>
    <tr><td><b>Reference (MRN / CCN / DoD)</b></td><td><b>${esc(f.mrn ?? '-')}</b></td></tr>
    <tr><td><b>Missing elements</b></td><td>${missing.length ? `<b style="color:#b91c1c">${missing.map(esc).join(', ')}</b>` : 'None · filing complete'}</td></tr>
  </table>
  <div class="stamp"><span>Pre-load security filing receipt.</span><span>${f.riskLevel === 'HIGH' ? 'DO NOT LOAD until release received.' : 'May load subject to program rules.'}</span></div>`
  return docShell({ title: 'Security Filing Receipt', subtitle: `${f.program} · pre-load advance cargo information`, docNo: `FIL-${f.program}-${f.awbNumber}` }, body)
}

// ============================================================
// 13) GENERIC REPORT (any report module row set)
// ============================================================

export function genericReportHtml(r: { title: string; meta?: Record<string, string>; columns: string[]; rows: Array<Array<string | number>>; totalsRow?: Array<string | number | null> }): string {
  const metaHtml = r.meta ? `<div class="meta">${Object.entries(r.meta).map(([k, v]) => `<b>${esc(k)}:</b> ${esc(v)}`).join(' &nbsp;·&nbsp; ')}</div>` : ''
  const head = r.columns.map((c, i) => `<th class="${i > 0 && c !== 'Group' && c !== 'Metric' ? 'num' : ''}">${esc(c)}</th>`).join('')
  const body = r.rows.map((row) => `<tr>${row.map((c, i) => `<td class="${i > 0 ? 'num' : ''}">${esc(String(c))}</td>`).join('')}</tr>`).join('')
  const tot = r.totalsRow ? `<tr class="tot">${r.totalsRow.map((c) => `<td class="num"><b>${esc(String(c ?? ''))}</b></td>`).join('')}</tr>` : ''
  const b = `${metaHtml}<table class="grid"><thead><tr>${head}</tr></thead><tbody>${body}</tbody>${tot ? `<tfoot>${tot}</tfoot>` : ''}</table>`
  return docShell({ title: r.title, subtitle: 'SkyCargo Express · report export', docNo: `RPT-${new Date().toISOString().slice(0, 10)}`, landscape: r.columns.length > 7 }, b)
}
