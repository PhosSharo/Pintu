import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowRight,
  CheckCircle2,
  ChevronRight,
  Crown,
  History,
  Inbox,
  MapPin,
  RotateCcw,
  Undo2,
  UserPlus,
  UserX,
  Users,
  X,
} from 'lucide-react'
import {
  checkIn,
  deleteGuest,
  undoCheckIn,
  setGuestAttendance,
  useArrivals,
  useCategories,
  useChairs,
  useEventSnapshot,
  useFloorBlocks,
  useGuests,
  useTables,
  type Guest,
} from '../data/repository'
import { createWalkIn, seatGuestAtTable } from '../data/actions'
import { useCan } from '../lib/permissions'
import { computeStats, computeTableLoads, formatTime, fullName, matchesQuery } from '../lib/guests'
import {
  EmptyState,
  FilterPills,
  FullScreenToggleButton,
  GuestPills,
  SearchBar,
  SelectDropdown,
  StatusPill,
  Stepper,
  TableBadge,
} from '../components/ui'
import { SeatIcon } from '../icons'

type StatusFilter = 'all' | 'pending' | 'arrived' | 'absent'
const ALL = 'all'

export default function Checkin({
  onNavigate,
  areaFilterRequest,
  onClearAreaFilter,
}: {
  onNavigate: (tab: 'tamu' | 'meja') => void
  areaFilterRequest?: { areaId: string; seq: number } | null
  onClearAreaFilter?: () => void
}) {
  const guests = useGuests()
  const tables = useTables()
  const chairs = useChairs()
  const blocks = useFloorBlocks()
  const arrivals = useArrivals()
  const categories = useCategories()
  const { snapshot, eventId, isStale } = useEventSnapshot()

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
  const [inboxOpen, setInboxOpen] = useState(false)
  const [inlineFeedback, setInlineFeedback] = useState<{ text: string; undo?: () => Promise<void> } | null>(null)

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
  const defaultCount = selected ? Math.max(1, selected.peopleInvited - selectedArrived) : 1
  const count = override?.key === countKey ? override.n : defaultCount
  const setCount = (n: number) => setOverride({ key: countKey, n })

  const lastArrival = arrivals[0]
  const lastGuest = lastArrival ? guestById.get(lastArrival.guestId) : undefined

  const readyForNext = () => {
    const hadFocus = document.activeElement === searchRef.current
    setSelectedId(null)
    setQuery('')
    if (hadFocus) searchRef.current?.focus()
  }

  const doCheckIn = async () => {
    if (!selected || isStale) return
    const guestLabel = fullName(selected)
    const res = await checkIn({ guests, arrivals }, selected.id, count)
    if (!res.ok) {
      flashInline(res.message)
      return
    }
    if (res.conflict) {
      // Perangkat lain lebih dulu mencatat kehadiran: jangan timpa, tampilkan siapa & kapan.
      flashInline(
        `${guestLabel} sudah dicatat hadir oleh ${res.conflict.confirmedBy || 'perangkat lain'} pukul ${formatTime(res.conflict.confirmedAt)}.`,
      )
      readyForNext()
      return
    }
    // Batalkan langsung tersedia tanpa perlu membuka menu.
    flashInline(
      res.message,
      res.arrivalId
        ? async () => {
            await undoCheckIn(res.arrivalId as string)
          }
        : undefined,
    )
    if (res.arrivalId) {
      const arrivalId = res.arrivalId
      setInlineFeedback({
        text: `${guestLabel} hadir (${count} orang)`,
        undo: async () => {
          await undoCheckIn(arrivalId)
          flashInline('Check-in dibatalkan')
        },
      })
    }
    readyForNext()
  }

  const doUndoLast = async () => {
    if (!lastArrival) return
    const res = await undoCheckIn(lastArrival.id)
    flashInline(res.message)
  }

  const pct = stats.totalInvited ? Math.min(1, stats.totalArrived / stats.totalInvited) : 0
  const activeArea = areaFilter ? areaById.get(areaFilter) : undefined
  const hasAnyData = guests.length > 0 || tables.length > 0

  const categoryFilters = useMemo(
    () => [{ id: ALL, label: 'Semua' }, ...categories.map((c) => ({ id: c.id, label: c.name }))],
    [categories],
  )

  if (!hasAnyData) {
    return (
      <div className="mx-auto flex h-full max-w-3xl flex-col justify-center gap-6">
        <div>
          <h2 className="font-display text-4xl font-semibold leading-tight">Selamat bertugas. Mari siapkan acaranya.</h2>
          <p className="mt-2 text-lg text-mute">
            Semua data tersimpan di server acara, sehingga setiap tablet melihat daftar tamu yang sama.
          </p>
        </div>

        <ol className="card divide-y divide-line">
          {[
            { title: 'Masukkan daftar tamu', hint: 'Ketik satu per satu, atau impor dari berkas CSV Excel.' },
            { title: 'Atur meja', hint: 'Buat meja lalu ketuk tamu untuk menempatkannya.' },
            { title: 'Check-in di pintu', hint: 'Cari nama tamu, lihat nomor mejanya, ketuk Tandai Hadir.' },
          ].map((s, i) => (
            <li key={s.title} className="flex items-center gap-4 px-6 py-4">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-primary-bg text-lg font-bold text-primary-text">
                {i + 1}
              </span>
              <div>
                <p className="text-lg font-semibold">{s.title}</p>
                <p className="text-base text-mute">{s.hint}</p>
              </div>
            </li>
          ))}
        </ol>

        <div className="flex flex-wrap gap-3">
          <button className="btn-primary min-h-[56px]" onClick={() => onNavigate('tamu')}>
            <UserPlus size={22} aria-hidden /> Tambah Tamu
          </button>
          {canManageSeating && (
            <button className="btn-soft min-h-[56px]" onClick={() => onNavigate('meja')}>
              <SeatIcon size={22} /> Buat Meja
            </button>
          )}
        </div>
        <button
          className="self-start text-base font-semibold text-primary-text underline underline-offset-4"
          onClick={() => setWalkIn('')}
        >
          Ada tamu tanpa undangan? Catat sebagai walk-in
        </button>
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
    <div className="flex h-full min-h-0 flex-col gap-4">
      {/* Ringkasan Pintu */}
      <div className="grid grid-cols-4 gap-3">
        <div className="card relative overflow-hidden px-4 py-2.5">
          <p className="text-xs font-semibold text-mute">Total Hadir</p>
          <p className="font-display text-2xl font-semibold tabular-nums xl:text-3xl">
            {stats.totalArrived} <span className="text-base text-mute">/ {stats.totalInvited} Org</span>
          </p>
          <div className="absolute inset-x-0 bottom-0 h-1.5 bg-subtle" aria-hidden>
            <div
              className="h-full origin-left bg-primary-solid transition-transform duration-300"
              style={{ transform: `scaleX(${pct})` }}
            />
          </div>
        </div>
        <div className="card px-4 py-2.5">
          <p className="text-xs font-semibold text-mute">Undangan Hadir</p>
          <p className="font-display text-2xl font-semibold tabular-nums xl:text-3xl">
            {stats.invitedGuestsArrived} <span className="text-base text-mute">/ {stats.invitedGuests}</span>
          </p>
        </div>
        <div className="card px-4 py-2.5">
          <p className="text-xs font-semibold text-mute">Walk-in</p>
          <p className="font-display text-2xl font-semibold tabular-nums xl:text-3xl">
            {stats.walkInPeople} <span className="text-base text-mute">Org</span>
          </p>
        </div>
        <div className="card px-4 py-2.5">
          <p className="text-xs font-semibold text-mute">Tidak Hadir</p>
          <p className="font-display text-2xl font-semibold tabular-nums text-absent-text xl:text-3xl">
            {stats.tidakHadirGuests}{' '}
            <span className="text-base font-normal text-mute">({stats.tidakHadirPeople} org)</span>
          </p>
        </div>
      </div>

      <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)] gap-4">
        {/* Kiri: pencarian + daftar */}
        <section className="card flex min-h-0 flex-col gap-3 p-4" aria-label="Cari tamu">
          <div className="flex items-center gap-2">
            <SearchBar
              className="flex-1"
              inputRef={searchRef}
              value={query}
              onChange={(v) => {
                setQuery(v)
                setSelectedId(null)
                setInboxOpen(false)
              }}
              onEnter={() => {
                if (list[0]) {
                  setInboxOpen(false)
                  setSelectedId(list[0].id)
                }
              }}
              placeholder="Cari nama tamu, gelar, kategori, atau catatan…"
            />
            <FullScreenToggleButton compact />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <FilterPills<string> value={categoryFilter} onChange={setCategoryFilter} options={categoryFilters} />
            <div className="flex flex-wrap items-center gap-2">
              <SelectDropdown<StatusFilter>
                value={statusFilter}
                onChange={setStatusFilter}
                ariaLabel="Filter kehadiran"
                compact
                className="w-40"
                options={[
                  { value: 'all', label: 'Semua Status' },
                  { value: 'pending', label: 'Belum Hadir' },
                  { value: 'arrived', label: 'Hadir' },
                  { value: 'absent', label: 'Tidak Hadir' },
                ]}
              />

              {canCheckIn && (
                <button
                  type="button"
                  className="btn-tint shrink-0 !min-h-[44px] !px-4"
                  onClick={() => {
                    setInboxOpen(false)
                    setWalkIn(query.trim())
                  }}
                >
                  <UserPlus size={19} aria-hidden /> Walk-in
                </button>
              )}

              {statusFilter === 'arrived' && (
                <span className="inline-flex items-center gap-1.5 rounded-xl border border-line bg-surface px-3 py-2 text-xs font-semibold text-mute">
                  <Inbox size={15} aria-hidden /> Terbaru lebih dulu
                </span>
              )}
            </div>
          </div>

          {activeArea && (
            <div className="flex items-center justify-between rounded-xl bg-primary-bg px-3.5 py-2 text-xs font-bold text-primary-text">
              <span className="inline-flex items-center gap-1.5">
                <MapPin size={14} aria-hidden /> Menampilkan tamu di Area: {activeArea.label}
              </span>
              <button
                type="button"
                onClick={() => setAreaFilter(null)}
                className="rounded-lg p-1 hover:bg-surface/60"
                aria-label="Hapus filter area"
              >
                <X size={14} aria-hidden />
              </button>
            </div>
          )}

          <div className="-mx-1 min-h-0 flex-1 space-y-2 overflow-y-auto px-1 pb-1 [overscroll-behavior:contain]">
            {list.map((g) => {
              const isAbsent = g.attendanceStatus === 'tidak_hadir'
              const a = isAbsent ? 0 : (stats.arrivedByGuest.get(g.id) ?? 0)
              const active = g.id === selected?.id && walkIn === null && !inboxOpen
              return (
                <button
                  key={g.id}
                  type="button"
                  onClick={() => {
                    setWalkIn(null)
                    setInboxOpen(false)
                    setSelectedId(g.id)
                  }}
                  aria-pressed={active}
                  className={`cv-row flex min-h-[76px] w-full items-center gap-3 rounded-2xl border px-4 py-3 text-left transition-[transform,background-color,box-shadow] duration-150 active:scale-[0.99] ${
                    active
                      ? 'border-primary-solid bg-subtle ring-2 ring-primary-solid'
                      : isAbsent
                        ? 'border-absent-text/45 bg-absent-bg/35 hover:bg-absent-bg/55'
                        : 'border-line bg-surface hover:bg-subtle'
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-lg font-semibold" title={fullName(g)}>
                      {fullName(g)}
                    </p>
                    <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                      <GuestPills g={g} />
                      {g.tableId && <TableBadge name={tableName.get(g.tableId)} />}
                    </div>
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-1.5">
                    <StatusPill arrived={a} invited={g.peopleInvited} attendanceStatus={g.attendanceStatus} />
                    {a === 0 && !isAbsent && <span className="text-sm text-mute tabular-nums">{g.peopleInvited} orang</span>}
                  </div>
                  <ChevronRight className="shrink-0 text-mute" size={20} aria-hidden />
                </button>
              )
            })}

            {list.length === 0 && guests.length > 0 && (
              <>
                {query.trim() && canCheckIn ? (
                  <button
                    type="button"
                    onClick={() => {
                      setInboxOpen(false)
                      setWalkIn(query.trim())
                    }}
                    className="flex min-h-[88px] w-full items-center gap-4 rounded-2xl border-2 border-dashed border-primary-solid bg-primary-bg px-5 py-4 text-left text-primary-text transition-transform active:scale-[0.99]"
                  >
                    <UserPlus size={30} className="shrink-0" aria-hidden />
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-semibold">Tidak ada tamu yang cocok</span>
                      <span className="block truncate text-xl font-bold">+ Tambah Walk-in: &ldquo;{query.trim()}&rdquo;</span>
                    </span>
                    <ArrowRight size={24} aria-hidden />
                  </button>
                ) : (
                  <EmptyState
                    title="Tidak ada tamu di filter ini"
                    hint="Ganti kategori atau status di atas untuk melihat tamu lainnya."
                  />
                )}
              </>
            )}
            {list.length === 0 && guests.length === 0 && (
              <EmptyState title="Belum ada tamu" hint="Tamu tanpa undangan bisa langsung dicatat lewat tombol Walk-in." />
            )}
          </div>
        </section>

        {/* Kanan: Panel Check-in / Walk-in */}
        <section className="card flex min-h-0 flex-col overflow-hidden" aria-label="Panel check-in">
          <div className="min-h-0 flex-1 overflow-y-auto p-5 [overscroll-behavior:contain]">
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
                onCheckIn={doCheckIn}
                onReset={() => {
                  setSelectedId(null)
                  setQuery('')
                }}
                onAssign={async (tableId) => {
                  if (!snapshot) return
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
              <div className="flex h-full flex-col items-center justify-center gap-3 px-8 text-center text-mute">
                <Users size={44} strokeWidth={1.5} aria-hidden />
                <p className="font-display text-2xl font-semibold text-ink">Siap menyambut tamu</p>
                <p className="max-w-xs text-base">
                  Ketik nama tamu di kiri. Bila hanya satu yang cocok, rinciannya langsung tampil di sini.
                </p>
              </div>
            )}
          </div>

          {/* Bilah status bawah tenang (menggantikan toast mengambang) */}
          <div className="flex items-center gap-3 border-t border-line bg-subtle px-5 py-3">
            <History size={20} className="shrink-0 text-mute" aria-hidden />
            <div className="min-w-0 flex-1">
              {inlineFeedback ? (
                <>
                  <p className="text-xs font-bold text-primary-text">Pembaruan Terbaru</p>
                  <p className="truncate text-sm font-semibold text-ink">{inlineFeedback.text}</p>
                </>
              ) : (
                <>
                  <p className="text-xs font-semibold text-mute">Terakhir Check-in</p>
                  {lastArrival ? (
                    <p className="truncate text-sm font-semibold">
                      {lastGuest ? fullName(lastGuest) : 'Tamu dihapus'}, {lastArrival.peopleArrived} orang, pukul{' '}
                      {formatTime(lastArrival.arrivedAt)}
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
                className="btn-soft !min-h-[40px] shrink-0 !px-3.5 text-sm"
                onClick={async () => {
                  const fn = inlineFeedback.undo
                  setInlineFeedback(null)
                  await fn?.()
                }}
              >
                <Undo2 size={17} aria-hidden /> Batalkan
              </button>
            ) : (
              <button
                type="button"
                className="btn-soft !min-h-[40px] shrink-0 !px-3.5 text-sm"
                onClick={() => void doUndoLast()}
                disabled={!lastArrival}
              >
                <Undo2 size={17} aria-hidden /> Undo
              </button>
            )}
          </div>
        </section>
      </div>
    </div>
  )
}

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
    <div className="space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="font-display text-3xl font-semibold leading-tight [overflow-wrap:anywhere]">{fullName(guest)}</h2>
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            <GuestPills g={guest} />
            {areaLabel && (
              <span className="pill border border-line bg-canvas text-ink">
                <MapPin size={14} aria-hidden /> {areaLabel}
              </span>
            )}
            <StatusPill arrived={arrived} invited={guest.peopleInvited} attendanceStatus={guest.attendanceStatus} />
          </div>
        </div>
        <button type="button" className="btn-soft shrink-0" onClick={onReset}>
          Ganti Tamu
        </button>
      </div>

      {guest.note && (
        <p className="rounded-xl bg-subtle px-4 py-3 text-base [overflow-wrap:anywhere]">
          <span className="font-semibold">Catatan: </span>
          {guest.note}
        </p>
      )}

      {/* Informasi meja/kursi: baca-saja untuk Meja Registrasi agar dapat mengarahkan tamu di pintu */}
      {canManageSeating ? (
        tableName || chairNames.length > 0 ? (
          <div className={`rounded-3xl px-6 py-5 text-center text-white ${isAbsent ? 'bg-absent-solid' : 'bg-primary-text'}`}>
            <p className="flex items-center justify-center gap-2 text-base font-semibold opacity-90">
              <SeatIcon size={20} /> {isAbsent ? 'Kursi Dipertahankan (Tidak Hadir)' : 'Antar ke tempat duduk'}
            </p>
            <p className="font-display text-[clamp(2.5rem,5.5vw,4.5rem)] font-bold leading-none tracking-tight [overflow-wrap:anywhere]">
              {tableName ?? 'Kursi Lepas'}
            </p>
            {!tableName && chairNames.length > 0 && (
              <p className="mt-2 text-sm font-semibold opacity-90">Kursi: {chairNames.join(', ')}</p>
            )}
          </div>
        ) : (
          <div className="rounded-3xl border-2 border-warn-text bg-warn-bg px-6 py-5 text-center text-warn-text">
            <p className="font-display text-4xl font-bold leading-none">Belum Ada Kursi</p>
            {loads.length > 0 && (
              <div className="mx-auto mt-3 max-w-sm text-ink">
                <span className="mb-1.5 block text-sm font-semibold text-warn-text">Tentukan meja sekarang</span>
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
        <div className="rounded-2xl border border-line bg-subtle/60 px-5 py-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-xs font-semibold text-mute">Arahkan Tamu (Baca Saja)</p>
              <p className="font-display text-2xl font-bold text-ink">
                {tableName ?? (chairNames.length > 0 ? 'Kursi Khusus' : 'Dipandu Usher')}
              </p>
              {!tableName && chairNames.length > 0 && (
                <p className="text-xs font-semibold text-mute">Kursi: {chairNames.join(', ')}</p>
              )}
            </div>
            <div className="text-right">
              <span className="rounded-full bg-surface px-3 py-1 text-xs font-bold text-ink">{guest.category ?? 'Tanpa Kategori'}</span>
              {areaLabel && <p className="mt-1 text-xs font-semibold text-primary-text">Area: {areaLabel}</p>}
            </div>
          </div>
        </div>
      )}

      {canCheckIn && (
        <>
          {isAbsent ? (
            <div className="space-y-3 rounded-2xl border border-absent-text/35 bg-absent-bg/50 p-4">
              <p className="text-sm font-bold text-absent-text">
                Tamu ini berstatus Tidak Hadir. Kursinya tetap disimpan (berwarna merah di denah Usher).
              </p>
              <div className="flex flex-wrap gap-2">
                {canMarkTidakHadir && (
                  <button type="button" className="btn-soft" onClick={onRestoreTidakHadir} disabled={disabled}>
                    <RotateCcw size={18} aria-hidden /> Pulihkan ke Belum Hadir
                  </button>
                )}
                <button type="button" className="btn-primary" onClick={onCheckIn} disabled={disabled}>
                  <CheckCircle2 size={18} aria-hidden /> Ternyata Hadir ({count} Org)
                </button>
              </div>
            </div>
          ) : (
            <>
              {complete && (
                <p className="rounded-xl bg-primary-bg px-4 py-3 text-base font-semibold text-primary-text">
                  Semua {guest.peopleInvited} tamu undangan ini sudah tercatat hadir. Gunakan tombol di bawah hanya bila
                  ada tambahan.
                </p>
              )}

              <div className="flex items-center gap-4">
                <Stepper big value={count} onChange={setCount} label="Jumlah orang hadir" />
                <button
                  type="button"
                  className="btn-primary min-h-[72px] flex-1 !text-xl"
                  onClick={onCheckIn}
                  disabled={disabled}
                >
                  <CheckCircle2 size={26} aria-hidden /> {complete ? 'Tambah Hadir' : 'Tandai Hadir'} ({count} Orang)
                </button>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm text-mute">
                  Diundang {guest.peopleInvited} orang
                  {arrived > 0 && (remaining > 0 ? `, sudah hadir ${arrived}, sisa ${remaining}` : `, sudah hadir ${arrived}`)}.
                </p>
                {canMarkTidakHadir && (
                  <button type="button" className="btn-absent !min-h-[42px] !px-3.5 text-sm" onClick={onMarkTidakHadir} disabled={disabled}>
                    <UserX size={17} aria-hidden /> Tandai Tidak Hadir
                  </button>
                )}
              </div>
            </>
          )}
        </>
      )}

      {history.length > 0 && (
        <div>
          <h3 className="mb-2 text-base font-semibold">Riwayat Kedatangan</h3>
          <ul className="space-y-2">
            {history.map((h) => (
              <li key={h.id} className="flex min-h-[56px] items-center justify-between gap-3 rounded-xl border border-line px-4 py-2">
                <span className="text-base">
                  <span className="font-semibold">{h.peopleArrived} orang</span> pukul {formatTime(h.arrivedAt)}
                </span>
                <button type="button" className="btn-danger !min-h-[44px] !px-4" onClick={() => onUndo(h.id)} disabled={disabled}>
                  <Undo2 size={18} aria-hidden /> Batalkan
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
  const [name, setName] = useState(initialName)
  const [categoryId, setCategoryId] = useState(categories[0]?.id ?? '')
  const [people, setPeople] = useState(1)
  const [tableId, setTableId] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const loads = useMemo(() => computeTableLoads(tables, guests), [tables, guests])

  const submit = async () => {
    if (!name.trim() || busy) return
    setBusy(true)
    setError(null)
    const res = await createWalkIn({
      eventId,
      name,
      people,
      categoryId,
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
      className="space-y-5"
      onSubmit={(e) => {
        e.preventDefault()
        void submit()
      }}
    >
      <div>
        <h2 className="font-display text-3xl font-semibold">Tambah Walk-in</h2>
        <p className="text-base text-mute">Tamu tanpa undangan langsung dicatat hadir beserta kategorinya.</p>
      </div>
      <div>
        <label className="label" htmlFor="wi-name">
          Nama Tamu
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
        <span className="label">Kategori Walk-in</span>
        <div className="flex flex-wrap gap-2" role="group" aria-label="Kategori tamu walk-in">
          {categories.map((c) => {
            const active = categoryId === c.id
            return (
              <button
                key={c.id}
                type="button"
                aria-pressed={active}
                onClick={() => setCategoryId(c.id)}
                className={`flex min-h-[50px] select-none items-center justify-center gap-1.5 rounded-xl border px-4 text-base font-bold transition-colors ${
                  active ? 'border-primary-solid bg-primary-solid text-white' : 'border-line bg-surface text-ink hover:bg-subtle'
                }`}
              >
                <span className="h-3 w-3 rounded-full border border-black/10" style={{ backgroundColor: c.color }} aria-hidden />
                {c.isVip && <Crown size={15} aria-hidden />}
                {c.name}
              </button>
            )
          })}
        </div>
      </div>

      <div>
        <span className="label">Jumlah Orang</span>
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
              { value: '', label: 'Belum Ada Meja' },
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

      <div className="flex gap-3">
        <button type="button" className="btn-soft" onClick={onCancel}>
          Batal
        </button>
        <button type="submit" className="btn-primary min-h-[64px] flex-1 !text-lg" disabled={!name.trim() || busy}>
          <CheckCircle2 size={24} aria-hidden /> {busy ? 'Menyimpan…' : `Tambah & Tandai Hadir (${people} Orang)`}
        </button>
      </div>
    </form>
  )
}
