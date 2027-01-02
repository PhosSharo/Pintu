import { Suspense, lazy, useEffect, useState, type ReactNode } from 'react'
import {
  DEFAULT_ROOT_DOMAIN,
  maybeRedirectWwwToApex,
  resolveDomainRoute,
  type DomainRoute,
} from '../lib/domainRouter'
import {
  isPublicGuestSwExcludedRoute,
  unregisterLegacyServiceWorkersQuietly,
} from '../lib/pwaCleanup'
import NeroLoadingScreen from './NeroLoadingScreen'

const PublicInvitation = lazy(() => import('../screens/PublicInvitation'))
const LayarSapa = lazy(() => import('../screens/LayarSapa'))
const PublicAlbumScreen = lazy(() => import('../features/album/PublicAlbumScreen'))
const AlbumWallScreen = lazy(() => import('../features/album/AlbumWallScreen'))
const CouplePortalEntry = lazy(() => import('../features/couple/CouplePortalEntry'))

export type ShellRoute = Exclude<DomainRoute, { kind: 'main-app' }>

function sameShellRoute(a: ShellRoute | null, b: ShellRoute | null): boolean {
  if (a === b) return true
  if (!a || !b || a.kind !== b.kind) return false
  if (a.kind === 'redirect-apex' && b.kind === 'redirect-apex') {
    return a.targetUrl === b.targetUrl
  }
  if (a.kind === 'invalid-subdomain' && b.kind === 'invalid-subdomain') {
    return a.hostname === b.hostname && a.rawSubdomain === b.rawSubdomain
  }
  if (a.kind === 'album' && b.kind === 'album') {
    return a.slug === b.slug && a.inviteToken === b.inviteToken && a.eventSlug === b.eventSlug
  }
  if (a.kind === 'album-wall' && b.kind === 'album-wall') {
    return a.slug === b.slug && a.eventSlug === b.eventSlug
  }
  if (a.kind === 'invitation' && b.kind === 'invitation') {
    return a.token === b.token && a.eventSlug === b.eventSlug
  }
  if (a.kind === 'sapa' && b.kind === 'sapa') {
    return a.eventId === b.eventId && a.eventSlug === b.eventSlug
  }
  if (a.kind === 'couple-portal' && b.kind === 'couple-portal') {
    return a.slug === b.slug && a.source === b.source
  }
  return false
}

export function readCurrentShellRoute(): ShellRoute | null {
  if (typeof window === 'undefined') return null
  const resolved = resolveDomainRoute()
  return resolved.kind === 'main-app' ? null : resolved
}

function InvalidSubdomainScreen({
  rawSubdomain,
  rootDomain,
}: {
  rawSubdomain: string
  rootDomain: string
}) {
  const apexUrl = `https://${rootDomain || DEFAULT_ROOT_DOMAIN}`
  return (
    <main className="flex min-h-[100dvh] w-full flex-col items-center justify-center bg-canvas px-6 py-10 text-ink">
      <div className="card animate-pop w-full max-w-md space-y-4 p-8 text-center">
        <p className="font-display pl-[0.22em] text-sm font-semibold tracking-[0.22em] text-primary-text">
          NERO
        </p>
        <h1 className="font-display text-2xl font-semibold text-ink">Alamat Acara Tidak Valid</h1>
        <p className="text-sm leading-relaxed text-mute">
          Subdomain <span className="font-mono font-semibold text-ink">{rawSubdomain || 'ini'}</span>{' '}
          tidak sesuai format alamat acara NERO. Periksa kembali tautan yang dibagikan penyelenggara.
        </p>
        <a href={apexUrl} className="btn-primary w-full">
          Buka Halaman Utama NERO
        </a>
      </div>
    </main>
  )
}

function renderShellRoute(route: ShellRoute) {
  if (route.kind === 'redirect-apex') {
    return <NeroLoadingScreen label="Mengalihkan ke alamat utama" />
  }
  if (route.kind === 'invalid-subdomain') {
    return (
      <InvalidSubdomainScreen
        rawSubdomain={route.rawSubdomain}
        rootDomain={route.rootDomain}
      />
    )
  }
  if (route.kind === 'couple-portal') {
    return (
      <Suspense fallback={<NeroLoadingScreen label="Menyiapkan Portal Pengantin" />}>
        <CouplePortalEntry key={route.slug} slug={route.slug} source={route.source} />
      </Suspense>
    )
  }
  if (route.kind === 'invitation') {
    return (
      <Suspense fallback={<NeroLoadingScreen tone="invitation-ivory" label="Menyiapkan undangan" />}>
        <PublicInvitation
          key={`${route.eventSlug ?? '*'}:${route.token}`}
          token={route.token}
          eventSlug={route.eventSlug}
        />
      </Suspense>
    )
  }
  if (route.kind === 'album-wall') {
    return (
      <Suspense fallback={<NeroLoadingScreen tone="dark-stage" label="Menyiapkan layar album" />}>
        <AlbumWallScreen key={route.slug} slug={route.slug} />
      </Suspense>
    )
  }
  if (route.kind === 'album') {
    return (
      <Suspense fallback={<NeroLoadingScreen label="Menyiapkan album acara" />}>
        <PublicAlbumScreen
          key={`${route.slug}:${route.inviteToken ?? 'anon'}`}
          slug={route.slug}
          inviteToken={route.inviteToken}
        />
      </Suspense>
    )
  }
  return (
    <Suspense fallback={<NeroLoadingScreen tone="dark-stage" label="Menyiapkan Layar Sapa" />}>
      <LayarSapa
        key={`${route.eventId ?? 'sapa-default'}:${route.eventSlug ?? ''}`}
        eventId={route.eventId}
        eventSlug={route.eventSlug}
      />
    </Suspense>
  )
}

/**
 * Rute publik undangan (`{slug}.neromoments.com/{guest}/i/{token}`, `/i/:token`),
 * `/a/:slug`, `/a/:slug/layar`, `/sapa`, dan Portal Pengantin (`{slug}.neromoments.com/` & `/bride/:slug`)
 * terisolasi penuh di luar `StaffAppRoot` & `LoginGate` ("Masuk Kode Acara").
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
    if (route?.kind === 'redirect-apex') {
      maybeRedirectWwwToApex()
      return
    }
    if (isPublicGuestSwExcludedRoute(route)) {
      void unregisterLegacyServiceWorkersQuietly()
    }
  }, [route])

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
