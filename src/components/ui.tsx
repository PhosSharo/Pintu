import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react'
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
        <Minus size={big ? 28 : 22} />
      </button>
      <input
        inputMode="numeric"
        aria-label={label}
        value={value}
        onChange={(e) => {
          const n = parseInt(e.target.value.replace(/\D/g, ''), 10)
          if (!isNaN(n)) set(n)
        }}
        onFocus={(e) => e.target.select()}
        className={`rounded-xl border border-line bg-surface text-center font-bold tabular-nums ${big ? 'h-[72px] w-[84px] text-4xl' : 'h-[52px] w-[68px] text-xl'}`}
      />
      <button type="button" className={`btn-soft ${btn} !px-0`} onClick={() => set(value + 1)} disabled={value >= max} aria-label="Tambah">
        <Plus size={big ? 28 : 22} />
      </button>
    </div>
  )
}

/* -------------------------------- Pills -------------------------------- */

export function VipPill() {
  return (
    <span className="pill bg-vip-bg text-vip-text">
      <Crown size={15} /> VIP
    </span>
  )
}

export function CategoryPill({ name }: { name?: string }) {
  if (!name) return null
  return <span className="pill bg-subtle text-ink">{name}</span>
}

export function OverCapacity({ by }: { by: number }) {
  return (
    <span className="pill bg-warn-bg text-warn-text">
      <AlertTriangle size={15} /> Kelebihan +{by} kursi
    </span>
  )
}

export function TableBadge({ name }: { name?: string }) {
  return name ? (
    <span className="pill bg-primary-bg text-primary-text">{name}</span>
  ) : (
    <span className="pill bg-warn-bg text-warn-text">Belum Ada Meja</span>
  )
}

export function StatusPill({ arrived, invited }: { arrived: number; invited: number }) {
  return arrived > 0 ? (
    <span className="pill bg-primary-bg text-primary-text">
      <CheckCircle2 size={15} /> Hadir {arrived}/{invited}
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

export function SearchBar({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder: string }) {
  return (
    <div className="relative">
      <Search className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-mute" size={22} />
      <input
        type="search"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        aria-label={placeholder}
        autoComplete="off"
        className="field !pl-12 !pr-16 text-lg [&::-webkit-search-cancel-button]:hidden"
      />
      {value && (
        <button
          type="button"
          onClick={() => onChange('')}
          aria-label="Hapus pencarian"
          className="absolute right-1.5 top-1/2 flex h-12 w-12 -translate-y-1/2 items-center justify-center rounded-xl bg-subtle text-ink active:scale-95"
        >
          <X size={24} />
        </button>
      )}
    </div>
  )
}

export function FilterPills<T extends string>({ options, value, onChange }: { options: { id: T; label: string }[]; value: T; onChange: (v: T) => void }) {
  return (
    <div className="flex flex-wrap gap-2" role="tablist">
      {options.map((o) => (
        <button
          key={o.id}
          role="tab"
          aria-selected={value === o.id}
          onClick={() => onChange(o.id)}
          className={`min-h-[48px] rounded-full border px-5 text-base font-semibold transition-colors active:scale-[0.97] ${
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

export function Modal({ title, onClose, children, wide = false }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  return (
    <div className="animate-fade fixed inset-0 z-50 flex items-center justify-center bg-ink/40 p-4" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" aria-label={title} className={`animate-pop card flex max-h-[92vh] w-full flex-col ${wide ? 'max-w-3xl' : 'max-w-xl'}`}>
        <div className="flex items-center justify-between gap-4 border-b border-line px-6 py-4">
          <h2 className="font-display text-2xl font-semibold">{title}</h2>
          <button className="btn-soft !px-0 h-12 w-12" onClick={onClose} aria-label="Tutup">
            <X size={22} />
          </button>
        </div>
        <div className="overflow-y-auto px-6 py-5">{children}</div>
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
        <AlertTriangle className="mt-0.5 shrink-0" size={22} />
        <div className="text-base leading-relaxed">{message}</div>
      </div>
      <div className="flex justify-end gap-3">
        <button className="btn-soft" onClick={onClose}>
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

const ToastCtx = createContext<(msg: string) => void>(() => {})
export const useToast = () => useContext(ToastCtx)

export function ToastProvider({ children }: { children: ReactNode }) {
  const [msg, setMsg] = useState<{ text: string; key: number } | null>(null)
  const show = useCallback((text: string) => setMsg({ text, key: Date.now() }), [])
  useEffect(() => {
    if (!msg) return
    const t = setTimeout(() => setMsg(null), 3200)
    return () => clearTimeout(t)
  }, [msg])
  return (
    <ToastCtx.Provider value={show}>
      {children}
      {msg && (
        <div key={msg.key} role="status" aria-live="polite" className="animate-pop pointer-events-none fixed inset-x-0 bottom-6 z-[60] flex justify-center px-4">
          <div className="flex items-center gap-2 rounded-2xl bg-ink px-5 py-3.5 text-base font-semibold text-canvas shadow-soft">
            <CheckCircle2 size={20} /> {msg.text}
          </div>
        </div>
      )}
    </ToastCtx.Provider>
  )
}

export function EmptyState({ title, hint }: { title: string; hint?: string }) {
  return (
    <div className="rounded-2xl border border-dashed border-line bg-subtle/60 px-6 py-10 text-center">
      <p className="text-lg font-semibold">{title}</p>
      {hint && <p className="mt-1 text-base text-mute">{hint}</p>}
    </div>
  )
}
