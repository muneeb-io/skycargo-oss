// Test environment — isolated test DB so the dev/seed DB is never touched.
// connection_limit=1: SQLite serializes writes through ONE pooled connection
// (WAL set separately by tests/run.sh) — deterministic concurrency, no
// lock-storm retries.
process.env.NODE_ENV = 'test'
// Portable fallback — Prisma resolves RELATIVE SQLite URLs against the
// prisma/ folder (schema location), so ../db/ = project-root db/. Works on
// any machine. tests/run.sh overrides this with an absolute computed URL.
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? 'file:../db/test.db?connection_limit=1&pool_timeout=60'
process.env.DEMO_AUTH = '1' // security tests exercise demo-mode behaviour explicitly
// TEST ONLY: the ftp:// SSIM tests run a local FTP server on loopback, which
// the production SSRF guard (lib/cargo/ssrf-guard.ts) rightly blocks. This
// flag exists solely in the test process — never set it in a deployment.
process.env.SSRF_ALLOW_PRIVATE = '1'
delete process.env.DEBUG_QUERIES
export {}
