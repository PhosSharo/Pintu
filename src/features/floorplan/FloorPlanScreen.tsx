import { useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowLeftRight,
  Circle,
  Crown,
  DoorOpen,
  LayoutGrid,
  Lock,
  Minus,
  Move,
  Plus,
  Printer,
  RectangleHorizontal,
  RotateCcw,
  Sparkles,
  Tag,
  Trash2,
  Utensils,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react'
import {
  DEFAULT_WEDDING_NAME,
  addFloorBlock,
  autoArrangeTables,
  deleteFloorBlock,
  ensureTablePositions,
  gridPositionForIndex,
  snapToGrid,
  updateFloorBlock,
  updateTablePosition,
  updateTableShape,
  useArrivals,
  useFloorBlocks,
  useGuests,
  useTables,
  useWedding,
  type FloorBlock,
  type FloorBlockKind,
} from '../../data/repository'
import { computeStats, formatDate } from '../../lib/guests'
import { ConfirmDialog, EmptyState, useToast } from '../../components/ui'
import { SeatLegend, type BoardMode } from '../overview/SeatDots'
import TableInspectModal, { type InspectTarget } from '../overview/TableInspectModal'
import FloorTableNode, { getTableNodeSize } from './FloorTableNode'
import FloorBlockNode from './FloorBlockNode'

type SelectedItem = { type: 'table'; id: string } | { type: 'block'; id: string } | null

const ZOOM_STEPS = [0.6, 0.75, 0.9, 1, 1.15, 1.3, 1.5]

const BLOCK_PRESETS: {
  label: string
  kind: FloorBlockKind
  width: number
  height: number
  Icon: React.ComponentType<{ size?: number }>
}[] = [
  { label: 'Pelaminan', kind: 'stage', width: 384, height: 96, Icon: Crown },
  { label: 'Pintu Masuk', kind: 'entrance', width: 240, height: 64, Icon: DoorOpen },
  { label: 'Panggung', kind: 'stage', width: 320, height: 96, Icon: Sparkles },
  { label: 'Prasmanan', kind: 'catering', width: 160, height: 320, Icon: Utensils },
  { label: 'Label Teks', kind: 'label', width: 224, height: 56, Icon: Tag },
]

const BLOCK_SIZE_PRESETS: { id: string; label: string; width: number; height: number }[] = [
  { id: 's', label: 'Kecil', width: 176, height: 56 },
  { id: 'm', label: 'Sedang', width: 272, height: 80 },
  { id: 'l', label: 'Besar', width: 400, height: 112 },
]

interface DragSession {
  pointerId: number
  type: 'table' | 'block'
  id: string
  startClientX: number
  startClientY: number
  origX: number
  origY: number
  currentX: number
  currentY: number
  moved: boolean
  el: HTMLDivElement
}

export default function FloorPlanScreen({ onManageTable }: { onManageTable: (tableId: string | null) => void }) {
  const wedding = useWedding()
  const tables = useTables()
  const blocks = useFloorBlocks()
  const guests = useGuests()
  const arrivals = useArrivals()
  const toast = useToast()

  const [editMode, setEditMode] = useState(false)
  const [boardMode, setBoardMode] = useState<BoardMode>('rencana')
  const [zoom, setZoom] = useState(1)
  const [selected, setSelected] = useState<SelectedItem>(null)
  const [inspectingTableId, setInspectingTableId] = useState<string | 'unassigned' | null>(null)
  const [confirmArrange, setConfirmArrange] = useState(false)

  // Posisi optimis sesaat setelah lepas geser agar tidak berkedip menunggu IndexedDB
  const [optimisticPos, setOptimisticPos] = useState<Record<string, { x: number; y: number }>>({})

  const viewportRef = useRef<HTMLDivElement>(null)
  const dragRef = useRef<DragSession | null>(null)
  const suppressClickRef = useRef(false)

  // Pastikan setiap meja yang belum punya x/y disimpan ke slot grid otomatis
  const hasUnpositioned = tables.some((t) => typeof t.x !== 'number' || typeof t.y !== 'number')
  useEffect(() => {
    if (hasUnpositioned) {
      void ensureTablePositions()
    }
  }, [hasUnpositioned, tables.length])

  // Bersihkan posisi optimis begitu nilai dari IndexedDB sudah sama
  useEffect(() => {
    setOptimisticPos((prev) => {
      const keys = Object.keys(prev)
      if (!keys.length) return prev
      const next = { ...prev }
      let changed = false
      for (const k of keys) {
        const [kind, id] = k.split(':')
        const item = kind === 'table' ? tables.find((t) => t.id === id) : blocks.find((b) => b.id === id)
        if (!item || (item.x === next[k].x && item.y === next[k].y)) {
          delete next[k]
          changed = true
        }
      }
      return changed ? next : prev
    })
  }, [tables, blocks])

  const stats = useMemo(() => computeStats(guests, arrivals), [guests, arrivals])

  const { tableMetrics, unassignedSummary, totalCapacity, seatedPeople } = useMemo(() => {
    const byTable = new Map<string, typeof guests>()
    const unassigned: typeof guests = []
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
      { guests: typeof guests; planned: number; arrived: number; stillExpected: number; hasVip: boolean }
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

    let uPlanned = 0
    let uArrived = 0
    let uExpected = 0
    for (const g of unassigned) {
      const a = stats.arrivedByGuest.get(g.id) ?? 0
      uPlanned += g.peopleInvited
      uArrived += a
      uExpected += Math.max(0, g.peopleInvited - a)
    }

    return {
      tableMetrics: metrics,
      unassignedSummary: { guests: unassigned, plannedPeople: uPlanned, arrivedPeople: uArrived, stillExpected: uExpected },
      totalCapacity: tables.reduce((s, t) => s + t.capacity, 0),
      seatedPeople: seated,
    }
  }, [guests, tables, stats.arrivedByGuest])

  // Koordinat terhitung untuk seluruh meja & blok (termasuk fallback sinkron bila x/y belum tersimpan)
  const resolvedTables = useMemo(() => {
    return tables.map((t, idx) => {
      const opt = optimisticPos[`table:${t.id}`]
      const fallback = gridPositionForIndex(idx)
      const x = opt?.x ?? (typeof t.x === 'number' ? t.x : fallback.x)
      const y = opt?.y ?? (typeof t.y === 'number' ? t.y : fallback.y)
      return { table: t, x, y }
    })
  }, [tables, optimisticPos])

  const resolvedBlocks = useMemo(() => {
    return blocks.map((b) => {
      const opt = optimisticPos[`block:${b.id}`]
      return { block: b, x: opt?.x ?? b.x, y: opt?.y ?? b.y }
    })
  }, [blocks, optimisticPos])

  // Ukuran kanvas menyesuaikan posisi terjauh agar meja ke-30+ tetap leluasa digeser
  const canvasSize = useMemo(() => {
    let maxRight = 1120
    let maxBottom = 720
    for (const { table, x, y } of resolvedTables) {
      const sz = getTableNodeSize(table.shape)
      maxRight = Math.max(maxRight, x + sz.w + 160)
      maxBottom = Math.max(maxBottom, y + sz.h + 160)
    }
    for (const { block, x, y } of resolvedBlocks) {
      maxRight = Math.max(maxRight, x + block.width + 160)
      maxBottom = Math.max(maxBottom, y + block.height + 160)
    }
    return { width: snapToGrid(maxRight), height: snapToGrid(maxBottom) }
  }, [resolvedTables, resolvedBlocks])

  // Penanganan geser halus berbasis Pointer Events + setPointerCapture (tanpa setState per frame)
  const startDrag = (type: 'table' | 'block', id: string, origX: number, origY: number) => (e: React.PointerEvent<HTMLDivElement>) => {
    if (!editMode) return
    if (e.button !== 0 && e.pointerType === 'mouse') return
    if (dragRef.current) return // Abaikan sentuhan jari kedua saat sedang menggeser

    e.stopPropagation()
    const el = e.currentTarget
    el.setPointerCapture(e.pointerId)

    dragRef.current = {
      pointerId: e.pointerId,
      type,
      id,
      startClientX: e.clientX,
      startClientY: e.clientY,
      origX,
      origY,
      currentX: origX,
      currentY: origY,
      moved: false,
      el,
    }
    setSelected({ type, id })
  }

  const handleCanvasPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const sess = dragRef.current
    if (!sess || e.pointerId !== sess.pointerId) return

    const rawDist = Math.hypot(e.clientX - sess.startClientX, e.clientY - sess.startClientY)
    if (!sess.moved && rawDist < 6) return
    sess.moved = true

    const dx = (e.clientX - sess.startClientX) / zoom
    const dy = (e.clientY - sess.startClientY) / zoom
    const nextX = snapToGrid(sess.origX + dx)
    const nextY = snapToGrid(sess.origY + dy)
    sess.currentX = nextX
    sess.currentY = nextY
    sess.el.style.transform = `translate3d(${nextX - sess.origX}px, ${nextY - sess.origY}px, 0)`
  }

  const finishDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    const sess = dragRef.current
    if (!sess || e.pointerId !== sess.pointerId) return
    dragRef.current = null
    try {
      if (sess.el.hasPointerCapture(e.pointerId)) sess.el.releasePointerCapture(e.pointerId)
    } catch {
      /* abaikan */
    }

    if (sess.moved) {
      suppressClickRef.current = true
      setTimeout(() => {
        suppressClickRef.current = false
      }, 60)

      const { type, id, currentX, currentY } = sess
      setOptimisticPos((prev) => ({ ...prev, [`${type}:${id}`]: { x: currentX, y: currentY } }))
      sess.el.style.transform = ''

      if (type === 'table') {
        void updateTablePosition(id, currentX, currentY)
      } else {
        void updateFloorBlock(id, { x: currentX, y: currentY })
      }
    } else {
      sess.el.style.transform = ''
    }
  }

  const handleAddPresetBlock = async (preset: (typeof BLOCK_PRESETS)[number]) => {
    const vp = viewportRef.current
    let targetX = 288
    let targetY = 64
    if (vp) {
      const centerX = (vp.scrollLeft + vp.clientWidth / 2) / zoom - preset.width / 2
      const centerY = (vp.scrollTop + vp.clientHeight / 3) / zoom - preset.height / 2
      targetX = snapToGrid(Math.max(32, centerX))
      targetY = snapToGrid(Math.max(32, centerY))
    }
    const id = await addFloorBlock({
      label: preset.label,
      kind: preset.kind,
      x: targetX,
      y: targetY,
      width: preset.width,
      height: preset.height,
    })
    setSelected({ type: 'block', id })
    toast(`Blok "${preset.label}" ditambahkan ke denah`)
  }

  const handleDeleteBlock = async (b: FloorBlock) => {
    setSelected(null)
    await deleteFloorBlock(b.id)
    toast(`Blok "${b.label}" dihapus`, {
      label: 'Batalkan',
      run: async () => {
        const newBlockId = await addFloorBlock({
          label: b.label,
          kind: b.kind,
          x: b.x,
          y: b.y,
          width: b.width,
          height: b.height,
        })
        setSelected({ type: 'block', id: newBlockId })
      },
    })
  }

  const stepZoom = (dir: -1 | 1) => {
    setZoom((z) => {
      const idx = ZOOM_STEPS.findIndex((s) => Math.abs(s - z) < 0.02)
      const cur = idx === -1 ? ZOOM_STEPS.indexOf(1) : idx
      const next = Math.min(ZOOM_STEPS.length - 1, Math.max(0, cur + dir))
      return ZOOM_STEPS[next]
    })
  }

  const resetView = () => {
    setZoom(1)
    viewportRef.current?.scrollTo({ left: 0, top: 0, behavior: 'smooth' })
  }

  const selectedTable = selected?.type === 'table' ? tables.find((t) => t.id === selected.id) ?? null : null
  const selectedBlock = selected?.type === 'block' ? blocks.find((b) => b.id === selected.id) ?? null : null

  const inspectTarget: InspectTarget | null = useMemo(() => {
    if (!inspectingTableId) return null
    if (inspectingTableId === 'unassigned') {
      return {
        table: null,
        guests: unassignedSummary.guests,
        plannedPeople: unassignedSummary.plannedPeople,
        arrivedPeople: unassignedSummary.arrivedPeople,
        stillExpected: unassignedSummary.stillExpected,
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
  }, [inspectingTableId, tables, tableMetrics, unassignedSummary])

  return (
    <div className="print-unlock flex h-full min-h-0 flex-col gap-3">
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
            {unassignedSummary.guests.length > 0 && ` · Belum Ada Meja: ${unassignedSummary.guests.length} undangan (${unassignedSummary.plannedPeople} orang)`}
          </p>
          <SeatLegend mode={boardMode} />
        </div>
      </div>

      {/* Bilah kontrol utama */}
      <div className="no-print card flex flex-col gap-2.5 p-3">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          {/* Kiri: Kunci Denah vs Atur Tata Letak + Rencana vs Kehadiran */}
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="inline-flex items-center gap-1 rounded-2xl bg-subtle p-1" role="group" aria-label="Mode interaksi denah">
              <button
                type="button"
                aria-pressed={!editMode}
                onClick={() => {
                  setEditMode(false)
                  setSelected(null)
                }}
                className={`inline-flex min-h-[42px] select-none items-center gap-1.5 rounded-xl px-3.5 text-sm font-semibold transition-colors ${
                  !editMode ? 'bg-surface text-primary-text shadow-soft' : 'text-mute hover:text-ink'
                }`}
              >
                <Lock size={16} aria-hidden /> Kunci Denah
              </button>
              <button
                type="button"
                aria-pressed={editMode}
                onClick={() => setEditMode(true)}
                className={`inline-flex min-h-[42px] select-none items-center gap-1.5 rounded-xl px-3.5 text-sm font-semibold transition-colors ${
                  editMode ? 'bg-primary-solid text-white shadow-soft' : 'text-mute hover:text-ink'
                }`}
              >
                <Move size={16} aria-hidden /> Atur Tata Letak
              </button>
            </div>

            <div className="inline-flex items-center gap-1 rounded-2xl bg-subtle p-1" role="group" aria-label="Mode data kursi">
              <button
                type="button"
                aria-pressed={boardMode === 'rencana'}
                onClick={() => setBoardMode('rencana')}
                className={`min-h-[42px] select-none rounded-xl px-3.5 text-sm font-semibold transition-colors ${
                  boardMode === 'rencana' ? 'bg-surface text-primary-text shadow-soft' : 'text-mute hover:text-ink'
                }`}
              >
                Rencana
              </button>
              <button
                type="button"
                aria-pressed={boardMode === 'kehadiran'}
                onClick={() => setBoardMode('kehadiran')}
                className={`min-h-[42px] select-none rounded-xl px-3.5 text-sm font-semibold transition-colors ${
                  boardMode === 'kehadiran' ? 'bg-surface text-primary-text shadow-soft' : 'text-mute hover:text-ink'
                }`}
              >
                Kehadiran
              </button>
            </div>
          </div>

          {/* Kanan: Belum ada meja, Zoom, Cetak */}
          <div className="flex flex-wrap items-center gap-2">
            {unassignedSummary.guests.length > 0 && (
              <button
                type="button"
                onClick={() => setInspectingTableId('unassigned')}
                className="inline-flex min-h-[42px] select-none items-center gap-1.5 rounded-xl border border-warn-text/40 bg-warn-bg px-3 text-xs font-bold tabular-nums text-warn-text transition-transform active:scale-95"
              >
                Belum Ada Meja: {unassignedSummary.plannedPeople} org
              </button>
            )}

            <div className="inline-flex items-center gap-1 rounded-xl border border-line bg-surface p-1" role="group" aria-label="Kontrol perbesaran">
              <button
                type="button"
                onClick={() => stepZoom(-1)}
                disabled={zoom <= ZOOM_STEPS[0]}
                aria-label="Perkecil denah"
                className="flex h-9 w-9 select-none items-center justify-center rounded-lg text-ink hover:bg-subtle disabled:opacity-40"
              >
                <ZoomOut size={17} aria-hidden />
              </button>
              <button
                type="button"
                onClick={resetView}
                aria-label="Atur ulang perbesaran ke 100 persen"
                className="min-w-[3.6rem] select-none rounded-lg px-2 py-1 text-center text-xs font-bold tabular-nums text-ink hover:bg-subtle"
              >
                {Math.round(zoom * 100)}%
              </button>
              <button
                type="button"
                onClick={() => stepZoom(1)}
                disabled={zoom >= ZOOM_STEPS[ZOOM_STEPS.length - 1]}
                aria-label="Perbesar denah"
                className="flex h-9 w-9 select-none items-center justify-center rounded-lg text-ink hover:bg-subtle disabled:opacity-40"
              >
                <ZoomIn size={17} aria-hidden />
              </button>
            </div>

            <button type="button" className="btn-soft !min-h-[42px] !px-3.5 text-sm" onClick={() => window.print()}>
              <Printer size={17} aria-hidden /> Cetak
            </button>
          </div>
        </div>

        {/* Legenda warna kursi 1 baris + petunjuk singkat */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line/70 pt-2">
          <SeatLegend mode={boardMode} />
          <p className="text-xs text-mute">
            {editMode
              ? 'Geser meja atau blok untuk menata (otomatis menempel ke grid 16px). Ketuk item untuk mengubah bentuk/ukuran.'
              : 'Mode aman: ketuk meja mana pun untuk melihat daftar tamu, catatan, dan status kehadiran.'}
          </p>
        </div>

        {/* Bilah alat tambah blok & rapikan otomatis saat mode Atur Tata Letak aktif */}
        {editMode && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-subtle p-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="px-2 text-xs font-bold text-mute">+ Tambah Blok:</span>
              {BLOCK_PRESETS.map((p) => {
                const Icon = p.Icon
                return (
                  <button
                    key={p.label}
                    type="button"
                    onClick={() => handleAddPresetBlock(p)}
                    className="inline-flex min-h-[38px] select-none items-center gap-1.5 rounded-lg border border-line bg-surface px-3 text-xs font-semibold text-ink transition-transform hover:bg-canvas active:scale-95"
                  >
                    <Icon size={14} /> {p.label}
                  </button>
                )
              })}
            </div>

            {tables.length > 0 && (
              <button
                type="button"
                onClick={() => setConfirmArrange(true)}
                className="inline-flex min-h-[38px] select-none items-center gap-1.5 rounded-lg border border-line bg-surface px-3 text-xs font-semibold text-ink hover:bg-canvas active:scale-95"
              >
                <LayoutGrid size={14} aria-hidden /> Rapikan Otomatis
              </button>
            )}
          </div>
        )}

        {/* Bilah kustomisasi item terpilih (Meja atau Blok) saat Atur Tata Letak aktif */}
        {editMode && selectedTable && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-primary-solid/40 bg-primary-bg/50 px-3.5 py-2">
            <div className="flex flex-wrap items-center gap-3">
              <span className="text-sm font-bold text-primary-text">Meja: {selectedTable.name}</span>
              <div className="inline-flex items-center gap-1 rounded-xl bg-surface p-1 shadow-soft" role="group" aria-label="Bentuk meja">
                <button
                  type="button"
                  aria-pressed={(selectedTable.shape ?? 'round') === 'round'}
                  onClick={() => updateTableShape(selectedTable.id, 'round')}
                  className={`inline-flex min-h-[36px] select-none items-center gap-1.5 rounded-lg px-3 text-xs font-bold transition-colors ${
                    (selectedTable.shape ?? 'round') === 'round' ? 'bg-primary-solid text-white' : 'text-ink hover:bg-subtle'
                  }`}
                >
                  <Circle size={14} aria-hidden /> Bundar
                </button>
                <button
                  type="button"
                  aria-pressed={selectedTable.shape === 'rect'}
                  onClick={() => updateTableShape(selectedTable.id, 'rect')}
                  className={`inline-flex min-h-[36px] select-none items-center gap-1.5 rounded-lg px-3 text-xs font-bold transition-colors ${
                    selectedTable.shape === 'rect' ? 'bg-primary-solid text-white' : 'text-ink hover:bg-subtle'
                  }`}
                >
                  <RectangleHorizontal size={14} aria-hidden /> Persegi
                </button>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => onManageTable(selectedTable.id)}
                className="btn-soft !min-h-[36px] !px-3 text-xs"
              >
                Kelola Tamu di Meja Ini
              </button>
              <button
                type="button"
                onClick={() => setSelected(null)}
                aria-label="Tutup pengaturan meja"
                className="flex h-9 w-9 items-center justify-center rounded-lg border border-line bg-surface text-ink hover:bg-subtle"
              >
                <X size={16} aria-hidden />
              </button>
            </div>
          </div>
        )}

        {editMode && selectedBlock && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-primary-solid/40 bg-primary-bg/50 px-3.5 py-2">
            <div className="flex flex-wrap items-center gap-2.5">
              <label className="text-xs font-bold text-primary-text" htmlFor="block-label-input">
                Label:
              </label>
              <input
                id="block-label-input"
                type="text"
                value={selectedBlock.label}
                onChange={(e) => updateFloorBlock(selectedBlock.id, { label: e.target.value })}
                className="h-9 w-44 rounded-lg border border-line bg-surface px-3 text-sm font-semibold text-ink"
                placeholder="Nama area…"
              />

              <span className="ml-1 text-xs font-bold text-primary-text">Ukuran:</span>
              <div className="inline-flex items-center gap-1 rounded-lg bg-surface p-0.5 border border-line">
                {BLOCK_SIZE_PRESETS.map((sz) => {
                  const isVertical = selectedBlock.height > selectedBlock.width
                  const targetW = isVertical ? sz.height : sz.width
                  const targetH = isVertical ? sz.width : sz.height
                  const activePreset = Math.abs(selectedBlock.width - targetW) <= 16 && Math.abs(selectedBlock.height - targetH) <= 16
                  return (
                    <button
                      key={sz.id}
                      type="button"
                      onClick={() => updateFloorBlock(selectedBlock.id, { width: targetW, height: targetH })}
                      className={`min-h-[32px] select-none rounded-md px-2.5 text-xs font-semibold ${
                        activePreset ? 'bg-primary-solid text-white' : 'text-ink hover:bg-subtle'
                      }`}
                    >
                      {sz.label}
                    </button>
                  )
                })}
              </div>

              <div className="inline-flex items-center gap-1 rounded-lg border border-line bg-surface px-2 py-0.5 text-xs font-semibold tabular-nums text-ink">
                <span>L</span>
                <button
                  type="button"
                  aria-label="Kurangi lebar blok"
                  onClick={() => updateFloorBlock(selectedBlock.id, { width: Math.max(64, selectedBlock.width - 32) })}
                  className="flex h-7 w-7 items-center justify-center rounded hover:bg-subtle"
                >
                  <Minus size={13} aria-hidden />
                </button>
                <span>{selectedBlock.width}</span>
                <button
                  type="button"
                  aria-label="Tambah lebar blok"
                  onClick={() => updateFloorBlock(selectedBlock.id, { width: Math.min(800, selectedBlock.width + 32) })}
                  className="flex h-7 w-7 items-center justify-center rounded hover:bg-subtle"
                >
                  <Plus size={13} aria-hidden />
                </button>
              </div>

              <div className="inline-flex items-center gap-1 rounded-lg border border-line bg-surface px-2 py-0.5 text-xs font-semibold tabular-nums text-ink">
                <span>T</span>
                <button
                  type="button"
                  aria-label="Kurangi tinggi blok"
                  onClick={() => updateFloorBlock(selectedBlock.id, { height: Math.max(48, selectedBlock.height - 16) })}
                  className="flex h-7 w-7 items-center justify-center rounded hover:bg-subtle"
                >
                  <Minus size={13} aria-hidden />
                </button>
                <span>{selectedBlock.height}</span>
                <button
                  type="button"
                  aria-label="Tambah tinggi blok"
                  onClick={() => updateFloorBlock(selectedBlock.id, { height: Math.min(800, selectedBlock.height + 16) })}
                  className="flex h-7 w-7 items-center justify-center rounded hover:bg-subtle"
                >
                  <Plus size={13} aria-hidden />
                </button>
              </div>

              <button
                type="button"
                title="Tukar lebar dan tinggi (mendatar / tegak)"
                onClick={() => updateFloorBlock(selectedBlock.id, { width: selectedBlock.height, height: selectedBlock.width })}
                className="inline-flex h-8 select-none items-center gap-1 rounded-lg border border-line bg-surface px-2.5 text-xs font-semibold text-ink hover:bg-subtle"
              >
                <ArrowLeftRight size={13} aria-hidden /> Putar
              </button>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => handleDeleteBlock(selectedBlock)}
                className="btn-danger !min-h-[36px] !px-3 text-xs"
              >
                <Trash2 size={14} aria-hidden /> Hapus Blok
              </button>
              <button
                type="button"
                onClick={() => setSelected(null)}
                aria-label="Tutup pengaturan blok"
                className="flex h-9 w-9 items-center justify-center rounded-lg border border-line bg-surface text-ink hover:bg-subtle"
              >
                <X size={16} aria-hidden />
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Area Kanvas Denah */}
      {tables.length === 0 && blocks.length === 0 ? (
        <div className="flex flex-1 items-center justify-center">
          <EmptyState
            title="Denah masih kosong"
            hint="Setiap meja yang Anda buat di tab Meja akan otomatis muncul di sini. Anda juga bisa memuat Data Contoh di Pengaturan atau mengaktifkan Atur Tata Letak untuk menambah blok Pelaminan."
          >
            <button type="button" className="btn-primary" onClick={() => onManageTable(null)}>
              Buka Tab Meja
            </button>
            <button type="button" className="btn-soft" onClick={() => setEditMode(true)}>
              <Move size={18} aria-hidden /> Atur Tata Letak
            </button>
          </EmptyState>
        </div>
      ) : (
        <div
          ref={viewportRef}
          className="floor-viewport card relative min-h-0 flex-1 overflow-auto bg-canvas/70 [overscroll-behavior:contain]"
          onClick={(e) => {
            if (e.target === e.currentTarget && editMode) setSelected(null)
          }}
        >
          <div
            className="floor-zoom-sizer relative"
            style={{
              width: canvasSize.width * zoom,
              height: canvasSize.height * zoom,
            }}
          >
            <div
              onPointerMove={handleCanvasPointerMove}
              onPointerUp={finishDrag}
              onPointerCancel={finishDrag}
              onClick={(e) => {
                if (e.target === e.currentTarget && editMode) setSelected(null)
              }}
              style={{
                width: canvasSize.width,
                height: canvasSize.height,
                transform: `scale(${zoom})`,
                transformOrigin: '0 0',
                backgroundImage: editMode ? 'radial-gradient(circle, var(--border-soft) 1.35px, transparent 1.35px)' : undefined,
                backgroundSize: editMode ? '16px 16px' : undefined,
              }}
              className="floor-stage relative"
            >
              {/* Blok ruangan (Pelaminan, Pintu Masuk, Prasmanan, dll.) */}
              {resolvedBlocks.map(({ block, x, y }) => (
                <FloorBlockNode
                  key={block.id}
                  block={block}
                  x={x}
                  y={y}
                  editMode={editMode}
                  selected={editMode && selected?.type === 'block' && selected.id === block.id}
                  onPointerDown={startDrag('block', block.id, x, y)}
                  onClick={() => {
                    if (suppressClickRef.current) return
                    if (editMode) setSelected({ type: 'block', id: block.id })
                  }}
                />
              ))}

              {/* Node meja otomatis sinkron dari IndexedDB */}
              {resolvedTables.map(({ table, x, y }) => {
                const m = tableMetrics.get(table.id)
                return (
                  <FloorTableNode
                    key={table.id}
                    table={table}
                    x={x}
                    y={y}
                    planned={m?.planned ?? 0}
                    arrived={m?.arrived ?? 0}
                    stillExpected={m?.stillExpected ?? 0}
                    hasVip={m?.hasVip ?? false}
                    mode={boardMode}
                    editMode={editMode}
                    selected={editMode && selected?.type === 'table' && selected.id === table.id}
                    onPointerDown={startDrag('table', table.id, x, y)}
                    onClick={() => {
                      if (suppressClickRef.current) return
                      if (editMode) {
                        setSelected({ type: 'table', id: table.id })
                      } else {
                        setInspectingTableId(table.id)
                      }
                    }}
                  />
                )
              })}
            </div>
          </div>

          {/* Tombol cepat reset zoom bila sedang diperbesar/diperkecil */}
          {Math.abs(zoom - 1) > 0.02 && (
            <button
              type="button"
              onClick={resetView}
              className="no-print btn-soft fixed bottom-7 right-7 z-30 !min-h-[42px] !px-3.5 text-xs shadow-soft"
            >
              <RotateCcw size={15} aria-hidden /> Reset Pandangan (100%)
            </button>
          )}
        </div>
      )}

      {/* Modal inspeksi tamu saat meja diketuk di mode Kunci Denah */}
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

      {/* Konfirmasi Rapikan Otomatis */}
      {confirmArrange && (
        <ConfirmDialog
          title="Rapikan posisi meja otomatis?"
          confirmLabel="Ya, Rapikan Meja"
          message="Semua meja akan disusun ulang ke dalam baris-baris grid yang rapi. Blok fasilitas seperti Pelaminan atau Pintu Masuk tidak akan berubah posisi."
          onClose={() => setConfirmArrange(false)}
          onConfirm={async () => {
            await autoArrangeTables()
            toast('Semua meja telah dirapikan secara otomatis')
          }}
        />
      )}
    </div>
  )
}
