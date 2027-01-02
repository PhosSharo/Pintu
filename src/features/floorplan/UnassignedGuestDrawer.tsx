import { useDeferredValue, useMemo, useRef, useState } from 'react'
import { Check, Crown, GripVertical, MapPin, Search, X } from 'lucide-react'
import { type Chair, type Guest, type Room, type SeatTable } from '../../data/repository'
import { markChairSeated } from '../../data/actions'
import { getChairSlots } from '../../data/geometry'
import {
  MEJA_REGIS_MAX_VISIBLE_ROWS,
  buildGuestSearchIndex,
  fullName,
  matchesPreparedGuestQuery,
  prepareGuestSearchQuery,
} from '../../lib/guests'

export interface DraggingGuestState {
  guest: Guest
  fromChairId?: string
  fromSlotIndex?: number
  clientX: number
  clientY: number
  target:
    | { kind: 'chair_place'; chairId: string; label: string }
    | { kind: 'chair_red'; chairId: string; label: string }
    | { kind: 'chair_swap'; chairId: string; label: string }
    | { kind: 'table_place'; tableId: string; label: string }
    | { kind: 'blocked'; chairId?: string; tableId?: string; label: string }
    | null
}

type DrawerTab = 'hadir_blm_duduk' | 'belum_kursi' | 'sudah_kursi'

/**
 * Laci Tamu mengambang (KHUSUS mode Pantau Acara):
 * - Default TERTUTUP saat masuk Denah; dibuka hanya saat usher mengetuk pil Tamu.
 * - Ukuran menyesuaikan isi (content-fitted dengan batas max-h), bukan kotak tinggi kosong.
 */
export default function UnassignedGuestDrawer({
  open,
  embedded = false,
  allGuests = [],
  chairs = [],
  tables = [],
  rooms = [],
  activeRoomId = '',
  onSelectRoom: _onSelectRoom,
  arrivedByGuest,
  seatedTrackingEnabled,
  onClose,
  onStartGuestDrag,
  onStartTapPlaceGuest,
  activePlacingGuestId,
  onFocusGuestSeat,
  onEnableSeatedTracking,
}: {
  open: boolean
  embedded?: boolean
  allGuests: Guest[]
  chairs: Chair[]
  tables: SeatTable[]
  rooms?: Room[]
  activeRoomId?: string
  onSelectRoom?: (roomId: string) => void
  arrivedByGuest: Map<string, number>
  seatedTrackingEnabled: boolean
  onClose: () => void
  onStartGuestDrag: (guest: Guest, clientX: number, clientY: number) => void
  onStartTapPlaceGuest: (guest: Guest) => void
  activePlacingGuestId?: string | null
  onFocusGuestSeat: (guest: Guest) => void
  onEnableSeatedTracking?: () => void
}) {
  const firstRoomId = rooms[0]?.id ?? ''
  const safeArrivedMap = useMemo(() => arrivedByGuest ?? new Map<string, number>(), [arrivedByGuest])
  const [tab, setTab] = useState<DrawerTab>('hadir_blm_duduk')
  const [query, setQuery] = useState('')
  const deferredQuery = useDeferredValue(query)
  const guestSearchIndex = useMemo(() => buildGuestSearchIndex(allGuests), [allGuests])
  const preparedQuery = useMemo(() => prepareGuestSearchQuery(deferredQuery), [deferredQuery])
  const pendingDragRef = useRef<{
    pointerId: number
    guest: Guest
    startX: number
    startY: number
    immediate: boolean
    fired: boolean
  } | null>(null)

  const hasMultiRoom = rooms.length > 1
  const effectiveRoomFilter = hasMultiRoom ? activeRoomId : 'all'

  const tableById = useMemo(() => new Map(tables.map((t) => [t.id, t])), [tables])
  const tableNameById = useMemo(() => new Map(tables.map((t) => [t.id, t.name])), [tables])

  const chairsByGuest = useMemo(() => {
    const m = new Map<string, Chair[]>()
    for (const c of chairs) {
      const seen = new Set<string>()
      for (const s of getChairSlots(c)) {
        if (!s.guestId || seen.has(s.guestId)) continue
        seen.add(s.guestId)
        const list = m.get(s.guestId)
        if (list) list.push(c)
        else m.set(s.guestId, [c])
      }
    }
    return m
  }, [chairs])

  const { arrivedNeedSeat, arrivedEnRoute, unassignedAll, assignedAll } = useMemo(() => {
    const needSeat: Guest[] = []
    const enRoute: Guest[] = []
    const unass: Guest[] = []
    const ass: Guest[] = []

    for (const g of allGuests) {
      const isAbsent = g.attendanceStatus === 'tidak_hadir'
      const arrived = isAbsent ? 0 : (safeArrivedMap.get(g.id) ?? 0)
      const myChairs = chairsByGuest.get(g.id) ?? []
      const seatedCount = myChairs.reduce(
        (n, c) => n + getChairSlots(c).filter((s) => s.guestId === g.id).length,
        0,
      )
      const stillNeedsSeat = seatedCount < g.peopleInvited
      const isSeatedDuduk = myChairs.some((c) =>
        getChairSlots(c).some((s) => s.guestId === g.id && s.seatedState === 'duduk'),
      )

      if (stillNeedsSeat && !isAbsent && seatedCount === 0) {
        unass.push(g)
        if (arrived > 0) needSeat.push(g)
      } else if (seatedCount > 0) {
        if (effectiveRoomFilter !== 'all') {
          const matchesRoom =
            myChairs.some((c) => (c.roomId ?? firstRoomId) === effectiveRoomFilter) ||
            (g.tableId ? (tableById.get(g.tableId)?.roomId ?? firstRoomId) === effectiveRoomFilter : false)
          if (!matchesRoom) continue
        }
        if (stillNeedsSeat && !isAbsent) {
          unass.push(g)
          if (arrived > 0) needSeat.push(g)
        }
        ass.push(g)
        if (arrived > 0 && !isAbsent && !isSeatedDuduk) {
          enRoute.push(g)
        }
      }
    }

    unass.sort((a, b) => {
      const aArr = (safeArrivedMap.get(a.id) ?? 0) > 0 ? 0 : 1
      const bArr = (safeArrivedMap.get(b.id) ?? 0) > 0 ? 0 : 1
      return aArr !== bArr ? aArr - bArr : a.name.localeCompare(b.name, 'id')
    })

    return {
      arrivedNeedSeat: needSeat,
      arrivedEnRoute: enRoute,
      unassignedAll: unass,
      assignedAll: ass,
    }
  }, [allGuests, safeArrivedMap, chairsByGuest, effectiveRoomFilter, tableById, firstRoomId])

  const arrivedUnseatedTotal = arrivedNeedSeat.length + arrivedEnRoute.length

  const matchSearch = (g: Guest) => {
    if (!preparedQuery) return true
    const key = guestSearchIndex.get(g.id)
    return Boolean(key && matchesPreparedGuestQuery(key, preparedQuery))
  }

  if (!open) return null

  const handleCardPointerDown = (guest: Guest, immediate: boolean) => (e: React.PointerEvent<HTMLElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return
    e.stopPropagation()
    if (immediate) {
      onStartGuestDrag(guest, e.clientX, e.clientY)
      return
    }
    pendingDragRef.current = {
      pointerId: e.pointerId,
      guest,
      startX: e.clientX,
      startY: e.clientY,
      immediate,
      fired: false,
    }
  }

  const handleCardPointerMove = (e: React.PointerEvent<HTMLElement>) => {
    const p = pendingDragRef.current
    if (!p || p.pointerId !== e.pointerId || p.fired) return
    const dx = e.clientX - p.startX
    const dy = e.clientY - p.startY
    if (e.pointerType !== 'mouse' && Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx) * 1.3) {
      pendingDragRef.current = null
      return
    }
    if (Math.hypot(dx, dy) >= 6) {
      p.fired = true
      pendingDragRef.current = null
      onStartGuestDrag(p.guest, e.clientX, e.clientY)
    }
  }

  const clearPendingDrag = () => {
    pendingDragRef.current = null
  }

  const renderGuestRow = (g: Guest, mode: 'need_seat' | 'en_route' | 'assigned') => {
    const isAbsent = g.attendanceStatus === 'tidak_hadir'
    const arrived = isAbsent ? 0 : (safeArrivedMap.get(g.id) ?? 0)
    const myChairs = chairsByGuest.get(g.id) ?? []
    const tName = g.tableId ? tableNameById.get(g.tableId) : undefined
    const tableNames = Array.from(
      new Set([
        ...(tName ? [tName] : []),
        ...myChairs
          .map((c) => (c.tableId ? tableNameById.get(c.tableId) : undefined))
          .filter((n): n is string => Boolean(n)),
      ]),
    )
    const looseLabels = myChairs.filter((c) => !c.tableId).map((c) => c.label)
    const seatLabel =
      tableNames.length > 0
        ? looseLabels.length > 0
          ? `${tableNames.join(', ')} · ${looseLabels.join(', ')}`
          : tableNames.join(', ')
        : looseLabels.length > 0
          ? looseLabels.join(', ')
          : null
    const mySlots = myChairs.flatMap((c) => getChairSlots(c).filter((s) => s.guestId === g.id))
    const isDuduk = mySlots.some((s) => s.seatedState === 'duduk')

    const tierChip =
      g.isVip || g.tierIsPriority ? (
        <span className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-vip-bg px-1.5 text-[9px] font-bold text-vip-text">
          <Crown size={9} strokeWidth={2} aria-hidden /> {g.tier?.trim() || 'VIP'}
        </span>
      ) : g.tier ? (
        <span
          className="inline-flex shrink-0 rounded-full px-1.5 text-[9px] font-bold"
          style={{ backgroundColor: g.tierColor ? `${g.tierColor}22` : undefined, color: g.tierColor ?? undefined }}
        >
          {g.tier}
        </span>
      ) : null

    return (
      <div
        key={g.id}
        onPointerDown={handleCardPointerDown(g, false)}
        onPointerMove={handleCardPointerMove}
        onPointerUp={clearPendingDrag}
        onPointerCancel={clearPendingDrag}
        className={`group flex cursor-grab select-none items-stretch gap-2 rounded-xl border px-2 py-2 transition-colors active:cursor-grabbing [touch-action:pan-y] ${
          isAbsent
            ? 'border-absent-text/40 bg-absent-bg/35'
            : arrived > 0 && !isDuduk
              ? 'border-warn-text/40 bg-warn-bg/55 hover:border-primary-solid'
              : 'border-line bg-canvas hover:border-primary-solid/60 hover:bg-subtle/60'
        }`}
      >
        <span
          onPointerDown={handleCardPointerDown(g, true)}
          title="Seret ke meja atau kursi di kanvas"
          className="flex h-8 w-4 shrink-0 cursor-grab items-center justify-center self-center rounded text-mute group-hover:text-ink [touch-action:none]"
          aria-hidden
        >
          <GripVertical size={14} strokeWidth={1.9} />
        </span>

        <button
          type="button"
          onClick={() => {
            if (mode === 'assigned' && seatLabel) onFocusGuestSeat(g)
          }}
          className="min-w-0 flex-1 text-left"
        >
          <p className="text-xs font-bold leading-snug text-ink [overflow-wrap:anywhere]">{fullName(g)}</p>
          <div className="mt-1 flex flex-wrap items-center gap-1 text-[10px] font-semibold">
            {tierChip}
            <span className="tabular-nums text-mute">{g.peopleInvited} org</span>
            {arrived > 0 && !isAbsent && (
              <span className="rounded bg-primary-bg px-1.5 py-0.5 font-bold text-primary-text">
                Hadir {arrived}/{g.peopleInvited}
              </span>
            )}
            {isAbsent && (
              <span className="rounded bg-absent-bg px-1.5 py-0.5 font-bold text-absent-text">Tidak Hadir</span>
            )}
            {seatLabel && (
              <span className="inline-flex max-w-full items-center gap-0.5 text-ink [overflow-wrap:anywhere]">
                <MapPin size={10} strokeWidth={2} className="shrink-0 text-primary-text" aria-hidden />
                {seatLabel}
              </span>
            )}
          </div>
        </button>

        {mode === 'en_route' && myChairs.length > 0 ? (
          <button
            type="button"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={async (e) => {
              e.stopPropagation()
              if (!seatedTrackingEnabled) onEnableSeatedTracking?.()
              for (const ch of myChairs) {
                const slots = getChairSlots(ch)
                for (let idx = 0; idx < slots.length; idx++) {
                  if (slots[idx].guestId === g.id) {
                    await markChairSeated(ch.id, 'duduk', idx)
                  }
                }
              }
            }}
            title="Tandai sudah duduk di kursinya"
            className="inline-flex h-8 shrink-0 items-center gap-1 self-center rounded-lg bg-primary-solid px-2.5 text-[11px] font-bold text-white transition-[transform,filter] duration-[120ms] ease-out hover:brightness-95 active:scale-[0.97]"
          >
            <Check size={12} strokeWidth={2.2} aria-hidden /> Duduk
          </button>
        ) : mode === 'need_seat' ? (
          <button
            type="button"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation()
              onStartTapPlaceGuest(g)
            }}
            title="Ketuk lalu pilih meja atau kursi di denah"
            className={`inline-flex h-8 shrink-0 items-center self-center rounded-lg px-2.5 text-[11px] font-bold transition-[transform,background-color,color] duration-[120ms] ease-out active:scale-[0.97] ${
              activePlacingGuestId === g.id
                ? 'bg-primary-solid text-white'
                : 'bg-primary-bg text-primary-text hover:bg-primary-solid hover:text-white'
            }`}
          >
            {activePlacingGuestId === g.id ? 'Pilih…' : 'Tempatkan'}
          </button>
        ) : mode === 'assigned' ? (
          <button
            type="button"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation()
              onStartTapPlaceGuest(g)
            }}
            title="Pindahkan ke meja atau kursi lain"
            className={`inline-flex h-8 shrink-0 items-center self-center rounded-lg px-2.5 text-[11px] font-bold transition-[transform,background-color,color] duration-[120ms] ease-out active:scale-[0.97] ${
              activePlacingGuestId === g.id
                ? 'bg-primary-solid text-white'
                : 'border border-line bg-surface text-ink hover:border-primary-solid/50 hover:bg-primary-bg/40'
            }`}
          >
            {activePlacingGuestId === g.id ? 'Pilih…' : 'Pindah'}
          </button>
        ) : null}
      </div>
    )
  }

  const filteredNeedSeat = arrivedNeedSeat.filter(matchSearch)
  const filteredEnRoute = arrivedEnRoute.filter(matchSearch)
  const filteredUnassigned = unassignedAll.filter(matchSearch)
  const filteredAssigned = assignedAll.filter(matchSearch)

  const totalNeedAndEnRoute = filteredNeedSeat.length + filteredEnRoute.length
  const visibleNeedSeat = filteredNeedSeat.slice(0, MEJA_REGIS_MAX_VISIBLE_ROWS)
  const visibleEnRoute = filteredEnRoute.slice(
    0,
    Math.max(0, MEJA_REGIS_MAX_VISIBLE_ROWS - visibleNeedSeat.length),
  )
  const visibleUnassigned = filteredUnassigned.slice(0, MEJA_REGIS_MAX_VISIBLE_ROWS)
  const visibleAssigned = filteredAssigned.slice(0, MEJA_REGIS_MAX_VISIBLE_ROWS)

  return (
    <aside
      onPointerDown={(e) => e.stopPropagation()}
      onWheel={(e) => e.stopPropagation()}
      aria-label="Panel penempatan dan pemantauan tamu"
      className={
        embedded
          ? 'flex max-h-full min-h-0 flex-col overflow-hidden'
          : 'no-print floor-island floor-pop-down absolute left-3 top-[4.25rem] z-30 flex max-h-[min(28rem,calc(100%-5.75rem))] w-[19.5rem] shrink-0 flex-col overflow-hidden rounded-2xl'
      }
    >
      {/* Tajuk ringkas + tombol tutup */}
      <div className="flex shrink-0 items-center justify-between gap-2 px-3 pb-1.5 pt-2.5">
        <span className="text-xs font-extrabold tracking-tight text-ink">Daftar Tamu</span>
        <button
          type="button"
          onClick={onClose}
          title="Tutup daftar tamu"
          aria-label="Tutup daftar tamu"
          className="flex h-7 w-7 items-center justify-center rounded-lg text-mute transition-[transform,background-color,color] duration-[120ms] ease-out hover:bg-subtle hover:text-ink active:scale-[0.97]"
        >
          <X size={14} strokeWidth={2} aria-hidden />
        </button>
      </div>

      {/* 3 Tab Segmented Kontras Tinggi */}
      <div className="shrink-0 px-2.5 pb-2">
        <div className="grid grid-cols-3 gap-1 rounded-xl bg-subtle p-1" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'hadir_blm_duduk'}
            onClick={() => setTab('hadir_blm_duduk')}
            className={`flex flex-col items-center rounded-lg px-1.5 py-1.5 text-[11px] font-bold leading-tight transition-[background-color,color] duration-[140ms] ease-out ${
              tab === 'hadir_blm_duduk'
                ? 'bg-surface text-ink shadow-soft ring-1 ring-line'
                : 'text-mute hover:text-ink'
            }`}
          >
            <span>Perlu Kursi</span>
            <span
              className={`mt-0.5 rounded-full px-1.5 text-[10px] font-extrabold tabular-nums ${
                arrivedUnseatedTotal > 0
                  ? 'bg-warn-bg text-warn-text'
                  : tab === 'hadir_blm_duduk'
                    ? 'bg-primary-bg text-primary-text'
                    : 'bg-surface/70 text-mute'
              }`}
            >
              {arrivedUnseatedTotal}
            </span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={tab === 'belum_kursi'}
            onClick={() => setTab('belum_kursi')}
            className={`flex flex-col items-center rounded-lg px-1.5 py-1.5 text-[11px] font-bold leading-tight transition-[background-color,color] duration-[140ms] ease-out ${
              tab === 'belum_kursi'
                ? 'bg-surface text-ink shadow-soft ring-1 ring-line'
                : 'text-mute hover:text-ink'
            }`}
          >
            <span>Belum Kursi</span>
            <span
              className={`mt-0.5 rounded-full px-1.5 text-[10px] font-extrabold tabular-nums ${
                tab === 'belum_kursi' ? 'bg-primary-bg text-primary-text' : 'bg-surface/70 text-mute'
              }`}
            >
              {unassignedAll.length}
            </span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={tab === 'sudah_kursi'}
            onClick={() => setTab('sudah_kursi')}
            className={`flex flex-col items-center rounded-lg px-1.5 py-1.5 text-[11px] font-bold leading-tight transition-[background-color,color] duration-[140ms] ease-out ${
              tab === 'sudah_kursi'
                ? 'bg-surface text-ink shadow-soft ring-1 ring-line'
                : 'text-mute hover:text-ink'
            }`}
          >
            <span>Sudah Kursi</span>
            <span
              className={`mt-0.5 rounded-full px-1.5 text-[10px] font-extrabold tabular-nums ${
                tab === 'sudah_kursi' ? 'bg-primary-bg text-primary-text' : 'bg-surface/70 text-mute'
              }`}
            >
              {assignedAll.length}
            </span>
          </button>
        </div>
      </div>

      {/* Pencarian tamu */}
      <div className="shrink-0 border-b border-line px-2.5 pb-2">
        <div className="relative">
          <Search
            size={13}
            strokeWidth={1.9}
            className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-mute"
            aria-hidden
          />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Cari nama tamu..."
            className="h-8 w-full rounded-lg border border-line bg-canvas pl-8 pr-7 text-xs font-medium text-ink placeholder:text-mute/75 [&::-webkit-search-cancel-button]:hidden"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              aria-label="Hapus pencarian"
              className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-mute hover:text-ink"
            >
              <X size={13} strokeWidth={2} aria-hidden />
            </button>
          )}
        </div>
      </div>

      {/* Daftar tamu menyesuaikan isi, menggulir hanya saat panjang */}
      <div className="min-h-0 flex-1 overflow-y-auto p-2.5 [overscroll-behavior:contain]">
        {tab === 'hadir_blm_duduk' && (
          <>
            {totalNeedAndEnRoute === 0 ? (
              <p className="rounded-xl border border-dashed border-line bg-subtle/50 px-3 py-4 text-center text-xs font-medium text-mute">
                Semua tamu yang hadir sudah mendapat kursi dan duduk.
              </p>
            ) : (
              <div className="space-y-1.5">
                {visibleNeedSeat.map((g) => renderGuestRow(g, 'need_seat'))}
                {visibleEnRoute.map((g) => renderGuestRow(g, 'en_route'))}
                {totalNeedAndEnRoute > MEJA_REGIS_MAX_VISIBLE_ROWS && (
                  <p className="rounded-xl border border-dashed border-line bg-subtle/70 px-2.5 py-2 text-center text-[11px] font-semibold text-mute tabular-nums">
                    Menampilkan {MEJA_REGIS_MAX_VISIBLE_ROWS} dari {totalNeedAndEnRoute} tamu — ketik untuk mempersempit...
                  </p>
                )}
              </div>
            )}
          </>
        )}

        {tab === 'belum_kursi' && (
          <div className="space-y-1.5">
            {filteredUnassigned.length === 0 ? (
              <p className="rounded-xl border border-dashed border-line bg-subtle/50 px-3 py-4 text-center text-xs font-medium text-mute">
                Semua tamu undangan sudah memiliki kursi.
              </p>
            ) : (
              <>
                {visibleUnassigned.map((g) => renderGuestRow(g, 'need_seat'))}
                {filteredUnassigned.length > MEJA_REGIS_MAX_VISIBLE_ROWS && (
                  <p className="rounded-xl border border-dashed border-line bg-subtle/70 px-2.5 py-2 text-center text-[11px] font-semibold text-mute tabular-nums">
                    Menampilkan {MEJA_REGIS_MAX_VISIBLE_ROWS} dari {filteredUnassigned.length} tamu — ketik untuk mempersempit...
                  </p>
                )}
              </>
            )}
          </div>
        )}

        {tab === 'sudah_kursi' && (
          <div className="space-y-1.5">
            {filteredAssigned.length === 0 ? (
              <p className="rounded-xl border border-dashed border-line bg-subtle/50 px-3 py-4 text-center text-xs font-medium text-mute">
                Belum ada tamu yang ditempatkan di kursi.
              </p>
            ) : (
              <>
                {visibleAssigned.map((g) => renderGuestRow(g, 'assigned'))}
                {filteredAssigned.length > MEJA_REGIS_MAX_VISIBLE_ROWS && (
                  <p className="rounded-xl border border-dashed border-line bg-subtle/70 px-2.5 py-2 text-center text-[11px] font-semibold text-mute tabular-nums">
                    Menampilkan {MEJA_REGIS_MAX_VISIBLE_ROWS} dari {filteredAssigned.length} tamu — ketik untuk mempersempit...
                  </p>
                )}
              </>
            )}
          </div>
        )}
      </div>
    </aside>
  )
}
