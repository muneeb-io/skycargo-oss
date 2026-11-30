// ============================================================
// ONE RECORD AUTO-SYNC ENGINE
//
// Answers: "Settings main manual sync hai, auto kahan hai?"
//
// Two sync paths share ONE code path (src/lib/cargo/protocol.ts
// syncAwbToOneRecord) · no duplicated logic:
//   1. EVENT-DRIVEN (always on): AWB issuance, FSU status posts and
//      delivery release publish immediately when protocol_mode
//      includes ONE_RECORD (wired inside those API routes).
//   2. SCHEDULED CATCH-UP (this file · admin toggle): every N minutes
//      a background worker re-syncs AWBs that are either missing ONE
//      Record objects entirely or changed since the last run. This
//      heals failed event-driven publishes, catches manual DB edits
//      and keeps partner systems eventually-consistent.
//
// Design decisions (why it is built this way):
//   * Config lives in the Setting table (Admin → Protocol) so the
//     operator flips ON/OFF at runtime without a rebuild; the worker
//     re-reads config on every tick, so a toggle takes effect within
//     one scheduler interval.
//   * The worker is a singleton on globalThis: Next.js dev re-runs
//     module scope on HMR, without the guard you get one timer per
//     hot-reload (a classic duplicate-worker bug).
//   * Started from src/instrumentation.ts register() · the official
//     Next.js hook for server-side background jobs; never from a
//     client component (a browser timer would die with the tab and
//     multiply across open tabs).
//   * Every run is bounded (MAX_AWBS_PER_RUN) so a cold start on a
//     big database cannot block the event loop for minutes; the
//     watermark makes the next run pick up the remainder.
//   * Failures never throw out of the worker: sync errors are counted
//     per AWB and surfaced in last_result (Admin UI) · ONE Record
//     publishing must never break operational flow (same policy as
//     the event-driven path).
// ============================================================
import { db } from '@/lib/db'
import { syncAwbToOneRecord } from '@/lib/cargo/protocol'

const KEY_ENABLED = 'onr_auto_sync' // 'ON' | 'OFF'
const KEY_INTERVAL = 'onr_auto_sync_interval_min' // minutes (string)
const KEY_LAST_RUN = 'onr_auto_sync_last_run' // ISO timestamp of last finished run
const KEY_LAST_RESULT = 'onr_auto_sync_last_result' // JSON summary of last run

export const INTERVAL_CHOICES = [5, 10, 15, 30, 60] as const
export const MAX_AWBS_PER_RUN = 50

export interface AutoSyncConfig {
  enabled: boolean
  intervalMin: number
  lastRun: string | null
  lastResult: AutoSyncResult | null
}

export interface AutoSyncResult {
  at: string
  actor: string
  scanned: number
  synced: number
  failed: number
  awbs: Array<{ awb: string; ok: boolean; error?: string }>
  durationMs: number
}

const DEFAULT_INTERVAL = 15

async function readSetting(key: string): Promise<string | null> {
  try {
    const row = await db.setting.findUnique({ where: { key } })
    return row?.value ?? null
  } catch {
    // pre-migration DB · worker must never crash the process over config
    return null
  }
}

async function writeSetting(key: string, value: string, updatedBy: string): Promise<void> {
  await db.setting.upsert({
    where: { key },
    create: { key, value, updatedBy },
    update: { value, updatedBy },
  })
}

/** Current auto-sync configuration · defaults OFF / 15 min. */
export async function getAutoSyncConfig(): Promise<AutoSyncConfig> {
  const [enabled, interval, lastRun, lastResult] = await Promise.all([
    readSetting(KEY_ENABLED),
    readSetting(KEY_INTERVAL),
    readSetting(KEY_LAST_RUN),
    readSetting(KEY_LAST_RESULT),
  ])
  const parsedInterval = Number(interval)
  return {
    enabled: enabled === 'ON',
    intervalMin: (INTERVAL_CHOICES as readonly number[]).includes(parsedInterval)
      ? parsedInterval
      : DEFAULT_INTERVAL,
    lastRun: lastRun,
    lastResult: lastResult ? safeParse(lastResult) : null,
  }
}

function safeParse(raw: string): AutoSyncResult | null {
  try {
    return JSON.parse(raw) as AutoSyncResult
  } catch {
    return null
  }
}

/** Admin toggle · audit-logged by the API route that calls this. */
export async function setAutoSyncConfig(
  enabled: boolean,
  intervalMin: number | undefined,
  updatedBy: string,
): Promise<void> {
  await writeSetting(KEY_ENABLED, enabled ? 'ON' : 'OFF', updatedBy)
  if (intervalMin !== undefined) {
    await writeSetting(KEY_INTERVAL, String(intervalMin), updatedBy)
  }
}

/**
 * Candidates = AWBs missing a Waybill object entirely (never synced /
 * publish failed before) PLUS AWBs changed since the last completed
 * run (status events, edits). Bounded to MAX_AWBS_PER_RUN per pass.
 */
async function findCandidates(since: Date): Promise<string[]> {
  const synced = await db.oneRecordObject.findMany({
    where: { type: 'Waybill' },
    select: { awbNumber: true },
  })
  const syncedSet = new Set(synced.map((o) => o.awbNumber).filter(Boolean) as string[])

  const changed = await db.awb.findMany({
    where: {
      OR: [
        { updatedAt: { gt: since } },
        { statusEvents: { some: { eventTime: { gt: since } } } },
      ],
    },
    orderBy: { updatedAt: 'desc' },
    select: { number: true },
  })

  // never-synced first (heals gaps), then recently changed (freshness);
  // deduped, bounded so one pass stays short even on a large DB
  const missing = await db.awb.findMany({
    orderBy: { updatedAt: 'desc' },
    select: { number: true },
  })
  const ordered = [
    ...missing.filter((a) => !syncedSet.has(a.number)).map((a) => a.number),
    ...changed.filter((a) => syncedSet.has(a.number)).map((a) => a.number),
  ]
  return Array.from(new Set(ordered)).slice(0, MAX_AWBS_PER_RUN)
}

/**
 * One catch-up pass. Idempotent (upserts, version++ only on change) ·
 * safe to trigger manually ("Run now") and by the scheduler alike.
 */
export async function runAutoSyncCatchUp(actor: string): Promise<AutoSyncResult> {
  const started = Date.now()
  const cfg = await getAutoSyncConfig()
  // watermark = last FINISHED run (falls back to epoch on first run)
  const since = cfg.lastRun ? new Date(cfg.lastRun) : new Date(0)

  const candidates = await findCandidates(since)
  const results: AutoSyncResult['awbs'] = []
  let synced = 0
  let failed = 0

  for (const awbNumber of candidates) {
    try {
      await syncAwbToOneRecord(awbNumber, actor)
      synced++
      results.push({ awb: awbNumber, ok: true })
    } catch (e) {
      failed++
      results.push({ awb: awbNumber, ok: false, error: (e as Error).message })
    }
  }

  const summary: AutoSyncResult = {
    at: new Date().toISOString(),
    actor,
    scanned: candidates.length,
    synced,
    failed,
    awbs: results,
    durationMs: Date.now() - started,
  }

  // record AFTER work completes so the watermark only advances on finished runs
  await writeSetting(KEY_LAST_RUN, summary.at, actor)
  await writeSetting(KEY_LAST_RESULT, JSON.stringify(summary), actor)

  // one switchboard row per run · visible in Messaging (channel ONE_RECORD)
  await db.messageLog.create({
    data: {
      direction: 'OUT',
      messageType: 'SYNC',
      standard: 'ONERECORD',
      channel: 'ONE_RECORD',
      reference: 'AUTO-SYNC',
      status: failed === 0 ? 'SENT' : synced > 0 ? 'PARTIAL' : 'FAILED',
      content: `ONE Record auto-sync (${actor}) · scanned ${summary.scanned} · synced ${synced} · failed ${failed} · ${summary.durationMs}ms`,
    },
  })

  return summary
}

// ------------------------------------------------------------- worker

interface AutoSyncWorkerGlobal {
  __onrAutoSyncTimer?: ReturnType<typeof setInterval>
  __onrAutoSyncRunning?: boolean
}

const g = globalThis as typeof globalThis & AutoSyncWorkerGlobal

const TICK_MS = 60_000 // check due-ness once a minute

/**
 * Start the singleton scheduler (idempotent · HMR-safe via globalThis).
 * Each tick: read config from the DB, and if enabled + due, run one
 * catch-up pass as actor 'auto-scheduler'. Config changes (Admin →
 * Protocol) take effect on the next tick without a restart.
 */
export function startAutoSyncWorker(): void {
  if (g.__onrAutoSyncTimer) return // already running

  g.__onrAutoSyncTimer = setInterval(() => {
    void (async () => {
      if (g.__onrAutoSyncRunning) return // never overlap passes
      g.__onrAutoSyncRunning = true
      try {
        const cfg = await getAutoSyncConfig()
        if (!cfg.enabled) return
        const last = cfg.lastRun ? new Date(cfg.lastRun).getTime() : 0
        const dueAt = last + cfg.intervalMin * 60_000
        if (Date.now() < dueAt) return
        await runAutoSyncCatchUp('auto-scheduler')
      } catch {
        // DB not migrated yet / transient error · tick again next minute;
        // the worker's contract is to never crash the server process
      } finally {
        g.__onrAutoSyncRunning = false
      }
    })()
  }, TICK_MS)

  // don't hold the event loop open on shutdown just for this job
  g.__onrAutoSyncTimer.unref?.()
}
