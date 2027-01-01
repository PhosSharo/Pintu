/**
 * Aliran Partikel Ucapan Ambien (GPU-only) untuk Layar Proyektor (`/a/:slug/layar`).
 *
 * - Menggunakan murni `transform: translate3d(...)` & `opacity` lewat `@keyframes` CSS.
 * - Tanpa `backdrop-filter: blur()`, tanpa `filter: blur()`, tanpa `transition: all`.
 * - Seluruh lapisan memakai `pointer-events: none` agar menyentuh & menyeret Polaroid
 *   di bawahnya tidak pernah terhalang.
 * - Menghormati `prefers-reduced-motion: reduce` (crossfade tenang di tempat tanpa drift).
 */
import { memo, type CSSProperties } from 'react'
import { MessageSquareHeart } from 'lucide-react'
import type { EventWish } from '../../data/types'
import { relativeTime } from '../../lib/format'
import {
  useUcapanParticleStream,
  type UcapanLaneIndex,
  type UcapanParticle,
} from './ucapanParticles'

export interface UcapanParticleStreamProps {
  wishes: readonly EventWish[]
  theme?: 'dark' | 'light'
  /** Status viewport desktop (>= 900px) untuk batas serentak 3 vs 2 partikel. */
  isDesktop: boolean
  /** Lebar area papan terlihat (px) untuk menyetel sebaran 3 lajur aman kanan-bawah. */
  visibleWidth: number
  /** Geser halus ke atas via GPU saat bilah kontrol zoom pojok kanan bawah sedang tampil. */
  aboveBottomControl?: boolean
  /** Jeda spawning & sembunyikan sementara (mis. saat Spotlight Zoom sedang terbuka). */
  paused?: boolean
}

const PARTICLE_CARD_MAX_WIDTH_PX = 268

/** Menghitung posisi dasar tiap lajur (0, 1, 2) relatif terhadap pojok kanan bawah tanpa melampaui batas kiri. */
function resolveLaneAnchor(
  lane: UcapanLaneIndex,
  visibleWidth: number,
  offsetXPx: number,
): { x: number; y: number } {
  const minX = -Math.max(0, Math.round(visibleWidth - PARTICLE_CARD_MAX_WIDTH_PX - 32))

  // Desktop lega: 3 lajur sejajar lembut di tepi kanan-bawah agar kartu tidak pernah bertumpuk.
  if (visibleWidth >= 900) {
    const laneBaseX: readonly number[] = [0, -292, -584]
    const laneBaseY: readonly number[] = [0, -16, -6]
    return {
      x: Math.max(minX, Math.min(0, laneBaseX[lane] + offsetXPx)),
      y: laneBaseY[lane],
    }
  }

  // Lebar menengah (mis. 1024px saat Panel Kiri terbuka): sebaran diagonal bertingkat.
  if (visibleWidth >= 620) {
    const laneBaseX: readonly number[] = [0, -184, -320]
    const laneBaseY: readonly number[] = [0, -56, -16]
    return {
      x: Math.max(minX, Math.min(0, laneBaseX[lane] + Math.round(offsetXPx * 0.75))),
      y: laneBaseY[lane],
    }
  }

  // Layar sempit (maks 2 partikel serentak): tingkat vertikal bersih agar tetap terbaca utuh.
  const laneBaseX: readonly number[] = [0, -14, -6]
  const laneBaseY: readonly number[] = [0, -86, -42]
  return {
    x: Math.max(minX, Math.min(0, laneBaseX[lane] + Math.round(offsetXPx * 0.45))),
    y: laneBaseY[lane],
  }
}

const ParticleItem = memo(function ParticleItem({
  particle,
  theme,
  visibleWidth,
  onComplete,
}: {
  particle: UcapanParticle
  theme: 'dark' | 'light'
  visibleWidth: number
  onComplete: (instanceId: string) => void
}) {
  const anchor = resolveLaneAnchor(particle.lane, visibleWidth, particle.offsetXPx)
  const rel = relativeTime(particle.wish.createdAt)
  const isDark = theme === 'dark'

  const motionStyle = {
    animationDuration: `${particle.lifespanMs}ms`,
    '--drift-x': `${particle.driftXPx}px`,
  } as CSSProperties

  return (
    <div
      className="ucapan-particle-anchor pointer-events-none absolute bottom-0 right-0 w-[min(16.75rem,calc(100vw-2rem))]"
      style={{ transform: `translate3d(${anchor.x}px, ${anchor.y}px, 0)` }}
    >
      <article
        onAnimationEnd={(e) => {
          if (e.target === e.currentTarget) {
            onComplete(particle.instanceId)
          }
        }}
        style={motionStyle}
        className={`ucapan-particle-motion pointer-events-none rounded-2xl border px-3.5 py-2.5 ${
          isDark
            ? 'ucapan-particle-surface-dark text-[#F2EFE9]'
            : 'ucapan-particle-surface-light text-[#1F1D1B]'
        }`}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-1.5">
            <span
              aria-hidden
              className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full ${
                isDark
                  ? particle.isRealtime
                    ? 'bg-[#264637] text-[#8AD0AE]'
                    : 'bg-[#1D2B24] text-[#7DA892]'
                  : particle.isRealtime
                    ? 'bg-[#DCECE3] text-[#23533E]'
                    : 'bg-[#EFE8DF] text-[#5B544F]'
              }`}
            >
              <MessageSquareHeart size={11} />
            </span>
            <p className="truncate text-[12px] font-semibold leading-tight tracking-[-0.01em]">
              {particle.wish.authorName}
            </p>
          </div>
          {rel && (
            <span
              className={`shrink-0 text-[10px] font-medium tabular-nums ${
                isDark ? 'text-[#93A199]' : 'text-[#6C645D]'
              }`}
            >
              {rel}
            </span>
          )}
        </div>

        <p
          className={`mt-1 line-clamp-2 whitespace-pre-wrap break-words text-[12.5px] leading-[1.38] ${
            isDark ? 'text-[#DDE5E0]' : 'text-[#312D2A]'
          }`}
        >
          {particle.wish.message}
        </p>
      </article>
    </div>
  )
})

export default memo(function UcapanParticleStream({
  wishes,
  theme = 'dark',
  isDesktop,
  visibleWidth,
  aboveBottomControl = false,
  paused = false,
}: UcapanParticleStreamProps) {
  const { particles, handleParticleComplete } = useUcapanParticleStream({
    wishes,
    isDesktop,
    enabled: !paused,
  })

  if (particles.length === 0) return null

  return (
    <aside
      aria-label="Aliran ucapan dan doa tamu"
      aria-live="polite"
      data-paused={paused ? 'true' : 'false'}
      style={{
        transform: aboveBottomControl
          ? 'translate3d(0, -32px, 0)'
          : 'translate3d(0, 0, 0)',
      }}
      className={`ucapan-particle-layer pointer-events-none fixed bottom-11 right-4 z-30 h-0 w-0 sm:right-6 ${
        paused ? 'opacity-0' : 'opacity-100'
      }`}
    >
      {particles.map((particle) => (
        <ParticleItem
          key={particle.instanceId}
          particle={particle}
          theme={theme}
          visibleWidth={visibleWidth}
          onComplete={handleParticleComplete}
        />
      ))}
    </aside>
  )
})
