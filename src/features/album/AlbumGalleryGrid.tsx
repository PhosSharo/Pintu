/**
 * Galeri bersama responsif (`Semua Tamu`) untuk Album Acara pasca-reveal.
 *
 * - Mobile (`< 768px`): grid 2 kolom rapat, unduh satuan lewat Lightbox sebagai alur utama,
 *   plus pagar aman memori (30 foto) bila tamu ponsel memilih unduh ZIP.
 * - Desktop / Tablet (`>= 768px`): grid editorial 4–5 kolom dengan elevasi hover halus
 *   (`@media (hover: hover) and (pointer: fine)`), mode multi-pilih (`Pilih Foto`,
 *   `Pilih Semua`, `Unduh Terpilih`), dan `Unduh Semua (ZIP)`.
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

  // Daftar kontributor unik dari foto yang sudah termuat untuk dropdown ringan.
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

  return (
    <section className="mt-10 md:mt-14" aria-labelledby="semua-tamu-heading">
      {/* ======================== HEADER GALERI BERSAMA ======================== */}
      <div className="flex flex-wrap items-end justify-between gap-3 border-b border-[rgba(245,240,232,0.1)] pb-3.5">
        <div>
          <h2
            id="semua-tamu-heading"
            className="font-display text-2xl font-medium text-[#F5F0E8] md:text-[1.75rem]"
          >
            Semua Tamu{' '}
            <span className="font-sans text-sm font-medium tabular-nums text-[#A89F94]">
              ({effectiveTotalDisplay} foto)
            </span>
          </h2>
          <p className="mt-1 text-xs text-[#A89F94]">
            {isFiltered
              ? `Menampilkan ${filteredPhotos.length} foto sesuai filter`
              : `Ketuk foto untuk memperbesar dan mengunduh resolusi penuh`}
          </p>
        </div>

        {/* Aksi Desktop / Tablet (>= 768px): Pilih Foto + Unduh Semua (ZIP) */}
        {effectiveTotalDisplay > 0 && (
          <div className="hidden items-center gap-2 md:flex">
            <button
              type="button"
              disabled={isZipBusy || photos.length === 0}
              onClick={() => (selectMode ? exitSelectMode() : setSelectMode(true))}
              className={`album-press inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl border px-3.5 text-xs font-semibold transition-[transform,background-color,border-color,color,opacity] duration-150 disabled:opacity-40 ${
                selectMode
                  ? 'border-[#D8A866] bg-[#2B2217] text-[#F2D3A2]'
                  : 'border-[rgba(245,240,232,0.16)] bg-[#191715] text-[#F5F0E8] hover:bg-[#23201D]'
              }`}
            >
              <CheckSquare size={15} aria-hidden />
              {selectMode ? 'Tutup Pilihan' : 'Pilih Foto'}
            </button>

            <button
              type="button"
              disabled={isZipBusy}
              onClick={() => void runZipExport('all')}
              className="album-press inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl bg-[#F5F0E8] px-4 text-xs font-semibold text-[#11100F] transition-[transform,opacity] duration-150 disabled:opacity-40"
            >
              {isZipBusy ? (
                <Loader2 size={14} className="animate-spin" aria-hidden />
              ) : (
                <Archive size={15} aria-hidden />
              )}
              Unduh Semua (ZIP)
            </button>
          </div>
        )}

        {/* Aksi sekunder Mobile (< 768px): ZIP ringan dengan pagar aman 30 foto */}
        {effectiveTotalDisplay > 0 && (
          <div className="flex items-center md:hidden">
            <button
              type="button"
              disabled={isZipBusy}
              onClick={handleMobileZipClick}
              className="album-press inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-xl border border-[rgba(245,240,232,0.14)] bg-[#191715] px-3 text-xs font-semibold text-[#D5CDC2] transition-[transform,background-color,opacity] duration-150 hover:bg-[#23201D] disabled:opacity-40"
            >
              <Archive size={14} aria-hidden />
              ZIP
            </button>
          </div>
        )}
      </div>

      {/* ======================== PERINGATAN MEMORI ZIP PONSEL (> 30 FOTO) ======================== */}
      {mobileZipWarningOpen && (
        <div
          role="region"
          aria-label="Peringatan unduh ZIP di ponsel"
          className="mt-4 rounded-2xl border border-[#D8A866]/35 bg-[#241D14] p-4 text-xs text-[#F2D3A2] md:hidden"
        >
          <div className="flex items-start gap-2.5">
            <AlertTriangle size={16} className="mt-0.5 shrink-0 text-[#D8A866]" aria-hidden />
            <div className="min-w-0 flex-1 space-y-2.5">
              <p className="font-semibold text-[#F5F0E8]">
                Album ini memiliki {effectiveTotalDisplay} foto
              </p>
              <p className="leading-relaxed text-[#D5CDC2]">
                Mengunduh lebih dari {MOBILE_ZIP_LIMIT} foto sekaligus sebagai ZIP di ponsel dapat
                membuat peramban kehabisan memori. Kamu bisa mengunduh satuan dari pratinjau foto,
                membuka tautan ini di laptop untuk ZIP penuh, atau mengunduh {MOBILE_ZIP_LIMIT} foto
                terbaru saja.
              </p>
              <div className="flex flex-wrap items-center gap-2 pt-0.5">
                <button
                  type="button"
                  onClick={() => void runZipExport('mobile-capped')}
                  className="album-press inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-lg bg-[#F5F0E8] px-3.5 text-xs font-semibold text-[#11100F]"
                >
                  <Download size={13} aria-hidden />
                  Unduh {MOBILE_ZIP_LIMIT} terbaru (ZIP)
                </button>
                <button
                  type="button"
                  onClick={() => setMobileZipWarningOpen(false)}
                  className="album-press inline-flex min-h-[38px] items-center justify-center rounded-lg border border-[rgba(245,240,232,0.16)] bg-[#191715] px-3 text-xs font-semibold text-[#D5CDC2]"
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
          className="mt-4 rounded-2xl border border-[#D8A866]/35 bg-[#1B1814] p-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-2.5">
              <Loader2 size={16} className="shrink-0 animate-spin text-[#D8A866]" aria-hidden />
              <p className="truncate text-xs font-semibold tabular-nums text-[#F5F0E8]">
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
              className="album-press inline-flex min-h-[34px] shrink-0 items-center gap-1 rounded-lg border border-[rgba(245,240,232,0.16)] bg-[#141210] px-3 text-xs font-semibold text-[#D5CDC2] transition-[transform,background-color] duration-150 hover:bg-[#23201D] hover:text-[#F5F0E8]"
            >
              <X size={13} aria-hidden />
              Batal
            </button>
          </div>
          <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-[#2A2622]">
            <div
              className="album-progress-fill h-full w-full rounded-full bg-[#D8A866]"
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
        <div className="mt-4 hidden flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#D8A866]/30 bg-[#1F1B15] px-4 py-3 md:flex">
          <div className="flex items-center gap-3">
            <span className="text-xs font-semibold tabular-nums text-[#F5F0E8]">
              {selectedIds.size} foto dipilih
            </span>
            <button
              type="button"
              onClick={handleToggleSelectAll}
              className="album-press inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-[rgba(245,240,232,0.16)] bg-[#141210] px-3 text-xs font-semibold text-[#D5CDC2] transition-[transform,background-color] duration-150 hover:bg-[#23201D] hover:text-[#F5F0E8]"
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
              className="album-press inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-[#F5F0E8] px-3.5 text-xs font-semibold text-[#11100F] transition-[transform,opacity] duration-150 disabled:opacity-40"
            >
              <Download size={14} aria-hidden />
              Unduh Terpilih ({selectedIds.size})
            </button>
            <button
              type="button"
              onClick={exitSelectMode}
              className="album-press inline-flex min-h-[36px] items-center rounded-lg border border-[rgba(245,240,232,0.14)] px-3 text-xs font-semibold text-[#A89F94] hover:text-[#F5F0E8]"
            >
              Selesai
            </button>
          </div>
        </div>
      )}

      {/* ======================== BILAH FILTER RINGAN ======================== */}
      {photos.length > 0 && (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center gap-1.5" role="group" aria-label="Filter galeri">
              <button
                type="button"
                aria-pressed={filterScope === 'all'}
                onClick={() => setFilterScope('all')}
                className={`album-press min-h-[36px] rounded-full border px-3.5 text-xs font-semibold transition-[transform,background-color,border-color,color] duration-150 ${
                  filterScope === 'all'
                    ? 'border-[#D8A866] bg-[#2B2217] text-[#F2D3A2]'
                    : 'border-[rgba(245,240,232,0.12)] bg-[#191715] text-[#A89F94] hover:text-[#F5F0E8]'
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
                    ? 'border-[#D8A866] bg-[#2B2217] text-[#F2D3A2]'
                    : 'border-[rgba(245,240,232,0.12)] bg-[#191715] text-[#A89F94] hover:text-[#F5F0E8]'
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

          <span className="text-xs tabular-nums text-[#8E857B]">
            {filteredPhotos.length} dari {photos.length} termuat
          </span>
        </div>
      )}

      {/* ======================== GALAT MUAT ======================== */}
      {error && (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E06D5E]/35 bg-[#2F1916] px-4 py-3 text-xs text-[#F4B4AA]">
          <span>{error}</span>
          <button
            type="button"
            onClick={onRetry}
            className="album-press inline-flex items-center gap-1.5 rounded-lg border border-[#F4B4AA]/25 bg-[#191715]/60 px-3 py-1.5 font-semibold text-[#F5F0E8]"
          >
            <RefreshCw size={12} aria-hidden />
            Muat Ulang
          </button>
        </div>
      )}

      {/* ======================== GRID EDITORIAL ======================== */}
      {loading && photos.length === 0 ? (
        <div
          className="mt-4 grid grid-cols-2 gap-2.5 md:grid-cols-4 md:gap-3.5 lg:grid-cols-5"
          aria-label="Memuat galeri Semua Tamu"
        >
          {[0, 1, 2, 3, 4, 5, 6, 7].map((idx) => (
            <div
              key={idx}
              className="album-skeleton aspect-[4/5] rounded-xl border border-[rgba(245,240,232,0.08)]"
            />
          ))}
        </div>
      ) : photos.length === 0 ? (
        <div className="mt-4 rounded-2xl border border-[rgba(245,240,232,0.1)] bg-[#191715] px-5 py-10 text-center">
          <span className="mx-auto flex h-11 w-11 items-center justify-center rounded-xl border border-[rgba(245,240,232,0.1)] bg-[#23201D] text-[#D8A866]">
            <Film size={20} aria-hidden />
          </span>
          <p className="mt-3 text-sm font-semibold text-[#F5F0E8]">
            Belum ada foto di galeri bersama
          </p>
          <p className="mx-auto mt-1 max-w-sm text-xs leading-relaxed text-[#A89F94]">
            Foto yang diunggah tamu akan langsung tampil di sini begitu selesai tersimpan.
          </p>
        </div>
      ) : filteredPhotos.length === 0 ? (
        <div className="mt-4 rounded-2xl border border-[rgba(245,240,232,0.1)] bg-[#191715] px-5 py-8 text-center">
          <p className="text-sm font-semibold text-[#F5F0E8]">
            Belum ada foto untuk filter ini
          </p>
          <button
            type="button"
            onClick={() => {
              setFilterScope('all')
              setContributorFilter('all')
            }}
            className="album-press mt-3 inline-flex min-h-[38px] items-center justify-center rounded-xl border border-[rgba(245,240,232,0.16)] bg-[#23201D] px-4 text-xs font-semibold text-[#F5F0E8]"
          >
            Tampilkan semua foto
          </button>
        </div>
      ) : (
        <>
          <div className="mt-4 grid grid-cols-2 gap-2.5 md:grid-cols-4 md:gap-3.5 lg:grid-cols-5">
            {filteredPhotos.map((photo, index) => {
              const thumbUrl = safeThumbUrl(photo.thumbPath)
              const isSelected = selectedIds.has(photo.id)
              const preset = getAlbumFilmPreset(photo.filterUsed)

              return (
                <article
                  key={photo.id}
                  className={`album-gallery-tile album-photo-tile relative aspect-[4/5] overflow-hidden rounded-xl border bg-[#191715] ${
                    selectMode && isSelected
                      ? 'border-[#D8A866] ring-1 ring-[#D8A866]/55'
                      : 'border-[rgba(245,240,232,0.1)]'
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
                    className="block h-full w-full text-left focus:outline-none"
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
                      <div className="flex h-full w-full items-center justify-center text-xs text-[#7E766C]">
                        Foto
                      </div>
                    )}

                    {/* Scrim bawah: halus saat hover di desktop, terbaca lembut di ponsel */}
                    <div
                      className="album-gallery-scrim pointer-events-none absolute inset-x-0 bottom-0 flex items-end justify-between gap-1.5 px-2.5 pb-2 pt-10"
                      style={{
                        background:
                          'linear-gradient(to top, rgba(17,16,15,0.86) 0%, rgba(17,16,15,0.36) 58%, rgba(17,16,15,0) 100%)',
                      }}
                    >
                      <span className="truncate text-[11px] font-medium text-[#F5F0E8]">
                        {photo.participantName}
                      </span>
                      {preset.id !== 'original' && (
                        <span className="hidden shrink-0 rounded-full bg-[#11100F]/70 px-1.5 py-0.5 text-[10px] font-medium text-[#E8C58E] sm:inline">
                          {preset.label}
                        </span>
                      )}
                    </div>
                  </button>

                  {/* Overlay kotak centang saat mode Pilih Foto aktif (desktop/tablet) */}
                  {selectMode && (
                    <span
                      aria-hidden
                      className={`pointer-events-none absolute right-2 top-2 flex h-6 w-6 items-center justify-center rounded-md border transition-[background-color,border-color] duration-150 ${
                        isSelected
                          ? 'border-[#D8A866] bg-[#D8A866] text-[#11100F]'
                          : 'border-[rgba(245,240,232,0.45)] bg-[#11100F]/70 text-transparent'
                      }`}
                    >
                      <Check size={14} strokeWidth={2.75} />
                    </span>
                  )}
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
                className="album-press inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-[rgba(245,240,232,0.14)] bg-[#191715] px-5 text-xs font-semibold text-[#F5F0E8] transition-[transform,background-color,opacity] duration-150 hover:bg-[#23201D] disabled:opacity-50"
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
    </section>
  )
}
