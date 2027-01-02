/**
 * Penerjemah baris Supabase Realtime menjadi tambalan potret acara.
 *
 * Konteks: sebelumnya setiap siaran `postgres_changes` (INSERT/UPDATE/DELETE)
 * memicu **muat ulang sepuluh tabel**. Di ballroom dengan 12 tablet dan 600
 * tamu, satu ketukan "Sudah Duduk" berarti puluhan permintaan jaringan di
 * setiap tablet — itulah akar rasa lambat yang dilaporkan usher. Sekarang satu
 * baris siaran menambal satu baris di cache, tanpa permintaan jaringan.
 *
 * Modul ini murni: menerima potret dan payload, mengembalikan potret baru
 * (atau `null` bila siaran tidak mengubah apa pun). Ia tidak menyentuh React.
 */
import {
  mapArrival,
  mapBlock,
  mapCategory,
  mapChair,
  mapEvent,
  mapOccupancy,
  mapRoom,
  mapRundown,
  mapStaff,
  mapTier,
  mapWaInviteStatus,
  type EventSnapshot,
} from './queries'
import { sortRundownItems } from './hooks'
import { isOptimisticId } from './optimistic'
import { normalizeGuestSessionScope } from '../lib/guestSession'
import type { Chair, Guest, GuestCategory, GuestTier, RsvpStatus, SeatTable } from './types'

const ID_NUMERIC_COLLATOR = new Intl.Collator('id', { numeric: true })

const mapRsvpStatus = (v: unknown): RsvpStatus =>
  v === 'attending' || v === 'declined' ? v : 'pending'

type Row = Record<string, unknown>

export type RealtimeEvent = 'INSERT' | 'UPDATE' | 'DELETE'
export interface RealtimeChange {
  table: string
  eventType: RealtimeEvent
  new: Row
  old: Row
}

const idOf = (row: Row | undefined): string => (row && row.id != null ? String(row.id) : '')

/** Ganti satu baris berdasarkan id; tambahkan bila belum ada (mis. INSERT). */
function replaceById<T extends { id: string }>(list: T[], next: T): T[] {
  const idx = list.findIndex((x) => x.id === next.id)
  if (idx === -1) return [...list, next]
  const copy = list.slice()
  copy[idx] = next
  return copy
}

function removeById<T extends { id: string }>(list: T[], id: string): T[] {
  if (!list.some((x) => x.id === id)) return list
  return list.filter((x) => x.id !== id)
}

/**
 * Hitung ulang `chairIds`/`seatedState` tiap tamu dari dudukan terkini, dan
 * segarkan nama/warna/VIP dari kategori. Tamu yang tidak berubah dikembalikan
 * dengan referensi lama supaya komponen memo tidak dirender ulang.
 */
function reclotheGuests(
  snapshot: EventSnapshot,
  occupancy = snapshot.occupancy,
  chairs = snapshot.chairs,
  categories = snapshot.categories,
  tiers = snapshot.tiers,
): Guest[] {
  const byGuest = new Map<string, { chairId: string; slotIndex: number; seatedState: Guest['seatedState'] }[]>()
  for (const occ of occupancy) {
    const list = byGuest.get(occ.guestId)
    const entry = { chairId: occ.chairId, slotIndex: occ.slotIndex, seatedState: occ.seatedState }
    if (list) list.push(entry)
    else byGuest.set(occ.guestId, [entry])
  }
  const chairById = new Map(chairs.map((c) => [c.id, c]))
  const categoryById = new Map(categories.map((c) => [c.id, c]))
  const tierById = new Map(tiers.map((t) => [t.id, t]))
  const labelOf = (e: { chairId: string }) => chairById.get(e.chairId)?.label ?? ''

  return snapshot.guests.map((g) => {
    const mine = (byGuest.get(g.id) ?? []).slice().sort((a, b) => labelOf(a).localeCompare(labelOf(b), 'id', { numeric: true }))
    const chairIds = Array.from(new Set(mine.map((o) => o.chairId)))
    const seatedState = mine.some((o) => o.seatedState === 'duduk')
      ? ('duduk' as const)
      : mine.some((o) => o.seatedState === 'sedang_pergi')
        ? ('sedang_pergi' as const)
        : ('untracked' as const)
    const category = g.categoryId ? categoryById.get(g.categoryId) : undefined
    const tier = g.tierId ? tierById.get(g.tierId) : undefined
    const next: Guest = {
      ...g,
      chairIds,
      seatedState,
      category: category?.name,
      categoryColor: category?.color,
      tier: tier?.name,
      tierColor: tier?.color,
      tierIsPriority: Boolean(tier?.isPriority),
      isVip: Boolean(category?.isVip) || Boolean(tier?.isPriority),
    }
    return sameGuest(g, next) ? g : next
  })
}

function sameGuest(a: Guest, b: Guest): boolean {
  return (
    a.seatedState === b.seatedState &&
    a.category === b.category &&
    a.categoryColor === b.categoryColor &&
    a.tier === b.tier &&
    a.tierColor === b.tierColor &&
    a.tierIsPriority === b.tierIsPriority &&
    a.isVip === b.isVip &&
    a.sessionScope === b.sessionScope &&
    a.chairIds.length === b.chairIds.length &&
    a.chairIds.every((id, i) => id === b.chairIds[i])
  )
}

function isSameGuestRecord(a: Guest, b: Guest): boolean {
  return (
    a.id === b.id &&
    a.eventId === b.eventId &&
    a.title === b.title &&
    a.name === b.name &&
    a.peopleInvited === b.peopleInvited &&
    a.categoryId === b.categoryId &&
    a.category === b.category &&
    a.categoryColor === b.categoryColor &&
    a.tierId === b.tierId &&
    a.tier === b.tier &&
    a.tierColor === b.tierColor &&
    a.tierIsPriority === b.tierIsPriority &&
    a.tableId === b.tableId &&
    a.areaId === b.areaId &&
    a.isVip === b.isVip &&
    a.attendanceStatus === b.attendanceStatus &&
    a.note === b.note &&
    a.isWalkIn === b.isWalkIn &&
    a.inviteToken === b.inviteToken &&
    a.phoneWa === b.phoneWa &&
    a.sessionScope === b.sessionScope &&
    a.waInviteStatus === b.waInviteStatus &&
    a.waSentAt === b.waSentAt &&
    a.rsvpStatus === b.rsvpStatus &&
    a.rsvpPax === b.rsvpPax &&
    a.rsvpNote === b.rsvpNote &&
    a.rsvpAt === b.rsvpAt &&
    a.souvenirClaimed === b.souvenirClaimed &&
    a.giftNote === b.giftNote &&
    (a.checkedInAt ?? null) === (b.checkedInAt ?? null) &&
    a.updatedAt === b.updatedAt &&
    a.seatedState === b.seatedState &&
    a.chairIds.length === b.chairIds.length &&
    a.chairIds.every((id, i) => id === b.chairIds[i])
  )
}

/** Hitung `chairIds` dan `seatedState` hanya untuk SATU tamu (tanpa memindai 1.499 tamu lain). */
function computeSingleGuestSeating(
  guestId: string,
  occupancy: EventSnapshot['occupancy'],
  chairs: EventSnapshot['chairs'],
): { chairIds: string[]; seatedState: Guest['seatedState'] } {
  const mine: { chairId: string; label: string; seatedState: Guest['seatedState'] }[] = []
  let chairById: Map<string, Chair> | null = null
  for (const occ of occupancy) {
    if (occ.guestId !== guestId) continue
    if (!chairById) chairById = new Map(chairs.map((c) => [c.id, c]))
    mine.push({
      chairId: occ.chairId,
      label: chairById.get(occ.chairId)?.label ?? '',
      seatedState: occ.seatedState,
    })
  }
  if (mine.length === 0) return { chairIds: [], seatedState: 'untracked' }
  if (mine.length > 1) {
    mine.sort((a, b) => ID_NUMERIC_COLLATOR.compare(a.label, b.label))
  }
  const chairIds = Array.from(new Set(mine.map((o) => o.chairId)))
  const seatedState = mine.some((o) => o.seatedState === 'duduk')
    ? ('duduk' as const)
    : mine.some((o) => o.seatedState === 'sedang_pergi')
      ? ('sedang_pergi' as const)
      : ('untracked' as const)
  return { chairIds, seatedState }
}

/** Tambal dudukan hanya pada satu kursi yang berubah, menjaga referensi 1.499 kursi lain. */
function patchSingleChairOccupancy(
  chairs: EventSnapshot['chairs'],
  chairId: string,
  occupancy: EventSnapshot['occupancy'],
): EventSnapshot['chairs'] {
  const idx = chairs.findIndex((c) => c.id === chairId)
  if (idx === -1) return chairs
  const chair = chairs[idx]
  const bySlot = new Map<number, EventSnapshot['occupancy'][number]>()
  for (const occ of occupancy) {
    if (occ.chairId === chairId) bySlot.set(occ.slotIndex, occ)
  }
  const slots = chair.slots.map((_slot, slotIdx) => {
    const occ = bySlot.get(slotIdx)
    return occ
      ? { guestId: occ.guestId, seatedState: occ.seatedState, seatedUpdatedAt: occ.seatedUpdatedAt ?? undefined }
      : { guestId: null, seatedState: 'untracked' as const, seatedUpdatedAt: undefined }
  })
  const firstFilled = slots.find((s) => Boolean(s.guestId))
  const nextChair: Chair = {
    ...chair,
    slots,
    guestId: firstFilled?.guestId ?? null,
    seatedState: firstFilled?.seatedState ?? 'untracked',
    seatedUpdatedAt: firstFilled?.seatedUpdatedAt,
  }
  const copy = chairs.slice()
  copy[idx] = nextChair
  return copy
}

/** Segarkan `chairIds`/`seatedState` hanya pada 1-2 tamu yang terdampak perubahan dudukan. */
function patchAffectedGuestsSeating(
  guests: Guest[],
  affectedGuestIds: ReadonlySet<string>,
  occupancy: EventSnapshot['occupancy'],
  chairs: EventSnapshot['chairs'],
): Guest[] {
  if (affectedGuestIds.size === 0) return guests
  let copy: Guest[] | null = null
  for (let i = 0; i < guests.length; i++) {
    const g = guests[i]
    if (!affectedGuestIds.has(g.id)) continue
    const seating = computeSingleGuestSeating(g.id, occupancy, chairs)
    const unchanged =
      g.seatedState === seating.seatedState &&
      g.chairIds.length === seating.chairIds.length &&
      g.chairIds.every((cid, idx) => cid === seating.chairIds[idx])
    if (unchanged) continue
    if (!copy) copy = guests.slice()
    copy[i] = { ...g, chairIds: seating.chairIds, seatedState: seating.seatedState }
  }
  return copy ?? guests
}

function compareIsoDesc(a: { arrivedAt: string }, b: { arrivedAt: string }): number {
  if (a.arrivedAt === b.arrivedAt) return 0
  return b.arrivedAt > a.arrivedAt ? 1 : -1
}

/* --------------------------------- Pemetaan --------------------------------- */

function mapGuestRow(row: Row, categories: GuestCategory[], tiers: GuestTier[] = []): Guest | null {
  if (!row.id) return null
  const category = row.category_id ? categories.find((c) => c.id === String(row.category_id)) : undefined
  const tier = row.tier_id ? tiers.find((t) => t.id === String(row.tier_id)) : undefined
  return {
    id: String(row.id),
    eventId: String(row.event_id),
    title: (row.title as string | null) ?? null,
    name: typeof row.name === 'string' ? row.name : '',
    peopleInvited: Math.max(1, Number(row.people_invited ?? 1) || 1),
    categoryId: (row.category_id as string | null) ?? null,
    category: category?.name,
    categoryColor: category?.color,
    tierId: (row.tier_id as string | null) ?? null,
    tier: tier?.name,
    tierColor: tier?.color,
    tierIsPriority: Boolean(tier?.isPriority),
    tableId: (row.table_id as string | null) ?? null,
    areaId: (row.area_id as string | null) ?? null,
    isVip: Boolean(category?.isVip) || Boolean(tier?.isPriority),
    attendanceStatus:
      row.attendance_status === 'hadir' || row.attendance_status === 'tidak_hadir'
        ? row.attendance_status
        : 'belum_hadir',
    note: typeof row.note === 'string' ? row.note : '',
    isWalkIn: Boolean(row.is_walk_in),
    inviteToken: String(row.invite_token ?? ''),
    phoneWa: typeof row.phone_wa === 'string' && row.phone_wa.trim() ? row.phone_wa.trim() : null,
    sessionScope: normalizeGuestSessionScope(row.session_scope),
    waInviteStatus: mapWaInviteStatus(row.wa_invite_status, row.wa_sent_at),
    waSentAt: (row.wa_sent_at as string | null) ?? null,
    rsvpStatus: mapRsvpStatus(row.rsvp_status),
    rsvpPax: row.rsvp_pax == null ? null : Math.max(1, Number(row.rsvp_pax ?? 1) || 1),
    rsvpNote: typeof row.rsvp_note === 'string' && row.rsvp_note.trim() ? row.rsvp_note.trim() : null,
    rsvpAt: (row.rsvp_at as string | null) ?? null,
    souvenirClaimed: Boolean(row.souvenir_claimed),
    giftNote: typeof row.gift_note === 'string' && row.gift_note.trim() ? row.gift_note.trim() : null,
    checkedInAt:
      typeof row.checked_in_at === 'string' && row.checked_in_at.trim()
        ? row.checked_in_at.trim()
        : null,
    createdAt: String(row.created_at ?? ''),
    updatedAt: String(row.updated_at ?? ''),
    chairIds: [],
    seatedState: 'untracked',
  }
}

function mapTableRow(row: Row): SeatTable {
  const num = (v: unknown, fallback: number) => {
    const n = Number(v ?? fallback)
    return Number.isFinite(n) ? n : fallback
  }
  return {
    id: String(row.id),
    eventId: String(row.event_id),
    roomId: (row.room_id as string | null) ?? null,
    name: typeof row.name === 'string' ? row.name : '',
    capacity: num(row.capacity, 0),
    shape: row.shape === 'rect' || row.shape === 'long' ? row.shape : 'round',
    x: num(row.x, 0),
    y: num(row.y, 0),
    width: num(row.width, 108),
    height: num(row.height, 108),
    rotation: num(row.rotation, 0),
    locked: Boolean(row.locked),
    createdAt: String(row.created_at ?? ''),
    updatedAt: String(row.updated_at ?? ''),
  }
}

/* ------------------------------ Penerapan siaran ------------------------------ */

/**
 * Terapkan satu siaran Realtime ke potret. Mengembalikan `null` bila siaran
 * tidak menyentuh apa pun (mis. baris acara lain), sehingga cache tidak perlu
 * dirender ulang.
 */
export function applyRealtimeChange(snapshot: EventSnapshot, change: RealtimeChange): EventSnapshot | null {
  const eventId = snapshot.event.id
  const isDelete = change.eventType === 'DELETE'
  const row = isDelete ? change.old : change.new
  const id = idOf(row)
  if (!id && change.table !== 'events') return null

  switch (change.table) {
    case 'events': {
      if (id !== eventId || isDelete) return null
      return { ...snapshot, event: mapEvent(change.new) }
    }

    case 'guest_categories': {
      if (isDelete) {
        const categories = removeById(snapshot.categories, id)
        if (categories.length === snapshot.categories.length) return null
        return { ...snapshot, categories, guests: reclotheGuests(snapshot, undefined, undefined, categories) }
      }
      const category = mapCategory(change.new)
      if (category.eventId !== eventId) return null
      const categories = replaceById(snapshot.categories, category).sort((a, b) => a.sortOrder - b.sortOrder)
      return { ...snapshot, categories, guests: reclotheGuests(snapshot, undefined, undefined, categories) }
    }

    case 'guest_tiers': {
      if (isDelete) {
        const tiers = removeById(snapshot.tiers, id)
        if (tiers.length === snapshot.tiers.length) return null
        return { ...snapshot, tiers, guests: reclotheGuests(snapshot, undefined, undefined, undefined, tiers) }
      }
      const tier = mapTier(change.new)
      if (tier.eventId !== eventId) return null
      // Urutan dan penanda bawaan bisa berubah sekaligus, jadi seluruh daftar disegarkan.
      const tiers = replaceById(snapshot.tiers, tier).sort((a, b) => a.sortOrder - b.sortOrder)
      return { ...snapshot, tiers, guests: reclotheGuests(snapshot, undefined, undefined, undefined, tiers) }
    }

    case 'rooms': {
      if (isDelete) {
        const rooms = removeById(snapshot.rooms, id)
        return rooms.length === snapshot.rooms.length ? null : { ...snapshot, rooms }
      }
      const room = mapRoom(change.new)
      if (room.eventId !== eventId) return null
      return { ...snapshot, rooms: replaceById(snapshot.rooms, room).sort((a, b) => a.sortOrder - b.sortOrder) }
    }

    case 'seat_tables': {
      if (isDelete) {
        const tables = removeById(snapshot.tables, id)
        if (tables.length === snapshot.tables.length) return null
        const droppedChairIds = new Set(snapshot.chairs.filter((c) => c.tableId === id).map((c) => c.id))
        const chairs = droppedChairIds.size > 0 ? snapshot.chairs.filter((c) => !droppedChairIds.has(c.id)) : snapshot.chairs
        const occupancy = droppedChairIds.size > 0 ? snapshot.occupancy.filter((o) => !droppedChairIds.has(o.chairId)) : snapshot.occupancy
        const guestsWithNullTable = snapshot.guests.map((g) => (g.tableId === id ? { ...g, tableId: null } : g))
        return {
          ...snapshot,
          tables,
          chairs,
          occupancy,
          guests: reclotheGuests({ ...snapshot, guests: guestsWithNullTable }, occupancy, chairs),
        }
      }
      const table = mapTableRow(change.new)
      if (table.eventId !== eventId) return null
      return { ...snapshot, tables: replaceById(snapshot.tables, table) }
    }

    case 'chairs': {
      if (isDelete) {
        const chairs = removeById(snapshot.chairs, id)
        if (chairs.length === snapshot.chairs.length) return null
        const occupancy = snapshot.occupancy.filter((o) => o.chairId !== id)
        return {
          ...snapshot,
          chairs,
          occupancy,
          guests: reclotheGuests(snapshot, occupancy, chairs),
        }
      }
      const chair = mapChair(
        change.new,
        snapshot.occupancy.filter((o) => o.chairId === id),
      )
      if (chair.eventId !== eventId) return null
      const withoutOptimistic = snapshot.chairs.filter(
        (c) => !(isOptimisticId(c.id) && c.tableId === chair.tableId && c.label === chair.label),
      )
      return { ...snapshot, chairs: replaceById(withoutOptimistic, chair) }
    }

    case 'floor_blocks': {
      if (isDelete) {
        const blocks = removeById(snapshot.blocks, id)
        return blocks.length === snapshot.blocks.length ? null : { ...snapshot, blocks }
      }
      const block = mapBlock(change.new)
      if (block.eventId !== eventId) return null
      return { ...snapshot, blocks: replaceById(snapshot.blocks, block) }
    }

    case 'guests': {
      if (isDelete) {
        const guests = snapshot.guests.filter((g) => g.id !== id)
        if (guests.length === snapshot.guests.length) return null
        const removedOcc = snapshot.occupancy.filter((o) => o.guestId === id)
        const occupancy = removedOcc.length > 0 ? snapshot.occupancy.filter((o) => o.guestId !== id) : snapshot.occupancy
        const arrivals = snapshot.arrivals.filter((a) => a.guestId !== id)
        let chairs = snapshot.chairs
        if (removedOcc.length > 0) {
          const affectedChairIds = new Set(removedOcc.map((o) => o.chairId))
          for (const cid of affectedChairIds) {
            chairs = patchSingleChairOccupancy(chairs, cid, occupancy)
          }
        }
        return { ...snapshot, guests, occupancy, arrivals, chairs }
      }
      const mapped = mapGuestRow(change.new, snapshot.categories, snapshot.tiers)
      if (!mapped || mapped.eventId !== eventId) return null
      const prevIdx = snapshot.guests.findIndex((g) => g.id === mapped.id)
      if (prevIdx !== -1) {
        const existing = snapshot.guests[prevIdx]
        // Baris `guests` tidak mengubah `chair_occupancy`: pertahankan referensi
        // `chairIds` & `seatedState` milik satu tamu ini saja tanpa memindai 1.499 tamu lain.
        const patched: Guest = {
          ...mapped,
          chairIds: existing.chairIds,
          seatedState: existing.seatedState,
        }
        if (isSameGuestRecord(existing, patched)) return null
        const nextGuests = snapshot.guests.slice()
        nextGuests[prevIdx] = patched
        return { ...snapshot, guests: nextGuests }
      }
      // INSERT tamu baru (mis. walk-in dari tablet lain): hitung dudukan hanya untuk tamu ini.
      const seating = computeSingleGuestSeating(mapped.id, snapshot.occupancy, snapshot.chairs)
      const inserted: Guest = {
        ...mapped,
        chairIds: seating.chairIds,
        seatedState: seating.seatedState,
      }
      return { ...snapshot, guests: [...snapshot.guests, inserted] }
    }

    case 'chair_occupancy': {
      let occupancy = snapshot.occupancy
      let affectedChairId = ''
      const affectedGuestIds = new Set<string>()
      if (isDelete) {
        const chairId = String(change.old.chair_id ?? '')
        const slotIndex = Number(change.old.slot_index ?? -1)
        const removed = occupancy.filter(
          (o) => o.id === id || (Boolean(chairId) && o.chairId === chairId && o.slotIndex === slotIndex),
        )
        if (removed.length === 0) return null
        affectedChairId = chairId || removed[0].chairId
        for (const r of removed) affectedGuestIds.add(r.guestId)
        occupancy = occupancy.filter(
          (o) => o.id !== id && !(Boolean(chairId) && o.chairId === chairId && o.slotIndex === slotIndex),
        )
      } else {
        const occ = mapOccupancy(change.new)
        if (occ.eventId !== eventId) return null
        affectedChairId = occ.chairId
        affectedGuestIds.add(occ.guestId)
        // Ganti baris dengan id sama ATAU slot sama (termasuk entri sintetis tambalan optimistis).
        const nextOcc: EventSnapshot['occupancy'] = []
        for (const prev of occupancy) {
          if (prev.id === occ.id || (prev.chairId === occ.chairId && prev.slotIndex === occ.slotIndex)) {
            if (prev.guestId !== occ.guestId) affectedGuestIds.add(prev.guestId)
            continue
          }
          nextOcc.push(prev)
        }
        nextOcc.push(occ)
        occupancy = nextOcc
      }
      const chairs = affectedChairId
        ? patchSingleChairOccupancy(snapshot.chairs, affectedChairId, occupancy)
        : snapshot.chairs
      const guests = patchAffectedGuestsSeating(snapshot.guests, affectedGuestIds, occupancy, chairs)
      return { ...snapshot, occupancy, chairs, guests }
    }

    case 'arrivals': {
      if (isDelete) {
        const arrivals = removeById(snapshot.arrivals, id)
        return arrivals.length === snapshot.arrivals.length ? null : { ...snapshot, arrivals }
      }
      const arrival = mapArrival(change.new)
      if (arrival.eventId !== eventId) return null

      // Jika catatan identik sudah ada di cache (mis. gema dari check-in optimistis yang sudah dikonfirmasi)
      // dan tidak ada baris optimistis tersisa untuk tamu ini, hindari penyalinan/pengurutan ulang 1.500 baris.
      const existingIdx = snapshot.arrivals.findIndex((a) => a.id === arrival.id)
      const hasOptimisticForGuest = snapshot.arrivals.some(
        (a) => isOptimisticId(a.id) && a.guestId === arrival.guestId,
      )
      if (existingIdx !== -1 && !hasOptimisticForGuest) {
        const existing = snapshot.arrivals[existingIdx]
        if (
          existing.guestId === arrival.guestId &&
          existing.peopleArrived === arrival.peopleArrived &&
          existing.arrivedAt === arrival.arrivedAt &&
          existing.createdByName === arrival.createdByName
        ) {
          return null
        }
      }

      // Buang catatan sementara optimistis milik tamu ini agar jumlah hadir tidak ganda.
      const withoutOptimistic = hasOptimisticForGuest
        ? snapshot.arrivals.filter((a) => !(isOptimisticId(a.id) && a.guestId === arrival.guestId))
        : snapshot.arrivals
      const replaceIdx = withoutOptimistic.findIndex((a) => a.id === arrival.id)
      let nextArrivals: EventSnapshot['arrivals']
      if (replaceIdx === -1 && (withoutOptimistic.length === 0 || arrival.arrivedAt >= withoutOptimistic[0].arrivedAt)) {
        // Jalur cepat O(1): kedatangan terbaru langsung di posisi paling atas tanpa mengurutkan 1.500 baris.
        nextArrivals = [arrival, ...withoutOptimistic]
      } else {
        nextArrivals = replaceById(withoutOptimistic, arrival).sort(compareIsoDesc)
      }
      return {
        ...snapshot,
        arrivals: nextArrivals,
      }
    }

    case 'rundown_items': {
      if (isDelete) {
        const rundown = sortRundownItems(removeById(snapshot.rundown, id))
        return rundown.length === snapshot.rundown.length ? null : { ...snapshot, rundown }
      }
      const item = mapRundown(change.new)
      if (item.eventId !== eventId) return null
      return { ...snapshot, rundown: sortRundownItems(replaceById(snapshot.rundown, item)) }
    }

    case 'staff_members': {
      if (isDelete) {
        const staff = removeById(snapshot.staff, id)
        return staff.length === snapshot.staff.length ? null : { ...snapshot, staff }
      }
      const member = mapStaff(change.new)
      if (member.eventId !== eventId) return null
      return { ...snapshot, staff: replaceById(snapshot.staff, member) }
    }

    default:
      return null
  }
}

/** Bangun ulang dudukan tiap kursi dari tabel `chair_occupancy`. */
function reclotheChairs(chairs: EventSnapshot['chairs'], occupancy: EventSnapshot['occupancy']): EventSnapshot['chairs'] {
  const byChair = new Map<string, Map<number, EventSnapshot['occupancy'][number]>>()
  for (const occ of occupancy) {
    const map = byChair.get(occ.chairId)
    if (map) map.set(occ.slotIndex, occ)
    else byChair.set(occ.chairId, new Map([[occ.slotIndex, occ]]))
  }
  return chairs.map((chair) => {
    const map = byChair.get(chair.id)
    if (!map) {
      if (chair.guestId === null && chair.slots.every((s) => !s.guestId)) return chair
      return {
        ...chair,
        slots: chair.slots.map(() => ({ guestId: null, seatedState: 'untracked' as const, seatedUpdatedAt: undefined })),
        guestId: null,
        seatedState: 'untracked' as const,
        seatedUpdatedAt: undefined,
      }
    }
    const slots = chair.slots.map((_slot, idx) => {
      const occ = map.get(idx)
      return occ
        ? { guestId: occ.guestId, seatedState: occ.seatedState, seatedUpdatedAt: occ.seatedUpdatedAt ?? undefined }
        : { guestId: null, seatedState: 'untracked' as const, seatedUpdatedAt: undefined }
    })
    const firstFilled = slots.find((s) => Boolean(s.guestId))
    return {
      ...chair,
      slots,
      guestId: firstFilled?.guestId ?? null,
      seatedState: firstFilled?.seatedState ?? ('untracked' as const),
      seatedUpdatedAt: firstFilled?.seatedUpdatedAt,
    }
  })
}

/**
 * Selaraskan `snapshot.chairs` + `snapshot.guests` dengan dudukan pada potret.
 * Dipakai juga oleh tambalan optimistis agar satu sumber kebenaran derivasi.
 */
export function reseat(snapshot: EventSnapshot): EventSnapshot {
  const chairs = reclotheChairs(snapshot.chairs, snapshot.occupancy)
  return { ...snapshot, chairs, guests: reclotheGuests(snapshot, snapshot.occupancy, chairs) }
}

/** Susun `chair_occupancy` dari daftar kursi yang sudah ditambal (arah sebaliknya). */
export function deriveOccupancy(chairs: EventSnapshot['chairs'], eventId: string): EventSnapshot['occupancy'] {
  const out: EventSnapshot['occupancy'] = []
  for (const chair of chairs) {
    chair.slots.forEach((slot, idx) => {
      if (!slot.guestId) return
      out.push({
        id: `${chair.id}:${idx}`,
        eventId,
        chairId: chair.id,
        slotIndex: idx,
        guestId: slot.guestId,
        seatedState: slot.seatedState,
        seatedUpdatedAt: slot.seatedUpdatedAt ?? null,
      })
    })
  }
  return out
}
