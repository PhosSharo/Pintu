import { useEffect, useMemo, useState } from 'react'
import { ArrowRight, CheckCircle2, ChevronRight, Undo2, UserPlus, Users, History } from 'lucide-react'
import { addWalkIn, checkIn, undoArrival, useArrivals, useGuests, useTables, type Guest } from '../data/repository'
import { computeStats, computeTableLoads, fullName, formatTime, matchesQuery } from '../lib/guests'
import { EmptyState, FilterPills, GuestPills, SearchBar, Stepper, StatusPill, TableBadge, useToast } from '../components/ui'
import { SeatIcon } from '../icons'

type Filter = 'all' | 'pending' | 'arrived' | 'vip'

export default function Checkin() {
  const guests = useGuests()
  const tables = useTables()
  const arrivals = useArrivals()
  const toast = useToast()

  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<Filter>('all')
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [count, setCount] = useState(1)
  const [walkIn, setWalkIn] = useState<string | null>(null) // nama awal; null = tertutup

  const stats = useMemo(() => computeStats(guests, arrivals), [guests, arrivals])
  const tableName = useMemo(() => new Map(tables.map((t) => [t.id, t.name])), [tables])
  const arrivedOf = (g: Guest) => stats.arrivedByGuest.get(g.id) ?? 0

  const list = useMemo(
    () =>
      guests.filter((g) => {
        if (!matchesQuery(g, query)) return false
        const a = stats.arrivedByGuest.get(g.id) ?? 0
        if (filter === 'pending') return a === 0
        if (filter === 'arrived') return a > 0
        if (filter === 'vip') return g.isVip
        return true
      }),
    [guests, query, filter, stats],
  )

  const selected = guests.find((g) => g.id === selectedId) ?? null
  const selectedArrived = selected ? arrivedOf(selected) : 0

  // Isi stepper otomatis: sisa tamu yang diharapkan, atau jumlah undangan.
  useEffect(() => {
    if (!selected) return
    const remaining = selected.peopleInvited - selectedArrived
    setCount(remaining > 0 ? remaining : 1)
  }, [selected?.id, selected?.peopleInvited, selectedArrived]) // eslint-disable-line react-hooks/exhaustive-deps

  const lastArrival = arrivals[0]
  const lastGuest = lastArrival ? guests.find((g) => g.id === lastArrival.guestId) : undefined

  const doCheckIn = async () => {
    if (!selected) return
    await checkIn(selected.id, count)
    toast(`${fullName(selected)} tercatat hadir (${count} orang)`)
    // Siap untuk tamu berikutnya.
    setSelectedId(null)
    setQuery('')
  }

  const doUndoLast = async () => {
    if (!lastArrival) return
    await undoArrival(lastArrival.id)
    toast('Check-in terakhir dibatalkan')
  }

  const pct = stats.totalInvited ? Math.min(100, Math.round((stats.totalArrived / stats.totalInvited) * 100)) : 0

  return (
    <div className="flex h-full min-h-0 flex-col gap-4">
      {/* Ringkasan */}
      <div className="grid grid-cols-3 gap-4">
        <div className="card relative overflow-hidden px-5 py-3">
          <p className="text-sm font-semibold text-mute">Total Hadir</p>
          <p className="font-display text-3xl font-semibold tabular-nums">
            {stats.totalArrived} <span className="text-xl text-mute">/ {stats.totalInvited} Orang</span>
          </p>
          <div className="absolute inset-x-0 bottom-0 h-1.5 bg-subtle" aria-hidden>
            <div className="h-full bg-primary-solid transition-[width] duration-300" style={{ width: `${pct}%` }} />
          </div>
        </div>
        <div className="card px-5 py-3">
          <p className="text-sm font-semibold text-mute">Undangan Hadir</p>
          <p className="font-display text-3xl font-semibold tabular-nums">
            {stats.invitedGuestsArrived} <span className="text-xl text-mute">/ {stats.invitedGuests}</span>
          </p>
        </div>
        <div className="card px-5 py-3">
          <p className="text-sm font-semibold text-mute">Walk-in</p>
          <p className="font-display text-3xl font-semibold tabular-nums">
            {stats.walkInPeople} <span className="text-xl text-mute">Orang</span>
          </p>
        </div>
      </div>

      <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)] gap-4">
        {/* Kiri: pencarian + daftar */}
        <section className="card flex min-h-0 flex-col gap-3 p-4" aria-label="Cari tamu">
          <SearchBar value={query} onChange={setQuery} placeholder="Cari nama, gelar, kategori, atau catatan" />
          <div className="flex items-center justify-between gap-2">
            <FilterPills<Filter>
              value={filter}
              onChange={setFilter}
              options={[
                { id: 'all', label: 'Semua' },
                { id: 'pending', label: 'Belum Hadir' },
                { id: 'arrived', label: 'Sudah Hadir' },
                { id: 'vip', label: 'VIP' },
              ]}
            />
            <button className="btn-tint shrink-0 !px-4" onClick={() => setWalkIn(query.trim())}>
              <UserPlus size={20} /> Walk-in
            </button>
          </div>

          <div className="-mx-1 min-h-0 flex-1 space-y-2 overflow-y-auto px-1 pb-1">
            {list.map((g) => {
              const a = arrivedOf(g)
              const active = g.id === selectedId
              return (
                <button
                  key={g.id}
                  onClick={() => {
                    setWalkIn(null)
                    setSelectedId(g.id)
                  }}
                  aria-pressed={active}
                  className={`flex min-h-[76px] w-full items-center gap-3 rounded-2xl border px-4 py-3 text-left transition-colors active:scale-[0.99] ${
                    active ? 'border-primary-solid bg-subtle ring-2 ring-primary-solid' : 'border-line bg-surface hover:bg-subtle'
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-lg font-semibold">{fullName(g)}</p>
                    <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                      <GuestPills g={g} />
                      <TableBadge name={g.tableId ? tableName.get(g.tableId) : undefined} />
                    </div>
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-1.5">
                    <StatusPill arrived={a} invited={g.peopleInvited} />
                    {a === 0 && <span className="text-sm text-mute">{g.peopleInvited} orang</span>}
                  </div>
                  <ChevronRight className="shrink-0 text-mute" size={20} />
                </button>
              )
            })}

            {list.length === 0 && guests.length === 0 && (
              <EmptyState title="Belum ada tamu" hint="Tambahkan tamu di tab Tamu, atau muat data contoh di Pengaturan. Tamu tanpa undangan bisa langsung lewat tombol Walk-in." />
            )}
            {list.length === 0 && guests.length > 0 && (
              <div className="space-y-3">
                {query.trim() ? (
                  <button
                    onClick={() => setWalkIn(query.trim())}
                    className="flex min-h-[88px] w-full items-center gap-4 rounded-2xl border-2 border-dashed border-primary-solid bg-primary-bg px-5 py-4 text-left text-primary-text active:scale-[0.99]"
                  >
                    <UserPlus size={30} className="shrink-0" />
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-semibold">Tidak ada tamu yang cocok</span>
                      <span className="block truncate text-xl font-bold">+ Tambah Walk-in: "{query.trim()}"</span>
                    </span>
                    <ArrowRight size={24} />
                  </button>
                ) : (
                  <EmptyState title="Tidak ada tamu di filter ini" hint="Ganti filter di atas untuk melihat tamu lainnya." />
                )}
              </div>
            )}
          </div>
        </section>

        {/* Kanan: panel check-in */}
        <section className="card flex min-h-0 flex-col overflow-hidden" aria-label="Panel check-in">
          <div className="min-h-0 flex-1 overflow-y-auto p-5">
            {walkIn !== null ? (
              <WalkInForm
                key={walkIn}
                initialName={walkIn}
                onCancel={() => setWalkIn(null)}
                onDone={(name, people) => {
                  setWalkIn(null)
                  setQuery('')
                  toast(`Walk-in ${name} tercatat hadir (${people} orang)`)
                }}
              />
            ) : selected ? (
              <GuestPanel
                guest={selected}
                tableName={selected.tableId ? tableName.get(selected.tableId) : undefined}
                arrived={selectedArrived}
                count={count}
                setCount={setCount}
                history={(stats.arrivalsByGuest.get(selected.id) ?? []).slice().sort((a, b) => b.arrivedAt.localeCompare(a.arrivedAt))}
                onCheckIn={doCheckIn}
                onReset={() => setSelectedId(null)}
                onUndo={async (id) => {
                  await undoArrival(id)
                  toast('Check-in dibatalkan')
                }}
              />
            ) : (
              <div className="flex h-full flex-col items-center justify-center gap-3 px-8 text-center text-mute">
                <Users size={44} strokeWidth={1.5} />
                <p className="font-display text-2xl font-semibold text-ink">Siap menyambut tamu</p>
                <p className="max-w-xs text-base">Ketik nama tamu di kiri, lalu ketuk namanya untuk melihat nomor meja dan mencatat kehadiran.</p>
              </div>
            )}
          </div>

          {/* Terakhir check-in */}
          <div className="flex items-center gap-3 border-t border-line bg-subtle px-5 py-3">
            <History size={20} className="shrink-0 text-mute" />
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold text-mute">Terakhir Check-in</p>
              {lastArrival ? (
                <p className="truncate text-base font-semibold">
                  {lastGuest ? fullName(lastGuest) : 'Tamu dihapus'}, {lastArrival.peopleArrived} orang, pukul {formatTime(lastArrival.arrivedAt)}
                </p>
              ) : (
                <p className="text-base text-mute">Belum ada check-in</p>
              )}
            </div>
            <button className="btn-soft shrink-0" onClick={doUndoLast} disabled={!lastArrival}>
              <Undo2 size={20} /> Undo
            </button>
          </div>
        </section>
      </div>
    </div>
  )
}

function GuestPanel({
  guest,
  tableName,
  arrived,
  count,
  setCount,
  history,
  onCheckIn,
  onReset,
  onUndo,
}: {
  guest: Guest
  tableName?: string
  arrived: number
  count: number
  setCount: (n: number) => void
  history: { id: string; peopleArrived: number; arrivedAt: string }[]
  onCheckIn: () => void
  onReset: () => void
  onUndo: (id: string) => void
}) {
  const remaining = guest.peopleInvited - arrived
  return (
    <div className="animate-fade space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="font-display text-3xl font-semibold leading-tight">{fullName(guest)}</h2>
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            <GuestPills g={guest} />
            <StatusPill arrived={arrived} invited={guest.peopleInvited} />
          </div>
        </div>
        <button className="btn-soft shrink-0" onClick={onReset}>
          Ganti Tamu
        </button>
      </div>

      {guest.note && (
        <p className="rounded-xl bg-subtle px-4 py-3 text-base">
          <span className="font-semibold">Catatan: </span>
          {guest.note}
        </p>
      )}

      {tableName ? (
        <div className="rounded-3xl bg-primary-text px-6 py-5 text-center text-white">
          <p className="flex items-center justify-center gap-2 text-base font-semibold opacity-90">
            <SeatIcon size={20} /> Antar ke meja
          </p>
          <p className="font-display text-7xl font-bold leading-none tracking-tight [overflow-wrap:anywhere]">{tableName}</p>
        </div>
      ) : (
        <div className="rounded-3xl border-2 border-warn-text bg-warn-bg px-6 py-6 text-center text-warn-text">
          <p className="font-display text-5xl font-bold leading-none">Belum Ada Meja</p>
          <p className="mt-2 text-base font-semibold">Arahkan tamu ke area tunggu, atau tentukan meja di tab Meja.</p>
        </div>
      )}

      <div className="flex items-center gap-4">
        <Stepper big value={count} onChange={setCount} label="Jumlah orang hadir" />
        <button className="btn-primary min-h-[72px] flex-1 !text-xl" onClick={onCheckIn}>
          <CheckCircle2 size={26} /> Tandai Hadir ({count} Orang)
        </button>
      </div>
      <p className="text-sm text-mute">
        Diundang {guest.peopleInvited} orang
        {arrived > 0 && (remaining > 0 ? `, sudah hadir ${arrived}, sisa ${remaining}` : `, sudah hadir ${arrived}`)}. Jumlah boleh lebih atau kurang dari undangan.
      </p>

      {history.length > 0 && (
        <div>
          <h3 className="mb-2 text-base font-semibold">Riwayat Kedatangan</h3>
          <ul className="space-y-2">
            {history.map((h) => (
              <li key={h.id} className="flex min-h-[56px] items-center justify-between gap-3 rounded-xl border border-line px-4 py-2">
                <span className="text-base">
                  <span className="font-semibold">{h.peopleArrived} orang</span> pukul {formatTime(h.arrivedAt)}
                </span>
                <button className="btn-danger !min-h-[44px] !px-4" onClick={() => onUndo(h.id)}>
                  <Undo2 size={18} /> Batalkan
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}

function WalkInForm({ initialName, onCancel, onDone }: { initialName: string; onCancel: () => void; onDone: (name: string, people: number) => void }) {
  const tables = useTables()
  const guests = useGuests()
  const [name, setName] = useState(initialName)
  const [people, setPeople] = useState(1)
  const [tableId, setTableId] = useState('')
  const loads = useMemo(() => computeTableLoads(tables, guests), [tables, guests])

  const submit = async () => {
    if (!name.trim()) return
    await addWalkIn({ name, people, tableId: tableId || null })
    onDone(name.trim(), people)
  }

  return (
    <form
      className="animate-fade space-y-5"
      onSubmit={(e) => {
        e.preventDefault()
        void submit()
      }}
    >
      <div>
        <h2 className="font-display text-3xl font-semibold">Tambah Walk-in</h2>
        <p className="text-base text-mute">Tamu tanpa undangan langsung dicatat hadir.</p>
      </div>
      <div>
        <label className="label" htmlFor="wi-name">Nama Tamu</label>
        <input id="wi-name" className="field text-lg" value={name} onChange={(e) => setName(e.target.value)} placeholder="Contoh: Bpk. Rudi Hartono" autoFocus={!initialName} />
      </div>
      <div>
        <span className="label">Jumlah Orang</span>
        <Stepper big value={people} onChange={setPeople} label="Jumlah orang walk-in" />
      </div>
      <div>
        <label className="label" htmlFor="wi-table">Meja (opsional)</label>
        <select id="wi-table" className="field" value={tableId} onChange={(e) => setTableId(e.target.value)}>
          <option value="">Belum Ada Meja</option>
          {loads.map((l) => (
            <option key={l.table.id} value={l.table.id}>
              {l.table.name} ({l.remaining >= 0 ? `sisa ${l.remaining} kursi` : `kelebihan ${-l.remaining} kursi`})
            </option>
          ))}
        </select>
      </div>
      <div className="flex gap-3">
        <button type="button" className="btn-soft" onClick={onCancel}>Batal</button>
        <button type="submit" className="btn-primary min-h-[64px] flex-1 !text-lg" disabled={!name.trim()}>
          <CheckCircle2 size={24} /> Tambah & Tandai Hadir ({people} Orang)
        </button>
      </div>
    </form>
  )
}
