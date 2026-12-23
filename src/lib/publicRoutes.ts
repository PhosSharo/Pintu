/** Rute publik berbasis `location.pathname` (di luar LoginGate & MobileBlocker). */
export type PublicRouteMatch =
  | { kind: 'invitation'; token: string }
  | { kind: 'sapa'; eventId: string | null }
  | { kind: 'album'; slug: string; inviteToken: string | null }

function safeDecode(raw: string): string {
  try {
    return decodeURIComponent(raw)
  } catch {
    return raw
  }
}

export function matchPublicRoute(
  pathname?: string,
  search?: string,
): PublicRouteMatch | null {
  if (pathname === undefined && typeof location === 'undefined') return null
  const rawPath = pathname ?? location.pathname
  const rawSearch = search ?? (typeof location !== 'undefined' ? location.search : '')
  const path = rawPath.replace(/\/+$/, '') || '/'

  const invite = path.match(/^\/i\/([^/]+)$/i)
  if (invite) return { kind: 'invitation', token: safeDecode(invite[1]) }

  const album = path.match(/^\/a\/([^/]+)$/i)
  if (album) {
    const inviteToken = new URLSearchParams(rawSearch).get('invite')?.trim() || null
    return { kind: 'album', slug: safeDecode(album[1]), inviteToken }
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