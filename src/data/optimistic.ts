/**
 * Tambalan optimistis untuk potret acara.
 *
 * Prinsip tunggal: **potret ditambal pada data sumbernya** (`chairs[].slots`,
 * `guests[]`, `arrivals[]`, `occupancy[]`), lalu semua kolom turunan dihitung
 * ulang oleh helper yang sama dengan yang dipakai siaran Realtime
 * (`realtime-patch.ts`). Dengan satu jalur derivasi, tampilan lokal dan
 * tampilan perangkat lain tidak pernah berbeda bentuk.
 *
 * Setiap helper mengembalikan `{ undo }` yang dikunci ke potret **sebelum**
 * tambalan — bukan ke potret saat ini — sehingga pembalikan (galat jaringan,
 * bentrok kursi, kalah balapan check-in) mengembalikan tampilan tepat seperti
 * semula walau ada tambalan lain di antaranya. Semua perubahan tetap
 * divalidasi server; ini hanya lapisan kecepatan persepsi.
 */
import { patchSnapshot, readSnapshot } from './cache'
import { deriveOccupancy, reseat } from './realtime-patch'
import type { Arrival, Guest, SeatedState } from './types'
import type { EventSnapshot } from './queries'

/**
 * Awalan id sementara. Baris berid seperti ini hanya hidup di cache sampai
 * resync menggantinya dengan baris sungguhan, sehingga **tidak boleh** pernah
 * dikirim ke database (Postgres menolak, dan satu galat uuid menggagalkan
 * seluruh batch geometri).
 */
export const OPTIMISTIC_PREFIX = 'optimis-'

/** Benar bila id ini hanya ada di cache dan belum ada di server. */
export const isOptimisticId = (id: string): boolean => id.startsWith(OPTIMISTIC_PREFIX)

let tempSeq = 0
const tempId = (prefix: string) => `${OPTIMISTIC_PREFIX}${prefix}-${Date.now()}-${++tempSeq}`

export interface OptimisticHandle {
  /** Kembalikan tampilan ke keadaan sebelum tambalan. */
  undo: () => void
}

/** Jaring pengaman: pembalikan tidak boleh menghapus tambalan perangkat lain. */
function restore(before: EventSnapshot | undefined): void {
  if (before) patchSnapshot(() => before)
}

function withGuests(snapshot: EventSnapshot, map: (g: Guest) => Guest): EventSnapshot {
  let changed = false
  const guests = snapshot.guests.map((g) => {
    const next = map(g)
    if (next !== g) changed = true
    return next
  })
  return changed ? { ...snapshot, guests } : snapshot
}

/* ------------------------------- Kehadiran ------------------------------- */

export interface OptimisticCheckInHandle extends OptimisticHandle {
  confirmId: (realId: string) => void
  /** Selesaikan tambalan optimistis dengan data final dari server (ID asli, waktu, petugas). */
  confirm: (server: {
    arrivalId?: string
    people: number
    confirmedAt: string
    confirmedBy: string
  }) => void
  /**
   * Rekonsiliasi saat server mengembalikan `already_checked_in`:
   * hapus baris sementara tanpa menimpa tambalan Realtime milik tamu lain, dan
   * pastikan tamu tetap tampil hadir dengan stempel waktu asli dari server.
   */
  reconcileAlreadyCheckedIn: (server: {
    arrivalId?: string
    people: number
    confirmedAt: string
    confirmedBy: string
  }) => void
}

/**
 * Tandai tamu hadir secara optimistis: tambahkan catatan kedatangan sementara + set status hadir.
 * `people` adalah jumlah orang pada gelombang ini (bukan total).
 *
 * Pembalikan (`undo`) bersifat bedah per baris — TIDAK menimpa potret penuh —
 * sehingga check-in tamu lain yang masuk lewat Realtime di saat bersamaan tidak pernah hilang.
 */
export function optimisticCheckIn(
  guestId: string,
  people: number,
  actorName: string,
): OptimisticCheckInHandle {
  const before = readSnapshot()
  const prevGuest = before?.guests.find((g) => g.id === guestId)
  const prevStatus = prevGuest?.attendanceStatus ?? 'belum_hadir'
  const prevCheckedInAt = prevGuest?.checkedInAt ?? null
  const optimisticId = tempId('arrival')
  const nowIso = new Date().toISOString()
  const arrival: Arrival = {
    id: optimisticId,
    eventId: before?.event.id ?? '',
    guestId,
    peopleArrived: Math.max(1, Math.round(people)),
    arrivedAt: nowIso,
    createdByName: actorName,
  }
  patchSnapshot((snapshot) => ({
    ...withGuests(snapshot, (g) =>
      g.id === guestId && g.attendanceStatus !== 'tidak_hadir'
        ? { ...g, attendanceStatus: 'hadir', checkedInAt: g.checkedInAt ?? nowIso }
        : g,
    ),
    arrivals: [arrival, ...snapshot.arrivals],
  }))

  const confirm = (server: {
    arrivalId?: string
    people: number
    confirmedAt: string
    confirmedBy: string
  }) => {
    patchSnapshot((snapshot) => {
      const realId = server.arrivalId
      const alreadyHasReal = Boolean(realId && snapshot.arrivals.some((a) => a.id === realId))
      const arrivals = alreadyHasReal
        ? snapshot.arrivals.filter((a) => a.id !== optimisticId)
        : snapshot.arrivals.map((a) =>
            a.id === optimisticId
              ? {
                  ...a,
                  id: realId ?? a.id,
                  peopleArrived: Math.max(1, Math.round(server.people)),
                  arrivedAt: server.confirmedAt || a.arrivedAt,
                  createdByName: server.confirmedBy || a.createdByName,
                }
              : a,
          )
      return {
        ...withGuests(snapshot, (g) =>
          g.id === guestId
            ? {
                ...g,
                attendanceStatus: 'hadir',
                checkedInAt: g.checkedInAt ?? (server.confirmedAt || nowIso),
              }
            : g,
        ),
        arrivals,
      }
    })
  }

  return {
    undo: () => {
      patchSnapshot((snapshot) => {
        const remainingArrivals = snapshot.arrivals.filter((a) => a.id !== optimisticId)
        const hasOtherArrivals = remainingArrivals.some((a) => a.guestId === guestId)
        return {
          ...withGuests(snapshot, (g) => {
            if (g.id !== guestId || hasOtherArrivals) return g
            return {
              ...g,
              attendanceStatus: prevStatus,
              checkedInAt: prevCheckedInAt,
            }
          }),
          arrivals: remainingArrivals,
        }
      })
    },
    confirmId: (realId: string) => {
      patchSnapshot((snapshot) => {
        if (snapshot.arrivals.some((a) => a.id === realId)) {
          return { ...snapshot, arrivals: snapshot.arrivals.filter((a) => a.id !== optimisticId) }
        }
        return {
          ...snapshot,
          arrivals: snapshot.arrivals.map((a) => (a.id === optimisticId ? { ...a, id: realId } : a)),
        }
      })
    },
    confirm,
    reconcileAlreadyCheckedIn: (server) => {
      patchSnapshot((snapshot) => {
        const hasRealArrival = snapshot.arrivals.some(
          (a) => a.guestId === guestId && !isOptimisticId(a.id),
        )
        const arrivals = hasRealArrival
          ? snapshot.arrivals.filter((a) => a.id !== optimisticId)
          : snapshot.arrivals.map((a) =>
              a.id === optimisticId
                ? {
                    ...a,
                    id: server.arrivalId ?? a.id,
                    peopleArrived: Math.max(1, Math.round(server.people)),
                    arrivedAt: server.confirmedAt || a.arrivedAt,
                    createdByName: server.confirmedBy || a.createdByName,
                  }
                : a,
            )
        return {
          ...withGuests(snapshot, (g) =>
            g.id === guestId
              ? {
                  ...g,
                  attendanceStatus: 'hadir',
                  checkedInAt: server.confirmedAt || g.checkedInAt || nowIso,
                }
              : g,
          ),
          arrivals,
        }
      })
    },
  }
}

/** Bersihkan status duduk (`seatedState = 'untracked'`) di kursi milik tamu ini. */
function resetGuestSeatedInSnapshot(snapshot: EventSnapshot, guestId: string): EventSnapshot {
  let touchedAny = false
  const chairs = snapshot.chairs.map((chair) => {
    if (!chair.slots.some((s) => s.guestId === guestId && s.seatedState !== 'untracked')) return chair
    touchedAny = true
    return {
      ...chair,
      slots: chair.slots.map((slot) =>
        slot.guestId === guestId ? { ...slot, seatedState: 'untracked' as const, seatedUpdatedAt: undefined } : slot,
      ),
    }
  })
  if (!touchedAny) return snapshot
  return reseat({ ...snapshot, chairs, occupancy: deriveOccupancy(chairs, snapshot.event.id) })
}

/** Ubah jumlah orang pada satu baris kedatangan secara bedah (tidak menimpa Realtime tamu lain). */
export function optimisticUpdateArrivalPeople(
  arrivalId: string,
  peopleArrived: number,
): OptimisticHandle {
  const safePeople = Math.max(1, Math.min(999, Math.round(peopleArrived)))
  const before = readSnapshot()
  const prevRow = before?.arrivals.find((a) => a.id === arrivalId)
  const prevPeople = prevRow?.peopleArrived
  patchSnapshot((snapshot) => ({
    ...snapshot,
    arrivals: snapshot.arrivals.map((a) =>
      a.id === arrivalId ? { ...a, peopleArrived: safePeople } : a,
    ),
  }))
  return {
    undo: () => {
      if (prevPeople === undefined) return
      patchSnapshot((snapshot) => ({
        ...snapshot,
        arrivals: snapshot.arrivals.map((a) =>
          a.id === arrivalId ? { ...a, peopleArrived: prevPeople } : a,
        ),
      }))
    },
  }
}

/** Batalkan satu gelombang kedatangan; tamu kembali "belum hadir" bila tidak bersisa. */
export function optimisticUndoArrival(arrivalId: string): OptimisticHandle {
  const before = readSnapshot()
  const removed = before?.arrivals.find((a) => a.id === arrivalId)
  const remainingArrivals = (before?.arrivals ?? []).filter(
    (a) => a.guestId === removed?.guestId && a.id !== arrivalId,
  )
  if (removed && remainingArrivals.length === 0) {
    patchSnapshot((snapshot) => {
      const nextGuests = withGuests(
        {
          ...snapshot,
          arrivals: snapshot.arrivals.filter((a) => a.id !== arrivalId),
        },
        (g) =>
          g.id === removed.guestId && g.attendanceStatus === 'hadir'
            ? { ...g, attendanceStatus: 'belum_hadir' }
            : g,
      )
      return resetGuestSeatedInSnapshot(nextGuests, removed.guestId)
    })
  } else {
    patchSnapshot((snapshot) => ({
      ...snapshot,
      arrivals: snapshot.arrivals.filter((a) => a.id !== arrivalId),
    }))
  }
  return { undo: () => restore(before) }
}

/** Ubah status kehadiran (hadir / belum hadir / tidak hadir). */
export function optimisticAttendance(guestId: string, status: Guest['attendanceStatus']): OptimisticHandle {
  const before = readSnapshot()
  patchSnapshot((snapshot) => {
    // Menandai "tidak hadir" membatalkan seluruh kedatangan tamu tersebut,
    // sama seperti yang dilakukan database.
    const base =
      status === 'tidak_hadir'
        ? { ...snapshot, arrivals: snapshot.arrivals.filter((a) => a.guestId !== guestId) }
        : snapshot
    const next = withGuests(base, (g) => (g.id === guestId ? { ...g, attendanceStatus: status } : g))
    return status === 'tidak_hadir' || status === 'belum_hadir'
      ? resetGuestSeatedInSnapshot(next, guestId)
      : next
  })
  return { undo: () => restore(before) }
}

/* ------------------------------ Penempatan ------------------------------ */

export interface SeatPlanEntry {
  chairId: string
  slotIndex: number
  seatedState?: SeatedState
}

/**
 * Terapkan rencana kursi secara optimistis: dudukan tujuan diisi, dan dudukan
 * lain milik tamu itu dilepas (kecuali `releaseGuest === false`, yang dipakai
 * saat menambah satu orang ke kursi panjang).
 */
export function optimisticSeat(args: {
  guestId: string
  tableId: string | null
  entries: SeatPlanEntry[]
  releaseGuest?: boolean
}): OptimisticHandle {
  const before = readSnapshot()
  const targetChairIds = Array.from(new Set(args.entries.map((e) => e.chairId)))
  const release = args.releaseGuest !== false

  patchSnapshot((snapshot) => {
    const entryByKey = new Map(args.entries.map((e) => [`${e.chairId}:${e.slotIndex}`, e]))
    const chairs = snapshot.chairs.map((chair) => {
      let touched = false
      const slots = chair.slots.map((slot, idx) => {
        const entry = entryByKey.get(`${chair.id}:${idx}`)
        if (entry) {
          touched = true
          return {
            guestId: args.guestId,
            seatedState: entry.seatedState ?? 'untracked',
            seatedUpdatedAt: new Date().toISOString(),
          }
        }
        if (release && slot.guestId === args.guestId) {
          touched = true
          return { guestId: null, seatedState: 'untracked' as const }
        }
        return slot
      })
      return touched ? { ...chair, slots } : chair
    })

    const moved = { ...snapshot, chairs, occupancy: deriveOccupancy(chairs, snapshot.event.id) }
    // Meja utama tamu = meja dengan dudukan TERBANYAK (seri: label kursi terkecil),
    // sama dengan `sync_guest_table` di database. Dengan begitu rombongan yang
    // dibagi ke beberapa meja tetap tampil di meja yang menampung paling banyak.
    const ownChairs = chairs.filter((c) => c.slots.some((s) => s.guestId === args.guestId))
    const seatCountByTable = new Map<string | null, { count: number; label: string }>()
    for (const c of ownChairs) {
      const seats = c.slots.filter((s) => s.guestId === args.guestId).length
      const cur = seatCountByTable.get(c.tableId)
      if (!cur) seatCountByTable.set(c.tableId, { count: seats, label: c.label })
      else {
        cur.count += seats
        if (c.label.localeCompare(cur.label, 'id', { numeric: true }) < 0) cur.label = c.label
      }
    }
    let dominantTable: string | null = args.tableId
    let best: { count: number; label: string } | null = null
    for (const [tid, info] of seatCountByTable) {
      if (!best || info.count > best.count || (info.count === best.count && info.label < best.label)) {
        best = info
        dominantTable = tid
      }
    }
    return reseat({
      ...withGuests(moved, (g) =>
        g.id === args.guestId
          ? {
              ...g,
              tableId: dominantTable,
              chairIds: targetChairIds,
              seatedState: args.entries[0]?.seatedState ?? g.seatedState,
            }
          : g,
      ),
    })
  })
  return { undo: () => restore(before) }
}

/** Lepas seluruh kursi tamu (tamu tetap ada, kembali ke daftar belum berkursi). */
export function optimisticUnseat(guestId: string): OptimisticHandle {
  const before = readSnapshot()
  patchSnapshot((snapshot) => {
    const chairs = snapshot.chairs.map((chair) =>
      chair.slots.some((s) => s.guestId === guestId)
        ? { ...chair, slots: chair.slots.map((s) => (s.guestId === guestId ? { guestId: null, seatedState: 'untracked' as const } : s)) }
        : chair,
    )
    const cleared = { ...snapshot, chairs, occupancy: deriveOccupancy(chairs, snapshot.event.id) }
    return reseat({
      ...withGuests(cleared, (g) =>
        g.id === guestId ? { ...g, tableId: null, chairIds: [], seatedState: 'untracked' } : g,
      ),
    })
  })
  return { undo: () => restore(before) }
}

/** Lengkapi satu dudukan kosong / alihkan dudukan merah tanpa memindah tamu lain. */
export function optimisticFillSlot(guestId: string, chairId: string, slotIndex: number, tableId: string | null): OptimisticHandle {
  return optimisticSeat({
    guestId,
    tableId,
    entries: [{ chairId, slotIndex, seatedState: 'untracked' }],
    releaseGuest: false,
  })
}

/** Kosongkan seluruh dudukan sebuah kursi. */
export function optimisticClearChair(chairId: string): OptimisticHandle {
  const before = readSnapshot()
  patchSnapshot((snapshot) => {
    const chairs = snapshot.chairs.map((chair) =>
      chair.id === chairId
        ? { ...chair, slots: chair.slots.map(() => ({ guestId: null, seatedState: 'untracked' as const })) }
        : chair,
    )
    const cleared = { ...snapshot, chairs, occupancy: deriveOccupancy(chairs, snapshot.event.id) }
    // Tamu yang kehilangan seluruh kursinya kembali ke daftar belum berkursi.
    const lostGuestIds = new Set(
      before?.chairs.find((c) => c.id === chairId)?.slots.map((s) => s.guestId).filter((id): id is string => Boolean(id)) ?? [],
    )
    return reseat({
      ...withGuests(cleared, (g) =>
        lostGuestIds.has(g.id) && !chairs.some((c) => c.slots.some((s) => s.guestId === g.id))
          ? { ...g, tableId: null, chairIds: [], seatedState: 'untracked' }
          : g,
      ),
    })
  })
  return { undo: () => restore(before) }
}

/** Kosongkan satu dudukan saja (kursi panjang). */
export function optimisticClearSlot(chairId: string, slotIndex: number): OptimisticHandle {
  const before = readSnapshot()
  const lostGuestId = before?.chairs.find((c) => c.id === chairId)?.slots[slotIndex]?.guestId ?? null
  patchSnapshot((snapshot) => {
    const chairs = snapshot.chairs.map((chair) =>
      chair.id === chairId
        ? {
            ...chair,
            slots: chair.slots.map((s, idx) =>
              idx === slotIndex ? { guestId: null, seatedState: 'untracked' as const } : s,
            ),
          }
        : chair,
    )
    const cleared = { ...snapshot, chairs, occupancy: deriveOccupancy(chairs, snapshot.event.id) }
    const stillSeated = lostGuestId ? chairs.some((c) => c.slots.some((s) => s.guestId === lostGuestId)) : true
    return reseat(
      lostGuestId && !stillSeated
        ? withGuests(cleared, (g) =>
            g.id === lostGuestId ? { ...g, tableId: null, chairIds: [], seatedState: 'untracked' } : g,
          )
        : cleared,
    )
  })
  return { undo: () => restore(before) }
}

/** Tandai status duduk untuk banyak kursi atau dudukan spesifik dalam satu tambalan. */
export function optimisticSeatedSlots(
  targets: { chairId: string; slotIndex?: number }[],
  state: SeatedState,
): OptimisticHandle {
  const before = readSnapshot()
  const wholeChairs = new Set(targets.filter((t) => t.slotIndex === undefined).map((t) => t.chairId))
  const slotKeys = new Set(targets.filter((t) => t.slotIndex !== undefined).map((t) => `${t.chairId}:${t.slotIndex}`))
  const now = state === 'untracked' ? undefined : new Date().toISOString()
  patchSnapshot((snapshot) => {
    const chairs = snapshot.chairs.map((chair) => {
      const whole = wholeChairs.has(chair.id)
      const hasSpecific = chair.slots.some((_s, idx) => slotKeys.has(`${chair.id}:${idx}`))
      if (!whole && !hasSpecific) return chair
      return {
        ...chair,
        slots: chair.slots.map((slot, idx) =>
          slot.guestId && (whole || slotKeys.has(`${chair.id}:${idx}`))
            ? { ...slot, seatedState: state, seatedUpdatedAt: now }
            : slot,
        ),
      }
    })
    return reseat({ ...snapshot, chairs, occupancy: deriveOccupancy(chairs, snapshot.event.id) })
  })
  return { undo: () => restore(before) }
}

/** Tandai status duduk untuk banyak kursi sekaligus dalam satu tambalan. */
export function optimisticSeatedMany(chairIds: Iterable<string>, state: SeatedState): OptimisticHandle {
  return optimisticSeatedSlots(
    Array.from(chairIds, (chairId) => ({ chairId })),
    state,
  )
}

/** Tandai status duduk pada satu kursi (seluruh dudukan bila indeks kosong). */
export function optimisticSeated(chairId: string, state: SeatedState, slotIndex?: number | null): OptimisticHandle {
  const before = readSnapshot()
  patchSnapshot((snapshot) => {
    const chairs = snapshot.chairs.map((chair) => {
      if (chair.id !== chairId) return chair
      return {
        ...chair,
        slots: chair.slots.map((slot, idx) =>
          slotIndex === null || slotIndex === undefined || idx === slotIndex
            ? { ...slot, seatedState: state, seatedUpdatedAt: state === 'untracked' ? undefined : new Date().toISOString() }
            : slot,
        ),
      }
    })
    // Status tamu diturunkan dari dudukannya oleh `reseat` (satu sumber).
    return reseat({ ...snapshot, chairs, occupancy: deriveOccupancy(chairs, snapshot.event.id) })
  })
  return { undo: () => restore(before) }
}

/** Tandai status duduk untuk seluruh kursi milik satu tamu sekaligus. */
export function optimisticSeatedForGuest(guestId: string, state: SeatedState): OptimisticHandle {
  const before = readSnapshot()
  patchSnapshot((snapshot) => {
    const chairs = snapshot.chairs.map((chair) =>
      chair.slots.some((s) => s.guestId === guestId)
        ? {
            ...chair,
            slots: chair.slots.map((slot) =>
              slot.guestId === guestId
                ? { ...slot, seatedState: state, seatedUpdatedAt: state === 'untracked' ? undefined : new Date().toISOString() }
                : slot,
            ),
          }
        : chair,
    )
    return reseat({ ...snapshot, chairs, occupancy: deriveOccupancy(chairs, snapshot.event.id) })
  })
  return { undo: () => restore(before) }
}

/* --------------------------------- Isi lain --------------------------------- */

/** Tambal potret secara bebas (dipakai layar Studio untuk meja, kursi, blok). */
export function optimisticPatch(updater: (snapshot: EventSnapshot) => EventSnapshot): OptimisticHandle {
  const before = readSnapshot()
  patchSnapshot(updater)
  return { undo: () => restore(before) }
}
