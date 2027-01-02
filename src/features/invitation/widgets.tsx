/**
 * Komponen Bersama Undangan Digital NERO (bertenaga Framer Motion, lazy-loaded bersama template):
 * - MaskedLineReveal & SpringReveal (Framer Motion whileInView, transform + opacity GPU-only)
 * - EditableSectionFrame (cincin seleksi tenang + toolbar cepat Naik/Turun/Sembunyikan di Studio)
 * - CountdownBlock (+ tombol Simpan ke Kalender `.ics`, varian editorial / botanical / royal)
 * - VideoBlock (cinema 16:9 frame + facade YouTube/Vimeo ramah privasi lazy-load + `<video>` native)
 * - QrAccessCardBlock (Exhibition Ticket / Botanical Keepsake / VIP Gold Boarding-Pass QR + Unduh PNG)
 * - AlbumAcaraBlock (kartu spotlight Album Acara -> `/a/:slug?invite=:token`)
 * - GiftBlock (drawer opsional + rekening salin 1-ketuk + QRIS zoom Framer Motion + alamat kado)
 * - WishesBlock (formulir moderasi + daftar ucapan + Balasan Pengantin)
 * - InvitationGalleryGrid (Vogue masonry / horizontal snap filmstrip / luxury full-bleed + lightbox)
 * - FloatingMusicPill (discreet bottom-right music play/pause pill, solid tanpa blur)
 */
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
  type RefObject,
} from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import {
  ArrowDown,
  ArrowUp,
  Calendar,
  CalendarPlus,
  Camera,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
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
  X,
} from 'lucide-react'
import type { EventWish, InvitationVideoMode } from '../../data/types'
import type { PublicInvitationGuest, PublicRsvpDecision } from '../../data/public-invitation'
import type { EventEntitlements } from '../../lib/entitlements'
import { fullName } from '../../lib/guests'
import { formatDate, formatTableBadgeLabel, relativeTime } from '../../lib/format'
import { buildCompactGuestQrPayload } from '../../lib/qrPipeline'
import {
  validateWishInput,
  WISH_AUTHOR_MAX_LENGTH,
  WISH_MESSAGE_MAX_LENGTH,
} from '../../lib/moderation'
import {
  DEFAULT_DUMMY_GIFT_ACCOUNTS,
  downloadWeddingIcs,
  isDummyGiftAccount,
  parseGoogleMapsLocation,
  parseVideoEmbedUrl,
  sanitizeAssetUrl,
  sanitizeExternalHttpUrl,
  sanitizeHeroVideoUrl,
  SECTION_LABELS,
  type InvitationHeroMediaType,
  type InvitationSectionId,
  type InvitationStudioConfig,
  type StudioEditableTarget,
} from './schema'
import {
  CEREMONIAL_EASE,
  CEREMONIAL_TIERS,
  SECTION_BEAT_MS,
} from './motion'
import {
  CeremonialReveal,
  useElementVisible,
  useNearViewport,
} from './CeremonialReveal'

/* ------------------------------ Tipe Tema Visual ------------------------------ */

export interface InvitationAudioController {
  hasAudio: boolean
  playing: boolean
  unlockAndPlay: () => void
  pause: () => void
  toggle: () => void
}

export const INVITATION_VIDEO_PLAY_EVENT = 'nero:invitation-video-play'

export function notifyInvitationVideoPlay(): void {
  if (typeof window === 'undefined') return
  window.dispatchEvent(new CustomEvent(INVITATION_VIDEO_PLAY_EVENT))
}

export interface TemplateCtaTheme {
  primaryClassName?: string
  primaryBg: string
  primaryBorder: string
  primaryText: string
  secondaryClassName?: string
  secondaryBg: string
  secondaryBorder: string
  secondaryText: string
}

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
  qrCardVariant?: 'editorial' | 'royal-vip'
  ctaTheme?: TemplateCtaTheme
}

export type InvitationRsvpSubmitHandler = (input: {
  status: PublicRsvpDecision
  pax?: number | null
  note?: string | null
}) => Promise<{ ok: true } | { ok: false; message: string }>

export interface InvitationTemplateProps {
  config: InvitationStudioConfig
  guest: PublicInvitationGuest
  eventName: string
  eventSlug?: string | null
  albumHref: string | null
  videoMode: InvitationVideoMode
  /** Hak akses modul & fitur acara (bila null/undefined, default penuh untuk kompatibilitas lama). */
  eventEntitlements?: EventEntitlements | null
  wishes: EventWish[]
  wishesLoading?: boolean
  onSubmitWish?: (input: {
    authorName: string
    message: string
  }) => Promise<{ ok: true } | { ok: false; message: string }>
  /** Kirim konfirmasi kehadiran (Hadir / Berhalangan + alasan opsional) dari seksi Akses QR. */
  onSubmitRsvp?: InvitationRsvpSubmitHandler
  /** Mode kanvas edit Studio: klik seksi untuk memilih + toolbar Naik/Turun/Sembunyikan. */
  editMode?: boolean
  /** True ketika dirender di dalam frame pratinjau Studio (bukan halaman publik penuh). */
  previewInStudio?: boolean
  /** True ketika dirender di kolom kanan panggung split-screen desktop/lanskap. */
  isDesktopStage?: boolean
  /** Pengendali audio tunggal dari InvitationRenderer agar tombol desktop & mobile tersinkron. */
  audioController?: InvitationAudioController
  /** Callback saat tamu membuka sampul ("Buka Undangan"). */
  onOpenedChange?: (opened: boolean) => void
  /** Ref wadah gulir (mis. kolom kanan desktop atau viewport ponsel di Studio) untuk `IntersectionObserver` `<CeremonialReveal>`. */
  scrollContainerRef?: RefObject<HTMLDivElement | null>
  /** Paksa sampul terbuka (mis. saat mode edit kanvas agar semua seksi bisa diklik). */
  forceOpened?: boolean
  selectedTarget?: StudioEditableTarget | null
  onSelectTarget?: (target: StudioEditableTarget) => void
  onMoveSection?: (id: InvitationSectionId, dir: -1 | 1) => void
  onToggleSection?: (id: InvitationSectionId) => void
}

export const LUXURY_EASE = CEREMONIAL_EASE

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

export function splitCouplePair(title: string): [string, string] | null {
  const parts = title
    .split(/\s*(?:&|\+|dan)\s*/i)
    .map((s) => s.trim())
    .filter(Boolean)
  if (parts.length >= 2) return [parts[0], parts[1]]
  return null
}

/* -------------------------- Ceremonial Reveal Wrappers -------------------------- */

export function SpringReveal({
  children,
  className = '',
  instant = false,
  delay = 0,
  y = CEREMONIAL_TIERS.detail.offsetY,
  scrollContainerRef,
}: {
  children: ReactNode
  className?: string
  instant?: boolean
  delay?: number
  y?: number
  mode?: 'editorial' | 'spring'
  scrollContainerRef?: RefObject<HTMLDivElement | null>
}) {
  const reducedMotion = usePrefersReducedMotion()
  return (
    <CeremonialReveal
      className={className}
      tier="detail"
      instant={instant}
      reducedMotion={reducedMotion}
      delayMs={Math.round(delay * 1000)}
      y={y}
      scrollContainerRef={scrollContainerRef}
    >
      {children}
    </CeremonialReveal>
  )
}

export function MaskedTextReveal({
  children,
  className = '',
  instant = false,
  delay = 0,
  scrollContainerRef,
}: {
  children: ReactNode
  className?: string
  instant?: boolean
  delay?: number
  scrollContainerRef?: RefObject<HTMLDivElement | null>
}) {
  const reducedMotion = usePrefersReducedMotion()
  return (
    <CeremonialReveal
      className={className}
      tier="heading"
      instant={instant}
      reducedMotion={reducedMotion}
      delayMs={Math.round(delay * 1000)}
      scrollContainerRef={scrollContainerRef}
    >
      {children}
    </CeremonialReveal>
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
      <div id={`inv-sec-${id}`} data-section={id} className="inv-section-cv">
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
          className="sticky top-2 z-30 mx-2 flex items-center justify-between gap-1.5 rounded-xl border border-[#4E8A6E] bg-[#141917] px-2.5 py-1.5 text-[11px] font-bold text-white shadow-soft"
          onClick={(e) => e.stopPropagation()}
        >
          <span className="truncate">{meta.label}</span>
          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              disabled={!canMoveUp}
              onClick={() => onMove?.(id, -1)}
              aria-label={`Naikkan ${meta.label}`}
              className="inline-flex h-7 items-center gap-0.5 rounded-lg bg-white/10 px-2 text-[11px] font-semibold text-white hover:bg-white/20 disabled:opacity-35"
            >
              <ArrowUp size={12} aria-hidden /> Naik
            </button>
            <button
              type="button"
              disabled={!canMoveDown}
              onClick={() => onMove?.(id, 1)}
              aria-label={`Turunkan ${meta.label}`}
              className="inline-flex h-7 items-center gap-0.5 rounded-lg bg-white/10 px-2 text-[11px] font-semibold text-white hover:bg-white/20 disabled:opacity-35"
            >
              <ArrowDown size={12} aria-hidden /> Turun
            </button>
            <button
              type="button"
              onClick={() => onHide?.(id)}
              aria-label={`Sembunyikan ${meta.label}`}
              className="inline-flex h-7 items-center gap-0.5 rounded-lg bg-white/10 px-2 text-[11px] font-semibold text-[#F89696] hover:bg-white/20"
            >
              <EyeOff size={12} aria-hidden /> Sembunyikan
            </button>
          </div>
        </div>
      )}
      <div className="pointer-events-none select-none">{children}</div>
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
  variant = 'editorial',
}: {
  config: InvitationStudioConfig
  tokens: TemplateVisualTokens
  editMode?: boolean
  variant?: 'editorial-dark' | 'royal-obsidian' | 'editorial'
}) {
  const containerRef = useRef<HTMLDivElement>(null)
  const isVisible = useElementVisible(containerRef, { disabled: Boolean(editMode) })
  const [rem, setRem] = useState(() => computeRemaining(config.countdown.targetIso))
  const [icsSaved, setIcsSaved] = useState(false)

  useEffect(() => {
    setRem(computeRemaining(config.countdown.targetIso))
    if (!isVisible) return
    const timer = window.setInterval(() => {
      setRem(computeRemaining(config.countdown.targetIso))
    }, 1000)
    return () => window.clearInterval(timer)
  }, [config.countdown.targetIso, isVisible])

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

  const isDarkBand = variant === 'editorial-dark' || variant === 'royal-obsidian'
  const numColor =
    variant === 'royal-obsidian'
      ? tokens.accentColor
      : variant === 'editorial-dark'
        ? '#F8F5F0'
        : tokens.inkColor
  const labelColor = isDarkBand ? 'rgb(245 239 228 / 0.65)' : tokens.mutedColor
  const dividerCol = isDarkBand ? 'rgb(245 239 228 / 0.16)' : tokens.borderColor

  return (
    <div ref={containerRef} className="space-y-5 text-center">
      {rem.passed ? (
        <p
          className="rounded-xl border px-4 py-3 text-xs font-semibold tracking-wide"
          style={{
            borderColor: dividerCol,
            color: numColor,
          }}
        >
          Hari bahagia telah tiba — sampai berjumpa di lokasi acara.
        </p>
      ) : (
        <div
          className="grid grid-cols-4 divide-x"
          style={{ borderColor: dividerCol }}
        >
          {boxes.map((b) => (
            <div key={b.label} className="px-1.5 py-1 text-center" style={{ borderColor: dividerCol }}>
              <p
                className="inv-display text-3xl font-normal tabular-nums leading-none sm:text-[2.15rem]"
                style={{ color: numColor }}
              >
                {String(b.value).padStart(2, '0')}
              </p>
              <p
                className="mt-2 text-[10px] font-semibold uppercase tracking-[0.18em]"
                style={{ color: labelColor }}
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
          className={
            tokens.ctaTheme
              ? `${tokens.ctaTheme.primaryClassName ?? 'inv-press'} inline-flex min-h-[44px] items-center justify-center gap-2 rounded-full px-6 text-[11px] font-semibold uppercase tracking-[0.16em] shadow-soft`
              : 'inv-press inline-flex min-h-[42px] items-center justify-center gap-2 rounded-full border px-5 text-[11px] font-bold uppercase tracking-[0.14em]'
          }
          style={
            tokens.ctaTheme
              ? {
                  backgroundColor: tokens.ctaTheme.primaryBg,
                  borderColor: tokens.ctaTheme.primaryBorder,
                  color: tokens.ctaTheme.primaryText,
                }
              : {
                  backgroundColor: isDarkBand ? 'transparent' : tokens.surfaceBg,
                  borderColor: isDarkBand ? tokens.accentColor : tokens.accentColor,
                  color: isDarkBand ? tokens.accentColor : tokens.accentColor,
                }
          }
        >
          {icsSaved ? <Check size={14} aria-hidden /> : <CalendarPlus size={14} aria-hidden />}
          <span>{icsSaved ? 'Tersimpan (.ics)' : 'Simpan ke Kalender'}</span>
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
  fallbackPoster,
}: {
  config: InvitationStudioConfig
  videoMode: InvitationVideoMode
  tokens: TemplateVisualTokens
  editMode?: boolean
  fallbackPoster?: string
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
    () =>
      sanitizeAssetUrl(config.video.posterUrl) ||
      sanitizeAssetUrl(config.cover.heroPhotoUrl) ||
      sanitizeAssetUrl(fallbackPoster),
    [config.video.posterUrl, config.cover.heroPhotoUrl, fallbackPoster],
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
          backgroundColor: '#070908',
        }}
      >
        <video
          src={safeUploadedUrl}
          poster={safePoster ?? undefined}
          controls
          playsInline
          preload="metadata"
          onPlay={() => notifyInvitationVideoPlay()}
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
          backgroundColor: '#090B0A',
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
            onClick={() => {
              if (editMode) return
              notifyInvitationVideoPlay()
              setPlayingEmbed(true)
            }}
            aria-label="Putar video pernikahan"
            className="inv-press group relative flex h-full w-full items-center justify-center overflow-hidden text-left"
          >
            {facadeThumb && (
              <img
                src={facadeThumb}
                alt={config.video.heading || 'Cuplikan video pernikahan'}
                loading="lazy"
                decoding="async"
                className="h-full w-full object-cover opacity-80 transition-transform duration-500 group-hover:scale-[1.04]"
              />
            )}
            {/* Letterbox subtle cinema vignette */}
            <div
              className="absolute inset-0"
              style={{
                background:
                  'linear-gradient(180deg, rgb(0 0 0 / 0.25) 0%, rgb(0 0 0 / 0.15) 45%, rgb(0 0 0 / 0.72) 100%)',
              }}
            />
            <span
              className="relative flex h-16 w-16 items-center justify-center rounded-full border-2 shadow-soft"
              style={{
                backgroundColor: tokens.accentColor,
                borderColor: 'rgb(255 255 255 / 0.45)',
                color: tokens.accentTextOnSolid,
              }}
            >
              <Play size={22} className="translate-x-0.5" fill="currentColor" aria-hidden />
            </span>
            <span className="absolute bottom-3 left-3.5 right-3.5 flex items-center justify-between text-[10px] font-bold uppercase tracking-[0.16em] text-white/90">
              <span>Putar Film Pernikahan</span>
              <span className="rounded-full border border-white/25 bg-black/60 px-2.5 py-0.5">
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
      className="relative aspect-video w-full overflow-hidden border border-dashed"
      style={{
        borderColor: tokens.borderColor,
        borderRadius: tokens.cardRadius,
        backgroundColor: '#0E1110',
      }}
    >
      {safePoster && (
        <img
          src={safePoster}
          alt=""
          className="h-full w-full object-cover opacity-35"
        />
      )}
      <div className="absolute inset-0 flex flex-col items-center justify-center px-5 text-center text-white">
        <span
          className="flex h-12 w-12 items-center justify-center rounded-full border"
          style={{ borderColor: tokens.accentColor, color: tokens.accentColor }}
        >
          <Play size={18} className="translate-x-0.5" aria-hidden />
        </span>
        <p className="mt-2.5 text-xs font-semibold">
          Tempel tautan YouTube/Vimeo{videoMode === 'embed_and_upload' ? ' atau unggah MP4/WebM' : ''} di Inspektor.
        </p>
      </div>
    </div>
  )
}

/* ------------------------------ QrRsvpStrip ------------------------------ */

export type QrRsvpStyleVariant = 'ivory' | 'keraton' | 'palembang'

/**
 * Konfirmasi kehadiran ringkas (Hadir / Berhalangan + alasan opsional) yang menyatu
 * langsung di dalam kartu Akses QR seluruh 3 template tanpa menambah kartu bertumpuk.
 */
export function QrRsvpStrip({
  guest,
  variant,
  accentColor,
  editMode = false,
  onSubmitRsvp,
}: {
  guest: PublicInvitationGuest
  variant: QrRsvpStyleVariant
  accentColor: string
  editMode?: boolean
  onSubmitRsvp?: InvitationRsvpSubmitHandler
}) {
  const maxPax = Math.max(1, guest.peopleInvited)
  const [editing, setEditing] = useState<boolean>(guest.rsvpStatus === 'pending')
  const [choice, setChoice] = useState<PublicRsvpDecision | null>(null)
  const [pax, setPax] = useState<number>(() =>
    Math.min(maxPax, Math.max(1, guest.rsvpPax ?? maxPax)),
  )
  const [note, setNote] = useState<string>(guest.rsvpNote ?? '')
  const [submitting, setSubmitting] = useState(false)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)

  useEffect(() => {
    setEditing(guest.rsvpStatus === 'pending')
    setChoice(null)
    setPax(Math.min(maxPax, Math.max(1, guest.rsvpPax ?? maxPax)))
    setNote(guest.rsvpNote ?? '')
    setErrorMsg(null)
  }, [guest.inviteToken, guest.rsvpStatus, guest.rsvpPax, guest.rsvpNote, maxPax])

  const isIvory = variant === 'ivory'
  const isPalembang = variant === 'palembang'
  const isKeraton = variant === 'keraton'

  const theme = isPalembang
    ? {
        hairline: 'rgb(229 198 130 / 0.28)',
        eyebrow: '#DFC079',
        ink: '#FAF4E8',
        muted: '#E5CFAF',
        pillIdleBg: 'rgb(44 12 15 / 0.62)',
        pillIdleBorder: 'rgb(229 198 130 / 0.42)',
        pillIdleText: '#FAF4E8',
        attendBg: '#DFC079',
        attendBorder: '#DFC079',
        attendText: '#3A1114',
        declineBg: 'rgb(104 34 39 / 0.9)',
        declineBorder: '#DFC079',
        declineText: '#FAF4E8',
        inputBg: 'rgb(34 10 12 / 0.72)',
        inputBorder: 'rgb(229 198 130 / 0.4)',
        inputText: '#FAF4E8',
        ctaBg: '#DFC079',
        ctaText: '#3A1114',
        receiptBg: 'rgb(44 12 15 / 0.56)',
        receiptBorder: 'rgb(229 198 130 / 0.36)',
      }
    : isKeraton
      ? {
          hairline: 'rgb(216 183 121 / 0.24)',
          eyebrow: accentColor,
          ink: '#F6F1E7',
          muted: '#AEA69A',
          pillIdleBg: '#111513',
          pillIdleBorder: 'rgb(216 183 121 / 0.32)',
          pillIdleText: '#EFEAE0',
          attendBg: accentColor,
          attendBorder: accentColor,
          attendText: '#090B0A',
          declineBg: '#231C18',
          declineBorder: 'rgb(216 183 121 / 0.55)',
          declineText: '#F2E5CE',
          inputBg: '#0B0E0D',
          inputBorder: 'rgb(216 183 121 / 0.32)',
          inputText: '#F6F1E7',
          ctaBg: accentColor,
          ctaText: '#090B0A',
          receiptBg: 'rgb(216 183 121 / 0.08)',
          receiptBorder: 'rgb(216 183 121 / 0.28)',
        }
      : {
          hairline: 'rgb(22 21 19 / 0.14)',
          eyebrow: '#7A7168',
          ink: '#161513',
          muted: '#6D655D',
          pillIdleBg: '#FAF7F4',
          pillIdleBorder: '#D8D1C5',
          pillIdleText: '#161513',
          attendBg: '#161513',
          attendBorder: '#161513',
          attendText: '#F8F5F0',
          declineBg: '#6B483B',
          declineBorder: '#6B483B',
          declineText: '#FAF7F4',
          inputBg: '#FFFFFF',
          inputBorder: '#D4CCC0',
          inputText: '#161513',
          ctaBg: '#161513',
          ctaText: '#F8F5F0',
          receiptBg: '#F4EFE8',
          receiptBorder: '#DCD4C8',
        }

  const submitDecision = async (
    nextStatus: PublicRsvpDecision,
    nextPax: number | null,
    nextNote: string | null,
  ) => {
    if (submitting) return
    if (!onSubmitRsvp) {
      setEditing(false)
      setChoice(null)
      return
    }
    setSubmitting(true)
    setErrorMsg(null)
    const res = await onSubmitRsvp({
      status: nextStatus,
      pax: nextStatus === 'attending' ? nextPax : null,
      note: nextStatus === 'declined' ? (nextNote?.trim() || null) : null,
    })
    setSubmitting(false)
    if (!res.ok) {
      setErrorMsg(res.message)
      return
    }
    setEditing(false)
    setChoice(null)
  }

  const handleSelectAttend = () => {
    setErrorMsg(null)
    if (maxPax <= 1) {
      void submitDecision('attending', 1, null)
      return
    }
    setChoice('attending')
  }

  const handleSelectDecline = () => {
    setErrorMsg(null)
    setChoice('declined')
  }

  const handleSubmitForm = (e: FormEvent) => {
    e.preventDefault()
    if (choice === 'attending') {
      void submitDecision('attending', pax, null)
    } else if (choice === 'declined') {
      void submitDecision('declined', null, note)
    }
  }

  const effectivePax =
    guest.rsvpStatus === 'attending' && guest.rsvpPax ? guest.rsvpPax : maxPax

  return (
    <div
      className="mt-5 border-t pt-4 text-left"
      style={{ borderColor: theme.hairline }}
      onClick={(e) => {
        if (editMode) e.stopPropagation()
      }}
    >
      {/* Ringkasan ringkas saat tamu sudah mengonfirmasi (bukan sedang menyunting) */}
      {!editing && guest.rsvpStatus === 'attending' && (
        <div
          className="flex items-center justify-between gap-2 rounded-full border px-3.5 py-2"
          style={{
            backgroundColor: theme.receiptBg,
            borderColor: theme.receiptBorder,
          }}
        >
          <span
            className="inline-flex min-w-0 items-center gap-1.5 text-[11.5px] font-semibold"
            style={{ color: theme.ink }}
          >
            <Check size={13} className="shrink-0" style={{ color: isIvory ? '#161513' : theme.eyebrow }} aria-hidden />
            <span className="truncate">
              Hadir · {effectivePax} orang
            </span>
          </span>
          <button
            type="button"
            onClick={() => {
              setEditing(true)
              setChoice(null)
            }}
            className="inv-press shrink-0 text-[11px] font-bold underline underline-offset-4"
            style={{ color: theme.eyebrow }}
          >
            Ubah
          </button>
        </div>
      )}

      {!editing && guest.rsvpStatus === 'declined' && (
        <div
          className="rounded-2xl border px-3.5 py-3"
          style={{
            backgroundColor: theme.receiptBg,
            borderColor: theme.receiptBorder,
          }}
        >
          <div className="flex items-center justify-between gap-2">
            <span
              className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-[0.14em]"
              style={{ color: theme.eyebrow }}
            >
              <Check size={12} aria-hidden />
              <span>Berhalangan Hadir</span>
            </span>
            <button
              type="button"
              onClick={() => {
                setEditing(true)
                setChoice('declined')
              }}
              className="inv-press shrink-0 text-[11px] font-bold underline underline-offset-4"
              style={{ color: theme.eyebrow }}
            >
              Ubah
            </button>
          </div>
          {guest.rsvpNote && (
            <p
              className="mt-1.5 text-xs italic leading-relaxed"
              style={{ color: theme.ink }}
            >
              “{guest.rsvpNote}”
            </p>
          )}
          <p className="mt-1 text-[11px] leading-relaxed" style={{ color: theme.muted }}>
            Pemberitahuan Anda telah disampaikan kepada mempelai. Terima kasih atas doa restunya.
          </p>
        </div>
      )}

      {/* Pilihan RSVP 2-opsi sederhana & anti-ramai */}
      {editing && (
        <div>
          <div className="mb-2.5 flex items-center justify-between gap-2">
            <p
              className="text-[10px] font-bold uppercase tracking-[0.2em]"
              style={{ color: theme.eyebrow }}
            >
              Konfirmasi Kehadiran
            </p>
            {guest.rsvpStatus !== 'pending' && (
              <button
                type="button"
                onClick={() => {
                  setEditing(false)
                  setChoice(null)
                  setErrorMsg(null)
                }}
                className="text-[11px] font-semibold"
                style={{ color: theme.muted }}
              >
                Batal
              </button>
            )}
          </div>

          <div className="grid grid-cols-2 gap-2" role="group" aria-label="Pilih kehadiran">
            <button
              type="button"
              disabled={submitting}
              aria-pressed={choice === 'attending'}
              onClick={handleSelectAttend}
              className="inv-press inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-full border px-3 text-[11.5px] font-bold transition-[background-color,color,border-color] duration-150 disabled:opacity-60"
              style={
                choice === 'attending'
                  ? {
                      backgroundColor: theme.attendBg,
                      borderColor: theme.attendBorder,
                      color: theme.attendText,
                    }
                  : {
                      backgroundColor: theme.pillIdleBg,
                      borderColor: theme.pillIdleBorder,
                      color: theme.pillIdleText,
                    }
              }
            >
              {submitting && choice === null ? (
                <Loader2 size={13} className="animate-spin" aria-hidden />
              ) : (
                <Check size={13} aria-hidden />
              )}
              <span>Hadir</span>
            </button>

            <button
              type="button"
              disabled={submitting}
              aria-pressed={choice === 'declined'}
              onClick={handleSelectDecline}
              className="inv-press inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-full border px-3 text-[11.5px] font-bold transition-[background-color,color,border-color] duration-150 disabled:opacity-60"
              style={
                choice === 'declined'
                  ? {
                      backgroundColor: theme.declineBg,
                      borderColor: theme.declineBorder,
                      color: theme.declineText,
                    }
                  : {
                      backgroundColor: theme.pillIdleBg,
                      borderColor: theme.pillIdleBorder,
                      color: theme.pillIdleText,
                    }
              }
            >
              <X size={13} aria-hidden />
              <span>Berhalangan</span>
            </button>
          </div>

          <AnimatePresence initial={false} mode="wait">
            {choice === 'attending' && maxPax > 1 && (
              <motion.form
                key="rsvp-attend-pax"
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                transition={{ duration: 0.22, ease: CEREMONIAL_EASE }}
                onSubmit={handleSubmitForm}
                className="mt-2.5 flex items-center justify-between gap-2 rounded-2xl border px-3 py-2"
                style={{
                  backgroundColor: theme.receiptBg,
                  borderColor: theme.receiptBorder,
                }}
              >
                <div className="flex items-center gap-2">
                  <span className="text-[11px] font-semibold" style={{ color: theme.muted }}>
                    Jumlah
                  </span>
                  <div className="inline-flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={pax <= 1 || submitting}
                      onClick={() => setPax((p) => Math.max(1, p - 1))}
                      aria-label="Kurangi jumlah tamu"
                      className="inv-press flex h-7 w-7 items-center justify-center rounded-full border text-sm font-bold disabled:opacity-35"
                      style={{
                        borderColor: theme.pillIdleBorder,
                        color: theme.ink,
                      }}
                    >
                      −
                    </button>
                    <span
                      className="w-5 text-center text-xs font-bold tabular-nums"
                      style={{ color: theme.ink }}
                    >
                      {pax}
                    </span>
                    <button
                      type="button"
                      disabled={pax >= maxPax || submitting}
                      onClick={() => setPax((p) => Math.min(maxPax, p + 1))}
                      aria-label="Tambah jumlah tamu"
                      className="inv-press flex h-7 w-7 items-center justify-center rounded-full border text-sm font-bold disabled:opacity-35"
                      style={{
                        borderColor: theme.pillIdleBorder,
                        color: theme.ink,
                      }}
                    >
                      +
                    </button>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={submitting}
                  className="inv-press inline-flex min-h-[34px] items-center justify-center gap-1.5 rounded-full px-3.5 text-[11px] font-bold uppercase tracking-[0.12em] disabled:opacity-60"
                  style={{
                    backgroundColor: theme.ctaBg,
                    color: theme.ctaText,
                  }}
                >
                  {submitting ? (
                    <Loader2 size={12} className="animate-spin" aria-hidden />
                  ) : (
                    <Check size={12} aria-hidden />
                  )}
                  <span>Simpan</span>
                </button>
              </motion.form>
            )}

            {choice === 'declined' && (
              <motion.form
                key="rsvp-decline-note"
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                transition={{ duration: 0.22, ease: CEREMONIAL_EASE }}
                onSubmit={handleSubmitForm}
                className="mt-2.5 space-y-2"
              >
                <label className="sr-only" htmlFor={`rsvp-reason-${guest.inviteToken}`}>
                  Alasan berhalangan hadir (opsional)
                </label>
                <textarea
                  id={`rsvp-reason-${guest.inviteToken}`}
                  rows={2}
                  maxLength={220}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="Tulis alasan atau pesan singkat (opsional)…"
                  className="w-full resize-none rounded-xl border px-3 py-2 text-xs leading-relaxed outline-none focus-visible:ring-2"
                  style={{
                    backgroundColor: theme.inputBg,
                    borderColor: theme.inputBorder,
                    color: theme.inputText,
                  }}
                />
                <button
                  type="submit"
                  disabled={submitting}
                  className="inv-press inline-flex min-h-[40px] w-full items-center justify-center gap-1.5 rounded-full px-4 text-[11px] font-bold uppercase tracking-[0.14em] disabled:opacity-60"
                  style={{
                    backgroundColor: theme.ctaBg,
                    color: theme.ctaText,
                  }}
                >
                  {submitting ? (
                    <Loader2 size={13} className="animate-spin" aria-hidden />
                  ) : (
                    <Send size={13} aria-hidden />
                  )}
                  <span>
                    {submitting ? 'Mengirim…' : 'Kirim Pemberitahuan'}
                  </span>
                </button>
              </motion.form>
            )}
          </AnimatePresence>

          {errorMsg && (
            <p className="mt-2 text-[11px] font-semibold" style={{ color: isPalembang ? '#F9C9BE' : isKeraton ? '#F2B8A2' : '#9B3B2B' }}>
              {errorMsg}
            </p>
          )}
        </div>
      )}
    </div>
  )
}

/* ----------------------------- QrAccessCardBlock ----------------------------- */

export function QrAccessCardBlock({
  config,
  guest,
  eventName,
  eventSlug = null,
  tokens,
  editMode,
  albumHref = null,
  showAlbumStub = false,
  showQrPass = true,
  showTableBadge = true,
  onSelectAlbumInStudio,
  onSubmitRsvp,
}: {
  config: InvitationStudioConfig
  guest: PublicInvitationGuest
  eventName: string
  eventSlug?: string | null
  tokens: TemplateVisualTokens
  editMode?: boolean
  albumHref?: string | null
  showAlbumStub?: boolean
  /** Tampilkan kartu QR Check-in (false pada paket undangan tanpa Digital Guestbook). */
  showQrPass?: boolean
  /** Tampilkan lencana nomor meja (false bila Interactive Seating nonaktif). */
  showTableBadge?: boolean
  onSelectAlbumInStudio?: () => void
  onSubmitRsvp?: InvitationRsvpSubmitHandler
}) {
  const qrCardRef = useRef<HTMLDivElement>(null)
  const qrCanvasRef = useRef<HTMLCanvasElement>(null)
  const nearViewport = useNearViewport(qrCardRef, {
    rootMargin: '260px 0px',
    skip: Boolean(editMode),
  })
  const [downloaded, setDownloaded] = useState(false)
  const [expandDeclinedQr, setExpandDeclinedQr] = useState(false)
  const timerRef = useRef<number | null>(null)

  const displayPax = useMemo(() => {
    if (guest.rsvpStatus === 'attending' && guest.rsvpPax) return guest.rsvpPax
    return Math.max(1, guest.peopleInvited)
  }, [guest])

  const isDeclined = guest.rsvpStatus === 'declined' && !editMode
  const showQrBody = showQrPass && (!isDeclined || expandDeclinedQr)

  useEffect(() => {
    if (!showQrBody || !nearViewport) return
    let cancelled = false
    void import('../../lib/qrPassCard').then(
      ({ drawQrToCanvas, QR_PASS_BG_HEX, QR_PASS_FG_HEX, QR_PASS_QUIET_ZONE_MODULES }) => {
        if (cancelled) return
        const canvas = qrCanvasRef.current
        if (!canvas) return
        drawQrToCanvas(
          canvas,
          buildCompactGuestQrPayload({ token: guest.inviteToken, eventSlug }),
          {
            modulePx: 6,
            padModules: QR_PASS_QUIET_ZONE_MODULES,
            dark: QR_PASS_FG_HEX,
            light: QR_PASS_BG_HEX,
          },
        )
      },
    )
    return () => {
      cancelled = true
    }
  }, [eventSlug, guest.inviteToken, nearViewport, showQrBody])

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current)
    }
  }, [])

  const tableBadge = formatTableBadgeLabel(guest.tableName)
  const coupleTitle = config.cover.title.trim() || eventName
  const guestDisplay = fullName(guest)
  const variant = tokens.qrCardVariant ?? 'editorial'
  const isVipCard = variant === 'royal-vip'
  const isEditorial = variant === 'editorial'
  const albumNote =
    config.album.note.trim() || 'Abadikan & bagikan foto candid Anda di Album Acara'

  const handleDownload = () => {
    if (editMode) return
    const primarySchedule = config.schedules.resepsi.enabled
      ? config.schedules.resepsi
      : config.schedules.akad
    const templateId =
      tokens.qrCardVariant === 'royal-vip' || tokens.isDark
        ? 'keraton-noir-25d'
        : 'ivory-editorial'
    void import('../../lib/qrPassCard').then(({ downloadQrPassCard }) => {
      downloadQrPassCard({
        inviteToken: guest.inviteToken,
        eventSlug,
        guestTitle: guest.title,
        guestName: guest.name,
        pax: displayPax,
        tableName: guest.tableName,
        coupleNames: coupleTitle,
        eventDate: config.cover.dateLabel || primarySchedule.dateLabel || undefined,
        venueName: primarySchedule.venueName || undefined,
        templateId,
        accentColor: tokens.accentColor,
      })
      setDownloaded(true)
      if (timerRef.current !== null) window.clearTimeout(timerRef.current)
      timerRef.current = window.setTimeout(() => setDownloaded(false), 3000)
    })
  }

  return (
    <div
      ref={qrCardRef}
      className={`relative overflow-hidden border ${isVipCard ? 'inv-vip-gold-card' : ''}`}
      style={{
        backgroundColor: isVipCard ? undefined : tokens.surfaceBg,
        borderColor: isVipCard
          ? tokens.accentColor
          : isEditorial
            ? '#161513'
            : tokens.borderColor,
        borderRadius: isEditorial ? '4px' : tokens.cardRadius,
      }}
    >
      {/* Top header strip */}
      <div
        className="flex items-center justify-between border-b px-5 py-3 text-[10px] font-bold uppercase tracking-[0.2em]"
        style={{
          borderColor: isVipCard ? 'rgb(216 183 121 / 0.28)' : tokens.borderColor,
          backgroundColor: isEditorial ? '#161513' : isVipCard ? 'rgb(216 183 121 / 0.1)' : tokens.accentSoftBg,
          color: isEditorial ? '#F8F5F0' : tokens.accentColor,
        }}
      >
        <span className="inline-flex items-center gap-1.5">
          {showQrPass ? <QrCode size={13} aria-hidden /> : <Check size={13} aria-hidden />}
          <span>
            {!showQrPass
              ? 'Konfirmasi Kehadiran · RSVP'
              : isVipCard
                ? 'VIP Boarding Pass'
                : isEditorial
                  ? 'Admit One · Exhibition Pass'
                  : config.qr.heading}
          </span>
        </span>
        {showQrPass && (
          <span className="font-mono tracking-[0.14em] opacity-80">{guest.inviteToken}</span>
        )}
      </div>

      {/* Gold corner flourishes for VIP Royal */}
      {isVipCard && (
        <>
          <span
            aria-hidden
            className="pointer-events-none absolute left-3 top-12 h-3.5 w-3.5 border-l border-t"
            style={{ borderColor: tokens.accentColor }}
          />
          <span
            aria-hidden
            className="pointer-events-none absolute right-3 top-12 h-3.5 w-3.5 border-r border-t"
            style={{ borderColor: tokens.accentColor }}
          />
          <span
            aria-hidden
            className="pointer-events-none absolute bottom-3 left-3 h-3.5 w-3.5 border-b border-l"
            style={{ borderColor: tokens.accentColor }}
          />
          <span
            aria-hidden
            className="pointer-events-none absolute bottom-3 right-3 h-3.5 w-3.5 border-b border-r"
            style={{ borderColor: tokens.accentColor }}
          />
        </>
      )}

      <div className="px-5 py-6 text-center">
        <p
          className="text-[10px] font-semibold uppercase tracking-[0.2em]"
          style={{ color: tokens.mutedColor }}
        >
          Tamu Undangan
        </p>
        <h3
          className="inv-display mt-1.5 text-2xl font-medium leading-snug"
          style={{ color: tokens.inkColor }}
        >
          {guestDisplay}
        </h3>

        <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
          <span
            className="inline-flex items-center gap-1 rounded-full border px-3 py-0.5 text-xs font-semibold tabular-nums"
            style={{
              backgroundColor: tokens.elevatedBg,
              borderColor: tokens.borderColor,
              color: tokens.inkColor,
            }}
          >
            <Users size={12} aria-hidden />
            {displayPax} orang
          </span>
          {showTableBadge && tableBadge && (
            <span
              className="inline-flex items-center rounded-full px-3 py-0.5 text-xs font-bold"
              style={{
                backgroundColor: tokens.accentSoftBg,
                color: tokens.accentColor,
              }}
            >
              {tableBadge}
            </span>
          )}
        </div>

        {/* Konfirmasi Kehadiran ringkas menyatu di dalam kartu Akses QR */}
        <QrRsvpStrip
          guest={guest}
          variant={isVipCard ? 'keraton' : 'ivory'}
          accentColor={tokens.accentColor}
          editMode={editMode}
          onSubmitRsvp={onSubmitRsvp}
        />

        {showQrPass && (
          <>
            {/* Perforated ticket divider with edge notches */}
            <div className="my-5 flex items-center" aria-hidden>
              <span
                className="-ml-8 h-5 w-5 shrink-0 rounded-full border"
                style={{
                  backgroundColor: tokens.canvasBg,
                  borderColor: isVipCard ? tokens.accentColor : tokens.borderColor,
                }}
              />
              <div
                className="mx-2 flex-1 border-t border-dashed"
                style={{
                  borderColor: isVipCard ? 'rgb(216 183 121 / 0.42)' : tokens.borderColor,
                }}
              />
              <span
                className="-mr-8 h-5 w-5 shrink-0 rounded-full border"
                style={{
                  backgroundColor: tokens.canvasBg,
                  borderColor: isVipCard ? tokens.accentColor : tokens.borderColor,
                }}
              />
            </div>

            {isDeclined && !expandDeclinedQr ? (
              <button
                type="button"
                onClick={() => setExpandDeclinedQr(true)}
                className="inv-press inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-full border px-4 text-[11px] font-bold uppercase tracking-[0.14em]"
                style={{
                  borderColor: isVipCard ? 'rgb(216 183 121 / 0.36)' : tokens.borderColor,
                  color: isVipCard ? tokens.accentColor : tokens.mutedColor,
                }}
              >
                <span>Tampilkan Kode QR</span>
                <ChevronDown size={13} aria-hidden />
              </button>
            ) : (
              <>
                {/* Bingkai gelap anti-silau + alas off-white #EAEAEA (quiet zone >= 4 modul, EC M) */}
                <div
                  className="mx-auto inline-block rounded-2xl border p-2.5 shadow-soft"
                  style={{
                    backgroundColor: '#141715',
                    borderColor: isVipCard ? tokens.accentColor : '#2C2A27',
                  }}
                >
                  <div className="rounded-xl p-2" style={{ backgroundColor: '#EAEAEA' }}>
                    <canvas
                      ref={qrCanvasRef}
                      className="mx-auto block max-w-full rounded-sm"
                      style={{ imageRendering: 'pixelated' }}
                      aria-label="Kode QR kehadiran tamu"
                    />
                  </div>
                </div>

                <p
                  className="mt-3 font-mono text-xs font-bold tracking-[0.18em]"
                  style={{ color: isVipCard ? tokens.accentColor : tokens.inkColor }}
                >
                  {guest.inviteToken}
                </p>
                <p
                  className="mx-auto mt-1 max-w-[270px] text-xs leading-relaxed"
                  style={{ color: tokens.mutedColor }}
                >
                  {config.qr.note}
                </p>

                <button
                  type="button"
                  onClick={handleDownload}
                  className="inv-press mt-5 inline-flex min-h-[46px] w-full items-center justify-center gap-2 rounded-full px-4 text-[11px] font-bold uppercase tracking-[0.14em]"
                  style={{
                    backgroundColor: isEditorial ? '#161513' : tokens.accentColor,
                    color: isEditorial ? '#F8F5F0' : tokens.accentTextOnSolid,
                  }}
                >
                  {downloaded ? <Check size={15} aria-hidden /> : <Download size={15} aria-hidden />}
                  <span>{downloaded ? 'Kartu QR Tersimpan (PNG)' : 'Unduh / Simpan QR'}</span>
                </button>
              </>
            )}
          </>
        )}

        {/* Potongan Bawah Terpadu: Album Acara (tersambung mulus seperti VIP Pass) */}
        {showAlbumStub && (
          <div
            id="inv-sec-album"
            data-section="album"
            onClick={(e) => {
              if (editMode && onSelectAlbumInStudio) {
                e.stopPropagation()
                onSelectAlbumInStudio()
              }
            }}
            className="mt-6 text-center"
          >
            <div className="mb-5 flex items-center" aria-hidden>
              <span
                className="-ml-7 h-4 w-4 shrink-0 rounded-full border"
                style={{
                  backgroundColor: tokens.canvasBg,
                  borderColor: isVipCard
                    ? tokens.accentColor
                    : isEditorial
                      ? '#161513'
                      : tokens.borderColor,
                }}
              />
              <div
                className="mx-2 flex-1 border-t border-dashed"
                style={{
                  borderColor: isVipCard
                    ? 'rgb(216 183 121 / 0.42)'
                    : isEditorial
                      ? 'rgb(22 21 19 / 0.28)'
                      : tokens.borderColor,
                }}
              />
              <span
                className="-mr-7 h-4 w-4 shrink-0 rounded-full border"
                style={{
                  backgroundColor: tokens.canvasBg,
                  borderColor: isVipCard
                    ? tokens.accentColor
                    : isEditorial
                      ? '#161513'
                      : tokens.borderColor,
                }}
              />
            </div>

            <div className="flex flex-col items-center">
              <span
                className="flex h-10 w-10 items-center justify-center rounded-full border"
                style={
                  isEditorial
                    ? {
                        backgroundColor: '#F8F5F0',
                        borderColor: '#161513',
                        color: '#161513',
                      }
                    : {
                        backgroundColor: 'rgb(9 11 10 / 0.65)',
                        borderColor: `color-mix(in srgb, ${tokens.accentColor} 55%, transparent)`,
                        color: tokens.accentColor,
                      }
                }
              >
                <Camera size={16} aria-hidden />
              </span>
              <p
                className="mt-2.5 text-[10px] font-bold uppercase tracking-[0.22em]"
                style={{ color: tokens.accentColor }}
              >
                {config.album.heading || 'Album Acara'}
              </p>
              <p
                className="mx-auto mt-1 max-w-[260px] text-xs leading-relaxed"
                style={{ color: tokens.mutedColor }}
              >
                {albumNote}
              </p>

              {albumHref ? (
                <a
                  href={editMode ? undefined : albumHref}
                  onClick={(e) => {
                    if (editMode) e.preventDefault()
                  }}
                  className="inv-press mt-4 inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-full border px-4 text-[11px] font-bold uppercase tracking-[0.14em]"
                  style={
                    isEditorial
                      ? {
                          backgroundColor: '#FFFFFF',
                          borderColor: '#161513',
                          color: '#161513',
                        }
                      : {
                          backgroundColor: 'rgb(9 11 10 / 0.55)',
                          borderColor: tokens.accentColor,
                          color: tokens.accentColor,
                        }
                  }
                >
                  <Camera size={14} aria-hidden />
                  <span>{config.album.ctaLabel || 'Buka Album Acara'}</span>
                </a>
              ) : (
                <p className="mt-3 text-[11px]" style={{ color: tokens.mutedColor }}>
                  Tautan otomatis aktif ketika modul Album Acara dinyalakan.
                </p>
              )}
            </div>
          </div>
        )}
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
  bgPhotoUrl?: string
}) {
  if (!albumHref && !editMode) return null
  const isEditorial = (tokens.qrCardVariant ?? 'editorial') === 'editorial'
  const isVipCard = tokens.qrCardVariant === 'royal-vip'
  const albumNote =
    config.album.note.trim() || 'Abadikan & bagikan foto candid Anda di Album Acara'

  return (
    <div
      className={`relative overflow-hidden border px-5 py-6 text-center ${
        isVipCard ? 'inv-vip-gold-card' : ''
      }`}
      style={{
        backgroundColor: isVipCard ? undefined : tokens.surfaceBg,
        borderColor: isEditorial
          ? '#161513'
          : isVipCard
            ? tokens.accentColor
            : tokens.borderColor,
        borderRadius: isEditorial ? '4px' : tokens.cardRadius,
      }}
    >
      <div className="flex flex-col items-center">
        <span
          className="flex h-11 w-11 items-center justify-center rounded-full border"
          style={
            isEditorial
              ? {
                  backgroundColor: '#F8F5F0',
                  borderColor: '#161513',
                  color: '#161513',
                }
              : {
                  backgroundColor: 'rgb(9 11 10 / 0.65)',
                  borderColor: `color-mix(in srgb, ${tokens.accentColor} 55%, transparent)`,
                  color: tokens.accentColor,
                }
          }
        >
          <Camera size={18} aria-hidden />
        </span>
        <p
          className="mt-3 text-[10px] font-bold uppercase tracking-[0.22em]"
          style={{ color: tokens.accentColor }}
        >
          Galeri Bersama
        </p>
        <h3
          className="inv-display mt-1 text-2xl font-normal leading-tight"
          style={{ color: tokens.inkColor }}
        >
          {config.album.heading || 'Album Acara'}
        </h3>
        <p
          className="mx-auto mt-1.5 max-w-[268px] text-xs leading-relaxed"
          style={{ color: tokens.mutedColor }}
        >
          {albumNote}
        </p>

        {albumHref ? (
          <a
            href={editMode ? undefined : albumHref}
            onClick={(e) => {
              if (editMode) e.preventDefault()
            }}
            className="inv-press mt-5 inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-full border px-4 text-[11px] font-bold uppercase tracking-[0.14em]"
            style={
              isEditorial
                ? {
                    backgroundColor: '#161513',
                    borderColor: '#161513',
                    color: '#F8F5F0',
                  }
                : {
                    backgroundColor: 'rgb(9 11 10 / 0.55)',
                    borderColor: tokens.accentColor,
                    color: tokens.accentColor,
                  }
            }
          >
            <Camera size={14} aria-hidden />
            <span>{config.album.ctaLabel || 'Buka Album Acara'}</span>
          </a>
        ) : (
          <p className="mt-3 text-[11px]" style={{ color: tokens.mutedColor }}>
            Tautan otomatis aktif ketika modul Album Acara dinyalakan.
          </p>
        )}
      </div>
    </div>
  )
}

/* -------------------------------- GiftBlock -------------------------------- */

function StylizedDummyQris({
  tokens,
  label,
}: {
  tokens: TemplateVisualTokens
  label: string
}) {
  const boxRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const nearViewport = useNearViewport(boxRef, { rootMargin: '260px 0px' })

  const qrColors = useMemo(() => {
    if (tokens.isDark) {
      return {
        bgColor: '#0E1110',
        moduleColor: tokens.accentColor,
        eyeColor: tokens.inkColor,
      }
    }
    return {
      bgColor: tokens.surfaceBg,
      moduleColor: tokens.inkColor,
      eyeColor: tokens.accentColor,
    }
  }, [tokens.isDark, tokens.surfaceBg, tokens.inkColor, tokens.accentColor])

  useEffect(() => {
    if (!nearViewport) return
    let cancelled = false
    void import('../../lib/qrPassCard').then(({ drawStylizedQrToCanvas, DUMMY_QRIS_PAYLOAD }) => {
      if (cancelled) return
      const canvas = canvasRef.current
      if (!canvas) return
      drawStylizedQrToCanvas(canvas, DUMMY_QRIS_PAYLOAD, {
        sizePx: 184,
        bgColor: qrColors.bgColor,
        moduleColor: qrColors.moduleColor,
        eyeColor: qrColors.eyeColor,
      })
    })
    return () => {
      cancelled = true
    }
  }, [nearViewport, qrColors])

  return (
    <div
      ref={boxRef}
      className="border p-4 text-center"
      style={{
        backgroundColor: tokens.surfaceBg,
        borderColor: tokens.borderColor,
        borderRadius: tokens.cardRadius,
      }}
    >
      <div className="flex items-center justify-center gap-2">
        <p
          className="text-[10px] font-bold uppercase tracking-[0.18em]"
          style={{ color: tokens.accentColor }}
        >
          {label || 'Pindai QRIS'}
        </p>
        <span
          className="rounded-full border px-2 py-0.5 text-[9px] font-bold uppercase tracking-[0.14em]"
          style={{
            borderColor: tokens.borderColor,
            backgroundColor: tokens.accentSoftBg,
            color: tokens.mutedColor,
          }}
        >
          Contoh
        </span>
      </div>

      <div
        className="mx-auto mt-3 inline-flex items-center justify-center rounded-2xl border p-3 shadow-soft"
        style={{
          backgroundColor: qrColors.bgColor,
          borderColor: tokens.borderColor,
        }}
      >
        <canvas
          ref={canvasRef}
          className="block rounded-lg"
          aria-label="Kode QRIS contoh"
        />
      </div>

      <p className="mt-2.5 text-[11px] leading-relaxed" style={{ color: tokens.mutedColor }}>
        QR contoh bawaan — unggah gambar QRIS asli Anda di NERO Studio.
      </p>
    </div>
  )
}

export function GiftBlock({
  config,
  tokens,
  editMode,
  collapsible = false,
}: {
  config: InvitationStudioConfig
  tokens: TemplateVisualTokens
  editMode?: boolean
  collapsible?: boolean
}) {
  const [drawerOpen, setDrawerOpen] = useState(true)
  const [copiedId, setCopiedId] = useState<string | null>(null)
  const [qrisZoomOpen, setQrisZoomOpen] = useState(false)
  const safeQris = sanitizeAssetUrl(config.gift.qrisImageUrl)

  const hasCustomShipping = Boolean(config.gift.shippingAddress.trim())
  const displayAccounts =
    config.gift.accounts.length > 0
      ? config.gift.accounts
      : !safeQris && !hasCustomShipping
        ? DEFAULT_DUMMY_GIFT_ACCOUNTS
        : []

  const isUsingOnlyDummyAccounts =
    displayAccounts.length > 0 && displayAccounts.every((acc) => isDummyGiftAccount(acc))
  const showStylizedDummyQris = !safeQris && (displayAccounts.length === 0 || isUsingOnlyDummyAccounts)

  const hasAnyGift = displayAccounts.length > 0 || Boolean(safeQris) || showStylizedDummyQris || hasCustomShipping
  const isExpanded = Boolean(editMode) || drawerOpen

  const handleCopy = async (id: string, value: string) => {
    if (editMode || !value.trim()) return
    const ok = await copyTextSafe(value.trim())
    if (ok) {
      setCopiedId(id)
      window.setTimeout(() => setCopiedId((curr) => (curr === id ? null : curr)), 2200)
    }
  }

  return (
    <div className="space-y-4">
      {config.gift.intro && (
        <p
          className="mx-auto max-w-[320px] text-center text-xs leading-relaxed"
          style={{ color: tokens.mutedColor }}
        >
          {config.gift.intro}
        </p>
      )}

      {collapsible && !editMode && hasAnyGift && (
        <div className="text-center">
          <button
            type="button"
            onClick={() => setDrawerOpen((v) => !v)}
            aria-expanded={isExpanded}
            className={
              tokens.ctaTheme
                ? `${
                    isExpanded
                      ? (tokens.ctaTheme.secondaryClassName ?? 'inv-press')
                      : (tokens.ctaTheme.primaryClassName ?? 'inv-press')
                  } inline-flex min-h-[44px] items-center justify-center gap-2 rounded-full px-6 text-[11px] font-semibold uppercase tracking-[0.16em] shadow-soft`
                : 'inv-press inline-flex min-h-[44px] items-center justify-center gap-2 rounded-full border px-6 text-xs font-bold uppercase tracking-[0.14em]'
            }
            style={
              tokens.ctaTheme
                ? isExpanded
                  ? {
                      backgroundColor: tokens.ctaTheme.secondaryBg,
                      borderColor: tokens.ctaTheme.secondaryBorder,
                      color: tokens.ctaTheme.secondaryText,
                    }
                  : {
                      backgroundColor: tokens.ctaTheme.primaryBg,
                      borderColor: tokens.ctaTheme.primaryBorder,
                      color: tokens.ctaTheme.primaryText,
                    }
                : {
                    backgroundColor: isExpanded ? tokens.accentSoftBg : tokens.accentColor,
                    borderColor: tokens.accentColor,
                    color: isExpanded ? tokens.accentColor : tokens.accentTextOnSolid,
                  }
            }
          >
            <Gift size={14} aria-hidden />
            <span>{isExpanded ? 'Sembunyikan Tanda Kasih' : 'Kirim Tanda Kasih'}</span>
            {isExpanded ? <ChevronUp size={14} aria-hidden /> : <ChevronDown size={14} aria-hidden />}
          </button>
        </div>
      )}

      <AnimatePresence initial={false}>
        {isExpanded && (
          <motion.div
            key="gift-drawer"
            initial={collapsible && !editMode ? { opacity: 0, y: 12 } : false}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            transition={{ duration: 0.28, ease: LUXURY_EASE }}
            className="space-y-3"
          >
            {!hasAnyGift && editMode && (
              <div
                className="border border-dashed px-4 py-6 text-center text-xs"
                style={{
                  borderColor: tokens.borderColor,
                  color: tokens.mutedColor,
                  borderRadius: tokens.cardRadius,
                }}
              >
                Tambahkan nomor rekening bank, gambar QRIS, atau alamat kirim kado di panel Inspektor.
              </div>
            )}

            {displayAccounts.map((acc) => {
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
                        className="text-[10px] font-bold uppercase tracking-[0.18em]"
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
                      className={
                        tokens.ctaTheme
                          ? `${
                              isCopied
                                ? (tokens.ctaTheme.secondaryClassName ?? 'inv-press')
                                : (tokens.ctaTheme.primaryClassName ?? 'inv-press')
                            } inline-flex min-h-[38px] shrink-0 items-center gap-1.5 rounded-full px-3.5 text-[10.5px] font-semibold uppercase tracking-[0.12em]`
                          : 'inv-press inline-flex min-h-[38px] shrink-0 items-center gap-1.5 rounded-full border px-3.5 text-xs font-bold'
                      }
                      style={
                        tokens.ctaTheme
                          ? isCopied
                            ? {
                                backgroundColor: tokens.ctaTheme.secondaryBg,
                                borderColor: tokens.ctaTheme.secondaryBorder,
                                color: tokens.ctaTheme.secondaryText,
                              }
                            : {
                                backgroundColor: tokens.ctaTheme.primaryBg,
                                borderColor: tokens.ctaTheme.primaryBorder,
                                color: tokens.ctaTheme.primaryText,
                              }
                          : {
                              backgroundColor: isCopied ? tokens.accentColor : tokens.accentSoftBg,
                              borderColor: tokens.borderColor,
                              color: isCopied ? tokens.accentTextOnSolid : tokens.accentColor,
                            }
                      }
                    >
                      {isCopied ? <Check size={13} aria-hidden /> : <Copy size={13} aria-hidden />}
                      <span>{isCopied ? 'Tersalin' : 'Salin Nomor'}</span>
                    </button>
                  </div>
                </div>
              )
            })}

            {safeQris ? (
              <div
                className="border p-4 text-center"
                style={{
                  backgroundColor: tokens.surfaceBg,
                  borderColor: tokens.borderColor,
                  borderRadius: tokens.cardRadius,
                }}
              >
                <p
                  className="text-[10px] font-bold uppercase tracking-[0.18em]"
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
                    decoding="async"
                    className="mx-auto max-h-56 w-auto rounded-lg object-contain"
                  />
                </button>
                <p className="mt-2 text-[11px]" style={{ color: tokens.mutedColor }}>
                  Ketuk gambar untuk memperbesar QRIS
                </p>
              </div>
            ) : (
              showStylizedDummyQris && (
                <StylizedDummyQris
                  tokens={tokens}
                  label={config.gift.qrisLabel || 'Pindai QRIS'}
                />
              )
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
                      className="inline-flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.16em]"
                      style={{ color: tokens.accentColor }}
                    >
                      <Gift size={12} aria-hidden /> Kirim Kado Fisik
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
                    className={
                      tokens.ctaTheme
                        ? `${
                            copiedId === 'shipping'
                              ? (tokens.ctaTheme.secondaryClassName ?? 'inv-press')
                              : (tokens.ctaTheme.primaryClassName ?? 'inv-press')
                          } inline-flex min-h-[36px] shrink-0 items-center gap-1 rounded-full px-3.5 text-[10.5px] font-semibold uppercase tracking-[0.12em]`
                        : 'inv-press inline-flex min-h-[36px] shrink-0 items-center gap-1 rounded-full border px-3 text-xs font-bold'
                    }
                    style={
                      tokens.ctaTheme
                        ? copiedId === 'shipping'
                          ? {
                              backgroundColor: tokens.ctaTheme.secondaryBg,
                              borderColor: tokens.ctaTheme.secondaryBorder,
                              color: tokens.ctaTheme.secondaryText,
                            }
                          : {
                              backgroundColor: tokens.ctaTheme.primaryBg,
                              borderColor: tokens.ctaTheme.primaryBorder,
                              color: tokens.ctaTheme.primaryText,
                            }
                        : {
                            backgroundColor:
                              copiedId === 'shipping' ? tokens.accentColor : tokens.accentSoftBg,
                            borderColor: tokens.borderColor,
                            color:
                              copiedId === 'shipping' ? tokens.accentTextOnSolid : tokens.accentColor,
                          }
                    }
                  >
                    {copiedId === 'shipping' ? (
                      <Check size={12} aria-hidden />
                    ) : (
                      <Copy size={12} aria-hidden />
                    )}
                    <span>{copiedId === 'shipping' ? 'Tersalin' : 'Salin'}</span>
                  </button>
                </div>
              </div>
            )}
          </motion.div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {qrisZoomOpen && safeQris && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            role="dialog"
            aria-modal="true"
            aria-label="Perbesar QRIS"
            className="fixed inset-0 z-[90] flex items-center justify-center bg-black/85 p-5"
            onClick={() => setQrisZoomOpen(false)}
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.94 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.96 }}
              transition={{ duration: 0.22, ease: LUXURY_EASE }}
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
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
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
          className="mx-auto flex h-10 w-10 items-center justify-center rounded-full border"
          style={{
            backgroundColor: tokens.accentSoftBg,
            borderColor: tokens.borderColor,
            color: tokens.accentColor,
          }}
        >
          <MessageSquareHeart size={17} aria-hidden />
        </span>
        <h3
          className="inv-display mt-3 text-2xl font-medium"
          style={{ color: tokens.inkColor }}
        >
          {config.wishes.heading}
        </h3>
        <p className="mt-1 text-xs leading-relaxed" style={{ color: tokens.mutedColor }}>
          {config.wishes.subtitle}
        </p>
      </div>

      <form className="mt-5 space-y-3" onSubmit={(e) => void handleSubmit(e)}>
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
          className={
            tokens.ctaTheme
              ? `${tokens.ctaTheme.primaryClassName ?? 'inv-press'} inline-flex min-h-[46px] w-full items-center justify-center gap-2 rounded-full px-5 text-[11px] font-semibold uppercase tracking-[0.16em] shadow-soft`
              : 'inv-press inline-flex min-h-[46px] w-full items-center justify-center gap-2 rounded-full px-4 text-xs font-bold uppercase tracking-[0.12em] disabled:opacity-45'
          }
          style={
            tokens.ctaTheme
              ? {
                  backgroundColor: tokens.ctaTheme.primaryBg,
                  borderColor: tokens.ctaTheme.primaryBorder,
                  color: tokens.ctaTheme.primaryText,
                }
              : {
                  backgroundColor: tokens.accentColor,
                  color: tokens.accentTextOnSolid,
                }
          }
        >
          {submitting ? (
            <>
              <Loader2 size={15} className="animate-spin" aria-hidden />
              <span>Mengirim ucapan…</span>
            </>
          ) : (
            <>
              <Send size={14} aria-hidden />
              <span>Kirim Ucapan</span>
            </>
          )}
        </button>
      </form>

      {/* Daftar ucapan disetujui + Balasan Pengantin */}
      <div className="mt-6 border-t pt-4" style={{ borderColor: tokens.borderColor }}>
        <div className="mb-3 flex items-center justify-between gap-2">
          <span
            className="text-[10px] font-bold uppercase tracking-[0.18em]"
            style={{ color: tokens.mutedColor }}
          >
            Buku Tamu Digital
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

                  {w.coupleReply && (
                    <div
                      className="mt-2.5 rounded-xl border-l-2 px-3 py-2"
                      style={{
                        backgroundColor: tokens.accentSoftBg,
                        borderLeftColor: tokens.accentColor,
                      }}
                    >
                      <p
                        className="text-[10px] font-bold uppercase tracking-[0.14em]"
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
  indexLabel,
  hideMapsButton = false,
}: {
  item: InvitationStudioConfig['schedules']['akad']
  tokens: TemplateVisualTokens
  editMode?: boolean
  indexLabel?: string
  hideMapsButton?: boolean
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
      <div className="flex items-baseline justify-between gap-2">
        <p
          className="inv-display text-2xl font-medium"
          style={{ color: tokens.inkColor }}
        >
          {item.title}
        </p>
        {indexLabel && (
          <span
            className="font-mono text-[10px] font-bold tracking-[0.18em]"
            style={{ color: tokens.accentColor }}
          >
            {indexLabel}
          </span>
        )}
      </div>

      <div
        className="my-3 h-px w-full"
        style={{ backgroundColor: tokens.borderColor }}
        aria-hidden
      />

      <div className="space-y-1.5 text-sm">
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
          <p className="flex items-start gap-2 pt-1.5 text-sm font-bold" style={{ color: tokens.inkColor }}>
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

      {safeMaps && !hideMapsButton && (
        <a
          href={editMode ? undefined : safeMaps}
          target="_blank"
          rel="noopener noreferrer"
          onClick={(e) => {
            if (editMode) e.preventDefault()
          }}
          className="inv-press mt-4 inline-flex min-h-[42px] w-full items-center justify-center gap-1.5 rounded-full border px-4 text-xs font-bold uppercase tracking-[0.12em]"
          style={{
            backgroundColor: tokens.accentSoftBg,
            borderColor: tokens.accentColor,
            color: tokens.accentColor,
          }}
        >
          <MapPin size={13} aria-hidden />
          <span>Petunjuk Lokasi</span>
        </a>
      )}
    </div>
  )
}

/* --------------------- Stylized Interactive Venue Map --------------------- */

export interface VenueMapLocationInput {
  id?: string
  label?: string
  mapsUrl?: string
  venueName?: string
  address?: string
}

export interface StylizedVenueMapProps {
  locations?: readonly VenueMapLocationInput[]
  mapsUrl?: string
  venueName?: string
  address?: string
  label?: string
  variant: 'palembang' | 'ivory' | 'keraton'
  tokens: TemplateVisualTokens
  crownAssetUrl?: string
  accentBorderColor?: string
  ctaBgColor?: string
  ctaTextColor?: string
  ctaBorderColor?: string
  editMode?: boolean
  reducedMotion?: boolean
  scrollContainerRef?: RefObject<HTMLDivElement | null>
}

export function StylizedVenueMap({
  locations,
  mapsUrl,
  venueName,
  address,
  label,
  variant,
  tokens,
  crownAssetUrl,
  accentBorderColor,
  ctaBgColor,
  ctaTextColor,
  ctaBorderColor,
  editMode = false,
  reducedMotion = false,
  scrollContainerRef,
}: StylizedVenueMapProps) {
  const mapFrameRef = useRef<HTMLDivElement>(null)
  const shouldMountIframe = useNearViewport(mapFrameRef, {
    rootRef: scrollContainerRef,
    rootMargin: '320px 0px',
    skip: editMode,
  })
  const [activeIdx, setActiveIdx] = useState(0)
  const [clarified, setClarified] = useState(false)

  const resolvedLocations = useMemo(() => {
    const rawList: VenueMapLocationInput[] =
      locations && locations.length > 0
        ? [...locations]
        : [{ id: 'primary', label, mapsUrl, venueName, address }]

    const out: {
      id: string
      label: string
      venueName: string
      address: string
      embedUrl: string
      externalUrl: string
      queryKey: string
    }[] = []
    const seen = new Set<string>()

    rawList.forEach((loc, idx) => {
      const parsed = parseGoogleMapsLocation({
        mapsUrl: loc.mapsUrl,
        venueName: loc.venueName,
        address: loc.address,
      })
      if (!parsed) return
      const key = parsed.query.toLowerCase()
      if (seen.has(key)) return
      seen.add(key)
      out.push({
        id: loc.id || `loc-${idx}`,
        label: loc.label?.trim() || loc.venueName?.trim() || `Lokasi ${idx + 1}`,
        venueName: loc.venueName?.trim() || '',
        address: loc.address?.trim() || '',
        embedUrl: parsed.embedUrl,
        externalUrl: parsed.externalUrl,
        queryKey: key,
      })
    })
    return out
  }, [locations, label, mapsUrl, venueName, address])

  const safeIdx = resolvedLocations.length > 0 ? Math.min(activeIdx, resolvedLocations.length - 1) : 0
  const current = resolvedLocations[safeIdx]

  useEffect(() => {
    setClarified(false)
  }, [current?.embedUrl])

  if (!current) {
    if (!editMode) return null
    return (
      <div
        className="border border-dashed px-4 py-5 text-center text-xs"
        style={{
          borderColor: accentBorderColor || tokens.borderColor,
          color: tokens.mutedColor,
          borderRadius: variant === 'palembang' ? '4px' : tokens.cardRadius,
        }}
      >
        Tambahkan nama venue, alamat, atau tautan Google Maps di Inspektor untuk menampilkan peta bergaya.
      </div>
    )
  }

  const isPalembang = variant === 'palembang'
  const isIvory = variant === 'ivory'
  const isKeraton = variant === 'keraton'
  const frameBorderColor = accentBorderColor || tokens.borderColor
  const frameRadius = isPalembang ? '4px' : isIvory ? '2px' : '14px'
  const frameBg = isPalembang ? '#E8DEC7' : isIvory ? '#ECE7DF' : '#101311'

  const mapFilterClass = isPalembang
    ? 'inv-venue-map--palembang'
    : isIvory
      ? 'inv-venue-map--ivory'
      : 'inv-venue-map--keraton'

  return (
    <div className="relative">
      {/* Pemilih venue ringkas hanya muncul bila Akad & Resepsi memiliki lokasi peta berbeda */}
      {resolvedLocations.length > 1 && (
        <div
          role="tablist"
          aria-label="Pilih peta lokasi acara"
          className="mb-3 flex items-center justify-center gap-2"
        >
          {resolvedLocations.map((loc, idx) => {
            const selected = idx === safeIdx
            return (
              <button
                key={loc.id}
                type="button"
                role="tab"
                aria-selected={selected}
                disabled={editMode}
                onClick={() => setActiveIdx(idx)}
                className="inv-press min-h-[34px] rounded-full border px-3.5 text-[10.5px] font-bold uppercase tracking-[0.14em]"
                style={{
                  backgroundColor: selected
                    ? ctaBgColor || tokens.accentColor
                    : tokens.surfaceBg,
                  borderColor: selected
                    ? ctaBorderColor || accentBorderColor || tokens.accentColor
                    : frameBorderColor,
                  color: selected
                    ? ctaTextColor || tokens.accentTextOnSolid
                    : tokens.mutedColor,
                }}
              >
                {loc.label}
              </button>
            )
          })}
        </div>
      )}

      {/* Mahkota Mini Palembang di Puncak Tengah Bingkai Peta */}
      {isPalembang && crownAssetUrl && (
        <CeremonialReveal
          tier="ornament"
          y={-12}
          scale={1.03}
          instant={editMode}
          reducedMotion={reducedMotion}
          scrollContainerRef={scrollContainerRef}
          className="pointer-events-none relative z-20 -mb-[14px] flex justify-center select-none"
        >
          <img
            src={crownAssetUrl}
            alt=""
            width={960}
            height={240}
            loading="lazy"
            decoding="async"
            className="aspect-[4/1] w-[212px] max-w-[72%] object-contain"
          />
        </CeremonialReveal>
      )}

      {/* Bingkai Peta Interaktif 16:10 Bergaya — iframe hanya dipasang saat mendekati viewport */}
      <div
        ref={mapFrameRef}
        data-clarified={clarified ? 'true' : 'false'}
        onPointerDown={() => {
          if (!editMode) setClarified(true)
        }}
        onPointerLeave={() => {
          if (clarified) setClarified(false)
        }}
        className={`inv-venue-map-frame ${mapFilterClass} relative aspect-[16/10] w-full overflow-hidden border shadow-soft`}
        style={{
          borderColor: frameBorderColor,
          borderRadius: frameRadius,
          backgroundColor: frameBg,
        }}
      >
        {shouldMountIframe ? (
          <iframe
            key={current.embedUrl}
            src={current.embedUrl}
            title={`Peta lokasi ${current.venueName || current.label}`}
            loading="lazy"
            referrerPolicy="no-referrer-when-downgrade"
            className={`inv-venue-map-iframe h-full w-full border-0 ${
              editMode ? 'pointer-events-none' : 'pointer-events-auto'
            }`}
          />
        ) : (
          <div
            aria-hidden
            className="flex h-full w-full flex-col items-center justify-center gap-2 px-4 text-center"
            style={{ color: tokens.mutedColor }}
          >
            <MapPin size={20} style={{ color: tokens.accentColor }} />
            <span className="text-[11px] font-semibold tracking-wide">
              {current.venueName || current.label}
            </span>
          </div>
        )}

        {/* Garis rambut emas halus di tepi dalam peta Palembang & Keraton */}
        {(isPalembang || isKeraton) && (
          <span
            aria-hidden
            className="pointer-events-none absolute inset-1.5 border"
            style={{
              borderColor: isPalembang
                ? 'rgb(201 162 91 / 0.45)'
                : `color-mix(in srgb, ${tokens.accentColor} 38%, transparent)`,
              borderRadius: isPalembang ? '2px' : '10px',
            }}
          />
        )}
      </div>

      {/* Tombol Arah Google Maps */}
      <div className="mt-4 text-center">
        <a
          href={editMode ? undefined : current.externalUrl}
          target="_blank"
          rel="noopener noreferrer"
          onClick={(e) => {
            if (editMode) e.preventDefault()
          }}
          className={
            tokens.ctaTheme
              ? `${tokens.ctaTheme.primaryClassName ?? 'inv-press'} inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-full px-6 text-[11px] font-semibold uppercase tracking-[0.16em] shadow-soft`
              : 'inv-press inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-full border px-6 text-[11px] font-bold uppercase tracking-[0.14em]'
          }
          style={
            tokens.ctaTheme
              ? {
                  backgroundColor: ctaBgColor || tokens.ctaTheme.primaryBg,
                  borderColor: ctaBorderColor || tokens.ctaTheme.primaryBorder,
                  color: ctaTextColor || tokens.ctaTheme.primaryText,
                }
              : {
                  backgroundColor:
                    ctaBgColor || (isIvory ? '#161513' : tokens.accentSoftBg),
                  borderColor:
                    ctaBorderColor || (isIvory ? '#161513' : accentBorderColor || tokens.accentColor),
                  color:
                    ctaTextColor || (isIvory ? '#F8F5F0' : tokens.accentColor),
                }
          }
        >
          <MapPin size={13} aria-hidden />
          <span>Buka di Google Maps</span>
        </a>
      </div>
    </div>
  )
}

/* --------------------- Editorial / Filmstrip / Royal Gallery --------------------- */

export interface GalleryDisplayPhoto {
  id: string
  url: string
  caption: string
  aspect?: 'portrait' | 'landscape'
}

export function InvitationGalleryGrid({
  photos,
  tokens,
  editMode,
  variant = 'editorial',
  previewInStudio = false,
  scrollContainerRef,
}: {
  photos: readonly GalleryDisplayPhoto[]
  tokens: TemplateVisualTokens
  editMode?: boolean
  variant?: 'editorial' | 'royal'
  previewInStudio?: boolean
  scrollContainerRef?: RefObject<HTMLDivElement | null>
}) {
  const [activeIdx, setActiveIdx] = useState<number | null>(null)
  const reducedMotion = usePrefersReducedMotion()

  const validPhotos = useMemo(
    () =>
      photos
        .map((p) => ({ ...p, safeUrl: sanitizeAssetUrl(p.url) }))
        .filter((p): p is typeof p & { safeUrl: string } => Boolean(p.safeUrl)),
    [photos],
  )

  useEffect(() => {
    if (activeIdx === null) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setActiveIdx(null)
      if (e.key === 'ArrowRight') {
        setActiveIdx((curr) => (curr === null ? null : (curr + 1) % validPhotos.length))
      }
      if (e.key === 'ArrowLeft') {
        setActiveIdx((curr) =>
          curr === null ? null : (curr - 1 + validPhotos.length) % validPhotos.length,
        )
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [activeIdx, validPhotos.length])

  if (validPhotos.length === 0) return null

  const total = validPhotos.length
  const tileBg = variant === 'royal' ? '#121614' : tokens.elevatedBg

  const renderFlushTile = (
    photo: (typeof validPhotos)[number],
    realIdx: number,
    containerClass: string,
  ) => (
    <button
      type="button"
      onClick={() => !editMode && setActiveIdx(realIdx)}
      aria-label={photo.caption ? `Perbesar foto: ${photo.caption}` : `Perbesar foto ${realIdx + 1}`}
      className={`inv-collage-card inv-press group relative block w-full overflow-hidden rounded-none text-left ${containerClass}`}
      style={{ backgroundColor: tileBg }}
    >
      <img
        src={photo.safeUrl}
        alt={photo.caption || `Foto galeri ${realIdx + 1}`}
        loading="lazy"
        decoding="async"
        className="inv-collage-img h-full w-full object-cover object-[50%_26%]"
      />
    </button>
  )

  const renderGrid = () => {
    /* Razor-sharp borderless flush art-book layout (zero borders, zero corner radius, zero uneven gaps) */
    const lead = validPhotos[0]
    const useFlushBento = total >= 4
    const tailStartIdx = useFlushBento ? 4 : 3
    const tailPhotos = validPhotos.slice(tailStartIdx)

    const tailRows: (
      | { kind: 'single'; photo: (typeof validPhotos)[number]; realIdx: number }
      | {
          kind: 'pair'
          left: { photo: (typeof validPhotos)[number]; realIdx: number }
          right: { photo: (typeof validPhotos)[number]; realIdx: number }
        }
    )[] = []

    for (let i = 0; i < tailPhotos.length; ) {
      const remaining = tailPhotos.length - i
      if (remaining === 1) {
        tailRows.push({ kind: 'single', photo: tailPhotos[i], realIdx: tailStartIdx + i })
        i += 1
      } else {
        tailRows.push({
          kind: 'pair',
          left: { photo: tailPhotos[i], realIdx: tailStartIdx + i },
          right: { photo: tailPhotos[i + 1], realIdx: tailStartIdx + i + 1 },
        })
        i += 2
      }
    }

    return (
      <div className="space-y-[6px]">
        {/* Baris 1: Foto Hero 16:10 penuh */}
        {lead && (
          <CeremonialReveal
            tier="detail"
            instant={Boolean(editMode)}
            reducedMotion={reducedMotion}
            scrollContainerRef={scrollContainerRef}
          >
            {renderFlushTile(lead, 0, 'aspect-[16/10]')}
          </CeremonialReveal>
        )}

        {/* Baris 2 (2 foto total): 16:10 penuh */}
        {total === 2 && validPhotos[1] && (
          <CeremonialReveal
            tier="detail"
            delayMs={SECTION_BEAT_MS.step}
            instant={Boolean(editMode)}
            reducedMotion={reducedMotion}
            scrollContainerRef={scrollContainerRef}
          >
            {renderFlushTile(validPhotos[1], 1, 'aspect-[16/10]')}
          </CeremonialReveal>
        )}

        {/* Baris 2 (3 foto total): Split asimetris 58/42 dengan tinggi 100% sama */}
        {total === 3 && validPhotos[1] && validPhotos[2] && (
          <CeremonialReveal
            tier="detail"
            delayMs={SECTION_BEAT_MS.step}
            instant={Boolean(editMode)}
            reducedMotion={reducedMotion}
            scrollContainerRef={scrollContainerRef}
          >
            <div
              className={`grid grid-cols-[minmax(0,58fr)_minmax(0,42fr)] gap-[6px] ${
                previewInStudio ? 'h-[228px]' : 'h-[264px]'
              }`}
            >
              {renderFlushTile(validPhotos[1], 1, 'h-full')}
              {renderFlushTile(validPhotos[2], 2, 'h-full')}
            </div>
          </CeremonialReveal>
        )}

        {/* Baris 2 (4+ foto): Bento 2-baris rata presisi (Kiri row-span-2 + 2 Kanan sejajar) */}
        {useFlushBento && validPhotos[1] && validPhotos[2] && validPhotos[3] && (
          <CeremonialReveal
            tier="detail"
            delayMs={SECTION_BEAT_MS.step}
            instant={Boolean(editMode)}
            reducedMotion={reducedMotion}
            scrollContainerRef={scrollContainerRef}
          >
            <div
              className={`grid grid-cols-[minmax(0,56fr)_minmax(0,44fr)] grid-rows-2 gap-[6px] ${
                previewInStudio ? 'h-[272px]' : 'h-[312px]'
              }`}
            >
              <div className="row-span-2 h-full min-h-0">
                {renderFlushTile(validPhotos[1], 1, 'h-full')}
              </div>
              <div className="h-full min-h-0">
                {renderFlushTile(validPhotos[2], 2, 'h-full')}
              </div>
              <div className="h-full min-h-0">
                {renderFlushTile(validPhotos[3], 3, 'h-full')}
              </div>
            </div>
          </CeremonialReveal>
        )}

        {/* Baris 3+ (5+ foto): Pasangan 2-kolom sama tinggi atau penutup 16:10 */}
        {tailRows.map((row) =>
          row.kind === 'single' ? (
            <CeremonialReveal
              key={row.photo.id}
              tier="detail"
              delayMs={SECTION_BEAT_MS.step}
              instant={Boolean(editMode)}
              reducedMotion={reducedMotion}
              scrollContainerRef={scrollContainerRef}
            >
              {renderFlushTile(row.photo, row.realIdx, 'aspect-[16/10]')}
            </CeremonialReveal>
          ) : (
            <CeremonialReveal
              key={`${row.left.photo.id}-${row.right.photo.id}`}
              tier="detail"
              delayMs={SECTION_BEAT_MS.step}
              instant={Boolean(editMode)}
              reducedMotion={reducedMotion}
              scrollContainerRef={scrollContainerRef}
            >
              <div
                className={`grid grid-cols-2 gap-[6px] ${
                  previewInStudio ? 'h-[192px]' : 'h-[220px]'
                }`}
              >
                {renderFlushTile(row.left.photo, row.left.realIdx, 'h-full')}
                {renderFlushTile(row.right.photo, row.right.realIdx, 'h-full')}
              </div>
            </CeremonialReveal>
          ),
        )}
      </div>
    )
  }

  return (
    <>
      {renderGrid()}

      <AnimatePresence>
        {activeIdx !== null && validPhotos[activeIdx] && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            role="dialog"
            aria-modal="true"
            aria-label="Pratinjau foto galeri"
            className="fixed inset-0 z-[90] flex flex-col items-center justify-center bg-black/92 p-4"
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

            {validPhotos.length > 1 && (
              <>
                <button
                  type="button"
                  aria-label="Foto sebelumnya"
                  onClick={(e) => {
                    e.stopPropagation()
                    setActiveIdx((activeIdx - 1 + validPhotos.length) % validPhotos.length)
                  }}
                  className="absolute left-3 top-1/2 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full bg-white/15 text-white"
                >
                  <ChevronLeft size={20} aria-hidden />
                </button>
                <button
                  type="button"
                  aria-label="Foto berikutnya"
                  onClick={(e) => {
                    e.stopPropagation()
                    setActiveIdx((activeIdx + 1) % validPhotos.length)
                  }}
                  className="absolute right-3 top-1/2 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full bg-white/15 text-white"
                >
                  <ChevronRight size={20} aria-hidden />
                </button>
              </>
            )}

            <motion.img
              key={validPhotos[activeIdx].id}
              initial={{ opacity: 0, scale: 0.94 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.96 }}
              transition={{ duration: 0.24, ease: LUXURY_EASE }}
              src={validPhotos[activeIdx].safeUrl}
              alt={validPhotos[activeIdx].caption || 'Foto prewedding'}
              className="max-h-[78dvh] max-w-full rounded-xl object-contain"
              onClick={(e) => e.stopPropagation()}
            />
            {validPhotos[activeIdx].caption && (
              <p className="mt-3 max-w-md text-center text-xs tracking-wide text-white/85">
                {validPhotos[activeIdx].caption}
              </p>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </>
  )
}

/* ------------------ Audio Hook, Equalizer & Floating Chrome ------------------ */

export function MusicEqualizerBars({
  playing,
  color,
  className = '',
}: {
  playing: boolean
  color: string
  className?: string
}) {
  return (
    <span
      aria-hidden
      className={`inline-flex h-3 items-end gap-[2.5px] ${className}`}
    >
      <span
        className={`inv-eq-bar h-full w-[2.5px] rounded-full ${
          playing ? 'inv-eq-bar--1' : ''
        }`}
        style={{
          backgroundColor: color,
          transform: playing ? undefined : 'scaleY(0.35)',
        }}
      />
      <span
        className={`inv-eq-bar h-full w-[2.5px] rounded-full ${
          playing ? 'inv-eq-bar--2' : ''
        }`}
        style={{
          backgroundColor: color,
          transform: playing ? undefined : 'scaleY(0.62)',
        }}
      />
      <span
        className={`inv-eq-bar h-full w-[2.5px] rounded-full ${
          playing ? 'inv-eq-bar--3' : ''
        }`}
        style={{
          backgroundColor: color,
          transform: playing ? undefined : 'scaleY(0.42)',
        }}
      />
    </span>
  )
}

export function useInvitationAudio(
  audioUrl: string,
  enabled: boolean,
  externalController?: InvitationAudioController,
): InvitationAudioController {
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const [playing, setPlaying] = useState(false)
  const safeAudio = useMemo(
    () => (!externalController && enabled ? sanitizeAssetUrl(audioUrl) : null),
    [audioUrl, enabled, externalController],
  )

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
    const onVideoPlay = () => {
      if (!audio.paused) audio.pause()
    }
    const onVisibilityChange = () => {
      if (document.hidden || document.visibilityState === 'hidden') {
        if (!audio.paused) audio.pause()
      }
    }
    const onPageHide = () => {
      if (!audio.paused) audio.pause()
    }
    audio.addEventListener('play', onPlay)
    audio.addEventListener('pause', onPause)
    window.addEventListener(INVITATION_VIDEO_PLAY_EVENT, onVideoPlay)
    document.addEventListener('visibilitychange', onVisibilityChange)
    window.addEventListener('pagehide', onPageHide)
    audioRef.current = audio
    return () => {
      audio.pause()
      audio.removeEventListener('play', onPlay)
      audio.removeEventListener('pause', onPause)
      window.removeEventListener(INVITATION_VIDEO_PLAY_EVENT, onVideoPlay)
      document.removeEventListener('visibilitychange', onVisibilityChange)
      window.removeEventListener('pagehide', onPageHide)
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

  const pause = () => {
    const audio = audioRef.current
    if (!audio) return
    if (!audio.paused) audio.pause()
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

  if (externalController) return externalController

  return {
    hasAudio: Boolean(safeAudio),
    playing,
    unlockAndPlay,
    pause,
    toggle,
  }
}

export function FloatingMusicPill({
  opened,
  tokens,
  hasAudio,
  audioPlaying,
  musicTitle,
  onToggleAudio,
  previewInStudio,
}: {
  opened: boolean
  tokens: TemplateVisualTokens
  hasAudio: boolean
  audioPlaying: boolean
  musicTitle?: string
  onToggleAudio: () => void
  previewInStudio?: boolean
}) {
  if (!opened || previewInStudio || !hasAudio) return null

  const songLabel = musicTitle?.trim() || 'Musik Latar'

  return (
    <motion.div
      initial={{ opacity: 0, y: 14 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.5, ease: LUXURY_EASE, delay: 0.28 }}
      className="pointer-events-none fixed inset-x-0 bottom-[max(1rem,env(safe-area-inset-bottom))] z-40 mx-auto flex max-w-[460px] justify-end px-4"
    >
      <button
        type="button"
        onClick={onToggleAudio}
        aria-label={
          audioPlaying ? `Jeda musik latar: ${songLabel}` : `Putar musik latar: ${songLabel}`
        }
        title={`${audioPlaying ? 'Jeda' : 'Putar'} · ${songLabel}`}
        className="inv-press pointer-events-auto inline-flex min-h-[42px] shrink-0 items-center gap-2 rounded-full border px-3 shadow-soft"
        style={{
          backgroundColor: '#171413',
          borderColor: tokens.accentColor,
          color: '#F5EFE4',
        }}
      >
        <span
          className="flex h-6 w-6 items-center justify-center rounded-full"
          style={{ backgroundColor: tokens.accentColor, color: '#0E100F' }}
        >
          {audioPlaying ? (
            <Pause size={11} fill="currentColor" aria-hidden />
          ) : (
            <Play size={11} className="translate-x-[1px]" fill="currentColor" aria-hidden />
          )}
        </span>
        <MusicEqualizerBars playing={audioPlaying} color={tokens.accentColor} />
      </button>
    </motion.div>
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
  const songLabel = title.trim() || 'Musik Latar'
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation()
        onToggle()
      }}
      title={`${playing ? 'Jeda' : 'Putar'} · ${songLabel}`}
      aria-label={playing ? `Jeda musik: ${songLabel}` : `Putar musik: ${songLabel}`}
      className="inv-press inline-flex min-h-[32px] max-w-full items-center gap-2 rounded-full border px-3 text-[10px] font-bold tracking-wider"
      style={{
        backgroundColor: tokens.isDark ? '#121413' : '#FFFFFF',
        borderColor: tokens.borderColor,
        color: tokens.isDark ? '#F5EFE4' : tokens.inkColor,
      }}
    >
      {playing ? <Pause size={11} aria-hidden /> : <Music size={11} aria-hidden />}
      <span className="max-w-[140px] truncate">{songLabel}</span>
      <MusicEqualizerBars playing={playing} color={tokens.accentColor} className="!h-2.5" />
    </button>
  )
}


/* ------------------ Media Latar Ambient (Foto | Video Latar) ------------------ */

/**
 * Hook kecil: memantau `prefers-reduced-motion: reduce` secara reaktif.
 * Dipakai `<AmbientHeroMedia />` untuk jatuh elegan ke foto poster diam.
 */
export function usePrefersReducedMotion() {
  const [reducedMotion, setReducedMotion] = useState<boolean>(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return false
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches
  })
  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)')
    setReducedMotion(mq.matches)
    const onChange = (e: MediaQueryListEvent) => setReducedMotion(e.matches)
    mq.addEventListener?.('change', onChange)
    return () => mq.removeEventListener?.('change', onChange)
  }, [])
  return reducedMotion
}

export interface AmbientHeroMediaProps {
  /** `true` memutar video latar sinematik; selain itu menampilkan foto poster diam. */
  mediaType: InvitationHeroMediaType
  /** URL video langsung (.mp4 / .webm) — sudah disanitasi di sini sebelum dipasang ke `<video>`. */
  videoUrl: string
  /** URL foto poster yang selalu tampil instan sebelum video selesai dimuat, atau sebagai fallback. */
  posterUrl: string
  alt?: string
  className?: string
  /** Paksa mode foto (mis. prefers-reduced-motion) meski `mediaType === 'video'`. */
  reducedMotion?: boolean
  /** Khusus pratinjau Studio: jangan pernah memakai `loading="lazy"` agar poster langsung tampak. */
  eager?: boolean
  /** Judul/aria-label pilihan untuk pembaca layar; kosong = dekoratif (`aria-hidden`). */
  decorative?: boolean
}

/**
 * Media latar panggung sampul / hero untuk ketiga template:
 * - `photo` (bawaan): `<img>` full-bleed.
 * - `video`: `<video autoPlay muted loop playsInline preload="metadata" poster={...}>`
 *   yang SELALU `muted` sehingga tidak pernah bersaing dengan pengendali Musik Latar.
 * - Bila video gagal dimuat, atau `prefers-reduced-motion: reduce` aktif, komponen
 *   otomatis turun elegan ke `<img>` poster sehingga sampul tidak pernah kosong.
 */
export function AmbientHeroMedia({
  mediaType,
  videoUrl,
  posterUrl,
  alt = '',
  className = '',
  reducedMotion = false,
  decorative = false,
}: AmbientHeroMediaProps) {
  const safePoster = useMemo(() => sanitizeAssetUrl(posterUrl), [posterUrl])
  const safeVideo = useMemo(() => sanitizeHeroVideoUrl(videoUrl), [videoUrl])
  const [videoFailed, setVideoFailed] = useState(false)

  // Bila sumber video berubah, izinkan video dicoba lagi (tanpa siklus retry ketat).
  useEffect(() => {
    setVideoFailed(false)
  }, [safeVideo])

  const playVideo = mediaType === 'video' && Boolean(safeVideo) && !reducedMotion && !videoFailed
  const positionClass = /\b(?:absolute|fixed|sticky)\b/.test(className) ? '' : 'relative'

  return (
    <div
      className={`${positionClass} h-full w-full overflow-hidden ${className}`.trim()}
      {...(decorative ? { 'aria-hidden': true } : (alt ? { role: 'img', 'aria-label': alt } : {}))}
    >
      {/* Poster selalu ada di bawah video: tampil instan dengan prioritas tinggi (LCP) & jadi fallback diam. */}
      {safePoster && (
        <img
          src={safePoster}
          alt=""
          loading="eager"
          fetchPriority="high"
          decoding="async"
          draggable={false}
          className="absolute inset-0 h-full w-full object-cover"
        />
      )}
      {playVideo && safePoster && (
        <video
          key={safeVideo}
          autoPlay
          muted
          loop
          playsInline
          preload="metadata"
          poster={safePoster}
          disablePictureInPicture
          disableRemotePlayback
          aria-hidden
          tabIndex={-1}
          onError={() => setVideoFailed(true)}
          className="absolute inset-0 h-full w-full object-cover"
        >
          <source
            src={safeVideo ?? undefined}
            type={/\.webm(?:$|[?#])/i.test(safeVideo ?? '') ? 'video/webm' : 'video/mp4'}
          />
        </video>
      )}
    </div>
  )
}
