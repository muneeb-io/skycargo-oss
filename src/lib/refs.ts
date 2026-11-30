// ============================================================
// Collision-free reference allocation (security fix P-11,
// load-fix: count()+1 collided under concurrency).
// Atomic Counter table increments serialize through the SQLite
// write lock · two callers can never observe the same sequence.
// ============================================================
import { Prisma, PrismaClient } from '@prisma/client'

type TxLike = Pick<Prisma.TransactionClient, 'counter'> | PrismaClient | { counter: PrismaDelegateLike }
interface PrismaDelegateLike {
  upsert(args: unknown): Promise<{ value: number }>
}

/** Atomically increment and return the next sequence for a namespace. */
export async function nextSeq(tx: { counter: { upsert: (a: any) => Promise<{ value: number }> } }, name: string): Promise<number> {
  const row = await tx.counter.upsert({
    where: { name },
    update: { value: { increment: 1 } },
    create: { name, value: 1 },
  })
  return row.value
}

/**
 * Fallback allocation with retry-on-unique-violation.
 * seqFn must be an atomic sequence source (nextSeq).
 */
export async function createWithUniqueRef<T>(
  seqFn: () => Promise<number>,
  genRef: (seq: number) => string,
  create: (reference: string) => Promise<T>,
  maxAttempts = 6,
): Promise<T> {
  let lastError: unknown
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    try {
      // seq allocation inside try: the very first Counter upsert can itself
      // race (create-vs-create P2002) · retry heals it on attempt 2.
      const seq = await seqFn()
      return await create(genRef(seq))
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        lastError = e
        continue
      }
      throw e
    }
  }
  throw new Error('Could not allocate a unique reference · please retry')
}
