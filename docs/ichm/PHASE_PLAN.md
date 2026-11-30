# ICHM Phase-wise Deployment Plan

Derived from `docs/ichm/ICHM_ALIGNMENT.md`. Each phase is independently deployable;
every phase ends with the full-site option-connectivity test (workflow step 4) merged
into the QA pipeline (instruction E step 8).

## Phase 0 — Manual registry & version control (deploy: now)
**Goal:** IATA manuals become first-class system data with edition tracking.
- `IataManual` Prisma model (code, edition, effective window, latest-known edition, update status).
- Seed: ICHM Edition 8 (2024), `latestKnownEdition = 10` (effective 2026) → status `UPDATE_REQUIRED`.
- API `GET /api/iata/manuals` — read-only list for admin screens.
- Ingest pipeline `scripts/ichm_ingest.py` committed; raw manual text gitignored (IATA copyright).

## Phase 1 — Handling-critical gaps (deploy: now)
**Goal:** close the three highest-risk handling gaps from Edition 8.
1. **ULD serviceability (9.4.1 + App F ODLN)** — `Uld.serviceabilityStatus`, check-stage log fields;
   `OdlnLimit` table seeded with check-stage matrix; `POST /api/ulds/[id]/serviceability` records a check;
   ULDs in `UNSERVICEABLE` are blocked from `UldAssignment`.
2. **ULD close-out (9.4.6)** — close-out confirmation on `UldAssignment` before `LOADED`:
   final pieces/weight confirm + special-loads (SHC) recheck flag.
3. **POD capture (Ch 19)** — POD fields on `DeliveryOrder` (receiver name, ID type/number, vehicle,
   signature reference); release route accepts POD payload; POD printed on delivery order.

## Phase 2 — Acceptance & warehouse compliance
1. Itemized RFC document checklist (8.2.1) as structured JSON on acceptance.
2. Special-cargo acceptance prompts (8.2.2): LAR checklist reference for live animals, DGR docs check.
3. **Segregation chart (App E)** — `SegregationRule` table (class vs class, SHC vs SHC) + warehouse
   placement warning in acceptance/build-up screens.

## Phase 3 — SLA, transit & roles
1. **Cargo SLA (App D)** — SLA targets per milestone (RCS→DEP, ARR→NFD, NFD→DLV); breach flags on
   dashboard + reports.
2. Transit shipment queue (9.1–9.2) with security-clear recheck.
3. ICHM Appendix J role matrix cross-checked against `DutyCode`/`UserDuty`; missing duty codes added.
4. SGHA reference document on participant records (App C).

## Phase 4 — Version refresh (blocked on input)
1. Ingest remaining OCR parts 8–13 (fills Appendix L + any missed sections), re-run parser.
2. When an Edition 9/10 copy is supplied: re-ingest, diff section titles vs Edition 8, regenerate
   alignment matrix, deploy changed requirements.
3. Cargo Handling Manual-specific annexes (user's point 5) processed the same way.

## Verification per phase
- `bunx tsc --noEmit` clean, `bun run build` production build OK.
- DDL drift guard `scripts/validate_ddl.py` green after schema changes.
- Each new option's API hit tested against its screen (workflow step 4 checklist, `docs/ichm/qa_connectivity.md`).
- Unit + integration tests for new endpoints (instruction E steps 1–2).
