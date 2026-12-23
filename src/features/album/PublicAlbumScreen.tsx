/**
 * Layar tamu publik Album Acara (`/a/:slug`).
 *
 * Estetika editorial gading hangat (Pintu sage): tipografi majalah, bingkai cetak, dan
 * tata letak lengket — latar gelap hanya di Lightbox & bidikan kamera.
 * - Masuk 1 langkah tanpa friksi (`Masuk & Ambil Kamera`, otomatis terisi nama dari `?invite=`).
 * - Kamera bawaan ponsel (`capture="environment"`) menjadi jalur utama; bidik langsung
 *   (`AlbumCameraView`) tetap tersedia sebagai pratinjau filter opsional.
 * - Mobile: strip rambut, poster hero dengan tumpukan cetak, matriks tone 2×2, Rollmu
 *   sebagai strip film horizontal, dan bilah bawah bersegmen 1px.
 * - Desktop: bilah atas arsitektural, satu strip unggah, rel indeks kiri, dan dinding pameran.
 * - Tanpa WebSocket Realtime Supabase dan tanpa dependensi npm tambahan.
 */
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type FormEvent,
} from 'react'
import {
  AlertCircle,
  Camera,
  Clock,
  Film,
  ImagePlus,
  Loader2,
  Lock,
  RefreshCw,
  RotateCcw,
  SlidersHorizontal,
  Trash2,
  Upload,
  WifiOff,
  X,
} from 'lucide-react'
import { albumStorage } from '../../data/albumStorage'
import { formatDate } from '../../lib/format'
import {
  deleteOwnAlbumPhoto,
  fetchPublicAlbum,
  fetchPublicAlbumPhotos,
  joinPublicAlbum,
} from './albumApi'
import AlbumCameraView from './AlbumCameraView'
import AlbumGalleryGrid from './AlbumGalleryGrid'
import AlbumHeroPrintFan, { type AlbumHeroPrintFanItem } from './AlbumHeroPrintFan'
import AlbumLightbox from './AlbumLightbox'
import AlbumToneMatrix, { formatToneCellLabel } from './AlbumToneMatrix'
import {
  extractEventMonogram,
  formatRevealCountdown,
  formatRevealCountdownCompact,
  getOrCreateAlbumDeviceToken,
  isAlbumRevealed,
  remainingQuota,
} from './helpers'
import { getAlbumFilmPreset } from './imagePipeline'
import type {
  AlbumErrorCode,
  AlbumFilterId,
  AlbumPhoto,
  PublicAlbumInfo,
} from './types'
import { useAlbumUploadQueue, type AlbumUploadQueueItem } from './useAlbumUploadQueue'
import './album.css'

export interface PublicAlbumScreenProps {
  slug: string
  inviteToken?: string | null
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

function formatFrameNumber(indexFromOldest: number): string {
  return String(Math.max(1, indexFromOldest)).padStart(2, '0')
}

function formatCountdownPhrase(revealAt: string | null | undefined, nowMs: number): string {
  if (!revealAt || Number.isNaN(Date.parse(revealAt))) {
    return 'Jadwal buka galeri bersama belum ditentukan oleh penyelenggara.'
  }
  const raw = formatRevealCountdown(revealAt, nowMs)
  if (raw === 'Sudah terbuka') return 'Galeri bersama sudah terbuka.'
  const trimmed = raw.replace(/\s+lagi$/i, '').toLowerCase()
  return `Foto semua tamu terbuka dalam ${trimmed}`
}

/** Latar sampul editorial gading saat penyelenggara belum mengunggah foto sampul. */
function EditorialFallbackCover({ title }: { title: string }) {
  const monogram = useMemo(() => extractEventMonogram(title), [title])

  return (
    <div
      className="relative flex h-full w-full items-center justify-center overflow-hidden bg-subtle"
      aria-hidden
    >
      <div
        className="absolute inset-0"
        style={{
          backgroundImage:
            'radial-gradient(circle at 28% 22%, rgba(78,138,110,0.14), transparent 55%), radial-gradient(circle at 78% 76%, rgba(31,29,27,0.05), transparent 50%)',
        }}
      />
      <div className="relative flex flex-col items-center gap-2 text-center">
        <span className="flex h-20 w-20 items-center justify-center border border-line bg-surface font-display text-3xl font-medium tracking-tight text-primary-text">
          {monogram}
        </span>
        <span className="text-[11px] font-semibold tracking-[0.18em] text-mute">
          ALBUM ACARA
        </span>
      </div>
    </div>
  )
}

export default function PublicAlbumScreen({ slug, inviteToken = null }: PublicAlbumScreenProps) {
  const deviceToken = useMemo(() => getOrCreateAlbumDeviceToken(slug), [slug])

  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<{ code: AlbumErrorCode; message: string } | null>(null)
  const [album, setAlbum] = useState<PublicAlbumInfo | null>(null)
  const [reloadNonce, setReloadNonce] = useState(0)

  // Formulir onboarding 1 langkah
  const [guestNameInput, setGuestNameInput] = useState('')
  const [joinBusy, setJoinBusy] = useState(false)
  const [joinError, setJoinError] = useState<string | null>(null)

  // Roll milik tamu sendiri (`scope = 'mine'`)
  const [myPhotos, setMyPhotos] = useState<AlbumPhoto[]>([])
  const [myPhotosLoading, setMyPhotosLoading] = useState(false)
  const [myPhotosError, setMyPhotosError] = useState<string | null>(null)
  const [myPhotosCursor, setMyPhotosCursor] = useState<string | null>(null)
  const [myPhotosHasMore, setMyPhotosHasMore] = useState(false)
  const [loadingMorePhotos, setLoadingMorePhotos] = useState(false)

  // Galeri bersama (`scope = 'all'`) pasca-reveal
  const [sharedPhotos, setSharedPhotos] = useState<AlbumPhoto[]>([])
  const [sharedPhotosLoading, setSharedPhotosLoading] = useState(false)
  const [sharedPhotosError, setSharedPhotosError] = useState<string | null>(null)
  const [sharedPhotosCursor, setSharedPhotosCursor] = useState<string | null>(null)
  const [sharedPhotosHasMore, setSharedPhotosHasMore] = useState(false)
  const [loadingMoreShared, setLoadingMoreShared] = useState(false)

  // Lightbox editorial (dipakai baik dari Rollmu maupun Semua Tamu)
  const [lightboxState, setLightboxState] = useState<{
    photos: AlbumPhoto[]
    index: number
  } | null>(null)

  // Kontrol hapus foto milik sendiri (konfirmasi cepat 2 ketukan per kartu)
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null)
  const [deletingPhotoId, setDeletingPhotoId] = useState<string | null>(null)

  // Kamera, filter aktif, drag-and-drop desktop, & pesan singkat
  const [selectedFilter, setSelectedFilter] = useState<AlbumFilterId>('warm')
  const [cameraOpen, setCameraOpen] = useState(false)
  const [dragActive, setDragActive] = useState(false)
  const [bannerNotice, setBannerNotice] = useState<{
    tone: 'neutral' | 'warn' | 'success'
    text: string
  } | null>(null)
  const [nowMs, setNowMs] = useState(() => Date.now())

  const fileInputRef = useRef<HTMLInputElement>(null)
  const nativeCameraRef = useRef<HTMLInputElement>(null)
  const dragDepthRef = useRef(0)
  const [toneSheetOpen, setToneSheetOpen] = useState(false)
  const toneSheetRef = useRef<HTMLDivElement>(null)
  const noticeTimerRef = useRef<number | null>(null)
  const autoRevealStateRef = useRef<{ key: string; attempts: number; inFlight: boolean }>({
    key: '',
    attempts: 0,
    inFlight: false,
  })
  const autoRevealRetryTimerRef = useRef<number | null>(null)

  const pushBanner = useCallback(
    (text: string, tone: 'neutral' | 'warn' | 'success' = 'neutral') => {
      setBannerNotice({ tone, text })
      if (noticeTimerRef.current !== null) window.clearTimeout(noticeTimerRef.current)
      noticeTimerRef.current = window.setTimeout(() => {
        setBannerNotice(null)
      }, 4200)
    },
    [],
  )

  useEffect(() => {
    return () => {
      if (noticeTimerRef.current !== null) window.clearTimeout(noticeTimerRef.current)
      if (autoRevealRetryTimerRef.current !== null) {
        window.clearTimeout(autoRevealRetryTimerRef.current)
      }
    }
  }, [])

  // Selaraskan latar dokumen dengan kanvas gading agar tidak berkedip gelap di tepi layar.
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

  useEffect(() => {
    if (!album) return
    document.title = `${eventTitle} — Album Acara`
  }, [album, eventTitle])

  // Muat informasi album publik berdasarkan slug, deviceToken, dan inviteToken opsional.
  useEffect(() => {
    let cancelled = false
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
    setLightboxState(null)
    setJoinError(null)
    setConfirmDeleteId(null)
    autoRevealStateRef.current = { key: '', attempts: 0, inFlight: false }

    void fetchPublicAlbum({ slug, deviceToken, inviteToken }).then((res) => {
      if (cancelled) return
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
  }, [slug, deviceToken, inviteToken, reloadNonce])

  // Muat Roll milik tamu segera setelah peserta terdaftar.
  const participantId = album?.participant?.id ?? null
  const resolvedSlug = album?.config.slug ?? null

  const loadMyPhotos = useCallback(async () => {
    if (!resolvedSlug || !participantId) return
    setMyPhotosLoading(true)
    setMyPhotosError(null)
    const res = await fetchPublicAlbumPhotos({
      slug: resolvedSlug,
      deviceToken,
      scope: 'mine',
      limit: 48,
    })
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

  // Detak jam hitung mundur menuju pembukaan galeri bersama (ringan, hemat baterai).
  const revealMode = album?.config.revealMode ?? null
  const revealAt = album?.config.revealAt ?? null
  const serverRevealed = album?.isRevealed ?? false
  const guestCanViewAll = album?.config.guestCanViewAll ?? false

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

  // Begitu hitung mundur mencapai 0, muat ulang `fetchPublicAlbum` otomatis sekali
  // agar galeri bersama terbuka mulus tanpa perlu refresh manual.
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
    tracker.inFlight = true
    tracker.attempts += 1

    const runRevealCheck = async () => {
      const res = await fetchPublicAlbum({
        slug: resolvedSlug,
        deviceToken,
        inviteToken,
      })
      if (cancelled) return
      tracker.inFlight = false

      if (!res.ok) return
      setAlbum(res.data)
      if (res.data.isRevealed) {
        if (res.data.config.guestCanViewAll) {
          pushBanner('Galeri semua tamu kini sudah terbuka.', 'success')
        }
        return
      }

      // Toleransi selisih jam perangkat 1–3 detik terhadap waktu server (maks 1 kali ulang).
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

  // Muat galeri bersama (`scope = 'all'`, 24 per halaman) saat sudah terbuka dan diizinkan.
  const loadSharedPhotos = useCallback(async () => {
    if (!resolvedSlug || !serverRevealed || !guestCanViewAll) return
    setSharedPhotosLoading(true)
    setSharedPhotosError(null)
    const res = await fetchPublicAlbumPhotos({
      slug: resolvedSlug,
      deviceToken,
      scope: 'all',
      cursor: null,
      limit: 24,
    })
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

  const handleLoadMoreSharedPhotos = useCallback(async () => {
    if (!resolvedSlug || !sharedPhotosCursor || loadingMoreShared) return
    setLoadingMoreShared(true)
    const res = await fetchPublicAlbumPhotos({
      slug: resolvedSlug,
      deviceToken,
      scope: 'all',
      cursor: sharedPhotosCursor,
      limit: 24,
    })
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

  const handlePhotoUploaded = useCallback((photo: AlbumPhoto, nextPhotoCount: number) => {
    setMyPhotos((prev) => {
      if (prev.some((existing) => existing.id === photo.id)) return prev
      return [photo, ...prev]
    })
    setSharedPhotos((prev) => {
      if (prev.some((existing) => existing.id === photo.id)) return prev
      return [photo, ...prev]
    })
    setAlbum((prev) => {
      if (!prev) return prev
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

  const handleLoadMoreMyPhotos = useCallback(async () => {
    if (!resolvedSlug || !myPhotosCursor || loadingMorePhotos) return
    setLoadingMorePhotos(true)
    const res = await fetchPublicAlbumPhotos({
      slug: resolvedSlug,
      deviceToken,
      scope: 'mine',
      cursor: myPhotosCursor,
      limit: 48,
    })
    setLoadingMorePhotos(false)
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
  }, [deviceToken, loadingMorePhotos, myPhotosCursor, pushBanner, resolvedSlug])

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
          `${summary.accepted} foto masuk antrean. ${summary.skippedForQuota} foto dilewati karena batas roll.`,
          'warn',
        )
      } else if (summary.skippedInvalid > 0) {
        pushBanner(
          `${summary.accepted} foto masuk antrean. ${summary.skippedInvalid} berkas bukan gambar dilewati.`,
          'neutral',
        )
      }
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

    setJoinBusy(true)
    setJoinError(null)

    const res = await joinPublicAlbum({
      slug: album.config.slug,
      displayName: cleanName,
      deviceToken,
      inviteToken,
    })

    setJoinBusy(false)

    if (!res.ok) {
      setJoinError(res.message)
      return
    }

    setAlbum((prev) => {
      if (!prev) return prev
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
      if (!resolvedSlug || deletingPhotoId) return false
      setDeletingPhotoId(photo.id)
      const res = await deleteOwnAlbumPhoto({
        slug: resolvedSlug,
        deviceToken,
        photoId: photo.id,
      })
      setDeletingPhotoId(null)
      setConfirmDeleteId(null)

      if (!res.ok) {
        pushBanner(res.message, 'warn')
        return false
      }

      setMyPhotos((prev) => prev.filter((item) => item.id !== photo.id))
      setSharedPhotos((prev) => prev.filter((item) => item.id !== photo.id))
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
        if (!prev) return prev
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
    [deletingPhotoId, deviceToken, pushBanner, resolvedSlug],
  )

  const handleDragEnter = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault()
    dragDepthRef.current += 1
    if (uploadQueue.remainingSlots > 0) setDragActive(true)
  }

  const handleDragOver = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault()
    if (e.dataTransfer) {
      e.dataTransfer.dropEffect = uploadQueue.remainingSlots > 0 ? 'copy' : 'none'
    }
  }

  const handleDragLeave = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault()
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1)
    if (dragDepthRef.current === 0) setDragActive(false)
  }

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault()
    dragDepthRef.current = 0
    setDragActive(false)
    const dropped = e.dataTransfer?.files
    if (dropped && dropped.length > 0) {
      handleIncomingFiles(dropped, selectedFilter)
    }
  }

  const coverUrl = useMemo(
    () => safePublicAssetUrl(album?.config.coverPath),
    [album?.config.coverPath],
  )

  const recentThumbUrl = useMemo(() => {
    if (uploadQueue.items.length > 0) {
      return uploadQueue.items[0].previewUrl
    }
    if (myPhotos.length > 0) {
      return safePublicAssetUrl(myPhotos[0].thumbPath)
    }
    return null
  }, [myPhotos, uploadQueue.items])

  // Cetakan untuk tumpukan hero: foto Rollmu terbaru, lalu foto bersama bila ada.
  const heroFanItems = useMemo<AlbumHeroPrintFanItem[]>(() => {
    const source = myPhotos.length > 0 ? myPhotos : sharedPhotos
    return source
      .map((photo) => ({ id: photo.id, thumbUrl: safePublicAssetUrl(photo.thumbPath) }))
      .filter((item) => Boolean(item.thumbUrl))
      .slice(0, 5)
  }, [myPhotos, sharedPhotos])

  const effectiveRevealed = useMemo(() => {
    if (!album) return false
    return album.isRevealed || isAlbumRevealed(album.config, nowMs)
  }, [album, nowMs])

  const eventDateLabel = useMemo(
    () => (album?.event.date ? formatDate(album.event.date) : ''),
    [album?.event.date],
  )

  // =========================================================================
  //  1. STATUS MEMUAT (KERANGKA GADING TENANG)
  // =========================================================================
  if (loading) {
    return (
      <div className="album-theme h-dvh overflow-y-auto [overscroll-behavior-y:contain]">
        <div className="border-b border-line">
          <div className="mx-auto flex max-w-5xl items-center justify-between px-5 py-3 md:px-8">
            <div className="album-skeleton h-3 w-16 rounded-full" />
            <div className="album-skeleton h-3 w-24 rounded-full" />
          </div>
        </div>
        <main
          className="mx-auto flex min-h-full max-w-5xl flex-col gap-6 px-5 pb-12 pt-8 md:grid md:grid-cols-[5fr_7fr] md:items-center md:gap-10 md:px-8"
          role="status"
          aria-label="Memuat album acara"
          aria-busy="true"
        >
          <div className="album-skeleton aspect-[4/3] w-full border border-line" />
          <div className="space-y-4">
            <div className="album-skeleton h-3.5 w-28 rounded-full" />
            <div className="album-skeleton h-10 w-4/5" />
            <div className="album-skeleton h-16 w-full border border-line" />
            <div className="flex gap-3 pt-2">
              <div className="album-skeleton h-12 flex-1" />
              <div className="album-skeleton h-12 w-32" />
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
          <div className="w-full max-w-md border border-line bg-surface p-7 text-center">
            <span className="mx-auto flex h-12 w-12 items-center justify-center border border-line bg-subtle text-primary-text">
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
                className="album-press mt-6 inline-flex min-h-[48px] w-full items-center justify-center gap-2 bg-primary-solid px-5 text-sm font-semibold text-white transition-[transform,opacity] duration-150"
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
  //  3. ONBOARDING 1 LANGKAH (JIKA TAMU BELUM TERDAFTAR PADA PERANGKAT INI)
  // =========================================================================
  if (!album.participant) {
    return (
      <div className="album-theme h-dvh overflow-y-auto [overscroll-behavior-y:contain]">
        <main className="album-enter mx-auto flex min-h-full w-full max-w-5xl flex-col md:justify-center md:px-8 md:py-10">
          <section className="flex flex-1 flex-col md:grid md:flex-none md:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] md:border md:border-line md:bg-surface">
            {/* Poster sampul editorial */}
            <div className="relative aspect-[4/5] max-h-[50svh] w-full shrink-0 overflow-hidden bg-subtle md:aspect-auto md:max-h-none md:min-h-[460px]">
              {coverUrl ? (
                <img
                  src={coverUrl}
                  alt={`Sampul ${eventTitle}`}
                  className="h-full w-full object-cover"
                />
              ) : (
                <EditorialFallbackCover title={eventTitle} />
              )}
            </div>

            {/* Kartu sambutan & formulir nama */}
            <div className="flex flex-1 flex-col justify-center px-5 pb-[max(2rem,env(safe-area-inset-bottom))] pt-6 md:p-10">
              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] font-semibold tracking-[0.14em] text-mute tabular-nums">
                <span>{album.totalPhotos} MOMEN</span>
                <span aria-hidden>·</span>
                <span>{album.participantCount} TAMU</span>
                {eventDateLabel && (
                  <>
                    <span aria-hidden>·</span>
                    <span>{eventDateLabel}</span>
                  </>
                )}
              </div>

              <h1 className="mt-3 font-display text-3xl font-medium leading-[1.1] text-ink [overflow-wrap:anywhere] md:text-4xl">
                {eventTitle}
              </h1>
              <p className="mt-3 max-w-md text-sm leading-relaxed text-mute">
                Setiap tamu mendapat jatah{' '}
                <span className="font-semibold text-ink tabular-nums">
                  {album.config.maxPhotosPerGuest} foto
                </span>{' '}
                untuk merekam momen hangat acara dari sudut pandangmu.
              </p>

              <form className="mt-6 space-y-4" onSubmit={(e) => void handleJoinSubmit(e)}>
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
                    className="min-h-[52px] w-full border border-line bg-canvas px-4 text-base text-ink placeholder:text-mute/70 transition-[border-color] duration-150 focus:border-primary-solid focus:outline-none disabled:opacity-55"
                  />
                  {album.prefillGuestName && (
                    <p className="mt-1.5 text-xs text-mute">
                      Nama dari undanganmu sudah terisi otomatis—ubah bila perlu.
                    </p>
                  )}
                </div>

                {joinError && (
                  <p
                    role="alert"
                    className="flex items-start gap-2 border border-absent-text/30 bg-absent-bg px-3.5 py-2.5 text-xs font-medium text-absent-text"
                  >
                    <AlertCircle size={15} className="mt-0.5 shrink-0" aria-hidden />
                    <span>{joinError}</span>
                  </p>
                )}

                <button
                  type="submit"
                  disabled={joinBusy}
                  className="album-press flex min-h-[54px] w-full items-center justify-center gap-2.5 bg-primary-solid px-5 text-base font-semibold text-white transition-[transform,opacity] duration-150 disabled:opacity-50"
                >
                  {joinBusy ? (
                    <>
                      <Loader2 size={18} className="animate-spin" aria-hidden />
                      Menyiapkan kameramu…
                    </>
                  ) : (
                    <>
                      <Camera size={19} aria-hidden />
                      Masuk &amp; Ambil Kamera
                    </>
                  )}
                </button>
              </form>

              <p className="mt-6 text-xs text-mute">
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
  //  4. PENGALAMAN UTAMA TAMU (EDITORIAL GADING: MOBILE EKSPRESIF & DESKTOP ARSITEKTURAL)
  // =========================================================================
  const maxPhotos = album.config.maxPhotosPerGuest
  const usedCount = Math.min(maxPhotos, album.participant.photoCount + uploadQueue.reservedSlotCount)
  const remaining = remainingQuota(maxPhotos, album.participant.photoCount + uploadQueue.reservedSlotCount)
  const isQuotaFull = remaining === 0
  const rollProgressRatio = maxPhotos > 0 ? Math.min(1, usedCount / maxPhotos) : 0
  const activePreset = getAlbumFilmPreset(selectedFilter)
  const activeToneLabel = formatToneCellLabel(selectedFilter, activePreset.label)
  const monogram = extractEventMonogram(eventTitle)
  const revealScheduleLabel = formatRevealScheduleLabel(album.config.revealAt)
  const countdownHeadline = formatCountdownPhrase(album.config.revealAt, nowMs)
  const compactCountdown = formatRevealCountdownCompact(album.config.revealAt, nowMs)
  const hasRollContent = uploadQueue.items.length > 0 || myPhotos.length > 0
  const totalMine = Math.max(album.participant.photoCount, myPhotos.length)

  const openNativeCamera = () => {
    nativeCameraRef.current?.click()
  }

  const openCameraPreview = () => {
    setCameraOpen(true)
  }

  const openNativeCameraFromViewfinder = () => {
    nativeCameraRef.current?.click()
    setCameraOpen(false)
  }

  const overlayLocked = cameraOpen || lightboxState !== null || toneSheetOpen

  const handleFanOpenAt = (index: number) => {
    if (myPhotos.length === 0) return
    handleOpenLightbox(myPhotos, Math.min(index, myPhotos.length - 1))
  }

  const renderMyPhotoFrame = (photo: AlbumPhoto, index: number) => {
    const thumbUrl = safePublicAssetUrl(photo.thumbPath)
    const frameNum = formatFrameNumber(Math.max(1, totalMine - index))
    const isConfirming = confirmDeleteId === photo.id
    const isDeleting = deletingPhotoId === photo.id
    const preset = getAlbumFilmPreset(photo.filterUsed)

    return (
      <article
        key={photo.id}
        className="album-photo-tile group relative aspect-[4/5] overflow-hidden border border-line bg-subtle"
      >
        <button
          type="button"
          onClick={() => handleOpenLightbox(myPhotos, index)}
          aria-label={`Lihat foto Rollmu #${frameNum}`}
          className="block h-full w-full text-left focus:outline-none"
        >
          {thumbUrl ? (
            <img
              src={thumbUrl}
              alt={`Foto Rollmu #${frameNum}`}
              width={photo.width}
              height={photo.height}
              loading="lazy"
              decoding="async"
              className="h-full w-full object-cover"
            />
          ) : (
            <div className="flex h-full w-full items-center justify-center text-xs text-mute">
              Foto #{frameNum}
            </div>
          )}
        </button>

        {/* Cap nomor bingkai contact sheet */}
        <span className="pointer-events-none absolute left-2 top-2 border border-line bg-surface/95 px-1.5 py-0.5 text-[10px] font-semibold tracking-[0.08em] tabular-nums text-ink">
          #{frameNum}
        </span>

        {preset.id !== 'original' && !isConfirming && (
          <span className="pointer-events-none absolute bottom-2 right-2 hidden border border-line bg-surface/90 px-1.5 py-0.5 text-[10px] font-medium text-mute sm:inline">
            {preset.label}
          </span>
        )}

        {/* Tombol hapus halus pada foto milik sendiri */}
        {!isConfirming && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation()
              setConfirmDeleteId(photo.id)
            }}
            aria-label={`Hapus foto #${frameNum}`}
            title="Hapus foto"
            className="album-press absolute right-2 top-2 flex h-8 w-8 items-center justify-center border border-line bg-surface/95 text-ink transition-[transform,background-color,color] duration-150 hover:border-absent-text/30 hover:bg-absent-bg hover:text-absent-text"
          >
            <Trash2 size={14} aria-hidden />
          </button>
        )}

        {/* Konfirmasi hapus cepat langsung di atas kartu */}
        {isConfirming && (
          <div
            role="alertdialog"
            aria-label={`Konfirmasi hapus foto #${frameNum}`}
            className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-2.5 bg-surface/95 px-2.5 text-center"
          >
            <p className="text-[11px] font-semibold text-ink">Hapus foto ini?</p>
            <div className="flex w-full max-w-[148px] items-center gap-1.5">
              <button
                type="button"
                disabled={isDeleting}
                onClick={() => setConfirmDeleteId(null)}
                className="album-press flex min-h-[36px] flex-1 items-center justify-center border border-line bg-canvas px-2 text-[11px] font-semibold text-ink disabled:opacity-50"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={isDeleting}
                onClick={() => void handleConfirmDeletePhoto(photo)}
                className="album-press flex min-h-[36px] flex-1 items-center justify-center gap-1 bg-absent-solid px-2 text-[11px] font-semibold text-white disabled:opacity-50"
              >
                {isDeleting ? (
                  <Loader2 size={12} className="animate-spin" aria-hidden />
                ) : null}
                Hapus
              </button>
            </div>
          </div>
        )}
      </article>
    )
  }

  const renderRollStatus = () => (
    <div className="flex flex-wrap items-center gap-2">
      {uploadQueue.activeUploadCount > 0 && (
        <span className="inline-flex items-center gap-1.5 border border-primary-solid/25 bg-primary-bg px-2.5 py-1 text-[11px] font-semibold tabular-nums text-primary-text">
          <Loader2 size={12} className="animate-spin" aria-hidden />
          Mengunggah {uploadQueue.activeUploadCount}
        </span>
      )}
      {uploadQueue.failedCount > 0 && (
        <button
          type="button"
          onClick={uploadQueue.retryAllFailed}
          className="album-press inline-flex items-center gap-1.5 border border-absent-text/30 bg-absent-bg px-3 py-1 text-[11px] font-semibold text-absent-text transition-[transform,background-color] duration-150 hover:brightness-95"
        >
          <RotateCcw size={12} aria-hidden />
          Coba ulang ({uploadQueue.failedCount})
        </button>
      )}
    </div>
  )

  return (
    <div
      className={`album-theme h-dvh [overscroll-behavior-y:contain] ${
        overlayLocked ? 'overflow-hidden' : 'overflow-y-auto'
      }`}
    >
      {/* Pemilih berkas multi-foto (jalur unggah & fallback) */}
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

      {/* Pemicu kamera bawaan ponsel — jalur utama, 1 ketuk */}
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

      {/* ==================== STRIP RAMBUT ATAS (MOBILE) ==================== */}
      <div className="sticky top-0 z-20 flex items-center justify-between gap-2 border-b border-line bg-canvas px-4 py-2.5 md:hidden">
        <span className="text-[11px] font-semibold tracking-[0.16em] text-mute">
          ALBUM ACARA
        </span>
        <span className="inline-flex max-w-[62%] items-center gap-1.5 truncate text-xs font-medium text-ink">
          <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-primary-solid" aria-hidden />
          <span className="truncate">{album.participant.displayName}</span>
        </span>
      </div>

      {/* ==================== BILAH ATAS ARSITEKTURAL (DESKTOP) ==================== */}
      <header className="sticky top-0 z-20 hidden border-b border-line bg-canvas md:block">
        <div className="mx-auto flex max-w-6xl items-stretch divide-x divide-line px-8">
          <div className="flex items-center gap-3 py-4 pr-6">
            <span className="flex h-9 w-9 items-center justify-center border border-line bg-surface font-display text-sm font-medium text-primary-text">
              {monogram}
            </span>
            <span className="text-[11px] font-semibold tracking-[0.18em] text-mute">
              ALBUM ACARA
            </span>
          </div>

          <div className="grid flex-1 grid-cols-3 divide-x divide-line">
            <div className="flex flex-col justify-center px-5 py-2.5">
              <span className="text-[10px] font-semibold tracking-[0.12em] text-mute">MOMEN</span>
              <span className="mt-0.5 text-sm font-semibold tabular-nums text-ink">
                {album.totalPhotos}
              </span>
            </div>
            <div className="flex flex-col justify-center px-5 py-2.5">
              <span className="text-[10px] font-semibold tracking-[0.12em] text-mute">TAMU</span>
              <span className="mt-0.5 text-sm font-semibold tabular-nums text-ink">
                {album.participantCount}
              </span>
            </div>
            <div className="flex flex-col justify-center px-5 py-2.5">
              <span className="text-[10px] font-semibold tracking-[0.12em] text-mute">GALERI</span>
              <span className="mt-0.5 truncate text-sm font-semibold tabular-nums text-primary-text">
                {effectiveRevealed ? 'Terbuka' : compactCountdown}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2 pl-6">
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-ink">
              <span className="h-1.5 w-1.5 rounded-full bg-primary-solid" aria-hidden />
              {album.participant.displayName}
            </span>
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-6xl px-4 pb-32 pt-6 md:px-8 md:pb-16 md:pt-10">
        {/* Pemberitahuan ringkas (kuota / hapus / galeri terbuka) */}
        {bannerNotice && (
          <div
            role="status"
            aria-live="polite"
            className={`mb-5 flex items-center justify-between gap-3 border px-3.5 py-2.5 text-xs font-medium md:mb-6 ${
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
              className="flex h-7 w-7 shrink-0 items-center justify-center text-current opacity-70 hover:opacity-100"
            >
              <X size={14} aria-hidden />
            </button>
          </div>
        )}

        {myPhotosError && (
          <div className="mb-5 flex flex-wrap items-center justify-between gap-3 border border-absent-text/30 bg-absent-bg px-4 py-3 text-xs text-absent-text">
            <span>{myPhotosError}</span>
            <button
              type="button"
              onClick={() => void loadMyPhotos()}
              className="album-press inline-flex items-center gap-1.5 border border-absent-text/20 bg-surface px-3 py-1.5 font-semibold text-ink"
            >
              <RefreshCw size={12} aria-hidden />
              Muat Ulang
            </button>
          </div>
        )}

        {/* ==================== POSTER HERO (MOBILE) ==================== */}
        <section className="md:hidden" aria-label="Sampul album acara">
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] font-semibold tracking-[0.12em] tabular-nums text-mute">
            {eventDateLabel && <span>{eventDateLabel}</span>}
            {eventDateLabel && <span aria-hidden>·</span>}
            <span>{album.totalPhotos} MOMEN</span>
          </p>
          <h1 className="mt-2 font-display text-[2.25rem] font-medium leading-[1.04] tracking-[-0.01em] text-ink [overflow-wrap:anywhere]">
            {eventTitle}
          </h1>

          {/* Tumpukan cetak interaktif — seret untuk mengipas */}
          <div className="mt-4 border-y border-line py-5">
            <AlbumHeroPrintFan
              items={heroFanItems}
              monogram={monogram}
              onOpenAt={handleFanOpenAt}
            />
          </div>

          <div className="mt-4 flex items-center gap-2.5">
            <button
              type="button"
              disabled={isQuotaFull}
              onClick={openNativeCamera}
              className="album-press flex min-h-[52px] flex-1 items-center justify-center gap-2 bg-primary-solid px-4 text-sm font-semibold text-white transition-[transform,opacity] duration-150 disabled:opacity-40"
            >
              <Camera size={18} aria-hidden />
              {isQuotaFull ? 'Roll Penuh' : 'Ambil Foto'}
            </button>
            <button
              type="button"
              disabled={isQuotaFull}
              onClick={() => fileInputRef.current?.click()}
              className="album-press flex min-h-[52px] shrink-0 items-center justify-center gap-2 border border-line bg-surface px-4 text-sm font-semibold text-ink transition-[transform,background-color,opacity] duration-150 hover:bg-subtle disabled:opacity-40"
            >
              <Upload size={17} aria-hidden />
              Unggah
            </button>
          </div>

          <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
            <button
              type="button"
              disabled={isQuotaFull}
              onClick={openCameraPreview}
              className="album-press inline-flex min-h-[38px] items-center gap-1.5 text-mute underline decoration-line underline-offset-4 transition-colors duration-150 hover:text-ink disabled:opacity-40"
            >
              <SlidersHorizontal size={13} aria-hidden />
              Pratinjau Filter
            </button>
            <span className="tabular-nums text-mute">
              {isQuotaFull ? 'Roll penuh' : `Sisa ${remaining} dari ${maxPhotos} foto`}
            </span>
          </div>
          <p className="mt-2 text-[11px] leading-relaxed text-mute">
            Kamera HP memberi hasil paling tajam di ruangan redup.
          </p>
        </section>

        {/* ==================== ROLLMU — STRIP FILM HORIZONTAL (MOBILE) ==================== */}
        <section className="mt-8 md:hidden" aria-labelledby="rollmu-mobile-heading">
          <div className="flex items-end justify-between gap-3 border-b border-line pb-2.5">
            <h2 id="rollmu-mobile-heading" className="font-display text-xl font-medium text-ink">
              Rollmu{' '}
              <span className="font-sans text-xs font-medium tabular-nums text-mute">
                ({usedCount}/{maxPhotos})
              </span>
            </h2>
            {renderRollStatus()}
          </div>

          {!hasRollContent ? (
            myPhotosLoading ? (
              <div className="album-rollmu-strip mt-3" aria-label="Memuat foto di Rollmu">
                {[0, 1, 2].map((idx) => (
                  <div
                    key={idx}
                    className="album-rollmu-frame album-skeleton aspect-[4/5] border border-line/70"
                  />
                ))}
              </div>
            ) : (
              <p className="mt-3 text-xs leading-relaxed text-mute">
                Rollmu masih kosong — ketuk Ambil Foto dan momen pertamamu akan tampil di sini.
              </p>
            )
          ) : (
            <div className="album-rollmu-strip mt-3" aria-label="Foto di Rollmu">
              {uploadQueue.items.map((item) => (
                <div key={item.localId} className="album-rollmu-frame">
                  <QueuedPhotoTile
                    item={item}
                    onRetry={uploadQueue.retryItem}
                    onDismiss={uploadQueue.dismissItem}
                  />
                </div>
              ))}
              {myPhotos.map((photo, index) => (
                <div key={photo.id} className="album-rollmu-frame">
                  {renderMyPhotoFrame(photo, index)}
                </div>
              ))}
            </div>
          )}

          {myPhotosHasMore && (
            <div className="mt-3 flex justify-center">
              <button
                type="button"
                disabled={loadingMorePhotos}
                onClick={() => void handleLoadMoreMyPhotos()}
                className="album-press inline-flex min-h-[40px] items-center justify-center gap-2 border border-line bg-surface px-4 text-xs font-semibold text-ink transition-[transform,background-color,opacity] duration-150 hover:bg-subtle disabled:opacity-50"
              >
                {loadingMorePhotos ? (
                  <>
                    <Loader2 size={14} className="animate-spin" aria-hidden />
                    Memuat…
                  </>
                ) : (
                  'Muat foto lainnya'
                )}
              </button>
            </div>
          )}
        </section>

        {/* ==================== SPLIT HERO (DESKTOP / TABLET >= 768px) ==================== */}
        <section className="hidden md:grid md:grid-cols-[minmax(0,7fr)_minmax(0,5fr)] md:items-center md:gap-12 lg:gap-16">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] font-semibold tracking-[0.14em] text-mute tabular-nums">
              {eventDateLabel && <span>{eventDateLabel}</span>}
              {eventDateLabel && <span aria-hidden>·</span>}
              <span>{album.totalPhotos} MOMEN</span>
              <span aria-hidden>·</span>
              <span>{album.participantCount} TAMU</span>
            </div>

            <h1 className="mt-3 font-display text-5xl font-medium leading-[1.02] tracking-[-0.015em] text-ink [overflow-wrap:anywhere] lg:text-[3.4rem]">
              {eventTitle}
            </h1>

            <p className="mt-4 max-w-lg text-sm leading-relaxed text-mute">
              Setiap tamu mendapat jatah{' '}
              <span className="font-semibold text-ink tabular-nums">
                {maxPhotos} foto
              </span>{' '}
              untuk merekam momen hangat acara dari sudut pandangmu.
            </p>

            {/* 3 sel metrik bergaris rambut */}
            <div className="mt-6 grid grid-cols-3 divide-x divide-line border-y border-line py-3">
              <div className="pr-4">
                <p className="text-xl font-semibold tabular-nums text-ink">
                  {album.totalPhotos}
                </p>
                <p className="text-[11px] font-semibold tracking-[0.1em] text-mute">MOMEN</p>
              </div>
              <div className="px-4">
                <p className="truncate text-xl font-semibold tabular-nums text-primary-text">
                  {effectiveRevealed ? 'Terbuka' : compactCountdown}
                </p>
                <p className="text-[11px] font-semibold tracking-[0.1em] text-mute">
                  {effectiveRevealed ? 'GALERI' : 'TERSISA'}
                </p>
              </div>
              <div className="pl-4">
                <p className="text-xl font-semibold tabular-nums text-ink">
                  {usedCount}/{maxPhotos}
                </p>
                <p className="text-[11px] font-semibold tracking-[0.1em] text-mute">ROLLMU</p>
              </div>
            </div>

            {/* Meteran sisa roll */}
            <div className="mt-4 space-y-2">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="font-medium text-ink">
                  {isQuotaFull ? 'Roll kamu sudah penuh' : `Sisa ${remaining} dari ${maxPhotos} foto`}
                </span>
                <span className="tabular-nums text-mute">
                  {usedCount}/{maxPhotos} terpakai
                </span>
              </div>
              <div className="h-1 overflow-hidden bg-subtle">
                <div
                  className="album-progress-fill h-full w-full bg-primary-solid"
                  style={{ transform: `scaleX(${rollProgressRatio})` }}
                />
              </div>
            </div>

            {/* Aksi utama desktop: kamera bawaan dulu, bidik filter opsional */}
            <div className="mt-6 flex flex-wrap items-center gap-3">
              <button
                type="button"
                disabled={isQuotaFull}
                onClick={openNativeCamera}
                className="album-press inline-flex min-h-[50px] items-center justify-center gap-2 bg-primary-solid px-5 text-sm font-semibold text-white transition-[transform,opacity] duration-150 disabled:opacity-40"
              >
                <Camera size={17} aria-hidden />
                {isQuotaFull ? 'Roll Penuh' : 'Ambil Foto'}
              </button>
              <button
                type="button"
                disabled={isQuotaFull}
                onClick={openCameraPreview}
                className="album-press inline-flex min-h-[50px] items-center justify-center gap-2 border border-line bg-surface px-5 text-sm font-semibold text-ink transition-[transform,background-color,opacity] duration-150 hover:bg-subtle disabled:opacity-40"
              >
                <SlidersHorizontal size={17} aria-hidden />
                Pratinjau Filter
              </button>
            </div>
          </div>

          <div className="hidden min-w-0 justify-center md:flex">
            <AlbumHeroPrintFan
              items={heroFanItems}
              monogram={monogram}
              onOpenAt={handleFanOpenAt}
            />
          </div>
        </section>

        {/* ==================== SATU STRIP UNGGAH (DESKTOP >= 768px) ==================== */}
        <section className="mt-10 hidden md:block" aria-label="Unggah banyak foto sekaligus">
          <div
            onDragEnter={handleDragEnter}
            onDragOver={handleDragOver}
            onDragLeave={handleDragLeave}
            onDrop={handleDrop}
            className={`grid grid-cols-1 items-center gap-5 border p-5 transition-[border-color,background-color] duration-150 lg:grid-cols-[minmax(0,1fr)_19rem] ${
              isQuotaFull
                ? 'border-line bg-canvas'
                : dragActive
                  ? 'border-primary-solid bg-primary-bg/50'
                  : 'border-line bg-surface hover:border-primary-solid/40'
            }`}
          >
            <div className="flex min-w-0 flex-wrap items-center gap-4">
              <span className="flex h-12 w-12 shrink-0 items-center justify-center border border-line bg-subtle text-primary-text">
                <ImagePlus size={22} aria-hidden />
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-ink">
                  {isQuotaFull
                    ? 'Roll kamu sudah penuh'
                    : dragActive
                      ? 'Lepaskan foto di sini untuk mulai mengunggah'
                      : 'Tarik foto ke sini atau unggah dari perangkat'}
                </p>
                <p className="mt-0.5 text-xs text-mute">
                  {isQuotaFull
                    ? 'Hapus foto di Rollmu bila ingin mengganti dengan momen lain.'
                    : 'Bisa pilih beberapa foto sekaligus — diproses di perangkatmu.'}
                </p>
              </div>
              <button
                type="button"
                disabled={isQuotaFull}
                onClick={() => fileInputRef.current?.click()}
                className="album-press inline-flex min-h-[44px] shrink-0 items-center justify-center gap-2 border border-line bg-canvas px-4 text-xs font-semibold text-ink transition-[transform,background-color,opacity] duration-150 hover:bg-subtle disabled:opacity-40"
              >
                <Upload size={15} aria-hidden />
                Unggah Foto
              </button>
            </div>

            <div className="border-t border-line pt-4 lg:border-l lg:border-t-0 lg:pl-5 lg:pt-0">
              <p className="text-[11px] font-semibold tracking-[0.12em] text-mute">
                TONE UNGGAHAN · {activeToneLabel}
              </p>
              <AlbumToneMatrix
                selectedFilter={selectedFilter}
                onSelect={setSelectedFilter}
                className="mt-2 w-full"
              />
            </div>
          </div>
        </section>

        {/* ==================== ROLLMU — CONTACT SHEET (DESKTOP >= 768px) ==================== */}
        <section className="mt-10 hidden md:block" aria-labelledby="rollmu-desktop-heading">
          <div className="flex flex-wrap items-end justify-between gap-3 border-b border-line pb-3">
            <h2 id="rollmu-desktop-heading" className="font-display text-2xl font-medium text-ink">
              Rollmu{' '}
              <span className="font-sans text-sm font-medium tabular-nums text-mute">
                ({usedCount} dari {maxPhotos} foto)
              </span>
            </h2>
            {renderRollStatus()}
          </div>

          {!hasRollContent ? (
            myPhotosLoading ? (
              <div className="mt-4 grid grid-cols-3 gap-4 lg:grid-cols-5" aria-label="Memuat foto di Rollmu">
                {[0, 1, 2, 3].map((idx) => (
                  <div key={idx} className="album-skeleton aspect-[4/5] border border-line/70" />
                ))}
              </div>
            ) : (
              <p className="mt-4 text-xs leading-relaxed text-mute">
                Rollmu masih kosong — ambil momen pertamamu lewat kamera HP atau unggah dari perangkat.
              </p>
            )
          ) : (
            <div className="mt-4 grid grid-cols-3 gap-4 lg:grid-cols-5">
              {uploadQueue.items.map((item) => (
                <QueuedPhotoTile
                  key={item.localId}
                  item={item}
                  onRetry={uploadQueue.retryItem}
                  onDismiss={uploadQueue.dismissItem}
                />
              ))}
              {myPhotos.map((photo, index) => renderMyPhotoFrame(photo, index))}
            </div>
          )}

          {myPhotosHasMore && (
            <div className="mt-5 flex justify-center">
              <button
                type="button"
                disabled={loadingMorePhotos}
                onClick={() => void handleLoadMoreMyPhotos()}
                className="album-press inline-flex min-h-[44px] items-center justify-center gap-2 border border-line bg-surface px-5 text-xs font-semibold text-ink transition-[transform,background-color,opacity] duration-150 hover:bg-subtle disabled:opacity-50"
              >
                {loadingMorePhotos ? (
                  <>
                    <Loader2 size={14} className="animate-spin" aria-hidden />
                    Memuat…
                  </>
                ) : (
                  'Muat foto lainnya'
                )}
              </button>
            </div>
          )}
        </section>

        {/* ==================== PRA-REVEAL / GALERI BERSAMA (`Semua Tamu`) ==================== */}
        {!album.isRevealed ? (
          <section className="mt-10 md:mt-16" aria-label="Galeri bersama terkunci">
            <div className="border border-line bg-surface p-6 sm:p-8">
              <div className="flex flex-col gap-5 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex items-start gap-4">
                  <span className="flex h-12 w-12 shrink-0 items-center justify-center border border-line bg-subtle text-primary-text">
                    <Lock size={20} aria-hidden />
                  </span>
                  <div className="min-w-0">
                    <h2 className="font-display text-xl font-medium text-ink">
                      {countdownHeadline}
                    </h2>
                    <p className="mt-1.5 text-sm font-medium tabular-nums text-primary-text">
                      {album.totalPhotos} momen dari {album.participantCount} tamu siap dibuka
                    </p>
                    <p className="mt-1 max-w-xl text-xs leading-relaxed text-mute">
                      {revealScheduleLabel
                        ? `Dijadwalkan terbuka pada ${revealScheduleLabel}. `
                        : ''}
                      Halaman ini akan membuka galeri secara otomatis saat waktunya tiba. Selama
                      menunggu, kamu tetap bisa melihat dan mengunduh foto di Rollmu.
                    </p>
                  </div>
                </div>
                <span className="inline-flex shrink-0 items-center gap-1.5 self-start border border-line bg-canvas px-3.5 py-1.5 text-xs font-medium tabular-nums text-ink sm:self-center">
                  <Clock size={13} className="text-primary-text" aria-hidden />
                  {effectiveRevealed ? 'Membuka galeri…' : compactCountdown}
                </span>
              </div>
            </div>
          </section>
        ) : !album.config.guestCanViewAll ? (
          <section className="mt-10 md:mt-16" aria-label="Galeri pribadi penyelenggara">
            <div className="border border-line bg-surface p-6">
              <div className="flex items-start gap-3.5">
                <span className="flex h-11 w-11 shrink-0 items-center justify-center border border-line bg-subtle text-primary-text">
                  <Film size={20} aria-hidden />
                </span>
                <div>
                  <h2 className="font-display text-lg font-medium text-ink">
                    Galeri khusus penyelenggara
                  </h2>
                  <p className="mt-1 max-w-xl text-xs leading-relaxed text-mute">
                    Galeri penuh hanya dapat dilihat oleh penyelenggara — kamu tetap dapat melihat
                    dan mengunduh Rollmu di atas.
                  </p>
                </div>
              </div>
            </div>
          </section>
        ) : (
          <AlbumGalleryGrid
            slug={album.config.slug}
            deviceToken={deviceToken}
            currentParticipantId={album.participant.id}
            photos={sharedPhotos}
            totalPhotos={album.totalPhotos}
            loading={sharedPhotosLoading}
            loadingMore={loadingMoreShared}
            hasMore={sharedPhotosHasMore}
            error={sharedPhotosError}
            onRetry={() => void loadSharedPhotos()}
            onLoadMore={() => void handleLoadMoreSharedPhotos()}
            onOpenLightbox={handleOpenLightbox}
            onNotify={pushBanner}
          />
        )}
      </main>

      {/* ==================== BILAH BAWAH BERSEGMEN 1px (MOBILE < 768px) ==================== */}
      <div className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-canvas md:hidden">
        <div className="h-[2px] w-full bg-subtle" aria-hidden>
          <div
            className="album-progress-fill h-full w-full bg-primary-solid"
            style={{ transform: `scaleX(${rollProgressRatio})` }}
          />
        </div>
        <div
          className="grid grid-cols-3 divide-x divide-line"
          style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}
        >
          <button
            type="button"
            onClick={() => setToneSheetOpen((v) => !v)}
            aria-expanded={toneSheetOpen}
            aria-controls="album-tone-sheet"
            className="album-segment-btn flex min-h-[56px] flex-col items-center justify-center gap-0.5 px-2 text-xs font-semibold text-ink transition-[transform,background-color] duration-150"
          >
            <span className="text-[10px] font-semibold tracking-[0.12em] text-mute">TONE</span>
            <span className="truncate tabular-nums">{activeToneLabel}</span>
          </button>
          <button
            type="button"
            disabled={isQuotaFull}
            onClick={openNativeCamera}
            className="album-segment-btn flex min-h-[56px] items-center justify-center gap-2 bg-primary-solid px-2 text-sm font-semibold text-white transition-[transform,opacity] duration-150 disabled:opacity-40"
          >
            <Camera size={18} aria-hidden />
            {isQuotaFull ? 'Roll Penuh' : 'Ambil Foto'}
          </button>
          <button
            type="button"
            disabled={isQuotaFull}
            onClick={() => fileInputRef.current?.click()}
            className="album-segment-btn flex min-h-[56px] flex-col items-center justify-center gap-0.5 px-2 text-xs font-semibold text-ink transition-[transform,background-color] duration-150 disabled:opacity-40"
          >
            <span className="text-[10px] font-semibold tracking-[0.12em] text-mute">GALERI</span>
            <span className="inline-flex items-center gap-1">
              <Upload size={13} aria-hidden />
              Unggah
            </span>
          </button>
        </div>
      </div>

      {/* ==================== LEMBAR TONE FILM (SLIDE-UP MOBILE) ==================== */}
      {toneSheetOpen && (
        <div
          className="fixed inset-0 z-40 flex items-end md:hidden"
          role="dialog"
          aria-modal="true"
          aria-label="Pilih tone film"
        >
          <button
            type="button"
            aria-label="Tutup pilihan tone"
            onClick={() => setToneSheetOpen(false)}
            className="absolute inset-0 bg-ink/45"
          />
          <div
            id="album-tone-sheet"
            ref={toneSheetRef}
            className="album-sheet-enter relative w-full border-t border-line bg-canvas"
            style={{ paddingBottom: 'max(1rem, env(safe-area-inset-bottom))' }}
          >
            <div className="flex items-center justify-between gap-2 border-b border-line px-4 py-3">
              <div>
                <p className="text-[11px] font-semibold tracking-[0.14em] text-mute">TONE FILM</p>
                <p className="text-sm font-semibold text-ink">Pilih rasa untuk unggahan berikutnya</p>
              </div>
              <button
                type="button"
                onClick={() => setToneSheetOpen(false)}
                aria-label="Tutup pilihan tone"
                className="flex h-9 w-9 shrink-0 items-center justify-center border border-line bg-surface text-ink transition-[transform,background-color] duration-150 hover:bg-subtle"
              >
                <X size={16} aria-hidden />
              </button>
            </div>
            <div className="px-4 pt-4">
              <AlbumToneMatrix selectedFilter={selectedFilter} onSelect={setSelectedFilter} />
              <p className="mt-2.5 text-[11px] leading-relaxed text-mute">
                Tone diterapkan otomatis ke foto yang kamu ambil atau unggah. Kamu tetap bisa
                menggantinya kapan saja.
              </p>
            </div>
          </div>
        </div>
      )}

      {/* ==================== BIDIK LANGSUNG + PRATINJAU FILTER (OPSIONAL) ==================== */}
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
        onClose={() => {
          setCameraOpen(false)
          setToneSheetOpen(false)
        }}
      />

      {/* ==================== LIGHTBOX EDITORIAL LAYAR PENUH ==================== */}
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

function QueuedPhotoTile({
  item,
  onRetry,
  onDismiss,
}: {
  item: AlbumUploadQueueItem
  onRetry: (localId: string) => void
  onDismiss: (localId: string) => void
}) {
  const isError = item.status === 'error'
  const isQuotaError = item.errorCode === 'QUOTA_FULL'
  const statusLabel =
    item.status === 'processing'
      ? 'Memproses…'
      : item.status === 'uploading'
        ? 'Mengunggah…'
        : 'Menunggu…'

  return (
    <article
      className={`relative aspect-[4/5] overflow-hidden border bg-subtle ${
        isError ? 'border-absent-text/40' : 'border-primary-solid/30'
      }`}
    >
      <img
        src={item.previewUrl}
        alt="Foto sedang diunggah ke Rollmu"
        className={`h-full w-full object-cover ${isError ? 'opacity-45' : 'opacity-75'}`}
      />

      {isError ? (
        <div className="absolute inset-0 flex flex-col items-center justify-between bg-surface/95 p-2 text-center">
          <div className="flex w-full justify-end">
            <button
              type="button"
              onClick={() => onDismiss(item.localId)}
              aria-label="Hapus dari antrean"
              title="Hapus dari antrean"
              className="album-press flex h-7 w-7 items-center justify-center border border-line bg-canvas text-ink hover:bg-subtle"
            >
              <X size={13} aria-hidden />
            </button>
          </div>

          <div className="space-y-2">
            <p className="line-clamp-2 text-[11px] font-medium leading-snug text-absent-text">
              {item.errorMessage ?? 'Gagal mengunggah'}
            </p>
            {!isQuotaError && (
              <button
                type="button"
                onClick={() => onRetry(item.localId)}
                className="album-press inline-flex min-h-[32px] items-center justify-center gap-1.5 bg-primary-solid px-2.5 text-[11px] font-semibold text-white"
              >
                <RotateCcw size={12} aria-hidden />
                Gagal · Coba lagi
              </button>
            )}
          </div>
          <div className="h-1.5" aria-hidden />
        </div>
      ) : (
        <>
          <div className="absolute inset-x-2 top-2 flex items-center justify-start">
            <span className="inline-flex items-center gap-1.5 border border-line bg-surface/95 px-2 py-1 text-[10px] font-semibold text-ink">
              <Loader2 size={11} className="animate-spin text-primary-text" aria-hidden />
              {statusLabel}
            </span>
          </div>

          <div className="absolute inset-x-2 bottom-2">
            <div className="h-1 overflow-hidden bg-surface/85">
              <div
                className="album-progress-fill h-full w-full bg-primary-solid"
                style={{ transform: `scaleX(${Math.max(0.12, item.progress / 100)})` }}
              />
            </div>
          </div>
        </>
      )}
    </article>
  )
}
