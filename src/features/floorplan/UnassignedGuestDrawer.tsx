import { useMemo, useRef, useState } from 'react'
import {
  Armchair,
  ArrowRightLeft,
  Check,
  Crown,
  GripVertical,
  Layers,
  MapPin,
  MousePointerClick,
  Plus,
  Search,
  X,
} from 'lucide-react'
import { type Chair, type Guest, type Room, type SeatTable } from '../../data/repository'
import { markChairSeated } from '../../data/actions'
import { getChairSlots } from '../../data/geometry'
import { fullName, matchesQuery } from '../../lib/guests'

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
 * Panel Tamu Kiri ala Figma (KHUSUS mode Pantau Acara):
 * - Tab 1 ("Hadir · Blm Duduk"): semua tamu yang SUDAH HADIR di pintu tetapi belum punya kursi ATAU punya kursi namun belum duduk.
 * - Tab 2 ("Belum Kursi"): seluruh tamu undangan yang belum ditempatkan ke kursi/meja.
 * - Tab 3 ("Sudah Kursi"): tamu yang sudah punya kursi (ketuk untuk sorot kursi di kanvas, atau seret untuk memindahkan kursinya).
 */
export default function UnassignedGuestDrawer({
  open,
  embedded = false,
  allGuests = [],
  chairs = [],
  tables = [],
  rooms = [],
  activeRoomId = '',
  onSelectRoom,
  arrivedByGuest,
  seatedTrackingEnabled,
  selectedTable,
  selectedChair,
  onClose,
  onStartGuestDrag,
  onQuickPlaceGuest,
  onStartTapPlaceGuest,
  onAutoSeatGuest,
  activePlacingGuestId,
  onFocusGuestSeat,
  onEnableSeatedTracking,
}: {
  open: boolean
  /** true bila dirender di dalam lembar bawah: tanpa kartu & tanpa posisi absolut. */
  embedded?: boolean
  allGuests: Guest[]
  chairs: Chair[]
  tables: SeatTable[]
  rooms?: Room[]
  activeRoomId?: string
  onSelectRoom?: (roomId: string) => void
  arrivedByGuest: Map<string, number>
  seatedTrackingEnabled: boolean
  selectedTable: SeatTable | null
  selectedChair: Chair | null
  onClose: () => void
  onStartGuestDrag: (guest: Guest, clientX: number, clientY: number) => void
  onQuickPlaceGuest: (guest: Guest) => void
  onStartTapPlaceGuest?: (guest: Guest) => void
  /** Tempatkan langsung ke kursi kosong terbaik tanpa memilih meja. */
  onAutoSeatGuest?: (guest: Guest) => void
  activePlacingGuestId?: string | null
  onFocusGuestSeat: (guest: Guest) => void
  onEnableSeatedTracking?: () => void
}) {
  const firstRoomId = rooms[0]?.id ?? ''
  const safeArrivedMap = useMemo(() => arrivedByGuest ?? new Map<string, number>(), [arrivedByGuest])
  const [tab, setTab] = useState<DrawerTab>('hadir_blm_duduk')
  const [query, setQuery] = useState('')
  const [showAllRooms, setShowAllRooms] = useState(false)
  const pendingDragRef = useRef<{
    pointerId: number
    guest: Guest
    startX: number
    startY: number
    immediate: boolean
    fired: boolean
  } | null>(null)

  const hasMultiRoom = rooms.length > 1
  const effectiveRoomFilter = !hasMultiRoom || showAllRooms ? 'all' : activeRoomId

  const tableById = useMemo(() => new Map(tables.map((t) => [t.id, t])), [tables])
  const tableNameById = useMemo(() => new Map(tables.map((t) => [t.id, t.name])), [tables])
  const roomNameById = useMemo(() => new Map(rooms.map((r) => [r.id, r.name])), [rooms])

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

  const getGuestRoomId = useMemo(
    () => (g: Guest): string | null => {
      const myChairs = chairsByGuest.get(g.id) ?? []
      if (myChairs.length > 0) {
        return myChairs[0].roomId ?? firstRoomId
      }
      if (g.tableId) {
        const tb = tableById.get(g.tableId)
        if (tb) return tb.roomId ?? firstRoomId
      }
      return null
    },
    [chairsByGuest, tableById],
  )

  const { arrivedNeedSeat, arrivedEnRoute, unassignedAll, assignedAll } = useMemo(() => {
    const needSeat: Guest[] = []
    const enRoute: Guest[] = []
    const unass: Guest[] = []
    const ass: Guest[] = []

    for (const g of allGuests) {
      const isAbsent = g.attendanceStatus === 'tidak_hadir'
      const arrived = isAbsent ? 0 : (safeArrivedMap.get(g.id) ?? 0)
      const myChairs = chairsByGuest.get(g.id) ?? []
      const hasSeat = myChairs.length > 0 || Boolean(g.tableId)
      const isSeatedDuduk = myChairs.some((c) =>
        getChairSlots(c).some((s) => s.guestId === g.id && s.seatedState === 'duduk'),
      )

      if (!hasSeat && !isAbsent) {
        unass.push(g)
        if (arrived > 0) needSeat.push(g)
      } else if (hasSeat) {
        if (effectiveRoomFilter !== 'all') {
          const matchesRoom =
            myChairs.some((c) => (c.roomId ?? firstRoomId) === effectiveRoomFilter) ||
            (g.tableId ? (tableById.get(g.tableId)?.roomId ?? firstRoomId) === effectiveRoomFilter : false)
          if (!matchesRoom) continue
        }
        ass.push(g)
        if (arrived > 0 && !isAbsent && !isSeatedDuduk) {
          enRoute.push(g)
        }
      }
    }

    // Urutkan tamu yang sudah hadir di bagian paling atas pada tab Belum Kursi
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
  }, [allGuests, safeArrivedMap, chairsByGuest, effectiveRoomFilter, tableById])

  const arrivedUnseatedTotal = arrivedNeedSeat.length + arrivedEnRoute.length

  const matchSearch = (g: Guest) => {
    const tName = g.tableId ? (tableNameById.get(g.tableId) ?? '') : ''
    const cNames = (chairsByGuest.get(g.id) ?? []).map((c) => c.label).join(' ')
    const rId = getGuestRoomId(g)
    const rName = rId ? (roomNameById.get(rId) ?? '') : ''
    return matchesQuery(g, query, `${tName} ${cNames} ${rName}`)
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
    // Pada layar sentuh, izinkan gulir vertikal bila gerakan dominan tegak lurus sebelum drag dimulai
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

  const quickTargetLabel = selectedChair
    ? selectedChair.label
    : selectedTable
      ? selectedTable.name
      : null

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
    const isPergi = !isDuduk && mySlots.some((s) => s.seatedState === 'sedang_pergi')

    return (
      <div
        key={g.id}
        onPointerDown={handleCardPointerDown(g, false)}
        onPointerMove={handleCardPointerMove}
        onPointerUp={clearPendingDrag}
        onPointerCancel={clearPendingDrag}
        className={`group flex cursor-grab select-none items-center gap-2 rounded-xl border px-2.5 py-2 transition-colors active:cursor-grabbing [touch-action:pan-y] ${
          isAbsent
            ? 'border-absent-text/40 bg-absent-bg/30'
            : arrived > 0 && !isDuduk
              ? 'border-warn-text/45 bg-warn-bg/35 hover:border-primary-solid'
              : 'border-line bg-surface hover:border-primary-solid/65 hover:bg-subtle/50'
        }`}
      >
        {/* Pegangan seret langsung */}
        <span
          onPointerDown={handleCardPointerDown(g, true)}
          title="Seret ke meja atau kursi di kanvas"
          className="flex h-8 w-5 shrink-0 cursor-grab items-center justify-center rounded text-mute group-hover:text-ink [touch-action:none]"
          aria-hidden
        >
          <GripVertical size={15} />
        </span>

        {/* Info Tamu */}
        <button
          type="button"
          onClick={() => {
            if (mode === 'need_seat' && quickTargetLabel) {
              onQuickPlaceGuest(g)
            } else if (mode === 'need_seat' && onStartTapPlaceGuest) {
              onStartTapPlaceGuest(g)
            } else if (seatLabel) {
              onFocusGuestSeat(g)
            }
          }}
          className="min-w-0 flex-1 text-left"
        >
          <div className="flex items-center gap-1.5">
            <p className="truncate text-xs font-extrabold text-ink">{fullName(g)}</p>
            {g.isVip && (
              <span className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-vip-bg px-1.5 text-[9px] font-bold text-vip-text">
                <Crown size={9} aria-hidden /> VIP
              </span>
            )}
          </div>

          <div className="mt-0.5 flex flex-wrap items-center gap-1 text-[10px] font-semibold">
            <span className="tabular-nums text-mute">{g.peopleInvited} org</span>
            {arrived > 0 && !isAbsent && (
              <span className="rounded bg-primary-bg px-1.5 py-0.5 font-bold text-primary-text">
                Hadir {arrived}/{g.peopleInvited}
              </span>
            )}
            {isAbsent && (
              <span className="rounded bg-absent-bg px-1.5 py-0.5 font-bold text-absent-text">
                Tidak Hadir
              </span>
            )}
            {seatLabel && (
              <span className="inline-flex max-w-[10.5rem] items-center gap-0.5 truncate text-ink">
                <MapPin size={10} className="shrink-0 text-primary-text" aria-hidden />
                {seatLabel}
              </span>
            )}
            {hasMultiRoom && effectiveRoomFilter === 'all' && (() => {
              const rId = getGuestRoomId(g)
              const rName = rId ? roomNameById.get(rId) : undefined
              return rName ? (
                <span className="inline-flex items-center gap-0.5 rounded bg-subtle px-1.5 py-0.5 text-[9px] font-bold text-mute">
                  <Layers size={8} aria-hidden /> {rName}
                </span>
              ) : null
            })()}
          </div>
        </button>

        {/* Aksi Cepat Kanan */}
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
            className="inline-flex h-7 shrink-0 items-center gap-1 rounded-lg bg-primary-text px-2 text-[11px] font-bold text-white shadow-soft hover:brightness-95"
          >
            <Check size={12} aria-hidden /> Duduk
          </button>
        ) : mode === 'need_seat' && quickTargetLabel ? (
          <button
            type="button"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation()
              onQuickPlaceGuest(g)
            }}
            title={`Tempatkan ke ${quickTargetLabel}`}
            className="inline-flex h-7 shrink-0 items-center gap-0.5 rounded-lg bg-primary-solid px-2 text-[11px] font-bold text-white"
          >
            <Plus size={12} aria-hidden /> Masuk
          </button>
        ) : mode === 'need_seat' && onStartTapPlaceGuest ? (
          <span className="flex shrink-0 items-center gap-1">
            {onAutoSeatGuest && (
              <button
                type="button"
                onPointerDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation()
                  onAutoSeatGuest(g)
                }}
                title="Tempatkan ke kursi kosong yang tersedia"
                className="inline-flex h-8 shrink-0 items-center gap-1 rounded-lg bg-primary-solid px-2.5 text-[11px] font-bold text-white transition-transform active:scale-95"
              >
                <ArrowRightLeft size={12} aria-hidden /> Kursi
              </button>
            )}
            <button
              type="button"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation()
                onStartTapPlaceGuest(g)
              }}
              title="Pilih meja atau kursi tujuan di kanvas"
              className={`inline-flex h-8 shrink-0 items-center gap-1 rounded-lg px-2.5 text-[11px] font-bold transition-colors ${
                activePlacingGuestId === g.id
                  ? 'bg-primary-solid text-white'
                  : 'border border-primary-solid/40 bg-primary-bg text-primary-text hover:bg-primary-solid hover:text-white'
              }`}
            >
              <MousePointerClick size={12} aria-hidden />
              {activePlacingGuestId === g.id ? 'Pilih…' : 'Pilih'}
            </button>
          </span>
        ) : mode === 'assigned' ? (
          <span
            className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold ${
              isAbsent
                ? 'bg-absent-bg text-absent-text'
                : isDuduk
                  ? 'bg-primary-text text-white'
                  : isPergi
                    ? 'border border-primary-text bg-surface text-primary-text'
                    : arrived > 0
                      ? 'bg-warn-bg text-warn-text'
                      : 'bg-subtle text-mute'
            }`}
          >
            {isAbsent ? 'Merah' : isDuduk ? 'Duduk' : isPergi ? 'Pergi' : arrived > 0 ? 'Blm Duduk' : 'Jadwal'}
          </span>
        ) : null}
      </div>
    )
  }

  const filteredNeedSeat = arrivedNeedSeat.filter(matchSearch)
  const filteredEnRoute = arrivedEnRoute.filter(matchSearch)
  const filteredUnassigned = unassignedAll.filter(matchSearch)
  const filteredAssigned = assignedAll.filter(matchSearch)

  return (
    <aside
      onPointerDown={(e) => e.stopPropagation()}
      onWheel={(e) => e.stopPropagation()}
      aria-label="Panel penempatan dan pemantauan tamu"
      className={
        embedded
          ? 'flex h-full min-h-0 flex-col overflow-hidden'
          : 'no-print animate-pop absolute bottom-3 left-3 top-3 z-30 flex min-h-0 w-[304px] shrink-0 origin-left flex-col overflow-hidden rounded-2xl border border-line bg-surface shadow-soft'
      }
    >
      {!embedded && (
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-line px-3.5 py-2.5">
          <div className="flex items-center gap-2">
            <Armchair size={16} className="text-primary-text" aria-hidden />
            <h3 className="font-display text-sm font-extrabold text-ink">Tamu & Kursi</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Sembunyikan panel tamu"
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-mute hover:bg-subtle hover:text-ink"
          >
            <X size={15} aria-hidden />
          </button>
        </div>
      )}

      {/* 3 Tab Filter Jelas */}
      <div className="grid shrink-0 grid-cols-3 gap-1 border-b border-line bg-subtle/60 p-1.5" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'hadir_blm_duduk'}
          onClick={() => setTab('hadir_blm_duduk')}
          className={`flex flex-col items-center rounded-lg px-1.5 py-1.5 text-[11px] font-bold leading-tight transition-colors ${
            tab === 'hadir_blm_duduk' ? 'bg-surface text-primary-text shadow-soft' : 'text-mute hover:text-ink'
          }`}
        >
          <span>Perlu Kursi</span>
          <span
            className={`mt-0.5 rounded-full px-1.5 text-[10px] font-extrabold tabular-nums ${
              arrivedUnseatedTotal > 0 ? 'bg-warn-bg text-warn-text' : 'bg-subtle text-mute'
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
          className={`flex flex-col items-center rounded-lg px-1.5 py-1.5 text-[11px] font-bold leading-tight transition-colors ${
            tab === 'belum_kursi' ? 'bg-surface text-primary-text shadow-soft' : 'text-mute hover:text-ink'
          }`}
        >
          <span>Belum Kursi</span>
          <span className="mt-0.5 rounded-full bg-subtle px-1.5 text-[10px] font-extrabold tabular-nums text-ink">
            {unassignedAll.length}
          </span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={tab === 'sudah_kursi'}
          onClick={() => setTab('sudah_kursi')}
          className={`flex flex-col items-center rounded-lg px-1.5 py-1.5 text-[11px] font-bold leading-tight transition-colors ${
            tab === 'sudah_kursi' ? 'bg-surface text-primary-text shadow-soft' : 'text-mute hover:text-ink'
          }`}
        >
          <span>Sudah Kursi</span>
          <span className="mt-0.5 rounded-full bg-subtle px-1.5 text-[10px] font-extrabold tabular-nums text-ink">
            {assignedAll.length}
          </span>
        </button>
      </div>

      {/* Kotak Cari + Filter Ruangan (bila >1 ruangan) + Petunjuk Seret */}
      <div className="shrink-0 space-y-1.5 border-b border-line/70 px-3 py-2">
        <div className="relative">
          <Search size={13} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-mute" aria-hidden />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Cari tamu atau meja…"
            className="h-8 w-full rounded-lg border border-line bg-canvas pl-8 pr-7 text-xs font-medium text-ink placeholder:text-mute/75 [&::-webkit-search-cancel-button]:hidden"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              aria-label="Hapus pencarian"
              className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-mute hover:text-ink"
            >
              <X size={13} aria-hidden />
            </button>
          )}
        </div>
        {hasMultiRoom && (
          <div className="flex items-center gap-1.5">
            <Layers size={13} className="shrink-0 text-primary-text" aria-hidden />
            <select
              aria-label="Filter lantai atau ruangan tamu"
              value={effectiveRoomFilter}
              onChange={(e) => {
                const v = e.target.value
                if (v === 'all') {
                  setShowAllRooms(true)
                } else {
                  setShowAllRooms(false)
                  onSelectRoom?.(v)
                }
              }}
              className="!h-7 !min-h-0 flex-1 rounded-lg border border-line bg-canvas !py-0 pl-2 text-[11px] font-bold text-ink"
            >
              <option value="all">Semua Ruangan ({rooms.length})</option>
              {rooms.map((rm) => (
                <option key={rm.id} value={rm.id}>
                  {rm.name}
                </option>
              ))}
            </select>
          </div>
        )}
        <p className="text-[10px] font-medium text-mute">
          {quickTargetLabel ? (
            <>
              Target aktif: <strong className="text-primary-text">{quickTargetLabel}</strong> (ketuk Masuk atau seret)
            </>
          ) : (
            'Seret tamu ke meja/kursi, atau ketuk Tempatkan lalu ketuk kursi tujuan.'
          )}
        </p>
      </div>

      {/* Daftar Tamu Menggulir Mandiri */}
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-2.5 [overscroll-behavior:contain]">
        {tab === 'hadir_blm_duduk' && (
          <>
            {filteredNeedSeat.length === 0 && filteredEnRoute.length === 0 ? (
              <div className="rounded-xl border border-dashed border-line bg-subtle/40 px-3 py-6 text-center text-xs text-mute">
                Semua tamu yang sudah hadir di pintu sudah mendapat kursi dan duduk.
              </div>
            ) : (
              <>
                {filteredNeedSeat.length > 0 && (
                  <div className="space-y-1.5">
                    <p className="px-1 text-[11px] font-bold text-warn-text">
                      Hadir · Butuh Kursi ({filteredNeedSeat.length})
                    </p>
                    {filteredNeedSeat.map((g) => renderGuestRow(g, 'need_seat'))}
                  </div>
                )}

                {filteredEnRoute.length > 0 && (
                  <div className="space-y-1.5">
                    <p className="px-1 text-[11px] font-bold text-primary-text">
                      Hadir · Punya Kursi, Belum Duduk ({filteredEnRoute.length})
                    </p>
                    {filteredEnRoute.map((g) => renderGuestRow(g, 'en_route'))}
                  </div>
                )}
              </>
            )}
          </>
        )}

        {tab === 'belum_kursi' && (
          <div className="space-y-1.5">
            {filteredUnassigned.length === 0 ? (
              <div className="rounded-xl border border-dashed border-line bg-subtle/40 px-3 py-6 text-center text-xs text-mute">
                Semua tamu undangan sudah memiliki kursi.
              </div>
            ) : (
              filteredUnassigned.map((g) => renderGuestRow(g, 'need_seat'))
            )}
          </div>
        )}

        {tab === 'sudah_kursi' && (
          <div className="space-y-1.5">
            {filteredAssigned.length === 0 ? (
              <div className="rounded-xl border border-dashed border-line bg-subtle/40 px-3 py-6 text-center text-xs text-mute">
                Belum ada tamu yang ditempatkan di kursi.
              </div>
            ) : (
              filteredAssigned.map((g) => renderGuestRow(g, 'assigned'))
            )}
          </div>
        )}
      </div>
    </aside>
  )
}
