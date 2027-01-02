import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { readSheet } from 'read-excel-file/node'
import { describe, expect, it } from 'vitest'
import {
  analyzeMergeBatchDuplicates,
  applySkipAllDuplicates,
  buildInitialResolutions,
  buildMergeResolutionPayload,
  normalizeGuestNameForDuplicate,
  normalizeGuestPhoneForDuplicate,
  summarizeMergeResolutions,
  type ExistingGuestMatchRef,
  type GuestMergeDraftRow,
} from './guestDuplicate'
import { buildGuestCsvString, buildGuestXlsxBytes, parsePastedGuestRows } from './guestExport'
import { GUEST_TEMPLATE_HEADERS, parseGuestCsv } from './csvImport'
import NotionGuestTable from '../components/NotionGuestTable'
import { ToastProvider } from '../components/ui'

const EXISTING_GUESTS: ExistingGuestMatchRef[] = [
  {
    id: 'g-1',
    name: 'Bambang Wijaya',
    title: 'Bapak',
    peopleInvited: 2,
    category: 'Pihak Pria',
    tier: 'VIP',
    phoneWa: '0812-3456-7890',
  },
  {
    id: 'g-2',
    name: 'Hj. Siti Rahmawati',
    title: 'Ibu',
    peopleInvited: 4,
    category: 'Pihak Wanita',
    tier: 'Reguler',
    phoneWa: '+62 819 8765 4321',
  },
]

function row(overrides: Partial<GuestMergeDraftRow> & { clientRowId: string; name: string }): GuestMergeDraftRow {
  return {
    action: 'add',
    targetGuestId: null,
    title: '',
    pax: 2,
    category: 'Pihak Pria',
    tier: 'Reguler',
    phoneWa: '',
    ...overrides,
  }
}

describe('normalisasi nama & nomor HP untuk deteksi duplikat', () => {
  it('menormalkan format nomor HP Indonesia yang berbeda menjadi 62...', () => {
    expect(normalizeGuestPhoneForDuplicate('0812-3456-7890')).toBe('6281234567890')
    expect(normalizeGuestPhoneForDuplicate('+62 812 3456 7890')).toBe('6281234567890')
    expect(normalizeGuestPhoneForDuplicate('6281234567890')).toBe('6281234567890')
    expect(normalizeGuestPhoneForDuplicate('')).toBeNull()
  })

  it('menormalkan nama tanpa peka gelar, tanda baca, huruf besar, maupun spasi ganda', () => {
    expect(normalizeGuestNameForDuplicate('Bpk. Bambang   Wijaya')).toBe('bambang wijaya')
    expect(normalizeGuestNameForDuplicate('Bapak Bambang Wijaya')).toBe('bambang wijaya')
    expect(normalizeGuestNameForDuplicate('Dr. Hj. Siti Rahmawati!')).toBe('siti rahmawati')
    expect(normalizeGuestNameForDuplicate('siti rahmawati')).toBe('siti rahmawati')
  })
})

describe('analyzeMergeBatchDuplicates & resolusi merge', () => {
  it('mendeteksi duplikat nomor HP, duplikat nama, duplikat internal batch, dan perubahan target', () => {
    const batch: GuestMergeDraftRow[] = [
      // 1. Duplikat No HP terhadap g-1 (0812... vs +62 812...)
      row({
        clientRowId: 'r-phone-dup',
        name: 'Pak Bambang W.',
        phoneWa: '+62 812 3456 7890',
        pax: 3,
      }),
      // 2. Duplikat Nama terhadap g-2 (mengabaikan gelar Hj. & huruf kapital)
      row({
        clientRowId: 'r-name-dup',
        name: 'Ibu SITI   Rahmawati',
        phoneWa: '',
        pax: 2,
      }),
      // 3. Tamu baru bersih
      row({
        clientRowId: 'r-fresh',
        name: 'Andi Pratama',
        phoneWa: '085611223344',
        pax: 2,
      }),
      // 4. Duplikat internal batch (nama sama dengan r-fresh)
      row({
        clientRowId: 'r-batch-dup-name',
        name: 'Bapak Andi Pratama',
        phoneWa: '',
        pax: 1,
      }),
      // 5. Duplikat internal batch (no HP sama dengan r-fresh)
      row({
        clientRowId: 'r-batch-dup-phone',
        name: 'Andi P.',
        phoneWa: '+62 856 1122 3344',
        pax: 1,
      }),
      // 6. Perubahan langsung tamu live g-2
      row({
        clientRowId: 'r-target-edit',
        action: 'update',
        targetGuestId: 'g-2',
        name: 'Siti Rahmawati',
        pax: 5,
        phoneWa: '081987654321',
      }),
    ]

    const analyzed = analyzeMergeBatchDuplicates(batch, EXISTING_GUESTS)
    const byId = new Map(analyzed.map((a) => [a.row.clientRowId, a]))

    expect(byId.get('r-phone-dup')?.conflictKind).toBe('duplicate_phone')
    expect(byId.get('r-phone-dup')?.matchedGuest?.id).toBe('g-1')
    expect(byId.get('r-phone-dup')?.isDuplicate).toBe(true)

    expect(byId.get('r-name-dup')?.conflictKind).toBe('duplicate_name')
    expect(byId.get('r-name-dup')?.matchedGuest?.id).toBe('g-2')
    expect(byId.get('r-name-dup')?.isDuplicate).toBe(true)

    expect(byId.get('r-fresh')?.conflictKind).toBe('new')
    expect(byId.get('r-fresh')?.isDuplicate).toBe(false)

    expect(byId.get('r-batch-dup-name')?.conflictKind).toBe('duplicate_name')
    expect(byId.get('r-batch-dup-name')?.duplicateSource).toBe('batch')
    expect(byId.get('r-batch-dup-name')?.defaultDecision).toBe('skip')

    expect(byId.get('r-batch-dup-phone')?.conflictKind).toBe('duplicate_phone')
    expect(byId.get('r-batch-dup-phone')?.duplicateSource).toBe('batch')
    expect(byId.get('r-batch-dup-phone')?.defaultDecision).toBe('skip')

    expect(byId.get('r-target-edit')?.conflictKind).toBe('update_target')
    expect(byId.get('r-target-edit')?.isDuplicate).toBe(false)
    expect(byId.get('r-target-edit')?.defaultDecision).toBe('update')

    // Cek ringkasan awal & setelah "Lewati Semua Duplikat"
    const initialDecisions = buildInitialResolutions(analyzed)
    expect(summarizeMergeResolutions(analyzed, initialDecisions)).toEqual({
      total: 6,
      insertCount: 1,
      updateCount: 3, // r-phone-dup, r-name-dup, r-target-edit
      deleteCount: 0,
      skipCount: 2, // 2 duplikat batch
      duplicateCount: 4,
    })

    const skippedDuplicates = applySkipAllDuplicates(analyzed, initialDecisions)
    expect(summarizeMergeResolutions(analyzed, skippedDuplicates)).toEqual({
      total: 6,
      insertCount: 1,
      updateCount: 1, // hanya r-target-edit yang bukan duplikat
      deleteCount: 0,
      skipCount: 4,
      duplicateCount: 4,
    })

    const payload = buildMergeResolutionPayload(analyzed, skippedDuplicates)
    expect(payload.find((p) => p.clientRowId === 'r-target-edit')).toMatchObject({
      decision: 'update',
      targetGuestId: 'g-2',
      pax: 5,
    })
    expect(payload.find((p) => p.clientRowId === 'r-fresh')).toMatchObject({
      decision: 'insert',
      targetGuestId: null,
      name: 'Andi Pratama',
    })
  })

  it('menangani pengajuan penghapusan tamu dari pengantin (delete_target, delete_missing, & override skip)', () => {
    const batch: GuestMergeDraftRow[] = [
      row({
        clientRowId: 'del-g-1',
        action: 'delete',
        targetGuestId: 'g-1',
        name: 'Bambang Wijaya',
        pax: 2,
      }),
      row({
        clientRowId: 'del-gone',
        action: 'delete',
        targetGuestId: 'g-sudah-hilang',
        name: 'Tamu Lama',
        pax: 1,
      }),
    ]

    const analyzed = analyzeMergeBatchDuplicates(batch, EXISTING_GUESTS)
    const byId = new Map(analyzed.map((a) => [a.row.clientRowId, a]))

    expect(byId.get('del-g-1')?.conflictKind).toBe('delete_target')
    expect(byId.get('del-g-1')?.matchedGuest?.id).toBe('g-1')
    expect(byId.get('del-g-1')?.defaultDecision).toBe('delete')

    expect(byId.get('del-gone')?.conflictKind).toBe('delete_missing')
    expect(byId.get('del-gone')?.matchedGuest).toBeNull()
    expect(byId.get('del-gone')?.defaultDecision).toBe('skip')

    const initial = buildInitialResolutions(analyzed)
    expect(summarizeMergeResolutions(analyzed, initial)).toEqual({
      total: 2,
      insertCount: 0,
      updateCount: 0,
      deleteCount: 1,
      skipCount: 1,
      duplicateCount: 0,
    })

    const payload = buildMergeResolutionPayload(analyzed, initial)
    expect(payload.find((p) => p.clientRowId === 'del-g-1')).toMatchObject({
      decision: 'delete',
      targetGuestId: 'g-1',
    })
    expect(payload.find((p) => p.clientRowId === 'del-gone')).toMatchObject({
      decision: 'skip',
      targetGuestId: null,
    })

    // Admin dapat memilih mempertahankan tamu (`skip`) sehingga tidak terhapus
    const keptDecisions = { ...initial, 'del-g-1': 'skip' as const }
    expect(summarizeMergeResolutions(analyzed, keptDecisions).deleteCount).toBe(0)
    expect(buildMergeResolutionPayload(analyzed, keptDecisions)[0].decision).toBe('skip')
  })
})

describe('ekspor CSV/XLSX & tempel TSV resmi (termasuk kolom Sesi)', () => {
  it('menghasilkan CSV berisi kolom Sesi yang dapat diimpor ulang dengan tepat oleh parseGuestCsv', () => {
    const csv = buildGuestCsvString([
      {
        name: 'Bambang Wijaya',
        title: 'Bapak',
        pax: 2,
        category: 'Pihak Pria',
        tier: 'VIP',
        sessionScope: 'akad',
        phoneWa: '081234567890',
      },
      {
        name: 'Andi Pratama',
        title: '',
        pax: 1,
        category: 'Pihak Wanita',
        tier: 'Reguler',
        sessionScope: 'resepsi',
        phoneWa: '',
      },
    ])
    const parsed = parseGuestCsv(csv)
    expect(parsed.rows).toHaveLength(2)
    expect(parsed.rows[0]).toMatchObject({
      name: 'Bambang Wijaya',
      title: 'Bapak',
      peopleInvited: 2,
      category: 'Pihak Pria',
      tier: 'VIP',
      sessionScope: 'akad',
      phoneWa: '081234567890',
    })
    expect(parsed.rows[1].sessionScope).toBe('resepsi')

    // Perlindungan injeksi formula spreadsheet pada ekspor CSV
    const dangerousCsv = buildGuestCsvString([
      { name: '=CMD()', title: '+1', pax: 1, category: '@SUM(A1)', tier: 'VIP', phoneWa: '-123' },
    ])
    expect(dangerousCsv).toContain("'=CMD()")
    expect(dangerousCsv).toContain("'+1")
    expect(dangerousCsv).toContain("'@SUM(A1)")
    expect(dangerousCsv).toContain("'-123")
  })

  it('menghasilkan arsip OOXML .xlsx valid dengan kolom Sesi dan tanda tangan PKZIP', async () => {
    const bytes = buildGuestXlsxBytes([
      {
        name: 'Bambang Wijaya',
        title: 'Bapak',
        pax: 2,
        category: 'Pihak Pria',
        tier: 'VIP',
        sessionScope: 'akad',
        phoneWa: '081234567890',
      },
    ])
    expect(bytes.byteLength).toBeGreaterThan(500)
    // PK\x03\x04 local file header signature
    expect(bytes[0]).toBe(0x50)
    expect(bytes[1]).toBe(0x4b)
    expect(bytes[2]).toBe(0x03)
    expect(bytes[3]).toBe(0x04)

    const sheet = await readSheet(Buffer.from(bytes))
    expect(sheet[0]).toEqual([...GUEST_TEMPLATE_HEADERS])
    expect(sheet[1]).toEqual(['Bambang Wijaya', 'Bapak', 2, 'Pihak Pria', 'VIP', 'Akad', '081234567890'])
  })

  it('tetap menghasilkan CSV & .xlsx valid berisi 7 header resmi saat daftar tamu masih kosong (0 baris)', async () => {
    const emptyCsv = buildGuestCsvString([])
    const parsedCsv = parseGuestCsv(emptyCsv)
    expect(parsedCsv.rows).toHaveLength(0)
    expect(parsedCsv.headers).toEqual(['nama', 'gelar', 'jumlah orang', 'kategori', 'tipe', 'sesi', 'no hp'])

    const emptyXlsx = buildGuestXlsxBytes([])
    expect(emptyXlsx[0]).toBe(0x50)
    expect(emptyXlsx[1]).toBe(0x4b)
    const sheet = await readSheet(Buffer.from(emptyXlsx))
    expect(sheet).toEqual([[...GUEST_TEMPLATE_HEADERS]])
  })

  it('menampilkan kolom Sesi bahkan saat hideTierColumn aktif (mode Undangan Digital saja)', () => {
    const html = renderToStaticMarkup(
      createElement(
        ToastProvider,
        null,
        createElement(NotionGuestTable, {
          tableVariant: 'couple-guests',
          hideTierColumn: true,
          rows: [
            {
              id: 'live:1',
              name: 'Andi Pratama',
              title: 'Bapak',
              pax: 2,
              category: 'Pihak Pria',
              tier: 'Reguler',
              sessionScope: 'akad',
              phoneWa: '081234567890',
            },
          ],
          categories: ['Pihak Pria'],
          tiers: ['Reguler'],
          defaultTier: 'Reguler',
        }),
      ),
    )
    expect(html).toContain('Sesi')
    expect(html).toContain('Semua Sesi')
    expect(html).toContain('Akad')
    expect(html).not.toContain('Semua Tipe')
  })

  it('menampilkan seluruh aksi pertama kali (Tambah Baris, Template, Impor, Ekspor, zona tempel) saat daftar tamu Admin & Pengantin kosong', () => {
    for (const variant of ['admin-guests', 'couple-guests'] as const) {
      const html = renderToStaticMarkup(
        createElement(
          ToastProvider,
          null,
          createElement(NotionGuestTable, {
            tableVariant: variant,
            rows: [],
            categories: ['Pihak Wanita', 'Pihak Pria'],
            tiers: ['VIP', 'Reguler', 'Umum'],
            defaultTier: 'Reguler',
            showWaColumn: variant === 'admin-guests',
            enableBulkSelection: variant === 'admin-guests',
            onUpdateRow: () => {},
            onAddBlankRow: () => 'new:1',
            onAppendRows: () => {},
            onDeleteRow: () => {},
            onRevertRow: () => {},
          }),
        ),
      )
      expect(html).toContain('Tambah Baris')
      expect(html).toContain('Template')
      expect(html).toContain('Impor')
      expect(html).toContain('Ekspor')
      expect(html).toContain('data-empty-paste-zone="true"')
    }
  })

  it('mengurai tempelan multi-baris TSV dari Excel/Google Sheets dan melewati header otomatis', () => {
    const pasted = [
      'Nama\tGelar\tJumlah Orang\tKategori\tTipe\tNo HP',
      'Bambang Wijaya\tBapak\t2\tPihak Pria\tVIP\t081234567890',
      'Siti Rahmawati\tIbu\t4 org\tPihak Wanita\t\t081987654321',
    ].join('\n')

    expect(parsePastedGuestRows(pasted, 'Reguler')).toEqual([
      {
        name: 'Bambang Wijaya',
        title: 'Bapak',
        pax: 2,
        category: 'Pihak Pria',
        tier: 'VIP',
        phoneWa: '081234567890',
      },
      {
        name: 'Siti Rahmawati',
        title: 'Ibu',
        pax: 4,
        category: 'Pihak Wanita',
        tier: 'Reguler',
        phoneWa: '081987654321',
      },
    ])

    // Format 7 kolom terbaru dengan kolom Sesi
    const pastedWithSession = [
      'Nama\tGelar\tJumlah Orang\tKategori\tTipe\tSesi\tNo HP',
      'Bambang Wijaya\tBapak\t2\tPihak Pria\tVIP\tAkad\t081234567890',
      'Siti Rahmawati\tIbu\t4\tPihak Wanita\tReguler\tResepsi\t081987654321',
    ].join('\n')

    expect(parsePastedGuestRows(pastedWithSession, 'Reguler')).toEqual([
      {
        name: 'Bambang Wijaya',
        title: 'Bapak',
        pax: 2,
        category: 'Pihak Pria',
        tier: 'VIP',
        sessionScope: 'akad',
        phoneWa: '081234567890',
      },
      {
        name: 'Siti Rahmawati',
        title: 'Ibu',
        pax: 4,
        category: 'Pihak Wanita',
        tier: 'Reguler',
        sessionScope: 'resepsi',
        phoneWa: '081987654321',
      },
    ])
  })
})
