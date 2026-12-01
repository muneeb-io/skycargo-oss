/**
 * TIME DISPLAY MODES (user spec: "system main time k 3 option do")
 * ---------------------------------------------------------------
 * The operator picks how every timestamp in the system renders:
 *
 *   BASE   — the sign-in station's local time (user.station), shown for
 *            EVERY event regardless of where it happened. "jis station
 *            say main login hun, wahan ka time sab jagah".
 *   LOCAL  — each event renders in the LOCAL time of ITS station:
 *            origin events in origin time, destination events in
 *            destination time. "origin per origin wala, destination
 *            per destination wala local time".
 *   UTC    — everything in Zulu (C-IMP / SSIM wire convention).
 *
 * The choice is a browser-local preference (localStorage, no server
 * round-trip) shared by every module through a tiny external store —
 * modules subscribe with useSyncExternalStore so a mode switch re-renders
 * all mounted screens at once, exactly like the dark-mode toggle.
 */

export type TimeMode = 'BASE' | 'LOCAL' | 'UTC'

const STORAGE_KEY = 'skycargo-time-mode'

let mode: TimeMode = 'BASE'
let hydrated = false
const listeners = new Set<() => void>()

function hydrate() {
  if (hydrated || typeof window === 'undefined') return
  hydrated = true
  try {
    const v = window.localStorage.getItem(STORAGE_KEY)
    if (v === 'BASE' || v === 'LOCAL' || v === 'UTC') mode = v
  } catch {
    /* storage optional (private mode) */
  }
}

function emit() {
  for (const fn of listeners) fn()
}

export function getTimeMode(): TimeMode {
  hydrate()
  return mode
}

export function setTimeMode(next: TimeMode) {
  mode = next
  hydrated = true
  try {
    window.localStorage.setItem(STORAGE_KEY, next)
  } catch {
    /* storage optional */
  }
  emit()
}

/** useSyncExternalStore-compatible subscription (stable reference). */
export function subscribeTimeMode(onChange: () => void): () => void {
  hydrate()
  listeners.add(onChange)
  return () => {
    listeners.delete(onChange)
  }
}

/** SSR snapshot — the header select renders before hydration completes. */
export function getServerTimeMode(): TimeMode {
  return 'BASE'
}

export const TIME_MODE_LABELS: Record<TimeMode, string> = {
  BASE: 'Base station time',
  LOCAL: 'Local station time',
  UTC: 'UTC (Zulu)',
}

export const TIME_MODE_HINTS: Record<TimeMode, string> = {
  BASE: 'Every timestamp shows YOUR sign-in station time, everywhere on the board.',
  LOCAL: 'Each timestamp shows the local time of its own station — origin at origin, destination at destination.',
  UTC: 'All timestamps in UTC / Zulu — the C-IMP and SSIM wire convention.',
}
