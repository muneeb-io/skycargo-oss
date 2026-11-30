#!/usr/bin/env bash
# ============================================================
# SkyCargo OSS — canonical test runner
#
# Runs ALL suites (unit + integration + security) against an ISOLATED
# test database (db/test.db). The dev/production DB (db/custom.db) is
# never touched. A bare `bun test` would run against an empty DB and
# fail on fixtures — always go through this runner.
#
# Usage:
#   bash tests/run.sh              # all suites
#   bash tests/run.sh all
#   bash tests/run.sh unit         # tests/unit only
#   bash tests/run.sh integration  # tests/integration only
#   bash tests/run.sh security     # tests/security only
#
# CI (.github/workflows/ci.yml) runs: bash tests/run.sh all
# ============================================================
set -euo pipefail
cd "$(dirname "$0")/.."

ACTION="${1:-all}"

# Absolute, machine-independent test-DB URL (computed from the project
# root — no hardcoded paths). connection_limit=1 serializes SQLite
# writes through ONE pooled connection: deterministic concurrency, no
# lock-storm retries.
TEST_DB_URL="file:$(pwd)/db/test.db?connection_limit=1&pool_timeout=60"
export TEST_DATABASE_URL="$TEST_DB_URL"
export DATABASE_URL="$TEST_DB_URL"
export NODE_ENV=test
export DEMO_AUTH=1

# Fresh isolated DB on every run — deterministic, no stale-state flakes.
rm -f db/test.db db/test.db-journal db/test.db-shm db/test.db-wal

echo "» pushing schema into isolated test DB"
bunx prisma db push --accept-data-loss --skip-generate >/dev/null

echo "» seeding fixtures"
bun prisma/seed-if-empty.ts >/dev/null

echo "» running tests: $ACTION"
case "$ACTION" in
  all)         bun test ;;
  unit)        bun test tests/unit ;;
  integration) bun test tests/integration ;;
  security)    bun test tests/security ;;
  load)        bun test tests/load ;;
  *)
    echo "unknown action: $ACTION (use all|unit|integration|security|load)"
    exit 2
    ;;
esac
