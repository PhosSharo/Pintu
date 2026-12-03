import { useDeferredValue, useMemo, useRef, useState } from 'react'
import { ArrowRight, CheckCircle2, ChevronRight, History, Undo2, UserPlus, Users } from 'lucide-react'
import { addWalkIn, assignGuest, checkIn, deleteGuest, undoArrival, useArrivals, useGuests, useTables, type Guest } from '../data/repository'
import { computeStats, computeTableLoads, fullName, formatTime, matchesQuery } from '../lib/guests'
import { EmptyState, FilterPills, GuestPills, SearchBar, Stepper, StatusPill, TableBadge, useToast } from '../components/ui'
import { SeatIcon } from '../icons'
import FirstRun from './FirstRun'

type Filter = 'all' | 'pending' | 'arrived' | 'vip'
const FILTERS: { id: Filter; label: string }[] = [
  { id: 'all', label: 'Semua' },
  { id: 'pending', label: 'Belum Hadir' },
  { id: 'arrived', label: 'Sudah Hadir' },
  { id: 'vip', label: 'VIP' },
]

export default function Checkin({ onNavigate }: { onNavigate: (tab: 'tamu' | 'meja' | 'pengaturan') => void }) {
  const guests = useGuests()
  const tables = useTables()
  const arrivals = useArrivals()
  const toast = useToast()
  const searchRef = useRef<HTMLInputElement>(null)

  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<Filter>('all')
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [override, setOverride] = useState<{ key: string; n: number } | null>(null)
  const [walkIn, setWalkIn] = useState<string | null>(null) // nama awal; null = tertutup

  // Ketikan tetap responsif; penyaringan daftar boleh tertinggal sesaat.
  const deferredQuery = useDeferredValue(query)

  const stats = useMemo(() => computeStats(guests, arrivals), [guests, arrivals])
  const loads = useMemo(() => computeTableLoads(tables, guests), [tables, guests])
  const tableName = useMemo(() => new Map(tables.map((t) => [t.id, t.name])), [tables])
  const guestById = useMemo(() => new Map(guests.map((g) => [g.id, g])), [guests])
  const lastArrivedAt = useMemo(() => {
    const m = new Map<string, string>()
    for (const a of arrivals) if (!m.has(a.guestId)) m.set(a.guestId, a.arrivedAt) // arrivals terbaru lebih dulu
    return m
  }, [arrivals])

  const list = useMemo(() => {
    const out = guests.filter((g) => {
      if (!matchesQuery(g, deferredQuery)) return false
      const a = stats.arrivedByGuest.get(g.id) ?? 0
      if (filter === 'pending') return a === 0
      if (filter === 'arrived') return a > 0
      if (filter === 'vip') return g.isVip
      return true
    })
    // "Sudah Hadir": yang terbaru datang di paling atas
    if (filter === 'arrived') out.sort((a, b) => (lastArrivedAt.get(b.id) ?? '').localeCompare(lastArrivedAt.get(a.id) ?? ''))
    return out
  }, [guests, deferredQuery, filter, stats, lastArrivedAt])

  // Bila hanya satu tamu cocok, panelnya langsung tampil tanpa perlu mengetuk lagi.
  const soleMatch = query.trim() && deferredQuery === query && list.length === 1 ? list[0] : null
  const selected = (selectedId ? guestById.get(selectedId) : undefined) ?? soleMatch ?? null
  const selectedArrived = selected ? (stats.arrivedByGuest.get(selected.id) ?? 0) : 0

  // Jumlah awal stepper diturunkan saat render: sisa tamu yang diharapkan, atau jumlah undangan.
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
    // Papan ketik sudah terbuka? Biarkan terbuka agar langsung mengetik tamu berikutnya.
    if (hadFocus) searchRef.current?.focus()
  }

  const doCheckIn = async () => {
    if (!selected) return
    const id = await checkIn(selected.id, count)
    toast(`${fullName(selected)} hadir, ${count} orang`, { label: 'Batalkan', run: () => undoArrival(id) })
    readyForNext()
  }

  const doUndoLast = async () => {
    if (!lastArrival) return
    await undoArrival(lastArrival.id)
    toast('Check-in terakhir dibatalkan')
  }

  const pct = stats.totalInvited ? Math.min(1, stats.totalArrived / stats.totalInvited) : 0

  if (guests.length === 0 && tables.length === 0 && walkIn === null) {
    return <FirstRun onNavigate={onNavigate} onWalkIn={() => setWalkIn('')} />
  }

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
            <div className="h-full origin-left bg-primary-solid transition-transform duration-300" style={{ transform: `scaleX(${pct})` }} />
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
          <SearchBar
            inputRef={searchRef}
            value={query}
            onChange={(v) => {
              setQuery(v)
              setSelectedId(null)
            }}
            onEnter={() => list[0] && setSelectedId(list[0].id)}
            placeholder="Cari nama, gelar, kategori, atau catatan…"
          />
          <div className="flex items-start justify-between gap-2">
            <FilterPills<Filter> value={filter} onChange={setFilter} options={FILTERS} />
            <button className="btn-tint shrink-0 !px-4" onClick={() => setWalkIn(query.trim())}>
              <UserPlus size={20} aria-hidden /> Walk-in
            </button>
          </div>

          <div className="-mx-1 min-h-0 flex-1 space-y-2 overflow-y-auto px-1 pb-1 [overscroll-behavior:contain]">
            {list.map((g) => {
              const a = stats.arrivedByGuest.get(g.id) ?? 0
              const active = g.id === selected?.id && walkIn === null
              return (
                <button
                  key={g.id}
                  onClick={() => {
                    setWalkIn(null)
                    setSelectedId(g.id)
                  }}
                  aria-pressed={active}
                  className={`cv-row flex min-h-[76px] w-full items-center gap-3 rounded-2xl border px-4 py-3 text-left transition-[transform,background-color,box-shadow] duration-150 active:scale-[0.99] ${
                    active ? 'border-primary-solid bg-subtle ring-2 ring-primary-solid' : 'border-line bg-surface hover:bg-subtle'
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-lg font-semibold" title={fullName(g)}>
                      {fullName(g)}
                    </p>
                    <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                      <GuestPills g={g} />
                      <TableBadge name={g.tableId ? tableName.get(g.tableId) : undefined} />
                    </div>
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-1.5">
                    <StatusPill arrived={a} invited={g.peopleInvited} />
                    {a === 0 && <span className="text-sm text-mute">{g.peopleInvited} orang</span>}
                  </div>
                  <ChevronRight className="shrink-0 text-mute" size={20} aria-hidden />
                </button>
              )
            })}

            {list.length === 0 && guests.length > 0 && (
              <>
                {query.trim() ? (
                  <button
                    onClick={() => setWalkIn(query.trim())}
                    className="flex min-h-[88px] w-full items-center gap-4 rounded-2xl border-2 border-dashed border-primary-solid bg-primary-bg px-5 py-4 text-left text-primary-text transition-transform active:scale-[0.99]"
                  >
                    <UserPlus size={30} className="shrink-0" aria-hidden />
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-semibold">Tidak ada tamu yang cocok</span>
                      <span className="block truncate text-xl font-bold">+ Tambah Walk-in: "{query.trim()}"</span>
                    </span>
                    <ArrowRight size={24} aria-hidden />
                  </button>
                ) : (
                  <EmptyState title="Tidak ada tamu di filter ini" hint="Ganti filter di atas untuk melihat tamu lainnya." />
                )}
              </>
            )}
            {list.length === 0 && guests.length === 0 && <EmptyState title="Belum ada tamu" hint="Tamu tanpa undangan bisa langsung dicatat lewat tombol Walk-in." />}
          </div>
        </section>

        {/* Kanan: panel check-in */}
        <section className="card flex min-h-0 flex-col overflow-hidden" aria-label="Panel check-in">
          <div className="min-h-0 flex-1 overflow-y-auto p-5 [overscroll-behavior:contain]">
            {walkIn !== null ? (
              <WalkInForm
                key={walkIn}
                initialName={walkIn}
                onCancel={() => setWalkIn(null)}
                onDone={(name, people, undo) => {
                  setWalkIn(null)
                  setQuery('')
                  toast(`Walk-in ${name} hadir, ${people} orang`, { label: 'Batalkan', run: undo })
                }}
              />
            ) : selected ? (
              <GuestPanel
                guest={selected}
                tableName={selected.tableId ? tableName.get(selected.tableId) : undefined}
                arrived={selectedArrived}
                count={count}
                setCount={setCount}
                loads={loads}
                history={(stats.arrivalsByGuest.get(selected.id) ?? []).slice().sort((a, b) => b.arrivedAt.localeCompare(a.arrivedAt))}
                onCheckIn={doCheckIn}
                onReset={() => {
                  setSelectedId(null)
                  setQuery('')
                }}
                onAssign={async (tableId) => {
                  await assignGuest(selected.id, tableId)
                }}
                onUndo={async (id) => {
                  await undoArrival(id)
                  toast('Check-in dibatalkan')
                }}
              />
            ) : (
              <div className="flex h-full flex-col items-center justify-center gap-3 px-8 text-center text-mute">
                <Users size={44} strokeWidth={1.5} aria-hidden />
                <p className="font-display text-2xl font-semibold text-ink">Siap menyambut tamu</p>
                <p className="max-w-xs text-base">Ketik nama tamu di kiri. Bila hanya satu yang cocok, nomor mejanya langsung muncul di sini.</p>
              </div>
            )}
          </div>

          {/* Terakhir check-in */}
          <div className="flex items-center gap-3 border-t border-line bg-subtle px-5 py-3">
            <History size={20} className="shrink-0 text-mute" aria-hidden />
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
              <Undo2 size={20} aria-hidden /> Undo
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
  loads,
  history,
  onCheckIn,
  onReset,
  onAssign,
  onUndo,
}: {
  guest: Guest
  tableName?: string
  arrived: number
  count: number
  setCount: (n: number) => void
  loads: ReturnType<typeof computeTableLoads>
  history: { id: string; peopleArrived: number; arrivedAt: string }[]
  onCheckIn: () => void
  onReset: () => void
  onAssign: (tableId: string) => void
  onUndo: (id: string) => void
}) {
  const remaining = guest.peopleInvited - arrived
  const complete = arrived > 0 && remaining <= 0
  return (
    <div className="space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="font-display text-3xl font-semibold leading-tight [overflow-wrap:anywhere]">{fullName(guest)}</h2>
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
        <p className="rounded-xl bg-subtle px-4 py-3 text-base [overflow-wrap:anywhere]">
          <span className="font-semibold">Catatan: </span>
          {guest.note}
        </p>
      )}

      {tableName ? (
        <div className="rounded-3xl bg-primary-text px-6 py-5 text-center text-white">
          <p className="flex items-center justify-center gap-2 text-base font-semibold opacity-90">
            <SeatIcon size={20} /> Antar ke meja
          </p>
          <p className="font-display text-[clamp(3rem,6.5vw,5.5rem)] font-bold leading-none tracking-tight [overflow-wrap:anywhere]">{tableName}</p>
        </div>
      ) : (
        <div className="rounded-3xl border-2 border-warn-text bg-warn-bg px-6 py-5 text-center text-warn-text">
          <p className="font-display text-5xl font-bold leading-none">Belum Ada Meja</p>
          {loads.length > 0 ? (
            <div className="mx-auto mt-3 max-w-sm">
              <label className="mb-1.5 block text-sm font-semibold" htmlFor="quick-table">
                Tentukan meja sekarang
              </label>
              <select
                id="quick-table"
                className="field border-warn-text/40"
                value=""
                onChange={(e) => e.target.value && onAssign(e.target.value)}
              >
                <option value="">Pilih meja…</option>
                {loads.map((l) => (
                  <option key={l.table.id} value={l.table.id}>
                    {l.table.name} ({l.remaining >= 0 ? `sisa ${l.remaining} kursi` : `kelebihan ${-l.remaining} kursi`})
                  </option>
                ))}
              </select>
            </div>
          ) : (
            <p className="mt-2 text-base font-semibold">Buat meja di tab Meja untuk menentukan tempat duduk.</p>
          )}
        </div>
      )}

      {complete && (
        <p className="rounded-xl bg-primary-bg px-4 py-3 text-base font-semibold text-primary-text">
          Semua {guest.peopleInvited} tamu undangan ini sudah tercatat hadir. Gunakan tombol di bawah hanya bila ada tamu tambahan.
        </p>
      )}

      <div className="flex items-center gap-4">
        <Stepper big value={count} onChange={setCount} label="Jumlah orang hadir" />
        <button className="btn-primary min-h-[72px] flex-1 !text-xl" onClick={onCheckIn}>
          <CheckCircle2 size={26} aria-hidden /> {complete ? 'Tambah Hadir' : 'Tandai Hadir'} ({count} Orang)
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

function WalkInForm({ initialName, onCancel, onDone }: { initialName: string; onCancel: () => void; onDone: (name: string, people: number, undo: () => Promise<void>) => void }) {
  const tables = useTables()
  const guests = useGuests()
  const [name, setName] = useState(initialName)
  const [people, setPeople] = useState(1)
  const [tableId, setTableId] = useState('')
  const loads = useMemo(() => computeTableLoads(tables, guests), [tables, guests])

  const submit = async () => {
    if (!name.trim()) return
    const gid = await addWalkIn({ name, people, tableId: tableId || null })
    // Batalkan = hapus tamu walk-in berikut kedatangannya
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
        <p className="text-base text-mute">Tamu tanpa undangan langsung dicatat hadir.</p>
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
        <span className="label">Jumlah Orang</span>
        <Stepper big value={people} onChange={setPeople} label="Jumlah orang walk-in" />
      </div>
      <div>
        <label className="label" htmlFor="wi-table">
          Meja (opsional)
        </label>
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
