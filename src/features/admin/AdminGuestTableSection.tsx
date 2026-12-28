/**
 * Seksi Tabel Tamu (Mode Spreadsheet Notion) + Ekspor Excel/CSV untuk Panel Admin.
 *
 * Memakai komponen bersama `NotionGuestTable` sehingga WO Admin dapat mengedit
 * daftar tamu secara inline, menempel dari Excel/Google Sheets, mengimpor berkas,
 * serta mengekspor `.xlsx` / `.csv` langsung dari Panel Admin tanpa flicker.
 */
import { useCallback, useMemo, useState } from 'react'
import { Check, Loader2, RotateCcw, Table2 } from 'lucide-react'
import {
  addCategory,
  saveGuest,
  useCategories,
  useEvent,
  useEventId,
  useGuests,
  useTiers,
  type Guest,
} from '../../data/repository'
import { useCan } from '../../lib/permissions'
import NotionGuestTable, {
  type NotionGuestAppendInput,
  type NotionGuestRow,
} from '../../components/NotionGuestTable'
import { useToast } from '../../components/ui'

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
    a.phoneWa.trim() === b.phoneWa.trim()
  )
}

export default function AdminGuestTableSection() {
  const event = useEvent()
  const eventId = useEventId()
  const guests = useGuests()
  const categories = useCategories()
  const tiers = useTiers()
  const canEditGuests = useCan('edit_guests')
  const toast = useToast()

  const [editedById, setEditedById] = useState<Record<string, NotionGuestAppendInput>>({})
  const [addedRows, setAddedRows] = useState<NewAdminGuestRow[]>([])
  const [saving, setSaving] = useState(false)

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
      const override = editedById[g.id]
      const base = guestToFields(g)
      const active = override ?? base
      const isEdited = Boolean(override && !sameFields(override, base))
      return {
        id: `live:${g.id}`,
        name: active.name,
        title: active.title,
        pax: active.pax,
        category: active.category,
        tier: active.tier,
        phoneWa: active.phoneWa,
        badgeLabel: isEdited ? 'Diubah' : 'Live',
        badgeTone: isEdited ? 'edited' : 'live',
        canRevert: isEdited,
        canDelete: false,
      }
    })

    const newRows: NotionGuestRow[] = addedRows.map((r) => ({
      id: `new:${r.id}`,
      name: r.name,
      title: r.title,
      pax: r.pax,
      category: r.category,
      tier: r.tier,
      phoneWa: r.phoneWa,
      badgeLabel: 'Baru',
      badgeTone: 'new',
      canDelete: true,
    }))

    return [...liveRows, ...newRows]
  }, [guests, editedById, addedRows])

  const pendingEditIds = useMemo(() => {
    const ids: string[] = []
    for (const [id, edited] of Object.entries(editedById)) {
      const orig = guestById.get(id)
      if (!orig) continue
      if (!sameFields(edited, guestToFields(orig)) && edited.name.trim()) {
        ids.push(id)
      }
    }
    return ids
  }, [editedById, guestById])

  const validAddedRows = useMemo(
    () => addedRows.filter((r) => r.name.trim().length > 0),
    [addedRows],
  )

  const pendingChangeCount = pendingEditIds.length + validAddedRows.length

  const handleUpdateRow = useCallback(
    (rowId: string, patch: Partial<NotionGuestAppendInput>) => {
      if (rowId.startsWith('live:')) {
        const guestId = rowId.slice(5)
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
    [guestById],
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
        phoneWa: r.phoneWa,
      }))
      setAddedRows((prev) => [...prev, ...next])
    },
    [defaultTierName],
  )

  const handleDeleteRow = useCallback((rowId: string) => {
    if (!rowId.startsWith('new:')) return
    const draftId = rowId.slice(4)
    setAddedRows((prev) => prev.filter((r) => r.id !== draftId))
  }, [])

  const handleRevertRow = useCallback((rowId: string) => {
    if (!rowId.startsWith('live:')) return
    const guestId = rowId.slice(5)
    setEditedById((prev) => {
      const copy = { ...prev }
      delete copy[guestId]
      return copy
    })
  }, [])

  const handleSaveChanges = async () => {
    if (!eventId || saving || pendingChangeCount === 0) return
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
    const failedEdited: Record<string, NotionGuestAppendInput> = {}
    const failedAdded: NewAdminGuestRow[] = []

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
        },
        guestId,
      )
      if (res.ok) savedUpdated += 1
      else failedEdited[guestId] = draft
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
      })
      if (res.ok) savedAdded += 1
      else failedAdded.push(row)
    }

    setEditedById(failedEdited)
    setAddedRows(failedAdded)
    setSaving(false)

    const failedCount = Object.keys(failedEdited).length + failedAdded.length
    if (failedCount > 0) {
      toast(`${savedAdded + savedUpdated} tersimpan, ${failedCount} baris gagal disimpan.`)
    } else {
      toast(
        savedAdded > 0 && savedUpdated > 0
          ? `${savedAdded} tamu ditambah & ${savedUpdated} tamu diperbarui`
          : savedAdded > 0
            ? `${savedAdded} tamu baru ditambahkan`
            : `${savedUpdated} data tamu diperbarui`,
      )
    }
  }

  if (!event || !eventId) return null

  return (
    <section className="card min-w-0 space-y-4 p-5 sm:p-6">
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
              Edit langsung layaknya spreadsheet, tempel banyak baris dari Excel/Google Sheets, atau ekspor ke Excel (.xlsx) &amp; CSV (.csv) dengan format template resmi NERO.
            </p>
          </div>
        </div>
      </div>

      {pendingChangeCount > 0 && canEditGuests && (
        <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-2xl border border-primary-solid/40 bg-primary-bg/35 px-4 py-3">
          <p className="text-xs font-bold text-primary-text tabular-nums">
            {pendingChangeCount} perubahan belum disimpan ke daftar tamu acara
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={saving}
              onClick={() => {
                setEditedById({})
                setAddedRows([])
              }}
              className="btn-soft !min-h-[38px] !px-3 text-xs font-bold"
            >
              <RotateCcw size={14} aria-hidden /> Batalkan
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleSaveChanges()}
              className="btn-primary !min-h-[38px] !px-4 text-xs font-bold"
            >
              {saving ? (
                <Loader2 size={14} className="animate-spin" aria-hidden />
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
        eventName={event.name}
        readOnly={!canEditGuests}
        statusColumnLabel="Status"
        onUpdateRow={handleUpdateRow}
        onAddBlankRow={handleAddBlankRow}
        onAppendRows={handleAppendRows}
        onDeleteRow={handleDeleteRow}
        onRevertRow={handleRevertRow}
      />
    </section>
  )
}
