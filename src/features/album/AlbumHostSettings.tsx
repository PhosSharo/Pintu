/**
 * Panel konfigurasi Album Acara (Host / Admin) di layar Pengaturan.
 *
 * Dimuat secara lazy (`React.lazy`) hanya saat `events.module_flags.album` aktif
 * agar bundel utama layar check-in tablet tetap ringan.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from 'react'
import {
  AlertTriangle,
  CalendarClock,
  Camera,
  Check,
  ChevronDown,
  Copy,
  Download,
  ExternalLink,
  ImagePlus,
  Images,
  Monitor,
  Printer,
  RefreshCw,
  SlidersHorizontal,
  Trash2,
  Upload,
} from 'lucide-react'
import { albumStorage } from '../../data/albumStorage'
import type { EventRecord } from '../../data/types'
import { useToast } from '../../components/ui'
import { formatDate } from '../../lib/format'
import { drawQrToCanvas } from '../../lib/qrPassCard'
import {
  getHostAlbumConfig,
  getHostAlbumPhotoCounts,
  upsertHostAlbumConfig,
  type HostAlbumPhotoCounts,
} from './albumApi'
import AlbumHostModeration from './AlbumHostModeration'
import { formatRevealCountdown, normalizeAlbumSlug } from './helpers'
import { ALBUM_FILM_PRESETS, getAlbumFilmPreset, processAlbumCover } from './imagePipeline'
import AlbumTableTentPrint, { ALBUM_GUEST_GUIDE_TEXT } from './AlbumTableTentPrint'
import type { AlbumConfig, AlbumFilterId, AlbumRevealMode } from './types'

const QUOTA_PRESETS = [10, 20, 30, 50] as const
const MIN_QUOTA = 1
const MAX_QUOTA = 200
const MAX_COVER_INPUT_BYTES = 20 * 1024 * 1024

const FILTER_PALETTE_DOTS: Record<AlbumFilterId, readonly [string, string, string]> = {
  original: ['#E8E0D6', '#6E8F7B', '#4A433D'],
  warm: ['#F3DEC0', '#C98A54', '#5A4332'],
  mono: ['#E6E6E6', '#888888', '#222222'],
  night: ['#D8C6A8', '#526B82', '#1F2A38'],
}

export interface AlbumHostSettingsProps {
  event: EventRecord
  canManageEvent: boolean
  onSlugChange?: (slug: string | null) => void
}

function clampQuota(raw: number): number {
  if (!Number.isFinite(raw)) return 20
  return Math.max(MIN_QUOTA, Math.min(MAX_QUOTA, Math.round(raw)))
}

function sanitizeSlugWhileTyping(raw: string): string {
  return raw
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[\s_]+/g, '-')
    .replace(/[^a-z0-9-]+/g, '')
    .replace(/-{2,}/g, '-')
    .replace(/^-+/, '')
    .slice(0, 80)
}

function isoToLocalParts(iso: string | null): { date: string; time: string } {
  if (!iso) return { date: '', time: '' }
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return { date: '', time: '' }
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  const hh = String(d.getHours()).padStart(2, '0')
  const mm = String(d.getMinutes()).padStart(2, '0')
  return { date: `${y}-${m}-${day}`, time: `${hh}:${mm}` }
}

function localPartsToIso(date: string, time: string): string | null {
  const cleanDate = date.trim()
  if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanDate)) return null
  const cleanTime = /^\d{2}:\d{2}$/.test(time.trim()) ? time.trim() : '21:00'
  const d = new Date(`${cleanDate}T${cleanTime}:00`)
  if (Number.isNaN(d.getTime())) return null
  return d.toISOString()
}

function defaultScheduledDate(eventDate: string | null): string {
  if (eventDate && /^\d{4}-\d{2}-\d{2}$/.test(eventDate)) return eventDate
  const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000)
  const y = tomorrow.getFullYear()
  const m = String(tomorrow.getMonth() + 1).padStart(2, '0')
  const d = String(tomorrow.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

function sameTimestamp(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a && !b) return true
  if (!a || !b) return false
  const msA = Date.parse(a)
  const msB = Date.parse(b)
  if (Number.isNaN(msA) || Number.isNaN(msB)) return a === b
  return Math.abs(msA - msB) < 1000
}

function formatByteSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function formatRevealSummary(iso: string | null): string {
  if (!iso) return 'Jadwal belum dipilih'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return 'Jadwal belum dipilih'
  const datePart = d.toLocaleDateString('id-ID', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  })
  const timePart = d.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })
  return `${datePart}, ${timePart}`
}

function triggerBlobDownload(canvas: HTMLCanvasElement, filename: string): void {
  const runDownload = (href: string, revoke?: boolean) => {
    const a = document.createElement('a')
    a.href = href
    a.download = filename
    a.rel = 'noopener'
    document.body.appendChild(a)
    a.click()
    a.remove()
    if (revoke) window.setTimeout(() => URL.revokeObjectURL(href), 2000)
  }

  if (typeof canvas.toBlob === 'function') {
    canvas.toBlob((blob) => {
      if (blob) {
        runDownload(URL.createObjectURL(blob), true)
      } else {
        runDownload(canvas.toDataURL('image/png'))
      }
    }, 'image/png')
    return
  }
  runDownload(canvas.toDataURL('image/png'))
}

/** Miniatur pemandangan resepsi hangat untuk memvisualisasikan filter film ketika belum ada foto sampul. */
function FilmSwatchArtwork({ presetId, cssFilter }: { presetId: AlbumFilterId; cssFilter: string }) {
  const skyId = `album-swatch-sky-${presetId}`
  const glowId = `album-swatch-glow-${presetId}`
  return (
    <svg
      viewBox="0 0 180 76"
      preserveAspectRatio="xMidYMid slice"
      className="h-full w-full"
      style={{ filter: cssFilter === 'none' ? undefined : cssFilter }}
      aria-hidden
    >
      <defs>
        <linearGradient id={skyId} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#F5E9DC" />
          <stop offset="55%" stopColor="#E6CEB8" />
          <stop offset="100%" stopColor="#C9A88C" />
        </linearGradient>
        <radialGradient id={glowId} cx="72%" cy="28%" r="48%">
          <stop offset="0%" stopColor="#FFF7E4" stopOpacity="0.95" />
          <stop offset="100%" stopColor="#FFF7E4" stopOpacity="0" />
        </radialGradient>
      </defs>
      <rect width="180" height="76" fill={`url(#${skyId})`} />
      <rect width="180" height="76" fill={`url(#${glowId})`} />
      {/* Lengkung dekorasi pelaminan */}
      <path d="M52 76V34a38 38 0 0 1 76 0v42" fill="#FBF7F2" fillOpacity="0.82" />
      <path d="M62 76V38a28 28 0 0 1 56 0v38" fill="#EFE4D7" fillOpacity="0.7" />
      {/* Rangkaian dedaunan sage & bunga hangat */}
      <circle cx="44" cy="54" r="18" fill="#5B866E" fillOpacity="0.82" />
      <circle cx="136" cy="56" r="16" fill="#4D755F" fillOpacity="0.82" />
      <circle cx="58" cy="60" r="11" fill="#D28E76" fillOpacity="0.85" />
      <circle cx="122" cy="62" r="9" fill="#E3B389" fillOpacity="0.9" />
      {/* Siluet meja & lilin resepsi */}
      <rect x="0" y="64" width="180" height="12" fill="#3B312B" fillOpacity="0.72" />
      <circle cx="90" cy="48" r="5" fill="#F9E0AF" fillOpacity="0.9" />
      <rect x="88.5" y="53" width="3" height="11" rx="1.5" fill="#FAF6F0" />
    </svg>
  )
}

export default function AlbumHostSettings({
  event,
  canManageEvent,
  onSlugChange,
}: AlbumHostSettingsProps) {
  const toast = useToast()

  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [reloadNonce, setReloadNonce] = useState(0)
  const [savedConfig, setSavedConfig] = useState<AlbumConfig | null>(null)
  const [activeTab, setActiveTab] = useState<'settings' | 'moderation'>('settings')
  const [photoCounts, setPhotoCounts] = useState<HostAlbumPhotoCounts | null>(null)

  const suggestedSlug = useMemo(() => {
    const preferred = event.invitationConfig.coupleNames?.trim() || event.name.trim()
    return normalizeAlbumSlug(preferred) || normalizeAlbumSlug(event.name) || 'album-acara'
  }, [event.invitationConfig.coupleNames, event.name])

  const [slugInput, setSlugInput] = useState(suggestedSlug)
  const [coverPath, setCoverPath] = useState<string | null>(null)
  const [coverVersion, setCoverVersion] = useState(0)
  const [localCoverUrl, setLocalCoverUrl] = useState<string | null>(null)
  const [coverBusy, setCoverBusy] = useState(false)
  const [coverDragActive, setCoverDragActive] = useState(false)
  const [coverMeta, setCoverMeta] = useState<string | null>(null)
  const [coverError, setCoverError] = useState<string | null>(null)

  const [revealMode, setRevealMode] = useState<AlbumRevealMode>('live')
  const [revealDate, setRevealDate] = useState(() => defaultScheduledDate(event.date))
  const [revealTime, setRevealTime] = useState('21:00')
  const [guestCanViewAll, setGuestCanViewAll] = useState(true)
  const [maxPhotosInput, setMaxPhotosInput] = useState('20')
  const [defaultFilter, setDefaultFilter] = useState<AlbumFilterId>('warm')

  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [slugError, setSlugError] = useState<string | null>(null)
  const [justSaved, setJustSaved] = useState(false)
  const [copied, setCopied] = useState(false)
  const [printOpen, setPrintOpen] = useState(false)
  const [advancedOpen, setAdvancedOpen] = useState(false)

  const fileInputRef = useRef<HTMLInputElement>(null)
  const previewQrCanvasRef = useRef<HTMLCanvasElement>(null)
  const copyTimerRef = useRef<ReturnType<typeof setTimeout>>(undefined)
  const localCoverUrlRef = useRef<string | null>(null)
  const activeEventIdRef = useRef(event.id)
  activeEventIdRef.current = event.id
  const loadSeqRef = useRef(0)
  const eventDefaultsRef = useRef({ suggestedSlug, eventDate: event.date })
  eventDefaultsRef.current = { suggestedSlug, eventDate: event.date }

  const replaceLocalCoverUrl = useCallback((nextUrl: string | null) => {
    if (localCoverUrlRef.current) {
      URL.revokeObjectURL(localCoverUrlRef.current)
    }
    localCoverUrlRef.current = nextUrl
    setLocalCoverUrl(nextUrl)
  }, [])

  useEffect(
    () => () => {
      clearTimeout(copyTimerRef.current)
      if (localCoverUrlRef.current) {
        URL.revokeObjectURL(localCoverUrlRef.current)
        localCoverUrlRef.current = null
      }
    },
    [],
  )

  useEffect(() => {
    let cancelled = false
    const reqSeq = ++loadSeqRef.current
    const targetEventId = event.id
    setLoading(true)
    setSavedConfig(null)
    setSlugInput(eventDefaultsRef.current.suggestedSlug)
    setPhotoCounts(null)
    setActiveTab('settings')
    setLoadError(null)
    setSaveError(null)
    setSlugError(null)
    setCoverError(null)
    setCoverMeta(null)
    setJustSaved(false)
    setAdvancedOpen(false)
    replaceLocalCoverUrl(null)

    void Promise.all([getHostAlbumConfig(targetEventId), getHostAlbumPhotoCounts(targetEventId)]).then(
      async ([res, countsRes]) => {
        if (cancelled || loadSeqRef.current !== reqSeq || activeEventIdRef.current !== targetEventId) {
          return
        }
        if (!res.ok) {
          setLoading(false)
          setLoadError(res.message)
          return
        }
        if (countsRes.ok) {
          setPhotoCounts(countsRes.data)
        }
        const { suggestedSlug: fallbackSlug, eventDate: fallbackEventDate } = eventDefaultsRef.current
        let cfg = res.data

        // Zero-config fallback untuk acara lama yang belum sempat menyimpan slug:
        // otomatis buat konfigurasi album siap pakai (langsung terbuka, 20 foto/tamu).
        if (!cfg && canManageEvent && fallbackSlug) {
          const basePayload = {
            eventId: targetEventId,
            revealMode: 'live' as const,
            revealAt: null,
            maxPhotosPerGuest: 20,
            defaultFilter: 'warm' as const,
            guestCanViewAll: true,
          }
          let autoRes = await upsertHostAlbumConfig({ ...basePayload, slug: fallbackSlug })
          if (!autoRes.ok && autoRes.code === 'SLUG_TAKEN') {
            const suffix = targetEventId.replace(/[^a-z0-9]/gi, '').slice(0, 4).toLowerCase() || '2'
            autoRes = await upsertHostAlbumConfig({
              ...basePayload,
              slug: normalizeAlbumSlug(`${fallbackSlug}-${suffix}`),
            })
          }
          if (cancelled || loadSeqRef.current !== reqSeq || activeEventIdRef.current !== targetEventId) {
            return
          }
          if (autoRes.ok) {
            cfg = autoRes.data
          }
        }

        setLoading(false)
        setSavedConfig(cfg)
        if (cfg) {
          setSlugInput(cfg.slug)
          setCoverPath(cfg.coverPath)
          setRevealMode(cfg.revealMode)
          const parts = isoToLocalParts(cfg.revealAt)
          setRevealDate(parts.date || defaultScheduledDate(fallbackEventDate))
          setRevealTime(parts.time || '21:00')
          setGuestCanViewAll(cfg.guestCanViewAll)
          setMaxPhotosInput(String(cfg.maxPhotosPerGuest))
          setDefaultFilter(cfg.defaultFilter)
        } else {
          setSlugInput(fallbackSlug)
          setCoverPath(null)
          setRevealMode('live')
          setRevealDate(defaultScheduledDate(fallbackEventDate))
          setRevealTime('21:00')
          setGuestCanViewAll(true)
          setMaxPhotosInput('20')
          setDefaultFilter('warm')
        }
      },
    )

    return () => {
      cancelled = true
    }
  }, [event.id, canManageEvent, reloadNonce, replaceLocalCoverUrl])

  const normalizedSlug = useMemo(() => normalizeAlbumSlug(slugInput), [slugInput])

  useEffect(() => {
    onSlugChange?.(savedConfig?.slug ?? null)
  }, [onSlugChange, savedConfig?.slug])

  const origin = typeof window !== 'undefined' ? window.location.origin : ''
  const albumPath = normalizedSlug ? `/a/${normalizedSlug}` : '/a/nama-acara'
  const albumUrl = normalizedSlug && origin ? `${origin}/a/${normalizedSlug}` : ''
  const displayUrl = useMemo(() => {
    if (!normalizedSlug) return 'tautan-belum-diisi'
    const host = origin.replace(/^https?:\/\//i, '')
    return host ? `${host}/a/${normalizedSlug}` : `/a/${normalizedSlug}`
  }, [normalizedSlug, origin])

  const eventTitle = event.invitationConfig.coupleNames?.trim() || event.name
  const eventDateLabel =
    event.invitationConfig.eventDate?.trim() || (event.date ? formatDate(event.date) : null)

  const resolvedCoverUrl = useMemo(() => {
    if (localCoverUrl) return localCoverUrl
    if (!coverPath) return null
    const base = albumStorage.getPublicUrl(coverPath)
    if (!base) return null
    return coverVersion > 0 ? `${base}${base.includes('?') ? '&' : '?'}v=${coverVersion}` : base
  }, [localCoverUrl, coverPath, coverVersion])

  const parsedMaxPhotos = useMemo(() => {
    const parsed = Number.parseInt(maxPhotosInput, 10)
    return clampQuota(Number.isNaN(parsed) ? 20 : parsed)
  }, [maxPhotosInput])

  const draftRevealAtIso = useMemo(
    () => (revealMode === 'scheduled' ? localPartsToIso(revealDate, revealTime) : null),
    [revealMode, revealDate, revealTime],
  )

  const isDirty = useMemo(() => {
    if (!savedConfig) return true
    if (normalizedSlug !== savedConfig.slug) return true
    if ((coverPath ?? null) !== (savedConfig.coverPath ?? null)) return true
    if (revealMode !== savedConfig.revealMode) return true
    if (revealMode === 'scheduled' && !sameTimestamp(draftRevealAtIso, savedConfig.revealAt)) return true
    if (guestCanViewAll !== savedConfig.guestCanViewAll) return true
    if (parsedMaxPhotos !== savedConfig.maxPhotosPerGuest) return true
    if (defaultFilter !== savedConfig.defaultFilter) return true
    return false
  }, [
    savedConfig,
    normalizedSlug,
    coverPath,
    revealMode,
    draftRevealAtIso,
    guestCanViewAll,
    parsedMaxPhotos,
    defaultFilter,
  ])

  const hasUnsavedSlug = !savedConfig || normalizedSlug !== savedConfig.slug
  const activeFilterPreset = useMemo(() => getAlbumFilmPreset(defaultFilter), [defaultFilter])

  useEffect(() => {
    if (loading || activeTab !== 'settings') return
    const canvas = previewQrCanvasRef.current
    if (!canvas || !albumUrl) return
    drawQrToCanvas(canvas, albumUrl, {
      modulePx: 7,
      padModules: 2,
      dark: '#1F1D1B',
      light: '#FFFFFF',
    })
  }, [loading, activeTab, albumUrl])

  const handleModerationConfigUpdated = useCallback((nextConfig: AlbumConfig) => {
    if (nextConfig.eventId !== activeEventIdRef.current) return
    setSavedConfig(nextConfig)
    setSlugInput(nextConfig.slug)
    setRevealMode(nextConfig.revealMode)
    const parts = isoToLocalParts(nextConfig.revealAt)
    if (parts.date) setRevealDate(parts.date)
    if (parts.time) setRevealTime(parts.time)
  }, [])

  const markEdited = () => {
    setJustSaved(false)
    setSaveError(null)
  }

  const handleCopyUrl = async () => {
    if (!albumUrl) return
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(albumUrl)
      } else {
        const area = document.createElement('textarea')
        area.value = albumUrl
        area.style.position = 'fixed'
        area.style.opacity = '0'
        document.body.appendChild(area)
        area.select()
        document.execCommand('copy')
        area.remove()
      }
      setCopied(true)
      clearTimeout(copyTimerRef.current)
      copyTimerRef.current = setTimeout(() => setCopied(false), 2000)
      toast('Tautan album disalin')
    } catch {
      toast('Gagal menyalin tautan. Salin langsung dari kolom tautan.')
    }
  }

  const handleCoverFile = async (file: File | null) => {
    if (!file || !canManageEvent || coverBusy) return
    if (!file.type.startsWith('image/')) {
      setCoverError('Pilih berkas gambar (JPG, PNG, atau WebP).')
      return
    }
    if (file.size > MAX_COVER_INPUT_BYTES) {
      setCoverError('Ukuran gambar terlalu besar (maksimal 20 MB sebelum kompresi).')
      return
    }

    setCoverError(null)
    setCoverBusy(true)
    const previousPath = coverPath

    try {
      const processed = await processAlbumCover(file)
      const uploaded = await albumStorage.uploadCover({
        eventId: event.id,
        blob: processed.blob,
        ext: processed.ext,
        contentType: processed.contentType,
      })

      replaceLocalCoverUrl(URL.createObjectURL(processed.blob))
      setCoverPath(uploaded.coverPath)
      setCoverVersion((v) => v + 1)
      setCoverMeta(`${processed.width}×${processed.height} px · ${formatByteSize(processed.sizeBytes)}`)

      if (savedConfig) {
        const persisted = await upsertHostAlbumConfig({
          eventId: event.id,
          slug: savedConfig.slug,
          coverPath: uploaded.coverPath,
          revealMode: savedConfig.revealMode,
          revealAt: savedConfig.revealAt,
          maxPhotosPerGuest: savedConfig.maxPhotosPerGuest,
          defaultFilter: savedConfig.defaultFilter,
          guestCanViewAll: savedConfig.guestCanViewAll,
        })
        if (persisted.ok) {
          setSavedConfig(persisted.data)
          if (previousPath && previousPath !== uploaded.coverPath) {
            void albumStorage.deletePaths([previousPath]).catch(() => undefined)
          }
          toast('Foto sampul album diperbarui')
        } else {
          setCoverError(persisted.message)
        }
      } else {
        if (previousPath && previousPath !== uploaded.coverPath) {
          void albumStorage.deletePaths([previousPath]).catch(() => undefined)
        }
        toast('Foto sampul siap — simpan pengaturan untuk mengaktifkan album')
      }
    } catch (err) {
      setCoverError(err instanceof Error ? err.message : 'Gagal memproses foto sampul.')
    } finally {
      setCoverBusy(false)
      if (fileInputRef.current) fileInputRef.current.value = ''
    }
  }

  const handleRemoveCover = async () => {
    if (!canManageEvent || coverBusy || !coverPath) return
    const pathToDelete = coverPath
    setCoverBusy(true)
    setCoverError(null)

    try {
      if (savedConfig) {
        const persisted = await upsertHostAlbumConfig({
          eventId: event.id,
          slug: savedConfig.slug,
          coverPath: null,
          revealMode: savedConfig.revealMode,
          revealAt: savedConfig.revealAt,
          maxPhotosPerGuest: savedConfig.maxPhotosPerGuest,
          defaultFilter: savedConfig.defaultFilter,
          guestCanViewAll: savedConfig.guestCanViewAll,
        })
        if (!persisted.ok) {
          setCoverError(persisted.message)
          return
        }
        setSavedConfig(persisted.data)
      }
      await albumStorage.deletePaths([pathToDelete]).catch(() => undefined)
      replaceLocalCoverUrl(null)
      setCoverPath(null)
      setCoverMeta(null)
      toast('Foto sampul dihapus')
    } finally {
      setCoverBusy(false)
    }
  }

  const handleDropCover = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault()
    setCoverDragActive(false)
    if (!canManageEvent || coverBusy) return
    const dropped = e.dataTransfer.files?.[0] ?? null
    void handleCoverFile(dropped)
  }

  const handleSave = async () => {
    if (!canManageEvent || saving) return
    setSaveError(null)
    setSlugError(null)

    const cleanSlug = normalizeAlbumSlug(slugInput)
    if (!cleanSlug) {
      setSlugError('Tautan album wajib diisi dengan huruf atau angka.')
      return
    }
    setSlugInput(cleanSlug)

    const nextQuota = clampQuota(Number.parseInt(maxPhotosInput, 10))
    setMaxPhotosInput(String(nextQuota))

    if (revealMode === 'scheduled' && !draftRevealAtIso) {
      setSaveError('Tentukan tanggal dan jam buka galeri terlebih dahulu.')
      return
    }

    const targetEventId = event.id
    setSaving(true)
    const res = await upsertHostAlbumConfig({
      eventId: targetEventId,
      slug: cleanSlug,
      coverPath,
      revealMode,
      revealAt: revealMode === 'scheduled' ? draftRevealAtIso : null,
      maxPhotosPerGuest: nextQuota,
      defaultFilter,
      guestCanViewAll,
    })
    if (activeEventIdRef.current !== targetEventId) return
    setSaving(false)

    if (!res.ok) {
      setAdvancedOpen(true)
      if (res.code === 'SLUG_TAKEN') {
        setSlugError(res.message)
      } else {
        setSaveError(res.message)
      }
      toast(res.message)
      return
    }

    setSavedConfig(res.data)
    setSlugInput(res.data.slug)
    setCoverPath(res.data.coverPath)
    setRevealMode(res.data.revealMode)
    setGuestCanViewAll(res.data.guestCanViewAll)
    setDefaultFilter(res.data.defaultFilter)
    setMaxPhotosInput(String(res.data.maxPhotosPerGuest))
    setJustSaved(true)
    toast('Pengaturan Album Acara disimpan')
  }

  const handleDownloadQrPng = () => {
    if (!albumUrl || !normalizedSlug) return
    const qrCanvas = document.createElement('canvas')
    drawQrToCanvas(qrCanvas, albumUrl, {
      modulePx: 24,
      padModules: 4,
      dark: '#1F1D1B',
      light: '#FFFFFF',
    })
    triggerBlobDownload(qrCanvas, `qr-album-${normalizedSlug}.png`)
    toast('QR Album (PNG) diunduh')
  }

  if (loading) {
    return (
      <div
        className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1.25fr)_minmax(19rem,0.85fr)]"
        role="status"
        aria-label="Memuat konfigurasi Album Acara"
        aria-busy="true"
      >
        <div className="space-y-4">
          <div className="skeleton h-20 rounded-xl border border-line" />
          <div className="skeleton h-32 rounded-xl border border-line" />
          <div className="skeleton h-28 rounded-xl border border-line" />
          <div className="skeleton h-36 rounded-xl border border-line" />
        </div>
        <div className="skeleton h-[26rem] rounded-2xl border border-line" />
      </div>
    )
  }

  if (loadError) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-warn-text/30 bg-warn-bg px-4 py-3.5 text-warn-text">
        <div className="flex min-w-0 items-start gap-2.5">
          <AlertTriangle size={18} className="mt-0.5 shrink-0" aria-hidden />
          <div className="min-w-0">
            <p className="text-sm font-bold">Gagal memuat pengaturan Album Acara</p>
            <p className="text-xs font-medium">{loadError}</p>
          </div>
        </div>
        <button
          type="button"
          className="btn-soft !min-h-[40px] !bg-surface !px-3.5 text-xs font-bold"
          onClick={() => setReloadNonce((n) => n + 1)}
        >
          <RefreshCw size={14} aria-hidden /> Muat Ulang
        </button>
      </div>
    )
  }

  return (
    <>
      {/* Pemilih tab: Pengaturan & QR / Moderasi Galeri */}
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <div
          role="tablist"
          aria-label="Kelola Album Acara"
          className="inline-flex max-w-full flex-wrap items-center gap-1 rounded-xl border border-line bg-subtle/75 p-1"
        >
          <button
            type="button"
            role="tab"
            id="album-host-tab-settings"
            aria-selected={activeTab === 'settings'}
            aria-controls="album-host-panel-settings"
            onClick={() => setActiveTab('settings')}
            className={`inline-flex min-h-[40px] items-center gap-2 rounded-lg px-3.5 text-sm font-bold transition-[transform,background-color,color] duration-150 active:scale-[0.97] ${
              activeTab === 'settings'
                ? 'bg-surface text-ink shadow-soft'
                : 'text-mute hover:text-ink'
            }`}
          >
            <SlidersHorizontal size={15} className={activeTab === 'settings' ? 'text-primary-text' : ''} aria-hidden />
            Pengaturan &amp; QR
          </button>

          <button
            type="button"
            role="tab"
            id="album-host-tab-moderation"
            aria-selected={activeTab === 'moderation'}
            aria-controls="album-host-panel-moderation"
            onClick={() => setActiveTab('moderation')}
            className={`inline-flex min-h-[40px] items-center gap-2 rounded-lg px-3.5 text-sm font-bold transition-[transform,background-color,color] duration-150 active:scale-[0.97] ${
              activeTab === 'moderation'
                ? 'bg-surface text-ink shadow-soft'
                : 'text-mute hover:text-ink'
            }`}
          >
            <Images size={15} className={activeTab === 'moderation' ? 'text-primary-text' : ''} aria-hidden />
            <span>Moderasi Galeri</span>
            {photoCounts !== null && (
              <span
                className={`inline-flex min-w-[22px] items-center justify-center rounded-full px-1.5 py-0.5 text-[11px] font-bold tabular-nums leading-none ${
                  activeTab === 'moderation'
                    ? 'bg-primary-bg text-primary-text'
                    : 'bg-surface/90 text-mute ring-1 ring-line/80'
                }`}
              >
                {photoCounts.total}
              </span>
            )}
          </button>
        </div>
      </div>

      {activeTab === 'moderation' ? (
        <div
          id="album-host-panel-moderation"
          role="tabpanel"
          aria-labelledby="album-host-tab-moderation"
        >
          <AlbumHostModeration
            eventId={event.id}
            eventName={eventTitle}
            config={savedConfig}
            canManageEvent={canManageEvent}
            initialCounts={photoCounts}
            onCountsChange={setPhotoCounts}
            onConfigUpdated={handleModerationConfigUpdated}
            onOpenSettingsTab={() => setActiveTab('settings')}
          />
        </div>
      ) : (
        <div
          id="album-host-panel-settings"
          role="tabpanel"
          aria-labelledby="album-host-tab-settings"
          className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(0,1.25fr)_minmax(19rem,0.85fr)]"
        >
        {/* ======================== KIRI: RINGKAS & PENGATURAN LANJUTAN ======================== */}
        <form
          className="min-w-0 space-y-5"
          onSubmit={(e) => {
            e.preventDefault()
            void handleSave()
          }}
        >
          {/* 1. Tautan Album Siap Pakai (langsung salin/buka tanpa konfigurasi manual) */}
          <div className="rounded-2xl border border-line bg-canvas p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-bold uppercase tracking-[0.14em] text-mute">
                Tautan Album Tamu
              </span>
              {savedConfig && !hasUnsavedSlug && (
                <span className="inline-flex items-center gap-1 rounded-full bg-primary-bg px-2.5 py-0.5 text-[11px] font-bold text-primary-text">
                  <Check size={12} aria-hidden /> Aktif otomatis
                </span>
              )}
            </div>

            <p
              className="mt-1.5 truncate font-mono text-sm font-semibold text-ink"
              title={albumUrl || albumPath}
            >
              {origin ? `${origin}${albumPath}` : albumPath}
            </p>

            <div className="mt-3 flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={!albumUrl || hasUnsavedSlug}
                onClick={() => void handleCopyUrl()}
                className="btn-soft !min-h-[40px] !rounded-xl !px-3 text-xs font-bold"
              >
                {copied ? <Check size={14} className="text-primary-text" aria-hidden /> : <Copy size={14} aria-hidden />}
                {copied ? 'Tersalin' : 'Salin Tautan'}
              </button>
              {savedConfig && normalizedSlug && !hasUnsavedSlug ? (
                <>
                  <a
                    href={albumPath}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="btn-soft !min-h-[40px] !rounded-xl !px-3 text-xs font-bold"
                  >
                    Buka Pratinjau
                    <ExternalLink size={13} className="text-mute" aria-hidden />
                  </a>
                  <a
                    href={`/a/${savedConfig.slug}/layar`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="btn-tint !min-h-[40px] !rounded-xl !px-3 text-xs font-bold"
                  >
                    <Monitor size={14} aria-hidden />
                    Buka Layar Proyektor
                    <ExternalLink size={13} aria-hidden />
                  </a>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    disabled
                    className="btn-soft !min-h-[40px] !rounded-xl !px-3 text-xs font-bold"
                  >
                    Buka Pratinjau
                  </button>
                  <button
                    type="button"
                    disabled
                    className="btn-soft !min-h-[40px] !rounded-xl !px-3 text-xs font-bold"
                  >
                    <Monitor size={14} aria-hidden />
                    Buka Layar Proyektor
                  </button>
                </>
              )}
            </div>
          </div>

          {/* 2. Foto Sampul */}
          <div>
            <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
              <span className="text-sm font-semibold text-ink">
                Foto Sampul <span className="font-normal text-mute">(opsional)</span>
              </span>
              {coverMeta && <span className="text-xs font-medium text-mute tabular-nums">{coverMeta}</span>}
            </div>

            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              className="sr-only"
              disabled={!canManageEvent || coverBusy}
              onChange={(e) => void handleCoverFile(e.target.files?.[0] ?? null)}
            />

            {resolvedCoverUrl ? (
              <div className="overflow-hidden rounded-2xl border border-line bg-subtle/40">
                <div className="relative aspect-[16/9] w-full overflow-hidden bg-subtle">
                  <img
                    src={resolvedCoverUrl}
                    alt="Foto sampul Album Acara"
                    className="h-full w-full object-cover"
                  />
                  {coverBusy && (
                    <div className="absolute inset-0 flex items-center justify-center bg-canvas/75 text-sm font-semibold text-ink">
                      Memproses foto sampul…
                    </div>
                  )}
                </div>
                {canManageEvent && (
                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line bg-surface px-3.5 py-2.5">
                    <span className="text-xs text-mute">Tampil di halaman pembuka album tamu.</span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={coverBusy}
                        onClick={() => fileInputRef.current?.click()}
                        className="btn-soft !min-h-[38px] !rounded-lg !px-3 text-xs font-bold"
                      >
                        <Upload size={14} aria-hidden /> Ganti
                      </button>
                      <button
                        type="button"
                        disabled={coverBusy}
                        onClick={() => void handleRemoveCover()}
                        className="btn-danger !min-h-[38px] !rounded-lg !px-3 text-xs font-bold"
                      >
                        <Trash2 size={14} aria-hidden /> Hapus
                      </button>
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <div
                onDragOver={(e) => {
                  e.preventDefault()
                  if (canManageEvent && !coverBusy) setCoverDragActive(true)
                }}
                onDragLeave={() => setCoverDragActive(false)}
                onDrop={handleDropCover}
                className={`rounded-2xl border border-dashed p-5 text-center transition-[border-color,background-color] duration-150 ${
                  coverDragActive
                    ? 'border-primary-solid bg-primary-bg/45'
                    : 'border-line bg-subtle/35 hover:border-[var(--border-hover)]'
                }`}
              >
                <span className="mx-auto flex h-11 w-11 items-center justify-center rounded-xl bg-surface text-primary-text ring-1 ring-line">
                  <ImagePlus size={20} aria-hidden />
                </span>
                <p className="mt-2.5 text-sm font-semibold text-ink">
                  {coverBusy ? 'Memproses & mengunggah foto sampul…' : 'Seret foto ke sini atau pilih dari perangkat'}
                </p>
                <p className="mt-0.5 text-xs text-mute">
                  Format JPG, PNG, atau WebP · otomatis dikompresi agar cepat dibuka di ponsel tamu.
                </p>
                {canManageEvent && (
                  <button
                    type="button"
                    disabled={coverBusy}
                    onClick={() => fileInputRef.current?.click()}
                    className="btn-soft mt-3 !min-h-[40px] !px-4 text-xs font-bold"
                  >
                    <Upload size={14} aria-hidden /> Pilih Foto Sampul
                  </button>
                )}
              </div>
            )}

            {coverError && (
              <p role="alert" className="mt-2 text-xs font-semibold text-absent-text">
                {coverError}
              </p>
            )}
          </div>

          {/* 3. Pengaturan Lanjutan Album (slug kustom, jadwal reveal, kuota, filter film) */}
          <div className="overflow-hidden rounded-2xl border border-line bg-surface">
            <button
              type="button"
              aria-expanded={advancedOpen}
              aria-controls="album-advanced-settings"
              onClick={() => setAdvancedOpen((v) => !v)}
              className="flex min-h-[56px] w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors duration-150 hover:bg-subtle/45"
            >
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-bold text-ink">Pengaturan Lanjutan</span>
                  {isDirty && (
                    <span className="rounded-full bg-warn-bg px-2 py-0.5 text-[11px] font-bold text-warn-text">
                      Belum disimpan
                    </span>
                  )}
                </div>
                <p className="mt-0.5 truncate text-xs text-mute">
                  {revealMode === 'live' ? 'Langsung tampil' : 'Jadwal reveal'} · {parsedMaxPhotos} foto/tamu ·{' '}
                  {activeFilterPreset.label}
                </p>
              </div>
              <ChevronDown
                size={18}
                aria-hidden
                className={`shrink-0 text-mute transition-transform duration-150 ${advancedOpen ? 'rotate-180 text-primary-text' : ''}`}
              />
            </button>

            {advancedOpen && (
              <div id="album-advanced-settings" className="space-y-6 border-t border-line px-4 py-5">
                {/* 3a. Ubah Slug Tautan */}
                <div>
                  <label className="label" htmlFor="album-slug">
                    Ubah Tautan Album (Slug)
                  </label>
                  <div
                    className={`flex min-h-[52px] items-center overflow-hidden rounded-xl border bg-surface transition-[border-color] duration-150 ${
                      slugError
                        ? 'border-absent-solid'
                        : 'border-line hover:border-[var(--border-hover)] focus-within:border-primary-solid'
                    }`}
                  >
                    <span className="flex min-h-[50px] shrink-0 select-none items-center border-r border-line bg-subtle/75 px-3.5 text-sm font-semibold text-mute">
                      /a/
                    </span>
                    <input
                      id="album-slug"
                      name="album-slug"
                      autoComplete="off"
                      spellCheck={false}
                      value={slugInput}
                      disabled={!canManageEvent}
                      placeholder="shefa-adel"
                      onChange={(e) => {
                        setSlugInput(sanitizeSlugWhileTyping(e.target.value))
                        setSlugError(null)
                        markEdited()
                      }}
                      onBlur={() => setSlugInput((prev) => normalizeAlbumSlug(prev))}
                      className="min-h-[50px] min-w-0 flex-1 bg-transparent px-3.5 text-base font-medium text-ink placeholder:text-mute/70 disabled:opacity-55"
                    />
                  </div>
                  {slugError && (
                    <p role="alert" className="mt-1.5 text-xs font-semibold text-absent-text">
                      {slugError}
                    </p>
                  )}
                </div>

                {/* 3b. Waktu Reveal */}
                <div className="border-t border-line/80 pt-5">
                  <span className="label">Waktu Reveal Galeri</span>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2" role="radiogroup" aria-label="Waktu reveal galeri">
                    {(
                      [
                        {
                          id: 'live' as const,
                          title: 'Langsung tampil',
                          hint: 'Foto langsung muncul di galeri bersama begitu diunggah.',
                        },
                        {
                          id: 'scheduled' as const,
                          title: 'Jadwal reveal',
                          hint: 'Galeri dibuka serentak pada tanggal & jam pilihan Anda.',
                        },
                      ] as const
                    ).map((opt) => {
                      const selected = revealMode === opt.id
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          role="radio"
                          aria-checked={selected}
                          disabled={!canManageEvent}
                          onClick={() => {
                            setRevealMode(opt.id)
                            if (opt.id === 'scheduled' && !revealDate) {
                              setRevealDate(defaultScheduledDate(event.date))
                              setRevealTime('21:00')
                            }
                            markEdited()
                          }}
                          className={`flex flex-col items-start gap-1 rounded-xl border p-3.5 text-left transition-[transform,border-color,background-color] duration-150 active:scale-[0.97] disabled:opacity-55 ${
                            selected
                              ? 'border-primary-solid bg-primary-bg/55 text-ink'
                              : 'border-line bg-surface text-ink hover:bg-subtle/60'
                          }`}
                        >
                          <span className="flex w-full items-center justify-between gap-2 text-sm font-bold">
                            <span>{opt.title}</span>
                            <span
                              aria-hidden
                              className={`flex h-5 w-5 items-center justify-center rounded-full border ${
                                selected
                                  ? 'border-primary-solid bg-primary-solid text-white'
                                  : 'border-line bg-surface'
                              }`}
                            >
                              {selected && <Check size={12} />}
                            </span>
                          </span>
                          <span className="text-xs leading-snug text-mute">{opt.hint}</span>
                        </button>
                      )
                    })}
                  </div>

                  {revealMode === 'scheduled' && (
                    <div className="mt-3 rounded-xl border border-line bg-subtle/45 p-3.5">
                      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                        <div>
                          <label className="mb-1 block text-xs font-semibold text-ink" htmlFor="album-reveal-date">
                            Tanggal Reveal
                          </label>
                          <input
                            id="album-reveal-date"
                            type="date"
                            value={revealDate}
                            disabled={!canManageEvent}
                            onChange={(e) => {
                              setRevealDate(e.target.value)
                              markEdited()
                            }}
                            className="field !min-h-[46px] text-sm tabular-nums"
                          />
                        </div>
                        <div>
                          <label className="mb-1 block text-xs font-semibold text-ink" htmlFor="album-reveal-time">
                            Jam Reveal
                          </label>
                          <input
                            id="album-reveal-time"
                            type="time"
                            value={revealTime}
                            disabled={!canManageEvent}
                            onChange={(e) => {
                              setRevealTime(e.target.value)
                              markEdited()
                            }}
                            className="field !min-h-[46px] text-sm tabular-nums"
                          />
                        </div>
                      </div>
                      <p className="mt-2.5 flex items-center gap-1.5 text-xs font-medium text-mute">
                        <CalendarClock size={14} className="shrink-0 text-primary-text" aria-hidden />
                        <span>
                          {draftRevealAtIso
                            ? `${formatRevealSummary(draftRevealAtIso)} · ${formatRevealCountdown(draftRevealAtIso)}`
                            : 'Pilih tanggal dan jam agar galeri terbuka otomatis.'}
                        </span>
                      </p>
                    </div>
                  )}

                  {/* Toggle akses galeri penuh */}
                  <div className="mt-3 flex items-center justify-between gap-3 rounded-xl border border-line bg-surface px-3.5 py-3">
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-ink">
                        Tamu dapat melihat seluruh galeri setelah reveal
                      </p>
                      <p className="mt-0.5 text-xs text-mute">
                        Jika nonaktif, tamu hanya dapat melihat foto yang mereka unggah sendiri.
                      </p>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={guestCanViewAll}
                      aria-label="Tamu dapat melihat seluruh galeri setelah reveal"
                      disabled={!canManageEvent}
                      onClick={() => {
                        setGuestCanViewAll((v) => !v)
                        markEdited()
                      }}
                      className={`relative inline-flex h-8 w-14 shrink-0 items-center rounded-full p-1 transition-[transform,background-color] duration-150 active:scale-[0.97] disabled:opacity-50 ${
                        guestCanViewAll ? 'bg-primary-solid' : 'bg-line'
                      }`}
                    >
                      <span
                        className={`h-6 w-6 rounded-full bg-surface shadow-soft transition-transform duration-150 ${
                          guestCanViewAll ? 'translate-x-6' : 'translate-x-0'
                        }`}
                      />
                    </button>
                  </div>
                </div>

                {/* 3c. Batas Foto per Tamu */}
                <div className="border-t border-line/80 pt-5">
                  <label className="label" htmlFor="album-max-photos">
                    Batas Foto per Tamu
                  </label>
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="flex flex-wrap gap-1.5" role="group" aria-label="Pilihan cepat batas foto per tamu">
                      {QUOTA_PRESETS.map((preset) => {
                        const active = parsedMaxPhotos === preset && maxPhotosInput.trim() !== ''
                        return (
                          <button
                            key={preset}
                            type="button"
                            aria-pressed={active}
                            disabled={!canManageEvent}
                            onClick={() => {
                              setMaxPhotosInput(String(preset))
                              markEdited()
                            }}
                            className={`min-h-[44px] min-w-[52px] rounded-xl border px-3.5 text-sm font-bold tabular-nums transition-[transform,border-color,background-color,color] duration-150 active:scale-[0.97] disabled:opacity-50 ${
                              active
                                ? 'border-primary-solid bg-primary-solid text-white'
                                : 'border-line bg-surface text-ink hover:bg-subtle'
                            }`}
                          >
                            {preset}
                          </button>
                        )
                      })}
                    </div>

                    <div className="flex items-center gap-2">
                      <input
                        id="album-max-photos"
                        inputMode="numeric"
                        autoComplete="off"
                        value={maxPhotosInput}
                        disabled={!canManageEvent}
                        onChange={(e) => {
                          const digits = e.target.value.replace(/\D/g, '').slice(0, 3)
                          setMaxPhotosInput(digits)
                          markEdited()
                        }}
                        onBlur={() => {
                          const parsed = Number.parseInt(maxPhotosInput, 10)
                          setMaxPhotosInput(String(clampQuota(Number.isNaN(parsed) ? 20 : parsed)))
                        }}
                        className="field !min-h-[44px] !w-[86px] !px-3 text-center text-sm font-bold tabular-nums"
                      />
                      <span className="text-xs font-semibold text-mute">foto / tamu (1–200)</span>
                    </div>
                  </div>
                </div>

                {/* 3d. Filter Film Bawaan */}
                <div className="border-t border-line/80 pt-5">
                  <span className="label">Filter Film Bawaan</span>
                  <p className="mb-3 text-xs text-mute">
                    Dipilih otomatis saat tamu membuka kamera; tamu tetap bisa menggantinya sebelum memotret.
                  </p>
                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2" role="radiogroup" aria-label="Filter film bawaan">
                    {ALBUM_FILM_PRESETS.map((preset) => {
                      const selected = defaultFilter === preset.id
                      const dots = FILTER_PALETTE_DOTS[preset.id]
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          role="radio"
                          aria-checked={selected}
                          disabled={!canManageEvent}
                          onClick={() => {
                            setDefaultFilter(preset.id)
                            markEdited()
                          }}
                          className={`flex flex-col overflow-hidden rounded-xl border text-left transition-[transform,border-color,background-color] duration-150 active:scale-[0.97] disabled:opacity-55 ${
                            selected
                              ? 'border-primary-solid bg-primary-bg/45'
                              : 'border-line bg-surface hover:bg-subtle/45'
                          }`}
                        >
                          <div className="relative h-[68px] w-full overflow-hidden border-b border-line/70 bg-subtle">
                            {resolvedCoverUrl ? (
                              <img
                                src={resolvedCoverUrl}
                                alt=""
                                aria-hidden
                                className="h-full w-full object-cover"
                                style={{ filter: preset.cssFilter === 'none' ? undefined : preset.cssFilter }}
                              />
                            ) : (
                              <FilmSwatchArtwork presetId={preset.id} cssFilter={preset.cssFilter} />
                            )}
                            <div className="absolute bottom-2 left-2.5 flex items-center gap-1 rounded-full bg-surface/90 px-1.5 py-1 ring-1 ring-line/80">
                              {dots.map((hex) => (
                                <span
                                  key={hex}
                                  className="h-2.5 w-2.5 rounded-full border border-black/10"
                                  style={{ backgroundColor: hex }}
                                  aria-hidden
                                />
                              ))}
                            </div>
                            {selected && (
                              <span className="absolute right-2 top-2 flex h-5 w-5 items-center justify-center rounded-full bg-primary-solid text-white">
                                <Check size={12} aria-hidden />
                              </span>
                            )}
                          </div>
                          <div className="p-3">
                            <p className="text-sm font-bold text-ink">{preset.label}</p>
                            <p className="mt-0.5 text-xs leading-snug text-mute">{preset.description}</p>
                          </div>
                        </button>
                      )
                    })}
                  </div>
                </div>

                {/* 3e. Simpan Pengaturan */}
                {saveError && (
                  <p role="alert" className="rounded-xl bg-warn-bg px-3.5 py-2.5 text-sm font-semibold text-warn-text">
                    {saveError}
                  </p>
                )}

                {canManageEvent && (
                  <div className="flex flex-wrap items-center gap-3 border-t border-line/80 pt-4">
                    <button
                      type="submit"
                      className="btn-primary"
                      disabled={saving || !isDirty || !normalizedSlug}
                    >
                      <Check size={19} aria-hidden />
                      {saving ? 'Menyimpan…' : 'Simpan Pengaturan'}
                    </button>

                    {!savedConfig ? (
                      <span className="rounded-full bg-warn-bg px-3 py-1 text-xs font-bold text-warn-text">
                        Belum disimpan · tautan belum aktif
                      </span>
                    ) : isDirty ? (
                      <span className="rounded-full bg-warn-bg px-3 py-1 text-xs font-bold text-warn-text">
                        Perubahan belum disimpan
                      </span>
                    ) : justSaved ? (
                      <span className="inline-flex items-center gap-1 rounded-full bg-primary-bg px-3 py-1 text-xs font-bold text-primary-text">
                        <Check size={14} aria-hidden /> Tersimpan
                      </span>
                    ) : null}
                  </div>
                )}
              </div>
            )}
          </div>
        </form>

        {/* ================== KANAN: PRATINJAU LANGSUNG & QR MEJA ================== */}
        <aside className="min-w-0 space-y-3.5 lg:sticky lg:top-0">
          <div className="rounded-2xl border border-line bg-subtle/55 p-4">
            <div className="mb-3 flex items-center justify-between gap-2">
              <p className="text-xs font-bold text-ink">Pratinjau Kartu Meja QR</p>
              <span className="inline-flex items-center gap-1 rounded-full bg-surface px-2.5 py-0.5 text-[11px] font-semibold text-mute ring-1 ring-line">
                <Camera size={12} className="text-primary-text" aria-hidden /> {activeFilterPreset.label}
              </span>
            </div>

            {/* Standee stationery mini (selalu bertema kertas cetak agar akurat sebagai pratinjau cetak) */}
            <div className="mx-auto max-w-[21rem] rounded-2xl border border-[#CFC3B6] bg-[#FCF9F5] p-2 text-[#1F1D1B]">
              <div className="overflow-hidden rounded-xl border border-[#E6DDD3] bg-white text-center">
                {resolvedCoverUrl && (
                  <div className="aspect-[16/9] w-full overflow-hidden border-b border-[#E6DDD3] bg-[#F4EDE8]">
                    <img
                      src={resolvedCoverUrl}
                      alt=""
                      aria-hidden
                      className="h-full w-full object-cover"
                    />
                  </div>
                )}

                <div className="px-4 py-4">
                  <div className="flex items-center justify-center gap-2">
                    <span className="h-px w-5 bg-[#CFC3B6]" aria-hidden />
                    <span className="text-[11px] font-semibold text-[#23533E]">Album Acara</span>
                    <span className="h-px w-5 bg-[#CFC3B6]" aria-hidden />
                  </div>

                  <h3 className="mt-1.5 font-display text-xl font-semibold leading-snug text-[#1F1D1B] [overflow-wrap:anywhere]">
                    {eventTitle}
                  </h3>
                  {eventDateLabel && <p className="mt-0.5 text-xs text-[#5B544F]">{eventDateLabel}</p>}

                  <div className="mt-3.5 flex flex-col items-center">
                    <div className="rounded-xl border border-[#DBD1C6] bg-white p-2.5">
                      {albumUrl ? (
                        <canvas
                          ref={previewQrCanvasRef}
                          aria-label="Kode QR Album Acara"
                          className="block h-[156px] w-[156px] [image-rendering:pixelated]"
                        />
                      ) : (
                        <div className="flex h-[156px] w-[156px] items-center justify-center rounded-lg bg-[#F4EDE8] text-xs font-semibold text-[#5B544F]">
                          Isi tautan album
                        </div>
                      )}
                    </div>
                    <p className="mt-2 max-w-full text-xs font-semibold text-[#1F1D1B] [overflow-wrap:anywhere]">
                      {displayUrl}
                    </p>
                  </div>

                  <p className="mt-3.5 border-t border-[#E6DDD3] pt-2.5 text-[11px] font-semibold leading-relaxed text-[#5B544F]">
                    {ALBUM_GUEST_GUIDE_TEXT}
                  </p>
                </div>
              </div>
            </div>

            {/* Ringkasan konfigurasi aktif */}
            <dl className="mt-3 grid grid-cols-2 gap-2 text-xs">
              <div className="rounded-xl border border-line bg-surface px-3 py-2">
                <dt className="text-[11px] text-mute">Waktu Reveal</dt>
                <dd className="mt-0.5 truncate font-bold text-ink">
                  {revealMode === 'live'
                    ? 'Langsung tampil'
                    : draftRevealAtIso
                      ? formatRevealSummary(draftRevealAtIso)
                      : 'Belum diatur'}
                </dd>
              </div>
              <div className="rounded-xl border border-line bg-surface px-3 py-2">
                <dt className="text-[11px] text-mute">Kuota Tamu</dt>
                <dd className="mt-0.5 font-bold tabular-nums text-ink">
                  Maks. {parsedMaxPhotos} foto
                </dd>
              </div>
            </dl>
          </div>

          {hasUnsavedSlug && (
            <p className="rounded-xl bg-warn-bg px-3.5 py-2 text-xs font-semibold text-warn-text">
              Simpan pengaturan dulu agar tautan &amp; QR aktif.
            </p>
          )}

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">
            <button
              type="button"
              disabled={!albumUrl || hasUnsavedSlug}
              onClick={handleDownloadQrPng}
              className="btn-soft !min-h-[46px] !px-3.5 text-sm font-bold"
            >
              <Download size={17} aria-hidden /> Unduh QR (PNG)
            </button>
            <button
              type="button"
              disabled={!albumUrl || hasUnsavedSlug}
              onClick={() => setPrintOpen(true)}
              className="btn-tint !min-h-[46px] !px-3.5 text-sm font-bold"
            >
              <Printer size={17} aria-hidden /> Cetak Kartu Meja
            </button>
          </div>
        </aside>
        </div>
      )}

      <AlbumTableTentPrint
        open={printOpen}
        onClose={() => setPrintOpen(false)}
        eventTitle={eventTitle}
        eventDateLabel={eventDateLabel}
        albumUrl={albumUrl}
        displayUrl={displayUrl}
        hasUnsavedSlug={hasUnsavedSlug}
      />
    </>
  )
}
