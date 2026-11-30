import { PrismaClient } from '@prisma/client'

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined
  prismaPragmaDone?: boolean
}

// SECURITY/PERF FIX (P-15): 'query' logging echoed every SQL statement WITH
// bound parameters (customer PII, hashes, rates) into dev.log / stdout and
// degraded throughput under load. Opt-in only via DEBUG_QUERIES=1.
export const db =
  globalForPrisma.prisma ??
  new PrismaClient({
    log: process.env.DEBUG_QUERIES === '1' ? ['query'] : ['warn'],
  })

if (process.env.NODE_ENV !== 'production') globalForPrisma.prisma = db

// L4-2 (load fix): SQLite defaults to a rollback journal — ONE writer at a
// time across the whole database. WAL mode allows readers concurrent with
// the writer, and busy_timeout=5000 turns rare writer collisions into a
// short wait instead of an instant SQLITE_BUSY/503. PERF additions: WAL +
// synchronous=NORMAL is the SQLite-recommended pairing (fsync only at
// checkpoints, not per statement), a 16 MB page cache keeps hot tables in
// memory, and temp_store=MEMORY keeps sorts/CTEs off the disk. Idempotent,
// run once per process; every PRAGMA returns rows so it must go through
// $queryRawUnsafe (the same constraint tests/run.sh documents).
if (!globalForPrisma.prismaPragmaDone) {
  globalForPrisma.prismaPragmaDone = true
  void (async () => {
    try {
      await db.$queryRawUnsafe('PRAGMA journal_mode=WAL;')
      await db.$queryRawUnsafe('PRAGMA synchronous=NORMAL;')
      await db.$queryRawUnsafe('PRAGMA cache_size=-16000;')
      await db.$queryRawUnsafe('PRAGMA temp_store=MEMORY;')
      await db.$queryRawUnsafe('PRAGMA busy_timeout=5000;')
    } catch (e) {
      console.error('[db] WAL pragma failed (non-fatal):', e)
    }
  })()
}
