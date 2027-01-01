import { useMemo, useState } from 'react'
import { ArrowDown, ArrowUp, ArrowUpDown, Check, Columns2, Layers, Table2, UserX } from 'lucide-react'
import type { Chair, Guest, Room, SeatTable } from '../../data/repository'
import { fullName } from '../../lib/guests'
import { EmptyState, SearchBar, SelectDropdown } from '../../components/ui'
import { CategoryBadge, TierBadge } from '../../components/badges'

export type DirectoryLayout = 'dua-kolom' | 'tabel'
export type GroupBy = 'semua' | 'meja' | 'ruangan' | 'kategori'
type SortKey = 'nama' | 'tipe' | 'kategori' | 'meja' | 'ruangan' | 'diundang' | 'hadir' | 'status'

interface GuestSection {
  key: string
  title: string
  meta?: string
  guests: Guest[]
  invitedTotal: number
  arrivedTotal: number
}

export default function GuestDirectoryView({
  guests,
  tables,
  chairs = [],
  rooms = [],
  arrivedByGuest,
  layout,
  onLayoutChange,
  groupBy,
  onGroupByChange,
  query,
  onQueryChange,
}: {
  guests: Guest[]
  tables: SeatTable[]
  chairs?: Chair[]
  rooms?: Room[]
  arrivedByGuest: Map<string, number>
  layout: DirectoryLayout
  onLayoutChange: (l: DirectoryLayout) => void
  groupBy: GroupBy
  onGroupByChange: (g: GroupBy) => void
  query: string
  onQueryChange: (q: string) => void
}) {
  const firstRoomId = rooms?.[0]?.id ?? ''
  const [sortKey, setSortKey] = useState<SortKey>('nama')
  const [sortAsc, setSortAsc] = useState(true)
  const showSeating = true
  const hasMultiRoom = rooms.length > 1

  const tableMap = useMemo(() => new Map(tables.map((t) => [t.id, t])), [tables])
  const chairMap = useMemo(() => new Map(chairs.map((c) => [c.id, c])), [chairs])
  const roomNameById = useMemo(() => new Map(rooms.map((r) => [r.id, r.name])), [rooms])

  const getGuestRoomId = useMemo(
    () => (g: Guest) => {
      if (g.tableId) {
        const tb = tableMap.get(g.tableId)
        if (tb) return tb.roomId ?? firstRoomId
      }
      for (const cid of g.chairIds) {
        const ch = chairMap.get(cid)
        if (ch) return ch.roomId ?? firstRoomId
      }
      return null
    },
    [tableMap, chairMap],
  )

  const getGuestSeatLabel = useMemo(
    () => (g: Guest) => {
      if (g.tableId) return tableMap.get(g.tableId)?.name ?? null
      const loose = g.chairIds
        .map((cid) => chairMap.get(cid)?.label)
        .filter((lbl): lbl is string => Boolean(lbl))
      return loose.length > 0 ? `Kursi ${loose.join(', ')}` : null
    },
    [tableMap, chairMap],
  )

  const sortedGuests = useMemo(() => {
    const dir = sortAsc ? 1 : -1
    return [...guests].sort((a, b) => {
      const aArr = arrivedByGuest.get(a.id) ?? 0
      const bArr = arrivedByGuest.get(b.id) ?? 0
      let cmp = 0
      switch (sortKey) {
        case 'nama':
          cmp = a.name.localeCompare(b.name, 'id')
          break
        case 'tipe':
          cmp = (a.tier ?? 'zzz').localeCompare(b.tier ?? 'zzz', 'id')
          break
        case 'kategori':
          cmp = (a.category ?? 'zzz').localeCompare(b.category ?? 'zzz', 'id')
          break
        case 'meja': {
          const ta = getGuestSeatLabel(a) ?? 'zzz'
          const tb = getGuestSeatLabel(b) ?? 'zzz'
          cmp = ta.localeCompare(tb, 'id', { numeric: true })
          break
        }
        case 'ruangan': {
          const ra = (() => {
            const rid = getGuestRoomId(a)
            return rid ? (roomNameById.get(rid) ?? 'zzz') : 'zzz'
          })()
          const rb = (() => {
            const rid = getGuestRoomId(b)
            return rid ? (roomNameById.get(rid) ?? 'zzz') : 'zzz'
          })()
          cmp = ra.localeCompare(rb, 'id', { numeric: true })
          break
        }
        case 'diundang':
          cmp = a.peopleInvited - b.peopleInvited
          break
        case 'hadir':
          cmp = aArr - bArr
          break
        case 'status': {
          const sa = aArr > 0 ? 1 : 0
          const sb = bArr > 0 ? 1 : 0
          cmp = sa - sb
          break
        }
      }
      return cmp !== 0 ? cmp * dir : a.name.localeCompare(b.name, 'id')
    })
  }, [guests, arrivedByGuest, sortKey, sortAsc, getGuestSeatLabel, getGuestRoomId, roomNameById])

  const sections: GuestSection[] = useMemo(() => {
    const summarize = (key: string, title: string, list: Guest[], meta?: string): GuestSection => {
      let invitedTotal = 0
      let arrivedTotal = 0
      for (const g of list) {
        invitedTotal += g.peopleInvited
        arrivedTotal += arrivedByGuest.get(g.id) ?? 0
      }
      return { key, title, meta, guests: list, invitedTotal, arrivedTotal }
    }

    if (groupBy === 'semua') {
      return [summarize('all', 'Semua Tamu', sortedGuests)]
    }

    if (groupBy === 'ruangan') {
      const byRoom = new Map<string, Guest[]>()
      const unplaced: Guest[] = []
      for (const g of sortedGuests) {
        const rid = getGuestRoomId(g)
        if (!rid) {
          unplaced.push(g)
        } else {
          const l = byRoom.get(rid)
          if (l) l.push(g)
          else byRoom.set(rid, [g])
        }
      }
      const out: GuestSection[] = []
      for (const r of rooms) {
        const list = byRoom.get(r.id)
        if (!list?.length) continue
        out.push(summarize(`room:${r.id}`, r.name, list))
      }
      if (unplaced.length) {
        out.push(summarize('room:none', 'Belum Ada Ruangan / Kursi', unplaced))
      }
      return out
    }

    if (groupBy === 'meja') {
      const byTable = new Map<string, Guest[]>()
      const looseSeated: Guest[] = []
      const unassigned: Guest[] = []
      for (const g of sortedGuests) {
        if (g.tableId && tableMap.has(g.tableId)) {
          const l = byTable.get(g.tableId)
          if (l) l.push(g)
          else byTable.set(g.tableId, [g])
        } else if (g.chairIds.length > 0) {
          looseSeated.push(g)
        } else {
          unassigned.push(g)
        }
      }
      const out: GuestSection[] = []
      for (const t of tables) {
        const list = byTable.get(t.id)
        if (!list?.length) continue
        const rName = hasMultiRoom ? roomNameById.get(t.roomId ?? firstRoomId) : undefined
        const meta = rName ? `${rName} · kapasitas ${t.capacity} kursi` : `kapasitas ${t.capacity} kursi`
        out.push(summarize(t.id, t.name, list, meta))
      }
      if (looseSeated.length) {
        out.push(summarize('loose', 'Kursi Tanpa Meja', looseSeated, 'kursi mandiri'))
      }
      if (unassigned.length) {
        out.push(summarize('unassigned', 'Belum Ada Kursi', unassigned))
      }
      return out
    }

    // groupBy === 'kategori'
    const byCat = new Map<string, Guest[]>()
    const uncategorized: Guest[] = []
    for (const g of sortedGuests) {
      if (!g.category) {
        uncategorized.push(g)
      } else {
        const l = byCat.get(g.category)
        if (l) l.push(g)
        else byCat.set(g.category, [g])
      }
    }
    const cats = [...byCat.keys()].sort((a, b) => a.localeCompare(b, 'id'))
    const out = cats.map((c) => summarize(`cat:${c}`, c, byCat.get(c)!))
    if (uncategorized.length) out.push(summarize('cat:none', 'Tanpa Kategori', uncategorized))
    return out
  }, [sortedGuests, groupBy, tables, tableMap, arrivedByGuest, rooms, getGuestRoomId, hasMultiRoom, roomNameById])

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) setSortAsc((s) => !s)
    else {
      setSortKey(key)
      setSortAsc(key === 'nama' || key === 'tipe' || key === 'kategori' || key === 'meja' || key === 'ruangan')
    }
  }

  const SortIcon = ({ col }: { col: SortKey }) => {
    if (sortKey !== col) return <ArrowUpDown size={14} className="text-mute/60" aria-hidden />
    return sortAsc ? <ArrowUp size={14} className="text-primary-text" aria-hidden /> : <ArrowDown size={14} className="text-primary-text" aria-hidden />
  }

  const groupByOptions = useMemo(
    () =>
      [
        { value: 'semua' as const, label: 'Semua' },
        ...(showSeating ? ([{ value: 'meja' as const, label: 'Per Meja' }] as const) : []),
        ...(hasMultiRoom ? ([{ value: 'ruangan' as const, label: 'Per Ruangan' }] as const) : []),
        { value: 'kategori' as const, label: 'Per Kategori' },
      ] satisfies { value: GroupBy; label: string }[],
    [showSeating, hasMultiRoom],
  )

  return (
    <div className="space-y-3">
      {/* Pengelompokan, pencarian & tata letak — potret: satu baris (dropdown + cari + tata letak) */}
      <div className="no-print flex flex-nowrap items-center gap-2 overflow-x-auto rounded-2xl border border-line bg-surface px-3 py-2.5 [overscroll-behavior-x:contain] [scrollbar-width:none] md:landscape:flex-wrap md:landscape:justify-between md:landscape:gap-3 lg:flex-wrap lg:justify-between lg:gap-3 lg:px-4 lg:overflow-visible [&::-webkit-scrollbar]:hidden">
        <SelectDropdown<GroupBy>
          compact
          className="w-[7.25rem] shrink-0 min-w-0 md:landscape:hidden lg:hidden"
          ariaLabel="Kelompokkan daftar tamu"
          value={groupBy}
          onChange={onGroupByChange}
          options={groupByOptions}
        />

        <div
          className="hidden max-w-full items-center gap-1 rounded-xl bg-subtle p-1 md:landscape:inline-flex lg:inline-flex"
          role="group"
          aria-label="Kelompokkan daftar tamu"
        >
          {groupByOptions.map((g) => (
            <button
              key={g.value}
              type="button"
              aria-pressed={groupBy === g.value}
              onClick={() => onGroupByChange(g.value)}
              className={`min-h-[38px] select-none rounded-lg px-3.5 text-sm font-semibold transition-colors sm:px-4 ${
                groupBy === g.value ? 'bg-surface text-primary-text shadow-soft' : 'text-mute hover:text-ink'
              }`}
            >
              {g.label}
            </button>
          ))}
        </div>

        <SearchBar
          compact
          className="min-w-[7rem] flex-1 basis-32 min-w-0 md:min-w-[9rem] md:basis-40"
          value={query}
          onChange={onQueryChange}
          placeholder="Cari nama tamu..."
        />

        <div className="inline-flex shrink-0 items-center gap-1 rounded-xl bg-subtle p-1" role="group" aria-label="Tata letak daftar tamu">
          <button
            type="button"
            aria-pressed={layout === 'dua-kolom'}
            onClick={() => onLayoutChange('dua-kolom')}
            className={`inline-flex min-h-[38px] select-none items-center gap-1 rounded-lg px-2.5 text-sm font-semibold transition-colors md:gap-1.5 md:px-3.5 ${
              layout === 'dua-kolom' ? 'bg-surface text-primary-text shadow-soft' : 'text-mute hover:text-ink'
            }`}
          >
            <Columns2 size={16} aria-hidden />
            <span className="hidden sm:inline">Direktori 2 Kolom</span>
            <span className="sm:hidden">2 Kolom</span>
          </button>
          <button
            type="button"
            aria-pressed={layout === 'tabel'}
            onClick={() => onLayoutChange('tabel')}
            className={`inline-flex min-h-[38px] select-none items-center gap-1 rounded-lg px-2.5 text-sm font-semibold transition-colors md:gap-1.5 md:px-3.5 ${
              layout === 'tabel' ? 'bg-surface text-primary-text shadow-soft' : 'text-mute hover:text-ink'
            }`}
          >
            <Table2 size={16} aria-hidden />
            <span className="hidden sm:inline">Tabel Lengkap</span>
            <span className="sm:hidden">Tabel</span>
          </button>
        </div>
      </div>

      {guests.length === 0 ? (
        <EmptyState title="Tidak ada tamu yang cocok" hint="Ubah kata kunci pencarian atau filter di atas untuk menampilkan daftar tamu." />
      ) : layout === 'dua-kolom' ? (
        <div className="space-y-4">
          {sections.map((sec) => (
            <section key={sec.key} className="print-section card overflow-hidden">
              {groupBy !== 'semua' && (
                <div className="sticky top-0 z-10 flex flex-wrap items-center justify-between gap-2 bg-subtle px-4 py-2.5">
                  <div className="flex items-baseline gap-2">
                    <h3 className="font-display text-lg font-semibold text-ink">{sec.title}</h3>
                    {sec.meta && <span className="text-xs text-mute">({sec.meta})</span>}
                  </div>
                  <p className="text-xs font-semibold text-ink tabular-nums">
                    {sec.guests.length} undangan · {sec.invitedTotal} diundang · {sec.arrivedTotal} hadir
                  </p>
                </div>
              )}
              <div className="print-two-col grid grid-cols-1 md:grid-cols-2">
                {sec.guests.map((g, idx) => {
                  const isAbsent = g.attendanceStatus === 'tidak_hadir'
                  const arrived = isAbsent ? 0 : (arrivedByGuest.get(g.id) ?? 0)
                  const seatLabel = getGuestSeatLabel(g)
                  const roomId = hasMultiRoom ? getGuestRoomId(g) : null
                  const rName = roomId ? roomNameById.get(roomId) : undefined
                  return (
                    <div
                      key={g.id}
                      className={`print-row flex items-center justify-between gap-2 border-b border-line/70 px-3.5 py-2 text-sm ${
                        idx % 2 === 0 ? 'md:border-r md:border-r-line/70' : ''
                      } ${isAbsent ? 'bg-absent-bg/25' : ''}`}
                    >
                      <div className="min-w-0 flex-1">
                        <span className={`block truncate font-semibold ${isAbsent ? 'text-absent-text' : 'text-ink'}`} title={fullName(g)}>
                          {fullName(g)}
                        </span>
                        <div className="mt-0.5 hidden min-w-0 flex-wrap items-center gap-x-3 gap-y-0.5 md:landscape:flex lg:flex">
                          <TierBadge name={g.tier} color={g.tierColor} priority={g.tierIsPriority} />
                          {g.category && groupBy !== 'kategori' && (
                            <CategoryBadge
                              name={g.category}
                              color={g.categoryColor}
                              vip={Boolean(g.category && g.isVip && !g.tierIsPriority)}
                            />
                          )}
                        </div>
                      </div>
                      <div className="flex max-w-[58%] shrink-0 flex-wrap items-center justify-end gap-1 tabular-nums sm:max-w-none sm:gap-2">
                        {hasMultiRoom && groupBy !== 'ruangan' && rName && (
                          <span className="inline-flex max-w-[4.5rem] items-center gap-0.5 truncate rounded-full bg-subtle px-1.5 py-0.5 text-[10px] font-bold text-mute sm:max-w-none sm:gap-1 sm:px-2 sm:text-[11px]">
                            <Layers size={10} className="shrink-0" aria-hidden /> <span className="truncate">{rName}</span>
                          </span>
                        )}
                        {showSeating && groupBy !== 'meja' && (
                          <span
                            className={`max-w-[7.5rem] truncate rounded-full px-2 py-0.5 text-xs font-semibold ${
                              seatLabel ? 'bg-primary-bg text-primary-text' : 'bg-warn-bg text-warn-text'
                            }`}
                          >
                            {seatLabel ?? 'Belum Ada Kursi'}
                          </span>
                        )}
                        {isAbsent ? (
                          <span className="inline-flex items-center gap-0.5 rounded-full bg-absent-bg px-2 py-0.5 text-xs font-bold text-absent-text">
                            <UserX size={11} aria-hidden /> Tidak Hadir
                          </span>
                        ) : arrived > 0 ? (
                          <span className="inline-flex min-w-[3.4rem] items-center justify-end gap-0.5 text-xs font-bold text-primary-text">
                            <Check size={12} aria-hidden /> {arrived}/{g.peopleInvited}
                          </span>
                        ) : (
                          <span className="min-w-[3.4rem] text-right text-xs font-medium text-mute">{g.peopleInvited} org</span>
                        )}
                      </div>
                    </div>
                  )
                })}
              </div>
            </section>
          ))}
        </div>
      ) : (
        <div className="space-y-4">
          {sections.map((sec) => (
            <section key={sec.key} className="print-section card overflow-hidden">
              {groupBy !== 'semua' && (
                <div className="flex flex-wrap items-center justify-between gap-2 bg-subtle px-4 py-2.5">
                  <div className="flex items-baseline gap-2">
                    <h3 className="font-display text-lg font-semibold text-ink">{sec.title}</h3>
                    {sec.meta && <span className="text-xs text-mute">({sec.meta})</span>}
                  </div>
                  <p className="text-xs font-semibold text-ink tabular-nums">
                    {sec.guests.length} undangan · {sec.invitedTotal} diundang · {sec.arrivedTotal} hadir
                  </p>
                </div>
              )}
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-left text-sm">
                  <thead className="sticky top-0 z-10 border-b border-line bg-subtle/90 text-xs font-bold text-ink">
                    <tr>
                      {(
                        [
                          { id: 'nama', label: 'Nama', align: 'left' },
                          { id: 'tipe', label: 'Tipe', align: 'left' },
                          { id: 'kategori', label: 'Kategori', align: 'left' },
                          { id: 'meja', label: 'Meja / Kursi', align: 'left' },
                          ...(hasMultiRoom ? ([{ id: 'ruangan', label: 'Ruangan', align: 'left' }] as const) : []),
                          { id: 'diundang', label: 'Diundang', align: 'right' },
                          { id: 'hadir', label: 'Hadir', align: 'right' },
                          { id: 'status', label: 'Status', align: 'left' },
                        ] as const
                      ).map((col) => (
                        <th
                          key={col.id}
                          scope="col"
                          aria-sort={sortKey === col.id ? (sortAsc ? 'ascending' : 'descending') : 'none'}
                          className={`px-3.5 py-2.5 ${col.align === 'right' ? 'text-right' : 'text-left'}`}
                        >
                          <button
                            type="button"
                            onClick={() => toggleSort(col.id)}
                            className={`inline-flex select-none items-center gap-1 font-bold hover:text-primary-text ${
                              col.align === 'right' ? 'ml-auto' : ''
                            }`}
                          >
                            {col.label}
                            <span className="no-print">
                              <SortIcon col={col.id} />
                            </span>
                          </button>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line/70">
                    {sec.guests.map((g) => {
                      const isAbsent = g.attendanceStatus === 'tidak_hadir'
                      const arrived = isAbsent ? 0 : (arrivedByGuest.get(g.id) ?? 0)
                      const seatLabel = getGuestSeatLabel(g)
                      const roomId = hasMultiRoom ? getGuestRoomId(g) : null
                      const rName = roomId ? roomNameById.get(roomId) : undefined
                      return (
                        <tr key={g.id} className={`print-row hover:bg-subtle/50 ${isAbsent ? 'bg-absent-bg/25' : ''}`}>
                          <td className="px-3.5 py-2 font-semibold text-ink">
                            <div className="flex items-center gap-1.5">
                              <span className={isAbsent ? 'text-absent-text' : 'text-ink'}>{fullName(g)}</span>
                              {g.isWalkIn && <span className="rounded-full bg-subtle px-1.5 py-0.5 text-[11px] font-semibold text-mute">Walk-in</span>}
                            </div>
                          </td>
                          <td className="px-3.5 py-2">
                            <TierBadge name={g.tier} color={g.tierColor} priority={g.tierIsPriority} />
                          </td>
                          <td className="px-3.5 py-2 text-mute">{g.category ?? '—'}</td>
                          <td className="px-3.5 py-2">
                            {!showSeating ? (
                              <span className="text-xs text-mute">—</span>
                            ) : seatLabel ? (
                              <span className="rounded-full bg-primary-bg px-2.5 py-0.5 text-xs font-semibold text-primary-text">{seatLabel}</span>
                            ) : (
                              <span className="rounded-full bg-warn-bg px-2.5 py-0.5 text-xs font-semibold text-warn-text">Belum Ada Kursi</span>
                            )}
                          </td>
                          {hasMultiRoom && (
                            <td className="px-3.5 py-2 text-xs font-semibold text-mute">
                              {rName ? (
                                <span className="inline-flex items-center gap-1 rounded-full bg-subtle px-2 py-0.5 text-ink">
                                  <Layers size={11} aria-hidden /> {rName}
                                </span>
                              ) : (
                                '—'
                              )}
                            </td>
                          )}
                          <td className="px-3.5 py-2 text-right font-medium tabular-nums text-ink">{g.peopleInvited}</td>
                          <td className="px-3.5 py-2 text-right font-semibold tabular-nums text-ink">{arrived}</td>
                          <td className="px-3.5 py-2">
                            {isAbsent ? (
                              <span className="inline-flex items-center gap-1 rounded-full bg-absent-bg px-2.5 py-0.5 text-xs font-bold text-absent-text">
                                <UserX size={12} aria-hidden /> Tidak Hadir
                              </span>
                            ) : arrived > 0 ? (
                              <span className="inline-flex items-center gap-1 rounded-full bg-primary-bg px-2.5 py-0.5 text-xs font-bold text-primary-text">
                                <Check size={12} aria-hidden /> Hadir
                              </span>
                            ) : (
                              <span className="text-xs font-medium text-mute">Belum Hadir</span>
                            )}
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  )
}
