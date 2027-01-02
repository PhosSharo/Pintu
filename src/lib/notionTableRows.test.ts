import { describe, expect, it } from 'vitest'
import {
  commitPinnedTopNotionRow,
  computeNotionSelectAllState,
  extractSelectedGuestIds,
  filterAndOrderNotionGuestRows,
  getSelectableNotionRowIds,
  orderNotionGuestRows,
  pruneSelectedNotionRowIds,
  resolveWaHandoffGuests,
  toggleSelectAllNotionRows,
  toggleSelectNotionRow,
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

  it('membatasi pencarian teks pada tabel Daftar Tamu & Portal Pengantin hanya ke nama/gelar tamu', () => {
    const rows = [
      makeRow('live:1', 'Agus Setiawan', {
        title: 'Bpk.',
        category: 'Pihak Pria',
        tier: 'VIP',
        phoneWa: '081234567890',
        badgeLabel: 'Live',
      }),
      makeRow('live:2', 'Siti Rahma', {
        title: 'Ibu',
        category: 'Pihak Wanita',
        tier: 'Reguler',
        phoneWa: '089876543210',
        badgeLabel: 'Baru',
      }),
    ]

    expect(
      filterAndOrderNotionGuestRows(rows, { autoSort: true, query: 'Agus' }).map((r) => r.id),
    ).toEqual(['live:1'])
    expect(
      filterAndOrderNotionGuestRows(rows, { autoSort: true, query: 'Bpk. Agus' }).map((r) => r.id),
    ).toEqual(['live:1'])
    expect(
      filterAndOrderNotionGuestRows(rows, { autoSort: true, query: 'VIP' }),
    ).toEqual([])
    expect(
      filterAndOrderNotionGuestRows(rows, { autoSort: true, query: 'Pihak Pria' }),
    ).toEqual([])
    expect(
      filterAndOrderNotionGuestRows(rows, { autoSort: true, query: '081234567890' }),
    ).toEqual([])
    expect(
      filterAndOrderNotionGuestRows(rows, { autoSort: true, query: 'Live' }),
    ).toEqual([])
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

  it('memfilter Status WA pada Daftar Tamu Admin sembari menjaga baris draf yang dipaku tetap tampil', () => {
    const rows = [
      makeRow('live:1', 'Andi Pratama', {
        waInviteStatus: 'sent_manual',
        waSentAt: '2026-07-12T02:41:00Z',
      }),
      makeRow('live:2', 'Budi Santoso', {
        waInviteStatus: 'unsent',
        waSentAt: null,
      }),
      makeRow('live:3', 'Citra Dewi', {
        waInviteStatus: 'sent_blast',
        waSentAt: '2026-07-12T03:00:00Z',
      }),
      makeRow('live:4', 'Dian Kusuma', {
        waInviteStatus: 'failed',
        waSentAt: null,
      }),
      makeRow('new:draft-1', '', {
        waInviteStatus: 'unsent',
        waSentAt: null,
      }),
    ]

    expect(
      filterAndOrderNotionGuestRows(rows, {
        autoSort: true,
        waStatusFilter: 'all',
      }).map((r) => r.id),
    ).toEqual(['live:1', 'live:2', 'live:3', 'live:4', 'new:draft-1'])

    expect(
      filterAndOrderNotionGuestRows(rows, {
        autoSort: true,
        waStatusFilter: 'sent',
      }).map((r) => r.id),
    ).toEqual(['live:1', 'live:3'])

    expect(
      filterAndOrderNotionGuestRows(rows, {
        autoSort: true,
        waStatusFilter: 'unsent',
      }).map((r) => r.id),
    ).toEqual(['live:2', 'live:4', 'new:draft-1'])

    expect(
      filterAndOrderNotionGuestRows(rows, {
        autoSort: true,
        waStatusFilter: 'failed',
      }).map((r) => r.id),
    ).toEqual(['live:4'])

    // Baris draf atas tetap terlihat meski filter `Terkirim WA` sedang aktif
    expect(
      filterAndOrderNotionGuestRows(rows, {
        autoSort: true,
        pinnedTopRowId: 'new:draft-1',
        waStatusFilter: 'sent',
      }).map((r) => r.id),
    ).toEqual(['new:draft-1', 'live:1', 'live:3'])
  })

  it('memfilter berdasarkan Sesi Undangan (Semua Sesi / Semua / Akad / Resepsi)', () => {
    const rows = [
      makeRow('live:1', 'Andi Pratama', { sessionScope: 'all' }),
      makeRow('live:2', 'Budi Santoso', { sessionScope: 'akad' }),
      makeRow('live:3', 'Citra Dewi', { sessionScope: 'resepsi' }),
      makeRow('live:4', 'Dian Kusuma'), // default tanpa sessionScope -> 'all'
      makeRow('new:draft-1', '', { sessionScope: 'all' }),
    ]

    expect(
      filterAndOrderNotionGuestRows(rows, {
        autoSort: true,
        sessionScopeFilter: '__all__',
      }).map((r) => r.id),
    ).toEqual(['live:1', 'live:2', 'live:3', 'live:4', 'new:draft-1'])

    expect(
      filterAndOrderNotionGuestRows(rows, {
        autoSort: true,
        sessionScopeFilter: 'akad',
      }).map((r) => r.id),
    ).toEqual(['live:2'])

    expect(
      filterAndOrderNotionGuestRows(rows, {
        autoSort: true,
        sessionScopeFilter: 'resepsi',
      }).map((r) => r.id),
    ).toEqual(['live:3'])

    expect(
      filterAndOrderNotionGuestRows(rows, {
        autoSort: true,
        sessionScopeFilter: 'all',
      }).map((r) => r.id),
    ).toEqual(['live:1', 'live:4', 'new:draft-1'])

    // Baris draf yang dipaku tetap terlihat meski filter sesi aktif
    expect(
      filterAndOrderNotionGuestRows(rows, {
        autoSort: true,
        pinnedTopRowId: 'new:draft-1',
        sessionScopeFilter: 'akad',
      }).map((r) => r.id),
    ).toEqual(['new:draft-1', 'live:2'])
  })

  it('mengelola seleksi massal (pilih semua terfilter, indeterminate, bersihkan, dan handoff ke Undangan & WA)', () => {
    const rows = [
      makeRow('live:g1', 'Andi', { selectable: true }),
      makeRow('live:g2', 'Budi', { selectable: true }),
      makeRow('live:g3', 'Citra', { selectable: true, deleteMarked: true }),
      makeRow('new:draft-1', 'Draf Baru', { selectable: false }),
    ]

    // Hanya baris live yang tidak ditandai hapus yang dapat dipilih
    const selectableIds = getSelectableNotionRowIds(rows)
    expect(selectableIds).toEqual(['live:g1', 'live:g2'])

    // Kondisi awal kosong
    let selected = new Set<string>()
    expect(computeNotionSelectAllState(selectableIds, selected)).toEqual({
      allSelected: false,
      someSelected: false,
      selectedVisibleCount: 0,
      totalVisibleSelectable: 2,
    })

    // Pilih satu baris -> state indeterminate (someSelected = true)
    selected = toggleSelectNotionRow('live:g1', selected)
    expect(computeNotionSelectAllState(selectableIds, selected)).toEqual({
      allSelected: false,
      someSelected: true,
      selectedVisibleCount: 1,
      totalVisibleSelectable: 2,
    })

    // Klik Pilih Semua (terfilter) -> seluruh baris terfilter terpilih
    selected = toggleSelectAllNotionRows(selectableIds, selected)
    expect(Array.from(selected)).toEqual(['live:g1', 'live:g2'])
    expect(computeNotionSelectAllState(selectableIds, selected).allSelected).toBe(true)

    // Klik Pilih Semua lagi saat semua terpilih -> batalkan pilihan baris terfilter saja
    selected.add('live:g9') // baris di luar filter saat ini
    const afterUnselectFiltered = toggleSelectAllNotionRows(selectableIds, selected)
    expect(Array.from(afterUnselectFiltered)).toEqual(['live:g9'])

    // Pembersihan ID usang saat data berubah
    const pruned = pruneSelectedNotionRowIds(
      new Set(['live:g1', 'live:deleted', 'new:draft-1']),
      new Set(selectableIds),
    )
    expect(Array.from(pruned)).toEqual(['live:g1'])

    // Handoff ID tamu live ke seksi Undangan & WA
    const validGuestIds = new Set(['g1', 'g2', 'g3'])
    const handoffIds = extractSelectedGuestIds(
      ['live:g2', 'live:g1', 'live:g2', 'new:draft-1', 'live:unknown'],
      validGuestIds,
    )
    expect(handoffIds).toEqual(['g2', 'g1'])

    const resolvedGuests = resolveWaHandoffGuests(
      [
        { id: 'g1', name: 'Andi' },
        { id: 'g2', name: 'Budi' },
        { id: 'g3', name: 'Citra' },
      ],
      ['g2', 'g1', 'g-missing', 'g2'],
    )
    expect(resolvedGuests.map((g) => g.id)).toEqual(['g2', 'g1'])
  })
})
