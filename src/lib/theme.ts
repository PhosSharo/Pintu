import { useSyncExternalStore } from 'react'

export type ThemePreference = 'light' | 'dark' | 'system'
export type ResolvedTheme = 'light' | 'dark'

export const THEME_STORAGE_KEY = 'nero:theme:v1'

const DARK_BG = '#111513'
const LIGHT_BG = '#FAF7F4'
const DARK_THEME_COLOR = '#111513'
const LIGHT_THEME_COLOR = '#4E8A6E'

export const THEME_LABEL: Record<ThemePreference, string> = {
  light: 'Terang',
  dark: 'Gelap',
  system: 'Sistem',
}

function isThemePreference(value: unknown): value is ThemePreference {
  return value === 'light' || value === 'dark' || value === 'system'
}

function readStoredPreference(): ThemePreference {
  if (typeof window === 'undefined') return 'system'
  try {
    const raw = window.localStorage.getItem(THEME_STORAGE_KEY)
    return isThemePreference(raw) ? raw : 'system'
  } catch {
    return 'system'
  }
}

function readSystemPrefersDark(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false
  try {
    return window.matchMedia('(prefers-color-scheme: dark)').matches
  } catch {
    return false
  }
}

export function resolveTheme(preference: ThemePreference, systemDark = readSystemPrefersDark()): ResolvedTheme {
  if (preference === 'dark') return 'dark'
  if (preference === 'light') return 'light'
  return systemDark ? 'dark' : 'light'
}

let currentPreference: ThemePreference = readStoredPreference()
let currentResolved: ResolvedTheme = resolveTheme(currentPreference)
let initialized = false
const listeners = new Set<() => void>()

function emit() {
  for (const fn of listeners) fn()
}

function applyToDocument(resolved: ResolvedTheme): void {
  if (typeof document === 'undefined') return
  const root = document.documentElement
  root.dataset.theme = resolved
  root.style.colorScheme = resolved
  root.style.backgroundColor = resolved === 'dark' ? DARK_BG : LIGHT_BG
  if (document.body) {
    document.body.style.backgroundColor = ''
  }
  const meta = document.querySelector('meta[name="theme-color"]')
  if (meta) {
    meta.setAttribute('content', resolved === 'dark' ? DARK_THEME_COLOR : LIGHT_THEME_COLOR)
  }
}

function syncThemeState(nextPreference: ThemePreference): void {
  const nextResolved = resolveTheme(nextPreference)
  const changed = nextPreference !== currentPreference || nextResolved !== currentResolved
  currentPreference = nextPreference
  currentResolved = nextResolved
  applyToDocument(nextResolved)
  if (changed) emit()
}

export function initTheme(): void {
  if (initialized) return
  initialized = true
  syncThemeState(readStoredPreference())

  if (typeof window === 'undefined') return

  if (typeof window.matchMedia === 'function') {
    const media = window.matchMedia('(prefers-color-scheme: dark)')
    const onMediaChange = () => {
      if (currentPreference === 'system') {
        syncThemeState('system')
      }
    }
    if (typeof media.addEventListener === 'function') {
      media.addEventListener('change', onMediaChange)
    } else if (typeof media.addListener === 'function') {
      media.addListener(onMediaChange)
    }
  }

  window.addEventListener('storage', (e) => {
    if (e.key === THEME_STORAGE_KEY) {
      syncThemeState(readStoredPreference())
    }
  })
}

export function setThemePreference(next: ThemePreference): void {
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, next)
    } catch {
      /* abaikan bila penyimpanan lokal dibatasi */
    }
  }
  syncThemeState(next)
}

/**
 * Siklus 1-ketuk yang selalu terasa langsung berubah di layar:
 * - Dari `system`: langsung beralih ke warna kebalikan dari tema aktif saat ini.
 * - Dari `light` -> `dark`, atau `dark` -> `system` (jika sistem terang) / `light` -> `system`.
 * Urutan pasti tetap mencakup ketiga opsi (`Terang` / `Gelap` / `Sistem`).
 */
export function nextThemePreference(
  current: ThemePreference,
  resolved: ResolvedTheme,
): ThemePreference {
  if (current === 'system') {
    return resolved === 'dark' ? 'light' : 'dark'
  }
  if (current === 'light') return 'dark'
  return 'system'
}

export function cycleThemePreference(): ThemePreference {
  const next = nextThemePreference(currentPreference, currentResolved)
  setThemePreference(next)
  return next
}

export function getThemePreference(): ThemePreference {
  return currentPreference
}

export function getResolvedTheme(): ResolvedTheme {
  return currentResolved
}

function subscribe(cb: () => void): () => void {
  listeners.add(cb)
  return () => {
    listeners.delete(cb)
  }
}

export function useTheme(): {
  preference: ThemePreference
  resolved: ResolvedTheme
  setTheme: (next: ThemePreference) => void
  cycleTheme: () => ThemePreference
} {
  const preference = useSyncExternalStore<ThemePreference>(subscribe, getThemePreference, () => 'system')
  const resolved = useSyncExternalStore<ResolvedTheme>(subscribe, getResolvedTheme, () => 'light')
  return {
    preference,
    resolved,
    setTheme: setThemePreference,
    cycleTheme: cycleThemePreference,
  }
}
