/**
 * Unit test untuk helper format & normalisasi Konsol Developer (Milestone 3).
 *
 * Aturan keamanan RPC & Mode Dukungan dibuktikan oleh pgTAP
 * (`supabase/tests/m3_console_and_support.test.sql`); berkas ini menjaga
 * utilitas tampilan tetap stabil dan berbahasa Indonesia.
 */
import { describe, expect, it } from 'vitest'
import { MODULE_LABELS, formatConsoleDate, formatConsoleDateTime, normalizeModuleFlags } from './console'

describe('normalizeModuleFlags', () => {
  it('mengembalikan tiga saklar boolean meski input kosong', () => {
    expect(normalizeModuleFlags(null)).toEqual({ invitation: false, album: false, tips: false })
    expect(normalizeModuleFlags(undefined)).toEqual({ invitation: false, album: false, tips: false })
  })

  it('membaca nilai modul dari database', () => {
    expect(normalizeModuleFlags({ invitation: true, album: false, tips: true })).toEqual({
      invitation: true,
      album: false,
      tips: true,
    })
  })

  it('mengabaikan kunci yang tidak dikenal', () => {
    expect(normalizeModuleFlags({ pembayaran: true, album: true })).toEqual({
      invitation: false,
      album: true,
      tips: false,
    })
  })
})

describe('MODULE_LABELS', () => {
  it('hanya memuat modul yang didukung database', () => {
    expect(MODULE_LABELS.map((m) => m.key)).toEqual(['invitation', 'album', 'tips'])
  })

  it('seluruh label berbahasa Indonesia tanpa emoji', () => {
    for (const mod of MODULE_LABELS) {
      expect(mod.label).not.toMatch(/\p{Extended_Pictographic}/u)
      expect(mod.hint).not.toMatch(/\p{Extended_Pictographic}/u)
    }
  })
})

describe('formatConsoleDate', () => {
  it('menampilkan "Tanpa batas" untuk nilai kosong', () => {
    expect(formatConsoleDate(null)).toBe('Tanpa batas')
    expect(formatConsoleDate(undefined)).toBe('Tanpa batas')
    expect(formatConsoleDate('bukan-tanggal')).toBe('Tanpa batas')
  })

  it('memakai nama bulan Indonesia yang ringkas', () => {
    // 12 Januari 2027 (UTC) — zona waktu lokal peramban tetap memakai nama bulan Indonesia.
    const text = formatConsoleDate('2027-01-12T12:00:00.000Z')
    expect(text).toMatch(/2027/)
    expect(text).toMatch(/Jan/)
  })
})

describe('formatConsoleDateTime', () => {
  it('menampilkan "Belum ada" untuk nilai kosong', () => {
    expect(formatConsoleDateTime(null)).toBe('Belum ada')
    expect(formatConsoleDateTime('')).toBe('Belum ada')
  })

  it('menyertakan tanggal dan jam', () => {
    const text = formatConsoleDateTime('2027-01-12T05:30:00.000Z')
    expect(text).toMatch(/2027/)
    expect(text).toMatch(/\d{2}[.:]\d{2}/)
  })
})
