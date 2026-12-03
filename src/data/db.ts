/**
 * Lapisan database mentah (IndexedDB via Dexie).
 * Hanya src/data/* yang boleh mengimpor file ini. UI tidak boleh menyentuh Dexie.
 */
import Dexie, { type Table } from 'dexie'
import type { Arrival, BackupFile, FloorBlock, Guest, SeatTable, Wedding } from './types'

class PintuDB extends Dexie {
  wedding!: Table<Wedding, string>
  guests!: Table<Guest, string>
  // Dexie sudah punya properti `tables`, jadi gunakan nama lain.
  seatTables!: Table<SeatTable, string>
  arrivals!: Table<Arrival, string>
  floorBlocks!: Table<FloorBlock, string>

  constructor() {
    super('pintu-db')
    this.version(1).stores({
      wedding: 'id',
      guests: 'id, tableId, name, isWalkIn',
      seatTables: 'id, name',
      arrivals: 'id, guestId, arrivedAt',
    })
    // Versi 2: menambahkan floorBlocks dan kolom opsional x, y, shape pada seatTables tanpa menghapus data lama.
    this.version(2).stores({
      wedding: 'id',
      guests: 'id, tableId, name, isWalkIn',
      seatTables: 'id, name',
      arrivals: 'id, guestId, arrivedAt',
      floorBlocks: 'id, kind',
    })
  }
}

export const db = new PintuDB()

export const WEDDING_ID = 'wedding'

export const nowIso = () => new Date().toISOString()
export const newId = () => crypto.randomUUID()

export const DEFAULT_WEDDING_NAME = 'Pernikahan Shefa & Adel'
export const DEFAULT_CATEGORIES = ['Keluarga Pria', 'Keluarga Wanita', 'Rekan Kerja', 'Teman', 'Tetangga']

function todayDate() {
  const d = new Date()
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

/** Pastikan data pernikahan (singleton) ada, dan minta penyimpanan permanen. */
export async function initDatabase(): Promise<void> {
  try {
    await navigator.storage?.persist?.()
  } catch {
    /* abaikan: beberapa browser menolak */
  }
  const existing = await db.wedding.get(WEDDING_ID)
  if (!existing) {
    const t = nowIso()
    await db.wedding.put({
      id: WEDDING_ID,
      name: DEFAULT_WEDDING_NAME,
      date: todayDate(),
      customCategories: [...DEFAULT_CATEGORIES],
      createdAt: t,
      updatedAt: t,
    })
  } else if (existing.name === 'Pernikahan Kita' || existing.name === 'Pernikahan Ayu & Bagas') {
    await db.wedding.update(WEDDING_ID, { name: DEFAULT_WEDDING_NAME, updatedAt: nowIso() })
  }
}

export async function exportBackup(): Promise<BackupFile> {
  const [wedding, guests, tables, arrivals, floorBlocks] = await Promise.all([
    db.wedding.get(WEDDING_ID),
    db.guests.toArray(),
    db.seatTables.toArray(),
    db.arrivals.toArray(),
    db.floorBlocks.toArray(),
  ])
  return {
    app: 'pintu',
    version: 2,
    exportedAt: nowIso(),
    wedding: wedding ?? null,
    guests,
    tables,
    arrivals,
    floorBlocks,
  }
}

export function parseBackup(text: string): BackupFile {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    throw new Error('Berkas bukan JSON yang valid.')
  }
  const b = raw as Partial<BackupFile>
  if (!b || b.app !== 'pintu' || !Array.isArray(b.guests) || !Array.isArray(b.tables) || !Array.isArray(b.arrivals)) {
    throw new Error('Berkas ini bukan cadangan dari aplikasi Pintu.')
  }
  if (b.floorBlocks !== undefined && !Array.isArray(b.floorBlocks)) {
    throw new Error('Format data denah pada berkas cadangan tidak valid.')
  }
  return b as BackupFile
}

export async function restoreBackup(b: BackupFile): Promise<void> {
  await db.transaction('rw', [db.wedding, db.guests, db.seatTables, db.arrivals, db.floorBlocks], async () => {
    await Promise.all([db.wedding.clear(), db.guests.clear(), db.seatTables.clear(), db.arrivals.clear(), db.floorBlocks.clear()])
    if (b.wedding) await db.wedding.put({ ...b.wedding, id: WEDDING_ID })
    await db.guests.bulkPut(b.guests)
    await db.seatTables.bulkPut(b.tables)
    await db.arrivals.bulkPut(b.arrivals)
    if (b.floorBlocks?.length) await db.floorBlocks.bulkPut(b.floorBlocks)
  })
  await initDatabase()
}

export async function clearAll(): Promise<void> {
  await db.transaction('rw', [db.wedding, db.guests, db.seatTables, db.arrivals, db.floorBlocks], async () => {
    await Promise.all([db.guests.clear(), db.seatTables.clear(), db.arrivals.clear(), db.floorBlocks.clear()])
  })
}
