'use client'

import { useCallback, useEffect, useState } from 'react'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Button } from '@/components/ui/button'
import { Check, Monitor, Moon, Palette, Sun } from 'lucide-react'

// ============================================================
// THEME (user spec: "user apni theme khud change kr saky · dark mode bhi do")
// Two independent preferences, both persisted browser-side:
//   appearance  light | dark | system   (html.dark)
//   accent      ink | emerald | blue | wine | violet (html[data-accent])
// The boot script in app/layout.tsx applies both BEFORE first paint, so a
// dark-mode user never sees a white flash on reload.
// ============================================================

export type Appearance = 'light' | 'dark' | 'system'
export const ACCENTS = ['ink', 'emerald', 'blue', 'wine', 'violet'] as const
export type Accent = (typeof ACCENTS)[number]

const APPEARANCE_KEY = 'skycargo-theme'
const ACCENT_KEY = 'skycargo-accent'

export const ACCENT_SWATCH: Record<Accent, string> = {
  ink: '#10192b',
  emerald: '#047857',
  blue: '#1d4ed8',
  wine: '#9f1239',
  violet: '#6d28d9',
}

export const ACCENT_LABELS: Record<Accent, string> = {
  ink: 'Ink Navy (default)',
  emerald: 'Cargo Emerald',
  blue: 'Royal Blue',
  wine: 'Kashmiri Wine',
  violet: 'Night Violet',
}

function applyAppearance(pref: Appearance) {
  const el = document.documentElement
  const dark = pref === 'dark' || (pref === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches)
  el.classList.toggle('dark', dark)
}

export function applyAccent(accent: Accent) {
  const el = document.documentElement
  if (accent === 'ink') delete el.dataset.accent
  else el.dataset.accent = accent
}

export function loadAppearance(): Appearance {
  try {
    const v = window.localStorage.getItem(APPEARANCE_KEY) as Appearance | null
    if (v === 'light' || v === 'dark' || v === 'system') return v
  } catch { /* storage optional */ }
  return 'system'
}

export function loadAccent(): Accent {
  try {
    const v = window.localStorage.getItem(ACCENT_KEY) as Accent | null
    if (v && (ACCENTS as readonly string[]).includes(v)) return v
  } catch { /* storage optional */ }
  return 'ink'
}

export function ThemeToggle() {
  const [appearance, setAppearance] = useState<Appearance>('system')
  const [accent, setAccent] = useState<Accent>('ink')

  // Intentional hydration-safe mount sync: SSR renders the defaults, stored
  // preferences are read only after mount so server and client HTML match.
  /* eslint-disable react-hooks/set-state-in-effect -- mount-time localStorage sync, not derived state */
  useEffect(() => {
    setAppearance(loadAppearance())
    setAccent(loadAccent())
    // follow the OS when the user chose "system" (and never committed a
    // manual choice afterwards — a stored 'system' keeps tracking)
    const mq = window.matchMedia('(prefers-color-scheme: dark)')
    const onChange = () => {
      if (loadAppearance() === 'system') applyAppearance('system')
    }
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [])

  const pickAppearance = useCallback((pref: Appearance) => {
    setAppearance(pref)
    try { window.localStorage.setItem(APPEARANCE_KEY, pref) } catch { /* optional */ }
    applyAppearance(pref)
  }, [])

  const pickAccent = useCallback((a: Accent) => {
    setAccent(a)
    try { window.localStorage.setItem(ACCENT_KEY, a) } catch { /* optional */ }
    applyAccent(a)
  }, [])

  const isDark = appearance === 'dark' || (appearance === 'system' && typeof window !== 'undefined' && window.matchMedia('(prefers-color-scheme: dark)').matches)

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size="sm" className="h-8 w-8 px-0" title={`Theme: ${appearance} · accent ${ACCENT_LABELS[accent]}`}>
          {isDark ? <Moon className="h-3.5 w-3.5" /> : <Sun className="h-3.5 w-3.5" />}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-64">
        <DropdownMenuLabel className="text-xs">Appearance</DropdownMenuLabel>
        <DropdownMenuItem onClick={() => pickAppearance('light')} className={appearance === 'light' ? 'bg-secondary font-semibold' : ''}>
          <Sun className="h-3.5 w-3.5" /> Light {appearance === 'light' && <Check className="ml-auto h-3.5 w-3.5 text-primary" />}
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => pickAppearance('dark')} className={appearance === 'dark' ? 'bg-secondary font-semibold' : ''}>
          <Moon className="h-3.5 w-3.5" /> Dark mode {appearance === 'dark' && <Check className="ml-auto h-3.5 w-3.5 text-primary" />}
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => pickAppearance('system')} className={appearance === 'system' ? 'bg-secondary font-semibold' : ''}>
          <Monitor className="h-3.5 w-3.5" /> Match system {appearance === 'system' && <Check className="ml-auto h-3.5 w-3.5 text-primary" />}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuLabel className="flex items-center gap-1.5 text-xs"><Palette className="h-3 w-3" /> Accent theme</DropdownMenuLabel>
        {ACCENTS.map((a) => (
          <DropdownMenuItem key={a} onClick={() => pickAccent(a)} className={a === accent ? 'bg-secondary font-semibold' : ''}>
            <span className="h-3.5 w-3.5 rounded-full border border-border" style={{ backgroundColor: ACCENT_SWATCH[a] }} />
            {ACCENT_LABELS[a]}
            {a === accent && <Check className="ml-auto h-3.5 w-3.5 text-primary" />}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
