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

  return (
    <ToastProvider>
      <CouplePortalGate {...props} />
    </ToastProvider>
  )
}
