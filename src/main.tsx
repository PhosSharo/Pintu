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
import '@fontsource-variable/plus-jakarta-sans'
import './index.css'
import PublicShell, { readCurrentShellRoute } from './components/PublicShell'
import NeroLoadingScreen from './components/NeroLoadingScreen'
import { ErrorBoundary } from './components/ErrorBoundary'
import { maybeRedirectWwwToApex } from './lib/domainRouter'
import { initTheme } from './lib/theme'
import { prefetchPublicInvitation } from './data/public-invitation'
import {
  preloadInvitationHeroAsset,
  preloadInvitationTemplateChunk,
} from './features/invitation/preloadTemplate'

const StaffAppRoot = lazy(() => import('./StaffAppRoot'))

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

  // Pada Undangan Digital tamu, biarkan palet gading/tema template yang mengatur warna layar
  // agar tamu tidak melihat kilasan tema gelap aplikasi tablet.
  if (!isInvitationRoute) {
    initTheme()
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

    // Jika ponsel sebelumnya pernah memasang Service Worker lama, segarkan diam-diam saat idle
    if (typeof navigator !== 'undefined' && navigator.serviceWorker?.controller) {
      window.setTimeout(() => {
        void navigator.serviceWorker
          .getRegistrations()
          .then((regs) => Promise.all(regs.map((r) => r.update())))
          .catch(() => undefined)
      }, 4000)
    }
  }

  createRoot(document.getElementById('root')!).render(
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
