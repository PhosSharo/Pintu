import { normalizeAlbumSlug } from '../features/album/slug'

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

export function parsePublicRoute(
  pathname?: string,
  search?: string,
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
  const path = rawPath.replace(/\/+$/, '') || '/'

  const invite = path.match(/^\/i\/([^/]+)$/i)
  if (invite) return { kind: 'invitation', token: safeDecode(invite[1]) }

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