/**
 * Aliran foto sosial bergaya Instagram / Facebook untuk Album Acara (`/a/:slug`).
 *
 * Mendukung dua mode tampilan yang bisa diganti kapan saja:
 * 1. `feed` (default ponsel): kartu posting sosial bersih — avatar kecil + satu nama
 *    tebal + waktu singkat + chip tone halus, foto penuh berasio alami (dijepit 4:5..16:9),
 *    dan footer minimal (`Unduh` satuan + `Hapus` 2-ketukan khusus milik sendiri).
 * 2. `grid` (Instagram 3 kolom rapat di ponsel / 4–5 kolom di desktop): thumbnail murni
 *    tanpa bingkai Polaroid dan tanpa label teks menumpuk; metadata tampil bersih di Lightbox.
 */
import { useEffect, useRef, useState } from 'react'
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
  clampPhotoAspectRatio,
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

function safeAssetUrl(relativePath: string | null | undefined): string {
  if (!relativePath) return ''
  try {
    return albumStorage.getPublicUrl(relativePath)
  } catch {
    return ''
  }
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

  const sentinelRef = useRef<HTMLDivElement>(null)
  const downloadTimerRef = useRef<number | null>(null)
  const onLoadMoreRef = useRef(onLoadMore)
  onLoadMoreRef.current = onLoadMore

  useEffect(() => {
    return () => {
      if (downloadTimerRef.current !== null) window.clearTimeout(downloadTimerRef.current)
    }
  }, [])

  // Sentinel IntersectionObserver untuk paginasi mulus di Feed maupun Grid.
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

  if (error && !hasAnyContent) {
    return (
      <div className="mx-auto max-w-[540px] px-4 py-8">
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-absent-text/25 bg-absent-bg px-4 py-3.5 text-xs text-absent-text">
          <span className="font-medium">{error}</span>
          <button
            type="button"
            onClick={onRetry}
            className="album-press inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-absent-text/20 bg-surface px-3 font-semibold text-ink"
          >
            <RefreshCw size={13} aria-hidden />
            Muat Ulang
          </button>
        </div>
      </div>
    )
  }

  // Kerangka muat awal
  if (loading && !hasAnyContent) {
    if (viewMode === 'grid') {
      return (
        <div
          className="mx-auto grid max-w-[960px] grid-cols-3 gap-0.5 md:grid-cols-4 md:gap-1.5 md:px-4 lg:grid-cols-5"
          aria-label="Memuat galeri foto"
        >
          {[0, 1, 2, 3, 4, 5, 6, 7, 8].map((idx) => (
            <div key={idx} className="album-skeleton aspect-square md:rounded-md" />
          ))}
        </div>
      )
    }

    return (
      <div
        className="mx-auto max-w-[540px] space-y-2.5 md:space-y-5 md:px-4"
        aria-label="Memuat linimasa foto"
      >
        {[0, 1].map((idx) => (
          <div
            key={idx}
            className="overflow-hidden border-y border-line bg-surface md:rounded-2xl md:border"
          >
            <div className="flex items-center gap-2.5 px-3.5 py-2.5">
              <div className="album-skeleton h-8 w-8 rounded-full" />
              <div className="space-y-1.5">
                <div className="album-skeleton h-3 w-28 rounded-full" />
              </div>
            </div>
            <div className="album-skeleton aspect-[4/5] w-full" />
            <div className="flex items-center gap-3 px-3.5 py-3">
              <div className="album-skeleton h-4 w-16 rounded-full" />
            </div>
          </div>
        ))}
      </div>
    )
  }

  // Keadaan kosong ramah — mengundang tindakan tanpa CTA duplikat
  if (!hasAnyContent) {
    return (
      <div className="mx-auto max-w-[540px] px-4 py-12 text-center">
        <div className="rounded-2xl border border-line bg-surface px-6 py-10">
          <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-primary-bg text-primary-text">
            <Camera size={22} aria-hidden />
          </span>
          <p className="mt-3.5 text-base font-semibold text-ink">{emptyTitle}</p>
          <p className="mx-auto mt-1 max-w-xs text-xs leading-relaxed text-mute">{emptyHint}</p>
          <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
            {canResetFilter && onResetFilter ? (
              <button
                type="button"
                onClick={onResetFilter}
                className="album-press inline-flex min-h-[42px] items-center justify-center rounded-full border border-line bg-canvas px-4 text-xs font-semibold text-ink hover:bg-subtle"
              >
                Tampilkan semua foto
              </button>
            ) : (
              <button
                type="button"
                onClick={onOpenPostSheet}
                className="album-press inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-full bg-primary-solid px-5 text-xs font-semibold text-white"
              >
                <Camera size={15} aria-hidden />
                Tambah Foto Pertama
              </button>
            )}
          </div>
        </div>
      </div>
    )
  }

  return (
    <div>
      {/* Peringatan galat inline bila sebagian data sudah tampil */}
      {error && (
        <div className="mx-auto mb-3 max-w-[540px] px-4">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-absent-text/25 bg-absent-bg px-3.5 py-2.5 text-xs text-absent-text">
            <span>{error}</span>
            <button
              type="button"
              onClick={onRetry}
              className="album-press inline-flex items-center gap-1 rounded-lg bg-surface px-2.5 py-1 font-semibold text-ink"
            >
              <RefreshCw size={12} aria-hidden />
              Ulangi
            </button>
          </div>
        </div>
      )}

      {viewMode === 'feed' ? (
        /* ============================ MODE FEED ============================ */
        <div className="mx-auto max-w-[540px] space-y-2.5 md:space-y-5 md:px-4">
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

          {/* Aliran postingan foto */}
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
              <article
                key={photo.id}
                className={`overflow-hidden border-y bg-surface md:rounded-2xl md:border ${
                  selectMode && isSelected ? 'border-primary-solid' : 'border-line'
                }`}
              >
                {/* Header Post: avatar kecil + satu nama kontributor tebal + waktu + chip tone */}
                <header className="flex items-center justify-between gap-2.5 px-3.5 py-2.5">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <span
                      aria-hidden
                      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary-bg text-[11px] font-bold text-primary-text"
                    >
                      {avatarLetters}
                    </span>
                    <div className="flex min-w-0 items-baseline gap-1.5">
                      <span className="truncate text-[13.5px] font-semibold text-ink">
                        {photo.participantName}
                      </span>
                      {timeLabel && (
                        <span className="shrink-0 text-xs tabular-nums text-mute">
                          · {timeLabel}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    <span className="rounded-full bg-subtle px-2.5 py-0.5 text-[11px] font-medium text-mute">
                      {preset.label}
                    </span>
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
                        className={`hidden h-6 w-6 items-center justify-center rounded-full border transition-[background-color,border-color] duration-150 md:flex ${
                          isSelected
                            ? 'border-primary-solid bg-primary-solid text-white'
                            : 'border-line bg-canvas text-transparent hover:border-primary-solid/60'
                        }`}
                      >
                        <Check size={13} strokeWidth={2.75} aria-hidden />
                      </button>
                    )}
                  </div>
                </header>

                {/* Media foto penuh edge-to-edge dengan rasio dijepit aman (tanpa CLS) */}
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
                  className="block w-full bg-subtle focus:outline-none"
                >
                  <div
                    className="relative w-full overflow-hidden bg-subtle"
                    style={{ aspectRatio: String(aspectRatio) }}
                  >
                    {mediaUrl ? (
                      <img
                        src={mediaUrl}
                        alt={`Foto oleh ${photo.participantName}`}
                        width={photo.width}
                        height={photo.height}
                        loading="lazy"
                        decoding="async"
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center text-xs text-mute">
                        Foto tidak tersedia
                      </div>
                    )}
                  </div>
                </button>

                {/* Footer minimal: Unduh satuan + Hapus inline 2-ketukan (khusus foto sendiri) */}
                <footer className="flex items-center justify-between gap-2 px-2.5 py-1.5">
                  <button
                    type="button"
                    disabled={isDownloading || !fullUrl}
                    onClick={() => void handleDownloadPhoto(photo, index)}
                    className="album-press inline-flex min-h-[38px] items-center gap-1.5 rounded-lg px-2.5 text-xs font-semibold text-mute transition-[transform,background-color,color] duration-150 hover:bg-subtle hover:text-ink disabled:opacity-45"
                  >
                    {isDownloading ? (
                      <>
                        <Loader2 size={14} className="animate-spin text-primary-text" aria-hidden />
                        <span>Mengunduh…</span>
                      </>
                    ) : isDownloaded ? (
                      <>
                        <Check size={14} className="text-primary-text" aria-hidden />
                        <span className="text-primary-text">Tersimpan</span>
                      </>
                    ) : (
                      <>
                        <Download size={14} aria-hidden />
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
                        <span className="text-xs font-medium text-mute">Hapus?</span>
                        <button
                          type="button"
                          disabled={isDeleting}
                          onClick={() => setConfirmDeleteId(null)}
                          className="album-press min-h-[34px] rounded-lg border border-line bg-canvas px-2.5 text-xs font-semibold text-ink disabled:opacity-50"
                        >
                          Batal
                        </button>
                        <button
                          type="button"
                          disabled={isDeleting}
                          onClick={() => void handleConfirmDelete(photo)}
                          className="album-press inline-flex min-h-[34px] items-center gap-1 rounded-lg bg-absent-solid px-3 text-xs font-semibold text-white disabled:opacity-50"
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
                        className="album-press inline-flex min-h-[38px] items-center gap-1.5 rounded-lg px-2.5 text-xs font-semibold text-mute transition-[transform,background-color,color] duration-150 hover:bg-absent-bg hover:text-absent-text"
                      >
                        <Trash2 size={14} aria-hidden />
                        <span>Hapus</span>
                      </button>
                    ))}
                </footer>
              </article>
            )
          })}
        </div>
      ) : (
        /* ============================ MODE GRID ============================ */
        <div className="mx-auto grid max-w-[960px] grid-cols-3 gap-0.5 md:grid-cols-4 md:gap-1.5 md:px-4 lg:grid-cols-5">
          {queuedItems.map((item) => (
            <GridUploadTile
              key={item.localId}
              item={item}
              onRetry={onRetryUpload}
              onDismiss={onDismissUpload}
            />
          ))}

          {photos.map((photo, index) => {
            const thumbUrl = safeAssetUrl(photo.thumbPath) || safeAssetUrl(photo.storagePath)
            const isSelected = selectedIds.has(photo.id)

            return (
              <button
                key={photo.id}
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
                    : `Lihat foto oleh ${photo.participantName}`
                }
                aria-pressed={selectMode ? isSelected : undefined}
                className={`album-grid-tile relative aspect-square overflow-hidden bg-subtle focus:outline-none md:rounded-md ${
                  selectMode && isSelected ? 'ring-2 ring-inset ring-primary-solid' : ''
                }`}
              >
                {thumbUrl ? (
                  <img
                    src={thumbUrl}
                    alt={`Foto oleh ${photo.participantName}`}
                    width={photo.width}
                    height={photo.height}
                    loading="lazy"
                    decoding="async"
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <span className="flex h-full w-full items-center justify-center text-xs text-mute">
                    Foto
                  </span>
                )}

                {/* Lingkaran centang halus khusus saat multi-pilih desktop aktif */}
                {selectMode && (
                  <span
                    aria-hidden
                    className={`pointer-events-none absolute right-2 top-2 hidden h-6 w-6 items-center justify-center rounded-full border transition-[background-color,border-color] duration-150 md:flex ${
                      isSelected
                        ? 'border-primary-solid bg-primary-solid text-white'
                        : 'border-white/80 bg-ink/30 text-transparent'
                    }`}
                  >
                    <Check size={13} strokeWidth={2.75} />
                  </span>
                )}
              </button>
            )
          })}
        </div>
      )}

      {/* Sentinel IntersectionObserver + tombol fallback Muat lebih banyak */}
      {hasMore && (
        <div className="mx-auto mt-6 flex max-w-[540px] flex-col items-center gap-3 px-4">
          <div ref={sentinelRef} className="h-1 w-full" aria-hidden />
          <button
            type="button"
            disabled={loadingMore}
            onClick={onLoadMore}
            className="album-press inline-flex min-h-[42px] items-center justify-center gap-2 rounded-full border border-line bg-surface px-5 text-xs font-semibold text-ink transition-[transform,background-color,opacity] duration-150 hover:bg-subtle disabled:opacity-50"
          >
            {loadingMore ? (
              <>
                <Loader2 size={14} className="animate-spin text-primary-text" aria-hidden />
                Memuat foto lainnya…
              </>
            ) : (
              'Muat lebih banyak'
            )}
          </button>
        </div>
      )}
    </div>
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
    <article
      className={`overflow-hidden border-y bg-surface md:rounded-2xl md:border ${
        isError ? 'border-absent-text/35' : 'border-primary-solid/35'
      }`}
    >
      <header className="flex items-center justify-between gap-2.5 px-3.5 py-2.5">
        <div className="flex min-w-0 items-center gap-2.5">
          <span
            aria-hidden
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary-bg text-[11px] font-bold text-primary-text"
          >
            {initials(authorName) || 'T'}
          </span>
          <div className="flex min-w-0 items-center gap-1.5">
            <span className="truncate text-[13.5px] font-semibold text-ink">{authorName}</span>
            <span
              className={`inline-flex shrink-0 items-center gap-1 text-xs font-medium ${
                isError ? 'text-absent-text' : 'text-primary-text'
              }`}
            >
              {!isError && <Loader2 size={12} className="animate-spin" aria-hidden />}
              {statusLabel}
            </span>
          </div>
        </div>
        <span className="shrink-0 rounded-full bg-subtle px-2.5 py-0.5 text-[11px] font-medium text-mute">
          {preset.label}
        </span>
      </header>

      <div className="relative aspect-[4/5] w-full overflow-hidden bg-subtle">
        <img
          src={item.previewUrl}
          alt="Pratinjau foto yang sedang diunggah"
          className={`h-full w-full object-cover ${isError ? 'opacity-50' : 'opacity-85'}`}
        />
        {!isError && (
          <div className="absolute inset-x-0 bottom-0 h-1 bg-surface/70">
            <div
              className="album-progress-fill h-full w-full bg-primary-solid"
              style={{ transform: `scaleX(${Math.max(0.12, item.progress / 100)})` }}
            />
          </div>
        )}
      </div>

      {isError && (
        <footer className="flex flex-wrap items-center justify-between gap-2 bg-absent-bg/50 px-3.5 py-2.5">
          <p className="min-w-0 flex-1 text-xs font-medium text-absent-text">
            {item.errorMessage ?? 'Gagal mengunggah foto.'}
          </p>
          <div className="flex shrink-0 items-center gap-1.5">
            {!isQuotaError && (
              <button
                type="button"
                onClick={() => onRetry(item.localId)}
                className="album-press inline-flex min-h-[34px] items-center gap-1 rounded-lg bg-primary-solid px-3 text-xs font-semibold text-white"
              >
                <RotateCcw size={12} aria-hidden />
                Coba lagi
              </button>
            )}
            <button
              type="button"
              onClick={() => onDismiss(item.localId)}
              aria-label="Hapus dari antrean"
              className="album-press flex h-[34px] w-[34px] items-center justify-center rounded-lg border border-line bg-surface text-ink"
            >
              <X size={14} aria-hidden />
            </button>
          </div>
        </footer>
      )}
    </article>
  )
}

function GridUploadTile({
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
    <div className="relative aspect-square overflow-hidden bg-subtle md:rounded-md">
      <img
        src={item.previewUrl}
        alt="Foto sedang diunggah"
        className={`h-full w-full object-cover ${isError ? 'opacity-40' : 'opacity-75'}`}
      />

      {isError ? (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-1.5 bg-surface/90 p-2 text-center">
          {!isQuotaError && (
            <button
              type="button"
              onClick={() => onRetry(item.localId)}
              className="album-press inline-flex min-h-[30px] items-center gap-1 rounded-full bg-primary-solid px-2.5 text-[11px] font-semibold text-white"
            >
              <RotateCcw size={11} aria-hidden />
              Ulangi
            </button>
          )}
          <button
            type="button"
            onClick={() => onDismiss(item.localId)}
            className="album-press text-[11px] font-semibold text-absent-text"
          >
            Hapus
          </button>
        </div>
      ) : (
        <>
          <span className="absolute left-1.5 top-1.5 inline-flex h-6 w-6 items-center justify-center rounded-full bg-surface/95 text-primary-text">
            <Loader2 size={13} className="animate-spin" aria-hidden />
          </span>
          <div className="absolute inset-x-0 bottom-0 h-1 bg-surface/70">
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
