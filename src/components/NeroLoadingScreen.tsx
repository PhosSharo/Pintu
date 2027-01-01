/**
 * Layar Boot & Muat Terpadu NERO (anti-glitch, nol spinner, murni GPU).
 *
 * - Menampilkan monogram cincin arsitektural NERO + wordmark serif tenang +
 *   garis kemajuan tipis 1,5px (`transform: translate3d`).
 * - Selaras geometris dengan `.boot` di `index.html` sehingga transisi HTML -> React
 *   memiliki 0px pergeseran tata letak (CLS = 0).
 * - Mendukung penuh mode Terang & Gelap (lewat variabel CSS `--bg-canvas`, dsb.)
 *   serta nada palet 3 template Undangan Digital (`Ivory`, `Keraton`, `Palembang`).
 * - `NeroLoadingOverlay` melakukan cross-fade `opacity` 240ms (tanpa `backdrop-filter: blur()`
 *   dan tanpa `transition: all`) sebelum dilepas bersih dari DOM.
 */
import { useEffect, useState, type CSSProperties } from 'react'

export type NeroLoadingTone =
  | 'auto'
  | 'invitation-ivory'
  | 'invitation-keraton'
  | 'invitation-palembang'
  | 'dark-stage'

interface TonePalette {
  bg: string
  ink: string
  mute: string
  accent: string
  track: string
}

const TONE_PALETTES: Record<Exclude<NeroLoadingTone, 'auto'>, TonePalette> = {
  'invitation-ivory': {
    bg: '#FAF7F4',
    ink: '#161513',
    mute: '#6A635A',
    accent: '#9E8356',
    track: '#DDD5C8',
  },
  'invitation-keraton': {
    bg: '#090B0A',
    ink: '#F5EFE4',
    mute: '#C5B89F',
    accent: '#D8B779',
    track: 'rgba(216, 183, 121, 0.24)',
  },
  'invitation-palembang': {
    bg: '#4A1619',
    ink: '#FAF4E8',
    mute: '#E5CFAF',
    accent: '#DFC079',
    track: 'rgba(223, 192, 121, 0.26)',
  },
  'dark-stage': {
    bg: '#111413',
    ink: '#F2EFE9',
    mute: '#A3ADA7',
    accent: '#5DA385',
    track: '#2A302D',
  },
}

/** Memetakan ID template undangan aktif ke nada layar muat yang selaras tanpa kilasan warna. */
export function invitationLoaderTone(rawTemplateId?: string | null): NeroLoadingTone {
  const clean = (rawTemplateId ?? '').trim().toLowerCase()
  if (clean === 'keraton-noir-25d') return 'invitation-keraton'
  if (clean === 'palembang-papercut') return 'invitation-palembang'
  return 'invitation-ivory'
}

function resolvePaletteStyle(tone: NeroLoadingTone): {
  surfaceStyle?: CSSProperties
  accentColor: string
  trackColor: string
  inkColor: string
  muteColor: string
} {
  if (tone === 'auto') {
    return {
      surfaceStyle: undefined,
      accentColor: 'var(--accent-primary-solid)',
      trackColor: 'var(--border-soft)',
      inkColor: 'var(--text-primary)',
      muteColor: 'var(--text-secondary)',
    }
  }
  const p = TONE_PALETTES[tone]
  return {
    surfaceStyle: { backgroundColor: p.bg, color: p.ink },
    accentColor: p.accent,
    trackColor: p.track,
    inkColor: p.ink,
    muteColor: p.mute,
  }
}

export interface NeroLoadingScreenProps {
  tone?: NeroLoadingTone
  label?: string
  contained?: boolean
  className?: string
}

export function NeroLoadingScreen({
  tone = 'auto',
  label,
  contained = false,
  className = '',
}: NeroLoadingScreenProps) {
  const palette = resolvePaletteStyle(tone)
  const ariaLabel = label?.trim() || 'Menyiapkan halaman NERO'

  return (
    <div
      className={`flex w-full items-center justify-center px-6 ${
        contained ? 'min-h-full flex-1' : 'min-h-[100dvh]'
      } ${tone === 'auto' ? 'bg-canvas text-ink' : ''} ${className}`}
      style={palette.surfaceStyle}
      role="status"
      aria-live="polite"
      aria-busy="true"
      aria-label={ariaLabel}
    >
      <div className="flex flex-col items-center gap-4 text-center">
        <svg
          width="38"
          height="38"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.55"
          strokeLinecap="round"
          aria-hidden="true"
          style={{ color: palette.accentColor }}
        >
          <circle cx="9" cy="14" r="4.2" />
          <circle cx="15" cy="14" r="4.2" />
          <path d="M12 3.2 14.1 8h-4.2L12 3.2Z" fill="currentColor" stroke="none" />
        </svg>

        <span
          className="font-display pl-[0.26em] text-[17px] font-semibold tracking-[0.26em]"
          style={{ color: palette.inkColor }}
          translate="no"
        >
          NERO
        </span>

        <div
          className="relative h-[1.5px] w-28 overflow-hidden rounded-full"
          style={{ backgroundColor: palette.trackColor }}
          aria-hidden="true"
        >
          <span
            className="nero-loader-hairline absolute inset-y-0 left-0 w-[42%] rounded-full"
            style={{ backgroundColor: palette.accentColor }}
          />
        </div>

        {label && (
          <p
            className="text-xs font-medium tracking-wide"
            style={{ color: palette.muteColor, opacity: 0.85 }}
          >
            {label}
          </p>
        )}
      </div>
    </div>
  )
}

export interface NeroLoadingOverlayProps {
  visible: boolean
  tone?: NeroLoadingTone
  label?: string
}

const FADE_DURATION_MS = 240

/**
 * Lapisan pembuka anti-glitch: menahan layar sampai data, token tema, & aset hero siap,
 * lalu memudar halus 240ms (murni `opacity` GPU) ke antarmuka terhidrasi tanpa pergeseran.
 */
export function NeroLoadingOverlay({
  visible,
  tone = 'auto',
  label,
}: NeroLoadingOverlayProps) {
  const [mounted, setMounted] = useState(visible)

  useEffect(() => {
    if (visible) {
      setMounted(true)
      return
    }
    const timer = window.setTimeout(() => {
      setMounted(false)
    }, FADE_DURATION_MS + 40)
    return () => window.clearTimeout(timer)
  }, [visible])

  if (!mounted) return null

  return (
    <div
      className={`fixed inset-0 z-[95] transition-opacity duration-[240ms] ${
        visible ? 'opacity-100' : 'pointer-events-none opacity-0'
      }`}
      style={{ transitionTimingFunction: 'var(--ease-out)' }}
      aria-hidden={!visible}
      data-testid="nero-loading-overlay"
    >
      <NeroLoadingScreen tone={tone} label={label} />
    </div>
  )
}

export default NeroLoadingScreen
