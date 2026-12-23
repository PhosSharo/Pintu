/**
 * Galeri Pinterest Masonry & Aliran Foto Editorial untuk Album Acara (`/a/:slug`).
 *
 * Mendukung dua mode tampilan lewat tombol ikon 2-opsi pada sub-bar galeri:
 * 1. `grid` (default di ponsel & desktop): Pinterest-style staggered masonry — 2 kolom di ponsel
 *    (`gap-2.5`, `rounded-xl`, nol teks di atas foto), 3 kolom di tablet, 4 kolom di desktop
 *    (`max-w-6xl`, `gap-4`, scrim bawah halus dengan nama kontributor + unduh cepat saat hover
 *    kursor halus tanpa pergeseran layout).
 * 2. `feed` (aliran foto editorial): kartu foto `rounded-2xl` langsung di atas kanvas gading
 *    hangat (`bg-canvas`), dengan sidebar kenangan sticky di kanan pada layar tablet/desktop.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  Camera,
  Check,
  Download,
  Loader2,
  RefreshCw,
  RotateCcw,
  Trash2,
  X,
} from 'lucide-react'
import { albumStorage } from '../../data/albumStorage'
import { initials } from '../../lib/format'
import {
  buildSinglePhotoDownloadName,
  clampMasonryAspectRatio,
  clampPhotoAspectRatio,
  distributeMasonryColumns,
  formatSocialPostTime,
  type AlbumViewMode,
} from './helpers'
import { getAlbumFilmPreset } from './imagePipeline'
import type { AlbumPhoto } from './types'
import type { AlbumUploadQueueItem } from './useAlbumUploadQueue'

export interface AlbumPhotoFeedProps {
  slug: string
  viewMode: AlbumViewMode
  photos: readonly AlbumPhoto[]
  queuedItems: readonly AlbumUploadQueueItem[]
  currentParticipantId: string | null
  currentParticipantName: string
  loading: boolean
  loadingMore: boolean
  hasMore: boolean
  error: string | null
  selectMode: boolean
  selectedIds: ReadonlySet<string>
  emptyTitle: string
  emptyHint: string
  canResetFilter?: boolean
  desktopSidebar?: ReactNode
  onResetFilter?: () => void
  onRetry: () => void
  onLoadMore: () => void
  onToggleSelect: (photoId: string) => void
  onOpenLightbox: (photos: readonly AlbumPhoto[], index: number) => void
  onDeletePhoto: (photo: AlbumPhoto) => Promise<boolean>
  onRetryUpload: (localId: string) => void
  onDismissUpload: (localId: string) => void
  onOpenPostSheet: () => void
  onNotify: (text: string, tone?: 'neutral' | 'warn' | 'success') => void
}

type MasonryEntry =
  | { kind: 'upload'; item: AlbumUploadQueueItem; aspectRatio: number }
  | { kind: 'photo'; photo: AlbumPhoto; photoIndex: number; aspectRatio: number }

const SKELETON_MASONRY_RATIOS = [0.76, 1.0, 0.72, 1.22, 0.82, 0.68, 1.08, 0.78] as const

function safeAssetUrl(relativePath: string | null | undefined): string {
  if (!relativePath) return ''
  try {
    return albumStorage.getPublicUrl(relativePath)
  } catch {
    return ''
  }
}

function readMasonryColumnCount(): number {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return 2
  }
  if (window.matchMedia('(min-width: 1024px)').matches) return 4
  if (window.matchMedia('(min-width: 768px)').matches) return 3
  return 2
}

function useMasonryColumnCount(): number {
  const [cols, setCols] = useState<number>(() => readMasonryColumnCount())

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return
    const lgQuery = window.matchMedia('(min-width: 1024px)')
    const mdQuery = window.matchMedia('(min-width: 768px)')

    const sync = () => {
      const next = lgQuery.matches ? 4 : mdQuery.matches ? 3 : 2
      setCols((prev) => (prev === next ? prev : next))
    }

    sync()
    lgQuery.addEventListener('change', sync)
    mdQuery.addEventListener('change', sync)
    return () => {
      lgQuery.removeEventListener('change', sync)
      mdQuery.removeEventListener('change', sync)
    }
  }, [])

  return cols
}

export default function AlbumPhotoFeed({
  slug,
  viewMode,
  photos,
  queuedItems,
  currentParticipantId,
  currentParticipantName,
  loading,
  loadingMore,
  hasMore,
  error,
  selectMode,
  selectedIds,
  emptyTitle,
  emptyHint,
  canResetFilter = false,
  desktopSidebar,
  onResetFilter,
  onRetry,
  onLoadMore,
  onToggleSelect,
  onOpenLightbox,
  onDeletePhoto,
  onRetryUpload,
  onDismissUpload,
  onOpenPostSheet,
  onNotify,
}: AlbumPhotoFeedProps) {
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null)
  const [deletingId, setDeletingId] = useState<string | null>(null)
  const [downloadingId, setDownloadingId] = useState<string | null>(null)
  const [downloadedId, setDownloadedId] = useState<string | null>(null)

  const columnCount = useMasonryColumnCount()
  const sentinelRef = useRef<HTMLDivElement>(null)
  const downloadTimerRef = useRef<number | null>(null)
  const onLoadMoreRef = useRef(onLoadMore)
  onLoadMoreRef.current = onLoadMore

  useEffect(() => {
    return () => {
      if (downloadTimerRef.current !== null) window.clearTimeout(downloadTimerRef.current)
    }
  }, [])

  // Sentinel IntersectionObserver untuk paginasi mulus di Masonry maupun Feed.
  useEffect(() => {
    const node = sentinelRef.current
    if (!node || !hasMore || loading || loadingMore) return
    if (typeof IntersectionObserver === 'undefined') return

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          onLoadMoreRef.current()
        }
      },
      { rootMargin: '360px 0px' },
    )
    observer.observe(node)
    return () => observer.disconnect()
  }, [hasMore, loading, loadingMore, photos.length, viewMode])

  const masonryColumns = useMemo(() => {
    if (viewMode !== 'grid') return []
    const entries: MasonryEntry[] = []
    for (const item of queuedItems) {
      entries.push({ kind: 'upload', item, aspectRatio: 0.8 })
    }
    for (let i = 0; i < photos.length; i++) {
      const photo = photos[i]
      entries.push({
        kind: 'photo',
        photo,
        photoIndex: i,
        aspectRatio: clampMasonryAspectRatio(photo.width, photo.height),
      })
    }
    return distributeMasonryColumns(entries, columnCount, (entry) => entry.aspectRatio)
  }, [columnCount, photos, queuedItems, viewMode])

  const skeletonColumns = useMemo(
    () => distributeMasonryColumns(SKELETON_MASONRY_RATIOS, columnCount, (ratio) => ratio),
    [columnCount],
  )

  const handleDownloadPhoto = async (photo: AlbumPhoto, index: number) => {
    const fullUrl = safeAssetUrl(photo.storagePath)
    if (!fullUrl || downloadingId) return
    setDownloadingId(photo.id)

    try {
      const response = await fetch(fullUrl, { mode: 'cors', credentials: 'omit' })
      if (!response.ok) throw new Error('fetch-failed')
      const blob = await response.blob()
      const filename = buildSinglePhotoDownloadName({
        slug,
        contributorName: photo.participantName,
        index: index + 1,
        storagePath: photo.storagePath,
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

      setDownloadedId(photo.id)
      if (downloadTimerRef.current !== null) window.clearTimeout(downloadTimerRef.current)
      downloadTimerRef.current = window.setTimeout(() => setDownloadedId(null), 2200)
    } catch {
      const fallbackFilename = buildSinglePhotoDownloadName({
        slug,
        contributorName: photo.participantName,
        index: index + 1,
        storagePath: photo.storagePath,
      })
      const anchor = document.createElement('a')
      anchor.href = fullUrl
      anchor.download = fallbackFilename
      anchor.target = '_blank'
      anchor.rel = 'noopener noreferrer'
      document.body.appendChild(anchor)
      anchor.click()
      anchor.remove()
      onNotify('Foto dibuka di tab baru — simpan langsung dari sana.', 'neutral')
    } finally {
      setDownloadingId(null)
    }
  }

  const handleConfirmDelete = async (photo: AlbumPhoto) => {
    if (deletingId) return
    setDeletingId(photo.id)
    const ok = await onDeletePhoto(photo)
    setDeletingId(null)
    if (ok) {
      setConfirmDeleteId(null)
    }
  }

  const hasAnyContent = queuedItems.length > 0 || photos.length > 0

  const renderFeedLayout = (leftContent: ReactNode) => (
    <div className="mx-auto max-w-6xl px-4 md:px-6">
      <div
        className={
          desktopSidebar
            ? 'md:grid md:grid-cols-[minmax(0,540px)_288px] md:justify-center md:gap-8 lg:gap-10'
            : 'mx-auto max-w-[540px]'
        }
      >
        <div className="min-w-0">{leftContent}</div>
        {desktopSidebar}
      </div>
    </div>
  )

  const renderErrorBox = () => (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-absent-text/20 bg-absent-bg/85 px-4 py-3.5 text-xs text-absent-text">
      <span className="font-medium">{error}</span>
      <button
        type="button"
        onClick={onRetry}
        className="album-press inline-flex min-h-[36px] items-center gap-1.5 rounded-full border border-absent-text/20 bg-surface px-3.5 font-semibold text-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-solid/40 focus-visible:ring-offset-2"
      >
        <RefreshCw size={13} aria-hidden />
        Muat Ulang
      </button>
    </div>
  )

  const renderEmptyCard = () => (
    <div className="album-enter mx-auto max-w-sm py-14 text-center">
      <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-full border border-primary-solid/20 bg-primary-bg/70 text-primary-text">
        <Camera size={20} strokeWidth={1.8} aria-hidden />
      </span>
      <p className="mt-4 font-display text-xl font-normal leading-snug text-ink">{emptyTitle}</p>
      <p className="mx-auto mt-1.5 max-w-xs text-xs leading-relaxed text-mute">{emptyHint}</p>
      <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
        {canResetFilter && onResetFilter ? (
          <button
            type="button"
            onClick={onResetFilter}
            className="album-press inline-flex min-h-[42px] items-center justify-center rounded-full border border-line bg-surface px-5 text-xs font-semibold text-ink transition-[transform,background-color] duration-150 hover:bg-subtle focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-solid/40 focus-visible:ring-offset-2"
          >
            Tampilkan semua foto
          </button>
        ) : (
          <button
            type="button"
            onClick={onOpenPostSheet}
            className="album-press inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-full bg-primary-solid px-5 text-xs font-semibold text-white transition-[transform,opacity] duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-solid/40 focus-visible:ring-offset-2"
          >
            <Camera size={14} aria-hidden />
            Bagikan Foto Pertama
          </button>
        )}
      </div>
    </div>
  )

  const renderPagination = () =>
    hasMore ? (
      <div className="mt-7 flex flex-col items-center gap-3">
        <div ref={sentinelRef} className="h-1 w-full" aria-hidden />
        <button
          type="button"
          disabled={loadingMore}
          onClick={onLoadMore}
          className="album-press inline-flex min-h-[40px] items-center justify-center gap-2 rounded-full border border-line bg-surface px-5 text-xs font-semibold text-ink transition-[transform,background-color,opacity] duration-150 hover:bg-subtle focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-solid/40 focus-visible:ring-offset-2 disabled:opacity-50"
        >
          {loadingMore ? (
            <>
              <Loader2 size={13} className="animate-spin text-primary-text" aria-hidden />
              Memuat foto lainnya…
            </>
          ) : (
            'Muat lebih banyak'
          )}
        </button>
      </div>
    ) : null

  if (error && !hasAnyContent) {
    if (viewMode === 'feed') {
      return renderFeedLayout(<div className="py-6">{renderErrorBox()}</div>)
    }
    return <div className="mx-auto max-w-md px-4 py-10">{renderErrorBox()}</div>
  }

  // Kerangka muat awal
  if (loading && !hasAnyContent) {
    if (viewMode === 'grid') {
      return (
        <div className="mx-auto max-w-6xl px-4 md:px-6" aria-label="Memuat galeri foto">
          <div className="flex items-start gap-2.5 md:gap-4">
            {skeletonColumns.map((column, colIdx) => (
              <div key={colIdx} className="flex min-w-0 flex-1 flex-col gap-2.5 md:gap-4">
                {column.map(({ item: ratio, originalIndex }) => (
                  <div
                    key={originalIndex}
                    className="album-skeleton w-full rounded-xl"
                    style={{ aspectRatio: String(ratio) }}
                  />
                ))}
              </div>
            ))}
          </div>
        </div>
      )
    }

    return renderFeedLayout(
      <div className="space-y-7 md:space-y-9" aria-label="Memuat linimasa foto">
        {[0, 1].map((idx) => (
          <div key={idx}>
            <div className="mb-2.5 flex items-center gap-2.5 px-0.5">
              <div className="album-skeleton h-8 w-8 rounded-full" />
              <div className="space-y-1.5">
                <div className="album-skeleton h-3 w-28 rounded-full" />
                <div className="album-skeleton h-2.5 w-20 rounded-full" />
              </div>
            </div>
            <div className="album-skeleton aspect-[4/5] w-full rounded-2xl" />
          </div>
        ))}
      </div>,
    )
  }

  // Keadaan kosong tenang
  if (!hasAnyContent) {
    if (viewMode === 'feed') {
      return renderFeedLayout(renderEmptyCard())
    }
    return <div className="px-4">{renderEmptyCard()}</div>
  }

  if (viewMode === 'grid') {
    /* =================== MODE MASONRY (DEFAULT PINTEREST) =================== */
    return (
      <div className="mx-auto max-w-6xl px-4 md:px-6">
        {error && <div className="mb-3">{renderErrorBox()}</div>}

        <div className="flex items-start gap-2.5 md:gap-4">
          {masonryColumns.map((column, colIdx) => (
            <div key={colIdx} className="flex min-w-0 flex-1 flex-col gap-2.5 md:gap-4">
              {column.map(({ item: entry }) => {
                if (entry.kind === 'upload') {
                  return (
                    <MasonryUploadTile
                      key={entry.item.localId}
                      item={entry.item}
                      onRetry={onRetryUpload}
                      onDismiss={onDismissUpload}
                    />
                  )
                }

                const { photo, photoIndex, aspectRatio } = entry
                const thumbUrl =
                  safeAssetUrl(photo.thumbPath) || safeAssetUrl(photo.storagePath)
                const fullUrl = safeAssetUrl(photo.storagePath)
                const isSelected = selectedIds.has(photo.id)
                const isDownloading = downloadingId === photo.id
                const isDownloaded = downloadedId === photo.id

                return (
                  <div
                    key={photo.id}
                    style={{ aspectRatio: String(aspectRatio) }}
                    className={`album-masonry-card relative w-full overflow-hidden rounded-xl bg-subtle ${
                      selectMode && isSelected
                        ? 'ring-2 ring-primary-solid ring-offset-2 ring-offset-canvas'
                        : ''
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        if (selectMode) {
                          onToggleSelect(photo.id)
                        } else {
                          onOpenLightbox(photos, photoIndex)
                        }
                      }}
                      aria-label={
                        selectMode
                          ? `${isSelected ? 'Batalkan pilihan' : 'Pilih'} foto oleh ${photo.participantName}`
                          : `Lihat foto oleh ${photo.participantName}`
                      }
                      aria-pressed={selectMode ? isSelected : undefined}
                      className="album-press block h-full w-full focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary-solid/60"
                    >
                      {thumbUrl ? (
                        <img
                          src={thumbUrl}
                          alt={`Foto oleh ${photo.participantName}`}
                          width={photo.width}
                          height={photo.height}
                          loading="lazy"
                          decoding="async"
                          className="album-masonry-img h-full w-full object-cover"
                        />
                      ) : (
                        <span className="flex h-full w-full items-center justify-center text-xs text-mute">
                          Foto
                        </span>
                      )}
                    </button>

                    {/* Scrim hover halus khusus perangkat kursor halus desktop (tanpa layout shift) */}
                    {!selectMode && (
                      <div className="album-masonry-scrim pointer-events-none absolute inset-x-0 bottom-0 hidden items-end justify-between gap-2 bg-gradient-to-t from-ink/75 via-ink/30 to-transparent px-3 pb-2.5 pt-8 md:flex">
                        <span className="min-w-0 flex-1 truncate text-xs font-medium text-[#FAF7F4]">
                          {photo.participantName}
                        </span>
                        {fullUrl && (
                          <button
                            type="button"
                            disabled={isDownloading}
                            onClick={() => void handleDownloadPhoto(photo, photoIndex)}
                            aria-label={`Unduh foto oleh ${photo.participantName}`}
                            title="Unduh foto"
                            className="album-press pointer-events-auto flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#FAF7F4]/92 text-ink transition-[transform,background-color] duration-150 hover:bg-[#FAF7F4] focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-solid disabled:opacity-60"
                          >
                            {isDownloading ? (
                              <Loader2 size={13} className="animate-spin text-primary-text" aria-hidden />
                            ) : isDownloaded ? (
                              <Check size={13} className="text-primary-text" aria-hidden />
                            ) : (
                              <Download size={13} aria-hidden />
                            )}
                          </button>
                        )}
                      </div>
                    )}

                    {/* Lingkaran centang halus khusus saat multi-pilih desktop aktif */}
                    {selectMode && (
                      <span
                        aria-hidden
                        className={`pointer-events-none absolute right-2.5 top-2.5 hidden h-6 w-6 items-center justify-center rounded-full border transition-[background-color,border-color] duration-150 md:flex ${
                          isSelected
                            ? 'border-primary-solid bg-primary-solid text-white'
                            : 'border-white/85 bg-ink/35 text-transparent'
                        }`}
                      >
                        <Check size={13} strokeWidth={2.75} />
                      </span>
                    )}
                  </div>
                )
              })}
            </div>
          ))}
        </div>

        {renderPagination()}
      </div>
    )
  }

  /* =================== MODE FEED (ALIRAN EDITORIAL + SIDEBAR DESKTOP) =================== */
  return renderFeedLayout(
    <div>
      {error && <div className="mb-4">{renderErrorBox()}</div>}

      <div className="space-y-7 md:space-y-9">
        {/* Postingan optimis yang sedang diunggah */}
        {queuedItems.map((item) => (
          <FeedUploadCard
            key={item.localId}
            item={item}
            authorName={currentParticipantName}
            onRetry={onRetryUpload}
            onDismiss={onDismissUpload}
          />
        ))}

        {/* Aliran postingan foto langsung di atas kanvas gading hangat */}
        {photos.map((photo, index) => {
          const fullUrl = safeAssetUrl(photo.storagePath)
          const thumbUrl = safeAssetUrl(photo.thumbPath)
          const mediaUrl = fullUrl || thumbUrl
          const preset = getAlbumFilmPreset(photo.filterUsed)
          const timeLabel = formatSocialPostTime(photo.createdAt)
          const aspectRatio = clampPhotoAspectRatio(photo.width, photo.height)
          const isMine =
            photo.isMine === true ||
            (currentParticipantId !== null && photo.participantId === currentParticipantId)
          const isConfirmingDelete = confirmDeleteId === photo.id
          const isDeleting = deletingId === photo.id
          const isDownloading = downloadingId === photo.id
          const isDownloaded = downloadedId === photo.id
          const isSelected = selectedIds.has(photo.id)
          const avatarLetters = initials(photo.participantName) || 'T'

          return (
            <article key={photo.id}>
              {/* Header kontributor ringkas ala editorial Instagram */}
              <header className="mb-2.5 flex items-center justify-between gap-2.5 px-0.5">
                <div className="flex min-w-0 items-center gap-2.5">
                  <span
                    aria-hidden
                    className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary-bg/85 text-[11px] font-semibold text-primary-text ring-1 ring-primary-solid/15"
                  >
                    {avatarLetters}
                  </span>
                  <div className="min-w-0">
                    <p className="truncate text-[13.5px] font-semibold leading-tight text-ink">
                      {photo.participantName}
                    </p>
                    <p className="mt-0.5 truncate text-[11.5px] leading-tight text-mute tabular-nums">
                      {timeLabel ? `${timeLabel} · ${preset.label}` : preset.label}
                    </p>
                  </div>
                </div>

                {selectMode && (
                  <button
                    type="button"
                    onClick={() => onToggleSelect(photo.id)}
                    aria-label={
                      isSelected
                        ? `Batalkan pilihan foto oleh ${photo.participantName}`
                        : `Pilih foto oleh ${photo.participantName}`
                    }
                    aria-pressed={isSelected}
                    className={`hidden h-6 w-6 shrink-0 items-center justify-center rounded-full border transition-[background-color,border-color] duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-solid/40 focus-visible:ring-offset-2 md:flex ${
                      isSelected
                        ? 'border-primary-solid bg-primary-solid text-white'
                        : 'border-line bg-surface text-transparent hover:border-primary-solid/60'
                    }`}
                  >
                    <Check size={13} strokeWidth={2.75} aria-hidden />
                  </button>
                )}
              </header>

              {/* Foto rounded-2xl lembut langsung di atas kanvas kertas hangat */}
              <button
                type="button"
                onClick={() => {
                  if (selectMode) {
                    onToggleSelect(photo.id)
                  } else {
                    onOpenLightbox(photos, index)
                  }
                }}
                aria-label={
                  selectMode
                    ? `${isSelected ? 'Batalkan pilihan' : 'Pilih'} foto oleh ${photo.participantName}`
                    : `Buka foto oleh ${photo.participantName}`
                }
                style={{ aspectRatio: String(aspectRatio) }}
                className={`album-masonry-card relative block w-full overflow-hidden rounded-2xl bg-subtle shadow-soft focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-solid/40 focus-visible:ring-offset-2 ${
                  selectMode && isSelected
                    ? 'ring-2 ring-primary-solid ring-offset-2 ring-offset-canvas'
                    : ''
                }`}
              >
                {mediaUrl ? (
                  <img
                    src={mediaUrl}
                    alt={`Foto oleh ${photo.participantName}`}
                    width={photo.width}
                    height={photo.height}
                    loading="lazy"
                    decoding="async"
                    className="album-masonry-img h-full w-full object-cover"
                  />
                ) : (
                  <span className="flex h-full w-full items-center justify-center text-xs text-mute">
                    Foto tidak tersedia
                  </span>
                )}
              </button>

              {/* Aksi tenang di bawah foto */}
              <footer className="mt-2 flex items-center justify-between gap-2 px-0.5">
                <button
                  type="button"
                  disabled={isDownloading || !fullUrl}
                  onClick={() => void handleDownloadPhoto(photo, index)}
                  className="album-press inline-flex min-h-[34px] items-center gap-1.5 rounded-full px-2.5 text-xs font-medium text-mute transition-[transform,background-color,color] duration-150 hover:bg-subtle hover:text-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-solid/40 focus-visible:ring-offset-2 disabled:opacity-45"
                >
                  {isDownloading ? (
                    <>
                      <Loader2 size={13} className="animate-spin text-primary-text" aria-hidden />
                      <span>Mengunduh…</span>
                    </>
                  ) : isDownloaded ? (
                    <>
                      <Check size={13} className="text-primary-text" aria-hidden />
                      <span className="text-primary-text">Tersimpan</span>
                    </>
                  ) : (
                    <>
                      <Download size={13} aria-hidden />
                      <span>Unduh</span>
                    </>
                  )}
                </button>

                {isMine &&
                  (isConfirmingDelete ? (
                    <div
                      role="alertdialog"
                      aria-label="Konfirmasi hapus foto"
                      className="flex items-center gap-1.5"
                    >
                      <span className="text-xs font-medium text-mute">Hapus foto ini?</span>
                      <button
                        type="button"
                        disabled={isDeleting}
                        onClick={() => setConfirmDeleteId(null)}
                        className="album-press min-h-[32px] rounded-full border border-line bg-surface px-3 text-xs font-semibold text-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-solid/40 focus-visible:ring-offset-2 disabled:opacity-50"
                      >
                        Batal
                      </button>
                      <button
                        type="button"
                        disabled={isDeleting}
                        onClick={() => void handleConfirmDelete(photo)}
                        className="album-press inline-flex min-h-[32px] items-center gap-1 rounded-full bg-absent-solid px-3 text-xs font-semibold text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-solid/40 focus-visible:ring-offset-2 disabled:opacity-50"
                      >
                        {isDeleting && <Loader2 size={12} className="animate-spin" aria-hidden />}
                        Hapus
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(photo.id)}
                      aria-label="Hapus foto ini"
                      className="album-press inline-flex min-h-[34px] items-center gap-1.5 rounded-full px-2.5 text-xs font-medium text-mute transition-[transform,background-color,color] duration-150 hover:bg-absent-bg hover:text-absent-text focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-solid/40 focus-visible:ring-offset-2"
                    >
                      <Trash2 size={13} aria-hidden />
                      <span>Hapus</span>
                    </button>
                  ))}
              </footer>
            </article>
          )
        })}
      </div>

      {renderPagination()}
    </div>,
  )
}

function FeedUploadCard({
  item,
  authorName,
  onRetry,
  onDismiss,
}: {
  item: AlbumUploadQueueItem
  authorName: string
  onRetry: (localId: string) => void
  onDismiss: (localId: string) => void
}) {
  const isError = item.status === 'error'
  const isQuotaError = item.errorCode === 'QUOTA_FULL'
  const preset = getAlbumFilmPreset(item.filterUsed)
  const statusLabel = isError
    ? 'Gagal diunggah'
    : item.status === 'processing'
      ? 'Memproses…'
      : item.status === 'uploading'
        ? 'Mengunggah…'
        : 'Menunggu…'

  return (
    <article>
      <header className="mb-2.5 flex items-center justify-between gap-2.5 px-0.5">
        <div className="flex min-w-0 items-center gap-2.5">
          <span
            aria-hidden
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary-bg/85 text-[11px] font-semibold text-primary-text"
          >
            {initials(authorName) || 'T'}
          </span>
          <div className="min-w-0">
            <p className="truncate text-[13.5px] font-semibold leading-tight text-ink">
              {authorName}
            </p>
            <p
              className={`mt-0.5 inline-flex items-center gap-1 text-[11.5px] font-medium leading-tight ${
                isError ? 'text-absent-text' : 'text-primary-text'
              }`}
            >
              {!isError && <Loader2 size={11} className="animate-spin" aria-hidden />}
              <span>
                {statusLabel} · {preset.label}
              </span>
            </p>
          </div>
        </div>
      </header>

      <div
        className={`album-masonry-card relative aspect-[4/5] w-full overflow-hidden rounded-2xl bg-subtle ${
          isError ? 'ring-1 ring-absent-text/35' : ''
        }`}
      >
        <img
          src={item.previewUrl}
          alt="Pratinjau foto yang sedang diunggah"
          className={`h-full w-full object-cover ${isError ? 'opacity-45' : 'opacity-85'}`}
        />
        {!isError && (
          <div className="absolute inset-x-0 bottom-0 h-1 bg-surface/75">
            <div
              className="album-progress-fill h-full w-full bg-primary-solid"
              style={{ transform: `scaleX(${Math.max(0.12, item.progress / 100)})` }}
            />
          </div>
        )}
      </div>

      {isError && (
        <footer className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-absent-bg/70 px-3.5 py-2.5">
          <p className="min-w-0 flex-1 text-xs font-medium text-absent-text">
            {item.errorMessage ?? 'Gagal mengunggah foto.'}
          </p>
          <div className="flex shrink-0 items-center gap-1.5">
            {!isQuotaError && (
              <button
                type="button"
                onClick={() => onRetry(item.localId)}
                className="album-press inline-flex min-h-[32px] items-center gap-1 rounded-full bg-primary-solid px-3 text-xs font-semibold text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-solid/40 focus-visible:ring-offset-2"
              >
                <RotateCcw size={12} aria-hidden />
                Coba lagi
              </button>
            )}
            <button
              type="button"
              onClick={() => onDismiss(item.localId)}
              aria-label="Hapus dari antrean"
              className="album-press flex h-[32px] w-[32px] items-center justify-center rounded-full border border-line bg-surface text-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-solid/40 focus-visible:ring-offset-2"
            >
              <X size={13} aria-hidden />
            </button>
          </div>
        </footer>
      )}
    </article>
  )
}

function MasonryUploadTile({
  item,
  onRetry,
  onDismiss,
}: {
  item: AlbumUploadQueueItem
  onRetry: (localId: string) => void
  onDismiss: (localId: string) => void
}) {
  const isError = item.status === 'error'
  const isQuotaError = item.errorCode === 'QUOTA_FULL'

  return (
    <div className="album-masonry-card relative aspect-[4/5] w-full overflow-hidden rounded-xl bg-subtle">
      <img
        src={item.previewUrl}
        alt="Foto sedang diunggah"
        className={`h-full w-full object-cover ${isError ? 'opacity-40' : 'opacity-80'}`}
      />

      {isError ? (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-1.5 bg-surface/92 p-3 text-center">
          {!isQuotaError && (
            <button
              type="button"
              onClick={() => onRetry(item.localId)}
              className="album-press inline-flex min-h-[32px] items-center gap-1 rounded-full bg-primary-solid px-3 text-[11px] font-semibold text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-solid/40 focus-visible:ring-offset-2"
            >
              <RotateCcw size={11} aria-hidden />
              Ulangi
            </button>
          )}
          <button
            type="button"
            onClick={() => onDismiss(item.localId)}
            className="album-press rounded-full px-2 py-1 text-[11px] font-semibold text-absent-text focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-solid/40 focus-visible:ring-offset-2"
          >
            Hapus
          </button>
        </div>
      ) : (
        <>
          <span className="absolute left-2.5 top-2.5 inline-flex h-7 w-7 items-center justify-center rounded-full bg-surface/95 text-primary-text shadow-soft">
            <Loader2 size={13} className="animate-spin" aria-hidden />
          </span>
          <div className="absolute inset-x-0 bottom-0 h-1 bg-surface/75">
            <div
              className="album-progress-fill h-full w-full bg-primary-solid"
              style={{ transform: `scaleX(${Math.max(0.12, item.progress / 100)})` }}
            />
          </div>
        </>
      )}
    </div>
  )
}
