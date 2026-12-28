import { useSyncExternalStore } from 'react'

export type ThemeMode = 'light' | 'dark'

export const THEME_STORAGE_KEY = 'nero:theme:v1'

const DARK_BG = '#111513'
const LIGHT_BG = '#FAF7F4'
const DARK_THEME_COLOR = '#111513'
const LIGHT_THEME_COLOR = '#4E8A6E'

export const THEME_LABEL: Record<ThemeMode, string> = {
  light: 'Terang',
  dark: 'Gelap',
}

/**
 * Normalisasi nilai mentah tema menjadi `'light' | 'dark'`.
 * Nilai kosong, tak dikenal, atau warisan `'system'` selalu jatuh ke `'light'` (Terang).
 */
export function resolveThemeMode(raw: unknown): ThemeMode {
  return raw === 'dark' ? 'dark' : 'light'
}

function readStoredTheme(migrateLegacy = false): ThemeMode {
  if (typeof window === 'undefined') return 'light'
  try {
    const raw = window.localStorage.getItem(THEME_STORAGE_KEY)
    if (migrateLegacy && raw === 'system') {
      window.localStorage.setItem(THEME_STORAGE_KEY, 'light')
    }
    return resolveThemeMode(raw)
  } catch {
    return 'light'
  }
}

let currentTheme: ThemeMode = readStoredTheme()
let initialized = false
const listeners = new Set<() => void>()

function emit() {
  for (const fn of listeners) fn()
}

function applyToDocument(mode: ThemeMode): void {
  if (typeof document === 'undefined') return
  const root = document.documentElement
  root.dataset.theme = mode
  root.style.colorScheme = mode
  root.style.backgroundColor = mode === 'dark' ? DARK_BG : LIGHT_BG
  if (document.body) {
    document.body.style.backgroundColor = ''
  }
  const meta = document.querySelector('meta[name="theme-color"]')
  if (meta) {
    meta.setAttribute('content', mode === 'dark' ? DARK_THEME_COLOR : LIGHT_THEME_COLOR)
  }
}

function syncThemeState(next: ThemeMode): void {
  const changed = next !== currentTheme
  currentTheme = next
  applyToDocument(next)
  if (changed) emit()
}

export function initTheme(): void {
  if (initialized) return
  initialized = true
  syncThemeState(readStoredTheme(true))

  if (typeof window === 'undefined') return

  window.addEventListener('storage', (e) => {
    if (e.key === THEME_STORAGE_KEY) {
      syncThemeState(readStoredTheme(true))
    }
  })
}

export function setThemeMode(next: ThemeMode): void {
  const normalized = resolveThemeMode(next)
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, normalized)
    } catch {
      /* abaikan bila penyimpanan lokal dibatasi */
    }
  }
  syncThemeState(normalized)
}

export function nextThemeMode(current: ThemeMode): ThemeMode {
  return current === 'dark' ? 'light' : 'dark'
}

export function toggleTheme(): ThemeMode {
  const next = nextThemeMode(currentTheme)
  setThemeMode(next)
  return next
}

export function getThemeMode(): ThemeMode {
  return currentTheme
}

function subscribe(cb: () => void): () => void {
  listeners.add(cb)
  return () => {
    listeners.delete(cb)
  }
}

export function useTheme(): {
  mode: ThemeMode
  setTheme: (next: ThemeMode) => void
  toggleTheme: () => ThemeMode
} {
  const mode = useSyncExternalStore<ThemeMode>(subscribe, getThemeMode, () => 'light')
  return {
    mode,
    setTheme: setThemeMode,
    toggleTheme,
  }
}
