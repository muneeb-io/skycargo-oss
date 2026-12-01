# IATA Manual Alignment — Extraction, Version Reconciliation & Phased Deployment

**Round:** 2026-11-27 · **Operator upload batch:** SSIM March 2011 (640 pp), IGOM Edition 12 (282 pp, scanned), ICHM sample (TOC + process chapters, 10 pp)

## 1. Version reconciliation — uploaded file vs current standard

Per the standing instruction ("if newer versions exist, update to the latest"), each upload was
checked against the current IATA catalogue:

| Uploaded file | Upload edition | Current standard (as of 2026) | Reconciliation result |
| --- | --- | --- | --- |
| `ssim-manual-march-2011_compress.pdf` | SSIM March 2011 (~Ed 24) | **SSIM Ed 36** — effective 01 Mar 2026 – 28 Feb 2027 (product 9179-36) | Appendix C service types & Appendix E reject reasons are **edition-stable** — extracted as-is. Appendix A aircraft types **grow per edition** — extracted all 320 codes from the upload + appended 8 post-2011 codes (7M8/7M9/7M7, 78X, 32N/32Q, 35X, 77F) into a separate `POST_2011_ADDITIONS` block so nothing is merged silently. |
| `document_compress.pdf` | **IGOM Edition 12** (effective 01 Apr 2023 – 31 Mar 2024) | **IGOM 14th edition (2026)**; 15th edition effective 2027 announced | Chapter 4 (Turnaround) + Chapter 5 (Load Control) structure is **edition-stable across Ed 12–14**. Extracted the turnaround phase sequence with section references, the load-control message vocabulary (LIR/LDM/CPM/OIR) and the ICAO phonetic alphabet (Annex C). |
| `scribd.pdfdownloaders.com_ichm-toc-1.pdf` | ICHM current-era sample | Full ICHM (operator will upload the complete manual later — standing instruction F-5) | 19-chapter process chain + label table + SLA methods extracted from the sample; page-level reconciliation deferred until the full manual arrives. |

Previously aligned (same workflow, earlier rounds): **AHM 744 delay codes** (current standard set
reconciled against the operator's 2009 wall chart), **AHM 780 MVT engine** (parser + builders,
12 manual examples unit-tested), **NOTOC AHM 593-596**, **SSIM Ed36 SSD format + the airline-local "LOCAL FOR CARGO" W26 variant**.

## 2. What was extracted and where it lives

| Extract | Source (upload) | System artefact | Consumed by |
| --- | --- | --- | --- |
| Service type codes (24) — App C | SSIM 2011 p.421 | `src/lib/iata/ssim-reference.ts` → `SERVICE_TYPES`, `decodeServiceType()` | FMC flight detail chip (`SVC F/J/M/...` with description), SSIM ingest validation |
| Reject reasons (88) — App E | SSIM 2011 pp.437-439 | `REJECT_REASONS` | SSM/ASM NAC-style replies, schedule ingest error vocabulary |
| Aircraft type encoding list (320) + 8 additions — App A | SSIM 2011 pp.387-419 | `AIRCRAFT_TYPES` + `POST_2011_ADDITIONS`, `lookupAircraftType()`, `isKnownAircraftType()` | SSIM ingest (unknown-type warnings), FMC aircraft tails, master-data extension |
| Turnaround phase structure (Ch 4) | IGOM Ed 12 (OCR) | `src/lib/iata/igom.ts` → `IGOM_TURNAROUND_PHASES` | Flight Movement Control ground-phase checklist |
| Load-control message vocabulary | IGOM Ch 4/5 | `IGOM_LOAD_CONTROL_MESSAGES` | Manifest / build-up / movement modules |
| ICAO phonetic alphabet + numbers (Annex C) | IGOM Ed 12 | `ICAO_PHONETIC_ALPHABET`, `phoneticReadback()` | AWB / flight-number readback on ops screens |
| 19-chapter cargo process chain | ICHM sample | `src/lib/iata/ichm.ts` → `ICHM_PROCESS_CHAIN` | Module↔manual traceability (help/audit views) |
| Standard labels table (2.1.A) + SLA methods (App D → AHM 803) | ICHM sample | `ICHM_STANDARD_LABELS`, `ICHM_SLA_MEASUREMENT_METHODS` | Acceptance label validation, SLA reporting |

**Schema/flow change:** `serviceType` (SSIM Appendix C code) is now persisted on `Schedule`
and copied onto materialized `Flight` rows during SSIM ingest — previously the parser parsed
it and dropped it. DDL regenerated (`sql/schema.sqlite.sql`, 55/55 models pass
`scripts/validate_ddl.py`).

## 3. Phase-wise deployment plan

### Phase 1 — DONE (this round)
Reference-data layer from the three uploads: SSIM App A/C/E catalogue, IGOM turnaround +
phonetic + load-control vocabulary, ICHM chain mapping, serviceType end-to-end persistence
(parser → Schedule → Flight → FMC detail chip). 13 new unit tests; suite **607 pass / 0 fail**
via the new canonical runner `tests/run.sh` (missing test-runner bug fixed — empty `db/test.db`
was silently breaking 30 security/locking tests when `bun test` was invoked directly).

### Phase 2 — Schedule-message depth (SSIM Ch 4/5/6)
- SSM/ASM **action identifiers** (NEW/CNL/RPL/TIM/REQ + NAC) emitted with Appendix E reject
  texts; currently only CNL is applied on ingest.
- Chapter 6 slot-coordination vocabulary (SCR/SMA/SIR) as data tables + a station
  coordination note field on flights (no slot negotiation UI).
- UTC offset handling already per-file (LOCAL_CARGO carries offsets); add Appendix F table as
  fallback for airports missing offsets.

### Phase 3 — ICHM full reconciliation (waiting for operator upload)
- Page-by-page alignment of all 19 chapters; extend `ICHM_PROCESS_CHAIN` with per-step
  service standards and the Appendix J task list.
- Label validation rules on Acceptance keyed to special-handling codes.
- SLA measurement groupings for CRA/billing reports.

### Phase 4 — Ongoing catalogue maintenance
- New SSIM/IGOM editions (Ed 37, IGOM Ed 15): re-run `scripts/gen_ssim_reference.py`
  (source of truth for the generated catalogue) against the new upload; additions land in
  `POST_2011_ADDITIONS` with a dated comment, never merged silently.
- Aircraft types beyond the catalogue: extend via the AircraftType master table (UI) — the
  ingest fallback chain (master table → hardcoded fallbacks → generic) already tolerates
  unknown codes.

## 4. Verification evidence

- `python3 scripts/validate_ddl.py` → 55/55 models, integrity ok.
- `bash tests/run.sh` → **607 pass / 0 fail** (incl. 13 new `tests/unit/iata-reference.test.ts`).
- `scripts/connection_matrix.py` → re-run after changes (see QA report).
- TypeScript `tsc --noEmit` → clean.

## 5. Round 2 (same day) — ICHM Edition 8 corpus + TACT + CARGO iQ QA benchmark

**Operator upload batch:** ICHM Edition 8 split into 13 parts (parts 1-7 received, 266 pages,
OCR text layer clean; **parts 8-13 did NOT reach the server** — upload incomplete), TACT
training extract (June 2019, Chapter 4 "Calculation of Air Freight", 109 pp).

### 5.1 Version reconciliation (this round)

| Uploaded file | Upload edition | Current standard (as of 2026) | Reconciliation result |
| --- | --- | --- | --- |
| `ichm-1..7.pdf` | **ICHM Edition 8**, effective 01 Jan – 31 Dec 2024 | ICHM updates annually; Ed 10 effective 2026 announced (registry already flags UPDATE_REQUIRED → Ed 10) | OCR text extracted whole-corpus (`download/ichm_extract/`, ~470 KB). Content mapped: sustainability strategy, export flow (FWB/XFZB handover), TCC/ULD chapters, ramp load/offload, import acceptance, SLA measurement & MOP milestone spine. Parts 8-13 pending re-upload — corpus flagged INCOMPLETE, not silently merged. |
| `tact.pdf` | TACT training extract, June 2019 | **Paper TACT manuals discontinued with the October 2021 edition** → live product is TACT Online (real-time). Calculation RULES are edition-stable. | Rules engine implemented — see 5.2. Rate DATA remains in the ACMS Rates module (sector/carrier specific, not from the book). Registry: `TACT` Ed 2019, updateStatus CURRENT with TACT Online note. |

### 5.2 TACT rules engine (`src/lib/iata/tact.ts`) — 31 unit tests, one per worked example

- Rounding: gross kg → next higher **half kg** (4.15→4.5, 4.70→5.0); lb → next **full lb**;
  dims → nearest half cm/inch reproducing the deck's worked dims (150.2×125.5×100.6 → 150×126×101).
- Volumetric: cm ÷6000, in ÷366 (kg), in ÷166 (lb, deck figure; dims.ts keeps precise 166.67).
- Multi-package rule: chargeable weight from **TOTAL** gross vs total volume (deck Example 5).
- BEW rule `BEW = HW × LR ÷ HR` + rating-up billing (AWB shows actual gross, billed break).
- Rate classes: **M/N/Q/C(SCR with 4-digit item)/S(surcharge AVI·VAL·HUM)/R(rebate NWP·BAG)**
  with TACT Rules §3.7 percentages (Area2↔2 AVI 175%, Area2↔3 150%, Area3↔1 100%; VAL SN200
  M-floor USD 50 / France 400%; HUM coffin Area-2 SN200, ashes M-floor USD 65; NWP RN50; BAG 100% N).
- Precedence engine (TACT §3.3): Rule 1 SCR > CR > GCR; surcharge class rates **mandatory**
  (plain GCR not an option for AVI/VAL/HUM); rebate items take cheaper GCR (Rule 4); Rule 3
  exception blocks GCR undercut of an SCR covering a CR item.
- AWB box 22 rating-portion line emitted in deck format (`pieces gross K <class> <basis> cw rate total`).
- Valuation charge 0.50 per commenced 100 (part thereof = ceil).

Tests: `tests/unit/tact.test.ts` — every calculation example from the operator's document
(GCR 1-3, BEW 40 kg case, AVI monkey/cat/baby-poultry, VAL watches/gold-bars, HUM coffin/ashes,
NWP magazines, BAG, SCR tyres/photocopier, banana precedence, shellfish SN175, valuation, AWB line).

### 5.3 CARGO iQ / ICHFA / ISO 9001 QA benchmark (`src/lib/iata/cargo-iq.ts`)

- `CARGO_IQ_MILESTONES`: MOP chain BKD→FOH→RCS→MAN→DEP→RCF→NFD→DLV with SLA windows,
  ACMS module and ICHM chapter per milestone (vocabulary already identical to the state machine).
- Five KPI domains (operator specification): Data & Message Accuracy · Inventory & Traceability ·
  SLA & Milestone Adherence · System Reliability & Test Coverage · Audit & Corrective Action Closure.
- Live computation `qaBenchmarkSnapshot()` over ShipmentEvent (duplicate milestone detection
  <5 min window), MessageLog failures, AWB event-trail coverage, 72 h door-to-door SLA,
  unflagged OFLD exceptions, aged Claims (30 d) and CCAs (14 d).
- `ICHFA_DOMAINS` (facility/equipment/procedures/competency checklists vs ICHM) +
  `ISO_9001_MAP` (7.5/8.5/8.7/9.1/9.2/10.2 → ACMS feature anchors).
- API: `GET /api/iata/qa-benchmark` (report.read) returns KPIs + framework. First live run:
  **7/9 PASS, 2 ATTENTION** — EDI failure rate 5.26% (>2%) and AWB event-trail coverage 50%
  (<99%) — real findings from the live DB, actionable in the QA step of the quality pipeline.

### 5.4 Test infrastructure repair (P0 for the quality pipeline)

`bun test tests/` was silently breaking **30 security/RBAC tests** (P2003 FK violations) because
the canonical runner had been lost and tests hit the live DB where newer child rows
(CashReceipt / GeneralInvoice / NonCassInvoice) blocked the fixture's Participant delete.

- `tests/helpers/fixture.ts` `resetDb()` rebuilt from the full schema FK map (55-model walk,
  comment documents the parent→child edges).
- `tests/run.sh` recreated as the canonical runner: exports `DATABASE_URL=file:…/db/test.db`,
  pushes the schema, runs the suite — **tests can never touch the live DB again**.
- Full suite after fix: **651 pass / 0 fail** (607 previous + 44 new).
