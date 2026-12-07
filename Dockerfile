# ============================================================
# SkyCargo OSS · production image (noob-friendly: `docker compose up`)
#
#   build   : bun installs + prisma generate + next build (standalone)
#             + the seed entrypoint bundled to plain JS for node
#   runtime : node:22-slim (official, has `node`) + the prisma CLI
#             baked in so `db push` at boot NEVER needs the network
#   boot    : prisma db push (idempotent schema sync) → seed-if-empty
#             (demo data only when the DB is empty) → server.js
# ============================================================

# ---------- deps ----------
FROM oven/bun:1 AS deps
WORKDIR /app
COPY package.json bun.lock ./
COPY prisma ./prisma
RUN bun install --frozen-lockfile

# ---------- build ----------
FROM oven/bun:1 AS builder
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN bunx prisma generate
ENV NODE_ENV=production
# Next standalone build (portable, no dev deps at runtime)
RUN bun run build
# Bundle the seed guard for the node runtime (TS → plain JS; @prisma/client
# stays external — the standalone output already ships it in node_modules)
RUN bun build prisma/seed-if-empty.ts --target=node --external @prisma/client \
      --outfile .next/standalone/seed-run.mjs

# ---------- runtime ----------
FROM node:22-slim AS runner
WORKDIR /app
# prisma CLI (db push at boot) + openssl (schema engine dependency)
RUN npm i -g prisma@6.11.1 \
 && apt-get update -y && apt-get install -y --no-install-recommends openssl \
 && rm -rf /var/lib/apt/lists/*
# SECURITY FIX (AUDIT-R2-CLD-3): run as a non-root user; /app/db stays
# writable for the SQLite volume. Root is no longer needed at runtime.
RUN groupadd -r skycargo && useradd -r -g skycargo skycargo \
 && mkdir -p /app/db && chown -R skycargo:skycargo /app
ENV NODE_ENV=production
ENV DATABASE_URL=file:/app/db/custom.db
RUN mkdir -p /app/db
COPY --from=builder /app/.next/standalone ./
COPY --from=builder /app/.next/static ./.next/static
COPY --from=builder /app/public ./public
COPY --from=builder /app/prisma ./prisma
USER skycargo
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=5s --start-period=25s --retries=5 \
  CMD node -e "fetch('http://localhost:3000/api').then(r=>process.exit(0)).catch(()=>process.exit(1))"
# Idempotent boot: sync schema → seed demo data if empty → serve.
# SECURITY FIX (AUDIT-R2-CLD-1): `--accept-data-loss` removed from the boot
# path — a schema drift between image versions could silently destroy data on
# the persistent volume. Set PRISMA_DB_PUSH_FLAGS=--accept-data-loss in the
# environment ONLY when you knowingly accept a destructive schema change.
CMD ["sh", "-c", "prisma db push --skip-generate ${PRISMA_DB_PUSH_FLAGS:-} && node seed-run.mjs && node server.js"]
