/**
 * Template Premium Flagship: Palembang Royal Papercut 2.5D (`palembang-papercut`)
 *
 * Filosofi desain (Photo-First · Ceremonial Luxury Monograph):
 * - Fotografi mempelai adalah HERO utama; 17 ornamen papercut Palembang asli (`01`–`10`, `12`, `14`,
 *   serta `16`–`20`) hadir secara terukur dan seremonial untuk membingkai foto tanpa menyentuh teks.
 * - Tipografi pahatan berkontras kaya: Playfair Display (500/600) + Cormorant Garamond (600/700 Italic)
 *   + Plus Jakarta Sans — bebas hairline rapuh di layar standar Windows maupun retina.
 * - Panggung Pembuka & Lanjutan Interior Tinggi (`min-h-[78svh]`–`82svh`): potret penuh di balik
 *   mahkota `02-top-arch.webp` dan bingkai sulur ramping `16/17-side-vine` melebur halus ke
 *   `12-clouds-awan.webp` & `05-bottom-limas.webp` dengan kedalaman 3 lapis (`180ms`/lapis) GPU-only.
 * - Komposisi Berbeda untuk Setiap Bagian:
 *   * Profil Mempelai: Diptik Diagonal Ringkas 2-Baris Asimetris (`56% / 44%` & `44% / 56%`) dengan
 *     medali segel lilin `19-wax-seal-crest.webp` ber-ampersand emas & nama lengkap + gelar.
 *   * Rangkaian Acara: Pita Songket Pucuk Rebung (`18-songket-band-divider.webp`) + Peta Lokasi
 *     Interaktif Bergaya Palembang bermahkota `20-arch-corner-crown.webp`.
 *   * Kisah Cinta: Karusel 3D Perspektif Minimalis (tanpa pill melayang, tanpa teks tetangga terpotong).
 *   * Galeri Foto: Kolase Art-Book Tajam Tanpa Bingkai (`rounded-none`, gutter `7px`, paralaks gulir 2-kolom).
 *   * VIP Palembang QR Pass + Album Acara menyatu dalam satu kartu songket emas berperforasi.
 *   * Penutup Songket Marun duduk 100% rapat di tepi bawah tanpa celah parchment dan tanpa dock bawah.
 *
 * Nol `backdrop-filter: blur()`, nol `transition: all`, animasi GPU-composited (`transform`,
 * `opacity`), ketat `:focus-visible`, patuh `<MotionConfig reducedMotion="user">`.
 */
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type RefObject,
} from 'react'
import {
  AnimatePresence,
  MotionConfig,
  motion,
  type PanInfo,
} from 'framer-motion'
import {
  ArrowDown,
  AtSign,
  Calendar,
  Camera,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Download,
  MapPin,
  QrCode,
  Users,
  X,
} from 'lucide-react'
import { fullName } from '../../../lib/guests'
import { buildCompactGuestQrPayload } from '../../../lib/qrPipeline'
import { formatTableBadgeLabel } from '../../../lib/format'
import {
  getOrderedCouple,
  resolveSpouseFullName,
  resolveSpouseNickName,
  sanitizeAssetUrl,
  sanitizeExternalHttpUrl,
  TEMPLATE_SHOWCASE_MEDIA,
  type InvitationSectionId,
  type InvitationStudioConfig,
} from '../schema'
import {
  CEREMONIAL_EASE,
  COVER_SEQUENCE_MS,
  CURTAIN_OPEN_MS,
  PALEMBANG_LAYER_DEPTH_MS,
  REDUCED_MOTION_MS,
  SECTION_BEAT_MS,
  computeStory3dPose,
  computeStoryDeckOffset,
} from '../motion'
import { PALEMBANG_ABOVE_FOLD_ASSETS } from '../preloadTemplate'
import {
  CeremonialReveal,
  useCurtainController,
  useNearViewport,
  usePredecodedReady,
} from '../CeremonialReveal'
import {
  AmbientHeroMedia,
  CountdownBlock,
  CoverMusicBadge,
  EditableSectionFrame,
  FloatingMusicPill,
  GiftBlock,
  QrRsvpStrip,
  splitCouplePair,
  StylizedVenueMap,
  useInvitationAudio,
  usePrefersReducedMotion,
  VideoBlock,
  WishesBlock,
  type InvitationTemplateProps,
  type TemplateVisualTokens,
} from '../widgets'

const ASSET_BASE = '/templates/palembang-papercut'

/** 17 aset papercut Palembang terkurasi (`01`–`10`, `12`, `14`, serta `16`–`20`). */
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
  sideVineL: `${ASSET_BASE}/16-side-vine-l.webp`,
  sideVineR: `${ASSET_BASE}/17-side-vine-r.webp`,
  songketBandDivider: `${ASSET_BASE}/18-songket-band-divider.webp`,
  waxSealCrest: `${ASSET_BASE}/19-wax-seal-crest.webp`,
  archCornerCrown: `${ASSET_BASE}/20-arch-corner-crown.webp`,
} as const

const SHOWCASE = TEMPLATE_SHOWCASE_MEDIA['palembang-papercut']

const STORY_CHAPTER_LABELS = [
  'BABAK PERTAMA',
  'BABAK KEDUA',
  'BABAK KETIGA',
  'BABAK KEEMPAT',
  'BABAK KELIMA',
  'BABAK KEENAM',
] as const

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
  { id: 'p-melati-1', bgPos: '0% 0%', left: '14%', top: '20%', widthPx: 22, dx: '12px', rot: '22deg', dur: '22.4s', delay: '0s' },
  { id: 'p-bud-r', bgPos: '100% 0%', left: '80%', top: '24%', widthPx: 20, dx: '-14px', rot: '-24deg', dur: '25.2s', delay: '-6.4s' },
  { id: 'p-leaf', bgPos: '100% 100%', left: '76%', top: '52%', widthPx: 21, dx: '-12px', rot: '-28deg', dur: '23.8s', delay: '-11.5s' },
  { id: 'p-star', bgPos: '50% 100%', left: '18%', top: '56%', widthPx: 18, dx: '10px', rot: '30deg', dur: '26.8s', delay: '-3.8s' },
] as const

/* --------------------- Utilitas Warna & Label Palembang --------------------- */

function resolvePalembangPalette(accentHex: string) {
  const normalized = accentHex.trim().toLowerCase()
  const isMarun = normalized === '#5e1f22'
  const isPerunggu = normalized === '#8c6239'

  // Selalu jaga identitas Palembang pada emas antik & marun kerajaan (nol hijau pada eyebrow/CTA)
  const lightAccentText = isMarun
    ? '#5E1F22'
    : isPerunggu
      ? '#7A512A'
      : '#8C6239'

  return {
    maroonDeep: '#4A1619',
    maroonSurface: '#541B1E',
    parchmentBg: '#F2EBD9',
    parchmentCard: '#FAF5E9',
    parchmentElevated: '#EFE5CE',
    ivoryInk: '#FAF4E8',
    champagneMuted: '#E5CFAF',
    bodyInkOnLight: '#3A2320',
    mutedOnLight: '#6B4C41',
    lightAccentText,
    darkGold: '#DFC079',
    borderGold: '#C9A25B',
    ctaPrimaryBg: '#DFC079',
    ctaPrimaryBorder: 'rgba(140, 98, 57, 0.35)',
    ctaPrimaryText: '#3A1114',
    ctaSecondaryBg: '#4D181C',
    ctaSecondaryBorder: '#C9A25B',
    ctaSecondaryText: '#FAF4E8',
  }
}

type PalembangPalette = ReturnType<typeof resolvePalembangPalette>

function deriveCoupleMonogram(
  bride: InvitationStudioConfig['couple']['bride'],
  groom: InvitationStudioConfig['couple']['groom'],
  fallbackPair: [string, string] | null,
): string {
  const firstNick = resolveSpouseNickName(bride) || fallbackPair?.[0] || ''
  const secondNick = resolveSpouseNickName(groom) || fallbackPair?.[1] || ''
  const firstChar = firstNick.replace(/^[^A-Za-zÀ-ÿ]+/, '').charAt(0).toUpperCase()
  const secondChar = secondNick.replace(/^[^A-Za-zÀ-ÿ]+/, '').charAt(0).toUpperCase()
  if (firstChar && secondChar) return `${firstChar} · ${secondChar}`
  return '&'
}

function resolvePalembangCoverMood(scrim: InvitationStudioConfig['style']['coverScrim']) {
  if (scrim === 'light') {
    return {
      mode: 'light' as const,
      isBright: true,
      coverStageBg: 'linear-gradient(180deg, #F4ECDC 0%, #F4ECDC 66%, #F2EBD9 100%)',
      coverPhotoScrim:
        'linear-gradient(180deg, rgb(244 236 220 / 0.94) 0%, rgb(244 236 220 / 0.72) 25%, rgb(244 236 220 / 0.22) 38%, transparent 48%, transparent 66%, rgb(244 236 220 / 0.62) 82%, rgb(244 236 220 / 0.96) 100%)',
      heroPhotoScrim:
        'linear-gradient(180deg, rgb(244 236 220 / 0.92) 0%, rgb(244 236 220 / 0.68) 24%, rgb(244 236 220 / 0.22) 37%, transparent 47%, transparent 78%, rgb(244 236 220 / 0.64) 92%, #F2EBD9 100%)',
      eyebrowColor: '#7A5229',
      titleColor: '#3A1114',
      ampersandColor: '#B08238',
      dateColor: '#7A5229',
      ruleColor: '#B08238',
      textShadow: '0 1px 10px rgb(250 245 234 / 0.75)',
      plaqueBg: 'rgb(250 245 234 / 0.95)',
      plaqueBorder: 'rgb(201 162 91 / 0.6)',
      plaqueEyebrowColor: '#7A5229',
      plaqueGuestColor: '#3A1114',
    }
  }

  if (scrim === 'dramatic') {
    return {
      mode: 'dramatic' as const,
      isBright: false,
      coverStageBg: 'linear-gradient(180deg, #1C0A0C 0%, #1C0A0C 62%, #F2EBD9 100%)',
      coverPhotoScrim:
        'linear-gradient(180deg, rgb(28 10 12 / 0.86) 0%, rgb(28 10 12 / 0.66) 24%, rgb(28 10 12 / 0.16) 39%, transparent 48%, transparent 62%, rgb(28 10 12 / 0.88) 80%, rgb(24 8 10 / 0.97) 100%)',
      heroPhotoScrim:
        'linear-gradient(180deg, rgb(28 10 12 / 0.84) 0%, rgb(28 10 12 / 0.6) 24%, rgb(28 10 12 / 0.14) 38%, transparent 48%, transparent 80%, rgb(28 10 12 / 0.22) 100%)',
      eyebrowColor: '#DFC079',
      titleColor: '#FAF4E8',
      ampersandColor: '#DFC079',
      dateColor: '#E5CFAF',
      ruleColor: '#DFC079',
      textShadow: '0 2px 14px rgb(20 6 8 / 0.72)',
      plaqueBg: 'rgb(36 11 14 / 0.92)',
      plaqueBorder: 'rgb(223 192 121 / 0.45)',
      plaqueEyebrowColor: '#DFC079',
      plaqueGuestColor: '#FAF4E8',
    }
  }

  // Default 'soft' ('Lembut'): scrim lokal lembut di belakang pita judul, bawah menyatu bersih ke awan krem
  return {
    mode: 'soft' as const,
    isBright: false,
    coverStageBg: 'linear-gradient(180deg, #2D1013 0%, #2D1013 56%, #F2EBD9 100%)',
    coverPhotoScrim:
      'linear-gradient(180deg, rgb(36 12 15 / 0.58) 0%, rgb(36 12 15 / 0.36) 24%, rgb(36 12 15 / 0.1) 36%, transparent 44%, transparent 62%, rgb(40 13 16 / 0.64) 79%, rgb(242 235 217 / 0.84) 95%, #F2EBD9 100%)',
    heroPhotoScrim:
      'linear-gradient(180deg, rgb(36 12 15 / 0.56) 0%, rgb(36 12 15 / 0.34) 24%, rgb(36 12 15 / 0.08) 36%, transparent 44%, transparent 78%, rgb(242 235 217 / 0.56) 92%, #F2EBD9 100%)',
    eyebrowColor: '#DFC079',
    titleColor: '#FAF4E8',
    ampersandColor: '#DFC079',
    dateColor: '#FAF4E8',
    ruleColor: '#DFC079',
    textShadow: '0 2px 16px rgb(24 7 9 / 0.74), 0 1px 3px rgb(24 7 9 / 0.55)',
    plaqueBg: 'rgb(42 12 15 / 0.88)',
    plaqueBorder: 'rgb(223 192 121 / 0.42)',
    plaqueEyebrowColor: '#DFC079',
    plaqueGuestColor: '#FAF4E8',
  }
}

type PalembangCoverMoodTokens = ReturnType<typeof resolvePalembangCoverMood>

function inferSpouseRoleLabel(parentNote: string, fallback: string): string {
  if (/\bputra\b/i.test(parentNote)) return 'Mempelai Pria'
  if (/\bputri\b/i.test(parentNote)) return 'Mempelai Wanita'
  return fallback
}

/* --------------------- Primitif Ornamen Seremonial (GPU CSS murni) --------------------- */

function PalembangCrestDivider({
  className = '',
  widthClass = 'w-[208px]',
  instant = false,
  reducedMotion = false,
  delayMs = 0,
  scrollContainerRef,
}: {
  className?: string
  widthClass?: string
  instant?: boolean
  reducedMotion?: boolean
  delayMs?: number
  scrollContainerRef?: RefObject<HTMLDivElement | null>
}) {
  return (
    <CeremonialReveal
      tier="ornament"
      y={8}
      scale={1}
      scaleX={0.82}
      origin="center"
      delayMs={delayMs}
      instant={instant}
      reducedMotion={reducedMotion}
      scrollContainerRef={scrollContainerRef}
      className={`flex justify-center ${className}`}
    >
      <img
        src={ASSETS.crestDivider}
        alt=""
        aria-hidden
        width={768}
        height={256}
        loading="lazy"
        decoding="async"
        className={`pointer-events-none aspect-[3/1] max-w-[78%] select-none object-contain ${widthClass}`}
      />
    </CeremonialReveal>
  )
}

/**
 * Sulur floral tipis di tepi luar (`16-side-vine-l.webp` & `17-side-vine-r.webp`, rasio 1:3,
 * 47% sisi dalam transparan) sehingga foliage hanya menjorok ±26–38px dari tepi luar tanpa menyentuh teks.
 */
function PalembangSideVines({
  instant = false,
  reducedMotion = false,
  animateOnMount = false,
  delayMs = 0,
  widthClass = 'w-[62px]',
  topClass = 'top-5',
  opacityClass = 'opacity-80',
  zClass = 'z-0',
  edgeOffsetClass = 'left',
  scrollContainerRef,
}: {
  instant?: boolean
  reducedMotion?: boolean
  animateOnMount?: boolean
  delayMs?: number
  widthClass?: string
  topClass?: string
  opacityClass?: string
  zClass?: string
  edgeOffsetClass?: 'left' | 'hero'
  scrollContainerRef?: RefObject<HTMLDivElement | null>
}) {
  const leftOffset = edgeOffsetClass === 'hero' ? '-left-1.5' : '-left-2'
  const rightOffset = edgeOffsetClass === 'hero' ? '-right-1.5' : '-right-2'
  const commonImg = `aspect-[1/3] h-auto w-full object-contain select-none ${opacityClass}`

  return (
    <>
      <CeremonialReveal
        tier="ornament"
        trigger={animateOnMount ? 'mount' : 'inView'}
        x={-16}
        y={0}
        scale={1.02}
        delayMs={delayMs}
        instant={instant}
        reducedMotion={reducedMotion}
        scrollContainerRef={scrollContainerRef}
        className={`pointer-events-none absolute ${leftOffset} ${topClass} ${zClass} ${widthClass}`}
      >
        <img
          src={ASSETS.sideVineL}
          alt=""
          aria-hidden
          width={240}
          height={720}
          loading="lazy"
          decoding="async"
          className={commonImg}
        />
      </CeremonialReveal>
      <CeremonialReveal
        tier="ornament"
        trigger={animateOnMount ? 'mount' : 'inView'}
        x={16}
        y={0}
        scale={1.02}
        delayMs={delayMs}
        instant={instant}
        reducedMotion={reducedMotion}
        scrollContainerRef={scrollContainerRef}
        className={`pointer-events-none absolute ${rightOffset} ${topClass} ${zClass} ${widthClass}`}
      >
        <img
          src={ASSETS.sideVineR}
          alt=""
          aria-hidden
          width={240}
          height={720}
          loading="lazy"
          decoding="async"
          className={commonImg}
        />
      </CeremonialReveal>
    </>
  )
}

/**
 * Pita pemisah horizontal Songket Pucuk Rebung (`18-songket-band-divider.webp`, rasio 8:1 penuh tepi-ke-tepi).
 */
function PalembangSongketBandDivider({
  className = '',
  instant = false,
  reducedMotion = false,
  delayMs = 0,
  scrollContainerRef,
}: {
  className?: string
  instant?: boolean
  reducedMotion?: boolean
  delayMs?: number
  scrollContainerRef?: RefObject<HTMLDivElement | null>
}) {
  return (
    <CeremonialReveal
      tier="ornament"
      y={6}
      scale={1}
      scaleX={0.94}
      origin="center"
      delayMs={delayMs}
      instant={instant}
      reducedMotion={reducedMotion}
      scrollContainerRef={scrollContainerRef}
      className={`w-full overflow-hidden ${className}`}
    >
      <img
        src={ASSETS.songketBandDivider}
        alt=""
        aria-hidden
        width={960}
        height={120}
        loading="lazy"
        decoding="async"
        className="pointer-events-none aspect-[8/1] w-full select-none object-contain"
      />
    </CeremonialReveal>
  )
}

/**
 * Medali segel lilin emas Palembang (`19-wax-seal-crest.webp`, rasio 1:1, inti marun polos 39% diameter)
 * dengan monogram inisial pasangan emas antik tepat di pusatnya + animasi cap segel GPU-only.
 */
function PalembangWaxSealMedallion({
  symbol = '&',
  goldColor,
  sizeClass = 'h-[72px] w-[72px]',
  symbolClass = 'text-[11.5px] tracking-[0.06em]',
  instant = false,
  reducedMotion = false,
  delayMs = 0,
  scrollContainerRef,
  className = '',
}: {
  symbol?: string
  goldColor: string
  sizeClass?: string
  symbolClass?: string
  instant?: boolean
  reducedMotion?: boolean
  delayMs?: number
  scrollContainerRef?: RefObject<HTMLDivElement | null>
  className?: string
}) {
  return (
    <CeremonialReveal
      tier="ornament"
      y={12}
      scale={1.06}
      delayMs={delayMs}
      instant={instant}
      reducedMotion={reducedMotion}
      scrollContainerRef={scrollContainerRef}
      className={`relative flex items-center justify-center ${sizeClass} ${className}`}
    >
      <img
        src={ASSETS.waxSealCrest}
        alt=""
        aria-hidden
        width={320}
        height={320}
        loading="lazy"
        decoding="async"
        className="pointer-events-none h-full w-full select-none object-contain"
      />
      <span
        aria-hidden
        className={`inv-display pointer-events-none absolute inset-0 flex select-none items-center justify-center font-semibold leading-none ${symbolClass}`}
        style={{ color: goldColor }}
      >
        {symbol}
      </span>
    </CeremonialReveal>
  )
}

/**
 * Memisahkan `14-hanging-tassels.webp` tepat di 50% menjadi dua untai melati mandiri
 * dengan rasio 1:4 (`background-size: 200% 100%`) dan ayunan pendulum berbeda fase.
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
        compact ? 'h-[132px] w-[33px]' : 'h-[164px] w-[41px]'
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

/* --------- Lanjutan Panggung Interior Pertama (3-Layer Papercut Depth Assembly, GPU-only) --------- */

function PalembangInteriorHero({
  config,
  heroPhotoUrl,
  heroMedia,
  couplePair,
  palette,
  coverMood,
  previewInStudio,
  isDesktopStage,
  editMode,
  instantIntro,
  reducedMotion,
  selected,
  onSelect,
}: {
  config: InvitationStudioConfig
  heroPhotoUrl: string
  heroMedia: { mediaType: 'photo' | 'video'; videoUrl: string }
  couplePair: [string, string] | null
  palette: PalembangPalette
  coverMood: PalembangCoverMoodTokens
  previewInStudio: boolean
  isDesktopStage: boolean
  editMode: boolean
  instantIntro: boolean
  reducedMotion: boolean
  selected: boolean
  onSelect?: () => void
}) {
  const isLongTitle = config.cover.title.trim().length > 15

  return (
    <div
      data-selected={editMode && selected ? 'true' : 'false'}
      role={editMode ? 'button' : undefined}
      tabIndex={editMode ? 0 : undefined}
      onClick={() => editMode && onSelect?.()}
      onKeyDown={(e) => {
        if (editMode && (e.key === 'Enter' || e.key === ' ')) {
          e.preventDefault()
          onSelect?.()
        }
      }}
      className={`relative overflow-x-clip pb-4 ${editMode ? 'inv-edit-section cursor-pointer' : ''}`}
    >
      {/* 1. PANGGUNG POSTER TINGGI PERTAMA — Stagger 3 Lapisan Kedalaman Papercut (180ms/lapis) */}
      <div
        className={`relative w-full overflow-hidden ${
          previewInStudio
            ? 'h-[560px]'
            : isDesktopStage
              ? 'h-[80svh] min-h-[600px] max-h-[800px]'
              : 'h-[80svh] min-h-[76svh] max-h-[800px]'
        }`}
      >
        {/* 0ms: Potret Full-Bleed tinggi (tanpa mask-image di atas Ken Burns agar bebas recomposite) */}
        <CeremonialReveal
          tier="ornament"
          trigger="mount"
          delayMs={COVER_SEQUENCE_MS.media.delayMs}
          durationMs={COVER_SEQUENCE_MS.media.durationMs}
          y={0}
          scale={1.03}
          instant={instantIntro}
          reducedMotion={reducedMotion}
          className="absolute -bottom-4 -top-2 inset-x-0 z-[2] overflow-hidden"
        >
          <AmbientHeroMedia
            mediaType={heroMedia.mediaType}
            videoUrl={heroMedia.videoUrl}
            posterUrl={heroPhotoUrl}
            alt={config.cover.title}
            reducedMotion={reducedMotion}
            eager={previewInStudio}
            className={reducedMotion ? '' : 'inv-palembang-ken-burns'}
          />
          <div
            aria-hidden
            className="pointer-events-none absolute inset-0"
            style={{
              background: coverMood.heroPhotoScrim,
            }}
          />
        </CeremonialReveal>

        {/* 3 kelopak melati lembut melayang di depan potret */}
        <div className="pointer-events-none absolute inset-0 z-[6]">
          <FloatingPetalSprites
            particles={COVER_PETALS.slice(0, 3)}
            reducedMotion={reducedMotion}
          />
        </div>

        {/* Lapisan 3 (540ms — Inner Frame): Untai Melati Kiri & Kanan */}
        <CeremonialReveal
          tier="ornament"
          trigger="mount"
          delayMs={PALEMBANG_LAYER_DEPTH_MS.innerFrame.delayMs}
          durationMs={PALEMBANG_LAYER_DEPTH_MS.innerFrame.durationMs}
          y={-16}
          scale={1}
          instant={instantIntro}
          reducedMotion={reducedMotion}
          className={`pointer-events-none absolute inset-x-0 z-[12] flex justify-between px-1.5 ${
            previewInStudio ? 'top-[14px]' : 'top-[18px]'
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
        </CeremonialReveal>

        {/* Lapisan 2 (360ms — Middle Motif): Bingkai sulur floral tipis 16/17-side-vine */}
        <PalembangSideVines
          instant={instantIntro}
          reducedMotion={reducedMotion}
          animateOnMount
          delayMs={PALEMBANG_LAYER_DEPTH_MS.middleMotif.delayMs}
          edgeOffsetClass="hero"
          widthClass={previewInStudio ? 'w-[70px]' : 'w-[82px]'}
          topClass="top-[28%]"
          opacityClass="opacity-90"
          zClass="z-[14]"
        />

        {/* Lapisan 1 (180ms — Outer Arch): Mahkota Aesan Gede */}
        <CeremonialReveal
          tier="ornament"
          trigger="mount"
          delayMs={PALEMBANG_LAYER_DEPTH_MS.outerArch.delayMs}
          durationMs={PALEMBANG_LAYER_DEPTH_MS.outerArch.durationMs}
          y={-18}
          scale={1.03}
          instant={instantIntro}
          reducedMotion={reducedMotion}
          className="pointer-events-none absolute -left-[2%] -top-2 z-[18] w-[104%]"
        >
          <img
            src={ASSETS.topArch}
            alt=""
            aria-hidden
            width={960}
            height={540}
            decoding="async"
            className="w-full max-w-none object-contain"
          />
        </CeremonialReveal>

        {/* JUDUL MEMPELAI BERSIH DI BAWAH FILIGRI 02-top-arch */}
        <div
          className={`relative z-[22] px-10 text-center ${
            previewInStudio
              ? 'pt-[110px]'
              : 'pt-[max(8.15rem,calc(env(safe-area-inset-top)+7.15rem))]'
          }`}
          style={{ textShadow: coverMood.textShadow }}
        >
          <CeremonialReveal
            tier="detail"
            trigger="mount"
            delayMs={COVER_SEQUENCE_MS.eyebrow.delayMs}
            durationMs={COVER_SEQUENCE_MS.eyebrow.durationMs}
            instant={instantIntro}
            reducedMotion={reducedMotion}
          >
            <p
              className="text-[10px] font-bold uppercase tracking-[0.28em]"
              style={{ color: coverMood.eyebrowColor }}
            >
              {config.cover.eyebrow}
            </p>
          </CeremonialReveal>

          <CeremonialReveal
            tier="heading"
            trigger="mount"
            delayMs={COVER_SEQUENCE_MS.title.delayMs}
            durationMs={COVER_SEQUENCE_MS.title.durationMs}
            instant={instantIntro}
            reducedMotion={reducedMotion}
          >
            {couplePair ? (
              <h1
                className={`inv-display mt-1 font-semibold leading-[1.08] ${
                  isLongTitle
                    ? previewInStudio
                      ? 'text-[1.68rem]'
                      : 'text-[2rem]'
                    : previewInStudio
                      ? 'text-[2.1rem]'
                      : 'text-[2.5rem]'
                }`}
                style={{ color: coverMood.titleColor }}
              >
                {couplePair[0]}{' '}
                <span
                  className="inv-serif-italic mx-0.5 font-semibold"
                  style={{ color: coverMood.ampersandColor }}
                >
                  &amp;
                </span>{' '}
                {couplePair[1]}
              </h1>
            ) : (
              <h1
                className={`inv-display mt-1 font-semibold leading-[1.1] ${
                  previewInStudio ? 'text-[1.8rem]' : 'text-[2.15rem]'
                }`}
                style={{ color: coverMood.titleColor }}
              >
                {config.cover.title}
              </h1>
            )}
          </CeremonialReveal>

          <CeremonialReveal
            tier="detail"
            trigger="mount"
            delayMs={COVER_SEQUENCE_MS.guestCard.delayMs}
            durationMs={COVER_SEQUENCE_MS.guestCard.durationMs}
            instant={instantIntro}
            reducedMotion={reducedMotion}
            className="mt-2 flex items-center justify-center gap-2.5"
          >
            <span
              aria-hidden
              className="h-px w-7"
              style={{ backgroundColor: coverMood.ruleColor, opacity: 0.65 }}
            />
            <p
              className="text-[10px] font-semibold uppercase tracking-[0.24em]"
              style={{ color: coverMood.dateColor }}
            >
              {config.cover.dateLabel}
            </p>
            <span
              aria-hidden
              className="h-px w-7"
              style={{ backgroundColor: coverMood.ruleColor, opacity: 0.65 }}
            />
          </CeremonialReveal>
        </div>

        {/* Lapisan 2 (360ms — Middle Motif): Awan Larat */}
        <CeremonialReveal
          tier="ornament"
          trigger="mount"
          delayMs={PALEMBANG_LAYER_DEPTH_MS.middleMotif.delayMs}
          durationMs={PALEMBANG_LAYER_DEPTH_MS.middleMotif.durationMs}
          y={16}
          scale={1.02}
          instant={instantIntro}
          reducedMotion={reducedMotion}
          className="pointer-events-none absolute inset-x-0 bottom-[2px] z-[20] overflow-hidden"
        >
          <img
            src={ASSETS.cloudsAwan}
            alt=""
            aria-hidden
            width={960}
            height={320}
            decoding="async"
            className={`-ml-[8%] w-[116%] max-w-none object-contain opacity-65 ${
              reducedMotion ? '' : 'inv-palembang-cloud-drift'
            }`}
          />
        </CeremonialReveal>

        {/* Lapisan 1 (180ms — Outer Arch): Siluet Atap Rumah Limas */}
        <CeremonialReveal
          tier="ornament"
          trigger="mount"
          delayMs={PALEMBANG_LAYER_DEPTH_MS.outerArch.delayMs}
          durationMs={PALEMBANG_LAYER_DEPTH_MS.outerArch.durationMs}
          y={18}
          scale={1.03}
          instant={instantIntro}
          reducedMotion={reducedMotion}
          className={`pointer-events-none absolute -left-[2%] z-[24] w-[104%] ${
            previewInStudio ? '-bottom-[24px]' : '-bottom-[30px]'
          }`}
        >
          <img
            src={ASSETS.bottomLimas}
            alt=""
            aria-hidden
            width={960}
            height={640}
            decoding="async"
            className="w-full max-w-none object-contain"
          />
        </CeremonialReveal>

        {/* Peleburan Dasar Rumah Limas ke Parchment Hangat agar nol garis tepi kaku */}
        <div
          aria-hidden
          className="pointer-events-none absolute inset-x-0 bottom-0 z-[26] h-8"
          style={{
            background:
              'linear-gradient(180deg, transparent 0%, rgb(242 235 217 / 0.58) 54%, #F2EBD9 100%)',
          }}
        />
      </div>

      {/* 2. PENGANTAR TENANG DI BAWAH RUMAH LIMAS MENUJU AYAT PEMBUKA */}
      <div className="relative z-20 px-7 pt-3 text-center">
        {config.cover.subtitle && (
          <CeremonialReveal
            tier="detail"
            trigger="mount"
            delayMs={960}
            durationMs={1050}
            instant={instantIntro}
            reducedMotion={reducedMotion}
          >
            <p
              className="mx-auto max-w-[300px] text-xs leading-[1.75]"
              style={{ color: palette.mutedOnLight }}
            >
              {config.cover.subtitle}
            </p>
          </CeremonialReveal>
        )}

        <CeremonialReveal
          tier="detail"
          trigger="mount"
          delayMs={1140}
          durationMs={1000}
          y={8}
          instant={instantIntro}
          reducedMotion={reducedMotion}
        >
          <span
            aria-hidden
            className="mt-3.5 inline-flex items-center gap-1.5 text-[9.5px] font-bold uppercase tracking-[0.24em] opacity-80"
            style={{ color: palette.lightAccentText }}
          >
            Gulir ke bawah <ArrowDown size={11} />
          </span>
        </CeremonialReveal>
      </div>
    </div>
  )
}

/* --------------------- Karusel 3D Perspektif Minimalis (Kisah Cinta) --------------------- */

interface StoryDeckItem {
  id: string
  imageUrl: string
  alt: string
  year?: string
  chapterLabel: string
  title?: string
  description?: string
}

function PalembangStoryCarousel({
  items,
  palette,
  reducedMotion,
  editMode,
}: {
  items: readonly StoryDeckItem[]
  palette: PalembangPalette
  reducedMotion: boolean
  editMode: boolean
}) {
  const [activeIdx, setActiveIdx] = useState(0)
  const didDragRef = useRef(false)

  const total = items.length
  const safeActiveIdx = total > 0 ? activeIdx % total : 0

  useEffect(() => {
    if (safeActiveIdx !== activeIdx) setActiveIdx(safeActiveIdx)
  }, [activeIdx, safeActiveIdx])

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
    if (info.offset.x < -36 || info.velocity.x < -220) {
      goNext()
    } else if (info.offset.x > 36 || info.velocity.x > 220) {
      goPrev()
    }
    window.requestAnimationFrame(() => {
      didDragRef.current = false
    })
  }

  return (
    <div className="relative" aria-roledescription="carousel" aria-label="Karusel 3D Kisah Cinta">
      <motion.div
        drag={canSlide ? 'x' : false}
        dragConstraints={{ left: 0, right: 0 }}
        dragElastic={0.18}
        onDragStart={() => {
          didDragRef.current = true
        }}
        onDragEnd={handleDragEnd}
        className={`relative mx-auto w-full select-none overflow-hidden pb-7 pt-4 ${
          canSlide ? 'cursor-grab active:cursor-grabbing' : ''
        }`}
        style={{
          perspective: '1100px',
          touchAction: 'pan-y',
        }}
      >
        {/* Panggung Dek Kartu Kipas 3D: Kartu Utama Tegak di Tengah + Kartu Tetangga Miring di Kiri/Kanan */}
        <div className="relative mx-auto aspect-[3/4] w-[66%] max-w-[254px]">
          {items.map((item, idx) => {
            const offset = computeStoryDeckOffset(idx, safeActiveIdx, total)
            const pose = computeStory3dPose(offset, reducedMotion)
            const isCenter = offset === 0
            const absOffset = Math.abs(offset)

            return (
              <motion.div
                key={item.id}
                initial={false}
                animate={{
                  x: pose.x,
                  y: pose.y,
                  scale: pose.scale,
                  rotate: pose.rotate,
                  rotateY: pose.rotateY,
                  opacity: pose.opacity,
                }}
                transition={
                  reducedMotion
                    ? { duration: 0.22, ease: 'easeOut' }
                    : { type: 'spring', stiffness: 240, damping: 26, mass: 0.92 }
                }
                onClick={(e) => {
                  if (didDragRef.current) return
                  if (!isCenter) {
                    if (editMode) e.stopPropagation()
                    setActiveIdx(idx)
                  }
                }}
                style={{
                  zIndex: pose.zIndex,
                  pointerEvents: pose.visible ? 'auto' : 'none',
                  transformOrigin: 'center 78%',
                  transformStyle: 'preserve-3d',
                  borderColor: isCenter
                    ? `color-mix(in srgb, ${palette.borderGold} 88%, transparent)`
                    : `color-mix(in srgb, ${palette.borderGold} 46%, transparent)`,
                }}
                className={`absolute inset-0 overflow-hidden rounded-[22px] border bg-[#2C1013] ${
                  isCenter ? '' : 'cursor-pointer'
                }`}
              >
                  <img
                    src={item.imageUrl}
                    alt={item.alt}
                    loading="lazy"
                    decoding="async"
                    draggable={false}
                    className="h-full w-full object-cover object-[50%_24%]"
                  />

                {/* Scrim lembut bawah hanya menguat di kartu tengah; kartu tetangga tetap terang alami dengan kedalaman */}
                <motion.div
                  aria-hidden
                  initial={false}
                  animate={{ opacity: isCenter ? 1 : absOffset === 1 ? 0.28 : 0.42 }}
                  transition={{ duration: 0.4, ease: CEREMONIAL_EASE }}
                  className="pointer-events-none absolute inset-0"
                  style={{
                    background: isCenter
                      ? 'linear-gradient(180deg, rgb(42 12 15 / 0.06) 0%, transparent 44%, rgb(40 11 14 / 0.82) 76%, rgb(30 8 11 / 0.95) 100%)'
                      : 'linear-gradient(180deg, rgb(32 9 12 / 0.16) 0%, rgb(32 9 12 / 0.36) 100%)',
                  }}
                />

                {/* Bingkai garis tipis emas halus pada kartu aktif */}
                {isCenter && (
                  <div
                    aria-hidden
                    className="pointer-events-none absolute inset-2.5 rounded-[15px] border"
                    style={{ borderColor: 'rgb(229 198 130 / 0.34)' }}
                  />
                )}

                {/* Teks Editorial Ringkas — HANYA tampil pada kartu aktif tengah */}
                {(item.year || item.title || item.description) && (
                  <motion.div
                    initial={false}
                    animate={{
                      opacity: isCenter ? 1 : 0,
                      y: isCenter ? 0 : 10,
                    }}
                    transition={{
                      duration: reducedMotion ? 0.16 : 0.42,
                      ease: CEREMONIAL_EASE,
                    }}
                    aria-hidden={!isCenter}
                    className="pointer-events-none absolute inset-x-4 bottom-4 text-left"
                  >
                    <p
                      className="flex items-center gap-1.5 text-[9.5px] font-bold uppercase tracking-[0.2em]"
                      style={{ color: palette.darkGold }}
                    >
                      {item.year && (
                        <>
                          <span className="inv-serif-italic text-[12.5px] tracking-[0.06em]">
                            {item.year}
                          </span>
                          <span aria-hidden className="opacity-60">
                            ·
                          </span>
                        </>
                      )}
                      <span>{item.chapterLabel}</span>
                    </p>

                    {item.title && (
                      <h3
                        className="inv-display mt-1 text-[1.22rem] font-semibold leading-snug"
                        style={{ color: palette.ivoryInk }}
                      >
                        {item.title}
                      </h3>
                    )}

                    {item.description && (
                      <p
                        className="mt-1 line-clamp-3 text-[11.5px] leading-[1.6]"
                        style={{ color: palette.champagneMuted }}
                      >
                        {item.description}
                      </p>
                    )}
                  </motion.div>
                )}
              </motion.div>
            )
          })}
        </div>
      </motion.div>

      {/* Kontrol Minimalis: Panah Kiri/Kanan + Titik Emas */}
      {canSlide && (
        <div
          className="mt-1 flex items-center justify-center gap-4"
          onClick={(e) => {
            if (editMode) e.stopPropagation()
          }}
        >
          <button
            type="button"
            onClick={goPrev}
            aria-label="Kisah sebelumnya"
            className="inv-press flex h-9 w-9 items-center justify-center rounded-full border"
            style={{
              backgroundColor: palette.parchmentCard,
              borderColor: `color-mix(in srgb, ${palette.borderGold} 65%, transparent)`,
              color: palette.maroonDeep,
            }}
          >
            <ChevronLeft size={16} aria-hidden />
          </button>

          <div className="flex items-center gap-1.5" role="tablist" aria-label="Pilih babak kisah">
            {items.map((item, idx) => {
              const active = idx === safeActiveIdx
              return (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  aria-label={`Kisah ${idx + 1} dari ${total}`}
                  onClick={() => setActiveIdx(idx)}
                  className="inv-press flex h-6 items-center justify-center px-0.5"
                >
                  <span
                    className={`block h-1.5 rounded-full transition-[opacity,background-color] duration-200 ${
                      active ? 'w-5' : 'w-1.5'
                    }`}
                    style={{
                      backgroundColor: active ? palette.maroonDeep : palette.borderGold,
                      opacity: active ? 1 : 0.52,
                    }}
                  />
                </button>
              )
            })}
          </div>

          <button
            type="button"
            onClick={goNext}
            aria-label="Kisah berikutnya"
            className="inv-press flex h-9 w-9 items-center justify-center rounded-full border"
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
    </div>
  )
}

/* -------- Kolase Editorial Art-Book Tajam & Rata Presisi (Zero Awkward Gaps) -------- */

interface CollagePhotoItem {
  id: string
  imageUrl: string
  alt: string
  caption?: string
}

function PalembangEditorialCollage({
  items,
  palette,
  previewInStudio,
  reducedMotion,
  editMode,
  scrollContainerRef,
}: {
  items: readonly CollagePhotoItem[]
  palette: PalembangPalette
  previewInStudio: boolean
  reducedMotion: boolean
  editMode: boolean
  scrollContainerRef?: RefObject<HTMLDivElement | null>
}) {
  const [lightboxIdx, setLightboxIdx] = useState<number | null>(null)
  const total = items.length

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

  const heroPhoto = items[0]
  const useFlushBento = total >= 4
  const tailStartIdx = useFlushBento ? 4 : 3
  const tailPhotos = items.slice(tailStartIdx)

  const tailRows: (
    | { kind: 'single'; photo: CollagePhotoItem; realIdx: number }
    | {
        kind: 'pair'
        left: { photo: CollagePhotoItem; realIdx: number }
        right: { photo: CollagePhotoItem; realIdx: number }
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

  const renderFlushTile = (
    photo: CollagePhotoItem,
    realIdx: number,
    containerClass: string,
  ) => (
    <button
      type="button"
      onClick={() => {
        if (!editMode) setLightboxIdx(realIdx)
      }}
      aria-label={photo.caption ? `Perbesar foto: ${photo.caption}` : `Perbesar foto ${realIdx + 1}`}
      className={`inv-collage-card inv-press group relative block w-full overflow-hidden rounded-none bg-[#E6DAC2] text-left ${containerClass}`}
    >
      <img
        src={photo.imageUrl}
        alt={photo.alt}
        loading="lazy"
        decoding="async"
        className="inv-collage-img h-full w-full object-cover object-[50%_26%]"
      />
    </button>
  )

  return (
    <div className="relative px-4">
      <div className="space-y-[7px]">
        {/* Baris 1: Foto Hero Penuh 16:10 */}
        {heroPhoto && (
          <CeremonialReveal
            tier="detail"
            instant={editMode}
            reducedMotion={reducedMotion}
            scrollContainerRef={scrollContainerRef}
          >
            {renderFlushTile(heroPhoto, 0, 'aspect-[16/10]')}
          </CeremonialReveal>
        )}

        {/* Baris 2 (2 foto total): Penuh 16:10 */}
        {total === 2 && items[1] && (
          <CeremonialReveal
            tier="detail"
            delayMs={SECTION_BEAT_MS.step}
            instant={editMode}
            reducedMotion={reducedMotion}
            scrollContainerRef={scrollContainerRef}
          >
            {renderFlushTile(items[1], 1, 'aspect-[16/10]')}
          </CeremonialReveal>
        )}

        {/* Baris 2 (3 foto total): Split Lebar Asimetris 58/42 dengan Tinggi Identik 100% Rata */}
        {total === 3 && items[1] && items[2] && (
          <CeremonialReveal
            tier="detail"
            delayMs={SECTION_BEAT_MS.step}
            instant={editMode}
            reducedMotion={reducedMotion}
            scrollContainerRef={scrollContainerRef}
          >
            <div
              className={`grid grid-cols-[minmax(0,58fr)_minmax(0,42fr)] gap-[7px] ${
                previewInStudio ? 'h-[230px]' : 'h-[268px]'
              }`}
            >
              {renderFlushTile(items[1], 1, 'h-full')}
              {renderFlushTile(items[2], 2, 'h-full')}
            </div>
          </CeremonialReveal>
        )}

        {/* Baris 2 (4+ foto): Bento 2-Baris Rata Presisi (Kiri row-span-2 + 2 Kotak Kanan Sama Tinggi) */}
        {useFlushBento && items[1] && items[2] && items[3] && (
          <CeremonialReveal
            tier="detail"
            delayMs={SECTION_BEAT_MS.step}
            instant={editMode}
            reducedMotion={reducedMotion}
            scrollContainerRef={scrollContainerRef}
          >
            <div
              className={`grid grid-cols-[minmax(0,56fr)_minmax(0,44fr)] grid-rows-2 gap-[7px] ${
                previewInStudio ? 'h-[276px]' : 'h-[316px]'
              }`}
            >
              <div className="row-span-2 h-full min-h-0">
                {renderFlushTile(items[1], 1, 'h-full')}
              </div>
              <div className="h-full min-h-0">
                {renderFlushTile(items[2], 2, 'h-full')}
              </div>
              <div className="h-full min-h-0">
                {renderFlushTile(items[3], 3, 'h-full')}
              </div>
            </div>
          </CeremonialReveal>
        )}

        {/* Baris 3+ (5+ foto): Pasangan 2-Kolom Sama Tinggi atau Penutup 16:10 Rata */}
        {tailRows.map((row) =>
          row.kind === 'single' ? (
            <CeremonialReveal
              key={row.photo.id}
              tier="detail"
              delayMs={SECTION_BEAT_MS.step}
              instant={editMode}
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
              instant={editMode}
              reducedMotion={reducedMotion}
              scrollContainerRef={scrollContainerRef}
            >
              <div
                className={`grid grid-cols-2 gap-[7px] ${
                  previewInStudio ? 'h-[192px]' : 'h-[222px]'
                }`}
              >
                {renderFlushTile(row.left.photo, row.left.realIdx, 'h-full')}
                {renderFlushTile(row.right.photo, row.right.realIdx, 'h-full')}
              </div>
            </CeremonialReveal>
          ),
        )}
      </div>

      {/* Petunjuk Interaktif Ringan */}
      {!editMode && (
        <p
          className="mt-5 text-center text-[10px] font-semibold uppercase tracking-[0.22em]"
          style={{ color: palette.mutedOnLight, opacity: 0.78 }}
        >
          Ketuk foto untuk melihat layar penuh
        </p>
      )}

      {/* Lightbox Layar Penuh */}
      <AnimatePresence>
        {lightboxIdx !== null && items[lightboxIdx] && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.24, ease: CEREMONIAL_EASE }}
            role="dialog"
            aria-modal="true"
            aria-label="Pratinjau foto galeri"
            className="fixed inset-0 z-[90] flex flex-col items-center justify-center bg-[#180709]/95 p-4"
            onClick={() => setLightboxIdx(null)}
          >
            <div className="absolute inset-x-4 top-4 flex items-center justify-between">
              <span
                className="font-mono text-[11px] font-bold tracking-[0.2em]"
                style={{ color: palette.darkGold }}
              >
                {String(lightboxIdx + 1).padStart(2, '0')} / {String(total).padStart(2, '0')}
              </span>
              <button
                type="button"
                onClick={() => setLightboxIdx(null)}
                aria-label="Tutup foto"
                className="inv-press flex h-10 w-10 items-center justify-center rounded-full border border-white/20 bg-white/10 text-white"
              >
                <X size={20} aria-hidden />
              </button>
            </div>

            {total > 1 && (
              <>
                <button
                  type="button"
                  aria-label="Foto sebelumnya"
                  onClick={(e) => {
                    e.stopPropagation()
                    setLightboxIdx((lightboxIdx - 1 + total) % total)
                  }}
                  className="inv-press absolute left-3 top-1/2 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full border border-white/20 bg-white/10 text-white"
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
                  className="inv-press absolute right-3 top-1/2 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full border border-white/20 bg-white/10 text-white"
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
              transition={{ duration: 0.28, ease: CEREMONIAL_EASE }}
              src={items[lightboxIdx].imageUrl}
              alt={items[lightboxIdx].alt}
              className="max-h-[78dvh] max-w-full rounded-xl border border-[#E5C682]/35 object-contain"
              onClick={(e) => e.stopPropagation()}
            />
            {items[lightboxIdx].caption && (
              <p className="mt-3.5 max-w-md text-center text-xs leading-relaxed tracking-wide text-[#FAF3E6]/90">
                {items[lightboxIdx].caption}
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
  eventSlug = null,
  albumHref,
  showAlbumStub,
  showQrPass = true,
  showTableBadge = true,
  palette,
  editMode,
  reducedMotion,
  scrollContainerRef,
  onSelectAlbumInStudio,
  onSubmitRsvp,
}: {
  config: InvitationStudioConfig
  guest: InvitationTemplateProps['guest']
  eventName: string
  eventSlug?: string | null
  albumHref: string | null
  showAlbumStub: boolean
  showQrPass?: boolean
  showTableBadge?: boolean
  palette: PalembangPalette
  editMode: boolean
  reducedMotion: boolean
  scrollContainerRef?: RefObject<HTMLDivElement | null>
  onSelectAlbumInStudio?: () => void
  onSubmitRsvp?: InvitationTemplateProps['onSubmitRsvp']
}) {
  const qrCardRef = useRef<HTMLDivElement>(null)
  const qrCanvasRef = useRef<HTMLCanvasElement>(null)
  const nearViewport = useNearViewport(qrCardRef, {
    rootRef: scrollContainerRef,
    rootMargin: '260px 0px',
    skip: editMode,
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
    void import('../../../lib/qrPassCard').then(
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
    void import('../../../lib/qrPassCard').then(({ downloadQrPassCard }) => {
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
        templateId: 'palembang-papercut',
        accentColor: palette.borderGold,
      })
      setDownloaded(true)
      if (timerRef.current !== null) window.clearTimeout(timerRef.current)
      timerRef.current = window.setTimeout(() => setDownloaded(false), 3000)
    })
  }

  return (
    <div
      ref={qrCardRef}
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
        width={720}
        height={1280}
        loading="lazy"
        decoding="async"
        className="pointer-events-none absolute inset-0 h-full w-full object-cover opacity-95"
      />
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            'radial-gradient(ellipse 88% 72% at 50% 44%, rgb(74 22 25 / 0.24) 0%, rgb(44 12 15 / 0.68) 100%)',
        }}
      />

      {/* Bingkai Garis Tipis Emas Bagian Dalam */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-2.5 rounded-[14px] border"
        style={{ borderColor: 'rgb(229 198 130 / 0.36)' }}
      />

      {/* Aksen Flora Sudut Bawah (di z-0 agar tidak menabrak tombol/teks) */}
      <img
        src={ASSETS.cornerFloraL}
        alt=""
        aria-hidden
        width={384}
        height={384}
        loading="lazy"
        decoding="async"
        className="pointer-events-none absolute -bottom-3 -left-3 z-0 w-[104px] object-contain opacity-30"
      />
      <img
        src={ASSETS.cornerFloraR}
        alt=""
        aria-hidden
        width={384}
        height={384}
        loading="lazy"
        decoding="async"
        className="pointer-events-none absolute -bottom-3 -right-3 z-0 w-[104px] object-contain opacity-30"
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
          {showQrPass ? <QrCode size={13} aria-hidden /> : <Check size={13} aria-hidden />}
          <span>{showQrPass ? 'VIP Palembang QR Pass' : 'Konfirmasi Kehadiran · RSVP'}</span>
        </span>
        {showQrPass && (
          <span className="font-mono tracking-[0.14em] opacity-90">{guest.inviteToken}</span>
        )}
      </div>

      {/* Bagian Utama QR Pass */}
      <div className="relative z-10 px-6 pb-6 pt-6 text-center">
        <PalembangCrestDivider
          widthClass="w-[186px]"
          className="mb-3"
          instant={editMode}
          reducedMotion={reducedMotion}
          scrollContainerRef={scrollContainerRef}
        />

        <p
          className="text-[10px] font-bold uppercase tracking-[0.22em]"
          style={{ color: palette.darkGold }}
        >
          Tamu Kehormatan
        </p>
        <h3
          className="inv-display mt-1 text-2xl font-semibold leading-snug"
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
          {showTableBadge && tableBadge && (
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

        {/* Konfirmasi Kehadiran ringkas menyatu di dalam kartu Songket VIP */}
        <QrRsvpStrip
          guest={guest}
          variant="palembang"
          accentColor={palette.darkGold}
          editMode={editMode}
          onSubmitRsvp={onSubmitRsvp}
        />

        {showQrPass && (
          <>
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

            {isDeclined && !expandDeclinedQr ? (
              <button
                type="button"
                onClick={() => setExpandDeclinedQr(true)}
                className="inv-press inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-full border px-4 text-[11px] font-bold uppercase tracking-[0.14em]"
                style={{
                  borderColor: 'rgb(229 198 130 / 0.44)',
                  backgroundColor: 'rgb(44 12 15 / 0.56)',
                  color: palette.darkGold,
                }}
              >
                <span>Tampilkan Kode QR</span>
                <ChevronDown size={13} aria-hidden />
              </button>
            ) : (
              <>
                {/* Inset QR anti-silau (#EAEAEA + bingkai marun gelap, quiet zone >= 4 modul, EC M) */}
                <div
                  className="mx-auto inline-block rounded-2xl border-2 p-2.5 shadow-soft"
                  style={{ backgroundColor: '#360F12', borderColor: palette.darkGold }}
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
                  className="inv-palembang-btn-primary mt-5 inline-flex min-h-[46px] w-full items-center justify-center gap-2 rounded-full px-5 text-[11px] font-semibold uppercase tracking-[0.16em] shadow-soft"
                >
                  {downloaded ? <Check size={15} aria-hidden /> : <Download size={15} aria-hidden />}
                  <span>{downloaded ? 'Kartu QR Tersimpan (PNG)' : 'Unduh / Simpan QR'}</span>
                </button>
              </>
            )}
          </>
        )}

        {/* Potongan Bawah Terpadu: Album Acara */}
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
                  className="inv-palembang-btn-secondary mt-4 inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-full px-5 text-[11px] font-semibold uppercase tracking-[0.16em]"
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

/* --------------------- Rangkaian Acara Editorial (Tanpa Garis Kaku) --------------------- */

function PalembangEditorialScheduleRow({
  item,
  label,
  palette,
  editMode,
  showExternalButton = true,
}: {
  item: InvitationStudioConfig['schedules']['akad']
  label: string
  palette: PalembangPalette
  editMode: boolean
  showExternalButton?: boolean
}) {
  const safeMaps = sanitizeExternalHttpUrl(item.mapsUrl)
  return (
    <article className="relative py-4 text-center">
      <p
        className="text-[10px] font-bold uppercase tracking-[0.24em]"
        style={{ color: palette.lightAccentText }}
      >
        {label}
      </p>
      <h3
        className="inv-display mt-1.5 text-[1.8rem] font-semibold leading-tight"
        style={{ color: palette.maroonDeep }}
      >
        {item.title}
      </h3>

      <div className="my-3 flex items-center justify-center gap-2.5" aria-hidden>
        <span className="h-px w-9" style={{ backgroundColor: palette.borderGold, opacity: 0.55 }} />
        <span className="h-1.5 w-1.5 rotate-45" style={{ backgroundColor: palette.borderGold }} />
        <span className="h-px w-9" style={{ backgroundColor: palette.borderGold, opacity: 0.55 }} />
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
            className="mx-auto max-w-[276px] text-xs leading-[1.7]"
            style={{ color: palette.mutedOnLight }}
          >
            {item.address}
          </p>
        )}
      </div>

      {showExternalButton && safeMaps && (
        <a
          href={editMode ? undefined : safeMaps}
          target="_blank"
          rel="noopener noreferrer"
          onClick={(e) => {
            if (editMode) e.preventDefault()
          }}
          className="inv-palembang-btn-primary mt-5 inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-full px-6 text-[11px] font-semibold uppercase tracking-[0.16em] shadow-soft"
        >
          <MapPin size={13} aria-hidden />
          <span>Buka di Google Maps</span>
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
    eventSlug = null,
    albumHref,
    videoMode,
    eventEntitlements,
    wishes,
    wishesLoading,
    onSubmitWish,
    onSubmitRsvp,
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

  const immediatelyOpened = Boolean(forceOpened || editMode)
  const containedInStage = Boolean(previewInStudio || isDesktopStage)
  const reducedMotion = usePrefersReducedMotion()
  const [frozenCoverHeight, setFrozenCoverHeight] = useState<number | null>(null)
  const coverStageRef = useRef<HTMLDivElement>(null)

  const audio = useInvitationAudio(config.music.audioUrl, config.music.enabled, audioController)

  const palette = useMemo(
    () => resolvePalembangPalette(config.style.accentColor || '#C9A25B'),
    [config.style.accentColor],
  )
  const coverMood = useMemo(
    () => resolvePalembangCoverMood(config.style.coverScrim),
    [config.style.coverScrim],
  )

  const palembangCtaTheme = useMemo(
    () => ({
      primaryClassName: 'inv-palembang-btn-primary',
      primaryBg: palette.ctaPrimaryBg,
      primaryBorder: palette.ctaPrimaryBorder,
      primaryText: palette.ctaPrimaryText,
      secondaryClassName: 'inv-palembang-btn-secondary',
      secondaryBg: palette.ctaSecondaryBg,
      secondaryBorder: palette.ctaSecondaryBorder,
      secondaryText: palette.ctaSecondaryText,
    }),
    [palette],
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
      accentColor: palette.lightAccentText,
      accentTextOnSolid: palette.ctaPrimaryText,
      accentSoftBg: `color-mix(in srgb, ${palette.borderGold} 16%, ${palette.parchmentCard})`,
      cardRadius: '14px',
      ctaTheme: palembangCtaTheme,
    }),
    [palette, palembangCtaTheme],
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
      accentTextOnSolid: palette.ctaPrimaryText,
      accentSoftBg: 'rgb(223 192 121 / 0.14)',
      cardRadius: '16px',
      ctaTheme: palembangCtaTheme,
    }),
    [palette, palembangCtaTheme],
  )

  const orderedCouple = useMemo(() => getOrderedCouple(config.couple), [config.couple])
  const showCouplePhotos = config.couple.showPhotos !== false

  const fontClass = `inv-font-${config.style.fontPairing}`
  const heroPhotoUrl = sanitizeAssetUrl(config.cover.heroPhotoUrl) || SHOWCASE.hero
  const heroMedia = useMemo<{ mediaType: 'photo' | 'video'; videoUrl: string }>(
    () => ({
      mediaType: config.cover.heroMediaType === 'video' ? 'video' : 'photo',
      videoUrl: config.cover.heroVideoUrl,
    }),
    [config.cover.heroMediaType, config.cover.heroVideoUrl],
  )
  const guestLabel = fullName(guest)
  const couplePair: [string, string] | null = useMemo(() => {
    const parsed = splitCouplePair(config.cover.title)
    if (parsed) return parsed
    const n1 = resolveSpouseNickName(orderedCouple[0].person)
    const n2 = resolveSpouseNickName(orderedCouple[1].person)
    return n1 && n2 ? [n1, n2] : null
  }, [config.cover.title, orderedCouple])
  const coupleMonogram = useMemo(
    () => deriveCoupleMonogram(orderedCouple[0].person, orderedCouple[1].person, couplePair),
    [orderedCouple, couplePair],
  )
  const isLongCoverTitle = config.cover.title.trim().length > 15

  const canDigitalGift = eventEntitlements ? eventEntitlements.digital_gift : true
  const canAlbum = eventEntitlements ? eventEntitlements.album : true
  const canGuestbook = eventEntitlements ? eventEntitlements.guestbook : true
  const canSeating = eventEntitlements
    ? eventEntitlements.guestbook && eventEntitlements.seating
    : true

  const visibleSections = useMemo(
    () =>
      config.sections.filter((s) => {
        if (!s.visible) return false
        if (s.id === 'gift' && !canDigitalGift) return false
        if (s.id === 'album' && !canAlbum) return false
        return true
      }),
    [config.sections, canDigitalGift, canAlbum],
  )
  const visibleIds = useMemo(() => visibleSections.map((s) => s.id), [visibleSections])
  const qrSectionVisible = visibleIds.includes('qr')
  const albumSectionVisible = canAlbum && visibleIds.includes('album')
  const mergeAlbumIntoQr = qrSectionVisible && albumSectionVisible

  const storyDeckItems: StoryDeckItem[] = useMemo(
    () =>
      config.story.items.map((item, idx) => ({
        id: item.id,
        imageUrl:
          sanitizeAssetUrl(item.photoUrl) ||
          SHOWCASE.storyPhotos[idx % SHOWCASE.storyPhotos.length],
        alt: item.title || `Kisah cinta ${idx + 1}`,
        year: item.year?.trim() || undefined,
        chapterLabel: STORY_CHAPTER_LABELS[idx] ?? `BABAK ${idx + 1}`,
        title: item.title || undefined,
        description: item.narrative || undefined,
      })),
    [config.story.items],
  )

  const galleryCollageItems: CollagePhotoItem[] = useMemo(() => {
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
          caption: p.caption || undefined,
        }
      })
      .filter((item): item is NonNullable<typeof item> => item !== null)
  }, [config.gallery.photos])

  const coverPredecodeUrls = useMemo(
    () => [heroPhotoUrl, ...PALEMBANG_ABOVE_FOLD_ASSETS],
    [heroPhotoUrl],
  )
  const coverReady = usePredecodedReady(coverPredecodeUrls, {
    skip: immediatelyOpened || previewInStudio || reducedMotion,
  })
  const curtain = useCurtainController({
    immediatelyOpened,
    reducedMotion,
    predecodeUrls: coverPredecodeUrls,
    onUnlockAudio:
      config.music.enabled && config.music.autoplayOnOpen ? audio.unlockAndPlay : undefined,
    onOpenedChange,
  })
  const curtainDurMs = reducedMotion ? REDUCED_MOTION_MS : CURTAIN_OPEN_MS

  const handleOpenStage = () => {
    if (editMode) return
    curtain.openCover(() => {
      if (containedInStage) {
        const h = coverStageRef.current?.getBoundingClientRect().height
        if (h && h > 0) setFrozenCoverHeight(Math.round(h))
      }
    })
  }

  const formatIg = (raw: string) =>
    raw
      .replace(/^@/, '')
      .replace(/^https?:\/\/(www\.)?instagram\.com\//i, '')
      .replace(/\/$/, '')

  /* -------------------- RENDER PER SEKSI EDITORIAL & ROYAL -------------------- */

  const renderSectionContent = (id: InvitationSectionId) => {
    switch (id) {
      /* ---------------- QUOTE: Borderless Editorial Verse + Crest #1 Below Transition ---------------- */
      case 'quote':
        return (
          <section className="relative overflow-x-clip px-9 pb-10 pt-5 text-center">
            <PalembangSideVines
              instant={editMode}
              reducedMotion={reducedMotion}
              delayMs={SECTION_BEAT_MS.ornament}
              scrollContainerRef={scrollContainerRef}
              widthClass="w-[62px]"
              topClass="top-4"
              opacityClass="opacity-75"
              zClass="z-0"
            />
            <div className="relative z-10">
              <CeremonialReveal
                tier="heading"
                delayMs={SECTION_BEAT_MS.heading}
                instant={editMode}
                reducedMotion={reducedMotion}
                scrollContainerRef={scrollContainerRef}
              >
                <blockquote
                  className="inv-heading text-[20px] font-semibold italic leading-[1.64]"
                  style={{ color: palette.maroonDeep }}
                >
                  “{config.quote.text}”
                </blockquote>
              </CeremonialReveal>
              {config.quote.source && (
                <CeremonialReveal
                  tier="detail"
                  delayMs={SECTION_BEAT_MS.content}
                  instant={editMode}
                  reducedMotion={reducedMotion}
                  scrollContainerRef={scrollContainerRef}
                  className="mt-4"
                >
                  <div className="inline-flex items-center gap-3">
                    <span
                      aria-hidden
                      className="h-px w-8"
                      style={{ backgroundColor: palette.borderGold, opacity: 0.72 }}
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
                      style={{ backgroundColor: palette.borderGold, opacity: 0.72 }}
                    />
                  </div>
                </CeremonialReveal>
              )}
              <PalembangCrestDivider
                widthClass="w-[204px]"
                className="mt-7"
                instant={editMode}
                reducedMotion={reducedMotion}
                delayMs={SECTION_BEAT_MS.secondary}
                scrollContainerRef={scrollContainerRef}
              />
            </div>
          </section>
        )

      /* ---------------- COUPLE: Compact Diagonal Asymmetric Diptych + Wax Seal Seam ---------------- */
      case 'couple': {
        const [firstSpouse, secondSpouse] = orderedCouple
        const firstPhoto =
          sanitizeAssetUrl(firstSpouse.person.photoUrl) ||
          (firstSpouse.role === 'bride' ? SHOWCASE.bride : SHOWCASE.groom)
        const secondPhoto =
          sanitizeAssetUrl(secondSpouse.person.photoUrl) ||
          (secondSpouse.role === 'bride' ? SHOWCASE.bride : SHOWCASE.groom)
        const firstFullName = resolveSpouseFullName(firstSpouse.person)
        const secondFullName = resolveSpouseFullName(secondSpouse.person)
        const firstRole = inferSpouseRoleLabel(
          firstSpouse.person.parentNote,
          firstSpouse.defaultRoleLabel,
        )
        const secondRole = inferSpouseRoleLabel(
          secondSpouse.person.parentNote,
          secondSpouse.defaultRoleLabel,
        )

        const firstIgUrl = firstSpouse.person.instagram
          ? sanitizeExternalHttpUrl(
              firstSpouse.person.instagram.startsWith('http')
                ? firstSpouse.person.instagram
                : `https://instagram.com/${formatIg(firstSpouse.person.instagram)}`,
            )
          : null
        const secondIgUrl = secondSpouse.person.instagram
          ? sanitizeExternalHttpUrl(
              secondSpouse.person.instagram.startsWith('http')
                ? secondSpouse.person.instagram
                : `https://instagram.com/${formatIg(secondSpouse.person.instagram)}`,
            )
          : null

        return (
          <section className="overflow-x-clip px-5 py-12">
            <div className="mb-9 px-2 text-center">
              <CeremonialReveal
                tier="detail"
                delayMs={SECTION_BEAT_MS.ornament}
                instant={editMode}
                reducedMotion={reducedMotion}
                scrollContainerRef={scrollContainerRef}
              >
                <p
                  className="text-[10px] font-bold uppercase tracking-[0.24em]"
                  style={{ color: palette.lightAccentText }}
                >
                  Assalamu’alaikum Warahmatullahi Wabarakatuh
                </p>
              </CeremonialReveal>
              <CeremonialReveal
                tier="heading"
                delayMs={SECTION_BEAT_MS.heading}
                instant={editMode}
                reducedMotion={reducedMotion}
                scrollContainerRef={scrollContainerRef}
              >
                <h2
                  className="inv-display mt-2 text-[2rem] font-semibold leading-tight"
                  style={{ color: palette.maroonDeep }}
                >
                  Mempelai Berbahagia
                </h2>
              </CeremonialReveal>
              <CeremonialReveal
                tier="detail"
                delayMs={SECTION_BEAT_MS.content}
                instant={editMode}
                reducedMotion={reducedMotion}
                scrollContainerRef={scrollContainerRef}
              >
                <p
                  className="mx-auto mt-3 max-w-[306px] text-xs leading-[1.75]"
                  style={{ color: palette.mutedOnLight }}
                >
                  {config.couple.introNote}
                </p>
              </CeremonialReveal>
            </div>

            {showCouplePhotos ? (
              /* Diptik Diagonal Ringkas 2-Baris Asimetris (56% / 44% lalu 44% / 56%) */
              <div className="relative mx-auto max-w-[376px] pt-1">
                {/* BARIS ATAS: Kiri (56%) Potret Lengkung Mempelai 1 · Kanan (44%) Bio Editorial */}
                <div className="relative z-10 grid grid-cols-[minmax(0,56fr)_minmax(0,44fr)] items-center gap-3">
                  {/* Potret 1 + Flora Sudut Luar Kiri ketat di z-0 */}
                  <div className="relative">
                    <CeremonialReveal
                      tier="ornament"
                      instant={editMode}
                      reducedMotion={reducedMotion}
                      x={-16}
                      y={10}
                      rotate={-3}
                      scale={1.03}
                      delayMs={SECTION_BEAT_MS.heading}
                      scrollContainerRef={scrollContainerRef}
                      className="pointer-events-none absolute -bottom-4 -left-6 z-0 w-[86px]"
                    >
                      <img
                        src={ASSETS.cornerFloraL}
                        alt=""
                        aria-hidden
                        width={384}
                        height={384}
                        loading="lazy"
                        decoding="async"
                        className={`w-full object-contain opacity-85 ${
                          reducedMotion ? '' : 'inv-palembang-flora-l'
                        }`}
                      />
                    </CeremonialReveal>

                    <CeremonialReveal
                      tier="ornament"
                      instant={editMode}
                      reducedMotion={reducedMotion}
                      y={16}
                      scale={1.03}
                      delayMs={SECTION_BEAT_MS.ornament}
                      scrollContainerRef={scrollContainerRef}
                      className="relative z-10"
                    >
                      <div
                        aria-hidden
                        className="pointer-events-none absolute inset-0 translate-x-1.5 -translate-y-1.5 rounded-b-[18px] rounded-t-[999px] border"
                        style={{
                          borderColor: `color-mix(in srgb, ${palette.borderGold} 65%, transparent)`,
                        }}
                      />
                      <div
                        className="relative aspect-[3/4] w-full overflow-hidden rounded-b-[18px] rounded-t-[999px] border-[3px] border-[#FAF5EA] shadow-[0_16px_32px_-14px_rgb(56_18_21/0.38)]"
                        style={{ backgroundColor: palette.parchmentElevated }}
                      >
                        <div className="inv-palembang-portrait-feather h-full w-full">
                          <img
                            src={firstPhoto}
                            alt={firstFullName}
                            loading="lazy"
                            decoding="async"
                            className="h-full w-full object-cover object-top"
                          />
                        </div>
                      </div>
                    </CeremonialReveal>
                  </div>

                  {/* Bio Mempelai 1 */}
                  <CeremonialReveal
                    tier="detail"
                    instant={editMode}
                    reducedMotion={reducedMotion}
                    delayMs={SECTION_BEAT_MS.heading}
                    scrollContainerRef={scrollContainerRef}
                    className="relative z-10 pb-5 pl-0.5 text-left"
                  >
                    <p
                      className="text-[9px] font-bold uppercase tracking-[0.22em]"
                      style={{ color: palette.lightAccentText }}
                    >
                      {firstRole}
                    </p>
                    <h3
                      className="inv-display mt-1.5 text-[1.28rem] font-semibold leading-[1.18] [overflow-wrap:anywhere]"
                      style={{ color: palette.maroonDeep }}
                    >
                      {firstFullName}
                    </h3>
                    <span
                      aria-hidden
                      className="my-2 block h-px w-8"
                      style={{ backgroundColor: palette.borderGold, opacity: 0.7 }}
                    />
                    {firstSpouse.person.parentNote && (
                      <p
                        className="text-[11px] leading-[1.62]"
                        style={{ color: palette.mutedOnLight }}
                      >
                        {firstSpouse.person.parentNote}
                      </p>
                    )}
                    {firstIgUrl && (
                      <a
                        href={editMode ? undefined : firstIgUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={(e) => editMode && e.preventDefault()}
                        className="inv-press mt-2 inline-flex max-w-full items-center gap-1 text-[10.5px] font-bold underline-offset-4 hover:underline"
                        style={{ color: palette.maroonDeep }}
                      >
                        <AtSign
                          size={10}
                          className="shrink-0"
                          style={{ color: palette.lightAccentText }}
                          aria-hidden
                        />
                        <span className="truncate">{formatIg(firstSpouse.person.instagram)}</span>
                      </a>
                    )}
                  </CeremonialReveal>
                </div>

                {/* BARIS BAWAH: Kiri (44%) Bio Mempelai 2 Rata Kanan · Kanan (56%) Potret Lengkung Mempelai 2 */}
                <div className="relative z-20 -mt-5 grid grid-cols-[minmax(0,44fr)_minmax(0,56fr)] items-center gap-3">
                  {/* Ampersand Emas Pahatan Berukuran Besar mengambang anggun di pertemuan diagonal kedua potret */}
                  <div
                    aria-hidden
                    className="pointer-events-none absolute -top-[28px] left-1/2 z-30 -translate-x-1/2 select-none"
                  >
                    <CeremonialReveal
                      tier="ornament"
                      y={10}
                      scale={1.04}
                      delayMs={SECTION_BEAT_MS.heading}
                      instant={editMode}
                      reducedMotion={reducedMotion}
                      scrollContainerRef={scrollContainerRef}
                    >
                      <span
                        className="inv-serif-italic block text-[64px] font-semibold leading-none"
                        style={{
                          color: palette.borderGold,
                          textShadow: '0 6px 14px rgb(56 18 21 / 0.34)',
                        }}
                      >
                        &amp;
                      </span>
                    </CeremonialReveal>
                  </div>

                  {/* Bio Mempelai 2 */}
                  <CeremonialReveal
                    tier="detail"
                    instant={editMode}
                    reducedMotion={reducedMotion}
                    delayMs={SECTION_BEAT_MS.content}
                    scrollContainerRef={scrollContainerRef}
                    className="relative z-10 pr-0.5 pt-5 text-right"
                  >
                    <p
                      className="text-[9px] font-bold uppercase tracking-[0.22em]"
                      style={{ color: palette.lightAccentText }}
                    >
                      {secondRole}
                    </p>
                    <h3
                      className="inv-display mt-1.5 text-[1.28rem] font-semibold leading-[1.18] [overflow-wrap:anywhere]"
                      style={{ color: palette.maroonDeep }}
                    >
                      {secondFullName}
                    </h3>
                    <span
                      aria-hidden
                      className="my-2 ml-auto block h-px w-8"
                      style={{ backgroundColor: palette.borderGold, opacity: 0.7 }}
                    />
                    {secondSpouse.person.parentNote && (
                      <p
                        className="text-[11px] leading-[1.62]"
                        style={{ color: palette.mutedOnLight }}
                      >
                        {secondSpouse.person.parentNote}
                      </p>
                    )}
                    {secondIgUrl && (
                      <a
                        href={editMode ? undefined : secondIgUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={(e) => editMode && e.preventDefault()}
                        className="inv-press mt-2 inline-flex max-w-full items-center justify-end gap-1 text-[10.5px] font-bold underline-offset-4 hover:underline"
                        style={{ color: palette.maroonDeep }}
                      >
                        <AtSign
                          size={10}
                          className="shrink-0"
                          style={{ color: palette.lightAccentText }}
                          aria-hidden
                        />
                        <span className="truncate">{formatIg(secondSpouse.person.instagram)}</span>
                      </a>
                    )}
                  </CeremonialReveal>

                  {/* Potret 2 + Flora Sudut Luar Kanan ketat di z-0 */}
                  <div className="relative">
                    <CeremonialReveal
                      tier="ornament"
                      instant={editMode}
                      reducedMotion={reducedMotion}
                      x={16}
                      y={10}
                      rotate={3}
                      scale={1.03}
                      delayMs={SECTION_BEAT_MS.content}
                      scrollContainerRef={scrollContainerRef}
                      className="pointer-events-none absolute -bottom-4 -right-6 z-0 w-[86px]"
                    >
                      <img
                        src={ASSETS.cornerFloraR}
                        alt=""
                        aria-hidden
                        width={384}
                        height={384}
                        loading="lazy"
                        decoding="async"
                        className={`w-full object-contain opacity-85 ${
                          reducedMotion ? '' : 'inv-palembang-flora-r'
                        }`}
                      />
                    </CeremonialReveal>

                    <CeremonialReveal
                      tier="ornament"
                      instant={editMode}
                      reducedMotion={reducedMotion}
                      y={16}
                      scale={1.03}
                      delayMs={SECTION_BEAT_MS.heading}
                      scrollContainerRef={scrollContainerRef}
                      className="relative z-10"
                    >
                      <div
                        aria-hidden
                        className="pointer-events-none absolute inset-0 -translate-x-1.5 -translate-y-1.5 rounded-b-[18px] rounded-t-[999px] border"
                        style={{
                          borderColor: `color-mix(in srgb, ${palette.borderGold} 58%, transparent)`,
                        }}
                      />
                      <div
                        className="relative aspect-[3/4] w-full overflow-hidden rounded-b-[18px] rounded-t-[999px] border-[3.5px] border-[#F2EBD9] shadow-[0_20px_36px_-14px_rgb(56_18_21/0.42)] ring-1"
                        style={{
                          backgroundColor: palette.parchmentElevated,
                          ['--tw-ring-color' as string]: `color-mix(in srgb, ${palette.borderGold} 72%, transparent)`,
                        }}
                      >
                        <div className="inv-palembang-portrait-feather h-full w-full">
                          <img
                            src={secondPhoto}
                            alt={secondFullName}
                            loading="lazy"
                            decoding="async"
                            className="h-full w-full object-cover object-top"
                          />
                        </div>
                      </div>
                    </CeremonialReveal>
                  </div>
                </div>
              </div>
            ) : (
              /* Mode Tanpa Foto Profil: Tipografi Monograf Palembang yang Tenang & Anggun */
              <div className="relative mx-auto max-w-[330px] space-y-5 text-center">
                {[
                  {
                    spouse: firstSpouse,
                    fullName: firstFullName,
                    role: firstRole,
                    igUrl: firstIgUrl,
                    delayMs: SECTION_BEAT_MS.ornament,
                  },
                  {
                    spouse: secondSpouse,
                    fullName: secondFullName,
                    role: secondRole,
                    igUrl: secondIgUrl,
                    delayMs: SECTION_BEAT_MS.heading,
                  },
                ].map((entry, idx) => (
                  <div key={entry.spouse.role}>
                    {idx === 1 && (
                      <div className="my-5 flex items-center justify-center gap-4" aria-hidden>
                        <span
                          className="h-px w-12"
                          style={{ backgroundColor: palette.borderGold, opacity: 0.55 }}
                        />
                        <span
                          className="inv-serif-italic text-5xl font-semibold leading-none"
                          style={{ color: palette.borderGold }}
                        >
                          &amp;
                        </span>
                        <span
                          className="h-px w-12"
                          style={{ backgroundColor: palette.borderGold, opacity: 0.55 }}
                        />
                      </div>
                    )}
                    <CeremonialReveal
                      tier="detail"
                      instant={editMode}
                      reducedMotion={reducedMotion}
                      delayMs={entry.delayMs}
                      scrollContainerRef={scrollContainerRef}
                    >
                      <div
                        className="rounded-2xl border px-5 py-6"
                        style={{
                          borderColor: `color-mix(in srgb, ${palette.borderGold} 55%, transparent)`,
                          backgroundColor: palette.parchmentCard,
                        }}
                      >
                        <p
                          className="text-[9.5px] font-bold uppercase tracking-[0.24em]"
                          style={{ color: palette.lightAccentText }}
                        >
                          {entry.role}
                        </p>
                        <h3
                          className="inv-display mt-2 text-2xl font-semibold leading-snug [overflow-wrap:anywhere]"
                          style={{ color: palette.maroonDeep }}
                        >
                          {entry.fullName}
                        </h3>
                        <span
                          aria-hidden
                          className="mx-auto my-2.5 block h-px w-10"
                          style={{ backgroundColor: palette.borderGold, opacity: 0.7 }}
                        />
                        {entry.spouse.person.parentNote && (
                          <p
                            className="text-xs leading-[1.68]"
                            style={{ color: palette.mutedOnLight }}
                          >
                            {entry.spouse.person.parentNote}
                          </p>
                        )}
                        {entry.igUrl && (
                          <a
                            href={editMode ? undefined : entry.igUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            onClick={(e) => editMode && e.preventDefault()}
                            className="inv-press mt-2.5 inline-flex items-center gap-1 text-[11px] font-bold underline-offset-4 hover:underline"
                            style={{ color: palette.maroonDeep }}
                          >
                            <AtSign
                              size={10}
                              className="shrink-0"
                              style={{ color: palette.lightAccentText }}
                              aria-hidden
                            />
                            <span>{formatIg(entry.spouse.person.instagram)}</span>
                          </a>
                        )}
                      </div>
                    </CeremonialReveal>
                  </div>
                ))}
              </div>
            )}
          </section>
        )
      }

      /* ---------------- COUNTDOWN: Deep Maroon Songket Royal Band ---------------- */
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
              width={720}
              height={1280}
              loading="lazy"
              decoding="async"
              className="pointer-events-none absolute inset-0 h-full w-full object-cover"
            />
            <div
              aria-hidden
              className="pointer-events-none absolute inset-0"
              style={{
                background:
                  'radial-gradient(ellipse 90% 75% at 50% 50%, rgb(84 27 30 / 0.24) 0%, rgb(40 11 14 / 0.74) 100%)',
              }}
            />

            <div className="relative z-10 px-6 py-12 text-center">
              <CeremonialReveal
                tier="detail"
                delayMs={SECTION_BEAT_MS.ornament}
                instant={editMode}
                reducedMotion={reducedMotion}
                scrollContainerRef={scrollContainerRef}
              >
                <p
                  className="text-[10px] font-bold uppercase tracking-[0.26em]"
                  style={{ color: palette.darkGold }}
                >
                  Menghitung Hari
                </p>
              </CeremonialReveal>
              <CeremonialReveal
                tier="heading"
                delayMs={SECTION_BEAT_MS.heading}
                instant={editMode}
                reducedMotion={reducedMotion}
                scrollContainerRef={scrollContainerRef}
              >
                <h2
                  className="inv-display mt-1.5 text-[2rem] font-semibold"
                  style={{ color: palette.ivoryInk }}
                >
                  {config.countdown.heading}
                </h2>
                <span
                  aria-hidden
                  className="mx-auto mb-7 mt-3 block h-px w-12"
                  style={{ backgroundColor: palette.borderGold, opacity: 0.55 }}
                />
              </CeremonialReveal>
              <CeremonialReveal
                tier="detail"
                delayMs={SECTION_BEAT_MS.content}
                instant={editMode}
                reducedMotion={reducedMotion}
                scrollContainerRef={scrollContainerRef}
              >
                <CountdownBlock
                  config={config}
                  tokens={maroonTokens}
                  editMode={editMode}
                  variant="royal-obsidian"
                />
              </CeremonialReveal>
            </div>
          </section>
        )

      /* ---------------- SCHEDULES: Songket Pucuk Rebung Bands + Stylized Venue Map ---------------- */
      case 'schedules': {
        const hasAny = config.schedules.akad.enabled || config.schedules.resepsi.enabled
        if (!hasAny && !editMode) return null
        const showStylizedMap = config.schedules.showMap !== false
        const mapLocations = [
          ...(config.schedules.resepsi.enabled
            ? [
                {
                  id: 'resepsi',
                  label: config.schedules.resepsi.title || 'Resepsi',
                  mapsUrl: config.schedules.resepsi.mapsUrl,
                  venueName: config.schedules.resepsi.venueName,
                  address: config.schedules.resepsi.address,
                },
              ]
            : []),
          ...(config.schedules.akad.enabled
            ? [
                {
                  id: 'akad',
                  label: config.schedules.akad.title || 'Akad Nikah',
                  mapsUrl: config.schedules.akad.mapsUrl,
                  venueName: config.schedules.akad.venueName,
                  address: config.schedules.akad.address,
                },
              ]
            : []),
        ]

        return (
          <section className="relative overflow-x-clip py-6">
            {/* Pita Songket Pucuk Rebung Atas */}
            <PalembangSongketBandDivider
              instant={editMode}
              reducedMotion={reducedMotion}
              delayMs={SECTION_BEAT_MS.ornament}
              scrollContainerRef={scrollContainerRef}
            />

            <div className="relative px-8 py-9">
              {/* Sulur tipis di tepi luar kiri & kanan */}
              <PalembangSideVines
                instant={editMode}
                reducedMotion={reducedMotion}
                delayMs={SECTION_BEAT_MS.heading}
                scrollContainerRef={scrollContainerRef}
                widthClass="w-[62px]"
                topClass="top-12"
                opacityClass="opacity-75"
                zClass="z-0"
              />

              <div className="relative z-10">
                <CeremonialReveal
                  tier="heading"
                  delayMs={SECTION_BEAT_MS.heading}
                  instant={editMode}
                  reducedMotion={reducedMotion}
                  scrollContainerRef={scrollContainerRef}
                  className="mb-6 text-center"
                >
                  <p
                    className="text-[10px] font-bold uppercase tracking-[0.24em]"
                    style={{ color: palette.lightAccentText }}
                  >
                    Jadwal &amp; Lokasi
                  </p>
                  <h2
                    className="inv-display mt-1.5 text-[2rem] font-semibold"
                    style={{ color: palette.maroonDeep }}
                  >
                    Rangkaian Acara
                  </h2>
                  <span
                    aria-hidden
                    className="mx-auto mt-3 block h-px w-12 bg-[#C9A25B]/55"
                  />
                </CeremonialReveal>

                <div className="space-y-4">
                  {config.schedules.akad.enabled && (
                    <CeremonialReveal
                      tier="detail"
                      delayMs={SECTION_BEAT_MS.ornament}
                      instant={editMode}
                      reducedMotion={reducedMotion}
                      scrollContainerRef={scrollContainerRef}
                    >
                      <PalembangEditorialScheduleRow
                        item={config.schedules.akad}
                        label={config.schedules.resepsi.enabled ? 'Rangkaian Pertama' : 'Rangkaian Acara'}
                        palette={palette}
                        editMode={editMode}
                        showExternalButton={!showStylizedMap}
                      />
                    </CeremonialReveal>
                  )}

                  {config.schedules.akad.enabled && config.schedules.resepsi.enabled && (
                    <div className="flex items-center justify-center gap-3 py-1" aria-hidden>
                      <span
                        className="h-px w-12"
                        style={{ backgroundColor: palette.borderGold, opacity: 0.45 }}
                      />
                      <span
                        className="h-1.5 w-1.5 rotate-45"
                        style={{ backgroundColor: palette.borderGold, opacity: 0.85 }}
                      />
                      <span
                        className="h-px w-12"
                        style={{ backgroundColor: palette.borderGold, opacity: 0.45 }}
                      />
                    </div>
                  )}

                  {config.schedules.resepsi.enabled && (
                    <CeremonialReveal
                      tier="detail"
                      delayMs={SECTION_BEAT_MS.heading}
                      instant={editMode}
                      reducedMotion={reducedMotion}
                      scrollContainerRef={scrollContainerRef}
                    >
                      <PalembangEditorialScheduleRow
                        item={config.schedules.resepsi}
                        label={config.schedules.akad.enabled ? 'Rangkaian Utama' : 'Rangkaian Acara'}
                        palette={palette}
                        editMode={editMode}
                        showExternalButton={!showStylizedMap}
                      />
                    </CeremonialReveal>
                  )}
                </div>

                {/* Peta Lokasi Interaktif Bergaya Palembang bermahkota 20-arch-corner-crown.webp */}
                {showStylizedMap && mapLocations.length > 0 && (
                  <CeremonialReveal
                    tier="detail"
                    delayMs={SECTION_BEAT_MS.heading}
                    instant={editMode}
                    reducedMotion={reducedMotion}
                    scrollContainerRef={scrollContainerRef}
                    className="-mx-2 mt-6"
                  >
                    <StylizedVenueMap
                      locations={mapLocations}
                      variant="palembang"
                      tokens={parchmentTokens}
                      crownAssetUrl={ASSETS.archCornerCrown}
                      accentBorderColor={palette.borderGold}
                      ctaBgColor={palette.ctaPrimaryBg}
                      ctaBorderColor={palette.ctaPrimaryBorder}
                      ctaTextColor={palette.ctaPrimaryText}
                      editMode={editMode}
                      reducedMotion={reducedMotion}
                      scrollContainerRef={scrollContainerRef}
                    />
                  </CeremonialReveal>
                )}

                {config.schedules.dressCode && (
                  <CeremonialReveal
                    tier="detail"
                    delayMs={SECTION_BEAT_MS.heading}
                    instant={editMode}
                    reducedMotion={reducedMotion}
                    scrollContainerRef={scrollContainerRef}
                    className="mt-7 text-center"
                  >
                    <p
                      className="text-[10px] font-bold uppercase tracking-[0.22em]"
                      style={{ color: palette.lightAccentText }}
                    >
                      Busana / Dress Code
                    </p>
                    <p
                      className="inv-heading mt-1.5 text-lg font-semibold italic"
                      style={{ color: palette.maroonDeep }}
                    >
                      {config.schedules.dressCode}
                    </p>
                  </CeremonialReveal>
                )}
              </div>
            </div>

            {/* Pita Songket Pucuk Rebung Bawah */}
            <PalembangSongketBandDivider
              instant={editMode}
              reducedMotion={reducedMotion}
              scrollContainerRef={scrollContainerRef}
            />
          </section>
        )
      }

      /* ---------------- VIDEO: Deep Maroon Songket Cinema Stage ---------------- */
      case 'video':
        return (
          <section
            className="relative my-3 overflow-hidden border-y px-5 py-12"
            style={{
              backgroundColor: palette.maroonSurface,
              borderColor: palette.borderGold,
            }}
          >
            <img
              src={ASSETS.bgMaroonSongket}
              alt=""
              aria-hidden
              width={720}
              height={1280}
              loading="lazy"
              decoding="async"
              className="pointer-events-none absolute inset-0 h-full w-full object-cover"
            />
            <div
              aria-hidden
              className="pointer-events-none absolute inset-0"
              style={{
                background:
                  'linear-gradient(180deg, rgb(44 12 15 / 0.52) 0%, rgb(68 20 24 / 0.3) 50%, rgb(44 12 15 / 0.64) 100%)',
              }}
            />

            <div className="relative z-10">
              <div className="mb-5 text-center">
                <CeremonialReveal
                  tier="detail"
                  delayMs={SECTION_BEAT_MS.ornament}
                  instant={editMode}
                  reducedMotion={reducedMotion}
                  scrollContainerRef={scrollContainerRef}
                >
                  <p
                    className="text-[10px] font-bold uppercase tracking-[0.26em]"
                    style={{ color: palette.darkGold }}
                  >
                    Film Pernikahan
                  </p>
                </CeremonialReveal>
                <CeremonialReveal
                  tier="heading"
                  delayMs={SECTION_BEAT_MS.heading}
                  instant={editMode}
                  reducedMotion={reducedMotion}
                  scrollContainerRef={scrollContainerRef}
                >
                  <h2
                    className="inv-display mt-1.5 text-[2rem] font-semibold"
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
                </CeremonialReveal>
              </div>

              <CeremonialReveal
                tier="detail"
                delayMs={SECTION_BEAT_MS.content}
                instant={editMode}
                reducedMotion={reducedMotion}
                scrollContainerRef={scrollContainerRef}
              >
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
              </CeremonialReveal>
            </div>
          </section>
        )

      /* ---------------- STORY: Minimal 3D Perspective Coverflow Deck ---------------- */
      case 'story':
        if (storyDeckItems.length === 0 && !editMode) return null
        return (
          <section className="py-12">
            <div className="mb-6 px-6 text-center">
              <CeremonialReveal
                tier="detail"
                delayMs={SECTION_BEAT_MS.ornament}
                instant={editMode}
                reducedMotion={reducedMotion}
                scrollContainerRef={scrollContainerRef}
              >
                <p
                  className="text-[10px] font-bold uppercase tracking-[0.24em]"
                  style={{ color: palette.lightAccentText }}
                >
                  Perjalanan Cinta
                </p>
              </CeremonialReveal>
              <CeremonialReveal
                tier="heading"
                delayMs={SECTION_BEAT_MS.heading}
                instant={editMode}
                reducedMotion={reducedMotion}
                scrollContainerRef={scrollContainerRef}
              >
                <h2
                  className="inv-display mt-1.5 text-[2rem] font-semibold"
                  style={{ color: palette.maroonDeep }}
                >
                  {config.story.heading}
                </h2>
              </CeremonialReveal>
              <PalembangCrestDivider
                widthClass="w-[196px]"
                className="mt-2.5"
                instant={editMode}
                reducedMotion={reducedMotion}
                delayMs={SECTION_BEAT_MS.content}
                scrollContainerRef={scrollContainerRef}
              />
            </div>

            <CeremonialReveal
              tier="detail"
              delayMs={SECTION_BEAT_MS.content}
              instant={editMode}
              reducedMotion={reducedMotion}
              scrollContainerRef={scrollContainerRef}
            >
              <PalembangStoryCarousel
                items={storyDeckItems}
                palette={palette}
                reducedMotion={reducedMotion}
                editMode={editMode}
              />
            </CeremonialReveal>
          </section>
        )

      /* ---------------- GALLERY: Bespoke Editorial Art-Book Collage ---------------- */
      case 'gallery':
        return (
          <section className="py-12">
            <div className="mb-7 px-6 text-center">
              <CeremonialReveal
                tier="detail"
                delayMs={SECTION_BEAT_MS.ornament}
                instant={editMode}
                reducedMotion={reducedMotion}
                scrollContainerRef={scrollContainerRef}
              >
                <p
                  className="text-[10px] font-bold uppercase tracking-[0.24em]"
                  style={{ color: palette.lightAccentText }}
                >
                  Momen Abadi
                </p>
              </CeremonialReveal>
              <CeremonialReveal
                tier="heading"
                delayMs={SECTION_BEAT_MS.heading}
                instant={editMode}
                reducedMotion={reducedMotion}
                scrollContainerRef={scrollContainerRef}
              >
                <h2
                  className="inv-display mt-1.5 text-[2rem] font-semibold"
                  style={{ color: palette.maroonDeep }}
                >
                  {config.gallery.heading}
                </h2>
                <span
                  aria-hidden
                  className="mx-auto mt-3 block h-px w-12 bg-[#C9A25B]/55"
                />
                {config.gallery.subtitle && (
                  <p
                    className="mt-2.5 text-xs leading-relaxed"
                    style={{ color: palette.mutedOnLight }}
                  >
                    {config.gallery.subtitle}
                  </p>
                )}
              </CeremonialReveal>
            </div>

            <PalembangEditorialCollage
              items={galleryCollageItems}
              palette={palette}
              previewInStudio={previewInStudio}
              reducedMotion={reducedMotion}
              editMode={editMode}
              scrollContainerRef={scrollContainerRef}
            />
          </section>
        )

      /* ---------------- VIP PALEMBANG QR PASS + UNIFIED ALBUM ACARA STUB ---------------- */
      case 'qr':
        return (
          <section className="px-5 py-11">
            <CeremonialReveal
              tier="detail"
              delayMs={SECTION_BEAT_MS.ornament}
              instant={editMode}
              reducedMotion={reducedMotion}
              scrollContainerRef={scrollContainerRef}
            >
              <PalembangUnifiedQrAlbumPass
                config={config}
                guest={guest}
                eventName={eventName}
                eventSlug={eventSlug}
                albumHref={canAlbum ? albumHref : null}
                showAlbumStub={canAlbum && mergeAlbumIntoQr && (Boolean(albumHref) || editMode)}
                showQrPass={canGuestbook}
                showTableBadge={canSeating}
                palette={palette}
                editMode={editMode}
                reducedMotion={reducedMotion}
                scrollContainerRef={scrollContainerRef}
                onSelectAlbumInStudio={() => onSelectTarget?.('album')}
                onSubmitRsvp={onSubmitRsvp}
              />
            </CeremonialReveal>
          </section>
        )

      /* ---------------- ALBUM ACARA (Fallback Mandiri Jika Seksi QR Disembunyikan) ---------------- */
      case 'album': {
        if (mergeAlbumIntoQr) return null
        if (!albumHref && !editMode) return null
        const albumNote =
          config.album.note.trim() || 'Abadikan & bagikan foto candid Anda di Album Acara'
        return (
          <section className="px-5 py-7">
            <CeremonialReveal
              tier="detail"
              delayMs={SECTION_BEAT_MS.ornament}
              instant={editMode}
              reducedMotion={reducedMotion}
              scrollContainerRef={scrollContainerRef}
            >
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
                  width={720}
                  height={1280}
                  loading="lazy"
                  decoding="async"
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
                    className="inv-display mt-3 text-2xl font-semibold"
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
                      className="inv-palembang-btn-secondary mt-4 inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-full px-5 text-[11px] font-semibold uppercase tracking-[0.16em]"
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
            </CeremonialReveal>
          </section>
        )
      }

      /* ---------------- AMPLOP DIGITAL (Segel Lilin Amplop 19-wax-seal-crest + Rekening/QRIS) ---------------- */
      case 'gift':
        return (
          <section className="px-5 py-8">
            <div className="mb-5 text-center">
              <div className="mb-3 flex justify-center">
                <PalembangWaxSealMedallion
                  symbol={coupleMonogram}
                  goldColor={palette.darkGold}
                  sizeClass="h-[68px] w-[68px]"
                  symbolClass="text-[11px] tracking-[0.06em]"
                  instant={editMode}
                  reducedMotion={reducedMotion}
                  delayMs={SECTION_BEAT_MS.ornament}
                  scrollContainerRef={scrollContainerRef}
                />
              </div>
              <CeremonialReveal
                tier="heading"
                delayMs={SECTION_BEAT_MS.heading}
                instant={editMode}
                reducedMotion={reducedMotion}
                scrollContainerRef={scrollContainerRef}
              >
                <p
                  className="text-[10px] font-bold uppercase tracking-[0.24em]"
                  style={{ color: palette.lightAccentText }}
                >
                  Amplop Digital
                </p>
                <h2
                  className="inv-display mt-1.5 text-[2rem] font-semibold"
                  style={{ color: palette.maroonDeep }}
                >
                  {config.gift.heading}
                </h2>
                <span
                  aria-hidden
                  className="mx-auto mt-3 block h-px w-12 bg-[#C9A25B]/55"
                />
              </CeremonialReveal>
            </div>
            <CeremonialReveal
              tier="detail"
              delayMs={SECTION_BEAT_MS.content}
              instant={editMode}
              reducedMotion={reducedMotion}
              scrollContainerRef={scrollContainerRef}
            >
              <GiftBlock config={config} tokens={parchmentTokens} editMode={editMode} collapsible />
            </CeremonialReveal>
          </section>
        )

      /* ---------------- MODERATED UCAPAN & DOA (Framed by Airy Side Vines) ---------------- */
      case 'wishes':
        return (
          <section className="relative overflow-x-clip px-5 pb-10 pt-7">
            <PalembangSideVines
              instant={editMode}
              reducedMotion={reducedMotion}
              delayMs={SECTION_BEAT_MS.ornament}
              scrollContainerRef={scrollContainerRef}
              widthClass="w-[60px]"
              topClass="top-6"
              opacityClass="opacity-65"
              zClass="z-0"
            />
            <CeremonialReveal
              tier="detail"
              delayMs={SECTION_BEAT_MS.heading}
              instant={editMode}
              reducedMotion={reducedMotion}
              scrollContainerRef={scrollContainerRef}
              className="relative z-10"
            >
              <WishesBlock
                config={config}
                guest={guest}
                wishes={wishes}
                wishesLoading={wishesLoading}
                onSubmitWish={onSubmitWish}
                tokens={parchmentTokens}
                editMode={editMode}
              />
            </CeremonialReveal>
          </section>
        )
    }
  }

  return (
    <MotionConfig reducedMotion="user">
      <div
        className={`inv-ceremonial-root ${fontClass} inv-palembang inv-body w-full ${
          !curtain.isOpened && containedInStage
            ? 'h-full'
            : containedInStage
              ? 'min-h-full'
              : 'inv-min-full-viewport'
        }`}
        style={{
          backgroundColor: containedInStage ? palette.parchmentBg : '#2B1012',
          color: palette.bodyInkOnLight,
        }}
      >
        <div
          className={`relative mx-auto flex w-full flex-col overflow-x-clip ${
            !curtain.isOpened && containedInStage
              ? 'h-full max-w-none'
              : containedInStage
                ? 'min-h-full max-w-none'
                : 'inv-min-full-viewport max-w-[460px] border-x shadow-soft'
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

          {/* ==================== A. SAMPUL PEMBUKA SEREMONIAL 2.5D (3-LAYER DEPTH + GPU CURTAIN) ==================== */}
          {curtain.coverMounted && (
            <div
              ref={coverStageRef}
              style={{
                ...(containedInStage && frozenCoverHeight
                  ? { height: `${frozenCoverHeight}px` }
                  : {}),
                pointerEvents: curtain.coverExiting ? 'none' : 'auto',
              }}
              className={`${
                containedInStage
                  ? 'absolute inset-x-0 top-0 h-full w-full'
                  : 'fixed inset-0 mx-auto inv-full-viewport w-full max-w-[460px]'
              } z-50 overflow-hidden`}
            >
              {/* Dasar Adaptif */}
              <div
                aria-hidden
                data-exiting={curtain.coverExiting ? 'true' : 'false'}
                style={{
                  background: coverMood.coverStageBg,
                  opacity: curtain.coverExiting ? 0 : 1,
                  transitionDuration: `${Math.round(curtainDurMs * 0.78)}ms`,
                  transitionDelay: curtain.coverExiting ? '120ms' : '0ms',
                }}
                className="inv-curtain-layer pointer-events-none absolute inset-0 z-0"
              />

              {/* Beat 1 (0ms, 1500ms): Potret Penuh Mempelai (GPU pre-decoded, bebas mask-image di atas Ken Burns) */}
              <div
                aria-hidden
                data-exiting={curtain.coverExiting ? 'true' : 'false'}
                style={{
                  opacity: curtain.coverExiting ? 0 : 1,
                  transform:
                    curtain.coverExiting && !reducedMotion
                      ? 'translate3d(0, 0, 0) scale(1.04)'
                      : 'translate3d(0, 0, 0) scale(1)',
                  transitionDuration: `${Math.round(curtainDurMs * 0.88)}ms`,
                  transitionDelay: curtain.coverExiting ? '80ms' : '0ms',
                }}
                className="inv-curtain-layer pointer-events-none absolute inset-0 z-[4] overflow-hidden"
              >
                <CeremonialReveal
                  tier="ornament"
                  trigger="mount"
                  ready={coverReady}
                  delayMs={COVER_SEQUENCE_MS.media.delayMs}
                  durationMs={COVER_SEQUENCE_MS.media.durationMs}
                  y={0}
                  scale={1.03}
                  instant={previewInStudio}
                  reducedMotion={reducedMotion}
                  className="absolute inset-0"
                >
                  <AmbientHeroMedia
                    mediaType={heroMedia.mediaType}
                    videoUrl={heroMedia.videoUrl}
                    posterUrl={heroPhotoUrl}
                    decorative
                    reducedMotion={reducedMotion || curtain.coverExiting}
                    eager={previewInStudio}
                    className={
                      reducedMotion || curtain.coverExiting ? '' : 'inv-palembang-ken-burns'
                    }
                  />
                  <div
                    className="absolute inset-0"
                    style={{
                      background: coverMood.coverPhotoScrim,
                    }}
                  />
                </CeremonialReveal>
              </div>

              {/* Lapisan 2 (360ms — Middle Motif): Awan Larat */}
              <div
                aria-hidden
                data-exiting={curtain.coverExiting ? 'true' : 'false'}
                style={{
                  transform:
                    curtain.coverExiting && !reducedMotion
                      ? 'translate3d(0, 38%, 0)'
                      : 'translate3d(0, 0, 0)',
                  opacity: curtain.coverExiting ? 0 : 1,
                  transitionDuration: `${curtainDurMs}ms`,
                }}
                className={`inv-curtain-layer pointer-events-none absolute inset-x-0 z-[10] overflow-hidden ${
                  previewInStudio ? 'bottom-[44px]' : 'bottom-[54px]'
                }`}
              >
                <CeremonialReveal
                  tier="ornament"
                  trigger="mount"
                  ready={coverReady}
                  delayMs={PALEMBANG_LAYER_DEPTH_MS.middleMotif.delayMs}
                  durationMs={PALEMBANG_LAYER_DEPTH_MS.middleMotif.durationMs}
                  y={16}
                  scale={1.02}
                  instant={previewInStudio}
                  reducedMotion={reducedMotion}
                >
                  <img
                    src={ASSETS.cloudsAwan}
                    alt=""
                    width={960}
                    height={320}
                    decoding="async"
                    className={`-ml-[12%] w-[124%] max-w-none object-contain opacity-75 ${
                      reducedMotion || curtain.coverExiting ? '' : 'inv-palembang-cloud-drift'
                    }`}
                  />
                </CeremonialReveal>
              </div>

              {/* Lapisan 1 (180ms — Outer Arch): Rumah Limas */}
              <div
                aria-hidden
                data-exiting={curtain.coverExiting ? 'true' : 'false'}
                style={{
                  transform:
                    curtain.coverExiting && !reducedMotion
                      ? 'translate3d(0, 68%, 0)'
                      : 'translate3d(0, 0, 0)',
                  opacity: curtain.coverExiting ? 0 : 1,
                  transitionDuration: `${curtainDurMs}ms`,
                }}
                className="inv-curtain-layer pointer-events-none absolute -left-[2%] bottom-0 z-[12] w-[104%]"
              >
                <CeremonialReveal
                  tier="ornament"
                  trigger="mount"
                  ready={coverReady}
                  delayMs={PALEMBANG_LAYER_DEPTH_MS.outerArch.delayMs}
                  durationMs={PALEMBANG_LAYER_DEPTH_MS.outerArch.durationMs}
                  y={18}
                  scale={1.03}
                  instant={previewInStudio}
                  reducedMotion={reducedMotion}
                >
                  <img
                    src={ASSETS.bottomLimas}
                    alt=""
                    width={960}
                    height={640}
                    decoding="async"
                    className="w-full max-w-none object-contain"
                  />
                </CeremonialReveal>
              </div>

              {/* Lapisan 2 (360ms — Middle Motif): Ukiran Samping Kiri & Kanan (terbelah ±108% saat Buka) */}
              <div
                aria-hidden
                data-exiting={curtain.coverExiting ? 'true' : 'false'}
                style={{
                  width: 'clamp(44px, 13.5%, 60px)',
                  transform:
                    curtain.coverExiting && !reducedMotion
                      ? 'translate3d(-108%, 0, 0)'
                      : 'translate3d(0, 0, 0)',
                  opacity: curtain.coverExiting ? 0 : 1,
                  transitionDuration: `${curtainDurMs}ms`,
                }}
                className="inv-curtain-layer pointer-events-none absolute inset-y-0 left-0 z-[15]"
              >
                <CeremonialReveal
                  tier="ornament"
                  trigger="mount"
                  ready={coverReady}
                  delayMs={PALEMBANG_LAYER_DEPTH_MS.middleMotif.delayMs}
                  durationMs={PALEMBANG_LAYER_DEPTH_MS.middleMotif.durationMs}
                  x={-18}
                  y={0}
                  scale={1}
                  instant={previewInStudio}
                  reducedMotion={reducedMotion}
                  className="h-full w-full"
                  style={{
                    backgroundImage: `url('${ASSETS.sideLeft}')`,
                    backgroundSize: '100% auto',
                    backgroundRepeat: 'repeat-y',
                    backgroundPosition: 'left top',
                  }}
                >
                  <span className="sr-only" />
                </CeremonialReveal>
              </div>
              <div
                aria-hidden
                data-exiting={curtain.coverExiting ? 'true' : 'false'}
                style={{
                  width: 'clamp(44px, 13.5%, 60px)',
                  transform:
                    curtain.coverExiting && !reducedMotion
                      ? 'translate3d(108%, 0, 0)'
                      : 'translate3d(0, 0, 0)',
                  opacity: curtain.coverExiting ? 0 : 1,
                  transitionDuration: `${curtainDurMs}ms`,
                }}
                className="inv-curtain-layer pointer-events-none absolute inset-y-0 right-0 z-[15]"
              >
                <CeremonialReveal
                  tier="ornament"
                  trigger="mount"
                  ready={coverReady}
                  delayMs={PALEMBANG_LAYER_DEPTH_MS.middleMotif.delayMs}
                  durationMs={PALEMBANG_LAYER_DEPTH_MS.middleMotif.durationMs}
                  x={18}
                  y={0}
                  scale={1}
                  instant={previewInStudio}
                  reducedMotion={reducedMotion}
                  className="h-full w-full"
                  style={{
                    backgroundImage: `url('${ASSETS.sideRight}')`,
                    backgroundSize: '100% auto',
                    backgroundRepeat: 'repeat-y',
                    backgroundPosition: 'right top',
                  }}
                >
                  <span className="sr-only" />
                </CeremonialReveal>
              </div>

              {/* Lapisan 3 (540ms — Inner Frame): Untai Melati Kiri & Kanan */}
              <div
                aria-hidden
                data-exiting={curtain.coverExiting ? 'true' : 'false'}
                style={{
                  transform:
                    curtain.coverExiting && !reducedMotion
                      ? 'translate3d(0, -56%, 0)'
                      : 'translate3d(0, 0, 0)',
                  opacity: curtain.coverExiting ? 0 : 1,
                  transitionDuration: `${Math.round(curtainDurMs * 0.94)}ms`,
                }}
                className={`inv-curtain-layer pointer-events-none absolute inset-x-0 z-[18] ${
                  previewInStudio ? 'top-[20px]' : 'top-[26px]'
                }`}
              >
                <CeremonialReveal
                  tier="ornament"
                  trigger="mount"
                  ready={coverReady}
                  delayMs={PALEMBANG_LAYER_DEPTH_MS.innerFrame.delayMs}
                  durationMs={PALEMBANG_LAYER_DEPTH_MS.innerFrame.durationMs}
                  y={-16}
                  scale={1}
                  instant={previewInStudio}
                  reducedMotion={reducedMotion}
                  className="flex justify-between px-1.5"
                >
                  <SplitHangingTassel
                    side="left"
                    compact={previewInStudio}
                    reducedMotion={reducedMotion || curtain.coverExiting}
                  />
                  <SplitHangingTassel
                    side="right"
                    compact={previewInStudio}
                    reducedMotion={reducedMotion || curtain.coverExiting}
                  />
                </CeremonialReveal>
              </div>

              {/* Lapisan 1 (180ms — Outer Arch): Mahkota Lengkung Aesan Gede */}
              <div
                aria-hidden
                data-exiting={curtain.coverExiting ? 'true' : 'false'}
                style={{
                  transform:
                    curtain.coverExiting && !reducedMotion
                      ? 'translate3d(0, -66%, 0)'
                      : 'translate3d(0, 0, 0)',
                  opacity: curtain.coverExiting ? 0 : 1,
                  transitionDuration: `${curtainDurMs}ms`,
                }}
                className="inv-curtain-layer pointer-events-none absolute -left-[2%] -top-2 z-[22] w-[104%]"
              >
                <CeremonialReveal
                  tier="ornament"
                  trigger="mount"
                  ready={coverReady}
                  delayMs={PALEMBANG_LAYER_DEPTH_MS.outerArch.delayMs}
                  durationMs={PALEMBANG_LAYER_DEPTH_MS.outerArch.durationMs}
                  y={-18}
                  scale={1.03}
                  instant={previewInStudio}
                  reducedMotion={reducedMotion}
                >
                  <img
                    src={ASSETS.topArch}
                    alt=""
                    width={960}
                    height={540}
                    decoding="async"
                    className="w-full max-w-none object-contain"
                  />
                </CeremonialReveal>
              </div>

              {/* Lapisan 3 (540ms — Inner Frame): Rangkaian Flora Sudut Bawah */}
              <div
                aria-hidden
                data-exiting={curtain.coverExiting ? 'true' : 'false'}
                style={{
                  transform:
                    curtain.coverExiting && !reducedMotion
                      ? 'translate3d(0, 56%, 0)'
                      : 'translate3d(0, 0, 0)',
                  opacity: curtain.coverExiting ? 0 : 1,
                  transitionDuration: `${Math.round(curtainDurMs * 0.94)}ms`,
                }}
                className="inv-curtain-layer pointer-events-none absolute -bottom-1.5 -left-1.5 z-[24] w-[23%] max-w-[100px]"
              >
                <CeremonialReveal
                  tier="ornament"
                  trigger="mount"
                  ready={coverReady}
                  delayMs={PALEMBANG_LAYER_DEPTH_MS.innerFrame.delayMs}
                  durationMs={PALEMBANG_LAYER_DEPTH_MS.innerFrame.durationMs}
                  x={-14}
                  y={14}
                  scale={1.02}
                  instant={previewInStudio}
                  reducedMotion={reducedMotion}
                >
                  <img
                    src={ASSETS.cornerFloraL}
                    alt=""
                    width={384}
                    height={384}
                    decoding="async"
                    className={`w-full object-contain ${
                      reducedMotion || curtain.coverExiting ? '' : 'inv-palembang-flora-l'
                    }`}
                  />
                </CeremonialReveal>
              </div>
              <div
                aria-hidden
                data-exiting={curtain.coverExiting ? 'true' : 'false'}
                style={{
                  transform:
                    curtain.coverExiting && !reducedMotion
                      ? 'translate3d(0, 56%, 0)'
                      : 'translate3d(0, 0, 0)',
                  opacity: curtain.coverExiting ? 0 : 1,
                  transitionDuration: `${Math.round(curtainDurMs * 0.94)}ms`,
                }}
                className="inv-curtain-layer pointer-events-none absolute -bottom-1.5 -right-1.5 z-[24] w-[23%] max-w-[100px]"
              >
                <CeremonialReveal
                  tier="ornament"
                  trigger="mount"
                  ready={coverReady}
                  delayMs={PALEMBANG_LAYER_DEPTH_MS.innerFrame.delayMs}
                  durationMs={PALEMBANG_LAYER_DEPTH_MS.innerFrame.durationMs}
                  x={14}
                  y={14}
                  scale={1.02}
                  instant={previewInStudio}
                  reducedMotion={reducedMotion}
                >
                  <img
                    src={ASSETS.cornerFloraR}
                    alt=""
                    width={384}
                    height={384}
                    decoding="async"
                    className={`w-full object-contain ${
                      reducedMotion || curtain.coverExiting ? '' : 'inv-palembang-flora-r'
                    }`}
                  />
                </CeremonialReveal>
              </div>

              {/* 4 Partikel Kelopak Melati Halus (dijeda saat tirai keluar) */}
              {!curtain.coverExiting && (
                <div className="pointer-events-none absolute inset-0 z-[26]">
                  <FloatingPetalSprites particles={COVER_PETALS} reducedMotion={reducedMotion} />
                </div>
              )}

              {/* Stagger Tipografi Seremonial: 420ms Eyebrow -> 620ms Nama -> 860ms Tanggal & Tamu -> 1080ms CTA */}
              <div
                data-exiting={curtain.coverExiting ? 'true' : 'false'}
                style={{
                  opacity: curtain.coverExiting ? 0 : 1,
                  transform:
                    curtain.coverExiting && !reducedMotion
                      ? 'translate3d(0, 0, 0) scale(0.97)'
                      : 'translate3d(0, 0, 0) scale(1)',
                  transitionDuration: `${Math.round(curtainDurMs * 0.6)}ms`,
                }}
                className={`inv-curtain-layer relative z-30 flex h-full flex-col items-center justify-between px-10 text-center ${
                  previewInStudio
                    ? 'pb-[64px] pt-[110px]'
                    : 'pb-[max(4.75rem,calc(env(safe-area-inset-bottom)+4.1rem))] pt-[max(8.15rem,calc(env(safe-area-inset-top)+7.15rem))]'
                }`}
              >
                {/* Atas (Bersih di Bawah Filigri Mahkota Aesan Gede) */}
                <div
                  className="flex w-full flex-col items-center"
                  style={{ textShadow: coverMood.textShadow }}
                >
                  <CeremonialReveal
                    tier="detail"
                    trigger="mount"
                    ready={coverReady}
                    delayMs={COVER_SEQUENCE_MS.eyebrow.delayMs}
                    durationMs={COVER_SEQUENCE_MS.eyebrow.durationMs}
                    instant={previewInStudio}
                    reducedMotion={reducedMotion}
                  >
                    <p
                      className="text-[10px] font-bold uppercase tracking-[0.28em]"
                      style={{ color: coverMood.eyebrowColor }}
                    >
                      {config.cover.eyebrow}
                    </p>
                  </CeremonialReveal>

                  <CeremonialReveal
                    tier="heading"
                    trigger="mount"
                    ready={coverReady}
                    delayMs={COVER_SEQUENCE_MS.title.delayMs}
                    durationMs={COVER_SEQUENCE_MS.title.durationMs}
                    instant={previewInStudio}
                    reducedMotion={reducedMotion}
                  >
                    {couplePair ? (
                      <h1
                        className={`inv-display mt-1 font-semibold leading-[1.06] ${
                          isLongCoverTitle
                            ? previewInStudio
                              ? 'text-[1.68rem]'
                              : 'text-[2rem]'
                            : previewInStudio
                              ? 'text-[2.1rem]'
                              : 'text-[2.5rem]'
                        }`}
                        style={{ color: coverMood.titleColor }}
                      >
                        {couplePair[0]}{' '}
                        <span
                          className="inv-serif-italic font-semibold"
                          style={{ color: coverMood.ampersandColor }}
                        >
                          &amp;
                        </span>{' '}
                        {couplePair[1]}
                      </h1>
                    ) : (
                      <h1
                        className={`inv-display mt-1 font-semibold leading-tight ${
                          previewInStudio ? 'text-[1.8rem]' : 'text-[2.15rem]'
                        }`}
                        style={{ color: coverMood.titleColor }}
                      >
                        {config.cover.title}
                      </h1>
                    )}
                  </CeremonialReveal>

                  <CeremonialReveal
                    tier="detail"
                    trigger="mount"
                    ready={coverReady}
                    delayMs={COVER_SEQUENCE_MS.guestCard.delayMs}
                    durationMs={COVER_SEQUENCE_MS.guestCard.durationMs}
                    instant={previewInStudio}
                    reducedMotion={reducedMotion}
                    className="mt-2 flex items-center justify-center gap-2.5"
                  >
                    <span
                      aria-hidden
                      className="h-px w-7"
                      style={{ backgroundColor: coverMood.ruleColor, opacity: 0.65 }}
                    />
                    <p
                      className="text-[10px] font-semibold uppercase tracking-[0.24em]"
                      style={{ color: coverMood.dateColor }}
                    >
                      {config.cover.dateLabel}
                    </p>
                    <span
                      aria-hidden
                      className="h-px w-7"
                      style={{ backgroundColor: coverMood.ruleColor, opacity: 0.65 }}
                    />
                  </CeremonialReveal>
                </div>

                {/* Bawah (Zona Aman di Bawah Tubuh/Wajah, Di Atas Lembah Rumah Limas) */}
                <div className="flex w-full flex-col items-center">
                  {audio.hasAudio && (
                    <CeremonialReveal
                      tier="detail"
                      trigger="mount"
                      ready={coverReady}
                      delayMs={COVER_SEQUENCE_MS.guestCard.delayMs}
                      durationMs={COVER_SEQUENCE_MS.guestCard.durationMs}
                      y={8}
                      instant={previewInStudio}
                      reducedMotion={reducedMotion}
                      className="mb-2.5"
                    >
                      <CoverMusicBadge
                        title={config.music.title}
                        hasAudio={audio.hasAudio}
                        playing={audio.playing}
                        onToggle={audio.toggle}
                        tokens={coverMood.isBright ? parchmentTokens : maroonTokens}
                      />
                    </CeremonialReveal>
                  )}

                  <CeremonialReveal
                    tier="detail"
                    trigger="mount"
                    ready={coverReady}
                    delayMs={COVER_SEQUENCE_MS.guestCard.delayMs}
                    durationMs={COVER_SEQUENCE_MS.guestCard.durationMs}
                    instant={previewInStudio}
                    reducedMotion={reducedMotion}
                    className="w-full max-w-[254px]"
                  >
                    <div
                      className="w-full rounded-2xl border px-4 py-2.5 shadow-soft"
                      style={{
                        backgroundColor: coverMood.plaqueBg,
                        borderColor: coverMood.plaqueBorder,
                      }}
                    >
                      <p
                        className="text-[9px] font-bold uppercase tracking-[0.22em]"
                        style={{ color: coverMood.plaqueEyebrowColor }}
                      >
                        Kepada Yth.
                      </p>
                      <p
                        className="mt-0.5 text-sm font-semibold leading-snug [overflow-wrap:anywhere]"
                        style={{ color: coverMood.plaqueGuestColor }}
                      >
                        {guestLabel}
                      </p>
                    </div>
                  </CeremonialReveal>

                  <CeremonialReveal
                    tier="detail"
                    trigger="mount"
                    ready={coverReady}
                    delayMs={COVER_SEQUENCE_MS.cta.delayMs}
                    durationMs={COVER_SEQUENCE_MS.cta.durationMs}
                    instant={previewInStudio}
                    reducedMotion={reducedMotion}
                  >
                    <button
                      type="button"
                      onClick={handleOpenStage}
                      className="inv-palembang-btn-primary mt-3 inline-flex min-h-[44px] min-w-[214px] items-center justify-center rounded-full px-7 text-[11px] font-semibold uppercase tracking-[0.16em] shadow-soft"
                    >
                      {config.cover.openButtonLabel}
                    </button>
                  </CeremonialReveal>
                </div>
              </div>
            </div>
          )}

          {/* ==================== B. PANGGUNG PHOTO-FIRST SETELAH DIBUKA ==================== */}
          {curtain.isOpened && (
            <div className="relative z-10 flex flex-1 flex-col">
              {/* 1. Lanjutan Hero Interior Tanpa Celah (langsung tampil di balik tirai) */}
              <PalembangInteriorHero
                config={config}
                heroPhotoUrl={heroPhotoUrl}
                heroMedia={heroMedia}
                couplePair={couplePair}
                palette={palette}
                coverMood={coverMood}
                previewInStudio={previewInStudio}
                isDesktopStage={isDesktopStage}
                editMode={editMode}
                instantIntro={immediatelyOpened || previewInStudio}
                reducedMotion={reducedMotion}
                selected={selectedTarget === 'cover'}
                onSelect={() => onSelectTarget?.('cover')}
              />

              {/* 2. Rangkaian Seksi Bawah Lipatan — dipasang SETELAH tirai tuntas agar 60fps */}
              {curtain.sectionsMounted && (
                <>
                  <div className="flex-1">
                    {visibleSections.map((sec, idx) => {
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
                  </div>

                  {/* 3. Penutup Kerajaan Palembang (Marun Songket 100% Rapat di Tepi Bawah) */}
                  <footer
                    className="inv-section-cv relative mt-auto overflow-hidden border-t px-6 pb-[max(5rem,calc(env(safe-area-inset-bottom)+4.25rem))] pt-14 text-center"
                    style={{
                      backgroundColor: palette.maroonSurface,
                      borderColor: palette.borderGold,
                    }}
                  >
                    <img
                      src={ASSETS.bgMaroonSongket}
                      alt=""
                      aria-hidden
                      width={720}
                      height={1280}
                      loading="lazy"
                      decoding="async"
                      className="pointer-events-none absolute inset-0 h-full w-full object-cover"
                    />
                    <div
                      aria-hidden
                      className="pointer-events-none absolute inset-0"
                      style={{
                        background:
                          'linear-gradient(180deg, rgb(44 12 15 / 0.48) 0%, rgb(68 20 24 / 0.28) 55%, rgb(38 10 12 / 0.84) 100%)',
                      }}
                    />

                    <div className="relative z-10">
                      <div className="mb-4 flex justify-center">
                        <PalembangWaxSealMedallion
                          symbol={coupleMonogram}
                          goldColor={palette.darkGold}
                          sizeClass="h-[74px] w-[74px]"
                          symbolClass="text-[11.5px] tracking-[0.06em]"
                          instant={editMode}
                          reducedMotion={reducedMotion}
                          delayMs={SECTION_BEAT_MS.ornament}
                          scrollContainerRef={scrollContainerRef}
                        />
                      </div>
                      <CeremonialReveal
                        tier="heading"
                        delayMs={SECTION_BEAT_MS.heading}
                        instant={editMode}
                        reducedMotion={reducedMotion}
                        scrollContainerRef={scrollContainerRef}
                      >
                        <span className="inv-script text-4xl" style={{ color: palette.darkGold }}>
                          Terima Kasih
                        </span>
                        <p
                          className="inv-display mt-1.5 text-[2rem] font-semibold leading-tight"
                          style={{ color: palette.ivoryInk }}
                        >
                          {config.cover.title}
                        </p>
                      </CeremonialReveal>
                      <CeremonialReveal
                        tier="detail"
                        delayMs={SECTION_BEAT_MS.content}
                        instant={editMode}
                        reducedMotion={reducedMotion}
                        scrollContainerRef={scrollContainerRef}
                      >
                        <p
                          className="mx-auto mt-2.5 max-w-[290px] text-xs leading-[1.72]"
                          style={{ color: palette.champagneMuted }}
                        >
                          Merupakan kebahagiaan dan kehormatan bagi kami atas kehadiran serta doa
                          restu Bapak/Ibu/Saudara/i.
                        </p>
                        <p
                          className="mt-7 text-[9.5px] font-bold uppercase tracking-[0.28em]"
                          style={{ color: palette.darkGold, opacity: 0.78 }}
                        >
                          NERO · PALEMBANG ROYAL PAPERCUT
                        </p>
                      </CeremonialReveal>
                    </div>

                    <img
                      src={ASSETS.bottomLimas}
                      alt=""
                      aria-hidden
                      width={960}
                      height={640}
                      loading="lazy"
                      decoding="async"
                      className="pointer-events-none absolute -left-[2%] bottom-0 z-0 w-[104%] max-w-none object-contain opacity-35"
                    />
                  </footer>
                </>
              )}
            </div>
          )}

          {/* Hanya tombol Musik Play/Pause yang tenang di sudut kanan-bawah */}
          {!isDesktopStage && (
            <FloatingMusicPill
              opened={curtain.isOpened}
              tokens={maroonTokens}
              hasAudio={audio.hasAudio}
              audioPlaying={audio.playing}
              musicTitle={config.music.title}
              onToggleAudio={audio.toggle}
              previewInStudio={previewInStudio}
            />
          )}
        </div>
      </div>
    </MotionConfig>
  )
}
