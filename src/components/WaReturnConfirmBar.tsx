/**
 * Bilah mengambang non-blokir untuk konfirmasi pengiriman WhatsApp manual (`wa.me`).
 *
 * - Muncul halus di bawah tengah/kanan (`z-40`) saat operator kembali setelah membuka WhatsApp.
 * - Tidak pernah menghalangi gulir halaman; mendukung tombol `Ya, Terkirim`, `Belum`, `×`, & `Escape`.
 * - Menggunakan token tema NERO (Terang & Gelap), tanpa `backdrop-filter: blur()` & tanpa `transition: all`.
 */
import { useEffect } from 'react'
import { Check, Loader2, X } from 'lucide-react'
import type { PendingWaConfirm } from '../lib/waManualConfirm'

export interface WaReturnConfirmBarProps {
  pending: PendingWaConfirm | null
  busy?: boolean
  onConfirm: (guestId: string, guestName: string) => void
  onDismiss: () => void
}

export default function WaReturnConfirmBar({
  pending,
  busy = false,
  onConfirm,
  onDismiss,
}: WaReturnConfirmBarProps) {
  useEffect(() => {
    if (!pending) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) {
        onDismiss()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [busy, onDismiss, pending])

  if (!pending) return null

  return (
    <div
      role="region"
      aria-live="polite"
      aria-label="Konfirmasi pengiriman WhatsApp"
      className="no-print floor-pop-up pointer-events-auto fixed bottom-[max(1.25rem,env(safe-area-inset-bottom))] left-1/2 z-40 w-[min(calc(100vw-2rem),31rem)] -translate-x-1/2 sm:left-auto sm:right-6 sm:translate-x-0"
    >
      <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-2xl border border-line bg-surface px-4 py-3 shadow-island sm:flex-nowrap">
        <p className="min-w-0 flex-1 text-xs leading-snug text-mute sm:text-[13px]">
          Sudah kirim undangan WA ke{' '}
          <strong className="font-semibold text-ink">{pending.guestName}</strong>?
        </p>

        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            disabled={busy}
            onClick={() => onConfirm(pending.guestId, pending.guestName)}
            className="btn-primary !h-8 !min-h-[32px] !rounded-lg !px-3 text-xs font-semibold"
          >
            {busy ? (
              <Loader2 size={13} className="animate-spin" aria-hidden />
            ) : (
              <Check size={13} strokeWidth={2.4} aria-hidden />
            )}
            <span>Ya, Terkirim</span>
          </button>

          <button
            type="button"
            disabled={busy}
            onClick={onDismiss}
            className="inline-flex h-8 min-h-[32px] items-center rounded-lg px-2.5 text-xs font-semibold text-mute transition-[background-color,color,transform] duration-150 hover:bg-subtle hover:text-ink active:scale-[0.97] disabled:opacity-50"
          >
            Belum
          </button>

          <button
            type="button"
            disabled={busy}
            onClick={onDismiss}
            aria-label="Tutup konfirmasi WhatsApp"
            title="Tutup (Esc)"
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-mute transition-[background-color,color,transform] duration-150 hover:bg-subtle hover:text-ink active:scale-[0.96] disabled:opacity-50"
          >
            <X size={14} aria-hidden />
          </button>
        </div>
      </div>
    </div>
  )
}
