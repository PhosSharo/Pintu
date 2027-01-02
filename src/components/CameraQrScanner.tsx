import { useCallback, useEffect, useRef, useState } from 'react'
import {
  AlertTriangle,
  CheckCircle2,
  Flashlight,
  FlashlightOff,
  FlipHorizontal2,
  Loader2,
  Pause,
  RefreshCw,
  SunDim,
  SwitchCamera,
  Volume2,
  VolumeX,
} from 'lucide-react'
import {
  BALLROOM_EXPOSURE_EV,
  SCAN_ROI_RATIO,
  buildContinuousFocusConstraints,
  computeCenterRoiRect,
  computeClampedExposure,
  resolveActiveCameraLabel,
  supportsExposureCompensation,
  type CameraBadgeLabel,
  type ExposureRange,
  type ExtendedCameraCapabilities,
  type ExtendedCameraConstraintSet,
} from '../lib/cameraOptics'
import type { CameraFacing } from '../lib/scanMode'

/** Batas frekuensi dekode QR kamera untuk menjaga suhu & kelancaran tablet Android kelas menengah (~10 fps). */
export const QR_SCAN_MAX_FPS = 10
export const QR_DECODE_INTERVAL_MS = Math.round(1000 / QR_SCAN_MAX_FPS)

export type CameraStatus = 'idle' | 'starting' | 'active' | 'paused' | 'error'
export type ScanPulseTone = 'none' | 'success' | 'duplicate' | 'error'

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

type QrDetectorLike = {
  detect: (src: ImageBitmapSource) => Promise<{ rawValue: string }[]>
}

type NativeBarcodeDetectorCtor = {
  new (opts: { formats: string[] }): QrDetectorLike
  getSupportedFormats?: () => Promise<readonly string[]>
}

type Props = {
  onScan: (raw: string) => void
  onStatusChange?: (status: CameraStatus) => void
  /** Jeda kamera & lepas MediaStream ketika modal terbuka atau tab latar belakang. */
  paused?: boolean
  facing: CameraFacing
  onFlipCamera: () => void
  mirrored: boolean
  onToggleMirror: () => void
  autoCheckIn: boolean
  onToggleAutoCheckIn: () => void
  antiGlare: boolean
  onToggleAntiGlare: () => void
  muted: boolean
  onToggleMuted: () => void
  pulse?: ScanPulseTone
  pulseKey?: number
  /** Petunjuk tenang di bagian bawah viewfinder. */
  cueText?: string
  /** Aksi alternatif cepat saat kamera tidak tersedia / izin ditolak. */
  onManualFallback?: () => void
}

const FRONT_LABEL_RE = /\b(front|user|facetime|depan|selfie)\b/i
const BACK_LABEL_RE = /\b(back|rear|environment|belakang|wide|ultra)\b/i

function pickDeviceIdForFacing(
  devices: MediaDeviceInfo[],
  facing: CameraFacing,
  currentId?: string,
): string | undefined {
  const videoDevices = devices.filter((d) => d.kind === 'videoinput' && Boolean(d.deviceId))
  if (videoDevices.length <= 1) return undefined

  const re = facing === 'user' ? FRONT_LABEL_RE : BACK_LABEL_RE
  const byLabel = videoDevices.find((d) => re.test(d.label))
  if (byLabel && byLabel.deviceId !== currentId) return byLabel.deviceId

  // Jika label belum terisi atau webcam desktop tanpa arah depan/belakang, pilih kamera lain.
  const alternate = videoDevices.find((d) => d.deviceId !== currentId)
  return alternate?.deviceId
}

/**
 * Mengutamakan `BarcodeDetector` bawaan peramban (akselerasi perangkat keras) sebelum
 * memuat fallback JS/WASM `barcode-detector`.
 */
async function createQrDetector(): Promise<QrDetectorLike> {
  if (typeof window !== 'undefined' && 'BarcodeDetector' in window) {
    const NativeCtor = (
      window as Window & { BarcodeDetector?: NativeBarcodeDetectorCtor }
    ).BarcodeDetector
    if (NativeCtor) {
      try {
        const supported =
          typeof NativeCtor.getSupportedFormats === 'function'
            ? await NativeCtor.getSupportedFormats()
            : ['qr_code']
        if (supported.includes('qr_code')) {
          return new NativeCtor({ formats: ['qr_code'] })
        }
      } catch {
        /* lanjut ke fallback JS/WASM jika implementasi native menolak */
      }
    }
  }
  const mod = await import('barcode-detector')
  return new mod.BarcodeDetector({ formats: ['qr_code'] })
}

/**
 * Viewfinder Kamera QR Hangat (Warm Stream) untuk Mode Scan penuh-layar.
 *
 * - Menjaga stream tetap hidup terus-menerus antar pindai (nol jeda inisialisasi ulang).
 * - Memotong frame dekode ke ROI tengah (~65%) dan membatasi ke ~10 fps agar dekode
 *   lebih cepat & tablet tetap dingin.
 * - Menerapkan `focusMode: 'continuous'` (+ `pointsOfInterest` tengah) dan eksposur
 *   Anti-Silau ballroom (`-1.0 EV`) secara capability-gated via `track.getCapabilities()`.
 * - Menurunkan label kamera jujur dari `track.getSettings().facingMode` / label perangkat.
 * - Melepas seluruh `MediaStreamTrack` (`track.stop()`) saat dijeda, tab tersembunyi,
 *   ganti kamera, atau keluar dari Mode Scan.
 */
export default function CameraQrScanner({
  onScan,
  onStatusChange,
  paused = false,
  facing,
  onFlipCamera,
  mirrored,
  onToggleMirror,
  autoCheckIn,
  onToggleAutoCheckIn,
  antiGlare,
  onToggleAntiGlare,
  muted,
  onToggleMuted,
  pulse = 'none',
  pulseKey = 0,
  cueText = 'Arahkan QR Undangan ke Kamera',
  onManualFallback,
}: Props) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const roiCanvasRef = useRef<HTMLCanvasElement | null>(null)
  const trackRef = useRef<MediaStreamTrack | null>(null)
  const exposureRangeRef = useRef<ExposureRange | null>(null)
  const devicesRef = useRef<MediaDeviceInfo[]>([])
  const preferredDeviceIdRef = useRef<string | undefined>(undefined)
  const antiGlareRef = useRef(antiGlare)
  const onScanRef = useRef(onScan)
  const onStatusRef = useRef(onStatusChange)
  antiGlareRef.current = antiGlare
  onScanRef.current = onScan
  onStatusRef.current = onStatusChange

  const [status, setStatus] = useState<'starting' | 'active' | 'paused' | 'error'>(
    paused ? 'paused' : 'starting',
  )
  const [error, setError] = useState<string | null>(null)
  const [cameraCount, setCameraCount] = useState(0)
  const [cameraBadge, setCameraBadge] = useState<CameraBadgeLabel>('Kamera')
  const [isCoarsePointer, setIsCoarsePointer] = useState(false)
  const [torchSupported, setTorchSupported] = useState(false)
  const [torchOn, setTorchOn] = useState(false)
  const [exposureSupported, setExposureSupported] = useState(false)
  const [retrySeq, setRetrySeq] = useState(0)
  const [flipSeq, setFlipSeq] = useState(0)
  const [isPageVisible, setIsPageVisible] = useState<boolean>(() =>
    typeof document === 'undefined' ? true : document.visibilityState === 'visible',
  )

  const effectivelyPaused = paused || !isPageVisible

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return
    const mql = window.matchMedia('(pointer: coarse)')
    setIsCoarsePointer(mql.matches)
    const onChange = (e: MediaQueryListEvent) => setIsCoarsePointer(e.matches)
    mql.addEventListener('change', onChange)
    return () => mql.removeEventListener('change', onChange)
  }, [])

  useEffect(() => {
    if (typeof document === 'undefined') return
    const onVisChange = () => setIsPageVisible(document.visibilityState === 'visible')
    document.addEventListener('visibilitychange', onVisChange)
    return () => document.removeEventListener('visibilitychange', onVisChange)
  }, [])

  const applyExposureSetting = useCallback(async (enabled: boolean) => {
    const track = trackRef.current
    const range = exposureRangeRef.current
    if (!track || !range) return
    const targetEv = computeClampedExposure(range, enabled ? BALLROOM_EXPOSURE_EV : 0)
    try {
      await track.applyConstraints({
        advanced: [{ exposureCompensation: targetEv } as ExtendedCameraConstraintSet],
      })
    } catch {
      /* abaikan bila driver menolak penyesuaian eksposur secara dinamis */
    }
  }, [])

  useEffect(() => {
    if (status !== 'active' || !exposureSupported) return
    void applyExposureSetting(antiGlare)
  }, [antiGlare, exposureSupported, status, applyExposureSetting])

  const handleFlip = useCallback(() => {
    const nextFacing: CameraFacing = facing === 'environment' ? 'user' : 'environment'
    const currentDeviceId = trackRef.current?.getSettings?.().deviceId
    preferredDeviceIdRef.current = pickDeviceIdForFacing(
      devicesRef.current,
      nextFacing,
      currentDeviceId,
    )
    setFlipSeq((n) => n + 1)
    onFlipCamera()
  }, [facing, onFlipCamera])

  const handleToggleTorch = useCallback(async () => {
    const track = trackRef.current
    if (!track || !torchSupported) return
    const next = !torchOn
    setTorchOn(next)
    try {
      await track.applyConstraints({
        advanced: [{ torch: next } as ExtendedCameraConstraintSet],
      })
    } catch {
      setTorchOn(!next)
    }
  }, [torchOn, torchSupported])

  useEffect(() => {
    if (effectivelyPaused) {
      setTorchOn(false)
      setTorchSupported(false)
      setExposureSupported(false)
      exposureRangeRef.current = null
      trackRef.current = null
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
      if (trackRef.current) {
        try {
          const caps =
            typeof trackRef.current.getCapabilities === 'function'
              ? (trackRef.current.getCapabilities() as ExtendedCameraCapabilities)
              : null
          if (caps?.torch) {
            void trackRef.current
              .applyConstraints({ advanced: [{ torch: false } as ExtendedCameraConstraintSet] })
              .catch(() => undefined)
          }
        } catch {
          /* abaikan saat mematikan senter */
        }
        trackRef.current = null
      }
      exposureRangeRef.current = null
      stream?.getTracks().forEach((t) => t.stop())
      stream = null
      if (videoRef.current) videoRef.current.srcObject = null
    }

    setError(null)
    setTorchOn(false)
    setTorchSupported(false)
    setExposureSupported(false)
    setCameraBadge('Kamera')
    setPhase('starting')

    const decodeCenterRoi = async (
      detector: QrDetectorLike,
      video: HTMLVideoElement,
    ): Promise<{ rawValue: string }[]> => {
      const roi = computeCenterRoiRect(video.videoWidth, video.videoHeight, SCAN_ROI_RATIO)
      if (!roi || typeof document === 'undefined') {
        return detector.detect(video)
      }
      let canvas = roiCanvasRef.current
      if (!canvas) {
        canvas = document.createElement('canvas')
        roiCanvasRef.current = canvas
      }
      if (canvas.width !== roi.dw || canvas.height !== roi.dh) {
        canvas.width = roi.dw
        canvas.height = roi.dh
      }
      const ctx = canvas.getContext('2d', { alpha: false, willReadFrequently: true })
      if (!ctx) {
        return detector.detect(video)
      }
      ctx.drawImage(video, roi.sx, roi.sy, roi.sw, roi.sh, 0, 0, roi.dw, roi.dh)
      return detector.detect(canvas)
    }

    const loop = async (detector: QrDetectorLike) => {
      if (stopped) return
      const startedAt = typeof performance !== 'undefined' ? performance.now() : Date.now()
      const video = videoRef.current
      if (video && video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
        try {
          const codes = await decodeCenterRoi(detector, video)
          const raw = codes[0]?.rawValue?.trim()
          if (raw) {
            onScanRef.current(raw)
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

    const openMediaStream = async (): Promise<MediaStream> => {
      const base = {
        width: { ideal: 1280 },
        height: { ideal: 720 },
        frameRate: { ideal: 20, max: 30 },
      }
      const preferredId = preferredDeviceIdRef.current
      const attempts: MediaTrackConstraints[] = []

      if (preferredId) {
        attempts.push({ ...base, deviceId: { exact: preferredId } })
      }
      attempts.push({ ...base, facingMode: { exact: facing } })
      attempts.push({ ...base, facingMode: { ideal: facing } })
      attempts.push(base)

      let lastErr: unknown = null
      for (const videoConstraint of attempts) {
        try {
          return await navigator.mediaDevices.getUserMedia({
            video: videoConstraint,
            audio: false,
          })
        } catch (err) {
          lastErr = err
          const name = err instanceof DOMException ? err.name : ''
          if (name === 'NotAllowedError' || name === 'SecurityError') {
            throw err
          }
        }
      }
      throw lastErr ?? new Error('camera-unavailable')
    }

    const applyOpticsCapabilities = async (track: MediaStreamTrack) => {
      if (typeof track.getCapabilities !== 'function') return
      let caps: ExtendedCameraCapabilities | null = null
      try {
        caps = track.getCapabilities() as ExtendedCameraCapabilities
      } catch {
        caps = null
      }
      if (!caps || stopped) return

      setTorchSupported(Boolean(caps.torch))

      // 1. Kunci fokus kontinu & titik tengah (bila didukung lensa)
      const { combined, focusOnly } = buildContinuousFocusConstraints(caps)
      if (combined) {
        try {
          await track.applyConstraints({ advanced: [combined] })
        } catch {
          if (focusOnly && !stopped) {
            try {
              await track.applyConstraints({ advanced: [focusOnly] })
            } catch {
              /* abaikan bila driver tidak menerima constraint fokus */
            }
          }
        }
      }

      // 2. Mode eksposur ballroom Anti-Silau (-1.0 EV, capability-gated)
      if (!stopped && supportsExposureCompensation(caps)) {
        const range = caps.exposureCompensation
        exposureRangeRef.current = range
        setExposureSupported(true)
        const targetEv = computeClampedExposure(
          range,
          antiGlareRef.current ? BALLROOM_EXPOSURE_EV : 0,
        )
        try {
          await track.applyConstraints({
            advanced: [{ exposureCompensation: targetEv } as ExtendedCameraConstraintSet],
          })
        } catch {
          /* abaikan bila eksposur gagal diterapkan di awal */
        }
      } else if (!stopped) {
        exposureRangeRef.current = null
        setExposureSupported(false)
      }
    }

    void (async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia) {
          throw new Error('no-media')
        }

        const nextStream = await openMediaStream()
        if (stopped) {
          nextStream.getTracks().forEach((t) => t.stop())
          return
        }
        stream = nextStream
        preferredDeviceIdRef.current = undefined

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

        const videoTrack = stream.getVideoTracks()[0] ?? null
        trackRef.current = videoTrack
        const initialSettings =
          videoTrack && typeof videoTrack.getSettings === 'function'
            ? videoTrack.getSettings()
            : null

        setCameraBadge(
          resolveActiveCameraLabel({
            settings: initialSettings,
            trackLabel: videoTrack?.label,
            devices: devicesRef.current,
          }),
        )

        if (videoTrack) {
          void applyOpticsCapabilities(videoTrack)
        }

        if (navigator.mediaDevices.enumerateDevices) {
          try {
            const devices = await navigator.mediaDevices.enumerateDevices()
            if (!stopped) {
              const videoInputs = devices.filter(
                (d) => d.kind === 'videoinput' && Boolean(d.deviceId),
              )
              devicesRef.current = videoInputs
              setCameraCount(videoInputs.length)
              setCameraBadge(
                resolveActiveCameraLabel({
                  settings: initialSettings,
                  trackLabel: videoTrack?.label,
                  devices: videoInputs,
                }),
              )
            }
          } catch {
            /* abaikan jika enumerasi perangkat tidak didukung */
          }
        }

        const detector = await createQrDetector()
        if (stopped) {
          releaseStream()
          return
        }
        setPhase('active')
        void loop(detector)
      } catch (err) {
        if (!stopped) {
          const name = err instanceof DOMException ? err.name : ''
          setError(
            name === 'NotAllowedError' || name === 'SecurityError'
              ? 'Izin kamera ditolak. Aktifkan izin kamera pada peramban lalu coba lagi.'
              : 'Kamera tidak dapat dibuka. Pastikan tidak dipakai aplikasi lain lalu coba lagi.',
          )
          setPhase('error')
        }
      }
    })()

    return () => {
      releaseStream()
      onStatusRef.current?.('idle')
    }
  }, [facing, flipSeq, retrySeq, effectivelyPaused])

  const canFlipCamera = cameraCount > 1 || isCoarsePointer

  const reticleTone =
    pulse === 'success'
      ? 'border-[#8AD0AE]'
      : pulse === 'duplicate'
        ? 'border-[#F2BA68]'
        : pulse === 'error'
          ? 'border-[#F89696]'
          : 'border-white/80'

  const pulseBorderClass =
    pulse === 'success'
      ? 'border-[#64B98F]'
      : pulse === 'duplicate'
        ? 'border-[#F2BA68]'
        : pulse === 'error'
          ? 'border-[#F89696]'
          : ''

  return (
    <div
      className="relative h-full w-full overflow-hidden rounded-2xl border border-line bg-[#0D1310] shadow-soft select-none"
      aria-label="Kamera scan QR"
    >
      {status === 'paused' ? (
        <div className="flex h-full flex-col items-center justify-center gap-3 bg-[#0D1310] px-6 text-center text-[#F2EFE9]">
          <span className="flex h-12 w-12 items-center justify-center rounded-full border border-white/15 bg-white/5">
            <Pause size={22} className="opacity-85" aria-hidden />
          </span>
          <p className="font-display text-lg font-semibold">Kamera dijeda sementara</p>
          <p className="max-w-xs text-xs text-[#A3ADA7]">
            Kamera otomatis menyala kembali begitu dialog ditutup.
          </p>
        </div>
      ) : status === 'error' ? (
        <div className="flex h-full flex-col items-center justify-center gap-3.5 bg-[#161B18] px-6 text-center text-[#F2EFE9]">
          <span className="flex h-12 w-12 items-center justify-center rounded-full bg-warn-bg text-warn-text">
            <AlertTriangle size={22} aria-hidden />
          </span>
          <div className="max-w-sm space-y-1">
            <p className="font-display text-lg font-semibold">Kamera belum tersambung</p>
            <p className="text-sm leading-relaxed text-[#A3ADA7]">{error}</p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
            <button
              type="button"
              className="btn-primary !min-h-[44px] !px-4 text-sm"
              onClick={() => setRetrySeq((n) => n + 1)}
            >
              <RefreshCw size={16} aria-hidden /> Coba lagi
            </button>
            {onManualFallback && (
              <button
                type="button"
                className="btn-soft !min-h-[44px] !px-4 text-sm"
                onClick={onManualFallback}
              >
                Cari Manual
              </button>
            )}
          </div>
        </div>
      ) : (
        <>
          <video
            ref={videoRef}
            className={`h-full w-full object-cover ${mirrored ? '-scale-x-100' : ''}`}
            playsInline
            muted
            autoPlay
          />

          {/* Vignette lembut di tepi atas/bawah agar kontrol & petunjuk selalu kontras tinggi */}
          <div
            aria-hidden
            className="pointer-events-none absolute inset-x-0 top-0 h-20"
            style={{
              background:
                'linear-gradient(180deg, rgba(11,17,14,0.58) 0%, rgba(11,17,14,0) 100%)',
            }}
          />
          <div
            aria-hidden
            className="pointer-events-none absolute inset-x-0 bottom-0 h-20"
            style={{
              background:
                'linear-gradient(0deg, rgba(11,17,14,0.62) 0%, rgba(11,17,14,0) 100%)',
            }}
          />

          {/* Reticle sudut presisi selaras area ROI tengah ~65% */}
          <div
            className="pointer-events-none absolute inset-0 flex items-center justify-center"
            aria-hidden
          >
            <div className="relative aspect-square w-[min(56%,248px)] landscape:w-[min(48%,268px)]">
              <span
                className={`absolute left-0 top-0 h-7 w-7 rounded-tl-xl border-l-[3px] border-t-[3px] transition-colors duration-150 ${reticleTone}`}
              />
              <span
                className={`absolute right-0 top-0 h-7 w-7 rounded-tr-xl border-r-[3px] border-t-[3px] transition-colors duration-150 ${reticleTone}`}
              />
              <span
                className={`absolute bottom-0 left-0 h-7 w-7 rounded-bl-xl border-b-[3px] border-l-[3px] transition-colors duration-150 ${reticleTone}`}
              />
              <span
                className={`absolute bottom-0 right-0 h-7 w-7 rounded-br-xl border-b-[3px] border-r-[3px] transition-colors duration-150 ${reticleTone}`}
              />
            </div>
          </div>

          {/* Cincin denyut tepi komposit GPU (hanya opacity & transform) saat scan terbaca */}
          {pulse !== 'none' && pulseKey > 0 && (
            <div
              key={`${pulse}-${pulseKey}`}
              aria-hidden
              className={`scan-pulse-ring pointer-events-none absolute inset-0 rounded-2xl border-[4px] ${pulseBorderClass}`}
            />
          )}

          {/* Bilah melayang atas: badge kamera akurat kiri + dok kontrol petugas kanan */}
          <div className="pointer-events-none absolute inset-x-3 top-3 flex items-start justify-between gap-2">
            <span className="inline-flex min-h-[36px] items-center gap-2 rounded-full border border-white/14 bg-[#0D1410]/84 px-3 py-1 text-xs font-semibold text-[#F2EFE9]">
              {status === 'starting' ? (
                <>
                  <Loader2 size={13} className="animate-spin text-[#8AD0AE]" aria-hidden />
                  <span>Menyiapkan kamera…</span>
                </>
              ) : (
                <>
                  <span className="h-2 w-2 shrink-0 rounded-full bg-[#64B98F]" aria-hidden />
                  <span>{cameraBadge}</span>
                </>
              )}
            </span>

            {/* Kontrol petugas: melayang bersih, ukuran seragam, kontras aktif/nonaktif tegas */}
            <div
              role="toolbar"
              aria-label="Kontrol kamera dan pemindaian"
              className="pointer-events-auto flex items-center gap-1 rounded-full border border-white/15 bg-[#0D1410]/86 p-1 text-[#F2EFE9]"
            >
              <button
                type="button"
                aria-pressed={autoCheckIn}
                aria-label={
                  autoCheckIn
                    ? 'Auto Check-In aktif — ketuk untuk beralih ke konfirmasi manual'
                    : 'Auto Check-In mati — ketuk untuk aktifkan check-in otomatis'
                }
                title={
                  autoCheckIn
                    ? 'Auto Check-In aktif — tamu langsung tercatat hadir saat QR terbaca'
                    : 'Auto Check-In mati — konfirmasi jumlah orang sebelum mencatat hadir'
                }
                onClick={onToggleAutoCheckIn}
                className={`tap inline-flex h-9 items-center gap-1.5 rounded-full px-3 text-xs font-semibold transition-[transform,background-color,color] duration-150 active:scale-[0.96] ${
                  autoCheckIn
                    ? 'bg-primary-solid text-white'
                    : 'bg-white/5 text-[#C6CFC9] hover:bg-white/12 hover:text-white'
                }`}
              >
                <CheckCircle2 size={14} aria-hidden />
                <span>Auto</span>
              </button>

              {exposureSupported && (
                <button
                  type="button"
                  aria-pressed={antiGlare}
                  aria-label={
                    antiGlare
                      ? 'Mode Anti-Silau ballroom aktif (-1.0 EV) — ketuk untuk eksposur normal'
                      : 'Mode Anti-Silau ballroom mati — ketuk untuk turunkan eksposur (-1.0 EV)'
                  }
                  title={
                    antiGlare
                      ? 'Anti-Silau aktif (-1.0 EV) — meredam silau layar ponsel tamu di ballroom redup'
                      : 'Anti-Silau mati — ketuk untuk meredam silau layar ponsel tamu (-1.0 EV)'
                  }
                  onClick={onToggleAntiGlare}
                  className={`tap inline-flex h-9 items-center gap-1.5 rounded-full px-2.5 text-xs font-semibold transition-[transform,background-color,color] duration-150 active:scale-[0.96] ${
                    antiGlare
                      ? 'bg-[#214233] text-[#9BE2BE] ring-1 ring-[#64B98F]/45'
                      : 'bg-white/5 text-[#C6CFC9] hover:bg-white/12 hover:text-white'
                  }`}
                >
                  <SunDim size={16} aria-hidden />
                  <span className="hidden sm:inline">Anti-Silau</span>
                </button>
              )}

              <button
                type="button"
                aria-pressed={!muted}
                aria-label={
                  muted
                    ? 'Audio notifikasi bisu — ketuk untuk menyalakan lonceng scan'
                    : 'Audio notifikasi aktif — ketuk untuk membisukan lonceng scan'
                }
                title={
                  muted
                    ? 'Audio mati — ketuk untuk menyalakan lonceng notifikasi scan'
                    : 'Audio aktif — ketuk untuk membisukan lonceng notifikasi scan'
                }
                onClick={onToggleMuted}
                className={`tap flex h-9 w-9 items-center justify-center rounded-full transition-[transform,background-color,color] duration-150 active:scale-[0.95] ${
                  muted
                    ? 'bg-white/5 text-[#8F9B94] hover:bg-white/12 hover:text-white'
                    : 'bg-white/16 text-white hover:bg-white/22'
                }`}
              >
                {muted ? <VolumeX size={16} aria-hidden /> : <Volume2 size={16} aria-hidden />}
              </button>

              <button
                type="button"
                aria-pressed={mirrored}
                aria-label={
                  mirrored
                    ? 'Tampilan cermin aktif — ketuk untuk tampilan normal'
                    : 'Tampilan cermin mati — ketuk untuk mengaktifkan cermin'
                }
                title={
                  mirrored
                    ? 'Cermin aktif — cocok saat kamera menghadap tamu (ketuk untuk normal)'
                    : 'Cermin mati — ketuk untuk membalik pratinjau secara horizontal'
                }
                onClick={onToggleMirror}
                className={`tap flex h-9 w-9 items-center justify-center rounded-full transition-[transform,background-color,color] duration-150 active:scale-[0.95] ${
                  mirrored
                    ? 'bg-white/22 text-white ring-1 ring-white/25'
                    : 'bg-white/5 text-[#C6CFC9] hover:bg-white/12 hover:text-white'
                }`}
              >
                <FlipHorizontal2 size={16} aria-hidden />
              </button>

              {canFlipCamera && (
                <button
                  type="button"
                  aria-label="Ganti kamera depan atau belakang"
                  title="Ganti kamera — beralih antara kamera depan dan kamera belakang"
                  onClick={handleFlip}
                  className="tap flex h-9 w-9 items-center justify-center rounded-full bg-white/5 text-[#F2EFE9] transition-[transform,background-color,color] duration-150 hover:bg-white/15 active:scale-[0.95]"
                >
                  <SwitchCamera size={16} aria-hidden />
                </button>
              )}

              {torchSupported && (
                <button
                  type="button"
                  aria-pressed={torchOn}
                  aria-label={
                    torchOn
                      ? 'Lampu flash menyala — ketuk untuk mematikan flash kamera'
                      : 'Lampu flash mati — ketuk untuk menyalakan flash kamera'
                  }
                  title={
                    torchOn
                      ? 'Flash menyala — ketuk untuk mematikan lampu kamera'
                      : 'Flash mati — ketuk untuk menyalakan lampu bantu di area gelap'
                  }
                  onClick={() => void handleToggleTorch()}
                  className={`tap flex h-9 w-9 items-center justify-center rounded-full transition-[transform,background-color,color] duration-150 active:scale-[0.95] ${
                    torchOn
                      ? 'bg-[#F2BA68] text-[#1F1D1B]'
                      : 'bg-white/5 text-[#C6CFC9] hover:bg-white/12 hover:text-white'
                  }`}
                >
                  {torchOn ? (
                    <Flashlight size={16} aria-hidden />
                  ) : (
                    <FlashlightOff size={16} aria-hidden />
                  )}
                </button>
              )}
            </div>
          </div>

          {/* Petunjuk tenang tunggal di bagian bawah viewfinder */}
          {status === 'active' && (
            <div className="pointer-events-none absolute inset-x-3 bottom-3 flex justify-center">
              <span className="inline-flex max-w-full items-center gap-2 rounded-full border border-white/14 bg-[#0D1410]/84 px-4 py-1.5 text-xs font-semibold text-[#F2EFE9] sm:text-sm">
                <span className="truncate">{cueText}</span>
              </span>
            </div>
          )}
        </>
      )}
    </div>
  )
}
