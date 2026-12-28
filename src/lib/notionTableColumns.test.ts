import { describe, expect, it } from 'vitest'
import {
  clampNotionColumnWidth,
  clearPersistedNotionColumnWidths,
  computeAutoFitColumnWidth,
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
    // Total lebar bawaan pas di layar desktop standar agar kolom Status tidak terpotong ("Statu")
    expect(withStatus).toBeLessThanOrEqual(920)
    expect(defaults.pax).toBeGreaterThanOrEqual(100)
    expect(defaults.category).toBeGreaterThanOrEqual(136)
    expect(defaults.tier).toBeGreaterThanOrEqual(98)
    expect(defaults.status).toBeGreaterThanOrEqual(116)
  })
})
