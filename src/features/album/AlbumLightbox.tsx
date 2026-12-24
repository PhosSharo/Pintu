/**
 * Lightbox editorial layar penuh untuk Album Acara (`/a/:slug`).
 *
 * - Latar ruang gelap hijau-obsidian (`#0F1210`) dengan sorotan radial lembut (tanpa
 *   `backdrop-filter: blur()`), header kontributor melayang rapi, dan rel filmstrip
 *   thumbnail interaktif di bawah agar foto tampil berbingkai seperti galeri kurasi.
 * - Menampilkan `thumbPath` ter-cache seketika lalu crossfade `opacity` ke foto HD
 *   (`storagePath`) tanpa jeda kosong.
 * - Mendukung zoom `1× ↔ 2×` (ketuk ganda / klik ganda / tombol zoom) beserta geser pan
 *   saat diperbesar, geser horizontal 1:1 untuk pindah foto, dan geser ke bawah untuk
 *   menutup — seluruh transform ditulis langsung ke `stageRef.current.style.transform`
 *   tanpa `setState` per frame.
 * - Navigasi papan ketik desktop (`ArrowLeft`, `ArrowRight`, `Escape`), unduh satuan
 *   (`<slug>-<nama>-<indeks>.<ext>`), dan hapus 2-ketukan khusus foto milik sendiri.
 */
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
  type PointerEvent,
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
  ZoomIn,
  ZoomOut,
} from 'lucide-react'
import { albumStorage } from '../../data/albumStorage'
import { formatDateShort, formatTime, initials, relativeTime } from '../../lib/format'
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
  lastDy: number
  active: boolean
}

interface PanOffset {
  x: number
  y: number
}

const ZOOM_SCALE = 2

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
  const activeThumbRef = useRef<HTMLButtonElement>(null)
  const loadedFullIdsRef = useRef<Set<string>>(new Set())
  const downloadTimerRef = useRef<number | null>(null)
  const lastTapRef = useRef<number>(0)
  const panOffsetRef = useRef<PanOffset>({ x: 0, y: 0 })
  const panDragRef = useRef<{
    active: boolean
    pointerId: number
    startX: number
    startY: number
    originX: number
    originY: number
  }>({
    active: false,
    pointerId: -1,
    startX: 0,
    startY: 0,
    originX: 0,
    originY: 0,
  })
  const swipeRef = useRef<SwipeSession>({
    startX: 0,
    startY: 0,
    startTime: 0,
    axis: 'pending',
    lastDx: 0,
    lastDy: 0,
    active: false,
  })

  const [fullLoadedId, setFullLoadedId] = useState<string | null>(null)
  const [zoomed, setZoomed] = useState(false)
  const [downloading, setDownloading] = useState(false)
  const [downloadedId, setDownloadedId] = useState<string | null>(null)
  const [downloadError, setDownloadError] = useState<string | null>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [deleting, setDeleting] = useState(false)

  const hasPrev = safeIndex > 0
  const hasNext = safeIndex >= 0 && safeIndex < photos.length - 1

  const applyStageTransform = useCallback(
    (dx: number, dy: number, scale: number, animate: boolean, opacity = 1) => {
      const el = stageRef.current
      if (!el) return
      el.style.transition = animate
        ? 'transform 220ms cubic-bezier(0.23, 1, 0.32, 1), opacity 180ms cubic-bezier(0.23, 1, 0.32, 1)'
        : 'none'
      el.style.transform = `translate3d(${dx}px, ${dy}px, 0px) scale(${scale})`
      el.style.opacity = String(opacity)
    },
    [],
  )

  const resetZoomAndStage = useCallback(
    (animate: boolean) => {
      panOffsetRef.current = { x: 0, y: 0 }
      setZoomed(false)
      applyStageTransform(0, 0, 1, animate, 1)
    },
    [applyStageTransform],
  )

  const toggleZoom = useCallback(() => {
    setZoomed((prev) => {
      const next = !prev
      panOffsetRef.current = { x: 0, y: 0 }
      applyStageTransform(0, 0, next ? ZOOM_SCALE : 1, true, 1)
      return next
    })
  }, [applyStageTransform])

  const goPrev = useCallback(() => {
    if (!hasPrev) return
    resetZoomAndStage(false)
    onChangeIndex(safeIndex - 1)
  }, [hasPrev, onChangeIndex, resetZoomAndStage, safeIndex])

  const goNext = useCallback(() => {
    if (!hasNext) return
    resetZoomAndStage(false)
    onChangeIndex(safeIndex + 1)
  }, [hasNext, onChangeIndex, resetZoomAndStage, safeIndex])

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

  // Reset status konfirmasi hapus, zoom, & error unduh setiap kali pindah foto atau buka/tutup.
  const activePhotoId = activePhoto?.id ?? null
  useEffect(() => {
    setConfirmDelete(false)
    setDeleting(false)
    setDownloadError(null)
    panOffsetRef.current = { x: 0, y: 0 }
    setZoomed(false)
    applyStageTransform(0, 0, 1, false, 1)
    if (activePhotoId && loadedFullIdsRef.current.has(activePhotoId)) {
      setFullLoadedId(activePhotoId)
    } else {
      setFullLoadedId(null)
    }
  }, [activePhotoId, applyStageTransform, open])

  // Gulir thumbnail filmstrip aktif ke tengah secara lembut.
  useEffect(() => {
    if (!open || !activePhotoId) return
    const el = activeThumbRef.current
    if (el && typeof el.scrollIntoView === 'function') {
      el.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' })
    }
  }, [activePhotoId, open])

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
        if (zoomed) {
          resetZoomAndStage(true)
        } else {
          onClose()
        }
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
  }, [goNext, goPrev, onClose, open, resetZoomAndStage, zoomed])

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

  // Gestur sentuh saat 1× (geser horizontal pindah foto, geser bawah tutup, ketuk ganda zoom)
  const handleTouchStart = (e: TouchEvent<HTMLDivElement>) => {
    if (e.touches.length !== 1) {
      swipeRef.current.active = false
      if (!zoomed) applyStageTransform(0, 0, 1, true, 1)
      return
    }

    const touch = e.touches[0]
    if (zoomed) {
      swipeRef.current = {
        startX: touch.clientX,
        startY: touch.clientY,
        startTime: Date.now(),
        axis: 'horizontal',
        lastDx: 0,
        lastDy: 0,
        active: true,
      }
      if (stageRef.current) stageRef.current.style.transition = 'none'
      return
    }

    swipeRef.current = {
      startX: touch.clientX,
      startY: touch.clientY,
      startTime: Date.now(),
      axis: 'pending',
      lastDx: 0,
      lastDy: 0,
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
    session.lastDx = dx
    session.lastDy = dy

    if (zoomed) {
      const maxPanX = typeof window !== 'undefined' ? window.innerWidth * 0.42 : 240
      const maxPanY = typeof window !== 'undefined' ? window.innerHeight * 0.35 : 220
      const nextX = Math.max(-maxPanX, Math.min(maxPanX, panOffsetRef.current.x + dx))
      const nextY = Math.max(-maxPanY, Math.min(maxPanY, panOffsetRef.current.y + dy))
      applyStageTransform(nextX, nextY, ZOOM_SCALE, false, 1)
      return
    }

    if (session.axis === 'pending') {
      if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return
      session.axis = Math.abs(dx) >= Math.abs(dy) ? 'horizontal' : 'vertical'
    }

    if (session.axis === 'horizontal') {
      const atEdge = (dx > 0 && !hasPrev) || (dx < 0 && !hasNext)
      const renderedDx = atEdge ? dx * 0.26 : dx
      applyStageTransform(renderedDx, 0, 1, false, 1)
      return
    }

    if (session.axis === 'vertical' && dy > 0) {
      const fade = Math.max(0.45, 1 - dy / 360)
      applyStageTransform(0, dy, 1, false, fade)
    }
  }

  const handleTouchEnd = () => {
    const session = swipeRef.current
    if (!session.active) return
    session.active = false

    const movedTotal = Math.hypot(session.lastDx, session.lastDy)
    const elapsed = Math.max(1, Date.now() - session.startTime)

    // Deteksi ketuk ganda untuk zoom 1× ↔ 2×
    if (movedTotal < 10 && elapsed < 260) {
      const now = Date.now()
      if (now - lastTapRef.current < 300) {
        lastTapRef.current = 0
        toggleZoom()
        return
      }
      lastTapRef.current = now
    }

    if (zoomed) {
      const maxPanX = typeof window !== 'undefined' ? window.innerWidth * 0.42 : 240
      const maxPanY = typeof window !== 'undefined' ? window.innerHeight * 0.35 : 220
      panOffsetRef.current = {
        x: Math.max(-maxPanX, Math.min(maxPanX, panOffsetRef.current.x + session.lastDx)),
        y: Math.max(-maxPanY, Math.min(maxPanY, panOffsetRef.current.y + session.lastDy)),
      }
      applyStageTransform(panOffsetRef.current.x, panOffsetRef.current.y, ZOOM_SCALE, true, 1)
      return
    }

    if (session.axis === 'vertical' && session.lastDy > 0) {
      const velocityY = session.lastDy / elapsed
      if (session.lastDy >= 96 || (session.lastDy >= 36 && velocityY > 0.35)) {
        onClose()
        return
      }
      applyStageTransform(0, 0, 1, true, 1)
      return
    }

    if (session.axis !== 'horizontal') {
      applyStageTransform(0, 0, 1, true, 1)
      return
    }

    const velocityX = Math.abs(session.lastDx) / elapsed
    const passed =
      Math.abs(session.lastDx) >= 60 || (Math.abs(session.lastDx) >= 22 && velocityX > 0.32)

    if (passed && session.lastDx > 0 && hasPrev) {
      goPrev()
      return
    }
    if (passed && session.lastDx < 0 && hasNext) {
      goNext()
      return
    }
    applyStageTransform(0, 0, 1, true, 1)
  }

  // Pan mouse desktop saat dalam mode zoom 2×
  const handleStagePointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (!zoomed || e.pointerType !== 'mouse') return
    e.currentTarget.setPointerCapture(e.pointerId)
    panDragRef.current = {
      active: true,
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      originX: panOffsetRef.current.x,
      originY: panOffsetRef.current.y,
    }
  }

  const handleStagePointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const drag = panDragRef.current
    if (!drag.active || drag.pointerId !== e.pointerId) return
    const maxPanX = typeof window !== 'undefined' ? window.innerWidth * 0.42 : 300
    const maxPanY = typeof window !== 'undefined' ? window.innerHeight * 0.35 : 240
    const nextX = Math.max(-maxPanX, Math.min(maxPanX, drag.originX + (e.clientX - drag.startX)))
    const nextY = Math.max(-maxPanY, Math.min(maxPanY, drag.originY + (e.clientY - drag.startY)))
    panOffsetRef.current = { x: nextX, y: nextY }
    applyStageTransform(nextX, nextY, ZOOM_SCALE, false, 1)
  }

  const handleStagePointerUp = (e: PointerEvent<HTMLDivElement>) => {
    if (panDragRef.current.pointerId !== e.pointerId) return
    panDragRef.current.active = false
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId)
    }
  }

  const handleBackdropClick = (e: MouseEvent<HTMLDivElement>) => {
    if (e.target === e.currentTarget) {
      if (zoomed) resetZoomAndStage(true)
      else onClose()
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
  const avatarLetters = initials(activePhoto.participantName) || 'T'
  const safeW = Math.max(1, activePhoto.width)
  const safeH = Math.max(1, activePhoto.height)
  const photoRatio = safeW / safeH
  const hasFilmstrip = photos.length > 1

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Pratinjau foto ${safeIndex + 1} dari ${photos.length}`}
      className="album-lightbox-backdrop album-viewfinder-enter fixed inset-0 z-[95] flex flex-col text-[#FAF7F4] select-none"
    >
      {/* ======================== BILAH ATAS MELAYANG ======================== */}
      <header className="relative z-20 flex shrink-0 items-center justify-between gap-3 bg-gradient-to-b from-[#0F1210]/90 via-[#0F1210]/45 to-transparent px-4 pb-2.5 pt-[max(0.85rem,env(safe-area-inset-top))] md:px-6">
        {/* Identitas kontributor + waktu + tone film */}
        <div className="flex min-w-0 items-center gap-2.5">
          <span
            aria-hidden
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-white/15 bg-[#1F2A24] text-[11px] font-semibold text-[#DCE7DF]"
          >
            {avatarLetters}
          </span>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <p className="truncate text-sm font-semibold leading-tight text-[#FAF7F4]">
                {activePhoto.participantName}
              </p>
              <span className="inline-flex shrink-0 items-center rounded-full border border-white/15 bg-white/[0.07] px-2 py-0.5 text-[10.5px] font-medium text-[#DCE7DF]">
                {preset.label}
              </span>
            </div>
            {captureMeta && (
              <p className="mt-0.5 truncate text-[11.5px] leading-tight text-[#A5ADA7] tabular-nums">
                {captureMeta}
              </p>
            )}
          </div>
        </div>

        {/* Penghitung indeks + tombol tutup */}
        <div className="flex shrink-0 items-center gap-2">
          <span className="inline-flex items-center rounded-full border border-white/15 bg-[#171C19] px-3 py-1 text-xs font-semibold tabular-nums text-[#DCE7DF]">
            {safeIndex + 1} / {photos.length}
          </span>

          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup pratinjau foto"
            title="Tutup (Esc)"
            className="album-press flex h-10 w-10 items-center justify-center rounded-full border border-white/15 bg-[#171C19] text-[#FAF7F4] transition-[transform,background-color] duration-150 hover:bg-[#242C27] focus-visible:ring-2 focus-visible:ring-[#4E8A6E]"
          >
            <X size={19} aria-hidden />
          </button>
        </div>
      </header>

      {/* ======================== PANGGUNG FOTO KURASI ======================== */}
      <div
        className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden px-3 py-2 md:px-20"
        style={{ touchAction: 'none' }}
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
            className="album-press absolute left-5 top-1/2 z-20 hidden h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full border border-white/15 bg-[#171C19] text-[#FAF7F4] transition-[transform,background-color,opacity] duration-150 hover:bg-[#242C27] disabled:pointer-events-none disabled:opacity-20 md:flex"
          >
            <ChevronLeft size={20} aria-hidden />
          </button>
        )}

        {/* Wadah foto yang digerakkan langsung oleh gestur / zoom */}
        <div
          ref={stageRef}
          onClick={(e) => e.stopPropagation()}
          onDoubleClick={(e) => {
            e.stopPropagation()
            toggleZoom()
          }}
          onPointerDown={handleStagePointerDown}
          onPointerMove={handleStagePointerMove}
          onPointerUp={handleStagePointerUp}
          onPointerCancel={handleStagePointerUp}
          className={`relative flex max-h-full max-w-full items-center justify-center ${
            zoomed ? 'cursor-grab active:cursor-grabbing' : 'cursor-zoom-in'
          }`}
        >
          <div
            className={`relative overflow-hidden bg-[#161B18] ring-1 ring-white/15 shadow-[0_28px_72px_-16px_rgba(0,0,0,0.78)] ${
              zoomed ? 'rounded-md' : 'rounded-2xl'
            }`}
            style={{
              aspectRatio: `${safeW} / ${safeH}`,
              width: `min(94vw, 1080px, calc((100dvh - ${hasFilmstrip ? '13.5rem' : '10.25rem'}) * ${photoRatio.toFixed(4)}))`,
            }}
          >
            {/* Thumbnail ter-cache langsung tampil di lapisan bawah */}
            {thumbUrl && (
              <img
                src={thumbUrl}
                alt=""
                aria-hidden
                draggable={false}
                className="h-full w-full object-contain"
              />
            )}

            {/* Foto resolusi penuh crossfade opacity halus di atasnya */}
            {fullUrl && (
              <img
                key={activePhoto.id}
                src={fullUrl}
                alt={`Foto oleh ${activePhoto.participantName}`}
                decoding="async"
                draggable={false}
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
                className="pointer-events-none absolute right-2.5 top-2.5 inline-flex items-center gap-1 rounded-full border border-white/10 bg-[#0F1210]/85 px-2.5 py-0.5 text-[10px] font-medium text-[#DCE7DF]"
              >
                <Loader2 size={10} className="animate-spin text-[#7BB89B]" />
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
            className="album-press absolute right-5 top-1/2 z-20 hidden h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full border border-white/15 bg-[#171C19] text-[#FAF7F4] transition-[transform,background-color,opacity] duration-150 hover:bg-[#242C27] disabled:pointer-events-none disabled:opacity-20 md:flex"
          >
            <ChevronRight size={20} aria-hidden />
          </button>
        )}
      </div>

      {/* ======================== FILMSTRIP & BILAH AKSI BAWAH ======================== */}
      <footer className="relative z-20 shrink-0 bg-gradient-to-t from-[#0F1210] via-[#0F1210]/95 to-transparent px-4 pb-[max(0.95rem,env(safe-area-inset-bottom))] pt-2 md:px-6">
        <div className="mx-auto flex w-full max-w-3xl flex-col items-center gap-3">
          {/* Rel filmstrip thumbnail interaktif agar pratinjau terasa hidup & berbingkai */}
          {hasFilmstrip && (
            <div
              className="album-lightbox-filmstrip flex w-full items-center justify-start gap-1.5 overflow-x-auto px-2 py-1 sm:justify-center"
              role="listbox"
              aria-label="Pilih foto lain"
            >
              {photos.map((item, idx) => {
                const isCurrent = idx === safeIndex
                const itemThumb = safeAssetUrl(item.thumbPath) || safeAssetUrl(item.storagePath)
                return (
                  <button
                    key={item.id}
                    ref={isCurrent ? activeThumbRef : undefined}
                    type="button"
                    role="option"
                    aria-selected={isCurrent}
                    aria-label={`Foto ${idx + 1} oleh ${item.participantName}`}
                    onClick={() => {
                      resetZoomAndStage(false)
                      onChangeIndex(idx)
                    }}
                    className={`album-press relative h-10 w-10 shrink-0 overflow-hidden rounded-lg bg-[#1A201C] transition-[transform,opacity] duration-150 ${
                      isCurrent
                        ? 'opacity-100 ring-2 ring-[#FAF7F4] ring-offset-2 ring-offset-[#0F1210]'
                        : 'opacity-45 hover:opacity-80'
                    }`}
                  >
                    {itemThumb ? (
                      <img
                        src={itemThumb}
                        alt=""
                        loading="lazy"
                        decoding="async"
                        draggable={false}
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <span className="flex h-full w-full items-center justify-center text-[10px] text-[#A5ADA7]">
                        {idx + 1}
                      </span>
                    )}
                  </button>
                )
              })}
            </div>
          )}

          {downloadError && (
            <p className="text-center text-xs font-medium text-[#DCE7DF]">{downloadError}</p>
          )}

          {/* Baris pil aksi terpusat: Zoom · Unduh · Hapus (2-ketukan pemilik) */}
          <div className="flex flex-wrap items-center justify-center gap-2">
            {confirmDelete ? (
              <div
                role="alertdialog"
                aria-label="Konfirmasi hapus foto"
                className="flex items-center gap-2 rounded-full border border-[#E06D5E]/45 bg-[#2A1715] px-3.5 py-1.5"
              >
                <span className="pl-1 text-xs font-medium text-[#F4B4AA]">Hapus foto ini?</span>
                <button
                  type="button"
                  disabled={deleting}
                  onClick={() => setConfirmDelete(false)}
                  className="album-press min-h-[34px] rounded-full border border-white/15 bg-[#171C19] px-3 text-xs font-semibold text-[#FAF7F4] disabled:opacity-50"
                >
                  Batal
                </button>
                <button
                  type="button"
                  disabled={deleting}
                  onClick={() => void handleConfirmDelete()}
                  className="album-press min-h-[34px] rounded-full bg-[#D65D4E] px-3.5 text-xs font-semibold text-white disabled:opacity-50"
                >
                  {deleting ? 'Menghapus…' : 'Hapus'}
                </button>
              </div>
            ) : (
              <>
                <button
                  type="button"
                  onClick={toggleZoom}
                  aria-pressed={zoomed}
                  aria-label={zoomed ? 'Kembalikan ukuran 1x' : 'Perbesar foto 2x'}
                  className="album-press inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-full border border-white/15 bg-[#171C19] px-3.5 text-xs font-semibold text-[#DCE7DF] transition-[transform,background-color] duration-150 hover:bg-[#242C27]"
                >
                  {zoomed ? (
                    <>
                      <ZoomOut size={15} aria-hidden />
                      <span>1×</span>
                    </>
                  ) : (
                    <>
                      <ZoomIn size={15} aria-hidden />
                      <span>Perbesar</span>
                    </>
                  )}
                </button>

                <button
                  type="button"
                  disabled={downloading || !fullUrl}
                  onClick={() => void handleDownloadSingle()}
                  className="album-press inline-flex min-h-[42px] items-center justify-center gap-2 rounded-full bg-[#FAF7F4] px-5 text-xs font-semibold text-[#1F2A24] transition-[transform,opacity] duration-150 hover:opacity-90 disabled:opacity-45"
                >
                  {downloading ? (
                    <>
                      <Loader2 size={15} className="animate-spin" aria-hidden />
                      <span>Mengunduh…</span>
                    </>
                  ) : isDownloaded ? (
                    <>
                      <Check size={15} aria-hidden />
                      <span>Tersimpan</span>
                    </>
                  ) : (
                    <>
                      <Download size={15} aria-hidden />
                      <span>Unduh Foto</span>
                    </>
                  )}
                </button>

                {canDelete && (
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(true)}
                    aria-label="Hapus foto ini"
                    className="album-press inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-full border border-white/15 bg-[#171C19] px-3.5 text-xs font-semibold text-[#C9CFCB] transition-[transform,background-color,color,border-color] duration-150 hover:border-[#E06D5E]/40 hover:bg-[#2A1715] hover:text-[#F4B4AA]"
                  >
                    <Trash2 size={15} aria-hidden />
                    <span>Hapus</span>
                  </button>
                )}
              </>
            )}
          </div>
        </div>
      </footer>
    </div>
  )
}
