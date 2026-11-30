// ============================================================
// Next.js instrumentation hook · runs ONCE when the server boots
// (next dev / next start · never during `next build`).
//
// This is the official Next.js place for server-side background
// jobs. The ONE Record auto-sync scheduler lives here so it runs
// on the server process (not in a browser tab, which would die
// with the tab and multiply across open tabs).
//
// See src/lib/cargo/autosync.ts for the worker contract: config
// is re-read from the DB every tick, so the Admin → Protocol toggle
// takes effect at runtime without a restart.
// ============================================================
export async function register() {
  // worker touches node:timers + Prisma · skip on the edge runtime
  if (process.env.NEXT_RUNTIME !== 'nodejs') return
  try {
    const { startAutoSyncWorker } = await import('@/lib/cargo/autosync')
    startAutoSyncWorker()
  } catch {
    // a failed background job must never prevent server boot;
    // event-driven ONE Record publishing still works without it
  }
}
