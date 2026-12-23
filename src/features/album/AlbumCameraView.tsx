/**
 * Jendela bidik kamera analog (disposable camera) layar penuh untuk Album Acara.
 *
 * - Mengalirkan kamera langsung lewat `getUserMedia` dengan filter CSS 60fps
 *   dari `ALBUM_FILM_PRESETS`.
 * - Melepaskan seluruh MediaStream tracks secara instan saat ditutup, unmount,
 *   berpindah tab (`visibilitychange`), `pagehide`, atau ganti lensa depan/belakang
 *   sehingga lampu indikator kamera tidak pernah tertinggal menyala.
 * - Jika izin kamera ditolak atau tidak tersedia, langsung menawarkan pemicu
 *   kamera bawaan (`capture="environment"`) dan pemilih galeri tanpa jalan buntu.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import {
  Camera,
  Image as ImageIcon,
  Loader2,
  RefreshCw,
  SwitchCamera,
  X,
} from 'lucide-react'
import { ALBUM_FILM_PRESETS, getAlbumFilmPreset } from './imagePipeline'
import type { AlbumFilterId } from './types'
import type { CaptureVideoFrameResult } from './useAlbumUploadQueue'

type CameraPhase = 'starting' | 'active' | 'fallback'
type FacingMode = 'environment' | 'user'

export interface AlbumCameraViewProps {
  open: boolean
  selectedFilter: AlbumFilterId
  onSelectFilter: (filterId: AlbumFilterId) => void
  remainingSlots: number
  maxPhotosPerGuest: number
  activeUploadCount: number
  recentThumbUrl: string | null
  onCaptureVideoFrame: (
    video: HTMLVideoElement,
    filterId: AlbumFilterId,
  ) => Promise<CaptureVideoFrameResult>
  onPickFiles: (files: FileList, filterId: AlbumFilterId) => void
  /** Tutup bidik langsung dan buka kamera bawaan perangkat (kualitas lebih tajam). */
  onOpenNativeCapture?: () => void
  onClose: () => void
}

function describeCameraError(err: unknown): string {
  const name =
    err && typeof err === 'object' && 'name' in err
      ? String((err as { name?: unknown }).name ?? '')
      : ''

  if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
    return 'Izin kamera belum diberikan. Kamu tetap bisa mengambil foto lewat kamera bawaan ponsel atau memilih dari galeri.'
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return 'Kamera tidak terdeteksi di perangkat ini. Pilih foto dari galeri atau gunakan kamera bawaan.'
  }
  if (name === 'NotReadableError' || name === 'TrackStartError') {
    return 'Kamera sedang dipakai aplikasi lain. Tutup aplikasi tersebut atau gunakan kamera bawaan.'
  }
  return 'Pratinjau kamera langsung tidak tersedia di peramban ini. Gunakan kamera bawaan ponsel atau pilih dari galeri.'
}

export default function AlbumCameraView({
  open,
  selectedFilter,
  onSelectFilter,
  remainingSlots,
  maxPhotosPerGuest,
  activeUploadCount,
  recentThumbUrl,
  onCaptureVideoFrame,
  onPickFiles,
  onOpenNativeCapture,
  onClose,
}: AlbumCameraViewProps) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const nativeCameraInputRef = useRef<HTMLInputElement>(null)
  const galleryInputRef = useRef<HTMLInputElement>(null)
  const flashTimerRef = useRef<number | null>(null)
  const noticeTimerRef = useRef<number | null>(null)
  const sessionSeqRef = useRef(0)

  const [facingMode, setFacingMode] = useState<FacingMode>('environment')
  const [phase, setPhase] = useState<CameraPhase>('starting')
  const [fallbackMessage, setFallbackMessage] = useState<string | null>(null)
  const [isCapturing, setIsCapturing] = useState(false)
  const [flashActive, setFlashActive] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [retrySeq, setRetrySeq] = useState(0)
  const [pageVisible, setPageVisible] = useState(() =>
    typeof document === 'undefined' ? true : document.visibilityState !== 'hidden',
  )

  const stopTracks = useCallback(() => {
    const active = streamRef.current
    streamRef.current = null
    if (active) {
      for (const track of active.getTracks()) {
        try {
          track.stop()
        } catch {
          // Abaikan galat pembersihan track
        }
      }
    }
    const video = videoRef.current
    if (video) {
      try {
        video.pause()
      } catch {
        // Abaikan jika belum pernah play
      }
      video.srcObject = null
    }
  }, [])

  const showTransientNotice = useCallback((message: string) => {
    setNotice(message)
    if (noticeTimerRef.current !== null) window.clearTimeout(noticeTimerRef.current)
    noticeTimerRef.current = window.setTimeout(() => {
      setNotice(null)
    }, 2400)
  }, [])

  const triggerShutterFlash = useCallback(() => {
    setFlashActive(true)
    if (flashTimerRef.current !== null) window.clearTimeout(flashTimerRef.current)
    flashTimerRef.current = window.setTimeout(() => {
      setFlashActive(false)
    }, 180)
  }, [])

  const handleClose = useCallback(() => {
    sessionSeqRef.current += 1
    stopTracks()
    onClose()
  }, [onClose, stopTracks])

  // Pantau visibilitychange & pagehide agar kamera selalu mati saat pengguna pindah aplikasi.
  useEffect(() => {
    if (!open) return

    const onVisibility = () => {
      const visible = document.visibilityState !== 'hidden'
      setPageVisible(visible)
      if (!visible) {
        sessionSeqRef.current += 1
        stopTracks()
      }
    }
    const onPageHide = () => {
      sessionSeqRef.current += 1
      stopTracks()
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        handleClose()
      }
    }

    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('pagehide', onPageHide)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('pagehide', onPageHide)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [handleClose, open, stopTracks])

  // Bersihkan timer saat unmount.
  useEffect(() => {
    return () => {
      if (flashTimerRef.current !== null) window.clearTimeout(flashTimerRef.current)
      if (noticeTimerRef.current !== null) window.clearTimeout(noticeTimerRef.current)
      stopTracks()
    }
  }, [stopTracks])

  // Buka/tutup MediaStream sesuai status open, facingMode, dan visibilitas halaman.
  useEffect(() => {
    if (!open || !pageVisible) {
      stopTracks()
      return
    }

    const mySeq = ++sessionSeqRef.current
    let cancelled = false

    const isStale = () => cancelled || sessionSeqRef.current !== mySeq

    stopTracks()
    setPhase('starting')
    setFallbackMessage(null)

    const startCamera = async () => {
      if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
        if (!isStale()) {
          setFallbackMessage(
            'Peramban ini tidak mendukung kamera langsung. Kamu tetap bisa memotret lewat kamera bawaan atau galeri.',
          )
          setPhase('fallback')
        }
        return
      }

      const acquireStream = async (): Promise<MediaStream> => {
        try {
          return await navigator.mediaDevices.getUserMedia({
            video: {
              facingMode: { ideal: facingMode },
              width: { ideal: 1920 },
              height: { ideal: 1080 },
            },
            audio: false,
          })
        } catch (err) {
          const name =
            err && typeof err === 'object' && 'name' in err
              ? String((err as { name?: unknown }).name ?? '')
              : ''
          if (name === 'OverconstrainedError' || name === 'ConstraintNotSatisfiedError') {
            return navigator.mediaDevices.getUserMedia({
              video: { facingMode: { ideal: facingMode } },
              audio: false,
            })
          }
          throw err
        }
      }

      try {
        const stream = await acquireStream()
        if (isStale()) {
          for (const track of stream.getTracks()) track.stop()
          return
        }

        const video = videoRef.current
        if (!video) {
          for (const track of stream.getTracks()) track.stop()
          return
        }

        streamRef.current = stream
        const primaryTrack = stream.getVideoTracks()[0]
        if (primaryTrack) {
          primaryTrack.onended = () => {
            if (!isStale()) {
              stopTracks()
              setFallbackMessage('Sesi kamera terputus. Aktifkan kembali atau gunakan kamera bawaan.')
              setPhase('fallback')
            }
          }
        }

        video.srcObject = stream
        await video.play()
        if (isStale()) {
          stopTracks()
          return
        }

        setPhase('active')
      } catch (err) {
        stopTracks()
        if (!isStale()) {
          setFallbackMessage(describeCameraError(err))
          setPhase('fallback')
        }
      }
    }

    void startCamera()

    return () => {
      cancelled = true
      stopTracks()
    }
  }, [facingMode, open, pageVisible, retrySeq, stopTracks])

  const handleShutter = async () => {
    if (remainingSlots <= 0) {
      showTransientNotice('Roll kamu sudah penuh.')
      return
    }
    if (isCapturing || phase !== 'active') return
    const video = videoRef.current
    if (!video) return

    setIsCapturing(true)
    triggerShutterFlash()
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      try {
        navigator.vibrate(10)
      } catch {
        // Abaikan jika perangkat tidak mengizinkan getar
      }
    }

    try {
      const result = await onCaptureVideoFrame(video, selectedFilter)
      if (!result.ok) {
        showTransientNotice(result.message)
      }
    } finally {
      setIsCapturing(false)
    }
  }

  const handleFileInputChange = (files: FileList | null, inputEl: HTMLInputElement | null) => {
    if (files && files.length > 0) {
      onPickFiles(files, selectedFilter)
    }
    if (inputEl) inputEl.value = ''
  }

  const handleOpenNativeCapture = () => {
    sessionSeqRef.current += 1
    stopTracks()
    onOpenNativeCapture?.()
  }

  if (!open) return null

  const activePreset = getAlbumFilmPreset(selectedFilter)
  const isQuotaFull = remainingSlots <= 0
  const isFrontCamera = facingMode === 'user'

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Kamera Album Acara"
      className="album-viewfinder-enter fixed inset-0 z-[90] flex flex-col bg-[#0C0B0A] text-[#F5F0E8] select-none"
    >
      {/* Input tersembunyi untuk fallback kamera bawaan & pemilih galeri cepat */}
      <input
        ref={nativeCameraInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="sr-only"
        disabled={isQuotaFull}
        onChange={(e) => handleFileInputChange(e.target.files, nativeCameraInputRef.current)}
      />
      <input
        ref={galleryInputRef}
        type="file"
        accept="image/*"
        multiple
        className="sr-only"
        disabled={isQuotaFull}
        onChange={(e) => handleFileInputChange(e.target.files, galleryInputRef.current)}
      />

      {/* ======================== BILAH ATAS ======================== */}
      <header className="relative z-20 flex shrink-0 items-center justify-between gap-3 px-4 pb-3 pt-[max(0.75rem,env(safe-area-inset-top))]">
        <button
          type="button"
          onClick={handleClose}
          aria-label="Tutup kamera"
          title="Tutup kamera"
          className="album-press flex h-11 w-11 items-center justify-center rounded-full border border-[rgba(245,240,232,0.14)] bg-[#191715]/85 text-[#F5F0E8] transition-[transform,background-color] duration-150 hover:bg-[#26221F]"
        >
          <X size={20} aria-hidden />
        </button>

        <div
          className={`inline-flex items-center gap-2 rounded-full border px-3.5 py-1.5 text-xs font-semibold tabular-nums ${
            isQuotaFull
              ? 'border-[#E06D5E]/40 bg-[#2F1916]/90 text-[#F4B4AA]'
              : 'border-[#D8A866]/35 bg-[#1B1712]/90 text-[#E8C58E]'
          }`}
          role="status"
          aria-live="polite"
        >
          <span
            className={`h-1.5 w-1.5 rounded-full ${
              isQuotaFull ? 'bg-[#E06D5E]' : 'bg-[#D8A866]'
            }`}
            aria-hidden
          />
          <span>
            {isQuotaFull
              ? `Roll penuh (${maxPhotosPerGuest}/${maxPhotosPerGuest})`
              : `Sisa ${remainingSlots} foto`}
          </span>
        </div>

        <button
          type="button"
          onClick={() => setFacingMode((prev) => (prev === 'environment' ? 'user' : 'environment'))}
          disabled={phase === 'fallback'}
          aria-label={isFrontCamera ? 'Beralih ke kamera belakang' : 'Beralih ke kamera depan'}
          title="Putar kamera"
          className="album-press flex h-11 w-11 items-center justify-center rounded-full border border-[rgba(245,240,232,0.14)] bg-[#191715]/85 text-[#F5F0E8] transition-[transform,background-color,opacity] duration-150 hover:bg-[#26221F] disabled:opacity-35"
        >
          <SwitchCamera size={19} aria-hidden />
        </button>
      </header>

      {/* ======================== AREA VIEWFINDER ======================== */}
      <div className="relative mx-2 min-h-0 flex-1 overflow-hidden rounded-2xl border border-[rgba(245,240,232,0.1)] bg-[#141210] sm:mx-auto sm:w-full sm:max-w-lg">
        {/* Video tetap ter-mount agar ref selalu siap saat pengguna mencoba ulang kamera */}
        <video
          ref={videoRef}
          playsInline
          muted
          autoPlay
          className={`h-full w-full object-cover ${isFrontCamera ? '-scale-x-100' : ''} ${
            phase === 'fallback' ? 'hidden' : ''
          }`}
          style={{
            filter: activePreset.cssFilter === 'none' ? undefined : activePreset.cssFilter,
          }}
        />

        {/* Tanda pembidik sudut optik analog */}
        {phase === 'active' && (
          <div className="pointer-events-none absolute inset-4" aria-hidden>
            <span className="absolute left-0 top-0 h-5 w-5 border-l border-t border-[rgba(245,240,232,0.34)]" />
            <span className="absolute right-0 top-0 h-5 w-5 border-r border-t border-[rgba(245,240,232,0.34)]" />
            <span className="absolute bottom-0 left-0 h-5 w-5 border-b border-l border-[rgba(245,240,232,0.34)]" />
            <span className="absolute bottom-0 right-0 h-5 w-5 border-b border-r border-[rgba(245,240,232,0.34)]" />
          </div>
        )}

        {/* Status memuat kamera */}
        {phase === 'starting' && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-[#141210]/90 px-6 text-center">
            <Loader2 size={24} className="animate-spin text-[#D8A866]" aria-hidden />
            <p className="text-sm font-medium text-[#D5CDC2]">Menyiapkan lensa kamera…</p>
          </div>
        )}

        {/* Fallback ramah tanpa jalan buntu */}
        {phase === 'fallback' && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-5 bg-[#141210] px-6 text-center">
            <span className="flex h-14 w-14 items-center justify-center rounded-2xl border border-[rgba(245,240,232,0.12)] bg-[#1D1A17] text-[#D8A866]">
              <Camera size={26} aria-hidden />
            </span>
            <div className="max-w-xs space-y-2">
              <h2 className="font-display text-xl font-medium text-[#F5F0E8]">
                Kamera langsung tidak aktif
              </h2>
              <p className="text-sm leading-relaxed text-[#A89F94]">
                {fallbackMessage ??
                  'Gunakan kamera bawaan ponsel atau pilih foto dari galerimu. Filter pilihan tetap diterapkan.'}
              </p>
            </div>
            <div className="flex w-full max-w-xs flex-col gap-2.5">
              <button
                type="button"
                disabled={isQuotaFull}
                onClick={() => nativeCameraInputRef.current?.click()}
                className="album-press flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-[#F5F0E8] px-4 text-sm font-semibold text-[#11100F] transition-[transform,opacity] duration-150 disabled:opacity-40"
              >
                <Camera size={17} aria-hidden />
                {isQuotaFull ? 'Roll kamu sudah penuh' : 'Buka Kamera Bawaan'}
              </button>
              <button
                type="button"
                disabled={isQuotaFull}
                onClick={() => galleryInputRef.current?.click()}
                className="album-press flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl border border-[rgba(245,240,232,0.16)] bg-[#1E1B18] px-4 text-sm font-semibold text-[#F5F0E8] transition-[transform,background-color,opacity] duration-150 hover:bg-[#282420] disabled:opacity-40"
              >
                <ImageIcon size={17} aria-hidden />
                Pilih dari Galeri
              </button>
              <button
                type="button"
                onClick={() => setRetrySeq((n) => n + 1)}
                className="album-press mt-1 inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg px-3 text-xs font-semibold text-[#A89F94] transition-[transform,color] duration-150 hover:text-[#F5F0E8]"
              >
                <RefreshCw size={13} aria-hidden />
                Coba aktifkan kamera lagi
              </button>
            </div>
          </div>
        )}

        {/* Kilatan rana (opacity-only, composite-only) */}
        <div
          aria-hidden
          className={`album-shutter-flash pointer-events-none absolute inset-0 bg-[#FFFBF4] ${
            flashActive ? 'is-flashing' : ''
          }`}
        />

        {/* Pemberitahuan singkat di dalam viewfinder (kuota penuh / peringatan singkat) */}
        {(notice || isQuotaFull) && (
          <div className="pointer-events-none absolute inset-x-4 bottom-4 flex justify-center">
            <span
              role="status"
              aria-live="polite"
              className="rounded-full border border-[rgba(245,240,232,0.16)] bg-[#141210]/90 px-3.5 py-1.5 text-xs font-semibold text-[#F5F0E8]"
            >
              {notice ?? 'Roll kamu sudah penuh'}
            </span>
          </div>
        )}
      </div>

      {/* ======================== STRIP FILM & KONTROL BAWAH ======================== */}
      <footer className="relative z-20 shrink-0 px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3">
        {/* Catatan kualitas 1 baris + 1 ketuk ke kamera bawaan */}
        {onOpenNativeCapture && (
          <div className="mx-auto mb-3 flex max-w-md flex-wrap items-center justify-between gap-2 border-t border-[rgba(245,240,232,0.1)] pt-3">
            <p className="min-w-0 flex-1 text-[11px] font-medium leading-snug text-[#A89F94]">
              Kamera browser bagus untuk cepat; untuk hasil paling tajam di ruangan redup, pakai
              kamera HP.
            </p>
            <button
              type="button"
              disabled={isQuotaFull}
              onClick={handleOpenNativeCapture}
              className="album-press inline-flex min-h-[34px] shrink-0 items-center gap-1.5 rounded-lg border border-[#D8A866]/35 bg-[#2B2217] px-3 text-[11px] font-semibold text-[#F2D3A2] transition-[transform,opacity] duration-150 disabled:opacity-40"
            >
              <Camera size={13} aria-hidden />
              Kamera HP
            </button>
          </div>
        )}

        {/* Pemilih 4 preset film horizontal */}
        <div
          className="mx-auto mb-4 flex max-w-md items-center justify-center gap-2 overflow-x-auto pb-0.5"
          role="radiogroup"
          aria-label="Pilih tone film"
        >
          {ALBUM_FILM_PRESETS.map((preset) => {
            const active = preset.id === selectedFilter
            return (
              <button
                key={preset.id}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => onSelectFilter(preset.id)}
                className={`album-press shrink-0 rounded-full border px-3.5 py-1.5 text-xs font-semibold transition-[transform,background-color,border-color,color] duration-150 ${
                  active
                    ? 'border-[#D8A866] bg-[#2B2217] text-[#F2D3A2]'
                    : 'border-[rgba(245,240,232,0.12)] bg-[#191715] text-[#A89F94] hover:border-[rgba(245,240,232,0.24)] hover:text-[#F5F0E8]'
                }`}
              >
                {preset.label}
              </button>
            )
          })}
        </div>

        {/* Bilah rana taktil: Galeri | Rana | Pratinjau bidikan terbaru */}
        <div className="mx-auto grid max-w-md grid-cols-3 items-center">
          {/* Kiri: pemilih galeri cepat */}
          <div className="flex justify-start">
            <button
              type="button"
              disabled={isQuotaFull}
              onClick={() => galleryInputRef.current?.click()}
              aria-label="Unggah dari galeri"
              title="Unggah dari galeri"
              className="album-press flex h-12 w-12 items-center justify-center rounded-xl border border-[rgba(245,240,232,0.16)] bg-[#1B1917] text-[#F5F0E8] transition-[transform,background-color,opacity] duration-150 hover:bg-[#262320] disabled:opacity-35"
            >
              <ImageIcon size={20} aria-hidden />
            </button>
          </div>

          {/* Tengah: tombol rana bundar taktil */}
          <div className="flex justify-center">
            {phase === 'fallback' ? (
              <button
                type="button"
                disabled={isQuotaFull}
                onClick={() => nativeCameraInputRef.current?.click()}
                aria-label={isQuotaFull ? 'Roll kamu sudah penuh' : 'Ambil foto dengan kamera bawaan'}
                className="album-shutter-btn flex h-[74px] w-[74px] items-center justify-center rounded-full border-[3px] border-[#F5F0E8]/85 p-1.5 disabled:opacity-35"
              >
                <span className="flex h-full w-full items-center justify-center rounded-full bg-[#F5F0E8] text-[#11100F]">
                  <Camera size={24} aria-hidden />
                </span>
              </button>
            ) : (
              <button
                type="button"
                disabled={isQuotaFull || phase !== 'active' || isCapturing}
                onClick={() => void handleShutter()}
                aria-label={isQuotaFull ? 'Roll kamu sudah penuh' : 'Ambil foto'}
                className="album-shutter-btn flex h-[74px] w-[74px] items-center justify-center rounded-full border-[3px] border-[#F5F0E8]/90 p-1.5 disabled:opacity-35"
              >
                <span
                  className={`block h-full w-full rounded-full transition-[transform,background-color] duration-150 ${
                    isQuotaFull
                      ? 'bg-[#6A625A]'
                      : isCapturing
                        ? 'scale-90 bg-[#D8A866]'
                        : 'bg-[#F5F0E8]'
                  }`}
                />
              </button>
            )}
          </div>

          {/* Kanan: pratinjau bidikan terbaru (ketuk untuk kembali ke Rollmu) */}
          <div className="flex justify-end">
            <button
              type="button"
              onClick={handleClose}
              aria-label="Lihat Rollmu"
              title="Lihat Rollmu"
              className="album-press relative h-12 w-12 overflow-hidden rounded-xl border border-[rgba(245,240,232,0.18)] bg-[#1B1917] transition-[transform,border-color] duration-150 hover:border-[#D8A866]/60"
            >
              {recentThumbUrl ? (
                <img
                  src={recentThumbUrl}
                  alt="Foto terakhir di roll kamu"
                  className="h-full w-full object-cover"
                />
              ) : (
                <span className="flex h-full w-full items-center justify-center text-[11px] font-semibold text-[#7E766C]">
                  Roll
                </span>
              )}
              {activeUploadCount > 0 && (
                <span
                  aria-label={`${activeUploadCount} foto sedang diunggah`}
                  className="absolute bottom-1 right-1 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[#D8A866] px-1 text-[10px] font-bold tabular-nums text-[#11100F]"
                >
                  {activeUploadCount}
                </span>
              )}
            </button>
          </div>
        </div>
      </footer>
    </div>
  )
}
