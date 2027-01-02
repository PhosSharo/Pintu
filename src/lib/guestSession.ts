/**
 * Helper bersama untuk Split Invitation (`session_scope` tamu):
 * - Nilai kanonik database & aplikasi: `'all' | 'akad' | 'resepsi'` (bawaan `'all'`).
 * - Kompatibel mundur dengan nilai lama `'keduanya'` dan label impor Indonesia/Inggris.
 */

export const GUEST_SESSION_SCOPES = ['all', 'akad', 'resepsi'] as const
export type GuestSessionScope = (typeof GUEST_SESSION_SCOPES)[number]

/** Token filter untuk dropdown `Semua Sesi` (`'__all__'` = tampilkan semua tamu). */
export type GuestSessionFilter = '__all__' | GuestSessionScope

export const DEFAULT_GUEST_SESSION_SCOPE: GuestSessionScope = 'all'

export const GUEST_SESSION_LABELS: Readonly<Record<GuestSessionScope, string>> = {
  all: 'Semua',
  akad: 'Akad',
  resepsi: 'Resepsi',
}

export const GUEST_SESSION_STUDIO_LABELS: Readonly<Record<GuestSessionScope, string>> = {
  all: 'Semua Sesi',
  akad: 'Hanya Akad',
  resepsi: 'Hanya Resepsi',
}

export const GUEST_SESSION_WA_LABELS: Readonly<Record<GuestSessionScope, string>> = {
  all: 'Akad & Resepsi',
  akad: 'Akad Nikah',
  resepsi: 'Resepsi',
}

const ALL_ALIASES = new Set([
  'all',
  'semua',
  'semua sesi',
  'keduanya',
  'both',
  'akad & resepsi',
  'akad dan resepsi',
  'akad+resepsi',
  'akad, resepsi',
  'lengkap',
])

const AKAD_ALIASES = new Set([
  'akad',
  'hanya akad',
  'akad nikah',
  'sesi akad',
  'akad saja',
  'pemberkatan',
  'hanya pemberkatan',
])

const RESEPSI_ALIASES = new Set([
  'resepsi',
  'hanya resepsi',
  'sesi resepsi',
  'resepsi saja',
  'reception',
])

function cleanToken(raw: unknown): string {
  if (typeof raw !== 'string') return ''
  return raw
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ')
}

/**
 * Menormalkan nilai `session_scope` menjadi `'all' | 'akad' | 'resepsi'`.
 * Aman untuk pembacaan database lama (`'keduanya'`), impor CSV/Excel, dan nilai kosong.
 */
export function normalizeGuestSessionScope(raw: unknown): GuestSessionScope {
  const token = cleanToken(raw)
  if (!token) return 'all'
  if (AKAD_ALIASES.has(token)) return 'akad'
  if (RESEPSI_ALIASES.has(token)) return 'resepsi'
  if (ALL_ALIASES.has(token)) return 'all'
  return 'all'
}

/**
 * Parser ketat untuk validasi penulisan tamu (`validateGuestWrite`):
 * - Kosong / undefined / null -> `'all'`
 * - Nilai kanonik (`'all' | 'akad' | 'resepsi'`) & alias sah (`'keduanya' | 'semua'`) -> ternormalisasi
 * - Nilai tidak dikenal (mis. `'afterparty'`) -> `null` agar ditolak dengan kode galat jelas.
 */
export function parseStrictGuestSessionScope(raw: unknown): GuestSessionScope | null {
  if (raw === null || raw === undefined) return 'all'
  if (typeof raw !== 'string') return null
  const token = cleanToken(raw)
  if (!token) return 'all'
  if (AKAD_ALIASES.has(token)) return 'akad'
  if (RESEPSI_ALIASES.has(token)) return 'resepsi'
  if (ALL_ALIASES.has(token)) return 'all'
  return null
}

/**
 * Parser opsional untuk impor CSV/Excel/tempel:
 * mengembalikan `undefined` bila kolom kosong, atau nilai ternormalisasi bila terisi.
 */
export function parseOptionalGuestSessionImport(raw: unknown): GuestSessionScope | undefined {
  const token = cleanToken(raw)
  if (!token) return undefined
  if (AKAD_ALIASES.has(token)) return 'akad'
  if (RESEPSI_ALIASES.has(token)) return 'resepsi'
  if (ALL_ALIASES.has(token)) return 'all'
  return 'all'
}

/** Cek apakah sel teks singkat kemungkinan besar berupa nilai kolom `Sesi` (untuk tempel TSV). */
export function looksLikeGuestSessionToken(raw: unknown): boolean {
  const token = cleanToken(raw)
  if (!token) return false
  return AKAD_ALIASES.has(token) || RESEPSI_ALIASES.has(token) || ALL_ALIASES.has(token)
}

/** Format label ringkas untuk pil tabel & ekspor Excel/CSV (`Semua` / `Akad` / `Resepsi`). */
export function formatGuestSessionLabel(scope: GuestSessionScope | string | null | undefined): string {
  return GUEST_SESSION_LABELS[normalizeGuestSessionScope(scope)]
}

/** Format label alami untuk pesan WhatsApp (`Akad & Resepsi` / `Akad Nikah` / `Resepsi`). */
export function formatGuestSessionWaLabel(scope: GuestSessionScope | string | null | undefined): string {
  return GUEST_SESSION_WA_LABELS[normalizeGuestSessionScope(scope)]
}

/** Predikat filter `Semua Sesi` pada tabel tamu (`'__all__'` meloloskan semua baris). */
export function matchesGuestSessionFilter(
  rowScope: GuestSessionScope | string | null | undefined,
  filter: GuestSessionFilter | undefined,
  allToken = '__all__',
): boolean {
  if (!filter || filter === allToken) return true
  return normalizeGuestSessionScope(rowScope) === filter
}

/**
 * Helper murni pembaruan massal `sessionScope` pada daftar tamu/baris lokal:
 * hanya mengubah baris yang ID-nya termasuk dalam `targetIds` dan tidak ditandai hapus.
 */
export function applyBulkGuestSessionScope<
  T extends { id: string; sessionScope?: GuestSessionScope; deleteMarked?: boolean },
>(
  rows: readonly T[],
  targetIds: ReadonlySet<string> | readonly string[],
  nextScope: GuestSessionScope,
): { rows: T[]; updatedCount: number } {
  const idSet = targetIds instanceof Set ? targetIds : new Set(targetIds)
  if (idSet.size === 0) return { rows: rows.slice(), updatedCount: 0 }
  let updatedCount = 0
  const next = rows.map((row) => {
    if (!idSet.has(row.id) || row.deleteMarked) return row
    updatedCount += 1
    if (normalizeGuestSessionScope(row.sessionScope) === nextScope) return row
    return { ...row, sessionScope: nextScope }
  })
  return { rows: next, updatedCount }
}
