/**
 * Lapisan database mentah (IndexedDB via Dexie) + migrasi berversi (v1 -> v2 -> v3 -> v4).
 * Hanya src/data/* yang boleh mengimpor file ini. UI tidak boleh menyentuh Dexie langsung.
 */
import Dexie, { type Table, type Transaction } from 'dexie'
import { hashPinSync } from '../lib/pinHash'
import {
  computeAroundTablePlacements,
  defaultTableDimensions,
  ensureUnclippedBlockSize,
  matchFacilityPreset,
} from './geometry'
import type {
  Arrival,
  AuditLogEntry,
  BackupFile,
  Chair,
  FloorBlock,
  FloorBlockKind,
  FloorElementType,
  FloorRoom,
  Guest,
  GuestChangeRequest,
  GuestTier,
  RundownItem,
  SeatTable,
  StaffMember,
  TableShape,
  Wedding,
} from './types'

export const DEFAULT_TENANT_ID = 'tenant-default'
export const DEFAULT_EVENT_ID = 'event-default'
export const WEDDING_ID = 'wedding'

export const DEFAULT_ADMIN_PIN = '9900'
export const DEFAULT_REGISTRASI_PIN = '1111'
export const DEFAULT_USHER_PIN = '2222'

export const nowIso = () => new Date().toISOString()
export const newId = () => crypto.randomUUID()

export const DEFAULT_WEDDING_NAME = 'Pernikahan Shefa & Adel'
export const DEFAULT_CATEGORIES = ['Keluarga Pria', 'Keluarga Wanita', 'Rekan Kerja', 'Teman', 'Tetangga']
export const DEFAULT_ROOM_ID = 'room-1'
export const DEFAULT_ROOM_NAME = 'Lantai 1'

export function buildDefaultRoom(tenantId = DEFAULT_TENANT_ID, eventId = DEFAULT_EVENT_ID, t = nowIso()): FloorRoom {
  return {
    id: DEFAULT_ROOM_ID,
    tenantId,
    eventId,
    name: DEFAULT_ROOM_NAME,
    order: 0,
    createdAt: t,
    updatedAt: t,
  }
}

function fallbackTablePos(index: number): { x: number; y: number } {
  const cols = 4
  return {
    x: 64 + (index % cols) * 240,
    y: 176 + Math.floor(index / cols) * 224,
  }
}

export function migrateGuestTier(legacy: { tier?: unknown; isVip?: unknown }): GuestTier {
  if (legacy.tier === 'VIP' || legacy.tier === 'Reguler' || legacy.tier === 'Umum') return legacy.tier
  return legacy.isVip ? 'VIP' : 'Reguler'
}

/** Klasifikasikan blok denah ke 'fasilitas' vs 'area', sekaligus lebarkan batasnya bila teks berpotensi terpotong. */
export function normalizeFloorBlockV4(
  raw: Partial<FloorBlock> & { id: string },
  tenantId: string,
  eventId: string,
  t: string,
): { block: FloorBlock; convertedToFacility: boolean } {
  const label = raw.label ?? 'Area'
  const presetMatch = matchFacilityPreset(label)
  const hadExplicitType = raw.elementType === 'fasilitas' || raw.elementType === 'area'
  const kind: FloorBlockKind = raw.kind ?? (presetMatch.isFacility ? presetMatch.kind : 'label')

  let elementType: FloorElementType
  let convertedToFacility = false

  if (hadExplicitType) {
    elementType = raw.elementType!
  } else if (kind === 'stage' || kind === 'entrance' || kind === 'catering') {
    elementType = 'fasilitas'
    convertedToFacility = true
  } else if (presetMatch.isFacility) {
    elementType = 'fasilitas'
    convertedToFacility = true
  } else {
    elementType = 'area'
  }

  const resolvedKind: FloorBlockKind =
    elementType === 'area' ? 'label' : kind === 'label' ? presetMatch.kind : kind

  const baseW = typeof raw.width === 'number' ? raw.width : 200
  const baseH = typeof raw.height === 'number' ? raw.height : 64
  const fitted = ensureUnclippedBlockSize({
    label,
    width: baseW,
    height: baseH,
    elementType,
  })

  return {
    convertedToFacility,
    block: {
      id: raw.id,
      tenantId: raw.tenantId || tenantId,
      eventId: raw.eventId || eventId,
      label,
      elementType,
      kind: resolvedKind,
      roomId: raw.roomId || DEFAULT_ROOM_ID,
      locked: Boolean(raw.locked),
      // Pertahankan anchor (x, y) kiri-atas agar posisi tidak bergeser saat batas diperlebar
      x: typeof raw.x === 'number' ? raw.x : 80,
      y: typeof raw.y === 'number' ? raw.y : 48,
      width: fitted.width,
      height: fitted.height,
      rotation: typeof raw.rotation === 'number' ? raw.rotation : 0,
      createdAt: raw.createdAt || t,
      updatedAt: fitted.expanded ? t : raw.updatedAt || t,
    },
  }
}

interface LegacyTableRecord {
  id: string
  tenantId?: string
  eventId?: string
  name: string
  capacity?: number
  roomId?: string
  locked?: boolean
  x?: number
  y?: number
  width?: number
  height?: number
  rotation?: number
  shape?: TableShape
  createdAt?: string
  updatedAt?: string
}

interface LegacyGuestRecord {
  id: string
  tenantId?: string
  eventId?: string
  title?: string
  name: string
  peopleInvited?: number
  tier?: GuestTier
  category?: string
  chairIds?: string[]
  tableId?: string | null
  isVip?: boolean
  attendanceStatus?: 'hadir' | 'belum_hadir' | 'tidak_hadir'
  areaId?: string | null
  note?: string
  isWalkIn?: boolean
  createdAt?: string
  updatedAt?: string
}

/**
 * Memigrasikan rekaman v1/v2/v3 menjadi skema terbaru v4.
 */
export function transformV2ToV3Records(input: {
  wedding: Partial<Wedding> | null
  rooms?: Partial<FloorRoom>[]
  tables: LegacyTableRecord[]
  guests: LegacyGuestRecord[]
  chairs?: Chair[]
  arrivals: Partial<Arrival>[]
  floorBlocks?: Partial<FloorBlock>[]
  rundownItems?: Partial<RundownItem>[]
  staff?: StaffMember[]
  changeRequests?: GuestChangeRequest[]
  auditLogs?: AuditLogEntry[]
  now?: string
}): {
  wedding: Wedding | null
  rooms: FloorRoom[]
  tables: SeatTable[]
  chairs: Chair[]
  guests: Guest[]
  arrivals: Arrival[]
  floorBlocks: FloorBlock[]
  rundownItems: RundownItem[]
  staff: StaffMember[]
  changeRequests: GuestChangeRequest[]
  auditLogs: AuditLogEntry[]
} {
  const t = input.now ?? nowIso()
  const tenantId = input.wedding?.tenantId || DEFAULT_TENANT_ID
  const eventId = input.wedding?.eventId || DEFAULT_EVENT_ID

  // 1. FloorBlocks -> klasifikasi Fasilitas vs Area + lebarkan batas teks tanpa menggeser anchor
  const convertedLabels: string[] = []
  const facilityIdSet = new Set<string>()
  const floorBlocks: FloorBlock[] = (input.floorBlocks ?? [])
    .filter((b): b is Partial<FloorBlock> & { id: string } => Boolean(b.id))
    .map((b) => {
      const res = normalizeFloorBlockV4(b, tenantId, eventId, t)
      if (res.convertedToFacility) convertedLabels.push(res.block.label)
      if (res.block.elementType === 'fasilitas') facilityIdSet.add(res.block.id)
      return res.block
    })

  // 2. Wedding (tanggal opsional diizinkan '')
  const wedding: Wedding | null = input.wedding
    ? {
        id: WEDDING_ID,
        tenantId,
        eventId,
        name: input.wedding.name || DEFAULT_WEDDING_NAME,
        date: input.wedding.date !== undefined ? input.wedding.date : '',
        customCategories: Array.isArray(input.wedding.customCategories)
          ? input.wedding.customCategories
          : [...DEFAULT_CATEGORIES],
        seatedTrackingEnabled: Boolean(input.wedding.seatedTrackingEnabled ?? false),
        adminPinHash: input.wedding.adminPinHash || hashPinSync(DEFAULT_ADMIN_PIN, eventId),
        convertedFacilityLabels:
          convertedLabels.length > 0
            ? Array.from(new Set([...(input.wedding.convertedFacilityLabels ?? []), ...convertedLabels]))
            : input.wedding.convertedFacilityLabels,
        createdAt: input.wedding.createdAt || t,
        updatedAt: input.wedding.updatedAt || t,
      }
    : null

  // 3. Kebutuhan kursi per meja
  const demandByTable = new Map<string, number>()
  for (const g of input.guests) {
    if (g.tableId && (!Array.isArray(g.chairIds) || g.chairIds.length === 0)) {
      const p = Math.max(1, Math.round(g.peopleInvited ?? 1))
      demandByTable.set(g.tableId, (demandByTable.get(g.tableId) ?? 0) + p)
    }
  }

  // 4. Meja
  const tables: SeatTable[] = [...input.tables].map((tb, idx) => {
    const shape: TableShape = tb.shape === 'rect' || tb.shape === 'long' ? tb.shape : 'round'
    const dims = defaultTableDimensions(shape)
    const hadDims = typeof tb.width === 'number' && typeof tb.height === 'number'
    const fb = fallbackTablePos(idx)
    const rawX = typeof tb.x === 'number' ? tb.x : fb.x
    const rawY = typeof tb.y === 'number' ? tb.y : fb.y
    const oldOuterW = shape === 'rect' ? 224 : 184
    const oldOuterH = shape === 'rect' ? 168 : 184
    const x = hadDims ? rawX : Math.round(rawX + (oldOuterW - dims.width) / 2)
    const y = hadDims ? rawY : Math.round(rawY + (oldOuterH - dims.height) / 2)
    const width = hadDims ? tb.width! : dims.width
    const height = hadDims ? tb.height! : dims.height
    const cap = Math.max(1, Math.round(tb.capacity ?? 10))
    const needed = Math.max(cap, demandByTable.get(tb.id) ?? 0)

    return {
      id: tb.id,
      tenantId: tb.tenantId || tenantId,
      eventId: tb.eventId || eventId,
      name: tb.name,
      capacity: needed,
      shape,
      roomId: tb.roomId || DEFAULT_ROOM_ID,
      locked: Boolean(tb.locked),
      x,
      y,
      width,
      height,
      rotation: typeof tb.rotation === 'number' ? tb.rotation : 0,
      createdAt: tb.createdAt || t,
      updatedAt: tb.updatedAt || t,
    }
  })

  const tableById = new Map(tables.map((tb) => [tb.id, tb]))

  // 5. Kursi
  const existingChairs: Chair[] = (input.chairs ?? []).map((c) => ({
    ...c,
    tenantId: c.tenantId || tenantId,
    eventId: c.eventId || eventId,
    roomId: c.roomId || (c.tableId ? tableById.get(c.tableId)?.roomId : undefined) || DEFAULT_ROOM_ID,
    locked: Boolean(c.locked),
    rotation: typeof c.rotation === 'number' ? c.rotation : 0,
    seatCount: c.seatCount ?? (c.kind === 'sofa' ? 2 : 1),
    seatedState: c.seatedState ?? 'untracked',
    createdAt: c.createdAt || t,
    updatedAt: c.updatedAt || t,
  }))

  const chairsByTable = new Map<string, Chair[]>()
  for (const c of existingChairs) {
    if (c.tableId) {
      const list = chairsByTable.get(c.tableId) ?? []
      list.push(c)
      chairsByTable.set(c.tableId, list)
    }
  }

  const allChairs: Chair[] = [...existingChairs]
  for (const tb of tables) {
    if (!chairsByTable.has(tb.id)) {
      const placements = computeAroundTablePlacements({
        tableX: tb.x,
        tableY: tb.y,
        tableWidth: tb.width,
        tableHeight: tb.height,
        tableRotation: tb.rotation,
        shape: tb.shape,
        count: tb.capacity,
      })
      const created: Chair[] = placements.map((pl, idx) => ({
        id: `${tb.id}-chair-${idx + 1}`,
        tenantId,
        eventId,
        label: `${tb.name}-${idx + 1}`,
        kind: 'single',
        seatCount: 1,
        tableId: tb.id,
        roomId: tb.roomId || DEFAULT_ROOM_ID,
        locked: Boolean(tb.locked),
        guestId: null,
        seatedState: 'untracked',
        x: pl.x,
        y: pl.y,
        width: pl.width,
        height: pl.height,
        rotation: pl.rotation,
        createdAt: tb.createdAt,
        updatedAt: t,
      }))
      chairsByTable.set(tb.id, created)
      allChairs.push(...created)
    }
  }

  const chairById = new Map(allChairs.map((c) => [c.id, c]))

  // 6. Arrivals
  const arrivedCountByGuest = new Map<string, number>()
  const arrivals: Arrival[] = input.arrivals
    .filter((a): a is Partial<Arrival> & { id: string; guestId: string } => Boolean(a.id && a.guestId))
    .map((a) => {
      const n = Math.max(1, Math.round(a.peopleArrived ?? 1))
      arrivedCountByGuest.set(a.guestId, (arrivedCountByGuest.get(a.guestId) ?? 0) + n)
      const ts = a.arrivedAt || a.createdAt || t
      return {
        id: a.id,
        tenantId: a.tenantId || tenantId,
        eventId: a.eventId || eventId,
        guestId: a.guestId,
        peopleArrived: n,
        arrivedAt: ts,
        createdAt: a.createdAt || ts,
        updatedAt: a.updatedAt || ts,
      }
    })

  // 7. Tamu (putuskan tautan areaId bila tadinya menunjuk ke Fasilitas, karena Area hanya untuk zona tempat duduk)
  const guests: Guest[] = input.guests.map((g) => {
    const peopleInvited = Math.max(1, Math.round(g.peopleInvited ?? 1))
    const tier = migrateGuestTier(g)
    const isVip = tier === 'VIP'
    let chairIds: string[] = Array.isArray(g.chairIds)
      ? g.chairIds.filter((cid) => chairById.has(cid))
      : []

    if (chairIds.length === 0 && g.tableId && tableById.has(g.tableId)) {
      const pool = (chairsByTable.get(g.tableId) ?? []).filter((c) => c.guestId === null)
      const picked = pool.slice(0, peopleInvited)
      for (const ch of picked) {
        ch.guestId = g.id
      }
      chairIds = picked.map((c) => c.id)
    } else {
      for (const cid of chairIds) {
        const ch = chairById.get(cid)
        if (ch) ch.guestId = g.id
      }
    }

    const firstChairTableId = chairIds.length ? (chairById.get(chairIds[0])?.tableId ?? null) : null
    const resolvedTableId = firstChairTableId ?? (g.tableId && tableById.has(g.tableId) ? g.tableId : null)

    const arrived = arrivedCountByGuest.get(g.id) ?? 0
    const attendanceStatus =
      g.attendanceStatus === 'tidak_hadir'
        ? 'tidak_hadir'
        : arrived > 0
          ? 'hadir'
          : 'belum_hadir'

    const cleanAreaId = g.areaId && !facilityIdSet.has(g.areaId) ? g.areaId : null

    return {
      id: g.id,
      tenantId: g.tenantId || tenantId,
      eventId: g.eventId || eventId,
      title: g.title,
      name: g.name,
      peopleInvited,
      tier,
      category: g.category,
      chairIds,
      tableId: resolvedTableId,
      isVip,
      attendanceStatus,
      areaId: cleanAreaId,
      note: g.note ?? '',
      isWalkIn: Boolean(g.isWalkIn),
      createdAt: g.createdAt || t,
      updatedAt: g.updatedAt || t,
    }
  })

  // 8. Staff & Requests & Logs
  const staff: StaffMember[] =
    input.staff && input.staff.length > 0
      ? input.staff.map((s) => ({
          ...s,
          tenantId: s.tenantId || tenantId,
          eventId: s.eventId || eventId,
        }))
      : buildDefaultStaff(tenantId, eventId, t)

  const changeRequests: GuestChangeRequest[] = (input.changeRequests ?? []).map((r) => ({
    ...r,
    tenantId: r.tenantId || tenantId,
    eventId: r.eventId || eventId,
  }))

  const auditLogs: AuditLogEntry[] = (input.auditLogs ?? []).map((l) => ({
    ...l,
    tenantId: l.tenantId || tenantId,
    eventId: l.eventId || eventId,
  }))

  const rooms: FloorRoom[] =
    input.rooms && input.rooms.length > 0
      ? input.rooms
          .filter((r): r is Partial<FloorRoom> & { id: string } => Boolean(r.id))
          .map((r, idx) => ({
            id: r.id,
            tenantId: r.tenantId || tenantId,
            eventId: r.eventId || eventId,
            name: r.name?.trim() || `Lantai ${idx + 1}`,
            order: typeof r.order === 'number' ? r.order : idx,
            createdAt: r.createdAt || t,
            updatedAt: r.updatedAt || t,
          }))
      : [buildDefaultRoom(tenantId, eventId, t)]

  const rundownItems: RundownItem[] = (input.rundownItems ?? [])
    .filter((item): item is Partial<RundownItem> & { id: string } => Boolean(item.id && item.title))
    .map((item, idx) => ({
      id: item.id,
      tenantId: item.tenantId || tenantId,
      eventId: item.eventId || eventId,
      startTime: typeof item.startTime === 'string' && item.startTime.trim() ? item.startTime.trim() : '18:00',
      endTime: typeof item.endTime === 'string' ? item.endTime.trim() : '',
      title: (item.title ?? '').trim() || `Sesi ${idx + 1}`,
      pic: (item.pic ?? '').trim(),
      location: (item.location ?? '').trim(),
      roleTarget:
        item.roleTarget === 'registrasi' || item.roleTarget === 'usher' || item.roleTarget === 'semua'
          ? item.roleTarget
          : 'semua',
      notes: (item.notes ?? '').trim(),
      status:
        item.status === 'berlangsung' || item.status === 'selesai' || item.status === 'belum'
          ? item.status
          : 'belum',
      isImportant: Boolean(item.isImportant),
      order: typeof item.order === 'number' ? item.order : idx,
      createdAt: item.createdAt || t,
      updatedAt: item.updatedAt || t,
    }))

  return {
    wedding,
    rooms,
    tables,
    chairs: allChairs,
    guests,
    arrivals,
    floorBlocks,
    rundownItems,
    staff,
    changeRequests,
    auditLogs,
  }
}

export function buildDefaultStaff(tenantId = DEFAULT_TENANT_ID, eventId = DEFAULT_EVENT_ID, t = nowIso()): StaffMember[] {
  return [
    {
      id: 'staff-registrasi-1',
      tenantId,
      eventId,
      name: 'Petugas Registrasi 1',
      role: 'registrasi',
      pinHash: hashPinSync(DEFAULT_REGISTRASI_PIN, eventId),
      active: true,
      createdAt: t,
      updatedAt: t,
    },
    {
      id: 'staff-usher-1',
      tenantId,
      eventId,
      name: 'Usher Utama',
      role: 'usher',
      pinHash: hashPinSync(DEFAULT_USHER_PIN, eventId),
      active: true,
      createdAt: t,
      updatedAt: t,
    },
  ]
}

export class PintuDB extends Dexie {
  wedding!: Table<Wedding, string>
  rooms!: Table<FloorRoom, string>
  guests!: Table<Guest, string>
  seatTables!: Table<SeatTable, string>
  chairs!: Table<Chair, string>
  arrivals!: Table<Arrival, string>
  floorBlocks!: Table<FloorBlock, string>
  rundownItems!: Table<RundownItem, string>
  staff!: Table<StaffMember, string>
  changeRequests!: Table<GuestChangeRequest, string>
  auditLogs!: Table<AuditLogEntry, string>

  constructor(dbName = 'pintu-db') {
    super(dbName)
    this.version(1).stores({
      wedding: 'id',
      guests: 'id, tableId, name, isWalkIn',
      seatTables: 'id, name',
      arrivals: 'id, guestId, arrivedAt',
    })
    this.version(2).stores({
      wedding: 'id',
      guests: 'id, tableId, name, isWalkIn',
      seatTables: 'id, name',
      arrivals: 'id, guestId, arrivedAt',
      floorBlocks: 'id, kind',
    })
    this.version(3)
      .stores({
        wedding: 'id, tenantId, eventId',
        guests: 'id, tenantId, eventId, tableId, tier, attendanceStatus, areaId, name, isWalkIn, *chairIds',
        seatTables: 'id, tenantId, eventId, name',
        chairs: 'id, tenantId, eventId, tableId, guestId, seatedState',
        arrivals: 'id, tenantId, eventId, guestId, arrivedAt',
        floorBlocks: 'id, tenantId, eventId, kind',
        staff: 'id, tenantId, eventId, role, pinHash',
        auditLogs: 'id, tenantId, eventId, createdAt, actorId',
      })
      .upgrade(async (tx: Transaction) => {
        const [rawWeddings, rawTables, rawGuests, rawArrivals, rawBlocks] = await Promise.all([
          tx.table('wedding').toArray(),
          tx.table('seatTables').toArray(),
          tx.table('guests').toArray(),
          tx.table('arrivals').toArray(),
          tx.table('floorBlocks').toArray(),
        ])

        const migrated = transformV2ToV3Records({
          wedding: rawWeddings[0] ?? null,
          tables: rawTables,
          guests: rawGuests,
          arrivals: rawArrivals,
          floorBlocks: rawBlocks,
        })

        if (migrated.wedding) await tx.table('wedding').put(migrated.wedding)
        if (migrated.tables.length) await tx.table('seatTables').bulkPut(migrated.tables)
        if (migrated.chairs.length) await tx.table('chairs').bulkPut(migrated.chairs)
        if (migrated.guests.length) await tx.table('guests').bulkPut(migrated.guests)
        if (migrated.arrivals.length) await tx.table('arrivals').bulkPut(migrated.arrivals)
        if (migrated.floorBlocks.length) await tx.table('floorBlocks').bulkPut(migrated.floorBlocks)
        if (migrated.staff.length) await tx.table('staff').bulkPut(migrated.staff)
      })

    // Versi 4: memisahkan Fasilitas vs Area, memperlebar blok terpotong, dan menambahkan tabel changeRequests
    this.version(4)
      .stores({
        wedding: 'id, tenantId, eventId',
        guests: 'id, tenantId, eventId, tableId, tier, attendanceStatus, areaId, name, isWalkIn, *chairIds',
        seatTables: 'id, tenantId, eventId, name',
        chairs: 'id, tenantId, eventId, tableId, guestId, seatedState',
        arrivals: 'id, tenantId, eventId, guestId, arrivedAt',
        floorBlocks: 'id, tenantId, eventId, elementType, kind',
        staff: 'id, tenantId, eventId, role, pinHash',
        changeRequests: 'id, tenantId, eventId, guestId, status, requestedAt',
        auditLogs: 'id, tenantId, eventId, createdAt, actorId',
      })
      .upgrade(async (tx: Transaction) => {
        const [rawWeddings, rawBlocks, rawGuests] = await Promise.all([
          tx.table('wedding').toArray(),
          tx.table('floorBlocks').toArray(),
          tx.table('guests').toArray(),
        ])
        const w = (rawWeddings[0] as Wedding | undefined) ?? null
        const tenantId = w?.tenantId || DEFAULT_TENANT_ID
        const eventId = w?.eventId || DEFAULT_EVENT_ID
        const t = nowIso()

        const converted: string[] = []
        const facilityIds = new Set<string>()
        const nextBlocks: FloorBlock[] = []

        for (const rb of rawBlocks) {
          const res = normalizeFloorBlockV4(rb, tenantId, eventId, t)
          if (res.convertedToFacility) converted.push(res.block.label)
          if (res.block.elementType === 'fasilitas') facilityIds.add(res.block.id)
          nextBlocks.push(res.block)
        }
        if (nextBlocks.length) {
          await tx.table('floorBlocks').bulkPut(nextBlocks)
        }

        if (facilityIds.size > 0) {
          for (const g of rawGuests as Guest[]) {
            if (g.areaId && facilityIds.has(g.areaId)) {
              await tx.table('guests').update(g.id, { areaId: null, updatedAt: t })
            }
          }
        }

        if (w && converted.length > 0) {
          const merged = Array.from(new Set([...(w.convertedFacilityLabels ?? []), ...converted]))
          await tx.table('wedding').update(WEDDING_ID, {
            convertedFacilityLabels: merged,
            updatedAt: t,
          })
        }
      })

    // Versi 5: mendukung multi-lantai / multi-ruangan (rooms) serta properti kunci elemen (locked)
    this.version(5)
      .stores({
        wedding: 'id, tenantId, eventId',
        rooms: 'id, tenantId, eventId, order',
        guests: 'id, tenantId, eventId, tableId, tier, attendanceStatus, areaId, name, isWalkIn, *chairIds',
        seatTables: 'id, tenantId, eventId, roomId, name',
        chairs: 'id, tenantId, eventId, roomId, tableId, guestId, seatedState',
        arrivals: 'id, tenantId, eventId, guestId, arrivedAt',
        floorBlocks: 'id, tenantId, eventId, roomId, elementType, kind',
        staff: 'id, tenantId, eventId, role, pinHash',
        changeRequests: 'id, tenantId, eventId, guestId, status, requestedAt',
        auditLogs: 'id, tenantId, eventId, createdAt, actorId',
      })
      .upgrade(async (tx: Transaction) => {
        const [rawWeddings, rawRooms, rawTables, rawChairs, rawBlocks] = await Promise.all([
          tx.table('wedding').toArray(),
          tx.table('rooms').toArray(),
          tx.table('seatTables').toArray(),
          tx.table('chairs').toArray(),
          tx.table('floorBlocks').toArray(),
        ])
        const w = (rawWeddings[0] as Wedding | undefined) ?? null
        const tenantId = w?.tenantId || DEFAULT_TENANT_ID
        const eventId = w?.eventId || DEFAULT_EVENT_ID
        const t = nowIso()

        if (rawRooms.length === 0) {
          await tx.table('rooms').put(buildDefaultRoom(tenantId, eventId, t))
        }

        for (const tb of rawTables as SeatTable[]) {
          if (!tb.roomId) {
            await tx.table('seatTables').update(tb.id, { roomId: DEFAULT_ROOM_ID })
          }
        }
        for (const ch of rawChairs as Chair[]) {
          if (!ch.roomId) {
            await tx.table('chairs').update(ch.id, { roomId: DEFAULT_ROOM_ID })
          }
        }
        for (const blk of rawBlocks as FloorBlock[]) {
          if (!blk.roomId) {
            await tx.table('floorBlocks').update(blk.id, { roomId: DEFAULT_ROOM_ID })
          }
        }
      })

    // Versi 6: menambahkan tabel rundownItems (Susunan Acara / Rundown untuk Registrasi & Usher)
    this.version(6).stores({
      wedding: 'id, tenantId, eventId',
      rooms: 'id, tenantId, eventId, order',
      guests: 'id, tenantId, eventId, tableId, tier, attendanceStatus, areaId, name, isWalkIn, *chairIds',
      seatTables: 'id, tenantId, eventId, roomId, name',
      chairs: 'id, tenantId, eventId, roomId, tableId, guestId, seatedState',
      arrivals: 'id, tenantId, eventId, guestId, arrivedAt',
      floorBlocks: 'id, tenantId, eventId, roomId, elementType, kind',
      rundownItems: 'id, tenantId, eventId, startTime, status, order',
      staff: 'id, tenantId, eventId, role, pinHash',
      changeRequests: 'id, tenantId, eventId, guestId, status, requestedAt',
      auditLogs: 'id, tenantId, eventId, createdAt, actorId',
    })
  }
}

export const db = new PintuDB()

/** Pastikan data pernikahan (singleton) ada, perbaiki label terpotong pada pemuatan, dan siapkan staf awal. */
export async function initDatabase(targetDb: PintuDB = db): Promise<void> {
  try {
    if (typeof navigator !== 'undefined') await navigator.storage?.persist?.()
  } catch {
    /* abaikan */
  }
  const t = nowIso()
  const existing = await targetDb.wedding.get(WEDDING_ID)
  if (!existing) {
    await targetDb.wedding.put({
      id: WEDDING_ID,
      tenantId: DEFAULT_TENANT_ID,
      eventId: DEFAULT_EVENT_ID,
      name: DEFAULT_WEDDING_NAME,
      date: '', // Tanggal acara opsional; bila kosong, Denah otomatis mulai di "Atur Denah"
      customCategories: [...DEFAULT_CATEGORIES],
      seatedTrackingEnabled: false,
      adminPinHash: hashPinSync(DEFAULT_ADMIN_PIN, DEFAULT_EVENT_ID),
      createdAt: t,
      updatedAt: t,
    })
  } else {
    const patch: Partial<Wedding> = {}
    if (existing.name === 'Pernikahan Kita' || existing.name === 'Pernikahan Ayu & Bagas') {
      patch.name = DEFAULT_WEDDING_NAME
    }
    if (!existing.tenantId) patch.tenantId = DEFAULT_TENANT_ID
    if (!existing.eventId) patch.eventId = DEFAULT_EVENT_ID
    if (existing.seatedTrackingEnabled === undefined) patch.seatedTrackingEnabled = false
    if (!existing.adminPinHash) {
      patch.adminPinHash = hashPinSync(DEFAULT_ADMIN_PIN, existing.eventId || DEFAULT_EVENT_ID)
    }
    if (Object.keys(patch).length > 0) {
      await targetDb.wedding.update(WEDDING_ID, { ...patch, updatedAt: t })
    }
  }

  // Pastikan setiap blok tersimpan tidak ada yang teksnya terpotong & punya elementType
  const w = await targetDb.wedding.get(WEDDING_ID)
  const tid = w?.tenantId || DEFAULT_TENANT_ID
  const eid = w?.eventId || DEFAULT_EVENT_ID
  const blocks = await targetDb.floorBlocks.toArray()
  const convertedNow: string[] = []
  for (const b of blocks) {
    const norm = normalizeFloorBlockV4(b, tid, eid, t)
    if (
      norm.block.width !== b.width ||
      norm.block.height !== b.height ||
      norm.block.elementType !== b.elementType ||
      norm.block.kind !== b.kind
    ) {
      if (norm.convertedToFacility) convertedNow.push(norm.block.label)
      await targetDb.floorBlocks.put(norm.block)
    }
  }
  if (convertedNow.length > 0 && w) {
    const merged = Array.from(new Set([...(w.convertedFacilityLabels ?? []), ...convertedNow]))
    await targetDb.wedding.update(WEDDING_ID, { convertedFacilityLabels: merged, updatedAt: t })
  }

  const staffCount = await targetDb.staff.count()
  if (staffCount === 0) {
    await targetDb.staff.bulkPut(buildDefaultStaff(tid, eid, t))
  }

  const roomCount = await targetDb.rooms.count()
  if (roomCount === 0) {
    await targetDb.rooms.put(buildDefaultRoom(tid, eid, t))
  }
}

export async function exportBackup(targetDb: PintuDB = db): Promise<BackupFile> {
  const [wedding, rooms, guests, tables, chairs, arrivals, floorBlocks, rundownItems, staff, changeRequests, auditLogs] =
    await Promise.all([
      targetDb.wedding.get(WEDDING_ID),
      targetDb.rooms.toArray(),
      targetDb.guests.toArray(),
      targetDb.seatTables.toArray(),
      targetDb.chairs.toArray(),
      targetDb.arrivals.toArray(),
      targetDb.floorBlocks.toArray(),
      targetDb.rundownItems.toArray(),
      targetDb.staff.toArray(),
      targetDb.changeRequests.toArray(),
      targetDb.auditLogs.toArray(),
    ])
  return {
    app: 'pintu',
    version: 6,
    exportedAt: nowIso(),
    wedding: wedding ?? null,
    rooms,
    guests,
    tables,
    chairs,
    arrivals,
    floorBlocks,
    rundownItems,
    staff,
    changeRequests,
    auditLogs,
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
  if (b.chairs !== undefined && !Array.isArray(b.chairs)) {
    throw new Error('Format data kursi pada berkas cadangan tidak valid.')
  }
  if (b.rundownItems !== undefined && !Array.isArray(b.rundownItems)) {
    throw new Error('Format data susunan acara (rundown) pada berkas cadangan tidak valid.')
  }
  return b as BackupFile
}

export async function restoreBackup(b: BackupFile, targetDb: PintuDB = db): Promise<void> {
  const migrated = transformV2ToV3Records({
    wedding: b.wedding,
    rooms: b.rooms,
    tables: b.tables,
    guests: b.guests,
    chairs: b.chairs,
    arrivals: b.arrivals,
    floorBlocks: b.floorBlocks,
    rundownItems: b.rundownItems,
    staff: b.staff,
    changeRequests: b.changeRequests,
    auditLogs: b.auditLogs,
  })

  await targetDb.transaction(
    'rw',
    [
      targetDb.wedding,
      targetDb.rooms,
      targetDb.guests,
      targetDb.seatTables,
      targetDb.chairs,
      targetDb.arrivals,
      targetDb.floorBlocks,
      targetDb.rundownItems,
      targetDb.staff,
      targetDb.changeRequests,
      targetDb.auditLogs,
    ],
    async () => {
      await Promise.all([
        targetDb.wedding.clear(),
        targetDb.rooms.clear(),
        targetDb.guests.clear(),
        targetDb.seatTables.clear(),
        targetDb.chairs.clear(),
        targetDb.arrivals.clear(),
        targetDb.floorBlocks.clear(),
        targetDb.rundownItems.clear(),
        targetDb.staff.clear(),
        targetDb.changeRequests.clear(),
        targetDb.auditLogs.clear(),
      ])
      if (migrated.wedding) await targetDb.wedding.put({ ...migrated.wedding, id: WEDDING_ID })
      if (migrated.rooms.length) await targetDb.rooms.bulkPut(migrated.rooms)
      if (migrated.tables.length) await targetDb.seatTables.bulkPut(migrated.tables)
      if (migrated.chairs.length) await targetDb.chairs.bulkPut(migrated.chairs)
      if (migrated.guests.length) await targetDb.guests.bulkPut(migrated.guests)
      if (migrated.arrivals.length) await targetDb.arrivals.bulkPut(migrated.arrivals)
      if (migrated.floorBlocks.length) await targetDb.floorBlocks.bulkPut(migrated.floorBlocks)
      if (migrated.rundownItems.length) await targetDb.rundownItems.bulkPut(migrated.rundownItems)
      if (migrated.staff.length) await targetDb.staff.bulkPut(migrated.staff)
      if (migrated.changeRequests.length) await targetDb.changeRequests.bulkPut(migrated.changeRequests)
      if (migrated.auditLogs.length) await targetDb.auditLogs.bulkPut(migrated.auditLogs)
    },
  )
  await initDatabase(targetDb)
}

export async function clearAll(targetDb: PintuDB = db): Promise<void> {
  const w = await targetDb.wedding.get(WEDDING_ID)
  const tid = w?.tenantId || DEFAULT_TENANT_ID
  const eid = w?.eventId || DEFAULT_EVENT_ID
  const t = nowIso()
  await targetDb.transaction(
    'rw',
    [
      targetDb.rooms,
      targetDb.guests,
      targetDb.seatTables,
      targetDb.chairs,
      targetDb.arrivals,
      targetDb.floorBlocks,
      targetDb.rundownItems,
      targetDb.changeRequests,
      targetDb.auditLogs,
    ],
    async () => {
      await Promise.all([
        targetDb.rooms.clear(),
        targetDb.guests.clear(),
        targetDb.seatTables.clear(),
        targetDb.chairs.clear(),
        targetDb.arrivals.clear(),
        targetDb.floorBlocks.clear(),
        targetDb.rundownItems.clear(),
        targetDb.changeRequests.clear(),
        targetDb.auditLogs.clear(),
      ])
      await targetDb.rooms.put(buildDefaultRoom(tid, eid, t))
    },
  )
}
