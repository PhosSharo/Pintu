import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowRight,
  Check,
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
  addWalkIn,
  assignGuest,
  checkIn,
  deleteGuest,
  markGuestTidakHadir,
  releaseAllGuestChairs,
  resolveGuestChangeRequest,
  restoreGuestFromTidakHadir,
  undoArrival,
  useArrivals,
  useChairs,
  useChangeRequests,
  useFloorBlocks,
  useGuests,
  useTables,
  type Guest,
  type GuestChangeRequest,
  type GuestTier,
} from '../data/repository'
import { canPerform } from '../lib/auth'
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
import FirstRun from './FirstRun'

type TierFilter = 'Semua' | 'VIP' | 'Reguler' | 'Umum'
const TIER_FILTERS: { id: TierFilter; label: string }[] = [
  { id: 'Semua', label: 'Semua' },
  { id: 'VIP', label: 'VIP' },
  { id: 'Reguler', label: 'Reguler' },
  { id: 'Umum', label: 'Umum' },
]

type StatusFilter = 'all' | 'pending' | 'arrived' | 'absent'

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
  const changeRequests = useChangeRequests()
  const searchRef = useRef<HTMLInputElement>(null)

  const canManageSeating = canPerform('manage_seating')
  const canMarkTidakHadir = canPerform('mark_tidak_hadir')
  const canResolveRequests = canPerform('resolve_guest_change')

  const [query, setQuery] = useState('')
  const [tierFilter, setTierFilter] = useState<TierFilter>('Semua')
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all')
  const [areaFilter, setAreaFilter] = useState<string | null>(null)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [override, setOverride] = useState<{ key: string; n: number } | null>(null)
  const [walkIn, setWalkIn] = useState<string | null>(null)
  const [inboxOpen, setInboxOpen] = useState(false)
  const [inlineFeedback, setInlineFeedback] = useState<{
    text: string
    undo?: () => Promise<void>
  } | null>(null)

  const flashInline = (text: string, undo?: () => Promise<void>) => {
    setInlineFeedback({ text, undo })
  }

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

  const pendingRequests = useMemo(
    () => changeRequests.filter((r) => r.status === 'menunggu'),
    [changeRequests],
  )
  const resolvedRequests = useMemo(
    () => changeRequests.filter((r) => r.status !== 'menunggu').slice(0, 12),
    [changeRequests],
  )

  const lastArrivedAt = useMemo(() => {
    const m = new Map<string, string>()
    for (const a of arrivals) if (!m.has(a.guestId)) m.set(a.guestId, a.arrivedAt)
    return m
  }, [arrivals])

  const list = useMemo(() => {
    const out = guests.filter((g) => {
      const gTier = g.tier ?? (g.isVip ? 'VIP' : 'Reguler')
      if (tierFilter !== 'Semua' && gTier !== tierFilter) return false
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
  }, [guests, deferredQuery, tierFilter, statusFilter, areaFilter, stats, lastArrivedAt])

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
    if (!selected) return
    const guestLabel = fullName(selected)
    const id = await checkIn(selected.id, count)
    flashInline(`${guestLabel} hadir (${count} orang)`, () => undoArrival(id))
    readyForNext()
  }

  const doUndoLast = async () => {
    if (!lastArrival) return
    await undoArrival(lastArrival.id)
    flashInline('Check-in terakhir dibatalkan')
  }

  const pct = stats.totalInvited ? Math.min(1, stats.totalArrived / stats.totalInvited) : 0
  const activeArea = areaFilter ? areaById.get(areaFilter) : undefined

  if (guests.length === 0 && tables.length === 0 && walkIn === null && changeRequests.length === 0) {
    return <FirstRun onNavigate={onNavigate} onWalkIn={() => setWalkIn('')} />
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
                if (v.trim()) setInboxOpen(false)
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
            <FilterPills<TierFilter> value={tierFilter} onChange={setTierFilter} options={TIER_FILTERS} />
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

              {canResolveRequests && (
                <button
                  type="button"
                  aria-pressed={inboxOpen}
                  onClick={() => {
                    setWalkIn(null)
                    setInboxOpen((v) => !v)
                  }}
                  className={`inline-flex min-h-[44px] shrink-0 select-none items-center gap-1.5 rounded-xl border px-3.5 text-sm font-bold transition-colors ${
                    inboxOpen
                      ? 'border-primary-solid bg-primary-solid text-white'
                      : pendingRequests.length > 0
                        ? 'border-warn-text/45 bg-warn-bg text-warn-text'
                        : 'border-line bg-surface text-ink hover:bg-subtle'
                  }`}
                >
                  <Inbox size={17} aria-hidden />
                  <span>Permintaan</span>
                  {pendingRequests.length > 0 && (
                    <span
                      className={`rounded-full px-2 py-0.5 text-xs font-extrabold leading-none tabular-nums ${
                        inboxOpen ? 'bg-white text-primary-text' : 'bg-warn-text text-white'
                      }`}
                    >
                      {pendingRequests.length}
                    </span>
                  )}
                </button>
              )}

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
                {query.trim() ? (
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
                    hint="Ganti tab kategori atau status di atas untuk melihat tamu lainnya."
                  />
                )}
              </>
            )}
            {list.length === 0 && guests.length === 0 && (
              <EmptyState title="Belum ada tamu" hint="Tamu tanpa undangan bisa langsung dicatat lewat tombol Walk-in." />
            )}
          </div>
        </section>

        {/* Kanan: Kotak Permintaan Usher ATAU Panel Check-in */}
        <section className="card flex min-h-0 flex-col overflow-hidden" aria-label="Panel check-in dan permintaan">
          <div className="min-h-0 flex-1 overflow-y-auto p-5 [overscroll-behavior:contain]">
            {inboxOpen && canResolveRequests ? (
              <PermintaanInboxPanel
                pendingRequests={pendingRequests}
                resolvedRequests={resolvedRequests}
                guestById={guestById}
                onClose={() => setInboxOpen(false)}
                onResolved={(msg) => flashInline(msg)}
              />
            ) : walkIn !== null ? (
              <WalkInForm
                key={walkIn}
                initialName={walkIn}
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
                history={(stats.arrivalsByGuest.get(selected.id) ?? [])
                  .slice()
                  .sort((a, b) => b.arrivedAt.localeCompare(a.arrivedAt))}
                onCheckIn={doCheckIn}
                onReset={() => {
                  setSelectedId(null)
                  setQuery('')
                }}
                onAssign={async (tableId) => {
                  await assignGuest(selected.id, tableId)
                }}
                onMarkTidakHadir={async () => {
                  await markGuestTidakHadir(selected.id)
                  flashInline(`${fullName(selected)} ditandai Tidak Hadir (kursi merah tetap disimpan)`)
                }}
                onRestoreTidakHadir={async () => {
                  await restoreGuestFromTidakHadir(selected.id)
                  flashInline(`${fullName(selected)} dipulihkan ke Belum Hadir`)
                }}
                onReleaseChairs={async () => {
                  await releaseAllGuestChairs(selected.id)
                  flashInline(`Kursi ${fullName(selected)} dikosongkan`)
                }}
                onUndo={async (id) => {
                  await undoArrival(id)
                  flashInline('Check-in dibatalkan')
                }}
              />
            ) : (
              <div className="flex h-full flex-col items-center justify-center gap-3 px-8 text-center text-mute">
                <Users size={44} strokeWidth={1.5} aria-hidden />
                <p className="font-display text-2xl font-semibold text-ink">Siap menyambut tamu</p>
                <p className="max-w-xs text-base">
                  Ketik nama tamu di kiri. Bila hanya satu yang cocok, rinciannya langsung tampil di sini.
                </p>
                {canResolveRequests && pendingRequests.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setInboxOpen(true)}
                    className="mt-2 inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-warn-text/45 bg-warn-bg px-4 text-sm font-bold text-warn-text"
                  >
                    <Inbox size={17} aria-hidden />
                    {pendingRequests.length} Permintaan Perubahan dari Usher Menunggu
                  </button>
                )}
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
                onClick={doUndoLast}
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

function PermintaanInboxPanel({
  pendingRequests,
  resolvedRequests,
  guestById,
  onClose,
  onResolved,
}: {
  pendingRequests: GuestChangeRequest[]
  resolvedRequests: GuestChangeRequest[]
  guestById: Map<string, Guest>
  onClose: () => void
  onResolved: (msg: string) => void
}) {
  const describeRequest = (r: GuestChangeRequest) => {
    const parts: string[] = []
    if (r.requestedAttendance === 'hadir') {
      parts.push(`Tandai Hadir${r.requestedArrivedCount ? ` (${r.requestedArrivedCount} org)` : ''}`)
    } else if (r.requestedAttendance === 'tidak_hadir') {
      parts.push('Tandai Tidak Hadir')
    } else if (r.requestedAttendance === 'belum_hadir') {
      parts.push('Kembalikan ke Belum Hadir')
    }
    if (r.requestedPeopleInvited !== undefined) {
      parts.push(`Jumlah: ${r.requestedPeopleInvited} org`)
    }
    if (r.requestedTier !== undefined) {
      parts.push(`Kategori: ${r.requestedTier}`)
    }
    return parts.join(' · ') || 'Perubahan data tamu'
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-2xl font-semibold text-ink">Kotak Permintaan Usher</h2>
          <p className="text-sm text-mute">
            Setujui atau tolak usulan perubahan dari Usher dalam satu ketukan.
          </p>
        </div>
        <button type="button" className="btn-soft !min-h-[40px] !px-3.5 text-sm" onClick={onClose}>
          Tutup
        </button>
      </div>

      {pendingRequests.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-line bg-subtle/55 px-5 py-8 text-center">
          <p className="text-base font-semibold text-ink">Tidak ada permintaan menunggu</p>
          <p className="mt-1 text-sm text-mute">
            Permintaan baru dari Usher akan tampil dengan angka lencana pada tombol Permintaan.
          </p>
        </div>
      ) : (
        <div className="space-y-2.5">
          {pendingRequests.map((req) => {
            const g = guestById.get(req.guestId)
            const guestName = g ? fullName(g) : req.guestName
            return (
              <div
                key={req.id}
                className="space-y-2.5 rounded-2xl border border-warn-text/40 bg-warn-bg/30 p-4"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="font-display text-lg font-bold text-ink">{guestName}</p>
                    <p className="mt-0.5 text-sm font-bold text-primary-text">{describeRequest(req)}</p>
                  </div>
                  <span className="shrink-0 rounded-full bg-warn-bg px-2.5 py-0.5 text-xs font-bold text-warn-text">
                    Menunggu
                  </span>
                </div>

                {req.note && (
                  <p className="rounded-xl bg-surface px-3 py-2 text-xs text-ink">
                    <span className="font-bold">Catatan Usher:</span> {req.note}
                  </p>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <span className="text-xs text-mute tabular-nums">
                    Oleh <strong className="text-ink">{req.requesterName}</strong> · {formatTime(req.requestedAt)}
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={async () => {
                        await resolveGuestChangeRequest(req.id, 'ditolak')
                        onResolved(`Permintaan untuk ${guestName} ditolak`)
                      }}
                      className="btn-soft !min-h-[40px] !px-3.5 text-xs"
                    >
                      <X size={15} aria-hidden /> Tolak
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        await resolveGuestChangeRequest(req.id, 'disetujui')
                        onResolved(`Permintaan untuk ${guestName} disetujui`)
                      }}
                      className="btn-primary !min-h-[40px] !px-4 text-xs"
                    >
                      <Check size={15} aria-hidden /> Setujui
                    </button>
                  </div>
                </div>
              </div>
            )
          })}
        </div>
      )}

      {resolvedRequests.length > 0 && (
        <div className="space-y-2 border-t border-line pt-4">
          <h3 className="text-xs font-bold uppercase tracking-wide text-mute">Riwayat Keputusan Terakhir</h3>
          {resolvedRequests.map((req) => {
            const g = guestById.get(req.guestId)
            const guestName = g ? fullName(g) : req.guestName
            return (
              <div
                key={req.id}
                className="flex items-center justify-between gap-3 rounded-xl border border-line bg-canvas px-3.5 py-2.5 text-xs"
              >
                <div className="min-w-0">
                  <p className="truncate font-bold text-ink">{guestName}</p>
                  <p className="truncate text-mute">
                    {describeRequest(req)} · Pemohon: {req.requesterName}
                  </p>
                </div>
                <div className="shrink-0 text-right">
                  <span
                    className={`inline-block rounded-full px-2.5 py-0.5 font-bold ${
                      req.status === 'disetujui'
                        ? 'bg-primary-bg text-primary-text'
                        : 'bg-subtle text-mute'
                    }`}
                  >
                    {req.status === 'disetujui' ? 'Disetujui' : 'Ditolak'}
                  </span>
                  {req.approverName && (
                    <p className="mt-0.5 text-[11px] text-mute tabular-nums">
                      {req.approverName} · {req.resolvedAt ? formatTime(req.resolvedAt) : ''}
                    </p>
                  )}
                </div>
              </div>
            )
          })}
        </div>
      )}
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
  history,
  onCheckIn,
  onReset,
  onAssign,
  onMarkTidakHadir,
  onRestoreTidakHadir,
  onReleaseChairs,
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
  history: { id: string; peopleArrived: number; arrivedAt: string }[]
  onCheckIn: () => void
  onReset: () => void
  onAssign: (tableId: string) => void
  onMarkTidakHadir: () => void
  onRestoreTidakHadir: () => void
  onReleaseChairs: () => void
  onUndo: (id: string) => void
}) {
  const isAbsent = guest.attendanceStatus === 'tidak_hadir'
  const remaining = guest.peopleInvited - arrived
  const complete = !isAbsent && arrived > 0 && remaining <= 0

  return (
    <div className="space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="font-display text-3xl font-semibold leading-tight [overflow-wrap:anywhere]">
            {fullName(guest)}
          </h2>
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

      {/* Informasi meja/kursi: view-only untuk Meja Registrasi agar dapat mengarahkan tamu di pintu */}
      {canManageSeating ? (
        tableName || chairNames.length > 0 ? (
          <div className={`rounded-3xl px-6 py-5 text-center text-white ${isAbsent ? 'bg-absent-solid' : 'bg-primary-text'}`}>
            <p className="flex items-center justify-center gap-2 text-base font-semibold opacity-90">
              <SeatIcon size={20} /> {isAbsent ? 'Kursi Dipertahankan (Tidak Hadir)' : 'Antar ke tempat duduk'}
            </p>
            <p className="font-display text-[clamp(2.5rem,5.5vw,4.5rem)] font-bold leading-none tracking-tight [overflow-wrap:anywhere]">
              {tableName ?? 'Kursi Lepas'}
            </p>
            {chairNames.length > 0 && (
              <p className="mt-2 text-sm font-semibold opacity-90">Kursi: {chairNames.join(', ')}</p>
            )}
          </div>
        ) : (
          <div className="rounded-3xl border-2 border-warn-text bg-warn-bg px-6 py-5 text-center text-warn-text">
            <p className="font-display text-4xl font-bold leading-none">Belum Ada Kursi</p>
            {loads.length > 0 && (
              <div className="mx-auto mt-3 max-w-sm text-ink">
                <span className="mb-1.5 block text-sm font-semibold text-warn-text">
                  Tentukan meja sekarang
                </span>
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
              {chairNames.length > 0 && (
                <p className="text-xs font-semibold text-mute">Kursi: {chairNames.join(', ')}</p>
              )}
            </div>
            <div className="text-right">
              <span className="rounded-full bg-surface px-3 py-1 text-xs font-bold text-ink">
                {guest.tier ?? 'Reguler'}
              </span>
              {areaLabel && <p className="mt-1 text-xs font-semibold text-primary-text">Area: {areaLabel}</p>}
            </div>
          </div>
        </div>
      )}

      {isAbsent ? (
        <div className="space-y-3 rounded-2xl border border-absent-text/35 bg-absent-bg/50 p-4">
          <p className="text-sm font-bold text-absent-text">
            Tamu ini berstatus Tidak Hadir. Kursinya tetap disimpan (berwarna merah di denah Usher).
          </p>
          <div className="flex flex-wrap gap-2">
            {canMarkTidakHadir && (
              <button type="button" className="btn-soft" onClick={onRestoreTidakHadir}>
                <RotateCcw size={18} aria-hidden /> Pulihkan ke Belum Hadir
              </button>
            )}
            {canManageSeating && guest.chairIds.length > 0 && (
              <button type="button" className="btn-soft" onClick={onReleaseChairs}>
                Kosongkan Kursinya
              </button>
            )}
            <button type="button" className="btn-primary" onClick={onCheckIn}>
              <CheckCircle2 size={18} aria-hidden /> Ternyata Hadir ({count} Org)
            </button>
          </div>
        </div>
      ) : (
        <>
          {complete && (
            <p className="rounded-xl bg-primary-bg px-4 py-3 text-base font-semibold text-primary-text">
              Semua {guest.peopleInvited} tamu undangan ini sudah tercatat hadir. Gunakan tombol di bawah hanya bila ada tambahan.
            </p>
          )}

          <div className="flex items-center gap-4">
            <Stepper big value={count} onChange={setCount} label="Jumlah orang hadir" />
            <button type="button" className="btn-primary min-h-[72px] flex-1 !text-xl" onClick={onCheckIn}>
              <CheckCircle2 size={26} aria-hidden /> {complete ? 'Tambah Hadir' : 'Tandai Hadir'} ({count} Orang)
            </button>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm text-mute">
              Diundang {guest.peopleInvited} orang
              {arrived > 0 && (remaining > 0 ? `, sudah hadir ${arrived}, sisa ${remaining}` : `, sudah hadir ${arrived}`)}.
            </p>
            {canMarkTidakHadir && (
              <button type="button" className="btn-absent !min-h-[42px] !px-3.5 text-sm" onClick={onMarkTidakHadir}>
                <UserX size={17} aria-hidden /> Tandai Tidak Hadir
              </button>
            )}
          </div>
        </>
      )}

      {history.length > 0 && (
        <div>
          <h3 className="mb-2 text-base font-semibold">Riwayat Kedatangan</h3>
          <ul className="space-y-2">
            {history.map((h) => (
              <li
                key={h.id}
                className="flex min-h-[56px] items-center justify-between gap-3 rounded-xl border border-line px-4 py-2"
              >
                <span className="text-base">
                  <span className="font-semibold">{h.peopleArrived} orang</span> pukul {formatTime(h.arrivedAt)}
                </span>
                <button type="button" className="btn-danger !min-h-[44px] !px-4" onClick={() => onUndo(h.id)}>
                  <Undo2 size={18} aria-hidden /> Batalkan
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}

function WalkInForm({
  initialName,
  canManageSeating,
  onCancel,
  onDone,
}: {
  initialName: string
  canManageSeating: boolean
  onCancel: () => void
  onDone: (name: string, people: number, undo: () => Promise<void>) => void
}) {
  const tables = useTables()
  const guests = useGuests()
  const [name, setName] = useState(initialName)
  const [tier, setTier] = useState<GuestTier>('Umum')
  const [people, setPeople] = useState(1)
  const [tableId, setTableId] = useState('')
  const loads = useMemo(() => computeTableLoads(tables, guests), [tables, guests])

  const submit = async () => {
    if (!name.trim()) return
    const gid = await addWalkIn({
      name,
      people,
      tier,
      tableId: canManageSeating ? tableId || null : null,
    })
    onDone(name.trim(), people, () => deleteGuest(gid))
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
        <div className="grid grid-cols-3 gap-2" role="group" aria-label="Kategori tamu walk-in">
          {(['VIP', 'Reguler', 'Umum'] as const).map((t) => {
            const active = tier === t
            return (
              <button
                key={t}
                type="button"
                aria-pressed={active}
                onClick={() => setTier(t)}
                className={`flex min-h-[50px] select-none items-center justify-center gap-1.5 rounded-xl border text-base font-bold transition-colors ${
                  active
                    ? t === 'VIP'
                      ? 'border-vip-text bg-vip-bg text-vip-text'
                      : 'border-primary-solid bg-primary-solid text-white'
                    : 'border-line bg-surface text-ink hover:bg-subtle'
                }`}
              >
                {t === 'VIP' && <Crown size={17} aria-hidden />}
                {t}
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

      <div className="flex gap-3">
        <button type="button" className="btn-soft" onClick={onCancel}>
          Batal
        </button>
        <button type="submit" className="btn-primary min-h-[64px] flex-1 !text-lg" disabled={!name.trim()}>
          <CheckCircle2 size={24} aria-hidden /> Tambah & Tandai Hadir ({people} Orang)
        </button>
      </div>
    </form>
  )
}
