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
  Send,
  Trash2,
  UserX,
  X,
} from 'lucide-react'
import {
  deleteGuest,
  markAllArrivedGuestsSeated,
  markGuestTidakHadir,
  restoreGuestFromTidakHadir,
  setChairSeatedState,
  setSeatedTrackingEnabled,
  submitGuestChangeRequest,
  useArrivals,
  useChairs,
  useChangeRequests,
  useFloorBlocks,
  useGuests,
  useTables,
  useWedding,
  type AttendanceStatus,
  type Chair,
  type Guest,
  type GuestChangeRequest,
  type GuestTier,
  type SeatedState,
} from '../data/repository'
import { canPerform } from '../lib/auth'
import { computeSeatedStats, computeStats, formatTime, fullName, matchesQuery } from '../lib/guests'
import {
  EmptyState,
  FilterPills,
  FullScreenToggleButton,
  GuestPills,
  SearchBar,
  SelectDropdown,
  StatusPill,
} from '../components/ui'
import GuestForm from '../components/GuestForm'

const CsvImportModal = lazy(() => import('../components/CsvImportModal'))

type TierTab = 'Semua' | 'VIP' | 'Reguler' | 'Umum'
const TIER_TABS: { id: TierTab; label: string }[] = [
  { id: 'Semua', label: 'Semua' },
  { id: 'VIP', label: 'VIP' },
  { id: 'Reguler', label: 'Reguler' },
  { id: 'Umum', label: 'Umum' },
]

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
  const wedding = useWedding()
  const changeRequests = useChangeRequests()

  const canEditGuests = canPerform('edit_guests')
  const canMarkTidakHadir = canPerform('mark_tidak_hadir')
  const canRequestChange = canPerform('request_guest_change')
  const canSeatedTracking = canPerform('seated_tracking')
  const isUsherView = !canEditGuests

  const seatedTrackingEnabled = Boolean(wedding?.seatedTrackingEnabled)

  const [query, setQuery] = useState('')
  const deferredQuery = useDeferredValue(query)
  const [tierTab, setTierTab] = useState<TierTab>('Semua')
  const [attendanceFilter, setAttendanceFilter] = useState<AttendanceFilter>('all')
  const [seatFilter, setSeatFilter] = useState<SeatFilter>('all')
  const [category, setCategory] = useState('')
  const [areaFilter, setAreaFilter] = useState<string | null>(null)

  // State panel samping inline (Meja Registrasi) & konfirmasi hapus inline (tanpa modal)
  const [editing, setEditing] = useState<Guest | 'new' | null>(null)
  const [importing, setImporting] = useState(false)
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null)
  const [inlineNotice, setInlineNotice] = useState<string | null>(null)

  // State formulir "Ajukan Perubahan" inline untuk Usher
  const [requestGuestId, setRequestGuestId] = useState<string | null>(null)
  const [reqAttendance, setReqAttendance] = useState<AttendanceStatus>('hadir')
  const [reqPeople, setReqPeople] = useState(2)
  const [reqTier, setReqTier] = useState<GuestTier>('Reguler')
  const [reqNote, setReqNote] = useState('')

  const flashNotice = (msg: string) => {
    setInlineNotice(msg)
    window.setTimeout(() => setInlineNotice((cur) => (cur === msg ? null : cur)), 2800)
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

  // Peta waktu kedatangan terakhir per tamu
  const latestArrivalTimeByGuest = useMemo(() => {
    const m = new Map<string, string>()
    for (const a of arrivals) {
      const prev = m.get(a.guestId)
      if (!prev || a.arrivedAt > prev) m.set(a.guestId, a.arrivedAt)
    }
    return m
  }, [arrivals])

  // Peta kursi per tamu + ringkasan status duduk per tamu
  const chairsByGuest = useMemo(() => {
    const m = new Map<string, Chair[]>()
    for (const c of chairs) {
      if (!c.guestId) continue
      const arr = m.get(c.guestId)
      if (arr) arr.push(c)
      else m.set(c.guestId, [c])
    }
    return m
  }, [chairs])

  // Permintaan perubahan terbaru per tamu
  const latestRequestByGuest = useMemo(() => {
    const m = new Map<string, GuestChangeRequest>()
    for (const r of changeRequests) {
      if (!m.has(r.guestId)) m.set(r.guestId, r)
    }
    return m
  }, [changeRequests])

  const getGuestSeatedSummary = (g: Guest): SeatedState => {
    const myChairs = chairsByGuest.get(g.id) ?? []
    if (myChairs.length === 0) return 'untracked'
    if (myChairs.some((c) => c.seatedState === 'duduk')) return 'duduk'
    if (myChairs.some((c) => c.seatedState === 'sedang_pergi')) return 'sedang_pergi'
    return 'untracked'
  }

  const setAllGuestChairsSeated = async (g: Guest, next: SeatedState) => {
    const myChairs = chairsByGuest.get(g.id) ?? []
    for (const c of myChairs) {
      await setChairSeatedState(c.id, next)
    }
  }

  const list = useMemo(
    () =>
      guests.filter((g) => {
        const gTier = g.tier ?? (g.isVip ? 'VIP' : 'Reguler')
        if (tierTab !== 'Semua' && gTier !== tierTab) return false

        const tLabel = g.tableId ? (tableNameById.get(g.tableId) ?? '') : ''
        const cLabels = (chairsByGuest.get(g.id) ?? []).map((c) => c.label).join(' ')
        if (!matchesQuery(g, deferredQuery, `${tLabel} ${cLabels}`)) return false

        if (category && g.category !== category) return false
        if (areaFilter && g.areaId !== areaFilter) return false

        const isAbsent = g.attendanceStatus === 'tidak_hadir'
        const arrived = isAbsent ? 0 : (stats.arrivedByGuest.get(g.id) ?? 0)
        if (attendanceFilter === 'arrived' && (isAbsent || arrived === 0)) return false
        if (attendanceFilter === 'pending' && (isAbsent || arrived > 0)) return false
        if (attendanceFilter === 'absent' && !isAbsent) return false

        if (seatFilter !== 'all') {
          const myChairs = chairsByGuest.get(g.id) ?? []
          const hasSeat = myChairs.length > 0 || Boolean(g.tableId)
          if (seatFilter === 'assigned' && !hasSeat) return false
          if (seatFilter === 'unassigned' && hasSeat) return false
          if (seatFilter === 'seated_duduk' && !myChairs.some((c) => c.seatedState === 'duduk')) return false
          if (seatFilter === 'seated_pergi' && !myChairs.some((c) => c.seatedState === 'sedang_pergi')) return false
          if (seatFilter === 'seated_belum') {
            if (isAbsent || arrived === 0) return false
            if (myChairs.some((c) => c.seatedState === 'duduk')) return false
          }
        }
        return true
      }),
    [guests, deferredQuery, tierTab, category, areaFilter, attendanceFilter, seatFilter, tableNameById, chairsByGuest, stats.arrivedByGuest],
  )

  const people = list.reduce((s, g) => s + g.peopleInvited, 0)
  const activeArea = areaFilter ? areaById.get(areaFilter) : undefined

  const openInlineRequest = (g: Guest) => {
    if (requestGuestId === g.id) {
      setRequestGuestId(null)
      return
    }
    const isAbsent = g.attendanceStatus === 'tidak_hadir'
    const arrived = isAbsent ? 0 : (stats.arrivedByGuest.get(g.id) ?? 0)
    setRequestGuestId(g.id)
    setReqAttendance(arrived > 0 ? 'tidak_hadir' : 'hadir')
    setReqPeople(g.peopleInvited)
    setReqTier(g.tier ?? (g.isVip ? 'VIP' : 'Reguler'))
    setReqNote('')
  }

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      {/* Baris judul tenang */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-baseline gap-3">
          <h2 className="font-display text-2xl font-semibold text-ink">
            {isUsherView ? 'Tamu & Tempat Duduk' : 'Daftar Tamu'}
          </h2>
          <p className="text-sm font-medium text-mute tabular-nums">
            {list.length} undangan ({people} orang)
            {list.length !== guests.length && ` dari ${guests.length}`}
          </p>
          {inlineNotice && (
            <span
              role="status"
              aria-live="polite"
              className="rounded-full bg-primary-bg px-3 py-0.5 text-xs font-bold text-primary-text"
            >
              {inlineNotice}
            </span>
          )}
        </div>

        {/* Kontrol Kanan sesuai Peran + Mode Layar Penuh */}
        <div className="flex flex-wrap items-center gap-2">
          {canEditGuests ? (
            <>
              <button
                type="button"
                className="btn-soft !min-h-[42px] !px-3.5 text-sm"
                onClick={() => {
                  setEditing(null)
                  setImporting(true)
                }}
              >
                <FileUp size={17} /> Impor CSV
              </button>
              <button
                type="button"
                className="btn-primary !min-h-[42px] !px-4 text-sm"
                onClick={() => {
                  setImporting(false)
                  setEditing('new')
                }}
              >
                <Plus size={18} /> Tambah Tamu
              </button>
            </>
          ) : (
            canSeatedTracking && (
              <>
                <button
                  type="button"
                  role="switch"
                  aria-checked={seatedTrackingEnabled}
                  onClick={() => void setSeatedTrackingEnabled(!seatedTrackingEnabled)}
                  className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border px-3 text-xs font-bold transition-colors ${
                    seatedTrackingEnabled
                      ? 'border-primary-solid bg-primary-bg text-primary-text'
                      : 'border-line bg-surface text-mute hover:text-ink'
                  }`}
                >
                  <Armchair size={14} aria-hidden />
                  {seatedTrackingEnabled
                    ? `Pelacakan Duduk: ${seatedStats.seatedCount}/${seatedStats.arrivedPeople} hadir`
                    : 'Pelacakan Duduk: Mati'}
                </button>
                {seatedTrackingEnabled && seatedStats.arrivedPeople > seatedStats.seatedCount && (
                  <button
                    type="button"
                    onClick={async () => {
                      const updated = await markAllArrivedGuestsSeated()
                      flashNotice(`${updated} kursi tamu hadir ditandai Sudah Duduk`)
                    }}
                    className="btn-tint !min-h-[40px] !px-3 text-xs"
                  >
                    <CheckCheck size={14} aria-hidden /> Semua Hadir Duduk
                  </button>
                )}
              </>
            )
          )}
          <FullScreenToggleButton compact />
        </div>
      </div>

      {/* Bilah Pencarian & Filter */}
      <div className="card space-y-2.5 p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <FilterPills<TierTab> value={tierTab} onChange={setTierTab} options={TIER_TABS} />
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
              <span className="text-xs text-mute">
                Ketuk baris tamu untuk langsung melompat ke kursinya di Denah
              </span>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 items-center gap-2.5 lg:grid-cols-[minmax(19rem,1.8fr)_minmax(0,0.85fr)_minmax(0,0.9fr)_minmax(0,0.85fr)]">
          <SearchBar
            compact
            value={query}
            onChange={setQuery}
            placeholder="Cari nama tamu, meja, kursi, grup, atau catatan…"
          />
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
            value={category}
            onChange={setCategory}
            ariaLabel="Filter grup relasi"
            compact
            options={[
              { value: '', label: 'Semua Grup / Relasi' },
              ...(wedding?.customCategories ?? []).map((c) => ({ value: c, label: c })),
            ]}
          />
        </div>
      </div>

      {/* Area Utama: Daftar Tamu Lebar Penuh (menggulir mandiri) */}
      <div className="grid min-h-0 flex-1 grid-cols-1 gap-3">
        <div className="min-h-0 space-y-2 overflow-y-auto pb-2 [overscroll-behavior:contain]">
          {list.map((g) => {
            const isTidakHadir = g.attendanceStatus === 'tidak_hadir'
            const arrived = isTidakHadir ? 0 : (stats.arrivedByGuest.get(g.id) ?? 0)
            const arrivedAt = !isTidakHadir && arrived > 0 ? latestArrivalTimeByGuest.get(g.id) : undefined
            const areaLabel = g.areaId ? areaById.get(g.areaId)?.label : undefined
            const tName = g.tableId ? tableNameById.get(g.tableId) : undefined
            const myChairs = chairsByGuest.get(g.id) ?? []
            const seatSummaryLabel =
              tName && myChairs.length > 0
                ? `${tName} · ${myChairs.map((c) => c.label).join(', ')}`
                : tName
                  ? tName
                  : myChairs.length > 0
                    ? myChairs.map((c) => c.label).join(', ')
                    : null
            const seatedState = getGuestSeatedSummary(g)
            const latestReq = latestRequestByGuest.get(g.id)
            const isRequestOpen = requestGuestId === g.id
            const isDeletingThis = confirmDeleteId === g.id

            return (
              <div
                key={g.id}
                className={`card cv-row px-4 py-3 ${
                  isTidakHadir ? 'border-absent-text/45 bg-absent-bg/30' : ''
                }`}
              >
                <div className="flex flex-wrap items-center gap-3">
                  {/* Area Utama Baris Tamu: Usher = ketuk untuk lompat ke kursi di Denah; Registrasi = ketuk untuk ubah */}
                  <button
                    type="button"
                    onClick={() => {
                      if (isUsherView) {
                        onJumpToSeat?.(g)
                      } else {
                        setImporting(false)
                        setEditing(g)
                      }
                    }}
                    className="flex min-w-0 flex-1 items-center justify-between gap-3 rounded-xl text-left transition-colors hover:opacity-90"
                    aria-label={isUsherView ? `Lihat kursi ${fullName(g)} di Denah` : `Ubah ${fullName(g)}`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="truncate text-base font-bold text-ink xl:text-lg" title={fullName(g)}>
                          {fullName(g)}
                        </p>
                        {arrivedAt && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-subtle px-2 py-0.5 text-xs font-semibold tabular-nums text-ink">
                            <Clock size={12} aria-hidden /> {formatTime(arrivedAt)}
                          </span>
                        )}
                      </div>

                      <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                        <GuestPills g={g} />
                        {seatSummaryLabel ? (
                          <span className="inline-flex items-center gap-1 rounded-full border border-primary-solid/35 bg-primary-bg/55 px-2.5 py-0.5 text-xs font-bold text-primary-text">
                            <Armchair size={12} aria-hidden />
                            <span className="max-w-[16rem] truncate">{seatSummaryLabel}</span>
                            {isUsherView && <ArrowUpRight size={12} aria-hidden />}
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 rounded-full bg-warn-bg px-2.5 py-0.5 text-xs font-bold text-warn-text">
                            Belum Ada Kursi
                            {isUsherView && <ArrowUpRight size={12} aria-hidden />}
                          </span>
                        )}
                        {areaLabel && (
                          <span className="pill border border-line bg-canvas text-ink">
                            <MapPin size={12} aria-hidden /> {areaLabel}
                          </span>
                        )}
                        {latestReq && (
                          <span
                            className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${
                              latestReq.status === 'menunggu'
                                ? 'bg-warn-bg text-warn-text'
                                : latestReq.status === 'disetujui'
                                  ? 'bg-primary-bg text-primary-text'
                                  : 'border border-line bg-subtle text-mute'
                            }`}
                          >
                            {latestReq.status === 'menunggu'
                              ? 'Permintaan: Menunggu'
                              : latestReq.status === 'disetujui'
                                ? `Disetujui${latestReq.approverName ? ` · ${latestReq.approverName}` : ''}`
                                : `Ditolak${latestReq.approverName ? ` · ${latestReq.approverName}` : ''}`}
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
                      <StatusPill arrived={arrived} invited={g.peopleInvited} attendanceStatus={g.attendanceStatus} />
                      <p className="mt-1 text-xs font-semibold tabular-nums text-mute">{g.peopleInvited} orang</p>
                    </div>
                  </button>

                  {/* KONTROL KHUSUS USHER: Tanpa tombol tandai hadir/tidak hadir! Hanya Pelacakan Duduk 1-Ketuk + Ajukan Perubahan */}
                  {isUsherView && (
                    <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                      {seatedTrackingEnabled && myChairs.length > 0 && !isTidakHadir && (
                        <div
                          className="inline-flex items-center rounded-xl border border-line bg-subtle p-0.5"
                          role="group"
                          aria-label={`Status duduk ${fullName(g)}`}
                        >
                          <button
                            type="button"
                            aria-pressed={seatedState === 'duduk'}
                            onClick={() =>
                              void setAllGuestChairsSeated(g, seatedState === 'duduk' ? 'untracked' : 'duduk')
                            }
                            className={`min-h-[34px] rounded-lg px-2.5 text-xs font-bold transition-colors ${
                              seatedState === 'duduk'
                                ? 'bg-primary-text text-white shadow-soft'
                                : 'text-mute hover:text-ink'
                            }`}
                          >
                            Duduk
                          </button>
                          <button
                            type="button"
                            aria-pressed={seatedState === 'sedang_pergi'}
                            onClick={() =>
                              void setAllGuestChairsSeated(
                                g,
                                seatedState === 'sedang_pergi' ? 'untracked' : 'sedang_pergi',
                              )
                            }
                            className={`min-h-[34px] rounded-lg px-2.5 text-xs font-bold transition-colors ${
                              seatedState === 'sedang_pergi'
                                ? 'border border-primary-text bg-surface text-primary-text shadow-soft'
                                : 'text-mute hover:text-ink'
                            }`}
                          >
                            Pergi
                          </button>
                        </div>
                      )}

                      {canRequestChange && (
                        <button
                          type="button"
                          aria-expanded={isRequestOpen}
                          onClick={() => openInlineRequest(g)}
                          className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border px-3 text-xs font-bold transition-colors ${
                            isRequestOpen
                              ? 'border-primary-solid bg-primary-bg text-primary-text'
                              : 'border-line bg-surface text-ink hover:bg-subtle'
                          }`}
                        >
                          <Send size={13} aria-hidden /> Ajukan Perubahan
                        </button>
                      )}
                    </div>
                  )}

                  {/* KONTROL MEJA REGISTRASI: Tandai Tidak Hadir / Pulihkan + Ubah + Hapus Inline */}
                  {canEditGuests && (
                    <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                      {canMarkTidakHadir &&
                        (isTidakHadir ? (
                          <button
                            type="button"
                            className="btn-soft !min-h-[38px] !px-3 text-xs"
                            onClick={async () => {
                              await restoreGuestFromTidakHadir(g.id)
                              flashNotice(`${fullName(g)} dipulihkan ke Belum Hadir`)
                            }}
                          >
                            <RotateCcw size={15} aria-hidden /> Pulihkan
                          </button>
                        ) : (
                          <button
                            type="button"
                            className="btn-absent !min-h-[38px] !px-3 text-xs"
                            onClick={async () => {
                              await markGuestTidakHadir(g.id)
                              flashNotice(`${fullName(g)} ditandai Tidak Hadir`)
                            }}
                          >
                            <UserX size={15} aria-hidden /> Tidak Hadir
                          </button>
                        ))}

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
                              await deleteGuest(g.id)
                              flashNotice(`Tamu ${g.name} dihapus`)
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
                        <button
                          type="button"
                          className="btn-danger !min-h-[38px] !px-3 text-xs"
                          onClick={() => setConfirmDeleteId(g.id)}
                          aria-label={`Hapus ${fullName(g)}`}
                        >
                          <Trash2 size={15} /> Hapus
                        </button>
                      )}
                    </div>
                  )}
                </div>

                {/* Formulir Inline "Ajukan Perubahan" untuk Usher (tanpa modal / tanpa layout shift mendadak keluar layar) */}
                {isUsherView && isRequestOpen && (
                  <form
                    onSubmit={async (e) => {
                      e.preventDefault()
                      await submitGuestChangeRequest({
                        guestId: g.id,
                        requestedAttendance: reqAttendance,
                        requestedArrivedCount: reqAttendance === 'hadir' ? reqPeople : undefined,
                        requestedPeopleInvited: reqPeople,
                        requestedTier: reqTier,
                        note: reqNote,
                      })
                      setRequestGuestId(null)
                      flashNotice(`Permintaan perubahan untuk ${fullName(g)} dikirim ke Meja Registrasi`)
                    }}
                    className="mt-3 grid grid-cols-1 items-end gap-2.5 rounded-xl border border-primary-solid/35 bg-primary-bg/25 p-3 md:grid-cols-[1.1fr_0.75fr_0.85fr_1.4fr_auto]"
                  >
                    <div>
                      <span className="mb-1 block text-[11px] font-bold text-mute">
                        Status Kehadiran
                      </span>
                      <SelectDropdown<AttendanceStatus>
                        compact
                        ariaLabel="Usulan status kehadiran"
                        value={reqAttendance}
                        onChange={setReqAttendance}
                        options={[
                          { value: 'hadir', label: 'Hadir' },
                          { value: 'tidak_hadir', label: 'Tidak Hadir' },
                          { value: 'belum_hadir', label: 'Belum Hadir' },
                        ]}
                      />
                    </div>

                    <div>
                      <label className="mb-1 block text-[11px] font-bold text-mute" htmlFor={`req-pax-${g.id}`}>
                        Jumlah Orang
                      </label>
                      <input
                        id={`req-pax-${g.id}`}
                        type="number"
                        min={1}
                        max={50}
                        value={reqPeople}
                        onChange={(e) => setReqPeople(Math.max(1, parseInt(e.target.value, 10) || 1))}
                        className="field !min-h-[42px] !py-1 text-xs font-bold tabular-nums"
                      />
                    </div>

                    <div>
                      <span className="mb-1 block text-[11px] font-bold text-mute">
                        Kategori
                      </span>
                      <SelectDropdown<GuestTier>
                        compact
                        ariaLabel="Usulan kategori tamu"
                        value={reqTier}
                        onChange={setReqTier}
                        options={[
                          { value: 'VIP', label: 'VIP' },
                          { value: 'Reguler', label: 'Reguler' },
                          { value: 'Umum', label: 'Umum' },
                        ]}
                      />
                    </div>

                    <div>
                      <label className="mb-1 block text-[11px] font-bold text-mute" htmlFor={`req-note-${g.id}`}>
                        Catatan untuk Registrasi (opsional)
                      </label>
                      <input
                        id={`req-note-${g.id}`}
                        type="text"
                        value={reqNote}
                        onChange={(e) => setReqNote(e.target.value)}
                        placeholder="Contoh: sudah duduk di Meja VIP 1…"
                        className="field !min-h-[42px] !py-1 text-xs"
                      />
                    </div>

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setRequestGuestId(null)}
                        className="btn-soft !min-h-[38px] !px-3 text-xs"
                      >
                        Batal
                      </button>
                      <button type="submit" className="btn-primary !min-h-[38px] !px-3.5 text-xs">
                        <Check size={14} aria-hidden /> Kirim
                      </button>
                    </div>
                  </form>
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
                    : 'Daftar tamu akan muncul setelah ditambahkan oleh Meja Registrasi atau Admin EO.'
              }
            />
          )}
        </div>

        {/* Dialog Modal Tambah / Ubah Tamu & Impor CSV */}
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
