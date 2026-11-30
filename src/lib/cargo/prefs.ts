// ============================================================
// PER-PAGE USER PREFERENCES · the customization engine
//
// "mery software k ander jitny bhi page or tool batay hain sub ko
//  customize krny ka option banao" — every page/tool gets a Customize
// menu whose state persists per (user, page). The feature set mirrors
// the Cargospot UI conventions documented in the Admin/User guides:
//   · column visibility + order          (Record List panes)
//   · density                            (comfortable form ergonomics)
//   · Set Default Value  → defaultValues (auto-fill on new records)
//   · Set Default Queries → defaultQuery (pre-filled query mode)
//   · Delete Confirmation Switch → deleteConfirm (right-click toggle)
//   · Quick Links → quickLinks           (favourite screens shortcuts)
//   · labels → customLabels              (site vocabulary overrides)
//
// SECURITY: the blob is client-supplied JSON. sanitizePrefs() is the
// trust boundary — it caps size/depth/shape, strips unknown keys
// (prototype-pollution resistant), restricts quickLinks to real module
// ids and REJECTS markup/scheme payloads so a stored XSS can never be
// replayed into another user's DOM.
// ============================================================
import { MODULE_ACCESS } from './constants'

export const PREFS_MAX_BYTES = 16 * 1024
export const PREFS_MAX_ENTRIES = 40
export const MAX_VALUE_LEN = 120

export const PAGE_KEY_RE = /^[a-z][a-z0-9-]{1,31}$/

const KEY_RE = /^[A-Za-z0-9_]{1,40}$/
const DENSITIES = ['normal', 'compact', 'comfortable'] as const

export interface ColumnPref {
  hidden?: boolean
  width?: number
}

export interface PagePrefs {
  density: (typeof DENSITIES)[number]
  columns: Record<string, ColumnPref>
  columnOrder: string[]
  defaultQuery: Record<string, string>
  defaultValues: Record<string, string>
  deleteConfirm: boolean
  quickLinks: string[]
  labels: Record<string, string>
}

export const DEFAULT_PAGE_PREFS: PagePrefs = {
  density: 'normal',
  columns: {},
  columnOrder: [],
  defaultQuery: {},
  defaultValues: {},
  deleteConfirm: true,
  quickLinks: [],
  labels: {},
}

const MODULE_IDS: ReadonlySet<string> = new Set(Object.keys(MODULE_ACCESS))

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

/** Cargospot fields are operational text — markup and URL schemes are hostile. */
function assertSafeText(value: string, field: string): void {
  if (/[<>`"']/.test(value) || /javascript:/i.test(value) || /data:text\/html/i.test(value)) {
    throw new Error(`Invalid characters in preference ${field}`)
  }
}

function pickStringMap(input: unknown, field: string, maxLen: number): Record<string, string> {
  const out: Record<string, string> = {}
  if (!isPlainObject(input)) return out
  const keys = Object.keys(input).slice(0, PREFS_MAX_ENTRIES)
  for (const k of keys) {
    if (!KEY_RE.test(k)) continue // hostile column/field names dropped silently
    const v = input[k]
    if (typeof v !== 'string' || v.length > maxLen) continue
    assertSafeText(v, field)
    out[k] = v
  }
  return out
}

/**
 * Reduce arbitrary client JSON to the safe PagePrefs shape.
 * Throws on oversized payloads and hostile text; everything else
 * degrades gracefully to defaults (fail-open per field, fail-closed
 * on integrity threats).
 */
export function sanitizePrefs(input: unknown): PagePrefs {
  if (!isPlainObject(input)) return { ...DEFAULT_PAGE_PREFS, columns: {}, columnOrder: [], defaultQuery: {}, defaultValues: {}, quickLinks: [], labels: {} }

  // size gate BEFORE any work — a 16MB blob must never reach deep loops
  let raw = ''
  try {
    raw = JSON.stringify(input)
  } catch {
    return { ...DEFAULT_PAGE_PREFS }
  }
  if (raw.length > PREFS_MAX_BYTES) throw new Error(`Preferences payload too large (>${PREFS_MAX_BYTES} bytes)`)

  const density = DENSITIES.includes(input.density as (typeof DENSITIES)[number]) ? (input.density as PagePrefs['density']) : DEFAULT_PAGE_PREFS.density

  const columns: Record<string, ColumnPref> = {}
  if (isPlainObject(input.columns)) {
    for (const k of Object.keys(input.columns).slice(0, 60)) {
      if (!KEY_RE.test(k)) continue
      const v = input.columns[k]
      if (!isPlainObject(v)) continue
      const pref: ColumnPref = {}
      if (typeof v.hidden === 'boolean') pref.hidden = v.hidden
      if (typeof v.width === 'number' && v.width >= 40 && v.width <= 800) pref.width = Math.round(v.width)
      columns[k] = pref
    }
  }

  const columnOrder: string[] = []
  if (Array.isArray(input.columnOrder)) {
    for (const c of input.columnOrder.slice(0, 60)) if (typeof c === 'string' && KEY_RE.test(c) && !columnOrder.includes(c)) columnOrder.push(c)
  }

  const defaultQuery = pickStringMap(input.defaultQuery, 'defaultQuery', MAX_VALUE_LEN)
  const defaultValues = pickStringMap(input.defaultValues, 'defaultValues', MAX_VALUE_LEN)
  const labels = pickStringMap(input.labels, 'labels', 60)

  const deleteConfirm = typeof input.deleteConfirm === 'boolean' ? input.deleteConfirm : DEFAULT_PAGE_PREFS.deleteConfirm

  const quickLinks: string[] = []
  if (Array.isArray(input.quickLinks)) {
    for (const q of input.quickLinks.slice(0, 12)) if (typeof q === 'string' && MODULE_IDS.has(q) && !quickLinks.includes(q)) quickLinks.push(q)
  }

  const out: PagePrefs = { density, columns, columnOrder, defaultQuery, defaultValues, deleteConfirm, quickLinks, labels }
  const sized = JSON.stringify(out)
  if (sized.length > PREFS_MAX_BYTES) throw new Error('Preferences payload too large after sanitization')
  return out
}

/** Stored (already-sanitized) prefs layered over the current defaults. */
export function mergePrefs(defaults: PagePrefs, stored: PagePrefs): PagePrefs {
  return {
    density: stored.density ?? defaults.density,
    columns: stored.columns ?? defaults.columns,
    columnOrder: stored.columnOrder ?? defaults.columnOrder,
    defaultQuery: stored.defaultQuery ?? defaults.defaultQuery,
    defaultValues: stored.defaultValues ?? defaults.defaultValues,
    deleteConfirm: stored.deleteConfirm ?? defaults.deleteConfirm,
    quickLinks: stored.quickLinks ?? defaults.quickLinks,
    labels: stored.labels ?? defaults.labels,
  }
}
