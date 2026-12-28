/**
 * Format tanggal & jam yang tahan data kotor.
 *
 * Nilai kosong, `undefined`, atau string rusak tidak pernah menghasilkan
 * "Invalid Date" di layar — pemanggil menerima string kosong dan bisa memilih
 * untuk menyembunyikan barisnya.
 */

/** Jam lokal "HH.MM" (id-ID) atau '' bila tanggal tidak sah. */
export function formatTime(iso: string | null | undefined): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  return d.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })
}

/** Tanggal panjang "Senin, 9 Desember 2026" atau nilai asli bila tidak dapat diurai. */
export function formatDate(date: string | null | undefined): string {
  if (!date) return ''
  const d = new Date(date.length === 10 ? `${date}T00:00:00` : date)
  if (Number.isNaN(d.getTime())) return date
  return d.toLocaleDateString('id-ID', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  })
}

/** Tanggal ringkas "9 Des 2026" untuk chip dan label sempit. */
export function formatDateShort(date: string | null | undefined): string {
  if (!date) return ''
  const d = new Date(date.length === 10 ? `${date}T00:00:00` : date)
  if (Number.isNaN(d.getTime())) return date
  return d.toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' })
}

/** Selisih menit sejak `iso` sampai `now`, atau null bila tidak dapat dihitung. */
export function minutesSince(iso: string | null | undefined, now: number = Date.now()): number | null {
  if (!iso) return null
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return null
  return Math.max(0, Math.floor((now - d.getTime()) / 60_000))
}

/** "baru saja", "3 mnt lalu", "1 j 12 mnt lalu" — untuk konteks check-in. */
export function relativeTime(iso: string | null | undefined, now: number = Date.now()): string {
  const mins = minutesSince(iso, now)
  if (mins === null) return ''
  if (mins < 1) return 'baru saja'
  if (mins < 60) return `${mins} mnt lalu`
  const hours = Math.floor(mins / 60)
  const rest = mins % 60
  return rest ? `${hours} j ${rest} mnt lalu` : `${hours} jam lalu`
}

/**
 * Inisial untuk avatar tekstual: dua huruf pertama dari kata bermakna.
 * Gelar sapaan Indonesia (Bpk, Ibu, H, Hj, Dr, …) dilewati agar "Bpk. Hendra
 * Wijaya" menghasilkan "HW", bukan "BW".
 */
const HONORIFICS = new Set([
  'bpk',
  'bapak',
  'ibu',
  'sdr',
  'sdri',
  'saudara',
  'h',
  'hj',
  'dr',
  'drs',
  'ir',
  'prof',
  'kh',
  'tn',
  'ny',
  'nn',
])

export function initials(name: string): string {
  const words = name
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter(Boolean)
  const meaningful = words.filter((w) => !HONORIFICS.has(w.toLowerCase()))
  const source = meaningful.length > 0 ? meaningful : words
  if (source.length === 0) return ''
  const first = source[0][0] ?? ''
  const last = source.length > 1 ? (source[source.length - 1][0] ?? '') : (source[0][1] ?? '')
  return (first + last).toUpperCase()
}

/**
 * Memformat label badge meja tanpa awalan ganda "Meja Meja 1".
 * - `"Meja 1"` / `"meja vip 2"` -> tetap `"Meja 1"` / `"meja vip 2"`
 * - `"VIP-01"` / `"12"` -> `"Meja VIP-01"` / `"Meja 12"`
 */
export function formatTableBadgeLabel(tableName: string | null | undefined): string | null {
  if (!tableName) return null
  const clean = tableName.trim()
  if (!clean) return null
  if (/^meja\b/i.test(clean)) return clean
  return `Meja ${clean}`
}
