import { Suspense, lazy, useEffect, useState, type ReactNode } from 'react'
import { parsePublicRoute, type PublicRouteMatch } from '../lib/publicRoutes'
import { resolveCouplePortalRoute } from '../lib/coupleRouting'

const PublicInvitation = lazy(() => import('../screens/PublicInvitation'))
const LayarSapa = lazy(() => import('../screens/LayarSapa'))
const PublicAlbumScreen = lazy(() => import('../features/album/PublicAlbumScreen'))
const AlbumWallScreen = lazy(() => import('../features/album/AlbumWallScreen'))
const CouplePortalEntry = lazy(() => import('../features/couple/CouplePortalEntry'))

export type ShellRoute =
  | PublicRouteMatch
  | { kind: 'couple-portal'; slug: string; source: 'subdomain' | 'path' }

function PublicFallback() {
  return (
    <main className="flex min-h-dvh items-center justify-center bg-canvas p-6">
      <p className="text-mute">Memuat…</p>
    </main>
  )
}

function InvitationFallback() {
  return (
    <main
      className="flex min-h-[100dvh] items-center justify-center p-6"
      style={{ backgroundColor: '#FAF7F4', color: '#6A635A' }}
      role="status"
      aria-label="Menyiapkan undangan digital"
      aria-busy="true"
    >
      <div className="flex flex-col items-center gap-3 text-center">
        <span
          className="h-7 w-7 animate-spin rounded-full border-2 border-[#DDD5C8] border-t-[#9E8356]"
          aria-hidden
        />
        <p className="font-display text-sm italic tracking-wide">Menyiapkan undangan…</p>
      </div>
    </main>
  )
}

function AlbumFallback() {
  return (
    <main
      className="flex h-dvh flex-col overflow-hidden bg-canvas text-ink"
      role="status"
      aria-label="Menyiapkan album acara"
      aria-busy="true"
    >
      <div className="flex h-[52px] shrink-0 items-center justify-between border-b border-line bg-surface px-4 md:h-[60px] md:px-6">
        <div className="flex items-center gap-2.5">
          <div className="skeleton h-8 w-8 rounded-full" />
          <div className="space-y-1.5">
            <div className="skeleton h-3.5 w-32 rounded-full" />
            <div className="skeleton h-2.5 w-24 rounded-full" />
          </div>
        </div>
        <div className="skeleton h-8 w-16 rounded-full" />
      </div>
      <div className="mx-auto w-full max-w-[540px] flex-1 space-y-3 p-4">
        <div className="flex gap-3 overflow-hidden py-1">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="flex flex-col items-center gap-1.5">
              <div className="skeleton h-12 w-12 rounded-full" />
              <div className="skeleton h-2.5 w-10 rounded-full" />
            </div>
          ))}
        </div>
        <div className="overflow-hidden rounded-2xl border border-line bg-surface">
          <div className="flex items-center gap-2.5 px-3.5 py-2.5">
            <div className="skeleton h-8 w-8 rounded-full" />
            <div className="skeleton h-3.5 w-28 rounded-full" />
          </div>
          <div className="skeleton aspect-[4/5] w-full" />
        </div>
      </div>
    </main>
  )
}

function AlbumWallFallback() {
  return (
    <main
      className="flex h-dvh w-screen items-center justify-center overflow-hidden bg-[#141B17] text-[#FAF7F4]"
      role="status"
      aria-label="Menyiapkan layar dinding Polaroid Album Acara"
      aria-busy="true"
    >
      <p className="font-display text-lg italic tracking-tight text-[#B5C0B9]">
        Menyiapkan layar album…
      </p>
    </main>
  )
}

function sameShellRoute(a: ShellRoute | null, b: ShellRoute | null): boolean {
  if (a === b) return true
  if (!a || !b || a.kind !== b.kind) return false
  if (a.kind === 'album' && b.kind === 'album') {
    return a.slug === b.slug && a.inviteToken === b.inviteToken
  }
  if (a.kind === 'album-wall' && b.kind === 'album-wall') {
    return a.slug === b.slug
  }
  if (a.kind === 'invitation' && b.kind === 'invitation') {
    return a.token === b.token
  }
  if (a.kind === 'sapa' && b.kind === 'sapa') {
    return a.eventId === b.eventId
  }
  if (a.kind === 'couple-portal' && b.kind === 'couple-portal') {
    return a.slug === b.slug && a.source === b.source
  }
  return false
}

export function readCurrentShellRoute(): ShellRoute | null {
  if (typeof window === 'undefined') return null
  const publicMatch = parsePublicRoute(
    window.location.pathname,
    window.location.search,
    window.location.hash,
  )
  if (publicMatch) return publicMatch

  const coupleMatch = resolveCouplePortalRoute({
    hostname: window.location.hostname,
    pathname: window.location.pathname,
  })
  if (coupleMatch.isCouplePortal) {
    return { kind: 'couple-portal', slug: coupleMatch.slug, source: coupleMatch.source }
  }
  return null
}

function renderShellRoute(route: ShellRoute) {
  if (route.kind === 'couple-portal') {
    return (
      <Suspense fallback={<PublicFallback />}>
        <CouplePortalEntry key={route.slug} slug={route.slug} source={route.source} />
      </Suspense>
    )
  }
  if (route.kind === 'invitation') {
    return (
      <Suspense fallback={<InvitationFallback />}>
        <PublicInvitation key={route.token} token={route.token} />
      </Suspense>
    )
  }
  if (route.kind === 'album-wall') {
    return (
      <Suspense fallback={<AlbumWallFallback />}>
        <AlbumWallScreen key={route.slug} slug={route.slug} />
      </Suspense>
    )
  }
  if (route.kind === 'album') {
    return (
      <Suspense fallback={<AlbumFallback />}>
        <PublicAlbumScreen
          key={`${route.slug}:${route.inviteToken ?? 'anon'}`}
          slug={route.slug}
          inviteToken={route.inviteToken}
        />
      </Suspense>
    )
  }
  return (
    <Suspense fallback={<PublicFallback />}>
      <LayarSapa key={route.eventId ?? 'sapa-default'} eventId={route.eventId} />
    </Suspense>
  )
}

/**
 * Rute publik undangan (`/i/:token`, `/<guest>/i/:token`, `/<couple>/<guest>/i/:token`),
 * `/a/:slug`, `/a/:slug/layar`, `/sapa`, dan Couple Portal (`/bride/:slug` & `<slug>.nero.com`)
 * terisolasi penuh di luar `StaffAppRoot` & `LoginGate` ("Masuk Kode").
 */
export default function PublicShell({
  initialRoute,
  children,
}: {
  initialRoute?: ShellRoute | null
  children?: ReactNode
}) {
  const [route, setRoute] = useState<ShellRoute | null>(() =>
    initialRoute !== undefined ? initialRoute : readCurrentShellRoute(),
  )

  useEffect(() => {
    const sync = () => {
      const next = readCurrentShellRoute()
      setRoute((prev) => (sameShellRoute(prev, next) ? prev : next))
    }
    window.addEventListener('popstate', sync)
    window.addEventListener('hashchange', sync)
    window.addEventListener('pageshow', sync)
    return () => {
      window.removeEventListener('popstate', sync)
      window.removeEventListener('hashchange', sync)
      window.removeEventListener('pageshow', sync)
    }
  }, [])

  if (route) return renderShellRoute(route)
  return children ?? null
}
