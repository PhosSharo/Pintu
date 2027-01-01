/**
 * Seksi Panel Admin: Daftar Tamu (Tabel Tamu & Ekspor + Pengajuan Tamu dari Pengantin)
 * - Sub-tab 1: `Tabel Tamu & Ekspor` -> Mode spreadsheet Notion inline + ekspor `.xlsx`/`.csv`
 * - Sub-tab 2: `Pengajuan Tamu (N)`  -> Antrean merge pengantin + deteksi duplikat + resolusi per baris
 * - Live Realtime pada `guest_merge_requests` agar pengajuan baru dari Portal Pengantin langsung masuk.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowRight, GitMerge, RefreshCw, Table2 } from 'lucide-react'
import { useEvent, useEventId } from '../../data/repository'
import { listGuestMergeRequests } from '../../data/couplePortal'
import type { GuestMergeRequest, ModerationStatus } from '../../data/types'
import { getSupabase } from '../../lib/supabase'
import AdminGuestTableSection from './AdminGuestTableSection'
import AdminGuestMergeReviewPanel from './AdminGuestMergeReviewPanel'

type GuestsAdminSubTab = 'table' | 'merges'

const STATUS_TABS: { id: ModerationStatus; label: string }[] = [
  { id: 'pending', label: 'Menunggu' },
  { id: 'approved', label: 'Disetujui' },
  { id: 'rejected', label: 'Ditolak' },
]

export interface AdminGuestsTabSectionProps {
  onPendingMergeCountChange?: (pendingMerges: number) => void
  /** Handoff daftar ID tamu terpilih dari Tabel Tamu Admin ke seksi `Undangan & WA`. */
  onSendInvitations?: (guestIds: string[]) => void
}

export default function AdminGuestsTabSection({
  onPendingMergeCountChange,
  onSendInvitations,
}: AdminGuestsTabSectionProps) {
  const event = useEvent()
  const eventId = useEventId()

  const [subTab, setSubTab] = useState<GuestsAdminSubTab>('table')
  const [statusFilter, setStatusFilter] = useState<ModerationStatus>('pending')
  const [mergeRequests, setMergeRequests] = useState<GuestMergeRequest[]>([])
  const [loadingMerges, setLoadingMerges] = useState(true)
  const [refreshing, setRefreshing] = useState(false)

  const mountedRef = useRef(true)
  const seqRef = useRef(0)
  const onPendingRef = useRef(onPendingMergeCountChange)
  onPendingRef.current = onPendingMergeCountChange

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  const loadMerges = useCallback(
    async (silent = false) => {
      if (!eventId) {
        setMergeRequests([])
        setLoadingMerges(false)
        return
      }
      const seq = ++seqRef.current
      if (silent) setRefreshing(true)
      else setLoadingMerges(true)

      const res = await listGuestMergeRequests(eventId)
      if (!mountedRef.current || seqRef.current !== seq) return

      setLoadingMerges(false)
      setRefreshing(false)
      if (res.ok) setMergeRequests(res.data)
    },
    [eventId],
  )

  useEffect(() => {
    void loadMerges(false)
  }, [loadMerges])

  useEffect(() => {
    if (!eventId) return
    const supabase = getSupabase()
    const channel = supabase
      .channel(`admin-guest-merges-live:${eventId}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'guest_merge_requests', filter: `event_id=eq.${eventId}` },
        () => {
          void loadMerges(true)
        },
      )
      .subscribe()

    return () => {
      void supabase.removeChannel(channel)
    }
  }, [eventId, loadMerges])

  const mergeStatusCounts = useMemo(
    () => ({
      pending: mergeRequests.filter((r) => r.status === 'pending').length,
      approved: mergeRequests.filter((r) => r.status === 'merged').length,
      rejected: mergeRequests.filter((r) => r.status === 'rejected').length,
    }),
    [mergeRequests],
  )

  useEffect(() => {
    onPendingRef.current?.(mergeStatusCounts.pending)
  }, [mergeStatusCounts.pending])

  const handleMergeResolved = (
    requestId: string,
    nextStatus: 'merged' | 'rejected',
    summary?: { inserted?: number; updated?: number; deleted?: number; skipped?: number; reason?: string | null },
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

  if (!eventId) {
    return (
      <div className="mx-auto w-full max-w-[1600px]">
        <div className="card p-6 text-center text-sm text-mute">
          Pilih atau buat acara terlebih dahulu di tab <strong className="text-ink">Acara</strong>.
        </div>
      </div>
    )
  }

  return (
    <div className="mx-auto w-full max-w-[1600px] space-y-4 pb-6">
      {/* Bilah Sub-tab: Tabel Tamu & Ekspor | Pengajuan Tamu (N) */}
      <section className="card space-y-3.5 p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div
            role="tablist"
            aria-label="Bagian Daftar Tamu Admin"
            className="inline-flex flex-wrap items-center gap-1 rounded-xl border border-line bg-subtle p-1"
          >
            <button
              type="button"
              role="tab"
              aria-selected={subTab === 'table'}
              onClick={() => setSubTab('table')}
              className={`inline-flex min-h-[42px] items-center gap-2 rounded-lg px-3.5 text-sm font-bold transition-[transform,background-color,color] duration-150 active:scale-[0.97] ${
                subTab === 'table'
                  ? 'bg-surface text-ink shadow-soft'
                  : 'text-mute hover:text-ink'
              }`}
            >
              <Table2 size={16} className={subTab === 'table' ? 'text-primary-text' : ''} aria-hidden />
              <span>Tabel Tamu &amp; Ekspor</span>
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
              <GitMerge size={16} className={subTab === 'merges' ? 'text-primary-text' : ''} aria-hidden />
              <span>Pengajuan Tamu</span>
              <span
                className={`inline-flex min-w-[22px] items-center justify-center rounded-full px-1.5 py-0.5 text-[11px] font-bold tabular-nums leading-none ${
                  mergeStatusCounts.pending > 0
                    ? 'bg-warn-bg text-warn-text'
                    : 'bg-subtle text-mute'
                }`}
              >
                {mergeStatusCounts.pending}
              </span>
            </button>
          </div>

          {subTab === 'merges' && (
            <button
              type="button"
              disabled={refreshing}
              onClick={() => void loadMerges(true)}
              className="btn-soft !min-h-[42px] !px-3 text-xs font-bold"
            >
              <RefreshCw size={14} className={refreshing ? 'animate-spin' : ''} aria-hidden />
              <span>Segarkan</span>
            </button>
          )}
        </div>

        {/* Filter status khusus sub-tab Pengajuan Tamu */}
        {subTab === 'merges' && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3">
            <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter status pengajuan tamu">
              {STATUS_TABS.map((item) => {
                const active = statusFilter === item.id
                const count = mergeStatusCounts[item.id]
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
              Tinjau duplikat nama &amp; nomor HP sebelum menggabungkan draf tamu pengantin ke daftar resmi Hari-H.
            </p>
          </div>
        )}
      </section>

      {/* Spanduk cepat saat ada pengajuan tertunda sambil melihat Tabel Tamu */}
      {subTab === 'table' && mergeStatusCounts.pending > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-warn-text/30 bg-warn-bg/65 px-4 py-3 text-warn-text">
          <div className="flex min-w-0 items-center gap-2.5">
            <GitMerge size={17} className="shrink-0" aria-hidden />
            <p className="text-xs font-bold sm:text-sm">
              Ada {mergeStatusCounts.pending} pengajuan daftar tamu dari Portal Pengantin menunggu konfirmasi.
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              setStatusFilter('pending')
              setSubTab('merges')
            }}
            className="inline-flex min-h-[38px] shrink-0 items-center gap-1.5 rounded-xl bg-surface px-3.5 text-xs font-bold text-ink shadow-soft transition-[transform,background-color] duration-150 hover:bg-subtle active:scale-[0.97]"
          >
            <span>Tinjau Pengajuan</span>
            <ArrowRight size={14} aria-hidden />
          </button>
        </div>
      )}

      {/* Isi Sub-tab */}
      {subTab === 'table' ? (
        <AdminGuestTableSection onSendInvitations={onSendInvitations} />
      ) : loadingMerges ? (
        <div className="card space-y-3 p-5" aria-busy="true">
          <div className="skeleton h-6 w-52 rounded-full" />
          <div className="skeleton h-48 w-full rounded-xl" />
        </div>
      ) : (
        <AdminGuestMergeReviewPanel
          requests={mergeRequests}
          statusFilter={statusFilter}
          eventName={event?.name}
          onResolved={handleMergeResolved}
        />
      )}
    </div>
  )
}
