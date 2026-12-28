/**
 * Unit test untuk helper format, status siklus hidup, kode, & pencarian Konsol Superadmin.
 *
 * Aturan keamanan RPC & Mode Dukungan dibuktikan oleh pgTAP
 * (`supabase/tests/m3_console_and_support.test.sql`); berkas ini menjaga
 * utilitas tampilan tetap stabil dan berbahasa Indonesia.
 */
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  MODULE_LABELS,
  buildActivationLink,
  formatActivationCode,
  formatConsoleDate,
  formatConsoleDateTime,
  getTenantLifecycleStatus,
  isTenantExpired,
  matchesConsoleTenantQuery,
  normalizeModuleFlags,
  type ConsoleTenant,
} from './console'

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

describe('formatActivationCode & buildActivationLink', () => {
  it('mengelompokkan kode aktivasi per 4 karakter huruf besar', () => {
    expect(formatActivationCode('abcdefghjkmn2345')).toBe('ABCD-EFGH-JKMN-2345')
    expect(formatActivationCode('  ab12-cd34  ')).toBe('AB12-CD34')
    expect(formatActivationCode('   ')).toBe('')
  })

  it('menyusun tautan aktivasi lisensi dengan parameter ?aktivasi= ter-encode tanpa bentrok hash', () => {
    expect(buildActivationLink('ABCD1234', 'https://pintu.id/')).toBe(
      'https://pintu.id/?aktivasi=ABCD-1234',
    )
    expect(buildActivationLink('w3ws-e2nf', 'https://pintu.id')).toBe(
      'https://pintu.id/?aktivasi=W3WS-E2NF',
    )
    expect(buildActivationLink(null, 'https://pintu.id')).toBe('https://pintu.id/?aktivasi')
    expect(buildActivationLink('ABCD1234')).toBe('/?aktivasi=ABCD-1234')
  })
})

describe('getTenantLifecycleStatus & matchesConsoleTenantQuery', () => {
  const now = Date.parse('2026-12-27T06:00:00Z')

  const makeTenant = (overrides: Partial<ConsoleTenant> = {}): ConsoleTenant => ({
    id: 'tn-1',
    name: 'EO Cahaya Abadi',
    status: 'active',
    max_events: 3,
    valid_until: '2027-12-27T00:00:00Z',
    created_at: '2026-12-20T00:00:00Z',
    used_events: 0,
    total_guests: 0,
    total_staff: 0,
    pending_codes: 1,
    redeemed_codes: 0,
    last_activity_at: '2026-12-20T00:00:00Z',
    activation_codes: [
      {
        id: 'ac-1',
        code_display: 'ABCDEFGHJKMNPQRSTUVWXYZ2',
        expires_at: '2027-01-20T00:00:00Z',
        label: 'Kode aktivasi awal',
        created_at: '2026-12-20T00:00:00Z',
      },
    ],
    event_codes: [],
    ...overrides,
  })

  it('mengklasifikasikan instansi menjadi belum_dipakai, aktif, dan nonaktif', () => {
    expect(isTenantExpired('2026-12-26T00:00:00Z', now)).toBe(true)
    expect(isTenantExpired('2027-01-01T00:00:00Z', now)).toBe(false)
    expect(isTenantExpired(null, now)).toBe(false)

    // Baru dibuat & kode aktivasi belum dipakai -> belum_dipakai
    expect(getTenantLifecycleStatus(makeTenant(), now)).toBe('belum_dipakai')
    // Sudah dipakai membuat acara -> aktif
    expect(getTenantLifecycleStatus(makeTenant({ used_events: 1, pending_codes: 0 }), now)).toBe('aktif')
    // Sudah menukar kode meski 0 acara -> aktif
    expect(getTenantLifecycleStatus(makeTenant({ redeemed_codes: 1, pending_codes: 1 }), now)).toBe('aktif')
    // Ditangguhkan -> nonaktif
    expect(getTenantLifecycleStatus(makeTenant({ status: 'suspended' }), now)).toBe('nonaktif')
    // Masa berlaku lewat -> nonaktif
    expect(
      getTenantLifecycleStatus(makeTenant({ valid_until: '2026-12-01T00:00:00Z' }), now),
    ).toBe('nonaktif')
  })

  it('mencari instansi berdasarkan nama, kode aktivasi (dengan/tanpa strip), dan Kode Acara', () => {
    const tenant = makeTenant({
      event_codes: [
        {
          id: 'ev-1',
          name: 'Resepsi Shefa & Adel',
          date: '2027-05-24',
          status: 'aktif',
          event_code: 'SHEF27M4',
        },
      ],
    })

    expect(matchesConsoleTenantQuery(tenant, '')).toBe(true)
    expect(matchesConsoleTenantQuery(tenant, 'cahaya')).toBe(true)
    expect(matchesConsoleTenantQuery(tenant, 'ABCD-EFGH')).toBe(true)
    expect(matchesConsoleTenantQuery(tenant, 'jkmn')).toBe(true)
    expect(matchesConsoleTenantQuery(tenant, 'SHEF27M4')).toBe(true)
    expect(matchesConsoleTenantQuery(tenant, 'shefa')).toBe(true)
    expect(matchesConsoleTenantQuery(tenant, 'tidak-cocok')).toBe(false)
  })
})

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')

/**
 * Regresi glitch "Katalog & Permintaan": komponen antrean tidak boleh memuat ulang data
 * setiap kali induk mengirim ulang `onRequestsChanged` (lencana jumlah) — penyebab
 * siklus render → fetch → render yang membuat halaman berkedip.
 */
describe('Regresi siklus muat data Katalog & Permintaan Console', () => {
  it('menyimpan onRequestsChanged di ref agar tidak menjadi dependensi pemuat data', () => {
    const source = readFileSync(
      path.join(ROOT, 'src', 'features', 'console', 'ConsoleTemplateCatalogAndRequests.tsx'),
      'utf8',
    )
    // Callback induk dibaca lewat ref, bukan penutup useCallback → tak memicu fetch ulang.
    expect(source).toMatch(/onRequestsChangedRef\.current\?\.\(/)
    // `loadAll` ditutup dengan daftar dependensi kosong (tidak bergantung pada callback induk).
    expect(source).toMatch(/useCallback\(async \(silent = false\) => \{[\s\S]*?\n  \}, \[\]\)/)
    // Efek pemuat awal hanya bergantung pada `loadAll` yang stabil (deklar dependensi kosong).
    expect(source).toMatch(/useEffect\(\(\) => \{\s*void loadAll\(false\)\s*\}, \[loadAll\]\)/)
    // Tidak ada pemanggilan muat ulang yang dipicu di dalam callback lencana.
    expect(source).not.toMatch(/onRequestsChanged\?\.\([^)]*\)\s*\.then/)
  })

  it('induk ConsoleScreen memakai handler stabil tanpa memuat ulang daftar instansi', () => {
    const source = readFileSync(
      path.join(ROOT, 'src', 'screens', 'ConsoleScreen.tsx'),
      'utf8',
    )
    expect(source).toMatch(/const handleTemplateRequestsChanged = useCallback\(/)
    expect(source).toMatch(/<ConsoleTemplateCatalogAndRequests onRequestsChanged=\{handleTemplateRequestsChanged\} \/>/)
    expect(source).not.toMatch(/setPendingTemplateRequests\(pending\)\s*\n\s*void loadTenants\(\)/)
  })
})
