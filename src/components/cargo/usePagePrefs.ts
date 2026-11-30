'use client'

// ============================================================
// usePagePrefs · client hook for the per-page Customize feature
// ("sub ko customize krny ka option banao"). Loads the caller's
// persisted prefs for one page, exposes optimistic save/reset.
// The server re-sanitizes every save (prefs.ts) — the hook treats
// the API as the source of truth on reload.
// ============================================================
import { useCallback, useEffect, useState } from 'react'
import { api } from './client-api'
import { DEFAULT_PAGE_PREFS, type PagePrefs } from '@/lib/cargo/prefs'

export function usePagePrefs(pageKey: string) {
  const [prefs, setPrefs] = useState<PagePrefs>(DEFAULT_PAGE_PREFS)
  const [loaded, setLoaded] = useState(false)

  const reload = useCallback(async () => {
    try {
      const data = await api<{ pages: Record<string, PagePrefs> }>('/api/preferences')
      const stored = data.pages?.[pageKey]
      if (stored) setPrefs({ ...DEFAULT_PAGE_PREFS, ...stored })
      else setPrefs(DEFAULT_PAGE_PREFS)
    } catch {
      // guest / offline → defaults; customization silently unavailable
      setPrefs(DEFAULT_PAGE_PREFS)
    } finally {
      setLoaded(true)
    }
  }, [pageKey])

  useEffect(() => {
    setLoaded(false)
    reload()
  }, [reload])

  /** Optimistic save; server-side sanitize may drop hostile fields. */
  const save = useCallback(
    async (patch: Partial<PagePrefs>) => {
      const next: PagePrefs = { ...prefs, ...patch }
      setPrefs(next)
      try {
        const res = await api<{ prefs: PagePrefs }>(`/api/preferences?page=${encodeURIComponent(pageKey)}`, { method: 'PUT', body: next })
        if (res.prefs) setPrefs({ ...DEFAULT_PAGE_PREFS, ...res.prefs })
      } catch {
        // keep the optimistic value; persisted state reconciles on next reload
      }
    },
    [prefs, pageKey],
  )

  const reset = useCallback(async () => {
    setPrefs(DEFAULT_PAGE_PREFS)
    try {
      await api(`/api/preferences?page=${encodeURIComponent(pageKey)}`, { method: 'DELETE' })
    } catch {
      /* ignore */
    }
  }, [pageKey])

  return { prefs, loaded, save, reset, reload }
}
