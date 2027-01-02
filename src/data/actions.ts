/**
 * Tindakan operasional tingkat layar: menggabungkan perencanaan kursi lokal
 * dengan pemanggilan tulis ke database, lalu memberi hasil yang dapat langsung
 * ditampilkan (berhasil / bentrok / ditolak peran).
 */
import { getSupabase } from '../lib/supabase'
import { isRealtimeSubscribed } from '../lib/connection'
import { readSnapshot } from './cache'
import {
  checkInGuest,
  createChairs,
  assignGuestSeats,
  releaseGuestSeats,
  saveGuest,
  swapGuestSeats,
  updateEvent,
  addWalkIn,
  undoArrival,
  updateArrivalPeople,
  markGuestTidakHadir,
  restoreGuestFromTidakHadir,
  setChairSeatedState,
  type ActionResult,
  type SeatEntry,
} from './mutations'
import {
  countGuestSeats,
  countGuestSeatsOnTable,
  dominantSeatedStateForGuest,
  planLooseSeating,
  planTableSeating,
  slotsOfGuest,
} from './seating'
import {
  optimisticAttendance,
  optimisticCheckIn,
  optimisticClearChair,
  optimisticClearSlot,
  optimisticPatch,
  optimisticSeat,
  optimisticSeated,
  optimisticSeatedForGuest,
  optimisticSeatedSlots,
  optimisticUndoArrival,
  optimisticUpdateArrivalPeople,
  optimisticUnseat,
} from './optimistic'
import { requestResync } from './refresh'
import { DEFAULT_CHAIR_SIZE, getChairFreeSlotCount, getChairSlots, sofaDimensionsForSeats } from './geometry'
import { autoLayoutTableChairs } from './floorplan'
import { broadcastGuestCheckIn } from './wishes'
import { fullName } from '../lib/guests'
import type { ActiveSession } from './types'

export interface EventContext {
  eventId: string
  tenantId: string
}

export interface SeatingSnapshot {
  chairs: import('./types').Chair[]
  guests: import('./types').Guest[]
  tables: import('./types').SeatTable[]
}

export type SeatOutcome =
  | { ok: true; message: string; chairIds: string[] }
  | { ok: false; message: string; code?: string }

const CHAIR_TAKEN = 'Kursi sudah terisi oleh tamu lain. Silakan pilih kursi lain.'

function labelOf(chairs: import('./types').Chair[], ids: string[]): string {
  const labels = ids
    .map((id) => chairs.find((c) => c.id === id)?.label)
    .filter((v): v is string => Boolean(v))
  return labels.join(', ')
}

/**
 * Tempatkan tamu ke meja: pilih dudukan kosong di meja itu.
 * Konflik kursi (tablet lain menang lebih dulu) dipetakan ke pesan yang ramah.
 */
function entriesFromGuestSlots(slots: ReturnType<typeof slotsOfGuest>): SeatEntry[] {
  return slots.map((s) => ({
    chairId: s.chair.id,
    slotIndex: s.slotIndex,
    seatedState: s.slot.seatedState,
  }))
}

async function commitGuestSeatPlan(
  guest: { name: string },
  guestId: string,
  entries: SeatEntry[],
  tableId: string | null,
  data: SeatingSnapshot,
): Promise<SeatOutcome> {
  const optimistic = optimisticSeat({ guestId, tableId, entries, releaseGuest: true })
  const res = await assignGuestSeats(guestId, entries, tableId, { releaseGuest: true })
  if (!res.ok) {
    optimistic.undo()
    return { ok: false, message: res.code === 'SEAT_TAKEN' ? CHAIR_TAKEN : res.message, code: res.code }
  }
  await getSupabase().rpc('sync_guest_table', { p_guest_id: guestId })
  const labels = labelOf(data.chairs, res.data.chairIds)
  return { ok: true, chairIds: res.data.chairIds, message: `${guest.name} masuk ${labels || 'kursi ini'}` }
}

/** Tempatkan sebagian / seluruh rombongan ke meja (sinkron dengan kursi fisik di Denah). */
export async function seatGuestAtTable(
  data: SeatingSnapshot,
  guestId: string,
  tableId: string,
  opts?: { headcount?: number },
): Promise<SeatOutcome> {
  const guest = data.guests.find((g) => g.id === guestId)
  if (!guest) return { ok: false, message: 'Tamu tidak ditemukan.' }

  const already = countGuestSeats(data.chairs, guestId)
  const headcount = opts?.headcount ?? Math.max(1, guest.peopleInvited - already)
  if (headcount <= 0) {
    return { ok: false, message: 'Semua orang dalam undangan ini sudah punya kursi.' }
  }

  const chairsOfTable = data.chairs.filter((c) => c.tableId === tableId)
  const plan = planTableSeating(chairsOfTable, guestId, headcount)
  if (plan.choices.length === 0) {
    return { ok: false, message: 'Tidak ada kursi kosong di meja ini. Tambah kursi di Denah terlebih dahulu.' }
  }

  const seatedState = dominantSeatedStateForGuest(data.chairs, guestId, plan.seatedState)
  const newEntries: SeatEntry[] = plan.choices.map((c) => ({
    chairId: c.chairId,
    slotIndex: c.slotIndex,
    seatedState,
  }))
  const existing = already > 0 ? entriesFromGuestSlots(slotsOfGuest(data.chairs, guestId)) : []
  const entries = [...existing, ...newEntries]

  return commitGuestSeatPlan(guest, guestId, entries, tableId, data)
}

/**
 * Pindahkan N dudukan dari satu meja (atau kursi tanpa meja) ke meja lain,
 * atau lepaskan kembali ke daftar belum duduk bila `toTableId` null.
 */
export async function moveGuestTablePortion(
  data: SeatingSnapshot,
  guestId: string,
  fromTableId: string | null,
  toTableId: string | null,
  count: number,
): Promise<SeatOutcome> {
  const guest = data.guests.find((g) => g.id === guestId)
  if (!guest) return { ok: false, message: 'Tamu tidak ditemukan.' }

  const onFrom = slotsOfGuest(data.chairs, guestId)
    .filter((s) => (s.chair.tableId ?? null) === fromTableId)
    .sort(
      (a, b) =>
        a.chair.label.localeCompare(b.chair.label, 'id', { numeric: true }) || a.slotIndex - b.slotIndex,
    )
  const moveN = Math.min(Math.max(1, count), onFrom.length)
  if (onFrom.length === 0 || moveN <= 0) {
    return { ok: false, message: 'Tamu tidak punya kursi di asal yang dipilih.' }
  }

  const movingKeys = new Set(onFrom.slice(0, moveN).map((s) => `${s.chair.id}:${s.slotIndex}`))
  const kept = slotsOfGuest(data.chairs, guestId).filter((s) => !movingKeys.has(`${s.chair.id}:${s.slotIndex}`))

  if (toTableId === null) {
    const entries = entriesFromGuestSlots(kept)
    const tableId = kept[0]?.chair.tableId ?? null
    return commitGuestSeatPlan(
      guest,
      guestId,
      entries,
      tableId,
      data,
    ).then((r) =>
      r.ok
        ? {
            ...r,
            message: `${moveN} orang ${guest.name} dikembalikan ke daftar belum duduk`,
          }
        : r,
    )
  }

  const chairsOfTable = data.chairs.filter((c) => c.tableId === toTableId)
  const plan = planTableSeating(chairsOfTable, guestId, moveN)
  if (plan.choices.length === 0) {
    return {
      ok: false,
      message: `Tidak ada kursi kosong di meja tujuan untuk ${moveN} orang — ${onFrom.length} orang di meja asal tidak diubah.`,
    }
  }
  const placed = plan.choices.length
  const seatedState = dominantSeatedStateForGuest(data.chairs, guestId, plan.seatedState)
  const newEntries = plan.choices.map((c) => ({
    chairId: c.chairId,
    slotIndex: c.slotIndex,
    seatedState,
  }))
  const entries = [...entriesFromGuestSlots(kept), ...newEntries]
  const res = await commitGuestSeatPlan(guest, guestId, entries, toTableId, data)
  if (!res.ok) return res
  if (placed < moveN) {
    return {
      ...res,
      message: `${placed} dari ${moveN} orang ${guest.name} dipindah — sisa kursi di meja tujuan tidak mencukupi`,
    }
  }
  return { ...res, message: `${moveN} orang ${guest.name} dipindah ke meja tujuan` }
}

/** Kosongkan hanya kursi tamu di satu meja (rombongan di meja lain tidak tersentuh). */
export async function unseatGuestFromTable(
  data: SeatingSnapshot,
  guestId: string,
  tableId: string | null,
  count?: number,
): Promise<SeatOutcome> {
  const onTable = countGuestSeatsOnTable(data.chairs, guestId, tableId)
  if (onTable === 0) return { ok: false, message: 'Tamu tidak duduk di meja ini.' }
  const n = count ?? onTable
  if (n >= onTable) {
    return moveGuestTablePortion(data, guestId, tableId, null, onTable)
  }
  return moveGuestTablePortion(data, guestId, tableId, null, n)
}

/** Tempatkan tamu ke kursi/sofa tanpa meja yang paling sesuai (opsional disaring per baris). */
export async function seatGuestAtLooseChairs(
  data: SeatingSnapshot,
  guestId: string,
  roomId?: string | null,
  opts?: { headcount?: number; chairIds?: ReadonlySet<string> },
): Promise<SeatOutcome> {
  const guest = data.guests.find((g) => g.id === guestId)
  if (!guest) return { ok: false, message: 'Tamu tidak ditemukan.' }

  const already = countGuestSeats(data.chairs, guestId)
  const headcount = opts?.headcount ?? Math.max(1, guest.peopleInvited - already)

  const loose = data.chairs.filter((c) => !c.tableId && (!opts?.chairIds || opts.chairIds.has(c.id)))
  const plan = planLooseSeating(loose, guestId, headcount, roomId)
  if (plan.choices.length === 0) {
    return {
      ok: false,
      message: opts?.chairIds
        ? 'Tidak ada kursi kosong tersisa pada baris ini.'
        : 'Tidak ada kursi kosong tanpa meja di ruangan ini.',
    }
  }

  const seatedState = dominantSeatedStateForGuest(data.chairs, guestId, plan.seatedState)
  const newEntries = plan.choices.map((c) => ({
    chairId: c.chairId,
    slotIndex: c.slotIndex,
    seatedState,
  }))
  const existing = already > 0 ? entriesFromGuestSlots(slotsOfGuest(data.chairs, guestId)) : []
  const entries = [...existing, ...newEntries]
  const res = await commitGuestSeatPlan(guest, guestId, entries, null, data)
  if (!res.ok) return res
  const labels = labelOf(data.chairs, res.chairIds)
  return { ...res, message: `${guest.name} duduk di ${labels || 'kursi tanpa meja'}` }
}

/**
 * Tempatkan tamu ke satu kursi spesifik. Kursi yang masih memiliki dudukan
 * kosong dipakai; kursi yang penuh oleh tamu aktif ditolak.
 */
export async function seatGuestOnChair(
  data: SeatingSnapshot,
  guestId: string,
  targetChairId: string,
  slotIndex?: number,
): Promise<SeatOutcome> {
  const guest = data.guests.find((g) => g.id === guestId)
  const chair = data.chairs.find((c) => c.id === targetChairId)
  if (!guest || !chair) return { ok: false, message: 'Kursi atau tamu tidak ditemukan.' }

  const slots = getChairSlots(chair)
  const mine = slots.filter((s) => s.guestId === guestId).length

  // Dudukan spesifik (mis. satu slot sofa)
  if (slotIndex !== undefined) {
    const occupant = slots[slotIndex]?.guestId
    if (occupant && occupant !== guestId) {
      const other = data.guests.find((g) => g.id === occupant)
      if (other && other.attendanceStatus !== 'tidak_hadir') {
        return { ok: false, message: `Dudukan #${slotIndex + 1} sudah ditempati oleh ${other.name}.`, code: 'SEAT_TAKEN' }
      }
    }
    const slotEntries = [{ chairId: chair.id, slotIndex, seatedState: 'duduk' as const }]
    const optimisticSlot = optimisticSeat({
      guestId,
      tableId: chair.tableId,
      entries: slotEntries,
      releaseGuest: false,
    })
    if (occupant && occupant !== guestId) {
      const { error: clearErr } = await getSupabase()
        .from('chair_occupancy')
        .delete()
        .eq('chair_id', chair.id)
        .eq('slot_index', slotIndex)
      if (clearErr) {
        optimisticSlot.undo()
        return { ok: false, message: clearErr.message, code: clearErr.code ?? 'UNKNOWN' }
      }
      await getSupabase().rpc('sync_guest_table', { p_guest_id: occupant })
    }
    const res = await assignGuestSeats(guestId, slotEntries, chair.tableId, { releaseGuest: false })
    if (!res.ok) {
      optimisticSlot.undo()
      return { ok: false, message: res.code === 'SEAT_TAKEN' ? CHAIR_TAKEN : res.message, code: res.code }
    }
    return { ok: true, chairIds: [chair.id], message: `${guest.name} duduk di ${chair.label} dudukan #${slotIndex + 1}` }
  }

  const free = getChairFreeSlotCount(chair)
  if (free === 0 && mine === 0) {
    const activeOther = slots
      .map((s) => (s.guestId && s.guestId !== guestId ? data.guests.find((g) => g.id === s.guestId) : undefined))
      .find((g) => g && g.attendanceStatus !== 'tidak_hadir')
    if (activeOther) {
      return { ok: false, message: `Kursi ${chair.label} sudah ditempati oleh ${activeOther.name}.`, code: 'SEAT_TAKEN' }
    }
    // Kursi ditempati tamu Tidak Hadir (merah): alihkan dudukan pertama yang merah.
    const redSlotIdx = slots.findIndex((s) => {
      if (!s.guestId || s.guestId === guestId) return false
      const g = data.guests.find((x) => x.id === s.guestId)
      return !g || g.attendanceStatus === 'tidak_hadir'
    })
    if (redSlotIdx >= 0) {
      const absentGuestId = slots[redSlotIdx].guestId!
      const redEntries = [{ chairId: chair.id, slotIndex: redSlotIdx, seatedState: 'duduk' as const }]
      const optimisticRed = optimisticSeat({ guestId, tableId: chair.tableId, entries: redEntries })
      const { error: clearErr } = await getSupabase()
        .from('chair_occupancy')
        .delete()
        .eq('chair_id', chair.id)
        .eq('slot_index', redSlotIdx)
      if (clearErr) {
        optimisticRed.undo()
        return { ok: false, message: clearErr.message, code: clearErr.code ?? 'UNKNOWN' }
      }
      await getSupabase().rpc('sync_guest_table', { p_guest_id: absentGuestId })
      const res = await assignGuestSeats(guestId, redEntries, chair.tableId)
      if (!res.ok) {
        optimisticRed.undo()
        return { ok: false, message: res.code === 'SEAT_TAKEN' ? CHAIR_TAKEN : res.message, code: res.code }
      }
      return { ok: true, chairIds: res.data.chairIds, message: `${guest.name} dialihkan ke ${chair.label}` }
    }
    return { ok: false, message: `Kursi ${chair.label} sudah ditempati oleh tamu lain.`, code: 'SEAT_TAKEN' }
  }

  // Isi dudukan kosong pada kursi ini, lalu sambung ke kursi lain di meja yang sama bila rombongan lebih besar.
  const entries: SeatEntry[] = []
  let remaining = Math.max(1, guest.peopleInvited - mine)
  for (let i = 0; i < slots.length && remaining > 0; i++) {
    if (!slots[i].guestId) {
      entries.push({ chairId: chair.id, slotIndex: i, seatedState: 'duduk' })
      remaining--
    }
  }
  const chosenIds = [chair.id]
  if (remaining > 0 && chair.tableId) {
    const siblings = data.chairs
      .filter((c) => c.tableId === chair.tableId && c.id !== chair.id)
      .filter((c) => getChairFreeSlotCount(c) > 0)
      .sort((a, b) => a.label.localeCompare(b.label, 'id', { numeric: true }))
    for (const sibling of siblings) {
      if (remaining <= 0) break
      const siblingSlots = getChairSlots(sibling)
      for (let i = 0; i < siblingSlots.length && remaining > 0; i++) {
        if (!siblingSlots[i].guestId) {
          entries.push({ chairId: sibling.id, slotIndex: i, seatedState: 'duduk' })
          remaining--
        }
      }
      chosenIds.push(sibling.id)
    }
  }

  if (entries.length === 0) {
    return { ok: false, message: `Kursi ${chair.label} sudah ditempati.`, code: 'SEAT_TAKEN' }
  }

  const optimisticChair = optimisticSeat({ guestId, tableId: chair.tableId, entries })
  const res = await assignGuestSeats(guestId, entries, chair.tableId)
  if (!res.ok) {
    optimisticChair.undo()
    return { ok: false, message: res.code === 'SEAT_TAKEN' ? CHAIR_TAKEN : res.message, code: res.code }
  }
  return {
    ok: true,
    chairIds: res.data.chairIds,
    message: `${guest.name} ditempatkan ke ${labelOf(data.chairs, res.data.chairIds) || chair.label}`,
  }
}

/** Pindahkan SATU dudukan milik tamu ke kursi/dudukan lain, atau tukar dengan tamu lain. */
export async function moveGuestSeat(
  data: SeatingSnapshot,
  guestId: string,
  fromChairId: string,
  toChairId: string,
  fromSlotIndex?: number,
): Promise<SeatOutcome> {
  const guest = data.guests.find((g) => g.id === guestId)
  const fromChair = data.chairs.find((c) => c.id === fromChairId)
  const toChair = data.chairs.find((c) => c.id === toChairId)
  if (!guest || !fromChair || !toChair) return { ok: false, message: 'Kursi tidak ditemukan.' }
  if (fromChairId === toChairId) return { ok: true, chairIds: [toChairId], message: 'Posisi kursi tidak berubah.' }

  const fromSlots = getChairSlots(fromChair)
  const resolvedFrom =
    fromSlotIndex !== undefined && fromSlots[fromSlotIndex]?.guestId === guestId
      ? fromSlotIndex
      : fromSlots.findIndex((s) => s.guestId === guestId)
  if (resolvedFrom < 0) return { ok: false, message: 'Dudukan asal tidak ditemukan.' }

  const toSlots = getChairSlots(toChair)
  const emptyIdx = toSlots.findIndex((s) => !s.guestId)

  // Dudukan kosong tersedia: pindahkan satu orang ke sana.
  if (emptyIdx >= 0) {
    const remainingMine = fromSlots.filter((s) => s.guestId === guestId).length - 1
    const movedState = fromSlots[resolvedFrom].seatedState ?? 'untracked'
    const entries: SeatEntry[] = toSlots
      .map((s, i) => {
        if (s.guestId === guestId) {
          return { chairId: toChair.id, slotIndex: i, seatedState: s.seatedState ?? 'untracked' } as SeatEntry
        }
        if (i === emptyIdx) {
          return { chairId: toChair.id, slotIndex: i, seatedState: movedState } as SeatEntry
        }
        return null
      })
      .filter((e): e is SeatEntry => e !== null)
    // Sertakan dudukan lain milik tamu agar tidak tercabut.
    const otherSlots = slotsOfGuest(data.chairs, guestId).filter(
      (s) => !(s.chair.id === fromChair.id && s.slotIndex === resolvedFrom),
    )
    const all: SeatEntry[] = [
      ...otherSlots.map((s) => ({ chairId: s.chair.id, slotIndex: s.slotIndex, seatedState: s.slot.seatedState })),
      ...entries,
    ]
    if (remainingMine < 0) all.length = Math.max(0, all.length)
    const moveTargetTable = toChair.tableId ?? fromChair.tableId
    const optimisticMove = optimisticSeat({ guestId, tableId: moveTargetTable, entries: all })
    const res = await assignGuestSeats(guestId, all, moveTargetTable)
    if (!res.ok) {
      optimisticMove.undo()
      return { ok: false, message: res.code === 'SEAT_TAKEN' ? CHAIR_TAKEN : res.message, code: res.code }
    }
    return { ok: true, chairIds: res.data.chairIds, message: `${guest.name} dipindah ke ${toChair.label}` }
  }

  // Kursi tujuan penuh: cari tamu lain untuk ditukar.
  const occupiedIdx = toSlots.findIndex((s) => s.guestId && s.guestId !== guestId)
  if (occupiedIdx < 0) {
    return { ok: false, message: `Kursi ${toChair.label} sudah ditempati oleh ${guest.name}.`, code: 'SEAT_SAME_GUEST' }
  }
  const otherGuestId = toSlots[occupiedIdx].guestId as string
  const otherGuest = data.guests.find((g) => g.id === otherGuestId)
  if (!otherGuest) return { ok: false, message: 'Tamu pada kursi tujuan tidak ditemukan.' }

  const mineSlots = slotsOfGuest(data.chairs, guestId).map((s) =>
    s.chair.id === fromChair.id && s.slotIndex === resolvedFrom
      ? { chairId: toChair.id, slotIndex: occupiedIdx, seatedState: s.slot.seatedState }
      : { chairId: s.chair.id, slotIndex: s.slotIndex, seatedState: s.slot.seatedState },
  )
  const theirsSlots = slotsOfGuest(data.chairs, otherGuestId).map((s) =>
    s.chair.id === toChair.id && s.slotIndex === occupiedIdx
      ? { chairId: fromChair.id, slotIndex: resolvedFrom, seatedState: s.slot.seatedState }
      : { chairId: s.chair.id, slotIndex: s.slotIndex, seatedState: s.slot.seatedState },
  )

  const optimisticSwapMine = optimisticSeat({ guestId, tableId: toChair.tableId ?? fromChair.tableId, entries: mineSlots })
  const optimisticSwapTheirs = optimisticSeat({ guestId: otherGuestId, tableId: fromChair.tableId ?? toChair.tableId, entries: theirsSlots })
  const res = await swapGuestSeats(
    { guestId, entries: mineSlots },
    { guestId: otherGuestId, entries: theirsSlots },
  )
  if (!res.ok) {
    optimisticSwapTheirs.undo()
    optimisticSwapMine.undo()
    return { ok: false, message: res.message, code: res.code }
  }
  return { ok: true, chairIds: [toChair.id], message: `Kursi ${guest.name} ditukar dengan ${otherGuest.name}` }
}

/** Lepas seluruh kursi tamu. */
export async function unseatGuest(data: SeatingSnapshot, guestId: string): Promise<SeatOutcome> {
  const guest = data.guests.find((g) => g.id === guestId)
  const optimistic = optimisticUnseat(guestId)
  const res = await releaseGuestSeats(guestId)
  if (!res.ok) {
    optimistic.undo()
    return { ok: false, message: res.message, code: res.code }
  }
  return { ok: true, chairIds: [], message: `Kursi ${guest?.name ?? 'tamu'} dikosongkan` }
}

/* ------------------------------- Kehadiran ------------------------------- */

export interface CheckInOutcome {
  ok: boolean
  status: 'checked_in' | 'already_checked_in' | 'error'
  message: string
  arrivalId?: string
  confirmedAt?: string
  /** Terisi bila perangkat lain lebih dulu mencatat kehadiran tamu ini. */
  conflict?: { confirmedBy: string; confirmedAt: string; people: number }
}

export async function checkIn(
  data: { guests: import('./types').Guest[]; arrivals: import('./types').Arrival[] },
  guestId: string,
  people: number,
  /** `true` = kedatangan susulan ("Tambah hadir"): catatan ditumpuk, boleh melebihi undangan. */
  add = false,
): Promise<CheckInOutcome> {
  const guest = data.guests.find((g) => g.id === guestId)
  // Tampilkan hasil pada frame yang sama (0ms optimistis); server tetap penentu akhir.
  const optimistic = optimisticCheckIn(guestId, people, '')
  const res = await checkInGuest(guestId, people, add)
  if (!res.ok) {
    optimistic.undo()
    return { ok: false, status: 'error', message: res.message }
  }

  if (res.data.status === 'already_checked_in') {
    // Perangkat lain lebih dulu: rekonsiliasi bedah (tanpa menghapus tambalan Realtime tamu lain)
    // dan JANGAN kirim siaran Layar Sapa ganda.
    optimistic.reconcileAlreadyCheckedIn({
      arrivalId: res.data.arrivalId,
      people: res.data.people,
      confirmedAt: res.data.confirmedAt,
      confirmedBy: res.data.confirmedBy,
    })
    return {
      ok: true,
      status: 'already_checked_in',
      confirmedAt: res.data.confirmedAt,
      message: `${guest?.name ?? res.data.guestName} sudah dicatat hadir oleh ${res.data.confirmedBy || 'perangkat lain'}.`,
      conflict: {
        confirmedBy: res.data.confirmedBy,
        confirmedAt: res.data.confirmedAt,
        people: res.data.people,
      },
    }
  }
  optimistic.confirm({
    arrivalId: res.data.arrivalId,
    people: res.data.people,
    confirmedAt: res.data.confirmedAt,
    confirmedBy: res.data.confirmedBy,
  })
  // Siaran cepat ke Layar Sapa TV agar sapaan tampil sub-detik (terdeduplikasi bersama postgres_changes).
  if (guest?.eventId) {
    const snap = readSnapshot()
    const tableName =
      guest.tableId && snap
        ? (snap.tables.find((t) => t.id === guest.tableId)?.name ?? null)
        : null
    void broadcastGuestCheckIn(guest.eventId, {
      id: res.data.arrivalId ?? `${guest.id}:${Date.now()}`,
      guestId: guest.id,
      name: fullName({ title: guest.title, name: guest.name }),
      tableName,
      isVip: guest.isVip,
    })
  }
  return {
    ok: true,
    status: 'checked_in',
    message: `${guest?.name ?? res.data.guestName} hadir (${res.data.people} orang)`,
    arrivalId: res.data.arrivalId,
    confirmedAt: res.data.confirmedAt,
  }
}

function isGuestArrivedInSnapshot(
  snap: NonNullable<ReturnType<typeof readSnapshot>>,
  guestId: string,
): boolean {
  const guest = snap.guests.find((g) => g.id === guestId)
  if (!guest || guest.attendanceStatus === 'tidak_hadir') return false
  return guest.attendanceStatus === 'hadir' || snap.arrivals.some((a) => a.guestId === guestId)
}

export async function undoCheckIn(arrivalId: string): Promise<SeatOutcome> {
  const before = readSnapshot()
  const removed = before?.arrivals.find((a) => a.id === arrivalId)
  const remainingArrivals = removed
    ? (before?.arrivals ?? []).filter((a) => a.guestId === removed.guestId && a.id !== arrivalId)
    : []

  const optimistic = optimisticUndoArrival(arrivalId)
  const res = await undoArrival(arrivalId)
  if (!res.ok) {
    optimistic.undo()
    return { ok: false, message: res.message, code: res.code }
  }
  if (removed && remainingArrivals.length === 0) {
    // Bila kedatangan terakhir dibatalkan, bersihkan juga status duduk/pergi di server.
    try {
      await getSupabase()
        .from('chair_occupancy')
        .update({ seated_state: 'untracked', seated_updated_at: null })
        .eq('guest_id', removed.guestId)
    } catch {
      /* abaikan kegagalan sinkronisasi status duduk sementara */
    }
  }
  return { ok: true, chairIds: [], message: 'Check-in dibatalkan' }
}

/**
 * Ubah jumlah orang (pax) pada catatan kedatangan yang baru dibuat (mis. tamu
 * membawa plus-one di Mode Scan). Tampil instan 0ms secara optimistis dan
 * tersinkron lewat Realtime tanpa menggandakan baris `arrivals`.
 */
export async function adjustArrivalPax(
  arrivalId: string,
  peopleArrived: number,
): Promise<SeatOutcome> {
  const safePeople = Math.max(1, Math.min(999, Math.round(peopleArrived)))
  const optimistic = optimisticUpdateArrivalPeople(arrivalId, safePeople)
  const res = await updateArrivalPeople(arrivalId, safePeople)
  if (!res.ok) {
    optimistic.undo()
    return { ok: false, message: res.message, code: res.code }
  }
  return {
    ok: true,
    chairIds: [],
    message: `Jumlah hadir diperbarui menjadi ${res.data.peopleArrived} orang`,
  }
}

export async function setGuestAttendance(
  guestId: string,
  status: 'tidak_hadir' | 'belum_hadir',
): Promise<SeatOutcome> {
  const optimistic = optimisticAttendance(guestId, status)
  const res =
    status === 'tidak_hadir' ? await markGuestTidakHadir(guestId) : await restoreGuestFromTidakHadir(guestId)
  if (!res.ok) {
    optimistic.undo()
    return { ok: false, message: res.message, code: res.code }
  }
  return {
    ok: true,
    chairIds: [],
    message:
      status === 'tidak_hadir'
        ? 'Tamu ditandai tidak hadir. Kursinya tetap disimpan (merah di Denah).'
        : 'Tamu dipulihkan ke belum hadir',
  }
}

/**
 * Tandai status duduk untuk SEMUA kursi satu tamu dalam satu ketukan.
 * Dipakai baris tamu di layar Tamu: satu ketukan mengubah seluruh rombongan,
 * tanpa menunggu satu permintaan jaringan per kursi.
 */
export async function setGuestSeatedState(guestId: string, state: 'duduk' | 'sedang_pergi' | 'untracked'): Promise<SeatOutcome> {
  if (state !== 'untracked') {
    const snap = readSnapshot()
    if (snap && !isGuestArrivedInSnapshot(snap, guestId)) {
      return { ok: false, message: 'Tamu belum hadir — tandai hadir terlebih dahulu.' }
    }
  }
  const optimistic = optimisticSeatedForGuest(guestId, state)
  const supabase = getSupabase()
  const { data, error } = await supabase
    .from('chair_occupancy')
    .update({ seated_state: state, seated_updated_at: state === 'untracked' ? null : new Date().toISOString() })
    .eq('guest_id', guestId)
    .select('chair_id')
  if (error) {
    optimistic.undo()
    return { ok: false, message: error.message, code: error.code ?? 'UNKNOWN' }
  }
  if (!isRealtimeSubscribed()) requestResync()
  return {
    ok: true,
    chairIds: Array.from(new Set((data ?? []).map((row) => String(row.chair_id)))),
    message:
      state === 'duduk'
        ? 'Ditandai sudah duduk'
        : state === 'sedang_pergi'
          ? 'Ditandai sedang pergi'
          : 'Penanda duduk dibersihkan',
  }
}

/** Tandai semua tamu hadir yang duduknya belum ditandai sebagai sudah duduk. */
export async function markAllArrivedGuestsSeated(data: SeatingSnapshot, arrivedByGuest: Map<string, number>): Promise<number> {
  const targets: { chairId: string; slotIndex?: number }[] = []
  for (const chair of data.chairs) {
    const slots = getChairSlots(chair)
    const arrivedSlots: number[] = []
    let hasUnarrivedOccupied = false
    for (let i = 0; i < slots.length; i++) {
      const guestId = slots[i].guestId
      if (!guestId) continue
      const guest = data.guests.find((g) => g.id === guestId)
      const isArrived = Boolean(
        guest &&
          guest.attendanceStatus !== 'tidak_hadir' &&
          ((arrivedByGuest.get(guestId) ?? 0) > 0 || guest.attendanceStatus === 'hadir'),
      )
      if (!isArrived) {
        hasUnarrivedOccupied = true
        continue
      }
      if (slots[i].seatedState !== 'duduk') arrivedSlots.push(i)
    }
    if (arrivedSlots.length === 0) continue
    if (!hasUnarrivedOccupied && slots.length === 1) {
      targets.push({ chairId: chair.id })
    } else {
      for (const slotIndex of arrivedSlots) targets.push({ chairId: chair.id, slotIndex })
    }
  }
  if (targets.length === 0) return 0
  const optimistic = optimisticSeatedSlots(targets, 'duduk')
  const results = await Promise.all(targets.map((t) => setChairSeatedState(t.chairId, 'duduk', t.slotIndex)))
  const updated = results.filter((r) => r.ok).length
  if (updated === 0) optimistic.undo()
  return updated
}

export async function setSeatedTracking(ctx: EventContext, enabled: boolean): Promise<ActionResult> {
  const optimistic = optimisticPatch((s) => ({
    ...s,
    event: { ...s.event, seatedTrackingEnabled: enabled },
  }))
  const res = await updateEvent(ctx.eventId, { seatedTrackingEnabled: enabled })
  if (!res.ok) optimistic.undo()
  return res
}

export async function markChairSeated(chairId: string, state: 'duduk' | 'sedang_pergi' | 'untracked', slotIndex?: number): Promise<SeatOutcome> {
  if (state !== 'untracked') {
    const snap = readSnapshot()
    if (snap) {
      const chair = snap.chairs.find((c) => c.id === chairId)
      if (chair) {
        const slots = getChairSlots(chair)
        if (slotIndex !== undefined && slotIndex !== null) {
          const gid = slots[slotIndex]?.guestId
          if (!gid || !isGuestArrivedInSnapshot(snap, gid)) {
            return { ok: false, message: 'Tamu belum hadir — tandai hadir terlebih dahulu.' }
          }
        } else {
          const occupied = slots.filter((s) => Boolean(s.guestId))
          if (occupied.length === 0 || occupied.some((s) => !s.guestId || !isGuestArrivedInSnapshot(snap, s.guestId))) {
            return { ok: false, message: 'Tamu belum hadir — tandai hadir terlebih dahulu.' }
          }
        }
      }
    }
  }
  const optimistic = optimisticSeated(chairId, state, slotIndex)
  const res = await setChairSeatedState(chairId, state, slotIndex)
  if (!res.ok) {
    optimistic.undo()
    return { ok: false, message: res.message, code: res.code }
  }
  return {
    ok: true,
    chairIds: [chairId],
    message: state === 'duduk' ? 'Ditandai sudah duduk' : state === 'sedang_pergi' ? 'Ditandai sedang pergi' : 'Penanda duduk dibersihkan',
  }
}

/* -------------------------------- Walk-in & tamu -------------------------------- */

export async function createWalkIn(input: {
  eventId: string
  name: string
  people: number
  categoryId?: string | null
  tierId?: string | null
  tableId?: string | null
}): Promise<ActionResult<{ id: string }>> {
  return addWalkIn({
    eventId: input.eventId,
    name: input.name,
    people: input.people,
    categoryId: input.categoryId,
    tierId: input.tierId,
    tableId: input.tableId,
  })
}

export async function saveGuestRecord(input: {
  eventId: string
  guest: import('./types').GuestInput
  id?: string
}): Promise<ActionResult<{ id: string }>> {
  return saveGuest(input.eventId, input.guest, input.id)
}

/**
 * Kosongkan satu dudukan kursi, atau seluruh kursi bila indeks tidak diberikan.
 * Tamu yang dilepas tidak dihapus — hanya kehilangan dudukannya.
 */
export async function releaseChairSeat(chairId: string, slotIndex?: number): Promise<SeatOutcome> {
  const supabase = getSupabase()
  const optimistic =
    slotIndex !== undefined
      ? optimisticClearSlot(chairId, slotIndex)
      : // Tanpa indeks: kosongkan semua dudukan kursi ini.
        optimisticClearChair(chairId)
  let query = supabase.from('chair_occupancy').delete().eq('chair_id', chairId)
  if (slotIndex !== undefined) query = query.eq('slot_index', slotIndex)
  const { data, error } = await query.select('guest_id')
  if (error) {
    optimistic.undo()
    return { ok: false, message: error.message, code: 'UNKNOWN' }
  }
  const affectedGuests = Array.from(new Set((data ?? []).map((row) => String(row.guest_id))))
  if (affectedGuests.length > 0) {
    await Promise.all(affectedGuests.map((gid) => supabase.rpc('sync_guest_table', { p_guest_id: gid })))
  }
  if (!isRealtimeSubscribed()) requestResync()
  return {
    ok: true,
    chairIds: [chairId],
    message: slotIndex !== undefined ? `Dudukan #${slotIndex + 1} dikosongkan` : 'Kursi dikosongkan',
  }
}

/**
 * Tambah kursi baru ke meja yang sudah ada, lalu rapikan tata letaknya.
 * Dipakai panel inspektur Denah saat menambah kursi langsung dari meja terpilih.
 */
export async function addChairsToTable(params: {
  eventId: string
  tableId: string
  chairKind: 'single' | 'sofa'
  count: number
  seatCountPerChair?: number
  roomId?: string | null
}): Promise<ActionResult<{ ids: string[] }>> {
  const size = params.chairKind === 'sofa' ? sofaDimensionsForSeats(params.seatCountPerChair ?? 3) : DEFAULT_CHAIR_SIZE
  const count = Math.max(1, Math.min(30, Math.round(params.count || 1)))
  const seats = params.chairKind === 'sofa' ? Math.max(2, Math.round(params.seatCountPerChair ?? 3)) : 1
  const res = await createChairs(
    Array.from({ length: count }, (_, index) => ({
      eventId: params.eventId,
      roomId: params.roomId ?? null,
      tableId: params.tableId,
      label: `Kursi baru ${index + 1}`,
      kind: params.chairKind,
      seatCount: seats,
      // Titik awal di tengah meja. Setelah tersimpan, `autoLayoutTableChars`
      // memindahkannya ke keliling meja — tidak pernah tertinggal menumpuk di
      // sudut kanvas (0,0) seperti sebelumnya.
      x: 0,
      y: 0,
      width: size.width,
      height: size.height,
    })),
    // Kursi baru langsung tampil di kanvas pada frame yang sama.
    { optimistic: true },
  )
  if (!res.ok) return res
  // Kapasitas meja tidak perlu dihitung ulang manual: `autoLayoutTableChairs`
  // menyusun ulang kursi DAN menyelaraskan kapasitas meja dengan jumlah
  // dudukan. Tanpa panggilan ini kursi baru akan menumpuk di satu titik.
  try {
    await autoLayoutTableChairs(params.tableId, 'around')
  } catch {
    /* Tata letak gagal bukan alasan menggagalkan penambahan kursi. */
  }
  return res
}

/** Versi ringkas untuk Denah: menempatkan tamu pada kursi tertentu. */
export async function seatGuestAtChairForDenah(
  data: SeatingSnapshot,
  guestId: string,
  targetChairId: string,
  slotIndex?: number,
): Promise<SeatOutcome> {
  return seatGuestOnChair(data, guestId, targetChairId, slotIndex)
}

/** Versi ringkas untuk Denah: memindahkan satu dudukan ke kursi lain. */
export async function relocateGuestToChair(
  data: SeatingSnapshot,
  guestId: string,
  fromChairId: string,
  toChairId: string,
  fromSlotIndex?: number,
): Promise<SeatOutcome> {
  return moveGuestSeat(data, guestId, fromChairId, toChairId, fromSlotIndex)
}

/** Apakah perangkat ini sedang boleh melakukan editan. */
export function canEdit(session: ActiveSession | null): boolean {
  return Boolean(session)
}
