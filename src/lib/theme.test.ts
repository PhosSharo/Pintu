import { describe, expect, it } from 'vitest'
import { THEME_LABEL, nextThemeMode, resolveThemeMode } from './theme'

describe('Pengelola Tema Terang / Gelap (Bawaan Terang)', () => {
  it('hanya mengizinkan light atau dark dan selalu jatuh ke light sebagai bawaan', () => {
    expect(resolveThemeMode('light')).toBe('light')
    expect(resolveThemeMode('dark')).toBe('dark')
    expect(resolveThemeMode(null)).toBe('light')
    expect(resolveThemeMode(undefined)).toBe('light')
    expect(resolveThemeMode('')).toBe('light')
    // Nilai warisan 'system' harus jatuh bersih ke Terang ('light').
    expect(resolveThemeMode('system')).toBe('light')
    expect(resolveThemeMode('auto')).toBe('light')
  })

  it('tombol 1-ketuk beralih langsung antara Terang dan Gelap', () => {
    expect(nextThemeMode('light')).toBe('dark')
    expect(nextThemeMode('dark')).toBe('light')
    expect(Object.keys(THEME_LABEL)).toEqual(['light', 'dark'])
    expect(THEME_LABEL.light).toBe('Terang')
    expect(THEME_LABEL.dark).toBe('Gelap')
  })
})
