/**
 * API tulis Denah (meja, kursi, blok, ruangan) beserta riwayat Undo/Redo
 * yang tetap lokal di sesi tablet.
 *
 * Potret acara terbaru disimpan di sini (diperbarui oleh hook data) supaya
 * fungsi penulisan dapat menghitung posisi & label tanpa membaca basis data
 * lokal. Semua penulisan tetap menuju Postgres lewat `mutations.ts`.
 */
import {
  addBlock,
  addRoom,
  applyCanvasLayoutRestore,
  applyGeometry,
  createChairs,
  createTable,
  createTablesBatch,
  deleteBlock,
  deleteChair as deleteChairRecord,
  deleteRoom,
  deleteTable as deleteTableRecord,
  renameRoom,
  updateBlock,
  updateChair,
  updateTable,
} from './mutations'
import {
  moveGuestTablePortion,
  relocateGuestToChair,
  seatGuestAtChairForDenah,
  seatGuestAtLooseChairs,
  seatGuestAtTable,
  unseatGuest,
} from './actions'
import { readSnapshot } from './cache'
import { optimisticPatch } from './optimistic'
import { requestResync } from './refresh'
import { beginLayoutGesture, markLayoutEntitiesDirty } from './realtime'
import { deriveOccupancy, reseat } from './realtime-patch'
import { isOptimisticId } from './optimistic'
import type { EventSnapshot } from './queries'
import {
  buildMixedChairUnits,
  computeLooseChairPlacements,
  computeSmartTableLayout,
  DEFAULT_CHAIR_SIZE,
  defaultTableDimensions,
  ensureUnclippedBlockSize,
  normalizeAngle,
  resolveTableChairMix,
  rotateChildChairWithTable,
  snapToGrid,
  sofaDimensionsForSeats,
} from './geometry'
import {
  collectFloorObstacles,
  generateBulkTableNames,
  generateChairRowLabels,
  planBulkChairRowsOnFloor,
  planBulkTablesOnFloor,
} from '../lib/seatingLayout'
import type {
  AutoLayoutPreset,
  Chair,
  ChairKind,
  FloorBlock,
  FloorBlockKind,
  FloorElementType,
  Guest,
  Room,
  SeatTable,
  TableShape,
} from './types'

interface Store {
  snapshot: EventSnapshot | null
}

const store: Store = { snapshot: null }

/** Dipanggil oleh lapisan hook setiap kali potret acara berubah. */
export function setFloorplanSnapshot(snapshot: EventSnapshot | null): void {
  store.snapshot = snapshot
}

export function getFloorplanSnapshot(): EventSnapshot | null {
  return store.snapshot
}

function requireSnapshot(): EventSnapshot {
  const snap = readSnapshot() ?? store.snapshot ?? null
  if (!snap) throw new Error('Data acara belum siap.')
  return snap
}

/** Nama meja yang sedang dibuat (in-flight) agar ketukan ganda tidak melahirkan nomor ganda. */
const pendingTableNames = new Set<string>()

/** Normalisasi kunci nama meja (case-insensitive, spasi rapat) tanpa mengubah data tersimpan. */
export function normalizeTableNameKey(name: string): string {
  return name.trim().replace(/\s+/g, ' ').toLowerCase()
}

/**
 * Pilih label `Meja N` berikutnya yang belum dipakai meja mana pun di acara
 * (termasuk permintaan yang sedang in-flight), tanpa mengubah data lama.
 */
export function nextAvailableTableName(
  existingTables: Pick<SeatTable, 'name'>[],
  reserved?: ReadonlySet<string>,
): string {
  const used = new Set<string>()
  for (const t of existingTables) {
    const key = normalizeTableNameKey(t.name)
    if (key) used.add(key)
  }
  if (reserved) {
    for (const r of reserved) used.add(normalizeTableNameKey(r))
  }
  let n = 1
  while (used.has(`meja ${n}`)) n++
  return `Meja ${n}`
}

/**
 * Pilih nama unik saat menduplikasi meja:
 * - Untuk meja bernomor standar (`Meja 4`), lanjutkan ke nomor bebas berikutnya (`Meja 5`).
 * - Untuk nama khusus (`VIP Keluarga`), tambahkan akhiran unik `(2)`, `(3)`, dst.
 */
export function nextDuplicateTableName(
  sourceName: string,
  existingTables: Pick<SeatTable, 'name'>[],
  reserved?: ReadonlySet<string>,
): string {
  const trimmed = sourceName.trim()
  if (/^meja\s+\d+$/i.test(trimmed)) {
    return nextAvailableTableName(existingTables, reserved)
  }
  const used = new Set<string>()
  for (const t of existingTables) {
    const key = normalizeTableNameKey(t.name)
    if (key) used.add(key)
  }
  if (reserved) {
    for (const r of reserved) used.add(normalizeTableNameKey(r))
  }
  const base = trimmed.replace(/\s*\(\d+\)$/, '') || 'Meja'
  let copy = 2
  while (used.has(normalizeTableNameKey(`${base} (${copy})`))) copy++
  return `${base} (${copy})`
}

/* ---------------------------------- Ruangan ---------------------------------- */

export async function addFloorRoom(customName?: string): Promise<string | null> {
  const snap = requireSnapshot()
  const nextNumber = snap.rooms.length + 1
  const name = customName?.trim() || `Lantai ${nextNumber}`
  const res = await addRoom(snap.event.id, name)
  return res.ok ? res.data.id : null
}

export async function renameFloorRoom(roomId: string, name: string): Promise<void> {
  const trimmed = name.trim()
  if (!trimmed) return
  const optimistic = optimisticPatch((s) => ({
    ...s,
    rooms: s.rooms.map((r) => (r.id === roomId ? { ...r, name: trimmed } : r)),
  }))
  const res = await renameRoom(roomId, trimmed)
  if (!res.ok) {
    optimistic.undo()
    throw new Error(res.message)
  }
}

/** Hapus ruangan. Meja, kursi, dan blok di dalamnya ikut terhapus lewat cascade. */
export async function deleteFloorRoom(roomId: string): Promise<string | null> {
  const snap = requireSnapshot()
  const remaining = snap.rooms.filter((r) => r.id !== roomId)
  if (remaining.length === 0) return null
  const res = await deleteRoom(roomId)
  return res.ok ? remaining[0].id : null
}

/* ----------------------------------- Meja ----------------------------------- */

export interface SaveTableInput {
  name: string
  capacity: number
  shape?: TableShape
  chairKind?: ChairKind
  seatCountPerChair?: number
  chairUnitCount?: number
  singleChairCount?: number
  benchCount?: number
  benchSeatCount?: number
  roomId?: string | null
  x?: number
  y?: number
  width?: number
  height?: number
  rotation?: number
}

export async function saveTable(input: SaveTableInput, id?: string): Promise<string> {
  const snap = requireSnapshot()
  const eventId = snap.event.id
  const name = input.name.trim()
  const capacity = Math.max(0, Math.round(input.capacity || 0))

  if (id) {
    const existing = snap.tables.find((t) => t.id === id)
    if (!existing) return id
    const shape = input.shape ?? existing.shape
    const shapeChanged = shape !== existing.shape
    const dims = defaultTableDimensions(shape)
    const targetX = input.x !== undefined ? snapToGrid(input.x) : existing.x
    const targetY = input.y !== undefined ? snapToGrid(input.y) : existing.y
    const targetWidth = shapeChanged ? dims.width : (input.width ?? existing.width)
    const targetHeight = shapeChanged ? dims.height : (input.height ?? existing.height)
    const targetRot = input.rotation !== undefined ? normalizeAngle(input.rotation) : existing.rotation
    const nextRoomId = input.roomId ?? existing.roomId
    const nextName = name || existing.name

    const { layout, childChairs } = shapeChanged
      ? computeRelayout(
          { ...existing, shape, x: targetX, y: targetY, width: targetWidth, height: targetHeight, rotation: targetRot },
          snap.chairs,
        )
      : { layout: null, childChairs: snap.chairs.filter((c) => c.tableId === id) }

    const dx = (layout ? layout.tableX : targetX) - existing.x
    const dy = (layout ? layout.tableY : targetY) - existing.y
    const dRot = targetRot - existing.rotation
    const oldCx = existing.x + existing.width / 2
    const oldCy = existing.y + existing.height / 2

    const childPatches = layout
      ? childChairs.map((c, i) => ({ id: c.id, ...layout.placements[i] }))
      : dx !== 0 || dy !== 0 || dRot !== 0
        ? childChairs.map((c) => {
            const shifted = { ...c, x: Math.round((c.x + dx) * 10) / 10, y: Math.round((c.y + dy) * 10) / 10 }
            const rotated =
              dRot !== 0
                ? rotateChildChairWithTable(shifted, oldCx + dx, oldCy + dy, dRot)
                : { x: shifted.x, y: shifted.y, rotation: shifted.rotation }
            return { id: c.id, x: rotated.x, y: rotated.y, width: c.width, height: c.height, rotation: rotated.rotation }
          })
        : []
    const childPlMap = new Map(childPatches.map((p) => [p.id, p]))

    const nextTable: SeatTable = {
      ...existing,
      name: nextName,
      capacity,
      shape,
      roomId: nextRoomId,
      x: layout ? layout.tableX : targetX,
      y: layout ? layout.tableY : targetY,
      width: layout ? layout.tableWidth : targetWidth,
      height: layout ? layout.tableHeight : targetHeight,
      rotation: targetRot,
    }

    const geomChanged =
      nextTable.x !== existing.x ||
      nextTable.y !== existing.y ||
      nextTable.width !== existing.width ||
      nextTable.height !== existing.height ||
      nextTable.rotation !== existing.rotation ||
      childPatches.length > 0
    const metaChanged =
      nextTable.name !== existing.name ||
      nextTable.capacity !== existing.capacity ||
      nextTable.shape !== existing.shape ||
      nextTable.roomId !== existing.roomId

    const endGesture = beginLayoutGesture()
    const optimistic = optimisticPatch((s) => ({
      ...s,
      tables: s.tables.map((t) => (t.id !== id ? t : nextTable)),
      chairs:
        childPlMap.size > 0
          ? s.chairs.map((c) => {
              const p = childPlMap.get(c.id)
              return p ? { ...c, ...p, roomId: nextRoomId } : c
            })
          : s.chairs,
    }))

    try {
      if (geomChanged) {
        const geomRes = await applyGeometry({
          tables: [
            {
              id,
              x: nextTable.x,
              y: nextTable.y,
              width: nextTable.width,
              height: nextTable.height,
              rotation: nextTable.rotation,
            },
          ],
          chairs: childPatches,
        })
        if (!geomRes.ok) throw new Error(geomRes.message)
      }
      if (metaChanged) {
        const res = await updateTable(id, {
          name: nextTable.name,
          capacity: nextTable.capacity,
          shape: nextTable.shape,
          roomId: nextTable.roomId,
        })
        if (!res.ok) throw new Error(res.message)
      }
      markLayoutEntitiesDirty([`table:${id}`, ...childPatches.map((c) => `chair:${c.id}`)])
      return id
    } catch (err) {
      optimistic.undo()
      throw err
    } finally {
      endGesture()
    }
  }

  const roomId = input.roomId ?? snap.rooms[0]?.id ?? null
  const shape = input.shape ?? 'round'
  const mix = resolveTableChairMix({
    singleChairCount: input.singleChairCount,
    benchCount: input.benchCount,
    benchSeatCount: input.benchSeatCount,
    chairKind: input.chairKind,
    chairCount: input.chairUnitCount,
    seatCountPerChair: input.seatCountPerChair,
    capacity,
  })
  const chairUnits = buildMixedChairUnits(mix)
  const dims = defaultTableDimensions(shape)

  let tableX: number
  let tableY: number
  let tableWidth: number
  let tableHeight: number
  let placements: { x: number; y: number; width: number; height: number; rotation: number }[]

  if (typeof input.x === 'number' && typeof input.y === 'number') {
    const layout = computeSmartTableLayout({
      tableX: snapToGrid(input.x),
      tableY: snapToGrid(input.y),
      tableWidth: dims.width,
      tableHeight: dims.height,
      tableRotation: input.rotation ?? 0,
      shape,
      chairSizes: chairUnits.map((u) => ({ width: u.width, height: u.height })),
      allowShrinkToDefault: true,
    })
    tableX = layout.tableX
    tableY = layout.tableY
    tableWidth = layout.tableWidth
    tableHeight = layout.tableHeight
    placements = layout.placements
  } else {
    const obstacles = collectFloorObstacles({
      tables: snap.tables.filter((t) => (t.roomId ?? null) === roomId),
      chairs: snap.chairs.filter((c) => (c.roomId ?? null) === roomId),
      blocks: snap.blocks.filter((b) => (b.roomId ?? null) === roomId),
    })
    const planned = planBulkTablesOnFloor({
      names: [name],
      shape,
      mix,
      obstacles,
    })[0]
    tableX = planned.x
    tableY = planned.y
    tableWidth = planned.width
    tableHeight = planned.height
    placements = planned.chairs.map((c) => ({
      x: c.x,
      y: c.y,
      width: c.width,
      height: c.height,
      rotation: c.rotation,
    }))
  }

  const tableRes = await createTable({
    eventId,
    roomId,
    name,
    capacity: mix.totalSeats,
    shape,
    x: tableX,
    y: tableY,
    width: tableWidth,
    height: tableHeight,
    rotation: input.rotation ?? 0,
  })
  if (!tableRes.ok) return ''

  if (chairUnits.length > 0) {
    await createChairs(
      placements.map((pl, idx) => ({
        eventId,
        roomId,
        tableId: tableRes.data.id,
        label: `${name}-${idx + 1}`,
        kind: chairUnits[idx].kind,
        seatCount: chairUnits[idx].seatCount,
        ...pl,
      })),
      { optimistic: true },
    )
  }
  requestResync()
  return tableRes.data.id
}

export async function deleteTable(id: string): Promise<void> {
  const optimistic = optimisticPatch((snapshot) => {
    const table = snapshot.tables.find((t) => t.id === id)
    if (!table) return snapshot
    // Dudukan di kursi meja ini ikut lepas (cascade di database).
    const chairIds = new Set(snapshot.chairs.filter((c) => c.tableId === id).map((c) => c.id))
    const occupancy = snapshot.occupancy.filter((o) => !chairIds.has(o.chairId))
    return reseat({
      ...snapshot,
      tables: snapshot.tables.filter((t) => t.id !== id),
      chairs: snapshot.chairs.filter((c) => c.tableId !== id),
      occupancy,
      guests: snapshot.guests.map((g) => (g.tableId === id ? { ...g, tableId: null } : g)),
    })
  })
  const res = await deleteTableRecord(id)
  if (!res.ok) {
    optimistic.undo()
    throw new Error(res.message)
  }
}

/**
 * Ubah bentuk meja dan SUSUN ULANG kursinya mengelilingi perimeter baru dalam
 * satu tambalan optimistis. Sebelumnya bentuk berubah tetapi kursi tetap di
 * posisi lama (menumpuk di luar meja baru), dan dua permintaan jaringan
 * berurutan membuat layar terasa tersendat.
 */
export async function updateTableShape(id: string, shape: TableShape): Promise<void> {
  const snap = requireSnapshot()
  const table = snap.tables.find((t) => t.id === id)
  if (!table) return
  const { layout, childChairs } = computeRelayout(table, snap.chairs)

  const endGesture = beginLayoutGesture()
  const optimistic = optimisticPatch((snapshot) => {
    const chairById = new Map(childChairs.map((c, i) => [c.id, layout?.placements[i]]))
    const labelById = new Map(childChairs.map((c, i) => [c.id, `${table.name}-${i + 1}`]))
    return {
      ...snapshot,
      tables: snapshot.tables.map((t) =>
        t.id !== id
          ? t
          : {
              ...t,
              shape,
              x: layout ? layout.tableX : t.x,
              y: layout ? layout.tableY : t.y,
              width: layout ? layout.tableWidth : t.width,
              height: layout ? layout.tableHeight : t.height,
            },
      ),
      chairs: snapshot.chairs.map((c) => {
        const pl = chairById.get(c.id)
        return pl ? { ...c, ...pl, label: labelById.get(c.id) ?? c.label } : c
      }),
    }
  })

  try {
    // Satu permintaan untuk tabel + seluruh kursinya (batch `apply_geometry`).
    const res = await applyGeometry({
      tables: [
        {
          id,
          x: layout ? layout.tableX : table.x,
          y: layout ? layout.tableY : table.y,
          width: layout ? layout.tableWidth : table.width,
          height: layout ? layout.tableHeight : table.height,
          rotation: table.rotation,
        },
      ],
      chairs: layout
        ? childChairs.map((c, i) => ({
            id: c.id,
            ...layout.placements[i],
            label: `${table.name}-${i + 1}`,
          }))
        : [],
    })
    if (!res.ok) throw new Error(res.message)
    const shapeRes = await updateTable(id, { shape })
    if (!shapeRes.ok) throw new Error(shapeRes.message)
    markLayoutEntitiesDirty([`table:${id}`, ...childChairs.map((c) => `chair:${c.id}`)])
  } catch (err) {
    optimistic.undo()
    throw err
  } finally {
    endGesture()
  }
}

/**
 * Hitung tata letak kursi untuk sebuah meja tanpa menulis apa pun.
 * Dipakai bentuk-ubah, auto-layout, dan tambah kursi agar semuanya memakai
 * satu rumus yang sama (bundar = sudut merata, persegi = keliling berimbang).
 */
function computeRelayout(
  table: SeatTable,
  allChairs: Chair[],
): {
  layout: ReturnType<typeof computeSmartTableLayout> | null
  childChairs: Chair[]
} {
  const childChairs = allChairs
    .filter((c) => c.tableId === table.id)
    .sort((a, b) => a.label.localeCompare(b.label, 'id', { numeric: true }))
  if (childChairs.length === 0) return { layout: null, childChairs }
  const layout = computeSmartTableLayout({
    tableX: table.x,
    tableY: table.y,
    tableWidth: table.width,
    tableHeight: table.height,
    tableRotation: table.rotation,
    shape: table.shape,
    chairSizes: childChairs.map((c) =>
      c.kind === 'sofa' || c.seatCount >= 2 ? sofaDimensionsForSeats(c.seatCount) : DEFAULT_CHAIR_SIZE,
    ),
    preset: 'around',
    allowShrinkToDefault: true,
  })
  return { layout, childChairs }
}

/** Deskripsi ringkas satu kursi untuk perhitungan tata letak (tanpa perlu baris penuh). */
export interface TableChairSpec {
  id: string
  label: string
  kind: ChairKind
  seatCount: number
}

export interface TableChairsLayoutPlan {
  /** Kursi terurut menurut label — urutan inilah yang dipakai `placements`. */
  sorted: TableChairSpec[]
  layout: ReturnType<typeof computeSmartTableLayout>
  placementsById: Map<string, { x: number; y: number; width: number; height: number; rotation: number }>
}

/**
 * Hitung susunan kursi di sekeliling meja untuk daftar kursi EKSPLISIT.
 *
 * Murni (tanpa baca cache), supaya pemanggil dapat menyertakan kursi yang baru
 * dibuat pada detik yang sama — inilah yang membuat `+ Kursi` langsung duduk
 * rapi di keliling meja alih-alih menumpuk di sudut kanvas.
 */
export function planTableChairsLayout(
  table: SeatTable,
  chairs: TableChairSpec[],
  preset: AutoLayoutPreset = 'around',
): TableChairsLayoutPlan {
  const sorted = [...chairs].sort((a, b) => a.label.localeCompare(b.label, 'id', { numeric: true }))
  const layout = computeSmartTableLayout({
    tableX: table.x,
    tableY: table.y,
    tableWidth: table.width,
    tableHeight: table.height,
    tableRotation: table.rotation,
    shape: table.shape,
    chairSizes: sorted.map((c) =>
      c.kind === 'sofa' || c.seatCount >= 2 ? sofaDimensionsForSeats(c.seatCount) : DEFAULT_CHAIR_SIZE,
    ),
    preset,
    allowShrinkToDefault: true,
  })
  const placementsById = new Map<
    string,
    { x: number; y: number; width: number; height: number; rotation: number }
  >()
  sorted.forEach((c, i) => {
    const pl = layout.placements[i]
    if (pl) placementsById.set(c.id, pl)
  })
  return { sorted, layout, placementsById }
}

/** Susun ulang kursi satu meja mengelilingi mejanya. */
export async function autoLayoutTableChairs(tableId: string, preset: AutoLayoutPreset = 'around'): Promise<void> {
  const snap = requireSnapshot()
  const table = snap.tables.find((t) => t.id === tableId)
  if (!table) return
  const childChairs = snap.chairs.filter((c) => c.tableId === tableId)
  if (childChairs.length === 0) return

  const { sorted, layout, placementsById } = planTableChairsLayout(
    table,
    childChairs.map((c) => ({ id: c.id, label: c.label, kind: c.kind, seatCount: c.seatCount })),
    preset,
  )

  // Terapkan seketika, lalu simpan sekali (bukan dua kali tunggu jaringan).
  await applyCanvasGeometryPatch({
    tables: [
      {
        id: tableId,
        x: layout.tableX,
        y: layout.tableY,
        width: layout.tableWidth,
        height: layout.tableHeight,
        rotation: table.rotation,
      },
    ],
    chairs: sorted.map((c, i) => ({
      id: c.id,
      ...(placementsById.get(c.id) ?? layout.placements[i]),
      label: `${table.name}-${i + 1}`,
    })),
  })
}

/* ----------------------------------- Kursi ----------------------------------- */

export interface BulkFloorAddSpec {
  includeTable: boolean
  tableShape?: TableShape
  tableName?: string
  /** Legacy seragam — tetap didukung penuh untuk kompatibilitas mundur. */
  chairCount?: number
  chairKind?: ChairKind
  seatCountPerChair?: number
  /** Campuran kursi biasa + kursi panjang pada satu meja. */
  singleChairCount?: number
  benchCount?: number
  benchSeatCount?: number
  preset?: AutoLayoutPreset
  roomId?: string | null
  originX: number
  originY: number
  rotation?: number
}

export interface BulkFloorAddResult {
  tableId: string | null
  chairIds: string[]
}

/**
 * SATU mekanisme bersama untuk semua penambahan kursi & meja di Denah:
 * meja tunggal/campuran (kursi biasa + kursi panjang), meja saja, barisan kursi, maupun sofa.
 */
export async function bulkAddSeatingElements(spec: BulkFloorAddSpec): Promise<BulkFloorAddResult> {
  const snap = requireSnapshot()
  const eventId = snap.event.id
  const roomId = spec.roomId ?? snap.rooms[0]?.id ?? null
  const chairKind: ChairKind = spec.chairKind ?? 'single'
  const seatCount = chairKind === 'sofa' ? Math.max(2, spec.seatCountPerChair ?? 2) : 1
  const rotation = normalizeAngle(spec.rotation ?? 0)

  if (spec.includeTable) {
    const name = spec.tableName?.trim() || nextAvailableTableName(snap.tables, pendingTableNames)
    const reservedKey = normalizeTableNameKey(name)
    pendingTableNames.add(reservedKey)
    try {
      const shape: TableShape = spec.tableShape ?? 'round'
      const mix = resolveTableChairMix({
        singleChairCount: spec.singleChairCount,
        benchCount: spec.benchCount,
        benchSeatCount: spec.benchSeatCount,
        chairKind: spec.chairKind,
        chairCount: spec.chairCount,
        seatCountPerChair: spec.seatCountPerChair,
      })
      const chairUnits = buildMixedChairUnits(mix)
      const dims = defaultTableDimensions(shape)
      const originX = snapToGrid(spec.originX - dims.width / 2)
      const originY = snapToGrid(spec.originY - dims.height / 2)
      const layout = computeSmartTableLayout({
        tableX: originX,
        tableY: originY,
        tableWidth: dims.width,
        tableHeight: dims.height,
        tableRotation: rotation,
        shape,
        chairSizes: chairUnits.map((u) => ({ width: u.width, height: u.height })),
        preset: spec.preset ?? 'around',
        allowShrinkToDefault: true,
      })

      const tableRes = await createTable({
        eventId,
        roomId,
        name,
        capacity: mix.totalSeats,
        shape,
        x: layout.tableX,
        y: layout.tableY,
        width: layout.tableWidth,
        height: layout.tableHeight,
        rotation,
      })
      if (!tableRes.ok) return { tableId: null, chairIds: [] }

      // Tampilkan meja seketika pada cache optimistis agar ketukan beruntun tidak melahirkan nomor ganda.
      const now = new Date().toISOString()
      optimisticPatch((snapshot) => ({
        ...snapshot,
        tables: snapshot.tables.some((t) => t.id === tableRes.data.id)
          ? snapshot.tables
          : [
              ...snapshot.tables,
              {
                id: tableRes.data.id,
                eventId,
                roomId,
                name,
                capacity: mix.totalSeats,
                shape,
                x: layout.tableX,
                y: layout.tableY,
                width: layout.tableWidth,
                height: layout.tableHeight,
                rotation,
                locked: false,
                createdAt: now,
                updatedAt: now,
              },
            ],
      }))

      let chairIds: string[] = []
      if (chairUnits.length > 0) {
        const chairsRes = await createChairs(
          layout.placements.map((pl, idx) => ({
            eventId,
            roomId,
            tableId: tableRes.data.id,
            label: `${name}-${idx + 1}`,
            kind: chairUnits[idx].kind,
            seatCount: chairUnits[idx].seatCount,
            ...pl,
          })),
          { optimistic: true },
        )
        if (chairsRes.ok) chairIds = chairsRes.data.ids
      }
      requestResync()
      return { tableId: tableRes.data.id, chairIds }
    } finally {
      pendingTableNames.delete(reservedKey)
    }
  }

  const chairCount = Math.max(0, Math.min(60, Math.round(spec.chairCount ?? 0)))
  if (chairCount <= 0) return { tableId: null, chairIds: [] }

  const looseLabels = new Set(snap.chairs.filter((c) => !c.tableId).map((c) => c.label.toLowerCase()))
  const prefix = chairKind === 'sofa' ? 'KP' : 'K'
  let nextLooseNum = looseLabels.size + 1
  const placements = computeLooseChairPlacements({
    originX: snapToGrid(spec.originX),
    originY: snapToGrid(spec.originY),
    count: chairCount,
    kind: chairKind,
    seatCountPerChair: seatCount,
    rotation,
  })
  const labels = placements.map(() => {
    while (looseLabels.has(`${prefix.toLowerCase()}-${nextLooseNum}`)) nextLooseNum++
    const lbl = `${prefix}-${nextLooseNum}`
    looseLabels.add(lbl.toLowerCase())
    nextLooseNum++
    return lbl
  })
  const res = await createChairs(
    placements.map((pl, idx) => ({
      eventId,
      roomId,
      tableId: null,
      label: labels[idx],
      kind: chairKind,
      seatCount,
      ...pl,
    })),
    { optimistic: true },
  )
  requestResync()
  return { tableId: null, chairIds: res.ok ? res.data.ids : [] }
}

export interface CreateBulkTablesInput {
  prefix: string
  count: number
  shape: TableShape
  singleChairCount: number
  benchCount: number
  benchSeatCount?: number
  roomId?: string | null
}

export interface CreateBulkTablesResult {
  tableIds: string[]
  chairIds: string[]
  tableNames: string[]
  totalSeats: number
}

/**
 * Buat 1–30 meja (termasuk kursi campuran) dalam satu batch insert tabel + satu batch insert kursi,
 * ditempatkan otomatis pada grid bebas tumpang tindih di lantai aktif Denah tanpa flicker.
 */
export async function createBulkTablesOnFloor(
  input: CreateBulkTablesInput,
): Promise<{ ok: true; data: CreateBulkTablesResult } | { ok: false; message: string }> {
  const snap = requireSnapshot()
  const eventId = snap.event.id
  const roomId = input.roomId ?? snap.rooms[0]?.id ?? null
  const count = Math.max(1, Math.min(30, Math.round(input.count || 1)))
  const mix = resolveTableChairMix({
    singleChairCount: input.singleChairCount,
    benchCount: input.benchCount,
    benchSeatCount: input.benchSeatCount ?? 3,
  })

  const tableNames = generateBulkTableNames({
    prefix: input.prefix,
    count,
    existingTableNames: snap.tables.map((t) => t.name),
  })

  const tableRoomById = new Map(snap.tables.map((t) => [t.id, t.roomId ?? null]))
  const roomTables = snap.tables.filter((t) => (t.roomId ?? null) === roomId)
  const roomChairs = snap.chairs.filter(
    (c) => (c.roomId ?? (c.tableId ? tableRoomById.get(c.tableId) : null) ?? null) === roomId,
  )
  const roomBlocks = snap.blocks.filter((b) => (b.roomId ?? null) === roomId)
  const obstacles = collectFloorObstacles({
    tables: roomTables,
    chairs: roomChairs,
    blocks: roomBlocks,
  })

  const planned = planBulkTablesOnFloor({
    names: tableNames,
    shape: input.shape,
    mix,
    obstacles,
  })

  const tablesRes = await createTablesBatch(
    planned.map((p) => ({
      eventId,
      roomId,
      name: p.name,
      capacity: p.capacity,
      shape: p.shape,
      x: p.x,
      y: p.y,
      width: p.width,
      height: p.height,
      rotation: 0,
    })),
  )
  if (!tablesRes.ok) return { ok: false, message: tablesRes.message }

  const tableIds = tablesRes.data.ids
  const now = new Date().toISOString()

  // Tambal seluruh meja nyata ke cache seketika dalam 1 update agar nol kedipan CRUD.
  optimisticPatch((snapshot) => {
    const existingIds = new Set(snapshot.tables.map((t) => t.id))
    const newTables: SeatTable[] = []
    planned.forEach((p, idx) => {
      const id = tableIds[idx]
      if (!id || existingIds.has(id)) return
      existingIds.add(id)
      newTables.push({
        id,
        eventId,
        roomId,
        name: p.name,
        capacity: p.capacity,
        shape: p.shape,
        x: p.x,
        y: p.y,
        width: p.width,
        height: p.height,
        rotation: 0,
        locked: false,
        createdAt: now,
        updatedAt: now,
      })
    })
    return newTables.length > 0 ? { ...snapshot, tables: [...snapshot.tables, ...newTables] } : snapshot
  })

  const allChairRows = planned.flatMap((p, idx) => {
    const tableId = tableIds[idx]
    if (!tableId) return []
    return p.chairs.map((ch) => ({
      eventId,
      roomId,
      tableId,
      label: ch.label,
      kind: ch.kind,
      seatCount: ch.seatCount,
      x: ch.x,
      y: ch.y,
      width: ch.width,
      height: ch.height,
      rotation: ch.rotation,
    }))
  })

  let chairIds: string[] = []
  if (allChairRows.length > 0) {
    const chairsRes = await createChairs(allChairRows, { optimistic: true })
    if (!chairsRes.ok) {
      requestResync()
      return { ok: false, message: chairsRes.message }
    }
    chairIds = chairsRes.data.ids
  }

  requestResync()
  return {
    ok: true,
    data: {
      tableIds,
      chairIds,
      tableNames,
      totalSeats: mix.totalSeats * tableIds.length,
    },
  }
}

export interface CreateBulkChairRowsInput {
  prefix?: string
  rowCount: number
  chairsPerRow: number
  chairKind: ChairKind
  seatCountPerChair: number
  roomId?: string | null
}

export interface CreateBulkChairRowsResult {
  chairIds: string[]
  rowNames: string[]
  totalChairs: number
  totalSeats: number
}

/**
 * Buat 1 kursi tunggal atau banyak baris kursi mandiri (`Baris A`, `Baris B`, …)
 * dalam satu batch insert, tersusun sejajar dengan jarak lorong rapi di Denah.
 */
export async function createBulkChairRowsOnFloor(
  input: CreateBulkChairRowsInput,
): Promise<{ ok: true; data: CreateBulkChairRowsResult } | { ok: false; message: string }> {
  const snap = requireSnapshot()
  const eventId = snap.event.id
  const roomId = input.roomId ?? snap.rooms[0]?.id ?? null
  const chairKind: ChairKind = input.chairKind
  const seatCountPerChair = chairKind === 'sofa' ? Math.max(2, Math.min(12, Math.round(input.seatCountPerChair) || 3)) : 1

  const existingLooseLabels = snap.chairs.filter((c) => !c.tableId).map((c) => c.label)
  const rows = generateChairRowLabels({
    prefix: input.prefix,
    rowCount: input.rowCount,
    chairsPerRow: input.chairsPerRow,
    existingChairLabels: existingLooseLabels,
    chairKind,
  })

  const tableRoomById = new Map(snap.tables.map((t) => [t.id, t.roomId ?? null]))
  const roomTables = snap.tables.filter((t) => (t.roomId ?? null) === roomId)
  const roomChairs = snap.chairs.filter(
    (c) => (c.roomId ?? (c.tableId ? tableRoomById.get(c.tableId) : null) ?? null) === roomId,
  )
  const roomBlocks = snap.blocks.filter((b) => (b.roomId ?? null) === roomId)
  const obstacles = collectFloorObstacles({
    tables: roomTables,
    chairs: roomChairs,
    blocks: roomBlocks,
  })

  const plannedChairs = planBulkChairRowsOnFloor({
    rows,
    chairKind,
    seatCountPerChair,
    obstacles,
  })

  const chairsRes = await createChairs(
    plannedChairs.map((ch) => ({
      eventId,
      roomId,
      tableId: null,
      label: ch.label,
      kind: ch.kind,
      seatCount: ch.seatCount,
      x: ch.x,
      y: ch.y,
      width: ch.width,
      height: ch.height,
      rotation: ch.rotation,
    })),
    { optimistic: true },
  )
  if (!chairsRes.ok) return { ok: false, message: chairsRes.message }

  requestResync()
  return {
    ok: true,
    data: {
      chairIds: chairsRes.data.ids,
      rowNames: rows.map((r) => r.rowName),
      totalChairs: plannedChairs.length,
      totalSeats: plannedChairs.length * seatCountPerChair,
    },
  }
}

export async function deleteChair(chairId: string): Promise<void> {
  const optimistic = optimisticPatch((snapshot) =>
    reseat({
      ...snapshot,
      chairs: snapshot.chairs.filter((c) => c.id !== chairId),
      occupancy: snapshot.occupancy.filter((o) => o.chairId !== chairId),
    }),
  )
  const res = await deleteChairRecord(chairId)
  if (!res.ok) {
    optimistic.undo()
    throw new Error(res.message)
  }
}

/** Ubah jumlah dudukan kursi panjang, lalu rapikan tata letak mejanya. */
export async function updateChairSeatCount(chairId: string, seatCount: number): Promise<void> {
  const snap = requireSnapshot()
  const chair = snap.chairs.find((c) => c.id === chairId)
  if (!chair) return
  const nextSeats = Math.max(1, Math.min(12, Math.round(seatCount) || 1))
  const isLong = nextSeats >= 2
  const kind: ChairKind = isLong ? 'sofa' : 'single'
  const dims = isLong ? sofaDimensionsForSeats(nextSeats) : DEFAULT_CHAIR_SIZE
  const cx = chair.x + chair.width / 2
  const cy = chair.y + chair.height / 2
  const nextX = Math.round((cx - dims.width / 2) * 10) / 10
  const nextY = Math.round((cy - dims.height / 2) * 10) / 10
  const optimistic = optimisticPatch((snapshot) => ({
    ...snapshot,
    chairs: snapshot.chairs.map((c) => {
      if (c.id !== chairId) return c
      const nextSlots = Array.from({ length: nextSeats }, (_, idx) => c.slots[idx] ?? { guestId: null, seatedState: 'untracked' as const })
      return {
        ...c,
        kind,
        seatCount: nextSeats,
        width: dims.width,
        height: dims.height,
        x: nextX,
        y: nextY,
        slots: nextSlots,
      }
    }),
  }))
  const res = await updateChair(chairId, {
    kind,
    seatCount: nextSeats,
    width: dims.width,
    height: dims.height,
    x: nextX,
    y: nextY,
  })
  if (!res.ok) {
    optimistic.undo()
    throw new Error(res.message)
  }
  if (chair.tableId) await autoLayoutTableChairs(chair.tableId, 'around')
}

export interface AddChairToTableInput {
  tableId: string
  chairKind: ChairKind
  /** Jumlah dudukan per kursi (kursi panjang). */
  seatCount?: number
  /** Ringkasan meja dari layar (dipakai bila cache belum siap). */
  table?: SeatTable
  /** Kursi yang SUDAH tersusun di meja ini, dari layar (sumber tersegar). */
  existingChairs?: Chair[]
}

/**
 * Tambah SATU kursi ke meja terpilih lalu langsung susun rapi mengelilinginya.
 *
 * Posisinya **dihitung lebih dulu** bersama seluruh kursi lain, lalu disimpan
 * dalam satu tambalan optimistis: kursi baru maupun kursi lama sudah berada di
 * keliling meja saat barisnya pertama kali muncul. Karena itu kursi tidak
 * pernah sempat menumpuk di (0,0) atau "melompat" dari sudut kanvas.
 */
export async function addChairToTable(input: AddChairToTableInput): Promise<string | null> {
  const snap = requireSnapshot()
  const table = snap.tables.find((t) => t.id === input.tableId) ?? input.table
  if (!table) throw new Error('Meja tidak ditemukan.')

  const isSofa = input.chairKind === 'sofa'
  const seatCount = isSofa ? Math.max(2, Math.min(10, Math.round(input.seatCount ?? 3))) : 1
  const size = isSofa ? sofaDimensionsForSeats(seatCount) : DEFAULT_CHAIR_SIZE
  // Layar memegang daftar kursi tersegar (termasuk kursi yang baru ditambahkan
  // beberapa detik lalu); cache hanya cadangan.
  const existing = (input.existingChairs ?? snap.chairs.filter((c) => c.tableId === table.id)).filter(
    (c) => c.tableId === table.id,
  )

  // Nomor label melanjutkan urutan meja ini (Meja 1-7 → kursi berikutnya 8).
  const usedNumbers = new Set<number>()
  for (const c of existing) {
    const m = /-(\d+)$/.exec(c.label)
    if (m) usedNumbers.add(Number(m[1]))
  }
  let nextNumber = existing.length + 1
  while (usedNumbers.has(nextNumber)) nextNumber++
  const label = `${table.name}-${nextNumber}`

  // Susunan akhir yang dituju: seluruh kursi lama + kursi baru, mengelilingi meja.
  const newSpec: TableChairSpec = { id: '__new__', label, kind: isSofa ? 'sofa' : 'single', seatCount }
  const plan = planTableChairsLayout(
    table,
    [...existing.map((c) => ({ id: c.id, label: c.label, kind: c.kind, seatCount: c.seatCount })), newSpec],
    'around',
  )
  const newPlacement = plan.placementsById.get('__new__') ?? {
    x: Math.round(table.x + table.width / 2 - size.width / 2),
    y: Math.round(table.y + table.height / 2 - size.height / 2),
    width: size.width,
    height: size.height,
    rotation: 0,
  }

  // Nama kursi mengikuti urutan susunan supaya label & posisi tidak pernah lepas.
  const sortedIndex = plan.sorted.findIndex((s) => s.id === '__new__')
  const finalLabel = sortedIndex >= 0 ? `${table.name}-${sortedIndex + 1}` : label

  const res = await createChairs(
    [
      {
        eventId: table.eventId,
        roomId: table.roomId ?? null,
        tableId: table.id,
        label: finalLabel,
        kind: isSofa ? 'sofa' : 'single',
        seatCount,
        x: newPlacement.x,
        y: newPlacement.y,
        width: size.width,
        height: size.height,
        rotation: newPlacement.rotation,
      },
    ],
    { optimistic: true },
  )
  if (!res.ok) throw new Error(res.message)

  // Rapikan kursi lama + labelnya dalam satu tambalan (kursi baru sudah di tempat).
  try {
    await applyCanvasGeometryPatch({
      tables: [
        {
          id: table.id,
          x: plan.layout.tableX,
          y: plan.layout.tableY,
          width: plan.layout.tableWidth,
          height: plan.layout.tableHeight,
          rotation: table.rotation,
        },
      ],
      chairs: plan.sorted
        .filter((s) => s.id !== '__new__')
        .map((s) => {
          const pl = plan.placementsById.get(s.id)
          const idx = plan.sorted.indexOf(s)
          return {
            id: s.id,
            ...(pl ?? { x: 0, y: 0, width: size.width, height: size.height, rotation: 0 }),
            label: `${table.name}-${idx + 1}`,
          }
        }),
    })
  } catch {
    /* Kursi baru sudah tampil & tersimpan; perapian boleh gagal diam-diam. */
  }
  return res.data.ids[0] ?? null
}

/** Pasang kursi mandiri ke sebuah meja lalu susun otomatis. */
export async function attachChairsToTable(chairIds: string[], tableId: string, runAutoLayout = true): Promise<void> {
  if (chairIds.length === 0) return
  const snap = requireSnapshot()
  const table = snap.tables.find((t) => t.id === tableId)
  if (!table) return
  const attachedSet = new Set(chairIds)
  const attached = snap.chairs.filter((c) => attachedSet.has(c.id))
  const totalSeats =
    snap.chairs.filter((c) => c.tableId === tableId && !attachedSet.has(c.id)).reduce((sum, c) => sum + c.seatCount, 0) +
    attached.reduce((sum, c) => sum + c.seatCount, 0)
  const optimistic = optimisticPatch((snapshot) => ({
    ...snapshot,
    chairs: snapshot.chairs.map((c) =>
      attachedSet.has(c.id) ? { ...c, tableId, roomId: table.roomId ?? null } : c,
    ),
    tables: snapshot.tables.map((t) => (t.id === tableId ? { ...t, capacity: totalSeats } : t)),
  }))
  const chairResults = await Promise.all(
    chairIds.map((id) => updateChair(id, { tableId, roomId: table.roomId ?? null })),
  )
  const failedChair = chairResults.find((r) => !r.ok)
  if (failedChair && !failedChair.ok) {
    optimistic.undo()
    throw new Error(failedChair.message)
  }
  const tableRes = await updateTable(tableId, { capacity: totalSeats })
  if (!tableRes.ok) {
    optimistic.undo()
    throw new Error(tableRes.message)
  }
  if (runAutoLayout) await autoLayoutTableChairs(tableId, 'around')
}

/** Lepas kursi dari meja menjadi kursi mandiri. */
export async function detachChairsFromTable(chairIds: string[]): Promise<void> {
  if (chairIds.length === 0) return
  const snap = requireSnapshot()
  let looseIdx = snap.chairs.filter((c) => !c.tableId).length
  const affectedTables = new Set<string>()
  const updates: { id: string; label: string }[] = []
  for (const cid of chairIds) {
    const chair = snap.chairs.find((c) => c.id === cid)
    if (!chair || !chair.tableId) continue
    affectedTables.add(chair.tableId)
    looseIdx++
    const prefix = chair.kind === 'sofa' ? 'KP' : 'K'
    updates.push({ id: cid, label: `${prefix}-${looseIdx}` })
  }
  if (updates.length === 0) return
  const labelById = new Map(updates.map((u) => [u.id, u.label]))
  const detachedSet = new Set(updates.map((u) => u.id))
  const nextCapByTable = new Map<string, number>()
  for (const tableId of affectedTables) {
    const remaining = snap.chairs.filter((c) => c.tableId === tableId && !detachedSet.has(c.id))
    nextCapByTable.set(tableId, remaining.reduce((sum, c) => sum + c.seatCount, 0))
  }
  const optimistic = optimisticPatch((snapshot) => ({
    ...snapshot,
    chairs: snapshot.chairs.map((c) =>
      detachedSet.has(c.id) ? { ...c, tableId: null, label: labelById.get(c.id) ?? c.label } : c,
    ),
    tables: snapshot.tables.map((t) =>
      nextCapByTable.has(t.id) ? { ...t, capacity: nextCapByTable.get(t.id)! } : t,
    ),
  }))
  const chairResults = await Promise.all(
    updates.map((u) => updateChair(u.id, { tableId: null, label: u.label })),
  )
  const failedChair = chairResults.find((r) => !r.ok)
  if (failedChair && !failedChair.ok) {
    optimistic.undo()
    throw new Error(failedChair.message)
  }
  const tableResults = await Promise.all(
    [...nextCapByTable.entries()].map(([tableId, cap]) => updateTable(tableId, { capacity: cap })),
  )
  const failedTable = tableResults.find((r) => !r.ok)
  if (failedTable && !failedTable.ok) {
    optimistic.undo()
    throw new Error(failedTable.message)
  }
}

/** Kunci / buka kunci posisi elemen denah. */
export async function setElementsLocked(
  items: { kind: 'table' | 'chair' | 'block'; id: string }[],
  locked: boolean,
): Promise<void> {
  const snap = requireSnapshot()
  const tableIds = new Set(items.filter((i) => i.kind === 'table').map((i) => i.id))
  const chairIds = new Set(items.filter((i) => i.kind === 'chair').map((i) => i.id))
  const blockIds = new Set(items.filter((i) => i.kind === 'block').map((i) => i.id))
  const optimistic = optimisticPatch((snapshot) => ({
    ...snapshot,
    tables: snapshot.tables.map((t) => (tableIds.has(t.id) ? { ...t, locked } : t)),
    chairs: snapshot.chairs.map((c) =>
      chairIds.has(c.id) || (c.tableId && tableIds.has(c.tableId)) ? { ...c, locked } : c,
    ),
    blocks: snapshot.blocks.map((b) => (blockIds.has(b.id) ? { ...b, locked } : b)),
  }))
  const results = await Promise.all(
    items.map(async (item) => {
      if (item.kind === 'table') {
        const tRes = await updateTable(item.id, { locked })
        if (!tRes.ok) return tRes
        const childChairs = snap.chairs.filter((c) => c.tableId === item.id)
        const cRes = await Promise.all(childChairs.map((c) => updateChair(c.id, { locked })))
        return cRes.find((r) => !r.ok) ?? tRes
      }
      if (item.kind === 'chair') return updateChair(item.id, { locked })
      return updateBlock(item.id, { locked })
    }),
  )
  const failed = results.find((r) => !r.ok)
  if (failed && !failed.ok) {
    optimistic.undo()
    throw new Error(failed.message)
  }
}

/** Rapikan semua meja ke grid berjarak sama, termasuk kursi anaknya. */
export async function autoArrangeTables(roomId?: string | null): Promise<void> {
  const snap = requireSnapshot()
  const tables = snap.tables
    .filter((t) => !t.locked && (!roomId || t.roomId === roomId))
    .slice()
    .sort((a, b) => a.name.localeCompare(b.name, 'id', { numeric: true }))
  if (tables.length === 0) return

  const cols = Math.min(4, Math.max(1, Math.ceil(Math.sqrt(tables.length))))
  const gap = 48
  const startX = 80
  const startY = 176
  const rows = Math.ceil(tables.length / cols)

  const units = tables.map((t) => {
    const chairsOfTable = snap.chairs.filter((c) => c.tableId === t.id)
    const minX = Math.min(t.x, ...chairsOfTable.map((c) => c.x))
    const minY = Math.min(t.y, ...chairsOfTable.map((c) => c.y))
    const maxX = Math.max(t.x + t.width, ...chairsOfTable.map((c) => c.x + c.width))
    const maxY = Math.max(t.y + t.height, ...chairsOfTable.map((c) => c.y + c.height))
    return { table: t, chairs: chairsOfTable, bounds: { x: minX, y: minY, width: maxX - minX, height: maxY - minY } }
  })

  const colWidths = Array.from({ length: cols }, (_, c) =>
    Math.max(...units.filter((_, i) => i % cols === c).map((u) => u.bounds.width), 0),
  )
  const rowHeights = Array.from({ length: rows }, (_, r) =>
    Math.max(...units.filter((_, i) => Math.floor(i / cols) === r).map((u) => u.bounds.height), 0),
  )
  const colStartX: number[] = []
  let cursorX = startX
  for (let c = 0; c < cols; c++) {
    colStartX.push(cursorX)
    cursorX += colWidths[c] + gap
  }
  const rowStartY: number[] = []
  let cursorY = startY
  for (let r = 0; r < rows; r++) {
    rowStartY.push(cursorY)
    cursorY += rowHeights[r] + gap
  }

  const tablePatches: { id: string; x: number; y: number; width: number; height: number; rotation: number }[] = []
  const chairPatches: { id: string; x: number; y: number; width: number; height: number; rotation: number }[] = []

  units.forEach((unit, idx) => {
    const c = idx % cols
    const r = Math.floor(idx / cols)
    const targetX = colStartX[c] + (colWidths[c] - unit.bounds.width) / 2
    const targetY = rowStartY[r] + (rowHeights[r] - unit.bounds.height) / 2
    const dx = targetX - unit.bounds.x
    const dy = targetY - unit.bounds.y
    tablePatches.push({
      id: unit.table.id,
      x: unit.table.x + dx,
      y: unit.table.y + dy,
      width: unit.table.width,
      height: unit.table.height,
      rotation: unit.table.rotation,
    })
    for (const chair of unit.chairs) {
      chairPatches.push({
        id: chair.id,
        x: chair.x + dx,
        y: chair.y + dy,
        width: chair.width,
        height: chair.height,
        rotation: chair.rotation,
      })
    }
  })

  await applyCanvasGeometryPatch({ tables: tablePatches, chairs: chairPatches })
}

/* ------------------------------- Blok & geometri ------------------------------- */

export interface AddBlockInput {
  label: string
  elementType?: FloorElementType
  kind: FloorBlockKind
  roomId?: string | null
  x?: number
  y?: number
  width: number
  height: number
  rotation?: number
}

export async function addFloorBlock(input: AddBlockInput): Promise<string> {
  const snap = requireSnapshot()
  const eventId = snap.event.id
  const roomId = input.roomId ?? snap.rooms[0]?.id ?? null
  const label = input.label.length > 0 ? input.label : input.elementType === 'fasilitas' ? 'Fasilitas' : 'Area'
  const elementType: FloorElementType =
    input.elementType ??
    (input.kind === 'stage' || input.kind === 'entrance' || input.kind === 'catering' ? 'fasilitas' : 'area')
  const fitted = ensureUnclippedBlockSize({ label, width: input.width, height: input.height, elementType })
  const x = snapToGrid(input.x ?? 80)
  const y = snapToGrid(input.y ?? 48)
  const rotation = normalizeAngle(input.rotation ?? 0)
  const res = await addBlock({
    eventId,
    roomId,
    label,
    elementType,
    kind: input.kind,
    x,
    y,
    width: fitted.width,
    height: fitted.height,
    rotation,
  })
  if (!res.ok) return ''
  optimisticPatch((snapshot) => ({
    ...snapshot,
    blocks: [
      ...snapshot.blocks,
      {
        id: res.data.id,
        eventId,
        roomId,
        label,
        elementType,
        kind: input.kind,
        x,
        y,
        width: fitted.width,
        height: fitted.height,
        rotation,
        locked: false,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
    ],
  }))
  return res.data.id
}

export async function updateFloorBlock(
  id: string,
  patch: Partial<Pick<FloorBlock, 'label' | 'elementType' | 'kind' | 'x' | 'y' | 'width' | 'height' | 'rotation'>>,
): Promise<void> {
  const baseSnap = store.snapshot ?? readSnapshot()
  const fitted =
    patch.label !== undefined || patch.width !== undefined || patch.height !== undefined
      ? ensureUnclippedBlockSize({
          label: patch.label ?? baseSnap?.blocks.find((b) => b.id === id)?.label ?? 'Area',
          width: patch.width ?? baseSnap?.blocks.find((b) => b.id === id)?.width ?? 200,
          height: patch.height ?? baseSnap?.blocks.find((b) => b.id === id)?.height ?? 64,
        })
      : null
  const applied = {
    ...patch,
    ...(patch.x !== undefined ? { x: snapToGrid(patch.x) } : {}),
    ...(patch.y !== undefined ? { y: snapToGrid(patch.y) } : {}),
    ...(fitted ? { width: fitted.width, height: fitted.height } : {}),
  }
  const endGesture = beginLayoutGesture()
  const optimistic = optimisticPatch((snapshot) => ({
    ...snapshot,
    blocks: snapshot.blocks.map((b) => (b.id === id ? { ...b, ...applied } : b)),
  }))
  try {
    const res = await updateBlock(id, applied)
    if (!res.ok) throw new Error(res.message)
    markLayoutEntitiesDirty([`block:${id}`])
  } catch (err) {
    optimistic.undo()
    throw err
  } finally {
    endGesture()
  }
}

export async function deleteFloorBlock(id: string): Promise<void> {
  const optimistic = optimisticPatch((snapshot) => ({
    ...snapshot,
    blocks: snapshot.blocks.filter((b) => b.id !== id),
  }))
  const res = await deleteBlock(id)
  if (!res.ok) {
    optimistic.undo()
    throw new Error(res.message)
  }
}

export interface CanvasGeometryPatch {
  tables?: { id: string; x: number; y: number; width: number; height: number; rotation: number }[]
  chairs?: { id: string; x: number; y: number; width: number; height: number; rotation: number; label?: string }[]
  blocks?: {
    id: string
    x: number
    y: number
    width: number
    height: number
    rotation: number
    label?: string
    kind?: FloorBlockKind
  }[]
}

/**
 * Terapkan batch perubahan geometri (seret, ubah ukuran, putar, multi-pilih).
 *
 * Di sini tambalan optimistis adalah **satu-satunya** jalur sinkron selama
 * sesi mengatur denah: server hanya menyimpan angka yang sudah tampil di layar,
 * sehingga meja tidak pernah "melompat" ke posisi lama saat Resync datang.
 * Selama sesi Atur Denah aktif (lihat `setLayoutSession`), siaran Realtime
 * untuk baris ini juga diabaikan lewat `layoutSession` di `realtime.ts`.
 */
function dirtyKeysForPatch(patch: CanvasGeometryPatch): string[] {
  const keys: string[] = []
  for (const t of patch.tables ?? []) keys.push(`table:${t.id}`)
  for (const c of patch.chairs ?? []) keys.push(`chair:${c.id}`)
  for (const b of patch.blocks ?? []) keys.push(`block:${b.id}`)
  return keys
}

export async function applyCanvasGeometryPatch(patch: CanvasGeometryPatch): Promise<void> {
  const endGesture = beginLayoutGesture()
  const optimistic = optimisticPatch((snapshot) => ({
    ...snapshot,
    tables: applyGeomToList(snapshot.tables, patch.tables),
    chairs: applyGeomToList(snapshot.chairs, patch.chairs),
    blocks: applyGeomToList(snapshot.blocks, patch.blocks),
  }))
  try {
    const res = await applyGeometry(patch)
    if (!res.ok) throw new Error(res.message)
    markLayoutEntitiesDirty(dirtyKeysForPatch(patch))
  } catch (err) {
    optimistic.undo()
    throw err
  } finally {
    endGesture()
  }
}

function applyGeomToList<T extends { id: string }>(
  list: T[],
  patch: ({ id: string } & Partial<T>)[] | undefined,
): T[] {
  if (!patch || patch.length === 0) return list
  const byId = new Map(patch.map((p) => [p.id, p]))
  return list.map((item) => {
    const next = byId.get(item.id)
    return next ? { ...item, ...next } : item
  })
}

export async function moveTableWithChairs(tableId: string, nextX: number, nextY: number): Promise<void> {
  const snap = requireSnapshot()
  const table = snap.tables.find((t) => t.id === tableId)
  if (!table) return
  const dx = nextX - table.x
  const dy = nextY - table.y
  await applyCanvasGeometryPatch({
    tables: [{ id: tableId, x: nextX, y: nextY, width: table.width, height: table.height, rotation: table.rotation }],
    chairs: snap.chairs
      .filter((c) => c.tableId === tableId)
      .map((c) => ({
        id: c.id,
        x: Math.round((c.x + dx) * 10) / 10,
        y: Math.round((c.y + dy) * 10) / 10,
        width: c.width,
        height: c.height,
        rotation: c.rotation,
      })),
  })
}

export async function rotateTableWithChairs(tableId: string, nextRotation: number): Promise<void> {
  const snap = requireSnapshot()
  const table = snap.tables.find((t) => t.id === tableId)
  if (!table) return
  const delta = nextRotation - table.rotation
  const cx = table.x + table.width / 2
  const cy = table.y + table.height / 2
  await applyCanvasGeometryPatch({
    tables: [
      {
        id: tableId,
        x: table.x,
        y: table.y,
        width: table.width,
        height: table.height,
        rotation: normalizeAngle(nextRotation),
      },
    ],
    chairs: snap.chairs
      .filter((c) => c.tableId === tableId)
      .map((c) => ({
        id: c.id,
        ...rotateChildChairWithTable(c, cx, cy, delta),
        width: c.width,
        height: c.height,
      })),
  })
}

/* ------------------------------- Undo/Redo lokal ------------------------------- */

export interface CanvasSnapshot {
  rooms: Room[]
  tables: SeatTable[]
  chairs: Chair[]
  blocks: FloorBlock[]
  guests: { id: string; chairIds: string[]; tableId: string | null }[]
}

/** Potret geometri dari data di layar secara sinkron — dipakai saat commit gestur tanpa jeda microtask. */
export function captureCanvasSnapshotSync(): CanvasSnapshot {
  const snap = requireSnapshot()
  return {
    rooms: structuredClone(snap.rooms),
    tables: structuredClone(snap.tables),
    chairs: structuredClone(snap.chairs),
    blocks: structuredClone(snap.blocks),
    guests: snap.guests.map((g) => ({ id: g.id, chairIds: [...g.chairIds], tableId: g.tableId })),
  }
}

/** Potret geometri dari data di layar — cukup untuk membatalkan perubahan tata letak. */
export async function captureCanvasSnapshot(): Promise<CanvasSnapshot> {
  return captureCanvasSnapshotSync()
}

function seatingSignature(chairIds: string[], tableId: string | null): string {
  return `${tableId ?? ''}:${[...chairIds].sort().join(',')}`
}

function entitySetChanged<T extends { id: string }>(current: T[], target: T[]): boolean {
  const cur = new Set(current.filter((x) => !isOptimisticId(x.id)).map((x) => x.id))
  const tgt = new Set(target.filter((x) => !isOptimisticId(x.id)).map((x) => x.id))
  if (cur.size !== tgt.size) return true
  for (const id of tgt) if (!cur.has(id)) return true
  return false
}

function canvasSnapshotNeedsFullRestore(current: ReturnType<typeof requireSnapshot>, target: CanvasSnapshot): boolean {
  if (entitySetChanged(current.tables, target.tables)) return true
  if (entitySetChanged(current.chairs, target.chairs)) return true
  if (entitySetChanged(current.blocks, target.blocks)) return true

  const tgtGuestById = new Map(target.guests.map((g) => [g.id, g]))
  for (const g of current.guests) {
    const tg = tgtGuestById.get(g.id)
    if (!tg) continue
    if (seatingSignature(g.chairIds, g.tableId) !== seatingSignature(tg.chairIds, tg.tableId)) return true
  }

  const curTableById = new Map(current.tables.map((t) => [t.id, t]))
  for (const t of target.tables) {
    const cur = curTableById.get(t.id)
    if (!cur) continue
    if (cur.name !== t.name || cur.capacity !== t.capacity || (cur.shape ?? 'round') !== (t.shape ?? 'round') || cur.locked !== t.locked || cur.roomId !== t.roomId) {
      return true
    }
  }

  const curChairById = new Map(current.chairs.map((c) => [c.id, c]))
  for (const c of target.chairs) {
    const cur = curChairById.get(c.id)
    if (!cur) continue
    if (
      cur.label !== c.label ||
      cur.tableId !== c.tableId ||
      cur.roomId !== c.roomId ||
      cur.kind !== c.kind ||
      cur.seatCount !== c.seatCount ||
      cur.locked !== c.locked
    ) {
      return true
    }
  }

  const curBlockById = new Map(current.blocks.map((b) => [b.id, b]))
  for (const b of target.blocks) {
    const cur = curBlockById.get(b.id)
    if (!cur) continue
    if (cur.label !== b.label || cur.kind !== b.kind || cur.elementType !== b.elementType || cur.locked !== b.locked || cur.roomId !== b.roomId) {
      return true
    }
  }

  return false
}

function dirtyKeysForSnapshot(snapshot: CanvasSnapshot): string[] {
  const keys: string[] = []
  for (const t of snapshot.tables) keys.push(`table:${t.id}`)
  for (const c of snapshot.chairs) keys.push(`chair:${c.id}`)
  for (const b of snapshot.blocks) keys.push(`block:${b.id}`)
  return keys
}

/** Pulihkan potret denah (Undo/Redo tetap lokal di sesi tablet ini). */
export async function restoreCanvasSnapshot(snapshot: CanvasSnapshot, _label: 'Undo' | 'Redo'): Promise<void> {
  const current = requireSnapshot()
  const geometryPatch = {
    tables: snapshot.tables.map((t) => ({ id: t.id, x: t.x, y: t.y, width: t.width, height: t.height, rotation: t.rotation })),
    chairs: snapshot.chairs.map((c) => ({
      id: c.id,
      label: c.label,
      x: c.x,
      y: c.y,
      width: c.width,
      height: c.height,
      rotation: c.rotation,
    })),
    blocks: snapshot.blocks.map((b) => ({
      id: b.id,
      label: b.label,
      kind: b.kind,
      x: b.x,
      y: b.y,
      width: b.width,
      height: b.height,
      rotation: b.rotation,
    })),
  }

  if (!canvasSnapshotNeedsFullRestore(current, snapshot)) {
    await applyCanvasGeometryPatch(geometryPatch)
    return
  }

  const endGesture = beginLayoutGesture()
  const guestPatch = new Map(snapshot.guests.map((g) => [g.id, g]))
  const occupancy = deriveOccupancy(snapshot.chairs, current.event.id)
  const optimistic = optimisticPatch((s) =>
    reseat({
      ...s,
      tables: snapshot.tables,
      chairs: snapshot.chairs,
      blocks: snapshot.blocks,
      occupancy,
      guests: s.guests.map((g) => {
        const p = guestPatch.get(g.id)
        return p ? { ...g, chairIds: [...p.chairIds], tableId: p.tableId } : g
      }),
    }),
  )
  try {
    const res = await applyCanvasLayoutRestore(snapshot, {
      baseline: { tables: current.tables, chairs: current.chairs, blocks: current.blocks },
    })
    if (!res.ok) throw new Error(res.message)
    markLayoutEntitiesDirty(dirtyKeysForSnapshot(snapshot))
  } catch (err) {
    optimistic.undo()
    throw err
  } finally {
    endGesture()
  }
}

/* ---------------------------- Penempatan tamu ---------------------------- */

export type MoveChairResult =
  | { status: 'placed'; chairId: string }
  | { status: 'reassigned_red'; chairId: string }
  | { status: 'placed_table'; tableId: string }
  | { status: 'swapped'; chairId: string; swappedWith: string }
  | { status: 'same_guest_overlap'; occupiedBy: string }
  | { status: 'occupied'; occupiedBy: string }

/**
 * Letakkan tamu ke meja atau lepas (null) — dipakai seret-lepas ke meja.
 *
 * Bila tamu SUDAH punya kursi, ini adalah PINDAH: seluruh kursinya dicabut lalu
 * dibuat ulang di meja tujuan (tidak pernah menambah salinan baru, yang dulu
 * membuat rombongan tampak ganda). Bila belum punya kursi, seluruh rombongan
 * ditempatkan.
 */
export async function assignGuest(guestId: string, tableId: string | null): Promise<void> {
  const snap = requireSnapshot()
  const payload = { chairs: snap.chairs, guests: snap.guests, tables: snap.tables }
  if (tableId === null) {
    await unseatGuest(payload, guestId)
    return
  }
  const guest = snap.guests.find((g) => g.id === guestId)
  const seated = snap.chairs.reduce(
    (list, c) => {
      const n = c.slots.filter((s) => s.guestId === guestId).length
      if (n > 0) list.push({ chair: c, count: n })
      return list
    },
    [] as { chair: (typeof snap.chairs)[number]; count: number }[],
  )
  const alreadyOnTarget = seated.filter((s) => s.chair.tableId === tableId).reduce((n, s) => n + s.count, 0)
  const elsewhere = seated.reduce((n, s) => n + s.count, 0) - alreadyOnTarget
  // Semua orang sudah di meja ini — tidak ada yang perlu dipindah.
  if (elsewhere === 0 && alreadyOnTarget >= (guest?.peopleInvited ?? 1)) return
  // Pindah: cabut kursi di meja lain, lalu tempatkan ulang di tujuan.
  const fromTableId = seated.find((s) => s.chair.tableId !== tableId)?.chair.tableId ?? null
  if (elsewhere > 0) {
    const moved = await moveGuestTablePortion(payload, guestId, fromTableId, tableId, elsewhere)
    if (moved.ok) return
    // Gagal memindah (mis. kursi tujuan kurang): jatuhkan ke penempatan sisa.
  }
  const headcount = Math.max(0, (guest?.peopleInvited ?? 1) - alreadyOnTarget)
  if (headcount === 0) return
  await seatGuestAtTable(payload, guestId, tableId, { headcount })
}

/** Letakkan tamu pada satu kursi / dudukan spesifik. */
export async function assignGuestToChair(guestId: string, targetChairId: string): Promise<void> {
  const snap = requireSnapshot()
  await seatGuestAtChairForDenah({ chairs: snap.chairs, guests: snap.guests, tables: snap.tables }, guestId, targetChairId)
}

export async function assignGuestToChairSlot(guestId: string, targetChairId: string, slotIndex: number): Promise<void> {
  const snap = requireSnapshot()
  await seatGuestAtChairForDenah(
    { chairs: snap.chairs, guests: snap.guests, tables: snap.tables },
    guestId,
    targetChairId,
    slotIndex,
  )
}

/** Pindahkan satu dudukan / tukar kursi dengan tamu lain. */
export async function moveSingleGuestSeat(
  guestId: string,
  fromChairId: string,
  targetChairId: string,
  fromSlotIndex?: number,
): Promise<MoveChairResult> {
  const snap = requireSnapshot()
  const res = await relocateGuestToChair(
    { chairs: snap.chairs, guests: snap.guests, tables: snap.tables },
    guestId,
    fromChairId,
    targetChairId,
    fromSlotIndex,
  )
  return toMoveResult(res, targetChairId)
}

export async function moveOrSwapGuestChair(guestId: string, targetChairId: string): Promise<MoveChairResult> {
  const snap = requireSnapshot()
  const guest = snap.guests.find((g) => g.id === guestId)
  const ownChair = guest?.chairIds[0]
  if (!ownChair) {
    const res = await seatGuestAtChairForDenah(
      { chairs: snap.chairs, guests: snap.guests, tables: snap.tables },
      guestId,
      targetChairId,
    )
    return toMoveResult(res, targetChairId)
  }
  const res = await relocateGuestToChair(
    { chairs: snap.chairs, guests: snap.guests, tables: snap.tables },
    guestId,
    ownChair,
    targetChairId,
  )
  return toMoveResult(res, targetChairId)
}

function toMoveResult(
  res: { ok: boolean; message: string; code?: string },
  targetChairId: string,
): MoveChairResult {
  if (res.ok) return { status: 'placed', chairId: targetChairId }
  if (res.code === 'SEAT_SAME_GUEST') return { status: 'same_guest_overlap', occupiedBy: '' }
  return { status: 'occupied', occupiedBy: res.message }
}

/** Lepas seluruh kursi tamu (tombol "Kosongkan Kursi"). */
export async function releaseAllGuestChairs(guestId: string): Promise<void> {
  const snap = requireSnapshot()
  await unseatGuest({ chairs: snap.chairs, guests: snap.guests, tables: snap.tables }, guestId)
}

/** Tempatkan tamu ke kursi tanpa meja yang paling sesuai. */
export async function assignGuestToLooseChairs(guestId: string, roomId?: string | null): Promise<string[]> {
  const snap = requireSnapshot()
  const res = await seatGuestAtLooseChairs(
    { chairs: snap.chairs, guests: snap.guests, tables: snap.tables },
    guestId,
    roomId && roomId !== 'all' ? roomId : null,
  )
  return res.ok ? res.chairIds : []
}

export type { Guest, Room }
