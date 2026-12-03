import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowRightLeft, CheckCircle2, ChevronDown, ChevronsDownUp, ChevronsUpDown, Pencil, Plus, Trash2, UserMinus, X } from 'lucide-react'
import { assignGuest, deleteTable, saveTable, useGuests, useTables, useWedding, type Guest, type SeatTable } from '../data/repository'
import { computeTableLoads, fullName, matchesQuery } from '../lib/guests'
import { ConfirmDialog, EmptyState, GuestPills, Modal, OverCapacity, SearchBar, Stepper, useToast } from '../components/ui'
import { SeatIcon } from '../icons'

export default function Tables({
  focusRequest,
  onFocusHandled,
}: {
  focusRequest?: { tableId: string | null; seq: number } | null
  onFocusHandled?: () => void
}) {
  const guests = useGuests()
  const tables = useTables()
  const wedding = useWedding()
  const toast = useToast()

  const [query, setQuery] = useState('')
  const deferredQuery = useDeferredValue(query)
  const [category, setCategory] = useState('')
  const [activeId, setActiveId] = useState<string | null>(null)
  const [collapsedIds, setCollapsedIds] = useState<Set<string>>(() => new Set())
  const [editing, setEditing] = useState<SeatTable | 'new' | null>(null)
  const [deleting, setDeleting] = useState<SeatTable | null>(null)
  const [moving, setMoving] = useState<Guest | null>(null)
  const cardRefs = useRef<Map<string, HTMLDivElement>>(new Map())

  const loads = useMemo(() => computeTableLoads(tables, guests), [tables, guests])
  const active = loads.find((l) => l.table.id === activeId)

  // Saat datang dari tab Ringkasan -> "Kelola di Tab Meja", pilih & buka meja tersebut.
  useEffect(() => {
    if (!focusRequest) return
    const tid = focusRequest.tableId
    setActiveId(tid)
    if (tid) {
      setCollapsedIds((prev) => {
        if (!prev.has(tid)) return prev
        const next = new Set(prev)
        next.delete(tid)
        return next
      })
      requestAnimationFrame(() => {
        cardRefs.current.get(tid)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
      })
    }
    onFocusHandled?.()
  }, [focusRequest, onFocusHandled])

  const unassigned = useMemo(() => guests.filter((g) => !g.tableId), [guests])
  const filtered = useMemo(
    () => unassigned.filter((g) => matchesQuery(g, deferredQuery) && (!category || g.category === category)),
    [unassigned, deferredQuery, category],
  )
  const unassignedPeople = useMemo(() => unassigned.reduce((s, g) => s + g.peopleInvited, 0), [unassigned])

  // Apakah semua meja (selain meja aktif bila ada >1 meja) sedang diringkas?
  const allCollapsed = useMemo(() => {
    if (loads.length === 0) return false
    const candidates = loads.length > 1 && activeId ? loads.filter((l) => l.table.id !== activeId) : loads
    return candidates.every((l) => collapsedIds.has(l.table.id))
  }, [loads, collapsedIds, activeId])

  const toggleAllCollapsed = () => {
    if (allCollapsed) {
      setCollapsedIds(new Set())
    } else {
      const next = new Set(loads.map((l) => l.table.id))
      if (activeId && loads.length > 1) next.delete(activeId)
      setCollapsedIds(next)
    }
  }

  const selectTable = (tableId: string) => {
    if (activeId === tableId) {
      setActiveId(null)
    } else {
      setActiveId(tableId)
      // Otomatis buka meja yang dipilih agar tamu yang masuk langsung terlihat
      setCollapsedIds((prev) => {
        if (!prev.has(tableId)) return prev
        const next = new Set(prev)
        next.delete(tableId)
        return next
      })
    }
  }

  const toggleCardCollapse = (tableId: string) => {
    setCollapsedIds((prev) => {
      const next = new Set(prev)
      if (next.has(tableId)) next.delete(tableId)
      else next.add(tableId)
      return next
    })
  }

  const seat = async (g: Guest, tableId: string) => {
    const l = loads.find((x) => x.table.id === tableId)
    if (!l) return
    const prev = g.tableId
    await assignGuest(g.id, tableId)
    const over = l.people + g.peopleInvited - l.table.capacity
    toast(over > 0 ? `${fullName(g)} masuk ${l.table.name}. Kelebihan +${over} kursi` : `${fullName(g)} masuk ${l.table.name}`, {
      label: 'Batalkan',
      run: () => assignGuest(g.id, prev),
    })
  }

  return (
    <div className="grid h-full min-h-0 grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)] gap-4">
      {/* Kiri: belum ada meja */}
      <section className="card flex min-h-0 flex-col gap-3 p-4" aria-label="Tamu belum ada meja">
        <div>
          <h2 className="font-display text-2xl font-semibold">Belum Ada Meja</h2>
          <p className="text-base text-mute tabular-nums">
            {unassigned.length} tamu, {unassignedPeople} orang
          </p>
        </div>
        <SearchBar value={query} onChange={setQuery} placeholder="Cari tamu…" />
        <select className="field" value={category} onChange={(e) => setCategory(e.target.value)} aria-label="Filter kategori">
          <option value="">Semua Kategori</option>
          {(wedding?.customCategories ?? []).map((c) => (
            <option key={c}>{c}</option>
          ))}
        </select>
        <div className="min-h-0 flex-1 space-y-2 overflow-y-auto pb-1 [overscroll-behavior:contain]">
          {filtered.map((g) => (
            <button
              key={g.id}
              onClick={() => (active ? seat(g, active.table.id) : toast('Pilih meja di kanan dulu, lalu ketuk tamu'))}
              className="cv-row flex min-h-[68px] w-full select-none items-center gap-3 rounded-2xl border border-line bg-surface px-4 py-3 text-left hover:bg-subtle active:scale-[0.99] [touch-action:manipulation]"
            >
              <div className="min-w-0 flex-1">
                <p className="truncate text-lg font-semibold">{fullName(g)}</p>
                <div className="mt-1 flex flex-wrap gap-1.5">
                  <GuestPills g={g} />
                </div>
              </div>
              <span className="shrink-0 text-lg font-bold tabular-nums">{g.peopleInvited} orang</span>
              {active && <Plus size={22} className="shrink-0 text-primary-text" aria-hidden />}
            </button>
          ))}
          {filtered.length === 0 && (
            <EmptyState
              title={unassigned.length ? 'Tidak ada tamu yang cocok' : guests.length ? 'Semua tamu sudah punya meja' : 'Belum ada tamu'}
              hint={unassigned.length || !guests.length ? undefined : 'Kerja bagus. Atur ulang lewat tombol Pindah atau Lepas di meja.'}
            />
          )}
        </div>
      </section>

      {/* Kanan: daftar meja */}
      <section className="flex min-h-0 flex-col gap-3" aria-label="Daftar meja">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-display text-2xl font-semibold">
            Daftar Meja {tables.length > 0 && <span className="text-lg font-normal text-mute tabular-nums">({tables.length})</span>}
          </h2>
          <div className="flex items-center gap-2">
            {tables.length > 0 && (
              <button
                type="button"
                className="btn-soft !px-4"
                onClick={toggleAllCollapsed}
              >
                {allCollapsed ? (
                  <>
                    <ChevronsUpDown size={19} aria-hidden /> Buka Semua
                  </>
                ) : (
                  <>
                    <ChevronsDownUp size={19} aria-hidden /> Ringkas Semua
                  </>
                )}
              </button>
            )}
            <button className="btn-primary" onClick={() => setEditing('new')}>
              <Plus size={22} aria-hidden /> Tambah Meja
            </button>
          </div>
        </div>

        {active ? (
          <div className="flex items-center gap-3 rounded-2xl border-2 border-primary-solid bg-primary-bg px-5 py-3 text-primary-text" role="status">
            <CheckCircle2 size={24} className="shrink-0" aria-hidden />
            <p className="min-w-0 flex-1 text-base font-semibold">
              Mode Pilih: Ketuk tamu di kiri untuk masuk ke <span className="font-bold">{active.table.name}</span>
              <span className="ml-1 font-normal tabular-nums">(sisa {Math.max(0, active.remaining)} kursi)</span>
            </p>
            <button className="btn-soft !min-h-[44px] shrink-0 !px-4" onClick={() => setActiveId(null)}>
              <X size={18} aria-hidden /> Selesai
            </button>
          </div>
        ) : (
          tables.length > 0 && <p className="rounded-2xl bg-subtle px-5 py-3 text-base text-mute">Ketuk sebuah meja untuk mulai memasukkan tamu dengan satu ketukan.</p>
        )}

        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto pb-2 [overscroll-behavior:contain]">
          {loads.map((l) => {
            const isActive = l.table.id === activeId
            const isCollapsed = collapsedIds.has(l.table.id)
            return (
              <div
                key={l.table.id}
                ref={(el) => {
                  if (el) cardRefs.current.set(l.table.id, el)
                  else cardRefs.current.delete(l.table.id)
                }}
                className={`card overflow-hidden transition-colors ${isActive ? 'border-primary-solid bg-subtle ring-2 ring-primary-solid' : ''}`}
              >
                <div className="flex min-h-[68px] items-center gap-2 px-4 py-2.5">
                  <button
                    type="button"
                    aria-pressed={isActive}
                    onClick={() => selectTable(l.table.id)}
                    className="flex min-w-0 flex-1 select-none items-center justify-between gap-3 rounded-xl py-1 text-left [touch-action:manipulation]"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-display text-2xl font-semibold leading-snug">{l.table.name}</p>
                      <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm text-mute tabular-nums">
                        <span className="inline-flex items-center gap-1">
                          <SeatIcon size={16} /> Terisi {l.people} / {l.table.capacity} kursi
                        </span>
                        <span>·</span>
                        <span>{l.guests.length} tamu</span>
                      </p>
                    </div>
                    {l.remaining < 0 ? (
                      <OverCapacity by={-l.remaining} />
                    ) : l.remaining === 0 ? (
                      <span className="pill bg-primary-bg text-primary-text">Penuh</span>
                    ) : (
                      <span className="pill bg-primary-bg text-primary-text tabular-nums">Sisa {l.remaining} kursi</span>
                    )}
                  </button>

                  <button
                    type="button"
                    aria-expanded={!isCollapsed}
                    aria-label={isCollapsed ? `Buka rincian ${l.table.name}` : `Ringkas ${l.table.name}`}
                    onClick={() => toggleCardCollapse(l.table.id)}
                    className="flex h-12 w-12 shrink-0 select-none items-center justify-center rounded-xl border border-line bg-surface text-ink transition-colors hover:bg-subtle active:scale-95 [touch-action:manipulation]"
                  >
                    <ChevronDown size={20} className={`transition-transform duration-150 ${isCollapsed ? '' : 'rotate-180'}`} aria-hidden />
                  </button>
                </div>

                {/* Bar progres mini (selalu tampil, baik ringkas maupun terbuka) */}
                <div className={`mx-4 h-2 overflow-hidden rounded-full bg-subtle ${isCollapsed ? 'mb-3' : ''}`} aria-hidden>
                  <div
                    className={`h-full origin-left rounded-full transition-transform duration-200 ${l.remaining < 0 ? 'bg-warn-text' : 'bg-primary-solid'}`}
                    style={{ transform: `scaleX(${Math.min(1, l.people / l.table.capacity)})` }}
                  />
                </div>

                {!isCollapsed && (
                  <>
                    <ul className="space-y-2 px-4 pt-3">
                      {l.guests.map((g) => (
                        <li key={g.id} className="flex min-h-[56px] items-center gap-3 rounded-xl border border-line bg-surface px-3 py-2">
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-base font-semibold">{fullName(g)}</p>
                            <p className="text-sm text-mute tabular-nums">{g.peopleInvited} orang</p>
                          </div>
                          <button className="btn-soft !min-h-[44px] !px-4" onClick={() => setMoving(g)}>
                            <ArrowRightLeft size={18} aria-hidden /> Pindah
                          </button>
                          <button
                            className="btn-soft !min-h-[44px] !px-4"
                            onClick={async () => {
                              await assignGuest(g.id, null)
                              toast(`${fullName(g)} dilepas dari ${l.table.name}`, { label: 'Batalkan', run: () => assignGuest(g.id, l.table.id) })
                            }}
                          >
                            <UserMinus size={18} aria-hidden /> Lepas
                          </button>
                        </li>
                      ))}
                      {l.guests.length === 0 && <li className="py-1 text-base text-mute">Belum ada tamu di meja ini.</li>}
                    </ul>

                    <div className="flex justify-end gap-2 px-4 py-3">
                      <button className="btn-soft !min-h-[44px] !px-4" onClick={() => setEditing(l.table)}>
                        <Pencil size={18} aria-hidden /> Ubah Meja
                      </button>
                      <button className="btn-danger !min-h-[44px] !px-4" onClick={() => setDeleting(l.table)}>
                        <Trash2 size={18} aria-hidden /> Hapus Meja
                      </button>
                    </div>
                  </>
                )}
              </div>
            )
          })}
          {tables.length === 0 && <EmptyState title="Belum ada meja" hint="Ketuk Tambah Meja untuk membuat meja pertama, misalnya Meja 1 berkapasitas 10." />}
        </div>
      </section>

      {editing && <TableForm table={editing === 'new' ? undefined : editing} onClose={() => setEditing(null)} />}
      {deleting && (
        <ConfirmDialog
          title="Hapus meja?"
          confirmLabel="Ya, Hapus Meja"
          message={`${deleting.name} akan dihapus. Tamu di meja ini tidak ikut terhapus, mereka kembali ke daftar Belum Ada Meja.`}
          onClose={() => setDeleting(null)}
          onConfirm={async () => {
            if (activeId === deleting.id) setActiveId(null)
            await deleteTable(deleting.id)
            toast('Meja dihapus')
          }}
        />
      )}
      {moving && (
        <Modal title={`Pindahkan ${fullName(moving)}`} onClose={() => setMoving(null)}>
          <p className="mb-3 text-base text-mute">Ketuk meja tujuan ({moving.peopleInvited} orang).</p>
          <div className="space-y-2">
            {loads
              .filter((l) => l.table.id !== moving.tableId)
              .map((l) => {
                const after = l.remaining - moving.peopleInvited
                return (
                  <button
                    key={l.table.id}
                    className="flex min-h-[60px] w-full select-none items-center justify-between gap-3 rounded-xl border border-line bg-surface px-4 py-3 text-left hover:bg-subtle [touch-action:manipulation]"
                    onClick={async () => {
                      await seat(moving, l.table.id)
                      setMoving(null)
                    }}
                  >
                    <span className="text-lg font-semibold">{l.table.name}</span>
                    {after < 0 ? <OverCapacity by={-after} /> : <span className="pill bg-primary-bg text-primary-text tabular-nums">Sisa {after} kursi</span>}
                  </button>
                )
              })}
            {loads.length < 2 && <EmptyState title="Belum ada meja lain" hint="Tambahkan meja dulu." />}
          </div>
        </Modal>
      )}
    </div>
  )
}

function TableForm({ table, onClose }: { table?: SeatTable; onClose: () => void }) {
  const toast = useToast()
  const [name, setName] = useState(table?.name ?? '')
  const [capacity, setCapacity] = useState(table?.capacity ?? 10)
  return (
    <Modal title={table ? 'Ubah Meja' : 'Tambah Meja'} onClose={onClose} dismissOnBackdrop={false}>
      <form
        className="space-y-5"
        onSubmit={async (e) => {
          e.preventDefault()
          if (!name.trim()) return
          await saveTable({ name, capacity }, table?.id)
          toast(table ? 'Meja diperbarui' : 'Meja ditambahkan')
          onClose()
        }}
      >
        <div>
          <label className="label" htmlFor="t-name">Nama Meja</label>
          <input id="t-name" name="nama-meja" autoComplete="off" className="field text-lg" value={name} onChange={(e) => setName(e.target.value)} placeholder="Contoh: Meja 1, VIP A, Keluarga 2" autoFocus required />
        </div>
        <div>
          <span className="label">Kapasitas (kursi)</span>
          <Stepper value={capacity} onChange={setCapacity} label="Kapasitas meja" />
        </div>
        <div className="flex justify-end gap-3 border-t border-line pt-4">
          <button type="button" className="btn-soft" onClick={onClose}>Batal</button>
          <button type="submit" className="btn-primary" disabled={!name.trim()}>Simpan Meja</button>
        </div>
      </form>
    </Modal>
  )
}
