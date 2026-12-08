/**
 * Satu-satunya pintu masuk data untuk UI: hook (useLiveQuery) dan fungsi tulis.
 * Semua mutasi memeriksa izin peran (assertPermission), menempelkan tenantId + eventId,
 * dan mencatat audit log pelaku perubahan.
 */
import { useLiveQuery } from 'dexie-react-hooks'
import { assertPermission, getCurrentActor } from '../lib/auth'
import { hashPinSync, isValidPinFormat, verifyPinSync } from '../lib/pinHash'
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
  DEFAULT_ADMIN_PIN,
  DEFAULT_CATEGORIES,
  DEFAULT_EVENT_ID,
  DEFAULT_REGISTRASI_PIN,
  DEFAULT_ROOM_ID,
  DEFAULT_ROOM_NAME,
  DEFAULT_TENANT_ID,
  DEFAULT_USHER_PIN,
  DEFAULT_WEDDING_NAME,
} from './db'
import { DEMO_FLOOR_BLOCKS, DEMO_GUESTS, DEMO_RUNDOWN_ITEMS, DEMO_TABLES, DEMO_WEDDING_NAME } from './demo'
import {
  canonicalizeChairGeometry,
  computeAroundTablePlacements,
  computeLooseChairPlacements,
  computeSmartTableLayout,
  defaultTableDimensions,
  DEFAULT_CHAIR_SIZE,
  ensureUnclippedBlockSize,
  matchFacilityPreset,
  normalizeAngle,
  rotateChildChairWithTable,
  sofaDimensionsForSeats,
} from './geometry'
import type {
  Arrival,
  AttendanceStatus,
  AuditLogEntry,
  AutoLayoutPreset,
  Chair,
  ChairKind,
  FloorBlock,
  FloorBlockKind,
  FloorElementType,
  FloorRoom,
  Guest,
  GuestChangeRequest,
  GuestInput,
  GuestTier,
  RundownInput,
  RundownItem,
  RundownRoleTarget,
  RundownStatus,
  SeatTable,
  SeatedState,
  StaffMember,
  StaffRole,
  TableShape,
  Wedding,
} from './types'

export type {
  Arrival,
  AttendanceStatus,
  AuditLogEntry,
  AutoLayoutPreset,
  Chair,
  ChairKind,
  FloorBlock,
  FloorBlockKind,
  FloorElementType,
  FloorRoom,
  Geometry,
  Guest,
  GuestChangeRequest,
  GuestInput,
  GuestTier,
  RundownInput,
  RundownItem,
  RundownRoleTarget,
  RundownStatus,
  SeatTable,
  SeatedState,
  StaffMember,
  StaffRole,
  TableShape,
  Wedding,
} from './types'
export {
  initDatabase,
  DEFAULT_ADMIN_PIN,
  DEFAULT_CATEGORIES,
  DEFAULT_EVENT_ID,
  DEFAULT_REGISTRASI_PIN,
  DEFAULT_ROOM_ID,
  DEFAULT_ROOM_NAME,
  DEFAULT_TENANT_ID,
  DEFAULT_USHER_PIN,
  DEFAULT_WEDDING_NAME,
}

export const FLOOR_SNAP = 8
export const snapToGrid = (v: number) => Math.round(v / FLOOR_SNAP) * FLOOR_SNAP

/** Hitung slot grid rapi bebas tumpang tindih untuk indeks meja ke-i (4 kolom). */
export function gridPositionForIndex(index: number): { x: number; y: number } {
  const cols = 4
  const startX = 104
  const startY = 208
  const gapX = 256
  const gapY = 240
  return {
    x: startX + (index % cols) * gapX,
    y: startY + Math.floor(index / cols) * gapY,
  }
}

function findFreeTableSlot(existingTables: SeatTable[], existingBlocks: FloorBlock[] = []): { x: number; y: number } {
  const boxes = [
    ...existingTables.map((t) => ({ x: t.x - 40, y: t.y - 40, w: t.width + 80, h: t.height + 80 })),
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

async function getScopeIds(): Promise<{ tenantId: string; eventId: string; trackingOn: boolean }> {
  const w = await db.wedding.get(WEDDING_ID)
  return {
    tenantId: w?.tenantId || DEFAULT_TENANT_ID,
    eventId: w?.eventId || DEFAULT_EVENT_ID,
    trackingOn: Boolean(w?.seatedTrackingEnabled),
  }
}

async function writeAudit(params: {
  action: string
  targetType: AuditLogEntry['targetType']
  targetId?: string
  summary: string
  tenantId?: string
  eventId?: string
  t?: string
}): Promise<void> {
  const actor = getCurrentActor()
  const t = params.t ?? nowIso()
  const tenantId = params.tenantId ?? DEFAULT_TENANT_ID
  const eventId = params.eventId ?? DEFAULT_EVENT_ID
  await db.auditLogs.add({
    id: newId(),
    tenantId,
    eventId,
    actorId: actor.actorId,
    actorName: actor.actorName,
    actorRole: actor.actorRole,
    action: params.action,
    targetType: params.targetType,
    targetId: params.targetId,
    summary: params.summary,
    createdAt: t,
    updatedAt: t,
  })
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

export function useChairs(): Chair[] {
  return useLiveQuery(
    async () => (await db.chairs.toArray()).sort((a, b) => a.label.localeCompare(b.label, 'id', { numeric: true })),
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

export function useRooms(): FloorRoom[] {
  return useLiveQuery(
    async () =>
      (await db.rooms.toArray()).sort((a, b) =>
        a.order !== b.order ? a.order - b.order : a.createdAt.localeCompare(b.createdAt),
      ),
    [],
    [],
  )
}

export function useStaff(): StaffMember[] {
  return useLiveQuery(
    async () => (await db.staff.toArray()).sort((a, b) => a.name.localeCompare(b.name, 'id')),
    [],
    [],
  )
}

export function useChangeRequests(): GuestChangeRequest[] {
  return useLiveQuery(
    async () => (await db.changeRequests.toArray()).sort((a, b) => b.requestedAt.localeCompare(a.requestedAt)),
    [],
    [],
  )
}

export function sortRundownItems(items: RundownItem[]): RundownItem[] {
  return [...items].sort((a, b) => {
    const timeCmp = a.startTime.localeCompare(b.startTime)
    if (timeCmp !== 0) return timeCmp
    if (a.order !== b.order) return a.order - b.order
    return a.createdAt.localeCompare(b.createdAt)
  })
}

export function useRundownItems(): RundownItem[] {
  return useLiveQuery(async () => sortRundownItems(await db.rundownItems.toArray()), [], [])
}

export function useAuditLogs(limit = 150): AuditLogEntry[] {
  return useLiveQuery(
    async () =>
      (await db.auditLogs.toArray())
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .slice(0, limit),
    [limit],
    [],
  )
}

/* ----------------------------- Pernikahan ------------------------------ */

export async function updateWedding(
  patch: Partial<Pick<Wedding, 'name' | 'date' | 'seatedTrackingEnabled'>>,
): Promise<void> {
  if (patch.seatedTrackingEnabled !== undefined && Object.keys(patch).length === 1) {
    assertPermission('seated_tracking')
  }
  const { tenantId, eventId } = await getScopeIds()
  const t = nowIso()
  await db.transaction('rw', [db.wedding, db.auditLogs], async () => {
    await db.wedding.update(WEDDING_ID, { ...patch, updatedAt: t })
    await writeAudit({
      action: 'update_wedding',
      targetType: 'wedding',
      targetId: WEDDING_ID,
      summary:
        patch.seatedTrackingEnabled !== undefined
          ? `Pelacakan duduk: ${patch.seatedTrackingEnabled ? 'Aktif' : 'Nonaktif'}`
          : `Memperbarui data acara`,
      tenantId,
      eventId,
      t,
    })
  })
}

export async function setSeatedTrackingEnabled(enabled: boolean): Promise<void> {
  assertPermission('seated_tracking', 'Hanya Usher atau Admin EO yang dapat mengubah pelacakan duduk.')
  await updateWedding({ seatedTrackingEnabled: enabled })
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

export async function deleteCategory(name: string): Promise<void> {
  await db.transaction('rw', [db.wedding, db.guests], async () => {
    await setCategories((l) => l.filter((c) => c !== name))
    await db.guests.filter((g) => g.category === name).modify({ category: undefined, updatedAt: nowIso() })
  })
}

/* -------------------------- Staf & PIN (Admin EO) -------------------------- */

export async function addStaffMember(input: { name: string; role: StaffRole; pin: string }): Promise<string> {
  assertPermission('manage_staff', 'Hanya Admin EO (/admin) yang dapat mengelola staf.')
  const name = clean(input.name)
  if (!name) throw new Error('Nama staf wajib diisi.')
  if (!isValidPinFormat(input.pin)) throw new Error('PIN harus terdiri dari 4 sampai 6 angka.')

  const w = await db.wedding.get(WEDDING_ID)
  const tenantId = w?.tenantId || DEFAULT_TENANT_ID
  const eventId = w?.eventId || DEFAULT_EVENT_ID

  if (w?.adminPinHash && verifyPinSync(input.pin, w.adminPinHash, eventId)) {
    throw new Error('PIN tidak boleh sama dengan PIN Admin EO.')
  }

  const allStaff = await db.staff.toArray()
  const pinHash = hashPinSync(input.pin, eventId)
  if (allStaff.some((s) => s.active && s.pinHash === pinHash)) {
    throw new Error('PIN tersebut sudah dipakai staf lain di acara ini. Setiap staf harus memakai PIN unik.')
  }

  const id = newId()
  const t = nowIso()
  await db.transaction('rw', [db.staff, db.auditLogs], async () => {
    await db.staff.add({
      id,
      tenantId,
      eventId,
      name,
      role: input.role,
      pinHash,
      active: true,
      createdAt: t,
      updatedAt: t,
    })
    await writeAudit({
      action: 'add_staff',
      targetType: 'staff',
      targetId: id,
      summary: `Menambah staf ${name} (${input.role === 'usher' ? 'Usher' : 'Meja Registrasi'})`,
      tenantId,
      eventId,
      t,
    })
  })
  return id
}

export async function resetStaffPin(staffId: string, newPin: string): Promise<void> {
  assertPermission('manage_staff', 'Hanya Admin EO (/admin) yang dapat mereset PIN staf.')
  if (!isValidPinFormat(newPin)) throw new Error('PIN baru harus terdiri dari 4 sampai 6 angka.')
  const w = await db.wedding.get(WEDDING_ID)
  const tenantId = w?.tenantId || DEFAULT_TENANT_ID
  const eventId = w?.eventId || DEFAULT_EVENT_ID

  if (w?.adminPinHash && verifyPinSync(newPin, w.adminPinHash, eventId)) {
    throw new Error('PIN staf tidak boleh sama dengan PIN Admin EO.')
  }

  const allStaff = await db.staff.toArray()
  const pinHash = hashPinSync(newPin, eventId)
  if (allStaff.some((s) => s.id !== staffId && s.active && s.pinHash === pinHash)) {
    throw new Error('PIN tersebut sudah dipakai staf lain. Gunakan PIN unik.')
  }
  const target = allStaff.find((s) => s.id === staffId)
  if (!target) throw new Error('Staf tidak ditemukan.')

  const t = nowIso()
  await db.transaction('rw', [db.staff, db.auditLogs], async () => {
    await db.staff.update(staffId, { pinHash, updatedAt: t })
    await writeAudit({
      action: 'reset_staff_pin',
      targetType: 'staff',
      targetId: staffId,
      summary: `Mereset PIN staf ${target.name}`,
      tenantId,
      eventId,
      t,
    })
  })
}

export async function updateStaffMember(
  staffId: string,
  patch: Partial<Pick<StaffMember, 'name' | 'role' | 'active'>>,
): Promise<void> {
  assertPermission('manage_staff', 'Hanya Admin EO (/admin) yang dapat mengubah staf.')
  const { tenantId, eventId } = await getScopeIds()
  const target = await db.staff.get(staffId)
  if (!target) return
  const t = nowIso()
  const next: Partial<StaffMember> = { updatedAt: t }
  if (patch.name !== undefined) next.name = clean(patch.name) || target.name
  if (patch.role !== undefined) next.role = patch.role
  if (patch.active !== undefined) next.active = patch.active

  await db.transaction('rw', [db.staff, db.auditLogs], async () => {
    await db.staff.update(staffId, next)
    await writeAudit({
      action: 'update_staff',
      targetType: 'staff',
      targetId: staffId,
      summary: `Memperbarui staf ${next.name ?? target.name}`,
      tenantId,
      eventId,
      t,
    })
  })
}

export async function removeStaffMember(staffId: string): Promise<void> {
  assertPermission('manage_staff', 'Hanya Admin EO (/admin) yang dapat menghapus staf.')
  const { tenantId, eventId } = await getScopeIds()
  const target = await db.staff.get(staffId)
  if (!target) return
  const t = nowIso()
  await db.transaction('rw', [db.staff, db.auditLogs], async () => {
    await db.staff.delete(staffId)
    await writeAudit({
      action: 'remove_staff',
      targetType: 'staff',
      targetId: staffId,
      summary: `Menghapus staf ${target.name}`,
      tenantId,
      eventId,
      t,
    })
  })
}

export async function changeAdminPin(newPin: string): Promise<void> {
  assertPermission('manage_staff', 'Hanya Admin EO (/admin) yang dapat mengubah PIN Admin.')
  if (!isValidPinFormat(newPin)) throw new Error('PIN Admin harus 4 sampai 6 angka.')
  const { tenantId, eventId } = await getScopeIds()
  const pinHash = hashPinSync(newPin, eventId)
  const allStaff = await db.staff.toArray()
  if (allStaff.some((s) => s.active && s.pinHash === pinHash)) {
    throw new Error('PIN Admin tidak boleh sama dengan PIN staf.')
  }
  const t = nowIso()
  await db.transaction('rw', [db.wedding, db.auditLogs], async () => {
    await db.wedding.update(WEDDING_ID, { adminPinHash: pinHash, updatedAt: t })
    await writeAudit({
      action: 'change_admin_pin',
      targetType: 'wedding',
      targetId: WEDDING_ID,
      summary: 'Mengubah PIN Admin EO',
      tenantId,
      eventId,
      t,
    })
  })
}

/* -------------------------------- Tamu --------------------------------- */

function resolveTier(input: { tier?: GuestTier; isVip?: boolean }): GuestTier {
  if (input.tier === 'VIP' || input.tier === 'Reguler' || input.tier === 'Umum') return input.tier
  return input.isVip ? 'VIP' : 'Reguler'
}

function normalizeGuest(input: GuestInput) {
  const tier = resolveTier(input)
  return {
    title: input.title?.trim() || undefined,
    name: clean(input.name),
    peopleInvited: Math.max(1, Math.round(input.peopleInvited) || 1),
    tier,
    category: input.category?.trim() || undefined,
    tableId: input.tableId,
    areaId: input.areaId ?? null,
    isVip: tier === 'VIP',
    note: input.note.trim(),
  }
}

/** Alokasikan kursi di sebuah meja untuk seorang tamu (dipakai di transaksi tulis). */
async function syncGuestChairsForTableTx(params: {
  guestId: string
  peopleCount: number
  targetTableId: string | null
  explicitChairIds?: string[]
  autoDuduk: boolean
  t: string
}): Promise<{ chairIds: string[]; resolvedTableId: string | null }> {
  const { guestId, peopleCount, targetTableId, explicitChairIds, autoDuduk, t } = params

  // Lepas kursi lama milik tamu ini terlebih dahulu
  const currentMine = await db.chairs.where('guestId').equals(guestId).toArray()
  for (const ch of currentMine) {
    await db.chairs.update(ch.id, {
      guestId: null,
      seatedState: 'untracked',
      seatedUpdatedAt: undefined,
      updatedAt: t,
    })
  }

  if (explicitChairIds && explicitChairIds.length > 0) {
    const chairs = (await db.chairs.bulkGet(explicitChairIds)).filter((x): x is Chair => Boolean(x))
    const pickedIds: string[] = []
    for (const ch of chairs) {
      // Lepas dari tamu sebelumnya bila kursi tadinya ditempati (mis. kursi merah yang dialihkan)
      if (ch.guestId && ch.guestId !== guestId) {
        const prevGuest = await db.guests.get(ch.guestId)
        if (prevGuest) {
          const nextIds = prevGuest.chairIds.filter((id) => id !== ch.id)
          let nextTableId = prevGuest.tableId
          if (nextIds.length === 0) nextTableId = null
          await db.guests.update(prevGuest.id, { chairIds: nextIds, tableId: nextTableId, updatedAt: t })
        }
      }
      await db.chairs.update(ch.id, {
        guestId,
        ...(autoDuduk ? { seatedState: 'duduk' as const, seatedUpdatedAt: t } : {}),
        updatedAt: t,
      })
      pickedIds.push(ch.id)
    }
    const firstTableId = chairs[0]?.tableId ?? targetTableId
    return { chairIds: pickedIds, resolvedTableId: firstTableId ?? null }
  }

  if (!targetTableId) {
    return { chairIds: [], resolvedTableId: null }
  }

  const tableChairs = (await db.chairs.where('tableId').equals(targetTableId).toArray()).sort((a, b) =>
    a.label.localeCompare(b.label, 'id', { numeric: true }),
  )
  const free = tableChairs.filter((c) => c.guestId === null || c.guestId === guestId)
  const picked: Chair[] = []
  let seatsAcc = 0
  for (const ch of free) {
    if (seatsAcc >= peopleCount) break
    picked.push(ch)
    seatsAcc += Math.max(1, ch.seatCount || 1)
  }

  for (const ch of picked) {
    await db.chairs.update(ch.id, {
      guestId,
      ...(autoDuduk ? { seatedState: 'duduk' as const, seatedUpdatedAt: t } : {}),
      updatedAt: t,
    })
  }

  return { chairIds: picked.map((c) => c.id), resolvedTableId: targetTableId }
}

export async function saveGuest(input: GuestInput, id?: string): Promise<string> {
  assertPermission('edit_guests')
  const actor = getCurrentActor()
  // Meja Registrasi tidak boleh mengubah kursi/meja
  const canSeat = actor.actorRole === 'usher' || actor.actorRole === 'admin'
  const data = normalizeGuest(input)
  const { tenantId, eventId, trackingOn } = await getScopeIds()
  const t = nowIso()
  const gid = id ?? newId()

  await db.transaction('rw', [db.wedding, db.guests, db.chairs, db.auditLogs], async () => {
    const existing = id ? await db.guests.get(id) : undefined
    let chairIds = existing?.chairIds ?? []
    let tableId = existing?.tableId ?? null

    if (canSeat) {
      const tableChanged = !existing || existing.tableId !== data.tableId || input.chairIds !== undefined
      const countChanged = existing && existing.peopleInvited !== data.peopleInvited && data.tableId !== null
      if (tableChanged || countChanged) {
        const res = await syncGuestChairsForTableTx({
          guestId: gid,
          peopleCount: data.peopleInvited,
          targetTableId: data.tableId,
          explicitChairIds: input.chairIds,
          autoDuduk: trackingOn && actor.actorRole === 'usher' && Boolean(data.tableId || input.chairIds?.length),
          t,
        })
        chairIds = res.chairIds
        tableId = res.resolvedTableId
      }
    }

    if (id && existing) {
      await db.guests.update(id, {
        ...data,
        chairIds,
        tableId,
        updatedAt: t,
      })
    } else {
      await db.guests.add({
        ...data,
        id: gid,
        tenantId,
        eventId,
        chairIds,
        tableId,
        attendanceStatus: 'belum_hadir',
        isWalkIn: false,
        createdAt: t,
        updatedAt: t,
      })
    }
    if (data.category) await addCategory(data.category)
    await writeAudit({
      action: id ? 'update_guest' : 'add_guest',
      targetType: 'guest',
      targetId: gid,
      summary: `${id ? 'Mengubah' : 'Menambah'} tamu ${data.name} (${data.tier})`,
      tenantId,
      eventId,
      t,
    })
  })
  return gid
}

export async function deleteGuest(id: string): Promise<void> {
  assertPermission('edit_guests')
  const { tenantId, eventId } = await getScopeIds()
  const t = nowIso()
  await db.transaction('rw', [db.guests, db.arrivals, db.chairs, db.auditLogs], async () => {
    const g = await db.guests.get(id)
    const chairs = await db.chairs.where('guestId').equals(id).toArray()
    for (const ch of chairs) {
      await db.chairs.update(ch.id, { guestId: null, seatedState: 'untracked', seatedUpdatedAt: undefined, updatedAt: t })
    }
    await db.guests.delete(id)
    await db.arrivals.where('guestId').equals(id).delete()
    if (g) {
      await writeAudit({
        action: 'delete_guest',
        targetType: 'guest',
        targetId: id,
        summary: `Menghapus tamu ${g.name}`,
        tenantId,
        eventId,
        t,
      })
    }
  })
}

export interface ImportRow extends GuestInput {
  tableName?: string
}

export async function importGuests(rows: ImportRow[]): Promise<{ added: number; tablesCreated: number }> {
  assertPermission('edit_guests')
  const actor = getCurrentActor()
  const canCreateTables = actor.actorRole === 'usher' || actor.actorRole === 'admin'
  let tablesCreated = 0
  const t = nowIso()
  const { tenantId, eventId } = await getScopeIds()

  await db.transaction(
    'rw',
    [db.wedding, db.guests, db.seatTables, db.chairs, db.floorBlocks, db.rundownItems, db.auditLogs],
    async () => {
    const tables = await db.seatTables.toArray()
    const blocks = await db.floorBlocks.toArray()
    const byName = new Map(tables.map((x) => [x.name.toLowerCase(), x.id]))
    const freeChairsByTable = new Map<string, Chair[]>()
    for (const tb of tables) {
      const chs = (await db.chairs.where('tableId').equals(tb.id).toArray()).filter((c) => !c.guestId)
      freeChairsByTable.set(tb.id, chs)
    }

    const cats = new Set<string>()
    const out: Guest[] = []

    for (const r of rows) {
      let tableId: string | null = null
      const tn = canCreateTables && r.tableName ? clean(r.tableName) : ''
      if (tn) {
        let tid = byName.get(tn.toLowerCase())
        if (!tid) {
          tid = newId()
          const pos = findFreeTableSlot(tables, blocks)
          const dims = defaultTableDimensions('round')
          const created: SeatTable = {
            id: tid,
            tenantId,
            eventId,
            name: tn,
            capacity: 10,
            shape: 'round',
            x: pos.x,
            y: pos.y,
            width: dims.width,
            height: dims.height,
            rotation: 0,
            createdAt: t,
            updatedAt: t,
          }
          await db.seatTables.add(created)
          const placements = computeAroundTablePlacements({
            tableX: created.x,
            tableY: created.y,
            tableWidth: created.width,
            tableHeight: created.height,
            tableRotation: 0,
            shape: 'round',
            count: 10,
          })
          const createdChairs: Chair[] = placements.map((pl, idx) => ({
            id: newId(),
            tenantId,
            eventId,
            label: `${tn}-${idx + 1}`,
            kind: 'single',
            seatCount: 1,
            tableId: tid!,
            guestId: null,
            seatedState: 'untracked',
            ...pl,
            createdAt: t,
            updatedAt: t,
          }))
          await db.chairs.bulkAdd(createdChairs)
          freeChairsByTable.set(tid, [...createdChairs])
          tables.push(created)
          byName.set(tn.toLowerCase(), tid)
          tablesCreated++
        }
        tableId = tid
      }

      const d = normalizeGuest({ ...r, tableId })
      if (d.category) cats.add(d.category)
      const gid = newId()
      const chairIds: string[] = []
      if (tableId) {
        const pool = freeChairsByTable.get(tableId) ?? []
        const picked = pool.splice(0, d.peopleInvited)
        for (const ch of picked) {
          chairIds.push(ch.id)
          await db.chairs.update(ch.id, { guestId: gid, updatedAt: t })
        }
      }

      out.push({
        ...d,
        id: gid,
        tenantId,
        eventId,
        chairIds,
        tableId,
        attendanceStatus: 'belum_hadir',
        isWalkIn: false,
        createdAt: t,
        updatedAt: t,
      })
    }

    await db.guests.bulkAdd(out)
    for (const c of cats) await addCategory(c)
    await writeAudit({
      action: 'import_csv',
      targetType: 'guest',
      summary: `Impor CSV ${rows.length} tamu (${tablesCreated} meja baru)`,
      tenantId,
      eventId,
      t,
    })
  })
  return { added: rows.length, tablesCreated }
}

/** Menempatkan tamu ke sebuah meja (mengalokasikan kursi kosong di meja tsb) atau melepasnya (null). */
export async function assignGuest(guestId: string, tableId: string | null): Promise<void> {
  assertPermission('manage_seating', 'Meja Registrasi tidak diizinkan mengatur penempatan meja/kursi.')
  const { tenantId, eventId, trackingOn } = await getScopeIds()
  const t = nowIso()
  await db.transaction('rw', [db.guests, db.chairs, db.seatTables, db.auditLogs], async () => {
    const guest = await db.guests.get(guestId)
    if (!guest) return
    const res = await syncGuestChairsForTableTx({
      guestId,
      peopleCount: guest.peopleInvited,
      targetTableId: tableId,
      autoDuduk: trackingOn && Boolean(tableId),
      t,
    })
    await db.guests.update(guestId, { chairIds: res.chairIds, tableId: res.resolvedTableId, updatedAt: t })
    const tb = tableId ? await db.seatTables.get(tableId) : undefined
    await writeAudit({
      action: tableId ? 'assign_guest_table' : 'unassign_guest',
      targetType: 'guest',
      targetId: guestId,
      summary: tableId ? `Menempatkan ${guest.name} ke ${tb?.name ?? 'meja'}` : `Melepas kursi ${guest.name}`,
      tenantId,
      eventId,
      t,
    })
  })
}

/**
 * Memulihkan penempatan kursi tamu persis seperti sebelumnya (mendukung Undo untuk kursi tanpa meja maupun meja).
 */
export async function restoreGuestChairs(
  guestId: string,
  chairIds: string[],
  tableId: string | null,
): Promise<void> {
  assertPermission('manage_seating', 'Meja Registrasi tidak diizinkan mengatur penempatan meja/kursi.')
  if (chairIds.length === 0) {
    await assignGuest(guestId, tableId)
    return
  }
  const { tenantId, eventId, trackingOn } = await getScopeIds()
  const t = nowIso()
  await db.transaction('rw', [db.guests, db.chairs, db.auditLogs], async () => {
    const guest = await db.guests.get(guestId)
    if (!guest) return
    const existing = (await db.chairs.bulkGet(chairIds)).filter(
      (c): c is Chair => Boolean(c && (!c.guestId || c.guestId === guestId)),
    )
    if (existing.length === 0) {
      await db.guests.update(guestId, { chairIds: [], tableId: null, updatedAt: t })
      return
    }
    const res = await syncGuestChairsForTableTx({
      guestId,
      peopleCount: guest.peopleInvited,
      targetTableId: existing[0].tableId ?? tableId,
      explicitChairIds: existing.map((c) => c.id),
      autoDuduk: trackingOn,
      t,
    })
    await db.guests.update(guestId, {
      chairIds: res.chairIds,
      tableId: res.resolvedTableId,
      updatedAt: t,
    })
    await writeAudit({
      action: 'restore_guest_chairs',
      targetType: 'guest',
      targetId: guestId,
      summary: `Memulihkan ${res.chairIds.length} kursi untuk ${guest.name}`,
      tenantId,
      eventId,
      t,
    })
  })
}

/**
 * Menempatkan tamu secara pintar ke kursi mandiri tanpa meja (`tableId === null`):
 * - Mengutamakan 1 kursi panjang/tunggal yang cukup menampung seluruh rombongan dengan sisa terkecil.
 * - Jika perlu lebih dari 1 kursi, memilih kursi kosong berdekatan di ruangan yang sama.
 */
export async function assignGuestToLooseChairs(
  guestId: string,
  preferredRoomId?: string,
): Promise<string[]> {
  assertPermission('manage_seating', 'Meja Registrasi tidak diizinkan mengatur penempatan meja/kursi.')
  const { tenantId, eventId, trackingOn } = await getScopeIds()
  const t = nowIso()
  let assignedIds: string[] = []

  await db.transaction('rw', [db.guests, db.chairs, db.auditLogs], async () => {
    const guest = await db.guests.get(guestId)
    if (!guest) return

    const allFreeLoose = (await db.chairs.toArray()).filter(
      (c) => !c.tableId && (c.guestId === null || c.guestId === guestId),
    )
    const pool =
      preferredRoomId && preferredRoomId !== 'all'
        ? allFreeLoose.filter((c) => (c.roomId || DEFAULT_ROOM_ID) === preferredRoomId)
        : allFreeLoose

    if (pool.length === 0) return

    const needed = Math.max(1, guest.peopleInvited)

    // 1. Cari 1 kursi/sofa tunggal yang muat seluruh rombongan dengan pemborosan kursi paling kecil
    const singleFit = pool
      .filter((c) => Math.max(1, c.seatCount || 1) >= needed)
      .sort((a, b) => {
        const diff = Math.max(1, a.seatCount || 1) - Math.max(1, b.seatCount || 1)
        return diff !== 0 ? diff : a.label.localeCompare(b.label, 'id', { numeric: true })
      })

    let chosen: Chair[] = []
    if (singleFit.length > 0) {
      chosen = [singleFit[0]]
    } else {
      // 2. Kelompokkan per ruangan & pilih ruangan dengan kapasitas bebas terbaik, lalu ambil kursi berdekatan
      const byRoom = new Map<string, Chair[]>()
      for (const ch of pool) {
        const rid = ch.roomId || DEFAULT_ROOM_ID
        const arr = byRoom.get(rid)
        if (arr) arr.push(ch)
        else byRoom.set(rid, [ch])
      }
      const roomLists = Array.from(byRoom.values()).sort((a, b) => {
        const capA = a.reduce((s, c) => s + Math.max(1, c.seatCount || 1), 0)
        const capB = b.reduce((s, c) => s + Math.max(1, c.seatCount || 1), 0)
        const fitA = capA >= needed ? 0 : 1
        const fitB = capB >= needed ? 0 : 1
        if (fitA !== fitB) return fitA - fitB
        return capB - capA
      })

      const candidates = [...roomLists[0]].sort((a, b) =>
        a.label.localeCompare(b.label, 'id', { numeric: true }),
      )
      const first = candidates.shift()
      if (first) {
        chosen.push(first)
        let acc = Math.max(1, first.seatCount || 1)
        let anchorX = first.x + first.width / 2
        let anchorY = first.y + first.height / 2
        while (acc < needed && candidates.length > 0) {
          let bestIdx = 0
          let bestDist = Infinity
          for (let i = 0; i < candidates.length; i++) {
            const c = candidates[i]
            const d = Math.hypot(c.x + c.width / 2 - anchorX, c.y + c.height / 2 - anchorY)
            if (d < bestDist) {
              bestDist = d
              bestIdx = i
            }
          }
          const next = candidates.splice(bestIdx, 1)[0]
          chosen.push(next)
          acc += Math.max(1, next.seatCount || 1)
          anchorX = next.x + next.width / 2
          anchorY = next.y + next.height / 2
        }
      }
    }

    if (chosen.length === 0) return

    const res = await syncGuestChairsForTableTx({
      guestId,
      peopleCount: guest.peopleInvited,
      targetTableId: null,
      explicitChairIds: chosen.map((c) => c.id),
      autoDuduk: trackingOn,
      t,
    })

    await db.guests.update(guestId, {
      chairIds: res.chairIds,
      tableId: null,
      updatedAt: t,
    })
    assignedIds = res.chairIds

    await writeAudit({
      action: 'assign_guest_loose_chairs',
      targetType: 'guest',
      targetId: guestId,
      summary: `Menempatkan ${guest.name} ke kursi tanpa meja (${chosen.map((c) => c.label).join(', ')})`,
      tenantId,
      eventId,
      t,
    })
  })

  return assignedIds
}

/**
 * Menempatkan tamu ke satu kursi spesifik (dan kursi kosong terdekat di meja yang sama bila >1 orang).
 * Jika kursi target adalah kursi MERAH (tidak hadir), kursi itu otomatis dialihkan dari pemilik lama,
 * dan bila pelacakan duduk aktif (atau kursi tadinya merah & pelacakan aktif), status duduk otomatis "duduk".
 */
export async function assignGuestToChair(guestId: string, targetChairId: string): Promise<void> {
  assertPermission('manage_seating', 'Hanya Usher yang dapat menempatkan tamu ke kursi.')
  const { tenantId, eventId, trackingOn } = await getScopeIds()
  const t = nowIso()

  await db.transaction('rw', [db.guests, db.chairs, db.auditLogs], async () => {
    const [guest, chair] = await Promise.all([db.guests.get(guestId), db.chairs.get(targetChairId)])
    if (!guest || !chair) return

    // Periksa apakah kursi saat ini ditempati oleh tamu "tidak_hadir" (kursi merah) atau kosong
    let wasRedSeat = false
    if (chair.guestId && chair.guestId !== guestId) {
      const prevOwner = await db.guests.get(chair.guestId)
      if (prevOwner && prevOwner.attendanceStatus !== 'tidak_hadir') {
        throw new Error(`Kursi ${chair.label} sudah ditempati oleh ${prevOwner.name}.`)
      }
      wasRedSeat = prevOwner?.attendanceStatus === 'tidak_hadir'
    }

    // Kumpulkan kursi tambahan bila rombongan > seatCount kursi ini
    const chosenIds = [chair.id]
    let seatsCovered = Math.max(1, chair.seatCount || 1)
    if (seatsCovered < guest.peopleInvited && chair.tableId) {
      const siblings = (await db.chairs.where('tableId').equals(chair.tableId).toArray())
        .filter((c) => c.id !== chair.id && (c.guestId === null || c.guestId === guestId))
        .sort((a, b) => a.label.localeCompare(b.label, 'id', { numeric: true }))
      for (const s of siblings) {
        if (seatsCovered >= guest.peopleInvited) break
        chosenIds.push(s.id)
        seatsCovered += Math.max(1, s.seatCount || 1)
      }
    }

    const shouldAutoDuduk = trackingOn || wasRedSeat
    const res = await syncGuestChairsForTableTx({
      guestId,
      peopleCount: guest.peopleInvited,
      targetTableId: chair.tableId,
      explicitChairIds: chosenIds,
      autoDuduk: shouldAutoDuduk && trackingOn,
      t,
    })

    // Bila wasRedSeat dan trackingOn aktif sudah ditangani; bila tracking aktif ataupun sesuai aturan
    // "Auto-duduk when usher assigns a guest or drops a walk-in on a red seat":
    if (trackingOn || wasRedSeat) {
      for (const cid of res.chairIds) {
        await db.chairs.update(cid, { seatedState: 'duduk', seatedUpdatedAt: t, updatedAt: t })
      }
    }

    await db.guests.update(guestId, {
      chairIds: res.chairIds,
      tableId: res.resolvedTableId,
      updatedAt: t,
    })
    await writeAudit({
      action: wasRedSeat ? 'reassign_red_chair' : 'assign_guest_chair',
      targetType: 'chair',
      targetId: chair.id,
      summary: `${wasRedSeat ? 'Mengalihkan kursi merah' : 'Menempatkan'} ${guest.name} ke kursi ${chair.label}`,
      tenantId,
      eventId,
      t,
    })
  })
}

export type MoveChairResult =
  | { status: 'placed'; chairId: string }
  | { status: 'reassigned_red'; chairId: string }
  | { status: 'placed_table'; tableId: string }
  | { status: 'swapped'; chairId: string; swappedWith: string }
  | { status: 'occupied'; occupiedBy: string }

/**
 * Penempatan & pemindahan kursi pintar (mendukung kursi kosong, kursi merah, pindah kursi, maupun tukar kursi antar tamu).
 */
export async function moveOrSwapGuestChair(guestId: string, targetChairId: string): Promise<MoveChairResult> {
  assertPermission('manage_seating', 'Hanya Usher yang dapat memindahkan kursi tamu.')
  const [guest, chair] = await Promise.all([db.guests.get(guestId), db.chairs.get(targetChairId)])
  if (!guest || !chair) return { status: 'placed', chairId: targetChairId }

  if (!chair.guestId || chair.guestId === guestId) {
    await assignGuestToChair(guestId, targetChairId)
    return { status: 'placed', chairId: targetChairId }
  }

  const prevOwner = await db.guests.get(chair.guestId)
  if (!prevOwner || prevOwner.attendanceStatus === 'tidak_hadir') {
    await assignGuestToChair(guestId, targetChairId)
    return { status: 'reassigned_red', chairId: targetChairId }
  }

  // Bila tamu asal SUDAH punya kursi -> Tukar kursi secara atomik dengan pemilik kursi target
  if (guest.chairIds.length > 0) {
    const { tenantId, eventId, trackingOn } = await getScopeIds()
    const t = nowIso()
    await db.transaction('rw', [db.guests, db.chairs, db.auditLogs], async () => {
      const gFresh = await db.guests.get(guestId)
      const oFresh = await db.guests.get(prevOwner.id)
      if (!gFresh || !oFresh) return

      const gOldChairs = [...gFresh.chairIds]
      const gOldTable = gFresh.tableId
      const oOldChairs = [...oFresh.chairIds]
      const oOldTable = oFresh.tableId

      for (const cid of gOldChairs) {
        await db.chairs.update(cid, {
          guestId: oFresh.id,
          ...(trackingOn ? { seatedUpdatedAt: t } : {}),
          updatedAt: t,
        })
      }
      for (const cid of oOldChairs) {
        await db.chairs.update(cid, {
          guestId: gFresh.id,
          ...(trackingOn ? { seatedUpdatedAt: t } : {}),
          updatedAt: t,
        })
      }

      await db.guests.update(gFresh.id, { chairIds: oOldChairs, tableId: oOldTable, updatedAt: t })
      await db.guests.update(oFresh.id, { chairIds: gOldChairs, tableId: gOldTable, updatedAt: t })

      await writeAudit({
        action: 'swap_guest_chairs',
        targetType: 'chair',
        targetId: targetChairId,
        summary: `Menukar kursi ${gFresh.name} dengan ${oFresh.name}`,
        tenantId,
        eventId,
        t,
      })
    })
    return { status: 'swapped', chairId: targetChairId, swappedWith: prevOwner.name }
  }

  // Bila tamu asal belum punya kursi tetapi meja dari kursi tersebut masih punya kursi kosong lain -> tempatkan di kursi kosong meja itu
  if (chair.tableId) {
    const siblings = await db.chairs.where('tableId').equals(chair.tableId).toArray()
    if (siblings.some((c) => !c.guestId)) {
      await assignGuest(guestId, chair.tableId)
      return { status: 'placed_table', tableId: chair.tableId }
    }
  }

  return { status: 'occupied', occupiedBy: prevOwner.name }
}

/**
 * Memindahkan HANYA 1 kursi spesifik (`fromChairId`) milik tamu rombongan (`guestId`, mis. Bpk. Hendri kursi 2/4)
 * ke kursi tujuan (`targetChairId`) tanpa mencabut kursi anggota rombongan lainnya.
 */
export async function moveSingleGuestSeat(
  guestId: string,
  fromChairId: string,
  targetChairId: string,
): Promise<MoveChairResult> {
  assertPermission('manage_seating', 'Hanya Usher yang dapat memindahkan kursi tamu.')
  if (fromChairId === targetChairId) return { status: 'placed', chairId: targetChairId }

  const [guest, fromChair, toChair] = await Promise.all([
    db.guests.get(guestId),
    db.chairs.get(fromChairId),
    db.chairs.get(targetChairId),
  ])
  if (!guest || !fromChair || !toChair) return { status: 'placed', chairId: targetChairId }

  // Bila tamu hanya punya <= 1 kursi, cukup gunakan moveOrSwapGuestChair biasa
  if (guest.chairIds.length <= 1) {
    return moveOrSwapGuestChair(guestId, targetChairId)
  }

  const { tenantId, eventId, trackingOn } = await getScopeIds()
  const t = nowIso()

  const prevOwner = toChair.guestId && toChair.guestId !== guestId ? await db.guests.get(toChair.guestId) : undefined
  const isRedTarget = Boolean(prevOwner && prevOwner.attendanceStatus === 'tidak_hadir')

  if (!toChair.guestId || toChair.guestId === guestId || isRedTarget) {
    await db.transaction('rw', [db.guests, db.chairs, db.auditLogs], async () => {
      const gFresh = await db.guests.get(guestId)
      if (!gFresh) return

      if (isRedTarget && prevOwner) {
        const remRed = prevOwner.chairIds.filter((cid) => cid !== toChair.id)
        await db.guests.update(prevOwner.id, {
          chairIds: remRed,
          tableId: remRed.length ? prevOwner.tableId : null,
          updatedAt: t,
        })
      }

      await db.chairs.update(fromChair.id, {
        guestId: null,
        seatedState: 'untracked',
        seatedUpdatedAt: undefined,
        updatedAt: t,
      })

      const carryState: SeatedState =
        isRedTarget || trackingOn
          ? fromChair.seatedState !== 'untracked'
            ? fromChair.seatedState
            : isRedTarget
              ? 'duduk'
              : 'untracked'
          : 'untracked'

      await db.chairs.update(toChair.id, {
        guestId,
        seatedState: carryState,
        seatedUpdatedAt: carryState !== 'untracked' ? t : undefined,
        updatedAt: t,
      })

      const nextChairIds = gFresh.chairIds.map((cid) => (cid === fromChair.id ? toChair.id : cid))
      const uniqueIds = Array.from(new Set(nextChairIds))
      const firstCh = await db.chairs.get(uniqueIds[0])
      await db.guests.update(guestId, {
        chairIds: uniqueIds,
        tableId: firstCh?.tableId ?? toChair.tableId ?? gFresh.tableId,
        updatedAt: t,
      })

      await writeAudit({
        action: 'move_single_guest_seat',
        targetType: 'chair',
        targetId: toChair.id,
        summary: `Memindahkan 1 kursi ${gFresh.name} (${fromChair.label} → ${toChair.label})`,
        tenantId,
        eventId,
        t,
      })
    })
    return isRedTarget ? { status: 'reassigned_red', chairId: toChair.id } : { status: 'placed', chairId: toChair.id }
  }

  // Tukar 1 kursi ini saja dengan 1 kursi milik tamu lain (`prevOwner`)
  if (prevOwner) {
    await db.transaction('rw', [db.guests, db.chairs, db.auditLogs], async () => {
      const gFresh = await db.guests.get(guestId)
      const oFresh = await db.guests.get(prevOwner.id)
      if (!gFresh || !oFresh) return

      await db.chairs.update(fromChair.id, {
        guestId: oFresh.id,
        seatedState: toChair.seatedState,
        seatedUpdatedAt: toChair.seatedUpdatedAt,
        updatedAt: t,
      })
      await db.chairs.update(toChair.id, {
        guestId: gFresh.id,
        seatedState: fromChair.seatedState,
        seatedUpdatedAt: fromChair.seatedUpdatedAt,
        updatedAt: t,
      })

      const gChairs = Array.from(new Set(gFresh.chairIds.map((cid) => (cid === fromChair.id ? toChair.id : cid))))
      const oChairs = Array.from(new Set(oFresh.chairIds.map((cid) => (cid === toChair.id ? fromChair.id : cid))))
      const gFirst = await db.chairs.get(gChairs[0])
      const oFirst = await db.chairs.get(oChairs[0])

      await db.guests.update(gFresh.id, { chairIds: gChairs, tableId: gFirst?.tableId ?? gFresh.tableId, updatedAt: t })
      await db.guests.update(oFresh.id, { chairIds: oChairs, tableId: oFirst?.tableId ?? oFresh.tableId, updatedAt: t })

      await writeAudit({
        action: 'swap_single_guest_seat',
        targetType: 'chair',
        targetId: toChair.id,
        summary: `Menukar 1 kursi ${gFresh.name} (${fromChair.label}) dengan ${oFresh.name} (${toChair.label})`,
        tenantId,
        eventId,
        t,
      })
    })
    return { status: 'swapped', chairId: toChair.id, swappedWith: prevOwner.name }
  }

  return { status: 'occupied', occupiedBy: 'Tamu lain' }
}

export async function releaseChair(chairId: string): Promise<void> {
  assertPermission('manage_seating', 'Hanya Usher yang dapat melepas kursi.')
  const { tenantId, eventId } = await getScopeIds()
  const t = nowIso()
  await db.transaction('rw', [db.chairs, db.guests, db.auditLogs], async () => {
    const ch = await db.chairs.get(chairId)
    if (!ch || !ch.guestId) return
    const prevGuest = await db.guests.get(ch.guestId)
    await db.chairs.update(chairId, {
      guestId: null,
      seatedState: 'untracked',
      seatedUpdatedAt: undefined,
      updatedAt: t,
    })
    if (prevGuest) {
      const nextIds = prevGuest.chairIds.filter((id) => id !== chairId)
      await db.guests.update(prevGuest.id, {
        chairIds: nextIds,
        tableId: nextIds.length === 0 ? null : prevGuest.tableId,
        updatedAt: t,
      })
    }
    await writeAudit({
      action: 'release_chair',
      targetType: 'chair',
      targetId: chairId,
      summary: `Mengosongkan kursi ${ch.label}${prevGuest ? ` (sebelumnya ${prevGuest.name})` : ''}`,
      tenantId,
      eventId,
      t,
    })
  })
}

/* --------------------- Kehadiran & Tidak Hadir (Merah) --------------------- */

export async function checkIn(guestId: string, peopleArrived: number): Promise<string> {
  assertPermission('checkin_guest', 'Hanya Meja Registrasi atau Admin EO yang dapat menandai tamu Hadir.')
  const { tenantId, eventId } = await getScopeIds()
  const t = nowIso()
  const id = newId()
  await db.transaction('rw', [db.arrivals, db.guests, db.auditLogs], async () => {
    const g = await db.guests.get(guestId)
    const count = Math.max(1, Math.round(peopleArrived) || 1)
    await db.arrivals.add({
      id,
      tenantId,
      eventId,
      guestId,
      peopleArrived: count,
      arrivedAt: t,
      createdAt: t,
      updatedAt: t,
    })
    if (g) {
      await db.guests.update(guestId, { attendanceStatus: 'hadir', updatedAt: t })
      await writeAudit({
        action: 'check_in',
        targetType: 'arrival',
        targetId: id,
        summary: `Check-in ${g.name} (${count} orang)`,
        tenantId,
        eventId,
        t,
      })
    }
  })
  return id
}

export async function undoArrival(arrivalId: string): Promise<void> {
  assertPermission('checkin_guest', 'Hanya Meja Registrasi atau Admin EO yang dapat membatalkan kehadiran.')
  const { tenantId, eventId } = await getScopeIds()
  const t = nowIso()
  await db.transaction('rw', [db.arrivals, db.guests, db.auditLogs], async () => {
    const arr = await db.arrivals.get(arrivalId)
    if (!arr) return
    await db.arrivals.delete(arrivalId)
    const remaining = await db.arrivals.where('guestId').equals(arr.guestId).count()
    const g = await db.guests.get(arr.guestId)
    if (g && remaining === 0 && g.attendanceStatus === 'hadir') {
      await db.guests.update(g.id, { attendanceStatus: 'belum_hadir', updatedAt: t })
    }
    await writeAudit({
      action: 'undo_checkin',
      targetType: 'arrival',
      targetId: arrivalId,
      summary: `Membatalkan check-in ${g?.name ?? ''}`.trim(),
      tenantId,
      eventId,
      t,
    })
  })
}

/**
 * Hanya Meja Registrasi (dan Admin EO) yang boleh menandai "tidak hadir".
 * Kursi TETAP dipegang oleh tamu tersebut (ditampilkan MERAH di denah & papan),
 * sehingga Usher bisa mengalihkan atau mengosongkan kursinya.
 */
export async function markGuestTidakHadir(guestId: string): Promise<void> {
  assertPermission('mark_tidak_hadir', 'Hanya Meja Registrasi atau Admin EO yang dapat menandai Tidak Hadir.')
  const { tenantId, eventId } = await getScopeIds()
  const t = nowIso()
  await db.transaction('rw', [db.guests, db.arrivals, db.chairs, db.auditLogs], async () => {
    const g = await db.guests.get(guestId)
    if (!g) return
    await db.arrivals.where('guestId').equals(guestId).delete()
    await db.guests.update(guestId, { attendanceStatus: 'tidak_hadir', updatedAt: t })
    for (const cid of g.chairIds) {
      await db.chairs.update(cid, { seatedState: 'untracked', seatedUpdatedAt: undefined, updatedAt: t })
    }
    await writeAudit({
      action: 'mark_tidak_hadir',
      targetType: 'guest',
      targetId: guestId,
      summary: `Menandai ${g.name} Tidak Hadir (kursi dipertahankan merah)`,
      tenantId,
      eventId,
      t,
    })
  })
}

/** Pulihkan tamu dari status Tidak Hadir kembali ke Belum Hadir (kursi tetap miliknya). */
export async function restoreGuestFromTidakHadir(guestId: string): Promise<void> {
  assertPermission('mark_tidak_hadir', 'Hanya Meja Registrasi atau Admin EO yang dapat memulihkan status Tidak Hadir.')
  const { tenantId, eventId } = await getScopeIds()
  const t = nowIso()
  await db.transaction('rw', [db.guests, db.auditLogs], async () => {
    const g = await db.guests.get(guestId)
    if (!g) return
    await db.guests.update(guestId, { attendanceStatus: 'belum_hadir', updatedAt: t })
    await writeAudit({
      action: 'restore_tidak_hadir',
      targetType: 'guest',
      targetId: guestId,
      summary: `Memulihkan ${g.name} kembali ke Belum Hadir`,
      tenantId,
      eventId,
      t,
    })
  })
}

/** Lepas seluruh kursi milik tamu (mis. tombol "Kosongkan Kursi" pada tamu Tidak Hadir). */
export async function releaseAllGuestChairs(guestId: string): Promise<void> {
  assertPermission('manage_seating', 'Hanya Usher yang dapat mengosongkan kursi.')
  const { tenantId, eventId } = await getScopeIds()
  const t = nowIso()
  await db.transaction('rw', [db.guests, db.chairs, db.auditLogs], async () => {
    const g = await db.guests.get(guestId)
    if (!g) return
    const chairs = await db.chairs.where('guestId').equals(guestId).toArray()
    for (const ch of chairs) {
      await db.chairs.update(ch.id, { guestId: null, seatedState: 'untracked', seatedUpdatedAt: undefined, updatedAt: t })
    }
    await db.guests.update(guestId, { chairIds: [], tableId: null, updatedAt: t })
    await writeAudit({
      action: 'release_guest_chairs',
      targetType: 'guest',
      targetId: guestId,
      summary: `Melepas semua kursi milik ${g.name}`,
      tenantId,
      eventId,
      t,
    })
  })
}

export async function addWalkIn(input: {
  title?: string
  name: string
  people: number
  tier: GuestTier
  category?: string
  tableId?: string | null
  chairId?: string | null
  areaId?: string | null
}): Promise<string> {
  assertPermission('checkin_guest')
  const actor = getCurrentActor()
  const canSeat = actor.actorRole === 'usher' || actor.actorRole === 'admin'
  const people = Math.max(1, Math.round(input.people) || 1)
  const tier: GuestTier = input.tier ?? 'Umum'
  const { tenantId, eventId, trackingOn } = await getScopeIds()
  const t = nowIso()
  const gid = newId()

  await db.transaction('rw', [db.guests, db.arrivals, db.chairs, db.auditLogs], async () => {
    let chairIds: string[] = []
    let resolvedTableId: string | null = null
    let droppedOnRed = false

    if (canSeat && input.chairId) {
      const targetChair = await db.chairs.get(input.chairId)
      if (targetChair?.guestId) {
        const prev = await db.guests.get(targetChair.guestId)
        droppedOnRed = prev?.attendanceStatus === 'tidak_hadir'
      }
      const res = await syncGuestChairsForTableTx({
        guestId: gid,
        peopleCount: people,
        targetTableId: targetChair?.tableId ?? null,
        explicitChairIds: [input.chairId],
        autoDuduk: trackingOn || droppedOnRed,
        t,
      })
      chairIds = res.chairIds
      resolvedTableId = res.resolvedTableId
    } else if (canSeat && input.tableId) {
      const res = await syncGuestChairsForTableTx({
        guestId: gid,
        peopleCount: people,
        targetTableId: input.tableId,
        autoDuduk: trackingOn,
        t,
      })
      chairIds = res.chairIds
      resolvedTableId = res.resolvedTableId
    }

    await db.guests.add({
      id: gid,
      tenantId,
      eventId,
      title: input.title?.trim() || undefined,
      name: clean(input.name),
      peopleInvited: people,
      tier,
      category: input.category?.trim() || undefined,
      chairIds,
      tableId: resolvedTableId,
      areaId: input.areaId ?? null,
      isVip: tier === 'VIP',
      attendanceStatus: 'hadir',
      note: 'Tamu walk-in',
      isWalkIn: true,
      createdAt: t,
      updatedAt: t,
    })
    await db.arrivals.add({
      id: newId(),
      tenantId,
      eventId,
      guestId: gid,
      peopleArrived: people,
      arrivedAt: t,
      createdAt: t,
      updatedAt: t,
    })
    await writeAudit({
      action: 'add_walkin',
      targetType: 'guest',
      targetId: gid,
      summary: `Walk-in ${clean(input.name)} (${people} org, ${tier})`,
      tenantId,
      eventId,
      t,
    })
  })
  return gid
}

/* --------------------- Alur Permintaan Perubahan (Usher -> Registrasi/Admin) --------------------- */

export interface SubmitGuestChangeInput {
  guestId: string
  requestedAttendance?: AttendanceStatus
  requestedArrivedCount?: number
  requestedPeopleInvited?: number
  requestedTier?: GuestTier
  note?: string
}

export async function submitGuestChangeRequest(input: SubmitGuestChangeInput): Promise<string> {
  assertPermission('request_guest_change', 'Hanya Usher yang dapat mengajukan perubahan data tamu.')
  const actor = getCurrentActor()
  const { tenantId, eventId } = await getScopeIds()
  const t = nowIso()
  const id = newId()

  await db.transaction('rw', [db.guests, db.changeRequests, db.auditLogs], async () => {
    const g = await db.guests.get(input.guestId)
    if (!g) throw new Error('Tamu tidak ditemukan.')

    // Gantikan permintaan lama yang masih "menunggu" untuk tamu yang sama agar tidak menumpuk ganda
    const pendingSame = await db.changeRequests
      .where('guestId')
      .equals(input.guestId)
      .filter((r) => r.status === 'menunggu')
      .toArray()
    for (const old of pendingSame) {
      await db.changeRequests.delete(old.id)
    }

    const req: GuestChangeRequest = {
      id,
      tenantId,
      eventId,
      guestId: g.id,
      guestName: g.name,
      requestedAttendance: input.requestedAttendance,
      requestedArrivedCount: input.requestedArrivedCount,
      requestedPeopleInvited: input.requestedPeopleInvited,
      requestedTier: input.requestedTier,
      note: (input.note ?? '').trim(),
      status: 'menunggu',
      requesterId: actor.actorId,
      requesterName: actor.actorName,
      requesterRole: actor.actorRole,
      requestedAt: t,
      createdAt: t,
      updatedAt: t,
    }
    await db.changeRequests.add(req)

    const parts: string[] = []
    if (input.requestedAttendance) {
      parts.push(
        input.requestedAttendance === 'hadir'
          ? `Hadir (${input.requestedArrivedCount ?? g.peopleInvited} org)`
          : input.requestedAttendance === 'tidak_hadir'
            ? 'Tidak Hadir'
            : 'Belum Hadir',
      )
    }
    if (input.requestedPeopleInvited !== undefined && input.requestedPeopleInvited !== g.peopleInvited) {
      parts.push(`Jumlah ${input.requestedPeopleInvited} org`)
    }
    if (input.requestedTier && input.requestedTier !== g.tier) {
      parts.push(`Kategori ${input.requestedTier}`)
    }

    await writeAudit({
      action: 'request_guest_change',
      targetType: 'request',
      targetId: id,
      summary: `Mengajukan perubahan ${g.name}: ${parts.join(', ') || 'catatan'}`,
      tenantId,
      eventId,
      t,
    })
  })
  return id
}

export async function resolveGuestChangeRequest(
  requestId: string,
  decision: 'disetujui' | 'ditolak',
): Promise<void> {
  assertPermission('resolve_guest_change', 'Hanya Meja Registrasi atau Admin EO yang dapat menyetujui/menolak permintaan.')
  const actor = getCurrentActor()
  const { tenantId, eventId } = await getScopeIds()
  const t = nowIso()

  await db.transaction(
    'rw',
    [db.changeRequests, db.guests, db.arrivals, db.chairs, db.auditLogs],
    async () => {
      const req = await db.changeRequests.get(requestId)
      if (!req || req.status !== 'menunggu') return

      await db.changeRequests.update(requestId, {
        status: decision,
        approverId: actor.actorId,
        approverName: actor.actorName,
        approverRole: actor.actorRole,
        resolvedAt: t,
        updatedAt: t,
      })

      const g = await db.guests.get(req.guestId)
      if (decision === 'disetujui' && g) {
        const guestPatch: Partial<Guest> = { updatedAt: t }
        if (req.requestedPeopleInvited !== undefined) {
          guestPatch.peopleInvited = Math.max(1, Math.round(req.requestedPeopleInvited))
        }
        if (req.requestedTier) {
          guestPatch.tier = req.requestedTier
          guestPatch.isVip = req.requestedTier === 'VIP'
        }
        if (req.note) {
          guestPatch.note = g.note ? `${g.note} · ${req.note}` : req.note
        }

        if (req.requestedAttendance === 'hadir') {
          guestPatch.attendanceStatus = 'hadir'
          const existingArr = await db.arrivals.where('guestId').equals(g.id).toArray()
          const curTotal = existingArr.reduce((s, a) => s + a.peopleArrived, 0)
          const targetArrived = Math.max(
            1,
            req.requestedArrivedCount ?? guestPatch.peopleInvited ?? g.peopleInvited,
          )
          if (curTotal === 0) {
            await db.arrivals.add({
              id: newId(),
              tenantId,
              eventId,
              guestId: g.id,
              peopleArrived: targetArrived,
              arrivedAt: t,
              createdAt: t,
              updatedAt: t,
            })
          } else if (req.requestedArrivedCount !== undefined && targetArrived !== curTotal) {
            await db.arrivals.where('guestId').equals(g.id).delete()
            await db.arrivals.add({
              id: newId(),
              tenantId,
              eventId,
              guestId: g.id,
              peopleArrived: targetArrived,
              arrivedAt: t,
              createdAt: t,
              updatedAt: t,
            })
          }
        } else if (req.requestedAttendance === 'tidak_hadir') {
          // Kursi tetap dipegang (kursi merah) agar Usher bisa mengalihkannya
          guestPatch.attendanceStatus = 'tidak_hadir'
          await db.arrivals.where('guestId').equals(g.id).delete()
          for (const cid of g.chairIds) {
            await db.chairs.update(cid, { seatedState: 'untracked', seatedUpdatedAt: undefined, updatedAt: t })
          }
        } else if (req.requestedAttendance === 'belum_hadir') {
          guestPatch.attendanceStatus = 'belum_hadir'
          await db.arrivals.where('guestId').equals(g.id).delete()
        }

        await db.guests.update(g.id, guestPatch)
      }

      await writeAudit({
        action: decision === 'disetujui' ? 'approve_guest_change' : 'reject_guest_change',
        targetType: 'request',
        targetId: requestId,
        summary: `${decision === 'disetujui' ? 'Menyetujui' : 'Menolak'} permintaan perubahan ${req.guestName} (diajukan oleh ${req.requesterName}, diputuskan oleh ${actor.actorName})`,
        tenantId,
        eventId,
        t,
      })
    },
  )
}

/* ------------------------ Pelacakan Duduk (Usher) ------------------------ */

export async function toggleChairSeatedState(chairId: string): Promise<SeatedState> {
  assertPermission('seated_tracking', 'Hanya Usher yang dapat mengubah status duduk kursi.')
  const { tenantId, eventId } = await getScopeIds()
  const t = nowIso()
  let nextState: SeatedState = 'duduk'
  await db.transaction('rw', [db.chairs, db.auditLogs], async () => {
    const ch = await db.chairs.get(chairId)
    if (!ch) return
    nextState = ch.seatedState === 'duduk' ? 'sedang_pergi' : 'duduk'
    await db.chairs.update(chairId, { seatedState: nextState, seatedUpdatedAt: t, updatedAt: t })
    await writeAudit({
      action: 'toggle_seated',
      targetType: 'chair',
      targetId: chairId,
      summary: `Kursi ${ch.label}: ${nextState === 'duduk' ? 'Duduk' : 'Sedang pergi'}`,
      tenantId,
      eventId,
      t,
    })
  })
  return nextState
}

export async function setChairSeatedState(chairId: string, state: SeatedState): Promise<void> {
  assertPermission('seated_tracking', 'Hanya Usher yang dapat mengubah status duduk kursi.')
  const { tenantId, eventId } = await getScopeIds()
  const t = nowIso()
  await db.transaction('rw', [db.chairs, db.auditLogs], async () => {
    const ch = await db.chairs.get(chairId)
    if (!ch) return
    await db.chairs.update(chairId, {
      seatedState: state,
      seatedUpdatedAt: state === 'untracked' ? undefined : t,
      updatedAt: t,
    })
    await writeAudit({
      action: 'set_seated',
      targetType: 'chair',
      targetId: chairId,
      summary: `Kursi ${ch.label}: ${state}`,
      tenantId,
      eventId,
      t,
    })
  })
}

/** Tombol massal: "Tandai semua yang hadir sudah duduk". */
export async function markAllArrivedGuestsSeated(): Promise<number> {
  assertPermission('seated_tracking', 'Hanya Usher yang dapat menandai status duduk massal.')
  const { tenantId, eventId } = await getScopeIds()
  const t = nowIso()
  let updatedChairs = 0

  await db.transaction('rw', [db.guests, db.arrivals, db.chairs, db.auditLogs], async () => {
    const [guests, arrivals, chairs] = await Promise.all([
      db.guests.toArray(),
      db.arrivals.toArray(),
      db.chairs.toArray(),
    ])
    const arrivedSet = new Set<string>()
    for (const a of arrivals) if (a.peopleArrived > 0) arrivedSet.add(a.guestId)
    for (const g of guests) {
      if (g.attendanceStatus === 'tidak_hadir') arrivedSet.delete(g.id)
      else if (g.attendanceStatus === 'hadir') arrivedSet.add(g.id)
    }

    for (const ch of chairs) {
      if (ch.guestId && arrivedSet.has(ch.guestId) && ch.seatedState !== 'duduk') {
        await db.chairs.update(ch.id, { seatedState: 'duduk', seatedUpdatedAt: t, updatedAt: t })
        updatedChairs++
      }
    }

    await writeAudit({
      action: 'bulk_mark_seated',
      targetType: 'chair',
      summary: `Menandai ${updatedChairs} kursi tamu hadir sebagai sudah duduk`,
      tenantId,
      eventId,
      t,
    })
  })
  return updatedChairs
}

/* ------------------- Denah: Mekanisme Tambah Massal Terpadu ------------------- */

export interface BulkFloorAddSpec {
  includeTable: boolean
  tableShape?: TableShape
  tableName?: string
  chairCount: number
  chairKind?: ChairKind
  seatCountPerChair?: number
  preset?: AutoLayoutPreset
  roomId?: string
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
 * - "5 kursi + meja" (includeTable: true, chairCount: 5)
 * - "Kursi saja" / barisan kursi / kursi tunggal / sofa (includeTable: false, chairCount: N)
 */
export async function bulkAddSeatingElements(spec: BulkFloorAddSpec): Promise<BulkFloorAddResult> {
  assertPermission('edit_denah', 'Hanya Usher yang dapat mengubah tata letak denah.')
  const { tenantId, eventId } = await getScopeIds()
  const t = nowIso()
  const chairCount = Math.max(0, Math.min(60, Math.round(spec.chairCount)))
  const chairKind: ChairKind = spec.chairKind ?? 'single'
  const seatCount = chairKind === 'sofa' ? Math.max(2, spec.seatCountPerChair ?? 2) : 1
  const rotation = normalizeAngle(spec.rotation ?? 0)
  const roomId = spec.roomId || DEFAULT_ROOM_ID

  let createdTableId: string | null = null
  const createdChairIds: string[] = []

  await db.transaction('rw', [db.seatTables, db.chairs, db.auditLogs], async () => {
    if (spec.includeTable) {
      const existingTables = await db.seatTables.toArray()
      let nextNum = existingTables.length + 1
      const names = new Set(existingTables.map((tb) => tb.name.toLowerCase()))
      while (names.has(`meja ${nextNum}`)) nextNum++
      const name = spec.tableName ? clean(spec.tableName) : `Meja ${nextNum}`
      const shape: TableShape = spec.tableShape ?? 'round'
      const baseDims = defaultTableDimensions(shape)
      const initTableX = snapToGrid(spec.originX - baseDims.width / 2)
      const initTableY = snapToGrid(spec.originY - baseDims.height / 2)
      const tid = newId()
      createdTableId = tid

      const cSize = chairKind === 'sofa' ? sofaDimensionsForSeats(seatCount) : DEFAULT_CHAIR_SIZE
      const chairSizes = Array.from({ length: chairCount }, () => ({ width: cSize.width, height: cSize.height }))
      const smart = computeSmartTableLayout({
        tableX: initTableX,
        tableY: initTableY,
        tableWidth: baseDims.width,
        tableHeight: baseDims.height,
        tableRotation: rotation,
        shape,
        chairSizes,
        preset: spec.preset ?? 'around',
        allowShrinkToDefault: true,
      })

      const totalCapacity = chairCount * seatCount
      await db.seatTables.add({
        id: tid,
        tenantId,
        eventId,
        roomId,
        locked: false,
        name,
        capacity: totalCapacity,
        shape,
        x: smart.tableX,
        y: smart.tableY,
        width: smart.tableWidth,
        height: smart.tableHeight,
        rotation,
        createdAt: t,
        updatedAt: t,
      })

      const chairs: Chair[] = smart.placements.map((pl, idx) => {
        const cid = newId()
        createdChairIds.push(cid)
        return {
          id: cid,
          tenantId,
          eventId,
          roomId,
          locked: false,
          label: `${name}-${idx + 1}`,
          kind: chairKind,
          seatCount,
          tableId: tid,
          guestId: null,
          seatedState: 'untracked',
          ...pl,
          createdAt: t,
          updatedAt: t,
        }
      })
      if (chairs.length) await db.chairs.bulkAdd(chairs)

      await writeAudit({
        action: 'bulk_add_table_chairs',
        targetType: 'table',
        targetId: tid,
        summary: `Menambah ${name} (${shape}) + ${chairCount} ${chairKind === 'sofa' ? `kursi panjang (${seatCount} dudukan)` : 'kursi'}`,
        tenantId,
        eventId,
        t,
      })
    } else if (chairCount > 0) {
      const existingLoose = await db.chairs.filter((c) => c.tableId === null).count()
      const prefix = chairKind === 'sofa' ? 'KP' : 'K'
      const placements = computeLooseChairPlacements({
        originX: snapToGrid(spec.originX),
        originY: snapToGrid(spec.originY),
        count: chairCount,
        kind: chairKind,
        seatCountPerChair: seatCount,
        rotation,
      })
      const chairs: Chair[] = placements.map((pl, idx) => {
        const cid = newId()
        createdChairIds.push(cid)
        return {
          id: cid,
          tenantId,
          eventId,
          roomId,
          locked: false,
          label: `${prefix}-${existingLoose + idx + 1}`,
          kind: chairKind,
          seatCount,
          tableId: null,
          guestId: null,
          seatedState: 'untracked',
          ...pl,
          createdAt: t,
          updatedAt: t,
        }
      })
      await db.chairs.bulkAdd(chairs)
      await writeAudit({
        action: 'bulk_add_loose_chairs',
        targetType: 'chair',
        targetId: createdChairIds[0],
        summary: `Menambah ${chairCount} ${chairKind === 'sofa' ? `kursi panjang (${seatCount} dudukan)` : 'kursi mandiri'}`,
        tenantId,
        eventId,
        t,
      })
    }
  })

  return { tableId: createdTableId, chairIds: createdChairIds }
}

/* -------------------------------- Meja & Kursi --------------------------------- */

export async function saveTable(
  input: {
    name: string
    capacity: number
    shape?: TableShape
    chairKind?: ChairKind
    seatCountPerChair?: number
    chairUnitCount?: number
    roomId?: string
    x?: number
    y?: number
    width?: number
    height?: number
    rotation?: number
  },
  id?: string,
): Promise<string> {
  assertPermission('edit_denah', 'Hanya Usher yang dapat mengelola meja.')
  const name = clean(input.name)
  const capacity = Math.max(0, Math.round(input.capacity ?? 0))
  const { tenantId, eventId } = await getScopeIds()
  const t = nowIso()

  if (!id) {
    const roomId = input.roomId || DEFAULT_ROOM_ID
    const [tables, blocks] = await Promise.all([
      db.seatTables.filter((tb) => (tb.roomId || DEFAULT_ROOM_ID) === roomId).toArray(),
      db.floorBlocks.filter((b) => (b.roomId || DEFAULT_ROOM_ID) === roomId).toArray(),
    ])
    const shape = input.shape ?? 'round'
    const chairKind: ChairKind = input.chairKind ?? 'single'
    const seatPerChair = chairKind === 'sofa' ? Math.max(2, Math.round(input.seatCountPerChair ?? 3)) : 1
    const unitCount =
      input.chairUnitCount !== undefined
        ? Math.max(0, Math.round(input.chairUnitCount))
        : chairKind === 'sofa'
          ? Math.max(0, Math.ceil(capacity / seatPerChair))
          : capacity
    const dims = defaultTableDimensions(shape)
    const pos =
      typeof input.x === 'number' && typeof input.y === 'number'
        ? { x: snapToGrid(input.x), y: snapToGrid(input.y) }
        : findFreeTableSlot(tables, blocks)
    const res = await bulkAddSeatingElements({
      includeTable: true,
      tableName: name,
      tableShape: shape,
      chairCount: unitCount,
      chairKind,
      seatCountPerChair: seatPerChair,
      roomId,
      originX: pos.x + dims.width / 2,
      originY: pos.y + dims.height / 2,
      rotation: input.rotation ?? 0,
    })
    return res.tableId!
  }

  await db.transaction('rw', [db.seatTables, db.chairs, db.guests, db.auditLogs], async () => {
    const existing = await db.seatTables.get(id)
    if (!existing) return
    const nextShape = input.shape ?? existing.shape
    const shapeChanged = nextShape !== existing.shape
    const defaultDims = defaultTableDimensions(nextShape)
    let nextW = input.width ?? (shapeChanged ? defaultDims.width : existing.width)
    let nextH = input.height ?? (shapeChanged ? defaultDims.height : existing.height)
    let nextX = typeof input.x === 'number' ? snapToGrid(input.x) : existing.x
    let nextY = typeof input.y === 'number' ? snapToGrid(input.y) : existing.y
    const nextRot = typeof input.rotation === 'number' ? normalizeAngle(input.rotation) : existing.rotation

    // Sesuaikan jumlah kursi anak bila total dudukan (capacity) berubah atau tata ulang posisi bila bentuk berubah
    const childChairs = (await db.chairs.where('tableId').equals(id).toArray()).sort((a, b) =>
      a.label.localeCompare(b.label, 'id', { numeric: true }),
    )
    let activeChairs = [...childChairs]
    let currentSeatUnits = activeChairs.reduce((s, c) => s + Math.max(1, c.seatCount || 1), 0)

    if (currentSeatUnits < capacity) {
      const toAdd = capacity - currentSeatUnits
      for (let i = 0; i < toAdd; i++) {
        const ch: Chair = {
          id: newId(),
          tenantId,
          eventId,
          roomId: existing.roomId || DEFAULT_ROOM_ID,
          locked: Boolean(existing.locked),
          label: `${name}-${activeChairs.length + 1}`,
          kind: 'single',
          seatCount: 1,
          tableId: id,
          guestId: null,
          seatedState: 'untracked',
          x: nextX,
          y: nextY,
          width: DEFAULT_CHAIR_SIZE.width,
          height: DEFAULT_CHAIR_SIZE.height,
          rotation: 0,
          createdAt: t,
          updatedAt: t,
        }
        await db.chairs.add(ch)
        activeChairs.push(ch)
      }
      currentSeatUnits = capacity
    } else if (currentSeatUnits > capacity) {
      // Hapus kursi kosong lebih dulu dari belakang sampai total dudukan <= capacity
      const candidates = [...activeChairs]
        .reverse()
        .sort((a, b) => (a.guestId ? 1 : 0) - (b.guestId ? 1 : 0))
      const remIds = new Set<string>()
      for (const ch of candidates) {
        if (currentSeatUnits <= capacity) break
        const chSeats = Math.max(1, ch.seatCount || 1)
        if (currentSeatUnits - chSeats < capacity && chSeats > 1) {
          // Kurangi dudukan Kursi Panjang ini alih-alih menghapus seluruh unitnya
          const reducedSeats = Math.max(1, capacity - (currentSeatUnits - chSeats))
          const reducedKind: ChairKind = reducedSeats >= 2 ? 'sofa' : 'single'
          const reducedDims = reducedKind === 'sofa' ? sofaDimensionsForSeats(reducedSeats) : DEFAULT_CHAIR_SIZE
          await db.chairs.update(ch.id, {
            kind: reducedKind,
            seatCount: reducedSeats,
            width: reducedDims.width,
            height: reducedDims.height,
            updatedAt: t,
          })
          ch.kind = reducedKind
          ch.seatCount = reducedSeats
          ch.width = reducedDims.width
          ch.height = reducedDims.height
          currentSeatUnits = capacity
          break
        }
        remIds.add(ch.id)
        currentSeatUnits -= chSeats
        if (ch.guestId) {
          const g = await db.guests.get(ch.guestId)
          if (g) {
            const nextCids = g.chairIds.filter((cid) => cid !== ch.id)
            await db.guests.update(g.id, {
              chairIds: nextCids,
              tableId: nextCids.length ? g.tableId : null,
              updatedAt: t,
            })
          }
        }
        await db.chairs.delete(ch.id)
      }
      activeChairs = activeChairs.filter((c) => !remIds.has(c.id))
    }

    const finalCapacity = activeChairs.length > 0
      ? activeChairs.reduce((s, c) => s + Math.max(1, c.seatCount || 1), 0)
      : capacity

    if (shapeChanged || activeChairs.length !== childChairs.length) {
      const chairSizes = activeChairs.map((c) =>
        c.kind === 'sofa' ? sofaDimensionsForSeats(c.seatCount) : DEFAULT_CHAIR_SIZE,
      )
      const smart = computeSmartTableLayout({
        tableX: nextX,
        tableY: nextY,
        tableWidth: nextW,
        tableHeight: nextH,
        tableRotation: nextRot,
        shape: nextShape,
        chairSizes,
        allowShrinkToDefault: shapeChanged,
      })
      nextX = smart.tableX
      nextY = smart.tableY
      nextW = smart.tableWidth
      nextH = smart.tableHeight

      for (let i = 0; i < activeChairs.length; i++) {
        const pl = smart.placements[i]
        await db.chairs.update(activeChairs[i].id, {
          label: `${name}-${i + 1}`,
          x: pl.x,
          y: pl.y,
          width: pl.width,
          height: pl.height,
          rotation: pl.rotation,
          updatedAt: t,
        })
      }
    } else if (name !== existing.name) {
      for (let i = 0; i < activeChairs.length; i++) {
        await db.chairs.update(activeChairs[i].id, { label: `${name}-${i + 1}`, updatedAt: t })
      }
    }

    await db.seatTables.update(id, {
      name,
      capacity: finalCapacity,
      shape: nextShape,
      x: nextX,
      y: nextY,
      width: nextW,
      height: nextH,
      rotation: nextRot,
      updatedAt: t,
    })

    await writeAudit({
      action: 'update_table',
      targetType: 'table',
      targetId: id,
      summary: `Memperbarui ${name} (${finalCapacity} dudukan)`,
      tenantId,
      eventId,
      t,
    })
  })
  return id
}

export async function deleteTable(id: string): Promise<void> {
  assertPermission('edit_denah', 'Hanya Usher yang dapat menghapus meja.')
  const { tenantId, eventId } = await getScopeIds()
  const t = nowIso()
  await db.transaction('rw', [db.guests, db.seatTables, db.chairs, db.auditLogs], async () => {
    const tb = await db.seatTables.get(id)
    const tableChairs = await db.chairs.where('tableId').equals(id).toArray()
    const chairIdSet = new Set(tableChairs.map((c) => c.id))
    const affectedGuests = await db.guests.filter((g) => g.tableId === id || g.chairIds.some((cid) => chairIdSet.has(cid))).toArray()
    for (const g of affectedGuests) {
      const rem = g.chairIds.filter((cid) => !chairIdSet.has(cid))
      await db.guests.update(g.id, {
        chairIds: rem,
        tableId: rem.length ? g.tableId : null,
        updatedAt: t,
      })
    }
    await db.chairs.where('tableId').equals(id).delete()
    await db.seatTables.delete(id)
    if (tb) {
      await writeAudit({
        action: 'delete_table',
        targetType: 'table',
        targetId: id,
        summary: `Menghapus meja ${tb.name}`,
        tenantId,
        eventId,
        t,
      })
    }
  })
}

export async function updateChairSeatCount(chairId: string, seatCount: number): Promise<void> {
  assertPermission('edit_denah', 'Hanya Usher yang dapat mengubah kapasitas kursi panjang.')
  const { tenantId, eventId } = await getScopeIds()
  const t = nowIso()
  const nextSeats = Math.max(1, Math.min(12, Math.round(seatCount) || 1))
  let attachedTableId: string | null = null

  await db.transaction('rw', [db.chairs, db.seatTables, db.auditLogs], async () => {
    const ch = await db.chairs.get(chairId)
    if (!ch) return
    const canon = canonicalizeChairGeometry(ch)
    const isLongChair = ch.kind === 'sofa' || nextSeats >= 2
    const dims = isLongChair && nextSeats >= 2 ? sofaDimensionsForSeats(nextSeats) : DEFAULT_CHAIR_SIZE
    const cx = canon.x + canon.width / 2
    const cy = canon.y + canon.height / 2

    await db.chairs.update(chairId, {
      kind: isLongChair && nextSeats >= 2 ? 'sofa' : 'single',
      seatCount: nextSeats,
      x: Math.round((cx - dims.width / 2) * 10) / 10,
      y: Math.round((cy - dims.height / 2) * 10) / 10,
      width: dims.width,
      height: dims.height,
      rotation: canon.rotation,
      updatedAt: t,
    })

    if (ch.tableId) {
      attachedTableId = ch.tableId
      const siblings = await db.chairs.where('tableId').equals(ch.tableId).toArray()
      const total = siblings.reduce(
        (s, item) => s + Math.max(1, item.id === chairId ? nextSeats : item.seatCount || 1),
        0,
      )
      await db.seatTables.update(ch.tableId, { capacity: Math.max(1, total), updatedAt: t })
    }

    await writeAudit({
      action: 'update_long_chair_seats',
      targetType: 'chair',
      targetId: chairId,
      summary: `Mengubah ${ch.label} menjadi Kursi Panjang (${nextSeats} Dudukan)`,
      tenantId,
      eventId,
      t,
    })
  })

  // Bila Kursi Panjang ini terpasang pada sebuah meja, sesuaikan auto-layout & ukuran meja agar tidak bertumpuk
  if (attachedTableId) {
    await autoLayoutTableChairs(attachedTableId, 'around')
  }
}

export async function deleteChair(chairId: string): Promise<void> {
  assertPermission('edit_denah', 'Hanya Usher yang dapat menghapus kursi.')
  const { tenantId, eventId } = await getScopeIds()
  const t = nowIso()
  await db.transaction('rw', [db.chairs, db.seatTables, db.guests, db.auditLogs], async () => {
    const ch = await db.chairs.get(chairId)
    if (!ch) return
    if (ch.guestId) {
      const g = await db.guests.get(ch.guestId)
      if (g) {
        const rem = g.chairIds.filter((id) => id !== chairId)
        await db.guests.update(g.id, { chairIds: rem, tableId: rem.length ? g.tableId : null, updatedAt: t })
      }
    }
    await db.chairs.delete(chairId)
    if (ch.tableId) {
      const remChairs = await db.chairs.where('tableId').equals(ch.tableId).toArray()
      const remSeats = remChairs.reduce((s, item) => s + Math.max(1, item.seatCount || 1), 0)
      await db.seatTables.update(ch.tableId, { capacity: Math.max(0, remSeats), updatedAt: t })
    }
    await writeAudit({
      action: 'delete_chair',
      targetType: 'chair',
      targetId: chairId,
      summary: `Menghapus ${ch.kind === 'sofa' ? `Kursi Panjang ${ch.label}` : `kursi ${ch.label}`}`,
      tenantId,
      eventId,
      t,
    })
  })
}

/* --------------------- Transformasi Geometri Denah + Undo --------------------- */

export interface CanvasGeometryPatch {
  tables?: { id: string; x: number; y: number; width: number; height: number; rotation: number }[]
  chairs?: { id: string; x: number; y: number; width: number; height: number; rotation: number; label?: string }[]
  blocks?: { id: string; x: number; y: number; width: number; height: number; rotation: number; label?: string; kind?: FloorBlockKind }[]
}

/** Menerapkan batch perubahan geometri sekaligus (dipakai oleh drag, resize, rotate, multi-select, dan Undo/Redo). */
export async function applyCanvasGeometryPatch(patch: CanvasGeometryPatch, auditSummary?: string): Promise<void> {
  assertPermission('edit_denah')
  const { tenantId, eventId } = await getScopeIds()
  const t = nowIso()
  await db.transaction('rw', [db.seatTables, db.chairs, db.floorBlocks, db.auditLogs], async () => {
    if (patch.tables?.length) {
      for (const tb of patch.tables) {
        await db.seatTables.update(tb.id, {
          x: tb.x,
          y: tb.y,
          width: tb.width,
          height: tb.height,
          rotation: normalizeAngle(tb.rotation),
          updatedAt: t,
        })
      }
    }
    if (patch.chairs?.length) {
      for (const ch of patch.chairs) {
        await db.chairs.update(ch.id, {
          x: ch.x,
          y: ch.y,
          width: ch.width,
          height: ch.height,
          rotation: normalizeAngle(ch.rotation),
          ...(ch.label !== undefined ? { label: ch.label } : {}),
          updatedAt: t,
        })
      }
    }
    if (patch.blocks?.length) {
      for (const b of patch.blocks) {
        await db.floorBlocks.update(b.id, {
          x: b.x,
          y: b.y,
          width: b.width,
          height: b.height,
          rotation: normalizeAngle(b.rotation),
          ...(b.label !== undefined ? { label: b.label } : {}),
          ...(b.kind !== undefined ? { kind: b.kind } : {}),
          updatedAt: t,
        })
      }
    }
    if (auditSummary) {
      await writeAudit({
        action: 'transform_denah',
        targetType: 'system',
        summary: auditSummary,
        tenantId,
        eventId,
        t,
      })
    }
  })
}

/** Geser meja beserta seluruh kursi anaknya. */
export async function moveTableWithChairs(tableId: string, nextX: number, nextY: number): Promise<void> {
  assertPermission('edit_denah')
  const t = nowIso()
  await db.transaction('rw', [db.seatTables, db.chairs], async () => {
    const tb = await db.seatTables.get(tableId)
    if (!tb) return
    const dx = nextX - tb.x
    const dy = nextY - tb.y
    await db.seatTables.update(tableId, { x: nextX, y: nextY, updatedAt: t })
    const chairs = await db.chairs.where('tableId').equals(tableId).toArray()
    for (const ch of chairs) {
      await db.chairs.update(ch.id, {
        x: Math.round((ch.x + dx) * 10) / 10,
        y: Math.round((ch.y + dy) * 10) / 10,
        updatedAt: t,
      })
    }
  })
}

export async function rotateTableWithChairs(tableId: string, nextRotation: number): Promise<void> {
  assertPermission('edit_denah')
  const t = nowIso()
  await db.transaction('rw', [db.seatTables, db.chairs], async () => {
    const tb = await db.seatTables.get(tableId)
    if (!tb) return
    const delta = nextRotation - tb.rotation
    const cx = tb.x + tb.width / 2
    const cy = tb.y + tb.height / 2
    await db.seatTables.update(tableId, { rotation: normalizeAngle(nextRotation), updatedAt: t })
    const chairs = await db.chairs.where('tableId').equals(tableId).toArray()
    for (const ch of chairs) {
      const next = rotateChildChairWithTable(ch, cx, cy, delta)
      await db.chairs.update(ch.id, { ...next, updatedAt: t })
    }
  })
}

export async function updateTableShape(id: string, shape: TableShape): Promise<void> {
  const tb = await db.seatTables.get(id)
  if (!tb) return
  await saveTable({ name: tb.name, capacity: tb.capacity, shape }, id)
}

export async function autoArrangeTables(roomId?: string): Promise<void> {
  assertPermission('edit_denah')
  const { tenantId, eventId } = await getScopeIds()
  const now = nowIso()
  await db.transaction('rw', [db.seatTables, db.chairs, db.auditLogs], async () => {
    const all = await db.seatTables.toArray()
    const tables = all
      .filter((tb) => !tb.locked && (!roomId || (tb.roomId || DEFAULT_ROOM_ID) === roomId))
      .sort((a, b) => a.name.localeCompare(b.name, 'id', { numeric: true }))
    for (let idx = 0; idx < tables.length; idx++) {
      const tb = tables[idx]
      const pos = gridPositionForIndex(idx)
      const dx = pos.x - tb.x
      const dy = pos.y - tb.y
      await db.seatTables.update(tb.id, { x: pos.x, y: pos.y, updatedAt: now })
      const chairs = await db.chairs.where('tableId').equals(tb.id).toArray()
      for (const ch of chairs) {
        await db.chairs.update(ch.id, { x: ch.x + dx, y: ch.y + dy, updatedAt: now })
      }
    }
    await writeAudit({
      action: 'auto_arrange',
      targetType: 'system',
      summary: 'Merapikan seluruh meja ke grid',
      tenantId,
      eventId,
      t: now,
    })
  })
}

/* --------- Multi-Ruangan / Multi-Lantai, Kunci Elemen & Auto-Layout Kursi --------- */

export async function addFloorRoom(customName?: string): Promise<string> {
  assertPermission('edit_denah', 'Hanya Usher yang dapat menambah ruangan/lantai.')
  const { tenantId, eventId } = await getScopeIds()
  const t = nowIso()
  const id = newId()
  await db.transaction('rw', [db.rooms, db.auditLogs], async () => {
    const existing = await db.rooms.toArray()
    const maxOrder = existing.reduce((m, r) => Math.max(m, r.order), -1)
    let nextNum = existing.length + 1
    const names = new Set(existing.map((r) => r.name.toLowerCase()))
    while (names.has(`lantai ${nextNum}`)) nextNum++
    const name = customName?.trim() || `Lantai ${nextNum}`
    await db.rooms.add({
      id,
      tenantId,
      eventId,
      name,
      order: maxOrder + 1,
      createdAt: t,
      updatedAt: t,
    })
    await writeAudit({
      action: 'add_room',
      targetType: 'room',
      targetId: id,
      summary: `Menambah ruangan/lantai "${name}"`,
      tenantId,
      eventId,
      t,
    })
  })
  return id
}

export async function renameFloorRoom(roomId: string, nextName: string): Promise<void> {
  assertPermission('edit_denah')
  const name = clean(nextName)
  if (!name) return
  const { tenantId, eventId } = await getScopeIds()
  const t = nowIso()
  await db.transaction('rw', [db.rooms, db.auditLogs], async () => {
    await db.rooms.update(roomId, { name, updatedAt: t })
    await writeAudit({
      action: 'rename_room',
      targetType: 'room',
      targetId: roomId,
      summary: `Mengubah nama ruangan menjadi "${name}"`,
      tenantId,
      eventId,
      t,
    })
  })
}

export async function deleteFloorRoom(roomId: string): Promise<string> {
  assertPermission('edit_denah')
  const { tenantId, eventId } = await getScopeIds()
  const t = nowIso()
  let fallbackId = DEFAULT_ROOM_ID

  await db.transaction('rw', [db.rooms, db.seatTables, db.chairs, db.floorBlocks, db.guests, db.auditLogs], async () => {
    const rooms = (await db.rooms.toArray()).sort((a, b) => a.order - b.order)
    if (rooms.length <= 1) {
      throw new Error('Minimal harus ada satu lantai atau ruangan.')
    }
    const target = rooms.find((r) => r.id === roomId)
    const remaining = rooms.filter((r) => r.id !== roomId)
    fallbackId = remaining[0].id

    const roomTables = await db.seatTables.filter((tb) => (tb.roomId || DEFAULT_ROOM_ID) === roomId).toArray()
    const roomTableIds = new Set(roomTables.map((tb) => tb.id))
    const roomChairs = await db.chairs
      .filter((ch) => (ch.roomId || DEFAULT_ROOM_ID) === roomId || (ch.tableId !== null && roomTableIds.has(ch.tableId)))
      .toArray()
    const roomChairIds = new Set(roomChairs.map((ch) => ch.id))
    const roomBlocks = await db.floorBlocks.filter((b) => (b.roomId || DEFAULT_ROOM_ID) === roomId).toArray()
    const roomBlockIds = new Set(roomBlocks.map((b) => b.id))

    const allGuests = await db.guests.toArray()
    for (const g of allGuests) {
      const nextChairs = g.chairIds.filter((cid) => !roomChairIds.has(cid))
      const nextTable = g.tableId && roomTableIds.has(g.tableId) ? null : nextChairs.length === 0 ? null : g.tableId
      const nextArea = g.areaId && roomBlockIds.has(g.areaId) ? null : g.areaId
      if (nextChairs.length !== g.chairIds.length || nextTable !== g.tableId || nextArea !== g.areaId) {
        await db.guests.update(g.id, {
          chairIds: nextChairs,
          tableId: nextTable,
          areaId: nextArea,
          updatedAt: t,
        })
      }
    }

    if (roomChairs.length) await db.chairs.bulkDelete(roomChairs.map((c) => c.id))
    if (roomTables.length) await db.seatTables.bulkDelete(roomTables.map((tb) => tb.id))
    if (roomBlocks.length) await db.floorBlocks.bulkDelete(roomBlocks.map((b) => b.id))
    await db.rooms.delete(roomId)

    await writeAudit({
      action: 'delete_room',
      targetType: 'room',
      targetId: roomId,
      summary: `Menghapus ruangan/lantai "${target?.name ?? roomId}"`,
      tenantId,
      eventId,
      t,
    })
  })
  return fallbackId
}

export async function setElementsLocked(
  items: { kind: 'table' | 'chair' | 'block'; id: string }[],
  locked: boolean,
): Promise<void> {
  assertPermission('edit_denah')
  const t = nowIso()
  await db.transaction('rw', [db.seatTables, db.chairs, db.floorBlocks], async () => {
    for (const item of items) {
      if (item.kind === 'table') {
        await db.seatTables.update(item.id, { locked, updatedAt: t })
        const childChairs = await db.chairs.where('tableId').equals(item.id).toArray()
        for (const ch of childChairs) {
          await db.chairs.update(ch.id, { locked, updatedAt: t })
        }
      } else if (item.kind === 'chair') {
        await db.chairs.update(item.id, { locked, updatedAt: t })
      } else {
        await db.floorBlocks.update(item.id, { locked, updatedAt: t })
      }
    }
  })
}

export async function autoLayoutTableChairs(tableId: string, preset: AutoLayoutPreset = 'around'): Promise<void> {
  assertPermission('edit_denah')
  const { tenantId, eventId } = await getScopeIds()
  const t = nowIso()
  await db.transaction('rw', [db.seatTables, db.chairs, db.auditLogs], async () => {
    const tb = await db.seatTables.get(tableId)
    if (!tb) return
    const childChairs = (await db.chairs.where('tableId').equals(tableId).toArray()).sort((a, b) =>
      a.label.localeCompare(b.label, 'id', { numeric: true }),
    )
    if (childChairs.length === 0) return

    const chairSizes = childChairs.map((ch) =>
      ch.kind === 'sofa' || (ch.seatCount ?? 1) >= 2
        ? sofaDimensionsForSeats(Math.max(2, ch.seatCount || 2))
        : DEFAULT_CHAIR_SIZE,
    )

    const smart = computeSmartTableLayout({
      tableX: tb.x,
      tableY: tb.y,
      tableWidth: tb.width,
      tableHeight: tb.height,
      tableRotation: tb.rotation,
      shape: tb.shape,
      chairSizes,
      preset,
      allowShrinkToDefault: true,
    })

    for (let i = 0; i < childChairs.length; i++) {
      const ch = childChairs[i]
      const pl = smart.placements[i]
      await db.chairs.update(ch.id, {
        label: `${tb.name}-${i + 1}`,
        x: pl.x,
        y: pl.y,
        width: pl.width,
        height: pl.height,
        rotation: pl.rotation,
        updatedAt: t,
      })
    }

    const totalSeats = childChairs.reduce((s, c) => s + Math.max(1, c.seatCount || 1), 0)
    await db.seatTables.update(tableId, {
      x: smart.tableX,
      y: smart.tableY,
      width: smart.tableWidth,
      height: smart.tableHeight,
      capacity: totalSeats,
      updatedAt: t,
    })

    await writeAudit({
      action: 'auto_layout_table_chairs',
      targetType: 'table',
      targetId: tableId,
      summary: `Menyusun otomatis ${childChairs.length} kursi & menyesuaikan dimensi ${tb.name}`,
      tenantId,
      eventId,
      t,
    })
  })
}

/** Tambahkan kursi baru (Kursi Biasa atau Kursi Panjang) langsung ke meja yang sudah ada + auto-layout dinamis. */
export async function addChairsToExistingTable(params: {
  tableId: string
  chairKind: ChairKind
  count?: number
  seatCountPerChair?: number
  preset?: AutoLayoutPreset
}): Promise<string[]> {
  assertPermission('edit_denah')
  const { tenantId, eventId } = await getScopeIds()
  const t = nowIso()
  const count = Math.max(1, Math.min(30, Math.round(params.count ?? 1)))
  const seatCount = params.chairKind === 'sofa' ? Math.max(2, Math.round(params.seatCountPerChair ?? 3)) : 1
  const cSize = params.chairKind === 'sofa' ? sofaDimensionsForSeats(seatCount) : DEFAULT_CHAIR_SIZE
  const createdIds: string[] = []

  await db.transaction('rw', [db.seatTables, db.chairs, db.auditLogs], async () => {
    const tb = await db.seatTables.get(params.tableId)
    if (!tb) return
    const existingCount = await db.chairs.where('tableId').equals(tb.id).count()
    const newChairs: Chair[] = Array.from({ length: count }, (_, idx) => {
      const cid = newId()
      createdIds.push(cid)
      return {
        id: cid,
        tenantId,
        eventId,
        roomId: tb.roomId || DEFAULT_ROOM_ID,
        locked: Boolean(tb.locked),
        label: `${tb.name}-${existingCount + idx + 1}`,
        kind: params.chairKind,
        seatCount,
        tableId: tb.id,
        guestId: null,
        seatedState: 'untracked',
        x: tb.x,
        y: tb.y,
        width: cSize.width,
        height: cSize.height,
        rotation: 0,
        createdAt: t,
        updatedAt: t,
      }
    })
    await db.chairs.bulkAdd(newChairs)
  })

  if (createdIds.length > 0) {
    await autoLayoutTableChairs(params.tableId, params.preset ?? 'around')
  }
  return createdIds
}

export async function attachChairsToTable(chairIds: string[], tableId: string, runAutoLayout = true): Promise<void> {
  assertPermission('edit_denah')
  if (chairIds.length === 0) return
  const { tenantId, eventId } = await getScopeIds()
  const t = nowIso()

  await db.transaction('rw', [db.seatTables, db.chairs, db.guests, db.auditLogs], async () => {
    const tb = await db.seatTables.get(tableId)
    if (!tb) return
    const targetRoomId = tb.roomId || DEFAULT_ROOM_ID
    const oldTableIds = new Set<string>()

    for (const cid of chairIds) {
      const ch = await db.chairs.get(cid)
      if (!ch || ch.tableId === tableId) continue
      if (ch.tableId) oldTableIds.add(ch.tableId)
      await db.chairs.update(cid, {
        tableId,
        roomId: targetRoomId,
        updatedAt: t,
      })
      if (ch.guestId) {
        await db.guests.update(ch.guestId, { tableId, updatedAt: t })
      }
    }

    for (const oldTid of oldTableIds) {
      const rem = await db.chairs.where('tableId').equals(oldTid).toArray()
      const cap = rem.reduce((s, c) => s + Math.max(1, c.seatCount || 1), 0)
      await db.seatTables.update(oldTid, { capacity: cap, updatedAt: t })
    }

    const allNow = (await db.chairs.where('tableId').equals(tableId).toArray()).sort((a, b) =>
      a.label.localeCompare(b.label, 'id', { numeric: true }),
    )
    const newCap = allNow.reduce((s, c) => s + Math.max(1, c.seatCount || 1), 0)
    await db.seatTables.update(tableId, { capacity: newCap, updatedAt: t })

    for (let i = 0; i < allNow.length; i++) {
      await db.chairs.update(allNow[i].id, { label: `${tb.name}-${i + 1}`, updatedAt: t })
    }

    await writeAudit({
      action: 'attach_chairs_to_table',
      targetType: 'table',
      targetId: tableId,
      summary: `Memasang ${chairIds.length} kursi ke ${tb.name}`,
      tenantId,
      eventId,
      t,
    })
  })

  if (runAutoLayout) {
    await autoLayoutTableChairs(tableId, 'around')
  }
}

export async function detachChairsFromTable(chairIds: string[]): Promise<void> {
  assertPermission('edit_denah')
  if (chairIds.length === 0) return
  const { tenantId, eventId } = await getScopeIds()
  const t = nowIso()

  await db.transaction('rw', [db.seatTables, db.chairs, db.guests, db.auditLogs], async () => {
    const oldTableIds = new Set<string>()
    let looseIdx = await db.chairs.filter((c) => c.tableId === null).count()

    for (const cid of chairIds) {
      const ch = await db.chairs.get(cid)
      if (!ch || !ch.tableId) continue
      oldTableIds.add(ch.tableId)
      looseIdx++
      const prefix = ch.kind === 'sofa' ? 'KP' : 'K'
      await db.chairs.update(cid, {
        tableId: null,
        label: `${prefix}-${looseIdx}`,
        updatedAt: t,
      })
      if (ch.guestId) {
        const g = await db.guests.get(ch.guestId)
        if (g) {
          const otherChairs = (await db.chairs.bulkGet(g.chairIds)).filter((x): x is Chair => Boolean(x))
          const firstRemainingTable = otherChairs.find((c) => c.tableId !== null)?.tableId ?? null
          await db.guests.update(g.id, { tableId: firstRemainingTable, updatedAt: t })
        }
      }
    }

    for (const oldTid of oldTableIds) {
      const rem = await db.chairs.where('tableId').equals(oldTid).toArray()
      const cap = rem.reduce((s, c) => s + Math.max(1, c.seatCount || 1), 0)
      await db.seatTables.update(oldTid, { capacity: cap, updatedAt: t })
    }

    await writeAudit({
      action: 'detach_chairs_from_table',
      targetType: 'chair',
      targetId: chairIds[0],
      summary: `Melepas ${chairIds.length} kursi dari meja menjadi kursi mandiri`,
      tenantId,
      eventId,
      t,
    })
  })
}

/** Label area & fasilitas otomatis menyesuaikan lebar minimum agar teks tidak pernah terpotong. */
export async function addFloorBlock(input: {
  label: string
  elementType?: FloorElementType
  kind: FloorBlockKind
  roomId?: string
  x?: number
  y?: number
  width: number
  height: number
  rotation?: number
}): Promise<string> {
  assertPermission('edit_denah', 'Hanya Usher yang dapat menambah elemen di denah.')
  const { tenantId, eventId } = await getScopeIds()
  const id = newId()
  const t = nowIso()
  const roomId = input.roomId || DEFAULT_ROOM_ID
  const label = input.label.length > 0 ? input.label : input.elementType === 'fasilitas' ? 'Fasilitas' : 'Area'
  const presetMatch = matchFacilityPreset(label)
  const elementType: FloorElementType =
    input.elementType ??
    (input.kind === 'stage' || input.kind === 'entrance' || input.kind === 'catering' || presetMatch.isFacility
      ? 'fasilitas'
      : 'area')
  const kind: FloorBlockKind = elementType === 'area' ? 'label' : input.kind === 'label' ? presetMatch.kind : input.kind

  const fitted = ensureUnclippedBlockSize({
    label,
    width: Math.max(64, snapToGrid(input.width)),
    height: Math.max(44, snapToGrid(input.height)),
    elementType,
  })
  const x = snapToGrid(input.x ?? 80)
  const y = snapToGrid(input.y ?? 48)

  await db.transaction('rw', [db.floorBlocks, db.auditLogs], async () => {
    await db.floorBlocks.add({
      id,
      tenantId,
      eventId,
      roomId,
      locked: false,
      label,
      elementType,
      kind,
      x,
      y,
      width: fitted.width,
      height: fitted.height,
      rotation: normalizeAngle(input.rotation ?? 0),
      createdAt: t,
      updatedAt: t,
    })
    await writeAudit({
      action: elementType === 'fasilitas' ? 'add_fasilitas' : 'add_area',
      targetType: elementType,
      targetId: id,
      summary: `Menambah ${elementType} "${label.trim() || label}"`,
      tenantId,
      eventId,
      t,
    })
  })
  return id
}

export async function updateFloorBlock(
  id: string,
  patch: Partial<Pick<FloorBlock, 'label' | 'elementType' | 'kind' | 'x' | 'y' | 'width' | 'height' | 'rotation'>>,
): Promise<void> {
  assertPermission('edit_denah')
  const existing = await db.floorBlocks.get(id)
  if (!existing) return

  const next: Partial<FloorBlock> = { updatedAt: nowIso() }
  const nextLabel = patch.label !== undefined ? patch.label : existing.label
  const nextElementType = patch.elementType ?? existing.elementType

  if (patch.label !== undefined) next.label = patch.label
  if (patch.elementType !== undefined) next.elementType = patch.elementType
  if (patch.kind !== undefined) next.kind = patch.kind
  if (patch.x !== undefined) next.x = snapToGrid(patch.x)
  if (patch.y !== undefined) next.y = snapToGrid(patch.y)
  if (patch.rotation !== undefined) next.rotation = normalizeAngle(patch.rotation)

  const baseW = patch.width !== undefined ? Math.max(64, snapToGrid(patch.width)) : existing.width
  const baseH = patch.height !== undefined ? Math.max(44, snapToGrid(patch.height)) : existing.height

  // Ketika label diedit, otomatis lebarkan batas tanpa menggeser anchor kiri-atas
  const fitted = ensureUnclippedBlockSize({
    label: nextLabel,
    width: baseW,
    height: baseH,
    elementType: nextElementType,
  })
  next.width = fitted.width
  next.height = fitted.height

  await db.floorBlocks.update(id, next)
}

export async function deleteFloorBlock(id: string): Promise<void> {
  assertPermission('edit_denah')
  const { tenantId, eventId } = await getScopeIds()
  const t = nowIso()
  await db.transaction('rw', [db.floorBlocks, db.guests, db.auditLogs], async () => {
    const blk = await db.floorBlocks.get(id)
    await db.floorBlocks.delete(id)
    await db.guests.where('areaId').equals(id).modify({ areaId: null, updatedAt: t })
    if (blk) {
      await writeAudit({
        action: 'delete_area',
        targetType: 'area',
        targetId: id,
        summary: `Menghapus area "${blk.label}"`,
        tenantId,
        eventId,
        t,
      })
    }
  })
}

/* ------------------------ Susunan Acara (Rundown) ------------------------ */

function normalizeTimeValue(raw: string | undefined, fallback = ''): string {
  const v = (raw ?? '').trim().replace('.', ':')
  if (!v) return fallback
  const m = /^(\d{1,2}):(\d{2})$/.exec(v)
  if (!m) return fallback || '18:00'
  const hh = Math.min(23, Math.max(0, parseInt(m[1], 10)))
  const mm = Math.min(59, Math.max(0, parseInt(m[2], 10)))
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`
}

export async function saveRundownItem(input: RundownInput, id?: string): Promise<string> {
  assertPermission('manage_rundown', 'Peran Anda tidak diizinkan mengubah susunan acara.')
  const title = clean(input.title)
  if (!title) throw new Error('Nama kegiatan pada rundown wajib diisi.')
  const startTime = normalizeTimeValue(input.startTime, '18:00')
  const endTime = normalizeTimeValue(input.endTime, '')
  const pic = clean(input.pic ?? '')
  const location = clean(input.location ?? '')
  const roleTarget: RundownRoleTarget = input.roleTarget ?? 'semua'
  const notes = (input.notes ?? '').trim()
  const isImportant = Boolean(input.isImportant)

  const { tenantId, eventId } = await getScopeIds()
  const t = nowIso()

  if (!id) {
    const newItemId = newId()
    await db.transaction('rw', [db.rundownItems, db.auditLogs], async () => {
      const existing = await db.rundownItems.toArray()
      const maxOrder = existing.reduce((mx, item) => Math.max(mx, item.order), -1)
      const status: RundownStatus = input.status ?? 'belum'

      if (status === 'berlangsung') {
        for (const cur of existing) {
          if (cur.status === 'berlangsung') {
            await db.rundownItems.update(cur.id, { status: 'selesai', updatedAt: t })
          }
        }
      }

      await db.rundownItems.add({
        id: newItemId,
        tenantId,
        eventId,
        startTime,
        endTime,
        title,
        pic,
        location,
        roleTarget,
        notes,
        status,
        isImportant,
        order: input.order ?? maxOrder + 1,
        createdAt: t,
        updatedAt: t,
      })

      await writeAudit({
        action: 'add_rundown_item',
        targetType: 'rundown',
        targetId: newItemId,
        summary: `Menambah sesi rundown "${startTime} ${title}"`,
        tenantId,
        eventId,
        t,
      })
    })
    return newItemId
  }

  await db.transaction('rw', [db.rundownItems, db.auditLogs], async () => {
    const existing = await db.rundownItems.get(id)
    if (!existing) return
    const nextStatus: RundownStatus = input.status ?? existing.status

    if (nextStatus === 'berlangsung' && existing.status !== 'berlangsung') {
      const others = await db.rundownItems.where('status').equals('berlangsung').toArray()
      for (const other of others) {
        if (other.id !== id) {
          await db.rundownItems.update(other.id, { status: 'selesai', updatedAt: t })
        }
      }
    }

    await db.rundownItems.update(id, {
      startTime,
      endTime,
      title,
      pic,
      location,
      roleTarget,
      notes,
      status: nextStatus,
      isImportant,
      ...(input.order !== undefined ? { order: input.order } : {}),
      updatedAt: t,
    })

    await writeAudit({
      action: 'update_rundown_item',
      targetType: 'rundown',
      targetId: id,
      summary: `Memperbarui sesi rundown "${startTime} ${title}"`,
      tenantId,
      eventId,
      t,
    })
  })
  return id
}

export async function deleteRundownItem(id: string): Promise<void> {
  assertPermission('manage_rundown', 'Peran Anda tidak diizinkan menghapus sesi susunan acara.')
  const { tenantId, eventId } = await getScopeIds()
  const t = nowIso()
  await db.transaction('rw', [db.rundownItems, db.auditLogs], async () => {
    const item = await db.rundownItems.get(id)
    if (!item) return
    await db.rundownItems.delete(id)
    await writeAudit({
      action: 'delete_rundown_item',
      targetType: 'rundown',
      targetId: id,
      summary: `Menghapus sesi rundown "${item.startTime} ${item.title}"`,
      tenantId,
      eventId,
      t,
    })
  })
}

export async function duplicateRundownItem(id: string): Promise<string | null> {
  assertPermission('manage_rundown')
  const item = await db.rundownItems.get(id)
  if (!item) return null
  return saveRundownItem({
    startTime: item.endTime || item.startTime,
    endTime: '',
    title: `${item.title} (Salinan)`,
    pic: item.pic,
    location: item.location,
    roleTarget: item.roleTarget,
    notes: item.notes,
    status: 'belum',
    isImportant: item.isImportant,
  })
}

/**
 * Mengubah status sesi rundown (belum -> berlangsung -> selesai).
 * Secara bawaan (exclusiveActive = true), memulai satu sesi sebagai 'berlangsung'
 * otomatis menandai sesi 'berlangsung' sebelumnya menjadi 'selesai' dalam satu ketukan.
 */
export async function setRundownItemStatus(
  id: string,
  status: RundownStatus,
  options?: { exclusiveActive?: boolean },
): Promise<void> {
  assertPermission('manage_rundown')
  const exclusiveActive = options?.exclusiveActive ?? true
  const { tenantId, eventId } = await getScopeIds()
  const t = nowIso()

  await db.transaction('rw', [db.rundownItems, db.auditLogs], async () => {
    const item = await db.rundownItems.get(id)
    if (!item) return

    if (status === 'berlangsung' && exclusiveActive) {
      const running = await db.rundownItems.where('status').equals('berlangsung').toArray()
      for (const cur of running) {
        if (cur.id !== id) {
          await db.rundownItems.update(cur.id, { status: 'selesai', updatedAt: t })
        }
      }
    }

    await db.rundownItems.update(id, { status, updatedAt: t })

    const statusLabel =
      status === 'berlangsung' ? 'Sedang Berlangsung' : status === 'selesai' ? 'Selesai' : 'Belum Mulai'
    await writeAudit({
      action: 'set_rundown_status',
      targetType: 'rundown',
      targetId: id,
      summary: `Rundown "${item.startTime} ${item.title}" → ${statusLabel}`,
      tenantId,
      eventId,
      t,
    })
  })
}

export async function resetAllRundownStatuses(): Promise<void> {
  assertPermission('manage_rundown')
  const { tenantId, eventId } = await getScopeIds()
  const t = nowIso()
  await db.transaction('rw', [db.rundownItems, db.auditLogs], async () => {
    const all = await db.rundownItems.toArray()
    for (const item of all) {
      if (item.status !== 'belum') {
        await db.rundownItems.update(item.id, { status: 'belum', updatedAt: t })
      }
    }
    await writeAudit({
      action: 'reset_rundown_status',
      targetType: 'rundown',
      summary: 'Mereset seluruh status sesi rundown kembali ke Belum Mulai',
      tenantId,
      eventId,
      t,
    })
  })
}

export async function reorderRundownItem(id: string, direction: 'up' | 'down'): Promise<void> {
  assertPermission('manage_rundown')
  const t = nowIso()
  await db.transaction('rw', [db.rundownItems], async () => {
    const sorted = sortRundownItems(await db.rundownItems.toArray())
    const idx = sorted.findIndex((item) => item.id === id)
    if (idx < 0) return
    const swapIdx = direction === 'up' ? idx - 1 : idx + 1
    if (swapIdx < 0 || swapIdx >= sorted.length) return

    const current = sorted[idx]
    const neighbor = sorted[swapIdx]

    // Tukar urutan; bila waktu mulainya berbeda, samakan waktu mulai ke tetangganya agar urutannya berpindah nyata di garis waktu
    const nextOrderList = [...sorted]
    nextOrderList[idx] = neighbor
    nextOrderList[swapIdx] = current

    const nextStartTime = current.startTime !== neighbor.startTime ? neighbor.startTime : current.startTime
    for (let i = 0; i < nextOrderList.length; i++) {
      const rec = nextOrderList[i]
      await db.rundownItems.update(rec.id, {
        order: i,
        ...(rec.id === current.id ? { startTime: nextStartTime } : {}),
        updatedAt: t,
      })
    }
  })
}

export async function loadRundownTemplate(replaceExisting = false): Promise<number> {
  assertPermission('manage_rundown')
  const { tenantId, eventId } = await getScopeIds()
  const t = nowIso()
  let count = 0

  await db.transaction('rw', [db.rundownItems, db.auditLogs], async () => {
    if (replaceExisting) {
      await db.rundownItems.clear()
    }
    const existingCount = await db.rundownItems.count()
    const records: RundownItem[] = DEMO_RUNDOWN_ITEMS.map((tpl, idx) => ({
      id: newId(),
      tenantId,
      eventId,
      startTime: tpl.startTime,
      endTime: tpl.endTime,
      title: tpl.title,
      pic: tpl.pic,
      location: tpl.location,
      roleTarget: tpl.roleTarget,
      notes: tpl.notes,
      status: 'belum',
      isImportant: tpl.isImportant,
      order: existingCount + idx,
      createdAt: t,
      updatedAt: t,
    }))
    await db.rundownItems.bulkAdd(records)
    count = records.length

    await writeAudit({
      action: 'load_rundown_template',
      targetType: 'rundown',
      summary: `Memuat template susunan acara resepsi (${count} sesi)`,
      tenantId,
      eventId,
      t,
    })
  })

  return count
}

/* ------------------------ Snapshot Undo/Redo Kanvas ------------------------ */

export interface CanvasSnapshot {
  rooms?: FloorRoom[]
  tables: SeatTable[]
  chairs: Chair[]
  blocks: FloorBlock[]
  guests: { id: string; chairIds: string[]; tableId: string | null }[]
}

export async function captureCanvasSnapshot(): Promise<CanvasSnapshot> {
  const [rooms, tables, chairs, blocks, guests] = await Promise.all([
    db.rooms.toArray(),
    db.seatTables.toArray(),
    db.chairs.toArray(),
    db.floorBlocks.toArray(),
    db.guests.toArray(),
  ])
  return {
    rooms: structuredClone(rooms),
    tables: structuredClone(tables),
    chairs: structuredClone(chairs),
    blocks: structuredClone(blocks),
    guests: guests.map((g) => ({ id: g.id, chairIds: [...g.chairIds], tableId: g.tableId })),
  }
}

export async function restoreCanvasSnapshot(snap: CanvasSnapshot, label: 'Undo' | 'Redo'): Promise<void> {
  assertPermission('edit_denah')
  const { tenantId, eventId } = await getScopeIds()
  const t = nowIso()
  await db.transaction('rw', [db.rooms, db.seatTables, db.chairs, db.floorBlocks, db.guests, db.auditLogs], async () => {
    await Promise.all([db.seatTables.clear(), db.chairs.clear(), db.floorBlocks.clear()])
    if (snap.rooms?.length) {
      await db.rooms.clear()
      await db.rooms.bulkPut(snap.rooms)
    }
    if (snap.tables.length) await db.seatTables.bulkPut(snap.tables)
    if (snap.chairs.length) await db.chairs.bulkPut(snap.chairs)
    if (snap.blocks.length) await db.floorBlocks.bulkPut(snap.blocks)
    for (const gs of snap.guests) {
      await db.guests.update(gs.id, { chairIds: gs.chairIds, tableId: gs.tableId, updatedAt: t })
    }
    await writeAudit({
      action: label === 'Undo' ? 'undo_denah' : 'redo_denah',
      targetType: 'system',
      summary: `${label} perubahan tata letak denah`,
      tenantId,
      eventId,
      t,
    })
  })
}

/* ------------------------ Cadangan, ekspor, demo ----------------------- */

const BACKUP_KEY = 'pintu:lastBackupAt'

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
  const { default: Papa } = await import('papaparse')
  const [w, guests, tables, chairs, arrivals] = await Promise.all([
    db.wedding.get(WEDDING_ID),
    db.guests.toArray(),
    db.seatTables.toArray(),
    db.chairs.toArray(),
    db.arrivals.toArray(),
  ])
  const tname = new Map(tables.map((x) => [x.id, x.name]))
  const clabel = new Map(chairs.map((c) => [c.id, c.label]))
  const fmt = (iso: string) => new Date(iso).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' })
  const rows = guests
    .sort((a, b) => a.name.localeCompare(b.name, 'id'))
    .map((g) => {
      const mine = arrivals.filter((a) => a.guestId === g.id).sort((a, b) => a.arrivedAt.localeCompare(b.arrivedAt))
      const total = mine.reduce((s, a) => s + a.peopleArrived, 0)
      const statusLabel =
        g.attendanceStatus === 'tidak_hadir' ? 'Tidak Hadir' : mine.length ? 'Hadir' : 'Belum Hadir'
      return {
        Gelar: g.title ?? '',
        Nama: g.name,
        Tingkat: g.tier,
        Kategori: g.category ?? '',
        Meja: g.tableId ? (tname.get(g.tableId) ?? '') : 'Belum Ada Meja',
        Kursi: g.chairIds.map((cid) => clabel.get(cid) ?? cid).join(', '),
        'Jumlah Undangan': g.peopleInvited,
        'Total Hadir': total,
        'Waktu Hadir Pertama': mine[0] ? fmt(mine[0].arrivedAt) : '',
        Status: statusLabel,
        Walkin: g.isWalkIn ? 'Ya' : 'Tidak',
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
  await initDatabase()
}

export async function loadDemoData(): Promise<void> {
  await clearAll()
  const t = nowIso()
  const { tenantId, eventId } = await getScopeIds()
  const tableIds = new Map<string, string>()
  const freeChairsByTable = new Map<string, Chair[]>()
  const areaIdByLabel = new Map<string, string>()

  await db.transaction(
    'rw',
    [db.wedding, db.guests, db.seatTables, db.chairs, db.floorBlocks, db.rundownItems, db.auditLogs],
    async () => {
    for (const tb of DEMO_TABLES) {
      const id = newId()
      const dims = defaultTableDimensions(tb.shape)
      tableIds.set(tb.name, id)
      await db.seatTables.add({
        id,
        tenantId,
        eventId,
        name: tb.name,
        capacity: tb.capacity,
        shape: tb.shape,
        x: tb.x,
        y: tb.y,
        width: dims.width,
        height: dims.height,
        rotation: 0,
        createdAt: t,
        updatedAt: t,
      })
      const placements = computeAroundTablePlacements({
        tableX: tb.x,
        tableY: tb.y,
        tableWidth: dims.width,
        tableHeight: dims.height,
        tableRotation: 0,
        shape: tb.shape,
        count: tb.capacity,
      })
      const chairs: Chair[] = placements.map((pl, idx) => ({
        id: newId(),
        tenantId,
        eventId,
        label: `${tb.name}-${idx + 1}`,
        kind: 'single',
        seatCount: 1,
        tableId: id,
        guestId: null,
        seatedState: 'untracked',
        ...pl,
        createdAt: t,
        updatedAt: t,
      }))
      await db.chairs.bulkAdd(chairs)
      freeChairsByTable.set(id, [...chairs])
    }

    const blockRecords: FloorBlock[] = DEMO_FLOOR_BLOCKS.map((b) => {
      const id = newId()
      if (b.elementType === 'area') areaIdByLabel.set(b.label, id)
      const fitted = ensureUnclippedBlockSize(b)
      return {
        id,
        tenantId,
        eventId,
        ...b,
        width: fitted.width,
        height: fitted.height,
        rotation: 0,
        createdAt: t,
        updatedAt: t,
      }
    })
    await db.floorBlocks.bulkAdd(blockRecords)

    const guestRecords: Guest[] = []
    for (const g of DEMO_GUESTS) {
      const gid = newId()
      const tid = g.table ? (tableIds.get(g.table) ?? null) : null
      const chairIds: string[] = []
      if (tid) {
        const pool = freeChairsByTable.get(tid) ?? []
        const picked = pool.splice(0, g.people)
        for (const ch of picked) {
          chairIds.push(ch.id)
          await db.chairs.update(ch.id, { guestId: gid, updatedAt: t })
        }
      }
      guestRecords.push({
        id: gid,
        tenantId,
        eventId,
        title: g.title,
        name: g.name,
        peopleInvited: g.people,
        tier: g.tier,
        category: g.category,
        chairIds,
        tableId: tid,
        areaId: g.areaLabel ? (areaIdByLabel.get(g.areaLabel) ?? null) : null,
        isVip: g.tier === 'VIP',
        attendanceStatus: 'belum_hadir',
        note: g.note ?? '',
        isWalkIn: false,
        createdAt: t,
        updatedAt: t,
      })
    }
    await db.guests.bulkAdd(guestRecords)

    const rundownRecords: RundownItem[] = DEMO_RUNDOWN_ITEMS.map((tpl, idx) => ({
      id: newId(),
      tenantId,
      eventId,
      startTime: tpl.startTime,
      endTime: tpl.endTime,
      title: tpl.title,
      pic: tpl.pic,
      location: tpl.location,
      roleTarget: tpl.roleTarget,
      notes: tpl.notes,
      status: 'belum',
      isImportant: tpl.isImportant,
      order: idx,
      createdAt: t,
      updatedAt: t,
    }))
    await db.rundownItems.bulkAdd(rundownRecords)

    const w = await db.wedding.get(WEDDING_ID)
    await db.wedding.update(WEDDING_ID, {
      name: DEMO_WEDDING_NAME,
      date: w?.date ?? t.slice(0, 10),
      customCategories: [...DEFAULT_CATEGORIES],
      updatedAt: t,
    })

    await writeAudit({
      action: 'load_demo',
      targetType: 'system',
      summary: 'Memuat data contoh resepsi pernikahan',
      tenantId,
      eventId,
      t,
    })
  })
}
