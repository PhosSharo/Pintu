/**
 * Impor daftar tamu dari berkas Excel/CSV.
 *
 * - Selalu menggunakan mode **Tambah / Gabung** (append-only) demi keamanan hari-H:
 *   mode destruktif "Ganti Semua" dinonaktifkan agar tamu dan catatan kehadiran
 *   yang sudah masuk tidak pernah terhapus tanpa sengaja.
 * - Pembagian meja **tidak** dikerjakan di sini. Kolom `Meja` pada berkas
 *   diabaikan sepenuhnya: meja dan kursi ditata klien sendiri di Denah supaya
 *   tidak lahir meja ganda atau penempatan yang bentrok.
 */
import { addCategory, addRoom, saveGuest } from './mutations'
import type { ImportRow } from '../lib/csvImport'
import type { EventSnapshot } from './queries'

/** Mode destruktif "Ganti Semua" sengaja dimatikan secara permanen saat impor. */
export const ALLOW_REPLACE_ALL_IMPORT = false as const

export interface ImportResult {
  added: number
  categoriesCreated: number
  errors: string[]
}

export interface ImportOptions {
  /** Hanya mode aman `append` (Tambah / Gabung) yang didukung. */
  mode?: 'append'
}

export async function importGuests(
  eventId: string,
  snapshot: EventSnapshot,
  rows: ImportRow[],
  _opts?: ImportOptions,
): Promise<ImportResult> {
  const result: ImportResult = { added: 0, categoriesCreated: 0, errors: [] }

  const categoryByName = new Map(snapshot.categories.map((c) => [c.name.toLowerCase(), c.id]))
  const tierByName = new Map(snapshot.tiers.map((t) => [t.name.toLowerCase(), t.id]))
  const defaultTierId =
    snapshot.tiers.find((t) => t.isDefault)?.id ?? snapshot.tiers[0]?.id ?? ''

  for (const row of rows) {
    // Tipe tidak dibuat otomatis: tipe adalah daftar terkendali milik admin.
    // Nama yang tidak dikenal jatuh ke tipe bawaan acara agar tidak ada tamu tanpa tipe.
    const tierId = row.tier ? (tierByName.get(row.tier.trim().toLowerCase()) ?? defaultTierId) : defaultTierId

    let categoryId: string | null = null
    const categoryName = row.category?.trim()
    if (categoryName) {
      const existing = categoryByName.get(categoryName.toLowerCase())
      if (existing) {
        categoryId = existing
      } else {
        const created = await addCategory(eventId, categoryName, '#2F6F55')
        if (created.ok) {
          categoryId = created.data.id
          categoryByName.set(categoryName.toLowerCase(), created.data.id)
          result.categoriesCreated++
        }
      }
    }

    const saved = await saveGuest(eventId, {
      title: row.title,
      name: row.name,
      peopleInvited: row.peopleInvited,
      categoryId,
      tierId,
      tableId: null,
      note: '',
      phoneWa: row.phoneWa ?? null,
      ...(row.sessionScope !== undefined ? { sessionScope: row.sessionScope } : {}),
    })
    if (saved.ok) result.added++
    else result.errors.push(`${row.name}: ${saved.message}`)
  }

  return result
}

/** Pastikan ruangan pertama ada sebelum impor di acara baru. */
export async function ensureRoom(eventId: string, snapshot: EventSnapshot): Promise<void> {
  if (snapshot.rooms.length === 0) await addRoom(eventId, 'Lantai 1')
}
