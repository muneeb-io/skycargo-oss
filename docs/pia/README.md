# PIA Reference Material · SSIM Samples & Cargo Docs

Demo-reference material for **PIA-style (Pakistan International Airlines) cargo
operations**: schedule files, fleet payload data and handling notes that the
SkyCargo OSS screens were shaped around.

> **IMPORTANT — ILLUSTRATIVE SAMPLES ONLY.** Everything in this folder was
> written for the open-source demo dataset. Timings, registrations, payload
> figures and manual notes are **approximate/illustrative**, built from public
> IATA formats (SSIM Appendix A/C, C-IMP, AHM) — they are **not official PIA
> documents, not real timetables, and not for operational use**.

## Contents

| File | Format | What it is |
| --- | --- | --- |
| `PIA-SSIM-SAMPLE-W26-PIA-LOCAL.txt` | SSIM "LOCAL FOR CARGO" variant | Rotation-based schedule data set (type-1/2/3/5 records with rotation & leg numbers, UTC offsets, availability windows) — imports through **Flights → SSIM Import** (format auto-detected as `PIA_LOCAL`) |
| `PIA-SSIM-SAMPLE-W26-SSM.txt` | SSIM Appendix A (simplified SSM) | Plain standard-schedule message — also imports through **Flights → SSIM Import** |
| `PIA-FLEET-PAYLOAD-REFERENCE.md` | Markdown | A319 → A380 / 737 → 747-8 payload & volume plate used by Aircraft Profiling |
| `PIA-CARGO-HANDLING-NOTES.md` | Markdown | Warehouse/NOTOC/ULD handling notes in ICHM chapter order (see `docs/ichm/` for the full IATA Cargo Handling Manual alignment) |

## How to import the SSIM sample

1. Sign in → **Operations → Flights & Load Control → Flights**.
2. Press **Import SSIM** (paste the file text or upload the `.txt`).
3. The parser reports the detected format (`PIA_LOCAL` for the rotation file,
   `SSM` for the simplified one), the period, days-of-operation and the number
   of materialised flights in the window you confirm.
4. Flights appear on **Flights** list and the **Flight Movement** board with
   STD/STA converted from the filed local times (each airport's IANA timezone,
   DST-correct — see `src/lib/cargo/tz.ts`).

Both samples were validated against the project parser: the PIA_LOCAL file
yields 22 schedule legs + 1 availability block with zero errors; the SSM file
yields 8 schedules with zero errors.

## Airline codes used in the samples

- `PK` — the two-letter designator used inside the sample files (PIA-style).
- `SQX` — the fictional SkyCargo Express designator the application itself
  books flights under (`src/lib/cargo/constants.ts`).
