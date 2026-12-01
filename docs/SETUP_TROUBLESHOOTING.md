# Setup Troubleshooting · SkyCargo OSS

Chronological fixes from real first-run setups (Windows 11 / MSYS2 UCRT64,
Node 26, Bun 1.4.x, npm with install-script gating). Grouped by category —
if your install hits one of these, the fix is already shipped in the repo.

## 1 · Package manager & install scripts

**npm 404 on `tsx~`** — `npm i -D tsx~` → 404 ("name can no longer contain
special characters"). The trailing `~` is only valid inside version ranges in
package.json, not on the CLI. Fix: `npm i -D tsx`.

**npm install-scripts not approved (esbuild / Prisma binaries)** — npm gates
postinstall scripts; esbuild needs its postinstall to fetch the platform
binary (otherwise tsx fails with "esbuild binary not found") and Prisma needs
it to generate the client. Approve once:

```sh
npm install-scripts ls
npm install-scripts approve esbuild
npm install-scripts approve @prisma/client
npm install-scripts approve @prisma/engines
npm install-scripts approve prisma
npm rebuild esbuild && npx prisma generate
```

`package.json` carries the matching `allowScripts` block.

## 2 · Security audit (Prisma transitive deps)

`npm audit` reports 2 high-severity advisories pulled in via
`@prisma/config` inside Prisma 6.x:

- `deepmerge-ts < 8.0.0` — stack exhaustion merging recursive object graphs
- `effect <= 3.22.0` — ReDoS in `Schema.TemplateLiteral` compiled regex

Both are pinned by upstream Prisma ranges, so `npm audit fix` cannot resolve
them automatically. **Shipped fix**: `package.json` overrides force the
patched ranges:

```json
"overrides": {
  "deepmerge-ts": "^8.0.0",
  "effect": "^3.22.1"
}
```

After changing dependencies, run `bun install` (regenerates `bun.lock`) and
the full test suite before merging. Never use `npm audit fix --force` — it
downgrades Prisma to a broken old version.

## 3 · Bun / ESM / top-level await

**`sh scripts/setup.sh` → "Top-level await is currently not supported with
the cjs output format"** — the seed scripts use top-level `await`. With Bun
they run natively (ESM). When Bun is missing, the setup script falls back to
node + tsx, and esbuild compiles `.ts` as CommonJS → the error. **Shipped
fix**: `scripts/setup.sh` now auto-creates `prisma/package.json`
(`{"type": "module"}`) for the npm/tsx path so the seed compiles as ESM.

Recommended path: install Bun and put it on PATH:

```sh
powershell -c "irm bun.sh/install.ps1 | iex"   # → ~/.bun/bin/bun.exe
echo 'export BUN_INSTALL="$HOME/.bun"' >> ~/.bashrc
echo 'export PATH="$BUN_INSTALL/bin:$PATH"' >> ~/.bashrc
source ~/.bashrc && bun --version
```

Note: `npm run dev` still invokes Bun regardless of the seed fallback.

## 4 · Seed idempotency (P2002 / P2003 on re-run)

**Symptom**: running the seed twice crashes with
`P2002 Unique constraint failed on email` (or P2003 FK violations at
`user.deleteMany()`).

**Root cause** (two bugs, both fixed):

1. The clean-slate block in `prisma/seed.ts` was missing 15 child tables
   (`UserStation`, `UserDuty`, `GroupDutyMember`, `UserPreference`,
   `PagePresence`, `PageVisit`, `EditLock`, `Counter`, `PrintLog`,
   `UpuMailItem`, `UpuDispatch`, `Setting`, `DutyCode`, `OdlnLimit`,
   `IataManual`) — user-bound rows survived the wipe and collided with the
   fresh creates. Fixed: children are deleted before their parents, always.
2. Every UNIQUE-keyed create (participants by `code`, users by `username`,
   AWB stock) is now an upsert, so even a concurrent re-create between the
   wipe and the insert can never crash the seed.

The **boot seeder** is `prisma/seed-if-empty.ts` — it no-ops on a non-empty
database and is the only seeder `npm run dev` and `scripts/setup.sh` call.
`prisma/seed.ts` is the reset-and-reseed script (also idempotent now);
`prisma/seed-fleet.ts` generates the 500-aircraft demo network and is safe
to re-run.

## 5 · Windows filesystem / locking

**Turbopack stalls on "frequent file updates"** — running the project from
`Downloads/` or any OneDrive-synced folder makes Turbopack treat
OneDrive/Defender file touches as source changes. Move the project to
`~/projects` or `C:\dev` and add a Windows Defender exclusion for it. See
[WINDOWS_SETUP.md](WINDOWS_SETUP.md) for the robocopy move procedure
(`mv` fails on locked folders; `MSYS_NO_PATHCONV=1 robocopy /E /MOVE` works).

## 6 · Next.js version notes

`package.json` declares `next ^16.4.6` / `eslint-config-next ^16.1.1` —
these resolve on the registry and are the intended versions (the app is
developed against Next 16 / Turbopack). On Node 26 you may also see the
`DEP0205 module.register()` deprecation warning and the
"middleware file convention is deprecated, use proxy" notice — both are
non-blocking upstream migration notices (`npx @next/codemod@canary
middleware-to-proxy` if you want to move early).

## Quick health check

```sh
bun install
bunx prisma generate && bunx prisma db push
bun prisma/seed-if-empty.ts
bash tests/run.sh all      # 650+ tests, isolated test DB
bun run dev                # http://localhost:3000
```
