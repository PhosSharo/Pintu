import { useDeferredValue, useMemo, useState } from 'react'
import {
  ArrowRight,
  Building2,
  Crown,
  DoorOpen,
  Layers,
  LayoutGrid,
  List,
  MapPin,
  Printer,
  Sparkles,
  Tag,
  Utensils,
} from 'lucide-react'
import {
  DEFAULT_ROOM_ID,
  DEFAULT_WEDDING_NAME,
  useArrivals,
  useChairs,
  useFloorBlocks,
  useGuests,
  useRooms,
  useTables,
  useWedding,
  type FloorBlock,
  type FloorBlockKind,
} from '../../data/repository'
import { canPerform } from '../../lib/auth'
import { computeSeatedStats, computeStats, formatDate, matchesQuery } from '../../lib/guests'
import { FilterPills, FullScreenToggleButton, SearchBar, SelectDropdown } from '../../components/ui'
import TableBoardView from './TableBoardView'
import GuestDirectoryView, { type DirectoryLayout, type GroupBy } from './GuestDirectoryView'
import type { BoardMode } from './SeatDots'

type OverviewView = 'papan' | 'tamu' | 'area'
type StatusFilter = 'all' | 'arrived' | 'pending' | 'absent' | 'unassigned'
type TierFilter = 'Semua' | 'VIP' | 'Reguler' | 'Umum'

const TIER_FILTERS: { id: TierFilter; label: string }[] = [
  { id: 'Semua', label: 'Semua' },
  { id: 'VIP', label: 'VIP' },
  { id: 'Reguler', label: 'Reguler' },
  { id: 'Umum', label: 'Umum' },
]

const FACILITY_ICON: Record<FloorBlockKind, React.ComponentType<{ size?: number; className?: string }>> = {
  stage: Crown,
  entrance: DoorOpen,
  catering: Utensils,
  label: Building2,
  custom: Sparkles,
}

export default function OverviewScreen({
  onManageTable,
  onOpenAreaGuests: _onOpenAreaGuests,
  onJumpToBlock,
}: {
  onManageTable: (tableId: string | null) => void
  onOpenAreaGuests?: (areaId: string, destination: 'pintu' | 'tamu') => void
  onJumpToBlock?: (block: FloorBlock) => void
}) {
  const wedding = useWedding()
  const rooms = useRooms()
  const guests = useGuests()
  const allTables = useTables()
  const chairs = useChairs()
  const arrivals = useArrivals()
  const allBlocks = useFloorBlocks()

  const canManageSeating = canPerform('manage_seating')
  const seatedTrackingEnabled = Boolean(wedding?.seatedTrackingEnabled)

  const [view, setView] = useState<OverviewView>('papan')
  const [roomFilter, setRoomFilter] = useState<string>('all')
  const [boardMode, setBoardMode] = useState<BoardMode>('rencana')
  const [dirLayout, setDirLayout] = useState<DirectoryLayout>('dua-kolom')
  const [groupBy, setGroupBy] = useState<GroupBy>('semua')

  const [query, setQuery] = useState('')
  const deferredQuery = useDeferredValue(query)
  const [tierFilter, setTierFilter] = useState<TierFilter>('Semua')
  const [category, setCategory] = useState('')
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all')

  const tables = useMemo(
    () =>
      roomFilter === 'all'
        ? allTables
        : allTables.filter((t) => (t.roomId || DEFAULT_ROOM_ID) === roomFilter),
    [allTables, roomFilter],
  )
  const blocks = useMemo(
    () =>
      roomFilter === 'all'
        ? allBlocks
        : allBlocks.filter((b) => (b.roomId || DEFAULT_ROOM_ID) === roomFilter),
    [allBlocks, roomFilter],
  )

  const stats = useMemo(() => computeStats(guests, arrivals), [guests, arrivals])
  const seatedStats = useMemo(
    () => computeSeatedStats(chairs, guests, stats.arrivedByGuest),
    [chairs, guests, stats.arrivedByGuest],
  )
  const tableNameById = useMemo(() => new Map(allTables.map((t) => [t.id, t.name])), [allTables])
  const tableRoomById = useMemo(
    () => new Map(allTables.map((t) => [t.id, t.roomId || DEFAULT_ROOM_ID])),
    [allTables],
  )
  const chairById = useMemo(() => new Map(chairs.map((c) => [c.id, c])), [chairs])

  const getGuestRoomId = useMemo(
    () => (g: (typeof guests)[number]) => {
      if (g.tableId && tableRoomById.has(g.tableId)) return tableRoomById.get(g.tableId)!
      for (const cid of g.chairIds) {
        const ch = chairById.get(cid)
        if (ch) return ch.roomId || DEFAULT_ROOM_ID
      }
      return null
    },
    [tableRoomById, chairById],
  )

  const totalCapacity = useMemo(
    () =>
      chairs.length > 0
        ? chairs.reduce((s, c) => s + Math.max(1, c.seatCount || 1), 0)
        : allTables.reduce((s, t) => s + t.capacity, 0),
    [chairs, allTables],
  )
  const seatedPeople = useMemo(
    () => guests.reduce((s, g) => (g.chairIds.length > 0 || g.tableId ? s + g.peopleInvited : s), 0),
    [guests],
  )

  const filteredGuests = useMemo(() => {
    return guests.filter((g) => {
      const gTier = g.tier ?? (g.isVip ? 'VIP' : 'Reguler')
      if (tierFilter !== 'Semua' && gTier !== tierFilter) return false
      const tLabel = g.tableId ? (tableNameById.get(g.tableId) ?? '') : ''
      if (!matchesQuery(g, deferredQuery, tLabel)) return false
      if (category && g.category !== category) return false
      const isAbsent = g.attendanceStatus === 'tidak_hadir'
      const arrived = isAbsent ? 0 : (stats.arrivedByGuest.get(g.id) ?? 0)
      if (statusFilter === 'arrived' && (arrived === 0 || isAbsent)) return false
      if (statusFilter === 'pending' && (arrived > 0 || isAbsent)) return false
      if (statusFilter === 'absent' && !isAbsent) return false
      if (statusFilter === 'unassigned' && (g.tableId !== null || g.chairIds.length > 0)) return false
      return true
    })
  }, [guests, deferredQuery, tierFilter, category, statusFilter, tableNameById, stats.arrivedByGuest])

  const roomFilteredDirectoryGuests = useMemo(() => {
    if (rooms.length <= 1 || roomFilter === 'all') return filteredGuests
    return filteredGuests.filter((g) => getGuestRoomId(g) === roomFilter)
  }, [filteredGuests, rooms.length, roomFilter, getGuestRoomId])

  const hasNonQueryFilter = Boolean(tierFilter !== 'Semua' || category || statusFilter !== 'all')
  const hasActiveFilter = Boolean(deferredQuery.trim() || hasNonQueryFilter)
  const filteredPeople = useMemo(() => filteredGuests.reduce((s, g) => s + g.peopleInvited, 0), [filteredGuests])

  const areaBlocks = useMemo(() => blocks.filter((b) => b.elementType === 'area'), [blocks])
  const facilityBlocks = useMemo(() => blocks.filter((b) => b.elementType === 'fasilitas'), [blocks])

  const groupedBlocksByRoom = useMemo(() => {
    if (rooms.length <= 1 || roomFilter !== 'all') return []
    return rooms
      .map((room) => {
        const roomAreas = allBlocks.filter(
          (b) => b.elementType === 'area' && (b.roomId || DEFAULT_ROOM_ID) === room.id,
        )
        const roomFacilities = allBlocks.filter(
          (b) => b.elementType === 'fasilitas' && (b.roomId || DEFAULT_ROOM_ID) === room.id,
        )
        return { room, areas: roomAreas, facilities: roomFacilities }
      })
      .filter((entry) => entry.areas.length > 0 || entry.facilities.length > 0)
  }, [rooms, roomFilter, allBlocks])

  return (
    <div className="print-unlock flex h-full min-h-0 flex-col gap-3">
      {/* Tajuk khusus cetak (@media print) */}
      <div className="print-only border-b-2 border-ink pb-3">
        <div className="flex items-baseline justify-between gap-4">
          <div>
            <h1 className="font-display text-2xl font-bold text-ink">{wedding?.name ?? DEFAULT_WEDDING_NAME}</h1>
            <p className="text-sm text-mute">{wedding?.date ? formatDate(wedding.date) : ''}</p>
          </div>
          <p className="text-right text-xs font-semibold tabular-nums text-ink">
            {view === 'papan' ? 'Papan Meja' : view === 'area' ? 'Area & Fasilitas' : 'Daftar Semua Tamu'} · Dicetak{' '}
            {new Date().toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' })}
          </p>
        </div>
        <p className="mt-2 text-xs font-semibold tabular-nums text-ink">
          Total {guests.length} undangan ({stats.totalInvited} orang) · Hadir: {stats.totalArrived} orang · Tidak Hadir:{' '}
          {stats.tidakHadirGuests} undangan ({stats.tidakHadirPeople} orang)
          {seatedTrackingEnabled && ` · Duduk ${seatedStats.seatedCount} dari ${seatedStats.arrivedPeople} hadir`}
          {hasActiveFilter && ` · Filter aktif: menampilkan ${filteredGuests.length} undangan (${filteredPeople} orang)`}
        </p>
      </div>

      {/* Kartu Metrik Ringkasan Cepat */}
      <div className={`no-print grid gap-3 ${seatedTrackingEnabled ? 'grid-cols-2 lg:grid-cols-4' : 'grid-cols-3'}`}>
        <div className="card px-4 py-2.5">
          <p className="text-xs font-semibold text-mute">Hadir</p>
          <p className="font-display text-2xl font-semibold tabular-nums text-primary-text">
            {stats.totalArrived} <span className="text-sm font-normal text-mute">/ {stats.totalInvited} orang</span>
          </p>
        </div>

        <div className="card px-4 py-2.5">
          <p className="text-xs font-semibold text-mute">Tidak Hadir</p>
          <p className="font-display text-2xl font-semibold tabular-nums text-absent-text">
            {stats.tidakHadirGuests}{' '}
            <span className="text-sm font-normal text-mute">undangan ({stats.tidakHadirPeople} orang)</span>
          </p>
        </div>

        <div className="card px-4 py-2.5">
          <p className="text-xs font-semibold text-mute">Kapasitas Kursi</p>
          <p className="font-display text-2xl font-semibold tabular-nums text-ink">
            {seatedPeople} <span className="text-sm font-normal text-mute">/ {totalCapacity} kursi</span>
          </p>
        </div>

        {seatedTrackingEnabled && (
          <div className="card border-primary-solid/40 bg-primary-bg/45 px-4 py-2.5">
            <p className="text-xs font-bold text-primary-text">Pelacakan Kursi Aktif</p>
            <p className="font-display text-2xl font-semibold tabular-nums text-primary-text">
              Duduk {seatedStats.seatedCount}{' '}
              <span className="text-sm font-semibold">dari {seatedStats.arrivedPeople} hadir</span>
            </p>
          </div>
        )}
      </div>

      {/* Bilah kontrol atas */}
      <div className="no-print card flex flex-col gap-3 p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center gap-1 rounded-2xl bg-subtle p-1" role="tablist" aria-label="Tampilan ringkasan">
              {/* Papan Meja tersedia baik untuk Usher maupun Meja Registrasi (baca-saja bagi Registrasi) */}
              <button
                type="button"
                role="tab"
                aria-selected={view === 'papan'}
                onClick={() => setView('papan')}
                className={`inline-flex min-h-[42px] select-none items-center gap-2 rounded-xl px-4 text-sm font-semibold transition-colors ${
                  view === 'papan' ? 'bg-surface text-primary-text shadow-soft' : 'text-mute hover:text-ink'
                }`}
              >
                <LayoutGrid size={18} aria-hidden /> Papan Meja
                <span className="rounded-full bg-primary-bg px-2 py-0.5 text-xs font-bold tabular-nums text-primary-text">
                  {tables.length}
                </span>
              </button>

              <button
                type="button"
                role="tab"
                aria-selected={view === 'tamu'}
                onClick={() => setView('tamu')}
                className={`inline-flex min-h-[42px] select-none items-center gap-2 rounded-xl px-4 text-sm font-semibold transition-colors ${
                  view === 'tamu' ? 'bg-surface text-primary-text shadow-soft' : 'text-mute hover:text-ink'
                }`}
              >
                <List size={18} aria-hidden /> Semua Tamu
                <span className="rounded-full bg-primary-bg px-2 py-0.5 text-xs font-bold tabular-nums text-primary-text">
                  {guests.length}
                </span>
              </button>

              <button
                type="button"
                role="tab"
                aria-selected={view === 'area'}
                onClick={() => setView('area')}
                className={`inline-flex min-h-[42px] select-none items-center gap-2 rounded-xl px-4 text-sm font-semibold transition-colors ${
                  view === 'area' ? 'bg-surface text-primary-text shadow-soft' : 'text-mute hover:text-ink'
                }`}
              >
                <MapPin size={18} aria-hidden /> Area & Fasilitas
                <span className="rounded-full bg-primary-bg px-2 py-0.5 text-xs font-bold tabular-nums text-primary-text">
                  {areaBlocks.length + facilityBlocks.length}
                </span>
              </button>
            </div>

            {rooms.length > 1 && (
              <SelectDropdown
                value={roomFilter}
                onChange={setRoomFilter}
                ariaLabel="Filter lantai atau ruangan"
                compact
                className="w-56"
                leadingIcon={<Layers size={15} />}
                options={[
                  { value: 'all', label: `Semua Ruangan (${rooms.length})` },
                  ...rooms.map((r) => ({ value: r.id, label: r.name })),
                ]}
              />
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {view !== 'area' && (
              <FilterPills<TierFilter> value={tierFilter} onChange={setTierFilter} options={TIER_FILTERS} />
            )}
            <button type="button" className="btn-soft !min-h-[42px] !px-4 text-sm" onClick={() => window.print()}>
              <Printer size={17} aria-hidden /> Cetak
            </button>
            <FullScreenToggleButton compact />
          </div>
        </div>

        {view !== 'area' && (
          <div className="grid grid-cols-1 items-center gap-2.5 lg:grid-cols-[minmax(19rem,1.7fr)_minmax(0,0.9fr)_minmax(0,0.9fr)_auto]">
            <SearchBar compact value={query} onChange={setQuery} placeholder="Cari nama tamu, gelar, meja, kategori, atau catatan…" />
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
            <SelectDropdown<StatusFilter>
              value={statusFilter}
              onChange={setStatusFilter}
              ariaLabel="Filter status kehadiran"
              compact
              options={[
                { value: 'all', label: 'Status: Semua' },
                { value: 'arrived', label: 'Hadir' },
                { value: 'pending', label: 'Belum Hadir' },
                { value: 'absent', label: 'Tidak Hadir' },
                { value: 'unassigned', label: 'Belum Ada Kursi' },
              ]}
            />
            <div>
              {hasActiveFilter && (
                <button
                  type="button"
                  onClick={() => {
                    setQuery('')
                    setTierFilter('Semua')
                    setCategory('')
                    setStatusFilter('all')
                  }}
                  className="btn-soft !min-h-[44px] !px-3.5 text-sm"
                >
                  Reset
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Konten utama */}
      <div className="print-unlock min-h-0 flex-1 overflow-y-auto pb-2 [overscroll-behavior:contain]">
        {view === 'area' ? (
          <div className="space-y-5">
            {rooms.length > 1 && roomFilter === 'all' ? (
              groupedBlocksByRoom.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-line bg-subtle/45 px-5 py-10 text-center text-sm text-mute">
                  Belum ada Area Tempat Duduk maupun Fasilitas Ruangan di ruangan manapun. Tambahkan melalui mode Atur Denah.
                </div>
              ) : (
                <div className="space-y-5">
                  {groupedBlocksByRoom.map(({ room, areas, facilities }) => (
                    <section key={room.id} className="card space-y-4 p-4" aria-label={`Ruangan ${room.name}`}>
                      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-2.5">
                        <div className="flex items-center gap-2">
                          <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-primary-bg text-primary-text">
                            <Layers size={16} aria-hidden />
                          </span>
                          <h3 className="font-display text-lg font-bold text-ink">{room.name}</h3>
                        </div>
                        <span className="text-xs font-semibold tabular-nums text-mute">
                          {areas.length} Area · {facilities.length} Fasilitas
                        </span>
                      </div>

                      {areas.length > 0 && (
                        <div className="space-y-2">
                          <p className="text-xs font-extrabold uppercase tracking-wider text-mute">
                            Area Tempat Duduk ({areas.length})
                          </p>
                          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                            {areas.map((block) => (
                              <div key={block.id} className="flex items-center justify-between gap-3 rounded-2xl border border-line bg-canvas p-3">
                                <div className="flex min-w-0 items-center gap-2.5">
                                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-primary-bg text-primary-text">
                                    <Tag size={16} aria-hidden />
                                  </span>
                                  <div className="min-w-0">
                                    <h4 className="truncate font-display text-base font-semibold text-ink">{block.label}</h4>
                                    <p className="text-[11px] font-medium text-mute">Zona tempat duduk</p>
                                  </div>
                                </div>
                                {onJumpToBlock && (
                                  <button
                                    type="button"
                                    onClick={() => onJumpToBlock(block)}
                                    className="btn-tint !min-h-[36px] shrink-0 !px-3 text-xs"
                                  >
                                    Lihat di Denah <ArrowRight size={13} aria-hidden />
                                  </button>
                                )}
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {facilities.length > 0 && (
                        <div className="space-y-2">
                          <p className="text-xs font-extrabold uppercase tracking-wider text-mute">
                            Fasilitas Ruangan ({facilities.length})
                          </p>
                          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                            {facilities.map((block) => {
                              const Icon = FACILITY_ICON[block.kind] ?? Building2
                              return (
                                <div key={block.id} className="flex items-center justify-between gap-3 rounded-2xl border border-line bg-canvas p-3">
                                  <div className="flex min-w-0 items-center gap-2.5">
                                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-subtle text-ink">
                                      <Icon size={16} aria-hidden />
                                    </span>
                                    <div className="min-w-0">
                                      <h4 className="truncate text-sm font-bold text-ink">{block.label}</h4>
                                      <p className="text-[11px] font-medium text-mute">Fasilitas denah</p>
                                    </div>
                                  </div>
                                  {onJumpToBlock && (
                                    <button
                                      type="button"
                                      onClick={() => onJumpToBlock(block)}
                                      className="btn-soft !min-h-[36px] shrink-0 !px-3 text-xs"
                                    >
                                      Lihat di Denah <ArrowRight size={13} aria-hidden />
                                    </button>
                                  )}
                                </div>
                              )
                            })}
                          </div>
                        </div>
                      )}
                    </section>
                  ))}
                </div>
              )
            ) : (
              <>
                {/* Bagian 1: Area Tempat Duduk */}
                <section className="space-y-2.5" aria-label="Area Tempat Duduk">
                  <div className="flex items-baseline justify-between">
                    <h3 className="font-display text-lg font-bold text-ink">
                      Area Tempat Duduk ({areaBlocks.length})
                    </h3>
                    <p className="text-xs text-mute">Penanda zona tempat duduk pada denah</p>
                  </div>

                  {areaBlocks.length === 0 ? (
                    <div className="rounded-2xl border border-dashed border-line bg-subtle/45 px-5 py-7 text-center text-sm text-mute">
                      Belum ada Area Tempat Duduk (contoh: Keluarga, VIP Timur). Tambahkan lewat Denah → Fasilitas → Area Duduk.
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
                      {areaBlocks.map((block) => (
                        <div key={block.id} className="card flex items-center justify-between gap-3 p-3.5">
                          <div className="flex min-w-0 items-center gap-2.5">
                            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-primary-bg text-primary-text">
                              <Tag size={18} aria-hidden />
                            </span>
                            <div className="min-w-0">
                              <h4 className="truncate font-display text-lg font-semibold text-ink">{block.label}</h4>
                              <p className="text-xs text-mute">Zona tempat duduk</p>
                            </div>
                          </div>
                          {onJumpToBlock && (
                            <button
                              type="button"
                              onClick={() => onJumpToBlock(block)}
                              className="btn-tint !min-h-[38px] shrink-0 !px-3 text-xs"
                            >
                              Lihat di Denah <ArrowRight size={13} aria-hidden />
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </section>

                {/* Bagian 2: Fasilitas Ruangan */}
                <section className="space-y-2.5" aria-label="Fasilitas Ruangan">
                  <div className="flex items-baseline justify-between">
                    <h3 className="font-display text-lg font-bold text-ink">
                      Fasilitas Ruangan ({facilityBlocks.length})
                    </h3>
                    <p className="text-xs text-mute">Penanda fisik pada denah (Pelaminan, Prasmanan, Pintu Masuk gedung, dll.)</p>
                  </div>

                  {facilityBlocks.length === 0 ? (
                    <div className="rounded-2xl border border-dashed border-line bg-subtle/45 px-5 py-6 text-center text-sm text-mute">
                      Belum ada fasilitas ruangan pada denah ini.
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                      {facilityBlocks.map((block) => {
                        const Icon = FACILITY_ICON[block.kind] ?? Building2
                        return (
                          <div key={block.id} className="card flex items-center justify-between gap-3 p-3.5">
                            <div className="flex min-w-0 items-center gap-2.5">
                              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-subtle text-ink">
                                <Icon size={18} aria-hidden />
                              </span>
                              <div className="min-w-0">
                                <h4 className="truncate text-sm font-bold text-ink">{block.label}</h4>
                                <p className="text-xs text-mute">Fasilitas denah</p>
                              </div>
                            </div>
                            {onJumpToBlock && (
                              <button
                                type="button"
                                onClick={() => onJumpToBlock(block)}
                                className="btn-soft !min-h-[38px] shrink-0 !px-3 text-xs"
                              >
                                Lihat di Denah <ArrowRight size={13} aria-hidden />
                              </button>
                            )}
                          </div>
                        )
                      })}
                    </div>
                  )}
                </section>
              </>
            )}
          </div>
        ) : view === 'papan' ? (
          <TableBoardView
            tables={tables}
            rooms={rooms}
            roomFilter={roomFilter}
            chairs={chairs}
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
            guests={roomFilteredDirectoryGuests}
            tables={allTables}
            chairs={chairs}
            rooms={rooms}
            arrivedByGuest={stats.arrivedByGuest}
            layout={dirLayout}
            onLayoutChange={setDirLayout}
            groupBy={!canManageSeating && groupBy === 'meja' ? 'semua' : groupBy}
            onGroupByChange={setGroupBy}
          />
        )}
      </div>
    </div>
  )
}
