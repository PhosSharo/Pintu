/**
 * Panel moderasi galeri, override reveal langsung, dan ekspor ZIP penuh untuk Host/Admin.
 *
 * - Hidup sepenuhnya di dalam chunk lazy `AlbumHostSettings` agar bundel utama
 *   layar check-in tablet (`index-*.js`) tidak bertambah sebyte pun.
 * - Mengimpor `./albumZip` secara dinamis HANYA saat tombol `Unduh Semua (ZIP)`
 *   ditekan, sehingga kode pembentuk ZIP tetap on-demand.
 * - Tanpa WebSocket Realtime Supabase: pembaruan foto ditarik secara eksplisit
 *   lewat tombol `Muat Ulang`.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from 'react'
import {
  AlertTriangle,
  Archive,
  Camera,
  Check,
  ChevronLeft,
  ChevronRight,
  Download,
  Eye,
  EyeOff,
  Loader2,
  Lock,
  RefreshCw,
  SlidersHorizontal,
  Trash2,
  Unlock,
  Users,
  X,
} from 'lucide-react'
import { albumStorage } from '../../data/albumStorage'
import { SelectDropdown, useToast, type SelectOption } from '../../components/ui'
import { formatDateShort, formatTime, relativeTime } from '../../lib/format'
import {
  deleteHostAlbumPhoto,
  getHostAlbumPhotoCounts,
  listHostAlbumPhotos,
  revealAlbumNow,
  setAlbumPhotoHidden,
  type HostAlbumPhotoCounts,
} from './albumApi'
import {
  buildSinglePhotoDownloadName,
  formatRevealCountdownCompact,
  isAlbumRevealed,
} from './helpers'
import { getAlbumFilmPreset } from './imagePipeline'
import type { AlbumConfig, AlbumPhoto } from './types'

const PAGE_SIZE = 48

export type HostModerationFilter = 'all' | 'visible' | 'hidden'

export interface HostContributorOption {
  id: string
  name: string
  totalCount: number
  visibleCount: number
  hiddenCount: number
}

/** Menghitung ringkasan jumlah foto (total, tampil, tersembunyi) dari daftar foto lokal. */
export function computeHostModerationCounts(
  photos: readonly Pick<AlbumPhoto, 'isHidden'>[],
): HostAlbumPhotoCounts {
  let visible = 0
  let hidden = 0
  for (const photo of photos) {
    if (photo.isHidden) hidden += 1
    else visible += 1
  }
  return {
    total: visible + hidden,
    visible,
    hidden,
  }
}

/** Menyusun daftar kontributor unik beserta jumlah foto untuk filter dropdown host. */
export function buildHostContributorOptions(
  photos: readonly Pick<AlbumPhoto, 'participantId' | 'participantName' | 'isHidden'>[],
): HostContributorOption[] {
  const byId = new Map<string, HostContributorOption>()
  for (const photo of photos) {
    const existing = byId.get(photo.participantId)
    if (existing) {
      existing.totalCount += 1
      if (photo.isHidden) existing.hiddenCount += 1
      else existing.visibleCount += 1
    } else {
      byId.set(photo.participantId, {
        id: photo.participantId,
        name: photo.participantName || 'Tamu',
        totalCount: 1,
        visibleCount: photo.isHidden ? 0 : 1,
        hiddenCount: photo.isHidden ? 1 : 0,
      })
    }
  }
  return Array.from(byId.values()).sort((a, b) => a.name.localeCompare(b.name, 'id'))
}

/** Menyaring foto berdasarkan status visibilitas dan kontributor opsional. */
export function filterHostAlbumPhotos<
  T extends Pick<AlbumPhoto, 'isHidden' | 'participantId'>,
>(
  photos: readonly T[],
  filter: { visibility: HostModerationFilter; contributorId?: string | null },
): T[] {
  const contributor = filter.contributorId?.trim() || 'all'
  return photos.filter((photo) => {
    if (filter.visibility === 'visible' && photo.isHidden) return false
    if (filter.visibility === 'hidden' && !photo.isHidden) return false
    if (contributor !== 'all' && photo.participantId !== contributor) return false
    return true
  })
}

/**
 * Menerapkan perubahan status `isHidden` secara optimis pada daftar foto & counter.
 * Aman dipakai ulang dengan nilai kebalikan untuk rollback bila permintaan gagal.
 */
export function applyOptimisticPhotoHidden(
  photos: readonly AlbumPhoto[],
  counts: HostAlbumPhotoCounts,
  photoId: string,
  nextHidden: boolean,
): { photos: AlbumPhoto[]; counts: HostAlbumPhotoCounts; changed: boolean } {
  const target = photos.find((p) => p.id === photoId)
  if (!target || target.isHidden === nextHidden) {
    return { photos: [...photos], counts, changed: false }
  }

  const nextPhotos = photos.map((p) =>
    p.id === photoId ? { ...p, isHidden: nextHidden } : p,
  )
  const visible = nextHidden
    ? Math.max(0, counts.visible - 1)
    : counts.visible + 1
  const hidden = nextHidden
    ? counts.hidden + 1
    : Math.max(0, counts.hidden - 1)

  return {
    photos: nextPhotos,
    counts: { total: visible + hidden, visible, hidden },
    changed: true,
  }
}

/** Menghapus foto dari daftar lokal dan menyesuaikan counter total/tampil/tersembunyi. */
export function applyOptimisticPhotoDeleted(
  photos: readonly AlbumPhoto[],
  counts: HostAlbumPhotoCounts,
  photoId: string,
): { photos: AlbumPhoto[]; counts: HostAlbumPhotoCounts; removed: AlbumPhoto | null } {
  const removed = photos.find((p) => p.id === photoId) ?? null
  if (!removed) {
    return { photos: [...photos], counts, removed: null }
  }

  const nextPhotos = photos.filter((p) => p.id !== photoId)
  const visible = removed.isHidden ? counts.visible : Math.max(0, counts.visible - 1)
  const hidden = removed.isHidden ? Math.max(0, counts.hidden - 1) : counts.hidden

  return {
    photos: nextPhotos,
    counts: { total: visible + hidden, visible, hidden },
    removed,
  }
}

/** Menggabungkan halaman foto baru ke daftar lokal tanpa duplikasi, terurut terbaru dulu. */
export function mergeHostAlbumPhotos(
  existing: readonly AlbumPhoto[],
  incoming: readonly AlbumPhoto[],
): AlbumPhoto[] {
  const map = new Map<string, AlbumPhoto>()
  for (const item of existing) map.set(item.id, item)
  for (const item of incoming) map.set(item.id, item)

  return Array.from(map.values()).sort((a, b) => {
    const msA = Date.parse(a.createdAt)
    const msB = Date.parse(b.createdAt)
    if (!Number.isNaN(msA) && !Number.isNaN(msB) && msB !== msA) {
      return msB - msA
    }
    return b.id.localeCompare(a.id)
  })
}

function safeAssetUrl(relativePath: string | null | undefined): string {
  if (!relativePath) return ''
  try {
    return albumStorage.getPublicUrl(relativePath)
  } catch {
    return ''
  }
}

function safeFullPhotoUrl(photo: AlbumPhoto): string | null {
  const url = safeAssetUrl(photo.storagePath)
  return url || null
}

function formatByteSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function formatPhotoTimeCompact(createdAt: string): string {
  const time = formatTime(createdAt)
  const parsed = Date.parse(createdAt)
  if (!Number.isNaN(parsed)) {
    const today = new Date()
    const target = new Date(parsed)
    const sameDay =
      today.getFullYear() === target.getFullYear() &&
      today.getMonth() === target.getMonth() &&
      today.getDate() === target.getDate()
    if (sameDay && time) return time
  }
  const dateShort = formatDateShort(createdAt)
  if (dateShort && time) return `${dateShort}, ${time}`
  return time || dateShort || ''
}

function formatPhotoTimeFull(createdAt: string): string {
  const dateShort = formatDateShort(createdAt)
  const time = formatTime(createdAt)
  const rel = relativeTime(createdAt)
  const parsed = Date.parse(createdAt)
  if (!Number.isNaN(parsed) && Date.now() - parsed < 24 * 60 * 60 * 1000) {
    if (rel && time) return `${rel} · ${time}`
  }
  if (dateShort && time) return `${dateShort} · ${time}`
  return dateShort || time || ''
}

interface ZipProgressState {
  phase: 'collecting' | 'downloading' | 'packing'
  completed: number
  total: number
  failed: number
}

export interface AlbumHostModerationProps {
  eventId: string
  eventName: string
  config: AlbumConfig | null
  canManageEvent: boolean
  initialCounts: HostAlbumPhotoCounts | null
  onCountsChange: (counts: HostAlbumPhotoCounts) => void
  onConfigUpdated: (config: AlbumConfig) => void
  onOpenSettingsTab: () => void
}

export default function AlbumHostModeration({
  eventId,
  eventName,
  config,
  canManageEvent,
  initialCounts,
  onCountsChange,
  onConfigUpdated,
  onOpenSettingsTab,
}: AlbumHostModerationProps) {
  const toast = useToast()

  const [photos, setPhotos] = useState<AlbumPhoto[]>([])
  const [counts, setCounts] = useState<HostAlbumPhotoCounts>(
    () => initialCounts ?? { total: 0, visible: 0, hidden: 0 },
  )
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const [loadingHiddenSupplement, setLoadingHiddenSupplement] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [nextCursor, setNextCursor] = useState<string | null>(null)
  const [hasMore, setHasMore] = useState(false)
  const [lastRefreshedAt, setLastRefreshedAt] = useState<string | null>(null)

  const [visibilityFilter, setVisibilityFilter] = useState<HostModerationFilter>('all')
  const [contributorFilter, setContributorFilter] = useState<string>('all')

  const [confirmReveal, setConfirmReveal] = useState(false)
  const [revealing, setRevealing] = useState(false)
  const [nowMs, setNowMs] = useState(() => Date.now())

  const [busyToggleIds, setBusyToggleIds] = useState<Set<string>>(() => new Set())
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null)
  const [deletingIds, setDeletingIds] = useState<Set<string>>(() => new Set())
  const [previewPhotoId, setPreviewPhotoId] = useState<string | null>(null)

  const [zipProgress, setZipProgress] = useState<ZipProgressState | null>(null)
  const zipAbortRef = useRef<AbortController | null>(null)
  const photosRef = useRef(photos)
  photosRef.current = photos
  const countsRef = useRef(counts)
  countsRef.current = counts
  const onCountsChangeRef = useRef(onCountsChange)
  onCountsChangeRef.current = onCountsChange

  const commitPhotos = useCallback((next: AlbumPhoto[]) => {
    photosRef.current = next
    setPhotos(next)
  }, [])

  const commitCounts = useCallback((next: HostAlbumPhotoCounts) => {
    countsRef.current = next
    setCounts(next)
    onCountsChangeRef.current(next)
  }, [])

  // Batalkan ekspor ZIP apabila komponen ditutup atau berpindah acara.
  useEffect(() => {
    return () => {
      zipAbortRef.current?.abort()
      zipAbortRef.current = null
    }
  }, [eventId])

  const loadInitial = useCallback(
    async (isManualRefresh: boolean) => {
      if (isManualRefresh) setRefreshing(true)
      else setLoading(true)
      setLoadError(null)

      const [photosRes, countsRes] = await Promise.all([
        listHostAlbumPhotos({ eventId, includeHidden: true, cursor: null, limit: PAGE_SIZE }),
        getHostAlbumPhotoCounts(eventId),
      ])

      if (isManualRefresh) setRefreshing(false)
      else setLoading(false)

      if (!photosRes.ok) {
        setLoadError(photosRes.message)
        if (isManualRefresh) toast(photosRes.message)
        return
      }

      commitPhotos(photosRes.data.items)
      setNextCursor(photosRes.data.nextCursor)
      setHasMore(photosRes.data.hasMore)
      setConfirmDeleteId(null)
      setLastRefreshedAt(new Date().toISOString())

      if (countsRes.ok) {
        commitCounts(countsRes.data)
      } else {
        commitCounts(computeHostModerationCounts(photosRes.data.items))
      }

      if (isManualRefresh) {
        toast('Galeri moderasi diperbarui')
      }
    },
    [commitCounts, commitPhotos, eventId, toast],
  )

  useEffect(() => {
    commitPhotos([])
    setNextCursor(null)
    setHasMore(false)
    setVisibilityFilter('all')
    setContributorFilter('all')
    setConfirmReveal(false)
    setConfirmDeleteId(null)
    setPreviewPhotoId(null)
    void loadInitial(false)
  }, [commitPhotos, eventId, loadInitial])

  // Detak hitung mundur ringan ketika album dalam mode jadwal terkunci.
  const isRevealed = useMemo(() => {
    if (!config) return false
    return isAlbumRevealed(config, nowMs)
  }, [config, nowMs])

  const canRevealNow = Boolean(
    canManageEvent && config && config.revealMode === 'scheduled' && !isRevealed,
  )

  useEffect(() => {
    if (!config || config.revealMode !== 'scheduled' || isRevealed) return
    const id = window.setInterval(() => {
      setNowMs(Date.now())
    }, 15_000)
    return () => window.clearInterval(id)
  }, [config, isRevealed])

  // Bila host memilih filter "Tersembunyi" namun foto tersembunyi berada di halaman lebih lama,
  // tarik langsung halaman foto tersembunyi agar tidak perlu klik "Muat lebih banyak" berulang kali.
  const loadedHiddenCount = useMemo(
    () => photos.reduce((acc, item) => acc + (item.isHidden ? 1 : 0), 0),
    [photos],
  )

  useEffect(() => {
    if (visibilityFilter !== 'hidden') return
    if (loading || loadingHiddenSupplement || !hasMore) return
    if (counts.hidden <= loadedHiddenCount) return

    let cancelled = false
    setLoadingHiddenSupplement(true)
    void listHostAlbumPhotos({
      eventId,
      visibility: 'hidden',
      cursor: null,
      limit: PAGE_SIZE,
    }).then((res) => {
      if (cancelled) return
      setLoadingHiddenSupplement(false)
      if (!res.ok || res.data.items.length === 0) return
      commitPhotos(mergeHostAlbumPhotos(photosRef.current, res.data.items))
    })

    return () => {
      cancelled = true
    }
  }, [commitPhotos, counts.hidden, eventId, hasMore, loadedHiddenCount, loading, loadingHiddenSupplement, visibilityFilter])

  const contributors = useMemo(() => buildHostContributorOptions(photos), [photos])

  useEffect(() => {
    if (contributorFilter === 'all') return
    if (!contributors.some((c) => c.id === contributorFilter)) {
      setContributorFilter('all')
    }
  }, [contributorFilter, contributors])

  const contributorOptions = useMemo<SelectOption<string>[]>(
    () => [
      {
        value: 'all',
        label: 'Semua tamu',
        badge: String(photos.length),
      },
      ...contributors.map((c) => ({
        value: c.id,
        label: c.name,
        badge: String(c.totalCount),
      })),
    ],
    [contributors, photos.length],
  )

  const filteredPhotos = useMemo(
    () =>
      filterHostAlbumPhotos(photos, {
        visibility: visibilityFilter,
        contributorId: contributorFilter,
      }),
    [contributorFilter, photos, visibilityFilter],
  )

  const previewIndex = useMemo(() => {
    if (!previewPhotoId) return -1
    return filteredPhotos.findIndex((p) => p.id === previewPhotoId)
  }, [filteredPhotos, previewPhotoId])

  const handleLoadMore = async () => {
    if (!nextCursor || loadingMore) return
    setLoadingMore(true)
    const res = await listHostAlbumPhotos({
      eventId,
      includeHidden: true,
      cursor: nextCursor,
      limit: PAGE_SIZE,
    })
    setLoadingMore(false)
    if (!res.ok) {
      toast(res.message)
      return
    }
    commitPhotos(mergeHostAlbumPhotos(photosRef.current, res.data.items))
    setNextCursor(res.data.nextCursor)
    setHasMore(res.data.hasMore)
  }

  const handleToggleHidden = useCallback(
    async (photo: AlbumPhoto) => {
      if (!canManageEvent || busyToggleIds.has(photo.id) || deletingIds.has(photo.id)) return
      const previousHidden = photo.isHidden
      const nextHidden = !previousHidden

      setConfirmDeleteId((curr) => (curr === photo.id ? null : curr))
      setBusyToggleIds((prev) => new Set(prev).add(photo.id))

      // Bila pratinjau sedang aktif pada filter khusus (Tampil/Tersembunyi),
      // geser ke foto tetangga agar moderasi beruntun tetap mulus.
      if (previewPhotoId === photo.id && visibilityFilter !== 'all') {
        const currentIdx = filteredPhotos.findIndex((p) => p.id === photo.id)
        const nextCandidate =
          filteredPhotos[currentIdx + 1] ?? filteredPhotos[currentIdx - 1] ?? null
        setPreviewPhotoId(nextCandidate ? nextCandidate.id : null)
      }

      // Update optimis sinkron pada daftar foto & counter
      const applied = applyOptimisticPhotoHidden(
        photosRef.current,
        countsRef.current,
        photo.id,
        nextHidden,
      )
      if (applied.changed) {
        commitPhotos(applied.photos)
        commitCounts(applied.counts)
      }

      const res = await setAlbumPhotoHidden(photo.id, nextHidden)

      setBusyToggleIds((prev) => {
        const next = new Set(prev)
        next.delete(photo.id)
        return next
      })

      if (!res.ok) {
        // Rollback bersih untuk foto ini saja agar aman terhadap aksi paralel pada foto lain.
        const rolled = applyOptimisticPhotoHidden(
          photosRef.current,
          countsRef.current,
          photo.id,
          previousHidden,
        )
        if (rolled.changed) {
          commitPhotos(rolled.photos)
          commitCounts(rolled.counts)
        }
        toast(res.message)
        return
      }

      toast(
        nextHidden
          ? 'Foto disembunyikan dari galeri tamu'
          : 'Foto ditampilkan kembali di galeri tamu',
      )
    },
    [
      busyToggleIds,
      canManageEvent,
      commitCounts,
      commitPhotos,
      deletingIds,
      filteredPhotos,
      previewPhotoId,
      toast,
      visibilityFilter,
    ],
  )

  const handleDeletePhoto = useCallback(
    async (photo: AlbumPhoto): Promise<boolean> => {
      if (!canManageEvent || deletingIds.has(photo.id)) return false
      setDeletingIds((prev) => new Set(prev).add(photo.id))

      const res = await deleteHostAlbumPhoto(photo.id)

      setDeletingIds((prev) => {
        const next = new Set(prev)
        next.delete(photo.id)
        return next
      })

      if (!res.ok) {
        toast(res.message)
        return false
      }

      // Bila pratinjau terbuka pada foto yang baru dihapus, geser ke foto tetangga atau tutup.
      if (previewPhotoId === photo.id) {
        const currentIdx = filteredPhotos.findIndex((p) => p.id === photo.id)
        const nextCandidate =
          filteredPhotos[currentIdx + 1] ?? filteredPhotos[currentIdx - 1] ?? null
        setPreviewPhotoId(nextCandidate ? nextCandidate.id : null)
      }

      const applied = applyOptimisticPhotoDeleted(
        photosRef.current,
        countsRef.current,
        photo.id,
      )
      if (applied.removed) {
        commitPhotos(applied.photos)
        commitCounts(applied.counts)
      }
      setConfirmDeleteId((curr) => (curr === photo.id ? null : curr))
      toast('Foto dihapus permanen')
      return true
    },
    [canManageEvent, commitCounts, commitPhotos, deletingIds, filteredPhotos, previewPhotoId, toast],
  )

  const handleRevealNow = async () => {
    if (!canRevealNow || revealing) return
    setRevealing(true)
    const res = await revealAlbumNow(eventId)
    setRevealing(false)

    if (!res.ok) {
      toast(res.message)
      return
    }

    setConfirmReveal(false)
    setNowMs(Date.now())
    onConfigUpdated(res.data)
    toast('Galeri Album Acara kini terbuka untuk tamu')
  }

  /** Mengumpulkan seluruh foto tampil (tidak tersembunyi) lintas halaman untuk arsip ZIP host. */
  const collectAllVisiblePhotos = useCallback(
    async (signal: AbortSignal): Promise<AlbumPhoto[]> => {
      const collected: AlbumPhoto[] = []
      const seen = new Set<string>()
      let cursor: string | null = null
      let keepFetching = true

      while (keepFetching) {
        if (signal.aborted) {
          throw new DOMException('Pengunduhan dibatalkan.', 'AbortError')
        }
        const page = await listHostAlbumPhotos({
          eventId,
          includeHidden: false,
          cursor,
          limit: 100,
        })
        if (signal.aborted) {
          throw new DOMException('Pengunduhan dibatalkan.', 'AbortError')
        }
        if (!page.ok) {
          throw new Error(page.message)
        }
        for (const item of page.data.items) {
          if (seen.has(item.id) || item.isHidden) continue
          seen.add(item.id)
          collected.push(item)
        }
        if (page.data.hasMore && page.data.nextCursor) {
          cursor = page.data.nextCursor
        } else {
          keepFetching = false
        }
      }

      return collected
    },
    [eventId],
  )

  const handleExportAllZip = async () => {
    if (zipProgress !== null) return
    const controller = new AbortController()
    zipAbortRef.current = controller

    try {
      let targetPhotos: AlbumPhoto[]
      if (!hasMore && photos.length > 0) {
        targetPhotos = photos.filter((p) => !p.isHidden)
      } else {
        setZipProgress({
          phase: 'collecting',
          completed: 0,
          total: counts.visible,
          failed: 0,
        })
        targetPhotos = await collectAllVisiblePhotos(controller.signal)
      }

      if (controller.signal.aborted) return
      if (targetPhotos.length === 0) {
        toast('Tidak ada foto tampil yang dapat diunduh.')
        return
      }

      setZipProgress({
        phase: 'downloading',
        completed: 0,
        total: targetPhotos.length,
        failed: 0,
      })

      // Dynamic import: chunk `albumZip` hanya dimuat saat host mengklik Unduh Semua (ZIP).
      const { exportAlbumPhotosAsZip } = await import('./albumZip')
      const result = await exportAlbumPhotosAsZip({
        photos: targetPhotos,
        resolvePhotoUrl: safeFullPhotoUrl,
        zipFilename: `${config?.slug || eventName || 'album-acara'}-arsip`,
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
        toast(
          `ZIP tersimpan (${result.exportedCount} foto berhasil, ${result.failedCount} gagal dimuat).`,
        )
      } else {
        toast(`Arsip ZIP tersimpan (${result.exportedCount} foto).`)
      }
    } catch (err) {
      if (controller.signal.aborted || (err instanceof DOMException && err.name === 'AbortError')) {
        return
      }
      toast(
        err instanceof Error && err.message.trim()
          ? err.message
          : 'Gagal menyusun arsip ZIP. Silakan coba lagi.',
      )
    } finally {
      if (zipAbortRef.current === controller) {
        zipAbortRef.current = null
      }
      setZipProgress(null)
    }
  }

  const handleCancelZip = () => {
    zipAbortRef.current?.abort()
    zipAbortRef.current = null
    setZipProgress(null)
    toast('Pengunduhan ZIP dibatalkan')
  }

  const zipProgressRatio =
    zipProgress && zipProgress.total > 0
      ? Math.min(1, zipProgress.completed / zipProgress.total)
      : 0

  const revealStatusLabel = useMemo(() => {
    if (!config) return 'Belum diatur'
    if (isRevealed) return 'Terbuka'
    const compact = formatRevealCountdownCompact(config.revealAt, nowMs)
    return `Terkunci · ${compact}`
  }, [config, isRevealed, nowMs])

  const revealStatusSub = useMemo(() => {
    if (!config) return 'Simpan pengaturan dahulu'
    if (!config.guestCanViewAll) return 'Hanya roll masing-masing'
    if (isRevealed) {
      return config.revealMode === 'live' ? 'Langsung tampil' : 'Jadwal reveal tercapai'
    }
    return 'Menunggu jadwal reveal'
  }, [config, isRevealed])

  return (
    <div className="space-y-4">
      {/* ======================== BAR STATUS & AKSI CEPAT ======================== */}
      <div className="rounded-2xl border border-line bg-subtle/40 p-3.5 sm:p-4">
        {/* Statistik ringkas 4 kolom */}
        <dl className="grid grid-cols-2 gap-2.5 lg:grid-cols-4">
          <div className="rounded-xl border border-line bg-surface px-3.5 py-2.5">
            <dt className="text-xs font-semibold text-mute">Total foto</dt>
            <dd className="mt-1 font-display text-2xl font-semibold leading-none tabular-nums text-ink">
              {counts.total}
            </dd>
          </div>
          <div className="rounded-xl border border-line bg-surface px-3.5 py-2.5">
            <dt className="text-xs font-semibold text-mute">Tampil</dt>
            <dd className="mt-1 font-display text-2xl font-semibold leading-none tabular-nums text-primary-text">
              {counts.visible}
            </dd>
          </div>
          <div className="rounded-xl border border-line bg-surface px-3.5 py-2.5">
            <dt className="text-xs font-semibold text-mute">Tersembunyi</dt>
            <dd
              className={`mt-1 font-display text-2xl font-semibold leading-none tabular-nums ${
                counts.hidden > 0 ? 'text-warn-text' : 'text-ink'
              }`}
            >
              {counts.hidden}
            </dd>
          </div>
          <div className="rounded-xl border border-line bg-surface px-3.5 py-2.5">
            <dt className="text-xs font-semibold text-mute">Status Reveal</dt>
            <dd className="mt-1 flex items-center gap-1.5 text-sm font-bold leading-snug text-ink">
              {config ? (
                isRevealed ? (
                  <span className="inline-flex items-center gap-1.5 text-primary-text">
                    <span className="h-2 w-2 shrink-0 rounded-full bg-primary-solid" aria-hidden />
                    <span className="truncate">{revealStatusLabel}</span>
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 text-warn-text">
                    <Lock size={14} className="shrink-0" aria-hidden />
                    <span className="truncate tabular-nums">{revealStatusLabel}</span>
                  </span>
                )
              ) : (
                <span className="truncate text-mute">{revealStatusLabel}</span>
              )}
            </dd>
            <p className="mt-0.5 truncate text-[11px] font-medium text-mute">{revealStatusSub}</p>
          </div>
        </dl>

        {/* Tombol Aksi Cepat */}
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2">
            {canRevealNow && !confirmReveal && (
              <button
                type="button"
                onClick={() => setConfirmReveal(true)}
                className="btn-danger !min-h-[42px] !px-3.5 text-xs font-bold"
              >
                <Unlock size={15} aria-hidden />
                Buka Reveal Sekarang
              </button>
            )}

            <button
              type="button"
              disabled={zipProgress !== null || counts.visible === 0}
              onClick={() => void handleExportAllZip()}
              className="btn-primary !min-h-[42px] !px-3.5 text-xs font-bold"
            >
              {zipProgress !== null ? (
                <Loader2 size={15} className="animate-spin" aria-hidden />
              ) : (
                <Archive size={15} aria-hidden />
              )}
              Unduh Semua (ZIP)
            </button>

            <button
              type="button"
              disabled={loading || refreshing}
              onClick={() => void loadInitial(true)}
              className="btn-soft !min-h-[42px] !px-3.5 text-xs font-bold"
            >
              <RefreshCw
                size={15}
                className={refreshing ? 'animate-spin text-primary-text' : ''}
                aria-hidden
              />
              {refreshing ? 'Memuat…' : 'Muat Ulang'}
            </button>
          </div>

          {lastRefreshedAt && (
            <span className="text-xs font-medium tabular-nums text-mute">
              Diperbarui {formatTime(lastRefreshedAt)}
            </span>
          )}
        </div>

        {/* Konfirmasi 2-ketukan untuk Buka Reveal Sekarang */}
        {canRevealNow && confirmReveal && (
          <div
            role="alertdialog"
            aria-label="Konfirmasi buka reveal galeri"
            className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-warn-text/30 bg-warn-bg px-3.5 py-2.5 text-warn-text"
          >
            <div className="flex min-w-0 items-start gap-2">
              <AlertTriangle size={16} className="mt-0.5 shrink-0" aria-hidden />
              <p className="text-xs font-semibold leading-relaxed">
                Buka galeri bersama sekarang? Semua foto tampil akan langsung terlihat oleh tamu
                dan jadwal hitung mundur akan selesai.
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <button
                type="button"
                disabled={revealing}
                onClick={() => setConfirmReveal(false)}
                className="btn-soft !min-h-[38px] !bg-surface !px-3 text-xs font-bold"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={revealing}
                onClick={() => void handleRevealNow()}
                className="btn-primary !min-h-[38px] !px-3.5 text-xs font-bold"
              >
                {revealing ? (
                  <>
                    <Loader2 size={14} className="animate-spin" aria-hidden />
                    Membuka…
                  </>
                ) : (
                  <>
                    <Unlock size={14} aria-hidden />
                    Ya, Buka Sekarang
                  </>
                )}
              </button>
            </div>
          </div>
        )}

        {/* Bilah Progres Ekspor ZIP Non-Blocking */}
        {zipProgress && (
          <div
            role="status"
            aria-live="polite"
            className="mt-3 rounded-xl border border-line bg-surface p-3.5"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2">
                <Loader2 size={15} className="shrink-0 animate-spin text-primary-text" aria-hidden />
                <p className="truncate text-xs font-semibold tabular-nums text-ink">
                  {zipProgress.phase === 'collecting'
                    ? 'Menyiapkan seluruh daftar foto tampil…'
                    : zipProgress.phase === 'packing'
                      ? `Menyusun berkas ZIP (${zipProgress.total} foto)…`
                      : `Mengunduh ${zipProgress.completed} / ${zipProgress.total} foto…`}
                </p>
              </div>
              <button
                type="button"
                onClick={handleCancelZip}
                className="btn-soft !min-h-[34px] !rounded-lg !px-2.5 text-xs font-bold"
              >
                <X size={13} aria-hidden />
                Batal
              </button>
            </div>
            <div className="mt-2.5 h-1.5 overflow-hidden rounded-full bg-subtle">
              <div
                className="h-full w-full origin-left rounded-full bg-primary-solid transition-transform duration-150"
                style={{
                  transform: `scaleX(${
                    zipProgress.phase === 'collecting' ? 0.1 : Math.max(0.06, zipProgressRatio)
                  })`,
                }}
              />
            </div>
          </div>
        )}
      </div>

      {/* ======================== BILAH FILTER ======================== */}
      {counts.total > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter visibilitas foto">
            {(
              [
                { id: 'all' as const, label: 'Semua', count: counts.total },
                { id: 'visible' as const, label: 'Tampil', count: counts.visible },
                { id: 'hidden' as const, label: 'Tersembunyi', count: counts.hidden },
              ] as const
            ).map((pill) => {
              const active = visibilityFilter === pill.id
              return (
                <button
                  key={pill.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setVisibilityFilter(pill.id)}
                  className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-full border px-3.5 text-xs font-bold transition-[transform,background-color,border-color,color] duration-150 active:scale-[0.97] ${
                    active
                      ? 'border-primary-solid bg-primary-solid text-white'
                      : 'border-line bg-surface text-ink hover:bg-subtle'
                  }`}
                >
                  <span>{pill.label}</span>
                  <span
                    className={`rounded-full px-1.5 py-0.5 text-[11px] font-bold tabular-nums leading-none ${
                      active
                        ? 'bg-white/20 text-white'
                        : pill.id === 'hidden' && pill.count > 0
                          ? 'bg-warn-bg text-warn-text'
                          : 'bg-subtle text-mute'
                    }`}
                  >
                    {pill.count}
                  </span>
                </button>
              )
            })}
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {contributors.length > 1 && (
              <SelectDropdown<string>
                compact
                ariaLabel="Filter berdasarkan tamu"
                value={contributorFilter}
                options={contributorOptions}
                leadingIcon={<Users size={14} aria-hidden />}
                className="min-w-[12.5rem]"
                onChange={setContributorFilter}
              />
            )}
            <span className="text-xs font-medium tabular-nums text-mute">
              {filteredPhotos.length} dari {photos.length} termuat
            </span>
          </div>
        </div>
      )}

      {/* ======================== GALAT MUAT ======================== */}
      {loadError && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-warn-text/30 bg-warn-bg px-4 py-3 text-warn-text">
          <div className="flex min-w-0 items-start gap-2.5">
            <AlertTriangle size={17} className="mt-0.5 shrink-0" aria-hidden />
            <div className="min-w-0">
              <p className="text-sm font-bold">Gagal memuat galeri moderasi</p>
              <p className="text-xs font-medium">{loadError}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void loadInitial(true)}
            className="btn-soft !min-h-[38px] !bg-surface !px-3 text-xs font-bold"
          >
            <RefreshCw size={14} aria-hidden />
            Coba Lagi
          </button>
        </div>
      )}

      {/* ======================== GRID MODERASI ======================== */}
      {loading ? (
        <div
          className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5"
          role="status"
          aria-label="Memuat foto Album Acara"
          aria-busy="true"
        >
          {[0, 1, 2, 3, 4, 5, 6, 7].map((idx) => (
            <div key={idx} className="overflow-hidden rounded-2xl border border-line bg-surface">
              <div className="skeleton aspect-[4/5] w-full" />
              <div className="space-y-2 p-2.5">
                <div className="skeleton h-3.5 w-3/4 rounded" />
                <div className="skeleton h-3 w-1/2 rounded" />
                <div className="skeleton h-9 w-full rounded-xl" />
              </div>
            </div>
          ))}
        </div>
      ) : photos.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-line bg-subtle/45 px-6 py-10 text-center">
          <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-surface text-primary-text ring-1 ring-line">
            <Camera size={22} aria-hidden />
          </span>
          <p className="mt-3 text-base font-semibold text-ink">
            {config ? 'Belum ada foto yang diunggah tamu' : 'Pengaturan album belum disimpan'}
          </p>
          <p className="mx-auto mt-1 max-w-md text-sm text-mute">
            {config
              ? 'Setelah tamu memindai QR meja dan mengunggah momen, foto mereka akan tampil di sini untuk dimoderasi.'
              : 'Simpan tautan album terlebih dahulu di tab Pengaturan & QR agar tamu dapat mulai mengunggah foto.'}
          </p>
          <div className="mt-4 flex flex-wrap justify-center gap-2">
            {!config ? (
              <button
                type="button"
                onClick={onOpenSettingsTab}
                className="btn-primary !min-h-[42px] !px-4 text-sm"
              >
                <SlidersHorizontal size={16} aria-hidden />
                Buka Pengaturan &amp; QR
              </button>
            ) : (
              <button
                type="button"
                disabled={refreshing}
                onClick={() => void loadInitial(true)}
                className="btn-soft !min-h-[42px] !px-4 text-sm"
              >
                <RefreshCw size={15} className={refreshing ? 'animate-spin' : ''} aria-hidden />
                Periksa Foto Baru
              </button>
            )}
          </div>
        </div>
      ) : filteredPhotos.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-line bg-subtle/45 px-6 py-9 text-center">
          {loadingHiddenSupplement ? (
            <p className="inline-flex items-center gap-2 text-sm font-semibold text-mute">
              <Loader2 size={16} className="animate-spin text-primary-text" aria-hidden />
              Mencari foto tersembunyi…
            </p>
          ) : (
            <>
              <p className="text-sm font-semibold text-ink">
                Tidak ada foto yang cocok dengan filter ini
              </p>
              <div className="mt-3 flex flex-wrap justify-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setVisibilityFilter('all')
                    setContributorFilter('all')
                  }}
                  className="btn-soft !min-h-[40px] !px-3.5 text-xs font-bold"
                >
                  Tampilkan Semua
                </button>
                {hasMore && (
                  <button
                    type="button"
                    disabled={loadingMore}
                    onClick={() => void handleLoadMore()}
                    className="btn-tint !min-h-[40px] !px-3.5 text-xs font-bold"
                  >
                    {loadingMore ? 'Memuat…' : 'Muat lebih banyak'}
                  </button>
                )}
              </div>
            </>
          )}
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
            {filteredPhotos.map((photo) => {
              const thumbUrl = safeAssetUrl(photo.thumbPath)
              const preset = getAlbumFilmPreset(photo.filterUsed)
              const isToggleBusy = busyToggleIds.has(photo.id)
              const isDeleting = deletingIds.has(photo.id)
              const isConfirmingDelete = confirmDeleteId === photo.id

              return (
                <article
                  key={photo.id}
                  className={`flex flex-col overflow-hidden rounded-2xl border transition-[border-color,background-color] duration-150 ${
                    photo.isHidden
                      ? 'border-warn-text/35 bg-warn-bg/20'
                      : 'border-line bg-surface'
                  }`}
                >
                  {/* Thumbnail dapat diklik untuk pratinjau ukuran penuh */}
                  <button
                    type="button"
                    onClick={() => setPreviewPhotoId(photo.id)}
                    aria-label={`Pratinjau foto oleh ${photo.participantName}`}
                    className="group relative aspect-[4/5] w-full overflow-hidden bg-subtle text-left focus-visible:outline-offset-[-3px]"
                  >
                    {thumbUrl ? (
                      <img
                        src={thumbUrl}
                        alt={`Foto oleh ${photo.participantName}`}
                        width={photo.width}
                        height={photo.height}
                        loading="lazy"
                        decoding="async"
                        className={`h-full w-full object-cover transition-[opacity,transform] duration-200 motion-reduce:transition-none ${
                          photo.isHidden
                            ? 'opacity-45 grayscale-[30%]'
                            : 'opacity-100 group-hover:scale-[1.02] motion-reduce:group-hover:scale-100'
                        }`}
                      />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center text-xs font-medium text-mute">
                        Pratinjau tidak tersedia
                      </div>
                    )}

                    {/* Badge Preset Film */}
                    <span className="pointer-events-none absolute left-2 top-2 inline-flex items-center rounded-full bg-surface/90 px-2 py-0.5 text-[11px] font-semibold text-ink ring-1 ring-line/80">
                      {preset.label}
                    </span>

                    {/* Pil Status Tersembunyi */}
                    {photo.isHidden && (
                      <span className="pointer-events-none absolute right-2 top-2 inline-flex items-center gap-1 rounded-full border border-warn-text/25 bg-warn-bg px-2 py-0.5 text-[11px] font-bold text-warn-text">
                        <EyeOff size={11} aria-hidden />
                        Tersembunyi
                      </span>
                    )}
                  </button>

                  {/* Metadata & Aksi Moderasi */}
                  <div className="flex flex-1 flex-col justify-between gap-2.5 p-2.5">
                    <div className="min-w-0">
                      <p
                        className={`truncate text-sm font-bold leading-snug ${
                          photo.isHidden ? 'text-mute' : 'text-ink'
                        }`}
                        title={photo.participantName}
                      >
                        {photo.participantName}
                      </p>
                      <p className="mt-0.5 truncate text-[11px] font-medium tabular-nums text-mute">
                        {formatPhotoTimeCompact(photo.createdAt)}
                      </p>
                    </div>

                    {canManageEvent && (
                      <div className="pt-0.5">
                        {isConfirmingDelete ? (
                          <div
                            role="alertdialog"
                            aria-label={`Konfirmasi hapus foto oleh ${photo.participantName}`}
                            className="space-y-1.5 rounded-xl border border-absent-text/25 bg-absent-bg/70 p-2"
                          >
                            <p className="text-[11px] font-bold text-absent-text">
                              Hapus permanen?
                            </p>
                            <div className="grid grid-cols-2 gap-1.5">
                              <button
                                type="button"
                                disabled={isDeleting}
                                onClick={() => setConfirmDeleteId(null)}
                                className="inline-flex min-h-[34px] items-center justify-center rounded-lg border border-line bg-surface px-2 text-xs font-bold text-ink transition-[transform,background-color] duration-150 hover:bg-subtle active:scale-[0.97] disabled:opacity-50"
                              >
                                Batal
                              </button>
                              <button
                                type="button"
                                disabled={isDeleting}
                                onClick={() => void handleDeletePhoto(photo)}
                                className="inline-flex min-h-[34px] items-center justify-center gap-1 rounded-lg bg-absent-solid px-2 text-xs font-bold text-white transition-[transform,opacity] duration-150 hover:brightness-95 active:scale-[0.97] disabled:opacity-50"
                              >
                                {isDeleting ? (
                                  <Loader2 size={12} className="animate-spin" aria-hidden />
                                ) : null}
                                {isDeleting ? 'Hapus…' : 'Hapus'}
                              </button>
                            </div>
                          </div>
                        ) : (
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={isToggleBusy || isDeleting}
                              onClick={() => void handleToggleHidden(photo)}
                              className={`inline-flex min-h-[38px] min-w-0 flex-1 items-center justify-center gap-1.5 rounded-xl border px-2.5 text-xs font-bold transition-[transform,background-color,border-color,color,opacity] duration-150 active:scale-[0.97] disabled:opacity-50 ${
                                photo.isHidden
                                  ? 'border-primary-solid/35 bg-primary-bg text-primary-text hover:brightness-95'
                                  : 'border-line bg-surface text-ink hover:bg-subtle'
                              }`}
                            >
                              {isToggleBusy ? (
                                <Loader2 size={13} className="shrink-0 animate-spin" aria-hidden />
                              ) : photo.isHidden ? (
                                <Eye size={13} className="shrink-0" aria-hidden />
                              ) : (
                                <EyeOff size={13} className="shrink-0" aria-hidden />
                              )}
                              <span className="truncate">
                                {photo.isHidden ? 'Tampilkan' : 'Sembunyikan'}
                              </span>
                            </button>

                            <button
                              type="button"
                              disabled={isToggleBusy || isDeleting}
                              onClick={() => setConfirmDeleteId(photo.id)}
                              aria-label={`Hapus foto oleh ${photo.participantName}`}
                              title="Hapus foto"
                              className="inline-flex h-[38px] w-[38px] shrink-0 items-center justify-center rounded-xl border border-line bg-surface text-mute transition-[transform,background-color,border-color,color] duration-150 hover:border-absent-text/30 hover:bg-absent-bg hover:text-absent-text active:scale-[0.97] disabled:opacity-50"
                            >
                              <Trash2 size={14} aria-hidden />
                            </button>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </article>
              )
            })}
          </div>

          {/* Paginasi */}
          {hasMore && (
            <div className="flex flex-col items-center gap-2 pt-2">
              <button
                type="button"
                disabled={loadingMore}
                onClick={() => void handleLoadMore()}
                className="btn-soft !min-h-[44px] !px-5 text-sm font-bold"
              >
                {loadingMore ? (
                  <>
                    <Loader2 size={15} className="animate-spin text-primary-text" aria-hidden />
                    Memuat foto lainnya…
                  </>
                ) : (
                  'Muat lebih banyak'
                )}
              </button>
              <p className="text-xs font-medium tabular-nums text-mute">
                {photos.length} dari {counts.total} foto termuat
              </p>
            </div>
          )}
        </>
      )}

      {/* ======================== LIGHTBOX PRATINJAU HOST ======================== */}
      <HostPhotoPreviewModal
        open={previewIndex >= 0}
        photos={filteredPhotos}
        currentIndex={previewIndex}
        slug={config?.slug || eventName || 'album'}
        canManageEvent={canManageEvent}
        busyToggleIds={busyToggleIds}
        deletingIds={deletingIds}
        onChangeIndex={(nextIndex) => {
          const next = filteredPhotos[nextIndex]
          if (next) setPreviewPhotoId(next.id)
        }}
        onClose={() => setPreviewPhotoId(null)}
        onToggleHidden={(photo) => void handleToggleHidden(photo)}
        onDeletePhoto={handleDeletePhoto}
      />
    </div>
  )
}

interface HostPhotoPreviewModalProps {
  open: boolean
  photos: readonly AlbumPhoto[]
  currentIndex: number
  slug: string
  canManageEvent: boolean
  busyToggleIds: ReadonlySet<string>
  deletingIds: ReadonlySet<string>
  onChangeIndex: (nextIndex: number) => void
  onClose: () => void
  onToggleHidden: (photo: AlbumPhoto) => void
  onDeletePhoto: (photo: AlbumPhoto) => Promise<boolean>
}

function HostPhotoPreviewModal({
  open,
  photos,
  currentIndex,
  slug,
  canManageEvent,
  busyToggleIds,
  deletingIds,
  onChangeIndex,
  onClose,
  onToggleHidden,
  onDeletePhoto,
}: HostPhotoPreviewModalProps) {
  const safeIndex =
    photos.length > 0 && currentIndex >= 0
      ? Math.max(0, Math.min(photos.length - 1, currentIndex))
      : -1
  const activePhoto = safeIndex >= 0 ? photos[safeIndex] : null
  const activePhotoId = activePhoto?.id ?? null

  const loadedFullIdsRef = useRef<Set<string>>(new Set())
  const downloadTimerRef = useRef<number | null>(null)

  const [fullLoadedId, setFullLoadedId] = useState<string | null>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [downloading, setDownloading] = useState(false)
  const [downloadedId, setDownloadedId] = useState<string | null>(null)

  const hasPrev = safeIndex > 0
  const hasNext = safeIndex >= 0 && safeIndex < photos.length - 1

  const goPrev = useCallback(() => {
    if (hasPrev) onChangeIndex(safeIndex - 1)
  }, [hasPrev, onChangeIndex, safeIndex])

  const goNext = useCallback(() => {
    if (hasNext) onChangeIndex(safeIndex + 1)
  }, [hasNext, onChangeIndex, safeIndex])

  useEffect(() => {
    setConfirmDelete(false)
    if (activePhotoId && loadedFullIdsRef.current.has(activePhotoId)) {
      setFullLoadedId(activePhotoId)
    } else {
      setFullLoadedId(null)
    }
  }, [activePhotoId, open])

  useEffect(() => {
    return () => {
      if (downloadTimerRef.current !== null) window.clearTimeout(downloadTimerRef.current)
    }
  }, [])

  // Kunci gulir latar dan aktifkan pintasan keyboard instan (Escape, ←, →).
  useEffect(() => {
    if (!open) return
    const prevOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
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
    return () => {
      document.body.style.overflow = prevOverflow
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [goNext, goPrev, onClose, open])

  const thumbUrl = useMemo(() => safeAssetUrl(activePhoto?.thumbPath), [activePhoto?.thumbPath])
  const fullUrl = useMemo(() => safeAssetUrl(activePhoto?.storagePath), [activePhoto?.storagePath])

  if (!open || !activePhoto) return null

  const preset = getAlbumFilmPreset(activePhoto.filterUsed)
  const isFullReady = fullLoadedId === activePhoto.id
  const isToggleBusy = busyToggleIds.has(activePhoto.id)
  const isDeleting = deletingIds.has(activePhoto.id)
  const isDownloaded = downloadedId === activePhoto.id

  const handleBackdropClick = (e: MouseEvent<HTMLDivElement>) => {
    if (e.target === e.currentTarget) onClose()
  }

  const handleDownloadSingle = async () => {
    if (!fullUrl || downloading) return
    setDownloading(true)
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
      downloadTimerRef.current = window.setTimeout(() => setDownloadedId(null), 2200)
    } catch {
      const anchor = document.createElement('a')
      anchor.href = fullUrl
      anchor.target = '_blank'
      anchor.rel = 'noopener noreferrer'
      document.body.appendChild(anchor)
      anchor.click()
      anchor.remove()
    } finally {
      setDownloading(false)
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Pratinjau foto ${safeIndex + 1} dari ${photos.length}`}
      onMouseDown={handleBackdropClick}
      className="animate-fade fixed inset-0 z-[90] flex items-center justify-center bg-ink/60 p-3 sm:p-6 [overscroll-behavior:contain]"
    >
      <div className="animate-pop card flex max-h-[92dvh] w-full max-w-4xl flex-col overflow-hidden bg-surface">
        {/* Header pratinjau */}
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-line px-4 py-3 sm:px-5">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <span className="rounded-full bg-subtle px-2.5 py-0.5 text-xs font-bold tabular-nums text-ink">
              {safeIndex + 1} / {photos.length}
            </span>
            <p className="truncate text-sm font-bold text-ink">{activePhoto.participantName}</p>
            <span className="rounded-full bg-subtle px-2 py-0.5 text-[11px] font-semibold text-mute">
              {preset.label}
            </span>
            <span
              className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-bold ${
                activePhoto.isHidden
                  ? 'bg-warn-bg text-warn-text'
                  : 'bg-primary-bg text-primary-text'
              }`}
            >
              {activePhoto.isHidden ? (
                <>
                  <EyeOff size={11} aria-hidden /> Tersembunyi
                </>
              ) : (
                <>
                  <Eye size={11} aria-hidden /> Tampil
                </>
              )}
            </span>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup pratinjau"
            title="Tutup (Esc)"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-line bg-surface text-mute transition-[transform,background-color,color] duration-150 hover:bg-subtle hover:text-ink active:scale-[0.97]"
          >
            <X size={18} aria-hidden />
          </button>
        </div>

        {/* Panggung foto */}
        <div className="relative flex min-h-[280px] flex-1 items-center justify-center overflow-hidden bg-subtle/65 p-3 sm:p-5">
          {photos.length > 1 && (
            <button
              type="button"
              disabled={!hasPrev}
              onClick={goPrev}
              aria-label="Foto sebelumnya"
              title="Sebelumnya (←)"
              className="absolute left-3 top-1/2 z-10 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full border border-line bg-surface/95 text-ink shadow-soft transition-[transform,background-color,opacity] duration-150 hover:bg-surface active:scale-[0.97] disabled:pointer-events-none disabled:opacity-30"
            >
              <ChevronLeft size={19} aria-hidden />
            </button>
          )}

          <div className="relative flex max-h-[62dvh] max-w-full items-center justify-center overflow-hidden rounded-xl border border-line bg-surface">
            {thumbUrl && (
              <img
                src={thumbUrl}
                alt=""
                aria-hidden
                className="max-h-[62dvh] max-w-full object-contain"
              />
            )}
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
                className="pointer-events-none absolute right-2.5 top-2.5 inline-flex items-center gap-1 rounded-full bg-surface/90 px-2 py-0.5 text-[11px] font-semibold text-mute ring-1 ring-line"
              >
                <Loader2 size={11} className="animate-spin text-primary-text" />
                HD
              </span>
            )}
          </div>

          {photos.length > 1 && (
            <button
              type="button"
              disabled={!hasNext}
              onClick={goNext}
              aria-label="Foto berikutnya"
              title="Berikutnya (→)"
              className="absolute right-3 top-1/2 z-10 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full border border-line bg-surface/95 text-ink shadow-soft transition-[transform,background-color,opacity] duration-150 hover:bg-surface active:scale-[0.97] disabled:pointer-events-none disabled:opacity-30"
            >
              <ChevronRight size={19} aria-hidden />
            </button>
          )}
        </div>

        {/* Footer metadata & aksi moderasi */}
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-t border-line bg-surface px-4 py-3 sm:px-5">
          <div className="min-w-0 text-xs text-mute tabular-nums">
            <p className="font-semibold text-ink">{formatPhotoTimeFull(activePhoto.createdAt)}</p>
            <p className="mt-0.5">
              {activePhoto.width}×{activePhoto.height} px · {formatByteSize(activePhoto.sizeBytes)}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {confirmDelete ? (
              <div
                role="alertdialog"
                aria-label="Konfirmasi hapus foto"
                className="flex items-center gap-2 rounded-xl border border-absent-text/25 bg-absent-bg/75 px-3 py-1.5"
              >
                <span className="text-xs font-bold text-absent-text">Hapus permanen?</span>
                <button
                  type="button"
                  disabled={isDeleting}
                  onClick={() => setConfirmDelete(false)}
                  className="btn-soft !min-h-[36px] !rounded-lg !bg-surface !px-2.5 text-xs font-bold"
                >
                  Batal
                </button>
                <button
                  type="button"
                  disabled={isDeleting}
                  onClick={() => {
                    void onDeletePhoto(activePhoto).then((ok) => {
                      if (ok) setConfirmDelete(false)
                    })
                  }}
                  className="inline-flex min-h-[36px] items-center justify-center gap-1 rounded-lg bg-absent-solid px-3 text-xs font-bold text-white transition-[transform,opacity] duration-150 hover:brightness-95 active:scale-[0.97] disabled:opacity-50"
                >
                  {isDeleting ? 'Menghapus…' : 'Hapus'}
                </button>
              </div>
            ) : (
              <>
                <button
                  type="button"
                  disabled={downloading || !fullUrl}
                  onClick={() => void handleDownloadSingle()}
                  className="btn-soft !min-h-[40px] !px-3 text-xs font-bold"
                >
                  {downloading ? (
                    <Loader2 size={14} className="animate-spin" aria-hidden />
                  ) : isDownloaded ? (
                    <Check size={14} className="text-primary-text" aria-hidden />
                  ) : (
                    <Download size={14} aria-hidden />
                  )}
                  {isDownloaded ? 'Tersimpan' : 'Unduh'}
                </button>

                {canManageEvent && (
                  <>
                    <button
                      type="button"
                      disabled={isToggleBusy || isDeleting}
                      onClick={() => onToggleHidden(activePhoto)}
                      className={`!min-h-[40px] !px-3.5 text-xs font-bold ${
                        activePhoto.isHidden ? 'btn-tint' : 'btn-soft'
                      }`}
                    >
                      {isToggleBusy ? (
                        <Loader2 size={14} className="animate-spin" aria-hidden />
                      ) : activePhoto.isHidden ? (
                        <Eye size={14} aria-hidden />
                      ) : (
                        <EyeOff size={14} aria-hidden />
                      )}
                      {activePhoto.isHidden ? 'Tampilkan' : 'Sembunyikan'}
                    </button>

                    <button
                      type="button"
                      disabled={isToggleBusy || isDeleting}
                      onClick={() => setConfirmDelete(true)}
                      className="btn-absent !min-h-[40px] !px-3.5 text-xs font-bold"
                    >
                      <Trash2 size={14} aria-hidden />
                      Hapus
                    </button>
                  </>
                )}
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
