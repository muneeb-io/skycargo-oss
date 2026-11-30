# ACMS QA & Pentest Report — Round 4

**Date:** 2026-11-23 · **Scope:** reference conformance vs Champ Cargospot guides, unit/integration/security testing, pentest round 4 (with fixes), per-page customization, duty-code rights system, page-presence awareness, 1000-user simulation.

**Result line:** unit **221/221** ✓ · integration **67/67** ✓ · security **112/112** ✓ (28 new round-4 tests) · load test **0 % system errors at 1000 VUs**, concurrency-awareness **280/280 checks green**.

---

## 1. What this round added (user requirements → shipped)

| # | Requirement (user wording) | Delivered |
|---|---|---|
| 1 | "Unit testing is must" | New unit suites `tests/unit/duty.test.ts` (classification, group expansion, permit ladder), `tests/unit/prefs.test.ts` (sanitizer vs XSS/oversize/pollution). **221 unit tests green.** |
| 2 | "Integration testing" | API-route tests for duty catalog/assign/prefs/presence live in `tests/security/pentest-round4.test.ts` (route-level integration) + existing 7 integration suites. **67 green.** |
| 3 | "Follow test-first development" | All Round-4 code was written RED → GREEN: duty/prefs libs, 4 API routes, duty enforcement on aircraft-profile delete, presence fast-path, per-page Bookings prefs. Every fix below has a regression test that failed first. |
| 4 | "You are my pentester — give me points" | **Pentest Round 4** below: P4-P1…P4-P9 + two load findings (L4-1…L4-3) + one seed bug (SEED-F1). All fixed with regression tests. |
| 5 | "Discuss points one by one and fix them" | Each finding lists: attack/impact/root cause/fix/test. See §2–§4. |
| 6 | "Simulate 1000 users, har page per" | `tests/load/load-test-1000-pages.ts` — 1000 VUs across 5 stations × 12 real pages (heartbeat + snapshot + ops mix per page), 8 dedicated lock-contention pairs, 4 phases. Results §5. |
| 7 | "2 users same page — dono ko pata ho kya update ho raha / kon kaam kar raha" | **PagePresence system**: per-page presence strip (who is on the screen), live lock badges ("X editing AWB 555-…"), and an activity feed of the last 12 changes on that page's entity types. Verified under load: both users see each other and the lock holder in 56/56 pairs (280 checks total). |
| 8 | "Cargospot jitne organised user rights, mere paas nahi" | **Duty-code system** modelled on the uploaded Champ catalog: 844 codes imported from your xlsx, Cargospot prefix semantics (`_SCREEN` / `.GROUP` / `*CLIENT` / trailing-`_` superOnly), permit levels 0–9, group expansion, DUTY_CODE_CTRL permit ladder, Admin → Duty Codes screen. |
| 9 | "Har page/tool ka customize option" | **Customize menu on every page** (shell-level, 17 modules): density, delete-confirmation switch (Cargospot's right-click toggle), default query values ("Set Default Queries"), default values for new records ("Set Default Value"), Quick Links pins (sidebar favourites). Persisted per (user, page) in `UserPreference`. Bookings table is the wired reference (column hide + default status filter + confirm switch). |

---

## 2. Pentest Round 4 — findings and fixes (each = one discussion point)

### P4-P1 · Duty-catalog write without authority — **HIGH, fixed**
Attack: any AIRLINE_STAFF calls `POST /api/duty-codes` to mint a `.ROGUE` group.
Impact: privilege-model forgery.
Fix: catalog writes require ADMIN **or** duty `DUTY_CODE_CTRL` permit ≥ 2 (`requireDuty`, duty.ts). Permit 0 = read-only, permit 1 = assignment only — exactly the Admin-Guide ladder.
Test: round4 "plain AIRLINE_STAFF cannot create codes → 403".

### P4-P2 · Permit-ladder escalation — **HIGH, fixed**
Attack: holder of DUTY_CODE_CTRL permit 1 grants themselves permit 9 on `_AWB_BOOK`.
Fix: `canGrantDuty(granterPermit, requestedPermit)` — grants only ≤ own permit; the DB write never happens on refusal. Verified: stored permit stays 1 after the attack.
Test: round4 "permit 1 granting permit 2 → 403".

### P4-P3 · superOnly codes (trailing `_`) — **HIGH, fixed**
Cargospot rule: "a duty code that ends with an underscore can only be given by a user with SUPER_ access rights."
Fix: `superOnly` is derived from the prefix (never client-writable) and requires ADMIN or the `ADMIN_` duty at permit ≥ 5 (`holdsSuperDuty`). `HIST_AWB_` grant by permit-9 holder *without* ADMIN_ duty → 403, by ADMIN → 201.

### P4-P4 · Cross-tier escalation — **HIGH, fixed**
Attack: non-ADMIN grantor assigns duties **to an ADMIN user** (self-boost into the superuser tier), or revokes theirs.
Fix: only ADMIN may grant/revoke on ADMIN-role users, both in POST and DELETE assign.

### P4-P5 · Catalog integrity / injection — **MEDIUM, fixed**
Attacks: `<script>` code, `CODE; DROP TABLE User`, 41-char codes, newline codes.
Fix: `validateDutyCodeInput` — charset `A-Za-z0-9_.*-`, ≤ 40 chars, must contain an alphanumeric; `kind`/`superOnly`/`clientTag` are **derived**, not client-writable (round4 asserts a client cannot smuggle kind=CLIENT onto a `.GROUP`).

### P4-P6 · Forged duty assignments — **HIGH, fixed**
Attack: assign `TOTALLY_MADE_UP` (not in catalog) → user gains a phantom duty.
Fix: assignment requires an **active catalog row**; unknown → 422. Group assignment expands transitively with cycle guard (`expandDuties` BFS + visited-set; malformed `.A→.B→.A` terminates).

### P4-P7 · Preferences hardening — **HIGH, fixed**
Attacks and fixes, all in `sanitizePrefs` (server-side trust boundary):
- stored XSS via labels/`defaultQuery`/`defaultValues` → markup + `javascript:`/`data:text/html` **rejected** (4xx, nothing stored);
- 16 MB JSON bomb → size gate before any deep work (`PREFS_MAX_BYTES`, also re-checked after sanitize);
- prototype pollution (`__proto__`, `constructor`) → shape whitelist, unknown keys stripped;
- IDOR → the store is keyed by the **caller identity only**; no `userId` query param exists to tamper with (verified: admin's store invisible to staff);
- guest access → 401 on GET/PUT/DELETE.

### P4-P8 · Presence abuse — **MEDIUM, fixed**
- guest heartbeat/read → 401 (presence lists staff identities);
- `pageKey` validated `^[a-z][a-z0-9-]{1,31}$` (`../../settings` → 422);
- `recordRef` capped 64 chars, `<>` stripped → the XSS probe `<img src=x onerror=1>` lands as NULL;
- unbounded growth → 60 s TTL + read-filter; under load the table stays at ~(users × pages) rows.

### P4-P9 · Business-action duty refinement (new enforcement) — **MEDIUM, fixed**
Roles are coarse; duties refine them (Cargospot parity). Exemplar wired: `DELETE /api/aircraft-profiles/[id]` now also requires duty **`AIRCRAFT_TYPE_`** permit ≥ 1 ("Allow change of Aircraft Types", xlsx row 153) for non-ADMIN. Test: staff 403, ADMIN 200. More duties map the same way (see §6).

### SEED-F1 · Latent seed crash — **MEDIUM, fixed (found during QA)**
`bun prisma/seed.ts` crashed with P2003 on any DB holding CCAs/priced lines: cleanup order deleted `Awb` before its FK-restrict children `Cca` / `AwbLine` / `OtherCharge`. Fixed in `prisma/seed.ts` + `tests/helpers/fixture.ts` (children first). This is exactly the kind of "connection error" the Champ-guide conformance pass was asked to verify.

### L4-1 / L4-3 · Load-harness correctness — **fixed**
8 contention pairs initially shared ONE AWB — cross-pair 423s polluted the holder-flip signal (5 ok / 9 bad). Now each pair owns its own AWB: **56/56 clean flips**.

### L4-2 · Presence write storm under 1000 VUs — **HIGH, fixed**
Every heartbeat and every snapshot prune was a **write**; SQLite's single writer saturated (dev p50 5.7 s heartbeats). Fixes:
1. Heartbeat fast-path — fresh row + unchanged recordRef = **read** (25 s window; TTL still 60 s);
2. Prune gated to once / 5 s per process (stale rows still excluded on read);
3. **WAL + busy_timeout=5000** enabled on boot in `db.ts` (readers now run concurrent with the writer; `SQLITE_BUSY` becomes a wait, not a 503).
Post-fix load: **0 % system errors, 0 SQLITE_BUSY, 0 5xx** at every phase.

---

## 3. 1000-user simulation — "kia kia break hu raha hy"

Harness: `tests/load/load-test-1000-pages.ts` · phases warmup-50 → 250 → 500 → **PEAK-1000** · 5 stations (LHE 30 / KHI 25 / ISB 15 / DXB 15 / FRA 15) · per-VU page assignment (bookings/flights/awb/acceptance/ulds/dashboard/reports/billing/tracking/stock) · presence heartbeat+snapshot, prefs saves, duty reads, ops mix · 8 lock-contention pairs · client in-flight gate 32 (realistic WAN overlap; finding L-1 from the 2000 round).

**What broke (and what did NOT):**

| Observation | Verdict |
|---|---|
| 0 × 5xx, 0 × SQLITE_BUSY, 0 × crash, all phases (dev AND production build) | system stable under saturation |
| Throughput 73–91 req/s sustained; PEAK-1000 p50 ~10 s per request | **queue-bound saturation**, not failure: 1000 VUs demand ~2000+ req/s against a 32-slot gate + 2-CPU sandbox → Little's-Law wait. The healthy knee is **≤ ~100 concurrent active users (p50 < 1.5 s)**; 250 VUs already p50 2.7–6 s. |
| 429s: none (per-IP limiter — every VU unique IP, realistic pacing) | limiter not a bottleneck |
| domain rejections 0.6–5.6 % | correct rejections (423 lock denials), tracked separately from errors |
| presence/prefs/duty endpoints | no errors at any phase; duty catalog (844 rows) read p50 ~10 s only at PEAK (queue), fine ≤ 500 VUs |

**Concurrency-awareness verification (the core user requirement):**

| check | ok | bad |
|---|---|---|
| loser lock attempt → **423 WITH holder identity** | 56 | 0 |
| mutation while another holds lock → 423 (**no lost update**) | 56 | 0 |
| presence snapshot shows **BOTH users** on the page | 56 | 0 |
| presence snapshot shows the **lock holder** | 56 | — |
| after release, second user acquires (**holder flip**) | 56 | 0 |

Raw data: `scripts/load-results-1000-pages.json` (copy in `download/`), prior 2000-VU run in `scripts/load-results-2000.json`.

**Recommendations (queued):** run presence feed over SSE instead of polling for >500 concurrent editors; Redis limiter for multi-node; for >1k *concurrent* editors, move heartbeat storage to an in-memory ring (SQLite is single-node anyway).

---

## 4. Duty-code system — mapping to your xlsx

- Import: `scripts/parse_duty_codes.py` → `prisma/data/duty-codes.json` → seeded (844 codes; 362 SCREEN, 118 GROUP, 20 CLIENT, 344 STANDALONE, 231 superOnly).
- Model: `DutyCode` (catalog) · `GroupDutyMember` (the "Contains Duty Codes" table) · `UserDuty` (permit 0–9, grantedBy audit).
- Enforcement: `requireDuty(caller, code, permit)` — ADMIN bypasses (SUPER_ analogue); everyone else needs the DB-backed effective set (direct + group-expanded, max permit wins).
- Screen: **Admin → Duty Codes** — catalog search/filter/create + per-user grant/revoke with the effective (expanded) duty list.
- Wired enforcements (add more the same way): DUTY_CODE_CTRL on all duty routes · AIRCRAFT_TYPE_ on aircraft-profile delete.
- Demo assignment seeded: `admin` = ADMIN_/DUTY_CODE_CTRL/AIRCRAFT_TYPE_ @9 · `ops.lhe` = DUTY_CODE_CTRL @2 + .BOOKING.

## 5. Per-page customization — mapping to the Cargospot guides

Guide concept → our implementation: Query defaults (F7 defaults) → `defaultQuery` · Set Default Value → `defaultValues` · Delete Confirmation Switch → `deleteConfirm` · Quick Links → sidebar pins (dashboard prefs) · Record-List column control → `columns`/`columnOrder` (Bookings wired) · density → shell text-scale. API: `GET/PUT/DELETE /api/preferences?page=` (caller-scoped, sanitized).

## 6. Champ-guide conformance matrix (errors & connections verification)

| Cargospot flow (Airline/Admin guide) | ACMS status |
|---|---|
| Login, operator codes, RBAC visibility | ✅ (token auth + 6-role RBAC + duty layer) |
| Duty codes & permit levels (Ch.2) | ✅ Round 4 (this report) |
| Query / edit / default values / quick links | ✅ Round 4 (customization) |
| Booking → availability → allotment (KK/CA) | ✅ Bookings + Allotments (admin) |
| AWB stock, issuance, FWB/FHL/FSU messaging | ✅ Stock, AWB, Messaging, EDI routing |
| Cargo acceptance BKD→FOH→RCS | ✅ Export Acceptance |
| ULD control, build-up, load plan, manifest, NOTOC | ✅ ULDs, ULD Assignment, Flights, NOTOC engine |
| Aircraft type/default config (Station/Aircraft setup) | ✅ Aircraft Profiling (+ AIRCRAFT_TYPE_ duty) |
| Import: flight import ULD check actual vs manifested | 🟡 `ImportCheck` API/module covers the compare; dedicated Flight-Import screen pending (your backlog item) |
| Arrival re-check of warehouse charges before delivery | 🟡 charge model + GeneralInvoice engine exist; dedicated Cargo-Arrival screen pending |
| Delivery + General Invoice generation | 🟡 DeliveryOrder + GeneralInvoice APIs/prints exist; dedicated screens pending |
| Sell price / price verification levels | 🟡 Rates (M/N/Q + contracts) exist; Cargospot approval ladder (AP1–AP4 duties imported, not yet enforced) pending |
| Station settings breadth (printer paths, WAT, EU pallet…) | ⛔ out of scope for OSS core; duty catalog imported so the rights vocabulary is ready |

## 7. Regression status

`bash tests/run.sh all` → **unit 221 ✓ · integration 67 ✓ · security 112 ✓** (0 fail). Production `next build` clean; `tsc --noEmit` clean; root page + all 4 new API endpoints smoke-tested live.

## 8. Next steps (backlog, unchanged)

1. Pending import-flow screens (Flight Import / Cargo Arrival / Delivery / Gen-Invoice pages) — engines + APIs already exist, screens remain.
2. SSE presence feed + Socket.io consolidation.
3. Duty enforcement on remaining sensitive actions (EMBARGO override, CASS run, price verification AP1–AP4).
4. participants edit UX (old backlog task A) now overlaps the Duty-Codes admin screen — fold in there.
