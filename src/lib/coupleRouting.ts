/**
 * Pure URL resolver untuk Couple Portal NERO.
 *
 * Mendukung dua pola alamat sekaligus:
 * 1. Subdomain khusus: `<slug>.nero.com` (path `/bride`, `/`, atau sub-path apa pun),
 *    mengecualikan subdomain tercadang (`www`, `app`, `admin`, `api`, `console`, `mail`, `static`).
 * 2. Fallback path Vercel / Localhost: `/bride/:slug` (dan `/bride/:slug/...`),
 *    misalnya `pintu-tawny.vercel.app/bride/zhaky-paul` atau `localhost:5173/bride/zhaky-paul`.
 */

export const COUPLE_PORTAL_ROOT_DOMAIN = 'nero.com'

export const RESERVED_COUPLE_SUBDOMAINS: ReadonlySet<string> = new Set([
  'www',
  'app',
  'admin',
  'api',
  'bride',
  'console',
  'mail',
  'static',
])

const MAX_PORTAL_SLUG_LEN = 64

export type CouplePortalRouteMatch =
  | { isCouplePortal: true; slug: string; source: 'subdomain' | 'path' }
  | { isCouplePortal: false; slug: null; source: null }

function safeDecode(raw: string): string {
  try {
    return decodeURIComponent(raw)
  } catch {
    return raw
  }
}

/**
 * Menormalkan teks bebas menjadi slug URL-safe huruf kecil (mis. `"Zhaky & Paul"` -> `"zhaky-paul"`).
 */
export function normalizePortalSlug(raw: string): string {
  return raw
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, MAX_PORTAL_SLUG_LEN)
    .replace(/-+$/g, '')
}

/** Memeriksa apakah slug valid dan tidak memakai nama subdomain tercadang. */
export function isValidPortalSlug(raw: string): boolean {
  const slug = normalizePortalSlug(raw)
  if (slug.length < 2 || slug.length > MAX_PORTAL_SLUG_LEN) return false
  if (RESERVED_COUPLE_SUBDOMAINS.has(slug)) return false
  return /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)
}

/**
 * Mendeteksi apakah lokasi saat ini merupakan rute Couple Portal NERO.
 * Murni (tidak menyentuh DOM) sehingga mudah diuji di Vitest.
 */
export function resolveCouplePortalRoute(locationLike?: {
  hostname?: string
  pathname?: string
}): CouplePortalRouteMatch {
  const fallbackLoc =
    typeof window !== 'undefined'
      ? window.location
      : typeof location !== 'undefined'
        ? location
        : null

  const rawHostname = (locationLike?.hostname ?? fallbackLoc?.hostname ?? '')
    .trim()
    .toLowerCase()
    .replace(/\.$/, '')
  const rawPathname = (locationLike?.pathname ?? fallbackLoc?.pathname ?? '/').trim() || '/'
  const cleanPath = rawPathname.replace(/\/+$/, '') || '/'

  // 1. Subdomain kustom `<slug>.nero.com` (abaikan subdomain tercadang seperti `www`, `app`, `admin`, `api`).
  const domainSuffix = `.${COUPLE_PORTAL_ROOT_DOMAIN}`
  if (rawHostname.endsWith(domainSuffix)) {
    const sub = rawHostname.slice(0, -domainSuffix.length)
    // Hanya terima satu label subdomain langsung (`zhaky-paul.nero.com`, bukan multi-level aneh).
    if (sub && !sub.includes('.') && !RESERVED_COUPLE_SUBDOMAINS.has(sub)) {
      const normalized = normalizePortalSlug(sub)
      if (isValidPortalSlug(normalized)) {
        return { isCouplePortal: true, slug: normalized, source: 'subdomain' }
      }
    }
  }

  // 2. Fallback path `/bride/:slug` (Vercel, localhost, atau domain utama).
  const pathMatch = cleanPath.match(/^\/bride\/([^/]+)(?:\/.*)?$/i)
  if (pathMatch) {
    const candidate = normalizePortalSlug(safeDecode(pathMatch[1]))
    if (candidate && candidate.length >= 2) {
      return { isCouplePortal: true, slug: candidate, source: 'path' }
    }
  }

  return { isCouplePortal: false, slug: null, source: null }
}

/** Membangun kedua URL Portal Pengantin (subdomain kustom & fallback origin aktif) untuk disalin Admin. */
export function buildCouplePortalUrls(
  rawSlug: string | null | undefined,
  currentOrigin?: string,
): { slug: string; subdomainUrl: string; fallbackUrl: string } | null {
  const slug = rawSlug ? normalizePortalSlug(rawSlug) : ''
  if (!isValidPortalSlug(slug)) return null

  const origin =
    typeof currentOrigin === 'string' && currentOrigin.trim()
      ? currentOrigin.trim().replace(/\/+$/, '')
      : typeof window !== 'undefined' && window.location.origin
        ? window.location.origin.replace(/\/+$/, '')
        : ''

  return {
    slug,
    subdomainUrl: `https://${slug}.${COUPLE_PORTAL_ROOT_DOMAIN}/bride`,
    fallbackUrl: origin ? `${origin}/bride/${slug}` : `/bride/${slug}`,
  }
}

/** URL tujuan untuk mengembalikan pengantin yang tersesat ke portal acaranya sendiri. */
export function couplePortalHref(slug: string, source: 'subdomain' | 'path' | null = 'path'): string {
  const clean = normalizePortalSlug(slug)
  if (!clean) return '/'
  if (source === 'subdomain') {
    return `https://${clean}.${COUPLE_PORTAL_ROOT_DOMAIN}/bride`
  }
  return `/bride/${clean}`
}
