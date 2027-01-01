/**
 * Akar Aplikasi Operasional Staf, Panel Admin, & Konsol Superadmin (lazy-loaded).
 *
 * Dipisahkan ketat dari `main.tsx` agar tamu yang membuka Undangan Digital
 * (`/i/:token`, `/<guest>/i/:token`, `/<couple>/<guest>/i/:token`), Album Acara,
 * maupun Layar Proyektor TIDAK pernah mengunduh bundel staf/admin (~1 MB),
 * tidak menunggu hidrasi IndexedDB perangkat, dan mustahil melihat kilasan
 * layar "Masuk Kode Acara" (`LoginGate`).
 */
import { useEffect, useState } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { registerSW } from 'virtual:pwa-register'
import App from './App'
import LoginGate from './components/LoginGate'
import SetupNotice from './components/SetupNotice'
import ConnectionPill from './components/ConnectionPill'
import { NeroLoadingOverlay } from './components/NeroLoadingScreen'
import { ToastProvider, FullScreenProvider } from './components/ui'
import { hydratePairedDevice } from './data/device'
import { registerSnapshotBridge } from './data/cache'
import { registerDataRefresher } from './data/refresh'
import { startSessionListener } from './lib/session'
import { startConsoleSessionListener, syncSupportSession } from './lib/console'
import { isSupabaseConfigured } from './lib/supabase'

// PWA shell tetap di-cache agar aplikasi dapat dibuka cepat di tablet, namun
// data acara selalu berasal dari Postgres — tidak ada basis data lokal.
const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 10_000,
      retry: 1,
      refetchOnReconnect: true,
      refetchOnWindowFocus: false,
    },
  },
})

function snapshotKeys(): (readonly unknown[])[] {
  return queryClient
    .getQueryCache()
    .getAll()
    .filter((q) => Array.isArray(q.queryKey) && q.queryKey[0] === 'event' && q.queryKey[2] === 'snapshot')
    .map((q) => q.queryKey as readonly unknown[])
}

let staffBootPromise: Promise<void> | null = null

function ensureStaffBootstrapped(): Promise<void> {
  if (staffBootPromise) return staffBootPromise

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
      for (const key of keys) {
        queryClient.setQueryData(key, (prev: unknown) => (prev ? updater(prev as never) : prev))
      }
    },
    invalidate: () => {
      void queryClient.invalidateQueries({ queryKey: ['event'] })
    },
    ensureFresh: async () => {
      await queryClient.refetchQueries({ queryKey: ['event'], type: 'all' })
    },
  })
  registerDataRefresher(() => queryClient.invalidateQueries({ queryKey: ['event'] }))

  staffBootPromise = hydratePairedDevice()
    .catch(() => undefined)
    .then(() => {
      if (isSupabaseConfigured) {
        startSessionListener()
        void syncSupportSession().catch(() => undefined)
        startConsoleSessionListener()
      }
    })

  return staffBootPromise
}

// Mulai hidrasi segera begitu modul staf selesai diunduh
void ensureStaffBootstrapped().catch(() => undefined)

export default function StaffAppRoot() {
  const [ready, setReady] = useState(false)

  useEffect(() => {
    let alive = true
    void ensureStaffBootstrapped()
      .catch(() => undefined)
      .then(() => {
        if (alive) setReady(true)
      })
    return () => {
      alive = false
    }
  }, [])

  return (
    <>
      <NeroLoadingOverlay visible={!ready} label="Menyiapkan ruang kerja" />
      {ready && (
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
              {isSupabaseConfigured && <ConnectionPill />}
            </FullScreenProvider>
          </ToastProvider>
        </QueryClientProvider>
      )}
    </>
  )
}
