/**
 * Lembar Info Acara ringkas (mobile) untuk Album Acara (`/a/:slug`).
 *
 * Menampilkan judul acara lengkap, tanggal, status/hitung mundur reveal,
 * sisa kuota tamu, dan aksi `Unduh ZIP` lengkap dengan pagar memori 30 foto
 * untuk peramban ponsel (Safari iOS).
 */
import { useEffect } from 'react'
import { AlertTriangle, Archive, Calendar, Clock, Download, Loader2, Lock, User, X } from 'lucide-react'

export const MOBILE_ZIP_PHOTO_LIMIT = 30

export interface ZipProgressBannerState {
  phase: 'collecting' | 'downloading' | 'packing'
  completed: number
  total: number
  failed: number
}

export interface AlbumInfoSheetProps {
  open: boolean
  eventTitle: string
  monogram: string
  eventDateLabel: string
  participantName: string
  totalPhotos: number
  participantCount: number
  usedCount: number
  maxPhotos: number
  remaining: number
  isRevealed: boolean
  guestCanViewAll: boolean
  countdownHeadline: string
  revealScheduleLabel: string | null
  downloadableCount: number
  zipProgress: ZipProgressBannerState | null
  mobileZipWarningOpen: boolean
  onTriggerMobileZip: () => void
  onConfirmMobileCappedZip: () => void
  onDismissMobileZipWarning: () => void
  onCancelZip: () => void
  onClose: () => void
}

export default function AlbumInfoSheet({
  open,
  eventTitle,
  monogram,
  eventDateLabel,
  participantName,
  totalPhotos,
  participantCount,
  usedCount,
  maxPhotos,
  remaining,
  isRevealed,
  guestCanViewAll,
  countdownHeadline,
  revealScheduleLabel,
  downloadableCount,
  zipProgress,
  mobileZipWarningOpen,
  onTriggerMobileZip,
  onConfirmMobileCappedZip,
  onDismissMobileZipWarning,
  onCancelZip,
  onClose,
}: AlbumInfoSheetProps) {
  useEffect(() => {
    if (!open) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        onClose()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose, open])

  if (!open) return null

  const progressRatio = maxPhotos > 0 ? Math.min(1, usedCount / maxPhotos) : 0
  const isQuotaFull = remaining <= 0
  const isZipBusy = zipProgress !== null
  const zipRatio =
    zipProgress && zipProgress.total > 0
      ? Math.min(1, zipProgress.completed / zipProgress.total)
      : 0

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center md:hidden"
      role="dialog"
      aria-modal="true"
      aria-labelledby="album-info-sheet-title"
    >
      <button
        type="button"
        aria-label="Tutup info acara"
        onClick={onClose}
        className="album-sheet-backdrop absolute inset-0 bg-ink/45"
      />

      <div
        className="album-sheet-panel relative z-10 max-h-[85dvh] w-full overflow-y-auto rounded-t-2xl border-t border-line bg-surface shadow-soft"
        style={{ paddingBottom: 'max(1.25rem, env(safe-area-inset-bottom))' }}
      >
        <div className="flex justify-center pt-2.5" aria-hidden>
          <span className="h-1 w-9 rounded-full bg-line" />
        </div>

        {/* Identitas acara lengkap */}
        <div className="flex items-start justify-between gap-3 px-5 pb-4 pt-3">
          <div className="flex min-w-0 items-start gap-3">
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-primary-bg font-display text-sm font-semibold text-primary-text">
              {monogram}
            </span>
            <div className="min-w-0">
              <h2
                id="album-info-sheet-title"
                className="font-display text-xl font-medium leading-snug text-ink [overflow-wrap:anywhere]"
              >
                {eventTitle}
              </h2>
              {eventDateLabel && (
                <p className="mt-1 inline-flex items-center gap-1.5 text-xs text-mute">
                  <Calendar size={12} className="shrink-0 text-primary-text" aria-hidden />
                  <span>{eventDateLabel}</span>
                </p>
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup"
            className="album-press flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-line bg-canvas text-mute transition-[transform,background-color,color] duration-150 hover:bg-subtle hover:text-ink"
          >
            <X size={17} aria-hidden />
          </button>
        </div>

        <div className="space-y-3 px-5">
          {/* Status reveal & jumlah foto */}
          <div className="rounded-xl border border-line bg-canvas p-3.5">
            <div className="flex items-start gap-2.5">
              <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary-bg text-primary-text">
                {isRevealed ? <Clock size={15} aria-hidden /> : <Lock size={15} aria-hidden />}
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-xs font-bold text-ink">
                  {isRevealed
                    ? guestCanViewAll
                      ? 'Galeri bersama sudah terbuka'
                      : 'Galeri pribadi penyelenggara'
                    : countdownHeadline}
                </p>
                <p className="mt-0.5 text-xs tabular-nums text-mute">
                  {totalPhotos} foto dari {participantCount} tamu
                  {!isRevealed && revealScheduleLabel ? ` · ${revealScheduleLabel}` : ''}
                </p>
              </div>
            </div>
          </div>

          {/* Identitas tamu & meteran kuota */}
          <div className="rounded-xl border border-line bg-canvas p-3.5">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="inline-flex min-w-0 items-center gap-1.5 font-semibold text-ink">
                <User size={13} className="shrink-0 text-primary-text" aria-hidden />
                <span className="truncate">{participantName}</span>
              </span>
              <span className="shrink-0 font-semibold tabular-nums text-mute">
                {usedCount}/{maxPhotos} foto
              </span>
            </div>
            <div className="mt-2.5 h-1.5 overflow-hidden rounded-full bg-subtle">
              <div
                className={`album-progress-fill h-full w-full rounded-full ${
                  isQuotaFull ? 'bg-warn-text' : 'bg-primary-solid'
                }`}
                style={{ transform: `scaleX(${Math.max(0.02, progressRatio)})` }}
              />
            </div>
            <p className="mt-1.5 text-[11px] tabular-nums text-mute">
              {isQuotaFull
                ? 'Roll kamu sudah penuh. Hapus foto di Rollmu jika ingin mengganti.'
                : `Sisa ${remaining} dari ${maxPhotos} foto untuk dibagikan`}
            </p>
          </div>

          {/* Unduh ZIP dengan pagar memori 30 foto di ponsel */}
          {downloadableCount > 0 && (
            <div className="rounded-xl border border-line bg-canvas p-3.5">
              {zipProgress ? (
                <div role="status" aria-live="polite" className="space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex min-w-0 items-center gap-2 text-xs font-semibold tabular-nums text-ink">
                      <Loader2
                        size={14}
                        className="shrink-0 animate-spin text-primary-text"
                        aria-hidden
                      />
                      <span className="truncate">
                        {zipProgress.phase === 'collecting'
                          ? 'Menyiapkan daftar foto…'
                          : zipProgress.phase === 'packing'
                            ? `Menyusun ZIP (${zipProgress.total} foto)…`
                            : `Mengunduh ${zipProgress.completed}/${zipProgress.total} foto…`}
                      </span>
                    </span>
                    <button
                      type="button"
                      onClick={onCancelZip}
                      className="album-press rounded-lg border border-line bg-surface px-2.5 py-1 text-xs font-semibold text-ink"
                    >
                      Batal
                    </button>
                  </div>
                  <div className="h-1.5 overflow-hidden rounded-full bg-subtle">
                    <div
                      className="album-progress-fill h-full w-full rounded-full bg-primary-solid"
                      style={{
                        transform: `scaleX(${
                          zipProgress.phase === 'collecting' ? 0.1 : Math.max(0.08, zipRatio)
                        })`,
                      }}
                    />
                  </div>
                </div>
              ) : mobileZipWarningOpen ? (
                <div className="space-y-2.5">
                  <div className="flex items-start gap-2">
                    <AlertTriangle
                      size={16}
                      className="mt-0.5 shrink-0 text-warn-text"
                      aria-hidden
                    />
                    <div className="min-w-0 text-xs">
                      <p className="font-bold text-ink">
                        Album memiliki {downloadableCount} foto
                      </p>
                      <p className="mt-1 leading-relaxed text-mute">
                        Mengunduh lebih dari {MOBILE_ZIP_PHOTO_LIMIT} foto sekaligus sebagai ZIP di
                        ponsel bisa kehabisan memori. Gunakan unduh satuan di foto, buka di laptop
                        untuk ZIP penuh, atau unduh {MOBILE_ZIP_PHOTO_LIMIT} foto terbaru.
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={onConfirmMobileCappedZip}
                      className="album-press inline-flex min-h-[40px] flex-1 items-center justify-center gap-1.5 rounded-xl bg-primary-solid px-3 text-xs font-semibold text-white"
                    >
                      <Download size={14} aria-hidden />
                      Unduh {MOBILE_ZIP_PHOTO_LIMIT} terbaru
                    </button>
                    <button
                      type="button"
                      onClick={onDismissMobileZipWarning}
                      className="album-press inline-flex min-h-[40px] items-center justify-center rounded-xl border border-line bg-surface px-3.5 text-xs font-semibold text-ink"
                    >
                      Batal
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  disabled={isZipBusy}
                  onClick={onTriggerMobileZip}
                  className="album-press flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-line bg-surface px-4 text-sm font-semibold text-ink transition-[transform,background-color,opacity] duration-150 hover:bg-subtle disabled:opacity-45"
                >
                  <Archive size={16} className="text-primary-text" aria-hidden />
                  <span>
                    Unduh ZIP ({downloadableCount} foto)
                  </span>
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
