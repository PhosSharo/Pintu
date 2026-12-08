import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { registerSW } from 'virtual:pwa-register'
import '@fontsource-variable/fraunces'
import '@fontsource-variable/plus-jakarta-sans'
import './index.css'
import App from './App'
import LoginGate from './components/LoginGate'
import { ToastProvider, FullScreenProvider } from './components/ui'
import { hydratePairedDevice } from './data/device'
import { registerDataRefresher } from './data/refresh'
import { startSessionListener } from './lib/session'
import { startConsoleSessionListener, syncSupportSession } from './lib/console'
import { isSupabaseConfigured } from './lib/supabase'
import SetupNotice from './components/SetupNotice'

registerSW({ immediate: true })

// PWA shell tetap di-cache agar aplikasi dapat dibuka cepat di tablet, namun
// data acara selalu berasal dari Postgres — tidak ada basis data lokal.
const queryClient = new QueryClient({
  defaultOptions: {
    queries: { staleTime: 10_000, refetchOnWindowFocus: true, retry: 1 },
  },
})

async function bootstrap() {
  // Setiap tulisan yang berhasil menyegarkan potret acara di cache, tanpa
  // menunggu siaran Realtime — Realtime tetap menangani perubahan perangkat lain.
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
      <QueryClientProvider client={queryClient}>
        <ToastProvider>
          <FullScreenProvider>
            {isSupabaseConfigured ? (
              <LoginGate>
                <App />
              </LoginGate>
            ) : (
              <SetupNotice />
            )}
          </FullScreenProvider>
        </ToastProvider>
      </QueryClientProvider>
    </StrictMode>,
  )
}

void bootstrap()
