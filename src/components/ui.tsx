import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  Crown,
  Maximize2,
  Minimize2,
  Minus,
  Plus,
  Search,
  UserX,
  X,
} from 'lucide-react'
import type { AttendanceStatus, Guest, GuestCategory } from '../data/repository'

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
    <span className="pill bg-vip-bg text-vip-text">
      <Crown size={15} aria-hidden /> VIP
    </span>
  )
}

/**
 * Pil kategori tamu. Warna mengikuti palet kategori acara (bukan merah —
 * merah hanya untuk status tidak hadir), dengan teks berwarna gelap agar
 * kontras tetap aman di atas latar terang.
 */
export function CategoryPill({ name, color }: { name?: string; color?: string }) {
  if (!name) return null
  return (
    <span
      className="pill border bg-subtle text-ink"
      style={color ? { borderColor: `${color}55`, boxShadow: `inset 3px 0 0 ${color}` } : undefined}
    >
      <span className="max-w-[14rem] truncate">{name}</span>
    </span>
  )
}

export function OverCapacity({ by }: { by: number }) {
  return (
    <span className="pill bg-warn-bg text-warn-text">
      <AlertTriangle size={15} aria-hidden /> Kelebihan +{by} kursi
    </span>
  )
}

export function TableBadge({ name }: { name?: string }) {
  return name ? (
    <span className="pill bg-primary-bg text-primary-text">
      <span className="max-w-[12rem] truncate">{name}</span>
    </span>
  ) : (
    <span className="pill bg-warn-bg text-warn-text">Belum Ada Meja</span>
  )
}

export function StatusPill({
  arrived,
  invited,
  attendanceStatus,
}: {
  arrived: number
  invited: number
  attendanceStatus?: AttendanceStatus
}) {
  if (attendanceStatus === 'tidak_hadir') {
    return (
      <span className="pill bg-absent-bg text-absent-text">
        <UserX size={15} aria-hidden /> Tidak Hadir
      </span>
    )
  }
  return arrived > 0 ? (
    <span className="pill bg-primary-bg text-primary-text">
      <CheckCircle2 size={15} aria-hidden /> Hadir {arrived}/{invited}
    </span>
  ) : (
    <span className="pill border border-line bg-surface text-mute">Belum Hadir</span>
  )
}

export function GuestPills({ g }: { g: Guest }) {
  return (
    <>
      {g.isVip && <VipPill />}
      <CategoryPill name={g.category} color={g.categoryColor} />
      {g.isWalkIn && <span className="pill bg-subtle text-ink">Walk-in</span>}
    </>
  )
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
        className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-mute"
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
        className={`field !pl-10 ${value ? '!pr-10' : '!pr-3.5'} ${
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

export interface SelectOption<T extends string = string> {
  value: T
  label: string
  sub?: string
  badge?: string
}

/**
 * Dropdown kustom bergaya penuh (menggantikan kotak <select> bawaan sistem operasi yang kaku)
 * dengan daftar bergulir halus, tanda centang aktif, navigasi tombol panah/Escape, dan ramah sentuhan tablet.
 */
export function SelectDropdown<T extends string = string>({
  value,
  onChange,
  options,
  ariaLabel,
  placeholder = 'Pilih…',
  compact = false,
  className = '',
  leadingIcon,
  disabled = false,
}: {
  value: T
  onChange: (next: T) => void
  options: SelectOption<T>[]
  ariaLabel: string
  placeholder?: string
  compact?: boolean
  className?: string
  leadingIcon?: ReactNode
  disabled?: boolean
}) {
  const [open, setOpen] = useState(false)
  const [flipUp, setFlipUp] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)

  const selected = options.find((o) => o.value === value)

  useEffect(() => {
    if (!open) return
    const rect = rootRef.current?.getBoundingClientRect()
    if (rect) {
      const spaceBelow = window.innerHeight - rect.bottom
      setFlipUp(spaceBelow < 240 && rect.top > 260)
    }

    const onPointerDown = (e: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false)
      }
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    window.addEventListener('pointerdown', onPointerDown)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  return (
    <div ref={rootRef} className={`relative ${className}`}>
      <button
        type="button"
        disabled={disabled}
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className={`flex w-full select-none items-center justify-between gap-2 rounded-xl border bg-surface text-left font-semibold text-ink transition-[border-color,background-color,box-shadow] duration-150 disabled:pointer-events-none disabled:opacity-45 ${
          compact ? 'min-h-[42px] px-3 py-1.5 text-sm' : 'min-h-[48px] px-3.5 py-2 text-sm xl:text-base'
        } ${
          open
            ? 'border-primary-solid ring-2 ring-primary-solid/20'
            : 'border-line hover:border-[#CFC3B6] hover:bg-subtle/35'
        }`}
      >
        <span className="flex min-w-0 flex-1 items-center gap-2">
          {leadingIcon && <span className="shrink-0 text-primary-text">{leadingIcon}</span>}
          <span className={`truncate ${selected ? 'text-ink' : 'text-mute'}`}>
            {selected ? selected.label : placeholder}
          </span>
        </span>
        <ChevronDown
          size={17}
          aria-hidden
          className={`shrink-0 text-mute transition-transform duration-150 ${open ? 'rotate-180 text-primary-text' : ''}`}
        />
      </button>

      {open && (
        <div
          role="listbox"
          aria-label={ariaLabel}
          onWheel={(e) => e.stopPropagation()}
          className={`animate-pop absolute left-0 right-0 z-50 max-h-[17rem] min-w-[12.5rem] overflow-y-auto rounded-2xl border border-line bg-surface p-1.5 shadow-soft [overscroll-behavior:contain] ${
            flipUp ? 'bottom-[calc(100%+0.4rem)] origin-bottom' : 'top-[calc(100%+0.4rem)] origin-top'
          }`}
        >
          {options.map((opt) => {
            const active = opt.value === value
            return (
              <button
                key={opt.value}
                type="button"
                role="option"
                aria-selected={active}
                onClick={() => {
                  onChange(opt.value)
                  setOpen(false)
                }}
                className={`flex min-h-[40px] w-full select-none items-center justify-between gap-2.5 rounded-xl px-3 py-2 text-left text-sm transition-colors ${
                  active
                    ? 'bg-primary-bg font-bold text-primary-text'
                    : 'font-medium text-ink hover:bg-subtle'
                }`}
              >
                <div className="min-w-0 flex-1">
                  <p className="truncate">{opt.label}</p>
                  {opt.sub && <p className="truncate text-xs font-normal text-mute">{opt.sub}</p>}
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  {opt.badge && (
                    <span className="rounded-full bg-subtle px-2 py-0.5 text-[11px] font-bold tabular-nums text-mute">
                      {opt.badge}
                    </span>
                  )}
                  {active && <Check size={16} className="text-primary-text" aria-hidden />}
                </div>
              </button>
            )
          })}
        </div>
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
  wide = false,
  dismissOnBackdrop = true,
}: {
  title: string
  onClose: () => void
  children: ReactNode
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
      className="animate-fade fixed inset-0 z-50 flex items-center justify-center bg-ink/40 p-4 [overscroll-behavior:contain]"
      onMouseDown={(e) => dismissOnBackdrop && e.target === e.currentTarget && onClose()}
    >
      <div
        ref={ref}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={`animate-pop card flex max-h-[90dvh] w-full flex-col outline-none ${wide ? 'max-w-2xl' : 'max-w-lg'}`}
      >
        <div className="flex shrink-0 items-center justify-between gap-4 border-b border-line px-5 py-3.5 sm:px-6">
          <h2 className="font-display text-xl font-semibold text-ink">{title}</h2>
          <button
            type="button"
            className="flex h-9 w-9 items-center justify-center rounded-xl border border-line bg-surface text-mute transition-colors hover:bg-subtle hover:text-ink"
            onClick={onClose}
            aria-label="Tutup"
          >
            <X size={18} aria-hidden />
          </button>
        </div>
        <div className="min-h-0 overflow-y-auto px-5 py-4 sm:px-6 sm:py-5 [overscroll-behavior:contain]">{children}</div>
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
    <Modal title={title} onClose={onClose}>
      <div className="mb-5 flex gap-3 rounded-xl bg-warn-bg p-4 text-warn-text">
        <AlertTriangle className="mt-0.5 shrink-0" size={22} aria-hidden />
        <div className="text-base leading-relaxed">{message}</div>
      </div>
      <div className="flex justify-end gap-3">
        <button className="btn-soft" onClick={onClose} autoFocus>
          Batal
        </button>
        <button
          className="btn-danger"
          onClick={async () => {
            await onConfirm()
            onClose()
          }}
        >
          {confirmLabel}
        </button>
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
      <div className="no-print pointer-events-none fixed inset-x-0 bottom-6 z-[60] flex justify-center px-4" role="status" aria-live="polite">
        <div
          className="toast flex items-center gap-3 rounded-2xl bg-ink py-2 pl-5 pr-2 text-base font-semibold text-canvas shadow-soft"
          data-open={state.open}
          aria-hidden={!state.open}
        >
          <CheckCircle2 size={20} className="shrink-0" aria-hidden />
          <span className="py-1.5">{state.text}</span>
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

export function FullScreenToggleButton({
  compact = false,
  iconOnly = false,
  className = '',
}: {
  compact?: boolean
  iconOnly?: boolean
  className?: string
}) {
  const { isFullScreen, toggleFullScreen } = useFullScreen()
  const label = isFullScreen ? 'Keluar Fokus' : 'Layar Penuh'
  return (
    <button
      type="button"
      onClick={toggleFullScreen}
      aria-pressed={isFullScreen}
      aria-label={isFullScreen ? 'Keluar dari mode layar penuh' : 'Buka mode layar penuh tanpa header atas'}
      title={
        isFullScreen
          ? 'Keluar dari mode layar penuh (tampilkan kembali navigasi atas)'
          : 'Layar Penuh — sembunyikan navigasi atas agar tampilan fokus tanpa distraksi'
      }
      className={`no-print inline-flex select-none items-center justify-center gap-1.5 rounded-xl border font-semibold transition-[transform,background-color,border-color,color] duration-150 active:scale-[0.97] ${
        iconOnly
          ? 'h-9 w-9'
          : compact
            ? 'min-h-[42px] px-3 text-xs sm:text-sm'
            : 'min-h-[46px] px-3.5 text-sm'
      } ${
        isFullScreen
          ? 'border-primary-solid bg-primary-bg text-primary-text shadow-soft'
          : 'border-line bg-surface text-ink hover:bg-subtle'
      } ${className}`}
    >
      {isFullScreen ? <Minimize2 size={16} aria-hidden /> : <Maximize2 size={16} aria-hidden />}
      {!iconOnly && <span>{label}</span>}
    </button>
  )
}
