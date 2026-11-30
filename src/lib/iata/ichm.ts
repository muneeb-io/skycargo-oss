// ============================================================
// IATA CARGO HANDLING MANUAL (ICHM) · PROCESS CHAIN ALIGNMENT
// Extracted from the operator-uploaded ICHM sample (TOC +
// process chapters). The full manual is to be uploaded later
// (operator: "IATA cargo handling manual bad main upload krun
// ga"); this file carries the 19-chapter process chain so every
// ACMS module is traceable to its ICHM process step. The chain
// is edition-stable (fw covers e-AWB / UPID / milestone models
// introduced with CXML/CIMP modernisation) and will be
// reconciled page-by-page when the full manual arrives.
//
// Milestone vocabulary: ICHM chapters emit CargoXML/CIMP
// statuses (FWB, FHL, FFM, ...) — the same pipeline the ACMS
// EDI module implements (C-IMP/FWB/FHL/FSU/FFR).
// ============================================================

export interface IchmChapter {
  chapter: number
  title: string
  /** ACMS modules implementing this chain step */
  acmsModules: string[]
  /** CargoXML / CIMP messages emitted at this step */
  edi: string[]
}

export const ICHM_PROCESS_CHAIN: IchmChapter[] = [
  { chapter: 1, title: 'Book & Plan Shipments', acmsModules: ['Booking', 'Rates (Pricing)', 'Flights'], edi: ['FFR'] },
  { chapter: 2, title: 'Pick-up from the Shipper', acmsModules: ['Booking (pick-up task)', 'UPID labelling'], edi: [''] },
  { chapter: 3, title: 'Receive Freight at Forwarder Branch Facility', acmsModules: ['Booking intake', 'Security status check'], edi: [''] },
  { chapter: 4, title: 'Transfer to Forwarder Hub', acmsModules: ['Pickup/truck manifest'], edi: [''] },
  { chapter: 5, title: 'Prepare Export Shipments', acmsModules: ['Acceptance', 'Shipment record'], edi: [''] },
  { chapter: 6, title: 'Transfer Shipment to the Carrier Domain', acmsModules: ['Acceptance (carrier handover)'], edi: ['FWB', 'FHL'] },
  { chapter: 7, title: 'Receive Shipments into the Carrier Domain', acmsModules: ['Acceptance', 'AWB Verification'], edi: ['FVR (FWB verification on discrepancy)'] },
  { chapter: 8, title: 'Accept Shipments as Ready for Carriage', acmsModules: ['Acceptance (RC checks)', 'Screening (X-ray/ETD/physical/sniffer)'], edi: ['FSU ready-for-carriage status'] },
  { chapter: 9, title: 'Prepare Cargo for Transport', acmsModules: ['Flight build-up', 'ULD assignment', 'Aircraft profile'], edi: ['FSU build-up status'] },
  { chapter: 10, title: 'Send Shipments to the Flight', acmsModules: ['Load plan', 'Manifest', 'Flight check-in'], edi: ['FFM', 'FSU-DEP'] },
  { chapter: 11, title: 'Distribute Information', acmsModules: ['EDI downline', 'Notifications'], edi: ['FFM distribution to downline stations'] },
  { chapter: 12, title: 'Unload and Dispatch Shipment to Warehouse', acmsModules: ['Arrival', 'Breakdown'], edi: ['FSU-RCF (received from flight)'] },
  { chapter: 13, title: 'Check-in Shipments', acmsModules: ['Import warehouse check-in'], edi: ['FSU-RCF'] },
  { chapter: 14, title: 'Arrive Shipments', acmsModules: ['Arrival (NFD notify)', 'Import AWB'], edi: ['FSU-NFD (not found irregularity)'] },
  { chapter: 15, title: 'Handover the Freight to the Forwarder', acmsModules: ['Delivery', 'Customs release'], edi: ['FSU-DLV'] },
  { chapter: 16, title: 'Arrive Shipment at Forwarder Hub', acmsModules: ['Forwarder hub ops (out of carrier scope)'], edi: [''] },
  { chapter: 17, title: 'Transfer Shipment to Forwarder Branch Facility', acmsModules: ['Forwarder branch ops (out of carrier scope)'], edi: [''] },
  { chapter: 18, title: 'Load Truck and Produce Run Sheet', acmsModules: ['Delivery run sheet'], edi: [''] },
  { chapter: 19, title: 'Deliver, Obtain POD and Conclude Cycle', acmsModules: ['Delivery (POD capture)'], edi: ['FSU-DLV + POD data'] },
]

/**
 * Standard labels required on packages (ICHM 2.1, Table 2.1.A).
 * Acceptance screens validate label presence for the matching
 * special-handling code.
 */
export const ICHM_STANDARD_LABELS: Array<{ label: string; whenRequired: string; spec: string }> = [
  { label: 'Cargo Identification Label', whenRequired: 'Every package', spec: 'IATA Resolution 606 / TACT Rules 2.3.4' },
  { label: 'Package Orientation (This Way Up)', whenRequired: 'Directional packages', spec: 'Red or black on contrasting background' },
  { label: 'Perishable Cargo', whenRequired: 'PER shipments (fish, meat, fruits, flowers)', spec: 'IATA Perishable Cargo Regulations' },
  { label: 'Time and Temperature Sensitive Healthcare Products', whenRequired: 'Pharma / healthcare shipments', spec: 'Thermometer + clock symbol' },
  { label: 'Fragile', whenRequired: 'Fragile items', spec: 'Red glass symbol' },
  { label: 'Live Animals', whenRequired: 'AVI shipments', spec: 'IATA Live Animals Regulations' },
  { label: 'Dangerous Goods Hazard and Handling', whenRequired: 'DGR shipments', spec: 'IATA Dangerous Goods Regulations' },
]

/**
 * ICHM Appendix D · Cargo SLA (per AHM 803): the three accepted
 * performance-measurement methods. CRA/service-billing modules
 * can group SLA reporting by these categories.
 */
export const ICHM_SLA_MEASUREMENT_METHODS = [
  { method: 'Specific Measurements', detail: 'Daily flight statistics, flight reports, monitoring systems; continuous or sampled' },
  { method: 'Carrier Feedback', detail: 'Cargo surveys, complaints, compliments provided by the carrier' },
  { method: 'Random Sampling', detail: 'Agreed percentage of handled flights selected at random' },
]

/** Map an ACMS module name to its ICHM chain chapters (for help/audit views). */
export function ichmChaptersForModule(module: string): IchmChapter[] {
  const m = module.toLowerCase()
  return ICHM_PROCESS_CHAIN.filter(
    (c) => c.acmsModules.some((x) => x.toLowerCase().includes(m)) || m.includes(c.title.toLowerCase()),
  )
}
