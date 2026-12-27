import { describe, expect, it } from 'vitest'
import { nextThemePreference, resolveTheme } from './theme'

describe('Pengelola Tema Terang / Gelap / Sistem', () => {
  it('menyelesaikan preferensi light, dark, dan system secara deterministik', () => {
    expect(resolveTheme('light', true)).toBe('light')
    expect(resolveTheme('light', false)).toBe('light')
    expect(resolveTheme('dark', false)).toBe('dark')
    expect(resolveTheme('dark', true)).toBe('dark')
    expect(resolveTheme('system', true)).toBe('dark')
    expect(resolveTheme('system', false)).toBe('light')
  })

  it('siklus 1-ketuk selalu beralih dari tema aktif saat mulai dari mode Sistem', () => {
    expect(nextThemePreference('system', 'light')).toBe('dark')
    expect(nextThemePreference('system', 'dark')).toBe('light')
    expect(nextThemePreference('light', 'light')).toBe('dark')
    expect(nextThemePreference('dark', 'dark')).toBe('system')
  })
})
