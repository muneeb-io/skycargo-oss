// ============================================================
// Cargo manifest builder · lists all AWBs + ULDs for a flight,
// with special handling codes and weight totals.
// ============================================================

export interface ManifestAwbRow {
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

export interface ManifestInput {
  flightNo: string
  origin: string
  destination: string
  std: string // ISO
  aircraftType: string
  awbs: ManifestAwbRow[]
}

export interface ManifestDocument {
  flightNo: string
  route: string
  std: string
  aircraftType: string
  totalPieces: number
  totalGrossWeightKg: number
  totalChargeableWeightKg: number
  totalUlds: number
  dgrItems: number
  rows: ManifestAwbRow[]
  text: string
}

export function buildCargoManifest(input: ManifestInput): ManifestDocument {
  const rows = input.awbs
  const totalPieces = rows.reduce((s, r) => s + r.pieces, 0)
  const totalGross = Math.round(rows.reduce((s, r) => s + r.grossWeightKg, 0) * 100) / 100
  const totalChargeable = Math.round(rows.reduce((s, r) => s + r.chargeableWeightKg, 0) * 100) / 100
  const uldSet = new Set(rows.map((r) => r.uldCode).filter(Boolean))
  const dgrItems = rows.filter((r) => r.isDgr).length

  const lines: string[] = []
  const sep = '='.repeat(72)
  lines.push(sep)
  lines.push(`CARGO MANIFEST · ${input.flightNo}   ${input.origin} -> ${input.destination}`)
  lines.push(`STD: ${input.std}   Aircraft: ${input.aircraftType}`)
  lines.push(sep)
  lines.push(
    'AWB NUMBER'.padEnd(16),
    'PCS'.padStart(5),
    'GW KG'.padStart(9),
    'CHW KG'.padStart(9),
    'CMDT'.padEnd(6),
    'SSR'.padEnd(9),
    'ULD/POS'.padEnd(16),
    'PPD/COLL',
  )
  lines.push('-'.repeat(72))
  for (const r of rows) {
    lines.push(
      r.awbNumber.padEnd(16),
      String(r.pieces).padStart(5),
      r.grossWeightKg.toFixed(1).padStart(9),
      r.chargeableWeightKg.toFixed(1).padStart(9),
      r.commodityCode.padEnd(6),
      (r.specialHandlingCodes || '-').slice(0, 8).padEnd(9),
      (r.uldCode ? `${r.uldCode}@${r.position ?? '-'}` : 'LOOSE').slice(0, 15).padEnd(16),
      r.paymentTerms === 'PREPAID' ? 'PPD' : 'COLL',
    )
  }
  if (rows.length === 0) lines.push('(no manifested shipments)')
  lines.push('-'.repeat(72))
  lines.push(
    `TOTAL AWBs: ${rows.length}  PCS: ${totalPieces}  GW: ${totalGross}kg  CHW: ${totalChargeable}kg  ULDs: ${uldSet.size}  DGR items: ${dgrItems}`,
  )
  lines.push(sep)

  return {
    flightNo: input.flightNo,
    route: `${input.origin}-${input.destination}`,
    std: input.std,
    aircraftType: input.aircraftType,
    totalPieces,
    totalGrossWeightKg: totalGross,
    totalChargeableWeightKg: totalChargeable,
    totalUlds: uldSet.size,
    dgrItems,
    rows,
    text: lines.join('\n'),
  }
}
