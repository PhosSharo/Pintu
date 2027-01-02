import { describe, expect, it } from 'vitest'
import {
  NOTION_CHECKBOX_COL_WIDTH,
  clampNotionColumnWidth,
  clearPersistedNotionColumnWidths,
  computeAutoFitColumnWidth,
  computeEffectiveNotionColumnWidths,
  computeNotionTableTotalWidth,
  getDefaultNotionColumnWidths,
  getNotionColumnSpec,
  getNotionColumnStorageKey,
  hasCustomNotionColumnWidths,
  loadPersistedNotionColumnWidths,
  savePersistedNotionColumnWidths,
  type StorageLike,
} from './notionTableColumns'

function createMemoryStorage(): StorageLike & { dump: () => Map<string, string> } {
  const map = new Map<string, string>()
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      map.set(key, value)
    },
    removeItem: (key) => {
      map.delete(key)
    },
    dump: () => map,
  }
}

describe('notionTableColumns (penjepitan lebar, auto-fit, & persistensi per varian)', () => {
  it('menjaga lebar minimum anti-terpotong untuk Gelar dan Deteksi & Keputusan', () => {
    const titleSpec = getNotionColumnSpec('title', 'guest-list')
    const statusGuestSpec = getNotionColumnSpec('status', 'guest-list')
    const statusMergeSpec = getNotionColumnSpec('status', 'merge-review')

    expect(titleSpec.minWidth).toBeGreaterThanOrEqual(116)
    expect(statusMergeSpec.minWidth).toBeGreaterThanOrEqual(300)
    expect(statusMergeSpec.defaultWidth).toBeGreaterThan(statusGuestSpec.defaultWidth)

    expect(clampNotionColumnWidth('title', 40, 'guest-list')).toBe(titleSpec.minWidth)
    expect(clampNotionColumnWidth('title', 999, 'guest-list')).toBe(titleSpec.maxWidth)
    expect(clampNotionColumnWidth('title', Number.NaN, 'guest-list')).toBe(titleSpec.defaultWidth)
    expect(clampNotionColumnWidth('status', 120, 'merge-review')).toBe(statusMergeSpec.minWidth)
    expect(clampNotionColumnWidth('name', 260.6, 'guest-list')).toBe(261)
  })

  it('menyimpan, memuat ulang, menjepit nilai korup, dan mengisolasi lebar per varian tabel', () => {
    const store = createMemoryStorage()

    const savedCouple = savePersistedNotionColumnWidths(
      'couple-guests',
      { name: 310, title: 50, phoneWa: 999 },
      store,
    )
    expect(savedCouple.name).toBe(310)
    expect(savedCouple.title).toBe(getNotionColumnSpec('title', 'couple-guests').minWidth)
    expect(savedCouple.phoneWa).toBe(getNotionColumnSpec('phoneWa', 'couple-guests').maxWidth)

    // Varian lain tidak terpengaruh
    expect(loadPersistedNotionColumnWidths('admin-guests', store)).toEqual(
      getDefaultNotionColumnWidths('admin-guests'),
    )
    expect(loadPersistedNotionColumnWidths('couple-guests', store)).toEqual(savedCouple)
    expect(hasCustomNotionColumnWidths(savedCouple, 'couple-guests')).toBe(true)

    // Nilai korup / JSON rusak kembali aman ke bawaan tanpa melempar galat
    store.setItem(getNotionColumnStorageKey('merge-review'), '{invalid-json')
    expect(loadPersistedNotionColumnWidths('merge-review', store)).toEqual(
      getDefaultNotionColumnWidths('merge-review'),
    )

    // Nilai di luar rentang yang tersimpan langsung dijepit saat dimuat
    store.setItem(
      getNotionColumnStorageKey('merge-review'),
      JSON.stringify({ name: 50, status: 900, pax: 'bukan-angka' }),
    )
    const loadedMerge = loadPersistedNotionColumnWidths('merge-review', store)
    expect(loadedMerge.name).toBe(getNotionColumnSpec('name', 'merge-review').minWidth)
    expect(loadedMerge.status).toBe(getNotionColumnSpec('status', 'merge-review').maxWidth)
    expect(loadedMerge.pax).toBe(getNotionColumnSpec('pax', 'merge-review').defaultWidth)

    // Reset menghapus kunci dan mengembalikan ukuran bawaan
    const reset = clearPersistedNotionColumnWidths('couple-guests', store)
    expect(reset).toEqual(getDefaultNotionColumnWidths('couple-guests'))
    expect(hasCustomNotionColumnWidths(reset, 'couple-guests')).toBe(false)
    expect(store.getItem(getNotionColumnStorageKey('couple-guests'))).toBeNull()
  })

  it('menghitung lebar auto-fit dan total lebar tabel dengan atau tanpa kolom status', () => {
    const fittedName = computeAutoFitColumnWidth('name', 260, 'guest-list', 30)
    expect(fittedName).toBe(290)
    expect(computeAutoFitColumnWidth('name', 10, 'guest-list', 20)).toBe(
      getNotionColumnSpec('name', 'guest-list').minWidth,
    )
    expect(computeAutoFitColumnWidth('name', 800, 'guest-list', 30)).toBe(
      getNotionColumnSpec('name', 'guest-list').maxWidth,
    )

    const defaults = getDefaultNotionColumnWidths('guest-list')
    const withStatus = computeNotionTableTotalWidth(defaults, true)
    const withoutStatus = computeNotionTableTotalWidth(defaults, false)
    expect(withStatus - withoutStatus).toBe(defaults.status)
    // Total lebar bawaan tetap ringkas dengan kolom Sesi agar kolom Status tidak terpotong
    expect(withStatus).toBeLessThanOrEqual(1020)
    expect(defaults.pax).toBeGreaterThanOrEqual(100)
    expect(defaults.category).toBeGreaterThanOrEqual(136)
    expect(defaults.tier).toBeGreaterThanOrEqual(98)
    expect(defaults.sessionScope).toBeGreaterThanOrEqual(88)
    expect(defaults.status).toBeGreaterThanOrEqual(116)

    // Mode Undangan Digital saja menyembunyikan Tipe namun tetap mempertahankan kolom Sesi
    const withoutTier = computeNotionTableTotalWidth(defaults, true, { hideTier: true })
    expect(withStatus - withoutTier).toBe(defaults.tier)
  })

  it('menyeimbangkan lebar bawaan Daftar Tamu Admin (checkbox + Sesi + WA + Status) dan mendistribusikan ruang kanvas lebar', () => {
    const adminDefaults = getDefaultNotionColumnWidths('admin-guests')
    const adminTotal = computeNotionTableTotalWidth(adminDefaults, true, {
      includeWa: true,
      includeCheckbox: true,
    })

    // Seluruh 10 kolom (termasuk Sesi) muat nyaman di desktop lebar
    expect(adminTotal).toBeLessThanOrEqual(1110)
    expect(adminDefaults.sessionScope).toBeGreaterThanOrEqual(86)
    expect(adminDefaults.wa).toBeGreaterThanOrEqual(104)
    expect(hasCustomNotionColumnWidths(adminDefaults, 'admin-guests', true, true)).toBe(false)

    // Saat kanvas lebih lebar (mis. 1360px), Nama, Gelar, Kategori, No HP, dan WA berbagi sisa ruang; checkbox tetap 38px
    const expanded = computeEffectiveNotionColumnWidths(adminDefaults, 1360, {
      includeStatus: true,
      includeWa: true,
      includeCheckbox: true,
    })
    expect(expanded.tableWidth).toBe(1360)
    expect(expanded.widths.name).toBeGreaterThan(adminDefaults.name)
    expect(expanded.widths.title).toBeGreaterThan(adminDefaults.title)
    expect(expanded.widths.category).toBeGreaterThan(adminDefaults.category)
    expect(expanded.widths.phoneWa).toBeGreaterThan(adminDefaults.phoneWa)
    expect(expanded.widths.wa).toBeGreaterThan(adminDefaults.wa)
    expect(expanded.widths.pax).toBe(adminDefaults.pax)
    expect(expanded.widths.sessionScope).toBe(adminDefaults.sessionScope)
    expect(adminDefaults.title).toBeGreaterThanOrEqual(136)
    expect(adminDefaults.name).toBeLessThanOrEqual(160)
    expect(
      NOTION_CHECKBOX_COL_WIDTH +
        expanded.widths.name +
        expanded.widths.title +
        expanded.widths.pax +
        expanded.widths.category +
        expanded.widths.tier +
        expanded.widths.sessionScope +
        expanded.widths.phoneWa +
        expanded.widths.wa +
        expanded.widths.status,
    ).toBe(1360)

    // Saat layar lebih sempit daripada total kolom, pertahankan lebar dasar untuk gulir horizontal
    const narrow = computeEffectiveNotionColumnWidths(adminDefaults, 780, {
      includeStatus: true,
      includeWa: true,
      includeCheckbox: true,
    })
    expect(narrow.tableWidth).toBe(adminTotal)
    expect(narrow.widths).toEqual(adminDefaults)
  })
})
