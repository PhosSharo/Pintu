/**
 * Layar tamu publik Album Acara (`/a/:slug`) — Glimpse × SatuAlbum Warm-Ivory Wedding Social UI.
 *
 * - Palet Pintu gading hangat (`#FAF7F4`) + putih bersih (`#FFFFFF`) + hijau hutan-sage
 *   (`#1F2A24` / `#4E8A6E`), tanpa `backdrop-filter: blur()`, tanpa `transition: all`,
 *   gerak composite-only (`transform`, `opacity`), dan fokus khusus `:focus-visible`.
 * - Onboarding editorial 1 langkah dengan mosaik kapsul ala Glimpse.
 * - Mobile (`< 768px`): sampul atmosferik dengan fade halus ke kanvas, judul `Fraunces` italic,
 *   statistik 3 kolom berbatas garis rambut, 1 baris aksi (`Ambil Foto` + 3 ikon), strip tamu
 *   skalabel (maks 8 + `+N Lainnya`), 2 tab ikon (`Galeri` / `Feed`), dan dock pill putih 3 ikon melayang.
 * - Desktop (`>= 768px`): banner split editorial terpusat `max-w-5xl`, galeri 3–4 kolom atau
 *   Feed 2 kolom dengan sidebar kenangan sticky di kanan, tanpa dock melayang.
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
  Check,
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
  Search,
  SlidersHorizontal,
  Square,
  User,
  WifiOff,
  X,
} from 'lucide-react'
import '@fontsource-variable/fraunces/wght-italic.css'
import { albumStorage } from '../../data/albumStorage'
import { formatDate, formatDateShort, initials } from '../../lib/format'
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
  ALBUM_CONTRIBUTOR_STRIP_CAP,
  buildAlbumContributors,
  clearAlbumDeviceToken,
  extractEventMonogram,
  filterAlbumContributors,
  formatRevealCountdown,
  formatRevealCountdownCompact,
  getOrCreateAlbumDeviceToken,
  isAlbumRevealed,
  normalizeAlbumSlug,
  partitionContributorStrip,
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
  initialPhotoId?: string | null
}

type ActiveFilter =
  | { kind: 'all' }
  | { kind: 'mine' }
  | { kind: 'contributor'; participantId: string }

const TONE_DOT_COLOR: Record<AlbumFilterId, string> = {
  original: '#CFC5B9',
  warm: '#D8A366',
  mono: '#4A4744',
  night: '#364958',
}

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

export default function PublicAlbumScreen({
  slug,
  inviteToken = null,
  initialPhotoId = null,
}: PublicAlbumScreenProps) {
  const normalizedSlug = useMemo(() => normalizeAlbumSlug(slug), [slug])
  const normalizedInvite = inviteToken?.trim() || null
  const scopeKey = `${normalizedSlug}::${normalizedInvite ?? ''}`
  const [tokenState, setTokenState] = useState(() => ({
    scopeKey,
    token: getOrCreateAlbumDeviceToken(normalizedSlug, normalizedInvite),
  }))
  const deviceToken =
    tokenState.scopeKey === scopeKey
      ? tokenState.token
      : getOrCreateAlbumDeviceToken(normalizedSlug, normalizedInvite)

  useEffect(() => {
    if (tokenState.scopeKey !== scopeKey) {
      setTokenState({ scopeKey, token: deviceToken })
    }
  }, [deviceToken, scopeKey, tokenState.scopeKey])
  const requestedPhotoId = useMemo(() => {
    const explicit = initialPhotoId?.trim()
    if (explicit) return explicit
    if (typeof window === 'undefined') return null
    return new URLSearchParams(window.location.search).get('photo')?.trim() || null
  }, [initialPhotoId])

  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<{ code: AlbumErrorCode; message: string } | null>(null)
  const [album, setAlbum] = useState<PublicAlbumInfo | null>(null)
  const [reloadNonce, setReloadNonce] = useState(0)

  // Onboarding 1 langkah + pratinjau aman opsional (bila album sudah terbuka & tanpa sampul)
  const [guestNameInput, setGuestNameInput] = useState('')
  const [joinBusy, setJoinBusy] = useState(false)
  const [joinError, setJoinError] = useState<string | null>(null)
  const [onboardingPreviews, setOnboardingPreviews] = useState<string[]>([])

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

  // Mode tampilan (`grid` Galeri default / `feed` Feed) & filter aktif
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
  const [contributorSheetOpen, setContributorSheetOpen] = useState(false)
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

  // Penjaga urutan permintaan agar respons lambat dari slug/invite lama tidak pernah menimpa state baru
  const mountedRef = useRef(true)
  const activeSlugRef = useRef(normalizedSlug)
  activeSlugRef.current = normalizedSlug
  const activeScopeRef = useRef(scopeKey)
  activeScopeRef.current = scopeKey
  const activeEventIdRef = useRef<string | null>(null)
  activeEventIdRef.current = album?.config.eventId ?? null
  const albumReqSeqRef = useRef(0)
  const myPhotosReqSeqRef = useRef(0)
  const sharedPhotosReqSeqRef = useRef(0)
  const handledDeepLinkPhotoRef = useRef<string | null>(null)
  const deepLinkSearchingRef = useRef(false)
  const myPhotosLoadedRef = useRef(false)
  const sharedPhotosLoadedRef = useRef(false)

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

  // Pulihkan judul dokumen saat keluar dari rute Album Acara (warna tema dikelola global oleh NERO).
  useEffect(() => {
    const prevTitle = document.title
    return () => {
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

  // Muat informasi album publik berdasarkan slug + invite ternormalisasi dengan penjaga sequence.
  useEffect(() => {
    let cancelled = false
    const reqSeq = ++albumReqSeqRef.current
    const targetSlug = normalizedSlug
    const targetScope = scopeKey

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
    setOnboardingPreviews([])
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
    setContributorSheetOpen(false)
    setCameraOpen(false)
    setJoinError(null)
    handledDeepLinkPhotoRef.current = null
    deepLinkSearchingRef.current = false
    myPhotosLoadedRef.current = false
    sharedPhotosLoadedRef.current = false
    autoRevealStateRef.current = { key: '', attempts: 0, inFlight: false }

    void fetchPublicAlbum({ slug: targetSlug, deviceToken, inviteToken: normalizedInvite }).then((res) => {
      if (cancelled || !mountedRef.current || albumReqSeqRef.current !== reqSeq) return
      if (activeSlugRef.current !== targetSlug || activeScopeRef.current !== targetScope) return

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
  }, [normalizedSlug, normalizedInvite, scopeKey, deviceToken, reloadNonce])

  const participantId = album?.participant?.id ?? null
  const resolvedSlug = album?.config.slug ?? null
  const revealMode = album?.config.revealMode ?? null
  const revealAt = album?.config.revealAt ?? null
  const serverRevealed = album?.isRevealed ?? false
  const guestCanViewAll = album?.config.guestCanViewAll ?? false
  const totalPhotosCount = album?.totalPhotos ?? 0
  const hasCoverPath = Boolean(album?.config.coverPath)

  // Ambil maksimal 3 thumbnail aman untuk mosaik kapsul onboarding bila album sudah terbuka.
  useEffect(() => {
    if (!resolvedSlug || participantId || !serverRevealed || !guestCanViewAll || totalPhotosCount <= 0) {
      return
    }
    let cancelled = false
    const targetSlug = resolvedSlug

    void fetchPublicAlbumPhotos({
      slug: targetSlug,
      deviceToken,
      scope: 'all',
      limit: 3,
    }).then((res) => {
      if (cancelled || !mountedRef.current || activeSlugRef.current !== targetSlug) return
      if (!res.ok) return
      const urls = res.data.items
        .map((item) => safePublicAssetUrl(item.thumbPath))
        .filter((url): url is string => Boolean(url))
      setOnboardingPreviews(urls)
    })

    return () => {
      cancelled = true
    }
  }, [deviceToken, guestCanViewAll, hasCoverPath, participantId, resolvedSlug, serverRevealed, totalPhotosCount])

  // Muat Foto Saya (`scope = 'mine'`, terjaga oleh reqSeq).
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
    myPhotosLoadedRef.current = true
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
    sharedPhotosLoadedRef.current = true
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
        inviteToken: normalizedInvite,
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
    const isApproved = photo.moderationStatus === 'approved'
    setMyPhotos((prev) => {
      if (prev.some((existing) => existing.id === photo.id)) return prev
      return [photo, ...prev]
    })
    if (isApproved) {
      setSharedPhotos((prev) => {
        if (prev.some((existing) => existing.id === photo.id)) return prev
        return [photo, ...prev]
      })
    }
    setAlbum((prev) => {
      if (!prev || prev.config.eventId !== photo.eventId) return prev
      return {
        ...prev,
        totalPhotos: isApproved ? prev.totalPhotos + 1 : prev.totalPhotos,
        participant: prev.participant
          ? { ...prev.participant, photoCount: nextPhotoCount }
          : prev.participant,
      }
    })
    if (!isApproved) {
      pushBanner(
        'Foto tersimpan di Foto Saya — menunggu persetujuan admin sebelum tampil di galeri bersama.',
        'success',
      )
    }
  }, [pushBanner])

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
          pushBanner(
            'Kuota fotomu sudah penuh. Hapus salah satu foto di Foto Saya jika ingin menggantinya.',
            'warn',
          )
        } else if (summary.skippedInvalid > 0) {
          pushBanner('Pilih berkas foto (JPG, PNG, WebP, atau HEIC).', 'warn')
        }
        return
      }

      if (summary.skippedForQuota > 0) {
        pushBanner(
          `${summary.accepted} foto diunggah. ${summary.skippedForQuota} foto dilewati karena batas kuota.`,
          'warn',
        )
      } else if (summary.skippedInvalid > 0) {
        pushBanner(
          `${summary.accepted} foto diunggah. ${summary.skippedInvalid} berkas bukan gambar dilewati.`,
          'neutral',
        )
      }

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
    const targetScope = scopeKey
    setJoinBusy(true)
    setJoinError(null)

    const res = await joinPublicAlbum({
      slug: targetSlug,
      displayName: cleanName,
      deviceToken,
      inviteToken: normalizedInvite,
    })

    if (!mountedRef.current || activeSlugRef.current !== targetSlug || activeScopeRef.current !== targetScope) {
      return
    }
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
      pushBanner('Foto dihapus dari Foto Saya.', 'neutral')
      return true
    },
    [deviceToken, pushBanner, resolvedSlug],
  )

  const handleSwitchViewMode = (next: AlbumViewMode) => {
    setViewMode(next)
    writeAlbumViewMode(next)
  }

  const handleSwitchIdentity = useCallback(() => {
    clearAlbumDeviceToken(normalizedSlug, normalizedInvite)
    if (normalizedInvite) {
      clearAlbumDeviceToken(normalizedSlug, null)
    }

    setInfoSheetOpen(false)
    setContributorSheetOpen(false)
    setMobileZipWarningOpen(false)
    setPostSheetOpen(false)
    setLightboxState(null)
    setCameraOpen(false)

    if (typeof window !== 'undefined' && window.history?.replaceState) {
      const url = new URL(window.location.href)
      if (url.searchParams.has('invite')) {
        url.searchParams.delete('invite')
        window.history.replaceState(
          window.history.state,
          '',
          `${url.pathname}${url.search}${url.hash}`,
        )
        window.dispatchEvent(new PopStateEvent('popstate'))
      }
    }

    // Cetak token anonim baru agar pengguna tanpa ?invite pun langsung kembali ke onboarding.
    const freshAnonToken = getOrCreateAlbumDeviceToken(normalizedSlug, null)
    setTokenState({ scopeKey: `${normalizedSlug}::`, token: freshAnonToken })
    setReloadNonce((n) => n + 1)
  }, [normalizedSlug, normalizedInvite])

  // Daftar tamu kontributor (>= 1 foto) diurutkan dari pengunggah terbaru/teraktif,
  // tanpa menduplikasi diri sendiri (sudah ada di bubble Foto Saya).
  const storyContributors = useMemo(
    () =>
      buildAlbumContributors(sharedPhotos, participantId).map((entry) => ({
        ...entry,
        latestThumbUrl: safePublicAssetUrl(entry.latestThumbPath),
      })),
    [participantId, sharedPhotos],
  )

  const contributorStrip = useMemo(
    () =>
      partitionContributorStrip(storyContributors, {
        cap: ALBUM_CONTRIBUTOR_STRIP_CAP,
        activeParticipantId:
          activeFilter.kind === 'contributor' ? activeFilter.participantId : null,
      }),
    [activeFilter, storyContributors],
  )

  useEffect(() => {
    if (activeFilter.kind !== 'contributor') return
    if (!storyContributors.some((c) => c.id === activeFilter.participantId)) {
      setActiveFilter({ kind: 'all' })
    }
  }, [activeFilter, storyContributors])

  const canViewShared = Boolean(album?.isRevealed && album.config.guestCanViewAll)

  // Deep-link `?photo=<photoId>` dari kode QR dinding proyektor (`/a/:slug/layar`):
  // begitu peserta masuk dan galeri termuat, langsung buka foto tersebut di AlbumLightbox.
  useEffect(() => {
    if (!requestedPhotoId || !resolvedSlug || !participantId) return
    if (handledDeepLinkPhotoRef.current === requestedPhotoId) return

    if (canViewShared) {
      if (!sharedPhotosLoadedRef.current || sharedPhotosLoading) return
      const sharedIdx = sharedPhotos.findIndex((p) => p.id === requestedPhotoId)
      if (sharedIdx >= 0) {
        handledDeepLinkPhotoRef.current = requestedPhotoId
        setLightboxState({ photos: [...sharedPhotos], index: sharedIdx })
        return
      }
      const mineIdx = myPhotos.findIndex((p) => p.id === requestedPhotoId)
      if (mineIdx >= 0) {
        handledDeepLinkPhotoRef.current = requestedPhotoId
        setLightboxState({ photos: [...myPhotos], index: mineIdx })
        return
      }

      if (!sharedPhotosHasMore || !sharedPhotosCursor || deepLinkSearchingRef.current) {
        if (!sharedPhotosHasMore && !deepLinkSearchingRef.current) {
          handledDeepLinkPhotoRef.current = requestedPhotoId
          pushBanner('Foto yang dipindai tidak ditemukan di album ini.', 'warn')
        }
        return
      }

      // Foto mungkin berada di luar 24 foto pertama (mis. posisi 25-30 di layar proyektor):
      // telusuri beberapa halaman berikutnya tanpa mengubah tampilan bila belum ketemu.
      deepLinkSearchingRef.current = true
      const reqSeq = sharedPhotosReqSeqRef.current
      const targetSlug = resolvedSlug
      const targetPhotoId = requestedPhotoId

      void (async () => {
        let cursor: string | null = sharedPhotosCursor
        let hasMore: boolean = sharedPhotosHasMore
        const combined = [...sharedPhotos]
        const seen = new Set(combined.map((p) => p.id))
        let foundIdx = -1

        try {
          for (let step = 0; step < 4 && cursor && hasMore; step++) {
            const page = await fetchPublicAlbumPhotos({
              slug: targetSlug,
              deviceToken,
              scope: 'all',
              cursor,
              limit: 48,
            })
            if (
              !mountedRef.current ||
              sharedPhotosReqSeqRef.current !== reqSeq ||
              activeSlugRef.current !== targetSlug
            ) {
              return
            }
            if (!page.ok) break
            for (const item of page.data.items) {
              if (!seen.has(item.id)) {
                seen.add(item.id)
                combined.push(item)
              }
            }
            cursor = page.data.nextCursor
            hasMore = page.data.hasMore
            foundIdx = combined.findIndex((p) => p.id === targetPhotoId)
            if (foundIdx >= 0) break
          }

          if (
            !mountedRef.current ||
            sharedPhotosReqSeqRef.current !== reqSeq ||
            activeSlugRef.current !== targetSlug
          ) {
            return
          }

          setSharedPhotos(combined)
          setSharedPhotosCursor(cursor)
          setSharedPhotosHasMore(hasMore)
          handledDeepLinkPhotoRef.current = targetPhotoId

          if (foundIdx >= 0) {
            setLightboxState({ photos: combined, index: foundIdx })
          } else {
            pushBanner('Foto yang dipindai tidak ditemukan di album ini.', 'warn')
          }
        } finally {
          deepLinkSearchingRef.current = false
        }
      })()
      return
    }

    // Jika galeri bersama belum terbuka atau dibatasi, tetap cek Foto Saya terlebih dahulu.
    if (!myPhotosLoadedRef.current || myPhotosLoading) return
    const mineIdx = myPhotos.findIndex((p) => p.id === requestedPhotoId)
    handledDeepLinkPhotoRef.current = requestedPhotoId
    if (mineIdx >= 0) {
      setLightboxState({ photos: [...myPhotos], index: mineIdx })
    } else if (!album?.isRevealed) {
      pushBanner('Foto ini akan terbuka otomatis saat galeri bersama dibuka.', 'neutral')
    } else {
      pushBanner('Foto yang dipindai tidak tersedia di galeri ini.', 'warn')
    }
  }, [
    album?.isRevealed,
    canViewShared,
    deviceToken,
    myPhotos,
    myPhotosLoading,
    participantId,
    pushBanner,
    requestedPhotoId,
    resolvedSlug,
    sharedPhotos,
    sharedPhotosCursor,
    sharedPhotosHasMore,
    sharedPhotosLoading,
  ])

  const displayedPhotos = useMemo(() => {
    if (!canViewShared || activeFilter.kind === 'mine') {
      return myPhotos
    }
    if (activeFilter.kind === 'contributor') {
      return sharedPhotos.filter((p) => p.participantId === activeFilter.participantId)
    }
    return sharedPhotos
  }, [activeFilter, canViewShared, myPhotos, sharedPhotos])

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

  const shortDateLabel = useMemo(
    () => (album?.event.date ? formatDateShort(album.event.date) : ''),
    [album?.event.date],
  )

  // =========================================================================
  //  1. STATUS MEMUAT (KERANGKA SATUALBUM × GLIMPSE GADING HANGAT)
  // =========================================================================
  if (loading) {
    return (
      <div className="album-theme h-dvh overflow-y-auto [overscroll-behavior-y:contain]">
        <main
          className="mx-auto max-w-5xl"
          role="status"
          aria-label="Memuat album acara"
          aria-busy="true"
        >
          {/* Kerangka hero mobile */}
          <div className="md:hidden">
            <div className="album-skeleton h-48 w-full" />
            <div className="px-5 pt-4">
              <div className="mx-auto album-skeleton h-7 w-48 rounded-full" />
              <div className="mt-4 grid grid-cols-3 gap-4 px-4">
                <div className="album-skeleton mx-auto h-9 w-16 rounded-xl" />
                <div className="album-skeleton mx-auto h-9 w-16 rounded-xl" />
                <div className="album-skeleton mx-auto h-9 w-16 rounded-xl" />
              </div>
              <div className="mt-4 flex gap-2">
                <div className="album-skeleton h-11 flex-1 rounded-full" />
                <div className="album-skeleton h-11 w-11 rounded-xl" />
                <div className="album-skeleton h-11 w-11 rounded-xl" />
                <div className="album-skeleton h-11 w-11 rounded-xl" />
              </div>
            </div>
          </div>

          {/* Kerangka split editorial desktop */}
          <div className="hidden px-6 pt-6 md:grid md:grid-cols-[320px_1fr] md:items-center md:gap-8">
            <div className="album-skeleton aspect-[16/10] w-full rounded-2xl" />
            <div className="space-y-3">
              <div className="album-skeleton h-3.5 w-32 rounded-full" />
              <div className="album-skeleton h-9 w-64 rounded-full" />
              <div className="album-skeleton h-10 w-72 rounded-xl" />
              <div className="flex gap-2 pt-1">
                <div className="album-skeleton h-10 w-36 rounded-full" />
                <div className="album-skeleton h-10 w-24 rounded-full" />
                <div className="album-skeleton h-10 w-24 rounded-full" />
              </div>
            </div>
          </div>

          <div className="space-y-4 px-4 py-5 md:px-6">
            <div className="flex gap-3.5 py-2">
              {[0, 1, 2, 3, 4].map((idx) => (
                <div key={idx} className="flex flex-col items-center gap-1.5">
                  <div className="album-skeleton h-[52px] w-[52px] rounded-full" />
                  <div className="album-skeleton h-2.5 w-11 rounded-full" />
                </div>
              ))}
            </div>
            <div className="grid grid-cols-2 gap-2.5 md:grid-cols-3 md:gap-3.5 lg:grid-cols-4">
              <div className="album-skeleton aspect-[3/4] rounded-2xl" />
              <div className="album-skeleton aspect-square rounded-2xl" />
              <div className="album-skeleton hidden aspect-[4/5] rounded-2xl md:block" />
              <div className="album-skeleton hidden aspect-[4/3] rounded-2xl lg:block" />
            </div>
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
                className="album-press mt-6 inline-flex min-h-[46px] w-full items-center justify-center gap-2 rounded-full bg-[var(--album-forest)] px-5 text-sm font-semibold text-[var(--album-forest-ink)] transition-[transform,opacity] duration-150"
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
  //  3. ONBOARDING EDITORIAL MOSAIK KAPSUL (ALA GLIMPSE — WARM IVORY)
  // =========================================================================
  if (!album.participant) {
    const monogram = extractEventMonogram(eventTitle)
    const eyebrowDate = shortDateLabel ? `ALBUM ACARA · ${shortDateLabel.toUpperCase()}` : 'ALBUM ACARA'
    const mosaicImages = coverUrl
      ? [coverUrl, onboardingPreviews[0] ?? coverUrl, onboardingPreviews[1] ?? coverUrl]
      : onboardingPreviews

    return (
      <div className="album-theme h-dvh overflow-y-auto [overscroll-behavior-y:contain]">
        <main
          className="album-enter mx-auto flex min-h-full w-full max-w-md flex-col justify-between px-5 py-8 sm:py-10"
          style={{
            paddingTop: 'max(2rem, env(safe-area-inset-top))',
            paddingBottom: 'max(2rem, env(safe-area-inset-bottom))',
          }}
        >
          {/* Atas: Eyebrow tanggal & judul pasangan Fraunces italic */}
          <header className="text-center">
            <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-mute tabular-nums">
              {eyebrowDate}
            </p>
            <h1 className="mt-2 font-display text-[32px] italic font-normal leading-[1.12] tracking-[-0.02em] text-ink [overflow-wrap:anywhere] sm:text-[36px]">
              {conciseTitle}
            </h1>
            <p className="mt-2 text-xs font-medium tabular-nums text-mute">
              {album.totalPhotos} momen · {album.participantCount} tamu
            </p>
          </header>

          {/* Tengah: Mosaik kapsul horizontal ala Glimpse (pure CSS, ringan & tajam) */}
          <OnboardingCapsuleMosaic
            images={mosaicImages}
            monogram={monogram}
            eventTitle={conciseTitle}
          />

          {/* Bawah: Satu input nama bersih + tombol penuh bulat deep-sage Masuk Album */}
          <section aria-label="Masuk ke album acara" className="w-full">
            <form className="space-y-3" onSubmit={(e) => void handleJoinSubmit(e)}>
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
                  className="min-h-[50px] w-full rounded-2xl border border-line bg-surface px-4 text-base text-ink placeholder:text-mute/70 transition-[border-color] duration-150 disabled:opacity-55"
                />
                {album.prefillGuestName && (
                  <p className="mt-1.5 text-xs text-mute">
                    Nama dari undanganmu sudah terisi — ubah bila perlu.
                  </p>
                )}
              </div>

              {joinError && (
                <p
                  role="alert"
                  className="flex items-start gap-2 rounded-2xl border border-absent-text/30 bg-absent-bg px-3.5 py-2.5 text-xs font-medium text-absent-text"
                >
                  <AlertCircle size={15} className="mt-0.5 shrink-0" aria-hidden />
                  <span>{joinError}</span>
                </p>
              )}

              <button
                type="submit"
                disabled={joinBusy}
                className="album-press flex min-h-[52px] w-full items-center justify-center gap-2 rounded-full bg-[var(--album-forest)] px-6 text-sm font-semibold text-[var(--album-forest-ink)] transition-[transform,opacity] duration-150 hover:opacity-95 disabled:opacity-50"
              >
                {joinBusy ? (
                  <>
                    <Loader2 size={16} className="animate-spin" aria-hidden />
                    Membuka album…
                  </>
                ) : (
                  'Masuk Album'
                )}
              </button>
            </form>

            <p className="mt-3.5 text-center text-xs text-mute">
              Bagikan hingga{' '}
              <span className="font-semibold tabular-nums text-ink">
                {album.config.maxPhotosPerGuest} foto
              </span>{' '}
              ·{' '}
              {effectiveRevealed
                ? 'Galeri bersama sudah terbuka'
                : formatCountdownPhrase(album.config.revealAt, nowMs)}
            </p>
          </section>
        </main>
      </div>
    )
  }

  // =========================================================================
  //  4. ALBUM KENANGAN (SATUALBUM HERO + GLIMPSE SOCIAL STRIP & FEED)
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

  const isViewingMineOnly = !canViewShared || activeFilter.kind === 'mine'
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

  const latestMineThumb = myPhotos[0]
    ? safePublicAssetUrl(myPhotos[0].thumbPath)
    : uploadQueue.items[0]?.previewUrl ?? null

  const pendingMyPhotosCount = myPhotos.reduce(
    (acc, item) => acc + (item.moderationStatus === 'pending' ? 1 : 0),
    0,
  )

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
    if (isQuotaFull) {
      pushBanner(
        'Kuota fotomu sudah penuh. Hapus salah satu foto di Foto Saya jika ingin menggantinya.',
        'warn',
      )
      return
    }
    nativeCameraRef.current?.click()
  }

  const openGalleryPicker = () => {
    if (isQuotaFull) {
      pushBanner(
        'Kuota fotomu sudah penuh. Hapus salah satu foto di Foto Saya jika ingin menggantinya.',
        'warn',
      )
      return
    }
    fileInputRef.current?.click()
  }

  const openNativeCameraFromViewfinder = () => {
    nativeCameraRef.current?.click()
    setCameraOpen(false)
  }

  const scrollToTop = () => {
    scrollContainerRef.current?.scrollTo({ top: 0, behavior: 'smooth' })
  }

  const overlayLocked =
    cameraOpen || lightboxState !== null || postSheetOpen || infoSheetOpen || contributorSheetOpen

  const totalVisibleCount =
    activeFilter.kind === 'all' && canViewShared
      ? Math.max(album.totalPhotos, displayedPhotos.length)
      : displayedPhotos.length

  const middleStatValue = effectiveRevealed
    ? album.config.guestCanViewAll
      ? 'Terbuka'
      : 'Pribadi'
    : compactCountdown
  const middleStatLabel = effectiveRevealed ? 'Galeri' : 'Tersisa'

  const emptyCopy = isViewingMineOnly
    ? {
        title: 'Belum ada foto di Foto Saya',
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

  const desktopFeedSidebar = (
    <DesktopFeedSidebar
      monogram={monogram}
      conciseTitle={conciseTitle}
      eventDateLabel={eventDateLabel}
      participantName={album.participant.displayName}
      totalPhotos={album.totalPhotos}
      participantCount={album.participantCount}
      isRevealed={effectiveRevealed}
      guestCanViewAll={album.config.guestCanViewAll}
      countdownHeadline={countdownHeadline}
      remaining={remaining}
      maxPhotos={maxPhotos}
      rollProgressRatio={rollProgressRatio}
      isQuotaFull={isQuotaFull}
      activeToneLabel={activePreset.label}
      downloadableCount={downloadableCount}
      isZipBusy={isZipBusy}
      onOpenPostSheet={() => setPostSheetOpen(true)}
      onDropFiles={(files) => handleIncomingFiles(files, selectedFilter)}
      onDownloadZip={() => void runZipExport('all')}
    />
  )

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

      {/* ===================================================================== */}
      {/* A1. HERO SAMPUL ATMOSFERIK + STATISTIK + AKSI (KHUSUS MOBILE < 768px) */}
      {/* ===================================================================== */}
      <header className="md:hidden">
        <div className="relative h-48 w-full overflow-hidden">
          {coverUrl ? (
            <img
              src={coverUrl}
              alt={`Sampul ${conciseTitle}`}
              className="h-full w-full object-cover"
            />
          ) : (
            <EditorialCoverArtwork monogram={monogram} />
          )}

          {/* Fade lembut menyatu ke kanvas gading hangat (#FAF7F4) */}
          <div className="album-cover-fade pointer-events-none absolute inset-0" aria-hidden />

          {/* Status unggah aktif melayang ringan di pojok kanan atas saat mengunggah */}
          {uploadQueue.activeUploadCount > 0 && (
            <div
              className="absolute right-3.5 top-3 z-10"
              style={{ marginTop: 'env(safe-area-inset-top)' }}
            >
              <span
                role="status"
                aria-live="polite"
                className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface px-3 py-1 text-[11px] font-semibold tabular-nums text-primary-text shadow-soft"
              >
                <Loader2 size={11} className="animate-spin" aria-hidden />
                <span>Mengunggah {uploadQueue.activeUploadCount}</span>
              </span>
            </div>
          )}

          {/* Judul Fraunces serif terpusat bersandar di tepi bawah fade */}
          <div className="absolute inset-x-4 bottom-1.5 text-center">
            {shortDateLabel && (
              <p className="mb-0.5 text-[10.5px] font-semibold uppercase tracking-[0.16em] text-mute/90">
                {shortDateLabel}
              </p>
            )}
            <h1 className="font-display text-[28px] italic font-normal leading-[1.12] tracking-[-0.02em] text-ink [overflow-wrap:anywhere]">
              {conciseTitle}
            </h1>
          </div>
        </div>

        {/* Statistik 3 kolom dengan pembatas hairline vertikal 1px (tanpa kotak kartu) */}
        <div className="mx-auto grid max-w-sm grid-cols-[1fr_auto_1fr_auto_1fr] items-center px-5 pb-1 pt-2.5 text-center">
          <div>
            <span className="block text-[20px] font-semibold leading-tight tabular-nums text-ink">
              {album.totalPhotos}
            </span>
            <span className="mt-0.5 block text-[11px] font-medium text-mute">Momen</span>
          </div>
          <span className="h-7 w-px bg-line" aria-hidden />
          <div>
            <span
              className={`block text-[18px] font-semibold leading-tight tabular-nums ${
                effectiveRevealed && album.config.guestCanViewAll ? 'text-primary-text' : 'text-ink'
              }`}
            >
              {middleStatValue}
            </span>
            <span className="mt-0.5 block text-[11px] font-medium text-mute">
              {middleStatLabel}
            </span>
          </div>
          <span className="h-7 w-px bg-line" aria-hidden />
          <div>
            <span className="block text-[20px] font-semibold leading-tight tabular-nums text-ink">
              {album.participantCount}
            </span>
            <span className="mt-0.5 block text-[11px] font-medium text-mute">Tamu</span>
          </div>
        </div>

        {/* Bilah Aksi Signature 1 Baris: Pill Ambil Foto lebar + 3 tombol ikon kompak */}
        <div className="flex items-center gap-2 px-4 pb-2 pt-3.5">
          <button
            type="button"
            onClick={openNativeCamera}
            aria-disabled={isQuotaFull}
            className={`album-press inline-flex h-11 flex-1 items-center justify-center gap-2 rounded-full px-4 text-sm font-semibold transition-[transform,opacity] duration-150 ${
              isQuotaFull
                ? 'bg-[var(--album-forest)]/45 text-[var(--album-forest-ink)]'
                : 'bg-[var(--album-forest)] text-[var(--album-forest-ink)] hover:opacity-95'
            }`}
          >
            <Camera size={17} strokeWidth={2} aria-hidden />
            <span>{isQuotaFull ? 'Kuota Penuh' : 'Ambil Foto'}</span>
          </button>

          <button
            type="button"
            onClick={openGalleryPicker}
            aria-label="Unggah dari galeri"
            title="Unggah Galeri"
            className="album-press flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-line bg-surface text-ink transition-[transform,background-color] duration-150 hover:bg-subtle"
          >
            <Images size={18} strokeWidth={1.85} aria-hidden />
          </button>

          <button
            type="button"
            onClick={() => setPostSheetOpen(true)}
            aria-label={`Pilih tone film (${activePreset.label}) dan pratinjau filter`}
            title={`Tone · ${activePreset.label}`}
            className="album-press relative flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-line bg-surface text-ink transition-[transform,background-color] duration-150 hover:bg-subtle"
          >
            <SlidersHorizontal size={17} strokeWidth={1.85} aria-hidden />
            <span
              aria-hidden
              className="absolute right-2 top-2 h-2 w-2 rounded-full ring-1 ring-surface"
              style={{ backgroundColor: TONE_DOT_COLOR[selectedFilter] }}
            />
          </button>

          <button
            type="button"
            onClick={() => setInfoSheetOpen(true)}
            aria-label="Info album dan unduh ZIP"
            aria-expanded={infoSheetOpen}
            title="Info & Unduh ZIP"
            className="album-press flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-line bg-surface text-ink transition-[transform,background-color] duration-150 hover:bg-subtle"
          >
            <Info size={18} strokeWidth={1.85} aria-hidden />
          </button>
        </div>
      </header>

      {/* ===================================================================== */}
      {/* A2. BANNER SPLIT EDITORIAL TERPUSAT (DESKTOP / TABLET >= 768px)       */}
      {/* ===================================================================== */}
      <header className="hidden md:block">
        <div className="mx-auto max-w-5xl px-6 pb-3 pt-6">
          <div className="grid grid-cols-[minmax(0,264px)_minmax(0,1fr)] items-center gap-7 lg:grid-cols-[336px_minmax(0,1fr)] lg:gap-9">
            {/* Kiri: Sampul berbingkai rounded-2xl */}
            <div className="album-masonry-card aspect-[16/10] w-full overflow-hidden rounded-2xl border border-line/85 bg-subtle shadow-soft">
              {coverUrl ? (
                <img
                  src={coverUrl}
                  alt={`Sampul ${conciseTitle}`}
                  className="h-full w-full object-cover"
                />
              ) : (
                <EditorialCoverArtwork monogram={monogram} compact />
              )}
            </div>

            {/* Kanan: Judul Fraunces + Statistik Hairline 3 Kolom + Aksi Bersih */}
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-mute">
                  {eventDateLabel ? `Album Acara · ${eventDateLabel}` : 'Album Acara'}
                </p>
                {uploadQueue.activeUploadCount > 0 && (
                  <span
                    role="status"
                    aria-live="polite"
                    className="inline-flex items-center gap-1.5 rounded-full bg-primary-bg/85 px-2.5 py-0.5 text-[11px] font-semibold tabular-nums text-primary-text"
                  >
                    <Loader2 size={11} className="animate-spin" aria-hidden />
                    <span>Mengunggah {uploadQueue.activeUploadCount}</span>
                  </span>
                )}
              </div>

              <button
                type="button"
                onClick={scrollToTop}
                className="mt-1.5 block max-w-full rounded-lg text-left"
              >
                <h1 className="font-display text-[32px] italic font-normal leading-[1.12] tracking-[-0.02em] text-ink [overflow-wrap:anywhere] lg:text-[36px]">
                  {conciseTitle}
                </h1>
              </button>

              {/* Statistik 3 kolom berbatas garis rambut */}
              <div className="mt-3.5 inline-flex items-center gap-6">
                <div>
                  <span className="block text-[20px] font-semibold leading-tight tabular-nums text-ink">
                    {album.totalPhotos}
                  </span>
                  <span className="mt-0.5 block text-[11px] font-medium text-mute">Momen</span>
                </div>
                <span className="h-7 w-px bg-line" aria-hidden />
                <div>
                  <span
                    className={`block text-[18px] font-semibold leading-tight tabular-nums ${
                      effectiveRevealed && album.config.guestCanViewAll
                        ? 'text-primary-text'
                        : 'text-ink'
                    }`}
                  >
                    {middleStatValue}
                  </span>
                  <span className="mt-0.5 block text-[11px] font-medium text-mute">
                    {middleStatLabel}
                  </span>
                </div>
                <span className="h-7 w-px bg-line" aria-hidden />
                <div>
                  <span className="block text-[20px] font-semibold leading-tight tabular-nums text-ink">
                    {album.participantCount}
                  </span>
                  <span className="mt-0.5 block text-[11px] font-medium text-mute">Tamu</span>
                </div>
              </div>

              {/* Bilah Aksi Desktop */}
              <div className="mt-5 flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setPostSheetOpen(true)}
                  className="album-press inline-flex h-10 items-center gap-1.5 rounded-full bg-[var(--album-forest)] px-5 text-xs font-semibold text-[var(--album-forest-ink)] transition-[transform,opacity] duration-150 hover:opacity-95"
                >
                  <Plus size={15} strokeWidth={2.4} aria-hidden />
                  <span>Bagikan Foto</span>
                </button>

                {displayedPhotos.length > 0 && (
                  <button
                    type="button"
                    disabled={isZipBusy}
                    onClick={() => (selectMode ? exitSelectMode() : setSelectMode(true))}
                    aria-pressed={selectMode}
                    className={`album-press inline-flex h-10 items-center gap-1.5 rounded-full border px-3.5 text-xs font-semibold transition-[transform,background-color,border-color,color,opacity] duration-150 disabled:opacity-40 ${
                      selectMode
                        ? 'border-primary-solid bg-primary-bg/80 text-primary-text'
                        : 'border-line bg-surface text-ink hover:bg-subtle'
                    }`}
                  >
                    <CheckSquare size={14} className="text-primary-text" aria-hidden />
                    <span>{selectMode ? 'Batal Pilih' : 'Pilih Foto'}</span>
                  </button>
                )}

                {downloadableCount > 0 && (
                  <button
                    type="button"
                    disabled={isZipBusy}
                    onClick={() => void runZipExport('all')}
                    className="album-press inline-flex h-10 items-center gap-1.5 rounded-full border border-line bg-surface px-3.5 text-xs font-semibold text-ink transition-[transform,background-color,opacity] duration-150 hover:bg-subtle disabled:opacity-45"
                  >
                    {isZipBusy ? (
                      <Loader2 size={14} className="animate-spin text-primary-text" aria-hidden />
                    ) : (
                      <Archive size={14} className="text-primary-text" aria-hidden />
                    )}
                    <span>Unduh ZIP</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => setInfoSheetOpen(true)}
                  aria-label="Info album"
                  aria-expanded={infoSheetOpen}
                  className="album-press inline-flex h-10 items-center gap-1.5 rounded-full border border-line bg-surface px-3.5 text-xs font-semibold text-ink transition-[transform,background-color] duration-150 hover:bg-subtle"
                >
                  <Info size={14} className="text-primary-text" aria-hidden />
                  <span>Info</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      </header>

      {/* ===================================================================== */}
      {/* B. STRIP KONTRIBUTOR SKALABEL (MAKS 8 TAMU + +N LAINNYA -> PILIH TAMU) */}
      {/* ===================================================================== */}
      <section aria-label="Saring foto berdasarkan tamu">
        <div className="mx-auto max-w-5xl px-4 pt-1 md:px-6 md:pt-2">
          <div className="album-stories-strip">
            {canViewShared && (
              <StoryBubble
                label="Semua"
                thumbUrl={null}
                active={activeFilter.kind === 'all'}
                fallbackIcon={<Images size={18} aria-hidden />}
                onClick={() => setActiveFilter({ kind: 'all' })}
              />
            )}

            <StoryBubble
              label="Foto Saya"
              subLabel={`${usedCount}/${maxPhotos}`}
              fullName={`${album.participant.displayName} (${usedCount}/${maxPhotos})`}
              thumbUrl={latestMineThumb}
              fallbackInitials={initials(album.participant.displayName) || undefined}
              fallbackIcon={<User size={18} aria-hidden />}
              active={!canViewShared || activeFilter.kind === 'mine'}
              onClick={() => setActiveFilter({ kind: 'mine' })}
            />

            {/* Tamu terpilih dari luar 8 teratas tampil menonjol & bisa dibersihkan 1 ketukan */}
            {canViewShared && contributorStrip.selectedOverflow && (
              <StoryBubble
                key={`selected-${contributorStrip.selectedOverflow.id}`}
                label={contributorStrip.selectedOverflow.shortName}
                subLabel={`${contributorStrip.selectedOverflow.photoCount} foto`}
                fullName={`${contributorStrip.selectedOverflow.name} (${contributorStrip.selectedOverflow.photoCount} foto) — ketuk untuk hapus filter`}
                thumbUrl={contributorStrip.selectedOverflow.latestThumbUrl}
                fallbackInitials={initials(contributorStrip.selectedOverflow.name) || 'T'}
                active
                clearable
                onClick={() => setActiveFilter({ kind: 'all' })}
              />
            )}

            {canViewShared &&
              contributorStrip.visible.map((c) => {
                const isActive =
                  activeFilter.kind === 'contributor' && activeFilter.participantId === c.id
                return (
                  <StoryBubble
                    key={c.id}
                    label={c.shortName}
                    fullName={`${c.name} (${c.photoCount} foto)`}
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

            {canViewShared && contributorStrip.overflowCount > 0 && (
              <button
                type="button"
                onClick={() => setContributorSheetOpen(true)}
                aria-label={`Lihat ${contributorStrip.overflowCount} tamu lainnya`}
                aria-haspopup="dialog"
                aria-expanded={contributorSheetOpen}
                className="album-press flex w-[62px] shrink-0 flex-col items-center rounded-xl text-center"
              >
                <span
                  className={`flex h-[52px] w-[52px] items-center justify-center rounded-full border text-sm font-semibold tabular-nums transition-[background-color,border-color,color] duration-150 ${
                    contributorStrip.selectedOverflow
                      ? 'border-primary-solid/50 bg-primary-bg/65 text-primary-text'
                      : 'border-line bg-surface text-ink hover:border-primary-solid/55 hover:bg-subtle'
                  }`}
                >
                  +{contributorStrip.overflowCount}
                </span>
                <span className="mt-1.5 w-full truncate text-[11.5px] font-medium leading-tight text-mute">
                  Lainnya
                </span>
              </button>
            )}
          </div>
        </div>
      </section>

      {/* ===================================================================== */}
      {/* C. CRISP VIEW TABS (GLIMPSE UNDERLINE/ICON TABS: GALERI + FEED SAJA)  */}
      {/* ===================================================================== */}
      <div className="mx-auto max-w-5xl px-4 pb-3 pt-1 md:px-6 md:pb-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line/85">
          {/* 2 tab ikon bersih dengan indikator garis bawah tipis */}
          <div role="tablist" aria-label="Mode tampilan album" className="flex items-center gap-5">
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === 'grid'}
              onClick={() => handleSwitchViewMode('grid')}
              className={`album-press relative inline-flex items-center gap-1.5 pb-2.5 pt-1.5 text-xs transition-colors duration-150 ${
                viewMode === 'grid'
                  ? 'font-semibold text-ink'
                  : 'font-medium text-mute hover:text-ink'
              }`}
            >
              <LayoutGrid
                size={15}
                strokeWidth={viewMode === 'grid' ? 2.1 : 1.75}
                aria-hidden
              />
              <span>Galeri</span>
              <span className="tabular-nums text-[11px] text-mute">{totalVisibleCount}</span>
              {viewMode === 'grid' && (
                <span
                  aria-hidden
                  className="absolute inset-x-0 -bottom-px h-[2px] rounded-full bg-[var(--album-forest)]"
                />
              )}
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={viewMode === 'feed'}
              onClick={() => handleSwitchViewMode('feed')}
              className={`album-press relative inline-flex items-center gap-1.5 pb-2.5 pt-1.5 text-xs transition-colors duration-150 ${
                viewMode === 'feed'
                  ? 'font-semibold text-ink'
                  : 'font-medium text-mute hover:text-ink'
              }`}
            >
              <Rows3
                size={15}
                strokeWidth={viewMode === 'feed' ? 2.1 : 1.75}
                aria-hidden
              />
              <span>Feed</span>
              {viewMode === 'feed' && (
                <span
                  aria-hidden
                  className="absolute inset-x-0 -bottom-px h-[2px] rounded-full bg-[var(--album-forest)]"
                />
              )}
            </button>
          </div>

          {/* Kanan: Kontrol multi-pilih desktop atau chip filter kontributor/retry */}
          <div className="flex flex-wrap items-center gap-2 pb-2">
            {!selectMode && !isViewingMineOnly && pendingMyPhotosCount > 0 && (
              <button
                type="button"
                onClick={() => setActiveFilter({ kind: 'mine' })}
                className="album-press inline-flex h-7 items-center gap-1.5 rounded-full bg-warn-bg px-2.5 text-[11px] font-semibold text-warn-text transition-[transform,opacity] duration-150 hover:opacity-90"
              >
                <Clock size={12} aria-hidden />
                <span className="tabular-nums">{pendingMyPhotosCount} menunggu persetujuan · Foto Saya</span>
              </button>
            )}
            {selectMode ? (
              <>
                <span className="text-xs font-semibold tabular-nums text-ink">
                  {selectedIds.size} dipilih
                </span>
                <button
                  type="button"
                  onClick={handleToggleSelectAll}
                  className="album-press inline-flex h-8 items-center gap-1.5 rounded-full border border-line bg-surface px-3 text-xs font-semibold text-ink transition-[transform,background-color] duration-150 hover:bg-subtle"
                >
                  {allDisplayedSelected ? (
                    <>
                      <Square size={12} aria-hidden />
                      <span>Batal Semua</span>
                    </>
                  ) : (
                    <>
                      <CheckSquare size={12} aria-hidden />
                      <span>Pilih Semua</span>
                    </>
                  )}
                </button>
                <button
                  type="button"
                  disabled={selectedIds.size === 0 || isZipBusy}
                  onClick={() => void runZipExport('selected')}
                  className="album-press inline-flex h-8 items-center gap-1.5 rounded-full bg-[var(--album-forest)] px-3.5 text-xs font-semibold text-[var(--album-forest-ink)] transition-[transform,opacity] duration-150 disabled:opacity-40"
                >
                  <Download size={13} aria-hidden />
                  <span>Unduh Terpilih ({selectedIds.size})</span>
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
                {activeContributor && (
                  <button
                    type="button"
                    onClick={() => setActiveFilter({ kind: 'all' })}
                    className="album-press inline-flex h-7 items-center gap-1 rounded-full bg-primary-bg/75 px-2.5 text-[11px] font-semibold text-primary-text transition-[transform,background-color] duration-150 hover:bg-primary-bg"
                  >
                    <span>Foto {activeContributor.shortName}</span>
                    <X size={11} aria-hidden />
                  </button>
                )}

                {uploadQueue.failedCount > 0 && (
                  <button
                    type="button"
                    onClick={uploadQueue.retryAllFailed}
                    className="album-press inline-flex h-7 items-center gap-1 rounded-full bg-absent-bg px-2.5 text-[11px] font-semibold text-absent-text"
                  >
                    <RotateCcw size={11} aria-hidden />
                    <span>Coba ulang ({uploadQueue.failedCount})</span>
                  </button>
                )}
              </>
            )}
          </div>
        </div>
      </div>

      {/* ===================================================================== */}
      {/* KONTEN UTAMA (RATA max-w-5xl, pb-24 AMAN DARI FLOATING PILL DOCK)     */}
      {/* ===================================================================== */}
      <main className="pb-24 md:pb-16">
        {/* Pemberitahuan singkat */}
        {bannerNotice && (
          <div className="mx-auto mb-3.5 max-w-5xl px-4 md:px-6">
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

        {/* Catatan pra-reveal hangat / galeri pribadi penyelenggara */}
        {!album.isRevealed ? (
          <div className="mx-auto mb-4 max-w-5xl px-4 md:px-6">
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
        ) : !album.config.guestCanViewAll ? (
          <div className="mx-auto mb-4 max-w-5xl px-4 md:px-6">
            <div className="flex items-center gap-2.5 rounded-2xl border border-line/85 bg-surface px-4 py-3 text-xs text-mute">
              <Film size={14} className="shrink-0 text-primary-text" aria-hidden />
              <span>
                Galeri bersama khusus penyelenggara — kamu tetap dapat melihat dan mengunduh seluruh
                foto di Foto Saya.
              </span>
            </div>
          </div>
        ) : null}

        {/* Galeri Foto (Masonry SatuAlbum × Pinterest | Feed Glimpse + Sidebar Desktop) */}
        <AlbumPhotoFeed
          slug={album.config.slug}
          viewMode={viewMode}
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
          desktopSidebar={viewMode === 'feed' ? desktopFeedSidebar : undefined}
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

      {/* ===================================================================== */}
      {/* D. MINIMAL FLOATING PILL DOCK 3-IKON (KHUSUS MOBILE < 768px, GLIMPSE) */}
      {/* ===================================================================== */}
      <nav
        aria-label="Navigasi cepat album"
        className="pointer-events-none fixed inset-x-0 bottom-5 z-30 flex justify-center px-4 md:hidden"
        style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}
      >
        <div className="album-pill-dock pointer-events-auto inline-flex items-center gap-2 rounded-full px-3 py-1.5">
          {/* 1. Galeri */}
          <button
            type="button"
            onClick={() => {
              if (canViewShared) setActiveFilter({ kind: 'all' })
              scrollToTop()
            }}
            aria-label="Galeri semua momen"
            aria-current={canViewShared && activeFilter.kind === 'all' ? 'page' : undefined}
            className={`album-press flex h-10 w-10 items-center justify-center rounded-full transition-[transform,background-color,color] duration-150 ${
              canViewShared && activeFilter.kind === 'all'
                ? 'bg-[var(--album-forest)] text-[var(--album-forest-ink)]'
                : 'text-mute hover:bg-subtle hover:text-ink'
            }`}
          >
            <LayoutGrid size={18} strokeWidth={1.95} aria-hidden />
          </button>

          {/* 2. Tengah: + (Buka Post Sheet) */}
          <button
            type="button"
            onClick={() => setPostSheetOpen(true)}
            aria-label="Bagikan foto"
            className="album-press flex h-10 w-10 items-center justify-center rounded-full border border-line bg-canvas text-ink transition-[transform,background-color] duration-150 hover:bg-subtle"
          >
            <Plus size={19} strokeWidth={2.2} aria-hidden />
          </button>

          {/* 3. Foto Saya */}
          <button
            type="button"
            onClick={() => {
              setActiveFilter({ kind: 'mine' })
              scrollToTop()
            }}
            aria-label={`Foto Saya (${usedCount}/${maxPhotos})`}
            aria-current={isViewingMineOnly ? 'page' : undefined}
            className={`album-press flex h-10 w-10 items-center justify-center rounded-full transition-[transform,background-color,color] duration-150 ${
              isViewingMineOnly
                ? 'bg-[var(--album-forest)] text-[var(--album-forest-ink)]'
                : 'text-mute hover:bg-subtle hover:text-ink'
            }`}
          >
            <User size={18} strokeWidth={1.95} aria-hidden />
          </button>
        </div>
      </nav>

      {/* ==================== OVERLAY DRAG-OVER DESKTOP ==================== */}
      {windowDragActive && (
        <div
          aria-hidden
          className="pointer-events-none fixed inset-0 z-40 hidden items-center justify-center bg-canvas/95 p-6 md:flex"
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
        onSwitchIdentity={handleSwitchIdentity}
      />

      {/* ==================== LEMBAR / MODAL PILIH TAMU (OVERFLOW > 8) ==================== */}
      <ContributorPickerSheet
        open={contributorSheetOpen}
        contributors={storyContributors}
        activeParticipantId={
          activeFilter.kind === 'contributor' ? activeFilter.participantId : null
        }
        onSelectAll={() => {
          setActiveFilter({ kind: 'all' })
          setContributorSheetOpen(false)
        }}
        onSelectContributor={(id) => {
          setActiveFilter({ kind: 'contributor', participantId: id })
          setContributorSheetOpen(false)
        }}
        onClose={() => setContributorSheetOpen(false)}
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

/**
 * Mosaik kapsul horizontal bergaya Glimpse untuk layar pembuka (onboarding).
 * Menggunakan murni CSS flex/grid dengan kapsul `rounded-full` memadukan sampul /
 * pratinjau aman (bila tersedia) dengan batu hangat (`#EAE4DC`), sage lembut (`#DCE7DF`),
 * dan hijau hutan dalam (`#1F2A24`).
 */
function OnboardingCapsuleMosaic({
  images,
  monogram,
  eventTitle,
}: {
  images: readonly string[]
  monogram: string
  eventTitle: string
}) {
  const img0 = images[0] ?? null
  const img1 = images[1] ?? img0
  const img2 = images[2] ?? img0

  return (
    <div className="my-6 space-y-2.5 select-none" aria-hidden>
      {/* Baris 1 */}
      <div className="album-mosaic-row flex h-[74px] items-stretch gap-2 sm:h-[82px]">
        <span className="w-8 shrink-0 rounded-full bg-[var(--album-forest)]" />
        <span className="w-8 shrink-0 rounded-full bg-[var(--album-stone)]" />
        <span className="w-8 shrink-0 rounded-full bg-[var(--album-stone)]" />
        <div className="album-masonry-card relative min-w-0 flex-1 overflow-hidden rounded-full bg-[var(--album-sage-soft)]">
          {img0 ? (
            <img
              src={img0}
              alt={eventTitle}
              className="h-full w-full object-cover object-[50%_28%]"
            />
          ) : (
            <div className="album-botanical-cover flex h-full w-full items-center justify-center">
              <span className="h-10 w-10 rounded-full border border-primary-solid/20 bg-surface/65" />
            </div>
          )}
        </div>
        <span className="w-8 shrink-0 rounded-full bg-[var(--album-sage-soft)]" />
      </div>

      {/* Baris 2 */}
      <div className="album-mosaic-row flex h-[74px] items-stretch gap-2 sm:h-[82px]">
        <div className="album-masonry-card relative w-[46%] shrink-0 overflow-hidden rounded-full bg-[var(--album-stone)]">
          {img1 ? (
            <img
              src={img1}
              alt=""
              className="h-full w-full object-cover object-center"
            />
          ) : (
            <div className="album-botanical-cover flex h-full w-full items-center justify-center">
              <span className="font-display text-2xl italic font-normal tracking-tight text-ink/85">
                {monogram}
              </span>
            </div>
          )}
        </div>
        <span className="flex-1 rounded-full bg-[var(--album-stone)]" />
        <span className="flex-1 rounded-full bg-[var(--album-sage-soft)]" />
        <span className="flex-1 rounded-full bg-[var(--album-stone)]" />
        <span className="w-8 shrink-0 rounded-full bg-[var(--album-forest)]" />
      </div>

      {/* Baris 3 */}
      <div className="album-mosaic-row flex h-[74px] items-stretch gap-2 sm:h-[82px]">
        <span className="w-8 shrink-0 rounded-full bg-[var(--album-stone)]" />
        <span className="w-9 shrink-0 rounded-full bg-[var(--album-sage-soft)]" />
        <div className="album-masonry-card relative min-w-0 flex-1 overflow-hidden rounded-full bg-[var(--album-stone)]">
          {img2 ? (
            <img
              src={img2}
              alt=""
              className="h-full w-full object-cover object-[50%_72%]"
            />
          ) : (
            <div className="album-botanical-cover flex h-full w-full items-center justify-center">
              <span className="text-[11px] font-semibold uppercase tracking-[0.2em] text-primary-text/80">
                Kenangan
              </span>
            </div>
          )}
        </div>
        <span className="w-8 shrink-0 rounded-full bg-[var(--album-stone)]" />
        <span className="w-7 shrink-0 rounded-full bg-[var(--album-forest)]/90" />
      </div>
    </div>
  )
}

/** Sampul botani-monogram hangat saat penyelenggara belum mengunggah foto sampul. */
function EditorialCoverArtwork({
  monogram,
  compact = false,
}: {
  monogram: string
  compact?: boolean
}) {
  return (
    <div
      className="album-botanical-cover relative flex h-full w-full items-center justify-center overflow-hidden"
      aria-hidden
    >
      {/* Lengkung tipis botani gading-sage */}
      <span className="pointer-events-none absolute -left-8 -top-10 h-40 w-40 rounded-full border border-primary-solid/15" />
      <span className="pointer-events-none absolute -bottom-12 -right-8 h-44 w-44 rounded-full border border-ink/10" />
      <span
        className={`flex items-center justify-center rounded-full border border-primary-solid/20 bg-surface/65 font-display italic font-normal text-primary-text/85 ${
          compact ? 'h-16 w-16 text-2xl' : 'mb-7 h-16 w-16 text-2xl'
        }`}
      >
        {monogram}
      </span>
    </div>
  )
}

function DesktopFeedSidebar({
  monogram,
  conciseTitle,
  eventDateLabel,
  participantName,
  totalPhotos,
  participantCount,
  isRevealed,
  guestCanViewAll,
  countdownHeadline,
  remaining,
  maxPhotos,
  rollProgressRatio,
  isQuotaFull,
  activeToneLabel,
  downloadableCount,
  isZipBusy,
  onOpenPostSheet,
  onDropFiles,
  onDownloadZip,
}: {
  monogram: string
  conciseTitle: string
  eventDateLabel: string
  participantName: string
  totalPhotos: number
  participantCount: number
  isRevealed: boolean
  guestCanViewAll: boolean
  countdownHeadline: string
  remaining: number
  maxPhotos: number
  rollProgressRatio: number
  isQuotaFull: boolean
  activeToneLabel: string
  downloadableCount: number
  isZipBusy: boolean
  onOpenPostSheet: () => void
  onDropFiles: (files: FileList) => void
  onDownloadZip: () => void
}) {
  const [sidebarDropActive, setSidebarDropActive] = useState(false)

  const handleDragOver = (e: DragEvent<HTMLButtonElement>) => {
    e.preventDefault()
    e.stopPropagation()
    if (!isQuotaFull) setSidebarDropActive(true)
  }

  const handleDragLeave = (e: DragEvent<HTMLButtonElement>) => {
    if (e.currentTarget.contains(e.relatedTarget as Node | null)) return
    setSidebarDropActive(false)
  }

  const handleDrop = (e: DragEvent<HTMLButtonElement>) => {
    e.preventDefault()
    e.stopPropagation()
    setSidebarDropActive(false)
    if (isQuotaFull) return
    const files = e.dataTransfer?.files
    if (files && files.length > 0) {
      onDropFiles(files)
    }
  }

  return (
    <aside aria-label="Ringkasan album acara" className="sticky top-6 hidden self-start md:block">
      <div className="rounded-2xl border border-line bg-surface p-5 shadow-soft">
        <div className="flex items-start gap-3">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-primary-solid/25 bg-primary-bg/65 font-display text-base italic font-normal text-primary-text">
            {monogram}
          </span>
          <div className="min-w-0">
            <h2 className="font-display text-lg italic font-normal leading-snug text-ink [overflow-wrap:anywhere]">
              {conciseTitle}
            </h2>
            {eventDateLabel && <p className="mt-0.5 text-xs text-mute">{eventDateLabel}</p>}
          </div>
        </div>

        <p className="mt-3 flex items-center gap-1.5 text-xs text-mute">
          {!isRevealed && <Lock size={11} className="shrink-0 text-primary-text" aria-hidden />}
          <span className="tabular-nums">
            {isRevealed
              ? guestCanViewAll
                ? `Galeri terbuka · ${totalPhotos} momen dari ${participantCount} tamu`
                : 'Galeri pribadi penyelenggara'
              : countdownHeadline}
          </span>
        </p>

        {/* Kuota Foto Saya */}
        <div className="mt-4 border-t border-line/80 pt-4">
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="truncate font-semibold text-ink">{participantName}</span>
            <span className="shrink-0 font-semibold tabular-nums text-mute">
              {isQuotaFull ? `${maxPhotos}/${maxPhotos}` : `Sisa ${remaining}/${maxPhotos} foto`}
            </span>
          </div>
          <div className="mt-2 h-[3px] overflow-hidden rounded-full bg-subtle">
            <div
              className={`album-progress-fill h-full w-full rounded-full ${
                isQuotaFull ? 'bg-warn-text' : 'bg-primary-solid'
              }`}
              style={{ transform: `scaleX(${Math.max(0.02, rollProgressRatio)})` }}
            />
          </div>
        </div>

        {/* Area unggah drag-and-drop ringkas */}
        <button
          type="button"
          disabled={isQuotaFull}
          onClick={onOpenPostSheet}
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
          className={`album-press mt-4 flex w-full flex-col items-center gap-1.5 rounded-xl border border-dashed px-3.5 py-4 text-center transition-[transform,background-color,border-color,opacity] duration-150 disabled:opacity-45 ${
            sidebarDropActive
              ? 'border-primary-solid bg-primary-bg/55 text-ink'
              : 'border-line bg-canvas/80 text-ink hover:border-primary-solid/55 hover:bg-subtle/60'
          }`}
        >
          <span className="flex h-8 w-8 items-center justify-center rounded-full bg-primary-bg/85 text-primary-text">
            <Images size={15} aria-hidden />
          </span>
          <span className="text-xs font-semibold text-ink">
            {isQuotaFull
              ? 'Kuota foto sudah penuh'
              : sidebarDropActive
                ? 'Lepaskan foto di sini'
                : 'Tarik foto ke sini atau klik'}
          </span>
          {!isQuotaFull && (
            <span className="text-[11px] text-mute">Tone aktif: {activeToneLabel}</span>
          )}
        </button>

        {/* Aksi cepat Unduh Semua (ZIP) */}
        {downloadableCount > 0 && (
          <button
            type="button"
            disabled={isZipBusy}
            onClick={onDownloadZip}
            className="album-press mt-3 flex min-h-[40px] w-full items-center justify-center gap-2 rounded-full border border-primary-solid/25 bg-primary-bg/65 px-3.5 text-xs font-semibold text-primary-text transition-[transform,background-color,opacity] duration-150 hover:bg-primary-bg disabled:opacity-45"
          >
            {isZipBusy ? (
              <Loader2 size={14} className="animate-spin" aria-hidden />
            ) : (
              <Archive size={14} aria-hidden />
            )}
            <span>Unduh Semua (ZIP)</span>
          </button>
        )}
      </div>
    </aside>
  )
}

function StoryBubble({
  label,
  subLabel,
  fullName,
  thumbUrl,
  fallbackInitials,
  fallbackIcon,
  active,
  clearable = false,
  onClick,
}: {
  label: string
  subLabel?: string
  fullName?: string
  thumbUrl: string | null
  fallbackInitials?: string
  fallbackIcon?: ReactNode
  active: boolean
  clearable?: boolean
  onClick: () => void
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      title={fullName ?? label}
      className="album-press flex w-[62px] shrink-0 flex-col items-center rounded-xl text-center"
    >
      <span
        className={`relative flex h-[52px] w-[52px] items-center justify-center rounded-full p-[2px] transition-colors duration-150 ${
          active
            ? 'ring-2 ring-primary-solid ring-offset-2 ring-offset-canvas'
            : 'ring-1 ring-line'
        }`}
      >
        <span className="flex h-full w-full items-center justify-center overflow-hidden rounded-full bg-primary-bg/85 text-xs font-semibold text-primary-text">
          {thumbUrl ? (
            <img
              src={thumbUrl}
              alt=""
              loading="lazy"
              decoding="async"
              className="h-full w-full object-cover"
            />
          ) : (
            fallbackInitials ?? fallbackIcon ?? 'T'
          )}
        </span>
        {clearable && (
          <span
            aria-hidden
            className="absolute -right-0.5 -top-0.5 flex h-4 w-4 items-center justify-center rounded-full bg-primary-solid text-white ring-2 ring-canvas"
          >
            <X size={10} strokeWidth={2.5} />
          </span>
        )}
      </span>
      <span
        className={`mt-1.5 w-full truncate text-[11.5px] leading-tight ${
          active ? 'font-semibold text-ink' : 'font-medium text-mute'
        }`}
      >
        {label}
      </span>
      {subLabel && (
        <span className="mt-0.5 text-[10px] font-medium tabular-nums leading-tight text-mute/85">
          {subLabel}
        </span>
      )}
    </button>
  )
}

interface ContributorPickerItem {
  id: string
  name: string
  shortName: string
  latestThumbUrl: string | null
  photoCount: number
}

/** Lembar / modal pencarian `Pilih Tamu` agar strip kontributor nyaman untuk 50–150+ tamu. */
function ContributorPickerSheet({
  open,
  contributors,
  activeParticipantId,
  onSelectAll,
  onSelectContributor,
  onClose,
}: {
  open: boolean
  contributors: readonly ContributorPickerItem[]
  activeParticipantId: string | null
  onSelectAll: () => void
  onSelectContributor: (participantId: string) => void
  onClose: () => void
}) {
  const [query, setQuery] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!open) {
      setQuery('')
      return
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        onClose()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose, open])

  const filtered = useMemo(
    () => filterAlbumContributors(contributors, query),
    [contributors, query],
  )

  if (!open) return null

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center md:items-center md:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="album-contributor-sheet-title"
    >
      <button
        type="button"
        aria-label="Tutup daftar tamu"
        onClick={onClose}
        className="album-sheet-backdrop absolute inset-0 bg-[var(--scrim-backdrop)]"
      />

      <div
        className="album-sheet-panel album-modal-panel relative z-10 flex max-h-[82dvh] w-full max-w-md flex-col overflow-hidden rounded-t-[24px] border-t border-line bg-surface shadow-soft md:rounded-[24px] md:border"
        style={{ paddingBottom: 'max(0.75rem, env(safe-area-inset-bottom))' }}
      >
        <div className="flex justify-center pt-2.5 md:hidden" aria-hidden>
          <span className="h-1 w-9 rounded-full bg-line" />
        </div>

        {/* Kepala */}
        <div className="flex items-start justify-between gap-3 px-5 pb-3 pt-3.5 md:pt-5">
          <div className="min-w-0 flex-1">
            <h2
              id="album-contributor-sheet-title"
              className="font-display text-xl font-normal leading-snug text-ink"
            >
              Pilih Tamu
            </h2>
            <p className="mt-0.5 text-xs font-medium tabular-nums text-mute">
              {contributors.length} tamu telah membagikan foto
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup"
            className="album-press flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-line/90 bg-canvas text-mute transition-[transform,background-color,color] duration-150 hover:bg-subtle hover:text-ink"
          >
            <X size={16} aria-hidden />
          </button>
        </div>

        {/* Kolom cari instan */}
        <div className="border-b border-line/80 px-5 pb-3.5">
          <div className="relative">
            <Search
              size={15}
              className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-mute"
              aria-hidden
            />
            <input
              ref={inputRef}
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Cari nama tamu…"
              aria-label="Cari nama tamu"
              className="min-h-[44px] w-full rounded-xl border border-line bg-canvas pl-9 pr-9 text-sm text-ink placeholder:text-mute/75 transition-[border-color,background-color] duration-150 [&::-webkit-search-cancel-button]:hidden"
            />
            {query && (
              <button
                type="button"
                onClick={() => {
                  setQuery('')
                  inputRef.current?.focus()
                }}
                aria-label="Hapus pencarian"
                className="album-press absolute right-1.5 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-lg bg-subtle text-ink transition-colors hover:bg-line/70"
              >
                <X size={13} aria-hidden />
              </button>
            )}
          </div>
        </div>

        {/* Daftar kontributor bergulir */}
        <div className="min-h-0 flex-1 overflow-y-auto px-3 py-2 [overscroll-behavior:contain]">
          {activeParticipantId && !query.trim() && (
            <button
              type="button"
              onClick={onSelectAll}
              className="album-press mb-1.5 flex min-h-[48px] w-full items-center justify-between gap-3 rounded-xl border border-line/80 bg-canvas/80 px-3 text-left transition-[transform,background-color] duration-150 hover:bg-subtle"
            >
              <span className="inline-flex min-w-0 items-center gap-2.5 text-xs font-semibold text-primary-text">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary-bg text-primary-text">
                  <Images size={15} aria-hidden />
                </span>
                <span>Tampilkan Semua Tamu</span>
              </span>
              <span className="text-[11px] font-semibold text-mute">Reset</span>
            </button>
          )}

          {filtered.length === 0 ? (
            <div className="px-4 py-10 text-center">
              <p className="text-sm font-semibold text-ink">Tamu tidak ditemukan</p>
              <p className="mt-1 text-xs text-mute">
                Tidak ada pengunggah foto yang cocok dengan &ldquo;{query.trim()}&rdquo;.
              </p>
              <button
                type="button"
                onClick={() => setQuery('')}
                className="album-press mt-3 inline-flex min-h-[38px] items-center rounded-full border border-line bg-canvas px-4 text-xs font-semibold text-ink hover:bg-subtle"
              >
                Tampilkan Semua
              </button>
            </div>
          ) : (
            <ul className="space-y-1" role="listbox" aria-label="Daftar tamu pengunggah foto">
              {filtered.map((contributor) => {
                const selected = contributor.id === activeParticipantId
                return (
                  <li key={contributor.id} className="cv-row">
                    <button
                      type="button"
                      role="option"
                      aria-selected={selected}
                      onClick={() => onSelectContributor(contributor.id)}
                      className={`album-press flex min-h-[54px] w-full items-center gap-3 rounded-xl px-2.5 py-1.5 text-left transition-[transform,background-color] duration-150 ${
                        selected
                          ? 'bg-primary-bg/70 text-primary-text'
                          : 'text-ink hover:bg-subtle/75'
                      }`}
                    >
                      <span
                        className={`flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-full text-xs font-semibold ${
                          selected
                            ? 'bg-primary-solid text-white ring-2 ring-primary-solid/35'
                            : 'bg-primary-bg/85 text-primary-text ring-1 ring-line'
                        }`}
                      >
                        {contributor.latestThumbUrl ? (
                          <img
                            src={contributor.latestThumbUrl}
                            alt=""
                            loading="lazy"
                            decoding="async"
                            className="h-full w-full object-cover"
                          />
                        ) : (
                          initials(contributor.name) || 'T'
                        )}
                      </span>

                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-semibold leading-snug text-ink">
                          {contributor.name}
                        </span>
                      </span>

                      <span className="inline-flex shrink-0 items-center gap-1.5">
                        <span
                          className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold tabular-nums ${
                            selected
                              ? 'bg-surface text-primary-text'
                              : 'bg-canvas text-mute'
                          }`}
                        >
                          {contributor.photoCount} foto
                        </span>
                        {selected && <Check size={15} className="text-primary-text" aria-hidden />}
                      </span>
                    </button>
                  </li>
                )
              })}
            </ul>
          )}
        </div>
      </div>
    </div>
  )
}
