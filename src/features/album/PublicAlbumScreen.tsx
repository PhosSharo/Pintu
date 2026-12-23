/**
 * Layar tamu publik Album Acara (`/a/:slug`) — Pinterest × Instagram Quiet-Luxury Wedding Album.
 *
 * - Palet gading hangat + hijau sage Pintu (`bg-canvas`, `bg-surface`, `border-line`,
 *   `bg-primary-solid`), dengan dock pill melayang hijau hutan gelap (`#1F2A24`) dan tombol `+`
 *   gading hangat; latar gelap murni hanya di `AlbumLightbox` dan `AlbumCameraView`.
 * - Foto langsung tampil di atas lipatan dalam galeri Pinterest Masonry (default ponsel & desktop)
 *   atau aliran editorial `Feed` yang lapang melalui tab indikator titik tanpa bingkai berat.
 * - Penjaga urutan permintaan (`reqSeq`) di setiap fetch asinkron agar respons lambat dari
 *   slug sebelumnya tidak pernah menimpa album yang baru dibuka.
 */
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type FormEvent,
  type ReactNode,
} from 'react'
import {
  AlertCircle,
  Archive,
  Camera,
  CheckSquare,
  Clock,
  Download,
  Film,
  Images,
  Info,
  LayoutGrid,
  Loader2,
  Lock,
  Plus,
  RefreshCw,
  RotateCcw,
  Rows3,
  Square,
  User,
  WifiOff,
  X,
} from 'lucide-react'
import '@fontsource-variable/fraunces/wght-italic.css'
import { albumStorage } from '../../data/albumStorage'
import { formatDate, initials } from '../../lib/format'
import {
  deleteOwnAlbumPhoto,
  fetchPublicAlbum,
  fetchPublicAlbumPhotos,
  joinPublicAlbum,
} from './albumApi'
import AlbumCameraView from './AlbumCameraView'
import AlbumInfoSheet, {
  MOBILE_ZIP_PHOTO_LIMIT,
  type ZipProgressBannerState,
} from './AlbumInfoSheet'
import AlbumLightbox from './AlbumLightbox'
import AlbumPhotoFeed from './AlbumPhotoFeed'
import AlbumPostSheet from './AlbumPostSheet'
import {
  extractEventMonogram,
  formatRevealCountdown,
  formatRevealCountdownCompact,
  getContributorShortName,
  getOrCreateAlbumDeviceToken,
  isAlbumRevealed,
  normalizeAlbumSlug,
  readAlbumViewMode,
  remainingQuota,
  stripEventTitlePrefixes,
  writeAlbumViewMode,
  type AlbumViewMode,
} from './helpers'
import { getAlbumFilmPreset } from './imagePipeline'
import type {
  AlbumErrorCode,
  AlbumFilterId,
  AlbumPhoto,
  PublicAlbumInfo,
} from './types'
import { useAlbumUploadQueue } from './useAlbumUploadQueue'
import './album.css'

export interface PublicAlbumScreenProps {
  slug: string
  inviteToken?: string | null
}

type ActiveFilter =
  | { kind: 'all' }
  | { kind: 'mine' }
  | { kind: 'contributor'; participantId: string }

function safePublicAssetUrl(relativePath: string | null | undefined): string | null {
  if (!relativePath) return null
  try {
    const url = albumStorage.getPublicUrl(relativePath)
    return url || null
  } catch {
    return null
  }
}

function formatRevealScheduleLabel(iso: string | null): string | null {
  if (!iso) return null
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return null
  const datePart = date.toLocaleDateString('id-ID', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  })
  const timePart = date.toLocaleTimeString('id-ID', {
    hour: '2-digit',
    minute: '2-digit',
  })
  return `${datePart}, pukul ${timePart}`
}

function formatCountdownPhrase(revealAt: string | null | undefined, nowMs: number): string {
  if (!revealAt || Number.isNaN(Date.parse(revealAt))) {
    return 'Jadwal buka galeri bersama belum ditentukan.'
  }
  const raw = formatRevealCountdown(revealAt, nowMs)
  if (raw === 'Sudah terbuka') return 'Galeri bersama sudah terbuka.'
  const trimmed = raw.replace(/\s+lagi$/i, '').toLowerCase()
  return `Foto semua tamu terbuka dalam ${trimmed}`
}

export default function PublicAlbumScreen({ slug, inviteToken = null }: PublicAlbumScreenProps) {
  const normalizedSlug = useMemo(() => normalizeAlbumSlug(slug), [slug])
  const deviceToken = useMemo(() => getOrCreateAlbumDeviceToken(normalizedSlug), [normalizedSlug])

  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<{ code: AlbumErrorCode; message: string } | null>(null)
  const [album, setAlbum] = useState<PublicAlbumInfo | null>(null)
  const [reloadNonce, setReloadNonce] = useState(0)

  // Onboarding 1 langkah
  const [guestNameInput, setGuestNameInput] = useState('')
  const [joinBusy, setJoinBusy] = useState(false)
  const [joinError, setJoinError] = useState<string | null>(null)

  // Foto milik sendiri (`scope = 'mine'`)
  const [myPhotos, setMyPhotos] = useState<AlbumPhoto[]>([])
  const [myPhotosLoading, setMyPhotosLoading] = useState(false)
  const [myPhotosError, setMyPhotosError] = useState<string | null>(null)
  const [myPhotosCursor, setMyPhotosCursor] = useState<string | null>(null)
  const [myPhotosHasMore, setMyPhotosHasMore] = useState(false)
  const [loadingMoreMine, setLoadingMoreMine] = useState(false)

  // Galeri bersama (`scope = 'all'`) pasca-reveal
  const [sharedPhotos, setSharedPhotos] = useState<AlbumPhoto[]>([])
  const [sharedPhotosLoading, setSharedPhotosLoading] = useState(false)
  const [sharedPhotosError, setSharedPhotosError] = useState<string | null>(null)
  const [sharedPhotosCursor, setSharedPhotosCursor] = useState<string | null>(null)
  const [sharedPhotosHasMore, setSharedPhotosHasMore] = useState(false)
  const [loadingMoreShared, setLoadingMoreShared] = useState(false)

  // Mode tampilan (Masonry default / Feed editorial) & filter aktif
  const [viewMode, setViewMode] = useState<AlbumViewMode>(() => readAlbumViewMode())
  const [activeFilter, setActiveFilter] = useState<ActiveFilter>({ kind: 'all' })

  // Multi-pilih desktop & ZIP
  const [selectMode, setSelectMode] = useState(false)
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set())
  const [zipProgress, setZipProgress] = useState<ZipProgressBannerState | null>(null)
  const [mobileZipWarningOpen, setMobileZipWarningOpen] = useState(false)

  // Lembar / overlay interaktif
  const [selectedFilter, setSelectedFilter] = useState<AlbumFilterId>('warm')
  const [postSheetOpen, setPostSheetOpen] = useState(false)
  const [infoSheetOpen, setInfoSheetOpen] = useState(false)
  const [cameraOpen, setCameraOpen] = useState(false)
  const [lightboxState, setLightboxState] = useState<{
    photos: AlbumPhoto[]
    index: number
  } | null>(null)

  // Drag-and-drop jendela desktop & pemberitahuan singkat
  const [windowDragActive, setWindowDragActive] = useState(false)
  const [bannerNotice, setBannerNotice] = useState<{
    tone: 'neutral' | 'warn' | 'success'
    text: string
  } | null>(null)
  const [nowMs, setNowMs] = useState(() => Date.now())

  const scrollContainerRef = useRef<HTMLDivElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const nativeCameraRef = useRef<HTMLInputElement>(null)
  const dragDepthRef = useRef(0)
  const noticeTimerRef = useRef<number | null>(null)
  const zipAbortRef = useRef<AbortController | null>(null)
  const autoRevealRetryTimerRef = useRef<number | null>(null)
  const autoRevealStateRef = useRef<{ key: string; attempts: number; inFlight: boolean }>({
    key: '',
    attempts: 0,
    inFlight: false,
  })

  // Penjaga urutan permintaan agar respons lambat dari slug/permintaan lama tidak pernah menimpa state baru
  const mountedRef = useRef(true)
  const activeSlugRef = useRef(normalizedSlug)
  activeSlugRef.current = normalizedSlug
  const activeEventIdRef = useRef<string | null>(null)
  activeEventIdRef.current = album?.config.eventId ?? null
  const albumReqSeqRef = useRef(0)
  const myPhotosReqSeqRef = useRef(0)
  const sharedPhotosReqSeqRef = useRef(0)

  const pushBanner = useCallback(
    (text: string, tone: 'neutral' | 'warn' | 'success' = 'neutral') => {
      setBannerNotice({ tone, text })
      if (noticeTimerRef.current !== null) window.clearTimeout(noticeTimerRef.current)
      noticeTimerRef.current = window.setTimeout(() => {
        setBannerNotice(null)
      }, 4000)
    },
    [],
  )

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      if (noticeTimerRef.current !== null) window.clearTimeout(noticeTimerRef.current)
      if (autoRevealRetryTimerRef.current !== null) {
        window.clearTimeout(autoRevealRetryTimerRef.current)
      }
      zipAbortRef.current?.abort()
      zipAbortRef.current = null
    }
  }, [])

  // Selaraskan warna dokumen ke gading hangat Pintu.
  useEffect(() => {
    const htmlEl = document.documentElement
    const bodyEl = document.body
    const themeMeta = document.querySelector('meta[name="theme-color"]')

    const prevHtmlBg = htmlEl.style.backgroundColor
    const prevHtmlScheme = htmlEl.style.colorScheme
    const prevBodyBg = bodyEl.style.backgroundColor
    const prevThemeColor = themeMeta?.getAttribute('content') ?? null
    const prevTitle = document.title

    htmlEl.style.backgroundColor = '#FAF7F4'
    htmlEl.style.colorScheme = 'light'
    bodyEl.style.backgroundColor = '#FAF7F4'
    if (themeMeta) themeMeta.setAttribute('content', '#FAF7F4')

    return () => {
      htmlEl.style.backgroundColor = prevHtmlBg
      htmlEl.style.colorScheme = prevHtmlScheme
      bodyEl.style.backgroundColor = prevBodyBg
      if (themeMeta && prevThemeColor !== null) {
        themeMeta.setAttribute('content', prevThemeColor)
      }
      document.title = prevTitle
    }
  }, [])

  const eventTitle = useMemo(() => {
    if (!album) return 'Album Acara'
    return album.event.coupleNames?.trim() || album.event.name.trim() || 'Album Acara'
  }, [album])

  const conciseTitle = useMemo(() => {
    return stripEventTitlePrefixes(eventTitle) || eventTitle
  }, [eventTitle])

  useEffect(() => {
    if (!album) return
    document.title = `${conciseTitle} — Album Acara`
  }, [album, conciseTitle])

  // Muat informasi album publik berdasarkan slug ternormalisasi + penjaga sequence.
  useEffect(() => {
    let cancelled = false
    const reqSeq = ++albumReqSeqRef.current
    const targetSlug = normalizedSlug

    // Batalkan permintaan foto & ZIP yang tersisa dari slug sebelumnya.
    myPhotosReqSeqRef.current += 1
    sharedPhotosReqSeqRef.current += 1
    zipAbortRef.current?.abort()
    zipAbortRef.current = null
    setZipProgress(null)
    setMobileZipWarningOpen(false)

    setLoading(true)
    setLoadError(null)
    setAlbum(null)
    setGuestNameInput('')
    setMyPhotos([])
    setMyPhotosCursor(null)
    setMyPhotosHasMore(false)
    setMyPhotosError(null)
    setSharedPhotos([])
    setSharedPhotosCursor(null)
    setSharedPhotosHasMore(false)
    setSharedPhotosError(null)
    setActiveFilter({ kind: 'all' })
    setSelectMode(false)
    setSelectedIds(new Set())
    setLightboxState(null)
    setPostSheetOpen(false)
    setInfoSheetOpen(false)
    setCameraOpen(false)
    setJoinError(null)
    autoRevealStateRef.current = { key: '', attempts: 0, inFlight: false }

    void fetchPublicAlbum({ slug: targetSlug, deviceToken, inviteToken }).then((res) => {
      if (cancelled || !mountedRef.current || albumReqSeqRef.current !== reqSeq) return
      if (activeSlugRef.current !== targetSlug) return

      setLoading(false)
      if (!res.ok) {
        setLoadError({ code: res.code, message: res.message })
        return
      }
      setAlbum(res.data)
      setSelectedFilter(res.data.config.defaultFilter)
      setGuestNameInput((prev) => {
        if (prev.trim()) return prev
        return res.data.prefillGuestName ?? ''
      })
    })

    return () => {
      cancelled = true
    }
  }, [normalizedSlug, deviceToken, inviteToken, reloadNonce])

  const participantId = album?.participant?.id ?? null
  const resolvedSlug = album?.config.slug ?? null
  const revealMode = album?.config.revealMode ?? null
  const revealAt = album?.config.revealAt ?? null
  const serverRevealed = album?.isRevealed ?? false
  const guestCanViewAll = album?.config.guestCanViewAll ?? false

  // Muat Roll milik tamu sendiri (terjaga oleh reqSeq).
  const loadMyPhotos = useCallback(async () => {
    if (!resolvedSlug || !participantId) return
    const reqSeq = ++myPhotosReqSeqRef.current
    const targetSlug = resolvedSlug

    setMyPhotosLoading(true)
    setMyPhotosError(null)
    const res = await fetchPublicAlbumPhotos({
      slug: targetSlug,
      deviceToken,
      scope: 'mine',
      limit: 48,
    })

    if (!mountedRef.current || myPhotosReqSeqRef.current !== reqSeq) return
    setMyPhotosLoading(false)
    if (!res.ok) {
      setMyPhotosError(res.message)
      return
    }
    setMyPhotos(res.data.items)
    setMyPhotosCursor(res.data.nextCursor)
    setMyPhotosHasMore(res.data.hasMore)
  }, [deviceToken, participantId, resolvedSlug])

  useEffect(() => {
    if (!resolvedSlug || !participantId) return
    void loadMyPhotos()
  }, [loadMyPhotos, participantId, resolvedSlug])

  // Muat galeri bersama (`scope = 'all'`, 24 per halaman) saat sudah terbuka & diizinkan.
  const loadSharedPhotos = useCallback(async () => {
    if (!resolvedSlug || !serverRevealed || !guestCanViewAll) return
    const reqSeq = ++sharedPhotosReqSeqRef.current
    const targetSlug = resolvedSlug

    setSharedPhotosLoading(true)
    setSharedPhotosError(null)
    const res = await fetchPublicAlbumPhotos({
      slug: targetSlug,
      deviceToken,
      scope: 'all',
      cursor: null,
      limit: 24,
    })

    if (!mountedRef.current || sharedPhotosReqSeqRef.current !== reqSeq) return
    setSharedPhotosLoading(false)
    if (!res.ok) {
      setSharedPhotosError(res.message)
      return
    }
    setSharedPhotos(res.data.items)
    setSharedPhotosCursor(res.data.nextCursor)
    setSharedPhotosHasMore(res.data.hasMore)
  }, [deviceToken, guestCanViewAll, resolvedSlug, serverRevealed])

  useEffect(() => {
    if (!resolvedSlug || !participantId || !serverRevealed || !guestCanViewAll) return
    void loadSharedPhotos()
  }, [guestCanViewAll, loadSharedPhotos, participantId, resolvedSlug, serverRevealed])

  // Detak jam hitung mundur ringan untuk album terjadwal.
  const revealTargetMs =
    revealMode === 'scheduled' && revealAt ? Date.parse(revealAt) : Number.NaN
  const countdownPending =
    !serverRevealed && !Number.isNaN(revealTargetMs) && nowMs < revealTargetMs
  const isNearReveal = countdownPending && revealTargetMs - nowMs < 120_000

  useEffect(() => {
    if (!countdownPending) return
    const intervalMs = isNearReveal ? 1000 : 15_000
    const id = window.setInterval(() => {
      setNowMs(Date.now())
    }, intervalMs)
    return () => window.clearInterval(id)
  }, [countdownPending, isNearReveal])

  // Buka galeri otomatis begitu hitung mundur menyentuh 0.
  useEffect(() => {
    if (!resolvedSlug || revealMode !== 'scheduled' || !revealAt || serverRevealed) return
    const targetMs = Date.parse(revealAt)
    if (Number.isNaN(targetMs) || nowMs < targetMs) return

    const key = `${resolvedSlug}:${revealAt}`
    const tracker = autoRevealStateRef.current
    if (tracker.key !== key) {
      tracker.key = key
      tracker.attempts = 0
      tracker.inFlight = false
    }
    if (tracker.inFlight || tracker.attempts >= 2) return

    let cancelled = false
    const reqSeq = albumReqSeqRef.current
    tracker.inFlight = true
    tracker.attempts += 1

    const runRevealCheck = async () => {
      const res = await fetchPublicAlbum({
        slug: resolvedSlug,
        deviceToken,
        inviteToken,
      })
      if (cancelled || !mountedRef.current || albumReqSeqRef.current !== reqSeq) return
      tracker.inFlight = false

      if (!res.ok) return
      setAlbum(res.data)
      if (res.data.isRevealed) {
        if (res.data.config.guestCanViewAll) {
          pushBanner('Galeri semua tamu kini sudah terbuka.', 'success')
        }
        return
      }

      if (tracker.attempts < 2) {
        if (autoRevealRetryTimerRef.current !== null) {
          window.clearTimeout(autoRevealRetryTimerRef.current)
        }
        autoRevealRetryTimerRef.current = window.setTimeout(() => {
          setNowMs(Date.now())
        }, 3000)
      }
    }

    void runRevealCheck()
    return () => {
      cancelled = true
      tracker.inFlight = false
    }
  }, [deviceToken, inviteToken, nowMs, pushBanner, revealAt, revealMode, resolvedSlug, serverRevealed])

  const handleLoadMoreSharedPhotos = useCallback(async () => {
    if (!resolvedSlug || !sharedPhotosCursor || loadingMoreShared) return
    const reqSeq = sharedPhotosReqSeqRef.current
    setLoadingMoreShared(true)
    const res = await fetchPublicAlbumPhotos({
      slug: resolvedSlug,
      deviceToken,
      scope: 'all',
      cursor: sharedPhotosCursor,
      limit: 24,
    })
    if (!mountedRef.current || sharedPhotosReqSeqRef.current !== reqSeq) return
    setLoadingMoreShared(false)
    if (!res.ok) {
      pushBanner(res.message, 'warn')
      return
    }
    setSharedPhotos((prev) => {
      const seen = new Set(prev.map((item) => item.id))
      const appended = res.data.items.filter((item) => !seen.has(item.id))
      return [...prev, ...appended]
    })
    setSharedPhotosCursor(res.data.nextCursor)
    setSharedPhotosHasMore(res.data.hasMore)
  }, [deviceToken, loadingMoreShared, pushBanner, resolvedSlug, sharedPhotosCursor])

  const handleLoadMoreMyPhotos = useCallback(async () => {
    if (!resolvedSlug || !myPhotosCursor || loadingMoreMine) return
    const reqSeq = myPhotosReqSeqRef.current
    setLoadingMoreMine(true)
    const res = await fetchPublicAlbumPhotos({
      slug: resolvedSlug,
      deviceToken,
      scope: 'mine',
      cursor: myPhotosCursor,
      limit: 48,
    })
    if (!mountedRef.current || myPhotosReqSeqRef.current !== reqSeq) return
    setLoadingMoreMine(false)
    if (!res.ok) {
      pushBanner(res.message, 'warn')
      return
    }
    setMyPhotos((prev) => {
      const seen = new Set(prev.map((item) => item.id))
      const appended = res.data.items.filter((item) => !seen.has(item.id))
      return [...prev, ...appended]
    })
    setMyPhotosCursor(res.data.nextCursor)
    setMyPhotosHasMore(res.data.hasMore)
  }, [deviceToken, loadingMoreMine, myPhotosCursor, pushBanner, resolvedSlug])

  const handlePhotoUploaded = useCallback((photo: AlbumPhoto, nextPhotoCount: number) => {
    if (!mountedRef.current || activeEventIdRef.current !== photo.eventId) return
    setMyPhotos((prev) => {
      if (prev.some((existing) => existing.id === photo.id)) return prev
      return [photo, ...prev]
    })
    setSharedPhotos((prev) => {
      if (prev.some((existing) => existing.id === photo.id)) return prev
      return [photo, ...prev]
    })
    setAlbum((prev) => {
      if (!prev || prev.config.eventId !== photo.eventId) return prev
      return {
        ...prev,
        totalPhotos: prev.totalPhotos + 1,
        participant: prev.participant
          ? { ...prev.participant, photoCount: nextPhotoCount }
          : prev.participant,
      }
    })
  }, [])

  const uploadQueue = useAlbumUploadQueue({
    slug: album?.config.slug ?? null,
    eventId: album?.config.eventId ?? null,
    deviceToken,
    maxPhotosPerGuest: album?.config.maxPhotosPerGuest ?? 20,
    persistedPhotoCount: album?.participant?.photoCount ?? 0,
    onUploaded: handlePhotoUploaded,
  })

  const handleIncomingFiles = useCallback(
    (files: FileList | readonly File[], filterId: AlbumFilterId) => {
      const summary = uploadQueue.enqueueFiles(files, filterId)

      if (summary.accepted === 0) {
        if (summary.skippedForQuota > 0) {
          pushBanner('Roll kamu sudah penuh. Hapus salah satu foto jika ingin menggantinya.', 'warn')
        } else if (summary.skippedInvalid > 0) {
          pushBanner('Pilih berkas foto (JPG, PNG, WebP, atau HEIC).', 'warn')
        }
        return
      }

      if (summary.skippedForQuota > 0) {
        pushBanner(
          `${summary.accepted} foto diunggah. ${summary.skippedForQuota} foto dilewati karena batas roll.`,
          'warn',
        )
      } else if (summary.skippedInvalid > 0) {
        pushBanner(
          `${summary.accepted} foto diunggah. ${summary.skippedInvalid} berkas bukan gambar dilewati.`,
          'neutral',
        )
      }

      // Gulir ke atas agar foto baru langsung terlihat di puncak galeri.
      scrollContainerRef.current?.scrollTo({ top: 0, behavior: 'smooth' })
    },
    [pushBanner, uploadQueue],
  )

  const handleJoinSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    if (!album || joinBusy) return

    const cleanName = guestNameInput.trim()
    if (!cleanName) {
      setJoinError('Masukkan nama kamu terlebih dahulu.')
      return
    }
    if (cleanName.length > 60) {
      setJoinError('Nama maksimal 60 karakter.')
      return
    }

    const targetSlug = album.config.slug
    setJoinBusy(true)
    setJoinError(null)

    const res = await joinPublicAlbum({
      slug: targetSlug,
      displayName: cleanName,
      deviceToken,
      inviteToken,
    })

    if (!mountedRef.current || activeSlugRef.current !== targetSlug) return
    setJoinBusy(false)

    if (!res.ok) {
      setJoinError(res.message)
      return
    }

    setAlbum((prev) => {
      if (!prev || prev.config.slug !== targetSlug) return prev
      const isNewParticipant = prev.participant === null
      return {
        ...prev,
        participant: res.data.participant,
        participantCount: isNewParticipant ? prev.participantCount + 1 : prev.participantCount,
      }
    })
  }

  const handleOpenLightbox = useCallback((list: readonly AlbumPhoto[], index: number) => {
    if (list.length === 0) return
    const clamped = Math.max(0, Math.min(list.length - 1, index))
    setLightboxState({ photos: [...list], index: clamped })
  }, [])

  const handleConfirmDeletePhoto = useCallback(
    async (photo: AlbumPhoto): Promise<boolean> => {
      if (!resolvedSlug) return false
      const targetSlug = resolvedSlug
      const res = await deleteOwnAlbumPhoto({
        slug: targetSlug,
        deviceToken,
        photoId: photo.id,
      })

      if (!mountedRef.current || activeSlugRef.current !== targetSlug) return false

      if (!res.ok) {
        pushBanner(res.message, 'warn')
        return false
      }

      setMyPhotos((prev) => prev.filter((item) => item.id !== photo.id))
      setSharedPhotos((prev) => prev.filter((item) => item.id !== photo.id))
      setSelectedIds((prev) => {
        if (!prev.has(photo.id)) return prev
        const next = new Set(prev)
        next.delete(photo.id)
        return next
      })
      setLightboxState((prev) => {
        if (!prev) return null
        const remainingPhotos = prev.photos.filter((item) => item.id !== photo.id)
        if (remainingPhotos.length === 0) return null
        return {
          photos: remainingPhotos,
          index: Math.min(prev.index, remainingPhotos.length - 1),
        }
      })
      setAlbum((prev) => {
        if (!prev || prev.config.slug !== targetSlug) return prev
        return {
          ...prev,
          totalPhotos: Math.max(0, prev.totalPhotos - 1),
          participant: prev.participant
            ? { ...prev.participant, photoCount: res.data.photoCount }
            : prev.participant,
        }
      })
      pushBanner('Foto dihapus dari Rollmu.', 'neutral')
      return true
    },
    [deviceToken, pushBanner, resolvedSlug],
  )

  const handleSwitchViewMode = (next: AlbumViewMode) => {
    setViewMode(next)
    writeAlbumViewMode(next)
  }

  // Daftar kontributor untuk strip lingkaran (diambil dari foto yang sudah termuat).
  const storyContributors = useMemo(() => {
    const map = new Map<
      string,
      { id: string; name: string; shortName: string; latestThumbUrl: string | null; count: number }
    >()
    for (const photo of sharedPhotos) {
      const existing = map.get(photo.participantId)
      if (existing) {
        existing.count += 1
      } else {
        map.set(photo.participantId, {
          id: photo.participantId,
          name: photo.participantName,
          shortName: getContributorShortName(photo.participantName),
          latestThumbUrl: safePublicAssetUrl(photo.thumbPath),
          count: 1,
        })
      }
    }
    return Array.from(map.values())
  }, [sharedPhotos])

  // Reset filter kontributor jika kontributor tidak ada lagi di daftar foto.
  useEffect(() => {
    if (activeFilter.kind !== 'contributor') return
    if (!storyContributors.some((c) => c.id === activeFilter.participantId)) {
      setActiveFilter({ kind: 'all' })
    }
  }, [activeFilter, storyContributors])

  const canViewShared = Boolean(album?.isRevealed && album.config.guestCanViewAll)

  // Foto yang sedang ditampilkan sesuai filter aktif dan status reveal.
  const displayedPhotos = useMemo(() => {
    if (!canViewShared || activeFilter.kind === 'mine') {
      return myPhotos
    }
    if (activeFilter.kind === 'contributor') {
      return sharedPhotos.filter((p) => p.participantId === activeFilter.participantId)
    }
    return sharedPhotos
  }, [activeFilter, canViewShared, myPhotos, sharedPhotos])

  // Bersihkan ID terpilih yang tidak ada lagi di daftar tampil.
  useEffect(() => {
    setSelectedIds((prev) => {
      if (prev.size === 0) return prev
      const valid = new Set(displayedPhotos.map((p) => p.id))
      let changed = false
      const next = new Set<string>()
      for (const id of prev) {
        if (valid.has(id)) next.add(id)
        else changed = true
      }
      return changed ? next : prev
    })
  }, [displayedPhotos])

  const toggleSelectId = useCallback((photoId: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev)
      if (next.has(photoId)) next.delete(photoId)
      else next.add(photoId)
      return next
    })
  }, [])

  const allDisplayedSelected =
    displayedPhotos.length > 0 && displayedPhotos.every((p) => selectedIds.has(p.id))

  const handleToggleSelectAll = () => {
    if (allDisplayedSelected) {
      setSelectedIds(new Set())
      return
    }
    setSelectedIds(new Set(displayedPhotos.map((p) => p.id)))
  }

  const exitSelectMode = () => {
    setSelectMode(false)
    setSelectedIds(new Set())
  }

  // Kumpulkan semua foto lintas halaman untuk ekspor ZIP.
  const collectAllPhotosForZip = useCallback(
    async (
      signal: AbortSignal,
      scope: 'all' | 'mine',
      maxCount?: number,
    ): Promise<AlbumPhoto[]> => {
      if (!resolvedSlug) return []
      const collected: AlbumPhoto[] = []
      const seen = new Set<string>()
      let cursor: string | null = null
      let keepFetching = true

      while (keepFetching) {
        if (signal.aborted) {
          throw new DOMException('Pengunduhan dibatalkan.', 'AbortError')
        }
        const page = await fetchPublicAlbumPhotos({
          slug: resolvedSlug,
          deviceToken,
          scope,
          cursor,
          limit: 48,
        })
        if (signal.aborted) {
          throw new DOMException('Pengunduhan dibatalkan.', 'AbortError')
        }
        if (!page.ok) throw new Error(page.message)

        for (const item of page.data.items) {
          if (seen.has(item.id)) continue
          seen.add(item.id)
          collected.push(item)
          if (maxCount !== undefined && collected.length >= maxCount) {
            return collected
          }
        }
        if (page.data.hasMore && page.data.nextCursor) {
          cursor = page.data.nextCursor
        } else {
          keepFetching = false
        }
      }
      return collected
    },
    [deviceToken, resolvedSlug],
  )

  const runZipExport = useCallback(
    async (mode: 'selected' | 'all' | 'mobile-capped') => {
      if (!resolvedSlug || zipProgress !== null) return

      const controller = new AbortController()
      zipAbortRef.current = controller
      setMobileZipWarningOpen(false)

      const sourceScope: 'all' | 'mine' = canViewShared ? 'all' : 'mine'
      const loadedSource = sourceScope === 'all' ? sharedPhotos : myPhotos
      const sourceHasMore = sourceScope === 'all' ? sharedPhotosHasMore : myPhotosHasMore
      const sourceTotal =
        sourceScope === 'all'
          ? Math.max(album?.totalPhotos ?? 0, sharedPhotos.length)
          : Math.max(album?.participant?.photoCount ?? 0, myPhotos.length)

      try {
        let targetPhotos: AlbumPhoto[]
        if (mode === 'selected') {
          targetPhotos = displayedPhotos.filter((p) => selectedIds.has(p.id))
          if (targetPhotos.length === 0) {
            pushBanner('Pilih minimal satu foto terlebih dahulu.', 'warn')
            return
          }
        } else {
          const cap = mode === 'mobile-capped' ? MOBILE_ZIP_PHOTO_LIMIT : undefined
          if (!sourceHasMore && loadedSource.length > 0) {
            targetPhotos = cap ? loadedSource.slice(0, cap) : [...loadedSource]
          } else {
            setZipProgress({
              phase: 'collecting',
              completed: 0,
              total: cap ? Math.min(sourceTotal || cap, cap) : sourceTotal,
              failed: 0,
            })
            targetPhotos = await collectAllPhotosForZip(controller.signal, sourceScope, cap)
          }
        }

        if (controller.signal.aborted) return
        if (targetPhotos.length === 0) {
          pushBanner('Belum ada foto yang siap diunduh.', 'warn')
          return
        }

        setZipProgress({
          phase: 'downloading',
          completed: 0,
          total: targetPhotos.length,
          failed: 0,
        })

        // Lazy dynamic import: 0 kB di muatan awal.
        const { exportAlbumPhotosAsZip } = await import('./albumZip')
        const zipLabel =
          mode === 'selected'
            ? `${resolvedSlug}-pilihan`
            : mode === 'mobile-capped'
              ? `${resolvedSlug}-terbaru`
              : `${resolvedSlug}-album`

        const result = await exportAlbumPhotosAsZip({
          photos: targetPhotos,
          resolvePhotoUrl: (photo) => safePublicAssetUrl(photo.storagePath),
          zipFilename: zipLabel,
          signal: controller.signal,
          concurrency: 3,
          onProgress: ({ completed, total, failed }) => {
            if (controller.signal.aborted) return
            setZipProgress({
              phase: completed >= total ? 'packing' : 'downloading',
              completed,
              total,
              failed,
            })
          },
        })

        if (controller.signal.aborted) return

        if (result.failedCount > 0) {
          pushBanner(
            `ZIP tersimpan (${result.exportedCount} foto berhasil, ${result.failedCount} gagal dimuat).`,
            'warn',
          )
        } else {
          pushBanner(`ZIP tersimpan (${result.exportedCount} foto).`, 'success')
        }
        if (mode === 'selected') {
          setSelectMode(false)
          setSelectedIds(new Set())
        }
      } catch (err) {
        if (
          controller.signal.aborted ||
          (err instanceof DOMException && err.name === 'AbortError')
        ) {
          return
        }
        const message =
          err instanceof Error && err.message.trim()
            ? err.message
            : 'Gagal menyusun arsip ZIP. Silakan coba lagi.'
        pushBanner(message, 'warn')
      } finally {
        if (zipAbortRef.current === controller) {
          zipAbortRef.current = null
        }
        if (mountedRef.current) setZipProgress(null)
      }
    },
    [
      album?.participant?.photoCount,
      album?.totalPhotos,
      canViewShared,
      collectAllPhotosForZip,
      displayedPhotos,
      myPhotos,
      myPhotosHasMore,
      pushBanner,
      resolvedSlug,
      selectedIds,
      sharedPhotos,
      sharedPhotosHasMore,
      zipProgress,
    ],
  )

  const handleCancelZip = () => {
    zipAbortRef.current?.abort()
    zipAbortRef.current = null
    setZipProgress(null)
    pushBanner('Pengunduhan ZIP dibatalkan.', 'neutral')
  }

  // Drag-and-drop berkas pada seluruh jendela desktop
  const handleWindowDragEnter = (e: DragEvent<HTMLDivElement>) => {
    if (!e.dataTransfer?.types?.includes('Files')) return
    e.preventDefault()
    dragDepthRef.current += 1
    if (uploadQueue.remainingSlots > 0 && !postSheetOpen) {
      setWindowDragActive(true)
    }
  }

  const handleWindowDragOver = (e: DragEvent<HTMLDivElement>) => {
    if (!e.dataTransfer?.types?.includes('Files')) return
    e.preventDefault()
    e.dataTransfer.dropEffect = uploadQueue.remainingSlots > 0 ? 'copy' : 'none'
  }

  const handleWindowDragLeave = (e: DragEvent<HTMLDivElement>) => {
    if (!e.dataTransfer?.types?.includes('Files')) return
    e.preventDefault()
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1)
    if (dragDepthRef.current === 0) setWindowDragActive(false)
  }

  const handleWindowDrop = (e: DragEvent<HTMLDivElement>) => {
    if (!e.dataTransfer?.types?.includes('Files')) return
    e.preventDefault()
    dragDepthRef.current = 0
    setWindowDragActive(false)
    if (postSheetOpen) return
    const dropped = e.dataTransfer.files
    if (dropped && dropped.length > 0) {
      handleIncomingFiles(dropped, selectedFilter)
    }
  }

  const coverUrl = useMemo(
    () => safePublicAssetUrl(album?.config.coverPath),
    [album?.config.coverPath],
  )

  const recentThumbUrl = useMemo(() => {
    if (uploadQueue.items.length > 0) return uploadQueue.items[0].previewUrl
    if (myPhotos.length > 0) return safePublicAssetUrl(myPhotos[0].thumbPath)
    return null
  }, [myPhotos, uploadQueue.items])

  const effectiveRevealed = useMemo(() => {
    if (!album) return false
    return album.isRevealed || isAlbumRevealed(album.config, nowMs)
  }, [album, nowMs])

  const eventDateLabel = useMemo(
    () => (album?.event.date ? formatDate(album.event.date) : ''),
    [album?.event.date],
  )

  // =========================================================================
  //  1. STATUS MEMUAT (KERANGKA MASONRY GADING HANGAT)
  // =========================================================================
  if (loading) {
    return (
      <div className="album-theme h-dvh overflow-y-auto [overscroll-behavior-y:contain]">
        <div className="border-b border-line/65 bg-canvas">
          <div className="mx-auto flex h-[54px] max-w-5xl items-center justify-between px-4 md:h-[60px] md:px-6">
            <div className="space-y-1.5">
              <div className="album-skeleton h-4 w-36 rounded-full" />
              <div className="album-skeleton h-2.5 w-24 rounded-full" />
            </div>
            <div className="album-skeleton h-9 w-9 rounded-full" />
          </div>
        </div>
        <main
          className="mx-auto max-w-5xl space-y-4 px-4 py-4 md:px-6"
          role="status"
          aria-label="Memuat album acara"
          aria-busy="true"
        >
          <div className="flex gap-3 py-1">
            {[0, 1, 2, 3].map((idx) => (
              <div key={idx} className="flex flex-col items-center gap-1.5">
                <div className="album-skeleton h-12 w-12 rounded-full" />
                <div className="album-skeleton h-2.5 w-10 rounded-full" />
              </div>
            ))}
          </div>
          <div className="flex gap-5 pt-1">
            <div className="album-skeleton h-3.5 w-12 rounded-full" />
            <div className="album-skeleton h-3.5 w-10 rounded-full" />
            <div className="album-skeleton h-3.5 w-14 rounded-full" />
          </div>
          <div className="grid grid-cols-2 gap-2.5 md:grid-cols-3 md:gap-3.5 lg:grid-cols-4 lg:gap-4">
            <div className="album-skeleton aspect-[3/4] rounded-2xl" />
            <div className="album-skeleton aspect-square rounded-2xl" />
            <div className="album-skeleton hidden aspect-[4/5] rounded-2xl md:block" />
            <div className="album-skeleton hidden aspect-[4/3] rounded-2xl lg:block" />
          </div>
        </main>
      </div>
    )
  }

  // =========================================================================
  //  2. STATUS GALAT / TIDAK DITEMUKAN / BELUM AKTIF / LURING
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
      ? 'Sinyal internet sedang tidak stabil. Periksa sambunganmu lalu muat ulang halaman ini.'
      : isInactive
        ? 'Penyelenggara acara belum membuka album ini atau sesi berbagi foto sudah ditutup.'
        : 'Tautan album tidak dikenali. Pastikan alamat yang kamu buka atau kode QR yang dipindai sudah benar.'

    return (
      <div className="album-theme h-dvh overflow-y-auto [overscroll-behavior-y:contain]">
        <main className="album-enter flex min-h-full items-center justify-center px-5 py-10">
          <div className="w-full max-w-sm rounded-[24px] border border-line/90 bg-surface p-7 text-center shadow-soft">
            <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-full border border-primary-solid/20 bg-primary-bg/70 text-primary-text">
              {isNetwork ? (
                <WifiOff size={20} aria-hidden />
              ) : isInactive ? (
                <Clock size={20} aria-hidden />
              ) : (
                <Film size={20} aria-hidden />
              )}
            </span>
            <h1 className="mt-4 font-display text-2xl font-normal leading-tight text-ink">
              {title}
            </h1>
            <p className="mt-2.5 text-sm leading-relaxed text-mute">{description}</p>
            {(isNetwork || isInactive) && (
              <button
                type="button"
                onClick={() => setReloadNonce((n) => n + 1)}
                className="album-press mt-6 inline-flex min-h-[46px] w-full items-center justify-center gap-2 rounded-full bg-primary-solid px-5 text-sm font-semibold text-white transition-[transform,opacity] duration-150"
              >
                <RefreshCw size={15} aria-hidden />
                {isNetwork ? 'Coba Lagi' : 'Periksa Ulang'}
              </button>
            )}
          </div>
        </main>
      </div>
    )
  }

  // =========================================================================
  //  3. ONBOARDING 1 LANGKAH (KARTU KENANGAN PERNIKAHAN EDITORIAL)
  // =========================================================================
  if (!album.participant) {
    const monogram = extractEventMonogram(eventTitle)
    return (
      <div className="album-theme h-dvh overflow-y-auto [overscroll-behavior-y:contain]">
        <main className="album-enter flex min-h-full items-center justify-center px-4 py-8">
          <section className="w-full max-w-[420px] overflow-hidden rounded-[24px] border border-line/90 bg-surface shadow-soft">
            {coverUrl ? (
              <div className="p-2.5 pb-0">
                <div className="album-masonry-card aspect-[16/10] w-full overflow-hidden rounded-2xl bg-subtle">
                  <img
                    src={coverUrl}
                    alt={`Sampul ${eventTitle}`}
                    className="h-full w-full object-cover"
                  />
                </div>
              </div>
            ) : (
              <div className="flex flex-col items-center justify-center px-6 pb-2 pt-8 text-center">
                <span className="flex h-14 w-14 items-center justify-center rounded-full border border-primary-solid/25 bg-primary-bg/60 font-display text-xl italic font-normal text-primary-text">
                  {monogram}
                </span>
              </div>
            )}

            <div className="p-6 pt-5">
              <p className="text-xs font-medium tabular-nums text-mute">
                {eventDateLabel ? `${eventDateLabel} · ` : ''}
                {album.totalPhotos} momen · {album.participantCount} tamu
              </p>

              <h1 className="mt-1.5 font-display text-[26px] font-normal leading-[1.18] tracking-[-0.02em] text-ink [overflow-wrap:anywhere]">
                {eventTitle}
              </h1>
              <p className="mt-2 text-sm leading-relaxed text-mute">
                Abadikan momen hangat acara ini dari sudut pandangmu—bagikan hingga{' '}
                <span className="font-semibold tabular-nums text-ink">
                  {album.config.maxPhotosPerGuest} foto
                </span>{' '}
                ke dalam album kenangan bersama.
              </p>

              <form className="mt-5 space-y-3.5" onSubmit={(e) => void handleJoinSubmit(e)}>
                <div>
                  <label
                    htmlFor="album-guest-name"
                    className="mb-1.5 block text-xs font-semibold text-ink"
                  >
                    Nama kamu
                  </label>
                  <input
                    id="album-guest-name"
                    name="displayName"
                    type="text"
                    autoComplete="name"
                    maxLength={60}
                    value={guestNameInput}
                    disabled={joinBusy}
                    onChange={(e) => {
                      setGuestNameInput(e.target.value)
                      if (joinError) setJoinError(null)
                    }}
                    placeholder="Tulis nama panggilan atau nama lengkap"
                    className="min-h-[48px] w-full rounded-xl border border-line bg-canvas px-4 text-base text-ink placeholder:text-mute/70 transition-[border-color] duration-150 focus:border-primary-solid focus:outline-none disabled:opacity-55"
                  />
                  {album.prefillGuestName && (
                    <p className="mt-1.5 text-xs text-mute">
                      Nama dari undanganmu sudah terisi otomatis — ubah bila perlu.
                    </p>
                  )}
                </div>

                {joinError && (
                  <p
                    role="alert"
                    className="flex items-start gap-2 rounded-xl border border-absent-text/30 bg-absent-bg px-3.5 py-2.5 text-xs font-medium text-absent-text"
                  >
                    <AlertCircle size={15} className="mt-0.5 shrink-0" aria-hidden />
                    <span>{joinError}</span>
                  </p>
                )}

                <button
                  type="submit"
                  disabled={joinBusy}
                  className="album-press flex min-h-[48px] w-full items-center justify-center gap-2 rounded-full bg-primary-solid px-5 text-sm font-semibold text-white transition-[transform,opacity] duration-150 disabled:opacity-50"
                >
                  {joinBusy ? (
                    <>
                      <Loader2 size={16} className="animate-spin" aria-hidden />
                      Membuka album…
                    </>
                  ) : (
                    <>
                      <Camera size={17} aria-hidden />
                      Masuk ke Album
                    </>
                  )}
                </button>
              </form>

              <p className="mt-4 text-center text-xs text-mute">
                {effectiveRevealed
                  ? 'Galeri bersama sudah terbuka.'
                  : formatCountdownPhrase(album.config.revealAt, nowMs)}
              </p>
            </div>
          </section>
        </main>
      </div>
    )
  }

  // =========================================================================
  //  4. ALBUM KENANGAN (PINTEREST × INSTAGRAM QUIET-LUXURY)
  // =========================================================================
  const maxPhotos = album.config.maxPhotosPerGuest
  const usedCount = Math.min(
    maxPhotos,
    album.participant.photoCount + uploadQueue.reservedSlotCount,
  )
  const remaining = remainingQuota(
    maxPhotos,
    album.participant.photoCount + uploadQueue.reservedSlotCount,
  )
  const isQuotaFull = remaining === 0
  const rollProgressRatio = maxPhotos > 0 ? Math.min(1, usedCount / maxPhotos) : 0
  const monogram = extractEventMonogram(eventTitle)
  const revealScheduleLabel = formatRevealScheduleLabel(album.config.revealAt)
  const countdownHeadline = formatCountdownPhrase(album.config.revealAt, nowMs)
  const compactCountdown = formatRevealCountdownCompact(album.config.revealAt, nowMs)
  const activePreset = getAlbumFilmPreset(selectedFilter)

  const downloadableCount = canViewShared
    ? Math.max(album.totalPhotos, sharedPhotos.length)
    : Math.max(album.participant.photoCount, myPhotos.length)
  const isZipBusy = zipProgress !== null
  const zipProgressRatio =
    zipProgress && zipProgress.total > 0
      ? Math.min(1, zipProgress.completed / zipProgress.total)
      : 0

  const isRollTab = activeFilter.kind === 'mine'
  const isFeedTab = !isRollTab && viewMode === 'feed'
  const isMasonryTab = !isRollTab && viewMode === 'grid'

  const isViewingMineOnly = !canViewShared || isRollTab
  const showQueuedInStream =
    isViewingMineOnly ||
    activeFilter.kind === 'all' ||
    (activeFilter.kind === 'contributor' && activeFilter.participantId === album.participant.id)
  const streamQueuedItems = showQueuedInStream ? uploadQueue.items : []

  const streamLoading = isViewingMineOnly ? myPhotosLoading : sharedPhotosLoading
  const streamLoadingMore = isViewingMineOnly ? loadingMoreMine : loadingMoreShared
  const streamHasMore = isViewingMineOnly ? myPhotosHasMore : sharedPhotosHasMore
  const streamError = isViewingMineOnly ? myPhotosError : sharedPhotosError
  const handleStreamRetry = isViewingMineOnly
    ? () => void loadMyPhotos()
    : () => void loadSharedPhotos()
  const handleStreamLoadMore = isViewingMineOnly
    ? () => void handleLoadMoreMyPhotos()
    : () => void handleLoadMoreSharedPhotos()

  const activeContributor =
    activeFilter.kind === 'contributor'
      ? storyContributors.find((c) => c.id === activeFilter.participantId) ?? null
      : null

  const showStoriesStrip =
    canViewShared && (sharedPhotos.length > 0 || myPhotos.length > 0)

  const latestMineThumb = myPhotos[0]
    ? safePublicAssetUrl(myPhotos[0].thumbPath)
    : uploadQueue.items[0]?.previewUrl ?? null

  const handleInfoSheetZipClick = () => {
    const isNarrowMobile =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(max-width: 767px)').matches

    if (isNarrowMobile && downloadableCount > MOBILE_ZIP_PHOTO_LIMIT) {
      setMobileZipWarningOpen(true)
      return
    }
    void runZipExport('all')
  }

  const openNativeCamera = () => {
    nativeCameraRef.current?.click()
  }

  const openGalleryPicker = () => {
    fileInputRef.current?.click()
  }

  const openNativeCameraFromViewfinder = () => {
    nativeCameraRef.current?.click()
    setCameraOpen(false)
  }

  const scrollToTop = () => {
    scrollContainerRef.current?.scrollTo({ top: 0, behavior: 'smooth' })
  }

  const selectMasonryTab = () => {
    handleSwitchViewMode('grid')
    setActiveFilter({ kind: 'all' })
  }

  const selectFeedTab = () => {
    handleSwitchViewMode('feed')
    if (activeFilter.kind === 'mine') {
      setActiveFilter({ kind: 'all' })
    }
  }

  const selectRollTab = () => {
    setActiveFilter({ kind: 'mine' })
  }

  const overlayLocked = cameraOpen || lightboxState !== null || postSheetOpen || infoSheetOpen

  const emptyCopy = isViewingMineOnly
    ? {
        title: 'Rollmu masih kosong',
        hint: 'Ambil foto dengan kamera HP atau unggah dari galeri untuk mulai berbagi momen.',
        canReset: false,
      }
    : activeContributor
      ? {
          title: `Belum ada foto dari ${activeContributor.name}`,
          hint: 'Coba lihat semua momen dari tamu lain di album ini.',
          canReset: true,
        }
      : {
          title: 'Belum ada momen di album ini',
          hint: 'Jadilah yang pertama mengabadikan momen hangat acara hari ini.',
          canReset: false,
        }

  return (
    <div
      ref={scrollContainerRef}
      onDragEnter={handleWindowDragEnter}
      onDragOver={handleWindowDragOver}
      onDragLeave={handleWindowDragLeave}
      onDrop={handleWindowDrop}
      className={`album-theme relative h-dvh [overscroll-behavior-y:contain] ${
        overlayLocked ? 'overflow-hidden' : 'overflow-y-auto'
      }`}
    >
      {/* Input tersembunyi untuk galeri multi-foto & kamera HP */}
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        multiple
        className="sr-only"
        disabled={isQuotaFull}
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0) {
            handleIncomingFiles(e.target.files, selectedFilter)
          }
          e.target.value = ''
        }}
      />
      <input
        ref={nativeCameraRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="sr-only"
        disabled={isQuotaFull}
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0) {
            handleIncomingFiles(e.target.files, selectedFilter)
          }
          e.target.value = ''
        }}
      />

      {/* ==================== A. BILAH ATAS MINIMAL (KANVAS GADING HANGAT) ==================== */}
      <header className="sticky top-0 z-20 border-b border-line/65 bg-canvas">
        <div className="mx-auto flex h-[54px] max-w-5xl items-center justify-between gap-3 px-4 md:h-[60px] md:px-6">
          {/* Kiri: Wordmark pasangan bergaya editorial + bisikan tanggal/status */}
          <button
            type="button"
            onClick={scrollToTop}
            className="min-w-0 flex-1 text-left focus:outline-none"
          >
            <span className="block truncate font-display text-[21px] italic font-normal leading-none tracking-[-0.015em] text-ink md:text-[23px]">
              {conciseTitle}
            </span>
            <span className="mt-1 flex items-center gap-1.5 truncate text-[11px] font-medium text-mute">
              {!effectiveRevealed ? (
                <span className="inline-flex items-center gap-1 font-semibold tabular-nums text-primary-text">
                  <Lock size={10} aria-hidden />
                  <span>Terbuka dlm {compactCountdown}</span>
                </span>
              ) : eventDateLabel ? (
                <span>{eventDateLabel}</span>
              ) : (
                <span>Album Kenangan</span>
              )}
            </span>
          </button>

          {/* Kanan: indikator unggah sunyi (jika aktif) + 1 ikon info & arsip */}
          <div className="flex shrink-0 items-center gap-2">
            {uploadQueue.activeUploadCount > 0 && (
              <span
                role="status"
                aria-live="polite"
                className="inline-flex items-center gap-1.5 rounded-full bg-primary-bg/80 px-2.5 py-1 text-[11px] font-semibold tabular-nums text-primary-text"
              >
                <Loader2 size={11} className="animate-spin" aria-hidden />
                <span>Mengunggah {uploadQueue.activeUploadCount}</span>
              </span>
            )}

            <button
              type="button"
              onClick={() => setInfoSheetOpen(true)}
              aria-label="Info album dan unduh arsip"
              aria-expanded={infoSheetOpen}
              title="Info album & unduh ZIP"
              className="album-press relative flex h-9 w-9 items-center justify-center rounded-full text-ink/80 transition-[transform,background-color,color] duration-150 hover:bg-subtle hover:text-ink"
            >
              <Info size={18} strokeWidth={1.85} aria-hidden />
              {effectiveRevealed && (
                <span
                  aria-hidden
                  className="absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full bg-primary-solid ring-2 ring-canvas"
                />
              )}
            </button>
          </div>
        </div>
      </header>

      {/* ==================== B. BUBBLE KONTRIBUTOR RINGKAS (LANGSUNG DI KANVAS) ==================== */}
      {showStoriesStrip && (
        <section aria-label="Saring berdasarkan kontributor">
          <div className="mx-auto max-w-5xl px-4 pb-1 pt-3 md:px-6">
            <div className="album-stories-strip">
              <StoryBubble
                label="Semua"
                thumbUrl={null}
                active={activeFilter.kind === 'all'}
                fallbackIcon={<Images size={17} aria-hidden />}
                onClick={() => setActiveFilter({ kind: 'all' })}
              />

              <StoryBubble
                label="Rollmu"
                thumbUrl={latestMineThumb}
                fallbackInitials={initials(album.participant.displayName) || 'R'}
                active={activeFilter.kind === 'mine'}
                badge={usedCount > 0 ? String(usedCount) : undefined}
                onClick={() => setActiveFilter({ kind: 'mine' })}
              />

              {storyContributors.map((c) => {
                const isActive =
                  activeFilter.kind === 'contributor' && activeFilter.participantId === c.id
                return (
                  <StoryBubble
                    key={c.id}
                    label={c.shortName}
                    fullName={c.name}
                    thumbUrl={c.latestThumbUrl}
                    fallbackInitials={initials(c.name) || 'T'}
                    active={isActive}
                    onClick={() =>
                      setActiveFilter((prev) =>
                        prev.kind === 'contributor' && prev.participantId === c.id
                          ? { kind: 'all' }
                          : { kind: 'contributor', participantId: c.id },
                      )
                    }
                  />
                )
              })}
            </div>
          </div>
        </section>
      )}

      {/* ==================== C. TAB INDIKATOR TITIK + AKSI DESKTOP TUNGGAL ==================== */}
      <div className="mx-auto flex max-w-5xl items-center justify-between gap-4 px-4 pb-3 pt-2 md:px-6">
        <div className="flex min-w-0 items-center gap-5" role="tablist" aria-label="Tampilan album">
          <DotTab label="Semua" active={isMasonryTab} onClick={selectMasonryTab} />
          <DotTab label="Feed" active={isFeedTab} onClick={selectFeedTab} />
          <DotTab
            label={usedCount > 0 ? `Rollmu (${usedCount})` : 'Rollmu'}
            active={isRollTab}
            onClick={selectRollTab}
          />

          {activeContributor && (
            <button
              type="button"
              onClick={() => setActiveFilter({ kind: 'all' })}
              className="album-press inline-flex h-6 shrink-0 items-center gap-1 rounded-full bg-primary-bg/75 px-2.5 text-[11px] font-semibold text-primary-text transition-[transform,background-color] duration-150 hover:bg-primary-bg"
            >
              <span className="max-w-[110px] truncate">{activeContributor.shortName}</span>
              <X size={11} aria-hidden />
            </button>
          )}
        </div>

        {/* Multi-Pilih & Unduh ZIP desktop — tampil SATU KALI secara bersih */}
        {(displayedPhotos.length > 0 || downloadableCount > 0) && (
          <div className="hidden shrink-0 items-center gap-1.5 md:flex">
            {selectMode ? (
              <>
                <span className="mr-1 text-xs font-medium tabular-nums text-mute">
                  {selectedIds.size} dipilih
                </span>
                <button
                  type="button"
                  onClick={handleToggleSelectAll}
                  className="album-press inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-xs font-medium text-ink transition-[transform,background-color] duration-150 hover:bg-subtle"
                >
                  {allDisplayedSelected ? (
                    <>
                      <Square size={12} aria-hidden />
                      Batal Pilih
                    </>
                  ) : (
                    <>
                      <CheckSquare size={12} aria-hidden />
                      Pilih Semua
                    </>
                  )}
                </button>
                <button
                  type="button"
                  disabled={selectedIds.size === 0 || isZipBusy}
                  onClick={() => void runZipExport('selected')}
                  className="album-press inline-flex h-8 items-center gap-1.5 rounded-full bg-primary-solid px-3.5 text-xs font-semibold text-white transition-[transform,opacity] duration-150 disabled:opacity-40"
                >
                  <Download size={13} aria-hidden />
                  Unduh ({selectedIds.size})
                </button>
                <button
                  type="button"
                  onClick={exitSelectMode}
                  className="album-press inline-flex h-8 items-center rounded-full px-2.5 text-xs font-medium text-mute transition-[transform,color] duration-150 hover:text-ink"
                >
                  Selesai
                </button>
              </>
            ) : (
              <>
                {displayedPhotos.length > 0 && (
                  <button
                    type="button"
                    disabled={isZipBusy}
                    onClick={() => setSelectMode(true)}
                    className="album-press inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-xs font-medium text-mute transition-[transform,background-color,color,opacity] duration-150 hover:bg-subtle hover:text-ink disabled:opacity-40"
                  >
                    <CheckSquare size={13} aria-hidden />
                    Pilih Foto
                  </button>
                )}
                {downloadableCount > 0 && (
                  <button
                    type="button"
                    disabled={isZipBusy}
                    onClick={() => void runZipExport('all')}
                    className="album-press inline-flex h-8 items-center gap-1.5 rounded-full bg-primary-bg/75 px-3.5 text-xs font-semibold text-primary-text transition-[transform,background-color,opacity] duration-150 hover:bg-primary-bg disabled:opacity-45"
                  >
                    {isZipBusy ? (
                      <Loader2 size={13} className="animate-spin" aria-hidden />
                    ) : (
                      <Archive size={13} aria-hidden />
                    )}
                    Unduh ZIP
                  </button>
                )}
              </>
            )}
          </div>
        )}
      </div>

      {/* ==================== KONTEN UTAMA (FOTO LANGSUNG DI ATAS LIPATAN) ==================== */}
      <main className="pb-28 md:pb-24">
        {/* Pemberitahuan singkat */}
        {bannerNotice && (
          <div className="mx-auto mb-3 max-w-5xl px-4 md:px-6">
            <div
              role="status"
              aria-live="polite"
              className={`flex items-center justify-between gap-2.5 rounded-2xl border px-4 py-2.5 text-xs font-medium ${
                bannerNotice.tone === 'warn'
                  ? 'border-warn-text/25 bg-warn-bg text-warn-text'
                  : bannerNotice.tone === 'success'
                    ? 'border-primary-solid/25 bg-primary-bg/85 text-primary-text'
                    : 'border-line bg-surface text-ink'
              }`}
            >
              <span className="min-w-0 flex-1">{bannerNotice.text}</span>
              <button
                type="button"
                onClick={() => setBannerNotice(null)}
                aria-label="Tutup pemberitahuan"
                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-current opacity-70 hover:opacity-100"
              >
                <X size={14} aria-hidden />
              </button>
            </div>
          </div>
        )}

        {/* Progres unduhan ZIP (non-blocking) */}
        {zipProgress && (
          <div className="mx-auto mb-3.5 max-w-5xl px-4 md:px-6">
            <div
              role="status"
              aria-live="polite"
              className="rounded-2xl border border-primary-solid/25 bg-surface px-4 py-3 shadow-soft"
            >
              <div className="flex items-center justify-between gap-3">
                <span className="inline-flex min-w-0 items-center gap-2 text-xs font-semibold tabular-nums text-ink">
                  <Loader2
                    size={14}
                    className="shrink-0 animate-spin text-primary-text"
                    aria-hidden
                  />
                  <span className="truncate">
                    {zipProgress.phase === 'collecting'
                      ? 'Menyiapkan daftar foto…'
                      : zipProgress.phase === 'packing'
                        ? `Menyusun berkas ZIP (${zipProgress.total} foto)…`
                        : `Mengunduh ${zipProgress.completed} / ${zipProgress.total} foto…`}
                  </span>
                </span>
                <button
                  type="button"
                  onClick={handleCancelZip}
                  className="album-press shrink-0 rounded-full border border-line bg-canvas px-3 py-1 text-xs font-semibold text-ink hover:bg-subtle"
                >
                  Batal
                </button>
              </div>
              <div className="mt-2 h-[3px] overflow-hidden rounded-full bg-subtle">
                <div
                  className="album-progress-fill h-full w-full rounded-full bg-primary-solid"
                  style={{
                    transform: `scaleX(${
                      zipProgress.phase === 'collecting' ? 0.1 : Math.max(0.08, zipProgressRatio)
                    })`,
                  }}
                />
              </div>
            </div>
          </div>
        )}

        {/* Catatan pra-reveal hangat / galeri pribadi di puncak galeri */}
        {!album.isRevealed && !isRollTab ? (
          <div className="mx-auto mb-3.5 max-w-5xl px-4 md:px-6">
            <div className="flex items-start gap-3 rounded-2xl border border-line/85 bg-surface px-4 py-3.5">
              <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary-bg/80 text-primary-text">
                <Lock size={14} aria-hidden />
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-xs font-semibold leading-snug text-ink">{countdownHeadline}</p>
                <p className="mt-0.5 text-xs tabular-nums text-mute">
                  {album.totalPhotos} momen dari {album.participantCount} tamu tersimpan
                  {revealScheduleLabel ? ` · ${revealScheduleLabel}` : ''}
                </p>
              </div>
            </div>
          </div>
        ) : album.isRevealed && !album.config.guestCanViewAll && !isRollTab ? (
          <div className="mx-auto mb-3.5 max-w-5xl px-4 md:px-6">
            <div className="flex items-center gap-2.5 rounded-2xl border border-line/85 bg-surface px-4 py-3 text-xs text-mute">
              <Film size={14} className="shrink-0 text-primary-text" aria-hidden />
              <span>
                Galeri bersama khusus penyelenggara — kamu tetap dapat melihat dan mengunduh seluruh
                foto di Rollmu.
              </span>
            </div>
          </div>
        ) : null}

        {/* Bisikan kuota ringkas saat di tab Rollmu + tombol coba ulang unggahan gagal */}
        {(isViewingMineOnly || uploadQueue.failedCount > 0) && (
          <div className="mx-auto mb-3.5 max-w-5xl px-4 md:px-6">
            <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-2xl border border-line/80 bg-surface/85 px-4 py-2.5">
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-medium text-ink">
                    {isQuotaFull
                      ? 'Rollmu sudah penuh'
                      : `Sisa ${remaining} dari ${maxPhotos} foto di Rollmu`}
                  </span>
                  <span className="tabular-nums font-medium text-mute">
                    {usedCount}/{maxPhotos}
                  </span>
                </div>
                <div className="mt-1.5 h-[3px] overflow-hidden rounded-full bg-subtle">
                  <div
                    className={`album-progress-fill h-full w-full rounded-full ${
                      isQuotaFull ? 'bg-warn-text' : 'bg-primary-solid'
                    }`}
                    style={{ transform: `scaleX(${Math.max(0.02, rollProgressRatio)})` }}
                  />
                </div>
              </div>

              {uploadQueue.failedCount > 0 && (
                <button
                  type="button"
                  onClick={uploadQueue.retryAllFailed}
                  className="album-press inline-flex min-h-[32px] shrink-0 items-center gap-1 rounded-full bg-absent-bg px-3 text-xs font-semibold text-absent-text"
                >
                  <RotateCcw size={12} aria-hidden />
                  Coba ulang ({uploadQueue.failedCount})
                </button>
              )}
            </div>
          </div>
        )}

        {/* Galeri Foto (Pinterest Masonry di Semua & Rollmu, Editorial Stream di Feed) */}
        <AlbumPhotoFeed
          slug={album.config.slug}
          viewMode={isRollTab ? 'grid' : viewMode}
          photos={displayedPhotos}
          queuedItems={streamQueuedItems}
          currentParticipantId={album.participant.id}
          currentParticipantName={album.participant.displayName}
          loading={streamLoading}
          loadingMore={streamLoadingMore}
          hasMore={streamHasMore}
          error={streamError}
          selectMode={selectMode}
          selectedIds={selectedIds}
          emptyTitle={emptyCopy.title}
          emptyHint={emptyCopy.hint}
          canResetFilter={emptyCopy.canReset}
          onResetFilter={() => setActiveFilter({ kind: 'all' })}
          onRetry={handleStreamRetry}
          onLoadMore={handleStreamLoadMore}
          onToggleSelect={toggleSelectId}
          onOpenLightbox={handleOpenLightbox}
          onDeletePhoto={handleConfirmDeletePhoto}
          onRetryUpload={uploadQueue.retryItem}
          onDismissUpload={uploadQueue.dismissItem}
          onOpenPostSheet={() => setPostSheetOpen(true)}
          onNotify={pushBanner}
        />
      </main>

      {/* ==================== D. PILL DOCK MELAYANG BAWAH (DEEP FOREST-SAGE) ==================== */}
      <nav
        aria-label="Navigasi album"
        className="pointer-events-none fixed inset-x-0 bottom-0 z-30 flex justify-center px-4"
        style={{ paddingBottom: 'max(0.85rem, env(safe-area-inset-bottom))' }}
      >
        <div className="album-floating-dock pointer-events-auto flex h-[56px] items-center gap-1.5 rounded-full px-3 sm:gap-2.5 sm:px-3.5">
          {/* 1. Semua (Masonry) */}
          <button
            type="button"
            onClick={() => {
              selectMasonryTab()
              scrollToTop()
            }}
            aria-label="Galeri Semua"
            aria-current={isMasonryTab ? 'page' : undefined}
            title="Galeri Semua"
            className={`album-press relative flex h-10 w-10 items-center justify-center rounded-full transition-[transform,color] duration-150 ${
              isMasonryTab ? 'text-[#FAF7F4]' : 'text-[#FAF7F4]/55 hover:text-[#FAF7F4]'
            }`}
          >
            <LayoutGrid size={18} strokeWidth={isMasonryTab ? 2.1 : 1.75} aria-hidden />
            {isMasonryTab && (
              <span
                aria-hidden
                className="album-tab-dot absolute bottom-1 h-1 w-1 rounded-full bg-[#7DC09E]"
              />
            )}
          </button>

          {/* 2. Feed (Aliran Editorial) */}
          <button
            type="button"
            onClick={() => {
              selectFeedTab()
              scrollToTop()
            }}
            aria-label="Tampilan Feed"
            aria-current={isFeedTab ? 'page' : undefined}
            title="Tampilan Feed"
            className={`album-press relative flex h-10 w-10 items-center justify-center rounded-full transition-[transform,color] duration-150 ${
              isFeedTab ? 'text-[#FAF7F4]' : 'text-[#FAF7F4]/55 hover:text-[#FAF7F4]'
            }`}
          >
            <Rows3 size={18} strokeWidth={isFeedTab ? 2.1 : 1.75} aria-hidden />
            {isFeedTab && (
              <span
                aria-hidden
                className="album-tab-dot absolute bottom-1 h-1 w-1 rounded-full bg-[#7DC09E]"
              />
            )}
          </button>

          {/* 3. Tombol Utama Tengah (+) — Gading Hangat Taktil */}
          <button
            type="button"
            onClick={() => setPostSheetOpen(true)}
            aria-label="Tambah foto"
            title="Tambah foto"
            className="album-dock-plus mx-1 flex h-11 w-11 items-center justify-center rounded-full shadow-soft"
          >
            <Plus size={21} strokeWidth={2.35} aria-hidden />
          </button>

          {/* 4. Rollmu */}
          <button
            type="button"
            onClick={() => {
              selectRollTab()
              scrollToTop()
            }}
            aria-label="Rollmu"
            aria-current={isRollTab ? 'page' : undefined}
            title="Rollmu"
            className={`album-press relative flex h-10 w-10 items-center justify-center rounded-full transition-[transform,color] duration-150 ${
              isRollTab ? 'text-[#FAF7F4]' : 'text-[#FAF7F4]/55 hover:text-[#FAF7F4]'
            }`}
          >
            <User size={18} strokeWidth={isRollTab ? 2.1 : 1.75} aria-hidden />
            {usedCount > 0 && !isRollTab && (
              <span
                aria-hidden
                className="absolute right-2 top-2 h-1.5 w-1.5 rounded-full bg-[#7DC09E]"
              />
            )}
            {isRollTab && (
              <span
                aria-hidden
                className="album-tab-dot absolute bottom-1 h-1 w-1 rounded-full bg-[#7DC09E]"
              />
            )}
          </button>

          {/* 5. Info Acara & Unduh ZIP */}
          <button
            type="button"
            onClick={() => setInfoSheetOpen(true)}
            aria-label="Info album dan unduh arsip"
            aria-expanded={infoSheetOpen}
            title="Info & Unduh ZIP"
            className={`album-press relative flex h-10 w-10 items-center justify-center rounded-full transition-[transform,color] duration-150 ${
              infoSheetOpen ? 'text-[#FAF7F4]' : 'text-[#FAF7F4]/55 hover:text-[#FAF7F4]'
            }`}
          >
            <Info size={18} strokeWidth={infoSheetOpen ? 2.1 : 1.75} aria-hidden />
            {infoSheetOpen && (
              <span
                aria-hidden
                className="album-tab-dot absolute bottom-1 h-1 w-1 rounded-full bg-[#7DC09E]"
              />
            )}
          </button>
        </div>
      </nav>

      {/* ==================== OVERLAY DRAG-OVER DESKTOP ==================== */}
      {windowDragActive && (
        <div
          aria-hidden
          className="pointer-events-none fixed inset-0 z-40 hidden items-center justify-center bg-canvas/92 p-6 md:flex"
        >
          <div className="flex max-w-sm flex-col items-center gap-3 rounded-[24px] border-2 border-dashed border-primary-solid bg-surface px-8 py-10 text-center shadow-soft">
            <span className="flex h-12 w-12 items-center justify-center rounded-full bg-primary-bg text-primary-text">
              <Images size={22} />
            </span>
            <p className="font-display text-xl font-normal text-ink">
              Lepaskan foto untuk mengunggah
            </p>
            <p className="text-xs text-mute">
              Diproses otomatis dengan tone <strong className="text-ink">{activePreset.label}</strong>
            </p>
          </div>
        </div>
      )}

      {/* ==================== LEMBAR / MODAL TAMBAH FOTO ==================== */}
      <AlbumPostSheet
        open={postSheetOpen}
        usedCount={usedCount}
        maxPhotos={maxPhotos}
        remaining={remaining}
        selectedFilter={selectedFilter}
        onSelectFilter={setSelectedFilter}
        onPickNativeCamera={openNativeCamera}
        onPickGallery={openGalleryPicker}
        onOpenBrowserCamera={() => setCameraOpen(true)}
        onDropFiles={(files) => handleIncomingFiles(files, selectedFilter)}
        onClose={() => setPostSheetOpen(false)}
      />

      {/* ==================== LEMBAR / MODAL INFO ACARA & ZIP ==================== */}
      <AlbumInfoSheet
        open={infoSheetOpen}
        eventTitle={eventTitle}
        monogram={monogram}
        eventDateLabel={eventDateLabel}
        participantName={album.participant.displayName}
        totalPhotos={album.totalPhotos}
        participantCount={album.participantCount}
        usedCount={usedCount}
        maxPhotos={maxPhotos}
        remaining={remaining}
        isRevealed={effectiveRevealed}
        guestCanViewAll={album.config.guestCanViewAll}
        countdownHeadline={countdownHeadline}
        revealScheduleLabel={revealScheduleLabel}
        downloadableCount={downloadableCount}
        zipProgress={zipProgress}
        mobileZipWarningOpen={mobileZipWarningOpen}
        onTriggerMobileZip={handleInfoSheetZipClick}
        onConfirmMobileCappedZip={() => void runZipExport('mobile-capped')}
        onDismissMobileZipWarning={() => setMobileZipWarningOpen(false)}
        onCancelZip={handleCancelZip}
        onClose={() => {
          setInfoSheetOpen(false)
          setMobileZipWarningOpen(false)
        }}
      />

      {/* ==================== KAMERA BROWSER (PRATINJAU FILTER OPSIONAL) ==================== */}
      <AlbumCameraView
        open={cameraOpen}
        onOpenNativeCapture={openNativeCameraFromViewfinder}
        selectedFilter={selectedFilter}
        onSelectFilter={setSelectedFilter}
        remainingSlots={uploadQueue.remainingSlots}
        maxPhotosPerGuest={maxPhotos}
        activeUploadCount={uploadQueue.activeUploadCount}
        recentThumbUrl={recentThumbUrl}
        onCaptureVideoFrame={uploadQueue.captureVideoFrame}
        onPickFiles={(files, filterId) => {
          handleIncomingFiles(files, filterId)
        }}
        onClose={() => setCameraOpen(false)}
      />

      {/* ==================== LIGHTBOX LAYAR PENUH ==================== */}
      <AlbumLightbox
        open={lightboxState !== null}
        photos={lightboxState?.photos ?? []}
        currentIndex={lightboxState?.index ?? 0}
        slug={album.config.slug}
        currentParticipantId={album.participant.id}
        onChangeIndex={(nextIndex) =>
          setLightboxState((prev) => (prev ? { ...prev, index: nextIndex } : null))
        }
        onClose={() => setLightboxState(null)}
        onDeletePhoto={handleConfirmDeletePhoto}
      />
    </div>
  )
}

function DotTab({
  label,
  active,
  onClick,
}: {
  label: string
  active: boolean
  onClick: () => void
}) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={active}
      onClick={onClick}
      className={`album-press relative inline-flex flex-col items-center py-1 text-[13.5px] tracking-[-0.01em] transition-[transform,color] duration-150 focus:outline-none ${
        active ? 'font-semibold text-ink' : 'font-medium text-mute/75 hover:text-ink'
      }`}
    >
      <span>{label}</span>
      {active ? (
        <span
          aria-hidden
          className="album-tab-dot mt-1 h-1 w-1 rounded-full bg-primary-solid"
        />
      ) : (
        <span aria-hidden className="mt-1 h-1 w-1 rounded-full opacity-0" />
      )}
    </button>
  )
}

function StoryBubble({
  label,
  fullName,
  thumbUrl,
  fallbackInitials,
  fallbackIcon,
  badge,
  active,
  onClick,
}: {
  label: string
  fullName?: string
  thumbUrl: string | null
  fallbackInitials?: string
  fallbackIcon?: ReactNode
  badge?: string
  active: boolean
  onClick: () => void
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      title={fullName ?? label}
      className="album-press flex w-[56px] shrink-0 flex-col items-center gap-1.5 text-center focus:outline-none"
    >
      <span
        className={`relative flex h-12 w-12 items-center justify-center rounded-full p-[2px] transition-colors duration-150 ${
          active
            ? 'ring-[1.75px] ring-primary-solid ring-offset-2 ring-offset-canvas'
            : 'ring-1 ring-line'
        }`}
      >
        <span className="flex h-full w-full items-center justify-center overflow-hidden rounded-full bg-primary-bg/85 text-[11px] font-semibold text-primary-text">
          {thumbUrl ? (
            <img
              src={thumbUrl}
              alt=""
              loading="lazy"
              decoding="async"
              className="h-full w-full object-cover"
            />
          ) : (
            fallbackIcon ?? fallbackInitials ?? 'T'
          )}
        </span>

        {badge && (
          <span
            aria-hidden
            className="absolute -bottom-0.5 -right-0.5 flex h-[17px] min-w-[17px] items-center justify-center rounded-full border-2 border-canvas bg-primary-solid px-1 text-[9px] font-bold tabular-nums text-white"
          >
            {badge}
          </span>
        )}
      </span>
      <span
        className={`w-full truncate text-[11px] leading-tight ${
          active ? 'font-semibold text-ink' : 'font-medium text-mute'
        }`}
      >
        {label}
      </span>
    </button>
  )
}
