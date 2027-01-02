/**
 * Logika domain & preferensi Mode Scan Meja Regis (murni & teruji).
 *
 * Memisahkan kebijakan cooldown token ganda (2,5 detik), resolusi foto sampul
 * mempelai untuk keadaan Idle digital concierge, pemformatan lokasi meja/kursi,
 * serta persistensi preferensi petugas agar komponen UI tetap tipis dan cepat.
 */
import type { EventRecord } from '../data/types'
import { resolveWelcomeBackdropUrl } from '../data/albumStorage'
import { parseGuestQrPayload } from './qrPipeline'

/** Jeda diam untuk token QR yang sama (2,5 dtk) agar tidak ter-scan ganda saat tamu menurunkan ponsel. */
export const SAME_TOKEN_COOLDOWN_MS = 2500

/** Durasi tampil otomatis kartu Berhasil sebelum kembali tenang ke Idle (~3,5 dtk). */
export const AUTO_RESET_SUCCESS_MS = 3500

/** Durasi tampil otomatis kartu Sudah Check-In / Hadir Sebagian (~4,8 dtk). */
export const AUTO_RESET_DUPLICATE_MS = 4800

/** Durasi tampil otomatis kartu Tidak Dikenali (~5,5 dtk). */
export const AUTO_RESET_ERROR_MS = 5500

export type CameraFacing = 'environment' | 'user'

export interface ScanModePrefs {
  autoCheckIn: boolean
  /** Mode eksposur ballroom (-1.0 EV) bila kamera mendukung `exposureCompensation`. */
  antiGlare: boolean
  muted: boolean
  facing: CameraFacing
  /** `null` = ikuti bawaan kamera (cermin aktif otomatis saat kamera depan, mati saat belakang). */
  mirrorOverride: boolean | null
}

const SCAN_PREFS_KEY = 'nero:meja-regis:scan-prefs:v1'

export const DEFAULT_SCAN_PREFS: ScanModePrefs = {
  autoCheckIn: true,
  antiGlare: true,
  muted: false,
  facing: 'environment',
  mirrorOverride: null,
}

export function readScanModePrefs(): ScanModePrefs {
  if (typeof window === 'undefined') return { ...DEFAULT_SCAN_PREFS }
  try {
    const raw = window.localStorage.getItem(SCAN_PREFS_KEY)
    if (!raw) return { ...DEFAULT_SCAN_PREFS }
    const parsed = JSON.parse(raw) as Partial<ScanModePrefs>
    return {
      autoCheckIn: typeof parsed.autoCheckIn === 'boolean' ? parsed.autoCheckIn : true,
      antiGlare: typeof parsed.antiGlare === 'boolean' ? parsed.antiGlare : true,
      muted: typeof parsed.muted === 'boolean' ? parsed.muted : false,
      facing: parsed.facing === 'user' ? 'user' : 'environment',
      mirrorOverride:
        typeof parsed.mirrorOverride === 'boolean' ? parsed.mirrorOverride : null,
    }
  } catch {
    return { ...DEFAULT_SCAN_PREFS }
  }
}

export function writeScanModePrefs(prefs: ScanModePrefs): void {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(SCAN_PREFS_KEY, JSON.stringify(prefs))
  } catch {
    /* abaikan saat storage penuh atau diblokir */
  }
}

/** Hitung status cermin efektif: bila tidak di-override, otomatis cermin saat kamera depan. */
export function resolveEffectiveMirror(
  facing: CameraFacing,
  mirrorOverride: boolean | null,
): boolean {
  return mirrorOverride !== null ? mirrorOverride : facing === 'user'
}

/**
 * Penjaga cooldown untuk token QR identik:
 * - Token yang SAMA dalam 2,5 detik terakhir diabaikan diam-diam (tamu masih menurunkan ponsel).
 * - Token BARU yang berbeda selalu lolos seketika (0ms preemption) dan menggantikan kunci aktif.
 */
export interface SameTokenCooldown {
  shouldIgnore: (key: string) => boolean
  record: (key: string) => void
  clear: (key?: string) => void
}

export function createSameTokenCooldown(opts?: {
  windowMs?: number
  now?: () => number
}): SameTokenCooldown {
  const windowMs = Math.max(0, opts?.windowMs ?? SAME_TOKEN_COOLDOWN_MS)
  const now = opts?.now ?? (() => Date.now())
  let last: { key: string; at: number } | null = null

  return {
    shouldIgnore(key: string): boolean {
      const clean = key.trim()
      if (!clean || !last) return false
      if (last.key !== clean) return false
      return now() - last.at < windowMs
    },
    record(key: string): void {
      const clean = key.trim()
      if (!clean) return
      last = { key: clean, at: now() }
    },
    clear(key?: string): void {
      if (!key) {
        last = null
        return
      }
      if (last?.key === key.trim()) {
        last = null
      }
    },
  }
}

/**
 * Menormalkan payload QR mentah menjadi kunci cooldown kanonis agar tautan URL
 * undangan dan awalan legacy `PNT:` untuk tamu yang sama diperlakukan identik.
 */
export function resolveScanTokenKey(
  rawValue: string,
  activeEventSlug?: string | null,
  alternateSlugs?: readonly (string | null | undefined)[],
): string {
  const trimmed = rawValue.trim()
  if (!trimmed) return ''
  const parsed = parseGuestQrPayload(trimmed, activeEventSlug, { alternateSlugs })
  if (parsed.ok) return `token:${parsed.token}`
  if (parsed.reason === 'event_mismatch') return `mismatch:${parsed.eventSlug}:${parsed.token}`
  return `raw:${trimmed}`
}

/**
 * Memilih foto sampul mempelai terbaik yang sudah tersedia di data acara
 * (Layar Sapa backdrop → Cover Hero undangan → Thumbnail WA → null untuk monogram NERO).
 */
export function resolveEventCoverPhotoUrl(
  event: Pick<EventRecord, 'welcomeBackdropUrls' | 'invitationConfig'> | null | undefined,
): string | null {
  if (!event) return null

  const firstBackdrop = event.welcomeBackdropUrls?.find((u) => Boolean(u?.trim()))
  if (firstBackdrop) {
    const resolved = resolveWelcomeBackdropUrl(firstBackdrop)
    if (resolved) return resolved
  }

  const cfg = (event.invitationConfig ?? {}) as Record<string, unknown>
  const cover =
    cfg.cover && typeof cfg.cover === 'object' ? (cfg.cover as Record<string, unknown>) : null
  const candidates: unknown[] = [
    cover?.heroPhotoUrl,
    cfg.waShareThumbnailUrl,
    (cfg.preloader && typeof cfg.preloader === 'object'
      ? (cfg.preloader as Record<string, unknown>).photoUrl
      : null),
  ]

  for (const candidate of candidates) {
    if (typeof candidate !== 'string') continue
    const clean = candidate.trim()
    if (!clean) continue
    if (/^https?:\/\//i.test(clean)) return clean
    const resolved = resolveWelcomeBackdropUrl(clean)
    if (resolved) return resolved
  }

  return null
}

export interface FormattedSeatLocation {
  primary: string
  secondary: string | null
  assigned: boolean
}

/** Memformat label meja / kursi bebas + ruangan/area secara ringkas untuk tampilan Mode Scan. */
export function formatScanSeatLocation(params: {
  tableName?: string | null
  looseLabels?: readonly string[]
  roomLabel?: string | null
  areaLabel?: string | null
}): FormattedSeatLocation {
  const cleanTable = params.tableName?.trim()
  const loose = (params.looseLabels ?? []).map((s) => s.trim()).filter(Boolean)
  const secondaryParts = [params.roomLabel?.trim(), params.areaLabel?.trim()].filter(
    (s): s is string => Boolean(s),
  )
  const secondary = secondaryParts.length > 0 ? secondaryParts.join(' · ') : null

  if (cleanTable) {
    const primary = /^meja\b/i.test(cleanTable) ? cleanTable : `Meja ${cleanTable}`
    return { primary, secondary, assigned: true }
  }
  if (loose.length > 0) {
    return { primary: loose.join(', '), secondary, assigned: true }
  }
  return {
    primary: 'Kursi disiapkan petugas',
    secondary,
    assigned: false,
  }
}
