/**
 * Layar Dinding Polaroid Langsung untuk Proyektor / LED Ballroom (`/a/:slug/layar`).
 *
 * - Tata letak layar lebar 16:9 penuh tanpa scrollbar: sidebar editorial kiri (~27%)
 *   dengan sampul, judul Fraunces, 3 metrik, & kartu QR kontras tinggi; papan Polaroid
 *   interaktif kanan (~73%) dengan sebaran deterministik terjitter (maksimal 30 DOM node).
 * - Klik / sentuh Polaroid membuka modal Spotlight Zoom (thumbnail langsung crossfade HD)
 *   lengkap dengan QR unduh langsung per foto (`/a/:slug?photo=<photoId>`).
 * - Polling ringan setiap 15 detik khusus saat tab aktif (`document.visibilityState === 'visible'`),
 *   tanpa WebSocket, dijaga `reqSeq`, tanpa pergeseran tata letak saat foto baru tiba.
 * - HUD Kiosk sudut kanan atas otomatis memudar setelah 3 detik: Auto-Sorot (7d tiap 18d),
 *   Mode Gelap / Mode Terang, dan Layar Penuh.
 */
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
} from 'react'
import {
  Camera,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  Download,
  Film,
  Loader2,
  Lock,
  Maximize2,
  MessageSquareHeart,
  Minimize2,
  Moon,
  RefreshCw,
  Sparkles,
  Sun,
  WifiOff,
  X,
} from 'lucide-react'
import '@fontsource-variable/fraunces/wght-italic.css'
import { albumStorage } from '../../data/albumStorage'
import { useLiveApprovedWishes } from '../../data/wishes'
import BubbleWishesOverlay from '../../components/BubbleWishesOverlay'
import { formatDateShort, formatTime, relativeTime } from '../../lib/format'
import { drawQrToCanvas } from '../../lib/qrPassCard'
import { fetchPublicAlbum, fetchPublicAlbumPhotos } from './albumApi'
import {
  buildSinglePhotoDownloadName,
  extractEventMonogram,
  formatRevealCountdown,
  formatRevealCountdownCompact,
  isAlbumRevealed,
  normalizeAlbumSlug,
  stripEventTitlePrefixes,
} from './helpers'
import { getAlbumFilmPreset } from './imagePipeline'
import type { AlbumErrorCode, AlbumPhoto, PublicAlbumInfo } from './types'
import {
  ALBUM_WALL_MAX_PHOTOS,
  buildAlbumPhotoDeepLinkUrl,
  buildAlbumPublicUrl,
  computePolaroidWallLayout,
  type PolaroidWallSlot,
} from './wallLayout'
import './albumWall.css'

export interface AlbumWallScreenProps {
  slug: string
}

type WallTheme = 'dark' | 'light'

interface SpotlightState {
  photoId: string
  source: 'manual' | 'auto'
}

const POLL_INTERVAL_MS = 15_000
const HUD_IDLE_MS = 3_000
const AUTO_SPOTLIGHT_INTERVAL_MS = 18_000
const AUTO_SPOTLIGHT_DURATION_MS = 7_000
const THEME_STORAGE_KEY = 'pintu_album_wall_theme'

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

function QrCodeCanvas({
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
}

export default function AlbumWallScreen({ slug }: AlbumWallScreenProps) {
  const normalizedSlug = useMemo(() => normalizeAlbumSlug(slug), [slug])

  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<{ code: AlbumErrorCode; message: string } | null>(null)
  const [album, setAlbum] = useState<PublicAlbumInfo | null>(null)
  const [wallSlots, setWallSlots] = useState<PolaroidWallSlot<AlbumPhoto>[]>([])
  const [arrivedIds, setArrivedIds] = useState<Set<string>>(() => new Set())
  const [reloadNonce, setReloadNonce] = useState(0)

  // Paginasi ringan bila album memiliki >30 foto (DOM tetap maksimal 30 Polaroid)
  const [pageIndex, setPageIndex] = useState(0)
  const [pageHasMore, setPageHasMore] = useState(false)
  const [pageNextCursor, setPageNextCursor] = useState<string | null>(null)
  const [cursorHistory, setCursorHistory] = useState<(string | null)[]>([null])
  const [pageLoading, setPageLoading] = useState(false)
  const [hasNewerUpdates, setHasNewerUpdates] = useState(false)

  // Modal Spotlight Zoom + kontrol Kiosk HUD
  const [spotlight, setSpotlight] = useState<SpotlightState | null>(null)
  const [autoSpotlight, setAutoSpotlight] = useState(false)
  const [showWishes, setShowWishes] = useState(true)
  const [theme, setTheme] = useState<WallTheme>(() => readSavedWallTheme())
  const [isFullscreen, setIsFullscreen] = useState(false)
  const [hudVisible, setHudVisible] = useState(true)
  const [nowMs, setNowMs] = useState(() => Date.now())

  // Langganan langsung ucapan yang disetujui admin (Realtime + Broadcast)
  const { wishes: approvedWishes, refresh: refreshWishes } = useLiveApprovedWishes(
    album?.config.eventId,
    Boolean(album?.config.eventId),
  )
  const refreshWishesRef = useRef(refreshWishes)
  refreshWishesRef.current = refreshWishes

  // Ref penjaga siklus & urutan permintaan agar respons lambat tidak pernah menimpa state terbaru
  const mountedRef = useRef(true)
  const activeSlugRef = useRef(normalizedSlug)
  activeSlugRef.current = normalizedSlug
  const pollSeqRef = useRef(0)
  const pageIndexRef = useRef(0)
  pageIndexRef.current = pageIndex
  const hasInitialLoadRef = useRef(false)
  const seenPhotoIdsRef = useRef<Set<string>>(new Set())
  const autoSpotlightQueueRef = useRef<string[]>([])
  const autoSpotlightRotateRef = useRef(0)
  const arrivedTimersRef = useRef<number[]>([])
  const hudTimerRef = useRef<number | null>(null)
  const hudHoverRef = useRef(false)
  const loadedFullIdsRef = useRef<Set<string>>(new Set())
  const latestTotalPhotosRef = useRef(0)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      if (hudTimerRef.current !== null) window.clearTimeout(hudTimerRef.current)
      for (const id of arrivedTimersRef.current) window.clearTimeout(id)
      arrivedTimersRef.current = []
    }
  }, [])

  // Selaraskan warna dokumen & judul halaman dengan tema dinding proyektor
  const eventTitle = useMemo(() => {
    if (!album) return 'Album Acara'
    return album.event.coupleNames?.trim() || album.event.name.trim() || 'Album Acara'
  }, [album])

  const conciseTitle = useMemo(() => {
    return stripEventTitlePrefixes(eventTitle) || eventTitle
  }, [eventTitle])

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

  // HUD sudut kanan atas memudar otomatis setelah 3 detik tanpa gerak penunjuk
  const pokeHud = useCallback(() => {
    setHudVisible(true)
    if (hudTimerRef.current !== null) window.clearTimeout(hudTimerRef.current)
    hudTimerRef.current = window.setTimeout(() => {
      if (!hudHoverRef.current) {
        setHudVisible(false)
      }
    }, HUD_IDLE_MS)
  }, [])

  useEffect(() => {
    pokeHud()
    return () => {
      if (hudTimerRef.current !== null) window.clearTimeout(hudTimerRef.current)
    }
  }, [pokeHud])

  const markArrivedPhotos = useCallback((ids: readonly string[]) => {
    if (ids.length === 0) return
    setArrivedIds((prev) => {
      const next = new Set(prev)
      for (const id of ids) next.add(id)
      return next
    })
    const timer = window.setTimeout(() => {
      if (!mountedRef.current) return
      setArrivedIds((prev) => {
        let changed = false
        const next = new Set(prev)
        for (const id of ids) {
          if (next.delete(id)) changed = true
        }
        return changed ? next : prev
      })
    }, 900)
    arrivedTimersRef.current.push(timer)
  }, [])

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
        // Saat polling berkala gagal karena gangguan sinyal sementara, pertahankan foto di layar.
        if (opts.isInitial || !hasInitialLoadRef.current) {
          setLoadError({ code: albumRes.code, message: albumRes.message })
        }
        return
      }

      setLoadError(null)
      setAlbum(albumRes.data)

      const isViewingFirstPage = requestedCursor === null
      if (isViewingFirstPage) {
        latestTotalPhotosRef.current = albumRes.data.totalPhotos
      } else if (albumRes.data.totalPhotos > latestTotalPhotosRef.current) {
        setHasNewerUpdates(true)
      }

      const canShowPhotos = albumRes.data.isRevealed && albumRes.data.config.guestCanViewAll
      if (!canShowPhotos) {
        hasInitialLoadRef.current = true
        setWallSlots([])
        setPageHasMore(false)
        setPageNextCursor(null)
        return
      }

      if (!photosRes.ok) {
        return
      }

      const incomingItems = photosRes.data.items.slice(0, ALBUM_WALL_MAX_PHOTOS)

      if (!hasInitialLoadRef.current) {
        hasInitialLoadRef.current = true
        for (const item of incomingItems) seenPhotoIdsRef.current.add(item.id)
      } else if (isViewingFirstPage) {
        const freshIds: string[] = []
        for (const item of incomingItems) {
          if (!seenPhotoIdsRef.current.has(item.id)) {
            seenPhotoIdsRef.current.add(item.id)
            freshIds.push(item.id)
          }
        }
        if (freshIds.length > 0) {
          if (pageIndexRef.current === 0) {
            markArrivedPhotos(freshIds)
            autoSpotlightQueueRef.current = [
              ...freshIds,
              ...autoSpotlightQueueRef.current.filter((id) => !freshIds.includes(id)),
            ].slice(0, 12)
          } else {
            setHasNewerUpdates(true)
          }
        }
      }

      setPageHasMore(photosRes.data.hasMore)
      setPageNextCursor(photosRes.data.nextCursor)
      setWallSlots((prevSlots) => {
        if (opts.resetPositions) {
          return computePolaroidWallLayout(incomingItems, { maxItems: ALBUM_WALL_MAX_PHOTOS })
        }
        const prevMap = new Map<string, number>()
        for (const slot of prevSlots) prevMap.set(slot.photo.id, slot.cellIndex)
        return computePolaroidWallLayout(incomingItems, {
          maxItems: ALBUM_WALL_MAX_PHOTOS,
          previousCellById: prevMap,
        })
      })
    },
    [markArrivedPhotos, normalizedSlug],
  )

  // Reset state & muat awal setiap kali slug atau reloadNonce berubah
  useEffect(() => {
    pollSeqRef.current += 1
    hasInitialLoadRef.current = false
    seenPhotoIdsRef.current = new Set()
    autoSpotlightQueueRef.current = []
    autoSpotlightRotateRef.current = 0
    latestTotalPhotosRef.current = 0
    setLoading(true)
    setLoadError(null)
    setAlbum(null)
    setWallSlots([])
    setArrivedIds(new Set())
    setSpotlight(null)
    setPageIndex(0)
    setPageHasMore(false)
    setPageNextCursor(null)
    setCursorHistory([null])
    setHasNewerUpdates(false)

    void fetchWallSnapshot({ isInitial: true, cursor: null, resetPositions: true })
  }, [fetchWallSnapshot, normalizedSlug, reloadNonce])

  // Polling 15 detik ketat berbasis visibilitas dokumen (`document.visibilityState === 'visible'`)
  useEffect(() => {
    if (!normalizedSlug || typeof document === 'undefined') return

    let intervalId: number | null = null

    const runPoll = () => {
      if (document.visibilityState !== 'visible') return
      const activeCursor = pageIndexRef.current === 0 ? null : cursorHistory[pageIndexRef.current] ?? null
      void fetchWallSnapshot({ cursor: activeCursor })
      void refreshWishesRef.current()
    }

    const startPolling = () => {
      if (intervalId !== null) return
      intervalId = window.setInterval(runPoll, POLL_INTERVAL_MS)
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
  }, [cursorHistory, fetchWallSnapshot, normalizedSlug])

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
    if (!spotlight) return -1
    return wallSlots.findIndex((s) => s.photo.id === spotlight.photoId)
  }, [spotlight, wallSlots])

  useEffect(() => {
    if (spotlight && spotlightIndex === -1) {
      setSpotlight(null)
    }
  }, [spotlight, spotlightIndex])

  // Auto-Sorot: sorot Polaroid baru atau bergilir selama 7 detik setiap 18 detik
  // Jeda otomatis jika seseorang membuka/berinteraksi secara manual atau tab disembunyikan.
  useEffect(() => {
    if (!autoSpotlight || !canDisplayBoard || wallSlots.length === 0) return
    if (spotlight?.source === 'manual') return

    if (spotlight?.source === 'auto') {
      const closeTimer = window.setTimeout(() => {
        setSpotlight((prev) => (prev?.source === 'auto' ? null : prev))
      }, AUTO_SPOTLIGHT_DURATION_MS)
      return () => window.clearTimeout(closeTimer)
    }

    const openTimer = window.setTimeout(() => {
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return
      if (wallSlots.length === 0) return

      let chosenId: string | null = null
      while (autoSpotlightQueueRef.current.length > 0 && !chosenId) {
        const candidate = autoSpotlightQueueRef.current.shift() ?? null
        if (candidate && wallSlots.some((s) => s.photo.id === candidate)) {
          chosenId = candidate
        }
      }

      if (!chosenId) {
        const idx = autoSpotlightRotateRef.current % wallSlots.length
        autoSpotlightRotateRef.current = idx + 1
        chosenId = wallSlots[idx]?.photo.id ?? null
      }

      if (chosenId) {
        setSpotlight({ photoId: chosenId, source: 'auto' })
      }
    }, AUTO_SPOTLIGHT_INTERVAL_MS)

    return () => window.clearTimeout(openTimer)
  }, [autoSpotlight, canDisplayBoard, spotlight, wallSlots])

  const handleOpenPolaroid = useCallback((photoId: string) => {
    setSpotlight({ photoId, source: 'manual' })
  }, [])

  const handleStepSpotlight = useCallback(
    (delta: -1 | 1) => {
      if (spotlightIndex < 0) return
      const nextIdx = spotlightIndex + delta
      if (nextIdx < 0 || nextIdx >= wallSlots.length) return
      setSpotlight({ photoId: wallSlots[nextIdx].photo.id, source: 'manual' })
    },
    [spotlightIndex, wallSlots],
  )

  const handlePromoteSpotlightManual = useCallback(() => {
    setSpotlight((prev) => (prev && prev.source === 'auto' ? { ...prev, source: 'manual' } : prev))
  }, [])

  const handleCloseSpotlight = useCallback(() => {
    setSpotlight(null)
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
      // Browser/kiosk tertentu dapat membatasi API layar penuh; abaikan secara tenang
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
    void fetchWallSnapshot({ cursor: pageNextCursor, resetPositions: true })
  }

  const handlePrevBatch = () => {
    if (pageIndex <= 0 || pageLoading) return
    const prevIdx = pageIndex - 1
    const targetCursor = cursorHistory[prevIdx] ?? null
    setPageLoading(true)
    setPageIndex(prevIdx)
    if (prevIdx === 0) setHasNewerUpdates(false)
    void fetchWallSnapshot({ cursor: targetCursor, resetPositions: true })
  }

  const handleJumpLatestBatch = () => {
    if (pageLoading) return
    setPageLoading(true)
    setPageIndex(0)
    setCursorHistory([null])
    setHasNewerUpdates(false)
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
    wallSlots.length <= 6 ? 'sparse' : wallSlots.length <= 15 ? 'medium' : 'full'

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

  const activeSpotlightSlot = spotlightIndex >= 0 ? wallSlots[spotlightIndex] : null
  const showPagination =
    canDisplayBoard && (pageIndex > 0 || pageHasMore || album.totalPhotos > ALBUM_WALL_MAX_PHOTOS)
  const batchStart = pageIndex * ALBUM_WALL_MAX_PHOTOS + 1
  const batchEnd = batchStart + Math.max(0, wallSlots.length - 1)

  return (
    <div
      data-wall-theme={theme}
      onPointerMove={pokeHud}
      onPointerDown={pokeHud}
      className="album-wall-root relative flex h-dvh w-screen flex-col overflow-y-auto overflow-x-hidden select-none min-[900px]:flex-row min-[900px]:overflow-hidden"
    >
      {/* ==================== SIDEBAR EDITORIAL KIRI (~27%) ==================== */}
      <aside
        aria-label="Informasi Album Acara & Kode QR"
        className="relative z-10 flex shrink-0 flex-col justify-between gap-4 border-b border-[color:var(--wall-hairline)] bg-[color:var(--wall-bg)] px-5 py-5 min-[900px]:h-full min-[900px]:w-[27%] min-[900px]:min-w-[290px] min-[900px]:max-w-[380px] min-[900px]:gap-3 min-[900px]:border-b-0 min-[900px]:border-r min-[900px]:px-6 min-[900px]:py-5 xl:px-7 xl:py-6"
      >
        {/* 1. Foto Sampul Berbingkai atau Monogram Fraunces */}
        <div className="mx-auto w-full max-w-[320px] min-[900px]:max-w-none">
          <div className="relative aspect-[16/10] w-full overflow-hidden rounded-2xl border border-[color:var(--wall-hairline)] bg-[color:var(--wall-surface)] min-[900px]:max-h-[21dvh]">
            {coverUrl ? (
              <img
                src={coverUrl}
                alt={`Sampul ${conciseTitle}`}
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

          {/* 3 Sel Statistik Berbatas Garis Rambut */}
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

      {/* ==================== PAPAN POLAROID INTERAKTIF KANAN (~73%) ==================== */}
      <main
        aria-label="Papan Polaroid Album Acara"
        data-density={boardDensity}
        className="album-wall-board relative min-h-[60dvh] flex-1 min-[900px]:h-full min-[900px]:min-h-0 min-[900px]:overflow-hidden"
      >
        {/* Status 1: Pra-Reveal (Terkunci dengan hitung mundur) */}
        {!effectiveRevealed ? (
          <div className="album-wall-initial-in flex h-full w-full items-center justify-center p-6 lg:p-12">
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
                Pindai kode QR di sisi kiri untuk terus mengabadikan momen sebelum galeri dibuka.
              </p>
            </div>
          </div>
        ) : !album.config.guestCanViewAll ? (
          /* Status 2: Galeri bersama disetel privat oleh host */
          <div className="album-wall-initial-in flex h-full w-full items-center justify-center p-6 lg:p-12">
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
        ) : wallSlots.length === 0 ? (
          /* Status 3: Belum ada foto yang diunggah */
          <div className="album-wall-initial-in flex h-full w-full items-center justify-center p-6 lg:p-12">
            <div className="w-full max-w-md rounded-3xl border border-[color:var(--wall-hairline)] bg-[color:var(--wall-surface)] px-8 py-10 text-center">
              <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-full border border-[color:var(--wall-hairline-strong)] bg-[color:var(--wall-accent-soft)] text-[color:var(--wall-accent)]">
                <Camera size={22} aria-hidden />
              </span>
              <h2 className="mt-4 font-display text-2xl italic font-normal leading-snug text-[color:var(--wall-ink)]">
                Jadilah yang pertama mengisi dinding kenangan
              </h2>
              <p className="mt-2.5 text-sm leading-relaxed text-[color:var(--wall-ink-muted)]">
                Pindai kode QR di sisi kiri dengan kamera HP untuk memotret atau mengunggah momen
                pertama dari acara ini.
              </p>
            </div>
          </div>
        ) : (
          /* Status 4: Sebaran Polaroid deterministik (maksimal 30 kartu) */
          <div className="album-wall-initial-in grid grid-cols-2 gap-4 p-5 sm:grid-cols-3 min-[900px]:block min-[900px]:h-full min-[900px]:w-full min-[900px]:p-0">
            {wallSlots.map((slot) => (
              <PolaroidCard
                key={slot.photo.id}
                slot={slot}
                isNewlyArrived={arrivedIds.has(slot.photo.id)}
                onSelect={handleOpenPolaroid}
              />
            ))}
          </div>
        )}

        {/* Pemberitahuan halus ketika berada di halaman lama namun ada foto baru masuk */}
        {hasNewerUpdates && pageIndex > 0 && (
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

        {/* Bubble Wishes langsung dari ucapan yang disetujui admin */}
        {showWishes && (
          <BubbleWishesOverlay
            wishes={approvedWishes}
            theme={theme}
            position="bottom-right"
            hidden={Boolean(spotlight)}
          />
        )}

        {/* ==================== HUD KIOSK SUDUT KANAN ATAS (AUTO-HIDE 3 DETIK) ==================== */}
        <div
          data-visible={hudVisible ? 'true' : 'false'}
          onMouseEnter={() => {
            hudHoverRef.current = true
            setHudVisible(true)
            if (hudTimerRef.current !== null) window.clearTimeout(hudTimerRef.current)
          }}
          onMouseLeave={() => {
            hudHoverRef.current = false
            pokeHud()
          }}
          className="album-wall-hud fixed right-4 top-4 z-50 flex flex-wrap items-center justify-end gap-1.5"
        >
          <div
            role="toolbar"
            aria-label="Kontrol layar proyektor"
            className="flex items-center gap-1 rounded-full border border-[color:var(--wall-hairline)] bg-[color:var(--wall-surface)] p-1 shadow-[0_10px_28px_-8px_rgba(0,0,0,0.45)]"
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

            {/* 1. Auto-Sorot */}
            <button
              type="button"
              aria-pressed={autoSpotlight}
              disabled={!canDisplayBoard}
              onClick={() => setAutoSpotlight((v) => !v)}
              title="Sorot foto baru atau bergilir otomatis setiap 18 detik"
              className={`album-wall-press inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-xs font-semibold disabled:pointer-events-none disabled:opacity-40 ${
                autoSpotlight
                  ? 'bg-[color:var(--wall-accent)] text-[color:var(--wall-accent-ink)]'
                  : 'text-[color:var(--wall-ink-soft)] hover:bg-[color:var(--wall-surface-elevated)] hover:text-[color:var(--wall-ink)]'
              }`}
            >
              <Sparkles size={13} aria-hidden />
              <span>Auto-Sorot</span>
            </button>

            {/* 1b. Bubble Wishes */}
            <button
              type="button"
              aria-pressed={showWishes}
              onClick={() => setShowWishes((v) => !v)}
              title={showWishes ? 'Sembunyikan Bubble Wishes' : 'Tampilkan Bubble Wishes'}
              className={`album-wall-press inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-xs font-semibold ${
                showWishes
                  ? 'bg-[color:var(--wall-accent)] text-[color:var(--wall-accent-ink)]'
                  : 'text-[color:var(--wall-ink-soft)] hover:bg-[color:var(--wall-surface-elevated)] hover:text-[color:var(--wall-ink)]'
              }`}
            >
              <MessageSquareHeart size={13} aria-hidden />
              <span>Ucapan</span>
            </button>

            {/* 2. Tema (Mode Gelap Ballroom ↔ Mode Terang Siang) */}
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

            {/* 3. Layar Penuh */}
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
      </main>

      {/* ==================== MODAL SPOTLIGHT ZOOM + QR UNDUH PER FOTO ==================== */}
      {activeSpotlightSlot && spotlight && (
        <SpotlightZoomModal
          photo={activeSpotlightSlot.photo}
          index={spotlightIndex}
          total={wallSlots.length}
          slug={resolvedSlug}
          origin={origin}
          isAutoMode={spotlight.source === 'auto'}
          prevPhoto={spotlightIndex > 0 ? wallSlots[spotlightIndex - 1]?.photo ?? null : null}
          nextPhoto={
            spotlightIndex < wallSlots.length - 1
              ? wallSlots[spotlightIndex + 1]?.photo ?? null
              : null
          }
          isInitiallyLoaded={loadedFullIdsRef.current.has(activeSpotlightSlot.photo.id)}
          onMarkFullLoaded={(id) => {
            loadedFullIdsRef.current.add(id)
          }}
          onPrev={() => handleStepSpotlight(-1)}
          onNext={() => handleStepSpotlight(1)}
          onInteract={handlePromoteSpotlightManual}
          onClose={handleCloseSpotlight}
        />
      )}
    </div>
  )
}

/** Satu cetakan Polaroid di atas papan: hanya memuat `thumbPath` untuk menjaga memori GPU tetap datar. */
function PolaroidCard({
  slot,
  isNewlyArrived,
  onSelect,
}: {
  slot: PolaroidWallSlot<AlbumPhoto>
  isNewlyArrived: boolean
  onSelect: (photoId: string) => void
}) {
  const thumbUrl = safePublicAssetUrl(slot.photo.thumbPath)

  return (
    <button
      type="button"
      onClick={() => onSelect(slot.photo.id)}
      aria-label={`Perbesar foto dari ${slot.photo.participantName}`}
      style={{
        left: `${slot.xPct}%`,
        top: `${slot.yPct}%`,
        zIndex: slot.zIndex,
        transform: `translate3d(-50%, -50%, 0) rotate(${slot.rotationDeg}deg)`,
      }}
      className="album-wall-polaroid-btn group block w-full cursor-pointer rounded-[4px] text-left max-[899px]:!static max-[899px]:!transform-none"
    >
      <div
        className={`album-wall-polaroid-inner ${
          isNewlyArrived ? 'album-wall-polaroid-arrive' : ''
        }`}
      >
        <div className="album-wall-polaroid-frame rounded-[3px] p-[6%] pb-[8%]">
          <div className="relative aspect-square w-full overflow-hidden bg-[#E5DDD2]">
            {thumbUrl ? (
              <img
                src={thumbUrl}
                alt={`Foto oleh ${slot.photo.participantName}`}
                loading="lazy"
                decoding="async"
                draggable={false}
                className="h-full w-full object-cover"
              />
            ) : (
              <div className="flex h-full w-full items-center justify-center text-xs text-[#6C645D]">
                Foto
              </div>
            )}
          </div>
          <p className="mt-[6.5%] truncate px-0.5 text-center font-display text-xs italic font-normal leading-tight tracking-[-0.01em] text-[#221F1C] min-[900px]:text-[clamp(11px,1.18cqw,15px)]">
            {slot.photo.participantName}
          </p>
        </div>
      </div>
    </button>
  )
}

/** Modal Spotlight Zoom terpusat: Polaroid besar (crossfade thumb -> HD) + kartu QR unduh per foto. */
function SpotlightZoomModal({
  photo,
  index,
  total,
  slug,
  origin,
  isAutoMode,
  prevPhoto,
  nextPhoto,
  isInitiallyLoaded,
  onMarkFullLoaded,
  onPrev,
  onNext,
  onInteract,
  onClose,
}: {
  photo: AlbumPhoto
  index: number
  total: number
  slug: string
  origin: string
  isAutoMode: boolean
  prevPhoto: AlbumPhoto | null
  nextPhoto: AlbumPhoto | null
  isInitiallyLoaded: boolean
  onMarkFullLoaded: (photoId: string) => void
  onPrev: () => void
  onNext: () => void
  onInteract: () => void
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
  const preset = useMemo(() => getAlbumFilmPreset(photo.filterUsed), [photo.filterUsed])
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
    onInteract()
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
      aria-label={`Sorotan foto oleh ${photo.participantName}`}
      onClick={handleBackdropClick}
      className="album-wall-scrim fixed inset-0 z-[90] flex items-center justify-center overflow-y-auto p-4 sm:p-6 lg:p-10"
    >
      <div
        onClick={(e) => {
          e.stopPropagation()
          onInteract()
        }}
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
              <span className="inline-flex items-center rounded-full border border-[#D8CEC2] bg-[#F2ECE3] px-2.5 py-0.5 text-[11px] font-semibold text-[#3C3631]">
                {preset.label}
              </span>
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
              {isAutoMode && (
                <p className="mt-0.5 text-[11px] font-medium text-[color:var(--wall-accent)]">
                  Auto-Sorot · ketuk kartu untuk menahan
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Tutup sorotan foto"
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
