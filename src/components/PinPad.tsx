import { useEffect, useRef } from 'react'
import { Delete } from 'lucide-react'

/**
 * Papan angka PIN sentuh untuk tablet (target sentuh >= 64x64px, umpan balik
 * tekan instan, mendukung juga papan ketik fisik / numpad).
 *
 * `length={6}` memaksa enam slot dan tombol kirim baru aktif saat penuh —
 * dipakai PIN Admin. Tidak ada `<input>` sama sekali, jadi peramban tidak
 * menawarkan autofill atau menyimpan kata sandi.
 */
export default function PinPad({
  pin,
  onChange,
  onSubmit,
  disabled = false,
  submitLabel = 'Masuk',
  error,
  length = 4,
  hint,
  hideSubmit = false,
}: {
  pin: string
  onChange: (next: string) => void
  onSubmit: () => void
  disabled?: boolean
  submitLabel?: string
  error?: string | null
  /** Jumlah slot. 6 = wajib penuh sebelum kirim; 4 = PIN staf yang fleksibel. */
  length?: 4 | 6
  hint?: string
  /** Sembunyikan tombol kirim bawaan bila pemanggil menempatkannya di footer tetap modal. */
  hideSubmit?: boolean
}) {
  const exact = length === 6
  const canSubmit = !disabled && (exact ? pin.length === 6 : pin.length >= 4 && pin.length <= 6)

  // Kirim otomatis begitu slot terakhir terisi (mode 6 angka): tiga belas
  // ketukan jadi dua belas, baik saat masuk maupun saat membuat PIN.
  // `onSubmit` dibaca lewat ref agar efek tidak terpicu ulang tiap render.
  const submitRef = useRef(onSubmit)
  submitRef.current = onSubmit
  const lengthNow = pin.length
  useEffect(() => {
    if (!exact || disabled || lengthNow !== 6) return
    const id = window.setTimeout(() => submitRef.current(), 140)
    return () => window.clearTimeout(id)
  }, [lengthNow, exact, disabled])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (disabled) return
      const tag = (e.target as HTMLElement)?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return
      if (/^\d$/.test(e.key)) {
        e.preventDefault()
        if (pin.length < 6) onChange(pin + e.key)
      } else if (e.key === 'Backspace') {
        e.preventDefault()
        if (pin.length > 0) onChange(pin.slice(0, -1))
      } else if (e.key === 'Enter' && (exact ? pin.length === 6 : pin.length >= 4)) {
        e.preventDefault()
        onSubmit()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [pin, disabled, onChange, onSubmit, exact])

  const pressDigit = (d: string) => {
    if (disabled || pin.length >= 6) return
    onChange(pin + d)
  }

  const digits = ['1', '2', '3', '4', '5', '6', '7', '8', '9']

  return (
    <div className="space-y-3.5">
      {/* Indikator bulatan PIN 6 slot */}
      <div
        role="status"
        aria-label={`PIN terisi ${pin.length} angka`}
        className="flex items-center justify-center gap-2.5 py-1 sm:gap-3 sm:py-1.5"
      >
        {Array.from({ length: 6 }, (_, i) => {
          const filled = i < pin.length
          const optionalSlot = !exact && i >= 4
          return (
            <span
              key={i}
              className={`flex h-10 w-10 items-center justify-center rounded-2xl border-2 transition-[transform,background-color,border-color] duration-150 sm:h-11 sm:w-11 ${
                filled
                  ? 'scale-105 border-primary-solid bg-primary-solid text-white'
                  : optionalSlot
                    ? 'border-dashed border-line bg-canvas'
                    : 'border-line bg-surface'
              }`}
            >
              {filled && <span className="h-3 w-3 rounded-full bg-white" />}
            </span>
          )
        })}
      </div>

      {hint && !error && <p className="text-center text-xs text-mute">{hint}</p>}

      {error && (
        <div
          role="alert"
          aria-live="polite"
          className="rounded-2xl border border-warn-text/30 bg-warn-bg px-4 py-2.5 text-center text-sm font-semibold text-warn-text"
        >
          {error}
        </div>
      )}

      <div className="grid grid-cols-3 gap-2 sm:gap-2.5" role="group" aria-label="Papan tombol PIN">
        {digits.map((d) => (
          <button
            key={d}
            type="button"
            disabled={disabled}
            onClick={() => pressDigit(d)}
            className="flex min-h-[54px] select-none items-center justify-center rounded-2xl border border-line bg-surface font-display text-2xl font-semibold tabular-nums text-ink shadow-soft transition-[transform,background-color] duration-100 hover:bg-subtle active:scale-[0.96] disabled:opacity-40 sm:min-h-[60px] [touch-action:manipulation]"
          >
            {d}
          </button>
        ))}

        <button
          type="button"
          disabled={disabled || pin.length === 0}
          onClick={() => onChange('')}
          className="flex min-h-[54px] select-none items-center justify-center rounded-2xl border border-line bg-subtle text-sm font-bold text-mute transition-[transform,background-color] duration-100 hover:text-ink active:scale-[0.96] disabled:opacity-35 sm:min-h-[60px] [touch-action:manipulation]"
        >
          Ulangi
        </button>

        <button
          type="button"
          disabled={disabled}
          onClick={() => pressDigit('0')}
          className="flex min-h-[54px] select-none items-center justify-center rounded-2xl border border-line bg-surface font-display text-2xl font-semibold tabular-nums text-ink shadow-soft transition-[transform,background-color] duration-100 hover:bg-subtle active:scale-[0.96] disabled:opacity-40 sm:min-h-[60px] [touch-action:manipulation]"
        >
          0
        </button>

        <button
          type="button"
          disabled={disabled || pin.length === 0}
          onClick={() => onChange(pin.slice(0, -1))}
          aria-label="Hapus satu angka"
          className="flex min-h-[54px] select-none items-center justify-center rounded-2xl border border-line bg-subtle text-ink transition-[transform,background-color] duration-100 hover:bg-line/50 active:scale-[0.96] disabled:opacity-35 sm:min-h-[60px] [touch-action:manipulation]"
        >
          <Delete size={24} aria-hidden />
        </button>
      </div>

      {!hideSubmit && (
        <button
          type="button"
          disabled={!canSubmit}
          onClick={onSubmit}
          className="btn-primary min-h-[56px] w-full !text-lg"
        >
          {submitLabel}
        </button>
      )}
    </div>
  )
}
