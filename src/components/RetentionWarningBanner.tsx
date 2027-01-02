/**
 * Banner Peringatan Masa Tenggang Retensi Media (Panel Admin & Portal Pengantin).
 *
 * Muncul otomatis saat acara aktif (bukan demo dan medianya belum dihapus)
 * memasuki rentang `retentionWarningDays` sebelum `expiresAt` (atau sudah lewat
 * tanggal berakhir namun masih menunggu pembersihan media).
 */
import { AlertTriangle, Camera, FileSpreadsheet } from 'lucide-react'
import type { EventRecord, MediaRetentionPolicy } from '../data/types'
import { evaluateRetentionBanner } from '../lib/mediaRetention'

export interface RetentionWarningBannerProps {
  event: EventRecord | null | undefined
  policy: MediaRetentionPolicy | null | undefined
  audience: 'admin' | 'couple'
  onOpenGuests?: () => void
  onOpenAlbum?: () => void
  className?: string
}

export default function RetentionWarningBanner({
  event,
  policy,
  audience,
  onOpenGuests,
  onOpenAlbum,
  className = '',
}: RetentionWarningBannerProps) {
  const evalResult = evaluateRetentionBanner(event, policy)
  if (!evalResult.show) return null

  const isExpired = evalResult.isExpired
  const toneBox = isExpired
    ? 'border-absent-text/30 bg-absent-bg/80 text-absent-text'
    : 'border-warn-text/30 bg-warn-bg/85 text-warn-text'
  const badgeTone = isExpired
    ? 'bg-absent-text/15 text-absent-text'
    : 'bg-warn-text/15 text-warn-text'

  const headline = isExpired
    ? `Masa aktif penyimpanan media berakhir pada ${evalResult.formattedExpiresAt}`
    : `Masa aktif penyimpanan media berakhir pada ${evalResult.formattedExpiresAt}`

  const countdownLabel = isExpired
    ? 'Lewat Masa Aktif'
    : evalResult.daysRemaining === 1
      ? 'Sisa 1 hari'
      : `Sisa ${evalResult.daysRemaining} hari`

  const guidance =
    audience === 'couple'
      ? 'Segera unduh seluruh foto dari Galeri Pengunjung dan ekspor Daftar Tamu Anda sebelum media acara dihapus permanen dan acara diarsipkan.'
      : 'Segera unduh foto Album Acara dan ekspor Daftar Tamu (Excel/CSV) sebelum media acara dihapus permanen. Hubungi tim NERO jika perlu memperpanjang masa aktif.'

  return (
    <section
      role="status"
      aria-live="polite"
      className={`no-print rounded-2xl border px-4 py-3.5 shadow-soft ${toneBox} ${className}`}
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex min-w-0 items-start gap-3">
          <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-surface/75">
            <AlertTriangle size={18} aria-hidden />
          </span>
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-sm font-bold leading-snug">{headline}</p>
              <span
                className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-bold tabular-nums ${badgeTone}`}
              >
                {countdownLabel}
              </span>
            </div>
            <p className="text-xs leading-relaxed opacity-90">{guidance}</p>
          </div>
        </div>

        {(onOpenAlbum || onOpenGuests) && (
          <div className="flex shrink-0 flex-wrap items-center gap-1.5 sm:pl-2">
            {onOpenAlbum && (
              <button
                type="button"
                onClick={onOpenAlbum}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-line bg-surface px-3 text-xs font-bold text-ink transition-colors hover:bg-subtle"
              >
                <Camera size={14} aria-hidden />
                <span>{audience === 'couple' ? 'Unduh Galeri Foto' : 'Buka Album'}</span>
              </button>
            )}
            {onOpenGuests && (
              <button
                type="button"
                onClick={onOpenGuests}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-line bg-surface px-3 text-xs font-bold text-ink transition-colors hover:bg-subtle"
              >
                <FileSpreadsheet size={14} aria-hidden />
                <span>Ekspor Daftar Tamu</span>
              </button>
            )}
          </div>
        )}
      </div>
    </section>
  )
}
