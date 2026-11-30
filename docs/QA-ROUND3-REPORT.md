# QA Round 3 — User-Reported Findings (RCA + Fixes + Regression Lock)

**Date:** 2026-11-03 · **Trigger:** user caught 2 defects after the earlier test rounds
**Verdict:** both findings CONFIRMED → FIXED → regression-locked with automated tests → verified live.

---

## Finding #1 — "AWB jo mny dia print krny per phr bhi old file a rahi hy"

**RCA:** the print builder `awbFormHtml()` (src/lib/cargo/print-docs.ts) rendered a
*summarized table layout* invented during the first build — not the standard
IATA Air Waybill document the user shared (`upload/Air waybill form.pdf`).

**Fix (QA-R3-1):**
- New dedicated module `src/lib/cargo/print-docs-awb-form.ts` — a faithful replica of the
  standard AWB paper form ("Air Consignment note"), band by band:
  1. Shipper's Name and Address · Shipper's Account Number · *Not negotiable / Air Waybill
     (Air Consignment note) / issued by / Copies 1,2 and 3 …*
  2. Consignee's Name and Address · Consignee's Account Number · Conditions of Contract (full paragraph)
  3. Issuing Carrier's Agent Name and City · Agent's IATA Code · Account No. · Accounting Information
  4. Airport of Departure (Addr. of First Carrier) and Requested Routing · Reference Number ·
     Optional Shipping Information
  5. To / By First Carrier / Routing and Destination / To / By / To / By · Currency · CHGS Code ·
     **WT/VAL PPD-COLL** · **Other PPD-COLL** (ticked checkboxes) · Declared Value for Carriage (NVD) ·
     Declared Value for Customs (NVV)
  6. **Airport of Destination (thick box, as on paper)** · Flight/Date (DDMMMYY) ·
     For Carrier Use Only · Flight/Date · Amount of Insurance (NIL) · INSURANCE notice
  7. Handling information + SCI box + (For U.S.A. use only) export notice
  8. Goods grid: No of Pieces RCP · Gross Weight · kg/lb boxes · Rate Class / Commodity Item No. ·
     Chargeable Weight · Rate · Charge · Total · Nature and Quantity of Goods (incl. Dimensions or Volume)
  9. Charges staircase: Prepaid | Weight Charge | Collect · Valuation Charge · Tax ·
     Total Other Charges Due Agent · Total Other Charges Due Carrier · Total Prepaid / Total Collect ·
     Currency Conversion Rates · CC Charges in Dest. Currency · For Carrier's Use only at Destination ·
     Charges at Destination · Total Collect Charges — plus Other Charges list, Shipper DG certification,
     Signature of Shipper or his Agent, Executed on (date) at (place), Signature of issuing Carrier or its Agent.
- Old layout deleted (no `title-strip` / `awb-grid` artifacts left).
- Print menu label updated: **"Standard AWB (paper form)"**.
- Reference sample rendered from the same template: `download/AWB_print_standard_form.html`.

**Regression lock:** `tests/unit/awb-print-form.test.ts` (15 tests) — every box label of the
paper form, PPD/COLL election, NVD/NVV, DDMMMYY dates, DGR note, XSS escaping, and an explicit
test that the OLD layout cannot come back.

---

## Finding #2 — "admin waly action bhi sub k liay available hain — user right management bari mistake"

**RCA (server):** 13 handlers across 7 route files had **no `authorize()` gate at all** —
they were callable unauthenticated (the pentest rounds covered other routes, these were missed):

| Route | Was open | Now gated with |
|---|---|---|
| `POST /api/flights/import-ssim` | anyone could rewrite the schedule | `schedule.import` |
| `GET/PATCH /api/bookings/[id]` | read/amend any booking | `booking.read` / `booking.update` (+ own-scope for AGENT) |
| `GET/POST/PATCH /api/flights/[id]/loadplan` | read/assign ULD load plan | `flight.read` / `uld.manage` |
| `GET /api/flights/[id]/manifest` (+persist) | build/store official manifest | `flight.read` / `flight.manifest` |
| `POST/GET /api/flights/[id]/notoc` | issue the DGR legal doc | `flight.notoc` / `flight.read` |
| `GET /api/billing/cass/[id]/file` | download CASS financial file | `report.read` |
| `POST /api/rates/quote` | tariff engine | `quote.read` |

**RCA (UI):** the sidebar rendered all 15 modules for every role; admin dialogs
(Register Participant / Impose Embargo / Create Allotment) had no role check.

**Fix (QA-R3-2):**
- `MODULE_ACCESS` matrix (src/lib/cargo/constants.ts) maps every sidebar module to the
  permission it needs; the shell hides modules the role lacks and shows an
  **Access denied** panel on deep-links (e.g. GUEST → `#/admin`).
- Admin module: Register Participant (`participant.manage`), Impose Embargo + toggle
  (`embargo.manage`), Create Allotment (`allotment.create`), lock Take-over (`user.manage`) —
  hidden for roles without the permission, with a "Read-only" hint instead.
- Flights module: Import SSIM button visible to AIRLINE_STAFF/ADMIN only.
- RBAC additions: AIRLINE_STAFF + `quote.read`, `billing.read/manage`; GHA + `flight.manifest`.
- New demo persona **GUEST (public tracking)** in the role picker — shows the gating live.

**Regression lock:** `tests/security/rbac-enforcement.test.ts` (28 tests) — guest/agent/gha
401/403 on every previously-open endpoint, ownership scope (AGENT can amend only own
participant's booking), and the full module-visibility matrix.

---

## Evidence

- Full suite: **312 passed / 0 failed** (bun test, 23 files).
- Live smoke (production build, port 3000):
  - `POST /api/flights/import-ssim` no auth → **401**; AGENT → **403**; staff → **201**
  - `POST /api/users` GHA → **403**
  - `GET /api/billing/cass/xxx/file` no auth → **401**
  - `POST /api/rates/quote` no auth → **401**
- UI: AGENT sidebar = 10 modules (no Admin/Billing/Messaging/Reports); GUEST = Dashboard +
  Live Tracking only + Access-denied on `#/admin`; SSIM button absent for AGENT, present for ADMIN.
- AWB print: browser render of the new template visually matches `upload/Air waybill form.pdf`.

## Files touched

- `src/lib/cargo/print-docs-awb-form.ts` (new), `src/lib/cargo/print-docs.ts`, `src/components/cargo/PrintDocs.tsx`
- `src/lib/cargo/constants.ts`, `src/lib/cargo/client-api.ts` — wait, `src/components/cargo/client-api.ts`
- `src/app/page.tsx`, `src/components/cargo/Admin.tsx`, `src/components/cargo/Flights.tsx`
- API gates: bookings/[id], flights/import-ssim, flights/[id]/loadplan, flights/[id]/manifest,
  flights/[id]/notoc, billing/cass/[id]/file, rates/quote
- Tests: `tests/unit/awb-print-form.test.ts` (new), `tests/security/rbac-enforcement.test.ts` (new),
  `tests/unit/awb-600a.test.ts` (assertions updated to the standard-form contract)
