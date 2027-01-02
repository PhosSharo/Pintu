/**
 * Resolver hostname & rute kanonis tunggal untuk NERO (`neromoments.com` & `*.neromoments.com`).
 *
 * Aturan produksi:
 * - `www.neromoments.com` -> redirect 301 / `location.replace` ke `https://neromoments.com`.
 * - `neromoments.com` (domain utama) -> aplikasi NERO Admin / WO / Operator (tetap mendukung
 *   fallback path publik `/i/:token`, `/bride/:slug`, `/a/:slug`, `/sapa` untuk kompatibilitas).
 * - `{eventSlug}.neromoments.com` (subdomain acara):
 *   - `/` (dan `/bride`) -> Portal Pengantin terisolasi khusus `{eventSlug}` di balik gerbang login.
 *   - `/{guestSlug}/i/{token}` & `/i/{token}` -> Undangan Digital publik terisolasi ketat pada `{eventSlug}` + `{token}`.
 * - Lingkungan lokal/pratinjau (`localhost`, `127.0.0.1`, `*.pages.dev`, `*.vercel.app`):
 *   mendukung simulasi subdomain lewat query `?eventSlug={slug}` / `?subdomain={slug}`
 *   serta fallback path (`/{eventSlug}/{guestSlug}/i/{token}`, `/bride/{eventSlug}`) agar
 *   pengembangan lokal tidak pernah putus.
 */

export const DEFAULT_ROOT_DOMAIN = 'neromoments.com'

export const RESERVED_SUBDOMAINS: ReadonlySet<string> = new Set([
  'www',
  'app',
  'admin',
  'api',
  'bride',
  'console',
  'mail',
  'media',
  'static',
  'i',
  'a',
  'sapa',
  'cdn',
  'assets',
  'docs',
  'status',
  'support',
])

const APP_HOST_SUBDOMAINS: ReadonlySet<string> = new Set(['app', 'admin'])

const MAX_SLUG_LEN = 64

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

const DEV_PREVIEW_HOST_SUFFIXES: readonly string[] = [
  '.pages.dev',
  '.vercel.app',
  '.netlify.app',
  '.localhost',
  '.local',
  '.ngrok.io',
  '.ngrok-free.app',
  '.trycloudflare.com',
]

export type DomainRouteSource = 'subdomain' | 'path' | 'query'

export type DomainRoute =
  | {
      kind: 'redirect-apex'
      hostname: string
      rootDomain: string
      targetUrl: string
    }
  | {
      kind: 'invalid-subdomain'
      hostname: string
      rootDomain: string
      rawSubdomain: string
    }
  | {
      kind: 'main-app'
      hostname: string
      rootDomain: string
      isDevHost: boolean
    }
  | {
      kind: 'couple-portal'
      slug: string
      eventSlug: string
      source: DomainRouteSource
    }
  | {
      kind: 'invitation'
      token: string
      eventSlug: string | null
      guestSlug: string | null
      source: DomainRouteSource
    }
  | {
      kind: 'album'
      slug: string
      inviteToken: string | null
      eventSlug: string | null
      source: DomainRouteSource
    }
  | {
      kind: 'album-wall'
      slug: string
      eventSlug: string | null
      source: DomainRouteSource
    }
  | {
      kind: 'sapa'
      eventId: string | null
      eventSlug: string | null
      source: DomainRouteSource
    }

export interface DomainLocationInput {
  hostname?: string
  pathname?: string
  search?: string
  hash?: string
  protocol?: string
  /** Override domain akar untuk pengujian/Worker (bawaan membaca `VITE_ROOT_DOMAIN` atau `neromoments.com`). */
  rootDomain?: string | null
}

function safeDecode(raw: string): string {
  try {
    return decodeURIComponent(raw)
  } catch {
    return raw
  }
}

function cleanHostname(raw: string | null | undefined): string {
  return (raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, '')
    .replace(/\.$/, '')
    .split(':')[0] ?? ''
}

function cleanPathname(raw: string | null | undefined): string {
  const withoutQuery = (raw ?? '/').trim().split(/[?#]/)[0] ?? '/'
  const prefixed = withoutQuery.startsWith('/') ? withoutQuery : `/${withoutQuery}`
  const collapsed = prefixed.replace(/\/{2,}/g, '/').replace(/\/+$/, '') || '/'
  return collapsed === '/index.html' ? '/' : collapsed
}

function normalizeAlbumSlugSafe(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 48)
}

/** Menormalkan teks bebas menjadi slug subdomain huruf kecil URL-safe. */
export function normalizeDomainSlug(raw: string | null | undefined): string {
  if (!raw) return ''
  return raw
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/['’`]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, MAX_SLUG_LEN)
    .replace(/-+$/g, '')
}

/**
 * Validasi ketat slug subdomain acara:
 * - Hanya huruf kecil, angka, dan tanda hubung tunggal di tengah (`2..64` karakter).
 * - Tidak boleh memuat underscore, tanda hubung ganda, titik, karakter khusus, atau nama tercadang.
 */
export function isValidDomainSlug(raw: string | null | undefined): boolean {
  if (!raw) return false
  const trimmed = raw.trim().toLowerCase()
  if (trimmed.length < 2 || trimmed.length > MAX_SLUG_LEN) return false
  if (RESERVED_SUBDOMAINS.has(trimmed)) return false
  return /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(trimmed)
}

/** Memeriksa apakah hostname adalah lingkungan lokal atau host pratinjau tanpa wildcard subdomain. */
export function isDevOrPreviewHostname(rawHostname: string | null | undefined): boolean {
  const host = cleanHostname(rawHostname)
  if (!host) return true
  if (host === 'localhost' || host === '127.0.0.1' || host === '0.0.0.0' || host === '::1') {
    return true
  }
  if (host.includes(':')) return true
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(host)) return true
  if (host === 'pages.dev' || host === 'vercel.app' || host === 'netlify.app') return true
  if (DEV_PREVIEW_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix))) return true
  if (!host.includes('.')) return true
  return false
}

/** Menormalkan nilai domain akar (mis. `https://www.neromoments.com/` -> `neromoments.com`). */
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
  if (!clean || isDevOrPreviewHostname(clean)) return null
  if (!/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(clean)) return null
  return clean
}

function readViteEnvString(key: 'VITE_ROOT_DOMAIN' | 'VITE_PUBLIC_ROOT_DOMAIN'): string | undefined {
  try {
    const env = (import.meta as { env?: Record<string, unknown> } | undefined)?.env
    const val = env?.[key]
    return typeof val === 'string' ? val : undefined
  } catch {
    return undefined
  }
}

/**
 * Membaca domain akar produksi kanonis:
 * 1. `override` eksplisit (bila `null` atau `''` berarti dinonaktifkan untuk fallback path lokal).
 * 2. `VITE_ROOT_DOMAIN` (bila disetel `''`, fallback lokal; bila terisi, dipakai langsung).
 * 3. `VITE_PUBLIC_ROOT_DOMAIN` (kompatibilitas mundur).
 * 4. Default produksi: `neromoments.com`.
 */
export function getConfiguredRootDomain(override?: string | null): string | null {
  if (override !== undefined) {
    return override ? normalizeRootDomain(override) : null
  }
  const primary = readViteEnvString('VITE_ROOT_DOMAIN')
  if (primary !== undefined) {
    return primary.trim() ? normalizeRootDomain(primary) : null
  }
  const legacy = readViteEnvString('VITE_PUBLIC_ROOT_DOMAIN')
  if (legacy !== undefined) {
    return legacy.trim() ? normalizeRootDomain(legacy) : null
  }
  return DEFAULT_ROOT_DOMAIN
}

/** Domain akar efektif yang selalu non-null (untuk pencocokan hostname & fallback). */
export function getEffectiveRootDomain(override?: string | null): string {
  return getConfiguredRootDomain(override) ?? DEFAULT_ROOT_DOMAIN
}

/**
 * Mengambil domain akar dari origin kustom (non-preview/non-localhost),
 * melepas subdomain tercadang (`www`, `app`, `admin`, ...) atau slug acara aktif.
 */
export function deriveRootDomainFromOrigin(
  origin: string | null | undefined,
  eventSlug?: string | null,
): string | null {
  const raw = (origin ?? '').trim()
  if (!raw) return null
  let hostname = ''
  try {
    hostname = cleanHostname(new URL(raw).hostname)
  } catch {
    return null
  }
  if (isDevOrPreviewHostname(hostname)) return null

  const parts = hostname.split('.').filter(Boolean)
  if (parts.length < 2) return null

  const normalizedEventSlug = normalizeDomainSlug(eventSlug)
  const first = parts[0]
  const shouldStripFirst =
    parts.length >= 3 &&
    (RESERVED_SUBDOMAINS.has(first) ||
      (Boolean(normalizedEventSlug) && first === normalizedEventSlug))

  if (shouldStripFirst) {
    const rest = parts.slice(1).join('.')
    const remainingParts = parts.length - 1
    if (remainingParts >= 2 && !(remainingParts === 2 && MULTI_PART_PUBLIC_SUFFIXES.has(rest))) {
      return rest
    }
  }

  return hostname
}

export type HostSubdomainParse =
  | { kind: 'apex'; hostname: string; rootDomain: string }
  | { kind: 'www'; hostname: string; rootDomain: string }
  | { kind: 'app-reserved'; hostname: string; rootDomain: string; subdomain: string }
  | { kind: 'event'; hostname: string; rootDomain: string; eventSlug: string }
  | { kind: 'invalid'; hostname: string; rootDomain: string; rawSubdomain: string }
  | { kind: 'other'; hostname: string; rootDomain: string; isDevHost: boolean }

/** Mengurai hostname terhadap domain akar (`neromoments.com` secara baku). */
export function parseHostnameRole(
  rawHostname: string | null | undefined,
  rootDomainOverride?: string | null,
): HostSubdomainParse {
  const hostname = cleanHostname(rawHostname)
  const rootDomain = getEffectiveRootDomain(rootDomainOverride)

  if (!hostname || isDevOrPreviewHostname(hostname)) {
    return { kind: 'other', hostname, rootDomain, isDevHost: true }
  }

  if (hostname === rootDomain) {
    return { kind: 'apex', hostname, rootDomain }
  }

  if (hostname === `www.${rootDomain}`) {
    return { kind: 'www', hostname, rootDomain }
  }

  const suffix = `.${rootDomain}`
  if (hostname.endsWith(suffix)) {
    const rawSub = hostname.slice(0, -suffix.length)
    if (!rawSub || rawSub.includes('.')) {
      return { kind: 'invalid', hostname, rootDomain, rawSubdomain: rawSub }
    }
    if (APP_HOST_SUBDOMAINS.has(rawSub)) {
      return { kind: 'app-reserved', hostname, rootDomain, subdomain: rawSub }
    }
    if (isValidDomainSlug(rawSub)) {
      return { kind: 'event', hostname, rootDomain, eventSlug: rawSub }
    }
    return { kind: 'invalid', hostname, rootDomain, rawSubdomain: rawSub }
  }

  return { kind: 'other', hostname, rootDomain, isDevHost: false }
}

/** Mengekstrak `{eventSlug}` valid dari hostname (atau `null` jika bukan subdomain acara). */
export function extractEventSlugFromHost(
  rawHostname: string | null | undefined,
  rootDomainOverride?: string | null,
): string | null {
  const parsed = parseHostnameRole(rawHostname, rootDomainOverride)
  return parsed.kind === 'event' ? parsed.eventSlug : null
}

function matchInvitationSegments(path: string): {
  token: string
  pathEventSlug: string | null
  guestSlug: string | null
} | null {
  // Jangan pernah bentrok dengan layar dinding album `/a/:slug/layar`
  if (/^\/a\/[^/]+\/layar$/i.test(path)) return null

  const legacy = path.match(/^\/i\/([^/]+)$/i)
  if (legacy) {
    const token = safeDecode(legacy[1]).trim()
    return token ? { token, pathEventSlug: null, guestSlug: null } : null
  }

  const twoSeg = path.match(/^\/([^/]+)\/i\/([^/]+)$/i)
  if (twoSeg) {
    const token = safeDecode(twoSeg[2]).trim()
    const guestSlug = safeDecode(twoSeg[1]).trim() || null
    return token ? { token, pathEventSlug: null, guestSlug } : null
  }

  const threeSeg = path.match(/^\/([^/]+)\/([^/]+)\/i\/([^/]+)$/i)
  if (threeSeg) {
    const token = safeDecode(threeSeg[3]).trim()
    const rawSlug = safeDecode(threeSeg[1]).trim()
    const normalizedEventSlug = normalizeDomainSlug(rawSlug)
    const guestSlug = safeDecode(threeSeg[2]).trim() || null
    return token
      ? {
          token,
          pathEventSlug: isValidDomainSlug(normalizedEventSlug) ? normalizedEventSlug : null,
          guestSlug,
        }
      : null
  }

  return null
}

function matchPathPublicRoutes(
  path: string,
  search: string,
  hash: string,
  scopedEventSlug: string | null,
  source: DomainRouteSource,
): Extract<DomainRoute, { kind: 'invitation' | 'album' | 'album-wall' | 'sapa' }> | null {
  const invite = matchInvitationSegments(path)
  if (invite) {
    return {
      kind: 'invitation',
      token: invite.token,
      // Pada subdomain acara, `{eventSlug}` dari hostname selalu menjadi sumber kebenaran mutlak.
      eventSlug: scopedEventSlug ?? invite.pathEventSlug,
      guestSlug: invite.guestSlug,
      source,
    }
  }

  // Fallback defensif hash (`/#/i/:token` atau `/#/<guest>/i/:token`)
  if (path === '/' && hash) {
    const hashPath = cleanPathname(hash.replace(/^#/, ''))
    if (hashPath && hashPath !== '/') {
      const hashInvite = matchInvitationSegments(hashPath)
      if (hashInvite) {
        return {
          kind: 'invitation',
          token: hashInvite.token,
          eventSlug: scopedEventSlug ?? hashInvite.pathEventSlug,
          guestSlug: hashInvite.guestSlug,
          source,
        }
      }
    }
  }

  const albumWall = path.match(/^\/a\/([^/]+)\/layar$/i)
  if (albumWall) {
    return {
      kind: 'album-wall',
      slug: normalizeAlbumSlugSafe(safeDecode(albumWall[1])),
      eventSlug: scopedEventSlug,
      source,
    }
  }

  const album = path.match(/^\/(?:a|album)\/([^/]+)$/i)
  if (album) {
    const params = new URLSearchParams(search)
    return {
      kind: 'album',
      slug: normalizeAlbumSlugSafe(safeDecode(album[1])),
      inviteToken: params.get('invite')?.trim() || null,
      eventSlug: scopedEventSlug,
      source,
    }
  }

  if (/^\/album$/i.test(path)) {
    const params = new URLSearchParams(search)
    const fallbackSlug = normalizeAlbumSlugSafe(
      params.get('slug')?.trim() || scopedEventSlug || '',
    )
    return {
      kind: 'album',
      slug: fallbackSlug,
      inviteToken: params.get('invite')?.trim() || null,
      eventSlug: scopedEventSlug,
      source,
    }
  }

  if (/^\/(?:sapa|welcome)(\/|$)/i.test(path)) {
    const seg = path.match(/^\/(?:sapa|welcome)\/([^/]+)$/i)?.[1]
    const params = new URLSearchParams(search)
    const eventId =
      (seg ? safeDecode(seg) : null) ??
      params.get('event')?.trim() ??
      params.get('eventId')?.trim() ??
      null
    return {
      kind: 'sapa',
      eventId,
      eventSlug: scopedEventSlug,
      source,
    }
  }

  return null
}

/**
 * Resolver rute lintas-domain utama NERO.
 * Murni (tanpa efek samping DOM) sehingga aman dipakai di `main.tsx`, `PublicShell`,
 * Cloudflare Worker, dan pengujian Vitest.
 */
export function resolveDomainRoute(input?: DomainLocationInput): DomainRoute {
  const browserLoc =
    typeof window !== 'undefined'
      ? window.location
      : typeof location !== 'undefined'
        ? location
        : null

  const hostname = cleanHostname(input?.hostname ?? browserLoc?.hostname ?? '')
  const rawPathname = input?.pathname ?? browserLoc?.pathname ?? '/'
  const path = cleanPathname(rawPathname)
  const search = input?.search ?? browserLoc?.search ?? ''
  const hash = input?.hash ?? browserLoc?.hash ?? ''
  const hostRole = parseHostnameRole(hostname, input?.rootDomain)

  // 1. Redirect `www.neromoments.com` -> `https://neromoments.com`
  if (hostRole.kind === 'www') {
    const normalizedSearch = search && !search.startsWith('?') ? `?${search}` : search
    const normalizedHash = hash && !hash.startsWith('#') ? `#${hash}` : hash
    const targetPath = rawPathname.trim() ? (rawPathname.startsWith('/') ? rawPathname : `/${rawPathname}`) : '/'
    return {
      kind: 'redirect-apex',
      hostname: hostRole.hostname,
      rootDomain: hostRole.rootDomain,
      targetUrl: `https://${hostRole.rootDomain}${targetPath}${normalizedSearch}${normalizedHash}`,
    }
  }

  // 2. Subdomain tidak valid pada `*.neromoments.com` (mis. 1 huruf, multi-level, karakter ilegal)
  if (hostRole.kind === 'invalid') {
    return {
      kind: 'invalid-subdomain',
      hostname: hostRole.hostname,
      rootDomain: hostRole.rootDomain,
      rawSubdomain: hostRole.rawSubdomain,
    }
  }

  // 3. Subdomain acara sah: `{eventSlug}.neromoments.com`
  if (hostRole.kind === 'event') {
    const publicMatch = matchPathPublicRoutes(path, search, hash, hostRole.eventSlug, 'subdomain')
    if (publicMatch) return publicMatch

    // `/` maupun `/bride` pada subdomain acara selalu masuk Portal Pengantin khusus `{eventSlug}`
    return {
      kind: 'couple-portal',
      slug: hostRole.eventSlug,
      eventSlug: hostRole.eventSlug,
      source: 'subdomain',
    }
  }

  const isDevHost = hostRole.kind === 'other' && hostRole.isDevHost

  // 4. Fallback simulasi subdomain di localhost / `*.pages.dev` via query `?eventSlug=` atau `?subdomain=`
  if (isDevHost && search) {
    const params = new URLSearchParams(search)
    const rawQuerySlug = (params.get('eventSlug') ?? params.get('subdomain') ?? '').trim()
    if (rawQuerySlug) {
      const lowerSlug = rawQuerySlug.toLowerCase()
      if (!isValidDomainSlug(lowerSlug)) {
        return {
          kind: 'invalid-subdomain',
          hostname,
          rootDomain: hostRole.rootDomain,
          rawSubdomain: rawQuerySlug,
        }
      }
      const queryPublicMatch = matchPathPublicRoutes(path, search, hash, lowerSlug, 'query')
      if (queryPublicMatch) return queryPublicMatch
      return {
        kind: 'couple-portal',
        slug: lowerSlug,
        eventSlug: lowerSlug,
        source: 'query',
      }
    }
  }

  // 5. Fallback rute publik berbasis path (kompatibilitas lokal, `*.pages.dev`, & tautan lama)
  const pathPublicMatch = matchPathPublicRoutes(path, search, hash, null, 'path')
  if (pathPublicMatch) return pathPublicMatch

  // 6. Fallback path Portal Pengantin (`/bride/:slug`)
  const brideMatch = path.match(/^\/bride\/([^/]+)(?:\/.*)?$/i)
  if (brideMatch) {
    const rawCandidate = safeDecode(brideMatch[1]).trim()
    const normalizedCandidate = normalizeDomainSlug(rawCandidate)
    if (isValidDomainSlug(normalizedCandidate)) {
      return {
        kind: 'couple-portal',
        slug: normalizedCandidate,
        eventSlug: normalizedCandidate,
        source: 'path',
      }
    }
  }

  // 7. Domain utama (`neromoments.com`) / localhost -> Aplikasi NERO Admin / WO / Operator
  return {
    kind: 'main-app',
    hostname,
    rootDomain: hostRole.rootDomain,
    isDevHost,
  }
}

/**
 * Jika browser membuka `www.neromoments.com`, arahkan segera ke `https://neromoments.com`.
 * Mengembalikan `true` bila pengalihan dijalankan.
 */
export function maybeRedirectWwwToApex(input?: DomainLocationInput): boolean {
  const resolved = resolveDomainRoute(input)
  if (resolved.kind !== 'redirect-apex') return false
  if (typeof window !== 'undefined' && typeof window.location?.replace === 'function') {
    window.location.replace(resolved.targetUrl)
  }
  return true
}

/**
 * Penjaga isolasi lintas-acara untuk Undangan Digital pada subdomain `{eventSlug}.neromoments.com`.
 * Menolak token milik acara lain agar kebocoran undangan lintas pernikahan mustahil terjadi.
 */
export function matchesExpectedEventSlug(
  event: {
    slug?: string | null
    portalSlug?: string | null
    albumSlug?: string | null
    name?: string | null
    invitationConfig?: { coupleNames?: string | null } | null
  } | null | undefined,
  expectedEventSlug: string | null | undefined,
): boolean {
  const expected = normalizeDomainSlug(expectedEventSlug)
  if (!expected) return true
  if (!event) return false

  const explicitCandidates = [event.slug, event.portalSlug]
    .map((v) => normalizeDomainSlug(v))
    .filter((v) => v.length > 0)

  if (explicitCandidates.length > 0) {
    return explicitCandidates.includes(expected)
  }

  // Fallback ketat bila respons DB versi lama belum mengembalikan `slug`/`portal_slug`:
  // cocokkan terhadap `albumSlug` atau slug turunan dari nama mempelai/acara.
  const fallbackCandidates = new Set<string>()
  const albumNorm = normalizeDomainSlug(event.albumSlug)
  if (albumNorm) fallbackCandidates.add(albumNorm)

  const coupleRaw = (event.invitationConfig?.coupleNames ?? '').trim()
  const eventNameRaw = (event.name ?? '').trim()
  for (const raw of [coupleRaw, eventNameRaw]) {
    if (!raw) continue
    const stripped = raw.replace(
      /^\s*(?:the\s+wedding\s+of|wedding\s+of|resepsi\s+pernikahan|resepsi\s+keluarga|resepsi|pernikahan|akad\s+nikah|walimatul\s+ursy|keluarga|acara)\s+/i,
      '',
    )
    const slug = normalizeDomainSlug(stripped)
    if (slug) fallbackCandidates.add(slug)
  }

  return fallbackCandidates.has(expected)
}
