import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  Armchair,
  Building2,
  Circle,
  Hand,
  MapPin,
  Minus,
  MousePointer2,
  Plus,
  Redo2,
  RotateCw,
  Undo2,
} from 'lucide-react'
import type {
  BulkFloorAddSpec,
  ChairKind,
  FloorBlockKind,
  FloorElementType,
  TableShape,
} from '../../data/repository'
import { formatMixedCapacitySummary } from '../../data/geometry'

/**
 * Popover melayang solid (Excalidraw/FigJam) yang menempel pada tombol pemicu.
 * Dirender lewat portal ke `document.body` agar tidak terpotong `overflow-hidden`
 * kanvas, dengan animasi composite-only (`transform` + `opacity`) sesuai arah buka.
 */
export function DockPopover({
  anchor,
  width,
  preferSide = 'above',
  children,
  className = '',
}: {
  anchor: HTMLElement | null
  width: number
  preferSide?: 'above' | 'below'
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
      const idealLeft = preferSide === 'above' ? a.left + a.width / 2 - w / 2 : a.left
      const left = Math.max(bounds.left + margin, Math.min(idealLeft, bounds.right - margin - w))
      const roomAbove = a.top - bounds.top - margin * 2
      const roomBelow = bounds.bottom - a.bottom - margin * 2
      const openAbove =
        preferSide === 'below'
          ? roomBelow < 200 && roomAbove > roomBelow
          : roomAbove >= 220 || roomAbove >= roomBelow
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
  }, [anchor, width, preferSide])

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
              ...(pos.above ? { bottom: `calc(100dvh - ${Math.round(pos.top)}px)` } : { top: pos.top }),
            }
          : { left: -9999, top: -9999, width }
      }
      className={`no-print floor-island fixed z-[90] overflow-y-auto rounded-2xl p-2.5 [overscroll-behavior:contain] ${
        pos?.above ? 'floor-pop-up' : 'floor-pop-down'
      } ${className}`}
    >
      {children}
    </div>,
    document.body,
  )
}

/* --------------------- Siluet Mini SVG Tampak Atas (FigJam-style) --------------------- */

function MiniTableSvg({
  variant,
}: {
  variant: 'round8' | 'round10' | 'rect8' | 'long12' | 'vip_sofa' | 'empty_round' | 'empty_rect' | 'empty_long'
}) {
  const stroke = 'var(--floor-outline-strong)'
  const chairFill = 'var(--floor-chair-blueprint-back)'
  const chairStroke = 'var(--floor-facility-border)'

  if (variant === 'round8' || variant === 'round10') {
    const n = variant === 'round10' ? 10 : 8
    return (
      <svg width="46" height="32" viewBox="0 0 46 32" aria-hidden className="shrink-0">
        {Array.from({ length: n }, (_, i) => {
          const ang = (Math.PI * 2 * i) / n - Math.PI / 2
          const cx = 23 + Math.cos(ang) * 12.2
          const cy = 16 + Math.sin(ang) * 12.2
          return <circle key={i} cx={cx} cy={cy} r="2.2" fill={chairFill} stroke={chairStroke} strokeWidth="0.9" />
        })}
        <circle cx="23" cy="16" r="8.2" fill="var(--bg-surface)" stroke={stroke} strokeWidth="1.4" />
      </svg>
    )
  }

  if (variant === 'rect8') {
    return (
      <svg width="46" height="32" viewBox="0 0 46 32" aria-hidden className="shrink-0">
        {[15, 23, 31].map((x) => (
          <rect key={`t${x}`} x={x - 2.3} y="3" width="4.6" height="3.6" rx="1.4" fill={chairFill} stroke={chairStroke} strokeWidth="0.9" />
        ))}
        {[15, 23, 31].map((x) => (
          <rect key={`b${x}`} x={x - 2.3} y="25.4" width="4.6" height="3.6" rx="1.4" fill={chairFill} stroke={chairStroke} strokeWidth="0.9" />
        ))}
        <rect x="6" y="13.7" width="3.6" height="4.6" rx="1.4" fill={chairFill} stroke={chairStroke} strokeWidth="0.9" />
        <rect x="36.4" y="13.7" width="3.6" height="4.6" rx="1.4" fill={chairFill} stroke={chairStroke} strokeWidth="0.9" />
        <rect x="11.5" y="8.5" width="23" height="15" rx="3.5" fill="var(--bg-surface)" stroke={stroke} strokeWidth="1.4" />
      </svg>
    )
  }

  if (variant === 'long12') {
    return (
      <svg width="46" height="32" viewBox="0 0 46 32" aria-hidden className="shrink-0">
        {[11, 17, 23, 29, 35].map((x) => (
          <rect key={`t${x}`} x={x - 2} y="4" width="4" height="3.4" rx="1.2" fill={chairFill} stroke={chairStroke} strokeWidth="0.9" />
        ))}
        {[11, 17, 23, 29, 35].map((x) => (
          <rect key={`b${x}`} x={x - 2} y="24.6" width="4" height="3.4" rx="1.2" fill={chairFill} stroke={chairStroke} strokeWidth="0.9" />
        ))}
        <rect x="3" y="14" width="3.2" height="4" rx="1.2" fill={chairFill} stroke={chairStroke} strokeWidth="0.9" />
        <rect x="39.8" y="14" width="3.2" height="4" rx="1.2" fill={chairFill} stroke={chairStroke} strokeWidth="0.9" />
        <rect x="8" y="9.5" width="30" height="13" rx="3" fill="var(--bg-surface)" stroke={stroke} strokeWidth="1.4" />
      </svg>
    )
  }

  if (variant === 'vip_sofa') {
    return (
      <svg width="46" height="32" viewBox="0 0 46 32" aria-hidden className="shrink-0">
        <rect x="11" y="3" width="24" height="4.5" rx="2" fill="var(--accent-primary-bg)" stroke="var(--accent-primary-solid)" strokeWidth="1" />
        <rect x="11" y="24.5" width="24" height="4.5" rx="2" fill="var(--accent-primary-bg)" stroke="var(--accent-primary-solid)" strokeWidth="1" />
        <rect x="10" y="9.5" width="26" height="13" rx="3.5" fill="var(--bg-surface)" stroke={stroke} strokeWidth="1.4" />
      </svg>
    )
  }

  if (variant === 'empty_long') {
    return (
      <svg width="46" height="32" viewBox="0 0 46 32" aria-hidden className="shrink-0">
        <rect x="7" y="9.5" width="32" height="13" rx="3.5" fill="var(--bg-surface)" stroke={stroke} strokeWidth="1.4" strokeDasharray="3 2" />
      </svg>
    )
  }

  if (variant === 'empty_rect') {
    return (
      <svg width="46" height="32" viewBox="0 0 46 32" aria-hidden className="shrink-0">
        <rect x="11" y="8" width="24" height="16" rx="3.5" fill="var(--bg-surface)" stroke={stroke} strokeWidth="1.4" strokeDasharray="3 2" />
      </svg>
    )
  }

  return (
    <svg width="46" height="32" viewBox="0 0 46 32" aria-hidden className="shrink-0">
      <circle cx="23" cy="16" r="9.5" fill="var(--bg-surface)" stroke={stroke} strokeWidth="1.4" strokeDasharray="3 2" />
    </svg>
  )
}

function MiniChairSvg({ variant }: { variant: 'single' | 'row6' | 'sofa2' | 'sofa3' }) {
  const stroke = 'var(--floor-outline-strong)'
  const back = 'var(--floor-chair-blueprint-back)'

  if (variant === 'single') {
    return (
      <svg width="44" height="28" viewBox="0 0 44 28" aria-hidden className="shrink-0">
        <rect x="16" y="19" width="12" height="3.5" rx="1.6" fill={back} stroke={stroke} strokeWidth="1.1" />
        <rect x="15" y="6" width="14" height="12.5" rx="4" fill="var(--bg-surface)" stroke={stroke} strokeWidth="1.3" />
      </svg>
    )
  }

  if (variant === 'row6') {
    return (
      <svg width="44" height="28" viewBox="0 0 44 28" aria-hidden className="shrink-0">
        {[5, 11.5, 18, 24.5, 31, 37.5].map((x) => (
          <g key={x}>
            <rect x={x - 2} y="17.5" width="4" height="2.2" rx="1" fill={back} stroke={stroke} strokeWidth="0.8" />
            <rect x={x - 2.3} y="10" width="4.6" height="7" rx="1.6" fill="var(--bg-surface)" stroke={stroke} strokeWidth="1" />
          </g>
        ))}
      </svg>
    )
  }

  const slots = variant === 'sofa3' ? 3 : 2
  const w = variant === 'sofa3' ? 34 : 26
  const x0 = (44 - w) / 2
  return (
    <svg width="44" height="28" viewBox="0 0 44 28" aria-hidden className="shrink-0">
      <rect x={x0 + 1} y="18.5" width={w - 2} height="3.5" rx="1.6" fill={back} stroke={stroke} strokeWidth="1.1" />
      <rect x={x0} y="7" width={w} height="11" rx="3.5" fill="var(--bg-surface)" stroke={stroke} strokeWidth="1.3" />
      {Array.from({ length: slots - 1 }, (_, i) => {
        const lx = x0 + ((i + 1) * w) / slots
        return <line key={i} x1={lx} y1="9" x2={lx} y2="16" stroke={stroke} strokeOpacity="0.45" strokeWidth="1" />
      })}
    </svg>
  )
}

function MiniFacilitySvg({ kind }: { kind: 'pelaminan' | 'prasmanan' | 'pintu' | 'musik' | 'registrasi' | 'photobooth' }) {
  const stroke = 'var(--floor-outline-strong)'
  const fill = 'var(--floor-facility-bg)'
  const accent = 'var(--accent-primary-solid)'

  switch (kind) {
    case 'pelaminan':
      return (
        <svg width="38" height="26" viewBox="0 0 38 26" aria-hidden className="shrink-0">
          <rect x="3" y="4" width="32" height="18" rx="4" fill={fill} stroke={stroke} strokeWidth="1.3" />
          <path d="M12 10 Q19 5 26 10" fill="none" stroke={accent} strokeWidth="1.4" strokeLinecap="round" />
          <rect x="13" y="13" width="12" height="5" rx="2" fill="var(--bg-surface)" stroke={stroke} strokeWidth="1" />
        </svg>
      )
    case 'prasmanan':
      return (
        <svg width="38" height="26" viewBox="0 0 38 26" aria-hidden className="shrink-0">
          <rect x="4" y="6" width="30" height="14" rx="3.5" fill={fill} stroke={stroke} strokeWidth="1.3" />
          {[11, 19, 27].map((cx) => (
            <circle key={cx} cx={cx} cy="13" r="2.7" fill="var(--bg-surface)" stroke={accent} strokeWidth="1.1" />
          ))}
        </svg>
      )
    case 'pintu':
      return (
        <svg width="38" height="26" viewBox="0 0 38 26" aria-hidden className="shrink-0">
          <line x1="4" y1="20" x2="11" y2="20" stroke={stroke} strokeWidth="1.8" strokeLinecap="round" />
          <line x1="27" y1="20" x2="34" y2="20" stroke={stroke} strokeWidth="1.8" strokeLinecap="round" />
          <line x1="11" y1="20" x2="11" y2="11" stroke={accent} strokeWidth="1.4" strokeLinecap="round" />
          <line x1="27" y1="20" x2="27" y2="11" stroke={accent} strokeWidth="1.4" strokeLinecap="round" />
          <path d="M11 11 A9 9 0 0 1 19 19" fill="none" stroke={stroke} strokeWidth="1.1" strokeDasharray="2 1.8" />
          <path d="M27 11 A9 9 0 0 0 19 19" fill="none" stroke={stroke} strokeWidth="1.1" strokeDasharray="2 1.8" />
        </svg>
      )
    case 'musik':
      return (
        <svg width="38" height="26" viewBox="0 0 38 26" aria-hidden className="shrink-0">
          <rect x="4" y="5" width="30" height="16" rx="4" fill={fill} stroke={stroke} strokeWidth="1.3" />
          <circle cx="11" cy="13" r="3" fill="var(--bg-surface)" stroke={stroke} strokeWidth="1.1" />
          <circle cx="27" cy="13" r="3" fill="var(--bg-surface)" stroke={stroke} strokeWidth="1.1" />
          <rect x="16.5" y="10" width="5" height="6" rx="1.5" fill="var(--accent-primary-bg)" stroke={accent} strokeWidth="1" />
        </svg>
      )
    case 'registrasi':
      return (
        <svg width="38" height="26" viewBox="0 0 38 26" aria-hidden className="shrink-0">
          <rect x="6" y="11" width="26" height="8" rx="2.5" fill={fill} stroke={stroke} strokeWidth="1.3" />
          <circle cx="14" cy="7" r="2.2" fill="var(--accent-primary-bg)" stroke={accent} strokeWidth="1" />
          <circle cx="24" cy="7" r="2.2" fill="var(--accent-primary-bg)" stroke={accent} strokeWidth="1" />
        </svg>
      )
    default:
      return (
        <svg width="38" height="26" viewBox="0 0 38 26" aria-hidden className="shrink-0">
          <rect x="5" y="4" width="28" height="5" rx="2" fill="var(--accent-primary-bg)" stroke={accent} strokeWidth="1.1" />
          <rect x="14" y="14" width="10" height="7" rx="2" fill={fill} stroke={stroke} strokeWidth="1.2" />
          <circle cx="19" cy="17.5" r="1.8" fill="var(--bg-surface)" stroke={stroke} strokeWidth="1" />
        </svg>
      )
  }
}

type DockMenu = 'meja' | 'kursi' | 'fasilitas' | null

const FACILITY_ITEMS: {
  label: string
  kind: FloorBlockKind
  width: number
  height: number
  preview: 'pelaminan' | 'prasmanan' | 'pintu' | 'musik' | 'registrasi' | 'photobooth'
}[] = [
  { label: 'Pelaminan', kind: 'stage', width: 400, height: 96, preview: 'pelaminan' },
  { label: 'Prasmanan', kind: 'catering', width: 200, height: 320, preview: 'prasmanan' },
  { label: 'Pintu Masuk', kind: 'entrance', width: 240, height: 64, preview: 'pintu' },
  { label: 'Panggung Musik', kind: 'stage', width: 304, height: 88, preview: 'musik' },
  { label: 'Meja Registrasi', kind: 'entrance', width: 232, height: 64, preview: 'registrasi' },
  { label: 'Photo Booth', kind: 'custom', width: 216, height: 80, preview: 'photobooth' },
]

const AREA_PRESETS = ['Area VIP', 'Keluarga', 'Rekan Kerja', 'Sahabat']

/** Tombol ikon seragam di pulau Denah: target sentuh nyaman, tooltip lewat `title`. */
export function DockIconButton({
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
  tone?: 'default' | 'primary' | 'soft-active'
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
      className={`inline-flex h-9 w-9 items-center justify-center rounded-xl transition-[transform,background-color,color] duration-[120ms] ease-out active:scale-[0.97] disabled:cursor-not-allowed disabled:opacity-35 ${
        active
          ? tone === 'soft-active'
            ? 'bg-primary-bg text-primary-text ring-1 ring-primary-solid/35'
            : 'bg-primary-solid text-white'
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
 * Dok melayang bawah-tengah bergaya Excalidraw/FigJam:
 * `[Pilih | Geser]` | `[Meja + | Kursi + | Fasilitas]` | `[↻ | Undo | Redo]`
 * Semua kontrol ikon tetap ikon-saja dengan tooltip Bahasa Indonesia akurat.
 */
export default function FloorDock({
  canvasLocked,
  freeRotate,
  onToggleFreeRotate,
  pointerTool,
  onSelectTool,
  onRunBulkAdd,
  onAddBlockElement,
  onUndo,
  onRedo,
  canUndo = false,
  canRedo = false,
}: {
  canvasLocked: boolean
  freeRotate: boolean
  onToggleFreeRotate: () => void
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
}) {
  const [openMenu, setOpenMenu] = useState<DockMenu>(null)
  const [anchorEl, setAnchorEl] = useState<HTMLElement | null>(null)
  const dockRef = useRef<HTMLDivElement>(null)
  const triggerRefs = {
    meja: useRef<HTMLButtonElement>(null),
    kursi: useRef<HTMLButtonElement>(null),
    fasilitas: useRef<HTMLButtonElement>(null),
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

  // Status pembuat kustom meja (mendukung campuran kursi biasa + kursi panjang) & kursi mandiri
  const [tShape, setTShape] = useState<TableShape>('round')
  const [tSingleCount, setTSingleCount] = useState(8)
  const [tBenchCount, setTBenchCount] = useState(0)
  const [tBenchSeats, setTBenchSeats] = useState<2 | 3>(3)
  const [tName, setTName] = useState('')
  const [cKind, setCKind] = useState<ChairKind>('single')
  const [cUnitCount, setCUnitCount] = useState(1)
  const [cLongSeats, setCLongSeats] = useState(3)
  const [blockTab, setBlockTab] = useState<'fasilitas' | 'area'>('fasilitas')
  const [customBlockName, setCustomBlockName] = useState('')

  const totalTableSeats = tSingleCount + tBenchCount * tBenchSeats
  const tableMixSummary = formatMixedCapacitySummary({
    singleChairCount: tSingleCount,
    benchCount: tBenchCount,
    benchSeatCount: tBenchSeats,
  })
  const selectActive = pointerTool === 'select' || canvasLocked
  const panActive = !canvasLocked && pointerTool === 'pan'
  const hasInsertOpen = openMenu !== null

  const emptyTableVariant =
    tShape === 'long' ? 'empty_long' : tShape === 'rect' ? 'empty_rect' : 'empty_round'

  return (
    <div
      ref={dockRef}
      data-floor-overlay
      onPointerDown={(e) => e.stopPropagation()}
      onWheel={(e) => e.stopPropagation()}
      className="no-print floor-island absolute bottom-3 left-1/2 z-40 flex w-fit max-w-[calc(100%-1.5rem)] -translate-x-1/2 flex-wrap items-center justify-center gap-1 rounded-2xl p-1"
      role="toolbar"
      aria-label="Alat denah"
    >
      {/* GRUP 1: ALAT KURSOR (Pilih | Geser) — ikon saja */}
      <div className="inline-flex items-center gap-0.5" role="group" aria-label="Alat kursor">
        <button
          type="button"
          aria-pressed={selectActive}
          onClick={() => {
            closeMenu()
            onSelectTool('select')
          }}
          title="Pilih objek & kotak multi-pilih (V)"
          aria-label="Pilih objek"
          className={`inline-flex h-9 w-9 items-center justify-center rounded-xl transition-[transform,background-color,color] duration-[120ms] ease-out active:scale-[0.97] ${
            selectActive
              ? hasInsertOpen
                ? 'bg-primary-bg text-primary-text'
                : 'bg-primary-solid text-white'
              : 'text-ink hover:bg-subtle'
          }`}
        >
          <MousePointer2 size={16} strokeWidth={1.9} aria-hidden />
        </button>
        <button
          type="button"
          disabled={canvasLocked}
          aria-pressed={panActive}
          onClick={() => {
            closeMenu()
            onSelectTool('pan')
          }}
          title="Geser kanvas (H atau tahan Spasi)"
          aria-label="Geser kanvas"
          className={`inline-flex h-9 w-9 items-center justify-center rounded-xl transition-[transform,background-color,color] duration-[120ms] ease-out active:scale-[0.97] disabled:opacity-35 ${
            panActive
              ? hasInsertOpen
                ? 'bg-primary-bg text-primary-text'
                : 'bg-primary-solid text-white'
              : 'text-ink hover:bg-subtle'
          }`}
        >
          <Hand size={16} strokeWidth={1.9} aria-hidden />
        </button>
      </div>

      <span className="mx-0.5 h-5 w-px bg-line" aria-hidden />

      {/* GRUP 2: TAMBAH ELEMEN (Meja + | Kursi + | Fasilitas) — netral saat tertutup, hijau sage hanya saat terbuka */}
      <div className="inline-flex items-center gap-0.5" role="group" aria-label="Tambah elemen denah">
        <button
          ref={triggerRefs.meja}
          type="button"
          aria-expanded={openMenu === 'meja'}
          onClick={() => toggleMenu('meja')}
          title="Tambah meja & kursi"
          className={`inline-flex h-9 items-center gap-1 rounded-xl px-2.5 text-xs font-bold transition-[transform,background-color,color] duration-[120ms] ease-out active:scale-[0.97] ${
            openMenu === 'meja' ? 'bg-primary-solid text-white' : 'text-ink hover:bg-subtle'
          }`}
        >
          <Circle size={15} strokeWidth={1.9} aria-hidden />
          <span>Meja</span>
          <Plus size={12} strokeWidth={2.2} className={openMenu === 'meja' ? 'text-white/90' : 'text-mute'} aria-hidden />
        </button>

        <button
          ref={triggerRefs.kursi}
          type="button"
          aria-expanded={openMenu === 'kursi'}
          onClick={() => toggleMenu('kursi')}
          title="Tambah kursi mandiri atau kursi panjang"
          className={`inline-flex h-9 items-center gap-1 rounded-xl px-2.5 text-xs font-bold transition-[transform,background-color,color] duration-[120ms] ease-out active:scale-[0.97] ${
            openMenu === 'kursi' ? 'bg-primary-solid text-white' : 'text-ink hover:bg-subtle'
          }`}
        >
          <Armchair size={15} strokeWidth={1.9} aria-hidden />
          <span>Kursi</span>
          <Plus size={12} strokeWidth={2.2} className={openMenu === 'kursi' ? 'text-white/90' : 'text-mute'} aria-hidden />
        </button>

        <button
          ref={triggerRefs.fasilitas}
          type="button"
          aria-expanded={openMenu === 'fasilitas'}
          onClick={() => toggleMenu('fasilitas')}
          title="Tambah fasilitas ruangan atau area duduk"
          className={`inline-flex h-9 items-center gap-1 rounded-xl px-2.5 text-xs font-bold transition-[transform,background-color,color] duration-[120ms] ease-out active:scale-[0.97] ${
            openMenu === 'fasilitas' ? 'bg-primary-solid text-white' : 'text-ink hover:bg-subtle'
          }`}
        >
          <Building2 size={15} strokeWidth={1.9} aria-hidden />
          <span>Fasilitas</span>
        </button>
      </div>

      <span className="mx-0.5 h-5 w-px bg-line" aria-hidden />

      {/* GRUP 3: PUTAR BEBAS & RIWAYAT (↻ | Undo | Redo) — ikon saja */}
      <div className="inline-flex items-center gap-0.5" role="group" aria-label="Putar bebas dan riwayat">
        <DockIconButton
          label={
            freeRotate
              ? 'Putar bebas aktif — tarik gagang putar di atas objek terpilih (klik untuk matikan)'
              : 'Aktifkan gagang putar bebas (0°–360°) pada objek terpilih'
          }
          active={freeRotate}
          tone="soft-active"
          onClick={onToggleFreeRotate}
        >
          <RotateCw size={16} strokeWidth={1.9} aria-hidden />
        </DockIconButton>

        <DockIconButton label="Urungkan perubahan (Ctrl+Z)" onClick={() => onUndo?.()} disabled={!canUndo}>
          <Undo2 size={16} strokeWidth={1.9} aria-hidden />
        </DockIconButton>
        <DockIconButton label="Ulangi perubahan (Ctrl+Shift+Z)" onClick={() => onRedo?.()} disabled={!canRedo}>
          <Redo2 size={16} strokeWidth={1.9} aria-hidden />
        </DockIconButton>
      </div>

      {/* ---------- POPOVER VISUAL: MEJA ---------- */}
      {openMenu === 'meja' && (
        <DockPopover anchor={anchorEl} width={344} preferSide="above" className="space-y-2.5">
          <div className="flex items-center justify-between px-0.5">
            <p className="text-[11px] font-bold text-mute">Pilih bentuk meja</p>
            <span className="text-[10px] font-semibold text-mute">1 ketuk langsung terpasang</span>
          </div>
          <div className="grid grid-cols-3 gap-1.5">
            {(
              [
                { label: 'Bundar', sub: '8 kursi', preview: 'round8' as const, spec: { tableShape: 'round', singleChairCount: 8, benchCount: 0 } },
                { label: 'Bundar', sub: '10 kursi', preview: 'round10' as const, spec: { tableShape: 'round', singleChairCount: 10, benchCount: 0 } },
                { label: 'Persegi', sub: '8 kursi', preview: 'rect8' as const, spec: { tableShape: 'rect', singleChairCount: 8, benchCount: 0 } },
                { label: 'Panjang', sub: '12 kursi', preview: 'long12' as const, spec: { tableShape: 'long', singleChairCount: 12, benchCount: 0 } },
                {
                  label: 'VIP Sofa',
                  sub: '2×3D',
                  preview: 'vip_sofa' as const,
                  spec: { tableShape: 'rect', singleChairCount: 0, benchCount: 2, benchSeatCount: 3, preset: 'two_sides' as const },
                },
                { label: 'Meja saja', sub: '0 kursi', preview: emptyTableVariant, spec: { tableShape: tShape, singleChairCount: 0, benchCount: 0 } },
              ] as {
                label: string
                sub: string
                preview: 'round8' | 'round10' | 'rect8' | 'long12' | 'vip_sofa' | 'empty_round' | 'empty_rect' | 'empty_long'
                spec: Omit<BulkFloorAddSpec, 'originX' | 'originY' | 'includeTable'>
              }[]
            ).map((preset, i) => (
              <button
                key={i}
                type="button"
                onClick={() => {
                  closeMenu()
                  void onRunBulkAdd({ ...preset.spec, includeTable: true })
                }}
                className="flex flex-col items-center gap-1 rounded-xl border border-line bg-canvas px-2 py-2 text-center transition-[transform,border-color,background-color] duration-[120ms] ease-out hover:border-primary-solid hover:bg-primary-bg/35 active:scale-[0.97]"
              >
                <MiniTableSvg variant={preset.preview} />
                <span className="text-[11px] font-bold leading-tight text-ink">{preset.label}</span>
                <span className="text-[10px] font-bold tabular-nums text-primary-text">{preset.sub}</span>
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
                singleChairCount: tSingleCount,
                benchCount: tBenchCount,
                benchSeatCount: tBenchSeats,
              })
              setTName('')
            }}
            className="space-y-1.5 border-t border-line pt-2"
          >
            <div className="flex items-center justify-between gap-2 px-0.5">
              <p className="text-[11px] font-bold text-mute">Ukuran kustom</p>
              <span className="truncate rounded-full bg-primary-bg px-2 py-0.5 text-[10px] font-bold tabular-nums text-primary-text">
                {totalTableSeats === 0 ? 'Meja saja' : tableMixSummary}
              </span>
            </div>
            <div className="grid grid-cols-3 gap-1 rounded-xl bg-subtle p-0.5">
              {(
                [
                  { id: 'round' as TableShape, label: 'Bundar' },
                  { id: 'rect' as TableShape, label: 'Persegi' },
                  { id: 'long' as TableShape, label: 'Panjang' },
                ]
              ).map((sh) => (
                <button
                  key={sh.id}
                  type="button"
                  aria-pressed={tShape === sh.id}
                  title={`Bentuk ${sh.label}`}
                  onClick={() => setTShape(sh.id)}
                  className={`flex h-8 items-center justify-center gap-1.5 rounded-lg text-[11px] font-bold transition-[background-color,color] duration-[120ms] ease-out ${
                    tShape === sh.id ? 'bg-surface text-primary-text shadow-soft' : 'text-mute hover:text-ink'
                  }`}
                >
                  <svg width="14" height="10" viewBox="0 0 14 10" aria-hidden>
                    {sh.id === 'round' ? (
                      <circle cx="7" cy="5" r="4" fill="none" stroke="currentColor" strokeWidth="1.6" />
                    ) : sh.id === 'rect' ? (
                      <rect x="2.5" y="1.5" width="9" height="7" rx="1.8" fill="none" stroke="currentColor" strokeWidth="1.6" />
                    ) : (
                      <rect x="1" y="2.5" width="12" height="5" rx="1.6" fill="none" stroke="currentColor" strokeWidth="1.6" />
                    )}
                  </svg>
                  {sh.label}
                </button>
              ))}
            </div>
            <div className="flex items-center justify-between gap-2 rounded-xl border border-line bg-canvas px-2.5 py-1.5">
              <div className="min-w-0">
                <span className="block text-[11px] font-bold text-ink">Kursi Biasa</span>
                <span className="block text-[10px] font-medium text-mute">1 dudukan / unit</span>
              </div>
              <div className="inline-flex shrink-0 items-center gap-1 font-bold tabular-nums">
                <button
                  type="button"
                  aria-label="Kurangi kursi biasa"
                  onClick={() => setTSingleCount((n) => Math.max(0, n - 1))}
                  className="flex h-7 w-7 items-center justify-center rounded-lg border border-line bg-surface transition-transform duration-[120ms] ease-out active:scale-[0.95]"
                >
                  <Minus size={12} strokeWidth={2} aria-hidden />
                </button>
                <span className="min-w-[1.5rem] text-center text-xs">{tSingleCount}</span>
                <button
                  type="button"
                  aria-label="Tambah kursi biasa"
                  onClick={() => setTSingleCount((n) => Math.min(60, n + 1))}
                  className="flex h-7 w-7 items-center justify-center rounded-lg border border-line bg-surface transition-transform duration-[120ms] ease-out active:scale-[0.95]"
                >
                  <Plus size={12} strokeWidth={2} aria-hidden />
                </button>
              </div>
            </div>
            <div className="flex items-center justify-between gap-2 rounded-xl border border-line bg-canvas px-2.5 py-1.5">
              <div className="flex min-w-0 items-center gap-1.5">
                <div className="min-w-0">
                  <span className="block text-[11px] font-bold text-ink">Kursi Panjang</span>
                  <span className="block text-[10px] font-medium text-mute">{tBenchSeats} dudukan / unit</span>
                </div>
                {tBenchCount > 0 && (
                  <div
                    className="inline-flex shrink-0 items-center rounded-lg bg-subtle p-0.5"
                    role="group"
                    aria-label="Kapasitas kursi panjang"
                  >
                    {([2, 3] as const).map((sz) => (
                      <button
                        key={sz}
                        type="button"
                        aria-pressed={tBenchSeats === sz}
                        onClick={() => setTBenchSeats(sz)}
                        className={`h-6 rounded-md px-1.5 text-[10px] font-extrabold tabular-nums transition-[background-color,color] duration-[120ms] ease-out ${
                          tBenchSeats === sz ? 'bg-surface text-primary-text shadow-soft' : 'text-mute hover:text-ink'
                        }`}
                      >
                        {sz}D
                      </button>
                    ))}
                  </div>
                )}
              </div>
              <div className="inline-flex shrink-0 items-center gap-1 font-bold tabular-nums">
                <button
                  type="button"
                  aria-label="Kurangi kursi panjang"
                  onClick={() => setTBenchCount((n) => Math.max(0, n - 1))}
                  className="flex h-7 w-7 items-center justify-center rounded-lg border border-line bg-surface transition-transform duration-[120ms] ease-out active:scale-[0.95]"
                >
                  <Minus size={12} strokeWidth={2} aria-hidden />
                </button>
                <span className="min-w-[1.5rem] text-center text-xs">{tBenchCount}</span>
                <button
                  type="button"
                  aria-label="Tambah kursi panjang"
                  onClick={() => setTBenchCount((n) => Math.min(20, n + 1))}
                  className="flex h-7 w-7 items-center justify-center rounded-lg border border-line bg-surface transition-transform duration-[120ms] ease-out active:scale-[0.95]"
                >
                  <Plus size={12} strokeWidth={2} aria-hidden />
                </button>
              </div>
            </div>
            <div className="flex gap-1.5">
              <input
                value={tName}
                onChange={(e) => setTName(e.target.value)}
                placeholder="Nama meja (opsional)…"
                aria-label="Nama meja baru"
                className="h-9 min-w-0 flex-1 rounded-xl border border-line bg-surface px-2.5 text-xs font-semibold text-ink"
              />
              <button
                type="submit"
                className="inline-flex h-9 shrink-0 items-center gap-1 rounded-xl bg-primary-solid px-3 text-xs font-bold text-white transition-[transform,filter] duration-[120ms] ease-out hover:brightness-95 active:scale-[0.97]"
              >
                <Plus size={14} strokeWidth={2.2} aria-hidden /> Tambah
              </button>
            </div>
          </form>
        </DockPopover>
      )}

      {/* ---------- POPOVER VISUAL: KURSI ---------- */}
      {openMenu === 'kursi' && (
        <DockPopover anchor={anchorEl} width={304} preferSide="above" className="space-y-2.5">
          <p className="px-0.5 text-[11px] font-bold text-mute">Pilih jenis kursi mandiri</p>
          <div className="grid grid-cols-2 gap-1.5">
            {(
              [
                { label: '1 Kursi', sub: '1 dudukan', preview: 'single' as const, spec: { chairCount: 1, chairKind: 'single' } },
                { label: 'Baris 6', sub: '6 × 1D', preview: 'row6' as const, spec: { chairCount: 6, chairKind: 'single' } },
                { label: 'Kursi Panjang', sub: '2 dudukan', preview: 'sofa2' as const, spec: { chairCount: 1, chairKind: 'sofa', seatCountPerChair: 2 } },
                { label: 'Kursi Panjang', sub: '3 dudukan', preview: 'sofa3' as const, spec: { chairCount: 1, chairKind: 'sofa', seatCountPerChair: 3 } },
              ] as {
                label: string
                sub: string
                preview: 'single' | 'row6' | 'sofa2' | 'sofa3'
                spec: Omit<BulkFloorAddSpec, 'originX' | 'originY' | 'includeTable'>
              }[]
            ).map((preset, i) => (
              <button
                key={i}
                type="button"
                onClick={() => {
                  closeMenu()
                  void onRunBulkAdd({ ...preset.spec, includeTable: false })
                }}
                className="flex flex-col items-center gap-1 rounded-xl border border-line bg-canvas px-2 py-2 text-center transition-[transform,border-color,background-color] duration-[120ms] ease-out hover:border-primary-solid hover:bg-primary-bg/35 active:scale-[0.97]"
              >
                <MiniChairSvg variant={preset.preview} />
                <span className="text-[11px] font-bold leading-tight text-ink">{preset.label}</span>
                <span className="text-[10px] font-bold tabular-nums text-primary-text">{preset.sub}</span>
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
            <p className="px-0.5 text-[11px] font-bold text-mute">Jumlah kustom</p>
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                aria-pressed={cKind === 'single'}
                onClick={() => setCKind('single')}
                className={`h-8 rounded-lg border text-[11px] font-bold transition-colors ${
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
                className={`h-8 rounded-lg border text-[11px] font-bold transition-colors ${
                  cKind === 'sofa'
                    ? 'border-primary-solid bg-primary-bg text-primary-text'
                    : 'border-line bg-surface text-ink hover:bg-subtle'
                }`}
              >
                Kursi Panjang
              </button>
            </div>
            <div className="flex items-center justify-between gap-2 rounded-xl border border-line bg-canvas px-2.5 py-1.5">
              <span className="text-[11px] font-bold text-ink">Jumlah</span>
              <div className="inline-flex items-center gap-1 font-bold tabular-nums">
                <button
                  type="button"
                  aria-label="Kurangi unit"
                  onClick={() => setCUnitCount((n) => Math.max(1, n - 1))}
                  className="flex h-7 w-7 items-center justify-center rounded-lg border border-line bg-surface active:scale-[0.95]"
                >
                  <Minus size={12} strokeWidth={2} aria-hidden />
                </button>
                <span className="min-w-[1.5rem] text-center text-xs">{cUnitCount}</span>
                <button
                  type="button"
                  aria-label="Tambah unit"
                  onClick={() => setCUnitCount((n) => Math.min(30, n + 1))}
                  className="flex h-7 w-7 items-center justify-center rounded-lg border border-line bg-surface active:scale-[0.95]"
                >
                  <Plus size={12} strokeWidth={2} aria-hidden />
                </button>
              </div>
            </div>
            {cKind === 'sofa' && (
              <div className="flex items-center justify-between gap-2 rounded-xl border border-line bg-canvas px-2.5 py-1.5">
                <span className="text-[11px] font-bold text-ink">Dudukan per unit</span>
                <div className="inline-flex items-center gap-1 font-bold tabular-nums">
                  <button
                    type="button"
                    aria-label="Kurangi dudukan"
                    onClick={() => setCLongSeats((s) => Math.max(2, s - 1))}
                    className="flex h-7 w-7 items-center justify-center rounded-lg border border-line bg-surface active:scale-[0.95]"
                  >
                    <Minus size={12} strokeWidth={2} aria-hidden />
                  </button>
                  <span className="min-w-[1.5rem] text-center text-xs">{cLongSeats}</span>
                  <button
                    type="button"
                    aria-label="Tambah dudukan"
                    onClick={() => setCLongSeats((s) => Math.min(10, s + 1))}
                    className="flex h-7 w-7 items-center justify-center rounded-lg border border-line bg-surface active:scale-[0.95]"
                  >
                    <Plus size={12} strokeWidth={2} aria-hidden />
                  </button>
                </div>
              </div>
            )}
            <button type="submit" className="btn-primary !min-h-[36px] w-full text-xs">
              <Plus size={14} strokeWidth={2.2} aria-hidden />
              {cKind === 'sofa' ? `Tambah ${cUnitCount} Kursi Panjang (${cLongSeats}D)` : `Tambah ${cUnitCount} Kursi`}
            </button>
          </form>
        </DockPopover>
      )}

      {/* ---------- POPOVER VISUAL: FASILITAS & AREA ---------- */}
      {openMenu === 'fasilitas' && (
        <DockPopover anchor={anchorEl} width={332} preferSide="above" className="space-y-2.5">
          <div className="grid grid-cols-2 gap-0.5 rounded-xl bg-subtle p-0.5">
            <button
              type="button"
              aria-pressed={blockTab === 'fasilitas'}
              onClick={() => setBlockTab('fasilitas')}
              className={`flex h-8 items-center justify-center gap-1.5 rounded-lg text-[11px] font-bold transition-[background-color,color] duration-[120ms] ease-out ${
                blockTab === 'fasilitas' ? 'bg-surface text-ink shadow-soft' : 'text-mute hover:text-ink'
              }`}
            >
              <Building2 size={13} strokeWidth={1.9} aria-hidden /> Fasilitas
            </button>
            <button
              type="button"
              aria-pressed={blockTab === 'area'}
              onClick={() => setBlockTab('area')}
              className={`flex h-8 items-center justify-center gap-1.5 rounded-lg text-[11px] font-bold transition-[background-color,color] duration-[120ms] ease-out ${
                blockTab === 'area' ? 'bg-surface text-primary-text shadow-soft' : 'text-mute hover:text-ink'
              }`}
            >
              <MapPin size={13} strokeWidth={1.9} aria-hidden /> Area Duduk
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
                    className="flex items-center gap-2 rounded-xl border border-line bg-canvas px-2 py-2 text-left text-[11px] font-bold text-ink transition-[transform,border-color,background-color] duration-[120ms] ease-out hover:border-primary-solid hover:bg-primary-bg/35 active:scale-[0.97]"
                  >
                    <MiniFacilitySvg kind={fp.preview} />
                    <span className="min-w-0 flex-1 truncate">{fp.label}</span>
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
                className="flex gap-1.5 border-t border-line pt-2"
              >
                <input
                  value={customBlockName}
                  onChange={(e) => setCustomBlockName(e.target.value)}
                  placeholder="Nama fasilitas lain…"
                  aria-label="Nama fasilitas lain"
                  className="h-9 min-w-0 flex-1 rounded-xl border border-line bg-canvas px-2.5 text-xs font-semibold text-ink"
                />
                <button
                  type="submit"
                  aria-label="Tambah fasilitas"
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-primary-solid text-white active:scale-[0.97]"
                >
                  <Plus size={14} strokeWidth={2.2} aria-hidden />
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
                    className="flex items-center gap-2 rounded-xl border border-dashed border-primary-solid/55 bg-primary-bg/25 px-2.5 py-2 text-left text-[11px] font-bold text-primary-text transition-[transform,border-color,background-color] duration-[120ms] ease-out hover:border-primary-solid hover:bg-primary-bg/50 active:scale-[0.97]"
                  >
                    <MapPin size={13} strokeWidth={1.9} className="shrink-0" aria-hidden />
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
                className="flex gap-1.5 border-t border-line pt-2"
              >
                <input
                  value={customBlockName}
                  onChange={(e) => setCustomBlockName(e.target.value)}
                  placeholder="Nama area kustom…"
                  aria-label="Nama area kustom"
                  className="h-9 min-w-0 flex-1 rounded-xl border border-line bg-canvas px-2.5 text-xs font-semibold text-ink"
                />
                <button
                  type="submit"
                  aria-label="Tambah area"
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-primary-solid text-white active:scale-[0.97]"
                >
                  <Plus size={14} strokeWidth={2.2} aria-hidden />
                </button>
              </form>
            </>
          )}
        </DockPopover>
      )}
    </div>
  )
}
