import { lazy, Suspense, useDeferredValue, useEffect, useMemo, useState } from 'react'
import {
  Armchair,
  ArrowUpRight,
  Check,
  CheckCheck,
  CircleSlash,
  Clock,
  Clock3,
  FileUp,
  MapPin,
  Pencil,
  Plus,
  RotateCcw,
  Trash2,
  UserX,
  X,
} from 'lucide-react'
import {
  checkIn,
  deleteGuest,
  setGuestAttendance,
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
import {
  EmptyState,
  FilterPills,
  GuestPills,
  SearchBar,
  SelectDropdown,
  StatusPill,
} from '../components/ui'
import GuestForm from '../components/GuestForm'

const CsvImportModal = lazy(() => import('../components/CsvImportModal'))

const ALL = 'all'

type AttendanceFilter = 'all' | 'arrived' | 'pending' | 'absent'
type SeatFilter = 'all' | 'assigned' | 'unassigned' | 'seated_duduk' | 'seated_pergi' | 'seated_belum'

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
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null)
  const [inlineNotice, setInlineNotice] = useState<string | null>(null)

  const flashNotice = (msg: string) => {
    setInlineNotice(msg)
    window.setTimeout(() => setInlineNotice((cur) => (cur === msg ? null : cur)), 3200)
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

  const latestArrivalTimeByGuest = useMemo(() => {
    const m = new Map<string, string>()
    for (const a of arrivals) {
      const prev = m.get(a.guestId)
      if (!prev || a.arrivedAt > prev) m.set(a.guestId, a.arrivedAt)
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
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-baseline gap-2.5">
          <h2 className="font-display text-xl font-semibold leading-tight text-ink">
            {isUsherView ? 'Tamu & tempat duduk' : 'Daftar tamu'}
          </h2>
          <p className="text-sm font-medium text-mute tabular-nums">
            {list.length} undangan · {people} orang
            {list.length !== guests.length && ` (dari ${guests.length})`}
          </p>
          {inlineNotice && (
            <span role="status" aria-live="polite" className="rounded-full bg-primary-bg px-3 py-0.5 text-xs font-bold text-primary-text">
              {inlineNotice}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canSeatedTracking && eventId && (
            <>
              <button
                type="button"
                role="switch"
                aria-checked={seatedTrackingEnabled}
                onClick={() => void updateEvent(eventId, { seatedTrackingEnabled: !seatedTrackingEnabled })}
                title="Pelacakan status duduk di kursi"
                className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border px-3 text-xs font-bold transition-colors ${
                  seatedTrackingEnabled
                    ? 'border-primary-solid bg-primary-bg text-primary-text'
                    : 'border-line bg-surface text-mute hover:text-ink'
                }`}
              >
                <Armchair size={14} aria-hidden />
                {seatedTrackingEnabled
                  ? `Duduk ${seatedStats.seatedCount}/${seatedStats.arrivedPeople}`
                  : 'Pelacakan duduk mati'}
              </button>
              {seatedTrackingEnabled && seatedStats.arrivedPeople > seatedStats.seatedCount && (
                <button
                  type="button"
                  onClick={async () => {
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
                  className="btn-tint !min-h-[44px] !px-3 text-xs"
                >
                  <CheckCheck size={14} aria-hidden /> Tandai semua sudah duduk
                </button>
              )}
            </>
          )}
          {canEditGuests && (
            <>
              <button
                type="button"
                className="btn-soft !min-h-[44px] !px-3.5 text-sm"
                onClick={() => {
                  setEditing(null)
                  setImporting(true)
                }}
              >
                <FileUp size={16} /> Impor CSV
              </button>
              <button
                type="button"
                className="btn-primary !min-h-[44px] !px-4 text-sm"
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
            const arrivedAt = !isTidakHadir && arrived > 0 ? latestArrivalTimeByGuest.get(g.id) : undefined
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
            const isDeletingThis = confirmDeleteId === g.id

            return (
              <div key={g.id} className={`card cv-row px-4 py-3 ${isTidakHadir ? 'border-absent-text/45 bg-absent-bg/30' : ''}`}>
                <div className="flex flex-wrap items-center gap-3">
                  <div className="flex min-w-0 flex-1 items-center justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        {canEditGuests ? (
                          <button
                            type="button"
                            onClick={() => {
                              setImporting(false)
                              setEditing(g)
                            }}
                            className="truncate text-left text-base font-bold text-ink transition-colors hover:text-primary-text xl:text-lg"
                            title={fullName(g)}
                          >
                            {fullName(g)}
                          </button>
                        ) : (
                          <p className="truncate text-base font-bold text-ink xl:text-lg" title={fullName(g)}>
                            {fullName(g)}
                          </p>
                        )}
                        {arrivedAt && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-subtle px-2 py-0.5 text-xs font-semibold tabular-nums text-ink">
                            <Clock size={12} aria-hidden /> {formatTime(arrivedAt)}
                          </span>
                        )}
                      </div>

                      <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                        <GuestPills g={g} />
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
                                <span className="max-w-[16rem] truncate">{seatSummaryLabel}</span>
                              </>
                            ) : (
                              'Belum Ada Kursi'
                            )}
                            <ArrowUpRight size={12} aria-hidden />
                          </button>
                        ) : seatSummaryLabel ? (
                          <span className="inline-flex items-center gap-1 rounded-full border border-primary-solid/35 bg-primary-bg/55 px-2.5 py-0.5 text-xs font-bold text-primary-text">
                            <Armchair size={12} aria-hidden />
                            <span className="max-w-[16rem] truncate">{seatSummaryLabel}</span>
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 rounded-full bg-warn-bg px-2.5 py-0.5 text-xs font-bold text-warn-text">
                            Belum Ada Kursi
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

                    <div className="shrink-0 text-right">
                      <StatusPill
                        arrived={arrived}
                        invited={g.peopleInvited}
                        attendanceStatus={g.attendanceStatus}
                        arrivedAt={arrivedAt}
                      />
                      <p className="mt-1 text-xs font-semibold tabular-nums text-mute">{g.peopleInvited} orang</p>
                    </div>
                  </div>

                  {/* Kontrol Peran */}
                  <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                    {canSeatedTracking && seatedTrackingEnabled && myChairs.length > 0 && !isTidakHadir && (
                      arrived > 0 || g.attendanceStatus === 'hadir' ? (
                        <div
                          className="inline-flex items-center gap-0.5 rounded-xl bg-subtle p-0.5"
                          role="group"
                          aria-label={`Status duduk ${fullName(g)}`}
                        >
                          {(
                            [
                              { id: 'untracked', label: 'Belum', Icon: Clock3 },
                              { id: 'duduk', label: 'Duduk', Icon: CheckCheck },
                              { id: 'sedang_pergi', label: 'Pergi', Icon: CircleSlash },
                            ] as { id: SeatedState; label: string; Icon: typeof Clock3 }[]
                          ).map(({ id, label, Icon }) => {
                            const active = seatedState === id
                            return (
                              <button
                                key={id}
                                type="button"
                                aria-pressed={active}
                                disabled={active}
                                onClick={() => {
                                  if (active) return
                                  void setAllGuestChairsSeated(g, id)
                                }}
                                className={`inline-flex min-h-[34px] items-center gap-1 rounded-lg px-2 text-[11px] font-extrabold transition-colors disabled:cursor-default ${
                                  active
                                    ? id === 'duduk'
                                      ? 'bg-primary-text text-white shadow-soft'
                                      : id === 'sedang_pergi'
                                        ? 'bg-surface text-primary-text shadow-soft ring-1 ring-primary-text/40'
                                        : 'bg-surface text-ink shadow-soft'
                                    : 'text-mute hover:text-ink'
                                }`}
                              >
                                <Icon size={12} aria-hidden />
                                {label}
                              </button>
                            )
                          })}
                        </div>
                      ) : (
                        <span className="inline-flex min-h-[34px] items-center rounded-xl bg-subtle px-2.5 text-[11px] font-semibold text-mute">
                          Belum hadir — tandai hadir dulu
                        </span>
                      )
                    )}

                    {canCheckIn && arrived < g.peopleInvited && (
                      <button
                        type="button"
                        className="btn-primary !min-h-[44px] !px-3 text-xs"
                        onClick={async () => {
                          const addCount = Math.max(1, g.peopleInvited - arrived)
                          const res = await checkIn({ guests, arrivals }, g.id, addCount)
                          flashNotice(res.message)
                        }}
                      >
                        <Check size={15} aria-hidden /> Hadir
                      </button>
                    )}

                    {canMarkTidakHadir &&
                      (isTidakHadir ? (
                        <button
                          type="button"
                          className="btn-soft !min-h-[44px] !px-3 text-xs"
                          onClick={async () => {
                            const res = await setGuestAttendance(g.id, 'belum_hadir')
                            flashNotice(res.message)
                          }}
                        >
                          <RotateCcw size={15} aria-hidden /> Pulihkan
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="btn-absent !min-h-[44px] !px-3 text-xs"
                          onClick={async () => {
                            const res = await setGuestAttendance(g.id, 'tidak_hadir')
                            flashNotice(res.message)
                          }}
                        >
                          <UserX size={15} aria-hidden /> Tidak Hadir
                        </button>
                      ))}

                    {canEditGuests && (
                      <>
                        <button
                          type="button"
                          className="btn-soft !min-h-[38px] !px-3 text-xs"
                          onClick={() => {
                            setImporting(false)
                            setEditing(g)
                          }}
                          aria-label={`Ubah ${fullName(g)}`}
                        >
                          <Pencil size={15} /> Ubah
                        </button>

                        {isDeletingThis ? (
                          <div className="inline-flex items-center gap-1 rounded-xl border border-warn-text/45 bg-warn-bg px-2 py-1">
                            <span className="px-1 text-xs font-bold text-warn-text">Hapus?</span>
                            <button
                              type="button"
                              className="rounded-lg bg-warn-text px-2.5 py-1 text-xs font-bold text-white"
                              onClick={async () => {
                                setConfirmDeleteId(null)
                                if (editing !== 'new' && editing?.id === g.id) setEditing(null)
                                const res = await deleteGuest(g.id)
                                flashNotice(res.ok ? `Tamu ${g.name} dihapus` : res.message)
                              }}
                            >
                              Ya
                            </button>
                            <button
                              type="button"
                              className="rounded-lg bg-surface px-2 py-1 text-xs font-bold text-ink"
                              onClick={() => setConfirmDeleteId(null)}
                            >
                              Batal
                            </button>
                          </div>
                        ) : (
                          canSeatedTracking && (
                            <button
                              type="button"
                              className="btn-danger !min-h-[44px] !px-3 text-xs"
                              onClick={() => setConfirmDeleteId(g.id)}
                              aria-label={`Hapus ${fullName(g)}`}
                            >
                              <Trash2 size={15} /> Hapus
                            </button>
                          )
                        )}
                      </>
                    )}
                  </div>
                </div>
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
      </div>
    </div>
  )
}

export type { AttendanceStatus }
