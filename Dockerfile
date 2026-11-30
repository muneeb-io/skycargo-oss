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
ENV NODE_ENV=production
ENV DATABASE_URL=file:/app/db/custom.db
RUN mkdir -p /app/db
COPY --from=builder /app/.next/standalone ./
COPY --from=builder /app/.next/static ./.next/static
COPY --from=builder /app/public ./public
COPY --from=builder /app/prisma ./prisma
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=5s --start-period=25s --retries=5 \
  CMD node -e "fetch('http://localhost:3000/api').then(r=>process.exit(0)).catch(()=>process.exit(1))"
# Idempotent boot: sync schema → seed demo data if empty → serve.
CMD ["sh", "-c", "prisma db push --skip-generate --accept-data-loss && node seed-run.mjs && node server.js"]
