import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import {
  Armchair,
  ArrowRightLeft,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronsDownUp,
  ChevronsUpDown,
  Circle,
  Crown,
  GripVertical,
  Layers,
  Pencil,
  Plus,
  RectangleHorizontal,
  ListFilter,
  Trash2,
  UserCheck,
  UserMinus,
  X,
} from 'lucide-react'
import {
  checkIn,
  createChairs,
  createTable,
  deleteTable,
  saveTable,
  useArrivals,
  useCategories,
  useChairs,
  useEventId,
  useGuests,
  useRooms,
  useTables,
  useTiers,
  type ChairKind,
  type Guest,
  type SeatTable,
  type SeatedState,
  type TableShape,
} from '../data/repository'
import { optimisticPatch } from '../data/optimistic'
import { seatGuestAtLooseChairs, seatGuestAtTable, unseatGuest, seatGuestOnChair, setGuestSeatedState } from '../data/actions'
import { useCan } from '../lib/permissions'
import { DEFAULT_ROOM_ID } from '../lib/constants'
import {
  computeSmartTableLayout,
  defaultTableDimensions,
  getChairFreeSlotCount,
  getChairSlots,
  sofaDimensionsForSeats,
  DEFAULT_CHAIR_SIZE,
} from '../data/geometry'
import { computeTableLoads, fullName, matchesQuery } from '../lib/guests'
import {
  EmptyState,
  Modal,
  OverCapacity,
  SearchBar,
  SelectDropdown,
  Stepper,
  type SelectOption,
} from '../components/ui'
import { AttendanceBadge, CategoryBadge, MetaText, PaxCountBadge, TierBadge } from '../components/badges'
import { SeatedToggle } from '../features/overview/TableRowControls'
import { SeatIcon } from '../icons'

type TableCapacityFilter = 'all' | 'available' | 'full_or_over' | 'empty'
type SeatedFilter = 'all' | 'sudah_duduk' | 'belum_duduk' | 'pergi'
type GuestAttendanceFilter = 'all' | 'arrived' | 'pending' | 'absent'

const GUEST_FILTER_ALL = 'all'

const LOOSE_TARGET_ID = '__loose_chairs__'

/** Seret-kartu hanya di tablet/lanskap lebar, tempat daftar tamu & meja tampil berdampingan. */
function canDragCards(): boolean {
  if (typeof window === 'undefined' || !window.matchMedia) return false
  return window.matchMedia('(min-width: 1024px), (min-width: 768px) and (orientation: landscape)').matches
}

/** Posisi meja baru: grid rapi 4 kolom di bawah meja terpasang terakhir. */
function nextTablePosition(tables: SeatTable[]): { x: number; y: number } {
  const lastRow = tables.reduce((max, t) => Math.max(max, Math.floor((t.y - 208) / 240)), -1)
  const index = (lastRow + 1) * 4 + (tables.length % 4)
  return { x: 104 + (index % 4) * 256, y: 208 + Math.floor(index / 4) * 240 }
}

export default function Tables({
  focusRequest,
  onFocusHandled,
}: {
  focusRequest?: { tableId: string | null; seq: number } | null
  onFocusHandled?: () => void
}) {
  const guests = useGuests()
  const tables = useTables()
  const chairs = useChairs()
  const rooms = useRooms()
  const categories = useCategories()
  const tiers = useTiers()
  const arrivals = useArrivals()
  const canCheckIn = useCan('checkin_guest')

  // Pencarian & filter tamu belum ada meja (kiri)
  const [guestQuery, setGuestQuery] = useState('')
  const deferredGuestQuery = useDeferredValue(guestQuery)
  const [guestCategoryTab, setGuestCategoryTab] = useState(GUEST_FILTER_ALL)
  const [guestTierFilter, setGuestTierFilter] = useState(GUEST_FILTER_ALL)
  const [guestAttendanceFilter, setGuestAttendanceFilter] = useState<GuestAttendanceFilter>('all')
  const [guestFiltersOpen, setGuestFiltersOpen] = useState(false)

  // Pencarian & filter meja (kanan)
  const [tableQuery, setTableQuery] = useState('')
  const deferredTableQuery = useDeferredValue(tableQuery)
  const [tableCapFilter, setTableCapFilter] = useState<TableCapacityFilter>('all')
  const [roomFilter, setRoomFilter] = useState<string>('all')

  const [seatedFilter, setSeatedFilter] = useState<SeatedFilter>('all')
  const [portraitSection, setPortraitSection] = useState<'meja' | 'belum'>('meja')
  const [portraitShowAll, setPortraitShowAll] = useState(false)
  const [tableFiltersOpen, setTableFiltersOpen] = useState(false)
  const [activeId, setActiveId] = useState<string | null>(null)
  const [collapsedIds, setCollapsedIds] = useState<Set<string>>(() => new Set())
  const [editing, setEditing] = useState<SeatTable | 'new' | null>(null)
  const [confirmDeleteTableId, setConfirmDeleteTableId] = useState<string | null>(null)
  const [movingGuestId, setMovingGuestId] = useState<string | null>(null)
  /**
   * Seret lewat gagang khusus. Meja tidak pernah menjadi target seret yang
   * tersentuh saat menggulir layar karena hanya gagang kecil ini yang
   * mengaktifkan mode seret (pola yang sama dipakai aplikasi kanban tablet).
   */
  const [dragging, setDragging] = useState<{ guest: Guest; x: number; y: number; targetTableId: string | null } | null>(null)
  const [inlineNotice, setInlineNotice] = useState<{
    text: string
    undo?: () => Promise<void>
  } | null>(null)

  const cardRefs = useRef<Map<string, HTMLDivElement>>(new Map())
  const portraitRailRef = useRef<HTMLDivElement>(null)

  const flashNotice = (text: string, undo?: () => Promise<void>) => {
    setInlineNotice({ text, undo })
  }

  const roomNameById = useMemo(() => new Map(rooms.map((r) => [r.id, r.name])), [rooms])
  const loads = useMemo(() => computeTableLoads(tables, guests), [tables, guests])
  const active = loads.find((l) => l.table.id === activeId)

  /** Peta kehadiran per tamu + status duduk turunan (dari dudukan kursi). */
  const arrivedByGuest = useMemo(() => {
    const map = new Map<string, number>()
    for (const a of arrivals) map.set(a.guestId, (map.get(a.guestId) ?? 0) + a.peopleArrived)
    return map
  }, [arrivals])
  const seatedByGuest = useMemo(() => {
    const map = new Map<string, SeatedState>()
    for (const g of guests) map.set(g.id, g.seatedState)
    return map
  }, [guests])

  /** Ubah status duduk seluruh kursi milik satu tamu (satu ketukan, 0ms). */
  const setGuestSeated = async (guestId: string, next: SeatedState) => {
    const res = await setGuestSeatedState(guestId, next)
    if (!res.ok) flashNotice(res.message)
  }

  const quickCheckIn = async (g: Guest) => {
    const remaining = Math.max(1, g.peopleInvited - (arrivedByGuest.get(g.id) ?? 0))
    const res = await checkIn({ guests, arrivals }, g.id, remaining)
    flashNotice(res.message)
  }

  useEffect(() => {
    if (!focusRequest) return
    const tid = focusRequest.tableId
    setActiveId(tid)
    setPortraitSection('meja')
    setPortraitShowAll(false)
    if (tid) {
      setTableQuery('')
      setTableCapFilter('all')
      setRoomFilter('all')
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

  /** Pindah tamu ke meja lain dengan satu permintaan (dipakai seret & chip). */
  const moveGuestToTable = useCallback(
    async (g: Guest, tableId: string) => {
      const res = await seatGuestAtTable({ chairs, guests, tables }, g.id, tableId)
      flashNotice(res.message)
    },
    [chairs, guests, tables],
  )

  /**
   * Seret-lepas lewat gagang. Menjaga pergerakan 1:1 dengan jari
   * (tanpa state render per frame selain posisi label yang sudah dibatasi rAF
   * oleh browser) dan hanya melepas saat di atas target yang sah:
   * kartu meja lain, atau daftar meja / Kartu Kursi Tanpa Meja.
   */
  useEffect(() => {
    if (!dragging) return
    const guest = dragging.guest
    let frame = 0
    /** Tentukan id target dari elemen di bawah pointer. */
    const resolveTarget = (x: number, y: number): string | null => {
      const el = document.elementFromPoint(x, y) as HTMLElement | null
      const card = el?.closest('[data-meja-table]') as HTMLElement | null
      if (card?.dataset.mejaTable) return card.dataset.mejaTable
      const bucket = el?.closest('[data-drop-bucket]') as HTMLElement | null
      return bucket?.dataset.dropBucket || null
    }
    const onMove = (ev: PointerEvent) => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        const targetTableId = resolveTarget(ev.clientX, ev.clientY)
        setDragging({ guest, x: ev.clientX, y: ev.clientY, targetTableId })
      })
    }
    const onUp = (ev: PointerEvent) => {
      cancelAnimationFrame(frame)
      const target = resolveTarget(ev.clientX, ev.clientY)
      setDragging(null)
      if (!target || target === guest.tableId) return
      if (target === LOOSE_TARGET_ID) {
        // Tamu yang sudah punya kursi dipindah dulu, karena kursi lama masih terisi.
        void (async () => {
          const res = await unseatGuest({ chairs, guests, tables }, guest.id)
          if (!res.ok) {
            flashNotice(res.message)
            return
          }
          await seatToLoose(guest)
        })()
        return
      }
      // Rencana diletakkan langsung: satu permintaan, tampilan berubah seketika.
      void moveGuestToTable(guest, target)
    }
    const onCancel = () => setDragging(null)
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onCancel)
    return () => {
      cancelAnimationFrame(frame)
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onCancel)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dragging?.guest.id, moveGuestToTable])

  const unassigned = useMemo(
    () => guests.filter((g) => !g.tableId && g.chairIds.length === 0),
    [guests],
  )
  const filteredUnassigned = useMemo(
    () =>
      unassigned.filter((g) => {
        if (!matchesQuery(g, deferredGuestQuery)) return false
        if (guestCategoryTab !== GUEST_FILTER_ALL && g.categoryId !== guestCategoryTab) return false
        if (guestTierFilter !== GUEST_FILTER_ALL && g.tierId !== guestTierFilter) return false
        const isAbsent = g.attendanceStatus === 'tidak_hadir'
        const arrived = isAbsent ? 0 : (arrivedByGuest.get(g.id) ?? 0)
        if (guestAttendanceFilter === 'arrived' && (isAbsent || arrived === 0)) return false
        if (guestAttendanceFilter === 'pending' && (isAbsent || arrived > 0)) return false
        if (guestAttendanceFilter === 'absent' && !isAbsent) return false
        return true
      }),
    [unassigned, deferredGuestQuery, guestCategoryTab, guestTierFilter, guestAttendanceFilter, arrivedByGuest],
  )
  const unassignedPeople = useMemo(
    () => unassigned.reduce((s, g) => s + g.peopleInvited, 0),
    [unassigned],
  )

  const chairById = useMemo(() => new Map(chairs.map((c) => [c.id, c])), [chairs])

  // Kelompok pintar: Kursi Mandiri / Tanpa Meja (terpisah dari Meja)
  const looseSummary = useMemo(() => {
    const allLooseChairs = chairs.filter((c) => !c.tableId)
    const scopedLooseChairs =
      roomFilter === 'all'
        ? allLooseChairs
        : allLooseChairs.filter((c) => (c.roomId || DEFAULT_ROOM_ID) === roomFilter)

    const freeLooseChairs = scopedLooseChairs
      .filter((c) => getChairFreeSlotCount(c) > 0)
      .sort((a, b) => a.label.localeCompare(b.label, 'id', { numeric: true }))

    let totalSeats = 0
    let freeSeats = 0
    for (const c of scopedLooseChairs) {
      const w = Math.max(1, c.seatCount || 1)
      totalSeats += w
      freeSeats += getChairFreeSlotCount(c)
    }
    const occupiedSeats = totalSeats - freeSeats

    const looseChairIdsByGuest = new Map<string, string[]>()
    for (const c of allLooseChairs) {
      const seen = new Set<string>()
      for (const s of getChairSlots(c)) {
        if (!s.guestId || seen.has(s.guestId)) continue
        seen.add(s.guestId)
        const list = looseChairIdsByGuest.get(s.guestId)
        if (list) list.push(c.id)
        else looseChairIdsByGuest.set(s.guestId, [c.id])
      }
    }

    const entries: {
      guest: Guest
      chairs: typeof allLooseChairs
      chairSummary: string
      roomLabels: string[]
    }[] = []

    for (const g of guests) {
      if (g.tableId) continue
      const fromGuest = g.chairIds.map((id) => chairById.get(id)).filter((c): c is NonNullable<typeof c> => Boolean(c && !c.tableId))
      const fromChairs = (looseChairIdsByGuest.get(g.id) ?? [])
        .map((id) => chairById.get(id))
        .filter((c): c is NonNullable<typeof c> => Boolean(c))
      const mergedMap = new Map<string, (typeof allLooseChairs)[number]>()
      for (const c of [...fromGuest, ...fromChairs]) mergedMap.set(c.id, c)
      const myChairs = Array.from(mergedMap.values()).sort((a, b) =>
        a.label.localeCompare(b.label, 'id', { numeric: true }),
      )
      if (myChairs.length === 0) continue

      if (
        roomFilter !== 'all' &&
        !myChairs.some((c) => (c.roomId || DEFAULT_ROOM_ID) === roomFilter)
      ) {
        continue
      }

      const roomSet = new Set(myChairs.map((c) => roomNameById.get(c.roomId || DEFAULT_ROOM_ID) ?? ''))
      const roomLabels = Array.from(roomSet).filter(Boolean)
      const chairSummary = myChairs
        .map((c) => (c.kind === 'sofa' || (c.seatCount ?? 1) >= 2 ? `${c.label} (${c.seatCount}D)` : c.label))
        .join(', ')

      entries.push({ guest: g, chairs: myChairs, chairSummary, roomLabels })
    }

    entries.sort((a, b) => a.guest.name.localeCompare(b.guest.name, 'id'))

    const q = deferredTableQuery.trim()
    const visibleEntries = q
      ? entries.filter(
          (e) =>
            matchesQuery(e.guest, q, `${e.chairSummary} ${e.roomLabels.join(' ')} kursi tanpa meja`),
        )
      : entries

    const hasAnyLoose = scopedLooseChairs.length > 0 || entries.length > 0
    let matchesCap = true
    if (tableCapFilter === 'available') matchesCap = freeSeats > 0
    else if (tableCapFilter === 'full_or_over') matchesCap = totalSeats > 0 && freeSeats === 0
    else if (tableCapFilter === 'empty') matchesCap = scopedLooseChairs.length > 0 && entries.length === 0

    const groupMetaMatches = q
      ? matchesQuery({ title: null, name: 'Kursi Tanpa Meja', category: 'Kursi', note: 'kursi saja mandiri sofa' }, q) ||
        freeLooseChairs.some((c) => matchesQuery({ title: null, name: c.label, category: 'Kursi', note: '' }, q))
      : true

    const showCard = hasAnyLoose && matchesCap && (!q || visibleEntries.length > 0 || groupMetaMatches)

    return {
      showCard,
      scopedLooseChairs,
      freeLooseChairs,
      entries,
      visibleEntries,
      totalSeats,
      occupiedSeats,
      freeSeats,
      totalPeopleSeated: entries.reduce((s, e) => s + e.guest.peopleInvited, 0),
    }
  }, [chairs, guests, chairById, roomFilter, roomNameById, deferredTableQuery, tableCapFilter])

  const isLooseActive = activeId === LOOSE_TARGET_ID

  // Filter & Pencarian Meja (mencari nama meja, ruangan, maupun nama tamu yang duduk di meja tsb!)
  /** Filter status duduk per tamu; meja tetap tampil bila masih punya tamu yang cocok. */
  const guestMatchesSeated = (g: Guest) => {
    if (seatedFilter === 'all') return true
    // Red (tidak hadir) tidak pernah dianggap "pergi" — ia sinyalnya sendiri.
    if (g.attendanceStatus === 'tidak_hadir') return false
    const st = seatedByGuest.get(g.id) ?? 'untracked'
    if (seatedFilter === 'sudah_duduk') return st === 'duduk'
    if (seatedFilter === 'belum_duduk') return st !== 'duduk' && st !== 'sedang_pergi'
    return st === 'sedang_pergi'
  }

  const filteredLoads = useMemo(() => {
    const q = deferredTableQuery.trim()
    return loads
      .filter((l) => {
        const rId = l.table.roomId || DEFAULT_ROOM_ID
        if (roomFilter !== 'all' && rId !== roomFilter) return false

        if (tableCapFilter === 'available' && l.remaining <= 0) return false
        if (tableCapFilter === 'full_or_over' && l.remaining > 0) return false
        if (tableCapFilter === 'empty' && l.people > 0) return false

        if (seatedFilter !== 'all' && !l.guests.some(guestMatchesSeated)) return false

        if (!q) return true
        const rName = roomNameById.get(rId) ?? ''
        const tableMatches = matchesQuery({ title: null, name: l.table.name, category: 'Meja', note: rName }, q)
        if (tableMatches) return true
        return l.guests.some((g) => matchesQuery(g, q))
      })
      .map((l) => ({
        ...l,
        // Saat filter duduk aktif, hanya tampilkan tamu yang cocok agar meja
        // tetap rapi dan tidak menyisakan baris yang mengaburkan fokus.
        visibleGuests: seatedFilter === 'all' ? l.guests : l.guests.filter(guestMatchesSeated),
      }))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loads, deferredTableQuery, roomFilter, tableCapFilter, roomNameById, seatedFilter, seatedByGuest])

  /**
   * Potret: tanpa pilih-otomatis. Kartu hanya tampil setelah pengguna memilih
   * meja di rail, agar tidak ada highlight yang muncul sendiri.
   */
  const portraitSelectedId = useMemo(() => {
    if (!activeId) return null
    if (activeId === LOOSE_TARGET_ID && looseSummary.showCard) return LOOSE_TARGET_ID
    if (filteredLoads.some((l) => l.table.id === activeId)) return activeId
    return null
  }, [activeId, filteredLoads, looseSummary.showCard])

  const portraitSelectedTable = useMemo(
    () => filteredLoads.find((l) => l.table.id === portraitSelectedId) ?? null,
    [filteredLoads, portraitSelectedId],
  )

  const allCollapsed = useMemo(() => {
    const ids = [
      ...(looseSummary.showCard ? [LOOSE_TARGET_ID] : []),
      ...filteredLoads.map((l) => l.table.id),
    ]
    if (ids.length === 0) return false
    const candidates = ids.length > 1 && activeId ? ids.filter((id) => id !== activeId) : ids
    return candidates.every((id) => collapsedIds.has(id))
  }, [looseSummary.showCard, filteredLoads, collapsedIds, activeId])

  const toggleAllCollapsed = () => {
    if (allCollapsed) {
      setCollapsedIds(new Set())
    } else {
      const next = new Set([LOOSE_TARGET_ID, ...loads.map((l) => l.table.id)])
      if (activeId && loads.length + (looseSummary.showCard ? 1 : 0) > 1) next.delete(activeId)
      setCollapsedIds(next)
    }
  }

  const selectTable = (tableId: string) => {
    if (activeId === tableId) {
      setActiveId(null)
    } else {
      setActiveId(tableId)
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
    const res = await seatGuestAtTable({ chairs, guests, tables }, g.id, tableId)
    if (!res.ok) {
      flashNotice(res.message)
      return
    }
    const over = l.people + g.peopleInvited - l.table.capacity
    flashNotice(over > 0 ? `${res.message} (kelebihan +${over} kursi)` : res.message)
  }

  const seatToLoose = async (g: Guest) => {
    if (looseSummary.freeLooseChairs.length === 0) {
      flashNotice('Semua kursi tanpa meja penuh — tambah kursi di Denah atau lepas tamu lain')
      return
    }
    const res = await seatGuestAtLooseChairs(
      { chairs, guests, tables },
      g.id,
      roomFilter === 'all' ? null : roomFilter,
    )
    if (!res.ok) flashNotice(res.message)
    else flashNotice(res.message)
  }

  const guestTierFilterOptions = useMemo(
    () => [{ value: GUEST_FILTER_ALL, label: 'Tipe' }, ...tiers.map((t) => ({ value: t.id, label: t.name }))],
    [tiers],
  )
  const guestCategoryFilterOptions = useMemo(
    () => [{ value: GUEST_FILTER_ALL, label: 'Kategori' }, ...categories.map((c) => ({ value: c.id, label: c.name }))],
    [categories],
  )
  const guestAttendanceFilterOptions = useMemo(
    () =>
      [
        { value: 'all' as const, label: 'Kehadiran' },
        { value: 'arrived' as const, label: 'Hadir' },
        { value: 'pending' as const, label: 'Belum Hadir' },
        { value: 'absent' as const, label: 'Tidak Hadir' },
      ] satisfies { value: GuestAttendanceFilter; label: string }[],
    [],
  )
  const activeGuestFilterCount = useMemo(() => {
    let n = 0
    if (guestCategoryTab !== GUEST_FILTER_ALL) n++
    if (guestTierFilter !== GUEST_FILTER_ALL) n++
    if (guestAttendanceFilter !== 'all') n++
    return n
  }, [guestCategoryTab, guestTierFilter, guestAttendanceFilter])

  const tableCapOptions: SelectOption<TableCapacityFilter>[] = [
    { value: 'all', label: 'Meja' },
    { value: 'available', label: 'Masih Ada Sisa Kursi' },
    { value: 'full_or_over', label: 'Penuh / Kelebihan' },
    { value: 'empty', label: 'Meja Kosong (0 Tamu)' },
  ]

  const roomOptions: SelectOption<string>[] = useMemo(
    () => [
      { value: 'all', label: `Ruangan (${rooms.length})` },
      ...rooms.map((r) => ({ value: r.id, label: r.name })),
    ],
    [rooms],
  )

  const seatedFilterOptions: SelectOption<SeatedFilter>[] = useMemo(
    () => [
      { value: 'all', label: 'Kedudukan' },
      { value: 'sudah_duduk', label: 'Sudah Duduk' },
      { value: 'belum_duduk', label: 'Belum Duduk' },
      { value: 'pergi', label: 'Sedang Pergi' },
    ],
    [],
  )

  const activeTableFilterCount = useMemo(() => {
    let n = 0
    if (tableCapFilter !== 'all') n++
    if (roomFilter !== 'all') n++
    if (seatedFilter !== 'all') n++
    return n
  }, [tableCapFilter, roomFilter, seatedFilter])

  return (
    <div
      className={`flex h-full min-h-0 flex-col gap-2.5 overflow-hidden md:landscape:grid md:landscape:grid-cols-[minmax(0,0.9fr)_minmax(0,1.18fr)] md:landscape:gap-4 lg:grid lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.18fr)] lg:gap-4`}
    >
      {/* Navigasi Potret: pisahkan Daftar Meja & Kursi vs Belum Dapat Kursi tanpa gulir panjang */}
      <div
        className="grid shrink-0 grid-cols-2 gap-1.5 rounded-2xl border border-line bg-surface p-1 shadow-soft md:landscape:hidden lg:hidden"
        role="tablist"
        aria-label="Navigasi tampilan meja"
      >
        <button
          type="button"
          role="tab"
          aria-selected={portraitSection === 'meja'}
          onClick={() => setPortraitSection('meja')}
          className={`flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl px-3 text-xs font-bold transition-colors ${
            portraitSection === 'meja' ? 'bg-primary-solid text-white' : 'text-mute hover:text-ink'
          }`}
        >
          <span className="truncate">Daftar Meja & Kursi</span>
          <span
            className={`shrink-0 rounded-full px-1.5 py-0.5 text-[11px] tabular-nums ${
              portraitSection === 'meja' ? 'bg-white/20 text-white' : 'bg-subtle text-ink'
            }`}
          >
            {filteredLoads.length}
          </span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={portraitSection === 'belum'}
          onClick={() => setPortraitSection('belum')}
          className={`flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl px-3 text-xs font-bold transition-colors ${
            portraitSection === 'belum' ? 'bg-primary-solid text-white' : 'text-mute hover:text-ink'
          }`}
        >
          <span className="truncate">Belum Dapat Kursi</span>
          <span
            className={`shrink-0 rounded-full px-1.5 py-0.5 text-[11px] tabular-nums ${
              portraitSection === 'belum' ? 'bg-white/20 text-white' : 'bg-subtle text-ink'
            }`}
          >
            {unassigned.length}
          </span>
        </button>
      </div>

      {/* Kiri: Tamu belum dapat kursi */}
      <section
        className={`card min-w-0 flex-col gap-3 p-4 md:landscape:flex md:landscape:min-h-0 lg:flex lg:min-h-0 ${
          portraitSection === 'belum' ? 'flex min-h-0 flex-1' : 'hidden'
        }`}
        aria-label="Tamu belum dapat kursi"
      >
        <div className="flex items-baseline justify-between gap-2">
          <div>
            <h2 className="font-display text-2xl font-semibold text-ink">Belum Dapat Kursi</h2>
            <p className="text-sm font-medium text-mute tabular-nums">
              {unassigned.length} undangan · {unassignedPeople} orang
            </p>
          </div>
          {(active || isLooseActive) && (
            <button
              type="button"
              onClick={() => setPortraitSection('meja')}
              className="btn-soft !min-h-[38px] shrink-0 !px-3 text-xs md:landscape:hidden lg:hidden"
            >
              Lihat Kursi
            </button>
          )}
        </div>

        {(active || isLooseActive) && (
          <div className="flex items-center justify-between gap-2 rounded-xl border border-primary-solid/50 bg-primary-bg px-3 py-2 text-xs font-semibold text-primary-text md:landscape:hidden lg:hidden">
            <span className="min-w-0 truncate">
              Ketuk tamu untuk masuk ke{' '}
              <strong className="font-bold">
                {isLooseActive ? 'Kursi Tanpa Meja' : active?.table.name}
              </strong>
            </span>
            <button
              type="button"
              onClick={() => setActiveId(null)}
              className="shrink-0 rounded-lg bg-surface px-2 py-1 text-[11px] font-bold text-ink"
            >
              Batal
            </button>
          </div>
        )}

        <div className="space-y-2">
          <div className="flex items-center gap-2 md:landscape:hidden lg:hidden">
            <SearchBar
              compact
              className="min-w-0 flex-1"
              value={guestQuery}
              onChange={setGuestQuery}
              placeholder="Cari tamu belum duduk…"
            />
            <button
              type="button"
              onClick={() => setGuestFiltersOpen((o) => !o)}
              aria-expanded={guestFiltersOpen}
              aria-label="Filter tamu"
              className={`btn-soft relative !min-h-[42px] shrink-0 !px-3 text-xs font-bold ${
                activeGuestFilterCount > 0 ? '!border-primary-solid/45 !bg-primary-bg/50 !text-primary-text' : ''
              }`}
            >
              <ListFilter size={16} aria-hidden /> Filter
              {activeGuestFilterCount > 0 && (
                <span className="absolute -right-1 -top-1 flex h-5 min-w-[1.25rem] items-center justify-center rounded-full bg-primary-text px-1 text-[10px] font-bold tabular-nums text-white">
                  {activeGuestFilterCount}
                </span>
              )}
            </button>
          </div>
          {guestFiltersOpen && (
            <div className="flex flex-wrap items-center gap-2 md:landscape:hidden lg:hidden">
              <SelectDropdown
                value={guestTierFilter}
                onChange={setGuestTierFilter}
                ariaLabel="Filter tipe tamu"
                compact
                className="min-w-[8.5rem] flex-1"
                options={guestTierFilterOptions}
              />
              <SelectDropdown
                value={guestCategoryTab}
                onChange={setGuestCategoryTab}
                ariaLabel="Filter kategori tamu"
                compact
                className="min-w-[8.5rem] flex-1"
                options={guestCategoryFilterOptions}
              />
              <SelectDropdown<GuestAttendanceFilter>
                value={guestAttendanceFilter}
                onChange={setGuestAttendanceFilter}
                ariaLabel="Filter kehadiran"
                compact
                className="min-w-[8.5rem] flex-1"
                options={guestAttendanceFilterOptions}
              />
            </div>
          )}
          <div className="hidden items-center gap-2 md:landscape:flex lg:flex">
            <SearchBar
              compact
              className="min-w-0 flex-1"
              value={guestQuery}
              onChange={setGuestQuery}
              placeholder="Cari tamu belum duduk…"
            />
            <SelectDropdown
              value={guestTierFilter}
              onChange={setGuestTierFilter}
              ariaLabel="Filter tipe tamu"
              compact
              className="w-[9rem] shrink-0"
              options={guestTierFilterOptions}
            />
            <SelectDropdown
              value={guestCategoryTab}
              onChange={setGuestCategoryTab}
              ariaLabel="Filter kategori tamu"
              compact
              className="w-[9.5rem] shrink-0"
              options={guestCategoryFilterOptions}
            />
            <SelectDropdown<GuestAttendanceFilter>
              value={guestAttendanceFilter}
              onChange={setGuestAttendanceFilter}
              ariaLabel="Filter kehadiran"
              compact
              className="w-[9rem] shrink-0"
              options={guestAttendanceFilterOptions}
            />
          </div>
        </div>

        <div className="min-h-0 flex-1 space-y-2 overflow-y-auto overflow-x-hidden pr-0.5 pb-1 [overscroll-behavior:contain]">
          {filteredUnassigned.map((g) => (
            <button
              key={g.id}
              type="button"
              onClick={() =>
                isLooseActive
                  ? void seatToLoose(g)
                  : active
                    ? void seat(g, active.table.id)
                    : flashNotice('Pilih meja atau Kursi Tanpa Meja di kanan dahulu, lalu ketuk tamu')
              }
              className="cv-row flex min-h-[66px] w-full select-none items-center gap-3 rounded-2xl border border-line bg-surface px-4 py-2.5 text-left transition-colors hover:border-primary-solid/60 hover:bg-subtle active:scale-[0.99]"
            >
              <div className="flex min-w-0 flex-1 items-center gap-2">
                <span
                  role="button"
                  tabIndex={0}
                  aria-label={`Seret ${fullName(g)} ke meja`}
                  title="Seret ke meja"
                  onPointerDown={(e) => {
                    if (!canDragCards()) return
                    e.preventDefault()
                    e.stopPropagation()
                    setDragging({ guest: g, x: e.clientX, y: e.clientY, targetTableId: null })
                  }}
                  className="hidden h-7 w-5 shrink-0 cursor-grab items-center justify-center text-mute hover:text-ink active:cursor-grabbing md:landscape:flex lg:flex [touch-action:none]"
                >
                  <GripVertical size={15} aria-hidden />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-base font-bold text-ink xl:text-lg">{fullName(g)}</p>
                  <div className="mt-1 flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1">
                    <TierBadge name={g.tier} color={g.tierColor} priority={g.tierIsPriority} />
                    <CategoryBadge
                      name={g.category}
                      color={g.categoryColor}
                      vip={Boolean(g.category && g.isVip && !g.tierIsPriority)}
                    />
                    {g.isWalkIn && <MetaText className="font-medium text-mute/80">Walk-in</MetaText>}
                  </div>
                </div>
                <span className="flex shrink-0 flex-col items-end justify-center gap-1">
                  <AttendanceBadge
                    status={g.attendanceStatus}
                    arrived={arrivedByGuest.get(g.id) ?? 0}
                    invited={g.peopleInvited}
                    compact
                  />
                  <PaxCountBadge arrived={arrivedByGuest.get(g.id) ?? 0} invited={g.peopleInvited} />
                </span>
              </div>
              {(active || isLooseActive) && <Plus size={20} className="shrink-0 text-primary-text" aria-hidden />}
            </button>
          ))}
          {filteredUnassigned.length === 0 && (
            <EmptyState
              title={
                unassigned.length
                  ? 'Tidak ada tamu yang cocok'
                  : guests.length
                    ? 'Semua tamu sudah punya kursi'
                    : 'Belum ada tamu'
              }
              hint={
                unassigned.length || !guests.length
                  ? undefined
                  : 'Atur ulang lewat tombol Pindah atau Lepas pada kartu di kanan.'
              }
            />
          )}
        </div>
      </section>

      {/* Kanan: Pencarian & Daftar Meja */}
      <section
        className={`min-w-0 flex-col gap-2.5 md:landscape:flex md:landscape:min-h-0 md:landscape:gap-3 lg:flex lg:min-h-0 lg:gap-3 ${
          portraitSection === 'meja' ? 'flex min-h-0 flex-1' : 'hidden'
        }`}
        aria-label="Daftar meja"
      >
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 flex-wrap items-baseline gap-2.5">
            <h2 className="font-display text-xl font-semibold text-ink sm:text-2xl">
              Daftar Meja{' '}
              {tables.length > 0 && (
                <span className="text-sm font-normal text-mute tabular-nums sm:text-base">
                  ({filteredLoads.length}
                  {filteredLoads.length !== tables.length ? ` dari ${tables.length}` : ''})
                </span>
              )}
            </h2>
            {inlineNotice && (
              <span className="inline-flex items-center gap-2 rounded-full bg-primary-bg px-3 py-1 text-xs font-bold text-primary-text">
                {inlineNotice.text}
                {inlineNotice.undo && (
                  <button
                    type="button"
                    onClick={async () => {
                      const fn = inlineNotice.undo
                      setInlineNotice(null)
                      await fn?.()
                    }}
                    className="underline underline-offset-2"
                  >
                    Batalkan
                  </button>
                )}
              </span>
            )}
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-2">
            {(tables.length > 0 || looseSummary.showCard) && (
              <button
                type="button"
                className={`btn-soft !min-h-[42px] !px-3.5 text-sm ${
                  portraitShowAll ? '' : 'hidden md:landscape:inline-flex lg:inline-flex'
                }`}
                onClick={toggleAllCollapsed}
              >
                {allCollapsed ? (
                  <>
                    <ChevronsUpDown size={17} aria-hidden /> Buka Semua
                  </>
                ) : (
                  <>
                    <ChevronsDownUp size={17} aria-hidden /> Ringkas Semua
                  </>
                )}
              </button>
            )}

            <button
              type="button"
              className="btn-primary !min-h-[42px] !px-4 text-sm"
              onClick={() => setEditing('new')}
            >
              <Plus size={18} aria-hidden /> Tambah Meja
            </button>
          </div>
        </div>

        {/* Bilah Pencarian & Penyaring */}
        <div className="card shrink-0 space-y-2 p-2.5 md:landscape:space-y-2.5 md:landscape:p-3 lg:space-y-2.5 lg:p-3">
          <div className="flex items-center gap-2 md:landscape:hidden lg:hidden">
            <SearchBar
              compact
              className="min-w-0 flex-1"
              value={tableQuery}
              onChange={setTableQuery}
              placeholder="Cari meja, area, atau nama tamu…"
            />
            <button
              type="button"
              aria-expanded={tableFiltersOpen}
              onClick={() => setTableFiltersOpen((v) => !v)}
              aria-label="Filter meja"
              className={`btn-soft relative !min-h-[42px] shrink-0 !px-3 text-xs font-bold ${
                activeTableFilterCount > 0 ? '!border-primary-solid/45 !bg-primary-bg/50 !text-primary-text' : ''
              }`}
            >
              <ListFilter size={16} aria-hidden /> Filter
              {activeTableFilterCount > 0 && (
                <span className="absolute -right-1 -top-1 flex h-5 min-w-[1.25rem] items-center justify-center rounded-full bg-primary-text px-1 text-[10px] font-bold tabular-nums text-white">
                  {activeTableFilterCount}
                </span>
              )}
            </button>
          </div>
          {tableFiltersOpen && (
            <div className="flex flex-wrap items-center gap-2 md:landscape:hidden lg:hidden">
              <SelectDropdown<TableCapacityFilter>
                value={tableCapFilter}
                onChange={setTableCapFilter}
                options={tableCapOptions}
                ariaLabel="Filter kapasitas meja"
                compact
                className="min-w-[8.5rem] flex-1"
              />
              {rooms.length > 1 && (
                <SelectDropdown
                  value={roomFilter}
                  onChange={setRoomFilter}
                  options={roomOptions}
                  ariaLabel="Filter lantai atau ruangan meja"
                  leadingIcon={<Layers size={15} />}
                  compact
                  className="min-w-[8.5rem] flex-1"
                />
              )}
              <SelectDropdown<SeatedFilter>
                value={seatedFilter}
                onChange={setSeatedFilter}
                options={seatedFilterOptions}
                ariaLabel="Filter kedudukan tamu"
                compact
                className="min-w-[8.5rem] flex-1"
              />
            </div>
          )}
          <div className="hidden items-center gap-2 md:landscape:flex lg:flex">
            <SearchBar
              compact
              className="min-w-0 flex-1"
              value={tableQuery}
              onChange={setTableQuery}
              placeholder="Cari meja, area, atau nama tamu…"
            />
            <SelectDropdown<TableCapacityFilter>
              value={tableCapFilter}
              onChange={setTableCapFilter}
              options={tableCapOptions}
              ariaLabel="Filter kapasitas meja"
              compact
              className="w-[9rem] shrink-0"
            />
            {rooms.length > 1 && (
              <SelectDropdown
                value={roomFilter}
                onChange={setRoomFilter}
                options={roomOptions}
                ariaLabel="Filter lantai atau ruangan meja"
                leadingIcon={<Layers size={15} />}
                compact
                className="w-[10rem] shrink-0"
              />
            )}
            <SelectDropdown<SeatedFilter>
              value={seatedFilter}
              onChange={setSeatedFilter}
              options={seatedFilterOptions}
              ariaLabel="Filter kedudukan tamu"
              compact
              className="w-[9.5rem] shrink-0"
            />
          </div>
        </div>

        {/* Potret: Pemilih Daftar Meja horizontal cepat + judul Daftar Kursi */}
        {(filteredLoads.length > 0 || looseSummary.showCard) && (
          <div className="shrink-0 space-y-1.5 md:landscape:hidden lg:hidden">
            <div className="flex items-center justify-between gap-2 px-0.5">
              <span className="text-[11px] font-extrabold uppercase tracking-wide text-mute">
                Pilih Meja
              </span>
              <span className="min-w-0 truncate text-xs font-semibold text-primary-text tabular-nums">
                {portraitShowAll
                  ? `Daftar Kursi · Semua (${filteredLoads.length})`
                  : portraitSelectedTable
                    ? `Daftar Kursi · ${portraitSelectedTable.table.name}`
                    : looseSummary.showCard && portraitSelectedId === LOOSE_TARGET_ID
                      ? 'Daftar Kursi · Kursi Tanpa Meja'
                      : ''}
              </span>
            </div>
            <div
              ref={portraitRailRef}
              className="flex w-full min-w-0 max-w-full snap-x snap-mandatory gap-2 overflow-x-auto scroll-pl-1 px-1 pb-1.5 pt-1 [overscroll-behavior-x:contain] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
              role="tablist"
              aria-label="Pemilih cepat daftar meja"
            >
              {filteredLoads.length > 1 && (
                <button
                  type="button"
                  role="tab"
                  aria-selected={portraitShowAll}
                  aria-label={`Tampilkan daftar kursi semua meja (${filteredLoads.length})`}
                  onClick={() => {
                    setPortraitShowAll(true)
                    portraitRailRef.current?.scrollTo({ left: 0, behavior: 'smooth' })
                  }}
                  className={`inline-flex min-h-[48px] shrink-0 snap-start items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-bold transition-colors ${
                    portraitShowAll
                      ? 'border-primary-solid bg-primary-solid text-white ring-2 ring-primary-solid'
                      : 'border-line bg-surface text-ink hover:bg-subtle'
                  }`}
                >
                  <span className="whitespace-nowrap">Semua ({filteredLoads.length})</span>
                </button>
              )}
              {looseSummary.showCard && (
                <button
                  type="button"
                  role="tab"
                  aria-selected={!portraitShowAll && portraitSelectedId === LOOSE_TARGET_ID}
                  onClick={() => {
                    setPortraitShowAll(false)
                    setActiveId(LOOSE_TARGET_ID)
                    setCollapsedIds((prev) => {
                      if (!prev.has(LOOSE_TARGET_ID)) return prev
                      const next = new Set(prev)
                      next.delete(LOOSE_TARGET_ID)
                      return next
                    })
                  }}
                  className={`inline-flex min-h-[48px] shrink-0 snap-start items-center gap-2 rounded-xl border px-3 py-1.5 text-left text-xs font-bold transition-colors ${
                    !portraitShowAll && portraitSelectedId === LOOSE_TARGET_ID
                      ? 'border-primary-solid bg-primary-bg text-primary-text ring-2 ring-primary-solid'
                      : 'border-dashed border-primary-solid/50 bg-surface text-ink hover:bg-subtle'
                  }`}
                >
                  <Armchair size={15} className="shrink-0 text-primary-text" aria-hidden />
                  <span className="max-w-[9rem] truncate">Kursi Tanpa Meja</span>
                  <span className="rounded-full bg-canvas px-1.5 py-0.5 text-[10px] font-extrabold tabular-nums text-mute">
                    {looseSummary.occupiedSeats}/{looseSummary.totalSeats}
                  </span>
                </button>
              )}
              {filteredLoads.map((l) => {
                const selectedPortrait = !portraitShowAll && portraitSelectedId === l.table.id
                return (
                  <button
                    key={l.table.id}
                    type="button"
                    role="tab"
                    aria-selected={selectedPortrait}
                    onClick={() => {
                      setPortraitShowAll(false)
                      setActiveId(l.table.id)
                      setCollapsedIds((prev) => {
                        if (!prev.has(l.table.id)) return prev
                        const next = new Set(prev)
                        next.delete(l.table.id)
                        return next
                      })
                    }}
                    className={`inline-flex min-h-[48px] shrink-0 snap-start items-center gap-2 rounded-xl border px-3 py-1.5 text-left text-xs font-bold transition-colors ${
                      selectedPortrait
                        ? 'border-primary-solid bg-primary-bg text-primary-text ring-2 ring-primary-solid'
                        : 'border-line bg-surface text-ink hover:bg-subtle'
                    }`}
                  >
                    <span className="max-w-[9.5rem] truncate">{l.table.name}</span>
                    <span
                      className={`rounded-full px-1.5 py-0.5 text-[10px] font-extrabold tabular-nums ${
                        l.remaining < 0
                          ? 'bg-warn-bg text-warn-text'
                          : selectedPortrait
                            ? 'bg-surface text-primary-text'
                            : 'bg-subtle text-mute'
                      }`}
                    >
                      {l.people}/{l.table.capacity}
                    </span>
                  </button>
                )
              })}
            </div>
          </div>
        )}

        {/* Dialog Modal Tambah / Ubah Meja (dengan pilihan Kursi Biasa / Kursi Panjang) */}
        {editing !== null && (
          <TableFormModal
            key={editing === 'new' ? 'new' : editing.id}
            table={editing === 'new' ? undefined : editing}
            rooms={rooms}
            defaultRoomId={roomFilter !== 'all' ? roomFilter : (rooms[0]?.id ?? DEFAULT_ROOM_ID)}
            onClose={() => setEditing(null)}
            onSaved={(msg) => {
              setEditing(null)
              flashNotice(msg)
            }}
          />
        )}

        {/* Mode Pilih: di potret tampil sebagai bar melayang di bawah (tidak mendorong kartu). */}
        <div className="pointer-events-none fixed inset-x-3 bottom-[calc(5.75rem+env(safe-area-inset-bottom))] z-40 md:landscape:hidden lg:hidden">
          <div className="pointer-events-auto">
            {isLooseActive ? (
              <div
                className="flex min-h-[56px] items-center gap-2 rounded-2xl border-2 border-primary-solid bg-primary-bg px-3.5 py-2 text-primary-text shadow-soft"
                role="status"
              >
                <Armchair size={20} className="shrink-0" aria-hidden />
                <p className="min-w-0 flex-1 text-xs font-semibold">
                  Mode Pilih: <span className="font-bold">Kursi Tanpa Meja</span>
                  <span className="ml-1 font-normal tabular-nums">(sisa {looseSummary.freeSeats} dudukan kosong)</span>
                </p>
                <button
                  type="button"
                  className="btn-primary !min-h-[38px] shrink-0 !px-3 text-xs"
                  onClick={() => setPortraitSection('belum')}
                >
                  Pilih Tamu
                </button>
                <button
                  type="button"
                  className="btn-soft !min-h-[38px] shrink-0 !px-3 text-xs"
                  onClick={() => setActiveId(null)}
                >
                  <X size={15} aria-hidden /> Selesai
                </button>
              </div>
            ) : active ? (
              <div
                className="flex min-h-[56px] items-center gap-2 rounded-2xl border-2 border-primary-solid bg-primary-bg px-3.5 py-2 text-primary-text shadow-soft"
                role="status"
              >
                <CheckCircle2 size={20} className="shrink-0" aria-hidden />
                <p className="min-w-0 flex-1 text-xs font-semibold">
                  Mode Pilih: <span className="font-bold">{active.table.name}</span>
                  <span className="ml-1 font-normal tabular-nums">(sisa {Math.max(0, active.remaining)} kursi)</span>
                </p>
                <button
                  type="button"
                  className="btn-primary !min-h-[38px] shrink-0 !px-3 text-xs"
                  onClick={() => setPortraitSection('belum')}
                >
                  Pilih Tamu
                </button>
                <button
                  type="button"
                  className="btn-soft !min-h-[38px] shrink-0 !px-3 text-xs"
                  onClick={() => setActiveId(null)}
                >
                  <X size={15} aria-hidden /> Selesai
                </button>
              </div>
            ) : null}
          </div>
        </div>

        {/* Lanskap/lebar: status tetap sebaris agar ruang daftar tidak bergeser. */}
        <div className="hidden md:landscape:block lg:block">
          {isLooseActive ? (
            <div
              className="flex min-h-[56px] shrink-0 items-center gap-3 rounded-2xl border-2 border-primary-solid bg-primary-bg px-4 py-2.5 text-primary-text"
              role="status"
            >
              <Armchair size={20} className="shrink-0" aria-hidden />
              <p className="min-w-0 flex-1 text-sm font-semibold">
                Mode Pilih: <span className="font-bold">Kursi Tanpa Meja</span>
                <span className="ml-1 font-normal tabular-nums">(sisa {looseSummary.freeSeats} dudukan kosong)</span>
              </p>
              <button
                type="button"
                className="btn-soft !min-h-[38px] shrink-0 !px-3 text-xs"
                onClick={() => setActiveId(null)}
              >
                <X size={15} aria-hidden /> Selesai
              </button>
            </div>
          ) : active ? (
            <div
              className="flex min-h-[56px] shrink-0 items-center gap-3 rounded-2xl border-2 border-primary-solid bg-primary-bg px-4 py-2.5 text-primary-text"
              role="status"
            >
              <CheckCircle2 size={20} className="shrink-0" aria-hidden />
              <p className="min-w-0 flex-1 text-sm font-semibold">
                Mode Pilih: <span className="font-bold">{active.table.name}</span>
                <span className="ml-1 font-normal tabular-nums">(sisa {Math.max(0, active.remaining)} kursi)</span>
              </p>
              <button
                type="button"
                className="btn-soft !min-h-[38px] shrink-0 !px-3 text-xs"
                onClick={() => setActiveId(null)}
              >
                <X size={15} aria-hidden /> Selesai
              </button>
            </div>
          ) : (
            (tables.length > 0 || looseSummary.showCard) &&
            !editing && (
              <p className="flex min-h-[56px] items-center rounded-2xl border-2 border-transparent bg-subtle px-4 py-2.5 text-xs font-medium text-mute">
                Ketuk kartu meja atau Kursi Tanpa Meja untuk mengaktifkan penempatan 1-ketukan dari daftar tamu di sebelah kiri.
              </p>
            )
          )}
        </div>

        {/* Daftar Kelompok Kursi Tanpa Meja + Kartu Meja / Daftar Kursi */}
        <div
          data-drop-bucket="table-list"
          className={`min-h-0 flex-1 space-y-3 overflow-y-auto overflow-x-hidden px-0.5 pb-24 pt-0.5 [overscroll-behavior:contain] md:landscape:pb-2 lg:pb-2 ${
            dragging?.targetTableId === 'table-list' ? 'rounded-2xl ring-2 ring-primary-solid/40' : ''
          }`}
        >
          {looseSummary.showCard && (() => {
            const isCollapsed = collapsedIds.has(LOOSE_TARGET_ID) && !tableQuery.trim()
            const hiddenInPortrait = !portraitShowAll && portraitSelectedId !== LOOSE_TARGET_ID
            const isLooseTarget = dragging?.targetTableId === LOOSE_TARGET_ID
            const loosePct =
              looseSummary.totalSeats > 0
                ? Math.min(1, looseSummary.occupiedSeats / looseSummary.totalSeats)
                : 0
            return (
              <div
                data-drop-bucket={LOOSE_TARGET_ID}
                className={`overflow-hidden rounded-2xl border-2 border-dashed transition-colors ${
                  hiddenInPortrait ? 'hidden md:landscape:block lg:block' : ''
                } ${
                  isLooseTarget
                    ? 'border-primary-solid bg-primary-bg/35 ring-2 ring-primary-solid'
                    : isLooseActive
                      ? 'border-primary-solid bg-primary-bg/20 ring-2 ring-primary-solid'
                      : 'border-primary-solid/45 bg-canvas/90'
                } shadow-soft`}
              >
                <div className="flex min-h-[64px] items-center gap-2 px-4 py-2.5">
                  <button
                    type="button"
                    aria-pressed={isLooseActive}
                    onClick={() => {
                      if (isLooseActive) {
                        setActiveId(null)
                      } else if (looseSummary.freeLooseChairs.length > 0) {
                        selectTable(LOOSE_TARGET_ID)
                      } else {
                        toggleCardCollapse(LOOSE_TARGET_ID)
                        flashNotice('Semua kursi tanpa meja sudah terisi — tambah kursi di Denah atau pindah/lepas tamu')
                      }
                    }}
                    className="flex min-w-0 flex-1 select-none items-center justify-between gap-3 rounded-xl py-1 text-left"
                  >
                    <div className="flex min-w-0 flex-1 items-center gap-3">
                      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary-bg text-primary-text">
                        <Armchair size={20} aria-hidden />
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="truncate font-display text-lg font-semibold leading-snug text-ink sm:text-xl">
                            Kursi Tanpa Meja
                          </p>
                          <span className="inline-flex items-center rounded-full border border-dashed border-primary-solid/50 bg-surface px-2 py-0.5 text-[11px] font-bold text-primary-text">
                            Kursi Saja
                          </span>
                        </div>
                        <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs font-medium text-mute tabular-nums">
                          <span>
                            Terisi {looseSummary.occupiedSeats} / {looseSummary.totalSeats} dudukan
                          </span>
                          <span>·</span>
                          <span>{looseSummary.entries.length} undangan ({looseSummary.totalPeopleSeated} org)</span>
                        </p>
                      </div>
                    </div>

                    {looseSummary.totalSeats > 0 && looseSummary.freeSeats === 0 ? (
                      <span className="pill bg-primary-bg text-primary-text">Penuh</span>
                    ) : (
                      <span className="pill bg-surface text-primary-text ring-1 ring-primary-solid/30 tabular-nums">
                        Sisa {looseSummary.freeSeats} dudukan
                      </span>
                    )}
                  </button>

                  <button
                    type="button"
                    aria-expanded={!isCollapsed}
                    aria-label={isCollapsed ? 'Buka rincian Kursi Tanpa Meja' : 'Ringkas Kursi Tanpa Meja'}
                    onClick={() => toggleCardCollapse(LOOSE_TARGET_ID)}
                    className="flex h-11 w-11 shrink-0 select-none items-center justify-center rounded-xl border border-line bg-surface text-ink transition-colors hover:bg-subtle active:scale-95"
                  >
                    <ChevronDown
                      size={19}
                      className={`transition-transform duration-150 ${isCollapsed ? '' : 'rotate-180'}`}
                      aria-hidden
                    />
                  </button>
                </div>

                <div className={`mx-4 h-1.5 overflow-hidden rounded-full bg-subtle ${isCollapsed ? 'mb-3' : ''}`} aria-hidden>
                  <div
                    className="h-full origin-left rounded-full bg-primary-solid transition-transform duration-200"
                    style={{ transform: `scaleX(${loosePct})` }}
                  />
                </div>

                {!isCollapsed && (
                  <div className="space-y-2.5 px-4 pb-3.5 pt-3">
                    {looseSummary.visibleEntries.length > 0 ? (
                      <ul className="space-y-2">
                        {looseSummary.visibleEntries.map(({ guest: g, chairSummary, roomLabels }) => {
                          const isMovingThis = movingGuestId === g.id
                          return (
                            <li key={g.id} className="space-y-2 rounded-xl border border-line bg-surface px-3 py-2">
                              <div className="flex min-h-[44px] items-center gap-2.5">
                                <div className="min-w-0 flex-1">
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <p className="truncate text-sm font-bold text-ink xl:text-base">{fullName(g)}</p>
                                    {g.isVip && (
                                      <span className="inline-flex items-center gap-0.5 rounded-full bg-vip-bg px-1.5 py-0.5 text-[10px] font-bold text-vip-text">
                                        <Crown size={10} aria-hidden /> VIP
                                      </span>
                                    )}
                                  </div>
                                  <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-mute tabular-nums">
                                    <span>{g.peopleInvited} orang</span>
                                    <span>·</span>
                                    <span className="inline-flex items-center gap-1 font-semibold text-primary-text">
                                      <Armchair size={12} aria-hidden /> {chairSummary}
                                    </span>
                                    {rooms.length > 1 && roomLabels.length > 0 && (
                                      <span className="rounded-full bg-subtle px-1.5 py-0.5 text-[10px] font-semibold text-mute">
                                        {roomLabels.join(', ')}
                                      </span>
                                    )}
                                  </div>
                                </div>

                                <SeatedToggle
                                  size="sm"
                                  state={seatedByGuest.get(g.id) ?? 'untracked'}
                                  disabled={g.attendanceStatus === 'tidak_hadir'}
                                  onChange={(next) => void setGuestSeated(g.id, next)}
                                />
                                <button
                                  type="button"
                                  aria-expanded={isMovingThis}
                                  className={`btn-soft !min-h-[38px] !px-3 text-xs ${
                                    isMovingThis ? 'border-primary-solid bg-primary-bg text-primary-text' : ''
                                  }`}
                                  onClick={() => setMovingGuestId(isMovingThis ? null : g.id)}
                                >
                                  <ArrowRightLeft size={15} aria-hidden /> Pindah
                                </button>
                                <button
                                  type="button"
                                  className="btn-soft !min-h-[38px] !px-3 text-xs"
                                  onClick={async () => {
                                    const res = await unseatGuest({ chairs, guests, tables }, g.id)
                                    flashNotice(res.message)
                                  }}
                                >
                                  <UserMinus size={15} aria-hidden /> Lepas
                                </button>
                              </div>

                              {isMovingThis && (
                                <div className="space-y-2 rounded-xl border border-primary-solid/35 bg-primary-bg/25 p-2.5">
                                  <div>
                                    <p className="mb-1.5 text-xs font-bold text-ink">
                                      Pindahkan {fullName(g)} ({g.peopleInvited} org) ke meja:
                                    </p>
                                    <div className="flex flex-wrap gap-1.5">
                                      {loads.map((dest) => {
                                        const after = dest.remaining - g.peopleInvited
                                        return (
                                          <button
                                            key={dest.table.id}
                                            type="button"
                                            onClick={async () => {
                                              setMovingGuestId(null)
                                              await seat(g, dest.table.id)
                                            }}
                                            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-line bg-surface px-3 py-1 text-xs font-bold text-ink hover:border-primary-solid hover:bg-subtle"
                                          >
                                            <span>{dest.table.name}</span>
                                            <span
                                              className={`rounded-full px-1.5 py-0.5 text-[10px] tabular-nums ${
                                                after < 0 ? 'bg-warn-bg text-warn-text' : 'bg-primary-bg text-primary-text'
                                              }`}
                                            >
                                              {after < 0 ? `+${-after}` : `sisa ${after}`}
                                            </span>
                                          </button>
                                        )
                                      })}
                                      {loads.length === 0 && (
                                        <span className="text-xs text-mute">Belum ada meja tersedia.</span>
                                      )}
                                    </div>
                                  </div>

                                  {looseSummary.freeLooseChairs.length > 0 && (
                                    <div className="border-t border-primary-solid/20 pt-2">
                                      <p className="mb-1.5 text-[11px] font-bold text-mute">
                                        Atau pindah ke kursi tanpa meja lain:
                                      </p>
                                      <div className="flex flex-wrap gap-1.5">
                                        {looseSummary.freeLooseChairs.slice(0, 12).map((ch) => (
                                          <button
                                            key={ch.id}
                                            type="button"
                                            onClick={async () => {
                                              setMovingGuestId(null)
                                              const res = await seatGuestOnChair({ chairs, guests, tables }, g.id, ch.id)
                                              flashNotice(res.message)
                                            }}
                                            className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-dashed border-primary-solid/50 bg-surface px-2.5 py-1 text-xs font-bold text-primary-text hover:bg-primary-bg/40"
                                          >
                                            <Armchair size={12} aria-hidden />
                                            <span>{ch.label}</span>
                                            {(ch.seatCount ?? 1) > 1 && (
                                              <span className="text-[10px] text-mute">({ch.seatCount}D)</span>
                                            )}
                                          </button>
                                        ))}
                                      </div>
                                    </div>
                                  )}
                                </div>
                              )}
                            </li>
                          )
                        })}
                      </ul>
                    ) : (
                      <p className="rounded-xl bg-surface/80 px-3 py-2 text-xs text-mute">
                        {looseSummary.freeLooseChairs.length > 0
                          ? 'Belum ada tamu di kursi tanpa meja. Ketuk kartu ini lalu pilih tamu di kiri untuk menempatkan otomatis.'
                          : 'Tidak ada tamu yang cocok di kelompok kursi tanpa meja.'}
                      </p>
                    )}

                    {looseSummary.freeLooseChairs.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-line/70 bg-surface/80 px-3 py-2 text-[11px]">
                        <span className="font-bold text-mute">Kursi kosong tersedia:</span>
                        {looseSummary.freeLooseChairs.slice(0, 10).map((ch) => (
                          <span
                            key={ch.id}
                            className="inline-flex items-center gap-1 rounded-lg border border-line bg-canvas px-2 py-0.5 font-semibold text-ink tabular-nums"
                          >
                            {ch.label}
                            {(ch.seatCount ?? 1) > 1 ? ` (${ch.seatCount}D)` : ''}
                          </span>
                        ))}
                        {looseSummary.freeLooseChairs.length > 10 && (
                          <span className="font-semibold text-mute tabular-nums">
                            +{looseSummary.freeLooseChairs.length - 10} lainnya
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )
          })()}

          {looseSummary.showCard && filteredLoads.length > 0 && (
            <div className={`items-center gap-2 pt-1 ${portraitShowAll ? 'flex' : 'hidden md:landscape:flex lg:flex'}`}>
              <span className="text-[11px] font-extrabold text-mute">
                Daftar Meja ({filteredLoads.length})
              </span>
              <span className="h-px flex-1 bg-line" aria-hidden />
            </div>
          )}
          {filteredLoads.map((l) => {
            const isActive = l.table.id === activeId
            const isCollapsed = collapsedIds.has(l.table.id) && !tableQuery.trim()
            const hiddenInPortrait = !portraitShowAll && portraitSelectedId !== l.table.id
            const rName = rooms.length > 1 ? roomNameById.get(l.table.roomId || DEFAULT_ROOM_ID) : undefined
            const isConfirmingDelete = confirmDeleteTableId === l.table.id

            return (
              <div
                key={l.table.id}
                ref={(el) => {
                  if (el) cardRefs.current.set(l.table.id, el)
                  else cardRefs.current.delete(l.table.id)
                }}
                data-meja-table={l.table.id}
                className={`card overflow-hidden transition-colors ${
                  hiddenInPortrait ? 'hidden md:landscape:block lg:block' : ''
                } ${
                  isActive
                    ? 'border-primary-solid bg-subtle ring-2 ring-primary-solid'
                    : dragging?.targetTableId === l.table.id
                      ? 'border-primary-solid ring-2 ring-primary-solid'
                      : ''
                }`}
              >
                <div className="flex min-h-[64px] items-center gap-2 px-4 py-2.5">
                  <button
                    type="button"
                    aria-pressed={isActive}
                    onClick={() => selectTable(l.table.id)}
                    className="flex min-w-0 flex-1 select-none items-center justify-between gap-3 rounded-xl py-1 text-left"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="truncate font-display text-xl font-semibold leading-snug text-ink">
                          {l.table.name}
                        </p>
                        {rName && (
                          <span className="inline-flex items-center gap-1 rounded-full border border-line bg-canvas px-2 py-0.5 text-[11px] font-bold text-mute">
                            <Layers size={11} aria-hidden /> {rName}
                          </span>
                        )}
                      </div>
                      <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs font-medium text-mute tabular-nums">
                        <span className="inline-flex items-center gap-1">
                          <SeatIcon size={15} /> Terisi {l.people} / {l.table.capacity} kursi
                        </span>
                        <span>·</span>
                        <span>{l.guests.length} undangan</span>
                      </p>
                    </div>

                    {l.remaining < 0 ? (
                      <OverCapacity by={-l.remaining} />
                    ) : l.table.capacity > 0 && l.remaining === 0 ? (
                      <span className="pill bg-primary-bg text-primary-text">Penuh</span>
                    ) : (
                      <span className="pill bg-primary-bg text-primary-text tabular-nums">
                        Sisa {Math.max(0, l.remaining)} kursi
                      </span>
                    )}
                  </button>

                  <button
                    type="button"
                    aria-expanded={!isCollapsed}
                    aria-label={isCollapsed ? `Buka rincian ${l.table.name}` : `Ringkas ${l.table.name}`}
                    onClick={() => toggleCardCollapse(l.table.id)}
                    className="flex h-11 w-11 shrink-0 select-none items-center justify-center rounded-xl border border-line bg-surface text-ink transition-colors hover:bg-subtle active:scale-95"
                  >
                    <ChevronDown
                      size={19}
                      className={`transition-transform duration-150 ${isCollapsed ? '' : 'rotate-180'}`}
                      aria-hidden
                    />
                  </button>
                </div>

                {/* Bar progres mini */}
                <div className={`mx-4 h-1.5 overflow-hidden rounded-full bg-subtle ${isCollapsed ? 'mb-3' : ''}`} aria-hidden>
                  <div
                    className={`h-full origin-left rounded-full transition-transform duration-200 ${
                      l.remaining < 0 ? 'bg-warn-text' : 'bg-primary-solid'
                    }`}
                    style={{
                      transform: `scaleX(${l.table.capacity > 0 ? Math.min(1, l.people / l.table.capacity) : 0})`,
                    }}
                  />
                </div>

                {!isCollapsed && (
                  <>
                    <ul className="space-y-2 px-4 pt-3">
                      {l.visibleGuests.map((g) => {
                        const isMovingThis = movingGuestId === g.id
                        return (
                          <li
                            key={g.id}
                            className="space-y-2 rounded-xl border border-line bg-surface px-3 py-2"
                          >
                            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
                              <div className="min-w-0 flex-1">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span
                                    role="button"
                                    tabIndex={0}
                                    aria-label={`Seret ${fullName(g)} ke meja lain`}
                                    title="Seret ke meja lain"
                                    onPointerDown={(e) => {
                                      if (!canDragCards()) return
                                      e.preventDefault()
                                      e.stopPropagation()
                                      setDragging({ guest: g, x: e.clientX, y: e.clientY, targetTableId: null })
                                    }}
                                    className="flex h-6 w-4 shrink-0 cursor-grab items-center justify-center text-mute hover:text-ink active:cursor-grabbing [touch-action:none]"
                                  >
                                    <GripVertical size={14} aria-hidden />
                                  </span>
                                  <p className="truncate text-sm font-bold text-ink xl:text-base">{fullName(g)}</p>
                                  <MetaText>{g.peopleInvited} org</MetaText>
                                </div>
                                <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                                  <CategoryBadge name={g.category} color={g.categoryColor} vip={g.isVip} />
                                  <AttendanceBadge
                                    compact
                                    status={
                                      g.attendanceStatus === 'tidak_hadir'
                                        ? 'tidak_hadir'
                                        : (arrivedByGuest.get(g.id) ?? 0) > 0
                                          ? 'hadir'
                                          : 'belum_hadir'
                                    }
                                    arrived={arrivedByGuest.get(g.id) ?? 0}
                                    invited={g.peopleInvited}
                                  />
                                </div>
                              </div>
                              {/* Status duduk satu ketukan langsung di baris tamu — hanya tampil bila tamu sudah hadir. */}
                              {g.attendanceStatus !== 'tidak_hadir' &&
                                ((arrivedByGuest.get(g.id) ?? 0) > 0 || g.attendanceStatus === 'hadir' ? (
                                  <SeatedToggle
                                    size="sm"
                                    state={seatedByGuest.get(g.id) ?? 'untracked'}
                                    onChange={(next) => void setGuestSeated(g.id, next)}
                                  />
                                ) : (
                                  canCheckIn && (
                                    <button
                                      type="button"
                                      onClick={() => void quickCheckIn(g)}
                                      className="inline-flex min-h-[34px] items-center gap-1 rounded-xl bg-primary-bg px-2.5 text-[11px] font-extrabold text-primary-text transition-colors hover:brightness-95"
                                    >
                                      <UserCheck size={13} aria-hidden /> Tandai Hadir
                                    </button>
                                  )
                                ))}
                              <div className="flex shrink-0 items-center gap-1">
                                <button
                                  type="button"
                                  aria-expanded={isMovingThis}
                                  aria-label={`Pindahkan ${fullName(g)}`}
                                  title="Pindah ke meja lain"
                                  className={`inline-flex min-h-[38px] items-center gap-1 rounded-xl px-2.5 text-[11px] font-bold ring-1 transition-colors ${
                                    isMovingThis
                                      ? 'bg-primary-bg text-primary-text ring-primary-solid'
                                      : 'bg-surface text-ink ring-line hover:bg-subtle'
                                  }`}
                                  onClick={() => setMovingGuestId(isMovingThis ? null : g.id)}
                                >
                                  <ArrowRightLeft size={14} aria-hidden />
                                  <span className="hidden sm:inline">Pindah</span>
                                </button>
                                <button
                                  type="button"
                                  aria-label={`Lepas kursi ${fullName(g)}`}
                                  title="Kosongkan kursi tamu ini"
                                  className="inline-flex min-h-[38px] items-center gap-1 rounded-xl bg-surface px-2.5 text-[11px] font-bold text-ink ring-1 ring-line transition-colors hover:bg-subtle"
                                  onClick={async () => {
                                    const res = await unseatGuest({ chairs, guests, tables }, g.id)
                                    flashNotice(res.message)
                                  }}
                                >
                                  <UserMinus size={14} aria-hidden />
                                  <span className="hidden sm:inline">Lepas</span>
                                </button>
                              </div>
                            </div>

                            {/* Pindah 2-ketuk: tujuan hanya meja lain, tanpa seret. */}
                            {isMovingThis && (
                              <div className="space-y-2 rounded-xl border border-primary-solid/35 bg-primary-bg/25 p-2.5">
                                <div>
                                  <p className="mb-1.5 text-xs font-bold text-ink">
                                    Pindahkan {fullName(g)} ({g.peopleInvited} org) ke meja:
                                  </p>
                                  <div className="flex flex-wrap gap-1.5">
                                    {loads
                                      .filter((dest) => dest.table.id !== l.table.id)
                                      .map((dest) => {
                                        const after = dest.remaining - g.peopleInvited
                                        return (
                                          <button
                                            key={dest.table.id}
                                            type="button"
                                            onClick={async () => {
                                              setMovingGuestId(null)
                                              await seat(g, dest.table.id)
                                            }}
                                            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-line bg-surface px-3 py-1 text-xs font-bold text-ink hover:border-primary-solid hover:bg-subtle"
                                          >
                                            <span>{dest.table.name}</span>
                                            <span
                                              className={`rounded-full px-1.5 py-0.5 text-[10px] tabular-nums ${
                                                after < 0 ? 'bg-warn-bg text-warn-text' : 'bg-primary-bg text-primary-text'
                                              }`}
                                            >
                                              {after < 0 ? `+${-after}` : `sisa ${after}`}
                                            </span>
                                          </button>
                                        )
                                      })}
                                    {loads.length < 2 && looseSummary.freeLooseChairs.length === 0 && (
                                      <span className="text-xs text-mute">Belum ada meja tujuan lain.</span>
                                    )}
                                  </div>
                                </div>

                                {looseSummary.freeLooseChairs.length > 0 && (
                                  <div className="border-t border-primary-solid/20 pt-2">
                                    <button
                                      type="button"
                                      onClick={async () => {
                                        setMovingGuestId(null)
                                        await seatToLoose(g)
                                      }}
                                      className="inline-flex min-h-[34px] items-center gap-1.5 rounded-xl border border-dashed border-primary-solid/60 bg-surface px-3 py-1 text-xs font-bold text-primary-text hover:bg-primary-bg/40"
                                    >
                                      <Armchair size={13} aria-hidden />
                                      <span>Pindah ke Kursi Tanpa Meja</span>
                                      <span className="rounded-full bg-primary-bg px-1.5 py-0.5 text-[10px] tabular-nums">
                                        sisa {looseSummary.freeSeats} dudukan
                                      </span>
                                    </button>
                                  </div>
                                )}
                              </div>
                            )}
                          </li>
                        )
                      })}
                      {l.guests.length === 0 && (
                        <li className="py-1 text-sm text-mute">Belum ada tamu di meja ini.</li>
                      )}
                      {l.guests.length > 0 && l.visibleGuests.length === 0 && (
                        <li className="py-1 text-xs font-semibold text-mute">
                          Tidak ada tamu yang cocok dengan filter status duduk di meja ini.
                        </li>
                      )}
                    </ul>

                    <div className="flex flex-wrap items-center justify-end gap-2 px-4 py-3">
                      <button
                        type="button"
                        className="btn-soft !min-h-[38px] !px-3.5 text-xs"
                        onClick={() => setEditing(l.table)}
                      >
                        <Pencil size={15} aria-hidden /> Ubah Meja
                      </button>

                      {isConfirmingDelete ? (
                        <div className="inline-flex items-center gap-1.5 rounded-xl border border-warn-text/45 bg-warn-bg px-2.5 py-1">
                          <span className="text-xs font-bold text-warn-text">Hapus {l.table.name}?</span>
                          <button
                            type="button"
                            onClick={async () => {
                              setConfirmDeleteTableId(null)
                              if (activeId === l.table.id) setActiveId(null)
                              try {
                                await deleteTable(l.table.id)
                                flashNotice(`Meja ${l.table.name} dihapus`)
                              } catch (err) {
                                flashNotice(err instanceof Error ? err.message : 'Gagal menghapus meja')
                              }
                            }}
                            className="rounded-lg bg-warn-text px-2.5 py-1 text-xs font-bold text-white"
                          >
                            Ya
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteTableId(null)}
                            className="rounded-lg bg-surface px-2 py-1 text-xs font-bold text-ink"
                          >
                            Batal
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          className="btn-danger !min-h-[38px] !px-3.5 text-xs"
                          onClick={() => setConfirmDeleteTableId(l.table.id)}
                        >
                          <Trash2 size={15} aria-hidden /> Hapus Meja
                        </button>
                      )}
                    </div>
                  </>
                )}
              </div>
            )
          })}

          {filteredLoads.length === 0 && !looseSummary.showCard && (
            <EmptyState
              title={tables.length > 0 ? 'Tidak ada meja yang cocok' : 'Belum ada meja'}
              hint={
                tables.length > 0
                  ? 'Coba ubah kata kunci pencarian meja atau filter kapasitas di atas.'
                  : 'Ketuk Tambah Meja untuk membuat meja pertama, misalnya Meja 1 berkapasitas 10.'
              }
            />
          )}
        </div>
      </section>

      {/* Label seret: satu-satunya elemen yang bergerak, diposisikan lewat transform. */}
      {dragging && (
        <div
          style={{ transform: `translate3d(${dragging.x + 14}px, ${dragging.y - 20}px, 0)` }}
          className="pointer-events-none fixed left-0 top-0 z-[80] flex items-center gap-2 rounded-2xl border-2 border-primary-solid bg-surface px-3 py-1.5 shadow-soft"
        >
          <span className="text-xs font-bold text-ink">{fullName(dragging.guest)}</span>
          <span className="rounded-full bg-primary-bg px-2 py-0.5 text-[10px] font-extrabold text-primary-text">
            {dragging.targetTableId === LOOSE_TARGET_ID
              ? 'Kursi Tanpa Meja'
              : dragging.targetTableId
                ? (tables.find((t) => t.id === dragging.targetTableId)?.name ?? 'Meja')
                : 'Ke meja mana?'}
          </span>
        </div>
      )}
    </div>
  )
}

function TableFormModal({
  table,
  rooms,
  defaultRoomId,
  onClose,
  onSaved,
}: {
  table?: SeatTable
  rooms: { id: string; name: string }[]
  defaultRoomId: string
  onClose: () => void
  onSaved: (msg: string) => void
}) {
  const [name, setName] = useState(table?.name ?? '')
  const [shape, setShape] = useState<TableShape>(table?.shape ?? 'round')
  const [chairKind, setChairKind] = useState<ChairKind>('single')
  const [unitCount, setUnitCount] = useState(table?.capacity ?? 10)
  const [seatsPerLongChair, setSeatsPerLongChair] = useState(3)
  const [roomId, setRoomId] = useState(table?.roomId || defaultRoomId)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const tables = useTables()
  const eventId = useEventId()

  const roomOpts: SelectOption<string>[] = useMemo(
    () => rooms.map((r) => ({ value: r.id, label: r.name })),
    [rooms],
  )

  const computedTotalSeats = table
    ? unitCount
    : chairKind === 'sofa'
      ? unitCount * seatsPerLongChair
      : unitCount

  return (
    <Modal
      wide
      dismissOnBackdrop={false}
      title={table ? `Ubah ${table.name}` : 'Tambah Meja Baru'}
      onClose={onClose}
    >
      <form
        onSubmit={async (e) => {
          e.preventDefault()
          if (!name.trim() || !eventId || busy) return
          setBusy(true)
          setError(null)

          if (table) {
            try {
              await saveTable({ name, capacity: unitCount, shape, roomId }, table.id)
              setBusy(false)
            } catch (err) {
              setBusy(false)
              setError(err instanceof Error ? err.message : 'Gagal menyimpan perubahan meja')
              return
            }
          } else {
            const dims = defaultTableDimensions(shape)
            const pos = nextTablePosition(tables)
            const chairSize =
              chairKind === 'sofa' ? sofaDimensionsForSeats(seatsPerLongChair) : DEFAULT_CHAIR_SIZE
            const chairSizes = Array.from({ length: unitCount }, () => ({
              width: chairSize.width,
              height: chairSize.height,
            }))
            const layout = computeSmartTableLayout({
              tableX: pos.x,
              tableY: pos.y,
              tableWidth: dims.width,
              tableHeight: dims.height,
              shape,
              chairSizes,
              allowShrinkToDefault: true,
            })
            const tableRes = await createTable({
              eventId,
              roomId,
              name,
              capacity: computedTotalSeats,
              shape,
              x: layout.tableX,
              y: layout.tableY,
              width: layout.tableWidth,
              height: layout.tableHeight,
            })
            if (!tableRes.ok) {
              setBusy(false)
              setError(tableRes.message)
              return
            }
            const now = new Date().toISOString()
            optimisticPatch((snapshot) =>
              snapshot.tables.some((t) => t.id === tableRes.data.id)
                ? snapshot
                : {
                    ...snapshot,
                    tables: [
                      ...snapshot.tables,
                      {
                        id: tableRes.data.id,
                        eventId,
                        roomId,
                        name: name.trim(),
                        capacity: computedTotalSeats,
                        shape,
                        x: layout.tableX,
                        y: layout.tableY,
                        width: layout.tableWidth,
                        height: layout.tableHeight,
                        rotation: 0,
                        locked: false,
                        createdAt: now,
                        updatedAt: now,
                      },
                    ],
                  },
            )
            if (unitCount > 0) {
              const chairsRes = await createChairs(
                layout.placements.map((pl, idx) => ({
                  eventId,
                  roomId,
                  tableId: tableRes.data.id,
                  label: `${name.trim()}-${idx + 1}`,
                  kind: chairKind,
                  seatCount: chairKind === 'sofa' ? seatsPerLongChair : 1,
                  ...pl,
                })),
                { optimistic: true },
              )
              if (!chairsRes.ok) {
                setBusy(false)
                setError(chairsRes.message)
                return
              }
            }
            setBusy(false)
          }
          onSaved(table ? `Meja ${name.trim()} diperbarui` : `Meja ${name.trim()} (${computedTotalSeats} dudukan) ditambahkan`)
        }}
        className="space-y-4"
      >
        <div className={`grid grid-cols-1 gap-3 ${rooms.length > 1 ? 'sm:grid-cols-2' : ''}`}>
          <div>
            <label className="mb-1.5 block text-xs font-bold text-ink" htmlFor="t-name">
              Nama Meja
            </label>
            <input
              id="t-name"
              name="nama-meja"
              autoComplete="off"
              className="field !min-h-[44px] text-sm font-semibold sm:text-base"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Contoh: Meja 1, VIP A, Keluarga…"
              autoFocus
              required
            />
          </div>

          {rooms.length > 1 && (
            <div>
              <span className="mb-1.5 block text-xs font-bold text-ink">Lantai / Ruangan</span>
              <SelectDropdown
                value={roomId}
                onChange={setRoomId}
                options={roomOpts}
                ariaLabel="Pilih lantai atau ruangan meja"
                compact
              />
            </div>
          )}
        </div>

        {/* Pilihan Bentuk Meja */}
        <div>
          <span className="mb-1.5 block text-xs font-bold text-ink">Bentuk Meja</span>
          <div className="grid grid-cols-3 gap-2">
            {(
              [
                { id: 'round', label: 'Meja Bundar', Icon: Circle },
                { id: 'rect', label: 'Meja Persegi', Icon: RectangleHorizontal },
                { id: 'long', label: 'Meja Panjang', Icon: RectangleHorizontal },
              ] as const
            ).map((sh) => {
              const Icon = sh.Icon
              const active = shape === sh.id
              return (
                <button
                  key={sh.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setShape(sh.id)}
                  className={`flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl border px-3 text-xs font-bold sm:text-sm transition-colors ${
                    active
                      ? 'border-primary-solid bg-primary-solid text-white'
                      : 'border-line bg-surface text-ink hover:bg-subtle'
                  }`}
                >
                  <Icon size={14} aria-hidden /> {sh.label}
                </button>
              )
            })}
          </div>
        </div>

        {/* Pilihan Jenis Kursi (saat membuat meja baru) */}
        {!table && (
          <div>
            <span className="mb-1.5 block text-xs font-bold text-ink">Jenis Kursi pada Meja</span>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                aria-pressed={chairKind === 'single'}
                onClick={() => {
                  setChairKind('single')
                  if (unitCount <= 4) setUnitCount(8)
                }}
                className={`flex min-h-[44px] items-center justify-center gap-2 rounded-xl border px-3 text-xs font-bold sm:text-sm transition-colors ${
                  chairKind === 'single'
                    ? 'border-primary-solid bg-primary-bg text-primary-text'
                    : 'border-line bg-surface text-ink hover:bg-subtle'
                }`}
              >
                <Armchair size={15} aria-hidden /> Kursi Biasa (1 Dudukan)
              </button>
              <button
                type="button"
                aria-pressed={chairKind === 'sofa'}
                onClick={() => {
                  setChairKind('sofa')
                  if (unitCount > 4) setUnitCount(2)
                }}
                className={`flex min-h-[44px] items-center justify-center gap-2 rounded-xl border px-3 text-xs font-bold sm:text-sm transition-colors ${
                  chairKind === 'sofa'
                    ? 'border-primary-solid bg-primary-bg text-primary-text'
                    : 'border-line bg-surface text-ink hover:bg-subtle'
                }`}
              >
                <Armchair size={15} aria-hidden /> Kursi Panjang ({seatsPerLongChair} Dudukan)
              </button>
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 gap-3 rounded-2xl border border-line bg-canvas/70 p-3.5 sm:grid-cols-2">
          <div>
            <span className="mb-1.5 block text-xs font-bold text-ink">
              {table
                ? 'Total Kapasitas Dudukan'
                : chairKind === 'sofa'
                  ? 'Jumlah Unit Kursi Panjang'
                  : 'Jumlah Kursi Biasa (0 = Meja Saja)'}
            </span>
            <Stepper
              min={0}
              max={60}
              value={unitCount}
              onChange={setUnitCount}
              label="Jumlah unit kursi"
            />
          </div>

          {!table && chairKind === 'sofa' && unitCount > 0 && (
            <div>
              <span className="mb-1.5 block text-xs font-bold text-ink">Dudukan per Kursi Panjang</span>
              <Stepper
                min={2}
                max={10}
                value={seatsPerLongChair}
                onChange={setSeatsPerLongChair}
                label="Dudukan per kursi panjang"
              />
            </div>
          )}

          {!table && (
            <p className="text-xs text-mute sm:col-span-2">
              Total kapasitas: <strong className="text-ink tabular-nums">{computedTotalSeats} dudukan</strong>.
              {chairKind === 'sofa' && unitCount > 0 && ' Lebar & tinggi meja di Denah otomatis menyesuaikan agar kursi panjang tidak saling bertumpuk.'}
            </p>
          )}
        </div>

        {error && (
          <p role="alert" className="rounded-xl bg-warn-bg px-3.5 py-2 text-sm font-semibold text-warn-text">
            {error}
          </p>
        )}

        <div className="flex justify-end gap-2 border-t border-line pt-3.5">
          <button type="button" className="btn-soft !min-h-[42px] !px-4 text-sm" onClick={onClose}>
            Batal
          </button>
          <button type="submit" className="btn-primary !min-h-[42px] !px-5 text-sm" disabled={!name.trim() || busy}>
            <Check size={16} aria-hidden /> {busy ? 'Menyimpan…' : table ? 'Simpan Perubahan' : 'Simpan Meja'}
          </button>
        </div>
      </form>
    </Modal>
  )
}
