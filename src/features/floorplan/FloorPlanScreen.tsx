import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Armchair,
  Check,
  CheckCheck,
  ChevronRight,
  DoorOpen,
  Clock as ClockIcon,
  Info,
  Layers,
  Lock,
  Maximize2,
  Minimize2,
  MoreHorizontal,
  Pencil,
  PencilRuler,
  Plus,
  Printer,
  Radio,
  Redo2,
  Search,
  Trash2,
  Undo2,
  Unlock,
  Users,
  UserCheck,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react'
import {
  useArrivals,
  useChairs,
  useEvent,
  useEventSnapshot,
  useFloorBlocks,
  useGuests,
  useRooms,
  useTables,
  type BulkFloorAddSpec,
  type CanvasSnapshot,
  type Chair,
  type FloorBlock,
  type FloorBlockKind,
  type FloorElementType,
  type Guest,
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
  flipAngle,
  getChairFreeSlotCount,
  getChairSlots,
  normalizeAngle,
  rotateChildChairWithTable,
  snapToGrid,
  sofaDimensionsForSeats,
} from '../../data/geometry'
import { computeAlignDeltas, type AlignAction, type AlignBox } from '../../data/arrange'
import { BottomSheet } from '../../components/AppChrome'
import { useFullScreen } from '../../components/ui'
import { useCanEditLayout } from '../../lib/permissions'
import { useSession } from '../../lib/session'
import { beginLayoutGesture } from '../../data/realtime'
import { computeStats, formatDate, fullName, matchesQuery } from '../../lib/guests'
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
import ModularCreationDock from './ModularCreationDock'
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

/** Lebar popover kontekstual: cukup untuk dua kolom tombol, tidak menutupi peta. */
const POP_W = 344
const POP_GAP = 12

const MIN_ZOOM = 0.35
const MAX_ZOOM = 2.0
const MAX_HISTORY = 25
const clampZoom = (z: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.round(z * 100) / 100))
const snap8 = (v: number) => Math.round(v / 8) * 8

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
  const wedding = useEvent()
  const rooms = useRooms()
  const allTables = useTables()
  const allChairs = useChairs()
  const allBlocks = useFloorBlocks()
  const guests = useGuests()
  const arrivals = useArrivals()
  const { snapshot, eventId } = useEventSnapshot()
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

  const [newRoomNameDraft, setNewRoomNameDraft] = useState('')
  const [renamingRoomId, setRenamingRoomId] = useState<string | null>(null)
  const [roomNameDraft, setRoomNameDraft] = useState('')
  const [confirmDeleteRoomId, setConfirmDeleteRoomId] = useState<string | null>(null)

  // Filter objek sesuai Lantai / Ruangan aktif saat ini
  const tables = useMemo(
    () => allTables.filter((t) => t.roomId === activeRoomId),
    [allTables, activeRoomId],
  )
  const chairs = useMemo(
    () => allChairs.filter((c) => c.roomId === activeRoomId),
    [allChairs, activeRoomId],
  )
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

  const [pan, setPan] = useState({ x: 56, y: 48 })
  const [zoom, setZoom] = useState(1)
  const [canvasLocked, setCanvasLocked] = useState(false)
  const [pointerTool, setPointerTool] = useState<'select' | 'pan'>('select')
  const [selectedKeys, setSelectedKeys] = useState<Set<SelectionKey>>(() => new Set())
  const [marquee, setMarquee] = useState<{ x1: number; y1: number; x2: number; y2: number } | null>(null)

  const [searchOpen, setSearchOpen] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')
  const [sheetOpen, setSheetOpen] = useState<'tamu' | 'ruangan' | 'alat' | null>(null)
  const [legendOpen, setLegendOpen] = useState(false)
  const [freeRotateEnabled] = useState(false)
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
  const [guides, setGuides] = useState<SnapGuide[]>([])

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
  const didInitialFit = useRef(false)
  const suppressClickRef = useRef(false)
  const [viewport, setViewport] = useState({ w: 0, h: 0 })
  const [cameraAnim, setCameraAnim] = useState(false)
  const [spaceDown, setSpaceDown] = useState(false)
  const [focusFilter, setFocusFilter] = useState<'none' | 'empty' | 'arrived' | 'pergi'>('none')
  /** Penutup gestur Atur Denah: menahan gema Realtime sampai pointer terangkat. */
  const endGestureRef = useRef<(() => void) | null>(null)

  // Ukuran kanvas untuk menjepit popover kontekstual ke dalam layar.
  useEffect(() => {
    const el = canvasRef.current
    if (!el) return
    const measure = () => setViewport({ w: el.clientWidth, h: el.clientHeight })
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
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
        latest: Map<SelectionKey, LiveGeom>
        moved: boolean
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
  const guidesCountRef = useRef(0)
  const attachHoverRef = useRef<string | null>(null)

  useEffect(() => {
    return () => {
      if (moveRafRef.current) cancelAnimationFrame(moveRafRef.current)
    }
  }, [])

  const touchPointsRef = useRef<Map<number, { x: number; y: number }>>(new Map())
  const pinchRef = useRef<{ dist: number; midX: number; midY: number; zoom: number; panX: number; panY: number } | null>(null)

  const stats = useMemo(() => computeStats(guests, arrivals), [guests, arrivals])
  const guestById = useMemo(() => new Map(guests.map((g) => [g.id, g])), [guests])
  const latestRequestByGuest = useMemo(() => new Map<string, never>(), [])
  /** Waktu duduk terbaru per tamu — dipakai agar sorotan rombongan mengikuti perubahan terakhir. */
  const latestSeatedUpdateByGuest = useMemo(() => {
    const map = new Map<string, string>()
    for (const c of allChairs) {
      for (const s of c.slots) {
        if (!s.guestId || !s.seatedUpdatedAt) continue
        const prev = map.get(s.guestId)
        if (!prev || s.seatedUpdatedAt > prev) map.set(s.guestId, s.seatedUpdatedAt)
      }
    }
    return map
  }, [allChairs])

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
      setSelectedRoomId(targetRoom ?? '')
    }

    if (keyToSelect) {
      const isBlockTarget = keyToSelect.startsWith('block:')
      setUserModeOverride(isBlockTarget ? 'atur' : 'pantau')
      setSelectedKeys(new Set<SelectionKey>([keyToSelect]))
      if (targetX !== null && targetY !== null) {
        focusWorldPoint(targetX, targetY, Math.max(zoom, 1.05), { rightReserve: POP_W + POP_GAP * 2 })
      }
    } else if (seatFocusRequest.guestId) {
      setUserModeOverride('pantau')
      setSheetOpen('tamu')
    }
    onSeatFocusHandled?.()
  }, [seatFocusRequest, allBlocks, allChairs, allTables, activeRoomId, zoom, onSeatFocusHandled])

  const boardMode = pantauMode ? 'kehadiran' : 'rencana'

  const { tableMetrics, totalSeatUnits, occupiedSeatUnits, arrivedUnseatedGuestsCount, slotStateMap } = useMemo(() => {
    const chairsByTable = new Map<string, Chair[]>()
    let totalUnits = 0
    let occUnits = 0

    // Hitung status visual tiap dudukan secara bertahap (mendukung kedatangan bertahap & multi-tamu per sofa)
    const guestSlotOrder = new Map<string, { chairId: string; slotIndex: number; seatedState: Chair['seatedState'] }[]>()
    const sortedAllChairs = [...allChairs].sort((a, b) => a.label.localeCompare(b.label, 'id', { numeric: true }))
    for (const c of sortedAllChairs) {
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

    const byTableGuests = new Map<string, Guest[]>()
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
      if (g.tableId) {
        const l = byTableGuests.get(g.tableId) ?? []
        l.push(g)
        byTableGuests.set(g.tableId, l)
      }
    }

    const metrics = new Map<
      string,
      {
        guests: Guest[]
        chairs: Chair[]
        planned: number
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
      const tChairs = (chairsByTable.get(t.id) ?? []).slice().sort((a, b) =>
        a.label.localeCompare(b.label, 'id', { numeric: true }),
      )
      let planned = 0
      let arrived = 0
      let hasVip = false
      for (const g of mine) {
        const a = g.attendanceStatus === 'tidak_hadir' ? 0 : (stats.arrivedByGuest.get(g.id) ?? 0)
        planned += g.peopleInvited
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
        planned,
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

  const isEmptyDenah = tables.length === 0 && blocks.length === 0 && chairs.length === 0

  const roomBounds = useMemo(() => {
    if (isEmptyDenah) {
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
  }, [isEmptyDenah, tables, chairs, blocks])

  // Meja dengan kursi kosong terbanyak — target "kursi" satu ketukan untuk usher.
  const bestFitTableId = useMemo(() => {
    let bestId: string | null = null
    let bestFree = 0
    for (const t of tables) {
      const m = tableMetrics.get(t.id)
      const free = m?.freeChairCount ?? 0
      if (free > bestFree) {
        bestFree = free
        bestId = t.id
      }
    }
    return bestId
  }, [tables, tableMetrics])

  const hasRightPanel = selectedKeys.size > 0

  const fitToScreen = useCallback(() => {
    const el = canvasRef.current
    if (!el) return
    const leftOffset = 0
    const rightOffset = hasRightPanel ? POP_W + POP_GAP * 2 : 0
    const vw = el.clientWidth - leftOffset - rightOffset
    const vh = el.clientHeight
    const availW = Math.max(320, vw - 64)
    const availH = Math.max(240, vh - 120)
    const nextZoom = clampZoom(Math.min(1.1, availW / roomBounds.width, availH / roomBounds.height))
    const nextPanX = Math.round(leftOffset + (vw - roomBounds.width * nextZoom) / 2 - roomBounds.minX * nextZoom)
    const nextPanY = Math.round(32 + (vh - 100 - roomBounds.height * nextZoom) / 2 - roomBounds.minY * nextZoom)
    setCameraAnim(true)
    window.setTimeout(() => setCameraAnim(false), 280)
    setZoom(nextZoom)
    setPan({ x: nextPanX, y: nextPanY })
  }, [roomBounds, hasRightPanel])

  useEffect(() => {
    if (didInitialFit.current) return
    if (!isEmptyDenah) {
      didInitialFit.current = true
      requestAnimationFrame(() => fitToScreen())
    }
  }, [isEmptyDenah, fitToScreen])

  // Pintasan papan ketik
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null
      const tag = target?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable) return

      // Spasi = tahan untuk menggeser peta (seperti Figma). Lepas di keyup.
      if (e.code === 'Space' && !e.repeat && !pantauMode && canEditLayout) {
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
        if (!canEditLayout || pantauMode) return
        if (e.shiftKey) void handleRedo()
        else void handleUndo()
        return
      }
      if ((e.ctrlKey || e.metaKey) && (e.key === 'y' || e.key === 'Y')) {
        e.preventDefault()
        if (canEditLayout && !pantauMode) void handleRedo()
        return
      }
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && (e.key === 'l' || e.key === 'L')) {
        e.preventDefault()
        if (!pantauMode && selectedKeys.size > 0) void handleToggleLockSelected()
        return
      }
      if (!e.ctrlKey && !e.metaKey && !pantauMode) {
        if (e.shiftKey && (e.key === 'h' || e.key === 'H')) {
          if (selectedKeys.size > 0) {
            e.preventDefault()
            void handleFlipSelected('horizontal')
          }
          return
        }
        if (e.shiftKey && (e.key === 'v' || e.key === 'V')) {
          if (selectedKeys.size > 0) {
            e.preventDefault()
            void handleFlipSelected('vertical')
          }
          return
        }
        if ((e.key === 'r' || e.key === 'R') && selectedKeys.size > 0 && !selectionLocked) {
          e.preventDefault()
          void handleToggleOrientation90()
          return
        }
        if (!e.shiftKey && (e.key === 'v' || e.key === 'V')) setPointerTool('select')
        else if (!e.shiftKey && (e.key === 'h' || e.key === 'H')) setPointerTool('pan')
      }
      if (e.key === 'Escape') {
        // Esc bertingkat: batalkan mode pindah, tutup pencarian, lalu bersihkan pilihan.
        if (movingGuest) setMovingGuest(null)
        else if (searchOpen) setSearchOpen(false)
        else if (focusFilter !== 'none') setFocusFilter('none')
        else setSelectedKeys(new Set())
      } else if (e.key === '0' && !canvasLocked) {
        fitToScreen()
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && selectedKeys.size > 0 && !pantauMode && canEditLayout) {
        e.preventDefault()
        void handleDeleteSelected()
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
  })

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
  const anchoredPopover = useMemo(() => {
    const el = canvasRef.current
    if (!el || !viewport.w || selectedKeys.size === 0) return null
    const single = selectedKeys.size === 1 ? [...selectedKeys][0] : null
    const margin = 8
    let left = viewport.w - POP_W - margin
    let top = margin
    let maxHeight = viewport.h - margin * 2
    let anchorBottom = viewport.h - 56

    if (single) {
      const [kind, id] = single.split(':')
      const rec =
        kind === 'table'
          ? resolvedTables.find((t) => t.table.id === id)
          : kind === 'chair'
            ? resolvedChairs.find((c) => c.chair.id === id)
            : resolvedBlocks.find((b) => b.block.id === id)
      if (rec) {
        const cx = (rec.x + rec.w / 2) * zoom + pan.x
        const cy = (rec.y + rec.h / 2) * zoom + pan.y
        const halfW = (rec.w / 2) * zoom
        const halfH = (rec.h / 2) * zoom
        const rightRoom = viewport.w - (cx + halfW) - POP_GAP
        const leftRoom = cx - halfW - POP_GAP
        if (rightRoom >= POP_W) left = cx + halfW + POP_GAP
        else if (leftRoom >= POP_W) left = cx - halfW - POP_GAP - POP_W
        anchorBottom = cy + halfH + 8
        const preferredTop = cy - Math.min(140, viewport.h * 0.12)
        top = Math.min(Math.max(margin, preferredTop), viewport.h - margin - 200)
        maxHeight = Math.max(220, viewport.h - top - margin)
      }
    }

    // Kanvas sempit (tablet potret): popover menyusut, bukan keluar layar.
    const width = Math.max(252, Math.min(POP_W, viewport.w - margin * 2))
    return {
      left: Math.round(Math.min(Math.max(margin, left), Math.max(margin, viewport.w - width - margin))),
      top: Math.round(top),
      width,
      maxHeight: Math.round(Math.min(maxHeight, viewport.h - margin * 2)),
      anchorBottom,
    }
  }, [selectedKeys, resolvedTables, resolvedChairs, resolvedBlocks, zoom, pan, viewport])

  const popoverPlacement = anchoredPopover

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
    if (hit.roomId && hit.roomId !== activeRoomId) setSelectedRoomId(hit.roomId)
    if (hit.select) setSelectedKeys(new Set<SelectionKey>([hit.select]))
    setSearchOpen(false)
    // Tunggu satu frame agar ruangan baru terpasang sebelum kamera bergerak.
    window.setTimeout(() => {
      focusWorldPoint(hit.world.x, hit.world.y, Math.max(zoom, 1.4), { rightReserve: POP_W + POP_GAP * 2 })
    }, 40)
  }

  const clientToWorld = (clientX: number, clientY: number) => {
    const rect = canvasRef.current?.getBoundingClientRect()
    return {
      x: (clientX - (rect?.left ?? 0) - pan.x) / zoom,
      y: (clientY - (rect?.top ?? 0) - pan.y) / zoom,
    }
  }

  const zoomAroundPoint = (nextZoomRaw: number, clientX: number, clientY: number) => {
    const el = canvasRef.current
    if (!el) return
    const rect = el.getBoundingClientRect()
    const px = clientX - rect.left
    const py = clientY - rect.top
    setZoom((prevZoom) => {
      const nextZoom = clampZoom(nextZoomRaw)
      const worldX = (px - pan.x) / prevZoom
      const worldY = (py - pan.y) / prevZoom
      setPan({
        x: Math.round(px - worldX * nextZoom),
        y: Math.round(py - worldY * nextZoom),
      })
      return nextZoom
    })
  }

  const stepZoom = (delta: number) => {
    const el = canvasRef.current
    if (!el) return
    const rect = el.getBoundingClientRect()
    zoomAroundPoint(zoom + delta, rect.left + rect.width / 2, rect.top + rect.height / 2)
  }

  /** Animasi kamera (Fit ke layar, fokus tamu) memakai transisi transform singkat. */
  const animateCamera = (fn: () => void) => {
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      fn()
      return
    }
    setCameraAnim(true)
    window.setTimeout(() => setCameraAnim(false), 280)
    fn()
  }

  /** Pusatkan kanvas ke satu titik dunia pada zoom tertentu, dengan animasi tenang. */
  const focusWorldPoint = useCallback(
    (wx: number, wy: number, nextZoom?: number, options?: { rightReserve?: number }) => {
      const el = canvasRef.current
      if (!el) return
      const z = clampZoom(nextZoom ?? Math.max(zoom, 1.1))
      const rightReserve = options?.rightReserve ?? 0
      const availW = Math.max(240, el.clientWidth - rightReserve)
      animateCamera(() => {
        setZoom(z)
        setPan({
          x: Math.round(availW / 2 - wx * z),
          y: Math.round(el.clientHeight / 2 - wy * z),
        })
      })
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [zoom],
  )

  const wheelFnRef = useRef<(e: WheelEvent) => void>(() => {})
  wheelFnRef.current = (e: WheelEvent) => {
    const target = e.target as Element | null
    if (target?.closest('aside, [data-floor-overlay]')) return
    e.preventDefault()
    // Shift+roda = geser horizontal, seperti aplikasi desain lain.
    if (e.shiftKey) {
      setPan((p) => ({ x: p.x - (e.deltaY || e.deltaX), y: p.y }))
      return
    }
    // Ctrl/Cmd (pinch trackpad) dan roda biasa sama-sama memperbesar di titik kursor.
    // Denah adalah peta, bukan dokumen: roda memperbesar lebih sering dipakai
    // daripada menggulir, dan staf memegang tablet tanpa tombol tengah.
    const step = e.ctrlKey || e.metaKey ? 1.09 : 1.06
    zoomAroundPoint(zoom * (e.deltaY < 0 ? step : 1 / step), e.clientX, e.clientY)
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

    const childChairs: { id: string; orig: LiveGeom }[] = []
    if (targetKey.startsWith('table:')) {
      const tid = targetKey.slice(6)
      for (const rc of resolvedChairs) {
        if (rc.chair.tableId === tid) {
          childChairs.push({
            id: rc.chair.id,
            orig: { x: rc.x, y: rc.y, width: rc.w, height: rc.h, rotation: rc.rot },
          })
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
      latest: new Map([[targetKey, orig]]),
      moved: false,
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
        interactionRef.current = null
        setMarquee(null)
        setGuides([])
        const pts = [...touchPointsRef.current.values()]
        const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y)
        const midX = (pts[0].x + pts[1].x) / 2
        const midY = (pts[0].y + pts[1].y) / 2
        pinchRef.current = { dist: Math.max(20, dist), midX, midY, zoom, panX: pan.x, panY: pan.y }
        e.currentTarget.setPointerCapture(e.pointerId)
        return
      }
    }

    if (e.button !== 0 && e.button !== 1 && e.pointerType === 'mouse') return
    if (interactionRef.current) return

    e.currentTarget.setPointerCapture(e.pointerId)

    // Di Atur Denah: bila kanvas dikunci, alat kursor = 'select', atau Shift
    // ditekan -> tarik persegi multi-select. Di Pantau Acara tidak pernah.
    const shouldMarquee =
      canEditLayout && !pantauMode && e.button === 0 && (canvasLocked || pointerTool === 'select' || e.shiftKey)

    if (shouldMarquee) {
      const w = clientToWorld(e.clientX, e.clientY)
      interactionRef.current = {
        kind: 'marquee',
        pointerId: e.pointerId,
        startWorldX: w.x,
        startWorldY: w.y,
        additive: e.shiftKey,
      }
      setMarquee({ x1: w.x, y1: w.y, x2: w.x, y2: w.y })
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
      origPanX: pan.x,
      origPanY: pan.y,
      moved: false,
    }
  }

  const applyPointerMove = (e: { pointerId: number; clientX: number; clientY: number; shiftKey: boolean }) => {
    const sess = interactionRef.current
    if (!sess || e.pointerId !== sess.pointerId) return

    if (sess.kind === 'pan') {
      const dx = e.clientX - sess.startClientX
      const dy = e.clientY - sess.startClientY
      if (!sess.moved && Math.hypot(dx, dy) < 4) return
      sess.moved = true
      setPan({ x: Math.round(sess.origPanX + dx), y: Math.round(sess.origPanY + dy) })
      return
    }

    if (sess.kind === 'marquee') {
      const w = clientToWorld(e.clientX, e.clientY)
      setMarquee({ x1: sess.startWorldX, y1: sess.startWorldY, x2: w.x, y2: w.y })
      return
    }

    if (sess.kind === 'move') {
      if (!sess.moved && Math.hypot(e.clientX - sess.startClientX, e.clientY - sess.startClientY) < 5) return
      sess.moved = true

      const rawDx = (e.clientX - sess.startClientX) / zoom
      const rawDy = (e.clientY - sess.startClientY) / zoom
      const snappedLead = computeSmartSnap(
        sess.leadOrig.x + rawDx,
        sess.leadOrig.y + rawDy,
        sess.leadOrig.width,
        sess.leadOrig.height,
        sess.others,
      )
      const appliedDx = snappedLead.x - sess.leadOrig.x
      const appliedDy = snappedLead.y - sess.leadOrig.y
      if (snappedLead.guides.length > 0 || guidesCountRef.current > 0) {
        guidesCountRef.current = snappedLead.guides.length
        setGuides(snappedLead.guides)
      }

      const patchObj: Record<string, LiveGeom> = {}
      sess.latest.clear()
      for (const [k, orig] of sess.items.entries()) {
        const next: LiveGeom = {
          ...orig,
          x: Math.round((orig.x + appliedDx) * 10) / 10,
          y: Math.round((orig.y + appliedDy) * 10) / 10,
        }
        sess.latest.set(k, next)
        patchObj[k] = next
      }
      setLiveOverrides((prev) => ({ ...prev, ...patchObj }))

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
      sess.moved = true
      const pt = clientToWorld(e.clientX, e.clientY)
      const curAngle = (Math.atan2(pt.y - sess.centerY, pt.x - sess.centerX) * 180) / Math.PI
      const rawTarget = sess.origGeom.rotation + (curAngle - sess.startPointerAngle)
      const snappedDeg = snapAngleWith90(rawTarget, e.shiftKey)
      const deltaDeg = snappedDeg - sess.origGeom.rotation

      const patchObj: Record<string, LiveGeom> = {}
      sess.latest.clear()
      const nextMain: LiveGeom = { ...sess.origGeom, rotation: snappedDeg }
      sess.latest.set(sess.targetKey, nextMain)
      patchObj[sess.targetKey] = nextMain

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
        patchObj[ck] = cGeom
      }
      setLiveOverrides((prev) => ({ ...prev, ...patchObj }))
      return
    }

    if (sess.kind === 'resize') {
      sess.moved = true
      const dx = (e.clientX - sess.startClientX) / zoom
      const dy = (e.clientY - sess.startClientY) / zoom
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
        setZoom(nextZoom)
        setPan({
          x: Math.round(midX - rect.left - worldX * nextZoom),
          y: Math.round(midY - rect.top - worldY * nextZoom),
        })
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
      if (touchPointsRef.current.size < 2) pinchRef.current = null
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
    if (guidesCountRef.current > 0) {
      guidesCountRef.current = 0
      setGuides([])
    }

    try {
      if (canvasRef.current?.hasPointerCapture(e.pointerId)) {
        canvasRef.current.releasePointerCapture(e.pointerId)
      }
    } catch {
      /* abaikan */
    }

    if (sess.kind === 'pan') {
      releaseGesture?.()
      if (!sess.moved) {
        // Ketukan di Pantau Acara: pilih objek di bawah jari (inspektur terbuka).
        // Ketukan di area kosong membersihkan pilihan.
        const tapped = pantauMode ? resolveTapTarget(e.clientX, e.clientY) : null
        setSelectedKeys(tapped ? new Set<SelectionKey>(tapped) : new Set())
      }
      return
    }

    // Ketukan pada meja/kursi/blok: pemindahan dimulai di pointerdown, tetapi
    // bila jari tidak bergeser, ini sebenarnya ketukan untuk memilih. Event
    // `click` tidak dapat diandalkan karena kanvas memanggil setPointerCapture.
    if (sess.kind === 'move' && !sess.moved) {
      releaseGesture?.()
      const tapped = resolveTapTarget(e.clientX, e.clientY)
      if (tapped) {
        // Ketukan memilih objek di bawah jari. Kursi milik meja dipetakan ke
        // unit meja (sama seperti alur klik lama) agar inspektor per meja terbuka.
        if (!sess.additive) setSelectedKeys(new Set<SelectionKey>(tapped))
        return
      }
    }

    if (sess.kind === 'marquee') {
      releaseGesture?.()
      const w = clientToWorld(e.clientX, e.clientY)
      const minX = Math.min(sess.startWorldX, w.x)
      const maxX = Math.max(sess.startWorldX, w.x)
      const minY = Math.min(sess.startWorldY, w.y)
      const maxY = Math.max(sess.startWorldY, w.y)
      setMarquee(null)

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

      // Bila kursi mandiri dilepas tepat di atas sebuah meja -> otomatis pasang ke meja tersebut & auto-layout!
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
    return {
      x: snapToGrid((el.clientWidth / 2 - pan.x) / zoom),
      y: snapToGrid((el.clientHeight / 2 - pan.y) / zoom),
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
    const res = await bulkAddSeatingElements({
      includeTable: true,
      tableName: `${t.name} (2)`,
      tableShape: t.shape,
      chairCount: t.capacity,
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

  useEffect(() => {
    if (!draggingGuest) return
    const activeGuest = draggingGuest.guest
    const activeFromChair = draggingGuest.fromChairId
    const activeFromSlot = draggingGuest.fromSlotIndex

    const onMove = (ev: PointerEvent) => {
      setDraggingGuest({
        guest: activeGuest,
        fromChairId: activeFromChair,
        fromSlotIndex: activeFromSlot,
        clientX: ev.clientX,
        clientY: ev.clientY,
        target: resolveGuestDropTarget(ev.clientX, ev.clientY, activeGuest, activeFromChair),
      })
    }

    const onUp = (ev: PointerEvent) => {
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

    const onCancel = () => setDraggingGuest(null)

    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onCancel)
    return () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onCancel)
    }
  }, [draggingGuest, resolveGuestDropTarget, handleDropGuestOnTable, handleDropGuestOnChair, flashCanvasFeedback])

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
      if (targetRoom !== activeRoomId) {
        setSelectedRoomId(targetRoom ?? '')
      }
      const tx = ch ? ch.x + ch.width / 2 : tb ? tb.x + tb.width / 2 : null
      const ty = ch ? ch.y + ch.height / 2 : tb ? tb.y + tb.height / 2 : null
      if (ch) setSelectedKeys(new Set<SelectionKey>([`chair:${ch.id}`]))
      else if (tb) setSelectedKeys(new Set<SelectionKey>([`table:${tb.id}`]))
      if (tx !== null && ty !== null) focusWorldPoint(tx, ty, Math.max(zoom, 1.05), { rightReserve: POP_W + POP_GAP * 2 })
    },
    [allChairs, allTables, activeRoomId, zoom, firstRoomId, focusWorldPoint],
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
  const onQuickCheckIn = useCallback(
    async (guestId: string, people: number) => {
      const guest = guestById.get(guestId)
      if (!guest) return { ok: false, message: 'Tamu tidak ditemukan.' }
      const arrived = stats.arrivedByGuest.get(guestId) ?? 0
      const remaining = Math.max(1, guest.peopleInvited - arrived)
      const res = await checkIn(
        { guests, arrivals },
        guestId,
        arrived > 0 ? remaining : Math.max(1, Math.min(people, guest.peopleInvited)),
      )
      return { ok: res.ok, message: res.message }
    },
    [guestById, guests, arrivals, stats.arrivedByGuest],
  )

  /** Ubah status duduk tamu pada kursi terpilih, sekalian mengaktifkan pelacakan. */
  const onSetSeated = useCallback(
    (chairId: string, state: 'duduk' | 'sedang_pergi' | 'untracked') => {
      if (state !== 'untracked' && !seatedTrackingEnabled && eventId) {
        void setSeatedTracking({ eventId, tenantId: '' }, true)
      }
      void markChairSeated(chairId, state).then((res) => {
        if (!res.ok) flashCanvasFeedback(res.message)
      })
    },
    [seatedTrackingEnabled, eventId, flashCanvasFeedback],
  )

  /** Tandai hadir dari Denah tanpa berpindah layar (aksi satu ketukan di HUD). */
  const handleMarkGuestCheckedIn = async (guest: Guest) => {
    const remaining = Math.max(1, guest.peopleInvited)
    const res = await onQuickCheckIn(guest.id, remaining)
    flashCanvasFeedback(res.ok ? `${fullName(guest)} ditandai hadir` : res.message)
  }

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

      {/* BILAH MODE DENAH — dua pekerjaan, dua wajah.
          Usher biasa hanya melihat Pantau Acara; penjelas "Terkunci untuk Usher
          Utama" muncul sekali agar mereka tahu ke siapa harus bertanya. */}
      <div className="no-print flex shrink-0 flex-wrap items-center gap-2">
        <div
          className="flex flex-1 items-stretch gap-1 self-stretch rounded-2xl bg-subtle p-1 sm:self-auto"
          role="tablist"
          aria-label="Mode denah"
        >
          {canEditLayout ? (
            <button
              type="button"
              role="tab"
              aria-selected={denahMode === 'atur'}
              onClick={() => {
                setUserModeOverride('atur')
                setMovingGuest(null)
              }}
              className={`flex min-h-[48px] flex-1 items-center justify-center gap-2 rounded-xl px-2.5 text-sm font-bold transition-[background-color,color,box-shadow] sm:px-4 ${
                denahMode === 'atur' ? 'bg-surface text-ink shadow-soft' : 'text-mute hover:bg-surface/50 hover:text-ink'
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
            aria-selected={denahMode === 'pantau'}
            onClick={() => setUserModeOverride('pantau')}
            className={`flex min-h-[48px] flex-1 items-center justify-center gap-2 rounded-xl px-2.5 text-sm font-bold transition-[background-color,color,box-shadow] sm:px-4 ${
              denahMode === 'pantau' ? 'bg-primary-text text-white shadow-soft' : 'text-mute hover:bg-surface/50 hover:text-ink'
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
        {pantauMode && !isEmptyDenah && (
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={() => setSearchOpen((v) => !v)}
              aria-pressed={searchOpen}
              aria-label="Cari tamu atau meja di denah"
              title="Cari tamu atau meja (F)"
              className={`flex h-11 items-center gap-1.5 rounded-xl border px-3 text-xs font-bold shadow-soft transition-colors ${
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
              className={`flex h-11 items-center gap-1.5 rounded-xl border px-3 text-xs font-bold shadow-soft transition-colors ${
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
              className={`flex h-11 items-center gap-1.5 rounded-xl border px-3 text-xs font-bold shadow-soft transition-colors ${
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
              className={`flex h-11 items-center gap-1.5 rounded-xl border px-3 text-xs font-bold shadow-soft transition-colors ${
                showPartyRelations
                  ? 'border-vip-text/60 bg-vip-bg text-vip-text'
                  : 'border-line bg-surface text-ink hover:bg-subtle'
              }`}
            >
              <Users size={15} aria-hidden />
              <span className="hidden sm:inline">Rombongan</span>
            </button>
          </div>
        )}

        <button
          type="button"
          onClick={toggleFullScreen}
          aria-pressed={isFullScreen}
          aria-label={isFullScreen ? 'Keluar Layar Penuh' : 'Layar Penuh'}
          title={isFullScreen ? 'Keluar Layar Penuh' : 'Layar penuh tanpa navigasi'}
          className={
            isFullScreen
              ? 'ml-auto flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-line bg-surface/80 text-ink shadow-soft backdrop-blur-sm transition-colors hover:bg-surface active:scale-95'
              : 'ml-auto inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-xl border border-ink/25 bg-surface px-3 text-xs font-extrabold text-ink shadow-soft transition-colors hover:bg-subtle active:scale-[0.98]'
          }
        >
          {isFullScreen ? <Minimize2 size={18} aria-hidden /> : <Maximize2 size={16} aria-hidden />}
          {!isFullScreen && <span>Layar Penuh</span>}
        </button>
      </div>

      {/* Lembar bawah: tamu di lantai dan daftar ruangan. */}
      <BottomSheet
        open={sheetOpen !== null}
        onClose={() => setSheetOpen(null)}
        title={
          sheetOpen === 'tamu'
            ? 'Tamu di lantai acara'
            : sheetOpen === 'ruangan'
              ? 'Lantai dan ruangan'
              : 'Alat denah'
        }
        hint={
          sheetOpen === 'tamu'
            ? 'Hadir belum duduk, belum dapat kursi, dan yang sudah di kursi.'
            : sheetOpen === 'ruangan'
              ? 'Pindah ruangan tanpa kehilangan posisi kerja.'
              : 'Urungkan langkah, cetak denah, dan atur pelacakan duduk.'
        }
      >
        {sheetOpen === 'tamu' && (
          <div className="-mx-4 -my-2 min-h-[58dvh]">
            <UnassignedGuestDrawer
              open
              embedded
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
              selectedTable={selectedTable}
              selectedChair={selectedChair}
              onClose={() => setSheetOpen(null)}
              onStartGuestDrag={startGuestDrag}
              onQuickPlaceGuest={(g) => {
                if (selectedChair) void handleDropGuestOnChair(g, selectedChair.id)
                else if (selectedTable) void handleDropGuestOnTable(g, selectedTable.id)
              }}
              onStartTapPlaceGuest={(g) => {
                setMovingGuest((cur) => (cur?.guest.id === g.id ? null : { scope: 'bundle', guest: g }))
              }}
              onAutoSeatGuest={(g) => {
                if (g.chairIds.length > 0 || g.tableId) {
                  void handleDropGuestOnTable(g, g.tableId ?? '')
                  return
                }
                void handleDropGuestOnTable(g, bestFitTableId ?? '')
              }}
              activePlacingGuestId={movingGuest?.guest.id ?? null}
              onFocusGuestSeat={(g) => {
                focusGuestOnCanvas(g)
                setSheetOpen(null)
              }}
              onEnableSeatedTracking={async () => {
                if (eventId) await setSeatedTracking({ eventId, tenantId: '' }, true)
              }}
            />
          </div>
        )}

        {sheetOpen === 'ruangan' && (
          <div className="space-y-1">
            {rooms.map((rm) => {
              const isCurrent = rm.id === activeRoomId
              const isRenaming = renamingRoomId === rm.id
              const isConfirmDeleting = confirmDeleteRoomId === rm.id
              const rTableCount = allTables.filter((t) => t.roomId === rm.id).length
              const rChairCount = allChairs.filter((c) => c.roomId === rm.id).length

              if (isRenaming) {
                return (
                  <form
                    key={rm.id}
                    onSubmit={async (e) => {
                      e.preventDefault()
                      if (roomNameDraft.trim()) await renameFloorRoom(rm.id, roomNameDraft)
                      setRenamingRoomId(null)
                    }}
                    className="flex items-center gap-1.5 rounded-xl border border-primary-solid bg-primary-bg/25 p-1.5"
                  >
                    <input
                      type="text"
                      autoFocus
                      value={roomNameDraft}
                      onChange={(e) => setRoomNameDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Escape') setRenamingRoomId(null)
                      }}
                      aria-label="Nama lantai atau ruangan"
                      className="h-10 min-w-0 flex-1 rounded-lg border border-line bg-surface px-2.5 text-sm font-bold text-ink outline-none"
                    />
                    <button
                      type="submit"
                      className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-primary-solid text-white"
                      aria-label="Simpan nama ruangan"
                    >
                      <Check size={15} aria-hidden />
                    </button>
                  </form>
                )
              }

              if (isConfirmDeleting) {
                return (
                  <div
                    key={rm.id}
                    className="flex items-center justify-between gap-2 rounded-xl border border-warn-text/45 bg-warn-bg px-3 py-2.5 text-sm font-bold text-warn-text"
                  >
                    <span className="truncate">Hapus {rm.name}?</span>
                    <div className="flex shrink-0 gap-1">
                      <button
                        type="button"
                        onClick={async () => {
                          setConfirmDeleteRoomId(null)
                          await pushUndoSnapshot()
                          const nextId = await deleteFloorRoom(rm.id)
                          setSelectedRoomId(nextId ?? '')
                          setSelectedKeys(new Set())
                        }}
                        className="min-h-[40px] rounded-lg bg-warn-text px-3 text-xs font-bold text-white"
                      >
                        Ya, hapus
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteRoomId(null)}
                        className="min-h-[40px] rounded-lg bg-surface px-3 text-xs font-bold text-ink"
                      >
                        Batal
                      </button>
                    </div>
                  </div>
                )
              }

              return (
                <div
                  key={rm.id}
                  className={`flex items-center justify-between gap-1 rounded-xl px-2 py-1 transition-colors ${
                    isCurrent ? 'bg-primary-bg text-primary-text' : 'text-ink hover:bg-subtle'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedRoomId(rm.id)
                      setSelectedKeys(new Set())
                      setConfirmDeleteRoomId(null)
                      setSheetOpen(null)
                    }}
                    className="min-h-[52px] min-w-0 flex-1 rounded-lg px-1.5 text-left"
                  >
                    <p className="truncate text-sm font-extrabold">{rm.name}</p>
                    <p className="text-[11px] font-semibold tabular-nums text-mute">
                      {rTableCount} meja · {rChairCount} kursi
                      {isCurrent ? ' · sedang dibuka' : ''}
                    </p>
                  </button>

                  {!pantauMode && (
                    <div className="flex shrink-0 items-center gap-0.5">
                      <button
                        type="button"
                        onClick={() => {
                          setRoomNameDraft(rm.name)
                          setRenamingRoomId(rm.id)
                        }}
                        title="Ubah nama"
                        aria-label={`Ubah nama ${rm.name}`}
                        className="flex h-10 w-10 items-center justify-center rounded-lg text-mute hover:bg-surface hover:text-ink"
                      >
                        <Pencil size={15} aria-hidden />
                      </button>
                      {rooms.length > 1 && (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteRoomId(rm.id)}
                          title="Hapus ruangan"
                          aria-label={`Hapus ${rm.name}`}
                          className="flex h-10 w-10 items-center justify-center rounded-lg text-mute hover:bg-warn-bg hover:text-warn-text"
                        >
                          <Trash2 size={15} aria-hidden />
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )
            })}

            {!pantauMode && (
              <form
                onSubmit={async (e) => {
                  e.preventDefault()
                  await pushUndoSnapshot()
                  const id = await addFloorRoom(newRoomNameDraft.trim() || undefined)
                  setNewRoomNameDraft('')
                  setSelectedRoomId(id ?? '')
                  setSelectedKeys(new Set())
                  setSheetOpen(null)
                }}
                className="mt-2 flex items-center gap-1.5 border-t border-line pt-2.5"
              >
                <input
                  type="text"
                  value={newRoomNameDraft}
                  onChange={(e) => setNewRoomNameDraft(e.target.value)}
                  placeholder="Nama ruangan baru (mis. Lantai 2, VIP)…"
                  className="field !min-h-[44px] min-w-0 flex-1 !text-sm"
                />
                <button type="submit" className="btn-primary !min-h-[44px] shrink-0 !px-3.5 text-sm">
                  <Plus size={16} aria-hidden /> Tambah
                </button>
              </form>
            )}
          </div>
        )}

        {sheetOpen === 'alat' && (
          <div className="space-y-2">
            {!pantauMode && (
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={async () => {
                    setSheetOpen(null)
                    await handleUndo()
                  }}
                  disabled={historyCounts.undo === 0}
                  className="btn-soft !min-h-[52px] justify-start !text-sm"
                >
                  <Undo2 size={18} aria-hidden /> Urungkan ({historyCounts.undo})
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    setSheetOpen(null)
                    await handleRedo()
                  }}
                  disabled={historyCounts.redo === 0}
                  className="btn-soft !min-h-[52px] justify-start !text-sm"
                >
                  <Redo2 size={18} aria-hidden /> Ulangi ({historyCounts.redo})
                </button>
              </div>
            )}

            {pantauMode && (
              <button
                type="button"
                onClick={async () => {
                  setSheetOpen(null)
                  if (!seatedTrackingEnabled && eventId) void setSeatedTracking({ eventId, tenantId: '' }, true)
                  await markAllArrivedGuestsSeated({ chairs: allChairs, guests, tables: allTables }, stats.arrivedByGuest)
                  flashCanvasFeedback('Semua tamu hadir ditandai sudah duduk')
                }}
                className="btn-tint !min-h-[52px] w-full justify-start !text-sm"
              >
                <CheckCheck size={18} aria-hidden /> Tandai semua tamu hadir sudah duduk
              </button>
            )}

            <div className="flex items-center justify-between gap-3 rounded-xl border border-line px-3.5 py-3">
              <div className="min-w-0">
                <p className="text-sm font-semibold text-ink">Kunci kanvas</p>
                <p className="text-[11px] text-mute">
                  Cegah kanvas bergeser saat mengetuk kursi untuk memeriksa tamu.
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={canvasLocked}
                onClick={() => setCanvasLocked((v) => !v)}
                className={`inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-xl px-3.5 text-xs font-bold ${
                  canvasLocked ? 'bg-warn-bg text-warn-text' : 'bg-subtle text-mute'
                }`}
              >
                {canvasLocked ? <Lock size={14} aria-hidden /> : <Unlock size={14} aria-hidden />}
                {canvasLocked ? 'Terkunci' : 'Terbuka'}
              </button>
            </div>

            <div className="flex items-center justify-between gap-3 rounded-xl border border-line px-3.5 py-3">
              <div className="min-w-0">
                <p className="text-sm font-semibold text-ink">Pelacakan duduk</p>
                <p className="text-[11px] text-mute">Tampilkan status duduk pada Ringkasan dan papan meja.</p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={seatedTrackingEnabled}
                onClick={() => {
                  if (eventId) void setSeatedTracking({ eventId, tenantId: '' }, !seatedTrackingEnabled)
                }}
                className={`min-h-[44px] shrink-0 rounded-xl px-3.5 text-xs font-bold ${
                  seatedTrackingEnabled ? 'bg-primary-solid text-white' : 'bg-subtle text-mute'
                }`}
              >
                {seatedTrackingEnabled ? 'Aktif' : 'Mati'}
              </button>
            </div>

            {!pantauMode && tables.length > 1 && (
              <button
                type="button"
                onClick={async () => {
                  await pushUndoSnapshot()
                  await autoArrangeTables(activeRoomId)
                  setSheetOpen(null)
                  requestAnimationFrame(() => fitToScreen())
                  flashCanvasFeedback('Meja dirapikan ke grid')
                }}
                className="btn-soft !min-h-[52px] w-full justify-start !text-sm"
              >
                <Layers size={18} aria-hidden /> Rapikan semua meja ke grid
              </button>
            )}

            <div className="grid grid-cols-4 gap-1.5">
              <button
                type="button"
                onClick={() => stepZoom(-0.15)}
                disabled={canvasLocked || zoom <= MIN_ZOOM}
                className="btn-soft !min-h-[48px] !px-0 text-xs disabled:opacity-40"
                aria-label="Perkecil"
              >
                <ZoomOut size={18} aria-hidden />
              </button>
              <button
                type="button"
                disabled={canvasLocked}
                onClick={() => setZoom(1)}
                className="btn-soft !min-h-[48px] !px-0 text-xs tabular-nums disabled:opacity-40"
                aria-label="Kembalikan ke 100 persen"
              >
                {Math.round(zoom * 100)}%
              </button>
              <button
                type="button"
                onClick={() => stepZoom(0.15)}
                disabled={canvasLocked || zoom >= MAX_ZOOM}
                className="btn-soft !min-h-[48px] !px-0 text-xs disabled:opacity-40"
                aria-label="Perbesar"
              >
                <ZoomIn size={18} aria-hidden />
              </button>
              <button
                type="button"
                disabled={canvasLocked}
                onClick={() => {
                  fitToScreen()
                  setSheetOpen(null)
                }}
                className="btn-soft !min-h-[48px] !px-0 text-xs disabled:opacity-40"
                aria-label="Pas seluruh ruangan"
              >
                <Maximize2 size={17} aria-hidden />
              </button>
            </div>

            <button
              type="button"
              onClick={() => {
                setSheetOpen(null)
                window.print()
              }}
              className="btn-soft !min-h-[52px] w-full justify-start !text-sm"
            >
              <Printer size={18} aria-hidden /> Cetak denah: {activeRoom?.name ?? 'ruangan ini'}
            </button>
          </div>
        )}
      </BottomSheet>

      {/* KANVAS DENAH KONTRAS TINGGI */}
      <div
        ref={canvasRef}
        onPointerDown={handleCanvasPointerDown}
        onPointerMove={handleCanvasPointerMove}
        onPointerUp={handleCanvasPointerUp}
        onPointerCancel={handleCanvasPointerUp}
        style={{ ...printVars, backgroundColor: 'var(--floor-viewport-bg)' }}
        className={`floor-viewport relative min-h-0 flex-1 select-none overflow-hidden rounded-2xl border border-ink/20 shadow-inner [touch-action:none] ${
          spaceDown || pantauMode || pointerTool === 'pan'
            ? 'cursor-grab active:cursor-grabbing'
            : canvasLocked
              ? 'cursor-crosshair'
              : 'cursor-default'
        }`}
      >
        {/* Pencarian & sorotan spasial: ketik nama tamu → kamera terbang ke kursinya. */}
        {searchOpen && (
          <div
            onPointerDown={(e) => e.stopPropagation()}
            className="no-print absolute left-1/2 top-3 z-40 w-[min(26rem,calc(100%-1rem))] -translate-x-1/2 overflow-hidden rounded-2xl border border-line bg-surface shadow-soft"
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
            onPointerDown={(e) => e.stopPropagation()}
            className="no-print absolute left-1/2 top-3 z-40 flex -translate-x-1/2 items-center gap-2 rounded-2xl border border-primary-solid bg-surface px-4 py-2 text-xs font-bold text-ink shadow-soft"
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

        {/* KONTROL MELAYANG: zoom, pas layar, legenda, ruangan, dan tamu.
            Semua di satu sudut, tanpa bilah alat permanen di atas kanvas. */}
        {/* Klaster kontrol kanvas (zoom, legenda, ruangan, alat) tinggal di
            SUDUT KANAN ATAS. Sebelumnya ia di kanan bawah dan bertumpuk dengan
            bilah dock; sudut atas selalu bebas karena pencarian & pita status
            memakai tengah atas, dan dock memakai dasar. */}
        {!isEmptyDenah && (
          <div
            data-zoom-cluster
            onPointerDown={(e) => e.stopPropagation()}
            className="no-print absolute right-3 top-3 z-20 flex flex-col items-end gap-1.5"
          >
            {legendOpen && (
              <div className="animate-pop flex w-[min(19rem,calc(100vw-2rem))] origin-bottom-right flex-col gap-1.5 rounded-xl border border-line bg-surface/95 p-2.5 text-[11px] font-semibold text-ink shadow-soft backdrop-blur-sm">
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-3 w-3 shrink-0 rounded-sm border border-[#6A6158] bg-surface" /> Kosong
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-3 w-3 shrink-0 rounded-sm border border-[#6A6158] bg-[#DDD4C8]" /> Terisi, belum hadir
                </span>
                <span className="inline-flex items-center gap-1.5 font-bold text-warn-text">
                  <span className="relative h-3 w-3 shrink-0 rounded-sm border-2 border-primary-text bg-primary-bg">
                    <span className="absolute -right-1 -top-1 h-2 w-2 rounded-full bg-[#D97706]" />
                  </span>
                  Hadir, belum duduk
                </span>
                <span className="inline-flex items-center gap-1.5 font-bold text-primary-text">
                  <span className="h-3 w-3 shrink-0 rounded-sm bg-primary-text" /> Sudah duduk
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-3 w-3 shrink-0 rounded-sm border-2 border-dashed border-primary-text bg-surface" />{' '}
                  Sedang pergi
                </span>
                <span className="inline-flex items-center gap-1.5 font-bold text-absent-text">
                  <span className="h-3 w-3 shrink-0 rounded-sm bg-absent-solid" /> Tidak hadir
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-3 w-3 shrink-0 rounded-sm border border-vip-text bg-vip-bg" /> VIP
                </span>
              </div>
            )}

            <div className="flex items-center gap-1 rounded-xl border border-line bg-surface/95 p-1 shadow-soft backdrop-blur-sm">
              <button
                type="button"
                onClick={() => stepZoom(-0.15)}
                disabled={canvasLocked || zoom <= MIN_ZOOM}
                aria-label="Perkecil denah"
                title="Perkecil"
                className="flex h-11 w-11 items-center justify-center rounded-lg text-ink transition-colors hover:bg-subtle disabled:opacity-35"
              >
                <ZoomOut size={18} aria-hidden />
              </button>
              <button
                type="button"
                disabled={canvasLocked}
                onClick={() => setZoom(1)}
                title="Kembalikan ke 100%"
                className="h-11 rounded-lg px-2 text-xs font-extrabold tabular-nums text-ink transition-colors hover:bg-subtle disabled:opacity-35"
              >
                {Math.round(zoom * 100)}%
              </button>
              <button
                type="button"
                onClick={() => stepZoom(0.15)}
                disabled={canvasLocked || zoom >= MAX_ZOOM}
                aria-label="Perbesar denah"
                title="Perbesar"
                className="flex h-11 w-11 items-center justify-center rounded-lg text-ink transition-colors hover:bg-subtle disabled:opacity-35"
              >
                <ZoomIn size={18} aria-hidden />
              </button>
              <span className="mx-0.5 h-7 w-px bg-line" aria-hidden />
              <button
                type="button"
                disabled={canvasLocked}
                onClick={() => fitToScreen()}
                title="Paskan seluruh ruangan ke layar"
                aria-label="Paskan seluruh ruangan ke layar"
                className="flex h-11 w-11 items-center justify-center rounded-lg text-primary-text transition-colors hover:bg-primary-bg/60 disabled:opacity-35"
              >
                <Maximize2 size={17} aria-hidden />
              </button>
              <button
                type="button"
                aria-pressed={legendOpen}
                onClick={() => setLegendOpen((v) => !v)}
                title="Legenda warna kursi"
                aria-label="Legenda warna kursi"
                className={`flex h-11 w-11 items-center justify-center rounded-lg transition-colors ${
                  legendOpen ? 'bg-primary-bg text-primary-text' : 'text-ink hover:bg-subtle'
                }`}
              >
                <Info size={17} aria-hidden />
              </button>
            </div>

            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setSheetOpen('ruangan')}
                className="flex h-11 items-center gap-1.5 rounded-xl border border-line bg-surface/95 px-3 text-xs font-bold text-ink shadow-soft backdrop-blur-sm transition-colors hover:bg-subtle"
              >
                <Layers size={15} className="text-primary-text" aria-hidden />
                <span className="max-w-[8rem] truncate">{activeRoom?.name ?? 'Lantai 1'}</span>
                {rooms.length > 1 && (
                  <span className="rounded-full bg-subtle px-1.5 text-[10px] font-extrabold tabular-nums text-mute">
                    {rooms.findIndex((r) => r.id === activeRoomId) + 1}/{rooms.length}
                  </span>
                )}
              </button>

              {!pantauMode && (
                <button
                  type="button"
                  aria-label="Alat denah: urungkan, cetak, pelacakan duduk"
                  title="Alat denah"
                  onClick={() => setSheetOpen('alat')}
                  className="flex h-11 w-11 items-center justify-center rounded-xl border border-line bg-surface/95 text-ink shadow-soft backdrop-blur-sm transition-colors hover:bg-subtle"
                >
                  <MoreHorizontal size={18} aria-hidden />
                </button>
              )}

              {pantauMode && (
                <button
                  type="button"
                  onClick={() => setSheetOpen('tamu')}
                  aria-label="Buka daftar tamu di lantai acara"
                  className="relative flex h-11 items-center gap-1.5 rounded-xl border border-primary-solid bg-primary-bg px-3 text-xs font-bold text-primary-text shadow-soft transition-transform active:scale-[0.97]"
                >
                  <Users size={15} aria-hidden /> Tamu
                  {arrivedUnseatedGuestsCount > 0 && (
                    <span className="rounded-full bg-warn-bg px-1.5 py-0.5 text-[10px] font-extrabold leading-none tabular-nums text-warn-text">
                      {arrivedUnseatedGuestsCount}
                    </span>
                  )}
                </button>
              )}
            </div>
          </div>
        )}

        {canvasLocked && (
          <div
            onPointerDown={(e) => e.stopPropagation()}
            className="no-print absolute left-1/2 top-3 z-40 flex -translate-x-1/2 items-center gap-2 rounded-2xl border border-warn-text/45 bg-warn-bg px-3.5 py-2 text-xs font-bold text-warn-text shadow-soft"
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

        {/* HUD MENGAMBANG PANTAU ACARA — aksi cepat tamu terpilih tanpa modal.
             Muncul tepat di atas popover sehingga mata tidak perlu berpindah. */}
        {pantauMode && selectedChair && selectedChairGuest && anchoredPopover && (
          <div
            onPointerDown={(e) => e.stopPropagation()}
            style={{
              left: Math.max(8, Math.min(anchoredPopover.left, viewport.w - anchoredPopover.width - 8)),
              top: Math.max(8, anchoredPopover.top - 58),
              width: anchoredPopover.width,
            }}
            className="no-print animate-pop absolute z-30 hidden items-center gap-1 rounded-2xl border border-line bg-surface/95 p-1 shadow-soft backdrop-blur-sm xl:flex"
          >
            <span className="min-w-0 flex-1 truncate px-2 text-xs font-bold text-ink">
              {fullName(selectedChairGuest)}
            </span>
            {!selectedChairGuest.attendanceStatus || selectedChairGuest.attendanceStatus !== 'tidak_hadir' ? (
              (stats.arrivedByGuest.get(selectedChairGuest.id) ?? 0) > 0 ||
              selectedChairGuest.attendanceStatus === 'hadir' ? (
                <>
                  <button
                    type="button"
                    onClick={() =>
                      onSetSeated?.(selectedChair.id, selectedChair.seatedState === 'duduk' ? 'untracked' : 'duduk')
                    }
                    aria-pressed={selectedChair.seatedState === 'duduk'}
                    className={`flex min-h-[36px] items-center gap-1 rounded-lg px-2.5 text-[11px] font-extrabold transition-colors ${
                      selectedChair.seatedState === 'duduk' ? 'bg-primary-text text-white' : 'bg-subtle text-ink'
                    }`}
                  >
                    <CheckCheck size={13} aria-hidden /> Duduk
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      onSetSeated?.(
                        selectedChair.id,
                        selectedChair.seatedState === 'sedang_pergi' ? 'untracked' : 'sedang_pergi',
                      )
                    }
                    aria-pressed={selectedChair.seatedState === 'sedang_pergi'}
                    className={`flex min-h-[36px] items-center gap-1 rounded-lg px-2.5 text-[11px] font-extrabold transition-colors ${
                      selectedChair.seatedState === 'sedang_pergi'
                        ? 'bg-surface text-primary-text ring-1 ring-primary-text/50'
                        : 'bg-subtle text-ink'
                    }`}
                  >
                    <DoorOpen size={13} aria-hidden /> Pergi
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => void handleMarkGuestCheckedIn(selectedChairGuest)}
                  title="Tandai tamu ini hadir tanpa berpindah layar"
                  className="flex min-h-[36px] items-center gap-1 rounded-lg bg-primary-bg px-2.5 text-[11px] font-extrabold text-primary-text"
                >
                  <UserCheck size={13} aria-hidden /> Tandai Hadir
                </button>
              )
            ) : (
              <span className="rounded-lg bg-absent-bg px-2.5 py-1.5 text-[11px] font-extrabold text-absent-text">
                Tidak hadir (kursi merah)
              </span>
            )}
          </div>
        )}

        {/* PANEL INSPEKTOR OBJEK TERPILIH (KANAN) */}
        <SelectionToolbar
          pantauMode={pantauMode}
          popover={popoverPlacement}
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
          onChangeTableCapacity={async (tb, cap) => {
            await pushUndoSnapshot()
            await saveTable({ name: tb.name, capacity: cap }, tb.id)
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

        {/* KAMERA & ARTBOARD RUANGAN */}
        <div
          style={{
            transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom})`,
            transformOrigin: '0 0',
            transition: cameraAnim ? 'transform 260ms var(--ease-out)' : undefined,
          }}
          className="floor-camera absolute left-0 top-0 will-change-transform"
        >
          {!isEmptyDenah && (
            <div
              style={{
                left: roomBounds.minX,
                top: roomBounds.minY,
                width: roomBounds.width,
                height: roomBounds.height,
                backgroundColor: 'var(--floor-stage-bg)',
                borderColor: 'var(--floor-outline-strong)',
                backgroundImage: !pantauMode
                  ? 'radial-gradient(circle, rgb(90 82 74 / 0.35) 1.25px, transparent 1.25px)'
                  : undefined,
                backgroundSize: !pantauMode ? '16px 16px' : undefined,
              }}
              className="floor-stage pointer-events-none absolute rounded-3xl border-2 shadow-soft"
            />
          )}

          {/* SATU Garis Seleksi Gabungan untuk setiap Unit Meja + Kursi */}
          {selectedTableUnitBounds.map((ub) => (
            <div
              key={`unit-outline-${ub.tableId}`}
              style={{ left: ub.x, top: ub.y, width: ub.width, height: ub.height }}
              className="no-print pointer-events-none absolute z-[28] rounded-3xl border-2 border-primary-solid bg-primary-bg/10"
            />
          ))}

          {guides.length > 0 && (
            <svg
              className="no-print pointer-events-none absolute left-0 top-0 z-50 overflow-visible"
              width={1}
              height={1}
              aria-hidden
            >
              {guides.map((g, i) =>
                g.axis === 'x' ? (
                  <line
                    key={i}
                    x1={g.pos}
                    y1={g.from}
                    x2={g.pos}
                    y2={g.to}
                    stroke="var(--accent-primary-solid)"
                    strokeWidth={1.6 / zoom}
                    strokeDasharray={`${5 / zoom} ${4 / zoom}`}
                  />
                ) : (
                  <line
                    key={i}
                    x1={g.from}
                    y1={g.pos}
                    x2={g.to}
                    y2={g.pos}
                    stroke="var(--accent-primary-solid)"
                    strokeWidth={1.6 / zoom}
                    strokeDasharray={`${5 / zoom} ${4 / zoom}`}
                  />
                ),
              )}
            </svg>
          )}

          {marquee && (
            <div
              style={{
                left: Math.min(marquee.x1, marquee.x2),
                top: Math.min(marquee.y1, marquee.y2),
                width: Math.abs(marquee.x2 - marquee.x1),
                height: Math.abs(marquee.y2 - marquee.y1),
              }}
              className="no-print pointer-events-none absolute z-50 rounded-lg border-2 border-primary-solid bg-primary-bg/30"
            />
          )}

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
            const isSofaChair = chair.kind === 'sofa' || (chair.seatCount ?? 1) >= 2
            const rawSlots = getChairSlots(chair, owner?.peopleInvited)

            let slotVisuals: ChairSlotVisual[] | undefined
            if (isSofaChair && pantauMode) {
              slotVisuals = rawSlots.map((sl, idx) => {
                const sg = sl.guestId ? guestById.get(sl.guestId) : undefined
                const vs: ChairVisualState = !pantauMode
                  ? 'blueprint'
                  : sg
                    ? (slotStateMap.get(`${chair.id}:${idx}`) ?? 'assigned')
                    : 'empty'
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
              })
            }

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
                rawSlots.some((s) => s.guestId === activePartyGuestId) &&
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

        {/* Denah kosong: satu arahan tenang, bukan kartu ramai. */}
        {isEmptyDenah && (
          <div className="no-print pointer-events-none absolute inset-0 flex items-center justify-center p-6">
            <div className="max-w-sm rounded-2xl border border-ink/20 bg-surface/95 px-5 py-4 text-center shadow-soft">
              <p className="text-base font-semibold text-ink">
                {pantauMode ? 'Denah belum diisi untuk ruangan ini' : 'Mulai dengan menambah meja atau kursi'}
              </p>
              <p className="mt-0.5 text-sm text-mute">
                {pantauMode
                  ? canEditLayout
                    ? 'Pindah ke Atur Denah untuk menyiapkan tata letak, atau tambah meja dari layar Meja.'
                    : 'Tata letak disiapkan Usher Utama. Anda dapat menempatkan tamu begitu meja tersedia — tambah undangan di layar Tamu.'
                  : 'Gunakan dock di bawah kanvas: Meja, Kursi, atau Fasilitas.'}
              </p>
            </div>
          </div>
        )}

        {/* DOCK BAWAH MODULAR ALA FIGMA (KHUSUS ATUR DENAH): Pilih/Geser + Meja + Kursi + Fasilitas + Putar/Balik H/Balik V */}
        {!pantauMode ? (
          <ModularCreationDock
            pointerTool={pointerTool}
            canvasLocked={canvasLocked}
            selectedCount={selectedKeys.size}
            selectionLocked={selectionLocked}
            onSelectTool={setPointerTool}
            onRunBulkAdd={handleRunBulkAdd}
            onAddBlockElement={handleAddBlockElement}
            onRotate90={() => void handleToggleOrientation90()}
            onFlipHorizontal={() => void handleFlipSelected('horizontal')}
            onFlipVertical={() => void handleFlipSelected('vertical')}
            onToggleLockSelected={() => void handleToggleLockSelected()}
            onDeleteSelected={() => void handleDeleteSelected()}
            onUndo={() => void handleUndo()}
            onRedo={() => void handleRedo()}
            canUndo={historyCounts.undo > 0}
            canRedo={historyCounts.redo > 0}
            onOpenCanvasTools={() => setSheetOpen('alat')}
          />
        ) : null}

      </div>

      {/* Kartu Layang dengan Indikator Jujur saat menyeret tamu ke kursi / meja */}
      {draggingGuest && (
        <div
          style={{
            transform: `translate3d(${draggingGuest.clientX + 14}px, ${draggingGuest.clientY - 22}px, 0)`,
          }}
          className={`no-print pointer-events-none fixed left-0 top-0 z-[80] flex items-center gap-2 rounded-2xl border-2 bg-surface px-3.5 py-2 shadow-soft ${
            draggingGuest.target?.kind === 'blocked'
              ? 'border-warn-text'
              : draggingGuest.target?.kind === 'chair_swap'
                ? 'border-vip-text'
                : 'border-primary-solid'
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
