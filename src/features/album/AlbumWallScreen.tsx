/**
 * Layar Dinding Polaroid Interaktif & Realtime untuk Proyektor / LED Ballroom (`/a/:slug/layar`).
 *
 * - Panel kiri (`Panel Kiri`, pintasan `B` atau `[`) dapat disembunyikan dengan geseran GPU
 *   sehingga meja Polaroid melebar penuh 100% layar sinema tanpa merusak koordinat kartu.
 * - Kanvas papan dapat digenggam & digeser langsung 1:1 lewat mouse, layar sentuh, maupun
 *   trackpad (`Pointer Events` + `setPointerCapture` + inersia lembut yang dapat ditangkap
 *   kembali di tengah gerak) tanpa React re-render per frame; klik ganda atau `Pusatkan` /
 *   `Rapikan` mengembalikan papan ke tengah secara halus.
 * - Setiap Polaroid dapat diseret & diletakkan langsung di atas meja dengan 0 re-render saat
 *   menyeret, bernapas perlahan secara asinkron di kompositor CSS (otomatis terjeda saat pan,
 *   drag, Spotlight terbuka, atau tab tersembunyi), dan mendarat murni lewat CSS compositor
 *   ketika foto baru disetujui Admin secara realtime.
 */
import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
  type WheelEvent as ReactWheelEvent,
} from 'react'
import {
  Camera,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  Download,
  Eye,
  EyeOff,
  Film,
  LayoutGrid,
  Loader2,
  LocateFixed,
  Lock,
  Maximize2,
  MessageSquareHeart,
  Minimize2,
  Moon,
  PanelLeft,
  PanelLeftClose,
  RefreshCw,
  Sparkles,
  Sun,
  WifiOff,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react'
import '@fontsource-variable/fraunces/wght-italic.css'
import { albumStorage } from '../../data/albumStorage'
import { useLiveApprovedWishes } from '../../data/wishes'
import { formatDateShort, formatTime, relativeTime } from '../../lib/format'
import UcapanParticleStream from './UcapanParticleStream'
import { drawQrToCanvas } from '../../lib/qrPassCard'
import { getSupabase } from '../../lib/supabase'
import {
  fetchPublicAlbum,
  fetchPublicAlbumPhotos,
} from './albumApi'
import {
  buildSinglePhotoDownloadName,
  extractEventMonogram,
  formatRevealCountdown,
  formatRevealCountdownCompact,
  isAlbumRevealed,
  normalizeAlbumSlug,
  stripEventTitlePrefixes,
} from './helpers'
import type { AlbumErrorCode, AlbumPhoto, PublicAlbumInfo } from './types'
import {
  ALBUM_WALL_MAX_PHOTOS,
  ALBUM_WALL_MAX_ZOOM,
  ALBUM_WALL_MIN_ZOOM,
  ALBUM_WALL_ZOOM_STEP,
  POLAROID_SHUFFLE_MIN_PHOTOS,
  POLAROID_SPOTLIGHT_HOLD_MS,
  applyCanvasRubberBand,
  buildAlbumPhotoDeepLinkUrl,
  buildAlbumPublicUrl,
  clampCanvasPan,
  clampCanvasZoom,
  clampPolaroidPosition,
  clearPolaroidArrivalFlags,
  computeAmbientSpotlightCycleMs,
  computeCanvasPanBounds,
  computeCanvasReleaseTarget,
  computeDropSettleRotation,
  computePolaroidBreathingParams,
  computePolaroidShuffleIntervalMs,
  computeZoomedCanvasPan,
  movePolaroidCard,
  pickAmbientSpotlightPhotoId,
  reconcilePolaroidCards,
  shufflePolaroidCards,
  tidyPolaroidCards,
  type CanvasPanBounds,
  type CanvasPanPoint,
  type PolaroidCardState,
} from './wallLayout'
import './albumWall.css'

export interface AlbumWallScreenProps {
  slug: string
}

type WallTheme = 'dark' | 'light'

interface StageBounds {
  stageWidth: number
  stageHeight: number
  visibleLeft: number
  visibleWidth: number
  cardWidth: number
  isDesktop: boolean
}

interface CanvasPanSession {
  pointerId: number
  startClientX: number
  startClientY: number
  startX: number
  startY: number
  lastClientX: number
  lastClientY: number
  lastTime: number
  vx: number
  vy: number
  moved: boolean
}

const POLL_INTERVAL_LIVE_MS = 30_000
const POLL_INTERVAL_FALLBACK_MS = 12_000
const HUD_IDLE_MS = 3_000
const HUD_POKE_THROTTLE_MS = 350
const RESTORE_PILL_IDLE_MS = 2_500
const ARRIVAL_HIGHLIGHT_MS = 1_850
const SHUFFLE_TRANSITION_MS = 1_250
const AMBIENT_SPOTLIGHT_SETTLE_MS = 700
const AMBIENT_SPOTLIGHT_Z_INDEX = 450
const AMBIENT_SPOTLIGHT_SETTLE_Z_INDEX = 440
const DRAG_TAP_THRESHOLD_PX = 6
const PAN_CENTER_EPSILON_PX = 6
const THEME_STORAGE_KEY = 'pintu_album_wall_theme'

function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState<boolean>(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches
  })

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)')
    const onChange = () => setReduced(mq.matches)
    onChange()
    if (typeof mq.addEventListener === 'function') {
      mq.addEventListener('change', onChange)
      return () => mq.removeEventListener('change', onChange)
    }
    mq.addListener(onChange)
    return () => mq.removeListener(onChange)
  }, [])

  return reduced
}

function readSavedWallTheme(): WallTheme {
  if (typeof window === 'undefined') return 'dark'
  try {
    const raw = window.localStorage.getItem(THEME_STORAGE_KEY)
    if (raw === 'light' || raw === 'dark') return raw
  } catch {
    // Abaikan jika localStorage diblokir
  }
  return 'dark'
}

function writeSavedWallTheme(theme: WallTheme): void {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, theme)
  } catch {
    // Abaikan jika localStorage diblokir
  }
}

function safePublicAssetUrl(relativePath: string | null | undefined): string {
  if (!relativePath) return ''
  try {
    return albumStorage.getPublicUrl(relativePath) || ''
  } catch {
    return ''
  }
}

function isSamePublicAlbumInfo(a: PublicAlbumInfo | null, b: PublicAlbumInfo): boolean {
  if (!a) return false
  return (
    a.isRevealed === b.isRevealed &&
    a.totalPhotos === b.totalPhotos &&
    a.participantCount === b.participantCount &&
    a.config.slug === b.config.slug &&
    a.config.eventId === b.config.eventId &&
    a.config.revealMode === b.config.revealMode &&
    a.config.revealAt === b.config.revealAt &&
    a.config.guestCanViewAll === b.config.guestCanViewAll &&
    a.config.coverPath === b.config.coverPath &&
    a.event.name === b.event.name &&
    a.event.coupleNames === b.event.coupleNames
  )
}

function readLiveCanvasTransform(
  el: HTMLElement | null,
  fallbackPos: CanvasPanPoint,
  fallbackZoom: number,
): { x: number; y: number; zoom: number } {
  if (!el || typeof window === 'undefined') {
    return { x: fallbackPos.x, y: fallbackPos.y, zoom: fallbackZoom }
  }
  try {
    const raw = window.getComputedStyle(el).transform
    if (!raw || raw === 'none') return { x: 0, y: 0, zoom: 1 }
    if (typeof DOMMatrixReadOnly !== 'undefined') {
      const m = new DOMMatrixReadOnly(raw)
      if (Number.isFinite(m.m41) && Number.isFinite(m.m42) && Number.isFinite(m.a) && m.a > 0) {
        return { x: m.m41, y: m.m42, zoom: clampCanvasZoom(m.a) }
      }
    }
    const match = raw.match(/matrix\(([^)]+)\)/)
    if (match) {
      const parts = match[1].split(',').map((s) => Number.parseFloat(s.trim()))
      if (
        parts.length >= 6 &&
        Number.isFinite(parts[0]) &&
        parts[0] > 0 &&
        Number.isFinite(parts[4]) &&
        Number.isFinite(parts[5])
      ) {
        return { x: parts[4], y: parts[5], zoom: clampCanvasZoom(parts[0]) }
      }
    }
  } catch {
    // Abaikan bila getComputedStyle tidak tersedia
  }
  return { x: fallbackPos.x, y: fallbackPos.y, zoom: fallbackZoom }
}

function formatCaptureTimestamp(createdAt: string): string {
  const time = formatTime(createdAt)
  const rel = relativeTime(createdAt)
  const parsed = Date.parse(createdAt)
  if (!Number.isNaN(parsed) && Date.now() - parsed < 24 * 60 * 60 * 1000) {
    if (rel && time) return `${rel} · ${time}`
    return rel || time
  }
  const dateShort = formatDateShort(createdAt)
  if (dateShort && time) return `${dateShort} · ${time}`
  return dateShort || time || ''
}

function computeRubberBandCoord(val: number, min: number, max: number): number {
  if (val < min) return min - (min - val) * 0.18
  if (val > max) return max + (val - max) * 0.18
  return val
}

const QrCodeCanvas = memo(function QrCodeCanvas({
  payload,
  modulePx = 8,
  padModules = 2,
  ariaLabel,
  className,
}: {
  payload: string
  modulePx?: number
  padModules?: number
  ariaLabel: string
  className?: string
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || !payload) return
    drawQrToCanvas(canvas, payload, {
      modulePx,
      padModules,
      dark: '#141B17',
      light: '#FFFFFF',
    })
  }, [modulePx, padModules, payload])

  return (
    <canvas
      ref={canvasRef}
      role="img"
      aria-label={ariaLabel}
      className={`block [image-rendering:pixelated] ${className ?? ''}`}
    />
  )
})

export default function AlbumWallScreen({ slug }: AlbumWallScreenProps) {
  const normalizedSlug = useMemo(() => normalizeAlbumSlug(slug), [slug])
  const prefersReducedMotion = usePrefersReducedMotion()

  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<{ code: AlbumErrorCode; message: string } | null>(null)
  const [album, setAlbum] = useState<PublicAlbumInfo | null>(null)
  const albumRef = useRef<PublicAlbumInfo | null>(null)
  const [wallCards, setWallCards] = useState<PolaroidCardState<AlbumPhoto>[]>([])
  const wallCardsRef = useRef<PolaroidCardState<AlbumPhoto>[]>([])
  const [reloadNonce, setReloadNonce] = useState(0)

  const commitWallCards = useCallback(
    (
      nextOrUpdater:
        | PolaroidCardState<AlbumPhoto>[]
        | ((prev: PolaroidCardState<AlbumPhoto>[]) => PolaroidCardState<AlbumPhoto>[]),
    ) => {
      const next =
        typeof nextOrUpdater === 'function' ? nextOrUpdater(wallCardsRef.current) : nextOrUpdater
      if (next === wallCardsRef.current) return
      wallCardsRef.current = next
      setWallCards(next)
    },
    [],
  )

  // Paginasi ringan bila album memiliki >30 foto (DOM tetap maksimal 30 Polaroid)
  const [pageIndex, setPageIndex] = useState(0)
  const [pageHasMore, setPageHasMore] = useState(false)
  const [pageNextCursor, setPageNextCursor] = useState<string | null>(null)
  const [cursorHistory, setCursorHistory] = useState<(string | null)[]>([null])
  const [pageLoading, setPageLoading] = useState(false)
  const [hasNewerUpdates, setHasNewerUpdates] = useState(false)

  // Modal Spotlight Zoom manual + siklus hidup ambien (shuffle & sorot fokus lembut) + kontrol Kiosk HUD
  const [spotlightPhotoId, setSpotlightPhotoId] = useState<string | null>(null)
  const [ambientSpotlightId, setAmbientSpotlightId] = useState<string | null>(null)
  const [settlingSpotlightId, setSettlingSpotlightId] = useState<string | null>(null)
  const [isShuffling, setIsShuffling] = useState(false)
  const [isPageHidden, setIsPageHidden] = useState<boolean>(
    () => typeof document !== 'undefined' && document.visibilityState !== 'visible',
  )
  const [sidebarOpen, setSidebarOpen] = useState(true)
  const [showWishes, setShowWishes] = useState(true)
  const [isUiHidden, setIsUiHidden] = useState(false)
  const [restorePillVisible, setRestorePillVisible] = useState(false)
  const [theme, setTheme] = useState<WallTheme>(() => readSavedWallTheme())
  const [isFullscreen, setIsFullscreen] = useState(false)
  const [hudVisible, setHudVisible] = useState(true)
  const [isCanvasPanned, setIsCanvasPanned] = useState(false)
  const [canvasZoom, setCanvasZoom] = useState(1)
  const [nowMs, setNowMs] = useState(() => Date.now())
  const [realtimeConnected, setRealtimeConnected] = useState(false)

  // Ref DOM, pan & zoom kanvas (nol re-render per frame saat menggeser atau menyeret slider)
  const rootRef = useRef<HTMLDivElement>(null)
  const boardRef = useRef<HTMLElement>(null)
  const canvasLayerRef = useRef<HTMLDivElement>(null)
  const sidebarRef = useRef<HTMLElement>(null)
  const panPosRef = useRef<CanvasPanPoint>({ x: 0, y: 0 })
  const zoomRef = useRef<number>(1)
  const panSessionRef = useRef<CanvasPanSession | null>(null)
  const wheelSettleTimerRef = useRef<number | null>(null)

  const [viewportMetrics, setViewportMetrics] = useState<{
    boardW: number
    boardH: number
    sidebarW: number
  }>(() => ({
    boardW: typeof window !== 'undefined' ? window.innerWidth : 1280,
    boardH: typeof window !== 'undefined' ? window.innerHeight : 720,
    sidebarW: 340,
  }))

  // Langganan langsung ucapan yang disetujui admin (Realtime + Broadcast)
  const activeEventId = album?.config.eventId ?? null
  const { wishes: approvedWishes, refresh: refreshWishes } = useLiveApprovedWishes(
    activeEventId,
    Boolean(activeEventId),
  )
  const refreshWishesRef = useRef(refreshWishes)
  refreshWishesRef.current = refreshWishes

  // Ref penjaga siklus & urutan permintaan agar respons lambat tidak menimpa state terbaru
  const mountedRef = useRef(true)
  const activeSlugRef = useRef(normalizedSlug)
  activeSlugRef.current = normalizedSlug
  const pollSeqRef = useRef(0)
  const pageIndexRef = useRef(0)
  pageIndexRef.current = pageIndex
  const cursorHistoryRef = useRef(cursorHistory)
  cursorHistoryRef.current = cursorHistory
  const hasInitialLoadRef = useRef(false)
  const seenPhotoIdsRef = useRef<Set<string>>(new Set())
  const arrivalNonceRef = useRef(0)
  const arrivalTimersRef = useRef<number[]>([])
  const hudTimerRef = useRef<number | null>(null)
  const hudHoverRef = useRef(false)
  const hudVisibleRef = useRef(true)
  const lastHudPokeRef = useRef(0)
  const isUiHiddenRef = useRef(false)
  isUiHiddenRef.current = isUiHidden
  const spotlightPhotoIdRef = useRef<string | null>(null)
  spotlightPhotoIdRef.current = spotlightPhotoId
  const restorePillTimerRef = useRef<number | null>(null)
  const restorePillHoverRef = useRef(false)
  const restorePillVisibleRef = useRef(false)
  const lastRestorePokeRef = useRef(0)
  const loadedFullIdsRef = useRef<Set<string>>(new Set())
  const latestTotalPhotosRef = useRef(0)
  const realtimeDebounceRef = useRef<number | null>(null)
  const shuffleEpochRef = useRef(0)
  const spotlightCycleRef = useRef(0)
  const lastAmbientSpotlightIdRef = useRef<string | null>(null)
  const ambientSpotlightIdRef = useRef<string | null>(null)
  ambientSpotlightIdRef.current = ambientSpotlightId
  const isShufflingRef = useRef(false)
  isShufflingRef.current = isShuffling
  const activeDragCountRef = useRef(0)
  const shuffleClearTimerRef = useRef<number | null>(null)
  const spotlightSettleTimerRef = useRef<number | null>(null)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      if (hudTimerRef.current !== null) window.clearTimeout(hudTimerRef.current)
      if (restorePillTimerRef.current !== null) window.clearTimeout(restorePillTimerRef.current)
      if (realtimeDebounceRef.current !== null) window.clearTimeout(realtimeDebounceRef.current)
      if (wheelSettleTimerRef.current !== null) window.clearTimeout(wheelSettleTimerRef.current)
      if (shuffleClearTimerRef.current !== null) window.clearTimeout(shuffleClearTimerRef.current)
      if (spotlightSettleTimerRef.current !== null) {
        window.clearTimeout(spotlightSettleTimerRef.current)
      }
      for (const id of arrivalTimersRef.current) window.clearTimeout(id)
      arrivalTimersRef.current = []
    }
  }, [])

  // Jeda animasi latar & timer siklus organik saat tab tidak terlihat
  useEffect(() => {
    if (typeof document === 'undefined') return
    const syncVisibilityAttr = () => {
      const hidden = document.visibilityState !== 'visible'
      if (rootRef.current) {
        rootRef.current.dataset.pageHidden = hidden ? 'true' : 'false'
      }
      setIsPageHidden(hidden)
    }
    syncVisibilityAttr()
    document.addEventListener('visibilitychange', syncVisibilityAttr)
    return () => document.removeEventListener('visibilitychange', syncVisibilityAttr)
  }, [loading, loadError])

  // Ukur papan & lebar sidebar lewat ResizeObserver agar koordinat & skala kartu selalu presisi
  useEffect(() => {
    const boardEl = boardRef.current
    const sidebarEl = sidebarRef.current
    if (!boardEl || typeof ResizeObserver === 'undefined') return

    const syncMetrics = () => {
      const bRect = boardEl.getBoundingClientRect()
      const sWidth = sidebarEl ? sidebarEl.getBoundingClientRect().width : 340
      setViewportMetrics((prev) => {
        const nextW = Math.round(bRect.width) || prev.boardW
        const nextH = Math.round(bRect.height) || prev.boardH
        const nextSidebar = sWidth >= 240 ? Math.round(sWidth) : prev.sidebarW
        if (prev.boardW === nextW && prev.boardH === nextH && prev.sidebarW === nextSidebar) {
          return prev
        }
        return { boardW: nextW, boardH: nextH, sidebarW: nextSidebar }
      })
    }

    syncMetrics()
    const observer = new ResizeObserver(syncMetrics)
    observer.observe(boardEl)
    if (sidebarEl) observer.observe(sidebarEl)
    return () => observer.disconnect()
  }, [loading, loadError])

  const eventTitle = useMemo(() => {
    if (!album) return 'Album Acara'
    return album.event.coupleNames?.trim() || album.event.name.trim() || 'Album Acara'
  }, [album])

  const conciseTitle = useMemo(() => {
    return stripEventTitlePrefixes(eventTitle) || eventTitle
  }, [eventTitle])

  // Selaraskan warna dokumen & judul halaman dengan tema dinding proyektor
  useEffect(() => {
    const htmlEl = document.documentElement
    const bodyEl = document.body
    const themeMeta = document.querySelector('meta[name="theme-color"]')

    const prevHtmlBg = htmlEl.style.backgroundColor
    const prevHtmlScheme = htmlEl.style.colorScheme
    const prevBodyBg = bodyEl.style.backgroundColor
    const prevThemeColor = themeMeta?.getAttribute('content') ?? null
    const prevTitle = document.title

    const bgHex = theme === 'dark' ? '#141B17' : '#FAF7F4'
    htmlEl.style.backgroundColor = bgHex
    htmlEl.style.colorScheme = theme
    bodyEl.style.backgroundColor = bgHex
    if (themeMeta) themeMeta.setAttribute('content', bgHex)

    return () => {
      htmlEl.style.backgroundColor = prevHtmlBg
      htmlEl.style.colorScheme = prevHtmlScheme
      bodyEl.style.backgroundColor = prevBodyBg
      if (themeMeta && prevThemeColor !== null) {
        themeMeta.setAttribute('content', prevThemeColor)
      }
      document.title = prevTitle
    }
  }, [theme])

  useEffect(() => {
    if (!album) return
    document.title = `${conciseTitle} — Layar Album Acara`
  }, [album, conciseTitle])

  // Sinkronkan status Fullscreen browser
  useEffect(() => {
    if (typeof document === 'undefined') return
    const syncFs = () => {
      setIsFullscreen(Boolean(document.fullscreenElement))
    }
    syncFs()
    document.addEventListener('fullscreenchange', syncFs)
    return () => document.removeEventListener('fullscreenchange', syncFs)
  }, [])

  // HUD sudut kanan atas memudar otomatis setelah 3 detik; di-throttle agar pointermove tidak boros CPU
  const pokeHud = useCallback((force = false) => {
    if (isUiHiddenRef.current) return
    if (!force && panSessionRef.current !== null) return
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now()
    if (!force && hudVisibleRef.current && now - lastHudPokeRef.current < HUD_POKE_THROTTLE_MS) {
      return
    }
    lastHudPokeRef.current = now

    if (!hudVisibleRef.current) {
      hudVisibleRef.current = true
      setHudVisible(true)
    }

    if (hudTimerRef.current !== null) window.clearTimeout(hudTimerRef.current)
    hudTimerRef.current = window.setTimeout(() => {
      if (!hudHoverRef.current) {
        hudVisibleRef.current = false
        setHudVisible(false)
      }
    }, HUD_IDLE_MS)
  }, [])

  useEffect(() => {
    pokeHud(true)
    return () => {
      if (hudTimerRef.current !== null) window.clearTimeout(hudTimerRef.current)
    }
  }, [pokeHud])

  // Pil pemulih Mode Bersih di pojok kanan bawah: pudar ke 0 setelah 2500ms tanpa aktivitas penunjuk
  const pokeRestorePill = useCallback((force = false) => {
    if (!isUiHiddenRef.current) return
    if (!force && panSessionRef.current !== null) return
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now()
    if (!force && restorePillVisibleRef.current && now - lastRestorePokeRef.current < HUD_POKE_THROTTLE_MS) {
      return
    }
    lastRestorePokeRef.current = now

    if (!restorePillVisibleRef.current) {
      restorePillVisibleRef.current = true
      setRestorePillVisible(true)
    }

    if (restorePillTimerRef.current !== null) window.clearTimeout(restorePillTimerRef.current)
    restorePillTimerRef.current = window.setTimeout(() => {
      if (!restorePillHoverRef.current && isUiHiddenRef.current) {
        restorePillVisibleRef.current = false
        setRestorePillVisible(false)
      }
    }, RESTORE_PILL_IDLE_MS)
  }, [])

  const setUiHiddenMode = useCallback(
    (nextHidden: boolean) => {
      isUiHiddenRef.current = nextHidden
      setIsUiHidden(nextHidden)

      if (nextHidden) {
        if (hudTimerRef.current !== null) {
          window.clearTimeout(hudTimerRef.current)
          hudTimerRef.current = null
        }
        hudHoverRef.current = false
        // Lepas fokus bila tombol di dalam bilah HUD/zoom yang sedang aktif agar tidak terjebak di elemen inert
        if (typeof document !== 'undefined') {
          const activeEl = document.activeElement as HTMLElement | null
          if (activeEl?.closest('.album-wall-hud, .album-wall-zoom-bar')) {
            activeEl.blur()
          }
        }
        pokeRestorePill(true)
      } else {
        if (restorePillTimerRef.current !== null) {
          window.clearTimeout(restorePillTimerRef.current)
          restorePillTimerRef.current = null
        }
        restorePillHoverRef.current = false
        restorePillVisibleRef.current = false
        setRestorePillVisible(false)
        pokeHud(true)
      }
    },
    [pokeHud, pokeRestorePill],
  )

  // Pintasan papan ketik operator: `B`/`[` untuk Panel Kiri, `H` untuk Mode Bersih, `Escape` untuk memulihkan UI
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return
      const target = e.target as HTMLElement | null
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return
      }
      if (e.key === '[' || e.key === 'b' || e.key === 'B') {
        e.preventDefault()
        setSidebarOpen((v) => !v)
        if (!isUiHiddenRef.current) pokeHud(true)
      } else if (e.key === 'h' || e.key === 'H') {
        if (spotlightPhotoIdRef.current) return
        e.preventDefault()
        setUiHiddenMode(!isUiHiddenRef.current)
      } else if (e.key === 'Escape') {
        if (spotlightPhotoIdRef.current || !isUiHiddenRef.current) return
        e.preventDefault()
        setUiHiddenMode(false)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [pokeHud, setUiHiddenMode])

  const scheduleClearArrivalFlags = useCallback(
    (ids: readonly string[]) => {
      if (ids.length === 0) return
      const timer = window.setTimeout(() => {
        if (!mountedRef.current) return
        commitWallCards((prev) => clearPolaroidArrivalFlags(prev, ids))
      }, ARRIVAL_HIGHLIGHT_MS)
      arrivalTimersRef.current.push(timer)
    },
    [commitWallCards],
  )

  // Muat / segarkan data album & daftar foto (maksimal 30 terbaru) dengan penjaga reqSeq
  const fetchWallSnapshot = useCallback(
    async (opts: { isInitial?: boolean; cursor?: string | null; resetPositions?: boolean }) => {
      if (!normalizedSlug) {
        setLoading(false)
        setLoadError({
          code: 'ALBUM_NOT_FOUND',
          message: 'Alamat tautan album acara tidak ditemukan.',
        })
        return
      }

      const seq = ++pollSeqRef.current
      const targetSlug = normalizedSlug
      const requestedCursor = opts.cursor ?? null

      const [albumRes, photosRes] = await Promise.all([
        fetchPublicAlbum({ slug: targetSlug }),
        fetchPublicAlbumPhotos({
          slug: targetSlug,
          scope: 'all',
          cursor: requestedCursor,
          limit: ALBUM_WALL_MAX_PHOTOS,
        }),
      ])

      if (!mountedRef.current || pollSeqRef.current !== seq || activeSlugRef.current !== targetSlug) {
        return
      }

      if (opts.isInitial) {
        setLoading(false)
      }
      setPageLoading(false)

      if (!albumRes.ok) {
        if (opts.isInitial || !hasInitialLoadRef.current) {
          setLoadError({ code: albumRes.code, message: albumRes.message })
        }
        return
      }

      setLoadError(null)
      if (!isSamePublicAlbumInfo(albumRef.current, albumRes.data)) {
        albumRef.current = albumRes.data
        setAlbum(albumRes.data)
      }

      const isViewingFirstPage = requestedCursor === null
      if (isViewingFirstPage) {
        latestTotalPhotosRef.current = albumRes.data.totalPhotos
      } else if (albumRes.data.totalPhotos > latestTotalPhotosRef.current) {
        setHasNewerUpdates(true)
      }

      const canShowPhotos = albumRes.data.isRevealed && albumRes.data.config.guestCanViewAll
      if (!canShowPhotos) {
        hasInitialLoadRef.current = true
        commitWallCards([])
        setPageHasMore(false)
        setPageNextCursor(null)
        return
      }

      if (!photosRes.ok) {
        return
      }

      const incomingItems = photosRes.data.items.slice(0, ALBUM_WALL_MAX_PHOTOS)
      const wasInitialLoad = !hasInitialLoadRef.current
      const shouldAnimateNew = !wasInitialLoad && isViewingFirstPage && !opts.resetPositions

      setPageHasMore(photosRes.data.hasMore)
      setPageNextCursor(photosRes.data.nextCursor)

      const basePrev = opts.resetPositions ? [] : wallCardsRef.current
      const reconciled = reconcilePolaroidCards(basePrev, incomingItems, {
        maxItems: ALBUM_WALL_MAX_PHOTOS,
        markUnseenAsArrival: shouldAnimateNew,
        seenIds: seenPhotoIdsRef.current,
        nextArrivalNonce: arrivalNonceRef.current,
      })
      arrivalNonceRef.current = reconciled.nextArrivalNonce

      if (wasInitialLoad) {
        hasInitialLoadRef.current = true
        for (const item of incomingItems) seenPhotoIdsRef.current.add(item.id)
      } else if (isViewingFirstPage) {
        for (const item of incomingItems) seenPhotoIdsRef.current.add(item.id)
        if (reconciled.arrivedIds.length > 0) {
          if (pageIndexRef.current === 0) {
            scheduleClearArrivalFlags(reconciled.arrivedIds)
          } else {
            setHasNewerUpdates(true)
          }
        }
      }

      commitWallCards(reconciled.cards)
    },
    [commitWallCards, normalizedSlug, scheduleClearArrivalFlags],
  )

  // Jadwalkan penyegaran realtime dengan debounce tipis agar persetujuan beruntun bergabung mulus
  const scheduleLiveSync = useCallback(
    (delayMs = 70) => {
      if (realtimeDebounceRef.current !== null) {
        window.clearTimeout(realtimeDebounceRef.current)
      }
      realtimeDebounceRef.current = window.setTimeout(() => {
        realtimeDebounceRef.current = null
        if (!mountedRef.current) return
        const activeCursor =
          pageIndexRef.current === 0 ? null : cursorHistoryRef.current[pageIndexRef.current] ?? null
        void fetchWallSnapshot({ cursor: activeCursor })
      }, delayMs)
    },
    [fetchWallSnapshot],
  )

  // Helper penulisan transform pan + zoom kanvas langsung di DOM (0 React re-render per frame)
  const applyCanvasTransform = useCallback(
    (point: CanvasPanPoint, nextZoom = zoomRef.current, instant = false) => {
      const clampedZoom = clampCanvasZoom(nextZoom)
      panPosRef.current = point
      zoomRef.current = clampedZoom
      const canvasEl = canvasLayerRef.current
      if (canvasEl) {
        if (instant) {
          canvasEl.dataset.panning = 'true'
        } else if (panSessionRef.current === null) {
          canvasEl.dataset.panning = 'false'
        }
        canvasEl.style.transform = `translate3d(${point.x}px, ${point.y}px, 0) scale(${clampedZoom})`
      }
      const panned =
        Math.hypot(point.x, point.y) > PAN_CENTER_EPSILON_PX || Math.abs(clampedZoom - 1) > 0.01
      setIsCanvasPanned((prev) => (prev === panned ? prev : panned))
      setCanvasZoom((prev) => (Math.abs(prev - clampedZoom) < 0.001 ? prev : clampedZoom))
    },
    [],
  )

  const resetCanvasPan = useCallback(
    (instant = false) => {
      panSessionRef.current = null
      if (boardRef.current) boardRef.current.dataset.panning = 'false'
      applyCanvasTransform({ x: 0, y: 0 }, 1, instant)
      if (instant && canvasLayerRef.current) {
        canvasLayerRef.current.dataset.panning = 'false'
      }
    },
    [applyCanvasTransform],
  )

  // Reset state & muat awal setiap kali slug atau reloadNonce berubah
  useEffect(() => {
    pollSeqRef.current += 1
    hasInitialLoadRef.current = false
    seenPhotoIdsRef.current = new Set()
    arrivalNonceRef.current = 0
    latestTotalPhotosRef.current = 0
    albumRef.current = null
    setLoading(true)
    setLoadError(null)
    setAlbum(null)
    commitWallCards([])
    setSpotlightPhotoId(null)
    shuffleEpochRef.current = 0
    spotlightCycleRef.current = 0
    lastAmbientSpotlightIdRef.current = null
    ambientSpotlightIdRef.current = null
    setAmbientSpotlightId(null)
    setSettlingSpotlightId(null)
    isShufflingRef.current = false
    setIsShuffling(false)
    setPageIndex(0)
    setPageHasMore(false)
    setPageNextCursor(null)
    setCursorHistory([null])
    setHasNewerUpdates(false)
    resetCanvasPan(true)

    void fetchWallSnapshot({ isInitial: true, cursor: null, resetPositions: true })
  }, [commitWallCards, fetchWallSnapshot, normalizedSlug, reloadNonce, resetCanvasPan])

  // Langganan Supabase Realtime (`album_photos` INSERT/UPDATE/DELETE + Broadcast + reconnect resync)
  useEffect(() => {
    if (!activeEventId) {
      setRealtimeConnected(false)
      return
    }
    const supabase = getSupabase()
    let sawDisconnect = false

    const handleRemovedPhoto = (photoId: string) => {
      if (!photoId) return
      seenPhotoIdsRef.current.delete(photoId)
      commitWallCards((prev) => {
        const next = prev.filter((card) => card.photo.id !== photoId)
        return next.length === prev.length ? prev : next
      })
    }

    const dbChannel = supabase
      .channel(`album-wall-db:${activeEventId}`)
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'album_photos',
          filter: `event_id=eq.${activeEventId}`,
        },
        (payload) => {
          if (!mountedRef.current) return
          const row = payload.new as Record<string, unknown> | undefined
          if (!row) return
          if (row.moderation_status === 'approved' && row.is_hidden !== true) {
            scheduleLiveSync(60)
          }
        },
      )
      .on(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'album_photos',
          filter: `event_id=eq.${activeEventId}`,
        },
        (payload) => {
          if (!mountedRef.current) return
          const row = payload.new as Record<string, unknown> | undefined
          if (!row) return
          const id = typeof row.id === 'string' ? row.id : ''
          const approvedVisible = row.moderation_status === 'approved' && row.is_hidden !== true
          if (approvedVisible) {
            scheduleLiveSync(60)
          } else {
            handleRemovedPhoto(id)
            scheduleLiveSync(140)
          }
        },
      )
      .on(
        'postgres_changes',
        {
          event: 'DELETE',
          schema: 'public',
          table: 'album_photos',
          filter: `event_id=eq.${activeEventId}`,
        },
        (payload) => {
          if (!mountedRef.current) return
          const oldRow = payload.old as Record<string, unknown> | undefined
          const id = typeof oldRow?.id === 'string' ? oldRow.id : ''
          handleRemovedPhoto(id)
          scheduleLiveSync(140)
        },
      )
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'album_participants',
          filter: `event_id=eq.${activeEventId}`,
        },
        () => {
          if (!mountedRef.current) return
          scheduleLiveSync(220)
        },
      )
      .subscribe((status) => {
        if (!mountedRef.current) return
        if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
          sawDisconnect = true
          setRealtimeConnected(false)
        } else if (status === 'SUBSCRIBED') {
          setRealtimeConnected(true)
          if (sawDisconnect) {
            sawDisconnect = false
            scheduleLiveSync(120)
          }
        }
      })

    // Saluran Broadcast sub-detik: gunakan hanya sebagai pemicu sinkronisasi Postgres
    // agar sinyal tak terautentikasi tidak dapat menghapus foto sah di layar proyektor.
    const broadcastChannel = supabase
      .channel(`album-photos-live:${activeEventId}`)
      .on('broadcast', { event: 'album_photo_changed' }, () => {
        if (!mountedRef.current) return
        scheduleLiveSync(80)
      })
      .subscribe()

    const onOnline = () => {
      scheduleLiveSync(150)
      void refreshWishesRef.current()
    }
    window.addEventListener('online', onOnline)

    return () => {
      setRealtimeConnected(false)
      window.removeEventListener('online', onOnline)
      void supabase.removeChannel(dbChannel)
      void supabase.removeChannel(broadcastChannel)
    }
  }, [activeEventId, commitWallCards, scheduleLiveSync])

  // Cadangan polling adaptif (30d saat Realtime aktif, 12d saat terputus) khusus ketika tab terlihat
  useEffect(() => {
    if (!normalizedSlug || typeof document === 'undefined') return

    const pollMs = realtimeConnected ? POLL_INTERVAL_LIVE_MS : POLL_INTERVAL_FALLBACK_MS
    let intervalId: number | null = null

    const runPoll = () => {
      if (document.visibilityState !== 'visible') return
      const activeCursor =
        pageIndexRef.current === 0 ? null : cursorHistoryRef.current[pageIndexRef.current] ?? null
      void fetchWallSnapshot({ cursor: activeCursor })
      void refreshWishesRef.current()
    }

    const startPolling = () => {
      if (intervalId !== null) return
      intervalId = window.setInterval(runPoll, pollMs)
    }

    const stopPolling = () => {
      if (intervalId !== null) {
        window.clearInterval(intervalId)
        intervalId = null
      }
    }

    if (document.visibilityState === 'visible') {
      startPolling()
    }

    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        runPoll()
        startPolling()
      } else {
        stopPolling()
      }
    }

    document.addEventListener('visibilitychange', onVisibilityChange)
    return () => {
      stopPolling()
      document.removeEventListener('visibilitychange', onVisibilityChange)
    }
  }, [fetchWallSnapshot, normalizedSlug, realtimeConnected])

  // Detak hitung mundur untuk album terjadwal & buka otomatis saat waktu reveal tercapai
  const revealMode = album?.config.revealMode ?? null
  const revealAt = album?.config.revealAt ?? null
  const serverRevealed = album?.isRevealed ?? false
  const revealTargetMs = revealMode === 'scheduled' && revealAt ? Date.parse(revealAt) : Number.NaN
  const countdownPending = !serverRevealed && !Number.isNaN(revealTargetMs) && nowMs < revealTargetMs
  const isNearReveal = countdownPending && revealTargetMs - nowMs < 120_000

  useEffect(() => {
    if (!countdownPending) return
    const stepMs = isNearReveal ? 1_000 : 15_000
    const id = window.setInterval(() => {
      setNowMs(Date.now())
    }, stepMs)
    return () => window.clearInterval(id)
  }, [countdownPending, isNearReveal])

  const revealUnlockTriggeredRef = useRef<string>('')
  useEffect(() => {
    if (!album || serverRevealed || revealMode !== 'scheduled' || !revealAt) return
    if (Number.isNaN(revealTargetMs) || nowMs < revealTargetMs) return
    const key = `${album.config.slug}:${revealAt}`
    if (revealUnlockTriggeredRef.current === key) return
    revealUnlockTriggeredRef.current = key
    void fetchWallSnapshot({ cursor: null, resetPositions: false })
  }, [album, fetchWallSnapshot, nowMs, revealAt, revealMode, revealTargetMs, serverRevealed])

  const effectiveRevealed = useMemo(() => {
    if (!album) return false
    return album.isRevealed || isAlbumRevealed(album.config, nowMs)
  }, [album, nowMs])

  const canDisplayBoard = Boolean(effectiveRevealed && album?.config.guestCanViewAll)

  // Pastikan modal Spotlight tetap menunjuk foto valid apabila daftar berubah
  const spotlightIndex = useMemo(() => {
    if (!spotlightPhotoId) return -1
    return wallCards.findIndex((c) => c.photo.id === spotlightPhotoId)
  }, [spotlightPhotoId, wallCards])

  useEffect(() => {
    if (spotlightPhotoId && spotlightIndex === -1) {
      setSpotlightPhotoId(null)
    }
  }, [spotlightPhotoId, spotlightIndex])

  const handleOpenPolaroid = useCallback((photoId: string) => {
    setSpotlightPhotoId(photoId)
  }, [])

  const clearAmbientSpotlight = useCallback((immediate: boolean) => {
    const prevId = ambientSpotlightIdRef.current
    ambientSpotlightIdRef.current = null
    setAmbientSpotlightId(null)
    if (spotlightSettleTimerRef.current !== null) {
      window.clearTimeout(spotlightSettleTimerRef.current)
      spotlightSettleTimerRef.current = null
    }
    if (immediate || !prevId) {
      setSettlingSpotlightId(null)
      return
    }
    setSettlingSpotlightId(prevId)
    spotlightSettleTimerRef.current = window.setTimeout(() => {
      spotlightSettleTimerRef.current = null
      if (mountedRef.current) setSettlingSpotlightId(null)
    }, AMBIENT_SPOTLIGHT_SETTLE_MS)
  }, [])

  const resetOrganicMotionState = useCallback(() => {
    shuffleEpochRef.current = 0
    spotlightCycleRef.current = 0
    lastAmbientSpotlightIdRef.current = null
    if (shuffleClearTimerRef.current !== null) {
      window.clearTimeout(shuffleClearTimerRef.current)
      shuffleClearTimerRef.current = null
    }
    isShufflingRef.current = false
    setIsShuffling(false)
    clearAmbientSpotlight(true)
  }, [clearAmbientSpotlight])

  const handlePolaroidDragChange = useCallback(
    (active: boolean) => {
      if (active) {
        activeDragCountRef.current += 1
        clearAmbientSpotlight(true)
      } else {
        activeDragCountRef.current = Math.max(0, activeDragCountRef.current - 1)
      }
    },
    [clearAmbientSpotlight],
  )

  const handleMoveCommit = useCallback(
    (photoId: string, next: { xPct: number; yPct: number; rotationDeg: number }) => {
      commitWallCards((prev) => movePolaroidCard(prev, photoId, next))
    },
    [commitWallCards],
  )

  const handleTidyBoard = useCallback(() => {
    resetCanvasPan(false)
    resetOrganicMotionState()
    commitWallCards((prev) => tidyPolaroidCards(prev))
    pokeHud(true)
  }, [commitWallCards, pokeHud, resetCanvasPan, resetOrganicMotionState])

  const handleStepSpotlight = useCallback(
    (delta: -1 | 1) => {
      if (spotlightIndex < 0) return
      const nextIdx = spotlightIndex + delta
      if (nextIdx < 0 || nextIdx >= wallCards.length) return
      setSpotlightPhotoId(wallCards[nextIdx].photo.id)
    },
    [spotlightIndex, wallCards],
  )

  const handleCloseSpotlight = useCallback(() => {
    setSpotlightPhotoId(null)
  }, [])

  const handleToggleTheme = () => {
    setTheme((prev) => {
      const next: WallTheme = prev === 'dark' ? 'light' : 'dark'
      writeSavedWallTheme(next)
      return next
    })
  }

  const handleToggleFullscreen = async () => {
    if (typeof document === 'undefined') return
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen()
      } else if (document.documentElement.requestFullscreen) {
        await document.documentElement.requestFullscreen()
      }
    } catch {
      // Abaikan bila mode layar penuh dibatasi kiosk browser
    }
  }

  const handleNextBatch = () => {
    if (!pageHasMore || !pageNextCursor || pageLoading) return
    const nextIdx = pageIndex + 1
    setPageLoading(true)
    setPageIndex(nextIdx)
    setCursorHistory((prev) => {
      const copy = prev.slice(0, nextIdx)
      copy[nextIdx] = pageNextCursor
      return copy
    })
    resetCanvasPan(false)
    resetOrganicMotionState()
    void fetchWallSnapshot({ cursor: pageNextCursor, resetPositions: true })
  }

  const handlePrevBatch = () => {
    if (pageIndex <= 0 || pageLoading) return
    const prevIdx = pageIndex - 1
    const targetCursor = cursorHistory[prevIdx] ?? null
    setPageLoading(true)
    setPageIndex(prevIdx)
    if (prevIdx === 0) setHasNewerUpdates(false)
    resetCanvasPan(false)
    resetOrganicMotionState()
    void fetchWallSnapshot({ cursor: targetCursor, resetPositions: true })
  }

  const handleJumpLatestBatch = () => {
    if (pageLoading) return
    setPageLoading(true)
    setPageIndex(0)
    setCursorHistory([null])
    setHasNewerUpdates(false)
    resetCanvasPan(false)
    resetOrganicMotionState()
    void fetchWallSnapshot({ cursor: null, resetPositions: true })
  }

  const origin = typeof window !== 'undefined' ? window.location.origin : ''
  const resolvedSlug = album?.config.slug ?? normalizedSlug
  const publicAlbumUrl = useMemo(
    () => buildAlbumPublicUrl(resolvedSlug, origin),
    [origin, resolvedSlug],
  )
  const coverUrl = useMemo(
    () => safePublicAssetUrl(album?.config.coverPath),
    [album?.config.coverPath],
  )
  const monogram = useMemo(() => extractEventMonogram(eventTitle), [eventTitle])

  const boardDensity: 'sparse' | 'medium' | 'full' =
    wallCards.length <= 6 ? 'sparse' : wallCards.length <= 15 ? 'medium' : 'full'

  // Hitung dimensi efektif area Polaroid yang terlihat (100% penuh saat Panel Kiri ditutup)
  const stageBounds = useMemo<StageBounds>(() => {
    const isDesktop = viewportMetrics.boardW >= 900
    const visibleLeft = isDesktop && sidebarOpen ? viewportMetrics.sidebarW : 0
    const visibleWidth = Math.max(320, viewportMetrics.boardW - visibleLeft)
    const stageHeight = Math.max(320, viewportMetrics.boardH)
    const factorW = boardDensity === 'sparse' ? 0.255 : boardDensity === 'medium' ? 0.21 : 0.175
    const factorH = boardDensity === 'sparse' ? 0.295 : boardDensity === 'medium' ? 0.245 : 0.205
    const rawCardW = Math.min(visibleWidth * factorW, stageHeight * factorH)
    const cardWidth = Math.round(Math.max(132, Math.min(340, rawCardW)))

    return {
      stageWidth: viewportMetrics.boardW,
      stageHeight,
      visibleLeft,
      visibleWidth,
      cardWidth,
      isDesktop,
    }
  }, [boardDensity, sidebarOpen, viewportMetrics])

  const panBounds = useMemo<CanvasPanBounds>(
    () => computeCanvasPanBounds(stageBounds.visibleWidth, stageBounds.stageHeight, canvasZoom),
    [canvasZoom, stageBounds.stageHeight, stageBounds.visibleWidth],
  )

  const canPanCanvas = stageBounds.isDesktop && canDisplayBoard && wallCards.length > 0
  const hasActiveArrival = useMemo(
    () => wallCards.some((card) => card.isNewArrival),
    [wallCards],
  )
  const organicMotionPaused =
    prefersReducedMotion ||
    !canDisplayBoard ||
    !stageBounds.isDesktop ||
    Boolean(spotlightPhotoId) ||
    hasActiveArrival ||
    isPageHidden

  // Bersihkan sorot fokus ambien bila foto tersebut dihapus dari daftar aktif
  useEffect(() => {
    if (ambientSpotlightId && !wallCards.some((c) => c.photo.id === ambientSpotlightId)) {
      clearAmbientSpotlight(true)
    }
  }, [ambientSpotlightId, clearAmbientSpotlight, wallCards])

  // Siklus kocok posisi tenang deterministik setiap ~18–22 detik (aktif saat >= 4 foto)
  const wallCardCount = wallCards.length
  const canShuffleWall = !organicMotionPaused && wallCardCount >= POLAROID_SHUFFLE_MIN_PHOTOS

  useEffect(() => {
    if (!canShuffleWall) return
    let timerId: number | null = null
    let cancelled = false

    const scheduleShuffle = (delayOverrideMs?: number) => {
      if (cancelled) return
      const delay =
        delayOverrideMs ??
        computePolaroidShuffleIntervalMs(resolvedSlug, shuffleEpochRef.current)
      timerId = window.setTimeout(() => {
        if (cancelled || !mountedRef.current) return
        if (
          activeDragCountRef.current > 0 ||
          panSessionRef.current !== null ||
          ambientSpotlightIdRef.current !== null
        ) {
          scheduleShuffle(2_400)
          return
        }

        const nextEpoch = shuffleEpochRef.current + 1
        shuffleEpochRef.current = nextEpoch

        const currentCards = wallCardsRef.current
        const shuffled = shufflePolaroidCards(currentCards, nextEpoch, resolvedSlug)
        if (shuffled !== currentCards) {
          isShufflingRef.current = true
          setIsShuffling(true)
          commitWallCards(shuffled)
          if (shuffleClearTimerRef.current !== null) {
            window.clearTimeout(shuffleClearTimerRef.current)
          }
          shuffleClearTimerRef.current = window.setTimeout(() => {
            shuffleClearTimerRef.current = null
            isShufflingRef.current = false
            if (mountedRef.current) setIsShuffling(false)
          }, SHUFFLE_TRANSITION_MS)
        }

        scheduleShuffle()
      }, delay)
    }

    scheduleShuffle()

    return () => {
      cancelled = true
      if (timerId !== null) window.clearTimeout(timerId)
    }
  }, [canShuffleWall, commitWallCards, resolvedSlug])

  // Siklus sorotan zoom fokus lembut setiap ~9–11 detik (tahan ~5 detik lalu kembali halus)
  const canAmbientSpotlight = !organicMotionPaused && wallCardCount >= 1

  useEffect(() => {
    if (!canAmbientSpotlight) {
      clearAmbientSpotlight(true)
      return
    }

    let startTimerId: number | null = null
    let releaseTimerId: number | null = null
    let cancelled = false

    const scheduleNextSpotlight = (initialDelayMs?: number) => {
      if (cancelled) return
      const cycleIndex = spotlightCycleRef.current
      const totalCycleMs = computeAmbientSpotlightCycleMs(resolvedSlug, cycleIndex)
      const restDelayMs =
        initialDelayMs ?? Math.max(3_500, totalCycleMs - POLAROID_SPOTLIGHT_HOLD_MS)

      startTimerId = window.setTimeout(() => {
        if (cancelled || !mountedRef.current) return
        if (
          activeDragCountRef.current > 0 ||
          panSessionRef.current !== null ||
          isShufflingRef.current
        ) {
          scheduleNextSpotlight(1_800)
          return
        }

        const pickedId = pickAmbientSpotlightPhotoId(
          wallCardsRef.current,
          cycleIndex,
          lastAmbientSpotlightIdRef.current,
          resolvedSlug,
        )
        spotlightCycleRef.current = cycleIndex + 1

        if (!pickedId) {
          scheduleNextSpotlight()
          return
        }

        lastAmbientSpotlightIdRef.current = pickedId
        ambientSpotlightIdRef.current = pickedId
        setAmbientSpotlightId(pickedId)
        setSettlingSpotlightId(null)

        releaseTimerId = window.setTimeout(() => {
          if (cancelled || !mountedRef.current) return
          clearAmbientSpotlight(false)
          scheduleNextSpotlight()
        }, POLAROID_SPOTLIGHT_HOLD_MS)
      }, restDelayMs)
    }

    scheduleNextSpotlight(4_200)

    return () => {
      cancelled = true
      if (startTimerId !== null) window.clearTimeout(startTimerId)
      if (releaseTimerId !== null) window.clearTimeout(releaseTimerId)
    }
  }, [canAmbientSpotlight, clearAmbientSpotlight, resolvedSlug])

  const setZoomSmooth = useCallback(
    (
      nextZoomRaw: number,
      opts?: { instant?: boolean; focalOffset?: CanvasPanPoint },
    ) => {
      const targetZoom = clampCanvasZoom(nextZoomRaw)
      const prevZoom = zoomRef.current
      const nextBounds = computeCanvasPanBounds(
        stageBounds.visibleWidth,
        stageBounds.stageHeight,
        targetZoom,
      )
      const nextPan = computeZoomedCanvasPan(
        panPosRef.current,
        prevZoom,
        targetZoom,
        nextBounds,
        opts?.focalOffset ?? { x: 0, y: 0 },
      )
      applyCanvasTransform(nextPan, targetZoom, Boolean(opts?.instant))
    },
    [applyCanvasTransform, stageBounds.stageHeight, stageBounds.visibleWidth],
  )

  // Pintasan papan ketik zoom (`+`/`=`, `-`, `0`) saat papan aktif & modal foto tertutup
  useEffect(() => {
    if (!canPanCanvas || spotlightPhotoId) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return
      const target = e.target as HTMLElement | null
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return
      }
      if (e.key === '+' || e.key === '=') {
        e.preventDefault()
        setZoomSmooth(zoomRef.current + ALBUM_WALL_ZOOM_STEP)
        pokeHud(true)
      } else if (e.key === '-' || e.key === '_') {
        e.preventDefault()
        setZoomSmooth(zoomRef.current - ALBUM_WALL_ZOOM_STEP)
        pokeHud(true)
      } else if (e.key === '0') {
        e.preventDefault()
        resetCanvasPan(false)
        pokeHud(true)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [canPanCanvas, pokeHud, resetCanvasPan, setZoomSmooth, spotlightPhotoId])

  // Jaga posisi pan selalu berada dalam batas aman saat resolusi layar berubah
  useEffect(() => {
    if (!canPanCanvas) {
      if (
        panPosRef.current.x !== 0 ||
        panPosRef.current.y !== 0 ||
        Math.abs(zoomRef.current - 1) > 0.001
      ) {
        resetCanvasPan(true)
      }
      return
    }
    const clamped = clampCanvasPan(panPosRef.current.x, panPosRef.current.y, panBounds)
    if (clamped.x !== panPosRef.current.x || clamped.y !== panPosRef.current.y) {
      applyCanvasTransform(clamped, zoomRef.current, false)
    }
  }, [applyCanvasTransform, canPanCanvas, panBounds, resetCanvasPan])

  // ==================== GESTUR GENGGAM & GESER KANVAS (1:1 INTERRUPTIBLE) ====================
  const handleBoardPointerDown = useCallback(
    (e: ReactPointerEvent<HTMLElement>) => {
      if (!canPanCanvas || spotlightPhotoId) return
      if (e.pointerType === 'mouse' && e.button !== 0) return
      if (panSessionRef.current !== null) return

      const target = e.target as HTMLElement | null
      if (
        target?.closest(
          'button, a, input, [role="button"], .album-wall-hud, .album-wall-zoom-bar, .album-wall-restore-pill',
        )
      ) {
        return
      }

      const canvasEl = canvasLayerRef.current
      const boardEl = boardRef.current
      if (!canvasEl || !boardEl) return

      // Tangkap posisi & skala aktual yang sedang meluncur agar interupsi tidak melompat
      const live = readLiveCanvasTransform(canvasEl, panPosRef.current, zoomRef.current)
      panPosRef.current = { x: live.x, y: live.y }
      zoomRef.current = live.zoom

      if (wheelSettleTimerRef.current !== null) {
        window.clearTimeout(wheelSettleTimerRef.current)
        wheelSettleTimerRef.current = null
      }

      canvasEl.dataset.panning = 'true'
      boardEl.dataset.panning = 'true'
      canvasEl.style.transform = `translate3d(${live.x}px, ${live.y}px, 0) scale(${live.zoom})`

      try {
        boardEl.setPointerCapture(e.pointerId)
      } catch {
        // Abaikan bila pointer capture tidak tersedia
      }

      const now = typeof performance !== 'undefined' ? performance.now() : Date.now()
      panSessionRef.current = {
        pointerId: e.pointerId,
        startClientX: e.clientX,
        startClientY: e.clientY,
        startX: live.x,
        startY: live.y,
        lastClientX: e.clientX,
        lastClientY: e.clientY,
        lastTime: now,
        vx: 0,
        vy: 0,
        moved: false,
      }
    },
    [canPanCanvas, spotlightPhotoId],
  )

  const handleBoardPointerMove = useCallback(
    (e: ReactPointerEvent<HTMLElement>) => {
      const session = panSessionRef.current
      if (!session || session.pointerId !== e.pointerId) return

      const dx = e.clientX - session.startClientX
      const dy = e.clientY - session.startClientY
      if (!session.moved && Math.hypot(dx, dy) >= 3) {
        session.moved = true
      }

      const now = typeof performance !== 'undefined' ? performance.now() : Date.now()
      const dt = now - session.lastTime
      if (dt > 0) {
        const instVx = (e.clientX - session.lastClientX) / dt
        const instVy = (e.clientY - session.lastClientY) / dt
        session.vx = session.vx * 0.45 + instVx * 0.55
        session.vy = session.vy * 0.45 + instVy * 0.55
        session.lastClientX = e.clientX
        session.lastClientY = e.clientY
        session.lastTime = now
      }

      const next = applyCanvasRubberBand(session.startX + dx, session.startY + dy, panBounds)
      panPosRef.current = next
      if (canvasLayerRef.current) {
        canvasLayerRef.current.style.transform = `translate3d(${next.x}px, ${next.y}px, 0) scale(${zoomRef.current})`
      }
    },
    [panBounds],
  )

  const finishBoardPan = useCallback(
    (e: ReactPointerEvent<HTMLElement>, cancelled: boolean) => {
      const session = panSessionRef.current
      if (!session || session.pointerId !== e.pointerId) return
      panSessionRef.current = null

      const boardEl = boardRef.current
      const canvasEl = canvasLayerRef.current
      try {
        if (boardEl?.hasPointerCapture(e.pointerId)) {
          boardEl.releasePointerCapture(e.pointerId)
        }
      } catch {
        // Abaikan
      }

      if (boardEl) boardEl.dataset.panning = 'false'
      if (canvasEl) canvasEl.dataset.panning = 'false'

      const now = typeof performance !== 'undefined' ? performance.now() : Date.now()
      const idleSinceLastMove = now - session.lastTime > 90
      const velocity =
        cancelled || !session.moved || idleSinceLastMove
          ? { vx: 0, vy: 0 }
          : { vx: session.vx, vy: session.vy }

      const target = computeCanvasReleaseTarget(
        panPosRef.current,
        velocity,
        panBounds,
        prefersReducedMotion,
      )
      applyCanvasTransform(target, zoomRef.current, false)
    },
    [applyCanvasTransform, panBounds, prefersReducedMotion],
  )

  const handleBoardWheel = useCallback(
    (e: ReactWheelEvent<HTMLElement>) => {
      if (!canPanCanvas || spotlightPhotoId) return
      const canvasEl = canvasLayerRef.current
      const boardEl = boardRef.current
      if (!canvasEl || !boardEl) return

      const live = readLiveCanvasTransform(canvasEl, panPosRef.current, zoomRef.current)
      panPosRef.current = { x: live.x, y: live.y }
      zoomRef.current = live.zoom

      if (e.ctrlKey || e.metaKey) {
        // Cubit trackpad / Ctrl+Scroll -> zoom halus berpusat pada posisi kursor
        e.preventDefault()
        const rect = boardEl.getBoundingClientRect()
        const focalOffset = {
          x: e.clientX - (rect.left + rect.width / 2),
          y: e.clientY - (rect.top + rect.height / 2),
        }
        const zoomFactor = Math.exp(-e.deltaY * 0.0035)
        setZoomSmooth(live.zoom * zoomFactor, { instant: true, focalOffset })
      } else {
        const next = clampCanvasPan(live.x - e.deltaX, live.y - e.deltaY, panBounds)
        applyCanvasTransform(next, live.zoom, true)
      }

      if (wheelSettleTimerRef.current !== null) {
        window.clearTimeout(wheelSettleTimerRef.current)
      }
      wheelSettleTimerRef.current = window.setTimeout(() => {
        wheelSettleTimerRef.current = null
        if (canvasLayerRef.current && panSessionRef.current === null) {
          canvasLayerRef.current.dataset.panning = 'false'
        }
      }, 140)
    },
    [applyCanvasTransform, canPanCanvas, panBounds, setZoomSmooth, spotlightPhotoId],
  )

  const handleBoardDoubleClick = useCallback(
    (e: MouseEvent<HTMLElement>) => {
      if (!canPanCanvas || spotlightPhotoId) return
      const target = e.target as HTMLElement | null
      if (
        target?.closest(
          'button, a, input, [role="button"], .album-wall-hud, .album-wall-zoom-bar, .album-wall-restore-pill',
        )
      ) {
        return
      }
      if (
        Math.hypot(panPosRef.current.x, panPosRef.current.y) > PAN_CENTER_EPSILON_PX ||
        Math.abs(zoomRef.current - 1) > 0.01
      ) {
        resetCanvasPan(false)
        pokeHud(true)
      }
    },
    [canPanCanvas, pokeHud, resetCanvasPan, spotlightPhotoId],
  )

  // =========================================================================
  //  1. STATUS MEMUAT AWAL
  // =========================================================================
  if (loading) {
    return (
      <div
        data-wall-theme={theme}
        className="album-wall-root flex h-dvh w-screen items-center justify-center overflow-hidden p-6"
      >
        <div
          className="flex flex-col items-center gap-3 text-center"
          role="status"
          aria-label="Memuat layar dinding Polaroid Album Acara"
          aria-busy="true"
        >
          <Loader2
            size={28}
            className="animate-spin text-[color:var(--wall-accent)]"
            aria-hidden
          />
          <p className="font-display text-xl italic text-[color:var(--wall-ink-soft)]">
            Menyiapkan dinding Polaroid…
          </p>
        </div>
      </div>
    )
  }

  // =========================================================================
  //  2. STATUS GALAT / ALBUM TIDAK DITEMUKAN / NONAKTIF
  // =========================================================================
  if (loadError || !album) {
    const code = loadError?.code ?? 'ALBUM_NOT_FOUND'
    const isNetwork = code === 'NETWORK_ERROR'
    const isInactive = code === 'ALBUM_INACTIVE'

    const title = isNetwork
      ? 'Koneksi terganggu'
      : isInactive
        ? 'Album belum aktif'
        : 'Album tidak ditemukan'

    const description = isNetwork
      ? 'Sambungan internet layar sedang tidak stabil. Periksa jaringan lalu muat ulang.'
      : isInactive
        ? 'Penyelenggara belum mengaktifkan album acara ini atau sesi telah ditutup.'
        : 'Tautan layar album tidak dikenali. Periksa kembali alamat tautan dari Panel Admin.'

    return (
      <div
        data-wall-theme={theme}
        className="album-wall-root flex h-dvh w-screen items-center justify-center overflow-hidden p-6"
      >
        <main className="album-wall-initial-in w-full max-w-md rounded-2xl border border-[color:var(--wall-hairline)] bg-[color:var(--wall-surface)] p-8 text-center">
          <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-full border border-[color:var(--wall-hairline)] bg-[color:var(--wall-accent-soft)] text-[color:var(--wall-accent)]">
            {isNetwork ? (
              <WifiOff size={20} aria-hidden />
            ) : isInactive ? (
              <Clock size={20} aria-hidden />
            ) : (
              <Film size={20} aria-hidden />
            )}
          </span>
          <h1 className="mt-4 font-display text-2xl font-normal text-[color:var(--wall-ink)]">
            {title}
          </h1>
          <p className="mt-2.5 text-sm leading-relaxed text-[color:var(--wall-ink-muted)]">
            {description}
          </p>
          {(isNetwork || isInactive) && (
            <button
              type="button"
              onClick={() => setReloadNonce((n) => n + 1)}
              className="album-wall-press mt-6 inline-flex min-h-[44px] items-center justify-center gap-2 rounded-full bg-[color:var(--wall-accent)] px-6 text-sm font-semibold text-[color:var(--wall-accent-ink)]"
            >
              <RefreshCw size={15} aria-hidden />
              Muat Ulang
            </button>
          )}
        </main>
      </div>
    )
  }

  // Metrik sel ke-3 di sidebar (Terbuka / Sisa waktu / Privat)
  const statusMetric = (() => {
    if (!effectiveRevealed && album.config.revealMode === 'scheduled') {
      return {
        value: formatRevealCountdownCompact(album.config.revealAt, nowMs),
        label: 'Sisa waktu',
      }
    }
    if (!album.config.guestCanViewAll) {
      return { value: 'Privat', label: 'Status' }
    }
    return { value: 'Terbuka', label: 'Status' }
  })()

  const activeSpotlightCard = spotlightIndex >= 0 ? wallCards[spotlightIndex] : null
  const showPagination =
    canDisplayBoard && (pageIndex > 0 || pageHasMore || album.totalPhotos > ALBUM_WALL_MAX_PHOTOS)
  const batchStart = pageIndex * ALBUM_WALL_MAX_PHOTOS + 1
  const batchEnd = batchStart + Math.max(0, wallCards.length - 1)
  const centerOffsetPx =
    stageBounds.isDesktop && sidebarOpen ? Math.round(viewportMetrics.sidebarW / 2) : 0

  return (
    <div
      ref={rootRef}
      data-wall-theme={theme}
      data-spotlight-open={activeSpotlightCard ? 'true' : 'false'}
      data-page-hidden="false"
      onPointerMove={() => {
        if (isUiHiddenRef.current) {
          pokeRestorePill(false)
        } else {
          pokeHud(false)
        }
      }}
      onPointerDown={() => {
        if (isUiHiddenRef.current) {
          pokeRestorePill(true)
        } else {
          pokeHud(false)
        }
      }}
      className="album-wall-root relative flex h-dvh w-screen flex-col overflow-y-auto overflow-x-hidden select-none min-[900px]:overflow-hidden"
    >
      {/* ==================== SIDEBAR EDITORIAL KIRI (DAPAT DISEMBUNYIKAN) ==================== */}
      <aside
        ref={sidebarRef}
        data-open={sidebarOpen ? 'true' : 'false'}
        aria-label="Informasi Album Acara & Kode QR"
        aria-hidden={!sidebarOpen}
        className={`album-wall-sidebar z-30 flex shrink-0 flex-col justify-between gap-4 border-b border-[color:var(--wall-hairline)] bg-[color:var(--wall-bg)] px-5 py-5 min-[900px]:fixed min-[900px]:bottom-0 min-[900px]:left-0 min-[900px]:top-0 min-[900px]:h-full min-[900px]:w-[clamp(290px,27vw,380px)] min-[900px]:gap-3 min-[900px]:border-b-0 min-[900px]:border-r min-[900px]:px-6 min-[900px]:py-5 xl:px-7 xl:py-6 ${
          sidebarOpen ? 'flex' : 'hidden min-[900px]:flex'
        }`}
      >
        {/* 1. Foto Sampul Berbingkai atau Monogram Fraunces */}
        <div className="mx-auto w-full max-w-[320px] min-[900px]:max-w-none">
          <div className="relative aspect-[16/10] w-full overflow-hidden rounded-2xl border border-[color:var(--wall-hairline)] bg-[color:var(--wall-surface)] min-[900px]:max-h-[21dvh]">
            {coverUrl ? (
              <img
                src={coverUrl}
                alt={`Sampul ${conciseTitle}`}
                decoding="async"
                draggable={false}
                className="h-full w-full object-cover"
              />
            ) : (
              <div
                className="relative flex h-full w-full items-center justify-center overflow-hidden bg-[color:var(--wall-surface)]"
                aria-hidden
              >
                <span className="pointer-events-none absolute -left-8 -top-8 h-32 w-32 rounded-full border border-[color:var(--wall-hairline)]" />
                <span className="pointer-events-none absolute -bottom-10 -right-8 h-36 w-36 rounded-full border border-[color:var(--wall-hairline)]" />
                <span className="flex h-16 w-16 items-center justify-center rounded-full border border-[color:var(--wall-hairline-strong)] bg-[color:var(--wall-accent-soft)] font-display text-2xl italic font-normal text-[color:var(--wall-ink)]">
                  {monogram}
                </span>
              </div>
            )}
          </div>
        </div>

        {/* 2. Eyebrow ALBUM ACARA + Judul Pasangan Fraunces + 3 Sel Metrik */}
        <div className="flex flex-col items-center text-center">
          <p className="inline-flex items-center gap-1.5 text-[10.5px] font-semibold uppercase tracking-[0.24em] text-[color:var(--wall-ink-muted)]">
            {canDisplayBoard && (
              <span
                className="album-wall-live-dot h-1.5 w-1.5 rounded-full bg-[color:var(--wall-accent)]"
                aria-hidden
              />
            )}
            <span>ALBUM ACARA</span>
          </p>

          <h1 className="mt-1.5 font-display text-[clamp(1.45rem,3.3dvh,2.25rem)] font-normal leading-[1.12] tracking-[-0.02em] text-[color:var(--wall-ink)] [overflow-wrap:anywhere]">
            {conciseTitle}
          </h1>

          {/* 3 Sel Statistik Berbatas Garis Rambut (diperbarui realtime) */}
          <dl className="mt-3.5 grid w-full max-w-[340px] grid-cols-3 gap-2 min-[900px]:max-w-none">
            <div className="flex flex-col-reverse rounded-xl border border-[color:var(--wall-hairline)] bg-[color:var(--wall-surface)] px-2 py-2 min-[900px]:py-2.5">
              <dt className="mt-0.5 text-[10.5px] font-medium text-[color:var(--wall-ink-muted)]">
                Momen
              </dt>
              <dd className="text-[clamp(0.95rem,2.1dvh,1.3rem)] font-semibold tabular-nums leading-tight text-[color:var(--wall-ink)]">
                {album.totalPhotos}
              </dd>
            </div>
            <div className="flex flex-col-reverse rounded-xl border border-[color:var(--wall-hairline)] bg-[color:var(--wall-surface)] px-2 py-2 min-[900px]:py-2.5">
              <dt className="mt-0.5 text-[10.5px] font-medium text-[color:var(--wall-ink-muted)]">
                Tamu
              </dt>
              <dd className="text-[clamp(0.95rem,2.1dvh,1.3rem)] font-semibold tabular-nums leading-tight text-[color:var(--wall-ink)]">
                {album.participantCount}
              </dd>
            </div>
            <div className="flex flex-col-reverse rounded-xl border border-[color:var(--wall-hairline)] bg-[color:var(--wall-surface)] px-2 py-2 min-[900px]:py-2.5">
              <dt className="mt-0.5 truncate text-[10.5px] font-medium text-[color:var(--wall-ink-muted)]">
                {statusMetric.label}
              </dt>
              <dd className="truncate text-[clamp(0.85rem,1.9dvh,1.15rem)] font-semibold tabular-nums leading-tight text-[color:var(--wall-ink)]">
                {statusMetric.value}
              </dd>
            </div>
          </dl>
        </div>

        {/* 3. Kartu QR Putih Kontras Tinggi + Ajakan Pindai */}
        <div className="flex flex-col items-center text-center">
          <div className="rounded-2xl bg-white p-2.5 shadow-[0_12px_30px_-10px_rgba(0,0,0,0.45)] ring-1 ring-black/10 min-[900px]:p-3">
            {publicAlbumUrl ? (
              <QrCodeCanvas
                payload={publicAlbumUrl}
                modulePx={8}
                padModules={2}
                ariaLabel={`Kode QR Album Acara ${conciseTitle}`}
                className="h-[clamp(132px,23dvh,204px)] w-[clamp(132px,23dvh,204px)]"
              />
            ) : (
              <div className="flex h-[156px] w-[156px] items-center justify-center rounded-xl bg-[#F4EDE8] text-xs font-medium text-[#5B544F]">
                QR tidak tersedia
              </div>
            )}
          </div>

          <p className="mt-3 max-w-[26ch] text-[clamp(0.84rem,1.65dvh,1rem)] font-semibold leading-snug text-[color:var(--wall-ink)]">
            Scan untuk ikut mengisi &amp; unduh Album
          </p>
          <p className="mt-1 max-w-[30ch] text-[11.5px] leading-snug text-[color:var(--wall-ink-muted)]">
            Buka kamera HP lalu arahkan ke kode ini
          </p>
        </div>
      </aside>

      {/* ==================== MEJA POLAROID INTERAKTIF PENUH LAYAR (BISA DIGESER) ==================== */}
      <main
        ref={boardRef}
        aria-label="Papan Polaroid Album Acara"
        data-density={boardDensity}
        data-pannable={canPanCanvas ? 'true' : 'false'}
        data-panning="false"
        onPointerDown={handleBoardPointerDown}
        onPointerMove={handleBoardPointerMove}
        onPointerUp={(e) => finishBoardPan(e, false)}
        onPointerCancel={(e) => finishBoardPan(e, true)}
        onWheel={handleBoardWheel}
        onDoubleClick={handleBoardDoubleClick}
        className="album-wall-board relative min-h-[60dvh] w-full flex-1 min-[900px]:h-full min-[900px]:min-h-0 min-[900px]:overflow-hidden"
      >
        {/* Status 1: Pra-Reveal (Terkunci dengan hitung mundur) */}
        {!effectiveRevealed ? (
          <div
            style={
              centerOffsetPx > 0
                ? { transform: `translate3d(${centerOffsetPx}px, 0, 0)` }
                : undefined
            }
            className="album-wall-center-shift album-wall-initial-in flex h-full w-full items-center justify-center p-6 lg:p-12"
          >
            <div className="w-full max-w-lg rounded-3xl border border-[color:var(--wall-hairline)] bg-[color:var(--wall-surface)] px-8 py-10 text-center">
              <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-full border border-[color:var(--wall-hairline-strong)] bg-[color:var(--wall-accent-soft)] text-[color:var(--wall-accent)]">
                <Lock size={22} aria-hidden />
              </span>
              <p className="mt-4 text-[11px] font-semibold uppercase tracking-[0.22em] text-[color:var(--wall-ink-muted)]">
                Menunggu Waktu Reveal
              </p>
              <h2 className="mt-2 font-display text-[clamp(1.6rem,3.4vw,2.45rem)] font-normal leading-tight tabular-nums text-[color:var(--wall-ink)]">
                {formatRevealCountdown(album.config.revealAt, nowMs)}
              </h2>
              <p className="mt-3 text-sm leading-relaxed text-[color:var(--wall-ink-soft)] tabular-nums">
                <strong className="font-semibold text-[color:var(--wall-ink)]">
                  {album.totalPhotos} momen
                </strong>{' '}
                dari{' '}
                <strong className="font-semibold text-[color:var(--wall-ink)]">
                  {album.participantCount} tamu
                </strong>{' '}
                siap ditampilkan saat reveal.
              </p>
              <p className="mt-2 text-xs text-[color:var(--wall-ink-muted)]">
                Pindai kode QR di panel informasi untuk terus mengabadikan momen sebelum galeri dibuka.
              </p>
            </div>
          </div>
        ) : !album.config.guestCanViewAll ? (
          /* Status 2: Galeri bersama disetel privat oleh host */
          <div
            style={
              centerOffsetPx > 0
                ? { transform: `translate3d(${centerOffsetPx}px, 0, 0)` }
                : undefined
            }
            className="album-wall-center-shift album-wall-initial-in flex h-full w-full items-center justify-center p-6 lg:p-12"
          >
            <div className="w-full max-w-lg rounded-3xl border border-[color:var(--wall-hairline)] bg-[color:var(--wall-surface)] px-8 py-10 text-center">
              <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-full border border-[color:var(--wall-hairline-strong)] bg-[color:var(--wall-accent-soft)] text-[color:var(--wall-accent)]">
                <Lock size={22} aria-hidden />
              </span>
              <h2 className="mt-4 font-display text-2xl font-normal text-[color:var(--wall-ink)]">
                Galeri bersama sedang privat
              </h2>
              <p className="mt-2.5 text-sm leading-relaxed text-[color:var(--wall-ink-muted)]">
                {album.totalPhotos} momen dari {album.participantCount} tamu sudah tersimpan.
                Aktifkan akses galeri bersama di Pengaturan Album untuk menampilkannya di layar ini.
              </p>
            </div>
          </div>
        ) : wallCards.length === 0 ? (
          /* Status 3: Belum ada foto yang diunggah */
          <div
            style={
              centerOffsetPx > 0
                ? { transform: `translate3d(${centerOffsetPx}px, 0, 0)` }
                : undefined
            }
            className="album-wall-center-shift album-wall-initial-in flex h-full w-full items-center justify-center p-6 lg:p-12"
          >
            <div className="w-full max-w-md rounded-3xl border border-[color:var(--wall-hairline)] bg-[color:var(--wall-surface)] px-8 py-10 text-center">
              <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-full border border-[color:var(--wall-hairline-strong)] bg-[color:var(--wall-accent-soft)] text-[color:var(--wall-accent)]">
                <Camera size={22} aria-hidden />
              </span>
              <h2 className="mt-4 font-display text-2xl italic font-normal leading-snug text-[color:var(--wall-ink)]">
                Jadilah yang pertama mengisi dinding kenangan
              </h2>
              <p className="mt-2.5 text-sm leading-relaxed text-[color:var(--wall-ink-muted)]">
                Pindai kode QR di panel informasi dengan kamera HP untuk memotret atau mengunggah momen
                pertama dari acara ini.
              </p>
            </div>
          </div>
        ) : (
          /* Status 4: Kanvas Polaroid hidup yang dapat digeser 1:1 beserta setiap kartu Polaroid-nya */
          <div
            ref={canvasLayerRef}
            data-panning="false"
            data-shuffling={isShuffling ? 'true' : 'false'}
            className="album-wall-canvas-layer album-wall-initial-in relative isolate z-10 grid grid-cols-2 gap-4 p-5 sm:grid-cols-3 min-[900px]:block min-[900px]:h-full min-[900px]:w-full min-[900px]:p-0"
          >
            {wallCards.map((card, index) => (
              <PolaroidCard
                key={card.photo.id}
                card={card}
                eagerLoad={index < 12}
                bounds={stageBounds}
                zoomRef={zoomRef}
                isSpotlighted={spotlightPhotoId === card.photo.id}
                isAmbientSpotlighted={ambientSpotlightId === card.photo.id}
                isSettlingSpotlight={settlingSpotlightId === card.photo.id}
                reducedMotion={prefersReducedMotion}
                onSelect={handleOpenPolaroid}
                onMoveCommit={handleMoveCommit}
                onDragActiveChange={handlePolaroidDragChange}
              />
            ))}
          </div>
        )}

        {/* Pemberitahuan halus ketika berada di halaman lama namun ada foto baru masuk */}
        {hasNewerUpdates && pageIndex > 0 && !isUiHidden && (
          <div className="pointer-events-auto absolute bottom-4 left-1/2 z-40 -translate-x-1/2">
            <button
              type="button"
              onClick={handleJumpLatestBatch}
              className="album-wall-press inline-flex min-h-[38px] items-center gap-2 rounded-full bg-[color:var(--wall-accent)] px-4 text-xs font-semibold text-[color:var(--wall-accent-ink)] shadow-[0_8px_22px_-6px_rgba(0,0,0,0.45)]"
            >
              <Sparkles size={14} aria-hidden />
              Foto baru masuk · Lihat terbaru
            </button>
          </div>
        )}

        {/* Aliran Partikel Ucapan Ambien GPU-only (mengapung tenang, tanpa mengganggu Polaroid) */}
        {showWishes && (
          <UcapanParticleStream
            wishes={approvedWishes}
            theme={theme}
            isDesktop={stageBounds.isDesktop}
            visibleWidth={stageBounds.visibleWidth}
            aboveBottomControl={canPanCanvas && !isUiHidden}
            paused={Boolean(activeSpotlightCard)}
          />
        )}

        {/* ==================== KONTROL ZOOM KANVAS POJOK KANAN BAWAH ==================== */}
        {canPanCanvas && !activeSpotlightCard && (
          <div
            data-visible={hudVisible ? 'true' : 'false'}
            data-ui-hidden={isUiHidden ? 'true' : 'false'}
            aria-hidden={isUiHidden}
            inert={isUiHidden}
            role="group"
            aria-label="Kontrol zoom kanvas proyektor"
            onPointerDown={(e) => e.stopPropagation()}
            onMouseEnter={() => {
              if (isUiHiddenRef.current) return
              hudHoverRef.current = true
              hudVisibleRef.current = true
              setHudVisible(true)
              if (hudTimerRef.current !== null) window.clearTimeout(hudTimerRef.current)
            }}
            onMouseLeave={() => {
              if (isUiHiddenRef.current) return
              hudHoverRef.current = false
              pokeHud(true)
            }}
            className="album-wall-zoom-bar fixed bottom-4 right-4 z-50 flex items-center gap-1.5 rounded-full border border-[color:var(--wall-hairline)] bg-[color:var(--wall-surface)] px-2 py-1 shadow-[0_10px_28px_-8px_rgba(0,0,0,0.45)] sm:bottom-5 sm:right-5"
          >
            <button
              type="button"
              disabled={canvasZoom <= ALBUM_WALL_MIN_ZOOM + 0.001}
              onClick={() => {
                setZoomSmooth(zoomRef.current - ALBUM_WALL_ZOOM_STEP)
                pokeHud(true)
              }}
              aria-label="Perkecil kanvas"
              title="Perkecil (-)"
              className="album-wall-press flex h-7 w-7 items-center justify-center rounded-full text-[color:var(--wall-ink-soft)] hover:bg-[color:var(--wall-surface-elevated)] hover:text-[color:var(--wall-ink)] disabled:pointer-events-none disabled:opacity-35"
            >
              <ZoomOut size={14} aria-hidden />
            </button>

            <input
              type="range"
              aria-label="Tingkat zoom kanvas proyektor"
              min={ALBUM_WALL_MIN_ZOOM}
              max={ALBUM_WALL_MAX_ZOOM}
              step={0.05}
              value={canvasZoom}
              onChange={(e) => {
                const next = Number.parseFloat(e.target.value)
                setZoomSmooth(next, { instant: true })
              }}
              onPointerUp={() => {
                if (canvasLayerRef.current && panSessionRef.current === null) {
                  canvasLayerRef.current.dataset.panning = 'false'
                }
              }}
              onBlur={() => {
                if (canvasLayerRef.current && panSessionRef.current === null) {
                  canvasLayerRef.current.dataset.panning = 'false'
                }
              }}
              className="album-wall-zoom-slider w-20 sm:w-24"
            />

            <button
              type="button"
              disabled={canvasZoom >= ALBUM_WALL_MAX_ZOOM - 0.001}
              onClick={() => {
                setZoomSmooth(zoomRef.current + ALBUM_WALL_ZOOM_STEP)
                pokeHud(true)
              }}
              aria-label="Perbesar kanvas"
              title="Perbesar (+)"
              className="album-wall-press flex h-7 w-7 items-center justify-center rounded-full text-[color:var(--wall-ink-soft)] hover:bg-[color:var(--wall-surface-elevated)] hover:text-[color:var(--wall-ink)] disabled:pointer-events-none disabled:opacity-35"
            >
              <ZoomIn size={14} aria-hidden />
            </button>

            <button
              type="button"
              onClick={() => {
                resetCanvasPan(false)
                pokeHud(true)
              }}
              title="Reset zoom & posisi kanvas (0)"
              aria-label={`Zoom ${Math.round(canvasZoom * 100)} persen — klik untuk reset ke 100 persen`}
              className="album-wall-press min-w-[44px] rounded-full px-1.5 py-1 text-center text-[11px] font-semibold tabular-nums text-[color:var(--wall-ink-soft)] hover:bg-[color:var(--wall-surface-elevated)] hover:text-[color:var(--wall-ink)]"
            >
              {Math.round(canvasZoom * 100)}%
            </button>
          </div>
        )}

        {/* ==================== HUD KIOSK SUDUT KANAN ATAS (AUTO-HIDE 3 DETIK) ==================== */}
        <div
          data-visible={hudVisible ? 'true' : 'false'}
          data-ui-hidden={isUiHidden ? 'true' : 'false'}
          aria-hidden={isUiHidden}
          inert={isUiHidden}
          onMouseEnter={() => {
            if (isUiHiddenRef.current) return
            hudHoverRef.current = true
            hudVisibleRef.current = true
            setHudVisible(true)
            if (hudTimerRef.current !== null) window.clearTimeout(hudTimerRef.current)
          }}
          onMouseLeave={() => {
            if (isUiHiddenRef.current) return
            hudHoverRef.current = false
            pokeHud(true)
          }}
          className="album-wall-hud fixed right-4 top-4 z-50 flex flex-wrap items-center justify-end gap-1.5"
        >
          <div
            role="toolbar"
            aria-label="Kontrol layar proyektor"
            className="flex flex-wrap items-center gap-1 rounded-full border border-[color:var(--wall-hairline)] bg-[color:var(--wall-surface)] p-1 shadow-[0_10px_28px_-8px_rgba(0,0,0,0.45)]"
          >
            {/* Kontrol rotasi halaman opsional saat foto > 30 */}
            {showPagination && (
              <div className="mr-0.5 flex items-center gap-0.5 border-r border-[color:var(--wall-hairline)] pr-1.5">
                <button
                  type="button"
                  disabled={pageIndex === 0 || pageLoading}
                  onClick={handlePrevBatch}
                  aria-label="Halaman foto lebih baru"
                  title="Foto lebih baru"
                  className="album-wall-press flex h-8 w-8 items-center justify-center rounded-full text-[color:var(--wall-ink-soft)] hover:bg-[color:var(--wall-surface-elevated)] hover:text-[color:var(--wall-ink)] disabled:pointer-events-none disabled:opacity-35"
                >
                  <ChevronLeft size={15} aria-hidden />
                </button>
                <span className="px-1 text-[11px] font-semibold tabular-nums text-[color:var(--wall-ink-muted)]">
                  {batchStart}–{batchEnd} / {album.totalPhotos}
                </span>
                <button
                  type="button"
                  disabled={!pageHasMore || pageLoading}
                  onClick={handleNextBatch}
                  aria-label="Halaman foto sebelumnya"
                  title="Foto lebih lama"
                  className="album-wall-press flex h-8 w-8 items-center justify-center rounded-full text-[color:var(--wall-ink-soft)] hover:bg-[color:var(--wall-surface-elevated)] hover:text-[color:var(--wall-ink)] disabled:pointer-events-none disabled:opacity-35"
                >
                  <ChevronRight size={15} aria-hidden />
                </button>
              </div>
            )}

            {/* 1. Pusatkan kanvas (tampil otomatis ketika kanvas sudah digeser dari tengah) */}
            {canPanCanvas && isCanvasPanned && (
              <button
                type="button"
                onClick={() => {
                  resetCanvasPan(false)
                  pokeHud(true)
                }}
                title="Kembalikan posisi kanvas ke tengah (atau klik ganda papan kosong)"
                className="album-wall-press inline-flex h-8 items-center gap-1.5 rounded-full bg-[color:var(--wall-accent-soft)] px-3 text-xs font-semibold text-[color:var(--wall-accent)] hover:bg-[color:var(--wall-accent)] hover:text-[color:var(--wall-accent-ink)]"
              >
                <LocateFixed size={13} aria-hidden />
                <span>Pusatkan</span>
              </button>
            )}

            {/* 2. Rapikan posisi Polaroid & pusatkan kanvas */}
            {canDisplayBoard && wallCards.length > 0 && (
              <button
                type="button"
                onClick={handleTidyBoard}
                title="Susun ulang seluruh Polaroid dan kembalikan kanvas ke tengah"
                className="album-wall-press inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-xs font-semibold text-[color:var(--wall-ink-soft)] hover:bg-[color:var(--wall-surface-elevated)] hover:text-[color:var(--wall-ink)]"
              >
                <LayoutGrid size={13} aria-hidden />
                <span>Rapikan</span>
              </button>
            )}

            {/* 3. Panel Kiri (toggle sidebar info & QR untuk layar sinema penuh) */}
            <button
              type="button"
              aria-pressed={sidebarOpen}
              onClick={() => setSidebarOpen((v) => !v)}
              title={
                sidebarOpen
                  ? 'Sembunyikan Panel Kiri (pintasan B atau [)'
                  : 'Tampilkan Panel Kiri (pintasan B atau [)'
              }
              className={`album-wall-press inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-xs font-semibold ${
                sidebarOpen
                  ? 'bg-[color:var(--wall-accent)] text-[color:var(--wall-accent-ink)]'
                  : 'text-[color:var(--wall-ink-soft)] hover:bg-[color:var(--wall-surface-elevated)] hover:text-[color:var(--wall-ink)]'
              }`}
            >
              {sidebarOpen ? (
                <PanelLeftClose size={13} aria-hidden />
              ) : (
                <PanelLeft size={13} aria-hidden />
              )}
              <span>Panel Kiri</span>
            </button>

            {/* 4. Aliran Ucapan Tamu */}
            <button
              type="button"
              aria-pressed={showWishes}
              onClick={() => setShowWishes((v) => !v)}
              title={showWishes ? 'Sembunyikan aliran ucapan tamu' : 'Tampilkan aliran ucapan tamu'}
              className={`album-wall-press inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-xs font-semibold ${
                showWishes
                  ? 'bg-[color:var(--wall-accent)] text-[color:var(--wall-accent-ink)]'
                  : 'text-[color:var(--wall-ink-soft)] hover:bg-[color:var(--wall-surface-elevated)] hover:text-[color:var(--wall-ink)]'
              }`}
            >
              <MessageSquareHeart size={13} aria-hidden />
              <span>Ucapan</span>
            </button>

            {/* 5. Tema (Mode Gelap Ballroom ↔ Mode Terang Siang) */}
            <button
              type="button"
              onClick={handleToggleTheme}
              aria-label={theme === 'dark' ? 'Aktifkan Mode Terang' : 'Aktifkan Mode Gelap'}
              title={theme === 'dark' ? 'Ganti ke Mode Terang' : 'Ganti ke Mode Gelap'}
              className="album-wall-press inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-xs font-semibold text-[color:var(--wall-ink-soft)] hover:bg-[color:var(--wall-surface-elevated)] hover:text-[color:var(--wall-ink)]"
            >
              {theme === 'dark' ? (
                <>
                  <Sun size={13} aria-hidden />
                  <span>Mode Terang</span>
                </>
              ) : (
                <>
                  <Moon size={13} aria-hidden />
                  <span>Mode Gelap</span>
                </>
              )}
            </button>

            {/* 6. Mode Bersih: sembunyikan kontrol atas & bawah (pintasan H) */}
            <button
              type="button"
              aria-pressed={isUiHidden}
              aria-label="Sembunyikan kontrol layar proyektor (Mode Bersih, pintasan H)"
              onClick={() => setUiHiddenMode(true)}
              title="Mode Bersih — Sembunyikan kontrol atas & bawah (H)"
              className="album-wall-press inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-xs font-semibold text-[color:var(--wall-ink-soft)] hover:bg-[color:var(--wall-surface-elevated)] hover:text-[color:var(--wall-ink)]"
            >
              <EyeOff size={13} aria-hidden />
              <span>Sembunyikan UI</span>
              <kbd
                aria-hidden
                className="hidden rounded border border-[color:var(--wall-hairline-strong)] px-1 py-px font-sans text-[10px] font-semibold leading-none text-[color:var(--wall-ink-muted)] sm:inline-block"
              >
                H
              </kbd>
            </button>

            {/* 7. Layar Penuh */}
            <button
              type="button"
              onClick={() => void handleToggleFullscreen()}
              aria-label={isFullscreen ? 'Keluar Layar Penuh' : 'Layar Penuh'}
              title={isFullscreen ? 'Keluar Layar Penuh' : 'Layar Penuh'}
              className="album-wall-press inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-xs font-semibold text-[color:var(--wall-ink-soft)] hover:bg-[color:var(--wall-surface-elevated)] hover:text-[color:var(--wall-ink)]"
            >
              {isFullscreen ? (
                <>
                  <Minimize2 size={13} aria-hidden />
                  <span className="hidden sm:inline">Keluar</span>
                </>
              ) : (
                <>
                  <Maximize2 size={13} aria-hidden />
                  <span className="hidden sm:inline">Layar Penuh</span>
                </>
              )}
            </button>
          </div>
        </div>

        {/* ==================== PIL PEMULIH MODE BERSIH (AUTO-FADE 2500MS DIAM) ==================== */}
        {isUiHidden && !activeSpotlightCard && (
          <button
            type="button"
            data-visible={restorePillVisible ? 'true' : 'false'}
            aria-label="Tampilkan kembali kontrol layar proyektor (pintasan H atau Escape)"
            title="Tampilkan UI (H atau Esc)"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={() => setUiHiddenMode(false)}
            onFocus={() => pokeRestorePill(true)}
            onMouseEnter={() => {
              restorePillHoverRef.current = true
              restorePillVisibleRef.current = true
              setRestorePillVisible(true)
              if (restorePillTimerRef.current !== null) {
                window.clearTimeout(restorePillTimerRef.current)
              }
            }}
            onMouseLeave={() => {
              restorePillHoverRef.current = false
              pokeRestorePill(true)
            }}
            className="album-wall-restore-pill album-wall-press fixed bottom-4 right-4 z-50 inline-flex h-8 items-center gap-1.5 rounded-full border border-[color:var(--wall-hairline)] bg-[color:var(--wall-surface)] px-3 text-[11.5px] font-semibold text-[color:var(--wall-ink-soft)] shadow-[0_8px_22px_-8px_rgba(0,0,0,0.45)] hover:text-[color:var(--wall-ink)] sm:bottom-5 sm:right-5"
          >
            <Eye size={13} aria-hidden />
            <span>Tampilkan UI (H)</span>
          </button>
        )}
      </main>

      {/* ==================== MODAL SPOTLIGHT ZOOM MANUAL + QR UNDUH PER FOTO ==================== */}
      {activeSpotlightCard && (
        <SpotlightZoomModal
          photo={activeSpotlightCard.photo}
          index={spotlightIndex}
          total={wallCards.length}
          slug={resolvedSlug}
          origin={origin}
          prevPhoto={spotlightIndex > 0 ? wallCards[spotlightIndex - 1]?.photo ?? null : null}
          nextPhoto={
            spotlightIndex < wallCards.length - 1
              ? wallCards[spotlightIndex + 1]?.photo ?? null
              : null
          }
          isInitiallyLoaded={loadedFullIdsRef.current.has(activeSpotlightCard.photo.id)}
          onMarkFullLoaded={(id) => {
            loadedFullIdsRef.current.add(id)
          }}
          onPrev={() => handleStepSpotlight(-1)}
          onNext={() => handleStepSpotlight(1)}
          onClose={handleCloseSpotlight}
        />
      )}
    </div>
  )
}

interface PolaroidDragSession {
  pointerId: number
  startClientX: number
  startClientY: number
  startPx: number
  startPy: number
  currentPx: number
  currentPy: number
  deltaX: number
  maxDist: number
  isDragging: boolean
}

/**
 * Satu cetakan Polaroid hidup di atas papan:
 * - Lapisan 1: posisi absolut & rotasi dasar (langsung ditulis ke DOM saat diseret: 0 re-render).
 * - Lapisan 2: pendaratan realtime murni CSS compositor ketika foto baru disetujui Admin.
 * - Lapisan 3: napas organik asinkron di kompositor CSS (terjeda saat pan/drag/spotlight).
 * - Lapisan 4: efek angkat & bayangan kertas saat diseret atau di-hover kursor halus.
 */
const PolaroidCard = memo(function PolaroidCard({
  card,
  eagerLoad,
  bounds,
  zoomRef,
  isSpotlighted,
  isAmbientSpotlighted,
  isSettlingSpotlight,
  reducedMotion,
  onSelect,
  onMoveCommit,
  onDragActiveChange,
}: {
  card: PolaroidCardState<AlbumPhoto>
  eagerLoad: boolean
  bounds: StageBounds
  zoomRef: RefObject<number>
  isSpotlighted: boolean
  isAmbientSpotlighted: boolean
  isSettlingSpotlight: boolean
  reducedMotion: boolean
  onSelect: (photoId: string) => void
  onMoveCommit: (
    photoId: string,
    next: { xPct: number; yPct: number; rotationDeg: number },
  ) => void
  onDragActiveChange: (active: boolean) => void
}) {
  const slotRef = useRef<HTMLDivElement>(null)
  const dragRef = useRef<PolaroidDragSession | null>(null)

  useEffect(() => {
    return () => {
      if (dragRef.current?.isDragging) {
        dragRef.current = null
        onDragActiveChange(false)
      }
    }
  }, [onDragActiveChange])

  const thumbUrl = useMemo(
    () => safePublicAssetUrl(card.photo.thumbPath),
    [card.photo.thumbPath],
  )
  const breathing = useMemo(
    () => computePolaroidBreathingParams(card.photo.id),
    [card.photo.id],
  )
  const breatheStyle = useMemo<CSSProperties>(
    () =>
      ({
        animationDuration: `${breathing.durationSec}s`,
        animationDelay: `${breathing.delaySec}s`,
        '--drift-x1': `${breathing.driftX1Px}px`,
        '--drift-y1': `${breathing.driftY1Px}px`,
        '--drift-x2': `${breathing.driftX2Px}px`,
        '--drift-y2': `${breathing.driftY2Px}px`,
        '--drift-rot': `${breathing.driftTiltDeg}deg`,
        '--breathe-scale-min': String(breathing.scaleMin),
        '--breathe-scale-max': String(breathing.scaleMax),
      }) as CSSProperties,
    [breathing],
  )
  const liftStyle = useMemo<CSSProperties>(
    () =>
      ({
        '--spotlight-scale': String(breathing.spotlightScale),
      }) as CSSProperties,
    [breathing.spotlightScale],
  )

  const effectiveZIndex = isAmbientSpotlighted
    ? AMBIENT_SPOTLIGHT_Z_INDEX
    : isSettlingSpotlight
      ? AMBIENT_SPOTLIGHT_SETTLE_Z_INDEX
      : card.zIndex

  const px = bounds.visibleLeft + (card.xPct / 100) * bounds.visibleWidth
  const py = (card.yPct / 100) * bounds.stageHeight
  const baseTransform = `translate3d(${px}px, ${py}px, 0) translate3d(-50%, -50%, 0) rotate(${card.rotationDeg}deg)`

  const handlePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!bounds.isDesktop) return
    if (e.pointerType === 'mouse' && e.button !== 0) return
    if (dragRef.current !== null) return

    e.stopPropagation()
    try {
      e.currentTarget.setPointerCapture(e.pointerId)
    } catch {
      // Abaikan jika pointer capture tidak tersedia
    }

    dragRef.current = {
      pointerId: e.pointerId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      startPx: px,
      startPy: py,
      currentPx: px,
      currentPy: py,
      deltaX: 0,
      maxDist: 0,
      isDragging: false,
    }
  }

  const handlePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current
    if (!drag || drag.pointerId !== e.pointerId) return

    const dx = e.clientX - drag.startClientX
    const dy = e.clientY - drag.startClientY
    const dist = Math.hypot(dx, dy)
    drag.maxDist = Math.max(drag.maxDist, dist)
    drag.deltaX = dx

    if (!drag.isDragging) {
      if (drag.maxDist < DRAG_TAP_THRESHOLD_PX) return
      drag.isDragging = true
      onDragActiveChange(true)
      if (slotRef.current) {
        slotRef.current.dataset.dragging = 'true'
        // Angkat kartu langsung di atas kartu lain tanpa memicu React re-render
        slotRef.current.style.zIndex = '950'
      }
    }

    const safeZoom = Math.max(ALBUM_WALL_MIN_ZOOM, zoomRef.current || 1)
    const scaledDx = dx / safeZoom
    const scaledDy = dy / safeZoom

    const padX = Math.max(40, bounds.cardWidth * 0.32)
    const padY = Math.max(44, bounds.cardWidth * 0.38)
    const minPx = bounds.visibleLeft + padX
    const maxPx = bounds.visibleLeft + bounds.visibleWidth - padX
    const minPy = padY
    const maxPy = bounds.stageHeight - padY

    const nextPx = computeRubberBandCoord(drag.startPx + scaledDx, minPx, maxPx)
    const nextPy = computeRubberBandCoord(drag.startPy + scaledDy, minPy, maxPy)
    drag.currentPx = nextPx
    drag.currentPy = nextPy

    const liveTilt = card.rotationDeg + Math.max(-2.2, Math.min(2.2, scaledDx * 0.008))
    if (slotRef.current) {
      slotRef.current.style.transform = `translate3d(${nextPx}px, ${nextPy}px, 0) translate3d(-50%, -50%, 0) rotate(${liveTilt.toFixed(2)}deg)`
    }
  }

  const finishPointer = (e: ReactPointerEvent<HTMLDivElement>, cancelled: boolean) => {
    const drag = dragRef.current
    if (!drag || drag.pointerId !== e.pointerId) return
    dragRef.current = null

    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId)
      }
    } catch {
      // Abaikan
    }

    if (drag.isDragging) {
      onDragActiveChange(false)
    }

    if (slotRef.current) {
      slotRef.current.dataset.dragging = 'false'
      slotRef.current.style.zIndex = String(effectiveZIndex)
    }

    if (!cancelled && !drag.isDragging) {
      onSelect(card.photo.id)
      return
    }

    if (cancelled) {
      if (slotRef.current) slotRef.current.style.transform = baseTransform
      return
    }

    const rawXPct = ((drag.currentPx - bounds.visibleLeft) / bounds.visibleWidth) * 100
    const rawYPct = (drag.currentPy / bounds.stageHeight) * 100
    const clamped = clampPolaroidPosition(rawXPct, rawYPct)
    const settleRot = computeDropSettleRotation(card.rotationDeg, drag.deltaX)

    const finalPx = bounds.visibleLeft + (clamped.xPct / 100) * bounds.visibleWidth
    const finalPy = (clamped.yPct / 100) * bounds.stageHeight
    if (slotRef.current) {
      slotRef.current.style.transform = `translate3d(${finalPx}px, ${finalPy}px, 0) translate3d(-50%, -50%, 0) rotate(${settleRot}deg)`
    }

    onMoveCommit(card.photo.id, {
      xPct: clamped.xPct,
      yPct: clamped.yPct,
      rotationDeg: settleRot,
    })
  }

  const handleKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      onSelect(card.photo.id)
    }
  }

  const handleMobileClick = () => {
    if (!bounds.isDesktop) {
      onSelect(card.photo.id)
    }
  }

  const pauseBreathing =
    isSpotlighted || isAmbientSpotlighted || card.isNewArrival || reducedMotion

  return (
    <div
      ref={slotRef}
      role="button"
      tabIndex={0}
      data-dragging="false"
      data-arriving={card.isNewArrival ? 'true' : 'false'}
      data-ambient-spotlight={isAmbientSpotlighted ? 'true' : 'false'}
      data-manually-placed={card.isManuallyPlaced ? 'true' : 'false'}
      aria-label={`Foto dari ${card.photo.participantName} — ketuk untuk melihat atau seret untuk memindahkan`}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={(e) => finishPointer(e, false)}
      onPointerCancel={(e) => finishPointer(e, true)}
      onClick={handleMobileClick}
      onKeyDown={handleKeyDown}
      style={
        bounds.isDesktop
          ? {
              width: `${bounds.cardWidth}px`,
              zIndex: effectiveZIndex,
              transform: baseTransform,
            }
          : undefined
      }
      className="album-wall-polaroid-slot group block w-full rounded-[4px] text-left"
    >
      {/* Lapisan 2: Pendaratan "hand-placed Polaroid" realtime murni CSS compositor */}
      <div
        key={`drop-${card.photo.id}-${card.arrivalNonce}`}
        className={card.isNewArrival ? 'album-wall-polaroid-dropin' : undefined}
      >
        {/* Lapisan 3: Napas mengambang & skala lembut asinkron di kompositor CSS */}
        <div
          data-variant={breathing.variant}
          data-paused={pauseBreathing ? 'true' : 'false'}
          style={breatheStyle}
          className="album-wall-polaroid-breathe"
        >
          {/* Lapisan 4: Efek sorotan fokus lembut & angkat saat diseret */}
          <div style={liftStyle} className="album-wall-polaroid-lift">
            <div className="album-wall-polaroid-frame rounded-[3px] p-[6%] pb-[8%]">
              <span aria-hidden className="album-wall-spotlight-shadow" />
              {card.isNewArrival && <span aria-hidden className="album-wall-arrival-pulse" />}
              <div className="album-wall-polaroid-photo relative aspect-square w-full overflow-hidden bg-[#E5DDD2]">
                {thumbUrl ? (
                  <img
                    src={thumbUrl}
                    alt={`Foto oleh ${card.photo.participantName}`}
                    loading={eagerLoad ? 'eager' : 'lazy'}
                    decoding="async"
                    draggable={false}
                    className="pointer-events-none h-full w-full object-cover"
                  />
                ) : (
                  <div className="flex h-full w-full items-center justify-center text-xs text-[#6C645D]">
                    Foto
                  </div>
                )}
              </div>
              <p className="mt-[6.5%] truncate px-0.5 text-center font-display text-xs italic font-normal leading-tight tracking-[-0.01em] text-[#221F1C] min-[900px]:text-[clamp(11px,0.95vw,15px)]">
                {card.photo.participantName}
              </p>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
})

/** Modal Spotlight Zoom terpusat: Polaroid besar (crossfade thumb -> HD) + kartu QR unduh per foto. */
function SpotlightZoomModal({
  photo,
  index,
  total,
  slug,
  origin,
  prevPhoto,
  nextPhoto,
  isInitiallyLoaded,
  onMarkFullLoaded,
  onPrev,
  onNext,
  onClose,
}: {
  photo: AlbumPhoto
  index: number
  total: number
  slug: string
  origin: string
  prevPhoto: AlbumPhoto | null
  nextPhoto: AlbumPhoto | null
  isInitiallyLoaded: boolean
  onMarkFullLoaded: (photoId: string) => void
  onPrev: () => void
  onNext: () => void
  onClose: () => void
}) {
  const [fullLoadedId, setFullLoadedId] = useState<string | null>(() =>
    isInitiallyLoaded ? photo.id : null,
  )
  const [downloading, setDownloading] = useState(false)
  const [downloadedId, setDownloadedId] = useState<string | null>(null)
  const [downloadHint, setDownloadHint] = useState<string | null>(null)
  const downloadTimerRef = useRef<number | null>(null)

  const thumbUrl = useMemo(() => safePublicAssetUrl(photo.thumbPath), [photo.thumbPath])
  const fullUrl = useMemo(() => safePublicAssetUrl(photo.storagePath), [photo.storagePath])
  const deepLinkUrl = useMemo(
    () => buildAlbumPhotoDeepLinkUrl(slug, photo.id, origin),
    [origin, photo.id, slug],
  )
  const captureTime = useMemo(() => formatCaptureTimestamp(photo.createdAt), [photo.createdAt])

  const hasPrev = index > 0
  const hasNext = index < total - 1
  const isFullReady = fullLoadedId === photo.id
  const isDownloaded = downloadedId === photo.id

  useEffect(() => {
    setDownloadHint(null)
    setFullLoadedId(isInitiallyLoaded ? photo.id : null)
  }, [isInitiallyLoaded, photo.id])

  useEffect(() => {
    return () => {
      if (downloadTimerRef.current !== null) window.clearTimeout(downloadTimerRef.current)
    }
  }, [])

  // Pra-muat HD foto sebelum & sesudah agar tombol Sebelumnya/Berikutnya terasa instan
  useEffect(() => {
    const preload = (target: AlbumPhoto | null) => {
      if (!target) return
      const url = safePublicAssetUrl(target.storagePath)
      if (!url) return
      const img = new Image()
      img.decoding = 'async'
      img.src = url
    }
    preload(nextPhoto)
    preload(prevPhoto)
  }, [nextPhoto, prevPhoto])

  // Pintasan papan ketik instan (Escape, ArrowLeft, ArrowRight)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        onClose()
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault()
        if (hasPrev) onPrev()
      } else if (e.key === 'ArrowRight') {
        e.preventDefault()
        if (hasNext) onNext()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [hasNext, hasPrev, onClose, onNext, onPrev])

  const handleBackdropClick = (e: MouseEvent<HTMLDivElement>) => {
    if (e.target === e.currentTarget) onClose()
  }

  const handleDownloadDirect = async () => {
    if (!fullUrl || downloading) return
    setDownloading(true)
    setDownloadHint(null)
    const targetId = photo.id

    try {
      const response = await fetch(fullUrl, { mode: 'cors', credentials: 'omit' })
      if (!response.ok) throw new Error('fetch-failed')
      const blob = await response.blob()
      const filename = buildSinglePhotoDownloadName({
        slug,
        contributorName: photo.participantName,
        index: index + 1,
        storagePath: photo.storagePath,
        contentType: response.headers.get('content-type') || blob.type,
      })
      const objectUrl = URL.createObjectURL(blob)
      const anchor = document.createElement('a')
      anchor.href = objectUrl
      anchor.download = filename
      anchor.rel = 'noopener'
      document.body.appendChild(anchor)
      anchor.click()
      anchor.remove()
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 4000)

      setDownloadedId(targetId)
      if (downloadTimerRef.current !== null) window.clearTimeout(downloadTimerRef.current)
      downloadTimerRef.current = window.setTimeout(() => setDownloadedId(null), 2400)
    } catch {
      const fallbackFilename = buildSinglePhotoDownloadName({
        slug,
        contributorName: photo.participantName,
        index: index + 1,
        storagePath: photo.storagePath,
      })
      const anchor = document.createElement('a')
      anchor.href = fullUrl
      anchor.download = fallbackFilename
      anchor.target = '_blank'
      anchor.rel = 'noopener noreferrer'
      document.body.appendChild(anchor)
      anchor.click()
      anchor.remove()
      setDownloadHint('Foto dibuka di tab baru untuk disimpan.')
    } finally {
      setDownloading(false)
    }
  }

  const safeW = Math.max(1, photo.width)
  const safeH = Math.max(1, photo.height)
  const aspectRatio = Math.max(0.65, Math.min(1.6, safeW / safeH))

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Detail foto oleh ${photo.participantName}`}
      onClick={handleBackdropClick}
      className="album-wall-scrim fixed inset-0 z-[90] flex items-center justify-center overflow-y-auto p-4 sm:p-6 lg:p-10"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="album-wall-spotlight-card relative flex w-full max-w-[1040px] flex-col items-center justify-center gap-5 lg:flex-row lg:items-center lg:gap-8"
      >
        {/* Kiri / Tengah: Bingkai Polaroid Besar (Thumbnail instan -> crossfade HD) */}
        <div className="album-wall-polaroid-frame relative w-full max-w-[560px] rounded-[6px] p-3.5 pb-5 sm:p-4 sm:pb-6 lg:w-auto lg:max-w-none">
          <div
            className="relative mx-auto overflow-hidden bg-[#E5DDD2]"
            style={{
              aspectRatio: `${aspectRatio}`,
              width: `min(82vw, 540px, calc(66dvh * ${aspectRatio.toFixed(4)}))`,
              maxHeight: '66dvh',
            }}
          >
            {thumbUrl && (
              <img
                src={thumbUrl}
                alt=""
                aria-hidden
                draggable={false}
                className="h-full w-full object-cover"
              />
            )}
            {fullUrl && (
              <img
                key={photo.id}
                src={fullUrl}
                alt={`Foto oleh ${photo.participantName}`}
                decoding="async"
                fetchPriority="high"
                draggable={false}
                onLoad={() => {
                  onMarkFullLoaded(photo.id)
                  setFullLoadedId(photo.id)
                }}
                className={`absolute inset-0 h-full w-full object-cover transition-opacity duration-200 ${
                  isFullReady ? 'opacity-100' : 'opacity-0'
                }`}
              />
            )}

            {!isFullReady && (
              <span
                aria-hidden
                className="pointer-events-none absolute right-2.5 top-2.5 inline-flex items-center gap-1 rounded-full bg-[#141B17]/85 px-2.5 py-0.5 text-[10px] font-semibold text-[#FAF7F4]"
              >
                <Loader2 size={10} className="animate-spin text-[#6FA68A]" />
                HD
              </span>
            )}
          </div>

          <div className="mt-3.5 flex items-baseline justify-between gap-3 px-1">
            <p className="min-w-0 truncate font-display text-xl italic font-normal leading-tight text-[#221F1C] sm:text-2xl">
              {photo.participantName}
            </p>
            <div className="flex shrink-0 items-center gap-2 text-xs text-[#5B544F]">
              {captureTime && <span className="tabular-nums">{captureTime}</span>}
            </div>
          </div>
        </div>

        {/* Kanan: Kartu Pendamping Scan & Unduh Foto Ini */}
        <aside
          aria-label="Scan dan unduh foto ini"
          className="flex w-full max-w-[340px] shrink-0 flex-col rounded-2xl border border-[color:var(--wall-hairline)] bg-[color:var(--wall-surface)] p-5 text-[color:var(--wall-ink)] shadow-[0_22px_48px_-14px_rgba(0,0,0,0.6)] lg:w-[292px]"
        >
          <div className="flex items-start justify-between gap-2">
            <div>
              <h2 className="font-display text-lg font-normal leading-snug text-[color:var(--wall-ink)]">
                Scan &amp; Unduh Foto Ini
              </h2>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Tutup tampilan foto"
              title="Tutup (Esc)"
              className="album-wall-press flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[color:var(--wall-hairline)] bg-[color:var(--wall-surface-elevated)] text-[color:var(--wall-ink)] hover:border-[color:var(--wall-hairline-strong)]"
            >
              <X size={16} aria-hidden />
            </button>
          </div>

          {/* QR Deep-Link langsung menuju foto ini */}
          <div className="mt-4 flex flex-col items-center">
            <div className="rounded-2xl bg-white p-3 ring-1 ring-black/10">
              {deepLinkUrl ? (
                <QrCodeCanvas
                  payload={deepLinkUrl}
                  modulePx={7}
                  padModules={2}
                  ariaLabel={`Kode QR untuk mengunduh foto dari ${photo.participantName}`}
                  className="h-[172px] w-[172px]"
                />
              ) : (
                <div className="flex h-[172px] w-[172px] items-center justify-center rounded-xl bg-[#F4EDE8] text-xs text-[#5B544F]">
                  QR tidak tersedia
                </div>
              )}
            </div>
            <p className="mt-2.5 text-center text-xs leading-relaxed text-[color:var(--wall-ink-muted)]">
              Pindai dengan kamera HP untuk langsung membuka &amp; menyimpan foto ini.
            </p>
          </div>

          {/* Tombol Unduh Foto langsung (untuk mouse / layar sentuh kiosk) */}
          <button
            type="button"
            disabled={downloading || !fullUrl}
            onClick={() => void handleDownloadDirect()}
            className="album-wall-press mt-4 inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-full bg-[color:var(--wall-accent)] px-4 text-xs font-semibold text-[color:var(--wall-accent-ink)] disabled:opacity-45"
          >
            {downloading ? (
              <>
                <Loader2 size={15} className="animate-spin" aria-hidden />
                <span>Mengunduh…</span>
              </>
            ) : isDownloaded ? (
              <>
                <Check size={15} aria-hidden />
                <span>Tersimpan</span>
              </>
            ) : (
              <>
                <Download size={15} aria-hidden />
                <span>Unduh Foto</span>
              </>
            )}
          </button>

          {downloadHint && (
            <p className="mt-2 text-center text-[11px] text-[color:var(--wall-ink-muted)]">
              {downloadHint}
            </p>
          )}

          {/* Navigasi Sebelumnya / Berikutnya + Tutup */}
          <div className="mt-4 flex items-center justify-between gap-2 border-t border-[color:var(--wall-hairline)] pt-3.5">
            <button
              type="button"
              disabled={!hasPrev}
              onClick={onPrev}
              aria-label="Foto sebelumnya"
              title="Sebelumnya (←)"
              className="album-wall-press inline-flex min-h-[38px] flex-1 items-center justify-center gap-1 rounded-xl border border-[color:var(--wall-hairline)] bg-[color:var(--wall-surface-elevated)] px-2.5 text-xs font-semibold text-[color:var(--wall-ink)] disabled:pointer-events-none disabled:opacity-35"
            >
              <ChevronLeft size={14} aria-hidden />
              <span>Sebelumnya</span>
            </button>

            <span className="shrink-0 px-1 text-[11px] font-semibold tabular-nums text-[color:var(--wall-ink-muted)]">
              {index + 1}/{total}
            </span>

            <button
              type="button"
              disabled={!hasNext}
              onClick={onNext}
              aria-label="Foto berikutnya"
              title="Berikutnya (→)"
              className="album-wall-press inline-flex min-h-[38px] flex-1 items-center justify-center gap-1 rounded-xl border border-[color:var(--wall-hairline)] bg-[color:var(--wall-surface-elevated)] px-2.5 text-xs font-semibold text-[color:var(--wall-ink)] disabled:pointer-events-none disabled:opacity-35"
            >
              <span>Berikutnya</span>
              <ChevronRight size={14} aria-hidden />
            </button>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="album-wall-press mt-2 inline-flex min-h-[38px] w-full items-center justify-center rounded-xl border border-[color:var(--wall-hairline)] px-3 text-xs font-semibold text-[color:var(--wall-ink-soft)] hover:bg-[color:var(--wall-surface-elevated)] hover:text-[color:var(--wall-ink)]"
          >
            Tutup
          </button>
        </aside>
      </div>
    </div>
  )
}
