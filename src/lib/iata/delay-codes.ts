// ============================================================
// IATA STANDARD DELAY CODES · AHM 744 (Airport Handling Manual)
//
// Aligned with the CURRENT AHM 744 standard set (cross-checked
// against IATA AHM 730/744 references, the EU CODA delay-code
// digest and current public standard lists) AND reconciled
// against the operator's uploaded summary wall chart
// (upload/iata-delay-codes-summary-sheet_compress.pdf, Aug 2009).
//
// RECONCILIATION NOTES (uploaded sheet → current standard):
//   18: sheet printed "PD" · standard is PB (baggage processing)
//   24: sheet printed "CL" · standard is CI (inadequate packing)
//   26: CU (late preparation in warehouse) — absent on sheet
//   19: PW (reduced mobility) · 48: TV (cabin configuration) ·
//   58: EO (other computer systems) — added since the sheet
//   97: sheet printed "M" · standard is MI (industrial action
//       within own airline)
//   74: reserved — not assigned in the current standard
//   00-05, 07, 08: airline-internal use, never transmitted in
//       MVT DL elements
//
// AHM 780 CONVENTION (important for movement messages):
//   Only the NUMERIC two-character codes go into the DL and EDL
//   elements (e.g. "DL31/62/0005/0015"). The ALPHANUMERIC 3-char
//   sub-codes go into the DLA element (e.g. "DLA31C/62A//").
// ============================================================

export interface DelayCode {
  /** Standard numeric 2-digit code (AHM 744 primary key, used in MVT DL/EDL) */
  code: string
  /** Standard alphanumeric code (AHM 744 alias, used in DLA sub-codes) */
  alpha: string
  /** Category group (1x passenger/baggage ... 9x reactionary/misc) */
  group: string
  /** Short title (uppercase, chart style) */
  title: string
  /** Full description (AHM 744 wording) */
  description: string
  /** True when the code may be reported/transmitted (not internal-only) */
  reportable: boolean
}

export interface DelayGroup {
  /** Group prefix, e.g. "1" for codes 11-19 */
  prefix: string
  label: string
}

export const DELAY_GROUPS: DelayGroup[] = [
  { prefix: '0', label: 'Internal airline codes' },
  { prefix: '1', label: 'Passenger and baggage' },
  { prefix: '2', label: 'Cargo and mail' },
  { prefix: '3', label: 'Aircraft and ramp handling' },
  { prefix: '4', label: 'Technical and aircraft equipment' },
  { prefix: '5', label: 'Damage to aircraft / automated equipment failure' },
  { prefix: '6', label: 'Flight operations and crewing' },
  { prefix: '7', label: 'Weather' },
  { prefix: '8', label: 'ATC restrictions and airport/government authorities' },
  { prefix: '9', label: 'Reactionary and miscellaneous' },
]

const C = (
  code: string,
  alpha: string,
  title: string,
  description: string,
  reportable = true,
): DelayCode => ({
  code,
  alpha,
  group: DELAY_GROUPS.find((g) => g.prefix === code[0])?.label ?? 'Unknown',
  title,
  description,
  reportable,
})

export const DELAY_CODES: DelayCode[] = [
  // ---- 0x internal ----
  C('06', 'OA', 'NO GATES/STAND AVAILABLE', 'No gate/stand availability due to own airline activity.'),
  C('07', 'MC', 'AIRCRAFT CONNECTION BY MAINTENANCE', 'Aircraft connection by maintenance (airline-internal planning code).', false),
  C('08', 'MT', 'AIRCRAFT CONNECTION MISCELLANEOUS', 'Aircraft connection by miscellaneous, traffic, marketing, flight operations, ground handling, cabin services etc. (airline-internal).', false),
  C('09', 'SG', 'SCHEDULED GROUND TIME', 'Scheduled ground time less than declared minimum ground time.'),

  // ---- 1x passenger and baggage ----
  C('11', 'PD', 'LATE CHECK-IN', 'Late check-in: acceptance of passengers after deadline.'),
  C('12', 'PL', 'LATE CHECK-IN', 'Late check-in: congestion in check-in area; check-in not completed by flight closure.'),
  C('13', 'PE', 'CHECK-IN ERROR', 'Check-in error: error with passenger or baggage at check-in.'),
  C('14', 'PO', 'OVERSALES', 'Oversales: booking errors; passengers not reserved at check-in.'),
  C('15', 'PH', 'BOARDING', 'Boarding: discrepancies and paging, missing checked-in passenger at gate.'),
  C('16', 'PS', 'COMMERCIAL PUBLICITY', 'Commercial publicity / passenger convenience: VIP, press, ground meals, missing personal items.'),
  C('17', 'PC', 'CATERING ORDER', 'Catering order: late or incorrect order given to supplier.'),
  C('18', 'PB', 'BAGGAGE PROCESSING', 'Baggage processing: sorting etc.; late or incorrectly sorted baggage.'),
  C('19', 'PW', 'REDUCED MOBILITY', 'Boarding/deboarding of passengers with reduced mobility (PRM).'),

  // ---- 2x cargo and mail (21-26 cargo · 27-29 mail) ----
  C('21', 'CD', 'CARGO DOCUMENTATION', 'Cargo documentation: late or incorrect documentation for booked cargo.'),
  C('22', 'CP', 'CARGO LATE POSITIONING', 'Cargo late positioning: late delivery of booked cargo to the aircraft.'),
  C('23', 'CC', 'CARGO LATE ACCEPTANCE', 'Cargo late acceptance: acceptance of cargo after deadline; repackaging and/or re-labelling of booked cargo.'),
  C('24', 'CI', 'INADEQUATE PACKING', 'Inadequate packing: cargo accepted requiring repackaging (booked load in excess of saleable weight or volume resulting in repacking and/or offload).'),
  C('25', 'CO', 'CARGO OVERSALES', 'Cargo oversales: booked load in excess of saleable load capacity (weight or volume), resulting in offload.'),
  C('26', 'CU', 'CARGO LATE PREPARATION', 'Cargo late preparation in warehouse.'),
  C('27', 'CE', 'MAIL OVERSALES/PACKING', 'Mail oversales; mail packing (incomplete and/or inaccurate documentation).'),
  C('28', 'CL', 'MAIL LATE POSITIONING', 'Mail late positioning: late delivery of mail to the aircraft.'),
  C('29', 'CA', 'MAIL LATE ACCEPTANCE', 'Mail late acceptance: acceptance of mail after deadline.'),

  // ---- 3x aircraft and ramp handling ----
  C('31', 'GD', 'AIRCRAFT DOCUMENTATION', 'Aircraft documentation late or inaccurate: weight and balance (loadsheet), general declaration, passenger manifest etc.'),
  C('32', 'GL', 'LOADING/UNLOADING', 'Loading/unloading: bulky or special load, cabin load, lack of loading staff.'),
  C('33', 'GE', 'LOADING EQUIPMENT', 'Loading equipment: lack of or breakdown (e.g. container/pallet loader), lack of staff.'),
  C('34', 'GS', 'SERVICING EQUIPMENT', 'Servicing equipment: lack of or breakdown, lack of staff (e.g. steps).'),
  C('35', 'GC', 'AIRCRAFT CLEANING', 'Aircraft cleaning: late completion.'),
  C('36', 'GF', 'FUELLING/DEFUELLING', 'Fuelling/defuelling: fuel supplier, late completion or fuel/payload alteration.'),
  C('37', 'GB', 'CATERING', 'Catering: late delivery or loading.'),
  C('38', 'GU', 'ULD', 'ULD: containers/pallets lack of or breakdown.'),
  C('39', 'GT', 'TECHNICAL EQUIPMENT', 'Technical equipment: lack of or breakdown, lack of operating staff (includes GPU, air start, pushback tug, de-icing).'),

  // ---- 4x technical and aircraft equipment ----
  C('41', 'TD', 'TECHNICAL DEFECTS', 'Aircraft defects including items covered by MEL.'),
  C('42', 'TM', 'SCHEDULED MAINTENANCE', 'Scheduled maintenance: late release from maintenance.'),
  C('43', 'TN', 'NON-SCHEDULED MAINTENANCE', 'Non-scheduled maintenance: special checks and/or additional works beyond normal maintenance schedule.'),
  C('44', 'TS', 'SPARES AND MAINTENANCE', 'Spares and maintenance equipment: lack of spares and/or breakdown of specialist equipment required for defect rectification.'),
  C('45', 'TA', 'AOG SPARES', 'AOG spares: awaiting aircraft-on-ground spares to be carried to another station.'),
  C('46', 'TC', 'AIRCRAFT CHANGE', 'Aircraft change for technical reasons.'),
  C('47', 'TL', 'STANDBY AIRCRAFT', 'Standby aircraft: lack of planned standby aircraft for technical reasons.'),
  C('48', 'TV', 'CABIN CONFIGURATION', 'Scheduled cabin configuration and version adjustment.'),

  // ---- 5x damage to aircraft / automated equipment failure ----
  C('51', 'DF', 'DAMAGE DURING FLIGHT', 'Damage during flight operations: bird or lightning strike, turbulence, heavy or overweight landing.'),
  C('52', 'DG', 'DAMAGE DURING GROUND OPS', 'Damage during ground operations: collisions (other than during taxiing), loading/offloading damage, contamination, towing, extreme weather conditions.'),
  C('55', 'ED', 'DEPARTURE CONTROL SYSTEM', 'Automated equipment failure: departure control system — check-in, weight and balance (load control), computer system error, baggage sorting, gate-reader error or problems.'),
  C('56', 'EC', 'CARGO PREPARATION SYSTEM', 'Automated equipment failure: cargo preparation/documentation system.'),
  C('57', 'EF', 'FLIGHT PLANS SYSTEM', 'Automated equipment failure: flight plans system.'),
  C('58', 'EO', 'OTHER COMPUTER SYSTEMS', 'Automated equipment failure: other computer systems.'),

  // ---- 6x flight operations and crewing ----
  C('61', 'FP', 'FLIGHT PLAN', 'Flight plan: late completion or change of flight documentation.'),
  C('62', 'FF', 'OPERATIONAL REQUIREMENT', 'Operational requirements: fuel, load alteration.'),
  C('63', 'FT', 'LATE CREW BOARDING', 'Late crew boarding or departure procedures.'),
  C('64', 'FS', 'FLIGHT DECK CREW SHORTAGE', 'Flight deck crew shortage: crew rest etc.'),
  C('65', 'FR', 'FLIGHT DECK CREW REQUEST', 'Flight deck crew special request or error not within operational requirements.'),
  C('66', 'FL', 'LATE CABIN CREW', 'Late cabin crew boarding or departure procedures.'),
  C('67', 'FC', 'CABIN CREW SHORTAGE', 'Cabin crew shortage.'),
  C('68', 'FA', 'CABIN CREW REQUEST/ERROR', 'Cabin crew error or special request.'),
  C('69', 'FB', 'SECURITY CHECK', 'Captain request for security check, extraordinary.'),

  // ---- 7x weather ----
  C('71', 'WO', 'WEATHER AT DEPARTURE STATION', 'Weather below operating limits at departure station.'),
  C('72', 'WT', 'WEATHER AT DESTINATION', 'Weather below operating limits at destination station.'),
  C('73', 'WR', 'WEATHER EN-ROUTE/ALTERNATE', 'Weather below operating limits en-route or at alternate.'),
  // 74 reserved — not assigned in the current standard set
  C('75', 'WI', 'DE-ICING OF AIRCRAFT', 'De-icing of aircraft: removal of ice/snow, frost prevention.'),
  C('76', 'WS', 'REMOVAL OF SNOW/ICE/SAND', 'Removal of snow, ice, water and sand from airport/runway (excluding equipment).'),
  C('77', 'WG', 'GROUND HANDLING IN WEATHER', 'Ground handling impaired by adverse weather conditions (heavy winds, heavy rain, blizzards, monsoons etc.).'),

  // ---- 8x ATC restrictions and airport/government authorities ----
  C('81', 'AT', 'ATFM ATC DEMAND/CAPACITY', 'ATFM due to ATC en-route demand/capacity (reduced capacity caused by industrial action or equipment failure excluded — see 82).'),
  C('82', 'AX', 'ATFM ATC STAFF/EQUIPMENT', 'ATFM due to ATC staff shortage or equipment failure en-route.'),
  C('83', 'AE', 'ATFM DESTINATION RESTRICTION', 'ATFM due to destination airport restrictions (political unrest, industrial action, staff shortage, noise abatement, night curfew, special flights).'),
  C('84', 'AW', 'ATFM DESTINATION WEATHER', 'ATFM due to weather at destination.'),
  C('85', 'AS', 'MANDATORY SECURITY', 'Mandatory security: passengers, baggage, crew etc.'),
  C('86', 'AG', 'IMMIGRATION/CUSTOMS/HEALTH', 'Immigration, customs, health: passengers, baggage, crew etc.'),
  C('87', 'AF', 'AIRPORT FACILITIES', 'Airport facilities: parking stands, ramp congestion, lighting, buildings, gate limitations etc.'),
  C('88', 'AD', 'RESTRICTIONS AT DESTINATION', 'Restrictions at airport of destination: airport/runway closed due to obstruction, industrial action, staff shortage, political unrest, noise abatement, night curfew, special flights.'),
  C('89', 'AM', 'RESTRICTIONS AT DEPARTURE', 'Restrictions at airport of departure: airport/runway closed due to obstruction, industrial action, staff shortage, political unrest, noise abatement, night curfew, special flights, start-up and pushback etc.'),

  // ---- 9x reactionary and miscellaneous ----
  C('91', 'RL', 'LOAD CONNECTION', 'Passenger or load connection: awaiting load or passengers from another flight; protection of stranded passengers onto a new flight.'),
  C('92', 'RT', 'THROUGH CHECK-IN ERROR', 'Through check-in error: passenger and baggage (originating station).'),
  C('93', 'RA', 'AIRCRAFT ROTATION', 'Aircraft rotation: late arrival of aircraft from another flight or previous sector.'),
  C('94', 'RS', 'CABIN CREW ROTATION', 'Cabin crew rotation: awaiting cabin crew from another flight.'),
  C('95', 'RC', 'CREW ROTATION', 'Crew rotation: awaiting crew from another flight (flight deck or entire crew).'),
  C('96', 'RO', 'OPERATIONS CONTROL', 'Operations control: rerouting, diversion, consolidation, aircraft change for reasons other than technical.'),
  C('97', 'MI', 'INDUSTRIAL ACTION WITHIN AIRLINE', 'Industrial action within own airline (excludes ATC/ATS).'),
  C('98', 'MO', 'INDUSTRIAL ACTION OUTSIDE AIRLINE', 'Industrial action outside own airline (excludes ATS).'),
  C('99', 'MX', 'MISCELLANEOUS', 'Miscellaneous: no suitable code; explain reason(s) in plain text (MVT SI element).'),
]

// 74 is reserved in the current standard · recorded for completeness so the
// catalogue shows every conceivable 1x-9x slot and validation can reject it.
export const RESERVED_CODES: string[] = ['74']

const byNumeric = new Map(DELAY_CODES.map((c) => [c.code, c]))
const byAlpha = new Map(DELAY_CODES.map((c) => [c.alpha, c]))

/** Lookup by numeric 2-digit code ("31") · case-insensitive. */
export function delayCodeByNumeric(code: string): DelayCode | undefined {
  return byNumeric.get(code.trim().toUpperCase())
}

/** Lookup by alphanumeric code ("GD") · case-insensitive. */
export function delayCodeByAlpha(alpha: string): DelayCode | undefined {
  return byAlpha.get(alpha.trim().toUpperCase())
}

/** Grouped view for pickers/reference screens. */
export function delayCodesGrouped(): { group: string; codes: DelayCode[] }[] {
  return DELAY_GROUPS.map((g) => ({
    group: g.label,
    codes: DELAY_CODES.filter((c) => c.code.startsWith(g.prefix)),
  })).filter((g) => g.codes.length > 0)
}

/** True when the code is a valid, currently assigned AHM 744 delay code. */
export function isValidDelayCode(code: string): boolean {
  const v = code.trim().toUpperCase()
  return byNumeric.has(v) || byAlpha.has(v)
}

/**
 * Validate a DL element payload ("72/0120" → code 72 for 1h20m).
 * Returns the normalized { code, alpha, minutes } or an error string.
 */
export function resolveDelayCode(raw: string): { code: string; alpha: string; minutes?: number } | { error: string } {
  const v = raw.trim().toUpperCase()
  const m = /^(\d{2}|[A-Z]{2})(?:\/(\d{4}))?$/.exec(v)
  if (!m) return { error: `Invalid delay code format "${raw}" — expected mm[/ffff]` }
  const [, cd, dur] = m
  const dc = byNumeric.get(cd) ?? byAlpha.get(cd)
  if (!dc) {
    if (RESERVED_CODES.includes(cd)) return { error: `Delay code ${cd} is reserved — not assigned in the current standard` }
    return { error: `Unknown delay code "${cd}" — not in the AHM 744 standard set` }
  }
  if (!dc.reportable) return { error: `Delay code ${dc.code} (${dc.alpha}) is airline-internal and must not be transmitted` }
  let minutes: number | undefined
  if (dur) {
    const h = Number(dur.slice(0, 2))
    const mm = Number(dur.slice(2))
    if (Number.isNaN(h) || Number.isNaN(mm) || mm > 59) return { error: `Invalid duration "${dur}" — expected HHMM` }
    minutes = h * 60 + mm
  }
  return { code: dc.code, alpha: dc.alpha, minutes }
}
