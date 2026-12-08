import { useEffect, useRef, useState } from 'react'
import {
  Armchair,
  Building2,
  Camera,
  Check,
  ChevronDown,
  Circle,
  ClipboardCheck,
  Crown,
  DoorOpen,
  FlipHorizontal2,
  FlipVertical2,
  Hand,
  Lock,
  MapPin,
  Minus,
  MousePointer2,
  Plus,
  RectangleHorizontal,
  RotateCw,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Unlock,
  Utensils,
} from 'lucide-react'
import type {
  BulkFloorAddSpec,
  ChairKind,
  FloorBlockKind,
  FloorElementType,
  TableShape,
} from '../../data/repository'

type ActiveDockMenu = 'meja' | 'kursi' | 'fasilitas' | 'alat' | null

const FACILITY_ITEMS: {
  label: string
  kind: FloorBlockKind
  width: number
  height: number
  Icon: React.ComponentType<{ size?: number; className?: string }>
}[] = [
  { label: 'Pelaminan', kind: 'stage', width: 400, height: 96, Icon: Crown },
  { label: 'Prasmanan', kind: 'catering', width: 200, height: 320, Icon: Utensils },
  { label: 'Pintu Masuk', kind: 'entrance', width: 240, height: 64, Icon: DoorOpen },
  { label: 'Panggung Musik', kind: 'stage', width: 304, height: 88, Icon: Sparkles },
  { label: 'Meja Registrasi', kind: 'entrance', width: 232, height: 64, Icon: ClipboardCheck },
  { label: 'Photo Booth', kind: 'custom', width: 216, height: 80, Icon: Camera },
]

const AREA_PRESETS = ['Area VIP', 'Keluarga', 'Rekan Kerja', 'Sahabat']

/**
 * Dock Bawah Modular ala Figma untuk Mode "Atur Denah":
 * Memisahkan penambahan elemen ke dalam 3 kategori fokus yang jernih (+ Meja, + Kursi, + Fasilitas & Area),
 * ditambah kontrol langsung objek terpilih (Putar 90°, Balik Horizontal, Balik Vertikal, Kunci, Hapus).
 */
export default function ModularCreationDock({
  pointerTool,
  canvasLocked,
  selectedCount,
  selectionLocked,
  freeRotateEnabled,
  canAutoArrange,
  onSelectTool,
  onRunBulkAdd,
  onAddBlockElement,
  onRotate90,
  onFlipHorizontal,
  onFlipVertical,
  onToggleLockSelected,
  onDeleteSelected,
  onToggleFreeRotate,
  onAutoArrangeTables,
}: {
  pointerTool: 'select' | 'pan'
  canvasLocked: boolean
  selectedCount: number
  selectionLocked: boolean
  freeRotateEnabled: boolean
  canAutoArrange: boolean
  onSelectTool: (tool: 'select' | 'pan') => void
  onRunBulkAdd: (spec: Omit<BulkFloorAddSpec, 'originX' | 'originY'>) => Promise<void>
  onAddBlockElement: (input: {
    label: string
    elementType: FloorElementType
    kind: FloorBlockKind
    width: number
    height: number
  }) => Promise<void>
  onRotate90: () => void
  onFlipHorizontal: () => void
  onFlipVertical: () => void
  onToggleLockSelected: () => void
  onDeleteSelected: () => void
  onToggleFreeRotate: () => void
  onAutoArrangeTables: () => Promise<void>
}) {
  const [openMenu, setOpenMenu] = useState<ActiveDockMenu>(null)
  const dockRef = useRef<HTMLDivElement>(null)

  // State pembuat Meja kustom
  const [tShape, setTShape] = useState<TableShape>('round')
  const [tChairKind, setTChairKind] = useState<ChairKind>('single')
  const [tUnitCount, setTUnitCount] = useState(8)
  const [tLongSeats, setTLongSeats] = useState(3)
  const [tName, setTName] = useState('')

  // State pembuat Kursi mandiri kustom
  const [cKind, setCKind] = useState<ChairKind>('sofa')
  const [cUnitCount, setCUnitCount] = useState(1)
  const [cLongSeats, setCLongSeats] = useState(3)

  // State tab Fasilitas vs Area
  const [blockTab, setBlockTab] = useState<'fasilitas' | 'area'>('fasilitas')
  const [customBlockName, setCustomBlockName] = useState('')

  // Konfirmasi rapikan grid
  const [confirmGrid, setConfirmGrid] = useState(false)

  useEffect(() => {
    if (!openMenu) return
    const onDown = (e: PointerEvent) => {
      if (dockRef.current && !dockRef.current.contains(e.target as Node)) {
        setOpenMenu(null)
      }
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpenMenu(null)
    }
    window.addEventListener('pointerdown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('pointerdown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [openMenu])

  const toggleMenu = (m: Exclude<ActiveDockMenu, null>) => {
    setConfirmGrid(false)
    setOpenMenu((cur) => (cur === m ? null : m))
  }

  const totalTableSeats = tChairKind === 'sofa' ? tUnitCount * tLongSeats : tUnitCount
  const popoverScrollClass =
    'max-h-[max(180px,min(calc(100dvh-14.5rem),420px))] overflow-y-auto [overscroll-behavior:contain]'

  return (
    <div
      ref={dockRef}
      data-floor-overlay
      onPointerDown={(e) => e.stopPropagation()}
      onWheel={(e) => e.stopPropagation()}
      className="no-print absolute bottom-3 left-1/2 z-40 flex max-w-[calc(100%-1.5rem)] -translate-x-1/2 items-center gap-1.5 rounded-2xl border border-line bg-surface/95 p-1.5 shadow-soft backdrop-blur-sm"
    >
      {/* 1. ALAT KURSOR: PILIH (V) vs GESER (H) */}
      <div className="inline-flex shrink-0 items-center gap-0.5 rounded-xl bg-subtle p-0.5" role="group" aria-label="Alat kursor">
        <button
          type="button"
          aria-pressed={pointerTool === 'select' || canvasLocked}
          onClick={() => onSelectTool('select')}
          title="Alat Pilih & Kotak Multi-Select (V)"
          className={`inline-flex h-9 items-center gap-1 rounded-lg px-2.5 text-xs font-bold transition-colors ${
            pointerTool === 'select' || canvasLocked
              ? 'bg-surface text-primary-text shadow-soft'
              : 'text-mute hover:text-ink'
          }`}
        >
          <MousePointer2 size={14} aria-hidden />
          <span className="hidden sm:inline">Pilih</span>
        </button>
        <button
          type="button"
          disabled={canvasLocked}
          aria-pressed={!canvasLocked && pointerTool === 'pan'}
          onClick={() => onSelectTool('pan')}
          title={canvasLocked ? 'Kanvas sedang dikunci' : 'Alat Geser Kanvas (H / Spasi)'}
          className={`inline-flex h-9 items-center gap-1 rounded-lg px-2.5 text-xs font-bold transition-colors disabled:opacity-35 ${
            !canvasLocked && pointerTool === 'pan'
              ? 'bg-surface text-primary-text shadow-soft'
              : 'text-mute hover:text-ink'
          }`}
        >
          <Hand size={14} aria-hidden />
          <span className="hidden sm:inline">Geser</span>
        </button>
      </div>

      <span className="h-6 w-px shrink-0 bg-line" aria-hidden />

      {/* 2. KATEGORI MODULAR 1: + MEJA */}
      <div className="relative shrink-0">
        <button
          type="button"
          aria-expanded={openMenu === 'meja'}
          onClick={() => toggleMenu('meja')}
          className={`inline-flex h-9 select-none items-center gap-1.5 rounded-xl px-3 text-xs font-bold transition-[transform,background-color,color] active:scale-[0.97] ${
            openMenu === 'meja'
              ? 'bg-primary-solid text-white shadow-soft'
              : 'bg-primary-bg text-primary-text hover:brightness-95'
          }`}
        >
          <Circle size={13} strokeWidth={2.5} aria-hidden />
          <span>Meja</span>
          <ChevronDown size={13} className={openMenu === 'meja' ? 'rotate-180 transition-transform' : 'transition-transform'} aria-hidden />
        </button>

        {openMenu === 'meja' && (
          <div
            className={`animate-pop absolute bottom-12 left-0 z-50 w-80 origin-bottom-left space-y-2.5 rounded-2xl border border-line bg-surface p-3 shadow-soft ${popoverScrollClass}`}
          >
            <div>
              <p className="mb-1.5 text-[10px] font-extrabold uppercase tracking-wider text-mute">
                Tambah Cepat
              </p>
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setOpenMenu(null)
                    void onRunBulkAdd({ includeTable: true, tableShape: 'round', chairCount: 8, chairKind: 'single' })
                  }}
                  className="flex items-center justify-between rounded-xl border border-line bg-canvas px-2.5 py-2 text-left text-xs font-bold text-ink transition-colors hover:border-primary-solid hover:bg-primary-bg/35 active:scale-[0.98]"
                >
                  <span>Bundar</span>
                  <span className="tabular-nums text-primary-text">8 kursi</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setOpenMenu(null)
                    void onRunBulkAdd({ includeTable: true, tableShape: 'round', chairCount: 10, chairKind: 'single' })
                  }}
                  className="flex items-center justify-between rounded-xl border border-line bg-canvas px-2.5 py-2 text-left text-xs font-bold text-ink transition-colors hover:border-primary-solid hover:bg-primary-bg/35 active:scale-[0.98]"
                >
                  <span>Bundar</span>
                  <span className="tabular-nums text-primary-text">10 kursi</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setOpenMenu(null)
                    void onRunBulkAdd({ includeTable: true, tableShape: 'rect', chairCount: 8, chairKind: 'single' })
                  }}
                  className="flex items-center justify-between rounded-xl border border-line bg-canvas px-2.5 py-2 text-left text-xs font-bold text-ink transition-colors hover:border-primary-solid hover:bg-primary-bg/35 active:scale-[0.98]"
                >
                  <span>Persegi</span>
                  <span className="tabular-nums text-primary-text">8 kursi</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setOpenMenu(null)
                    void onRunBulkAdd({ includeTable: true, tableShape: 'long', chairCount: 12, chairKind: 'single' })
                  }}
                  className="flex items-center justify-between rounded-xl border border-line bg-canvas px-2.5 py-2 text-left text-xs font-bold text-ink transition-colors hover:border-primary-solid hover:bg-primary-bg/35 active:scale-[0.98]"
                >
                  <span>Panjang</span>
                  <span className="tabular-nums text-primary-text">12 kursi</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setOpenMenu(null)
                    void onRunBulkAdd({
                      includeTable: true,
                      tableShape: 'rect',
                      chairCount: 2,
                      chairKind: 'sofa',
                      seatCountPerChair: 3,
                      preset: 'two_sides',
                    })
                  }}
                  className="flex items-center justify-between rounded-xl border border-line bg-canvas px-2.5 py-2 text-left text-xs font-bold text-ink transition-colors hover:border-primary-solid hover:bg-primary-bg/35 active:scale-[0.98]"
                >
                  <span>VIP Sofa</span>
                  <span className="tabular-nums text-primary-text">2×3D</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setOpenMenu(null)
                    void onRunBulkAdd({ includeTable: true, tableShape: tShape, chairCount: 0, chairKind: 'single' })
                  }}
                  className="flex items-center justify-between rounded-xl border border-dashed border-line bg-canvas px-2.5 py-2 text-left text-xs font-bold text-mute transition-colors hover:border-primary-solid hover:text-ink active:scale-[0.98]"
                >
                  <span>Meja Saja</span>
                  <span className="tabular-nums">0 kursi</span>
                </button>
              </div>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault()
                setOpenMenu(null)
                void onRunBulkAdd({
                  includeTable: true,
                  tableShape: tShape,
                  tableName: tName.trim() || undefined,
                  chairCount: tUnitCount,
                  chairKind: tChairKind,
                  seatCountPerChair: tChairKind === 'sofa' ? tLongSeats : 1,
                })
                setTName('')
              }}
              className="space-y-2 border-t border-line pt-2.5"
            >
              <div className="flex items-center justify-between">
                <p className="text-[10px] font-extrabold uppercase tracking-wider text-mute">Kustom</p>
                <span className="rounded-full bg-primary-bg px-2 py-0.5 text-[10px] font-bold tabular-nums text-primary-text">
                  {tUnitCount === 0 ? 'Tanpa kursi' : `${totalTableSeats} dudukan`}
                </span>
              </div>

              {/* Bentuk Meja */}
              <div className="grid grid-cols-3 gap-1 rounded-xl bg-subtle p-1">
                {(
                  [
                    { id: 'round', label: 'Bundar', Icon: Circle },
                    { id: 'rect', label: 'Persegi', Icon: RectangleHorizontal },
                    { id: 'long', label: 'Panjang', Icon: RectangleHorizontal },
                  ] as const
                ).map((sh) => {
                  const Icon = sh.Icon
                  return (
                    <button
                      key={sh.id}
                      type="button"
                      aria-pressed={tShape === sh.id}
                      onClick={() => setTShape(sh.id)}
                      className={`flex h-8 items-center justify-center gap-1 rounded-lg text-xs font-bold ${
                        tShape === sh.id ? 'bg-surface text-primary-text shadow-soft' : 'text-mute hover:text-ink'
                      }`}
                    >
                      <Icon size={11} aria-hidden /> {sh.label}
                    </button>
                  )
                })}
              </div>

              {/* Jenis Kursi */}
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  aria-pressed={tChairKind === 'single'}
                  onClick={() => {
                    setTChairKind('single')
                    if (tUnitCount > 0 && tUnitCount <= 3) setTUnitCount(8)
                  }}
                  className={`flex h-8 items-center justify-center rounded-xl border text-xs font-bold ${
                    tChairKind === 'single'
                      ? 'border-primary-solid bg-primary-bg text-primary-text'
                      : 'border-line bg-surface text-ink hover:bg-subtle'
                  }`}
                >
                  Kursi Biasa
                </button>
                <button
                  type="button"
                  aria-pressed={tChairKind === 'sofa'}
                  onClick={() => {
                    setTChairKind('sofa')
                    if (tUnitCount > 4) setTUnitCount(2)
                  }}
                  className={`flex h-8 items-center justify-center rounded-xl border text-xs font-bold ${
                    tChairKind === 'sofa'
                      ? 'border-primary-solid bg-primary-bg text-primary-text'
                      : 'border-line bg-surface text-ink hover:bg-subtle'
                  }`}
                >
                  Kursi Panjang
                </button>
              </div>

              {/* Stepper ringkas */}
              <div className="space-y-1.5 rounded-xl border border-line bg-canvas px-2.5 py-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-ink">
                    {tChairKind === 'sofa' ? 'Unit' : 'Jumlah Kursi'}
                  </span>
                  <div className="inline-flex items-center gap-1.5 font-bold tabular-nums">
                    <button
                      type="button"
                      onClick={() => setTUnitCount((n) => Math.max(0, n - 1))}
                      className="flex h-7 w-7 items-center justify-center rounded-lg border border-line bg-surface active:scale-95"
                      aria-label="Kurangi jumlah"
                    >
                      <Minus size={13} aria-hidden />
                    </button>
                    <span className="min-w-[1.75rem] text-center text-xs">{tUnitCount}</span>
                    <button
                      type="button"
                      onClick={() => setTUnitCount((n) => Math.min(60, n + 1))}
                      className="flex h-7 w-7 items-center justify-center rounded-lg border border-line bg-surface active:scale-95"
                      aria-label="Tambah jumlah"
                    >
                      <Plus size={13} aria-hidden />
                    </button>
                  </div>
                </div>

                {tChairKind === 'sofa' && tUnitCount > 0 && (
                  <div className="flex items-center justify-between border-t border-line/70 pt-1.5">
                    <span className="text-xs font-bold text-ink">Dudukan / Unit</span>
                    <div className="inline-flex items-center gap-1.5 font-bold tabular-nums">
                      <button
                        type="button"
                        onClick={() => setTLongSeats((s) => Math.max(2, s - 1))}
                        className="flex h-7 w-7 items-center justify-center rounded-lg border border-line bg-surface active:scale-95"
                        aria-label="Kurangi dudukan"
                      >
                        <Minus size={13} aria-hidden />
                      </button>
                      <span className="min-w-[1.75rem] text-center text-xs">{tLongSeats}</span>
                      <button
                        type="button"
                        onClick={() => setTLongSeats((s) => Math.min(10, s + 1))}
                        className="flex h-7 w-7 items-center justify-center rounded-lg border border-line bg-surface active:scale-95"
                        aria-label="Tambah dudukan"
                      >
                        <Plus size={13} aria-hidden />
                      </button>
                    </div>
                  </div>
                )}
              </div>

              <div className="flex gap-1.5">
                <input
                  type="text"
                  value={tName}
                  onChange={(e) => setTName(e.target.value)}
                  placeholder="Nama meja (opsional)…"
                  className="h-9 min-w-0 flex-1 rounded-xl border border-line bg-surface px-2.5 text-xs font-semibold text-ink outline-none focus:border-primary-solid"
                />
                <button
                  type="submit"
                  className="inline-flex h-9 shrink-0 items-center gap-1 rounded-xl bg-primary-solid px-3.5 text-xs font-bold text-white transition-transform hover:brightness-95 active:scale-[0.97]"
                >
                  <Plus size={14} aria-hidden /> Tambah
                </button>
              </div>
            </form>
          </div>
        )}
      </div>

      {/* 3. KATEGORI MODULAR 2: + KURSI / KURSI PANJANG */}
      <div className="relative shrink-0">
        <button
          type="button"
          aria-expanded={openMenu === 'kursi'}
          onClick={() => toggleMenu('kursi')}
          className={`inline-flex h-9 select-none items-center gap-1.5 rounded-xl border px-3 text-xs font-bold transition-[transform,background-color,color] active:scale-[0.97] ${
            openMenu === 'kursi'
              ? 'border-primary-solid bg-primary-solid text-white shadow-soft'
              : 'border-line bg-canvas text-ink hover:bg-subtle'
          }`}
        >
          <Armchair size={14} className={openMenu === 'kursi' ? 'text-white' : 'text-primary-text'} aria-hidden />
          <span>Kursi</span>
          <ChevronDown size={13} className={openMenu === 'kursi' ? 'rotate-180 transition-transform' : 'text-mute transition-transform'} aria-hidden />
        </button>

        {openMenu === 'kursi' && (
          <div
            className={`animate-pop absolute bottom-12 left-0 z-50 w-72 origin-bottom-left space-y-2.5 rounded-2xl border border-line bg-surface p-3 shadow-soft ${popoverScrollClass}`}
          >
            <div>
              <p className="mb-1.5 text-[10px] font-extrabold uppercase tracking-wider text-mute">
                Tambah Cepat
              </p>
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setOpenMenu(null)
                    void onRunBulkAdd({ includeTable: false, chairCount: 1, chairKind: 'single' })
                  }}
                  className="flex items-center justify-between rounded-xl border border-line bg-canvas px-2.5 py-2 text-left text-xs font-bold text-ink transition-colors hover:border-primary-solid hover:bg-primary-bg/35 active:scale-[0.98]"
                >
                  <span>1 Kursi</span>
                  <span className="tabular-nums text-primary-text">1D</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setOpenMenu(null)
                    void onRunBulkAdd({ includeTable: false, chairCount: 6, chairKind: 'single' })
                  }}
                  className="flex items-center justify-between rounded-xl border border-line bg-canvas px-2.5 py-2 text-left text-xs font-bold text-ink transition-colors hover:border-primary-solid hover:bg-primary-bg/35 active:scale-[0.98]"
                >
                  <span>Baris 6</span>
                  <span className="tabular-nums text-primary-text">6×1D</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setOpenMenu(null)
                    void onRunBulkAdd({
                      includeTable: false,
                      chairCount: 1,
                      chairKind: 'sofa',
                      seatCountPerChair: 2,
                    })
                  }}
                  className="flex items-center justify-between rounded-xl border border-line bg-canvas px-2.5 py-2 text-left text-xs font-bold text-ink transition-colors hover:border-primary-solid hover:bg-primary-bg/35 active:scale-[0.98]"
                >
                  <span>Sofa</span>
                  <span className="tabular-nums text-primary-text">2D</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setOpenMenu(null)
                    void onRunBulkAdd({
                      includeTable: false,
                      chairCount: 1,
                      chairKind: 'sofa',
                      seatCountPerChair: 3,
                    })
                  }}
                  className="flex items-center justify-between rounded-xl border border-line bg-canvas px-2.5 py-2 text-left text-xs font-bold text-ink transition-colors hover:border-primary-solid hover:bg-primary-bg/35 active:scale-[0.98]"
                >
                  <span>Sofa</span>
                  <span className="tabular-nums text-primary-text">3D</span>
                </button>
              </div>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault()
                setOpenMenu(null)
                void onRunBulkAdd({
                  includeTable: false,
                  chairCount: cUnitCount,
                  chairKind: cKind,
                  seatCountPerChair: cKind === 'sofa' ? cLongSeats : 1,
                })
              }}
              className="space-y-2 border-t border-line pt-2.5"
            >
              <p className="text-[10px] font-extrabold uppercase tracking-wider text-mute">Kustom</p>

              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  aria-pressed={cKind === 'single'}
                  onClick={() => setCKind('single')}
                  className={`flex h-8 items-center justify-center rounded-xl border text-xs font-bold ${
                    cKind === 'single'
                      ? 'border-primary-solid bg-primary-bg text-primary-text'
                      : 'border-line bg-surface text-ink hover:bg-subtle'
                  }`}
                >
                  Kursi Biasa
                </button>
                <button
                  type="button"
                  aria-pressed={cKind === 'sofa'}
                  onClick={() => setCKind('sofa')}
                  className={`flex h-8 items-center justify-center rounded-xl border text-xs font-bold ${
                    cKind === 'sofa'
                      ? 'border-primary-solid bg-primary-bg text-primary-text'
                      : 'border-line bg-surface text-ink hover:bg-subtle'
                  }`}
                >
                  Kursi Panjang
                </button>
              </div>

              <div className="space-y-1.5 rounded-xl border border-line bg-canvas px-2.5 py-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-ink">Jumlah Unit</span>
                  <div className="inline-flex items-center gap-1.5 font-bold tabular-nums">
                    <button
                      type="button"
                      onClick={() => setCUnitCount((n) => Math.max(1, n - 1))}
                      className="flex h-7 w-7 items-center justify-center rounded-lg border border-line bg-surface active:scale-95"
                      aria-label="Kurangi unit kursi"
                    >
                      <Minus size={13} aria-hidden />
                    </button>
                    <span className="min-w-[1.75rem] text-center text-xs">{cUnitCount}</span>
                    <button
                      type="button"
                      onClick={() => setCUnitCount((n) => Math.min(30, n + 1))}
                      className="flex h-7 w-7 items-center justify-center rounded-lg border border-line bg-surface active:scale-95"
                      aria-label="Tambah unit kursi"
                    >
                      <Plus size={13} aria-hidden />
                    </button>
                  </div>
                </div>

                {cKind === 'sofa' && (
                  <div className="flex items-center justify-between border-t border-line/70 pt-1.5">
                    <span className="text-xs font-bold text-ink">Dudukan / Unit</span>
                    <div className="inline-flex items-center gap-1.5 font-bold tabular-nums">
                      <button
                        type="button"
                        onClick={() => setCLongSeats((s) => Math.max(2, s - 1))}
                        className="flex h-7 w-7 items-center justify-center rounded-lg border border-line bg-surface active:scale-95"
                        aria-label="Kurangi dudukan kursi panjang"
                      >
                        <Minus size={13} aria-hidden />
                      </button>
                      <span className="min-w-[1.75rem] text-center text-xs">{cLongSeats}</span>
                      <button
                        type="button"
                        onClick={() => setCLongSeats((s) => Math.min(10, s + 1))}
                        className="flex h-7 w-7 items-center justify-center rounded-lg border border-line bg-surface active:scale-95"
                        aria-label="Tambah dudukan kursi panjang"
                      >
                        <Plus size={13} aria-hidden />
                      </button>
                    </div>
                  </div>
                )}
              </div>

              <button
                type="submit"
                className="btn-primary !min-h-[38px] w-full text-xs"
              >
                <Plus size={14} aria-hidden />
                {cKind === 'sofa'
                  ? `Tambah ${cUnitCount} Sofa (${cLongSeats}D)`
                  : `Tambah ${cUnitCount} Kursi`}
              </button>
            </form>
          </div>
        )}
      </div>

      {/* 4. KATEGORI MODULAR 3: + FASILITAS & AREA */}
      <div className="relative shrink-0">
        <button
          type="button"
          aria-expanded={openMenu === 'fasilitas'}
          onClick={() => toggleMenu('fasilitas')}
          className={`inline-flex h-9 select-none items-center gap-1.5 rounded-xl border px-3 text-xs font-bold transition-[transform,background-color,color] active:scale-[0.97] ${
            openMenu === 'fasilitas'
              ? 'border-primary-solid bg-primary-solid text-white shadow-soft'
              : 'border-line bg-canvas text-ink hover:bg-subtle'
          }`}
        >
          <Building2 size={14} className={openMenu === 'fasilitas' ? 'text-white' : 'text-primary-text'} aria-hidden />
          <span>Fasilitas</span>
          <ChevronDown size={13} className={openMenu === 'fasilitas' ? 'rotate-180 transition-transform' : 'text-mute transition-transform'} aria-hidden />
        </button>

        {openMenu === 'fasilitas' && (
          <div className="absolute bottom-12 left-1/2 z-50 -translate-x-1/2">
            <div
              className={`animate-pop w-80 origin-bottom space-y-2.5 rounded-2xl border border-line bg-surface p-3 shadow-soft ${popoverScrollClass}`}
            >
              <div className="grid grid-cols-2 gap-1 rounded-xl bg-subtle p-1">
                <button
                  type="button"
                  aria-pressed={blockTab === 'fasilitas'}
                  onClick={() => setBlockTab('fasilitas')}
                  className={`flex h-8 items-center justify-center gap-1.5 rounded-lg text-xs font-bold ${
                    blockTab === 'fasilitas' ? 'bg-surface text-ink shadow-soft' : 'text-mute hover:text-ink'
                  }`}
                >
                  <Building2 size={13} aria-hidden /> Fasilitas
                </button>
                <button
                  type="button"
                  aria-pressed={blockTab === 'area'}
                  onClick={() => setBlockTab('area')}
                  className={`flex h-8 items-center justify-center gap-1.5 rounded-lg text-xs font-bold ${
                    blockTab === 'area' ? 'bg-surface text-primary-text shadow-soft' : 'text-mute hover:text-ink'
                  }`}
                >
                  <MapPin size={13} aria-hidden /> Area Duduk
                </button>
              </div>

              {blockTab === 'fasilitas' ? (
                <>
                  <div className="grid grid-cols-2 gap-1.5">
                    {FACILITY_ITEMS.map((fp) => {
                      const Icon = fp.Icon
                      return (
                        <button
                          key={fp.label}
                          type="button"
                          onClick={() => {
                            setOpenMenu(null)
                            void onAddBlockElement({
                              label: fp.label,
                              elementType: 'fasilitas',
                              kind: fp.kind,
                              width: fp.width,
                              height: fp.height,
                            })
                          }}
                          className="flex items-center gap-2 rounded-xl border border-line bg-canvas px-2.5 py-2 text-left text-xs font-bold text-ink transition-colors hover:border-primary-solid hover:bg-primary-bg/35 active:scale-[0.98]"
                        >
                          <Icon size={14} className="shrink-0 text-primary-text" aria-hidden />
                          <span className="truncate">{fp.label}</span>
                        </button>
                      )
                    })}
                  </div>

                  <form
                    onSubmit={(e) => {
                      e.preventDefault()
                      const lbl = customBlockName.trim() || 'Fasilitas Baru'
                      setCustomBlockName('')
                      setOpenMenu(null)
                      void onAddBlockElement({
                        label: lbl,
                        elementType: 'fasilitas',
                        kind: 'custom',
                        width: 224,
                        height: 64,
                      })
                    }}
                    className="flex gap-1.5 border-t border-line pt-2.5"
                  >
                    <input
                      type="text"
                      value={customBlockName}
                      onChange={(e) => setCustomBlockName(e.target.value)}
                      placeholder="Fasilitas lain (mis. Mushola, VIP Lounge)…"
                      className="h-9 min-w-0 flex-1 rounded-xl border border-line bg-canvas px-2.5 text-xs font-semibold text-ink outline-none focus:border-primary-solid"
                    />
                    <button
                      type="submit"
                      className="inline-flex h-9 shrink-0 items-center gap-1 rounded-xl bg-primary-solid px-3 text-xs font-bold text-white transition-transform active:scale-[0.97]"
                    >
                      <Plus size={13} aria-hidden /> Tambah
                    </button>
                  </form>
                </>
              ) : (
                <>
                  <p className="text-[11px] text-mute">
                    Penanda zona tempat duduk tamu (mis. zona Keluarga atau VIP) di denah.
                  </p>
                  <div className="grid grid-cols-2 gap-1.5">
                    {AREA_PRESETS.map((lbl) => (
                      <button
                        key={lbl}
                        type="button"
                        onClick={() => {
                          setOpenMenu(null)
                          void onAddBlockElement({
                            label: lbl,
                            elementType: 'area',
                            kind: 'label',
                            width: 240,
                            height: 56,
                          })
                        }}
                        className="flex items-center gap-1.5 rounded-xl border border-line bg-canvas px-2.5 py-2 text-left text-xs font-bold text-primary-text transition-colors hover:border-primary-solid hover:bg-primary-bg/40 active:scale-[0.98]"
                      >
                        <MapPin size={13} className="shrink-0" aria-hidden />
                        <span className="truncate">{lbl}</span>
                      </button>
                    ))}
                  </div>

                  <form
                    onSubmit={(e) => {
                      e.preventDefault()
                      const lbl = customBlockName.trim() || 'Area Baru'
                      setCustomBlockName('')
                      setOpenMenu(null)
                      void onAddBlockElement({
                        label: lbl,
                        elementType: 'area',
                        kind: 'label',
                        width: 240,
                        height: 56,
                      })
                    }}
                    className="flex gap-1.5 border-t border-line pt-2.5"
                  >
                    <input
                      type="text"
                      value={customBlockName}
                      onChange={(e) => setCustomBlockName(e.target.value)}
                      placeholder="Nama area duduk kustom…"
                      className="h-9 min-w-0 flex-1 rounded-xl border border-line bg-canvas px-2.5 text-xs font-semibold text-ink outline-none focus:border-primary-solid"
                    />
                    <button
                      type="submit"
                      className="inline-flex h-9 shrink-0 items-center gap-1 rounded-xl bg-primary-solid px-3 text-xs font-bold text-white transition-transform active:scale-[0.97]"
                    >
                      <Plus size={13} aria-hidden /> Tambah
                    </button>
                  </form>
                </>
              )}
            </div>
          </div>
        )}
      </div>

      {/* 5. AKSI CEPAT KONTEKSTUAL SAAT OBJEK DIPILIH (PUTAR 90°, BALIK H, BALIK V, KUNCI, HAPUS) */}
      {selectedCount > 0 && (
        <>
          <span className="h-6 w-px shrink-0 bg-line" aria-hidden />
          <div className="flex shrink-0 items-center gap-1">
            {!selectionLocked && (
              <>
                <button
                  type="button"
                  onClick={onRotate90}
                  title="Putar 90° searah jarum jam (R)"
                  className="inline-flex h-9 items-center gap-1 rounded-xl px-2.5 text-xs font-bold text-ink hover:bg-subtle active:scale-95"
                >
                  <RotateCw size={14} className="text-primary-text" aria-hidden />
                  <span className="hidden lg:inline">90°</span>
                </button>
                <button
                  type="button"
                  onClick={onFlipHorizontal}
                  title="Balik Horizontal / Kiri ↔ Kanan (Shift+H)"
                  aria-label="Balik Horizontal"
                  className="inline-flex h-9 items-center gap-1 rounded-xl px-2.5 text-xs font-bold text-ink hover:bg-subtle active:scale-95"
                >
                  <FlipVertical2 size={15} className="text-primary-text" aria-hidden />
                  <span className="hidden xl:inline">Balik H</span>
                </button>
                <button
                  type="button"
                  onClick={onFlipVertical}
                  title="Balik Vertikal / Atas ↕ Bawah (Shift+V)"
                  aria-label="Balik Vertikal"
                  className="inline-flex h-9 items-center gap-1 rounded-xl px-2.5 text-xs font-bold text-ink hover:bg-subtle active:scale-95"
                >
                  <FlipHorizontal2 size={15} className="text-primary-text" aria-hidden />
                  <span className="hidden xl:inline">Balik V</span>
                </button>
              </>
            )}
            <button
              type="button"
              onClick={onToggleLockSelected}
              title={selectionLocked ? 'Buka kunci posisi objek' : 'Kunci posisi objek'}
              className={`inline-flex h-9 items-center gap-1 rounded-xl px-2.5 text-xs font-bold ${
                selectionLocked ? 'bg-warn-bg text-warn-text' : 'text-ink hover:bg-subtle'
              }`}
            >
              {selectionLocked ? <Lock size={14} aria-hidden /> : <Unlock size={14} aria-hidden />}
            </button>
            {!selectionLocked && (
              <button
                type="button"
                onClick={onDeleteSelected}
                title="Hapus objek terpilih (Delete)"
                aria-label="Hapus objek terpilih"
                className="flex h-9 w-9 items-center justify-center rounded-xl text-mute hover:bg-warn-bg hover:text-warn-text"
              >
                <Trash2 size={14} aria-hidden />
              </button>
            )}
          </div>
        </>
      )}

      <span className="h-6 w-px shrink-0 bg-line" aria-hidden />

      {/* 6. PENGATURAN KANVAS LANJUTAN (PUTAR BEBAS, RAPIKAN GRID & PINTASAN) */}
      <div className="relative shrink-0">
        <button
          type="button"
          aria-expanded={openMenu === 'alat'}
          onClick={() => toggleMenu('alat')}
          title="Pengaturan sudut bebas & tata ulang grid"
          className={`inline-flex h-9 select-none items-center gap-1 rounded-xl px-2.5 text-xs font-bold transition-colors ${
            openMenu === 'alat' || freeRotateEnabled
              ? 'bg-primary-bg text-primary-text'
              : 'text-mute hover:bg-subtle hover:text-ink'
          }`}
        >
          <SlidersHorizontal size={14} aria-hidden />
          <span className="hidden md:inline">Alat</span>
        </button>

        {openMenu === 'alat' && (
          <div
            className={`animate-pop absolute bottom-12 right-0 z-50 w-72 origin-bottom-right space-y-2.5 rounded-2xl border border-line bg-surface p-3 shadow-soft ${popoverScrollClass}`}
          >
            <p className="text-[11px] font-extrabold uppercase tracking-wide text-mute">Alat Kanvas</p>

            <button
              type="button"
              role="switch"
              aria-checked={freeRotateEnabled}
              onClick={onToggleFreeRotate}
              className="flex min-h-[42px] w-full items-center justify-between rounded-xl border border-line bg-canvas px-3 py-2 text-left text-xs font-bold text-ink hover:bg-subtle"
            >
              <span>Gagang Putar Sudut Bebas</span>
              <span
                className={`rounded-full px-2 py-0.5 text-[10px] font-extrabold ${
                  freeRotateEnabled ? 'bg-primary-solid text-white' : 'bg-subtle text-mute'
                }`}
              >
                {freeRotateEnabled ? 'Aktif' : 'Mati'}
              </span>
            </button>

            {canAutoArrange &&
              (confirmGrid ? (
                <div className="space-y-2 rounded-xl border border-warn-text/35 bg-warn-bg p-2.5">
                  <p className="text-xs font-semibold text-warn-text">
                    Susun ulang seluruh meja tidak terkunci ke baris grid rapi? (Bisa Undo)
                  </p>
                  <div className="flex gap-1.5">
                    <button
                      type="button"
                      onClick={() => setConfirmGrid(false)}
                      className="btn-soft !min-h-[34px] flex-1 !px-2 text-xs"
                    >
                      Batal
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setConfirmGrid(false)
                        setOpenMenu(null)
                        void onAutoArrangeTables()
                      }}
                      className="btn-primary !min-h-[34px] flex-1 !px-2 text-xs"
                    >
                      <Check size={13} aria-hidden /> Rapikan
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmGrid(true)}
                  className="flex min-h-[40px] w-full items-center justify-between rounded-xl border border-line bg-canvas px-3 py-2 text-left text-xs font-bold text-ink hover:bg-subtle"
                >
                  <span>Rapikan Semua Meja ke Grid</span>
                  <span className="text-[11px] font-semibold text-primary-text">Susun</span>
                </button>
              ))}

            <div className="rounded-xl bg-subtle/65 p-2.5 text-[11px] text-mute">
              <p className="mb-1 font-bold text-ink">Pintasan Cepat:</p>
              <p>
                <strong className="text-ink">V</strong> Pilih · <strong className="text-ink">H</strong> Geser ·{' '}
                <strong className="text-ink">R</strong> Putar 90° · <strong className="text-ink">Shift+H/V</strong> Balik
              </p>
              <p className="mt-0.5">Ketuk 2× kursi meja untuk memilih 1 kursi individual.</p>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
