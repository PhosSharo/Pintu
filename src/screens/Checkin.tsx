/**
 * Layar Pintu — meja registrasi.
 *
 * Dirancang untuk antrean nyata: 300–800 tamu, keluarga datang bergelombang,
 * nama panjang bergelar, venue ramai dan redup.
 *
 * Dua wajah di layar yang sama:
 * 1. Meja kerja — cari tamu, konfirmasi jumlah orang, catat hadir, batalkan.
 * 2. Layar Sapaan — satu kartu tenang untuk menyambut tamu; pemindai kode batang
 *    (keyboard-wedge) langsung tercatat, kamera/manual tetap mungkin.
 *
 * Semua jumlah orang dikonfirmasi dengan chip besar (bukan stepper kecil),
 * sehingga satu ketukan sudah cukup untuk kasus paling umum.
 */
import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowRight,
  CheckCircle2,
  ChevronRight,
  Crown,
  History,
  MapPin,
  RotateCcw,
  ScanLine,
  Undo2,
  UserPlus,
  UserX,
  Users,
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
  useDefaultTierId,
  useEventSnapshot,
  useFloorBlocks,
  useGuests,
  useTables,
  useTiers,
  type Guest,
} from '../data/repository'
import { createWalkIn, seatGuestAtTable } from '../data/actions'
import { useCan } from '../lib/permissions'
import { computeStats, computeTableLoads, fullName, matchesQuery } from '../lib/guests'
import { formatTime, relativeTime } from '../lib/format'
import { scanner, type ScanListener } from '../services/scanner'
import {
  EmptyState,
  FilterPills,
  GuestPills,
  SearchBar,
  SelectDropdown,
  StatusPill,
  Stepper,
  TableBadge,
} from '../components/ui'
import { SeatIcon } from '../icons'
import type { Tab } from '../components/AppChrome'

type StatusFilter = 'all' | 'pending' | 'arrived' | 'absent'
const ALL = 'all'

export default function Checkin({
  onNavigate,
  areaFilterRequest,
  onClearAreaFilter,
}: {
  onNavigate: (tab: Tab) => void
  areaFilterRequest?: { areaId: string; seq: number } | null
  onClearAreaFilter?: () => void
}) {
  const guests = useGuests()
  const tables = useTables()
  const chairs = useChairs()
  const blocks = useFloorBlocks()
  const arrivals = useArrivals()
  const categories = useCategories()
  const { globalSnapshotName, eventId, isStale } = useEventSnapshotWithName()

  const canManageSeating = useCan('manage_seating')
  const canMarkTidakHadir = useCan('mark_tidak_hadir')
  const canCheckIn = useCan('checkin_guest')

  const searchRef = useRef<HTMLInputElement>(null)

  const [query, setQuery] = useState('')
  const [categoryFilter, setCategoryFilter] = useState<string>(ALL)
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all')
  const [areaFilter, setAreaFilter] = useState<string | null>(null)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [override, setOverride] = useState<{ key: string; n: number } | null>(null)
  const [walkIn, setWalkIn] = useState<string | null>(null)
  const [inlineFeedback, setInlineFeedback] = useState<{ text: string; undo?: () => Promise<void> } | null>(null)
  const [greetingOpen, setGreetingOpen] = useState(false)

  const flashInline = (text: string, undo?: () => Promise<void>) => setInlineFeedback({ text, undo })

  useEffect(() => {
    if (areaFilterRequest) {
      setAreaFilter(areaFilterRequest.areaId)
      onClearAreaFilter?.()
    }
  }, [areaFilterRequest, onClearAreaFilter])

  const deferredQuery = useDeferredValue(query)
  const stats = useMemo(() => computeStats(guests, arrivals), [guests, arrivals])
  const loads = useMemo(() => computeTableLoads(tables, guests), [tables, guests])
  const tableName = useMemo(() => new Map(tables.map((t) => [t.id, t.name])), [tables])
  const chairLabel = useMemo(() => new Map(chairs.map((c) => [c.id, c.label])), [chairs])
  const areaById = useMemo(
    () => new Map(blocks.filter((b) => b.elementType === 'area').map((b) => [b.id, b])),
    [blocks],
  )
  const guestById = useMemo(() => new Map(guests.map((g) => [g.id, g])), [guests])

  const lastArrivedAt = useMemo(() => {
    const m = new Map<string, string>()
    for (const a of arrivals) if (!m.has(a.guestId)) m.set(a.guestId, a.arrivedAt)
    return m
  }, [arrivals])

  const list = useMemo(() => {
    const out = guests.filter((g) => {
      if (categoryFilter !== ALL && g.categoryId !== categoryFilter) return false
      if (areaFilter && g.areaId !== areaFilter) return false
      if (!matchesQuery(g, deferredQuery)) return false
      const isAbsent = g.attendanceStatus === 'tidak_hadir'
      const a = isAbsent ? 0 : (stats.arrivedByGuest.get(g.id) ?? 0)
      if (statusFilter === 'pending') return a === 0 && !isAbsent
      if (statusFilter === 'arrived') return a > 0 && !isAbsent
      if (statusFilter === 'absent') return isAbsent
      return true
    })
    if (statusFilter === 'arrived') {
      out.sort((a, b) => (lastArrivedAt.get(b.id) ?? '').localeCompare(lastArrivedAt.get(a.id) ?? ''))
    }
    return out
  }, [guests, deferredQuery, categoryFilter, statusFilter, areaFilter, stats, lastArrivedAt])

  const soleMatch = query.trim() && deferredQuery === query && list.length === 1 ? list[0] : null
  const selected = (selectedId ? guestById.get(selectedId) : undefined) ?? soleMatch ?? null
  const selectedArrived =
    selected && selected.attendanceStatus !== 'tidak_hadir' ? (stats.arrivedByGuest.get(selected.id) ?? 0) : 0

  const countKey = selected ? `${selected.id}:${selectedArrived}` : ''
  const defaultCount = selected ? Math.max(0, selected.peopleInvited - selectedArrived) : 1
  const count = override?.key === countKey ? override.n : defaultCount
  const setCount = (n: number) => setOverride({ key: countKey, n })

  const lastArrival = arrivals[0]
  const lastGuest = lastArrival ? guestById.get(lastArrival.guestId) : undefined

  const readyForNext = useCallback(() => {
    const hadFocus = document.activeElement === searchRef.current
    setSelectedId(null)
    setQuery('')
    if (hadFocus) searchRef.current?.focus()
  }, [])

  const doCheckIn = useCallback(
    async (guest: Guest, people: number) => {
      if (people < 1) return { ok: false as const }
      if (isStale) {
        flashInline('Tidak ada koneksi. Sambungkan tablet sebelum mencatat kehadiran.')
        return { ok: false as const }
      }
      const guestLabel = fullName(guest)
      const res = await checkIn({ guests, arrivals }, guest.id, people)
      if (!res.ok) {
        flashInline(res.message)
        return { ok: false as const }
      }
      if (res.conflict) {
        // Perangkat lain lebih dulu mencatat kehadiran: jangan timpa, tampilkan siapa & kapan.
        flashInline(
          `${guestLabel} sudah dicatat hadir oleh ${res.conflict.confirmedBy || 'perangkat lain'} pukul ${formatTime(res.conflict.confirmedAt)}.`,
        )
        readyForNext()
        return { ok: true as const, conflict: true }
      }
      const arrivalId = res.arrivalId
      flashInline(
        `${guestLabel} hadir (${res.message.match(/\((\d+) orang\)/)?.[1] ?? people} orang)`,
        arrivalId
          ? async () => {
              await undoCheckIn(arrivalId)
              flashInline('Check-in dibatalkan')
            }
          : undefined,
      )
      readyForNext()
      return { ok: true as const }
    },
    [arrivals, guests, isStale, readyForNext],
  )

  const doUndoLast = async () => {
    if (!lastArrival) return
    const res = await undoCheckIn(lastArrival.id)
    flashInline(res.message)
  }

  /** Pemindaian kode: anggap sebagai kata kunci pencarian, bukan rahasia. */
  const handleScan = useCallback(
    (raw: string) => {
      const value = scanner.normalizeScanValue(raw)
      if (!value) return
      setGreetingOpen(true)
      setCategoryFilter(ALL)
      setStatusFilter('all')
      setAreaFilter(null)
      setSelectedId(null)
      setQuery(value)
      const matches = guests.filter((g) => matchesQuery(g, value))
      if (matches.length === 1) {
        const g = matches[0]
        if (g.attendanceStatus === 'tidak_hadir') {
          flashInline(`${fullName(g)} berstatus tidak hadir. Pulihkan dulu di panel kanan.`)
          return
        }
        const remaining = Math.max(1, g.peopleInvited - (stats.arrivedByGuest.get(g.id) ?? 0))
        setSelectedId(g.id)
        void doCheckIn(g, remaining)
      }
    },
    [guests, stats.arrivedByGuest, doCheckIn],
  )

  const pct = stats.totalInvited ? Math.min(1, stats.totalArrived / stats.totalInvited) : 0
  const activeArea = areaFilter ? areaById.get(areaFilter) : undefined
  const hasAnyData = guests.length > 0 || tables.length > 0

  const categoryFilters = useMemo(
    () => [{ id: ALL, label: 'Semua' }, ...categories.map((c) => ({ id: c.id, label: c.name }))],
    [categories],
  )

  if (!hasAnyData) {
    return (
      <div className="mx-auto flex h-full w-full max-w-2xl flex-col justify-center gap-5 overflow-y-auto py-4">
        <div>
          <h2 className="font-display text-3xl font-semibold leading-tight">
            Selamat bertugas. Mari siapkan acaranya.
          </h2>
          <p className="mt-1.5 text-base text-mute">
            Semua data tersimpan di server acara, jadi setiap tablet melihat daftar tamu yang sama.
          </p>
        </div>

        <ol className="card divide-y divide-line">
          {[
            { title: 'Masukkan daftar tamu', hint: 'Ketik satu per satu, atau impor dari berkas CSV Excel.' },
            { title: 'Atur meja', hint: 'Buat meja lalu tempatkan tamu di Denah atau Meja.' },
            { title: 'Check-in di pintu', hint: 'Cari nama, lihat nomor meja, tandai hadir — atau nyalakan pemindai.' },
          ].map((s, i) => (
            <li key={s.title} className="flex items-center gap-4 px-5 py-3.5">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary-bg text-base font-bold text-primary-text">
                {i + 1}
              </span>
              <div className="min-w-0">
                <p className="text-base font-semibold">{s.title}</p>
                <p className="text-sm text-mute">{s.hint}</p>
              </div>
            </li>
          ))}
        </ol>

        <div className="flex flex-wrap gap-2.5">
          <button className="btn-primary min-h-[52px]" onClick={() => onNavigate('tamu')}>
            <UserPlus size={20} aria-hidden /> Tambah Tamu
          </button>
          {canManageSeating && (
            <button className="btn-soft min-h-[52px]" onClick={() => onNavigate('denah')}>
              <SeatIcon size={20} /> Buka Denah
            </button>
          )}
        </div>
        {eventId && (
          <button
            className="self-start text-sm font-semibold text-primary-text underline underline-offset-4"
            onClick={() => setWalkIn('')}
          >
            Ada tamu tanpa undangan? Catat sebagai walk-in
          </button>
        )}
        {walkIn !== null && eventId && (
          <WalkInForm
            key={walkIn}
            initialName={walkIn}
            eventId={eventId}
            canManageSeating={canManageSeating}
            onCancel={() => setWalkIn(null)}
            onDone={(name, people, undo) => {
              setWalkIn(null)
              setQuery('')
              flashInline(`Walk-in ${name} hadir (${people} orang)`, undo)
            }}
          />
        )}
      </div>
    )
  }

  return (
    <div className={`flex h-full min-h-0 flex-col gap-3 ${greetingOpen ? '' : ''}`}>
      {greetingOpen ? (
        <GreetingScreen
          eventName={globalSnapshotName}
          guests={guests}
          query={query}
          onQueryChange={(v) => {
            setQuery(v)
            setSelectedId(null)
          }}
          selected={selected}
          arrived={selectedArrived}
          count={count}
          setCount={setCount}
          tableName={selected?.tableId ? tableName.get(selected.tableId) : undefined}
          chairNames={selected ? selected.chairIds.map((cid) => chairLabel.get(cid) ?? cid) : []}
          categoryLabel={selected?.category}
          canCheckIn={canCheckIn}
          disabled={isStale}
          feedback={inlineFeedback}
          onCheckIn={() => selected && void doCheckIn(selected, count)}
          onUndo={async () => {
            const fn = inlineFeedback?.undo
            setInlineFeedback(null)
            await fn?.()
          }}
          onClose={() => {
            setGreetingOpen(false)
            setQuery('')
            setSelectedId(null)
          }}
          onScan={handleScan}
          onAddWalkIn={
            canCheckIn
              ? () => {
                  setGreetingOpen(false)
                  setWalkIn(query.trim())
                }
              : undefined
          }
        />
      ) : (
        <div className="grid min-h-0 flex-1 grid-cols-1 gap-3 overflow-y-auto pr-0.5 md:landscape:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)] md:landscape:overflow-hidden md:landscape:pr-0 lg:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)] lg:overflow-hidden lg:pr-0">
          {/* Kiri: pencarian, walk-in, dan daftar tamu */}
          <section
            className="card flex min-h-[22rem] max-h-[56dvh] flex-col gap-2.5 p-3.5 md:landscape:min-h-0 md:landscape:max-h-none lg:min-h-0 lg:max-h-none"
            aria-label="Cari tamu"
          >
              <div className="flex items-center gap-2">
                <SearchBar
                  className="flex-1"
                  inputRef={searchRef}
                  value={query}
                  onChange={(v) => {
                    setQuery(v)
                    setSelectedId(null)
                  }}
                  onEnter={() => {
                    if (list[0]) setSelectedId(list[0].id)
                  }}
                  placeholder="Cari nama, gelar, meja, atau catatan…"
                />
                {canCheckIn && (
                  <button
                    type="button"
                    onClick={() => setGreetingOpen(true)}
                    className="btn-soft !min-h-[46px] shrink-0 !px-3.5 text-sm"
                    title="Layar sapaan besar untuk antrean cepat"
                  >
                    <ScanLine size={18} aria-hidden /> Sapaan
                  </button>
                )}
                {canCheckIn && (
                  <button
                    type="button"
                    className="btn-tint !min-h-[46px] shrink-0 !px-3.5 text-sm"
                    onClick={() => setWalkIn(query.trim())}
                  >
                    <UserPlus size={18} aria-hidden /> Walk-in
                  </button>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <FilterPills<string> value={categoryFilter} onChange={setCategoryFilter} options={categoryFilters} />
                <SelectDropdown<StatusFilter>
                  value={statusFilter}
                  onChange={setStatusFilter}
                  ariaLabel="Filter kehadiran"
                  compact
                  className="w-40"
                  options={[
                    { value: 'all', label: 'Semua status' },
                    { value: 'pending', label: 'Belum hadir' },
                    { value: 'arrived', label: 'Hadir' },
                    { value: 'absent', label: 'Tidak hadir' },
                  ]}
                />
                {statusFilter === 'arrived' && (
                  <span className="inline-flex items-center gap-1.5 rounded-lg bg-subtle px-2.5 py-1.5 text-xs font-semibold text-mute">
                    Terbaru lebih dulu
                  </span>
                )}
              </div>

              {activeArea && (
                <div className="flex items-center justify-between rounded-xl bg-primary-bg px-3 py-2 text-xs font-bold text-primary-text">
                  <span className="inline-flex min-w-0 items-center gap-1.5">
                    <MapPin size={14} className="shrink-0" aria-hidden />
                    <span className="truncate">Area: {activeArea.label}</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => setAreaFilter(null)}
                    className="ml-2 shrink-0 rounded-lg p-1 hover:bg-surface/60"
                    aria-label="Hapus filter area"
                  >
                    <X size={14} aria-hidden />
                  </button>
                </div>
              )}

              <div className="-mx-1 min-h-0 flex-1 space-y-1.5 overflow-y-auto px-1 pb-1 [overscroll-behavior:contain]">
                {list.map((g) => {
                  const isAbsent = g.attendanceStatus === 'tidak_hadir'
                  const a = isAbsent ? 0 : (stats.arrivedByGuest.get(g.id) ?? 0)
                  const active = g.id === selected?.id && walkIn === null
                  return (
                    <button
                      key={g.id}
                      type="button"
                      onClick={() => {
                        setWalkIn(null)
                        setSelectedId(g.id)
                      }}
                      aria-pressed={active}
                      className={`cv-row flex min-h-[72px] w-full items-center gap-3 rounded-xl border px-3.5 py-2.5 text-left transition-[transform,background-color,border-color] duration-150 active:scale-[0.99] ${
                        active
                          ? 'border-primary-solid bg-subtle ring-2 ring-primary-solid'
                          : isAbsent
                            ? 'border-absent-text/40 bg-absent-bg/30 hover:bg-absent-bg/50'
                            : 'border-line bg-surface hover:bg-subtle'
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-base font-semibold" title={fullName(g)}>
                          {fullName(g)}
                        </p>
                        <div className="mt-1 flex flex-wrap items-center gap-1.5">
                          <GuestPills g={g} />
                          {g.tableId && <TableBadge name={tableName.get(g.tableId)} />}
                          {!g.tableId && g.chairIds.length > 0 && (
                            <span className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-mute">
                              <SeatIcon size={13} /> Kursi lepas
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="flex shrink-0 flex-col items-end gap-1">
                        <StatusPill
                          arrived={a}
                          invited={g.peopleInvited}
                          attendanceStatus={g.attendanceStatus}
                          arrivedAt={a > 0 ? lastArrivedAt.get(g.id) : undefined}
                        />
                        {!isAbsent && (
                          <span className="text-xs font-semibold text-mute tabular-nums">{g.peopleInvited} orang</span>
                        )}
                      </div>
                      <ChevronRight className="shrink-0 text-mute" size={18} aria-hidden />
                    </button>
                  )
                })}

                {list.length === 0 && guests.length > 0 && (
                  <>
                    {query.trim() && canCheckIn ? (
                      <button
                        type="button"
                        onClick={() => setWalkIn(query.trim())}
                        className="flex min-h-[84px] w-full items-center gap-3.5 rounded-xl border-2 border-dashed border-primary-solid bg-primary-bg px-4 py-3 text-left text-primary-text transition-transform active:scale-[0.99]"
                      >
                        <UserPlus size={26} className="shrink-0" aria-hidden />
                        <span className="min-w-0 flex-1">
                          <span className="block text-xs font-semibold">Tidak ada tamu yang cocok</span>
                          <span className="block truncate text-lg font-bold">
                            Tambah walk-in: “{query.trim()}”
                          </span>
                        </span>
                        <ArrowRight size={20} aria-hidden />
                      </button>
                    ) : (
                      <EmptyState
                        title="Tidak ada tamu di filter ini"
                        hint="Ganti kategori atau status untuk melihat tamu lainnya."
                      />
                    )}
                  </>
                )}
                {list.length === 0 && guests.length === 0 && (
                  <EmptyState
                    title="Belum ada tamu"
                    hint="Tamu tanpa undangan bisa langsung dicatat lewat tombol Walk-in."
                  />
                )}
              </div>
            </section>

          {/* Kanan: ringkasan pintu, rincian tamu/walk-in, dan kedatangan terbaru */}
          <div className="flex min-h-0 flex-col gap-3">
            <div className="card grid shrink-0 grid-cols-2 gap-x-4 gap-y-2 px-4 py-3 sm:grid-cols-4 md:landscape:grid-cols-2 xl:grid-cols-4">
              <div className="min-w-0">
                <p className="text-[11px] font-semibold text-mute">Total hadir</p>
                <p className="font-display text-2xl font-semibold leading-tight tabular-nums">
                  {stats.totalArrived}
                  <span className="ml-1 text-sm font-medium text-mute">/ {stats.totalInvited} orang</span>
                </p>
                <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-subtle" aria-hidden>
                  <div
                    className="h-full origin-left rounded-full bg-primary-solid transition-transform duration-300"
                    style={{ transform: `scaleX(${pct})` }}
                  />
                </div>
              </div>
              <div className="min-w-0">
                <p className="text-[11px] font-semibold text-mute">Undangan hadir</p>
                <p className="font-display text-2xl font-semibold leading-tight tabular-nums">
                  {stats.invitedGuestsArrived}
                  <span className="ml-1 text-sm font-medium text-mute">/ {stats.invitedGuests} undangan</span>
                </p>
              </div>
              <div className="min-w-0">
                <p className="text-[11px] font-semibold text-mute">Walk-in</p>
                <p className="font-display text-2xl font-semibold leading-tight tabular-nums">
                  {stats.walkInPeople}
                  <span className="ml-1 text-sm font-medium text-mute">orang</span>
                </p>
              </div>
              <div className="min-w-0">
                <p className="text-[11px] font-semibold text-mute">Tidak hadir</p>
                <p className="font-display text-2xl font-semibold leading-tight tabular-nums text-absent-text">
                  {stats.tidakHadirGuests}
                  <span className="ml-1 text-sm font-medium text-mute">({stats.tidakHadirPeople} org)</span>
                </p>
              </div>
            </div>

            {/* Rincian tamu / walk-in + check-in terbaru */}
            <section
              className="card flex min-h-[20rem] flex-1 flex-col overflow-hidden md:landscape:min-h-0 lg:min-h-0"
              aria-label="Panel check-in"
            >
              <div className="min-h-0 flex-1 overflow-y-auto p-4 [overscroll-behavior:contain]">
                {walkIn !== null && eventId ? (
                  <WalkInForm
                    key={walkIn}
                    initialName={walkIn}
                    eventId={eventId}
                    canManageSeating={canManageSeating}
                    onCancel={() => setWalkIn(null)}
                    onDone={(name, people, undo) => {
                      setWalkIn(null)
                      setQuery('')
                      flashInline(`Walk-in ${name} hadir (${people} orang)`, undo)
                    }}
                  />
                ) : selected ? (
                  <GuestPanel
                    guest={selected}
                    tableName={selected.tableId ? tableName.get(selected.tableId) : undefined}
                    chairNames={selected.chairIds.map((cid) => chairLabel.get(cid) ?? cid)}
                    areaLabel={selected.areaId ? areaById.get(selected.areaId)?.label : undefined}
                    arrived={selectedArrived}
                    count={count}
                    setCount={setCount}
                    loads={loads}
                    canManageSeating={canManageSeating}
                    canMarkTidakHadir={canMarkTidakHadir}
                    canCheckIn={canCheckIn}
                    disabled={isStale}
                    history={(stats.arrivalsByGuest.get(selected.id) ?? [])
                      .slice()
                      .sort((a, b) => b.arrivedAt.localeCompare(a.arrivedAt))}
                    onCheckIn={() => void doCheckIn(selected, count)}
                    onReset={() => {
                      setSelectedId(null)
                      setQuery('')
                      searchRef.current?.focus()
                    }}
                    onAssign={async (tableId) => {
                      const res = await seatGuestAtTable({ chairs, guests, tables }, selected.id, tableId)
                      flashInline(res.message)
                    }}
                    onMarkTidakHadir={async () => {
                      const res = await setGuestAttendance(selected.id, 'tidak_hadir')
                      flashInline(res.message)
                    }}
                    onRestoreTidakHadir={async () => {
                      const res = await setGuestAttendance(selected.id, 'belum_hadir')
                      flashInline(res.message)
                    }}
                    onUndo={async (id) => {
                      const res = await undoCheckIn(id)
                      flashInline(res.message)
                    }}
                  />
                ) : (
                  <div className="flex h-full flex-col items-center justify-center gap-2.5 px-6 text-center">
                    <Users size={40} strokeWidth={1.5} className="text-mute" aria-hidden />
                    <p className="font-display text-xl font-semibold text-ink">Siap menyambut tamu</p>
                    <p className="max-w-xs text-sm text-mute">
                      Ketik nama tamu di kiri. Bila hanya satu yang cocok, rinciannya langsung tampil di sini dan
                      tombol Tandai Hadir siap ditekan.
                    </p>
                    {canCheckIn && (
                      <button
                        type="button"
                        onClick={() => setGreetingOpen(true)}
                        className="btn-tint mt-1.5 !min-h-[48px]"
                      >
                        <ScanLine size={18} aria-hidden /> Buka layar sapaan
                      </button>
                    )}
                  </div>
                )}
              </div>

              {/* Bilah status tenang: pembaruan terbaru + batalkan. */}
              <div className="flex shrink-0 items-center gap-3 border-t border-line bg-subtle px-4 py-2.5">
                <History size={18} className="shrink-0 text-mute" aria-hidden />
                <div className="min-w-0 flex-1">
                  {inlineFeedback ? (
                    <>
                      <p className="text-[11px] font-bold text-primary-text">Pembaruan terbaru</p>
                      <p className="truncate text-sm font-semibold text-ink">{inlineFeedback.text}</p>
                    </>
                  ) : (
                    <>
                      <p className="text-[11px] font-semibold text-mute">Check-in terakhir</p>
                      {lastArrival ? (
                        <p className="truncate text-sm font-semibold">
                          {lastGuest ? fullName(lastGuest) : 'Tamu dihapus'}, {lastArrival.peopleArrived} orang,{' '}
                          {formatTime(lastArrival.arrivedAt)} · {relativeTime(lastArrival.arrivedAt)}
                        </p>
                      ) : (
                        <p className="text-sm text-mute">Belum ada check-in</p>
                      )}
                    </>
                  )}
                </div>
                {inlineFeedback?.undo ? (
                  <button
                    type="button"
                    className="btn-soft !min-h-[40px] shrink-0 !px-3 text-sm"
                    onClick={async () => {
                      const fn = inlineFeedback.undo
                      setInlineFeedback(null)
                      await fn?.()
                    }}
                  >
                    <Undo2 size={16} aria-hidden /> Batalkan
                  </button>
                ) : (
                  <button
                    type="button"
                    className="btn-soft !min-h-[40px] shrink-0 !px-3 text-sm"
                    onClick={() => void doUndoLast()}
                    disabled={!lastArrival}
                  >
                    <Undo2 size={16} aria-hidden /> Undo
                  </button>
                )}
              </div>
            </section>
          </div>
        </div>
      )}
    </div>
  )
}

/* --------------------------- Layar sapaan --------------------------- */

/**
 * Satu kartu besar untuk antrean: nama, meja, jumlah orang, satu tombol.
 * Pemindai kode batang (keyboard-wedge) dipantau di level jendela; hasilnya
 * dianggap kata kunci pencarian lalu langsung dicatat bila tunggal.
 */
function GreetingScreen({
  eventName,
  guests,
  query,
  onQueryChange,
  selected,
  arrived,
  count,
  setCount,
  tableName,
  chairNames,
  categoryLabel,
  canCheckIn,
  disabled,
  feedback,
  onCheckIn,
  onUndo,
  onClose,
  onScan,
  onAddWalkIn,
}: {
  eventName: string
  guests: Guest[]
  query: string
  onQueryChange: (v: string) => void
  selected: Guest | null
  arrived: number
  count: number
  setCount: (n: number) => void
  tableName?: string
  chairNames: string[]
  categoryLabel?: string
  canCheckIn: boolean
  disabled: boolean
  feedback: { text: string; undo?: () => Promise<void> } | null
  onCheckIn: () => void
  onUndo: () => Promise<void>
  onClose: () => void
  onScan: (value: string) => void
  onAddWalkIn?: () => void
}) {
  const inputRef = useRef<HTMLInputElement>(null)
  const [scanNotice, setScanNotice] = useState(false)

  useEffect(() => {
    const listener: ScanListener = (value) => {
      setScanNotice(true)
      onScan(value)
    }
    const stop = scanner.watchKeyboard(listener)
    return stop
  }, [onScan])

  useEffect(() => {
    if (!scanNotice) return
    const id = window.setTimeout(() => setScanNotice(false), 3200)
    return () => window.clearTimeout(id)
  }, [scanNotice])

  useEffect(() => {
    inputRef.current?.focus()
  }, [])

  const matches = useMemo(
    () => (query.trim() ? guests.filter((g) => matchesQuery(g, query)).slice(0, 5) : []),
    [guests, query],
  )

  const isAbsent = selected?.attendanceStatus === 'tidak_hadir'
  const remaining = selected ? Math.max(0, selected.peopleInvited - arrived) : 0

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* Bar tipis: keluar kembali ke meja kerja. */}
      <div className="hidden shrink-0 items-center justify-between gap-2 pb-2 sm:flex">
        <div className="min-w-0">
          <p className="text-[11px] font-semibold text-mute">Layar sapaan · {eventName}</p>
          <p className="text-xs text-mute">
            Pindai kode undangan atau ketik nama. Pemindai papan ketik langsung tercatat.
          </p>
        </div>
        <button type="button" onClick={onClose} className="btn-soft !min-h-[44px] shrink-0 !px-3 text-sm">
          <X size={16} aria-hidden /> Tutup
        </button>
      </div>

      {/* Kontrol keluar selalu terjangkau di layar sempit (header chrome sudah ringkas). */}
      <div className="flex shrink-0 items-center justify-between gap-2 pb-2 sm:hidden">
        <p className="min-w-0 truncate text-xs font-semibold text-mute">
          Layar sapaan · pindai atau ketik nama
        </p>
        <button type="button" onClick={onClose} className="btn-soft !min-h-[44px] shrink-0 !px-3 text-sm">
          <X size={16} aria-hidden /> Tutup
        </button>
      </div>

      <div className="card flex min-h-0 flex-1 flex-col overflow-y-auto p-5 [overscroll-behavior:contain]">
        <div className="mx-auto flex w-full max-w-2xl flex-1 flex-col justify-center gap-4 py-2">
          <div>
            <div className="relative">
              <ScanLine
                size={22}
                className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-primary-text"
                aria-hidden
              />
              <input
                ref={inputRef}
                type="search"
                value={query}
                onChange={(e) => onQueryChange(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && selected && canCheckIn && !isAbsent) {
                    e.preventDefault()
                    onCheckIn()
                  }
                }}
                placeholder="Pindai kode atau ketik nama tamu…"
                autoComplete="off"
                spellCheck={false}
                enterKeyHint="done"
                aria-label="Pindai kode atau cari nama tamu"
                className="field !min-h-[64px] !pl-14 !text-xl font-semibold [&::-webkit-search-cancel-button]:hidden"
              />
            </div>
            {scanNotice && (
              <p className="mt-1.5 text-xs font-semibold text-primary-text">Kode terbaca dari pemindai.</p>
            )}
          </div>

          {selected ? (
            <div className="animate-pop space-y-3.5">
              <div
                className={`rounded-3xl px-5 py-5 text-center ${
                  isAbsent ? 'bg-absent-bg text-absent-text' : 'bg-primary-bg text-primary-text'
                }`}
              >
                <p className="text-xs font-bold opacity-80">
                  {isAbsent ? 'Tamu berstatus tidak hadir' : 'Nama tamu'}
                </p>
                <h2 className="mt-1 font-display text-[clamp(1.9rem,4.6vw,3rem)] font-bold leading-tight [overflow-wrap:anywhere]">
                  {fullName(selected)}
                </h2>
                <div className="mt-2 flex flex-wrap items-center justify-center gap-1.5 text-ink">
                  <GuestPills g={selected} />
                  <span className="pill bg-surface text-ink">
                    {arrived > 0 ? `Hadir ${arrived}/${selected.peopleInvited}` : `${selected.peopleInvited} orang`}
                  </span>
                </div>
              </div>

              {(tableName || chairNames.length > 0) && (
                <div className={`rounded-3xl px-5 py-4 text-center text-white ${isAbsent ? 'bg-absent-solid' : 'bg-primary-text'}`}>
                  <p className="flex items-center justify-center gap-2 text-sm font-semibold opacity-90">
                    <SeatIcon size={18} /> Antar ke tempat duduk
                  </p>
                  <p className="font-display text-[clamp(1.6rem,4vw,2.6rem)] font-bold leading-tight [overflow-wrap:anywhere]">
                    {tableName ?? 'Kursi lepas'}
                  </p>
                  {!tableName && chairNames.length > 0 && (
                    <p className="mt-1 text-sm font-semibold opacity-90">Kursi: {chairNames.join(', ')}</p>
                  )}
                </div>
              )}

              {!tableName && chairNames.length === 0 && (
                <div className="rounded-2xl border-2 border-dashed border-warn-text/60 bg-warn-bg/60 px-4 py-3 text-center">
                  <p className="text-sm font-bold text-warn-text">Belum ada kursi — arahkan ke Usher</p>
                  {categoryLabel && <p className="mt-0.5 text-xs text-warn-text/90">Kategori {categoryLabel}</p>}
                </div>
              )}

              {canCheckIn && !isAbsent && (
                <div className="space-y-3">
                  {(selected.peopleInvited > 1 || arrived > 0) && (
                    <div>
                      <p className="mb-1.5 text-sm font-semibold text-ink">
                        {arrived >= selected.peopleInvited ? 'Tambah berapa orang?' : 'Berapa orang hadir?'}
                      </p>
                      <div className="flex flex-wrap gap-1.5">
                        {Array.from(
                          {
                            length: Math.min(
                              12,
                              Math.max(selected.peopleInvited, remaining + count, arrived >= selected.peopleInvited ? 6 : 1),
                            ),
                          },
                          (_, i) => i + 1,
                        ).map((n) => (
                          <button
                            key={n}
                            type="button"
                            aria-pressed={count === n}
                            onClick={() => setCount(count === n && arrived >= selected.peopleInvited ? 0 : n)}
                            className={`flex h-[52px] min-w-[52px] items-center justify-center rounded-xl border-2 text-lg font-bold tabular-nums transition-[background-color,border-color,transform] active:scale-95 ${
                              count === n
                                ? 'border-primary-solid bg-primary-solid text-white'
                                : 'border-line bg-surface text-ink hover:bg-subtle'
                            }`}
                          >
                            {n}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                  <button
                    type="button"
                    onClick={onCheckIn}
                    disabled={disabled || count < 1}
                    className={`min-h-[76px] w-full !text-xl ${
                      count < 1
                        ? 'btn border border-line bg-[#E6E1DB] text-mute disabled:!opacity-80'
                        : 'btn-primary'
                    }`}
                  >
                    <CheckCircle2 size={28} aria-hidden />
                    {arrived > 0 ? 'Tambah Hadir' : 'Tandai Hadir'} ({count} orang)
                  </button>
                </div>
              )}

              {isAbsent && (
                <p className="rounded-2xl bg-absent-bg px-4 py-3 text-center text-sm font-semibold text-absent-text">
                  Tamu ini ditandai tidak hadir. Kursinya tetap disimpan (merah di Denah).
                </p>
              )}
            </div>
          ) : query.trim() ? (
            <div className="space-y-1.5">
              <p className="px-1 text-xs font-semibold text-mute">
                {matches.length > 1 ? `${matches.length} tamu cocok — pilih satu` : 'Tamu tidak ditemukan'}
              </p>
              {matches.map((g) => (
                <button
                  key={g.id}
                  type="button"
                  onClick={() => onQueryChange(fullName(g))}
                  className="flex min-h-[64px] w-full items-center gap-3 rounded-2xl border border-line bg-surface px-4 text-left transition-colors hover:bg-subtle"
                >
                  <span className="min-w-0 flex-1 truncate text-lg font-semibold">{fullName(g)}</span>
                  <GuestPills g={g} />
                </button>
              ))}
              {matches.length === 0 && onAddWalkIn && (
                <button
                  type="button"
                  onClick={onAddWalkIn}
                  className="flex min-h-[72px] w-full items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-primary-solid bg-primary-bg px-4 text-base font-bold text-primary-text"
                >
                  <UserPlus size={20} aria-hidden /> Catat walk-in “{query.trim()}”
                </button>
              )}
            </div>
          ) : (
            <div className="rounded-3xl border border-dashed border-line bg-subtle/50 px-5 py-10 text-center">
              <ScanLine size={34} className="mx-auto text-mute" aria-hidden />
              <p className="mt-2 font-display text-xl font-semibold text-ink">Arahkan pemindai, atau ketik nama</p>
              <p className="mt-1 text-sm text-mute">
                Setelah kode terbaca, nama tamu langsung tampil dengan nomor mejanya. Tekan tombol besar untuk
                mencatat kehadiran.
              </p>
            </div>
          )}

          {feedback && (
            <div className="flex items-center gap-2.5 rounded-2xl border border-primary-solid/40 bg-primary-bg px-4 py-2.5">
              <CheckCircle2 size={18} className="shrink-0 text-primary-text" aria-hidden />
              <p className="min-w-0 flex-1 truncate text-sm font-semibold text-ink">{feedback.text}</p>
              {feedback.undo && (
                <button
                  type="button"
                  onClick={() => void onUndo()}
                  className="shrink-0 rounded-lg bg-surface px-2.5 py-1 text-xs font-bold text-ink"
                >
                  Batalkan
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

/* --------------------------- Panel tamu --------------------------- */

function GuestPanel({
  guest,
  tableName,
  chairNames,
  areaLabel,
  arrived,
  count,
  setCount,
  loads,
  canManageSeating,
  canMarkTidakHadir,
  canCheckIn,
  disabled,
  history,
  onCheckIn,
  onReset,
  onAssign,
  onMarkTidakHadir,
  onRestoreTidakHadir,
  onUndo,
}: {
  guest: Guest
  tableName?: string
  chairNames: string[]
  areaLabel?: string
  arrived: number
  count: number
  setCount: (n: number) => void
  loads: ReturnType<typeof computeTableLoads>
  canManageSeating: boolean
  canMarkTidakHadir: boolean
  canCheckIn: boolean
  disabled: boolean
  history: { id: string; peopleArrived: number; arrivedAt: string }[]
  onCheckIn: () => void
  onReset: () => void
  onAssign: (tableId: string) => void
  onMarkTidakHadir: () => void
  onRestoreTidakHadir: () => void
  onUndo: (id: string) => void
}) {
  const isAbsent = guest.attendanceStatus === 'tidak_hadir'
  const remaining = guest.peopleInvited - arrived
  const complete = !isAbsent && arrived > 0 && remaining <= 0

  return (
    <div className="space-y-3.5">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="font-display text-2xl font-semibold leading-tight [overflow-wrap:anywhere]">
            {fullName(guest)}
          </h2>
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
            <GuestPills g={guest} />
            {areaLabel && (
              <span className="pill border border-line bg-canvas text-ink">
                <MapPin size={13} aria-hidden /> {areaLabel}
              </span>
            )}
            <StatusPill arrived={arrived} invited={guest.peopleInvited} attendanceStatus={guest.attendanceStatus} />
          </div>
        </div>
        <button type="button" className="btn-soft shrink-0 !min-h-[40px] !px-3 text-xs" onClick={onReset}>
          Ganti tamu
        </button>
      </div>

      {guest.note && (
        <p className="rounded-xl bg-subtle px-3.5 py-2.5 text-sm [overflow-wrap:anywhere]">
          <span className="font-semibold">Catatan: </span>
          {guest.note}
        </p>
      )}

      {/* Informasi meja/kursi: baca-saja untuk Meja Registrasi agar dapat mengarahkan tamu. */}
      {canManageSeating ? (
        tableName || chairNames.length > 0 ? (
          <div className={`rounded-2xl px-5 py-4 text-center text-white ${isAbsent ? 'bg-absent-solid' : 'bg-primary-text'}`}>
            <p className="flex items-center justify-center gap-2 text-xs font-semibold opacity-90">
              <SeatIcon size={16} /> {isAbsent ? 'Kursi dipertahankan (tidak hadir)' : 'Antar ke tempat duduk'}
            </p>
            <p className="font-display text-[clamp(1.9rem,3.6vw,3rem)] font-bold leading-none tracking-tight [overflow-wrap:anywhere]">
              {tableName ?? 'Kursi lepas'}
            </p>
            {!tableName && chairNames.length > 0 && (
              <p className="mt-1.5 text-xs font-semibold opacity-90">Kursi: {chairNames.join(', ')}</p>
            )}
          </div>
        ) : (
          <div className="rounded-2xl border-2 border-warn-text bg-warn-bg px-5 py-4 text-center text-warn-text">
            <p className="font-display text-2xl font-bold leading-none">Belum ada kursi</p>
            {loads.length > 0 && (
              <div className="mx-auto mt-2.5 max-w-sm text-ink">
                <span className="mb-1.5 block text-xs font-semibold text-warn-text">Tentukan meja sekarang</span>
                <SelectDropdown
                  ariaLabel="Tentukan meja sekarang"
                  value=""
                  placeholder="Pilih meja…"
                  onChange={(next) => {
                    if (next) onAssign(next)
                  }}
                  options={loads.map((l) => ({
                    value: l.table.id,
                    label: l.table.name,
                    badge: l.remaining >= 0 ? `sisa ${l.remaining}` : `+${-l.remaining}`,
                  }))}
                />
              </div>
            )}
          </div>
        )
      ) : (
        <div className="rounded-2xl border border-line bg-subtle/60 px-4 py-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0">
              <p className="text-[11px] font-semibold text-mute">Arahkan tamu (baca saja)</p>
              <p className="font-display text-xl font-bold text-ink">
                {tableName ?? (chairNames.length > 0 ? 'Kursi khusus' : 'Dipandu usher')}
              </p>
              {!tableName && chairNames.length > 0 && (
                <p className="text-[11px] font-semibold text-mute">Kursi: {chairNames.join(', ')}</p>
              )}
            </div>
            <div className="text-right">
              <span className="rounded-full bg-surface px-2.5 py-1 text-[11px] font-bold text-ink">
                {guest.category ?? 'Tanpa kategori'}
              </span>
              {areaLabel && <p className="mt-1 text-[11px] font-semibold text-primary-text">Area: {areaLabel}</p>}
            </div>
          </div>
        </div>
      )}

      {canCheckIn && (
        <>
          {isAbsent ? (
            <div className="space-y-2.5 rounded-2xl border border-absent-text/35 bg-absent-bg/50 p-3.5">
              <p className="text-xs font-bold text-absent-text">
                Tamu ini berstatus tidak hadir. Kursinya tetap disimpan (merah di Denah).
              </p>
              <div className="flex flex-wrap gap-2">
                {canMarkTidakHadir && (
                  <button type="button" className="btn-soft !min-h-[44px]" onClick={onRestoreTidakHadir} disabled={disabled}>
                    <RotateCcw size={17} aria-hidden /> Pulihkan
                  </button>
                )}
                <button type="button" className="btn-primary !min-h-[44px]" onClick={onCheckIn} disabled={disabled}>
                  <CheckCircle2 size={17} aria-hidden /> Ternyata hadir ({count} orang)
                </button>
              </div>
            </div>
          ) : (
            <>
              {complete && (
                <p className="rounded-xl bg-primary-bg px-3.5 py-2.5 text-sm font-semibold text-primary-text">
                  Semua {guest.peopleInvited} tamu undangan ini sudah tercatat hadir. Gunakan tombol di bawah hanya bila
                  ada tambahan.
                </p>
              )}

              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm text-mute">
                    Diundang {guest.peopleInvited} orang
                    {arrived > 0 &&
                      (remaining > 0 ? `, sudah hadir ${arrived}, sisa ${remaining}` : `, sudah hadir ${arrived}`)}
                    .
                  </p>
                  {canMarkTidakHadir && (
                    <button
                      type="button"
                      className="btn-absent !min-h-[40px] !px-3 text-xs"
                      onClick={onMarkTidakHadir}
                      disabled={disabled}
                    >
                      <UserX size={15} aria-hidden /> Tandai tidak hadir
                    </button>
                  )}
                </div>

                <div className="flex items-center gap-3">
                  <Stepper big min={0} value={count} onChange={setCount} label="Jumlah orang hadir" />
                  <button
                    type="button"
                    className={`min-h-[64px] flex-1 !text-lg ${
                      count < 1
                        ? 'btn border border-line bg-[#E6E1DB] text-mute disabled:!opacity-80'
                        : 'btn-primary'
                    }`}
                    onClick={onCheckIn}
                    disabled={disabled || count < 1}
                  >
                    <CheckCircle2 size={24} aria-hidden /> {complete ? 'Tambah hadir' : 'Tandai hadir'} ({count})
                  </button>
                </div>
              </div>
            </>
          )}
        </>
      )}

      {history.length > 0 && (
        <div>
          <h3 className="mb-1.5 text-sm font-semibold">Riwayat kedatangan</h3>
          <ul className="space-y-1.5">
            {history.map((h) => (
              <li
                key={h.id}
                className="flex min-h-[52px] items-center justify-between gap-3 rounded-xl border border-line px-3.5 py-1.5"
              >
                <span className="text-sm">
                  <span className="font-semibold">{h.peopleArrived} orang</span> pukul {formatTime(h.arrivedAt)}
                  <span className="text-mute"> · {relativeTime(h.arrivedAt)}</span>
                </span>
                <button
                  type="button"
                  className="btn-danger !min-h-[40px] !px-3 text-xs"
                  onClick={() => onUndo(h.id)}
                  disabled={disabled}
                >
                  <Undo2 size={15} aria-hidden /> Batalkan
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {disabled && (
        <p className="rounded-xl bg-warn-bg px-3.5 py-2 text-xs font-semibold text-warn-text">
          Editan dijeda karena tablet tidak terhubung ke server.
        </p>
      )}
    </div>
  )
}

/* --------------------------- Formulir walk-in --------------------------- */

function WalkInForm({
  eventId,
  initialName,
  canManageSeating,
  onCancel,
  onDone,
}: {
  eventId: string
  initialName: string
  canManageSeating: boolean
  onCancel: () => void
  onDone: (name: string, people: number, undo: () => Promise<void>) => void
}) {
  const tables = useTables()
  const guests = useGuests()
  const categories = useCategories()
  const tiers = useTiers()
  const defaultTierId = useDefaultTierId()
  const [name, setName] = useState(initialName)
  const [categoryId, setCategoryId] = useState(categories[0]?.id ?? '')
  // Tipe wajib: bawaan acara dipilih lebih dulu, staf tetap bisa mengganti.
  const [tierId, setTierId] = useState(defaultTierId ?? '')
  const [people, setPeople] = useState(1)
  const [tableId, setTableId] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const loads = useMemo(() => computeTableLoads(tables, guests), [tables, guests])

  const submit = async () => {
    if (!name.trim() || busy) return
    if (!tierId) {
      setError('Pilih tipe tamu terlebih dahulu.')
      return
    }
    setBusy(true)
    setError(null)
    const res = await createWalkIn({
      eventId,
      name,
      people,
      categoryId,
      tierId,
      tableId: canManageSeating ? tableId || null : null,
    })
    setBusy(false)
    if (!res.ok) {
      setError(res.message)
      return
    }
    const guestId = res.data.id
    onDone(name.trim(), people, async () => {
      await deleteGuest(guestId)
    })
  }

  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault()
        void submit()
      }}
    >
      <div>
        <h2 className="font-display text-2xl font-semibold">Tambah walk-in</h2>
        <p className="text-sm text-mute">Tamu tanpa undangan langsung dicatat hadir beserta tipe dan kategorinya.</p>
      </div>
      <div>
        <label className="label" htmlFor="wi-name">
          Nama tamu
        </label>
        <input
          id="wi-name"
          name="nama"
          autoComplete="off"
          className="field text-lg"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Contoh: Bpk. Rudi Hartono…"
          autoFocus={!initialName}
        />
      </div>

      <div>
        <span className="label">Tipe walk-in (wajib)</span>
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Tipe tamu walk-in">
          {tiers.map((t) => {
            const active = tierId === t.id
            return (
              <button
                key={t.id}
                type="button"
                aria-pressed={active}
                onClick={() => setTierId(t.id)}
                className={`flex min-h-[48px] select-none items-center justify-center gap-1.5 rounded-xl border px-3.5 text-sm font-bold transition-colors ${
                  active ? 'border-primary-solid bg-primary-solid text-white' : 'border-line bg-surface text-ink hover:bg-subtle'
                }`}
              >
                <span className="h-2.5 w-2.5 rounded-full border border-black/10" style={{ backgroundColor: t.color }} aria-hidden />
                {t.isPriority && <Crown size={14} aria-hidden />}
                {t.name}
              </button>
            )
          })}
          {tiers.length === 0 && <p className="text-xs text-mute">Belum ada tipe tamu.</p>}
        </div>
      </div>

      <div>
        <span className="label">Kategori walk-in</span>
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Kategori tamu walk-in">
          {categories.map((c) => {
            const active = categoryId === c.id
            return (
              <button
                key={c.id}
                type="button"
                aria-pressed={active}
                onClick={() => setCategoryId(c.id)}
                className={`flex min-h-[48px] select-none items-center justify-center gap-1.5 rounded-xl border px-3.5 text-sm font-bold transition-colors ${
                  active ? 'border-primary-solid bg-primary-solid text-white' : 'border-line bg-surface text-ink hover:bg-subtle'
                }`}
              >
                <span className="h-2.5 w-2.5 rounded-full border border-black/10" style={{ backgroundColor: c.color }} aria-hidden />
                {c.isVip && <Crown size={14} aria-hidden />}
                {c.name}
              </button>
            )
          })}
        </div>
      </div>

      <div>
        <span className="label">Jumlah orang</span>
        <Stepper big value={people} onChange={setPeople} label="Jumlah orang walk-in" />
      </div>

      {canManageSeating && (
        <div>
          <span className="label">Meja (opsional)</span>
          <SelectDropdown
            ariaLabel="Meja tamu walk-in"
            value={tableId}
            onChange={setTableId}
            options={[
              { value: '', label: 'Belum ada meja' },
              ...loads.map((l) => ({
                value: l.table.id,
                label: l.table.name,
                badge: l.remaining >= 0 ? `sisa ${l.remaining}` : `+${-l.remaining}`,
              })),
            ]}
          />
        </div>
      )}

      {error && (
        <p role="alert" className="rounded-xl bg-warn-bg px-3.5 py-2 text-sm font-semibold text-warn-text">
          {error}
        </p>
      )}

      <div className="flex gap-2.5">
        <button type="button" className="btn-soft" onClick={onCancel}>
          Batal
        </button>
        <button type="submit" className="btn-primary min-h-[56px] flex-1 !text-base" disabled={!name.trim() || !tierId || busy}>
          <CheckCircle2 size={22} aria-hidden /> {busy ? 'Menyimpan…' : `Tambah & tandai hadir (${people})`}
        </button>
      </div>
    </form>
  )
}

/**
 * Nama acara untuk layar sapaan: potret acara sudah dimiliki pemanggil, tetapi
 * komponen ini juga dipakai mandiri — ambil dari snapshot yang sama.
 */
function useEventSnapshotWithName() {
  const snapshot = useEventSnapshot()
  return {
    snapshot,
    globalSnapshotName: snapshot.snapshot?.event.name ?? 'Acara',
    eventId: snapshot.eventId,
    isStale: snapshot.isStale,
  }
}
