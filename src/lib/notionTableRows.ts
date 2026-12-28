/**
 * Pengurutan & pemfilteran baris untuk tabel tamu bergaya Notion (`NotionGuestTable`).
 *
 * Mendukung alur tambah baris dari atas tanpa gulir:
 * - Baris draf aktif (`pinnedTopRowId`) dipaku sementara di indeks 0 tepat di bawah
 *   header lengket agar auto-sort tidak memindahkan baris saat pengguna masih mengetik.
 * - Saat baris draf aktif diselesaikan (commit), baris dilepas dari paku atas dan
 *   otomatis menempati posisi alfabetis alaminya.
 */

export interface NotionSortableGuestRow {
  id: string
  name: string
  title: string
  category: string
  tier: string
  phoneWa: string
  badgeLabel?: string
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
    allToken = '__all__',
    emptyCategoryToken = '__empty__',
    pinnedTopRowId,
    pinnedBottomRowId,
  } = options

  const q = query.trim().toLowerCase()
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

    if (!q) return true
    const hay =
      `${row.title} ${row.name} ${row.category} ${row.tier} ${row.phoneWa} ${row.badgeLabel ?? ''}`.toLowerCase()
    return hay.includes(q)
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
