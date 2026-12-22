import { useEffect, useRef, useState } from 'react'
import { AlertTriangle, CheckCircle2, Crown, Undo2, X } from 'lucide-react'
import { Modal } from './ui'

export type ScanBanner =
  | {
      id: number
      kind: 'checked_in'
      guestId: string
      guestName: string
      tierName?: string
      isVip: boolean
      tableName?: string
      pax: number
      arrivalId?: string
    }
  | {
      id: number
      kind: 'partial'
      guestId: string
      guestName: string
      arrived: number
      invited: number
      remaining: number
    }
  | {
      id: number
      kind: 'complete'
      guestId: string
      guestName: string
      arrived: number
      invited: number
    }
  | {
      id: number
      kind: 'absent'
      guestId: string
      guestName: string
    }
  | {
      id: number
      kind: 'warning'
      message: string
    }

type Props = {
  open: boolean
  onClose: () => void
  onScan: (raw: string) => void
  feedback?: ScanBanner | null
  busy?: boolean
  onDismissFeedback?: () => void
  onEditGuest?: (guestId: string) => void
  onUndoArrival?: (arrivalId: string, guestName: string) => void | Promise<void>
  onCheckInRemaining?: (guestId: string, remaining: number) => void | Promise<void>
}

export default function CameraQrScanner({
  open,
  onClose,
  onScan,
  feedback,
  busy = false,
  onDismissFeedback,
  onEditGuest,
  onUndoArrival,
  onCheckInRemaining,
}: Props) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const lastDecodedRef = useRef<{ raw: string; at: number } | null>(null)
  const onScanRef = useRef(onScan)
  onScanRef.current = onScan
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!feedback) lastDecodedRef.current = null
  }, [feedback])

  useEffect(() => {
    if (!open) return
    lastDecodedRef.current = null
    setError(null)
    let stream: MediaStream | null = null
    let raf = 0
    let stopped = false

    const cleanup = () => {
      stopped = true
      cancelAnimationFrame(raf)
      stream?.getTracks().forEach((t) => t.stop())
      stream = null
      if (videoRef.current) videoRef.current.srcObject = null
    }

    const loop = async (detector: { detect: (src: ImageBitmapSource) => Promise<{ rawValue: string }[]> }) => {
      if (stopped) return
      const video = videoRef.current
      if (video && video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
        try {
          const codes = await detector.detect(video)
          const raw = codes[0]?.rawValue?.trim()
          if (raw) {
            const now = Date.now()
            const prev = lastDecodedRef.current
            if (!prev || prev.raw !== raw || now - prev.at >= 1200) {
              lastDecodedRef.current = { raw, at: now }
              onScanRef.current(raw)
            }
          }
        } catch {
          /* lewati frame */
        }
      }
      if (!stopped) {
        raf = requestAnimationFrame(() => void loop(detector))
      }
    }

    void (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' } },
          audio: false,
        })
        const video = videoRef.current
        if (!video || stopped) {
          cleanup()
          return
        }
        video.srcObject = stream
        await video.play()

        let detector: { detect: (src: ImageBitmapSource) => Promise<{ rawValue: string }[]> }
        if (typeof window !== 'undefined' && 'BarcodeDetector' in window) {
          const BarcodeDetectorCtor = (
            window as Window & {
              BarcodeDetector: new (opts: { formats: string[] }) => typeof detector
            }
          ).BarcodeDetector
          detector = new BarcodeDetectorCtor({ formats: ['qr_code'] })
        } else {
          const mod = await import('barcode-detector')
          detector = new mod.BarcodeDetector({ formats: ['qr_code'] })
        }
        if (!stopped) void loop(detector)
      } catch {
        setError('Kamera tidak dapat dibuka. Izinkan akses kamera lalu coba lagi.')
      }
    })()

    return cleanup
  }, [open])

  if (!open) return null

  return (
    <Modal onClose={onClose} title="Scan QR Tamu" wide>
      <div className="space-y-3">
        {error ? (
          <p className="rounded-xl border border-warn-text/30 bg-warn-bg px-3 py-2 text-sm text-warn-text">{error}</p>
        ) : (
          <p className="text-sm text-mute">
            Arahkan kamera ke Kartu QR tamu. Kehadiran tercatat otomatis dan kamera tetap terbuka untuk antrean
            berikutnya.
          </p>
        )}

        <div className="relative overflow-hidden rounded-2xl border border-line bg-black">
          <video ref={videoRef} className="max-h-[min(56vh,440px)] w-full object-cover" playsInline muted />

          {feedback && (
            <div className="absolute inset-x-2.5 bottom-2.5 z-10">
              <div
                role="status"
                aria-live="polite"
                className={`animate-pop flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-2.5 shadow-soft backdrop-blur-md ${
                  feedback.kind === 'checked_in'
                    ? 'border-primary-solid/50 bg-surface/95 text-ink'
                    : feedback.kind === 'complete'
                      ? 'border-line bg-surface/95 text-ink'
                      : 'border-warn-text/35 bg-warn-bg/95 text-warn-text'
                }`}
              >
                <div className="flex min-w-0 flex-1 items-center gap-2">
                  {feedback.kind === 'checked_in' ? (
                    <CheckCircle2 size={18} className="shrink-0 text-primary-solid" aria-hidden />
                  ) : (
                    <AlertTriangle size={18} className="shrink-0 text-warn-text" aria-hidden />
                  )}
                  <div className="min-w-0 flex-1">
                    {feedback.kind === 'checked_in' && (
                      <>
                        <p className="flex flex-wrap items-center gap-1.5 text-sm font-bold leading-snug text-ink">
                          <span className="truncate">{feedback.guestName}</span>
                          {feedback.isVip && (
                            <span className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-vip-bg px-1.5 py-px text-[10px] font-bold text-vip-text">
                              <Crown size={10} aria-hidden /> {feedback.tierName || 'VIP'}
                            </span>
                          )}
                        </p>
                        <p className="text-xs font-semibold text-primary-text">
                          Hadir · {feedback.pax} org
                          {feedback.tableName ? ` · Meja ${feedback.tableName}` : ''}
                        </p>
                      </>
                    )}
                    {feedback.kind === 'partial' && (
                      <p className="text-xs font-bold leading-snug">
                        Sudah hadir sebagian: {feedback.guestName} ({feedback.arrived}/{feedback.invited} org)
                      </p>
                    )}
                    {feedback.kind === 'complete' && (
                      <p className="text-xs font-bold leading-snug text-ink">
                        Sudah tercatat hadir: {feedback.guestName} ({feedback.arrived}/{feedback.invited} org)
                      </p>
                    )}
                    {feedback.kind === 'absent' && (
                      <p className="text-xs font-bold leading-snug">
                        {feedback.guestName} berstatus tidak hadir.
                      </p>
                    )}
                    {feedback.kind === 'warning' && (
                      <p className="text-xs font-bold leading-snug">{feedback.message}</p>
                    )}
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-1.5">
                  {feedback.kind === 'partial' && onCheckInRemaining && (
                    <button
                      type="button"
                      disabled={busy}
                      className="btn-primary !min-h-[36px] !px-2.5 text-xs"
                      onClick={() => void onCheckInRemaining(feedback.guestId, feedback.remaining)}
                    >
                      Catat sisa (+{feedback.remaining})
                    </button>
                  )}
                  {feedback.kind !== 'warning' && onEditGuest && (
                    <button
                      type="button"
                      className="btn-soft !min-h-[36px] !px-2.5 text-xs"
                      onClick={() => onEditGuest(feedback.guestId)}
                    >
                      Ubah
                    </button>
                  )}
                  {feedback.kind === 'checked_in' && feedback.arrivalId && onUndoArrival && (
                    <button
                      type="button"
                      disabled={busy}
                      className="btn-danger !min-h-[36px] !px-2.5 text-xs"
                      onClick={() => void onUndoArrival(feedback.arrivalId!, feedback.guestName)}
                    >
                      <Undo2 size={13} aria-hidden /> Batalkan
                    </button>
                  )}
                  {onDismissFeedback && (
                    <button
                      type="button"
                      aria-label="Tutup notifikasi scan"
                      className="flex h-8 w-8 items-center justify-center rounded-lg text-mute hover:bg-subtle hover:text-ink"
                      onClick={onDismissFeedback}
                    >
                      <X size={15} aria-hidden />
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>

        <button type="button" className="btn-ghost w-full" onClick={onClose}>
          <X size={16} aria-hidden /> Tutup
        </button>
      </div>
    </Modal>
  )
}