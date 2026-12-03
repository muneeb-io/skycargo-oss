# Changelog

## v2.0.1 — operator-setup hardening · airline master · demo rebrand

### Setup & environment (operator first-run fixes)
- `package.json`: dependency overrides for the two high-severity Prisma
  transitive advisories (`deepmerge-ts ^8.0.0`, `effect ^3.22.1`) — run
  `bun install` to sync `bun.lock`, then the test suite.
- `prisma/seed.ts`: the full demo seeder is now **idempotent** — the
  clean-slate block deletes 15 previously-missed child tables
  (UserStation, UserDuty, GroupDutyMember, UserPreference, PagePresence,
  PageVisit, EditLock, Counter, PrintLog, UpuMailItem, UpuDispatch, Setting,
  DutyCode, OdlnLimit, IataManual) in FK-safe order, and every UNIQUE-keyed
  create is an upsert. Re-running the seed can no longer crash with
  P2002/P2003.
- `scripts/setup.sh`: prefers Bun, warns when the project sits inside
  Downloads/OneDrive (Turbopack file-watch stalls), auto-creates
  `prisma/package.json` (`{"type":"module"}`) so the node+tsx fallback
  compiles the seed ESM — no more "top-level await is not supported with
  the cjs output format".
- Docs: `docs/SETUP_TROUBLESHOOTING.md` (full first-run fix log, grouped)
  and `docs/WINDOWS_SETUP.md` (UCRT64 toolchain, Defender/OneDrive
  guidance, MSYS_NO_PATHCONV robocopy move procedure).
- CI: fixed the invalid workflow file (`branches: ain]` → `branches: [main]`)
  — every commit's check suite was failing on a YAML parse error, not tests.

### New: Airline master (Admin → Airlines)
- New `Airline` model + `/api/airlines` (GET/POST/PATCH, `master.manage`
  gated, unique 2-letter designator + 3-digit AWB accounting prefix per
  IATA Resolution 600a).
- Admin console gained an **Airlines** tab (add/edit dialog + table) in the
  same pattern as the Airports tab; both seeders plant the operator's own
  carrier (SQX · 555) plus fictional interline partners.

### Agent account screen (Admin → Agent Account)
- The create/edit dialog is wider (`sm:max-w-3xl` beats the shadcn default
  `sm:max-w-lg`) and no longer overlaps: the office select truncates,
  the "Until date" label stays on one line. Creating an agent through the
  UI verified end-to-end.

### SSIM format token rebrand (breaking for stored rows)
- The airline-local "LOCAL FOR CARGO" SSIM format token is now stored as
  `LOCAL_CARGO` across the parser, the import API, the schema comment and
  the tests. Any SQLite row with an older `source` value should be
  re-seeded (the demo seeders do this automatically).
- The SSIM/MVT demo fixtures switched to the fictional `SQX` designator and
  `XX-C**` tails; the integration suite no longer reads a real operator
  file from disk — it generates a deterministic 2,668-record W26 season
  file (2,646 legs + 22 availability blocks) in-process. CI no longer needs
  machine-local fixtures.

### Screenshots
- README screenshot grid now includes the **Flight Movement board**
  (tails × timeline with connections + irregularity highlighting) alongside
  the dashboard, AWB 600a, flights, tracking and reports shots.

## v2.0.0 — initial public release
