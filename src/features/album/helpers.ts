import type { AlbumConfig } from './types'
import { normalizeAlbumSlug } from './slug'

export { normalizeAlbumSlug }

/**
 * Menentukan apakah galeri foto bersama sudah terbuka untuk tamu.
 * - Mode `live`: selalu terbuka.
 * - Mode `scheduled`: terbuka hanya jika `revealAt` terisi dan waktunya telah tiba.
 */
export function isAlbumRevealed(
  config: Pick<AlbumConfig, 'revealMode' | 'revealAt'>,
  nowMs: number = Date.now(),
): boolean {
  if (config.revealMode === 'live') return true
  if (config.revealMode !== 'scheduled' || !config.revealAt) return false
  const revealTime = Date.parse(config.revealAt)
  if (Number.isNaN(revealTime)) return false
  return nowMs >= revealTime
}

/**
 * Menghitung sisa kuota unggah tamu, selalu dijepit minimal 0.
 */
export function remainingQuota(maxPhotosPerGuest: number, uploadedCount: number): number {
  const safeMax = Number.isFinite(maxPhotosPerGuest)
    ? Math.max(0, Math.floor(maxPhotosPerGuest))
    : 0
  const safeUploaded = Number.isFinite(uploadedCount)
    ? Math.max(0, Math.floor(uploadedCount))
    : 0
  return Math.max(0, safeMax - safeUploaded)
}

/**
 * Memformat hitung mundur menuju waktu buka galeri dalam Bahasa Indonesia.
 */
export function formatRevealCountdown(
  revealAt: string | null | undefined,
  nowMs: number = Date.now(),
): string {
  if (!revealAt) return 'Jadwal buka belum ditentukan'
  const targetMs = Date.parse(revealAt)
  if (Number.isNaN(targetMs)) return 'Jadwal buka belum ditentukan'

  const diffMs = targetMs - nowMs
  if (diffMs <= 0) return 'Sudah terbuka'
  if (diffMs < 60_000) return 'Kurang dari 1 menit lagi'

  const totalMinutes = Math.floor(diffMs / 60_000)
  const days = Math.floor(totalMinutes / (60 * 24))
  const hours = Math.floor((totalMinutes % (60 * 24)) / 60)
  const minutes = totalMinutes % 60

  if (days > 0) {
    return hours > 0 ? `${days} hari ${hours} jam lagi` : `${days} hari lagi`
  }
  if (hours > 0) {
    return minutes > 0 ? `${hours} jam ${minutes} menit lagi` : `${hours} jam lagi`
  }
  return `${minutes} menit lagi`
}

/**
 * Format singkat hitung mundur untuk bilah metrik kompak (mis. "2h 4j", "3j 15m", "< 1m").
 */
export function formatRevealCountdownCompact(
  revealAt: string | null | undefined,
  nowMs: number = Date.now(),
): string {
  if (!revealAt) return 'Terjadwal'
  const targetMs = Date.parse(revealAt)
  if (Number.isNaN(targetMs)) return 'Terjadwal'

  const diffMs = targetMs - nowMs
  if (diffMs <= 0) return 'Terbuka'
  if (diffMs < 60_000) return '< 1 mnt'

  const totalMinutes = Math.floor(diffMs / 60_000)
  const days = Math.floor(totalMinutes / (60 * 24))
  const hours = Math.floor((totalMinutes % (60 * 24)) / 60)
  const minutes = totalMinutes % 60

  if (days > 0) return hours > 0 ? `${days}h ${hours}j` : `${days} hari`
  if (hours > 0) return minutes > 0 ? `${hours}j ${minutes}m` : `${hours} jam`
  return `${minutes} mnt`
}

const memoryDeviceTokens = new Map<string, string>()

function generateSafeUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  const bytes = new Uint8Array(16)
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes)
  } else {
    for (let i = 0; i < 16; i++) {
      bytes[i] = Math.floor(Math.random() * 256)
    }
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

/**
 * Mengambil atau membuat `device_token` stabil per slug album pada `localStorage`
 * dengan kunci `pintu_album_device_<normalizedSlug>`, tanpa fallback kunci bersama
 * antar slug (mengembalikan string kosong bila slug tidak valid).
 */
export function getOrCreateAlbumDeviceToken(slug: string): string {
  const cleanSlug = normalizeAlbumSlug(slug)
  if (!cleanSlug) return ''
  const storageKey = `pintu_album_device_${cleanSlug}`

  let storageAvailable = false
  if (typeof window !== 'undefined') {
    try {
      const existing = window.localStorage.getItem(storageKey)?.trim()
      storageAvailable = true
      if (existing && existing.length <= 128) {
        memoryDeviceTokens.set(storageKey, existing)
        return existing
      }
    } catch {
      // Abaikan jika localStorage tidak tersedia (mis. mode privat ketat)
    }
  }

  // Hanya gunakan cache in-memory saat localStorage benar-benar tidak dapat diakses;
  // jika localStorage terbaca namun kosong/dibersihkan, selalu cetak token baru.
  if (!storageAvailable) {
    const cached = memoryDeviceTokens.get(storageKey)
    if (cached) return cached
  }

  const created = generateSafeUuid()
  memoryDeviceTokens.set(storageKey, created)

  if (storageAvailable && typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(storageKey, created)
    } catch {
      // Tetap gunakan token in-memory untuk sesi halaman aktif
    }
  }

  return created
}

export type AlbumViewMode = 'feed' | 'grid'

const VIEW_MODE_STORAGE_KEY = 'pintu_album_view_mode_v2'

/** Membaca mode tampilan Masonry/Feed tersimpan (default Masonry `'grid'` di ponsel & desktop). */
export function readAlbumViewMode(): AlbumViewMode {
  if (typeof window !== 'undefined') {
    try {
      const saved = window.localStorage.getItem(VIEW_MODE_STORAGE_KEY)
      if (saved === 'feed' || saved === 'grid') return saved
    } catch {
      // Abaikan jika localStorage diblokir
    }
  }
  return 'grid'
}

/** Menyimpan pilihan mode tampilan Masonry/Feed secara persisten. */
export function writeAlbumViewMode(mode: AlbumViewMode): void {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(VIEW_MODE_STORAGE_KEY, mode)
  } catch {
    // Abaikan jika localStorage diblokir
  }
}

/**
 * Menjepit rasio aspek foto feed antara 4:5 (0.8) dan 16:9 (~1.778) agar foto
 * tetap proporsional tanpa memicu pergeseran tata letak (CLS) atau terlalu tinggi.
 */
export function clampPhotoAspectRatio(width: number, height: number): number {
  const safeW = Number.isFinite(width) && width > 0 ? width : 4
  const safeH = Number.isFinite(height) && height > 0 ? height : 5
  const raw = safeW / safeH
  return Math.max(4 / 5, Math.min(16 / 9, raw))
}

/**
 * Menjepit rasio aspek foto pada galeri Masonry Pinterest agar potret vertikal
 * maupun lanskap lebar tetap mengekspresikan proporsi aslinya tanpa dimensi ekstrem.
 */
export function clampMasonryAspectRatio(width: number, height: number): number {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return 4 / 5
  }
  const raw = width / height
  return Math.max(0.56, Math.min(1.85, raw))
}

export interface MasonryColumnItem<T> {
  item: T
  originalIndex: number
}

/**
 * Membagi item secara deterministik ke kolom terpendek (greedy shortest-column)
 * agar foto terbaru selalu tampil dari kiri ke kanan di baris atas, tinggi kolom
 * seimbang, dan paginasi tambahan tidak pernah mengacak posisi foto yang sudah tampil.
 */
export function distributeMasonryColumns<T>(
  items: readonly T[],
  columnCount: number,
  getAspectRatio: (item: T) => number,
): MasonryColumnItem<T>[][] {
  const safeCols = Math.max(1, Math.floor(Number.isFinite(columnCount) ? columnCount : 1))
  const columns: MasonryColumnItem<T>[][] = Array.from({ length: safeCols }, () => [])
  const heights: number[] = Array.from({ length: safeCols }, () => 0)

  for (let originalIndex = 0; originalIndex < items.length; originalIndex++) {
    const item = items[originalIndex]
    let targetCol = 0
    for (let col = 1; col < safeCols; col++) {
      if (heights[col] < heights[targetCol]) {
        targetCol = col
      }
    }
    const rawRatio = getAspectRatio(item)
    const safeRatio = Number.isFinite(rawRatio) && rawRatio > 0 ? Math.max(0.2, rawRatio) : 0.8
    columns[targetCol].push({ item, originalIndex })
    heights[targetCol] += 1 / safeRatio + 0.08
  }

  return columns
}

/** Mengambil nama panggilan singkat (kata pertama bermakna) untuk bubble cerita. */
export function getContributorShortName(name: string): string {
  const trimmed = name.trim()
  if (!trimmed) return 'Tamu'
  const parts = trimmed.split(/\s+/).filter(Boolean)
  if (parts.length <= 1) return trimmed
  const firstClean = parts[0].replace(/\.$/, '').toLowerCase()
  const honorifics = new Set(['bpk', 'bapak', 'ibu', 'sdr', 'sdri', 'h', 'hj', 'dr', 'drs', 'ir', 'prof'])
  if (honorifics.has(firstClean) && parts[1]) {
    return parts[1]
  }
  return parts[0]
}

/** Format waktu singkat ala linimasa sosial (`Baru saja`, `5 mnt`, `21.23`, atau `23 Des`). */
export function formatSocialPostTime(iso: string, nowMs: number = Date.now()): string {
  if (!iso) return ''
  const parsed = Date.parse(iso)
  if (Number.isNaN(parsed)) return ''
  const diffMs = Math.max(0, nowMs - parsed)
  const mins = Math.floor(diffMs / 60_000)
  if (mins < 1) return 'Baru saja'
  if (mins < 60) return `${mins} mnt`
  const date = new Date(parsed)
  const now = new Date(nowMs)
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate()
  if (sameDay) {
    return date.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })
  }
  return date.toLocaleDateString('id-ID', { day: 'numeric', month: 'short' })
}

/**
 * Menyusun nama berkas unduhan satuan yang rapi (`<slug>-<nama>-<001>.<ext>`).
 * Sengaja tinggal di `helpers.ts` agar `albumZip.ts` tetap 100% lazy-imported.
 */
export function buildSinglePhotoDownloadName(params: {
  slug: string
  contributorName: string
  index: number
  storagePath: string
  contentType?: string | null
}): string {
  const safeSlug = normalizeAlbumSlug(params.slug) || 'album'
  const safeAuthor = normalizeAlbumSlug(params.contributorName).slice(0, 32) || 'tamu'
  const padIndex = String(Math.max(1, Math.floor(params.index))).padStart(3, '0')
  const mime = (params.contentType ?? '').toLowerCase()

  let ext = 'webp'
  if (mime.includes('jpeg') || mime.includes('jpg')) {
    ext = 'jpg'
  } else if (mime.includes('png')) {
    ext = 'png'
  } else {
    const pathMatch = params.storagePath.match(/\.([a-z0-9]+)(?:[?#].*)?$/i)
    const rawExt = pathMatch?.[1]?.toLowerCase()
    if (rawExt === 'jpeg' || rawExt === 'jpg') ext = 'jpg'
    else if (rawExt === 'png') ext = 'png'
  }

  return `${safeSlug}-${safeAuthor}-${padIndex}.${ext}`
}

/**
 * Menyusun path relatif menuju Album Acara dari Kartu Akses Tamu (`/i/:token`)
 * agar `PublicAlbumScreen` otomatis mengisi nama tamu dan menautkan `guest_id`.
 */
const EVENT_TITLE_PREFIXES = [
  'pernikahan',
  'resepsi',
  'akad nikah',
  'akad',
  'the wedding of',
  'wedding of',
  'walimatul ursy',
  'walimatul',
  'acara',
] as const

/**
 * Menghapus awalan acara berbahasa Indonesia/Inggris agar monogram diambil dari nama pasangan.
 */
export function stripEventTitlePrefixes(title: string): string {
  let rest = title.trim()
  if (!rest) return rest

  let changed = true
  while (changed) {
    changed = false
    const lower = rest.toLowerCase()
    for (const prefix of EVENT_TITLE_PREFIXES) {
      if (lower.startsWith(`${prefix} `)) {
        rest = rest.slice(prefix.length).trim()
        changed = true
        break
      }
    }
  }
  return rest
}

/**
 * Monogram dua huruf untuk sampul (mis. "Pernikahan Armando & Saputra" → `AS`).
 */
export function extractEventMonogram(title: string): string {
  const core = stripEventTitlePrefixes(title)
  if (!core) return 'AA'

  const pairParts = core
    .split(/\s*(?:&|\+|dan)\s*/i)
    .map((part) => part.trim())
    .filter(Boolean)

  if (pairParts.length >= 2) {
    const a = pairParts[0].replace(/[^A-Za-zÀ-ÿ]/g, '')[0]
    const b = pairParts[1].replace(/[^A-Za-zÀ-ÿ]/g, '')[0]
    if (a && b) return `${a}${b}`.toUpperCase()
  }

  const words = core
    .split(/\s+/)
    .map((w) => w.replace(/[^A-Za-zÀ-ÿ]/g, ''))
    .filter((w) => w.length > 0)

  if (words.length >= 2) {
    return `${words[0][0]}${words[1][0]}`.toUpperCase()
  }
  if (words.length === 1 && words[0].length >= 2) {
    return words[0].slice(0, 2).toUpperCase()
  }
  return 'AA'
}

export function buildInvitationAlbumUrl(
  albumSlug: string | null | undefined,
  inviteToken?: string | null,
): string | null {
  const cleanSlug = albumSlug ? normalizeAlbumSlug(albumSlug) : ''
  if (!cleanSlug) return null
  const cleanToken = inviteToken?.trim() ?? ''
  if (!cleanToken) return `/a/${cleanSlug}`
  return `/a/${cleanSlug}?invite=${encodeURIComponent(cleanToken)}`
}
