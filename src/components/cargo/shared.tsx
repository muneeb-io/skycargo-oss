'use client'

import { Badge } from '@/components/ui/badge'
import { SHIPMENT_STATUSES, STATUS_DESCRIPTIONS, type ShipmentStatus } from '@/lib/cargo/state-machine'

// Badge palette: neutral ink/gray + semantic status colours only
// (amber = moving/attention, green = completed/good, red = failed/danger).
// No rainbow per-status coloring: the status code itself carries the info.
const SHIPMENT_COLORS: Record<string, string> = {
  BKD: 'bg-secondary text-secondary-foreground border-border',
  FOH: 'bg-secondary text-secondary-foreground border-border',
  RCS: 'bg-secondary text-secondary-foreground border-border',
  MAN: 'bg-amber-50 text-amber-800 border-amber-200',
  DEP: 'bg-amber-50 text-amber-800 border-amber-200',
  ARR: 'bg-amber-50 text-amber-800 border-amber-200',
  RCF: 'bg-amber-50 text-amber-800 border-amber-200',
  NFD: 'bg-amber-50 text-amber-800 border-amber-200',
  DLV: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  OFLD: 'bg-red-50 text-red-800 border-red-200',
  CCA: 'bg-red-50 text-red-800 border-red-200',
  CAN: 'bg-secondary text-muted-foreground border-border',
}

export function StatusBadge({ status }: { status: string }) {
  return (
    <Badge variant="outline" className={`font-mono text-[11px] ${SHIPMENT_COLORS[status] ?? 'bg-secondary text-secondary-foreground'}`} title={STATUS_DESCRIPTIONS[status as ShipmentStatus] ?? status}>
      {status}
    </Badge>
  )
}

const GENERIC_COLORS: Record<string, string> = {
  PENDING: 'bg-amber-50 text-amber-800 border-amber-200',
  CONFIRMED: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  REJECTED: 'bg-red-50 text-red-800 border-red-200',
  CANCELLED: 'bg-secondary text-muted-foreground border-border',
  COMPLETED: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  OPEN: 'bg-amber-50 text-amber-800 border-amber-200',
  INVESTIGATING: 'bg-amber-50 text-amber-800 border-amber-200',
  RESOLVED: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  CLOSED: 'bg-secondary text-muted-foreground border-border',
  RELEASED: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  PARTIAL: 'bg-amber-50 text-amber-800 border-amber-200',
  SCHEDULED: 'bg-secondary text-secondary-foreground border-border',
  BOARDING: 'bg-amber-50 text-amber-800 border-amber-200',
  DEPARTED: 'bg-amber-50 text-amber-800 border-amber-200',
  ARRIVED: 'bg-amber-50 text-amber-800 border-amber-200',
  AVAILABLE: 'bg-secondary text-secondary-foreground border-border',
  IN_USE: 'bg-secondary text-secondary-foreground border-border',
  IN_TRANSIT: 'bg-amber-50 text-amber-800 border-amber-200',
  MAINTENANCE: 'bg-amber-50 text-amber-800 border-amber-200',
  DAMAGED: 'bg-red-50 text-red-800 border-red-200',
  UNDER_REVIEW: 'bg-amber-50 text-amber-800 border-amber-200',
  APPROVED: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  SETTLED: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  SENT: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  QUEUED: 'bg-amber-50 text-amber-800 border-amber-200',
  PROCESSED: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  FAILED: 'bg-red-50 text-red-800 border-red-200',
  RECEIVED: 'bg-secondary text-secondary-foreground border-border',
  DGR: 'bg-red-50 text-red-800 border-red-200',
  // protocol / channel chips are neutral identifiers, not statuses
  SITA: 'bg-secondary text-secondary-foreground border-border',
  SMTP: 'bg-secondary text-secondary-foreground border-border',
  ONERECORD: 'bg-secondary text-secondary-foreground border-border',
  WEBHOOK: 'bg-secondary text-secondary-foreground border-border',
  ORIGIN: 'bg-secondary text-secondary-foreground border-border',
  DESTINATION: 'bg-secondary text-secondary-foreground border-border',
  SENTDIR: 'bg-secondary text-secondary-foreground border-border',
}

export function TagBadge({ label, text }: { label: string; text?: string }) {
  return (
    <Badge variant="outline" className={`text-[11px] ${GENERIC_COLORS[label] ?? 'bg-secondary text-secondary-foreground border-border'}`}>
      {text ?? label.replaceAll('_', ' ')}
    </Badge>
  )
}

export function DgrBadge() {
  return <Badge className="bg-red-50 text-red-800 border-red-200 text-[11px] font-mono" title="Dangerous Goods, NOTOC required">DGR</Badge>
}

export { SHIPMENT_STATUSES, STATUS_DESCRIPTIONS }
