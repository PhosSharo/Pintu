/**
 * Seksi 4 Panel Admin: Album & Layar TV
 * - Kartu 1-ketuk buka & salin tautan Layar Sapa TV + Layar Proyektor
 * - Unggah foto latar mempelai (1–8 foto) + urutan + interval slideshow Layar Sapa TV
 * - Pengaturan Album Acara (`AlbumHostSettings`, dimuat lazy)
 */
import { Suspense, lazy, useEffect, useMemo, useRef, useState, type DragEvent } from 'react'
import {
  Camera,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  ExternalLink,
  ImagePlus,
  Loader2,
  Monitor,
  Projector,
  Trash2,
  Tv,
  Upload,
} from 'lucide-react'
import {
  albumStorage,
  extractAlbumStoragePath,
  resolveWelcomeBackdropUrl,
} from '../../data/albumStorage'
import { updateEvent, useEvent, useEventId } from '../../data/repository'
import { getHostAlbumConfig } from '../album/albumApi'
import { processAlbumCover } from '../album/imagePipeline'
import { useCan } from '../../lib/permissions'
import {
  canUseWelcomeScreen,
  resolveEventEntitlements,
  resolveEventPackagePreset,
} from '../../lib/entitlements'
import { useToast } from '../../components/ui'
import AdminModuleUpgradeCard from './AdminModuleUpgradeCard'

const AlbumHostSettings = lazy(() => import('../album/AlbumHostSettings'))

const MAX_BACKDROP_PHOTOS = 8
const MAX_INPUT_BYTES = 20 * 1024 * 1024
const SLIDESHOW_PRESETS = [5, 8, 12, 20] as const

function makeUid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}

async function copyText(value: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(value)
      return true
    }
    const area = document.createElement('textarea')
    area.value = value
    area.style.position = 'fixed'
    area.style.opacity = '0'
    document.body.appendChild(area)
    area.select()
    const ok = document.execCommand('copy')
    area.remove()
    return ok
  } catch {
    return false
  }
}

function AlbumSettingsFallback() {
  return (
    <div
      className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1.25fr)_minmax(19rem,0.85fr)]"
      role="status"
      aria-label="Menyiapkan pengaturan Album Acara"
      aria-busy="true"
    >
      <div className="space-y-4">
        <div className="skeleton h-20 rounded-xl border border-line" />
        <div className="skeleton h-32 rounded-xl border border-line" />
        <div className="skeleton h-28 rounded-xl border border-line" />
      </div>
      <div className="skeleton h-[24rem] rounded-2xl border border-line" />
    </div>
  )
}

export default function AdminDisplayAlbumSection() {
  const event = useEvent()
  const eventId = useEventId()
  const canManageEvent = useCan('manage_event')
  const toast = useToast()

  const [albumSlug, setAlbumSlug] = useState<string | null>(null)
  const [copiedTarget, setCopiedTarget] = useState<'tv' | 'projector' | null>(null)
  const [flagBusy, setFlagBusy] = useState(false)

  // Latar Layar Sapa TV
  const [uploadingCount, setUploadingCount] = useState(0)
  const [backdropBusy, setBackdropBusy] = useState(false)
  const [backdropError, setBackdropError] = useState<string | null>(null)
  const [dragActive, setDragActive] = useState(false)

  const fileInputRef = useRef<HTMLInputElement>(null)
  const copyTimerRef = useRef<ReturnType<typeof setTimeout>>(undefined)

  useEffect(() => () => clearTimeout(copyTimerRef.current), [])

  useEffect(() => {
    if (!event?.id || !event.moduleFlags?.album) {
      setAlbumSlug(null)
      return
    }
    let cancelled = false
    void getHostAlbumConfig(event.id).then((res) => {
      if (cancelled) return
      if (res.ok) setAlbumSlug(res.data?.slug ?? null)
    })
    return () => {
      cancelled = true
    }
  }, [event?.id, event?.moduleFlags?.album])

  const origin = typeof window !== 'undefined' ? window.location.origin : ''
  const sapaPath = event ? `/sapa/${encodeURIComponent(event.id)}` : ''
  const sapaFullUrl = sapaPath && origin ? `${origin}${sapaPath}` : sapaPath
  const projectorPath = albumSlug ? `/a/${albumSlug}/layar` : ''
  const projectorFullUrl = projectorPath && origin ? `${origin}${projectorPath}` : projectorPath

  const backdrops = useMemo(() => event?.welcomeBackdropUrls ?? [], [event?.welcomeBackdropUrls])
  const slideshowSeconds = event?.welcomeSlideshowSeconds ?? 8
  const remainingSlots = Math.max(0, MAX_BACKDROP_PHOTOS - backdrops.length)

  if (!event) {
    return (
      <div className="mx-auto max-w-4xl">
        <div className="card p-6 text-center text-sm text-mute">
          Pilih atau buat acara terlebih dahulu di tab <strong className="text-ink">Acara</strong>.
        </div>
      </div>
    )
  }

  const entitlements = resolveEventEntitlements(event)
  const packagePreset = resolveEventPackagePreset(event)
  const welcomeEnabled = canUseWelcomeScreen(entitlements)
  const albumEntitled = entitlements.album
  const albumActive = albumEntitled && Boolean(event.moduleFlags?.album)

  const handleCopy = async (kind: 'tv' | 'projector', url: string) => {
    if (!url) return
    const ok = await copyText(url)
    if (!ok) {
      toast('Peramban menolak papan klip. Salin tautan secara manual.')
      return
    }
    setCopiedTarget(kind)
    clearTimeout(copyTimerRef.current)
    copyTimerRef.current = setTimeout(() => setCopiedTarget(null), 2000)
    toast(kind === 'tv' ? 'Link Layar Sapa TV disalin' : 'Link Layar Proyektor disalin')
  }

  const toggleAlbumModule = async () => {
    if (!eventId || flagBusy || !canManageEvent) return
    const nextActive = !albumActive
    setFlagBusy(true)
    const res = await updateEvent(eventId, {
      moduleFlags: {
        ...event.moduleFlags,
        album: nextActive,
      },
    })
    setFlagBusy(false)
    toast(
      res.ok
        ? nextActive
          ? 'Album Acara diaktifkan'
          : 'Album Acara dinonaktifkan'
        : res.message,
    )
  }

  const handleUploadBackdrops = async (files: FileList | File[] | null) => {
    if (!files || files.length === 0 || !eventId || !canManageEvent || backdropBusy) return
    if (remainingSlots <= 0) {
      setBackdropError(`Maksimal ${MAX_BACKDROP_PHOTOS} foto latar Layar Sapa TV.`)
      return
    }

    const validFiles = Array.from(files)
      .filter((f) => f.type.startsWith('image/') && f.size <= MAX_INPUT_BYTES)
      .slice(0, remainingSlots)

    if (validFiles.length === 0) {
      setBackdropError('Pilih berkas gambar (JPG, PNG, WebP) dengan ukuran maksimal 20 MB.')
      return
    }

    setBackdropError(null)
    setBackdropBusy(true)
    setUploadingCount(validFiles.length)

    const uploadedUrls: string[] = []
    const uploadedPaths: string[] = []
    let failedCount = 0

    try {
      for (const file of validFiles) {
        try {
          const processed = await processAlbumCover(file)
          const uploaded = await albumStorage.uploadWelcomeBackdrop({
            eventId,
            backdropId: makeUid(),
            blob: processed.blob,
            ext: processed.ext,
            contentType: processed.contentType,
          })
          uploadedUrls.push(uploaded.publicUrl)
          uploadedPaths.push(uploaded.path)
        } catch {
          failedCount += 1
        }
      }

      if (uploadedUrls.length === 0) {
        setBackdropError('Gagal mengunggah foto latar. Periksa koneksi lalu coba lagi.')
        return
      }

      const nextUrls = [...backdrops, ...uploadedUrls].slice(0, MAX_BACKDROP_PHOTOS)
      const res = await updateEvent(eventId, { welcomeBackdropUrls: nextUrls })
      if (!res.ok) {
        void albumStorage.deletePaths(uploadedPaths).catch(() => undefined)
        setBackdropError(res.message)
        return
      }

      toast(
        failedCount > 0
          ? `${uploadedUrls.length} foto latar disimpan (${failedCount} gagal)`
          : `${uploadedUrls.length} foto latar Layar Sapa TV disimpan`,
      )
    } finally {
      setBackdropBusy(false)
      setUploadingCount(0)
      if (fileInputRef.current) fileInputRef.current.value = ''
    }
  }

  const handleReorderBackdrop = async (index: number, direction: -1 | 1) => {
    if (!eventId || !canManageEvent || backdropBusy) return
    const target = index + direction
    if (target < 0 || target >= backdrops.length) return
    const next = backdrops.slice()
    const [moved] = next.splice(index, 1)
    next.splice(target, 0, moved)

    setBackdropBusy(true)
    const res = await updateEvent(eventId, { welcomeBackdropUrls: next })
    setBackdropBusy(false)
    if (!res.ok) toast(res.message)
  }

  const handleRemoveBackdrop = async (index: number) => {
    if (!eventId || !canManageEvent || backdropBusy) return
    const removed = backdrops[index]
    if (!removed) return
    const next = backdrops.filter((_, i) => i !== index)

    setBackdropBusy(true)
    const res = await updateEvent(eventId, { welcomeBackdropUrls: next })
    setBackdropBusy(false)
    if (!res.ok) {
      toast(res.message)
      return
    }

    const storagePath = extractAlbumStoragePath(removed)
    if (storagePath) {
      void albumStorage.deletePaths([storagePath]).catch(() => undefined)
    }
    toast('Foto latar dihapus')
  }

  const handleChangeInterval = async (seconds: number) => {
    if (!eventId || !canManageEvent || seconds === slideshowSeconds) return
    const res = await updateEvent(eventId, { welcomeSlideshowSeconds: seconds })
    if (!res.ok) {
      toast(res.message)
      return
    }
    toast(`Interval slideshow diubah ke ${seconds} detik`)
  }

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault()
    setDragActive(false)
    if (!canManageEvent || backdropBusy) return
    void handleUploadBackdrops(e.dataTransfer.files)
  }

  return (
    <div className="mx-auto max-w-5xl space-y-4 pb-6">
      {/* 1. Akses 1-Ketuk Layar Sapa TV & Layar Proyektor */}
      <section className="card min-w-0 p-5 sm:p-6">
        <div className="flex items-start gap-3">
          <span className="mt-0.5 flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-primary-bg text-primary-text">
            <Monitor size={20} aria-hidden />
          </span>
          <div className="min-w-0 flex-1">
            <h2 className="font-display text-2xl font-semibold text-ink">Layar Hari-H (TV &amp; Proyektor)</h2>
            <p className="mt-1 text-sm text-mute">
              Buka langsung di browser Smart TV, laptop HDMI, atau salin tautan untuk tim produksi.
            </p>
          </div>
        </div>

        <div className="mt-4 grid grid-cols-1 gap-3.5 md:grid-cols-2">
          {/* Kartu Layar Sapa TV */}
          {welcomeEnabled ? (
            <div className="flex flex-col justify-between gap-3.5 rounded-2xl border border-line bg-canvas p-4">
              <div className="flex items-start gap-3">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary-bg text-primary-text">
                  <Tv size={19} aria-hidden />
                </span>
                <div className="min-w-0">
                  <p className="text-base font-bold text-ink">Layar Sapa TV</p>
                  <p className="mt-0.5 text-xs leading-relaxed text-mute">
                    Menyambut setiap tamu yang check-in selama 15 detik di atas foto mempelai 16:9.
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <a
                  href={sapaPath}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="btn-primary !min-h-[44px] flex-1 !px-3.5 text-xs font-bold"
                >
                  <Tv size={15} aria-hidden />
                  <span>Buka Layar Sapa TV</span>
                  <ExternalLink size={13} aria-hidden />
                </a>
                <button
                  type="button"
                  onClick={() => void handleCopy('tv', sapaFullUrl)}
                  className={`!min-h-[44px] shrink-0 !px-3.5 text-xs font-bold ${
                    copiedTarget === 'tv' ? 'btn-tint' : 'btn-soft'
                  }`}
                >
                  {copiedTarget === 'tv' ? <Check size={14} aria-hidden /> : <Copy size={14} aria-hidden />}
                  <span>{copiedTarget === 'tv' ? 'Tersalin' : 'Salin Link TV'}</span>
                </button>
              </div>
            </div>
          ) : (
            <AdminModuleUpgradeCard
              compact
              moduleName="Layar Sapa / Welcome Screen"
              description="Menyambut tamu VIP & reguler secara otomatis di layar Smart TV saat check-in dengan slideshow foto mempelai."
              unlockRequirement="Tersedia di paket Guestbook Only, Full Suite, atau add-on Layar Sapa."
              currentPreset={packagePreset}
            />
          )}

          {/* Kartu Layar Proyektor */}
          {albumEntitled ? (
            <div className="flex flex-col justify-between gap-3.5 rounded-2xl border border-line bg-canvas p-4">
              <div className="flex items-start gap-3">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-subtle text-ink">
                  <Projector size={19} aria-hidden />
                </span>
                <div className="min-w-0">
                  <p className="text-base font-bold text-ink">Layar Proyektor (Album &amp; Wish)</p>
                  <p className="mt-0.5 text-xs leading-relaxed text-mute">
                    Dinding Polaroid foto tamu + Bubble Wish ucapan langsung untuk LED / proyektor ballroom.
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {albumActive && projectorPath ? (
                  <>
                    <a
                      href={projectorPath}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="btn-tint !min-h-[44px] flex-1 !px-3.5 text-xs font-bold"
                    >
                      <Projector size={15} aria-hidden />
                      <span>Buka Layar Proyektor</span>
                      <ExternalLink size={13} aria-hidden />
                    </a>
                    <button
                      type="button"
                      onClick={() => void handleCopy('projector', projectorFullUrl)}
                      className={`!min-h-[44px] shrink-0 !px-3.5 text-xs font-bold ${
                        copiedTarget === 'projector' ? 'btn-tint' : 'btn-soft'
                      }`}
                    >
                      {copiedTarget === 'projector' ? (
                        <Check size={14} aria-hidden />
                      ) : (
                        <Copy size={14} aria-hidden />
                      )}
                      <span>{copiedTarget === 'projector' ? 'Tersalin' : 'Salin Link'}</span>
                    </button>
                  </>
                ) : (
                  <span className="text-xs font-medium text-mute">
                    {albumActive
                      ? 'Menyiapkan tautan proyektor…'
                      : 'Aktifkan Album Acara di bawah untuk membuka Layar Proyektor.'}
                  </span>
                )}
              </div>
            </div>
          ) : (
            <AdminModuleUpgradeCard
              compact
              moduleName="Live Wedding Album & Proyektor"
              description="Ruang foto tamu live, moderasi galeri, serta tampilan dinding Polaroid & ucapan untuk layar proyektor ballroom."
              unlockRequirement="Tersedia di paket Invitation Exclusive, Full Suite, atau add-on Live Album."
              currentPreset={packagePreset}
            />
          )}
        </div>
      </section>

      {/* 2. Latar Layar Sapa TV (Foto / Slideshow Mempelai) */}
      {welcomeEnabled && (
      <section className="card min-w-0 space-y-4 p-5 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex min-w-0 flex-1 items-start gap-3">
            <span className="mt-0.5 flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-primary-bg text-primary-text">
              <ImagePlus size={20} aria-hidden />
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="font-display text-2xl font-semibold text-ink">Latar Layar Sapa TV</h2>
                <span className="rounded-full bg-subtle px-2.5 py-0.5 text-[11px] font-bold tabular-nums text-mute">
                  {backdrops.length} / {MAX_BACKDROP_PHOTOS} foto
                </span>
              </div>
              <p className="mt-1 text-sm text-mute">
                Unggah 1–{MAX_BACKDROP_PHOTOS} foto prewedding / mempelai lanskap 16:9. Jika kosong, Layar Sapa otomatis memakai foto sampul Album atau latar hijau-gelap NERO.
              </p>
            </div>
          </div>

          {/* Interval Slideshow */}
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-semibold text-mute">Ganti slide tiap</span>
            <div
              role="radiogroup"
              aria-label="Interval slideshow Layar Sapa TV"
              className="inline-flex items-center gap-1 rounded-xl border border-line bg-subtle p-1"
            >
              {SLIDESHOW_PRESETS.map((sec) => {
                const active = slideshowSeconds === sec
                return (
                  <button
                    key={sec}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    disabled={!canManageEvent}
                    onClick={() => void handleChangeInterval(sec)}
                    className={`min-h-[34px] rounded-lg px-2.5 text-xs font-bold tabular-nums transition-[transform,background-color,color] duration-150 active:scale-[0.97] disabled:opacity-50 ${
                      active
                        ? 'bg-surface text-primary-text shadow-soft'
                        : 'text-mute hover:text-ink'
                    }`}
                  >
                    {sec}d
                  </button>
                )
              })}
            </div>
          </div>
        </div>

        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          multiple
          className="sr-only"
          disabled={!canManageEvent || backdropBusy || remainingSlots === 0}
          onChange={(e) => void handleUploadBackdrops(e.target.files)}
        />

        {/* Grid Foto Latar */}
        {backdrops.length > 0 && (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {backdrops.map((rawUrl, index) => {
              const displayUrl = resolveWelcomeBackdropUrl(rawUrl)
              return (
                <div
                  key={`${rawUrl}-${index}`}
                  className="overflow-hidden rounded-2xl border border-line bg-canvas"
                >
                  <div className="relative aspect-[16/9] w-full overflow-hidden bg-subtle">
                    {displayUrl ? (
                      <img
                        src={displayUrl}
                        alt={`Foto latar Layar Sapa ${index + 1}`}
                        loading="lazy"
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <span className="flex h-full w-full items-center justify-center text-xs text-mute">
                        Foto {index + 1}
                      </span>
                    )}
                    <span className="absolute left-2 top-2 inline-flex h-6 min-w-[24px] items-center justify-center rounded-full bg-surface/90 px-2 text-[11px] font-bold tabular-nums text-ink ring-1 ring-line">
                      {index + 1}
                    </span>
                  </div>

                  {canManageEvent && (
                    <div className="flex items-center justify-between gap-1 border-t border-line bg-surface px-2 py-1.5">
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          disabled={index === 0 || backdropBusy}
                          onClick={() => void handleReorderBackdrop(index, -1)}
                          aria-label={`Geser foto ${index + 1} ke kiri`}
                          className="flex h-8 w-8 items-center justify-center rounded-lg text-mute hover:bg-subtle hover:text-ink disabled:opacity-30"
                        >
                          <ChevronLeft size={16} aria-hidden />
                        </button>
                        <button
                          type="button"
                          disabled={index === backdrops.length - 1 || backdropBusy}
                          onClick={() => void handleReorderBackdrop(index, 1)}
                          aria-label={`Geser foto ${index + 1} ke kanan`}
                          className="flex h-8 w-8 items-center justify-center rounded-lg text-mute hover:bg-subtle hover:text-ink disabled:opacity-30"
                        >
                          <ChevronRight size={16} aria-hidden />
                        </button>
                      </div>
                      <button
                        type="button"
                        disabled={backdropBusy}
                        onClick={() => void handleRemoveBackdrop(index)}
                        aria-label={`Hapus foto latar ${index + 1}`}
                        className="flex h-8 w-8 items-center justify-center rounded-lg text-mute hover:bg-absent-bg hover:text-absent-text disabled:opacity-40"
                      >
                        <Trash2 size={15} aria-hidden />
                      </button>
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        )}

        {/* Area Unggah */}
        {canManageEvent && remainingSlots > 0 && (
          <div
            onDragOver={(e) => {
              e.preventDefault()
              if (!backdropBusy) setDragActive(true)
            }}
            onDragLeave={() => setDragActive(false)}
            onDrop={handleDrop}
            className={`rounded-2xl border border-dashed p-5 text-center transition-[border-color,background-color] duration-150 ${
              dragActive
                ? 'border-primary-solid bg-primary-bg/45'
                : 'border-line bg-canvas hover:border-[var(--border-hover)]'
            }`}
          >
            <div className="flex flex-col items-center justify-center gap-2 sm:flex-row sm:gap-4">
              <div className="text-center sm:text-left">
                <p className="text-sm font-semibold text-ink">
                  {backdropBusy
                    ? `Mengunggah ${uploadingCount} foto latar…`
                    : 'Tambah Foto Mempelai untuk Latar TV'}
                </p>
                <p className="mt-0.5 text-xs text-mute">
                  Tersisa {remainingSlots} slot · disarankan foto mendatar (16:9), otomatis dikompresi.
                </p>
              </div>
              <button
                type="button"
                disabled={backdropBusy}
                onClick={() => fileInputRef.current?.click()}
                className="btn-soft !min-h-[42px] shrink-0 !px-4 text-xs font-bold"
              >
                {backdropBusy ? (
                  <Loader2 size={15} className="animate-spin" aria-hidden />
                ) : (
                  <Upload size={15} aria-hidden />
                )}
                <span>{backdropBusy ? 'Mengunggah…' : 'Pilih Foto Latar'}</span>
              </button>
            </div>
          </div>
        )}

        {backdropError && (
          <p role="alert" className="rounded-xl bg-warn-bg px-3.5 py-2.5 text-xs font-semibold text-warn-text">
            {backdropError}
          </p>
        )}
      </section>
      )}

      {/* 3. Pengaturan Album Acara */}
      {albumEntitled ? (
      <section className="card min-w-0 p-5 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex min-w-0 flex-1 items-start gap-3">
            <span
              className={`mt-0.5 flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl transition-colors duration-150 ${
                albumActive ? 'bg-primary-bg text-primary-text' : 'bg-subtle text-mute'
              }`}
            >
              <Camera size={21} aria-hidden />
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="font-display text-2xl font-semibold text-ink">Album Acara</h2>
                <span
                  className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                    albumActive ? 'bg-primary-bg text-primary-text' : 'bg-subtle text-mute'
                  }`}
                >
                  {albumActive ? 'Aktif' : 'Nonaktif'}
                </span>
              </div>
              <p className="mt-1 text-sm text-mute">
                Ruang foto bersama agar tamu dapat memotret dan mengunggah momen langsung lewat QR meja.
              </p>
            </div>
          </div>

          {canManageEvent && (
            <button
              type="button"
              role="switch"
              aria-checked={albumActive}
              aria-label="Aktifkan Album Acara"
              disabled={flagBusy}
              onClick={() => void toggleAlbumModule()}
              className={`relative inline-flex h-8 w-14 shrink-0 items-center rounded-full p-1 transition-[transform,background-color] duration-150 active:scale-[0.97] disabled:opacity-50 ${
                albumActive ? 'bg-primary-solid' : 'bg-line'
              }`}
            >
              <span
                className={`h-6 w-6 rounded-full bg-white shadow-soft transition-transform duration-150 ${
                  albumActive ? 'translate-x-6' : 'translate-x-0'
                }`}
              />
            </button>
          )}
        </div>

        {albumActive && (
          <div className="mt-5 border-t border-line pt-5">
            <Suspense fallback={<AlbumSettingsFallback />}>
              <AlbumHostSettings
                key={event.id}
                event={event}
                canManageEvent={canManageEvent}
                onSlugChange={setAlbumSlug}
              />
            </Suspense>
          </div>
        )}
      </section>
      ) : (
        <AdminModuleUpgradeCard
          compact
          moduleName="Live Wedding Album"
          description="Pengaturan galeri foto tamu, kode QR meja, tautan publik, dan unduh arsip foto."
          unlockRequirement="Tersedia di paket Invitation Exclusive, Full Suite, atau add-on Live Album."
          currentPreset={packagePreset}
        />
      )}
    </div>
  )
}
