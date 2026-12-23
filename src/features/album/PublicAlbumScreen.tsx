/**
 * Layar tamu publik Album Acara (`/a/:slug`).
 *
 * Estetika warm-obsidian dark-editorial yang terinspirasi contact sheet film analog:
 * - Masuk 1 langkah tanpa friksi (`Masuk & Ambil Kamera`, otomatis terisi nama dari `?invite=`).
 * - Tata letak responsif: mobile-first capture dock di ponsel (`< 768px`) dan
 *   editorial split hero + drag-and-drop multi-file di desktop/tablet (`>= 768px`).
 * - Kamera analog layar penuh (`AlbumCameraView`) + antrean unggah tahan sinyal
 *   (`useAlbumUploadQueue`) + pratinjau `Rollmu` dengan hapus foto milik sendiri.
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
import AlbumLightbox from './AlbumLightbox'
import {
  formatRevealCountdown,
  formatRevealCountdownCompact,
  getOrCreateAlbumDeviceToken,
  isAlbumRevealed,
  remainingQuota,
} from './helpers'
import { ALBUM_FILM_PRESETS, getAlbumFilmPreset } from './imagePipeline'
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

/** Latar sampul artistik warm-obsidian saat penyelenggara belum mengunggah foto sampul. */
function EditorialFallbackCover({ title }: { title: string }) {
  const monogram = useMemo(() => {
    const letters = title
      .split(/\s+/)
      .filter((w) => w.length > 0 && w !== '&' && w !== '+')
      .slice(0, 2)
      .map((w) => w[0]?.toUpperCase() ?? '')
      .join('')
    return letters || 'AA'
  }, [title])

  return (
    <div
      className="relative flex h-full w-full items-center justify-center overflow-hidden bg-[#171513]"
      aria-hidden
    >
      <div
        className="absolute inset-0"
        style={{
          backgroundImage:
            'radial-gradient(circle at 28% 22%, rgba(216,168,102,0.18), transparent 55%), radial-gradient(circle at 78% 76%, rgba(245,240,232,0.07), transparent 50%)',
        }}
      />
      <div className="relative flex flex-col items-center gap-2 text-center">
        <span className="flex h-20 w-20 items-center justify-center rounded-full border border-[rgba(245,240,232,0.14)] bg-[#11100F]/70 font-display text-3xl font-medium tracking-tight text-[#E8C58E]">
          {monogram}
        </span>
        <span className="text-[11px] font-medium tracking-[0.18em] text-[#8E857B]">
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
  const dragDepthRef = useRef(0)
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

  // Selaraskan warna latar dokumen & theme-color ponsel agar tidak berkedip krem di tepi layar.
  useEffect(() => {
    const htmlEl = document.documentElement
    const bodyEl = document.body
    const themeMeta = document.querySelector('meta[name="theme-color"]')

    const prevHtmlBg = htmlEl.style.backgroundColor
    const prevHtmlScheme = htmlEl.style.colorScheme
    const prevBodyBg = bodyEl.style.backgroundColor
    const prevThemeColor = themeMeta?.getAttribute('content') ?? null
    const prevTitle = document.title

    htmlEl.style.backgroundColor = '#11100F'
    htmlEl.style.colorScheme = 'dark'
    bodyEl.style.backgroundColor = '#11100F'
    if (themeMeta) themeMeta.setAttribute('content', '#11100F')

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

  const effectiveRevealed = useMemo(() => {
    if (!album) return false
    return album.isRevealed || isAlbumRevealed(album.config, nowMs)
  }, [album, nowMs])

  const eventDateLabel = useMemo(
    () => (album?.event.date ? formatDate(album.event.date) : ''),
    [album?.event.date],
  )

  // =========================================================================
  //  1. STATUS MEMUAT (KERANGKA GELAP TENANG)
  // =========================================================================
  if (loading) {
    return (
      <div className="album-theme h-dvh overflow-y-auto [overscroll-behavior-y:contain]">
        <main
          className="mx-auto flex min-h-full max-w-5xl flex-col gap-6 px-5 pb-12 pt-8 md:grid md:grid-cols-[5fr_7fr] md:items-center md:gap-10 md:px-8"
          role="status"
          aria-label="Memuat album acara"
          aria-busy="true"
        >
          <div className="album-skeleton aspect-[4/3] w-full rounded-2xl border border-[rgba(245,240,232,0.08)]" />
          <div className="space-y-4">
            <div className="album-skeleton h-3.5 w-28 rounded-full" />
            <div className="album-skeleton h-10 w-4/5 rounded-xl" />
            <div className="album-skeleton h-16 w-full rounded-xl border border-[rgba(245,240,232,0.08)]" />
            <div className="flex gap-3 pt-2">
              <div className="album-skeleton h-12 flex-1 rounded-xl" />
              <div className="album-skeleton h-12 w-32 rounded-xl" />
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
          <div className="w-full max-w-md rounded-2xl border border-[rgba(245,240,232,0.1)] bg-[#191715] p-7 text-center">
            <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl border border-[rgba(245,240,232,0.1)] bg-[#23201D] text-[#D8A866]">
              {isNetwork ? (
                <WifiOff size={22} aria-hidden />
              ) : isInactive ? (
                <Clock size={22} aria-hidden />
              ) : (
                <Film size={22} aria-hidden />
              )}
            </span>
            <h1 className="mt-4 font-display text-2xl font-medium leading-tight text-[#F5F0E8]">
              {title}
            </h1>
            <p className="mt-2.5 text-sm leading-relaxed text-[#A89F94]">{description}</p>
            {(isNetwork || isInactive) && (
              <button
                type="button"
                onClick={() => setReloadNonce((n) => n + 1)}
                className="album-press mt-6 inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-[#F5F0E8] px-5 text-sm font-semibold text-[#11100F] transition-[transform,opacity] duration-150"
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
        <main className="album-enter mx-auto flex min-h-full w-full max-w-5xl flex-col justify-between md:justify-center md:px-8 md:py-10">
          <section className="flex flex-1 flex-col md:grid md:flex-none md:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] md:items-stretch md:overflow-hidden md:rounded-3xl md:border md:border-[rgba(245,240,232,0.1)] md:bg-[#191715]">
            {/* Visual Sampul */}
            <div className="relative aspect-[4/3] max-h-[44svh] w-full shrink-0 overflow-hidden bg-[#171513] md:aspect-auto md:max-h-none md:min-h-[460px]">
              {coverUrl ? (
                <img
                  src={coverUrl}
                  alt={`Sampul ${eventTitle}`}
                  className="h-full w-full object-cover"
                />
              ) : (
                <EditorialFallbackCover title={eventTitle} />
              )}
              <div
                aria-hidden
                className="pointer-events-none absolute inset-0 md:hidden"
                style={{
                  background:
                    'linear-gradient(to top, #11100F 0%, rgba(17,16,15,0.65) 45%, rgba(17,16,15,0.12) 100%)',
                }}
              />
            </div>

            {/* Kartu Sambutan & Formulir Nama */}
            <div className="relative z-10 -mt-12 flex flex-1 flex-col justify-between px-5 pb-[max(2rem,env(safe-area-inset-bottom))] pt-2 md:mt-0 md:justify-center md:p-10">
              <div>
                <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs font-medium text-[#D8A866] tabular-nums">
                  <span>{album.totalPhotos} Momen</span>
                  <span className="text-[#6E675F]" aria-hidden>
                    ·
                  </span>
                  <span>{album.participantCount} Tamu</span>
                  {eventDateLabel && (
                    <>
                      <span className="text-[#6E675F]" aria-hidden>
                        ·
                      </span>
                      <span className="text-[#A89F94]">{eventDateLabel}</span>
                    </>
                  )}
                </div>

                <h1 className="mt-2.5 font-display text-3xl font-medium leading-[1.12] text-[#F5F0E8] [overflow-wrap:anywhere] md:text-4xl">
                  {eventTitle}
                </h1>
                <p className="mt-2.5 max-w-md text-sm leading-relaxed text-[#A89F94]">
                  Setiap tamu mendapat jatah{' '}
                  <span className="font-semibold text-[#F5F0E8] tabular-nums">
                    {album.config.maxPhotosPerGuest} foto
                  </span>{' '}
                  untuk merekam momen hangat acara dari sudut pandangmu.
                </p>

                <form className="mt-6 space-y-4" onSubmit={(e) => void handleJoinSubmit(e)}>
                  <div>
                    <label
                      htmlFor="album-guest-name"
                      className="mb-1.5 block text-xs font-semibold text-[#D5CDC2]"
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
                      className="min-h-[52px] w-full rounded-xl border border-[rgba(245,240,232,0.14)] bg-[#191715] px-4 text-base text-[#F5F0E8] placeholder:text-[#7A7268] transition-[border-color,background-color] duration-150 focus:border-[#D8A866] focus:outline-none disabled:opacity-55 md:bg-[#11100F]"
                    />
                    {album.prefillGuestName && (
                      <p className="mt-1.5 text-xs text-[#A89F94]">
                        Nama dari undanganmu sudah terisi otomatis—ubah bila perlu.
                      </p>
                    )}
                  </div>

                  {joinError && (
                    <p
                      role="alert"
                      className="flex items-start gap-2 rounded-xl border border-[#E06D5E]/35 bg-[#2F1916] px-3.5 py-2.5 text-xs font-medium text-[#F4B4AA]"
                    >
                      <AlertCircle size={15} className="mt-0.5 shrink-0" aria-hidden />
                      <span>{joinError}</span>
                    </p>
                  )}

                  <button
                    type="submit"
                    disabled={joinBusy}
                    className="album-press flex min-h-[54px] w-full items-center justify-center gap-2.5 rounded-2xl bg-[#F5F0E8] px-5 text-base font-semibold text-[#11100F] transition-[transform,opacity] duration-150 disabled:opacity-50"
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
              </div>

              <p className="mt-6 text-xs text-[#7E766C]">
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
  //  4. PENGALAMAN UTAMA TAMU (RESPONSIF MOBILE CAPTURE & DESKTOP EDITORIAL)
  // =========================================================================
  const maxPhotos = album.config.maxPhotosPerGuest
  const usedCount = Math.min(maxPhotos, album.participant.photoCount + uploadQueue.reservedSlotCount)
  const remaining = remainingQuota(maxPhotos, album.participant.photoCount + uploadQueue.reservedSlotCount)
  const isQuotaFull = remaining === 0
  const rollProgressRatio = maxPhotos > 0 ? Math.min(1, usedCount / maxPhotos) : 0
  const activePreset = getAlbumFilmPreset(selectedFilter)
  const revealScheduleLabel = formatRevealScheduleLabel(album.config.revealAt)
  const countdownHeadline = formatCountdownPhrase(album.config.revealAt, nowMs)
  const compactCountdown = formatRevealCountdownCompact(album.config.revealAt, nowMs)

  const cycleFilterPreset = () => {
    const idx = ALBUM_FILM_PRESETS.findIndex((p) => p.id === selectedFilter)
    const next = ALBUM_FILM_PRESETS[(idx + 1) % ALBUM_FILM_PRESETS.length]
    setSelectedFilter(next.id)
  }

  const overlayLocked = cameraOpen || lightboxState !== null

  return (
    <div
      className={`album-theme h-dvh [overscroll-behavior-y:contain] ${
        overlayLocked ? 'overflow-hidden' : 'overflow-y-auto'
      }`}
    >
      {/* Pemilih berkas foto bersama (untuk tombol Unggah mobile & desktop) */}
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

      {/* ==================== HERO MOBILE (< 768px) ==================== */}
      <header className="relative md:hidden">
        <div className="relative aspect-[4/3] max-h-[360px] w-full overflow-hidden bg-[#171513]">
          {coverUrl ? (
            <img
              src={coverUrl}
              alt={`Sampul ${eventTitle}`}
              className="h-full w-full object-cover"
            />
          ) : (
            <EditorialFallbackCover title={eventTitle} />
          )}

          {/* Scrim bawah warm obsidian */}
          <div
            aria-hidden
            className="pointer-events-none absolute inset-0"
            style={{
              background:
                'linear-gradient(to top, #11100F 0%, rgba(17,16,15,0.74) 44%, rgba(17,16,15,0.16) 100%)',
            }}
          />

          {/* Identitas tamu ringkas di sudut atas */}
          <div className="absolute inset-x-4 top-[max(0.85rem,env(safe-area-inset-top))] flex items-center justify-between gap-2">
            <span className="inline-flex max-w-[75%] items-center gap-1.5 truncate rounded-full border border-[rgba(245,240,232,0.14)] bg-[#11100F]/75 px-3 py-1 text-xs font-medium text-[#F5F0E8]">
              <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#D8A866]" aria-hidden />
              <span className="truncate">{album.participant.displayName}</span>
            </span>
          </div>

          {/* Judul acara di dasar foto sampul */}
          <div className="absolute inset-x-4 bottom-3">
            {eventDateLabel && (
              <p className="text-xs font-medium text-[#D5CDC2]">{eventDateLabel}</p>
            )}
            <h1 className="mt-1 font-display text-[1.75rem] font-medium leading-[1.12] text-[#F5F0E8] [overflow-wrap:anywhere]">
              {eventTitle}
            </h1>
          </div>
        </div>

        {/* Bilah 3 metrik kompak (Momen · Tersisa/Terbuka · Tamu) */}
        <div className="mx-4 mt-2 grid grid-cols-3 divide-x divide-[rgba(245,240,232,0.1)] rounded-xl border border-[rgba(245,240,232,0.1)] bg-[#191715]">
          <div className="px-2.5 py-2.5 text-center">
            <p className="text-base font-semibold tabular-nums text-[#F5F0E8]">
              {album.totalPhotos}
            </p>
            <p className="text-[11px] text-[#A89F94]">Momen</p>
          </div>
          <div className="px-2.5 py-2.5 text-center">
            <p className="truncate text-base font-semibold tabular-nums text-[#D8A866]">
              {effectiveRevealed ? 'Terbuka' : compactCountdown}
            </p>
            <p className="text-[11px] text-[#A89F94]">
              {effectiveRevealed ? 'Galeri' : 'Tersisa'}
            </p>
          </div>
          <div className="px-2.5 py-2.5 text-center">
            <p className="text-base font-semibold tabular-nums text-[#F5F0E8]">
              {album.participantCount}
            </p>
            <p className="text-[11px] text-[#A89F94]">Tamu</p>
          </div>
        </div>
      </header>

      {/* ==================== KONTEN UTAMA (MOBILE & DESKTOP) ==================== */}
      <main className="mx-auto w-full max-w-6xl px-4 pb-[calc(8.75rem+env(safe-area-inset-bottom))] pt-5 md:px-8 md:pb-16 md:pt-10">
        {/* ==================== SPLIT HERO DESKTOP / TABLET (>= 768px) ==================== */}
        <section className="hidden md:grid md:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] md:items-center md:gap-9 lg:gap-12">
          {/* Kiri: foto sampul berbingkai archival */}
          <div className="overflow-hidden rounded-2xl border border-[rgba(245,240,232,0.12)] bg-[#191715]">
            <div className="aspect-[4/3] w-full overflow-hidden">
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
          </div>

          {/* Kanan: judul, 3 metrik, meter roll, & tombol aksi */}
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-xs text-[#A89F94]">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-[rgba(245,240,232,0.12)] bg-[#191715] px-3 py-1 font-medium text-[#F5F0E8]">
                <span className="h-1.5 w-1.5 rounded-full bg-[#D8A866]" aria-hidden />
                {album.participant.displayName}
              </span>
              {eventDateLabel && <span>{eventDateLabel}</span>}
            </div>

            <h1 className="mt-3 font-display text-4xl font-medium leading-[1.08] text-[#F5F0E8] [overflow-wrap:anywhere] lg:text-[2.65rem]">
              {eventTitle}
            </h1>

            {/* 3 metrik editorial */}
            <div className="mt-5 grid grid-cols-3 divide-x divide-[rgba(245,240,232,0.1)] rounded-xl border border-[rgba(245,240,232,0.1)] bg-[#191715]">
              <div className="px-4 py-3">
                <p className="text-xl font-semibold tabular-nums text-[#F5F0E8]">
                  {album.totalPhotos}
                </p>
                <p className="text-xs text-[#A89F94]">Momen</p>
              </div>
              <div className="px-4 py-3">
                <p className="truncate text-xl font-semibold tabular-nums text-[#D8A866]">
                  {effectiveRevealed ? 'Terbuka' : compactCountdown}
                </p>
                <p className="text-xs text-[#A89F94]">
                  {effectiveRevealed ? 'Status galeri' : 'Tersisa'}
                </p>
              </div>
              <div className="px-4 py-3">
                <p className="text-xl font-semibold tabular-nums text-[#F5F0E8]">
                  {album.participantCount}
                </p>
                <p className="text-xs text-[#A89F94]">Tamu</p>
              </div>
            </div>

            {/* Meteran sisa roll */}
            <div className="mt-5 space-y-2">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="font-medium text-[#D5CDC2]">
                  {isQuotaFull ? 'Roll kamu sudah penuh' : `Sisa ${remaining} dari ${maxPhotos} foto`}
                </span>
                <span className="tabular-nums text-[#A89F94]">
                  {usedCount}/{maxPhotos} terpakai
                </span>
              </div>
              <div className="h-1.5 overflow-hidden rounded-full bg-[#23201D]">
                <div
                  className="album-progress-fill h-full w-full rounded-full bg-[#D8A866]"
                  style={{ transform: `scaleX(${rollProgressRatio})` }}
                />
              </div>
            </div>

            {/* Aksi utama desktop */}
            <div className="mt-5 flex flex-wrap items-center gap-3">
              <button
                type="button"
                disabled={isQuotaFull}
                onClick={() => fileInputRef.current?.click()}
                className="album-press inline-flex min-h-[48px] items-center justify-center gap-2 rounded-xl bg-[#F5F0E8] px-5 text-sm font-semibold text-[#11100F] transition-[transform,opacity] duration-150 disabled:opacity-40"
              >
                <Upload size={17} aria-hidden />
                Unggah Foto
              </button>
              <button
                type="button"
                disabled={isQuotaFull}
                onClick={() => setCameraOpen(true)}
                className="album-press inline-flex min-h-[48px] items-center justify-center gap-2 rounded-xl border border-[rgba(245,240,232,0.16)] bg-[#191715] px-5 text-sm font-semibold text-[#F5F0E8] transition-[transform,background-color,opacity] duration-150 hover:bg-[#23201D] disabled:opacity-40"
              >
                <Camera size={17} aria-hidden />
                Buka Kamera
              </button>
            </div>
          </div>
        </section>

        {/* ==================== ZONA SERET & LEPAS DESKTOP (>= 768px) ==================== */}
        <section className="mt-8 hidden md:block" aria-label="Unggah banyak foto sekaligus">
          <div
            onDragEnter={handleDragEnter}
            onDragOver={handleDragOver}
            onDragLeave={handleDragLeave}
            onDrop={handleDrop}
            className={`rounded-2xl border border-dashed p-6 transition-[border-color,background-color] duration-150 ${
              isQuotaFull
                ? 'border-[rgba(245,240,232,0.08)] bg-[#161412]'
                : dragActive
                  ? 'border-[#D8A866] bg-[#241E16]'
                  : 'border-[rgba(245,240,232,0.16)] bg-[#191715]/80 hover:border-[rgba(245,240,232,0.28)]'
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="flex min-w-0 items-center gap-4">
                <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-[rgba(245,240,232,0.1)] bg-[#23201D] text-[#D8A866]">
                  <ImagePlus size={22} aria-hidden />
                </span>
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-[#F5F0E8]">
                    {isQuotaFull
                      ? 'Roll kamu sudah penuh'
                      : dragActive
                        ? 'Lepaskan foto di sini untuk mulai mengunggah'
                        : 'Tarik foto ke sini atau pilih dari perangkat'}
                  </p>
                  <p className="mt-0.5 text-xs text-[#A89F94]">
                    {isQuotaFull
                      ? 'Hapus foto di Rollmu bila ingin mengganti dengan momen lain.'
                      : `Bisa pilih beberapa foto sekaligus · Tone aktif: ${activePreset.label}`}
                  </p>
                </div>
              </div>

              <button
                type="button"
                disabled={isQuotaFull}
                onClick={() => fileInputRef.current?.click()}
                className="album-press inline-flex min-h-[42px] shrink-0 items-center justify-center gap-2 rounded-xl border border-[rgba(245,240,232,0.16)] bg-[#23201D] px-4 text-xs font-semibold text-[#F5F0E8] transition-[transform,background-color,opacity] duration-150 hover:bg-[#2C2824] disabled:opacity-40"
              >
                <Upload size={15} aria-hidden />
                Pilih Foto
              </button>
            </div>

            {/* Pemilih tone film untuk unggahan desktop */}
            <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-[rgba(245,240,232,0.08)] pt-4">
              <span className="text-xs text-[#A89F94]">Tone film untuk unggahan berikutnya</span>
              <div className="flex flex-wrap items-center gap-1.5" role="radiogroup" aria-label="Pilih tone film unggahan">
                {ALBUM_FILM_PRESETS.map((preset) => {
                  const active = preset.id === selectedFilter
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      onClick={() => setSelectedFilter(preset.id)}
                      className={`album-press rounded-full border px-3 py-1 text-xs font-semibold transition-[transform,background-color,border-color,color] duration-150 ${
                        active
                          ? 'border-[#D8A866] bg-[#2B2217] text-[#F2D3A2]'
                          : 'border-[rgba(245,240,232,0.1)] bg-[#141210] text-[#A89F94] hover:border-[rgba(245,240,232,0.22)] hover:text-[#F5F0E8]'
                      }`}
                    >
                      {preset.label}
                    </button>
                  )
                })}
              </div>
            </div>
          </div>
        </section>

        {/* ==================== PEMBERITAHUAN RINGKAS (KUOTA / HAPUS / DLL) ==================== */}
        {bannerNotice && (
          <div
            role="status"
            aria-live="polite"
            className={`mt-4 flex items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 text-xs font-medium md:mt-6 ${
              bannerNotice.tone === 'warn'
                ? 'border-[#D8A866]/35 bg-[#2B2217] text-[#F2D3A2]'
                : bannerNotice.tone === 'success'
                  ? 'border-[rgba(245,240,232,0.16)] bg-[#1D241E] text-[#E3EFE6]'
                  : 'border-[rgba(245,240,232,0.12)] bg-[#191715] text-[#F5F0E8]'
            }`}
          >
            <span className="min-w-0 flex-1">{bannerNotice.text}</span>
            <button
              type="button"
              onClick={() => setBannerNotice(null)}
              aria-label="Tutup pemberitahuan"
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-current opacity-70 hover:opacity-100"
            >
              <X size={14} aria-hidden />
            </button>
          </div>
        )}

        {/* ==================== ROLLMU (CONTACT SHEET PRIBADI) ==================== */}
        <section className="mt-6 md:mt-10" aria-labelledby="rollmu-heading">
          <div className="flex flex-wrap items-end justify-between gap-3 border-b border-[rgba(245,240,232,0.1)] pb-3">
            <div>
              <h2
                id="rollmu-heading"
                className="font-display text-2xl font-medium text-[#F5F0E8]"
              >
                Rollmu{' '}
                <span className="font-sans text-sm font-medium tabular-nums text-[#A89F94]">
                  ({usedCount} dari {maxPhotos} foto)
                </span>
              </h2>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {uploadQueue.activeUploadCount > 0 && (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-[#D8A866]/35 bg-[#2B2217] px-2.5 py-1 text-xs font-semibold tabular-nums text-[#F2D3A2]">
                  <Loader2 size={12} className="animate-spin" aria-hidden />
                  Mengunggah {uploadQueue.activeUploadCount}
                </span>
              )}
              {uploadQueue.failedCount > 0 && (
                <button
                  type="button"
                  onClick={uploadQueue.retryAllFailed}
                  className="album-press inline-flex items-center gap-1.5 rounded-full border border-[#E06D5E]/40 bg-[#2F1916] px-3 py-1 text-xs font-semibold text-[#F4B4AA] transition-[transform,background-color] duration-150 hover:bg-[#3A1F1B]"
                >
                  <RotateCcw size={12} aria-hidden />
                  Coba ulang ({uploadQueue.failedCount})
                </button>
              )}
            </div>
          </div>

          {myPhotosError && (
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E06D5E]/35 bg-[#2F1916] px-4 py-3 text-xs text-[#F4B4AA]">
              <span>{myPhotosError}</span>
              <button
                type="button"
                onClick={() => void loadMyPhotos()}
                className="album-press inline-flex items-center gap-1.5 rounded-lg border border-[#F4B4AA]/25 bg-[#191715]/60 px-3 py-1.5 font-semibold text-[#F5F0E8]"
              >
                <RefreshCw size={12} aria-hidden />
                Muat Ulang
              </button>
            </div>
          )}

          {myPhotosLoading && myPhotos.length === 0 && uploadQueue.items.length === 0 ? (
            <div
              className="mt-4 grid grid-cols-2 gap-2.5 sm:grid-cols-3 md:grid-cols-4 md:gap-3.5"
              aria-label="Memuat foto di Rollmu"
            >
              {[0, 1, 2, 3].map((idx) => (
                <div
                  key={idx}
                  className="album-skeleton aspect-[4/5] rounded-xl border border-[rgba(245,240,232,0.08)]"
                />
              ))}
            </div>
          ) : uploadQueue.items.length === 0 && myPhotos.length === 0 ? (
            <div className="mt-4 rounded-2xl border border-[rgba(245,240,232,0.1)] bg-[#191715] px-5 py-9 text-center">
              <span className="mx-auto flex h-11 w-11 items-center justify-center rounded-xl border border-[rgba(245,240,232,0.1)] bg-[#23201D] text-[#D8A866]">
                <Camera size={20} aria-hidden />
              </span>
              <p className="mt-3 text-sm font-semibold text-[#F5F0E8]">Roll kamu masih kosong</p>
              <p className="mx-auto mt-1 max-w-sm text-xs leading-relaxed text-[#A89F94]">
                Abadikan momen pertama langsung dari kamera atau unggah foto pilihanmu dari galeri.
              </p>
            </div>
          ) : (
            <>
              <div className="mt-4 grid grid-cols-2 gap-2.5 sm:grid-cols-3 md:grid-cols-4 md:gap-3.5">
                {/* 1. Kartu optimistik dari antrean unggah latar belakang */}
                {uploadQueue.items.map((item) => (
                  <QueuedPhotoTile
                    key={item.localId}
                    item={item}
                    onRetry={uploadQueue.retryItem}
                    onDismiss={uploadQueue.dismissItem}
                  />
                ))}

                {/* 2. Foto yang sudah tersimpan di server */}
                {myPhotos.map((photo, index) => {
                  const thumbUrl = safePublicAssetUrl(photo.thumbPath)
                  const totalMine = Math.max(album.participant?.photoCount ?? 0, myPhotos.length)
                  const frameNum = formatFrameNumber(Math.max(1, totalMine - index))
                  const isConfirming = confirmDeleteId === photo.id
                  const isDeleting = deletingPhotoId === photo.id
                  const preset = getAlbumFilmPreset(photo.filterUsed)

                  return (
                    <article
                      key={photo.id}
                      className="album-photo-tile group relative aspect-[4/5] overflow-hidden rounded-xl border border-[rgba(245,240,232,0.1)] bg-[#191715]"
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
                          <div className="flex h-full w-full items-center justify-center text-xs text-[#7E766C]">
                            Foto #{frameNum}
                          </div>
                        )}
                      </button>

                      {/* Gradasi halus bawah untuk keterbacaan nomor bingkai contact sheet */}
                      <div
                        aria-hidden
                        className="pointer-events-none absolute inset-x-0 bottom-0 h-16"
                        style={{
                          background:
                            'linear-gradient(to top, rgba(17,16,15,0.82) 0%, rgba(17,16,15,0) 100%)',
                        }}
                      />

                      <div className="pointer-events-none absolute inset-x-2.5 bottom-2 flex items-center justify-between gap-1.5">
                        <span className="text-[11px] font-semibold tabular-nums tracking-wider text-[#E8C58E]">
                          #{frameNum}
                        </span>
                        {preset.id !== 'original' && (
                          <span className="rounded-full bg-[#11100F]/70 px-2 py-0.5 text-[10px] font-medium text-[#D5CDC2]">
                            {preset.label}
                          </span>
                        )}
                      </div>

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
                          className="album-press absolute right-2 top-2 flex h-8 w-8 items-center justify-center rounded-full border border-[rgba(245,240,232,0.14)] bg-[#11100F]/72 text-[#D5CDC2] transition-[transform,background-color,color] duration-150 hover:bg-[#2F1916] hover:text-[#F4B4AA]"
                        >
                          <Trash2 size={14} aria-hidden />
                        </button>
                      )}

                      {/* Konfirmasi hapus cepat langsung di atas kartu */}
                      {isConfirming && (
                        <div
                          role="alertdialog"
                          aria-label={`Konfirmasi hapus foto #${frameNum}`}
                          className="absolute inset-0 flex flex-col items-center justify-center gap-2.5 bg-[#11100F]/88 px-3 text-center"
                        >
                          <p className="text-xs font-semibold text-[#F5F0E8]">Hapus foto ini?</p>
                          <div className="flex w-full max-w-[152px] items-center gap-1.5">
                            <button
                              type="button"
                              disabled={isDeleting}
                              onClick={() => setConfirmDeleteId(null)}
                              className="album-press flex min-h-[36px] flex-1 items-center justify-center rounded-lg border border-[rgba(245,240,232,0.16)] bg-[#191715] px-2 text-xs font-semibold text-[#D5CDC2] disabled:opacity-50"
                            >
                              Batal
                            </button>
                            <button
                              type="button"
                              disabled={isDeleting}
                              onClick={() => void handleConfirmDeletePhoto(photo)}
                              className="album-press flex min-h-[36px] flex-1 items-center justify-center rounded-lg bg-[#D65D4E] px-2 text-xs font-semibold text-white disabled:opacity-50"
                            >
                              {isDeleting ? '…' : 'Hapus'}
                            </button>
                          </div>
                        </div>
                      )}
                    </article>
                  )
                })}
              </div>

              {myPhotosHasMore && (
                <div className="mt-5 flex justify-center">
                  <button
                    type="button"
                    disabled={loadingMorePhotos}
                    onClick={() => void handleLoadMoreMyPhotos()}
                    className="album-press inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-[rgba(245,240,232,0.14)] bg-[#191715] px-5 text-xs font-semibold text-[#F5F0E8] transition-[transform,background-color] duration-150 hover:bg-[#23201D] disabled:opacity-50"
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
            </>
          )}
        </section>

        {/* ==================== PRA-REVEAL / GALERI BERSAMA (`Semua Tamu`) ==================== */}
        {!album.isRevealed ? (
          <section className="mt-10 md:mt-12" aria-label="Galeri bersama terkunci">
            <div className="relative overflow-hidden rounded-2xl border border-[rgba(245,240,232,0.1)] bg-[#191715] p-6 sm:p-7">
              <div
                aria-hidden
                className="pointer-events-none absolute inset-0"
                style={{
                  backgroundImage:
                    'radial-gradient(circle at 88% 18%, rgba(216,168,102,0.12), transparent 52%)',
                }}
              />
              <div className="relative flex flex-col gap-5 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex items-start gap-4">
                  <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-[#D8A866]/30 bg-[#2B2217] text-[#D8A866]">
                    <Lock size={20} aria-hidden />
                  </span>
                  <div className="min-w-0">
                    <h2 className="font-display text-xl font-medium text-[#F5F0E8]">
                      {countdownHeadline}
                    </h2>
                    <p className="mt-1.5 text-sm font-medium tabular-nums text-[#E8C58E]">
                      {album.totalPhotos} momen dari {album.participantCount} tamu siap dibuka
                    </p>
                    <p className="mt-1 text-xs leading-relaxed text-[#A89F94]">
                      {revealScheduleLabel
                        ? `Dijadwalkan terbuka pada ${revealScheduleLabel}. `
                        : ''}
                      Halaman ini akan membuka galeri secara otomatis saat waktunya tiba. Selama
                      menunggu, kamu tetap bisa melihat dan mengunduh foto di Rollmu.
                    </p>
                  </div>
                </div>
                <span className="inline-flex shrink-0 items-center gap-1.5 self-start rounded-full border border-[rgba(245,240,232,0.1)] bg-[#141210] px-3.5 py-1.5 text-xs font-medium tabular-nums text-[#D5CDC2] sm:self-center">
                  <Clock size={13} className="text-[#D8A866]" aria-hidden />
                  {effectiveRevealed ? 'Membuka galeri…' : compactCountdown}
                </span>
              </div>
            </div>
          </section>
        ) : !album.config.guestCanViewAll ? (
          <section className="mt-10 md:mt-12" aria-label="Galeri pribadi penyelenggara">
            <div className="rounded-2xl border border-[rgba(245,240,232,0.1)] bg-[#191715] p-6">
              <div className="flex items-start gap-3.5">
                <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-[rgba(245,240,232,0.1)] bg-[#23201D] text-[#D8A866]">
                  <Film size={20} aria-hidden />
                </span>
                <div>
                  <h2 className="font-display text-lg font-medium text-[#F5F0E8]">
                    Galeri khusus penyelenggara
                  </h2>
                  <p className="mt-1 text-xs leading-relaxed text-[#A89F94]">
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

      {/* ==================== DOCK AKSI UTAMA MOBILE (< 768px) ==================== */}
      <div className="fixed inset-x-0 bottom-0 z-30 border-t border-[rgba(245,240,232,0.1)] bg-[#11100F]/95 px-4 pb-[max(0.85rem,env(safe-area-inset-bottom))] pt-2.5 md:hidden">
        <div className="mx-auto max-w-lg space-y-2">
          <div className="flex items-center justify-between gap-2 text-[11px]">
            <span className="font-medium text-[#D5CDC2] tabular-nums">
              {isQuotaFull
                ? `Roll penuh (${maxPhotos}/${maxPhotos} foto)`
                : `Sisa ${remaining}/${maxPhotos} foto`}
            </span>
            <button
              type="button"
              onClick={cycleFilterPreset}
              className="rounded-full border border-[rgba(245,240,232,0.12)] bg-[#191715] px-2.5 py-0.5 text-[11px] font-medium text-[#D8A866] transition-colors hover:border-[#D8A866]/50"
            >
              Tone: {activePreset.label}
            </button>
          </div>

          <div className="h-1 overflow-hidden rounded-full bg-[#23201D]">
            <div
              className="album-progress-fill h-full w-full rounded-full bg-[#D8A866]"
              style={{ transform: `scaleX(${rollProgressRatio})` }}
            />
          </div>

          <div className="flex items-center gap-2.5 pt-0.5">
            <button
              type="button"
              disabled={isQuotaFull}
              onClick={() => setCameraOpen(true)}
              className="album-press flex min-h-[50px] flex-1 items-center justify-center gap-2 rounded-xl bg-[#F5F0E8] px-4 text-sm font-semibold text-[#11100F] transition-[transform,opacity] duration-150 disabled:opacity-40"
            >
              <Camera size={18} aria-hidden />
              {isQuotaFull ? 'Roll Penuh' : 'Buka Kamera'}
            </button>
            <button
              type="button"
              disabled={isQuotaFull}
              onClick={() => fileInputRef.current?.click()}
              className="album-press flex min-h-[50px] shrink-0 items-center justify-center gap-2 rounded-xl border border-[rgba(245,240,232,0.16)] bg-[#191715] px-4 text-sm font-semibold text-[#F5F0E8] transition-[transform,background-color,opacity] duration-150 hover:bg-[#23201D] disabled:opacity-40"
            >
              <Upload size={17} aria-hidden />
              Unggah
            </button>
          </div>
        </div>
      </div>

      {/* ==================== KAMERA DISPOSABLE LAYAR PENUH ==================== */}
      <AlbumCameraView
        open={cameraOpen}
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
      className={`relative aspect-[4/5] overflow-hidden rounded-xl border bg-[#191715] ${
        isError ? 'border-[#E06D5E]/45' : 'border-[#D8A866]/35'
      }`}
    >
      <img
        src={item.previewUrl}
        alt="Foto sedang diunggah ke Rollmu"
        className={`h-full w-full object-cover ${isError ? 'opacity-45' : 'opacity-75'}`}
      />

      {isError ? (
        <div className="absolute inset-0 flex flex-col items-center justify-between bg-[#11100F]/72 p-2.5 text-center">
          <div className="flex w-full justify-end">
            <button
              type="button"
              onClick={() => onDismiss(item.localId)}
              aria-label="Hapus dari antrean"
              title="Hapus dari antrean"
              className="album-press flex h-7 w-7 items-center justify-center rounded-full border border-[rgba(245,240,232,0.16)] bg-[#191715]/90 text-[#D5CDC2] hover:text-[#F5F0E8]"
            >
              <X size={13} aria-hidden />
            </button>
          </div>

          <div className="space-y-2">
            <p className="line-clamp-2 text-[11px] font-medium leading-snug text-[#F4B4AA]">
              {item.errorMessage ?? 'Gagal mengunggah'}
            </p>
            {!isQuotaError && (
              <button
                type="button"
                onClick={() => onRetry(item.localId)}
                className="album-press inline-flex min-h-[34px] items-center justify-center gap-1.5 rounded-lg bg-[#F5F0E8] px-3 text-xs font-semibold text-[#11100F]"
              >
                <RotateCcw size={12} aria-hidden />
                Gagal · Coba lagi
              </button>
            )}
          </div>
          <div className="h-2" aria-hidden />
        </div>
      ) : (
        <>
          <div className="absolute inset-x-2 top-2 flex items-center justify-start">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-[rgba(245,240,232,0.16)] bg-[#11100F]/82 px-2.5 py-1 text-[11px] font-medium text-[#F5F0E8]">
              <Loader2 size={11} className="animate-spin text-[#D8A866]" aria-hidden />
              {statusLabel}
            </span>
          </div>

          <div className="absolute inset-x-2.5 bottom-2.5">
            <div className="h-1 overflow-hidden rounded-full bg-[#11100F]/75">
              <div
                className="album-progress-fill h-full w-full rounded-full bg-[#D8A866]"
                style={{ transform: `scaleX(${Math.max(0.12, item.progress / 100)})` }}
              />
            </div>
          </div>
        </>
      )}
    </article>
  )
}
