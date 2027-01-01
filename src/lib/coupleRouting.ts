/**
 * Pure URL resolver untuk Couple Portal NERO (`{eventSlug}.neromoments.com/` & `/bride/:slug`).
 *
 * Mendukung dua pola alamat sekaligus (terhubung dengan `domainRouter.ts`):
 * 1. Subdomain produksi kanonis: `https://{eventSlug}.neromoments.com/` (juga menerima `/bride`
 *    untuk kompatibilitas mundur), mengecualikan subdomain tercadang (`www`, `app`, `admin`, `api`, dll.).
 * 2. Fallback path & query lokal / Cloudflare Pages (`localhost`, `*.pages.dev`, `*.vercel.app`):
 *    `/bride/:slug` atau `/?eventSlug=:slug`.
 */
import {
  DEFAULT_ROOT_DOMAIN,
  RESERVED_SUBDOMAINS,
  getConfiguredRootDomain,
  getEffectiveRootDomain,
  isValidDomainSlug,
  normalizeDomainSlug,
  resolveDomainRoute,
} from './domainRouter'

export const COUPLE_PORTAL_ROOT_DOMAIN = DEFAULT_ROOT_DOMAIN

export const RESERVED_COUPLE_SUBDOMAINS: ReadonlySet<string> = RESERVED_SUBDOMAINS

export type CouplePortalRouteMatch =
  | { isCouplePortal: true; slug: string; source: 'subdomain' | 'path' | 'query' }
  | { isCouplePortal: false; slug: null; source: null }

/**
 * Menormalkan teks bebas menjadi slug URL-safe huruf kecil (mis. `"Zhaky & Paul"` -> `"zhaky-paul"`).
 */
export function normalizePortalSlug(raw: string): string {
  return normalizeDomainSlug(raw)
}

/** Memeriksa apakah slug valid dan tidak memakai nama subdomain tercadang. */
export function isValidPortalSlug(raw: string): boolean {
  const slug = normalizePortalSlug(raw)
  return isValidDomainSlug(slug)
}

/**
 * Mendeteksi apakah lokasi saat ini merupakan rute Couple Portal NERO.
 * Murni (tidak menyentuh DOM) sehingga mudah diuji di Vitest.
 */
export function resolveCouplePortalRoute(locationLike?: {
  hostname?: string
  pathname?: string
  search?: string
  rootDomain?: string | null
}): CouplePortalRouteMatch {
  const resolved = resolveDomainRoute({
    hostname: locationLike?.hostname,
    pathname: locationLike?.pathname,
    search: locationLike?.search,
    rootDomain: locationLike?.rootDomain,
  })
  if (resolved.kind === 'couple-portal') {
    return {
      isCouplePortal: true,
      slug: resolved.slug,
      source: resolved.source,
    }
  }
  return { isCouplePortal: false, slug: null, source: null }
}

/**
 * Membangun kedua URL Portal Pengantin untuk disalin Admin:
 * - `subdomainUrl` (kanonis): `https://{slug}.{rootDomain}/` (bawaan `neromoments.com`)
 * - `fallbackUrl` (pratinjau/lokal): `${origin}/bride/${slug}`
 */
export function buildCouplePortalUrls(
  rawSlug: string | null | undefined,
  currentOrigin?: string,
  rootDomainOverride?: string | null,
): { slug: string; subdomainUrl: string; fallbackUrl: string; canonicalUrl: string } | null {
  const slug = rawSlug ? normalizePortalSlug(rawSlug) : ''
  if (!isValidPortalSlug(slug)) return null

  const origin =
    typeof currentOrigin === 'string' && currentOrigin.trim()
      ? currentOrigin.trim().replace(/\/+$/, '')
      : typeof window !== 'undefined' && window.location.origin
        ? window.location.origin.replace(/\/+$/, '')
        : ''

  const configuredRoot = getConfiguredRootDomain(rootDomainOverride)
  const effectiveRoot = configuredRoot ?? getEffectiveRootDomain(rootDomainOverride)
  const subdomainUrl = `https://${slug}.${effectiveRoot}/`
  const fallbackUrl = origin ? `${origin}/bride/${slug}` : `/bride/${slug}`

  return {
    slug,
    subdomainUrl,
    fallbackUrl,
    canonicalUrl: configuredRoot ? subdomainUrl : fallbackUrl,
  }
}

/** URL tujuan untuk mengembalikan pengantin yang tersesat ke portal acaranya sendiri. */
export function couplePortalHref(
  slug: string,
  source: 'subdomain' | 'path' | 'query' | null = 'path',
  rootDomainOverride?: string | null,
): string {
  const clean = normalizePortalSlug(slug)
  if (!clean) return '/'
  if (source === 'subdomain') {
    return `https://${clean}.${getEffectiveRootDomain(rootDomainOverride)}/`
  }
  if (source === 'query') {
    return `/?eventSlug=${encodeURIComponent(clean)}`
  }
  return `/bride/${clean}`
}
