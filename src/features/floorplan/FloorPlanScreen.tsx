import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Crown,
  DoorOpen,
  Hand,
  LayoutGrid,
  Maximize2,
  MousePointer2,
  Plus,
  Printer,
  Search,
  Shapes,
  Sparkles,
  Tag,
  Users,
  Utensils,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react'
import {
  DEFAULT_WEDDING_NAME,
  addFloorBlock,
  assignGuest,
  autoArrangeTables,
  deleteFloorBlock,
  deleteTable,
  ensureTablePositions,
  gridPositionForIndex,
  saveTable,
  snapToGrid,
  updateFloorBlock,
  updateTablePosition,
  useArrivals,
  useFloorBlocks,
  useGuests,
  useTables,
  useWedding,
  type FloorBlock,
  type FloorBlockKind,
  type Guest,
  type SeatTable,
} from '../../data/repository'
import { computeStats, formatDate, fullName, matchesQuery } from '../../lib/guests'
import { ConfirmDialog, useToast } from '../../components/ui'
import { SeatLegend, type BoardMode } from '../overview/SeatDots'
import TableInspectModal, { type InspectTarget } from '../overview/TableInspectModal'
import FloorTableNode, { getTableNodeSize } from './FloorTableNode'
import FloorBlockNode, { type ResizeHandleDir } from './FloorBlockNode'
import SelectionToolbar from './SelectionToolbar'
import UnassignedGuestDrawer, { type DraggingGuestState } from './UnassignedGuestDrawer'

type ToolMode = 'select' | 'hand'
type SelectedItem = { type: 'table'; id: string } | { type: 'block'; id: string } | null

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

const MIN_ZOOM = 0.4
const MAX_ZOOM = 1.75
const clampZoom = (z: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.round(z * 100) / 100))
const snap8 = (v: number) => Math.round(v / 8) * 8

const BLOCK_PRESETS: {
  label: string
  kind: FloorBlockKind
  width: number
  height: number
  Icon: React.ComponentType<{ size?: number }>
}[] = [
  { label: 'Pelaminan', kind: 'stage', width: 400, height: 96, Icon: Crown },
  { label: 'Pintu Masuk', kind: 'entrance', width: 240, height: 64, Icon: DoorOpen },
  { label: 'Panggung', kind: 'stage', width: 320, height: 96, Icon: Sparkles },
  { label: 'Prasmanan', kind: 'catering', width: 160, height: 320, Icon: Utensils },
  { label: 'Label Area', kind: 'label', width: 224, height: 56, Icon: Tag },
]

/** Hitung tempelan magnet (smart alignment guides ala Figma) terhadap tepi & titik tengah objek lain. */
function computeSmartSnap(
  movingX: number,
  movingY: number,
  w: number,
  h: number,
  others: BoxRect[],
  threshold = 7,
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
    const obXPoints = [ob.x, ob.x + ob.w / 2, ob.x + ob.w]
    for (const mp of myXPoints) {
      for (const tx of obXPoints) {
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

    const obYPoints = [ob.y, ob.y + ob.h / 2, ob.y + ob.h]
    for (const mp of myYPoints) {
      for (const ty of obYPoints) {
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

export default function FloorPlanScreen({ onManageTable }: { onManageTable: (tableId: string | null) => void }) {
  const wedding = useWedding()
  const tables = useTables()
  const blocks = useFloorBlocks()
  const guests = useGuests()
  const arrivals = useArrivals()
  const toast = useToast()

  const [tool, setTool] = useState<ToolMode>('select')
  const [boardMode, setBoardMode] = useState<BoardMode>('rencana')
  const [pan, setPan] = useState({ x: 48, y: 56 })
  const [zoom, setZoom] = useState(1)
  const [selected, setSelected] = useState<SelectedItem>(null)
  const [searchQuery, setSearchQuery] = useState('')
  const [guestDrawerOpen, setGuestDrawerOpen] = useState(false)
  const [blockMenuOpen, setBlockMenuOpen] = useState(false)
  const [draggingGuest, setDraggingGuest] = useState<DraggingGuestState | null>(null)
  const [guides, setGuides] = useState<SnapGuide[]>([])
  const [inspectingTableId, setInspectingTableId] = useState<string | 'unassigned' | null>(null)
  const [confirmArrange, setConfirmArrange] = useState(false)
  const [deletingTable, setDeletingTable] = useState<SeatTable | null>(null)

  // Posisi & ukuran sementara saat sedang menggeser / menarik ukuran agar mulus tanpa kedip
  const [liveOverrides, setLiveOverrides] = useState<
    Record<string, { x: number; y: number; width?: number; height?: number }>
  >({})

  const canvasRef = useRef<HTMLDivElement>(null)
  const didInitialFit = useRef(false)
  const suppressClickRef = useRef(false)

  // Simpan sesi interaksi aktif (geser item, tarik ukuran blok, atau geser kanvas)
  const interactionRef = useRef<
    | {
        kind: 'move'
        pointerId: number
        itemType: 'table' | 'block'
        id: string
        startClientX: number
        startClientY: number
        origX: number
        origY: number
        w: number
        h: number
        curX: number
        curY: number
        moved: boolean
        others: BoxRect[]
      }
    | {
        kind: 'resize'
        pointerId: number
        id: string
        dir: ResizeHandleDir
        startClientX: number
        startClientY: number
        origX: number
        origY: number
        origW: number
        origH: number
        curX: number
        curY: number
        curW: number
        curH: number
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

  // Pelacak dua jari untuk cubit-zoom (pinch-to-zoom) pada tablet
  const touchPointsRef = useRef<Map<number, { x: number; y: number }>>(new Map())
  const pinchRef = useRef<{ dist: number; midX: number; midY: number; zoom: number; panX: number; panY: number } | null>(null)

  // Pastikan meja yang belum punya koordinat langsung diberi slot grid rapi
  const hasUnpositioned = tables.some((t) => typeof t.x !== 'number' || typeof t.y !== 'number')
  useEffect(() => {
    if (hasUnpositioned) void ensureTablePositions()
  }, [hasUnpositioned, tables.length])

  // Bersihkan override lokal ketika IndexedDB sudah menyamai nilainya
  useEffect(() => {
    setLiveOverrides((prev) => {
      const keys = Object.keys(prev)
      if (!keys.length) return prev
      if (interactionRef.current) return prev
      const next = { ...prev }
      let changed = false
      for (const k of keys) {
        const [kind, id] = k.split(':')
        if (kind === 'table') {
          const t = tables.find((x) => x.id === id)
          if (!t || (t.x === next[k].x && t.y === next[k].y)) {
            delete next[k]
            changed = true
          }
        } else {
          const b = blocks.find((x) => x.id === id)
          if (
            !b ||
            (b.x === next[k].x &&
              b.y === next[k].y &&
              (next[k].width === undefined || b.width === next[k].width) &&
              (next[k].height === undefined || b.height === next[k].height))
          ) {
            delete next[k]
            changed = true
          }
        }
      }
      return changed ? next : prev
    })
  }, [tables, blocks])

  const stats = useMemo(() => computeStats(guests, arrivals), [guests, arrivals])

  const { tableMetrics, unassignedGuests, unassignedPeople, totalCapacity, seatedPeople } = useMemo(() => {
    const byTable = new Map<string, Guest[]>()
    const unassigned: Guest[] = []
    let seated = 0
    for (const g of guests) {
      if (!g.tableId) {
        unassigned.push(g)
      } else {
        seated += g.peopleInvited
        const l = byTable.get(g.tableId)
        if (l) l.push(g)
        else byTable.set(g.tableId, [g])
      }
    }

    const metrics = new Map<
      string,
      { guests: Guest[]; planned: number; arrived: number; stillExpected: number; hasVip: boolean }
    >()
    for (const t of tables) {
      const mine = byTable.get(t.id) ?? []
      let planned = 0
      let arrived = 0
      let stillExpected = 0
      let hasVip = false
      for (const g of mine) {
        const a = stats.arrivedByGuest.get(g.id) ?? 0
        planned += g.peopleInvited
        arrived += a
        stillExpected += Math.max(0, g.peopleInvited - a)
        if (g.isVip) hasVip = true
      }
      metrics.set(t.id, { guests: mine, planned, arrived, stillExpected, hasVip })
    }

    return {
      tableMetrics: metrics,
      unassignedGuests: unassigned,
      unassignedPeople: unassigned.reduce((s, g) => s + g.peopleInvited, 0),
      totalCapacity: tables.reduce((s, t) => s + t.capacity, 0),
      seatedPeople: seated,
    }
  }, [guests, tables, stats.arrivedByGuest])

  const resolvedTables = useMemo(() => {
    return tables.map((t, idx) => {
      const ov = liveOverrides[`table:${t.id}`]
      const fallback = gridPositionForIndex(idx)
      const x = ov?.x ?? (typeof t.x === 'number' ? t.x : fallback.x)
      const y = ov?.y ?? (typeof t.y === 'number' ? t.y : fallback.y)
      const sz = getTableNodeSize(t.shape)
      return { table: t, x, y, w: sz.w, h: sz.h }
    })
  }, [tables, liveOverrides])

  const resolvedBlocks = useMemo(() => {
    return blocks.map((b) => {
      const ov = liveOverrides[`block:${b.id}`]
      return {
        block: b,
        x: ov?.x ?? b.x,
        y: ov?.y ?? b.y,
        w: ov?.width ?? b.width,
        h: ov?.height ?? b.height,
      }
    })
  }, [blocks, liveOverrides])

  // Kotak batas ruangan (artboard putih) otomatis membingkai semua meja & blok dengan rapi
  const roomBounds = useMemo(() => {
    if (resolvedTables.length === 0 && resolvedBlocks.length === 0) {
      return { minX: 0, minY: 0, maxX: 1080, maxY: 680, width: 1080, height: 680 }
    }
    let minX = Infinity
    let minY = Infinity
    let maxX = -Infinity
    let maxY = -Infinity
    for (const t of resolvedTables) {
      minX = Math.min(minX, t.x)
      minY = Math.min(minY, t.y)
      maxX = Math.max(maxX, t.x + t.w)
      maxY = Math.max(maxY, t.y + t.h)
    }
    for (const b of resolvedBlocks) {
      minX = Math.min(minX, b.x)
      minY = Math.min(minY, b.y)
      maxX = Math.max(maxX, b.x + b.w)
      maxY = Math.max(maxY, b.y + b.h)
    }
    const pad = 64
    const rx = Math.floor((minX - pad) / 16) * 16
    const ry = Math.floor((minY - pad) / 16) * 16
    const rw = Math.max(880, Math.ceil((maxX + pad - rx) / 16) * 16)
    const rh = Math.max(580, Math.ceil((maxY + pad - ry) / 16) * 16)
    return { minX: rx, minY: ry, maxX: rx + rw, maxY: ry + rh, width: rw, height: rh }
  }, [resolvedTables, resolvedBlocks])

  // Sesuaikan kamera agar seluruh ruangan masuk pas di tengah layar
  const fitToScreen = useCallback(() => {
    const el = canvasRef.current
    if (!el) return
    const vw = el.clientWidth - (guestDrawerOpen ? 300 : 0)
    const vh = el.clientHeight
    const padX = 48
    const padY = 128
    const availW = Math.max(320, vw - padX * 2)
    const availH = Math.max(240, vh - padY)
    const nextZoom = clampZoom(Math.min(1.1, availW / roomBounds.width, availH / roomBounds.height))
    const offsetLeft = guestDrawerOpen ? 296 : 0
    const nextPanX = Math.round(offsetLeft + (vw - roomBounds.width * nextZoom) / 2 - roomBounds.minX * nextZoom)
    const nextPanY = Math.round(56 + (vh - 112 - roomBounds.height * nextZoom) / 2 - roomBounds.minY * nextZoom)
    setZoom(nextZoom)
    setPan({ x: nextPanX, y: nextPanY })
  }, [roomBounds, guestDrawerOpen])

  // Otomatis paskan ke layar pertama kali denah terisi
  useEffect(() => {
    if (didInitialFit.current) return
    if (tables.length > 0 || blocks.length > 0) {
      didInitialFit.current = true
      requestAnimationFrame(() => fitToScreen())
    }
  }, [tables.length, blocks.length, fitToScreen])

  // Pintasan papan ketik ala Figma (V, H, Escape, Delete)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return
      if (e.key === 'Escape') {
        setSelected(null)
        setBlockMenuOpen(false)
      } else if (e.key === 'v' || e.key === 'V') {
        setTool('select')
      } else if (e.key === 'h' || e.key === 'H') {
        setTool('hand')
        setSelected(null)
      } else if (e.key === '0') {
        fitToScreen()
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && selected) {
        if (selected.type === 'block') {
          const b = blocks.find((x) => x.id === selected.id)
          if (b) void handleDeleteBlock(b)
        } else {
          const t = tables.find((x) => x.id === selected.id)
          if (t) setDeletingTable(t)
        }
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  // Pencarian cepat di atas denah: sorot meja yang cocok
  const matchingTableIds = useMemo(() => {
    const q = searchQuery.trim()
    if (!q) return null
    const set = new Set<string>()
    for (const t of tables) {
      const m = tableMetrics.get(t.id)
      const nameMatches = matchesQuery(
        { id: '', name: t.name, peopleInvited: 1, tableId: null, isVip: false, note: '', isWalkIn: false, createdAt: '', updatedAt: '' },
        q,
      )
      if (nameMatches || m?.guests.some((g) => matchesQuery(g, q, t.name))) {
        set.add(t.id)
      }
    }
    return set
  }, [searchQuery, tables, tableMetrics])

  // Zoom mengarah ke titik kursor/tengah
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

  // Wheel / Trackpad: geser 2 jari untuk pan, Ctrl/pinch untuk zoom ke arah kursor
  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    e.preventDefault()
    if (e.ctrlKey || e.metaKey) {
      const factor = e.deltaY < 0 ? 1.08 : 0.92
      zoomAroundPoint(zoom * factor, e.clientX, e.clientY)
    } else {
      setPan((p) => ({ x: p.x - e.deltaX, y: p.y - e.deltaY }))
    }
  }

  const collectOtherRects = (excludeKey: string): BoxRect[] => {
    const list: BoxRect[] = []
    for (const t of resolvedTables) {
      const k = `table:${t.table.id}`
      if (k !== excludeKey) list.push({ key: k, x: t.x, y: t.y, w: t.w, h: t.h })
    }
    for (const b of resolvedBlocks) {
      const k = `block:${b.block.id}`
      if (k !== excludeKey) list.push({ key: k, x: b.x, y: b.y, w: b.w, h: b.h })
    }
    return list
  }

  const startMoveItem =
    (itemType: 'table' | 'block', id: string, origX: number, origY: number, w: number, h: number) =>
    (e: React.PointerEvent<HTMLDivElement>) => {
      setBlockMenuOpen(false)
      if (tool !== 'select') return
      if (e.button !== 0 && e.pointerType === 'mouse') return
      if (interactionRef.current) return

      e.stopPropagation()
      canvasRef.current?.setPointerCapture(e.pointerId)
      setSelected({ type: itemType, id })

      interactionRef.current = {
        kind: 'move',
        pointerId: e.pointerId,
        itemType,
        id,
        startClientX: e.clientX,
        startClientY: e.clientY,
        origX,
        origY,
        w,
        h,
        curX: origX,
        curY: origY,
        moved: false,
        others: collectOtherRects(`${itemType}:${id}`),
      }
    }

  const startResizeBlock =
    (block: FloorBlock, x: number, y: number, w: number, h: number) =>
    (dir: ResizeHandleDir, e: React.PointerEvent<HTMLDivElement>) => {
      if (tool !== 'select') return
      e.stopPropagation()
      canvasRef.current?.setPointerCapture(e.pointerId)
      setSelected({ type: 'block', id: block.id })

      interactionRef.current = {
        kind: 'resize',
        pointerId: e.pointerId,
        id: block.id,
        dir,
        startClientX: e.clientX,
        startClientY: e.clientY,
        origX: x,
        origY: y,
        origW: w,
        origH: h,
        curX: x,
        curY: y,
        curW: w,
        curH: h,
      }
    }

  const handleCanvasPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    setBlockMenuOpen(false)

    // Lacak multi-sentuh untuk pinch-zoom dua jari
    if (e.pointerType === 'touch') {
      touchPointsRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
      if (touchPointsRef.current.size === 2) {
        interactionRef.current = null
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
        const startLocalX = p.midX - rect.left
        const startLocalY = p.midY - rect.top
        const curLocalX = midX - rect.left
        const curLocalY = midY - rect.top
        const worldX = (startLocalX - p.panX) / p.zoom
        const worldY = (startLocalY - p.panY) / p.zoom
        setZoom(nextZoom)
        setPan({
          x: Math.round(curLocalX - worldX * nextZoom),
          y: Math.round(curLocalY - worldY * nextZoom),
        })
        return
      }
    }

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

    if (sess.kind === 'move') {
      const rawDist = Math.hypot(e.clientX - sess.startClientX, e.clientY - sess.startClientY)
      if (!sess.moved && rawDist < 5) return
      sess.moved = true

      const dx = (e.clientX - sess.startClientX) / zoom
      const dy = (e.clientY - sess.startClientY) / zoom
      const snapped = computeSmartSnap(sess.origX + dx, sess.origY + dy, sess.w, sess.h, sess.others)
      sess.curX = snapped.x
      sess.curY = snapped.y
      setGuides(snapped.guides)
      setLiveOverrides((prev) => ({
        ...prev,
        [`${sess.itemType}:${sess.id}`]: { x: snapped.x, y: snapped.y },
      }))
      return
    }

    if (sess.kind === 'resize') {
      const dx = (e.clientX - sess.startClientX) / zoom
      const dy = (e.clientY - sess.startClientY) / zoom
      let nextX = sess.origX
      let nextY = sess.origY
      let nextW = sess.origW
      let nextH = sess.origH

      if (sess.dir.includes('e')) nextW = Math.max(80, snapToGrid(sess.origW + dx))
      if (sess.dir.includes('s')) nextH = Math.max(48, snapToGrid(sess.origH + dy))
      if (sess.dir.includes('w')) {
        const proposedW = Math.max(80, snapToGrid(sess.origW - dx))
        nextX = sess.origX + (sess.origW - proposedW)
        nextW = proposedW
      }
      if (sess.dir.includes('n')) {
        const proposedH = Math.max(48, snapToGrid(sess.origH - dy))
        nextY = sess.origY + (sess.origH - proposedH)
        nextH = proposedH
      }

      sess.curX = nextX
      sess.curY = nextY
      sess.curW = nextW
      sess.curH = nextH
      setLiveOverrides((prev) => ({
        ...prev,
        [`block:${sess.id}`]: { x: nextX, y: nextY, width: nextW, height: nextH },
      }))
    }
  }

  const handleCanvasPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'touch') {
      touchPointsRef.current.delete(e.pointerId)
      if (touchPointsRef.current.size < 2) pinchRef.current = null
    }

    const sess = interactionRef.current
    if (!sess || e.pointerId !== sess.pointerId) return
    interactionRef.current = null
    setGuides([])

    try {
      if (canvasRef.current?.hasPointerCapture(e.pointerId)) {
        canvasRef.current.releasePointerCapture(e.pointerId)
      }
    } catch {
      /* abaikan */
    }

    if (sess.kind === 'pan') {
      if (!sess.moved) {
        setSelected(null)
      }
      return
    }

    if (sess.kind === 'move' && sess.moved) {
      suppressClickRef.current = true
      setTimeout(() => {
        suppressClickRef.current = false
      }, 60)

      if (sess.itemType === 'table') {
        void updateTablePosition(sess.id, sess.curX, sess.curY)
      } else {
        void updateFloorBlock(sess.id, { x: sess.curX, y: sess.curY })
      }
      return
    }

    if (sess.kind === 'resize') {
      suppressClickRef.current = true
      setTimeout(() => {
        suppressClickRef.current = false
      }, 60)
      void updateFloorBlock(sess.id, {
        x: sess.curX,
        y: sess.curY,
        width: sess.curW,
        height: sess.curH,
      })
    }
  }

  // Hitung pusat pandangan saat ini dalam koordinat kanvas untuk meletakkan item baru tepat di depan mata
  const getViewportWorldCenter = () => {
    const el = canvasRef.current
    if (!el) return { x: 320, y: 240 }
    const cx = (el.clientWidth / 2 - pan.x) / zoom
    const cy = (el.clientHeight / 2 - pan.y) / zoom
    return { x: snapToGrid(cx), y: snapToGrid(cy) }
  }

  const handleQuickAddTable = async () => {
    const center = getViewportWorldCenter()
    let nextNum = tables.length + 1
    const existingNames = new Set(tables.map((t) => t.name.toLowerCase()))
    while (existingNames.has(`meja ${nextNum}`)) nextNum++
    const name = `Meja ${nextNum}`
    const id = await saveTable({
      name,
      capacity: 10,
      shape: 'round',
      x: center.x - 92,
      y: center.y - 92,
    })
    setTool('select')
    setSelected({ type: 'table', id })
    toast(`${name} ditambahkan ke denah`)
  }

  const handleAddPresetBlock = async (preset: (typeof BLOCK_PRESETS)[number]) => {
    setBlockMenuOpen(false)
    const center = getViewportWorldCenter()
    const id = await addFloorBlock({
      label: preset.label,
      kind: preset.kind,
      x: center.x - preset.width / 2,
      y: center.y - preset.height / 2,
      width: preset.width,
      height: preset.height,
    })
    setTool('select')
    setSelected({ type: 'block', id })
    toast(`Area "${preset.label}" ditambahkan`)
  }

  const handleDuplicateTable = async (t: SeatTable) => {
    const resolved = resolvedTables.find((r) => r.table.id === t.id)
    const id = await saveTable({
      name: `${t.name} (Salinan)`,
      capacity: t.capacity,
      shape: t.shape ?? 'round',
      x: (resolved?.x ?? 160) + 48,
      y: (resolved?.y ?? 160) + 48,
    })
    setSelected({ type: 'table', id })
    toast(`Meja "${t.name}" diduplikasi`)
  }

  const handleDuplicateBlock = async (b: FloorBlock) => {
    const id = await addFloorBlock({
      label: b.label,
      kind: b.kind,
      x: b.x + 32,
      y: b.y + 32,
      width: b.width,
      height: b.height,
    })
    setSelected({ type: 'block', id })
    toast(`Area "${b.label}" diduplikasi`)
  }

  const handleDeleteBlock = async (b: FloorBlock) => {
    setSelected(null)
    await deleteFloorBlock(b.id)
    toast(`Area "${b.label}" dihapus`, {
      label: 'Batalkan',
      run: async () => {
        const restoredId = await addFloorBlock({
          label: b.label,
          kind: b.kind,
          x: b.x,
          y: b.y,
          width: b.width,
          height: b.height,
        })
        setSelected({ type: 'block', id: restoredId })
      },
    })
  }

  const handleDropGuestOnTable = async (guest: Guest, tableId: string) => {
    const target = tables.find((t) => t.id === tableId)
    if (!target) return
    const prev = guest.tableId
    const m = tableMetrics.get(tableId)
    const afterOver = (m?.planned ?? 0) + guest.peopleInvited - target.capacity
    await assignGuest(guest.id, tableId)
    toast(
      afterOver > 0
        ? `${fullName(guest)} masuk ke ${target.name} (Kelebihan +${afterOver} kursi)`
        : `${fullName(guest)} ditempatkan di ${target.name}`,
      {
        label: 'Batalkan',
        run: () => assignGuest(guest.id, prev),
      },
    )
  }

  const selectedTable = selected?.type === 'table' ? tables.find((t) => t.id === selected.id) ?? null : null
  const selectedBlock = selected?.type === 'block' ? blocks.find((b) => b.id === selected.id) ?? null : null

  const inspectTarget: InspectTarget | null = useMemo(() => {
    if (!inspectingTableId) return null
    if (inspectingTableId === 'unassigned') {
      let uArr = 0
      let uExp = 0
      for (const g of unassignedGuests) {
        const a = stats.arrivedByGuest.get(g.id) ?? 0
        uArr += a
        uExp += Math.max(0, g.peopleInvited - a)
      }
      return {
        table: null,
        guests: unassignedGuests,
        plannedPeople: unassignedPeople,
        arrivedPeople: uArr,
        stillExpected: uExp,
      }
    }
    const tb = tables.find((t) => t.id === inspectingTableId)
    if (!tb) return null
    const m = tableMetrics.get(tb.id)
    return {
      table: tb,
      guests: m?.guests ?? [],
      plannedPeople: m?.planned ?? 0,
      arrivedPeople: m?.arrived ?? 0,
      stillExpected: m?.stillExpected ?? 0,
    }
  }, [inspectingTableId, tables, tableMetrics, unassignedGuests, unassignedPeople, stats.arrivedByGuest])

  // Skala otomatis untuk pencetakan satu lembar utuh
  const printScale = Math.min(1, 960 / Math.max(1, roomBounds.width), 620 / Math.max(1, roomBounds.height))
  const printVars = {
    '--print-tx': `${-roomBounds.minX * printScale}px`,
    '--print-ty': `${-roomBounds.minY * printScale}px`,
    '--print-scale': String(printScale),
  } as React.CSSProperties

  const hoveredDropTable = draggingGuest?.hoverTableId
    ? tables.find((t) => t.id === draggingGuest.hoverTableId)
    : undefined

  return (
    <div className="print-unlock flex h-full min-h-0 flex-col gap-2">
      {/* Tajuk khusus cetak (@media print) */}
      <div className="print-only border-b-2 border-ink pb-3">
        <div className="flex items-baseline justify-between gap-4">
          <div>
            <h1 className="font-display text-2xl font-bold text-ink">{wedding?.name ?? DEFAULT_WEDDING_NAME}</h1>
            <p className="text-sm text-mute">{wedding ? formatDate(wedding.date) : ''}</p>
          </div>
          <p className="text-right text-xs font-semibold tabular-nums text-ink">
            Denah Ruangan ({boardMode === 'rencana' ? 'Mode Rencana' : 'Mode Kehadiran'}) · Dicetak{' '}
            {new Date().toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' })}
          </p>
        </div>
        <div className="mt-2 flex flex-wrap items-center justify-between gap-3">
          <p className="text-xs font-semibold tabular-nums text-ink">
            Meja: {tables.length} ({seatedPeople} / {totalCapacity} kursi terjadwal) · Hadir: {stats.totalArrived} / {stats.totalInvited} orang
          </p>
          <SeatLegend mode={boardMode} />
        </div>
      </div>

      {/* KANVAS INFINITE ALA FIGMA */}
      <div
        ref={canvasRef}
        onWheel={handleWheel}
        onPointerDown={handleCanvasPointerDown}
        onPointerMove={handleCanvasPointerMove}
        onPointerUp={handleCanvasPointerUp}
        onPointerCancel={handleCanvasPointerUp}
        style={printVars}
        className={`floor-viewport relative min-h-0 flex-1 select-none overflow-hidden rounded-2xl border border-line bg-[#EFE8E0] shadow-inner [touch-action:none] ${
          tool === 'hand' ? 'cursor-grab active:cursor-grabbing' : 'cursor-default'
        }`}
      >
        {/* HUD Kiri Atas: Rencana/Kehadiran + Pencarian Meja/Tamu */}
        <div
          onPointerDown={(e) => e.stopPropagation()}
          className="no-print absolute left-3 top-3 z-30 flex flex-wrap items-center gap-2"
        >
          <div className="flex items-center gap-1 rounded-2xl border border-line bg-surface/95 p-1 shadow-soft backdrop-blur-md">
            <button
              type="button"
              aria-pressed={boardMode === 'rencana'}
              onClick={() => setBoardMode('rencana')}
              className={`min-h-[36px] select-none rounded-xl px-3 text-xs font-bold transition-colors ${
                boardMode === 'rencana' ? 'bg-primary-solid text-white' : 'text-mute hover:text-ink'
              }`}
            >
              Rencana
            </button>
            <button
              type="button"
              aria-pressed={boardMode === 'kehadiran'}
              onClick={() => setBoardMode('kehadiran')}
              className={`min-h-[36px] select-none rounded-xl px-3 text-xs font-bold transition-colors ${
                boardMode === 'kehadiran' ? 'bg-primary-solid text-white' : 'text-mute hover:text-ink'
              }`}
            >
              Kehadiran
            </button>
            <div className="hidden border-l border-line pl-2.5 pr-2 xl:block">
              <SeatLegend mode={boardMode} />
            </div>
          </div>

          {/* Pencarian cepat untuk menyorot meja */}
          <div className="relative flex items-center rounded-2xl border border-line bg-surface/95 shadow-soft backdrop-blur-md">
            <Search size={14} className="pointer-events-none absolute left-3 text-mute" aria-hidden />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Sorot tamu / meja…"
              aria-label="Sorot tamu atau meja di denah"
              className="h-[44px] w-44 rounded-2xl bg-transparent pl-8 pr-7 text-xs font-medium text-ink placeholder:text-mute/75 focus:w-56 transition-[width] [&::-webkit-search-cancel-button]:hidden"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Hapus pencarian denah"
                className="absolute right-2 rounded-md p-1 text-mute hover:text-ink"
              >
                <X size={13} aria-hidden />
              </button>
            )}
          </div>
        </div>

        {/* HUD Kanan Atas: Rapikan, Zoom, Pas Layar, Cetak */}
        <div
          onPointerDown={(e) => e.stopPropagation()}
          className="no-print absolute right-3 top-3 z-30 flex items-center gap-2"
        >
          {tables.length > 1 && tool === 'select' && (
            <button
              type="button"
              onClick={() => setConfirmArrange(true)}
              title="Susun rapi seluruh meja ke dalam baris"
              className="inline-flex h-[44px] select-none items-center gap-1.5 rounded-2xl border border-line bg-surface/95 px-3.5 text-xs font-bold text-ink shadow-soft backdrop-blur-md hover:bg-subtle active:scale-95"
            >
              <LayoutGrid size={15} aria-hidden /> Rapikan Grid
            </button>
          )}

          <div className="flex h-[44px] items-center gap-0.5 rounded-2xl border border-line bg-surface/95 p-1 shadow-soft backdrop-blur-md">
            <button
              type="button"
              onClick={() => stepZoom(-0.15)}
              disabled={zoom <= MIN_ZOOM}
              aria-label="Perkecil"
              className="flex h-9 w-9 items-center justify-center rounded-xl text-ink hover:bg-subtle disabled:opacity-35"
            >
              <ZoomOut size={16} aria-hidden />
            </button>
            <button
              type="button"
              onClick={() => setZoom(1)}
              aria-label="Zoom 100 persen"
              className="min-w-[3.2rem] rounded-xl px-1.5 py-1 text-center text-xs font-bold tabular-nums text-ink hover:bg-subtle"
            >
              {Math.round(zoom * 100)}%
            </button>
            <button
              type="button"
              onClick={() => stepZoom(0.15)}
              disabled={zoom >= MAX_ZOOM}
              aria-label="Perbesar"
              className="flex h-9 w-9 items-center justify-center rounded-xl text-ink hover:bg-subtle disabled:opacity-35"
            >
              <ZoomIn size={16} aria-hidden />
            </button>
            <span className="mx-0.5 h-5 w-px bg-line" aria-hidden />
            <button
              type="button"
              onClick={fitToScreen}
              title="Paskan seluruh denah ke layar"
              className="inline-flex h-9 items-center gap-1 rounded-xl px-2.5 text-xs font-bold text-ink hover:bg-subtle"
            >
              <Maximize2 size={14} aria-hidden /> Pas Layar
            </button>
          </div>

          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex h-[44px] select-none items-center gap-1.5 rounded-2xl border border-line bg-surface/95 px-3.5 text-xs font-bold text-ink shadow-soft backdrop-blur-md hover:bg-subtle active:scale-95"
          >
            <Printer size={15} aria-hidden /> Cetak
          </button>
        </div>

        {/* Toolbar Kontekstual Mengambang saat Meja atau Blok Terpilih */}
        {tool === 'select' && (
          <SelectionToolbar
            selectedTable={selectedTable}
            selectedTableGuestCount={selectedTable ? (tableMetrics.get(selectedTable.id)?.guests.length ?? 0) : 0}
            selectedBlock={selectedBlock}
            onInspectTable={(tid) => setInspectingTableId(tid)}
            onDuplicateTable={handleDuplicateTable}
            onDeleteTable={(tb) => setDeletingTable(tb)}
            onDuplicateBlock={handleDuplicateBlock}
            onDeleteBlock={handleDeleteBlock}
            onClose={() => setSelected(null)}
          />
        )}

        {/* Panel Kiri: Seret & Lepas Tamu Belum Duduk langsung ke Meja */}
        <UnassignedGuestDrawer
          open={guestDrawerOpen}
          unassignedGuests={unassignedGuests}
          selectedTable={tool === 'select' ? selectedTable : null}
          onClose={() => setGuestDrawerOpen(false)}
          onDragStateChange={setDraggingGuest}
          onDropGuestOnTable={handleDropGuestOnTable}
        />

        {/* KAMERA & ARTBOARD RUANGAN */}
        <div
          style={{
            transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom})`,
            transformOrigin: '0 0',
          }}
          className="floor-camera absolute left-0 top-0 will-change-transform"
        >
          {/* Artboard Lantai Gedung Resepsi (putih gading dengan titik grid halus) */}
          <div
            style={{
              left: roomBounds.minX,
              top: roomBounds.minY,
              width: roomBounds.width,
              height: roomBounds.height,
              backgroundImage:
                tool === 'select' ? 'radial-gradient(circle, #D8CEC4 1.25px, transparent 1.25px)' : undefined,
              backgroundSize: tool === 'select' ? '16px 16px' : undefined,
            }}
            className="floor-stage pointer-events-none absolute rounded-3xl border-2 border-line bg-canvas shadow-soft"
          >
            <span className="no-print absolute -top-7 left-2 select-none text-xs font-bold tracking-wide text-mute/80">
              Area Gedung Resepsi · {tables.length} meja ({seatedPeople}/{totalCapacity} kursi)
            </span>
          </div>

          {/* Garis Bantu Penyelarasan Pintar (Smart Snap Guides ala Figma) */}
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
                    stroke="var(--accent-vip-text)"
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
                    stroke="var(--accent-vip-text)"
                    strokeWidth={1.6 / zoom}
                    strokeDasharray={`${5 / zoom} ${4 / zoom}`}
                  />
                ),
              )}
            </svg>
          )}

          {/* Blok Fasilitas Ruangan */}
          {resolvedBlocks.map(({ block, x, y, w, h }) => (
            <FloorBlockNode
              key={block.id}
              block={block}
              x={x}
              y={y}
              width={w}
              height={h}
              interactiveDrag={tool === 'select'}
              selected={tool === 'select' && selected?.type === 'block' && selected.id === block.id}
              onPointerDown={startMoveItem('block', block.id, x, y, w, h)}
              onResizeStart={startResizeBlock(block, x, y, w, h)}
              onClick={(e) => {
                e.stopPropagation()
                if (suppressClickRef.current) return
                if (tool === 'select') setSelected({ type: 'block', id: block.id })
              }}
            />
          ))}

          {/* Node Meja & Kursi */}
          {resolvedTables.map(({ table, x, y, w, h }) => {
            const m = tableMetrics.get(table.id)
            const isMatched = matchingTableIds ? matchingTableIds.has(table.id) : false
            const isDimmed = matchingTableIds ? !isMatched : false
            const dropPeople = draggingGuest?.hoverTableId === table.id ? draggingGuest.guest.peopleInvited : null

            return (
              <FloorTableNode
                key={table.id}
                table={table}
                x={x}
                y={y}
                planned={m?.planned ?? 0}
                arrived={m?.arrived ?? 0}
                stillExpected={m?.stillExpected ?? 0}
                guestGroupCount={m?.guests.length ?? 0}
                hasVip={m?.hasVip ?? false}
                mode={boardMode}
                interactiveDrag={tool === 'select'}
                selected={tool === 'select' && selected?.type === 'table' && selected.id === table.id}
                dimmed={isDimmed}
                highlighted={isMatched}
                dropPreviewPeople={dropPeople}
                onPointerDown={startMoveItem('table', table.id, x, y, w, h)}
                onClick={(e) => {
                  e.stopPropagation()
                  if (suppressClickRef.current) return
                  if (tool === 'hand') {
                    setInspectingTableId(table.id)
                  } else {
                    setSelected({ type: 'table', id: table.id })
                  }
                }}
                onDoubleClick={() => setInspectingTableId(table.id)}
              />
            )
          })}
        </div>

        {/* Petunjuk kosong bila belum ada meja & blok sama sekali */}
        {tables.length === 0 && blocks.length === 0 && (
          <div className="no-print pointer-events-none absolute inset-0 flex items-center justify-center p-6">
            <div className="pointer-events-auto card max-w-md p-6 text-center shadow-soft">
              <h2 className="font-display text-2xl font-semibold text-ink">Kanvas Denah Siap Ditata</h2>
              <p className="mt-1.5 text-sm text-mute">
                Tambahkan meja atau blok Pelaminan langsung dari bilah alat di bawah, lalu geser sesuka hati seperti di Figma.
              </p>
              <div className="mt-4 flex justify-center gap-2.5">
                <button type="button" className="btn-primary !min-h-[44px] text-sm" onClick={handleQuickAddTable}>
                  <Plus size={18} aria-hidden /> Tambah Meja Pertama
                </button>
                <button
                  type="button"
                  className="btn-soft !min-h-[44px] text-sm"
                  onClick={() => handleAddPresetBlock(BLOCK_PRESETS[0])}
                >
                  <Crown size={17} aria-hidden /> Tambah Pelaminan
                </button>
              </div>
            </div>
          </div>
        )}

        {/* DOCK BAWAH MENGAMBANG ALA FIGMA / FIGJAM */}
        <div
          onPointerDown={(e) => e.stopPropagation()}
          className="no-print absolute bottom-3 left-1/2 z-40 flex -translate-x-1/2 items-center gap-1.5 rounded-2xl border border-line bg-surface/95 p-1.5 shadow-soft backdrop-blur-md"
        >
          {/* Pilih & Tata vs Kunci & Lihat */}
          <button
            type="button"
            aria-pressed={tool === 'select'}
            title="Pilih, geser, dan atur meja/area (V)"
            onClick={() => setTool('select')}
            className={`inline-flex min-h-[44px] select-none items-center gap-1.5 rounded-xl px-3.5 text-sm font-bold transition-colors ${
              tool === 'select' ? 'bg-primary-solid text-white shadow-soft' : 'text-mute hover:bg-subtle hover:text-ink'
            }`}
          >
            <MousePointer2 size={17} aria-hidden /> Pilih & Tata
          </button>

          <button
            type="button"
            aria-pressed={tool === 'hand'}
            title="Kunci posisi & ketuk meja untuk lihat tamu (H)"
            onClick={() => {
              setTool('hand')
              setSelected(null)
              setBlockMenuOpen(false)
            }}
            className={`inline-flex min-h-[44px] select-none items-center gap-1.5 rounded-xl px-3.5 text-sm font-bold transition-colors ${
              tool === 'hand' ? 'bg-primary-solid text-white shadow-soft' : 'text-mute hover:bg-subtle hover:text-ink'
            }`}
          >
            <Hand size={17} aria-hidden /> Kunci & Lihat
          </button>

          <span className="mx-0.5 h-6 w-px bg-line" aria-hidden />

          {/* Tambah Meja Baru langsung ke kanvas */}
          <button
            type="button"
            onClick={handleQuickAddTable}
            className="inline-flex min-h-[44px] select-none items-center gap-1.5 rounded-xl px-3 text-sm font-bold text-ink hover:bg-subtle active:scale-95"
          >
            <Plus size={17} className="text-primary-text" aria-hidden /> Meja Baru
          </button>

          {/* Popover Tambah Area Ruangan (Pelaminan, Pintu, Prasmanan, dll.) */}
          <div className="relative">
            <button
              type="button"
              aria-expanded={blockMenuOpen}
              onClick={() => setBlockMenuOpen((o) => !o)}
              className={`inline-flex min-h-[44px] select-none items-center gap-1.5 rounded-xl px-3 text-sm font-bold transition-colors ${
                blockMenuOpen ? 'bg-subtle text-primary-text' : 'text-ink hover:bg-subtle'
              }`}
            >
              <Shapes size={17} className="text-primary-text" aria-hidden /> Area Ruangan
            </button>

            {blockMenuOpen && (
              <div className="animate-pop absolute bottom-14 left-1/2 z-50 w-52 -translate-x-1/2 origin-bottom rounded-2xl border border-line bg-surface p-1.5 shadow-soft">
                <p className="px-2.5 py-1 text-[11px] font-bold text-mute">Tambah ke Denah</p>
                {BLOCK_PRESETS.map((p) => {
                  const Icon = p.Icon
                  return (
                    <button
                      key={p.label}
                      type="button"
                      onClick={() => handleAddPresetBlock(p)}
                      className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-sm font-semibold text-ink hover:bg-subtle"
                    >
                      <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-subtle text-primary-text">
                        <Icon size={15} />
                      </span>
                      {p.label}
                    </button>
                  )
                })}
              </div>
            )}
          </div>

          <span className="mx-0.5 h-6 w-px bg-line" aria-hidden />

          {/* Panel Seret & Lepas Tamu Belum Duduk */}
          <button
            type="button"
            aria-pressed={guestDrawerOpen}
            onClick={() => setGuestDrawerOpen((o) => !o)}
            className={`inline-flex min-h-[44px] select-none items-center gap-2 rounded-xl px-3.5 text-sm font-bold transition-colors ${
              guestDrawerOpen
                ? 'bg-primary-bg text-primary-text'
                : unassignedGuests.length > 0
                  ? 'bg-warn-bg/80 text-warn-text hover:bg-warn-bg'
                  : 'text-ink hover:bg-subtle'
            }`}
          >
            <Users size={17} aria-hidden />
            <span>Tamu Belum Duduk</span>
            <span className="rounded-full bg-surface/90 px-2 py-0.5 text-xs font-extrabold tabular-nums text-ink">
              {unassignedGuests.length}
            </span>
          </button>
        </div>
      </div>

      {/* Kartu Layang (Ghost Chip) saat menyeret tamu dari panel kiri ke meja */}
      {draggingGuest && (
        <div
          style={{
            transform: `translate3d(${draggingGuest.clientX + 14}px, ${draggingGuest.clientY - 22}px, 0)`,
          }}
          className="no-print pointer-events-none fixed left-0 top-0 z-[80] flex items-center gap-2 rounded-2xl border-2 border-primary-solid bg-surface px-3.5 py-2 shadow-soft"
        >
          <span className="text-sm font-bold text-ink">{fullName(draggingGuest.guest)}</span>
          <span className="rounded-full bg-primary-bg px-2 py-0.5 text-xs font-extrabold tabular-nums text-primary-text">
            {draggingGuest.guest.peopleInvited} org
          </span>
          <span
            className={`rounded-full px-2 py-0.5 text-xs font-bold ${
              hoveredDropTable ? 'bg-primary-solid text-white' : 'bg-subtle text-mute'
            }`}
          >
            {hoveredDropTable ? `Lepas ke ${hoveredDropTable.name}` : 'Arahkan ke meja'}
          </span>
        </div>
      )}

      {/* Drawer Rincian Tamu di Meja */}
      {inspectTarget && (
        <TableInspectModal
          target={inspectTarget}
          mode={boardMode}
          arrivalsByGuest={stats.arrivalsByGuest}
          arrivedByGuest={stats.arrivedByGuest}
          onClose={() => setInspectingTableId(null)}
          onManageTable={(tableId) => {
            setInspectingTableId(null)
            onManageTable(tableId)
          }}
        />
      )}

      {/* Konfirmasi Rapikan Grid */}
      {confirmArrange && (
        <ConfirmDialog
          title="Rapikan posisi meja ke grid?"
          confirmLabel="Ya, Rapikan Meja"
          message="Seluruh meja akan disusun ulang menjadi baris-baris yang sejajar rapi, kemudian dipaskan ke layar. Area seperti Pelaminan atau Pintu Masuk tetap di posisinya."
          onClose={() => setConfirmArrange(false)}
          onConfirm={async () => {
            await autoArrangeTables()
            requestAnimationFrame(() => fitToScreen())
            toast('Meja berhasil dirapikan')
          }}
        />
      )}

      {/* Konfirmasi Hapus Meja dari Denah */}
      {deletingTable && (
        <ConfirmDialog
          title="Hapus meja dari denah?"
          confirmLabel="Ya, Hapus Meja"
          message={`${deletingTable.name} akan dihapus. Tamu yang duduk di meja ini tidak terhapus dan otomatis kembali ke daftar Tamu Belum Duduk.`}
          onClose={() => setDeletingTable(null)}
          onConfirm={async () => {
            if (selected?.type === 'table' && selected.id === deletingTable.id) setSelected(null)
            await deleteTable(deletingTable.id)
            toast(`Meja "${deletingTable.name}" dihapus`)
          }}
        />
      )}
    </div>
  )
}
