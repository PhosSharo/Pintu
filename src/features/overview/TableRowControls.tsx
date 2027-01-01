import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Check, CheckCheck, ChevronDown, CircleSlash, Clock3 } from 'lucide-react'
import type { SeatedState } from '../../data/repository'

const SEATED_OPTIONS: {
  id: SeatedState
  label: string
  Icon: typeof Clock3
  triggerTone: string
  optionTone: string
}[] = [
  {
    id: 'untracked',
    label: 'Belum Duduk',
    Icon: Clock3,
    triggerTone: 'border-line bg-surface text-ink hover:bg-subtle/60',
    optionTone: 'bg-subtle font-bold text-ink',
  },
  {
    id: 'duduk',
    label: 'Sudah Duduk',
    Icon: CheckCheck,
    triggerTone: 'border-primary-text bg-primary-text text-white hover:brightness-95',
    optionTone: 'bg-primary-bg font-bold text-primary-text',
  },
  {
    id: 'sedang_pergi',
    label: 'Pergi',
    Icon: CircleSlash,
    triggerTone: 'border-primary-text/45 bg-primary-bg text-primary-text hover:brightness-95',
    optionTone: 'bg-primary-bg/60 font-bold text-primary-text',
  },
]

/**
 * Dropdown status duduk dengan lebar konsisten untuk baris tamu di layar Tamu dan Meja.
 * Menampilkan keadaan aktif secara eksplisit (Belum Duduk / Sudah Duduk / Pergi)
 * agar tidak ambigu antara status saat ini dan aksi berikutnya.
 */
export function SeatedToggle({
  state,
  onChange,
  size = 'md',
  disabled = false,
  ariaLabel = 'Status duduk tamu',
}: {
  state: SeatedState
  onChange: (next: SeatedState) => void
  size?: 'xs' | 'sm' | 'md'
  disabled?: boolean
  ariaLabel?: string
}) {
  const [menuPos, setMenuPos] = useState<{ left: number; top?: number; bottom?: number; width: number } | null>(null)
  const rootRef = useRef<HTMLDivElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const open = menuPos !== null

  const current = SEATED_OPTIONS.find((opt) => opt.id === state) ?? SEATED_OPTIONS[0]
  const CurrentIcon = current.Icon

  const toggleOpen = () => {
    if (disabled) return
    if (open) {
      setMenuPos(null)
      return
    }
    const rect = rootRef.current?.getBoundingClientRect()
    if (!rect) return
    const spaceBelow = window.innerHeight - rect.bottom
    const flipUp = spaceBelow < 180 && rect.top > 190
    setMenuPos({
      left: Math.max(8, Math.min(rect.left, window.innerWidth - rect.width - 8)),
      width: rect.width,
      ...(flipUp ? { bottom: window.innerHeight - rect.top + 6 } : { top: rect.bottom + 6 }),
    })
  }

  useEffect(() => {
    if (!open) return
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node
      if (rootRef.current?.contains(target) || menuRef.current?.contains(target)) return
      setMenuPos(null)
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuPos(null)
    }
    const onScrollOrResize = (e: Event) => {
      if (e.type === 'scroll' && menuRef.current?.contains(e.target as Node)) return
      setMenuPos(null)
    }
    window.addEventListener('pointerdown', onPointerDown)
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('scroll', onScrollOrResize, true)
    window.addEventListener('resize', onScrollOrResize)
    return () => {
      window.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('scroll', onScrollOrResize, true)
      window.removeEventListener('resize', onScrollOrResize)
    }
  }, [open])

  const heightCls =
    size === 'xs'
      ? 'h-8 min-h-[32px] rounded-lg px-2.5 text-xs'
      : size === 'sm'
        ? 'min-h-[38px] rounded-xl px-2.5 text-xs'
        : 'min-h-[44px] rounded-xl px-3 text-xs'
  const widthCls = size === 'xs' ? 'w-[126px]' : 'w-[152px]'

  return (
    <div ref={rootRef} className={`relative ${widthCls} shrink-0`}>
      <button
        type="button"
        disabled={disabled}
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={toggleOpen}
        className={`flex w-full select-none items-center justify-between gap-1.5 border font-extrabold shadow-soft transition-colors disabled:pointer-events-none disabled:opacity-40 ${heightCls} ${current.triggerTone}`}
      >
        <span className="flex min-w-0 items-center gap-1.5">
          <CurrentIcon size={14} className="shrink-0" aria-hidden />
          <span className="truncate">{current.label}</span>
        </span>
        <ChevronDown
          size={15}
          aria-hidden
          className={`shrink-0 transition-transform duration-150 ${open ? 'rotate-180' : ''}`}
        />
      </button>

      {menuPos &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={menuRef}
            role="listbox"
            aria-label={ariaLabel}
            style={{
              position: 'fixed',
              left: menuPos.left,
              top: menuPos.top,
              bottom: menuPos.bottom,
              width: menuPos.width,
            }}
            className={`animate-pop z-[80] rounded-2xl border border-line bg-surface p-1.5 shadow-soft ${
              menuPos.bottom !== undefined ? 'origin-bottom' : 'origin-top'
            }`}
          >
            {SEATED_OPTIONS.map(({ id, label, Icon, optionTone }) => {
              const active = state === id
              return (
                <button
                  key={id}
                  type="button"
                  role="option"
                  aria-selected={active}
                  onClick={() => {
                    setMenuPos(null)
                    if (!active && !disabled) onChange(id)
                  }}
                  className={`flex min-h-[42px] w-full select-none items-center justify-between gap-2 rounded-xl px-2.5 py-1.5 text-left text-xs transition-colors ${
                    active ? optionTone : 'font-semibold text-ink hover:bg-subtle'
                  }`}
                >
                  <span className="flex min-w-0 items-center gap-1.5">
                    <Icon size={14} className="shrink-0" aria-hidden />
                    <span className="truncate">{label}</span>
                  </span>
                  {active && <Check size={14} className="shrink-0" aria-hidden />}
                </button>
              )
            })}
          </div>,
          document.body,
        )}
    </div>
  )
}

/** Tombol aksi ikon untuk baris tamu (Pindah / Lepas / Hadir). */
export function RowAction({
  label,
  Icon,
  onClick,
  tone = 'neutral',
  disabled = false,
}: {
  label: string
  Icon: typeof Check
  onClick: () => void
  tone?: 'neutral' | 'primary'
  disabled?: boolean
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={label}
      aria-label={label}
      className={`inline-flex min-h-[38px] shrink-0 items-center gap-1 rounded-xl px-2.5 text-[11px] font-bold transition-colors disabled:opacity-40 ${
        tone === 'primary'
          ? 'bg-primary-bg text-primary-text hover:brightness-95'
          : 'bg-surface text-ink ring-1 ring-line hover:bg-subtle'
      }`}
    >
      <Icon size={14} aria-hidden />
      <span className="hidden sm:inline">{label}</span>
    </button>
  )
}

/** Ringkasan kepadatan satu meja: teks netral + batang progres tipis. */
export function OccupancyBar({ seated, capacity, tone }: { seated: number; capacity: number; tone?: 'ok' | 'warn' }) {
  const pct = capacity > 0 ? Math.min(1, seated / capacity) : 0
  return (
    <div className="flex items-center gap-2">
      <div className="h-1.5 min-w-[3rem] flex-1 overflow-hidden rounded-full bg-subtle" aria-hidden>
        <div
          className={`h-full origin-left rounded-full ${tone === 'warn' ? 'bg-warn-text' : 'bg-primary-solid'}`}
          style={{ transform: `scaleX(${pct})` }}
        />
      </div>
      <span className="shrink-0 text-[11px] font-bold tabular-nums text-mute">
        {seated}/{capacity}
      </span>
    </div>
  )
}
