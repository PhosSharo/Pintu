import { Suspense, lazy, useEffect, useState, type ReactNode } from 'react'
import { matchPublicRoute, type PublicRouteMatch } from '../lib/publicRoutes'

const PublicInvitation = lazy(() => import('../screens/PublicInvitation'))
const LayarSapa = lazy(() => import('../screens/LayarSapa'))
const PublicAlbumScreen = lazy(() => import('../features/album/PublicAlbumScreen'))

function PublicFallback() {
  return (
    <main className="flex min-h-dvh items-center justify-center bg-canvas p-6">
      <p className="text-mute">Memuat…</p>
    </main>
  )
}

function AlbumFallback() {
  return (
    <main
      className="flex h-dvh flex-col overflow-hidden bg-[#11100F] text-[#F5F0E8]"
      role="status"
      aria-label="Menyiapkan album acara"
      aria-busy="true"
    >
      <div className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-6 px-5 pb-10 pt-8 md:grid md:grid-cols-[5fr_7fr] md:items-center md:gap-10 md:px-8">
        <div className="aspect-[4/3] w-full rounded-2xl border border-[rgba(245,240,232,0.08)] bg-[#191715]" />
        <div className="space-y-4">
          <div className="h-3.5 w-28 rounded-full bg-[#191715]" />
          <div className="h-10 w-4/5 rounded-xl bg-[#191715]" />
          <div className="h-14 w-full rounded-xl border border-[rgba(245,240,232,0.08)] bg-[#191715]" />
          <div className="flex gap-3 pt-2">
            <div className="h-12 flex-1 rounded-xl bg-[#23201D]" />
            <div className="h-12 w-28 rounded-xl bg-[#191715]" />
          </div>
        </div>
      </div>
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
  if (route.kind === 'album') {
    return (
      <Suspense fallback={<AlbumFallback />}>
        <PublicAlbumScreen slug={route.slug} inviteToken={route.inviteToken} />
      </Suspense>
    )
  }
  return (
    <Suspense fallback={<PublicFallback />}>
      <LayarSapa eventId={route.eventId} />
    </Suspense>
  )
}

/** Rute publik `/i/:token`, `/a/:slug`, dan `/sapa` di luar LoginGate & MobileBlocker. */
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