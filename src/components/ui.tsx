import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { AlertTriangle, CheckCircle2, Crown, Minus, Plus, Search, X } from 'lucide-react'
import type { Guest } from '../data/repository'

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
  const btn = big ? 'h-[72px] w-[72px]' : 'h-[52px] w-[52px]'
  return (
    <div className="inline-flex items-center gap-2" role="group" aria-label={label}>
      <button type="button" className={`btn-soft ${btn} !px-0`} onClick={() => set(value - 1)} disabled={value <= min} aria-label="Kurangi">
        <Minus size={big ? 28 : 22} aria-hidden />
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
        className={`rounded-xl border border-line bg-surface text-center font-bold ${big ? 'h-[72px] w-[84px] text-4xl' : 'h-[52px] w-[68px] text-xl'}`}
      />
      <button type="button" className={`btn-soft ${btn} !px-0`} onClick={() => set(value + 1)} disabled={value >= max} aria-label="Tambah">
        <Plus size={big ? 28 : 22} aria-hidden />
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

export function CategoryPill({ name }: { name?: string }) {
  if (!name) return null
  return (
    <span className="pill bg-subtle text-ink">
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

export function StatusPill({ arrived, invited }: { arrived: number; invited: number }) {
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
      <CategoryPill name={g.category} />
      {g.isWalkIn && <span className="pill bg-subtle text-ink">Walk-in</span>}
    </>
  )
}

/* ------------------------------ Search bar ----------------------------- */

export const SearchBar = function SearchBar({
  value,
  onChange,
  placeholder,
  onEnter,
  inputRef,
}: {
  value: string
  onChange: (v: string) => void
  placeholder: string
  onEnter?: () => void
  inputRef?: React.Ref<HTMLInputElement>
}) {
  return (
    <div className="relative">
      <Search className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-mute" size={22} aria-hidden />
      <input
        ref={inputRef}
        type="search"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => e.key === 'Enter' && onEnter?.()}
        placeholder={placeholder}
        aria-label={placeholder}
        autoComplete="off"
        name="cari"
        spellCheck={false}
        enterKeyHint="search"
        className="field !pl-12 !pr-16 text-lg [&::-webkit-search-cancel-button]:hidden"
      />
      {value && (
        <button
          type="button"
          onClick={() => onChange('')}
          aria-label="Hapus pencarian"
          className="absolute right-1.5 top-1/2 flex h-12 w-12 -translate-y-1/2 items-center justify-center rounded-xl bg-subtle text-ink transition-transform active:scale-95"
        >
          <X size={24} aria-hidden />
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
          aria-pressed={value === o.id}
          onClick={() => onChange(o.id)}
          className={`min-h-[48px] rounded-full border px-5 text-base font-semibold transition-[transform,background-color] duration-150 active:scale-[0.97] ${
            value === o.id ? 'border-primary-solid bg-primary-solid text-white' : 'border-line bg-surface text-ink hover:bg-subtle'
          }`}
        >
          {o.label}
        </button>
      ))}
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
        className={`animate-pop card flex max-h-[92vh] w-full flex-col outline-none ${wide ? 'max-w-3xl' : 'max-w-xl'}`}
      >
        <div className="flex items-center justify-between gap-4 border-b border-line px-6 py-4">
          <h2 className="font-display text-2xl font-semibold">{title}</h2>
          <button className="btn-soft h-12 w-12 !px-0" onClick={onClose} aria-label="Tutup">
            <X size={22} aria-hidden />
          </button>
        </div>
        <div className="overflow-y-auto px-6 py-5 [overscroll-behavior:contain]">{children}</div>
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
