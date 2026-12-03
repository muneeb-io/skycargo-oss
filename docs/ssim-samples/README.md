# SSIM Reference Samples · Local-Cargo Formats & Cargo Docs

Demo-reference material for **fictional airline cargo operations**: schedule
files, fleet payload data and handling notes that the SkyCargo OSS screens
were shaped around. Airline designators inside the samples are fictional
(`SQX` — the demo carrier SkyCargo Express).

> **IMPORTANT — ILLUSTRATIVE SAMPLES ONLY.** Everything in this folder was
> written for the open-source demo dataset. Timings, registrations, payload
> figures and manual notes are **approximate/illustrative**, built from public
> IATA formats (SSIM Appendix A/C, C-IMP, AHM) — they are **not official
> documents of any airline, not real timetables, and not for operational use**.

## Contents

| File | Format | What it is |
| --- | --- | --- |
| `SSIM-SAMPLE-W26-LOCAL-FOR-CARGO.txt` | SSIM "LOCAL FOR CARGO" variant | Rotation-based schedule data set (type-1/2/3/5 records with rotation & leg numbers, UTC offsets, availability windows) — imports through **Flights → SSIM Import** (format auto-detected as `LOCAL_CARGO`) |
| `SSIM-SAMPLE-W26-SSM.txt` | SSIM Appendix A (simplified SSM) | Plain standard-schedule message — also imports through **Flights → SSIM Import** |
| `FLEET-PAYLOAD-REFERENCE.md` | Markdown | A319 → A380 / 737 → 747-8 payload & volume plate used by Aircraft Profiling |
| `CARGO-HANDLING-NOTES.md` | Markdown | Warehouse/NOTOC/ULD handling notes in ICHM chapter order (see `docs/ichm/` for the full IATA Cargo Handling Manual alignment) |

## How to import the SSIM sample

1. Sign in → **Operations → Flights & Load Control → Flights**.
2. Press **Import SSIM** (paste the file text or upload the `.txt`).
3. The parser reports the detected format (`LOCAL_CARGO` for the rotation
   file, `SSM` for the simplified one), the period, days-of-operation and the
   number of materialised flights in the window you confirm.
4. Flights appear on **Flights** list and the **Flight Movement** board with
   STD/STA converted from the filed local times (each airport's IANA timezone,
   DST-correct — see `src/lib/cargo/tz.ts`).

Both samples were validated against the project parser: the LOCAL FOR CARGO
file yields 22 schedule legs + 1 availability block with zero errors; the SSM
file yields 8 schedules with zero errors.

## Airline codes used in the samples

- `SQX` — the fictional SkyCargo Express designator the samples and the
  application itself use (flight numbers `SQX101+`, tails `XX-C**`).
