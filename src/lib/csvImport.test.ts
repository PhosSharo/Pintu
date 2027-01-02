import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { readFileSync } from 'node:fs'
import ExcelJS from 'exceljs'
import { describe, expect, it, vi } from 'vitest'
import {
  GUEST_TEMPLATE_HEADERS,
  parseGuestCsv,
  parseGuestSheet,
} from './csvImport'
import { ALLOW_REPLACE_ALL_IMPORT, importGuests } from '../data/csv'
import type { EventSnapshot } from '../data/queries'

const saveGuestMock = vi.fn()
const addCategoryMock = vi.fn()
const addRoomMock = vi.fn()
const deleteAllGuestsMock = vi.fn()

vi.mock('../data/mutations', () => ({
  saveGuest: (...args: unknown[]) => saveGuestMock(...args),
  addCategory: (...args: unknown[]) => addCategoryMock(...args),
  addRoom: (...args: unknown[]) => addRoomMock(...args),
  deleteAllGuests: (...args: unknown[]) => deleteAllGuestsMock(...args),
}))

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')

function makeMinimalSnapshot(): EventSnapshot {
  return {
    event: {
      id: 'ev-1',
      name: 'Resepsi NERO',
      date: '2026-08-18',
      type: 'pernikahan',
      status: 'aktif',
      seatedTrackingEnabled: false,
    },
    rooms: [{ id: 'room-1', name: 'Lantai 1', sortOrder: 0 }],
    categories: [{ id: 'cat-pria', name: 'Pihak Pria', color: '#2F6F55', sortOrder: 0, isVip: false }],
    tiers: [
      { id: 'tier-vip', name: 'VIP', color: '#5B2E8A', sortOrder: 0, isDefault: false, isPriority: true },
      { id: 'tier-umum', name: 'Umum', color: '#4E8A6E', sortOrder: 1, isDefault: true, isPriority: false },
    ],
    tables: [],
    chairs: [],
    blocks: [],
    guests: [
      {
        id: 'existing-1',
        title: 'Bpk.',
        name: 'Tamu Lama',
        peopleInvited: 2,
        categoryId: 'cat-pria',
        tierId: 'tier-umum',
        tableId: null,
        chairIds: [],
        note: '',
        phoneWa: '081111111111',
        inviteToken: 'tok-existing',
        isVip: false,
        isWalkIn: false,
        attendanceStatus: 'hadir',
        createdAt: '2026-08-18T00:00:00Z',
        updatedAt: '2026-08-18T00:00:00Z',
      },
    ],
    arrivals: [],
    rundown: [],
    staff: [],
    auditLogs: [],
  } as unknown as EventSnapshot
}

describe('Template Excel & Parser Daftar Tamu', () => {
  it('menyertakan kolom Sesi dan No HP serta tidak menyertakan kolom Catatan pada definisi template', () => {
    expect(GUEST_TEMPLATE_HEADERS).toContain('Sesi')
    expect(GUEST_TEMPLATE_HEADERS).toContain('No HP')
    expect(GUEST_TEMPLATE_HEADERS).not.toContain('Catatan')
    expect([...GUEST_TEMPLATE_HEADERS]).toEqual([
      'Nama',
      'Gelar',
      'Jumlah Orang',
      'Kategori',
      'Tipe',
      'Sesi',
      'No HP',
    ])
  })

  it('menghasilkan berkas public/template-tamu.xlsx dengan kolom Sesi & No HP, tanpa Catatan, dan dapat diurai ulang', async () => {
    const templatePath = path.join(ROOT, 'public', 'template-tamu.xlsx')
    const wb = new ExcelJS.Workbook()
    await wb.xlsx.readFile(templatePath)

    expect(wb.creator).toBe('NERO')

    const dataSheet = wb.getWorksheet('Daftar Tamu')
    expect(dataSheet).toBeDefined()

    const headerValues = (dataSheet!.getRow(1).values as unknown[]).slice(1).map((v) => String(v ?? ''))
    expect(headerValues).toEqual(['Nama', 'Gelar', 'Jumlah Orang', 'Kategori', 'Tipe', 'Sesi', 'No HP'])
    expect(headerValues).toContain('Sesi')
    expect(headerValues).toContain('No HP')
    expect(headerValues).not.toContain('Catatan')

    // Ekstrak baris header + 3 baris contoh untuk memastikan round-trip parser berjalan mulus.
    const matrix: unknown[][] = []
    for (let r = 1; r <= 4; r++) {
      const row = dataSheet!.getRow(r)
      matrix.push(headerValues.map((_, idx) => row.getCell(idx + 1).value ?? ''))
    }
    const parsed = parseGuestSheet(matrix)
    expect(parsed.rows).toHaveLength(3)
    expect(parsed.rows[0]).toMatchObject({
      name: 'Bambang Wijaya',
      title: 'Bapak',
      peopleInvited: 2,
      category: 'Pihak Pria',
      tier: 'VIP',
      sessionScope: 'all',
      phoneWa: '081234567890',
      note: '',
    })
    expect(parsed.rows[1].sessionScope).toBe('akad')
    expect(parsed.rows[1].phoneWa).toBe('081987654321')
    expect(parsed.rows[2].sessionScope).toBe('resepsi')
    // Baris contoh ke-3 sengaja kosong untuk menegaskan No HP bersifat opsional.
    expect(parsed.rows[2].phoneWa).toBeNull()

    const guideSheet = wb.getWorksheet('Panduan')
    expect(guideSheet).toBeDefined()
    const guideColumns: string[] = []
    for (let r = 4; r <= 12; r++) {
      const val = String(guideSheet!.getCell(r, 2).value ?? '').trim()
      if (val && !val.startsWith('•')) guideColumns.push(val)
    }
    expect(guideColumns).toContain('Sesi')
    expect(guideColumns).toContain('No HP')
    expect(guideColumns).not.toContain('Catatan')
  })

  it('mendukung kolom opsional Sesi pada impor CSV (Akad, Resepsi, Semua, dan kosong)', async () => {
    const csv = [
      'Nama,Jumlah Orang,Sesi,No HP',
      'Rina Kusuma,2,Akad,081234567890',
      'Dodi Santoso,1,Hanya Resepsi,',
      'Tia Lestari,3,Semua,081299998888',
      'Budi Tanpa Sesi,2,,',
    ].join('\n')

    const parsed = parseGuestCsv(csv)
    expect(parsed.rows).toHaveLength(4)
    expect(parsed.rows[0].sessionScope).toBe('akad')
    expect(parsed.rows[1].sessionScope).toBe('resepsi')
    expect(parsed.rows[2].sessionScope).toBe('all')
    expect(parsed.rows[3].sessionScope).toBeUndefined()

    saveGuestMock.mockReset().mockResolvedValue({ ok: true, data: { id: 'new-sesi' } })
    const snapshot = makeMinimalSnapshot()
    await importGuests('ev-1', snapshot, parsed.rows)
    expect(saveGuestMock).toHaveBeenNthCalledWith(
      1,
      'ev-1',
      expect.objectContaining({ name: 'Rina Kusuma', sessionScope: 'akad' }),
    )
    expect(saveGuestMock).toHaveBeenNthCalledWith(
      2,
      'ev-1',
      expect.objectContaining({ name: 'Dodi Santoso', sessionScope: 'resepsi' }),
    )
  })

  it('memetakan alias No HP, No HP (opsional), Telepon, dan WhatsApp dengan No HP opsional', () => {
    const variants = [
      'Nama,Jumlah Orang,No HP\nRina Kusuma,2,081234567890\nDodi Santoso,1,',
      'Nama,Jumlah Orang,No HP (opsional)\nRina Kusuma,2,081234567890\nDodi Santoso,1,',
      'Nama,Jumlah Orang,Telepon\nRina Kusuma,2,081234567890\nDodi Santoso,1,',
      'Nama,Jumlah Orang,WhatsApp\nRina Kusuma,2,081234567890\nDodi Santoso,1,',
    ]

    for (const csv of variants) {
      const parsed = parseGuestCsv(csv)
      expect(parsed.rows).toHaveLength(2)
      expect(parsed.rows[0].phoneWa).toBe('081234567890')
      expect(parsed.rows[1].phoneWa).toBeNull()
    }
  })

  it('mengabaikan kolom legacy Catatan dengan aman tanpa gagal saat berkas lama diunggah', () => {
    const legacyCsv = [
      'Nama,Gelar,Jumlah Orang,Kategori,Tipe,Catatan,No. WA',
      'Budi Hartono,Bpk.,2,Pihak Pria,VIP,Butuh kursi dekat pintu,081299998888',
      'Sari Dewi,Ibu,3,Pihak Wanita,Reguler,Alergi kacang,',
    ].join('\n')

    const parsed = parseGuestCsv(legacyCsv)
    expect(parsed.rows).toHaveLength(2)
    expect(parsed.skipped).toBe(0)
    expect(parsed.rows[0]).toMatchObject({
      name: 'Budi Hartono',
      title: 'Bpk.',
      peopleInvited: 2,
      category: 'Pihak Pria',
      tier: 'VIP',
      phoneWa: '081299998888',
      note: '',
    })
    expect(parsed.rows[1]).toMatchObject({
      name: 'Sari Dewi',
      phoneWa: null,
      note: '',
    })
  })
})

describe('Keamanan Impor Tamu (Mode Ganti Semua Dinonaktifkan)', () => {
  it('menonaktifkan mode Ganti Semua secara permanen dan selalu menambahkan tamu tanpa menghapus tamu lama', async () => {
    expect(ALLOW_REPLACE_ALL_IMPORT).toBe(false)

    saveGuestMock.mockReset().mockResolvedValue({ ok: true, data: { id: 'new-1' } })
    addCategoryMock.mockReset().mockResolvedValue({ ok: true, data: { id: 'cat-new' } })
    deleteAllGuestsMock.mockReset()

    const snapshot = makeMinimalSnapshot()
    const parsed = parseGuestCsv('Nama,Jumlah Orang,Kategori,Tipe,No HP\nRani Putri,2,Pihak Pria,VIP,081234567890')

    // Bahkan bila pemanggil memaksa opsi lama replaceExisting via cast runtime, deleteAllGuests TIDAK boleh dipanggil.
    const res = await importGuests(
      'ev-1',
      snapshot,
      parsed.rows,
      { replaceExisting: true } as unknown as { mode?: 'append' },
    )

    expect(deleteAllGuestsMock).not.toHaveBeenCalled()
    expect(saveGuestMock).toHaveBeenCalledTimes(1)
    expect(saveGuestMock).toHaveBeenCalledWith('ev-1', {
      title: undefined,
      name: 'Rani Putri',
      peopleInvited: 2,
      categoryId: 'cat-pria',
      tierId: 'tier-vip',
      tableId: null,
      note: '',
      phoneWa: '081234567890',
    })
    expect(res).toEqual({ added: 1, categoriesCreated: 0, errors: [] })
  })

  it('tidak menampilkan opsi destruktif Ganti Semua di antarmuka CsvImportModal', () => {
    const modalSource = readFileSync(path.join(ROOT, 'src', 'components', 'CsvImportModal.tsx'), 'utf8')
    expect(modalSource).not.toMatch(/Ganti semua/i)
    expect(modalSource).not.toMatch(/replaceExisting/)
  })
})
