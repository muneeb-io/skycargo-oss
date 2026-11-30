// ============================================================
// Shipment status state machine · IATA C-IMP FSU status codes
// Standard lifecycle: BKD -> FOH -> RCS -> MAN -> DEP -> ARR -> RCF -> NFD -> DLV
// With offload (OFLD) recovery paths and terminal states.
// ============================================================

export const SHIPMENT_STATUSES = [
  'BKD', // Booked
  'FOH', // Freight On Hand (received at origin terminal)
  'RCS', // Ready For Carriage (accepted, screened, docs complete)
  'MAN', // Manifested (planned on a flight)
  'DEP', // Departed
  'ARR', // Arrived (at destination)
  'RCF', // Received From flight (at destination warehouse)
  'NFD', // Notified (consignee notified, ready for collection)
  'DLV', // Delivered
  'OFLD', // Offloaded (from planned flight)
  'CCA', // Cargo Charges Correction Advice issued
  'CAN', // Booking cancelled
] as const

export type ShipmentStatus = (typeof SHIPMENT_STATUSES)[number]

export const STATUS_DESCRIPTIONS: Record<ShipmentStatus, string> = {
  BKD: 'Booked · space reserved',
  FOH: 'Freight on Hand · physically received at origin terminal',
  RCS: 'Ready for Carriage · accepted after security screening & docs',
  MAN: 'Manifested · built up and planned on flight',
  DEP: 'Departed · flight departed origin',
  ARR: 'Arrived · flight arrived at destination',
  RCF: 'Received from Flight · checked in at destination warehouse',
  NFD: 'Notified · consignee notified, ready for collection',
  DLV: 'Delivered · released to consignee',
  OFLD: 'Offloaded · removed from planned flight',
  CCA: 'Correction Advice · AWB data corrected (CCA issued)',
  CAN: 'Cancelled',
}

const TRANSITIONS: Record<ShipmentStatus, ShipmentStatus[]> = {
  BKD: ['FOH', 'RCS'], // cargo may arrive pre-cleared -> straight to RCS
  FOH: ['RCS'],
  RCS: ['MAN', 'OFLD'],
  MAN: ['DEP', 'OFLD'],
  DEP: ['ARR', 'OFLD'], // offload after departure = transfer/transit
  ARR: ['RCF'],
  RCF: ['NFD', 'DLV'], // direct pickup possible without prior notification
  NFD: ['DLV'],
  DLV: [],
  OFLD: ['MAN', 'RCS'], // re-manifest on a new flight
  CCA: [],
  CAN: [],
}

/** Terminal statuses: no further transitions allowed. */
export const TERMINAL_STATUSES: ShipmentStatus[] = ['DLV', 'CCA', 'CAN']

export function canTransition(from: ShipmentStatus, to: ShipmentStatus): boolean {
  return TRANSITIONS[from]?.includes(to) ?? false
}

export function nextStatuses(from: ShipmentStatus): ShipmentStatus[] {
  return TRANSITIONS[from] ?? []
}

export function isTerminal(status: ShipmentStatus): boolean {
  return TERMINAL_STATUSES.includes(status)
}

/** Progress percentage for UI timelines (0-100). */
export function statusProgress(status: ShipmentStatus): number {
  const order: Partial<Record<ShipmentStatus, number>> = {
    BKD: 10, FOH: 25, RCS: 40, MAN: 50, DEP: 62, ARR: 74, RCF: 86, NFD: 93, DLV: 100,
  }
  return order[status] ?? (status === 'OFLD' ? 40 : status === 'CAN' ? 0 : 0)
}

export function isValidStatus(s: string): s is ShipmentStatus {
  return (SHIPMENT_STATUSES as readonly string[]).includes(s)
}
