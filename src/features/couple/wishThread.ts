/**
 * Helper murni untuk feed bergaya thread `Ucapan & Doa Tamu` di Portal Pengantin:
 * - Predikat filter (`all`, `unreplied`, `replied`) + pencarian teks pengirim/isi/balasan
 * - Penghitung cepat jumlah per tab filter untuk pil status
 * - Pemformat stempel waktu ringkas (`28 Des · 18.13`, `tabular-nums`)
 * - Resolusi tag tamu opsional (`Hadir` / kategori pihak) bila ucapan terhubung ke `guestId`
 */
import type { EventWish, Guest } from '../../data/types'
import { formatTime } from '../../lib/format'

export type CoupleWishFilter = 'all' | 'unreplied' | 'replied'

export interface CoupleWishCounts {
  all: number
  unreplied: number
  replied: number
}

export interface WishGuestTag {
  label: string
  tone: 'arrived' | 'neutral'
}

/** True jika pengantin sudah menuliskan balasan non-kosong pada ucapan ini. */
export function hasCoupleReply(wish: Pick<EventWish, 'coupleReply'>): boolean {
  return Boolean(wish.coupleReply && wish.coupleReply.trim().length > 0)
}

/** Menghitung total ucapan, belum dibalas, dan sudah dibalas untuk pil filter. */
export function countCoupleWishes(
  wishes: readonly Pick<EventWish, 'coupleReply'>[],
): CoupleWishCounts {
  let replied = 0
  for (const w of wishes) {
    if (hasCoupleReply(w)) replied += 1
  }
  return {
    all: wishes.length,
    unreplied: wishes.length - replied,
    replied,
  }
}

/** Predikat filter status balasan (`all` | `unreplied` | `replied`). */
export function matchesCoupleWishFilter(
  wish: Pick<EventWish, 'coupleReply'>,
  filter: CoupleWishFilter,
): boolean {
  if (filter === 'all') return true
  const replied = hasCoupleReply(wish)
  return filter === 'replied' ? replied : !replied
}

/** Menyaring ucapan berdasarkan pil filter + kata kunci pencarian (nama, doa, atau balasan). */
export function filterCoupleWishes<
  T extends Pick<EventWish, 'authorName' | 'message' | 'coupleReply'>,
>(wishes: readonly T[], filter: CoupleWishFilter, query: string): T[] {
  const q = query.trim().toLowerCase()
  return wishes.filter((w) => {
    if (!matchesCoupleWishFilter(w, filter)) return false
    if (!q) return true
    return (
      w.authorName.toLowerCase().includes(q) ||
      w.message.toLowerCase().includes(q) ||
      (w.coupleReply ?? '').toLowerCase().includes(q)
    )
  })
}

const SHORT_MONTHS_ID = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'Mei',
  'Jun',
  'Jul',
  'Agu',
  'Sep',
  'Okt',
  'Nov',
  'Des',
] as const

/**
 * Format stempel waktu ringkas ala feed sosial: `28 Des · 18.13`.
 * Aman terhadap nilai kosong/rusak (mengembalikan string kosong).
 */
export function formatWishThreadTimestamp(iso: string | null | undefined): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const day = d.getDate()
  const month = SHORT_MONTHS_ID[d.getMonth()] ?? ''
  const time = formatTime(iso)
  if (month && time) return `${day} ${month} · ${time}`
  return time || (month ? `${day} ${month}` : '')
}

/** Resolusi tag tamu halus di samping nama pengirim (prioritas status `Hadir`, lalu kategori pihak). */
export function resolveWishGuestTag(
  wish: Pick<EventWish, 'guestId'>,
  guestById: ReadonlyMap<string, Pick<Guest, 'attendanceStatus' | 'category'>>,
): WishGuestTag | null {
  if (!wish.guestId) return null
  const guest = guestById.get(wish.guestId)
  if (!guest) return null
  if (guest.attendanceStatus === 'hadir') {
    return { label: 'Hadir', tone: 'arrived' }
  }
  const cat = guest.category?.trim()
  if (cat) {
    return { label: cat, tone: 'neutral' }
  }
  return null
}
