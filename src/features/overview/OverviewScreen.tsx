import { useDeferredValue, useMemo, useState } from 'react'
import {
  ArrowRight,
  Building2,
  Crown,
  DoorOpen,
  Layers,
  LayoutGrid,
  List,
  ListFilter,
  MapPin,
  Printer,
  Sparkles,
  Tag,
  Utensils,
} from 'lucide-react'
import {
  useArrivals,
  useCategories,
  useChairs,
  useEvent,
  useFloorBlocks,
  useGuests,
  useRooms,
  useTables,
  useTiers,
  type FloorBlock,
  type FloorBlockKind,
} from '../../data/repository'
import { useCan } from '../../lib/permissions'
import { computeSeatedStats, computeStats, formatDate, matchesQuery } from '../../lib/guests'
import { SelectDropdown } from '../../components/ui'
import TableBoardView from './TableBoardView'
import GuestDirectoryView, { type DirectoryLayout, type GroupBy } from './GuestDirectoryView'
import type { BoardMode } from './SeatDots'

type OverviewView = 'papan' | 'tamu' | 'area'
type StatusFilter = 'all' | 'arrived' | 'pending' | 'absent' | 'unassigned'

const ALL_CATEGORIES = 'all'
const ALL_TIERS = 'all'

const FACILITY_ICON: Record<FloorBlockKind, React.ComponentType<{ size?: number; className?: string }>> = {
  stage: Crown,
  entrance: DoorOpen,
  catering: Utensils,
  label: Building2,
  custom: Sparkles,
}

export default function OverviewScreen({
  onOpenAreaGuests: _onOpenAreaGuests,
  onJumpToBlock,
}: {
  onOpenAreaGuests?: (areaId: string, destination: 'pintu' | 'tamu') => void
  onJumpToBlock?: (block: FloorBlock) => void
}) {
  const event = useEvent()
  const categories = useCategories()
  const tiers = useTiers()
  const rooms = useRooms()
  const guests = useGuests()
  const allTables = useTables()
  const chairs = useChairs()
  const arrivals = useArrivals()
  const allBlocks = useFloorBlocks()

  const canManageSeating = useCan('manage_seating')
  const seatedTrackingEnabled = Boolean(event?.seatedTrackingEnabled)

  const [view, setView] = useState<OverviewView>('papan')
  const [roomFilter, setRoomFilter] = useState<string>('all')
  const [boardMode, setBoardMode] = useState<BoardMode>('rencana')
  const [dirLayout, setDirLayout] = useState<DirectoryLayout>('dua-kolom')
  const [groupBy, setGroupBy] = useState<GroupBy>('semua')

  const [query, setQuery] = useState('')
  const deferredQuery = useDeferredValue(query)
  const [categoryTab, setCategoryTab] = useState(ALL_CATEGORIES)
  const [tierFilter, setTierFilter] = useState(ALL_TIERS)
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all')
  const [filtersOpen, setFiltersOpen] = useState(false)

  const tables = useMemo(
    () => (roomFilter === 'all' ? allTables : allTables.filter((t) => t.roomId === roomFilter)),
    [allTables, roomFilter],
  )
  const blocks = useMemo(
    () => (roomFilter === 'all' ? allBlocks : allBlocks.filter((b) => b.roomId === roomFilter)),
    [allBlocks, roomFilter],
  )

  const stats = useMemo(() => computeStats(guests, arrivals), [guests, arrivals])
  const seatedStats = useMemo(
    () => computeSeatedStats(chairs, guests, stats.arrivedByGuest),
    [chairs, guests, stats.arrivedByGuest],
  )
  const firstRoomId = rooms[0]?.id ?? null
  const tableNameById = useMemo(() => new Map(allTables.map((t) => [t.id, t.name])), [allTables])
  const tableRoomById = useMemo(
    () => new Map(allTables.map((t) => [t.id, t.roomId])),
    [allTables],
  )
  const chairById = useMemo(() => new Map(chairs.map((c) => [c.id, c])), [chairs])

  const getGuestRoomId = useMemo(
    () => (g: (typeof guests)[number]) => {
      if (g.tableId && tableRoomById.has(g.tableId)) return tableRoomById.get(g.tableId) ?? null
      for (const cid of g.chairIds) {
        const ch = chairById.get(cid)
        if (ch) return ch.roomId ?? firstRoomId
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
      if (categoryTab !== ALL_CATEGORIES && g.categoryId !== categoryTab) return false
      if (tierFilter !== ALL_TIERS && g.tierId !== tierFilter) return false
      const tLabel = g.tableId ? (tableNameById.get(g.tableId) ?? '') : ''
      if (!matchesQuery(g, deferredQuery, tLabel)) return false
      const isAbsent = g.attendanceStatus === 'tidak_hadir'
      const arrived = isAbsent ? 0 : (stats.arrivedByGuest.get(g.id) ?? 0)
      if (statusFilter === 'arrived' && (arrived === 0 || isAbsent)) return false
      if (statusFilter === 'pending' && (arrived > 0 || isAbsent)) return false
      if (statusFilter === 'absent' && !isAbsent) return false
      if (statusFilter === 'unassigned' && (g.tableId !== null || g.chairIds.length > 0)) return false
      return true
    })
  }, [guests, deferredQuery, categoryTab, tierFilter, statusFilter, tableNameById, stats.arrivedByGuest])

  const roomFilteredDirectoryGuests = useMemo(() => {
    if (rooms.length <= 1 || roomFilter === 'all') return filteredGuests
    return filteredGuests.filter((g) => getGuestRoomId(g) === roomFilter)
  }, [filteredGuests, rooms.length, roomFilter, getGuestRoomId])

  const hasNonQueryFilter = Boolean(
    categoryTab !== ALL_CATEGORIES || tierFilter !== ALL_TIERS || statusFilter !== 'all',
  )
  const activeFilterCount = useMemo(() => {
    let n = 0
    if (categoryTab !== ALL_CATEGORIES) n++
    if (tierFilter !== ALL_TIERS) n++
    if (statusFilter !== 'all') n++
    return n
  }, [categoryTab, tierFilter, statusFilter])

  const tierFilterOptions = useMemo(
    () => [{ value: ALL_TIERS, label: 'Tipe' }, ...tiers.map((t) => ({ value: t.id, label: t.name }))],
    [tiers],
  )
  const categoryFilterOptions = useMemo(
    () => [{ value: ALL_CATEGORIES, label: 'Kategori' }, ...categories.map((c) => ({ value: c.id, label: c.name }))],
    [categories],
  )
  const statusFilterOptions = useMemo(
    () =>
      [
        { value: 'all' as const, label: 'Kehadiran' },
        { value: 'arrived' as const, label: 'Hadir' },
        { value: 'pending' as const, label: 'Belum Hadir' },
        { value: 'absent' as const, label: 'Tidak Hadir' },
        { value: 'unassigned' as const, label: 'Belum Ada Kursi' },
      ] satisfies { value: StatusFilter; label: string }[],
    [],
  )
  const hasActiveFilter = Boolean(deferredQuery.trim() || hasNonQueryFilter)
  const filteredPeople = useMemo(() => filteredGuests.reduce((s, g) => s + g.peopleInvited, 0), [filteredGuests])

  const areaBlocks = useMemo(() => blocks.filter((b) => b.elementType === 'area'), [blocks])
  const facilityBlocks = useMemo(() => blocks.filter((b) => b.elementType === 'fasilitas'), [blocks])

  const groupedBlocksByRoom = useMemo(() => {
    if (rooms.length <= 1 || roomFilter !== 'all') return []
    return rooms
      .map((room) => {
        const roomAreas = allBlocks.filter(
          (b) => b.elementType === 'area' && b.roomId === room.id,
        )
        const roomFacilities = allBlocks.filter(
          (b) => b.elementType === 'fasilitas' && b.roomId === room.id,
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
            <h1 className="font-display text-2xl font-bold text-ink">{event?.name ?? 'Acara'}</h1>
            <p className="text-sm text-mute">{event?.date ? formatDate(event.date) : ''}</p>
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

      {/* Kartu Metrik Ringkasan Cepat — satu baris (potret & lanskap) agar hemat tinggi layar */}
      <div
        className={`no-print card grid overflow-hidden divide-x divide-line ${
          seatedTrackingEnabled ? 'grid-cols-4' : 'grid-cols-3'
        }`}
      >
        <div className="min-w-0 px-2 py-2 md:landscape:px-4 md:landscape:py-2.5 lg:px-4 lg:py-2.5">
          <p className="truncate text-[10px] font-semibold leading-tight text-mute md:landscape:text-xs lg:text-xs">
            Hadir
          </p>
          <p className="mt-0.5 font-display text-lg font-semibold leading-none tabular-nums text-primary-text md:landscape:mt-1 md:landscape:text-2xl lg:mt-1 lg:text-2xl">
            {stats.totalArrived}
            <span className="ml-0.5 text-[10px] font-normal leading-none text-mute md:landscape:ml-1 md:landscape:text-sm lg:ml-1 lg:text-sm">
              /{stats.totalInvited}
            </span>
          </p>
        </div>

        <div className="min-w-0 px-2 py-2 md:landscape:px-4 md:landscape:py-2.5 lg:px-4 lg:py-2.5">
          <p
            className="truncate text-[10px] font-semibold leading-tight text-mute md:landscape:text-xs lg:text-xs"
            title="Tidak Hadir"
          >
            Tidak Hadir
          </p>
          <p className="mt-0.5 font-display text-lg font-semibold leading-none tabular-nums text-absent-text md:landscape:mt-1 md:landscape:text-2xl lg:mt-1 lg:text-2xl">
            {stats.tidakHadirGuests}
            <span className="ml-0.5 text-[10px] font-normal leading-none text-mute md:landscape:ml-1 md:landscape:text-sm lg:ml-1 lg:text-sm">
              /{stats.tidakHadirPeople}
            </span>
          </p>
        </div>

        <div className="min-w-0 px-2 py-2 md:landscape:px-4 md:landscape:py-2.5 lg:px-4 lg:py-2.5">
          <p
            className="truncate text-[10px] font-semibold leading-tight text-mute md:landscape:text-xs lg:text-xs"
            title="Kapasitas Kursi"
          >
            Kapasitas
          </p>
          <p className="mt-0.5 font-display text-lg font-semibold leading-none tabular-nums text-ink md:landscape:mt-1 md:landscape:text-2xl lg:mt-1 lg:text-2xl">
            {seatedPeople}
            <span className="ml-0.5 text-[10px] font-normal leading-none text-mute md:landscape:ml-1 md:landscape:text-sm lg:ml-1 lg:text-sm">
              /{totalCapacity}
            </span>
          </p>
        </div>

        {seatedTrackingEnabled && (
          <div className="min-w-0 bg-primary-bg/45 px-2 py-2 md:landscape:px-4 md:landscape:py-2.5 lg:px-4 lg:py-2.5">
            <p
              className="truncate text-[10px] font-bold leading-tight text-primary-text md:landscape:text-xs lg:text-xs"
              title="Pelacakan Kursi Aktif — jumlah tamu hadir yang sudah duduk"
            >
              Duduk
            </p>
            <p className="mt-0.5 font-display text-lg font-semibold leading-none tabular-nums text-primary-text md:landscape:mt-1 md:landscape:text-2xl lg:mt-1 lg:text-2xl">
              {seatedStats.seatedCount}
              <span className="ml-0.5 text-[10px] font-semibold leading-none md:landscape:ml-1 md:landscape:text-sm lg:ml-1 lg:text-sm">
                /{seatedStats.arrivedPeople}
              </span>
            </p>
          </div>
        )}
      </div>

      {/* Bilah kontrol atas — potret: satu baris (scroll horizontal jika perlu) */}
      <div className="no-print card flex flex-col gap-3 p-3.5">
        <div className="flex min-w-0 flex-nowrap items-center gap-2 overflow-x-auto [overscroll-behavior-x:contain] [scrollbar-width:none] md:landscape:flex-wrap md:landscape:justify-between md:landscape:gap-3 md:landscape:overflow-visible lg:flex-wrap lg:justify-between lg:overflow-visible [&::-webkit-scrollbar]:hidden">
          <div
            className="inline-flex shrink-0 items-center gap-1 rounded-2xl bg-subtle p-1"
            role="tablist"
            aria-label="Tampilan ringkasan"
          >
            {/* Papan Meja tersedia baik untuk Usher maupun Meja Registrasi (baca-saja bagi Registrasi) */}
            <button
              type="button"
              role="tab"
              aria-selected={view === 'papan'}
              onClick={() => setView('papan')}
              className={`inline-flex min-h-[42px] shrink-0 select-none items-center gap-1.5 rounded-xl px-2.5 text-xs font-semibold transition-colors md:landscape:gap-2 md:landscape:px-4 md:landscape:text-sm lg:gap-2 lg:px-4 lg:text-sm ${
                view === 'papan' ? 'bg-surface text-primary-text shadow-soft' : 'text-mute hover:text-ink'
              }`}
            >
              <LayoutGrid size={16} className="shrink-0 md:landscape:h-[18px] md:landscape:w-[18px] lg:h-[18px] lg:w-[18px]" aria-hidden />
              <span className="whitespace-nowrap md:landscape:hidden lg:hidden">Papan</span>
              <span className="hidden whitespace-nowrap md:landscape:inline lg:inline">Papan Meja</span>
              <span className="rounded-full bg-primary-bg px-1.5 py-0.5 text-[10px] font-bold tabular-nums text-primary-text md:landscape:px-2 md:landscape:text-xs lg:px-2 lg:text-xs">
                {tables.length}
              </span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={view === 'tamu'}
              onClick={() => setView('tamu')}
              className={`inline-flex min-h-[42px] shrink-0 select-none items-center gap-1.5 rounded-xl px-2.5 text-xs font-semibold transition-colors md:landscape:gap-2 md:landscape:px-4 md:landscape:text-sm lg:gap-2 lg:px-4 lg:text-sm ${
                view === 'tamu' ? 'bg-surface text-primary-text shadow-soft' : 'text-mute hover:text-ink'
              }`}
            >
              <List size={16} className="shrink-0 md:landscape:h-[18px] md:landscape:w-[18px] lg:h-[18px] lg:w-[18px]" aria-hidden />
              <span className="whitespace-nowrap md:landscape:hidden lg:hidden">Tamu</span>
              <span className="hidden whitespace-nowrap md:landscape:inline lg:inline">Semua Tamu</span>
              <span className="rounded-full bg-primary-bg px-1.5 py-0.5 text-[10px] font-bold tabular-nums text-primary-text md:landscape:px-2 md:landscape:text-xs lg:px-2 lg:text-xs">
                {guests.length}
              </span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={view === 'area'}
              onClick={() => setView('area')}
              className={`inline-flex min-h-[42px] shrink-0 select-none items-center gap-1.5 rounded-xl px-2.5 text-xs font-semibold transition-colors md:landscape:gap-2 md:landscape:px-4 md:landscape:text-sm lg:gap-2 lg:px-4 lg:text-sm ${
                view === 'area' ? 'bg-surface text-primary-text shadow-soft' : 'text-mute hover:text-ink'
              }`}
            >
              <MapPin size={16} className="shrink-0 md:landscape:h-[18px] md:landscape:w-[18px] lg:h-[18px] lg:w-[18px]" aria-hidden />
              <span className="whitespace-nowrap md:landscape:hidden lg:hidden">Area</span>
              <span className="hidden whitespace-nowrap md:landscape:inline lg:inline">Area & Fasilitas</span>
              <span className="rounded-full bg-primary-bg px-1.5 py-0.5 text-[10px] font-bold tabular-nums text-primary-text md:landscape:px-2 md:landscape:text-xs lg:px-2 lg:text-xs">
                {areaBlocks.length + facilityBlocks.length}
              </span>
            </button>
          </div>

          <div className="ml-auto flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={() => setFiltersOpen((o) => !o)}
              aria-expanded={filtersOpen}
              aria-label="Filter tamu dan ruangan"
              className={`btn-soft relative !min-h-[42px] shrink-0 whitespace-nowrap !px-3 text-xs font-bold md:landscape:!px-3.5 md:landscape:text-sm lg:!px-3.5 lg:text-sm ${
                activeFilterCount > 0 ? '!border-primary-solid/45 !bg-primary-bg/50 !text-primary-text' : ''
              }`}
            >
              <ListFilter size={16} aria-hidden /> Filter
              {activeFilterCount > 0 && (
                <span className="absolute -right-1 -top-1 flex h-5 min-w-[1.25rem] items-center justify-center rounded-full bg-primary-text px-1 text-[10px] font-bold tabular-nums text-white">
                  {activeFilterCount}
                </span>
              )}
            </button>
            <button
              type="button"
              className="btn-soft shrink-0 whitespace-nowrap !min-h-[42px] !px-3 text-xs md:landscape:!px-4 md:landscape:text-sm lg:!px-4 lg:text-sm"
              onClick={() => window.print()}
            >
              <Printer size={17} aria-hidden /> Cetak
            </button>
          </div>
        </div>

        {filtersOpen && (
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
            {rooms.length > 1 && (
              <SelectDropdown
                value={roomFilter}
                onChange={setRoomFilter}
                ariaLabel="Filter lantai atau ruangan"
                compact
                className="min-w-0"
                leadingIcon={<Layers size={15} />}
                options={[
                  { value: 'all', label: `Ruangan (${rooms.length})` },
                  ...rooms.map((r) => ({ value: r.id, label: r.name })),
                ]}
              />
            )}
            {view !== 'area' && (
              <>
                <SelectDropdown
                  value={tierFilter}
                  onChange={setTierFilter}
                  ariaLabel="Filter tipe tamu"
                  compact
                  className="min-w-0"
                  options={tierFilterOptions}
                />
                <SelectDropdown
                  value={categoryTab}
                  onChange={setCategoryTab}
                  ariaLabel="Filter kategori tamu"
                  compact
                  className="min-w-0"
                  options={categoryFilterOptions}
                />
                <SelectDropdown<StatusFilter>
                  value={statusFilter}
                  onChange={setStatusFilter}
                  ariaLabel="Filter kehadiran"
                  compact
                  className="min-w-0"
                  options={statusFilterOptions}
                />
              </>
            )}
            {(hasActiveFilter || roomFilter !== 'all') && (
              <button
                type="button"
                onClick={() => {
                  setQuery('')
                  setCategoryTab(ALL_CATEGORIES)
                  setTierFilter(ALL_TIERS)
                  setStatusFilter('all')
                  setRoomFilter('all')
                }}
                className="btn-soft !min-h-[42px] !px-3.5 text-sm"
              >
                Reset
              </button>
            )}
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
                          <p className="text-xs font-extrabold text-mute">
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
                          <p className="text-xs font-extrabold text-mute">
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
            mode={boardMode}
            onModeChange={setBoardMode}
            onQueryChange={setQuery}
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
            query={query}
            onQueryChange={setQuery}
          />
        )}
      </div>
    </div>
  )
}
