/**
 * Impor CSV tamu: membuat meja yang belum ada (opsional) lalu menyimpan tamu
 * sekaligus. Semua tulisan tetap melewati mutasi bertipe agar galat peran dan
 * bentrokan nama dapat dilaporkan per baris.
 */
import { addCategory, addRoom, createChairs, createTable, deleteAllGuests, saveGuest, updateChair } from './mutations'
import { computeAroundTablePlacements, defaultTableDimensions } from './geometry'
import type { ImportRow } from '../lib/csvImport'
import type { EventSnapshot } from './queries'

export interface ImportResult {
  added: number
  tablesCreated: number
  categoriesCreated: number
  errors: string[]
}

export interface ImportOptions {
  createMissingTables?: boolean
  /** Hapus dulu seluruh tamu acara ini (mode "Ganti Semua") sebelum menulis. */
  replaceExisting?: boolean
}

const clean = (s: string) => s.trim().replace(/\s+/g, ' ')

/** Posisi meja baru: grid rapi 4 kolom di bawah area yang sudah terpakai. */
function nextTablePosition(snapshot: EventSnapshot, index: number): { x: number; y: number } {
  const usedRows = snapshot.tables.reduce((max, t) => Math.max(max, Math.floor((t.y - 176) / 240)), -1)
  const startRow = Math.max(0, usedRows + 1)
  const cols = 4
  const flat = startRow * cols + index
  return {
    x: 104 + (flat % cols) * 256,
    y: 208 + Math.floor(flat / cols) * 240,
  }
}

export async function importGuests(
  eventId: string,
  snapshot: EventSnapshot,
  rows: ImportRow[],
  opts?: ImportOptions,
): Promise<ImportResult> {
  const result: ImportResult = { added: 0, tablesCreated: 0, categoriesCreated: 0, errors: [] }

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
  const tableByName = new Map(snapshot.tables.map((t) => [t.name.toLowerCase(), t.id]))
  const roomId = snapshot.rooms[0]?.id ?? null

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]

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

    let tableId: string | null = null
    const tableName = row.tableName ? clean(row.tableName) : ''
    if (tableName) {
      const existing = tableByName.get(tableName.toLowerCase())
      if (existing) {
        tableId = existing
      } else if (opts?.createMissingTables) {
        const dims = defaultTableDimensions('round')
        const pos = nextTablePosition(snapshot, i)
        const chairCount = 10
        const placements = computeAroundTablePlacements({
          tableX: pos.x,
          tableY: pos.y,
          tableWidth: dims.width,
          tableHeight: dims.height,
          shape: 'round',
          count: chairCount,
        })
        const chairsRes = await createChairs(
          placements.map((pl, idx) => ({
            eventId,
            roomId,
            tableId: null,
            label: `${tableName}-${idx + 1}`,
            kind: 'single',
            seatCount: 1,
            ...pl,
          })),
        )
        const tableRes = await createTable({
          eventId,
          roomId,
          name: tableName,
          capacity: chairCount,
          shape: 'round',
          x: pos.x,
          y: pos.y,
          width: dims.width,
          height: dims.height,
        })
        if (tableRes.ok) {
          tableId = tableRes.data.id
          tableByName.set(tableName.toLowerCase(), tableRes.data.id)
          result.tablesCreated++
          if (chairsRes.ok && chairsRes.data.ids.length > 0) {
            await Promise.all(chairsRes.data.ids.map((id) => updateChair(id, { tableId, roomId })))
          }
        }
      }
    }

    const saved = await saveGuest(eventId, {
      title: row.title,
      name: row.name,
      peopleInvited: row.peopleInvited,
      categoryId,
      tierId,
      tableId,
      note: row.note ?? '',
    })
    if (saved.ok) result.added++
    else result.errors.push(`${row.name}: ${saved.message}`)
  }

  // Impor tamu tidak otomatis menempati kursi; Usher menempatkannya di Denah agar
  // integritas satu-tamu-per-dudukan tetap konsisten.
  return result
}

/** Pastikan ruangan pertama ada sebelum impor di acara baru. */
export async function ensureRoom(eventId: string, snapshot: EventSnapshot): Promise<void> {
  if (snapshot.rooms.length === 0) await addRoom(eventId, 'Lantai 1')
}
