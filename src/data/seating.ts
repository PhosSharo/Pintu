/**
 * Perencanaan penempatan kursi.
 *
 * Klien memilih dudukan yang kosong dari potret terakhir, lalu database
 * menegakkan integritasnya. Bila dudukan keburu diambil tablet lain, panggilan
 * tulis mengembalikan konflik "Kursi sudah terisi" dan pemanggil dapat mencoba
 * ulang dengan potret yang lebih baru.
 */
import { countGuestSlotsOnChair, getChairFreeSlotCount, getChairSlots } from './geometry'
import type { Chair, Guest, SeatSlot, SeatedState } from './types'

export interface SlotChoice {
  chairId: string
  slotIndex: number
}

const seatStateFor = (autoSeat: boolean): 'duduk' | 'untracked' => (autoSeat ? 'duduk' : 'untracked')

/** Apakah kursi ini milik tamu yang sedang dipindahkan (dapat dipakai ulang). */
const ownedBy = (chair: Chair, guestId: string): boolean =>
  countGuestSlotsOnChair(chair, guestId) > 0

/**
 * Cari dudukan kosong untuk rombongan pada sebuah meja.
 * - Utamakan satu kursi panjang yang muat seluruh rombongan.
 * - Bila tidak, ambil kursi kosong berurutan.
 */
export function planTableSeating(
  chairsOfTable: Chair[],
  guestId: string,
  people: number,
  opts?: { excludeChairIds?: string[]; requireCapacity?: number },
): { choices: SlotChoice[]; seatedState: 'duduk' | 'untracked'; covered: number } {
  const excluded = new Set(opts?.excludeChairIds ?? [])
  const need = Math.max(1, people)
  const autoSeat = Boolean(opts?.requireCapacity)

  const candidates = chairsOfTable
    .filter((c) => !excluded.has(c.id))
    .slice()
    .sort((a, b) => a.label.localeCompare(b.label, 'id', { numeric: true }))

  const freeOn = (c: Chair) => getChairFreeSlotCount(c) + countGuestSlotsOnChair(c, guestId)

  // 1. Satu kursi (biasanya sofa) yang muat seluruh rombongan.
  const singleFit = candidates
    .filter((c) => freeOn(c) >= need)
    .sort((a, b) => freeOn(a) - freeOn(b) || a.label.localeCompare(b.label, 'id', { numeric: true }))

  if (singleFit.length > 0 && getChairSlots(singleFit[0]).length > 1) {
    const chair = singleFit[0]
    const slots = getChairSlots(chair)
    const choices: SlotChoice[] = []
    let remaining = need
    for (let i = 0; i < slots.length && remaining > 0; i++) {
      const s = slots[i]
      if (!s.guestId) {
        choices.push({ chairId: chair.id, slotIndex: i })
        remaining--
      }
    }
    if (remaining === 0) {
      return { choices, seatedState: seatStateFor(autoSeat), covered: need }
    }
  }

  // 2. Kursi kosong berurutan.
  const choices: SlotChoice[] = []
  let remaining = need
  for (const chair of candidates) {
    if (remaining <= 0) break
    const slots = getChairSlots(chair)
    let took = false
    for (let i = 0; i < slots.length && remaining > 0; i++) {
      if (!slots[i].guestId) {
        choices.push({ chairId: chair.id, slotIndex: i })
        remaining--
        took = true
      }
    }
    if (!took && slots.length === 0) continue
  }

  return { choices, seatedState: seatStateFor(autoSeat), covered: need - remaining }
}

/**
 * Cari kursi tanpa meja yang paling pas untuk rombongan.
 * Bila perlu beberapa kursi, pilih kursi terdekat dengan kursi pertama.
 */
export function planLooseSeating(
  looseChairs: Chair[],
  guestId: string,
  people: number,
  roomId?: string | null,
): { choices: SlotChoice[]; seatedState: 'duduk' | 'untracked' } {
  const pool = looseChairs
    .filter((c) => !roomId || (c.roomId ?? null) === roomId)
    .filter((c) => getChairFreeSlotCount(c) > 0 || ownedBy(c, guestId))

  if (pool.length === 0) return { choices: [], seatedState: 'untracked' }

  const need = Math.max(1, people)
  const availableOn = (c: Chair) => getChairFreeSlotCount(c) + countGuestSlotsOnChair(c, guestId)

  const singleFit = pool
    .filter((c) => availableOn(c) >= need)
    .sort(
      (a, b) =>
        availableOn(a) - availableOn(b) || a.label.localeCompare(b.label, 'id', { numeric: true }),
    )

  const fill = (chair: Chair, limit: number): SlotChoice[] => {
    const slots = getChairSlots(chair)
    const out: SlotChoice[] = []
    let remaining = limit
    for (let i = 0; i < slots.length && remaining > 0; i++) {
      if (!slots[i].guestId) {
        out.push({ chairId: chair.id, slotIndex: i })
        remaining--
      }
    }
    return out
  }

  if (singleFit.length > 0) {
    return { choices: fill(singleFit[0], need), seatedState: 'duduk' }
  }

  const candidates = pool
    .slice()
    .sort((a, b) => a.label.localeCompare(b.label, 'id', { numeric: true }))
  const first = candidates[0]
  if (!first) return { choices: [], seatedState: 'untracked' }

  const chosen: Chair[] = [first]
  let acc = availableOn(first)
  const remainingChairs = candidates.slice(1)
  let anchorX = first.x + first.width / 2
  let anchorY = first.y + first.height / 2
  while (acc < need && remainingChairs.length > 0) {
    let bestIdx = 0
    let bestDist = Number.POSITIVE_INFINITY
    for (let i = 0; i < remainingChairs.length; i++) {
      const c = remainingChairs[i]
      const d = Math.hypot(c.x + c.width / 2 - anchorX, c.y + c.height / 2 - anchorY)
      if (d < bestDist) {
        bestDist = d
        bestIdx = i
      }
    }
    const next = remainingChairs.splice(bestIdx, 1)[0]
    chosen.push(next)
    acc += availableOn(next)
    anchorX = next.x + next.width / 2
    anchorY = next.y + next.height / 2
  }

  const choices: SlotChoice[] = []
  let left = need
  for (const chair of chosen) {
    const picks = fill(chair, left)
    choices.push(...picks)
    left -= picks.length
  }
  return { choices, seatedState: 'duduk' }
}

/** Jumlah dudukan fisik yang sedang dialokasikan ke tamu. */
export function countGuestSeats(chairs: Chair[], guestId: string): number {
  return slotsOfGuest(chairs, guestId).length
}

/** Dudukan tamu pada satu meja (atau kursi tanpa meja bila `tableId` null). */
export function countGuestSeatsOnTable(chairs: Chair[], guestId: string, tableId: string | null): number {
  return slotsOfGuest(chairs, guestId).filter((s) => (s.chair.tableId ?? null) === tableId).length
}

/** Status duduk yang dipakai ulang saat tamu dipindah ke meja/kursi lain (bukan penempatan pertama). */
export function dominantSeatedStateForGuest(
  chairs: Chair[],
  guestId: string,
  fallback: SeatedState = 'untracked',
): SeatedState {
  const slots = slotsOfGuest(chairs, guestId)
  if (slots.length === 0) return fallback
  if (slots.some((s) => s.slot.seatedState === 'duduk')) return 'duduk'
  if (slots.some((s) => s.slot.seatedState === 'sedang_pergi')) return 'sedang_pergi'
  return slots[0].slot.seatedState ?? fallback
}

/**
 * Susun daftar dudukan milik tamu (dipakai saat memindahkan satu dudukan saja).
 * `seatedState` mengikuti keadaan dudukan asal.
 */
export function slotsOfGuest(chairs: Chair[], guestId: string): { chair: Chair; slotIndex: number; slot: SeatSlot }[] {
  const out: { chair: Chair; slotIndex: number; slot: SeatSlot }[] = []
  for (const chair of chairs) {
    const slots = getChairSlots(chair)
    for (let i = 0; i < slots.length; i++) {
      if (slots[i].guestId === guestId) out.push({ chair, slotIndex: i, slot: slots[i] })
    }
  }
  return out
}

/** Berapa dudukan yang masih dibutuhkan tamu ini. */
export function seatsShortOf(chairs: Chair[], guest: Guest): number {
  return Math.max(0, guest.peopleInvited - slotsOfGuest(chairs, guest.id).length)
}
