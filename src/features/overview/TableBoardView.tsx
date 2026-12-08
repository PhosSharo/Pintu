import { useMemo, useState } from 'react'
import { AlertTriangle, Armchair, Check, Crown, Layers } from 'lucide-react'
import type { Arrival, Chair, Guest, Room, SeatTable } from '../../data/repository'
import { fullName } from '../../lib/guests'
import { EmptyState } from '../../components/ui'
import { SeatDots, SeatLegend, type BoardMode } from './SeatDots'
import TableInspectModal, { type InspectTarget } from './TableInspectModal'

interface TableCardSummary {
  table: SeatTable
  roomName?: string
  allGuests: Guest[]
  visibleGuests: Guest[]
  plannedPeople: number
  arrivedPeople: number
  stillExpected: number
  absentPeople: number
}

export default function TableBoardView({
  tables,
  rooms = [],
  roomFilter = 'all',
  chairs = [],
  allGuests,
  filteredGuests,
  query,
  hasNonQueryFilter,
  hasActiveFilter,
  statusFilter,
  arrivedByGuest,
  arrivalsByGuest,
  mode,
  onModeChange,
  onManageTable,
}: {
  tables: SeatTable[]
  rooms?: Room[]
  roomFilter?: string
  chairs?: Chair[]
  allGuests: Guest[]
  filteredGuests: Guest[]
  query: string
  hasNonQueryFilter: boolean
  hasActiveFilter: boolean
  statusFilter: 'all' | 'arrived' | 'pending' | 'absent' | 'unassigned'
  arrivedByGuest: Map<string, number>
  arrivalsByGuest: Map<string, Arrival[]>
  mode: BoardMode
  onModeChange: (m: BoardMode) => void
  onManageTable: (tableId: string | null) => void
}) {
  const firstRoomId = rooms?.[0]?.id ?? ''
  const [inspectingId, setInspectingId] = useState<string | 'unassigned' | null>(null)

  const roomNameById = useMemo(() => new Map(rooms.map((r) => [r.id, r.name])), [rooms])
  const chairById = useMemo(() => new Map(chairs.map((c) => [c.id, c])), [chairs])
  const showRoomBadge = rooms.length > 1
  const groupByRoom = rooms.length > 1 && roomFilter === 'all'
  const filteredIds = useMemo(() => new Set(filteredGuests.map((g) => g.id)), [filteredGuests])

  const { cards, looseGuestsCard, unassignedCard } = useMemo(() => {
    const allByTable = new Map<string, Guest[]>()
    const looseSeatedAll: Guest[] = []
    const unassignedAll: Guest[] = []
    for (const g of allGuests) {
      if (g.tableId) {
        const l = allByTable.get(g.tableId)
        if (l) l.push(g)
        else allByTable.set(g.tableId, [g])
      } else if (g.chairIds.length > 0) {
        if (roomFilter === 'all') {
          looseSeatedAll.push(g)
        } else {
          const inRoom = g.chairIds.some((cid) => (chairById.get(cid)?.roomId ?? firstRoomId) === roomFilter)
          if (inRoom) looseSeatedAll.push(g)
        }
      } else {
        unassignedAll.push(g)
      }
    }

    const queryTokens = query
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .split(/\s+/)
      .filter(Boolean)

    const builtCards: TableCardSummary[] = []
    if (statusFilter !== 'unassigned') {
      for (const table of tables) {
        const mine = allByTable.get(table.id) ?? []
        const visible = hasActiveFilter ? mine.filter((g) => filteredIds.has(g.id)) : mine
        const nameHay = table.name
          .toLowerCase()
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
        const emptyTableMatchesQuery =
          mine.length === 0 && !hasNonQueryFilter && queryTokens.length > 0 && queryTokens.every((t) => nameHay.includes(t))
        if (hasActiveFilter && visible.length === 0 && !emptyTableMatchesQuery) continue

        let plannedPeople = 0
        let arrivedPeople = 0
        let stillExpected = 0
        let absentPeople = 0
        for (const g of mine) {
          const isAbsent = g.attendanceStatus === 'tidak_hadir'
          const a = isAbsent ? 0 : (arrivedByGuest.get(g.id) ?? 0)
          plannedPeople += g.peopleInvited
          arrivedPeople += a
          if (isAbsent) absentPeople += g.peopleInvited
          else stillExpected += Math.max(0, g.peopleInvited - a)
        }
        const roomName = showRoomBadge ? roomNameById.get(table.roomId ?? firstRoomId) : undefined
        builtCards.push({
          table,
          roomName,
          allGuests: mine,
          visibleGuests: visible,
          plannedPeople,
          arrivedPeople,
          stillExpected,
          absentPeople,
        })
      }
    }

    const looseVisible =
      statusFilter !== 'unassigned'
        ? hasActiveFilter
          ? looseSeatedAll.filter((g) => filteredIds.has(g.id))
          : looseSeatedAll
        : []
    let lPlanned = 0
    let lArrived = 0
    for (const g of looseSeatedAll) {
      lPlanned += g.peopleInvited
      if (g.attendanceStatus !== 'tidak_hadir') lArrived += arrivedByGuest.get(g.id) ?? 0
    }
    const lCard =
      looseVisible.length > 0
        ? {
            allGuests: looseSeatedAll,
            visibleGuests: looseVisible,
            plannedPeople: lPlanned,
            arrivedPeople: lArrived,
          }
        : null

    const unassignedVisible = hasActiveFilter ? unassignedAll.filter((g) => filteredIds.has(g.id)) : unassignedAll
    let uPlanned = 0
    let uArrived = 0
    let uExpected = 0
    for (const g of unassignedAll) {
      const a = arrivedByGuest.get(g.id) ?? 0
      uPlanned += g.peopleInvited
      uArrived += a
      uExpected += Math.max(0, g.peopleInvited - a)
    }
    const uCard =
      unassignedVisible.length > 0
        ? {
            allGuests: unassignedAll,
            visibleGuests: unassignedVisible,
            plannedPeople: uPlanned,
            arrivedPeople: uArrived,
            stillExpected: uExpected,
          }
        : null

    return { cards: builtCards, looseGuestsCard: lCard, unassignedCard: uCard }
  }, [tables, allGuests, hasActiveFilter, hasNonQueryFilter, query, filteredIds, statusFilter, arrivedByGuest, showRoomBadge, roomNameById, roomFilter, chairById])

  const printPeople = useMemo(
    () =>
      cards.reduce((sum, c) => sum + (mode === 'rencana' ? c.plannedPeople : c.arrivedPeople), 0) +
      (mode === 'rencana' ? (looseGuestsCard?.plannedPeople ?? 0) + (unassignedCard?.plannedPeople ?? 0) : (looseGuestsCard?.arrivedPeople ?? 0) + (unassignedCard?.arrivedPeople ?? 0)),
    [cards, mode, looseGuestsCard, unassignedCard],
  )

  const groupedRoomCards = useMemo(() => {
    if (!groupByRoom) return []
    const byRoom = new Map<string, TableCardSummary[]>()
    for (const c of cards) {
      const rid = c.table.roomId ?? firstRoomId
      const list = byRoom.get(rid)
      if (list) list.push(c)
      else byRoom.set(rid, [c])
    }
    return rooms
      .map((room) => {
        const roomCards = byRoom.get(room.id) ?? []
        const capacity = roomCards.reduce((s, c) => s + c.table.capacity, 0)
        const occupied = roomCards.reduce(
          (s, c) => s + (mode === 'rencana' ? c.plannedPeople : c.arrivedPeople),
          0,
        )
        return { room, cards: roomCards, capacity, occupied }
      })
      .filter((entry) => entry.cards.length > 0)
  }, [groupByRoom, cards, rooms, mode])

  const inspectTarget: InspectTarget | null = useMemo(() => {
    if (!inspectingId) return null
    if (inspectingId === 'unassigned') {
      if (!unassignedCard) return null
      return {
        table: null,
        guests: unassignedCard.allGuests,
        plannedPeople: unassignedCard.plannedPeople,
        arrivedPeople: unassignedCard.arrivedPeople,
        stillExpected: unassignedCard.stillExpected,
      }
    }
    const found = cards.find((c) => c.table.id === inspectingId)
    if (found) {
      return {
        table: found.table,
        roomName: found.roomName,
        guests: found.allGuests,
        plannedPeople: found.plannedPeople,
        arrivedPeople: found.arrivedPeople,
        stillExpected: found.stillExpected,
      }
    }
    return null
  }, [inspectingId, cards, unassignedCard])

  const renderTableCard = (c: TableCardSummary) => {
    const occupied = mode === 'rencana' ? c.plannedPeople : c.arrivedPeople
    const over = c.table.capacity > 0 ? occupied - c.table.capacity : 0
    const hiddenByFilter = c.allGuests.length - c.visibleGuests.length
    const isSelected = inspectingId === c.table.id

    return (
      <button
        key={c.table.id}
        type="button"
        aria-pressed={isSelected}
        onClick={() => setInspectingId(isSelected ? null : c.table.id)}
        className={`print-card card flex select-none flex-col gap-3 p-4 text-left transition-[transform,border-color,background-color] duration-150 active:scale-[0.99] ${
          isSelected ? 'border-primary-solid ring-2 ring-primary-solid' : 'hover:border-primary-solid/60'
        }`}
      >
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <h3 className="truncate font-display text-xl font-semibold leading-snug text-ink">{c.table.name}</h3>
              {c.roomName && !groupByRoom && (
                <span className="inline-flex items-center gap-1 rounded-full bg-subtle px-2 py-0.5 text-[11px] font-bold text-mute">
                  <Layers size={11} aria-hidden /> {c.roomName}
                </span>
              )}
            </div>
            <p className="text-xs font-medium text-mute tabular-nums">
              {occupied} / {c.table.capacity} kursi
              {mode === 'kehadiran' && ` · jadwal ${c.plannedPeople}`}
            </p>
          </div>
          {over > 0 ? (
            <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-warn-bg px-2.5 py-0.5 text-xs font-bold tabular-nums text-warn-text">
              <AlertTriangle size={13} aria-hidden /> Kelebihan +{over}
            </span>
          ) : c.table.capacity > 0 && occupied === c.table.capacity ? (
            <span className="shrink-0 rounded-full bg-primary-bg px-2.5 py-0.5 text-xs font-bold text-primary-text">Penuh</span>
          ) : (
            <span className="shrink-0 rounded-full bg-subtle px-2.5 py-0.5 text-xs font-semibold tabular-nums text-ink">
              Sisa {Math.max(0, c.table.capacity - occupied)}
            </span>
          )}
        </div>

        {c.table.capacity > 0 && (
          <SeatDots
            capacity={c.table.capacity}
            planned={c.plannedPeople}
            arrived={c.arrivedPeople}
            stillExpected={c.stillExpected}
            absent={c.absentPeople}
            mode={mode}
          />
        )}

        <div className="border-t border-line/80 pt-2">
          {c.visibleGuests.length === 0 ? (
            <p className="text-xs text-mute">Meja kosong</p>
          ) : (
            <ul className="space-y-1">
              {c.visibleGuests.map((g) => {
                const isAbsent = g.attendanceStatus === 'tidak_hadir'
                const arrived = isAbsent ? 0 : (arrivedByGuest.get(g.id) ?? 0)
                return (
                  <li key={g.id} className="flex items-center justify-between gap-2 text-sm leading-snug">
                    <span className={`min-w-0 truncate font-medium ${isAbsent ? 'text-absent-text' : 'text-ink'}`}>{fullName(g)}</span>
                    <span className="flex shrink-0 items-center gap-1.5 tabular-nums">
                      {g.isVip && (
                        <span className="inline-flex items-center gap-0.5 rounded-full bg-vip-bg px-1.5 py-0.5 text-[11px] font-bold text-vip-text">
                          <Crown size={11} aria-hidden /> VIP
                        </span>
                      )}
                      {isAbsent ? (
                        <span className="rounded-full bg-absent-bg px-1.5 py-0.5 text-[11px] font-bold text-absent-text">
                          Tidak Hadir
                        </span>
                      ) : mode === 'rencana' ? (
                        <span className="text-xs font-semibold text-mute">{g.peopleInvited} org</span>
                      ) : arrived > 0 ? (
                        <span className="inline-flex items-center gap-0.5 text-xs font-bold text-primary-text">
                          <Check size={12} aria-hidden /> {arrived}/{g.peopleInvited}
                        </span>
                      ) : (
                        <span className="text-xs text-mute">Belum</span>
                      )}
                    </span>
                  </li>
                )
              })}
            </ul>
          )}
          {hiddenByFilter > 0 && (
            <p className="mt-1.5 text-xs text-mute">+{hiddenByFilter} tamu lain di meja ini (disembunyikan filter)</p>
          )}
        </div>
      </button>
    )
  }

  return (
    <div
      className={`grid h-full min-h-0 gap-3.5 ${
        inspectTarget ? 'grid-cols-1 lg:grid-cols-[minmax(0,1.35fr)_minmax(22rem,0.9fr)]' : 'grid-cols-1'
      }`}
    >
      <div className="min-h-0 space-y-3 overflow-y-auto pb-2 [overscroll-behavior:contain]">
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-surface px-4 py-2.5">
          <div className="no-print inline-flex items-center gap-1 rounded-xl bg-subtle p-1" role="group" aria-label="Mode tampilan kursi">
            <button
              type="button"
              aria-pressed={mode === 'rencana'}
              onClick={() => onModeChange('rencana')}
              className={`min-h-[38px] select-none rounded-lg px-4 text-sm font-semibold transition-colors ${
                mode === 'rencana' ? 'bg-surface text-primary-text shadow-soft' : 'text-mute hover:text-ink'
              }`}
            >
              Rencana
            </button>
            <button
              type="button"
              aria-pressed={mode === 'kehadiran'}
              onClick={() => onModeChange('kehadiran')}
              className={`min-h-[38px] select-none rounded-lg px-4 text-sm font-semibold transition-colors ${
                mode === 'kehadiran' ? 'bg-surface text-primary-text shadow-soft' : 'text-mute hover:text-ink'
              }`}
            >
              Kehadiran
            </button>
          </div>
          <span className="print-only text-xs font-bold uppercase tracking-wide text-ink">
            Mode Papan: {mode === 'rencana' ? 'Rencana Penempatan Kursi' : 'Kehadiran Aktual'}
          </span>
          {printPeople > 0 && (
            <span className="print-only text-xs font-semibold tabular-nums text-ink">
              {mode === 'rencana' ? 'Direncanakan' : 'Hadir'}: {printPeople} orang
            </span>
          )}
          <SeatLegend mode={mode} />
        </div>

        {cards.length === 0 && !looseGuestsCard && !unassignedCard ? (
          <EmptyState
            title={tables.length === 0 && allGuests.length === 0 ? 'Belum ada meja dan tamu' : 'Tidak ada meja atau tamu yang cocok'}
            hint={
              tables.length === 0 && allGuests.length === 0
                ? 'Tambahkan tamu di tab Tamu dan susun meja di Denah.'
                : 'Coba ubah kata kunci pencarian atau filter di atas.'
            }
          />
        ) : (
          <div className="space-y-4">
            {groupByRoom ? (
              groupedRoomCards.map(({ room, cards: roomCards, capacity, occupied }) => (
                <section key={room.id} className="space-y-2.5" aria-label={`Papan Meja ${room.name}`}>
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-line bg-subtle/60 px-4 py-2">
                    <div className="flex items-center gap-2">
                      <Layers size={15} className="text-primary-text" aria-hidden />
                      <h3 className="font-display text-base font-bold text-ink">{room.name}</h3>
                    </div>
                    <p className="text-xs font-semibold tabular-nums text-mute">
                      {roomCards.length} meja · {occupied} / {capacity} kursi
                    </p>
                  </div>

                  <div
                    className={`print-board-grid grid grid-cols-1 gap-3.5 ${
                      inspectTarget ? 'md:grid-cols-2' : 'md:grid-cols-2 lg:grid-cols-3'
                    }`}
                  >
                    {roomCards.map((c) => renderTableCard(c))}
                  </div>
                </section>
              ))
            ) : (
              cards.length > 0 && (
                <div
                  className={`print-board-grid grid grid-cols-1 gap-3.5 ${
                    inspectTarget ? 'md:grid-cols-2' : 'md:grid-cols-2 lg:grid-cols-3'
                  }`}
                >
                  {cards.map((c) => renderTableCard(c))}
                </div>
              )
            )}

            {(looseGuestsCard || unassignedCard) && (
              <div
                className={`print-board-grid grid grid-cols-1 gap-3.5 ${
                  inspectTarget ? 'md:grid-cols-2' : 'md:grid-cols-2 lg:grid-cols-3'
                }`}
              >
                {looseGuestsCard && (
                  <div className="print-card flex flex-col gap-3 rounded-2xl border-2 border-dashed border-primary-solid/45 bg-canvas/90 p-4 text-left shadow-soft">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-2.5">
                        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-primary-bg text-primary-text">
                          <Armchair size={18} aria-hidden />
                        </span>
                        <div className="min-w-0">
                          <h3 className="font-display text-lg font-semibold leading-snug text-ink">Kursi Tanpa Meja</h3>
                          <p className="text-xs font-medium text-mute tabular-nums">
                            {looseGuestsCard.allGuests.length} undangan · {looseGuestsCard.plannedPeople} orang
                            {mode === 'kehadiran' && ` · hadir ${looseGuestsCard.arrivedPeople}`}
                          </p>
                        </div>
                      </div>
                      <span className="shrink-0 rounded-full border border-dashed border-primary-solid/50 bg-surface px-2.5 py-0.5 text-xs font-bold text-primary-text">
                        Kursi Saja
                      </span>
                    </div>

                    <div className="border-t border-line/80 pt-2">
                      <ul className="space-y-1">
                        {looseGuestsCard.visibleGuests.slice(0, 8).map((g) => {
                          const arrived = arrivedByGuest.get(g.id) ?? 0
                          const cLabels = g.chairIds
                            .map((cid) => chairById.get(cid)?.label)
                            .filter(Boolean)
                            .join(', ')
                          return (
                            <li key={g.id} className="flex items-center justify-between gap-2 text-sm leading-snug">
                              <span className="min-w-0 truncate font-medium text-ink">
                                {fullName(g)}
                                {cLabels && <span className="ml-1.5 text-xs text-primary-text">({cLabels})</span>}
                              </span>
                              <span className="flex shrink-0 items-center gap-1.5 tabular-nums">
                                {mode === 'rencana' ? (
                                  <span className="text-xs font-semibold text-mute">{g.peopleInvited} org</span>
                                ) : arrived > 0 ? (
                                  <span className="inline-flex items-center gap-0.5 text-xs font-bold text-primary-text">
                                    <Check size={12} aria-hidden /> {arrived}/{g.peopleInvited}
                                  </span>
                                ) : (
                                  <span className="text-xs text-mute">Belum</span>
                                )}
                              </span>
                            </li>
                          )
                        })}
                      </ul>
                    </div>
                  </div>
                )}

                {unassignedCard && (
                  <button
                    type="button"
                    aria-pressed={inspectingId === 'unassigned'}
                    onClick={() => setInspectingId(inspectingId === 'unassigned' ? null : 'unassigned')}
                    className={`print-card flex select-none flex-col gap-3 rounded-2xl border-2 border-dashed bg-warn-bg/35 p-4 text-left transition-[transform,border-color,background-color] duration-150 active:scale-[0.99] ${
                      inspectingId === 'unassigned' ? 'border-warn-text ring-2 ring-warn-text' : 'border-warn-text/50 hover:border-warn-text'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <h3 className="font-display text-xl font-semibold leading-snug text-warn-text">Belum Ada Kursi</h3>
                        <p className="text-xs font-medium text-warn-text/90 tabular-nums">
                          {unassignedCard.allGuests.length} undangan · {unassignedCard.plannedPeople} orang
                          {mode === 'kehadiran' && ` · hadir ${unassignedCard.arrivedPeople}`}
                        </p>
                      </div>
                      <span className="shrink-0 rounded-full bg-warn-bg px-2.5 py-0.5 text-xs font-bold text-warn-text">
                        {unassignedCard.plannedPeople} kursi
                      </span>
                    </div>

                    <div className="border-t border-warn-text/20 pt-2">
                      <ul className="space-y-1">
                        {unassignedCard.visibleGuests.slice(0, 8).map((g) => {
                          const arrived = arrivedByGuest.get(g.id) ?? 0
                          return (
                            <li key={g.id} className="flex items-center justify-between gap-2 text-sm leading-snug">
                              <span className="min-w-0 truncate font-medium text-ink">{fullName(g)}</span>
                              <span className="flex shrink-0 items-center gap-1.5 tabular-nums">
                                {g.isVip && (
                                  <span className="inline-flex items-center gap-0.5 rounded-full bg-vip-bg px-1.5 py-0.5 text-[11px] font-bold text-vip-text">
                                    <Crown size={11} aria-hidden /> VIP
                                  </span>
                                )}
                                {mode === 'rencana' ? (
                                  <span className="text-xs font-semibold text-warn-text">{g.peopleInvited} org</span>
                                ) : arrived > 0 ? (
                                  <span className="inline-flex items-center gap-0.5 text-xs font-bold text-primary-text">
                                    <Check size={12} aria-hidden /> {arrived}/{g.peopleInvited}
                                  </span>
                                ) : (
                                  <span className="text-xs text-mute">Belum</span>
                                )}
                              </span>
                            </li>
                          )
                        })}
                      </ul>
                    </div>
                  </button>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {inspectTarget && (
        <TableInspectModal
          target={inspectTarget}
          mode={mode}
          arrivalsByGuest={arrivalsByGuest}
          arrivedByGuest={arrivedByGuest}
          onClose={() => setInspectingId(null)}
          onManageTable={(tableId) => {
            setInspectingId(null)
            onManageTable(tableId)
          }}
        />
      )}
    </div>
  )
}
