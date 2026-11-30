# Security Audit — SkyCargo OSS (website tier)

**Date:** 2026-11-11 · **Scope:** Next.js app (`src/`, API routes, middleware) with cross-references to the FastAPI backend in `aircargo/`.
**Method:** static review (grep-assisted), live probes (curl), dependency audit (`npm audit`), regression tests (`tests/security/`, `tests/unit/`).
Each finding below maps to the 20-point public security checklist. Statuses: **DONE** (implemented + evidence), **FIXED THIS ROUND**, **N/A** (with justification), **ROADMAP** (planned work).

| # | Check | Status | Evidence / fix |
|---|-------|--------|----------------|
| 1 | SQL injection | **DONE** | Zero `\\$queryRaw` / `\\$executeRaw` calls in `src/` (grep-verified). All queries go through Prisma's parameterized engine. Zod validates every request body before it reaches the DB. `tests/security/pentest*.test.ts` include injection-shaped payloads (quotes, parens, SQLite pragmas) expecting clean 4xx. |
| 2 | XSS | **DONE** | React escapes all interpolated output. The single `dangerouslySetInnerHTML` (`ui/chart.tsx`) injects **static theme CSS**, never user data (verified by reading the sink). No `eval`, no `document.write`. C-IMP messages render inside `<pre className="teletext">` as text nodes. |
| 3 | CSRF | **DONE (by design)** | No cookie sessions: auth is either a Bearer token (explicit `Authorization` header) or demo role headers set by the UI itself. Browsers do not auto-attach these cross-site, so the classic CSRF primitive does not exist. `POST /api/auth/login` returns JSON, sets no cookie. |
| 4 | Insecure file uploads | **FIXED THIS ROUND** | SSIM ingest accepts multipart files: 20 MB hard cap (`MAX_UPLOAD_BYTES`), extension-agnostic content parsing, size checked before buffering (`file.size`), then re-capped during stream read. Direct JSON path is Zod-capped. **New:** the `ftp://` fetch path now passes an SSRF guard (see #16). |
| 5 | IDOR / BOLA | **DONE** | Every mutation calls `authorize()` server-side; AGENT-scoped actions go through `scopeParticipantId()` (403 on cross-tenant ids). `tests/security/rbac-enforcement.test.ts` + `pentest-round2/3` lock the matrix: agent A cannot read agent B's AWB/booking (403, was 200 pre-fix). |
| 6 | Missing rate limiting | **DONE** | `src/middleware.ts`: global fixed-window limiter on `/api/*` (600 read / 120 write per IP per minute, trusted-IP extraction via `lib/ip.ts` — first-XFF spoofing fixed). Login limiter: 8 attempts / 5 min / user+IP. Presets in `lib/ratelimit.ts`. |
| 7 | Insecure JWT secrets | **DONE** | Session tokens are HMAC-SHA256 with `AUTH_SECRET` **required ≥32 chars in production**; dev uses a random per-boot secret (source knowledge is useless). PENTEST-F1 regression: forging tokens with the old source-known secret now fails (`pentest-round3.test.ts` F1). |
| 8 | Exposed API secrets | **DONE** | `.env` holds only `DATABASE_URL` (local SQLite). No third-party keys exist. Error sanitizer (`lib/api.ts`) strips internal Prisma/JS signatures before responses; Zod issues are client-safe. |
| 9 | Weak password hashing | **DONE** | `lib/auth.ts` uses salted **scrypt** (N=16384 defaults, 64-byte key, `timingSafeEqual` compare). No plaintext, no unsalted hashes anywhere (grep). |
| 10 | Missing MFA | **ROADMAP** | N/A for a demo with role-switcher auth; the production path (`POST /api/auth/login`) is where TOTP would attach. Tracked as roadmap; not fake-implemented. |
| 11 | Overly permissive CORS | **DONE (default)** | No CORS headers are configured anywhere — the browser same-origin policy applies unchanged, so no third-party origin can read API responses. `next.config.ts` adds no `headers()` overrides. |
| 12 | Auth tokens in localStorage | **DONE (by design)** | The demo role switcher stores a *role name* (not a credential) in localStorage; real tokens live only in client memory after `POST /api/auth/login`. Documented in Privacy Policy §1. Demo headers are never honored in production builds unless `DEMO_AUTH=1` is explicitly set (`lib/auth.ts` two-gate check). |
| 13 | Client-side-only permission enforcement | **DONE** | UI hiding is cosmetic; every route re-checks with `authorize()`/`authorizeRead()`. New EDI routes follow the pattern (`edi.manage` = ADMIN only, re-verified server-side). `pentest-round3.test.ts` asserts forged `x-user-role: ADMIN` values outside canonical roles fail closed to GUEST. |
| 14 | Missing row-level security | **DONE (app-level)** | SQLite has no RLS engine; tenant isolation is enforced in the data access layer: `scopeParticipantId()` + ownership filters on every AGENT query. The FastAPI tier (PostgreSQL target) keeps the same contract. |
| 15 | Unverified webhook signatures | **N/A + guarded** | The website exposes no inbound webhook endpoints. ONE Record / SITA inbound traffic terminates at the FastAPI tier (JWT RS256 + participant allow-list). Outbound stored endpoints (ONERECORD/WEBHOOK) must be https public URLs (Zod-enforced in `api/edi/addresses`). |
| 16 | SSRF | **FIXED THIS ROUND** | New `lib/cargo/ssrf-guard.ts`: DNS resolve once → block private/loopback/link-local/CGNAT/metadata ranges (IPv4 + IPv6, mapped-v4 handled) → dial the **validated IP** for both control and data sockets (anti-rebinding). Unit-locked in `tests/unit/ssrf-guard.test.ts`. Stored https endpoints reject IP-literal/localhost hosts. |
| 17 | Exposed source maps | **DONE** | `productionBrowserSourceMaps: false` (explicit in `next.config.ts`); no `.map` files under `public/`. Dev-only maps never ship in the standalone build. |
| 18 | Default credentials | **DONE** | Demo users seed with `demo123` **explicitly for the RBAC demo** (visible in the UI copy, gated by the demo-header two-gate). Production checklist (README) says: wipe seed users + set `AUTH_SECRET`. `seed_credentials.json` exists only inside the backend test fixtures. |
| 19 | Sensitive data in logs | **DONE** | No `console.log` of tokens/passwords (grep-verified). FTP client strips credentials from URLs before any error/log path. `dev.log`/`server.log` are process-local, not served (only `/api` + public assets are routed). |
| 20 | Vulnerable dependencies | **FIXED THIS ROUND** | `npm audit`: **25 → 0** findings. Upgraded `next 16.1.3 → 16.4.6`, `zod 4.0.2 → 4.6.7` (memory-exhaustion advisory GHSA-mrhx-c7xc-m3w5), `next-auth → 4.24.15`; **removed 5 unused scaffold deps** that carried the rest (`@mdxeditor/editor`, `next-auth` at runtime, `next-intl`, `react-syntax-highlighter`, `sharp` — zero imports verified before removal). |

## Verification commands

```bash
npm audit --omit=dev                    # 0 findings after fixes
bun test tests/unit                     # 193 pass (incl. ssrf-guard, edi-routing)
bun test tests/security                 # pentest regressions
rg -n '\$queryRaw|dangerouslySetInnerHTML' src/   # two known, safe/hardened sinks only
```

## Residual risk (honest list)

1. **MFA** is not implemented (roadmap for the production auth path).
2. **In-memory rate limiters** are single-node; multi-node deployments must swap in Redis (interface already matches the FastAPI tier).
3. **Demo header auth** is a demo affordance — the two-gate (`DEMO_AUTH=1` or non-production `NODE_ENV`) is the only thing that makes it safe; production must run with neither.
4. `typescript.ignoreBuildErrors: true` stays from the scaffold — typecheck is run separately in CI (`tsc --noEmit`), but a stricter build would catch type drift at build time.
