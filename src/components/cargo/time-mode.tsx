'use client'

import { useCallback, useMemo, useSyncExternalStore } from 'react'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Button } from '@/components/ui/button'
import { Clock } from 'lucide-react'
import { api, loadUser } from './client-api'
import { fmtInZone, STATION_TZ, tzOffsetLabel } from '@/lib/cargo/tz'
import { getTimeMode, getServerTimeMode, setTimeMode, subscribeTimeMode, TIME_MODE_HINTS, TIME_MODE_LABELS, type TimeMode } from '@/lib/cargo/time-prefs'

// ============================================================
// TIME DISPLAY (user spec: 3 options — base station / local station / UTC)
// One hook + one header control. `useTimeDisplay()` returns a fmt()
// that renders any UTC instant according to the selected mode:
//   BASE  -> the sign-in user's station time (user.station)
//   LOCAL -> the event's own station time (per call site: origin /
//            destination / transit station)
//   UTC   -> Zulu, C-IMP / SSIM wire convention
// The airport timezone plate comes from the Airports master
// (/api/airports, Admin → Airports) with the built-in STATION_TZ plate
// as fallback, so brand-new airports added at runtime render correctly.
// ============================================================

type StationMap = Record<string, string>

let tzMapCache: StationMap | null = null
let tzMapPromise: Promise<void> | null = null
const tzListeners = new Set<() => void>()

function loadAirportTz(): void {
  if (typeof window === 'undefined') return
  if (!tzMapPromise) {
    tzMapPromise = api<{ airports: Array<{ iata: string; timezone?: string; name?: string; city?: string; country?: string }> }>('/api/airports')
      .then((r) => {
        const map: StationMap = {}
        for (const a of r.airports ?? []) map[a.iata] = a.timezone || STATION_TZ[a.iata] || 'UTC'
        tzMapCache = { ...STATION_TZ, ...map }
        for (const fn of tzListeners) fn()
      })
      .catch(() => {
        // offline / failure -> built-in plate still works
        tzMapPromise = null
      })
  }
}

function subscribeAirportTz(fn: () => void): () => void {
  tzListeners.add(fn)
  loadAirportTz()
  return () => {
    tzListeners.delete(fn)
  }
}

function getAirportTz(): StationMap | null {
  return tzMapCache
}

export interface TimeDisplay {
  mode: TimeMode
  setMode: (m: TimeMode) => void
  /** Render an instant per the active mode. `station` = the station the
   *  timestamp belongs to (LOCAL mode); omitted => user base station. */
  fmt: (value: string | Date | null | undefined, station?: string | null, kind?: 'hm' | 'hm-day' | 'dt' | 'd') => string
  /** IANA zone that will be used to render the given station right now. */
  zoneOf: (station?: string | null) => string
  /** Short offset tag of the effective zone at the instant, e.g. "+05:00". */
  offsetTag: (value: string | Date, station?: string | null) => string
  ready: boolean
}

export function useTimeDisplay(baseStation?: string | null): TimeDisplay {
  const mode = useSyncExternalStore(subscribeTimeMode, getTimeMode, getServerTimeMode)
  const tzMap = useSyncExternalStore(subscribeAirportTz, getAirportTz, () => null)
  const user = useMemo(() => (typeof window === 'undefined' ? null : loadUser()), [])
  const base = baseStation ?? user?.station ?? null

  const zoneOf = useCallback(
    (station?: string | null) => {
      const map = tzMap ?? STATION_TZ
      const st = (mode === 'BASE' ? (base || station) : station) || 'UTC'
      if (mode === 'UTC') return 'UTC'
      return map[st] ?? STATION_TZ[st] ?? 'UTC'
    },
    [mode, tzMap, base],
  )

  const fmt = useCallback(
    (value: string | Date | null | undefined, station?: string | null, kind: 'hm' | 'hm-day' | 'dt' | 'd' = 'hm') => {
      if (!value) return '—'
      const date = typeof value === 'string' ? new Date(value) : value
      if (Number.isNaN(date.getTime())) return '—'
      if (mode === 'UTC') {
        const p = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', hourCycle: 'h23', weekday: 'short', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }).formatToParts(date)
        const g = (t: string) => p.find((x) => x.type === t)?.value ?? ''
        if (kind === 'hm') return `${g('hour')}${g('minute')}Z`
        if (kind === 'dt') return `${g('day')}${g('month')} ${g('hour')}${g('minute')}Z`
        if (kind === 'd') return `${g('weekday')} ${g('day')}${g('month')}`
        return `${g('weekday')} ${g('day')}${g('month')} ${g('hour')}${g('minute')}Z`
      }
      const zone = zoneOf(station)
      if (kind === 'hm') return fmtInZone(date, zone)
      if (kind === 'dt') return `${fmtInZone(date, zone, { hour: false })} ${fmtInZone(date, zone)}`
      if (kind === 'd') return fmtInZone(date, zone, { hour: false })
      return fmtInZone(date, zone, { hour: true, day: true })
    },
    [mode, zoneOf],
  )

  const offsetTag = useCallback(
    (value: string | Date, station?: string | null) => {
      const date = typeof value === 'string' ? new Date(value) : value
      return tzOffsetLabel(date, zoneOf(station))
    },
    [zoneOf],
  )

  return { mode, setMode: setTimeMode, fmt, zoneOf, offsetTag, ready: Boolean(tzMap) }
}

/** Header control · the global time-display mode selector. */
export function TimeModeSelect() {
  const { mode, setMode } = useTimeDisplay()
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size="sm" className="h-8 gap-1.5 px-2.5 font-mono text-xs" title={`Time display: ${TIME_MODE_LABELS[mode]}`}>
          <Clock className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">{mode === 'UTC' ? 'UTC' : mode === 'BASE' ? 'BASE' : 'LOCAL'}</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-72">
        <DropdownMenuLabel className="text-xs">Time display mode</DropdownMenuLabel>
        <DropdownMenuSeparator />
        {(Object.keys(TIME_MODE_LABELS) as TimeMode[]).map((m) => (
          <DropdownMenuItem key={m} onClick={() => setMode(m)} className={m === mode ? 'bg-secondary font-semibold' : ''}>
            <div className="flex flex-col gap-0.5">
              <span className="font-mono text-xs">{m} · {TIME_MODE_LABELS[m]}</span>
              <span className="text-[10.5px] leading-snug text-muted-foreground">{TIME_MODE_HINTS[m]}</span>
            </div>
            {m === mode && <span className="ml-auto text-[10px] font-bold text-primary">ACTIVE</span>}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
