import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { registerSW } from 'virtual:pwa-register'
import '@fontsource-variable/fraunces'
import '@fontsource-variable/plus-jakarta-sans'
import './index.css'
import App from './App'
import LoginGate from './components/LoginGate'
import PublicShell from './components/PublicShell'
import { ToastProvider, FullScreenProvider } from './components/ui'
import { hydratePairedDevice } from './data/device'
import { registerSnapshotBridge } from './data/cache'
import { registerDataRefresher } from './data/refresh'
import { startSessionListener } from './lib/session'
import { startConsoleSessionListener, syncSupportSession } from './lib/console'
import { isSupabaseConfigured } from './lib/supabase'
import SetupNotice from './components/SetupNotice'
import { ErrorBoundary } from './components/ErrorBoundary'
import ConnectionPill from './components/ConnectionPill'
import { initTheme } from './lib/theme'

initTheme()

registerSW({
  immediate: true,
  onRegisteredSW(_swUrl, registration) {
    if (!registration) return
    void registration.update()
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') {
          void registration.update()
        }
      })
    }
  },
})

// PWA shell tetap di-cache agar aplikasi dapat dibuka cepat di tablet, namun
// data acara selalu berasal dari Postgres — tidak ada basis data lokal.
const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 10_000,
      retry: 1,
      // Potret acara sudah ditambal optimistis oleh mutasi dan oleh siaran
      // baris Realtime; pemuatan ulang otomatis pada fokus jendela hanya akan
      // menimpa tambalan dengan data yang lebih tua di jaringan tenda.
      refetchOnReconnect: true,
      refetchOnWindowFocus: false,
    },
  },
})

/**
 * Semua entri potret acara yang sedang dipakai layar. Setiap layar meminta
 * variannya sendiri (`{ s, a }` untuk includeStaff/includeAudit), jadi tambalan
 * harus mengenai **semua** entri — kalau hanya satu, layar lain tetap menampilkan
 * data lama (penyebab status "duduk/pergi" terasa tertunda di Denah).
 */
function snapshotKeys(): (readonly unknown[])[] {
  return queryClient
    .getQueryCache()
    .getAll()
    .filter((q) => Array.isArray(q.queryKey) && q.queryKey[0] === 'event' && q.queryKey[2] === 'snapshot')
    .map((q) => q.queryKey as readonly unknown[])
}

async function bootstrap() {
  // Tulisan yang berhasil menambal potret seketika; penyegaran server yang
  // menjamin kebenaran akhir digabung supaya tidak membanjiri jaringan.
  registerSnapshotBridge({
    read: () => {
      const keys = snapshotKeys()
      for (const key of keys) {
        const data = queryClient.getQueryData(key)
        if (data) return data as never
      }
      return undefined
    },
    patch: (updater) => {
      const keys = snapshotKeys()
      if (keys.length === 0) return
      // setQueryData menerima updater yang mengembalikan data lama bila kosong,
      // sehingga entri yang belum terisi tidak berubah bentuk.
      for (const key of keys) {
        queryClient.setQueryData(key, (prev: unknown) => (prev ? updater(prev as never) : prev))
      }
    },
    invalidate: () => {
      void queryClient.invalidateQueries({ queryKey: ['event'] })
    },
    ensureFresh: async () => {
      // Hanya dipakai bila cache kosong (tambalan pertama sebelum potret tiba);
      // memuat ulang semua varian sekaligus agar layar mana pun siap ditambal.
      await queryClient.refetchQueries({ queryKey: ['event'], type: 'all' })
    },
  })
  registerDataRefresher(() => queryClient.invalidateQueries({ queryKey: ['event'] }))

  await hydratePairedDevice()

  if (isSupabaseConfigured) {
    startSessionListener()
    // Sesi Mode Dukungan: tanpa catatan sah di perangkat, sesi bayangan diakhiri
    // agar tidak pernah ada akses admin ke acara pelanggan tanpa banner.
    void syncSupportSession()
    startConsoleSessionListener()
  }

  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <ErrorBoundary>
        <QueryClientProvider client={queryClient}>
          <ToastProvider>
            <FullScreenProvider>
              {isSupabaseConfigured ? (
                <PublicShell>
                  <LoginGate>
                    <App />
                  </LoginGate>
                </PublicShell>
              ) : (
                <SetupNotice />
              )}
              {/* Penanda koneksi hidup di luar layar mana pun: tidak pernah
                  ikut ter-unmount saat berpindah tab, dan tidak menggeser tata letak. */}
              {isSupabaseConfigured && <ConnectionPill />}
            </FullScreenProvider>
          </ToastProvider>
        </QueryClientProvider>
      </ErrorBoundary>
    </StrictMode>,
  )
}

void bootstrap()
