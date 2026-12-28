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
  | 'phoneWa'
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

export const NOTION_COLUMN_ORDER: readonly NotionColumnId[] = [
  'name',
  'title',
  'pax',
  'category',
  'tier',
  'phoneWa',
  'status',
]

const BASE_SPECS: Record<NotionColumnId, NotionColumnSpec> = {
  name: { id: 'name', minWidth: 176, defaultWidth: 236, maxWidth: 480 },
  title: { id: 'title', minWidth: 118, defaultWidth: 132, maxWidth: 260 },
  pax: { id: 'pax', minWidth: 112, defaultWidth: 124, maxWidth: 184 },
  category: { id: 'category', minWidth: 152, defaultWidth: 176, maxWidth: 320 },
  tier: { id: 'tier', minWidth: 120, defaultWidth: 136, maxWidth: 260 },
  phoneWa: { id: 'phoneWa', minWidth: 148, defaultWidth: 164, maxWidth: 260 },
  status: { id: 'status', minWidth: 140, defaultWidth: 158, maxWidth: 320 },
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
  return BASE_SPECS[colId]
}

export function getNotionColumnSpecs(
  variant: NotionTableVariant = 'guest-list',
): Record<NotionColumnId, NotionColumnSpec> {
  return {
    ...BASE_SPECS,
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
    phoneWa: specs.phoneWa.defaultWidth,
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
): boolean {
  const defaults = getDefaultNotionColumnWidths(variant)
  for (const colId of NOTION_COLUMN_ORDER) {
    if (!includeStatus && colId === 'status') continue
    if (Math.round(widths[colId]) !== Math.round(defaults[colId])) {
      return true
    }
  }
  return false
}

/** Menjumlahkan lebar total tabel untuk kolom yang aktif ditampilkan. */
export function computeNotionTableTotalWidth(
  widths: Readonly<NotionColumnWidths>,
  includeStatus: boolean,
): number {
  let total = 0
  for (const colId of NOTION_COLUMN_ORDER) {
    if (!includeStatus && colId === 'status') continue
    total += widths[colId]
  }
  return total
}
