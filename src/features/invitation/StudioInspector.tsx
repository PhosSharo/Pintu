/**
 * Panel Inspektor Properti Kontekstual untuk NERO Invitation Studio.
 * Mengedit konten tiap bagian (Sampul, Kutipan, Mempelai, Hitung Mundur, Jadwal,
 * Video dengan aturan mode paket, Kisah Cinta, Galeri dengan meter kuota `X / Y foto`,
 * Kartu QR, Album Acara, Amplop Digital / QRIS, Ucapan & Doa, Musik, dan Aset 2.5D).
 */
import { useEffect, useRef, useState } from 'react'
import {
  AtSign,
  CalendarClock,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock3,
  Film,
  Gift,
  Heart,
  ImagePlus,
  Images,
  Link2,
  Loader2,
  Lock,
  MapPin,
  MessageSquareHeart,
  Music,
  Play,
  Plus,
  QrCode,
  Quote,
  RotateCcw,
  Sparkles,
  Square,
  Trash2,
  Upload,
  Users,
  X,
} from 'lucide-react'
import { formatDate } from '../../lib/format'
import { uploadStudioMedia, uploadWaOgThumbnail, type MediaPurpose } from '../../lib/mediaStorage'
import {
  applyEventDateToTargetIso,
  DEFAULT_PRELOADER_LABEL,
  isEmbedPageVideoLink,
  normalizeEventDateIso,
  parseVideoEmbedUrl,
  PRELOADER_STYLE_OPTIONS,
  resolvePreloaderConfig,
  sanitizeAssetUrl,
  sanitizeHeroVideoUrl,
  SECTION_LABELS,
  type InvitationEntitlements,
  type InvitationPreloaderStyle,
  type InvitationStudioConfig,
  type StudioEditableTarget,
} from './schema'
import {
  countInvitationAssets,
  type EventEntitlements,
} from '../../lib/entitlements'
import { MusicEqualizerBars } from './widgets'

function makeItemId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
}

interface MediaUploadButtonProps {
  eventId: string
  purpose: MediaPurpose
  accept: string
  label: string
  disabled?: boolean
  currentGalleryCount?: number
  /** Batas ukuran khusus (mis. 12 MB untuk Video Latar sampul). */
  maxBytesOverride?: number
  onUploaded: (url: string, file?: File) => void
  onError: (msg: string) => void
}

function MediaUploadButton({
  eventId,
  purpose,
  accept,
  label,
  disabled,
  currentGalleryCount,
  maxBytesOverride,
  onUploaded,
  onError,
}: MediaUploadButtonProps) {
  const inputRef = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState(0)

  const handleFile = async (file?: File) => {
    if (!file || busy) return
    setBusy(true)
    setProgress(5)
    try {
      const res = await uploadStudioMedia({
        eventId,
        purpose,
        file,
        maxBytesOverride,
        currentGalleryCount,
        onProgress: setProgress,
      })
      onUploaded(res.publicUrl, file)
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Gagal mengunggah media.')
    } finally {
      setBusy(false)
      setProgress(0)
      if (inputRef.current) inputRef.current.value = ''
    }
  }

  return (
    <div className="inline-flex items-center gap-2">
      <input
        ref={inputRef}
        type="file"
        accept={accept}
        className="sr-only"
        disabled={disabled || busy}
        onChange={(e) => void handleFile(e.target.files?.[0])}
      />
      <button
        type="button"
        disabled={disabled || busy}
        onClick={() => inputRef.current?.click()}
        className="btn-soft !min-h-[40px] !px-3.5 text-xs font-bold"
      >
        {busy ? (
          <Loader2 size={14} className="animate-spin" aria-hidden />
        ) : (
          <Upload size={14} aria-hidden />
        )}
        <span>{busy ? `Mengunggah ${progress}%` : label}</span>
      </button>
    </div>
  )
}

function StudioOgThumbnailRow({
  eventId,
  url,
  sizeBytes,
  disabled,
  onUploaded,
  onClear,
  onError,
}: {
  eventId: string
  url: string
  sizeBytes?: number
  disabled?: boolean
  onUploaded: (publicUrl: string, bytes: number) => void
  onClear: () => void
  onError: (msg: string) => void
}) {
  const inputRef = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState(0)

  const handleFile = async (file?: File) => {
    if (!file || busy) return
    setBusy(true)
    setProgress(5)
    try {
      const res = await uploadWaOgThumbnail({
        eventId,
        file,
        onProgress: setProgress,
      })
      onUploaded(res.publicUrl, res.sizeBytes)
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Gagal mengunggah thumbnail OG WhatsApp.')
    } finally {
      setBusy(false)
      setProgress(0)
      if (inputRef.current) inputRef.current.value = ''
    }
  }

  const hasCustom = Boolean(url.trim())
  const kbLabel =
    hasCustom && typeof sizeBytes === 'number' && sizeBytes > 0
      ? ` · ${Math.max(1, Math.round(sizeBytes / 1024))} KB`
      : ''

  return (
    <div className="space-y-2 border-t border-line pt-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="text-xs font-bold text-ink">Thumbnail Link WhatsApp (OG)</p>
          <p className="text-[10.5px] text-mute">
            Otomatis JPEG maks 1200×630 (&le; 250 KB){kbLabel}
          </p>
        </div>
        <div className="flex items-center gap-1.5">
          {hasCustom && (
            <button
              type="button"
              disabled={disabled || busy}
              onClick={onClear}
              className="btn-soft !min-h-[34px] !px-2.5 text-xs text-absent-text"
            >
              <Trash2 size={13} aria-hidden /> Reset
            </button>
          )}
          <input
            ref={inputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            className="sr-only"
            disabled={disabled || busy}
            onChange={(e) => void handleFile(e.target.files?.[0])}
          />
          <button
            type="button"
            disabled={disabled || busy}
            onClick={() => inputRef.current?.click()}
            className="btn-soft !min-h-[34px] !px-3 text-xs font-bold"
          >
            {busy ? (
              <Loader2 size={13} className="animate-spin" aria-hidden />
            ) : (
              <Upload size={13} aria-hidden />
            )}
            <span>{busy ? `${progress}%` : hasCustom ? 'Ganti OG' : 'Unggah OG'}</span>
          </button>
        </div>
      </div>
      {hasCustom && (
        <img
          src={url}
          alt="Pratinjau thumbnail OG WhatsApp"
          className="max-h-28 w-full rounded-xl border border-line object-cover"
        />
      )}
    </div>
  )
}

export interface StudioMusicPanelProps {
  eventId: string
  music: InvitationStudioConfig['music']
  disabled?: boolean
  assetLimitReached?: boolean
  maxAssets?: number | null
  onChange: (updater: (prev: InvitationStudioConfig) => InvitationStudioConfig) => void
  onNotify: (msg: string) => void
}

/**
 * Panel Musik Latar Terpadu:
 * 1. Unggah file audio MP3 / M4A / OGG (maks 15 MB via Cloudflare R2)
 * 2. Tempel tautan audio langsung (`.mp3` / `.ogg` / `.m4a`) + tombol 1-ketuk `Uji Putar`
 * 3. Judul Lagu (opsional) + saklar Aktifkan & Putar otomatis saat Buka Undangan
 */
export function StudioMusicPanel({
  eventId,
  music,
  disabled = false,
  assetLimitReached = false,
  maxAssets = null,
  onChange,
  onNotify,
}: StudioMusicPanelProps) {
  const previewAudioRef = useRef<HTMLAudioElement | null>(null)
  const [previewState, setPreviewState] = useState<'idle' | 'loading' | 'playing' | 'error'>('idle')
  const [previewError, setPreviewError] = useState<string | null>(null)

  const safeUrl = sanitizeAssetUrl(music.audioUrl)

  const stopPreview = () => {
    const audio = previewAudioRef.current
    if (audio) {
      audio.pause()
      audio.src = ''
      previewAudioRef.current = null
    }
    setPreviewState('idle')
  }

  useEffect(() => {
    return () => {
      const audio = previewAudioRef.current
      if (audio) {
        audio.pause()
        audio.src = ''
        previewAudioRef.current = null
      }
    }
  }, [])

  // Hentikan pratinjau audio bila tautan berubah
  useEffect(() => {
    stopPreview()
    setPreviewError(null)
  }, [music.audioUrl])

  const handleTogglePreview = () => {
    if (previewState === 'playing' || previewState === 'loading') {
      stopPreview()
      return
    }
    if (!safeUrl) {
      setPreviewError('Masukkan tautan audio https:// (.mp3 / .ogg / .m4a) atau unggah file MP3 terlebih dahulu.')
      return
    }
    setPreviewError(null)
    setPreviewState('loading')
    const audio = new Audio(safeUrl)
    audio.preload = 'auto'
    const onPlaying = () => setPreviewState('playing')
    const onEnded = () => setPreviewState('idle')
    const onError = () => {
      setPreviewState('error')
      setPreviewError(
        'Audio gagal diputar. Pastikan tautan mengarah langsung ke berkas .mp3, .ogg, atau .m4a yang dapat diakses publik.',
      )
      if (previewAudioRef.current === audio) previewAudioRef.current = null
    }
    audio.addEventListener('playing', onPlaying)
    audio.addEventListener('ended', onEnded)
    audio.addEventListener('error', onError)
    previewAudioRef.current = audio

    void audio.play().catch(() => {
      setPreviewState('error')
      setPreviewError(
        'Audio tidak dapat diputar di peramban ini. Periksa kembali tautan langsung (.mp3 / .ogg / .m4a).',
      )
      if (previewAudioRef.current === audio) previewAudioRef.current = null
    })
  }

  return (
    <div className="space-y-3 rounded-2xl border border-line bg-canvas p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Music size={15} className="shrink-0 text-primary-text" aria-hidden />
          <div>
            <p className="text-xs font-bold text-ink">Musik Latar Undangan</p>
            <p className="text-[11px] text-mute">
              Otomatis dijeda saat tamu memutar video pernikahan.
            </p>
          </div>
        </div>

        {/* Saklar Aktifkan Musik Latar */}
        <button
          type="button"
          role="switch"
          aria-checked={music.enabled}
          disabled={disabled}
          onClick={() =>
            onChange((p) => ({
              ...p,
              music: { ...p.music, enabled: !p.music.enabled },
            }))
          }
          className={`inline-flex min-h-[34px] items-center gap-2 rounded-full border px-3 text-[11px] font-bold transition-[transform,background-color,border-color,color] duration-150 active:scale-[0.97] ${
            music.enabled
              ? 'border-primary-solid bg-primary-bg text-primary-text'
              : 'border-line bg-surface text-mute'
          }`}
        >
          <span
            aria-hidden
            className={`h-2.5 w-2.5 rounded-full ${
              music.enabled ? 'bg-primary-solid' : 'bg-[var(--switch-off)]'
            }`}
          />
          <span>{music.enabled ? 'Aktif' : 'Nonaktif'}</span>
        </button>
      </div>

      {/* Cara 1: Unggah File Audio */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-surface px-3 py-2.5">
        <div className="min-w-0">
          <p className="text-[11px] font-bold text-ink">Unggah File Audio</p>
          <p className="text-[10.5px] text-mute">Format MP3, M4A, atau OGG · Maksimal 15 MB</p>
        </div>
        <MediaUploadButton
          eventId={eventId}
          purpose="invitation_audio"
          accept="audio/mpeg,audio/mp4,audio/ogg,.mp3,.m4a,.ogg"
          label={
            assetLimitReached && !music.audioUrl
              ? `Batas Aset (${maxAssets})`
              : music.audioUrl
                ? 'Ganti Audio'
                : 'Unggah Audio'
          }
          disabled={disabled || (assetLimitReached && !music.audioUrl)}
          onUploaded={(url) => {
            onChange((p) => ({
              ...p,
              music: {
                ...p.music,
                enabled: true,
                audioUrl: url,
              },
            }))
            onNotify('Musik latar MP3 berhasil diunggah')
          }}
          onError={(msg) => {
            setPreviewError(msg)
            onNotify(msg)
          }}
        />
      </div>

      {/* Cara 2: Tempel Tautan Audio Langsung + Uji Putar */}
      <div className="space-y-1.5">
        <label className="flex items-center gap-1.5 text-[11px] font-bold text-ink" htmlFor="st-music-url">
          <Link2 size={12} className="text-mute" aria-hidden />
          <span>Atau Tempel Tautan Audio Langsung (.mp3 / .ogg / .m4a)</span>
        </label>
        <div className="flex items-center gap-2">
          <input
            id="st-music-url"
            type="url"
            className="field !min-h-[40px] flex-1 text-xs"
            disabled={disabled}
            value={music.audioUrl}
            placeholder="https://contoh.com/lagu-pernikahan.mp3"
            onChange={(e) => {
              const nextUrl = e.target.value
              onChange((p) => ({
                ...p,
                music: {
                  ...p.music,
                  audioUrl: nextUrl,
                  enabled: nextUrl.trim() ? true : p.music.enabled,
                },
              }))
            }}
          />
          <button
            type="button"
            disabled={!safeUrl}
            onClick={handleTogglePreview}
            className={`inline-flex min-h-[40px] shrink-0 items-center gap-1.5 rounded-xl border px-3 text-xs font-bold transition-[transform,background-color,border-color,color] duration-150 active:scale-[0.97] disabled:opacity-45 ${
              previewState === 'playing'
                ? 'border-primary-solid bg-primary-solid text-white'
                : 'border-line bg-surface text-ink hover:bg-subtle'
            }`}
          >
            {previewState === 'loading' ? (
              <Loader2 size={13} className="animate-spin" aria-hidden />
            ) : previewState === 'playing' ? (
              <Square size={11} fill="currentColor" aria-hidden />
            ) : (
              <Play size={12} fill="currentColor" aria-hidden />
            )}
            <span>{previewState === 'playing' ? 'Hentikan' : 'Uji Putar'}</span>
            {previewState === 'playing' && (
              <MusicEqualizerBars playing color="#FFFFFF" className="!h-2.5" />
            )}
          </button>
        </div>
        {music.audioUrl.trim() && !safeUrl && (
          <p className="text-[11px] font-semibold text-warn-text">
            Gunakan tautan audio `https://` yang valid.
          </p>
        )}
        {previewError && (
          <p role="alert" className="text-[11px] font-semibold text-warn-text">
            {previewError}
          </p>
        )}
      </div>

      {/* Cara 3: Judul Lagu (opsional) */}
      <div>
        <label className="mb-1 block text-[11px] font-bold text-ink" htmlFor="st-music-title">
          Judul Lagu (opsional)
        </label>
        <input
          id="st-music-title"
          className="field !min-h-[40px] text-xs"
          disabled={disabled}
          value={music.title}
          placeholder="Contoh: Canon in D — Instrumental"
          onChange={(e) =>
            onChange((p) => ({
              ...p,
              music: { ...p.music, title: e.target.value },
            }))
          }
        />
      </div>

      {/* Opsi Putar Otomatis + Hapus */}
      <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5 text-[11px]">
        <label className="inline-flex cursor-pointer items-center gap-2 font-semibold text-mute">
          <input
            type="checkbox"
            checked={music.autoplayOnOpen}
            disabled={disabled}
            onChange={(e) =>
              onChange((p) => ({
                ...p,
                music: { ...p.music, autoplayOnOpen: e.target.checked },
              }))
            }
            className="h-4 w-4 accent-[#4E8A6E]"
          />
          <span>Putar otomatis saat “Buka Undangan”</span>
        </label>

        {music.audioUrl && (
          <button
            type="button"
            disabled={disabled}
            onClick={() => {
              stopPreview()
              onChange((p) => ({
                ...p,
                music: { ...p.music, enabled: false, audioUrl: '' },
              }))
              onNotify('Musik latar dihapus')
            }}
            className="inline-flex items-center gap-1 font-semibold text-absent-text hover:underline"
          >
            <Trash2 size={12} aria-hidden /> Hapus Audio
          </button>
        )}
      </div>
    </div>
  )
}

function SyncStatusCue({
  hasSource,
  isCustom,
  syncedLabel = 'Tersinkron dengan Jadwal Acara',
  disabled,
  onReset,
}: {
  hasSource: boolean
  isCustom: boolean
  syncedLabel?: string
  disabled?: boolean
  onReset: () => void
}) {
  if (!hasSource) return null
  if (!isCustom) {
    return (
      <span className="mt-1 inline-flex items-center gap-1.5 rounded-full bg-primary-bg/75 px-2 py-0.5 text-[10.5px] font-semibold text-primary-text">
        <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-primary-solid" />
        <span>{syncedLabel}</span>
      </span>
    )
  }
  return (
    <div className="mt-1 flex flex-wrap items-center justify-between gap-2 text-[10.5px]">
      <span className="font-medium text-mute">Diubah manual untuk undangan ini</span>
      <button
        type="button"
        disabled={disabled}
        onClick={onReset}
        className="inline-flex items-center gap-1 font-bold text-primary-text transition-colors hover:underline disabled:opacity-45"
      >
        <RotateCcw size={11} aria-hidden />
        <span>Reset ke Data Acara</span>
      </button>
    </div>
  )
}

function SquarePhotoUploader({
  eventId,
  photoUrl,
  label,
  dimmed = false,
  disabled,
  onUploaded,
  onRemove,
  onError,
}: {
  eventId: string
  photoUrl: string
  label: string
  dimmed?: boolean
  disabled?: boolean
  onUploaded: (url: string) => void
  onRemove: () => void
  onError: (msg: string) => void
}) {
  const inputRef = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState(0)

  const handleFile = async (file?: File) => {
    if (!file || busy) return
    setBusy(true)
    setProgress(8)
    try {
      const res = await uploadStudioMedia({
        eventId,
        purpose: 'invitation_couple',
        file,
        onProgress: setProgress,
      })
      onUploaded(res.publicUrl)
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Gagal mengunggah foto mempelai.')
    } finally {
      setBusy(false)
      setProgress(0)
      if (inputRef.current) inputRef.current.value = ''
    }
  }

  return (
    <div className={dimmed ? 'opacity-55 transition-opacity duration-150' : ''}>
      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        className="sr-only"
        disabled={disabled || busy}
        onChange={(e) => void handleFile(e.target.files?.[0])}
      />
      {photoUrl ? (
        <div className="group relative aspect-square w-full max-w-[108px] overflow-hidden rounded-xl border border-line bg-canvas">
          <button
            type="button"
            disabled={disabled || busy}
            onClick={() => inputRef.current?.click()}
            aria-label={`Ganti foto ${label}`}
            className="block h-full w-full"
          >
            <img
              src={photoUrl}
              alt={`Foto ${label}`}
              className="h-full w-full object-cover object-top"
            />
          </button>
          {busy && (
            <div className="absolute inset-0 flex items-center justify-center bg-canvas/85 text-[11px] font-bold tabular-nums text-ink">
              {progress}%
            </div>
          )}
          <button
            type="button"
            disabled={disabled || busy}
            onClick={onRemove}
            aria-label={`Hapus foto ${label}`}
            className="absolute right-1.5 top-1.5 flex h-6 w-6 items-center justify-center rounded-full border border-line bg-surface text-absent-text shadow-soft transition-transform duration-150 active:scale-95"
          >
            <X size={12} aria-hidden />
          </button>
        </div>
      ) : (
        <button
          type="button"
          disabled={disabled || busy}
          onClick={() => inputRef.current?.click()}
          aria-label={`Unggah foto ${label}`}
          className="flex aspect-square w-full max-w-[108px] flex-col items-center justify-center gap-1 rounded-xl border-[1.5px] border-dashed border-line bg-canvas text-mute transition-[border-color,color,transform] duration-150 hover:border-primary-solid hover:text-primary-text active:scale-[0.97] disabled:opacity-45"
        >
          {busy ? (
            <>
              <Loader2 size={18} className="animate-spin text-primary-text" aria-hidden />
              <span className="text-[10px] font-bold tabular-nums">{progress}%</span>
            </>
          ) : (
            <>
              <Plus size={20} aria-hidden />
              <span className="text-[10.5px] font-semibold">Foto</span>
            </>
          )}
        </button>
      )}
    </div>
  )
}

function SegmentedOffOn({
  id,
  label,
  checked,
  disabled,
  onChange,
}: {
  id: string
  label: string
  checked: boolean
  disabled?: boolean
  onChange: (next: boolean) => void
}) {
  return (
    <div className="flex items-center justify-between gap-3 py-1">
      <label htmlFor={id} className="min-w-0 text-xs font-semibold leading-snug text-ink">
        {label}
      </label>
      <div
        id={id}
        role="radiogroup"
        aria-label={label}
        className="inline-flex shrink-0 items-center rounded-lg border border-line bg-subtle p-0.5"
      >
        <button
          type="button"
          role="radio"
          aria-checked={!checked}
          disabled={disabled}
          onClick={() => onChange(false)}
          className={`min-h-[28px] min-w-[44px] rounded-[6px] px-2.5 text-[11px] font-bold tracking-wide transition-[background-color,color,transform] duration-150 active:scale-[0.97] ${
            !checked
              ? 'bg-ink text-canvas shadow-soft'
              : 'text-mute hover:text-ink'
          }`}
        >
          OFF
        </button>
        <button
          type="button"
          role="radio"
          aria-checked={checked}
          disabled={disabled}
          onClick={() => onChange(true)}
          className={`min-h-[28px] min-w-[44px] rounded-[6px] px-2.5 text-[11px] font-bold tracking-wide transition-[background-color,color,transform] duration-150 active:scale-[0.97] ${
            checked
              ? 'bg-primary-solid text-white shadow-soft'
              : 'text-mute hover:text-ink'
          }`}
        >
          ON
        </button>
      </div>
    </div>
  )
}

export interface StudioInspectorProps {
  eventId: string
  eventName?: string
  eventDate?: string | null
  target: StudioEditableTarget
  config: InvitationStudioConfig
  entitlements: InvitationEntitlements
  eventEntitlements?: EventEntitlements | null
  currentAssetCount?: number
  disabled?: boolean
  /** Sembunyikan dropdown navigasi 13-bagian ketika Inspektor dipakai di dalam alur drill-down Workbench. */
  hideSectionNav?: boolean
  onChange: (updater: (prev: InvitationStudioConfig) => InvitationStudioConfig) => void
  onSelectTarget: (target: StudioEditableTarget) => void
  onNotify: (msg: string) => void
  /** Putar ulang preloader di dalam kanvas pratinjau NERO Studio. */
  onTestPreloader?: () => void
}

export default function StudioInspector({
  eventId,
  eventName,
  eventDate,
  target,
  config,
  entitlements,
  eventEntitlements,
  currentAssetCount,
  disabled = false,
  hideSectionNav = false,
  onChange,
  onSelectTarget,
  onNotify,
  onTestPreloader,
}: StudioInspectorProps) {
  const [uploadError, setUploadError] = useState<string | null>(null)
  const galleryMultiRef = useRef<HTMLInputElement>(null)
  const [galleryBusy, setGalleryBusy] = useState(false)
  const [galleryProgress, setGalleryProgress] = useState(0)

  const handleUploadError = (msg: string) => {
    setUploadError(msg)
    onNotify(msg)
  }

  const galleryCount = config.gallery.photos.length
  const totalAssetCount = currentAssetCount ?? countInvitationAssets(config)
  const maxAssets = eventEntitlements ? eventEntitlements.max_assets : entitlements.maxInvitationPhotos
  const isUnlimitedAssets = maxAssets === null
  const assetRemaining = maxAssets === null ? Number.POSITIVE_INFINITY : Math.max(0, maxAssets - totalAssetCount)
  const assetLimitReached = maxAssets !== null && totalAssetCount >= maxAssets
  const assetPct =
    maxAssets === null
      ? 0
      : maxAssets > 0
        ? Math.min(100, Math.round((totalAssetCount / maxAssets) * 100))
        : 100
  const digitalGiftEnabled = eventEntitlements ? eventEntitlements.digital_gift : true
  const guestbookEnabled = eventEntitlements ? eventEntitlements.guestbook : true
  const albumEnabled = eventEntitlements ? eventEntitlements.album : true

  const handleUploadGalleryFiles = async (files: FileList | null) => {
    if (!files || files.length === 0 || galleryBusy || disabled) return
    if (assetLimitReached) {
      handleUploadError(`Batas aset undangan penuh (${maxAssets} aset). Hapus media lain atau upgrade paket.`)
      return
    }
    const batch =
      maxAssets === null ? Array.from(files) : Array.from(files).slice(0, assetRemaining)
    setUploadError(null)
    setGalleryBusy(true)
    setGalleryProgress(5)

    const added: { id: string; url: string; caption: string }[] = []
    let failed = 0

    for (let i = 0; i < batch.length; i++) {
      try {
        const res = await uploadStudioMedia({
          eventId,
          purpose: 'invitation_gallery',
          file: batch[i],
          currentGalleryCount: galleryCount + added.length,
          onProgress: (p) => {
            const overall = Math.round(((i + p / 100) / batch.length) * 100)
            setGalleryProgress(overall)
          },
        })
        added.push({ id: makeItemId('photo'), url: res.publicUrl, caption: '' })
      } catch (err) {
        failed += 1
        if (batch.length === 1 && err instanceof Error) {
          setUploadError(err.message)
        }
      }
    }

    setGalleryBusy(false)
    setGalleryProgress(0)
    if (galleryMultiRef.current) galleryMultiRef.current.value = ''

    if (added.length > 0) {
      onChange((prev) => ({
        ...prev,
        gallery: {
          ...prev.gallery,
          photos:
            maxAssets === null
              ? [...prev.gallery.photos, ...added]
              : [...prev.gallery.photos, ...added].slice(0, prev.gallery.photos.length + assetRemaining),
        },
      }))
      onNotify(
        failed > 0
          ? `${added.length} foto diunggah (${failed} gagal)`
          : `${added.length} foto ditambahkan ke galeri`,
      )
    } else if (failed > 0 && !uploadError) {
      handleUploadError('Gagal mengunggah foto galeri. Coba lagi.')
    }
  }

  const parsedEmbed = parseVideoEmbedUrl(config.video.embedUrl)
  const liveEventDateIso = normalizeEventDateIso(eventDate)
  const liveEventDateLabel = liveEventDateIso ? formatDate(liveEventDateIso) : ''
  const liveEventName = eventName?.trim() || ''

  // Navigasi seksi satu baris: `4/13 · Mempelai` dengan tombol ‹ › dan pilihan lompat 1-ketuk.
  const SECTION_ICONS: Record<StudioEditableTarget, typeof Quote> = {
    cover: ImagePlus,
    music: Music,
    style: ImagePlus,
    assets: ImagePlus,
    quote: Quote,
    couple: Users,
    countdown: Clock3,
    schedules: CalendarClock,
    video: Film,
    story: Heart,
    gallery: Images,
    qr: QrCode,
    album: ImagePlus,
    gift: Gift,
    wishes: MessageSquareHeart,
  }

  const sectionNavItems: { id: StudioEditableTarget; label: string; fullLabel: string }[] = [
    { id: 'cover', label: 'Sampul', fullLabel: 'Sampul Pembuka' },
    ...config.sections.map((sec) => ({
      id: sec.id as StudioEditableTarget,
      label: SECTION_LABELS[sec.id].shortLabel,
      fullLabel: SECTION_LABELS[sec.id].label,
    })),
    { id: 'music', label: 'Musik', fullLabel: 'Musik Latar' },
  ]

  const activeNavIndex = Math.max(
    0,
    sectionNavItems.findIndex((item) => item.id === target),
  )
  const activeNavItem = sectionNavItems[activeNavIndex]
  const ActiveNavIcon = SECTION_ICONS[activeNavItem.id] ?? Quote

  const goToNavIndex = (nextIndex: number) => {
    const clamped = Math.min(sectionNavItems.length - 1, Math.max(0, nextIndex))
    const item = sectionNavItems[clamped]
    if (!item) return
    setUploadError(null)
    onSelectTarget(item.id)
  }

  return (
    <div className="space-y-4">
      {/* Navigasi seksi satu baris (hanya tampil bila hideSectionNav false) */}
      {!hideSectionNav && (
        <>
          <div
            role="group"
            aria-label="Navigasi bagian undangan"
            className="flex h-10 items-center gap-1.5 rounded-xl border border-line bg-canvas p-1"
          >
            <button
              type="button"
              onClick={() => goToNavIndex(activeNavIndex - 1)}
              disabled={activeNavIndex <= 0}
              aria-label="Bagian sebelumnya"
              title="Bagian sebelumnya"
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-line bg-surface text-mute transition-[background-color,color,transform] duration-150 hover:bg-subtle hover:text-ink active:scale-[0.95] disabled:opacity-35 disabled:hover:bg-surface"
            >
              <ChevronLeft size={15} aria-hidden />
            </button>

            <label className="relative flex min-w-0 flex-1 items-center">
              <span className="sr-only">Pilih bagian</span>
              <ActiveNavIcon
                size={14}
                aria-hidden
                className="pointer-events-none absolute left-2.5 text-primary-text"
              />
              <select
                aria-label="Pilih bagian yang diedit"
                value={target}
                onChange={(e) => {
                  const nextId = e.target.value as StudioEditableTarget
                  const idx = sectionNavItems.findIndex((item) => item.id === nextId)
                  if (idx >= 0) goToNavIndex(idx)
                }}
                className="h-8 w-full min-w-0 appearance-none truncate rounded-lg border border-line bg-surface pl-8 pr-7 text-xs font-bold text-ink"
              >
                {sectionNavItems.map((item, idx) => (
                  <option key={item.id} value={item.id}>
                    {`${idx + 1}/${sectionNavItems.length} · ${item.label}`}
                  </option>
                ))}
              </select>
              <span
                aria-hidden
                className="pointer-events-none absolute right-2.5 text-mute"
              >
                <span className="block h-0 w-0 border-x-[4px] border-t-[5px] border-x-transparent border-t-current" />
              </span>
            </label>

            <button
              type="button"
              onClick={() => goToNavIndex(activeNavIndex + 1)}
              disabled={activeNavIndex >= sectionNavItems.length - 1}
              aria-label="Bagian berikutnya"
              title="Bagian berikutnya"
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-line bg-surface text-mute transition-[background-color,color,transform] duration-150 hover:bg-subtle hover:text-ink active:scale-[0.95] disabled:opacity-35 disabled:hover:bg-surface"
            >
              <ChevronRight size={15} aria-hidden />
            </button>
          </div>

          <p className="sr-only" aria-live="polite">
            {activeNavItem.fullLabel}
          </p>
        </>
      )}

      {uploadError && (
        <div
          role="alert"
          className="flex items-start justify-between gap-2 rounded-xl bg-warn-bg px-3.5 py-2.5 text-xs font-semibold text-warn-text"
        >
          <span>{uploadError}</span>
          <button
            type="button"
            onClick={() => setUploadError(null)}
            aria-label="Tutup pesan galat"
            className="shrink-0"
          >
            <X size={14} aria-hidden />
          </button>
        </div>
      )}

      {/* ==================== SAMPUL ==================== */}
      {target === 'cover' && (
        <div className="space-y-3.5">
          <div>
            <label className="label text-xs" htmlFor="st-cover-eyebrow">
              Label Pembuka
            </label>
            <input
              id="st-cover-eyebrow"
              className="field !min-h-[42px] text-sm"
              disabled={disabled}
              value={config.cover.eyebrow}
              onChange={(e) =>
                onChange((p) => ({ ...p, cover: { ...p.cover, eyebrow: e.target.value } }))
              }
              placeholder="The Wedding of"
            />
          </div>

          <div>
            <label className="label text-xs" htmlFor="st-cover-title">
              Nama Mempelai / Judul Utama
            </label>
            <input
              id="st-cover-title"
              className="field !min-h-[42px] text-sm"
              disabled={disabled}
              value={config.cover.title}
              onChange={(e) => {
                const nextTitle = e.target.value
                onChange((p) => ({
                  ...p,
                  cover: { ...p.cover, title: nextTitle },
                  sync: {
                    ...p.sync,
                    customCoverTitle: Boolean(
                      liveEventName && nextTitle.trim().toLowerCase() !== liveEventName.toLowerCase(),
                    ),
                  },
                }))
              }}
              placeholder="Adinda & Raka"
            />
            <SyncStatusCue
              hasSource={Boolean(liveEventName)}
              isCustom={config.sync.customCoverTitle}
              syncedLabel="Tersinkron dengan Nama Acara"
              disabled={disabled}
              onReset={() => {
                if (!liveEventName) return
                onChange((p) => ({
                  ...p,
                  cover: { ...p.cover, title: liveEventName },
                  sync: { ...p.sync, syncedEventName: liveEventName, customCoverTitle: false },
                }))
                onNotify('Judul sampul disinkronkan dengan Nama Acara')
              }}
            />
          </div>

          <div>
            <label className="label text-xs" htmlFor="st-cover-date">
              Tanggal Tampilan
            </label>
            <input
              id="st-cover-date"
              className="field !min-h-[42px] text-sm"
              disabled={disabled}
              value={config.cover.dateLabel}
              onChange={(e) => {
                const nextDateLabel = e.target.value
                onChange((p) => ({
                  ...p,
                  cover: { ...p.cover, dateLabel: nextDateLabel },
                  sync: {
                    ...p.sync,
                    customCoverDate: Boolean(
                      liveEventDateLabel && nextDateLabel.trim() !== liveEventDateLabel,
                    ),
                  },
                }))
              }}
              placeholder="Sabtu, 24 Mei 2026"
            />
            <SyncStatusCue
              hasSource={Boolean(liveEventDateLabel)}
              isCustom={config.sync.customCoverDate}
              disabled={disabled}
              onReset={() => {
                if (!liveEventDateLabel) return
                onChange((p) => ({
                  ...p,
                  cover: { ...p.cover, dateLabel: liveEventDateLabel },
                  sync: {
                    ...p.sync,
                    syncedEventDate: liveEventDateIso,
                    customCoverDate: false,
                  },
                }))
                onNotify('Tanggal sampul disinkronkan dengan Jadwal Acara')
              }}
            />
          </div>

          <div>
            <label className="label text-xs" htmlFor="st-cover-sub">
              Subjudul Pengantar
            </label>
            <textarea
              id="st-cover-sub"
              rows={2}
              className="field min-h-[76px] resize-y py-2 text-sm"
              disabled={disabled}
              value={config.cover.subtitle}
              onChange={(e) =>
                onChange((p) => ({ ...p, cover: { ...p.cover, subtitle: e.target.value } }))
              }
            />
          </div>

          <div>
            <label className="label text-xs" htmlFor="st-cover-cta">
              Teks Tombol Pembuka
            </label>
            <input
              id="st-cover-cta"
              className="field !min-h-[44px] text-sm"
              disabled={disabled}
              value={config.cover.openButtonLabel}
              onChange={(e) =>
                onChange((p) => ({ ...p, cover: { ...p.cover, openButtonLabel: e.target.value } }))
              }
              placeholder="Buka Undangan"
            />
          </div>

          {/* Media Latar Sampul: Foto | Video Latar */}
          <div className="rounded-2xl border border-line bg-canvas p-3.5 space-y-3">
            <div
              role="group"
              aria-label="Jenis media sampul"
              className="grid grid-cols-2 gap-1 rounded-xl border border-line bg-subtle p-0.5"
            >
              {(
                [
                  { id: 'photo', label: 'Foto', Icon: ImagePlus },
                  { id: 'video', label: 'Video Latar', Icon: Film },
                ] as const
              ).map(({ id, label, Icon }) => {
                const active =
                  (config.cover.heroMediaType === 'video' ? 'video' : 'photo') === id
                return (
                  <button
                    key={id}
                    type="button"
                    aria-pressed={active}
                    disabled={disabled}
                    onClick={() =>
                      onChange((p) => ({
                        ...p,
                        cover: { ...p.cover, heroMediaType: id },
                      }))
                    }
                    className={`inline-flex min-h-[36px] items-center justify-center gap-1.5 rounded-[10px] px-2 text-xs font-bold transition-[background-color,color] duration-150 ${
                      active
                        ? 'bg-surface text-primary-text shadow-soft'
                        : 'text-mute hover:text-ink'
                    }`}
                  >
                    <Icon size={13} aria-hidden />
                    <span>{label}</span>
                  </button>
                )
              })}
            </div>

            {config.cover.heroMediaType === 'video' && (
              <div className="space-y-2.5">
                <div className="space-y-1.5">
                  <label className="label text-xs" htmlFor="st-cover-video-url">
                    Tautan Video Latar (.mp4 / .webm)
                  </label>
                  <textarea
                    id="st-cover-video-url"
                    rows={2}
                    className="field min-h-[64px] resize-y [overflow-wrap:anywhere] py-2 font-mono text-[11px]"
                    disabled={disabled}
                    value={config.cover.heroVideoUrl}
                    onChange={(e) =>
                      onChange((p) => ({
                        ...p,
                        cover: {
                          ...p.cover,
                          heroVideoUrl: e.target.value,
                          heroMediaType: 'video',
                        },
                      }))
                    }
                    placeholder="https://cdn.nero.id/video/prewedding-ambient.mp4"
                  />
                  <p className="text-[11px] leading-relaxed text-mute">
                    Gunakan video vertikal/sinematik pendek (MP4/WebM, maks. 12 MB). Video diputar
                    otomatis tanpa suara di belakang nama mempelai.
                  </p>
                  {isEmbedPageVideoLink(config.cover.heroVideoUrl) && (
                    <div
                      role="alert"
                      className="flex items-start gap-2 rounded-xl bg-warn-bg px-3 py-2 text-[11px] font-semibold leading-relaxed text-warn-text"
                    >
                      <Link2 size={13} className="mt-0.5 shrink-0" aria-hidden />
                      <span>
                        Tautan YouTube/Vimeo tidak dapat diputar sebagai video latar. Tempel tautan
                        berkas langsung <strong>.mp4</strong> / <strong>.webm</strong>, atau unggah
                        video pendek di bawah ini. Tautan YouTube tetap dipakai di bagian{' '}
                        <strong>Video Film</strong>.
                      </span>
                    </div>
                  )}
                  {config.cover.heroVideoUrl.trim() &&
                    !isEmbedPageVideoLink(config.cover.heroVideoUrl) &&
                    !sanitizeHeroVideoUrl(config.cover.heroVideoUrl) && (
                      <div
                        role="alert"
                        className="rounded-xl bg-warn-bg px-3 py-2 text-[11px] font-semibold leading-relaxed text-warn-text"
                      >
                        Tautan belum valid. Gunakan tautan langsung berakhiran <strong>.mp4</strong>{' '}
                        atau <strong>.webm</strong> yang diawali https://.
                      </div>
                    )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <MediaUploadButton
                    eventId={eventId}
                    purpose="invitation_hero_video"
                    accept="video/mp4,video/webm"
                    label={
                      assetLimitReached && !config.cover.heroVideoUrl
                        ? `Batas Aset (${maxAssets})`
                        : 'Unggah Video Latar'
                    }
                    disabled={disabled || (assetLimitReached && !config.cover.heroVideoUrl)}
                    onUploaded={(url) => {
                      onChange((p) => ({
                        ...p,
                        cover: {
                          ...p.cover,
                          heroVideoUrl: url,
                          heroMediaType: 'video',
                        },
                      }))
                      onNotify('Video latar dipasang')
                    }}
                    onError={handleUploadError}
                  />
                  {config.cover.heroVideoUrl.trim() && (
                    <button
                      type="button"
                      disabled={disabled}
                      onClick={() =>
                        onChange((p) => ({
                          ...p,
                          cover: { ...p.cover, heroVideoUrl: '', heroMediaType: 'photo' },
                        }))
                      }
                      className="btn-soft !min-h-[40px] !px-3 text-xs text-absent-text"
                    >
                      <Trash2 size={13} aria-hidden /> Hapus Video
                    </button>
                  )}
                </div>

                <label className="flex items-start gap-2 rounded-xl border border-line bg-surface px-3 py-2.5">
                  <input
                    type="checkbox"
                    className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--accent-primary-solid)]"
                    checked={config.cover.useVideoOnDesktopStage !== false}
                    disabled={disabled}
                    onChange={(e) =>
                      onChange((p) => ({
                        ...p,
                        cover: { ...p.cover, useVideoOnDesktopStage: e.target.checked },
                      }))
                    }
                  />
                  <span className="min-w-0">
                    <span className="block text-xs font-bold text-ink">
                      Putar juga di Latar Desktop / Lanskap
                    </span>
                    <span className="block text-[11px] leading-relaxed text-mute">
                      Membuat video yang sama mengisi panggung kiri ketika undangan dibuka di laptop
                      atau tablet lanskap.
                    </span>
                  </span>
                </label>
              </div>
            )}

            {/* Foto Sampul (Poster) — selalu tersedia sebagai frame instan & fallback */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3">
              <span className="text-xs font-bold text-ink">
                {config.cover.heroMediaType === 'video' ? 'Foto Sampul (Poster)' : 'Foto Utama Sampul'}
              </span>
              <div className="flex items-center gap-2">
                {config.cover.heroPhotoUrl && (
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() =>
                      onChange((p) => ({ ...p, cover: { ...p.cover, heroPhotoUrl: '' } }))
                    }
                    className="btn-soft !min-h-[36px] !px-2.5 text-xs text-absent-text"
                  >
                    <Trash2 size={13} aria-hidden /> Hapus
                  </button>
                )}
                <MediaUploadButton
                  eventId={eventId}
                  purpose="invitation_cover"
                  accept="image/*"
                  label={
                    assetLimitReached && !config.cover.heroPhotoUrl
                      ? `Batas Aset (${maxAssets})`
                      : config.cover.heroPhotoUrl
                        ? 'Ganti Foto'
                        : 'Unggah Foto'
                  }
                  disabled={disabled || (assetLimitReached && !config.cover.heroPhotoUrl)}
                  onUploaded={(url, file) => {
                    onChange((p) => ({ ...p, cover: { ...p.cover, heroPhotoUrl: url } }))
                    onNotify('Foto sampul diperbarui')
                    // Otomatis siapkan thumbnail OG WhatsApp JPEG (maks 1200×630, <= 250 KB)
                    // bila belum ada thumbnail kustom agar crawler WA tidak pernah menerima .webp.
                    if (file && !config.waShareThumbnailUrl.trim()) {
                      void uploadWaOgThumbnail({ eventId, file })
                        .then((og) => {
                          onChange((p) =>
                            p.waShareThumbnailUrl.trim()
                              ? p
                              : {
                                  ...p,
                                  waShareThumbnailUrl: og.publicUrl,
                                  waShareThumbnailBytes: og.sizeBytes,
                                },
                          )
                        })
                        .catch(() => undefined)
                    }
                  }}
                  onError={handleUploadError}
                />
              </div>
            </div>
            {config.cover.heroPhotoUrl && (
              <img
                src={config.cover.heroPhotoUrl}
                alt="Pratinjau foto sampul"
                className="max-h-40 w-full rounded-xl object-cover"
              />
            )}

            {/* Thumbnail Pratinjau Link WhatsApp (OG Image — wajib JPEG maks 1200×630 <= 250 KB) */}
            <StudioOgThumbnailRow
              eventId={eventId}
              url={config.waShareThumbnailUrl}
              sizeBytes={config.waShareThumbnailBytes}
              disabled={disabled}
              onUploaded={(ogUrl, bytes) => {
                onChange((p) => ({
                  ...p,
                  waShareThumbnailUrl: ogUrl,
                  waShareThumbnailBytes: bytes,
                }))
                onNotify(`Thumbnail OG WhatsApp diperbarui (${Math.max(1, Math.round(bytes / 1024))} KB JPEG)`)
              }}
              onClear={() => {
                onChange((p) => ({
                  ...p,
                  waShareThumbnailUrl: '',
                  waShareThumbnailBytes: undefined,
                }))
                onNotify('Thumbnail OG dikembalikan ke bawaan tema')
              }}
              onError={handleUploadError}
            />
          </div>

          {/* Layar Loading (Preloader) — terbuka di seluruh paket undangan */}
          {(() => {
            const preloader = resolvePreloaderConfig(config.preloader)
            const updatePreloader = (
              patch: Partial<{ style: InvitationPreloaderStyle; label: string; photoUrl: string | null }>,
            ) => {
              onChange((p) => {
                const curr = resolvePreloaderConfig(p.preloader)
                return {
                  ...p,
                  preloader: {
                    ...curr,
                    ...patch,
                  },
                }
              })
            }

            return (
              <div className="space-y-3 rounded-2xl border border-line bg-canvas p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2">
                    <Sparkles size={14} className="shrink-0 text-primary-text" aria-hidden />
                    <div className="min-w-0">
                      <p className="truncate text-xs font-bold text-ink">
                        Layar Loading (Preloader)
                      </p>
                      <p className="truncate text-[10.5px] text-mute">
                        Tirai editorial sebelum Sampul tampil
                      </p>
                    </div>
                  </div>
                  {onTestPreloader && (
                    <button
                      type="button"
                      disabled={preloader.style === 'off'}
                      onClick={onTestPreloader}
                      className="btn-soft !min-h-[32px] shrink-0 !rounded-lg !px-2.5 text-[11px] font-bold disabled:opacity-45"
                    >
                      <Play size={11} fill="currentColor" aria-hidden />
                      <span>Test Loading</span>
                    </button>
                  )}
                </div>

                <div
                  role="radiogroup"
                  aria-label="Gaya layar loading preloader"
                  className="grid grid-cols-2 gap-1.5"
                >
                  {PRELOADER_STYLE_OPTIONS.map((opt) => {
                    const active = preloader.style === opt.id
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        role="radio"
                        aria-checked={active}
                        disabled={disabled}
                        onClick={() => updatePreloader({ style: opt.id })}
                        className={`flex flex-col rounded-xl border px-2.5 py-2 text-left transition-[border-color,background-color,transform] duration-150 active:scale-[0.98] ${
                          active
                            ? 'border-primary-solid bg-primary-bg/45 text-ink ring-1 ring-primary-solid/25'
                            : 'border-line bg-surface text-ink hover:border-[var(--border-hover)]'
                        }`}
                      >
                        <span className="flex items-center justify-between gap-1">
                          <span className="truncate text-[11.5px] font-bold">{opt.label}</span>
                          {active && (
                            <Check size={11} className="shrink-0 text-primary-text" aria-hidden />
                          )}
                        </span>
                        <span className="mt-0.5 truncate text-[10px] text-mute">{opt.hint}</span>
                      </button>
                    )
                  })}
                </div>

                {(preloader.style === 'monogram' || preloader.style === 'minimal') && (
                  <div>
                    <label
                      className="mb-1 block text-[11px] font-semibold text-mute"
                      htmlFor="st-preloader-label"
                    >
                      Label Teks Preloader
                    </label>
                    <input
                      id="st-preloader-label"
                      className="field !min-h-[38px] text-xs"
                      disabled={disabled}
                      value={config.preloader?.label ?? DEFAULT_PRELOADER_LABEL}
                      placeholder={DEFAULT_PRELOADER_LABEL}
                      onChange={(e) => updatePreloader({ label: e.target.value })}
                    />
                  </div>
                )}

                {preloader.style === 'photo' && (
                  <div className="space-y-2 border-t border-line pt-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-[11px] font-bold text-ink">Foto Preloader (Opsional)</p>
                        <p className="text-[10.5px] text-mute">
                          Kosong = otomatis pakai foto sampul
                        </p>
                      </div>
                      <div className="flex items-center gap-1.5">
                        {preloader.photoUrl && (
                          <button
                            type="button"
                            disabled={disabled}
                            onClick={() => updatePreloader({ photoUrl: null })}
                            className="btn-soft !min-h-[34px] !px-2 text-[11px] text-absent-text"
                            title="Gunakan foto sampul bawaan"
                          >
                            <Trash2 size={12} aria-hidden />
                          </button>
                        )}
                        <MediaUploadButton
                          eventId={eventId}
                          purpose="invitation_preloader"
                          accept="image/*"
                          label={preloader.photoUrl ? 'Ganti Foto' : 'Pilih Foto'}
                          disabled={disabled}
                          onUploaded={(url) => {
                            updatePreloader({ photoUrl: url })
                            onNotify('Foto preloader diperbarui')
                          }}
                          onError={handleUploadError}
                        />
                      </div>
                    </div>
                    {preloader.photoUrl && (
                      <div className="flex items-center gap-2.5 rounded-xl border border-line bg-surface p-2">
                        <img
                          src={preloader.photoUrl}
                          alt="Pratinjau foto preloader"
                          className="h-12 w-12 shrink-0 rounded-lg object-cover object-top"
                        />
                        <p className="min-w-0 flex-1 text-[11px] text-mute">
                          Foto khusus aktif untuk kartu Preloader gaya Foto &amp; Tanggal.
                        </p>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )
          })()}
        </div>
      )}

      {/* ==================== KUTIPAN / AYAT ==================== */}
      {target === 'quote' && (
        <div className="space-y-3.5">
          <div>
            <label className="label text-xs" htmlFor="st-quote-text">
              Teks Kutipan / Ayat Suci / Sambutan
            </label>
            <textarea
              id="st-quote-text"
              rows={4}
              className="field min-h-[112px] resize-y py-2.5 text-sm leading-relaxed"
              disabled={disabled}
              value={config.quote.text}
              onChange={(e) =>
                onChange((p) => ({ ...p, quote: { ...p.quote, text: e.target.value } }))
              }
            />
          </div>
          <div>
            <label className="label text-xs" htmlFor="st-quote-source">
              Sumber / Penulis
            </label>
            <input
              id="st-quote-source"
              className="field !min-h-[44px] text-sm"
              disabled={disabled}
              value={config.quote.source}
              onChange={(e) =>
                onChange((p) => ({ ...p, quote: { ...p.quote, source: e.target.value } }))
              }
              placeholder="QS. Ar-Rum: 21"
            />
          </div>
        </div>
      )}

      {/* ==================== INFORMASI MEMPELAI (Katsudoto-Grade Clean Form) ==================== */}
      {target === 'couple' && (
        <div className="space-y-4">
          {/* Segmented OFF | ON Toggles */}
          <div className="divide-y divide-line rounded-2xl border border-line bg-canvas px-3.5 py-2">
            <SegmentedOffOn
              id="st-couple-bride-first"
              label="Nama mempelai wanita duluan"
              checked={config.couple.brideFirst === true}
              disabled={disabled}
              onChange={(nextBrideFirst) => {
                onChange((p) => {
                  const brideShort = p.couple.bride.shortName.trim()
                  const groomShort = p.couple.groom.shortName.trim()
                  const prevPair = p.couple.brideFirst
                    ? `${brideShort} & ${groomShort}`
                    : `${groomShort} & ${brideShort}`
                  const altPair = p.couple.brideFirst
                    ? `${groomShort} & ${brideShort}`
                    : `${brideShort} & ${groomShort}`
                  const nextPair = nextBrideFirst
                    ? `${brideShort} & ${groomShort}`
                    : `${groomShort} & ${brideShort}`
                  const curTitle = p.cover.title.trim().toLowerCase()
                  const shouldSyncCover =
                    Boolean(brideShort && groomShort) &&
                    (curTitle === prevPair.toLowerCase() || curTitle === altPair.toLowerCase())

                  return {
                    ...p,
                    cover: shouldSyncCover ? { ...p.cover, title: nextPair } : p.cover,
                    couple: { ...p.couple, brideFirst: nextBrideFirst },
                  }
                })
              }}
            />
            <SegmentedOffOn
              id="st-couple-show-photos"
              label="Tampilkan foto profil di undangan"
              checked={config.couple.showPhotos !== false}
              disabled={disabled}
              onChange={(nextShowPhotos) =>
                onChange((p) => ({
                  ...p,
                  couple: { ...p.couple, showPhotos: nextShowPhotos },
                }))
              }
            />
          </div>

          {/* Pengantar Singkat */}
          <div>
            <label className="label text-xs" htmlFor="st-couple-intro">
              Kalimat Pengantar
            </label>
            <textarea
              id="st-couple-intro"
              rows={2}
              className="field min-h-[68px] resize-y py-2 text-xs leading-relaxed"
              disabled={disabled}
              value={config.couple.introNote}
              onChange={(e) =>
                onChange((p) => ({ ...p, couple: { ...p.couple, introNote: e.target.value } }))
              }
            />
          </div>

          <div className="h-px bg-line" aria-hidden />

          {/* Side-by-side 2-Column Grid: Calon Mempelai Pria & Calon Mempelai Wanita */}
          <div className="grid grid-cols-2 gap-3">
            {(
              [
                { side: 'groom', heading: 'Calon Mempelai Pria', nickPlaceholder: 'Raka', fullPlaceholder: 'Raka Pratama, S.T.', parentPlaceholder: 'Putra dari Bapak … & Ibu …' },
                { side: 'bride', heading: 'Calon Mempelai Wanita', nickPlaceholder: 'Adinda', fullPlaceholder: 'Adinda Putri, S.E.', parentPlaceholder: 'Putri dari Bapak … & Ibu …' },
              ] as const
            ).map(({ side, heading, nickPlaceholder, fullPlaceholder, parentPlaceholder }) => {
              const person = config.couple[side]
              const showPhotos = config.couple.showPhotos !== false
              return (
                <div key={side} className="min-w-0 space-y-2.5">
                  <div className="space-y-1.5">
                    <p className="text-[11px] font-bold text-ink">{heading}</p>
                    <SquarePhotoUploader
                      eventId={eventId}
                      photoUrl={person.photoUrl}
                      label={heading}
                      dimmed={!showPhotos}
                      disabled={disabled || (assetLimitReached && !person.photoUrl)}
                      onUploaded={(url) => {
                        onChange((p) => ({
                          ...p,
                          couple: { ...p.couple, [side]: { ...p.couple[side], photoUrl: url } },
                        }))
                        onNotify(`Foto ${heading.toLowerCase()} diperbarui`)
                      }}
                      onRemove={() =>
                        onChange((p) => ({
                          ...p,
                          couple: { ...p.couple, [side]: { ...p.couple[side], photoUrl: '' } },
                        }))
                      }
                      onError={handleUploadError}
                    />
                    {!showPhotos && (
                      <p className="text-[10px] text-mute">Foto disembunyikan di undangan</p>
                    )}
                  </div>

                  <div>
                    <label
                      className="mb-1 block text-[11px] font-semibold text-mute"
                      htmlFor={`st-${side}-short`}
                    >
                      Nama Panggilan
                    </label>
                    <input
                      id={`st-${side}-short`}
                      className="field !min-h-[38px] !rounded-lg !px-2.5 text-xs"
                      disabled={disabled}
                      value={person.shortName}
                      placeholder={nickPlaceholder}
                      onChange={(e) => {
                        const nextShort = e.target.value
                        onChange((p) => {
                          const prevFirst = p.couple.brideFirst
                            ? p.couple.bride.shortName.trim()
                            : p.couple.groom.shortName.trim()
                          const prevSecond = p.couple.brideFirst
                            ? p.couple.groom.shortName.trim()
                            : p.couple.bride.shortName.trim()
                          const prevPair = `${prevFirst} & ${prevSecond}`

                          const nextBrideShort =
                            side === 'bride' ? nextShort.trim() : p.couple.bride.shortName.trim()
                          const nextGroomShort =
                            side === 'groom' ? nextShort.trim() : p.couple.groom.shortName.trim()
                          const nextPair = p.couple.brideFirst
                            ? `${nextBrideShort} & ${nextGroomShort}`
                            : `${nextGroomShort} & ${nextBrideShort}`

                          const shouldSyncCover =
                            Boolean(nextBrideShort && nextGroomShort) &&
                            p.cover.title.trim().toLowerCase() === prevPair.toLowerCase()

                          return {
                            ...p,
                            cover: shouldSyncCover ? { ...p.cover, title: nextPair } : p.cover,
                            couple: {
                              ...p.couple,
                              [side]: { ...p.couple[side], shortName: nextShort },
                            },
                          }
                        })
                      }}
                    />
                  </div>

                  <div>
                    <label
                      className="mb-1 block text-[11px] font-semibold text-mute"
                      htmlFor={`st-${side}-full`}
                    >
                      Nama Lengkap &amp; Gelar
                    </label>
                    <input
                      id={`st-${side}-full`}
                      className="field !min-h-[38px] !rounded-lg !px-2.5 text-xs"
                      disabled={disabled}
                      value={person.fullName}
                      placeholder={fullPlaceholder}
                      onChange={(e) =>
                        onChange((p) => ({
                          ...p,
                          couple: {
                            ...p.couple,
                            [side]: { ...p.couple[side], fullName: e.target.value },
                          },
                        }))
                      }
                    />
                  </div>

                  <div>
                    <label
                      className="mb-1 block text-[11px] font-semibold text-mute"
                      htmlFor={`st-${side}-parent`}
                    >
                      Orang Tua
                    </label>
                    <textarea
                      id={`st-${side}-parent`}
                      rows={2}
                      className="field min-h-[60px] resize-y !rounded-lg !px-2.5 py-1.5 text-xs leading-snug"
                      disabled={disabled}
                      value={person.parentNote}
                      placeholder={parentPlaceholder}
                      onChange={(e) =>
                        onChange((p) => ({
                          ...p,
                          couple: {
                            ...p.couple,
                            [side]: { ...p.couple[side], parentNote: e.target.value },
                          },
                        }))
                      }
                    />
                  </div>

                  <div>
                    <label
                      className="mb-1 block text-[11px] font-semibold text-mute"
                      htmlFor={`st-${side}-ig`}
                    >
                      Instagram
                    </label>
                    <div className="relative">
                      <AtSign
                        size={12}
                        aria-hidden
                        className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-mute"
                      />
                      <input
                        id={`st-${side}-ig`}
                        className="field !min-h-[38px] !rounded-lg !pl-7 !pr-2.5 text-xs"
                        disabled={disabled}
                        value={person.instagram}
                        placeholder="namapengantin"
                        onChange={(e) =>
                          onChange((p) => ({
                            ...p,
                            couple: {
                              ...p.couple,
                              [side]: { ...p.couple[side], instagram: e.target.value },
                            },
                          }))
                        }
                      />
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      )}

      {/* ==================== HITUNG MUNDUR & KALENDER ==================== */}
      {target === 'countdown' && (
        <div className="space-y-3.5">
          <div>
            <label className="label text-xs" htmlFor="st-cd-heading">
              Judul Seksi
            </label>
            <input
              id="st-cd-heading"
              className="field !min-h-[44px] text-sm"
              disabled={disabled}
              value={config.countdown.heading}
              onChange={(e) =>
                onChange((p) => ({ ...p, countdown: { ...p.countdown, heading: e.target.value } }))
              }
            />
          </div>
          <div>
            <label className="label text-xs" htmlFor="st-cd-iso">
              Tanggal &amp; Jam Target (ISO / Lokal)
            </label>
            <input
              id="st-cd-iso"
              type="datetime-local"
              className="field !min-h-[42px] text-sm"
              disabled={disabled}
              value={config.countdown.targetIso.slice(0, 16)}
              onChange={(e) => {
                const raw = e.target.value
                const nextIso = raw ? `${raw}:00+07:00` : ''
                onChange((p) => ({
                  ...p,
                  countdown: {
                    ...p.countdown,
                    targetIso: nextIso,
                  },
                  sync: {
                    ...p.sync,
                    customCountdownTarget: Boolean(
                      liveEventDateIso && nextIso && nextIso.slice(0, 10) !== liveEventDateIso,
                    ),
                  },
                }))
              }}
            />
            <SyncStatusCue
              hasSource={Boolean(liveEventDateIso)}
              isCustom={config.sync.customCountdownTarget}
              disabled={disabled}
              onReset={() => {
                if (!liveEventDateIso) return
                onChange((p) => ({
                  ...p,
                  countdown: {
                    ...p.countdown,
                    targetIso: applyEventDateToTargetIso(liveEventDateIso, p.countdown.targetIso),
                  },
                  sync: {
                    ...p.sync,
                    syncedEventDate: liveEventDateIso,
                    customCountdownTarget: false,
                  },
                }))
                onNotify('Target hitung mundur disinkronkan dengan Jadwal Acara')
              }}
            />
          </div>
          <div>
            <label className="label text-xs" htmlFor="st-cd-cal-title">
              Judul Agenda Kalender (.ics)
            </label>
            <input
              id="st-cd-cal-title"
              className="field !min-h-[44px] text-sm"
              disabled={disabled}
              value={config.countdown.calendarTitle}
              onChange={(e) =>
                onChange((p) => ({
                  ...p,
                  countdown: { ...p.countdown, calendarTitle: e.target.value },
                }))
              }
            />
          </div>
          <div>
            <label className="label text-xs" htmlFor="st-cd-cal-loc">
              Lokasi di Kalender (.ics)
            </label>
            <input
              id="st-cd-cal-loc"
              className="field !min-h-[44px] text-sm"
              disabled={disabled}
              value={config.countdown.calendarLocation}
              onChange={(e) =>
                onChange((p) => ({
                  ...p,
                  countdown: { ...p.countdown, calendarLocation: e.target.value },
                }))
              }
            />
          </div>
        </div>
      )}

      {/* ==================== JADWAL AKAD & RESEPSI ==================== */}
      {target === 'schedules' && (
        <div className="space-y-4">
          {/* Saklar Peta Lokasi Bergaya */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-line bg-canvas p-3.5">
            <div className="flex min-w-0 items-center gap-2.5">
              <MapPin size={15} className="shrink-0 text-primary-text" aria-hidden />
              <div className="min-w-0">
                <p className="text-xs font-bold text-ink">Tampilkan Peta Lokasi Bergaya</p>
                <p className="text-[11px] text-mute">
                  Otomatis menampilkan peta bergaya &amp; tombol arah Google Maps di seksi jadwal.
                </p>
              </div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={config.schedules.showMap}
              aria-label="Tampilkan Peta Lokasi Bergaya"
              disabled={disabled}
              onClick={() =>
                onChange((p) => ({
                  ...p,
                  schedules: { ...p.schedules, showMap: !p.schedules.showMap },
                }))
              }
              className={`inline-flex min-h-[34px] shrink-0 items-center gap-2 rounded-full border px-3 text-[11px] font-bold transition-[transform,background-color,border-color,color] duration-150 active:scale-[0.97] ${
                config.schedules.showMap
                  ? 'border-primary-solid bg-primary-bg text-primary-text'
                  : 'border-line bg-surface text-mute'
              }`}
            >
              <span
                aria-hidden
                className={`h-2.5 w-2.5 rounded-full ${
                  config.schedules.showMap ? 'bg-primary-solid' : 'bg-[var(--switch-off)]'
                }`}
              />
              <span>{config.schedules.showMap ? 'Aktif' : 'Nonaktif'}</span>
            </button>
          </div>

          {(['akad', 'resepsi'] as const).map((slot) => {
            const item = config.schedules[slot]
            return (
              <div key={slot} className="space-y-3 rounded-2xl border border-line bg-canvas p-4">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-ink">
                    {slot === 'akad' ? 'Sesi 1 (Akad / Pemberkatan)' : 'Sesi 2 (Resepsi)'}
                  </span>
                  <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-semibold text-mute">
                    <input
                      type="checkbox"
                      checked={item.enabled}
                      disabled={disabled}
                      onChange={(e) =>
                        onChange((p) => ({
                          ...p,
                          schedules: {
                            ...p.schedules,
                            [slot]: { ...p.schedules[slot], enabled: e.target.checked },
                          },
                        }))
                      }
                      className="h-4 w-4 accent-[#4E8A6E]"
                    />
                    Tampilkan
                  </label>
                </div>

                {item.enabled && (
                  <div className="space-y-2.5">
                    <div>
                      <label className="label text-xs" htmlFor={`st-${slot}-title`}>
                        Nama Sesi
                      </label>
                      <input
                        id={`st-${slot}-title`}
                        className="field !min-h-[42px] text-sm"
                        disabled={disabled}
                        value={item.title}
                        onChange={(e) =>
                          onChange((p) => ({
                            ...p,
                            schedules: {
                              ...p.schedules,
                              [slot]: { ...p.schedules[slot], title: e.target.value },
                            },
                          }))
                        }
                      />
                    </div>
                    <div>
                      <label className="label text-xs" htmlFor={`st-${slot}-date`}>
                        Tanggal
                      </label>
                      <input
                        id={`st-${slot}-date`}
                        className="field !min-h-[42px] text-sm"
                        disabled={disabled}
                        value={item.dateLabel}
                        onChange={(e) => {
                          const nextVal = e.target.value
                          const syncKey = slot === 'akad' ? 'customAkadDate' : 'customResepsiDate'
                          onChange((p) => ({
                            ...p,
                            schedules: {
                              ...p.schedules,
                              [slot]: { ...p.schedules[slot], dateLabel: nextVal },
                            },
                            sync: {
                              ...p.sync,
                              [syncKey]: Boolean(
                                liveEventDateLabel && nextVal.trim() !== liveEventDateLabel,
                              ),
                            },
                          }))
                        }}
                      />
                      <SyncStatusCue
                        hasSource={Boolean(liveEventDateLabel)}
                        isCustom={
                          slot === 'akad'
                            ? config.sync.customAkadDate
                            : config.sync.customResepsiDate
                        }
                        disabled={disabled}
                        onReset={() => {
                          if (!liveEventDateLabel) return
                          const syncKey = slot === 'akad' ? 'customAkadDate' : 'customResepsiDate'
                          onChange((p) => ({
                            ...p,
                            schedules: {
                              ...p.schedules,
                              [slot]: { ...p.schedules[slot], dateLabel: liveEventDateLabel },
                            },
                            sync: {
                              ...p.sync,
                              syncedEventDate: liveEventDateIso,
                              [syncKey]: false,
                            },
                          }))
                          onNotify('Tanggal sesi disinkronkan dengan Jadwal Acara')
                        }}
                      />
                    </div>
                    <div>
                      <label className="label text-xs" htmlFor={`st-${slot}-time`}>
                        Jam
                      </label>
                      <input
                        id={`st-${slot}-time`}
                        className="field !min-h-[42px] text-sm"
                        disabled={disabled}
                        value={item.timeLabel}
                        onChange={(e) =>
                          onChange((p) => ({
                            ...p,
                            schedules: {
                              ...p.schedules,
                              [slot]: { ...p.schedules[slot], timeLabel: e.target.value },
                            },
                          }))
                        }
                      />
                    </div>
                    <div>
                      <label className="label text-xs" htmlFor={`st-${slot}-venue`}>
                        Nama Tempat / Venue
                      </label>
                      <input
                        id={`st-${slot}-venue`}
                        className="field !min-h-[42px] text-sm"
                        disabled={disabled}
                        value={item.venueName}
                        onChange={(e) =>
                          onChange((p) => ({
                            ...p,
                            schedules: {
                              ...p.schedules,
                              [slot]: { ...p.schedules[slot], venueName: e.target.value },
                            },
                          }))
                        }
                      />
                    </div>
                    <div>
                      <label className="label text-xs" htmlFor={`st-${slot}-addr`}>
                        Alamat Lengkap
                      </label>
                      <textarea
                        id={`st-${slot}-addr`}
                        rows={2}
                        className="field min-h-[64px] resize-y py-2 text-sm"
                        disabled={disabled}
                        value={item.address}
                        onChange={(e) =>
                          onChange((p) => ({
                            ...p,
                            schedules: {
                              ...p.schedules,
                              [slot]: { ...p.schedules[slot], address: e.target.value },
                            },
                          }))
                        }
                      />
                    </div>
                    <div>
                      <label className="label text-xs" htmlFor={`st-${slot}-maps`}>
                        Tautan Google Maps / Koordinat
                      </label>
                      <input
                        id={`st-${slot}-maps`}
                        type="text"
                        className="field !min-h-[42px] text-sm"
                        disabled={disabled}
                        value={item.mapsUrl}
                        placeholder="https://maps.app.goo.gl/... atau -2.9761, 104.7429"
                        onChange={(e) =>
                          onChange((p) => ({
                            ...p,
                            schedules: {
                              ...p.schedules,
                              [slot]: { ...p.schedules[slot], mapsUrl: e.target.value },
                            },
                          }))
                        }
                      />
                      <p className="mt-1 text-[11px] text-mute">
                        Otomatis menampilkan peta bergaya &amp; tombol arah Google Maps
                      </p>
                    </div>
                  </div>
                )}
              </div>
            )
          })}

          <div>
            <label className="label text-xs" htmlFor="st-dresscode">
              Dress Code (opsional)
            </label>
            <input
              id="st-dresscode"
              className="field !min-h-[44px] text-sm"
              disabled={disabled}
              value={config.schedules.dressCode}
              placeholder="Contoh: Formal Earth Tone / Batik Elegan"
              onChange={(e) =>
                onChange((p) => ({
                  ...p,
                  schedules: { ...p.schedules, dressCode: e.target.value },
                }))
              }
            />
          </div>
        </div>
      )}

      {/* ==================== VIDEO PERNIKAHAN (SELALU TERBUKA DI SEMUA TIER UNDANGAN) ==================== */}
      {target === 'video' && (
        <div className="space-y-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-canvas px-3.5 py-2.5 text-xs">
            <span className="flex items-center gap-1.5 font-bold text-ink">
              <Film size={14} className="text-primary-text" aria-hidden />
              Video Pernikahan
            </span>
            <span className="rounded-full bg-primary-bg px-2.5 py-0.5 text-[11px] font-bold text-primary-text">
              Embed + Unggah Langsung
            </span>
          </div>

          <div>
            <label className="label text-xs" htmlFor="st-video-heading">
              Judul Seksi Video
            </label>
            <input
              id="st-video-heading"
              className="field !min-h-[44px] text-sm"
              disabled={disabled}
              value={config.video.heading}
              onChange={(e) =>
                onChange((p) => ({ ...p, video: { ...p.video, heading: e.target.value } }))
              }
            />
          </div>

          <div>
            <label className="label text-xs" htmlFor="st-video-caption">
              Keterangan Singkat
            </label>
            <input
              id="st-video-caption"
              className="field !min-h-[44px] text-sm"
              disabled={disabled}
              value={config.video.caption}
              onChange={(e) =>
                onChange((p) => ({ ...p, video: { ...p.video, caption: e.target.value } }))
              }
            />
          </div>

          {/* Sumber Video */}
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              disabled={disabled}
              onClick={() =>
                onChange((p) => ({ ...p, video: { ...p.video, sourceType: 'embed' } }))
              }
              className={`min-h-[42px] rounded-xl border px-3 text-xs font-bold ${
                config.video.sourceType === 'embed'
                  ? 'border-primary-solid bg-primary-bg text-primary-text'
                  : 'border-line bg-surface text-ink hover:bg-subtle'
              }`}
            >
              Embed YouTube / Vimeo
            </button>
            <button
              type="button"
              disabled={disabled}
              onClick={() =>
                onChange((p) => ({ ...p, video: { ...p.video, sourceType: 'upload' } }))
              }
              className={`inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl border px-3 text-xs font-bold disabled:opacity-55 ${
                config.video.sourceType === 'upload'
                  ? 'border-primary-solid bg-primary-bg text-primary-text'
                  : 'border-line bg-surface text-ink hover:bg-subtle'
              }`}
            >
              <span>Unggah MP4 / WebM</span>
            </button>
          </div>

          {config.video.sourceType === 'embed' ? (
            <div className="space-y-2">
              <label className="label text-xs" htmlFor="st-video-embed">
                Tautan YouTube atau Vimeo
              </label>
              <input
                id="st-video-embed"
                type="url"
                className="field !min-h-[44px] text-sm"
                disabled={disabled}
                value={config.video.embedUrl}
                placeholder="https://youtu.be/... atau https://vimeo.com/..."
                onChange={(e) =>
                  onChange((p) => ({ ...p, video: { ...p.video, embedUrl: e.target.value } }))
                }
              />
              {config.video.embedUrl.trim() && (
                <p
                  className={`text-xs font-semibold ${
                    parsedEmbed ? 'text-primary-text' : 'text-warn-text'
                  }`}
                >
                  {parsedEmbed
                    ? `Tautan ${parsedEmbed.provider === 'youtube' ? 'YouTube (ramah privasi)' : 'Vimeo (DNT)'} valid dan siap diputar.`
                    : 'Gunakan tautan resmi YouTube atau Vimeo yang valid.'}
                </p>
              )}
            </div>
          ) : (
            <div className="space-y-2.5 rounded-2xl border border-line bg-canvas p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-xs font-bold text-ink">Unggah Video Langsung</p>
                  <p className="text-[11px] text-mute">Format MP4 atau WebM · Maksimal 50 MB</p>
                </div>
                <MediaUploadButton
                  eventId={eventId}
                  purpose="invitation_video"
                  accept="video/mp4,video/webm"
                  label={
                    assetLimitReached && !config.video.uploadedUrl
                      ? `Batas Aset (${maxAssets})`
                      : config.video.uploadedUrl
                        ? 'Ganti Video'
                        : 'Pilih Video'
                  }
                  disabled={disabled || (assetLimitReached && !config.video.uploadedUrl)}
                  onUploaded={(url) => {
                    onChange((p) => ({
                      ...p,
                      video: { ...p.video, sourceType: 'upload', uploadedUrl: url },
                    }))
                    onNotify('Video pernikahan berhasil diunggah')
                  }}
                  onError={handleUploadError}
                />
              </div>
              {config.video.uploadedUrl && (
                <div className="flex items-center justify-between gap-2 rounded-xl border border-line bg-surface px-3 py-2 text-xs">
                  <span className="inline-flex items-center gap-1.5 font-semibold text-primary-text">
                    <Check size={14} aria-hidden /> Video tersimpan
                  </span>
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() =>
                      onChange((p) => ({ ...p, video: { ...p.video, uploadedUrl: '' } }))
                    }
                    className="text-xs font-semibold text-absent-text"
                  >
                    Hapus
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* ==================== KISAH CINTA ==================== */}
      {target === 'story' && (
        <div className="space-y-3.5">
          <div>
            <label className="label text-xs" htmlFor="st-story-heading">
              Judul Seksi
            </label>
            <input
              id="st-story-heading"
              className="field !min-h-[44px] text-sm"
              disabled={disabled}
              value={config.story.heading}
              onChange={(e) =>
                onChange((p) => ({ ...p, story: { ...p.story, heading: e.target.value } }))
              }
            />
          </div>

          <div className="space-y-3">
            {config.story.items.map((item, idx) => (
              <div key={item.id} className="space-y-2.5 rounded-2xl border border-line bg-canvas p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-ink">Babak {idx + 1}</span>
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() =>
                      onChange((p) => ({
                        ...p,
                        story: {
                          ...p.story,
                          items: p.story.items.filter((x) => x.id !== item.id),
                        },
                      }))
                    }
                    className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-mute hover:bg-absent-bg hover:text-absent-text"
                    aria-label={`Hapus babak ${idx + 1}`}
                  >
                    <Trash2 size={14} aria-hidden />
                  </button>
                </div>

                <div className="grid grid-cols-1 gap-2 sm:grid-cols-[110px_minmax(0,1fr)]">
                  <input
                    className="field !min-h-[40px] text-xs"
                    disabled={disabled}
                    value={item.year}
                    placeholder="Tahun"
                    aria-label={`Tahun babak ${idx + 1}`}
                    onChange={(e) =>
                      onChange((p) => ({
                        ...p,
                        story: {
                          ...p.story,
                          items: p.story.items.map((x) =>
                            x.id === item.id ? { ...x, year: e.target.value } : x,
                          ),
                        },
                      }))
                    }
                  />
                  <input
                    className="field !min-h-[40px] text-xs"
                    disabled={disabled}
                    value={item.title}
                    placeholder="Judul momen"
                    aria-label={`Judul babak ${idx + 1}`}
                    onChange={(e) =>
                      onChange((p) => ({
                        ...p,
                        story: {
                          ...p.story,
                          items: p.story.items.map((x) =>
                            x.id === item.id ? { ...x, title: e.target.value } : x,
                          ),
                        },
                      }))
                    }
                  />
                </div>
                <textarea
                  rows={2}
                  className="field min-h-[64px] resize-y py-2 text-xs"
                  disabled={disabled}
                  value={item.narrative}
                  placeholder="Ceritakan momen berharga ini…"
                  onChange={(e) =>
                    onChange((p) => ({
                      ...p,
                      story: {
                        ...p.story,
                        items: p.story.items.map((x) =>
                          x.id === item.id ? { ...x, narrative: e.target.value } : x,
                        ),
                      },
                    }))
                  }
                />
              </div>
            ))}

            {config.story.items.length < 8 && (
              <button
                type="button"
                disabled={disabled}
                onClick={() =>
                  onChange((p) => ({
                    ...p,
                    story: {
                      ...p.story,
                      items: [
                        ...p.story.items,
                        {
                          id: makeItemId('story'),
                          year: '2026',
                          title: 'Babak Baru',
                          narrative: '',
                          photoUrl: '',
                        },
                      ],
                    },
                  }))
                }
                className="btn-soft !min-h-[42px] w-full text-xs font-bold"
              >
                <Plus size={14} aria-hidden /> Tambah Babak Kisah
              </button>
            )}
          </div>
        </div>
      )}

      {/* ==================== GALERI FOTO + KUOTA ASET X / Y ==================== */}
      {target === 'gallery' && (
        <div className="space-y-3.5">
          <div className="rounded-2xl border border-line bg-canvas p-3.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-ink">Batas Aset Media Undangan</span>
              <span
                className={`rounded-full px-2.5 py-0.5 text-xs font-bold tabular-nums ${
                  assetLimitReached
                    ? 'bg-warn-bg text-warn-text'
                    : 'bg-primary-bg text-primary-text'
                }`}
              >
                {isUnlimitedAssets
                  ? `${totalAssetCount} Aset · Unlimited`
                  : `${totalAssetCount} / ${maxAssets} Aset`}
              </span>
            </div>
            {!isUnlimitedAssets && (
              <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-subtle">
                <div
                  className={`h-full origin-left rounded-full transition-transform duration-200 ${
                    assetLimitReached ? 'bg-warn-text' : 'bg-primary-solid'
                  }`}
                  style={{ transform: `scaleX(${assetPct / 100})` }}
                />
              </div>
            )}
            <p className="mt-1.5 text-[11px] text-mute">
              Gambar otomatis dikompresi ke WebP (maks 1600px) agar cepat dibuka tamu di jaringan seluler.
            </p>
          </div>

          <div className="space-y-2.5">
            <div>
              <label className="label text-xs" htmlFor="st-gal-heading">
                Judul Galeri
              </label>
              <input
                id="st-gal-heading"
                className="field !min-h-[42px] text-sm"
                disabled={disabled}
                value={config.gallery.heading}
                onChange={(e) =>
                  onChange((p) => ({ ...p, gallery: { ...p.gallery, heading: e.target.value } }))
                }
              />
            </div>
            <div>
              <label className="label text-xs" htmlFor="st-gal-sub">
                Subjudul
              </label>
              <input
                id="st-gal-sub"
                className="field !min-h-[42px] text-sm"
                disabled={disabled}
                value={config.gallery.subtitle}
                onChange={(e) =>
                  onChange((p) => ({ ...p, gallery: { ...p.gallery, subtitle: e.target.value } }))
                }
              />
            </div>
          </div>

          <input
            ref={galleryMultiRef}
            type="file"
            accept="image/*"
            multiple
            className="sr-only"
            disabled={disabled || galleryBusy || assetLimitReached}
            onChange={(e) => void handleUploadGalleryFiles(e.target.files)}
          />

          <button
            type="button"
            disabled={disabled || galleryBusy || assetLimitReached}
            onClick={() => galleryMultiRef.current?.click()}
            className="btn-primary !min-h-[44px] w-full text-xs font-bold"
          >
            {galleryBusy ? (
              <Loader2 size={15} className="animate-spin" aria-hidden />
            ) : (
              <ImagePlus size={15} aria-hidden />
            )}
            <span>
              {galleryBusy
                ? `Mengunggah… ${galleryProgress}%`
                : assetLimitReached
                  ? `Batas Aset Penuh (${maxAssets} Aset)`
                  : isUnlimitedAssets
                    ? 'Unggah Foto Galeri (Unlimited)'
                    : `Unggah Foto Galeri (tersisa ${assetRemaining} aset)`}
            </span>
          </button>

          {config.gallery.photos.length > 0 && (
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
              {config.gallery.photos.map((photo, idx) => (
                <div
                  key={photo.id}
                  className="overflow-hidden rounded-xl border border-line bg-canvas"
                >
                  <div className="relative aspect-[4/5] bg-subtle">
                    <img
                      src={photo.url}
                      alt={photo.caption || `Foto ${idx + 1}`}
                      loading="lazy"
                      className="h-full w-full object-cover"
                    />
                    <button
                      type="button"
                      disabled={disabled}
                      onClick={() =>
                        onChange((p) => ({
                          ...p,
                          gallery: {
                            ...p.gallery,
                            photos: p.gallery.photos.filter((x) => x.id !== photo.id),
                          },
                        }))
                      }
                      aria-label={`Hapus foto ${idx + 1}`}
                      className="absolute right-1.5 top-1.5 flex h-7 w-7 items-center justify-center rounded-full bg-surface text-absent-text shadow-soft"
                    >
                      <Trash2 size={13} aria-hidden />
                    </button>
                  </div>
                  <input
                    className="w-full border-t border-line bg-surface px-2 py-1.5 text-[11px] text-ink placeholder:text-mute"
                    disabled={disabled}
                    value={photo.caption}
                    placeholder="Keterangan singkat…"
                    onChange={(e) =>
                      onChange((p) => ({
                        ...p,
                        gallery: {
                          ...p.gallery,
                          photos: p.gallery.photos.map((x) =>
                            x.id === photo.id ? { ...x, caption: e.target.value } : x,
                          ),
                        },
                      }))
                    }
                  />
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* ==================== KARTU QR HARI-H & RSVP ==================== */}
      {target === 'qr' && (
        <div className="space-y-3.5">
          <p className="rounded-xl bg-primary-bg px-3.5 py-2.5 text-xs font-semibold text-primary-text">
            {guestbookEnabled
              ? 'Terhubung otomatis dengan sistem Check-in & Meja NERO. Setiap tamu menerima QR personal, tombol Unduh PNG 1-ketuk, dan Online RSVP.'
              : 'Online RSVP aktif untuk seluruh tamu undangan. Kartu QR Check-in Hari-H disembunyikan karena acara tidak memakai modul Digital Guestbook.'}
          </p>
          <div>
            <label className="label text-xs" htmlFor="st-qr-heading">
              {guestbookEnabled ? 'Judul Kartu QR' : 'Judul Seksi Konfirmasi Kehadiran'}
            </label>
            <input
              id="st-qr-heading"
              className="field !min-h-[44px] text-sm"
              disabled={disabled}
              value={config.qr.heading}
              onChange={(e) => onChange((p) => ({ ...p, qr: { ...p.qr, heading: e.target.value } }))}
            />
          </div>
          {guestbookEnabled && (
            <div>
              <label className="label text-xs" htmlFor="st-qr-note">
                Instruksi Registrasi
              </label>
              <textarea
                id="st-qr-note"
                rows={2}
                className="field min-h-[72px] resize-y py-2 text-sm"
                disabled={disabled}
                value={config.qr.note}
                onChange={(e) => onChange((p) => ({ ...p, qr: { ...p.qr, note: e.target.value } }))}
              />
            </div>
          )}
        </div>
      )}

      {/* ==================== ALBUM ACARA ==================== */}
      {target === 'album' && (
        <div className="space-y-3.5">
          {!albumEnabled ? (
            <div className="rounded-2xl border border-amber-300/60 bg-amber-50/70 p-4 text-xs text-amber-900 dark:border-amber-500/40 dark:bg-amber-950/50 dark:text-amber-200">
              <div className="flex items-center gap-2 font-bold">
                <Lock size={14} aria-hidden />
                <span>Live Wedding Album · Paket Exclusive / Add-on</span>
              </div>
              <p className="mt-1 leading-relaxed opacity-90">
                Modul Live Wedding Album belum aktif pada paket acara ini — hubungi admin NERO untuk upgrade.
              </p>
            </div>
          ) : (
            <p className="rounded-xl bg-subtle px-3.5 py-2.5 text-xs text-mute">
              Kartu ini otomatis muncul ke tamu bila modul <strong className="text-ink">Album Acara</strong> aktif, mengarah ke <code className="font-mono">/a/:slug?invite=:token</code>.
            </p>
          )}
          <div>
            <label className="label text-xs" htmlFor="st-alb-heading">
              Judul Kartu Album
            </label>
            <input
              id="st-alb-heading"
              className="field !min-h-[44px] text-sm"
              disabled={disabled}
              value={config.album.heading}
              onChange={(e) =>
                onChange((p) => ({ ...p, album: { ...p.album, heading: e.target.value } }))
              }
            />
          </div>
          <div>
            <label className="label text-xs" htmlFor="st-alb-note">
              Deskripsi Ajakan
            </label>
            <textarea
              id="st-alb-note"
              rows={2}
              className="field min-h-[72px] resize-y py-2 text-sm"
              disabled={disabled}
              value={config.album.note}
              onChange={(e) =>
                onChange((p) => ({ ...p, album: { ...p.album, note: e.target.value } }))
              }
            />
          </div>
          <div>
            <label className="label text-xs" htmlFor="st-alb-cta">
              Label Tombol
            </label>
            <input
              id="st-alb-cta"
              className="field !min-h-[44px] text-sm"
              disabled={disabled}
              value={config.album.ctaLabel}
              onChange={(e) =>
                onChange((p) => ({ ...p, album: { ...p.album, ctaLabel: e.target.value } }))
              }
            />
          </div>
        </div>
      )}

      {/* ==================== AMPLOP DIGITAL / E-GIFT ==================== */}
      {target === 'gift' && !digitalGiftEnabled && (
        <div className="space-y-3 rounded-2xl border border-sky-300/70 bg-sky-50/75 p-4 text-xs text-sky-900 dark:border-sky-500/40 dark:bg-sky-950/55 dark:text-sky-200">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1 rounded-full bg-surface px-2.5 py-0.5 text-[10.5px] font-bold text-sky-800 shadow-soft dark:text-sky-200">
              <Lock size={11} aria-hidden />
              <span>Signature / Exclusive</span>
            </span>
            <p className="font-bold">Amplop Digital (Digital Gift)</p>
          </div>
          <p className="leading-relaxed opacity-90">
            Fitur Digital Gift (nomor rekening salin 1-ketuk, QRIS, dan alamat kirim kado) tersedia di paket{' '}
            <strong>Signature / Exclusive</strong> atau sebagai add-on — hubungi admin NERO untuk upgrade.
          </p>
        </div>
      )}
      {target === 'gift' && digitalGiftEnabled && (
        <div className="space-y-4">
          <div>
            <label className="label text-xs" htmlFor="st-gift-heading">
              Judul Seksi
            </label>
            <input
              id="st-gift-heading"
              className="field !min-h-[44px] text-sm"
              disabled={disabled}
              value={config.gift.heading}
              onChange={(e) =>
                onChange((p) => ({ ...p, gift: { ...p.gift, heading: e.target.value } }))
              }
            />
          </div>
          <div>
            <label className="label text-xs" htmlFor="st-gift-intro">
              Kalimat Pengantar
            </label>
            <textarea
              id="st-gift-intro"
              rows={2}
              className="field min-h-[72px] resize-y py-2 text-sm"
              disabled={disabled}
              value={config.gift.intro}
              onChange={(e) =>
                onChange((p) => ({ ...p, gift: { ...p.gift, intro: e.target.value } }))
              }
            />
          </div>

          {/* Daftar Rekening Bank */}
          <div className="space-y-2.5">
            <p className="text-xs font-bold text-ink">Rekening Bank / E-Wallet</p>
            {config.gift.accounts.map((acc, idx) => (
              <div key={acc.id} className="space-y-2 rounded-2xl border border-line bg-canvas p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-mute">Rekening #{idx + 1}</span>
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() =>
                      onChange((p) => ({
                        ...p,
                        gift: {
                          ...p.gift,
                          accounts: p.gift.accounts.filter((x) => x.id !== acc.id),
                        },
                      }))
                    }
                    className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-mute hover:bg-absent-bg hover:text-absent-text"
                    aria-label={`Hapus rekening ${idx + 1}`}
                  >
                    <Trash2 size={14} aria-hidden />
                  </button>
                </div>
                <div className="space-y-2">
                  <input
                    className="field !min-h-[40px] text-xs"
                    disabled={disabled}
                    value={acc.bankName}
                    placeholder="Nama Bank (mis. Bank BCA)"
                    onChange={(e) =>
                      onChange((p) => ({
                        ...p,
                        gift: {
                          ...p.gift,
                          accounts: p.gift.accounts.map((x) =>
                            x.id === acc.id ? { ...x, bankName: e.target.value } : x,
                          ),
                        },
                      }))
                    }
                  />
                  <input
                    className="field !min-h-[40px] font-mono text-xs"
                    disabled={disabled}
                    value={acc.accountNumber}
                    placeholder="Nomor Rekening"
                    onChange={(e) =>
                      onChange((p) => ({
                        ...p,
                        gift: {
                          ...p.gift,
                          accounts: p.gift.accounts.map((x) =>
                            x.id === acc.id ? { ...x, accountNumber: e.target.value } : x,
                          ),
                        },
                      }))
                    }
                  />
                  <input
                    className="field !min-h-[40px] text-xs"
                    disabled={disabled}
                    value={acc.accountHolder}
                    placeholder="Atas Nama (mis. Adinda Putri)"
                    onChange={(e) =>
                      onChange((p) => ({
                        ...p,
                        gift: {
                          ...p.gift,
                          accounts: p.gift.accounts.map((x) =>
                            x.id === acc.id ? { ...x, accountHolder: e.target.value } : x,
                          ),
                        },
                      }))
                    }
                  />
                </div>
              </div>
            ))}

            {config.gift.accounts.length < 6 && (
              <button
                type="button"
                disabled={disabled}
                onClick={() =>
                  onChange((p) => ({
                    ...p,
                    gift: {
                      ...p.gift,
                      accounts: [
                        ...p.gift.accounts,
                        {
                          id: makeItemId('bank'),
                          bankName: 'Bank BCA',
                          accountNumber: '',
                          accountHolder: '',
                        },
                      ],
                    },
                  }))
                }
                className="btn-soft !min-h-[40px] w-full text-xs font-bold"
              >
                <Plus size={14} aria-hidden /> Tambah Rekening
              </button>
            )}
          </div>

          {/* Unggah QRIS */}
          <div className="space-y-2.5 rounded-2xl border border-line bg-canvas p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-xs font-bold text-ink">Gambar QRIS (opsional)</p>
                <p className="text-[11px] text-mute">Tamu dapat mengetuk untuk memperbesar &amp; menyimpan QRIS.</p>
              </div>
              <div className="flex items-center gap-1.5">
                {config.gift.qrisImageUrl && (
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() =>
                      onChange((p) => ({ ...p, gift: { ...p.gift, qrisImageUrl: '' } }))
                    }
                    className="btn-soft !min-h-[36px] !px-2.5 text-xs text-absent-text"
                  >
                    <Trash2 size={13} aria-hidden />
                  </button>
                )}
                <MediaUploadButton
                  eventId={eventId}
                  purpose="invitation_qris"
                  accept="image/*"
                  label={config.gift.qrisImageUrl ? 'Ganti QRIS' : 'Unggah QRIS'}
                  disabled={disabled}
                  onUploaded={(url) => {
                    onChange((p) => ({ ...p, gift: { ...p.gift, qrisImageUrl: url } }))
                    onNotify('Gambar QRIS diunggah')
                  }}
                  onError={handleUploadError}
                />
              </div>
            </div>
            {config.gift.qrisImageUrl && (
              <img
                src={config.gift.qrisImageUrl}
                alt="Pratinjau QRIS"
                className="mx-auto max-h-36 rounded-xl bg-white p-2 object-contain"
              />
            )}
          </div>

          {/* Alamat kirim kado fisik */}
          <div className="space-y-2.5 rounded-2xl border border-line bg-canvas p-3.5">
            <p className="text-xs font-bold text-ink">Alamat Kirim Kado Fisik (opsional)</p>
            <input
              className="field !min-h-[40px] text-xs"
              disabled={disabled}
              value={config.gift.shippingRecipient}
              placeholder="Nama Penerima & No. HP"
              onChange={(e) =>
                onChange((p) => ({ ...p, gift: { ...p.gift, shippingRecipient: e.target.value } }))
              }
            />
            <textarea
              rows={2}
              className="field min-h-[64px] resize-y py-2 text-xs"
              disabled={disabled}
              value={config.gift.shippingAddress}
              placeholder="Alamat lengkap pengiriman kado…"
              onChange={(e) =>
                onChange((p) => ({ ...p, gift: { ...p.gift, shippingAddress: e.target.value } }))
              }
            />
          </div>
        </div>
      )}

      {/* ==================== UCAPAN & DOA ==================== */}
      {target === 'wishes' && (
        <div className="space-y-3.5">
          <p className="rounded-xl bg-primary-bg px-3.5 py-2.5 text-xs font-semibold text-primary-text">
            Terhubung langsung dengan moderasi 2-langkah NERO &amp; Balasan Pengantin di Portal Pengantin.
          </p>
          <div>
            <label className="label text-xs" htmlFor="st-wish-heading">
              Judul Seksi
            </label>
            <input
              id="st-wish-heading"
              className="field !min-h-[44px] text-sm"
              disabled={disabled}
              value={config.wishes.heading}
              onChange={(e) =>
                onChange((p) => ({ ...p, wishes: { ...p.wishes, heading: e.target.value } }))
              }
            />
          </div>
          <div>
            <label className="label text-xs" htmlFor="st-wish-sub">
              Keterangan Singkat
            </label>
            <textarea
              id="st-wish-sub"
              rows={2}
              className="field min-h-[72px] resize-y py-2 text-sm"
              disabled={disabled}
              value={config.wishes.subtitle}
              onChange={(e) =>
                onChange((p) => ({ ...p, wishes: { ...p.wishes, subtitle: e.target.value } }))
              }
            />
          </div>
        </div>
      )}

      {/* ==================== MUSIK LATAR ==================== */}
      {target === 'music' && (
        <StudioMusicPanel
          eventId={eventId}
          music={config.music}
          disabled={disabled}
          onChange={onChange}
          onNotify={onNotify}
        />
      )}
    </div>
  )
}
