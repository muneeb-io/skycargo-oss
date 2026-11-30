# ICHM → ACMS Alignment Matrix

**Source:** IATA Cargo Handling Manual (ICHM), Edition 8, effective 1 Jan – 31 Dec 2024
(user-supplied OCR copy, 13 parts; parts 1–7 ingested so far).

**Version status (workflow step 1 — "latest version update"):**

| Item | Value |
|---|---|
| Ingested edition | Edition 8 (effective 2024) |
| Latest published edition | **Edition 10, effective 1 Jan 2026** (IATA announcement, Sep 2025) |
| Status | `UPDATE_REQUIRED` — edition is 2 cycles behind |
| Delta risk | Ed 9 (2025) added improved Shipper-Built ULD handling guidance; Ed 10 (2026) details not public (paid publication) |
| Action | Registry row `ICHM` seeded with `latestKnownEdition=10`; when a newer copy is supplied, re-run `scripts/ichm_ingest.py` and refresh this matrix. Known Ed-8 changes that must survive later editions: ORA hazard symbols, ULD close-out (9.4.6), special-loads build-up (9.4.5.2), Appendix K build-up competency training. |

**Ingestion pipeline:** `scripts/ichm_ingest.py` parses `data/ichm/text/part-*.txt`
(`pdftotext -layout` of the OCR parts) into `data/ichm/ichm_structured.json`
(19/19 chapters, 11/12 appendices, 124 sections). Raw manual text stays out of git
(copyright); only section titles + this paraphrased matrix are committed.

## Matrix legend

- **OK** — implemented, ICHM-aligned
- **PARTIAL** — exists, needs ICHM-specific additions
- **GAP** — not implemented
- n/a — forwarder/post domain outside ACMS scope (GHA/airline system)

| ICHM | Requirement (paraphrased) | ACMS location | Status | Action |
|---|---|---|---|---|
| Intro / e-AWB SOP | e-AWB standard operating procedure, data exchange, training records | `lib/cargo/cimp.ts`, `api/edi`, `UserDuty`, audit logs | PARTIAL | Keep; record of training mapped to duty assignments |
| Ch 1 Book & Plan | Receive request, security status check, routing, capacity request/confirm, pick-up | `api/bookings` (create/confirm/cancel), `api/allotments`, `api/embargoes` | OK | Embargo = security/customs block; allotments = capacity |
| Ch 2 Pick-up | Shipper labelling, UPID piece-level info, pick-up | — | n/a | Forwarder domain; UPID concept → future e-commerce tracking |
| Ch 3–5 Forwarder export | Branch/hub intake, consolidation manifest, export prep | `api/house-awbs` (consolidation) | PARTIAL | House AWB covers consolidation record; forwarder workflow out of scope |
| Ch 6–7 Transfer into carrier domain | Truck dock assignment, truck security/customs validation, unload transfer shipments, match booking vs freight | `api/acceptance`, `api/discrepancies` | PARTIAL | Dock/slot assignment is implicit in acceptance; add truck security validation field |
| **Ch 8.1 Security cleared** | Verify security status before RFC | `api/acceptance` — `securityStatus SCR/NSR`, `screeningMethods` (XRAY, ETD, K9, CT, IMAGING, PHYSICAL, VISUAL, METAL), FSU `RCS` | **OK** | — |
| **Ch 8.2 RFC checks** | Ready-for-carriage: doc check vs cargo & regs, piece count, weigh, label check | `api/acceptance` — dims/weight capture, label/SHC validation, `dgrChecked` | **OK** | Add itemized doc-checklist (8.2.1) as structured field — Phase 2 |
| Ch 8.2.2 Special cargo | Acceptance per special-cargo rules (PER/LAR/DGR/VAL…) | `Awb` SHC handling, NOTOC for DGR | PARTIAL | LAR checklist reference → Phase 2 |
| Ch 8.3 Validate vs booking | Update booking from actuals | `api/bookings/[id]`, acceptance auto-updates AWB | OK | — |
| Ch 9.1–9.2 Transit shipments | Receive + security-clear transit cargo | arrival / import-check flows | PARTIAL | Transit-specific queue → Phase 3 |
| Ch 9.3 Build-up plan | Plan flight & send build-up plan to warehouse | `api/flights/[id]/loadplan`, `UldAssignment` | OK | — |
| **Ch 9.4.1 ULD serviceability** | Complete serviceability check on container/pallet/net BEFORE build-up; visual checks at every stage | `Uld.status` has DAMAGED/MAINTENANCE only | **GAP** | Add serviceability fields + check-stage log + ODLN limits — **Phase 1** |
| Ch 9.4.4 Unitise | Weight spreading, CG requirements, stacking, tie-down | `UldAssignment` (pieces/weight/volume, contour, loadIndicator) | PARTIAL | CG/spread rules → validation warnings, Phase 3 |
| **Ch 9.4.6 ULD close-out** | Close-out: final weight/pieces/SHC confirm, special loads check | `UldAssignment.buildUpStatus PLANNED→BUILT→LOADED` | **GAP** | Close-out step with totals confirm — Phase 1 |
| Ch 9.4.7 ULD tag | Tag with ULD ID, weight, destination | ULD labels in PrintDocs | OK | — |
| Ch 10 Send to flight | Hold area → aircraft per load plan, resolve discrepancies, departure | `api/flight-checkin` flow, `api/flights/[id]/manifest`, `FlightMovementControl` board | OK | — |
| Ch 11 Distribute info | Transmit flight/shipment info to down-line stations | `api/edi`, `ShipmentEvent`, FSU chain | OK | — |
| Ch 12–13 Unload / check-in | Flight arrival, breakdown, actual vs manifested | `api/arrival`, `UldAssignment.receivedPieces` SHORT/OVER auto-discrepancy | **OK** | — |
| Ch 14–15 Arrive / handover | Store, notify consignee, docs handover, customs release check | `api/arrival`, `api/delivery-orders/[id]/release` (NFD→DLV) | OK | — |
| Ch 16–18 Forwarder delivery | Hub/branch trucking, run sheet | — | n/a | Forwarder domain |
| **Ch 19 POD** | Capture proof-of-delivery data, upload to system | `DeliveryOrder.releasedBy` only | **GAP** | Add POD fields (receiver name, ID, vehicle, signature ref) — **Phase 1** |
| App A Glossary | Definitions incl. ULD gross/tare/net weights | ULD tare/maxGross fields | OK | — |
| App B Abbreviations | Codes | across system | OK | — |
| App C Cargo SGHA | Handling agreement structure | `Participant`, `ContractRate` | PARTIAL | SGHA reference doc → Phase 3 |
| **App D Cargo SLA** | Service-level targets per process | none | **GAP** | SLA timers on key statuses — Phase 3 |
| **App E Segregation Chart** | Storage segregation (DG vs food, radioactives…) | none structured | **GAP** | Segregation rules table + warehouse placement check — Phase 2 |
| **App F ODLN** | Operational damage limits per ULD component; check-stage matrix | none | **GAP** | ODLN limit table + stage matrix — **Phase 1** |
| App G/H Mail | Mail pre-conditions & annexes | `api/upu` (UpuMailItem, UpuDispatch), postal booking | OK | — |
| App I Irregularities | Irregularity handling process | `api/discrepancies`, `api/claims`, `api/iata/delay-codes` | OK | — |
| App J Task list | Task → role matrix (handling staff, runner, warehouse supervisor, office) | `DutyCode`, `UserDuty`, `GroupDutyMember` | PARTIAL | Cross-check ICHM roles vs duty codes — Phase 3 |
| App K Build-up competency | Cargo build-up training requirements | user rights xlsx mapping (pending) | GAP | With CargoSpot rights import |
| App L Engine carriage | Aircraft engine transport procedures | none | GAP | Await remaining OCR parts (8–13) |

## Summary

| Status | Count | Key items |
|---|---|---|
| OK | 15 | booking, acceptance security, load plan, manifest, arrival, EDI, mail, irregularities |
| PARTIAL | 10 | special cargo checklist, transit queue, CG rules, SGHA, task-role mapping |
| **GAP (actionable)** | 6 | ULD serviceability+ODLN, ULD close-out, POD capture, Cargo SLA, Segregation chart, doc-checklist |
