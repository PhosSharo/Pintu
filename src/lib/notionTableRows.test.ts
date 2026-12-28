import { describe, expect, it } from 'vitest'
import {
  commitPinnedTopNotionRow,
  filterAndOrderNotionGuestRows,
  orderNotionGuestRows,
  type NotionSortableGuestRow,
} from './notionTableRows'

function makeRow(
  id: string,
  name: string,
  overrides: Partial<NotionSortableGuestRow> = {},
): NotionSortableGuestRow {
  return {
    id,
    name,
    title: '',
    category: 'Pihak Wanita',
    tier: 'Reguler',
    phoneWa: '',
    ...overrides,
  }
}

describe('notionTableRows (paku baris draf atas & commit ke urutan alfabetis)', () => {
  it('memaku baris draf baru di indeks 0 meski nama berubah di tengah pengetikan', () => {
    const base = [
      makeRow('live:3', 'Dewi Lestari'),
      makeRow('live:1', 'Andi Pratama'),
      makeRow('live:2', 'Budi Santoso'),
      makeRow('new:draft-1', ''),
    ]

    const whileBlank = orderNotionGuestRows(base, {
      autoSort: true,
      pinnedTopRowId: 'new:draft-1',
    })
    expect(whileBlank.map((r) => r.id)).toEqual([
      'new:draft-1',
      'live:1',
      'live:2',
      'live:3',
    ])

    // Saat pengguna mengetik nama "Zaki", baris tetap dipaku di indeks 0 dan tidak ditarik auto-sort
    const whileTyping = base.map((r) =>
      r.id === 'new:draft-1' ? { ...r, name: 'Zaki Mahendra', title: 'Bapak', phoneWa: '081234567890' } : r,
    )
    const stillPinned = orderNotionGuestRows(whileTyping, {
      autoSort: true,
      pinnedTopRowId: 'new:draft-1',
    })
    expect(stillPinned[0].id).toBe('new:draft-1')
    expect(stillPinned.map((r) => r.id)).toEqual([
      'new:draft-1',
      'live:1',
      'live:2',
      'live:3',
    ])
  })

  it('melepas paku saat commit dan menempatkan baris tepat pada posisi alfabetisnya', () => {
    const rows = [
      makeRow('live:1', 'Andi Pratama'),
      makeRow('live:2', 'Budi Santoso'),
      makeRow('live:3', 'Dewi Lestari'),
      makeRow('new:draft-1', 'Citra Kirana'),
    ]

    const result = commitPinnedTopNotionRow(rows, 'new:draft-1', true)
    expect(result.committed).toBe(true)
    expect(result.settledIndex).toBe(2)
    expect(result.orderedRows.map((r) => r.name)).toEqual([
      'Andi Pratama',
      'Budi Santoso',
      'Citra Kirana',
      'Dewi Lestari',
    ])
  })

  it('menolak commit bila Nama pada baris draf atas masih kosong dan mempertahankannya di indeks 0', () => {
    const rows = [
      makeRow('live:1', 'Andi Pratama'),
      makeRow('new:draft-empty', '   '),
    ]

    const result = commitPinnedTopNotionRow(rows, 'new:draft-empty', true)
    expect(result.committed).toBe(false)
    expect(result.settledIndex).toBe(0)
    expect(result.orderedRows[0].id).toBe('new:draft-empty')
  })

  it('mempertahankan baris draf atas tetap terlihat saat filter pencarian/kategori aktif', () => {
    const rows = [
      makeRow('live:1', 'Andi Pratama', { category: 'Pihak Pria', tier: 'VIP' }),
      makeRow('live:2', 'Budi Santoso', { category: 'Pihak Wanita', tier: 'Reguler' }),
      makeRow('new:draft-1', '', { category: 'Pihak Wanita', tier: 'Reguler' }),
    ]

    const visible = filterAndOrderNotionGuestRows(rows, {
      autoSort: true,
      pinnedTopRowId: 'new:draft-1',
      query: 'Andi',
      categoryFilter: 'Pihak Pria',
      tierFilter: 'VIP',
    })

    expect(visible.map((r) => r.id)).toEqual(['new:draft-1', 'live:1'])
  })

  it('mempertahankan urutan asli batch saat autoSort dinonaktifkan (tinjauan merge pengantin)', () => {
    const rows = [
      makeRow('m-1', 'Zaki'),
      makeRow('m-2', 'Andi'),
      makeRow('m-3', 'Budi'),
    ]

    const ordered = orderNotionGuestRows(rows, { autoSort: false })
    expect(ordered.map((r) => r.id)).toEqual(['m-1', 'm-2', 'm-3'])
  })

  it('membekukan posisi baris biasa selama sel Nama sedang disunting', () => {
    const rows = [
      makeRow('live:1', 'Andi'),
      makeRow('live:2', 'Zebra'), // sedang diubah dari "Budi" menjadi "Zebra"
      makeRow('live:3', 'Citra'),
    ]

    const whileFocused = orderNotionGuestRows(rows, {
      autoSort: true,
      frozenSortNameById: { 'live:2': 'Budi' },
    })
    expect(whileFocused.map((r) => r.id)).toEqual(['live:1', 'live:2', 'live:3'])

    const afterBlur = orderNotionGuestRows(rows, { autoSort: true })
    expect(afterBlur.map((r) => r.id)).toEqual(['live:1', 'live:3', 'live:2'])
  })
})
