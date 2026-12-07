# Changelog

## [2.0.2] — 2026-12-07 · Security & OSS-readiness hardening (audit round 2)

### Fixed
- **AGENT cross-tenant reads** (`AUDIT-R2-2.1`): house AWBs, claims, discrepancies and delivery-order detail are now participant-scoped for AGENT logins (previously any agent could read every tenant's consignee/claim data).
- **Demo-header auth gate** (`AUDIT-R2-1.3`): `x-user-role` demo impersonation now requires explicit `DEMO_AUTH=1`; the `NODE_ENV !== 'production'` fallback was removed (network-reachable dev servers were a zero-credential ADMIN endpoint).
- **SSIM import DoS cap** (`AUDIT-R2-EXH-1`): one import can no longer materialize an unbounded schedule season — capped at `SSIM_MAX_SPAN_DAYS` (default 400).
- **Rate-limiter bypass** (`AUDIT-R2-EXH-2`): compose now binds port 3000 to `127.0.0.1` by default (`APP_BIND` override) so XFF-spoofing via direct-to-port access is not possible.
- **Tracking mini-service** (`AUDIT-R1-HIGH-1`): socket.io now restricts CORS via `TRACKING_ALLOWED_ORIGINS` and supports a required handshake token (`TRACKING_TOKEN`).
- **Docker**: image runs as non-root user `skycargo`; `--accept-data-loss` removed from the boot path (`PRISMA_DB_PUSH_FLAGS` opt-in); postgres password no longer defaults in compose.
- **CI**: least-privilege `permissions: contents: read` added, plus the `tsc --noEmit` typecheck step that SECURITY-AUDIT.md claimed.
- **aircargo/run.sh**: fixed `AIRCARCO_DB` typo.

### Added
- `CODE_OF_CONDUCT.md`, `SECURITY.md` (disclosure policy + operator hardening notes).
- `.env.example` entries for `TRACKING_TOKEN`, `TRACKING_ALLOWED_ORIGINS`, `SSIM_MAX_SPAN_DAYS`.
- README: expanded badge set, honest known-limitations section (C-IMP subset, db-push migration strategy, aircargo/ dual-backend clarification).

### Chores
- Removed committed runtime artifacts (`aircargo/data/*.db-wal/-shm`, `aircargo/reports/`, `scripts/load-results*.json`) and gitignored them.
- Demo seed contact data anonymized: emails moved to `*.example` domains, phone numbers use the reserved fictional `+92 … 555 01xx` range.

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
