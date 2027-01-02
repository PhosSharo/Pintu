/**
 * Titik masuk tipis NERO — memecah jalur publik tamu & subdomain acara dari aplikasi operasional staf.
 *
 * Manfaat utama:
 * 1. Pengalihan instan `www.neromoments.com` -> `https://neromoments.com`.
 * 2. Saat membuka Undangan Digital (`{slug}.neromoments.com/{guest}/i/{token}` atau `/i/:token`),
 *    `StaffAppRoot`, `LoginGate`, `Admin`, `Denah`, maupun `@supabase/supabase-js` TIDAK pernah
 *    diunduh atau dipasang — tamu hanya mengunduh shell undangan + 1 tema aktif acaranya.
 * 3. Pada t = 0ms, pra-muat RPC `fetch_public_invitation` (terisolasi ketat ke `{eventSlug}` + `{token}`)
 *    berjalan paralel dengan pengunduhan chunk `PublicInvitation` & `InvitationRenderer`, lalu langsung
 *    mempra-muat 1 template aktif + foto sampul hero utama.
 */
import { StrictMode, Suspense, lazy } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource-variable/fraunces'
import type { SentrySurface } from './lib/sentryFilter'
import '@fontsource-variable/plus-jakarta-sans'
import './index.css'
import PublicShell, { readCurrentShellRoute } from './components/PublicShell'
import NeroLoadingScreen from './components/NeroLoadingScreen'
import { ErrorBoundary } from './components/ErrorBoundary'
import { maybeRedirectWwwToApex } from './lib/domainRouter'
import {
  isPublicGuestSwExcludedRoute,
  unregisterLegacyServiceWorkersQuietly,
} from './lib/pwaCleanup'
import { initTheme } from './lib/theme'
import { prefetchPublicInvitation } from './data/public-invitation'
import {
  preloadInvitationHeroAsset,
  preloadInvitationTemplateChunk,
} from './features/invitation/preloadTemplate'

const StaffAppRoot = lazy(() => import('./StaffAppRoot'))

type ReactErrorKind = 'uncaught' | 'caught' | 'recoverable'
interface QueuedReactError {
  error: unknown
  componentStack?: string | null
  kind: ReactErrorKind
}

const MAX_QUEUED_BOOT_ERRORS = 10
const queuedBootErrors: QueuedReactError[] = []
let sentryBridge: {
  captureReactError: (
    error: unknown,
    errorInfo?: { componentStack?: string | null },
    kind?: ReactErrorKind,
  ) => void
} | null = null
let sentryLoadStarted = false

function enqueueOrCaptureReactError(
  error: unknown,
  errorInfo: { componentStack?: string | null } | undefined,
  kind: ReactErrorKind,
): void {
  if (sentryBridge) {
    sentryBridge.captureReactError(error, errorInfo, kind)
    return
  }
  if (queuedBootErrors.length < MAX_QUEUED_BOOT_ERRORS) {
    queuedBootErrors.push({
      error,
      componentStack: errorInfo?.componentStack,
      kind,
    })
  }
}

function loadSentry(surface: SentrySurface): void {
  if (sentryLoadStarted) return
  const dsn = (import.meta.env.VITE_SENTRY_DSN ?? '').trim()
  if (!dsn || import.meta.env.MODE === 'test') return
  sentryLoadStarted = true
  void import('./instrument')
    .then((mod) => {
      if (!mod.initSentry(surface)) return
      sentryBridge = mod
      while (queuedBootErrors.length > 0) {
        const next = queuedBootErrors.shift()
        if (!next) break
        mod.captureReactError(next.error, { componentStack: next.componentStack }, next.kind)
      }
    })
    .catch(() => undefined)
}

function scheduleSentryInit(surface: SentrySurface): void {
  if (surface === 'staff') {
    loadSentry('staff')
    return
  }
  // Pada rute tamu publik, tunda pemuatan Sentry sampai setelah first paint + idle
  // agar jalur kritis "Buka Undangan" pada 1.000 ponsel tamu bebas beban SDK error-tracking.
  if (typeof window === 'undefined') return
  const startOnIdle = () => {
    const win = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout?: number }) => number
    }
    if (typeof win.requestIdleCallback === 'function') {
      win.requestIdleCallback(() => loadSentry('guest'), { timeout: 2500 })
    } else {
      window.setTimeout(() => loadSentry('guest'), 1200)
    }
  }
  if (typeof window.requestAnimationFrame === 'function') {
    window.requestAnimationFrame(() => window.requestAnimationFrame(startOnIdle))
  } else {
    startOnIdle()
  }
}

function isQuickQrSearch(): boolean {
  if (typeof window === 'undefined') return false
  const raw = new URLSearchParams(window.location.search).get('qr')
  return raw === '1' || raw === 'true'
}

function bootstrap() {
  // Redirect `www.neromoments.com` -> `https://neromoments.com` sebelum memasang UI
  if (maybeRedirectWwwToApex()) {
    return
  }

  const initialRoute = readCurrentShellRoute()
  const isInvitationRoute = initialRoute?.kind === 'invitation'
  const sentrySurface: SentrySurface = initialRoute ? 'guest' : 'staff'
  scheduleSentryInit(sentrySurface)

  // Pada Undangan Digital tamu, biarkan palet gading/tema template yang mengatur warna layar
  // agar tamu tidak melihat kilasan tema gelap aplikasi tablet.
  if (!isInvitationRoute) {
    initTheme()
  }

  // Rute tamu publik (Undangan Digital & Live Wedding Album, termasuk `*.neromoments.com`)
  // tidak boleh memasang Service Worker; cabut SW lama secara senyap tanpa reload loop.
  if (isPublicGuestSwExcludedRoute(initialRoute)) {
    void unregisterLegacyServiceWorkersQuietly()
  }

  // Jalur cepat Undangan Digital: jalankan RPC terisolasi subdomain, chunk UI, template aktif, & hero paralel
  if (isInvitationRoute) {
    const quickQr = isQuickQrSearch()
    void import('./screens/PublicInvitation').catch(() => undefined)
    if (!quickQr) {
      void import('./features/invitation/InvitationRenderer').catch(() => undefined)
    }
    void prefetchPublicInvitation(initialRoute.token, {
      eventSlug: initialRoute.eventSlug,
    })
      .then((res) => {
        if (!res.ok || quickQr) return
        preloadInvitationTemplateChunk(res.data.event.invitationTemplate)
        preloadInvitationHeroAsset(res.data)
      })
      .catch(() => undefined)
  }

  createRoot(document.getElementById('root')!, {
    onUncaughtError: (error, errorInfo) => {
      console.warn('Uncaught error', error, errorInfo.componentStack)
      enqueueOrCaptureReactError(error, errorInfo, 'uncaught')
    },
    onCaughtError: (error, errorInfo) => {
      enqueueOrCaptureReactError(error, errorInfo, 'caught')
    },
    onRecoverableError: (error, errorInfo) => {
      enqueueOrCaptureReactError(error, errorInfo, 'recoverable')
    },
  }).render(
    <StrictMode>
      <ErrorBoundary>
        {initialRoute ? (
          <PublicShell initialRoute={initialRoute} />
        ) : (
          <PublicShell initialRoute={null}>
            <Suspense fallback={<NeroLoadingScreen label="Menyiapkan ruang kerja" />}>
              <StaffAppRoot />
            </Suspense>
          </PublicShell>
        )}
      </ErrorBoundary>
    </StrictMode>,
  )
}

bootstrap()
