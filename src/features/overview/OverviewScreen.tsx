import { useDeferredValue, useMemo, useState } from 'react'
import { Crown, LayoutGrid, List, Printer } from 'lucide-react'
import { DEFAULT_WEDDING_NAME, useArrivals, useGuests, useTables, useWedding } from '../../data/repository'
import { computeStats, formatDate, matchesQuery } from '../../lib/guests'
import { SearchBar } from '../../components/ui'
import TableBoardView from './TableBoardView'
import GuestDirectoryView, { type DirectoryLayout, type GroupBy } from './GuestDirectoryView'
import type { BoardMode } from './SeatDots'

type OverviewView = 'papan' | 'tamu'
type StatusFilter = 'all' | 'arrived' | 'pending' | 'unassigned'

export default function OverviewScreen({ onManageTable }: { onManageTable: (tableId: string | null) => void }) {
  const wedding = useWedding()
  const guests = useGuests()
  const tables = useTables()
  const arrivals = useArrivals()

  const [view, setView] = useState<OverviewView>('papan')
  const [boardMode, setBoardMode] = useState<BoardMode>('rencana')
  const [dirLayout, setDirLayout] = useState<DirectoryLayout>('dua-kolom')
  const [groupBy, setGroupBy] = useState<GroupBy>('semua')

  const [query, setQuery] = useState('')
  const deferredQuery = useDeferredValue(query)
  const [category, setCategory] = useState('')
  const [vipOnly, setVipOnly] = useState(false)
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all')

  const stats = useMemo(() => computeStats(guests, arrivals), [guests, arrivals])
  const tableNameById = useMemo(() => new Map(tables.map((t) => [t.id, t.name])), [tables])

  const totalCapacity = useMemo(() => tables.reduce((s, t) => s + t.capacity, 0), [tables])
  const seatedPeople = useMemo(() => guests.reduce((s, g) => (g.tableId ? s + g.peopleInvited : s), 0), [guests])

  const filteredGuests = useMemo(() => {
    return guests.filter((g) => {
      const tLabel = g.tableId ? (tableNameById.get(g.tableId) ?? '') : 'Belum Ada Meja'
      if (!matchesQuery(g, deferredQuery, tLabel)) return false
      if (category && g.category !== category) return false
      if (vipOnly && !g.isVip) return false
      const arrived = stats.arrivedByGuest.get(g.id) ?? 0
      if (statusFilter === 'arrived' && arrived === 0) return false
      if (statusFilter === 'pending' && arrived > 0) return false
      if (statusFilter === 'unassigned' && g.tableId !== null) return false
      return true
    })
  }, [guests, deferredQuery, category, vipOnly, statusFilter, tableNameById, stats.arrivedByGuest])

  const hasNonQueryFilter = Boolean(category || vipOnly || statusFilter !== 'all')
  const hasActiveFilter = Boolean(deferredQuery.trim() || hasNonQueryFilter)
  const filteredPeople = useMemo(() => filteredGuests.reduce((s, g) => s + g.peopleInvited, 0), [filteredGuests])

  return (
    <div className="print-unlock flex h-full min-h-0 flex-col gap-3">
      {/* Tajuk khusus cetak (@media print) */}
      <div className="print-only border-b-2 border-ink pb-3">
        <div className="flex items-baseline justify-between gap-4">
          <div>
            <h1 className="font-display text-2xl font-bold text-ink">{wedding?.name ?? DEFAULT_WEDDING_NAME}</h1>
            <p className="text-sm text-mute">{wedding ? formatDate(wedding.date) : ''}</p>
          </div>
          <p className="text-right text-xs font-semibold tabular-nums text-ink">
            {view === 'papan' ? 'Papan Meja' : 'Daftar Semua Tamu'} · Dicetak {new Date().toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' })}
          </p>
        </div>
        <p className="mt-2 text-xs font-semibold tabular-nums text-ink">
          Total {guests.length} undangan ({stats.totalInvited} orang) · Meja: {tables.length} meja ({seatedPeople} / {totalCapacity} kursi terisi) · Hadir: {stats.totalArrived} orang
          {hasActiveFilter && ` · Filter aktif: menampilkan ${filteredGuests.length} undangan (${filteredPeople} orang)`}
        </p>
      </div>

      {/* Bilah kontrol atas */}
      <div className="no-print card flex flex-col gap-3 p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          {/* Segmented View Switch */}
          <div className="inline-flex items-center gap-1 rounded-2xl bg-subtle p-1" role="tablist" aria-label="Tampilan ringkasan">
            <button
              type="button"
              role="tab"
              aria-selected={view === 'papan'}
              onClick={() => setView('papan')}
              className={`inline-flex min-h-[44px] select-none items-center gap-2 rounded-xl px-4 text-base font-semibold transition-colors ${
                view === 'papan' ? 'bg-surface text-primary-text shadow-soft' : 'text-mute hover:text-ink'
              }`}
            >
              <LayoutGrid size={19} aria-hidden /> Papan Meja
              <span className="rounded-full bg-primary-bg px-2 py-0.5 text-xs font-bold tabular-nums text-primary-text">{tables.length}</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={view === 'tamu'}
              onClick={() => setView('tamu')}
              className={`inline-flex min-h-[44px] select-none items-center gap-2 rounded-xl px-4 text-base font-semibold transition-colors ${
                view === 'tamu' ? 'bg-surface text-primary-text shadow-soft' : 'text-mute hover:text-ink'
              }`}
            >
              <List size={19} aria-hidden /> Semua Tamu
              <span className="rounded-full bg-primary-bg px-2 py-0.5 text-xs font-bold tabular-nums text-primary-text">{guests.length}</span>
            </button>
          </div>

          {/* Ringkasan angka cepat + Tombol Cetak */}
          <div className="flex flex-wrap items-center gap-3">
            <div className="hidden items-center gap-3 text-sm text-mute tabular-nums xl:flex">
              <span>
                Kursi meja: <strong className="text-ink">{seatedPeople}</strong> / {totalCapacity}
              </span>
              <span>·</span>
              <span>
                Hadir: <strong className="text-primary-text">{stats.totalArrived}</strong> / {stats.totalInvited} org
              </span>
            </div>
            <button type="button" className="btn-soft !min-h-[44px] !px-4" onClick={() => window.print()}>
              <Printer size={18} aria-hidden /> Cetak
            </button>
          </div>
        </div>

        {/* Pencarian & filter ringkas */}
        <div className="grid grid-cols-1 items-center gap-2.5 md:grid-cols-[minmax(0,1.6fr)_minmax(0,0.9fr)_minmax(0,0.9fr)_auto]">
          <SearchBar value={query} onChange={setQuery} placeholder="Cari nama, gelar, meja, kategori, atau catatan…" />
          <select className="field !min-h-[48px] !py-2 text-sm font-medium" value={category} onChange={(e) => setCategory(e.target.value)} aria-label="Filter kategori">
            <option value="">Semua Kategori</option>
            {(wedding?.customCategories ?? []).map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
          <select
            className="field !min-h-[48px] !py-2 text-sm font-medium"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as StatusFilter)}
            aria-label="Filter status kehadiran dan meja"
          >
            <option value="all">Status: Semua</option>
            <option value="arrived">Sudah Hadir</option>
            <option value="pending">Belum Hadir</option>
            <option value="unassigned">Belum Ada Meja</option>
          </select>
          <div className="flex items-center gap-2">
            <button
              type="button"
              aria-pressed={vipOnly}
              onClick={() => setVipOnly((v) => !v)}
              className={`inline-flex min-h-[48px] select-none items-center gap-1.5 rounded-xl border px-4 text-sm font-semibold transition-colors ${
                vipOnly ? 'border-vip-text bg-vip-bg text-vip-text' : 'border-line bg-surface text-ink hover:bg-subtle'
              }`}
            >
              <Crown size={16} aria-hidden /> VIP
            </button>
            {hasActiveFilter && (
              <button
                type="button"
                onClick={() => {
                  setQuery('')
                  setCategory('')
                  setVipOnly(false)
                  setStatusFilter('all')
                }}
                className="btn-soft !min-h-[48px] !px-3.5 text-sm"
              >
                Reset
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Konten utama */}
      <div className="print-unlock min-h-0 flex-1 overflow-y-auto pb-2 [overscroll-behavior:contain]">
        {view === 'papan' ? (
          <TableBoardView
            tables={tables}
            allGuests={guests}
            filteredGuests={filteredGuests}
            query={deferredQuery}
            hasNonQueryFilter={hasNonQueryFilter}
            hasActiveFilter={hasActiveFilter}
            statusFilter={statusFilter}
            arrivedByGuest={stats.arrivedByGuest}
            arrivalsByGuest={stats.arrivalsByGuest}
            mode={boardMode}
            onModeChange={setBoardMode}
            onManageTable={onManageTable}
          />
        ) : (
          <GuestDirectoryView
            guests={filteredGuests}
            tables={tables}
            arrivedByGuest={stats.arrivedByGuest}
            layout={dirLayout}
            onLayoutChange={setDirLayout}
            groupBy={groupBy}
            onGroupByChange={setGroupBy}
          />
        )}
      </div>
    </div>
  )
}
