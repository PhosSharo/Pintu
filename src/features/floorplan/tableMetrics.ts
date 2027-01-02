/**
 * Pra-agregasi statistik keterisian meja Denah dalam SATU lintasan `Map<tableId, stats>`.
 *
 * Dirancang untuk ballroom 100+ meja / 1.500+ tamu agar tidak pernah memfilter
 * array `guests` atau `chairs` di dalam render tiap simpul meja (`O(C + G + T)`).
 */
import { getChairSlots } from '../../data/geometry'
import type { Chair, Guest, SeatTable } from '../../data/repository'
import type { ChairVisualState } from './FloorChairNode'

export interface TableOccupancyStats {
  guests: Guest[]
  chairs: Chair[]
  /** Jumlah tamu (orang) di meja ini yang sudah check-in (hadir). */
  checkedIn: number
  /** Total kapasitas kursi meja (jumlah dudukan fisik, atau kapasitas rencana bila belum berkursi). */
  total: number
  arrived: number
  hasVip: boolean
  totalSeats: number
  occupiedSeats: number
  absentSeats: number
  freeChairCount: number
  arrivedUnseatedCount: number
}

export interface FloorTableMetricsResult {
  tableMetrics: Map<string, TableOccupancyStats>
  totalSeatUnits: number
  occupiedSeatUnits: number
  arrivedUnseatedGuestsCount: number
  slotStateMap: Map<string, ChairVisualState>
}

export function aggregateFloorTableStats(params: {
  tables: readonly SeatTable[]
  /** Kursi di ruangan aktif (sudah terurut menurut label). */
  chairs: readonly Chair[]
  /** Seluruh kursi acara (sudah terurut menurut label) untuk hitungan lintas-ruangan/rombongan. */
  allChairs: readonly Chair[]
  guests: readonly Guest[]
  arrivedByGuest: ReadonlyMap<string, number>
  guestById: ReadonlyMap<string, Guest>
}): FloorTableMetricsResult {
  const { tables, chairs, allChairs, guests, arrivedByGuest, guestById } = params

  // 1. SATU lintasan `allChairs`: kumpulkan urutan dudukan per tamu & tamu per meja.
  const guestSlotOrder = new Map<
    string,
    { chairId: string; slotIndex: number; seatedState: Chair['seatedState'] }[]
  >()
  const guestsByTable = new Map<string, Set<string>>()
  const guestHasDuduk = new Set<string>()
  const guestHasAnySlot = new Set<string>()

  for (const c of allChairs) {
    const ownerHint = c.guestId ? guestById.get(c.guestId)?.peopleInvited : undefined
    const slots = getChairSlots(c, ownerHint)
    for (let idx = 0; idx < slots.length; idx++) {
      const s = slots[idx]
      const gid = s.guestId
      if (!gid) continue

      guestHasAnySlot.add(gid)
      if (s.seatedState === 'duduk') guestHasDuduk.add(gid)

      let gl = guestSlotOrder.get(gid)
      if (!gl) {
        gl = []
        guestSlotOrder.set(gid, gl)
      }
      gl.push({ chairId: c.id, slotIndex: idx, seatedState: s.seatedState })

      if (c.tableId) {
        let set = guestsByTable.get(c.tableId)
        if (!set) {
          set = new Set<string>()
          guestsByTable.set(c.tableId, set)
        }
        set.add(gid)
      }
    }
  }

  // 2. Hitung status visual tiap dudukan secara bertahap (mendukung kedatangan bertahap & multi-tamu per sofa).
  const slotStateMap = new Map<string, ChairVisualState>()
  for (const [gid, entries] of guestSlotOrder.entries()) {
    const g = guestById.get(gid)
    if (!g) continue
    if (g.attendanceStatus === 'tidak_hadir') {
      for (const e of entries) slotStateMap.set(`${e.chairId}:${e.slotIndex}`, 'absent_red')
      continue
    }
    const rawArrived = arrivedByGuest.get(gid) ?? 0
    const effectiveArrived =
      rawArrived > 0 ? rawArrived : g.attendanceStatus === 'hadir' ? g.peopleInvited : 0
    let seatedOrAway = 0
    for (const e of entries) {
      if (e.seatedState === 'duduk' || e.seatedState === 'sedang_pergi') seatedOrAway++
    }
    let arrivedUnseatedQuota = Math.max(0, effectiveArrived - seatedOrAway)

    for (const e of entries) {
      let st: ChairVisualState
      if (e.seatedState === 'duduk') st = 'seated_duduk'
      else if (e.seatedState === 'sedang_pergi') st = 'seated_pergi'
      else if (arrivedUnseatedQuota > 0) {
        st = 'arrived_unseated'
        arrivedUnseatedQuota--
      } else {
        st = 'assigned'
      }
      slotStateMap.set(`${e.chairId}:${e.slotIndex}`, st)
    }
  }

  // 3. SATU lintasan `chairs` (ruangan aktif): kelompokkan kursi per meja & total unit kursi ruangan.
  const chairsByTable = new Map<string, Chair[]>()
  let totalSeatUnits = 0
  let occupiedSeatUnits = 0
  for (const c of chairs) {
    const u = Math.max(1, c.seatCount || 1)
    totalSeatUnits += u
    const ownerHint = c.guestId ? guestById.get(c.guestId)?.peopleInvited : undefined
    const slots = getChairSlots(c, ownerHint)
    for (const s of slots) {
      if (s.guestId) occupiedSeatUnits += 1
    }
    if (c.tableId) {
      let list = chairsByTable.get(c.tableId)
      if (!list) {
        list = []
        chairsByTable.set(c.tableId, list)
      }
      list.push(c)
    }
  }

  // 4. SATU lintasan `guests`: hitung tamu hadir-belum-duduk & tamu bertautan meja tanpa kursi fisik.
  let arrivedUnseatedGuestsCount = 0
  for (const g of guests) {
    const isAbsent = g.attendanceStatus === 'tidak_hadir'
    const arr = isAbsent ? 0 : (arrivedByGuest.get(g.id) ?? 0)
    if (!isAbsent && arr > 0 && !guestHasDuduk.has(g.id)) {
      arrivedUnseatedGuestsCount++
    }
    if (g.tableId && !guestHasAnySlot.has(g.id)) {
      let set = guestsByTable.get(g.tableId)
      if (!set) {
        set = new Set<string>()
        guestsByTable.set(g.tableId, set)
      }
      set.add(g.id)
    }
  }

  // 5. SATU lintasan `tables`: bangun `Map<tableId, TableOccupancyStats>`.
  const tableMetrics = new Map<string, TableOccupancyStats>()
  for (const t of tables) {
    const guestIds = guestsByTable.get(t.id)
    const mine: Guest[] = []
    let arrived = 0
    let hasVip = false
    if (guestIds) {
      for (const gid of guestIds) {
        const g = guestById.get(gid)
        if (!g) continue
        mine.push(g)
        const a = g.attendanceStatus === 'tidak_hadir' ? 0 : (arrivedByGuest.get(g.id) ?? 0)
        arrived += a
        if (g.isVip) hasVip = true
      }
    }

    const tChairs = chairsByTable.get(t.id) ?? []
    let totalSeats = 0
    let occupiedSeats = 0
    let absentSeats = 0
    let freeChairCount = 0
    let arrivedUnseatedCount = 0

    for (const ch of tChairs) {
      const ownerHint = ch.guestId ? guestById.get(ch.guestId)?.peopleInvited : undefined
      const chSlots = getChairSlots(ch, ownerHint)
      totalSeats += chSlots.length
      let hasEmpty = false
      for (let sIdx = 0; sIdx < chSlots.length; sIdx++) {
        const sl = chSlots[sIdx]
        if (!sl.guestId) {
          hasEmpty = true
          continue
        }
        occupiedSeats++
        const slotVisual = slotStateMap.get(`${ch.id}:${sIdx}`)
        if (slotVisual === 'absent_red') absentSeats++
        else if (slotVisual === 'arrived_unseated') arrivedUnseatedCount++
      }
      if (hasEmpty) freeChairCount++
    }

    tableMetrics.set(t.id, {
      guests: mine,
      chairs: tChairs,
      checkedIn: arrived,
      total: totalSeats > 0 ? totalSeats : t.capacity,
      arrived,
      hasVip,
      totalSeats,
      occupiedSeats,
      absentSeats,
      freeChairCount,
      arrivedUnseatedCount,
    })
  }

  return {
    tableMetrics,
    totalSeatUnits,
    occupiedSeatUnits,
    arrivedUnseatedGuestsCount,
    slotStateMap,
  }
}
