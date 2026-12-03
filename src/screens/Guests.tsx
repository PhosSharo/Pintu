import { lazy, Suspense, useDeferredValue, useMemo, useState } from 'react'
import { FileUp, Pencil, Plus, Trash2 } from 'lucide-react'
import { deleteGuest, useArrivals, useGuests, useTables, useWedding, type Guest } from '../data/repository'
import { computeStats, fullName, matchesQuery } from '../lib/guests'
import { ConfirmDialog, EmptyState, GuestPills, SearchBar, TableBadge, useToast } from '../components/ui'
import GuestForm from '../components/GuestForm'

// Dimuat saat dibutuhkan; tetap tersedia offline lewat cache PWA
const CsvImportModal = lazy(() => import('../components/CsvImportModal'))

type TableFilter = 'all' | 'seated' | 'none'

export default function Guests() {
  const guests = useGuests()
  const tables = useTables()
  const arrivals = useArrivals()
  const wedding = useWedding()
  const toast = useToast()

  const [query, setQuery] = useState('')
  const deferredQuery = useDeferredValue(query)
  const [category, setCategory] = useState('')
  const [tableFilter, setTableFilter] = useState<TableFilter>('all')
  const [vipOnly, setVipOnly] = useState(false)
  const [editing, setEditing] = useState<Guest | 'new' | null>(null)
  const [importing, setImporting] = useState(false)
  const [deleting, setDeleting] = useState<Guest | null>(null)

  const tableName = useMemo(() => new Map(tables.map((t) => [t.id, t.name])), [tables])
  const stats = useMemo(() => computeStats(guests, arrivals), [guests, arrivals])

  const list = useMemo(
    () =>
      guests.filter(
        (g) =>
          matchesQuery(g, deferredQuery) &&
          (!category || g.category === category) &&
          (tableFilter === 'all' || (tableFilter === 'seated' ? !!g.tableId : !g.tableId)) &&
          (!vipOnly || g.isVip),
      ),
    [guests, deferredQuery, category, tableFilter, vipOnly],
  )
  const people = list.reduce((s, g) => s + g.peopleInvited, 0)

  return (
    <div className="flex h-full min-h-0 flex-col gap-4">
      <div className="flex items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-3xl font-semibold">Daftar Tamu</h2>
          <p className="text-base text-mute">
            {list.length} tamu, {people} orang{list.length !== guests.length && ` (dari ${guests.length} tamu)`}
          </p>
        </div>
        <div className="flex gap-3">
          <button className="btn-soft" onClick={() => setImporting(true)}>
            <FileUp size={20} /> Impor CSV
          </button>
          <button className="btn-primary" onClick={() => setEditing('new')}>
            <Plus size={22} /> Tambah Tamu
          </button>
        </div>
      </div>

      <div className="card grid grid-cols-[minmax(0,1.6fr)_1fr_1fr_auto] items-center gap-3 p-4">
        <SearchBar value={query} onChange={setQuery} placeholder="Cari nama, gelar, kategori, atau catatan…" />
        <select className="field" value={category} onChange={(e) => setCategory(e.target.value)} aria-label="Filter kategori">
          <option value="">Semua Kategori</option>
          {(wedding?.customCategories ?? []).map((c) => (
            <option key={c}>{c}</option>
          ))}
        </select>
        <select className="field" value={tableFilter} onChange={(e) => setTableFilter(e.target.value as TableFilter)} aria-label="Filter status meja">
          <option value="all">Status Meja: Semua</option>
          <option value="seated">Sudah Ada Meja</option>
          <option value="none">Belum Ada Meja</option>
        </select>
        <button
          aria-pressed={vipOnly}
          onClick={() => setVipOnly(!vipOnly)}
          className={`min-h-[52px] rounded-xl border px-5 text-base font-semibold ${vipOnly ? 'border-vip-text bg-vip-bg text-vip-text' : 'border-line bg-surface hover:bg-subtle'}`}
        >
          VIP {vipOnly ? 'Aktif' : 'Semua'}
        </button>
      </div>

      <div className="min-h-0 flex-1 space-y-2 overflow-y-auto pb-2 [overscroll-behavior:contain]">
        {list.map((g) => {
          const arrived = stats.arrivedByGuest.get(g.id) ?? 0
          return (
            <div key={g.id} className="card cv-row flex min-h-[76px] items-center gap-4 px-5 py-3">
              <button className="flex min-w-0 flex-1 items-center gap-4 rounded-xl text-left" onClick={() => setEditing(g)} aria-label={`Ubah ${fullName(g)}`}>
              <div className="min-w-0 flex-1">
                <p className="truncate text-lg font-semibold" title={fullName(g)}>{fullName(g)}</p>
                <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                  <GuestPills g={g} />
                  <TableBadge name={g.tableId ? tableName.get(g.tableId) : undefined} />
                  {g.note && <span className="max-w-[22rem] truncate text-sm text-mute" title={g.note}>{g.note}</span>}
                </div>
              </div>
              <div className="shrink-0 text-right">
                <p className="text-lg font-bold tabular-nums">{g.peopleInvited} orang</p>
                {arrived > 0 && <p className="text-sm font-semibold text-primary-text">Hadir {arrived}</p>}
              </div>
              </button>
              <button className="btn-soft !px-4" onClick={() => setEditing(g)} aria-label={`Ubah ${fullName(g)}`}>
                <Pencil size={18} /> Ubah
              </button>
              <button className="btn-danger !px-4" onClick={() => setDeleting(g)} aria-label={`Hapus ${fullName(g)}`}>
                <Trash2 size={18} /> Hapus
              </button>
            </div>
          )
        })}
        {list.length === 0 && (
          <EmptyState
            title={guests.length ? 'Tidak ada tamu yang cocok' : 'Belum ada tamu'}
            hint={guests.length ? 'Coba ubah kata kunci atau filter.' : 'Ketuk Tambah Tamu, impor CSV, atau muat data contoh di Pengaturan.'}
          />
        )}
      </div>

      {editing && <GuestForm guest={editing === 'new' ? undefined : editing} onClose={() => setEditing(null)} />}
      {importing && (
        <Suspense fallback={null}>
          <CsvImportModal onClose={() => setImporting(false)} />
        </Suspense>
      )}
      {deleting && (
        <ConfirmDialog
          title="Hapus tamu?"
          confirmLabel="Ya, Hapus Tamu"
          message={`${fullName(deleting)} beserta riwayat kehadirannya akan dihapus permanen.`}
          onClose={() => setDeleting(null)}
          onConfirm={async () => {
            await deleteGuest(deleting.id)
            toast('Tamu dihapus')
          }}
        />
      )}
    </div>
  )
}
