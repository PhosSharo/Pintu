/**
 * Generator & normalisasi URL undangan personal NERO.
 *
 * Mendukung tiga pola tautan publik sekaligus:
 * 1. Subdomain produksi (saat `VITE_PUBLIC_ROOT_DOMAIN` diatur atau berjalan di
 *    domain kustom non-Vercel/non-localhost):
 *    `https://<couple-slug>.<root-domain>/<guest-slug>/i/<token>`
 * 2. Fallback path bersih pada `localhost` / `*.vercel.app`:
 *    `${origin}/<couple-slug>/<guest-slug>/i/<token>`
 * 3. Format ringkas & kompatibilitas mundur / QR cepat:
 *    `${origin}/i/<token>` dan `${origin}/i/<token>?qr=1`
 */

export const DEFAULT_PREVIEW_ROOT_DOMAIN = 'bynero.com'

export const RESERVED_EVENT_SLUGS: ReadonlySet<string> = new Set([
  'www',
  'app',
  'admin',
  'api',
  'bride',
  'console',
  'mail',
  'static',
  'i',
  'a',
  'sapa',
])

const MAX_EVENT_SLUG_LEN = 64
const MAX_GUEST_SLUG_LEN = 60

const EVENT_SLUG_PREFIX_RE =
  /^\s*(?:the\s+wedding\s+of|wedding\s+of|resepsi\s+pernikahan|resepsi\s+keluarga|resepsi|pernikahan|akad\s+nikah|walimatul\s+ursy|keluarga|acara)\s+/i

const GUEST_LEADING_TITLE_RE =
  /^(?:yth|kepada|kpd|bpk|bp|bapak|ibu|pak|bu|sdr\/i|saudara\/i|sdri|sdr|saudari|saudara|tn|ny|nn|tuan|nyonya|nona|mr|mrs|ms|miss|prof|drg|drs|dra|dr|ir|kh|hj|h|ustadzah|ustadz|ust|apt)\.?(?=\s|[/&+,]|$)/i

const MULTI_PART_PUBLIC_SUFFIXES: ReadonlySet<string> = new Set([
  'co.id',
  'or.id',
  'ac.id',
  'go.id',
  'web.id',
  'my.id',
  'biz.id',
  'sch.id',
  'co.uk',
  'org.uk',
  'com.au',
  'com.sg',
  'com.my',
])

const PREVIEW_HOST_SUFFIXES: readonly string[] = [
  '.vercel.app',
  '.netlify.app',
  '.pages.dev',
  '.localhost',
  '.local',
  '.ngrok.io',
  '.ngrok-free.app',
  '.trycloudflare.com',
]

function currentBrowserOrigin(): string {
  if (typeof window !== 'undefined' && window.location?.origin && window.location.origin !== 'null') {
    return window.location.origin.replace(/\/+$/, '')
  }
  if (typeof location !== 'undefined' && location.origin && location.origin !== 'null') {
    return location.origin.replace(/\/+$/, '')
  }
  return ''
}

function cleanOriginString(origin?: string | null): string {
  if (typeof origin === 'string') return origin.trim().replace(/\/+$/, '')
  return currentBrowserOrigin()
}

/**
 * Menormalkan nama tamu atau segmen teks menjadi slug URL-safe huruf kecil,
 * membersihkan gelar/sapaan pembuka (`Bpk./Ibu`, `Dr.`, `H.`, `Mr./Mrs.`, dll.)
 * dan tanda baca (mis. `"Bpk./Ibu Budi Santoso"` -> `"budi-santoso"`).
 */
export function slugifySegment(
  text: string | null | undefined,
  fallback = 'tamu',
): string {
  const raw = (text ?? '').trim()
  if (!raw) return fallback

  let cleaned = raw
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/['’`]/g, '')
    .trim()

  for (let i = 0; i < 8; i++) {
    const match = cleaned.match(GUEST_LEADING_TITLE_RE)
    if (!match) break
    cleaned = cleaned.slice(match[0].length).replace(/^[\s./&+,:-]+/, '')
  }

  const slug = cleaned
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, MAX_GUEST_SLUG_LEN)
    .replace(/-+$/g, '')

  return slug || fallback
}

/** Menormalkan slug subdomain acara (huruf kecil alfanumerik + tanda hubung). */
export function normalizeEventSlug(raw: string | null | undefined): string {
  if (!raw) return ''
  return raw
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/['’`]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, MAX_EVENT_SLUG_LEN)
    .replace(/-+$/g, '')
}

/** Memeriksa apakah slug subdomain undangan valid & bukan nama subdomain tercadang. */
export function isValidEventSlug(raw: string | null | undefined): boolean {
  const slug = normalizeEventSlug(raw)
  if (slug.length < 2 || slug.length > MAX_EVENT_SLUG_LEN) return false
  if (RESERVED_EVENT_SLUGS.has(slug)) return false
  return /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)
}

/**
 * Menghasilkan slug acara bersih dari nama pasangan/acara
 * (mis. `"Resepsi Adi & Suci"` -> `"adi-suci"`).
 */
export function generateEventSlug(
  eventName: string | null | undefined,
  fallback = 'acara-pengantin',
): string {
  let cleaned = (eventName ?? '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()

  for (let i = 0; i < 4; i++) {
    const next = cleaned.replace(EVENT_SLUG_PREFIX_RE, '').trim()
    if (next === cleaned) break
    cleaned = next
  }

  const candidate = normalizeEventSlug(cleaned)
  if (isValidEventSlug(candidate)) return candidate
  return fallback
}

export interface EventSlugSource {
  slug?: string | null
  portalSlug?: string | null
  name?: string | null
  invitationConfig?: { coupleNames?: string | null } | null
}

/**
 * Menentukan slug vanity acara dari `events.slug`, fallback ke `portalSlug`,
 * atau auto-generate dari nama pasangan/acara bila belum tersimpan.
 */
export function resolveEventVanitySlug(
  event: EventSlugSource | null | undefined,
): string | null {
  if (!event) return null
  if (isValidEventSlug(event.slug)) return normalizeEventSlug(event.slug)
  if (isValidEventSlug(event.portalSlug)) return normalizeEventSlug(event.portalSlug)
  const fromName = generateEventSlug(
    event.invitationConfig?.coupleNames || event.name,
    '',
  )
  return isValidEventSlug(fromName) ? fromName : null
}

/** Memeriksa apakah hostname adalah lingkungan lokal / preview tanpa wildcard subdomain. */
export function isPreviewOrLocalHostname(rawHostname: string | null | undefined): boolean {
  const host = (rawHostname ?? '')
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, '')
    .replace(/\.$/, '')
    .split(':')[0]

  if (!host) return true
  if (host === 'localhost' || host === '127.0.0.1' || host === '0.0.0.0' || host === '::1') {
    return true
  }
  if (host.includes(':')) return true
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(host)) return true
  if (host === 'vercel.app' || host === 'netlify.app' || host === 'pages.dev') return true
  if (PREVIEW_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix))) return true
  if (!host.includes('.')) return true
  return false
}

/** Menormalkan nilai domain akar (mis. `https://bynero.com/` -> `bynero.com`). */
export function normalizeRootDomain(raw: string | null | undefined): string | null {
  if (!raw) return null
  let clean = raw.trim().toLowerCase()
  if (!clean) return null
  clean = clean.replace(/^https?:\/\//i, '')
  clean = clean.split(/[/?#]/)[0] ?? ''
  clean = clean.split(':')[0] ?? ''
  clean = clean.replace(/^\*+\./, '').replace(/^\.+|\.+$/g, '')
  if (clean.startsWith('www.')) {
    const stripped = clean.slice(4)
    if (stripped.includes('.')) clean = stripped
  }
  if (!clean || isPreviewOrLocalHostname(clean)) return null
  if (!/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(clean)) return null
  return clean
}

/** Membaca domain akar opsional dari `VITE_PUBLIC_ROOT_DOMAIN`. */
export function getConfiguredPublicRootDomain(): string | null {
  const raw: unknown = import.meta.env.VITE_PUBLIC_ROOT_DOMAIN
  return normalizeRootDomain(typeof raw === 'string' ? raw : '')
}

/**
 * Mengambil domain akar dari `origin` kustom (non-Vercel & non-localhost),
 * melepas subdomain tercadang (`www`, `app`, `admin`, ...) atau slug acara aktif
 * agar tidak pernah menghasilkan subdomain ganda.
 */
export function deriveRootDomainFromOrigin(
  origin: string | null | undefined,
  eventSlug?: string | null,
): string | null {
  const raw = (origin ?? '').trim()
  if (!raw) return null
  let hostname = ''
  try {
    hostname = new URL(raw).hostname.toLowerCase().replace(/\.$/, '')
  } catch {
    return null
  }
  if (isPreviewOrLocalHostname(hostname)) return null

  const parts = hostname.split('.').filter(Boolean)
  if (parts.length < 2) return null

  const normalizedEventSlug = normalizeEventSlug(eventSlug)
  const first = parts[0]
  const shouldStripFirst =
    parts.length >= 3 &&
    (RESERVED_EVENT_SLUGS.has(first) || (Boolean(normalizedEventSlug) && first === normalizedEventSlug))

  if (shouldStripFirst) {
    const rest = parts.slice(1).join('.')
    const remainingParts = parts.length - 1
    // Pastikan sisa domain bukan public suffix telanjang (mis. `co.id` atau `com.au`)
    if (remainingParts >= 2 && !(remainingParts === 2 && MULTI_PART_PUBLIC_SUFFIXES.has(rest))) {
      return rest
    }
  }

  return hostname
}

/** Domain akar tampilan untuk pratinjau Admin (`VITE_PUBLIC_ROOT_DOMAIN` -> domain aktif -> `bynero.com`). */
export function resolveDisplayRootDomain(
  origin?: string | null,
  publicRootDomain?: string | null,
): string {
  const configured =
    publicRootDomain !== undefined
      ? normalizeRootDomain(publicRootDomain)
      : getConfiguredPublicRootDomain()
  if (configured) return configured
  const fromOrigin = deriveRootDomainFromOrigin(cleanOriginString(origin))
  if (fromOrigin) return fromOrigin
  return DEFAULT_PREVIEW_ROOT_DOMAIN
}

export interface BuildGuestInvitationUrlOptions {
  token: string
  eventSlug?: string | null
  guestName?: string | null
  /** Override origin untuk pengujian atau konteks server (bawaan: `window.location.origin`). */
  origin?: string | null
  /** Override `VITE_PUBLIC_ROOT_DOMAIN` untuk pengujian (bawaan: membaca env). */
  publicRootDomain?: string | null
  /** Jika true, tambahkan `?qr=1`. Untuk QR ringkas disarankan memakai `buildGuestQrUrl`. */
  qr?: boolean
}

/**
 * Pembangun terpusat URL undangan tamu personal:
 * - Jika `VITE_PUBLIC_ROOT_DOMAIN` dikonfigurasi (atau berjalan di domain kustom
 *   non-`vercel.app`/non-`localhost`) DAN `eventSlug` tersedia:
 *   `https://${eventSlug}.${rootDomain}/${guestSlug}/i/${token}`
 * - Jika berjalan di `localhost` atau `*.vercel.app` DAN `eventSlug` tersedia:
 *   `${origin}/${eventSlug}/${guestSlug}/i/${token}`
 * - Jika `eventSlug` kosong: fallback aman ke `${origin}/i/${token}`
 */
export function buildGuestInvitationUrl(options: BuildGuestInvitationUrlOptions): string {
  const cleanToken = (options.token ?? '').trim()
  const encodedToken = cleanToken ? encodeURIComponent(cleanToken) : ''
  const qrSuffix = options.qr ? '?qr=1' : ''
  const baseOrigin = cleanOriginString(options.origin)
  const eventSlug = normalizeEventSlug(options.eventSlug)
  const hasValidSlug = isValidEventSlug(eventSlug)

  const configuredRoot =
    options.publicRootDomain !== undefined
      ? normalizeRootDomain(options.publicRootDomain)
      : getConfiguredPublicRootDomain()

  if (!hasValidSlug) {
    if (baseOrigin) return `${baseOrigin}/i/${encodedToken}${qrSuffix}`
    if (configuredRoot) return `https://${configuredRoot}/i/${encodedToken}${qrSuffix}`
    return `/i/${encodedToken}${qrSuffix}`
  }

  const guestSlug = slugifySegment(options.guestName, 'tamu')

  if (configuredRoot) {
    return `https://${eventSlug}.${configuredRoot}/${guestSlug}/i/${encodedToken}${qrSuffix}`
  }

  const customRoot = deriveRootDomainFromOrigin(baseOrigin, eventSlug)
  if (customRoot) {
    return `https://${eventSlug}.${customRoot}/${guestSlug}/i/${encodedToken}${qrSuffix}`
  }

  if (baseOrigin) {
    return `${baseOrigin}/${eventSlug}/${guestSlug}/i/${encodedToken}${qrSuffix}`
  }

  return `/${eventSlug}/${guestSlug}/i/${encodedToken}${qrSuffix}`
}

export interface BuildGuestQrUrlOptions {
  token: string
  eventSlug?: string | null
  origin?: string | null
  publicRootDomain?: string | null
}

/**
 * Pembangun URL Kartu QR Hari-H yang ringkas (`/i/:token?qr=1`) agar cepat
 * dibuka & kepadatan QR rendah saat dipindai di Pintu.
 */
export function buildGuestQrUrl(options: BuildGuestQrUrlOptions): string {
  const cleanToken = (options.token ?? '').trim()
  const encodedToken = cleanToken ? encodeURIComponent(cleanToken) : ''
  const baseOrigin = cleanOriginString(options.origin)
  const eventSlug = normalizeEventSlug(options.eventSlug)
  const configuredRoot =
    options.publicRootDomain !== undefined
      ? normalizeRootDomain(options.publicRootDomain)
      : getConfiguredPublicRootDomain()

  if (configuredRoot && isValidEventSlug(eventSlug)) {
    return `https://${eventSlug}.${configuredRoot}/i/${encodedToken}?qr=1`
  }

  if (baseOrigin) {
    return `${baseOrigin}/i/${encodedToken}?qr=1`
  }

  if (configuredRoot) {
    return `https://${configuredRoot}/i/${encodedToken}?qr=1`
  }

  return `/i/${encodedToken}?qr=1`
}

/** URL pratinjau subdomain undangan untuk halaman pengaturan Acara Admin. */
export function buildEventSubdomainPreviewUrl(
  rawSlug: string | null | undefined,
  options?: {
    guestSlug?: string
    sampleToken?: string
    origin?: string | null
    publicRootDomain?: string | null
  },
): string {
  const slug = isValidEventSlug(rawSlug) ? normalizeEventSlug(rawSlug) : 'slug-acara'
  const rootDomain = resolveDisplayRootDomain(options?.origin, options?.publicRootDomain)
  const guestSlug = options?.guestSlug ? slugifySegment(options.guestSlug, 'nama-tamu') : 'nama-tamu'
  const sampleToken = (options?.sampleToken ?? '5cPbeE82').trim() || '5cPbeE82'
  return `https://${slug}.${rootDomain}/${guestSlug}/i/${encodeURIComponent(sampleToken)}`
}
