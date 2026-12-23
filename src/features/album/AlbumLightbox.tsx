/**
 * Lightbox editorial layar penuh untuk Album Acara (dipakai oleh `Rollmu` & `Semua Tamu`).
 *
 * - Menampilkan `thumbPath` ter-cache seketika lalu melakukan crossfade `opacity` ke
 *   foto resolusi penuh (`storagePath`) tanpa jeda kosong.
 * - Gestur geser horizontal 1:1 di ponsel menulis langsung ke `stageRef.current.style.transform`
 *   (tanpa `setState` per frame, lengkap dengan rubber-band di tepi dan deteksi kecepatan).
 * - Navigasi papan ketik desktop (`ArrowLeft`, `ArrowRight`, `Escape`), tombol panah halus,
 *   unduh satuan (`<slug>-<nama>-<indeks>.<ext>`), dan hapus 2-ketukan khusus foto milik sendiri.
 */
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
  type TouchEvent,
} from 'react'
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Download,
  Loader2,
  Trash2,
  X,
} from 'lucide-react'
import { albumStorage } from '../../data/albumStorage'
import { formatDateShort, formatTime, relativeTime } from '../../lib/format'
import { buildSinglePhotoDownloadName } from './helpers'
import { getAlbumFilmPreset } from './imagePipeline'
import type { AlbumPhoto } from './types'

export interface AlbumLightboxProps {
  open: boolean
  photos: readonly AlbumPhoto[]
  currentIndex: number
  slug: string
  currentParticipantId: string | null
  onChangeIndex: (nextIndex: number) => void
  onClose: () => void
  onDeletePhoto: (photo: AlbumPhoto) => Promise<boolean>
}

function safeAssetUrl(relativePath: string | null | undefined): string {
  if (!relativePath) return ''
  try {
    return albumStorage.getPublicUrl(relativePath)
  } catch {
    return ''
  }
}

function formatCaptureMeta(createdAt: string): string {
  const time = formatTime(createdAt)
  const rel = relativeTime(createdAt)
  const parsed = Date.parse(createdAt)
  if (!Number.isNaN(parsed) && Date.now() - parsed < 24 * 60 * 60 * 1000) {
    if (rel && time) return `${rel} · ${time}`
    return rel || time
  }
  const dateShort = formatDateShort(createdAt)
  if (dateShort && time) return `${dateShort} · ${time}`
  return dateShort || time || ''
}

interface SwipeSession {
  startX: number
  startY: number
  startTime: number
  axis: 'pending' | 'horizontal' | 'vertical'
  lastDx: number
  active: boolean
}

export default function AlbumLightbox({
  open,
  photos,
  currentIndex,
  slug,
  currentParticipantId,
  onChangeIndex,
  onClose,
  onDeletePhoto,
}: AlbumLightboxProps) {
  const safeIndex =
    photos.length > 0 ? Math.max(0, Math.min(photos.length - 1, currentIndex)) : -1
  const activePhoto = safeIndex >= 0 ? photos[safeIndex] : null

  const stageRef = useRef<HTMLDivElement>(null)
  const loadedFullIdsRef = useRef<Set<string>>(new Set())
  const downloadTimerRef = useRef<number | null>(null)
  const swipeRef = useRef<SwipeSession>({
    startX: 0,
    startY: 0,
    startTime: 0,
    axis: 'pending',
    lastDx: 0,
    active: false,
  })

  const [fullLoadedId, setFullLoadedId] = useState<string | null>(null)
  const [downloading, setDownloading] = useState(false)
  const [downloadedId, setDownloadedId] = useState<string | null>(null)
  const [downloadError, setDownloadError] = useState<string | null>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [deleting, setDeleting] = useState(false)

  const hasPrev = safeIndex > 0
  const hasNext = safeIndex >= 0 && safeIndex < photos.length - 1

  const resetStageTransform = useCallback((animate: boolean) => {
    const el = stageRef.current
    if (!el) return
    el.style.transition = animate ? 'transform 200ms cubic-bezier(0.23, 1, 0.32, 1)' : 'none'
    el.style.transform = 'translate3d(0px, 0px, 0px)'
  }, [])

  const goPrev = useCallback(() => {
    if (!hasPrev) return
    resetStageTransform(false)
    onChangeIndex(safeIndex - 1)
  }, [hasPrev, onChangeIndex, resetStageTransform, safeIndex])

  const goNext = useCallback(() => {
    if (!hasNext) return
    resetStageTransform(false)
    onChangeIndex(safeIndex + 1)
  }, [hasNext, onChangeIndex, resetStageTransform, safeIndex])

  // Kunci gulir dokumen selama lightbox terbuka dan pulihkan bersih saat ditutup/unmount.
  useEffect(() => {
    if (!open) return
    const body = document.body
    const prevOverflow = body.style.overflow
    body.style.overflow = 'hidden'
    return () => {
      body.style.overflow = prevOverflow
    }
  }, [open])

  // Reset status konfirmasi hapus & error unduh setiap kali pindah foto atau buka/tutup.
  const activePhotoId = activePhoto?.id ?? null
  useEffect(() => {
    setConfirmDelete(false)
    setDeleting(false)
    setDownloadError(null)
    resetStageTransform(false)
    if (activePhotoId && loadedFullIdsRef.current.has(activePhotoId)) {
      setFullLoadedId(activePhotoId)
    } else {
      setFullLoadedId(null)
    }
  }, [activePhotoId, open, resetStageTransform])

  useEffect(() => {
    return () => {
      if (downloadTimerRef.current !== null) window.clearTimeout(downloadTimerRef.current)
    }
  }, [])

  // Navigasi papan ketik desktop (instan tanpa jeda animasi).
  useEffect(() => {
    if (!open) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        onClose()
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault()
        goPrev()
      } else if (e.key === 'ArrowRight') {
        e.preventDefault()
        goNext()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [goNext, goPrev, onClose, open])

  // Pra-muat foto sebelum & sesudah agar perpindahan terasa instan.
  const prevStoragePath = hasPrev ? photos[safeIndex - 1]?.storagePath : null
  const nextStoragePath = hasNext ? photos[safeIndex + 1]?.storagePath : null

  useEffect(() => {
    if (!open) return
    const preload = (path: string | null) => {
      const url = safeAssetUrl(path)
      if (!url) return
      const img = new Image()
      img.decoding = 'async'
      img.src = url
    }
    preload(nextStoragePath)
    preload(prevStoragePath)
  }, [nextStoragePath, open, prevStoragePath])

  const thumbUrl = useMemo(() => safeAssetUrl(activePhoto?.thumbPath), [activePhoto?.thumbPath])
  const fullUrl = useMemo(() => safeAssetUrl(activePhoto?.storagePath), [activePhoto?.storagePath])

  const handleTouchStart = (e: TouchEvent<HTMLDivElement>) => {
    if (e.touches.length !== 1) {
      swipeRef.current.active = false
      resetStageTransform(true)
      return
    }
    const touch = e.touches[0]
    swipeRef.current = {
      startX: touch.clientX,
      startY: touch.clientY,
      startTime: Date.now(),
      axis: 'pending',
      lastDx: 0,
      active: true,
    }
    if (stageRef.current) {
      stageRef.current.style.transition = 'none'
    }
  }

  const handleTouchMove = (e: TouchEvent<HTMLDivElement>) => {
    const session = swipeRef.current
    if (!session.active || e.touches.length !== 1) return
    const touch = e.touches[0]
    const dx = touch.clientX - session.startX
    const dy = touch.clientY - session.startY

    if (session.axis === 'pending') {
      if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return
      session.axis = Math.abs(dx) >= Math.abs(dy) ? 'horizontal' : 'vertical'
    }
    if (session.axis !== 'horizontal') return

    session.lastDx = dx
    const atEdge = (dx > 0 && !hasPrev) || (dx < 0 && !hasNext)
    const renderedDx = atEdge ? dx * 0.26 : dx
    if (stageRef.current) {
      stageRef.current.style.transform = `translate3d(${renderedDx}px, 0px, 0px)`
    }
  }

  const handleTouchEnd = () => {
    const session = swipeRef.current
    if (!session.active) return
    session.active = false

    if (session.axis !== 'horizontal') {
      resetStageTransform(true)
      return
    }

    const elapsed = Math.max(1, Date.now() - session.startTime)
    const velocity = Math.abs(session.lastDx) / elapsed
    const passed = Math.abs(session.lastDx) >= 60 || (Math.abs(session.lastDx) >= 22 && velocity > 0.32)

    if (passed && session.lastDx > 0 && hasPrev) {
      goPrev()
      return
    }
    if (passed && session.lastDx < 0 && hasNext) {
      goNext()
      return
    }
    resetStageTransform(true)
  }

  const handleBackdropClick = (e: MouseEvent<HTMLDivElement>) => {
    if (e.target === e.currentTarget) {
      onClose()
    }
  }

  const handleDownloadSingle = async () => {
    if (!activePhoto || !fullUrl || downloading) return
    setDownloading(true)
    setDownloadError(null)
    const targetId = activePhoto.id

    try {
      const response = await fetch(fullUrl, { mode: 'cors', credentials: 'omit' })
      if (!response.ok) throw new Error('fetch-failed')
      const blob = await response.blob()
      const filename = buildSinglePhotoDownloadName({
        slug,
        contributorName: activePhoto.participantName,
        index: safeIndex + 1,
        storagePath: activePhoto.storagePath,
        contentType: response.headers.get('content-type') || blob.type,
      })

      const objectUrl = URL.createObjectURL(blob)
      const anchor = document.createElement('a')
      anchor.href = objectUrl
      anchor.download = filename
      anchor.rel = 'noopener'
      document.body.appendChild(anchor)
      anchor.click()
      anchor.remove()
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 4000)

      setDownloadedId(targetId)
      if (downloadTimerRef.current !== null) window.clearTimeout(downloadTimerRef.current)
      downloadTimerRef.current = window.setTimeout(() => setDownloadedId(null), 2400)
    } catch {
      // Fallback langsung bila header CORS / unduhan blob terhalang peramban.
      const fallbackFilename = buildSinglePhotoDownloadName({
        slug,
        contributorName: activePhoto.participantName,
        index: safeIndex + 1,
        storagePath: activePhoto.storagePath,
      })
      const anchor = document.createElement('a')
      anchor.href = fullUrl
      anchor.download = fallbackFilename
      anchor.target = '_blank'
      anchor.rel = 'noopener noreferrer'
      document.body.appendChild(anchor)
      anchor.click()
      anchor.remove()
      setDownloadError('Foto dibuka di tab baru — simpan langsung dari sana.')
    } finally {
      setDownloading(false)
    }
  }

  const handleConfirmDelete = async () => {
    if (!activePhoto || deleting) return
    setDeleting(true)
    const ok = await onDeletePhoto(activePhoto)
    setDeleting(false)
    if (ok) {
      setConfirmDelete(false)
    }
  }

  if (!open || !activePhoto) return null

  const preset = getAlbumFilmPreset(activePhoto.filterUsed)
  const canDelete =
    activePhoto.isMine === true ||
    (currentParticipantId !== null && activePhoto.participantId === currentParticipantId)
  const isFullReady = fullLoadedId === activePhoto.id
  const captureMeta = formatCaptureMeta(activePhoto.createdAt)
  const isDownloaded = downloadedId === activePhoto.id
  const safeW = Math.max(1, activePhoto.width)
  const safeH = Math.max(1, activePhoto.height)
  const photoRatio = safeW / safeH

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Pratinjau foto ${safeIndex + 1} dari ${photos.length}`}
      className="album-viewfinder-enter fixed inset-0 z-[95] flex flex-col bg-[#0E0D0C]/98 text-[#F5F0E8] select-none"
    >
      {/* ======================== BILAH ATAS ======================== */}
      <header className="relative z-20 flex shrink-0 items-center justify-between gap-3 px-4 pb-2.5 pt-[max(0.75rem,env(safe-area-inset-top))] md:px-6">
        <span className="inline-flex items-center rounded-full border border-[rgba(245,240,232,0.12)] bg-[#191715]/90 px-3 py-1 text-xs font-semibold tabular-nums text-[#E8C58E]">
          {safeIndex + 1} / {photos.length}
        </span>

        <button
          type="button"
          onClick={onClose}
          aria-label="Tutup pratinjau foto"
          title="Tutup (Esc)"
          className="album-press flex h-11 w-11 items-center justify-center rounded-full border border-[rgba(245,240,232,0.14)] bg-[#191715]/90 text-[#F5F0E8] transition-[transform,background-color] duration-150 hover:bg-[#26221F]"
        >
          <X size={20} aria-hidden />
        </button>
      </header>

      {/* ======================== PANGGUNG FOTO ======================== */}
      <div
        className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden px-3 py-2 md:px-16"
        style={{ touchAction: 'pan-y' }}
        onClick={handleBackdropClick}
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        onTouchCancel={handleTouchEnd}
      >
        {/* Panah navigasi desktop kiri */}
        {photos.length > 1 && (
          <button
            type="button"
            disabled={!hasPrev}
            onClick={(e) => {
              e.stopPropagation()
              goPrev()
            }}
            aria-label="Foto sebelumnya"
            title="Sebelumnya (←)"
            className="album-press absolute left-4 top-1/2 z-20 hidden h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full border border-[rgba(245,240,232,0.14)] bg-[#191715]/90 text-[#F5F0E8] transition-[transform,background-color,opacity] duration-150 hover:bg-[#26221F] disabled:pointer-events-none disabled:opacity-25 md:flex"
          >
            <ChevronLeft size={20} aria-hidden />
          </button>
        )}

        {/* Wadah foto yang digerakkan langsung oleh gestur */}
        <div
          ref={stageRef}
          className="relative flex max-h-full max-w-full items-center justify-center"
          onClick={(e) => e.stopPropagation()}
        >
          <div
            className="relative overflow-hidden rounded-xl border border-[rgba(245,240,232,0.1)] bg-[#191715]"
            style={{
              aspectRatio: `${safeW} / ${safeH}`,
              width: `min(92vw, 1080px, calc((100dvh - 12rem) * ${photoRatio.toFixed(4)}))`,
            }}
          >
            {/* Thumbnail ter-cache langsung tampil di lapisan bawah */}
            {thumbUrl && (
              <img
                src={thumbUrl}
                alt=""
                aria-hidden
                className="h-full w-full object-contain"
              />
            )}

            {/* Foto resolusi penuh melakukan crossfade opacity halus di atasnya */}
            {fullUrl && (
              <img
                key={activePhoto.id}
                src={fullUrl}
                alt={`Foto oleh ${activePhoto.participantName}`}
                decoding="async"
                onLoad={() => {
                  loadedFullIdsRef.current.add(activePhoto.id)
                  setFullLoadedId(activePhoto.id)
                }}
                className={`absolute inset-0 h-full w-full object-contain transition-opacity duration-200 ${
                  isFullReady ? 'opacity-100' : 'opacity-0'
                }`}
              />
            )}

            {!isFullReady && (
              <span
                aria-hidden
                className="pointer-events-none absolute right-2.5 top-2.5 inline-flex items-center gap-1 rounded-full bg-[#11100F]/80 px-2 py-0.5 text-[10px] font-medium text-[#D5CDC2]"
              >
                <Loader2 size={10} className="animate-spin text-[#D8A866]" />
                HD
              </span>
            )}
          </div>
        </div>

        {/* Panah navigasi desktop kanan */}
        {photos.length > 1 && (
          <button
            type="button"
            disabled={!hasNext}
            onClick={(e) => {
              e.stopPropagation()
              goNext()
            }}
            aria-label="Foto berikutnya"
            title="Berikutnya (→)"
            className="album-press absolute right-4 top-1/2 z-20 hidden h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full border border-[rgba(245,240,232,0.14)] bg-[#191715]/90 text-[#F5F0E8] transition-[transform,background-color,opacity] duration-150 hover:bg-[#26221F] disabled:pointer-events-none disabled:opacity-25 md:flex"
          >
            <ChevronRight size={20} aria-hidden />
          </button>
        )}
      </div>

      {/* ======================== FOOTER METADATA & AKSI ======================== */}
      <footer className="relative z-20 shrink-0 border-t border-[rgba(245,240,232,0.1)] bg-[#141210]/96 px-4 pb-[max(0.9rem,env(safe-area-inset-bottom))] pt-3 md:px-6">
        <div className="mx-auto flex w-full max-w-4xl flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          {/* Metadata kontributor & tone film */}
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <p className="truncate text-sm font-semibold text-[#F5F0E8]">
                {activePhoto.participantName}
              </p>
              <span className="inline-flex shrink-0 items-center rounded-full border border-[rgba(245,240,232,0.12)] bg-[#1F1C19] px-2 py-0.5 text-[11px] font-medium text-[#E8C58E]">
                {preset.label}
              </span>
            </div>
            {captureMeta && (
              <p className="mt-0.5 text-xs text-[#A89F94] tabular-nums">{captureMeta}</p>
            )}
            {downloadError && (
              <p className="mt-1 text-xs text-[#E8C58E]">{downloadError}</p>
            )}
          </div>

          {/* Aksi unduh & hapus (2 ketukan untuk foto milik sendiri) */}
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            {confirmDelete ? (
              <div
                role="alertdialog"
                aria-label="Konfirmasi hapus foto"
                className="flex items-center gap-2 rounded-xl border border-[#E06D5E]/40 bg-[#2F1916] px-3 py-1.5"
              >
                <span className="text-xs font-medium text-[#F4B4AA]">Hapus foto ini?</span>
                <button
                  type="button"
                  disabled={deleting}
                  onClick={() => setConfirmDelete(false)}
                  className="album-press min-h-[34px] rounded-lg border border-[rgba(245,240,232,0.16)] bg-[#191715] px-2.5 text-xs font-semibold text-[#F5F0E8] disabled:opacity-50"
                >
                  Batal
                </button>
                <button
                  type="button"
                  disabled={deleting}
                  onClick={() => void handleConfirmDelete()}
                  className="album-press min-h-[34px] rounded-lg bg-[#D65D4E] px-3 text-xs font-semibold text-white disabled:opacity-50"
                >
                  {deleting ? 'Menghapus…' : 'Hapus'}
                </button>
              </div>
            ) : (
              <>
                {canDelete && (
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(true)}
                    className="album-press inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-[rgba(245,240,232,0.14)] bg-[#191715] px-3.5 text-xs font-semibold text-[#D5CDC2] transition-[transform,background-color,color] duration-150 hover:border-[#E06D5E]/40 hover:bg-[#2F1916] hover:text-[#F4B4AA]"
                  >
                    <Trash2 size={15} aria-hidden />
                    Hapus
                  </button>
                )}

                <button
                  type="button"
                  disabled={downloading || !fullUrl}
                  onClick={() => void handleDownloadSingle()}
                  className="album-press inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-xl bg-[#F5F0E8] px-4 text-xs font-semibold text-[#11100F] transition-[transform,opacity] duration-150 disabled:opacity-45 sm:flex-none"
                >
                  {downloading ? (
                    <>
                      <Loader2 size={15} className="animate-spin" aria-hidden />
                      Mengunduh…
                    </>
                  ) : isDownloaded ? (
                    <>
                      <Check size={15} aria-hidden />
                      Tersimpan
                    </>
                  ) : (
                    <>
                      <Download size={15} aria-hidden />
                      Unduh
                    </>
                  )}
                </button>
              </>
            )}
          </div>
        </div>
      </footer>
    </div>
  )
}
