import { useEffect, useRef, useState } from 'react'
import { AlertTriangle, Check, Loader2, Pause, RefreshCw, SwitchCamera, X } from 'lucide-react'

/** Batas frekuensi dekode QR kamera untuk menjaga suhu & kelancaran tablet Android kelas menengah (~10 fps). */
export const QR_SCAN_MAX_FPS = 10
export const QR_DECODE_INTERVAL_MS = Math.round(1000 / QR_SCAN_MAX_FPS)

export type CameraStatus = 'idle' | 'starting' | 'active' | 'paused' | 'error'

export type ScanBanner =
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
      checkedInAt?: string | null
      statusLabel?: string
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

export interface DockPill {
  id: number
  tone: 'success' | 'warn' | 'neutral'
  text: string
}

type Props = {
  onClose: () => void
  onScan: (raw: string) => void
  onStatusChange?: (status: CameraStatus) => void
  /** Jeda kamera & lepas MediaStream ketika modal terbuka atau tampilan pemindai tidak aktif. */
  paused?: boolean
  pill?: DockPill | null
  pulse?: 'none' | 'success' | 'warn'
}

/**
 * Inline Camera Dock non-blocking di kolom kiri Pintu.
 * Hanya dimount saat toggle `Scan QR` aktif; membatasi dekode ke ~10 fps dan
 * melepas seluruh MediaStream tracks seketika saat dijeda (modal terbuka / tab
 * latar belakang), ditutup, pindah tab, atau unmount.
 */
export default function CameraQrScanner({
  onClose,
  onScan,
  onStatusChange,
  paused = false,
  pill = null,
  pulse = 'none',
}: Props) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const lastDecodedRef = useRef<{ raw: string; at: number } | null>(null)
  const onScanRef = useRef(onScan)
  const onStatusRef = useRef(onStatusChange)
  onScanRef.current = onScan
  onStatusRef.current = onStatusChange

  const [status, setStatus] = useState<'starting' | 'active' | 'paused' | 'error'>(
    paused ? 'paused' : 'starting',
  )
  const [error, setError] = useState<string | null>(null)
  const [cameraIds, setCameraIds] = useState<string[]>([])
  const [cameraIdx, setCameraIdx] = useState(0)
  const [retrySeq, setRetrySeq] = useState(0)
  const [isPageVisible, setIsPageVisible] = useState<boolean>(() =>
    typeof document === 'undefined' ? true : document.visibilityState === 'visible',
  )

  const activeDeviceId = cameraIds.length > 1 ? cameraIds[cameraIdx % cameraIds.length] : undefined
  const effectivelyPaused = paused || !isPageVisible

  useEffect(() => {
    if (typeof document === 'undefined') return
    const onVisChange = () => setIsPageVisible(document.visibilityState === 'visible')
    document.addEventListener('visibilitychange', onVisChange)
    return () => document.removeEventListener('visibilitychange', onVisChange)
  }, [])

  useEffect(() => {
    if (!pill) lastDecodedRef.current = null
  }, [pill])

  useEffect(() => {
    if (effectivelyPaused) {
      lastDecodedRef.current = null
      setStatus('paused')
      onStatusRef.current?.('paused')
      if (videoRef.current) videoRef.current.srcObject = null
      return
    }

    let stream: MediaStream | null = null
    let timer: ReturnType<typeof globalThis.setTimeout> | null = null
    let stopped = false

    const setPhase = (next: 'starting' | 'active' | 'paused' | 'error') => {
      if (stopped) return
      setStatus(next)
      onStatusRef.current?.(next)
    }

    const releaseStream = () => {
      stopped = true
      if (timer !== null) {
        globalThis.clearTimeout(timer)
        timer = null
      }
      stream?.getTracks().forEach((t) => t.stop())
      stream = null
      if (videoRef.current) videoRef.current.srcObject = null
    }

    lastDecodedRef.current = null
    setError(null)
    setPhase('starting')

    const loop = async (detector: { detect: (src: ImageBitmapSource) => Promise<{ rawValue: string }[]> }) => {
      if (stopped) return
      const startedAt = typeof performance !== 'undefined' ? performance.now() : Date.now()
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
          /* lewati frame yang gagal didekode */
        }
      }
      if (!stopped) {
        const nowPerf = typeof performance !== 'undefined' ? performance.now() : Date.now()
        const waitMs = Math.max(0, QR_DECODE_INTERVAL_MS - (nowPerf - startedAt))
        timer = globalThis.setTimeout(() => {
          timer = null
          void loop(detector)
        }, waitMs)
      }
    }

    void (async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia) {
          throw new Error('no-media')
        }
        const videoConstraint: MediaTrackConstraints = activeDeviceId
          ? {
              deviceId: { exact: activeDeviceId },
              width: { ideal: 1280 },
              height: { ideal: 720 },
              frameRate: { ideal: 15, max: 20 },
            }
          : {
              facingMode: { ideal: 'environment' },
              width: { ideal: 1280 },
              height: { ideal: 720 },
              frameRate: { ideal: 15, max: 20 },
            }

        stream = await navigator.mediaDevices.getUserMedia({
          video: videoConstraint,
          audio: false,
        })
        const video = videoRef.current
        if (!video || stopped) {
          releaseStream()
          return
        }
        video.srcObject = stream
        await video.play()
        if (stopped) {
          releaseStream()
          return
        }

        // Deteksi jumlah kamera setelah izin diberikan agar tombol ganti kamera
        // hanya muncul bila perangkat punya lebih dari satu kamera.
        if (navigator.mediaDevices.enumerateDevices) {
          try {
            const devices = await navigator.mediaDevices.enumerateDevices()
            if (!stopped) {
              const ids = devices
                .filter((d) => d.kind === 'videoinput' && Boolean(d.deviceId))
                .map((d) => d.deviceId)
              if (ids.length > 1) {
                const currentTrackId = stream.getVideoTracks()[0]?.getSettings().deviceId
                setCameraIds((prev) => {
                  const same = prev.length === ids.length && prev.every((v, i) => v === ids[i])
                  return same ? prev : ids
                })
                if (!activeDeviceId && currentTrackId) {
                  const foundIdx = ids.indexOf(currentTrackId)
                  if (foundIdx >= 0) setCameraIdx(foundIdx)
                }
              }
            }
          } catch {
            /* abaikan jika enumerasi perangkat tidak didukung */
          }
        }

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
        if (stopped) {
          releaseStream()
          return
        }
        setPhase('active')
        void loop(detector)
      } catch {
        if (!stopped) {
          setError('Kamera tidak dapat dibuka. Izinkan akses kamera lalu coba lagi.')
          setPhase('error')
        }
      }
    })()

    return () => {
      releaseStream()
      onStatusRef.current?.('idle')
    }
  }, [activeDeviceId, retrySeq, effectivelyPaused])

  const frameAccent =
    pulse === 'success'
      ? 'border-primary-solid ring-2 ring-primary-solid/50'
      : pulse === 'warn'
        ? 'border-warn-text ring-2 ring-warn-text/40'
        : 'border-line'

  const reticleTone =
    pulse === 'success'
      ? 'border-primary-bg'
      : pulse === 'warn'
        ? 'border-warn-bg'
        : 'border-white/75'

  return (
    <div
      className={`dock-in relative h-[184px] w-full shrink-0 overflow-hidden rounded-xl border bg-[#0E1310] shadow-soft transition-[border-color,box-shadow] duration-150 sm:h-[192px] ${frameAccent}`}
      aria-label="Kamera scan QR"
    >
      {status === 'paused' ? (
        <div className="flex h-full flex-col items-center justify-center gap-2 bg-[#0E1310] px-4 text-center text-white/85">
          <Pause size={20} className="shrink-0 opacity-80" aria-hidden />
          <p className="text-xs font-semibold">Kamera dijeda sementara</p>
          <button
            type="button"
            className="btn-ghost !min-h-[34px] !px-3 text-xs text-white/80 hover:bg-white/10 hover:text-white"
            onClick={onClose}
          >
            Tutup
          </button>
        </div>
      ) : status === 'error' ? (
        <div className="flex h-full flex-col items-center justify-center gap-2.5 bg-warn-bg px-4 text-center text-warn-text">
          <AlertTriangle size={22} className="shrink-0" aria-hidden />
          <p className="max-w-xs text-xs font-semibold leading-snug">{error}</p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              className="btn-soft !min-h-[36px] !px-3 text-xs"
              onClick={() => setRetrySeq((n) => n + 1)}
            >
              <RefreshCw size={14} aria-hidden /> Coba lagi
            </button>
            <button type="button" className="btn-ghost !min-h-[36px] !px-3 text-xs" onClick={onClose}>
              Tutup
            </button>
          </div>
        </div>
      ) : (
        <>
          <video ref={videoRef} className="h-full w-full object-cover" playsInline muted autoPlay />

          {/* Panduan sudut minimal di tengah viewfinder */}
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center" aria-hidden>
            <div className="relative h-28 w-28 sm:h-32 sm:w-32">
              <span
                className={`absolute left-0 top-0 h-4 w-4 rounded-tl-md border-l-2 border-t-2 transition-colors duration-150 ${reticleTone}`}
              />
              <span
                className={`absolute right-0 top-0 h-4 w-4 rounded-tr-md border-r-2 border-t-2 transition-colors duration-150 ${reticleTone}`}
              />
              <span
                className={`absolute bottom-0 left-0 h-4 w-4 rounded-bl-md border-b-2 border-l-2 transition-colors duration-150 ${reticleTone}`}
              />
              <span
                className={`absolute bottom-0 right-0 h-4 w-4 rounded-br-md border-b-2 border-r-2 transition-colors duration-150 ${reticleTone}`}
              />
            </div>
          </div>

          {/* Bilah sudut atas kontras tinggi (solid, tanpa backdrop-blur): status + ganti kamera (>1) + tutup */}
          <div className="pointer-events-none absolute inset-x-2 top-2 flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-[#0E1310]/85 px-2.5 py-1 text-[11px] font-semibold text-white">
              {status === 'starting' ? (
                <>
                  <Loader2 size={12} className="animate-spin" aria-hidden /> Menyiapkan kamera…
                </>
              ) : (
                <>
                  <span className="h-2 w-2 rounded-full bg-[#4ADE80]" aria-hidden /> Arahkan ke QR tamu
                </>
              )}
            </span>

            <div className="pointer-events-auto flex items-center gap-1">
              {cameraIds.length > 1 && (
                <button
                  type="button"
                  onClick={() => setCameraIdx((i) => (i + 1) % cameraIds.length)}
                  aria-label="Ganti kamera"
                  title="Ganti kamera"
                  className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#0E1310]/85 text-white transition-[transform,background-color] duration-150 hover:bg-[#0E1310] active:scale-[0.97]"
                >
                  <SwitchCamera size={15} aria-hidden />
                </button>
              )}
              <button
                type="button"
                onClick={onClose}
                aria-label="Tutup kamera"
                title="Tutup kamera"
                className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#0E1310]/85 text-white transition-[transform,background-color] duration-150 hover:bg-[#0E1310] active:scale-[0.97]"
              >
                <X size={16} aria-hidden />
              </button>
            </div>
          </div>

          {/* Pil tipis non-blocking di tepi bawah viewfinder (~2 dtk) */}
          <div
            className={`pointer-events-none absolute inset-x-2.5 bottom-2 flex justify-center transition-[opacity,transform] duration-150 ${
              pill ? 'translate-y-0 opacity-100' : 'translate-y-1.5 opacity-0'
            }`}
            role="status"
            aria-live="polite"
            aria-hidden={!pill}
          >
            {pill && (
              <span
                className={`inline-flex max-w-full items-center gap-1.5 truncate rounded-full px-3 py-1 text-xs font-bold shadow-soft ${
                  pill.tone === 'success'
                    ? 'bg-primary-solid text-white'
                    : pill.tone === 'warn'
                      ? 'border border-warn-text/30 bg-warn-bg text-warn-text'
                      : 'border border-line bg-surface text-ink'
                }`}
              >
                {pill.tone === 'success' && <Check size={13} className="shrink-0" aria-hidden />}
                {pill.tone === 'warn' && <AlertTriangle size={13} className="shrink-0" aria-hidden />}
                <span className="truncate">{pill.text}</span>
              </span>
            )}
          </div>
        </>
      )}
    </div>
  )
}