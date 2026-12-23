/**
 * Galeri bersama responsif (`Semua Tamu`) untuk Album Acara pasca-reveal.
 *
 * - Mobile (`< 768px`): grid 2 kolom editorial, unduh satuan lewat Lightbox sebagai alur utama,
 *   plus pagar aman memori (30 foto) bila tamu ponsel memilih unduh ZIP.
 * - Desktop / Tablet (`>= 768px`): rel indeks lengket di kiri (`w-48`) + dinding pameran
 *   editorial dengan bingkai cetak dan cap indeks (`01 / 24`), mode multi-pilih
 *   (`Pilih Foto`, `Pilih Semua`, `Unduh Terpilih`), dan `Unduh Semua (ZIP)`.
 * - Paginasi kursor mulus via `IntersectionObserver` + tombol fallback `Muat lebih banyak`.
 * - Mengimpor `albumZip.ts` secara dinamis HANYA saat unduhan ZIP dipicu (0 kB di muatan awal).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  Archive,
  Check,
  CheckSquare,
  Download,
  Film,
  Loader2,
  RefreshCw,
  Square,
  X,
} from 'lucide-react'
import { albumStorage } from '../../data/albumStorage'
import { fetchPublicAlbumPhotos } from './albumApi'
import { getAlbumFilmPreset } from './imagePipeline'
import type { AlbumPhoto } from './types'

const MOBILE_ZIP_LIMIT = 30
const TILE_RATIOS = [
  'aspect-[4/5]',
  'aspect-[3/4]',
  'aspect-square',
  'aspect-[4/5]',
  'aspect-[5/6]',
] as const

type FilterScope = 'all' | 'mine'

interface ZipProgressState {
  phase: 'collecting' | 'downloading' | 'packing'
  completed: number
  total: number
  failed: number
}

export interface AlbumGalleryGridProps {
  slug: string
  deviceToken: string
  currentParticipantId: string | null
  photos: readonly AlbumPhoto[]
  totalPhotos: number
  loading: boolean
  loadingMore: boolean
  hasMore: boolean
  error: string | null
  onRetry: () => void
  onLoadMore: () => void
  onOpenLightbox: (photos: readonly AlbumPhoto[], index: number) => void
  onNotify: (text: string, tone?: 'neutral' | 'warn' | 'success') => void
}

function safeThumbUrl(relativePath: string): string {
  try {
    return albumStorage.getPublicUrl(relativePath)
  } catch {
    return ''
  }
}

function safeFullUrl(photo: AlbumPhoto): string | null {
  try {
    const url = albumStorage.getPublicUrl(photo.storagePath)
    return url || null
  } catch {
    return null
  }
}

function formatIndexStamp(index: number): string {
  return String(index + 1).padStart(2, '0')
}

export default function AlbumGalleryGrid({
  slug,
  deviceToken,
  currentParticipantId,
  photos,
  totalPhotos,
  loading,
  loadingMore,
  hasMore,
  error,
  onRetry,
  onLoadMore,
  onOpenLightbox,
  onNotify,
}: AlbumGalleryGridProps) {
  const [filterScope, setFilterScope] = useState<FilterScope>('all')
  const [contributorFilter, setContributorFilter] = useState<string>('all')

  // Mode multi-pilih (utama untuk desktop/tablet >= 768px)
  const [selectMode, setSelectMode] = useState(false)
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set())

  // Status unduhan ZIP & pagar memori ponsel (> 30 foto)
  const [zipProgress, setZipProgress] = useState<ZipProgressState | null>(null)
  const [mobileZipWarningOpen, setMobileZipWarningOpen] = useState(false)
  const zipAbortRef = useRef<AbortController | null>(null)
  const sentinelRef = useRef<HTMLDivElement>(null)

  const onLoadMoreRef = useRef(onLoadMore)
  onLoadMoreRef.current = onLoadMore

  // Batalkan unduhan ZIP yang masih berjalan bila komponen di-unmount.
  useEffect(() => {
    return () => {
      zipAbortRef.current?.abort()
      zipAbortRef.current = null
    }
  }, [])

  // Bersihkan ID terpilih yang mungkin sudah dihapus dari daftar foto.
  useEffect(() => {
    setSelectedIds((prev) => {
      if (prev.size === 0) return prev
      const validIds = new Set(photos.map((p) => p.id))
      let changed = false
      const next = new Set<string>()
      for (const id of prev) {
        if (validIds.has(id)) next.add(id)
        else changed = true
      }
      return changed ? next : prev
    })
  }, [photos])

  // Daftar kontributor unik dari foto yang sudah termuat untuk rel indeks / dropdown ringan.
  const contributors = useMemo(() => {
    const counts = new Map<string, { id: string; name: string; count: number }>()
    for (const photo of photos) {
      const existing = counts.get(photo.participantId)
      if (existing) {
        existing.count += 1
      } else {
        counts.set(photo.participantId, {
          id: photo.participantId,
          name: photo.participantName,
          count: 1,
        })
      }
    }
    return Array.from(counts.values()).sort((a, b) => a.name.localeCompare(b.name, 'id'))
  }, [photos])

  // Reset filter kontributor bila kontributor yang dipilih tidak lagi ada.
  useEffect(() => {
    if (contributorFilter === 'all') return
    if (!contributors.some((c) => c.id === contributorFilter)) {
      setContributorFilter('all')
    }
  }, [contributorFilter, contributors])

  const mineCount = useMemo(
    () =>
      photos.filter(
        (photo) =>
          photo.isMine === true ||
          (currentParticipantId !== null && photo.participantId === currentParticipantId),
      ).length,
    [currentParticipantId, photos],
  )

  const filteredPhotos = useMemo(() => {
    return photos.filter((photo) => {
      if (filterScope === 'mine') {
        const isMine =
          photo.isMine === true ||
          (currentParticipantId !== null && photo.participantId === currentParticipantId)
        if (!isMine) return false
      }
      if (contributorFilter !== 'all' && photo.participantId !== contributorFilter) {
        return false
      }
      return true
    })
  }, [contributorFilter, currentParticipantId, filterScope, photos])

  // Sentinel IntersectionObserver untuk memuat halaman berikutnya otomatis.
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
      { rootMargin: '320px 0px' },
    )
    observer.observe(node)
    return () => observer.disconnect()
  }, [hasMore, loading, loadingMore, photos.length])

  const toggleSelectId = useCallback((photoId: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev)
      if (next.has(photoId)) next.delete(photoId)
      else next.add(photoId)
      return next
    })
  }, [])

  const allFilteredSelected =
    filteredPhotos.length > 0 && filteredPhotos.every((p) => selectedIds.has(p.id))

  const handleToggleSelectAll = () => {
    if (allFilteredSelected) {
      setSelectedIds(new Set())
      return
    }
    setSelectedIds(new Set(filteredPhotos.map((p) => p.id)))
  }

  const exitSelectMode = () => {
    setSelectMode(false)
    setSelectedIds(new Set())
  }

  const handleCancelZip = () => {
    zipAbortRef.current?.abort()
    zipAbortRef.current = null
    setZipProgress(null)
    onNotify('Pengunduhan ZIP dibatalkan.', 'neutral')
  }

  /** Mengumpulkan seluruh foto galeri bersama via paginasi kursor untuk `Unduh Semua (ZIP)`. */
  const collectAllSharedPhotos = useCallback(
    async (signal: AbortSignal, maxCount?: number): Promise<AlbumPhoto[]> => {
      const collected: AlbumPhoto[] = []
      const seen = new Set<string>()
      let cursor: string | null = null
      let keepFetching = true

      while (keepFetching) {
        if (signal.aborted) {
          throw new DOMException('Pengunduhan dibatalkan.', 'AbortError')
        }
        const page = await fetchPublicAlbumPhotos({
          slug,
          deviceToken,
          scope: 'all',
          cursor,
          limit: 48,
        })
        if (signal.aborted) {
          throw new DOMException('Pengunduhan dibatalkan.', 'AbortError')
        }
        if (!page.ok) {
          throw new Error(page.message)
        }
        for (const item of page.data.items) {
          if (seen.has(item.id)) continue
          seen.add(item.id)
          collected.push(item)
          if (maxCount !== undefined && collected.length >= maxCount) {
            return collected
          }
        }
        if (page.data.hasMore && page.data.nextCursor) {
          cursor = page.data.nextCursor
        } else {
          keepFetching = false
        }
      }

      return collected
    },
    [deviceToken, slug],
  )

  const runZipExport = useCallback(
    async (mode: 'selected' | 'all' | 'mobile-capped') => {
      if (zipProgress !== null) return

      const controller = new AbortController()
      zipAbortRef.current = controller
      setMobileZipWarningOpen(false)

      try {
        let targetPhotos: AlbumPhoto[]
        if (mode === 'selected') {
          targetPhotos = photos.filter((p) => selectedIds.has(p.id))
          if (targetPhotos.length === 0) {
            onNotify('Pilih minimal satu foto terlebih dahulu.', 'warn')
            return
          }
        } else {
          const cap = mode === 'mobile-capped' ? MOBILE_ZIP_LIMIT : undefined
          if (!hasMore && photos.length > 0) {
            targetPhotos = cap ? photos.slice(0, cap) : [...photos]
          } else {
            setZipProgress({
              phase: 'collecting',
              completed: 0,
              total: cap ? Math.min(totalPhotos || cap, cap) : totalPhotos,
              failed: 0,
            })
            targetPhotos = await collectAllSharedPhotos(controller.signal, cap)
          }
        }

        if (controller.signal.aborted) return
        if (targetPhotos.length === 0) {
          onNotify('Belum ada foto yang siap diunduh.', 'warn')
          return
        }

        setZipProgress({
          phase: 'downloading',
          completed: 0,
          total: targetPhotos.length,
          failed: 0,
        })

        // Dynamic import: chunk `albumZip` hanya diunduh ketika tamu benar-benar meminta ZIP.
        const { exportAlbumPhotosAsZip } = await import('./albumZip')

        const zipLabel =
          mode === 'selected'
            ? `${slug}-pilihan`
            : mode === 'mobile-capped'
              ? `${slug}-terbaru`
              : `${slug}-album`

        const result = await exportAlbumPhotosAsZip({
          photos: targetPhotos,
          resolvePhotoUrl: safeFullUrl,
          zipFilename: zipLabel,
          signal: controller.signal,
          concurrency: 3,
          onProgress: ({ completed, total, failed }) => {
            if (controller.signal.aborted) return
            setZipProgress({
              phase: completed >= total ? 'packing' : 'downloading',
              completed,
              total,
              failed,
            })
          },
        })

        if (controller.signal.aborted) return

        if (result.failedCount > 0) {
          onNotify(
            `ZIP tersimpan (${result.exportedCount} foto berhasil, ${result.failedCount} gagal dimuat).`,
            'warn',
          )
        } else {
          onNotify(`ZIP tersimpan (${result.exportedCount} foto).`, 'success')
        }
        if (mode === 'selected') {
          setSelectMode(false)
          setSelectedIds(new Set())
        }
      } catch (err) {
        if (controller.signal.aborted || (err instanceof DOMException && err.name === 'AbortError')) {
          return
        }
        const message =
          err instanceof Error && err.message.trim()
            ? err.message
            : 'Gagal menyusun arsip ZIP. Silakan coba lagi.'
        onNotify(message, 'warn')
      } finally {
        if (zipAbortRef.current === controller) {
          zipAbortRef.current = null
        }
        setZipProgress(null)
      }
    },
    [collectAllSharedPhotos, hasMore, onNotify, photos, selectedIds, slug, totalPhotos, zipProgress],
  )

  const handleMobileZipClick = () => {
    const estimatedTotal = Math.max(totalPhotos, photos.length)
    if (estimatedTotal > MOBILE_ZIP_LIMIT) {
      setMobileZipWarningOpen(true)
      return
    }
    void runZipExport('all')
  }

  const isZipBusy = zipProgress !== null
  const zipProgressRatio =
    zipProgress && zipProgress.total > 0
      ? Math.min(1, zipProgress.completed / zipProgress.total)
      : 0

  const effectiveTotalDisplay = Math.max(totalPhotos, photos.length)
  const isFiltered = filterScope !== 'all' || contributorFilter !== 'all'
  const selectRailItem = (scope: FilterScope, contributorId: string) => {
    setFilterScope(scope)
    setContributorFilter(contributorId)
  }

  return (
    <section className="mt-10 md:mt-14" aria-label="Galeri Semua Tamu">
      <div className="md:grid md:grid-cols-[12rem_minmax(0,1fr)] md:gap-8 lg:gap-10">
        {/* ======================== REL INDEKS LENGKET KIRI (DESKTOP) ======================== */}
        <aside className="hidden md:block" aria-label="Indeks galeri">
          <div className="sticky top-4 space-y-5">
            <div>
              <p className="text-[11px] font-semibold tracking-[0.16em] text-mute">GALERI</p>
              <h2 className="mt-1 font-display text-xl font-medium text-ink">
                Semua Tamu
              </h2>
              <p className="mt-0.5 text-xs tabular-nums text-mute">
                {effectiveTotalDisplay} foto · {contributors.length} tamu
              </p>
            </div>

            <nav className="space-y-0.5 border-y border-line py-2" aria-label="Filter galeri">
              <button
                type="button"
                aria-pressed={filterScope === 'all' && contributorFilter === 'all'}
                onClick={() => selectRailItem('all', 'all')}
                className={`flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs font-semibold transition-colors duration-150 ${
                  filterScope === 'all' && contributorFilter === 'all'
                    ? 'album-rail-active text-ink'
                    : 'text-mute hover:text-ink'
                }`}
              >
                <span>Semua</span>
                <span className="tabular-nums">{effectiveTotalDisplay}</span>
              </button>
              <button
                type="button"
                aria-pressed={filterScope === 'mine'}
                onClick={() => selectRailItem('mine', 'all')}
                className={`flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs font-semibold transition-colors duration-150 ${
                  filterScope === 'mine' ? 'album-rail-active text-ink' : 'text-mute hover:text-ink'
                }`}
              >
                <span>Rollmu</span>
                <span className="tabular-nums">{mineCount}</span>
              </button>
            </nav>

            {contributors.length > 1 && (
              <div>
                <p className="px-3 text-[11px] font-semibold tracking-[0.14em] text-mute">
                  KONTRIBUTOR
                </p>
                <nav
                  className="mt-1 max-h-[15rem] space-y-0.5 overflow-y-auto pr-1"
                  aria-label="Filter kontributor"
                >
                  {contributors.map((c) => {
                    const active = filterScope === 'all' && contributorFilter === c.id
                    return (
                      <button
                        key={c.id}
                        type="button"
                        aria-pressed={active}
                        onClick={() => selectRailItem('all', c.id)}
                        className={`flex w-full items-center justify-between gap-2 px-3 py-1.5 text-left text-xs transition-colors duration-150 ${
                          active
                            ? 'album-rail-active font-semibold text-ink'
                            : 'font-medium text-mute hover:text-ink'
                        }`}
                      >
                        <span className="truncate">{c.name}</span>
                        <span className="shrink-0 tabular-nums">{c.count}</span>
                      </button>
                    )
                  })}
                </nav>
              </div>
            )}

            {effectiveTotalDisplay > 0 && (
              <div className="space-y-1.5 border-t border-line pt-4">
                <button
                  type="button"
                  disabled={isZipBusy || photos.length === 0}
                  onClick={() => (selectMode ? exitSelectMode() : setSelectMode(true))}
                  className={`album-press inline-flex min-h-[38px] w-full items-center justify-center gap-1.5 border px-3 text-xs font-semibold transition-[transform,background-color,border-color,color,opacity] duration-150 disabled:opacity-40 ${
                    selectMode
                      ? 'border-primary-solid bg-primary-bg text-primary-text'
                      : 'border-line bg-surface text-ink hover:bg-subtle'
                  }`}
                >
                  <CheckSquare size={14} aria-hidden />
                  {selectMode ? 'Tutup Pilihan' : 'Pilih Foto'}
                </button>
                <button
                  type="button"
                  disabled={isZipBusy}
                  onClick={() => void runZipExport('all')}
                  className="album-press inline-flex min-h-[38px] w-full items-center justify-center gap-1.5 bg-primary-solid px-3 text-xs font-semibold text-white transition-[transform,opacity] duration-150 disabled:opacity-40"
                >
                  {isZipBusy ? (
                    <Loader2 size={13} className="animate-spin" aria-hidden />
                  ) : (
                    <Archive size={14} aria-hidden />
                  )}
                  Unduh Semua (ZIP)
                </button>
              </div>
            )}
          </div>
        </aside>

        <div className="min-w-0">
          {/* ======================== KEPALA GALERI (MOBILE) ======================== */}
          <div className="flex flex-wrap items-end justify-between gap-3 border-b border-line pb-3.5 md:hidden">
            <div>
              <h2 className="font-display text-2xl font-medium text-ink">Semua Tamu</h2>
              <p className="mt-1 text-xs tabular-nums text-mute">
                {effectiveTotalDisplay} foto ·{' '}
                {isFiltered
                  ? `menampilkan ${filteredPhotos.length} sesuai filter`
                  : 'ketuk foto untuk memperbesar'}
              </p>
            </div>
            {effectiveTotalDisplay > 0 && (
              <button
                type="button"
                disabled={isZipBusy}
                onClick={handleMobileZipClick}
                className="album-press inline-flex min-h-[38px] items-center justify-center gap-1.5 border border-line bg-surface px-3 text-xs font-semibold text-ink transition-[transform,background-color,opacity] duration-150 hover:bg-subtle disabled:opacity-40"
              >
                <Archive size={14} aria-hidden />
                ZIP
              </button>
            )}
          </div>

          {/* ======================== PERINGATAN MEMORI ZIP PONSEL (> 30 FOTO) ======================== */}
          {mobileZipWarningOpen && (
            <div
              role="region"
              aria-label="Peringatan unduh ZIP di ponsel"
              className="mt-4 border border-primary-solid/25 bg-warn-bg p-4 text-xs text-primary-text md:hidden"
            >
              <div className="flex items-start gap-2.5">
                <AlertTriangle size={16} className="mt-0.5 shrink-0 text-warn-text" aria-hidden />
                <div className="min-w-0 flex-1 space-y-2.5">
                  <p className="font-semibold text-ink">
                    Album ini memiliki {effectiveTotalDisplay} foto
                  </p>
                  <p className="leading-relaxed text-ink/80">
                    Mengunduh lebih dari {MOBILE_ZIP_LIMIT} foto sekaligus sebagai ZIP di ponsel
                    dapat membuat peramban kehabisan memori. Kamu bisa mengunduh satuan dari
                    pratinjau foto, membuka tautan ini di laptop untuk ZIP penuh, atau mengunduh{' '}
                    {MOBILE_ZIP_LIMIT} foto terbaru saja.
                  </p>
                  <div className="flex flex-wrap items-center gap-2 pt-0.5">
                    <button
                      type="button"
                      onClick={() => void runZipExport('mobile-capped')}
                      className="album-press inline-flex min-h-[38px] items-center justify-center gap-1.5 bg-primary-solid px-3.5 text-xs font-semibold text-white"
                    >
                      <Download size={13} aria-hidden />
                      Unduh {MOBILE_ZIP_LIMIT} terbaru (ZIP)
                    </button>
                    <button
                      type="button"
                      onClick={() => setMobileZipWarningOpen(false)}
                      className="album-press inline-flex min-h-[38px] items-center justify-center border border-line bg-surface px-3 text-xs font-semibold text-ink"
                    >
                      Batal
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* ======================== BILAH PROGRES UNDUH ZIP (NON-BLOCKING) ======================== */}
          {zipProgress && (
            <div
              role="status"
              aria-live="polite"
              className="mt-4 border border-primary-solid/25 bg-surface p-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex min-w-0 items-center gap-2.5">
                  <Loader2
                    size={16}
                    className="shrink-0 animate-spin text-primary-text"
                    aria-hidden
                  />
                  <p className="truncate text-xs font-semibold tabular-nums text-ink">
                    {zipProgress.phase === 'collecting'
                      ? 'Menyiapkan daftar foto…'
                      : zipProgress.phase === 'packing'
                        ? `Menyusun berkas ZIP (${zipProgress.total} foto)…`
                        : `Mengunduh ${zipProgress.completed} / ${zipProgress.total} foto…`}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleCancelZip}
                  className="album-press inline-flex min-h-[34px] shrink-0 items-center gap-1 border border-line bg-canvas px-3 text-xs font-semibold text-ink transition-[transform,background-color] duration-150 hover:bg-subtle"
                >
                  <X size={13} aria-hidden />
                  Batal
                </button>
              </div>
              <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-subtle">
                <div
                  className="album-progress-fill h-full w-full rounded-full bg-primary-solid"
                  style={{
                    transform: `scaleX(${
                      zipProgress.phase === 'collecting' ? 0.1 : Math.max(0.08, zipProgressRatio)
                    })`,
                  }}
                />
              </div>
            </div>
          )}

          {/* ======================== BILAH MULTI-PILIH DESKTOP ======================== */}
          {selectMode && (
            <div className="mt-4 hidden flex-wrap items-center justify-between gap-3 border border-primary-solid/25 bg-primary-bg px-4 py-3 md:flex">
              <div className="flex items-center gap-3">
                <span className="text-xs font-semibold tabular-nums text-ink">
                  {selectedIds.size} foto dipilih
                </span>
                <button
                  type="button"
                  onClick={handleToggleSelectAll}
                  className="album-press inline-flex min-h-[34px] items-center gap-1.5 border border-line bg-canvas px-3 text-xs font-semibold text-ink transition-[transform,background-color] duration-150 hover:bg-subtle"
                >
                  {allFilteredSelected ? (
                    <>
                      <Square size={13} aria-hidden />
                      Batal Pilih Semua
                    </>
                  ) : (
                    <>
                      <CheckSquare size={13} aria-hidden />
                      Pilih Semua
                    </>
                  )}
                </button>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={selectedIds.size === 0 || isZipBusy}
                  onClick={() => void runZipExport('selected')}
                  className="album-press inline-flex min-h-[36px] items-center gap-1.5 bg-primary-solid px-3.5 text-xs font-semibold text-white transition-[transform,opacity] duration-150 disabled:opacity-40"
                >
                  <Download size={14} aria-hidden />
                  Unduh Terpilih ({selectedIds.size})
                </button>
                <button
                  type="button"
                  onClick={exitSelectMode}
                  className="album-press inline-flex min-h-[36px] items-center border border-line px-3 text-xs font-semibold text-mute transition-colors duration-150 hover:text-ink"
                >
                  Selesai
                </button>
              </div>
            </div>
          )}

          {/* ======================== BILAH FILTER RINGAN (MOBILE) ======================== */}
          {photos.length > 0 && (
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3 md:hidden">
              <div className="flex flex-wrap items-center gap-2">
                <div className="inline-flex items-center gap-1.5" role="group" aria-label="Filter galeri">
                  <button
                    type="button"
                    aria-pressed={filterScope === 'all'}
                    onClick={() => setFilterScope('all')}
                    className={`album-press min-h-[36px] rounded-full border px-3.5 text-xs font-semibold transition-[transform,background-color,border-color,color] duration-150 ${
                      filterScope === 'all'
                        ? 'border-primary-solid bg-primary-bg text-primary-text'
                        : 'border-line bg-surface text-mute hover:text-ink'
                    }`}
                  >
                    Semua
                  </button>
                  <button
                    type="button"
                    aria-pressed={filterScope === 'mine'}
                    onClick={() => {
                      setFilterScope('mine')
                      setContributorFilter('all')
                    }}
                    className={`album-press min-h-[36px] rounded-full border px-3.5 text-xs font-semibold transition-[transform,background-color,border-color,color] duration-150 ${
                      filterScope === 'mine'
                        ? 'border-primary-solid bg-primary-bg text-primary-text'
                        : 'border-line bg-surface text-mute hover:text-ink'
                    }`}
                  >
                    Rollmu
                  </button>
                </div>

                {filterScope === 'all' && contributors.length > 1 && (
                  <label className="inline-flex items-center">
                    <span className="sr-only">Filter berdasarkan tamu</span>
                    <select
                      value={contributorFilter}
                      onChange={(e) => setContributorFilter(e.target.value)}
                      className="album-select min-h-[36px] max-w-[210px] rounded-full border pl-3.5 text-xs font-medium"
                    >
                      <option value="all">Semua kontributor ({contributors.length})</option>
                      {contributors.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name} ({c.count})
                        </option>
                      ))}
                    </select>
                  </label>
                )}
              </div>

              <span className="text-xs tabular-nums text-mute">
                {filteredPhotos.length} dari {photos.length} termuat
              </span>
            </div>
          )}

          {/* ======================== GALAT MUAT ======================== */}
          {error && (
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border border-absent-text/30 bg-absent-bg px-4 py-3 text-xs text-absent-text">
              <span>{error}</span>
              <button
                type="button"
                onClick={onRetry}
                className="album-press inline-flex items-center gap-1.5 border border-absent-text/20 bg-surface px-3 py-1.5 font-semibold text-ink"
              >
                <RefreshCw size={12} aria-hidden />
                Muat Ulang
              </button>
            </div>
          )}

          {/* ======================== DINDING PAMERAN EDITORIAL ======================== */}
          {loading && photos.length === 0 ? (
            <div
              className="mt-5 grid grid-cols-2 gap-3 md:grid-cols-3 md:gap-5 lg:grid-cols-4"
              aria-label="Memuat galeri Semua Tamu"
            >
              {[0, 1, 2, 3, 4, 5, 6, 7].map((idx) => (
                <div key={idx} className="album-skeleton aspect-[4/5] border border-line/70" />
              ))}
            </div>
          ) : photos.length === 0 ? (
            <div className="mt-5 border border-line bg-surface px-5 py-10 text-center">
              <span className="mx-auto flex h-11 w-11 items-center justify-center border border-line bg-subtle text-primary-text">
                <Film size={20} aria-hidden />
              </span>
              <p className="mt-3 text-sm font-semibold text-ink">
                Belum ada foto di galeri bersama
              </p>
              <p className="mx-auto mt-1 max-w-sm text-xs leading-relaxed text-mute">
                Foto yang diunggah tamu akan langsung tampil di sini begitu selesai tersimpan.
              </p>
            </div>
          ) : filteredPhotos.length === 0 ? (
            <div className="mt-5 border border-line bg-surface px-5 py-8 text-center">
              <p className="text-sm font-semibold text-ink">Belum ada foto untuk filter ini</p>
              <button
                type="button"
                onClick={() => {
                  setFilterScope('all')
                  setContributorFilter('all')
                }}
                className="album-press mt-3 inline-flex min-h-[38px] items-center justify-center border border-line bg-subtle px-4 text-xs font-semibold text-ink"
              >
                Tampilkan semua foto
              </button>
            </div>
          ) : (
            <>
              <div className="mt-5 grid grid-cols-2 gap-3 md:grid-cols-3 md:gap-5 lg:grid-cols-4">
                {filteredPhotos.map((photo, index) => {
                  const thumbUrl = safeThumbUrl(photo.thumbPath)
                  const isSelected = selectedIds.has(photo.id)
                  const preset = getAlbumFilmPreset(photo.filterUsed)
                  const ratio = TILE_RATIOS[index % TILE_RATIOS.length]
                  const stamp = formatIndexStamp(index)

                  return (
                    <article
                      key={photo.id}
                      className={`album-gallery-tile album-photo-tile group relative border bg-surface p-1.5 ${
                        selectMode && isSelected
                          ? 'border-primary-solid ring-1 ring-primary-solid/35'
                          : 'border-line'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          if (selectMode) {
                            toggleSelectId(photo.id)
                          } else {
                            onOpenLightbox(filteredPhotos, index)
                          }
                        }}
                        aria-label={
                          selectMode
                            ? `${isSelected ? 'Batalkan pilihan' : 'Pilih'} foto oleh ${photo.participantName}`
                            : `Lihat foto oleh ${photo.participantName}`
                        }
                        aria-pressed={selectMode ? isSelected : undefined}
                        className="block w-full text-left focus:outline-none"
                      >
                        <div className={`relative w-full overflow-hidden bg-subtle ${ratio}`}>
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
                            <div className="flex h-full w-full items-center justify-center text-xs text-mute">
                              Foto
                            </div>
                          )}

                          {/* Scrim bawah halus untuk nama kontributor */}
                          <div
                            className="album-gallery-scrim pointer-events-none absolute inset-x-0 bottom-0 flex items-end justify-between gap-1.5 px-2 py-2 pt-10"
                            style={{
                              background:
                                'linear-gradient(to top, rgba(31,29,27,0.72) 0%, rgba(31,29,27,0.28) 58%, rgba(31,29,27,0) 100%)',
                            }}
                          >
                            <span className="truncate text-[11px] font-medium text-white">
                              {photo.participantName}
                            </span>
                            {preset.id !== 'original' && (
                              <span className="hidden shrink-0 bg-white/15 px-1.5 py-0.5 text-[10px] font-medium text-white/90 sm:inline">
                                {preset.label}
                              </span>
                            )}
                          </div>

                          {/* Overlay kotak centang saat mode Pilih Foto aktif (desktop/tablet) */}
                          {selectMode && (
                            <span
                              aria-hidden
                              className={`pointer-events-none absolute right-2 top-2 hidden h-6 w-6 items-center justify-center border transition-[background-color,border-color] duration-150 md:flex ${
                                isSelected
                                  ? 'border-primary-solid bg-primary-solid text-white'
                                  : 'border-white/60 bg-white/20 text-transparent'
                              }`}
                            >
                              <Check size={14} strokeWidth={2.75} />
                            </span>
                          )}
                        </div>

                        {/* Cap indeks dinding pameran: 01 / 24 */}
                        <div className="flex items-center justify-between gap-2 px-1 pb-0.5 pt-2">
                          <span className="shrink-0 text-[11px] font-semibold tracking-[0.12em] tabular-nums text-ink">
                            {stamp}{' '}
                            <span className="text-mute">
                              / {formatIndexStamp(filteredPhotos.length - 1)}
                            </span>
                          </span>
                          <span className="truncate text-[11px] text-mute">
                            {photo.participantName}
                          </span>
                        </div>
                      </button>
                    </article>
                  )
                })}
              </div>

              {/* Sentinel IntersectionObserver + tombol fallback Muat lebih banyak */}
              {hasMore && (
                <div className="mt-6 flex flex-col items-center gap-3">
                  <div ref={sentinelRef} className="h-1 w-full" aria-hidden />
                  <button
                    type="button"
                    disabled={loadingMore}
                    onClick={onLoadMore}
                    className="album-press inline-flex min-h-[44px] items-center justify-center gap-2 border border-line bg-surface px-5 text-xs font-semibold text-ink transition-[transform,background-color,opacity] duration-150 hover:bg-subtle disabled:opacity-50"
                  >
                    {loadingMore ? (
                      <>
                        <Loader2 size={14} className="animate-spin" aria-hidden />
                        Memuat foto lainnya…
                      </>
                    ) : (
                      'Muat lebih banyak'
                    )}
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </section>
  )
}
