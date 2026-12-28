/**
 * Komponen Bersama Undangan Digital NERO:
 * - RevealBlock (IntersectionObserver, GPU-composited)
 * - EditableSectionFrame (cincin seleksi + tombol cepat Naik/Turun/Sembunyikan di Studio Kanvas)
 * - CountdownBlock (+ tombol Simpan ke Kalender `.ics`)
 * - VideoBlock (facade YouTube/Vimeo ramah privasi lazy-load + `<video>` native)
 * - QrAccessCardBlock (Kartu Akses QR Hari-H NERO kontras tinggi + Unduh PNG)
 * - AlbumAcaraBlock (tautan `/a/:slug?invite=:token`)
 * - GiftBlock (rekening salin 1-ketuk, QRIS zoom modal, alamat kirim kado)
 * - WishesBlock (formulir moderasi + daftar ucapan + Balasan Pengantin)
 * - FloatingAudioButton & FloatingSectionDock (solid chrome, nol backdrop-blur)
 */
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from 'react'
import {
  ArrowDown,
  ArrowUp,
  Calendar,
  CalendarPlus,
  Camera,
  Check,
  Copy,
  Download,
  EyeOff,
  Gift,
  Heart,
  Loader2,
  MapPin,
  MessageSquareHeart,
  Music,
  Pause,
  Play,
  QrCode,
  Send,
  Users,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react'
import type { EventWish, InvitationVideoMode } from '../../data/types'
import type { PublicInvitationGuest } from '../../data/public-invitation'
import { downloadQrPassCard, drawQrToCanvas } from '../../lib/qrPassCard'
import { fullName } from '../../lib/guests'
import { formatDate, relativeTime } from '../../lib/format'
import {
  validateWishInput,
  WISH_AUTHOR_MAX_LENGTH,
  WISH_MESSAGE_MAX_LENGTH,
} from '../../lib/moderation'
import {
  downloadWeddingIcs,
  parseVideoEmbedUrl,
  sanitizeAssetUrl,
  sanitizeExternalHttpUrl,
  SECTION_LABELS,
  type InvitationSectionId,
  type InvitationStudioConfig,
  type StudioEditableTarget,
} from './schema'

/* ------------------------------ Tipe Tema Visual ------------------------------ */

export interface TemplateVisualTokens {
  isDark: boolean
  canvasBg: string
  surfaceBg: string
  elevatedBg: string
  inkColor: string
  mutedColor: string
  borderColor: string
  accentColor: string
  accentTextOnSolid: string
  accentSoftBg: string
  cardRadius: string
  /** Kelas ekstra opsional untuk Kartu QR (mis. bingkai emas VIP di Keraton 2.5D). */
  qrCardVariant?: 'editorial' | 'botanical' | 'royal-vip'
}

export interface InvitationTemplateProps {
  config: InvitationStudioConfig
  guest: PublicInvitationGuest
  eventName: string
  albumHref: string | null
  videoMode: InvitationVideoMode
  wishes: EventWish[]
  wishesLoading?: boolean
  onSubmitWish?: (input: {
    authorName: string
    message: string
  }) => Promise<{ ok: true } | { ok: false; message: string }>
  /** Mode kanvas edit Studio: klik seksi untuk memilih + toolbar Naik/Turun/Sembunyikan. */
  editMode?: boolean
  /** True ketika dirender di dalam frame pratinjau Studio (bukan halaman publik penuh). */
  previewInStudio?: boolean
  /** Paksa sampul terbuka (mis. saat mode edit kanvas agar semua seksi bisa diklik). */
  forceOpened?: boolean
  selectedTarget?: StudioEditableTarget | null
  onSelectTarget?: (target: StudioEditableTarget) => void
  onMoveSection?: (id: InvitationSectionId, dir: -1 | 1) => void
  onToggleSection?: (id: InvitationSectionId) => void
}

/* ------------------------------ Util Clipboard ------------------------------ */

async function copyTextSafe(value: string): Promise<boolean> {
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

/* ------------------------------ RevealBlock ------------------------------ */

export function RevealBlock({
  children,
  className = '',
  instant = false,
}: {
  children: ReactNode
  className?: string
  instant?: boolean
}) {
  const ref = useRef<HTMLDivElement>(null)
  const [visible, setVisible] = useState(instant)

  useEffect(() => {
    if (instant) {
      setVisible(true)
      return
    }
    const el = ref.current
    if (!el || typeof IntersectionObserver === 'undefined') {
      setVisible(true)
      return
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setVisible(true)
          observer.disconnect()
        }
      },
      { rootMargin: '0px 0px -48px 0px', threshold: 0.08 },
    )
    observer.observe(el)
    return () => observer.disconnect()
  }, [instant])

  return (
    <div ref={ref} className={`inv-reveal ${className}`} data-visible={visible ? 'true' : 'false'}>
      {children}
    </div>
  )
}

/* ------------------------- EditableSectionFrame ------------------------- */

export function EditableSectionFrame({
  id,
  editMode,
  selected,
  canMoveUp,
  canMoveDown,
  onSelect,
  onMove,
  onHide,
  children,
}: {
  id: InvitationSectionId
  editMode?: boolean
  selected?: boolean
  canMoveUp?: boolean
  canMoveDown?: boolean
  onSelect?: (id: StudioEditableTarget) => void
  onMove?: (id: InvitationSectionId, dir: -1 | 1) => void
  onHide?: (id: InvitationSectionId) => void
  children: ReactNode
}) {
  if (!editMode) {
    return (
      <div id={`inv-sec-${id}`} data-section={id}>
        {children}
      </div>
    )
  }

  const meta = SECTION_LABELS[id]

  return (
    <div
      id={`inv-sec-${id}`}
      data-section={id}
      data-selected={selected ? 'true' : 'false'}
      role="button"
      tabIndex={0}
      aria-label={`Sunting bagian ${meta.label}`}
      onClick={(e) => {
        e.stopPropagation()
        onSelect?.(id)
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          onSelect?.(id)
        }
      }}
      className="inv-edit-section cursor-pointer"
    >
      {selected && (
        <div
          className="sticky top-2 z-30 mx-2 flex items-center justify-between gap-1.5 rounded-xl border border-[#4E8A6E] bg-[#181E1B] px-2.5 py-1.5 text-[11px] font-bold text-white shadow-soft"
          onClick={(e) => e.stopPropagation()}
        >
          <span className="truncate">{meta.label}</span>
          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              disabled={!canMoveUp}
              onClick={() => onMove?.(id, -1)}
              aria-label={`Naikkan ${meta.label}`}
              title="Naik"
              className="inline-flex h-7 items-center gap-0.5 rounded-lg bg-white/10 px-2 text-[11px] font-semibold text-white hover:bg-white/20 disabled:opacity-35"
            >
              <ArrowUp size={12} aria-hidden /> Naik
            </button>
            <button
              type="button"
              disabled={!canMoveDown}
              onClick={() => onMove?.(id, 1)}
              aria-label={`Turunkan ${meta.label}`}
              title="Turun"
              className="inline-flex h-7 items-center gap-0.5 rounded-lg bg-white/10 px-2 text-[11px] font-semibold text-white hover:bg-white/20 disabled:opacity-35"
            >
              <ArrowDown size={12} aria-hidden /> Turun
            </button>
            <button
              type="button"
              onClick={() => onHide?.(id)}
              aria-label={`Sembunyikan ${meta.label}`}
              title="Sembunyikan"
              className="inline-flex h-7 items-center gap-0.5 rounded-lg bg-white/10 px-2 text-[11px] font-semibold text-[#F89696] hover:bg-white/20"
            >
              <EyeOff size={12} aria-hidden /> Sembunyikan
            </button>
          </div>
        </div>
      )}
      <div className={selected ? 'pointer-events-none select-none' : 'pointer-events-none select-none'}>
        {children}
      </div>
    </div>
  )
}

/* ----------------------------- CountdownBlock ----------------------------- */

function computeRemaining(targetIso: string): {
  days: number
  hours: number
  minutes: number
  seconds: number
  passed: boolean
  valid: boolean
} {
  const ts = Date.parse(targetIso)
  if (Number.isNaN(ts)) {
    return { days: 0, hours: 0, minutes: 0, seconds: 0, passed: false, valid: false }
  }
  const diff = ts - Date.now()
  if (diff <= 0) {
    return { days: 0, hours: 0, minutes: 0, seconds: 0, passed: true, valid: true }
  }
  const totalSec = Math.floor(diff / 1000)
  const days = Math.floor(totalSec / 86400)
  const hours = Math.floor((totalSec % 86400) / 3600)
  const minutes = Math.floor((totalSec % 3600) / 60)
  const seconds = totalSec % 60
  return { days, hours, minutes, seconds, passed: false, valid: true }
}

export function CountdownBlock({
  config,
  tokens,
  editMode,
}: {
  config: InvitationStudioConfig
  tokens: TemplateVisualTokens
  editMode?: boolean
}) {
  const [rem, setRem] = useState(() => computeRemaining(config.countdown.targetIso))
  const [icsSaved, setIcsSaved] = useState(false)

  useEffect(() => {
    setRem(computeRemaining(config.countdown.targetIso))
    const timer = window.setInterval(() => {
      setRem(computeRemaining(config.countdown.targetIso))
    }, 1000)
    return () => window.clearInterval(timer)
  }, [config.countdown.targetIso])

  const boxes = [
    { label: 'Hari', value: rem.days },
    { label: 'Jam', value: rem.hours },
    { label: 'Menit', value: rem.minutes },
    { label: 'Detik', value: rem.seconds },
  ]

  const handleSaveCalendar = () => {
    if (editMode) return
    const ok = downloadWeddingIcs({
      title: config.countdown.calendarTitle || `Pernikahan ${config.cover.title}`,
      startIso: config.countdown.targetIso,
      location: config.countdown.calendarLocation,
      description: config.countdown.calendarDescription,
    })
    if (ok) {
      setIcsSaved(true)
      window.setTimeout(() => setIcsSaved(false), 2600)
    }
  }

  return (
    <div className="space-y-4 text-center">
      {rem.passed ? (
        <p
          className="rounded-2xl border px-4 py-3 text-sm font-semibold"
          style={{
            backgroundColor: tokens.accentSoftBg,
            borderColor: tokens.borderColor,
            color: tokens.inkColor,
          }}
        >
          Hari bahagia telah tiba — sampai jumpa di lokasi acara.
        </p>
      ) : (
        <div className="grid grid-cols-4 gap-2">
          {boxes.map((b) => (
            <div
              key={b.label}
              className="border px-2 py-3 text-center"
              style={{
                backgroundColor: tokens.elevatedBg,
                borderColor: tokens.borderColor,
                borderRadius: tokens.cardRadius,
              }}
            >
              <p
                className="inv-heading text-2xl font-semibold tabular-nums leading-none"
                style={{ color: tokens.accentColor }}
              >
                {String(b.value).padStart(2, '0')}
              </p>
              <p
                className="mt-1.5 text-[11px] font-semibold"
                style={{ color: tokens.mutedColor }}
              >
                {b.label}
              </p>
            </div>
          ))}
        </div>
      )}

      {rem.valid && (
        <button
          type="button"
          onClick={handleSaveCalendar}
          className="inv-press inline-flex min-h-[44px] items-center justify-center gap-2 border px-5 text-xs font-bold"
          style={{
            backgroundColor: tokens.surfaceBg,
            borderColor: tokens.accentColor,
            color: tokens.accentColor,
            borderRadius: '9999px',
          }}
        >
          {icsSaved ? <Check size={15} aria-hidden /> : <CalendarPlus size={15} aria-hidden />}
          <span>{icsSaved ? 'Berhasil diunduh (.ics)' : 'Simpan ke Kalender (.ics)'}</span>
        </button>
      )}
    </div>
  )
}

/* ------------------------------- VideoBlock ------------------------------- */

export function VideoBlock({
  config,
  videoMode,
  tokens,
  editMode,
}: {
  config: InvitationStudioConfig
  videoMode: InvitationVideoMode
  tokens: TemplateVisualTokens
  editMode?: boolean
}) {
  const [playingEmbed, setPlayingEmbed] = useState(false)

  const parsedEmbed = useMemo(
    () => parseVideoEmbedUrl(config.video.embedUrl),
    [config.video.embedUrl],
  )
  const safeUploadedUrl = useMemo(
    () => sanitizeAssetUrl(config.video.uploadedUrl),
    [config.video.uploadedUrl],
  )
  const safePoster = useMemo(
    () => sanitizeAssetUrl(config.video.posterUrl) || sanitizeAssetUrl(config.cover.heroPhotoUrl),
    [config.video.posterUrl, config.cover.heroPhotoUrl],
  )

  useEffect(() => {
    setPlayingEmbed(false)
  }, [config.video.embedUrl, config.video.sourceType])

  if (videoMode === 'none') {
    if (!editMode) return null
    return (
      <div
        className="border border-dashed px-4 py-6 text-center text-xs"
        style={{
          borderColor: tokens.borderColor,
          color: tokens.mutedColor,
          borderRadius: tokens.cardRadius,
        }}
      >
        Fitur video dinonaktifkan pada paket acara saat ini.
      </div>
    )
  }

  const useUploaded =
    videoMode === 'embed_and_upload' &&
    config.video.sourceType === 'upload' &&
    Boolean(safeUploadedUrl)

  if (useUploaded && safeUploadedUrl) {
    return (
      <div
        className="overflow-hidden border"
        style={{
          borderColor: tokens.borderColor,
          borderRadius: tokens.cardRadius,
          backgroundColor: '#0A0D0C',
        }}
      >
        <video
          src={safeUploadedUrl}
          poster={safePoster ?? undefined}
          controls
          playsInline
          preload="metadata"
          className="aspect-video w-full object-cover"
        />
      </div>
    )
  }

  if (parsedEmbed) {
    const facadeThumb = safePoster || parsedEmbed.thumbnailUrl
    return (
      <div
        className="relative aspect-video w-full overflow-hidden border"
        style={{
          borderColor: tokens.borderColor,
          borderRadius: tokens.cardRadius,
          backgroundColor: '#121514',
        }}
      >
        {playingEmbed && !editMode ? (
          <iframe
            src={parsedEmbed.embedUrl}
            title={config.video.heading || 'Video Pernikahan'}
            className="h-full w-full border-0"
            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
            allowFullScreen
            referrerPolicy="strict-origin-when-cross-origin"
          />
        ) : (
          <button
            type="button"
            onClick={() => !editMode && setPlayingEmbed(true)}
            aria-label="Putar video pernikahan"
            className="inv-press group relative flex h-full w-full items-center justify-center overflow-hidden text-left"
          >
            {facadeThumb && (
              <img
                src={facadeThumb}
                alt={config.video.heading || 'Cuplikan video pernikahan'}
                loading="lazy"
                className="h-full w-full object-cover opacity-80 transition-transform duration-300 group-hover:scale-[1.03]"
              />
            )}
            <div
              className="absolute inset-0"
              style={{
                background:
                  'linear-gradient(180deg, rgb(0 0 0 / 0.15) 0%, rgb(0 0 0 / 0.58) 100%)',
              }}
            />
            <span
              className="relative flex h-16 w-16 items-center justify-center rounded-full shadow-soft"
              style={{
                backgroundColor: tokens.accentColor,
                color: tokens.accentTextOnSolid,
              }}
            >
              <Play size={24} className="translate-x-0.5" fill="currentColor" aria-hidden />
            </span>
            <span className="absolute bottom-3 left-3 right-3 flex items-center justify-between text-[11px] font-semibold text-white/90">
              <span>Ketuk untuk memutar</span>
              <span className="rounded-full bg-black/55 px-2.5 py-0.5 text-[10px] uppercase tracking-wider">
                {parsedEmbed.provider === 'youtube' ? 'YouTube' : 'Vimeo'}
              </span>
            </span>
          </button>
        )}
      </div>
    )
  }

  if (!editMode) return null

  return (
    <div
      className="border border-dashed px-4 py-7 text-center text-xs"
      style={{
        borderColor: tokens.borderColor,
        color: tokens.mutedColor,
        borderRadius: tokens.cardRadius,
      }}
    >
      Tempel tautan YouTube/Vimeo{videoMode === 'embed_and_upload' ? ' atau unggah MP4/WebM' : ''} di panel inspektor.
    </div>
  )
}

/* ----------------------------- QrAccessCardBlock ----------------------------- */

export function QrAccessCardBlock({
  config,
  guest,
  eventName,
  tokens,
  editMode,
}: {
  config: InvitationStudioConfig
  guest: PublicInvitationGuest
  eventName: string
  tokens: TemplateVisualTokens
  editMode?: boolean
}) {
  const qrCanvasRef = useRef<HTMLCanvasElement>(null)
  const [downloaded, setDownloaded] = useState(false)
  const timerRef = useRef<number | null>(null)

  const displayPax = useMemo(() => {
    if (guest.rsvpStatus === 'attending' && guest.rsvpPax) return guest.rsvpPax
    return Math.max(1, guest.peopleInvited)
  }, [guest])

  useEffect(() => {
    const canvas = qrCanvasRef.current
    if (!canvas) return
    drawQrToCanvas(canvas, `pintu:${guest.inviteToken}`, {
      modulePx: 6,
      padModules: 2,
      dark: '#141414',
      light: '#FFFFFF',
    })
  }, [guest.inviteToken])

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current)
    }
  }, [])

  const coupleTitle = config.cover.title.trim() || eventName
  const guestDisplay = fullName(guest)
  const isVipCard = tokens.qrCardVariant === 'royal-vip'

  const handleDownload = () => {
    if (editMode) return
    const primarySchedule = config.schedules.resepsi.enabled
      ? config.schedules.resepsi
      : config.schedules.akad
    downloadQrPassCard({
      inviteToken: guest.inviteToken,
      guestTitle: guest.title,
      guestName: guest.name,
      pax: displayPax,
      tableName: guest.tableName,
      coupleNames: coupleTitle,
      eventDate: config.cover.dateLabel || primarySchedule.dateLabel || undefined,
      venueName: primarySchedule.venueName || undefined,
    })
    setDownloaded(true)
    if (timerRef.current !== null) window.clearTimeout(timerRef.current)
    timerRef.current = window.setTimeout(() => setDownloaded(false), 3000)
  }

  return (
    <div
      className="relative overflow-hidden border"
      style={{
        backgroundColor: isVipCard ? '#121D19' : tokens.surfaceBg,
        borderColor: isVipCard ? tokens.accentColor : tokens.borderColor,
        borderRadius: tokens.cardRadius,
      }}
    >
      {/* Pita aksen atas */}
      <div
        className="h-1.5 w-full"
        style={{ backgroundColor: tokens.accentColor }}
        aria-hidden
      />

      {isVipCard && (
        <>
          <span
            aria-hidden
            className="pointer-events-none absolute left-3 top-4 h-4 w-4 border-l-2 border-t-2"
            style={{ borderColor: tokens.accentColor }}
          />
          <span
            aria-hidden
            className="pointer-events-none absolute right-3 top-4 h-4 w-4 border-r-2 border-t-2"
            style={{ borderColor: tokens.accentColor }}
          />
          <span
            aria-hidden
            className="pointer-events-none absolute bottom-3 left-3 h-4 w-4 border-b-2 border-l-2"
            style={{ borderColor: tokens.accentColor }}
          />
          <span
            aria-hidden
            className="pointer-events-none absolute bottom-3 right-3 h-4 w-4 border-b-2 border-r-2"
            style={{ borderColor: tokens.accentColor }}
          />
        </>
      )}

      <div className="px-5 py-6 text-center">
        <div
          className="inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[11px] font-bold"
          style={{
            backgroundColor: tokens.accentSoftBg,
            color: tokens.accentColor,
          }}
        >
          <QrCode size={13} aria-hidden />
          <span>{isVipCard ? 'VIP Boarding Pass · Hari-H' : config.qr.heading}</span>
        </div>

        <h3
          className="inv-heading mt-3 text-xl font-semibold leading-snug"
          style={{ color: tokens.inkColor }}
        >
          {guestDisplay}
        </h3>

        <div className="mt-2.5 flex flex-wrap items-center justify-center gap-2">
          <span
            className="inline-flex items-center gap-1 rounded-full border px-3 py-0.5 text-xs font-bold tabular-nums"
            style={{
              backgroundColor: tokens.elevatedBg,
              borderColor: tokens.borderColor,
              color: tokens.inkColor,
            }}
          >
            <Users size={12} aria-hidden />
            {displayPax} orang
          </span>
          {guest.tableName && (
            <span
              className="inline-flex items-center rounded-full px-3 py-0.5 text-xs font-bold"
              style={{
                backgroundColor: tokens.accentSoftBg,
                color: tokens.accentColor,
              }}
            >
              Meja {guest.tableName}
            </span>
          )}
        </div>

        {/* Perforasi tiket */}
        <div className="my-5 flex items-center" aria-hidden>
          <span
            className="-ml-8 h-5 w-5 shrink-0 rounded-full border"
            style={{ backgroundColor: tokens.canvasBg, borderColor: tokens.borderColor }}
          />
          <div
            className="mx-2 flex-1 border-t border-dashed"
            style={{ borderColor: tokens.borderColor }}
          />
          <span
            className="-mr-8 h-5 w-5 shrink-0 rounded-full border"
            style={{ backgroundColor: tokens.canvasBg, borderColor: tokens.borderColor }}
          />
        </div>

        {/* Inset QR PUTIH MURNI kontras tinggi agar pemindai ballroom selalu <100ms */}
        <div className="mx-auto inline-block rounded-2xl border-2 border-white bg-white p-3 shadow-soft">
          <canvas
            ref={qrCanvasRef}
            className="mx-auto block max-w-full rounded-md"
            style={{ imageRendering: 'pixelated' }}
            aria-label="Kode QR kehadiran tamu"
          />
        </div>

        <p
          className="mt-3 font-mono text-xs font-bold tracking-[0.14em]"
          style={{ color: tokens.inkColor }}
        >
          KODE: {guest.inviteToken}
        </p>
        <p
          className="mx-auto mt-1 max-w-[280px] text-xs leading-relaxed"
          style={{ color: tokens.mutedColor }}
        >
          {config.qr.note}
        </p>

        <button
          type="button"
          onClick={handleDownload}
          className="inv-press mt-4 inline-flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl px-4 text-xs font-bold"
          style={{
            backgroundColor: tokens.accentColor,
            color: tokens.accentTextOnSolid,
          }}
        >
          {downloaded ? <Check size={16} aria-hidden /> : <Download size={16} aria-hidden />}
          <span>{downloaded ? 'Kartu QR Tersimpan (PNG)' : 'Unduh / Simpan Kartu QR (PNG)'}</span>
        </button>
      </div>
    </div>
  )
}

/* ----------------------------- AlbumAcaraBlock ----------------------------- */

export function AlbumAcaraBlock({
  config,
  albumHref,
  tokens,
  editMode,
}: {
  config: InvitationStudioConfig
  albumHref: string | null
  tokens: TemplateVisualTokens
  editMode?: boolean
}) {
  if (!albumHref && !editMode) return null

  return (
    <div
      className="border p-5"
      style={{
        backgroundColor: tokens.surfaceBg,
        borderColor: tokens.borderColor,
        borderRadius: tokens.cardRadius,
      }}
    >
      <div className="flex items-start gap-3.5">
        <span
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl"
          style={{
            backgroundColor: tokens.accentSoftBg,
            color: tokens.accentColor,
          }}
        >
          <Camera size={20} aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <h3
            className="inv-heading text-lg font-semibold leading-tight"
            style={{ color: tokens.inkColor }}
          >
            {config.album.heading}
          </h3>
          <p
            className="mt-1 text-xs leading-relaxed"
            style={{ color: tokens.mutedColor }}
          >
            {config.album.note}
          </p>
        </div>
      </div>

      {albumHref ? (
        <a
          href={editMode ? undefined : albumHref}
          onClick={(e) => {
            if (editMode) e.preventDefault()
          }}
          className="inv-press mt-4 inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border px-4 text-xs font-bold"
          style={{
            backgroundColor: tokens.accentSoftBg,
            borderColor: tokens.borderColor,
            color: tokens.accentColor,
          }}
        >
          <Camera size={15} aria-hidden />
          <span>{config.album.ctaLabel}</span>
        </a>
      ) : (
        <p className="mt-3 text-[11px]" style={{ color: tokens.mutedColor }}>
          Tautan otomatis aktif ketika modul Album Acara dinyalakan.
        </p>
      )}
    </div>
  )
}

/* -------------------------------- GiftBlock -------------------------------- */

export function GiftBlock({
  config,
  tokens,
  editMode,
}: {
  config: InvitationStudioConfig
  tokens: TemplateVisualTokens
  editMode?: boolean
}) {
  const [copiedId, setCopiedId] = useState<string | null>(null)
  const [qrisZoomOpen, setQrisZoomOpen] = useState(false)
  const safeQris = sanitizeAssetUrl(config.gift.qrisImageUrl)

  const hasAnyGift =
    config.gift.accounts.length > 0 ||
    Boolean(safeQris) ||
    Boolean(config.gift.shippingAddress.trim())

  if (!hasAnyGift && !editMode) return null

  const handleCopy = async (id: string, value: string) => {
    if (editMode || !value.trim()) return
    const ok = await copyTextSafe(value.trim())
    if (ok) {
      setCopiedId(id)
      window.setTimeout(() => setCopiedId((curr) => (curr === id ? null : curr)), 2200)
    }
  }

  return (
    <div className="space-y-3.5">
      {config.gift.intro && (
        <p
          className="text-center text-xs leading-relaxed"
          style={{ color: tokens.mutedColor }}
        >
          {config.gift.intro}
        </p>
      )}

      {!hasAnyGift && editMode && (
        <div
          className="border border-dashed px-4 py-6 text-center text-xs"
          style={{
            borderColor: tokens.borderColor,
            color: tokens.mutedColor,
            borderRadius: tokens.cardRadius,
          }}
        >
          Tambahkan nomor rekening bank, gambar QRIS, atau alamat kirim kado di panel inspektor.
        </div>
      )}

      {config.gift.accounts.map((acc) => {
        const isCopied = copiedId === acc.id
        return (
          <div
            key={acc.id}
            className="border p-4"
            style={{
              backgroundColor: tokens.surfaceBg,
              borderColor: tokens.borderColor,
              borderRadius: tokens.cardRadius,
            }}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p
                  className="text-[11px] font-bold uppercase tracking-[0.14em]"
                  style={{ color: tokens.accentColor }}
                >
                  {acc.bankName || 'Transfer Bank'}
                </p>
                <p
                  className="mt-1 font-mono text-base font-bold tracking-wider tabular-nums [overflow-wrap:anywhere]"
                  style={{ color: tokens.inkColor }}
                >
                  {acc.accountNumber}
                </p>
                {acc.accountHolder && (
                  <p className="mt-0.5 text-xs" style={{ color: tokens.mutedColor }}>
                    a.n. {acc.accountHolder}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => void handleCopy(acc.id, acc.accountNumber)}
                className="inv-press inline-flex min-h-[38px] shrink-0 items-center gap-1.5 rounded-xl border px-3 text-xs font-bold"
                style={{
                  backgroundColor: isCopied ? tokens.accentColor : tokens.accentSoftBg,
                  borderColor: tokens.borderColor,
                  color: isCopied ? tokens.accentTextOnSolid : tokens.accentColor,
                }}
              >
                {isCopied ? <Check size={14} aria-hidden /> : <Copy size={14} aria-hidden />}
                <span>{isCopied ? 'Tersalin' : 'Salin'}</span>
              </button>
            </div>
          </div>
        )
      })}

      {safeQris && (
        <div
          className="border p-4 text-center"
          style={{
            backgroundColor: tokens.surfaceBg,
            borderColor: tokens.borderColor,
            borderRadius: tokens.cardRadius,
          }}
        >
          <p
            className="text-xs font-bold uppercase tracking-[0.14em]"
            style={{ color: tokens.accentColor }}
          >
            {config.gift.qrisLabel || 'Pindai QRIS'}
          </p>
          <button
            type="button"
            onClick={() => !editMode && setQrisZoomOpen(true)}
            className="inv-press mx-auto mt-3 block overflow-hidden rounded-2xl border border-white bg-white p-2.5 shadow-soft"
          >
            <img
              src={safeQris}
              alt={config.gift.qrisLabel || 'Kode QRIS Amplop Digital'}
              loading="lazy"
              className="mx-auto max-h-56 w-auto rounded-lg object-contain"
            />
          </button>
          <p className="mt-2 text-[11px]" style={{ color: tokens.mutedColor }}>
            Ketuk gambar untuk memperbesar QRIS
          </p>
        </div>
      )}

      {config.gift.shippingAddress.trim() && (
        <div
          className="border p-4"
          style={{
            backgroundColor: tokens.surfaceBg,
            borderColor: tokens.borderColor,
            borderRadius: tokens.cardRadius,
          }}
        >
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p
                className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-[0.14em]"
                style={{ color: tokens.accentColor }}
              >
                <Gift size={13} aria-hidden /> Kirim Kado Fisik
              </p>
              {config.gift.shippingRecipient && (
                <p className="mt-1 text-xs font-bold" style={{ color: tokens.inkColor }}>
                  {config.gift.shippingRecipient}
                </p>
              )}
              <p
                className="mt-0.5 whitespace-pre-line text-xs leading-relaxed"
                style={{ color: tokens.mutedColor }}
              >
                {config.gift.shippingAddress}
              </p>
            </div>
            <button
              type="button"
              onClick={() =>
                void handleCopy(
                  'shipping',
                  [config.gift.shippingRecipient, config.gift.shippingAddress]
                    .filter(Boolean)
                    .join(' — '),
                )
              }
              className="inv-press inline-flex min-h-[36px] shrink-0 items-center gap-1 rounded-xl border px-2.5 text-xs font-bold"
              style={{
                backgroundColor: copiedId === 'shipping' ? tokens.accentColor : tokens.accentSoftBg,
                borderColor: tokens.borderColor,
                color: copiedId === 'shipping' ? tokens.accentTextOnSolid : tokens.accentColor,
              }}
            >
              {copiedId === 'shipping' ? <Check size={13} aria-hidden /> : <Copy size={13} aria-hidden />}
              <span>{copiedId === 'shipping' ? 'Tersalin' : 'Salin'}</span>
            </button>
          </div>
        </div>
      )}

      {qrisZoomOpen && safeQris && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Perbesar QRIS"
          className="fixed inset-0 z-[90] flex items-center justify-center bg-black/80 p-5"
          onClick={() => setQrisZoomOpen(false)}
        >
          <div
            className="relative max-w-sm rounded-3xl bg-white p-4 text-center shadow-soft"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => setQrisZoomOpen(false)}
              aria-label="Tutup pratinjau QRIS"
              className="absolute right-3 top-3 flex h-9 w-9 items-center justify-center rounded-full bg-neutral-100 text-neutral-800"
            >
              <X size={18} aria-hidden />
            </button>
            <img
              src={safeQris}
              alt="Kode QRIS"
              className="mx-auto max-h-[70dvh] w-auto rounded-xl object-contain"
            />
            <a
              href={safeQris}
              download="qris-amplop-digital.webp"
              target="_blank"
              rel="noopener noreferrer"
              className="mt-3 inline-flex min-h-[42px] w-full items-center justify-center gap-2 rounded-xl bg-neutral-900 px-4 text-xs font-bold text-white"
            >
              <Download size={15} aria-hidden /> Simpan Gambar QRIS
            </a>
          </div>
        </div>
      )}
    </div>
  )
}

/* ------------------------------- WishesBlock ------------------------------- */

function formatWishAge(iso: string): string {
  const rel = relativeTime(iso)
  if (rel) return rel
  return formatDate(iso.slice(0, 10)) || ''
}

export function WishesBlock({
  config,
  guest,
  wishes,
  wishesLoading,
  onSubmitWish,
  tokens,
  editMode,
}: {
  config: InvitationStudioConfig
  guest: PublicInvitationGuest
  wishes: EventWish[]
  wishesLoading?: boolean
  onSubmitWish?: InvitationTemplateProps['onSubmitWish']
  tokens: TemplateVisualTokens
  editMode?: boolean
}) {
  const [authorName, setAuthorName] = useState(() =>
    fullName(guest).slice(0, WISH_AUTHOR_MAX_LENGTH),
  )
  const [authorTouched, setAuthorTouched] = useState(false)
  const [message, setMessage] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [submittedNotice, setSubmittedNotice] = useState(false)

  useEffect(() => {
    if (!authorTouched) {
      setAuthorName(fullName(guest).slice(0, WISH_AUTHOR_MAX_LENGTH))
    }
  }, [authorTouched, guest])

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    if (editMode || submitting || !onSubmitWish) return
    const validated = validateWishInput(authorName, message)
    if (!validated.ok) {
      setError(validated.error)
      return
    }
    setSubmitting(true)
    setError(null)
    setSubmittedNotice(false)
    const res = await onSubmitWish({
      authorName: validated.authorName,
      message: validated.message,
    })
    setSubmitting(false)
    if (!res.ok) {
      setError(res.message)
      return
    }
    setMessage('')
    setSubmittedNotice(true)
  }

  return (
    <div
      className="border p-5"
      style={{
        backgroundColor: tokens.surfaceBg,
        borderColor: tokens.borderColor,
        borderRadius: tokens.cardRadius,
      }}
    >
      <div className="text-center">
        <span
          className="mx-auto flex h-10 w-10 items-center justify-center rounded-2xl"
          style={{ backgroundColor: tokens.accentSoftBg, color: tokens.accentColor }}
        >
          <MessageSquareHeart size={18} aria-hidden />
        </span>
        <h3
          className="inv-heading mt-3 text-xl font-semibold"
          style={{ color: tokens.inkColor }}
        >
          {config.wishes.heading}
        </h3>
        <p className="mt-1 text-xs leading-relaxed" style={{ color: tokens.mutedColor }}>
          {config.wishes.subtitle}
        </p>
      </div>

      <form className="mt-4 space-y-3" onSubmit={(e) => void handleSubmit(e)}>
        <div>
          <label
            htmlFor="inv-wish-author"
            className="mb-1 block text-xs font-semibold"
            style={{ color: tokens.inkColor }}
          >
            Nama Pengirim
          </label>
          <input
            id="inv-wish-author"
            type="text"
            maxLength={WISH_AUTHOR_MAX_LENGTH}
            value={authorName}
            disabled={submitting || editMode}
            onChange={(e) => {
              setAuthorTouched(true)
              setAuthorName(e.target.value)
              if (error) setError(null)
            }}
            placeholder="Nama Anda atau keluarga"
            className="min-h-[44px] w-full rounded-xl border px-3.5 text-sm"
            style={{
              backgroundColor: tokens.elevatedBg,
              borderColor: tokens.borderColor,
              color: tokens.inkColor,
            }}
          />
        </div>

        <div>
          <div className="mb-1 flex items-center justify-between gap-2">
            <label
              htmlFor="inv-wish-msg"
              className="text-xs font-semibold"
              style={{ color: tokens.inkColor }}
            >
              Ucapan &amp; Doa
            </label>
            <span className="text-[11px] font-semibold tabular-nums" style={{ color: tokens.mutedColor }}>
              {message.length} / {WISH_MESSAGE_MAX_LENGTH}
            </span>
          </div>
          <textarea
            id="inv-wish-msg"
            rows={3}
            maxLength={WISH_MESSAGE_MAX_LENGTH}
            value={message}
            disabled={submitting || editMode}
            onChange={(e) => {
              setMessage(e.target.value)
              if (error) setError(null)
              if (submittedNotice) setSubmittedNotice(false)
            }}
            placeholder="Tuliskan doa terbaik Anda…"
            className="min-h-[88px] w-full resize-y rounded-xl border px-3.5 py-2.5 text-sm leading-relaxed"
            style={{
              backgroundColor: tokens.elevatedBg,
              borderColor: tokens.borderColor,
              color: tokens.inkColor,
            }}
          />
        </div>

        {error && (
          <p
            role="alert"
            className="rounded-xl border px-3 py-2 text-xs font-semibold"
            style={{
              backgroundColor: tokens.isDark ? '#3B2318' : '#FDF0DC',
              borderColor: tokens.isDark ? '#704427' : '#EED1A2',
              color: tokens.isDark ? '#F6C27D' : '#8F4F10',
            }}
          >
            {error}
          </p>
        )}

        {submittedNotice && (
          <p
            role="status"
            className="flex items-start gap-2 rounded-xl border px-3 py-2 text-xs font-semibold leading-relaxed"
            style={{
              backgroundColor: tokens.accentSoftBg,
              borderColor: tokens.borderColor,
              color: tokens.inkColor,
            }}
          >
            <Check size={14} className="mt-0.5 shrink-0" style={{ color: tokens.accentColor }} aria-hidden />
            <span>Ucapan terkirim — menunggu persetujuan penyelenggara sebelum tampil.</span>
          </p>
        )}

        <button
          type="submit"
          disabled={editMode || submitting || !authorName.trim() || !message.trim()}
          className="inv-press inline-flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl px-4 text-xs font-bold disabled:opacity-45"
          style={{
            backgroundColor: tokens.accentColor,
            color: tokens.accentTextOnSolid,
          }}
        >
          {submitting ? (
            <>
              <Loader2 size={15} className="animate-spin" aria-hidden />
              <span>Mengirim ucapan…</span>
            </>
          ) : (
            <>
              <Send size={15} aria-hidden />
              <span>Kirim Ucapan</span>
            </>
          )}
        </button>
      </form>

      {/* Daftar ucapan disetujui + Balasan Pengantin */}
      <div className="mt-5 border-t pt-4" style={{ borderColor: tokens.borderColor }}>
        <div className="mb-3 flex items-center justify-between gap-2">
          <span
            className="text-xs font-bold uppercase tracking-[0.14em]"
            style={{ color: tokens.mutedColor }}
          >
            Ucapan Tamu
          </span>
          {wishes.length > 0 && (
            <span
              className="rounded-full px-2.5 py-0.5 text-[11px] font-bold tabular-nums"
              style={{ backgroundColor: tokens.accentSoftBg, color: tokens.accentColor }}
            >
              {wishes.length}
            </span>
          )}
        </div>

        {wishesLoading ? (
          <div className="space-y-2.5" aria-busy="true">
            <div className="skeleton h-16 rounded-2xl" />
            <div className="skeleton h-16 rounded-2xl" />
          </div>
        ) : wishes.length === 0 ? (
          <div
            className="rounded-2xl border border-dashed px-4 py-5 text-center"
            style={{ borderColor: tokens.borderColor }}
          >
            <Heart size={18} className="mx-auto" style={{ color: tokens.mutedColor }} aria-hidden />
            <p className="mt-2 text-xs leading-relaxed" style={{ color: tokens.mutedColor }}>
              Belum ada ucapan yang tampil. Jadilah yang pertama mengirim doa terbaik.
            </p>
          </div>
        ) : (
          <ul className="max-h-[360px] space-y-2.5 overflow-y-auto pr-0.5 [overscroll-behavior:contain]">
            {wishes.map((w) => {
              const age = formatWishAge(w.createdAt)
              return (
                <li
                  key={w.id}
                  className="rounded-2xl border px-3.5 py-3"
                  style={{
                    backgroundColor: tokens.elevatedBg,
                    borderColor: tokens.borderColor,
                  }}
                >
                  <div className="flex items-baseline justify-between gap-2">
                    <p className="truncate text-xs font-bold" style={{ color: tokens.inkColor }}>
                      {w.authorName}
                    </p>
                    {age && (
                      <span
                        className="shrink-0 text-[11px] font-medium tabular-nums"
                        style={{ color: tokens.mutedColor }}
                      >
                        {age}
                      </span>
                    )}
                  </div>
                  <p
                    className="mt-1 whitespace-pre-wrap break-words text-xs leading-relaxed"
                    style={{ color: tokens.inkColor, opacity: 0.92 }}
                  >
                    {w.message}
                  </p>

                  {/* Balasan Pengantin */}
                  {w.coupleReply && (
                    <div
                      className="mt-2.5 rounded-xl border-l-2 px-3 py-2"
                      style={{
                        backgroundColor: tokens.accentSoftBg,
                        borderLeftColor: tokens.accentColor,
                      }}
                    >
                      <p
                        className="text-[10px] font-bold uppercase tracking-[0.12em]"
                        style={{ color: tokens.accentColor }}
                      >
                        Balasan Pengantin
                      </p>
                      <p
                        className="mt-0.5 whitespace-pre-wrap break-words text-xs leading-relaxed"
                        style={{ color: tokens.inkColor }}
                      >
                        {w.coupleReply}
                      </p>
                    </div>
                  )}
                </li>
              )
            })}
          </ul>
        )}
      </div>
    </div>
  )
}

/* ----------------------------- ScheduleCard ----------------------------- */

export function ScheduleCard({
  item,
  tokens,
  editMode,
}: {
  item: InvitationStudioConfig['schedules']['akad']
  tokens: TemplateVisualTokens
  editMode?: boolean
}) {
  const safeMaps = sanitizeExternalHttpUrl(item.mapsUrl)
  return (
    <div
      className="border p-5"
      style={{
        backgroundColor: tokens.surfaceBg,
        borderColor: tokens.borderColor,
        borderRadius: tokens.cardRadius,
      }}
    >
      <p
        className="text-[11px] font-bold uppercase tracking-[0.16em]"
        style={{ color: tokens.accentColor }}
      >
        {item.title}
      </p>
      <div className="mt-2.5 space-y-1.5 text-sm">
        {item.dateLabel && (
          <p className="flex items-center gap-2 font-semibold" style={{ color: tokens.inkColor }}>
            <Calendar size={14} className="shrink-0" style={{ color: tokens.accentColor }} aria-hidden />
            <span>{item.dateLabel}</span>
          </p>
        )}
        {item.timeLabel && (
          <p className="pl-6 text-xs font-medium" style={{ color: tokens.mutedColor }}>
            {item.timeLabel}
          </p>
        )}
        {item.venueName && (
          <p className="flex items-start gap-2 pt-1 text-sm font-bold" style={{ color: tokens.inkColor }}>
            <MapPin size={14} className="mt-0.5 shrink-0" style={{ color: tokens.accentColor }} aria-hidden />
            <span>{item.venueName}</span>
          </p>
        )}
        {item.address && (
          <p className="pl-6 text-xs leading-relaxed" style={{ color: tokens.mutedColor }}>
            {item.address}
          </p>
        )}
      </div>

      {safeMaps && (
        <a
          href={editMode ? undefined : safeMaps}
          target="_blank"
          rel="noopener noreferrer"
          onClick={(e) => {
            if (editMode) e.preventDefault()
          }}
          className="inv-press mt-4 inline-flex min-h-[40px] w-full items-center justify-center gap-1.5 rounded-xl border px-3 text-xs font-bold"
          style={{
            backgroundColor: tokens.accentSoftBg,
            borderColor: tokens.borderColor,
            color: tokens.accentColor,
          }}
        >
          <MapPin size={14} aria-hidden />
          <span>Buka Petunjuk Arah</span>
        </a>
      )}
    </div>
  )
}

/* ----------------------------- PhotoLightbox ----------------------------- */

export function InvitationGalleryGrid({
  photos,
  tokens,
  editMode,
  variant = 'editorial',
}: {
  photos: InvitationStudioConfig['gallery']['photos']
  tokens: TemplateVisualTokens
  editMode?: boolean
  variant?: 'editorial' | 'staggered' | 'royal'
}) {
  const [activeIdx, setActiveIdx] = useState<number | null>(null)
  const validPhotos = useMemo(
    () =>
      photos
        .map((p) => ({ ...p, safeUrl: sanitizeAssetUrl(p.url) }))
        .filter((p): p is typeof p & { safeUrl: string } => Boolean(p.safeUrl)),
    [photos],
  )

  if (validPhotos.length === 0) {
    if (!editMode) return null
    return (
      <div
        className="border border-dashed px-4 py-7 text-center text-xs"
        style={{
          borderColor: tokens.borderColor,
          color: tokens.mutedColor,
          borderRadius: tokens.cardRadius,
        }}
      >
        Unggah foto prewedding di panel inspektor untuk mengisi galeri.
      </div>
    )
  }

  return (
    <>
      <div className="grid grid-cols-2 gap-2.5">
        {validPhotos.map((photo, idx) => {
          const isFeature = variant !== 'staggered' && idx === 0 && validPhotos.length % 2 === 1
          const aspectClass = isFeature
            ? 'col-span-2 aspect-[16/10]'
            : variant === 'staggered' && idx % 3 === 0
              ? 'aspect-[3/4]'
              : 'aspect-[4/5]'
          return (
            <button
              key={photo.id}
              type="button"
              onClick={() => !editMode && setActiveIdx(idx)}
              className={`inv-press group relative overflow-hidden border ${aspectClass}`}
              style={{
                borderColor: tokens.borderColor,
                borderRadius: variant === 'royal' ? '14px' : tokens.cardRadius,
                backgroundColor: tokens.elevatedBg,
              }}
            >
              <img
                src={photo.safeUrl}
                alt={photo.caption || `Foto galeri ${idx + 1}`}
                loading="lazy"
                decoding="async"
                className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
              />
              {photo.caption && (
                <span className="absolute inset-x-0 bottom-0 bg-black/60 px-2.5 py-1.5 text-left text-[11px] font-medium text-white line-clamp-1">
                  {photo.caption}
                </span>
              )}
            </button>
          )
        })}
      </div>

      {activeIdx !== null && validPhotos[activeIdx] && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Pratinjau foto galeri"
          className="fixed inset-0 z-[90] flex flex-col items-center justify-center bg-black/90 p-4"
          onClick={() => setActiveIdx(null)}
        >
          <button
            type="button"
            onClick={() => setActiveIdx(null)}
            aria-label="Tutup foto"
            className="absolute right-4 top-4 flex h-10 w-10 items-center justify-center rounded-full bg-white/15 text-white"
          >
            <X size={20} aria-hidden />
          </button>
          <img
            src={validPhotos[activeIdx].safeUrl}
            alt={validPhotos[activeIdx].caption || 'Foto prewedding'}
            className="max-h-[80dvh] max-w-full rounded-2xl object-contain"
            onClick={(e) => e.stopPropagation()}
          />
          {validPhotos[activeIdx].caption && (
            <p className="mt-3 max-w-md text-center text-sm text-white/90">
              {validPhotos[activeIdx].caption}
            </p>
          )}
        </div>
      )}
    </>
  )
}

/* --------------------- Floating Audio & Navigation Dock --------------------- */

export function useInvitationAudio(audioUrl: string, enabled: boolean) {
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const [playing, setPlaying] = useState(false)
  const safeAudio = useMemo(() => (enabled ? sanitizeAssetUrl(audioUrl) : null), [audioUrl, enabled])

  useEffect(() => {
    if (!safeAudio) {
      if (audioRef.current) {
        audioRef.current.pause()
        audioRef.current = null
      }
      setPlaying(false)
      return
    }
    const audio = new Audio(safeAudio)
    audio.loop = true
    audio.preload = 'none'
    const onPlay = () => setPlaying(true)
    const onPause = () => setPlaying(false)
    audio.addEventListener('play', onPlay)
    audio.addEventListener('pause', onPause)
    audioRef.current = audio
    return () => {
      audio.pause()
      audio.removeEventListener('play', onPlay)
      audio.removeEventListener('pause', onPause)
      if (audioRef.current === audio) audioRef.current = null
    }
  }, [safeAudio])

  const unlockAndPlay = () => {
    const audio = audioRef.current
    if (!audio) return
    void audio.play().catch(() => {
      /* browser menolak autoplay; tamu tetap dapat mengetuk tombol musik */
    })
  }

  const toggle = () => {
    const audio = audioRef.current
    if (!audio) return
    if (audio.paused) {
      void audio.play().catch(() => undefined)
    } else {
      audio.pause()
    }
  }

  return {
    hasAudio: Boolean(safeAudio),
    playing,
    unlockAndPlay,
    toggle,
  }
}

export function FloatingInvitationChrome({
  opened,
  visibleSectionIds,
  tokens,
  hasAudio,
  audioPlaying,
  onToggleAudio,
  previewInStudio,
}: {
  opened: boolean
  visibleSectionIds: readonly InvitationSectionId[]
  tokens: TemplateVisualTokens
  hasAudio: boolean
  audioPlaying: boolean
  onToggleAudio: () => void
  previewInStudio?: boolean
}) {
  if (!opened || previewInStudio) return null

  const quickTargetCandidates: { id: InvitationSectionId; label: string }[] = [
    { id: 'schedules', label: 'Acara' },
    { id: 'qr', label: 'QR Hari-H' },
    { id: 'gift', label: 'Amplop' },
    { id: 'wishes', label: 'Ucapan' },
  ]
  const quickTargets = quickTargetCandidates.filter((item) =>
    visibleSectionIds.includes(item.id),
  )

  const jumpTo = (id: InvitationSectionId) => {
    const el = document.getElementById(`inv-sec-${id}`)
    el?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-[max(1rem,env(safe-area-inset-bottom))] z-40 mx-auto flex max-w-[460px] items-center justify-center gap-2 px-4">
      {quickTargets.length > 0 && (
        <nav
          aria-label="Navigasi cepat undangan"
          className="pointer-events-auto inline-flex items-center gap-1 rounded-full border p-1 shadow-soft"
          style={{
            backgroundColor: tokens.surfaceBg,
            borderColor: tokens.borderColor,
          }}
        >
          {quickTargets.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => jumpTo(item.id)}
              className="inv-press min-h-[36px] rounded-full px-3 text-[11px] font-bold"
              style={{
                color: item.id === 'qr' ? tokens.accentTextOnSolid : tokens.inkColor,
                backgroundColor: item.id === 'qr' ? tokens.accentColor : 'transparent',
              }}
            >
              {item.label}
            </button>
          ))}
        </nav>
      )}

      {hasAudio && (
        <button
          type="button"
          onClick={onToggleAudio}
          aria-label={audioPlaying ? 'Matikan musik latar' : 'Putar musik latar'}
          title={audioPlaying ? 'Matikan musik' : 'Putar musik'}
          className="inv-press pointer-events-auto flex h-11 w-11 shrink-0 items-center justify-center rounded-full border shadow-soft"
          style={{
            backgroundColor: tokens.surfaceBg,
            borderColor: tokens.accentColor,
            color: tokens.accentColor,
          }}
        >
          <span className={audioPlaying ? 'inv-disc-spinning inline-flex' : 'inline-flex'}>
            {audioPlaying ? <Volume2 size={17} aria-hidden /> : <VolumeX size={17} aria-hidden />}
          </span>
        </button>
      )}
    </div>
  )
}

export function CoverMusicBadge({
  title,
  hasAudio,
  playing,
  onToggle,
  tokens,
}: {
  title: string
  hasAudio: boolean
  playing: boolean
  onToggle: () => void
  tokens: TemplateVisualTokens
}) {
  if (!hasAudio) return null
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation()
        onToggle()
      }}
      className="inv-press inline-flex min-h-[34px] max-w-full items-center gap-1.5 rounded-full border px-3 text-[11px] font-semibold"
      style={{
        backgroundColor: tokens.surfaceBg,
        borderColor: tokens.borderColor,
        color: tokens.inkColor,
      }}
    >
      {playing ? <Pause size={12} aria-hidden /> : <Music size={12} aria-hidden />}
      <span className="truncate max-w-[160px]">{title || 'Musik Latar'}</span>
    </button>
  )
}
