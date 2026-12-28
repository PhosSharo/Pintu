/**
 * Overlay Bubble Wishes untuk Layar Proyektor (`/a/:slug/layar`) dan Layar Sapa TV (`/sapa`).
 *
 * - Menampilkan maksimal 3 kartu ucapan yang disetujui admin dalam tumpukan bersih
 *   tanpa tumpang tindih, bergilir otomatis setiap 6 detik bila jumlah > 3.
 * - Tanpa `backdrop-filter: blur()`, tanpa `transition: all`.
 * - Animasi murni GPU-composited (`transform` & `opacity`) dan menghormati
 *   `prefers-reduced-motion`.
 * - Begitu ucapan ditolak atau dihapus admin, ucapan segera hilang dari layar.
 */
import { memo, useEffect, useMemo, useRef, useState } from 'react'
import { MessageSquareHeart } from 'lucide-react'
import type { EventWish } from '../data/types'
import { filterPublicWishes } from '../lib/moderation'
import { relativeTime } from '../lib/format'

const MAX_VISIBLE_BUBBLES = 3
const CYCLE_INTERVAL_MS = 6_000

export interface BubbleWishesOverlayProps {
  wishes: readonly EventWish[]
  theme?: 'dark' | 'light'
  position?: 'bottom-right' | 'bottom-left'
  /** Geser sedikit ke atas saat kontrol zoom duduk di pojok kanan bawah proyektor. */
  aboveBottomControl?: boolean
  hidden?: boolean
}

export default memo(function BubbleWishesOverlay({
  wishes,
  theme = 'dark',
  position = 'bottom-right',
  aboveBottomControl = false,
  hidden = false,
}: BubbleWishesOverlayProps) {
  const approvedWishes = useMemo(() => filterPublicWishes(wishes), [wishes])
  const [offset, setOffset] = useState(0)
  const prevTopIdRef = useRef<string | null>(null)

  // Jika ada ucapan baru yang baru saja disetujui admin di puncak daftar,
  // segera reset ke offset 0 agar ucapan terbaru langsung tampil.
  useEffect(() => {
    const topId = approvedWishes[0]?.id ?? null
    if (topId && prevTopIdRef.current !== null && topId !== prevTopIdRef.current) {
      setOffset(0)
    }
    prevTopIdRef.current = topId
  }, [approvedWishes])

  // Jaga agar offset selalu valid bila jumlah ucapan berkurang (mis. ditolak/dihapus admin).
  useEffect(() => {
    if (approvedWishes.length <= MAX_VISIBLE_BUBBLES) {
      setOffset(0)
      return
    }
    setOffset((prev) => prev % approvedWishes.length)
  }, [approvedWishes.length])

  // Bergilir perlahan setiap 6 detik saat ada > 3 ucapan disetujui.
  useEffect(() => {
    if (hidden || approvedWishes.length <= MAX_VISIBLE_BUBBLES) return
    const id = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return
      setOffset((prev) => (prev + 1) % approvedWishes.length)
    }, CYCLE_INTERVAL_MS)
    return () => window.clearInterval(id)
  }, [approvedWishes.length, hidden])

  const visibleWishes = useMemo(() => {
    if (approvedWishes.length === 0) return []
    const count = Math.min(MAX_VISIBLE_BUBBLES, approvedWishes.length)
    const slice: EventWish[] = []
    for (let i = 0; i < count; i++) {
      slice.push(approvedWishes[(offset + i) % approvedWishes.length])
    }
    return slice
  }, [approvedWishes, offset])

  if (visibleWishes.length === 0) return null

  const isDark = theme === 'dark'
  const posClass =
    position === 'bottom-left'
      ? 'bottom-5 left-5 sm:bottom-7 sm:left-7'
      : aboveBottomControl
        ? 'bottom-16 right-4 sm:bottom-[4.5rem] sm:right-5'
        : 'bottom-4 right-4 sm:bottom-6 sm:right-6'

  return (
    <aside
      aria-label="Ucapan dan doa tamu"
      aria-live="polite"
      className={`pointer-events-none absolute z-30 flex w-[min(22rem,calc(100%-2.5rem))] flex-col gap-2.5 transition-[opacity,transform] duration-300 ${posClass} ${
        hidden ? 'translate-y-2 opacity-0' : 'translate-y-0 opacity-100'
      }`}
    >
      {visibleWishes.map((wish, idx) => {
        const rel = relativeTime(wish.createdAt)
        const isFresh = idx === 0
        return (
          <article
            key={`${wish.id}-${offset}`}
            style={{ animationDelay: `${idx * 65}ms` }}
            className={`wish-bubble-in rounded-2xl border px-4 py-3 ${
              isDark
                ? 'border-[#FAF7F4]/18 bg-[#16201B] text-[#FAF7F4] shadow-[0_14px_30px_-10px_rgba(0,0,0,0.68)]'
                : 'border-[#1F1D1B]/12 bg-[#FFFFFF] text-[#1F1D1B] shadow-[0_12px_26px_-10px_rgba(42,32,22,0.22)]'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2">
                <span
                  aria-hidden
                  className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full ${
                    isDark
                      ? isFresh
                        ? 'bg-[#264637] text-[#8AD0AE]'
                        : 'bg-[#212E28] text-[#A3ADA7]'
                      : isFresh
                        ? 'bg-[#DCECE3] text-[#23533E]'
                        : 'bg-[#F4EDE8] text-[#5B544F]'
                  }`}
                >
                  <MessageSquareHeart size={13} />
                </span>
                <p className="truncate text-xs font-bold tracking-[-0.01em]">{wish.authorName}</p>
              </div>
              {rel && (
                <span
                  className={`shrink-0 text-[10.5px] font-medium tabular-nums ${
                    isDark ? 'text-[#93A199]' : 'text-[#6C645D]'
                  }`}
                >
                  {rel}
                </span>
              )}
            </div>
            <p
              className={`mt-1.5 line-clamp-3 whitespace-pre-wrap break-words text-[13px] leading-snug ${
                isDark ? 'text-[#E7ECE8]' : 'text-[#312D2A]'
              }`}
            >
              {wish.message}
            </p>
          </article>
        )
      })}
    </aside>
  )
})
