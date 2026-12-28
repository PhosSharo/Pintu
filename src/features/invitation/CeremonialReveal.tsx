/**
 * Mesin Koreografi Seremonial Ringan untuk Undangan Digital Publik NERO (`/i/:token`).
 *
 * Fitur utama:
 * - Satu `IntersectionObserver` bersama per root gulir (`rootMargin: "0px 0px -10% 0px"`,
 *   `threshold: 0.12`, `once: true`) menggantikan banyak listener Framer Motion `whileInView`.
 * - Murni transisi CSS compositor GPU (`translate3d`, `scale`, `scaleX`, `rotate`, `opacity`)
 *   dengan kurva `cubic-bezier(0.19, 1, 0.22, 1)`.
 * - Memasang `will-change: transform, opacity` HANYA saat elemen belum/sedang muncul dan
 *   mengembalikannya ke `will-change: auto` segera setelah selesai (`settled`) agar memori GPU HP hemat.
 * - Mendukung `usePredecodedReady`, `useCurtainController` (menunda mount seksi bawah lipatan
 *   hingga tirai selesai terbuka), serta `useNearViewport` & `useElementVisible` untuk lazy-mount
 *   iframe peta, kanvas QR, dan jeda hitung mundur di luar layar.
 */
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
  type RefObject,
  type TransitionEvent,
} from 'react'
import {
  CEREMONIAL_EASE_CSS,
  CEREMONIAL_OBSERVER_OPTIONS,
  CEREMONIAL_TIERS,
  CURTAIN_OPEN_MS,
  PREDECODE_MAX_WAIT_MS,
  REDUCED_MOTION_MS,
  type CeremonialTier,
} from './motion'
import { predecodeImageUrls } from './preloadTemplate'

/* ------------------- Shared IntersectionObserver Pool (Once) ------------------- */

interface ObserverBucket {
  observer: IntersectionObserver
  callbacks: Map<Element, () => void>
}

const rootBuckets = new WeakMap<Element, ObserverBucket>()
let viewportBucket: ObserverBucket | null = null

function getRevealObserverBucket(root: Element | null): ObserverBucket | null {
  if (typeof window === 'undefined' || typeof IntersectionObserver === 'undefined') {
    return null
  }

  if (root) {
    const existing = rootBuckets.get(root)
    if (existing) return existing
  } else if (viewportBucket) {
    return viewportBucket
  }

  const callbacks = new Map<Element, () => void>()
  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue
        const cb = callbacks.get(entry.target)
        if (cb) {
          callbacks.delete(entry.target)
          observer.unobserve(entry.target)
          cb()
        }
      }
    },
    {
      root,
      rootMargin: CEREMONIAL_OBSERVER_OPTIONS.rootMargin,
      threshold: CEREMONIAL_OBSERVER_OPTIONS.threshold,
    },
  )

  const bucket: ObserverBucket = { observer, callbacks }
  if (root) {
    rootBuckets.set(root, bucket)
  } else {
    viewportBucket = bucket
  }
  return bucket
}

function observeRevealOnce(
  element: Element,
  root: Element | null,
  onReveal: () => void,
): () => void {
  const bucket = getRevealObserverBucket(root)
  if (!bucket) {
    onReveal()
    return () => undefined
  }
  bucket.callbacks.set(element, onReveal)
  bucket.observer.observe(element)
  return () => {
    bucket.callbacks.delete(element)
    bucket.observer.unobserve(element)
  }
}

/* ---------------------------- Pre-Decode & Viewport Hooks ---------------------------- */

/**
 * Menunggu gambar-gambar di atas lipatan selesai didekode ke memori GPU sebelum frame 1
 * koreografi sampul dimulai, dibatasi cap ketat (`maxWaitMs = 400ms`).
 */
export function usePredecodedReady(
  urls: readonly (string | null | undefined)[],
  options: { skip?: boolean; maxWaitMs?: number } = {},
): boolean {
  const { skip = false, maxWaitMs = PREDECODE_MAX_WAIT_MS } = options
  const urlKey = urls.filter((u): u is string => Boolean(u && u.trim())).join('|')
  const [ready, setReady] = useState<boolean>(() => skip || !urlKey)

  useEffect(() => {
    if (skip || !urlKey) {
      setReady(true)
      return
    }
    let cancelled = false
    const list = urlKey.split('|')
    void predecodeImageUrls(list, maxWaitMs).then(() => {
      if (!cancelled) setReady(true)
    })
    return () => {
      cancelled = true
    }
  }, [skip, urlKey, maxWaitMs])

  return skip ? true : ready
}

/**
 * Mengembalikan `true` satu kali (`once: true`) saat elemen mendekati viewport.
 * Dipakai untuk lazy-mount iframe peta Google Maps & kanvas QR di bawah lipatan.
 */
export function useNearViewport(
  ref: RefObject<Element | null>,
  options: {
    rootRef?: RefObject<Element | null>
    rootMargin?: string
    skip?: boolean
  } = {},
): boolean {
  const { rootRef, rootMargin = '280px 0px', skip = false } = options
  const [near, setNear] = useState<boolean>(skip)

  useEffect(() => {
    if (skip || near) return
    const el = ref.current
    if (!el || typeof IntersectionObserver === 'undefined') {
      setNear(true)
      return
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setNear(true)
          observer.disconnect()
        }
      },
      {
        root: rootRef?.current ?? null,
        rootMargin,
        threshold: 0.01,
      },
    )
    observer.observe(el)
    return () => observer.disconnect()
  }, [near, ref, rootMargin, rootRef, skip])

  return skip ? true : near
}

/**
 * Memantau apakah elemen sedang terlihat di viewport (mis. untuk menjeda timer 1 detik Countdown
 * ketika tamu berada jauh di luar seksi hitung mundur).
 */
export function useElementVisible(
  ref: RefObject<Element | null>,
  options: { rootMargin?: string; disabled?: boolean } = {},
): boolean {
  const { rootMargin = '120px 0px', disabled = false } = options
  const [visible, setVisible] = useState<boolean>(true)

  useEffect(() => {
    if (disabled) {
      setVisible(true)
      return
    }
    const el = ref.current
    if (!el || typeof IntersectionObserver === 'undefined') {
      setVisible(true)
      return
    }
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0]
        if (entry) setVisible(entry.isIntersecting)
      },
      { rootMargin, threshold: 0.01 },
    )
    observer.observe(el)
    return () => observer.disconnect()
  }, [disabled, ref, rootMargin])

  return visible
}

/* ----------------------------- Curtain Open Controller ----------------------------- */

export type CurtainPhase = 'cover' | 'exiting' | 'opened'

/**
 * Pengendali seremonial "Buka Undangan":
 * 1. Memanggil pembuka audio sinkron dalam tap gesture (aman Safari iOS).
 * 2. Mempra-dekode aset hero interior (cap 400ms; ~0ms bila sudah ter-cache dari sampul).
 * 3. Memainkan tirai keluar GPU-only sambil hanya memasang Hero Interior di belakangnya.
 * 4. Baru memasang seksi-seksi di bawah lipatan setelah tirai tuntas agar 60fps bebas jank.
 */
export function useCurtainController({
  immediatelyOpened,
  reducedMotion,
  predecodeUrls,
  onUnlockAudio,
  onOpenedChange,
}: {
  immediatelyOpened: boolean
  reducedMotion: boolean
  predecodeUrls: readonly (string | null | undefined)[]
  onUnlockAudio?: () => void
  onOpenedChange?: (opened: boolean) => void
}) {
  const [phase, setPhase] = useState<CurtainPhase>(() => (immediatelyOpened ? 'opened' : 'cover'))
  const openingRef = useRef(false)
  const settleTimerRef = useRef<number | null>(null)

  useEffect(() => {
    if (immediatelyOpened && phase !== 'opened') {
      setPhase('opened')
    }
  }, [immediatelyOpened, phase])

  useEffect(() => {
    return () => {
      if (settleTimerRef.current !== null) {
        window.clearTimeout(settleTimerRef.current)
      }
    }
  }, [])

  const openCover = useCallback(
    (beforeExit?: () => void) => {
      if (openingRef.current || phase !== 'cover') return
      openingRef.current = true
      // Buka kunci audio sinkron di dalam event klik agar iOS Safari mengizinkan pemutaran.
      onUnlockAudio?.()
      beforeExit?.()

      const startExit = () => {
        setPhase('exiting')
        onOpenedChange?.(true)
        const waitMs = (reducedMotion ? REDUCED_MOTION_MS : CURTAIN_OPEN_MS) + 50
        if (settleTimerRef.current !== null) {
          window.clearTimeout(settleTimerRef.current)
        }
        settleTimerRef.current = window.setTimeout(() => {
          setPhase('opened')
        }, waitMs)
      }

      void predecodeImageUrls(predecodeUrls, PREDECODE_MAX_WAIT_MS).then(startExit)
    },
    [onOpenedChange, onUnlockAudio, phase, predecodeUrls, reducedMotion],
  )

  return {
    phase,
    isOpened: immediatelyOpened || phase !== 'cover',
    coverMounted: !immediatelyOpened && phase !== 'opened',
    coverExiting: phase === 'exiting',
    sectionsMounted: immediatelyOpened || phase === 'opened',
    openCover,
  }
}

/* --------------------------- <CeremonialReveal /> --------------------------- */

type RevealState = 'hidden' | 'revealing' | 'settled'

export interface CeremonialRevealProps {
  children: ReactNode
  className?: string
  /** Preset tempo seremonial: `ornament` (1500ms, 18px, 1.03x), `heading` (1250ms, 16px), `detail` (1020ms, 12px). */
  tier?: CeremonialTier
  /** Pemicu kemunculan: `'inView'` (IntersectionObserver, default) atau `'mount'` (untuk koreografi sampul/hero). */
  trigger?: 'inView' | 'mount'
  /** Khusus `trigger="mount"`: tunggu sampai aset pra-dekode siap sebelum memulai transisi. */
  ready?: boolean
  /** Jeda ketukan seremonial (ms). */
  delayMs?: number
  /** Override durasi transisi (ms). */
  durationMs?: number
  /** Pergeseran horizontal awal (px) — GPU `translate3d`. */
  x?: number
  /** Override pergeseran vertikal awal (px) — GPU `translate3d`. */
  y?: number
  /** Override skala awal — GPU `scale(...)`. */
  scale?: number
  /** Skala horizontal awal (mis. garis / pita songket yang terbentang) — GPU `scaleX(...)`. */
  scaleX?: number
  /** Rotasi awal (deg) — GPU `rotate(...)`. */
  rotate?: number
  /** Nilai `transform-origin` opsional. */
  origin?: string
  /** Tampilkan instan tanpa animasi (mis. mode edit kanvas Studio). */
  instant?: boolean
  /** Paksa perilaku `prefers-reduced-motion: reduce` (hanya pudar 240ms, tanpa gerak). */
  reducedMotion?: boolean
  /** Ref wadah gulir mandiri (panggung desktop split-screen atau pratinjau Studio). */
  scrollContainerRef?: RefObject<HTMLDivElement | null>
  /** Gaya inline tambahan yang aman (tidak menimpa transform/opacity transisi). */
  style?: CSSProperties
}

function buildHiddenTransform(params: {
  x: number
  y: number
  scale: number
  scaleX: number | undefined
  rotate: number
}): string {
  const parts: string[] = [`translate3d(${params.x}px, ${params.y}px, 0)`]
  if (params.scale !== 1) parts.push(`scale(${params.scale})`)
  if (params.scaleX !== undefined && params.scaleX !== 1) parts.push(`scaleX(${params.scaleX})`)
  if (params.rotate !== 0) parts.push(`rotate(${params.rotate}deg)`)
  return parts.join(' ')
}

function buildRevealedTransform(params: {
  scale: number
  scaleX: number | undefined
  rotate: number
}): string {
  const parts: string[] = ['translate3d(0, 0, 0)']
  if (params.scale !== 1) parts.push('scale(1)')
  if (params.scaleX !== undefined && params.scaleX !== 1) parts.push('scaleX(1)')
  if (params.rotate !== 0) parts.push('rotate(0deg)')
  return parts.join(' ')
}

export function CeremonialReveal({
  children,
  className = '',
  tier = 'detail',
  trigger = 'inView',
  ready = true,
  delayMs = 0,
  durationMs,
  x = 0,
  y,
  scale,
  scaleX,
  rotate = 0,
  origin,
  instant = false,
  reducedMotion = false,
  scrollContainerRef,
  style,
}: CeremonialRevealProps) {
  const tierDefaults = CEREMONIAL_TIERS[tier]
  const resolvedDurationMs = reducedMotion ? REDUCED_MOTION_MS : (durationMs ?? tierDefaults.durationMs)
  const resolvedDelayMs = reducedMotion ? 0 : Math.max(0, delayMs)
  const resolvedY = y ?? tierDefaults.offsetY
  const resolvedScale = scale ?? tierDefaults.scale

  const nodeRef = useRef<HTMLDivElement>(null)
  const [state, setState] = useState<RevealState>(() => (instant ? 'settled' : 'hidden'))

  useEffect(() => {
    if (instant) {
      setState('settled')
    }
  }, [instant])

  // Pemicu 'mount': tunggu `ready`, lalu commit frame awal sebelum menyalakan transisi GPU.
  useEffect(() => {
    if (instant || trigger !== 'mount' || !ready || state !== 'hidden') return
    let raf1 = 0
    let raf2 = 0
    raf1 = window.requestAnimationFrame(() => {
      raf2 = window.requestAnimationFrame(() => {
        setState('revealing')
      })
    })
    return () => {
      window.cancelAnimationFrame(raf1)
      window.cancelAnimationFrame(raf2)
    }
  }, [instant, ready, state, trigger])

  // Pemicu 'inView': satu shared IntersectionObserver (rootMargin: "0px 0px -10% 0px", threshold: 0.12, once: true).
  useEffect(() => {
    if (instant || trigger !== 'inView' || state !== 'hidden') return
    const el = nodeRef.current
    if (!el) return
    const root = scrollContainerRef?.current ?? null
    return observeRevealOnce(el, root, () => {
      setState('revealing')
    })
  }, [instant, scrollContainerRef, state, trigger])

  // Bersihkan will-change otomatis setelah durasi + delay tuntas (cadangan selain onTransitionEnd).
  useEffect(() => {
    if (state !== 'revealing') return
    const timer = window.setTimeout(() => {
      setState('settled')
    }, resolvedDelayMs + resolvedDurationMs + 140)
    return () => window.clearTimeout(timer)
  }, [resolvedDelayMs, resolvedDurationMs, state])

  const handleTransitionEnd = useCallback((e: TransitionEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget) return
    if (e.propertyName === 'transform' || e.propertyName === 'opacity') {
      setState('settled')
    }
  }, [])

  const computedStyle = useMemo<CSSProperties>(() => {
    const base: CSSProperties = origin ? { ...style, transformOrigin: origin } : { ...style }
    if (state === 'settled') {
      return {
        ...base,
        opacity: 1,
        willChange: 'auto',
      }
    }

    const hiddenTransform = reducedMotion
      ? undefined
      : buildHiddenTransform({ x, y: resolvedY, scale: resolvedScale, scaleX, rotate })
    const revealedTransform = reducedMotion
      ? undefined
      : buildRevealedTransform({ scale: resolvedScale, scaleX, rotate })

    return {
      ...base,
      opacity: state === 'hidden' ? 0 : 1,
      transform: state === 'hidden' ? hiddenTransform : revealedTransform,
      transitionProperty: reducedMotion ? 'opacity' : 'transform, opacity',
      transitionDuration: `${resolvedDurationMs}ms`,
      transitionDelay: `${resolvedDelayMs}ms`,
      transitionTimingFunction: reducedMotion ? 'ease-out' : CEREMONIAL_EASE_CSS,
      willChange: reducedMotion ? 'opacity' : 'transform, opacity',
    }
  }, [
    origin,
    reducedMotion,
    resolvedDelayMs,
    resolvedDurationMs,
    resolvedScale,
    resolvedY,
    rotate,
    scaleX,
    state,
    style,
    x,
  ])

  return (
    <div
      ref={nodeRef}
      data-reveal-tier={tier}
      data-state={state}
      onTransitionEnd={state === 'revealing' ? handleTransitionEnd : undefined}
      className={`inv-reveal ${className}`.trim()}
      style={computedStyle}
    >
      {children}
    </div>
  )
}
