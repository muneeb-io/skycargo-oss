// ============================================================
// IATA GROUND OPERATIONS MANUAL (IGOM) REFERENCE
// Extracted from the operator-uploaded IGOM Edition 12
// (effective 01 Apr 2023 - 31 Mar 2024) and reconciled against
// the CURRENT standard (IGOM 14th edition, 2026; 15th edition
// effective 2027 announced by IATA).
//
// The turnaround phase structure below follows IGOM Chapter 4
// (Aircraft Turnaround) and Chapter 5 (Load Control) section
// numbering of the uploaded edition. Procedure detail is
// edition-stable across Ed 12-14; section numbers are kept so
// handlers can cite the manual page during audits.
// ============================================================

export interface IgomTurnaroundPhase {
  /** FMC board phase key (matches FlightMovementControl stage labels) */
  key: string
  /** IGOM section reference in the uploaded Ed 12 */
  igomRef: string
  title: string
  /** What ground staff must confirm before this phase completes */
  checks: string[]
}

/**
 * IGOM Ch 4 turnaround sequence mapped onto the ACMS flight
 * movement stages. FMC uses this to render the ground-phase
 * checklist on flight detail and to validate stage transitions
 * (a stage cannot complete while any check of the previous
 * phase is open).
 */
export const IGOM_TURNAROUND_PHASES: IgomTurnaroundPhase[] = [
  {
    key: 'ARRIVAL',
    igomRef: 'IGOM 4.1',
    title: 'Aircraft Arrival',
    checks: [
      'Marshalling per approved hand signals (IGOM 3.4)',
      'Stand safety: cones, chocks on arrival (IGOM 4.2)',
      'AVOID/CAUTION/DANGER zones respected (IGOM 3.1.3)',
    ],
  },
  {
    key: 'UNLOAD',
    igomRef: 'IGOM 4.5.1',
    title: 'Unloading per LDM/CPM/OIR',
    checks: [
      'Unload against incoming LDM/CPM/OIR message',
      'Supervised loading/unloading in progress (IGOM 4.5.1.1)',
      'Discrepancies reported to load control immediately',
    ],
  },
  {
    key: 'LOAD',
    igomRef: 'IGOM 4.5 / 5.4.1.2',
    title: 'Loading per LIR',
    checks: [
      'Load exactly per Loading Instruction Report (LIR)',
      'ULD position/sill latches verified (IGOM 4.4.3)',
      'Load restraint + door protection nets fitted',
      'Mass & balance data to load control before doors close',
    ],
  },
  {
    key: 'DEPARTURE',
    igomRef: 'IGOM 4.6',
    title: 'Aircraft Departure',
    checks: [
      'Cargo hold access doors closed + lock indicators engaged (IGOM 4.4.3.3)',
      'Pre-departure walkaround completed (IGOM 4.6.3.1)',
      'Chocks removed only on flight-crew signal (IGOM 3.4.4.13)',
    ],
  },
]

/**
 * ICAO phonetic alphabet + number pronunciation (IGOM Annex C).
 * Used for radio/telephony readback of AWB numbers, flight
 * numbers and registrations across ramp and ops screens.
 */
export const ICAO_PHONETIC_ALPHABET: Record<string, string> = {
  A: 'ALFA', B: 'BRAVO', C: 'CHARLIE', D: 'DELTA', E: 'ECHO', F: 'FOXTROT',
  G: 'GOLF', H: 'HOTEL', I: 'INDIA', J: 'JULIETT', K: 'KILO', L: 'LIMA',
  M: 'MIKE', N: 'NOVEMBER', O: 'OSCAR', P: 'PAPA', Q: 'QUEBEC', R: 'ROMEO',
  S: 'SIERRA', T: 'TANGO', U: 'UNIFORM', V: 'VICTOR', W: 'WHISKEY',
  X: 'XRAY', Y: 'YANKEE', Z: 'ZULU',
}

export const ICAO_NUMBER_PRONUNCIATION: Record<string, string> = {
  '0': 'ZE-RO', '1': 'WUN', '2': 'TOO', '3': 'TREE', '4': 'FOW-ER',
  '5': 'FIFE', '6': 'SIX', '7': 'SEV-EN', '8': 'AIT', '9': 'NIN-ER',
}

/** Spell a station/AWB token phonetically for readback (letters+digits). */
export function phoneticReadback(token: string): string {
  return token
    .toUpperCase()
    .split('')
    .map((ch) => ICAO_PHONETIC_ALPHABET[ch] ?? ICAO_NUMBER_PRONUNCIATION[ch] ?? ch)
    .join(' ')
}

/**
 * Load-control message references cited by IGOM Ch 4/5 · the ACMS
 * manifest + movement modules speak the same vocabulary.
 */
export const IGOM_LOAD_CONTROL_MESSAGES: Array<{ code: string; title: string; acmsUse: string }> = [
  { code: 'LIR', title: 'Loading Instruction Report', acmsUse: 'Flight build-up plan / ULD assignment sheet' },
  { code: 'LDM', title: 'Load Distribution Message', acmsUse: 'Manifest close-out (downline distribution)' },
  { code: 'CPM', title: 'Cargo Position Message', acmsUse: 'ULD position confirmation after load' },
  { code: 'OIR', title: 'Offload/Reclassify Message', acmsUse: 'Irregularity offload handling' },
]
