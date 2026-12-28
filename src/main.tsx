/**
 * Titik masuk tipis NERO — memecah jalur publik tamu dari aplikasi operasional staf.
 *
 * Manfaat utama di ponsel tamu:
 * 1. Saat membuka Undangan Digital (`/i/:token`, `/<guest>/i/:token`, `/<couple>/<guest>/i/:token`),
 *    `StaffAppRoot` & `LoginGate` ("Masuk Kode Acara") TIDAK pernah diunduh atau dipasang,
 *    sehingga mustahil berkedip ke layar Masuk Kode dan ukuran bundel awal turun drastis.
 * 2. Pada t = 0ms, pra-muat RPC `fetch_public_invitation` (via `fetch()` native, nol
 *    `@supabase/supabase-js`) berjalan paralel dengan pengunduhan chunk `PublicInvitation`
 *    & `InvitationRenderer`, lalu langsung mempra-muat template aktif + foto sampul hero.
 */
import { StrictMode, Suspense, lazy } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource-variable/fraunces'
import '@fontsource-variable/plus-jakarta-sans'
import './index.css'
import PublicShell, { readCurrentShellRoute } from './components/PublicShell'
import { ErrorBoundary } from './components/ErrorBoundary'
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
  const initialRoute = readCurrentShellRoute()
  const isInvitationRoute = initialRoute?.kind === 'invitation'

  // Pada Undangan Digital tamu, biarkan palet gading/tema template yang mengatur warna layar
  // agar tamu tidak melihat kilasan tema gelap aplikasi tablet.
  if (!isInvitationRoute) {
    initTheme()
  }

  // Jalur cepat Undangan Digital: jalankan RPC, chunk UI, template aktif, & gambar hero secara paralel!
  if (isInvitationRoute) {
    const quickQr = isQuickQrSearch()
    void import('./screens/PublicInvitation')
    if (!quickQr) {
      void import('./features/invitation/InvitationRenderer')
    }
    void prefetchPublicInvitation(initialRoute.token).then((res) => {
      if (!res.ok || quickQr) return
      preloadInvitationTemplateChunk(res.data.event.invitationTemplate)
      preloadInvitationHeroAsset(res.data)
    })

    // Jika ponsel sebelumnya pernah memasang Service Worker lama (mis. saat memakai aplikasi NERO),
    // segarkan SW secara diam-diam saat idle agar cache lama segera terganti tanpa pernah mendaftarkan
    // SW baru pada ponsel tamu.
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
            <Suspense
              fallback={
                <div
                  className="flex min-h-dvh items-center justify-center bg-canvas"
                  aria-busy="true"
                />
              }
            >
              <StaffAppRoot />
            </Suspense>
          </PublicShell>
        )}
      </ErrorBoundary>
    </StrictMode>,
  )
}

bootstrap()
