/** Rute publik berbasis `location.pathname` (di luar LoginGate). */
export type PublicRouteMatch =
  | { kind: 'invitation'; token: string }
  | { kind: 'sapa'; eventId: string | null }

export function matchPublicRoute(): PublicRouteMatch | null {
  if (typeof location === 'undefined') return null
  const path = location.pathname.replace(/\/+$/, '') || '/'

  const invite = path.match(/^\/i\/([^/]+)$/i)
  if (invite) return { kind: 'invitation', token: decodeURIComponent(invite[1]) }

  if (path === '/sapa' || path.startsWith('/sapa/')) {
    const seg = path.match(/^\/sapa\/([^/]+)$/)?.[1]
    const eventId =
      (seg ? decodeURIComponent(seg) : null) ??
      new URLSearchParams(location.search).get('event') ??
      new URLSearchParams(location.search).get('eventId')
    return { kind: 'sapa', eventId }
  }

  return null
}