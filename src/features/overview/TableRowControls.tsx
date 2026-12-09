import { Check, CheckCheck, CircleSlash, Clock3 } from 'lucide-react'
import type { SeatedState } from '../../data/repository'

/**
 * Kontrol status duduk satu ketukan untuk baris tamu di layar Meja.
 *
 * Tiga keadaan yang sudah dikenal usher — Belum Duduk, Sudah Duduk, Pergi —
 * tampil sebagai satu segmen, bukan tiga tombol yang berebut perhatian. Ikon
 * kursi + label pendek; target sentuh tetap >= 40px walau teks pendek.
 */
export function SeatedToggle({
  state,
  onChange,
  size = 'md',
  disabled = false,
}: {
  state: SeatedState
  onChange: (next: SeatedState) => void
  size?: 'sm' | 'md'
  disabled?: boolean
}) {
  const h = size === 'sm' ? 'min-h-[34px]' : 'min-h-[40px]'
  const items: { id: SeatedState; label: string; Icon: typeof Check }[] = [
    { id: 'untracked', label: 'Belum', Icon: Clock3 },
    { id: 'duduk', label: 'Duduk', Icon: CheckCheck },
    { id: 'sedang_pergi', label: 'Pergi', Icon: CircleSlash },
  ]
  return (
    <div
      role="group"
      aria-label="Status duduk tamu"
      className="inline-flex shrink-0 items-center gap-0.5 rounded-xl border border-line bg-subtle p-0.5"
    >
      {items.map(({ id, label, Icon }) => {
        const active = state === id
        return (
          <button
            key={id}
            type="button"
            aria-pressed={active}
            disabled={disabled}
            // Ketukan ulang pada status yang sama TIDAK membatalkan penanda:
            // "Belum" adalah pilihan tersendiri, dan di ballroom ketukan ganda
            // tidak boleh diam-diam membatalkan tanda "Duduk".
            onClick={() => {
              if (!active && !disabled) onChange(id)
            }}
            className={`inline-flex ${h} items-center justify-center gap-1 rounded-lg px-2 text-[11px] font-extrabold transition-[background-color,color,box-shadow] ${
              disabled ? 'cursor-not-allowed opacity-40' : active ? 'cursor-default' : ''
            } ${
              active
                ? id === 'duduk'
                  ? 'bg-primary-text text-white shadow-soft'
                  : id === 'sedang_pergi'
                    ? 'bg-surface text-primary-text shadow-soft ring-1 ring-primary-text/50'
                    : 'bg-surface text-ink shadow-soft ring-1 ring-line'
                : 'text-ink/75 hover:bg-surface/60 hover:text-ink'
            }`}
          >
            <Icon size={12} aria-hidden />
            {label}
          </button>
        )
      })}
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
