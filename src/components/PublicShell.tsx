import { Suspense, lazy, useEffect, useState, type ReactNode } from 'react'
import { matchPublicRoute, type PublicRouteMatch } from '../lib/publicRoutes'

const PublicInvitation = lazy(() => import('../screens/PublicInvitation'))
const LayarSapa = lazy(() => import('../screens/LayarSapa'))

function PublicFallback() {
  return (
    <main className="flex min-h-dvh items-center justify-center bg-canvas p-6">
      <p className="text-mute">Memuat…</p>
    </main>
  )
}

function renderPublic(route: PublicRouteMatch) {
  if (route.kind === 'invitation') {
    return (
      <Suspense fallback={<PublicFallback />}>
        <PublicInvitation token={route.token} />
      </Suspense>
    )
  }
  return (
    <Suspense fallback={<PublicFallback />}>
      <LayarSapa eventId={route.eventId} />
    </Suspense>
  )
}

/** Rute `/i/:token` dan `/sapa` di luar LoginGate. */
export default function PublicShell({ children }: { children: ReactNode }) {
  const [route, setRoute] = useState<PublicRouteMatch | null>(() => matchPublicRoute())

  useEffect(() => {
    const sync = () => setRoute(matchPublicRoute())
    window.addEventListener('popstate', sync)
    return () => window.removeEventListener('popstate', sync)
  }, [])

  if (route) return renderPublic(route)
  return children
}