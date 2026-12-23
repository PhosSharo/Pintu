/**
 * Layar tamu publik Album Acara (`/a/:slug`) — Album Foto Sosial bergaya Instagram / Facebook.
 *
 * - Palet gading hangat + hijau sage Pintu (`bg-canvas`, `bg-surface`, `border-line`,
 *   `bg-primary-solid`); latar gelap hanya di `AlbumLightbox` dan `AlbumCameraView`.
 * - Foto asli langsung tampil di atas lipatan (tanpa poster hero, tanpa Polaroid mat,
 *   tanpa CTA duplikat).
 * - Bilah atas lengket ringkas (52px mobile / 60px desktop), strip "Stories" kontributor
 *   horizontal, mode Feed & Grid (persisten di `localStorage`), lembar `+ Posting` bersih,
 *   dan bilah navigasi bawah 4 item di ponsel.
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

  // Mode tampilan sosial & filter aktif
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

      // Gulir ke atas agar postingan optimis langsung terlihat di puncak aliran.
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

  // Daftar kontributor untuk strip "Stories" (diambil dari foto yang sudah termuat).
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
  //  1. STATUS MEMUAT (KERANGKA SOSIAL GADING)
  // =========================================================================
  if (loading) {
    return (
      <div className="album-theme h-dvh overflow-y-auto [overscroll-behavior-y:contain]">
        <div className="flex h-[52px] items-center justify-between border-b border-line bg-surface px-4 md:h-[60px] md:px-6">
          <div className="flex items-center gap-2.5">
            <div className="album-skeleton h-8 w-8 rounded-full" />
            <div className="space-y-1.5">
              <div className="album-skeleton h-3.5 w-32 rounded-full" />
              <div className="album-skeleton h-2.5 w-24 rounded-full" />
            </div>
          </div>
          <div className="album-skeleton h-8 w-16 rounded-full" />
        </div>
        <main
          className="mx-auto max-w-[540px] space-y-3 p-4"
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
          <div className="overflow-hidden rounded-2xl border border-line bg-surface">
            <div className="flex items-center gap-2.5 px-3.5 py-2.5">
              <div className="album-skeleton h-8 w-8 rounded-full" />
              <div className="album-skeleton h-3.5 w-28 rounded-full" />
            </div>
            <div className="album-skeleton aspect-[4/5] w-full" />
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
          <div className="w-full max-w-md rounded-2xl border border-line bg-surface p-7 text-center shadow-soft">
            <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-primary-bg text-primary-text">
              {isNetwork ? (
                <WifiOff size={22} aria-hidden />
              ) : isInactive ? (
                <Clock size={22} aria-hidden />
              ) : (
                <Film size={22} aria-hidden />
              )}
            </span>
            <h1 className="mt-4 font-display text-2xl font-medium leading-tight text-ink">
              {title}
            </h1>
            <p className="mt-2.5 text-sm leading-relaxed text-mute">{description}</p>
            {(isNetwork || isInactive) && (
              <button
                type="button"
                onClick={() => setReloadNonce((n) => n + 1)}
                className="album-press mt-6 inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-primary-solid px-5 text-sm font-semibold text-white transition-[transform,opacity] duration-150"
              >
                <RefreshCw size={16} aria-hidden />
                {isNetwork ? 'Coba Lagi' : 'Periksa Ulang'}
              </button>
            )}
          </div>
        </main>
      </div>
    )
  }

  // =========================================================================
  //  3. ONBOARDING 1 LANGKAH (RINGKAS & LANGSUNG MASUK KE ALBUM)
  // =========================================================================
  if (!album.participant) {
    const monogram = extractEventMonogram(eventTitle)
    return (
      <div className="album-theme h-dvh overflow-y-auto [overscroll-behavior-y:contain]">
        <main className="album-enter flex min-h-full items-center justify-center px-4 py-8">
          <section className="w-full max-w-md overflow-hidden rounded-2xl border border-line bg-surface shadow-soft">
            {coverUrl ? (
              <div className="aspect-[16/10] w-full overflow-hidden bg-subtle">
                <img
                  src={coverUrl}
                  alt={`Sampul ${eventTitle}`}
                  className="h-full w-full object-cover"
                />
              </div>
            ) : (
              <div className="flex items-center justify-center border-b border-line bg-subtle/60 py-8">
                <span className="flex h-16 w-16 items-center justify-center rounded-full bg-primary-bg font-display text-2xl font-semibold text-primary-text">
                  {monogram}
                </span>
              </div>
            )}

            <div className="p-6">
              <p className="text-xs font-medium tabular-nums text-mute">
                {album.totalPhotos} foto · {album.participantCount} tamu
                {eventDateLabel ? ` · ${eventDateLabel}` : ''}
              </p>

              <h1 className="mt-1.5 font-display text-2xl font-medium leading-tight text-ink [overflow-wrap:anywhere]">
                {eventTitle}
              </h1>
              <p className="mt-2 text-sm leading-relaxed text-mute">
                Bagikan hingga{' '}
                <span className="font-semibold tabular-nums text-ink">
                  {album.config.maxPhotosPerGuest} foto
                </span>{' '}
                momen acara dari sudut pandangmu.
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
                  className="album-press flex min-h-[50px] w-full items-center justify-center gap-2 rounded-xl bg-primary-solid px-5 text-sm font-semibold text-white transition-[transform,opacity] duration-150 disabled:opacity-50"
                >
                  {joinBusy ? (
                    <>
                      <Loader2 size={17} className="animate-spin" aria-hidden />
                      Membuka album…
                    </>
                  ) : (
                    <>
                      <Camera size={18} aria-hidden />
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
  //  4. ALBUM FOTO SOSIAL (MOBILE & DESKTOP INSTAGRAM-STYLE)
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

  const showStoriesStrip =
    canViewShared && (sharedPhotos.length > 0 || myPhotos.length > 0)

  const latestMineThumb = myPhotos[0]
    ? safePublicAssetUrl(myPhotos[0].thumbPath)
    : uploadQueue.items[0]?.previewUrl ?? null

  const statusMetaLabel = effectiveRevealed
    ? album.config.guestCanViewAll
      ? 'Terbuka'
      : 'Rollmu'
    : compactCountdown

  const handleMobileZipClick = () => {
    if (downloadableCount > MOBILE_ZIP_PHOTO_LIMIT) {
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

  const overlayLocked = cameraOpen || lightboxState !== null || postSheetOpen || infoSheetOpen
  const desktopContainerWidth = viewMode === 'grid' ? 'max-w-[960px]' : 'max-w-[540px]'

  const emptyCopy = isViewingMineOnly
    ? {
        title: 'Rollmu masih kosong',
        hint: 'Ambil foto dengan kamera HP atau unggah dari galeri untuk mulai berbagi momen.',
        canReset: false,
      }
    : activeContributor
      ? {
          title: `Belum ada foto dari ${activeContributor.name}`,
          hint: 'Coba lihat semua foto tamu lain di album ini.',
          canReset: true,
        }
      : {
          title: 'Belum ada foto di album ini',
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

      {/* ==================== A. BILAH ATAS LENGKET RINGKAS (52px / 60px) ==================== */}
      <header className="sticky top-0 z-20 h-[52px] border-b border-line bg-surface md:h-[60px]">
        <div className="mx-auto flex h-full max-w-[960px] items-center justify-between gap-2.5 px-3 md:px-4">
          {/* Kiri: Monogram bulat + judul ringkas + 1 baris meta */}
          <button
            type="button"
            onClick={scrollToTop}
            className="flex min-w-0 flex-1 items-center gap-2.5 text-left focus:outline-none"
          >
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary-bg font-display text-xs font-semibold text-primary-text md:h-9 md:w-9 md:text-sm">
              {monogram}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-bold leading-tight text-ink md:text-[15px]">
                {conciseTitle}
              </span>
              <span className="mt-0.5 flex items-center gap-1 truncate text-[11px] font-medium tabular-nums text-mute">
                <span>
                  {album.totalPhotos} foto · {album.participantCount} tamu ·
                </span>
                <span
                  className={
                    effectiveRevealed
                      ? 'font-semibold text-primary-text'
                      : 'inline-flex items-center gap-0.5 rounded-full bg-primary-bg px-1.5 py-px font-semibold text-primary-text'
                  }
                >
                  {!effectiveRevealed && <Lock size={9} aria-hidden />}
                  {statusMetaLabel}
                </span>
              </span>
            </span>
          </button>

          {/* Kanan: Toggle Feed/Grid + (desktop) Unduh ZIP & + Tambah Foto */}
          <div className="flex shrink-0 items-center gap-2">
            {/* Segmented Feed / Grid icon toggle dengan indikator geser composite-only */}
            <div
              role="group"
              aria-label="Mode tampilan foto"
              className="relative inline-grid grid-cols-2 rounded-full border border-line bg-subtle p-0.5"
            >
              <span
                aria-hidden
                className="album-view-thumb pointer-events-none absolute bottom-0.5 left-0.5 top-0.5 w-[calc(50%-2px)] rounded-full bg-surface shadow-soft"
                style={{
                  transform: viewMode === 'grid' ? 'translate3d(100%, 0, 0)' : 'translate3d(0, 0, 0)',
                }}
              />
              <button
                type="button"
                aria-label="Tampilan Feed"
                aria-pressed={viewMode === 'feed'}
                title="Tampilan Feed"
                onClick={() => handleSwitchViewMode('feed')}
                className={`relative z-10 flex h-8 w-9 items-center justify-center rounded-full transition-colors duration-150 ${
                  viewMode === 'feed' ? 'text-primary-text' : 'text-mute hover:text-ink'
                }`}
              >
                <Rows3 size={16} aria-hidden />
              </button>
              <button
                type="button"
                aria-label="Tampilan Grid"
                aria-pressed={viewMode === 'grid'}
                title="Tampilan Grid"
                onClick={() => handleSwitchViewMode('grid')}
                className={`relative z-10 flex h-8 w-9 items-center justify-center rounded-full transition-colors duration-150 ${
                  viewMode === 'grid' ? 'text-primary-text' : 'text-mute hover:text-ink'
                }`}
              >
                <LayoutGrid size={16} aria-hidden />
              </button>
            </div>

            {downloadableCount > 0 && (
              <button
                type="button"
                disabled={isZipBusy}
                onClick={() => void runZipExport('all')}
                className="album-press hidden h-9 items-center gap-1.5 rounded-full border border-line bg-surface px-3.5 text-xs font-semibold text-ink transition-[transform,background-color,opacity] duration-150 hover:bg-subtle disabled:opacity-45 md:inline-flex"
              >
                {isZipBusy ? (
                  <Loader2 size={14} className="animate-spin text-primary-text" aria-hidden />
                ) : (
                  <Archive size={14} className="text-primary-text" aria-hidden />
                )}
                Unduh ZIP
              </button>
            )}

            <button
              type="button"
              onClick={() => setPostSheetOpen(true)}
              className="album-press hidden h-9 items-center gap-1.5 rounded-full bg-primary-solid px-4 text-xs font-semibold text-white transition-[transform,opacity] duration-150 hover:brightness-95 md:inline-flex"
            >
              <Plus size={15} strokeWidth={2.5} aria-hidden />
              Tambah Foto
            </button>
          </div>
        </div>
      </header>

      {/* ==================== B. STRIP "STORIES" KONTRIBUTOR (HORIZONTAL) ==================== */}
      {showStoriesStrip && (
        <section
          aria-label="Filter berdasarkan kontributor"
          className="border-b border-line bg-surface"
        >
          <div className={`mx-auto px-3 py-2.5 md:px-4 ${desktopContainerWidth}`}>
            <div className="album-stories-strip">
              {/* Bubble: Semua */}
              <StoryBubble
                label="Semua"
                thumbUrl={null}
                active={activeFilter.kind === 'all'}
                fallbackIcon={<Images size={19} aria-hidden />}
                onClick={() => setActiveFilter({ kind: 'all' })}
              />

              {/* Bubble: Rollmu */}
              <StoryBubble
                label="Rollmu"
                thumbUrl={latestMineThumb}
                fallbackInitials={initials(album.participant.displayName) || 'R'}
                active={activeFilter.kind === 'mine'}
                badge={usedCount > 0 ? String(usedCount) : undefined}
                onClick={() => setActiveFilter({ kind: 'mine' })}
              />

              {/* Bubble tiap kontributor dari foto termuat */}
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
                    onClick={() => setActiveFilter({ kind: 'contributor', participantId: c.id })}
                  />
                )
              })}
            </div>
          </div>
        </section>
      )}

      {/* ==================== KONTEN UTAMA (FOTO LANGSUNG DI ATAS LIPATAN) ==================== */}
      <main className="pb-24 pt-2.5 md:pb-12 md:pt-3">
        {/* Pemberitahuan singkat */}
        {bannerNotice && (
          <div className={`mx-auto mb-2.5 px-3 md:px-4 ${desktopContainerWidth}`}>
            <div
              role="status"
              aria-live="polite"
              className={`flex items-center justify-between gap-2.5 rounded-xl border px-3.5 py-2.5 text-xs font-medium ${
                bannerNotice.tone === 'warn'
                  ? 'border-warn-text/30 bg-warn-bg text-warn-text'
                  : bannerNotice.tone === 'success'
                    ? 'border-primary-solid/30 bg-primary-bg text-primary-text'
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
          <div className={`mx-auto mb-3 px-3 md:px-4 ${desktopContainerWidth}`}>
            <div
              role="status"
              aria-live="polite"
              className="rounded-xl border border-primary-solid/25 bg-surface px-3.5 py-3"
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
                  className="album-press shrink-0 rounded-lg border border-line bg-canvas px-2.5 py-1 text-xs font-semibold text-ink hover:bg-subtle"
                >
                  Batal
                </button>
              </div>
              <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-subtle">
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

        {/* Banner pra-reveal hangat / galeri pribadi di puncak Galeri */}
        {!album.isRevealed && activeFilter.kind !== 'mine' ? (
          <div className={`mx-auto mb-3 px-3 md:px-4 ${desktopContainerWidth}`}>
            <div className="flex items-start gap-3 rounded-2xl border border-line bg-surface px-4 py-3">
              <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary-bg text-primary-text">
                <Lock size={16} aria-hidden />
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-xs font-bold leading-snug text-ink">{countdownHeadline}</p>
                <p className="mt-0.5 text-xs tabular-nums text-mute">
                  {album.totalPhotos} momen dari {album.participantCount} tamu siap dilihat
                  {revealScheduleLabel ? ` · ${revealScheduleLabel}` : ''}
                </p>
              </div>
            </div>
          </div>
        ) : album.isRevealed && !album.config.guestCanViewAll && activeFilter.kind !== 'mine' ? (
          <div className={`mx-auto mb-3 px-3 md:px-4 ${desktopContainerWidth}`}>
            <div className="flex items-center gap-2.5 rounded-2xl border border-line bg-surface px-4 py-3 text-xs text-mute">
              <Film size={15} className="shrink-0 text-primary-text" aria-hidden />
              <span>
                Galeri bersama hanya untuk penyelenggara — kamu tetap dapat melihat dan mengunduh
                foto di Rollmu.
              </span>
            </div>
          </div>
        ) : null}

        {/* Bar kuota ringkas saat di tab Rollmu + tombol coba ulang unggahan gagal */}
        {(isViewingMineOnly || uploadQueue.failedCount > 0) && (
          <div className={`mx-auto mb-2.5 px-3 md:px-4 ${desktopContainerWidth}`}>
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-surface px-3.5 py-2.5">
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-semibold text-ink">
                    {isQuotaFull
                      ? 'Rollmu sudah penuh'
                      : `Rollmu · Sisa ${remaining} dari ${maxPhotos} foto`}
                  </span>
                  <span className="tabular-nums font-medium text-mute">
                    {usedCount}/{maxPhotos}
                  </span>
                </div>
                <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-subtle">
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
                  className="album-press inline-flex min-h-[32px] shrink-0 items-center gap-1 rounded-lg bg-absent-bg px-2.5 text-xs font-semibold text-absent-text"
                >
                  <RotateCcw size={12} aria-hidden />
                  Coba ulang ({uploadQueue.failedCount})
                </button>
              )}
            </div>
          </div>
        )}

        {/* Toolbar 1-baris ringkas khusus Desktop: Pilih Foto / Pilih Semua / Unduh Terpilih / Unduh Semua */}
        {displayedPhotos.length > 0 && (
          <div
            className={`mx-auto mb-2.5 hidden items-center justify-between gap-3 px-4 md:flex ${desktopContainerWidth}`}
          >
            <div className="flex min-w-0 items-center gap-2 text-xs text-mute">
              {selectMode ? (
                <>
                  <span className="font-semibold tabular-nums text-ink">
                    {selectedIds.size} dipilih
                  </span>
                  <button
                    type="button"
                    onClick={handleToggleSelectAll}
                    className="album-press inline-flex h-8 items-center gap-1.5 rounded-full border border-line bg-surface px-3 font-semibold text-ink hover:bg-subtle"
                  >
                    {allDisplayedSelected ? (
                      <>
                        <Square size={12} aria-hidden />
                        Batal Pilih Semua
                      </>
                    ) : (
                      <>
                        <CheckSquare size={12} aria-hidden />
                        Pilih Semua
                      </>
                    )}
                  </button>
                </>
              ) : (
                <>
                  <span className="truncate font-medium tabular-nums">
                    {activeContributor
                      ? `Foto oleh ${activeContributor.name} (${displayedPhotos.length})`
                      : activeFilter.kind === 'mine'
                        ? `Rollmu (${displayedPhotos.length})`
                        : `Semua foto (${Math.max(album.totalPhotos, displayedPhotos.length)})`}
                  </span>
                  {activeFilter.kind !== 'all' && canViewShared && (
                    <button
                      type="button"
                      onClick={() => setActiveFilter({ kind: 'all' })}
                      className="font-semibold text-primary-text hover:underline"
                    >
                      Lihat semua
                    </button>
                  )}
                </>
              )}
            </div>

            <div className="flex shrink-0 items-center gap-2">
              {selectMode ? (
                <>
                  <button
                    type="button"
                    disabled={selectedIds.size === 0 || isZipBusy}
                    onClick={() => void runZipExport('selected')}
                    className="album-press inline-flex h-8 items-center gap-1.5 rounded-full bg-primary-solid px-3.5 text-xs font-semibold text-white disabled:opacity-40"
                  >
                    <Download size={13} aria-hidden />
                    Unduh Terpilih ({selectedIds.size})
                  </button>
                  <button
                    type="button"
                    onClick={exitSelectMode}
                    className="album-press inline-flex h-8 items-center rounded-full border border-line bg-surface px-3 text-xs font-semibold text-mute hover:text-ink"
                  >
                    Selesai
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    disabled={isZipBusy}
                    onClick={() => setSelectMode(true)}
                    className="album-press inline-flex h-8 items-center gap-1.5 rounded-full border border-line bg-surface px-3 text-xs font-semibold text-ink hover:bg-subtle disabled:opacity-40"
                  >
                    <CheckSquare size={13} className="text-primary-text" aria-hidden />
                    Pilih Foto
                  </button>
                  <button
                    type="button"
                    disabled={isZipBusy}
                    onClick={() => void runZipExport('all')}
                    className="album-press inline-flex h-8 items-center gap-1.5 rounded-full border border-line bg-surface px-3 text-xs font-semibold text-ink hover:bg-subtle disabled:opacity-40"
                  >
                    <Archive size={13} className="text-primary-text" aria-hidden />
                    Unduh Semua (ZIP)
                  </button>
                </>
              )}
            </div>
          </div>
        )}

        {/* Aliran Foto (Feed / Grid) */}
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

      {/* ==================== D. BILAH NAVIGASI BAWAH MOBILE (4 ITEM, 56px + SAFE AREA) ==================== */}
      <nav
        aria-label="Navigasi album"
        className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-surface md:hidden"
        style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}
      >
        <div className="grid h-[56px] grid-cols-4 items-center px-1.5">
          {/* 1. Galeri */}
          <button
            type="button"
            onClick={() => {
              setActiveFilter({ kind: 'all' })
              scrollToTop()
            }}
            aria-current={activeFilter.kind !== 'mine' ? 'page' : undefined}
            className={`album-press flex h-full flex-col items-center justify-center gap-0.5 text-[11px] font-semibold transition-colors duration-150 ${
              activeFilter.kind !== 'mine' ? 'text-primary-text' : 'text-mute'
            }`}
          >
            <Images size={19} aria-hidden />
            <span>Galeri</span>
          </button>

          {/* 2. + Posting (utama sage solid) */}
          <div className="flex items-center justify-center px-1">
            <button
              type="button"
              onClick={() => setPostSheetOpen(true)}
              aria-label="Posting foto"
              className="album-press inline-flex h-10 w-full max-w-[116px] items-center justify-center gap-1 rounded-full bg-primary-solid px-3 text-xs font-bold text-white shadow-soft transition-[transform,opacity] duration-150"
            >
              <Plus size={15} strokeWidth={2.75} aria-hidden />
              <span>Posting</span>
            </button>
          </div>

          {/* 3. Rollmu dengan lencana kuota ringkas */}
          <button
            type="button"
            onClick={() => {
              setActiveFilter({ kind: 'mine' })
              scrollToTop()
            }}
            aria-current={activeFilter.kind === 'mine' ? 'page' : undefined}
            className={`album-press relative flex h-full flex-col items-center justify-center gap-0.5 text-[11px] font-semibold transition-colors duration-150 ${
              activeFilter.kind === 'mine' ? 'text-primary-text' : 'text-mute'
            }`}
          >
            <span className="relative inline-flex items-center">
              <User size={19} aria-hidden />
              <span className="ml-1 rounded-full bg-primary-bg px-1.5 py-px text-[10px] font-bold tabular-nums leading-tight text-primary-text">
                {usedCount}/{maxPhotos}
              </span>
            </span>
            <span>Rollmu</span>
          </button>

          {/* 4. Info */}
          <button
            type="button"
            onClick={() => setInfoSheetOpen(true)}
            aria-expanded={infoSheetOpen}
            className={`album-press flex h-full flex-col items-center justify-center gap-0.5 text-[11px] font-semibold transition-colors duration-150 ${
              infoSheetOpen ? 'text-primary-text' : 'text-mute'
            }`}
          >
            <Info size={19} aria-hidden />
            <span>Info</span>
          </button>
        </div>
      </nav>

      {/* ==================== OVERLAY DRAG-OVER DESKTOP ==================== */}
      {windowDragActive && (
        <div
          aria-hidden
          className="pointer-events-none fixed inset-0 z-40 hidden items-center justify-center bg-canvas/90 p-6 md:flex"
        >
          <div className="flex max-w-sm flex-col items-center gap-3 rounded-2xl border-2 border-dashed border-primary-solid bg-surface px-8 py-10 text-center shadow-soft">
            <span className="flex h-12 w-12 items-center justify-center rounded-full bg-primary-bg text-primary-text">
              <Images size={24} />
            </span>
            <p className="text-base font-bold text-ink">Lepaskan foto untuk mengunggah</p>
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

      {/* ==================== LEMBAR INFO ACARA (MOBILE) ==================== */}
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
        onTriggerMobileZip={handleMobileZipClick}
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
      className="album-press flex w-[60px] shrink-0 flex-col items-center gap-1 text-center focus:outline-none"
    >
      <span
        className={`relative flex h-[52px] w-[52px] items-center justify-center rounded-full p-[2px] transition-colors duration-150 ${
          active ? 'ring-2 ring-primary-solid ring-offset-2 ring-offset-surface' : 'ring-1 ring-line'
        }`}
      >
        <span className="flex h-full w-full items-center justify-center overflow-hidden rounded-full bg-primary-bg text-xs font-bold text-primary-text">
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
            className="absolute -bottom-0.5 -right-0.5 flex h-[18px] min-w-[18px] items-center justify-center rounded-full border-2 border-surface bg-primary-solid px-1 text-[9px] font-bold tabular-nums text-white"
          >
            {badge}
          </span>
        )}
      </span>
      <span
        className={`w-full truncate text-[11px] leading-tight ${
          active ? 'font-bold text-primary-text' : 'font-medium text-mute'
        }`}
      >
        {label}
      </span>
    </button>
  )
}
