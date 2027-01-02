import {
  lazy,
  Suspense,
  useDeferredValue,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import {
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
  X,
} from 'lucide-react'
import { createPortal } from 'react-dom'
import {
  checkIn,
  deleteGuest,
  setGuestAttendance,
  undoCheckIn,
  markWaSent,
  unmarkWaSent,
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
} from '../data/repository'
import { useTapGuard } from '../lib/useTapGuard'
import { getChairSlots } from '../data/geometry'
import { useCan } from '../lib/permissions'
import { useEventSnapshot } from '../data/hooks'
import {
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
import {
  confirmPendingWa,
  dismissPendingWa,
  handleManualWaClickTransition,
  reconcilePendingWa,
  type PendingWaConfirm,
} from '../lib/waManualConfirm'
import { formatDate, relativeTime } from '../lib/format'
import {
  getQrPrintPreset,
  printQrCard,
  QR_PRINT_PRESETS,
  subscribeQrPrintPreset,
  type QrPrintPreset,
} from '../lib/qrPrint'
import { AttendanceBadge, MetaText, PaxCountBadge, TierBadge } from '../components/badges'
import { SeatIcon } from '../icons'
import {
  EmptyState,
  SearchBar,
  SelectDropdown,
  TableBadge,
  useToast,
} from '../components/ui'
import GuestForm from '../components/GuestForm'
import WaReturnConfirmBar from '../components/WaReturnConfirmBar'
import { getTamuRowMoreActions, TAMU_ROW_MORE_LABELS, type TamuRowMoreActionId } from '../lib/tamuRowMore'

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
  const { snapshot } = useEventSnapshot()

  const canEditGuests = useCan('edit_guests')
  const canCheckIn = useCan('checkin_guest')
  const canMarkTidakHadir = useCan('mark_tidak_hadir')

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
  const [pendingWaConfirm, setPendingWaConfirm] = useState<PendingWaConfirm | null>(null)
  const [waConfirmBusy, setWaConfirmBusy] = useState(false)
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
      eventSlug: eventVanitySlug,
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
      eventSlug: eventVanitySlug,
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

  useEffect(() => {
    setPendingWaConfirm((prev) => reconcilePendingWa(prev, guests))
  }, [guests])

  const handleWhatsAppInviteClick = (g: Guest, hasPhone: boolean) => {
    setPendingWaConfirm((prev) =>
      handleManualWaClickTransition(prev, {
        id: g.id,
        name: fullName(g),
        waInviteStatus: g.waInviteStatus,
        waSentAt: g.waSentAt,
      }),
    )
    if (!hasPhone) {
      flashNotice(`Membuka WhatsApp untuk ${fullName(g)} — pilih kontak tujuan`)
      return
    }
    if (!invitationActive) {
      flashNotice(`Membuka WhatsApp — pastikan Kartu QR sudah aktif di Pengaturan`)
    }
  }

  const confirmWaSentForGuest = async (guestId: string, guestName: string) => {
    if (waConfirmBusy) return
    setWaConfirmBusy(true)
    const { nextPending, guestIdToMark } = confirmPendingWa(pendingWaConfirm, guestId)
    const res = guestIdToMark ? await markWaSent(guestIdToMark) : { ok: true as const }
    setWaConfirmBusy(false)
    if (res.ok) {
      setPendingWaConfirm(nextPending)
      flashNotice(`Undangan WA ${guestName} ditandai terkirim`)
    } else {
      flashNotice(res.message)
    }
  }

  const undoWaSentForGuest = async (guestId: string, guestName: string) => {
    if (waConfirmBusy) return
    setWaConfirmBusy(true)
    const res = await unmarkWaSent(guestId)
    setWaConfirmBusy(false)
    if (res.ok) {
      setPendingWaConfirm((prev) => dismissPendingWa(prev, guestId))
      flashNotice(`Status WA ${guestName} dibatalkan`)
    } else {
      flashNotice(res.message)
    }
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

  const tapGuard = useTapGuard()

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
  const printPresetShortLabel = useMemo(
    () => QR_PRINT_PRESETS.find((p) => p.id === printPreset)?.shortLabel ?? printPreset,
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
      <TamuHeader
        filteredCount={list.length}
        totalCount={guests.length}
        peopleCount={people}
        canEditGuests={canEditGuests}
        onOpenImport={() => {
          setEditing(null)
          setImporting(true)
        }}
        onOpenNewGuest={() => {
          setImporting(false)
          setEditing('new')
        }}
      />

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
            placeholder="Cari nama tamu..."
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
            placeholder="Cari nama tamu..."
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
            <div className="grid grid-cols-1 gap-2.5 xl:grid-cols-2 xl:gap-3">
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
                    ...myChairs
                      .map((c) => (c.tableId ? tableNameById.get(c.tableId) : undefined))
                      .filter((n): n is string => Boolean(n)),
                  ]),
                )
                const looseLabels = myChairs.filter((c) => !c.tableId).map((c) => c.label)
                const primaryTableName = tableNames[0]
                const roomId = hasMultiRoom ? getGuestRoomId(g) : null
                const roomLabel = roomId ? roomNameById.get(roomId) : undefined
                const activeConfirm = confirmAction?.guestId === g.id ? confirmAction.type : null
                const remainingToArrive = Math.max(1, g.peopleInvited - arrived)
                const showFooterBar =
                  Boolean(activeConfirm) ||
                  (isTidakHadir && canMarkTidakHadir) ||
                  (!isTidakHadir && canCheckIn) ||
                  (canMarkTidakHadir && !isTidakHadir) ||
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
                            sessionScope: g.sessionScope,
                          },
                          { name: eventDisplayName, slug: eventVanitySlug },
                        )
                        const waLink = buildWhatsAppInviteUrl(g.phoneWa, waMessage)
                        const hasValidWa = Boolean(waLink.phone)
                        const waLabel = hasValidWa
                          ? waSent
                            ? 'Kirim WhatsApp (terkirim)'
                            : 'Kirim WhatsApp'
                          : waSent
                            ? 'Kirim WhatsApp — pilih kontak (terkirim)'
                            : 'Kirim WhatsApp (pilih kontak)'
                        return { url: waLink.url, hasValidWa, waLabel }
                      })()
                    : null
                const moreMenuActions = getTamuRowMoreActions({
                  canEditGuests,
                  hasInviteToken: Boolean(g.inviteToken),
                  waInviteStatus: g.waInviteStatus,
                  waSentAt: g.waSentAt,
                })
                const isPendingWaThisGuest = !waSent && pendingWaConfirm?.guestId === g.id

                const ghostTidakHadirClass =
                  'inline-flex h-8 min-h-[32px] shrink-0 items-center rounded-lg px-2.5 text-xs font-medium text-mute transition-[background-color,color,transform] duration-150 hover:bg-absent-bg/45 hover:text-absent-text active:scale-[0.97]'
                const ghostNeutralClass =
                  'inline-flex h-8 min-h-[32px] shrink-0 items-center rounded-lg px-2.5 text-xs font-medium text-mute transition-[background-color,color,transform] duration-150 hover:bg-subtle hover:text-ink active:scale-[0.97]'

                const cardToneClass = activeConfirm
                  ? activeConfirm === 'tidak_hadir'
                    ? 'border-absent-text/45 bg-surface'
                    : activeConfirm === 'hapus'
                      ? 'border-warn-text/45 bg-surface'
                      : 'border-primary-solid/55 bg-surface'
                  : isTidakHadir
                    ? 'border-absent-text/35 bg-absent-bg/25 hover:border-absent-text/50'
                    : 'border-line bg-surface hover:border-[var(--border-hover)]'

                const footerToneClass = isTidakHadir
                  ? 'border-absent-text/15 bg-absent-bg/15'
                  : 'border-line/70 bg-subtle/40'

                return (
                  <article
                    key={g.id}
                    className={`cv-row relative flex flex-col justify-between rounded-xl border shadow-soft transition-[border-color,background-color] duration-150 ${cardToneClass}`}
                  >
                    {isTidakHadir ? (
                      <span
                        aria-hidden
                        className="pointer-events-none absolute inset-y-2 left-0 w-[3px] rounded-r-full bg-absent-solid"
                      />
                    ) : null}

                    {/* Zona Atas: Identitas Kiri | Pil Status Bertumpuk Kanan (selaras Pintu & Meja) */}
                    <div className="flex items-start justify-between gap-3 p-4">
                      <div className="min-w-0 flex-1">
                        {/* Baris 1: Nama Tamu percaya diri + titik warna pihak */}
                        <div
                          className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5"
                          title={`${fullName(g)}${g.category ? ` · ${g.category}` : ''}`}
                        >
                          {canEditGuests ? (
                            <button
                              type="button"
                              onClick={() => {
                                setImporting(false)
                                setEditing(g)
                              }}
                              className="min-w-0 max-w-full truncate rounded text-left text-[15px] font-semibold leading-snug text-ink transition-colors hover:text-primary-text sm:text-base"
                            >
                              {fullName(g)}
                            </button>
                          ) : (
                            <span className="min-w-0 max-w-full truncate text-[15px] font-semibold leading-snug text-ink sm:text-base">
                              {fullName(g)}
                            </span>
                          )}
                          {g.category ? (
                            <span className="inline-flex min-w-0 max-w-[10rem] shrink-0 items-center gap-1.5 text-xs font-medium text-mute">
                              <span
                                aria-hidden
                                className="h-2 w-2 shrink-0 rounded-full ring-1 ring-ink/10"
                                style={{
                                  backgroundColor: g.categoryColor || 'var(--accent-primary-solid)',
                                }}
                              />
                              <span className="truncate">{g.category}</span>
                            </span>
                          ) : null}
                        </div>

                        {/* Baris 2: Tipe + Tautan Kursi/Meja + indikator sunyi ✓ WA */}
                        <div className="mt-1.5 flex flex-wrap items-center gap-2">
                          <TamuGuestMeta
                            g={g}
                            arrivedCount={arrived}
                            tableName={primaryTableName}
                            looseLabels={looseLabels}
                            roomLabel={roomLabel ?? null}
                            showRoom={hasMultiRoom}
                            onJumpToSeat={onJumpToSeat}
                          />
                          {waSent ? (
                            <span
                              className="inline-flex shrink-0 items-center gap-0.5 whitespace-nowrap text-xs font-medium text-primary-text/80"
                              title={
                                g.waSentAt
                                  ? `Undangan WA dikirim ${relativeTime(g.waSentAt)}`
                                  : 'Undangan WA telah dikirim'
                              }
                            >
                              <Check size={12} strokeWidth={2.3} className="shrink-0" aria-hidden />
                              <span>WA</span>
                            </span>
                          ) : isPendingWaThisGuest ? (
                            <button
                              type="button"
                              disabled={waConfirmBusy}
                              onClick={() => void confirmWaSentForGuest(g.id, fullName(g))}
                              title="Ketuk untuk menandai undangan WA sudah terkirim"
                              className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border border-primary-solid/45 bg-primary-bg/70 px-2 py-0.5 text-[11px] font-semibold text-primary-text transition-[background-color,border-color,transform] duration-150 hover:bg-primary-bg active:scale-[0.97] disabled:opacity-50"
                            >
                              <Check size={11} strokeWidth={2.4} aria-hidden />
                              <span>Konfirmasi WA?</span>
                            </button>
                          ) : null}
                          {g.rsvpStatus === 'attending' && (
                            <span className="rounded-full bg-primary-bg px-2 py-px text-[11px] font-semibold text-primary-text">
                              RSVP Hadir{g.rsvpPax != null ? ` (${g.rsvpPax})` : ''}
                            </span>
                          )}
                          {g.rsvpStatus === 'declined' && (
                            <span className="rounded-full bg-absent-bg px-2 py-px text-[11px] font-semibold text-absent-text">
                              Berhalangan
                            </span>
                          )}
                          {!isTidakHadir && g.isWalkIn && (
                            <MetaText className="text-[11px] font-medium text-mute/80">Walk-in</MetaText>
                          )}
                        </div>
                      </div>

                      {/* Kanan: Pil Kehadiran + Pil Jumlah Orang bertumpuk rapi seperti Pintu & Meja */}
                      <div className="flex shrink-0 flex-col items-end">
                        <span title={arrivedAt ? `Hadir ${relativeTime(arrivedAt)}` : undefined}>
                          <AttendanceBadge
                            status={rowStatus}
                            arrived={arrived}
                            invited={g.peopleInvited}
                            compact
                          />
                        </span>
                        {!isTidakHadir && (
                          <div className="mt-1.5">
                            <PaxCountBadge arrived={arrived} invited={g.peopleInvited} />
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Zona Bawah: Strip Aksi Sunyi (atau Konfirmasi Inline) */}
                    {showFooterBar && (
                      <div
                        className={`flex items-center justify-between gap-2 rounded-b-xl border-t px-4 py-2.5 ${footerToneClass}`}
                      >
                        {activeConfirm ? (
                          <div
                            className="flex w-full flex-wrap items-center justify-between gap-2"
                            role="alert"
                          >
                            <span
                              className={`text-xs font-semibold ${
                                activeConfirm === 'tidak_hadir'
                                  ? 'text-absent-text'
                                  : activeConfirm === 'hapus'
                                    ? 'text-warn-text'
                                    : activeConfirm === 'hadir'
                                      ? 'text-primary-text'
                                      : 'text-ink'
                              }`}
                            >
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
                                className={`inline-flex h-8 min-h-[32px] items-center rounded-lg px-3 text-xs font-semibold text-white transition-[filter,transform] duration-150 hover:brightness-95 active:scale-[0.97] ${
                                  activeConfirm === 'hapus'
                                    ? 'bg-warn-text'
                                    : activeConfirm === 'tidak_hadir'
                                      ? 'bg-absent-text'
                                      : 'bg-primary-solid'
                                }`}
                                onClick={async () => {
                                  setConfirmAction(null)
                                  if (activeConfirm === 'hadir') {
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
                                className="inline-flex h-8 min-h-[32px] items-center rounded-lg border border-line bg-surface px-3 text-xs font-semibold text-ink transition-[background-color,transform] duration-150 hover:bg-subtle active:scale-[0.97]"
                                onClick={() => setConfirmAction(null)}
                              >
                                Batal
                              </button>
                            </div>
                          </div>
                        ) : (
                          <>
                            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5 whitespace-nowrap">
                              {isTidakHadir ? (
                                canMarkTidakHadir && (
                                  <>
                                    {canCheckIn && (
                                      <button
                                        type="button"
                                        className="btn-primary !h-8 !min-h-[32px] !rounded-lg !px-3.5 text-xs font-medium"
                                        onClick={() => setConfirmAction({ guestId: g.id, type: 'hadir' })}
                                      >
                                        Tandai Hadir
                                      </button>
                                    )}
                                    <button
                                      type="button"
                                      className={ghostNeutralClass}
                                      onClick={async () => {
                                        const res = await setGuestAttendance(g.id, 'belum_hadir')
                                        flashNotice(res.message)
                                      }}
                                    >
                                      Batalkan
                                    </button>
                                  </>
                                )
                              ) : isArrived ? (
                                <>
                                  {canCheckIn && latestArrival && (
                                    <button
                                      type="button"
                                      onClick={() => setConfirmAction({ guestId: g.id, type: 'batal_hadir' })}
                                      className="btn-soft !h-8 !min-h-[32px] !rounded-lg !px-3 text-xs font-medium"
                                    >
                                      Batal Hadir
                                    </button>
                                  )}
                                  {canCheckIn && arrived < g.peopleInvited && (
                                    <button
                                      type="button"
                                      className="btn-primary !h-8 !min-h-[32px] !rounded-lg !px-3 text-xs font-medium"
                                      onClick={() => setConfirmAction({ guestId: g.id, type: 'hadir' })}
                                    >
                                      Hadir (+{remainingToArrive})
                                    </button>
                                  )}
                                  {canMarkTidakHadir && (
                                    <button
                                      type="button"
                                      onClick={() => setConfirmAction({ guestId: g.id, type: 'tidak_hadir' })}
                                      className={ghostTidakHadirClass}
                                    >
                                      Tidak Hadir
                                    </button>
                                  )}
                                  {arrivedAt && (
                                    <span className="ml-1 text-[11px] font-medium tabular-nums text-mute/80">
                                      {relativeTime(arrivedAt)}
                                    </span>
                                  )}
                                </>
                              ) : (
                                <>
                                  {canCheckIn && (
                                    <button
                                      type="button"
                                      className="btn-primary !h-8 !min-h-[32px] !rounded-lg !px-3.5 text-xs font-medium"
                                      onClick={() => setConfirmAction({ guestId: g.id, type: 'hadir' })}
                                    >
                                      Tandai Hadir
                                    </button>
                                  )}
                                  {canMarkTidakHadir && (
                                    <button
                                      type="button"
                                      onClick={() => setConfirmAction({ guestId: g.id, type: 'tidak_hadir' })}
                                      className={ghostTidakHadirClass}
                                    >
                                      Tidak Hadir
                                    </button>
                                  )}
                                </>
                              )}
                            </div>

                            {canEditGuests && (g.inviteToken || waLinkInfo || moreMenuActions.length > 0) && (
                              <TamuGuestUtilityCluster
                                guest={g}
                                copied={copiedGuestId === g.id}
                                waLinkInfo={waLinkInfo}
                                waSent={waSent}
                                moreActions={moreMenuActions}
                                printPresetShortLabel={printPresetShortLabel}
                                onCopyLink={() => void copyInviteLink(g)}
                                onWaClick={() => handleWhatsAppInviteClick(g, waLinkInfo?.hasValidWa ?? false)}
                                onMoreAction={(action) => {
                                  if (action === 'print_qr') void quickPrintGuestQr(g, primaryTableName)
                                  if (action === 'download_qr') void downloadGuestQr(g, primaryTableName)
                                  if (action === 'wa_mark_sent') void confirmWaSentForGuest(g.id, fullName(g))
                                  if (action === 'wa_unmark_sent') void undoWaSentForGuest(g.id, fullName(g))
                                  if (action === 'edit') {
                                    setImporting(false)
                                    setEditing(g)
                                  }
                                  if (action === 'delete') setConfirmAction({ guestId: g.id, type: 'hapus' })
                                }}
                              />
                            )}
                          </>
                        )}
                      </div>
                    )}
                  </article>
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

        <WaReturnConfirmBar
          pending={pendingWaConfirm}
          busy={waConfirmBusy}
          onConfirm={(id, name) => void confirmWaSentForGuest(id, name)}
          onDismiss={() => setPendingWaConfirm((prev) => dismissPendingWa(prev))}
        />
      </div>
    </div>
  )
}

export function TamuHeader({
  filteredCount,
  totalCount,
  peopleCount,
  canEditGuests,
  onOpenImport,
  onOpenNewGuest,
}: {
  filteredCount: number
  totalCount: number
  peopleCount: number
  canEditGuests: boolean
  onOpenImport: () => void
  onOpenNewGuest: () => void
}) {
  return (
    <div className="flex min-w-0 shrink-0 flex-nowrap items-center justify-between gap-2.5">
      <div className="min-w-0">
        <h2 className="truncate font-display text-lg font-semibold leading-tight text-ink sm:text-xl">
          Tamu
        </h2>
        <p className="mt-0.5 truncate text-xs font-medium text-mute tabular-nums sm:text-sm">
          {filteredCount} undangan · {peopleCount} orang
          {filteredCount !== totalCount ? ` (dari ${totalCount})` : ''}
        </p>
      </div>

      {canEditGuests && (
        <div className="flex shrink-0 flex-nowrap items-center gap-2">
          <button
            type="button"
            aria-label="Impor Excel atau CSV"
            title="Impor daftar tamu dari Excel / CSV"
            className="btn-soft !min-h-[44px] shrink-0 whitespace-nowrap !px-3.5 text-xs sm:text-sm"
            onClick={onOpenImport}
          >
            <FileUp size={16} aria-hidden />
            <span className="md:landscape:hidden lg:hidden">Impor</span>
            <span className="hidden md:landscape:inline lg:inline">Impor Excel / CSV</span>
          </button>
          <button
            type="button"
            aria-label="Tambah tamu baru"
            className="btn-primary !min-h-[44px] shrink-0 whitespace-nowrap !px-3.5 text-xs sm:text-sm md:landscape:!px-4 lg:!px-4"
            onClick={onOpenNewGuest}
          >
            <Plus size={17} aria-hidden />
            <span className="md:landscape:hidden lg:hidden">Tambah</span>
            <span className="hidden md:landscape:inline lg:inline">Tambah tamu</span>
          </button>
        </div>
      )}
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
  onJumpToSeat,
}: {
  g: Guest
  arrivedCount: number
  tableName?: string
  looseLabels: string[]
  roomLabel: string | null
  showRoom: boolean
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
    <>
      {g.tier ? (
        <TierBadge name={g.tier} color={g.tierColor} priority={g.tierIsPriority} />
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
    </>
  )
}



function TamuGuestUtilityCluster({
  guest,
  copied,
  waLinkInfo,
  waSent,
  moreActions,
  printPresetShortLabel,
  onCopyLink,
  onWaClick,
  onMoreAction,
}: {
  guest: Guest
  copied: boolean
  waLinkInfo: { url: string; hasValidWa: boolean; waLabel: string } | null
  waSent: boolean
  moreActions: TamuRowMoreActionId[]
  printPresetShortLabel: string
  onCopyLink: () => void
  onWaClick: () => void
  onMoreAction: (action: TamuRowMoreActionId) => void
}) {
  return (
    <div className="flex shrink-0 items-center gap-1">
      {guest.inviteToken ? (
        <button
          type="button"
          className={`inline-flex h-8 w-8 items-center justify-center rounded-lg text-mute transition-[background-color,color,transform] duration-150 hover:bg-subtle hover:text-ink active:scale-[0.96] ${
            copied ? 'bg-primary-bg/60 text-primary-text' : ''
          }`}
          aria-label={copied ? 'Link tersalin' : 'Salin link undangan'}
          title={copied ? 'Link tersalin' : 'Salin link'}
          onClick={onCopyLink}
        >
          {copied ? <Check size={16} aria-hidden /> : <Link2 size={16} aria-hidden />}
        </button>
      ) : null}
      {waLinkInfo ? (
        <a
          href={waLinkInfo.url}
          target="_blank"
          rel="noopener noreferrer"
          className={`relative inline-flex h-8 w-8 items-center justify-center rounded-lg transition-[background-color,color,transform] duration-150 hover:bg-subtle active:scale-[0.96] ${
            waSent ? 'text-primary-text/85' : 'text-mute hover:text-ink'
          }`}
          aria-label={waLinkInfo.waLabel}
          title={waLinkInfo.waLabel}
          onClick={onWaClick}
        >
          <WhatsAppIcon size={17} />
          {waSent ? (
            <span
              aria-hidden
              className="absolute right-1 top-1 h-1.5 w-1.5 rounded-full bg-primary-solid"
            />
          ) : null}
        </a>
      ) : null}
      {moreActions.length > 0 ? (
        <TamuRowMoreMenu
          guestName={fullName(guest)}
          actions={moreActions}
          printPresetShortLabel={printPresetShortLabel}
          onSelect={onMoreAction}
        />
      ) : null}
    </div>
  )
}

function TamuRowMoreMenu({
  guestName,
  actions,
  printPresetShortLabel,
  onSelect,
}: {
  guestName: string
  actions: TamuRowMoreActionId[]
  printPresetShortLabel: string
  onSelect: (action: TamuRowMoreActionId) => void
}) {
  const [open, setOpen] = useState(false)
  const btnRef = useRef<HTMLButtonElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<{ top: number; left: number; flippedUp: boolean }>({
    top: -9999,
    left: -9999,
    flippedUp: false,
  })

  useLayoutEffect(() => {
    if (!open) return
    const btn = btnRef.current
    const panel = panelRef.current
    if (!btn || !panel) return

    const r = btn.getBoundingClientRect()
    const pr = panel.getBoundingClientRect()
    const menuWidth = Math.max(220, Math.ceil(pr.width))
    const menuHeight = Math.max(120, Math.ceil(pr.height))
    const gap = 6
    const margin = 8

    const spaceBelow = window.innerHeight - r.bottom - margin
    const spaceAbove = r.top - margin
    const flippedUp = spaceBelow < menuHeight + gap && spaceAbove >= menuHeight + gap
    const top = flippedUp
      ? Math.max(margin, r.top - gap - menuHeight)
      : Math.min(r.bottom + gap, Math.max(margin, window.innerHeight - menuHeight - margin))
    const left = Math.min(Math.max(margin, r.right - menuWidth), window.innerWidth - menuWidth - margin)

    setPos({ top, left, flippedUp })
  }, [open, actions.length, printPresetShortLabel])

  useEffect(() => {
    if (!open) return
    const close = () => setOpen(false)
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node
      if (btnRef.current?.contains(t) || panelRef.current?.contains(t)) return
      setOpen(false)
    }
    window.addEventListener('keydown', onKey)
    window.addEventListener('pointerdown', onDown)
    window.addEventListener('scroll', close, true)
    window.addEventListener('resize', close)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('pointerdown', onDown)
      window.removeEventListener('scroll', close, true)
      window.removeEventListener('resize', close)
    }
  }, [open])

  const item = (id: TamuRowMoreActionId, label: ReactNode, destructive = false) => (
    <button
      key={id}
      type="button"
      role="menuitem"
      className={`focus-inset flex w-full items-center whitespace-nowrap rounded-lg px-3 py-2 text-left text-xs font-medium transition-[background-color,color] duration-150 ${
        destructive
          ? 'text-warn-text hover:bg-warn-bg/50'
          : 'text-ink hover:bg-subtle'
      }`}
      onClick={() => {
        setOpen(false)
        onSelect(id)
      }}
    >
      {label}
    </button>
  )

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-mute transition-[background-color,color,transform] duration-150 hover:bg-subtle hover:text-ink active:scale-[0.96]"
        aria-label={`Menu lainnya untuk ${guestName}`}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        <MoreHorizontal size={16} aria-hidden />
      </button>
      {open
        ? createPortal(
            <div
              ref={panelRef}
              role="menu"
              className={`fixed z-[90] w-max min-w-[220px] max-w-[calc(100vw-16px)] rounded-xl border border-line bg-surface p-1 shadow-island ${
                pos.flippedUp ? 'floor-pop-up' : 'dock-in'
              }`}
              style={{
                top: pos.top,
                left: pos.left,
                transformOrigin: pos.flippedUp ? 'bottom right' : 'top right',
              }}
            >
              {actions.map((id, idx) => {
                const beforeDelete = actions.indexOf('delete')
                const showDivider = id === 'delete' && idx === beforeDelete && beforeDelete > 0
                return (
                  <span key={id} className="block">
                    {showDivider ? <span aria-hidden className="my-1 block h-px bg-line" /> : null}
                    {item(
                      id,
                      id === 'print_qr' ? (
                        <>
                          <Printer size={14} className="mr-2 shrink-0 text-mute" aria-hidden />
                          <span>{TAMU_ROW_MORE_LABELS[id]}</span>
                          <span className="ml-1.5 text-[11px] font-normal tabular-nums text-mute">
                            ({printPresetShortLabel})
                          </span>
                        </>
                      ) : id === 'download_qr' ? (
                        <>
                          <Download size={14} className="mr-2 shrink-0 text-mute" aria-hidden />
                          <span>{TAMU_ROW_MORE_LABELS[id]}</span>
                        </>
                      ) : id === 'wa_mark_sent' ? (
                        <>
                          <Check size={14} className="mr-2 shrink-0 text-primary-text" aria-hidden />
                          <span>{TAMU_ROW_MORE_LABELS[id]}</span>
                        </>
                      ) : id === 'wa_unmark_sent' ? (
                        <>
                          <RotateCcw size={14} className="mr-2 shrink-0 text-mute" aria-hidden />
                          <span>{TAMU_ROW_MORE_LABELS[id]}</span>
                        </>
                      ) : id === 'edit' ? (
                        <>
                          <Pencil size={14} className="mr-2 shrink-0 text-mute" aria-hidden />
                          <span>{TAMU_ROW_MORE_LABELS[id]}</span>
                        </>
                      ) : (
                        <>
                          <Trash2 size={14} className="mr-2 shrink-0 opacity-80" aria-hidden />
                          <span>{TAMU_ROW_MORE_LABELS[id]}</span>
                        </>
                      ),
                      id === 'delete',
                    )}
                  </span>
                )
              })}
            </div>,
            document.body,
          )
        : null}
    </>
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
