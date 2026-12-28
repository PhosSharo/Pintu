/**
 * Seksi 2 Panel Admin: Moderasi 2-Langkah (Foto Album & Ucapan / Wish)
 * - Sub-tab: `Foto Album (N)` | `Ucapan / Wish (N)`
 * - Filter status: `Menunggu` (bawaan), `Disetujui`, `Ditolak`
 * - Aksi optimis tanpa kedip (zero-flicker): Setujui (sage), Tolak (soft rose),
 *   Hapus, dan Setujui Semua untuk foto tertunda.
 * - Realtime Supabase pada `album_photos` dan `event_wishes` agar kiriman tamu
 *   baru langsung muncul tanpa menyegarkan halaman.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Camera,
  Check,
  CheckCheck,
  Clock,
  GitMerge,
  Loader2,
  MessageSquareHeart,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react'
import { albumStorage } from '../../data/albumStorage'
import { useEvent, useEventId } from '../../data/repository'
import type { EventWish, GuestMergeRequest, ModerationStatus } from '../../data/types'
import {
  deleteEventWish,
  listEventWishesForAdmin,
  moderateEventWish,
} from '../../data/wishes'
import { listGuestMergeRequests } from '../../data/couplePortal'
import {
  bulkApproveAlbumPhotos,
  deleteHostAlbumPhoto,
  listModerationAlbumPhotos,
  moderateAlbumPhoto,
} from '../album/albumApi'
import type { AlbumPhoto } from '../album/types'
import { getSupabase } from '../../lib/supabase'
import {
  countPendingModeration,
  filterByModerationStatus,
} from '../../lib/moderation'
import { formatDateShort, formatTime, relativeTime } from '../../lib/format'
import { ConfirmDialog, Modal, useToast } from '../../components/ui'
import AdminGuestMergeReviewPanel from './AdminGuestMergeReviewPanel'
import type { AdminModerationBadgeCounts } from './useModerationBadge'

type ModerationTab = 'photos' | 'wishes' | 'merges'

const STATUS_TABS: { id: ModerationStatus; label: string }[] = [
  { id: 'pending', label: 'Menunggu' },
  { id: 'approved', label: 'Disetujui' },
  { id: 'rejected', label: 'Ditolak' },
]

function safeAssetUrl(path: string | null | undefined): string {
  if (!path) return ''
  try {
    return albumStorage.getPublicUrl(path)
  } catch {
    return ''
  }
}

function formatModerationTime(iso: string): string {
  const rel = relativeTime(iso)
  const time = formatTime(iso)
  const parsed = Date.parse(iso)
  if (!Number.isNaN(parsed) && Date.now() - parsed < 24 * 60 * 60 * 1000) {
    return rel || time
  }
  const dateShort = formatDateShort(iso)
  if (dateShort && time) return `${dateShort} · ${time}`
  return rel || dateShort || time
}

export interface AdminModerationSectionProps {
  onPendingCountsChange?: (summary: AdminModerationBadgeCounts) => void
}

export default function AdminModerationSection({
  onPendingCountsChange,
}: AdminModerationSectionProps) {
  const event = useEvent()
  const eventId = useEventId()
  const toast = useToast()

  const [subTab, setSubTab] = useState<ModerationTab>('photos')
  const [statusFilter, setStatusFilter] = useState<ModerationStatus>('pending')

  const [photos, setPhotos] = useState<AlbumPhoto[]>([])
  const [wishes, setWishes] = useState<EventWish[]>([])
  const [mergeRequests, setMergeRequests] = useState<GuestMergeRequest[]>([])
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [bulkApproving, setBulkApproving] = useState(false)

  const [busyPhotoIds, setBusyPhotoIds] = useState<Set<string>>(() => new Set())
  const [busyWishIds, setBusyWishIds] = useState<Set<string>>(() => new Set())
  const [previewPhoto, setPreviewPhoto] = useState<AlbumPhoto | null>(null)
  const [confirmDeletePhoto, setConfirmDeletePhoto] = useState<AlbumPhoto | null>(null)
  const [confirmDeleteWish, setConfirmDeleteWish] = useState<EventWish | null>(null)

  const mountedRef = useRef(true)
  const loadSeqRef = useRef(0)
  const onPendingRef = useRef(onPendingCountsChange)
  onPendingRef.current = onPendingCountsChange

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  const loadAll = useCallback(
    async (silent = false) => {
      if (!eventId) {
        setPhotos([])
        setWishes([])
        setMergeRequests([])
        setLoading(false)
        return
      }
      const seq = ++loadSeqRef.current
      if (silent) setRefreshing(true)
      else setLoading(true)

      const [photosRes, wishesRes, mergesRes] = await Promise.all([
        listModerationAlbumPhotos(eventId, 240),
        listEventWishesForAdmin(eventId),
        listGuestMergeRequests(eventId),
      ])

      if (!mountedRef.current || loadSeqRef.current !== seq) return
      setLoading(false)
      setRefreshing(false)

      if (photosRes.ok) setPhotos(photosRes.data)
      if (wishesRes.ok) setWishes(wishesRes.data)
      if (mergesRes.ok) setMergeRequests(mergesRes.data)
    },
    [eventId],
  )

  useEffect(() => {
    void loadAll(false)
  }, [loadAll])

  // Langganan Realtime pada `album_photos` dan `event_wishes` agar kiriman tamu
  // baru langsung masuk ke antrean tanpa menyegarkan halaman.
  useEffect(() => {
    if (!eventId) return
    const supabase = getSupabase()
    const channel = supabase
      .channel(`admin-moderation-live:${eventId}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'album_photos', filter: `event_id=eq.${eventId}` },
        () => {
          void loadAll(true)
        },
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'event_wishes', filter: `event_id=eq.${eventId}` },
        () => {
          void loadAll(true)
        },
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'guest_merge_requests', filter: `event_id=eq.${eventId}` },
        () => {
          void loadAll(true)
        },
      )
      .subscribe()

    return () => {
      void supabase.removeChannel(channel)
    }
  }, [eventId, loadAll])

  const pendingSummary = useMemo<AdminModerationBadgeCounts>(() => {
    const base = countPendingModeration(photos, wishes)
    const pendingMerges = mergeRequests.filter((r) => r.status === 'pending').length
    return {
      pendingPhotos: base.pendingPhotos,
      pendingWishes: base.pendingWishes,
      pendingMerges,
      pendingTotal: base.pendingTotal + pendingMerges,
    }
  }, [photos, wishes, mergeRequests])

  useEffect(() => {
    onPendingRef.current?.(pendingSummary)
  }, [pendingSummary])

  const mergeStatusCounts = useMemo(
    () => ({
      pending: mergeRequests.filter((r) => r.status === 'pending').length,
      approved: mergeRequests.filter((r) => r.status === 'merged').length,
      rejected: mergeRequests.filter((r) => r.status === 'rejected').length,
    }),
    [mergeRequests],
  )

  const photoStatusCounts = useMemo(
    () => ({
      pending: filterByModerationStatus(photos, 'pending').length,
      approved: filterByModerationStatus(photos, 'approved').length,
      rejected: filterByModerationStatus(photos, 'rejected').length,
    }),
    [photos],
  )

  const wishStatusCounts = useMemo(
    () => ({
      pending: filterByModerationStatus(wishes, 'pending').length,
      approved: filterByModerationStatus(wishes, 'approved').length,
      rejected: filterByModerationStatus(wishes, 'rejected').length,
    }),
    [wishes],
  )

  const visiblePhotos = useMemo(
    () => filterByModerationStatus(photos, statusFilter),
    [photos, statusFilter],
  )

  const visibleWishes = useMemo(
    () => filterByModerationStatus(wishes, statusFilter),
    [wishes, statusFilter],
  )

  const handleModeratePhoto = async (photo: AlbumPhoto, nextStatus: ModerationStatus) => {
    if (busyPhotoIds.has(photo.id)) return
    const prevStatus = photo.moderationStatus
    const prevHidden = photo.isHidden

    setBusyPhotoIds((prev) => new Set(prev).add(photo.id))
    // Optimistis seketika (tanpa kedip)
    setPhotos((prev) =>
      prev.map((p) =>
        p.id === photo.id
          ? {
              ...p,
              moderationStatus: nextStatus,
              isHidden: nextStatus === 'approved' ? false : p.isHidden,
              moderatedAt: new Date().toISOString(),
            }
          : p,
      ),
    )
    if (previewPhoto?.id === photo.id) {
      setPreviewPhoto(null)
    }

    const res = await moderateAlbumPhoto(photo.id, nextStatus)

    setBusyPhotoIds((prev) => {
      const next = new Set(prev)
      next.delete(photo.id)
      return next
    })

    if (!res.ok) {
      setPhotos((prev) =>
        prev.map((p) =>
          p.id === photo.id
            ? { ...p, moderationStatus: prevStatus, isHidden: prevHidden }
            : p,
        ),
      )
      toast(res.message)
      return
    }

    toast(
      nextStatus === 'approved'
        ? `Foto dari ${photo.participantName} disetujui`
        : nextStatus === 'rejected'
          ? `Foto dari ${photo.participantName} ditolak`
          : 'Status foto dikembalikan ke Menunggu',
    )
  }

  const handleBulkApprovePhotos = async () => {
    if (!eventId || bulkApproving || pendingSummary.pendingPhotos === 0) return
    const previousPhotos = photos
    const nowIso = new Date().toISOString()

    setBulkApproving(true)
    setPhotos((prev) =>
      prev.map((p) =>
        p.moderationStatus === 'pending'
          ? { ...p, moderationStatus: 'approved', isHidden: false, moderatedAt: nowIso }
          : p,
      ),
    )

    const res = await bulkApproveAlbumPhotos(eventId)
    setBulkApproving(false)

    if (!res.ok) {
      setPhotos(previousPhotos)
      toast(res.message)
      return
    }
    toast(`${res.data.approvedCount} foto disetujui sekaligus`)
  }

  const handleDeletePhoto = async (photo: AlbumPhoto) => {
    const previous = photos
    setPhotos((prev) => prev.filter((p) => p.id !== photo.id))
    if (previewPhoto?.id === photo.id) setPreviewPhoto(null)

    const res = await deleteHostAlbumPhoto(photo.id)
    if (!res.ok) {
      setPhotos(previous)
      toast(res.message)
      return
    }
    toast('Foto dihapus permanen')
  }

  const handleModerateWish = async (wish: EventWish, nextStatus: ModerationStatus) => {
    if (busyWishIds.has(wish.id)) return
    const prevStatus = wish.moderationStatus

    setBusyWishIds((prev) => new Set(prev).add(wish.id))
    setWishes((prev) =>
      prev.map((w) =>
        w.id === wish.id
          ? { ...w, moderationStatus: nextStatus, moderatedAt: new Date().toISOString() }
          : w,
      ),
    )

    const res = await moderateEventWish(wish.id, nextStatus)

    setBusyWishIds((prev) => {
      const next = new Set(prev)
      next.delete(wish.id)
      return next
    })

    if (!res.ok) {
      setWishes((prev) =>
        prev.map((w) => (w.id === wish.id ? { ...w, moderationStatus: prevStatus } : w)),
      )
      toast(res.message)
      return
    }

    toast(
      nextStatus === 'approved'
        ? `Ucapan ${wish.authorName} disetujui dan tampil di layar`
        : nextStatus === 'rejected'
          ? `Ucapan ${wish.authorName} ditolak dan ditarik dari layar`
          : 'Ucapan dikembalikan ke Menunggu',
    )
  }

  const handleDeleteWish = async (wish: EventWish) => {
    const previous = wishes
    setWishes((prev) => prev.filter((w) => w.id !== wish.id))

    const res = await deleteEventWish(wish.id, wish.eventId)
    if (!res.ok) {
      setWishes(previous)
      toast(res.message)
      return
    }
    toast('Ucapan dihapus permanen')
  }

  if (!eventId) {
    return (
      <div className="mx-auto max-w-4xl">
        <div className="card p-6 text-center text-sm text-mute">
          Pilih atau buat acara terlebih dahulu di tab <strong className="text-ink">Acara &amp; Kru</strong>.
        </div>
      </div>
    )
  }

  const activeCounts =
    subTab === 'photos'
      ? photoStatusCounts
      : subTab === 'wishes'
        ? wishStatusCounts
        : mergeStatusCounts

  const handleMergeResolved = (
    requestId: string,
    nextStatus: 'merged' | 'rejected',
    summary?: { inserted?: number; updated?: number; skipped?: number; reason?: string | null },
  ) => {
    const nowIso = new Date().toISOString()
    setMergeRequests((prev) =>
      prev.map((r) =>
        r.id === requestId
          ? {
              ...r,
              status: nextStatus,
              mergeSummary: summary ?? r.mergeSummary,
              reviewedAt: nowIso,
            }
          : r,
      ),
    )
  }

  return (
    <div className="mx-auto max-w-5xl space-y-4 pb-6">
      {/* Header kontrol moderasi: Sub-tab Foto / Ucapan + Filter Status + Aksi Massal */}
      <section className="card space-y-4 p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          {/* Sub-tab: Foto Album (N) | Ucapan / Wish (N) */}
          <div
            role="tablist"
            aria-label="Jenis konten moderasi"
            className="inline-flex flex-wrap items-center gap-1 rounded-xl border border-line bg-subtle p-1"
          >
            <button
              type="button"
              role="tab"
              aria-selected={subTab === 'photos'}
              onClick={() => setSubTab('photos')}
              className={`inline-flex min-h-[42px] items-center gap-2 rounded-lg px-3.5 text-sm font-bold transition-[transform,background-color,color] duration-150 active:scale-[0.97] ${
                subTab === 'photos'
                  ? 'bg-surface text-ink shadow-soft'
                  : 'text-mute hover:text-ink'
              }`}
            >
              <Camera size={16} className={subTab === 'photos' ? 'text-primary-text' : ''} aria-hidden />
              <span>Foto Album</span>
              <span
                className={`inline-flex min-w-[22px] items-center justify-center rounded-full px-1.5 py-0.5 text-[11px] font-bold tabular-nums leading-none ${
                  pendingSummary.pendingPhotos > 0
                    ? 'bg-warn-bg text-warn-text'
                    : 'bg-subtle text-mute'
                }`}
              >
                {pendingSummary.pendingPhotos}
              </span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={subTab === 'wishes'}
              onClick={() => setSubTab('wishes')}
              className={`inline-flex min-h-[42px] items-center gap-2 rounded-lg px-3.5 text-sm font-bold transition-[transform,background-color,color] duration-150 active:scale-[0.97] ${
                subTab === 'wishes'
                  ? 'bg-surface text-ink shadow-soft'
                  : 'text-mute hover:text-ink'
              }`}
            >
              <MessageSquareHeart
                size={16}
                className={subTab === 'wishes' ? 'text-primary-text' : ''}
                aria-hidden
              />
              <span>Ucapan / Wish</span>
              <span
                className={`inline-flex min-w-[22px] items-center justify-center rounded-full px-1.5 py-0.5 text-[11px] font-bold tabular-nums leading-none ${
                  pendingSummary.pendingWishes > 0
                    ? 'bg-warn-bg text-warn-text'
                    : 'bg-subtle text-mute'
                }`}
              >
                {pendingSummary.pendingWishes}
              </span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={subTab === 'merges'}
              onClick={() => setSubTab('merges')}
              className={`inline-flex min-h-[42px] items-center gap-2 rounded-lg px-3.5 text-sm font-bold transition-[transform,background-color,color] duration-150 active:scale-[0.97] ${
                subTab === 'merges'
                  ? 'bg-surface text-ink shadow-soft'
                  : 'text-mute hover:text-ink'
              }`}
            >
              <GitMerge
                size={16}
                className={subTab === 'merges' ? 'text-primary-text' : ''}
                aria-hidden
              />
              <span>Pengajuan Tamu</span>
              <span
                className={`inline-flex min-w-[22px] items-center justify-center rounded-full px-1.5 py-0.5 text-[11px] font-bold tabular-nums leading-none ${
                  pendingSummary.pendingMerges > 0
                    ? 'bg-warn-bg text-warn-text'
                    : 'bg-subtle text-mute'
                }`}
              >
                {pendingSummary.pendingMerges}
              </span>
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {subTab === 'photos' && statusFilter === 'pending' && photoStatusCounts.pending > 0 && (
              <button
                type="button"
                disabled={bulkApproving}
                onClick={() => void handleBulkApprovePhotos()}
                className="btn-primary !min-h-[42px] !px-4 text-xs font-bold"
              >
                {bulkApproving ? (
                  <Loader2 size={15} className="animate-spin" aria-hidden />
                ) : (
                  <CheckCheck size={16} aria-hidden />
                )}
                <span>Setujui Semua ({photoStatusCounts.pending})</span>
              </button>
            )}

            <button
              type="button"
              disabled={refreshing}
              onClick={() => void loadAll(true)}
              className="btn-soft !min-h-[42px] !px-3 text-xs font-bold"
            >
              <RefreshCw size={14} className={refreshing ? 'animate-spin' : ''} aria-hidden />
              <span>Segarkan</span>
            </button>
          </div>
        </div>

        {/* Filter Status: Menunggu | Disetujui | Ditolak */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3">
          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter status moderasi">
            {STATUS_TABS.map((item) => {
              const active = statusFilter === item.id
              const count = activeCounts[item.id]
              return (
                <button
                  key={item.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setStatusFilter(item.id)}
                  className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-full border px-3.5 text-xs font-bold transition-[transform,background-color,border-color,color] duration-150 active:scale-[0.97] ${
                    active
                      ? 'border-primary-solid bg-primary-bg text-primary-text'
                      : 'border-line bg-canvas text-mute hover:bg-subtle hover:text-ink'
                  }`}
                >
                  <span>{item.label}</span>
                  <span className="tabular-nums opacity-80">({count})</span>
                </button>
              )
            })}
          </div>
          <p className="text-xs text-mute">
            {subTab === 'merges'
              ? 'Tinjau duplikat nama & nomor HP sebelum menggabungkan draf tamu dari pengantin ke daftar resmi Hari-H.'
              : 'Hanya konten Disetujui yang tampil di galeri publik, proyektor, dan Layar Sapa TV.'}
          </p>
        </div>
      </section>

      {/* Isi Antrean */}
      {loading ? (
        <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-3" aria-busy="true">
          {[0, 1, 2].map((i) => (
            <div key={i} className="card space-y-3 p-4">
              <div className="skeleton aspect-[4/3] w-full rounded-xl" />
              <div className="skeleton h-4 w-2/3 rounded-full" />
              <div className="skeleton h-10 w-full rounded-xl" />
            </div>
          ))}
        </div>
      ) : subTab === 'merges' ? (
        <AdminGuestMergeReviewPanel
          requests={mergeRequests}
          statusFilter={statusFilter}
          eventName={event?.name}
          onResolved={handleMergeResolved}
        />
      ) : subTab === 'photos' ? (
        visiblePhotos.length === 0 ? (
          <div className="card px-6 py-12 text-center">
            <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-subtle text-mute">
              <Camera size={22} aria-hidden />
            </span>
            <p className="mt-3 font-display text-xl font-semibold text-ink">
              {statusFilter === 'pending'
                ? 'Tidak ada foto yang menunggu persetujuan'
                : statusFilter === 'approved'
                  ? 'Belum ada foto yang disetujui'
                  : 'Tidak ada foto yang ditolak'}
            </p>
            <p className="mt-1 text-sm text-mute">
              Foto baru yang diunggah tamu dari Album Acara akan langsung masuk ke tab Menunggu secara otomatis.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 xl:grid-cols-3">
            {visiblePhotos.map((photo) => {
              const thumbUrl = safeAssetUrl(photo.thumbPath) || safeAssetUrl(photo.storagePath)
              const busy = busyPhotoIds.has(photo.id)
              return (
                <article
                  key={photo.id}
                  className="card flex flex-col overflow-hidden"
                >
                  <button
                    type="button"
                    onClick={() => setPreviewPhoto(photo)}
                    aria-label={`Perbesar foto dari ${photo.participantName}`}
                    className="relative aspect-[4/3] w-full overflow-hidden bg-subtle text-left"
                  >
                    {thumbUrl ? (
                      <img
                        src={thumbUrl}
                        alt={`Foto oleh ${photo.participantName}`}
                        loading="lazy"
                        decoding="async"
                        className="h-full w-full object-cover transition-transform duration-200 hover:scale-[1.03]"
                      />
                    ) : (
                      <span className="flex h-full w-full items-center justify-center text-xs text-mute">
                        Pratinjau tidak tersedia
                      </span>
                    )}
                  </button>

                  <div className="flex flex-1 flex-col justify-between gap-3 p-3.5">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-bold text-ink">{photo.participantName}</p>
                      <p className="mt-0.5 inline-flex items-center gap-1 text-xs text-mute tabular-nums">
                        <Clock size={12} aria-hidden />
                        <span>{formatModerationTime(photo.createdAt)}</span>
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {photo.moderationStatus !== 'approved' && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleModeratePhoto(photo, 'approved')}
                          className="btn-primary !min-h-[42px] flex-1 !px-3 text-xs font-bold"
                        >
                          <Check size={15} aria-hidden /> Setujui
                        </button>
                      )}
                      {photo.moderationStatus !== 'rejected' && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleModeratePhoto(photo, 'rejected')}
                          className="btn-absent !min-h-[42px] flex-1 !px-3 text-xs font-bold"
                        >
                          <X size={15} aria-hidden /> Tolak
                        </button>
                      )}
                      {photo.moderationStatus !== 'pending' && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => setConfirmDeletePhoto(photo)}
                          aria-label={`Hapus foto dari ${photo.participantName}`}
                          className="btn-soft !min-h-[42px] !px-3 text-xs font-bold text-mute hover:text-absent-text"
                        >
                          <Trash2 size={15} aria-hidden />
                        </button>
                      )}
                    </div>
                  </div>
                </article>
              )
            })}
          </div>
        )
      ) : visibleWishes.length === 0 ? (
        <div className="card px-6 py-12 text-center">
          <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-subtle text-mute">
            <MessageSquareHeart size={22} aria-hidden />
          </span>
          <p className="mt-3 font-display text-xl font-semibold text-ink">
            {statusFilter === 'pending'
              ? 'Tidak ada ucapan yang menunggu persetujuan'
              : statusFilter === 'approved'
                ? 'Belum ada ucapan yang disetujui'
                : 'Tidak ada ucapan yang ditolak'}
          </p>
          <p className="mt-1 text-sm text-mute">
            Ucapan &amp; doa yang dikirim tamu dari undangan digital akan muncul otomatis di sini.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {visibleWishes.map((wish) => {
            const busy = busyWishIds.has(wish.id)
            return (
              <article
                key={wish.id}
                className="card flex flex-col justify-between gap-3.5 p-4 sm:p-5"
              >
                <div className="min-w-0 space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate text-base font-bold text-ink">{wish.authorName}</p>
                      <p className="mt-0.5 inline-flex items-center gap-1 text-xs text-mute tabular-nums">
                        <Clock size={12} aria-hidden />
                        <span>{formatModerationTime(wish.createdAt)}</span>
                      </p>
                    </div>
                    <span
                      className={`shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                        wish.moderationStatus === 'approved'
                          ? 'bg-primary-bg text-primary-text'
                          : wish.moderationStatus === 'rejected'
                            ? 'bg-absent-bg text-absent-text'
                            : 'bg-warn-bg text-warn-text'
                      }`}
                    >
                      {wish.moderationStatus === 'approved'
                        ? 'Disetujui'
                        : wish.moderationStatus === 'rejected'
                          ? 'Ditolak'
                          : 'Menunggu'}
                    </span>
                  </div>

                  <p className="whitespace-pre-wrap break-words rounded-xl border border-line/80 bg-canvas px-3.5 py-3 text-sm leading-relaxed text-ink">
                    {wish.message}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {wish.moderationStatus !== 'approved' && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleModerateWish(wish, 'approved')}
                      className="btn-primary !min-h-[42px] flex-1 !px-3 text-xs font-bold"
                    >
                      <Check size={15} aria-hidden /> Setujui
                    </button>
                  )}
                  {wish.moderationStatus !== 'rejected' && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleModerateWish(wish, 'rejected')}
                      className="btn-absent !min-h-[42px] flex-1 !px-3 text-xs font-bold"
                    >
                      <X size={15} aria-hidden /> Tolak
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setConfirmDeleteWish(wish)}
                    aria-label={`Hapus ucapan dari ${wish.authorName}`}
                    className="btn-soft !min-h-[42px] !px-3 text-xs font-bold text-mute hover:text-absent-text"
                  >
                    <Trash2 size={15} aria-hidden /> Hapus
                  </button>
                </div>
              </article>
            )
          })}
        </div>
      )}

      {/* Modal Pratinjau Foto Moderasi */}
      {previewPhoto && (
        <Modal
          title={`Foto dari ${previewPhoto.participantName}`}
          onClose={() => setPreviewPhoto(null)}
          footer={
            <div className="flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                className="btn-soft !min-h-[44px] text-sm"
                onClick={() => setPreviewPhoto(null)}
              >
                Tutup
              </button>
              <div className="flex flex-wrap items-center gap-2">
                {previewPhoto.moderationStatus !== 'rejected' && (
                  <button
                    type="button"
                    className="btn-absent !min-h-[44px] text-sm"
                    onClick={() => void handleModeratePhoto(previewPhoto, 'rejected')}
                  >
                    <X size={16} aria-hidden /> Tolak
                  </button>
                )}
                {previewPhoto.moderationStatus !== 'approved' && (
                  <button
                    type="button"
                    className="btn-primary !min-h-[44px] text-sm"
                    onClick={() => void handleModeratePhoto(previewPhoto, 'approved')}
                  >
                    <Check size={16} aria-hidden /> Setujui Foto
                  </button>
                )}
              </div>
            </div>
          }
        >
          <div className="space-y-3">
            <div className="overflow-hidden rounded-2xl border border-line bg-subtle">
              <img
                src={safeAssetUrl(previewPhoto.storagePath) || safeAssetUrl(previewPhoto.thumbPath)}
                alt={`Foto oleh ${previewPhoto.participantName}`}
                className="max-h-[58dvh] w-full object-contain"
              />
            </div>
            <p className="text-xs text-mute tabular-nums">
              Diunggah {formatModerationTime(previewPhoto.createdAt)} · {previewPhoto.width}×{previewPhoto.height} px
            </p>
          </div>
        </Modal>
      )}

      {confirmDeletePhoto && (
        <ConfirmDialog
          title="Hapus foto permanen?"
          confirmLabel="Ya, Hapus Foto"
          message={`Foto dari "${confirmDeletePhoto.participantName}" akan dihapus permanen dari album dan penyimpanan.`}
          onClose={() => setConfirmDeletePhoto(null)}
          onConfirm={() => void handleDeletePhoto(confirmDeletePhoto)}
        />
      )}

      {confirmDeleteWish && (
        <ConfirmDialog
          title="Hapus ucapan ini?"
          confirmLabel="Ya, Hapus Ucapan"
          message={`Ucapan dari "${confirmDeleteWish.authorName}" akan dihapus permanen dan langsung hilang dari layar.`}
          onClose={() => setConfirmDeleteWish(null)}
          onConfirm={() => void handleDeleteWish(confirmDeleteWish)}
        />
      )}
    </div>
  )
}
