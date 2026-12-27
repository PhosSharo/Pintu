import { Monitor, Moon, Sun } from 'lucide-react'
import {
  THEME_LABEL,
  nextThemePreference,
  useTheme,
  type ThemePreference,
} from '../lib/theme'

const OPTIONS: { id: ThemePreference; label: string; Icon: React.ComponentType<{ size?: number; 'aria-hidden'?: boolean }> }[] = [
  { id: 'light', label: 'Terang', Icon: Sun },
  { id: 'dark', label: 'Gelap', Icon: Moon },
  { id: 'system', label: 'Sistem', Icon: Monitor },
]

/**
 * Tombol 1-ketuk untuk mengganti tema (`Terang` / `Gelap` / `Sistem`).
 * Cocok untuk rail navigasi, header tablet, Konsol Superadmin, dan sudut kanan atas layar masuk.
 */
export function ThemeToggleButton({
  variant = 'icon',
  collapsed = false,
  className = '',
}: {
  /** `icon` = kotak 44px ringkas, `pill` = tombol dengan ikon + label tema, `rail` = baris penuh di sidebar. */
  variant?: 'icon' | 'pill' | 'rail'
  /** Hanya untuk `variant="rail"` saat sidebar diringkas. */
  collapsed?: boolean
  className?: string
}) {
  const { preference, resolved, cycleTheme } = useTheme()
  const next = nextThemePreference(preference, resolved)
  const Icon = preference === 'system' ? Monitor : resolved === 'dark' ? Moon : Sun
  const currentLabel = THEME_LABEL[preference]
  const nextLabel = THEME_LABEL[next]
  const tooltip = `Tema: ${currentLabel} (ketuk untuk ${nextLabel})`

  if (variant === 'rail') {
    return (
      <button
        type="button"
        onClick={() => cycleTheme()}
        aria-label={tooltip}
        title={tooltip}
        className={`flex min-h-[44px] w-full select-none items-center gap-2.5 rounded-xl px-2.5 text-xs font-semibold text-mute transition-[transform,background-color,color] duration-150 hover:bg-subtle hover:text-ink active:scale-[0.98] ${
          collapsed ? 'justify-center px-0' : ''
        } ${className}`}
      >
        <Icon size={17} aria-hidden />
        {!collapsed && (
          <>
            <span className="flex-1 text-left">Tema</span>
            <span className="rounded-md bg-subtle px-2 py-0.5 text-[11px] font-bold text-ink">
              {currentLabel}
            </span>
          </>
        )}
      </button>
    )
  }

  if (variant === 'pill') {
    return (
      <button
        type="button"
        onClick={() => cycleTheme()}
        aria-label={tooltip}
        title={tooltip}
        className={`inline-flex min-h-[40px] shrink-0 select-none items-center gap-1.5 rounded-xl border border-line bg-surface px-3 text-xs font-semibold text-ink transition-[transform,background-color,border-color,color] duration-150 hover:bg-subtle active:scale-[0.97] ${className}`}
      >
        <Icon size={15} className="shrink-0 text-primary-text" aria-hidden />
        <span>{currentLabel}</span>
      </button>
    )
  }

  return (
    <button
      type="button"
      onClick={() => cycleTheme()}
      aria-label={tooltip}
      title={tooltip}
      className={`flex h-11 w-11 shrink-0 select-none items-center justify-center rounded-xl border border-line bg-surface text-ink transition-[transform,background-color,border-color] duration-150 hover:bg-subtle active:scale-95 ${className}`}
    >
      <Icon size={18} aria-hidden />
    </button>
  )
}

/**
 * Kontrol 3-opsi (`Terang` / `Gelap` / `Sistem`) untuk Panel Admin / Pengaturan.
 */
export function ThemeSegmentedControl({ className = '' }: { className?: string }) {
  const { preference, setTheme } = useTheme()

  return (
    <div
      role="radiogroup"
      aria-label="Tema tampilan NERO"
      className={`inline-grid grid-cols-3 gap-1 rounded-xl border border-line bg-subtle p-1 ${className}`}
    >
      {OPTIONS.map(({ id, label, Icon }) => {
        const active = preference === id
        return (
          <button
            key={id}
            type="button"
            role="radio"
            aria-checked={active}
            onClick={() => setTheme(id)}
            className={`inline-flex min-h-[40px] select-none items-center justify-center gap-1.5 rounded-lg px-3 text-xs font-bold transition-[transform,background-color,color] duration-150 active:scale-[0.97] ${
              active
                ? 'bg-surface text-primary-text shadow-soft'
                : 'text-mute hover:text-ink'
            }`}
          >
            <Icon size={14} aria-hidden />
            <span>{label}</span>
          </button>
        )
      })}
    </div>
  )
}
