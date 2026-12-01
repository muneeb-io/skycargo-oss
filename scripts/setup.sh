#!/usr/bin/env sh
# ============================================================
# SkyCargo OSS · one-command bootstrap (noob-friendly setup)
#   sh scripts/setup.sh
#
# Idempotent: safe to re-run at any time. It
#   1. checks the toolchain (bun preferred; node+npm fallback),
#   2. creates .env from the template IF missing (with a fresh
#      random AUTH_SECRET baked in — never committed to git),
#   3. installs dependencies,
#   4. pushes the Prisma schema to the SQLite database,
#   5. seeds the demo dataset — ONLY when the database is empty,
#      via prisma/seed-if-empty.ts (the intended boot seeder).
#      The full prisma/seed.ts is never run here: it is a
#      reset-and-reseed script and would double-seed a demo DB.
#
# Windows (MSYS2 UCRT64) notes:
#   · keep the project OUTSIDE Downloads/OneDrive — Turbopack
#     treats OneDrive/Defender file touches as source changes
#     and stalls on "frequent file updates" (see docs/WINDOWS_SETUP.md)
#   · install Bun first: powershell -c "irm bun.sh/install.ps1 | iex"
#     then add ~/.bun/bin to PATH — the npm/tsx fallback below
#     auto-enables ESM so top-level await still works.
# ============================================================
set -eu

CD=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
cd "$CD"

say() { printf '\n==> %s\n' "$1"; }

# ---- 1. toolchain (bun preferred — dev/build scripts call bun) ----
if command -v bun >/dev/null 2>&1; then
  PM="bun"
elif command -v node >/dev/null 2>&1 && command -v npm >/dev/null 2>&1; then
  PM="npm"
  echo "    NOTE: bun not found — npm/tsx fallback enabled." >&2
  echo "    'npm run dev' still requires bun (https://bun.sh)." >&2
  case "$CD" in
    */Downloads/*|*/OneDrive/*)
      echo "    WARNING: project is inside Downloads/OneDrive — Turbopack will" >&2
      echo "    stall on 'frequent file updates'. Move it to ~/projects (see docs/WINDOWS_SETUP.md)." >&2 ;;
  esac
else
  echo "ERROR: need either Bun (https://bun.sh) or Node.js >= 20 (https://nodejs.org)." >&2
  exit 1
fi
say "toolchain found: $PM"

# ---- 2. .env ----
if [ ! -f .env ]; then
  say "creating .env from .env.example (fresh AUTH_SECRET generated)"
  cp .env.example .env
  SECRET=$( (openssl rand -base64 48 2>/dev/null || head -c 64 /dev/urandom | base64) | tr -d '\n=/+' | cut -c1-64 )
  if [ -n "$SECRET" ]; then
    # replace the empty AUTH_SECRET line with the generated value
    sed -i.bak "s|^AUTH_SECRET=\"\"|AUTH_SECRET=\"$SECRET\"|" .env && rm -f .env.bak
  fi
  echo "    .env created (gitignored — secrets never enter the repo)"
else
  say ".env already exists — left untouched"
fi

# ---- 3. dependencies ----
say "installing dependencies"
$PM install

# ---- npm/tsx ESM scope -----------------------------------------------------
# seed-if-empty.ts uses top-level await. Under node+tsx esbuild compiles .ts
# as CommonJS unless an ESM scope exists → "Top-level await is currently not
# supported with the cjs output format". This prisma/package.json flips the
# compilation to ESM so the npm fallback works without bun.
if [ "$PM" = "npm" ] && [ ! -f prisma/package.json ]; then
  printf '{\n  "type": "module"\n}\n' > prisma/package.json
  say "created prisma/package.json (ESM scope — tsx top-level-await fix)"
fi

# ---- 4+5. database (seed ONLY when empty · seed-if-empty.ts is the boot seeder) ----
say "pushing Prisma schema (idempotent)"
if [ "$PM" = "bun" ]; then
  bunx prisma db push --skip-generate
  bun prisma generate
  say "seeding demo data (only when the database is empty)"
  bun prisma/seed-if-empty.ts
else
  npx prisma db push --skip-generate
  npx prisma generate
  say "seeding demo data (only when the database is empty)"
  npx tsx prisma/seed-if-empty.ts || echo "    (tsx unavailable — run 'npm i -D tsx' then re-run, or use bun)"
fi

say "DONE · start the app with:  $PM run dev    (http://localhost:3000)"
