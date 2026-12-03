import { useMemo, useState } from 'react'
import { ArrowDown, ArrowUp, ArrowUpDown, Check, Columns2, Crown, Table2 } from 'lucide-react'
import type { Guest, SeatTable } from '../../data/repository'
import { fullName } from '../../lib/guests'
import { EmptyState } from '../../components/ui'

export type DirectoryLayout = 'dua-kolom' | 'tabel'
export type GroupBy = 'semua' | 'meja' | 'kategori'
type SortKey = 'nama' | 'kategori' | 'meja' | 'diundang' | 'hadir' | 'status'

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
  arrivedByGuest,
  layout,
  onLayoutChange,
  groupBy,
  onGroupByChange,
}: {
  guests: Guest[]
  tables: SeatTable[]
  arrivedByGuest: Map<string, number>
  layout: DirectoryLayout
  onLayoutChange: (l: DirectoryLayout) => void
  groupBy: GroupBy
  onGroupByChange: (g: GroupBy) => void
}) {
  const [sortKey, setSortKey] = useState<SortKey>('nama')
  const [sortAsc, setSortAsc] = useState(true)

  const tableMap = useMemo(() => new Map(tables.map((t) => [t.id, t])), [tables])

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
        case 'kategori':
          cmp = (a.category ?? 'zzz').localeCompare(b.category ?? 'zzz', 'id')
          break
        case 'meja': {
          const ta = a.tableId ? (tableMap.get(a.tableId)?.name ?? '') : 'zzz'
          const tb = b.tableId ? (tableMap.get(b.tableId)?.name ?? '') : 'zzz'
          cmp = ta.localeCompare(tb, 'id', { numeric: true })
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
  }, [guests, arrivedByGuest, sortKey, sortAsc, tableMap])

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

    if (groupBy === 'meja') {
      const byTable = new Map<string, Guest[]>()
      const unassigned: Guest[] = []
      for (const g of sortedGuests) {
        if (!g.tableId || !tableMap.has(g.tableId)) {
          unassigned.push(g)
        } else {
          const l = byTable.get(g.tableId)
          if (l) l.push(g)
          else byTable.set(g.tableId, [g])
        }
      }
      const out: GuestSection[] = []
      for (const t of tables) {
        const list = byTable.get(t.id)
        if (!list?.length) continue
        out.push(summarize(t.id, t.name, list, `kapasitas ${t.capacity} kursi`))
      }
      if (unassigned.length) {
        out.push(summarize('unassigned', 'Belum Ada Meja', unassigned))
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
  }, [sortedGuests, groupBy, tables, tableMap, arrivedByGuest])

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) setSortAsc((s) => !s)
    else {
      setSortKey(key)
      setSortAsc(key === 'nama' || key === 'kategori' || key === 'meja')
    }
  }

  const SortIcon = ({ col }: { col: SortKey }) => {
    if (sortKey !== col) return <ArrowUpDown size={14} className="text-mute/60" aria-hidden />
    return sortAsc ? <ArrowUp size={14} className="text-primary-text" aria-hidden /> : <ArrowDown size={14} className="text-primary-text" aria-hidden />
  }

  return (
    <div className="space-y-3">
      {/* Pengelompokan & tata letak */}
      <div className="no-print flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-surface px-4 py-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-semibold text-mute">Kelompokkan:</span>
          {(
            [
              { id: 'semua', label: 'Semua' },
              { id: 'meja', label: 'Per Meja' },
              { id: 'kategori', label: 'Per Kategori' },
            ] as const
          ).map((g) => (
            <button
              key={g.id}
              type="button"
              aria-pressed={groupBy === g.id}
              onClick={() => onGroupByChange(g.id)}
              className={`min-h-[38px] select-none rounded-full border px-4 text-sm font-semibold transition-colors ${
                groupBy === g.id ? 'border-primary-solid bg-primary-solid text-white' : 'border-line bg-surface text-ink hover:bg-subtle'
              }`}
            >
              {g.label}
            </button>
          ))}
        </div>

        <div className="inline-flex items-center gap-1 rounded-xl bg-subtle p-1" role="group" aria-label="Tata letak daftar tamu">
          <button
            type="button"
            aria-pressed={layout === 'dua-kolom'}
            onClick={() => onLayoutChange('dua-kolom')}
            className={`inline-flex min-h-[38px] select-none items-center gap-1.5 rounded-lg px-3.5 text-sm font-semibold transition-colors ${
              layout === 'dua-kolom' ? 'bg-surface text-primary-text shadow-soft' : 'text-mute hover:text-ink'
            }`}
          >
            <Columns2 size={16} aria-hidden /> Direktori 2 Kolom
          </button>
          <button
            type="button"
            aria-pressed={layout === 'tabel'}
            onClick={() => onLayoutChange('tabel')}
            className={`inline-flex min-h-[38px] select-none items-center gap-1.5 rounded-lg px-3.5 text-sm font-semibold transition-colors ${
              layout === 'tabel' ? 'bg-surface text-primary-text shadow-soft' : 'text-mute hover:text-ink'
            }`}
          >
            <Table2 size={16} aria-hidden /> Tabel Lengkap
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
                <div className="sticky top-0 z-10 flex flex-wrap items-center justify-between gap-2 border-b border-line bg-subtle px-4 py-2.5">
                  <div className="flex items-baseline gap-2">
                    <h3 className="font-display text-lg font-semibold text-ink">{sec.title}</h3>
                    {sec.meta && <span className="text-xs text-mute">({sec.meta})</span>}
                  </div>
                  <p className="text-xs font-semibold text-ink tabular-nums">
                    {sec.guests.length} undangan · {sec.invitedTotal} diundang · {sec.arrivedTotal} hadir
                  </p>
                </div>
              )}
              <div className="print-two-col grid grid-cols-1 divide-y divide-line md:grid-cols-2 md:divide-y-0">
                {sec.guests.map((g, idx) => {
                  const arrived = arrivedByGuest.get(g.id) ?? 0
                  const tName = g.tableId ? tableMap.get(g.tableId)?.name : undefined
                  return (
                    <div
                      key={g.id}
                      className={`print-row flex items-center justify-between gap-2 border-b border-line/70 px-3.5 py-2 text-sm ${
                        idx % 2 === 0 ? 'md:border-r md:border-r-line/70' : ''
                      }`}
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        <span className="truncate font-semibold text-ink" title={fullName(g)}>
                          {fullName(g)}
                        </span>
                        {g.isVip && (
                          <span className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-vip-bg px-1.5 py-0.5 text-[11px] font-bold text-vip-text">
                            <Crown size={11} aria-hidden /> VIP
                          </span>
                        )}
                        {g.category && groupBy !== 'kategori' && (
                          <span className="hidden max-w-[8rem] shrink-0 truncate rounded-full bg-subtle px-2 py-0.5 text-xs text-mute xl:inline-block">
                            {g.category}
                          </span>
                        )}
                      </div>
                      <div className="flex shrink-0 items-center gap-2 tabular-nums">
                        {groupBy !== 'meja' && (
                          <span
                            className={`max-w-[7.5rem] truncate rounded-full px-2 py-0.5 text-xs font-semibold ${
                              tName ? 'bg-primary-bg text-primary-text' : 'bg-warn-bg text-warn-text'
                            }`}
                          >
                            {tName ?? 'Belum Ada Meja'}
                          </span>
                        )}
                        {arrived > 0 ? (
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
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-subtle px-4 py-2.5">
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
                          { id: 'kategori', label: 'Kategori', align: 'left' },
                          { id: 'meja', label: 'Meja', align: 'left' },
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
                      const arrived = arrivedByGuest.get(g.id) ?? 0
                      const tName = g.tableId ? tableMap.get(g.tableId)?.name : undefined
                      return (
                        <tr key={g.id} className="print-row hover:bg-subtle/50">
                          <td className="px-3.5 py-2 font-semibold text-ink">
                            <div className="flex items-center gap-1.5">
                              <span>{fullName(g)}</span>
                              {g.isVip && (
                                <span className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-vip-bg px-1.5 py-0.5 text-[11px] font-bold text-vip-text">
                                  <Crown size={11} aria-hidden /> VIP
                                </span>
                              )}
                              {g.isWalkIn && <span className="rounded-full bg-subtle px-1.5 py-0.5 text-[11px] font-semibold text-mute">Walk-in</span>}
                            </div>
                          </td>
                          <td className="px-3.5 py-2 text-mute">{g.category ?? '—'}</td>
                          <td className="px-3.5 py-2">
                            {tName ? (
                              <span className="rounded-full bg-primary-bg px-2.5 py-0.5 text-xs font-semibold text-primary-text">{tName}</span>
                            ) : (
                              <span className="rounded-full bg-warn-bg px-2.5 py-0.5 text-xs font-semibold text-warn-text">Belum Ada Meja</span>
                            )}
                          </td>
                          <td className="px-3.5 py-2 text-right font-medium tabular-nums text-ink">{g.peopleInvited}</td>
                          <td className="px-3.5 py-2 text-right font-semibold tabular-nums text-ink">{arrived}</td>
                          <td className="px-3.5 py-2">
                            {arrived > 0 ? (
                              <span className="inline-flex items-center gap-1 rounded-full bg-primary-bg px-2.5 py-0.5 text-xs font-bold text-primary-text">
                                <Check size={12} aria-hidden /> Sudah Hadir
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
