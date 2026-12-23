import type { AlbumConfig } from './types'

const MAX_SLUG_LENGTH = 80

/**
 * Menormalkan teks bebas menjadi slug URL-safe huruf kecil (mis. "Shefa & Adel" -> "shefa-adel").
 */
export function normalizeAlbumSlug(raw: string): string {
  return raw
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, MAX_SLUG_LENGTH)
    .replace(/-+$/g, '')
}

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
