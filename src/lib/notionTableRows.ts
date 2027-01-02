/**
 * Pengurutan & pemfilteran baris untuk tabel tamu bergaya Notion (`NotionGuestTable`).
 *
 * Mendukung alur tambah baris dari atas tanpa gulir:
 * - Baris draf aktif (`pinnedTopRowId`) dipaku sementara di indeks 0 tepat di bawah
 *   header lengket agar auto-sort tidak memindahkan baris saat pengguna masih mengetik.
 * - Saat baris draf aktif diselesaikan (commit), baris dilepas dari paku atas dan
 *   otomatis menempati posisi alfabetis alaminya.
 */

import type { GuestSessionScope, WaInviteStatus } from '../data/types'
import { matchesGuestNameQuery } from './guests'
import { matchesGuestSessionFilter, type GuestSessionFilter } from './guestSession'
import { matchesWaStatusFilter, type WaStatusFilter } from './waInvite'

export interface NotionSortableGuestRow {
  id: string
  name: string
  title: string
  category: string
  tier: string
  sessionScope?: GuestSessionScope
  phoneWa: string
  badgeLabel?: string
  waInviteStatus?: WaInviteStatus | null
  waSentAt?: string | null
  selectable?: boolean
  deleteMarked?: boolean
}

export interface OrderNotionGuestRowsOptions {
  /** Aktifkan pengurutan alfabetis otomatis pada baris bernama. */
  autoSort: boolean
  /** ID baris draf yang sedang dipaku di posisi paling atas (indeks 0). */
  pinnedTopRowId?: string | null
  /** ID baris draf yang sedang dipaku di posisi paling bawah (mis. dari tombol footer). */
  pinnedBottomRowId?: string | null
  /** Kunci nama sementara saat pengguna masih menyunting sel Nama pada baris biasa. */
  frozenSortNameById?: Readonly<Record<string, string>>
}

export interface FilterNotionGuestRowsOptions extends OrderNotionGuestRowsOptions {
  query?: string
  categoryFilter?: string
  tierFilter?: string
  sessionScopeFilter?: GuestSessionFilter
  waStatusFilter?: WaStatusFilter
  allToken?: string
  emptyCategoryToken?: string
}

/** Pembanding alfabetis Bahasa Indonesia (toleran angka, tidak peka huruf besar/kecil). */
export function compareNotionGuestNames(aName: string, bName: string): number {
  return aName.trim().localeCompare(bName.trim(), 'id', {
    sensitivity: 'base',
    numeric: true,
  })
}

function effectiveSortName(
  row: Pick<NotionSortableGuestRow, 'id' | 'name'>,
  frozenSortNameById?: Readonly<Record<string, string>>,
): string {
  if (frozenSortNameById && Object.prototype.hasOwnProperty.call(frozenSortNameById, row.id)) {
    return frozenSortNameById[row.id] ?? ''
  }
  return row.name
}

/**
 * Mengurutkan daftar baris tabel tamu sambil mempertahankan baris draf yang dipaku
 * di atas (indeks 0) atau di bawah agar tidak melompat saat pengguna sedang mengisi.
 */
export function orderNotionGuestRows<T extends NotionSortableGuestRow>(
  rows: readonly T[],
  options: OrderNotionGuestRowsOptions,
): T[] {
  const { autoSort, pinnedTopRowId, pinnedBottomRowId, frozenSortNameById } = options

  let pinnedTop: T | null = null
  let pinnedBottom: T | null = null
  const rest: { row: T; index: number }[] = []

  rows.forEach((row, index) => {
    if (pinnedTopRowId && row.id === pinnedTopRowId) {
      pinnedTop = row
      return
    }
    if (pinnedBottomRowId && row.id === pinnedBottomRowId) {
      pinnedBottom = row
      return
    }
    rest.push({ row, index })
  })

  let orderedRest: T[]
  if (!autoSort) {
    orderedRest = rest.map((entry) => entry.row)
  } else {
    const named: { row: T; index: number; sortName: string }[] = []
    const unnamed: { row: T; index: number }[] = []

    for (const entry of rest) {
      const sortName = effectiveSortName(entry.row, frozenSortNameById).trim()
      if (sortName.length > 0) {
        named.push({ ...entry, sortName })
      } else {
        unnamed.push(entry)
      }
    }

    named.sort((a, b) => {
      const nameCmp = compareNotionGuestNames(a.sortName, b.sortName)
      if (nameCmp !== 0) return nameCmp
      const titleCmp = compareNotionGuestNames(a.row.title, b.row.title)
      if (titleCmp !== 0) return titleCmp
      return a.index - b.index
    })

    orderedRest = [...named.map((e) => e.row), ...unnamed.map((e) => e.row)]
  }

  const result: T[] = []
  if (pinnedTop) result.push(pinnedTop)
  result.push(...orderedRest)
  if (pinnedBottom) result.push(pinnedBottom)
  return result
}

/**
 * Memfilter lalu mengurutkan baris tabel tamu.
 * Baris draf yang dipaku (`pinnedTopRowId` / `pinnedBottomRowId`) selalu dipertahankan
 * terlihat selama pengguna masih mengisinya meskipun filter pencarian/kategori aktif.
 */
export function filterAndOrderNotionGuestRows<T extends NotionSortableGuestRow>(
  rows: readonly T[],
  options: FilterNotionGuestRowsOptions,
): T[] {
  const {
    query = '',
    categoryFilter,
    tierFilter,
    sessionScopeFilter,
    waStatusFilter = 'all',
    allToken = '__all__',
    emptyCategoryToken = '__empty__',
    pinnedTopRowId,
    pinnedBottomRowId,
  } = options

  const filtered = rows.filter((row) => {
    if (
      (pinnedTopRowId && row.id === pinnedTopRowId) ||
      (pinnedBottomRowId && row.id === pinnedBottomRowId)
    ) {
      return true
    }

    if (categoryFilter && categoryFilter !== allToken) {
      if (categoryFilter === emptyCategoryToken) {
        if (row.category.trim()) return false
      } else if (row.category.trim().toLowerCase() !== categoryFilter.toLowerCase()) {
        return false
      }
    }

    if (tierFilter && tierFilter !== allToken) {
      if (row.tier.trim().toLowerCase() !== tierFilter.toLowerCase()) {
        return false
      }
    }

    if (
      sessionScopeFilter &&
      sessionScopeFilter !== allToken &&
      !matchesGuestSessionFilter(row.sessionScope, sessionScopeFilter, allToken)
    ) {
      return false
    }

    if (
      waStatusFilter &&
      waStatusFilter !== 'all' &&
      !matchesWaStatusFilter(
        { waInviteStatus: row.waInviteStatus, waSentAt: row.waSentAt },
        waStatusFilter,
      )
    ) {
      return false
    }

    return matchesGuestNameQuery(row, query)
  })

  return orderNotionGuestRows(filtered, options)
}

/**
 * Mensimulasikan hasil commit baris draf yang dipaku di atas:
 * melepas paku dan mengembalikan urutan baru beserta indeks akhir baris tersebut.
 */
export function commitPinnedTopNotionRow<T extends NotionSortableGuestRow>(
  rows: readonly T[],
  pinnedTopRowId: string,
  autoSort = true,
): {
  committed: boolean
  orderedRows: T[]
  settledIndex: number
} {
  const target = rows.find((r) => r.id === pinnedTopRowId)
  if (!target || target.name.trim().length === 0) {
    return {
      committed: false,
      orderedRows: orderNotionGuestRows(rows, { autoSort, pinnedTopRowId }),
      settledIndex: target ? 0 : -1,
    }
  }

  const orderedRows = orderNotionGuestRows(rows, { autoSort, pinnedTopRowId: null })
  const settledIndex = orderedRows.findIndex((r) => r.id === pinnedTopRowId)
  return {
    committed: true,
    orderedRows,
    settledIndex,
  }
}

/* --------------------- Seleksi Massal & Handoff WA --------------------- */

export interface NotionSelectAllState {
  allSelected: boolean
  someSelected: boolean
  selectedVisibleCount: number
  totalVisibleSelectable: number
}

/** Mengambil daftar ID baris yang dapat dipilih untuk aksi massal (mengabaikan draf/akan dihapus). */
export function getSelectableNotionRowIds(
  rows: readonly Pick<NotionSortableGuestRow, 'id' | 'selectable' | 'deleteMarked'>[],
): string[] {
  const ids: string[] = []
  for (const row of rows) {
    if (row.selectable === false || row.deleteMarked) continue
    ids.push(row.id)
  }
  return ids
}

/** Menghitung status checkbox header "Pilih Semua (terfilter)" beserta state indeterminate. */
export function computeNotionSelectAllState(
  visibleSelectableIds: readonly string[],
  selectedIds: ReadonlySet<string>,
): NotionSelectAllState {
  const totalVisibleSelectable = visibleSelectableIds.length
  if (totalVisibleSelectable === 0) {
    return {
      allSelected: false,
      someSelected: false,
      selectedVisibleCount: 0,
      totalVisibleSelectable: 0,
    }
  }

  let selectedVisibleCount = 0
  for (const id of visibleSelectableIds) {
    if (selectedIds.has(id)) selectedVisibleCount += 1
  }

  return {
    allSelected: selectedVisibleCount === totalVisibleSelectable,
    someSelected: selectedVisibleCount > 0 && selectedVisibleCount < totalVisibleSelectable,
    selectedVisibleCount,
    totalVisibleSelectable,
  }
}

/** Toggle satu baris pada set seleksi massal tanpa mengubah objek set lama. */
export function toggleSelectNotionRow(
  rowId: string,
  selectedIds: ReadonlySet<string>,
): Set<string> {
  const next = new Set(selectedIds)
  if (next.has(rowId)) next.delete(rowId)
  else next.add(rowId)
  return next
}

/**
 * Toggle pilih-semua pada baris yang sedang tampil (terfilter):
 * - Jika seluruh baris terfilter sudah terpilih -> batalkan pilihan seluruh baris terfilter tsb.
 * - Jika belum semua terpilih -> tambahkan seluruh baris terfilter ke pilihan.
 */
export function toggleSelectAllNotionRows(
  visibleSelectableIds: readonly string[],
  selectedIds: ReadonlySet<string>,
): Set<string> {
  const next = new Set(selectedIds)
  const { allSelected } = computeNotionSelectAllState(visibleSelectableIds, selectedIds)
  if (allSelected) {
    for (const id of visibleSelectableIds) next.delete(id)
  } else {
    for (const id of visibleSelectableIds) next.add(id)
  }
  return next
}

/** Membersihkan ID terpilih yang sudah tidak ada atau tidak lagi dapat dipilih. */
export function pruneSelectedNotionRowIds(
  selectedIds: ReadonlySet<string>,
  validSelectableIds: ReadonlySet<string>,
): Set<string> {
  const next = new Set<string>()
  for (const id of selectedIds) {
    if (validSelectableIds.has(id)) next.add(id)
  }
  return next
}

/**
 * Mengekstrak ID tamu live (`guest.id`) dari ID baris tabel (`live:<id>` atau `<id>`)
 * yang valid terhadap daftar tamu saat ini, menjaga urutan dan bebas duplikat.
 */
export function extractSelectedGuestIds(
  selectedRowIds: Iterable<string>,
  validGuestIds: ReadonlySet<string>,
): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const raw of selectedRowIds) {
    const guestId = raw.startsWith('live:') ? raw.slice(5) : raw
    if (!guestId || seen.has(guestId) || !validGuestIds.has(guestId)) continue
    seen.add(guestId)
    out.push(guestId)
  }
  return out
}

/**
 * Menyelesaikan daftar tamu terpilih dari `Daftar Tamu` untuk antrean `Undangan & WA`,
 * mempertahankan urutan handoff dan mengabaikan ID yang sudah terhapus.
 */
export function resolveWaHandoffGuests<T extends { id: string }>(
  guests: readonly T[],
  preselectedGuestIds: readonly string[],
): T[] {
  if (preselectedGuestIds.length === 0) return []
  const byId = new Map(guests.map((g) => [g.id, g]))
  const seen = new Set<string>()
  const resolved: T[] = []
  for (const id of preselectedGuestIds) {
    if (seen.has(id)) continue
    const guest = byId.get(id)
    if (!guest) continue
    seen.add(id)
    resolved.push(guest)
  }
  return resolved
}
