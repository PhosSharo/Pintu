/**
 * Satu-satunya pintu masuk data untuk UI: hook (useLiveQuery) dan fungsi tulis.
 * Untuk migrasi ke cloud, cukup ganti isi file ini dan db.ts.
 */
import { useLiveQuery } from 'dexie-react-hooks'
import {
  clearAll,
  db,
  exportBackup,
  initDatabase,
  newId,
  nowIso,
  parseBackup,
  restoreBackup,
  WEDDING_ID,
  DEFAULT_CATEGORIES,
  DEFAULT_WEDDING_NAME,
} from './db'
import { DEMO_FLOOR_BLOCKS, DEMO_GUESTS, DEMO_TABLES, DEMO_WEDDING_NAME } from './demo'
import type { Arrival, FloorBlock, FloorBlockKind, Guest, GuestInput, SeatTable, TableShape, Wedding } from './types'

export type { Arrival, FloorBlock, FloorBlockKind, Guest, GuestInput, SeatTable, TableShape, Wedding } from './types'
export { initDatabase, DEFAULT_CATEGORIES, DEFAULT_WEDDING_NAME }

export const FLOOR_SNAP = 8
export const snapToGrid = (v: number) => Math.round(v / FLOOR_SNAP) * FLOOR_SNAP

/** Hitung slot grid rapi bebas tumpang tindih untuk indeks meja ke-i (4 kolom). */
export function gridPositionForIndex(index: number): { x: number; y: number } {
  const cols = 4
  const startX = 64
  const startY = 176
  const gapX = 240
  const gapY = 224
  return {
    x: startX + (index % cols) * gapX,
    y: startY + Math.floor(index / cols) * gapY,
  }
}

/** Cari slot grid kosong terdekat agar meja baru tidak menumpuk di atas meja/blok yang sudah ada. */
function findFreeTableSlot(existingTables: SeatTable[], existingBlocks: FloorBlock[] = []): { x: number; y: number } {
  const boxes = [
    ...existingTables
      .filter((t) => typeof t.x === 'number' && typeof t.y === 'number')
      .map((t) => ({ x: t.x!, y: t.y!, w: t.shape === 'rect' ? 208 : 176, h: t.shape === 'rect' ? 160 : 176 })),
    ...existingBlocks.map((b) => ({ x: b.x, y: b.y, w: b.width, h: b.height })),
  ]
  for (let i = 0; i < 200; i++) {
    const pos = gridPositionForIndex(i)
    const overlaps = boxes.some(
      (b) => pos.x < b.x + b.w + 16 && pos.x + 176 + 16 > b.x && pos.y < b.y + b.h + 16 && pos.y + 176 + 16 > b.y,
    )
    if (!overlaps) return pos
  }
  return gridPositionForIndex(existingTables.length)
}

/* ------------------------------ Hook baca ------------------------------ */

export function useWedding(): Wedding | undefined {
  return useLiveQuery(() => db.wedding.get(WEDDING_ID), [])
}

export function useGuests(): Guest[] {
  return useLiveQuery(async () => (await db.guests.toArray()).sort((a, b) => a.name.localeCompare(b.name, 'id')), [], [])
}

export function useTables(): SeatTable[] {
  return useLiveQuery(
    async () => (await db.seatTables.toArray()).sort((a, b) => a.name.localeCompare(b.name, 'id', { numeric: true })),
    [],
    [],
  )
}

/** Terbaru lebih dulu. */
export function useArrivals(): Arrival[] {
  return useLiveQuery(async () => (await db.arrivals.toArray()).sort((a, b) => b.arrivedAt.localeCompare(a.arrivedAt)), [], [])
}

export function useFloorBlocks(): FloorBlock[] {
  return useLiveQuery(async () => (await db.floorBlocks.toArray()).sort((a, b) => a.createdAt.localeCompare(b.createdAt)), [], [])
}

/* ----------------------------- Pernikahan ------------------------------ */

export async function updateWedding(patch: Partial<Pick<Wedding, 'name' | 'date'>>): Promise<void> {
  await db.wedding.update(WEDDING_ID, { ...patch, updatedAt: nowIso() })
}

async function setCategories(fn: (list: string[]) => string[]) {
  const w = await db.wedding.get(WEDDING_ID)
  if (!w) return
  await db.wedding.update(WEDDING_ID, { customCategories: fn(w.customCategories), updatedAt: nowIso() })
}

const clean = (s: string) => s.trim().replace(/\s+/g, ' ')

export async function addCategory(name: string): Promise<void> {
  const n = clean(name)
  if (!n) return
  await setCategories((l) => (l.some((c) => c.toLowerCase() === n.toLowerCase()) ? l : [...l, n]))
}

export async function renameCategory(oldName: string, newName: string): Promise<void> {
  const n = clean(newName)
  if (!n || n === oldName) return
  await db.transaction('rw', [db.wedding, db.guests], async () => {
    await setCategories((l) => l.map((c) => (c === oldName ? n : c)))
    await db.guests.where('id').notEqual('').filter((g) => g.category === oldName).modify({ category: n, updatedAt: nowIso() })
  })
}

/** Menghapus kategori dari daftar; tamu yang memakainya menjadi tanpa kategori. */
export async function deleteCategory(name: string): Promise<void> {
  await db.transaction('rw', [db.wedding, db.guests], async () => {
    await setCategories((l) => l.filter((c) => c !== name))
    await db.guests.filter((g) => g.category === name).modify({ category: undefined, updatedAt: nowIso() })
  })
}

/* -------------------------------- Tamu --------------------------------- */

function normalizeGuest(input: GuestInput) {
  return {
    title: input.title?.trim() || undefined,
    name: clean(input.name),
    peopleInvited: Math.max(1, Math.round(input.peopleInvited) || 1),
    category: input.category?.trim() || undefined,
    tableId: input.tableId,
    isVip: input.isVip,
    note: input.note.trim(),
  }
}

export async function saveGuest(input: GuestInput, id?: string): Promise<string> {
  const data = normalizeGuest(input)
  const t = nowIso()
  const gid = id ?? newId()
  await db.transaction('rw', [db.wedding, db.guests], async () => {
    if (id) {
      await db.guests.update(id, { ...data, updatedAt: t })
    } else {
      await db.guests.add({ ...data, id: gid, isWalkIn: false, createdAt: t, updatedAt: t })
    }
    if (data.category) await addCategory(data.category)
  })
  return gid
}

export async function deleteGuest(id: string): Promise<void> {
  await db.transaction('rw', [db.guests, db.arrivals], async () => {
    await db.guests.delete(id)
    await db.arrivals.where('guestId').equals(id).delete()
  })
}

export interface ImportRow extends GuestInput {
  tableName?: string
}

export async function importGuests(rows: ImportRow[]): Promise<{ added: number; tablesCreated: number }> {
  let tablesCreated = 0
  const t = nowIso()
  await db.transaction('rw', [db.wedding, db.guests, db.seatTables, db.floorBlocks], async () => {
    const tables = await db.seatTables.toArray()
    const blocks = await db.floorBlocks.toArray()
    const byName = new Map(tables.map((x) => [x.name.toLowerCase(), x.id]))
    const cats = new Set<string>()
    const out: Guest[] = []
    for (const r of rows) {
      let tableId: string | null = null
      const tn = r.tableName ? clean(r.tableName) : ''
      if (tn) {
        let tid = byName.get(tn.toLowerCase())
        if (!tid) {
          tid = newId()
          const pos = findFreeTableSlot(tables, blocks)
          const created: SeatTable = { id: tid, name: tn, capacity: 10, x: pos.x, y: pos.y, shape: 'round', createdAt: t, updatedAt: t }
          await db.seatTables.add(created)
          tables.push(created)
          byName.set(tn.toLowerCase(), tid)
          tablesCreated++
        }
        tableId = tid
      }
      const d = normalizeGuest({ ...r, tableId })
      if (d.category) cats.add(d.category)
      out.push({ ...d, id: newId(), isWalkIn: false, createdAt: t, updatedAt: t })
    }
    await db.guests.bulkAdd(out)
    for (const c of cats) await addCategory(c)
  })
  return { added: rows.length, tablesCreated }
}

export async function assignGuest(guestId: string, tableId: string | null): Promise<void> {
  await db.guests.update(guestId, { tableId, updatedAt: nowIso() })
}

/* -------------------------------- Meja --------------------------------- */

export async function saveTable(
  input: { name: string; capacity: number; shape?: TableShape; x?: number; y?: number },
  id?: string,
): Promise<string> {
  const name = clean(input.name)
  const capacity = Math.max(1, Math.round(input.capacity) || 1)
  const t = nowIso()
  const tid = id ?? newId()
  if (id) {
    await db.seatTables.update(id, {
      name,
      capacity,
      ...(input.shape ? { shape: input.shape } : {}),
      ...(typeof input.x === 'number' ? { x: snapToGrid(input.x) } : {}),
      ...(typeof input.y === 'number' ? { y: snapToGrid(input.y) } : {}),
      updatedAt: t,
    })
  } else {
    await db.transaction('rw', [db.seatTables, db.floorBlocks], async () => {
      const [tables, blocks] = await Promise.all([db.seatTables.toArray(), db.floorBlocks.toArray()])
      const pos =
        typeof input.x === 'number' && typeof input.y === 'number'
          ? { x: snapToGrid(input.x), y: snapToGrid(input.y) }
          : findFreeTableSlot(tables, blocks)
      await db.seatTables.add({
        id: tid,
        name,
        capacity,
        x: pos.x,
        y: pos.y,
        shape: input.shape ?? 'round',
        createdAt: t,
        updatedAt: t,
      })
    })
  }
  return tid
}

/** Tamu di meja ini otomatis kembali ke daftar "Belum Ada Meja". */
export async function deleteTable(id: string): Promise<void> {
  await db.transaction('rw', [db.guests, db.seatTables], async () => {
    await db.guests.where('tableId').equals(id).modify({ tableId: null, updatedAt: nowIso() })
    await db.seatTables.delete(id)
  })
}

/* ---------------------------- Denah Ruangan ---------------------------- */

export async function updateTablePosition(id: string, x: number, y: number): Promise<void> {
  await db.seatTables.update(id, { x: snapToGrid(x), y: snapToGrid(y), updatedAt: nowIso() })
}

export async function updateTableShape(id: string, shape: TableShape): Promise<void> {
  await db.seatTables.update(id, { shape, updatedAt: nowIso() })
}

/** Isi koordinat otomatis untuk meja lama yang belum punya x/y tanpa menyentuh meja yang sudah diatur. */
export async function ensureTablePositions(): Promise<void> {
  await db.transaction('rw', [db.seatTables, db.floorBlocks], async () => {
    const [tables, blocks] = await Promise.all([db.seatTables.toArray(), db.floorBlocks.toArray()])
    const unpositioned = tables
      .filter((t) => typeof t.x !== 'number' || typeof t.y !== 'number')
      .sort((a, b) => a.name.localeCompare(b.name, 'id', { numeric: true }))
    if (!unpositioned.length) return
    const placed = tables.filter((t) => typeof t.x === 'number' && typeof t.y === 'number')
    const now = nowIso()
    for (const tb of unpositioned) {
      const pos = findFreeTableSlot(placed, blocks)
      const updated = { ...tb, x: pos.x, y: pos.y, shape: tb.shape ?? ('round' as const), updatedAt: now }
      await db.seatTables.update(tb.id, { x: updated.x, y: updated.y, shape: updated.shape, updatedAt: now })
      placed.push(updated)
    }
  })
}

/** Susun ulang seluruh meja ke dalam baris-baris grid yang rapi. */
export async function autoArrangeTables(): Promise<void> {
  await db.transaction('rw', db.seatTables, async () => {
    const tables = (await db.seatTables.toArray()).sort((a, b) => a.name.localeCompare(b.name, 'id', { numeric: true }))
    const now = nowIso()
    await Promise.all(
      tables.map((tb, idx) => {
        const pos = gridPositionForIndex(idx)
        return db.seatTables.update(tb.id, { x: pos.x, y: pos.y, updatedAt: now })
      }),
    )
  })
}

export async function addFloorBlock(input: {
  label: string
  kind: FloorBlockKind
  x?: number
  y?: number
  width: number
  height: number
}): Promise<string> {
  const id = newId()
  const t = nowIso()
  const width = Math.max(64, snapToGrid(input.width))
  const height = Math.max(48, snapToGrid(input.height))
  const x = snapToGrid(input.x ?? 80)
  const y = snapToGrid(input.y ?? 48)
  await db.floorBlocks.add({
    id,
    label: clean(input.label) || 'Area',
    kind: input.kind,
    x,
    y,
    width,
    height,
    createdAt: t,
    updatedAt: t,
  })
  return id
}

export async function updateFloorBlock(
  id: string,
  patch: Partial<Pick<FloorBlock, 'label' | 'kind' | 'x' | 'y' | 'width' | 'height'>>,
): Promise<void> {
  const next: Partial<FloorBlock> = { updatedAt: nowIso() }
  if (patch.label !== undefined) next.label = patch.label.replace(/\s+/g, ' ').trim() || 'Area'
  if (patch.kind !== undefined) next.kind = patch.kind
  if (patch.x !== undefined) next.x = snapToGrid(patch.x)
  if (patch.y !== undefined) next.y = snapToGrid(patch.y)
  if (patch.width !== undefined) next.width = Math.max(64, snapToGrid(patch.width))
  if (patch.height !== undefined) next.height = Math.max(48, snapToGrid(patch.height))
  await db.floorBlocks.update(id, next)
}

export async function deleteFloorBlock(id: string): Promise<void> {
  await db.floorBlocks.delete(id)
}

/* ------------------------------ Kehadiran ------------------------------ */

export async function checkIn(guestId: string, peopleArrived: number): Promise<string> {
  const t = nowIso()
  const id = newId()
  await db.arrivals.add({
    id,
    guestId,
    peopleArrived: Math.max(1, Math.round(peopleArrived) || 1),
    arrivedAt: t,
    createdAt: t,
    updatedAt: t,
  })
  return id
}

export async function undoArrival(arrivalId: string): Promise<void> {
  await db.arrivals.delete(arrivalId)
}

export async function addWalkIn(input: { title?: string; name: string; people: number; tableId: string | null }): Promise<string> {
  const people = Math.max(1, Math.round(input.people) || 1)
  const t = nowIso()
  const gid = newId()
  await db.transaction('rw', [db.guests, db.arrivals], async () => {
    await db.guests.add({
      id: gid,
      title: input.title?.trim() || undefined,
      name: clean(input.name),
      peopleInvited: people,
      category: undefined,
      tableId: input.tableId,
      isVip: false,
      note: 'Tamu walk-in',
      isWalkIn: true,
      createdAt: t,
      updatedAt: t,
    })
    await db.arrivals.add({ id: newId(), guestId: gid, peopleArrived: people, arrivedAt: t, createdAt: t, updatedAt: t })
  })
  return gid
}

/* ------------------------ Cadangan, ekspor, demo ----------------------- */

const BACKUP_KEY = 'pintu:lastBackupAt'

/** Waktu cadangan terakhir diunduh (ISO), atau null bila belum pernah. */
export function getLastBackupAt(): string | null {
  try {
    return localStorage.getItem(BACKUP_KEY)
  } catch {
    return null
  }
}

export async function downloadBackupJson(): Promise<void> {
  const backup = await exportBackup()
  try {
    localStorage.setItem(BACKUP_KEY, nowIso())
  } catch {
    /* abaikan */
  }
  const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')
  saveBlob(new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' }), `cadangan-pintu-${stamp}.json`)
}

export async function restoreFromJsonText(text: string): Promise<void> {
  await restoreBackup(parseBackup(text))
}

export async function downloadAttendanceCsv(): Promise<void> {
  // papaparse dimuat hanya saat diperlukan (tetap tersedia offline lewat cache PWA)
  const { default: Papa } = await import('papaparse')
  const [w, guests, tables, arrivals] = await Promise.all([
    db.wedding.get(WEDDING_ID),
    db.guests.toArray(),
    db.seatTables.toArray(),
    db.arrivals.toArray(),
  ])
  const tname = new Map(tables.map((x) => [x.id, x.name]))
  const fmt = (iso: string) => new Date(iso).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' })
  const rows = guests
    .sort((a, b) => a.name.localeCompare(b.name, 'id'))
    .map((g) => {
      const mine = arrivals.filter((a) => a.guestId === g.id).sort((a, b) => a.arrivedAt.localeCompare(b.arrivedAt))
      const total = mine.reduce((s, a) => s + a.peopleArrived, 0)
      return {
        Gelar: g.title ?? '',
        Nama: g.name,
        Kategori: g.category ?? '',
        Meja: g.tableId ? (tname.get(g.tableId) ?? '') : 'Belum Ada Meja',
        'Jumlah Undangan': g.peopleInvited,
        'Total Hadir': total,
        'Waktu Hadir Pertama': mine[0] ? fmt(mine[0].arrivedAt) : '',
        Status: mine.length ? 'Sudah Hadir' : 'Belum Hadir',
        Walkin: g.isWalkIn ? 'Ya' : 'Tidak',
        VIP: g.isVip ? 'Ya' : 'Tidak',
        Catatan: g.note,
      }
    })
  const csv = '\uFEFF' + Papa.unparse(rows)
  const slug = (w?.name ?? DEFAULT_WEDDING_NAME).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
  saveBlob(new Blob([csv], { type: 'text/csv;charset=utf-8' }), `kehadiran-${slug}.csv`)
}

function saveBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export async function resetAllData(): Promise<void> {
  await clearAll()
  await db.wedding.delete(WEDDING_ID)
  await initDatabase()
}

export async function loadDemoData(): Promise<void> {
  await clearAll()
  const t = nowIso()
  const tableIds = new Map<string, string>()
  await db.transaction('rw', [db.wedding, db.guests, db.seatTables, db.floorBlocks], async () => {
    for (const tb of DEMO_TABLES) {
      const id = newId()
      tableIds.set(tb.name, id)
      await db.seatTables.add({ id, ...tb, createdAt: t, updatedAt: t })
    }
    await db.floorBlocks.bulkAdd(
      DEMO_FLOOR_BLOCKS.map((b) => ({
        id: newId(),
        ...b,
        createdAt: t,
        updatedAt: t,
      })),
    )
    await db.guests.bulkAdd(
      DEMO_GUESTS.map((g) => ({
        id: newId(),
        title: g.title,
        name: g.name,
        peopleInvited: g.people,
        category: g.category,
        tableId: g.table ? (tableIds.get(g.table) ?? null) : null,
        isVip: !!g.vip,
        note: g.note ?? '',
        isWalkIn: false,
        createdAt: t,
        updatedAt: t,
      })),
    )
    const w = await db.wedding.get(WEDDING_ID)
    await db.wedding.put({
      id: WEDDING_ID,
      name: DEMO_WEDDING_NAME,
      date: w?.date ?? t.slice(0, 10),
      customCategories: [...DEFAULT_CATEGORIES],
      createdAt: w?.createdAt ?? t,
      updatedAt: t,
    })
  })
}
