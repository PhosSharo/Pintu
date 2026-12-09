/**
 * Semua pemanggilan tulis ke Postgres melewati berkas ini.
 *
 * Prinsip:
 * - Peran tetap ditegakkan RLS & trigger di database; klien hanya menyediakan
 *   pesan yang manusiawi.
 * - Bentrokan integritas (kursi terisi, sesi kalah balapan) dikembalikan sebagai
 *   hasil bertipe, bukan lemparan galat mentah.
 */
import { getSupabase } from '../lib/supabase'
import { requestResync } from './refresh'
import { isOptimisticId, optimisticPatch } from './optimistic'
import type {
  AttendanceStatus,
  ChairKind,
  EventStatus,
  EventType,
  FloorBlockKind,
  FloorElementType,
  GuestInput,
  RundownInput,
  RundownRoleTarget,
  RundownStatus,
  SeatedState,
  TableShape,
} from './types'

export type ActionResult<T = undefined> =
  | { ok: true; data: T }
  | { ok: false; code: string; message: string }

export const SEAT_TAKEN_MESSAGE = 'Kursi sudah terisi oleh tamu lain. Silakan pilih kursi lain.'

export function mapError(error: { message?: string | null; code?: string | null } | null): {
  code: string
  message: string
} {
  const raw = (error?.message ?? 'Terjadi kesalahan.').trim()
  if (raw.includes('KURSI_TERISI')) return { code: 'SEAT_TAKEN', message: SEAT_TAKEN_MESSAGE }
  if (raw.includes('masih dipakai')) return { code: 'CATEGORY_IN_USE', message: raw }
  if (raw.includes('Minimal harus ada satu kategori')) return { code: 'LAST_CATEGORY', message: raw }
  if (raw.includes('Batas jumlah acara')) return { code: 'QUOTA', message: raw }
  if (raw.includes('Masa aktif akun')) {
    return { code: 'EXPIRED', message: 'Masa aktif akun telah berakhir. Hubungi admin layanan untuk memperpanjang.' }
  }
  if (raw.includes('PIN tersebut sudah dipakai')) return { code: 'PIN_TAKEN', message: raw }
  if (error?.code === '23505' || raw.includes('duplicate key')) {
    return { code: 'DUPLICATE', message: 'Data dengan nama yang sama sudah ada.' }
  }
  if (
    error?.code === '42501' ||
    raw.toLowerCase().includes('row-level security') ||
    raw.toLowerCase().includes('permission denied')
  ) {
    return { code: 'FORBIDDEN', message: 'Peran Anda tidak diizinkan melakukan tindakan ini.' }
  }
  return { code: error?.code ?? 'UNKNOWN', message: raw }
}

function fail<T = undefined>(error: { message?: string | null; code?: string | null } | null): ActionResult<T> {
  const mapped = mapError(error)
  return { ok: false, code: mapped.code, message: mapped.message }
}

/**
 * Hasil sukses standar: minta penyegaran (digabung) lalu kembalikan data.
 * Layar sudah berubah lebih dulu lewat tambalan optimistis di `actions.ts`,
 * jadi ini hanya memastikan kebenaran akhir dari server.
 */
function done<T>(data: T): ActionResult<T> {
  requestResync()
  return { ok: true, data }
}

/* ------------------------------ Acara & konfigurasi ------------------------------ */

export async function updateEvent(
  eventId: string,
  patch: Partial<{ name: string; date: string | null; type: EventType; status: EventStatus; seatedTrackingEnabled: boolean }>,
): Promise<ActionResult> {
  const body: Record<string, unknown> = {}
  if (patch.name !== undefined) body.name = patch.name.trim()
  if (patch.date !== undefined) body.date = patch.date || null
  if (patch.type !== undefined) body.type = patch.type
  if (patch.status !== undefined) body.status = patch.status
  if (patch.seatedTrackingEnabled !== undefined) body.seated_tracking_enabled = patch.seatedTrackingEnabled
  if (Object.keys(body).length === 0) return { ok: true, data: undefined }
  const { error } = await getSupabase().from('events').update(body).eq('id', eventId)
  return error ? fail(error) : done(undefined)
}

export async function createEvent(input: {
  name: string
  date?: string | null
  type: EventType
}): Promise<ActionResult<{ id: string }>> {
  const { data, error } = await getSupabase()
    .from('events')
    .insert({ name: input.name.trim(), date: input.date || null, type: input.type })
    .select('id')
    .single()
  if (error) return fail(error)
  return done({ id: String(data.id) })
}

/* -------------------------------- Kategori tamu -------------------------------- */

async function nextSortOrder(table: 'guest_categories' | 'rundown_items' | 'rooms', eventId: string): Promise<number> {
  const { data } = await getSupabase()
    .from(table)
    .select('sort_order')
    .eq('event_id', eventId)
    .order('sort_order', { ascending: false })
    .limit(1)
  return (data?.[0]?.sort_order ?? -1) + 1
}

export async function addCategory(eventId: string, name: string, color: string): Promise<ActionResult<{ id: string }>> {
  const sortOrder = await nextSortOrder('guest_categories', eventId)
  const { data, error } = await getSupabase()
    .from('guest_categories')
    .insert({ event_id: eventId, name: name.trim(), color, sort_order: sortOrder })
    .select('id')
    .single()
  if (error) return fail(error)
  return done({ id: String(data.id) })
}

export async function updateCategory(
  categoryId: string,
  patch: { name?: string; color?: string; sortOrder?: number },
): Promise<ActionResult> {
  const body: Record<string, unknown> = {}
  if (patch.name !== undefined) body.name = patch.name.trim()
  if (patch.color !== undefined) body.color = patch.color
  if (patch.sortOrder !== undefined) body.sort_order = patch.sortOrder
  const { error } = await getSupabase().from('guest_categories').update(body).eq('id', categoryId)
  return error ? fail(error) : done(undefined)
}

export async function reorderCategories(ordered: { id: string; sortOrder: number }[]): Promise<ActionResult> {
  const supabase = getSupabase()
  const results = await Promise.all(
    ordered.map((item) => supabase.from('guest_categories').update({ sort_order: item.sortOrder }).eq('id', item.id)),
  )
  const failed = results.find((r) => r.error)
  return failed?.error ? fail(failed.error) : done(undefined)
}

export async function deleteCategory(categoryId: string): Promise<ActionResult> {
  const { error } = await getSupabase().from('guest_categories').delete().eq('id', categoryId)
  return error ? fail(error) : done(undefined)
}

/** Pindahkan seluruh tamu ke kategori lain sebelum kategori lama dihapus. */
export async function reassignCategoryGuests(fromId: string, toId: string): Promise<ActionResult> {
  const { error } = await getSupabase().from('guests').update({ category_id: toId }).eq('category_id', fromId)
  return error ? fail(error) : done(undefined)
}

/* ------------------------------------- Tamu ------------------------------------- */

export async function saveGuest(
  eventId: string,
  input: GuestInput,
  id?: string,
): Promise<ActionResult<{ id: string }>> {
  const body = {
    event_id: eventId,
    title: input.title?.trim() || null,
    name: input.name.trim(),
    people_invited: Math.max(1, Math.round(input.peopleInvited) || 1),
    category_id: input.categoryId || null,
    table_id: input.tableId,
    area_id: input.areaId ?? null,
    note: input.note.trim(),
  }
  const supabase = getSupabase()
  if (id) {
    const { error } = await supabase.from('guests').update(body).eq('id', id)
    return error ? fail(error) : done({ id })
  }
  const { data, error } = await supabase
    .from('guests')
    .insert({ ...body, attendance_status: 'belum_hadir' })
    .select('id')
    .single()
  if (error) return fail(error)
  return done({ id: String(data.id) })
}

export async function deleteGuest(guestId: string): Promise<ActionResult> {
  const { error } = await getSupabase().from('guests').delete().eq('id', guestId)
  return error ? fail(error) : done(undefined)
}

export interface GuestCheckInResult {
  status: 'checked_in' | 'already_checked_in'
  guestName: string
  arrivalId?: string
  people: number
  confirmedAt: string
  confirmedBy: string
}

/**
 * Check-in dengan aturan first-write-wins: bila tamu sudah tercatat hadir oleh
 * perangkat lain, respons berisi siapa dan kapan — data pertama tidak ditimpa.
 */
export async function checkInGuest(
  guestId: string,
  people: number,
  add = false,
): Promise<ActionResult<GuestCheckInResult>> {
  const { data, error } = await getSupabase().rpc('check_in_guest', {
    p_guest_id: guestId,
    p_people: people,
    p_add: add,
  })
  if (error) return fail(error)
  const row = data as Record<string, unknown>
  return done({
    status: row.status === 'already_checked_in' ? 'already_checked_in' : 'checked_in',
    guestName: String(row.guest_name ?? ''),
    arrivalId: row.arrival_id ? String(row.arrival_id) : undefined,
    people: Number(row.people ?? people),
    confirmedAt: String(row.confirmed_at ?? new Date().toISOString()),
    confirmedBy: String(row.confirmed_by ?? ''),
  })
}

export async function undoArrival(arrivalId: string): Promise<ActionResult> {
  const { error } = await getSupabase().rpc('undo_arrival', { p_arrival_id: arrivalId })
  return error ? fail(error) : done(undefined)
}

/**
 * Menandai tamu tidak hadir. Kursi sengaja DIPERTAHANKAN supaya tampil merah
 * di Denah dan Usher dapat mengalihkannya.
 */
export async function markGuestTidakHadir(guestId: string): Promise<ActionResult> {
  const supabase = getSupabase()
  const { error } = await supabase
    .from('guests')
    .update({ attendance_status: 'tidak_hadir' as AttendanceStatus })
    .eq('id', guestId)
  if (error) return fail(error)
  const arrivalError = (await supabase.from('arrivals').delete().eq('guest_id', guestId)).error
  if (arrivalError) return fail(arrivalError)
  return done(undefined)
}

export async function restoreGuestFromTidakHadir(guestId: string): Promise<ActionResult> {
  const { error } = await getSupabase()
    .from('guests')
    .update({ attendance_status: 'belum_hadir' as AttendanceStatus })
    .eq('id', guestId)
  return error ? fail(error) : done(undefined)
}

export async function addWalkIn(input: {
  eventId: string
  title?: string
  name: string
  people: number
  categoryId?: string | null
  tableId?: string | null
}): Promise<ActionResult<{ id: string }>> {
  const created = await saveGuest(input.eventId, {
    title: input.title,
    name: input.name,
    peopleInvited: Math.max(1, Math.round(input.people) || 1),
    categoryId: input.categoryId ?? null,
    tableId: input.tableId ?? null,
    note: 'Tamu walk-in',
  })
  if (!created.ok) return created

  const supabase = getSupabase()
  const { error } = await supabase
    .from('guests')
    .update({ is_walk_in: true, attendance_status: 'hadir' })
    .eq('id', created.data.id)
  if (error) return fail(error)

  const checked = await checkInGuest(created.data.id, Math.max(1, input.people), true)
  if (!checked.ok) return checked

  const now = new Date().toISOString()
  optimisticPatch((snapshot) => {
    if (snapshot.guests.some((g) => g.id === created.data.id)) return snapshot
    const cat = input.categoryId ? snapshot.categories.find((c) => c.id === input.categoryId) : undefined
    return {
      ...snapshot,
      guests: [
        ...snapshot.guests,
        {
          id: created.data.id,
          eventId: input.eventId,
          title: input.title?.trim() || null,
          name: input.name.trim(),
          peopleInvited: Math.max(1, Math.round(input.people) || 1),
          categoryId: input.categoryId ?? null,
          category: cat?.name,
          categoryColor: cat?.color,
          tableId: input.tableId ?? null,
          areaId: null,
          isVip: Boolean(cat?.isVip),
          attendanceStatus: 'hadir',
          note: 'Tamu walk-in',
          isWalkIn: true,
          createdAt: now,
          updatedAt: now,
          chairIds: [],
          seatedState: 'untracked',
        },
      ],
    }
  })

  return created
}

/* -------------------------------- Penempatan kursi -------------------------------- */

export interface SeatEntry {
  chairId: string
  slotIndex: number
  seatedState?: SeatedState
}

/** Tempatkan tamu ke sejumlah dudukan; konflik ditegakkan database. */
export async function assignGuestSeats(
  guestId: string,
  entries: SeatEntry[],
  tableId: string | null,
  opts?: { releaseGuest?: boolean },
): Promise<ActionResult<{ chairIds: string[] }>> {
  const { data, error } = await getSupabase().rpc('apply_seat_assignments', {
    p_guest_id: guestId,
    p_entries: entries.map((e) => ({
      chair_id: e.chairId,
      slot_index: e.slotIndex,
      seated_state: e.seatedState ?? 'untracked',
    })),
    p_table_id: tableId,
    p_release_guest: opts?.releaseGuest ?? true,
  })
  if (error) return fail(error)
  return done({ chairIds: ((data as Record<string, unknown>).chair_ids as string[]) ?? [] })
}

/** Menukar dudukan dua tamu sekaligus (dipakai fitur tukar tempat). */
export async function swapGuestSeats(
  a: { guestId: string; entries: SeatEntry[] },
  b: { guestId: string; entries: SeatEntry[] },
): Promise<ActionResult> {
  const { error } = await getSupabase().rpc('swap_guest_seats', {
    p_guest_a: a.guestId,
    p_entries_a: a.entries.map((e) => ({
      chair_id: e.chairId,
      slot_index: e.slotIndex,
      seated_state: e.seatedState ?? 'untracked',
    })),
    p_guest_b: b.guestId,
    p_entries_b: b.entries.map((e) => ({
      chair_id: e.chairId,
      slot_index: e.slotIndex,
      seated_state: e.seatedState ?? 'untracked',
    })),
  })
  return error ? fail(error) : done(undefined)
}

export async function releaseGuestSeats(guestId: string): Promise<ActionResult> {
  const supabase = getSupabase()
  const { error } = await supabase.from('chair_occupancy').delete().eq('guest_id', guestId)
  if (error) return fail(error)
  const { error: tableError } = await supabase.from('guests').update({ table_id: null }).eq('id', guestId)
  return tableError ? fail(tableError) : done(undefined)
}

export async function setChairSeatedState(
  chairId: string,
  state: SeatedState,
  slotIndex?: number | null,
): Promise<ActionResult> {
  const { error } = await getSupabase().rpc('set_seated_state', {
    p_chair_id: chairId,
    p_state: state,
    p_slot_index: slotIndex ?? null,
  })
  return error ? fail(error) : done(undefined)
}

/* --------------------------------- Meja & kursi --------------------------------- */

export async function createTable(input: {
  eventId: string
  roomId: string | null
  name: string
  capacity: number
  shape: TableShape
  x: number
  y: number
  width: number
  height: number
  rotation?: number
  chairIds?: string[]
}): Promise<ActionResult<{ id: string }>> {
  const { data, error } = await getSupabase()
    .from('seat_tables')
    .insert({
      event_id: input.eventId,
      room_id: input.roomId,
      name: input.name.trim(),
      capacity: Math.max(0, Math.round(input.capacity)),
      shape: input.shape,
      x: input.x,
      y: input.y,
      width: input.width,
      height: input.height,
      rotation: input.rotation ?? 0,
    })
    .select('id')
    .single()
  if (error) return fail(error)

  if (input.chairIds?.length) {
    const { error: attachError } = await getSupabase()
      .from('chairs')
      .update({ table_id: String(data.id), room_id: input.roomId })
      .in('id', input.chairIds)
    if (attachError) return fail(attachError)
  }
  return { ok: true, data: { id: String(data.id) } }
}

export async function updateTable(
  tableId: string,
  patch: Partial<{
    name: string
    capacity: number
    shape: TableShape
    roomId: string | null
    x: number
    y: number
    width: number
    height: number
    rotation: number
    locked: boolean
  }>,
): Promise<ActionResult> {
  const body: Record<string, unknown> = {}
  if (patch.name !== undefined) body.name = patch.name.trim()
  if (patch.capacity !== undefined) body.capacity = Math.max(0, Math.round(patch.capacity))
  if (patch.shape !== undefined) body.shape = patch.shape
  if (patch.roomId !== undefined) body.room_id = patch.roomId
  if (patch.x !== undefined) body.x = patch.x
  if (patch.y !== undefined) body.y = patch.y
  if (patch.width !== undefined) body.width = patch.width
  if (patch.height !== undefined) body.height = patch.height
  if (patch.rotation !== undefined) body.rotation = patch.rotation
  if (patch.locked !== undefined) body.locked = patch.locked
  if (Object.keys(body).length === 0) return { ok: true, data: undefined }
  const { error } = await getSupabase().from('seat_tables').update(body).eq('id', tableId)
  return error ? fail(error) : done(undefined)
}

export async function deleteTable(tableId: string): Promise<ActionResult> {
  const { error } = await getSupabase().from('seat_tables').delete().eq('id', tableId)
  return error ? fail(error) : done(undefined)
}

export interface NewChairRow {
  eventId: string
  roomId: string | null
  tableId: string | null
  label: string
  kind: ChairKind
  seatCount: number
  x: number
  y: number
  width: number
  height: number
  rotation?: number
}

export async function createChairs(
  rows: NewChairRow[],
  opts?: { optimistic?: boolean },
): Promise<ActionResult<{ ids: string[] }>> {
  if (rows.length === 0) return { ok: true, data: { ids: [] } }
  const { data, error } = await getSupabase()
    .from('chairs')
    .insert(
      rows.map((r) => ({
        event_id: r.eventId,
        room_id: r.roomId,
        table_id: r.tableId,
        label: r.label,
        kind: r.kind,
        seat_count: Math.max(1, Math.round(r.seatCount)),
        x: r.x,
        y: r.y,
        width: r.width,
        height: r.height,
        rotation: r.rotation ?? 0,
      })),
    )
    .select('id')
  if (error) return fail(error)
  const ids = (data ?? []).map((r) => String(r.id))
  if (opts?.optimistic && ids.length > 0) {
    // Kursi baru muncul di kanvas tanpa menunggu penyegaran potret.
    const now = new Date().toISOString()
    optimisticPatch((snapshot) => {
      const existing = new Set(snapshot.chairs.map((c) => c.id))
      const added = ids
        .map((id, index) => {
          const row = rows[index]
          if (!row || existing.has(id)) return null
          return {
            id,
            eventId: row.eventId,
            roomId: row.roomId ?? null,
            tableId: row.tableId ?? null,
            label: row.label,
            kind: row.kind,
            seatCount: Math.max(1, Math.round(row.seatCount)),
            x: row.x,
            y: row.y,
            width: row.width,
            height: row.height,
            rotation: row.rotation ?? 0,
            locked: false,
            createdAt: now,
            updatedAt: now,
            slots: Array.from({ length: Math.max(1, Math.round(row.seatCount)) }, () => ({
              guestId: null,
              seatedState: 'untracked' as const,
            })),
            guestId: null,
            seatedState: 'untracked' as const,
          }
        })
        .filter((c): c is NonNullable<typeof c> => Boolean(c))
      return added.length > 0 ? { ...snapshot, chairs: [...snapshot.chairs, ...added] } : snapshot
    })
  }
  return { ok: true, data: { ids } }
}

export async function updateChair(
  chairId: string,
  patch: Partial<{
    label: string
    tableId: string | null
    roomId: string | null
    seatCount: number
    kind: ChairKind
    x: number
    y: number
    width: number
    height: number
    rotation: number
    locked: boolean
  }>,
): Promise<ActionResult> {
  const body: Record<string, unknown> = {}
  if (patch.label !== undefined) body.label = patch.label
  if (patch.tableId !== undefined) body.table_id = patch.tableId
  if (patch.roomId !== undefined) body.room_id = patch.roomId
  if (patch.seatCount !== undefined) body.seat_count = Math.max(1, Math.min(12, Math.round(patch.seatCount)))
  if (patch.kind !== undefined) body.kind = patch.kind
  if (patch.x !== undefined) body.x = patch.x
  if (patch.y !== undefined) body.y = patch.y
  if (patch.width !== undefined) body.width = patch.width
  if (patch.height !== undefined) body.height = patch.height
  if (patch.rotation !== undefined) body.rotation = patch.rotation
  if (patch.locked !== undefined) body.locked = patch.locked
  if (Object.keys(body).length === 0) return { ok: true, data: undefined }
  const { error } = await getSupabase().from('chairs').update(body).eq('id', chairId)
  return error ? fail(error) : done(undefined)
}

export async function updateChairsBulk(chairIds: string[], patch: { locked?: boolean; tableId?: string | null }): Promise<ActionResult> {
  if (chairIds.length === 0) return { ok: true, data: undefined }
  const body: Record<string, unknown> = {}
  if (patch.locked !== undefined) body.locked = patch.locked
  if (patch.tableId !== undefined) body.table_id = patch.tableId
  if (Object.keys(body).length === 0) return { ok: true, data: undefined }
  const { error } = await getSupabase().from('chairs').update(body).in('id', chairIds)
  return error ? fail(error) : done(undefined)
}

export async function deleteChair(chairId: string): Promise<ActionResult> {
  const { error } = await getSupabase().from('chairs').delete().eq('id', chairId)
  return error ? fail(error) : done(undefined)
}

export async function deleteChairs(chairIds: string[]): Promise<ActionResult> {
  if (chairIds.length === 0) return { ok: true, data: undefined }
  const { error } = await getSupabase().from('chairs').delete().in('id', chairIds)
  return error ? fail(error) : done(undefined)
}

/**
 * Simpan batch perubahan geometri Denah dalam SATU panggilan agar seret-lepas
 * dan undo/redo tidak membanjiri database.
 */
export interface GeometryPatch {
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

export async function applyGeometry(patch: GeometryPatch): Promise<ActionResult> {
  // Buang baris sementara hasil tambalan optimistis: id-nya belum ada di server
  // dan satu id tidak valid menggagalkan seluruh batch (uuid cast di Postgres).
  const real = <T extends { id: string }>(list: T[] | undefined): T[] =>
    (list ?? []).filter((item) => !isOptimisticId(item.id))
  const entities = [
    ...real(patch.tables).map((t) => ({ ...t, kind: 'table' as const })),
    ...real(patch.chairs).map((c) => ({ ...c, kind: 'chair' as const })),
    ...real(patch.blocks).map((b) => ({ ...b, kind: 'block' as const, block_kind: b.kind })),
  ]
  if (entities.length === 0) return { ok: true, data: undefined }
  const { error } = await getSupabase().rpc('apply_geometry', { p_entities: entities })
  return error ? fail(error) : done(undefined)
}

/* ------------------------------- Denah: ruangan & blok ------------------------------- */

export async function addRoom(eventId: string, name: string): Promise<ActionResult<{ id: string }>> {
  const sortOrder = await nextSortOrder('rooms', eventId)
  const { data, error } = await getSupabase()
    .from('rooms')
    .insert({ event_id: eventId, name: name.trim(), sort_order: sortOrder })
    .select('id')
    .single()
  if (error) return fail(error)
  return done({ id: String(data.id) })
}

export async function renameRoom(roomId: string, name: string): Promise<ActionResult> {
  const { error } = await getSupabase().from('rooms').update({ name: name.trim() }).eq('id', roomId)
  return error ? fail(error) : done(undefined)
}

export async function deleteRoom(roomId: string): Promise<ActionResult> {
  const { error } = await getSupabase().from('rooms').delete().eq('id', roomId)
  return error ? fail(error) : done(undefined)
}

export async function addBlock(input: {
  eventId: string
  roomId: string | null
  label: string
  elementType: FloorElementType
  kind: FloorBlockKind
  x: number
  y: number
  width: number
  height: number
  rotation?: number
}): Promise<ActionResult<{ id: string }>> {
  const { data, error } = await getSupabase()
    .from('floor_blocks')
    .insert({
      event_id: input.eventId,
      room_id: input.roomId,
      label: input.label.trim() || (input.elementType === 'fasilitas' ? 'Fasilitas' : 'Area'),
      element_type: input.elementType,
      kind: input.kind,
      x: input.x,
      y: input.y,
      width: input.width,
      height: input.height,
      rotation: input.rotation ?? 0,
    })
    .select('id')
    .single()
  if (error) return fail(error)
  return done({ id: String(data.id) })
}

export async function updateBlock(
  blockId: string,
  patch: Partial<{
    label: string
    elementType: FloorElementType
    kind: FloorBlockKind
    x: number
    y: number
    width: number
    height: number
    rotation: number
    locked: boolean
  }>,
): Promise<ActionResult> {
  const body: Record<string, unknown> = {}
  if (patch.label !== undefined) body.label = patch.label
  if (patch.elementType !== undefined) body.element_type = patch.elementType
  if (patch.kind !== undefined) body.kind = patch.kind
  if (patch.x !== undefined) body.x = patch.x
  if (patch.y !== undefined) body.y = patch.y
  if (patch.width !== undefined) body.width = patch.width
  if (patch.height !== undefined) body.height = patch.height
  if (patch.rotation !== undefined) body.rotation = patch.rotation
  if (patch.locked !== undefined) body.locked = patch.locked
  if (Object.keys(body).length === 0) return { ok: true, data: undefined }
  const { error } = await getSupabase().from('floor_blocks').update(body).eq('id', blockId)
  return error ? fail(error) : done(undefined)
}

export async function deleteBlock(blockId: string): Promise<ActionResult> {
  const { error } = await getSupabase().from('floor_blocks').delete().eq('id', blockId)
  return error ? fail(error) : done(undefined)
}

/* -------------------------------------- Rundown -------------------------------------- */

export async function saveRundownItem(
  eventId: string,
  input: RundownInput,
  id?: string,
): Promise<ActionResult<{ id: string }>> {
  const body = {
    event_id: eventId,
    start_time: input.startTime || '18:00',
    end_time: input.endTime ?? '',
    title: input.title.trim(),
    pic: (input.pic ?? '').trim(),
    location: (input.location ?? '').trim(),
    role_target: (input.roleTarget ?? 'semua') as RundownRoleTarget,
    notes: (input.notes ?? '').trim(),
    status: (input.status ?? 'belum') as RundownStatus,
    is_important: Boolean(input.isImportant),
  }
  const supabase = getSupabase()
  if (id) {
    const { error } = await supabase.from('rundown_items').update(body).eq('id', id)
    return error ? fail(error) : done({ id })
  }
  const sortOrder = await nextSortOrder('rundown_items', eventId)
  const { data, error } = await supabase
    .from('rundown_items')
    .insert({ ...body, sort_order: sortOrder })
    .select('id')
    .single()
  if (error) return fail(error)
  return done({ id: String(data.id) })
}

/**
 * Memulai satu sesi sebagai "berlangsung" otomatis menyelesaikan sesi lain,
 * sehingga hanya ada satu sesi aktif untuk seluruh tim.
 */
export async function setRundownStatus(
  eventId: string,
  id: string,
  status: RundownStatus,
  exclusive = true,
): Promise<ActionResult> {
  const supabase = getSupabase()
  if (status === 'berlangsung' && exclusive) {
    const { error } = await supabase
      .from('rundown_items')
      .update({ status: 'selesai' })
      .eq('event_id', eventId)
      .eq('status', 'berlangsung')
      .neq('id', id)
    if (error) return fail(error)
  }
  const { error } = await supabase.from('rundown_items').update({ status }).eq('id', id)
  return error ? fail(error) : done(undefined)
}

export async function resetRundownStatuses(eventId: string): Promise<ActionResult> {
  const { error } = await getSupabase()
    .from('rundown_items')
    .update({ status: 'belum' })
    .eq('event_id', eventId)
    .neq('status', 'belum')
  return error ? fail(error) : done(undefined)
}

export async function deleteRundownItem(id: string): Promise<ActionResult> {
  const { error } = await getSupabase().from('rundown_items').delete().eq('id', id)
  return error ? fail(error) : done(undefined)
}

export async function reorderRundownItems(ordered: { id: string; sortOrder: number }[]): Promise<ActionResult> {
  const supabase = getSupabase()
  const results = await Promise.all(
    ordered.map((item) => supabase.from('rundown_items').update({ sort_order: item.sortOrder }).eq('id', item.id)),
  )
  const failed = results.find((r) => r.error)
  return failed?.error ? fail(failed.error) : done(undefined)
}

/* ---------------------------------------- Staf ---------------------------------------- */

export async function addStaffMember(input: {
  eventId: string
  name: string
  role: 'registration' | 'usher'
  pin: string
  /** Usher Utama: satu-satunya usher yang boleh mengubah tata letak denah. */
  isLeadUsher?: boolean
}): Promise<ActionResult<{ id: string }>> {
  const { data, error } = await getSupabase().rpc('create_staff_member', {
    p_event_id: input.eventId,
    p_name: input.name.trim(),
    p_role: input.role,
    p_pin: input.pin,
    p_is_lead_usher: Boolean(input.isLeadUsher),
  })
  if (error) return fail(error)
  return done({ id: String((data as Record<string, unknown>).id) })
}

export async function resetStaffPin(staffId: string, pin: string): Promise<ActionResult> {
  const { error } = await getSupabase().rpc('reset_staff_pin', { p_staff_id: staffId, p_pin: pin })
  return error ? fail(error) : done(undefined)
}

export async function removeStaffMember(staffId: string): Promise<ActionResult> {
  const { error } = await getSupabase().rpc('delete_staff_member', { p_staff_id: staffId })
  return error ? fail(error) : done(undefined)
}

export async function updateStaffMember(
  staffId: string,
  patch: { name?: string; role?: 'registration' | 'usher'; active?: boolean; isLeadUsher?: boolean },
): Promise<ActionResult> {
  const body: Record<string, unknown> = {}
  if (patch.name !== undefined) body.name = patch.name.trim()
  if (patch.role !== undefined) body.role = patch.role
  if (patch.active !== undefined) body.active = patch.active
  if (patch.isLeadUsher !== undefined) body.is_lead_usher = patch.isLeadUsher
  if (Object.keys(body).length === 0) return { ok: true, data: undefined }
  const { error } = await getSupabase().from('staff_members').update(body).eq('id', staffId)
  return error ? fail(error) : done(undefined)
}

/* ----------------------------------- Log aktivitas ----------------------------------- */

export async function writeAudit(input: {
  eventId: string
  action: string
  targetType: string
  targetId?: string | null
  summary: string
  tenantId: string
}): Promise<void> {
  // Aktor selalu diisi server melalui trigger; klien tidak boleh memalsukannya.
  await getSupabase().from('audit_logs').insert({
    event_id: input.eventId,
    tenant_id: input.tenantId,
    action: input.action,
    target_type: input.targetType,
    target_id: input.targetId ?? null,
    summary: input.summary,
  })
}
