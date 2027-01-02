/**
 * Layar Pintu — meja registrasi.
 *
 * Dirancang untuk antrean nyata: 300–800 tamu, keluarga datang bergelombang,
 * nama panjang bergelar, venue ramai dan redup.
 *
 * Dua panel di layar yang sama:
 * 1. Daftar tamu — cari, filter, pilih.
 * 2. Panel check-in — konfirmasi jumlah, catat hadir, batalkan.
 * Pemindai kode batang (keyboard-wedge) diperlakukan sebagai kata kunci pencarian.
 */
import { lazy, Suspense, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Crown,
  History,
  Loader2,
  MapPin,
  QrCode,
  RotateCcw,
  Undo2,
  UserPlus,
  UserX,
  Users,
  Wand2,
  X,
} from 'lucide-react'
import {
  checkIn,
  deleteGuest,
  setGuestAttendance,
  undoCheckIn,
  useArrivals,
  useCategories,
  useChairs,
  useDefaultTierId,
  useEvent,
  useEventSnapshot,
  useFloorBlocks,
  useGuests,
  useRooms,
  useTables,
  useTiers,
  type Chair,
  type Guest,
  type SeatTable,
} from '../data/repository'
import { createWalkIn, seatGuestAtLooseChairs, seatGuestAtTable, seatGuestOnChair } from '../data/actions'
import { useTapGuard } from '../lib/useTapGuard'
import { getChairFreeSlotCount } from '../data/geometry'
import { useCan } from '../lib/permissions'
import {
  MEJA_REGIS_MAX_VISIBLE_ROWS,
  buildGuestSearchIndex,
  computeStats,
  computeTableLoads,
  fullName,
  greetingAddress,
  matchesPreparedGuestQuery,
  prepareGuestSearchQuery,
  type TableLoad,
} from '../lib/guests'
import { formatTime, relativeTime } from '../lib/format'
import { scanner, type ScannerSource } from '../services/scanner'
import { resolveEventVanitySlug } from '../lib/invitationUrl'
import {
  DEFAULT_DOUBLE_SCAN_WINDOW_MS,
  createCheckInIdempotencyGuard,
  formatAlreadyCheckedInLabel,
  parseGuestQrPayload,
} from '../lib/qrPipeline'
import type { CameraStatus, DockPill, ScanBanner } from '../components/CameraQrScanner'

const CameraQrScanner = lazy(() => import('../components/CameraQrScanner'))
import { CategoryBadge, MetaText, TierBadge, AttendanceBadge, PaxCountBadge } from '../components/badges'
import {
  EmptyState,
  EventStatsStrip,
  SearchBar,
  SelectDropdown,
  Stepper,
  TableBadge,
  type StatStripItem,
} from '../components/ui'
import { SeatIcon } from '../icons'
import type { Tab } from '../components/AppChrome'

type StatusFilter = 'all' | 'pending' | 'arrived' | 'absent'
const ALL = 'all'
const PORTRAIT_TABLET_MEDIA_QUERY = '(orientation: portrait) and (max-width: 1024px)'
const ID_NUMERIC_COLLATOR = new Intl.Collator('id', { numeric: true })
const EMPTY_TABLE_LOADS: TableLoad[] = []
const MEJA_REGIS_SEARCH_DEBOUNCE_MS = 120

interface PortraitCheckinNotice {
  id: number
  guestId: string
  guestName: string
  pax: number
  seatLabel: string | null
  arrivalId?: string
}

function useIsPortraitTablet(): boolean {
  const [isPortraitTablet, setIsPortraitTablet] = useState<boolean>(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false
    return window.matchMedia(PORTRAIT_TABLET_MEDIA_QUERY).matches
  })

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return
    const mql = window.matchMedia(PORTRAIT_TABLET_MEDIA_QUERY)
    const onChange = (e: MediaQueryListEvent) => setIsPortraitTablet(e.matches)
    setIsPortraitTablet(mql.matches)
    mql.addEventListener('change', onChange)
    return () => mql.removeEventListener('change', onChange)
  }, [])

  return isPortraitTablet
}

function formatNoticeSeatLabel(tableLabel?: string, looseLabels: string[] = []): string | null {
  if (tableLabel?.trim()) {
    const clean = tableLabel.trim()
    return /^meja\b/i.test(clean) ? clean : `Meja ${clean}`
  }
  if (looseLabels.length > 0) return looseLabels.join(', ')
  return null
}

export default function Checkin({
  onNavigate,
  areaFilterRequest,
  onClearAreaFilter,
  modalOpen = false,
}: {
  onNavigate: (tab: Tab) => void
  areaFilterRequest?: { areaId: string; seq: number } | null
  onClearAreaFilter?: () => void
  modalOpen?: boolean
}) {
  const guests = useGuests()
  const tables = useTables()
  const chairs = useChairs()
  const rooms = useRooms()
  const blocks = useFloorBlocks()
  const arrivals = useArrivals()
  const categories = useCategories()
  const tiers = useTiers()
  const event = useEvent()
  const { eventId, isStale } = useEventSnapshotWithName()

  const activeEventSlug = useMemo(() => resolveEventVanitySlug(event), [event])
  const alternateEventSlugs = useMemo(
    () => [event?.slug, event?.portalSlug].filter((v): v is string => Boolean(v)),
    [event?.slug, event?.portalSlug],
  )
  const checkInGuardRef = useRef(
    createCheckInIdempotencyGuard({ windowMs: DEFAULT_DOUBLE_SCAN_WINDOW_MS }),
  )
  useEffect(() => {
    checkInGuardRef.current.reset()
  }, [eventId])

  const canManageSeating = useCan('manage_seating')
  const canMarkTidakHadir = useCan('mark_tidak_hadir')
  const canCheckIn = useCan('checkin_guest')

  const isPortraitTablet = useIsPortraitTablet()
  const isPortraitTabletRef = useRef(isPortraitTablet)
  isPortraitTabletRef.current = isPortraitTablet

  const searchRef = useRef<HTMLInputElement>(null)

  const [query, setQuery] = useState('')
  const [categoryFilter, setCategoryFilter] = useState<string>(ALL)
  const [tierFilter, setTierFilter] = useState<string>(ALL)
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all')
  const [areaFilter, setAreaFilter] = useState<string | null>(null)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [walkIn, setWalkIn] = useState<string | null>(null)
  const [cameraOpen, setCameraOpen] = useState(false)
  const [cameraStatus, setCameraStatus] = useState<CameraStatus>('idle')
  const [dockPill, setDockPill] = useState<DockPill | null>(null)
  const [scanPulse, setScanPulse] = useState<'none' | 'success' | 'warn'>('none')
  const lastScanRef = useRef<{ key: string; at: number } | null>(null)
  const scanSeqRef = useRef(0)
  const [scanBanner, setScanBanner] = useState<ScanBanner | null>(null)
  const [scanActionBusy, setScanActionBusy] = useState(false)
  const [inlineFeedback, setInlineFeedback] = useState<{
    seq?: number
    text: string
    undo?: () => Promise<void>
  } | null>(null)
  const inlineFeedbackSeqRef = useRef(0)
  const [lastBarHidden, setLastBarHidden] = useState(false)
  const [filtersOpen, setFiltersOpen] = useState(false)
  /** Setelah staf mengetuk kosong / kartu aktif lagi, jangan paksa pilih satu-satunya hasil cari. */
  const [selectionDismissed, setSelectionDismissed] = useState(false)

  /**
   * Sapaan "Selamat datang" yang tampil setelah tamu dicatat hadir. Hilang pada
   * sentuhan/ketukan berikutnya sehingga tidak pernah menghalangi tombol yang
   * ingin ditekan staf (untuk scan QR, juga otomatis menutup setelah ~3,2 detik).
   */
  const [greeting, setGreeting] = useState<{ guestId: string; arrivedNow: number; seq: number } | null>(null)
  const [greetingLeaving, setGreetingLeaving] = useState(false)
  const greetingSeqRef = useRef(0)
  const greetingTimer = useRef<number | null>(null)
  const greetingAutoTimer = useRef<number | null>(null)
  const greetingRef = useRef(greeting)
  greetingRef.current = greeting

  const [portraitNotice, setPortraitNotice] = useState<PortraitCheckinNotice | null>(null)
  const [portraitNoticeLeaving, setPortraitNoticeLeaving] = useState(false)
  const [portraitUndoBusy, setPortraitUndoBusy] = useState(false)
  const portraitNoticeSeqRef = useRef(0)
  const portraitNoticeTimerRef = useRef<number | null>(null)
  const portraitNoticeExitRef = useRef<number | null>(null)

  const clearPortraitNoticeTimers = useCallback(() => {
    if (portraitNoticeTimerRef.current !== null) {
      window.clearTimeout(portraitNoticeTimerRef.current)
      portraitNoticeTimerRef.current = null
    }
    if (portraitNoticeExitRef.current !== null) {
      window.clearTimeout(portraitNoticeExitRef.current)
      portraitNoticeExitRef.current = null
    }
  }, [])

  const dismissPortraitNotice = useCallback(() => {
    if (portraitNoticeTimerRef.current !== null) {
      window.clearTimeout(portraitNoticeTimerRef.current)
      portraitNoticeTimerRef.current = null
    }
    if (portraitNoticeExitRef.current !== null) return
    setPortraitNoticeLeaving(true)
    portraitNoticeExitRef.current = window.setTimeout(() => {
      setPortraitNotice(null)
      setPortraitNoticeLeaving(false)
      portraitNoticeExitRef.current = null
    }, 150)
  }, [])

  useEffect(() => clearPortraitNoticeTimers, [clearPortraitNoticeTimers])

  const clearGreetingTimer = useCallback(() => {
    if (greetingTimer.current !== null) {
      window.clearTimeout(greetingTimer.current)
      greetingTimer.current = null
    }
    if (greetingAutoTimer.current !== null) {
      window.clearTimeout(greetingAutoTimer.current)
      greetingAutoTimer.current = null
    }
  }, [])

  /** Lepas sapaan seketika (tanpa animasi) — dipakai saat berpindah tamu. */
  const dropGreeting = useCallback(() => {
    clearGreetingTimer()
    setGreeting(null)
    setGreetingLeaving(false)
  }, [clearGreetingTimer])

  useEffect(() => {
    if (isPortraitTablet) {
      dropGreeting()
    } else {
      clearPortraitNoticeTimers()
      setPortraitNotice(null)
      setPortraitNoticeLeaving(false)
    }
  }, [isPortraitTablet, clearPortraitNoticeTimers, dropGreeting])

  const clearGuestSelection = useCallback(() => {
    setSelectedId(null)
    setSelectionDismissed(true)
    setWalkIn(null)
    setPicked(null)
    dropGreeting()
  }, [dropGreeting])

  const flashInline = useCallback((text: string, undo?: () => Promise<void>): number => {
    const seq = ++inlineFeedbackSeqRef.current
    setInlineFeedback({ seq, text, undo })
    return seq
  }, [])

  type ScanBannerInput =
    | Omit<Extract<ScanBanner, { kind: 'partial' }>, 'id'>
    | Omit<Extract<ScanBanner, { kind: 'complete' }>, 'id'>
    | Omit<Extract<ScanBanner, { kind: 'absent' }>, 'id'>
    | Omit<Extract<ScanBanner, { kind: 'warning' }>, 'id'>

  const triggerDockFeedback = useCallback((tone: 'success' | 'warn' | 'neutral', text: string) => {
    scanSeqRef.current += 1
    setDockPill({ id: scanSeqRef.current, tone, text })
    setScanPulse(tone === 'success' ? 'success' : 'warn')
  }, [])

  const pushScanBanner = useCallback(
    (next: ScanBannerInput) => {
      scanSeqRef.current += 1
      setScanBanner({ ...next, id: scanSeqRef.current })
      if (next.kind === 'partial') {
        triggerDockFeedback('warn', `Hadir sebagian · ${next.guestName} (${next.arrived}/${next.invited})`)
      } else if (next.kind === 'complete') {
        const statusText = next.statusLabel || formatAlreadyCheckedInLabel(next.checkedInAt).message
        triggerDockFeedback('neutral', `${statusText} · ${next.guestName}`)
      } else if (next.kind === 'absent') {
        triggerDockFeedback('warn', `${next.guestName} · Tidak hadir`)
      } else {
        triggerDockFeedback('warn', next.message)
      }
    },
    [triggerDockFeedback],
  )

  useEffect(() => {
    if (!scanBanner) return
    const timer = window.setTimeout(() => {
      setScanBanner((cur) => (cur?.id === scanBanner.id ? null : cur))
    }, 6500)
    return () => window.clearTimeout(timer)
  }, [scanBanner])

  useEffect(() => {
    if (!dockPill) return
    const timer = window.setTimeout(() => {
      setDockPill((cur) => (cur?.id === dockPill.id ? null : cur))
    }, 2200)
    return () => window.clearTimeout(timer)
  }, [dockPill])

  useEffect(() => {
    if (scanPulse === 'none') return
    const timer = window.setTimeout(() => setScanPulse('none'), 450)
    return () => window.clearTimeout(timer)
  }, [scanPulse])

  const toggleCamera = useCallback(() => {
    setCameraOpen((prev) => {
      if (prev) {
        setCameraStatus('idle')
        setDockPill(null)
        setScanPulse('none')
        return false
      }
      setCameraStatus('starting')
      return true
    })
  }, [])

  const closeCamera = useCallback(() => {
    setCameraOpen(false)
    setCameraStatus('idle')
    setDockPill(null)
    setScanPulse('none')
  }, [])

  useEffect(() => {
    if (areaFilterRequest) {
      setAreaFilter(areaFilterRequest.areaId)
      onClearAreaFilter?.()
    }
  }, [areaFilterRequest, onClearAreaFilter])

  const [debouncedQuery, setDebouncedQuery] = useState('')
  useEffect(() => {
    if (!query.trim()) {
      setDebouncedQuery('')
      return
    }
    const timer = window.setTimeout(() => {
      setDebouncedQuery(query)
    }, MEJA_REGIS_SEARCH_DEBOUNCE_MS)
    return () => window.clearTimeout(timer)
  }, [query])

  const deferredQuery = useDeferredValue(debouncedQuery)

  useEffect(() => {
    setSelectionDismissed(false)
  }, [deferredQuery, categoryFilter, tierFilter, statusFilter, areaFilter])

  const stats = useMemo(() => computeStats(guests, arrivals), [guests, arrivals])
  const loads = useMemo(
    () => (canManageSeating ? computeTableLoads(tables, guests, chairs) : EMPTY_TABLE_LOADS),
    [canManageSeating, tables, guests, chairs],
  )
  const guestSearchIndex = useMemo(() => buildGuestSearchIndex(guests), [guests])
  const preparedQuery = useMemo(() => prepareGuestSearchQuery(deferredQuery), [deferredQuery])
  const hasMultiRoom = rooms.length > 1
  const firstRoomId = rooms[0]?.id ?? ''
  const roomNameById = useMemo(() => new Map(rooms.map((r) => [r.id, r.name])), [rooms])
  const tableById = useMemo(() => new Map(tables.map((t) => [t.id, t])), [tables])
  const tableName = useMemo(() => new Map(tables.map((t) => [t.id, t.name])), [tables])
  const chairById = useMemo(() => new Map(chairs.map((c) => [c.id, c])), [chairs])

  const looseSeatOptions = useMemo(
    () =>
      chairs
        .filter((c) => !c.tableId && getChairFreeSlotCount(c) > 0)
        .map((c) => {
          const room =
            hasMultiRoom && c.roomId ? (roomNameById.get(c.roomId) ?? roomNameById.get(firstRoomId)) : undefined
          return {
            value: c.id,
            label: c.label,
            badge: room || undefined,
          }
        })
        .sort((a, b) => a.label.localeCompare(b.label, 'id')),
    [chairs, hasMultiRoom, roomNameById, firstRoomId],
  )
  const tableSelectOptions = useMemo(
    () => checkinTableSelectOptions(loads, hasMultiRoom, roomNameById, firstRoomId),
    [loads, hasMultiRoom, roomNameById, firstRoomId],
  )
  const areaById = useMemo(
    () => new Map(blocks.filter((b) => b.elementType === 'area').map((b) => [b.id, b])),
    [blocks],
  )
  const guestById = useMemo(() => new Map(guests.map((g) => [g.id, g])), [guests])
  const guestByToken = useMemo(() => {
    const m = new Map<string, Guest>()
    for (const g of guests) {
      if (g.inviteToken) m.set(g.inviteToken, g)
    }
    return m
  }, [guests])

  const lastArrivedAt = useMemo(() => {
    const m = new Map<string, string>()
    for (const a of arrivals) if (!m.has(a.guestId)) m.set(a.guestId, a.arrivedAt)
    return m
  }, [arrivals])

  /** Tipe berurutan sesuai hierarki: tipe prioritas (VIP) di atas, lalu urutan admin. */
  const orderedTiers = useMemo(() => {
    return [...tiers].sort((a, b) => {
      if (a.isPriority !== b.isPriority) return a.isPriority ? -1 : 1
      return a.sortOrder - b.sortOrder
    })
  }, [tiers])

  const tierRank = useMemo(() => {
    const rank = new Map<string, number>()
    orderedTiers.forEach((t, i) => rank.set(t.id, i))
    return rank
  }, [orderedTiers])

  const list = useMemo(() => {
    const out = guests.filter((g) => {
      if (categoryFilter !== ALL && g.categoryId !== categoryFilter) return false
      if (tierFilter !== ALL && g.tierId !== tierFilter) return false
      if (areaFilter && g.areaId !== areaFilter) return false
      if (preparedQuery) {
        const key = guestSearchIndex.get(g.id)
        if (!key || !matchesPreparedGuestQuery(key, preparedQuery)) return false
      }
      const isAbsent = g.attendanceStatus === 'tidak_hadir'
      const a = isAbsent ? 0 : (stats.arrivedByGuest.get(g.id) ?? 0)
      if (statusFilter === 'pending') return a === 0 && !isAbsent
      if (statusFilter === 'arrived') return a > 0 && !isAbsent
      if (statusFilter === 'absent') return isAbsent
      return true
    })
    if (statusFilter === 'arrived') {
      out.sort((a, b) => {
        const ta = lastArrivedAt.get(a.id) ?? ''
        const tb = lastArrivedAt.get(b.id) ?? ''
        if (ta === tb) return 0
        return tb > ta ? 1 : -1
      })
    } else {
      // Hierarki tipe: VIP → Reguler → Umum, lalu nama.
      out.sort((a, b) => {
        const ra = a.tierId ? (tierRank.get(a.tierId) ?? 99) : 99
        const rb = b.tierId ? (tierRank.get(b.tierId) ?? 99) : 99
        if (ra !== rb) return ra - rb
        return ID_NUMERIC_COLLATOR.compare(a.name, b.name)
      })
    }
    return out
  }, [
    guests,
    guestSearchIndex,
    preparedQuery,
    categoryFilter,
    tierFilter,
    statusFilter,
    areaFilter,
    stats.arrivedByGuest,
    lastArrivedAt,
    tierRank,
  ])

  const visibleList = useMemo(
    () => (list.length > MEJA_REGIS_MAX_VISIBLE_ROWS ? list.slice(0, MEJA_REGIS_MAX_VISIBLE_ROWS) : list),
    [list],
  )
  const hasMoreListMatches = list.length > MEJA_REGIS_MAX_VISIBLE_ROWS
  const scannerPaused = Boolean(modalOpen) || walkIn !== null

  const soleMatch =
    !isPortraitTablet && !selectionDismissed && query.trim() && deferredQuery === query && list.length === 1
      ? list[0]
      : null

  /**
   * Jumlah orang yang sedang dipilih (`null` = pakai angka bawaan).
   *
   * - **Tandai hadir** (masih ada rombongan yang belum tercatat) mulai dari sisa
   *   undangan: undangan 3 orang → "Tandai hadir (3)"; sudah hadir 1 → "(2)".
   * - **Tambah hadir** (seluruh undangan sudah tercatat) mulai dari **0** dan
   *   tombolnya kelabu, supaya tambahan tidak tercatat 1 orang karena misklik.
   */
  const [pickedCount, setPicked] = useState<{ guestId: string; n: number } | null>(null)
  const setCountFor = useCallback(
    (guestId: string, n: number) => setPicked({ guestId, n: Math.max(0, n) }),
    [],
  )
  const clearCount = useCallback(() => setPicked(null), [])

  const selected = (selectedId ? guestById.get(selectedId) : undefined) ?? soleMatch ?? null
  const selectedArrived =
    selected && selected.attendanceStatus !== 'tidak_hadir' ? (stats.arrivedByGuest.get(selected.id) ?? 0) : 0
  /** Seluruh undangan sudah tercatat hadir → panel beralih ke "Tambah hadir". */
  const alreadyComplete =
    selected !== null && selectedArrived > 0 && selectedArrived >= selected.peopleInvited
  const defaultCount = selected
    ? alreadyComplete
      ? 0
      : Math.max(1, selected.peopleInvited - selectedArrived)
    : 0
  const count = selected && pickedCount?.guestId === selected.id ? pickedCount.n : defaultCount

  // Sapaan "Selamat datang" tampil untuk tamu yang baru saja dicatat hadir. Selama
  // animasi keluar (`greetingLeaving`) tetap dirender dengan kelas keluar supaya
  // tidak berkedip; setelah timer selesai barulah panel kembali ke keadaan kosong.
  const greetGuest = greeting ? (guestById.get(greeting.guestId) ?? null) : null

  const lastArrival = arrivals[0]
  const lastGuest = lastArrival ? guestById.get(lastArrival.guestId) : undefined

  const readyForNext = useCallback(() => {
    const hadFocus = document.activeElement === searchRef.current
    setSelectedId(null)
    setQuery('')
    // Jumlah orang selalu kembali ke 0 untuk tamu berikutnya: dua ketukan
    // (jumlah + Tandai hadir) tidak boleh terwarisi dari tamu sebelumnya.
    clearCount()
    if (hadFocus) searchRef.current?.focus()
  }, [clearCount])

  /**
   * Tutup sapaan dengan animasi keluar singkat, lalu lepaskan dari DOM.
   * Dipanggil pada sentuhan/ketukan pertama di mana pun, sehingga panel sapaan
   * tidak pernah menelan ketukan untuk tombol berikutnya.
   */
  const dismissGreeting = useCallback(() => {
    if (greetingAutoTimer.current !== null) {
      window.clearTimeout(greetingAutoTimer.current)
      greetingAutoTimer.current = null
    }
    if (!greetingRef.current || greetingTimer.current !== null) return
    setGreetingLeaving(true)
    greetingTimer.current = window.setTimeout(() => {
      setGreeting(null)
      setGreetingLeaving(false)
      greetingTimer.current = null
    }, 150)
  }, [])

  /**
   * Tampilkan sapaan untuk tamu ini. Sapaan muncul **setelah** tamu dicatat hadir —
   * bukan sebelumnya — supaya teks "selamat datang" tidak pernah menghalangi panel
   * yang staf butuhkan saat mencari dan mengetuk jumlah orang.
   */
  const showGreeting = useCallback(
    (guestId: string, arrivedNow: number, opts?: { autoDismissMs?: number }) => {
      clearGreetingTimer()
      setGreetingLeaving(false)
      greetingSeqRef.current += 1
      setGreeting({ guestId, arrivedNow, seq: greetingSeqRef.current })
      if (opts?.autoDismissMs && opts.autoDismissMs > 0) {
        greetingAutoTimer.current = window.setTimeout(() => {
          greetingAutoTimer.current = null
          dismissGreeting()
        }, opts.autoDismissMs)
      }
    },
    [clearGreetingTimer, dismissGreeting],
  )

  useEffect(() => clearGreetingTimer, [clearGreetingTimer])

  const tapGuard = useTapGuard()

  const showPortraitNotice = useCallback(
    (guest: Guest, pax: number, arrivalId?: string): number => {
      clearPortraitNoticeTimers()
      setPortraitNoticeLeaving(false)
      portraitNoticeSeqRef.current += 1
      const id = portraitNoticeSeqRef.current
      const seatLabel = formatNoticeSeatLabel(
        guest.tableId ? tableName.get(guest.tableId) : undefined,
        guestLooseChairLabels(guest, chairById),
      )
      setPortraitNotice({
        id,
        guestId: guest.id,
        guestName: fullName(guest),
        pax,
        seatLabel,
        arrivalId,
      })
      portraitNoticeTimerRef.current = window.setTimeout(() => {
        portraitNoticeTimerRef.current = null
        dismissPortraitNotice()
      }, 3800)
      return id
    },
    [chairById, clearPortraitNoticeTimers, dismissPortraitNotice, tableName],
  )

  const undoPortraitNotice = useCallback(
    async (notice: PortraitCheckinNotice) => {
      if (!notice.arrivalId) return
      await tapGuard.once(`undo:${notice.arrivalId}`, async () => {
        setPortraitUndoBusy(true)
        const res = await undoCheckIn(notice.arrivalId!)
        setPortraitUndoBusy(false)
        lastScanRef.current = null
        checkInGuardRef.current.release(notice.guestId)
        clearPortraitNoticeTimers()
        setPortraitNotice(null)
        setPortraitNoticeLeaving(false)
        flashInline(res.ok ? `Check-in ${notice.guestName} dibatalkan` : res.message)
      })
    },
    [clearPortraitNoticeTimers, flashInline, tapGuard],
  )

  /**
   * Tulis kedatangan ke server secara optimistis: umpan balik & sapaan tampil
   * instan pada frame yang sama sementara penulisan Supabase berjalan di latar.
   */
  const commitCheckIn = useCallback(
    async (guest: Guest, people: number, add: boolean) => {
      const guestLabel = fullName(guest)
      // `checkIn` menambal cache secara sinkron sebelum await pertama, sehingga daftar & statistik berubah 0ms.
      const writePromise = checkIn({ guests, arrivals }, guest.id, people, add)
      const feedbackSeq = flashInline(`${guestLabel} hadir (${people} orang)`)
      let portraitNoticeId: number | null = null
      if (isPortraitTabletRef.current) {
        portraitNoticeId = showPortraitNotice(guest, people)
      } else {
        // Tunjukkan sapaan "Selamat datang" seketika lalu siapkan pencarian untuk tamu berikutnya.
        showGreeting(guest.id, people)
      }
      readyForNext()

      const res = await writePromise
      if (!res.ok) {
        if (!add) checkInGuardRef.current.markFailed(guest.id)
        if (greetingRef.current?.guestId === guest.id) dropGreeting()
        if (portraitNoticeId !== null) {
          setPortraitNotice((cur) => (cur?.id === portraitNoticeId ? null : cur))
        }
        flashInline(res.message)
        return { ok: false as const }
      }
      if (res.conflict) {
        checkInGuardRef.current.markCompleted(guest.id, res.conflict.confirmedAt)
        if (greetingRef.current?.guestId === guest.id) dropGreeting()
        if (portraitNoticeId !== null) {
          setPortraitNotice((cur) => (cur?.id === portraitNoticeId ? null : cur))
        }
        // Perangkat lain lebih dulu mencatat kehadiran: jangan timpa, tampilkan siapa & kapan.
        flashInline(
          `${formatAlreadyCheckedInLabel(res.conflict.confirmedAt).message} — ${guestLabel} (oleh ${res.conflict.confirmedBy || 'perangkat lain'}).`,
        )
        return { ok: true as const, conflict: true }
      }
      checkInGuardRef.current.markCompleted(guest.id, res.confirmedAt)
      const arrivalId = res.arrivalId
      const arrivedPeople = res.message.match(/\((\d+) orang\)/)?.[1] ?? String(people)
      if (arrivalId) {
        const undoFn = async () => {
          await undoCheckIn(arrivalId)
          checkInGuardRef.current.release(guest.id)
          flashInline('Check-in dibatalkan')
        }
        setInlineFeedback((cur) =>
          cur?.seq === feedbackSeq
            ? { seq: feedbackSeq, text: `${guestLabel} hadir (${arrivedPeople} orang)`, undo: undoFn }
            : cur,
        )
        if (portraitNoticeId !== null) {
          setPortraitNotice((cur) =>
            cur?.id === portraitNoticeId ? { ...cur, arrivalId, pax: Number(arrivedPeople) } : cur,
          )
        }
      }
      return { ok: true as const }
    },
    [arrivals, dropGreeting, guests, flashInline, readyForNext, showGreeting, showPortraitNotice],
  )

  const doCheckIn = useCallback(
    async (guest: Guest, people: number, add = false) => {
      if (people < 1) return { ok: false as const }
      if (isStale) {
        flashInline('Tidak ada koneksi. Sambungkan tablet sebelum mencatat kehadiran.')
        return { ok: false as const }
      }
      if (!add) {
        const decision = checkInGuardRef.current.tryBegin(guest.id)
        if (!decision.allowed) {
          flashInline(`${decision.message} — ${fullName(guest)}`)
          return { ok: false as const }
        }
      }
      // Dua ketukan cepat pada "Tandai hadir" — atau satu pindai yang terbaca
      // dua kali — hanya boleh menghasilkan satu catatan kedatangan. Tampilan
      // tetap berubah seketika karena `checkIn` menambal potret lebih dulu.
      const done = await tapGuard.once(`checkin:${guest.id}`, () => commitCheckIn(guest, people, add))
      if (!done && !add) checkInGuardRef.current.markFailed(guest.id)
      return done ?? { ok: false as const }
    },
    [commitCheckIn, isStale, tapGuard, flashInline],
  )

  const doUndoLast = async () => {
    if (!lastArrival) return
    const res = await undoCheckIn(lastArrival.id)
    checkInGuardRef.current.release(lastArrival.guestId)
    flashInline(res.message)
  }

  const focusScannedGuest = useCallback(
    (guestId: string) => {
      dropGreeting()
      setCategoryFilter(ALL)
      setTierFilter(ALL)
      setStatusFilter('all')
      setAreaFilter(null)
      setWalkIn(null)
      setQuery('')
      setSelectionDismissed(false)
      setSelectedId(guestId)
      clearCount()
    },
    [clearCount, dropGreeting],
  )

  const openGuestFromScan = useCallback(
    (guestId: string) => {
      setScanBanner(null)
      focusScannedGuest(guestId)
    },
    [focusScannedGuest],
  )

  const checkInRemainingFromScan = useCallback(
    async (guestId: string, remaining: number) => {
      if (remaining < 1) return
      if (isStale) {
        pushScanBanner({
          kind: 'warning',
          message: 'Tidak ada koneksi — sambungkan tablet sebelum mencatat kehadiran.',
        })
        flashInline('Tidak ada koneksi. Sambungkan tablet sebelum mencatat kehadiran.')
        return
      }
      const g = guestById.get(guestId)
      if (!g) return
      await tapGuard.once(`checkin-rem:${g.id}`, async () => {
        setScanActionBusy(true)
        const res = await checkIn({ guests, arrivals }, g.id, remaining, true)
        setScanActionBusy(false)
        if (!res.ok) {
          pushScanBanner({ kind: 'warning', message: res.message })
          flashInline(res.message)
          return
        }
        const label = fullName(g)
        const arrivalId = res.arrivalId
        setScanBanner(null)
        triggerDockFeedback('success', `${label} · Hadir`)
        flashInline(
          `${label} hadir (+${remaining} orang)`,
          arrivalId
            ? async () => {
                await undoCheckIn(arrivalId)
                lastScanRef.current = null
                checkInGuardRef.current.release(g.id)
                flashInline('Check-in dibatalkan')
              }
            : undefined,
        )
        setWalkIn(null)
        readyForNext()
        if (isPortraitTabletRef.current) {
          showPortraitNotice(g, remaining, arrivalId)
        } else {
          showGreeting(g.id, remaining, { autoDismissMs: 3200 })
        }
      })
    },
    [
      arrivals,
      flashInline,
      guestById,
      guests,
      isStale,
      pushScanBanner,
      readyForNext,
      showGreeting,
      showPortraitNotice,
      tapGuard,
      triggerDockFeedback,
    ],
  )

  const processTokenGuest = useCallback(
    async (g: Guest, scanKey: string) => {
      if (isStale) {
        pushScanBanner({
          kind: 'warning',
          message: 'Tidak ada koneksi — scan belum dapat dicatat. Sambungkan tablet lalu coba lagi.',
        })
        flashInline('Tidak ada koneksi. Sambungkan tablet sebelum memindai QR.')
        return
      }

      if (!canCheckIn) {
        focusScannedGuest(g.id)
        return
      }

      const label = fullName(g)

      if (g.attendanceStatus === 'tidak_hadir') {
        if (!isPortraitTabletRef.current) focusScannedGuest(g.id)
        pushScanBanner({ kind: 'absent', guestId: g.id, guestName: label })
        flashInline(`${label} berstatus tidak hadir.`)
        return
      }

      const arrived = stats.arrivedByGuest.get(g.id) ?? 0
      const invited = Math.max(1, g.peopleInvited)
      const remaining = Math.max(0, invited - arrived)

      if (arrived > 0 && remaining > 0) {
        if (!isPortraitTabletRef.current) focusScannedGuest(g.id)
        pushScanBanner({
          kind: 'partial',
          guestId: g.id,
          guestName: label,
          arrived,
          invited,
          remaining,
        })
        flashInline(`Sudah hadir sebagian: ${label} (${arrived}/${invited} org)`)
        return
      }

      // Penjaga idempotensi: cegah pindai ganda cepat (<2 dtk), race condition in-flight,
      // maupun pindai ulang tamu yang sudah hadir dengan pesan jelas `"Sudah Check-in pada {jam}"`.
      const existingArrivedAt = arrived >= invited ? (lastArrivedAt.get(g.id) ?? g.updatedAt) : null
      const guardDecision = checkInGuardRef.current.tryBegin(g.id, {
        alreadyCheckedInAt: existingArrivedAt,
      })
      if (!guardDecision.allowed) {
        if (!isPortraitTabletRef.current) focusScannedGuest(g.id)
        const shownArrived = arrived > 0 ? arrived : invited
        pushScanBanner({
          kind: 'complete',
          guestId: g.id,
          guestName: label,
          arrived: shownArrived,
          invited,
          checkedInAt: guardDecision.checkedInAt,
          statusLabel: guardDecision.message,
        })
        flashInline(`${guardDecision.message} — ${label} (${shownArrived}/${invited} org)`)
        return
      }

      lastScanRef.current = { key: scanKey, at: Date.now() }

      const pax =
        g.rsvpStatus === 'attending' && g.rsvpPax != null && g.rsvpPax > 0
          ? Math.min(invited, Math.max(1, g.rsvpPax))
          : invited

      await tapGuard.once(`checkin:${g.id}`, async () => {
        // Optimistis instan (0ms): umpan balik & sapaan langsung tampil selagi Supabase menulis di latar.
        const writePromise = checkIn({ guests, arrivals }, g.id, pax, false)
        setScanBanner(null)
        triggerDockFeedback('success', `${label} · Hadir`)
        const feedbackSeq = flashInline(`${label} hadir (${pax} orang)`)
        setWalkIn(null)
        readyForNext()
        let portraitNoticeId: number | null = null
        if (isPortraitTabletRef.current) {
          portraitNoticeId = showPortraitNotice(g, pax)
        } else {
          showGreeting(g.id, pax, { autoDismissMs: 3200 })
        }

        const res = await writePromise
        if (!res.ok) {
          checkInGuardRef.current.markFailed(g.id)
          if (greetingRef.current?.guestId === g.id) dropGreeting()
          if (portraitNoticeId !== null) {
            setPortraitNotice((cur) => (cur?.id === portraitNoticeId ? null : cur))
          }
          pushScanBanner({ kind: 'warning', message: res.message })
          flashInline(res.message)
          return
        }
        if (res.conflict) {
          checkInGuardRef.current.markCompleted(g.id, res.conflict.confirmedAt)
          if (greetingRef.current?.guestId === g.id) dropGreeting()
          if (portraitNoticeId !== null) {
            setPortraitNotice((cur) => (cur?.id === portraitNoticeId ? null : cur))
          }
          const already = formatAlreadyCheckedInLabel(res.conflict.confirmedAt)
          if (!isPortraitTabletRef.current) focusScannedGuest(g.id)
          pushScanBanner({
            kind: 'complete',
            guestId: g.id,
            guestName: label,
            arrived: res.conflict.people,
            invited,
            checkedInAt: res.conflict.confirmedAt,
            statusLabel: already.message,
          })
          flashInline(
            `${already.message} — ${label} (oleh ${res.conflict.confirmedBy || 'perangkat lain'}).`,
          )
          return
        }
        checkInGuardRef.current.markCompleted(g.id, res.confirmedAt)
        const arrivalId = res.arrivalId
        if (arrivalId) {
          const undoFn = async () => {
            await undoCheckIn(arrivalId)
            lastScanRef.current = null
            checkInGuardRef.current.release(g.id)
            flashInline('Check-in dibatalkan')
          }
          setInlineFeedback((cur) =>
            cur?.seq === feedbackSeq
              ? { seq: feedbackSeq, text: `${label} hadir (${pax} orang)`, undo: undoFn }
              : cur,
          )
          if (portraitNoticeId !== null) {
            setPortraitNotice((cur) => (cur?.id === portraitNoticeId ? { ...cur, arrivalId } : cur))
          }
        }
      })
    },
    [
      arrivals,
      canCheckIn,
      dropGreeting,
      flashInline,
      focusScannedGuest,
      guests,
      isStale,
      lastArrivedAt,
      pushScanBanner,
      readyForNext,
      showGreeting,
      showPortraitNotice,
      stats.arrivedByGuest,
      tapGuard,
      triggerDockFeedback,
    ],
  )

  /** Pemindaian QR kanonis (subdomain URL, path lama, prefix, atau token mentah) atau pencarian nama. */
  const handleScan = useCallback(
    (raw: string, source: ScannerSource = 'keyboard') => {
      const trimmedRaw = raw.trim()
      const value = scanner.normalizeScanValue(trimmedRaw)
      if (!value) return

      const parsed = parseGuestQrPayload(value, activeEventSlug, {
        alternateSlugs: alternateEventSlugs,
      })

      // Penjaga lintas-acara: tampilkan peringatan jelas `"QR ini milik acara lain ({slug})"`
      if (!parsed.ok && parsed.reason === 'event_mismatch') {
        pushScanBanner({ kind: 'warning', message: parsed.message })
        flashInline(parsed.message)
        return
      }

      const looksLikeStructuredQr =
        (parsed.ok && parsed.format !== 'raw_token') ||
        /^https?:\/\//i.test(trimmedRaw) ||
        /^(?:PNT|PINTU|NERO):/i.test(trimmedRaw) ||
        /(?:^|\/)i\/[^/]+/i.test(trimmedRaw)

      if (isStale && (source === 'camera' || looksLikeStructuredQr)) {
        pushScanBanner({
          kind: 'warning',
          message: 'Tidak ada koneksi — scan belum dapat dicatat. Sambungkan tablet lalu coba lagi.',
        })
        flashInline('Tidak ada koneksi. Sambungkan tablet sebelum memindai QR.')
        return
      }

      if (parsed.ok) {
        const hit = guestByToken.get(parsed.token)
        if (hit) {
          void processTokenGuest(hit, parsed.token)
          return
        }
        if (source === 'camera' || looksLikeStructuredQr) {
          pushScanBanner({ kind: 'warning', message: 'Kode QR tidak dikenali di daftar tamu ini.' })
          flashInline('Kode QR tidak dikenali di daftar tamu ini.')
          return
        }
      } else if (source === 'camera' || looksLikeStructuredQr) {
        pushScanBanner({ kind: 'warning', message: 'Kode QR tidak dikenali di daftar tamu ini.' })
        flashInline('Kode QR tidak dikenali di daftar tamu ini.')
        return
      }

      setCategoryFilter(ALL)
      setTierFilter(ALL)
      setStatusFilter('all')
      setAreaFilter(null)
      setSelectedId(null)
      const directTokenHit = guestByToken.get(value.trim())
      if (directTokenHit) {
        void processTokenGuest(directTokenHit, directTokenHit.inviteToken || directTokenHit.id)
        return
      }
      setQuery(value)
      const scanPrepared = prepareGuestSearchQuery(value)
      const matches = scanPrepared
        ? guests.filter((g) => {
            const key = guestSearchIndex.get(g.id)
            return Boolean(key && matchesPreparedGuestQuery(key, scanPrepared))
          })
        : []
      if (matches.length === 1) {
        void processTokenGuest(matches[0], matches[0].inviteToken || matches[0].id)
      }
    },
    [
      activeEventSlug,
      alternateEventSlugs,
      flashInline,
      guestByToken,
      guestSearchIndex,
      guests,
      isStale,
      processTokenGuest,
      pushScanBanner,
    ],
  )

  useEffect(() => {
    if (!canCheckIn || modalOpen) return
    return scanner.watchKeyboard(handleScan)
  }, [canCheckIn, modalOpen, handleScan])

  const pct = stats.totalInvited ? Math.min(1, stats.totalArrived / stats.totalInvited) : 0
  const portraitMetricItems = useMemo<StatStripItem[]>(
    () => [
      {
        id: 'hadir',
        label: 'Hadir',
        title: 'Total tamu hadir dari total undangan',
        value: stats.totalArrived,
        sub: `/${stats.totalInvited}`,
        tone: 'primary',
        progress: pct,
      },
      {
        id: 'undangan',
        label: 'Undangan',
        title: 'Undangan hadir dari total undangan',
        value: stats.invitedGuestsArrived,
        sub: `/${stats.invitedGuests}`,
      },
      {
        id: 'walkin',
        label: 'Walk-in',
        title: 'Tamu tanpa undangan yang dicatat hadir',
        value: stats.walkInPeople,
        sub: 'org',
      },
      {
        id: 'tidak_hadir',
        label: 'Tidak Hadir',
        title: 'Jumlah undangan dan orang tidak hadir',
        value: stats.tidakHadirGuests,
        sub: `(${stats.tidakHadirPeople} org)`,
        tone: 'absent',
      },
    ],
    [
      stats.totalArrived,
      stats.totalInvited,
      stats.invitedGuestsArrived,
      stats.invitedGuests,
      stats.walkInPeople,
      stats.tidakHadirGuests,
      stats.tidakHadirPeople,
      pct,
    ],
  )
  const activeArea = areaFilter ? areaById.get(areaFilter) : undefined
  const hasAnyData = guests.length > 0 || tables.length > 0

  const categoryFilters = useMemo(
    () => [{ id: ALL, label: 'Kategori' }, ...categories.map((c) => ({ id: c.id, label: c.name }))],
    [categories],
  )

  const filtersActive =
    categoryFilter !== ALL || tierFilter !== ALL || statusFilter !== 'all' || Boolean(areaFilter)

  const categorySelectOptions = useMemo(
    () => categoryFilters.map((c) => ({ value: c.id, label: c.label })),
    [categoryFilters],
  )

  const tierSelectOptions = useMemo(
    () => [{ value: ALL, label: 'Tipe' }, ...orderedTiers.map((t) => ({ value: t.id, label: t.name }))],
    [orderedTiers],
  )

  if (!hasAnyData) {
    return (
      <div className="mx-auto flex h-full w-full max-w-2xl flex-col justify-center gap-5 overflow-y-auto py-4">
        <div>
          <h2 className="font-display text-3xl font-semibold leading-tight">
            Selamat bertugas. Mari siapkan acaranya.
          </h2>
          <p className="mt-1.5 text-base text-mute">
            Semua data tersimpan di server acara, jadi setiap tablet melihat daftar tamu yang sama.
          </p>
        </div>

        <ol className="card divide-y divide-line">
          {[
            { title: 'Masukkan daftar tamu', hint: 'Ketik satu per satu, atau impor dari berkas CSV Excel.' },
            { title: 'Atur meja', hint: 'Buat meja lalu tempatkan tamu di Denah atau Meja.' },
            { title: 'Check-in di pintu', hint: 'Cari nama, lihat nomor meja, tandai hadir — atau nyalakan pemindai.' },
          ].map((s, i) => (
            <li key={s.title} className="flex items-center gap-4 px-5 py-3.5">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary-bg text-base font-bold text-primary-text">
                {i + 1}
              </span>
              <div className="min-w-0">
                <p className="text-base font-semibold">{s.title}</p>
                <p className="text-sm text-mute">{s.hint}</p>
              </div>
            </li>
          ))}
        </ol>

        <div className="flex flex-wrap gap-2.5">
          <button className="btn-primary min-h-[52px]" onClick={() => onNavigate('tamu')}>
            <UserPlus size={20} aria-hidden /> Tambah Tamu
          </button>
          {canManageSeating && (
            <button className="btn-soft min-h-[52px]" onClick={() => onNavigate('denah')}>
              <SeatIcon size={20} /> Buka Denah
            </button>
          )}
        </div>
        {eventId && (
          <button
            className="self-start text-sm font-semibold text-primary-text underline underline-offset-4"
            onClick={() => setWalkIn('')}
          >
            Ada tamu tanpa undangan? Catat sebagai walk-in
          </button>
        )}
        {walkIn !== null && eventId && (
          <WalkInForm
            key={walkIn}
            initialName={walkIn}
            eventId={eventId}
            canManageSeating={canManageSeating}
            onCancel={() => setWalkIn(null)}
            onDone={(name, people, undo) => {
              setWalkIn(null)
              setQuery('')
              flashInline(`Walk-in ${name} hadir (${people} orang)`, undo)
            }}
          />
        )}
      </div>
    )
  }

  if (isPortraitTablet) {
    const inDetail = walkIn !== null || selected !== null
    return (
      <div className="relative flex h-full min-h-0 flex-col gap-3 overflow-hidden">
        {portraitNotice && (
          <PortraitCheckinToast
            key={portraitNotice.id}
            notice={portraitNotice}
            leaving={portraitNoticeLeaving}
            undoBusy={portraitUndoBusy}
            onDismiss={dismissPortraitNotice}
            onUndo={undoPortraitNotice}
          />
        )}

        {!inDetail && <EventStatsStrip items={portraitMetricItems} />}

        {inDetail ? (
          <section
            key={walkIn !== null ? 'walk-in' : selected?.id}
            aria-label="Detail tamu"
            className="portrait-detail-in card flex min-h-0 flex-1 flex-col overflow-hidden"
          >
            {walkIn !== null && eventId ? (
              <div className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-5 [overscroll-behavior:contain]">
                <div className="mb-4">
                  <button
                    type="button"
                    className="btn-soft !min-h-[44px] !px-3.5 text-sm"
                    onClick={() => setWalkIn(null)}
                  >
                    <ArrowLeft size={17} aria-hidden /> Kembali
                  </button>
                </div>
                <WalkInForm
                  key={walkIn}
                  initialName={walkIn}
                  eventId={eventId}
                  canManageSeating={canManageSeating}
                  onCancel={() => setWalkIn(null)}
                  onDone={(name, people, undo) => {
                    setWalkIn(null)
                    setQuery('')
                    flashInline(`Walk-in ${name} hadir (${people} orang)`, undo)
                  }}
                />
              </div>
            ) : selected ? (
              <GuestPanel
                key={selected.id}
                portraitView
                guest={selected}
                tableName={selected.tableId ? tableName.get(selected.tableId) : undefined}
                looseLabels={guestLooseChairLabels(selected, chairById)}
                roomLabel={guestRoomLabel(
                  selected,
                  hasMultiRoom,
                  tableById,
                  chairById,
                  roomNameById,
                  firstRoomId,
                )}
                showRoom={hasMultiRoom}
                areaLabel={selected.areaId ? areaById.get(selected.areaId)?.label : undefined}
                arrived={selectedArrived}
                count={count}
                setCount={(n) => setCountFor(selected.id, n)}
                tableSelectOptions={tableSelectOptions}
                looseSeatOptions={looseSeatOptions}
                canManageSeating={canManageSeating}
                canMarkTidakHadir={canMarkTidakHadir}
                canCheckIn={canCheckIn}
                disabled={isStale}
                history={(stats.arrivalsByGuest.get(selected.id) ?? [])
                  .slice()
                  .sort((a, b) => b.arrivedAt.localeCompare(a.arrivedAt))}
                onCheckIn={() => void doCheckIn(selected, count, selectedArrived > 0)}
                onCheckInAll={() => void doCheckIn(selected, Math.max(1, selected.peopleInvited))}
                onReset={() => {
                  clearGuestSelection()
                  clearCount()
                }}
                onAssign={async (tableId) => {
                  const res = await seatGuestAtTable({ chairs, guests, tables }, selected.id, tableId)
                  flashInline(res.message)
                }}
                onAssignLooseChair={async (chairId) => {
                  const res = await seatGuestOnChair({ chairs, guests, tables }, selected.id, chairId)
                  flashInline(res.message)
                }}
                onAssignLooseAuto={async () => {
                  const res = await seatGuestAtLooseChairs({ chairs, guests, tables }, selected.id)
                  flashInline(res.message)
                }}
                onMarkTidakHadir={async () => {
                  const res = await setGuestAttendance(selected.id, 'tidak_hadir')
                  flashInline(res.message)
                }}
                onRestoreTidakHadir={async () => {
                  const res = await setGuestAttendance(selected.id, 'belum_hadir')
                  flashInline(res.message)
                }}
                onUndo={async (id) => {
                  const res = await undoCheckIn(id)
                  lastScanRef.current = null
                  checkInGuardRef.current.release(selected.id)
                  flashInline(res.message)
                }}
              />
            ) : null}
          </section>
        ) : (
          <section className="card relative flex min-h-0 flex-1 flex-col overflow-hidden" aria-label="Cari tamu">
            <div className="shrink-0 space-y-2.5 border-b border-line/70 p-3 sm:p-3.5">
              <div className="flex min-w-0 items-center gap-2">
                <SearchBar
                  compact
                  className="min-w-0 flex-1"
                  inputRef={searchRef}
                  value={query}
                  onChange={(v) => {
                    setQuery(v)
                    clearCount()
                  }}
                  onEnter={() => {
                    const trimmed = query.trim()
                    if (trimmed) {
                      const norm = scanner.normalizeScanValue(trimmed)
                      const parsed = parseGuestQrPayload(norm, activeEventSlug, {
                        alternateSlugs: alternateEventSlugs,
                      })
                      if (
                        (!parsed.ok && parsed.reason === 'event_mismatch') ||
                        (parsed.ok && (guestByToken.has(parsed.token) || parsed.format !== 'raw_token'))
                      ) {
                        handleScan(trimmed)
                        return
                      }
                    }
                    if (list[0]) {
                      setSelectionDismissed(false)
                      setSelectedId(list[0].id)
                      clearCount()
                    }
                  }}
                  placeholder="Cari nama tamu..."
                />
                <button
                  type="button"
                  onClick={() => setFiltersOpen((o) => !o)}
                  aria-expanded={filtersOpen}
                  aria-label="Filter tamu"
                  className={`btn-soft !min-h-[44px] shrink-0 !px-3 text-sm ${filtersActive ? '!border-primary-solid/50 !bg-primary-bg !text-primary-text' : ''}`}
                  title="Filter kategori dan status"
                >
                  {filtersOpen ? <ChevronUp size={18} aria-hidden /> : <ChevronDown size={18} aria-hidden />}
                  Filter
                </button>
                {canCheckIn && (
                  <>
                    <button
                      type="button"
                      aria-pressed={cameraOpen}
                      aria-label={!cameraOpen ? 'Aktifkan kamera scan QR' : 'Matikan kamera scan QR'}
                      className={`!min-h-[44px] shrink-0 !px-3.5 text-sm transition-[transform,background-color,box-shadow,filter] duration-150 ${
                        !cameraOpen
                          ? 'btn-tint'
                          : cameraStatus === 'error'
                            ? 'btn-danger border border-warn-text/30'
                            : cameraStatus === 'starting' || cameraStatus === 'paused'
                              ? 'btn-tint border border-primary-solid/40'
                              : `btn-primary ring-2 ring-offset-1 ring-offset-surface ${
                                  scanPulse === 'success'
                                    ? 'ring-primary-solid brightness-105'
                                    : scanPulse === 'warn'
                                      ? 'ring-warn-text/60'
                                      : 'ring-primary-solid/30'
                                }`
                      }`}
                      onClick={toggleCamera}
                      title={!cameraOpen ? 'Aktifkan kamera scan QR' : 'Kamera QR aktif — ketuk untuk mematikan'}
                    >
                      {cameraOpen && cameraStatus === 'starting' ? (
                        <Loader2 size={17} className="animate-spin" aria-hidden />
                      ) : cameraOpen && cameraStatus === 'active' ? (
                        <span className="h-2 w-2 shrink-0 rounded-full bg-white" aria-hidden />
                      ) : (
                        <QrCode size={18} aria-hidden />
                      )}
                      <span className="hidden sm:inline">
                        {!cameraOpen
                          ? 'Scan QR'
                          : cameraStatus === 'starting'
                            ? 'Memuat…'
                            : cameraStatus === 'paused'
                              ? 'QR Dijeda'
                              : cameraStatus === 'error'
                                ? 'Kamera'
                                : 'QR Aktif'}
                      </span>
                    </button>
                    <button
                      type="button"
                      aria-label="Tambah walk-in"
                      className="btn-tint !min-h-[44px] shrink-0 !px-3.5 text-sm"
                      onClick={() => setWalkIn(query.trim())}
                      title="Tamu walk-in"
                    >
                      <UserPlus size={18} aria-hidden />
                      <span className="hidden sm:inline">Walk-in</span>
                    </button>
                  </>
                )}
              </div>

              {canCheckIn && cameraOpen && (
                <Suspense
                  fallback={
                    <div className="dock-in flex h-[192px] w-full shrink-0 items-center justify-center gap-2 rounded-xl border border-line bg-subtle text-xs font-semibold text-mute">
                      <Loader2 size={16} className="animate-spin text-primary-solid" aria-hidden />
                      Menyiapkan kamera…
                    </div>
                  }
                >
                  <CameraQrScanner
                    paused={scannerPaused}
                    onClose={closeCamera}
                    onScan={(raw) => handleScan(raw, 'camera')}
                    onStatusChange={setCameraStatus}
                    pill={dockPill}
                    pulse={scanPulse}
                  />
                </Suspense>
              )}

              {filtersOpen && (
                <div className="grid grid-cols-3 gap-2 border-t border-line/80 pt-2">
                  <SelectDropdown<string>
                    value={tierFilter}
                    onChange={setTierFilter}
                    ariaLabel="Filter tipe tamu"
                    compact
                    className="min-w-0"
                    options={tierSelectOptions}
                  />
                  <SelectDropdown<string>
                    value={categoryFilter}
                    onChange={setCategoryFilter}
                    ariaLabel="Filter kategori tamu"
                    compact
                    className="min-w-0"
                    options={categorySelectOptions}
                  />
                  <SelectDropdown<StatusFilter>
                    value={statusFilter}
                    onChange={setStatusFilter}
                    ariaLabel="Filter kehadiran"
                    compact
                    className="min-w-0"
                    options={[
                      { value: 'all', label: 'Kehadiran' },
                      { value: 'pending', label: 'Belum hadir' },
                      { value: 'arrived', label: 'Hadir' },
                      { value: 'absent', label: 'Tidak hadir' },
                    ]}
                  />
                  {statusFilter === 'arrived' && (
                    <span className="col-span-3 inline-flex w-fit items-center rounded-lg bg-subtle px-2.5 py-1.5 text-xs font-semibold text-mute">
                      Terbaru lebih dulu
                    </span>
                  )}
                </div>
              )}

              {activeArea && (
                <div className="flex items-center justify-between rounded-xl bg-primary-bg px-3 py-2 text-xs font-bold text-primary-text">
                  <span className="inline-flex min-w-0 items-center gap-1.5">
                    <MapPin size={14} className="shrink-0" aria-hidden />
                    <span className="truncate">Area: {activeArea.label}</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => setAreaFilter(null)}
                    className="ml-2 shrink-0 rounded-lg p-1 hover:bg-surface/60"
                    aria-label="Hapus filter area"
                  >
                    <X size={14} aria-hidden />
                  </button>
                </div>
              )}

              {scanBanner && (
                <ScanBannerStrip
                  banner={scanBanner}
                  busy={scanActionBusy}
                  onDismiss={() => setScanBanner(null)}
                  onEditGuest={openGuestFromScan}
                  onCheckInRemaining={checkInRemainingFromScan}
                />
              )}
            </div>

            <div
              className={`min-h-0 flex-1 space-y-2 overflow-y-auto p-3 [overscroll-behavior:contain] sm:p-3.5 ${
                lastBarHidden ? 'pb-14 sm:pb-14' : ''
              }`}
            >
              {visibleList.map((g) => {
                const isAbsent = g.attendanceStatus === 'tidak_hadir'
                const a = isAbsent ? 0 : (stats.arrivedByGuest.get(g.id) ?? 0)
                const tb = g.tableId ? tableName.get(g.tableId) : undefined
                const looseLabels = guestLooseChairLabels(g, chairById)
                const roomLbl = guestRoomLabel(g, hasMultiRoom, tableById, chairById, roomNameById, firstRoomId)
                return (
                  <button
                    key={g.id}
                    type="button"
                    data-guest-card
                    onClick={() => {
                      setSelectionDismissed(false)
                      setWalkIn(null)
                      setSelectedId(g.id)
                      clearCount()
                    }}
                    className={`cv-row flex min-h-[70px] w-full items-center gap-3 rounded-xl border px-3.5 py-2.5 text-left transition-[transform,background-color,border-color] duration-150 active:scale-[0.99] ${
                      isAbsent
                        ? 'border-absent-text/40 bg-absent-bg/30 hover:bg-absent-bg/50'
                        : 'border-line bg-surface hover:bg-subtle'
                    }`}
                  >
                    <div className="min-w-0 flex-1 overflow-hidden">
                      <p
                        className="min-w-0 truncate text-base font-semibold leading-snug"
                        title={`${fullName(g)}${g.category ? ` · ${g.category}` : ''}`}
                      >
                        <span className="align-middle">{fullName(g)}</span>
                        {g.category ? (
                          <CategoryBadge
                            className="ml-2 shrink-0 align-middle !inline-flex"
                            name={g.category}
                            color={g.categoryColor}
                            vip={Boolean(g.isVip && !g.tierIsPriority)}
                          />
                        ) : null}
                      </p>
                      <CheckinGuestMeta
                        g={g}
                        tableName={tb}
                        looseLabels={looseLabels}
                        roomLabel={roomLbl}
                        showRoom={hasMultiRoom}
                      />
                    </div>
                    <CheckinStatusColumn
                      g={g}
                      arrived={a}
                      arrivedAt={a > 0 ? lastArrivedAt.get(g.id) : undefined}
                    />
                    <ChevronRight className="shrink-0 text-mute" size={19} aria-hidden />
                  </button>
                )
              })}

              {hasMoreListMatches && (
                <p
                  data-search-cap-hint
                  className="rounded-xl border border-dashed border-line bg-subtle/70 px-3.5 py-2.5 text-center text-xs font-semibold text-mute tabular-nums"
                >
                  Menampilkan {visibleList.length} dari {list.length} tamu — ketik untuk mempersempit...
                </p>
              )}

              {list.length === 0 && guests.length > 0 && (
                <>
                  {query.trim() && canCheckIn ? (
                    <button
                      type="button"
                      onClick={() => setWalkIn(query.trim())}
                      className="flex min-h-[84px] w-full items-center gap-3.5 rounded-xl border-2 border-dashed border-primary-solid bg-primary-bg px-4 py-3 text-left text-primary-text transition-transform active:scale-[0.99]"
                    >
                      <UserPlus size={24} className="shrink-0" aria-hidden />
                      <span className="min-w-0 flex-1">
                        <span className="block text-xs font-semibold">Tidak ada tamu yang cocok</span>
                        <span className="block truncate text-lg font-bold">
                          Tambah walk-in: “{query.trim()}”
                        </span>
                      </span>
                      <ArrowRight size={20} aria-hidden />
                    </button>
                  ) : (
                    <EmptyState
                      title="Tidak ada tamu di filter ini"
                      hint="Ganti kategori atau status untuk melihat tamu lainnya."
                    />
                  )}
                </>
              )}
              {list.length === 0 && guests.length === 0 && (
                <EmptyState
                  title="Belum ada tamu"
                  hint="Tamu tanpa undangan bisa langsung dicatat lewat tombol Walk-in."
                />
              )}
            </div>

            <LastCheckinBar
              hidden={lastBarHidden}
              onHiddenChange={setLastBarHidden}
              inlineFeedback={inlineFeedback}
              onClearFeedback={() => setInlineFeedback(null)}
              lastArrival={lastArrival}
              lastGuest={lastGuest}
              onUndoLast={doUndoLast}
            />
          </section>
        )}
      </div>
    )
  }

  return (
    <div
      className="flex h-full min-h-0 flex-col gap-3 overflow-hidden md:landscape:gap-3 md:landscape:overflow-visible"
      // Sentuhan pertama di mana pun — termasuk pada kartu sapaannya sendiri —
      // menutup sapaan lebih dulu. Capture-phase membuatnya berjalan sebelum tombol
      // di dalamnya bereaksi, jadi staf tidak perlu mengetuk dua kali.
      onPointerDownCapture={dismissGreeting}
    >
      <div className="shrink-0 md:landscape:hidden">
        <EventStatsStrip items={portraitMetricItems} />
      </div>

      {scanBanner && !cameraOpen && (
        <ScanBannerStrip
          banner={scanBanner}
          busy={scanActionBusy}
          onDismiss={() => setScanBanner(null)}
          onEditGuest={openGuestFromScan}
          onCheckInRemaining={checkInRemainingFromScan}
        />
      )}

      <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-hidden max-md:gap-2 md:landscape:grid md:landscape:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)] md:landscape:gap-3 md:landscape:overflow-hidden lg:landscape:grid lg:landscape:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)] lg:landscape:overflow-hidden">
          {/* Kiri: pencarian, walk-in, dan daftar tamu */}
          <section
            className="card flex shrink-0 flex-col gap-1.5 overflow-hidden p-2.5 max-md:gap-1.5 portrait:flex-none md:landscape:min-h-0 md:landscape:shrink md:landscape:gap-2.5 md:landscape:overflow-visible md:landscape:p-3.5 lg:landscape:min-h-0 lg:landscape:shrink lg:landscape:max-h-none lg:landscape:overflow-visible"
            aria-label="Cari tamu"
          >
              <div className="flex min-w-0 items-center gap-2">
                <SearchBar
                  compact
                  className="min-w-0 flex-1"
                  inputRef={searchRef}
                  value={query}
                  onChange={(v) => {
                    setQuery(v)
                    setSelectedId(null)
                    clearCount()
                    dismissGreeting()
                  }}
                  onEnter={() => {
                    const trimmed = query.trim()
                    if (trimmed) {
                      const norm = scanner.normalizeScanValue(trimmed)
                      const parsed = parseGuestQrPayload(norm, activeEventSlug, {
                        alternateSlugs: alternateEventSlugs,
                      })
                      if (
                        (!parsed.ok && parsed.reason === 'event_mismatch') ||
                        (parsed.ok && (guestByToken.has(parsed.token) || parsed.format !== 'raw_token'))
                      ) {
                        handleScan(trimmed)
                        return
                      }
                    }
                    if (list[0]) {
                      setSelectionDismissed(false)
                      setSelectedId(list[0].id)
                      clearCount()
                      dropGreeting()
                    }
                  }}
                  placeholder="Cari nama tamu..."
                />
                <button
                  type="button"
                  onClick={() => setFiltersOpen((o) => !o)}
                  aria-expanded={filtersOpen}
                  className={`btn-soft !min-h-[38px] shrink-0 !px-2 text-sm max-md:!text-xs md:landscape:!min-h-[46px] md:landscape:!px-3 md:landscape:!text-sm ${filtersActive ? '!border-primary-solid/50 !bg-primary-bg !text-primary-text' : ''}`}
                  title="Filter kategori dan status"
                >
                  {filtersOpen ? <ChevronUp size={18} aria-hidden /> : <ChevronDown size={18} aria-hidden />}
                  Filter
                </button>
                {canCheckIn && (
                  <>
                    <button
                      type="button"
                      aria-pressed={cameraOpen}
                      className={`!min-h-[38px] shrink-0 !px-2.5 text-sm transition-[transform,background-color,box-shadow,filter] duration-150 max-md:!text-xs md:landscape:!min-h-[46px] md:landscape:!px-3 md:landscape:!text-sm ${
                        !cameraOpen
                          ? 'btn-tint'
                          : cameraStatus === 'error'
                            ? 'btn-danger border border-warn-text/30'
                            : cameraStatus === 'starting' || cameraStatus === 'paused'
                              ? 'btn-tint border border-primary-solid/40'
                              : `btn-primary ring-2 ring-offset-1 ring-offset-surface ${
                                  scanPulse === 'success'
                                    ? 'ring-primary-solid brightness-105'
                                    : scanPulse === 'warn'
                                      ? 'ring-warn-text/60'
                                      : 'ring-primary-solid/30'
                                }`
                      }`}
                      onClick={toggleCamera}
                      title={
                        !cameraOpen
                          ? 'Aktifkan kamera scan QR'
                          : cameraStatus === 'starting'
                            ? 'Menyiapkan kamera… Ketuk untuk membatalkan'
                            : cameraStatus === 'paused'
                              ? 'Kamera QR dijeda sementara'
                              : 'Kamera QR aktif — ketuk untuk mematikan'
                      }
                    >
                      {cameraOpen && cameraStatus === 'starting' ? (
                        <Loader2 size={17} className="animate-spin" aria-hidden />
                      ) : cameraOpen && cameraStatus === 'active' ? (
                        <span className="h-2 w-2 shrink-0 rounded-full bg-white" aria-hidden />
                      ) : (
                        <QrCode size={18} aria-hidden />
                      )}
                      <span className="hidden sm:inline">
                        {!cameraOpen
                          ? 'Scan QR'
                          : cameraStatus === 'starting'
                            ? 'Memuat…'
                            : cameraStatus === 'paused'
                              ? 'QR Dijeda'
                              : cameraStatus === 'error'
                                ? 'Kamera'
                                : 'QR Aktif'}
                      </span>
                    </button>
                    <button
                      type="button"
                      className="btn-tint !min-h-[38px] shrink-0 !px-2 text-sm max-md:!text-xs md:landscape:!min-h-[46px] md:landscape:!px-3 md:landscape:!text-sm"
                      onClick={() => setWalkIn(query.trim())}
                      title="Tamu walk-in"
                    >
                      <UserPlus size={18} aria-hidden />
                      <span className="hidden sm:inline">Walk-in</span>
                    </button>
                  </>
                )}
              </div>

              {canCheckIn && cameraOpen && (
                <Suspense
                  fallback={
                    <div className="dock-in flex h-[184px] w-full shrink-0 items-center justify-center gap-2 rounded-xl border border-line bg-subtle text-xs font-semibold text-mute sm:h-[192px]">
                      <Loader2 size={16} className="animate-spin text-primary-solid" aria-hidden />
                      Menyiapkan kamera…
                    </div>
                  }
                >
                  <CameraQrScanner
                    paused={scannerPaused}
                    onClose={closeCamera}
                    onScan={(raw) => handleScan(raw, 'camera')}
                    onStatusChange={setCameraStatus}
                    pill={dockPill}
                    pulse={scanPulse}
                  />
                </Suspense>
              )}

              {filtersOpen && (
                <div className="grid grid-cols-3 gap-2 border-t border-line/80 pt-2">
                  <SelectDropdown<string>
                    value={tierFilter}
                    onChange={setTierFilter}
                    ariaLabel="Filter tipe tamu"
                    compact
                    className="min-w-0"
                    options={tierSelectOptions}
                  />
                  <SelectDropdown<string>
                    value={categoryFilter}
                    onChange={setCategoryFilter}
                    ariaLabel="Filter kategori tamu"
                    compact
                    className="min-w-0"
                    options={categorySelectOptions}
                  />
                  <SelectDropdown<StatusFilter>
                    value={statusFilter}
                    onChange={setStatusFilter}
                    ariaLabel="Filter kehadiran"
                    compact
                    className="min-w-0"
                    options={[
                      { value: 'all', label: 'Kehadiran' },
                      { value: 'pending', label: 'Belum hadir' },
                      { value: 'arrived', label: 'Hadir' },
                      { value: 'absent', label: 'Tidak hadir' },
                    ]}
                  />
                  {statusFilter === 'arrived' && (
                    <span className="col-span-3 inline-flex w-fit items-center rounded-lg bg-subtle px-2.5 py-1.5 text-xs font-semibold text-mute">
                      Terbaru lebih dulu
                    </span>
                  )}
                </div>
              )}

              {activeArea && (
                <div className="flex items-center justify-between rounded-xl bg-primary-bg px-3 py-2 text-xs font-bold text-primary-text">
                  <span className="inline-flex min-w-0 items-center gap-1.5">
                    <MapPin size={14} className="shrink-0" aria-hidden />
                    <span className="truncate">Area: {activeArea.label}</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => setAreaFilter(null)}
                    className="ml-2 shrink-0 rounded-lg p-1 hover:bg-surface/60"
                    aria-label="Hapus filter area"
                  >
                    <X size={14} aria-hidden />
                  </button>
                </div>
              )}

              <div
                className="min-h-0 flex-1 space-y-1 overflow-y-auto pt-0.5 pr-2.5 [overscroll-behavior:contain] [scroll-padding-top:0.35rem] portrait:max-h-[13.5rem] md:landscape:max-h-none md:landscape:pr-1.5"
                onClick={(e) => {
                  if ((e.target as HTMLElement).closest('[data-guest-card]')) return
                  clearGuestSelection()
                }}
              >
                {visibleList.map((g) => {
                  const isAbsent = g.attendanceStatus === 'tidak_hadir'
                  const a = isAbsent ? 0 : (stats.arrivedByGuest.get(g.id) ?? 0)
                  const active = g.id === selected?.id && walkIn === null
                  const tb = g.tableId ? tableName.get(g.tableId) : undefined
                  const looseLabels = guestLooseChairLabels(g, chairById)
                  const roomLbl = guestRoomLabel(g, hasMultiRoom, tableById, chairById, roomNameById, firstRoomId)
                  return (
                    <button
                      key={g.id}
                      type="button"
                      data-guest-card
                      onClick={() => {
                        if (active) {
                          clearGuestSelection()
                          return
                        }
                        setSelectionDismissed(false)
                        setWalkIn(null)
                        setSelectedId(g.id)
                        clearCount()
                        dropGreeting()
                      }}
                      aria-pressed={active}
                      className={`cv-row flex min-h-[64px] w-full items-center gap-2 rounded-xl border px-2.5 py-2 text-left transition-[transform,background-color,border-color,box-shadow] duration-150 active:scale-[0.99] portrait:h-16 portrait:min-h-16 portrait:max-h-16 portrait:gap-2 portrait:px-2.5 portrait:py-1 md:landscape:h-auto md:landscape:min-h-[72px] md:landscape:max-h-none md:landscape:gap-2.5 md:landscape:px-3 md:landscape:py-2.5 ${
                        active
                          ? 'border-primary-solid bg-subtle shadow-[inset_0_0_0_2px_var(--color-primary-solid)]'
                          : isAbsent
                            ? 'border-absent-text/40 bg-absent-bg/30 hover:bg-absent-bg/50'
                            : 'border-line bg-surface hover:bg-subtle'
                      }`}
                    >
                      <div className="min-w-0 flex-1 overflow-hidden">
                        <p
                          className="min-w-0 truncate text-[15px] font-semibold leading-snug md:landscape:text-base"
                          title={`${fullName(g)}${g.category ? ` · ${g.category}` : ''}`}
                        >
                          <span className="align-middle">{fullName(g)}</span>
                          {g.category ? (
                            <CategoryBadge
                              className="ml-2 shrink-0 align-middle !inline-flex"
                              name={g.category}
                              color={g.categoryColor}
                              vip={Boolean(g.isVip && !g.tierIsPriority)}
                            />
                          ) : null}
                        </p>
                        <CheckinGuestMeta
                          g={g}
                          tableName={tb}
                          looseLabels={looseLabels}
                          roomLabel={roomLbl}
                          showRoom={hasMultiRoom}
                        />
                      </div>
                      <CheckinStatusColumn
                        g={g}
                        arrived={a}
                        arrivedAt={a > 0 ? lastArrivedAt.get(g.id) : undefined}
                      />
                      <ChevronRight className="hidden shrink-0 text-mute sm:block" size={18} aria-hidden />
                    </button>
                  )
                })}

                {hasMoreListMatches && (
                  <p
                    data-search-cap-hint
                    className="rounded-xl border border-dashed border-line bg-subtle/70 px-3 py-2 text-center text-xs font-semibold text-mute tabular-nums"
                  >
                    Menampilkan {visibleList.length} dari {list.length} tamu — ketik untuk mempersempit...
                  </p>
                )}

                {list.length === 0 && guests.length > 0 && (
                  <>
                    {query.trim() && canCheckIn ? (
                      <button
                        type="button"
                        onClick={() => setWalkIn(query.trim())}
                        className="flex min-h-[84px] w-full items-center gap-3.5 rounded-xl border-2 border-dashed border-primary-solid bg-primary-bg px-4 py-3 text-left text-primary-text transition-transform active:scale-[0.99]"
                      >
                        <UserPlus size={26} className="shrink-0" aria-hidden />
                        <span className="min-w-0 flex-1">
                          <span className="block text-xs font-semibold">Tidak ada tamu yang cocok</span>
                          <span className="block truncate text-lg font-bold">
                            Tambah walk-in: “{query.trim()}”
                          </span>
                        </span>
                        <ArrowRight size={20} aria-hidden />
                      </button>
                    ) : (
                      <EmptyState
                        title="Tidak ada tamu di filter ini"
                        hint="Ganti kategori atau status untuk melihat tamu lainnya."
                      />
                    )}
                  </>
                )}
                {list.length === 0 && guests.length === 0 && (
                  <EmptyState
                    title="Belum ada tamu"
                    hint="Tamu tanpa undangan bisa langsung dicatat lewat tombol Walk-in."
                  />
                )}
              </div>
            </section>

          <div className="flex min-h-0 flex-1 flex-col gap-2 max-md:min-h-0 max-md:overflow-hidden portrait:min-h-0 portrait:flex-1 portrait:overflow-hidden md:landscape:gap-3">
            <div className="hidden shrink-0 md:landscape:block">
              <CheckinStats
                pct={pct}
                stats={stats}
                className="card grid grid-cols-2 gap-x-4 gap-y-2 px-4 py-3 xl:grid-cols-4"
              />
            </div>

            {/* Rincian tamu / walk-in + check-in terbaru */}
            <section
              className="card relative flex min-h-0 flex-1 flex-col overflow-hidden max-md:min-h-0 md:landscape:min-h-0 lg:min-h-0"
              aria-label="Panel check-in"
            >
              <div
                className={`min-h-0 flex-1 overflow-y-auto p-3 [overscroll-behavior:contain] max-md:p-2.5 portrait:p-2.5 md:landscape:p-4 ${
                  lastBarHidden ? 'pb-14 md:landscape:pb-14' : ''
                }`}
              >
                {walkIn !== null && eventId ? (
                  <WalkInForm
                    key={walkIn}
                    initialName={walkIn}
                    eventId={eventId}
                    canManageSeating={canManageSeating}
                    onCancel={() => setWalkIn(null)}
                    onDone={(name, people, undo) => {
                      setWalkIn(null)
                      setQuery('')
                      flashInline(`Walk-in ${name} hadir (${people} orang)`, undo)
                    }}
                  />
                ) : selected ? (
                  <GuestPanel
                    key={selected.id}
                    guest={selected}
                    tableName={selected.tableId ? tableName.get(selected.tableId) : undefined}
                    looseLabels={guestLooseChairLabels(selected, chairById)}
                    roomLabel={guestRoomLabel(
                      selected,
                      hasMultiRoom,
                      tableById,
                      chairById,
                      roomNameById,
                      firstRoomId,
                    )}
                    showRoom={hasMultiRoom}
                    areaLabel={selected.areaId ? areaById.get(selected.areaId)?.label : undefined}
                    arrived={selectedArrived}
                    count={count}
                    setCount={(n) => setCountFor(selected.id, n)}
                    tableSelectOptions={tableSelectOptions}
                    looseSeatOptions={looseSeatOptions}
                    canManageSeating={canManageSeating}
                    canMarkTidakHadir={canMarkTidakHadir}
                    canCheckIn={canCheckIn}
                    disabled={isStale}
                    history={(stats.arrivalsByGuest.get(selected.id) ?? [])
                      .slice()
                      .sort((a, b) => b.arrivedAt.localeCompare(a.arrivedAt))}
                    onCheckIn={() =>
                      void doCheckIn(
                        selected,
                        count,
                        // Tamu ini sudah punya catatan kedatangan → lanjutkan mencatat
                        // (termasuk bila melebihi jumlah undangan). Pindai ganda tetap
                        // aman karena jalur pemindai memakai add = false.
                        selectedArrived > 0,
                      )
                    }
                    // Tamu "tidak hadir" yang ternyata datang: catat seluruh rombongannya
                    // sekaligus — tidak ada stepper di panel itu, jadi `count` tetap 0.
                    onCheckInAll={() => void doCheckIn(selected, Math.max(1, selected.peopleInvited))}
                    onReset={() => {
                      clearGuestSelection()
                      setQuery('')
                      clearCount()
                      searchRef.current?.focus()
                    }}
                    onAssign={async (tableId) => {
                      const res = await seatGuestAtTable({ chairs, guests, tables }, selected.id, tableId)
                      flashInline(res.message)
                    }}
                    onAssignLooseChair={async (chairId) => {
                      const res = await seatGuestOnChair({ chairs, guests, tables }, selected.id, chairId)
                      flashInline(res.message)
                    }}
                    onAssignLooseAuto={async () => {
                      const res = await seatGuestAtLooseChairs({ chairs, guests, tables }, selected.id)
                      flashInline(res.message)
                    }}
                    onMarkTidakHadir={async () => {
                      const res = await setGuestAttendance(selected.id, 'tidak_hadir')
                      flashInline(res.message)
                    }}
                    onRestoreTidakHadir={async () => {
                      const res = await setGuestAttendance(selected.id, 'belum_hadir')
                      flashInline(res.message)
                    }}
                    onUndo={async (id) => {
                      const res = await undoCheckIn(id)
                      lastScanRef.current = null
                      checkInGuardRef.current.release(selected.id)
                      flashInline(res.message)
                    }}
                  />
                ) : greetGuest ? (
                  <WelcomeGreeting
                    key={`${greetGuest.id}-${greeting?.seq ?? 0}`}
                    guest={greetGuest}
                    arrivedNow={greeting?.arrivedNow ?? 0}
                    tableName={greetGuest.tableId ? tableName.get(greetGuest.tableId) : undefined}
                    looseLabels={guestLooseChairLabels(greetGuest, chairById)}
                    areaLabel={greetGuest.areaId ? areaById.get(greetGuest.areaId)?.label : undefined}
                    leaving={greetingLeaving}
                  />
                ) : (
                  <div className="flex h-full min-h-0 flex-col items-center justify-center gap-2 px-4 py-2 text-center max-md:gap-1.5 max-md:px-3 md:landscape:gap-2.5 md:landscape:px-6">
                    <Users size={32} strokeWidth={1.5} className="text-mute max-md:h-7 max-md:w-7 md:landscape:h-10 md:landscape:w-10" aria-hidden />
                    <p className="font-display text-lg font-semibold text-ink max-md:text-base md:landscape:text-xl">
                      Antrean siap
                    </p>
                    <p className="max-w-xs text-sm text-mute max-md:text-xs max-md:leading-snug md:landscape:text-sm">
                      Ketik nama tamu di atas. Satu hasil langsung terbuka: naikkan jumlah orang, lalu tekan Tandai hadir
                      — sapaan untuk tamu muncul sesudahnya.
                    </p>
                  </div>
                )}
              </div>

              {/* Bilah status tenang: pembaruan terbaru + batalkan (dapat diseret ke bawah atau disembunyikan). */}
              <LastCheckinBar
                compact
                hidden={lastBarHidden}
                onHiddenChange={setLastBarHidden}
                inlineFeedback={inlineFeedback}
                onClearFeedback={() => setInlineFeedback(null)}
                lastArrival={lastArrival}
                lastGuest={lastGuest}
                onUndoLast={doUndoLast}
              />
            </section>
          </div>
        </div>
    </div>
  )
}

function PortraitCheckinToast({
  notice,
  leaving,
  undoBusy,
  onDismiss,
  onUndo,
}: {
  notice: PortraitCheckinNotice
  leaving: boolean
  undoBusy: boolean
  onDismiss: () => void
  onUndo: (notice: PortraitCheckinNotice) => Promise<void>
}) {
  return (
    <div
      role="status"
      aria-live="polite"
      onClick={(e) => {
        if ((e.target as HTMLElement).closest('button')) return
        onDismiss()
      }}
      className={`fixed inset-x-4 top-[max(0.85rem,env(safe-area-inset-top))] z-[72] mx-auto flex max-w-xl cursor-pointer items-center gap-3 rounded-2xl border border-primary-solid/45 bg-surface px-4 py-3 shadow-soft ring-1 ring-primary-solid/15 ${
        leaving ? 'portrait-notice-out' : 'portrait-notice-in'
      }`}
    >
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-primary-bg text-primary-text">
        <CheckCircle2 size={21} aria-hidden />
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <p className="truncate text-base font-bold text-ink">{notice.guestName}</p>
          <span className="shrink-0 rounded-full bg-primary-bg px-2.5 py-0.5 text-xs font-bold tabular-nums text-primary-text">
            {notice.pax} org
          </span>
        </div>
        <p className="mt-0.5 flex items-center gap-1.5 truncate text-sm font-bold text-primary-text">
          <SeatIcon size={14} className="shrink-0" aria-hidden />
          <span className="truncate">{notice.seatLabel ?? 'Kursi sedang disiapkan'}</span>
        </p>
      </div>
      {notice.arrivalId && (
        <button
          type="button"
          disabled={undoBusy}
          className="btn-danger !min-h-[42px] shrink-0 !px-3.5 text-sm"
          onClick={() => void onUndo(notice)}
        >
          <Undo2 size={15} aria-hidden /> Undo
        </button>
      )}
    </div>
  )
}

function ScanBannerStrip({
  banner,
  busy,
  onDismiss,
  onEditGuest,
  onCheckInRemaining,
}: {
  banner: ScanBanner
  busy: boolean
  onDismiss: () => void
  onEditGuest: (guestId: string) => void
  onCheckInRemaining: (guestId: string, remaining: number) => Promise<void>
}) {
  const tone =
    banner.kind === 'complete'
      ? 'border-line bg-surface text-ink'
      : 'border-warn-text/35 bg-warn-bg text-warn-text'

  return (
    <div
      role="status"
      aria-live="polite"
      onClick={(e) => {
        if ((e.target as HTMLElement).closest('button')) return
        onDismiss()
      }}
      className={`animate-pop flex shrink-0 cursor-pointer flex-wrap items-center justify-between gap-2 rounded-2xl border px-3.5 py-2.5 shadow-soft ${tone}`}
    >
      <div className="flex min-w-0 flex-1 items-center gap-2.5">
        <AlertTriangle size={20} className="shrink-0 text-warn-text" aria-hidden />
        <div className="min-w-0 flex-1">
          {banner.kind === 'partial' && (
            <p className="text-sm font-bold">
              Sudah hadir sebagian: {banner.guestName} ({banner.arrived}/{banner.invited} org)
            </p>
          )}
          {banner.kind === 'complete' && (
            <p className="text-sm font-bold text-ink">
              {banner.statusLabel || formatAlreadyCheckedInLabel(banner.checkedInAt).message} —{' '}
              {banner.guestName} ({banner.arrived}/{banner.invited} org)
            </p>
          )}
          {banner.kind === 'absent' && (
            <p className="text-sm font-bold">{banner.guestName} berstatus tidak hadir.</p>
          )}
          {banner.kind === 'warning' && <p className="text-sm font-bold">{banner.message}</p>}
        </div>
      </div>

      <div className="flex shrink-0 flex-wrap items-center gap-1.5">
        {banner.kind === 'partial' && (
          <button
            type="button"
            disabled={busy}
            className="btn-primary !min-h-[38px] !px-3 text-xs"
            onClick={() => void onCheckInRemaining(banner.guestId, banner.remaining)}
          >
            Catat sisa (+{banner.remaining})
          </button>
        )}
        {banner.kind !== 'warning' && (
          <button
            type="button"
            className="btn-soft !min-h-[38px] !px-3 text-xs"
            onClick={() => onEditGuest(banner.guestId)}
          >
            Lihat tamu
          </button>
        )}
        <button
          type="button"
          aria-label="Tutup pemberitahuan"
          className="flex h-9 w-9 items-center justify-center rounded-lg text-mute hover:bg-surface/60 hover:text-ink"
          onClick={onDismiss}
        >
          <X size={16} aria-hidden />
        </button>
      </div>
    </div>
  )
}

/* --------------------------- Potongan daftar --------------------------- */

type CheckinStatsData = ReturnType<typeof computeStats>

function rubberband(overshoot: number, dimension: number, constant = 0.28): number {
  return (overshoot * dimension * constant) / (dimension + constant * Math.abs(overshoot))
}

/**
 * Bilah "Check-in terakhir" dengan gestur seret-ke-bawah 1:1 (tanpa re-render
 * per frame) + tombol sembunyikan/tampilkan agar daftar tamu tetap lega.
 */
function LastCheckinBar({
  hidden,
  onHiddenChange,
  inlineFeedback,
  onClearFeedback,
  lastArrival,
  lastGuest,
  onUndoLast,
  compact = false,
}: {
  hidden: boolean
  onHiddenChange: (hidden: boolean) => void
  inlineFeedback: { text: string; undo?: () => Promise<void> } | null
  onClearFeedback: () => void
  lastArrival?: { id: string; peopleArrived: number; arrivedAt: string }
  lastGuest?: Guest
  onUndoLast: () => Promise<void>
  compact?: boolean
}) {
  const barRef = useRef<HTMLDivElement>(null)
  const dismissTimerRef = useRef<number | null>(null)
  const settleTimerRef = useRef<number | null>(null)
  const wasHiddenRef = useRef(hidden)
  const dragRef = useRef<{
    pointerId: number
    startX: number
    startY: number
    barHeight: number
    dragging: boolean
    lastY: number
    samples: { y: number; t: number }[]
  } | null>(null)
  const pillSwipeRef = useRef<{ pointerId: number; startY: number } | null>(null)

  const clearTimers = useCallback(() => {
    if (dismissTimerRef.current !== null) {
      window.clearTimeout(dismissTimerRef.current)
      dismissTimerRef.current = null
    }
    if (settleTimerRef.current !== null) {
      window.clearTimeout(settleTimerRef.current)
      settleTimerRef.current = null
    }
  }, [])

  useEffect(() => clearTimers, [clearTimers])

  // Transisi masuk halus saat dibuka kembali dari keadaan tersembunyi (bukan keyframe agar bisa diinterupsi).
  useEffect(() => {
    const wasHidden = wasHiddenRef.current
    wasHiddenRef.current = hidden
    if (hidden || !wasHidden) return
    const el = barRef.current
    if (!el) return
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    el.style.transition = 'none'
    el.style.transform = reduce ? 'translate3d(0, 0, 0)' : 'translate3d(0, 100%, 0)'
    el.style.opacity = '0'
    void el.offsetHeight
    el.style.transition = reduce
      ? 'opacity 160ms var(--ease-out)'
      : 'transform 220ms var(--ease-drawer), opacity 180ms var(--ease-out)'
    el.style.transform = 'translate3d(0, 0, 0)'
    el.style.opacity = '1'
    settleTimerRef.current = window.setTimeout(() => {
      settleTimerRef.current = null
      if (barRef.current && !dragRef.current) {
        barRef.current.style.transition = ''
        barRef.current.style.transform = ''
        barRef.current.style.opacity = ''
      }
    }, 240)
  }, [hidden])

  const animateHide = useCallback(() => {
    clearTimers()
    const el = barRef.current
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    if (!el || reduce) {
      onHiddenChange(true)
      return
    }
    el.style.willChange = 'transform, opacity'
    el.style.transition = 'transform 190ms var(--ease-drawer), opacity 150ms var(--ease-out)'
    el.style.transform = 'translate3d(0, 100%, 0)'
    el.style.opacity = '0'
    dismissTimerRef.current = window.setTimeout(() => {
      dismissTimerRef.current = null
      onHiddenChange(true)
    }, 185)
  }, [clearTimers, onHiddenChange])

  const onBarPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return
    if ((e.target as HTMLElement).closest('button')) return
    const el = barRef.current
    if (!el) return
    clearTimers()
    // Baca posisi visual terkini agar bar dapat ditangkap di tengah animasi tanpa melompat.
    const liveMatrix = typeof DOMMatrixReadOnly !== 'undefined' ? new DOMMatrixReadOnly(getComputedStyle(el).transform) : null
    const liveY = liveMatrix && Number.isFinite(liveMatrix.m42) ? liveMatrix.m42 : 0
    if (Math.abs(liveY) > 0.5) {
      el.style.transition = 'none'
      el.style.transform = `translate3d(0, ${liveY}px, 0)`
    }
    dragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY - liveY,
      barHeight: Math.max(56, el.offsetHeight),
      dragging: Math.abs(liveY) > 0.5,
      lastY: liveY,
      samples: [{ y: liveY, t: performance.now() }],
    }
  }

  const onBarPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current
    const el = barRef.current
    if (!d || !el || e.pointerId !== d.pointerId) return
    const dx = e.clientX - d.startX
    const dy = e.clientY - d.startY
    if (!d.dragging) {
      if (Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy)) {
        dragRef.current = null
        return
      }
      if (Math.abs(dy) < 6) return
      d.dragging = true
      try {
        el.setPointerCapture(e.pointerId)
      } catch {
        /* abaikan */
      }
      el.style.transition = 'none'
      el.style.willChange = 'transform, opacity'
    }
    const offsetY = dy >= 0 ? dy : -rubberband(-dy, d.barHeight, 0.25)
    const opacity = dy > 0 ? Math.max(0.35, 1 - (dy / (d.barHeight * 1.45)) * 0.65) : 1
    d.lastY = dy
    el.style.transform = `translate3d(0, ${offsetY}px, 0)`
    el.style.opacity = String(opacity)
    const now = performance.now()
    d.samples.push({ y: dy, t: now })
    while (d.samples.length > 5 && now - d.samples[0].t > 120) d.samples.shift()
  }

  const finishBarDrag = (e: React.PointerEvent<HTMLDivElement>, cancelled: boolean) => {
    const d = dragRef.current
    const el = barRef.current
    if (!d || !el || e.pointerId !== d.pointerId) return
    dragRef.current = null
    try {
      if (el.hasPointerCapture(e.pointerId)) el.releasePointerCapture(e.pointerId)
    } catch {
      /* abaikan */
    }
    if (!d.dragging) return

    const first = d.samples[0]
    const last = d.samples[d.samples.length - 1]
    const dt = Math.max(1, last.t - first.t)
    const vy = (last.y - first.y) / dt // px/ms
    const projectedY = d.lastY + vy * 95
    const shouldDismiss =
      !cancelled && (d.lastY >= Math.max(30, d.barHeight * 0.36) || vy > 0.32 || projectedY >= d.barHeight * 0.65)

    if (shouldDismiss) {
      animateHide()
      return
    }
    el.style.transition = 'transform 220ms var(--ease-out), opacity 180ms var(--ease-out)'
    el.style.transform = 'translate3d(0, 0, 0)'
    el.style.opacity = '1'
    settleTimerRef.current = window.setTimeout(() => {
      settleTimerRef.current = null
      if (barRef.current && !dragRef.current) {
        barRef.current.style.willChange = ''
        barRef.current.style.transition = ''
        barRef.current.style.transform = ''
        barRef.current.style.opacity = ''
      }
    }, 230)
  }

  if (hidden) {
    return (
      <div className="pointer-events-none absolute inset-x-0 bottom-2.5 z-20 flex justify-center px-3">
        <button
          type="button"
          onClick={() => onHiddenChange(false)}
          onPointerDown={(e) => {
            pillSwipeRef.current = { pointerId: e.pointerId, startY: e.clientY }
          }}
          onPointerMove={(e) => {
            const p = pillSwipeRef.current
            if (!p || p.pointerId !== e.pointerId) return
            if (p.startY - e.clientY >= 20) {
              pillSwipeRef.current = null
              onHiddenChange(false)
            }
          }}
          onPointerUp={() => {
            pillSwipeRef.current = null
          }}
          onPointerCancel={() => {
            pillSwipeRef.current = null
          }}
          aria-label="Tampilkan check-in terakhir"
          title="Tampilkan check-in terakhir (ketuk atau geser ke atas)"
          className="floor-island pointer-events-auto inline-flex min-h-[38px] select-none items-center gap-2 rounded-full px-3.5 py-1.5 text-xs font-bold text-ink transition-[transform,background-color] duration-[120ms] hover:bg-subtle active:scale-[0.97] [touch-action:pan-x]"
        >
          <ChevronUp size={15} className="text-primary-text" aria-hidden />
          <span>Check-in terakhir</span>
          {(inlineFeedback || lastArrival) && (
            <span className="h-1.5 w-1.5 rounded-full bg-primary-solid" aria-hidden />
          )}
        </button>
      </div>
    )
  }

  return (
    <div className="relative shrink-0 overflow-hidden">
      <div
        ref={barRef}
        onPointerDown={onBarPointerDown}
        onPointerMove={onBarPointerMove}
        onPointerUp={(e) => finishBarDrag(e, false)}
        onPointerCancel={(e) => finishBarDrag(e, true)}
        className={`select-none border-t border-line bg-subtle [touch-action:pan-x] ${
          compact ? 'px-3 pb-2 pt-1 md:landscape:px-4 md:landscape:pb-2.5' : 'px-4 pb-2.5 pt-1'
        }`}
      >
        <div
          className="mx-auto mb-1 flex w-20 cursor-grab items-center justify-center py-0.5 active:cursor-grabbing"
          title="Seret ke bawah untuk menyembunyikan"
          aria-hidden
        >
          <span className="h-1 w-9 rounded-full bg-[var(--handle-bar)]" />
        </div>
        <div className="flex items-center gap-2.5">
          <History size={18} className="shrink-0 text-mute" aria-hidden />
          <div className="min-w-0 flex-1">
            {inlineFeedback ? (
              <>
                <p className="text-[11px] font-bold text-primary-text">Pembaruan terbaru</p>
                <p className="truncate text-sm font-semibold text-ink">{inlineFeedback.text}</p>
              </>
            ) : (
              <>
                <p className="text-[11px] font-semibold text-mute">Check-in terakhir</p>
                {lastArrival ? (
                  <p className="truncate text-sm font-semibold">
                    {lastGuest ? fullName(lastGuest) : 'Tamu dihapus'}, {lastArrival.peopleArrived} orang,{' '}
                    {formatTime(lastArrival.arrivedAt)} · {relativeTime(lastArrival.arrivedAt)}
                  </p>
                ) : (
                  <p className="text-sm text-mute">Belum ada check-in</p>
                )}
              </>
            )}
          </div>
          {inlineFeedback?.undo ? (
            <button
              type="button"
              className="btn-soft !min-h-[40px] shrink-0 !px-3 text-sm"
              onClick={async () => {
                const fn = inlineFeedback.undo
                onClearFeedback()
                await fn?.()
              }}
            >
              <Undo2 size={16} aria-hidden /> Batalkan
            </button>
          ) : (
            <button
              type="button"
              className="btn-soft !min-h-[40px] shrink-0 !px-3 text-sm"
              onClick={() => void onUndoLast()}
              disabled={!lastArrival}
            >
              <Undo2 size={16} aria-hidden /> Undo
            </button>
          )}
          <button
            type="button"
            onClick={animateHide}
            aria-label="Sembunyikan check-in terakhir"
            title="Sembunyikan (atau seret ke bawah)"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-line bg-surface text-mute transition-[transform,background-color,color] duration-[120ms] hover:bg-canvas hover:text-ink active:scale-[0.97]"
          >
            <ChevronDown size={17} aria-hidden />
          </button>
        </div>
      </div>
    </div>
  )
}

function CheckinStats({
  stats,
  pct,
  compact = false,
  className = '',
}: {
  stats: CheckinStatsData
  pct: number
  compact?: boolean
  className?: string
}) {
  const numClass = compact ? 'font-display text-xl font-semibold leading-tight tabular-nums' : 'font-display text-2xl font-semibold leading-tight tabular-nums'
  const subClass = compact ? 'ml-1 text-xs font-medium text-mute' : 'ml-1 text-sm font-medium text-mute'
  const labelClass = compact ? 'text-[10px] font-semibold text-mute' : 'text-[11px] font-semibold text-mute'
  return (
    <div className={className}>
      <div className="min-w-0">
        <p className={labelClass}>Total hadir</p>
        <p className={numClass}>
          {stats.totalArrived}
          <span className={subClass}>/ {stats.totalInvited} orang</span>
        </p>
        <div className={`${compact ? 'mt-1 h-0.5' : 'mt-1.5 h-1'} overflow-hidden rounded-full bg-subtle`} aria-hidden>
          <div
            className="h-full origin-left rounded-full bg-primary-solid transition-transform duration-300"
            style={{ transform: `scaleX(${pct})` }}
          />
        </div>
      </div>
      <div className="min-w-0">
        <p className={labelClass}>Undangan hadir</p>
        <p className={numClass}>
          {stats.invitedGuestsArrived}
          <span className={subClass}>/ {stats.invitedGuests} undangan</span>
        </p>
      </div>
      <div className="min-w-0">
        <p className={labelClass}>Walk-in</p>
        <p className={numClass}>
          {stats.walkInPeople}
          <span className={subClass}>orang</span>
        </p>
      </div>
      <div className="min-w-0">
        <p className={labelClass}>Tidak hadir</p>
        <p className={`${numClass} text-absent-text`}>
          {stats.tidakHadirGuests}
          <span className={subClass}>({stats.tidakHadirPeople} org)</span>
        </p>
      </div>
    </div>
  )
}

function guestLooseChairLabels(g: Guest, chairById: Map<string, Chair>): string[] {
  if (g.tableId) return []
  return g.chairIds
    .map((cid) => chairById.get(cid))
    .filter((ch): ch is Chair => Boolean(ch && !ch.tableId))
    .map((ch) => ch.label)
}

function guestRoomLabel(
  g: Guest,
  hasMultiRoom: boolean,
  tableById: Map<string, SeatTable>,
  chairById: Map<string, Chair>,
  roomNameById: Map<string, string>,
  firstRoomId: string,
): string | null {
  if (!hasMultiRoom) return null
  if (g.tableId) {
    const tb = tableById.get(g.tableId)
    const rid = tb?.roomId ?? firstRoomId
    return roomNameById.get(rid) ?? null
  }
  for (const cid of g.chairIds) {
    const ch = chairById.get(cid)
    if (ch) {
      const rid = ch.roomId ?? firstRoomId
      return roomNameById.get(rid) ?? null
    }
  }
  return null
}

function checkinTableSelectOptions(
  loads: ReturnType<typeof computeTableLoads>,
  hasMultiRoom: boolean,
  roomNameById: Map<string, string>,
  firstRoomId: string,
) {
  return loads.map((l) => {
    const cap = l.remaining >= 0 ? `sisa ${l.remaining}` : `+${-l.remaining}`
    const room =
      hasMultiRoom && l.table.roomId
        ? (roomNameById.get(l.table.roomId) ?? roomNameById.get(firstRoomId))
        : undefined
    const badge = room ? `${room} · ${cap}` : cap
    return { value: l.table.id, label: l.table.name, badge }
  })
}

function CheckinGuestMeta({
  g,
  tableName,
  looseLabels,
  roomLabel,
  showRoom,
}: {
  g: Guest
  tableName?: string
  looseLabels: string[]
  roomLabel: string | null
  showRoom: boolean
}) {
  return (
    <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5">
      {g.tier ? (
        <TierBadge name={g.tier} color={g.tierColor} priority={g.tierIsPriority} />
      ) : null}
      <span className="inline-flex min-w-0 max-w-full items-center gap-1.5">
        {tableName ? (
          <TableBadge name={tableName} />
        ) : looseLabels.length > 0 ? (
          <span className="inline-flex max-w-[12rem] shrink-0 items-center gap-1 whitespace-nowrap text-xs font-semibold text-ink">
            <SeatIcon size={13} className="shrink-0 text-mute" aria-hidden />
            <span className="truncate">{looseLabels.join(', ')}</span>
          </span>
        ) : (
          <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap text-xs font-semibold text-absent-text">
            <SeatIcon size={13} className="shrink-0" aria-hidden />
            Kosong
          </span>
        )}
        {showRoom && roomLabel ? (
          <span className="shrink-0 text-[11px] font-semibold text-mute">{roomLabel}</span>
        ) : null}
      </span>
    </div>
  )
}

function CheckinStatusColumn({
  g,
  arrived,
  arrivedAt,
}: {
  g: Guest
  arrived: number
  arrivedAt?: string
}) {
  const isAbsent = g.attendanceStatus === 'tidak_hadir'
  const status = isAbsent ? 'tidak_hadir' : arrived > 0 ? 'hadir' : 'belum_hadir'
  return (
    <div className="flex shrink-0 flex-col items-end gap-0.5 pl-1">
      <div className="flex items-center gap-3">
        {status === 'hadir' && arrivedAt && (
          <span className="text-[10px] font-normal tabular-nums text-mute/75">{relativeTime(arrivedAt)}</span>
        )}
        <AttendanceBadge status={status} arrived={arrived} invited={g.peopleInvited} />
      </div>
      {!isAbsent && (
        <div className="flex items-center gap-2">
          {g.isWalkIn && <MetaText className="text-[10px] font-medium text-mute/80">Walk-in</MetaText>}
          <PaxCountBadge arrived={arrived} invited={g.peopleInvited} />
        </div>
      )}
    </div>
  )
}

/* --------------------------- Panel tamu --------------------------- */

/**
 * Panel "Selamat datang" yang tampil setelah tamu dicatat hadir.
 * Menggantikan buku petunjuk kosong ("Siap menyambut tamu…") dengan sesuatu yang
 * berguna di barisan tamu: sapaan yang bisa langsung dibacakan staf. Panel hilang
 * pada sentuhan pertama ke mana pun di layar (lihat `onPointerDownCapture` pada
 * layar induk), jadi tidak pernah menghalangi tombol yang ingin ditekan berikutnya.
 */
function WelcomeGreeting({
  guest,
  arrivedNow,
  tableName,
  looseLabels,
  areaLabel,
  leaving,
}: {
  guest: Guest
  /** Jumlah orang yang baru saja dicatat hadir — untuk konfirmasi singkat. */
  arrivedNow: number
  tableName?: string
  looseLabels: string[]
  areaLabel?: string
  /** Sedang beranimasi keluar; teks tetap tampil sampai panel dilepas. */
  leaving: boolean
}) {
  const seat = tableName ?? (looseLabels.length > 0 ? looseLabels.join(', ') : null)
  const address = greetingAddress(guest, arrivedNow || guest.peopleInvited)
  return (
    <div
      data-greeting
      role="status"
      aria-live="polite"
      className={`greet-panel flex h-full min-h-0 flex-col justify-center rounded-2xl bg-primary-bg px-4 py-4 text-primary-text ${
        leaving ? 'greet-panel--leaving' : ''
      }`}
    >
      <p className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wide opacity-80">
        <CheckCircle2 size={13} className="shrink-0" aria-hidden />
        Tercatat hadir{arrivedNow > 0 ? ` · ${arrivedNow} orang` : ''}
      </p>
      <p className="mt-1 font-display text-xl font-semibold leading-snug [overflow-wrap:anywhere] md:landscape:text-2xl">
        Selamat datang, <span className="font-bold">{address}</span>
      </p>
      <p className="mt-1 text-sm font-semibold opacity-90">
        {guest.peopleInvited > 1 ? `Rombongan ${guest.peopleInvited} orang` : 'Tamu undangan'}
        {guest.category ? ` · ${guest.category}` : ''}
      </p>
      <p className="mt-2 flex items-center gap-1.5 text-sm font-semibold opacity-90">
        <SeatIcon size={14} className="shrink-0" aria-hidden />
        {seat ? `Silakan menuju ${seat}` : 'Mohon tunggu, kursi sedang disiapkan'}
        {areaLabel ? <span className="opacity-75">· {areaLabel}</span> : null}
      </p>
      <p className="mt-2 text-[11px] font-semibold opacity-60">Ketuk di mana saja untuk menutup</p>
    </div>
  )
}

function GuestPanel({
  portraitView = false,
  guest,
  tableName,
  looseLabels,
  roomLabel,
  showRoom,
  areaLabel,
  arrived,
  count,
  setCount,
  tableSelectOptions,
  looseSeatOptions,
  canManageSeating,
  canMarkTidakHadir,
  canCheckIn,
  disabled,
  history,
  onCheckIn,
  onCheckInAll,
  onReset,
  onAssign,
  onAssignLooseChair,
  onAssignLooseAuto,
  onMarkTidakHadir,
  onRestoreTidakHadir,
  onUndo,
}: {
  portraitView?: boolean
  guest: Guest
  tableName?: string
  looseLabels: string[]
  roomLabel: string | null
  showRoom: boolean
  areaLabel?: string
  arrived: number
  count: number
  setCount: (n: number) => void
  tableSelectOptions: { value: string; label: string; badge?: string }[]
  looseSeatOptions: { value: string; label: string; badge?: string }[]
  canManageSeating: boolean
  canMarkTidakHadir: boolean
  canCheckIn: boolean
  disabled: boolean
  history: { id: string; peopleArrived: number; arrivedAt: string }[]
  onCheckIn: () => void
  /** Jalur "ternyata hadir" untuk tamu berstatus tidak hadir: catat seluruh rombongan. */
  onCheckInAll: () => void
  onReset: () => void
  onAssign: (tableId: string) => void
  onAssignLooseChair: (chairId: string) => void | Promise<void>
  onAssignLooseAuto: () => void | Promise<void>
  onMarkTidakHadir: () => void
  onRestoreTidakHadir: () => void
  onUndo: (id: string) => void
}) {
  const isAbsent = guest.attendanceStatus === 'tidak_hadir'
  const remaining = guest.peopleInvited - arrived
  const complete = !isAbsent && arrived > 0 && remaining <= 0

  const headerAndDetails = (
    <>
      {portraitView ? (
        <div className="space-y-3">
          <div>
            <button type="button" className="btn-soft !min-h-[44px] !px-3.5 text-sm" onClick={onReset}>
              <ArrowLeft size={17} aria-hidden /> Kembali
            </button>
          </div>
          <div className="min-w-0">
            <h2
              className="font-display text-2xl font-semibold leading-tight [overflow-wrap:anywhere]"
              title={`${fullName(guest)}${guest.category ? ` · ${guest.category}` : ''}`}
            >
              <span className="align-middle">{fullName(guest)}</span>
              {guest.category ? (
                <CategoryBadge
                  className="ml-2 shrink-0 align-middle !inline-flex"
                  name={guest.category}
                  color={guest.categoryColor}
                  vip={Boolean(guest.isVip && !guest.tierIsPriority)}
                />
              ) : null}
            </h2>
            <CheckinGuestMeta
              g={guest}
              tableName={tableName}
              looseLabels={looseLabels}
              roomLabel={roomLabel}
              showRoom={showRoom}
            />
            {(areaLabel || guest.rsvpStatus !== 'pending') && (
              <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                {areaLabel && (
                  <span className="pill border border-line bg-canvas text-ink">
                    <MapPin size={13} aria-hidden /> {areaLabel}
                  </span>
                )}
                {guest.rsvpStatus === 'attending' && (
                  <span className="rounded-full bg-primary-bg px-2.5 py-0.5 text-xs font-bold text-primary-text">
                    RSVP Hadir{guest.rsvpPax != null ? ` (${guest.rsvpPax} org)` : ''}
                  </span>
                )}
                {guest.rsvpStatus === 'declined' && (
                  <span className="rounded-full bg-absent-bg px-2.5 py-0.5 text-xs font-bold text-absent-text">
                    RSVP Berhalangan
                  </span>
                )}
              </div>
            )}
          </div>
        </div>
      ) : (
        <div className="flex items-start justify-between gap-2 max-md:gap-2 md:landscape:gap-3">
          <div className="min-w-0">
            <h2
              className="font-display text-xl font-semibold leading-tight [overflow-wrap:anywhere] max-md:text-lg md:landscape:text-2xl"
              title={`${fullName(guest)}${guest.category ? ` · ${guest.category}` : ''}`}
            >
              <span className="align-middle">{fullName(guest)}</span>
              {guest.category ? (
                <CategoryBadge
                  className="ml-2 shrink-0 align-middle !inline-flex"
                  name={guest.category}
                  color={guest.categoryColor}
                  vip={Boolean(guest.isVip && !guest.tierIsPriority)}
                />
              ) : null}
            </h2>
            <CheckinGuestMeta
              g={guest}
              tableName={tableName}
              looseLabels={looseLabels}
              roomLabel={roomLabel}
              showRoom={showRoom}
            />
            {(areaLabel || guest.rsvpStatus !== 'pending') && (
              <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                {areaLabel && (
                  <span className="pill border border-line bg-canvas text-ink">
                    <MapPin size={13} aria-hidden /> {areaLabel}
                  </span>
                )}
                {guest.rsvpStatus === 'attending' && (
                  <span className="rounded-full bg-primary-bg px-2.5 py-0.5 text-xs font-bold text-primary-text">
                    RSVP Hadir{guest.rsvpPax != null ? ` (${guest.rsvpPax} org)` : ''}
                  </span>
                )}
                {guest.rsvpStatus === 'declined' && (
                  <span className="rounded-full bg-absent-bg px-2.5 py-0.5 text-xs font-bold text-absent-text">
                    RSVP Berhalangan
                  </span>
                )}
              </div>
            )}
          </div>
          <button type="button" className="btn-soft shrink-0 !min-h-[40px] !px-3 text-xs" onClick={onReset}>
            Ganti tamu
          </button>
        </div>
      )}

      {guest.note && (
        <p className="rounded-xl bg-subtle px-3.5 py-2.5 text-sm [overflow-wrap:anywhere]">
          <span className="font-semibold">Catatan: </span>
          {guest.note}
        </p>
      )}

      {/* Informasi meja/kursi: baca-saja untuk Meja Registrasi agar dapat mengarahkan tamu. */}
      {canManageSeating ? (
        tableName || looseLabels.length > 0 ? (
          <div
            className={`rounded-2xl px-4 py-3 text-center text-white max-md:rounded-xl max-md:px-3 max-md:py-2.5 md:landscape:px-5 md:landscape:py-4 ${isAbsent ? 'bg-absent-solid' : 'bg-primary-text'}`}
          >
            <p className="flex items-center justify-center gap-2 text-[11px] font-semibold opacity-90 max-md:text-[10px] md:landscape:text-xs">
              <SeatIcon size={14} className="max-md:h-3.5 max-md:w-3.5" />{' '}
              {isAbsent ? 'Kursi dipertahankan (tidak hadir)' : 'Antar ke tempat duduk'}
            </p>
            <p className="font-display text-[clamp(1.35rem,5vw,3rem)] font-bold leading-none tracking-tight [overflow-wrap:anywhere] max-md:text-2xl md:landscape:text-[clamp(1.9rem,3.6vw,3rem)]">
              {tableName ?? looseLabels.join(', ')}
            </p>
            {showRoom && roomLabel ? (
              <p className="mt-1.5 text-xs font-semibold opacity-90">{roomLabel}</p>
            ) : null}
          </div>
        ) : (
          <div className="rounded-2xl border-2 border-warn-text bg-warn-bg px-3 py-2.5 text-center text-warn-text max-md:rounded-xl max-md:px-3 max-md:py-2 md:landscape:px-5 md:landscape:py-4">
            <p className="font-display text-lg font-bold leading-none max-md:text-base md:landscape:text-2xl">Belum ada kursi</p>
            {(tableSelectOptions.length > 0 || looseSeatOptions.length > 0) && (
              <div className="mx-auto mt-2.5 max-w-sm space-y-2.5 text-left text-ink portrait:mt-1.5 portrait:space-y-1.5">
                <div className="flex flex-wrap items-center gap-2 portrait:flex-nowrap portrait:gap-1.5">
                  {tableSelectOptions.length > 0 && (
                    <div className="min-w-0 flex-1">
                      <span className="mb-1.5 block text-xs font-semibold text-warn-text portrait:sr-only">Meja</span>
                      <SelectDropdown
                        ariaLabel="Tentukan meja sekarang"
                        value=""
                        placeholder="Pilih meja…"
                        compact
                        onChange={(next) => {
                          if (next) void onAssign(next)
                        }}
                        options={tableSelectOptions}
                      />
                    </div>
                  )}
                  {looseSeatOptions.length > 0 && (
                    <div className="min-w-0 flex-1">
                      <span className="mb-1.5 block text-xs font-semibold text-warn-text portrait:sr-only">
                        Kursi tanpa meja
                      </span>
                      <SelectDropdown
                        ariaLabel="Pilih kursi tanpa meja"
                        value=""
                        placeholder="Pilih kursi bebas…"
                        compact
                        onChange={(next) => {
                          if (next) void onAssignLooseChair(next)
                        }}
                        options={looseSeatOptions}
                      />
                    </div>
                  )}
                  {looseSeatOptions.length > 0 && (
                    <button
                      type="button"
                      title="Tempatkan otomatis di kursi bebas"
                      aria-label="Tempatkan otomatis di kursi bebas"
                      className="btn-soft shrink-0 !min-h-[40px] !px-2.5 text-xs"
                      onClick={() => void onAssignLooseAuto()}
                    >
                      <Wand2 size={16} aria-hidden />
                      <span className="max-md:hidden">Otomatis</span>
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        )
      ) : (
        <div className="rounded-2xl border border-line bg-subtle/60 px-4 py-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0">
              <p className="text-[11px] font-semibold text-mute">Arahkan tamu (baca saja)</p>
              <p
                className={`font-display text-xl font-bold ${
                  tableName || looseLabels.length > 0 ? 'text-ink' : 'text-absent-text'
                }`}
              >
                {tableName ?? (looseLabels.length > 0 ? looseLabels.join(', ') : 'Kosong')}
              </p>
              {showRoom && roomLabel ? (
                <p className="text-[11px] font-semibold text-mute">{roomLabel}</p>
              ) : null}
            </div>
            <div className="text-right">
              <span className="rounded-full bg-surface px-2.5 py-1 text-[11px] font-bold text-ink">
                {guest.category ?? 'Tanpa kategori'}
              </span>
              {areaLabel && <p className="mt-1 text-[11px] font-semibold text-primary-text">Area: {areaLabel}</p>}
            </div>
          </div>
        </div>
      )}

      {canCheckIn && (
        <>
          {isAbsent ? (
            <div className="space-y-2.5 rounded-2xl border border-absent-text/35 bg-absent-bg/50 p-3.5">
              <p className="text-xs font-bold text-absent-text">
                Tamu ini berstatus tidak hadir. Kursinya tetap disimpan (merah di Denah).
              </p>
              <div className="flex flex-wrap gap-2">
                {canMarkTidakHadir && (
                  <button type="button" className="btn-soft !min-h-[44px]" onClick={onRestoreTidakHadir} disabled={disabled}>
                    <RotateCcw size={17} aria-hidden /> Pulihkan
                  </button>
                )}
                <button type="button" className="btn-primary !min-h-[44px]" onClick={onCheckInAll} disabled={disabled}>
                  <CheckCircle2 size={17} aria-hidden /> Ternyata hadir ({guest.peopleInvited} orang)
                </button>
              </div>
            </div>
          ) : (
            <>
              {complete && (
                <p className="rounded-xl bg-primary-bg px-3.5 py-2.5 text-sm font-semibold text-primary-text">
                  Tamu sudah tercatat hadir ({arrived}/{guest.peopleInvited} org). Naikkan jumlah lalu tekan Tambah hadir
                  bila ada rombongan tambahan.
                </p>
              )}

              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm text-mute">
                    Diundang {guest.peopleInvited} orang
                    {arrived > 0 &&
                      (remaining > 0 ? `, sudah hadir ${arrived}, sisa ${remaining}` : `, sudah hadir ${arrived}`)}
                    .
                  </p>
                  {canMarkTidakHadir && (
                    <button
                      type="button"
                      className="btn-absent !min-h-[40px] !px-3 text-xs"
                      onClick={onMarkTidakHadir}
                      disabled={disabled}
                    >
                      <UserX size={15} aria-hidden /> Tandai tidak hadir
                    </button>
                  )}
                </div>

                {!portraitView && (
                  <div className="flex items-center gap-2 max-md:gap-2 md:landscape:gap-3">
                    <Stepper big min={0} value={count} onChange={setCount} label="Jumlah orang hadir" />
                    <button
                      type="button"
                      className={`min-h-[52px] flex-1 !text-base max-md:min-h-[48px] max-md:!text-sm md:landscape:min-h-[64px] md:landscape:!text-lg ${
                        count < 1
                          ? 'btn-soft !border-line !bg-subtle !text-mute/70 disabled:!opacity-100'
                          : 'btn-primary'
                      }`}
                      onClick={onCheckIn}
                      disabled={disabled || count < 1}
                      title={
                        count < 1
                          ? 'Naikkan jumlah orang dulu supaya tamu tidak tercatat hadir karena misklik'
                          : undefined
                      }
                    >
                      <CheckCircle2 size={20} className="max-md:h-[18px] max-md:w-[18px] md:landscape:h-6 md:landscape:w-6" aria-hidden />{' '}
                      {count < 1 ? 'Naikkan jumlah dulu' : `${complete ? 'Tambah hadir' : 'Tandai hadir'} (${count})`}
                    </button>
                  </div>
                )}
              </div>
            </>
          )}
        </>
      )}

      {history.length > 0 && (
        <div className="max-md:pt-0">
          <h3 className="mb-1 text-xs font-semibold max-md:mb-1 md:landscape:mb-1.5 md:landscape:text-sm">Riwayat kedatangan</h3>
          <ul className="space-y-1.5">
            {history.map((h) => (
              <li
                key={h.id}
                className="flex min-h-[52px] items-center justify-between gap-3 rounded-xl border border-line px-3.5 py-1.5"
              >
                <span className="text-sm">
                  <span className="font-semibold">{h.peopleArrived} orang</span> pukul {formatTime(h.arrivedAt)}
                  <span className="text-mute"> · {relativeTime(h.arrivedAt)}</span>
                </span>
                <button
                  type="button"
                  className="btn-danger !min-h-[40px] !px-3 text-xs"
                  onClick={() => onUndo(h.id)}
                  disabled={disabled}
                >
                  <Undo2 size={15} aria-hidden /> Batalkan
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {disabled && (
        <p className="rounded-xl bg-warn-bg px-3.5 py-2 text-xs font-semibold text-warn-text">
          Editan dijeda karena tablet tidak terhubung ke server.
        </p>
      )}
    </>
  )

  if (portraitView) {
    return (
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4 sm:p-5 [overscroll-behavior:contain]">
          {headerAndDetails}
        </div>
        {canCheckIn && !isAbsent && (
          <div className="shrink-0 border-t border-line bg-surface px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
            <div className="flex items-center gap-3">
              <Stepper big min={0} value={count} onChange={setCount} label="Jumlah orang hadir" />
              <button
                type="button"
                className={`min-h-[56px] flex-1 !px-4 !text-base ${
                  count < 1
                    ? 'btn-soft !border-line !bg-subtle !text-mute/70 disabled:!opacity-100'
                    : 'btn-primary'
                }`}
                onClick={onCheckIn}
                disabled={disabled || count < 1}
                title={
                  count < 1
                    ? 'Naikkan jumlah orang dulu supaya tamu tidak tercatat hadir karena misklik'
                    : undefined
                }
              >
                <CheckCircle2 size={20} aria-hidden />{' '}
                {count < 1 ? 'Naikkan jumlah dulu' : `${complete ? 'Tambah hadir' : 'Tandai hadir'} (${count})`}
              </button>
            </div>
          </div>
        )}
      </div>
    )
  }

  return (
    <div className="space-y-3.5 max-md:space-y-2 portrait:space-y-2 md:landscape:space-y-3.5">
      {headerAndDetails}
    </div>
  )
}

/* --------------------------- Formulir walk-in --------------------------- */

function WalkInForm({
  eventId,
  initialName,
  canManageSeating,
  onCancel,
  onDone,
}: {
  eventId: string
  initialName: string
  canManageSeating: boolean
  onCancel: () => void
  onDone: (name: string, people: number, undo: () => Promise<void>) => void
}) {
  const tables = useTables()
  const chairs = useChairs()
  const rooms = useRooms()
  const guests = useGuests()
  const categories = useCategories()
  const tiers = useTiers()
  const defaultTierId = useDefaultTierId()
  const [name, setName] = useState(initialName)
  const [categoryId, setCategoryId] = useState(categories[0]?.id ?? '')
  // Tipe wajib: bawaan acara dipilih lebih dulu, staf tetap bisa mengganti.
  const [tierId, setTierId] = useState(defaultTierId ?? '')
  const [people, setPeople] = useState(1)
  const [tableId, setTableId] = useState('')
  const [looseChairId, setLooseChairId] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const loads = useMemo(() => computeTableLoads(tables, guests, chairs), [tables, guests, chairs])
  const hasMultiRoom = rooms.length > 1
  const firstRoomId = rooms[0]?.id ?? ''
  const roomNameById = useMemo(() => new Map(rooms.map((r) => [r.id, r.name])), [rooms])
  const looseSeatOptions = useMemo(
    () =>
      chairs
        .filter((c) => !c.tableId && getChairFreeSlotCount(c) > 0)
        .map((c) => {
          const room =
            hasMultiRoom && c.roomId ? (roomNameById.get(c.roomId) ?? roomNameById.get(firstRoomId)) : undefined
          return { value: c.id, label: c.label, badge: room || undefined }
        })
        .sort((a, b) => a.label.localeCompare(b.label, 'id')),
    [chairs, hasMultiRoom, roomNameById, firstRoomId],
  )

  const submit = async () => {
    if (!name.trim() || busy) return
    if (!tierId) {
      setError('Pilih tipe tamu terlebih dahulu.')
      return
    }
    setBusy(true)
    setError(null)
    const res = await createWalkIn({
      eventId,
      name,
      people,
      categoryId,
      tierId,
      tableId: canManageSeating && !looseChairId ? tableId || null : null,
    })
    if (!res.ok) {
      setBusy(false)
      setError(res.message)
      return
    }
    const guestId = res.data.id
    if (canManageSeating && looseChairId) {
      const seat = await seatGuestOnChair({ chairs, guests, tables }, guestId, looseChairId)
      if (!seat.ok) {
        setBusy(false)
        setError(seat.message)
        return
      }
    }
    setBusy(false)
    onDone(name.trim(), people, async () => {
      await deleteGuest(guestId)
    })
  }

  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault()
        void submit()
      }}
    >
      <div>
        <h2 className="font-display text-2xl font-semibold">Tambah walk-in</h2>
        <p className="text-sm text-mute">Tamu tanpa undangan langsung dicatat hadir beserta tipe dan kategorinya.</p>
      </div>
      <div>
        <label className="label" htmlFor="wi-name">
          Nama tamu
        </label>
        <input
          id="wi-name"
          name="nama"
          autoComplete="off"
          className="field text-lg"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Contoh: Bpk. Rudi Hartono…"
          autoFocus={!initialName}
        />
      </div>

      <div>
        <span className="label">Tipe walk-in (wajib)</span>
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Tipe tamu walk-in">
          {tiers.map((t) => {
            const active = tierId === t.id
            return (
              <button
                key={t.id}
                type="button"
                aria-pressed={active}
                onClick={() => setTierId(t.id)}
                className={`flex min-h-[48px] select-none items-center justify-center gap-1.5 rounded-xl border px-3.5 text-sm font-bold transition-colors ${
                  active ? 'border-primary-solid bg-primary-solid text-white' : 'border-line bg-surface text-ink hover:bg-subtle'
                }`}
              >
                <span className="h-2.5 w-2.5 rounded-full border border-black/10" style={{ backgroundColor: t.color }} aria-hidden />
                {t.isPriority && <Crown size={14} aria-hidden />}
                {t.name}
              </button>
            )
          })}
          {tiers.length === 0 && <p className="text-xs text-mute">Belum ada tipe tamu.</p>}
        </div>
      </div>

      <div>
        <span className="label">Kategori walk-in</span>
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Kategori tamu walk-in">
          {categories.map((c) => {
            const active = categoryId === c.id
            return (
              <button
                key={c.id}
                type="button"
                aria-pressed={active}
                onClick={() => setCategoryId(c.id)}
                className={`flex min-h-[48px] select-none items-center justify-center gap-1.5 rounded-xl border px-3.5 text-sm font-bold transition-colors ${
                  active ? 'border-primary-solid bg-primary-solid text-white' : 'border-line bg-surface text-ink hover:bg-subtle'
                }`}
              >
                <span className="h-2.5 w-2.5 rounded-full border border-black/10" style={{ backgroundColor: c.color }} aria-hidden />
                {c.isVip && <Crown size={14} aria-hidden />}
                {c.name}
              </button>
            )
          })}
        </div>
      </div>

      <div>
        <span className="label">Jumlah orang</span>
        <Stepper big value={people} onChange={setPeople} label="Jumlah orang walk-in" />
      </div>

      {canManageSeating && (
        <div className="space-y-3">
          <div>
            <span className="label">Meja (opsional)</span>
            <SelectDropdown
              ariaLabel="Meja tamu walk-in"
              value={tableId}
              onChange={(next) => {
                setTableId(next)
                if (next) setLooseChairId('')
              }}
              options={[
                { value: '', label: 'Belum ada meja' },
                ...checkinTableSelectOptions(loads, hasMultiRoom, roomNameById, firstRoomId),
              ]}
            />
          </div>
          {looseSeatOptions.length > 0 && (
            <div>
              <span className="label">Kursi tanpa meja (opsional)</span>
              <SelectDropdown
                ariaLabel="Kursi bebas walk-in"
                value={looseChairId}
                onChange={(next) => {
                  setLooseChairId(next)
                  if (next) setTableId('')
                }}
                options={[{ value: '', label: '—' }, ...looseSeatOptions]}
              />
            </div>
          )}
        </div>
      )}

      {error && (
        <p role="alert" className="rounded-xl bg-warn-bg px-3.5 py-2 text-sm font-semibold text-warn-text">
          {error}
        </p>
      )}

      <div className="flex gap-2.5">
        <button type="button" className="btn-soft" onClick={onCancel}>
          Batal
        </button>
        <button type="submit" className="btn-primary min-h-[56px] flex-1 !text-base" disabled={!name.trim() || !tierId || busy}>
          <CheckCircle2 size={22} aria-hidden /> {busy ? 'Menyimpan…' : `Tambah & tandai hadir (${people})`}
        </button>
      </div>
    </form>
  )
}

function useEventSnapshotWithName() {
  const snapshot = useEventSnapshot()
  return {
    snapshot,
    eventId: snapshot.eventId,
    isStale: snapshot.isStale,
  }
}
