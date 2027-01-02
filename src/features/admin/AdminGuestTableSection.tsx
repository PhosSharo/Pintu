/**
 * Seksi Tabel Tamu (Mode Spreadsheet Notion) + Ekspor Excel/CSV untuk Panel Admin.
 *
 * Memakai komponen bersama `NotionGuestTable` sehingga WO Admin dapat mengedit
 * daftar tamu secara inline, menempel dari Excel/Google Sheets, mengimpor berkas,
 * menandai & menghapus tamu dengan gerbang konfirmasi ganda anti salah-ketuk,
 * serta mengekspor `.xlsx` / `.csv` langsung dari Panel Admin tanpa flicker.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  AlertTriangle,
  CalendarClock,
  Check,
  Loader2,
  RefreshCw,
  RotateCcw,
  Send,
  Table2,
  Trash2,
  X,
} from 'lucide-react'
import {
  addCategory,
  bulkUpdateGuestsSessionScope,
  deleteGuest,
  saveGuest,
  useCategories,
  useEventId,
  useEventSnapshot,
  useGuests,
  useTiers,
  type Guest,
  type GuestSessionScope,
} from '../../data/repository'
import { useAdminEvents } from '../../lib/adminEvents'
import { isInvitationOnly, resolveEventEntitlements } from '../../lib/entitlements'
import { fullName } from '../../lib/guests'
import { formatGuestSessionLabel, normalizeGuestSessionScope } from '../../lib/guestSession'
import {
  extractSelectedGuestIds,
  pruneSelectedNotionRowIds,
} from '../../lib/notionTableRows'
import { useCan } from '../../lib/permissions'
import NotionGuestTable, {
  type NotionGuestAppendInput,
  type NotionGuestRow,
} from '../../components/NotionGuestTable'
import { Modal, SelectDropdown, useToast, type SelectOption } from '../../components/ui'

interface NewAdminGuestRow extends NotionGuestAppendInput {
  id: string
}

function makeUid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}

function guestToFields(guest: Guest): NotionGuestAppendInput {
  return {
    name: guest.name,
    title: guest.title ?? '',
    pax: guest.peopleInvited,
    category: guest.category ?? '',
    tier: guest.tier ?? '',
    sessionScope: normalizeGuestSessionScope(guest.sessionScope),
    phoneWa: guest.phoneWa ?? '',
  }
}

function sameFields(a: NotionGuestAppendInput, b: NotionGuestAppendInput): boolean {
  return (
    a.name.trim() === b.name.trim() &&
    a.title.trim() === b.title.trim() &&
    Math.max(1, Math.round(a.pax) || 1) === Math.max(1, Math.round(b.pax) || 1) &&
    a.category.trim() === b.category.trim() &&
    a.tier.trim() === b.tier.trim() &&
    normalizeGuestSessionScope(a.sessionScope) === normalizeGuestSessionScope(b.sessionScope) &&
    a.phoneWa.trim() === b.phoneWa.trim()
  )
}

const BULK_SESSION_OPTIONS: SelectOption<'' | GuestSessionScope>[] = [
  { value: 'all', label: 'Semua', sub: 'Tampilkan Akad & Resepsi' },
  { value: 'akad', label: 'Akad', sub: 'Hanya sesi Akad', tone: 'primary' },
  { value: 'resepsi', label: 'Resepsi', sub: 'Hanya sesi Resepsi', tone: 'warn' },
]

export interface AdminGuestTableSectionProps {
  /** Beralih ke seksi `Undangan & WA` dengan daftar ID tamu terpilih yang siap dikirim. */
  onSendInvitations?: (guestIds: string[]) => void
}

export default function AdminGuestTableSection({
  onSendInvitations,
}: AdminGuestTableSectionProps) {
  const {
    snapshot,
    isLoading: snapshotLoading,
    error: snapshotError,
    refetch: refetchSnapshot,
  } = useEventSnapshot()
  const adminEvents = useAdminEvents()
  const eventId = useEventId()
  const fallbackEvent = useMemo(
    () => (eventId ? adminEvents.events.find((e) => e.id === eventId) ?? null : null),
    [adminEvents.events, eventId],
  )
  const event = snapshot?.event ?? fallbackEvent
  const guests = useGuests()
  const categories = useCategories()
  const tiers = useTiers()
  const canEditGuests = useCan('edit_guests')
  const toast = useToast()

  const [editedById, setEditedById] = useState<Record<string, NotionGuestAppendInput>>({})
  const [deletedIds, setDeletedIds] = useState<Record<string, true>>({})
  const [addedRows, setAddedRows] = useState<NewAdminGuestRow[]>([])
  const [selectedRowIds, setSelectedRowIds] = useState<Set<string>>(() => new Set())
  const [saving, setSaving] = useState(false)
  const [bulkDeleting, setBulkDeleting] = useState(false)
  const [bulkUpdatingSession, setBulkUpdatingSession] = useState(false)

  const invitationOnly = useMemo(
    () => (event ? isInvitationOnly(resolveEventEntitlements(event)) : false),
    [event],
  )

  // Gerbang konfirmasi anti salah-ketuk (tingkat baris, simpan permanen, & hapus massal)
  const [confirmStageDeleteGuest, setConfirmStageDeleteGuest] = useState<Guest | null>(null)
  const [confirmCommitOpen, setConfirmCommitOpen] = useState(false)
  const [confirmBulkDeleteOpen, setConfirmBulkDeleteOpen] = useState(false)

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
  const defaultTier = useMemo(
    () => tiers.find((t) => t.isDefault) ?? tiers[0] ?? null,
    [tiers],
  )
  const defaultTierName = defaultTier?.name ?? 'Reguler'

  const guestById = useMemo(() => new Map(guests.map((g) => [g.id, g])), [guests])

  const tableRows: NotionGuestRow[] = useMemo(() => {
    const liveRows: NotionGuestRow[] = guests.map((g) => {
      const isMarkedDelete = Boolean(deletedIds[g.id])
      const override = editedById[g.id]
      const base = guestToFields(g)
      const active = override ?? base
      const isEdited = !isMarkedDelete && Boolean(override && !sameFields(override, base))
      const deleteHint = isMarkedDelete
        ? g.attendanceStatus === 'hadir'
          ? 'Akan dihapus saat disimpan · Tamu ini sudah tercatat HADIR'
          : g.tableId || g.chairIds.length > 0
            ? 'Akan dihapus saat disimpan · Kursi/meja tamu akan dilepas'
            : 'Ditandai untuk dihapus saat perubahan disimpan'
        : null

      return {
        id: `live:${g.id}`,
        name: active.name,
        title: active.title,
        pax: active.pax,
        category: active.category,
        tier: active.tier,
        sessionScope: normalizeGuestSessionScope(active.sessionScope),
        phoneWa: active.phoneWa,
        waInviteStatus: g.waInviteStatus,
        waSentAt: g.waSentAt,
        selectable: !isMarkedDelete,
        badgeLabel: isMarkedDelete ? 'Akan Dihapus' : isEdited ? 'Diubah' : 'Live',
        badgeTone: isMarkedDelete ? 'danger' : isEdited ? 'edited' : 'live',
        subHint: deleteHint,
        rowReadOnly: isMarkedDelete,
        deleteMarked: isMarkedDelete,
        canRevert: isEdited || isMarkedDelete,
        revertTitle: isMarkedDelete ? 'Batalkan penghapusan tamu ini' : 'Batalkan perubahan baris ini',
        canDelete: canEditGuests && !isMarkedDelete,
        deleteTitle: 'Hapus tamu ini',
      }
    })

    const newRows: NotionGuestRow[] = addedRows.map((r) => ({
      id: `new:${r.id}`,
      name: r.name,
      title: r.title,
      pax: r.pax,
      category: r.category,
      tier: r.tier,
      sessionScope: normalizeGuestSessionScope(r.sessionScope),
      phoneWa: r.phoneWa,
      waInviteStatus: 'unsent',
      waSentAt: null,
      selectable: false,
      badgeLabel: 'Baru',
      badgeTone: 'new',
      canDelete: true,
      deleteTitle: 'Hapus baris draf',
    }))

    return [...liveRows, ...newRows]
  }, [guests, editedById, deletedIds, addedRows, canEditGuests])

  const validSelectableRowIds = useMemo(
    () => new Set(guests.filter((g) => !deletedIds[g.id]).map((g) => `live:${g.id}`)),
    [guests, deletedIds],
  )

  // Bersihkan pilihan saat tamu berubah, ditandai hapus, atau acara berganti.
  useEffect(() => {
    setSelectedRowIds((prev) => {
      if (prev.size === 0) return prev
      const pruned = pruneSelectedNotionRowIds(prev, validSelectableRowIds)
      return pruned.size === prev.size ? prev : pruned
    })
  }, [validSelectableRowIds])

  useEffect(() => {
    setSelectedRowIds(new Set())
  }, [eventId])

  const validGuestIdSet = useMemo(() => new Set(guests.map((g) => g.id)), [guests])

  const selectedLiveGuests = useMemo(() => {
    const ids = extractSelectedGuestIds(selectedRowIds, validGuestIdSet)
    return ids
      .map((id) => guestById.get(id))
      .filter((g): g is Guest => g !== undefined && !deletedIds[g.id])
  }, [selectedRowIds, validGuestIdSet, guestById, deletedIds])

  const pendingDeleteGuests = useMemo(
    () =>
      Object.keys(deletedIds)
        .map((id) => guestById.get(id))
        .filter((g): g is Guest => Boolean(g)),
    [deletedIds, guestById],
  )

  const pendingEditIds = useMemo(() => {
    const ids: string[] = []
    for (const [id, edited] of Object.entries(editedById)) {
      if (deletedIds[id]) continue
      const orig = guestById.get(id)
      if (!orig) continue
      if (!sameFields(edited, guestToFields(orig)) && edited.name.trim()) {
        ids.push(id)
      }
    }
    return ids
  }, [editedById, deletedIds, guestById])

  const validAddedRows = useMemo(
    () => addedRows.filter((r) => r.name.trim().length > 0),
    [addedRows],
  )

  const pendingChangeCount =
    pendingEditIds.length + validAddedRows.length + pendingDeleteGuests.length

  const handleUpdateRow = useCallback(
    (rowId: string, patch: Partial<NotionGuestAppendInput>) => {
      if (rowId.startsWith('live:')) {
        const guestId = rowId.slice(5)
        if (deletedIds[guestId]) return
        const orig = guestById.get(guestId)
        if (!orig) return
        const base = guestToFields(orig)
        setEditedById((prev) => {
          const next = { ...(prev[guestId] ?? base), ...patch }
          if (sameFields(next, base)) {
            const copy = { ...prev }
            delete copy[guestId]
            return copy
          }
          return { ...prev, [guestId]: next }
        })
        return
      }
      if (rowId.startsWith('new:')) {
        const draftId = rowId.slice(4)
        setAddedRows((prev) =>
          prev.map((row) => (row.id === draftId ? { ...row, ...patch } : row)),
        )
      }
    },
    [guestById, deletedIds],
  )

  const handleAddBlankRow = useCallback(() => {
    const id = makeUid()
    setAddedRows((prev) => [
      ...prev,
      {
        id,
        name: '',
        title: '',
        pax: 1,
        category: categoryNames[0] ?? '',
        tier: defaultTierName,
        sessionScope: 'all',
        phoneWa: '',
      },
    ])
    return `new:${id}`
  }, [categoryNames, defaultTierName])

  const handleAppendRows = useCallback(
    (incoming: NotionGuestAppendInput[]) => {
      const next: NewAdminGuestRow[] = incoming.map((r) => ({
        id: makeUid(),
        name: r.name,
        title: r.title,
        pax: Math.max(1, Math.round(r.pax) || 1),
        category: r.category,
        tier: r.tier || defaultTierName,
        sessionScope: normalizeGuestSessionScope(r.sessionScope),
        phoneWa: r.phoneWa,
      }))
      setAddedRows((prev) => [...prev, ...next])
    },
    [defaultTierName],
  )

  const handleDeleteRow = useCallback(
    (rowId: string) => {
      if (rowId.startsWith('new:')) {
        const draftId = rowId.slice(4)
        setAddedRows((prev) => prev.filter((r) => r.id !== draftId))
        return
      }
      if (rowId.startsWith('live:') && canEditGuests) {
        const guestId = rowId.slice(5)
        const target = guestById.get(guestId)
        if (!target || deletedIds[guestId]) return
        // Jangan langsung hapus — buka gerbang konfirmasi terlebih dahulu
        setConfirmStageDeleteGuest(target)
      }
    },
    [canEditGuests, deletedIds, guestById],
  )

  const confirmStageDelete = () => {
    const target = confirmStageDeleteGuest
    if (!target) return
    setConfirmStageDeleteGuest(null)
    setDeletedIds((prev) => ({ ...prev, [target.id]: true }))
    setEditedById((prev) => {
      if (!(target.id in prev)) return prev
      const copy = { ...prev }
      delete copy[target.id]
      return copy
    })
    toast(`${fullName(target)} ditandai untuk dihapus — klik Simpan Perubahan untuk menerapkan`)
  }

  const handleRevertRow = useCallback((rowId: string) => {
    if (!rowId.startsWith('live:')) return
    const guestId = rowId.slice(5)
    setDeletedIds((prev) => {
      if (!(guestId in prev)) return prev
      const copy = { ...prev }
      delete copy[guestId]
      return copy
    })
    setEditedById((prev) => {
      if (!(guestId in prev)) return prev
      const copy = { ...prev }
      delete copy[guestId]
      return copy
    })
  }, [])

  const executeSaveChanges = async () => {
    if (!eventId || saving || pendingChangeCount === 0) return
    setConfirmCommitOpen(false)
    setSaving(true)

    const catByLower = new Map(categories.map((c) => [c.name.trim().toLowerCase(), c.id]))
    const tierByLower = new Map(tiers.map((t) => [t.name.trim().toLowerCase(), t.id]))
    const fallbackTierId = defaultTier?.id ?? ''

    const resolveCategoryId = async (rawName: string): Promise<string | null> => {
      const clean = rawName.trim()
      if (!clean) return null
      const hit = catByLower.get(clean.toLowerCase())
      if (hit) return hit
      const created = await addCategory(eventId, clean, '#2F6F55')
      if (created.ok) {
        catByLower.set(clean.toLowerCase(), created.data.id)
        return created.data.id
      }
      return null
    }

    const resolveTierId = (rawName: string): string => {
      const clean = rawName.trim()
      if (!clean) return fallbackTierId
      return tierByLower.get(clean.toLowerCase()) ?? fallbackTierId
    }

    let savedUpdated = 0
    let savedAdded = 0
    let savedDeleted = 0
    let firstError: string | null = null
    const failedEdited: Record<string, NotionGuestAppendInput> = {}
    const failedDeleted: Record<string, true> = {}
    const failedAdded: NewAdminGuestRow[] = []

    for (const guest of pendingDeleteGuests) {
      const res = await deleteGuest(guest.id)
      if (res.ok) savedDeleted += 1
      else {
        failedDeleted[guest.id] = true
        if (!firstError) firstError = res.message
      }
    }

    for (const guestId of pendingEditIds) {
      const orig = guestById.get(guestId)
      const draft = editedById[guestId]
      if (!orig || !draft) continue
      const categoryId = await resolveCategoryId(draft.category)
      const tierId = resolveTierId(draft.tier)
      const res = await saveGuest(
        eventId,
        {
          name: draft.name.trim(),
          title: draft.title.trim() || null,
          peopleInvited: Math.max(1, Math.round(draft.pax) || 1),
          categoryId,
          tierId,
          tableId: orig.tableId,
          areaId: orig.areaId,
          note: orig.note,
          phoneWa: draft.phoneWa.trim() || null,
          sessionScope: normalizeGuestSessionScope(draft.sessionScope),
        },
        guestId,
      )
      if (res.ok) savedUpdated += 1
      else {
        failedEdited[guestId] = draft
        if (!firstError) firstError = res.message
      }
    }

    for (const row of validAddedRows) {
      const categoryId = await resolveCategoryId(row.category)
      const tierId = resolveTierId(row.tier)
      const res = await saveGuest(eventId, {
        name: row.name.trim(),
        title: row.title.trim() || null,
        peopleInvited: Math.max(1, Math.round(row.pax) || 1),
        categoryId,
        tierId,
        tableId: null,
        note: '',
        phoneWa: row.phoneWa.trim() || null,
        sessionScope: normalizeGuestSessionScope(row.sessionScope),
      })
      if (res.ok) savedAdded += 1
      else {
        failedAdded.push(row)
        if (!firstError) firstError = res.message
      }
    }

    setEditedById(failedEdited)
    setDeletedIds(failedDeleted)
    setAddedRows(failedAdded)
    setSaving(false)

    const failedCount =
      Object.keys(failedEdited).length + Object.keys(failedDeleted).length + failedAdded.length
    const totalOk = savedAdded + savedUpdated + savedDeleted
    if (failedCount > 0) {
      toast(
        firstError
          ? `${totalOk} perubahan tersimpan, ${failedCount} gagal: ${firstError}`
          : `${totalOk} perubahan tersimpan, ${failedCount} baris gagal diproses.`,
      )
    } else {
      const parts: string[] = []
      if (savedAdded > 0) parts.push(`${savedAdded} ditambah`)
      if (savedUpdated > 0) parts.push(`${savedUpdated} diperbarui`)
      if (savedDeleted > 0) parts.push(`${savedDeleted} dihapus`)
      toast(`Perubahan daftar tamu tersimpan (${parts.join(', ')})`)
    }
  }

  const handleRequestSave = () => {
    if (!eventId || saving || pendingChangeCount === 0) return
    if (pendingDeleteGuests.length > 0) {
      setConfirmCommitOpen(true)
      return
    }
    void executeSaveChanges()
  }

  const handleBulkSendInvitations = (selectedIds: string[]) => {
    const guestIds = extractSelectedGuestIds(selectedIds, validGuestIdSet)
    if (guestIds.length === 0) return
    onSendInvitations?.(guestIds)
  }

  const handleBulkUpdateSessionScope = async (
    selectedIds: string[],
    nextScope: GuestSessionScope,
  ) => {
    if (!eventId || bulkUpdatingSession || saving || bulkDeleting) return
    const guestIds = extractSelectedGuestIds(selectedIds, validGuestIdSet)
    if (guestIds.length === 0) return

    setBulkUpdatingSession(true)
    const res = await bulkUpdateGuestsSessionScope(eventId, guestIds, nextScope)
    setBulkUpdatingSession(false)

    if (!res.ok) {
      toast(res.message)
      return
    }

    // Selaraskan draf lokal agar baris yang baru diubah massal tidak tetap bertanda "Diubah"
    setEditedById((prev) => {
      let changed = false
      const copy = { ...prev }
      for (const gid of guestIds) {
        const draft = copy[gid]
        if (!draft) continue
        const orig = guestById.get(gid)
        const updatedDraft = { ...draft, sessionScope: nextScope }
        if (orig && sameFields(updatedDraft, { ...guestToFields(orig), sessionScope: nextScope })) {
          delete copy[gid]
        } else {
          copy[gid] = updatedDraft
        }
        changed = true
      }
      return changed ? copy : prev
    })

    setSelectedRowIds(new Set())
    toast(`${guestIds.length} tamu diubah ke sesi ${formatGuestSessionLabel(nextScope)}`)
  }

  const executeBulkDelete = async () => {
    if (!eventId || bulkDeleting || selectedLiveGuests.length === 0) return
    setBulkDeleting(true)
    const targets = selectedLiveGuests.slice()
    let deletedCount = 0
    const failedIds = new Set<string>()

    for (const guest of targets) {
      const res = await deleteGuest(guest.id)
      if (res.ok) deletedCount += 1
      else failedIds.add(`live:${guest.id}`)
    }

    setEditedById((prev) => {
      const copy = { ...prev }
      for (const guest of targets) {
        if (!failedIds.has(`live:${guest.id}`)) delete copy[guest.id]
      }
      return copy
    })
    setDeletedIds((prev) => {
      const copy = { ...prev }
      for (const guest of targets) {
        if (!failedIds.has(`live:${guest.id}`)) delete copy[guest.id]
      }
      return copy
    })
    setSelectedRowIds(failedIds)
    setBulkDeleting(false)
    setConfirmBulkDeleteOpen(false)

    if (failedIds.size > 0) {
      toast(`${deletedCount} tamu dihapus, ${failedIds.size} gagal diproses.`)
    } else {
      toast(`${deletedCount} tamu berhasil dihapus permanen`)
    }
  }

  if (!eventId) return null

  if (snapshotLoading && !snapshot) {
    return (
      <section className="card space-y-3 p-5" aria-busy="true" aria-label="Memuat daftar tamu">
        <div className="skeleton h-6 w-52 rounded-full" />
        <div className="skeleton h-11 w-full rounded-xl" />
        <div className="skeleton h-48 w-full rounded-xl" />
      </section>
    )
  }

  if (snapshotError && !snapshot) {
    return (
      <section className="card space-y-3 p-6 text-center">
        <p className="font-display text-lg font-semibold text-ink">
          Gagal memuat daftar tamu acara
        </p>
        <p className="mx-auto max-w-md text-xs text-mute">
          {snapshotError.message || 'Periksa sambungan internet lalu coba muat ulang.'}
        </p>
        <div>
          <button
            type="button"
            onClick={() => void refetchSnapshot()}
            className="btn-soft !min-h-[40px] !px-4 text-xs font-bold"
          >
            <RefreshCw size={14} aria-hidden />
            <span>Coba Lagi</span>
          </button>
        </div>
      </section>
    )
  }

  const activeEventName = event?.name ?? 'Daftar Tamu'

  const checkedInDeleteCount = pendingDeleteGuests.filter(
    (g) => g.attendanceStatus === 'hadir',
  ).length
  const seatedDeleteCount = pendingDeleteGuests.filter(
    (g) => Boolean(g.tableId) || g.chairIds.length > 0,
  ).length
  const checkedInBulkDeleteCount = selectedLiveGuests.filter(
    (g) => g.attendanceStatus === 'hadir',
  ).length
  const seatedBulkDeleteCount = selectedLiveGuests.filter(
    (g) => Boolean(g.tableId) || g.chairIds.length > 0,
  ).length

  return (
    <section className="card min-w-0 space-y-4 p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-1 items-start gap-3">
          <span className="mt-0.5 flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-primary-bg text-primary-text">
            <Table2 size={20} aria-hidden />
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-display text-2xl font-semibold text-ink">
                Tabel Tamu &amp; Ekspor
              </h2>
              <span className="rounded-full bg-subtle px-2.5 py-0.5 text-[11px] font-bold tabular-nums text-mute">
                {guests.length} tamu live
              </span>
            </div>
            <p className="mt-1 text-sm text-mute">
              Edit langsung layaknya spreadsheet, hapus tamu dengan konfirmasi aman, tempel banyak baris dari Excel/Google Sheets, atau ekspor ke Excel (.xlsx) &amp; CSV (.csv).
            </p>
          </div>
        </div>
      </div>

      {pendingChangeCount > 0 && canEditGuests && (
        <div
          className={`flex flex-wrap items-center justify-between gap-2.5 rounded-2xl border px-4 py-3 ${
            pendingDeleteGuests.length > 0
              ? 'border-absent-text/35 bg-absent-bg/35'
              : 'border-primary-solid/40 bg-primary-bg/35'
          }`}
        >
          <div className="flex flex-wrap items-center gap-2 text-xs font-bold tabular-nums">
            <span
              className={
                pendingDeleteGuests.length > 0 ? 'text-absent-text' : 'text-primary-text'
              }
            >
              {pendingChangeCount} perubahan belum disimpan
            </span>
            {validAddedRows.length > 0 && (
              <span className="rounded-full bg-primary-bg px-2 py-0.5 text-[11px] text-primary-text">
                +{validAddedRows.length} baru
              </span>
            )}
            {pendingEditIds.length > 0 && (
              <span className="rounded-full bg-vip-bg px-2 py-0.5 text-[11px] text-vip-text">
                {pendingEditIds.length} diubah
              </span>
            )}
            {pendingDeleteGuests.length > 0 && (
              <span className="rounded-full bg-absent-bg px-2 py-0.5 text-[11px] text-absent-text">
                -{pendingDeleteGuests.length} akan dihapus
              </span>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={saving}
              onClick={() => {
                setEditedById({})
                setDeletedIds({})
                setAddedRows([])
              }}
              className="btn-soft !min-h-[38px] !px-3 text-xs font-bold"
            >
              <RotateCcw size={14} aria-hidden /> Batalkan
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={handleRequestSave}
              className={`${
                pendingDeleteGuests.length > 0 ? 'btn-absent' : 'btn-primary'
              } !min-h-[38px] !px-4 text-xs font-bold`}
            >
              {saving ? (
                <Loader2 size={14} className="animate-spin" aria-hidden />
              ) : pendingDeleteGuests.length > 0 ? (
                <Trash2 size={14} aria-hidden />
              ) : (
                <Check size={14} aria-hidden />
              )}
              <span>{saving ? 'Menyimpan…' : `Simpan Perubahan (${pendingChangeCount})`}</span>
            </button>
          </div>
        </div>
      )}

      <NotionGuestTable
        tableVariant="admin-guests"
        rows={tableRows}
        categories={categoryNames}
        tiers={tierNames}
        categoryColors={categoryColors}
        tierColors={tierColors}
        defaultTier={defaultTierName}
        eventName={activeEventName}
        readOnly={!canEditGuests}
        showWaColumn
        hideTierColumn={invitationOnly}
        enableBulkSelection
        selectedRowIds={selectedRowIds}
        onSelectedRowIdsChange={setSelectedRowIds}
        renderBulkBar={({ selectedIds, clearSelection }) => {
          const validIds = extractSelectedGuestIds(selectedIds, validGuestIdSet)
          if (validIds.length === 0) return null
          return (
            <div
              role="region"
              aria-label="Aksi massal tamu terpilih"
              className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-primary-solid/40 bg-primary-bg/45 px-3.5 py-2"
            >
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-bold tabular-nums text-primary-text sm:text-sm">
                  <Check size={14} aria-hidden />
                  <span>{validIds.length} tamu dipilih</span>
                </span>
                <span aria-hidden className="h-4 w-px bg-primary-solid/25" />
                <button
                  type="button"
                  onClick={clearSelection}
                  className="inline-flex min-h-[32px] items-center gap-1 rounded-lg px-2 text-xs font-semibold text-mute transition-colors hover:bg-surface/80 hover:text-ink"
                >
                  <X size={13} aria-hidden />
                  <span>Hapus Pilihan</span>
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {canEditGuests && (
                  <SelectDropdown<'' | GuestSessionScope>
                    variant="pill"
                    compact
                    noTruncate
                    ariaLabel={`Ubah sesi untuk ${validIds.length} tamu terpilih`}
                    placeholder={bulkUpdatingSession ? 'Mengubah sesi…' : 'Ubah Sesi'}
                    leadingIcon={
                      bulkUpdatingSession ? (
                        <Loader2 size={13} className="animate-spin text-primary-text" aria-hidden />
                      ) : (
                        <CalendarClock size={13} className="text-primary-text" aria-hidden />
                      )
                    }
                    value=""
                    disabled={saving || bulkDeleting || bulkUpdatingSession}
                    options={BULK_SESSION_OPTIONS}
                    onChange={(next) => {
                      if (next) void handleBulkUpdateSessionScope(selectedIds, next)
                    }}
                  />
                )}
                {canEditGuests && (
                  <button
                    type="button"
                    disabled={saving || bulkDeleting || bulkUpdatingSession}
                    onClick={() => setConfirmBulkDeleteOpen(true)}
                    className="btn-absent !min-h-[36px] !px-3 text-xs font-bold"
                  >
                    <Trash2 size={14} aria-hidden />
                    <span>Hapus ({validIds.length})</span>
                  </button>
                )}
                {onSendInvitations && (
                  <button
                    type="button"
                    disabled={saving || bulkDeleting || bulkUpdatingSession}
                    onClick={() => handleBulkSendInvitations(selectedIds)}
                    className="btn-primary !min-h-[36px] !px-3.5 text-xs font-bold"
                  >
                    <Send size={14} aria-hidden />
                    <span>Kirim Undangan ({validIds.length})</span>
                  </button>
                )}
              </div>
            </div>
          )
        }}
        statusColumnLabel="Status"
        onUpdateRow={handleUpdateRow}
        onAddBlankRow={handleAddBlankRow}
        onAppendRows={handleAppendRows}
        onDeleteRow={handleDeleteRow}
        onRevertRow={handleRevertRow}
      />

      {/* Gerbang 1: Konfirmasi sebelum menandai tamu live untuk dihapus */}
      {confirmStageDeleteGuest && (
        <Modal
          title="Tandai Tamu untuk Dihapus?"
          onClose={() => setConfirmStageDeleteGuest(null)}
          footer={
            <div className="flex flex-wrap justify-end gap-2.5">
              <button
                type="button"
                className="btn-soft"
                onClick={() => setConfirmStageDeleteGuest(null)}
                autoFocus
              >
                Batal
              </button>
              <button
                type="button"
                className="btn-absent"
                onClick={confirmStageDelete}
              >
                <Trash2 size={16} aria-hidden /> Tandai Hapus
              </button>
            </div>
          }
        >
          <div className="space-y-3 text-sm leading-relaxed text-ink">
            <p>
              Anda akan menandai{' '}
              <strong className="text-ink">{fullName(confirmStageDeleteGuest)}</strong> (
              {confirmStageDeleteGuest.peopleInvited} orang
              {confirmStageDeleteGuest.category ? ` · ${confirmStageDeleteGuest.category}` : ''})
              untuk dihapus dari daftar tamu acara.
            </p>
            {(confirmStageDeleteGuest.attendanceStatus === 'hadir' ||
              confirmStageDeleteGuest.tableId ||
              confirmStageDeleteGuest.chairIds.length > 0) && (
              <div className="flex items-start gap-2.5 rounded-xl border border-warn-text/30 bg-warn-bg/65 p-3 text-xs font-semibold text-warn-text">
                <AlertTriangle size={16} className="mt-0.5 shrink-0" aria-hidden />
                <div className="space-y-1">
                  {confirmStageDeleteGuest.attendanceStatus === 'hadir' && (
                    <p>Tamu ini sudah tercatat HADIR. Catatan check-in akan ikut terhapus saat disimpan.</p>
                  )}
                  {(confirmStageDeleteGuest.tableId ||
                    confirmStageDeleteGuest.chairIds.length > 0) && (
                    <p>Tamu ini sudah ditempatkan di meja/kursi. Penempatan kursi akan otomatis dilepas.</p>
                  )}
                </div>
              </div>
            )}
            <p className="text-xs text-mute">
              Data belum langsung terhapus dari server sampai Anda menekan{' '}
              <strong className="text-ink">Simpan Perubahan</strong>. Anda masih bisa mengurungkannya kapan saja lewat tombol panah putar pada baris ini.
            </p>
          </div>
        </Modal>
      )}

      {/* Gerbang 2: Konfirmasi final sebelum menghapus permanen dari database */}
      {confirmCommitOpen && pendingDeleteGuests.length > 0 && (
        <Modal
          title={`Hapus ${pendingDeleteGuests.length} Tamu Permanen?`}
          onClose={() => !saving && setConfirmCommitOpen(false)}
          dismissOnBackdrop={!saving}
          footer={
            <div className="flex flex-wrap justify-end gap-2.5">
              <button
                type="button"
                className="btn-soft"
                onClick={() => setConfirmCommitOpen(false)}
                disabled={saving}
                autoFocus
              >
                Batal
              </button>
              <button
                type="button"
                className="btn-absent"
                onClick={() => void executeSaveChanges()}
                disabled={saving}
              >
                {saving ? (
                  <Loader2 size={16} className="animate-spin" aria-hidden />
                ) : (
                  <Trash2 size={16} aria-hidden />
                )}
                <span>
                  {saving
                    ? 'Memproses…'
                    : `Ya, Hapus ${pendingDeleteGuests.length} Tamu & Simpan`}
                </span>
              </button>
            </div>
          }
        >
          <div className="space-y-3 text-sm leading-relaxed text-ink">
            <p>
              Tamu berikut akan <strong className="text-absent-text">dihapus permanen</strong> dari
              daftar tamu acara (termasuk tautan undangan &amp; QR-nya) dan tidak dapat dikembalikan:
            </p>

            <ul className="max-h-48 space-y-1.5 overflow-y-auto rounded-xl border border-line bg-canvas p-3 text-xs">
              {pendingDeleteGuests.map((g) => (
                <li key={g.id} className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-ink">{fullName(g)}</span>
                  <span className="text-mute tabular-nums">
                    {g.peopleInvited} org
                    {g.attendanceStatus === 'hadir' ? ' · Sudah Hadir' : ''}
                    {g.tableId || g.chairIds.length > 0 ? ' · Punya Kursi' : ''}
                  </span>
                </li>
              ))}
            </ul>

            {(checkedInDeleteCount > 0 || seatedDeleteCount > 0) && (
              <div className="flex items-start gap-2.5 rounded-xl border border-warn-text/30 bg-warn-bg/65 p-3 text-xs font-semibold text-warn-text">
                <AlertTriangle size={16} className="mt-0.5 shrink-0" aria-hidden />
                <p>
                  Perhatian: {checkedInDeleteCount > 0 ? `${checkedInDeleteCount} tamu sudah check-in hadir` : ''}
                  {checkedInDeleteCount > 0 && seatedDeleteCount > 0 ? ' dan ' : ''}
                  {seatedDeleteCount > 0 ? `${seatedDeleteCount} tamu sudah memiliki kursi/meja` : ''}.
                </p>
              </div>
            )}
          </div>
        </Modal>
      )}

      {/* Gerbang konfirmasi hapus massal dari bilah seleksi kontekstual */}
      {confirmBulkDeleteOpen && selectedLiveGuests.length > 0 && (
        <Modal
          title={`Hapus ${selectedLiveGuests.length} Tamu Permanen?`}
          onClose={() => !bulkDeleting && setConfirmBulkDeleteOpen(false)}
          dismissOnBackdrop={!bulkDeleting}
          footer={
            <div className="flex flex-wrap justify-end gap-2.5">
              <button
                type="button"
                className="btn-soft"
                onClick={() => setConfirmBulkDeleteOpen(false)}
                disabled={bulkDeleting}
                autoFocus
              >
                Batal
              </button>
              <button
                type="button"
                className="btn-absent"
                onClick={() => void executeBulkDelete()}
                disabled={bulkDeleting}
              >
                {bulkDeleting ? (
                  <Loader2 size={16} className="animate-spin" aria-hidden />
                ) : (
                  <Trash2 size={16} aria-hidden />
                )}
                <span>
                  {bulkDeleting
                    ? 'Menghapus…'
                    : `Ya, Hapus ${selectedLiveGuests.length} Tamu Permanen`}
                </span>
              </button>
            </div>
          }
        >
          <div className="space-y-3 text-sm leading-relaxed text-ink">
            <p>
              Tamu terpilih berikut akan <strong className="text-absent-text">dihapus permanen</strong> dari
              daftar tamu acara (termasuk tautan undangan &amp; QR-nya) dan tidak dapat dikembalikan:
            </p>

            <ul className="max-h-48 space-y-1.5 overflow-y-auto rounded-xl border border-line bg-canvas p-3 text-xs">
              {selectedLiveGuests.map((g) => (
                <li key={g.id} className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-ink">{fullName(g)}</span>
                  <span className="text-mute tabular-nums">
                    {g.peopleInvited} org
                    {g.attendanceStatus === 'hadir' ? ' · Sudah Hadir' : ''}
                    {g.tableId || g.chairIds.length > 0 ? ' · Punya Kursi' : ''}
                  </span>
                </li>
              ))}
            </ul>

            {(checkedInBulkDeleteCount > 0 || seatedBulkDeleteCount > 0) && (
              <div className="flex items-start gap-2.5 rounded-xl border border-warn-text/30 bg-warn-bg/65 p-3 text-xs font-semibold text-warn-text">
                <AlertTriangle size={16} className="mt-0.5 shrink-0" aria-hidden />
                <p>
                  Perhatian:{' '}
                  {checkedInBulkDeleteCount > 0
                    ? `${checkedInBulkDeleteCount} tamu sudah check-in hadir`
                    : ''}
                  {checkedInBulkDeleteCount > 0 && seatedBulkDeleteCount > 0 ? ' dan ' : ''}
                  {seatedBulkDeleteCount > 0
                    ? `${seatedBulkDeleteCount} tamu sudah memiliki kursi/meja`
                    : ''}
                  .
                </p>
              </div>
            )}
          </div>
        </Modal>
      )}
    </section>
  )
}
