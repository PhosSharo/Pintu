import { Suspense, lazy, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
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
  deleteTable,
  saveTable,
  useArrivals,
  useCategories,
  useChairs,
  useGuests,
  useRooms,
  useTables,
  useTiers,
  type Guest,
  type SeatTable,
  type SeatedState,
  type TableShape,
} from '../data/repository'
import {
  moveGuestTablePortion,
  seatGuestAtLooseChairs,
  seatGuestAtTable,
  setGuestSeatedState,
  unseatGuestFromTable,
} from '../data/actions'
import { useCan } from '../lib/permissions'
import { DEFAULT_ROOM_ID } from '../lib/constants'
import { deriveTableChairMixFromChairs, getChairFreeSlotCount, getChairSlots } from '../data/geometry'
import { groupLooseChairsByRow, type LooseChairRowGroup } from '../lib/seatingLayout'
import { countGuestSeatsOnTable, seatsShortOf } from '../data/seating'
import { useTapGuard } from '../lib/useTapGuard'
import { computeTableLoads, fullName, matchesQuery } from '../lib/guests'
const AddSeatingModal = lazy(() => import('../features/tables/AddSeatingModal'))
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
const LOOSE_ROW_PREFIX = '__loose_row__:'

/** Seret-kartu hanya di tablet/lanskap lebar, tempat daftar tamu & meja tampil berdampingan. */
function canDragCards(): boolean {
  if (typeof window === 'undefined' || !window.matchMedia) return false
  return window.matchMedia('(min-width: 1024px), (min-width: 768px) and (orientation: landscape)').matches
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
  const [movePick, setMovePick] = useState<{
    guest: Guest
    fromTableId: string | null
    maxCount: number
    count: number
  } | null>(null)
  const [dragSeatConfirm, setDragSeatConfirm] = useState<{
    guest: Guest
    destTableId: string
    destName: string
    headcount: number
    need: number
  } | null>(null)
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
  const loads = useMemo(() => computeTableLoads(tables, guests, chairs), [tables, guests, chairs])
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

  const tapGuard = useTapGuard()

  /**
   * Ubah status duduk seluruh kursi milik satu tamu (satu ketukan, 0ms).
   * Ketukan ganda pada pil status yang sama diabaikan selama tulisan pertama
   * masih berjalan; status baru langsung terasa karena tambalan optimistis.
   */
  const setGuestSeated = (guestId: string, next: SeatedState) => {
    tapGuard.run(`seated:${guestId}`, async () => {
      const res = await setGuestSeatedState(guestId, next)
      if (!res.ok) flashNotice(res.message)
    })
  }

  const quickCheckIn = (g: Guest) => {
    tapGuard.run(`checkin:${g.id}`, async () => {
      const remaining = Math.max(1, g.peopleInvited - (arrivedByGuest.get(g.id) ?? 0))
      const res = await checkIn({ guests, arrivals }, g.id, remaining)
      flashNotice(res.message)
    })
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
  const placeGuestHeadcount = useCallback(
    async (g: Guest, tableId: string, headcount: number) => {
      const res = await seatGuestAtTable({ chairs, guests, tables }, g.id, tableId, { headcount })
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
      if (!target) return
      if (target === LOOSE_TARGET_ID || target.startsWith(LOOSE_ROW_PREFIX)) {
        const rowKey = target.startsWith(LOOSE_ROW_PREFIX) ? target.slice(LOOSE_ROW_PREFIX.length) : null
        const rowGroup = rowKey
          ? groupLooseChairsByRow(
              chairs.filter((c) => !c.tableId && (roomFilter === 'all' || (c.roomId || DEFAULT_ROOM_ID) === roomFilter)),
            ).find((rg) => rg.key === rowKey)
          : undefined
        void (async () => {
          const need = Math.max(1, seatsShortOf(chairs, guest))
          const res = await seatGuestAtLooseChairs(
            { chairs, guests, tables },
            guest.id,
            roomFilter === 'all' ? null : roomFilter,
            { headcount: need, chairIds: rowGroup?.chairIds },
          )
          flashNotice(res.message)
        })()
        return
      }
      // Rencana diletakkan langsung: satu permintaan, tampilan berubah seketika.
      const dest = loads.find((l) => l.table.id === target)
      if (!dest) return
      const need = Math.max(1, seatsShortOf(chairs, guest))
      const cap = dest.freeChairs
      if (cap <= 0) {
        flashNotice(`${dest.table.name} penuh — tidak ada kursi kosong`)
        return
      }
      if (cap >= need) {
        void placeGuestHeadcount(guest, target, need)
        return
      }
      setDragSeatConfirm({
        guest,
        destTableId: target,
        destName: dest.table.name,
        headcount: cap,
        need,
      })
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
  }, [dragging?.guest.id, placeGuestHeadcount, chairs, loads, roomFilter])

  const unassigned = useMemo(() => guests.filter((g) => seatsShortOf(chairs, g) > 0), [guests, chairs])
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
    () => unassigned.reduce((s, g) => s + seatsShortOf(chairs, g), 0),
    [unassigned, chairs],
  )

  const chairById = useMemo(() => new Map(chairs.map((c) => [c.id, c])), [chairs])

  const tableMixSummaryById = useMemo(() => {
    const byTable = new Map<string, typeof chairs>()
    for (const c of chairs) {
      if (!c.tableId) continue
      const list = byTable.get(c.tableId)
      if (list) list.push(c)
      else byTable.set(c.tableId, [c])
    }
    const out = new Map<string, string>()
    for (const [tid, list] of byTable) {
      const mix = deriveTableChairMixFromChairs(list)
      if (mix.benchCount > 0) {
        const parts: string[] = []
        if (mix.singleChairCount > 0) parts.push(`${mix.singleChairCount}×1D`)
        parts.push(`${mix.benchCount}×${mix.benchSeatCount}D`)
        out.set(tid, parts.join(' + '))
      }
    }
    return out
  }, [chairs])

  // Kelompok pintar: Kursi Mandiri / Tanpa Meja (dikelompokkan rapi per baris/seksi agar 60–100 kursi tetap ringan dipindai)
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

    const rowGroups: LooseChairRowGroup[] = groupLooseChairsByRow(scopedLooseChairs)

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

    // Pasangkan tamu yang duduk pada tiap baris agar mudah dipindai per baris/seksi.
    const rowSections = rowGroups
      .map((group) => {
        const rowEntries = entries
          .map((e) => {
            const chairsInRow = e.chairs.filter((c) => group.chairIds.has(c.id))
            if (chairsInRow.length === 0) return null
            const seatsInRow = chairsInRow.reduce(
              (sum, c) => sum + getChairSlots(c).filter((s) => s.guestId === e.guest.id).length,
              0,
            )
            const rowChairSummary = chairsInRow
              .map((c) => (c.kind === 'sofa' || (c.seatCount ?? 1) >= 2 ? `${c.label} (${c.seatCount}D)` : c.label))
              .join(', ')
            return {
              ...e,
              seatsInRow: Math.max(1, seatsInRow),
              rowChairSummary,
            }
          })
          .filter((item): item is NonNullable<typeof item> => Boolean(item))

        const rowLabelMatches = q
          ? matchesQuery({ title: null, name: group.label, category: 'Kursi', note: group.seatMixSummary }, q)
          : true
        const filteredRowEntries = q
          ? rowLabelMatches
            ? rowEntries
            : rowEntries.filter((e) => matchesQuery(e.guest, q, `${e.rowChairSummary} ${group.label}`))
          : rowEntries

        const visible = !q || rowLabelMatches || filteredRowEntries.length > 0
        return { group, entries: rowEntries, visibleEntries: filteredRowEntries, visible }
      })
      .filter((sec) => sec.visible)

    const hasAnyLoose = scopedLooseChairs.length > 0 || entries.length > 0
    let matchesCap = true
    if (tableCapFilter === 'available') matchesCap = freeSeats > 0
    else if (tableCapFilter === 'full_or_over') matchesCap = totalSeats > 0 && freeSeats === 0
    else if (tableCapFilter === 'empty') matchesCap = scopedLooseChairs.length > 0 && entries.length === 0

    const groupMetaMatches = q
      ? matchesQuery({ title: null, name: 'Kursi Tanpa Meja', category: 'Kursi', note: 'kursi saja mandiri sofa baris' }, q) ||
        rowSections.length > 0 ||
        freeLooseChairs.some((c) => matchesQuery({ title: null, name: c.label, category: 'Kursi', note: '' }, q))
      : true

    const showCard = hasAnyLoose && matchesCap && (!q || visibleEntries.length > 0 || groupMetaMatches)

    return {
      showCard,
      scopedLooseChairs,
      freeLooseChairs,
      rowGroups,
      rowSections,
      entries,
      visibleEntries,
      totalSeats,
      occupiedSeats,
      freeSeats,
      totalPeopleSeated: entries.reduce((s, e) => s + e.guest.peopleInvited, 0),
    }
  }, [chairs, guests, chairById, roomFilter, roomNameById, deferredTableQuery, tableCapFilter])

  const activeLooseRow = useMemo(() => {
    if (!activeId?.startsWith(LOOSE_ROW_PREFIX)) return null
    const key = activeId.slice(LOOSE_ROW_PREFIX.length)
    return looseSummary.rowGroups.find((rg) => rg.key === key) ?? null
  }, [activeId, looseSummary.rowGroups])
  const isLooseActive = activeId === LOOSE_TARGET_ID || Boolean(activeLooseRow)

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

        if (seatedFilter !== 'all' && !l.guests.some(({ guest }) => guestMatchesSeated(guest))) return false

        if (!q) return true
        const rName = roomNameById.get(rId) ?? ''
        const tableMatches = matchesQuery({ title: null, name: l.table.name, category: 'Meja', note: rName }, q)
        if (tableMatches) return true
        return l.guests.some(({ guest }) => matchesQuery(guest, q))
      })
      .map((l) => ({
        ...l,
        // Saat filter duduk aktif, hanya tampilkan tamu yang cocok agar meja
        // tetap rapi dan tidak menyisakan baris yang mengaburkan fokus.
        visibleGuests:
          seatedFilter === 'all' ? l.guests : l.guests.filter(({ guest }) => guestMatchesSeated(guest)),
      }))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loads, deferredTableQuery, roomFilter, tableCapFilter, roomNameById, seatedFilter, seatedByGuest])

  /**
   * Potret: tanpa pilih-otomatis. Kartu hanya tampil setelah pengguna memilih
   * meja di rail, agar tidak ada highlight yang muncul sendiri.
   */
  const portraitSelectedId = useMemo(() => {
    if (!activeId) return null
    if ((activeId === LOOSE_TARGET_ID || activeId.startsWith(LOOSE_ROW_PREFIX)) && looseSummary.showCard) {
      return LOOSE_TARGET_ID
    }
    if (filteredLoads.some((l) => l.table.id === activeId)) return activeId
    return null
  }, [activeId, filteredLoads, looseSummary.showCard])

  const portraitSelectedTable = useMemo(
    () => filteredLoads.find((l) => l.table.id === portraitSelectedId) ?? null,
    [filteredLoads, portraitSelectedId],
  )

  const isShowingAllPortrait = portraitShowAll || portraitSelectedId === null

  const allCollapsed = useMemo(() => {
    const ids = [
      ...(looseSummary.showCard ? [LOOSE_TARGET_ID] : []),
      ...filteredLoads.map((l) => l.table.id),
    ]
    if (ids.length === 0) return false
    return ids.every((id) => collapsedIds.has(id))
  }, [looseSummary.showCard, filteredLoads, collapsedIds])

  const toggleAllCollapsed = () => {
    if (allCollapsed) {
      setCollapsedIds(new Set())
    } else {
      setCollapsedIds(new Set([LOOSE_TARGET_ID, ...loads.map((l) => l.table.id)]))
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
    const need = seatsShortOf(chairs, g)
    const headcount = Math.min(need, Math.max(0, l.freeChairs))
    if (headcount <= 0) {
      flashNotice('Meja penuh — tidak ada kursi kosong')
      return
    }
    const res = await seatGuestAtTable({ chairs, guests, tables }, g.id, tableId, { headcount })
    if (!res.ok) {
      flashNotice(res.message)
      return
    }
    const over = l.people + headcount - l.table.capacity
    flashNotice(over > 0 ? `${res.message} (kelebihan +${over} kursi)` : res.message)
  }

  const seatToLoose = async (g: Guest) => {
    const targetRow = activeLooseRow
    const availableSeats = targetRow ? targetRow.freeSeats : looseSummary.freeSeats
    if (availableSeats <= 0) {
      flashNotice(
        targetRow
          ? `${targetRow.label} penuh — pilih baris lain atau lepas tamu lain`
          : 'Semua kursi tanpa meja penuh — tambah kursi lewat + Meja / Kursi atau lepas tamu lain',
      )
      return
    }
    const need = seatsShortOf(chairs, g)
    const res = await seatGuestAtLooseChairs(
      { chairs, guests, tables },
      g.id,
      roomFilter === 'all' ? null : roomFilter,
      { headcount: need, chairIds: targetRow?.chairIds },
    )
    flashNotice(res.message)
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

  const openMovePick = (guest: Guest, fromTableId: string | null) => {
    const maxCount = Math.max(1, countGuestSeatsOnTable(chairs, guest.id, fromTableId))
    setMovePick({ guest, fromTableId, maxCount, count: maxCount })
  }

  const confirmMovePickToTable = async (destTableId: string, destRemaining: number) => {
    if (!movePick) return
    const n = Math.min(movePick.count, Math.max(0, destRemaining))
    if (n <= 0) {
      flashNotice('Meja tujuan penuh')
      return
    }
    const pick = movePick
    setMovePick(null)
    const res = await moveGuestTablePortion(
      { chairs, guests, tables },
      pick.guest.id,
      pick.fromTableId,
      destTableId,
      n,
    )
    flashNotice(res.message)
  }

  const renderMovePickPanel = (fromTableId: string | null, excludeTableId?: string) => {
    if (!movePick || movePick.fromTableId !== fromTableId) return null
    return (
      <div className="space-y-2 rounded-xl border border-primary-solid/35 bg-primary-bg/25 p-2.5">
        {movePick.maxCount > 1 && (
          <Stepper
            label="Jumlah dipindah"
            value={movePick.count}
            min={1}
            max={movePick.maxCount}
            onChange={(count) => setMovePick((cur) => (cur ? { ...cur, count } : cur))}
          />
        )}
        <p className="text-xs font-bold text-ink">Pindahkan {fullName(movePick.guest)} ke:</p>
        <div className="flex flex-wrap gap-1.5">
          {loads
            .filter((dest) => dest.table.id !== excludeTableId && dest.table.id !== fromTableId)
            .map((dest) => {
              // Sisa = kursi FISIK yang kosong (Denah), bukan kapasitas meja.
              const cap = dest.freeChairs
              const disabled = cap <= 0
              return (
                <button
                  key={dest.table.id}
                  type="button"
                  disabled={disabled}
                  onClick={() => void confirmMovePickToTable(dest.table.id, cap)}
                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-line bg-surface px-3 py-1 text-xs font-bold text-ink hover:border-primary-solid hover:bg-subtle disabled:opacity-40"
                >
                  <span>{dest.table.name}</span>
                  <span
                    className={`rounded-full px-1.5 py-0.5 text-[10px] tabular-nums ${
                      cap <= 0 ? 'bg-warn-bg text-warn-text' : 'bg-primary-bg text-primary-text'
                    }`}
                  >
                    sisa {Math.max(0, cap)} kursi
                  </span>
                </button>
              )
            })}
        </div>
      </div>
    )
  }

  return (
    <div
      className={`mx-auto flex h-full min-h-0 w-full max-w-[1600px] flex-col gap-2.5 overflow-hidden md:landscape:grid md:landscape:grid-cols-[minmax(0,0.9fr)_minmax(0,1.18fr)] md:landscape:gap-4 lg:grid lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.18fr)] lg:gap-4`}
    >
      {/* Navigasi Potret: pisahkan Daftar Meja & Kursi vs Belum Dapat Kursi tanpa gulir panjang */}
      <div
        className="grid shrink-0 grid-cols-2 gap-1 rounded-xl border border-line bg-surface p-1 shadow-soft md:landscape:hidden lg:hidden"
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
                {activeLooseRow
                  ? `Kursi Tanpa Meja · ${activeLooseRow.label}`
                  : isLooseActive
                    ? 'Kursi Tanpa Meja'
                    : active?.table.name}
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

        {/* Cari + satu tombol Filter: tipe, kategori, dan kehadiran jadi satu
            kelompok yang dibuka bersama, agar baris pencarian tidak meluap di
            lanskap tablet (pola sama dengan layar Pintu). */}
        <div className="space-y-2">
          <div className="flex items-center gap-2">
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
              className={`btn-soft relative !min-h-[42px] shrink-0 !px-3 text-sm font-bold ${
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
            <div className="grid grid-cols-2 gap-2 border-t border-line/80 pt-2 sm:grid-cols-3">
              <SelectDropdown
                value={guestTierFilter}
                onChange={setGuestTierFilter}
                ariaLabel="Filter tipe tamu"
                compact
                className="min-w-0"
                options={guestTierFilterOptions}
              />
              <SelectDropdown
                value={guestCategoryTab}
                onChange={setGuestCategoryTab}
                ariaLabel="Filter kategori tamu"
                compact
                className="min-w-0"
                options={guestCategoryFilterOptions}
              />
              <SelectDropdown<GuestAttendanceFilter>
                value={guestAttendanceFilter}
                onChange={setGuestAttendanceFilter}
                ariaLabel="Filter kehadiran"
                compact
                className="min-w-0"
                options={guestAttendanceFilterOptions}
              />
            </div>
          )}
        </div>

        <div className="-mx-4 -mb-4 min-h-0 flex-1 overflow-y-auto overflow-x-hidden border-t border-line [overscroll-behavior:contain]">
          {filteredUnassigned.length > 0 ? (
            <div className="divide-y divide-line/80">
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
                  className="cv-row flex min-h-[64px] w-full select-none items-center gap-3 bg-surface px-4 py-2.5 text-left transition-colors hover:bg-subtle/60 active:bg-subtle"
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
                      <p className="text-xs font-semibold tabular-nums text-mute">
                        {seatsShortOf(chairs, g)} orang butuh kursi
                      </p>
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
            </div>
          ) : (
            <div className="p-4">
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
            </div>
          )}
        </div>
      </section>

      {/* Kanan: Pencarian & Daftar Meja */}
      <section
        className={`relative min-w-0 flex-col gap-2.5 md:landscape:flex md:landscape:min-h-0 md:landscape:gap-3 lg:flex lg:min-h-0 lg:gap-3 ${
          portraitSection === 'meja' ? 'flex min-h-0 flex-1' : 'hidden'
        }`}
        aria-label="Daftar meja"
      >
        {/* Tajuk & kontrol lanskap (disembunyikan di potret agar tombol Ringkas Semua tidak mendorong tata letak ke bawah) */}
        <div className="hidden shrink-0 flex-wrap items-center justify-between gap-2 md:landscape:flex lg:flex">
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
                className="btn-soft !min-h-[42px] !px-3.5 text-sm"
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
              <Plus size={18} aria-hidden /> Meja / Kursi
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
            <button
              type="button"
              aria-label="Tambah meja atau kursi"
              className="btn-primary !min-h-[42px] shrink-0 !px-3 text-xs font-bold"
              onClick={() => setEditing('new')}
            >
              <Plus size={17} aria-hidden /> Tambah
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

        {/* Potret: Pemilih Daftar Meja lega + baris subjudul tinggi tetap (nol pergeseran tata letak) */}
        {(filteredLoads.length > 0 || looseSummary.showCard) && (
          <div className="shrink-0 space-y-2 md:landscape:hidden lg:hidden">
            <div
              ref={portraitRailRef}
              className="flex w-full min-w-0 max-w-full snap-x snap-mandatory gap-2.5 overflow-x-auto scroll-pl-1 px-1 py-1.5 [overscroll-behavior-x:contain] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
              role="tablist"
              aria-label="Pemilih cepat daftar meja"
            >
              {(filteredLoads.length > 1 || (filteredLoads.length >= 1 && looseSummary.showCard)) && (
                <button
                  type="button"
                  role="tab"
                  aria-selected={isShowingAllPortrait}
                  aria-label={`Tampilkan semua meja (${filteredLoads.length})`}
                  onClick={() => {
                    setPortraitShowAll(true)
                    setActiveId(null)
                    portraitRailRef.current?.scrollTo({ left: 0, behavior: 'smooth' })
                  }}
                  className={`inline-flex min-h-[48px] shrink-0 snap-start items-center gap-2 rounded-xl border px-4 py-2 text-sm font-bold transition-[transform,background-color,border-color,color] duration-[120ms] active:scale-[0.97] ${
                    isShowingAllPortrait
                      ? 'border-primary-solid bg-primary-solid text-white shadow-soft'
                      : 'border-line bg-surface text-ink hover:bg-subtle'
                  }`}
                >
                  <span className="whitespace-nowrap">Semua</span>
                  <span
                    className={`rounded-full px-2 py-0.5 text-xs font-extrabold tabular-nums ${
                      isShowingAllPortrait ? 'bg-white/20 text-white' : 'bg-subtle text-mute'
                    }`}
                  >
                    {filteredLoads.length}
                  </span>
                </button>
              )}
              {looseSummary.showCard && (
                <button
                  type="button"
                  role="tab"
                  aria-selected={!isShowingAllPortrait && portraitSelectedId === LOOSE_TARGET_ID}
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
                  className={`relative inline-flex min-h-[48px] shrink-0 snap-start items-center gap-2.5 overflow-hidden rounded-xl border px-4 py-2 text-left text-sm font-bold transition-[transform,background-color,border-color,color] duration-[120ms] active:scale-[0.97] ${
                    !isShowingAllPortrait && portraitSelectedId === LOOSE_TARGET_ID
                      ? 'border-primary-solid/60 bg-primary-bg/70 text-primary-text shadow-soft'
                      : 'border-dashed border-primary-solid/45 bg-surface text-ink hover:bg-subtle'
                  }`}
                >
                  <Armchair size={16} className="shrink-0 text-primary-text" aria-hidden />
                  <span className="max-w-[10rem] truncate">Kursi Tanpa Meja</span>
                  <span className="rounded-full bg-canvas px-2 py-0.5 text-xs font-bold tabular-nums text-mute">
                    {looseSummary.occupiedSeats}/{looseSummary.totalSeats}
                  </span>
                </button>
              )}
              {filteredLoads.map((l) => {
                const selectedPortrait = !isShowingAllPortrait && portraitSelectedId === l.table.id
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
                    className={`relative inline-flex min-h-[48px] shrink-0 snap-start items-center gap-2.5 overflow-hidden rounded-xl border px-4 py-2 text-left text-sm font-bold transition-[transform,background-color,border-color,color] duration-[120ms] active:scale-[0.97] ${
                      selectedPortrait
                        ? 'border-primary-solid/60 bg-primary-bg/70 text-primary-text shadow-soft'
                        : 'border-line bg-surface text-ink hover:bg-subtle'
                    }`}
                  >
                    <span className="max-w-[10.5rem] truncate">{l.table.name}</span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-xs font-bold tabular-nums ${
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

            {/* Baris konteks tinggi tetap (h-9): Ringkas Semua hidup di sini tanpa pernah menggeser bar pencarian/rail */}
            <div className="flex h-9 items-center justify-between gap-2 px-1">
              <span className="min-w-0 truncate text-xs font-semibold text-mute tabular-nums">
                {isShowingAllPortrait
                  ? `Menampilkan semua meja (${filteredLoads.length})`
                  : portraitSelectedTable
                    ? `${portraitSelectedTable.table.name} · ${portraitSelectedTable.people}/${portraitSelectedTable.table.capacity} kursi`
                    : 'Kursi Tanpa Meja'}
              </span>
              {isShowingAllPortrait ? (
                <button
                  type="button"
                  onClick={toggleAllCollapsed}
                  className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-xl border border-line bg-surface px-3 text-xs font-bold text-ink transition-[transform,background-color] duration-[120ms] hover:bg-subtle active:scale-[0.97]"
                >
                  {allCollapsed ? (
                    <>
                      <ChevronsUpDown size={15} aria-hidden /> Buka Semua
                    </>
                  ) : (
                    <>
                      <ChevronsDownUp size={15} aria-hidden /> Ringkas Semua
                    </>
                  )}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setPortraitShowAll(true)
                    setActiveId(null)
                  }}
                  className="inline-flex h-9 shrink-0 items-center rounded-xl px-2.5 text-xs font-bold text-primary-text transition-colors hover:bg-primary-bg/50"
                >
                  Lihat semua
                </button>
              )}
            </div>
          </div>
        )}

        {/* Umpan balik potret melayang agar tidak pernah mendorong daftar ke bawah */}
        {inlineNotice && (
          <div className="pointer-events-none absolute inset-x-2 top-2 z-30 flex justify-center md:landscape:hidden lg:hidden">
            <div
              role="status"
              className="floor-island pointer-events-auto inline-flex max-w-full items-center gap-2 rounded-full bg-surface px-3.5 py-1.5 text-xs font-bold text-primary-text"
            >
              <span className="truncate">{inlineNotice.text}</span>
              {inlineNotice.undo && (
                <button
                  type="button"
                  onClick={async () => {
                    const fn = inlineNotice.undo
                    setInlineNotice(null)
                    await fn?.()
                  }}
                  className="shrink-0 underline underline-offset-2"
                >
                  Batalkan
                </button>
              )}
              <button
                type="button"
                aria-label="Tutup pemberitahuan"
                onClick={() => setInlineNotice(null)}
                className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-mute hover:bg-subtle hover:text-ink"
              >
                <X size={13} aria-hidden />
              </button>
            </div>
          </div>
        )}

        {/* Dialog Modal Terpadu Tambah (Meja | Kursi Mandiri) atau Ubah Meja */}
        {editing === 'new' && (
          <Suspense fallback={null}>
            <AddSeatingModal
              rooms={rooms}
              defaultRoomId={roomFilter !== 'all' ? roomFilter : (rooms[0]?.id ?? DEFAULT_ROOM_ID)}
              onClose={() => setEditing(null)}
              onSaved={(msg) => {
                setEditing(null)
                flashNotice(msg)
              }}
            />
          </Suspense>
        )}
        {editing !== null && editing !== 'new' && (
          <EditTableModal
            key={editing.id}
            table={editing}
            rooms={rooms}
            defaultRoomId={roomFilter !== 'all' ? roomFilter : (rooms[0]?.id ?? DEFAULT_ROOM_ID)}
            onClose={() => setEditing(null)}
            onSaved={(msg) => {
              setEditing(null)
              flashNotice(msg)
            }}
          />
        )}

        {dragSeatConfirm && (
          <Modal
            title="Konfirmasi penempatan"
            onClose={() => setDragSeatConfirm(null)}
            dismissOnBackdrop
            footer={
              <div className="flex flex-wrap justify-end gap-2">
                <button type="button" className="btn-soft" onClick={() => setDragSeatConfirm(null)}>
                  Batal
                </button>
                <button
                  type="button"
                  className="btn-primary"
                  onClick={() => {
                    const pick = dragSeatConfirm
                    setDragSeatConfirm(null)
                    void placeGuestHeadcount(pick.guest, pick.destTableId, pick.headcount)
                  }}
                >
                  Pindahkan {dragSeatConfirm.headcount} orang
                </button>
              </div>
            }
          >
            <p className="text-sm text-ink">
              <strong>{dragSeatConfirm.destName}</strong> hanya tersisa{' '}
              <span className="tabular-nums">{dragSeatConfirm.headcount}</span> kursi. Pindahkan{' '}
              <span className="tabular-nums">{dragSeatConfirm.headcount}</span> dari{' '}
              <span className="tabular-nums">{dragSeatConfirm.need}</span> orang ke{' '}
              {dragSeatConfirm.destName}?
            </p>
          </Modal>
        )}

        {/* Mode Pilih: di potret tampil sebagai bar melayang di bawah (tidak mendorong kartu). */}
        <div className="pointer-events-none fixed inset-x-3 bottom-[calc(5.75rem+env(safe-area-inset-bottom))] z-40 md:landscape:hidden lg:hidden">
          <div className="pointer-events-auto">
            {isLooseActive ? (
              <div
                className="relative flex min-h-[54px] items-center gap-2 overflow-hidden rounded-xl border border-primary-solid/40 bg-surface py-2 pl-4 pr-3 text-primary-text shadow-island"
                role="status"
              >
                <span aria-hidden className="absolute inset-y-0 left-0 w-[3.5px] bg-primary-solid" />
                <Armchair size={18} className="shrink-0" aria-hidden />
                <p className="min-w-0 flex-1 text-xs font-semibold text-ink">
                  Mode Pilih:{' '}
                  <span className="font-bold text-primary-text">
                    {activeLooseRow ? `Kursi Tanpa Meja · ${activeLooseRow.label}` : 'Kursi Tanpa Meja'}
                  </span>
                  <span className="ml-1 font-normal tabular-nums text-mute">
                    (sisa {activeLooseRow ? activeLooseRow.freeSeats : looseSummary.freeSeats} dudukan kosong)
                  </span>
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
                className="relative flex min-h-[54px] items-center gap-2 overflow-hidden rounded-xl border border-primary-solid/40 bg-surface py-2 pl-4 pr-3 text-primary-text shadow-island"
                role="status"
              >
                <span aria-hidden className="absolute inset-y-0 left-0 w-[3.5px] bg-primary-solid" />
                <CheckCircle2 size={18} className="shrink-0" aria-hidden />
                <p className="min-w-0 flex-1 text-xs font-semibold text-ink">
                  Mode Pilih: <span className="font-bold text-primary-text">{active.table.name}</span>
                  <span className="ml-1 font-normal tabular-nums text-mute">(sisa {Math.max(0, active.remaining)} kursi)</span>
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

        {/* Lanskap/lebar: status tetap sebaris dengan aksen bilah kiri khas NERO. */}
        <div className="hidden md:landscape:block lg:block">
          {isLooseActive ? (
            <div
              className="relative flex min-h-[52px] shrink-0 items-center gap-3 overflow-hidden rounded-xl border border-primary-solid/40 bg-primary-bg/65 py-2 pl-4 pr-3.5 text-primary-text"
              role="status"
            >
              <span aria-hidden className="absolute inset-y-0 left-0 w-[3.5px] bg-primary-solid" />
              <Armchair size={18} className="shrink-0" aria-hidden />
              <p className="min-w-0 flex-1 text-sm font-semibold">
                Mode Pilih:{' '}
                <span className="font-bold">
                  {activeLooseRow ? `Kursi Tanpa Meja · ${activeLooseRow.label}` : 'Kursi Tanpa Meja'}
                </span>
                <span className="ml-1 font-normal tabular-nums">
                  (sisa {activeLooseRow ? activeLooseRow.freeSeats : looseSummary.freeSeats} dudukan kosong)
                </span>
              </p>
              <button
                type="button"
                className="btn-soft !min-h-[36px] shrink-0 !px-3 text-xs"
                onClick={() => setActiveId(null)}
              >
                <X size={15} aria-hidden /> Selesai
              </button>
            </div>
          ) : active ? (
            <div
              className="relative flex min-h-[52px] shrink-0 items-center gap-3 overflow-hidden rounded-xl border border-primary-solid/40 bg-primary-bg/65 py-2 pl-4 pr-3.5 text-primary-text"
              role="status"
            >
              <span aria-hidden className="absolute inset-y-0 left-0 w-[3.5px] bg-primary-solid" />
              <CheckCircle2 size={18} className="shrink-0" aria-hidden />
              <p className="min-w-0 flex-1 text-sm font-semibold">
                Mode Pilih: <span className="font-bold">{active.table.name}</span>
                <span className="ml-1 font-normal tabular-nums">(sisa {Math.max(0, active.remaining)} kursi)</span>
              </p>
              <button
                type="button"
                className="btn-soft !min-h-[36px] shrink-0 !px-3 text-xs"
                onClick={() => setActiveId(null)}
              >
                <X size={15} aria-hidden /> Selesai
              </button>
            </div>
          ) : (
            (tables.length > 0 || looseSummary.showCard) &&
            !editing && (
              <p className="flex min-h-[52px] items-center rounded-xl border border-line/75 bg-subtle/65 px-4 py-2 text-xs font-medium text-mute">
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
            const hiddenInPortrait =
              !portraitShowAll && portraitSelectedId !== null && portraitSelectedId !== LOOSE_TARGET_ID
            const isLooseTarget = dragging?.targetTableId === LOOSE_TARGET_ID
            const loosePct =
              looseSummary.totalSeats > 0
                ? Math.min(1, looseSummary.occupiedSeats / looseSummary.totalSeats)
                : 0
            return (
              <div
                data-drop-bucket={LOOSE_TARGET_ID}
                className={`relative overflow-hidden rounded-xl border border-dashed shadow-soft transition-colors ${
                  hiddenInPortrait ? 'hidden md:landscape:block lg:block' : ''
                } ${
                  isLooseTarget
                    ? 'border-primary-solid bg-primary-bg/25'
                    : isLooseActive
                      ? 'border-primary-solid/55 bg-primary-bg/15'
                      : 'border-primary-solid/40 bg-surface'
                }`}
              >
                {(isLooseActive || isLooseTarget) && (
                  <span aria-hidden className="absolute inset-y-0 left-0 z-10 w-[3.5px] bg-primary-solid" />
                )}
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
                          <span className="inline-flex items-center rounded-full border border-dashed border-primary-solid/50 bg-surface px-2 py-0.5 text-[11px] font-bold text-primary-text tabular-nums">
                            {looseSummary.rowGroups.length > 1
                              ? `Kursi Saja · ${looseSummary.rowGroups.length} kelompok`
                              : 'Kursi Saja'}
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
                  <div className="mt-2.5 border-t border-line">
                    {looseSummary.rowSections.length > 0 ? (
                      <div className="divide-y divide-line">
                        {looseSummary.rowSections.map(({ group, visibleEntries: rowEntries }) => {
                          const rowTargetId = `${LOOSE_ROW_PREFIX}${group.key}`
                          const isRowSelected = activeId === rowTargetId
                          const isRowDrop = dragging?.targetTableId === rowTargetId
                          const rowFull = group.totalSeats > 0 && group.freeSeats === 0
                          return (
                            <div
                              key={group.key}
                              data-drop-bucket={rowTargetId}
                              className={`relative transition-colors ${
                                isRowDrop || isRowSelected ? 'bg-primary-bg/20' : 'bg-surface'
                              }`}
                            >
                              {(isRowDrop || isRowSelected) && (
                                <span aria-hidden className="absolute inset-y-0 left-0 z-10 w-[3px] bg-primary-solid" />
                              )}
                              <button
                                type="button"
                                aria-pressed={isRowSelected}
                                onClick={() => {
                                  if (isRowSelected) {
                                    setActiveId(null)
                                  } else if (group.freeSeats > 0) {
                                    setActiveId(rowTargetId)
                                  } else {
                                    flashNotice(`${group.label} sudah penuh — pilih baris lain atau lepas tamu`)
                                  }
                                }}
                                className="flex min-h-[44px] w-full select-none items-center justify-between gap-2 px-4 py-2.5 text-left transition-colors hover:bg-subtle/50"
                              >
                                <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
                                  <span className="text-sm font-bold text-ink">{group.label}</span>
                                  <span className="text-[11px] font-semibold text-mute tabular-nums">
                                    {group.seatMixSummary}
                                  </span>
                                  <span className="text-[11px] font-medium text-mute tabular-nums">
                                    · {group.occupiedSeats}/{group.totalSeats} dudukan
                                  </span>
                                </div>
                                <span
                                  className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-bold tabular-nums ${
                                    rowFull
                                      ? 'bg-primary-bg text-primary-text'
                                      : isRowSelected
                                        ? 'bg-primary-solid text-white'
                                        : 'bg-canvas text-primary-text ring-1 ring-primary-solid/25'
                                  }`}
                                >
                                  {rowFull ? 'Penuh' : isRowSelected ? 'Dipilih' : `Sisa ${group.freeSeats}`}
                                </span>
                              </button>

                              {rowEntries.length > 0 && (
                                <ul className="divide-y divide-line/70 border-t border-line/70 bg-canvas/35">
                                  {rowEntries.map(({ guest: g, seatsInRow, rowChairSummary, roomLabels }) => {
                                    const isMovingThis = movePick?.guest.id === g.id && movePick.fromTableId === null
                                    return (
                                      <li key={`${group.key}:${g.id}`} className="space-y-2 px-4 py-2.5 transition-colors hover:bg-subtle/40">
                                        <div className="flex min-h-[40px] flex-wrap items-center gap-2">
                                          <div className="min-w-0 flex-1">
                                            <div className="flex flex-wrap items-center gap-1.5">
                                              <p className="truncate text-sm font-bold text-ink">{fullName(g)}</p>
                                              {g.isVip && (
                                                <span className="inline-flex items-center gap-0.5 rounded-full bg-vip-bg px-1.5 py-0.5 text-[10px] font-bold text-vip-text">
                                                  <Crown size={10} aria-hidden /> VIP
                                                </span>
                                              )}
                                            </div>
                                            <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-mute tabular-nums">
                                              <span>{seatsInRow} org</span>
                                              <span>·</span>
                                              <span className="inline-flex items-center gap-1 font-semibold text-primary-text">
                                                <Armchair size={12} aria-hidden /> {rowChairSummary}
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
                                            onChange={(next) => setGuestSeated(g.id, next)}
                                          />
                                          <div className="flex shrink-0 items-center gap-0.5">
                                            <button
                                              type="button"
                                              aria-expanded={isMovingThis}
                                              className={`inline-flex min-h-[36px] items-center gap-1 rounded-lg border px-2 text-[11px] font-semibold transition-colors active:scale-[0.97] ${
                                                isMovingThis
                                                  ? 'border-primary-solid/45 bg-primary-bg text-primary-text'
                                                  : 'border-transparent bg-transparent text-mute hover:border-line hover:bg-subtle hover:text-ink'
                                              }`}
                                              onClick={() => {
                                                if (isMovingThis) setMovePick(null)
                                                else openMovePick(g, null)
                                              }}
                                            >
                                              <ArrowRightLeft size={13} aria-hidden /> Pindah
                                            </button>
                                            <button
                                              type="button"
                                              className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-transparent bg-transparent px-2 text-[11px] font-semibold text-mute transition-colors hover:border-line hover:bg-subtle hover:text-absent-text active:scale-[0.97]"
                                              onClick={async () => {
                                                const res = await unseatGuestFromTable({ chairs, guests, tables }, g.id, null)
                                                flashNotice(res.message)
                                              }}
                                            >
                                              <UserMinus size={13} aria-hidden /> Lepas
                                            </button>
                                          </div>
                                        </div>

                                        {isMovingThis && renderMovePickPanel(null)}
                                      </li>
                                    )
                                  })}
                                </ul>
                              )}
                            </div>
                          )
                        })}
                      </div>
                    ) : (
                      <p className="px-4 py-3 text-xs text-mute">
                        Tidak ada baris kursi mandiri yang cocok.
                      </p>
                    )}

                    {looseSummary.entries.length === 0 && looseSummary.freeSeats > 0 && (
                      <p className="border-t border-line/70 px-4 py-2 text-[11px] font-medium text-mute">
                        Ketuk baris di atas lalu ketuk tamu di kiri untuk menempatkan 1-ketukan.
                      </p>
                    )}
                  </div>
                )}
              </div>
            )
          })()}

          {looseSummary.showCard && filteredLoads.length > 0 && (
            <div className={`items-center gap-2 pt-1 ${isShowingAllPortrait ? 'flex' : 'hidden md:landscape:flex lg:flex'}`}>
              <span className="text-[11px] font-extrabold text-mute">
                Daftar Meja ({filteredLoads.length})
              </span>
              <span className="h-px flex-1 bg-line" aria-hidden />
            </div>
          )}
          {filteredLoads.map((l) => {
            const isActive = l.table.id === activeId
            const isCollapsed = collapsedIds.has(l.table.id) && !tableQuery.trim()
            const hiddenInPortrait =
              !portraitShowAll && portraitSelectedId !== null && portraitSelectedId !== l.table.id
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
                className={`card relative overflow-hidden transition-colors ${
                  hiddenInPortrait ? 'hidden md:landscape:block lg:block' : ''
                } ${
                  isActive
                    ? 'border-primary-solid/55 bg-primary-bg/15'
                    : dragging?.targetTableId === l.table.id
                      ? 'border-primary-solid bg-primary-bg/25'
                      : ''
                }`}
              >
                {(isActive || dragging?.targetTableId === l.table.id) && (
                  <span aria-hidden className="absolute inset-y-0 left-0 z-10 w-[3.5px] bg-primary-solid" />
                )}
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
                        {tableMixSummaryById.has(l.table.id) && (
                          <>
                            <span>·</span>
                            <span className="font-semibold text-primary-text">{tableMixSummaryById.get(l.table.id)}</span>
                          </>
                        )}
                        <span>·</span>
                        <span>{l.guests.length} undangan</span>
                      </p>
                    </div>

                    {l.remaining < 0 ? (
                      <OverCapacity by={-l.remaining} />
                    ) : l.table.capacity === 0 ? (
                      <span className="pill border border-dashed border-line bg-canvas text-mute">Meja saja</span>
                    ) : l.remaining === 0 ? (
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
                    <ul className="mt-2.5 divide-y divide-line/80 border-t border-line">
                      {l.visibleGuests.map(({ guest: g, seatsHere }) => {
                        const isMovingThis =
                          movePick?.guest.id === g.id && movePick.fromTableId === l.table.id
                        return (
                          <li
                            key={g.id}
                            className="space-y-2 px-4 py-2.5 transition-colors hover:bg-subtle/35"
                          >
                            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
                              <div className="min-w-0 flex-1">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <p className="truncate text-sm font-bold text-ink xl:text-base">{fullName(g)}</p>
                                  <MetaText>{seatsHere} org</MetaText>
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
                                    onChange={(next) => setGuestSeated(g.id, next)}
                                  />
                                ) : (
                                  canCheckIn && (
                                    <button
                                      type="button"
                                      onClick={() => quickCheckIn(g)}
                                      className="inline-flex min-h-[34px] items-center gap-1 rounded-xl bg-primary-bg px-2.5 text-[11px] font-extrabold text-primary-text transition-colors hover:brightness-95"
                                    >
                                      <UserCheck size={13} aria-hidden /> Tandai Hadir
                                    </button>
                                  )
                                ))}
                              <div className="flex shrink-0 items-center gap-0.5">
                                <button
                                  type="button"
                                  aria-expanded={isMovingThis}
                                  aria-label={`Pindahkan ${fullName(g)}`}
                                  title="Pindah ke meja lain"
                                  className={`inline-flex min-h-[36px] items-center gap-1 rounded-lg border px-2 text-[11px] font-semibold transition-colors active:scale-[0.97] ${
                                    isMovingThis
                                      ? 'border-primary-solid/45 bg-primary-bg text-primary-text'
                                      : 'border-transparent bg-transparent text-mute hover:border-line hover:bg-subtle hover:text-ink'
                                  }`}
                                  onClick={() => {
                                    if (isMovingThis) setMovePick(null)
                                    else openMovePick(g, l.table.id)
                                  }}
                                >
                                  <ArrowRightLeft size={13} aria-hidden />
                                  <span className="hidden sm:inline">Pindah</span>
                                </button>
                                <button
                                  type="button"
                                  aria-label={`Lepas kursi ${fullName(g)}`}
                                  title="Kosongkan kursi tamu di meja ini saja"
                                  className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-transparent bg-transparent px-2 text-[11px] font-semibold text-mute transition-colors hover:border-line hover:bg-subtle hover:text-absent-text active:scale-[0.97]"
                                  onClick={async () => {
                                    const res = await unseatGuestFromTable(
                                      { chairs, guests, tables },
                                      g.id,
                                      l.table.id,
                                    )
                                    flashNotice(res.message)
                                  }}
                                >
                                  <UserMinus size={13} aria-hidden />
                                  <span className="hidden sm:inline">Lepas</span>
                                </button>
                              </div>
                            </div>

                            {renderMovePickPanel(l.table.id, l.table.id)}
                          </li>
                        )
                      })}
                      {l.guests.length === 0 && (
                        <li className="px-4 py-3 text-sm text-mute">Belum ada tamu di meja ini.</li>
                      )}
                      {l.guests.length > 0 && l.visibleGuests.length === 0 && (
                        <li className="px-4 py-3 text-xs font-semibold text-mute">
                          Tidak ada tamu yang cocok dengan filter status duduk di meja ini.
                        </li>
                      )}
                    </ul>

                    <div className="flex flex-wrap items-center justify-end gap-1.5 border-t border-line/70 bg-canvas/35 px-4 py-2">
                      <button
                        type="button"
                        className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-transparent px-2.5 text-xs font-semibold text-mute transition-colors hover:border-line hover:bg-surface hover:text-ink active:scale-[0.97]"
                        onClick={() => setEditing(l.table)}
                      >
                        <Pencil size={14} aria-hidden /> Ubah Meja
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
                          className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-transparent px-2.5 text-xs font-semibold text-mute transition-colors hover:border-warn-text/30 hover:bg-warn-bg hover:text-warn-text active:scale-[0.97]"
                          onClick={() => setConfirmDeleteTableId(l.table.id)}
                        >
                          <Trash2 size={14} aria-hidden /> Hapus Meja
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
                  : 'Ketuk + Meja / Kursi untuk membuat meja atau baris kursi mandiri pertama.'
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
              : dragging.targetTableId?.startsWith(LOOSE_ROW_PREFIX)
                ? (looseSummary.rowGroups.find((rg) => rg.key === dragging.targetTableId?.slice(LOOSE_ROW_PREFIX.length))?.label ?? 'Kursi Tanpa Meja')
                : dragging.targetTableId
                  ? (tables.find((t) => t.id === dragging.targetTableId)?.name ?? 'Meja')
                  : 'Ke meja mana?'}
          </span>
        </div>
      )}
    </div>
  )
}

function EditTableModal({
  table,
  rooms,
  defaultRoomId,
  onClose,
  onSaved,
}: {
  table: SeatTable
  rooms: { id: string; name: string }[]
  defaultRoomId: string
  onClose: () => void
  onSaved: (msg: string) => void
}) {
  const [name, setName] = useState(table.name)
  const [shape, setShape] = useState<TableShape>(table.shape ?? 'round')
  const [unitCount, setUnitCount] = useState(table.capacity)
  const [roomId, setRoomId] = useState(table.roomId || defaultRoomId)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const roomOpts: SelectOption<string>[] = useMemo(
    () => rooms.map((r) => ({ value: r.id, label: r.name })),
    [rooms],
  )

  return (
    <Modal
      wide
      dismissOnBackdrop={false}
      title={`Ubah ${table.name}`}
      onClose={onClose}
      footer={
        <div className="flex justify-end gap-2">
          <button type="button" className="btn-soft !min-h-[42px] !px-4 text-sm" onClick={onClose}>
            Batal
          </button>
          <button
            type="submit"
            form="edit-table-form"
            className="btn-primary !min-h-[42px] !px-5 text-sm"
            disabled={!name.trim() || busy}
          >
            <Check size={16} aria-hidden /> {busy ? 'Menyimpan…' : 'Simpan Perubahan'}
          </button>
        </div>
      }
    >
      <form
        id="edit-table-form"
        onSubmit={async (e) => {
          e.preventDefault()
          if (!name.trim() || busy) return
          setBusy(true)
          setError(null)
          try {
            await saveTable({ name, capacity: unitCount, shape, roomId }, table.id)
            setBusy(false)
          } catch (err) {
            setBusy(false)
            setError(err instanceof Error ? err.message : 'Gagal menyimpan perubahan meja')
            return
          }
          onSaved(`Meja ${name.trim()} diperbarui`)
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
                  className={`flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl border px-3 text-xs font-bold transition-colors sm:text-sm ${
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

        <div className="rounded-2xl border border-line bg-canvas/70 p-3.5">
          <span className="mb-1.5 block text-xs font-bold text-ink">Total Kapasitas Dudukan</span>
          <Stepper min={0} max={120} value={unitCount} onChange={setUnitCount} label="Total kapasitas dudukan" />
        </div>

        {error && (
          <p role="alert" className="rounded-xl bg-warn-bg px-3.5 py-2 text-sm font-semibold text-warn-text">
            {error}
          </p>
        )}
      </form>
    </Modal>
  )
}
