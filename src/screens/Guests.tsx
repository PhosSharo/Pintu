import { lazy, Suspense, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import {
  Armchair,
  ArrowUpRight,
  Check,
  Download,
  FileUp,
  Link2,
  ListFilter,
  MapPin,
  MoreHorizontal,
  Pencil,
  Plus,
  Printer,
  RotateCcw,
  Trash2,
  Undo2,
  UserX,
  X,
} from 'lucide-react'
import {
  checkIn,
  deleteGuest,
  setGuestAttendance,
  undoCheckIn,
  markWaSent,
  useArrivals,
  useCategories,
  useChairs,
  useFloorBlocks,
  useGuests,
  useRooms,
  useTables,
  useTiers,
  type AttendanceStatus,
  type Chair,
  type Guest,
  type SeatedState,
} from '../data/repository'
import { setGuestSeatedState } from '../data/actions'
import { useTapGuard } from '../lib/useTapGuard'
import { getChairSlots } from '../data/geometry'
import { useCan } from '../lib/permissions'
import { useEventSnapshot } from '../data/hooks'
import { updateEvent } from '../data/mutations'
import {
  computeSeatedStats,
  computeStats,
  fullName,
  matchesTamuFilters,
  resolveSeatAlertTone,
  type TamuAttendanceFilter,
  type TamuSeatFilter,
} from '../lib/guests'
import { buildGuestInvitationUrl, resolveEventVanitySlug } from '../lib/invitationUrl'
import {
  buildWhatsAppInviteUrl,
  isWaInviteSent,
  renderWaInviteMessage,
  type WaStatusFilter,
} from '../lib/waInvite'
import { formatDate, relativeTime } from '../lib/format'
import {
  getQrPrintPreset,
  printQrCard,
  QR_PRINT_PRESETS,
  subscribeQrPrintPreset,
  type QrPrintPreset,
} from '../lib/qrPrint'
import { AttendanceBadge, CategoryBadge, MetaText, PaxCountBadge, TierBadge } from '../components/badges'
import { SeatIcon } from '../icons'
import {
  EmptyState,
  SearchBar,
  SelectDropdown,
  TableBadge,
  useToast,
} from '../components/ui'
import GuestForm from '../components/GuestForm'
import { SeatedToggle } from '../features/overview/TableRowControls'

const CsvImportModal = lazy(() => import('../components/CsvImportModal'))

const ALL = 'all'

type AttendanceFilter = TamuAttendanceFilter
type SeatFilter = TamuSeatFilter
type GuestConfirmKind = 'hadir' | 'tidak_hadir' | 'batal_hadir' | 'hapus'

export default function Guests({
  areaFilterRequest,
  onClearAreaFilter,
  onJumpToSeat,
}: {
  areaFilterRequest?: { areaId: string; seq: number } | null
  onClearAreaFilter?: () => void
  onJumpToSeat?: (guest: Guest) => void
}) {
  const guests = useGuests()
  const tables = useTables()
  const chairs = useChairs()
  const arrivals = useArrivals()
  const blocks = useFloorBlocks()
  const categories = useCategories()
  const tiers = useTiers()
  const rooms = useRooms()
  const { snapshot, eventId } = useEventSnapshot()

  const canEditGuests = useCan('edit_guests')
  const canCheckIn = useCan('checkin_guest')
  const canMarkTidakHadir = useCan('mark_tidak_hadir')
  const canSeatedTracking = useCan('seated_tracking')

  const seatedTrackingEnabled = Boolean(snapshot?.event.seatedTrackingEnabled)

  const [query, setQuery] = useState('')
  const deferredQuery = useDeferredValue(query)
  const [categoryTab, setCategoryTab] = useState<string>(ALL)
  const [attendanceFilter, setAttendanceFilter] = useState<AttendanceFilter>('all')
  const [seatFilter, setSeatFilter] = useState<SeatFilter>('all')
  const [waFilter, setWaFilter] = useState<WaStatusFilter>('all')
  const [tierFilter, setTierFilter] = useState<string>(ALL)
  const [areaFilter, setAreaFilter] = useState<string | null>(null)
  const [filtersOpen, setFiltersOpen] = useState(false)

  const [editing, setEditing] = useState<Guest | 'new' | null>(null)
  const [importing, setImporting] = useState(false)
  const [confirmAction, setConfirmAction] = useState<{ guestId: string; type: GuestConfirmKind } | null>(null)
  const [copiedGuestId, setCopiedGuestId] = useState<string | null>(null)
  const [printPreset, setPrintPresetState] = useState<QrPrintPreset>(() => getQrPrintPreset())
  const copyTimerRef = useRef<number | null>(null)
  const toast = useToast()

  useEffect(() => subscribeQrPrintPreset(setPrintPresetState), [])

  const invitationActive = Boolean(snapshot?.event.moduleFlags?.invitation)
  const eventDisplayName = snapshot?.event.name?.trim() || 'Acara'
  const eventVanitySlug = useMemo(
    () => resolveEventVanitySlug(snapshot?.event),
    [snapshot?.event],
  )
  const invitationTitle =
    snapshot?.event.invitationConfig?.coupleNames?.trim() || eventDisplayName
  const waInviteTemplate = snapshot?.event.waInviteTemplate ?? null
  const invitationDate =
    snapshot?.event.invitationConfig?.eventDate?.trim() ||
    (snapshot?.event.date ? formatDate(snapshot.event.date) : '')
  const invitationVenue = snapshot?.event.invitationConfig?.venueName?.trim() || undefined

  const guestEffectivePax = (g: Guest) =>
    g.rsvpStatus === 'attending' && g.rsvpPax != null && g.rsvpPax > 0
      ? Math.min(g.peopleInvited, g.rsvpPax)
      : g.peopleInvited

  const downloadGuestQr = async (g: Guest, tableName?: string) => {
    const { downloadQrPassCard } = await import('../lib/qrPassCard')
    const cfgStyle = (snapshot?.event.invitationConfig as { style?: { accentColor?: string } } | undefined)?.style
    downloadQrPassCard({
      inviteToken: g.inviteToken,
      guestTitle: g.title,
      guestName: g.name,
      pax: guestEffectivePax(g),
      tableName: tableName ?? null,
      coupleNames: invitationTitle,
      eventDate: invitationDate || undefined,
      venueName: invitationVenue,
      templateId: snapshot?.event.invitationTemplate,
      accentColor: cfgStyle?.accentColor,
    })
    flashNotice(`Kartu QR ${fullName(g)} diunduh`)
  }

  const quickPrintGuestQr = async (g: Guest, tableName?: string) => {
    await printQrCard({
      inviteToken: g.inviteToken,
      guestTitle: g.title,
      guestName: g.name,
      pax: guestEffectivePax(g),
      tableName: tableName ?? null,
      coupleNames: invitationTitle,
      eventDate: invitationDate || undefined,
      venueName: invitationVenue,
      preset: printPreset,
    })
  }

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current)
    }
  }, [])

  const flashNotice = (msg: string) => {
    toast(msg)
  }

  const copyInviteLink = async (g: Guest) => {
    const url = buildGuestInvitationUrl({
      token: g.inviteToken,
      eventSlug: eventVanitySlug,
      guestName: g.name,
    })
    let copied = false
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(url)
        copied = true
      }
    } catch {
      /* fallback di bawah */
    }
    if (!copied) {
      try {
        const el = document.createElement('textarea')
        el.value = url
        el.setAttribute('readonly', '')
        el.style.position = 'fixed'
        el.style.opacity = '0'
        document.body.appendChild(el)
        el.select()
        copied = document.execCommand('copy')
        el.remove()
      } catch {
        copied = false
      }
    }
    if (copied) {
      setCopiedGuestId(g.id)
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current)
      copyTimerRef.current = window.setTimeout(() => setCopiedGuestId(null), 1500)
      flashNotice(
        invitationActive
          ? `Tautan Kartu QR ${fullName(g)} disalin`
          : `Tautan disalin — aktifkan Kartu Akses QR di Pengaturan agar bisa dibuka tamu`,
      )
    } else {
      flashNotice(url)
    }
  }

  const handleWhatsAppInviteClick = (g: Guest, hasPhone: boolean) => {
    void markWaSent(g.id)
    if (!hasPhone) {
      flashNotice(`Membuka WhatsApp untuk ${fullName(g)} — pilih kontak tujuan`)
      return
    }
    flashNotice(
      invitationActive
        ? `Membuka WhatsApp untuk ${fullName(g)}`
        : `Membuka WhatsApp — pastikan Kartu QR sudah aktif di Pengaturan`,
    )
  }

  useEffect(() => {
    if (areaFilterRequest) {
      setAreaFilter(areaFilterRequest.areaId)
      onClearAreaFilter?.()
    }
  }, [areaFilterRequest, onClearAreaFilter])

  const tableNameById = useMemo(() => new Map(tables.map((t) => [t.id, t.name])), [tables])
  const tableById = useMemo(() => new Map(tables.map((t) => [t.id, t])), [tables])
  const chairById = useMemo(() => new Map(chairs.map((c) => [c.id, c])), [chairs])
  const firstRoomId = rooms[0]?.id ?? ''
  const hasMultiRoom = rooms.length > 1
  const roomNameById = useMemo(() => new Map(rooms.map((r) => [r.id, r.name])), [rooms])
  const getGuestRoomId = useMemo(
    () => (g: Guest) => {
      if (g.tableId) {
        const tb = tableById.get(g.tableId)
        if (tb) return tb.roomId ?? firstRoomId
      }
      for (const cid of g.chairIds) {
        const ch = chairById.get(cid)
        if (ch) return ch.roomId ?? firstRoomId
      }
      return null
    },
    [tableById, chairById, firstRoomId],
  )
  const areaById = useMemo(
    () => new Map(blocks.filter((b) => b.elementType === 'area').map((b) => [b.id, b])),
    [blocks],
  )
  const stats = useMemo(() => computeStats(guests, arrivals), [guests, arrivals])
  const seatedStats = useMemo(
    () => computeSeatedStats(chairs, guests, stats.arrivedByGuest),
    [chairs, guests, stats.arrivedByGuest],
  )

  const latestArrivalByGuest = useMemo(() => {
    const m = new Map<string, { id: string; arrivedAt: string }>()
    for (const a of arrivals) {
      const prev = m.get(a.guestId)
      if (!prev || a.arrivedAt > prev.arrivedAt) m.set(a.guestId, { id: a.id, arrivedAt: a.arrivedAt })
    }
    return m
  }, [arrivals])

  const chairsByGuest = useMemo(() => {
    const m = new Map<string, Chair[]>()
    for (const c of chairs) {
      const seen = new Set<string>()
      for (const s of getChairSlots(c)) {
        if (!s.guestId || seen.has(s.guestId)) continue
        seen.add(s.guestId)
        const list = m.get(s.guestId)
        if (list) list.push(c)
        else m.set(s.guestId, [c])
      }
    }
    return m
  }, [chairs])

  const getGuestSeatedSummary = (g: Guest): SeatedState => {
    const myChairs = chairsByGuest.get(g.id) ?? []
    if (myChairs.length === 0) return 'untracked'
    const mySlots = myChairs.flatMap((c) => getChairSlots(c).filter((s) => s.guestId === g.id))
    if (mySlots.some((s) => s.seatedState === 'duduk')) return 'duduk'
    if (mySlots.some((s) => s.seatedState === 'sedang_pergi')) return 'sedang_pergi'
    return 'untracked'
  }

  const tapGuard = useTapGuard()

  // Satu permintaan untuk seluruh rombongan, tampilan berubah pada frame yang sama.
  // Ketukan ganda pada status yang sama diabaikan selama tulisan pertama berjalan.
  const setAllGuestChairsSeated = (g: Guest, next: SeatedState) => {
    tapGuard.run(`seated:${g.id}`, () => setGuestSeatedState(g.id, next))
  }

  const list = useMemo(
    () =>
      guests.filter((g) =>
        matchesTamuFilters(
          g,
          {
            tableName: g.tableId ? tableNameById.get(g.tableId) : undefined,
            guestChairs: chairsByGuest.get(g.id),
            arrivedCount: stats.arrivedByGuest.get(g.id) ?? 0,
          },
          {
            query: deferredQuery,
            categoryId: categoryTab,
            tierId: tierFilter,
            areaId: areaFilter,
            attendance: attendanceFilter,
            seat: seatFilter,
            waStatus: waFilter,
            allToken: ALL,
          },
        ),
      ),
    [
      guests,
      deferredQuery,
      categoryTab,
      tierFilter,
      areaFilter,
      attendanceFilter,
      seatFilter,
      waFilter,
      tableNameById,
      chairsByGuest,
      stats.arrivedByGuest,
    ],
  )

  const people = list.reduce((s, g) => s + g.peopleInvited, 0)
  const activeArea = areaFilter ? areaById.get(areaFilter) : undefined
  const tierFilterOptions = useMemo(
    () => [{ value: ALL, label: 'Tipe' }, ...tiers.map((t) => ({ value: t.id, label: t.name }))],
    [tiers],
  )
  const categoryFilterOptions = useMemo(
    () => [{ value: ALL, label: 'Kategori' }, ...categories.map((c) => ({ value: c.id, label: c.name }))],
    [categories],
  )
  const attendanceFilterOptions = useMemo(
    () =>
      [
        { value: 'all' as const, label: 'Kehadiran' },
        { value: 'arrived' as const, label: 'Hadir' },
        { value: 'pending' as const, label: 'Belum Hadir' },
        { value: 'absent' as const, label: 'Tidak Hadir' },
      ] satisfies { value: AttendanceFilter; label: string }[],
    [],
  )
  const seatFilterOptions = useMemo(
    () =>
      [
        { value: 'all', label: 'Kursi' },
        { value: 'assigned', label: 'Sudah Ada Kursi' },
        { value: 'unassigned', label: 'Belum Ada Kursi' },
        ...(seatedTrackingEnabled
          ? ([
              { value: 'seated_duduk', label: 'Sudah Duduk' },
              { value: 'seated_belum', label: 'Hadir · Blm Duduk' },
              { value: 'seated_pergi', label: 'Sedang Pergi' },
            ] as const)
          : []),
      ] satisfies { value: SeatFilter; label: string }[],
    [seatedTrackingEnabled],
  )
  const hasFailedWaGuests = useMemo(
    () => guests.some((g) => !isWaInviteSent(g) && g.waInviteStatus === 'failed'),
    [guests],
  )
  const waFilterOptions = useMemo(
    () =>
      [
        { value: 'all' as const, label: 'Semua WA' },
        { value: 'unsent' as const, label: 'Belum Dikirim' },
        { value: 'sent' as const, label: 'Terkirim WA' },
        ...(hasFailedWaGuests ? [{ value: 'failed' as const, label: 'Gagal' }] : []),
      ] satisfies { value: WaStatusFilter; label: string }[],
    [hasFailedWaGuests],
  )
  const printPresetLabel = useMemo(
    () => QR_PRINT_PRESETS.find((p) => p.id === printPreset)?.label ?? printPreset,
    [printPreset],
  )
  const activeFilterCount = useMemo(() => {
    let n = 0
    if (categoryTab !== ALL) n++
    if (tierFilter !== ALL) n++
    if (attendanceFilter !== 'all') n++
    if (seatFilter !== 'all') n++
    if (waFilter !== 'all') n++
    if (areaFilter) n++
    return n
  }, [categoryTab, tierFilter, attendanceFilter, seatFilter, waFilter, areaFilter])

  const resetAllFilters = () => {
    setQuery('')
    setCategoryTab(ALL)
    setTierFilter(ALL)
    setAttendanceFilter('all')
    setSeatFilter('all')
    setWaFilter('all')
    setAreaFilter(null)
  }

  return (
    <div className="mx-auto flex h-full min-h-0 w-full max-w-[1600px] flex-col gap-3">
      <div className="flex min-w-0 shrink-0 flex-nowrap items-center justify-between gap-2.5">
        <div className="min-w-0">
          <h2 className="truncate font-display text-lg font-semibold leading-tight text-ink sm:text-xl">
            Tamu
          </h2>
          <p className="mt-0.5 truncate text-xs font-medium text-mute tabular-nums sm:text-sm">
            {list.length} undangan · {people} orang
            {list.length !== guests.length ? ` (dari ${guests.length})` : ''}
          </p>
        </div>

        <div className="flex shrink-0 flex-nowrap items-center gap-2">
          {canSeatedTracking && eventId && (
            <button
              type="button"
              role="switch"
              aria-checked={seatedTrackingEnabled}
              aria-label="Pelacakan status duduk di kursi"
              onClick={() => void updateEvent(eventId, { seatedTrackingEnabled: !seatedTrackingEnabled })}
              title="Pelacakan status duduk di kursi"
              className={`inline-flex min-h-[44px] shrink-0 items-center justify-between gap-2 whitespace-nowrap rounded-xl border px-3 text-xs font-bold tabular-nums transition-[transform,background-color,border-color,color] duration-[120ms] active:scale-[0.97] md:landscape:w-[9.25rem] lg:w-[9.25rem] ${
                seatedTrackingEnabled
                  ? 'border-primary-solid bg-primary-bg text-primary-text'
                  : 'border-line bg-surface text-mute hover:text-ink'
              }`}
            >
              <span className="inline-flex items-center gap-1.5">
                <Armchair size={14} className="shrink-0" aria-hidden />
                <span>Duduk</span>
              </span>
              <span className="tabular-nums">
                {seatedTrackingEnabled ? `${seatedStats.seatedCount}/${seatedStats.arrivedPeople}` : 'Mati'}
              </span>
            </button>
          )}
          {canEditGuests && (
            <>
              <button
                type="button"
                aria-label="Impor Excel atau CSV"
                title="Impor daftar tamu dari Excel / CSV"
                className="btn-soft !min-h-[44px] shrink-0 whitespace-nowrap !px-3.5 text-xs sm:text-sm"
                onClick={() => {
                  setEditing(null)
                  setImporting(true)
                }}
              >
                <FileUp size={16} aria-hidden />
                <span className="md:landscape:hidden lg:hidden">Impor</span>
                <span className="hidden md:landscape:inline lg:inline">Impor Excel / CSV</span>
              </button>
              <button
                type="button"
                aria-label="Tambah tamu baru"
                className="btn-primary !min-h-[44px] shrink-0 whitespace-nowrap !px-3.5 text-xs sm:text-sm md:landscape:!px-4 lg:!px-4"
                onClick={() => {
                  setImporting(false)
                  setEditing('new')
                }}
              >
                <Plus size={17} aria-hidden />
                <span className="md:landscape:hidden lg:hidden">Tambah</span>
                <span className="hidden md:landscape:inline lg:inline">Tambah tamu</span>
              </button>
            </>
          )}
        </div>
      </div>

      {/* Bilah Pencarian & Filter */}
      <div className="card space-y-2.5 p-3.5">
        {activeArea && (
          <div className="flex flex-wrap items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => setAreaFilter(null)}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-full bg-primary-bg px-3 text-xs font-bold text-primary-text"
            >
              <MapPin size={14} aria-hidden /> Area: {activeArea.label}
              <X size={14} aria-hidden />
            </button>
          </div>
        )}

        <div className="flex items-center gap-2 lg:hidden">
          <SearchBar
            compact
            className="min-w-0 flex-1"
            value={query}
            onChange={setQuery}
            placeholder="Cari nama tamu, meja, kursi, kategori, atau catatan…"
          />
          <button
            type="button"
            onClick={() => setFiltersOpen((o) => !o)}
            aria-expanded={filtersOpen}
            aria-label="Filter tamu"
            className={`btn-soft relative !min-h-[42px] shrink-0 !px-3.5 text-xs font-bold ${
              activeFilterCount > 0 ? '!border-primary-solid/45 !bg-primary-bg/50 !text-primary-text' : ''
            }`}
          >
            <ListFilter size={16} aria-hidden /> Filter
            {activeFilterCount > 0 && (
              <span className="absolute -right-1 -top-1 flex h-5 min-w-[1.25rem] items-center justify-center rounded-full bg-primary-text px-1 text-[10px] font-bold tabular-nums text-white">
                {activeFilterCount}
              </span>
            )}
          </button>
        </div>
        {filtersOpen && (
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 md:landscape:grid-cols-5 lg:hidden">
            <SelectDropdown
              value={tierFilter}
              onChange={setTierFilter}
              ariaLabel="Filter tipe tamu"
              compact
              singleLine
              className="min-w-0"
              options={tierFilterOptions}
            />
            <SelectDropdown
              value={categoryTab}
              onChange={setCategoryTab}
              ariaLabel="Filter kategori tamu"
              compact
              singleLine
              className="min-w-0"
              options={categoryFilterOptions}
            />
            <SelectDropdown<AttendanceFilter>
              value={attendanceFilter}
              onChange={setAttendanceFilter}
              ariaLabel="Filter kehadiran"
              compact
              singleLine
              className="min-w-0"
              options={attendanceFilterOptions}
            />
            <SelectDropdown<SeatFilter>
              value={seatFilter}
              onChange={setSeatFilter}
              ariaLabel="Filter tempat duduk"
              compact
              singleLine
              className="min-w-0"
              options={seatFilterOptions}
            />
            <SelectDropdown<WaStatusFilter>
              value={waFilter}
              onChange={setWaFilter}
              ariaLabel="Filter status WhatsApp"
              compact
              singleLine
              className="col-span-2 min-w-0 sm:col-span-1"
              options={waFilterOptions}
            />
          </div>
        )}

        <div className="hidden flex-wrap items-center gap-2 lg:flex xl:flex-nowrap">
          <SearchBar
            compact
            className="min-w-[13rem] flex-1 xl:flex-[1.1]"
            value={query}
            onChange={setQuery}
            placeholder="Cari nama tamu, meja, kursi, kategori, atau catatan…"
          />
          <div className="grid w-full grid-cols-5 gap-2 xl:w-auto xl:min-w-0 xl:flex-[3.1]">
            <SelectDropdown
              value={tierFilter}
              onChange={setTierFilter}
              ariaLabel="Filter tipe tamu"
              compact
              singleLine
              className="min-w-0"
              options={tierFilterOptions}
            />
            <SelectDropdown
              value={categoryTab}
              onChange={setCategoryTab}
              ariaLabel="Filter kategori tamu"
              compact
              singleLine
              className="min-w-0"
              options={categoryFilterOptions}
            />
            <SelectDropdown<AttendanceFilter>
              value={attendanceFilter}
              onChange={setAttendanceFilter}
              ariaLabel="Filter kehadiran"
              compact
              singleLine
              className="min-w-0"
              options={attendanceFilterOptions}
            />
            <SelectDropdown<SeatFilter>
              value={seatFilter}
              onChange={setSeatFilter}
              ariaLabel="Filter tempat duduk"
              compact
              singleLine
              className="min-w-0"
              options={seatFilterOptions}
            />
            <SelectDropdown<WaStatusFilter>
              value={waFilter}
              onChange={setWaFilter}
              ariaLabel="Filter status WhatsApp"
              compact
              singleLine
              className="min-w-0"
              options={waFilterOptions}
            />
          </div>
        </div>
      </div>

      <div className="grid min-h-0 flex-1 grid-cols-1 gap-3">
        <div className="min-h-0 overflow-y-auto pb-2 [overscroll-behavior:contain]">
          {list.length > 0 && (
            <div className="card divide-y divide-line overflow-hidden">
              {list.map((g) => {
                const isTidakHadir = g.attendanceStatus === 'tidak_hadir'
                const arrived = isTidakHadir ? 0 : (stats.arrivedByGuest.get(g.id) ?? 0)
                const isArrived = !isTidakHadir && (arrived > 0 || g.attendanceStatus === 'hadir')
                const latestArrival = !isTidakHadir ? latestArrivalByGuest.get(g.id) : undefined
                const arrivedAt = arrived > 0 ? latestArrival?.arrivedAt : undefined
                const tName = g.tableId ? tableNameById.get(g.tableId) : undefined
                const myChairs = chairsByGuest.get(g.id) ?? []
                const tableNames = Array.from(
                  new Set([
                    ...(tName ? [tName] : []),
                    ...myChairs.map((c) => (c.tableId ? tableNameById.get(c.tableId) : undefined)).filter((n): n is string => Boolean(n)),
                  ]),
                )
                const looseLabels = myChairs.filter((c) => !c.tableId).map((c) => c.label)
                const seatedState = getGuestSeatedSummary(g)
                const primaryTableName = tableNames[0]
                const roomId = hasMultiRoom ? getGuestRoomId(g) : null
                const roomLabel = roomId ? roomNameById.get(roomId) : undefined
                const canTrackSeat = canSeatedTracking && seatedTrackingEnabled && myChairs.length > 0 && isArrived
                const activeConfirm = confirmAction?.guestId === g.id ? confirmAction.type : null
                const remainingToArrive = Math.max(1, g.peopleInvited - arrived)
                const showActionBar =
                  (isTidakHadir && canMarkTidakHadir) ||
                  (!isTidakHadir && canCheckIn) ||
                  (canMarkTidakHadir && !isTidakHadir) ||
                  canTrackSeat ||
                  canEditGuests
                const rowStatus: AttendanceStatus = isTidakHadir
                  ? 'tidak_hadir'
                  : arrived > 0
                    ? 'hadir'
                    : 'belum_hadir'
                const waSent = isWaInviteSent(g)
                const waLinkInfo =
                  canEditGuests && g.inviteToken
                    ? (() => {
                        const waMessage = renderWaInviteMessage(
                          waInviteTemplate,
                          {
                            title: g.title,
                            name: g.name,
                            inviteToken: g.inviteToken,
                            tableName: primaryTableName ?? null,
                          },
                          { name: eventDisplayName, slug: eventVanitySlug },
                        )
                        const waLink = buildWhatsAppInviteUrl(g.phoneWa, waMessage)
                        const hasValidWa = Boolean(waLink.phone)
                        const waLabel = hasValidWa
                          ? waSent
                            ? 'Kirim via WhatsApp (terkirim)'
                            : 'Kirim via WhatsApp'
                          : waSent
                            ? 'Kirim via WhatsApp — pilih kontak (terkirim)'
                            : 'Kirim via WhatsApp (pilih kontak di WhatsApp)'
                        return { url: waLink.url, hasValidWa, waLabel }
                      })()
                    : null

                const renderConfirmBanner = (compactDesktop: boolean) => {
                  if (!activeConfirm) return null
                  return (
                    <div
                      className={`flex w-full flex-wrap items-center justify-between gap-2 rounded-xl border px-3 ${
                        compactDesktop ? 'py-1.5' : 'py-2'
                      } ${
                        activeConfirm === 'hadir'
                          ? 'border-primary-solid/50 bg-primary-bg/40 text-primary-text'
                          : activeConfirm === 'tidak_hadir'
                            ? 'border-absent-text/45 bg-absent-bg/50 text-absent-text'
                            : activeConfirm === 'hapus'
                              ? 'border-warn-text/45 bg-warn-bg text-warn-text'
                              : 'border-line bg-subtle text-ink'
                      }`}
                      role="alert"
                    >
                      <span className="text-xs font-bold">
                        {activeConfirm === 'hadir'
                          ? `Tandai ${fullName(g)} hadir (${remainingToArrive} org)?`
                          : activeConfirm === 'tidak_hadir'
                            ? `Tandai ${fullName(g)} tidak hadir?`
                            : activeConfirm === 'batal_hadir'
                              ? `Batalkan kehadiran ${fullName(g)}?`
                              : `Hapus tamu ${fullName(g)}?`}
                      </span>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <button
                          type="button"
                          className={`${
                            compactDesktop ? 'h-8 min-h-[32px]' : 'min-h-[40px]'
                          } rounded-lg px-3 text-xs font-bold text-white transition-[filter,transform] duration-150 hover:brightness-95 active:scale-[0.97] ${
                            activeConfirm === 'hapus'
                              ? 'bg-warn-text'
                              : activeConfirm === 'tidak_hadir'
                                ? 'bg-absent-text'
                                : 'bg-primary-text'
                          }`}
                          onClick={async () => {
                            setConfirmAction(null)
                            if (activeConfirm === 'hadir') {
                              // Satu ketukan konfirmasi = satu catatan kedatangan.
                              await tapGuard.once(`checkin:${g.id}`, async () => {
                                const res = await checkIn({ guests, arrivals }, g.id, remainingToArrive)
                                flashNotice(res.message)
                              })
                            } else if (activeConfirm === 'tidak_hadir') {
                              const res = await setGuestAttendance(g.id, 'tidak_hadir')
                              flashNotice(res.message)
                            } else if (activeConfirm === 'batal_hadir' && latestArrival) {
                              const res = await undoCheckIn(latestArrival.id)
                              flashNotice(res.message)
                            } else if (activeConfirm === 'hapus') {
                              if (editing !== 'new' && editing?.id === g.id) setEditing(null)
                              const res = await deleteGuest(g.id)
                              flashNotice(res.ok ? `Tamu ${g.name} dihapus` : res.message)
                            }
                          }}
                        >
                          {activeConfirm === 'hadir'
                            ? 'Ya, Hadir'
                            : activeConfirm === 'tidak_hadir'
                              ? 'Ya, Tidak Hadir'
                              : activeConfirm === 'batal_hadir'
                                ? 'Ya, Batalkan'
                                : 'Ya, Hapus'}
                        </button>
                        <button
                          type="button"
                          className={`${
                            compactDesktop ? 'h-8 min-h-[32px]' : 'min-h-[40px]'
                          } rounded-lg border border-line bg-surface px-3 text-xs font-bold text-ink transition-colors hover:bg-subtle`}
                          onClick={() => setConfirmAction(null)}
                        >
                          Batal
                        </button>
                      </div>
                    </div>
                  )
                }

                const renderUtilityIcons = (iconBtnSize: string, iconSize: number) => (
                  <div className="flex shrink-0 items-center justify-end gap-0.5 sm:gap-1">
                    {canEditGuests && g.inviteToken && (
                      <button
                        type="button"
                        className={`inline-flex ${iconBtnSize} items-center justify-center rounded-lg border transition-[background-color,border-color,color,transform] duration-150 active:scale-[0.96] ${
                          copiedGuestId === g.id
                            ? 'border-primary-solid/40 bg-primary-bg text-primary-text'
                            : 'border-transparent bg-transparent text-mute hover:border-line hover:bg-subtle hover:text-ink'
                        }`}
                        aria-label="Salin link kartu QR"
                        title={copiedGuestId === g.id ? 'Link tersalin' : 'Salin link kartu QR'}
                        onClick={() => void copyInviteLink(g)}
                      >
                        {copiedGuestId === g.id ? (
                          <Check size={iconSize} className="text-primary-text" aria-hidden />
                        ) : (
                          <Link2 size={iconSize} aria-hidden />
                        )}
                      </button>
                    )}
                    {waLinkInfo && (
                      <a
                        href={waLinkInfo.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className={`relative inline-flex ${iconBtnSize} items-center justify-center rounded-lg border transition-[background-color,border-color,color,transform] duration-150 active:scale-[0.96] ${
                          waLinkInfo.hasValidWa
                            ? 'border-[#25D366]/35 bg-[#25D366]/10 text-[#1DA851] hover:bg-[#25D366]/18'
                            : 'border-transparent bg-transparent text-[#1DA851] hover:border-[#25D366]/35 hover:bg-[#25D366]/10'
                        }`}
                        aria-label={waLinkInfo.waLabel}
                        title={waLinkInfo.waLabel}
                        onClick={() => handleWhatsAppInviteClick(g, waLinkInfo.hasValidWa)}
                      >
                        <WhatsAppIcon size={iconSize + 1} />
                        {waSent && (
                          <span
                            aria-hidden
                            className="absolute right-0.5 top-0.5 h-2 w-2 rounded-full border border-surface bg-[#25D366]"
                          />
                        )}
                      </a>
                    )}
                    {canEditGuests && g.inviteToken && (
                      <button
                        type="button"
                        className={`inline-flex ${iconBtnSize} items-center justify-center rounded-lg border border-transparent bg-transparent text-mute transition-[background-color,border-color,color,transform] duration-150 hover:border-line hover:bg-subtle hover:text-ink active:scale-[0.96]`}
                        aria-label={`Cetak kartu QR (${printPresetLabel})`}
                        title={`Cetak kartu QR (${printPresetLabel} · atur ukuran di Panel Admin)`}
                        onClick={() => void quickPrintGuestQr(g, primaryTableName)}
                      >
                        <Printer size={iconSize} aria-hidden />
                      </button>
                    )}
                    {canEditGuests && g.inviteToken && (
                      <button
                        type="button"
                        className={`inline-flex ${iconBtnSize} items-center justify-center rounded-lg border border-transparent bg-transparent text-mute transition-[background-color,border-color,color,transform] duration-150 hover:border-line hover:bg-subtle hover:text-ink active:scale-[0.96]`}
                        aria-label="Unduh kartu QR"
                        title="Unduh kartu QR (PNG)"
                        onClick={() => void downloadGuestQr(g, primaryTableName)}
                      >
                        <Download size={iconSize} aria-hidden />
                      </button>
                    )}
                    {canEditGuests && (
                      <button
                        type="button"
                        onClick={() => {
                          setImporting(false)
                          setEditing(g)
                        }}
                        className={`inline-flex ${iconBtnSize} items-center justify-center rounded-lg border border-transparent bg-transparent text-mute transition-[background-color,border-color,color,transform] duration-150 hover:border-line hover:bg-subtle hover:text-ink active:scale-[0.96]`}
                        aria-label="Ubah tamu"
                        title="Ubah"
                      >
                        <Pencil size={iconSize} aria-hidden />
                      </button>
                    )}
                    {canEditGuests && canSeatedTracking && (
                      <button
                        type="button"
                        onClick={() => setConfirmAction({ guestId: g.id, type: 'hapus' })}
                        className={`inline-flex ${iconBtnSize} items-center justify-center rounded-lg border border-transparent bg-transparent text-mute transition-[background-color,border-color,color,transform] duration-150 hover:border-warn-text/30 hover:bg-warn-bg hover:text-warn-text active:scale-[0.96]`}
                        aria-label="Hapus tamu"
                        title="Hapus"
                      >
                        <Trash2 size={iconSize} aria-hidden />
                      </button>
                    )}
                  </div>
                )

                return (
                  <div
                    key={g.id}
                    className={`cv-row relative px-4 py-3 transition-colors lg:py-2.5 ${
                      isTidakHadir
                        ? 'bg-absent-bg/20'
                        : activeConfirm
                          ? 'bg-primary-bg/15'
                          : 'bg-surface hover:bg-subtle/35'
                    }`}
                  >
                    {isTidakHadir ? (
                      <span aria-hidden className="absolute inset-y-0 left-0 w-[3px] bg-absent-solid" />
                    ) : activeConfirm ? (
                      <span aria-hidden className="absolute inset-y-0 left-0 w-[3px] bg-primary-solid" />
                    ) : null}

                    {/* ================= DESKTOP (lg+): 1-Pita Rapat 3-Zona (~64px) ================= */}
                    <div className="hidden lg:block">
                      {activeConfirm ? (
                        renderConfirmBanner(true)
                      ) : (
                        <div className="flex items-center gap-2.5 xl:gap-4">
                          {/* Zona 1: Identitas (Nama + Pihak di baris 1, Tipe + Kursi di baris 2) */}
                          <div className="min-w-0 flex-1">
                            <div
                              className="flex min-w-0 items-center gap-1.5"
                              title={`${fullName(g)}${g.category ? ` · ${g.category}` : ''}`}
                            >
                              {canEditGuests ? (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setImporting(false)
                                    setEditing(g)
                                  }}
                                  className="min-w-0 truncate text-left text-[14.5px] font-semibold leading-snug text-ink transition-colors hover:text-primary-text"
                                >
                                  {fullName(g)}
                                </button>
                              ) : (
                                <span className="min-w-0 truncate text-[14.5px] font-semibold leading-snug text-ink">
                                  {fullName(g)}
                                </span>
                              )}
                              {g.category ? (
                                <>
                                  <span aria-hidden className="shrink-0 text-xs text-mute/50">
                                    ·
                                  </span>
                                  <CategoryBadge
                                    className="shrink-0"
                                    name={g.category}
                                    color={g.categoryColor}
                                    vip={Boolean(g.isVip && !g.tierIsPriority)}
                                  />
                                </>
                              ) : null}
                            </div>

                            <div className="mt-1 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
                              <TamuGuestMeta
                                compact
                                g={g}
                                arrivedCount={arrived}
                                tableName={primaryTableName}
                                looseLabels={looseLabels}
                                roomLabel={roomLabel ?? null}
                                showRoom={hasMultiRoom}
                                onJumpToSeat={onJumpToSeat}
                              />
                              {g.rsvpStatus === 'attending' && (
                                <span className="rounded-full bg-primary-bg px-1.5 py-px text-[10px] font-bold text-primary-text">
                                  RSVP Hadir{g.rsvpPax != null ? ` (${g.rsvpPax})` : ''}
                                </span>
                              )}
                              {g.rsvpStatus === 'declined' && (
                                <span className="rounded-full bg-absent-bg px-1.5 py-px text-[10px] font-bold text-absent-text">
                                  Berhalangan
                                </span>
                              )}
                              {!isTidakHadir && g.isWalkIn && (
                                <MetaText className="text-[10.5px] font-medium text-mute/80">
                                  Walk-in
                                </MetaText>
                              )}
                            </div>
                          </div>

                          {/* Zona 2: Aksi Check-In & Duduk 1-Ketuk (tinggi ringkas h-8) */}
                          {(isTidakHadir
                            ? canMarkTidakHadir
                            : canCheckIn || canMarkTidakHadir || canTrackSeat) && (
                            <div className="flex shrink-0 items-center gap-1.5">
                              {isTidakHadir ? (
                                canMarkTidakHadir && (
                                  <button
                                    type="button"
                                    className="btn-soft h-8 !min-h-[32px] !rounded-lg !px-2.5 text-xs font-bold"
                                    onClick={async () => {
                                      const res = await setGuestAttendance(g.id, 'belum_hadir')
                                      flashNotice(res.message)
                                    }}
                                  >
                                    <RotateCcw size={13} aria-hidden />
                                    <span>Pulihkan</span>
                                  </button>
                                )
                              ) : isArrived ? (
                                <>
                                  {canCheckIn && latestArrival && (
                                    <button
                                      type="button"
                                      onClick={() => setConfirmAction({ guestId: g.id, type: 'batal_hadir' })}
                                      className="btn-soft h-8 !min-h-[32px] !rounded-lg !px-2.5 text-xs font-bold"
                                    >
                                      <Undo2 size={13} aria-hidden />
                                      <span>Batal Hadir</span>
                                    </button>
                                  )}
                                  {canCheckIn && arrived < g.peopleInvited && (
                                    <button
                                      type="button"
                                      className="btn-primary h-8 !min-h-[32px] !rounded-lg !px-2.5 text-xs font-bold"
                                      onClick={() => setConfirmAction({ guestId: g.id, type: 'hadir' })}
                                    >
                                      <Check size={13} aria-hidden />
                                      <span>Hadir (+{remainingToArrive})</span>
                                    </button>
                                  )}
                                </>
                              ) : (
                                canCheckIn && (
                                  <button
                                    type="button"
                                    className="btn-primary h-8 !min-h-[32px] !rounded-lg !px-3 text-xs font-bold"
                                    onClick={() => setConfirmAction({ guestId: g.id, type: 'hadir' })}
                                  >
                                    <Check size={13} aria-hidden />
                                    <span>Tandai Hadir</span>
                                  </button>
                                )
                              )}
                              {canMarkTidakHadir && !isTidakHadir && (
                                <button
                                  type="button"
                                  onClick={() => setConfirmAction({ guestId: g.id, type: 'tidak_hadir' })}
                                  className="btn-absent h-8 !min-h-[32px] !rounded-lg !px-2.5 text-xs font-bold"
                                >
                                  <UserX size={13} aria-hidden />
                                  <span>Tidak Hadir</span>
                                </button>
                              )}
                              {canTrackSeat && (
                                <SeatedToggle
                                  size="xs"
                                  state={seatedState}
                                  ariaLabel={`Status duduk ${fullName(g)}`}
                                  onChange={(next) => void setAllGuestChairsSeated(g, next)}
                                />
                              )}
                            </div>
                          )}

                          {/* Zona 3: Klaster Status + Pemisah Vertikal Tipis + Aksi Ikon */}
                          <div className="flex shrink-0 items-center gap-2.5">
                            <div className="flex shrink-0 items-center gap-1.5">
                              {waSent && (
                                <span
                                  className="inline-flex items-center gap-1 rounded-full border border-line bg-subtle px-2 py-0.5 text-[10.5px] font-bold text-primary-text"
                                  title={
                                    g.waSentAt
                                      ? `Undangan WA dikirim ${relativeTime(g.waSentAt)}`
                                      : 'Undangan WA telah dikirim'
                                  }
                                >
                                  <Check size={10} aria-hidden />
                                  <span className="hidden xl:inline">Terkirim WA</span>
                                  <span className="xl:hidden">WA</span>
                                </span>
                              )}
                              <AttendanceBadge
                                status={rowStatus}
                                arrived={arrived}
                                invited={g.peopleInvited}
                                compact
                                className="!px-2 !py-0.5 text-[11px]"
                              />
                              {!isTidakHadir && (
                                <PaxCountBadge
                                  arrived={arrived}
                                  invited={g.peopleInvited}
                                  className="!px-2 !py-0.5 text-[11px]"
                                />
                              )}
                              {rowStatus === 'hadir' && arrivedAt && (
                                <span className="whitespace-nowrap text-[11px] font-normal tabular-nums text-mute/80">
                                  {relativeTime(arrivedAt)}
                                </span>
                              )}
                            </div>

                            {canEditGuests && (
                              <>
                                <span aria-hidden className="h-5 w-px shrink-0 bg-line" />
                                {renderUtilityIcons('h-7 w-7 xl:h-8 xl:w-8', 15)}
                              </>
                            )}
                          </div>
                        </div>
                      )}
                    </div>

                    {/* ================= TABLET & MOBILE (< lg): Kartu 2-Baris Ramah Sentuhan ================= */}
                    <div className="lg:hidden">
                      <div className="flex items-start gap-2 sm:gap-2.5">
                        <div className="min-w-0 flex-1 overflow-hidden">
                          <p
                            className="min-w-0 truncate text-[15px] font-semibold leading-snug md:text-base"
                            title={`${fullName(g)}${g.category ? ` · ${g.category}` : ''}`}
                          >
                            {canEditGuests ? (
                              <button
                                type="button"
                                onClick={() => {
                                  setImporting(false)
                                  setEditing(g)
                                }}
                                className="max-w-full truncate text-left align-middle transition-colors hover:text-primary-text"
                              >
                                {fullName(g)}
                              </button>
                            ) : (
                              <span className="align-middle">{fullName(g)}</span>
                            )}
                            {g.category ? (
                              <CategoryBadge
                                className="ml-2 shrink-0 align-middle !inline-flex"
                                name={g.category}
                                color={g.categoryColor}
                                vip={Boolean(g.isVip && !g.tierIsPriority)}
                              />
                            ) : null}
                          </p>
                          <TamuGuestMeta
                            g={g}
                            arrivedCount={arrived}
                            tableName={primaryTableName}
                            looseLabels={looseLabels}
                            roomLabel={roomLabel ?? null}
                            showRoom={hasMultiRoom}
                            onJumpToSeat={onJumpToSeat}
                          />
                        </div>
                        <TamuGuestStatusColumn g={g} arrived={arrived} arrivedAt={arrivedAt} />
                      </div>

                      {/* Baris 2 (Aksi Langsung): dropdown status duduk/hadir di kiri, tombol berlabel di kanan, konfirmasi anti-salah-ketuk */}
                      {showActionBar && (
                        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-line/60 pt-2.5">
                          {activeConfirm ? (
                            renderConfirmBanner(false)
                          ) : (
                            <>
                              <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
                                {isTidakHadir ? (
                                  canMarkTidakHadir && (
                                    <button
                                      type="button"
                                      className="btn-soft !min-h-[44px] !px-3.5 text-xs"
                                      onClick={async () => {
                                        const res = await setGuestAttendance(g.id, 'belum_hadir')
                                        flashNotice(res.message)
                                      }}
                                    >
                                      <RotateCcw size={15} aria-hidden /> Pulihkan
                                    </button>
                                  )
                                ) : isArrived ? (
                                  <>
                                    {canCheckIn && latestArrival && (
                                      <button
                                        type="button"
                                        onClick={() => setConfirmAction({ guestId: g.id, type: 'batal_hadir' })}
                                        className="btn-soft !min-h-[44px] !px-3.5 text-xs"
                                      >
                                        <Undo2 size={15} aria-hidden /> Batal Hadir
                                      </button>
                                    )}
                                    {canCheckIn && arrived < g.peopleInvited && (
                                      <button
                                        type="button"
                                        className="btn-primary !min-h-[44px] !px-3 text-xs"
                                        onClick={() => setConfirmAction({ guestId: g.id, type: 'hadir' })}
                                      >
                                        <Check size={15} aria-hidden /> Tandai Hadir (+{remainingToArrive})
                                      </button>
                                    )}
                                  </>
                                ) : (
                                  canCheckIn && (
                                    <button
                                      type="button"
                                      className="btn-primary !min-h-[44px] !px-3.5 text-xs"
                                      onClick={() => setConfirmAction({ guestId: g.id, type: 'hadir' })}
                                    >
                                      <Check size={15} aria-hidden /> Tandai Hadir
                                    </button>
                                  )
                                )}
                                {canMarkTidakHadir && !isTidakHadir && (
                                  <button
                                    type="button"
                                    onClick={() => setConfirmAction({ guestId: g.id, type: 'tidak_hadir' })}
                                    className="btn-absent !min-h-[44px] !px-3 text-xs"
                                  >
                                    <UserX size={15} aria-hidden /> Tidak Hadir
                                  </button>
                                )}
                                {canTrackSeat && (
                                  <SeatedToggle
                                    state={seatedState}
                                    ariaLabel={`Status duduk ${fullName(g)}`}
                                    onChange={(next) => void setAllGuestChairsSeated(g, next)}
                                  />
                                )}
                              </div>
                              <div className="ml-auto shrink-0">
                                {renderUtilityIcons('h-9 w-9', 16)}
                              </div>
                            </>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                )
              })}
            </div>
          )}

          {list.length === 0 && (
            <EmptyState
              title={guests.length ? 'Tidak ada tamu yang cocok' : 'Belum ada tamu'}
              hint={
                guests.length
                  ? 'Coba ubah kata kunci pencarian atau filter di atas.'
                  : canEditGuests
                    ? 'Ketuk Tambah Tamu atau Impor CSV untuk memulai.'
                    : 'Daftar tamu akan muncul setelah ditambahkan oleh Meja Registrasi atau Admin.'
              }
            >
              {guests.length > 0 && (activeFilterCount > 0 || query.trim().length > 0) && (
                <button
                  type="button"
                  onClick={resetAllFilters}
                  className="btn-soft !min-h-[44px] !px-4 text-sm font-bold"
                >
                  <RotateCcw size={15} aria-hidden /> Reset Filter
                </button>
              )}
            </EmptyState>
          )}
        </div>

        {canEditGuests && editing !== null && (
          <GuestForm
            key={editing === 'new' ? 'new' : editing.id}
            guest={editing === 'new' ? undefined : editing}
            onClose={() => setEditing(null)}
            onSaved={flashNotice}
          />
        )}
        {canEditGuests && importing && (
          <Suspense fallback={null}>
            <CsvImportModal onClose={() => setImporting(false)} onImported={flashNotice} />
          </Suspense>
        )}

      </div>
    </div>
  )
}

/** Baris meta tamu — kejujuran warna operasional: `Kosong` hanya merah saat tamu sudah Hadir. */
function TamuGuestMeta({
  g,
  arrivedCount,
  tableName,
  looseLabels,
  roomLabel,
  showRoom,
  compact = false,
  onJumpToSeat,
}: {
  g: Guest
  arrivedCount: number
  tableName?: string
  looseLabels: string[]
  roomLabel: string | null
  showRoom: boolean
  compact?: boolean
  onJumpToSeat?: (guest: Guest) => void
}) {
  const hasSeat = Boolean(tableName) || looseLabels.length > 0
  const seatTone = resolveSeatAlertTone({
    hasSeat,
    attendanceStatus: g.attendanceStatus,
    arrivedCount,
  })

  const seatContent = (
    <span className="inline-flex min-w-0 max-w-full items-center gap-1.5">
      {tableName ? (
        <TableBadge name={tableName} />
      ) : looseLabels.length > 0 ? (
        <span className="inline-flex max-w-[12rem] shrink-0 items-center gap-1 whitespace-nowrap text-xs font-semibold text-ink">
          <SeatIcon size={13} className="shrink-0 text-mute" aria-hidden />
          <span className="truncate">{looseLabels.join(', ')}</span>
        </span>
      ) : (
        <span
          className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap text-xs font-semibold ${
            seatTone === 'warning' ? 'text-absent-text' : 'text-mute'
          }`}
        >
          <SeatIcon size={13} className="shrink-0" aria-hidden />
          Kosong
        </span>
      )}
      {showRoom && roomLabel ? (
        <span className="shrink-0 text-[11px] font-semibold text-mute">{roomLabel}</span>
      ) : null}
    </span>
  )

  return (
    <div className={`${compact ? '' : 'mt-0.5'} flex flex-wrap items-center gap-x-2 gap-y-0.5`}>
      {g.tier ? (
        <TierBadge
          name={g.tier}
          color={g.tierColor}
          priority={g.tierIsPriority}
          className={compact ? '!px-2 !py-0 text-[11px]' : ''}
        />
      ) : null}
      {onJumpToSeat ? (
        <button
          type="button"
          onClick={() => onJumpToSeat(g)}
          title={`Lihat kursi ${fullName(g)} di Denah`}
          className="inline-flex min-w-0 max-w-full items-center gap-0.5 rounded-md text-left transition-colors hover:text-primary-text"
        >
          {seatContent}
          <ArrowUpRight size={12} className="shrink-0 text-mute" aria-hidden />
        </button>
      ) : (
        seatContent
      )}
    </div>
  )
}

function TamuGuestStatusColumn({
  g,
  arrived,
  arrivedAt,
}: {
  g: Guest
  arrived: number
  arrivedAt?: string
}) {
  const isAbsent = g.attendanceStatus === 'tidak_hadir'
  const status: AttendanceStatus = isAbsent ? 'tidak_hadir' : arrived > 0 ? 'hadir' : 'belum_hadir'
  return (
    <div className="flex shrink-0 flex-col items-end gap-1 pl-1">
      <div className="flex flex-wrap items-center justify-end gap-1.5">
        {status === 'hadir' && arrivedAt && (
          <span className="text-[10px] font-normal tabular-nums text-mute/75">{relativeTime(arrivedAt)}</span>
        )}
        {isWaInviteSent(g) && (
          <span
            className="inline-flex items-center gap-1 rounded-full border border-line bg-subtle px-2 py-0.5 text-[10px] font-bold text-primary-text"
            title={
              g.waSentAt
                ? `Undangan WA dikirim ${relativeTime(g.waSentAt)}`
                : 'Undangan WA telah dikirim'
            }
          >
            <Check size={10} aria-hidden /> Terkirim WA
          </span>
        )}
        {g.rsvpStatus === 'attending' && (
          <span className="rounded-full bg-primary-bg px-2 py-0.5 text-[10px] font-bold text-primary-text">
            RSVP Hadir{g.rsvpPax != null ? ` (${g.rsvpPax})` : ''}
          </span>
        )}
        {g.rsvpStatus === 'declined' && (
          <span className="rounded-full bg-absent-bg px-2 py-0.5 text-[10px] font-bold text-absent-text">
            Berhalangan
          </span>
        )}
        <AttendanceBadge status={status} arrived={arrived} invited={g.peopleInvited} compact />
      </div>
      {!isAbsent && (
        <div className="flex items-center gap-2">
          {g.isWalkIn && <MetaText className="text-[10px] font-medium text-mute/80">Walk-in</MetaText>}
          <PaxCountBadge arrived={arrived} invited={g.peopleInvited} />
        </div>
      )}
    </div>
  )
}

export type { AttendanceStatus }

function WhatsAppIcon({ size = 18 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M12.03 2C6.51 2 2.04 6.47 2.04 12c0 1.77.46 3.5 1.34 5.02L2 22l5.12-1.34A9.96 9.96 0 0 0 12.03 22C17.55 22 22 17.53 22 12S17.55 2 12.03 2Zm0 18.23c-1.5 0-2.97-.4-4.26-1.17l-.31-.18-3.04.8.81-2.96-.2-.31a8.18 8.18 0 0 1-1.26-4.41c0-4.53 3.69-8.22 8.26-8.22 2.2 0 4.27.86 5.83 2.42a8.18 8.18 0 0 1 2.41 5.8c0 4.54-3.68 8.23-8.24 8.23Zm4.52-6.16c-.25-.12-1.47-.72-1.69-.81-.23-.08-.39-.12-.56.13-.17.25-.64.8-.79.97-.14.17-.29.19-.54.06-.25-.12-1.05-.39-2-1.24-.74-.66-1.24-1.47-1.38-1.72-.14-.25-.02-.38.11-.5.11-.11.25-.29.37-.43.12-.15.17-.25.25-.41.08-.17.04-.31-.02-.44-.06-.12-.56-1.34-.77-1.84-.2-.48-.41-.42-.56-.43h-.48c-.17 0-.44.06-.67.31-.23.25-.87.85-.87 2.07s.89 2.4 1.02 2.57c.12.17 1.76 2.68 4.26 3.76.6.26 1.06.41 1.42.53.6.19 1.14.16 1.57.1.48-.07 1.47-.6 1.67-1.18.21-.58.21-1.08.15-1.18-.06-.1-.23-.16-.48-.29Z" />
    </svg>
  )
}
