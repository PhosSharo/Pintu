import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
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
  Hand,
  Layers,
  Lock,
  MapPin,
  Minus,
  MousePointer2,
  Pencil,
  Plus,
  Printer,
  RectangleHorizontal,
  Redo2,
  RotateCw,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Undo2,
  Unlock,
  Users,
  Utensils,
  Wand2,
} from 'lucide-react'
import type {
  BulkFloorAddSpec,
  ChairKind,
  FloorBlockKind,
  FloorElementType,
  Room,
  TableShape,
} from '../../data/repository'

/**
 * Panel melayang yang menempel pada tombol pemicu di dok kiri-atas.
 *
 * Dirender lewat portal ke `document.body` dengan posisi `fixed` yang dijepit
 * ke dalam area kanvas, sehingga tidak pernah terpotong oleh `overflow-hidden`
 * kanvas dan tidak menutupi bilah navigasi aplikasi.
 */
function DockPopover({
  anchor,
  width,
  children,
  className = '',
}: {
  anchor: HTMLElement | null
  width: number
  children: React.ReactNode
  className?: string
}) {
  const [pos, setPos] = useState<{
    left: number
    top: number
    width: number
    maxHeight: number
    above: boolean
  } | null>(null)

  useLayoutEffect(() => {
    if (!anchor) return
    const place = () => {
      const a = anchor.getBoundingClientRect()
      const canvas = anchor.closest('.floor-viewport')?.getBoundingClientRect()
      const bounds = canvas
        ? { left: canvas.left, top: canvas.top, right: canvas.right, bottom: canvas.bottom }
        : { left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight }
      const margin = 8
      const w = Math.min(width, Math.max(232, bounds.right - bounds.left - margin * 2))
      const left = Math.max(bounds.left + margin, Math.min(a.left, bounds.right - margin - w))
      // Dok berada di bawah: panel membuka ke ATAS, jatuh ke bawah hanya bila sempit.
      const roomAbove = a.top - margin * 2
      const roomBelow = bounds.bottom - a.bottom - margin * 2
      const openAbove = roomAbove >= 240 || roomAbove >= roomBelow
      const top = openAbove ? a.top - 8 : a.bottom + 8
      setPos({
        left: Math.round(left),
        top: Math.round(top),
        width: Math.round(w),
        maxHeight: Math.max(180, Math.round(openAbove ? roomAbove : roomBelow)),
        above: openAbove,
      })
    }
    place()
    const ro = new ResizeObserver(place)
    ro.observe(anchor)
    const canvasEl = anchor.closest('.floor-viewport')
    if (canvasEl) ro.observe(canvasEl)
    window.addEventListener('resize', place)
    window.addEventListener('scroll', place, true)
    return () => {
      ro.disconnect()
      window.removeEventListener('resize', place)
      window.removeEventListener('scroll', place, true)
    }
  }, [anchor, width])

  if (!anchor) return null
  return createPortal(
    <div
      data-floor-overlay
      data-dock-menu
      onPointerDown={(e) => e.stopPropagation()}
      onWheel={(e) => e.stopPropagation()}
      style={
        pos
          ? {
              left: pos.left,
              width: pos.width,
              zIndex: 90,
              maxHeight: pos.maxHeight,
              ...(pos.above ? { bottom: `calc(100vh - ${Math.round(pos.top)}px)` } : { top: pos.top }),
            }
          : { left: -9999, top: -9999, width }
      }
      className={`animate-pop fixed z-[90] overflow-y-auto rounded-2xl border border-line bg-surface p-2.5 shadow-soft [overscroll-behavior:contain] ${className}`}
    >
      {children}
    </div>,
    document.body,
  )
}

type DockMenu = 'lantai' | 'meja' | 'kursi' | 'fasilitas' | 'alat' | null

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

/** Tombol ikon seragam di dok: target sentuh 40px, tooltip lewat `title`. */
function DockIconButton({
  label,
  active,
  disabled,
  onClick,
  children,
  tone = 'default',
  triggerRef,
}: {
  label: string
  active?: boolean
  disabled?: boolean
  onClick: () => void
  children: React.ReactNode
  tone?: 'default' | 'primary'
  triggerRef?: React.Ref<HTMLButtonElement>
}) {
  return (
    <button
      ref={triggerRef}
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={active}
      disabled={disabled}
      onClick={onClick}
      className={`inline-flex h-10 w-10 items-center justify-center rounded-xl transition-colors disabled:cursor-not-allowed disabled:opacity-35 ${
        active
          ? 'bg-primary-solid text-white shadow-soft'
          : tone === 'primary'
            ? 'bg-primary-bg text-primary-text hover:brightness-95'
            : 'text-ink hover:bg-subtle'
      }`}
    >
      {children}
    </button>
  )
}

/**
 * Dok kiri-atas tetap untuk Denah (kedua mode).
 *
 * Semua kendali global berkumpul di satu sudut: Lantai, alat pembuatan, Putar
 * Bebas, Urungkan/Ulangi, dan Alat Denah. Tidak ada bilah bawah melayang dan
 * tidak ada gulir di dalam dok.
 */
export default function FloorDock({
  pantauMode,
  canvasLocked,
  onToggleCanvasLock,
  freeRotate,
  onToggleFreeRotate,
  rooms,
  activeRoomId,
  activeRoomName,
  onSelectRoom,
  onAddRoom,
  onRenameRoom,
  onDeleteRoom,
  guestPanelOpen,
  onToggleGuestPanel,
  arrivedUnseatedCount,
  pointerTool,
  onSelectTool,
  onRunBulkAdd,
  onAddBlockElement,
  onUndo,
  onRedo,
  canUndo = false,
  canRedo = false,
  seatedTrackingEnabled,
  onToggleSeatedTracking,
  onAutoArrange,
  onPrint,
  onMarkAllSeated,
}: {
  pantauMode: boolean
  canvasLocked: boolean
  onToggleCanvasLock: () => void
  freeRotate: boolean
  onToggleFreeRotate: () => void
  rooms: Room[]
  activeRoomId: string
  activeRoomName: string
  onSelectRoom: (roomId: string) => void
  onAddRoom: (name: string) => Promise<void>
  onRenameRoom: (roomId: string, name: string) => Promise<void>
  onDeleteRoom: (roomId: string) => Promise<void>
  guestPanelOpen: boolean
  onToggleGuestPanel: () => void
  arrivedUnseatedCount: number
  pointerTool: 'select' | 'pan'
  onSelectTool: (tool: 'select' | 'pan') => void
  onRunBulkAdd: (spec: Omit<BulkFloorAddSpec, 'originX' | 'originY'>) => Promise<void>
  onAddBlockElement: (input: {
    label: string
    elementType: FloorElementType
    kind: FloorBlockKind
    width: number
    height: number
  }) => Promise<void>
  onUndo?: () => void
  onRedo?: () => void
  canUndo?: boolean
  canRedo?: boolean
  seatedTrackingEnabled: boolean
  onToggleSeatedTracking: () => void
  onAutoArrange?: () => Promise<void>
  onPrint: () => void
  onMarkAllSeated?: () => Promise<void>
}) {
  const [openMenu, setOpenMenu] = useState<DockMenu>(null)
  const [anchorEl, setAnchorEl] = useState<HTMLElement | null>(null)
  const dockRef = useRef<HTMLDivElement>(null)
  const triggerRefs = {
    lantai: useRef<HTMLButtonElement>(null),
    meja: useRef<HTMLButtonElement>(null),
    kursi: useRef<HTMLButtonElement>(null),
    fasilitas: useRef<HTMLButtonElement>(null),
    alat: useRef<HTMLButtonElement>(null),
  }

  const closeMenu = () => setOpenMenu(null)

  useLayoutEffect(() => {
    setAnchorEl(openMenu ? (triggerRefs[openMenu].current ?? null) : null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openMenu])

  useEffect(() => {
    if (!openMenu) return
    const onDown = (e: PointerEvent) => {
      const target = e.target as Node
      if (dockRef.current?.contains(target)) return
      if ((target as HTMLElement)?.closest?.('[data-dock-menu]')) return
      closeMenu()
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeMenu()
    }
    window.addEventListener('pointerdown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('pointerdown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [openMenu])

  const toggleMenu = (m: Exclude<DockMenu, null>) => setOpenMenu((cur) => (cur === m ? null : m))

  // Status pembuat meja & kursi
  const [tShape, setTShape] = useState<TableShape>('round')
  const [tChairKind, setTChairKind] = useState<ChairKind>('single')
  const [tUnitCount, setTUnitCount] = useState(8)
  const [tLongSeats, setTLongSeats] = useState(3)
  const [tName, setTName] = useState('')
  const [cKind, setCKind] = useState<ChairKind>('single')
  const [cUnitCount, setCUnitCount] = useState(1)
  const [cLongSeats, setCLongSeats] = useState(3)
  const [blockTab, setBlockTab] = useState<'fasilitas' | 'area'>('fasilitas')
  const [customBlockName, setCustomBlockName] = useState('')
  const [newRoomName, setNewRoomName] = useState('')
  const [renamingRoomId, setRenamingRoomId] = useState<string | null>(null)
  const [roomNameDraft, setRoomNameDraft] = useState('')
  const [confirmDeleteRoomId, setConfirmDeleteRoomId] = useState<string | null>(null)

  const totalTableSeats = tChairKind === 'sofa' ? tUnitCount * tLongSeats : tUnitCount

  return (
    <div
      ref={dockRef}
      data-floor-overlay
      onPointerDown={(e) => e.stopPropagation()}
      onWheel={(e) => e.stopPropagation()}
      className="no-print absolute inset-x-3 bottom-3 z-40 flex flex-wrap items-center justify-center gap-1 rounded-2xl border border-line bg-surface/95 p-1 shadow-soft backdrop-blur-sm"
      role="toolbar"
      aria-label="Alat denah"
    >
      {/* LANTAI — selalu tersedia di kedua mode */}
      <button
        ref={triggerRefs.lantai}
        type="button"
        onClick={() => toggleMenu('lantai')}
        aria-expanded={openMenu === 'lantai'}
        title="Pilih lantai atau ruangan"
        className={`inline-flex h-10 items-center gap-1.5 rounded-xl px-2.5 text-xs font-bold transition-colors ${
          openMenu === 'lantai' ? 'bg-primary-solid text-white' : 'text-ink hover:bg-subtle'
        }`}
      >
        <Layers size={15} className={openMenu === 'lantai' ? 'text-white' : 'text-primary-text'} aria-hidden />
        <span className="max-w-[7.5rem] truncate">{activeRoomName}</span>
        {rooms.length > 1 && (
          <span className="rounded-full bg-subtle px-1.5 text-[10px] font-extrabold tabular-nums text-mute">
            {rooms.findIndex((r) => r.id === activeRoomId) + 1}/{rooms.length}
          </span>
        )}
        <ChevronDown size={13} aria-hidden className={openMenu === 'lantai' ? 'rotate-180 transition-transform' : 'transition-transform'} />
      </button>

      <span className="h-6 w-px bg-line" aria-hidden />

      {pantauMode ? (
        <button
          type="button"
          onClick={onToggleGuestPanel}
          aria-pressed={guestPanelOpen}
          title="Daftar tamu & kursi"
          className={`inline-flex h-10 items-center gap-1.5 rounded-xl px-2.5 text-xs font-bold transition-colors ${
            guestPanelOpen ? 'bg-primary-solid text-white' : 'bg-primary-bg text-primary-text hover:brightness-95'
          }`}
        >
          <Users size={15} aria-hidden /> Tamu
          {arrivedUnseatedCount > 0 && (
            <span className="rounded-full bg-warn-bg px-1.5 py-0.5 text-[10px] font-extrabold leading-none tabular-nums text-warn-text">
              {arrivedUnseatedCount}
            </span>
          )}
        </button>
      ) : (
        <>
          {/* ALAT KURSOR */}
          <div className="inline-flex items-center gap-0.5 rounded-xl bg-subtle p-0.5" role="group" aria-label="Alat kursor">
            <button
              type="button"
              aria-pressed={pointerTool === 'select' || canvasLocked}
              onClick={() => onSelectTool('select')}
              title="Pilih & kotak multi-pilih (V)"
              aria-label="Alat pilih"
              className={`inline-flex h-9 w-9 items-center justify-center rounded-lg transition-colors ${
                pointerTool === 'select' || canvasLocked ? 'bg-surface text-primary-text shadow-soft' : 'text-mute hover:text-ink'
              }`}
            >
              <MousePointer2 size={15} aria-hidden />
            </button>
            <button
              type="button"
              disabled={canvasLocked}
              aria-pressed={!canvasLocked && pointerTool === 'pan'}
              onClick={() => onSelectTool('pan')}
              title="Geser kanvas (H / tahan Spasi)"
              aria-label="Alat geser kanvas"
              className={`inline-flex h-9 w-9 items-center justify-center rounded-lg transition-colors disabled:opacity-35 ${
                !canvasLocked && pointerTool === 'pan' ? 'bg-surface text-primary-text shadow-soft' : 'text-mute hover:text-ink'
              }`}
            >
              <Hand size={15} aria-hidden />
            </button>
          </div>

          <span className="h-6 w-px bg-line" aria-hidden />

          <button
            ref={triggerRefs.meja}
            type="button"
            aria-expanded={openMenu === 'meja'}
            onClick={() => toggleMenu('meja')}
            title="Tambah meja"
            className={`inline-flex h-10 items-center gap-1 rounded-xl px-2.5 text-xs font-bold transition-colors ${
              openMenu === 'meja' ? 'bg-primary-solid text-white' : 'bg-primary-bg text-primary-text hover:brightness-95'
            }`}
          >
            <Circle size={14} strokeWidth={2.5} aria-hidden /> Meja
            <Plus size={13} aria-hidden />
          </button>

          <button
            ref={triggerRefs.kursi}
            type="button"
            aria-expanded={openMenu === 'kursi'}
            onClick={() => toggleMenu('kursi')}
            title="Tambah kursi mandiri"
            className={`inline-flex h-10 items-center gap-1 rounded-xl border px-2.5 text-xs font-bold transition-colors ${
              openMenu === 'kursi'
                ? 'border-primary-solid bg-primary-solid text-white'
                : 'border-line bg-canvas text-ink hover:bg-subtle'
            }`}
          >
            <Armchair size={14} className={openMenu === 'kursi' ? 'text-white' : 'text-primary-text'} aria-hidden /> Kursi
            <Plus size={13} aria-hidden className={openMenu === 'kursi' ? 'text-white/80' : 'text-mute'} />
          </button>

          <button
            ref={triggerRefs.fasilitas}
            type="button"
            aria-expanded={openMenu === 'fasilitas'}
            onClick={() => toggleMenu('fasilitas')}
            title="Tambah fasilitas atau area"
            className={`inline-flex h-10 items-center gap-1 rounded-xl border px-2.5 text-xs font-bold transition-colors ${
              openMenu === 'fasilitas'
                ? 'border-primary-solid bg-primary-solid text-white'
                : 'border-line bg-canvas text-ink hover:bg-subtle'
            }`}
          >
            <Building2 size={14} className={openMenu === 'fasilitas' ? 'text-white' : 'text-primary-text'} aria-hidden /> Fasilitas
          </button>

          <span className="h-6 w-px bg-line" aria-hidden />

          {/* PUTAR BEBAS — memunculkan gagang rotasi pada objek terpilih */}
          <DockIconButton
            label={freeRotate ? 'Putar Bebas: aktif — tarik gagang putar pada objek' : 'Putar Bebas: nonaktif'}
            active={freeRotate}
            onClick={onToggleFreeRotate}
          >
            <RotateCw size={16} aria-hidden />
          </DockIconButton>

          <DockIconButton label="Urungkan (Ctrl+Z)" onClick={() => onUndo?.()} disabled={!canUndo}>
            <Undo2 size={16} aria-hidden />
          </DockIconButton>
          <DockIconButton label="Ulangi (Ctrl+Shift+Z)" onClick={() => onRedo?.()} disabled={!canRedo}>
            <Redo2 size={16} aria-hidden />
          </DockIconButton>
        </>
      )}

      <span className="h-6 w-px bg-line" aria-hidden />

      <DockIconButton
        label="Alat kanvas: kunci, pelacakan duduk, cetak"
        active={openMenu === 'alat'}
        triggerRef={triggerRefs.alat}
        onClick={() => toggleMenu('alat')}
      >
        <SlidersHorizontal size={16} aria-hidden />
      </DockIconButton>

      {/* ---------- PANEL: LANTAI ---------- */}
      {openMenu === 'lantai' && (
        <DockPopover anchor={anchorEl} width={296} className="space-y-1.5">
          <p className="px-1 text-[10px] font-extrabold uppercase tracking-wide text-mute">Lantai & ruangan</p>
          {rooms.map((rm) => {
            const isCurrent = rm.id === activeRoomId
            if (renamingRoomId === rm.id) {
              return (
                <form
                  key={rm.id}
                  onSubmit={async (e) => {
                    e.preventDefault()
                    if (roomNameDraft.trim()) await onRenameRoom(rm.id, roomNameDraft)
                    setRenamingRoomId(null)
                  }}
                  className="flex items-center gap-1"
                >
                  <input
                    autoFocus
                    value={roomNameDraft}
                    onChange={(e) => setRoomNameDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Escape') setRenamingRoomId(null)
                    }}
                    aria-label="Nama lantai atau ruangan"
                    className="h-9 min-w-0 flex-1 rounded-lg border border-line bg-surface px-2 text-sm font-bold text-ink outline-none focus:border-primary-solid"
                  />
                  <button type="submit" aria-label="Simpan nama" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary-solid text-white">
                    <Check size={15} aria-hidden />
                  </button>
                </form>
              )
            }
            if (confirmDeleteRoomId === rm.id) {
              return (
                <div key={rm.id} className="flex items-center gap-1 rounded-lg bg-warn-bg px-2 py-1.5 text-xs font-bold text-warn-text">
                  <span className="min-w-0 flex-1 truncate">Hapus {rm.name}?</span>
                  <button
                    type="button"
                    onClick={async () => {
                      setConfirmDeleteRoomId(null)
                      await onDeleteRoom(rm.id)
                    }}
                    className="h-8 rounded-md bg-warn-text px-2 text-[11px] font-bold text-white"
                  >
                    Hapus
                  </button>
                  <button type="button" onClick={() => setConfirmDeleteRoomId(null)} className="h-8 rounded-md bg-surface px-2 text-[11px] font-bold text-ink">
                    Batal
                  </button>
                </div>
              )
            }
            return (
              <div
                key={rm.id}
                className={`flex items-center gap-1 rounded-lg px-1 ${isCurrent ? 'bg-primary-bg text-primary-text' : 'hover:bg-subtle'}`}
              >
                <button
                  type="button"
                  onClick={() => {
                    onSelectRoom(rm.id)
                    closeMenu()
                  }}
                  className="h-9 min-w-0 flex-1 truncate rounded-md px-1.5 text-left text-sm font-bold"
                >
                  {rm.name}
                </button>
                {!pantauMode && (
                  <>
                    <button
                      type="button"
                      title="Ubah nama lantai"
                      aria-label={`Ubah nama ${rm.name}`}
                      onClick={() => {
                        setRoomNameDraft(rm.name)
                        setRenamingRoomId(rm.id)
                      }}
                      className="flex h-8 w-8 items-center justify-center rounded-md text-mute hover:bg-surface hover:text-ink"
                    >
                      <Pencil size={14} aria-hidden />
                    </button>
                    {rooms.length > 1 && (
                      <button
                        type="button"
                        title="Hapus lantai"
                        aria-label={`Hapus ${rm.name}`}
                        onClick={() => setConfirmDeleteRoomId(rm.id)}
                        className="flex h-8 w-8 items-center justify-center rounded-md text-mute hover:bg-warn-bg hover:text-warn-text"
                      >
                        <Trash2 size={14} aria-hidden />
                      </button>
                    )}
                  </>
                )}
              </div>
            )
          })}

          {!pantauMode && (
            <form
              onSubmit={async (e) => {
                e.preventDefault()
                await onAddRoom(newRoomName.trim())
                setNewRoomName('')
                closeMenu()
              }}
              className="flex items-center gap-1 border-t border-line pt-1.5"
            >
              <input
                value={newRoomName}
                onChange={(e) => setNewRoomName(e.target.value)}
                placeholder="Lantai baru…"
                aria-label="Nama lantai baru"
                className="h-9 min-w-0 flex-1 rounded-lg border border-line bg-canvas px-2 text-sm font-semibold text-ink outline-none focus:border-primary-solid"
              />
              <button type="submit" aria-label="Tambah lantai" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary-solid text-white">
                <Plus size={15} aria-hidden />
              </button>
            </form>
          )}
        </DockPopover>
      )}

      {/* ---------- PANEL: MEJA ---------- */}
      {openMenu === 'meja' && (
        <DockPopover anchor={anchorEl} width={320} className="space-y-2">
          <p className="text-[10px] font-extrabold uppercase tracking-wide text-mute">Tambah cepat</p>
          <div className="grid grid-cols-3 gap-1.5">
            {(
              [
                { label: 'Bundar', sub: '8', spec: { tableShape: 'round', chairCount: 8 } },
                { label: 'Bundar', sub: '10', spec: { tableShape: 'round', chairCount: 10 } },
                { label: 'Persegi', sub: '8', spec: { tableShape: 'rect', chairCount: 8 } },
                { label: 'Panjang', sub: '12', spec: { tableShape: 'long', chairCount: 12 } },
                { label: 'VIP Sofa', sub: '2×3D', spec: { tableShape: 'rect', chairCount: 2, chairKind: 'sofa' as ChairKind, seatCountPerChair: 3, preset: 'two_sides' as const } },
                { label: 'Meja saja', sub: '0', spec: { tableShape: tShape, chairCount: 0 } },
              ] as { label: string; sub: string; spec: Omit<BulkFloorAddSpec, 'originX' | 'originY' | 'includeTable'> }[]
            ).map((preset, i) => (
              <button
                key={i}
                type="button"
                onClick={() => {
                  closeMenu()
                  void onRunBulkAdd({ ...preset.spec, includeTable: true })
                }}
                className="flex flex-col items-start rounded-xl border border-line bg-canvas px-2 py-1.5 text-left transition-colors hover:border-primary-solid hover:bg-primary-bg/35"
              >
                <span className="text-[11px] font-bold text-ink">{preset.label}</span>
                <span className="text-[10px] font-extrabold tabular-nums text-primary-text">{preset.sub}</span>
              </button>
            ))}
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault()
              closeMenu()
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
            className="space-y-1.5 border-t border-line pt-2"
          >
            <div className="flex items-center justify-between">
              <p className="text-[10px] font-extrabold uppercase tracking-wide text-mute">Kustom</p>
              <span className="rounded-full bg-primary-bg px-2 text-[10px] font-bold tabular-nums text-primary-text">
                {tUnitCount === 0 ? 'tanpa kursi' : `${totalTableSeats} dudukan`}
              </span>
            </div>
            <div className="grid grid-cols-3 gap-1 rounded-xl bg-subtle p-0.5">
              {(
                [
                  { id: 'round' as TableShape, label: 'Bundar', Icon: Circle },
                  { id: 'rect' as TableShape, label: 'Persegi', Icon: RectangleHorizontal },
                  { id: 'long' as TableShape, label: 'Panjang', Icon: RectangleHorizontal },
                ]
              ).map((sh) => (
                <button
                  key={sh.id}
                  type="button"
                  aria-pressed={tShape === sh.id}
                  title={`Bentuk ${sh.label}`}
                  onClick={() => setTShape(sh.id)}
                  className={`flex h-8 items-center justify-center gap-1 rounded-lg text-[11px] font-bold ${
                    tShape === sh.id ? 'bg-surface text-primary-text shadow-soft' : 'text-mute hover:text-ink'
                  }`}
                >
                  <sh.Icon size={11} aria-hidden /> {sh.label}
                </button>
              ))}
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                aria-pressed={tChairKind === 'single'}
                onClick={() => {
                  setTChairKind('single')
                  if (tUnitCount > 0 && tUnitCount <= 3) setTUnitCount(8)
                }}
                className={`h-8 rounded-lg border text-[11px] font-bold ${
                  tChairKind === 'single' ? 'border-primary-solid bg-primary-bg text-primary-text' : 'border-line bg-surface text-ink hover:bg-subtle'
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
                className={`h-8 rounded-lg border text-[11px] font-bold ${
                  tChairKind === 'sofa' ? 'border-primary-solid bg-primary-bg text-primary-text' : 'border-line bg-surface text-ink hover:bg-subtle'
                }`}
              >
                Kursi Panjang
              </button>
            </div>
            <div className="flex items-center justify-between gap-2 rounded-xl border border-line bg-canvas px-2 py-1.5">
              <span className="text-[11px] font-bold text-ink">{tChairKind === 'sofa' ? 'Unit' : 'Kursi'}</span>
              <div className="inline-flex items-center gap-1 font-bold tabular-nums">
                <button type="button" aria-label="Kurangi" onClick={() => setTUnitCount((n) => Math.max(0, n - 1))} className="flex h-7 w-7 items-center justify-center rounded-md border border-line bg-surface">
                  <Minus size={12} aria-hidden />
                </button>
                <span className="min-w-[1.5rem] text-center text-xs">{tUnitCount}</span>
                <button type="button" aria-label="Tambah" onClick={() => setTUnitCount((n) => Math.min(60, n + 1))} className="flex h-7 w-7 items-center justify-center rounded-md border border-line bg-surface">
                  <Plus size={12} aria-hidden />
                </button>
              </div>
            </div>
            {tChairKind === 'sofa' && tUnitCount > 0 && (
              <div className="flex items-center justify-between gap-2 rounded-xl border border-line bg-canvas px-2 py-1.5">
                <span className="text-[11px] font-bold text-ink">Dudukan kursi panjang</span>
                <div className="inline-flex items-center gap-1 font-bold tabular-nums">
                  <button type="button" aria-label="Kurangi dudukan" onClick={() => setTLongSeats((s) => Math.max(2, s - 1))} className="flex h-7 w-7 items-center justify-center rounded-md border border-line bg-surface">
                    <Minus size={12} aria-hidden />
                  </button>
                  <span className="min-w-[1.5rem] text-center text-xs">{tLongSeats}</span>
                  <button type="button" aria-label="Tambah dudukan" onClick={() => setTLongSeats((s) => Math.min(10, s + 1))} className="flex h-7 w-7 items-center justify-center rounded-md border border-line bg-surface">
                    <Plus size={12} aria-hidden />
                  </button>
                </div>
              </div>
            )}
            <div className="flex gap-1.5">
              <input
                value={tName}
                onChange={(e) => setTName(e.target.value)}
                placeholder="Nama meja (opsional)…"
                aria-label="Nama meja baru"
                className="h-9 min-w-0 flex-1 rounded-lg border border-line bg-surface px-2 text-xs font-semibold text-ink outline-none focus:border-primary-solid"
              />
              <button type="submit" className="inline-flex h-9 shrink-0 items-center gap-1 rounded-lg bg-primary-solid px-3 text-xs font-bold text-white">
                <Plus size={14} aria-hidden /> Tambah
              </button>
            </div>
          </form>
        </DockPopover>
      )}

      {/* ---------- PANEL: KURSI ---------- */}
      {openMenu === 'kursi' && (
        <DockPopover anchor={anchorEl} width={300} className="space-y-2">
          <p className="text-[10px] font-extrabold uppercase tracking-wide text-mute">Tambah cepat</p>
          <div className="grid grid-cols-2 gap-1.5">
            {(
              [
                { label: '1 Kursi', sub: '1D', spec: { chairCount: 1, chairKind: 'single' } },
                { label: 'Baris 6', sub: '6×1D', spec: { chairCount: 6, chairKind: 'single' } },
                { label: 'Sofa', sub: '2D', spec: { chairCount: 1, chairKind: 'sofa', seatCountPerChair: 2 } },
                { label: 'Sofa', sub: '3D', spec: { chairCount: 1, chairKind: 'sofa', seatCountPerChair: 3 } },
              ] as { label: string; sub: string; spec: Omit<BulkFloorAddSpec, 'originX' | 'originY' | 'includeTable'> }[]
            ).map((preset, i) => (
              <button
                key={i}
                type="button"
                onClick={() => {
                  closeMenu()
                  void onRunBulkAdd({ ...preset.spec, includeTable: false })
                }}
                className="flex items-center justify-between rounded-xl border border-line bg-canvas px-2.5 py-2 text-left text-xs font-bold text-ink transition-colors hover:border-primary-solid hover:bg-primary-bg/35"
              >
                <span>{preset.label}</span>
                <span className="tabular-nums text-primary-text">{preset.sub}</span>
              </button>
            ))}
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault()
              closeMenu()
              void onRunBulkAdd({
                includeTable: false,
                chairCount: cUnitCount,
                chairKind: cKind,
                seatCountPerChair: cKind === 'sofa' ? cLongSeats : 1,
              })
            }}
            className="space-y-1.5 border-t border-line pt-2"
          >
            <p className="text-[10px] font-extrabold uppercase tracking-wide text-mute">Kustom</p>
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                aria-pressed={cKind === 'single'}
                onClick={() => setCKind('single')}
                className={`h-8 rounded-lg border text-[11px] font-bold ${
                  cKind === 'single' ? 'border-primary-solid bg-primary-bg text-primary-text' : 'border-line bg-surface text-ink hover:bg-subtle'
                }`}
              >
                Kursi Biasa
              </button>
              <button
                type="button"
                aria-pressed={cKind === 'sofa'}
                onClick={() => setCKind('sofa')}
                className={`h-8 rounded-lg border text-[11px] font-bold ${
                  cKind === 'sofa' ? 'border-primary-solid bg-primary-bg text-primary-text' : 'border-line bg-surface text-ink hover:bg-subtle'
                }`}
              >
                Kursi Panjang
              </button>
            </div>
            <div className="flex items-center justify-between gap-2 rounded-xl border border-line bg-canvas px-2 py-1.5">
              <span className="text-[11px] font-bold text-ink">Jumlah</span>
              <div className="inline-flex items-center gap-1 font-bold tabular-nums">
                <button type="button" aria-label="Kurangi unit" onClick={() => setCUnitCount((n) => Math.max(1, n - 1))} className="flex h-7 w-7 items-center justify-center rounded-md border border-line bg-surface">
                  <Minus size={12} aria-hidden />
                </button>
                <span className="min-w-[1.5rem] text-center text-xs">{cUnitCount}</span>
                <button type="button" aria-label="Tambah unit" onClick={() => setCUnitCount((n) => Math.min(30, n + 1))} className="flex h-7 w-7 items-center justify-center rounded-md border border-line bg-surface">
                  <Plus size={12} aria-hidden />
                </button>
              </div>
            </div>
            {cKind === 'sofa' && (
              <div className="flex items-center justify-between gap-2 rounded-xl border border-line bg-canvas px-2 py-1.5">
                <span className="text-[11px] font-bold text-ink">Dudukan kursi panjang</span>
                <div className="inline-flex items-center gap-1 font-bold tabular-nums">
                  <button type="button" aria-label="Kurangi dudukan" onClick={() => setCLongSeats((s) => Math.max(2, s - 1))} className="flex h-7 w-7 items-center justify-center rounded-md border border-line bg-surface">
                    <Minus size={12} aria-hidden />
                  </button>
                  <span className="min-w-[1.5rem] text-center text-xs">{cLongSeats}</span>
                  <button type="button" aria-label="Tambah dudukan" onClick={() => setCLongSeats((s) => Math.min(10, s + 1))} className="flex h-7 w-7 items-center justify-center rounded-md border border-line bg-surface">
                    <Plus size={12} aria-hidden />
                  </button>
                </div>
              </div>
            )}
            <button type="submit" className="btn-primary !min-h-[36px] w-full text-xs">
              <Plus size={14} aria-hidden />
              {cKind === 'sofa' ? `Tambah ${cUnitCount} Kursi Panjang (${cLongSeats}D)` : `Tambah ${cUnitCount} Kursi`}
            </button>
          </form>
        </DockPopover>
      )}

      {/* ---------- PANEL: FASILITAS & AREA ---------- */}
      {openMenu === 'fasilitas' && (
        <DockPopover anchor={anchorEl} width={320} className="space-y-2">
          <div className="grid grid-cols-2 gap-0.5 rounded-xl bg-subtle p-0.5">
            <button
              type="button"
              aria-pressed={blockTab === 'fasilitas'}
              onClick={() => setBlockTab('fasilitas')}
              className={`flex h-8 items-center justify-center gap-1.5 rounded-lg text-[11px] font-bold ${
                blockTab === 'fasilitas' ? 'bg-surface text-ink shadow-soft' : 'text-mute hover:text-ink'
              }`}
            >
              <Building2 size={12} aria-hidden /> Fasilitas
            </button>
            <button
              type="button"
              aria-pressed={blockTab === 'area'}
              onClick={() => setBlockTab('area')}
              className={`flex h-8 items-center justify-center gap-1.5 rounded-lg text-[11px] font-bold ${
                blockTab === 'area' ? 'bg-surface text-primary-text shadow-soft' : 'text-mute hover:text-ink'
              }`}
            >
              <MapPin size={12} aria-hidden /> Area Duduk
            </button>
          </div>

          {blockTab === 'fasilitas' ? (
            <>
              <div className="grid grid-cols-2 gap-1.5">
                {FACILITY_ITEMS.map((fp) => (
                  <button
                    key={fp.label}
                    type="button"
                    onClick={() => {
                      closeMenu()
                      void onAddBlockElement({
                        label: fp.label,
                        elementType: 'fasilitas',
                        kind: fp.kind,
                        width: fp.width,
                        height: fp.height,
                      })
                    }}
                    className="flex items-center gap-1.5 rounded-xl border border-line bg-canvas px-2 py-1.5 text-left text-[11px] font-bold text-ink transition-colors hover:border-primary-solid hover:bg-primary-bg/35"
                  >
                    <fp.Icon size={13} className="shrink-0 text-primary-text" aria-hidden />
                    <span className="truncate">{fp.label}</span>
                  </button>
                ))}
              </div>
              <form
                onSubmit={(e) => {
                  e.preventDefault()
                  const lbl = customBlockName.trim() || 'Fasilitas Baru'
                  setCustomBlockName('')
                  closeMenu()
                  void onAddBlockElement({ label: lbl, elementType: 'fasilitas', kind: 'custom', width: 224, height: 64 })
                }}
                className="flex gap-1.5 border-t border-line pt-1.5"
              >
                <input
                  value={customBlockName}
                  onChange={(e) => setCustomBlockName(e.target.value)}
                  placeholder="Fasilitas lain…"
                  aria-label="Nama fasilitas lain"
                  className="h-9 min-w-0 flex-1 rounded-lg border border-line bg-canvas px-2 text-xs font-semibold text-ink outline-none focus:border-primary-solid"
                />
                <button type="submit" aria-label="Tambah fasilitas" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary-solid text-white">
                  <Plus size={14} aria-hidden />
                </button>
              </form>
            </>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-1.5">
                {AREA_PRESETS.map((lbl) => (
                  <button
                    key={lbl}
                    type="button"
                    onClick={() => {
                      closeMenu()
                      void onAddBlockElement({ label: lbl, elementType: 'area', kind: 'label', width: 240, height: 56 })
                    }}
                    className="flex items-center gap-1.5 rounded-xl border border-line bg-canvas px-2 py-1.5 text-left text-[11px] font-bold text-primary-text transition-colors hover:border-primary-solid hover:bg-primary-bg/35"
                  >
                    <MapPin size={12} className="shrink-0" aria-hidden />
                    <span className="truncate">{lbl}</span>
                  </button>
                ))}
              </div>
              <form
                onSubmit={(e) => {
                  e.preventDefault()
                  const lbl = customBlockName.trim() || 'Area Baru'
                  setCustomBlockName('')
                  closeMenu()
                  void onAddBlockElement({ label: lbl, elementType: 'area', kind: 'label', width: 240, height: 56 })
                }}
                className="flex gap-1.5 border-t border-line pt-1.5"
              >
                <input
                  value={customBlockName}
                  onChange={(e) => setCustomBlockName(e.target.value)}
                  placeholder="Nama area kustom…"
                  aria-label="Nama area kustom"
                  className="h-9 min-w-0 flex-1 rounded-lg border border-line bg-canvas px-2 text-xs font-semibold text-ink outline-none focus:border-primary-solid"
                />
                <button type="submit" aria-label="Tambah area" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary-solid text-white">
                  <Plus size={14} aria-hidden />
                </button>
              </form>
            </>
          )}
        </DockPopover>
      )}

      {/* ---------- PANEL: ALAT KANVAS ---------- */}
      {openMenu === 'alat' && (
        <DockPopover anchor={anchorEl} width={300} className="space-y-1.5">
          <button
            type="button"
            onClick={onToggleCanvasLock}
            aria-pressed={canvasLocked}
            className={`flex w-full items-center justify-between gap-2 rounded-xl border px-2.5 py-2 text-left text-xs font-bold ${
              canvasLocked ? 'border-warn-text/45 bg-warn-bg text-warn-text' : 'border-line bg-canvas text-ink hover:bg-subtle'
            }`}
          >
            <span className="inline-flex items-center gap-1.5">
              {canvasLocked ? <Lock size={14} aria-hidden /> : <Unlock size={14} aria-hidden />}
              Kunci kanvas
            </span>
            <span className="text-[10px] font-extrabold">{canvasLocked ? 'AKTIF' : 'MATI'}</span>
          </button>

          <button
            type="button"
            onClick={onToggleSeatedTracking}
            aria-pressed={seatedTrackingEnabled}
            className={`flex w-full items-center justify-between gap-2 rounded-xl border px-2.5 py-2 text-left text-xs font-bold ${
              seatedTrackingEnabled ? 'border-primary-solid bg-primary-bg text-primary-text' : 'border-line bg-canvas text-ink hover:bg-subtle'
            }`}
          >
            <span>Pelacakan duduk</span>
            <span className="text-[10px] font-extrabold">{seatedTrackingEnabled ? 'AKTIF' : 'MATI'}</span>
          </button>

          {onAutoArrange && (
            <button
              type="button"
              onClick={async () => {
                closeMenu()
                await onAutoArrange()
              }}
              className="flex w-full items-center gap-1.5 rounded-xl border border-line bg-canvas px-2.5 py-2 text-left text-xs font-bold text-ink hover:bg-subtle"
            >
              <Wand2 size={14} className="text-primary-text" aria-hidden /> Rapikan meja ke grid
            </button>
          )}

          {onMarkAllSeated && (
            <button
              type="button"
              onClick={async () => {
                closeMenu()
                await onMarkAllSeated()
              }}
              className="flex w-full items-center gap-1.5 rounded-xl border border-line bg-canvas px-2.5 py-2 text-left text-xs font-bold text-ink hover:bg-subtle"
            >
              <Check size={14} className="text-primary-text" aria-hidden /> Semua tamu hadir → duduk
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              closeMenu()
              onPrint()
            }}
            className="flex w-full items-center gap-1.5 rounded-xl border border-line bg-canvas px-2.5 py-2 text-left text-xs font-bold text-ink hover:bg-subtle"
          >
            <Printer size={14} className="text-primary-text" aria-hidden /> Cetak denah
          </button>
        </DockPopover>
      )}
    </div>
  )
}
