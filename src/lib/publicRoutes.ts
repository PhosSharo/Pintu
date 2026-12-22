/** Rute publik berbasis `location.pathname` (di luar LoginGate). */
export type PublicRouteMatch =
  | { kind: 'invitation'; token: string }
  | { kind: 'sapa'; eventId: string | null }

function safeDecode(raw: string): string {
  try {
    return decodeURIComponent(raw)
  } catch {
    return raw
  }
}

export function matchPublicRoute(): PublicRouteMatch | null {
  if (typeof location === 'undefined') return null
  const path = location.pathname.replace(/\/+$/, '') || '/'

  const invite = path.match(/^\/i\/([^/]+)$/i)
  if (invite) return { kind: 'invitation', token: safeDecode(invite[1]) }

  if (/^\/sapa(\/|$)/i.test(path)) {
    const seg = path.match(/^\/sapa\/([^/]+)$/i)?.[1]
    const eventId =
      (seg ? safeDecode(seg) : null) ??
      new URLSearchParams(location.search).get('event') ??
      new URLSearchParams(location.search).get('eventId')
    return { kind: 'sapa', eventId }
  }

  return null
}