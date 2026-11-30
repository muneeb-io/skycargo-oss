// ============================================================
// IN-APP HELP CONTENT · every screen documented
//
// For each module:
//   purpose · what this screen is FOR ("is say kia hota hy")
//   flow    · the operational sequence, step by step ("flow bhi batao")
//   fields  · what belongs in each input and the format ("kasay likhty hain")
//   tips    · conventions, shortcuts, common pitfalls
// Rendered by the HelpDialog on every screen (?) + F1.
// ============================================================

export interface HelpField {
  name: string
  guidance: string
}

export interface HelpTopic {
  moduleId: string
  title: string
  purpose: string
  flow: Array<{ step: string; text: string }>
  fields: HelpField[]
  tips: string[]
}

export const HELP_CONTENT: Record<string, HelpTopic> = {
  dashboard: {
    moduleId: 'dashboard',
    title: 'Operations Dashboard',
    purpose: 'The control tower in one glance: today\u2019s shipment volume, revenue booked, flight load status, alert queues (low AWB stock, embargoes, discrepancies) and every KPI the station manager needs before the morning meeting. All cards refresh live \u2014 no manual reload needed.',
    flow: [
      { step: '1', text: 'Skim the four KPI cards (Shipments, Revenue, Flights, Alerts) \u2014 they summarise the last 7 rolling days.' },
      { step: '2', text: 'Check the Status Pipeline bar: a bulge at RCS/MAN means the warehouse is behind on build-up.' },
      { step: '3', text: 'Review "Needs attention": every item links straight to the record (click to jump).' },
      { step: '4', text: 'Use the top-right station selector to view figures for your own station only.' },
    ],
    fields: [
      { name: 'Shipments (KPI)', guidance: 'Count of AWBs created in the period \u2014 not pieces; pieces show on hover.' },
      { name: 'Revenue (KPI)', guidance: 'Sum of AWB total charges in USD, VAT excluded; CCA corrections included.' },
      { name: 'Alerts card', guidance: 'Low AWB stock (<25 serials), open discrepancies, PLACI holds, expired embargoes.' },
    ],
    tips: [
      'Click any KPI card to drill into the matching module.',
      'The dashboard polls every 30s; hit the refresh icon for instant data.',
    ],
  },
  tracking: {
    moduleId: 'tracking',
    title: 'Live Tracking Board',
    purpose: 'Real-time shipment tracking fed by the socket.io tracking service: every FSU status event (BKD\u2192FOH\u2192RCS\u2192MAN\u2192DEP\u2192ARR\u2192DLV) appears here the moment a station posts it, plus customs/PLACI alert badges for filings that received a HOLD decision.',
    flow: [
      { step: '1', text: 'Type an AWB number (e.g. 555-12345675) or fragments of the consignee name into the search box.' },
      { step: '2', text: 'Open a shipment row to see the full event timeline with stations and timestamps.' },
      { step: '3', text: 'Watch the live column: rows pulse green when a new event arrives via websocket \u2014 no refresh needed.' },
      { step: '4', text: 'Filter by status chip (e.g. only DEP) to monitor departures during the evening wave.' },
    ],
    fields: [
      { name: 'AWB search', guidance: 'Full 11-digit number 555-12345675, or just the last 4 digits of the serial; spaces/dash optional.' },
      { name: 'Status chips', guidance: 'IATA C-IMP FSU codes: BKD booked, FOH fellow-on-hand (warehouse), RCS ready for carriage, MAN manifested, DEP departed, ARR arrived, DLV delivered.' },
      { name: 'Customs badge', guidance: 'Red = a PLACI program (ICS2-EU / PACT-CA / PLACI-GB / PLACI-UAE) returned HOLD \u2014 do not load; amber = screening pending.' },
    ],
    tips: [
      'Guests (no login) can track too \u2014 this is the only public screen.',
      'Copy the share-link from the detail drawer to send live status to the agent.',
    ],
  },
  bookings: {
    moduleId: 'bookings',
    title: 'Bookings & Reservations',
    purpose: 'Reserve capacity before the AWB exists. Agents request space on a flight; the airline confirms, quotes a rate through the rating engine, and later issues the AWB from the confirmed booking. Capacity, embargo and allotment rules are enforced automatically.',
    flow: [
      { step: '1', text: 'Click "New Booking" \u2014 fill route (origin/destination 3-letter codes), pieces, weight, volume and commodity.' },
      { step: '2', text: 'Optionally assign a flight; the system checks capacity (weight + volume) and rejects overbooking with the exact remaining space in the error.' },
      { step: '3', text: 'Submit: booking starts as PENDING with a unique BKG-YYYY-##### reference.' },
      { step: '4', text: 'Airline staff clicks "Confirm" \u2014 the rating engine quotes the charge (M/N/Q, rating-up applied automatically) and a confirmation email is queued to the agent.' },
      { step: '5', text: 'On the confirmed booking, click "Issue AWB" \u2014 the AWB consumes the next serial from stock and an FWB message flies out.' },
      { step: '6', text: 'Wrong booking? "Cancel" releases the reserved capacity instantly.' },
    ],
    fields: [
      { name: 'Origin / Destination', guidance: 'Exactly 3 uppercase IATA airport codes, e.g. LHE, DXB, JED. Type the code \u2014 the airport name shows beside it.' },
      { name: 'Pieces', guidance: 'Whole number of packages (1\u2013100000). One piece = one physical unit; do not split a pallet into fake pieces.' },
      { name: 'Gross weight (kg)', guidance: 'Actual scale weight in kilograms, decimals allowed (e.g. 480.5). Volumetric weight is computed as volume(m\u00b3)\u00d7167 automatically.' },
      { name: 'Volume (m\u00b3)', guidance: 'Cubic metres of the total tender, e.g. 2.4. Chargeable weight = max(gross, volumetric).' },
      { name: 'Commodity', guidance: 'IATA commodity code: GEN general, PER perishable, VAL valuable, DGR dangerous, HEA heavy, AVI live animals, PHI pharma.' },
      { name: 'Special handling', guidance: 'Comma-separated SSR codes (e.g. PER,ICE). CAO (cargo aircraft only) restricts to freighter flights.' },
      { name: 'Payment terms', guidance: 'PREPAID = shipper pays at origin; COLLECT = consignee pays at destination (shows as CACC/PPCC on the AWB).' },
    ],
    tips: [
      'Agents only see and edit their own bookings (tenant isolation).',
      'A booking must be CONFIRMED before an AWB can be issued from it.',
      'Template bookings: tick "recurring" to save the form as a template for daily lanes.',
    ],
  },
  awb: {
    moduleId: 'awb',
    title: 'AWB & Documentation',
    purpose: 'The air waybill is the contract of carriage. Here you issue AWBs (with the IATA mod-7 check digit verified), edit their details under a single-editor lock, raise CCAs when charges change, attach house AWBs for consolidations, and follow every FSU event in the document history.',
    flow: [
      { step: '1', text: 'Issue from a confirmed booking (recommended \u2014 data flows in automatically) or issue directly for walk-in cargo.' },
      { step: '2', text: 'The next serial is drawn from AWB stock; the 11th digit (check digit = serial mod 7) is computed server-side and cannot be forged.' },
      { step: '3', text: 'To edit, open an AWB and click "Edit" \u2014 the record is now LOCKED for you (green banner). A colleague opening it sees "locked by you-name · station" and gets read-only.' },
      { step: '4', text: 'Save your edits. If weight/volume/value changed, charges re-rate automatically and a CCA flag is raised for billing.' },
      { step: '5', text: 'Close the editor (or just close the tab) \u2014 the lock releases immediately via heartbeat shutdown; crashes self-heal after 90s.' },
      { step: '6', text: 'Consolidations: add house AWBs on the master with pieces/weights per house; FHL message goes out automatically.' },
    ],
    fields: [
      { name: 'AWB number', guidance: '3-digit airline prefix + 7-digit serial + 1 check digit, e.g. 555-12345675. Check digit = last 7 digits mod 7 (1234567 mod 7 = 5).' },
      { name: 'Shipper / Consignee name', guidance: 'Legal company name as it should appear on customs docs (max 200 chars), e.g. "Al-Noor Cargo Services".' },
      { name: 'Shipper / Consignee address', guidance: 'Full street address incl. city and country \u2014 customs rejects PO-box-only addresses in most PLACI programs.' },
      { name: 'Handling information (box 10/11)', guidance: 'Free text for markers: "KEEP UPRIGHT", "SECURITY: known consignor CC-1234", temperature range for pharma.' },
      { name: 'Declared value for carriage', guidance: 'USD amount; 0 means NVD (no value declared). Above ~USD 20/kg liability needs valuation charge 0.50 per 100 USD or fraction.' },
      { name: 'Insurance (box 22)', guidance: 'Carrier insurance value in USD, or 0 = NIL if the shipper declines.' },
    ],
    tips: [
      'The lock is per-user AND per-record: you can edit AWB-A while a colleague edits AWB-B.',
      'An admin can force-release a stale lock from Admin \u2192 Active Locks.',
      'CCA count > 0 tells billing to reconcile against the CCA history before settlement.',
      'Every edit is written to the audit trail (who, when, which fields).',
    ],
  },
  stock: {
    moduleId: 'stock',
    title: 'AWB Stock Allocation',
    purpose: 'Controls the airline\u2019s most precious stationery: AWB document stock. Register printed ranges received from IATA, allocate blocks to agents or stations, watch utilization bars, and act on low-stock alerts BEFORE an agent runs dry mid-booking.',
    flow: [
      { step: '1', text: 'Register a newly received block: enter the 3-digit prefix and the 7-digit start/end serials exactly as printed.' },
      { step: '2', text: 'The system validates the block (7 digits, span \u2264 100,000, no overlap with existing ranges) and adds it as IN_STOCK.' },
      { step: '3', text: 'Click "Allocate" on a row to hand the block to an agent (AG-xxxx code) or a station (3-letter IATA). Allocated stock is reserved for that user in issuance priority.' },
      { step: '4', text: 'Issue AWBs as usual \u2014 utilization climbs automatically; the "next number" preview shows the exact document the block will print next.' },
      { step: '5', text: 'When remaining serials hit the threshold (25), the row turns amber and the dashboard alert card counts it.' },
      { step: '6', text: 'Block damaged/missing in audit? "Mark Lost" removes it from issuance permanently (audit-logged). "Release" returns it to the central pool.' },
    ],
    fields: [
      { name: 'Prefix', guidance: 'Exactly 3 digits \u2014 the airline\u2019s IATA cargo accounting prefix (SQX uses 555).' },
      { name: 'Range start / end', guidance: 'Exactly 7 digits each, as printed on the stock, e.g. 3000000 to 3000099. Start \u2264 end.' },
      { name: 'Assignee', guidance: 'Either an agent code (AG-7842 \u2014 pick from the list) or a station IATA code (LHE, KHI, DXB). Leave empty to keep in the central pool.' },
      { name: 'Utilization %', guidance: 'Issued serials \u00f7 block size. 100% + status EXHAUSTED means the block is spent; register a new one.' },
    ],
    tips: [
      'One range can never overlap another \u2014 the API rejects duplicates with 409.',
      'Issuance always takes the OLDEST usable block first (FIFO), unless the caller has an allocated block.',
      'Lost blocks show red but keep their history for the IATA stock audit.',
    ],
  },
  flights: {
    moduleId: 'flights',
    title: 'Flights, SSIM & Load Control',
    purpose: 'The flight operations desk: import seasonal schedules (SSIM), manage each flight\u2019s bookings and ULD load plan, generate the NOTOC for dangerous goods and the cargo manifest. Flight edits are lock-protected just like AWBs.',
    flow: [
      { step: '1', text: 'Import SSIM in three ways: drag & drop the schedule FILE (airline "LOCAL FOR CARGO" 200-char format and standard SSM/ASM are auto-detected), fetch it from an ftp:// server, or paste a Type-2 teletype message. Every operating day of the whole season is materialized \u2014 no date restriction.' },
      { step: '2', text: 'Open a flight: confirm capacity, attach bookings (confirming a booking with a flight reserves space atomically).' },
      { step: '3', text: 'Build the load plan: assign ULDs to positions (1L, 2R, 11P...). Duplicate positions and aircraft-type mismatches are rejected.' },
      { step: '4', text: 'Check W&B warnings (payload/volume utilization) before departure.' },
      { step: '5', text: 'Generate NOTOC if dangerous goods are aboard (auto-built from DGR AWBs on the flight) and the CARGO MANIFEST for the crew.' },
      { step: '6', text: 'Advance the flight status SCHEDULED \u2192 BOARDING \u2192 DEPARTED \u2192 ARRIVED \u2192 CLOSED. Closing is final.' },
      { step: '7', text: 'Export SSIM any time: "Schedules" (planning view, one record per schedule with its full validity) or "Materialized flights" (one record per dated flight instance).' },
    ],
    fields: [
      { name: 'Flight number', guidance: 'IATA designator: 2-char carrier code + 1\u20134 digits, e.g. SQX101. Letters may follow (SQX101F = freighter).' },
      { name: 'STD / STA', guidance: 'Scheduled time of arrival/departure in the station\u2019s local time (HHMM). SSIM marks +1 for next-day arrival.' },
      { name: 'ULD position', guidance: 'Deck-side code: main deck 1P\u201343P (B77F), lower deck 1L/1R, 2L/2R... Each position holds one ULD.' },
      { name: 'Aircraft type', guidance: 'IATA code, e.g. B738 (737-800BCF), B77F (777F), A320. The ULD compatibility check uses this.' },
    ],
    tips: [
      'Editing a flight while someone else has it open returns 423 \u2014 the banner names the holder and their station.',
      'SSIM import is idempotent: re-importing the same season updates rather than duplicates.',
      'The NOTOC must be printed before doors close whenever any DGR AWB is manifested.',
    ],
  },
  aircraft: {
    moduleId: 'aircraft',
    title: 'Aircraft Profiling (Default Config)',
    purpose: 'The fleet\u2019s default load configuration desk. Before any flight is built, every aircraft type (and, where needed, each route lane of a type) gets its default capacity plan here: the planned payload, the commercial free-sale space, the FFR blocked-space allotment, the physical full-capacity ceiling, overbooking parameters, permitted ULD types and the deck/position layout. Flight build-up and the load-plan W/B check consume exactly these numbers.',
    flow: [
      { step: '1', text: 'Create a profile per aircraft type: code (77W), name (Boeing 777-300), IATA group letter (W) and category (Passenger / Cargo / Combi).' },
      { step: '2', text: 'Fill the capacity plan: Default (pre-filled planned payload), Free sale (space sold outside blocked-space deals), FFR (blocked-space allotment) and Full capacity (the physical payload/volume ceiling).' },
      { step: '3', text: 'Set overbooking percentages (weight and volume) the revenue engine may apply above the default plan.' },
      { step: '4', text: 'Tick the permitted ULD types (AKE, PMC, PAG...) \u2014 the ULD Assignment screen uses this list for compatibility.' },
      { step: '5', text: 'Map the Deck/Position layout row by row (lower deck 11P/12L..., main deck M1...), optionally with per-position weight/volume caps.' },
      { step: '6', text: 'Add a route lane (Origin + Destination) and an effective stamp when a type is budgeted differently per sector \u2014 e.g. 77W LHE-RUH vs type-wide.' },
    ],
    fields: [
      { name: 'Aircraft Type', guidance: 'IATA type code, e.g. 77W (777-300), B738, A320. Free entry \u2014 the type does not have to exist in the fleet catalogue (leased / interline equipment).' },
      { name: 'IATA code', guidance: 'The single-letter IATA equipment group letter shown next to the type, e.g. W for the 777-300.' },
      { name: 'Default / Free sale / FFR / Full capacity', guidance: 'Weights in kg, volumes in m\u00b3 with three decimals. Default 15000 kg / 80 m\u00b3, Full capacity 67440 kg / 405 m\u00b3 on a 77W passenger config.' },
      { name: 'Deck / Position', guidance: 'Row = deck (Lower/Main) + position code + permitted ULD type + optional per-position max weight/volume. Leave caps empty and the aircraft full capacity governs.' },
      { name: 'Effective from', guidance: 'Date-time from which this config version applies \u2014 the stamp shown on the profile screen (2026-09-17 17:45 style).' },
    ],
    tips: [
      'One profile per type + route lane: creating a duplicate (same type, same origin-destination) is rejected with a clear 409.',
      'Editing a profile never touches flights already created \u2014 they keep the capacity copied at creation time.',
      'Deleting a profile only affects future build-ups; flights reference the type by code and keep their history.',
      'View is open to every ops role; saving changes needs airline-staff/admin rights (the API enforces it, not just the UI).',
    ],
  },
  ops: {
    moduleId: 'ops',
    title: 'Terminal Operations (FSU Console)',
    purpose: 'The warehouse window: record physical cargo events \u2014 fellow-on-hand (FOH), ready for carriage (RCS), loaded/offloaded, arrived, noticed, delivered \u2014 and every anomaly as a discrepancy. Each posting emits a C-IMP FSU message and drives the tracking board live.',
    flow: [
      { step: '1', text: 'Search the AWB, pick it, and choose the next status from the allowed-transition list (the state machine hides invalid moves).' },
      { step: '2', text: 'Enter the station (defaults to your login station), pieces and remarks; posting writes the event + FSU message instantly.' },
      { step: '3', text: 'For anomalies (missing piece, damage, offload) open "Discrepancies": type, pieces affected, description. Ops gets an alert notification.' },
      { step: '4', text: 'On arrival (ARR/NFD) create the Delivery Order: verify consignee identity, collect warehouse charges, release pieces (full or partial).' },
      { step: '5', text: 'Delivery posts DLV \u2014 the terminal FSU status; the AWB becomes read-only for edits.' },
    ],
    fields: [
      { name: 'Station', guidance: '3-letter IATA code of the airport where the physical event happened, e.g. LHE. Must be a real station in the network.' },
      { name: 'Pieces (on event)', guidance: 'Pieces actually seen/handled in this event \u2014 differs from AWB total for partial arrivals (SPC breakdown).' },
      { name: 'Discrepancy type', guidance: 'MISSING, FOUND, DAMAGED, OVER (more than manifested), SHORT (less), OFFLOAD, MISMATCH (docs vs goods).' },
      { name: 'Delivery order', guidance: 'Released pieces cannot exceed AWB pieces; partial delivery stays open until the rest is released.' },
    ],
    tips: [
      'FSU codes follow IATA C-IMP: posting RCS also implies FOH happened earlier \u2014 the state machine enforces the order.',
      'Every status post is lock-aware: you cannot post against an AWB another user is editing.',
      'Use remarks freely \u2014 they appear on the tracking timeline for the agent.',
    ],
  },
  ulds: {
    moduleId: 'ulds',
    title: 'ULD Fleet',
    purpose: 'Unit Load Devices \u2014 the containers and pallets cargo flies in. Track where every AKE/PMC/AMA physically is, its airworthiness status, tare weights and aircraft compatibility, so build-up never puts an incompatible ULD on a 737 belly.',
    flow: [
      { step: '1', text: 'Register a ULD: type code + serial + owner (e.g. AKE12345SQX), tare weight, max gross weight and compatible aircraft types.' },
      { step: '2', text: 'Move it through its lifecycle: AVAILABLE \u2192 IN_USE (built, on a load plan) \u2192 IN_TRANSIT (flying) \u2192 AVAILABLE after teardown; MAINTENANCE/DAMAGED remove it from planning.' },
      { step: '3', text: 'On the flight load plan, an incompatible ULD is rejected with the allowed types listed in the error.' },
      { step: '4', text: 'Use the location column for station-level inventory counts at shift handover.' },
    ],
    fields: [
      { name: 'ULD code', guidance: 'IATA format: 3-letter type + serial + owner code, e.g. AKE12345SQX, PMC65432SQX.' },
      { name: 'Type', guidance: 'AKE container (LD3), PAG/PAL pallet, AMA main-deck pallet, RKN active cooler for pharma.' },
      { name: 'Tare weight (kg)', guidance: 'Empty weight of the device \u2014 counts toward payload: AKE \u2248 65, PMC \u2248 110, AMA \u2248 220.' },
      { name: 'Compatible aircraft', guidance: 'JSON array of type codes or [] for "fits everywhere". Example: ["B77F","B738"].' },
    ],
    tips: [
      'Max gross weight (content + tare) must never be exceeded \u2014 the load plan checks it.',
      'A ULD in MAINTENANCE cannot be attached to any flight; fix the status first.',
    ],
  },
  rates: {
    moduleId: 'rates',
    title: 'Rates & Pricing',
    purpose: 'The tariff engine\u2019s fuel: M (minimum charge), N (normal rate under 45 kg) and Q rate breaks (45/100/250/500/1000 kg) per lane and commodity, plus contract rates for specific agents. The quoting tool and the rating engine both read these tables \u2014 nothing is hard-coded.',
    flow: [
      { step: '1', text: 'Add/refresh the tariff: lane (origin-destination or * for all), commodity, rate type, and the rate in USD/kg (M = flat minimum in USD).' },
      { step: '2', text: 'Set the validity window \u2014 expired rates stay for history but are never applied.' },
      { step: '3', text: 'For contract rates, pick the participant; their bookings get their rate before the public tariff.' },
      { step: '4', text: 'Use "Quote" to test: enter route + weight + volume and see exactly which rate the engine picks, including rating-up (e.g. shipping 480 kg at the Q500 break because 500\u00d71.90 < 480\u00d72.10).' },
    ],
    fields: [
      { name: 'Rate type', guidance: 'M = minimum charge (flat USD for the whole shipment), N = normal per-kg (<45 kg), Q = quantity rate per kg at a weight break.' },
      { name: 'Weight break', guidance: 'For Q only: 45, 100, 250, 500 or 1000. The engine applies rating-up automatically when the higher break is cheaper.' },
      { name: 'Lane (origin/destination)', guidance: '3-letter IATA codes or * = any. Specific lanes beat wildcard lanes; commodity-specific beats GEN.' },
      { name: 'Currency', guidance: 'ISO code, default USD. All reports aggregate in the rate\u2019s own currency.' },
    ],
    tips: [
      'Rating is transparent: every AWB stores the full rating trace (applied break, rating-up decision) for audit.',
      'Only ADMIN/AIRLINE_STAFF can modify rates \u2014 tampering by other roles returns 403.',
    ],
  },
  billing: {
    moduleId: 'billing',
    title: 'Billing \u2014 CASS, Non-CASS & ICH',
    purpose: 'Three money lanes in one screen: (1) CASS billing files \u2014 the monthly settlement file for IATA CASS agents, (2) Non-CASS invoices \u2014 direct invoices for non-CASS customers, (3) ICH netting \u2014 interline balances cleared through the IATA Clearing House instead of paying each other.',
    flow: [
      { step: '1', text: 'CASS: choose the billing period (YYYY-MM) and click "Generate". Every CASS-settled AWB of that month is aggregated per agent into a CASSLink-style file (preview + totals shown).' },
      { step: '2', text: 'Mark the file SUBMITTED once uploaded to CASSLink; the agent\u2019s dispute state can be tracked afterwards.' },
      { step: '3', text: 'Non-CASS: pick period + participant \u2192 the system invoices all their AWBs with due date = +30 days; mark PAID when money lands.' },
      { step: '4', text: 'ICH: pick period + interline partner \u2192 both directions are netted (we billed them vs they billed us) into a single settlement entry; SUBMIT marks it ready for the clearing cycle.' },
    ],
    fields: [
      { name: 'Period', guidance: 'Format YYYY-MM, e.g. 2026-10. CASS periods follow the IATA billing calendar (normally the 15th to the 14th).' },
      { name: 'CASS file status', guidance: 'DRAFT (being built) \u2192 SUBMITTED (uploaded to CASSLink) \u2192 ACCEPTED / DISPUTED (agent response).' },
      { name: 'Invoice due date', guidance: 'Auto = invoice date + 30 days; overdue invoices turn red in the list.' },
      { name: 'ICH net amount', guidance: 'Positive = they owe us, negative = we owe them. Currency follows the settlement agreement (default USD).' },
    ],
    tips: [
      'CASS generation is idempotent \u2014 re-running a period rebuilds the file with any late AWBs.',
      'AWBs with ccaCount > 0 appear in the file with their corrected totals.',
      'ICH entries are per counterparty per period \u2014 duplicates are rejected.',
    ],
  },
  compliance: {
    moduleId: 'compliance',
    title: 'PLACI / ACI \u2014 Pre-load Security Filings',
    purpose: 'Lodge advance cargo information with the four pre-loading programs: ICS2-EU (EU import control system, ENS), PACT-CA (Canada CBSA), PLACI-GB (UK pre-load, user-facing PRE-DICT-UK) and PLACI-UAE (GCAA). Missing data elements are listed before lodging so filings are right-first-time; HOLD decisions block loading instantly.',
    flow: [
      { step: '1', text: 'Open "New Filing": choose the program, enter the AWB (and house AWB where the program requires house-level data), flight and the data elements.' },
      { step: '2', text: 'The checklist validates program-specific mandatory elements (e.g. ICS2-EU needs EORI of the consignor + goods description + UN/LOCODEs; PACT-CA needs the Canadian importer code).' },
      { step: '3', text: 'Lodge: the submission becomes LODGED with a simulated authority response (MRN for ICS2-EU, CCN/Do-DNL decision) \u2014 risk level is assessed from commodity, lane and completeness.' },
      { step: '4', text: 'A HOLD decision paints the shipment red on Live Tracking; resolve the query, re-lodge, and it turns RELEASED/CLEARED.' },
    ],
    fields: [
      { name: 'Program', guidance: 'ICS2_EU (EU ENS), PACT_CA (Canada), PLACI_GB (UK), PLACI_UAE (UAE). Choose by the DESTINATION or the program\u2019s territory.' },
      { name: 'EORI (ICS2-EU)', guidance: 'Economic Operators Registration ID of the consignor, e.g. DE123456789012 \u2014 2-letter country + up to 15 chars.' },
      { name: 'Importer code (PACT-CA)', guidance: 'CBSA business number of the Canadian importer (15 characters, e.g. 123456789RM0001).' },
      { name: 'MRN', guidance: 'Master Reference Number returned by ICS2 for accepted ENS \u2014 quote it in every follow-up with customs.' },
      { name: 'Pieces / weight / description', guidance: 'Exact package count, total gross kg and a plain-language goods description ("machine parts" is rejected; "compressor, aluminium, industrial" is accepted).' },
      { name: 'UN/LOCODEs', guidance: 'Loading airport (e.g. PKLHE) and UN/LOCODE of first entry into the program\u2019s territory.' },
    ],
    tips: [
      'Lodge as early as possible \u2014 all four programs are PRE-LOAD: data must be filed before ULD build-up.',
      'The elements checklist differs per program \u2014 the form shows exactly what the chosen program expects.',
      'Every lodging decision is audit-logged with the response payload.',
    ],
  },
  onerecord: {
    moduleId: 'onerecord',
    title: 'ONE Record (IATA v2.0.0)',
    purpose: 'The IATA future data standard: every logistics object (Piece, Shipment, Waybill, Party, Event) is a linked-data resource with a stable URI. This screen browses the server\u2019s ONE Record graph and the event log, mirroring the REST API (/api/onerecord) that external partners can query.',
    flow: [
      { step: '1', text: 'AWB issuance and status events automatically publish matching ONE Record objects (Waybill, Shipment, LogisticsEvent).' },
      { step: '2', text: 'Search by type or AWB fragment; click a row to inspect the full JSON-LD document (@context, @type, @id).' },
      { step: '3', text: 'Copy the URI \u2014 partners can GET it with the standard ONE Record content negotiation.' },
      { step: '4', text: 'Events tab shows the append-only logistics event stream per object.' },
    ],
    fields: [
      { name: 'URI', guidance: 'https://\u2026/lr/{type}/{id} \u2014 globally unique; never re-used even after deletion (immutability principle).' },
      { name: '@type', guidance: 'ONE Record vocabulary class: Piece, Shipment, Waybill, Party, LogisticsEvent.' },
      { name: 'Version', guidance: 'Increments on every update \u2014 consumers can detect stale caches.' },
    ],
    tips: [
      'ONE Record coexists with C-IMP: FSU messages keep flying while the graph builds.',
      'JSON-LD is the body format \u2014 paste any object into a validator to inspect it.',
    ],
  },
  messaging: {
    moduleId: 'messaging',
    title: 'C-IMP Messaging Switchboard',
    purpose: 'Every Cargo-IMP message the system sent or received \u2014 FWB (e-AWB), FHL (house), FSU (status), FFR (request), SSM/ASM (schedules) \u2014 with full content, delivery status and error details. The audit window for "what exactly did we tell the GHA?"',
    flow: [
      { step: '1', text: 'Filter by type (FWB/FSU/FHL...), direction (IN/OUT) or status (SENT/FAILED).' },
      { step: '2', text: 'Click a row to read the raw telex-style content exactly as transmitted over SITA Type B.' },
      { step: '3', text: 'Use awbNumber/flightNo filters before a dispute call \u2014 you can quote the exact message.' },
      { step: '4', text: 'FAILED messages show the parse/transmit error; fix data and re-trigger from the source module.' },
    ],
    fields: [
      { name: 'Message type', guidance: 'FWB = e-AWB, FHL = house manifest, FSU = status update, FFR = booking request, SSM/ASM = schedule changes, CPMS = ULD control.' },
      { name: 'Standard', guidance: 'CIMP legacy, CXML (Cargo XML), ONERECORD (REST graph), SSIM \u2014 shows which dialect the payload speaks.' },
      { name: 'Channel', guidance: 'SITA Type B network, EMAIL, API (direct), or FILE (batch upload).' },
    ],
    tips: [
      'Messages are immutable \u2014 corrections always go out as a NEW message (or CCA for charges).',
      'Payload cap is 64 KB (413 beyond) \u2014 split huge manifests.',
    ],
  },
  reports: {
    moduleId: 'reports',
    title: 'Reports & Analytics — BI Suite',
    purpose: 'Power-BI-style reporting suite of 26 reports split by timeline: PAST (monthly tonnage/revenue trends, booking lead time, discrepancy history, delivery SLA, claims), CURRENT (tonnage by lane, status mix, warehouse on-hand, screening profile, ULD utilisation, revenue by agent/commodity, CASS split, email outbox, user screen activity, live presence) and FUTURE (upcoming flight loads, 14-day forward bookings, load forecast, capacity alerts, UPU dispatch pipeline). Every report downloads as PDF, XLSX, CSV or TXT from the same dataset the screen renders.',
    flow: [
      { step: '1', text: 'Pick the timeline slicer: Past, Current or Future — the catalogue filters to that window.' },
      { step: '2', text: 'Pick a group tab (Operations / Revenue / Compliance / Stock & Assets / SLA / Engagement), then the report.' },
      { step: '3', text: 'Read the KPI cards, the auto-chart (bar / line / pie picks itself) and the drill table.' },
      { step: '4', text: 'Download: PDF (formatted landscape), XLSX (Excel workbook), CSV (raw data) or TXT (monospace table).' },
    ],
    fields: [
      { name: 'Timeline', guidance: 'Past = closed periods and history. Current = the state of the board right now. Future = departures still to come.' },
      { name: 'KPI cards', guidance: 'Headline aggregates for the selected report (tonnage, revenue, compliance %, queue depth…).' },
      { name: 'Export', guidance: 'The server composes the file from the same builder as the screen — screen and file never disagree.' },
    ],
    tips: [
      'XLSX opens in Excel/LibreOffice/Google Sheets with a frozen header row and sized columns.',
      'Monthly trend reports keep 12 months of history; forward bookings window is 14 days.',
    ],
  },
  notifications: {
    moduleId: 'notifications',
    title: 'Notifications — Shipper / Consignee Email Outbox',
    purpose: 'Every FSU status event on an AWB with the notification option enabled queues a status email to the shipper and/or consignee. The outbox shows queued/sent/failed mails with the full body, per-recipient-type counters, resend for failed mails, one-click queue flush and a test send against any AWB.',
    flow: [
      { step: '1', text: 'Enable notifications: AWB & Docs → open AWB → Edit AWB → enter shipper/consignee email → tick "Notify shipper/consignee".' },
      { step: '2', text: 'Operate normally: RCS, DEP, ARR, NFD, DLV events automatically queue the mails.' },
      { step: '3', text: 'Watch the outbox here — counters show queued/sent/failed; click a row to preview the mail body.' },
      { step: '4', text: 'Resend failed mails individually or flush the whole queue with one button.' },
    ],
    fields: [
      { name: 'Recipient type', guidance: 'SHIPPER / CONSIGNEE / AGENT / OTHER — filter the outbox by audience.' },
      { name: 'Event status', guidance: 'The FSU code that triggered the mail (RCS, DEP, ARR…).' },
    ],
    tips: [
      'Transport is pluggable: this build logs and marks SENT; an SMTP adapter drops in without touching the workflow.',
      'Invalid addresses are recorded as FAILED with the reason — nothing is silently dropped.',
    ],
  },
  upu: {
    moduleId: 'upu',
    title: 'UPU Mail — Postal Carriage & Rules',
    purpose: 'Universal Postal Union module: mail dispatches between offices of exchange (CN 38 air mail bill dossiers), individual mail items with S10 barcodes (RR123456789PK), INSITU weights, CN 22 / CN 23 customs declarations, and the rules pack — class weight limits (letter post 2 kg, EMS/parcel 30 kg), dimension rules, prohibited-articles highlights and the dispatch lifecycle PREPARED → TENDERED → LOADED → IN_TRANSIT → ARRIVED → DELIVERED.',
    flow: [
      { step: '1', text: 'New dispatch: pick the mail class (LETTER / EMS / PARCEL / IAPS), UPU category A/B and the origin/destination exchange offices (IMPC codes, e.g. PKLHE → AEDXB).' },
      { step: '2', text: 'Add items: 13-character S10 barcode, scale weight in grams, dims, contents description, CN 22 / CN 23 flags — the gate validates weight limits and customs rules on save.' },
      { step: '3', text: 'Advance the dispatch lifecycle with the → button as the mail is tendered, loaded and flown.' },
      { step: '4', text: 'The right panel keeps the UPU rules reference at hand: class limits, customs paperwork, prohibited highlights.' },
    ],
    fields: [
      { name: 'Mail class', guidance: 'LETTER (≤2 kg) · EMS (≤30 kg) · PARCEL (≤30 kg) · IAPS (bulk tenders).' },
      { name: 'CN 22 / CN 23', guidance: 'CN 22 green label for letter post ≤ 300 SDR; CN 23 detailed declaration above 300 SDR and for all parcels — the item gate enforces it.' },
      { name: 'IMPC code', guidance: 'Office of exchange: 6-character code (country + office + function), e.g. PKLHE.' },
    ],
    tips: [
      'Mail never carries dangerous goods — the prohibited-articles keyword check warns at item entry.',
      'Arriving a dispatch cascades the item statuses and builds the per-item event trail (UPU-style events).',
    ],
  },
  audit: {
    moduleId: 'audit',
    title: 'Audit & History — Screen Trail + Compliance Trail',
    purpose: 'Two SEPARATE views. Screen History: every module visit per user with duration (who worked where, for how long) plus per-user and per-screen aggregates. Audit Trail: the compliance-grade mutation log (ACCEPTANCE_RCS, AWB_FWB_RESEND, USER_CREATE, UPU_*, …) filterable by user, entity, action, window and free text, with event-volume bars and manual security-officer notes.',
    flow: [
      { step: '1', text: 'Screen History tab: pick the user (or all) and the window (today / 7d / 30d / 90d) — the trail and both aggregates update.' },
      { step: '2', text: 'Audit Trail tab: filter by user, entity, action or search the detail text; page through with Prev/Next.' },
      { step: '3', text: 'Use the event-volume bars to spot unusual activity per user in the window.' },
      { step: '4', text: 'Record a manual audit note for investigations — it lands in the trail as AUDIT_MANUAL.' },
    ],
    fields: [
      { name: 'Duration', guidance: 'Measured client-side between module switch (ENTER) and navigation away (LEAVE); capped at 12 h.' },
      { name: 'Audit entity', guidance: 'The record type touched (Awb, Booking, UpuDispatch…); entity + entityId locate the exact row.' },
    ],
    tips: [
      'Screen history answers "who worked on which screen"; the audit trail answers "what changed in the data" — keep them separate in reviews.',
      'The audit trail is append-only: entries are written by the routes that mutate data, never by the UI.',
    ],
  },
  'user-accounts': {
    moduleId: 'user-accounts',
    title: 'User Accounts — Airline / GHA / GSA Staff',
    purpose: 'The full account-creation form for airline-side identities, ported field-by-field from the legacy User screen: user info (ID, name parts, until date, non-SSO), employee info (employee number, manager, job title), contact, business access (carrier links, cash box, landing module, agent office link, guest flag, customs reference), the station and duty-code list boxes, and the password block (set / retype / no-expiration / clear).',
    flow: [
      { step: '1', text: 'Press New Staff User · pick the role: AIRLINE_STAFF (ops), GHA (warehouse), GSA (sales desk), MANAGEMENT or ADMIN.' },
      { step: '2', text: 'Fill user info: User ID (login), Last/First/Middle name, Until date (empty = never expires), Allow Non-SSO Access.' },
      { step: '3', text: 'Employee block: Employee # and Manager Employee ID come from HR; Job title is free text shown on lists.' },
      { step: '4', text: 'Business access: For Carrier / Default Carrier / Carrier Group steer carrier-bound screens; Module sets the landing screen; Agent links the user to an agent office they handle bookings for.' },
      { step: '5', text: 'List boxes: add the STATIONS this account may work from and the DUTY CODES with permit 0-9 (catalog from Admin → Duty Codes; unknown codes are rejected by the API).' },
      { step: '6', text: 'Password: type New + Retype (8+ chars, letters and digits) or leave empty for a demo login; tick No Pwd Expiration for service accounts. Clear Password removes the credential on edit.' },
    ],
    fields: [
      { name: 'User ID', guidance: 'Login identifier · lowercase letters, digits, dots, underscores (ops.khi). Immutable after creation — it is the audit-trail actor string.' },
      { name: 'Until date', guidance: 'Account validity window; the login stops working after this date. Empty = unlimited.' },
      { name: 'Last use', guidance: 'Read-only · refreshed automatically by page activity (the presence heartbeat).' },
      { name: 'For Carrier / Default Carrier', guidance: 'Interline carrier codes this user acts for (e.g. SQX) and the carrier preselected on carrier-bound screens.' },
      { name: 'Cash box', guidance: 'Station cash drawer id (LHE-CASH-02) for counter and CASS cash sales.' },
      { name: 'Account Station List', guidance: 'When on, the station list box doubles as the user\'s ACCOUNTING stations (CASS billing view).' },
      { name: 'Duty codes', guidance: 'Same catalog as Admin → Duty Codes; permit 0 = observe … 9 = unrestricted. These stack on top of the role matrix.' },
      { name: 'No Pwd Expiration', guidance: 'Service-account switch: the 90-day password expiry does not apply. Use sparingly and audit.' },
    ],
    tips: [
      'Agent portal logins are NOT created here — they have their own page (Agent Users) with an office-bound simplified form.',
      'Every save is audit-logged (USER.CREATE / USER.UPDATE); password events are separate (PASSWORD.SET / CLEAR) and never contain the secret.',
      'Two admins on this page see each other in the presence strip and each other\'s changes in the update feed.',
    ],
  },
  'agent-users': {
    moduleId: 'agent-users',
    title: 'Agent Users — Portal Logins (Separate Page)',
    purpose: 'The dedicated page for agent portal accounts: forwarder staff who book and track through the portal. Each login is bound to one AGENT participant office and inherits its data scope; the AGENT role is forced server-side so this page can never mint staff or admin identities.',
    flow: [
      { step: '1', text: 'Register the office first if needed: Admin → Participants (type AGENT, code AG-xxxx, CASS details).' },
      { step: '2', text: 'Press New Agent User · pick the Agent office, fill the User ID and name parts.' },
      { step: '3', text: 'Contact: e-mail + phone power notifications; Language picks the portal face (EN/UR/AR); Station/Office describe the branch.' },
      { step: '4', text: 'Until date limits the portal access window (contracts, probation) · empty = unlimited.' },
      { step: '5', text: 'Duty codes optionally stack portal permissions on the AGENT role matrix (booking.*own, awb.read, track…).' },
      { step: '6', text: 'Password block: set / retype / No Pwd Expiration / Clear — identical credential machinery to the staff page.' },
    ],
    fields: [
      { name: 'Agent office', guidance: 'The AGENT participant this login belongs to. Required at creation, fixed afterwards — bookings and AWBs it creates scope to this office.' },
      { name: 'User ID', guidance: 'Login identifier, same rules as staff (lowercase, dots/underscores). Immutable after creation.' },
      { name: 'Until date', guidance: 'Portal access window. After the date the login is refused (useful for contract-ended offices).' },
      { name: 'Duty codes', guidance: 'Optional extras on top of the AGENT role — only codes from the active catalog are accepted.' },
    ],
    tips: [
      'This page lists ONLY role=AGENT accounts; airline/GHA/GSA staff live on User Accounts.',
      'The office must be an AGENT-type participant — linking shippers or consignees is rejected (tenant-isolation guard).',
      'Deactivate instead of delete: an inactive account keeps its audit trail but cannot sign in.',
    ],
  },
  admin: {
    moduleId: 'admin',
    title: 'Administration \u2014 Participants, Users, Locks & Rules',
    purpose: 'Master data and governance: agents/GHA participants, user profile creation with roles (RBAC), the outbound protocol choice (Cargo-IMP vs ONE Record), capacity embargoes, allotment contracts, the audit trail browser, and the Active Locks board where supervisors force-release stuck edit locks.',
    flow: [
      { step: '1', text: 'Participants: register agents (code AG-xxxx, credit limit, CASS flag) \u2014 bookings and stock allocation pick them from here.' },
      { step: '2', text: 'Users & RBAC: create user profiles with the right role (Create User Profile). AGENT users must be linked to their participant for tenant isolation.' },
      { step: '3', text: 'Protocol: pick the outbound cargo protocol · C-IMP (SITA Type B), ONE Record, or Both. Backend setting: it changes FWB/FHL/FSU delivery channel and whether ONE Record objects auto-publish. The ONE Record console lives here too.' },
      { step: '4', text: 'Embargoes: block a lane/commodity (e.g. no DGR to DXB this week) \u2014 booking attempts get a clear rejection.' },
      { step: '5', text: 'Active Locks board: see who is editing which record from which station; "Take over" (admin) force-releases an abandoned lock.' },
      { step: '6', text: 'Audit trail: filter by user/entity \u2014 every mutation since day one is in there, immutable.' },
    ],
    fields: [
      { name: 'Participant code', guidance: 'Convention AG-#### for agents, GHA-XXX for ground handlers, XX-#### for interline partners.' },
      { name: 'Role', guidance: 'ADMIN all, AIRLINE_STAFF ops, GHA warehouse, AGENT own-data only, MANAGEMENT read+reports.' },
      { name: 'Credit limit', guidance: 'USD; agents cannot accumulate unpaid non-CASS invoices beyond it (checked at invoicing).' },
      { name: 'Embargo', guidance: 'Lane + optional commodity + validity window + reason (shown to the agent in the rejection message).' },
    ],
    tips: [
      'Force-release is logged: the previous holder gets a notification-style audit entry.',
      'Deactivate users instead of deleting \u2014 audit history must survive.',
    ],
  },
  acceptance: {
    moduleId: 'acceptance',
    title: 'Export Acceptance \u2014 FOH / RCS',
    purpose: 'The origin-terminal acceptance desk. Shipments arrive here after the FWB feed (AWB & Docs issues the AWB, status BKD). The clerk physically counts and weighs the consignment, performs security screening, and accepts it: Send FOH marks freight on hand, Accept (RCS) marks ready for carriage. Every transition flies a C-IMP FSU message to the partners \u2014 exactly the FWB-in / FSU-FOH / FSU-RCS out workflow.',
    flow: [
      { step: '1', text: 'Pick the AWB from the queue chips or the dropdown (BKD = waiting, FOH = at terminal, RCS = accepted today).' },
      { step: '2', text: 'Fill the Rcv. row: received pieces, SLAC, scale weight and volume (DIM button calculates m\u00b3 from L\u00d7W\u00d7H\u00d7qty).' },
      { step: '3', text: 'Security: tick X-Ray screening or SEC SCR (regulated agent). For DGR AWBs the DGR check (UN/class/PG) is mandatory.' },
      { step: '4', text: 'Send FOH when the cargo is physically in your warehouse \u2014 an FSU/FOH message goes out.' },
      { step: '5', text: 'Accept Shipment \u2192 FSU (RCS): pieces must match the AWB and weight within \u00b11%; a mismatch must be explicitly confirmed and auto-raises a discrepancy (OVER/SHORT/MISMATCH).' },
      { step: '6', text: 'Show Msgs opens the per-AWB C-IMP log (FWB/FSU); History shows the full FSU timeline; Prints outputs AWB docs.' },
    ],
    fields: [
      { name: 'Rcv. Pieces / Weight / Volume', guidance: 'What the scale and tally actually show \u2014 NOT the AWB numbers. Acceptance compares these against the FWB-fed declaration.' },
      { name: 'SLAC', guidance: 'Shipper\u2019s Load And Count: total pieces inside ULDs as declared by the shipper (defaults from the booking).' },
      { name: 'Manifest Dest', guidance: 'Where the shipment is manifested to \u2014 only differs from the AWB destination for interline/split movements. Leave empty to inherit the AWB dest.' },
      { name: 'SEC / X-Ray / DGR check', guidance: 'Security gates: RCS refuses to fire without X-Ray or a SCR security status; DGR AWBs additionally need the explicit UN/class/PG check with UN count.' },
      { name: 'Date/Time + Location', guidance: 'Acceptance timestamp (defaults to now) and the station/warehouse code recorded on the FSU message and audit trail.' },
      { name: 'Priority', guidance: 'N normal, T1 time-critical, T2 priority \u2014 drives build-up order at the warehouse.' },
      { name: 'FBL origin info', guidance: 'Free text carried from the origin station booking message (FBL); kept on the AWB for the acceptance clerk.' },
    ],
    tips: [
      'The queue chips show a warning triangle when open discrepancies exist on the AWB.',
      'FWB \u2713 in the header means the e-AWB was fed at issuance; Send FWB re-transmits it (e.g. after a correction).',
      'Acceptance is permission-gated: GHA (awb.status) and airline staff work here \u2014 agents cannot accept.',
    ],
  },
}

export function helpTopicIds(): string[] {
  return Object.keys(HELP_CONTENT)
}

export function getHelpTopic(moduleId: string): HelpTopic | undefined {
  return HELP_CONTENT[moduleId]
}
