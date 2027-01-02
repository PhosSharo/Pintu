/**
 * Logika murni siklus retensi media berbasis tanggal acara & alur penghapusan aman (Cloudflare R2 + legacy Supabase Storage).
 *
 * Dipakai bersama oleh:
 * - Panel Admin & Portal Pengantin (banner peringatan masa tenggang ekspor)
 * - Konsol Superadmin ("Retensi & Penyimpanan")
 * - Pengujian unit (`mediaRetention.test.ts`)
 */
import type { EventStatus, MediaRetentionPolicy } from '../data/types'

export const DEFAULT_RETENTION_DAYS = 120
export const MIN_RETENTION_DAYS = 7
export const MAX_RETENTION_DAYS = 3650

export const DEFAULT_WARNING_DAYS = 15
export const MIN_WARNING_DAYS = 1
export const MAX_WARNING_DAYS = 90

export const RETENTION_POLICY_PRESETS = [90, 120, 180, 365] as const
export const EXTEND_RETENTION_PRESETS = [30, 90, 120, 365] as const

export const DEFAULT_MEDIA_RETENTION_POLICY: MediaRetentionPolicy = {
  defaultRetentionDays: DEFAULT_RETENTION_DAYS,
  retentionWarningDays: DEFAULT_WARNING_DAYS,
  updatedAt: null,
}

const MS_PER_DAY = 24 * 60 * 60 * 1000
const DATE_ONLY_RE = /^\d{4}-\d{2}-\d{2}$/

export type RetentionTabFilter = 'expired' | 'expiring_soon' | 'all' | 'demo'
export type RetentionLifecycleBucket = 'demo' | 'purged' | 'expired' | 'expiring_soon' | 'active'

export interface RetentionEventLike {
  id: string
  name: string
  slug?: string | null
  portalSlug?: string | null
  date: string | null
  status: EventStatus
  retentionDays?: number | null
  expiresAt?: string | null
  expiresAtManual?: boolean
  isDemo?: boolean
  mediaPurgedAt?: string | null
  createdAt?: string | null
}

export interface ComputeExpiresAtInput {
  eventDate: string | null | undefined
  createdAt?: string | null
  retentionDays?: number | null
  defaultRetentionDays?: number
  expiresAtManual?: boolean
  currentExpiresAt?: string | null
  now?: Date
}

export interface RetentionBannerEvaluation {
  show: boolean
  reason:
    | 'demo_exempt'
    | 'already_purged'
    | 'event_archived'
    | 'no_expiry'
    | 'outside_window'
    | 'within_warning_window'
    | 'expired_grace'
  expiresAt: string | null
  formattedExpiresAt: string
  daysRemaining: number | null
  isExpired: boolean
  warningDays: number
}

export interface PurgeEligibilityResult {
  allowed: boolean
  code?: 'demo_event_protected'
  message?: string
}

export interface PurgeDryRunSummary {
  eventId: string
  eventName?: string
  objectCount: number
  totalBytes: number
  sampleKeys: string[]
  legacySupabaseCount: number
  legacySupabaseBytes: number
  r2ObjectCount: number
  r2TotalBytes: number
  r2Configured: boolean
}

export interface PurgeRequestPlan {
  event_id: string
  dry_run: boolean
}

export function clampRetentionDays(raw: number | null | undefined): number {
  if (raw === null || raw === undefined || !Number.isFinite(raw)) {
    return DEFAULT_RETENTION_DAYS
  }
  return Math.max(MIN_RETENTION_DAYS, Math.min(MAX_RETENTION_DAYS, Math.round(raw)))
}

export function clampWarningDays(raw: number | null | undefined): number {
  if (raw === null || raw === undefined || !Number.isFinite(raw)) {
    return DEFAULT_WARNING_DAYS
  }
  return Math.max(MIN_WARNING_DAYS, Math.min(MAX_WARNING_DAYS, Math.round(raw)))
}

export function resolveEffectiveRetentionDays(
  eventRetentionDays: number | null | undefined,
  globalDefaultDays: number | null | undefined = DEFAULT_RETENTION_DAYS,
): number {
  if (eventRetentionDays !== null && eventRetentionDays !== undefined && Number.isFinite(eventRetentionDays)) {
    return clampRetentionDays(eventRetentionDays)
  }
  return clampRetentionDays(globalDefaultDays)
}

/** Parsing tanggal `YYYY-MM-DD` (seperti `events.date::timestamptz` UTC) atau ISO timestamptz. */
export function parseRetentionTimestamp(value: string | null | undefined): number | null {
  if (!value) return null
  const clean = value.trim()
  if (!clean) return null
  if (DATE_ONLY_RE.test(clean)) {
    const ms = Date.parse(`${clean}T00:00:00.000Z`)
    return Number.isNaN(ms) ? null : ms
  }
  const ms = Date.parse(clean)
  return Number.isNaN(ms) ? null : ms
}

/**
 * Menghitung `expires_at` acara mengikuti logika trigger Postgres:
 * - Bila `expiresAtManual === true` dan `currentExpiresAt` sah, nilai manual DIPERTAHANKAN
 *   sehingga perubahan `eventDate` atau `defaultRetentionDays` tidak menimpa perpanjangan manual.
 * - Selain itu, dihitung dari `coalesce(eventDate, createdAt, now) + effectiveRetentionDays`.
 */
export function computeEventExpiresAt(input: ComputeExpiresAtInput): string {
  const existingManualMs = parseRetentionTimestamp(input.currentExpiresAt)
  if (input.expiresAtManual && existingManualMs !== null) {
    return new Date(existingManualMs).toISOString()
  }

  const effectiveDays = resolveEffectiveRetentionDays(
    input.retentionDays,
    input.defaultRetentionDays ?? DEFAULT_RETENTION_DAYS,
  )

  const baseMs =
    parseRetentionTimestamp(input.eventDate) ??
    parseRetentionTimestamp(input.createdAt) ??
    (input.now ?? new Date()).getTime()

  return new Date(baseMs + effectiveDays * MS_PER_DAY).toISOString()
}

/**
 * Menghitung tanggal kedaluwarsa baru saat Superadmin menekan preset `+30/+90/+120/+365 hari`.
 * Selalu berbasis `max(currentExpiresAt, now)` agar acara yang sudah lewat masa aktif
 * mendapatkan tambahan penuh dari hari ini.
 */
export function computeExtendedExpiresAt(
  currentExpiresAt: string | null | undefined,
  extendDays: number,
  now: Date = new Date(),
): string {
  const safeDays = Math.max(1, Math.min(MAX_RETENTION_DAYS, Math.round(extendDays)))
  const currentMs = parseRetentionTimestamp(currentExpiresAt)
  const baseMs = currentMs !== null ? Math.max(currentMs, now.getTime()) : now.getTime()
  return new Date(baseMs + safeDays * MS_PER_DAY).toISOString()
}

/**
 * Format tanggal Indonesia yang konsisten untuk tampilan masa aktif media (mis. "15 Mei 2027").
 */
export function formatRetentionDateId(iso: string | null | undefined): string {
  const ms = parseRetentionTimestamp(iso)
  if (ms === null) return '—'
  try {
    return new Intl.DateTimeFormat('id-ID', {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    }).format(new Date(ms))
  } catch {
    return new Date(ms).toISOString().slice(0, 10)
  }
}

/**
 * Evaluasi tampilan banner peringatan ekspor pada Panel Admin & Portal Pengantin.
 * Muncul HANYA untuk acara aktif, bukan demo, belum dihapus medianya, dan berada
 * di dalam jendela `retentionWarningDays` sebelum `expiresAt` (atau sudah lewat masa aktif
 * namun medianya belum dihapus).
 */
export function evaluateRetentionBanner(
  event: RetentionEventLike | null | undefined,
  policy: Pick<MediaRetentionPolicy, 'retentionWarningDays'> | null | undefined,
  now: Date = new Date(),
): RetentionBannerEvaluation {
  const warningDays = clampWarningDays(policy?.retentionWarningDays)

  if (!event) {
    return {
      show: false,
      reason: 'no_expiry',
      expiresAt: null,
      formattedExpiresAt: '—',
      daysRemaining: null,
      isExpired: false,
      warningDays,
    }
  }

  if (event.isDemo) {
    return {
      show: false,
      reason: 'demo_exempt',
      expiresAt: event.expiresAt ?? null,
      formattedExpiresAt: formatRetentionDateId(event.expiresAt),
      daysRemaining: null,
      isExpired: false,
      warningDays,
    }
  }

  if (event.mediaPurgedAt) {
    return {
      show: false,
      reason: 'already_purged',
      expiresAt: event.expiresAt ?? null,
      formattedExpiresAt: formatRetentionDateId(event.expiresAt),
      daysRemaining: null,
      isExpired: true,
      warningDays,
    }
  }

  if (event.status !== 'aktif') {
    return {
      show: false,
      reason: 'event_archived',
      expiresAt: event.expiresAt ?? null,
      formattedExpiresAt: formatRetentionDateId(event.expiresAt),
      daysRemaining: null,
      isExpired: false,
      warningDays,
    }
  }

  const expiresMs = parseRetentionTimestamp(event.expiresAt)
  if (expiresMs === null) {
    return {
      show: false,
      reason: 'no_expiry',
      expiresAt: null,
      formattedExpiresAt: '—',
      daysRemaining: null,
      isExpired: false,
      warningDays,
    }
  }

  const diffMs = expiresMs - now.getTime()
  const formattedExpiresAt = formatRetentionDateId(event.expiresAt)

  if (diffMs <= 0) {
    return {
      show: true,
      reason: 'expired_grace',
      expiresAt: event.expiresAt ?? null,
      formattedExpiresAt,
      daysRemaining: 0,
      isExpired: true,
      warningDays,
    }
  }

  const daysRemaining = Math.ceil(diffMs / MS_PER_DAY)
  if (daysRemaining > warningDays) {
    return {
      show: false,
      reason: 'outside_window',
      expiresAt: event.expiresAt ?? null,
      formattedExpiresAt,
      daysRemaining,
      isExpired: false,
      warningDays,
    }
  }

  return {
    show: true,
    reason: 'within_warning_window',
    expiresAt: event.expiresAt ?? null,
    formattedExpiresAt,
    daysRemaining,
    isExpired: false,
    warningDays,
  }
}

export function classifyRetentionBucket(
  event: Pick<RetentionEventLike, 'isDemo' | 'mediaPurgedAt' | 'expiresAt'>,
  warningDays: number = DEFAULT_WARNING_DAYS,
  now: Date = new Date(),
): RetentionLifecycleBucket {
  if (event.isDemo) return 'demo'
  if (event.mediaPurgedAt) return 'purged'
  const expiresMs = parseRetentionTimestamp(event.expiresAt)
  if (expiresMs === null) return 'active'
  const diffMs = expiresMs - now.getTime()
  if (diffMs <= 0) return 'expired'
  const safeWarning = clampWarningDays(warningDays)
  if (diffMs <= safeWarning * MS_PER_DAY) return 'expiring_soon'
  return 'active'
}

export function matchesRetentionTab(
  event: Pick<RetentionEventLike, 'isDemo' | 'mediaPurgedAt' | 'expiresAt'>,
  tab: RetentionTabFilter,
  warningDays: number = DEFAULT_WARNING_DAYS,
  now: Date = new Date(),
): boolean {
  if (tab === 'all') return true
  const bucket = classifyRetentionBucket(event, warningDays, now)
  if (tab === 'demo') return bucket === 'demo'
  if (tab === 'expired') return bucket === 'expired'
  if (tab === 'expiring_soon') return bucket === 'expiring_soon'
  return true
}

/** Hard guard: acara Demo tidak pernah boleh dihapus medianya. */
export function evaluatePurgeEligibility(
  event: Pick<RetentionEventLike, 'isDemo'>,
): PurgeEligibilityResult {
  if (event.isDemo) {
    return {
      allowed: false,
      code: 'demo_event_protected',
      message: 'Acara demo dilindungi secara permanen dan tidak dapat dihapus medianya.',
    }
  }
  return { allowed: true }
}

/** Menyusun payload permintaan `purge-event-media` dengan bawaan aman `dry_run: true`. */
export function buildPurgeRequestPlan(
  eventId: string,
  options?: { dryRun?: boolean },
): PurgeRequestPlan {
  return {
    event_id: eventId.trim(),
    dry_run: options?.dryRun !== false,
  }
}

/**
 * Validasi input konfirmasi pada modal Hapus Media:
 * menerima slug acara yang cocok (tidak peka huruf besar/kecil) ATAU jumlah berkas hasil Dry Run.
 */
export function validatePurgeConfirmation(params: {
  typed: string
  eventSlug?: string | null
  dryRunObjectCount?: number | null
}): boolean {
  const clean = params.typed.trim()
  if (!clean) return false

  const slug = (params.eventSlug ?? '').trim().toLowerCase()
  if (slug && clean.toLowerCase() === slug) {
    return true
  }

  if (
    params.dryRunObjectCount !== null &&
    params.dryRunObjectCount !== undefined &&
    Number.isFinite(params.dryRunObjectCount) &&
    clean === String(Math.max(0, Math.round(params.dryRunObjectCount)))
  ) {
    return true
  }

  return false
}

/** Prefiks deterministik standar objek Cloudflare R2 per acara (`events/{event_id}/`). */
export function buildEventR2Prefix(eventId: string): string {
  const clean = eventId.trim()
  if (!clean) throw new Error('ID acara tidak boleh kosong.')
  return `events/${clean}/`
}

/** Menyusun object key Cloudflare R2 yang deterministik di bawah prefiks acara. */
export function buildEventR2ObjectKey(eventId: string, folder: string, filename: string): string {
  const cleanFolder = folder.replace(/^\/+|\/+$/g, '')
  const cleanFile = filename.replace(/^\/+/, '')
  return `${buildEventR2Prefix(eventId)}${cleanFolder}/${cleanFile}`
}

/** Format ukuran penyimpanan yang rapi (B / KB / MB / GB) untuk tampilan Konsol Superadmin. */
export function formatStorageBytes(bytes: number): string {
  const safe = Number.isFinite(bytes) ? Math.max(0, bytes) : 0
  if (safe < 1024) return `${Math.round(safe)} B`
  const kb = safe / 1024
  if (kb < 1024) return `${kb.toFixed(kb >= 100 ? 0 : 1).replace('.', ',')} KB`
  const mb = kb / 1024
  if (mb < 1024) return `${mb.toFixed(mb >= 100 ? 1 : 2).replace('.', ',')} MB`
  const gb = mb / 1024
  return `${gb.toFixed(2).replace('.', ',')} GB`
}

function isPlainRecord(v: unknown): v is Record<string, unknown> {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v)
}

/**
 * Menghapus referensi URL media yang diunggah dari `invitation_config` pasca-purge
 * sambil mempertahankan seluruh teks, jadwal, kutipan, rekening, dan pengaturan lain.
 */
export function stripPurgedInvitationMedia(rawConfig: unknown): Record<string, unknown> {
  if (!isPlainRecord(rawConfig)) {
    return { mediaPurged: true }
  }
  const next: Record<string, unknown> = { ...rawConfig, mediaPurged: true }

  if (typeof next.desktopBackdropUrl === 'string') next.desktopBackdropUrl = ''
  if (typeof next.waShareThumbnailUrl === 'string') next.waShareThumbnailUrl = ''
  if ('waShareThumbnailBytes' in next) delete next.waShareThumbnailBytes

  if (isPlainRecord(next.cover)) {
    next.cover = {
      ...next.cover,
      heroPhotoUrl: '',
      heroVideoUrl: '',
      heroMediaType: 'photo',
    }
  }

  if (isPlainRecord(next.couple)) {
    const coupleNext: Record<string, unknown> = { ...next.couple }
    if (isPlainRecord(coupleNext.bride)) {
      coupleNext.bride = { ...coupleNext.bride, photoUrl: '' }
    }
    if (isPlainRecord(coupleNext.groom)) {
      coupleNext.groom = { ...coupleNext.groom, photoUrl: '' }
    }
    next.couple = coupleNext
  }

  if (isPlainRecord(next.video)) {
    next.video = {
      ...next.video,
      uploadedUrl: '',
      posterUrl: '',
      sourceType: 'embed',
    }
  }

  if (isPlainRecord(next.story) && Array.isArray(next.story.items)) {
    next.story = {
      ...next.story,
      items: next.story.items.map((item) =>
        isPlainRecord(item) ? { ...item, photoUrl: '' } : item,
      ),
    }
  }

  if (isPlainRecord(next.gallery)) {
    next.gallery = {
      ...next.gallery,
      photos: [],
    }
  }

  if (isPlainRecord(next.gift)) {
    next.gift = {
      ...next.gift,
      qrisImageUrl: '',
    }
  }

  if (isPlainRecord(next.music)) {
    next.music = {
      ...next.music,
      enabled: false,
      audioUrl: '',
    }
  }

  if (isPlainRecord(next.customAssets)) {
    next.customAssets = {
      bgTextureUrl: '',
      topArchUrl: '',
      sideLeftUrl: '',
      sideRightUrl: '',
      bottomOrnamentUrl: '',
      motionOverlayUrl: '',
    }
  }

  return next
}
