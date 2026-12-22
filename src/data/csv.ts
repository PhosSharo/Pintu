/**
 * Impor daftar tamu dari berkas Excel/CSV.
 *
 * Pembagian meja **tidak** dikerjakan di sini. Kolom `Meja` pada berkas
 * diabaikan sepenuhnya: meja dan kursi ditata klien sendiri di Denah supaya
 * tidak lahir meja ganda atau penempatan yang bentrok.
 */
import { addCategory, addRoom, deleteAllGuests, saveGuest } from './mutations'
import type { ImportRow } from '../lib/csvImport'
import type { EventSnapshot } from './queries'

export interface ImportResult {
  added: number
  categoriesCreated: number
  errors: string[]
}

export interface ImportOptions {
  /** Hapus dulu seluruh tamu acara ini (mode "Ganti Semua") sebelum menulis. */
  replaceExisting?: boolean
}

export async function importGuests(
  eventId: string,
  snapshot: EventSnapshot,
  rows: ImportRow[],
  opts?: ImportOptions,
): Promise<ImportResult> {
  const result: ImportResult = { added: 0, categoriesCreated: 0, errors: [] }

  // Mode "Ganti Semua": kosongkan dulu agar tidak ada tamu lama yang tertinggal.
  if (opts?.replaceExisting) {
    const cleared = await deleteAllGuests(eventId)
    if (!cleared.ok) {
      result.errors.push(`Gagal menghapus tamu lama: ${cleared.message}`)
      return result
    }
  }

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
      note: row.note ?? '',
      phoneWa: row.phoneWa ?? null,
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
