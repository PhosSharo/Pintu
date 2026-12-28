/**
 * Template Premium Flagship: Palembang Royal Papercut 2.5D (`palembang-papercut`)
 *
 * Filosofi desain (Photo-First · Simple & Elegant):
 * - Fotografi mempelai adalah HERO utama; 12 ornamen papercut Palembang asli (`01`–`10`, `12`, `14`)
 *   hadir secara terukur untuk membingkai dan memuliakan foto tanpa pernah mendominasi layar.
 * - Masking prosedural SVG Palembang scalloped-arch (`<clipPath>`) + CSS cloud-mist feather
 *   (`.inv-palembang-cover-mist`, `.inv-palembang-portrait-feather`) + tekstur serat kertas prosedural
 *   (`.inv-palembang-grain`) meleburkan foto secara organik ke panggung kertas gading & songket marun.
 * - Tanpa tumpukan kartu putih generik: profil mempelai bergaya editorial tanpa kotak, jadwal acara
 *   bergaris tipis songket, Kisah Cinta & Galeri Foto menggunakan Karusel 3D Perspektif interaktif
 *   (`drag="x"`, `rotateY`, `scale`, `perspective: 1000px`), dan VIP Palembang QR Pass + Album Acara
 *   menyatu dalam satu kartu kerajaan berperforasi emas.
 *
 * Nol `backdrop-filter: blur()`, nol `transition: all`, animasi GPU-composited (`transform`,
 * `opacity`, `clip-path`), ketat `:focus-visible`, patuh `<MotionConfig reducedMotion="user">`.
 */
import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from 'react'
import { AnimatePresence, MotionConfig, motion, type PanInfo } from 'framer-motion'
import {
  ArrowDown,
  AtSign,
  Calendar,
  Camera,
  Check,
  ChevronLeft,
  ChevronRight,
  Download,
  Expand,
  MapPin,
  QrCode,
  Sparkles,
  Users,
  X,
} from 'lucide-react'
import { fullName } from '../../../lib/guests'
import { formatTableBadgeLabel } from '../../../lib/format'
import { downloadQrPassCard, drawQrToCanvas } from '../../../lib/qrPassCard'
import {
  sanitizeAssetUrl,
  sanitizeExternalHttpUrl,
  TEMPLATE_SHOWCASE_MEDIA,
  type InvitationSectionId,
  type InvitationStudioConfig,
} from '../schema'
import {
  CountdownBlock,
  CoverMusicBadge,
  EditableSectionFrame,
  FloatingInvitationChrome,
  GiftBlock,
  LUXURY_EASE,
  MaskedTextReveal,
  splitCouplePair,
  SpringReveal,
  useInvitationAudio,
  VideoBlock,
  WishesBlock,
  type InvitationTemplateProps,
  type TemplateVisualTokens,
} from '../widgets'

const ASSET_BASE = '/templates/palembang-papercut'

/** 12 aset papercut Palembang terkurasi (seluruh ilustrasi AI berat telah dibersihkan). */
const ASSETS = {
  bgParchment: `${ASSET_BASE}/01-bg-parchment.webp`,
  topArch: `${ASSET_BASE}/02-top-arch.webp`,
  sideLeft: `${ASSET_BASE}/03-side-left.webp`,
  sideRight: `${ASSET_BASE}/04-side-right.webp`,
  bottomLimas: `${ASSET_BASE}/05-bottom-limas.webp`,
  cornerFloraL: `${ASSET_BASE}/06-corner-flora-l.webp`,
  cornerFloraR: `${ASSET_BASE}/07-corner-flora-r.webp`,
  crestDivider: `${ASSET_BASE}/08-crest-divider.webp`,
  petalSprites: `${ASSET_BASE}/09-petal-sprites.webp`,
  bgMaroonSongket: `${ASSET_BASE}/10-bg-maroon-songket.webp`,
  cloudsAwan: `${ASSET_BASE}/12-clouds-awan.webp`,
  hangingTassels: `${ASSET_BASE}/14-hanging-tassels.webp`,
} as const

const SHOWCASE = TEMPLATE_SHOWCASE_MEDIA['palembang-papercut']

/**
 * Partikel kelopak melati & ornamen songket dari sprite sheet 3×2 `09-petal-sprites.webp` (2048×2048).
 * Rasio sel 2:3 (`widthPx` × `widthPx * 1.5`) menjaga `background-size: 300% 200%` bebas distorsi
 * dan bebas kebocoran piksel tetangga. Jumlah dibatasi 4 agar halus & seremonial.
 */
interface PetalSpriteParticle {
  id: string
  bgPos: string
  left: string
  top: string
  widthPx: number
  dx: string
  rot: string
  dur: string
  delay: string
}

const COVER_PETALS: readonly PetalSpriteParticle[] = [
  { id: 'p-melati-1', bgPos: '0% 0%', left: '14%', top: '20%', widthPx: 22, dx: '12px', rot: '22deg', dur: '15.2s', delay: '0s' },
  { id: 'p-bud-r', bgPos: '100% 0%', left: '80%', top: '24%', widthPx: 20, dx: '-14px', rot: '-24deg', dur: '17.4s', delay: '-4.8s' },
  { id: 'p-leaf', bgPos: '100% 100%', left: '76%', top: '52%', widthPx: 21, dx: '-12px', rot: '-28deg', dur: '16.5s', delay: '-9.1s' },
  { id: 'p-star', bgPos: '50% 100%', left: '18%', top: '56%', widthPx: 18, dx: '10px', rot: '30deg', dur: '18.6s', delay: '-2.6s' },
] as const

/* --------------------- Utilitas Warna & Label Palembang --------------------- */

function resolvePalembangPalette(accentHex: string) {
  const normalized = accentHex.trim().toLowerCase()
  const isZamrud = normalized === '#24473a'
  const isMarun = normalized === '#5e1f22'
  const isPerunggu = normalized === '#8c6239'

  const lightAccentText = isZamrud
    ? '#24473A'
    : isMarun
      ? '#5E1F22'
      : isPerunggu
        ? '#7A512A'
        : '#8C6223'

  const primaryCtaBg = isZamrud
    ? '#24473A'
    : isPerunggu
      ? '#6E4623'
      : '#541B1E'

  const darkGold = isZamrud ? '#DFC487' : '#E5C682'
  const borderGold = isZamrud ? '#B89B5E' : isPerunggu ? '#B58958' : '#C9A25B'

  return {
    maroonDeep: '#4A1619',
    maroonSurface: '#541B1E',
    parchmentBg: '#F2EBD9',
    parchmentCard: '#FAF5E9',
    parchmentElevated: '#EFE5CE',
    ivoryInk: '#FAF3E6',
    champagneMuted: '#E5CFAF',
    bodyInkOnLight: '#3A2320',
    mutedOnLight: '#6E4E43',
    lightAccentText,
    primaryCtaBg,
    darkGold,
    borderGold,
  }
}

type PalembangPalette = ReturnType<typeof resolvePalembangPalette>

/**
 * Menentukan label peran mempelai secara cerdas dari `parentNote` agar urutan nama acara
 * (mis. "Adi & Suci" maupun "Adinda & Raka") tidak pernah salah melabeli Putra/Putri.
 */
function inferSpouseRoleLabel(parentNote: string): string {
  if (/\bputra\b/i.test(parentNote)) return 'Mempelai Pria'
  if (/\bputri\b/i.test(parentNote)) return 'Mempelai Wanita'
  return 'Sang Mempelai'
}

/* -------------------------- Sub-Komponen Ornamen 2.5D -------------------------- */

function PalembangCrestDivider({
  className = '',
  widthClass = 'w-[208px]',
}: {
  className?: string
  widthClass?: string
}) {
  return (
    <div className={`flex justify-center ${className}`} aria-hidden>
      <img
        src={ASSETS.crestDivider}
        alt=""
        loading="lazy"
        className={`pointer-events-none aspect-[3/1] max-w-[78%] select-none object-contain ${widthClass}`}
      />
    </div>
  )
}

/**
 * Memisahkan `14-hanging-tassels.webp` (1408×2816) tepat di 50% menjadi dua untai melati
 * mandiri dengan rasio 1:4 (`background-size: 200% 100%`) dan ayunan pendulum berbeda fase.
 */
function SplitHangingTassel({
  side,
  compact = false,
  reducedMotion = false,
  className = '',
}: {
  side: 'left' | 'right'
  compact?: boolean
  reducedMotion?: boolean
  className?: string
}) {
  const animClass = reducedMotion
    ? ''
    : side === 'left'
      ? 'inv-palembang-tassel-l'
      : 'inv-palembang-tassel-r'

  return (
    <div
      aria-hidden
      className={`pointer-events-none select-none ${
        compact ? 'h-[136px] w-[34px]' : 'h-[168px] w-[42px]'
      } ${animClass} ${className}`}
      style={{
        backgroundImage: `url('${ASSETS.hangingTassels}')`,
        backgroundSize: '200% 100%',
        backgroundPosition: side === 'left' ? '0% 0%' : '100% 0%',
        backgroundRepeat: 'no-repeat',
      }}
    />
  )
}

function FloatingPetalSprites({
  particles,
  reducedMotion,
}: {
  particles: readonly PetalSpriteParticle[]
  reducedMotion: boolean
}) {
  if (reducedMotion) return null
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden">
      {particles.map((p) => (
        <span
          key={p.id}
          className="inv-palembang-petal absolute block"
          style={
            {
              left: p.left,
              top: p.top,
              width: `${p.widthPx}px`,
              height: `${Math.round(p.widthPx * 1.5)}px`,
              backgroundImage: `url('${ASSETS.petalSprites}')`,
              backgroundSize: '300% 200%',
              backgroundPosition: p.bgPos,
              backgroundRepeat: 'no-repeat',
              '--petal-dx': p.dx,
              '--petal-rot': p.rot,
              '--petal-dur': p.dur,
              '--petal-delay': p.delay,
            } as CSSProperties
          }
        />
      ))}
    </div>
  )
}

/**
 * Definisi SVG `<clipPath>` lengkung kubah Palembang (scalloped ogee arch) dalam koordinat
 * ternormalisasi `objectBoundingBox` sehingga dapat membungkus foto mempelai di segala rasio.
 */
function PalembangArchClipDefs({ clipId }: { clipId: string }) {
  return (
    <svg
      aria-hidden
      width="0"
      height="0"
      className="pointer-events-none absolute h-0 w-0 overflow-hidden"
    >
      <defs>
        <clipPath id={clipId} clipPathUnits="objectBoundingBox">
          <path d="M 0,1 L 0,0.34 C 0,0.23 0.06,0.16 0.16,0.13 C 0.28,0.1 0.41,0.06 0.5,0 C 0.59,0.06 0.72,0.1 0.84,0.13 C 0.94,0.16 1,0.23 1,0.34 L 1,1 Z" />
        </clipPath>
      </defs>
    </svg>
  )
}

/* --------------------- Karusel 3D Perspektif (Story & Gallery) --------------------- */

interface PerspectiveDeckItem {
  id: string
  imageUrl: string
  alt: string
  badge?: string
  title?: string
  description?: string
}

function computeDeckOffset(index: number, activeIndex: number, total: number): number {
  if (total <= 1) return 0
  if (total === 2) return index === activeIndex ? 0 : 1
  let diff = index - activeIndex
  const half = total / 2
  if (diff > half) diff -= total
  if (diff < -half) diff += total
  return diff
}

function PalembangPerspectiveCarousel({
  items,
  palette,
  reducedMotion,
  editMode,
  aspectClass = 'aspect-[4/5]',
  enableLightbox = false,
  ariaLabel,
}: {
  items: readonly PerspectiveDeckItem[]
  palette: PalembangPalette
  reducedMotion: boolean
  editMode: boolean
  aspectClass?: string
  enableLightbox?: boolean
  ariaLabel: string
}) {
  const [activeIdx, setActiveIdx] = useState(0)
  const [lightboxIdx, setLightboxIdx] = useState<number | null>(null)
  const didDragRef = useRef(false)

  const total = items.length
  const safeActiveIdx = total > 0 ? activeIdx % total : 0

  useEffect(() => {
    if (safeActiveIdx !== activeIdx) setActiveIdx(safeActiveIdx)
  }, [activeIdx, safeActiveIdx])

  useEffect(() => {
    if (lightboxIdx === null || total === 0) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setLightboxIdx(null)
      if (e.key === 'ArrowRight') setLightboxIdx((c) => (c === null ? null : (c + 1) % total))
      if (e.key === 'ArrowLeft')
        setLightboxIdx((c) => (c === null ? null : (c - 1 + total) % total))
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [lightboxIdx, total])

  if (total === 0) return null

  const canSlide = total > 1
  const goPrev = () => {
    if (!canSlide) return
    setActiveIdx((curr) => (curr - 1 + total) % total)
  }
  const goNext = () => {
    if (!canSlide) return
    setActiveIdx((curr) => (curr + 1) % total)
  }

  const handleDragEnd = (_event: MouseEvent | TouchEvent | PointerEvent, info: PanInfo) => {
    if (info.offset.x < -42 || info.velocity.x < -260) {
      goNext()
    } else if (info.offset.x > 42 || info.velocity.x > 260) {
      goPrev()
    }
    window.requestAnimationFrame(() => {
      didDragRef.current = false
    })
  }

  return (
    <div className="relative" aria-roledescription="carousel" aria-label={ariaLabel}>
      {/* Panggung 3D Coverflow (`perspective: 1000px`, GPU transform + opacity) */}
      <motion.div
        drag={canSlide && !editMode ? 'x' : false}
        dragConstraints={{ left: 0, right: 0 }}
        dragElastic={0.2}
        onDragStart={() => {
          didDragRef.current = true
        }}
        onDragEnd={handleDragEnd}
        className={`relative mx-auto w-full select-none overflow-hidden py-2 ${
          canSlide && !editMode ? 'cursor-grab active:cursor-grabbing' : ''
        }`}
        style={{
          perspective: '1000px',
          touchAction: 'pan-y',
        }}
      >
        {/* Pengatur tinggi panggung agar kartu absolut tidak kolaps */}
        <div className={`relative mx-auto w-[78%] max-w-[292px] ${aspectClass}`}>
          {items.map((item, idx) => {
            const offset = computeDeckOffset(idx, safeActiveIdx, total)
            const isCenter = offset === 0
            const isNeighbor = Math.abs(offset) === 1
            const isVisible = isCenter || isNeighbor

            const targetX = isCenter ? '0%' : offset < 0 ? '-58%' : '58%'
            const targetScale = isCenter ? 1 : isNeighbor ? 0.86 : 0.74
            const targetRotateY = reducedMotion
              ? 0
              : isCenter
                ? 0
                : offset < 0
                  ? 14
                  : -14
            const targetOpacity = isCenter ? 1 : isNeighbor ? 0.65 : 0

            return (
              <motion.div
                key={item.id}
                initial={false}
                animate={{
                  x: targetX,
                  scale: targetScale,
                  rotateY: targetRotateY,
                  opacity: targetOpacity,
                }}
                transition={
                  reducedMotion
                    ? { duration: 0.2, ease: 'easeOut' }
                    : { type: 'spring', stiffness: 260, damping: 28, mass: 0.85 }
                }
                onClick={() => {
                  if (editMode || didDragRef.current) return
                  if (!isCenter) {
                    setActiveIdx(idx)
                  } else if (enableLightbox) {
                    setLightboxIdx(idx)
                  }
                }}
                style={{
                  zIndex: isCenter ? 20 : isNeighbor ? 10 : 1,
                  pointerEvents: isVisible ? 'auto' : 'none',
                  transformStyle: 'preserve-3d',
                  borderColor: isCenter
                    ? `color-mix(in srgb, ${palette.borderGold} 85%, transparent)`
                    : `color-mix(in srgb, ${palette.borderGold} 42%, transparent)`,
                }}
                className="absolute inset-0 overflow-hidden rounded-[22px] border bg-[#2C1013] shadow-[0_18px_36px_-14px_rgb(56_18_21/0.42)]"
              >
                <img
                  src={item.imageUrl}
                  alt={item.alt}
                  loading="lazy"
                  draggable={false}
                  className="h-full w-full object-cover object-[50%_26%]"
                />

                {/* Gradasi Marun Halus di Dasar Foto (teks menyatu langsung di atas foto, tanpa kotak putih) */}
                <div
                  aria-hidden
                  className="pointer-events-none absolute inset-0"
                  style={{
                    background:
                      item.title || item.description
                        ? 'linear-gradient(180deg, rgb(44 13 16 / 0.14) 0%, transparent 38%, rgb(42 12 15 / 0.86) 80%, rgb(34 10 12 / 0.96) 100%)'
                        : 'linear-gradient(180deg, transparent 58%, rgb(38 11 14 / 0.8) 100%)',
                  }}
                />

                {/* Garis Bingkai Emas Halus di Sisi Dalam Slide Aktif */}
                {isCenter && (
                  <div
                    aria-hidden
                    className="pointer-events-none absolute inset-2.5 rounded-[15px] border"
                    style={{ borderColor: 'rgb(229 198 130 / 0.34)' }}
                  />
                )}

                {/* Lencana Tahun (Kisah Cinta) atau Ikon Perbesar (Galeri) */}
                {item.badge && (
                  <span
                    className="absolute left-4 top-4 rounded-full border px-3 py-0.5 font-mono text-[10px] font-bold tracking-[0.16em]"
                    style={{
                      backgroundColor: 'rgb(44 12 15 / 0.82)',
                      borderColor: 'rgb(229 198 130 / 0.55)',
                      color: palette.darkGold,
                    }}
                  >
                    {item.badge}
                  </span>
                )}

                {enableLightbox && isCenter && !editMode && (
                  <span
                    aria-hidden
                    className="absolute right-4 top-4 flex h-8 w-8 items-center justify-center rounded-full border"
                    style={{
                      backgroundColor: 'rgb(44 12 15 / 0.72)',
                      borderColor: 'rgb(229 198 130 / 0.45)',
                      color: palette.ivoryInk,
                    }}
                  >
                    <Expand size={13} />
                  </span>
                )}

                {/* Teks Editorial Langsung di Atas Foto */}
                {(item.title || item.description) && (
                  <div className="absolute inset-x-4 bottom-4 text-left">
                    {item.title && (
                      <h3
                        className="inv-display text-xl font-normal leading-snug"
                        style={{ color: palette.ivoryInk }}
                      >
                        {item.title}
                      </h3>
                    )}
                    {item.description && (
                      <p
                        className="mt-1 line-clamp-3 text-xs leading-relaxed"
                        style={{ color: palette.champagneMuted }}
                      >
                        {item.description}
                      </p>
                    )}
                  </div>
                )}
              </motion.div>
            )
          })}
        </div>
      </motion.div>

      {/* Kontrol Minimalis: Panah Kiri/Kanan + Titik Emas Paginasi */}
      {canSlide && (
        <div className="mt-4 flex items-center justify-center gap-4">
          <button
            type="button"
            disabled={editMode}
            onClick={goPrev}
            aria-label="Slide sebelumnya"
            className="inv-press flex h-9 w-9 items-center justify-center rounded-full border disabled:opacity-45"
            style={{
              backgroundColor: palette.parchmentCard,
              borderColor: `color-mix(in srgb, ${palette.borderGold} 65%, transparent)`,
              color: palette.maroonDeep,
            }}
          >
            <ChevronLeft size={16} aria-hidden />
          </button>

          <div className="flex items-center gap-1.5" role="tablist" aria-label="Pilih slide">
            {items.map((item, idx) => {
              const active = idx === safeActiveIdx
              return (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  aria-label={`Slide ${idx + 1} dari ${total}`}
                  disabled={editMode}
                  onClick={() => setActiveIdx(idx)}
                  className="inv-press flex h-6 items-center justify-center px-0.5"
                >
                  <span
                    className="block h-1.5 rounded-full transition-[transform,opacity,background-color] duration-200"
                    style={{
                      width: active ? '20px' : '6px',
                      backgroundColor: active ? palette.maroonDeep : palette.borderGold,
                      opacity: active ? 1 : 0.55,
                    }}
                  />
                </button>
              )
            })}
          </div>

          <button
            type="button"
            disabled={editMode}
            onClick={goNext}
            aria-label="Slide berikutnya"
            className="inv-press flex h-9 w-9 items-center justify-center rounded-full border disabled:opacity-45"
            style={{
              backgroundColor: palette.parchmentCard,
              borderColor: `color-mix(in srgb, ${palette.borderGold} 65%, transparent)`,
              color: palette.maroonDeep,
            }}
          >
            <ChevronRight size={16} aria-hidden />
          </button>
        </div>
      )}

      {/* Lightbox Layar Penuh untuk Galeri Foto */}
      <AnimatePresence>
        {enableLightbox && lightboxIdx !== null && items[lightboxIdx] && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            role="dialog"
            aria-modal="true"
            aria-label="Pratinjau foto galeri"
            className="fixed inset-0 z-[90] flex flex-col items-center justify-center bg-black/92 p-4"
            onClick={() => setLightboxIdx(null)}
          >
            <button
              type="button"
              onClick={() => setLightboxIdx(null)}
              aria-label="Tutup foto"
              className="absolute right-4 top-4 flex h-10 w-10 items-center justify-center rounded-full bg-white/15 text-white"
            >
              <X size={20} aria-hidden />
            </button>

            {total > 1 && (
              <>
                <button
                  type="button"
                  aria-label="Foto sebelumnya"
                  onClick={(e) => {
                    e.stopPropagation()
                    setLightboxIdx((lightboxIdx - 1 + total) % total)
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
                    setLightboxIdx((lightboxIdx + 1) % total)
                  }}
                  className="absolute right-3 top-1/2 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full bg-white/15 text-white"
                >
                  <ChevronRight size={20} aria-hidden />
                </button>
              </>
            )}

            <motion.img
              key={items[lightboxIdx].id}
              initial={{ opacity: 0, scale: 0.94 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.96 }}
              transition={{ duration: 0.24, ease: LUXURY_EASE }}
              src={items[lightboxIdx].imageUrl}
              alt={items[lightboxIdx].alt}
              className="max-h-[78dvh] max-w-full rounded-xl object-contain"
              onClick={(e) => e.stopPropagation()}
            />
            {items[lightboxIdx].description && (
              <p className="mt-3 max-w-md text-center text-xs tracking-wide text-white/85">
                {items[lightboxIdx].description}
              </p>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}

/* --------------- Unified VIP Palembang QR Pass + Album Acara Stub --------------- */

function PalembangUnifiedQrAlbumPass({
  config,
  guest,
  eventName,
  albumHref,
  showAlbumStub,
  palette,
  editMode,
  onSelectAlbumInStudio,
}: {
  config: InvitationStudioConfig
  guest: InvitationTemplateProps['guest']
  eventName: string
  albumHref: string | null
  showAlbumStub: boolean
  palette: PalembangPalette
  editMode: boolean
  onSelectAlbumInStudio?: () => void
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
  const tableBadge = formatTableBadgeLabel(guest.tableName)
  const albumNote =
    config.album.note.trim() || 'Abadikan & bagikan foto candid Anda di Album Acara'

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
      className="relative overflow-hidden rounded-[20px] border-[1.5px] shadow-soft"
      style={{
        backgroundColor: palette.maroonSurface,
        borderColor: palette.borderGold,
      }}
    >
      {/* Dasar Tenun Songket Marun */}
      <img
        src={ASSETS.bgMaroonSongket}
        alt=""
        aria-hidden
        loading="lazy"
        className="pointer-events-none absolute inset-0 h-full w-full object-cover opacity-95"
      />
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            'radial-gradient(ellipse 88% 72% at 50% 44%, rgb(74 22 25 / 0.24) 0%, rgb(44 12 15 / 0.66) 100%)',
        }}
      />

      {/* Bingkai Garis Tipis Emas Bagian Dalam */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-2.5 rounded-[14px] border"
        style={{ borderColor: 'rgb(229 198 130 / 0.36)' }}
      />

      {/* Aksen Flora Sudut Bawah */}
      <img
        src={ASSETS.cornerFloraL}
        alt=""
        aria-hidden
        loading="lazy"
        className="pointer-events-none absolute -bottom-3 -left-3 w-[108px] object-contain opacity-35"
      />
      <img
        src={ASSETS.cornerFloraR}
        alt=""
        aria-hidden
        loading="lazy"
        className="pointer-events-none absolute -bottom-3 -right-3 w-[108px] object-contain opacity-35"
      />

      {/* Bilah Kepala VIP Pass */}
      <div
        className="relative z-10 flex items-center justify-between border-b px-5 py-3 text-[10px] font-bold uppercase tracking-[0.18em]"
        style={{
          borderColor: 'rgb(229 198 130 / 0.28)',
          backgroundColor: 'rgb(44 12 15 / 0.56)',
          color: palette.darkGold,
        }}
      >
        <span className="inline-flex items-center gap-1.5">
          <QrCode size={13} aria-hidden />
          <span>VIP Palembang QR Pass</span>
        </span>
        <span className="font-mono tracking-[0.14em] opacity-90">{guest.inviteToken}</span>
      </div>

      {/* Bagian Utama QR Pass */}
      <div className="relative z-10 px-6 pb-6 pt-6 text-center">
        <PalembangCrestDivider widthClass="w-[186px]" className="mb-3" />

        <p
          className="text-[10px] font-bold uppercase tracking-[0.22em]"
          style={{ color: palette.darkGold }}
        >
          Tamu Kehormatan
        </p>
        <h3
          className="inv-display mt-1 text-2xl font-medium leading-snug"
          style={{ color: palette.ivoryInk }}
        >
          {guestDisplay}
        </h3>

        <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
          <span
            className="inline-flex items-center gap-1 rounded-full border px-3 py-0.5 text-xs font-semibold tabular-nums"
            style={{
              backgroundColor: 'rgb(44 12 15 / 0.65)',
              borderColor: 'rgb(229 198 130 / 0.35)',
              color: palette.ivoryInk,
            }}
          >
            <Users size={12} aria-hidden />
            {displayPax} orang
          </span>
          {tableBadge && (
            <span
              className="inline-flex items-center rounded-full border px-3 py-0.5 text-xs font-bold"
              style={{
                backgroundColor: 'rgb(229 198 130 / 0.16)',
                borderColor: 'rgb(229 198 130 / 0.5)',
                color: palette.darkGold,
              }}
            >
              {tableBadge}
            </span>
          )}
        </div>

        {/* Garis Perforasi Tiket Emas */}
        <div className="my-5 flex items-center" aria-hidden>
          <span
            className="-ml-9 h-5 w-5 shrink-0 rounded-full border"
            style={{
              backgroundColor: palette.parchmentBg,
              borderColor: palette.borderGold,
            }}
          />
          <div
            className="mx-2 flex-1 border-t border-dashed"
            style={{ borderColor: 'rgb(229 198 130 / 0.48)' }}
          />
          <span
            className="-mr-9 h-5 w-5 shrink-0 rounded-full border"
            style={{
              backgroundColor: palette.parchmentBg,
              borderColor: palette.borderGold,
            }}
          />
        </div>

        {/* Inset QR Putih Murni Berkontras Maksimal */}
        <div
          className="mx-auto inline-block rounded-2xl border-2 bg-white p-3.5 shadow-soft"
          style={{ borderColor: palette.darkGold }}
        >
          <canvas
            ref={qrCanvasRef}
            className="mx-auto block max-w-full rounded-sm"
            style={{ imageRendering: 'pixelated' }}
            aria-label="Kode QR kehadiran tamu"
          />
        </div>

        <p
          className="mt-3 font-mono text-xs font-bold tracking-[0.2em]"
          style={{ color: palette.darkGold }}
        >
          {guest.inviteToken}
        </p>
        <p
          className="mx-auto mt-1.5 max-w-[268px] text-xs leading-relaxed"
          style={{ color: palette.champagneMuted }}
        >
          {config.qr.note}
        </p>

        <button
          type="button"
          onClick={handleDownload}
          className="inv-press mt-5 inline-flex min-h-[46px] w-full items-center justify-center gap-2 rounded-full border px-4 text-xs font-bold uppercase tracking-[0.14em] shadow-soft"
          style={{
            backgroundColor: palette.darkGold,
            borderColor: '#F3DFAC',
            color: '#2E0F12',
          }}
        >
          {downloaded ? <Check size={15} aria-hidden /> : <Download size={15} aria-hidden />}
          <span>{downloaded ? 'Kartu QR Tersimpan (PNG)' : 'Unduh / Simpan QR'}</span>
        </button>

        {/* Potongan Bawah Terpadu: Album Acara (hanya bila aktif & seksi Album tampil) */}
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
            {/* Perforasi Pemisah Emas Kedua */}
            <div className="mb-5 flex items-center" aria-hidden>
              <span
                className="-ml-9 h-4 w-4 shrink-0 rounded-full border"
                style={{
                  backgroundColor: palette.parchmentBg,
                  borderColor: palette.borderGold,
                }}
              />
              <div
                className="mx-2 flex-1 border-t border-dashed"
                style={{ borderColor: 'rgb(229 198 130 / 0.42)' }}
              />
              <span
                className="-mr-9 h-4 w-4 shrink-0 rounded-full border"
                style={{
                  backgroundColor: palette.parchmentBg,
                  borderColor: palette.borderGold,
                }}
              />
            </div>

            <div className="flex flex-col items-center">
              <span
                className="flex h-10 w-10 items-center justify-center rounded-full border"
                style={{
                  backgroundColor: 'rgb(44 12 15 / 0.65)',
                  borderColor: 'rgb(229 198 130 / 0.48)',
                  color: palette.darkGold,
                }}
              >
                <Camera size={16} aria-hidden />
              </span>
              <p
                className="mt-2.5 text-[10px] font-bold uppercase tracking-[0.22em]"
                style={{ color: palette.darkGold }}
              >
                {config.album.heading || 'Album Acara'}
              </p>
              <p
                className="mx-auto mt-1 max-w-[260px] text-xs leading-relaxed"
                style={{ color: palette.champagneMuted }}
              >
                {albumNote}
              </p>

              {albumHref ? (
                <a
                  href={editMode ? undefined : albumHref}
                  onClick={(e) => {
                    if (editMode) e.preventDefault()
                  }}
                  className="inv-press mt-4 inline-flex min-h-[42px] w-full items-center justify-center gap-2 rounded-full border px-4 text-xs font-bold uppercase tracking-[0.14em]"
                  style={{
                    backgroundColor: 'rgb(44 12 15 / 0.5)',
                    borderColor: palette.darkGold,
                    color: palette.darkGold,
                  }}
                >
                  <Camera size={14} aria-hidden />
                  <span>{config.album.ctaLabel || 'Buka Album Acara'}</span>
                </a>
              ) : (
                <p className="mt-3 text-[11px]" style={{ color: palette.champagneMuted }}>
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

/* --------------------- Rangkaian Acara Editorial (Tanpa Kartu Generik) --------------------- */

function PalembangEditorialScheduleRow({
  item,
  label,
  palette,
  editMode,
}: {
  item: InvitationStudioConfig['schedules']['akad']
  label: string
  palette: PalembangPalette
  editMode: boolean
}) {
  const safeMaps = sanitizeExternalHttpUrl(item.mapsUrl)
  return (
    <article
      className="relative border-y py-7 text-center"
      style={{
        borderColor: `color-mix(in srgb, ${palette.borderGold} 55%, transparent)`,
      }}
    >
      <p
        className="text-[10px] font-bold uppercase tracking-[0.24em]"
        style={{ color: palette.lightAccentText }}
      >
        {label}
      </p>
      <h3
        className="inv-display mt-1 text-[1.9rem] font-normal leading-tight"
        style={{ color: palette.maroonDeep }}
      >
        {item.title}
      </h3>

      <div className="my-3.5 flex items-center justify-center gap-2.5" aria-hidden>
        <span className="h-px w-10" style={{ backgroundColor: palette.borderGold, opacity: 0.55 }} />
        <span className="h-1.5 w-1.5 rotate-45" style={{ backgroundColor: palette.borderGold }} />
        <span className="h-px w-10" style={{ backgroundColor: palette.borderGold, opacity: 0.55 }} />
      </div>

      <div className="space-y-1.5 text-sm">
        {item.dateLabel && (
          <p
            className="flex items-center justify-center gap-1.5 font-semibold"
            style={{ color: palette.maroonDeep }}
          >
            <Calendar
              size={14}
              className="shrink-0"
              style={{ color: palette.lightAccentText }}
              aria-hidden
            />
            <span>{item.dateLabel}</span>
          </p>
        )}
        {item.timeLabel && (
          <p className="text-xs font-semibold tracking-wide" style={{ color: palette.mutedOnLight }}>
            {item.timeLabel}
          </p>
        )}
        {item.venueName && (
          <p
            className="flex items-center justify-center gap-1.5 pt-2 text-sm font-bold"
            style={{ color: palette.maroonDeep }}
          >
            <MapPin
              size={14}
              className="shrink-0"
              style={{ color: palette.lightAccentText }}
              aria-hidden
            />
            <span>{item.venueName}</span>
          </p>
        )}
        {item.address && (
          <p
            className="mx-auto max-w-[290px] text-xs leading-relaxed"
            style={{ color: palette.mutedOnLight }}
          >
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
          className="inv-press mt-5 inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-full border px-6 text-xs font-bold uppercase tracking-[0.14em]"
          style={{
            backgroundColor: palette.primaryCtaBg,
            borderColor: palette.borderGold,
            color: palette.ivoryInk,
          }}
        >
          <MapPin size={13} aria-hidden />
          <span>Petunjuk Lokasi</span>
        </a>
      )}
    </article>
  )
}

/* =========================== KOMPONEN UTAMA TEMPLATE =========================== */

export default function PalembangPapercutTemplate(props: InvitationTemplateProps) {
  const {
    config,
    guest,
    eventName,
    albumHref,
    videoMode,
    wishes,
    wishesLoading,
    onSubmitWish,
    editMode = false,
    previewInStudio = false,
    isDesktopStage = false,
    audioController,
    onOpenedChange,
    scrollContainerRef,
    forceOpened = false,
    selectedTarget,
    onSelectTarget,
    onMoveSection,
    onToggleSection,
  } = props

  const archClipId = useId().replace(/:/g, '')
  const [opened, setOpened] = useState(Boolean(forceOpened || editMode))
  const isOpened = Boolean(forceOpened || editMode || opened)
  const containedInStage = Boolean(previewInStudio || isDesktopStage)
  const [reducedMotion, setReducedMotion] = useState(false)
  const [frozenCoverHeight, setFrozenCoverHeight] = useState<number | null>(null)
  const coverStageRef = useRef<HTMLDivElement>(null)

  const audio = useInvitationAudio(config.music.audioUrl, config.music.enabled, audioController)

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)')
    setReducedMotion(mq.matches)
    const onChange = (e: MediaQueryListEvent) => setReducedMotion(e.matches)
    mq.addEventListener?.('change', onChange)
    return () => mq.removeEventListener?.('change', onChange)
  }, [])

  const palette = useMemo(
    () => resolvePalembangPalette(config.style.accentColor || '#C9A25B'),
    [config.style.accentColor],
  )

  const parchmentTokens: TemplateVisualTokens = useMemo(
    () => ({
      isDark: false,
      canvasBg: palette.parchmentBg,
      surfaceBg: palette.parchmentCard,
      elevatedBg: palette.parchmentElevated,
      inkColor: palette.maroonDeep,
      mutedColor: palette.mutedOnLight,
      borderColor: `color-mix(in srgb, ${palette.borderGold} 55%, transparent)`,
      accentColor: palette.primaryCtaBg,
      accentTextOnSolid: palette.ivoryInk,
      accentSoftBg: `color-mix(in srgb, ${palette.borderGold} 16%, ${palette.parchmentCard})`,
      cardRadius: '14px',
    }),
    [palette],
  )

  const maroonTokens: TemplateVisualTokens = useMemo(
    () => ({
      isDark: true,
      canvasBg: palette.maroonSurface,
      surfaceBg: '#461518',
      elevatedBg: '#5C1E22',
      inkColor: palette.ivoryInk,
      mutedColor: palette.champagneMuted,
      borderColor: `color-mix(in srgb, ${palette.darkGold} 42%, transparent)`,
      accentColor: palette.darkGold,
      accentTextOnSolid: '#2E0F12',
      accentSoftBg: 'rgb(229 198 130 / 0.14)',
      cardRadius: '16px',
    }),
    [palette],
  )

  const fontClass = `inv-font-${config.style.fontPairing}`
  const heroPhotoUrl = sanitizeAssetUrl(config.cover.heroPhotoUrl) || SHOWCASE.hero
  const guestLabel = fullName(guest)
  const couplePair = splitCouplePair(config.cover.title)

  const visibleSections = useMemo(
    () => config.sections.filter((s) => s.visible),
    [config.sections],
  )
  const visibleIds = useMemo(() => visibleSections.map((s) => s.id), [visibleSections])
  const qrSectionVisible = visibleIds.includes('qr')
  const albumSectionVisible = visibleIds.includes('album')
  const mergeAlbumIntoQr = qrSectionVisible && albumSectionVisible

  const storyDeckItems: PerspectiveDeckItem[] = useMemo(
    () =>
      config.story.items.map((item, idx) => ({
        id: item.id,
        imageUrl:
          sanitizeAssetUrl(item.photoUrl) ||
          SHOWCASE.storyPhotos[idx % SHOWCASE.storyPhotos.length],
        alt: item.title || `Kisah cinta ${idx + 1}`,
        badge: item.year || undefined,
        title: item.title || undefined,
        description: item.narrative || undefined,
      })),
    [config.story.items],
  )

  const galleryDeckItems: PerspectiveDeckItem[] = useMemo(() => {
    const source =
      config.gallery.photos.length > 0
        ? config.gallery.photos
        : SHOWCASE.gallery.map((g) => ({ id: g.id, url: g.url, caption: g.caption }))

    return source
      .map((p, idx) => {
        const safeUrl = sanitizeAssetUrl(p.url)
        if (!safeUrl) return null
        return {
          id: p.id,
          imageUrl: safeUrl,
          alt: p.caption || `Potret mempelai ${idx + 1}`,
          description: p.caption || undefined,
        }
      })
      .filter((item): item is NonNullable<typeof item> => item !== null)
  }, [config.gallery.photos])

  const handleOpenStage = () => {
    if (editMode) return
    if (containedInStage) {
      const h = coverStageRef.current?.getBoundingClientRect().height
      if (h && h > 0) setFrozenCoverHeight(Math.round(h))
    }
    setOpened(true)
    onOpenedChange?.(true)
    if (config.music.enabled && config.music.autoplayOnOpen) {
      audio.unlockAndPlay()
    }
  }

  const formatIg = (raw: string) =>
    raw
      .replace(/^@/, '')
      .replace(/^https?:\/\/(www\.)?instagram\.com\//i, '')
      .replace(/\/$/, '')

  /* -------------------- RENDER PER SEKSI EDITORIAL & ROYAL -------------------- */

  const renderSectionContent = (id: InvitationSectionId) => {
    switch (id) {
      /* ---------------- QUOTE: Borderless Editorial Verse Directly on Parchment ---------------- */
      case 'quote':
        return (
          <section className="px-7 pb-10 pt-2 text-center">
            <PalembangCrestDivider widthClass="w-[208px]" />
            <MaskedTextReveal instant={editMode} delay={0.06} className="mt-5">
              <blockquote
                className="inv-heading text-[20px] font-normal italic leading-[1.62]"
                style={{ color: palette.maroonDeep }}
              >
                “{config.quote.text}”
              </blockquote>
            </MaskedTextReveal>
            {config.quote.source && (
              <div className="mt-4 inline-flex items-center gap-3">
                <span
                  aria-hidden
                  className="h-px w-8"
                  style={{ backgroundColor: palette.borderGold, opacity: 0.7 }}
                />
                <p
                  className="text-[10.5px] font-bold uppercase tracking-[0.24em]"
                  style={{ color: palette.lightAccentText }}
                >
                  {config.quote.source}
                </p>
                <span
                  aria-hidden
                  className="h-px w-8"
                  style={{ backgroundColor: palette.borderGold, opacity: 0.7 }}
                />
              </div>
            )}
          </section>
        )

      /* ---------------- COUPLE: Borderless Editorial Portrait Spread ---------------- */
      case 'couple': {
        const firstPhoto = sanitizeAssetUrl(config.couple.bride.photoUrl) || SHOWCASE.bride
        const secondPhoto = sanitizeAssetUrl(config.couple.groom.photoUrl) || SHOWCASE.groom
        const pair = [
          {
            key: 'first',
            person: config.couple.bride,
            photo: firstPhoto,
            align: 'left' as const,
            floraSrc: ASSETS.cornerFloraL,
          },
          {
            key: 'second',
            person: config.couple.groom,
            photo: secondPhoto,
            align: 'right' as const,
            floraSrc: ASSETS.cornerFloraR,
          },
        ]

        return (
          <section className="px-6 py-10">
            <div className="mb-10 text-center">
              <p
                className="text-[10px] font-bold uppercase tracking-[0.24em]"
                style={{ color: palette.lightAccentText }}
              >
                Assalamu’alaikum Warahmatullahi Wabarakatuh
              </p>
              <h2
                className="inv-display mt-1.5 text-3xl font-normal"
                style={{ color: palette.maroonDeep }}
              >
                Mempelai Berbahagia
              </h2>
              <p
                className="mx-auto mt-2.5 max-w-[300px] text-xs leading-relaxed"
                style={{ color: palette.mutedOnLight }}
              >
                {config.couple.introNote}
              </p>
            </div>

            <div className="space-y-10">
              {pair.map(({ key, person, photo, align, floraSrc }, idx) => {
                const isRight = align === 'right'
                const roleLabel = inferSpouseRoleLabel(person.parentNote)
                const igUrl = person.instagram
                  ? sanitizeExternalHttpUrl(
                      person.instagram.startsWith('http')
                        ? person.instagram
                        : `https://instagram.com/${formatIg(person.instagram)}`,
                    )
                  : null

                return (
                  <div key={key}>
                    <SpringReveal instant={editMode} delay={idx * 0.08}>
                      <article className="relative">
                        {/* Potret Lengkung Feathered Cloud-Mist Tanpa Kotak Putih */}
                        <div
                          className={`relative w-[78%] max-w-[264px] ${
                            isRight ? 'ml-auto mr-1' : 'ml-1'
                          }`}
                        >
                          {/* Garis Lengkung Emas Tipis Bergeser Halus */}
                          <div
                            aria-hidden
                            className={`pointer-events-none absolute inset-0 rounded-t-[999px] border ${
                              isRight ? '-translate-x-2.5 -translate-y-2' : 'translate-x-2.5 -translate-y-2'
                            }`}
                            style={{
                              borderColor: `color-mix(in srgb, ${palette.borderGold} 65%, transparent)`,
                              borderBottomWidth: 0,
                            }}
                          />

                          {/* Foto Melebur Halus ke Parchment di Bagian Bawah */}
                          <div className="inv-palembang-portrait-feather relative aspect-[3/4] w-full overflow-hidden rounded-t-[999px]">
                            <img
                              src={photo}
                              alt={person.fullName || person.shortName}
                              loading="lazy"
                              className="h-full w-full object-cover object-top"
                            />
                          </div>

                          {/* Aksen Flora Asimetris di Sudut Luar */}
                          <img
                            src={floraSrc}
                            alt=""
                            aria-hidden
                            loading="lazy"
                            className={`pointer-events-none absolute bottom-1 w-[94px] object-contain opacity-85 ${
                              isRight ? '-right-5' : '-left-5'
                            }`}
                          />
                        </div>

                        {/* Tipografi Editorial Bersih di Atas Parchment */}
                        <div
                          className={`relative z-10 -mt-5 px-2 ${
                            isRight ? 'text-right' : 'text-left'
                          }`}
                        >
                          <p
                            className="text-[10px] font-bold uppercase tracking-[0.24em]"
                            style={{ color: palette.lightAccentText }}
                          >
                            {roleLabel}
                          </p>
                          <h3
                            className="inv-display mt-1 text-[2.05rem] font-normal leading-[1.06]"
                            style={{ color: palette.maroonDeep }}
                          >
                            {person.fullName || person.shortName}
                          </h3>
                          {person.parentNote && (
                            <p
                              className={`mt-2 max-w-[250px] text-xs leading-relaxed ${
                                isRight ? 'ml-auto' : ''
                              }`}
                              style={{ color: palette.mutedOnLight }}
                            >
                              {person.parentNote}
                            </p>
                          )}
                          {igUrl && (
                            <a
                              href={editMode ? undefined : igUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              onClick={(e) => editMode && e.preventDefault()}
                              className="inv-press mt-2.5 inline-flex items-center gap-1 text-[11px] font-bold underline-offset-4 hover:underline"
                              style={{ color: palette.maroonDeep }}
                            >
                              <AtSign size={11} style={{ color: palette.lightAccentText }} aria-hidden />
                              <span>{formatIg(person.instagram)}</span>
                            </a>
                          )}
                        </div>
                      </article>
                    </SpringReveal>

                    {idx === 0 && (
                      <div className="my-7 flex items-center justify-center gap-4" aria-hidden>
                        <span
                          className="h-px w-14"
                          style={{ backgroundColor: palette.borderGold, opacity: 0.6 }}
                        />
                        <span
                          className="inv-display text-4xl italic font-normal"
                          style={{ color: palette.lightAccentText }}
                        >
                          &amp;
                        </span>
                        <span
                          className="h-px w-14"
                          style={{ backgroundColor: palette.borderGold, opacity: 0.6 }}
                        />
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          </section>
        )
      }

      /* ---------------- COUNTDOWN: Deep Maroon Songket Royal Band (Borderless Numerals) ---------------- */
      case 'countdown':
        return (
          <section
            className="relative my-4 overflow-hidden border-y"
            style={{
              backgroundColor: palette.maroonSurface,
              borderColor: palette.borderGold,
            }}
          >
            <img
              src={ASSETS.bgMaroonSongket}
              alt=""
              aria-hidden
              loading="lazy"
              className="pointer-events-none absolute inset-0 h-full w-full object-cover"
            />
            <div
              aria-hidden
              className="pointer-events-none absolute inset-0"
              style={{
                background:
                  'radial-gradient(ellipse 90% 75% at 50% 50%, rgb(84 27 30 / 0.24) 0%, rgb(40 11 14 / 0.72) 100%)',
              }}
            />

            <div className="relative z-10 px-6 py-12 text-center">
              <PalembangCrestDivider widthClass="w-[186px]" className="mb-3" />
              <p
                className="text-[10px] font-bold uppercase tracking-[0.26em]"
                style={{ color: palette.darkGold }}
              >
                Menghitung Hari
              </p>
              <h2
                className="inv-display mb-7 mt-1 text-3xl font-normal"
                style={{ color: palette.ivoryInk }}
              >
                {config.countdown.heading}
              </h2>
              <CountdownBlock
                config={config}
                tokens={maroonTokens}
                editMode={editMode}
                variant="royal-obsidian"
              />
            </div>
          </section>
        )

      /* ---------------- SCHEDULES: Editorial Hairline Chapters ---------------- */
      case 'schedules': {
        const hasAny = config.schedules.akad.enabled || config.schedules.resepsi.enabled
        if (!hasAny && !editMode) return null
        return (
          <section className="px-6 py-11">
            <div className="mb-7 text-center">
              <p
                className="text-[10px] font-bold uppercase tracking-[0.24em]"
                style={{ color: palette.lightAccentText }}
              >
                Jadwal &amp; Lokasi
              </p>
              <h2
                className="inv-display mt-1 text-3xl font-normal"
                style={{ color: palette.maroonDeep }}
              >
                Rangkaian Acara
              </h2>
              <PalembangCrestDivider widthClass="w-[200px]" className="mt-2" />
            </div>

            <div className="space-y-6">
              {config.schedules.akad.enabled && (
                <SpringReveal instant={editMode}>
                  <PalembangEditorialScheduleRow
                    item={config.schedules.akad}
                    label="Rangkaian Pertama"
                    palette={palette}
                    editMode={editMode}
                  />
                </SpringReveal>
              )}
              {config.schedules.resepsi.enabled && (
                <SpringReveal instant={editMode} delay={0.08}>
                  <PalembangEditorialScheduleRow
                    item={config.schedules.resepsi}
                    label="Rangkaian Utama"
                    palette={palette}
                    editMode={editMode}
                  />
                </SpringReveal>
              )}
            </div>

            {config.schedules.dressCode && (
              <div className="mt-6 text-center">
                <p
                  className="text-[10px] font-bold uppercase tracking-[0.22em]"
                  style={{ color: palette.lightAccentText }}
                >
                  Busana / Dress Code
                </p>
                <p
                  className="inv-heading mt-1 text-base font-medium italic"
                  style={{ color: palette.maroonDeep }}
                >
                  {config.schedules.dressCode}
                </p>
              </div>
            )}
          </section>
        )
      }

      /* ---------------- VIDEO: Deep Maroon Songket Cinema Stage ---------------- */
      case 'video':
        return (
          <section
            className="relative my-3 overflow-hidden border-y px-5 py-11"
            style={{
              backgroundColor: palette.maroonSurface,
              borderColor: palette.borderGold,
            }}
          >
            <img
              src={ASSETS.bgMaroonSongket}
              alt=""
              aria-hidden
              loading="lazy"
              className="pointer-events-none absolute inset-0 h-full w-full object-cover"
            />
            <div
              aria-hidden
              className="pointer-events-none absolute inset-0"
              style={{
                background:
                  'linear-gradient(180deg, rgb(44 12 15 / 0.52) 0%, rgb(68 20 24 / 0.3) 50%, rgb(44 12 15 / 0.62) 100%)',
              }}
            />

            <div className="relative z-10">
              <div className="mb-5 text-center">
                <p
                  className="text-[10px] font-bold uppercase tracking-[0.26em]"
                  style={{ color: palette.darkGold }}
                >
                  Film Pernikahan
                </p>
                <h2
                  className="inv-display mt-1 text-3xl font-normal"
                  style={{ color: palette.ivoryInk }}
                >
                  {config.video.heading}
                </h2>
                {config.video.caption && (
                  <p
                    className="mx-auto mt-1.5 max-w-[300px] text-xs leading-relaxed"
                    style={{ color: palette.champagneMuted }}
                  >
                    {config.video.caption}
                  </p>
                )}
              </div>

              <div
                className="rounded-2xl border p-1.5 shadow-soft"
                style={{
                  borderColor: 'rgb(229 198 130 / 0.48)',
                  backgroundColor: 'rgb(34 10 12 / 0.72)',
                }}
              >
                <VideoBlock
                  config={config}
                  videoMode={videoMode}
                  tokens={maroonTokens}
                  editMode={editMode}
                  fallbackPoster={SHOWCASE.secondary}
                />
              </div>
            </div>
          </section>
        )

      /* ---------------- STORY: 3D Perspective Interactive Coverflow Deck ---------------- */
      case 'story':
        if (storyDeckItems.length === 0 && !editMode) return null
        return (
          <section className="py-11">
            <div className="mb-6 px-6 text-center">
              <p
                className="text-[10px] font-bold uppercase tracking-[0.24em]"
                style={{ color: palette.lightAccentText }}
              >
                Perjalanan Cinta
              </p>
              <h2
                className="inv-display mt-1 text-3xl font-normal"
                style={{ color: palette.maroonDeep }}
              >
                {config.story.heading}
              </h2>
              <PalembangCrestDivider widthClass="w-[196px]" className="mt-2" />
            </div>

            <PalembangPerspectiveCarousel
              items={storyDeckItems}
              palette={palette}
              reducedMotion={reducedMotion}
              editMode={editMode}
              aspectClass="aspect-[4/5]"
              ariaLabel="Karusel Kisah Cinta"
            />
          </section>
        )

      /* ---------------- GALLERY: 3D Perspective Interactive Photo Deck + Lightbox ---------------- */
      case 'gallery':
        return (
          <section className="py-11">
            <div className="mb-6 px-6 text-center">
              <p
                className="text-[10px] font-bold uppercase tracking-[0.24em]"
                style={{ color: palette.lightAccentText }}
              >
                Momen Abadi
              </p>
              <h2
                className="inv-display mt-1 text-3xl font-normal"
                style={{ color: palette.maroonDeep }}
              >
                {config.gallery.heading}
              </h2>
              <PalembangCrestDivider widthClass="w-[196px]" className="mt-2" />
              {config.gallery.subtitle && (
                <p className="mt-2 text-xs" style={{ color: palette.mutedOnLight }}>
                  {config.gallery.subtitle}
                </p>
              )}
            </div>

            <PalembangPerspectiveCarousel
              items={galleryDeckItems}
              palette={palette}
              reducedMotion={reducedMotion}
              editMode={editMode}
              aspectClass="aspect-[3/4]"
              enableLightbox
              ariaLabel="Karusel Galeri Foto"
            />
          </section>
        )

      /* ---------------- VIP PALEMBANG QR PASS + UNIFIED ALBUM ACARA STUB ---------------- */
      case 'qr':
        return (
          <section className="px-5 py-10">
            <SpringReveal instant={editMode}>
              <PalembangUnifiedQrAlbumPass
                config={config}
                guest={guest}
                eventName={eventName}
                albumHref={albumHref}
                showAlbumStub={mergeAlbumIntoQr && (Boolean(albumHref) || editMode)}
                palette={palette}
                editMode={editMode}
                onSelectAlbumInStudio={() => onSelectTarget?.('album')}
              />
            </SpringReveal>
          </section>
        )

      /* ---------------- ALBUM ACARA (Fallback Mandiri Hanya Jika Seksi QR Disembunyikan) ---------------- */
      case 'album': {
        if (mergeAlbumIntoQr) return null
        if (!albumHref && !editMode) return null
        const albumNote =
          config.album.note.trim() || 'Abadikan & bagikan foto candid Anda di Album Acara'
        return (
          <section className="px-5 py-6">
            <div
              className="relative overflow-hidden rounded-[20px] border-[1.5px] px-6 py-7 text-center shadow-soft"
              style={{
                backgroundColor: palette.maroonSurface,
                borderColor: palette.borderGold,
              }}
            >
              <img
                src={ASSETS.bgMaroonSongket}
                alt=""
                aria-hidden
                loading="lazy"
                className="pointer-events-none absolute inset-0 h-full w-full object-cover opacity-95"
              />
              <div
                aria-hidden
                className="pointer-events-none absolute inset-0"
                style={{ backgroundColor: 'rgb(44 12 15 / 0.45)' }}
              />
              <div className="relative z-10 flex flex-col items-center">
                <span
                  className="flex h-11 w-11 items-center justify-center rounded-full border"
                  style={{
                    backgroundColor: 'rgb(44 12 15 / 0.65)',
                    borderColor: palette.darkGold,
                    color: palette.darkGold,
                  }}
                >
                  <Camera size={18} aria-hidden />
                </span>
                <h3
                  className="inv-display mt-3 text-2xl font-normal"
                  style={{ color: palette.ivoryInk }}
                >
                  {config.album.heading || 'Album Acara'}
                </h3>
                <p
                  className="mx-auto mt-1.5 max-w-[268px] text-xs leading-relaxed"
                  style={{ color: palette.champagneMuted }}
                >
                  {albumNote}
                </p>
                {albumHref ? (
                  <a
                    href={editMode ? undefined : albumHref}
                    onClick={(e) => {
                      if (editMode) e.preventDefault()
                    }}
                    className="inv-press mt-4 inline-flex min-h-[42px] w-full items-center justify-center gap-2 rounded-full border px-4 text-xs font-bold uppercase tracking-[0.14em]"
                    style={{
                      backgroundColor: 'rgb(44 12 15 / 0.5)',
                      borderColor: palette.darkGold,
                      color: palette.darkGold,
                    }}
                  >
                    <Camera size={14} aria-hidden />
                    <span>{config.album.ctaLabel || 'Buka Album Acara'}</span>
                  </a>
                ) : (
                  <p className="mt-3 text-[11px]" style={{ color: palette.champagneMuted }}>
                    Tautan otomatis aktif ketika modul Album Acara dinyalakan.
                  </p>
                )}
              </div>
            </div>
          </section>
        )
      }

      /* ---------------- AMPLOP DIGITAL (BANK COPY + QRIS) ---------------- */
      case 'gift':
        return (
          <section className="px-5 py-10">
            <div className="mb-4 text-center">
              <p
                className="text-[10px] font-bold uppercase tracking-[0.24em]"
                style={{ color: palette.lightAccentText }}
              >
                Amplop Digital
              </p>
              <h2
                className="inv-display mt-1 text-3xl font-normal"
                style={{ color: palette.maroonDeep }}
              >
                {config.gift.heading}
              </h2>
              <PalembangCrestDivider widthClass="w-[196px]" className="mt-2" />
            </div>
            <GiftBlock config={config} tokens={parchmentTokens} editMode={editMode} collapsible />
          </section>
        )

      /* ---------------- MODERATED UCAPAN & DOA ---------------- */
      case 'wishes':
        return (
          <section className="px-5 py-10">
            <WishesBlock
              config={config}
              guest={guest}
              wishes={wishes}
              wishesLoading={wishesLoading}
              onSubmitWish={onSubmitWish}
              tokens={parchmentTokens}
              editMode={editMode}
            />
          </section>
        )
    }
  }

  return (
    <MotionConfig reducedMotion="user">
      <div
        className={`${fontClass} inv-body w-full ${
          !isOpened && containedInStage
            ? 'h-full'
            : containedInStage
              ? 'min-h-full'
              : 'min-h-[100dvh]'
        }`}
        style={{
          backgroundColor: containedInStage ? palette.parchmentBg : '#2B1012',
          color: palette.bodyInkOnLight,
        }}
      >
        <PalembangArchClipDefs clipId={archClipId} />

        <div
          className={`relative mx-auto w-full overflow-x-clip ${
            !isOpened && containedInStage
              ? 'h-full max-w-none'
              : containedInStage
                ? 'min-h-full max-w-none'
                : 'min-h-[100dvh] max-w-[460px] border-x shadow-soft'
          }`}
          style={{
            backgroundColor: palette.parchmentBg,
            backgroundImage: `url('${ASSETS.bgParchment}')`,
            backgroundSize: '100% auto',
            backgroundRepeat: 'repeat-y',
            backgroundPosition: 'top center',
            borderColor: `color-mix(in srgb, ${palette.borderGold} 48%, transparent)`,
          }}
        >
          {/* Tekstur Serat Kertas Halus Prosedural (nol beban jaringan) */}
          <div
            aria-hidden
            className="inv-palembang-grain pointer-events-none absolute inset-0 z-0 opacity-[0.04]"
          />

          {/* ==================== A. SAMPUL PEMBUKA PHOTO-FIRST 2.5D ==================== */}
          <AnimatePresence>
            {!isOpened && (
              <motion.div
                ref={coverStageRef}
                key="palembang-cover-stage"
                initial={{ opacity: 1 }}
                exit={{ opacity: 1 }}
                transition={{ duration: 0.9 }}
                style={
                  containedInStage && frozenCoverHeight
                    ? { height: `${frozenCoverHeight}px` }
                    : undefined
                }
                className={`${
                  containedInStage
                    ? 'absolute inset-x-0 top-0 h-full w-full'
                    : 'fixed inset-0 mx-auto h-[100svh] w-full max-w-[460px]'
                } z-50 overflow-hidden`}
              >
                {/* Dasar Parchment-ke-Marun Hangat (pudar mulus membuka panggung setelah klik) */}
                <motion.div
                  aria-hidden
                  initial={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: 0.56, delay: 0.16, ease: LUXURY_EASE }}
                  className="pointer-events-none absolute inset-0 z-0"
                  style={{
                    background: `linear-gradient(180deg, #331013 0%, #331013 62%, ${palette.parchmentBg} 100%)`,
                  }}
                />

                {/* HERO FOTO MEMPELAI FULL-BLEED dengan Masking Kabut Awan Prosedural */}
                <motion.div
                  aria-hidden
                  initial={{ opacity: 1 }}
                  exit={{ opacity: 0, scale: 1.03 }}
                  transition={{ duration: 0.58, delay: 0.08, ease: LUXURY_EASE }}
                  className="inv-palembang-cover-mist pointer-events-none absolute inset-0 z-[4] overflow-hidden"
                >
                  <img
                    src={heroPhotoUrl}
                    alt=""
                    className={`h-full w-full object-cover object-[50%_34%] ${
                      reducedMotion ? '' : 'inv-palembang-ken-burns'
                    }`}
                  />
                  {/* Scrim Editorial Marun-Gelap Halus untuk Kontras Tipografi */}
                  <div
                    className="absolute inset-0"
                    style={{
                      background:
                        'linear-gradient(180deg, rgb(42 12 15 / 0.55) 0%, rgb(42 12 15 / 0.08) 32%, rgb(44 13 16 / 0.25) 50%, rgb(40 11 14 / 0.92) 82%, rgb(40 11 14 / 0.96) 100%)',
                    }}
                  />
                </motion.div>

                {/* Awan Larat Mengalir di Garis Transisi Foto & Atap Rumah Limas */}
                <motion.div
                  aria-hidden
                  exit={{ y: '20%', opacity: 0 }}
                  transition={{ duration: 0.64, ease: LUXURY_EASE }}
                  className={`pointer-events-none absolute inset-x-0 z-[10] overflow-hidden ${
                    previewInStudio ? 'bottom-[44px]' : 'bottom-[54px]'
                  }`}
                >
                  <img
                    src={ASSETS.cloudsAwan}
                    alt=""
                    className={`-ml-[12%] w-[124%] max-w-none object-contain opacity-70 ${
                      reducedMotion ? '' : 'inv-palembang-cloud-drift'
                    }`}
                  />
                </motion.div>

                {/* Rumah Limas Halus di Dasar Panggung (Lembah Tengah Membingkai CTA) */}
                <motion.img
                  src={ASSETS.bottomLimas}
                  alt=""
                  aria-hidden
                  exit={{ y: '48%', opacity: 0 }}
                  transition={{ duration: 0.82, ease: [0.32, 0.72, 0, 1] }}
                  className="pointer-events-none absolute -left-[2%] bottom-0 z-[12] w-[104%] max-w-none object-contain"
                />

                {/* Bingkai Ukiran Samping Ramping (Terbelah Keluar saat Dibuka) */}
                <motion.div
                  aria-hidden
                  initial={{ x: '0%' }}
                  exit={{ x: '-105%' }}
                  transition={{ duration: 0.84, ease: [0.32, 0.72, 0, 1] }}
                  className="pointer-events-none absolute inset-y-0 left-0 z-[15]"
                  style={{
                    width: 'clamp(44px, 13.5%, 60px)',
                    backgroundImage: `url('${ASSETS.sideLeft}')`,
                    backgroundSize: '100% auto',
                    backgroundRepeat: 'repeat-y',
                    backgroundPosition: 'left top',
                  }}
                />
                <motion.div
                  aria-hidden
                  initial={{ x: '0%' }}
                  exit={{ x: '105%' }}
                  transition={{ duration: 0.84, ease: [0.32, 0.72, 0, 1] }}
                  className="pointer-events-none absolute inset-y-0 right-0 z-[15]"
                  style={{
                    width: 'clamp(44px, 13.5%, 60px)',
                    backgroundImage: `url('${ASSETS.sideRight}')`,
                    backgroundSize: '100% auto',
                    backgroundRepeat: 'repeat-y',
                    backgroundPosition: 'right top',
                  }}
                />

                {/* Untai Melati Kiri & Kanan Halus di Tepi Luar */}
                <motion.div
                  aria-hidden
                  exit={{ y: '-34%', opacity: 0 }}
                  transition={{ duration: 0.72, ease: [0.32, 0.72, 0, 1] }}
                  className={`pointer-events-none absolute inset-x-0 z-[18] flex justify-between px-1.5 ${
                    previewInStudio ? 'top-[20px]' : 'top-[26px]'
                  }`}
                >
                  <SplitHangingTassel
                    side="left"
                    compact={previewInStudio}
                    reducedMotion={reducedMotion}
                  />
                  <SplitHangingTassel
                    side="right"
                    compact={previewInStudio}
                    reducedMotion={reducedMotion}
                  />
                </motion.div>

                {/* Mahkota Lengkung Aesan Gede Ramping di Puncak */}
                <motion.img
                  src={ASSETS.topArch}
                  alt=""
                  aria-hidden
                  exit={{ y: '-38%', opacity: 0 }}
                  transition={{ duration: 0.78, ease: [0.32, 0.72, 0, 1] }}
                  className="pointer-events-none absolute -left-[2%] -top-2 z-[22] w-[104%] max-w-none object-contain"
                />

                {/* Rangkaian Flora Sudut Bawah yang Terukur */}
                <motion.img
                  src={ASSETS.cornerFloraL}
                  alt=""
                  aria-hidden
                  exit={{ y: '42%', opacity: 0 }}
                  transition={{ duration: 0.76, ease: [0.32, 0.72, 0, 1] }}
                  className={`pointer-events-none absolute -bottom-1.5 -left-1.5 z-[24] w-[23%] max-w-[100px] object-contain ${
                    reducedMotion ? '' : 'inv-palembang-flora-l'
                  }`}
                />
                <motion.img
                  src={ASSETS.cornerFloraR}
                  alt=""
                  aria-hidden
                  exit={{ y: '42%', opacity: 0 }}
                  transition={{ duration: 0.76, ease: [0.32, 0.72, 0, 1] }}
                  className={`pointer-events-none absolute -bottom-1.5 -right-1.5 z-[24] w-[23%] max-w-[100px] object-contain ${
                    reducedMotion ? '' : 'inv-palembang-flora-r'
                  }`}
                />

                {/* 4 Partikel Kelopak Melati Halus */}
                <div className="pointer-events-none absolute inset-0 z-[26]">
                  <FloatingPetalSprites particles={COVER_PETALS} reducedMotion={reducedMotion} />
                </div>

                {/* Tipografi Luas & Tombol Buka Undangan */}
                <motion.div
                  exit={{ opacity: 0, scale: 0.96 }}
                  transition={{ duration: 0.34, ease: LUXURY_EASE }}
                  className={`relative z-30 flex h-full flex-col items-center justify-between px-9 text-center ${
                    previewInStudio
                      ? 'pb-[90px] pt-[74px]'
                      : 'pb-[max(6.5rem,calc(env(safe-area-inset-bottom)+5.6rem))] pt-[max(5.25rem,calc(env(safe-area-inset-top)+4.25rem))]'
                  }`}
                >
                  {/* Atas: Lencana Musik Opsional */}
                  <div className="flex flex-col items-center">
                    <CoverMusicBadge
                      title={config.music.title}
                      hasAudio={audio.hasAudio}
                      playing={audio.playing}
                      onToggle={audio.toggle}
                      tokens={maroonTokens}
                    />
                  </div>

                  {/* Bawah: Judul Editorial + Tamu + Tombol di Atas Lembah Limas */}
                  <div className="flex w-full flex-col items-center">
                    <p
                      className="text-[10px] font-bold uppercase tracking-[0.28em]"
                      style={{ color: palette.darkGold }}
                    >
                      {config.cover.eyebrow}
                    </p>

                    {couplePair ? (
                      <h1
                        className={`inv-display mt-1.5 font-normal leading-[0.98] ${
                          previewInStudio ? 'text-[2.45rem]' : 'text-[2.95rem]'
                        }`}
                        style={{ color: palette.ivoryInk }}
                      >
                        {couplePair[0]}{' '}
                        <span className="italic font-light" style={{ color: palette.darkGold }}>
                          &amp;
                        </span>{' '}
                        {couplePair[1]}
                      </h1>
                    ) : (
                      <h1
                        className={`inv-display mt-1.5 font-normal leading-tight ${
                          previewInStudio ? 'text-[2.2rem]' : 'text-[2.65rem]'
                        }`}
                        style={{ color: palette.ivoryInk }}
                      >
                        {config.cover.title}
                      </h1>
                    )}

                    <div className="mt-2.5 flex items-center justify-center gap-2.5">
                      <span
                        aria-hidden
                        className="h-px w-7"
                        style={{ backgroundColor: palette.darkGold, opacity: 0.65 }}
                      />
                      <p
                        className="text-[10.5px] font-semibold uppercase tracking-[0.24em]"
                        style={{ color: palette.champagneMuted }}
                      >
                        {config.cover.dateLabel}
                      </p>
                      <span
                        aria-hidden
                        className="h-px w-7"
                        style={{ backgroundColor: palette.darkGold, opacity: 0.65 }}
                      />
                    </div>

                    <div
                      className="mt-4 w-full max-w-[264px] rounded-2xl border px-4 py-2.5 shadow-soft"
                      style={{
                        backgroundColor: 'rgb(42 12 15 / 0.88)',
                        borderColor: 'rgb(229 198 130 / 0.42)',
                      }}
                    >
                      <p
                        className="text-[9px] font-bold uppercase tracking-[0.22em]"
                        style={{ color: palette.darkGold }}
                      >
                        Kepada Yth.
                      </p>
                      <p
                        className="mt-0.5 text-sm font-semibold leading-snug [overflow-wrap:anywhere]"
                        style={{ color: palette.ivoryInk }}
                      >
                        {guestLabel}
                      </p>
                    </div>

                    <button
                      type="button"
                      onClick={handleOpenStage}
                      className="inv-press mt-3.5 inline-flex min-h-[46px] min-w-[214px] items-center justify-center gap-2 rounded-full border px-7 text-xs font-bold uppercase tracking-[0.16em] shadow-soft"
                      style={{
                        backgroundColor: palette.darkGold,
                        borderColor: '#F3DFAC',
                        color: '#2A0D10',
                      }}
                    >
                      <Sparkles size={14} aria-hidden />
                      <span>{config.cover.openButtonLabel}</span>
                    </button>
                  </div>
                </motion.div>
              </motion.div>
            )}
          </AnimatePresence>

          {/* ==================== B. PANGGUNG PHOTO-FIRST SETELAH DIBUKA ==================== */}
          {isOpened && (
            <div className="relative z-10 pb-28">
              {/* 1. Hero Foto Mempelai dalam Lengkung Palembang Bermasker Awan (mengalir langsung ke Kutipan) */}
              <div
                data-selected={editMode && selectedTarget === 'cover' ? 'true' : 'false'}
                role={editMode ? 'button' : undefined}
                tabIndex={editMode ? 0 : undefined}
                onClick={() => editMode && onSelectTarget?.('cover')}
                onKeyDown={(e) => {
                  if (editMode && (e.key === 'Enter' || e.key === ' ')) {
                    e.preventDefault()
                    onSelectTarget?.('cover')
                  }
                }}
                className={`relative overflow-hidden pb-6 ${
                  previewInStudio ? 'pt-[68px]' : 'pt-[78px]'
                } ${editMode ? 'inv-edit-section cursor-pointer' : ''}`}
              >
                {/* Mahkota Atas & Untai Melati Halus */}
                <div
                  aria-hidden
                  className="pointer-events-none absolute inset-x-0 top-[18px] z-10 flex justify-between px-1.5"
                >
                  <SplitHangingTassel side="left" compact reducedMotion={reducedMotion} />
                  <SplitHangingTassel side="right" compact reducedMotion={reducedMotion} />
                </div>
                <img
                  src={ASSETS.topArch}
                  alt=""
                  aria-hidden
                  className="pointer-events-none absolute -left-[2%] -top-2 z-20 w-[104%] max-w-none object-contain"
                />

                {/* Bingkai Lengkung Scalloped Palembang + Kabut Awan + Siluet Limas di Dasar Foto */}
                <div className="relative mt-2 w-full pb-8">
                  <div className="relative mx-auto w-[80%] max-w-[308px]">
                    <motion.div
                      initial={
                        reducedMotion || editMode
                          ? false
                          : { opacity: 0, scale: 0.96, clipPath: 'inset(6% 3% 14% 3%)' }
                      }
                      animate={{ opacity: 1, scale: 1, clipPath: 'inset(0% 0% 0% 0%)' }}
                      transition={{ duration: 0.9, ease: LUXURY_EASE }}
                      className="relative z-10 aspect-[4/5] w-full"
                    >
                      {/* Garis Emas Lengkung Palembang Mengikuti Siluet Kubah */}
                      <svg
                        aria-hidden
                        viewBox="0 0 100 125"
                        preserveAspectRatio="none"
                        className="pointer-events-none absolute -inset-2 z-20 h-[calc(100%+16px)] w-[calc(100%+16px)]"
                      >
                        <path
                          d="M 2,102 L 2,42 C 2,29 8,20 18,16 C 30,12 42,7 50,1 C 58,7 70,12 82,16 C 92,20 98,29 98,42 L 98,102"
                          fill="none"
                          stroke={palette.borderGold}
                          strokeWidth="0.9"
                          strokeOpacity="0.65"
                        />
                      </svg>

                      {/* Foto Mempelai dengan Masking Kubah SVG + Feathered Cloud Bottom */}
                      <div
                        className="inv-palembang-portrait-feather relative h-full w-full overflow-hidden"
                        style={{
                          clipPath: `url(#${archClipId})`,
                          WebkitClipPath: `url(#${archClipId})`,
                        }}
                      >
                        <img
                          src={heroPhotoUrl}
                          alt={config.cover.title}
                          className={`h-full w-full object-cover object-[50%_32%] ${
                            reducedMotion ? '' : 'inv-palembang-ken-burns'
                          }`}
                        />
                      </div>
                    </motion.div>
                  </div>

                  {/* Awan Larat & Rumah Limas Menyelimuti Dasar Foto Secara Organis */}
                  <div
                    aria-hidden
                    className="pointer-events-none absolute inset-x-0 bottom-4 z-20 overflow-hidden"
                  >
                    <img
                      src={ASSETS.cloudsAwan}
                      alt=""
                      loading="lazy"
                      className={`-ml-[12%] w-[124%] max-w-none object-contain opacity-80 ${
                        reducedMotion ? '' : 'inv-palembang-cloud-drift'
                      }`}
                    />
                  </div>
                  <img
                    src={ASSETS.bottomLimas}
                    alt=""
                    aria-hidden
                    loading="lazy"
                    className="pointer-events-none absolute -left-[2%] bottom-0 z-30 w-[104%] max-w-none object-contain opacity-95"
                  />
                </div>

                {/* Tajuk Mempelai & Tanggal Mengalir Langsung ke Kutipan */}
                <div className="relative z-20 mt-2 px-7 text-center">
                  <p
                    className="text-[10px] font-bold uppercase tracking-[0.28em]"
                    style={{ color: palette.lightAccentText }}
                  >
                    {config.cover.eyebrow}
                  </p>
                  {couplePair ? (
                    <h1
                      className="inv-display mt-1.5 text-[2.6rem] font-normal leading-[1.02]"
                      style={{ color: palette.maroonDeep }}
                    >
                      {couplePair[0]}{' '}
                      <span
                        className="italic font-normal"
                        style={{ color: palette.lightAccentText }}
                      >
                        &amp;
                      </span>{' '}
                      {couplePair[1]}
                    </h1>
                  ) : (
                    <h1
                      className="inv-display mt-1.5 text-4xl font-normal leading-tight"
                      style={{ color: palette.maroonDeep }}
                    >
                      {config.cover.title}
                    </h1>
                  )}
                  <p
                    className="mt-2 text-[11px] font-bold uppercase tracking-[0.24em]"
                    style={{ color: palette.bodyInkOnLight }}
                  >
                    {config.cover.dateLabel}
                  </p>
                  {config.cover.subtitle && (
                    <p
                      className="mx-auto mt-3 max-w-[296px] text-xs leading-relaxed"
                      style={{ color: palette.mutedOnLight }}
                    >
                      {config.cover.subtitle}
                    </p>
                  )}
                  <span
                    aria-hidden
                    className="mt-4 inline-flex items-center gap-1 text-[9.5px] font-bold uppercase tracking-[0.22em]"
                    style={{ color: palette.mutedOnLight, opacity: 0.72 }}
                  >
                    Gulir ke bawah <ArrowDown size={11} />
                  </span>
                </div>
              </div>

              {/* 2. Rangkaian Seksi Terkonfigurasi */}
              {visibleSections.map((sec, idx) => {
                // Jika Album telah menyatu ke dalam VIP Palembang QR Pass, lewati slot duplikat
                if (sec.id === 'album' && mergeAlbumIntoQr) return null
                return (
                  <EditableSectionFrame
                    key={sec.id}
                    id={sec.id}
                    editMode={editMode}
                    selected={selectedTarget === sec.id}
                    canMoveUp={idx > 0}
                    canMoveDown={idx < visibleSections.length - 1}
                    onSelect={onSelectTarget}
                    onMove={onMoveSection}
                    onHide={onToggleSection}
                  >
                    {renderSectionContent(sec.id)}
                  </EditableSectionFrame>
                )
              })}

              {/* 3. Penutup Kerajaan Palembang (Marun Songket + Siluet Rumah Limas) */}
              <footer
                className="relative mt-6 overflow-hidden border-t px-6 pb-24 pt-12 text-center"
                style={{
                  backgroundColor: palette.maroonSurface,
                  borderColor: palette.borderGold,
                }}
              >
                <img
                  src={ASSETS.bgMaroonSongket}
                  alt=""
                  aria-hidden
                  loading="lazy"
                  className="pointer-events-none absolute inset-0 h-full w-full object-cover"
                />
                <div
                  aria-hidden
                  className="pointer-events-none absolute inset-0"
                  style={{
                    background:
                      'linear-gradient(180deg, rgb(44 12 15 / 0.48) 0%, rgb(68 20 24 / 0.28) 55%, rgb(38 10 12 / 0.8) 100%)',
                  }}
                />

                <div className="relative z-10">
                  <PalembangCrestDivider widthClass="w-[186px]" className="mb-3" />
                  <span className="inv-script text-4xl" style={{ color: palette.darkGold }}>
                    Terima Kasih
                  </span>
                  <p
                    className="inv-display mt-1 text-3xl font-normal"
                    style={{ color: palette.ivoryInk }}
                  >
                    {config.cover.title}
                  </p>
                  <p
                    className="mx-auto mt-2 max-w-[290px] text-xs leading-relaxed"
                    style={{ color: palette.champagneMuted }}
                  >
                    Merupakan kebahagiaan dan kehormatan bagi kami atas kehadiran serta doa restu
                    Bapak/Ibu/Saudara/i.
                  </p>
                  <p
                    className="mt-6 text-[9.5px] font-bold uppercase tracking-[0.28em]"
                    style={{ color: palette.darkGold, opacity: 0.72 }}
                  >
                    NERO · PALEMBANG ROYAL PAPERCUT
                  </p>
                </div>

                <img
                  src={ASSETS.bottomLimas}
                  alt=""
                  aria-hidden
                  loading="lazy"
                  className="pointer-events-none absolute -left-[2%] bottom-0 z-0 w-[104%] max-w-none object-contain opacity-35"
                />
              </footer>
            </div>
          )}

          {!isDesktopStage && (
            <FloatingInvitationChrome
              opened={isOpened}
              visibleSectionIds={visibleIds}
              tokens={parchmentTokens}
              hasAudio={audio.hasAudio}
              audioPlaying={audio.playing}
              musicTitle={config.music.title}
              onToggleAudio={audio.toggle}
              previewInStudio={previewInStudio}
              scrollContainerRef={scrollContainerRef}
            />
          )}
        </div>
      </div>
    </MotionConfig>
  )
}
