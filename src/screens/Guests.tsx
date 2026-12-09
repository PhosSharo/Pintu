import { lazy, Suspense, useDeferredValue, useEffect, useMemo, useState } from 'react'
import {
  Armchair,
  ArrowUpRight,
  Check,
  CheckCheck,
  Clock,
  FileUp,
  MapPin,
  Pencil,
  Plus,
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
  useArrivals,
  useCategories,
  useChairs,
  useFloorBlocks,
  useGuests,
  useTables,
  type AttendanceStatus,
  type Chair,
  type Guest,
  type SeatedState,
} from '../data/repository'
import { setGuestSeatedState } from '../data/actions'
import { getChairSlots } from '../data/geometry'
import { useCan } from '../lib/permissions'
import { useEventSnapshot } from '../data/hooks'
import { updateEvent } from '../data/mutations'
import { computeSeatedStats, computeStats, formatTime, fullName, matchesQuery } from '../lib/guests'
import { SeatedToggle } from '../features/overview/TableRowControls'
import {
  EmptyState,
  FilterPills,
  GuestPills,
  Modal,
  SearchBar,
  SelectDropdown,
  StatusPill,
  useToast,
} from '../components/ui'
import GuestForm from '../components/GuestForm'

const CsvImportModal = lazy(() => import('../components/CsvImportModal'))

const ALL = 'all'

type AttendanceFilter = 'all' | 'arrived' | 'pending' | 'absent'
type SeatFilter = 'all' | 'assigned' | 'unassigned' | 'seated_duduk' | 'seated_pergi' | 'seated_belum'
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
  const { snapshot, eventId } = useEventSnapshot()

  const canEditGuests = useCan('edit_guests')
  const canCheckIn = useCan('checkin_guest')
  const canMarkTidakHadir = useCan('mark_tidak_hadir')
  const canSeatedTracking = useCan('seated_tracking')
  const isUsherView = Boolean(onJumpToSeat) || canSeatedTracking

  const seatedTrackingEnabled = Boolean(snapshot?.event.seatedTrackingEnabled)

  const [query, setQuery] = useState('')
  const deferredQuery = useDeferredValue(query)
  const [categoryTab, setCategoryTab] = useState<string>(ALL)
  const [attendanceFilter, setAttendanceFilter] = useState<AttendanceFilter>('all')
  const [seatFilter, setSeatFilter] = useState<SeatFilter>('all')
  const [groupFilter, setGroupFilter] = useState('')
  const [areaFilter, setAreaFilter] = useState<string | null>(null)

  const [editing, setEditing] = useState<Guest | 'new' | null>(null)
  const [importing, setImporting] = useState(false)
  const [confirmAction, setConfirmAction] = useState<{ guestId: string; type: GuestConfirmKind } | null>(null)
  const [confirmSeatAllOpen, setConfirmSeatAllOpen] = useState(false)
  const toast = useToast()

  const flashNotice = (msg: string) => {
    toast(msg)
  }

  useEffect(() => {
    if (areaFilterRequest) {
      setAreaFilter(areaFilterRequest.areaId)
      onClearAreaFilter?.()
    }
  }, [areaFilterRequest, onClearAreaFilter])

  const tableNameById = useMemo(() => new Map(tables.map((t) => [t.id, t.name])), [tables])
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

  // Satu permintaan untuk seluruh rombongan, tampilan berubah pada frame yang sama.
  const setAllGuestChairsSeated = async (g: Guest, next: SeatedState) => {
    await setGuestSeatedState(g.id, next)
  }

  const list = useMemo(
    () =>
      guests.filter((g) => {
        if (categoryTab !== ALL && g.categoryId !== categoryTab) return false

        const tLabel = g.tableId ? (tableNameById.get(g.tableId) ?? '') : ''
        const cLabels = (chairsByGuest.get(g.id) ?? []).map((c) => c.label).join(' ')
        if (!matchesQuery(g, deferredQuery, `${tLabel} ${cLabels}`)) return false

        if (groupFilter && g.categoryId !== groupFilter) return false
        if (areaFilter && g.areaId !== areaFilter) return false

        const isAbsent = g.attendanceStatus === 'tidak_hadir'
        const arrived = isAbsent ? 0 : (stats.arrivedByGuest.get(g.id) ?? 0)
        if (attendanceFilter === 'arrived' && (isAbsent || arrived === 0)) return false
        if (attendanceFilter === 'pending' && (isAbsent || arrived > 0)) return false
        if (attendanceFilter === 'absent' && !isAbsent) return false

        if (seatFilter !== 'all') {
          const myChairs = chairsByGuest.get(g.id) ?? []
          const mySlots = myChairs.flatMap((c) => getChairSlots(c).filter((s) => s.guestId === g.id))
          const hasSeat = myChairs.length > 0 || Boolean(g.tableId)
          if (seatFilter === 'assigned' && !hasSeat) return false
          if (seatFilter === 'unassigned' && hasSeat) return false
          if (seatFilter === 'seated_duduk' && !mySlots.some((s) => s.seatedState === 'duduk')) return false
          if (seatFilter === 'seated_pergi' && !mySlots.some((s) => s.seatedState === 'sedang_pergi')) return false
          if (seatFilter === 'seated_belum') {
            if (isAbsent || arrived === 0) return false
            if (mySlots.some((s) => s.seatedState === 'duduk')) return false
          }
        }
        return true
      }),
    [
      guests,
      deferredQuery,
      categoryTab,
      groupFilter,
      areaFilter,
      attendanceFilter,
      seatFilter,
      tableNameById,
      chairsByGuest,
      stats.arrivedByGuest,
    ],
  )

  const people = list.reduce((s, g) => s + g.peopleInvited, 0)
  const activeArea = areaFilter ? areaById.get(areaFilter) : undefined
  const categoryFilters = useMemo(
    () => [{ id: ALL, label: 'Semua' }, ...categories.map((c) => ({ id: c.id, label: c.name }))],
    [categories],
  )

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      <div className="flex min-w-0 shrink-0 flex-nowrap items-center justify-between gap-2">
        <div className="min-w-0">
          <h2 className="truncate font-display text-lg font-semibold leading-tight text-ink sm:text-xl">
            {isUsherView ? 'Tamu & tempat duduk' : 'Daftar tamu'}
          </h2>
          <p className="mt-0.5 truncate text-xs font-medium text-mute tabular-nums sm:text-sm">
            {list.length} undangan · {people} orang
            {list.length !== guests.length ? ` (dari ${guests.length})` : ''}
          </p>
        </div>

        <div className="flex shrink-0 flex-nowrap items-center gap-1.5 sm:gap-2">
          {canSeatedTracking && eventId && (
            <>
              <button
                type="button"
                role="switch"
                aria-checked={seatedTrackingEnabled}
                aria-label="Pelacakan status duduk di kursi"
                onClick={() => void updateEvent(eventId, { seatedTrackingEnabled: !seatedTrackingEnabled })}
                title="Pelacakan status duduk di kursi"
                className={`inline-flex min-h-[44px] w-[8.75rem] shrink-0 items-center justify-between gap-1.5 whitespace-nowrap rounded-xl border px-2.5 text-xs font-bold tabular-nums transition-colors sm:w-[9.25rem] sm:px-3 ${
                  seatedTrackingEnabled
                    ? 'border-primary-solid bg-primary-bg text-primary-text'
                    : 'border-line bg-surface text-mute hover:text-ink'
                }`}
              >
                <span className="inline-flex items-center gap-1.5">
                  <Armchair size={14} className="shrink-0" aria-hidden />
                  <span>Duduk</span>
                </span>
                <span className="inline-block min-w-[6ch] text-right tabular-nums">
                  {seatedTrackingEnabled ? `${seatedStats.seatedCount}/${seatedStats.arrivedPeople}` : 'Mati'}
                </span>
              </button>
              <button
                type="button"
                disabled={!seatedTrackingEnabled || seatedStats.arrivedPeople <= seatedStats.seatedCount}
                onClick={() => setConfirmSeatAllOpen(true)}
                title="Tandai semua tamu hadir sudah duduk"
                aria-label="Tandai semua sudah duduk"
                className="btn-tint !min-h-[44px] shrink-0 whitespace-nowrap !px-2.5 text-xs sm:!px-3"
              >
                <CheckCheck size={14} className="shrink-0" aria-hidden /> Semua duduk
              </button>
            </>
          )}
          {canEditGuests && (
            <>
              <button
                type="button"
                className="btn-soft !min-h-[44px] shrink-0 whitespace-nowrap !px-2.5 text-xs sm:!px-3.5 sm:text-sm"
                onClick={() => {
                  setEditing(null)
                  setImporting(true)
                }}
              >
                <FileUp size={16} /> Impor CSV
              </button>
              <button
                type="button"
                className="btn-primary !min-h-[44px] shrink-0 whitespace-nowrap !px-3 text-xs sm:!px-4 sm:text-sm"
                onClick={() => {
                  setImporting(false)
                  setEditing('new')
                }}
              >
                <Plus size={17} /> Tambah tamu
              </button>
            </>
          )}
        </div>
      </div>

      {/* Bilah Pencarian & Filter */}
      <div className="card space-y-2.5 p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <FilterPills<string> value={categoryTab} onChange={setCategoryTab} options={categoryFilters} />
          <div className="flex flex-wrap items-center gap-2">
            {activeArea && (
              <button
                type="button"
                onClick={() => setAreaFilter(null)}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-full bg-primary-bg px-3 text-xs font-bold text-primary-text"
              >
                <MapPin size={14} aria-hidden /> Area: {activeArea.label}
                <X size={14} aria-hidden />
              </button>
            )}
            {isUsherView && (
              <span className="text-xs text-mute">Ketuk baris tamu untuk langsung melompat ke kursinya di Denah</span>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 items-center gap-2.5 lg:grid-cols-[minmax(19rem,1.8fr)_minmax(0,0.85fr)_minmax(0,0.9fr)_minmax(0,0.85fr)]">
          <SearchBar compact value={query} onChange={setQuery} placeholder="Cari nama tamu, meja, kursi, kategori, atau catatan…" />
          <SelectDropdown<AttendanceFilter>
            value={attendanceFilter}
            onChange={setAttendanceFilter}
            ariaLabel="Filter kehadiran"
            compact
            options={[
              { value: 'all', label: 'Kehadiran: Semua' },
              { value: 'arrived', label: 'Hadir' },
              { value: 'pending', label: 'Belum Hadir' },
              { value: 'absent', label: 'Tidak Hadir' },
            ]}
          />
          <SelectDropdown<SeatFilter>
            value={seatFilter}
            onChange={setSeatFilter}
            ariaLabel="Filter tempat duduk"
            compact
            options={[
              { value: 'all', label: 'Kursi: Semua' },
              { value: 'assigned', label: 'Sudah Ada Kursi' },
              { value: 'unassigned', label: 'Belum Ada Kursi' },
              ...(seatedTrackingEnabled
                ? ([
                    { value: 'seated_duduk', label: 'Status: Sudah Duduk' },
                    { value: 'seated_belum', label: 'Status: Hadir · Blm Duduk' },
                    { value: 'seated_pergi', label: 'Status: Sedang Pergi' },
                  ] as const)
                : []),
            ]}
          />
          <SelectDropdown
            value={groupFilter}
            onChange={setGroupFilter}
            ariaLabel="Filter kategori tamu"
            compact
            options={[{ value: '', label: 'Semua Kategori' }, ...categories.map((c) => ({ value: c.id, label: c.name }))]}
          />
        </div>
      </div>

      <div className="grid min-h-0 flex-1 grid-cols-1 gap-3">
        <div className="min-h-0 space-y-2 overflow-y-auto pb-2 [overscroll-behavior:contain]">
          {list.map((g) => {
            const isTidakHadir = g.attendanceStatus === 'tidak_hadir'
            const arrived = isTidakHadir ? 0 : (stats.arrivedByGuest.get(g.id) ?? 0)
            const isArrived = !isTidakHadir && (arrived > 0 || g.attendanceStatus === 'hadir')
            const latestArrival = !isTidakHadir ? latestArrivalByGuest.get(g.id) : undefined
            const arrivedAt = arrived > 0 ? latestArrival?.arrivedAt : undefined
            const areaLabel = g.areaId ? areaById.get(g.areaId)?.label : undefined
            const tName = g.tableId ? tableNameById.get(g.tableId) : undefined
            const myChairs = chairsByGuest.get(g.id) ?? []
            const tableNames = Array.from(
              new Set([
                ...(tName ? [tName] : []),
                ...myChairs.map((c) => (c.tableId ? tableNameById.get(c.tableId) : undefined)).filter((n): n is string => Boolean(n)),
              ]),
            )
            const looseLabels = myChairs.filter((c) => !c.tableId).map((c) => c.label)
            const seatSummaryLabel =
              tableNames.length > 0
                ? looseLabels.length > 0
                  ? `${tableNames.join(', ')} · ${looseLabels.join(', ')}`
                  : tableNames.join(', ')
                : looseLabels.length > 0
                  ? looseLabels.join(', ')
                  : null
            const seatedState = getGuestSeatedSummary(g)
            const canTrackSeat = canSeatedTracking && seatedTrackingEnabled && myChairs.length > 0 && isArrived
            const activeConfirm = confirmAction?.guestId === g.id ? confirmAction.type : null
            const remainingToArrive = Math.max(1, g.peopleInvited - arrived)
            const hasPrimaryControl =
              (isTidakHadir && canMarkTidakHadir) ||
              (!isTidakHadir && !isArrived && canCheckIn) ||
              (isArrived && (canTrackSeat || (canCheckIn && arrived < g.peopleInvited)))
            const hasManagementControl =
              (canCheckIn && Boolean(latestArrival)) ||
              (canMarkTidakHadir && !isTidakHadir) ||
              canEditGuests

            return (
              <div key={g.id} className={`card cv-row px-4 py-3 ${isTidakHadir ? 'border-absent-text/45 bg-absent-bg/30' : ''}`}>
                {/* Baris 1 (Info): nama, pax, kategori, meja/kursi, status hadir & duduk */}
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                      {canEditGuests ? (
                        <button
                          type="button"
                          onClick={() => {
                            setImporting(false)
                            setEditing(g)
                          }}
                          className="max-w-full truncate text-left text-base font-bold text-ink transition-colors hover:text-primary-text xl:text-lg"
                          title={fullName(g)}
                        >
                          {fullName(g)}
                        </button>
                      ) : (
                        <p className="max-w-full truncate text-base font-bold text-ink xl:text-lg" title={fullName(g)}>
                          {fullName(g)}
                        </p>
                      )}
                      <span className="inline-flex shrink-0 items-center rounded-full bg-subtle px-2.5 py-0.5 text-xs font-bold tabular-nums text-ink">
                        {g.peopleInvited} org
                      </span>
                      <GuestPills g={g} />
                    </div>

                    <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                      <StatusPill
                        arrived={arrived}
                        invited={g.peopleInvited}
                        attendanceStatus={g.attendanceStatus}
                        arrivedAt={arrivedAt}
                      />
                      {!canSeatedTracking && seatedTrackingEnabled && myChairs.length > 0 && isArrived && (
                        <span
                          className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-bold ${
                            seatedState === 'duduk'
                              ? 'bg-primary-text text-white'
                              : seatedState === 'sedang_pergi'
                                ? 'border border-primary-text/50 bg-surface text-primary-text'
                                : 'bg-subtle text-mute'
                          }`}
                        >
                          {seatedState === 'duduk' ? 'Sudah Duduk' : seatedState === 'sedang_pergi' ? 'Sudah Pergi' : 'Belum Duduk'}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                    {onJumpToSeat ? (
                      <button
                        type="button"
                        onClick={() => onJumpToSeat(g)}
                        title={seatSummaryLabel ? `Lihat kursi ${fullName(g)} di Denah` : `Tempatkan ${fullName(g)} di Denah`}
                        className={
                          seatSummaryLabel
                            ? 'inline-flex items-center gap-1 rounded-full border border-primary-solid/35 bg-primary-bg/55 px-2.5 py-0.5 text-xs font-bold text-primary-text transition-colors hover:bg-primary-bg'
                            : 'inline-flex items-center gap-1 rounded-full bg-warn-bg px-2.5 py-0.5 text-xs font-bold text-warn-text transition-colors hover:brightness-95'
                        }
                      >
                        {seatSummaryLabel ? (
                          <>
                            <Armchair size={12} aria-hidden />
                            <span className="max-w-[14rem] truncate">{seatSummaryLabel}</span>
                          </>
                        ) : (
                          'Belum Ada Kursi'
                        )}
                        <ArrowUpRight size={12} aria-hidden />
                      </button>
                    ) : seatSummaryLabel ? (
                      <span className="inline-flex items-center gap-1 rounded-full border border-primary-solid/35 bg-primary-bg/55 px-2.5 py-0.5 text-xs font-bold text-primary-text">
                        <Armchair size={12} aria-hidden />
                        <span className="max-w-[14rem] truncate">{seatSummaryLabel}</span>
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 rounded-full bg-warn-bg px-2.5 py-0.5 text-xs font-bold text-warn-text">
                        Belum Ada Kursi
                      </span>
                    )}

                    {arrivedAt && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-subtle px-2 py-0.5 text-xs font-semibold tabular-nums text-ink">
                        <Clock size={12} aria-hidden /> {formatTime(arrivedAt)}
                      </span>
                    )}

                    {areaLabel && (
                      <span className="pill border border-line bg-canvas text-ink">
                        <MapPin size={12} aria-hidden /> {areaLabel}
                      </span>
                    )}

                    {g.note && (
                      <span className="max-w-[18rem] truncate text-xs text-mute" title={g.note}>
                        {g.note}
                      </span>
                    )}
                  </div>
                </div>

                {/* Baris 2 (Aksi Langsung): dropdown status duduk/hadir di kiri, tombol berlabel di kanan, konfirmasi anti-salah-ketuk */}
                {(hasPrimaryControl || hasManagementControl) && (
                  <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-line/60 pt-2.5">
                    {activeConfirm ? (
                      <div
                        className={`flex w-full flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-2 ${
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
                            className={`min-h-[40px] rounded-lg px-3 text-xs font-bold text-white ${
                              activeConfirm === 'hapus'
                                ? 'bg-warn-text'
                                : activeConfirm === 'tidak_hadir'
                                  ? 'bg-absent-text'
                                  : 'bg-primary-text'
                            }`}
                            onClick={async () => {
                              setConfirmAction(null)
                              if (activeConfirm === 'hadir') {
                                const res = await checkIn({ guests, arrivals }, g.id, remainingToArrive)
                                flashNotice(res.message)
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
                            className="min-h-[40px] rounded-lg border border-line bg-surface px-3 text-xs font-bold text-ink hover:bg-subtle"
                            onClick={() => setConfirmAction(null)}
                          >
                            Batal
                          </button>
                        </div>
                      </div>
                    ) : (
                      <>
                        <div className="flex flex-wrap items-center gap-2">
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
                          ) : !isArrived ? (
                            canCheckIn && (
                              <button
                                type="button"
                                className="btn-primary !min-h-[44px] !px-3.5 text-xs"
                                onClick={() => setConfirmAction({ guestId: g.id, type: 'hadir' })}
                              >
                                <Check size={15} aria-hidden /> Tandai Hadir
                              </button>
                            )
                          ) : (
                            <>
                              {canTrackSeat && (
                                <SeatedToggle
                                  size="md"
                                  state={seatedState}
                                  ariaLabel={`Status duduk ${fullName(g)}`}
                                  onChange={(next) => void setAllGuestChairsSeated(g, next)}
                                />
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
                          )}
                        </div>

                        {hasManagementControl && (
                          <div className="ml-auto flex flex-wrap items-center gap-1.5">
                            {canCheckIn && latestArrival && (
                              <button
                                type="button"
                                onClick={() => setConfirmAction({ guestId: g.id, type: 'batal_hadir' })}
                                className="btn-soft !min-h-[44px] !px-3 text-xs"
                              >
                                <Undo2 size={15} aria-hidden /> Batal Hadir
                              </button>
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

                            {canEditGuests && (
                              <button
                                type="button"
                                onClick={() => {
                                  setImporting(false)
                                  setEditing(g)
                                }}
                                className="btn-soft !min-h-[44px] !px-3 text-xs"
                              >
                                <Pencil size={15} aria-hidden /> Ubah
                              </button>
                            )}

                            {canEditGuests && canSeatedTracking && (
                              <button
                                type="button"
                                onClick={() => setConfirmAction({ guestId: g.id, type: 'hapus' })}
                                className="btn-danger !min-h-[44px] !px-3 text-xs"
                              >
                                <Trash2 size={15} aria-hidden /> Hapus
                              </button>
                            )}
                          </div>
                        )}
                      </>
                    )}
                  </div>
                )}
              </div>
            )
          })}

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
            />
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
        {confirmSeatAllOpen && (
          <Modal title="Tandai Semua Sudah Duduk?" onClose={() => setConfirmSeatAllOpen(false)}>
            <div className="space-y-4">
              <p className="text-sm leading-relaxed text-ink">
                Semua tamu yang sudah tercatat hadir dan sudah memiliki kursi akan ditandai berstatus{' '}
                <strong>Sudah Duduk</strong>. Tindakan ini mencegah perubahan massal akibat salah ketuk.
              </p>
              <div className="flex justify-end gap-2.5 border-t border-line pt-3">
                <button
                  type="button"
                  onClick={() => setConfirmSeatAllOpen(false)}
                  className="btn-soft !min-h-[42px] !px-4 text-sm"
                >
                  Batal
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    setConfirmSeatAllOpen(false)
                    let updated = 0
                    for (const g of guests) {
                      if (g.attendanceStatus === 'tidak_hadir') continue
                      if ((stats.arrivedByGuest.get(g.id) ?? 0) <= 0 && g.attendanceStatus !== 'hadir') continue
                      if ((chairsByGuest.get(g.id)?.length ?? 0) === 0) continue
                      if (getGuestSeatedSummary(g) === 'duduk') continue
                      await setAllGuestChairsSeated(g, 'duduk')
                      updated++
                    }
                    flashNotice(`${updated} undangan ditandai sudah duduk`)
                  }}
                  className="btn-primary !min-h-[42px] !px-4 text-sm"
                >
                  <CheckCheck size={16} aria-hidden /> Ya, Tandai Semua
                </button>
              </div>
            </div>
          </Modal>
        )}
      </div>
    </div>
  )
}

export type { AttendanceStatus }
