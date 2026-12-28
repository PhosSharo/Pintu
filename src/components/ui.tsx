import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from 'react'
import { createPortal } from 'react-dom'
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  Crown,
  Minus,
  Plus,
  Search,
  X,
} from 'lucide-react'
import type { AttendanceStatus, Guest, GuestCategory } from '../data/repository'
import { relativeTime } from '../lib/format'
import { AttendanceBadge, CategoryBadge, GuestSignals } from './badges'
import { SeatIcon } from '../icons'

/* ------------------------------- Stats strip ------------------------------- */

export interface StatStripItem {
  id: string
  label: string
  title?: string
  value: number | string
  sub?: string
  tone?: 'primary' | 'absent' | 'default'
  highlightBg?: boolean
  /** Progres opsional 0..1 pada tepi bawah sel (0px tinggi tambahan). */
  progress?: number
}

/**
 * Bilah metrik atas seragam untuk layar Pintu (potret) dan Ringkasan.
 * Menjaga tinggi, garis pemisah, dan tipografi identik saat berpindah tab.
 */
export function EventStatsStrip({
  items,
  className = '',
}: {
  items: StatStripItem[]
  className?: string
}) {
  const colsClass =
    items.length === 2
      ? 'grid-cols-2'
      : items.length === 3
        ? 'grid-cols-3'
        : 'grid-cols-4'

  return (
    <div className={`no-print card grid shrink-0 overflow-hidden divide-x divide-line ${colsClass} ${className}`}>
      {items.map((item) => {
        const valueTone =
          item.tone === 'primary'
            ? 'text-primary-text'
            : item.tone === 'absent'
              ? 'text-absent-text'
              : 'text-ink'
        return (
          <div
            key={item.id}
            className={`relative min-w-0 px-2.5 py-2 md:landscape:px-4 md:landscape:py-2.5 lg:px-4 lg:py-2.5 ${
              item.highlightBg ? 'bg-primary-bg/45' : ''
            }`}
          >
            <p
              title={item.title ?? item.label}
              className={`truncate text-[10px] leading-tight md:landscape:text-xs lg:text-xs ${
                item.highlightBg ? 'font-bold text-primary-text' : 'font-semibold text-mute'
              }`}
            >
              {item.label}
            </p>
            <p
              className={`mt-0.5 truncate font-display text-lg font-semibold leading-none tabular-nums md:landscape:mt-1 md:landscape:text-2xl lg:mt-1 lg:text-2xl ${valueTone}`}
            >
              {item.value}
              {item.sub ? (
                <span
                  className={`ml-0.5 text-[10px] leading-none md:landscape:ml-1 md:landscape:text-sm lg:ml-1 lg:text-sm ${
                    item.highlightBg ? 'font-semibold text-primary-text/85' : 'font-normal text-mute'
                  }`}
                >
                  {item.sub}
                </span>
              ) : null}
            </p>
            {typeof item.progress === 'number' && (
              <div className="pointer-events-none absolute inset-x-0 bottom-0 h-[2.5px] bg-subtle/80" aria-hidden>
                <div
                  className="h-full origin-left bg-primary-solid transition-transform duration-300"
                  style={{ transform: `scaleX(${Math.max(0, Math.min(1, item.progress))})` }}
                />
              </div>
            )}
          </div>
        )
      })}
    </div>
  )
}

/* ------------------------------- Stepper ------------------------------- */

export function Stepper({
  value,
  onChange,
  min = 1,
  max = 999,
  big = false,
  label,
}: {
  value: number
  onChange: (n: number) => void
  min?: number
  max?: number
  big?: boolean
  label: string
}) {
  const set = (n: number) => onChange(Math.min(max, Math.max(min, n)))
  const btn = big ? 'h-[64px] w-[64px]' : 'h-[44px] w-[44px]'
  return (
    <div className="inline-flex items-center gap-1.5" role="group" aria-label={label}>
      <button type="button" className={`btn-soft ${btn} !min-h-0 !px-0`} onClick={() => set(value - 1)} disabled={value <= min} aria-label="Kurangi">
        <Minus size={big ? 24 : 18} aria-hidden />
      </button>
      <input
        inputMode="numeric"
        name="jumlah"
        autoComplete="off"
        aria-label={label}
        value={value}
        onChange={(e) => {
          const n = parseInt(e.target.value.replace(/\D/g, ''), 10)
          if (!isNaN(n)) set(n)
        }}
        onFocus={(e) => e.target.select()}
        className={`rounded-xl border border-line bg-surface text-center font-bold tabular-nums ${big ? 'h-[64px] w-[80px] text-3xl' : 'h-[44px] w-[60px] text-base'}`}
      />
      <button type="button" className={`btn-soft ${btn} !min-h-0 !px-0`} onClick={() => set(value + 1)} disabled={value >= max} aria-label="Tambah">
        <Plus size={big ? 24 : 18} aria-hidden />
      </button>
    </div>
  )
}

/* -------------------------------- Pills -------------------------------- */

export function VipPill() {
  return (
    <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-vip-bg px-2 py-0.5 text-xs font-bold text-vip-text">
      <Crown size={13} aria-hidden /> VIP
    </span>
  )
}

/**
 * Kategori tamu sebagai **titik warna + nama**, bukan pil berisi.
 * Lihat `components/badges.tsx` untuk tata bahasa lencana lengkap.
 */
export function CategoryPill({ name, color }: { name?: string; color?: string }) {
  return <CategoryBadge name={name} color={color} />
}

export function OverCapacity({ by }: { by: number }) {
  return (
    <span className="pill bg-warn-bg text-warn-text">
      <AlertTriangle size={15} aria-hidden /> Kelebihan +{by} kursi
    </span>
  )
}

/** Nomor meja: metadata netral dengan ikon kursi, bukan pil status. */
export function TableBadge({ name }: { name?: string }) {
  return name ? (
    <span className="inline-flex max-w-[14rem] shrink-0 items-center gap-1 whitespace-nowrap text-xs font-semibold text-ink">
      <SeatIcon size={13} className="shrink-0 text-mute" />
      <span className="truncate">{name}</span>
    </span>
  ) : (
    <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap text-xs font-semibold text-warn-text">
      Belum Ada Meja
    </span>
  )
}

/**
 * Status kehadiran dalam bentuk kanonis (lihat `badges.tsx`): ikon + label.
 * Angka pax tidak lagi digabung di dalam pil agar tidak bertabrakan dengan
 * metadata orang di baris yang sama.
 */
export function StatusPill({
  arrived,
  invited,
  attendanceStatus,
  arrivedAt,
}: {
  arrived: number
  invited: number
  attendanceStatus?: AttendanceStatus
  /** Waktu check-in terakhir; ditampilkan sebagai "baru saja" agar antrean terbaca cepat. */
  arrivedAt?: string
}) {
  const status: AttendanceStatus =
    attendanceStatus === 'tidak_hadir' ? 'tidak_hadir' : arrived > 0 || attendanceStatus === 'hadir' ? 'hadir' : 'belum_hadir'
  return (
    <span className="inline-flex flex-col items-end gap-0.5">
      <span className="inline-flex items-center gap-1.5">
        {status === 'hadir' && arrivedAt && (
          <span className="text-[11px] font-semibold tabular-nums text-mute">{relativeTime(arrivedAt)}</span>
        )}
        <AttendanceBadge status={status} arrived={arrived} invited={invited} />
      </span>
    </span>
  )
}

/** Sinyal tamu yang konsisten: kategori (titik warna), pax, dan walk-in. */
export function GuestPills({ g }: { g: Guest }) {
  return <GuestSignals g={g} />
}

/** Pilihan kategori aktif untuk filter dan formulir. */
export function categoryOptions(categories: GuestCategory[]): { value: string; label: string }[] {
  return categories.map((c) => ({ value: c.id, label: c.name }))
}

/* ------------------------------ Search bar ----------------------------- */

export const SearchBar = function SearchBar({
  value,
  onChange,
  placeholder,
  onEnter,
  inputRef,
  compact = false,
  className = '',
}: {
  value: string
  onChange: (v: string) => void
  placeholder: string
  onEnter?: () => void
  inputRef?: React.Ref<HTMLInputElement>
  compact?: boolean
  className?: string
}) {
  return (
    <div className={`relative min-w-0 ${className}`}>
      <Search
        className={`pointer-events-none absolute top-1/2 -translate-y-1/2 text-mute ${compact ? 'left-3' : 'left-3.5'}`}
        size={compact ? 16 : 18}
        aria-hidden
      />
      <input
        ref={inputRef}
        type="search"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => e.key === 'Enter' && onEnter?.()}
        placeholder={placeholder}
        title={placeholder}
        aria-label={placeholder}
        autoComplete="off"
        name="cari"
        spellCheck={false}
        enterKeyHint="search"
        className={`field ${compact ? '!pl-9' : '!pl-10'} ${value ? '!pr-10' : '!pr-3.5'} ${
          compact ? '!min-h-[42px] text-sm' : '!min-h-[46px] text-sm sm:text-[15px]'
        } [&::-webkit-search-cancel-button]:hidden`}
      />
      {value && (
        <button
          type="button"
          onClick={() => onChange('')}
          aria-label="Hapus pencarian"
          className="absolute right-1.5 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-lg bg-subtle text-ink transition-transform hover:bg-line/70 active:scale-95"
        >
          <X size={16} aria-hidden />
        </button>
      )}
    </div>
  )
}

export function FilterPills<T extends string>({ options, value, onChange }: { options: { id: T; label: string }[]; value: T; onChange: (v: T) => void }) {
  return (
    <div className="flex flex-wrap gap-2" role="group" aria-label="Filter">
      {options.map((o) => (
        <button
          key={o.id}
          type="button"
          aria-pressed={value === o.id}
          onClick={() => onChange(o.id)}
          className={`min-h-[44px] rounded-full border px-4 text-sm font-semibold transition-[transform,background-color] duration-150 active:scale-[0.97] xl:min-h-[46px] xl:px-5 xl:text-base ${
            value === o.id ? 'border-primary-solid bg-primary-solid text-white' : 'border-line bg-surface text-ink hover:bg-subtle'
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

/* ------------------------- Custom Select Dropdown ------------------------- */

export type SelectTone = 'default' | 'primary' | 'vip' | 'warn' | 'danger' | 'muted'

export interface SelectOption<T extends string = string> {
  value: T
  label: string
  sub?: string
  badge?: string
  /** Warna indikator titik halus (mis. warna kategori/tipe tamu dari palet NERO). */
  dotColor?: string
  /** Nada semantik opsional untuk pewarnaan item & pill terpilih. */
  tone?: SelectTone
}

function selectTriggerToneClasses(
  tone: SelectTone,
  open: boolean,
  variant: 'default' | 'pill' | 'tag',
): string {
  if (variant === 'tag') {
    switch (tone) {
      case 'primary':
        return open
          ? 'border-primary-solid/75 bg-primary-bg text-primary-text'
          : 'border-transparent bg-primary-bg text-primary-text hover:brightness-95'
      case 'vip':
        return open
          ? 'border-vip-text/65 bg-vip-bg text-vip-text'
          : 'border-transparent bg-vip-bg text-vip-text hover:brightness-95'
      case 'warn':
        return open
          ? 'border-warn-text/65 bg-warn-bg text-warn-text'
          : 'border-transparent bg-warn-bg text-warn-text hover:brightness-95'
      case 'danger':
        return open
          ? 'border-absent-text/65 bg-absent-bg text-absent-text'
          : 'border-transparent bg-absent-bg text-absent-text hover:brightness-95'
      case 'muted':
        return open
          ? 'border-primary-solid/60 bg-subtle text-ink'
          : 'border-transparent bg-subtle/75 text-mute hover:bg-subtle hover:text-ink'
      default:
        return open
          ? 'border-primary-solid/60 bg-subtle text-ink'
          : 'border-transparent bg-subtle/85 text-ink hover:bg-subtle'
    }
  }
  const isPill = variant === 'pill'
  switch (tone) {
    case 'primary':
      return open
        ? 'border-primary-solid bg-primary-bg text-primary-text ring-2 ring-primary-solid/20'
        : 'border-primary-solid/40 bg-primary-bg text-primary-text hover:border-primary-solid/70 hover:brightness-95'
    case 'vip':
      return open
        ? 'border-vip-text bg-vip-bg text-vip-text ring-2 ring-vip-text/20'
        : 'border-vip-text/35 bg-vip-bg text-vip-text hover:border-vip-text/60 hover:brightness-95'
    case 'warn':
      return open
        ? 'border-warn-text bg-warn-bg text-warn-text ring-2 ring-warn-text/20'
        : 'border-warn-text/35 bg-warn-bg text-warn-text hover:border-warn-text/60 hover:brightness-95'
    case 'danger':
      return open
        ? 'border-absent-text bg-absent-bg text-absent-text ring-2 ring-absent-text/20'
        : 'border-absent-text/35 bg-absent-bg text-absent-text hover:border-absent-text/60 hover:brightness-95'
    case 'muted':
      return open
        ? 'border-primary-solid bg-subtle text-ink ring-2 ring-primary-solid/20'
        : 'border-line/85 bg-subtle/75 text-mute hover:border-[var(--border-hover)] hover:bg-subtle hover:text-ink'
    default:
      return open
        ? 'border-primary-solid bg-surface text-ink ring-2 ring-primary-solid/20'
        : isPill
          ? 'border-line bg-canvas text-ink hover:border-[var(--border-hover)] hover:bg-subtle/60'
          : 'border-line bg-surface text-ink hover:border-[var(--border-hover)] hover:bg-subtle/40'
  }
}

function selectOptionActiveClasses(tone?: SelectTone): string {
  switch (tone) {
    case 'vip':
      return 'bg-vip-bg font-bold text-vip-text'
    case 'warn':
      return 'bg-warn-bg font-bold text-warn-text'
    case 'danger':
      return 'bg-absent-bg font-bold text-absent-text'
    case 'muted':
      return 'bg-subtle font-bold text-ink'
    default:
      return 'bg-primary-bg font-bold text-primary-text'
  }
}

function selectCheckBadgeClasses(tone?: SelectTone): string {
  switch (tone) {
    case 'vip':
      return 'bg-vip-text/15 text-vip-text'
    case 'warn':
      return 'bg-warn-text/15 text-warn-text'
    case 'danger':
      return 'bg-absent-text/15 text-absent-text'
    case 'muted':
      return 'bg-ink/10 text-ink'
    default:
      return 'bg-primary-solid/15 text-primary-text'
  }
}

function selectToneDotClass(tone?: SelectTone): string | null {
  switch (tone) {
    case 'primary':
      return 'bg-primary-solid'
    case 'vip':
      return 'bg-vip-text'
    case 'warn':
      return 'bg-warn-text'
    case 'danger':
      return 'bg-absent-text'
    case 'muted':
      return 'bg-mute/50'
    default:
      return null
  }
}

/**
 * Dropdown kustom bergaya penuh (menggantikan kotak <select> bawaan sistem operasi yang kaku)
 * dengan daftar bergulir halus, tanda centang aktif, indikator warna/nada semantik,
 * anti-terpotong (label pemicu & opsi selalu terbaca utuh), navigasi tombol panah/Escape,
 * dan ramah sentuhan tablet.
 */
export function SelectDropdown<T extends string = string>({
  id,
  value,
  onChange,
  options,
  ariaLabel,
  placeholder = 'Pilih…',
  compact = false,
  variant = 'default',
  tone,
  noTruncate = false,
  singleLine = false,
  insetFocus = false,
  className = '',
  leadingIcon,
  disabled = false,
  fitTrigger = false,
  dataCellRow,
  dataCellCol,
  onTriggerKeyDown,
}: {
  id?: string
  value: T
  onChange: (next: T) => void
  options: SelectOption<T>[]
  ariaLabel: string
  placeholder?: string
  compact?: boolean
  variant?: 'default' | 'pill' | 'tag'
  tone?: SelectTone
  /** Pastikan teks tombol pemicu selalu tampil utuh dalam satu baris tanpa terpotong elipsis. */
  noTruncate?: boolean
  /** Jaga tombol pemicu tetap satu baris rapi (elipsis bila teks melebihi lebar kolom). */
  singleLine?: boolean
  /** Gunakan cincin fokus inset agar tidak terpotong di dalam tabel `overflow-hidden`. */
  insetFocus?: boolean
  className?: string
  leadingIcon?: ReactNode
  disabled?: boolean
  fitTrigger?: boolean
  dataCellRow?: string
  dataCellCol?: string
  onTriggerKeyDown?: (e: ReactKeyboardEvent<HTMLButtonElement>) => void
}) {
  const [menuPos, setMenuPos] = useState<{
    left: number
    top?: number
    bottom?: number
    minWidth: number
    flipUp: boolean
  } | null>(null)
  const [activeIdx, setActiveIdx] = useState<number>(-1)
  const rootRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const optionRefs = useRef<(HTMLButtonElement | null)[]>([])
  const open = menuPos !== null

  const selectedIndex = options.findIndex((o) => o.value === value)
  const selected = selectedIndex >= 0 ? options[selectedIndex] : undefined
  const isPill = variant === 'pill'
  const isTag = variant === 'tag'
  const isCompactToken = isPill || isTag
  const resolvedTone: SelectTone = tone ?? (isCompactToken && selected?.tone ? selected.tone : 'default')
  const triggerDotColor = selected?.dotColor
  const triggerToneDot = !triggerDotColor && isCompactToken && resolvedTone !== 'default'
    ? selectToneDotClass(resolvedTone)
    : null
  const tokenAutoWidth = isCompactToken && !className.includes('w-full')

  const openMenu = () => {
    if (disabled) return
    const rect = rootRef.current?.getBoundingClientRect()
    if (!rect) return
    const minWidth = fitTrigger ? Math.max(rect.width, 136) : Math.max(rect.width, 196)
    const spaceBelow = window.innerHeight - rect.bottom
    const flipUp = spaceBelow < 240 && rect.top > 240
    setActiveIdx(selectedIndex >= 0 ? selectedIndex : 0)
    setMenuPos({
      left: Math.max(8, Math.min(rect.left, window.innerWidth - minWidth - 8)),
      minWidth,
      flipUp,
      ...(flipUp ? { bottom: window.innerHeight - rect.top + 6 } : { top: rect.bottom + 6 }),
    })
  }

  const toggleOpen = () => {
    if (disabled) return
    if (open) {
      setMenuPos(null)
      return
    }
    openMenu()
  }

  // Sesuaikan posisi horizontal & vertikal setelah menu terukur agar tidak pernah terpotong tepi layar.
  useLayoutEffect(() => {
    if (!open || !menuPos || !menuRef.current || !rootRef.current) return
    const menuRect = menuRef.current.getBoundingClientRect()
    const triggerRect = rootRef.current.getBoundingClientRect()
    const margin = 8

    let nextLeft = menuPos.left
    if (menuRect.right > window.innerWidth - margin) {
      const rightAligned = triggerRect.right - menuRect.width
      nextLeft = Math.max(margin, Math.min(rightAligned, window.innerWidth - menuRect.width - margin))
    }
    if (nextLeft < margin) nextLeft = margin

    let nextTop = menuPos.top
    let nextBottom = menuPos.bottom
    let nextFlipUp = menuPos.flipUp
    if (
      !menuPos.flipUp &&
      menuRect.bottom > window.innerHeight - margin &&
      triggerRect.top > menuRect.height + 14
    ) {
      nextTop = undefined
      nextBottom = window.innerHeight - triggerRect.top + 6
      nextFlipUp = true
    }

    if (
      Math.abs(nextLeft - menuPos.left) > 0.5 ||
      nextTop !== menuPos.top ||
      nextBottom !== menuPos.bottom ||
      nextFlipUp !== menuPos.flipUp
    ) {
      setMenuPos((prev) =>
        prev
          ? { ...prev, left: nextLeft, top: nextTop, bottom: nextBottom, flipUp: nextFlipUp }
          : prev,
      )
    }
  }, [open, menuPos, options.length])

  useEffect(() => {
    if (!open) return

    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node
      if (rootRef.current?.contains(target) || menuRef.current?.contains(target)) return
      setMenuPos(null)
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        setMenuPos(null)
        triggerRef.current?.focus()
        return
      }
      if (e.key === 'Tab') {
        setMenuPos(null)
        return
      }
      if (options.length === 0) return
      if (e.key === 'ArrowDown') {
        e.preventDefault()
        setActiveIdx((prev) => {
          const next = prev < 0 ? 0 : (prev + 1) % options.length
          optionRefs.current[next]?.scrollIntoView({ block: 'nearest' })
          return next
        })
      } else if (e.key === 'ArrowUp') {
        e.preventDefault()
        setActiveIdx((prev) => {
          const next = prev <= 0 ? options.length - 1 : prev - 1
          optionRefs.current[next]?.scrollIntoView({ block: 'nearest' })
          return next
        })
      } else if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault()
        e.stopPropagation()
        const picked = options[activeIdx]
        if (picked) {
          onChange(picked.value)
        }
        setMenuPos(null)
        triggerRef.current?.focus()
      }
    }
    const onScrollOrResize = (e: Event) => {
      if (e.type === 'scroll' && menuRef.current?.contains(e.target as Node)) return
      setMenuPos(null)
    }
    window.addEventListener('pointerdown', onPointerDown)
    window.addEventListener('keydown', onKeyDown, true)
    window.addEventListener('scroll', onScrollOrResize, true)
    window.addEventListener('resize', onScrollOrResize)
    return () => {
      window.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('keydown', onKeyDown, true)
      window.removeEventListener('scroll', onScrollOrResize, true)
      window.removeEventListener('resize', onScrollOrResize)
    }
  }, [open, options, activeIdx, onChange])

  const triggerSizeClasses = isTag
    ? compact
      ? 'min-h-[26px] rounded-[3px] px-2 py-0.5 text-xs font-semibold leading-tight'
      : 'min-h-[30px] rounded-[3px] px-2.5 py-1 text-xs font-semibold leading-tight'
    : isPill
      ? compact
        ? 'min-h-[34px] rounded-full pl-3 pr-2.5 py-1 text-xs font-bold'
        : 'min-h-[38px] rounded-full pl-3.5 pr-2.5 py-1.5 text-xs font-bold'
      : compact
        ? 'min-h-[42px] rounded-xl px-3 py-1.5 text-sm font-semibold'
        : 'min-h-[48px] rounded-xl px-3.5 py-2 text-sm font-semibold xl:text-base'

  const chevronToneClass = open
    ? resolvedTone === 'vip'
      ? 'rotate-180 text-vip-text'
      : resolvedTone === 'warn'
        ? 'rotate-180 text-warn-text'
        : 'rotate-180 text-primary-text'
    : resolvedTone === 'default' || resolvedTone === 'muted'
      ? 'text-mute'
      : 'text-current opacity-75'

  return (
    <div
      ref={rootRef}
      className={`relative ${tokenAutoWidth ? 'inline-block max-w-full align-middle' : ''} ${className}`}
    >
      <button
        ref={triggerRef}
        id={id}
        type="button"
        disabled={disabled}
        aria-label={ariaLabel}
        title={singleLine && selected ? selected.label : undefined}
        aria-haspopup="listbox"
        aria-expanded={open}
        data-cell-row={dataCellRow}
        data-cell-col={dataCellCol}
        onClick={toggleOpen}
        onKeyDown={(e) => {
          onTriggerKeyDown?.(e)
          if (e.defaultPrevented) return
          if (!open && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
            e.preventDefault()
            openMenu()
          }
        }}
        className={`flex select-none items-center justify-between ${isTag ? 'gap-1.5' : 'gap-2'} border text-left transition-[border-color,background-color,box-shadow,transform] duration-150 active:scale-[0.985] disabled:pointer-events-none ${
          isCompactToken ? 'disabled:opacity-80' : 'disabled:opacity-45'
        } ${tokenAutoWidth ? (noTruncate ? 'w-max' : 'w-max max-w-full') : 'w-full'} ${
          insetFocus ? (isTag ? 'notion-cell-focus' : 'focus-inset') : ''
        } ${triggerSizeClasses} ${selectTriggerToneClasses(resolvedTone, open, variant)}`}
      >
        <span className={`flex items-center ${isTag ? 'gap-1.5' : 'gap-2'} ${noTruncate ? 'shrink-0' : 'min-w-0 flex-1'}`}>
          {leadingIcon && <span className="shrink-0 text-primary-text">{leadingIcon}</span>}
          {triggerDotColor ? (
            <span
              aria-hidden
              className={`${isTag ? 'h-1.5 w-1.5 rounded-[2px]' : 'h-2 w-2 rounded-full'} shrink-0 border border-ink/15`}
              style={{ backgroundColor: triggerDotColor }}
            />
          ) : triggerToneDot ? (
            <span aria-hidden className={`${isTag ? 'h-1.5 w-1.5 rounded-[2px]' : 'h-2 w-2 rounded-full'} shrink-0 ${triggerToneDot}`} />
          ) : null}
          <span
            className={`${
              noTruncate
                ? 'whitespace-nowrap'
                : singleLine
                  ? 'truncate whitespace-nowrap'
                  : 'whitespace-normal break-words leading-snug'
            } ${selected ? '' : 'font-medium text-mute'}`}
          >
            {selected ? selected.label : placeholder}
          </span>
        </span>
        {!disabled && (
          <ChevronDown
            size={isTag ? 12 : isPill ? 14 : 16}
            aria-hidden
            className={`shrink-0 transition-transform duration-150 ${chevronToneClass}`}
          />
        )}
      </button>

      {open &&
        menuPos &&
        createPortal(
          <div
            ref={menuRef}
            role="listbox"
            aria-label={ariaLabel}
            onWheel={(e) => e.stopPropagation()}
            style={{
              position: 'fixed',
              left: menuPos.left,
              top: menuPos.top,
              bottom: menuPos.bottom,
              width: 'max-content',
              minWidth: menuPos.minWidth,
              maxWidth: 'min(24rem, calc(100vw - 16px))',
              zIndex: 120,
            }}
            className={`animate-pop max-h-[18rem] space-y-0.5 overflow-y-auto rounded-2xl border border-line bg-surface p-1.5 shadow-island [overscroll-behavior:contain] ${
              menuPos.flipUp ? 'origin-bottom' : 'origin-top'
            }`}
          >
            {options.map((opt, idx) => {
              const active = opt.value === value
              const highlighted = idx === activeIdx && !active
              const toneDot = !opt.dotColor ? selectToneDotClass(opt.tone) : null
              return (
                <button
                  key={opt.value}
                  ref={(el) => {
                    optionRefs.current[idx] = el
                  }}
                  type="button"
                  role="option"
                  aria-selected={active}
                  onPointerEnter={() => setActiveIdx(idx)}
                  onClick={() => {
                    onChange(opt.value)
                    setMenuPos(null)
                    triggerRef.current?.focus()
                  }}
                  className={`flex min-h-[40px] w-full select-none items-center justify-between gap-3 rounded-xl px-3 py-2 text-left text-sm transition-[background-color,color,transform] duration-150 active:scale-[0.985] ${
                    active
                      ? selectOptionActiveClasses(opt.tone)
                      : highlighted
                        ? 'bg-subtle font-medium text-ink'
                        : 'font-medium text-ink hover:bg-subtle/80'
                  }`}
                >
                  <div className="flex min-w-0 flex-1 items-start gap-2.5">
                    {opt.dotColor ? (
                      <span
                        aria-hidden
                        className="mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full border border-ink/15"
                        style={{ backgroundColor: opt.dotColor }}
                      />
                    ) : toneDot ? (
                      <span aria-hidden className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${toneDot}`} />
                    ) : null}
                    <div className="min-w-0 flex-1">
                      <p className="whitespace-normal break-words leading-snug">{opt.label}</p>
                      {opt.sub && (
                        <p className="mt-0.5 whitespace-normal break-words text-xs font-normal leading-snug text-mute">
                          {opt.sub}
                        </p>
                      )}
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    {opt.badge && (
                      <span
                        className={`rounded-full px-2 py-0.5 text-[11px] font-bold tabular-nums ${
                          active ? 'bg-surface/80 text-current' : 'bg-subtle text-mute'
                        }`}
                      >
                        {opt.badge}
                      </span>
                    )}
                    {active && (
                      <span
                        aria-hidden
                        className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full ${selectCheckBadgeClasses(opt.tone)}`}
                      >
                        <Check size={13} strokeWidth={2.6} />
                      </span>
                    )}
                  </div>
                </button>
              )
            })}
          </div>,
          document.body,
        )}
    </div>
  )
}

/* -------------------------------- Modal -------------------------------- */

/**
 * dismissOnBackdrop=false untuk formulir: ketukan tak sengaja di luar kotak
 * tidak boleh membuang data yang sedang diketik.
 */
export function Modal({
  title,
  onClose,
  children,
  footer,
  wide = false,
  dismissOnBackdrop = true,
}: {
  title: string
  onClose: () => void
  children: ReactNode
  /** Footer tetap/lengket di bawah dialog agar tombol utama selalu terlihat di tablet. */
  footer?: ReactNode
  wide?: boolean
  dismissOnBackdrop?: boolean
}) {
  const ref = useRef<HTMLDivElement>(null)
  const closeRef = useRef(onClose)
  closeRef.current = onClose

  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null
    const root = ref.current
    // Fokus ke kolom pertama bila ada (autoFocus), jika tidak ke kotak dialog.
    if (root && !root.contains(document.activeElement)) root.focus()
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') return closeRef.current()
      if (e.key !== 'Tab' || !root) return
      const items = root.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [href]')
      if (!items.length) return
      const first = items[0]
      const last = items[items.length - 1]
      if (e.shiftKey && (document.activeElement === first || document.activeElement === root)) {
        e.preventDefault()
        last.focus()
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault()
        first.focus()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('keydown', onKey)
      opener?.focus?.()
    }
  }, [])

  return (
    <div
      className="animate-fade fixed inset-0 z-50 flex items-center justify-center bg-[var(--scrim-backdrop)] p-3 sm:p-4 [overscroll-behavior:contain]"
      onMouseDown={(e) => dismissOnBackdrop && e.target === e.currentTarget && onClose()}
    >
      <div
        ref={ref}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={`animate-pop card !rounded-2xl flex max-h-[90dvh] w-full flex-col overflow-hidden outline-none ${wide ? 'max-w-2xl' : 'max-w-lg'}`}
      >
        <div className="flex shrink-0 items-center justify-between gap-4 border-b border-line px-5 py-3.5 sm:px-6">
          <h2 className="font-display text-xl font-semibold text-ink">{title}</h2>
          <button
            type="button"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-line bg-surface text-mute transition-colors hover:bg-subtle hover:text-ink"
            onClick={onClose}
            aria-label="Tutup"
          >
            <X size={18} aria-hidden />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4 sm:px-6 sm:py-5 [overscroll-behavior:contain]">
          {children}
        </div>
        {footer && (
          <div className="shrink-0 border-t border-line bg-surface px-5 py-3.5 sm:px-6">
            {footer}
          </div>
        )}
      </div>
    </div>
  )
}

export function ConfirmDialog({
  title,
  message,
  confirmLabel,
  onConfirm,
  onClose,
}: {
  title: string
  message: ReactNode
  confirmLabel: string
  onConfirm: () => void | Promise<void>
  onClose: () => void
}) {
  return (
    <Modal
      title={title}
      onClose={onClose}
      footer={
        <div className="flex flex-wrap justify-end gap-3">
          <button type="button" className="btn-soft" onClick={onClose} autoFocus>
            Batal
          </button>
          <button
            type="button"
            className="btn-danger"
            onClick={async () => {
              await onConfirm()
              onClose()
            }}
          >
            {confirmLabel}
          </button>
        </div>
      }
    >
      <div className="flex gap-3 rounded-xl bg-warn-bg p-4 text-warn-text">
        <AlertTriangle className="mt-0.5 shrink-0" size={22} aria-hidden />
        <div className="text-base leading-relaxed">{message}</div>
      </div>
    </Modal>
  )
}

/* -------------------------------- Toast -------------------------------- */

export interface ToastAction {
  label: string
  run: () => void | Promise<void>
}
type ShowToast = (msg: string, action?: ToastAction) => void

const ToastCtx = createContext<ShowToast>(() => {})
export const useToast = () => useContext(ToastCtx)

/**
 * Satu toast yang dipakai ulang: pesan baru mengganti isi tanpa memasang ulang elemen,
 * sehingga transisi bisa diinterupsi. Wilayah aria-live selalu ada di DOM.
 */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<{ text: string; action?: ToastAction; open: boolean }>({ text: '', open: false })
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)

  const show = useCallback<ShowToast>((text, action) => {
    clearTimeout(timer.current)
    setState({ text, action, open: true })
    timer.current = setTimeout(() => setState((s) => ({ ...s, open: false })), action ? 6000 : 3200)
  }, [])
  useEffect(() => () => clearTimeout(timer.current), [])

  return (
    <ToastCtx.Provider value={show}>
      {children}
      <div
        className="no-print pointer-events-none fixed inset-x-0 top-[max(4.75rem,calc(env(safe-area-inset-top)+4rem))] z-[80] flex justify-center px-4 lg:top-[max(0.75rem,env(safe-area-inset-top))]"
        role="status"
        aria-live="polite"
      >
        <div
          className="toast flex max-w-[min(38rem,calc(100vw-2rem))] items-center gap-3 rounded-2xl bg-ink py-2 pl-5 pr-2 text-base font-semibold text-canvas shadow-soft"
          data-open={state.open}
          aria-hidden={!state.open}
        >
          <CheckCircle2 size={20} className="shrink-0" aria-hidden />
          <span className="min-w-0 py-1.5 [overflow-wrap:anywhere]">{state.text}</span>
          {state.action && (
            <button
              tabIndex={state.open ? 0 : -1}
              className="pointer-events-auto min-h-[44px] rounded-xl bg-canvas/15 px-4 font-bold text-canvas transition-transform active:scale-95"
              onClick={async () => {
                const a = state.action
                setState((s) => ({ ...s, open: false }))
                await a?.run()
              }}
            >
              {state.action.label}
            </button>
          )}
        </div>
      </div>
    </ToastCtx.Provider>
  )
}

/** Kerangka muat yang tenang: tanpa teks "Memuat…" yang berkedip. */
export function LoadingBlock({ rows = 3, label = 'Memuat data acara' }: { rows?: number; label?: string }) {
  return (
    <div className="space-y-2" role="status" aria-label={label} aria-busy="true">
      {Array.from({ length: rows }, (_, i) => (
        <div
          key={i}
          className="skeleton h-16 rounded-xl border border-line"
          style={{ animationDelay: `${i * 60}ms` }}
        />
      ))}
    </div>
  )
}

/**
 * Kerangka daftar yang menyerupai baris aslinya (tinggi, padding, dan ritme
 * sama) sehingga daftar tidak "melompat" saat data tiba. Hanya dipakai untuk
 * pemuatan pertama; penyegaran di latar belakang tetap menampilkan data lama.
 */
export function ListSkeleton({
  rows = 6,
  rowHeight = 64,
  label = 'Memuat data acara',
}: {
  rows?: number
  /** Tinggi tiap baris dalam px — samakan dengan baris asli agar nol pergeseran. */
  rowHeight?: number
  label?: string
}) {
  return (
    <div className="space-y-1.5" role="status" aria-label={label} aria-busy="true">
      {Array.from({ length: rows }, (_, i) => (
        <div
          key={i}
          className="skeleton rounded-xl border border-line"
          style={{ height: rowHeight, animationDelay: `${i * 55}ms` }}
        />
      ))}
    </div>
  )
}

/**
 * Kerangka kanvas Denah: kotak besar berbingkai yang meniru bingkai kanvas,
 * supaya area kerja tidak pernah menyusut lalu meluas setelah data tiba.
 */
export function CanvasSkeleton({ label = 'Memuat denah' }: { label?: string }) {
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2" role="status" aria-label={label} aria-busy="true">
      <div className="skeleton h-11 shrink-0 rounded-xl border border-line" />
      <div className="skeleton min-h-0 flex-1 rounded-2xl border border-line" />
    </div>
  )
}

export function EmptyState({ title, hint, children }: { title: string; hint?: string; children?: ReactNode }) {
  return (
    <div className="rounded-2xl border border-dashed border-line bg-subtle/60 px-6 py-10 text-center">
      <p className="text-lg font-semibold">{title}</p>
      {hint && <p className="mx-auto mt-1 max-w-md text-base text-mute">{hint}</p>}
      {children && <div className="mt-4 flex flex-wrap justify-center gap-3">{children}</div>}
    </div>
  )
}

/* --------------------- Mode Layar Penuh (Tanpa Distraksi) --------------------- */

interface FullScreenContextValue {
  isFullScreen: boolean
  toggleFullScreen: () => void
  exitFullScreen: () => void
}

const FullScreenCtx = createContext<FullScreenContextValue>({
  isFullScreen: false,
  toggleFullScreen: () => {},
  exitFullScreen: () => {},
})

export const useFullScreen = () => useContext(FullScreenCtx)

export function FullScreenProvider({ children }: { children: ReactNode }) {
  const [isFullScreen, setIsFullScreen] = useState(false)

  const exitFullScreen = useCallback(() => {
    setIsFullScreen(false)
    try {
      if (typeof document !== 'undefined' && document.fullscreenElement) {
        void document.exitFullscreen?.().catch(() => {})
      }
    } catch {
      /* abaikan bila browser tidak mengizinkan */
    }
  }, [])

  const toggleFullScreen = useCallback(() => {
    setIsFullScreen((prev) => {
      const next = !prev
      try {
        if (typeof document !== 'undefined') {
          if (next && !document.fullscreenElement) {
            void document.documentElement.requestFullscreen?.().catch(() => {})
          } else if (!next && document.fullscreenElement) {
            void document.exitFullscreen?.().catch(() => {})
          }
        }
      } catch {
        /* tetap jalankan mode fokus penuh dalam aplikasi walau Fullscreen API diblokir */
      }
      return next
    })
  }, [])

  useEffect(() => {
    if (!isFullScreen) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      // Jangan keluar layar penuh bila ada dialog modal atau dropdown listbox yang sedang terbuka
      if (document.querySelector('[role="dialog"], [role="listbox"]')) return
      setIsFullScreen(false)
    }
    const onFsChange = () => {
      // Bila pengguna menekan Esc pada browser fullscreen bawaan, sinkronkan bila tidak ada dialog
      if (!document.fullscreenElement && !document.querySelector('[role="dialog"]')) {
        // Tetap sinkron secara mulus bila keluar dari native fullscreen
        setIsFullScreen(false)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    document.addEventListener('fullscreenchange', onFsChange)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      document.removeEventListener('fullscreenchange', onFsChange)
    }
  }, [isFullScreen])

  return (
    <FullScreenCtx.Provider value={{ isFullScreen, toggleFullScreen, exitFullScreen }}>
      {children}
    </FullScreenCtx.Provider>
  )
}

