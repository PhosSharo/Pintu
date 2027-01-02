/**
 * Panel Tinjauan Pengajuan Merge Tamu + Deteksi Duplikat untuk Admin WO
 * (Sub-tab ke-3 di `AdminModerationSection.tsx`).
 *
 * - Mendeteksi duplikat terhadap daftar tamu live & antar-baris batch secara live
 *   menggunakan `analyzeMergeBatchDuplicates`.
 * - Admin dapat mengedit sel mana saja inline di `NotionGuestTable`, memilih resolusi
 *   per baris (`Lewati`, `Perbarui Data Lama`, `Tetap Tambah Baru`), menekan
 *   `Lewati Semua Duplikat`, lalu menyetujui & menggabungkan secara atomik atau menolak.
 */
import { useEffect, useMemo, useState } from 'react'
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Clock,
  GitMerge,
  Loader2,
  SkipForward,
  Trash2,
  Users,
  X,
  XCircle,
} from 'lucide-react'
import { useCategories, useGuests, useTiers } from '../../data/repository'
import {
  applyGuestMergeRequest,
  rejectGuestMergeRequest,
} from '../../data/couplePortal'
import { requestResync } from '../../data/refresh'
import type {
  GuestMergeRequest,
  GuestMergeRequestStatus,
  ModerationStatus,
} from '../../data/types'
import {
  analyzeMergeBatchDuplicates,
  applySkipAllDuplicates,
  buildInitialResolutions,
  buildMergeResolutionPayload,
  summarizeMergeResolutions,
  type AnalyzedMergeRow,
  type ExistingGuestMatchRef,
  type GuestMergeDraftRow,
  type MergeResolutionDecision,
} from '../../lib/guestDuplicate'
import { formatDateShort, formatTime, relativeTime } from '../../lib/format'
import NotionGuestTable, {
  type NotionGuestAppendInput,
  type NotionGuestBadgeTone,
  type NotionGuestRow,
} from '../../components/NotionGuestTable'
import { Modal, SelectDropdown, useToast, type SelectOption } from '../../components/ui'

function mapModerationToMergeStatus(status: ModerationStatus): GuestMergeRequestStatus {
  if (status === 'approved') return 'merged'
  if (status === 'rejected') return 'rejected'
  return 'pending'
}

function formatMergeTime(iso: string): string {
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

function conflictBadge(item: AnalyzedMergeRow): { label: string; tone: NotionGuestBadgeTone; hint: string | null } {
  if (item.conflictKind === 'delete_target') {
    const g = item.matchedGuest
    const warnings: string[] = []
    if (g?.attendanceStatus === 'hadir') warnings.push('Sudah tercatat HADIR')
    if (g?.hasSeating) warnings.push('Sudah memiliki meja/kursi')
    return {
      label: 'Ajukan Hapus',
      tone: 'danger',
      hint:
        warnings.length > 0
          ? `Peringatan: ${warnings.join(' & ')} — periksa sebelum menghapus`
          : g
            ? `Pengantin mengajukan penghapusan: ${g.name} (${g.peopleInvited} org)`
            : 'Pengantin mengajukan penghapusan tamu ini',
    }
  }
  if (item.conflictKind === 'delete_missing') {
    return {
      label: 'Sudah Terhapus',
      tone: 'neutral',
      hint: 'Tamu ini sudah tidak ada di daftar live — otomatis dilewati',
    }
  }
  if (item.conflictKind === 'update_target') {
    return {
      label: 'Perubahan Data',
      tone: 'edited',
      hint: item.matchedGuest ? `Mengubah: ${item.matchedGuest.name} (${item.matchedGuest.peopleInvited} org)` : null,
    }
  }
  if (item.conflictKind === 'duplicate_phone') {
    return {
      label: 'Duplikat No HP',
      tone: 'warn',
      hint: item.matchedGuest
        ? `No HP sama dengan tamu live: ${item.matchedGuest.name}`
        : 'No HP kembar dengan baris lain dalam batch ini',
    }
  }
  if (item.conflictKind === 'duplicate_name') {
    return {
      label: 'Duplikat Nama',
      tone: 'warn',
      hint: item.matchedGuest
        ? `Nama sama dengan tamu live: ${item.matchedGuest.name} (${item.matchedGuest.peopleInvited} org)`
        : 'Nama kembar dengan baris lain dalam batch ini',
    }
  }
  return { label: 'Baru', tone: 'new', hint: null }
}

interface PendingMergeBatchCardProps {
  request: GuestMergeRequest
  existingRefs: readonly ExistingGuestMatchRef[]
  categoryNames: readonly string[]
  tierNames: readonly string[]
  categoryColors: Readonly<Record<string, string>>
  tierColors: Readonly<Record<string, string>>
  defaultTierName: string
  eventName?: string
  onResolved: (requestId: string, nextStatus: 'merged' | 'rejected', summary?: { inserted?: number; updated?: number; deleted?: number; skipped?: number; reason?: string | null }) => void
}

function PendingMergeBatchCard({
  request,
  existingRefs,
  categoryNames,
  tierNames,
  categoryColors,
  tierColors,
  defaultTierName,
  eventName,
  onResolved,
}: PendingMergeBatchCardProps) {
  const toast = useToast()

  const [rows, setRows] = useState<GuestMergeDraftRow[]>(() => request.rows)
  const [decisions, setDecisions] = useState<Record<string, MergeResolutionDecision>>(() =>
    buildInitialResolutions(analyzeMergeBatchDuplicates(request.rows, existingRefs)),
  )
  const [merging, setMerging] = useState(false)
  const [rejecting, setRejecting] = useState(false)
  const [rejectOpen, setRejectOpen] = useState(false)
  const [rejectReason, setRejectReason] = useState('')
  const [confirmDeleteMergeOpen, setConfirmDeleteMergeOpen] = useState(false)

  useEffect(() => {
    setRows(request.rows)
    setDecisions(buildInitialResolutions(analyzeMergeBatchDuplicates(request.rows, existingRefs)))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [request.id])

  const analyzed = useMemo(
    () => analyzeMergeBatchDuplicates(rows, existingRefs),
    [rows, existingRefs],
  )

  const analyzedById = useMemo(
    () => new Map(analyzed.map((a) => [a.row.clientRowId, a])),
    [analyzed],
  )

  const summary = useMemo(
    () => summarizeMergeResolutions(analyzed, decisions),
    [analyzed, decisions],
  )

  const tableRows: NotionGuestRow[] = useMemo(
    () =>
      analyzed.map((item) => {
        const badge = conflictBadge(item)
        const currentDecision = decisions[item.row.clientRowId] ?? item.defaultDecision
        const isDeleteRow =
          item.conflictKind === 'delete_target' || item.conflictKind === 'delete_missing'
        return {
          id: item.row.clientRowId,
          name: item.row.name,
          title: item.row.title,
          pax: item.row.pax,
          category: item.row.category,
          tier: item.row.tier,
          sessionScope: item.row.sessionScope ?? 'all',
          phoneWa: item.row.phoneWa,
          badgeLabel: badge.label,
          badgeTone: badge.tone,
          subHint: badge.hint,
          rowReadOnly: isDeleteRow,
          deleteMarked: isDeleteRow && currentDecision === 'delete',
          dimmed: currentDecision === 'skip',
        }
      }),
    [analyzed, decisions],
  )

  const approvedDeleteItems = useMemo(
    () =>
      analyzed.filter((item) => {
        const d = decisions[item.row.clientRowId] ?? item.defaultDecision
        return d === 'delete' && Boolean(item.matchedGuest || item.row.targetGuestId)
      }),
    [analyzed, decisions],
  )

  const handleUpdateRow = (rowId: string, patch: Partial<NotionGuestAppendInput>) => {
    setRows((prev) =>
      prev.map((row) => (row.clientRowId === rowId ? { ...row, ...patch } : row)),
    )
  }

  const handleSkipAllDuplicates = () => {
    setDecisions((prev) => applySkipAllDuplicates(analyzed, prev))
    toast('Seluruh baris duplikat diatur ke Lewati')
  }

  const executeApproveMerge = async () => {
    if (merging || rejecting) return
    setConfirmDeleteMergeOpen(false)
    setMerging(true)
    const payload = buildMergeResolutionPayload(analyzed, decisions)
    const res = await applyGuestMergeRequest(request.id, payload)
    setMerging(false)

    if (!res.ok) {
      toast(res.message)
      return
    }

    requestResync()
    onResolved(request.id, 'merged', res.data)
    const parts = [
      `+${res.data.inserted} baru`,
      `${res.data.updated} diperbarui`,
      ...(res.data.deleted > 0 ? [`${res.data.deleted} dihapus`] : []),
      `${res.data.skipped} dilewati`,
    ]
    toast(`Berhasil digabung: ${parts.join(', ')}`)
  }

  const handleApproveMerge = () => {
    if (merging || rejecting) return
    if (approvedDeleteItems.length > 0) {
      setConfirmDeleteMergeOpen(true)
      return
    }
    void executeApproveMerge()
  }

  const handleReject = async () => {
    if (merging || rejecting) return
    setRejecting(true)
    const res = await rejectGuestMergeRequest(request.id, rejectReason)
    setRejecting(false)

    if (!res.ok) {
      toast(res.message)
      return
    }

    onResolved(request.id, 'rejected', { reason: rejectReason.trim() || null })
    toast('Pengajuan tamu ditolak')
  }

  return (
    <article className="card space-y-4 p-4 sm:p-5">
      {/* Header Pengajuan */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="font-display text-lg font-semibold text-ink">
              Pengajuan Pengantin ({rows.length} baris)
            </h3>
            <span className="inline-flex items-center gap-1 rounded-full bg-warn-bg px-2.5 py-0.5 text-[11px] font-bold text-warn-text">
              <Clock size={12} aria-hidden /> Menunggu Konfirmasi
            </span>
            {summary.duplicateCount > 0 && (
              <span className="inline-flex items-center gap-1 rounded-full bg-warn-bg px-2.5 py-0.5 text-[11px] font-bold tabular-nums text-warn-text">
                <AlertTriangle size={12} aria-hidden /> {summary.duplicateCount} duplikat terdeteksi
              </span>
            )}
          </div>
          <p className="mt-1 text-xs text-mute">
            Dikirim {formatMergeTime(request.createdAt)}
            {request.note ? ` · Catatan pengantin: "${request.note}"` : ''}
          </p>
        </div>

        {summary.duplicateCount > 0 && (
          <button
            type="button"
            onClick={handleSkipAllDuplicates}
            className="btn-soft !min-h-[38px] !px-3.5 text-xs font-bold"
          >
            <SkipForward size={14} aria-hidden />
            <span>Lewati Semua Duplikat ({summary.duplicateCount})</span>
          </button>
        )}
      </div>

      {/* Tabel Notion Editable dengan Resolusi Per Baris */}
      <NotionGuestTable
        tableVariant="merge-review"
        rows={tableRows}
        categories={categoryNames}
        tiers={tierNames}
        categoryColors={categoryColors}
        tierColors={tierColors}
        defaultTier={defaultTierName}
        eventName={eventName}
        allowAddRow={false}
        allowImport={false}
        allowTemplateDownload={false}
        allowExport
        statusColumnLabel="Deteksi & Keputusan"
        onUpdateRow={handleUpdateRow}
        renderRowAction={(row) => {
          const info = analyzedById.get(row.id)
          if (!info) return null
          const value = decisions[row.id] ?? info.defaultDecision

          if (info.conflictKind === 'delete_target' || info.conflictKind === 'delete_missing') {
            const deleteOptions: SelectOption<MergeResolutionDecision>[] = [
              ...(info.conflictKind === 'delete_target'
                ? [
                    {
                      value: 'delete' as const,
                      label: 'Hapus Tamu',
                      sub: 'Hapus permanen dari daftar acara',
                      tone: 'danger' as const,
                    },
                  ]
                : []),
              {
                value: 'skip',
                label: 'Pertahankan (Lewati)',
                sub: 'Jangan hapus; tetap simpan tamu di daftar',
                tone: 'muted',
              },
            ]
            return (
              <SelectDropdown<MergeResolutionDecision>
                variant="tag"
                compact
                noTruncate
                insetFocus
                ariaLabel={`Keputusan penghapusan untuk ${row.name || 'baris ini'}`}
                value={value}
                options={deleteOptions}
                onChange={(next) => {
                  setDecisions((prev) => ({ ...prev, [row.id]: next }))
                }}
              />
            )
          }

          const canUpdateTarget = Boolean(info.matchedGuest || info.row.targetGuestId)
          const decisionOptions: SelectOption<MergeResolutionDecision>[] = [
            {
              value: 'insert',
              label: 'Tetap Tambah Baru',
              sub: 'Simpan sebagai tamu baru di daftar acara',
              tone: 'primary',
            },
            ...(canUpdateTarget
              ? [
                  {
                    value: 'update' as const,
                    label: 'Perbarui Data Lama',
                    sub: 'Ubah detail tanpa mengubah status hadir & kursi',
                    tone: 'vip' as const,
                  },
                ]
              : []),
            {
              value: 'skip',
              label: 'Lewati',
              sub: 'Abaikan baris ini saat penggabungan',
              tone: 'muted',
            },
          ]
          return (
            <SelectDropdown<MergeResolutionDecision>
              variant="tag"
              compact
              noTruncate
              insetFocus
              ariaLabel={`Keputusan untuk ${row.name || 'baris ini'}`}
              value={value}
              options={decisionOptions}
              onChange={(next) => {
                setDecisions((prev) => ({ ...prev, [row.id]: next }))
              }}
            />
          )
        }}
      />

      {/* Ringkasan & Tombol Aksi Akhir */}
      <div className="flex flex-col gap-3 rounded-2xl border border-line bg-canvas p-3.5 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-2 text-xs font-semibold tabular-nums">
          <span className="rounded-full bg-primary-bg px-2.5 py-1 text-primary-text">
            +{summary.insertCount} Baru
          </span>
          <span className="rounded-full bg-vip-bg px-2.5 py-1 text-vip-text">
            {summary.updateCount} Perbarui Lama
          </span>
          {summary.deleteCount > 0 && (
            <span className="rounded-full bg-absent-bg px-2.5 py-1 text-absent-text">
              -{summary.deleteCount} Hapus Tamu
            </span>
          )}
          <span className="rounded-full bg-subtle px-2.5 py-1 text-mute">
            {summary.skipCount} Lewati
          </span>
          <span className="text-[11px] font-normal text-mute">
            · Status check-in, kursi, meja, &amp; token QR tamu yang diperbarui tetap terjaga.
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {!rejectOpen ? (
            <button
              type="button"
              disabled={merging || rejecting}
              onClick={() => setRejectOpen(true)}
              className="btn-absent !min-h-[42px] !px-4 text-xs font-bold"
            >
              <X size={15} aria-hidden />
              <span>Tolak Pengajuan</span>
            </button>
          ) : (
            <div className="flex flex-wrap items-center gap-1.5">
              <input
                type="text"
                value={rejectReason}
                onChange={(e) => setRejectReason(e.target.value)}
                placeholder="Alasan singkat (opsional)"
                maxLength={200}
                className="field !min-h-[40px] !w-48 text-xs"
              />
              <button
                type="button"
                disabled={rejecting}
                onClick={() => void handleReject()}
                className="btn-absent !min-h-[40px] !px-3 text-xs font-bold"
              >
                {rejecting ? <Loader2 size={14} className="animate-spin" aria-hidden /> : <X size={14} aria-hidden />}
                <span>Ya, Tolak</span>
              </button>
              <button
                type="button"
                disabled={rejecting}
                onClick={() => setRejectOpen(false)}
                className="btn-soft !min-h-[40px] !px-3 text-xs"
              >
                Batal
              </button>
            </div>
          )}

          <button
            type="button"
            disabled={merging || rejecting}
            onClick={handleApproveMerge}
            className="btn-primary !min-h-[42px] !px-4 text-xs font-bold"
          >
            {merging ? (
              <Loader2 size={15} className="animate-spin" aria-hidden />
            ) : (
              <GitMerge size={15} aria-hidden />
            )}
            <span>
              {merging ? 'Menggabungkan…' : 'Setujui & Gabungkan ke Daftar Tamu'}
            </span>
          </button>
        </div>
      </div>

      {/* Gerbang konfirmasi final bila merge menyetujui penghapusan tamu */}
      {confirmDeleteMergeOpen && approvedDeleteItems.length > 0 && (
        <Modal
          title={`Konfirmasi Gabungkan & Hapus ${approvedDeleteItems.length} Tamu?`}
          onClose={() => !merging && setConfirmDeleteMergeOpen(false)}
          dismissOnBackdrop={!merging}
          footer={
            <div className="flex flex-wrap justify-end gap-2.5">
              <button
                type="button"
                className="btn-soft"
                onClick={() => setConfirmDeleteMergeOpen(false)}
                disabled={merging}
                autoFocus
              >
                Batal
              </button>
              <button
                type="button"
                className="btn-absent"
                onClick={() => void executeApproveMerge()}
                disabled={merging}
              >
                {merging ? (
                  <Loader2 size={16} className="animate-spin" aria-hidden />
                ) : (
                  <Trash2 size={16} aria-hidden />
                )}
                <span>
                  {merging
                    ? 'Menggabungkan…'
                    : `Ya, Gabungkan & Hapus (${approvedDeleteItems.length})`}
                </span>
              </button>
            </div>
          }
        >
          <div className="space-y-3 text-sm leading-relaxed text-ink">
            <p>
              Pengajuan pengantin ini memuat{' '}
              <strong className="text-absent-text">
                {approvedDeleteItems.length} penghapusan tamu permanen
              </strong>
              . Tamu berikut akan dihapus dari daftar acara:
            </p>
            <ul className="max-h-48 space-y-1.5 overflow-y-auto rounded-xl border border-line bg-canvas p-3 text-xs">
              {approvedDeleteItems.map((item) => (
                <li
                  key={item.row.clientRowId}
                  className="flex flex-wrap items-center justify-between gap-2"
                >
                  <span className="font-semibold text-ink">
                    {[item.row.title, item.row.name].filter(Boolean).join(' ')}
                  </span>
                  <span className="text-mute tabular-nums">
                    {item.matchedGuest?.attendanceStatus === 'hadir'
                      ? 'Sudah Hadir'
                      : item.matchedGuest?.hasSeating
                        ? 'Punya Kursi'
                        : `${item.row.pax} org`}
                  </span>
                </li>
              ))}
            </ul>
            <p className="text-xs text-mute">
              Bila ada tamu yang masih ingin dipertahankan, klik <strong className="text-ink">Batal</strong> lalu ubah keputusannya menjadi <strong className="text-ink">Pertahankan (Lewati)</strong>.
            </p>
          </div>
        </Modal>
      )}
    </article>
  )
}

export interface AdminGuestMergeReviewPanelProps {
  requests: readonly GuestMergeRequest[]
  statusFilter: ModerationStatus
  eventName?: string
  onResolved: (
    requestId: string,
    nextStatus: 'merged' | 'rejected',
    summary?: { inserted?: number; updated?: number; deleted?: number; skipped?: number; reason?: string | null },
  ) => void
}

export default function AdminGuestMergeReviewPanel({
  requests,
  statusFilter,
  eventName,
  onResolved,
}: AdminGuestMergeReviewPanelProps) {
  const guests = useGuests()
  const categories = useCategories()
  const tiers = useTiers()

  const targetStatus = mapModerationToMergeStatus(statusFilter)
  const visible = useMemo(
    () => requests.filter((r) => r.status === targetStatus),
    [requests, targetStatus],
  )

  const existingRefs: ExistingGuestMatchRef[] = useMemo(
    () =>
      guests.map((g) => ({
        id: g.id,
        name: g.name,
        title: g.title,
        peopleInvited: g.peopleInvited,
        category: g.category,
        tier: g.tier,
        phoneWa: g.phoneWa,
        attendanceStatus: g.attendanceStatus,
        hasSeating: Boolean(g.tableId) || g.chairIds.length > 0,
      })),
    [guests],
  )

  const categoryNames = useMemo(() => categories.map((c) => c.name), [categories])
  const tierNames = useMemo(() => tiers.map((t) => t.name), [tiers])
  const categoryColors = useMemo(
    () => Object.fromEntries(categories.map((c) => [c.name, c.color])),
    [categories],
  )
  const tierColors = useMemo(
    () => Object.fromEntries(tiers.map((t) => [t.name, t.color])),
    [tiers],
  )
  const defaultTierName = useMemo(
    () => tiers.find((t) => t.isDefault)?.name ?? tiers[0]?.name ?? 'Reguler',
    [tiers],
  )

  if (visible.length === 0) {
    return (
      <div className="card px-6 py-12 text-center">
        <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-subtle text-mute">
          <Users size={22} aria-hidden />
        </span>
        <p className="mt-3 font-display text-xl font-semibold text-ink">
          {targetStatus === 'pending'
            ? 'Tidak ada pengajuan tamu yang menunggu konfirmasi'
            : targetStatus === 'merged'
              ? 'Belum ada pengajuan tamu yang digabungkan'
              : 'Tidak ada pengajuan tamu yang ditolak'}
        </p>
        <p className="mx-auto mt-1 max-w-md text-sm text-mute">
          Saat pengantin mengirim daftar tamu dari Portal Pengantin, batch baru akan muncul otomatis di tab Menunggu lengkap dengan deteksi duplikat.
        </p>
      </div>
    )
  }

  if (targetStatus === 'pending') {
    return (
      <div className="space-y-4">
        {visible.map((req) => (
          <PendingMergeBatchCard
            key={req.id}
            request={req}
            existingRefs={existingRefs}
            categoryNames={categoryNames}
            tierNames={tierNames}
            categoryColors={categoryColors}
            tierColors={tierColors}
            defaultTierName={defaultTierName}
            eventName={eventName}
            onResolved={onResolved}
          />
        ))}
      </div>
    )
  }

  return (
    <div className="space-y-3">
      {visible.map((req) => (
        <article key={req.id} className="card flex flex-wrap items-center justify-between gap-3 p-4 sm:p-5">
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-base font-bold text-ink tabular-nums">
                {req.rows.length} baris tamu dari pengantin
              </p>
              <span
                className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                  req.status === 'merged'
                    ? 'bg-primary-bg text-primary-text'
                    : 'bg-absent-bg text-absent-text'
                }`}
              >
                {req.status === 'merged' ? (
                  <CheckCircle2 size={12} aria-hidden />
                ) : (
                  <XCircle size={12} aria-hidden />
                )}
                <span>{req.status === 'merged' ? 'Sudah Digabung' : 'Ditolak'}</span>
              </span>
            </div>
            {req.note && <p className="text-xs text-mute">Catatan: {req.note}</p>}
            {req.status === 'merged' && req.mergeSummary && (
              <p className="text-xs font-semibold text-primary-text tabular-nums">
                +{req.mergeSummary.inserted ?? 0} tamu baru · {req.mergeSummary.updated ?? 0} diperbarui
                {(req.mergeSummary.deleted ?? 0) > 0
                  ? ` · ${req.mergeSummary.deleted} dihapus`
                  : ''}{' '}
                · {req.mergeSummary.skipped ?? 0} dilewati
              </p>
            )}
            {req.status === 'rejected' && req.mergeSummary?.reason && (
              <p className="text-xs font-medium text-absent-text">
                Alasan penolakan: {req.mergeSummary.reason}
              </p>
            )}
          </div>
          <div className="text-right text-xs tabular-nums text-mute">
            <p>Diajukan {formatMergeTime(req.createdAt)}</p>
            {req.reviewedAt && (
              <p className="mt-0.5 inline-flex items-center gap-1 text-ink">
                <Check size={12} className="text-primary-text" aria-hidden />
                Diproses {formatMergeTime(req.reviewedAt)}
              </p>
            )}
          </div>
        </article>
      ))}
    </div>
  )
}
