import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  Armchair,
  ArrowLeftRight,
  ChevronRight,
  Clock as ClockIcon,
  Info,
  Lock,
  Maximize2,
  Minimize2,
  PencilRuler,
  Radio,
  Scan,
  Search,
  Users,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react'
import {
  useEventSnapshot,
  type Arrival,
  type BulkFloorAddSpec,
  type CanvasSnapshot,
  type Chair,
  type FloorBlock,
  type FloorBlockKind,
  type FloorElementType,
  type Guest,
  type Room,
  type SeatTable,
  type TableShape,
} from '../../data/repository'
import {
  addFloorBlock,
  addFloorRoom,
  autoArrangeTables,
  applyCanvasGeometryPatch,
  assignGuest,
  attachChairsToTable,
  bulkAddSeatingElements,
  captureCanvasSnapshot,
  captureCanvasSnapshotSync,
  deleteChair,
  deleteFloorBlock,
  deleteFloorRoom,
  deleteTable,
  moveOrSwapGuestChair,
  moveSingleGuestSeat,
  nextDuplicateTableName,
  renameFloorRoom,
  restoreCanvasSnapshot,
  saveTable,
  setElementsLocked,
  setFloorplanSnapshot,
  updateChairSeatCount,
  updateFloorBlock,
  updateTableShape,
} from '../../data/floorplan'
import { checkIn, markAllArrivedGuestsSeated, markChairSeated, setSeatedTracking } from '../../data/actions'
import {
  canonicalizeChairGeometry,
  computeSmartTableLayout,
  computeTableUnitBounds,
  DEFAULT_CHAIR_SIZE,
  deriveTableChairMixFromChairs,
  flipAngle,
  getChairFreeSlotCount,
  getChairSlots,
  normalizeAngle,
  rotateChildChairWithTable,
  snapToGrid,
  sofaDimensionsForSeats,
} from '../../data/geometry'
import { computeAlignDeltas, type AlignAction, type AlignBox } from '../../data/arrange'
import { useFullScreen } from '../../components/ui'
import { useCanEditLayout } from '../../lib/permissions'
import { useSession } from '../../lib/session'
import { beginLayoutGesture } from '../../data/realtime'
import { computeStats, formatDate, fullName, matchesQuery } from '../../lib/guests'
import { useTapGuard } from '../../lib/useTapGuard'
import { SeatLegend } from '../overview/SeatDots'
import FloorBlockNode, { type ResizeHandleDir } from './FloorBlockNode'
import FloorChairNode, {
  partyGroupColor,
  shortGuestCallName,
  type ChairDropHighlight,
  type ChairSlotVisual,
  type ChairVisualState,
} from './FloorChairNode'
import FloorTableNode, { type TableDropHighlight, type TableResizeDir } from './FloorTableNode'
import FloorDock from './ModularCreationDock'
import FloorTopBar from './FloorTopBar'
import SelectionToolbar, { type MoveGuestScope } from './SelectionToolbar'
import UnassignedGuestDrawer, { type DraggingGuestState } from './UnassignedGuestDrawer'

export type DenahMode = 'atur' | 'pantau'
type SelectionKey = `table:${string}` | `chair:${string}` | `block:${string}`

export interface SeatFocusRequest {
  chairId?: string | null
  tableId?: string | null
  guestId?: string | null
  blockId?: string | null
  seq: number
}

interface SnapGuide {
  axis: 'x' | 'y'
  pos: number
  from: number
  to: number
}

interface BoxRect {
  key: string
  x: number
  y: number
  w: number
  h: number
}

interface LiveGeom {
  x: number
  y: number
  width: number
  height: number
  rotation: number
}

/** Lebar maksimum popover kontekstual (tidak lagi dipakai sebagai sidebar kanan). */
const MIN_ZOOM = 0.35
const MAX_ZOOM = 2.0
const MAX_HISTORY = 25
const clampZoom = (z: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.round(z * 100) / 100))
const snap8 = (v: number) => Math.round(v / 8) * 8

const ID_NUMERIC_COLLATOR = new Intl.Collator('id', { numeric: true })
const ID_NAME_COLLATOR = new Intl.Collator('id')
const EMPTY_ROOMS: Room[] = []
const EMPTY_TABLES: SeatTable[] = []
const EMPTY_CHAIRS: Chair[] = []
const EMPTY_BLOCKS: FloorBlock[] = []
const EMPTY_GUESTS: Guest[] = []
const EMPTY_ARRIVALS: Arrival[] = []
const EMPTY_STRING_MAP = new Map<string, string>()

/** Ingat ukuran viewport kanvas terakhir di sesi ini agar perpindahan tab langsung pas di render pertama tanpa kedipan. */
let lastFloorViewportSize: { w: number; h: number } | null = null

function computeFitCamera(
  vw: number,
  vh: number,
  bounds: { minX: number; minY: number; width: number; height: number },
  bottomReserve: number,
): { x: number; y: number; zoom: number } {
  const topReserve = 68
  const availW = Math.max(320, vw - 64)
  const availH = Math.max(240, vh - topReserve - bottomReserve)
  const nextZoom = clampZoom(Math.min(1.1, availW / bounds.width, availH / bounds.height))
  const nextPanX = Math.round((vw - bounds.width * nextZoom) / 2 - bounds.minX * nextZoom)
  const nextPanY = Math.round(
    topReserve + (vh - topReserve - bottomReserve - bounds.height * nextZoom) / 2 - bounds.minY * nextZoom,
  )
  return { x: nextPanX, y: nextPanY, zoom: nextZoom }
}

function dropTargetKey(target: DraggingGuestState['target']): string {
  if (!target) return ''
  if ('chairId' in target && target.chairId) return `${target.kind}:c:${target.chairId}:${target.label}`
  if ('tableId' in target && target.tableId) return `${target.kind}:t:${target.tableId}:${target.label}`
  return `${target.kind}:${target.label}`
}

function applyUprightRotationDom(nodeEl: HTMLElement, deg: number): void {
  const counter = -deg
  nodeEl.querySelectorAll<HTMLElement>('[data-upright]').forEach((el) => {
    el.style.transform = `rotate(${counter}deg)`
  })
  nodeEl.querySelectorAll<SVGElement>('[data-upright-svg]').forEach((el) => {
    const raw = el.getAttribute('data-upright-svg')
    if (!raw) return
    const [cx, cy] = raw.split(',')
    if (cx && cy) {
      el.setAttribute('transform', counter !== 0 ? `rotate(${counter} ${cx} ${cy})` : '')
    }
  })
}

function localTodayYmd(): string {
  const d = new Date()
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

/** Atur Denah sebelum tanggal acara (atau bila tanggal belum diisi); Pantau Acara pada hari-H dan setelahnya. */
export function resolveDefaultDenahMode(eventDate?: string): DenahMode {
  if (!eventDate || !/^\d{4}-\d{2}-\d{2}$/.test(eventDate)) return 'atur'
  return localTodayYmd() >= eventDate ? 'pantau' : 'atur'
}

function snapAngleWith90(deg: number, force90: boolean): number {
  const norm = normalizeAngle(deg)
  if (force90) return normalizeAngle(Math.round(norm / 90) * 90)
  for (const target of [0, 90, 180, 270, 360]) {
    if (Math.abs(norm - target) <= 5) return target === 360 ? 0 : target
  }
  return Math.round(norm * 10) / 10
}

function computeSmartSnap(
  movingX: number,
  movingY: number,
  w: number,
  h: number,
  others: BoxRect[],
  threshold = 6,
): { x: number; y: number; guides: SnapGuide[] } {
  let snappedX = snap8(movingX)
  let snappedY = snap8(movingY)
  const guides: SnapGuide[] = []

  let bestDx = threshold + 1
  let matchXGuide: SnapGuide | null = null
  const myXPoints = [
    { offset: 0, val: movingX },
    { offset: w / 2, val: movingX + w / 2 },
    { offset: w, val: movingX + w },
  ]

  let bestDy = threshold + 1
  let matchYGuide: SnapGuide | null = null
  const myYPoints = [
    { offset: 0, val: movingY },
    { offset: h / 2, val: movingY + h / 2 },
    { offset: h, val: movingY + h },
  ]

  for (const ob of others) {
    for (const mp of myXPoints) {
      for (const tx of [ob.x, ob.x + ob.w / 2, ob.x + ob.w]) {
        const diff = Math.abs(mp.val - tx)
        if (diff < bestDx) {
          bestDx = diff
          snappedX = Math.round(tx - mp.offset)
          matchXGuide = {
            axis: 'x',
            pos: tx,
            from: Math.min(movingY, ob.y) - 24,
            to: Math.max(movingY + h, ob.y + ob.h) + 24,
          }
        }
      }
    }
    for (const mp of myYPoints) {
      for (const ty of [ob.y, ob.y + ob.h / 2, ob.y + ob.h]) {
        const diff = Math.abs(mp.val - ty)
        if (diff < bestDy) {
          bestDy = diff
          snappedY = Math.round(ty - mp.offset)
          matchYGuide = {
            axis: 'y',
            pos: ty,
            from: Math.min(snappedX, ob.x) - 24,
            to: Math.max(snappedX + w, ob.x + ob.w) + 24,
          }
        }
      }
    }
  }

  if (matchXGuide) guides.push(matchXGuide)
  if (matchYGuide) guides.push(matchYGuide)
  return { x: snappedX, y: snappedY, guides }
}

export default function FloorPlanScreen({
  seatFocusRequest,
  onSeatFocusHandled,
}: {
  seatFocusRequest?: SeatFocusRequest | null
  onSeatFocusHandled?: () => void
}) {
  const { snapshot, isLoading, eventId } = useEventSnapshot()
  const isLoadingSnapshot = !snapshot && isLoading
  const wedding = snapshot?.event
  const rooms = snapshot?.rooms ?? EMPTY_ROOMS
  const allTables = useMemo(
    () => (snapshot?.tables ?? EMPTY_TABLES).slice().sort((a, b) => ID_NUMERIC_COLLATOR.compare(a.name, b.name)),
    [snapshot?.tables],
  )
  const allChairs = useMemo(
    () => (snapshot?.chairs ?? EMPTY_CHAIRS).slice().sort((a, b) => ID_NUMERIC_COLLATOR.compare(a.label, b.label)),
    [snapshot?.chairs],
  )
  const allBlocks = snapshot?.blocks ?? EMPTY_BLOCKS
  const guests = useMemo(
    () => (snapshot?.guests ?? EMPTY_GUESTS).slice().sort((a, b) => ID_NAME_COLLATOR.compare(a.name, b.name)),
    [snapshot?.guests],
  )
  const arrivals = snapshot?.arrivals ?? EMPTY_ARRIVALS
  useEffect(() => {
    // Bagikan potret terbaru ke lapisan tulis Denah.
    setFloorplanSnapshot(snapshot ?? null)
  }, [snapshot])
  const session = useSession()
  const { isFullScreen, toggleFullScreen } = useFullScreen()

  const seatedTrackingEnabled = Boolean(wedding?.seatedTrackingEnabled)

  // Multi-Ruangan / Multi-Lantai ala Figma Pages
  const firstRoomId = rooms[0]?.id ?? ''
  const [selectedRoomId, setSelectedRoomId] = useState<string>('')
  const activeRoomId = useMemo(() => {
    if (rooms.length === 0) return ''
    return rooms.some((r) => r.id === selectedRoomId) ? selectedRoomId : rooms[0].id
  }, [rooms, selectedRoomId])
  const activeRoom = useMemo(() => rooms.find((r) => r.id === activeRoomId), [rooms, activeRoomId])

  // Filter objek sesuai Lantai / Ruangan aktif saat ini
  const tables = useMemo(
    () => allTables.filter((t) => t.roomId === activeRoomId),
    [allTables, activeRoomId],
  )
  /**
   * Kursi mengikuti lantai MEJANYA bila `room_id` kosong. Kursi lama dibuat
   * sebelum ruangan aktif ada, sehingga tanpa cadangan ini kursi tamu yang
   * dipindah ke meja lintas-lantai tidak tampil di lantai mana pun.
   */
  const chairs = useMemo(() => {
    const tableRoomById = new Map(allTables.map((t) => [t.id, t.roomId]))
    return allChairs.filter(
      (c) => (c.roomId ?? (c.tableId ? tableRoomById.get(c.tableId) : null) ?? null) === activeRoomId,
    )
  }, [allChairs, allTables, activeRoomId])
  const blocks = useMemo(
    () => allBlocks.filter((b) => b.roomId === activeRoomId),
    [allBlocks, activeRoomId],
  )
  const allChairsById = useMemo(() => new Map(allChairs.map((c) => [c.id, c])), [allChairs])

  // Mode ditentukan otomatis dari tanggal acara sampai pengguna menggantinya manual.
  // Usher biasa (bukan Usher Utama) selalu bekerja di Pantau Acara: mereka
  // memegang penuh pelacakan lantai, tetapi tata letak dijaga Usher Utama.
  const canEditLayout = useCanEditLayout()
  const [userModeOverride, setUserModeOverride] = useState<DenahMode | null>(null)
  const denahMode: DenahMode = canEditLayout
    ? (userModeOverride ?? resolveDefaultDenahMode(wedding?.date ?? undefined))
    : 'pantau'
  const pantauMode = denahMode === 'pantau'

  const isEmptyDenah = Boolean(snapshot) && tables.length === 0 && blocks.length === 0 && chairs.length === 0

  const roomBounds = useMemo(() => {
    if (isEmptyDenah || !snapshot) {
      return { minX: 0, minY: 0, maxX: 1120, maxY: 700, width: 1120, height: 700 }
    }
    let minX = Infinity
    let minY = Infinity
    let maxX = -Infinity
    let maxY = -Infinity
    for (const t of tables) {
      minX = Math.min(minX, t.x - 44)
      minY = Math.min(minY, t.y - 44)
      maxX = Math.max(maxX, t.x + t.width + 44)
      maxY = Math.max(maxY, t.y + t.height + 44)
    }
    for (const c of chairs) {
      minX = Math.min(minX, c.x)
      minY = Math.min(minY, c.y)
      maxX = Math.max(maxX, c.x + c.width)
      maxY = Math.max(maxY, c.y + c.height)
    }
    for (const b of blocks) {
      minX = Math.min(minX, b.x)
      minY = Math.min(minY, b.y)
      maxX = Math.max(maxX, b.x + b.width)
      maxY = Math.max(maxY, b.y + b.height)
    }
    const pad = 72
    const rx = Math.floor((minX - pad) / 16) * 16
    const ry = Math.floor((minY - pad) / 16) * 16
    const rw = Math.max(920, Math.ceil((maxX + pad - rx) / 16) * 16)
    const rh = Math.max(600, Math.ceil((maxY + pad - ry) / 16) * 16)
    return { minX: rx, minY: ry, maxX: rx + rw, maxY: ry + rh, width: rw, height: rh }
  }, [isEmptyDenah, snapshot, tables, chairs, blocks])

  const roomFitKey = snapshot ? `${eventId ?? 'ev'}:${activeRoomId || 'default'}` : ''
  const initialCamera = useMemo(() => {
    if (!snapshot || isEmptyDenah || !lastFloorViewportSize) return null
    return computeFitCamera(
      lastFloorViewportSize.w,
      lastFloorViewportSize.h,
      roomBounds,
      pantauMode ? 52 : 84,
    )
    // Hanya dipakai sebagai nilai kamera awal saat mount; perubahan berikutnya ditangani useLayoutEffect.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const [pan, setPan] = useState<{ x: number; y: number }>(() =>
    initialCamera ? { x: initialCamera.x, y: initialCamera.y } : { x: 56, y: 48 },
  )
  const [zoom, setZoom] = useState<number>(() => initialCamera?.zoom ?? 1)
  const [fittedRoomKey, setFittedRoomKey] = useState<string | null>(() =>
    initialCamera && roomFitKey ? roomFitKey : null,
  )
  const fittedRoomKeyRef = useRef<string | null>(initialCamera && roomFitKey ? roomFitKey : null)
  const viewportCheckedOnMountRef = useRef(false)
  const [canvasLocked, setCanvasLocked] = useState(false)
  const [pointerTool, setPointerTool] = useState<'select' | 'pan'>('select')
  const [selectedKeys, setSelectedKeys] = useState<Set<SelectionKey>>(() => new Set())

  const [searchOpen, setSearchOpen] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')
  /** Panel Tamu (Pantau Acara) default TERTUTUP agar kanvas lega; dibuka saat perlu. */
  const [guestPanelOpen, setGuestPanelOpen] = useState(false)
  const [seatLegendOpen, setSeatLegendOpen] = useState(false)
  /** Putar Bebas: memunculkan gagang rotasi sudut bebas pada objek terpilih. */
  const [freeRotateEnabled, setFreeRotateEnabled] = useState(false)
  const [draggingGuest, setDraggingGuest] = useState<(DraggingGuestState & { fromChairId?: string }) | null>(null)
  const [movingGuest, setMovingGuest] = useState<MoveGuestScope | null>(null)
  const [selectedChairSlotIdx, setSelectedChairSlotIdx] = useState<number | null>(null)
  /**
   * Relasi Rombongan: sorot seluruh kursi milik satu tamu (mis. Bpk. Hendri
   * duduk di 4 kursi terpisah) dengan nomor urut, warna grup, dan garis
   * penghubung. Default mati agar peta tetap tenang; dinyalakan usher saat
   * menempatkan rombongan besar.
   */
  const [showPartyRelations, setShowPartyRelations] = useState(false)
  const [hoveredPartyGuestId, setHoveredPartyGuestId] = useState<string | null>(null)
  const [attachHoverTableId, setAttachHoverTableId] = useState<string | null>(null)
  const [canvasFeedback, setCanvasFeedback] = useState<string | null>(null)

  const flashCanvasFeedback = useCallback((msg: string) => {
    setCanvasFeedback(msg)
    window.setTimeout(() => setCanvasFeedback((cur) => (cur === msg ? null : cur)), 2400)
  }, [])

  const [liveOverrides, setLiveOverrides] = useState<Record<string, LiveGeom>>({})

  // Riwayat Undo / Redo khusus sesi pengguna, acara, dan ruangan aktif saat ini
  const actorStaffId = session?.staffId ?? session?.role ?? 'anon'
  const stackScope = `${actorStaffId}:${eventId ?? ''}:${activeRoomId}`
  const undoStackRef = useRef<{ scope: string; past: CanvasSnapshot[]; future: CanvasSnapshot[] }>({
    scope: stackScope,
    past: [],
    future: [],
  })
  const [historyCounts, setHistoryCounts] = useState({ undo: 0, redo: 0 })

  useEffect(() => {
    if (undoStackRef.current.scope !== stackScope) {
      undoStackRef.current = { scope: stackScope, past: [], future: [] }
      setHistoryCounts({ undo: 0, redo: 0 })
    }
  }, [stackScope])

  const syncHistoryCounts = () => {
    setHistoryCounts({
      undo: undoStackRef.current.past.length,
      redo: undoStackRef.current.future.length,
    })
  }

  const pushUndoSnapshotSync = useCallback((preCaptured?: CanvasSnapshot) => {
    const snap = preCaptured ?? captureCanvasSnapshotSync()
    const st = undoStackRef.current
    st.past.push(snap)
    if (st.past.length > MAX_HISTORY) st.past.shift()
    st.future = []
    syncHistoryCounts()
  }, [])

  const pushUndoSnapshot = useCallback(async (preCaptured?: CanvasSnapshot) => {
    pushUndoSnapshotSync(preCaptured)
  }, [pushUndoSnapshotSync])

  const handleUndo = useCallback(async () => {
    const st = undoStackRef.current
    const prev = st.past.pop()
    if (!prev) return
    const current = await captureCanvasSnapshot()
    st.future.push(current)
    syncHistoryCounts()
    setLiveOverrides({})
    try {
      await restoreCanvasSnapshot(prev, 'Undo')
    } catch (err) {
      st.future.pop()
      st.past.push(prev)
      syncHistoryCounts()
      flashCanvasFeedback(err instanceof Error ? err.message : 'Gagal mengurungkan tata letak')
    }
  }, [flashCanvasFeedback])

  const handleRedo = useCallback(async () => {
    const st = undoStackRef.current
    const next = st.future.pop()
    if (!next) return
    const current = await captureCanvasSnapshot()
    st.past.push(current)
    syncHistoryCounts()
    setLiveOverrides({})
    try {
      await restoreCanvasSnapshot(next, 'Redo')
    } catch (err) {
      st.past.pop()
      st.future.push(next)
      syncHistoryCounts()
      flashCanvasFeedback(err instanceof Error ? err.message : 'Gagal mengulangi tata letak')
    }
  }, [flashCanvasFeedback])

  const canvasRef = useRef<HTMLDivElement>(null)
  const cameraRef = useRef<HTMLDivElement>(null)
  const zoomReadoutRef = useRef<HTMLButtonElement>(null)
  const marqueeRef = useRef<HTMLDivElement>(null)
  const guideXRef = useRef<SVGLineElement>(null)
  const guideYRef = useRef<SVGLineElement>(null)
  const ghostRef = useRef<HTMLDivElement>(null)
  const cameraLiveRef = useRef({ x: pan.x, y: pan.y, zoom, active: false })
  const wheelCommitTimerRef = useRef<number | null>(null)
  const wheelRafRef = useRef<number>(0)
  const pendingWheelRef = useRef<{ x: number; y: number; zoom: number } | null>(null)
  const pinchRafRef = useRef<number>(0)
  const pendingPinchRef = useRef<{ x: number; y: number; zoom: number } | null>(null)
  const cameraAnimTimerRef = useRef<number | null>(null)
  const suppressClickRef = useRef(false)
  const [cameraAnim, setCameraAnim] = useState(false)
  const [spaceDown, setSpaceDown] = useState(false)
  const [focusFilter, setFocusFilter] = useState<'none' | 'empty' | 'arrived' | 'pergi'>('none')
  /** Penutup gestur Atur Denah: menahan gema Realtime sampai pointer terangkat. */
  const endGestureRef = useRef<(() => void) | null>(null)

  const stopCameraAnim = useCallback(() => {
    if (cameraAnimTimerRef.current !== null) {
      window.clearTimeout(cameraAnimTimerRef.current)
      cameraAnimTimerRef.current = null
    }
    setCameraAnim(false)
  }, [])

  const startCameraAnim = useCallback(() => {
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return
    if (cameraAnimTimerRef.current !== null) {
      window.clearTimeout(cameraAnimTimerRef.current)
    }
    setCameraAnim(true)
    cameraAnimTimerRef.current = window.setTimeout(() => {
      cameraAnimTimerRef.current = null
      setCameraAnim(false)
    }, 240)
  }, [])

  // Sinkronkan ref kamera dengan state React saat sedang diam (tidak sedang pan/pinch).
  if (!cameraLiveRef.current.active) {
    cameraLiveRef.current.x = pan.x
    cameraLiveRef.current.y = pan.y
    cameraLiveRef.current.zoom = zoom
  }

  const applyCameraDom = useCallback((x: number, y: number, z: number) => {
    cameraLiveRef.current.x = x
    cameraLiveRef.current.y = y
    cameraLiveRef.current.zoom = z
    const camEl = cameraRef.current
    if (camEl) {
      camEl.style.transform = `translate3d(${x}px, ${y}px, 0) scale(${z})`
    }
    if (zoomReadoutRef.current) {
      zoomReadoutRef.current.textContent = `${Math.round(z * 100)}%`
    }
  }, [])

  const setCameraInteracting = useCallback((interacting: boolean) => {
    cameraLiveRef.current.active = interacting
    if (interacting) {
      if (cameraAnimTimerRef.current !== null) {
        window.clearTimeout(cameraAnimTimerRef.current)
        cameraAnimTimerRef.current = null
      }
      setCameraAnim(false)
    }
    const camEl = cameraRef.current
    if (camEl) {
      if (interacting) camEl.style.transition = ''
      camEl.style.willChange = interacting ? 'transform' : ''
    }
  }, [])

  const setGuideLinesDom = useCallback((nextGuides: SnapGuide[], currentZoom: number) => {
    const xLine = guideXRef.current
    const yLine = guideYRef.current
    const gx = nextGuides.find((g) => g.axis === 'x')
    const gy = nextGuides.find((g) => g.axis === 'y')
    const sw = String(1.5 / currentZoom)
    const dash = `${5 / currentZoom} ${4 / currentZoom}`
    if (xLine) {
      if (gx) {
        xLine.setAttribute('x1', String(gx.pos))
        xLine.setAttribute('y1', String(gx.from))
        xLine.setAttribute('x2', String(gx.pos))
        xLine.setAttribute('y2', String(gx.to))
        xLine.setAttribute('stroke-width', sw)
        xLine.setAttribute('stroke-dasharray', dash)
        xLine.style.display = ''
      } else {
        xLine.style.display = 'none'
      }
    }
    if (yLine) {
      if (gy) {
        yLine.setAttribute('x1', String(gy.from))
        yLine.setAttribute('y1', String(gy.pos))
        yLine.setAttribute('x2', String(gy.to))
        yLine.setAttribute('y2', String(gy.pos))
        yLine.setAttribute('stroke-width', sw)
        yLine.setAttribute('stroke-dasharray', dash)
        yLine.style.display = ''
      } else {
        yLine.style.display = 'none'
      }
    }
  }, [])

  const hideMarqueeDom = useCallback(() => {
    if (marqueeRef.current) marqueeRef.current.style.display = 'none'
  }, [])

  const queryNodeElement = useCallback((key: SelectionKey): HTMLElement | null => {
    const cam = cameraRef.current
    if (!cam) return null
    const [kind, id] = key.split(':')
    const attr = kind === 'table' ? 'data-table-id' : kind === 'chair' ? 'data-chair-id' : 'data-block-id'
    return cam.querySelector<HTMLElement>(`[${attr}="${CSS.escape(id)}"]`)
  }, [])

  const interactionRef = useRef<
    | {
        kind: 'move'
        pointerId: number
        startClientX: number
        startClientY: number
        leadKey: SelectionKey
        leadOrig: LiveGeom
        items: Map<SelectionKey, LiveGeom>
        latest: Map<SelectionKey, LiveGeom>
        domNodes: Map<SelectionKey, HTMLElement>
        outlineEls: HTMLElement[]
        others: BoxRect[]
        moved: boolean
        /** true bila pointerdown ini menambah/menghapus dari pilihan (Shift). */
        additive: boolean
      }
    | {
        kind: 'rotate'
        pointerId: number
        targetKey: SelectionKey
        centerX: number
        centerY: number
        startPointerAngle: number
        origGeom: LiveGeom
        childChairs: { id: string; orig: LiveGeom }[]
        domNodes: Map<SelectionKey, HTMLElement>
        latest: Map<SelectionKey, LiveGeom>
        moved: boolean
        /** true = gagang Putar Bebas: putar 0°–360° mulus, bukan kelipatan 90°. */
        free: boolean
      }
    | {
        kind: 'resize'
        pointerId: number
        targetKey: SelectionKey
        dir: ResizeHandleDir | TableResizeDir
        startClientX: number
        startClientY: number
        orig: LiveGeom
        cur: LiveGeom
        tableShape?: TableShape
        childChairs: { id: string; sizeW: number; sizeH: number }[]
        latest: Map<SelectionKey, LiveGeom>
        moved: boolean
      }
    | {
        kind: 'marquee'
        pointerId: number
        startWorldX: number
        startWorldY: number
        additive: boolean
      }
    | {
        kind: 'pan'
        pointerId: number
        startClientX: number
        startClientY: number
        origPanX: number
        origPanY: number
        moved: boolean
      }
    | null
  >(null)

  const moveRafRef = useRef<number>(0)
  const pendingMoveRef = useRef<{ pointerId: number; clientX: number; clientY: number; shiftKey: boolean } | null>(null)
  const attachHoverRef = useRef<string | null>(null)

  useEffect(() => {
    return () => {
      if (moveRafRef.current) cancelAnimationFrame(moveRafRef.current)
      if (wheelRafRef.current) cancelAnimationFrame(wheelRafRef.current)
      if (pinchRafRef.current) cancelAnimationFrame(pinchRafRef.current)
      if (wheelCommitTimerRef.current) window.clearTimeout(wheelCommitTimerRef.current)
      if (cameraAnimTimerRef.current !== null) window.clearTimeout(cameraAnimTimerRef.current)
    }
  }, [])

  const touchPointsRef = useRef<Map<number, { x: number; y: number }>>(new Map())
  const pinchRef = useRef<{ dist: number; midX: number; midY: number; zoom: number; panX: number; panY: number } | null>(null)

  const stats = useMemo(() => computeStats(guests, arrivals), [guests, arrivals])
  const guestById = useMemo(() => new Map(guests.map((g) => [g.id, g])), [guests])
  const latestRequestByGuest = useMemo(() => new Map<string, never>(), [])
  /** Waktu duduk terbaru per tamu — dipakai agar sorotan rombongan mengikuti perubahan terakhir. */
  const latestSeatedUpdateByGuest = useMemo(() => {
    if (!showPartyRelations) return EMPTY_STRING_MAP
    const map = new Map<string, string>()
    for (const c of allChairs) {
      for (const s of c.slots) {
        if (!s.guestId || !s.seatedUpdatedAt) continue
        const prev = map.get(s.guestId)
        if (!prev || s.seatedUpdatedAt > prev) map.set(s.guestId, s.seatedUpdatedAt)
      }
    }
    return map
  }, [showPartyRelations, allChairs])

  const singleKey = selectedKeys.size === 1 ? [...selectedKeys][0] : null
  const selectedTable =
    singleKey?.startsWith('table:') ? (tables.find((t) => t.id === singleKey.slice(6)) ?? null) : null
  const selectedChair =
    singleKey?.startsWith('chair:') ? (chairs.find((c) => c.id === singleKey.slice(6)) ?? null) : null
  const selectedChairGuest = selectedChair?.guestId ? guestById.get(selectedChair.guestId) : undefined
  const selectedBlock =
    singleKey?.startsWith('block:') ? (blocks.find((b) => b.id === singleKey.slice(6)) ?? null) : null

  useEffect(() => {
    if (interactionRef.current) return
    setLiveOverrides((prev) => {
      const keys = Object.keys(prev)
      if (!keys.length) return prev
      const next = { ...prev }
      let changed = false
      for (const k of keys) {
        const [kind, id] = k.split(':')
        const ov = next[k]
        const rec =
          kind === 'table'
            ? tables.find((x) => x.id === id)
            : kind === 'chair'
              ? chairs.find((x) => x.id === id)
              : blocks.find((x) => x.id === id)
        if (
          !rec ||
          (Math.abs(rec.x - ov.x) < 0.2 &&
            Math.abs(rec.y - ov.y) < 0.2 &&
            Math.abs(rec.width - ov.width) < 0.2 &&
            Math.abs(rec.height - ov.height) < 0.2 &&
            Math.abs(rec.rotation - ov.rotation) < 0.2)
        ) {
          delete next[k]
          changed = true
        }
      }
      return changed ? next : prev
    })
  }, [tables, chairs, blocks])

  const resolvedTables = useMemo(
    () =>
      tables.map((t) => {
        const ov = liveOverrides[`table:${t.id}`]
        return {
          table: t,
          x: ov?.x ?? t.x,
          y: ov?.y ?? t.y,
          w: ov?.width ?? t.width,
          h: ov?.height ?? t.height,
          rot: ov?.rotation ?? t.rotation,
        }
      }),
    [tables, liveOverrides],
  )

  const resolvedChairs = useMemo(
    () =>
      chairs.map((c) => {
        const ov = liveOverrides[`chair:${c.id}`]
        return {
          chair: c,
          x: ov?.x ?? c.x,
          y: ov?.y ?? c.y,
          w: ov?.width ?? c.width,
          h: ov?.height ?? c.height,
          rot: ov?.rotation ?? c.rotation,
        }
      }),
    [chairs, liveOverrides],
  )

  const resolvedBlocks = useMemo(
    () =>
      blocks.map((b) => {
        const ov = liveOverrides[`block:${b.id}`]
        return {
          block: b,
          x: ov?.x ?? b.x,
          y: ov?.y ?? b.y,
          w: ov?.width ?? b.width,
          h: ov?.height ?? b.height,
          rot: ov?.rotation ?? b.rotation,
        }
      }),
    [blocks, liveOverrides],
  )

  // Lompat langsung ke kursi/meja tamu saat Usher mengetuk tamu dari tab Tamu (otomatis pindah ke Lantai/Ruangan tempat kursi itu berada!)
  useEffect(() => {
    if (!seatFocusRequest) return
    let targetX: number | null = null
    let targetY: number | null = null
    let keyToSelect: SelectionKey | null = null
    let targetRoom: string | null = null

    if (seatFocusRequest.blockId) {
      const blk = allBlocks.find((b) => b.id === seatFocusRequest.blockId)
      if (blk) {
        targetX = blk.x + blk.width / 2
        targetY = blk.y + blk.height / 2
        keyToSelect = `block:${blk.id}`
        targetRoom = blk.roomId ?? rooms[0]?.id ?? ''
      }
    }
    if (!keyToSelect && seatFocusRequest.chairId) {
      const ch = allChairs.find((c) => c.id === seatFocusRequest.chairId)
      if (ch) {
        targetX = ch.x + ch.width / 2
        targetY = ch.y + ch.height / 2
        keyToSelect = `chair:${ch.id}`
        targetRoom = ch.roomId ?? rooms[0]?.id ?? ''
      }
    }
    if (!keyToSelect && seatFocusRequest.tableId) {
      const tb = allTables.find((t) => t.id === seatFocusRequest.tableId)
      if (tb) {
        targetX = tb.x + tb.width / 2
        targetY = tb.y + tb.height / 2
        keyToSelect = `table:${tb.id}`
        targetRoom = tb.roomId ?? rooms[0]?.id ?? ''
      }
    }

    if (targetRoom && targetRoom !== activeRoomId) {
      const targetFitKey = `${eventId ?? 'ev'}:${targetRoom}`
      fittedRoomKeyRef.current = targetFitKey
      setFittedRoomKey(targetFitKey)
      setSelectedRoomId(targetRoom)
    }

    if (keyToSelect) {
      const isBlockTarget = keyToSelect.startsWith('block:')
      setUserModeOverride(isBlockTarget ? 'atur' : 'pantau')
      setSelectedKeys(new Set<SelectionKey>([keyToSelect]))
      if (targetX !== null && targetY !== null) {
        focusWorldPoint(targetX, targetY, Math.max(cameraLiveRef.current.zoom, 1.05))
      }
    } else if (seatFocusRequest.guestId) {
      setUserModeOverride('pantau')
      setGuestPanelOpen(true)
    }
    onSeatFocusHandled?.()
  }, [seatFocusRequest, allBlocks, allChairs, allTables, activeRoomId, rooms, eventId, onSeatFocusHandled])

  const boardMode = pantauMode ? 'kehadiran' : 'rencana'

  const { tableMetrics, totalSeatUnits, occupiedSeatUnits, arrivedUnseatedGuestsCount, slotStateMap } = useMemo(() => {
    const chairsByTable = new Map<string, Chair[]>()
    let totalUnits = 0
    let occUnits = 0

    // Hitung status visual tiap dudukan secara bertahap (mendukung kedatangan bertahap & multi-tamu per sofa).
    // `allChairs` sudah terurut menurut label lewat ID_NUMERIC_COLLATOR.
    const guestSlotOrder = new Map<string, { chairId: string; slotIndex: number; seatedState: Chair['seatedState'] }[]>()
    for (const c of allChairs) {
      const ownerHint = c.guestId ? guestById.get(c.guestId)?.peopleInvited : undefined
      const slots = getChairSlots(c, ownerHint)
      for (let idx = 0; idx < slots.length; idx++) {
        const s = slots[idx]
        if (!s.guestId) continue
        const gl = guestSlotOrder.get(s.guestId) ?? []
        gl.push({ chairId: c.id, slotIndex: idx, seatedState: s.seatedState })
        guestSlotOrder.set(s.guestId, gl)
      }
    }

    const computedSlotStates = new Map<string, ChairVisualState>()
    for (const [gid, entries] of guestSlotOrder.entries()) {
      const g = guestById.get(gid)
      if (!g) continue
      if (g.attendanceStatus === 'tidak_hadir') {
        for (const e of entries) computedSlotStates.set(`${e.chairId}:${e.slotIndex}`, 'absent_red')
        continue
      }
      const rawArrived = stats.arrivedByGuest.get(gid) ?? 0
      const effectiveArrived = rawArrived > 0 ? rawArrived : g.attendanceStatus === 'hadir' ? g.peopleInvited : 0
      const seatedOrAway = entries.filter((e) => e.seatedState === 'duduk' || e.seatedState === 'sedang_pergi').length
      let arrivedUnseatedQuota = Math.max(0, effectiveArrived - seatedOrAway)

      for (const e of entries) {
        let st: ChairVisualState
        if (e.seatedState === 'duduk') st = 'seated_duduk'
        else if (e.seatedState === 'sedang_pergi') st = 'seated_pergi'
        else if (arrivedUnseatedQuota > 0) {
          st = 'arrived_unseated'
          arrivedUnseatedQuota--
        } else {
          st = 'assigned'
        }
        computedSlotStates.set(`${e.chairId}:${e.slotIndex}`, st)
      }
    }

    for (const c of chairs) {
      const u = Math.max(1, c.seatCount || 1)
      totalUnits += u
      const ownerHint = c.guestId ? guestById.get(c.guestId)?.peopleInvited : undefined
      for (const s of getChairSlots(c, ownerHint)) {
        if (s.guestId) occUnits += 1
      }
      if (c.tableId) {
        const l = chairsByTable.get(c.tableId) ?? []
        l.push(c)
        chairsByTable.set(c.tableId, l)
      }
    }

    // Tamu pada sebuah meja ditentukan oleh KURSI yang benar-benar ditempati,
    // bukan `guests.table_id` (satu kolom saja). Satu rombongan dapat dibagi ke
    // beberapa meja, sehingga Meja 3 harus tetap menampilkan tamu yang kursinya
    // ada di Meja 3 walau `table_id` menunjuk Meja 2.
    const byTableGuests = new Map<string, Guest[]>()
    const guestsByTable = new Map<string, Set<string>>()
    for (const c of allChairs) {
      if (!c.tableId) continue
      const ownerHint = c.guestId ? guestById.get(c.guestId)?.peopleInvited : undefined
      for (const s of getChairSlots(c, ownerHint)) {
        if (!s.guestId) continue
        const set = guestsByTable.get(c.tableId) ?? new Set<string>()
        set.add(s.guestId)
        guestsByTable.set(c.tableId, set)
      }
    }
    const globalSlotsByGuest = new Map<string, { seatedState: Chair['seatedState'] }[]>()
    for (const c of allChairs) {
      const ownerHint = c.guestId ? guestById.get(c.guestId)?.peopleInvited : undefined
      for (const s of getChairSlots(c, ownerHint)) {
        if (!s.guestId) continue
        const gl = globalSlotsByGuest.get(s.guestId) ?? []
        gl.push({ seatedState: s.seatedState })
        globalSlotsByGuest.set(s.guestId, gl)
      }
    }
    let arrivedUnseatedTotal = 0
    for (const g of guests) {
      const isAbsent = g.attendanceStatus === 'tidak_hadir'
      const arr = isAbsent ? 0 : (stats.arrivedByGuest.get(g.id) ?? 0)
      const mySlots = globalSlotsByGuest.get(g.id) ?? []
      const isDuduk = mySlots.some((s) => s.seatedState === 'duduk')
      if (!isAbsent && arr > 0 && !isDuduk) {
        arrivedUnseatedTotal++
      }
      // Rombongan tanpa kursi sama sekali tetapi masih ditautkan ke meja.
      if (g.tableId && !guestsByTable.has(g.tableId) && mySlots.length === 0) {
        const set = guestsByTable.get(g.tableId) ?? new Set<string>()
        set.add(g.id)
        guestsByTable.set(g.tableId, set)
      }
    }
    for (const [tid, set] of guestsByTable) {
      byTableGuests.set(
        tid,
        [...set].map((gid) => guestById.get(gid)).filter((g): g is Guest => Boolean(g)),
      )
    }

    const metrics = new Map<
      string,
      {
        guests: Guest[]
        chairs: Chair[]
        arrived: number
        hasVip: boolean
        totalSeats: number
        occupiedSeats: number
        absentSeats: number
        freeChairCount: number
        arrivedUnseatedCount: number
      }
    >()

    for (const t of tables) {
      const mine = byTableGuests.get(t.id) ?? []
      // `chairs` sudah berurutan menurut label sehingga kursi tiap meja tidak perlu diurut ulang.
      const tChairs = chairsByTable.get(t.id) ?? []
      let arrived = 0
      let hasVip = false
      for (const g of mine) {
        const a = g.attendanceStatus === 'tidak_hadir' ? 0 : (stats.arrivedByGuest.get(g.id) ?? 0)
        arrived += a
        if (g.isVip) hasVip = true
      }
      let tSeats = 0
      let oSeats = 0
      let absSeats = 0
      let freeChairs = 0
      let tableArrUnseated = 0
      for (const ch of tChairs) {
        const ownerHint = ch.guestId ? guestById.get(ch.guestId)?.peopleInvited : undefined
        const chSlots = getChairSlots(ch, ownerHint)
        tSeats += chSlots.length
        if (chSlots.some((s) => !s.guestId)) {
          freeChairs++
        }
        for (let sIdx = 0; sIdx < chSlots.length; sIdx++) {
          const sl = chSlots[sIdx]
          if (!sl.guestId) continue
          oSeats++
          const slotVisual = computedSlotStates.get(`${ch.id}:${sIdx}`)
          if (slotVisual === 'absent_red') absSeats++
          else if (slotVisual === 'arrived_unseated') tableArrUnseated++
        }
      }
      metrics.set(t.id, {
        guests: mine,
        chairs: tChairs,
        arrived,
        hasVip,
        totalSeats: tSeats,
        occupiedSeats: oSeats,
        absentSeats: absSeats,
        freeChairCount: freeChairs,
        arrivedUnseatedCount: tableArrUnseated,
      })
    }

    return {
      tableMetrics: metrics,
      totalSeatUnits: totalUnits,
      occupiedSeatUnits: occUnits,
      arrivedUnseatedGuestsCount: arrivedUnseatedTotal,
      slotStateMap: computedSlotStates,
    }
  }, [chairs, allChairs, guests, tables, stats.arrivedByGuest, guestById])

  // Metadata urutan kursi dalam satu rombongan tamu (mis. Bpk. Hendri kursi 1/4, 2/4, 3/4, 4/4)
  const partySeatMetaByChair = useMemo(() => {
    const m = new Map<string, { index: number; total: number; guestId: string }>()
    for (const g of guests) {
      const validIds = g.chairIds.filter((cid) => allChairsById.has(cid))
      if (validIds.length === 0) continue
      for (let i = 0; i < validIds.length; i++) {
        m.set(validIds[i], { index: i + 1, total: validIds.length, guestId: g.id })
      }
    }
    return m
  }, [guests, allChairsById])

  const looseChairsInRoom = useMemo(() => chairs.filter((c) => c.tableId === null), [chairs])

  // Kotak batas gabungan SATU garis untuk setiap meja yang dipilih (membungkus meja + semua kursi anaknya)
  const selectedTableUnitBounds = useMemo(() => {
    const out: { tableId: string; x: number; y: number; width: number; height: number }[] = []
    for (const k of selectedKeys) {
      if (!k.startsWith('table:')) continue
      const tid = k.slice(6)
      const rt = resolvedTables.find((x) => x.table.id === tid)
      if (!rt) continue
      const childGeoms = resolvedChairs
        .filter((rc) => rc.chair.tableId === tid)
        .map((rc) => ({ x: rc.x, y: rc.y, width: rc.w, height: rc.h, rotation: rc.rot }))
      const b = computeTableUnitBounds(
        { x: rt.x, y: rt.y, width: rt.w, height: rt.h, rotation: rt.rot },
        childGeoms,
        8,
      )
      out.push({ tableId: tid, ...b })
    }
    return out
  }, [selectedKeys, resolvedTables, resolvedChairs])

  const fitToScreen = useCallback(
    (animate = true) => {
      const el = canvasRef.current
      if (!el) return
      const vw = el.clientWidth
      const vh = el.clientHeight
      if (vw === 0 || vh === 0) return
      lastFloorViewportSize = { w: vw, h: vh }
      if (wheelCommitTimerRef.current) {
        window.clearTimeout(wheelCommitTimerRef.current)
        wheelCommitTimerRef.current = null
      }
      setCameraInteracting(false)
      const next = computeFitCamera(vw, vh, roomBounds, pantauMode ? 52 : 84)
      if (animate) {
        startCameraAnim()
      } else {
        stopCameraAnim()
        const camEl = cameraRef.current
        if (camEl) {
          camEl.style.transition = ''
          camEl.style.transform = `translate3d(${next.x}px, ${next.y}px, 0) scale(${next.zoom})`
        }
        if (zoomReadoutRef.current) {
          zoomReadoutRef.current.textContent = `${Math.round(next.zoom * 100)}%`
        }
      }
      cameraLiveRef.current = { x: next.x, y: next.y, zoom: next.zoom, active: false }
      setZoom(next.zoom)
      setPan({ x: next.x, y: next.y })
    },
    [roomBounds, pantauMode, setCameraInteracting, startCameraAnim, stopCameraAnim],
  )

  const fitToScreenRef = useRef(fitToScreen)
  fitToScreenRef.current = fitToScreen

  const roomFitParamsRef = useRef({ roomBounds, pantauMode })
  roomFitParamsRef.current = { roomBounds, pantauMode }

  // Posisikan kanvas secara sinkron SEBELUM browser menggambar (tanpa animasi zoom-in saat pindah tab, refresh, atau ganti lantai).
  useLayoutEffect(() => {
    if (!snapshot || isEmptyDenah || !roomFitKey) return
    const el = canvasRef.current
    if (!el) return

    const applyInstantFit = (vw: number, vh: number) => {
      const { roomBounds: bounds, pantauMode: isPantau } = roomFitParamsRef.current
      lastFloorViewportSize = { w: vw, h: vh }
      const next = computeFitCamera(vw, vh, bounds, isPantau ? 52 : 84)
      stopCameraAnim()
      const camEl = cameraRef.current
      if (camEl) {
        camEl.style.transition = ''
        camEl.style.transform = `translate3d(${next.x}px, ${next.y}px, 0) scale(${next.zoom})`
      }
      if (zoomReadoutRef.current) {
        zoomReadoutRef.current.textContent = `${Math.round(next.zoom * 100)}%`
      }
      cameraLiveRef.current = { x: next.x, y: next.y, zoom: next.zoom, active: false }
      fittedRoomKeyRef.current = roomFitKey
      viewportCheckedOnMountRef.current = true
      setZoom((cur) => (cur === next.zoom ? cur : next.zoom))
      setPan((cur) => (cur.x === next.x && cur.y === next.y ? cur : { x: next.x, y: next.y }))
      setFittedRoomKey((cur) => (cur === roomFitKey ? cur : roomFitKey))
    }

    const vw = el.clientWidth
    const vh = el.clientHeight
    const needsRoomFit = fittedRoomKeyRef.current !== roomFitKey
    const sizeChangedOnMount =
      !viewportCheckedOnMountRef.current &&
      (!lastFloorViewportSize || lastFloorViewportSize.w !== vw || lastFloorViewportSize.h !== vh)

    if (vw > 0 && vh > 0) {
      if (needsRoomFit || sizeChangedOnMount) {
        applyInstantFit(vw, vh)
      } else {
        viewportCheckedOnMountRef.current = true
        if (fittedRoomKey !== roomFitKey) setFittedRoomKey(roomFitKey)
      }
      return
    }

    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(() => {
      const w = el.clientWidth
      const h = el.clientHeight
      if (w > 0 && h > 0) {
        ro.disconnect()
        applyInstantFit(w, h)
      }
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [snapshot, isEmptyDenah, roomFitKey, fittedRoomKey, stopCameraAnim])

  // Pintasan papan ketik: dipasang sekali via ref agar tidak membongkar-pasang listener tiap render.
  const keyStateRef = useRef<{
    pantauMode: boolean
    canEditLayout: boolean
    selectedCount: number
    selectionLocked: boolean
    canvasLocked: boolean
    movingGuest: MoveGuestScope | null
    searchOpen: boolean
    focusFilter: 'none' | 'empty' | 'arrived' | 'pergi'
    handleRedo: () => Promise<void>
    handleUndo: () => Promise<void>
    handleToggleLockSelected: () => Promise<void>
    handleFlipSelected: (axis: 'horizontal' | 'vertical') => Promise<void>
    handleToggleOrientation90: () => Promise<void>
    handleDeleteSelected: () => Promise<void>
    fitToScreen: () => void
  } | null>(null)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const ks = keyStateRef.current
      if (!ks) return
      const target = e.target as HTMLElement | null
      const tag = target?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable) return

      // Spasi = tahan untuk menggeser peta (seperti Figma). Lepas di keyup.
      if (e.code === 'Space' && !e.repeat && !ks.pantauMode && ks.canEditLayout) {
        e.preventDefault()
        setSpaceDown(true)
        return
      }
      if (e.key === 'f' || e.key === 'F') {
        if (!e.ctrlKey && !e.metaKey) {
          e.preventDefault()
          setSearchOpen(true)
          return
        }
      }

      if ((e.ctrlKey || e.metaKey) && (e.key === 'z' || e.key === 'Z')) {
        e.preventDefault()
        if (!ks.canEditLayout || ks.pantauMode) return
        if (e.shiftKey) void ks.handleRedo()
        else void ks.handleUndo()
        return
      }
      if ((e.ctrlKey || e.metaKey) && (e.key === 'y' || e.key === 'Y')) {
        e.preventDefault()
        if (ks.canEditLayout && !ks.pantauMode) void ks.handleRedo()
        return
      }
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && (e.key === 'l' || e.key === 'L')) {
        e.preventDefault()
        if (!ks.pantauMode && ks.selectedCount > 0) void ks.handleToggleLockSelected()
        return
      }
      if (!e.ctrlKey && !e.metaKey && !ks.pantauMode) {
        if (e.shiftKey && (e.key === 'h' || e.key === 'H')) {
          if (ks.selectedCount > 0) {
            e.preventDefault()
            void ks.handleFlipSelected('horizontal')
          }
          return
        }
        if (e.shiftKey && (e.key === 'v' || e.key === 'V')) {
          if (ks.selectedCount > 0) {
            e.preventDefault()
            void ks.handleFlipSelected('vertical')
          }
          return
        }
        if ((e.key === 'r' || e.key === 'R') && ks.selectedCount > 0 && !ks.selectionLocked) {
          e.preventDefault()
          void ks.handleToggleOrientation90()
          return
        }
        if (!e.shiftKey && (e.key === 'v' || e.key === 'V')) setPointerTool('select')
        else if (!e.shiftKey && (e.key === 'h' || e.key === 'H')) setPointerTool('pan')
      }
      if (e.key === 'Escape') {
        if (ks.movingGuest) setMovingGuest(null)
        else if (ks.searchOpen) setSearchOpen(false)
        else if (ks.focusFilter !== 'none') setFocusFilter('none')
        else setSelectedKeys(new Set())
      } else if (e.key === '0' && !ks.canvasLocked) {
        ks.fitToScreen()
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && ks.selectedCount > 0 && !ks.pantauMode && ks.canEditLayout) {
        e.preventDefault()
        void ks.handleDeleteSelected()
      }
    }
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') setSpaceDown(false)
    }
    window.addEventListener('keyup', onKeyUp)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('keyup', onKeyUp)
    }
  }, [])

  const { matchingTableIds, matchingChairIds } = useMemo(() => {
    const q = searchQuery.trim()
    if (!q) return { matchingTableIds: null, matchingChairIds: null }
    const tSet = new Set<string>()
    const cSet = new Set<string>()
    for (const t of tables) {
      if (matchesQuery({ title: null, name: t.name, category: 'Meja', note: '' }, q)) tSet.add(t.id)
    }
    for (const c of chairs) {
      const ownerHint = c.guestId ? guestById.get(c.guestId)?.peopleInvited : undefined
      const slotGuestMatch = getChairSlots(c, ownerHint).some((s) => {
        const sg = s.guestId ? guestById.get(s.guestId) : undefined
        return sg && matchesQuery(sg, q)
      })
      if (matchesQuery({ title: null, name: c.label, category: 'Kursi', note: '' }, q) || slotGuestMatch) {
        cSet.add(c.id)
        if (c.tableId) tSet.add(c.tableId)
      }
    }
    return { matchingTableIds: tSet, matchingChairIds: cSet }
  }, [searchQuery, tables, chairs, guestById])

  /**
   * Posisi popover menempel pada objek terpilih: muncul di samping kanan bila
   * ruang cukup, bercermin ke kiri bila tidak, lalu dijepit agar selalu di
   * dalam kanvas dan tidak pernah menutup objek yang sedang diperiksa.
   */

  /**
   * Mode sorotan cepat (Pantau Acara): kursi yang harus menyala, sisanya
   * diredupkan. Membuat gelombang tamu terlihat dalam sekali pandang tanpa
   * mengubah apa pun di data.
   */
  const focusHighlight = useMemo(() => {
    if (focusFilter === 'none') return null
    const chairSet = new Set<string>()
    const tableSet = new Set<string>()
    for (const c of chairs) {
      const ownerHint = c.guestId ? guestById.get(c.guestId)?.peopleInvited : undefined
      const slots = getChairSlots(c, ownerHint)
      if (focusFilter === 'empty') {
        if (slots.some((s) => !s.guestId)) {
          chairSet.add(c.id)
          if (c.tableId) tableSet.add(c.tableId)
        }
        continue
      }
      const hit = slots.some((s) => {
        const g = s.guestId ? guestById.get(s.guestId) : undefined
        if (!g || g.attendanceStatus === 'tidak_hadir') return false
        if (focusFilter === 'arrived') {
          const arrived = stats.arrivedByGuest.get(g.id) ?? 0
          return arrived > 0 && s.seatedState !== 'duduk'
        }
        return s.seatedState === 'sedang_pergi'
      })
      if (hit) {
        chairSet.add(c.id)
        if (c.tableId) tableSet.add(c.tableId)
      }
    }
    return { chairs: chairSet, tables: tableSet }
  }, [focusFilter, chairs, guestById, stats.arrivedByGuest])

  type SearchHit = {
    key: string
    label: string
    sub: string
    roomId: string | null
    world: { x: number; y: number }
    select: SelectionKey | null
  }

  /**
   * Hasil pencarian spasial: tamu (ke kursinya) lebih dulu, lalu meja, lalu
   * kursi lepas. Dipakai untuk terbang ke kursi dan menyorotnya.
   */
  const searchHits = useMemo<SearchHit[]>(() => {
    const q = searchQuery.trim()
    if (!q) return []
    const hits: SearchHit[] = []
    for (const g of guests) {
      if (!matchesQuery(g, q)) continue
      const chair = g.chairIds.map((id) => allChairsById.get(id)).find((c) => Boolean(c))
      const table = g.tableId ? tables.find((t) => t.id === g.tableId) : undefined
      const world = chair
        ? { x: chair.x + chair.width / 2, y: chair.y + chair.height / 2 }
        : table
          ? { x: table.x + table.width / 2, y: table.y + table.height / 2 }
          : null
      const roomId = chair?.roomId ?? table?.roomId ?? null
      if (!world || !roomId) continue
      hits.push({
        key: `guest:${g.id}`,
        label: fullName(g),
        sub: chair ? `${chair.label}${table ? ` · ${table.name}` : ''}` : (table?.name ?? 'Belum ada kursi'),
        roomId,
        world,
        select: chair ? `chair:${chair.id}` : table ? `table:${table.id}` : null,
      })
      if (hits.length >= 8) break
    }
    for (const t of tables) {
      if (!matchesQuery({ title: null, name: t.name, category: 'Meja', note: '' }, q)) continue
      hits.push({
        key: `table:${t.id}`,
        label: t.name,
        sub: 'Meja',
        roomId: t.roomId,
        world: { x: t.x + t.width / 2, y: t.y + t.height / 2 },
        select: `table:${t.id}`,
      })
      if (hits.length >= 14) break
    }
    return hits
  }, [searchQuery, guests, allChairsById, tables])

  const focusSearchHit = (hit: SearchHit) => {
    if (hit.roomId && hit.roomId !== activeRoomId) {
      const targetFitKey = `${eventId ?? 'ev'}:${hit.roomId}`
      fittedRoomKeyRef.current = targetFitKey
      setFittedRoomKey(targetFitKey)
      setSelectedRoomId(hit.roomId)
    }
    if (hit.select) setSelectedKeys(new Set<SelectionKey>([hit.select]))
    setSearchOpen(false)
    focusWorldPoint(hit.world.x, hit.world.y, Math.max(cameraLiveRef.current.zoom, 1.4))
  }

  const clientToWorld = (clientX: number, clientY: number) => {
    const rect = canvasRef.current?.getBoundingClientRect()
    const cam = cameraLiveRef.current
    return {
      x: (clientX - (rect?.left ?? 0) - cam.x) / cam.zoom,
      y: (clientY - (rect?.top ?? 0) - cam.y) / cam.zoom,
    }
  }

  const commitWheelCamera = () => {
    if (wheelCommitTimerRef.current) window.clearTimeout(wheelCommitTimerRef.current)
    wheelCommitTimerRef.current = window.setTimeout(() => {
      wheelCommitTimerRef.current = null
      setCameraInteracting(false)
      setZoom(cameraLiveRef.current.zoom)
      setPan({ x: cameraLiveRef.current.x, y: cameraLiveRef.current.y })
    }, 140)
  }

  const zoomAroundPoint = (nextZoomRaw: number, clientX: number, clientY: number, commitImmediately = true) => {
    const el = canvasRef.current
    if (!el) return
    const rect = el.getBoundingClientRect()
    const px = clientX - rect.left
    const py = clientY - rect.top
    const cam = cameraLiveRef.current
    const nextZoom = clampZoom(nextZoomRaw)
    const worldX = (px - cam.x) / cam.zoom
    const worldY = (py - cam.y) / cam.zoom
    const nextX = Math.round(px - worldX * nextZoom)
    const nextY = Math.round(py - worldY * nextZoom)
    if (commitImmediately) {
      if (wheelCommitTimerRef.current) {
        window.clearTimeout(wheelCommitTimerRef.current)
        wheelCommitTimerRef.current = null
      }
      setCameraInteracting(false)
      cameraLiveRef.current = { x: nextX, y: nextY, zoom: nextZoom, active: false }
      setZoom(nextZoom)
      setPan({ x: nextX, y: nextY })
    } else {
      setCameraInteracting(true)
      pendingWheelRef.current = { x: nextX, y: nextY, zoom: nextZoom }
      cameraLiveRef.current.x = nextX
      cameraLiveRef.current.y = nextY
      cameraLiveRef.current.zoom = nextZoom
      if (!wheelRafRef.current) {
        wheelRafRef.current = requestAnimationFrame(() => {
          wheelRafRef.current = 0
          const p = pendingWheelRef.current
          pendingWheelRef.current = null
          if (p) applyCameraDom(p.x, p.y, p.zoom)
        })
      }
      commitWheelCamera()
    }
  }

  const stepZoom = (delta: number) => {
    const el = canvasRef.current
    if (!el) return
    const rect = el.getBoundingClientRect()
    zoomAroundPoint(cameraLiveRef.current.zoom + delta, rect.left + rect.width / 2, rect.top + rect.height / 2, true)
  }

  /** Animasi kamera (Fit ke layar, fokus tamu) memakai transisi transform singkat yang bisa diinterupsi. */
  const animateCamera = useCallback(
    (fn: () => void) => {
      startCameraAnim()
      fn()
    },
    [startCameraAnim],
  )

  /** Pusatkan kanvas ke satu titik dunia pada zoom tertentu, dengan animasi tenang. */
  const focusWorldPoint = useCallback(
    (wx: number, wy: number, nextZoom?: number) => {
      const el = canvasRef.current
      if (!el) return
      if (wheelCommitTimerRef.current) {
        window.clearTimeout(wheelCommitTimerRef.current)
        wheelCommitTimerRef.current = null
      }
      setCameraInteracting(false)
      const z = clampZoom(nextZoom ?? Math.max(cameraLiveRef.current.zoom, 1.1))
      const nx = Math.round(el.clientWidth / 2 - wx * z)
      const ny = Math.round(el.clientHeight / 2 - wy * z)
      animateCamera(() => {
        cameraLiveRef.current = { x: nx, y: ny, zoom: z, active: false }
        setZoom(z)
        setPan({ x: nx, y: ny })
      })
    },
    [setCameraInteracting, animateCamera],
  )

  const wheelFnRef = useRef<(e: WheelEvent) => void>(() => {})
  wheelFnRef.current = (e: WheelEvent) => {
    const target = e.target as Element | null
    if (target?.closest('aside, [data-floor-overlay]')) return
    e.preventDefault()
    if (e.shiftKey) {
      const cam = cameraLiveRef.current
      const nx = Math.round(cam.x - (e.deltaY || e.deltaX))
      const ny = cam.y
      setCameraInteracting(true)
      pendingWheelRef.current = { x: nx, y: ny, zoom: cam.zoom }
      cameraLiveRef.current.x = nx
      if (!wheelRafRef.current) {
        wheelRafRef.current = requestAnimationFrame(() => {
          wheelRafRef.current = 0
          const p = pendingWheelRef.current
          pendingWheelRef.current = null
          if (p) applyCameraDom(p.x, p.y, p.zoom)
        })
      }
      commitWheelCamera()
      return
    }
    const step = e.ctrlKey || e.metaKey ? 1.09 : 1.06
    zoomAroundPoint(cameraLiveRef.current.zoom * (e.deltaY < 0 ? step : 1 / step), e.clientX, e.clientY, false)
  }

  useEffect(() => {
    const el = canvasRef.current
    if (!el) return
    const onWheel = (e: WheelEvent) => wheelFnRef.current(e)
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [])

  const isKeyLocked = useCallback(
    (key: SelectionKey): boolean => {
      const [kind, id] = key.split(':')
      if (kind === 'table') return Boolean(tables.find((t) => t.id === id)?.locked)
      if (kind === 'chair') {
        const ch = chairs.find((c) => c.id === id)
        if (!ch) return false
        if (ch.locked) return true
        if (ch.tableId) return Boolean(tables.find((t) => t.id === ch.tableId)?.locked)
        return false
      }
      return Boolean(blocks.find((b) => b.id === id)?.locked)
    },
    [tables, chairs, blocks],
  )

  const selectionLocked = useMemo(() => {
    if (selectedKeys.size === 0) return false
    for (const k of selectedKeys) {
      if (isKeyLocked(k)) return true
    }
    return false
  }, [selectedKeys, isKeyLocked])

  const multiAttachCandidate = useMemo(() => {
    if (pantauMode || selectedKeys.size < 2) return null
    const tableIds: string[] = []
    const looseChairIds: string[] = []
    for (const k of selectedKeys) {
      if (k.startsWith('table:')) tableIds.push(k.slice(6))
      else if (k.startsWith('chair:')) {
        const ch = chairs.find((c) => c.id === k.slice(6))
        if (ch && !ch.tableId && !ch.locked) looseChairIds.push(ch.id)
      } else {
        return null
      }
    }
    if (tableIds.length === 1 && looseChairIds.length >= 1) {
      const tb = tables.find((t) => t.id === tableIds[0])
      if (tb && !tb.locked) return { table: tb, chairIds: looseChairIds }
    }
    return null
  }, [pantauMode, selectedKeys, chairs, tables])

  const getLiveGeomForKey = (key: SelectionKey): LiveGeom | null => {
    const [kind, id] = key.split(':')
    if (kind === 'table') {
      const r = resolvedTables.find((x) => x.table.id === id)
      return r ? { x: r.x, y: r.y, width: r.w, height: r.h, rotation: r.rot } : null
    }
    if (kind === 'chair') {
      const r = resolvedChairs.find((x) => x.chair.id === id)
      return r ? { x: r.x, y: r.y, width: r.w, height: r.h, rotation: r.rot } : null
    }
    const r = resolvedBlocks.find((x) => x.block.id === id)
    return r ? { x: r.x, y: r.y, width: r.w, height: r.h, rotation: r.rot } : null
  }

  const buildMovingGroup = (keys: Set<SelectionKey>): Map<SelectionKey, LiveGeom> => {
    const map = new Map<SelectionKey, LiveGeom>()
    for (const k of keys) {
      const g = getLiveGeomForKey(k)
      if (g) map.set(k, g)
      if (k.startsWith('table:')) {
        const tid = k.slice(6)
        for (const rc of resolvedChairs) {
          if (rc.chair.tableId === tid) {
            map.set(`chair:${rc.chair.id}`, {
              x: rc.x,
              y: rc.y,
              width: rc.w,
              height: rc.h,
              rotation: rc.rot,
            })
          }
        }
      }
    }
    return map
  }

  const collectOtherRects = (excluded: Set<SelectionKey>): BoxRect[] => {
    const out: BoxRect[] = []
    for (const t of resolvedTables) {
      const k: SelectionKey = `table:${t.table.id}`
      if (!excluded.has(k)) out.push({ key: k, x: t.x, y: t.y, w: t.w, h: t.h })
    }
    for (const b of resolvedBlocks) {
      const k: SelectionKey = `block:${b.block.id}`
      if (!excluded.has(k)) out.push({ key: k, x: b.x, y: b.y, w: b.w, h: b.h })
    }
    for (const c of resolvedChairs) {
      const k: SelectionKey = `chair:${c.chair.id}`
      if (!excluded.has(k) && !c.chair.tableId) {
        out.push({ key: k, x: c.x, y: c.y, w: c.w, h: c.h })
      }
    }
    return out
  }

  /**
   * Memilih atau menyeret elemen:
   * - Bila pengguna menyentuh kursi milik sebuah meja (dan kursi itu belum dipilih secara individual lewat ketuk-ganda/tahan-lama),
   *   otomatis pilih & gerakkan SELURUH unit meja beserta kursi-kursinya (`table:<tableId>`).
   */
  const resolveUnitLeadKey = (rawKey: SelectionKey): SelectionKey => {
    if (rawKey.startsWith('chair:')) {
      // Bila kursi ini memang sudah dipilih secara individual, pertahankan pilihan kursi tunggal tersebut
      if (selectedKeys.size === 1 && selectedKeys.has(rawKey)) return rawKey
      const cid = rawKey.slice(6)
      const ch = chairs.find((c) => c.id === cid)
      if (ch?.tableId) return `table:${ch.tableId}`
    }
    return rawKey
  }

  const startMoveNode = (rawKey: SelectionKey, e: React.PointerEvent<HTMLDivElement>) => {
    if (!canEditLayout || pantauMode) return
    if (e.button !== 0 && e.pointerType === 'mouse') return
    if (interactionRef.current) return

    const leadKey = resolveUnitLeadKey(rawKey)
    e.stopPropagation()

    let nextSelected: Set<SelectionKey>
    if (e.shiftKey) {
      nextSelected = new Set(selectedKeys)
      if (nextSelected.has(leadKey)) nextSelected.delete(leadKey)
      else nextSelected.add(leadKey)
      setSelectedKeys(nextSelected)
      if (!nextSelected.has(leadKey)) return
    } else if (selectedKeys.has(leadKey)) {
      nextSelected = new Set(selectedKeys)
    } else {
      nextSelected = new Set([leadKey])
      setSelectedKeys(nextSelected)
    }

    // Jika salah satu elemen yang akan digerakkan sedang dikunci (locked), cukup pilih tanpa menggesernya!
    for (const k of nextSelected) {
      if (isKeyLocked(k)) return
    }

    const items = buildMovingGroup(nextSelected)
    const leadOrig = items.get(leadKey)
    if (!leadOrig) return

    const domNodes = new Map<SelectionKey, HTMLElement>()
    for (const k of items.keys()) {
      const el = queryNodeElement(k)
      if (el) domNodes.set(k, el)
    }
    const outlineEls: HTMLElement[] = []
    if (cameraRef.current) {
      for (const k of nextSelected) {
        if (k.startsWith('table:')) {
          const tid = k.slice(6)
          const oEl = cameraRef.current.querySelector<HTMLElement>(`[data-unit-outline="${CSS.escape(tid)}"]`)
          if (oEl) outlineEls.push(oEl)
        }
      }
    }

    endGestureRef.current?.()
    endGestureRef.current = beginLayoutGesture()
    canvasRef.current?.setPointerCapture(e.pointerId)

    interactionRef.current = {
      kind: 'move',
      pointerId: e.pointerId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      leadKey,
      leadOrig,
      items,
      latest: new Map(items),
      domNodes,
      outlineEls,
      others: collectOtherRects(new Set(items.keys())),
      moved: false,
      additive: e.shiftKey,
    }
  }

  const startRotateNode = (targetKey: SelectionKey, e: React.PointerEvent<HTMLDivElement>) => {
    if (!canEditLayout || pantauMode || isKeyLocked(targetKey)) return
    const orig = getLiveGeomForKey(targetKey)
    if (!orig) return

    endGestureRef.current?.()
    endGestureRef.current = beginLayoutGesture()
    e.stopPropagation()
    canvasRef.current?.setPointerCapture(e.pointerId)

    const cx = orig.x + orig.width / 2
    const cy = orig.y + orig.height / 2
    const pt = clientToWorld(e.clientX, e.clientY)
    const startAngle = (Math.atan2(pt.y - cy, pt.x - cx) * 180) / Math.PI

    const domNodes = new Map<SelectionKey, HTMLElement>()
    const mainEl = queryNodeElement(targetKey)
    if (mainEl) domNodes.set(targetKey, mainEl)

    const childChairs: { id: string; orig: LiveGeom }[] = []
    if (targetKey.startsWith('table:')) {
      const tid = targetKey.slice(6)
      for (const rc of resolvedChairs) {
        if (rc.chair.tableId === tid) {
          childChairs.push({
            id: rc.chair.id,
            orig: { x: rc.x, y: rc.y, width: rc.w, height: rc.h, rotation: rc.rot },
          })
          const ck: SelectionKey = `chair:${rc.chair.id}`
          const cEl = queryNodeElement(ck)
          if (cEl) domNodes.set(ck, cEl)
        }
      }
    }

    interactionRef.current = {
      kind: 'rotate',
      pointerId: e.pointerId,
      targetKey,
      centerX: cx,
      centerY: cy,
      startPointerAngle: startAngle,
      origGeom: orig,
      childChairs,
      domNodes,
      latest: new Map([[targetKey, orig]]),
      moved: false,
      free: freeRotateEnabled,
    }
  }

  const startResizeNode = (
    targetKey: SelectionKey,
    dir: ResizeHandleDir | TableResizeDir,
    e: React.PointerEvent<HTMLDivElement>,
  ) => {
    if (!canEditLayout || pantauMode || isKeyLocked(targetKey)) return
    const orig = getLiveGeomForKey(targetKey)
    if (!orig) return

    endGestureRef.current?.()
    endGestureRef.current = beginLayoutGesture()
    e.stopPropagation()
    canvasRef.current?.setPointerCapture(e.pointerId)

    let tableShape: TableShape | undefined
    const childChairs: { id: string; sizeW: number; sizeH: number }[] = []
    if (targetKey.startsWith('table:')) {
      const tid = targetKey.slice(6)
      tableShape = tables.find((t) => t.id === tid)?.shape ?? 'round'
      const sorted = resolvedChairs
        .filter((rc) => rc.chair.tableId === tid)
        .sort((a, b) => a.chair.label.localeCompare(b.chair.label, 'id', { numeric: true }))
      for (const rc of sorted) {
        const sz =
          rc.chair.kind === 'sofa' || rc.chair.seatCount >= 2
            ? sofaDimensionsForSeats(rc.chair.seatCount)
            : DEFAULT_CHAIR_SIZE
        childChairs.push({ id: rc.chair.id, sizeW: sz.width, sizeH: sz.height })
      }
    }

    interactionRef.current = {
      kind: 'resize',
      pointerId: e.pointerId,
      targetKey,
      dir,
      startClientX: e.clientX,
      startClientY: e.clientY,
      orig,
      cur: { ...orig },
      tableShape,
      childChairs,
      latest: new Map([[targetKey, orig]]),
      moved: false,
    }
  }

  const handleCanvasPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'touch' && !canvasLocked) {
      touchPointsRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
      if (touchPointsRef.current.size === 2) {
        endGestureRef.current?.()
        endGestureRef.current = null
        // Bersihkan gestur tunggal sebelumnya jika sedang berjalan sebelum pinch 2 jari dimulai.
        const prevSess = interactionRef.current
        if (prevSess && (prevSess.kind === 'move' || prevSess.kind === 'rotate')) {
          for (const [k, el] of prevSess.domNodes.entries()) {
            el.style.willChange = ''
            const o = prevSess.kind === 'move' ? prevSess.items.get(k) : k === prevSess.targetKey ? prevSess.origGeom : prevSess.childChairs.find((c) => `chair:${c.id}` === k)?.orig
            if (o) {
              el.style.transform = `translate3d(${o.x}px, ${o.y}px, 0) rotate(${o.rotation}deg)`
              if (prevSess.kind === 'rotate') applyUprightRotationDom(el, o.rotation)
            }
          }
          if (prevSess.kind === 'move') {
            for (const oEl of prevSess.outlineEls) {
              oEl.style.willChange = ''
              oEl.style.transform = ''
            }
          }
        }
        interactionRef.current = null
        hideMarqueeDom()
        setGuideLinesDom([], cameraLiveRef.current.zoom)
        const pts = [...touchPointsRef.current.values()]
        const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y)
        const midX = (pts[0].x + pts[1].x) / 2
        const midY = (pts[0].y + pts[1].y) / 2
        const cam = cameraLiveRef.current
        setCameraInteracting(true)
        pinchRef.current = { dist: Math.max(20, dist), midX, midY, zoom: cam.zoom, panX: cam.x, panY: cam.y }
        e.currentTarget.setPointerCapture(e.pointerId)
        return
      }
    }

    if (e.button !== 0 && e.button !== 1 && e.pointerType === 'mouse') return
    if (interactionRef.current) return

    e.currentTarget.setPointerCapture(e.pointerId)

    // Di Atur Denah: bila kanvas dikunci, alat kursor = 'select' (dan tidak sedang tahan Spasi),
    // atau Shift ditekan -> tarik persegi multi-select. Di Pantau Acara tidak pernah.
    const shouldMarquee =
      canEditLayout &&
      !pantauMode &&
      !spaceDown &&
      e.button === 0 &&
      (canvasLocked || pointerTool === 'select' || e.shiftKey)

    if (shouldMarquee) {
      const w = clientToWorld(e.clientX, e.clientY)
      interactionRef.current = {
        kind: 'marquee',
        pointerId: e.pointerId,
        startWorldX: w.x,
        startWorldY: w.y,
        additive: e.shiftKey,
      }
      return
    }

    if (canvasLocked) {
      setSelectedKeys(new Set())
      return
    }

    interactionRef.current = {
      kind: 'pan',
      pointerId: e.pointerId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      origPanX: cameraLiveRef.current.x,
      origPanY: cameraLiveRef.current.y,
      moved: false,
    }
  }

  const applyPointerMove = (e: { pointerId: number; clientX: number; clientY: number; shiftKey: boolean }) => {
    const sess = interactionRef.current
    if (!sess || e.pointerId !== sess.pointerId) return
    const curZoom = cameraLiveRef.current.zoom

    if (sess.kind === 'pan') {
      const dx = e.clientX - sess.startClientX
      const dy = e.clientY - sess.startClientY
      if (!sess.moved && Math.hypot(dx, dy) < 4) return
      if (!sess.moved) {
        sess.moved = true
        setCameraInteracting(true)
      }
      applyCameraDom(Math.round(sess.origPanX + dx), Math.round(sess.origPanY + dy), curZoom)
      return
    }

    if (sess.kind === 'marquee') {
      const w = clientToWorld(e.clientX, e.clientY)
      const mEl = marqueeRef.current
      if (mEl) {
        const minX = Math.min(sess.startWorldX, w.x)
        const minY = Math.min(sess.startWorldY, w.y)
        const bw = Math.abs(w.x - sess.startWorldX)
        const bh = Math.abs(w.y - sess.startWorldY)
        mEl.style.display = bw >= 2 || bh >= 2 ? 'block' : 'none'
        mEl.style.transform = `translate3d(${minX}px, ${minY}px, 0)`
        mEl.style.width = `${bw}px`
        mEl.style.height = `${bh}px`
      }
      return
    }

    if (sess.kind === 'move') {
      if (!sess.moved && Math.hypot(e.clientX - sess.startClientX, e.clientY - sess.startClientY) < 5) return
      if (!sess.moved) {
        sess.moved = true
        for (const el of sess.domNodes.values()) el.style.willChange = 'transform'
        for (const oEl of sess.outlineEls) oEl.style.willChange = 'transform'
      }

      const rawDx = (e.clientX - sess.startClientX) / curZoom
      const rawDy = (e.clientY - sess.startClientY) / curZoom
      const snappedLead = computeSmartSnap(
        sess.leadOrig.x + rawDx,
        sess.leadOrig.y + rawDy,
        sess.leadOrig.width,
        sess.leadOrig.height,
        sess.others,
      )
      const appliedDx = snappedLead.x - sess.leadOrig.x
      const appliedDy = snappedLead.y - sess.leadOrig.y
      setGuideLinesDom(snappedLead.guides, curZoom)

      sess.latest.clear()
      for (const [k, orig] of sess.items.entries()) {
        const nx = Math.round((orig.x + appliedDx) * 10) / 10
        const ny = Math.round((orig.y + appliedDy) * 10) / 10
        sess.latest.set(k, { ...orig, x: nx, y: ny })
        const el = sess.domNodes.get(k)
        if (el) el.style.transform = `translate3d(${nx}px, ${ny}px, 0) rotate(${orig.rotation}deg)`
      }
      for (const oEl of sess.outlineEls) {
        oEl.style.transform = `translate3d(${appliedDx}px, ${appliedDy}px, 0)`
      }

      // Deteksi bila menyeret kursi mandiri ke atas sebuah meja di Atur Denah -> tawarkan tempel otomatis!
      let hoverAttachTid: string | null = null
      if (sess.leadKey.startsWith('chair:')) {
        const leadCh = chairs.find((c) => c.id === sess.leadKey.slice(6))
        const leadNext = sess.latest.get(sess.leadKey)
        if (leadCh && !leadCh.tableId && leadNext) {
          const lcx = leadNext.x + leadNext.width / 2
          const lcy = leadNext.y + leadNext.height / 2
          for (const rt of resolvedTables) {
            if (rt.table.locked || sess.items.has(`table:${rt.table.id}`)) continue
            if (lcx >= rt.x - 18 && lcx <= rt.x + rt.w + 18 && lcy >= rt.y - 18 && lcy <= rt.y + rt.h + 18) {
              hoverAttachTid = rt.table.id
              break
            }
          }
        }
      }
      if (hoverAttachTid !== attachHoverRef.current) {
        attachHoverRef.current = hoverAttachTid
        setAttachHoverTableId(hoverAttachTid)
      }
      return
    }

    if (sess.kind === 'rotate') {
      if (!sess.moved) {
        sess.moved = true
        for (const el of sess.domNodes.values()) el.style.willChange = 'transform'
      }
      const pt = clientToWorld(e.clientX, e.clientY)
      const curAngle = (Math.atan2(pt.y - sess.centerY, pt.x - sess.centerX) * 180) / Math.PI
      const rawTarget = sess.origGeom.rotation + (curAngle - sess.startPointerAngle)
      const snappedDeg = snapAngleWith90(rawTarget, e.shiftKey || !sess.free)
      const deltaDeg = snappedDeg - sess.origGeom.rotation

      sess.latest.clear()
      const nextMain: LiveGeom = { ...sess.origGeom, rotation: snappedDeg }
      sess.latest.set(sess.targetKey, nextMain)
      const mainEl = sess.domNodes.get(sess.targetKey)
      if (mainEl) {
        mainEl.style.transform = `translate3d(${nextMain.x}px, ${nextMain.y}px, 0) rotate(${nextMain.rotation}deg)`
        applyUprightRotationDom(mainEl, nextMain.rotation)
      }

      for (const child of sess.childChairs) {
        const rotChild = rotateChildChairWithTable(child.orig, sess.centerX, sess.centerY, deltaDeg)
        const cGeom: LiveGeom = {
          ...child.orig,
          x: rotChild.x,
          y: rotChild.y,
          rotation: rotChild.rotation,
        }
        const ck: SelectionKey = `chair:${child.id}`
        sess.latest.set(ck, cGeom)
        const cEl = sess.domNodes.get(ck)
        if (cEl) {
          cEl.style.transform = `translate3d(${cGeom.x}px, ${cGeom.y}px, 0) rotate(${cGeom.rotation}deg)`
          applyUprightRotationDom(cEl, cGeom.rotation)
        }
      }
      return
    }

    if (sess.kind === 'resize') {
      sess.moved = true
      const dx = (e.clientX - sess.startClientX) / curZoom
      const dy = (e.clientY - sess.startClientY) / curZoom
      const minW = sess.targetKey.startsWith('chair:') ? 40 : 88
      const minH = sess.targetKey.startsWith('chair:') ? 26 : 48

      let nextX = sess.orig.x
      let nextY = sess.orig.y
      let nextW = sess.orig.width
      let nextH = sess.orig.height

      if (sess.dir.includes('e')) nextW = Math.max(minW, snapToGrid(sess.orig.width + dx))
      if (sess.dir.includes('s')) nextH = Math.max(minH, snapToGrid(sess.orig.height + dy))
      if (sess.dir.includes('w')) {
        const pw = Math.max(minW, snapToGrid(sess.orig.width - dx))
        nextX = sess.orig.x + (sess.orig.width - pw)
        nextW = pw
      }
      if (sess.dir.includes('n')) {
        const ph = Math.max(minH, snapToGrid(sess.orig.height - dy))
        nextY = sess.orig.y + (sess.orig.height - ph)
        nextH = ph
      }

      const patchObj: Record<string, LiveGeom> = {}
      sess.latest.clear()

      if (sess.targetKey.startsWith('table:') && sess.childChairs.length > 0) {
        const layout = computeSmartTableLayout({
          tableX: nextX,
          tableY: nextY,
          tableWidth: nextW,
          tableHeight: nextH,
          tableRotation: sess.orig.rotation,
          shape: sess.tableShape ?? 'round',
          chairSizes: sess.childChairs.map((c) => ({ width: c.sizeW, height: c.sizeH })),
          preset: 'around',
          allowShrinkToDefault: false,
        })
        sess.cur = {
          ...sess.orig,
          x: layout.tableX,
          y: layout.tableY,
          width: layout.tableWidth,
          height: layout.tableHeight,
        }
        sess.latest.set(sess.targetKey, sess.cur)
        patchObj[sess.targetKey] = sess.cur
        sess.childChairs.forEach((child, idx) => {
          const pl = layout.placements[idx]
          if (!pl) return
          const ck: SelectionKey = `chair:${child.id}`
          sess.latest.set(ck, pl)
          patchObj[ck] = pl
        })
      } else {
        sess.cur = { ...sess.orig, x: nextX, y: nextY, width: nextW, height: nextH }
        sess.latest.set(sess.targetKey, sess.cur)
        patchObj[sess.targetKey] = sess.cur
      }
      setLiveOverrides((prev) => ({ ...prev, ...patchObj }))
    }
  }

  const handleCanvasPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'touch' && touchPointsRef.current.has(e.pointerId)) {
      touchPointsRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
      if (touchPointsRef.current.size === 2 && pinchRef.current && canvasRef.current) {
        const pts = [...touchPointsRef.current.values()]
        const dist = Math.max(20, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y))
        const midX = (pts[0].x + pts[1].x) / 2
        const midY = (pts[0].y + pts[1].y) / 2
        const p = pinchRef.current
        const nextZoom = clampZoom(p.zoom * (dist / p.dist))
        const rect = canvasRef.current.getBoundingClientRect()
        const worldX = (p.midX - rect.left - p.panX) / p.zoom
        const worldY = (p.midY - rect.top - p.panY) / p.zoom
        pendingPinchRef.current = {
          x: Math.round(midX - rect.left - worldX * nextZoom),
          y: Math.round(midY - rect.top - worldY * nextZoom),
          zoom: nextZoom,
        }
        if (!pinchRafRef.current) {
          pinchRafRef.current = requestAnimationFrame(() => {
            pinchRafRef.current = 0
            const pp = pendingPinchRef.current
            pendingPinchRef.current = null
            if (pp) applyCameraDom(pp.x, pp.y, pp.zoom)
          })
        }
        return
      }
    }

    const sess = interactionRef.current
    if (!sess || e.pointerId !== sess.pointerId) return

    pendingMoveRef.current = {
      pointerId: e.pointerId,
      clientX: e.clientX,
      clientY: e.clientY,
      shiftKey: e.shiftKey,
    }
    if (!moveRafRef.current) {
      moveRafRef.current = requestAnimationFrame(() => {
        moveRafRef.current = 0
        const pending = pendingMoveRef.current
        pendingMoveRef.current = null
        if (pending) applyPointerMove(pending)
      })
    }
  }

  const commitGeometryMap = (
    beforeSnap: CanvasSnapshot,
    map: Map<SelectionKey, LiveGeom>,
    releaseGesture?: (() => void) | null,
  ): Promise<void> => {
    const tablesPatch: NonNullable<Parameters<typeof applyCanvasGeometryPatch>[0]['tables']> = []
    const chairsPatch: NonNullable<Parameters<typeof applyCanvasGeometryPatch>[0]['chairs']> = []
    const blocksPatch: NonNullable<Parameters<typeof applyCanvasGeometryPatch>[0]['blocks']> = []

    for (const [k, g] of map.entries()) {
      const [kind, id] = k.split(':')
      const item = { id, x: g.x, y: g.y, width: g.width, height: g.height, rotation: g.rotation }
      if (kind === 'table') tablesPatch.push(item)
      else if (kind === 'chair') chairsPatch.push(item)
      else blocksPatch.push(item)
    }

    pushUndoSnapshotSync(beforeSnap)
    return applyCanvasGeometryPatch({ tables: tablesPatch, chairs: chairsPatch, blocks: blocksPatch })
      .catch((err) => {
        flashCanvasFeedback(err instanceof Error ? err.message : 'Gagal menyimpan tata letak')
      })
      .finally(() => {
        releaseGesture?.()
      })
  }

  const handleCanvasPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const releaseGesture = endGestureRef.current
    endGestureRef.current = null
    if (moveRafRef.current) {
      cancelAnimationFrame(moveRafRef.current)
      moveRafRef.current = 0
    }
    if (e.pointerType === 'touch') {
      touchPointsRef.current.delete(e.pointerId)
      if (touchPointsRef.current.size < 2 && pinchRef.current) {
        if (pinchRafRef.current) {
          cancelAnimationFrame(pinchRafRef.current)
          pinchRafRef.current = 0
        }
        if (pendingPinchRef.current) {
          const pp = pendingPinchRef.current
          pendingPinchRef.current = null
          applyCameraDom(pp.x, pp.y, pp.zoom)
        }
        pinchRef.current = null
        setCameraInteracting(false)
        setZoom(cameraLiveRef.current.zoom)
        setPan({ x: cameraLiveRef.current.x, y: cameraLiveRef.current.y })
      }
    }

    const sess = interactionRef.current
    if (!sess || e.pointerId !== sess.pointerId) {
      pendingMoveRef.current = null
      releaseGesture?.()
      return
    }
    if (pendingMoveRef.current && pendingMoveRef.current.pointerId === e.pointerId) {
      pendingMoveRef.current = null
      applyPointerMove({ pointerId: e.pointerId, clientX: e.clientX, clientY: e.clientY, shiftKey: e.shiftKey })
    }
    interactionRef.current = null
    setGuideLinesDom([], cameraLiveRef.current.zoom)

    try {
      if (canvasRef.current?.hasPointerCapture(e.pointerId)) {
        canvasRef.current.releasePointerCapture(e.pointerId)
      }
    } catch {
      /* abaikan */
    }

    if (sess.kind === 'pan') {
      releaseGesture?.()
      if (sess.moved) {
        setCameraInteracting(false)
        setPan({ x: cameraLiveRef.current.x, y: cameraLiveRef.current.y })
      } else {
        const tapped = pantauMode ? resolveTapTarget(e.clientX, e.clientY) : null
        setSelectedKeys(tapped ? new Set<SelectionKey>(tapped) : new Set())
      }
      return
    }

    // Bersihkan will-change sementara untuk move/rotate.
    if (sess.kind === 'move' || sess.kind === 'rotate') {
      for (const el of sess.domNodes.values()) el.style.willChange = ''
      if (sess.kind === 'move') {
        for (const oEl of sess.outlineEls) {
          oEl.style.willChange = ''
          oEl.style.transform = ''
        }
      }
    }

    if (sess.kind === 'move' && !sess.moved) {
      releaseGesture?.()
      const tapped = resolveTapTarget(e.clientX, e.clientY)
      if (tapped) {
        if (!sess.additive) setSelectedKeys(new Set<SelectionKey>(tapped))
        return
      }
    }

    if (sess.kind === 'marquee') {
      releaseGesture?.()
      hideMarqueeDom()
      const w = clientToWorld(e.clientX, e.clientY)
      const minX = Math.min(sess.startWorldX, w.x)
      const maxX = Math.max(sess.startWorldX, w.x)
      const minY = Math.min(sess.startWorldY, w.y)
      const maxY = Math.max(sess.startWorldY, w.y)

      if (maxX - minX < 6 && maxY - minY < 6) {
        if (!sess.additive) setSelectedKeys(new Set())
        return
      }
      const next = sess.additive ? new Set(selectedKeys) : new Set<SelectionKey>()
      const hits = (x: number, y: number, bw: number, bh: number) =>
        x + bw >= minX && x <= maxX && y + bh >= minY && y <= maxY

      for (const t of resolvedTables) if (hits(t.x, t.y, t.w, t.h)) next.add(`table:${t.table.id}`)
      for (const b of resolvedBlocks) if (hits(b.x, b.y, b.w, b.h)) next.add(`block:${b.block.id}`)
      for (const c of resolvedChairs) {
        if (!c.chair.tableId && hits(c.x, c.y, c.w, c.h)) next.add(`chair:${c.chair.id}`)
      }
      setSelectedKeys(next)
      return
    }

    if (sess.kind === 'move' && sess.moved) {
      const attachTid = attachHoverRef.current
      if (attachHoverRef.current !== null) {
        attachHoverRef.current = null
        setAttachHoverTableId(null)
      }
      suppressClickRef.current = true
      setTimeout(() => {
        suppressClickRef.current = false
      }, 60)

      if (attachTid) {
        const draggedLooseIds: string[] = []
        for (const k of sess.items.keys()) {
          if (k.startsWith('chair:')) {
            const ch = chairs.find((c) => c.id === k.slice(6))
            if (ch && !ch.tableId) draggedLooseIds.push(ch.id)
          }
        }
        if (draggedLooseIds.length > 0) {
          const before = captureCanvasSnapshotSync()
          pushUndoSnapshotSync(before)
          setLiveOverrides({})
          void (async () => {
            try {
              await attachChairsToTable(draggedLooseIds, attachTid, true)
              const tb = tables.find((t) => t.id === attachTid)
              setSelectedKeys(new Set<SelectionKey>([`table:${attachTid}`]))
              flashCanvasFeedback(`${draggedLooseIds.length} kursi dipasang ke ${tb?.name ?? 'meja'}`)
            } catch (err) {
              for (const [k, orig] of sess.items.entries()) {
                const el = sess.domNodes.get(k)
                if (el) el.style.transform = `translate3d(${orig.x}px, ${orig.y}px, 0) rotate(${orig.rotation}deg)`
              }
              flashCanvasFeedback(err instanceof Error ? err.message : 'Gagal memasang kursi ke meja')
            } finally {
              releaseGesture?.()
            }
          })()
          return
        }
      }

      const before = captureCanvasSnapshotSync()
      void commitGeometryMap(before, sess.latest, releaseGesture)
      return
    }
    if (attachHoverRef.current !== null) {
      attachHoverRef.current = null
      setAttachHoverTableId(null)
    }

    if (sess.kind === 'rotate' && sess.moved) {
      suppressClickRef.current = true
      setTimeout(() => {
        suppressClickRef.current = false
      }, 60)
      const before = captureCanvasSnapshotSync()
      void commitGeometryMap(before, sess.latest, releaseGesture)
      return
    }

    if (sess.kind === 'resize' && sess.moved) {
      suppressClickRef.current = true
      setTimeout(() => {
        suppressClickRef.current = false
      }, 60)
      const before = captureCanvasSnapshotSync()
      void commitGeometryMap(before, sess.latest, releaseGesture)
      return
    }

    releaseGesture?.()
  }

  const getViewportWorldCenter = () => {
    const el = canvasRef.current
    if (!el) return { x: 400, y: 280 }
    const cam = cameraLiveRef.current
    return {
      x: snapToGrid((el.clientWidth / 2 - cam.x) / cam.zoom),
      y: snapToGrid((el.clientHeight / 2 - cam.y) / cam.zoom),
    }
  }

  const handleRunBulkAdd = async (spec: Omit<BulkFloorAddSpec, 'originX' | 'originY'>) => {
    await pushUndoSnapshot()
    const center = getViewportWorldCenter()
    const res = await bulkAddSeatingElements({
      ...spec,
      roomId: activeRoomId,
      originX: center.x,
      originY: center.y,
    })
    if (!res.tableId && res.chairIds.length === 0) {
      undoStackRef.current.past.pop()
      syncHistoryCounts()
      flashCanvasFeedback('Gagal menambah elemen denah')
      return
    }
    setUserModeOverride('atur')
    if (res.tableId) {
      setSelectedKeys(new Set<SelectionKey>([`table:${res.tableId}`]))
    } else if (res.chairIds.length) {
      setSelectedKeys(new Set(res.chairIds.map((id) => `chair:${id}` as SelectionKey)))
    }
  }

  const handleAddBlockElement = async (input: {
    label: string
    elementType: FloorElementType
    kind: FloorBlockKind
    width: number
    height: number
  }) => {
    await pushUndoSnapshot()
    const center = getViewportWorldCenter()
    const id = await addFloorBlock({
      ...input,
      roomId: activeRoomId,
      x: center.x - input.width / 2,
      y: center.y - input.height / 2,
    })
    setUserModeOverride('atur')
    setSelectedKeys(new Set<SelectionKey>([`block:${id}`]))
  }

  const handleToggleLockSelected = async () => {
    if (selectedKeys.size === 0) return
    const nextLocked = !selectionLocked
    await pushUndoSnapshot()
    const items = [...selectedKeys].map((k) => {
      const [kind, id] = k.split(':') as ['table' | 'chair' | 'block', string]
      return { kind, id }
    })
    await setElementsLocked(items, nextLocked)
    flashCanvasFeedback(nextLocked ? 'Posisi objek dikunci' : 'Kunci posisi dibuka')
  }

  /**
   * Perataan (Align), Bagi Jarak (Distribute), & Susun Grid.
   *
   * Perhitungan dipindahkan ke `data/arrange.ts` (murni & teruji) agar setiap
   * aksi memakai kotak batas sebenarnya — termasuk rotasi — dan jarak yang
   * benar-benar sama. Kursi anak meja ikut bergerak dengan delta yang sama.
   */
  const handleAlignSelected = async (action: AlignAction) => {
    if (selectedKeys.size < 2 || selectionLocked) return
    const before = captureCanvasSnapshotSync()

    const boxes: AlignBox[] = []
    for (const k of selectedKeys) {
      if (isKeyLocked(k)) continue
      if (k.startsWith('table:')) {
        const tid = k.slice(6)
        const rt = resolvedTables.find((x) => x.table.id === tid)
        if (!rt) continue
        boxes.push({
          key: k,
          x: rt.x,
          y: rt.y,
          width: rt.w,
          height: rt.h,
          rotation: rt.rot,
          children: resolvedChairs
            .filter((rc) => rc.chair.tableId === tid)
            .map((rc) => ({
              key: `chair:${rc.chair.id}`,
              x: rc.x,
              y: rc.y,
              width: rc.w,
              height: rc.h,
              rotation: rc.rot,
            })),
        })
      } else {
        const g = getLiveGeomForKey(k)
        if (!g) continue
        boxes.push({ key: k, x: g.x, y: g.y, width: g.width, height: g.height, rotation: g.rotation })
      }
    }

    if (boxes.length < 2) return

    const patchMap = new Map<SelectionKey, LiveGeom>()
    for (const delta of computeAlignDeltas(boxes, action)) {
      if (delta.dx === 0 && delta.dy === 0) continue
      const g = getLiveGeomForKey(delta.key as SelectionKey)
      if (!g) continue
      patchMap.set(delta.key as SelectionKey, {
        ...g,
        x: Math.round((g.x + delta.dx) * 10) / 10,
        y: Math.round((g.y + delta.dy) * 10) / 10,
      })
      // Kursi anak ikut bergerak dengan delta yang SAMA PERSIS.
      if (delta.key.startsWith('table:')) {
        const tid = delta.key.slice(6)
        for (const rc of resolvedChairs) {
          if (rc.chair.tableId !== tid) continue
          patchMap.set(`chair:${rc.chair.id}`, {
            x: Math.round((rc.x + delta.dx) * 10) / 10,
            y: Math.round((rc.y + delta.dy) * 10) / 10,
            width: rc.w,
            height: rc.h,
            rotation: rc.rot,
          })
        }
      }
    }

    if (patchMap.size > 0) {
      await commitGeometryMap(before, patchMap)
    }
  }

  const handleToggleOrientation90 = async () => {
    if (selectedKeys.size === 0 || selectionLocked) return
    const before = captureCanvasSnapshotSync()
    const map = new Map<SelectionKey, LiveGeom>()

    for (const k of selectedKeys) {
      if (isKeyLocked(k)) continue
      const g = getLiveGeomForKey(k)
      if (!g) continue

      const [kind, id] = k.split(':')
      const cx = g.x + g.width / 2
      const cy = g.y + g.height / 2

      if (kind === 'block') {
        const nextW = g.height
        const nextH = g.width
        map.set(k, {
          x: snapToGrid(cx - nextW / 2),
          y: snapToGrid(cy - nextH / 2),
          width: nextW,
          height: nextH,
          rotation: g.rotation,
        })
      } else if (kind === 'table') {
        const nextRot = normalizeAngle(Math.round((g.rotation + 90) / 90) * 90)
        const delta = nextRot - g.rotation
        map.set(k, { ...g, rotation: nextRot })
        for (const rc of resolvedChairs) {
          if (rc.chair.tableId === id) {
            const canon = canonicalizeChairGeometry({
              x: rc.x,
              y: rc.y,
              width: rc.w,
              height: rc.h,
              rotation: rc.rot,
            })
            const rotC = rotateChildChairWithTable(canon, cx, cy, delta)
            map.set(`chair:${rc.chair.id}`, {
              x: rotC.x,
              y: rotC.y,
              width: canon.width,
              height: canon.height,
              rotation: rotC.rotation,
            })
          }
        }
      } else if (kind === 'chair') {
        const canon = canonicalizeChairGeometry(g)
        const ccx = canon.x + canon.width / 2
        const ccy = canon.y + canon.height / 2
        map.set(k, {
          x: Math.round((ccx - canon.width / 2) * 10) / 10,
          y: Math.round((ccy - canon.height / 2) * 10) / 10,
          width: canon.width,
          height: canon.height,
          rotation: normalizeAngle(Math.round((canon.rotation + 90) / 90) * 90),
        })
      }
    }

    if (map.size > 0) {
      await commitGeometryMap(before, map)
      flashCanvasFeedback('Diputar 90°')
    }
  }

  /**
   * Pembalikan Cermin (Flip Horizontal Kiri <-> Kanan & Flip Vertikal Atas <-> Bawah)
   * Bekerja mulus untuk Kursi Panjang, Kursi Biasa, Meja beserta Kursinya, Fasilitas, maupun Multi-Select!
   */
  const handleFlipSelected = async (axis: 'horizontal' | 'vertical') => {
    const unlockedKeys = [...selectedKeys].filter((k) => !isKeyLocked(k))
    if (unlockedKeys.length === 0) return

    const before = captureCanvasSnapshotSync()
    const map = new Map<SelectionKey, LiveGeom>()
    const selectedTableSet = new Set(
      unlockedKeys.filter((k) => k.startsWith('table:')).map((k) => k.slice(6)),
    )

    // Hitung titik pusat pencerminan grup saat multi-select
    let minX = Infinity
    let minY = Infinity
    let maxX = -Infinity
    let maxY = -Infinity
    for (const k of unlockedKeys) {
      if (k.startsWith('table:')) {
        const tid = k.slice(6)
        const rt = resolvedTables.find((x) => x.table.id === tid)
        if (!rt) continue
        const childGeoms = resolvedChairs
          .filter((rc) => rc.chair.tableId === tid)
          .map((rc) => ({ x: rc.x, y: rc.y, width: rc.w, height: rc.h, rotation: rc.rot }))
        const b = computeTableUnitBounds(
          { x: rt.x, y: rt.y, width: rt.w, height: rt.h, rotation: rt.rot },
          childGeoms,
          0,
        )
        minX = Math.min(minX, b.x)
        minY = Math.min(minY, b.y)
        maxX = Math.max(maxX, b.x + b.width)
        maxY = Math.max(maxY, b.y + b.height)
      } else {
        const g = getLiveGeomForKey(k)
        if (!g) continue
        minX = Math.min(minX, g.x)
        minY = Math.min(minY, g.y)
        maxX = Math.max(maxX, g.x + g.width)
        maxY = Math.max(maxY, g.y + g.height)
      }
    }
    const groupCx = (minX + maxX) / 2
    const groupCy = (minY + maxY) / 2
    const isMulti = unlockedKeys.length > 1

    for (const k of unlockedKeys) {
      const g = getLiveGeomForKey(k)
      if (!g) continue
      const [kind, id] = k.split(':')

      if (kind === 'chair') {
        const chObj = chairs.find((c) => c.id === id)
        if (chObj?.tableId && selectedTableSet.has(chObj.tableId)) continue
        const canon = canonicalizeChairGeometry(g)
        const ccx = canon.x + canon.width / 2
        const ccy = canon.y + canon.height / 2
        const nextCx = isMulti && axis === 'horizontal' ? 2 * groupCx - ccx : ccx
        const nextCy = isMulti && axis === 'vertical' ? 2 * groupCy - ccy : ccy
        const nextRot = flipAngle(canon.rotation, axis, !isMulti)
        map.set(k, {
          x: Math.round((nextCx - canon.width / 2) * 10) / 10,
          y: Math.round((nextCy - canon.height / 2) * 10) / 10,
          width: canon.width,
          height: canon.height,
          rotation: nextRot,
        })
      } else if (kind === 'table') {
        const tcx = g.x + g.width / 2
        const tcy = g.y + g.height / 2
        const pivotX = isMulti ? groupCx : tcx
        const pivotY = isMulti ? groupCy : tcy
        const nextTcx = axis === 'horizontal' ? 2 * pivotX - tcx : tcx
        const nextTcy = axis === 'vertical' ? 2 * pivotY - tcy : tcy
        const nextTableRot = flipAngle(g.rotation, axis, false)
        map.set(k, {
          x: Math.round((nextTcx - g.width / 2) * 10) / 10,
          y: Math.round((nextTcy - g.height / 2) * 10) / 10,
          width: g.width,
          height: g.height,
          rotation: nextTableRot,
        })

        for (const rc of resolvedChairs) {
          if (rc.chair.tableId !== id) continue
          const canon = canonicalizeChairGeometry({
            x: rc.x,
            y: rc.y,
            width: rc.w,
            height: rc.h,
            rotation: rc.rot,
          })
          const ccx = canon.x + canon.width / 2
          const ccy = canon.y + canon.height / 2
          const nextCcx = axis === 'horizontal' ? 2 * pivotX - ccx : ccx
          const nextCcy = axis === 'vertical' ? 2 * pivotY - ccy : ccy
          const nextChairRot = flipAngle(canon.rotation, axis, false)
          map.set(`chair:${rc.chair.id}`, {
            x: Math.round((nextCcx - canon.width / 2) * 10) / 10,
            y: Math.round((nextCcy - canon.height / 2) * 10) / 10,
            width: canon.width,
            height: canon.height,
            rotation: nextChairRot,
          })
        }
      } else if (kind === 'block') {
        const bcx = g.x + g.width / 2
        const bcy = g.y + g.height / 2
        const nextBcx = isMulti && axis === 'horizontal' ? 2 * groupCx - bcx : bcx
        const nextBcy = isMulti && axis === 'vertical' ? 2 * groupCy - bcy : bcy
        const nextBlockRot = flipAngle(g.rotation, axis, !isMulti && g.rotation % 180 !== 0)
        map.set(k, {
          x: Math.round((nextBcx - g.width / 2) * 10) / 10,
          y: Math.round((nextBcy - g.height / 2) * 10) / 10,
          width: g.width,
          height: g.height,
          rotation: nextBlockRot,
        })
      }
    }

    if (map.size > 0) {
      const label = axis === 'horizontal' ? 'Dibalik secara horizontal (Kiri ↔ Kanan)' : 'Dibalik secara vertikal (Atas ↕ Bawah)'
      await commitGeometryMap(before, map)
      flashCanvasFeedback(label)
    }
  }

  const handleDeleteSelected = async () => {
    if (selectedKeys.size === 0 || selectionLocked) return
    await pushUndoSnapshot()
    const keys = [...selectedKeys].filter((k) => !isKeyLocked(k))
    setSelectedKeys(new Set())
    for (const k of keys) {
      const [kind, id] = k.split(':')
      if (kind === 'table') await deleteTable(id)
      else if (kind === 'chair') await deleteChair(id)
      else if (kind === 'block') await deleteFloorBlock(id)
    }
  }

  const handleDuplicateTable = async (t: SeatTable) => {
    await pushUndoSnapshot()
    const childChairs = allChairs.filter((c) => c.tableId === t.id)
    const mix = deriveTableChairMixFromChairs(childChairs, t.capacity)
    const res = await bulkAddSeatingElements({
      includeTable: true,
      tableName: nextDuplicateTableName(t.name, allTables),
      tableShape: t.shape,
      singleChairCount: mix.singleChairCount,
      benchCount: mix.benchCount,
      benchSeatCount: mix.benchSeatCount,
      roomId: activeRoomId,
      originX: t.x + t.width / 2 + 48,
      originY: t.y + t.height / 2 + 48,
      rotation: t.rotation,
    })
    if (res.tableId) setSelectedKeys(new Set<SelectionKey>([`table:${res.tableId}`]))
  }

  const handleDuplicateBlock = async (b: FloorBlock) => {
    await pushUndoSnapshot()
    const id = await addFloorBlock({
      label: b.label,
      elementType: b.elementType,
      kind: b.kind,
      roomId: activeRoomId,
      x: b.x + 32,
      y: b.y + 32,
      width: b.width,
      height: b.height,
      rotation: b.rotation,
    })
    setSelectedKeys(new Set<SelectionKey>([`block:${id}`]))
  }

  const handleDropGuestOnTable = useCallback(
    async (guest: Guest, tableId: string) => {
      const tb = tables.find((t) => t.id === tableId)
      const m = tableMetrics.get(tableId)
      if (m && m.freeChairCount === 0 && guest.tableId !== tableId) {
        flashCanvasFeedback(`${tb?.name ?? 'Meja'} sudah penuh — pilih kursi merah atau tukar kursi`)
        return
      }
      await pushUndoSnapshot()
      await assignGuest(guest.id, tableId)
      setSelectedKeys(new Set<SelectionKey>([`table:${tableId}`]))
      flashCanvasFeedback(`${fullName(guest)} ditempatkan di ${tb?.name ?? 'meja'}`)
    },
    [tables, tableMetrics, pushUndoSnapshot, flashCanvasFeedback],
  )

  const handleDropGuestOnChair = useCallback(
    async (guest: Guest, chairId: string, fromChairId?: string, fromSlotIndex?: number) => {
      await pushUndoSnapshot()
      const res = fromChairId
        ? await moveSingleGuestSeat(guest.id, fromChairId, chairId, fromSlotIndex)
        : await moveOrSwapGuestChair(guest.id, chairId)
      if (res.status === 'occupied') {
        undoStackRef.current.past.pop()
        syncHistoryCounts()
        flashCanvasFeedback(`Kursi sudah ditempati oleh ${res.occupiedBy}`)
        return
      }
      if (res.status === 'placed_table') {
        const tb = tables.find((t) => t.id === res.tableId)
        setSelectedKeys(new Set<SelectionKey>([`table:${res.tableId}`]))
        flashCanvasFeedback(`${fullName(guest)} ditempatkan di kursi kosong ${tb?.name ?? 'meja'}`)
        return
      }
      const ch = chairs.find((c) => c.id === chairId)
      setSelectedKeys(new Set<SelectionKey>([`chair:${chairId}`]))
      if (res.status === 'swapped') {
        flashCanvasFeedback(`Kursi ${fullName(guest)} ditukar dengan ${res.swappedWith}`)
      } else if (res.status === 'reassigned_red') {
        flashCanvasFeedback(`Kursi merah ${ch?.label ?? ''} dialihkan ke ${fullName(guest)}`)
      } else {
        flashCanvasFeedback(`${fullName(guest)} ditempatkan di ${ch?.label ?? 'kursi'}`)
      }
    },
    [chairs, tables, pushUndoSnapshot, flashCanvasFeedback],
  )

  /**
   * Resolusi target drop tamu yang akurat & jujur terhadap kondisi kursi/meja di titik kursor/jari.
   * Bila menyeret 1 kursi dari rombongan (`fromChairId`), melepaskan di kursi lain memindahkan 1 kursi itu saja,
   * sedangkan melepaskan di permukaan meja memindahkan seluruh rombongan ke meja tersebut.
   */
  const resolveGuestDropTarget = useCallback(
    (clientX: number, clientY: number, guest: Guest, fromChairId?: string): DraggingGuestState['target'] => {
      const els = document.elementsFromPoint(clientX, clientY)
      const seatMeta = fromChairId ? partySeatMetaByChair.get(fromChairId) : undefined
      const singlePrefix =
        seatMeta && seatMeta.total > 1 ? `Kursi #${seatMeta.index} → ` : ''

      for (const el of els) {
        if ((el as HTMLElement).closest?.('aside')) return null

        const chairNode = (el as HTMLElement).closest?.('[data-chair-id]') as HTMLElement | null
        if (chairNode?.dataset.chairId) {
          const ch = chairs.find((c) => c.id === chairNode.dataset.chairId)
          if (!ch) continue
          if (fromChairId && ch.id === fromChairId) return null
          const ownerHint = ch.guestId ? guestById.get(ch.guestId)?.peopleInvited : undefined
          const chSlots = getChairSlots(ch, ownerHint)
          const freeCount = getChairFreeSlotCount(ch)
          if (freeCount > 0) {
            const capNote = chSlots.length >= 2 ? ` (${freeCount} kosong)` : ''
            return { kind: 'chair_place', chairId: ch.id, label: `${singlePrefix}${ch.label}${capNote}` }
          }
          const hasRedSlot = chSlots.some((s) => {
            if (!s.guestId || s.guestId === guest.id) return false
            const ow = guestById.get(s.guestId)
            return !ow || ow.attendanceStatus === 'tidak_hadir'
          })
          if (hasRedSlot) {
            return { kind: 'chair_red', chairId: ch.id, label: `${singlePrefix}Alihkan Kursi Merah ${ch.label}` }
          }
          const firstOtherSlot = chSlots.find((s) => s.guestId && s.guestId !== guest.id)
          const owner = firstOtherSlot?.guestId ? guestById.get(firstOtherSlot.guestId) : undefined
          if (!owner) {
            return { kind: 'blocked', chairId: ch.id, label: `${ch.label} sudah terisi (${guest.name})` }
          }
          if (guest.chairIds.length > 0 || fromChairId) {
            return { kind: 'chair_swap', chairId: ch.id, label: `${singlePrefix}Tukar dgn ${owner.name}` }
          }
          if (ch.tableId) {
            const tm = tableMetrics.get(ch.tableId)
            const tb = tables.find((t) => t.id === ch.tableId)
            if (tm && tm.freeChairCount > 0) {
              return {
                kind: 'table_place',
                tableId: ch.tableId,
                label: `${tb?.name ?? 'Meja'} (sisa ${tm.freeChairCount} kursi)`,
              }
            }
          }
          return { kind: 'blocked', chairId: ch.id, label: `${ch.label} terisi (${owner.name})` }
        }

        const tableNode = (el as HTMLElement).closest?.('[data-table-id]') as HTMLElement | null
        if (tableNode?.dataset.tableId) {
          const tid = tableNode.dataset.tableId
          const tb = tables.find((t) => t.id === tid)
          const tm = tableMetrics.get(tid)
          const free = tm?.freeChairCount ?? 0
          if (free > 0 || guest.tableId === tid) {
            const bundleNote = guest.peopleInvited > 1 ? `Rombongan (${guest.peopleInvited}) → ` : ''
            return {
              kind: 'table_place',
              tableId: tid,
              label: `${bundleNote}${tb?.name ?? 'Meja'} (${free} kosong)`,
            }
          }
          return { kind: 'blocked', tableId: tid, label: `${tb?.name ?? 'Meja'} sudah penuh` }
        }
      }
      return null
    },
    [chairs, tables, guestById, tableMetrics, partySeatMetaByChair],
  )

  const startGuestDrag = useCallback(
    (guest: Guest, startClientX: number, startClientY: number) => {
      setMovingGuest(null)
      setDraggingGuest({
        guest,
        clientX: startClientX,
        clientY: startClientY,
        target: resolveGuestDropTarget(startClientX, startClientY, guest),
      })
    },
    [resolveGuestDropTarget],
  )

  const startSeatDrag = useCallback(
    (guest: Guest, fromChairId: string, startClientX: number, startClientY: number, fromSlotIndex?: number) => {
      setMovingGuest(null)
      setDraggingGuest({
        guest,
        fromChairId,
        fromSlotIndex,
        clientX: startClientX,
        clientY: startClientY,
        target: resolveGuestDropTarget(startClientX, startClientY, guest, fromChairId),
      })
    },
    [resolveGuestDropTarget],
  )

  const draggingGuestActive = Boolean(draggingGuest)
  const draggingGuestRef = useRef(draggingGuest)
  draggingGuestRef.current = draggingGuest

  useEffect(() => {
    if (!draggingGuestActive) return
    const cur = draggingGuestRef.current
    if (!cur) return
    const activeGuest = cur.guest
    const activeFromChair = cur.fromChairId
    const activeFromSlot = cur.fromSlotIndex
    let lastTargetKey = dropTargetKey(cur.target)
    let rafId = 0
    let latestPos = { x: cur.clientX, y: cur.clientY }

    const applyGhostPos = () => {
      rafId = 0
      const gEl = ghostRef.current
      if (gEl) {
        gEl.style.transform = `translate3d(${latestPos.x + 14}px, ${latestPos.y - 22}px, 0)`
      }
      const nextTarget = resolveGuestDropTarget(latestPos.x, latestPos.y, activeGuest, activeFromChair)
      const nextKey = dropTargetKey(nextTarget)
      if (nextKey !== lastTargetKey) {
        lastTargetKey = nextKey
        setDraggingGuest({
          guest: activeGuest,
          fromChairId: activeFromChair,
          fromSlotIndex: activeFromSlot,
          clientX: latestPos.x,
          clientY: latestPos.y,
          target: nextTarget,
        })
      }
    }

    const onMove = (ev: PointerEvent) => {
      latestPos = { x: ev.clientX, y: ev.clientY }
      if (!rafId) rafId = requestAnimationFrame(applyGhostPos)
    }

    const onUp = (ev: PointerEvent) => {
      if (rafId) {
        cancelAnimationFrame(rafId)
        rafId = 0
      }
      const target = resolveGuestDropTarget(ev.clientX, ev.clientY, activeGuest, activeFromChair)
      setDraggingGuest(null)
      if (!target || target.kind === 'blocked') {
        if (target?.kind === 'blocked') flashCanvasFeedback(target.label)
        return
      }
      if (target.kind === 'table_place') {
        void handleDropGuestOnTable(activeGuest, target.tableId)
      } else {
        void handleDropGuestOnChair(activeGuest, target.chairId, activeFromChair, activeFromSlot)
      }
    }

    const onCancel = () => {
      if (rafId) cancelAnimationFrame(rafId)
      setDraggingGuest(null)
    }

    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onCancel)
    return () => {
      if (rafId) cancelAnimationFrame(rafId)
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onCancel)
    }
  }, [draggingGuestActive, resolveGuestDropTarget, handleDropGuestOnTable, handleDropGuestOnChair, flashCanvasFeedback])

  /**
   * Ubah titik layar menjadi kunci pilihan objek teratas. Urutan mengikuti
   * lapisan visual: kursi (paling atas) → meja → blok fasilitas/area.
   * Dipakai karena kanvas memegang pointer capture, sehingga `click` pada
   * elemen tidak pernah terjadi.
   */
  const resolveTapTarget = (clientX: number, clientY: number): SelectionKey[] | null => {
    const el = document.elementFromPoint(clientX, clientY) as HTMLElement | null
    if (!el) return null
    const chairNode = el.closest('[data-chair-id]') as HTMLElement | null
    if (chairNode?.dataset.chairId) {
      const ch = chairs.find((c) => c.id === chairNode.dataset.chairId)
      if (ch) return ch.tableId ? [`table:${ch.tableId}`] : [`chair:${ch.id}`]
    }
    const tableNode = el.closest('[data-table-id]') as HTMLElement | null
    if (tableNode?.dataset.tableId) return [`table:${tableNode.dataset.tableId}`]
    const blockNode = el.closest('[data-block-id]') as HTMLElement | null
    if (blockNode?.dataset.blockId) return [`block:${blockNode.dataset.blockId}`]

    // Toleransi sentuh: kursi kecil (28px) sulit ditepuk di tangan gemetar di
    // ballroom. Bila jari mendarat di pita tipis antar kursi, ambil kursi atau
    // meja terdekat dalam radius 18px supaya tidak perlu ketukan ulang.
    const w = clientToWorld(clientX, clientY)
    const reach = 18 / zoom
    let best: { key: SelectionKey; d: number } | null = null
    for (const c of chairs) {
      const dx = Math.max(c.x - w.x, 0, w.x - (c.x + c.width))
      const dy = Math.max(c.y - w.y, 0, w.y - (c.y + c.height))
      const d = Math.hypot(dx, dy)
      if (d <= reach && (!best || d < best.d)) {
        best = { key: c.tableId ? `table:${c.tableId}` : `chair:${c.id}`, d }
      }
    }
    if (best) return [best.key]
    for (const t of tables) {
      const dx = Math.max(t.x - w.x, 0, w.x - (t.x + t.width))
      const dy = Math.max(t.y - w.y, 0, w.y - (t.y + t.height))
      const d = Math.hypot(dx, dy)
      if (d <= reach && (!best || d < best.d)) best = { key: `table:${t.id}`, d }
    }
    return best ? [best.key] : null
  }

  const handleChairClick = async (chair: Chair) => {
    if (movingGuest) {
      const scope = movingGuest
      setMovingGuest(null)
      if (scope.scope === 'single_seat') {
        await handleDropGuestOnChair(scope.guest, chair.id, scope.fromChairId)
      } else {
        await handleDropGuestOnChair(scope.guest, chair.id)
      }
      return
    }
    if (pantauMode) {
      setSelectedKeys(new Set<SelectionKey>([`chair:${chair.id}`]))
      return
    }

    if (chair.tableId) {
      setSelectedKeys(new Set<SelectionKey>([`table:${chair.tableId}`]))
    } else {
      setSelectedKeys(new Set<SelectionKey>([`chair:${chair.id}`]))
    }
  }

  const focusGuestOnCanvas = useCallback(
    (g: Guest) => {
      const cid = g.chairIds[0]
      const ch = cid ? allChairs.find((c) => c.id === cid) : undefined
      const tb = g.tableId ? allTables.find((t) => t.id === g.tableId) : undefined
      const targetRoom = ch?.roomId ?? tb?.roomId ?? firstRoomId
      if (targetRoom && targetRoom !== activeRoomId) {
        const targetFitKey = `${eventId ?? 'ev'}:${targetRoom}`
        fittedRoomKeyRef.current = targetFitKey
        setFittedRoomKey(targetFitKey)
        setSelectedRoomId(targetRoom)
      }
      const tx = ch ? ch.x + ch.width / 2 : tb ? tb.x + tb.width / 2 : null
      const ty = ch ? ch.y + ch.height / 2 : tb ? tb.y + tb.height / 2 : null
      if (ch) setSelectedKeys(new Set<SelectionKey>([`chair:${ch.id}`]))
      else if (tb) setSelectedKeys(new Set<SelectionKey>([`table:${tb.id}`]))
      if (tx !== null && ty !== null) focusWorldPoint(tx, ty, Math.max(cameraLiveRef.current.zoom, 1.05))
    },
    [allChairs, allTables, activeRoomId, firstRoomId, eventId, focusWorldPoint],
  )

  /**
   * Tamu yang rombongannya disorot tanpa hover.
   *
   * Rombongan mengikuti PERHATIAN, bukan rombongan pertama yang ditemukan:
   * 1. hover (desktop), 2. kursi/meja yang sedang diperiksa, 3. rombongan yang
   *    tamunya baru saja diubah di layar ini (mis. kursi terakhir yang disentuh),
   * 4. hasil pencarian yang sedang tersorot.
   * Dengan begitu usher dapat berpindah rombongan hanya dengan menyentuh kursi
   * tamu lain — tidak terkunci pada satu keluarga sepanjang sesi.
   */
  const selectedPartyGuestId = useMemo(() => {
    if (!showPartyRelations) return null
    const isParty = (gid: string | undefined | null): string | null => {
      if (!gid) return null
      const g = guestById.get(gid)
      return g && g.chairIds.length > 1 && g.attendanceStatus !== 'tidak_hadir' ? g.id : null
    }
    // 2a. kursi yang sedang diperiksa
    const fromChair = isParty(selectedChairGuest?.id)
    if (fromChair) return fromChair
    // 2b. tamu yang kursinya termasuk dalam hasil pencarian
    if (searchQuery.trim()) {
      for (const cid of matchingChairIds ?? []) {
        const ch = chairs.find((c) => c.id === cid)
        const hit = isParty(ch?.guestId ?? undefined)
        if (hit) return hit
      }
    }
    // 2c. tamu pertama yang menempati meja yang dipilih
    if (selectedTable) {
      for (const c of chairs) {
        if (c.tableId !== selectedTable.id) continue
        const hit = isParty(c.guestId ?? undefined)
        if (hit) return hit
      }
    }
    // 3. rombongan yang paling terakhir diperbarui di perangkat ini
    let latest: { id: string; at: string } | null = null
    for (const g of guests) {
      if (g.chairIds.length < 2 || g.attendanceStatus === 'tidak_hadir') continue
      const at = latestSeatedUpdateByGuest.get(g.id) ?? g.updatedAt
      if (!latest || at > latest.at) latest = { id: g.id, at }
    }
    // 4. tidak ada konteks: tetap tampilkan rombongan terbaru agar garis tidak hilang.
    return latest?.id ?? isParty(guests.find((g) => g.chairIds.length > 1)?.id)
  }, [showPartyRelations, guestById, selectedChairGuest?.id, searchQuery, matchingChairIds, chairs, selectedTable, guests, latestSeatedUpdateByGuest])

  // Rombongan aktif yang sedang disorot bersama-sama (HANYA bila sakelar Relasi Rombongan dinyalakan; default: mati)
  // Hover mengikuti kursor; tanpa hover, kursi yang sedang diperiksa tetap
  // disorot agar usher dapat melihat posisi seluruh kursi rombongannya.
  const activePartyGuestId = showPartyRelations ? (hoveredPartyGuestId ?? selectedPartyGuestId ?? null) : null
  const activePartyConnectorPoints = useMemo(() => {
    if (!pantauMode || !showPartyRelations || !activePartyGuestId) return []
    const g = guestById.get(activePartyGuestId)
    if (!g || g.chairIds.length < 2) return []
    const pts: { x: number; y: number }[] = []
    for (const cid of g.chairIds) {
      const rc = resolvedChairs.find((c) => c.chair.id === cid)
      if (rc) pts.push({ x: rc.x + rc.w / 2, y: rc.y + rc.h / 2 })
    }
    return pts.length >= 2 ? pts : []
  }, [pantauMode, showPartyRelations, activePartyGuestId, guestById, resolvedChairs])

  /**
   * Tandai tamu hadir langsung dari Denah. Catatan kedatangan dibuat atas nama
   * petugas yang sedang memegang tablet, dan jumlah orang mengikuti sisa
   * undangan tamu tersebut.
   */
  const tapGuard = useTapGuard()

  const onQuickCheckIn = useCallback(
    async (guestId: string, people: number) => {
      const guest = guestById.get(guestId)
      if (!guest) return { ok: false, message: 'Tamu tidak ditemukan.' }
      const arrived = stats.arrivedByGuest.get(guestId) ?? 0
      const remaining = Math.max(1, guest.peopleInvited - arrived)
      // Satu ketukan "Hadir" di Denah = satu catatan kedatangan, sekalipun
      // tombol tersentuh dua kali saat tablet dipegang sambil berdiri.
      const res = await tapGuard.once(`checkin:${guestId}`, () =>
        checkIn(
          { guests, arrivals },
          guestId,
          arrived > 0 ? remaining : Math.max(1, Math.min(people, guest.peopleInvited)),
        ),
      )
      return res ? { ok: res.ok, message: res.message } : { ok: false, message: '' }
    },
    [guestById, guests, arrivals, stats.arrivedByGuest, tapGuard],
  )

  /** Ubah status duduk tamu pada kursi terpilih, sekalian mengaktifkan pelacakan. */
  const onSetSeated = useCallback(
    (chairId: string, state: 'duduk' | 'sedang_pergi' | 'untracked') => {
      // Ketukan ganda pada segmen status yang sama diabaikan selama tulisan
      // pertama berjalan; staf tetap melihat perubahan seketika.
      void tapGuard.once(`seat:${chairId}:all`, async () => {
        if (state !== 'untracked' && !seatedTrackingEnabled && eventId) {
          void setSeatedTracking({ eventId, tenantId: '' }, true)
        }
        const res = await markChairSeated(chairId, state)
        if (!res.ok) flashCanvasFeedback(res.message)
      })
    },
    [seatedTrackingEnabled, eventId, flashCanvasFeedback, tapGuard],
  )

  // Referensi handler terbaru agar callback node stabil untuk React.memo saat drag 60fps.
  const nodeHandlersRef = useRef({
    startMoveNode,
    startRotateNode,
    startResizeNode,
    handleChairClick,
    handleDropGuestOnTable,
    movingGuest,
    pantauMode,
  })
  nodeHandlersRef.current = {
    startMoveNode,
    startRotateNode,
    startResizeNode,
    handleChairClick,
    handleDropGuestOnTable,
    movingGuest,
    pantauMode,
  }

  const handleBlockPointerDown = useCallback((id: string, e: React.PointerEvent<HTMLDivElement>) => {
    nodeHandlersRef.current.startMoveNode(`block:${id}`, e)
  }, [])
  const handleBlockResizeStart = useCallback(
    (id: string, dir: ResizeHandleDir, e: React.PointerEvent<HTMLDivElement>) => {
      nodeHandlersRef.current.startResizeNode(`block:${id}`, dir, e)
    },
    [],
  )
  const handleBlockRotateStart = useCallback((id: string, e: React.PointerEvent<HTMLDivElement>) => {
    nodeHandlersRef.current.startRotateNode(`block:${id}`, e)
  }, [])
  const handleBlockClick = useCallback((id: string, e: React.MouseEvent<HTMLDivElement>) => {
    e.stopPropagation()
    if (suppressClickRef.current || nodeHandlersRef.current.pantauMode) return
    if (!e.shiftKey) setSelectedKeys(new Set<SelectionKey>([`block:${id}`]))
  }, [])

  const handleTablePointerDown = useCallback((id: string, e: React.PointerEvent<HTMLDivElement>) => {
    nodeHandlersRef.current.startMoveNode(`table:${id}`, e)
  }, [])
  const handleTableResizeStart = useCallback(
    (id: string, dir: TableResizeDir, e: React.PointerEvent<HTMLDivElement>) => {
      nodeHandlersRef.current.startResizeNode(`table:${id}`, dir, e)
    },
    [],
  )
  const handleTableRotateStart = useCallback((id: string, e: React.PointerEvent<HTMLDivElement>) => {
    nodeHandlersRef.current.startRotateNode(`table:${id}`, e)
  }, [])
  const handleTableClick = useCallback((id: string, e: React.MouseEvent<HTMLDivElement>) => {
    e.stopPropagation()
    if (suppressClickRef.current) return
    const h = nodeHandlersRef.current
    if (h.movingGuest) {
      const scope = h.movingGuest
      setMovingGuest(null)
      void h.handleDropGuestOnTable(scope.guest, id)
      return
    }
    if (!e.shiftKey) setSelectedKeys(new Set<SelectionKey>([`table:${id}`]))
  }, [])

  const handleChairPointerDown = useCallback((id: string, e: React.PointerEvent<HTMLDivElement>) => {
    nodeHandlersRef.current.startMoveNode(`chair:${id}`, e)
  }, [])
  const handleChairRotateStart = useCallback((id: string, e: React.PointerEvent<HTMLDivElement>) => {
    nodeHandlersRef.current.startRotateNode(`chair:${id}`, e)
  }, [])
  const handleChairResizeStart = useCallback(
    (id: string, dir: 'w' | 'e' | 'se', e: React.PointerEvent<HTMLDivElement>) => {
      nodeHandlersRef.current.startResizeNode(`chair:${id}`, dir, e)
    },
    [],
  )
  const handleChairClickNode = useCallback((chair: Chair, e: React.MouseEvent<HTMLDivElement>) => {
    e.stopPropagation()
    if (suppressClickRef.current) return
    const isSofaChair = chair.kind === 'sofa' || (chair.seatCount ?? 1) >= 2
    if (!isSofaChair) setSelectedChairSlotIdx(null)
    void nodeHandlersRef.current.handleChairClick(chair)
  }, [])
  const handleChairSelectIndividual = useCallback((id: string) => {
    setSelectedChairSlotIdx(null)
    setSelectedKeys(new Set<SelectionKey>([`chair:${id}`]))
  }, [])

  // Pra-hitung slotVisuals kursi panjang dalam useMemo agar referensi array stabil untuk React.memo(FloorChairNode).
  const slotVisualsByChairId = useMemo(() => {
    const map = new Map<string, ChairSlotVisual[]>()
    if (!pantauMode) return map
    for (const chair of chairs) {
      const isSofaChair = chair.kind === 'sofa' || (chair.seatCount ?? 1) >= 2
      if (!isSofaChair) continue
      const owner = chair.guestId ? guestById.get(chair.guestId) : undefined
      const rawSlots = getChairSlots(chair, owner?.peopleInvited)
      map.set(
        chair.id,
        rawSlots.map((sl, idx) => {
          const sg = sl.guestId ? guestById.get(sl.guestId) : undefined
          const vs: ChairVisualState = sg ? (slotStateMap.get(`${chair.id}:${idx}`) ?? 'assigned') : 'empty'
          const sgMeta = sg ? sg.chairIds.filter((cid) => allChairsById.has(cid)) : []
          return {
            slotIndex: idx,
            visualState: vs,
            guest: sg,
            groupSwatch:
              showPartyRelations && sg && sgMeta.length > 1 && vs !== 'absent_red'
                ? partyGroupColor(sg.id)
                : null,
            partySeatIndex: sgMeta.length > 1 ? sgMeta.indexOf(chair.id) + 1 : undefined,
            partySeatTotal: sgMeta.length > 1 ? sgMeta.length : undefined,
          }
        }),
      )
    }
    return map
  }, [pantauMode, chairs, guestById, slotStateMap, showPartyRelations, allChairsById])

  keyStateRef.current = {
    pantauMode,
    canEditLayout,
    selectedCount: selectedKeys.size,
    selectionLocked,
    canvasLocked,
    movingGuest,
    searchOpen,
    focusFilter,
    handleRedo,
    handleUndo,
    handleToggleLockSelected,
    handleFlipSelected,
    handleToggleOrientation90,
    handleDeleteSelected,
    fitToScreen,
  }

  const cameraReady = isEmptyDenah || fittedRoomKey === roomFitKey
  const modeTabPending = isLoadingSnapshot && userModeOverride === null && canEditLayout

  const printScale = Math.min(1, 960 / Math.max(1, roomBounds.width), 620 / Math.max(1, roomBounds.height))
  const printVars = {
    '--print-tx': `${-roomBounds.minX * printScale}px`,
    '--print-ty': `${-roomBounds.minY * printScale}px`,
    '--print-scale': String(printScale),
  } as React.CSSProperties

  return (
    <div className="print-unlock flex h-full min-h-0 flex-col gap-2">
      {/* Tajuk khusus cetak (@media print) */}
      <div className="print-only border-b-2 border-ink pb-3">
        <div className="flex items-baseline justify-between gap-4">
          <div>
            <h1 className="font-display text-2xl font-bold text-ink">{wedding?.name ?? 'Acara'}</h1>
            <p className="text-sm text-mute">{wedding?.date ? formatDate(wedding.date) : ''}</p>
          </div>
          <p className="text-right text-xs font-semibold tabular-nums text-ink">
            Denah Ruangan · Dicetak {new Date().toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' })}
          </p>
        </div>
        <div className="mt-2 flex flex-wrap items-center justify-between gap-3">
          <p className="text-xs font-semibold tabular-nums text-ink">
            Meja: {tables.length} · Kursi: {occupiedSeatUnits} / {totalSeatUnits}
          </p>
          <SeatLegend mode={boardMode} seatedTrackingEnabled={seatedTrackingEnabled} />
        </div>
      </div>

      {/* BILAH MODE DENAH — potret: satu tombol alih mode yang lega agar tidak berdesakan dengan filter;
          lanskap: dua tab penuh Atur Denah / Pantau Acara. */}
      <div className="no-print flex shrink-0 flex-nowrap items-center justify-between gap-2 md:landscape:flex-wrap lg:flex-wrap">
        {/* Potret: tombol tunggal alih mode */}
        <div className="flex shrink-0 items-center md:landscape:hidden lg:hidden">
          {canEditLayout ? (
            <button
              type="button"
              onClick={() => {
                if (denahMode === 'pantau') {
                  setUserModeOverride('atur')
                  setMovingGuest(null)
                } else {
                  setUserModeOverride('pantau')
                  setSelectedKeys((prev) =>
                    prev.size > 1 || [...prev].some((k) => k.startsWith('block:')) ? new Set() : prev,
                  )
                }
              }}
              aria-label={
                denahMode === 'pantau'
                  ? 'Mode Pantau Acara — ketuk untuk pindah ke Atur Denah'
                  : 'Mode Atur Denah — ketuk untuk pindah ke Pantau Acara'
              }
              title={
                denahMode === 'pantau'
                  ? 'Sedang di Pantau Acara — ketuk untuk pindah ke Atur Denah'
                  : 'Sedang di Atur Denah — ketuk untuk pindah ke Pantau Acara'
              }
              className={`inline-flex h-11 shrink-0 items-center gap-2 whitespace-nowrap rounded-xl px-3.5 text-xs font-bold shadow-soft transition-[transform,background-color,border-color,color] duration-[120ms] active:scale-[0.97] ${
                modeTabPending
                  ? 'border border-line bg-surface text-mute'
                  : denahMode === 'pantau'
                    ? 'bg-primary-text text-white'
                    : 'border border-line bg-surface text-ink hover:bg-subtle'
              }`}
            >
              {denahMode === 'pantau' ? (
                <>
                  <Radio size={15} className="shrink-0" aria-hidden />
                  <span>Pantau</span>
                </>
              ) : (
                <>
                  <PencilRuler size={15} className="shrink-0" aria-hidden />
                  <span>Atur Denah</span>
                  {arrivedUnseatedGuestsCount > 0 && (
                    <span className="rounded-full bg-warn-bg px-1.5 py-0.5 text-[10px] font-extrabold leading-none tabular-nums text-warn-text">
                      {arrivedUnseatedGuestsCount}
                    </span>
                  )}
                </>
              )}
              <ArrowLeftRight
                size={13}
                className={denahMode === 'pantau' ? 'shrink-0 opacity-75' : 'shrink-0 text-mute'}
                aria-hidden
              />
            </button>
          ) : (
            <span
              className="inline-flex h-11 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl bg-primary-text px-3.5 text-xs font-bold text-white shadow-soft"
              title="Tata letak dijaga Usher Utama. Anda tetap dapat menempatkan dan memindahkan tamu di Pantau Acara."
            >
              <Radio size={15} aria-hidden />
              <span>Pantau</span>
            </span>
          )}
        </div>

        {/* Lanskap / lebar: bilah dua tab penuh */}
        <div
          className="hidden flex-1 items-stretch gap-1 rounded-2xl bg-subtle p-1 md:landscape:flex lg:flex"
          role="tablist"
          aria-label="Mode denah"
        >
          {canEditLayout ? (
            <button
              type="button"
              role="tab"
              aria-selected={!modeTabPending && denahMode === 'atur'}
              onClick={() => {
                setUserModeOverride('atur')
                setMovingGuest(null)
              }}
              className={`flex min-h-[48px] flex-1 items-center justify-center gap-2 rounded-xl px-2.5 text-sm font-bold transition-[transform,background-color,color,box-shadow] duration-[120ms] active:scale-[0.99] sm:px-4 ${
                !modeTabPending && denahMode === 'atur'
                  ? 'bg-surface text-ink shadow-soft'
                  : 'text-mute hover:bg-surface/50 hover:text-ink'
              }`}
            >
              <PencilRuler size={17} aria-hidden />
              Atur Denah
              <span className="hidden text-[11px] font-semibold text-mute lg:inline">ubah tata letak</span>
            </button>
          ) : (
            <span
              className="flex min-h-[48px] flex-1 cursor-not-allowed items-center justify-center gap-2 rounded-xl px-2.5 text-sm font-bold text-mute/70 sm:px-4"
              title="Tata letak dijaga Usher Utama. Anda tetap dapat menempatkan dan memindahkan tamu di Pantau Acara."
            >
              <Lock size={15} aria-hidden />
              Atur Denah
              <span className="hidden text-[11px] font-semibold lg:inline">Usher Utama</span>
            </span>
          )}
          <button
            type="button"
            role="tab"
            aria-selected={!modeTabPending && denahMode === 'pantau'}
            onClick={() => {
              setUserModeOverride('pantau')
              setSelectedKeys((prev) =>
                prev.size > 1 || [...prev].some((k) => k.startsWith('block:')) ? new Set() : prev,
              )
            }}
            className={`flex min-h-[48px] flex-1 items-center justify-center gap-2 rounded-xl px-2.5 text-sm font-bold transition-[transform,background-color,color,box-shadow] duration-[120ms] active:scale-[0.99] sm:px-4 ${
              !modeTabPending && denahMode === 'pantau'
                ? 'bg-primary-text text-white shadow-soft'
                : 'text-mute hover:bg-surface/50 hover:text-ink'
            }`}
          >
            <Radio size={17} aria-hidden />
            Pantau Acara
            {arrivedUnseatedGuestsCount > 0 && (
              <span className="rounded-full bg-warn-bg px-2 py-0.5 text-[11px] font-extrabold tabular-nums text-warn-text">
                {arrivedUnseatedGuestsCount}
              </span>
            )}
            <span className="hidden text-[11px] font-semibold opacity-70 lg:inline">duduk dan kursi</span>
          </button>
        </div>

        {/* Pencarian & sorotan hanya hidup di Pantau Acara: alat lantai, bukan alat gambar. */}
        {pantauMode && !isEmptyDenah && !isLoadingSnapshot && (
          <div className="ml-auto flex min-w-0 shrink items-center gap-1.5 overflow-x-auto [overscroll-behavior-x:contain] [scrollbar-width:none] md:landscape:shrink-0 md:landscape:overflow-visible lg:shrink-0 lg:overflow-visible [&::-webkit-scrollbar]:hidden">
            <button
              type="button"
              onClick={() => setSearchOpen((v) => !v)}
              aria-pressed={searchOpen}
              aria-label="Cari tamu atau meja di denah"
              title="Cari tamu atau meja (F)"
              className={`flex h-11 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl border px-3 text-xs font-bold shadow-soft transition-[transform,background-color,border-color,color] duration-[120ms] active:scale-[0.97] ${
                searchOpen
                  ? 'border-primary-solid bg-primary-bg text-primary-text'
                  : 'border-line bg-surface text-ink hover:bg-subtle'
              }`}
            >
              <Search size={15} aria-hidden />
              <span className="hidden sm:inline">Cari</span>
            </button>
            <button
              type="button"
              onClick={() => setFocusFilter((v) => (v === 'arrived' ? 'none' : 'arrived'))}
              aria-pressed={focusFilter === 'arrived'}
              title="Sorot tamu yang sudah hadir tetapi belum duduk"
              className={`flex h-11 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl border px-3 text-xs font-bold shadow-soft transition-[transform,background-color,border-color,color] duration-[120ms] active:scale-[0.97] ${
                focusFilter === 'arrived'
                  ? 'border-warn-text/50 bg-warn-bg text-warn-text'
                  : 'border-line bg-surface text-ink hover:bg-subtle'
              }`}
            >
              <ClockIcon size={15} aria-hidden />
              <span className="hidden sm:inline">Belum duduk</span>
              {arrivedUnseatedGuestsCount > 0 && (
                <span className="rounded-full bg-warn-bg px-1.5 py-0.5 text-[10px] font-extrabold tabular-nums text-warn-text">
                  {arrivedUnseatedGuestsCount}
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={() => setFocusFilter((v) => (v === 'empty' ? 'none' : 'empty'))}
              aria-pressed={focusFilter === 'empty'}
              title="Sorot semua kursi kosong"
              className={`flex h-11 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl border px-3 text-xs font-bold shadow-soft transition-[transform,background-color,border-color,color] duration-[120ms] active:scale-[0.97] ${
                focusFilter === 'empty'
                  ? 'border-primary-solid bg-primary-bg text-primary-text'
                  : 'border-line bg-surface text-ink hover:bg-subtle'
              }`}
            >
              <Armchair size={15} aria-hidden />
              <span className="hidden sm:inline">Kursi kosong</span>
            </button>
            <button
              type="button"
              onClick={() => setShowPartyRelations((v) => !v)}
              aria-pressed={showPartyRelations}
              title="Tampilkan garis dan nomor urut kursi milik tamu yang sama"
              className={`flex h-11 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl border px-3 text-xs font-bold shadow-soft transition-[transform,background-color,border-color,color] duration-[120ms] active:scale-[0.97] ${
                showPartyRelations
                  ? 'border-vip-text/60 bg-vip-bg text-vip-text'
                  : 'border-line bg-surface text-ink hover:bg-subtle'
              }`}
            >
              <Users size={15} strokeWidth={1.9} aria-hidden />
              <span className="hidden sm:inline">Rombongan</span>
            </button>
          </div>
        )}
      </div>

      {/* KANVAS DENAH ARSITEKTURAL */}
      <div
        ref={canvasRef}
        onPointerDown={handleCanvasPointerDown}
        onPointerMove={handleCanvasPointerMove}
        onPointerUp={handleCanvasPointerUp}
        onPointerCancel={handleCanvasPointerUp}
        style={{ ...printVars, backgroundColor: 'var(--floor-viewport-bg)' }}
        className={`floor-viewport relative min-h-0 flex-1 select-none overflow-hidden rounded-2xl border border-line [overscroll-behavior:contain] [touch-action:none] ${
          spaceDown || pantauMode || pointerTool === 'pan'
            ? 'cursor-grab active:cursor-grabbing'
            : canvasLocked
              ? 'cursor-crosshair'
              : 'cursor-default'
        }`}
      >
        {/* BARIS ATAS KANVAS: kiri (Lantai/Tamu/Alat), tengah (Cari/Status/Kunci), kanan (Zoom).
            Di potret / kanvas sempit (< 60rem), slot tengah turun ke baris kedua rata kanan
            agar tidak pernah menimpa panel kiri (FloorTopBar maupun laci Daftar Tamu). */}
        {((!isEmptyDenah && !isLoadingSnapshot) || searchOpen || movingGuest || canvasFeedback || canvasLocked) && (
          <div className="no-print pointer-events-none absolute inset-x-3 top-3 z-40 flex flex-wrap items-start justify-between gap-x-2 gap-y-2.5">
            {/* BATANG KIRI-ATAS: Lantai, Tamu (Pantau), dan Alat kanvas. */}
            {!isEmptyDenah && !isLoadingSnapshot && (
              <FloorTopBar
                pantauMode={pantauMode}
                canvasLocked={canvasLocked}
                onToggleCanvasLock={() => setCanvasLocked((v) => !v)}
                rooms={rooms}
                activeRoomId={activeRoomId}
                activeRoomName={activeRoom?.name ?? 'Lantai 1'}
                onSelectRoom={(rid) => {
                  setSelectedRoomId(rid)
                  setSelectedKeys(new Set())
                }}
                onAddRoom={async (name) => {
                  const id = await addFloorRoom(name || undefined)
                  setSelectedRoomId(id ?? '')
                  setSelectedKeys(new Set())
                }}
                onRenameRoom={async (rid, name) => {
                  await renameFloorRoom(rid, name)
                }}
                onDeleteRoom={async (rid) => {
                  const nextId = await deleteFloorRoom(rid)
                  setSelectedRoomId(nextId ?? '')
                  setSelectedKeys(new Set())
                }}
                guestPanelOpen={guestPanelOpen}
                onToggleGuestPanel={() => setGuestPanelOpen((v) => !v)}
                arrivedUnseatedCount={arrivedUnseatedGuestsCount}
                seatedTrackingEnabled={seatedTrackingEnabled}
                onToggleSeatedTracking={() => {
                  if (eventId) void setSeatedTracking({ eventId, tenantId: '' }, !seatedTrackingEnabled)
                }}
                onAutoArrange={
                  !pantauMode && tables.length > 1
                    ? async () => {
                        await pushUndoSnapshot()
                        await autoArrangeTables(activeRoomId)
                        requestAnimationFrame(() => fitToScreenRef.current(true))
                        flashCanvasFeedback('Meja dirapikan ke grid')
                      }
                    : undefined
                }
                onMarkAllSeated={
                  pantauMode
                    ? async () => {
                        if (!seatedTrackingEnabled && eventId) void setSeatedTracking({ eventId, tenantId: '' }, true)
                        await markAllArrivedGuestsSeated({ chairs: allChairs, guests, tables: allTables }, stats.arrivedByGuest)
                        flashCanvasFeedback('Semua tamu hadir ditandai sudah duduk')
                      }
                    : undefined
                }
                onPrint={() => window.print()}
              />
            )}

            {/* SLOT TENGAH: Pencarian spasial, status pindah kursi, dan penanda kanvas terkunci. */}
            {(searchOpen || movingGuest || canvasFeedback || canvasLocked) && (
              <div className="floor-top-center pointer-events-none flex flex-col gap-2">
                {/* Pencarian & sorotan spasial: ketik nama tamu → kamera terbang ke kursinya. */}
                {searchOpen && (
                  <div
                    data-floor-overlay
                    onPointerDown={(e) => e.stopPropagation()}
                    onWheel={(e) => e.stopPropagation()}
                    className={`floor-top-search pointer-events-auto overflow-hidden rounded-2xl border border-line bg-surface shadow-soft ${
                      guestPanelOpen ? 'floor-top-avoid-drawer' : ''
                    }`}
                    role="dialog"
                    aria-label="Cari tamu atau meja di denah"
                  >
                    <div className="flex items-center gap-2 px-3 py-2">
                      <Search size={15} className="shrink-0 text-mute" aria-hidden />
                      <input
                        type="search"
                        autoFocus
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Escape') {
                            e.stopPropagation()
                            setSearchQuery('')
                            setSearchOpen(false)
                          }
                          if (e.key === 'Enter') {
                            const first = searchHits[0]
                            if (first) {
                              e.preventDefault()
                              focusSearchHit(first)
                            }
                          }
                        }}
                        placeholder="Cari nama tamu, meja, atau kursi…"
                        className="h-8 min-w-0 flex-1 bg-transparent text-sm font-semibold text-ink outline-none [&::-webkit-search-cancel-button]:hidden"
                      />
                      {searchQuery && (
                        <span className="shrink-0 rounded-full bg-subtle px-2 py-0.5 text-[11px] font-extrabold tabular-nums text-mute">
                          {searchHits.length}
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setSearchQuery('')
                          setSearchOpen(false)
                        }}
                        aria-label="Tutup pencarian"
                        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-mute hover:bg-subtle hover:text-ink"
                      >
                        <X size={15} aria-hidden />
                      </button>
                    </div>
                    {searchQuery.trim() && (
                      <ul className="max-h-[min(16rem,50dvh)] overflow-y-auto border-t border-line py-1 [overscroll-behavior:contain]">
                        {searchHits.length === 0 && (
                          <li className="px-3.5 py-2.5 text-xs font-semibold text-mute">Tidak ada tamu atau meja yang cocok.</li>
                        )}
                        {searchHits.map((hit) => (
                          <li key={hit.key}>
                            <button
                              type="button"
                              onClick={() => focusSearchHit(hit)}
                              className="flex w-full items-center justify-between gap-2 px-3.5 py-2 text-left text-xs hover:bg-subtle"
                            >
                              <span className="min-w-0">
                                <span className="block truncate text-sm font-bold text-ink">{hit.label}</span>
                                <span className="block truncate text-[11px] font-semibold text-mute">{hit.sub}</span>
                              </span>
                              <ChevronRight size={14} className="shrink-0 text-mute" aria-hidden />
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}

                {/* Pita Mode Pindah Kursi / Status Aksi Kanvas Tenang */}
                {(movingGuest || canvasFeedback) && !searchOpen && (
                  <div
                    data-floor-overlay
                    onPointerDown={(e) => e.stopPropagation()}
                    className={`pointer-events-auto flex max-w-full items-center gap-2 rounded-2xl border border-primary-solid bg-surface px-4 py-2 text-xs font-bold text-ink shadow-soft ${
                      guestPanelOpen ? 'floor-top-avoid-drawer' : ''
                    }`}
                  >
                    {movingGuest ? (
                      <>
                        <span>
                          {movingGuest.scope === 'single_seat' ? (
                            <>
                              Pindah kursi <strong className="text-primary-text">{fullName(movingGuest.guest)} #{movingGuest.seatIndex}/{movingGuest.seatTotal}</strong> — ketuk kursi tujuan
                            </>
                          ) : (
                            <>
                              Pindah rombongan <strong className="text-primary-text">{fullName(movingGuest.guest)}</strong> — ketuk meja atau kursi tujuan
                            </>
                          )}
                        </span>
                        <button
                          type="button"
                          onClick={() => setMovingGuest(null)}
                          className="rounded-lg bg-subtle px-2 py-0.5 text-xs font-extrabold text-ink hover:bg-line"
                        >
                          Batal
                        </button>
                      </>
                    ) : (
                      <span className="text-primary-text">{canvasFeedback}</span>
                    )}
                  </div>
                )}

                {canvasLocked && (
                  <div
                    data-floor-overlay
                    onPointerDown={(e) => e.stopPropagation()}
                    className="pointer-events-auto flex items-center gap-2 whitespace-nowrap rounded-2xl border border-warn-text/45 bg-warn-bg px-3.5 py-2 text-xs font-bold text-warn-text shadow-soft"
                  >
                    <Lock size={14} aria-hidden /> Kanvas terkunci
                    <button
                      type="button"
                      onClick={() => setCanvasLocked(false)}
                      className="min-h-[32px] rounded-lg bg-warn-text px-2.5 text-xs font-bold text-white"
                    >
                      Buka kunci
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* PULAU KANAN ATAS: Zoom + Paskan Layar + Layar Penuh (ikon saja, solid). */}
            {!isEmptyDenah && !isLoadingSnapshot && (
              <div
                data-zoom-cluster
                onPointerDown={(e) => e.stopPropagation()}
                onWheel={(e) => e.stopPropagation()}
                className="floor-top-zoom pointer-events-auto ml-auto shrink-0"
              >
                <div className="floor-island flex items-center gap-0.5 rounded-2xl p-1">
                  <button
                    type="button"
                    onClick={() => stepZoom(-0.15)}
                    disabled={canvasLocked || zoom <= MIN_ZOOM}
                    aria-label="Perkecil denah"
                    title="Perkecil"
                    className="flex h-9 w-9 items-center justify-center rounded-xl text-ink transition-[transform,background-color] duration-[120ms] ease-out hover:bg-subtle active:scale-[0.97] disabled:opacity-35"
                  >
                    <ZoomOut size={16} strokeWidth={1.9} aria-hidden />
                  </button>
                  <button
                    ref={zoomReadoutRef}
                    type="button"
                    disabled={canvasLocked}
                    onClick={() => {
                      const el = canvasRef.current
                      if (!el) return
                      const rect = el.getBoundingClientRect()
                      zoomAroundPoint(1, rect.left + rect.width / 2, rect.top + rect.height / 2, true)
                    }}
                    title="Kembalikan pembesaran ke 100%"
                    aria-label="Kembalikan ke 100 persen"
                    className="h-9 min-w-[2.75rem] rounded-xl px-1.5 text-[11px] font-extrabold tabular-nums text-ink transition-[transform,background-color] duration-[120ms] ease-out hover:bg-subtle active:scale-[0.97] disabled:opacity-35"
                  >
                    {Math.round(zoom * 100)}%
                  </button>
                  <button
                    type="button"
                    onClick={() => stepZoom(0.15)}
                    disabled={canvasLocked || zoom >= MAX_ZOOM}
                    aria-label="Perbesar denah"
                    title="Perbesar"
                    className="flex h-9 w-9 items-center justify-center rounded-xl text-ink transition-[transform,background-color] duration-[120ms] ease-out hover:bg-subtle active:scale-[0.97] disabled:opacity-35"
                  >
                    <ZoomIn size={16} strokeWidth={1.9} aria-hidden />
                  </button>
                  <span className="mx-0.5 h-5 w-px bg-line" aria-hidden />
                  <button
                    type="button"
                    disabled={canvasLocked}
                    onClick={() => fitToScreen()}
                    title="Paskan seluruh ruangan ke layar (0)"
                    aria-label="Paskan seluruh ruangan ke layar"
                    className="flex h-9 w-9 items-center justify-center rounded-xl text-ink transition-[transform,background-color,color] duration-[120ms] ease-out hover:bg-subtle hover:text-primary-text active:scale-[0.97] disabled:opacity-35"
                  >
                    <Scan size={16} strokeWidth={1.9} aria-hidden />
                  </button>
                  <span className="mx-0.5 h-5 w-px bg-line" aria-hidden />
                  <button
                    type="button"
                    onClick={toggleFullScreen}
                    aria-pressed={isFullScreen}
                    title={isFullScreen ? 'Keluar layar penuh' : 'Layar penuh'}
                    aria-label={isFullScreen ? 'Keluar layar penuh' : 'Layar penuh'}
                    className={`flex h-9 w-9 items-center justify-center rounded-xl transition-[transform,background-color,color] duration-[120ms] ease-out active:scale-[0.97] ${
                      isFullScreen ? 'bg-primary-bg text-primary-text' : 'text-ink hover:bg-subtle'
                    }`}
                  >
                    {isFullScreen ? (
                      <Minimize2 size={16} strokeWidth={1.9} aria-hidden />
                    ) : (
                      <Maximize2 size={16} strokeWidth={1.9} aria-hidden />
                    )}
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Laci Tamu (khusus Pantau Acara): hanya dirender saat terbuka agar pindah tab instan. */}
        {pantauMode && !isEmptyDenah && !isLoadingSnapshot && guestPanelOpen && (
          <UnassignedGuestDrawer
            open
            allGuests={guests}
            chairs={allChairs}
            tables={allTables}
            rooms={rooms}
            activeRoomId={activeRoomId}
            onSelectRoom={(rid) => {
              setSelectedRoomId(rid)
              setSelectedKeys(new Set())
            }}
            arrivedByGuest={stats.arrivedByGuest}
            seatedTrackingEnabled={seatedTrackingEnabled}
            onClose={() => setGuestPanelOpen(false)}
            onStartGuestDrag={startGuestDrag}
            onStartTapPlaceGuest={(g) => {
              setMovingGuest((cur) => (cur?.guest.id === g.id ? null : { scope: 'bundle', guest: g }))
            }}
            activePlacingGuestId={movingGuest?.guest.id ?? null}
            onFocusGuestSeat={(g) => {
              focusGuestOnCanvas(g)
              setGuestPanelOpen(false)
            }}
            onEnableSeatedTracking={async () => {
              if (eventId) await setSeatedTracking({ eventId, tenantId: '' }, true)
            }}
          />
        )}

        {/* Dok melayang bawah hanya untuk Atur Denah — tidak muncul di Pantau Acara. */}
        {!pantauMode && canEditLayout && !isLoadingSnapshot && (
          <FloorDock
            canvasLocked={canvasLocked}
            freeRotate={freeRotateEnabled}
            onToggleFreeRotate={() => setFreeRotateEnabled((v) => !v)}
            pointerTool={pointerTool}
            onSelectTool={setPointerTool}
            onRunBulkAdd={handleRunBulkAdd}
            onAddBlockElement={handleAddBlockElement}
            onUndo={() => void handleUndo()}
            onRedo={() => void handleRedo()}
            canUndo={historyCounts.undo > 0}
            canRedo={historyCounts.redo > 0}
          />
        )}

        {/* Legenda warna kursi — pulau kiri bawah (solid, tanpa backdrop-blur). */}
        {!isEmptyDenah && !isLoadingSnapshot && (
          <div
            data-floor-overlay
            onPointerDown={(e) => e.stopPropagation()}
            onWheel={(e) => e.stopPropagation()}
            className={`no-print pointer-events-none absolute left-3 z-30 flex max-w-[min(100vw-1.5rem,18rem)] flex-col items-start gap-1.5 ${
              pantauMode ? 'bottom-3' : 'bottom-[4.25rem] md:bottom-3'
            }`}
          >
            {seatLegendOpen && (
              <div className="floor-island floor-pop-up pointer-events-auto flex w-full flex-col gap-1.5 rounded-2xl p-3 text-[11px] font-semibold text-ink">
                <span className="inline-flex items-center gap-2">
                  <span className="h-3.5 w-3.5 shrink-0 rounded border-[1.5px] border-[var(--floor-outline-soft)] bg-surface" /> Kosong
                </span>
                <span className="inline-flex items-center gap-2">
                  <span className="h-3.5 w-3.5 shrink-0 rounded border-[1.5px] border-[var(--floor-outline-strong)] bg-[var(--floor-chair-assigned-fill)]" /> Terisi, belum hadir
                </span>
                <span className="inline-flex items-center gap-2 font-bold text-warn-text">
                  <span className="h-3.5 w-3.5 shrink-0 rounded border-2 border-warn-text bg-warn-bg" />
                  Hadir, belum duduk
                </span>
                <span className="inline-flex items-center gap-2 font-bold text-primary-text">
                  <span className="h-3.5 w-3.5 shrink-0 rounded border border-primary-text bg-primary-solid" /> Sudah duduk
                </span>
                <span className="inline-flex items-center gap-2">
                  <span className="h-3.5 w-3.5 shrink-0 rounded border-2 border-dashed border-primary-text bg-primary-bg" /> Sedang pergi
                </span>
                <span className="inline-flex items-center gap-2 font-bold text-absent-text">
                  <span className="h-3.5 w-3.5 shrink-0 rounded border border-absent-text bg-absent-solid" /> Tidak hadir
                </span>
                <span className="inline-flex items-center gap-2">
                  <span className="h-3.5 w-3.5 shrink-0 rounded border border-vip-text bg-vip-bg" /> VIP
                </span>
              </div>
            )}
            <button
              type="button"
              aria-expanded={seatLegendOpen}
              aria-pressed={seatLegendOpen}
              onClick={() => setSeatLegendOpen((v) => !v)}
              title="Legenda warna kursi"
              className={`floor-island pointer-events-auto inline-flex h-10 items-center gap-1.5 rounded-2xl px-3 text-xs font-bold transition-[transform,background-color,color] duration-[120ms] ease-out active:scale-[0.97] ${
                seatLegendOpen ? '!bg-primary-bg !text-primary-text' : 'text-ink hover:bg-subtle'
              }`}
            >
              <Info size={15} strokeWidth={1.9} className="text-primary-text" aria-hidden />
              <span>Legenda</span>
            </button>
          </div>
        )}

        {/* BILAH KONTEKSTUAL OBJEK TERPILIH (hanya dirender saat ada objek terpilih) */}
        {selectedKeys.size > 0 && !isLoadingSnapshot && (
        <SelectionToolbar
          pantauMode={pantauMode}
          seatedTrackingEnabled={seatedTrackingEnabled}
          multiCount={selectedKeys.size}
          selectionLocked={selectionLocked}
          multiAttachCandidate={multiAttachCandidate}
          roomTables={tables}
          looseChairsInRoom={looseChairsInRoom}
          selectedTable={selectedTable}
          selectedTableChairs={selectedTable ? (tableMetrics.get(selectedTable.id)?.chairs ?? []) : []}
          selectedChair={selectedChair}
          selectedChairGuest={selectedChairGuest}
          selectedChairSlotIdx={selectedChairSlotIdx}
          onSelectChairSlot={setSelectedChairSlotIdx}
          allChairsById={allChairsById}
          allGuests={guests}
          arrivedByGuest={stats.arrivedByGuest}
          latestRequestByGuest={latestRequestByGuest}
          selectedBlock={selectedBlock}
          onToggleLockSelected={() => void handleToggleLockSelected()}
          onAlignSelected={(act) => void handleAlignSelected(act)}
          onAttachMultiToTable={async (tid, cids) => {
            await pushUndoSnapshot()
            await attachChairsToTable(cids, tid, true)
            setSelectedKeys(new Set<SelectionKey>([`table:${tid}`]))
            flashCanvasFeedback(`${cids.length} kursi dipasang & ukuran meja disesuaikan`)
          }}
          onSelectChair={(cid) => {
            const ch = allChairsById.get(cid)
            if (ch?.roomId && ch.roomId !== activeRoomId) setSelectedRoomId(ch.roomId)
            setSelectedChairSlotIdx(null)
            setSelectedKeys(new Set<SelectionKey>([`chair:${cid}`]))
          }}
          onSelectParentTable={(tid) => setSelectedKeys(new Set<SelectionKey>([`table:${tid}`]))}
          onStartMoveGuestMode={(mode) => setMovingGuest(mode)}
          onStartSeatDrag={startSeatDrag}
          onPushUndo={() => pushUndoSnapshot()}
          onEnableSeatedTracking={async () => {
            if (eventId) await setSeatedTracking({ eventId, tenantId: '' }, true)
          }}
          onQuickCheckIn={onQuickCheckIn}
          onSetSeated={onSetSeated}
          onRenameTable={async (tb, nextName) => {
            if (!nextName.trim()) return
            await saveTable({ name: nextName, capacity: tb.capacity }, tb.id)
          }}
          onChangeTableShape={async (tb, shape: TableShape) => {
            await pushUndoSnapshot()
            await updateTableShape(tb.id, shape)
          }}
          onChangeSofaSeats={async (ch, count) => {
            await pushUndoSnapshot()
            await updateChairSeatCount(ch.id, count)
          }}
          onToggleOrientation90={() => void handleToggleOrientation90()}
          onFlipHorizontal={() => void handleFlipSelected('horizontal')}
          onFlipVertical={() => void handleFlipSelected('vertical')}
          onDuplicateTable={(tb) => void handleDuplicateTable(tb)}
          onDeleteTable={async (tb) => {
            await pushUndoSnapshot()
            setSelectedKeys(new Set())
            await deleteTable(tb.id)
          }}
          onRenameBlock={(blk, label) => void updateFloorBlock(blk.id, { label })}
          onChangeBlockType={async (blk, elementType) => {
            await pushUndoSnapshot()
            await updateFloorBlock(blk.id, {
              elementType,
              kind: elementType === 'area' ? 'label' : blk.kind === 'label' ? 'custom' : blk.kind,
            })
          }}
          onChangeBlockKind={async (blk, kind) => {
            await pushUndoSnapshot()
            await updateFloorBlock(blk.id, { kind })
          }}
          onDuplicateBlock={(blk) => void handleDuplicateBlock(blk)}
          onDeleteBlock={async (blk) => {
            await pushUndoSnapshot()
            setSelectedKeys(new Set())
            await deleteFloorBlock(blk.id)
          }}
          onDeleteChair={async (ch) => {
            await pushUndoSnapshot()
            setSelectedKeys(new Set())
            await deleteChair(ch.id)
          }}
          onDeleteMulti={() => void handleDeleteSelected()}
          onClose={() => setSelectedKeys(new Set())}
        />
        )}

        {/* Kerangka muat tenang saat refresh sebelum potret acara tiba */}
        {isLoadingSnapshot && (
          <div
            aria-busy="true"
            aria-label="Memuat denah ruangan"
            className="no-print pointer-events-none absolute inset-0"
          >
            <div className="floor-island absolute left-3 top-3 flex h-11 items-center gap-2 rounded-2xl px-2.5">
              <span className="skeleton h-6 w-24 rounded-lg" />
              <span className="h-5 w-px bg-line" aria-hidden />
              <span className="skeleton h-6 w-7 rounded-lg" />
            </div>
            <div className="floor-island absolute right-3 top-3 flex h-11 items-center gap-1.5 rounded-2xl px-2">
              <span className="skeleton h-6 w-28 rounded-lg" />
              <span className="h-5 w-px bg-line" aria-hidden />
              <span className="skeleton h-6 w-7 rounded-lg" />
              <span className="skeleton h-6 w-7 rounded-lg" />
            </div>
            <div className="absolute inset-x-8 bottom-10 top-[4.5rem] flex items-center justify-center">
              <div
                style={{
                  backgroundColor: 'var(--floor-stage-bg)',
                  borderColor: 'var(--floor-stage-border)',
                }}
                className="flex h-full max-h-[34rem] w-full max-w-4xl flex-col justify-between rounded-3xl border-[1.5px] p-6"
              >
                <span className="skeleton h-3.5 w-20 rounded-full" />
                <div className="mx-auto grid w-full max-w-2xl grid-cols-3 place-items-center gap-8">
                  <span className="skeleton h-24 w-24 rounded-full" />
                  <span className="skeleton h-24 w-24 rounded-full" />
                  <span className="skeleton h-24 w-24 rounded-full" />
                  <span className="skeleton h-24 w-24 rounded-full" />
                  <span className="skeleton h-24 w-24 rounded-full" />
                  <span className="skeleton h-24 w-24 rounded-full" />
                </div>
                <span className="h-3.5" aria-hidden />
              </div>
            </div>
          </div>
        )}

        {/* KAMERA & ARTBOARD RUANGAN (direct GPU transform saat pan/pinch/wheel) */}
        {!isLoadingSnapshot && (
        <div
          ref={cameraRef}
          style={{
            transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom})`,
            transformOrigin: '0 0',
            transition: cameraAnim ? 'transform 220ms var(--ease-out)' : undefined,
            visibility: cameraReady ? 'visible' : 'hidden',
          }}
          className="floor-camera absolute left-0 top-0"
        >
          {!isEmptyDenah && (
            <div
              style={{
                left: roomBounds.minX,
                top: roomBounds.minY,
                width: roomBounds.width,
                height: roomBounds.height,
                backgroundColor: 'var(--floor-stage-bg)',
                borderColor: 'var(--floor-stage-border)',
                backgroundImage: pantauMode
                  ? 'radial-gradient(circle, var(--floor-grid-dot-subtle) 1px, transparent 1px)'
                  : 'radial-gradient(circle, var(--floor-grid-dot) 1.05px, transparent 1.05px)',
                backgroundSize: '20px 20px',
                boxShadow: 'var(--shadow-soft)',
              }}
              className="floor-stage pointer-events-none absolute rounded-3xl border-[1.5px]"
            >
              <span className="no-print absolute left-5 top-4 text-[11px] font-bold tracking-wide text-mute/65">
                {activeRoom?.name ?? 'Lantai 1'}
              </span>
            </div>
          )}

          {/* SATU Garis Seleksi Gabungan untuk setiap Unit Meja + Kursi */}
          {selectedTableUnitBounds.map((ub) => (
            <div
              key={`unit-outline-${ub.tableId}`}
              data-unit-outline={ub.tableId}
              style={{ left: ub.x, top: ub.y, width: ub.width, height: ub.height }}
              className="no-print pointer-events-none absolute z-[28] rounded-3xl border-2 border-primary-solid/80 bg-primary-bg/10"
            />
          ))}

          {/* Garis bantu snap (digerakkan langsung lewat DOM ref saat drag agar nol re-render React) */}
          <svg
            className="no-print pointer-events-none absolute left-0 top-0 z-50 overflow-visible"
            width={1}
            height={1}
            aria-hidden
          >
            <line ref={guideXRef} style={{ display: 'none' }} stroke="var(--accent-primary-solid)" />
            <line ref={guideYRef} style={{ display: 'none' }} stroke="var(--accent-primary-solid)" />
          </svg>

          {/* Kotak multi-pilih (marquee) — digerakkan langsung lewat DOM ref saat drag */}
          <div
            ref={marqueeRef}
            style={{ display: 'none', left: 0, top: 0 }}
            className="no-print pointer-events-none absolute z-50 rounded-lg border-2 border-primary-solid bg-primary-bg/25"
          />

          {/* Garis Penghubung Grup Rombongan Tamu (mis. menghubungkan kursi Bpk. Hendri 1 -> 2 -> 3 -> 4 saat di-hover/dipilih) */}
          {activePartyConnectorPoints.length >= 2 && activePartyGuestId && (
            <svg
              className="no-print pointer-events-none absolute left-0 top-0 z-[29] overflow-visible"
              width={1}
              height={1}
              aria-hidden
            >
              <polyline
                points={activePartyConnectorPoints.map((p) => `${p.x},${p.y}`).join(' ')}
                fill="none"
                stroke={partyGroupColor(activePartyGuestId)}
                strokeWidth={2.4 / zoom}
                strokeDasharray={`${6 / zoom} ${4 / zoom}`}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          )}

          {/* Fasilitas & Area */}
          {resolvedBlocks.map(({ block, x, y, w, h, rot }) => {
            const key: SelectionKey = `block:${block.id}`
            const isSel = selectedKeys.has(key)
            return (
              <FloorBlockNode
                key={block.id}
                block={block}
                x={x}
                y={y}
                width={w}
                height={h}
                rotation={rot}
                interactiveDrag={!pantauMode}
                showFreeRotate={freeRotateEnabled}
                selected={!pantauMode && isSel}
                singleSelected={!pantauMode && isSel && selectedKeys.size === 1}
                onPointerDown={handleBlockPointerDown}
                onResizeStart={handleBlockResizeStart}
                onRotateStart={handleBlockRotateStart}
                onClick={handleBlockClick}
              />
            )
          })}

          {/* Meja */}
          {resolvedTables.map(({ table, x, y, w, h, rot }) => {
            const key: SelectionKey = `table:${table.id}`
            const m = tableMetrics.get(table.id)
            const isMatched = matchingTableIds ? matchingTableIds.has(table.id) : false
            const focusMatch = focusHighlight ? focusHighlight.tables.has(table.id) : true
            const isDimmed = matchingTableIds ? !isMatched : focusHighlight ? !focusMatch : false
            const isSel = selectedKeys.has(key)

            let dropHighlight: TableDropHighlight = null
            if (attachHoverTableId === table.id) {
              dropHighlight = 'attach_chair'
            } else if (draggingGuest?.target?.kind === 'table_place' && draggingGuest.target.tableId === table.id) {
              dropHighlight = 'valid'
            } else if (draggingGuest?.target?.kind === 'blocked' && draggingGuest.target.tableId === table.id) {
              dropHighlight = 'full'
            }

            return (
              <FloorTableNode
                key={table.id}
                table={table}
                x={x}
                y={y}
                width={w}
                height={h}
                rotation={rot}
                blueprintMode={!pantauMode}
                occupiedSeats={m?.occupiedSeats ?? 0}
                totalSeats={m?.totalSeats ?? table.capacity}
                absentSeats={m?.absentSeats ?? 0}
                arrivedUnseatedCount={m?.arrivedUnseatedCount ?? 0}
                hasVip={m?.hasVip ?? false}
                interactiveDrag={!pantauMode}
                showFreeRotate={freeRotateEnabled}
                selected={isSel}
                singleSelected={!pantauMode && isSel && selectedKeys.size === 1}
                dimmed={isDimmed}
                highlighted={isMatched}
                dropHighlight={dropHighlight}
                onPointerDown={handleTablePointerDown}
                onResizeStart={handleTableResizeStart}
                onRotateStart={handleTableRotateStart}
                onClick={handleTableClick}
              />
            )
          })}

          {/* Kursi & Sofa */}
          {resolvedChairs.map(({ chair, x, y, w, h, rot }) => {
            const key: SelectionKey = `chair:${chair.id}`
            const owner = chair.guestId ? guestById.get(chair.guestId) : undefined
            const seatMeta = partySeatMetaByChair.get(chair.id)
            const slotVisuals = slotVisualsByChairId.get(chair.id)

            const visualState: ChairVisualState = !pantauMode
              ? 'blueprint'
              : owner
                ? (slotStateMap.get(`${chair.id}:0`) ?? 'assigned')
                : 'empty'

            const isMatched = matchingChairIds ? matchingChairIds.has(chair.id) : false
            const focusMatch = focusHighlight ? focusHighlight.chairs.has(chair.id) : true
            const isDimmed = matchingChairIds ? !isMatched : focusHighlight ? !focusMatch : false
            const individuallySelected = selectedKeys.has(key)
            const parentTableSelected = Boolean(chair.tableId && selectedKeys.has(`table:${chair.tableId}`))
            const partyGroupHighlighted = Boolean(
              pantauMode &&
                activePartyGuestId &&
                (chair.guestId === activePartyGuestId ||
                  chair.slots.some((s) => s.guestId === activePartyGuestId)) &&
                ((guestById.get(activePartyGuestId)?.chairIds.length ?? 0) > 1 ||
                  (seatMeta?.total ?? 0) > 1),
            )

            let chairDropHighlight: ChairDropHighlight = null
            const dt = draggingGuest?.target
            if (dt && 'chairId' in dt && dt.chairId === chair.id) {
              if (dt.kind === 'chair_place' || dt.kind === 'chair_red') chairDropHighlight = 'valid'
              else if (dt.kind === 'chair_swap') chairDropHighlight = 'swap'
              else if (dt.kind === 'blocked') chairDropHighlight = 'blocked'
            }

            return (
              <FloorChairNode
                key={chair.id}
                chair={chair}
                x={x}
                y={y}
                width={w}
                height={h}
                rotation={rot}
                visualState={visualState}
                guest={owner}
                slotVisuals={slotVisuals}
                activeSlotIndex={individuallySelected ? selectedChairSlotIdx : null}
                showPartyRelations={showPartyRelations}
                partySeatIndex={seatMeta?.index}
                partySeatTotal={seatMeta?.total}
                partyGroupHighlighted={partyGroupHighlighted}
                individuallySelected={individuallySelected}
                parentTableSelected={parentTableSelected}
                showFreeRotate={freeRotateEnabled}
                liveMode={pantauMode}
                dimmed={isDimmed}
                highlighted={isMatched}
                dropHighlight={chairDropHighlight}
                onPointerDown={handleChairPointerDown}
                onStartSeatDrag={startSeatDrag}
                onHoverPartyGuest={setHoveredPartyGuestId}
                onRotateStart={handleChairRotateStart}
                onResizeStart={handleChairResizeStart}
                onSlotClick={setSelectedChairSlotIdx}
                onClick={handleChairClickNode}
                onSelectIndividual={handleChairSelectIndividual}
              />
            )
          })}
        </div>
        )}

        {/* Denah kosong: satu arahan tenang, bukan kartu ramai. */}
        {isEmptyDenah && !isLoadingSnapshot && (
          <div className="no-print pointer-events-none absolute inset-0 flex items-center justify-center p-6">
            <div className="floor-island max-w-sm rounded-2xl px-5 py-4 text-center">
              <p className="text-base font-semibold text-ink">
                {pantauMode ? 'Denah belum diisi untuk ruangan ini' : 'Mulai dengan menambah meja atau kursi'}
              </p>
              <p className="mt-0.5 text-sm text-mute">
                {pantauMode
                  ? canEditLayout
                    ? 'Pindah ke Atur Denah untuk menyiapkan tata letak, atau tambah meja dari layar Meja.'
                    : 'Tata letak disiapkan Usher Utama. Anda dapat menempatkan tamu begitu meja tersedia — tambah undangan di layar Tamu.'
                  : 'Gunakan dok di bawah untuk menambah Meja, Kursi, atau Fasilitas.'}
              </p>
            </div>
          </div>
        )}
      </div>

      {/* Kartu Layang dengan Indikator Jujur saat menyeret tamu ke kursi / meja */}
      {draggingGuest && (
        <div
          ref={ghostRef}
          style={{
            transform: `translate3d(${draggingGuest.clientX + 14}px, ${draggingGuest.clientY - 22}px, 0)`,
            willChange: 'transform',
          }}
          className={`no-print floor-island pointer-events-none fixed left-0 top-0 z-[80] flex items-center gap-2 rounded-2xl border-2 px-3.5 py-2 ${
            draggingGuest.target?.kind === 'blocked'
              ? '!border-warn-text'
              : draggingGuest.target?.kind === 'chair_swap'
                ? '!border-vip-text'
                : '!border-primary-solid'
          }`}
        >
          <span className="text-sm font-bold text-ink">
            {draggingGuest.fromChairId && (partySeatMetaByChair.get(draggingGuest.fromChairId)?.total ?? 0) > 1
              ? `${shortGuestCallName(draggingGuest.guest)} #${partySeatMetaByChair.get(draggingGuest.fromChairId)!.index}/${partySeatMetaByChair.get(draggingGuest.fromChairId)!.total}`
              : fullName(draggingGuest.guest)}
          </span>
          <span className="rounded-full bg-primary-bg px-2 py-0.5 text-xs font-extrabold tabular-nums text-primary-text">
            {draggingGuest.fromChairId ? '1 kursi' : `${draggingGuest.guest.peopleInvited} org`}
          </span>
          <span
            className={`rounded-full px-2 py-0.5 text-xs font-bold ${
              !draggingGuest.target
                ? 'bg-subtle text-mute'
                : draggingGuest.target.kind === 'blocked'
                  ? 'bg-warn-bg text-warn-text'
                  : draggingGuest.target.kind === 'chair_swap'
                    ? 'bg-vip-bg text-vip-text'
                    : 'bg-primary-solid text-white'
            }`}
          >
            {draggingGuest.target ? draggingGuest.target.label : 'Arahkan ke kursi atau meja'}
          </span>
        </div>
      )}
    </div>
  )
}
