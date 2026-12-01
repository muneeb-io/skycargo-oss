# Cargo Handling Notes · warehouse → NOTOC → delivery

A condensed, demo-grade summary of the handling workflow the system implements,
mapped to the IATA Cargo Handling Manual (ICHM) chapter structure already
ingested in `data/ichm/` and surfaced as in-app help (`src/lib/cargo/help-content.ts`).
Operational detail lives in the official manuals — this page only shows how each
step maps to SkyCargo OSS screens and messages.

## 1 · Book & plan (ICHM ch. 1)

- **Screen:** Operations → Export → Booking / Update Booking.
- Capacity is requested per flight; allotments (blocked space) come from
  Admin → Allotments. FFR/blocked + free-sale split lives in Aircraft Profiling.
- Every confirmed booking gets a `BKG-YYYY-#####` reference and a quoted
  charge from the M/N/Q rating engine (`src/lib/cargo/rating-engine.ts`).

## 2 · AWB & house waybills (ICHM ch. 2)

- **Screen:** Operations → Export → Full AWB.
- The AWB issues from stock (IATA prefix 555 in the demo), carries the full
  IATA Resolution 600a element set (boxes 1-22L + OCI) — see
  `src/lib/cargo/awb-600a.ts`.
- Consolidations: forwarders file **FHL** with house AWB numbers; houses are
  tracked per master (RECEIVED → CONSOLIDATED → DECONSOLIDATED → DELIVERED).

## 3 · Export acceptance — BKD → FOH → RCS (ICHM ch. 4)

- **Screen:** Operations → Flights & Load Control → Export Acceptance.
- The clerk checks the physical consignment against the FWB-fed data:
  SLAC, received pieces/weight/volume, security screening (X-Ray, ETD, K9,
  physical…), acceptance location + timestamp.
- Statuses emitted as C-IMP FSU messages (`BKD`, `FOH`, `RCS`) and any
  quantity mismatch auto-raises a discrepancy (SHORT/OVER/MISMATCH).

## 4 · Build-up & ULD control (ICHM ch. 9 + ODLN appendix)

- **Screens:** ULD Assignment, ULD Fleet, Terminal Ops.
- Serviceability check before build-up (ICHM 9.4.1), weighbridge reading,
  close-out before `LOADED` (ICHM 9.4.6), storage location + load indicators.
- Every ULD keeps an ODLN-style stage trail; damage rows are visible in the
  ULD Fleet screen.

## 5 · Load control documents

- **CARGO MANIFEST / PRE-MANIFEST** — generated per flight (pre-departure
  build preview and the final manifest), stored on the `Manifest` model.
- **NOTOC** — generated for flights carrying DGR AWBs from the AWB DGR
  details (UN number, class, packing group, CAO flag). Screen: Flights →
  detail → NOTOC.
- **AHM 780 MVT** — actual off-block / airborne / touchdown / on-block times
  ingested from pasted MVT text on the Flight Movement detail.

## 6 · Departure, arrival & delivery (ICHM ch. 10-19)

- FSU chain emitted per status: `MAN → DEP → ARR → RCF → NFD → DLV`
  (C-IMP out through EDI Routing rules; ONE Record mirror when enabled).
- Import breakdown: ULD-by-ULD receiving check (manifested vs actual) →
  discrepancy SHORT/OVER on mismatch.
- **Delivery orders** capture warehouse charges, partial releases and ICHM
  ch. 19 proof-of-delivery data (name, CNIC/ID, vehicle, signature ref).
- Warehouse charges + storage bill as **General Invoice** (WHC / STC / DOC
  lines) from the Delivery screen.

## 7 · Irregularities (ICHM ch. 18)

- Discrepancy types: MISSING, FOUND, DAMAGED, OVER, SHORT, OFFLOAD, MISMATCH.
- Offloads (full or partial) keep the AWB linked and re-manifest it on the
  next departure of the lane — the movement board shows the leg as irregular
  and the AWB timeline keeps the OFLD event.
- Claims (LOSS / DAMAGE / DELAY) ride on the affected AWBs (Finance → Billing).

## 8 · Messages produced end-to-end

| Trigger | Message | Notes |
| --- | --- | --- |
| AWB issued | FWB | Full C-IMP FWB, SITA channel |
| Houses filed | FHL | House waybill list per master |
| Acceptance | FSU BKD/FOH/RCS | Origin + destination routing rules |
| Manifest / departure | FFM / FSU MAN+DEP | Downline stations |
| Arrival / delivery | FSU ARR/RCF/NFD/DLV | Destination stations + emails |
| Schedule intake | SSIM (SSM / PIA_LOCAL) | Flights → SSIM Import |
| Movement actuals | MVT (AHM 780) | Flight Movement detail paste |

All sample data in the demo database is fictional (`555-` AWBs, `SQX`/`PK`
designators, `.example` addresses).
