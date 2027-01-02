/**
 * Pipeline QR Kanonis & Integritas Data NERO (satu sumber kebenaran).
 *
 * Dipakai seragam oleh:
 * 1. Undangan Digital (`IvoryEditorial`, `KeratonRoyal`, `PalembangPapercut`, & Quick QR `?qr=1`)
 * 2. Kartu QR PNG & Cetak Stiker Thermal (`50×70mm`, `58mm`, `80mm`, `A6`)
 * 3. Pemindai `Pintu` (Kamera QR & pemindai Bluetooth keyboard-wedge)
 * 4. Validasi penulisan tamu (`saveGuest`, `addWalkIn`, `submitGuestMergeRequest`)
 */
import {
  DEFAULT_ROOT_DOMAIN,
  RESERVED_SUBDOMAINS,
  extractEventSlugFromHost,
  getConfiguredRootDomain,
  isDevOrPreviewHostname,
  isValidDomainSlug,
  normalizeDomainSlug,
} from './domainRouter'
import { formatTime } from './format'

/* ============================================================================
 * 1. ENCODER PAYLOAD QR KANONIS
 * ========================================================================== */

export interface BuildGuestQrPayloadOptions {
  token: string
  eventSlug?: string | null
  origin?: string | null
  rootDomain?: string | null
}

/**
 * Membentuk payload QR kanonis tunggal untuk Undangan Digital, Kartu QR PNG, dan
 * Stiker Cetak 50×70mm:
 * - Saat `eventSlug` & `VITE_ROOT_DOMAIN` (bawaan `neromoments.com`) tersedia:
 *   `https://{eventSlug}.neromoments.com/i/{token}?qr=1`
 *   (ringkas untuk QR thermal, memuat `{eventSlug}` untuk penjaga lintas-acara di Pintu,
 *   sekaligus langsung membuka Kartu QR saat dipindai kamera ponsel tamu).
 * - Fallback lokal / tanpa `eventSlug`: `${origin}/i/{token}?qr=1` atau `PNT:{token}`.
 */
export function buildGuestQrPayload(options: BuildGuestQrPayloadOptions): string {
  const cleanToken = sanitizeRawQrInput(options.token)
  if (!cleanToken) return ''

  const encodedToken = encodeURIComponent(cleanToken)
  const slug = normalizeDomainSlug(options.eventSlug)
  const hasValidSlug = isValidDomainSlug(slug)
  const configuredRoot = getConfiguredRootDomain(options.rootDomain)

  if (configuredRoot && hasValidSlug) {
    return `https://${slug}.${configuredRoot}/i/${encodedToken}?qr=1`
  }

  const cleanOrigin = (
    options.origin ??
    (typeof window !== 'undefined' && window.location?.origin && window.location.origin !== 'null'
      ? window.location.origin
      : '')
  )
    .trim()
    .replace(/\/+$/, '')

  if (cleanOrigin) {
    return hasValidSlug
      ? `${cleanOrigin}/${slug}/tamu/i/${encodedToken}?qr=1`
      : `${cleanOrigin}/i/${encodedToken}?qr=1`
  }

  if (configuredRoot) {
    return `https://${configuredRoot}/i/${encodedToken}?qr=1`
  }

  return `PNT:${cleanToken}`
}

/**
 * Membentuk payload QR ringkas untuk tampilan Kartu QR di layar ponsel tamu
 * & cetak stiker Hari-H:
 * - Memakai format kanonis pendek `NERO:{slug}:{token}` (atau `PNT:{token}` bila
 *   tanpa slug) agar versi matriks QR tetap rendah dan modul tetap tebal/mudah
 *   terbaca kamera walau ada glare atau gerak halus, sambil tetap membawa
 *   `eventSlug` untuk penjaga lintas-acara di Pintu.
 */
export function buildCompactGuestQrPayload(options: {
  token: string
  eventSlug?: string | null
}): string {
  const cleanToken = sanitizeRawQrInput(options.token)
  if (!cleanToken) return ''
  const slug = normalizeDomainSlug(options.eventSlug)
  if (isValidDomainSlug(slug)) {
    return `NERO:${slug}:${cleanToken}`
  }
  return `PNT:${cleanToken}`
}

/* ============================================================================
 * 2. PARSER QR KANONIS + PENJAGA LINTAS-ACARA
 * ========================================================================== */

export type QrPayloadFormat =
  | 'subdomain_url'
  | 'path_url'
  | 'legacy_prefix'
  | 'raw_token'

export type ParseGuestQrResult =
  | {
      ok: true
      token: string
      eventSlug?: string
      guestSlug?: string
      format: QrPayloadFormat
    }
  | {
      ok: false
      reason: 'event_mismatch'
      token: string
      eventSlug: string
      activeEventSlug: string
      message: string
    }
  | {
      ok: false
      reason: 'empty' | 'invalid'
      message: string
    }

export interface ParseGuestQrOptions {
  /** Slug alternatif sah milik acara aktif (mis. `portalSlug` bila berbeda dari `slug`). */
  alternateSlugs?: readonly (string | null | undefined)[]
  /** Override domain akar untuk pengujian/custom domain (bawaan `neromoments.com`). */
  rootDomain?: string | null
}

const TOKEN_RE = /^[A-Za-z0-9_-]{4,64}$/

function sanitizeRawQrInput(raw: string | null | undefined): string {
  if (!raw) return ''
  let out = ''
  for (let i = 0; i < raw.length; i++) {
    const code = raw.charCodeAt(i)
    if (
      code <= 0x1f ||
      code === 0x7f ||
      code === 0xfeff ||
      (code >= 0x200b && code <= 0x200d)
    ) {
      continue
    }
    out += raw[i]
  }
  return out.trim()
}

function safeDecode(raw: string): string {
  try {
    return decodeURIComponent(raw)
  } catch {
    return raw
  }
}

function isValidToken(candidate: string): boolean {
  return TOKEN_RE.test(candidate)
}

function extractSubdomainEventSlugFromAnyHost(
  hostname: string,
  rootDomainOverride?: string | null,
): string | null {
  const cleanHost = hostname.trim().toLowerCase().replace(/\.$/, '')
  if (!cleanHost || isDevOrPreviewHostname(cleanHost)) return null

  const root = rootDomainOverride ?? DEFAULT_ROOT_DOMAIN
  const direct = extractEventSlugFromHost(cleanHost, root)
  if (direct) return direct

  // Dukung juga domain kustom lama seperti `{slug}.bynero.com` atau `{slug}.nero.com`
  const parts = cleanHost.split('.').filter(Boolean)
  if (parts.length === 3) {
    const sub = parts[0]
    if (isValidDomainSlug(sub) && !RESERVED_SUBDOMAINS.has(sub)) {
      return sub
    }
  }
  return null
}

function parseInvitationPathSegments(rawPath: string): {
  token: string
  pathEventSlug?: string
  guestSlug?: string
} | null {
  const path =
    (rawPath.startsWith('/') ? rawPath : `/${rawPath}`)
      .replace(/\/{2,}/g, '/')
      .replace(/\/+$/, '') || '/'

  if (/^\/a\/[^/]+\/layar$/i.test(path)) return null

  // `/i/{token}`
  const oneSeg = path.match(/^\/i\/([^/]+)$/i)
  if (oneSeg) {
    const token = safeDecode(oneSeg[1]).trim()
    return isValidToken(token) ? { token } : null
  }

  // `/{guestSlug}/i/{token}` (mis. `/tamu/i/{token}` atau `/budi-santoso/i/{token}`)
  const twoSeg = path.match(/^\/([^/]+)\/i\/([^/]+)$/i)
  if (twoSeg) {
    const token = safeDecode(twoSeg[2]).trim()
    const guestSlug = safeDecode(twoSeg[1]).trim() || undefined
    return isValidToken(token) ? { token, guestSlug } : null
  }

  // `/{eventSlug}/{guestSlug}/i/{token}` (mis. `/{slug}/tamu/i/{token}`)
  const threeSeg = path.match(/^\/([^/]+)\/([^/]+)\/i\/([^/]+)$/i)
  if (threeSeg) {
    const token = safeDecode(threeSeg[3]).trim()
    const rawSlug = safeDecode(threeSeg[1]).trim()
    const normalizedSlug = normalizeDomainSlug(rawSlug)
    const guestSlug = safeDecode(threeSeg[2]).trim() || undefined
    if (!isValidToken(token)) return null
    return {
      token,
      pathEventSlug: isValidDomainSlug(normalizedSlug) ? normalizedSlug : undefined,
      guestSlug,
    }
  }

  return null
}

function applyCrossEventGuard(
  parsed: {
    token: string
    eventSlug?: string
    guestSlug?: string
    format: QrPayloadFormat
  },
  activeEventSlug?: string | null,
  options?: ParseGuestQrOptions,
): ParseGuestQrResult {
  const allowedSlugs = new Set<string>()
  const primaryActive = normalizeDomainSlug(activeEventSlug)
  if (primaryActive && isValidDomainSlug(primaryActive)) {
    allowedSlugs.add(primaryActive)
  }
  for (const alt of options?.alternateSlugs ?? []) {
    const norm = normalizeDomainSlug(alt)
    if (norm && isValidDomainSlug(norm)) allowedSlugs.add(norm)
  }

  if (parsed.eventSlug && allowedSlugs.size > 0 && !allowedSlugs.has(parsed.eventSlug)) {
    return {
      ok: false,
      reason: 'event_mismatch',
      token: parsed.token,
      eventSlug: parsed.eventSlug,
      activeEventSlug: primaryActive || Array.from(allowedSlugs)[0] || '',
      message: `QR ini milik acara lain (${parsed.eventSlug})`,
    }
  }

  return {
    ok: true,
    token: parsed.token,
    ...(parsed.eventSlug ? { eventSlug: parsed.eventSlug } : {}),
    ...(parsed.guestSlug ? { guestSlug: parsed.guestSlug } : {}),
    format: parsed.format,
  }
}

/**
 * Parser kanonis QR tamu — mengekstrak `{ token, eventSlug? }` dari seluruh format sah:
 * 1. URL subdomain baru: `https://{slug}.neromoments.com/{guestSlug}/i/{token}` atau `/i/{token}?qr=1`
 * 2. URL path lama: `https://.../tamu/i/{token}`, `https://.../{slug}/tamu/i/{token}`, atau `/i/{token}`
 * 3. Token mentah & awalan lama (`PNT:{token}`, `pintu:{token}`, `NERO:{slug}:{token}`, `{token}`)
 *
 * Penjaga Lintas-Acara: jika `eventSlug` pada QR berbeda dari `activeEventSlug`,
 * kembalikan `{ ok: false, reason: 'event_mismatch', message: 'QR ini milik acara lain ({slug})' }`.
 */
export function parseGuestQrPayload(
  rawValue: string | null | undefined,
  activeEventSlug?: string | null,
  options?: ParseGuestQrOptions,
): ParseGuestQrResult {
  const cleaned = sanitizeRawQrInput(rawValue)
  if (!cleaned) {
    return { ok: false, reason: 'empty', message: 'Kode QR kosong.' }
  }

  // 1 & 2a. URL absolut (`https://...` atau `http://...`)
  if (/^https?:\/\//i.test(cleaned)) {
    let url: URL
    try {
      url = new URL(cleaned)
    } catch {
      return { ok: false, reason: 'invalid', message: 'Format tautan QR tidak valid.' }
    }

    const hostSlug = extractSubdomainEventSlugFromAnyHost(url.hostname, options?.rootDomain)
    const querySlugRaw = (url.searchParams.get('eventSlug') ?? url.searchParams.get('subdomain') ?? '').trim()
    const querySlug = isValidDomainSlug(querySlugRaw) ? querySlugRaw.toLowerCase() : undefined

    let segs = parseInvitationPathSegments(url.pathname)
    if (!segs && url.hash) {
      const hashPath = url.hash.replace(/^#/, '').split('?')[0] ?? ''
      if (hashPath) segs = parseInvitationPathSegments(hashPath)
    }
    if (!segs) {
      return { ok: false, reason: 'invalid', message: 'Tautan QR bukan undangan tamu yang valid.' }
    }

    const effectiveEventSlug = hostSlug ?? querySlug ?? segs.pathEventSlug
    const format: QrPayloadFormat = hostSlug ? 'subdomain_url' : 'path_url'

    return applyCrossEventGuard(
      {
        token: segs.token,
        eventSlug: effectiveEventSlug,
        guestSlug: segs.guestSlug,
        format,
      },
      activeEventSlug,
      options,
    )
  }

  // 2b. Path relatif (`/i/{token}`, `/tamu/i/{token}`, `/{slug}/tamu/i/{token}`)
  if (cleaned.startsWith('/')) {
    const [pathPart, queryPart = ''] = cleaned.split(/[?#]/)
    const segs = parseInvitationPathSegments(pathPart)
    if (!segs) {
      return { ok: false, reason: 'invalid', message: 'Format path QR tidak valid.' }
    }
    const params = new URLSearchParams(queryPart)
    const querySlugRaw = (params.get('eventSlug') ?? params.get('subdomain') ?? '').trim()
    const querySlug = isValidDomainSlug(querySlugRaw) ? querySlugRaw.toLowerCase() : undefined

    return applyCrossEventGuard(
      {
        token: segs.token,
        eventSlug: querySlug ?? segs.pathEventSlug,
        guestSlug: segs.guestSlug,
        format: 'path_url',
      },
      activeEventSlug,
      options,
    )
  }

  // 3a. Awalan legacy (`PNT:{token}`, `pintu:{token}`, `NERO:{slug}:{token}`, `NERO:{token}`)
  const neroWithSlug = cleaned.match(/^NERO:([a-z0-9-]+):([^:\s]+)$/i)
  if (neroWithSlug) {
    const slug = normalizeDomainSlug(neroWithSlug[1])
    const token = neroWithSlug[2].trim()
    if (!isValidToken(token)) {
      return { ok: false, reason: 'invalid', message: 'Token QR tidak valid.' }
    }
    return applyCrossEventGuard(
      {
        token,
        eventSlug: isValidDomainSlug(slug) ? slug : undefined,
        format: 'legacy_prefix',
      },
      activeEventSlug,
      options,
    )
  }

  const legacyPrefix = cleaned.match(/^(?:PNT|PINTU|NERO):(.+)$/i)
  if (legacyPrefix) {
    const token = legacyPrefix[1].trim()
    if (!isValidToken(token)) {
      return { ok: false, reason: 'invalid', message: 'Token QR tidak valid.' }
    }
    return applyCrossEventGuard(
      {
        token,
        format: 'legacy_prefix',
      },
      activeEventSlug,
      options,
    )
  }

  // 3b. Token mentah (trimmed, sanitized)
  if (isValidToken(cleaned)) {
    return applyCrossEventGuard(
      {
        token: cleaned,
        format: 'raw_token',
      },
      activeEventSlug,
      options,
    )
  }

  return { ok: false, reason: 'invalid', message: 'Kode QR tidak valid atau tidak dikenali.' }
}

/* ============================================================================
 * 3. PENJAGA IDEMPOTENSI CHECK-IN (ANTI DOUBLE-SCAN RACE CONDITION)
 * ========================================================================== */

export const DEFAULT_DOUBLE_SCAN_WINDOW_MS = 2000

export type CheckInGuardDecision =
  | { allowed: true }
  | {
      allowed: false
      reason: 'in_flight' | 'cooldown_duplicate' | 'already_checked_in'
      checkedInAt: string
      timeLabel: string
      message: string
    }

export interface CheckInIdempotencyGuardOptions {
  /** Jendela proteksi pindai ganda cepat dalam milidetik (bawaan: 2000ms). */
  windowMs?: number
  /** Jam deterministik opsional untuk unit test. */
  now?: () => number
  /** Pemformat jam untuk pesan `"Sudah Check-in pada {jam}"`. */
  formatClock?: (iso: string) => string
}

export interface CheckInIdempotencyGuard {
  /** Periksa apakah check-in baru boleh dimulai; kunci seketika bila diizinkan. */
  tryBegin: (
    guestId: string,
    opts?: { alreadyCheckedInAt?: string | null },
  ) => CheckInGuardDecision
  /** Tandai check-in berhasil sambil menahan pindai ulang selama `windowMs`. */
  markCompleted: (guestId: string, confirmedAt?: string | null) => void
  /** Lepas kunci saat permintaan gagal karena error jaringan agar dapat dicoba lagi. */
  markFailed: (guestId: string) => void
  /** Lepas kunci secara eksplisit (mis. setelah `undoCheckIn`). */
  release: (guestId: string) => void
  /** Bersihkan seluruh riwayat lokal penjaga. */
  reset: () => void
}

function defaultFormatClock(iso: string): string {
  const formatted = formatTime(iso)
  if (formatted) return formatted
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return '--:--'
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

export function formatAlreadyCheckedInLabel(
  checkedInAt: string | null | undefined,
  formatClock: (iso: string) => string = defaultFormatClock,
): { timeLabel: string; message: string } {
  const timeLabel = checkedInAt ? formatClock(checkedInAt) : ''
  return {
    timeLabel,
    message: timeLabel ? `Sudah Check-in pada ${timeLabel}` : 'Sudah Check-in',
  }
}

/**
 * Penjaga idempotensi check-in di tablet `Pintu`:
 * - Memblokir race condition saat QR yang sama dipindai dua kali serentak (in-flight)
 *   maupun dalam jendela cepat 2 detik (`windowMs = 2000ms`), serta memformat status
 *   jelas `"Sudah Check-in pada {jam}"` tanpa merusak jumlah hadir atau menggandakan log.
 */
export function createCheckInIdempotencyGuard(
  options?: CheckInIdempotencyGuardOptions,
): CheckInIdempotencyGuard {
  const windowMs = Math.max(0, options?.windowMs ?? DEFAULT_DOUBLE_SCAN_WINDOW_MS)
  const now = options?.now ?? (() => Date.now())
  const formatClock = options?.formatClock ?? defaultFormatClock

  const entries = new Map<
    string,
    {
      inFlight: boolean
      checkedInAt: string
      timestampMs: number
    }
  >()

  return {
    tryBegin(guestId, opts) {
      const key = guestId.trim()
      if (!key) {
        return { allowed: true }
      }

      const currentMs = now()
      const existing = entries.get(key)

      // 1. Sedang dalam proses tulis ke server (race condition paralel)
      if (existing?.inFlight) {
        const { timeLabel, message } = formatAlreadyCheckedInLabel(existing.checkedInAt, formatClock)
        return {
          allowed: false,
          reason: 'in_flight',
          checkedInAt: existing.checkedInAt,
          timeLabel,
          message,
        }
      }

      // 2. Pindai ulang cepat dalam jendela 2 detik setelah check-in tuntas
      if (existing && currentMs - existing.timestampMs < windowMs) {
        const { timeLabel, message } = formatAlreadyCheckedInLabel(existing.checkedInAt, formatClock)
        return {
          allowed: false,
          reason: 'cooldown_duplicate',
          checkedInAt: existing.checkedInAt,
          timeLabel,
          message,
        }
      }

      // 3. Tamu sudah tercatat hadir di data acara
      if (opts?.alreadyCheckedInAt) {
        const { timeLabel, message } = formatAlreadyCheckedInLabel(
          opts.alreadyCheckedInAt,
          formatClock,
        )
        return {
          allowed: false,
          reason: 'already_checked_in',
          checkedInAt: opts.alreadyCheckedInAt,
          timeLabel,
          message,
        }
      }

      entries.set(key, {
        inFlight: true,
        checkedInAt: new Date(currentMs).toISOString(),
        timestampMs: currentMs,
      })
      return { allowed: true }
    },

    markCompleted(guestId, confirmedAt) {
      const key = guestId.trim()
      if (!key) return
      const currentMs = now()
      const prev = entries.get(key)
      entries.set(key, {
        inFlight: false,
        checkedInAt: confirmedAt?.trim() || prev?.checkedInAt || new Date(currentMs).toISOString(),
        timestampMs: currentMs,
      })
    },

    markFailed(guestId) {
      entries.delete(guestId.trim())
    },

    release(guestId) {
      entries.delete(guestId.trim())
    },

    reset() {
      entries.clear()
    },
  }
}

/* ============================================================================
 * 4. VALIDASI & HIGIENISASI PENULISAN DATA TAMU
 * ========================================================================== */

import {
  GUEST_SESSION_SCOPES,
  parseStrictGuestSessionScope,
  type GuestSessionScope,
} from './guestSession'

export { GUEST_SESSION_SCOPES }
export type { GuestSessionScope }

export interface GuestWriteRawInput {
  title?: string | null
  name: string
  peopleInvited: number
  categoryId?: string | null
  category?: string | null
  tierId?: string | null
  tableId?: string | null
  areaId?: string | null
  note?: string | null
  phoneWa?: string | null
  sessionScope?: string | null
}

export interface SanitizedGuestWrite {
  title: string | null
  name: string
  peopleInvited: number
  categoryId: string | null
  category: string | null
  tierId: string | null
  tableId: string | null
  areaId: string | null
  note: string
  phoneWa: string | null | undefined
  sessionScope: GuestSessionScope
}

export interface ValidateGuestWriteOptions {
  /** Daftar ID kategori sah milik acara (jika tersedia, ID di luar daftar ditolak). */
  validCategoryIds?: ReadonlySet<string> | readonly string[]
  /** Daftar nama kategori sah milik acara (jika tersedia, nama teks di luar daftar ditolak). */
  validCategoryNames?: ReadonlySet<string> | readonly string[]
}

export type ValidateGuestWriteResult =
  | { ok: true; data: SanitizedGuestWrite }
  | {
      ok: false
      code: 'INVALID_NAME' | 'INVALID_PHONE' | 'INVALID_SESSION_SCOPE' | 'INVALID_CATEGORY'
      message: string
    }

function collapseSpaces(raw: string): string {
  return raw.replace(/\s+/g, ' ').trim()
}

/** Menjepit jumlah tamu undangan/kehadiran agar selalu bilangan bulat `>= 1` (maks 999). */
export function clampGuestHeadcount(raw: unknown): number {
  const numeric = typeof raw === 'number' ? raw : Number(raw)
  if (!Number.isFinite(numeric)) return 1
  return Math.min(999, Math.max(1, Math.round(numeric)))
}

/**
 * Menormalkan nomor telepon seluler Indonesia ke format kanonis `628...`.
 * - Kosong / spasi -> `{ ok: true, value: null }`.
 * - `0812-3456-7890`, `+62 812 3456 7890`, `+62 0812...`, `0062812...`, `812...` -> `6281234567890`.
 * - Nomor non-kosong yang tidak valid -> `{ ok: false, message }`.
 */
export function normalizePhoneTo628(
  raw: string | null | undefined,
): { ok: true; value: string | null } | { ok: false; message: string } {
  if (raw === null || raw === undefined) return { ok: true, value: null }
  const trimmed = raw.trim()
  if (!trimmed) return { ok: true, value: null }

  let digits = trimmed.replace(/\D/g, '')
  if (digits.startsWith('0062')) {
    digits = digits.slice(2)
  }
  if (digits.startsWith('620')) {
    digits = `62${digits.slice(3)}`
  } else if (digits.startsWith('0')) {
    digits = `62${digits.slice(1)}`
  } else if (digits.startsWith('8')) {
    digits = `62${digits}`
  }

  if (!digits.startsWith('628') || digits.length < 10 || digits.length > 15) {
    return {
      ok: false,
      message:
        'Nomor HP/WA tidak valid. Gunakan nomor seluler Indonesia (contoh: 081234567890 atau 6281234567890).',
    }
  }

  return { ok: true, value: digits }
}

/**
 * Memvalidasi & menormalkan data penulisan tamu sebelum dikirim ke database:
 * - Memangkas spasi berlebih pada nama, gelar, catatan, dan kategori.
 * - Menormalkan nomor HP/WA ke `628...`.
 * - Menjepit jumlah orang `>= 1`.
 * - Menegakkan `sessionScope` (`all` | `akad` | `resepsi`) & kategori yang sah.
 */
export function validateGuestWrite(
  input: GuestWriteRawInput,
  options?: ValidateGuestWriteOptions,
): ValidateGuestWriteResult {
  const name = collapseSpaces(input.name ?? '')
  if (!name) {
    return {
      ok: false,
      code: 'INVALID_NAME',
      message: 'Nama tamu wajib diisi.',
    }
  }

  const titleRaw = input.title ? collapseSpaces(input.title) : ''
  const title = titleRaw || null
  const note = (input.note ?? '').trim()
  const peopleInvited = clampGuestHeadcount(input.peopleInvited)

  // Normalisasi nomor HP ke 628... (undefined dipertahankan agar update parsial tidak menimpa)
  let phoneWa: string | null | undefined = undefined
  if (input.phoneWa !== undefined) {
    const phoneRes = normalizePhoneTo628(input.phoneWa)
    if (!phoneRes.ok) {
      return {
        ok: false,
        code: 'INVALID_PHONE',
        message: phoneRes.message,
      }
    }
    phoneWa = phoneRes.value
  }

  // Validasi sessionScope (bawaan 'all' bila tidak diisi; menerima alias lama 'keduanya')
  const parsedScope = parseStrictGuestSessionScope(input.sessionScope)
  if (!parsedScope) {
    return {
      ok: false,
      code: 'INVALID_SESSION_SCOPE',
      message: 'Sesi acara tidak valid. Pilih semua (all), akad, atau resepsi.',
    }
  }
  const sessionScope: GuestSessionScope = parsedScope

  // Validasi categoryId & category teks
  const categoryId = input.categoryId?.trim() || null
  const category = input.category ? collapseSpaces(input.category) || null : null

  if (categoryId && options?.validCategoryIds) {
    const allowedIds =
      options.validCategoryIds instanceof Set
        ? options.validCategoryIds
        : new Set(options.validCategoryIds)
    if (allowedIds.size > 0 && !allowedIds.has(categoryId)) {
      return {
        ok: false,
        code: 'INVALID_CATEGORY',
        message: 'Kategori tamu tidak ditemukan pada acara ini.',
      }
    }
  }

  if (category && options?.validCategoryNames) {
    const allowedNames = new Set(
      Array.from(options.validCategoryNames).map((c) => collapseSpaces(c).toLowerCase()),
    )
    if (allowedNames.size > 0 && !allowedNames.has(category.toLowerCase())) {
      return {
        ok: false,
        code: 'INVALID_CATEGORY',
        message: 'Kategori tamu tidak terdaftar pada acara ini.',
      }
    }
  }

  const tierId = input.tierId?.trim() || null
  const tableId = input.tableId?.trim() || null
  const areaId = input.areaId?.trim() || null

  return {
    ok: true,
    data: {
      title,
      name,
      peopleInvited,
      categoryId,
      category,
      tierId,
      tableId,
      areaId,
      note,
      phoneWa,
      sessionScope,
    },
  }
}
