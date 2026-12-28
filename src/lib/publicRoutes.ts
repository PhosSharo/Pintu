import { normalizeAlbumSlug } from '../features/album/slug'

export type InvitationRoutePattern = 'legacy' | 'subdomain' | 'path'

export interface InvitationRouteMatch {
  kind: 'invitation'
  token: string
  coupleSlug: string | null
  guestSlug: string | null
  pattern: InvitationRoutePattern
}

/** Rute publik berbasis `location.pathname` (di luar LoginGate & MobileBlocker). */
export type PublicRouteMatch =
  | { kind: 'invitation'; token: string }
  | { kind: 'sapa'; eventId: string | null }
  | { kind: 'album'; slug: string; inviteToken: string | null }
  | { kind: 'album-wall'; slug: string }

function safeDecode(raw: string): string {
  try {
    return decodeURIComponent(raw)
  } catch {
    return raw
  }
}

function extractCleanPathname(pathnameOrUrl: string): string {
  const trimmed = pathnameOrUrl.trim()
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed)
      return parsed.pathname.replace(/\/{2,}/g, '/').replace(/\/+$/, '') || '/'
    } catch {
      /* fallback ke parsing path langsung */
    }
  }
  const withoutQuery = trimmed.split(/[?#]/)[0] ?? '/'
  const normalized = (withoutQuery.startsWith('/') ? withoutQuery : `/${withoutQuery}`).replace(
    /\/{2,}/g,
    '/',
  )
  return normalized.replace(/\/+$/, '') || '/'
}

/**
 * Mengekstrak rute undangan publik dari ketiga pola URL yang didukung,
 * selalu menyelesaikan tamu berdasarkan `:token` agar salah ketik/ubah slug
 * tidak pernah memutus tautan:
 * 1. `https://<couple-slug>.<root-domain>/<guest-slug>/i/:token` (`/<guest-slug>/i/:token`)
 * 2. `https://<host>/<couple-slug>/<guest-slug>/i/:token` (`/<couple-slug>/<guest-slug>/i/:token`)
 * 3. `https://<host>/i/:token` (`/i/:token` — format lama & Kartu QR ringkas)
 */
export function extractInvitationRoute(pathnameOrUrl: string): InvitationRouteMatch | null {
  const path = extractCleanPathname(pathnameOrUrl)

  // 3. Legacy & compact QR format: /i/:token
  const legacy = path.match(/^\/i\/([^/]+)$/i)
  if (legacy) {
    const token = safeDecode(legacy[1]).trim()
    if (!token) return null
    return {
      kind: 'invitation',
      token,
      coupleSlug: null,
      guestSlug: null,
      pattern: 'legacy',
    }
  }

  // Jangan pernah bertabrakan dengan layar dinding album `/a/:slug/layar`.
  if (/^\/a\/[^/]+\/layar$/i.test(path)) return null

  // 1. Subdomain vanity format: /<guest-slug>/i/:token
  const subdomainVanity = path.match(/^\/([^/]+)\/i\/([^/]+)$/i)
  if (subdomainVanity) {
    const token = safeDecode(subdomainVanity[2]).trim()
    if (!token) return null
    return {
      kind: 'invitation',
      token,
      coupleSlug: null,
      guestSlug: safeDecode(subdomainVanity[1]).trim() || null,
      pattern: 'subdomain',
    }
  }

  // 2. Path-based vanity format (vercel.app / localhost): /<couple-slug>/<guest-slug>/i/:token
  const pathVanity = path.match(/^\/([^/]+)\/([^/]+)\/i\/([^/]+)$/i)
  if (pathVanity) {
    const token = safeDecode(pathVanity[3]).trim()
    if (!token) return null
    return {
      kind: 'invitation',
      token,
      coupleSlug: safeDecode(pathVanity[1]).trim() || null,
      guestSlug: safeDecode(pathVanity[2]).trim() || null,
      pattern: 'path',
    }
  }

  return null
}

export function parsePublicRoute(
  pathname?: string,
  search?: string,
  hash?: string,
): PublicRouteMatch | null {
  const loc =
    typeof window !== 'undefined'
      ? window.location
      : typeof location !== 'undefined'
        ? location
        : null
  if (pathname === undefined && !loc) return null
  const rawPath = pathname ?? loc?.pathname ?? '/'
  const rawSearch = search ?? loc?.search ?? ''
  const rawHash = hash ?? loc?.hash ?? ''
  const path = extractCleanPathname(rawPath)

  const invite = extractInvitationRoute(path)
  if (invite) return { kind: 'invitation', token: invite.token }

  // Fallback defensif bila tautan undangan terbuka dengan awalan hash (`/#/i/:token` atau `/#/<guest>/i/:token`)
  if ((path === '/' || path === '/index.html') && rawHash) {
    const hashPath = rawHash.replace(/^#/, '').split('?')[0] ?? ''
    if (hashPath) {
      const hashInvite = extractInvitationRoute(hashPath)
      if (hashInvite) return { kind: 'invitation', token: hashInvite.token }
    }
  }

  const albumWall = path.match(/^\/a\/([^/]+)\/layar$/i)
  if (albumWall) {
    const slug = normalizeAlbumSlug(safeDecode(albumWall[1]))
    return { kind: 'album-wall', slug }
  }

  const album = path.match(/^\/a\/([^/]+)$/i)
  if (album) {
    const inviteToken = new URLSearchParams(rawSearch).get('invite')?.trim() || null
    const slug = normalizeAlbumSlug(safeDecode(album[1]))
    return { kind: 'album', slug, inviteToken }
  }

  if (/^\/sapa(\/|$)/i.test(path)) {
    const seg = path.match(/^\/sapa\/([^/]+)$/i)?.[1]
    const params = new URLSearchParams(rawSearch)
    const eventId =
      (seg ? safeDecode(seg) : null) ??
      params.get('event') ??
      params.get('eventId')
    return { kind: 'sapa', eventId }
  }

  return null
}

export const matchPublicRoute = parsePublicRoute
