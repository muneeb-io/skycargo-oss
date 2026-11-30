#!/usr/bin/env sh
# ============================================================
# SkyCargo OSS · one-command bootstrap (noob-friendly setup)
#   sh scripts/setup.sh
#
# Idempotent: safe to re-run at any time. It
#   1. checks the toolchain (bun or node+npm),
#   2. creates .env from the template IF missing (with a fresh
#      random AUTH_SECRET baked in — never committed to git),
#   3. installs dependencies,
#   4. pushes the Prisma schema to the SQLite database,
#   5. seeds the demo dataset when the database is empty.
# ============================================================
set -eu

CD=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
cd "$CD"

say() { printf '\n\033[1;36m==>\033[0m %s\n' "$1"; }

# ---- 1. toolchain ----
if command -v bun >/dev/null 2>&1; then
  PM="bun"
elif command -v node >/dev/null 2>&1 && command -v npm >/dev/null 2>&1; then
  PM="npm"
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

# ---- 4+5. database ----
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
