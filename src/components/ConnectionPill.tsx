/**
 * Penanda koneksi yang tenang di atas bar bawah / safe-area.
 *
 * - Saat perangkat benar-benar luring (`network === 'offline'`), penanda langsung
 *   tampil tanpa menunggu agar petugas tahu editan sedang dijeda.
 * - Saat jaringan masih ada tetapi saluran Realtime sedang menyambung ulang,
 *   penanda menunggu `RECONNECT_DELAY_MS` (3 detik) agar goyangan sinyal sesaat
 *   di tenda tidak membuat layar berkedip.
 */
import { useEffect, useState } from 'react'
import { WifiOff } from 'lucide-react'
import { useConnection } from '../lib/connection'
import { matchPublicRoute } from '../lib/publicRoutes'
import { resolveCouplePortalRoute } from '../lib/coupleRouting'
import { useFullScreen } from './ui'

/** Tunggu 3 detik sebelum menampilkan status menyambung ulang. */
const RECONNECT_DELAY_MS = 3000

export default function ConnectionPill() {
  const connection = useConnection()
  const { isFullScreen } = useFullScreen()
  const isAlbumRoute = matchPublicRoute()?.kind === 'album'
  const isCouplePortal = resolveCouplePortalRoute().isCouplePortal

  const isOffline = connection.network === 'offline'
  const isReconnecting = !isOffline && connection.realtimeActive && connection.realtime !== 'subscribed'

  const [showReconnect, setShowReconnect] = useState(false)

  useEffect(() => {
    if (!isReconnecting) {
      setShowReconnect(false)
      return
    }
    const id = window.setTimeout(() => setShowReconnect(true), RECONNECT_DELAY_MS)
    return () => window.clearTimeout(id)
  }, [isReconnecting])

  // Rute publik /a/:slug punya tampilan gelap & antrean retry mandiri.
  if (isAlbumRoute) return null

  const visible = isOffline || showReconnect
  const bottomPos = isFullScreen
    ? 'bottom-[max(0.75rem,env(safe-area-inset-bottom))]'
    : isCouplePortal
      ? 'bottom-[calc(4.75rem+env(safe-area-inset-bottom))] md:bottom-[max(0.75rem,env(safe-area-inset-bottom))]'
      : 'bottom-[calc(4.75rem+env(safe-area-inset-bottom))] md:landscape:bottom-[max(0.75rem,env(safe-area-inset-bottom))] lg:bottom-[max(0.75rem,env(safe-area-inset-bottom))]'

  return (
    <div
      className={`no-print pointer-events-none fixed inset-x-0 z-[75] flex justify-center px-4 transition-opacity duration-200 ${bottomPos}`}
      style={{ opacity: visible ? 1 : 0 }}
      aria-hidden={!visible}
    >
      <p
        role="status"
        aria-live="polite"
        className={`inline-flex items-center gap-2 rounded-full border px-3.5 py-1.5 text-xs shadow-soft ${
          isOffline
            ? 'border-warn-text/20 bg-warn-bg font-bold text-warn-text'
            : 'border-line bg-surface font-semibold text-ink'
        }`}
      >
        {isOffline ? (
          <>
            <WifiOff size={14} className="shrink-0" aria-hidden />
            <span>Tidak ada koneksi — editan dijeda</span>
          </>
        ) : (
          <>
            <span className="h-1.5 w-1.5 shrink-0 animate-pulse rounded-full bg-warn-text" aria-hidden />
            <span>Menyambung ulang ke server acara…</span>
          </>
        )}
      </p>
    </div>
  )
}
