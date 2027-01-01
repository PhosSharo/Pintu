/**
 * Pembungkus mandiri untuk Couple Portal (`/bride/:slug` & `<slug>.nero.com`)
 * yang memulai listener sesi Supabase Auth & menyediakan `ToastProvider` tanpa
 * mengunduh bundel aplikasi staf/admin (`StaffAppRoot` / `LoginGate`).
 */
import { useEffect } from 'react'
import { ToastProvider } from '../../components/ui'
import { isSupabaseConfigured } from '../../lib/supabase'
import { startSessionListener } from '../../lib/session'
import CouplePortalGate, { type CouplePortalGateProps } from './CouplePortalGate'

export default function CouplePortalEntry(props: CouplePortalGateProps) {
  useEffect(() => {
    if (isSupabaseConfigured) {
      startSessionListener()
    }
  }, [])

  if (!isSupabaseConfigured) {
    return (
      <main className="flex min-h-[100dvh] w-full flex-col items-center justify-center bg-canvas px-6 py-10 text-ink">
        <div className="card animate-pop w-full max-w-md space-y-3 p-8 text-center">
          <p className="font-display pl-[0.22em] text-xs font-semibold tracking-[0.22em] text-primary-text">
            NERO
          </p>
          <h1 className="font-display text-2xl font-semibold text-ink">
            Portal Pengantin Belum Tersedia
          </h1>
          <p className="text-sm leading-relaxed text-mute">
            Layanan sedang dalam penyiapan konfigurasi. Silakan coba kembali beberapa saat lagi
            atau hubungi penyelenggara acara Anda.
          </p>
        </div>
      </main>
    )
  }

  return (
    <ToastProvider>
      <CouplePortalGate {...props} />
    </ToastProvider>
  )
}
