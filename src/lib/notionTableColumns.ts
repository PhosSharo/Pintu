/**
 * Pengelolaan lebar kolom yang dapat diubah ukuran (resizable) untuk tabel tamu
 * bergaya Notion (`NotionGuestTable`).
 *
 * - Menentukan lebar bawaan, minimum (anti-terpotong), dan maksimum per kolom.
 * - Menyimpan & memulihkan preferensi lebar per varian tabel di `localStorage`
 *   secara aman dengan penjepitan ketat ke batas `[minWidth, maxWidth]`.
 * - Menghitung lebar auto-fit saat pengguna klik-ganda pada pemisah kolom.
 */

export type NotionColumnId =
  | 'name'
  | 'title'
  | 'pax'
  | 'category'
  | 'tier'
  | 'sessionScope'
  | 'phoneWa'
  | 'wa'
  | 'status'

export type NotionTableVariant = 'guest-list' | 'couple-guests' | 'admin-guests' | 'merge-review'

export interface NotionColumnSpec {
  id: NotionColumnId
  minWidth: number
  defaultWidth: number
  maxWidth: number
}

export type NotionColumnWidths = Record<NotionColumnId, number>

export interface StorageLike {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
}

const STORAGE_PREFIX = 'nero_notion_table_widths:v1:'

/** Lebar tetap kolom checkbox seleksi massal (non-resizable) di tepi kiri Daftar Tamu Admin. */
export const NOTION_CHECKBOX_COL_WIDTH = 38

export const NOTION_COLUMN_ORDER: readonly NotionColumnId[] = [
  'name',
  'title',
  'pax',
  'category',
  'tier',
  'sessionScope',
  'phoneWa',
  'wa',
  'status',
]

const BASE_SPECS: Record<NotionColumnId, NotionColumnSpec> = {
  name: { id: 'name', minWidth: 148, defaultWidth: 170, maxWidth: 480 },
  title: { id: 'title', minWidth: 124, defaultWidth: 140, maxWidth: 280 },
  pax: { id: 'pax', minWidth: 100, defaultWidth: 104, maxWidth: 184 },
  category: { id: 'category', minWidth: 136, defaultWidth: 144, maxWidth: 320 },
  tier: { id: 'tier', minWidth: 98, defaultWidth: 104, maxWidth: 260 },
  sessionScope: { id: 'sessionScope', minWidth: 88, defaultWidth: 96, maxWidth: 180 },
  phoneWa: { id: 'phoneWa', minWidth: 120, defaultWidth: 128, maxWidth: 260 },
  wa: { id: 'wa', minWidth: 104, defaultWidth: 112, maxWidth: 220 },
  status: { id: 'status', minWidth: 108, defaultWidth: 120, maxWidth: 320 },
}

/**
 * Proporsi kolom khusus Daftar Tamu Admin (dengan checkbox 38px + kolom Sesi + WA + Status)
 * agar seluruh kolom muat rapi di layar desktop standar (1366px+).
 */
const ADMIN_GUESTS_SPEC_OVERRIDES: Partial<Record<NotionColumnId, NotionColumnSpec>> = {
  name: { id: 'name', minWidth: 148, defaultWidth: 158, maxWidth: 520 },
  title: { id: 'title', minWidth: 120, defaultWidth: 136, maxWidth: 280 },
  pax: { id: 'pax', minWidth: 98, defaultWidth: 100, maxWidth: 184 },
  category: { id: 'category', minWidth: 132, defaultWidth: 136, maxWidth: 320 },
  tier: { id: 'tier', minWidth: 96, defaultWidth: 98, maxWidth: 260 },
  sessionScope: { id: 'sessionScope', minWidth: 86, defaultWidth: 92, maxWidth: 180 },
  phoneWa: { id: 'phoneWa', minWidth: 118, defaultWidth: 120, maxWidth: 260 },
  wa: { id: 'wa', minWidth: 104, defaultWidth: 110, maxWidth: 220 },
  status: { id: 'status', minWidth: 104, defaultWidth: 106, maxWidth: 320 },
}

const MERGE_STATUS_SPEC: NotionColumnSpec = {
  id: 'status',
  minWidth: 316,
  defaultWidth: 348,
  maxWidth: 520,
}

export function getNotionColumnStorageKey(variant: NotionTableVariant): string {
  return `${STORAGE_PREFIX}${variant}`
}

export function getNotionColumnSpec(
  colId: NotionColumnId,
  variant: NotionTableVariant = 'guest-list',
): NotionColumnSpec {
  if (colId === 'status' && variant === 'merge-review') {
    return MERGE_STATUS_SPEC
  }
  if (variant === 'admin-guests') {
    const override = ADMIN_GUESTS_SPEC_OVERRIDES[colId]
    if (override) return override
  }
  return BASE_SPECS[colId]
}

export function getNotionColumnSpecs(
  variant: NotionTableVariant = 'guest-list',
): Record<NotionColumnId, NotionColumnSpec> {
  return {
    name: getNotionColumnSpec('name', variant),
    title: getNotionColumnSpec('title', variant),
    pax: getNotionColumnSpec('pax', variant),
    category: getNotionColumnSpec('category', variant),
    tier: getNotionColumnSpec('tier', variant),
    sessionScope: getNotionColumnSpec('sessionScope', variant),
    phoneWa: getNotionColumnSpec('phoneWa', variant),
    wa: getNotionColumnSpec('wa', variant),
    status: getNotionColumnSpec('status', variant),
  }
}

export function getDefaultNotionColumnWidths(
  variant: NotionTableVariant = 'guest-list',
): NotionColumnWidths {
  const specs = getNotionColumnSpecs(variant)
  return {
    name: specs.name.defaultWidth,
    title: specs.title.defaultWidth,
    pax: specs.pax.defaultWidth,
    category: specs.category.defaultWidth,
    tier: specs.tier.defaultWidth,
    sessionScope: specs.sessionScope.defaultWidth,
    phoneWa: specs.phoneWa.defaultWidth,
    wa: specs.wa.defaultWidth,
    status: specs.status.defaultWidth,
  }
}

/** Menjepit lebar kolom ke batas `[minWidth, maxWidth]` dan membulatkan ke piksel bulat. */
export function clampNotionColumnWidth(
  colId: NotionColumnId,
  width: number,
  variant: NotionTableVariant = 'guest-list',
): number {
  const spec = getNotionColumnSpec(colId, variant)
  if (!Number.isFinite(width)) return spec.defaultWidth
  return Math.round(Math.max(spec.minWidth, Math.min(spec.maxWidth, width)))
}

/** Menghitung lebar auto-fit dari panjang konten terukur + bantalan sel, lalu menjepit ke batas aman. */
export function computeAutoFitColumnWidth(
  colId: NotionColumnId,
  measuredContentPx: number,
  variant: NotionTableVariant = 'guest-list',
  paddingBufferPx = 28,
): number {
  const raw = Number.isFinite(measuredContentPx) ? measuredContentPx + paddingBufferPx : 0
  return clampNotionColumnWidth(colId, raw, variant)
}

function resolveBrowserStorage(custom?: StorageLike | null): StorageLike | null {
  if (custom !== undefined) return custom
  if (typeof window === 'undefined') return null
  try {
    return window.localStorage
  } catch {
    return null
  }
}

/** Memuat lebar kolom tersimpan dari `localStorage`, aman terhadap JSON rusak atau nilai di luar batas. */
export function loadPersistedNotionColumnWidths(
  variant: NotionTableVariant,
  storage?: StorageLike | null,
): NotionColumnWidths {
  const defaults = getDefaultNotionColumnWidths(variant)
  const store = resolveBrowserStorage(storage)
  if (!store) return defaults

  try {
    const raw = store.getItem(getNotionColumnStorageKey(variant))
    if (!raw) return defaults
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return defaults
    }
    const record = parsed as Record<string, unknown>
    const next = { ...defaults }
    for (const colId of NOTION_COLUMN_ORDER) {
      const val = record[colId]
      if (typeof val === 'number' && Number.isFinite(val)) {
        next[colId] = clampNotionColumnWidth(colId, val, variant)
      }
    }
    return next
  } catch {
    return defaults
  }
}

/** Menyimpan lebar kolom (yang sudah dijepit) ke `localStorage`. */
export function savePersistedNotionColumnWidths(
  variant: NotionTableVariant,
  widths: Partial<NotionColumnWidths>,
  storage?: StorageLike | null,
): NotionColumnWidths {
  const defaults = getDefaultNotionColumnWidths(variant)
  const sanitized = { ...defaults }
  for (const colId of NOTION_COLUMN_ORDER) {
    const val = widths[colId]
    if (typeof val === 'number' && Number.isFinite(val)) {
      sanitized[colId] = clampNotionColumnWidth(colId, val, variant)
    }
  }

  const store = resolveBrowserStorage(storage)
  if (store) {
    try {
      store.setItem(getNotionColumnStorageKey(variant), JSON.stringify(sanitized))
    } catch {
      // Abaikan bila penyimpanan lokal penuh atau diblokir mode privat.
    }
  }

  return sanitized
}

/** Menghapus preferensi lebar tersimpan agar kolom kembali ke ukuran bawaan. */
export function clearPersistedNotionColumnWidths(
  variant: NotionTableVariant,
  storage?: StorageLike | null,
): NotionColumnWidths {
  const store = resolveBrowserStorage(storage)
  if (store) {
    try {
      store.removeItem(getNotionColumnStorageKey(variant))
    } catch {
      // Abaikan jika gagal menghapus.
    }
  }
  return getDefaultNotionColumnWidths(variant)
}

/** Mengembalikan `true` jika ada kolom yang ukurannya telah diubah dari nilai bawaan. */
export function hasCustomNotionColumnWidths(
  widths: Readonly<NotionColumnWidths>,
  variant: NotionTableVariant,
  includeStatus = true,
  includeWa = false,
  hideTier = false,
): boolean {
  const defaults = getDefaultNotionColumnWidths(variant)
  for (const colId of NOTION_COLUMN_ORDER) {
    if (!includeStatus && colId === 'status') continue
    if (!includeWa && colId === 'wa') continue
    if (hideTier && colId === 'tier') continue
    if (Math.round(widths[colId]) !== Math.round(defaults[colId])) {
      return true
    }
  }
  return false
}

export interface NotionTableWidthOptions {
  includeWa?: boolean
  includeCheckbox?: boolean
  hideTier?: boolean
}

/** Menjumlahkan lebar total tabel untuk kolom yang aktif ditampilkan. */
export function computeNotionTableTotalWidth(
  widths: Readonly<NotionColumnWidths>,
  includeStatus: boolean,
  options?: NotionTableWidthOptions,
): number {
  const includeWa = Boolean(options?.includeWa)
  const includeCheckbox = Boolean(options?.includeCheckbox)
  const hideTier = Boolean(options?.hideTier)
  let total = includeCheckbox ? NOTION_CHECKBOX_COL_WIDTH : 0
  for (const colId of NOTION_COLUMN_ORDER) {
    if (!includeStatus && colId === 'status') continue
    if (!includeWa && colId === 'wa') continue
    if (hideTier && colId === 'tier') continue
    total += widths[colId]
  }
  return total
}

/**
 * Menghitung lebar efektif kolom agar tabel mengisi lebar penuh kanvas (`w-full`)
 * pada layar desktop lebar (`1366px+` / `1440px+` / `1600px`):
 * - Sisa ruang dibagi halus ke `Nama` (utama), `No HP`, dan `WA` (bila aktif),
 *   sehingga kolom checkbox tetap ramping 38px dan tidak ikut melar.
 * - Pada layar sempit (`containerWidth <= totalWidth`), lebar kolom tetap sesuai
 *   nilai dasar/tersimpan agar gulir horizontal bekerja normal.
 */
export function computeEffectiveNotionColumnWidths(
  widths: Readonly<NotionColumnWidths>,
  containerWidth: number,
  options: {
    includeStatus: boolean
    includeWa?: boolean
    includeCheckbox?: boolean
    hideTier?: boolean
  },
): { widths: NotionColumnWidths; tableWidth: number } {
  const baseTotal = computeNotionTableTotalWidth(widths, options.includeStatus, {
    includeWa: options.includeWa,
    includeCheckbox: options.includeCheckbox,
    hideTier: options.hideTier,
  })
  const safeContainer = Number.isFinite(containerWidth) ? Math.floor(containerWidth) : 0
  if (safeContainer <= baseTotal) {
    return { widths: { ...widths }, tableWidth: baseTotal }
  }

  const slack = safeContainer - baseTotal
  const next: NotionColumnWidths = { ...widths }
  if (options.includeWa) {
    const titleShare = Math.round(slack * 0.2)
    const categoryShare = Math.round(slack * 0.14)
    const phoneShare = Math.round(slack * 0.2)
    const waShare = Math.round(slack * 0.14)
    const nameShare = slack - titleShare - categoryShare - phoneShare - waShare
    next.name += nameShare
    next.title += titleShare
    next.category += categoryShare
    next.phoneWa += phoneShare
    next.wa += waShare
  } else {
    const titleShare = Math.round(slack * 0.24)
    const categoryShare = Math.round(slack * 0.16)
    const phoneShare = Math.round(slack * 0.22)
    const nameShare = slack - titleShare - categoryShare - phoneShare
    next.name += nameShare
    next.title += titleShare
    next.category += categoryShare
    next.phoneWa += phoneShare
  }

  return { widths: next, tableWidth: safeContainer }
}
