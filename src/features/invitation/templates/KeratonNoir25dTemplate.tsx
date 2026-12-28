/**
 * Template Basic 2: Keraton Royal (`keraton-noir-25d`)
 * Sinematik Obsidian & Emas — tetap memakai ID internal `keraton-noir-25d` untuk kompatibilitas DB.
 *
 * - Palet: Obsidian sinematik `#090B0A`, perunggu berasap `#141715`, emas sampanye bercahaya `#D8B779`,
 *   alabaster `#F5EFE4`.
 * - Fotografi Utama: `potrait-4.jpg` (pelukan tropis gelap penuh layar) & `lanscape-3.jpg`
 *   (dansa resepsi keemasan untuk pita hitung mundur & panggung latar desktop).
 * - Gerak Framer Motion:
 *   * Pembukaan tirai teater 2-panel (`x: -105% / +105%`) via `AnimatePresence` + unlock audio.
 *   * Paralaks kedalaman `useScroll` + `useTransform` (terhubung ke `scrollContainerRef` pada kolom kanan desktop).
 *   * Partikel debu emas melayang ringan GPU-composited (`prefers-reduced-motion` aman).
 *   * Tetap mendukung penuh lapisan drop-in 2.5D `public/templates/keraton-noir-25d/*.webp`
 *     & `motion-overlay.webm` (serta override URL dari Studio).
 */
import { useEffect, useMemo, useRef, useState, type CSSProperties, type RefObject } from 'react'
import { AnimatePresence, MotionConfig, motion, useScroll, useTransform } from 'framer-motion'
import { ArrowDown, AtSign, Crown } from 'lucide-react'
import { fullName } from '../../../lib/guests'
import {
  getOrderedCouple,
  resolveSpouseFullName,
  resolveSpouseNickName,
  sanitizeAssetUrl,
  sanitizeExternalHttpUrl,
  TEMPLATE_SHOWCASE_MEDIA,
  type InvitationSectionId,
} from '../schema'
import {
  CEREMONIAL_EASE,
  COVER_ENTRANCE_DURATION,
  COVER_ITEM_DURATION,
  COVER_STAGGER,
  CURTAIN_OPEN_DURATION,
  REDUCED_MOTION_DURATION,
} from '../motion'
import {
  AlbumAcaraBlock,
  AmbientHeroMedia,
  CountdownBlock,
  CoverMusicBadge,
  EditableSectionFrame,
  FloatingMusicPill,
  GiftBlock,
  InvitationGalleryGrid,
  MaskedTextReveal,
  QrAccessCardBlock,
  ScheduleCard,
  splitCouplePair,
  SpringReveal,
  StylizedVenueMap,
  useInvitationAudio,
  VideoBlock,
  WishesBlock,
  type GalleryDisplayPhoto,
  type InvitationTemplateProps,
  type TemplateVisualTokens,
} from '../widgets'

const SHOWCASE = TEMPLATE_SHOWCASE_MEDIA['keraton-noir-25d']
const DEFAULT_ASSET_BASE = '/templates/keraton-noir-25d'

const GOLD_DUST_PARTICLES = [
  { id: 'd1', left: '14%', top: '24%', size: 3, dur: '12.5s', delay: '0s' },
  { id: 'd2', left: '82%', top: '18%', size: 2.5, dur: '14.5s', delay: '1.8s' },
  { id: 'd3', left: '28%', top: '58%', size: 2, dur: '13.4s', delay: '3.2s' },
  { id: 'd4', left: '72%', top: '46%', size: 3.5, dur: '15.8s', delay: '1.1s' },
  { id: 'd5', left: '48%', top: '14%', size: 2, dur: '14.0s', delay: '4.2s' },
  { id: 'd6', left: '88%', top: '68%', size: 3, dur: '12.8s', delay: '2.4s' },
  { id: 'd7', left: '10%', top: '76%', size: 2.5, dur: '15.2s', delay: '3.9s' },
  { id: 'd8', left: '62%', top: '30%', size: 2, dur: '16.8s', delay: '0.6s' },
] as const

function GoldCornerFrame({ gold }: { gold: string }) {
  return (
    <div aria-hidden className="pointer-events-none absolute inset-4 z-20">
      <span
        className="absolute left-0 top-0 h-6 w-6 border-l border-t"
        style={{ borderColor: gold, opacity: 0.72 }}
      />
      <span
        className="absolute right-0 top-0 h-6 w-6 border-r border-t"
        style={{ borderColor: gold, opacity: 0.72 }}
      />
      <span
        className="absolute bottom-0 left-0 h-6 w-6 border-b border-l"
        style={{ borderColor: gold, opacity: 0.72 }}
      />
      <span
        className="absolute bottom-0 right-0 h-6 w-6 border-b border-r"
        style={{ borderColor: gold, opacity: 0.72 }}
      />
    </div>
  )
}

function GoldHairlineRule({ gold }: { gold: string }) {
  return (
    <div className="my-2.5 flex items-center justify-center gap-3" aria-hidden>
      <span className="h-px w-10" style={{ backgroundColor: gold, opacity: 0.35 }} />
      <span
        className="h-1.5 w-1.5 rotate-45"
        style={{ backgroundColor: gold, opacity: 0.9 }}
      />
      <span className="h-px w-10" style={{ backgroundColor: gold, opacity: 0.35 }} />
    </div>
  )
}

function inferKeratonSpouseRole(parentNote: string, fallback: string): string {
  if (/\bputra\b/i.test(parentNote)) return 'Mempelai Pria'
  if (/\bputri\b/i.test(parentNote)) return 'Mempelai Wanita'
  return fallback
}

function KeratonInteriorHero({
  config,
  heroUrl,
  gold,
  couplePair,
  isLongCoverTitle,
  heroScrimGradient,
  previewInStudio,
  isDesktopStage,
  editMode,
  reducedMotion,
  selected,
  onSelect,
  scrollContainerRef,
}: {
  config: InvitationTemplateProps['config']
  heroUrl: string
  gold: string
  couplePair: [string, string] | null
  isLongCoverTitle: boolean
  heroScrimGradient: string
  previewInStudio: boolean
  isDesktopStage: boolean
  editMode: boolean
  reducedMotion: boolean
  selected: boolean
  onSelect?: () => void
  scrollContainerRef?: RefObject<HTMLDivElement | null>
}) {
  const heroSectionRef = useRef<HTMLDivElement>(null)
  const { scrollYProgress: heroScrollProgress } = useScroll({
    target: heroSectionRef,
    container: scrollContainerRef,
    offset: ['start start', 'end start'],
  })
  const heroImageY = useTransform(heroScrollProgress, [0, 1], ['0%', '22%'])
  const heroImageScale = useTransform(heroScrollProgress, [0, 1], [1.02, 1.12])
  const heroTextOpacity = useTransform(heroScrollProgress, [0, 0.72], [1, 0.15])

  return (
    <div
      ref={heroSectionRef}
      data-selected={selected ? 'true' : 'false'}
      role={editMode ? 'button' : undefined}
      tabIndex={editMode ? 0 : undefined}
      onClick={() => editMode && onSelect?.()}
      onKeyDown={(e) => {
        if (editMode && (e.key === 'Enter' || e.key === ' ')) {
          e.preventDefault()
          onSelect?.()
        }
      }}
      className={`relative flex w-full flex-col justify-between overflow-hidden ${
        previewInStudio
          ? 'h-[560px]'
          : isDesktopStage
            ? 'h-[82svh] min-h-[580px] max-h-[820px]'
            : 'h-[84svh] min-h-[580px] max-h-[820px]'
      } ${editMode ? 'inv-edit-section cursor-pointer' : ''}`}
    >
      <motion.div
        initial={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 1.07 }}
        animate={{ opacity: 1, scale: 1 }}
        transition={{
          duration: reducedMotion ? REDUCED_MOTION_DURATION : COVER_ENTRANCE_DURATION,
          ease: CEREMONIAL_EASE,
        }}
        style={reducedMotion ? undefined : { y: heroImageY, scale: heroImageScale }}
        className="absolute inset-0"
      >
        <AmbientHeroMedia
          mediaType={config.cover.heroMediaType}
          videoUrl={config.cover.heroVideoUrl}
          posterUrl={heroUrl}
          alt={config.cover.title}
          reducedMotion={reducedMotion}
          eager={previewInStudio}
          className={reducedMotion ? '' : 'inv-ken-burns'}
        />
      </motion.div>
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0"
        style={{ background: heroScrimGradient }}
      />
      <GoldCornerFrame gold={gold} />

      {/* Ambient Gold Dust inside Hero */}
      {!reducedMotion && (
        <div aria-hidden className="pointer-events-none absolute inset-0 z-10">
          {GOLD_DUST_PARTICLES.slice(0, 6).map((p) => (
            <span
              key={`hero-${p.id}`}
              className="inv-gold-dust absolute rounded-full"
              style={
                {
                  left: p.left,
                  top: p.top,
                  width: p.size,
                  height: p.size,
                  backgroundColor: gold,
                  '--dust-dur': p.dur,
                  '--dust-delay': p.delay,
                } as CSSProperties
              }
            />
          ))}
        </div>
      )}

      {/* Kanopi Atas: Eyebrow + Nama Mempelai + Tanggal langsung terbaca tanpa menutup wajah */}
      <motion.div
        initial={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 18 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{
          duration: reducedMotion ? REDUCED_MOTION_DURATION : COVER_ITEM_DURATION,
          delay: reducedMotion ? 0 : 0.14,
          ease: CEREMONIAL_EASE,
        }}
        style={reducedMotion ? undefined : { opacity: heroTextOpacity }}
        className="relative z-20 px-8 pt-9 text-center"
      >
        <div style={{ textShadow: '0 2px 14px rgb(0 0 0 / 0.65)' }}>
          <span
            className="inline-flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.28em]"
            style={{ color: gold }}
          >
            <Crown size={12} aria-hidden />
            <span>{config.cover.eyebrow}</span>
          </span>
          {couplePair ? (
            <h1
              className={`inv-display mt-2 font-normal leading-[1.04] text-[#F5EFE4] ${
                isLongCoverTitle
                  ? previewInStudio
                    ? 'text-[1.9rem]'
                    : 'text-[2.2rem]'
                  : previewInStudio
                    ? 'text-[2.35rem]'
                    : 'text-[2.75rem]'
              }`}
            >
              {couplePair[0]}{' '}
              <span className="italic font-light" style={{ color: gold }}>
                &amp;
              </span>{' '}
              {couplePair[1]}
            </h1>
          ) : (
            <h1
              className={`inv-display mt-2 font-normal leading-tight text-[#F5EFE4] ${
                previewInStudio ? 'text-[1.95rem]' : 'text-[2.35rem]'
              }`}
            >
              {config.cover.title}
            </h1>
          )}
          <GoldHairlineRule gold={gold} />
          <p
            className="text-[10.5px] font-semibold uppercase tracking-[0.24em]"
            style={{ color: gold }}
          >
            {config.cover.dateLabel}
          </p>
        </div>
      </motion.div>

      {/* Dasar Bawah: Hanya Pengantar Singkat & Petunjuk Gulir */}
      <motion.div
        initial={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 14 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{
          duration: reducedMotion ? REDUCED_MOTION_DURATION : COVER_ITEM_DURATION,
          delay: reducedMotion ? 0 : 0.34,
          ease: CEREMONIAL_EASE,
        }}
        style={reducedMotion ? undefined : { opacity: heroTextOpacity }}
        className="relative z-20 px-8 pb-14 text-center"
      >
        {config.cover.subtitle && (
          <p className="mx-auto max-w-[290px] text-xs leading-relaxed text-[#E2DACB]">
            {config.cover.subtitle}
          </p>
        )}
        <span
          aria-hidden
          className="mt-3.5 inline-flex items-center gap-1 text-[9.5px] font-bold uppercase tracking-[0.24em] text-white/70"
        >
          Gulir ke bawah <ArrowDown size={11} />
        </span>
      </motion.div>
    </div>
  )
}

export default function KeratonNoir25dTemplate(props: InvitationTemplateProps) {
  const {
    config,
    guest,
    eventName,
    albumHref,
    videoMode,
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

  const [opened, setOpened] = useState(Boolean(forceOpened || editMode))
  const isOpened = Boolean(forceOpened || editMode || opened)
  const containedInStage = Boolean(previewInStudio || isDesktopStage)
  const [frozenCoverHeight, setFrozenCoverHeight] = useState<number | null>(null)
  const coverStageRef = useRef<HTMLDivElement>(null)

  // Deteksi progresif aset drop-in 2.5D (load/error hanya 1× saat mount)
  const [loadedAssets, setLoadedAssets] = useState<Record<string, boolean>>({})
  const [failedAssets, setFailedAssets] = useState<Record<string, boolean>>({})
  const [reducedMotion, setReducedMotion] = useState(false)

  const audio = useInvitationAudio(config.music.audioUrl, config.music.enabled, audioController)

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)')
    setReducedMotion(mq.matches)
    const onChange = (e: MediaQueryListEvent) => setReducedMotion(e.matches)
    mq.addEventListener?.('change', onChange)
    return () => mq.removeEventListener?.('change', onChange)
  }, [])

  // Resolusi URL lapisan 2.5D (override URL Studio atau berkas drop-in default)
  const assetUrls = useMemo(
    () => ({
      bgTexture:
        sanitizeAssetUrl(config.customAssets.bgTextureUrl) ?? `${DEFAULT_ASSET_BASE}/bg-texture.webp`,
      topArch:
        sanitizeAssetUrl(config.customAssets.topArchUrl) ?? `${DEFAULT_ASSET_BASE}/top-arch.webp`,
      sideLeft:
        sanitizeAssetUrl(config.customAssets.sideLeftUrl) ?? `${DEFAULT_ASSET_BASE}/side-left.webp`,
      sideRight:
        sanitizeAssetUrl(config.customAssets.sideRightUrl) ?? `${DEFAULT_ASSET_BASE}/side-right.webp`,
      bottomOrnament:
        sanitizeAssetUrl(config.customAssets.bottomOrnamentUrl) ??
        `${DEFAULT_ASSET_BASE}/bottom-ornament.webp`,
      motionOverlay:
        sanitizeAssetUrl(config.customAssets.motionOverlayUrl) ??
        `${DEFAULT_ASSET_BASE}/motion-overlay.webm`,
    }),
    [config.customAssets],
  )

  useEffect(() => {
    setFailedAssets({})
    setLoadedAssets({})
  }, [
    assetUrls.bgTexture,
    assetUrls.topArch,
    assetUrls.sideLeft,
    assetUrls.sideRight,
    assetUrls.bottomOrnament,
    assetUrls.motionOverlay,
  ])

  const markLoaded = (key: string) =>
    setLoadedAssets((prev) => (prev[key] ? prev : { ...prev, [key]: true }))
  const markFailed = (key: string) =>
    setFailedAssets((prev) => (prev[key] ? prev : { ...prev, [key]: true }))

  const gold = config.style.accentColor || '#D8B779'
  const tokens: TemplateVisualTokens = useMemo(
    () => ({
      isDark: true,
      canvasBg: '#090B0A',
      surfaceBg: '#141715',
      elevatedBg: '#1B1F1C',
      inkColor: '#F5EFE4',
      mutedColor: '#B4AA99',
      borderColor: `color-mix(in srgb, ${gold} 30%, transparent)`,
      accentColor: gold,
      accentTextOnSolid: '#090B0A',
      accentSoftBg: `color-mix(in srgb, ${gold} 14%, #141715)`,
      cardRadius: '16px',
      qrCardVariant: 'royal-vip',
    }),
    [gold],
  )

  const orderedCouple = useMemo(() => getOrderedCouple(config.couple), [config.couple])
  const showCouplePhotos = config.couple.showPhotos !== false

  const fontClass = `inv-font-${config.style.fontPairing}`
  const heroUrl = sanitizeAssetUrl(config.cover.heroPhotoUrl) || SHOWCASE.hero
  const guestLabel = fullName(guest)
  const couplePair: [string, string] | null = useMemo(() => {
    const parsed = splitCouplePair(config.cover.title)
    if (parsed) return parsed
    const n1 = resolveSpouseNickName(orderedCouple[0].person)
    const n2 = resolveSpouseNickName(orderedCouple[1].person)
    return n1 && n2 ? [n1, n2] : null
  }, [config.cover.title, orderedCouple])
  const isLongCoverTitle = config.cover.title.trim().length > 15
  const visibleSections = useMemo(
    () => config.sections.filter((s) => s.visible),
    [config.sections],
  )
  const visibleIds = useMemo(() => visibleSections.map((s) => s.id), [visibleSections])
  const qrSectionVisible = visibleIds.includes('qr')
  const albumSectionVisible = visibleIds.includes('album')
  const mergeAlbumIntoQr = qrSectionVisible && albumSectionVisible

  const coverScrimGradient =
    config.style.coverScrim === 'light'
      ? 'linear-gradient(180deg, rgb(9 11 10 / 0.56) 0%, rgb(9 11 10 / 0.28) 24%, transparent 38%, transparent 64%, rgb(9 11 10 / 0.72) 82%, rgb(9 11 10 / 0.92) 100%)'
      : config.style.coverScrim === 'dramatic'
        ? 'linear-gradient(180deg, rgb(9 11 10 / 0.84) 0%, rgb(9 11 10 / 0.54) 24%, transparent 40%, transparent 62%, rgb(9 11 10 / 0.88) 80%, rgb(9 11 10 / 0.97) 100%)'
        : 'linear-gradient(180deg, rgb(9 11 10 / 0.7) 0%, rgb(9 11 10 / 0.4) 24%, transparent 39%, transparent 63%, rgb(9 11 10 / 0.82) 82%, rgb(9 11 10 / 0.95) 100%)'

  const heroScrimGradient =
    config.style.coverScrim === 'light'
      ? 'linear-gradient(180deg, rgb(9 11 10 / 0.56) 0%, rgb(9 11 10 / 0.26) 24%, transparent 38%, transparent 74%, #090B0A 100%)'
      : config.style.coverScrim === 'dramatic'
        ? 'linear-gradient(180deg, rgb(9 11 10 / 0.84) 0%, rgb(9 11 10 / 0.52) 24%, transparent 40%, transparent 70%, #090B0A 100%)'
        : 'linear-gradient(180deg, rgb(9 11 10 / 0.68) 0%, rgb(9 11 10 / 0.36) 24%, transparent 39%, transparent 72%, #090B0A 100%)'

  const galleryPhotos: GalleryDisplayPhoto[] = useMemo(() => {
    if (config.gallery.photos.length > 0) {
      return config.gallery.photos.map((p, idx) => ({
        id: p.id,
        url: p.url,
        caption: p.caption,
        aspect: idx === 0 ? 'landscape' : 'portrait',
      }))
    }
    return SHOWCASE.gallery.map((g) => ({ ...g }))
  }, [config.gallery.photos])

  const handleOpenCurtain = () => {
    if (editMode) return
    if (containedInStage && coverStageRef.current) {
      const h = coverStageRef.current.getBoundingClientRect().height
      if (h > 0) setFrozenCoverHeight(Math.round(h))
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

  const renderSectionContent = (id: InvitationSectionId) => {
    switch (id) {
      /* ---------------- QUOTE: Rising Luminous Band Over Parallax Hero ---------------- */
      case 'quote':
        return (
          <section className="relative z-20 -mt-10 px-5 pb-8">
            <SpringReveal scrollContainerRef={scrollContainerRef}>
              <div
                className="relative overflow-hidden rounded-[22px] border px-6 py-9 text-center shadow-soft"
                style={{
                  backgroundColor: '#111412',
                  borderColor: tokens.borderColor,
                }}
              >
                <GoldHairlineRule gold={gold} />
                <MaskedTextReveal scrollContainerRef={scrollContainerRef} delay={0.08} className="mt-4">
                  <blockquote
                    className="inv-heading text-[20px] font-light italic leading-[1.6]"
                    style={{ color: tokens.inkColor }}
                  >
                    “{config.quote.text}”
                  </blockquote>
                </MaskedTextReveal>
                {config.quote.source && (
                  <p
                    className="mt-4 text-[10px] font-bold uppercase tracking-[0.24em]"
                    style={{ color: gold }}
                  >
                    {config.quote.source}
                  </p>
                )}
              </div>
            </SpringReveal>
          </section>
        )

      /* ---------------- COUPLE: Face-Safe Diagonal Obsidian Diptych (Zero Text Over Faces) ---------------- */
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
        const firstRole = inferKeratonSpouseRole(
          firstSpouse.person.parentNote,
          firstSpouse.defaultRoleLabel,
        )
        const secondRole = inferKeratonSpouseRole(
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
            <div className="mb-9 text-center">
              <span className="inv-script text-3xl" style={{ color: gold }}>
                Sang Mempelai
              </span>
              <GoldHairlineRule gold={gold} />
              <p
                className="mx-auto mt-2 max-w-[306px] text-xs leading-relaxed"
                style={{ color: tokens.mutedColor }}
              >
                {config.couple.introNote}
              </p>
            </div>

            {showCouplePhotos ? (
              <div className="relative mx-auto max-w-[376px]">
                {/* BARIS ATAS: Kiri (56%) Potret Bersih Tanpa Teks · Kanan (44%) Bio Editorial */}
                <div className="relative z-10 grid grid-cols-[minmax(0,56fr)_minmax(0,44fr)] items-center gap-3.5">
                  <SpringReveal scrollContainerRef={scrollContainerRef} className="relative">
                    <div
                      aria-hidden
                      className="pointer-events-none absolute inset-0 translate-x-1.5 -translate-y-1.5 border"
                      style={{ borderColor: `color-mix(in srgb, ${gold} 42%, transparent)` }}
                    />
                    <div
                      className="relative aspect-[3/4] w-full overflow-hidden border bg-[#111412]"
                      style={{ borderColor: tokens.borderColor }}
                    >
                      <img
                        src={firstPhoto}
                        alt={firstFullName}
                        loading="lazy"
                        className="h-full w-full object-cover object-[50%_28%]"
                      />
                    </div>
                  </SpringReveal>

                  <SpringReveal scrollContainerRef={scrollContainerRef} delay={0.12} className="pb-5 text-left">
                    <p
                      className="text-[9.5px] font-bold uppercase tracking-[0.22em]"
                      style={{ color: gold }}
                    >
                      {firstRole}
                    </p>
                    <h3
                      className="inv-display mt-1.5 text-[1.32rem] font-normal leading-[1.18] [overflow-wrap:anywhere]"
                      style={{ color: tokens.inkColor }}
                    >
                      {firstFullName}
                    </h3>
                    <span
                      aria-hidden
                      className="my-2.5 block h-px w-8"
                      style={{ backgroundColor: gold, opacity: 0.55 }}
                    />
                    {firstSpouse.person.parentNote && (
                      <p
                        className="text-[11px] leading-[1.65]"
                        style={{ color: tokens.mutedColor }}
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
                        className="inv-press mt-2 inline-flex max-w-full items-center gap-1 text-[10.5px] font-semibold"
                        style={{ color: gold }}
                      >
                        <AtSign size={10} className="shrink-0" aria-hidden />
                        <span className="truncate">{formatIg(firstSpouse.person.instagram)}</span>
                      </a>
                    )}
                  </SpringReveal>
                </div>

                {/* BARIS BAWAH: Kiri (44%) Bio Rata Kanan · Kanan (56%) Potret Bersih + Ampersand Emas */}
                <div className="relative z-20 -mt-4 grid grid-cols-[minmax(0,44fr)_minmax(0,56fr)] items-center gap-3.5">
                  <div
                    aria-hidden
                    className="pointer-events-none absolute -top-[26px] left-1/2 z-30 -translate-x-1/2 select-none"
                  >
                    <span
                      className="inv-heading block text-[60px] italic font-light leading-none drop-shadow-[0_6px_14px_rgb(0_0_0/0.65)]"
                      style={{ color: gold }}
                    >
                      &amp;
                    </span>
                  </div>

                  <SpringReveal scrollContainerRef={scrollContainerRef} delay={0.18} className="pt-5 text-right">
                    <p
                      className="text-[9.5px] font-bold uppercase tracking-[0.22em]"
                      style={{ color: gold }}
                    >
                      {secondRole}
                    </p>
                    <h3
                      className="inv-display mt-1.5 text-[1.32rem] font-normal leading-[1.18] [overflow-wrap:anywhere]"
                      style={{ color: tokens.inkColor }}
                    >
                      {secondFullName}
                    </h3>
                    <span
                      aria-hidden
                      className="my-2.5 ml-auto block h-px w-8"
                      style={{ backgroundColor: gold, opacity: 0.55 }}
                    />
                    {secondSpouse.person.parentNote && (
                      <p
                        className="text-[11px] leading-[1.65]"
                        style={{ color: tokens.mutedColor }}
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
                        className="inv-press mt-2 inline-flex max-w-full items-center justify-end gap-1 text-[10.5px] font-semibold"
                        style={{ color: gold }}
                      >
                        <AtSign size={10} className="shrink-0" aria-hidden />
                        <span className="truncate">{formatIg(secondSpouse.person.instagram)}</span>
                      </a>
                    )}
                  </SpringReveal>

                  <SpringReveal scrollContainerRef={scrollContainerRef} delay={0.14} className="relative">
                    <div
                      aria-hidden
                      className="pointer-events-none absolute inset-0 -translate-x-1.5 -translate-y-1.5 border"
                      style={{ borderColor: `color-mix(in srgb, ${gold} 42%, transparent)` }}
                    />
                    <div
                      className="relative aspect-[3/4] w-full overflow-hidden border bg-[#111412]"
                      style={{ borderColor: tokens.borderColor }}
                    >
                      <img
                        src={secondPhoto}
                        alt={secondFullName}
                        loading="lazy"
                        className="h-full w-full object-cover object-[50%_28%]"
                      />
                    </div>
                  </SpringReveal>
                </div>
              </div>
            ) : (
              /* Mode Tanpa Foto Profil: Plakat Tipografi Obsidian & Emas yang Simetris */
              <div className="mx-auto max-w-[340px] space-y-5 text-center">
                {[
                  { spouse: firstSpouse, fullName: firstFullName, role: firstRole, igUrl: firstIgUrl, delay: 0 },
                  { spouse: secondSpouse, fullName: secondFullName, role: secondRole, igUrl: secondIgUrl, delay: 0.14 },
                ].map((entry, idx) => (
                  <div key={entry.spouse.role}>
                    {idx === 1 && (
                      <div className="my-4 flex items-center justify-center gap-4" aria-hidden>
                        <span className="h-px w-10" style={{ backgroundColor: gold, opacity: 0.35 }} />
                        <span className="inv-heading text-4xl italic font-light" style={{ color: gold }}>
                          &amp;
                        </span>
                        <span className="h-px w-10" style={{ backgroundColor: gold, opacity: 0.35 }} />
                      </div>
                    )}
                    <SpringReveal scrollContainerRef={scrollContainerRef} delay={entry.delay}>
                      <div
                        className="rounded-2xl border px-5 py-6"
                        style={{
                          borderColor: tokens.borderColor,
                          backgroundColor: '#111412',
                        }}
                      >
                        <p
                          className="text-[9.5px] font-bold uppercase tracking-[0.24em]"
                          style={{ color: gold }}
                        >
                          {entry.role}
                        </p>
                        <h3
                          className="inv-display mt-2 text-2xl font-normal leading-snug [overflow-wrap:anywhere]"
                          style={{ color: tokens.inkColor }}
                        >
                          {entry.fullName}
                        </h3>
                        <span
                          aria-hidden
                          className="mx-auto my-3 block h-px w-10"
                          style={{ backgroundColor: gold, opacity: 0.45 }}
                        />
                        {entry.spouse.person.parentNote && (
                          <p
                            className="text-xs leading-relaxed"
                            style={{ color: tokens.mutedColor }}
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
                            className="inv-press mt-2.5 inline-flex items-center gap-1 text-[11px] font-semibold"
                            style={{ color: gold }}
                          >
                            <AtSign size={10} className="shrink-0" aria-hidden />
                            <span>{formatIg(entry.spouse.person.instagram)}</span>
                          </a>
                        )}
                      </div>
                    </SpringReveal>
                  </div>
                ))}
              </div>
            )}
          </section>
        )
      }

      /* ---------------- COUNTDOWN: Full-Bleed Reception Photo + Sculpted Obsidian Bar ---------------- */
      case 'countdown':
        return (
          <section className="relative my-4 overflow-hidden border-y" style={{ borderColor: tokens.borderColor }}>
            <img
              src={SHOWCASE.secondary}
              alt="Suasana resepsi keemasan"
              loading="lazy"
              className="absolute inset-0 h-full w-full object-cover object-center"
            />
            <div
              aria-hidden
              className="absolute inset-0"
              style={{
                background:
                  'linear-gradient(180deg, rgb(9 11 10 / 0.84) 0%, rgb(16 14 10 / 0.78) 50%, rgb(9 11 10 / 0.9) 100%)',
              }}
            />

            <div className="relative z-10 px-6 py-14 text-center">
              <p
                className="text-[10px] font-bold uppercase tracking-[0.28em]"
                style={{ color: gold }}
              >
                Hitung Mundur
              </p>
              <h2
                className="inv-display mb-7 mt-1.5 text-3xl font-normal"
                style={{ color: tokens.inkColor }}
              >
                {config.countdown.heading}
              </h2>
              <div
                className="rounded-2xl border px-3 py-6"
                style={{
                  backgroundColor: 'rgb(9 11 10 / 0.72)',
                  borderColor: tokens.borderColor,
                }}
              >
                <CountdownBlock
                  config={config}
                  tokens={tokens}
                  editMode={editMode}
                  variant="royal-obsidian"
                />
              </div>
            </div>
          </section>
        )

      /* ---------------- SCHEDULES: Sleek Smoked-Bronze Showcase ---------------- */
      case 'schedules': {
        const hasAny = config.schedules.akad.enabled || config.schedules.resepsi.enabled
        if (!hasAny && !editMode) return null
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
          <section className="px-5 py-12">
            <div className="mb-7 text-center">
              <span className="inv-script text-3xl" style={{ color: gold }}>
                Save the Date
              </span>
              <h2
                className="inv-display mt-0.5 text-3xl font-normal"
                style={{ color: tokens.inkColor }}
              >
                Rangkaian Acara
              </h2>
              <GoldHairlineRule gold={gold} />
            </div>

            <div className="space-y-4">
              {config.schedules.akad.enabled && (
                <SpringReveal scrollContainerRef={scrollContainerRef}>
                  <ScheduleCard
                    item={config.schedules.akad}
                    tokens={tokens}
                    editMode={editMode}
                    indexLabel="01 · AKAD"
                    hideMapsButton={config.schedules.showMap}
                  />
                </SpringReveal>
              )}
              {config.schedules.resepsi.enabled && (
                <SpringReveal scrollContainerRef={scrollContainerRef} delay={0.08}>
                  <ScheduleCard
                    item={config.schedules.resepsi}
                    tokens={tokens}
                    editMode={editMode}
                    indexLabel="02 · RESEPSI"
                    hideMapsButton={config.schedules.showMap}
                  />
                </SpringReveal>
              )}
            </div>

            {config.schedules.showMap && mapLocations.length > 0 && (
              <SpringReveal scrollContainerRef={scrollContainerRef} delay={0.12} className="mt-6">
                <StylizedVenueMap
                  locations={mapLocations}
                  variant="keraton"
                  tokens={tokens}
                  editMode={editMode}
                  reducedMotion={reducedMotion}
                />
              </SpringReveal>
            )}

            {config.schedules.dressCode && (
              <div
                className="mt-4 rounded-2xl border px-4 py-3.5 text-center"
                style={{
                  backgroundColor: tokens.accentSoftBg,
                  borderColor: tokens.borderColor,
                }}
              >
                <p
                  className="text-[10px] font-bold uppercase tracking-[0.22em]"
                  style={{ color: gold }}
                >
                  Busana / Dress Code
                </p>
                <p className="mt-1 text-xs font-semibold" style={{ color: tokens.inkColor }}>
                  {config.schedules.dressCode}
                </p>
              </div>
            )}
          </section>
        )
      }

      /* ---------------- VIDEO: Letterboxed Dark Cinema Stage ---------------- */
      case 'video':
        return (
          <section className="px-5 py-10">
            <div className="mb-5 text-center">
              <p
                className="text-[10px] font-bold uppercase tracking-[0.26em]"
                style={{ color: gold }}
              >
                Wedding Film
              </p>
              <h2 className="inv-display mt-1 text-3xl font-normal" style={{ color: tokens.inkColor }}>
                {config.video.heading}
              </h2>
              {config.video.caption && (
                <p className="mt-1.5 text-xs leading-relaxed" style={{ color: tokens.mutedColor }}>
                  {config.video.caption}
                </p>
              )}
            </div>
            <div
              className="rounded-2xl border p-2"
              style={{ borderColor: tokens.borderColor, backgroundColor: '#0E1110' }}
            >
              <VideoBlock
                config={config}
                videoMode={videoMode}
                tokens={tokens}
                editMode={editMode}
                fallbackPoster={SHOWCASE.secondary}
              />
            </div>
          </section>
        )

      /* ---------------- STORY: Cinematic Chapters ---------------- */
      case 'story':
        if (config.story.items.length === 0 && !editMode) return null
        return (
          <section className="px-5 py-12">
            <div className="mb-7 text-center">
              <span className="inv-script text-3xl" style={{ color: gold }}>
                Our Journey
              </span>
              <h2 className="inv-display mt-0.5 text-3xl font-normal" style={{ color: tokens.inkColor }}>
                {config.story.heading}
              </h2>
            </div>

            <div className="space-y-5">
              {config.story.items.map((item, idx) => {
                const photo =
                  sanitizeAssetUrl(item.photoUrl) ||
                  SHOWCASE.storyPhotos[idx % SHOWCASE.storyPhotos.length]
                return (
                  <SpringReveal key={item.id} scrollContainerRef={scrollContainerRef} delay={idx * 0.05}>
                    <article
                      className="overflow-hidden rounded-[20px] border"
                      style={{
                        backgroundColor: tokens.surfaceBg,
                        borderColor: tokens.borderColor,
                      }}
                    >
                      <div className="relative aspect-[16/10] w-full overflow-hidden">
                        <img
                          src={photo}
                          alt={item.title || 'Momen kisah'}
                          loading="lazy"
                          className="h-full w-full object-cover object-[50%_30%]"
                        />
                        <div
                          aria-hidden
                          className="absolute inset-0"
                          style={{
                            background:
                              'linear-gradient(180deg, transparent 42%, rgb(20 23 21 / 0.95) 100%)',
                          }}
                        />
                        {item.year && (
                          <span
                            className="absolute right-3 top-3 rounded-full border px-3 py-0.5 font-mono text-[10px] font-bold tracking-[0.16em]"
                            style={{
                              backgroundColor: 'rgb(9 11 10 / 0.78)',
                              borderColor: tokens.borderColor,
                              color: gold,
                            }}
                          >
                            {item.year}
                          </span>
                        )}
                      </div>
                      <div className="px-5 pb-5 pt-2">
                        <h3
                          className="inv-display text-xl font-normal"
                          style={{ color: tokens.inkColor }}
                        >
                          {item.title}
                        </h3>
                        {item.narrative && (
                          <p
                            className="mt-1.5 text-xs leading-relaxed"
                            style={{ color: tokens.mutedColor }}
                          >
                            {item.narrative}
                          </p>
                        )}
                      </div>
                    </article>
                  </SpringReveal>
                )
              })}
            </div>
          </section>
        )

      /* ---------------- GALLERY: Razor-Sharp Borderless Flush Art-Book Collage ---------------- */
      case 'gallery':
        return (
          <section className="px-4 py-12">
            <div className="mb-6 px-2 text-center">
              <p
                className="text-[10px] font-bold uppercase tracking-[0.28em]"
                style={{ color: gold }}
              >
                Galeri Eksklusif
              </p>
              <h2 className="inv-display mt-1 text-3xl font-normal" style={{ color: tokens.inkColor }}>
                {config.gallery.heading}
              </h2>
              <span
                aria-hidden
                className="mx-auto mt-3 block h-px w-12"
                style={{ backgroundColor: gold, opacity: 0.45 }}
              />
              {config.gallery.subtitle && (
                <p className="mt-2.5 text-xs" style={{ color: tokens.mutedColor }}>
                  {config.gallery.subtitle}
                </p>
              )}
            </div>
            <InvitationGalleryGrid
              photos={galleryPhotos}
              tokens={tokens}
              editMode={editMode}
              variant="royal"
              previewInStudio={previewInStudio}
            />
            {!editMode && (
              <p
                className="mt-4 text-center text-[10px] font-semibold uppercase tracking-[0.22em]"
                style={{ color: tokens.mutedColor, opacity: 0.72 }}
              >
                Ketuk foto untuk melihat layar penuh
              </p>
            )}
          </section>
        )

      /* ---------------- VIP GOLD BOARDING-PASS QR + UNIFIED ALBUM ACARA STUB ---------------- */
      case 'qr':
        return (
          <section className="px-5 py-10">
            <SpringReveal scrollContainerRef={scrollContainerRef}>
              <QrAccessCardBlock
                config={config}
                guest={guest}
                eventName={eventName}
                tokens={tokens}
                editMode={editMode}
                albumHref={albumHref}
                showAlbumStub={mergeAlbumIntoQr && (Boolean(albumHref) || editMode)}
                onSelectAlbumInStudio={() => onSelectTarget?.('album')}
                onSubmitRsvp={onSubmitRsvp}
              />
            </SpringReveal>
          </section>
        )

      /* ---------------- ALBUM ACARA SPOTLIGHT (Fallback Mandiri Jika QR Disembunyikan) ---------------- */
      case 'album':
        if (mergeAlbumIntoQr) return null
        if (!albumHref && !editMode) return null
        return (
          <section className="px-5 py-6">
            <AlbumAcaraBlock
              config={config}
              albumHref={albumHref}
              tokens={tokens}
              editMode={editMode}
            />
          </section>
        )

      /* ---------------- COLLAPSIBLE E-GIFT DRAWER ---------------- */
      case 'gift':
        return (
          <section className="px-5 py-8">
            <div className="mb-4 text-center">
              <span className="inv-script text-3xl" style={{ color: gold }}>
                Wedding Gift
              </span>
              <h2 className="inv-display mt-0.5 text-3xl font-normal" style={{ color: tokens.inkColor }}>
                {config.gift.heading}
              </h2>
            </div>
            <GiftBlock config={config} tokens={tokens} editMode={editMode} collapsible />
          </section>
        )

      /* ---------------- THREADED UCAPAN & DOA ---------------- */
      case 'wishes':
        return (
          <section className="px-5 pb-10 pt-7">
            <WishesBlock
              config={config}
              guest={guest}
              wishes={wishes}
              wishesLoading={wishesLoading}
              onSubmitWish={onSubmitWish}
              tokens={tokens}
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
          backgroundColor: containedInStage ? '#090B0A' : '#050606',
          color: tokens.inkColor,
        }}
      >
        <div
          className={`relative mx-auto w-full overflow-x-clip ${
            !isOpened && containedInStage
              ? 'h-full max-w-none'
              : containedInStage
                ? 'min-h-full max-w-none'
                : 'min-h-[100dvh] max-w-[460px] border-x shadow-soft'
          }`}
          style={{ backgroundColor: '#090B0A', borderColor: tokens.borderColor }}
        >
          {/* ==================== OPTIONAL 2.5D DROP-IN LAYERS (PROGRESSIVE) ==================== */}
          {!failedAssets.bgTexture && (
            <img
              src={assetUrls.bgTexture}
              alt=""
              aria-hidden
              onLoad={() => markLoaded('bgTexture')}
              onError={() => markFailed('bgTexture')}
              className={`pointer-events-none absolute inset-0 z-0 h-full w-full object-cover ${
                loadedAssets.bgTexture ? 'opacity-25' : 'opacity-0'
              }`}
            />
          )}
          {!failedAssets.topArch && (
            <img
              src={assetUrls.topArch}
              alt=""
              aria-hidden
              onLoad={() => markLoaded('topArch')}
              onError={() => markFailed('topArch')}
              className={`pointer-events-none absolute inset-x-0 top-0 z-20 w-full object-contain ${
                loadedAssets.topArch ? 'block' : 'hidden'
              }`}
            />
          )}
          {!failedAssets.sideLeft && (
            <img
              src={assetUrls.sideLeft}
              alt=""
              aria-hidden
              onLoad={() => markLoaded('sideLeft')}
              onError={() => markFailed('sideLeft')}
              className={`pointer-events-none absolute inset-y-0 left-0 z-20 w-7 object-cover object-left ${
                loadedAssets.sideLeft ? 'block' : 'hidden'
              }`}
            />
          )}
          {!failedAssets.sideRight && (
            <img
              src={assetUrls.sideRight}
              alt=""
              aria-hidden
              onLoad={() => markLoaded('sideRight')}
              onError={() => markFailed('sideRight')}
              className={`pointer-events-none absolute inset-y-0 right-0 z-20 w-7 object-cover object-right ${
                loadedAssets.sideRight ? 'block' : 'hidden'
              }`}
            />
          )}
          {!reducedMotion && !failedAssets.motionOverlay && isOpened && (
            <video
              src={assetUrls.motionOverlay}
              autoPlay
              loop
              muted
              playsInline
              aria-hidden
              onCanPlay={() => markLoaded('motionOverlay')}
              onError={() => markFailed('motionOverlay')}
              className={`pointer-events-none ${
                containedInStage
                  ? 'absolute inset-0 h-full w-full'
                  : 'fixed inset-0 mx-auto h-dvh w-full max-w-[460px]'
              } z-30 object-cover ${
                loadedAssets.motionOverlay ? 'opacity-60' : 'opacity-0'
              }`}
            />
          )}

          {/* ==================== CINEMATIC PRISTINE OPENING COVER (UNBROKEN PHOTO, FACE-SAFE) ==================== */}
          <AnimatePresence>
            {!isOpened && (
              <motion.div
                ref={coverStageRef}
                key="keraton-curtain-stage"
                initial={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{
                  duration: reducedMotion ? REDUCED_MOTION_DURATION : CURTAIN_OPEN_DURATION,
                  ease: CEREMONIAL_EASE,
                }}
                style={
                  containedInStage && frozenCoverHeight
                    ? { height: `${frozenCoverHeight}px` }
                    : undefined
                }
                className={`${
                  containedInStage
                    ? 'absolute inset-x-0 top-0 h-full w-full'
                    : 'fixed inset-0 mx-auto h-[100svh] w-full max-w-[460px]'
                } z-50 flex flex-col justify-between overflow-hidden bg-[#090B0A]`}
              >
                {/* Satu Fotografi Penuh Utuh (tampil instan pada frame 1 + 28s slow breathing) */}
                <motion.div
                  aria-hidden
                  initial={reducedMotion ? { opacity: 1 } : { opacity: 0.88, scale: 1.04 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={
                    reducedMotion
                      ? { opacity: 0 }
                      : {
                          opacity: 0,
                          scale: 1.04,
                          transition: { duration: CURTAIN_OPEN_DURATION, ease: CEREMONIAL_EASE },
                        }
                  }
                  transition={{
                    duration: reducedMotion ? REDUCED_MOTION_DURATION : COVER_ENTRANCE_DURATION,
                    ease: CEREMONIAL_EASE,
                  }}
                  className="pointer-events-none absolute inset-0"
                >
                  <AmbientHeroMedia
                    mediaType={config.cover.heroMediaType}
                    videoUrl={config.cover.heroVideoUrl}
                    posterUrl={heroUrl}
                    decorative
                    reducedMotion={reducedMotion}
                    eager={previewInStudio}
                    className={reducedMotion ? '' : 'inv-ken-burns'}
                  />
                  {/* Scrim Adaptif — kanopi atas & dasar bawah pekat, wajah tengah 100% terang & bebas teks */}
                  <div
                    className="absolute inset-0"
                    style={{ background: coverScrimGradient }}
                  />
                </motion.div>

                {/* Bingkai Sayap Teater Tipis di Tepi Luar (terbuka keluar seremonial 1.25s saat Buka Undangan) */}
                <motion.div
                  aria-hidden
                  initial={{ x: '0%' }}
                  exit={{ x: '-100%' }}
                  transition={{
                    duration: reducedMotion ? REDUCED_MOTION_DURATION : CURTAIN_OPEN_DURATION,
                    ease: CEREMONIAL_EASE,
                  }}
                  className="pointer-events-none absolute inset-y-0 left-0 z-10 w-3 border-r"
                  style={{
                    backgroundColor: 'rgb(9 11 10 / 0.55)',
                    borderColor: `color-mix(in srgb, ${gold} 36%, transparent)`,
                  }}
                />
                <motion.div
                  aria-hidden
                  initial={{ x: '0%' }}
                  exit={{ x: '100%' }}
                  transition={{
                    duration: reducedMotion ? REDUCED_MOTION_DURATION : CURTAIN_OPEN_DURATION,
                    ease: CEREMONIAL_EASE,
                  }}
                  className="pointer-events-none absolute inset-y-0 right-0 z-10 w-3 border-l"
                  style={{
                    backgroundColor: 'rgb(9 11 10 / 0.55)',
                    borderColor: `color-mix(in srgb, ${gold} 36%, transparent)`,
                  }}
                />

                {/* Architectural Gold Corner Framing & Floating Ambient Gold Dust */}
                <motion.div
                  aria-hidden
                  exit={{ opacity: 0 }}
                  transition={{
                    duration: reducedMotion ? REDUCED_MOTION_DURATION : CURTAIN_OPEN_DURATION * 0.6,
                    ease: CEREMONIAL_EASE,
                  }}
                  className="pointer-events-none absolute inset-0 z-10"
                >
                  <GoldCornerFrame gold={gold} />
                  {!reducedMotion &&
                    GOLD_DUST_PARTICLES.map((p) => (
                      <span
                        key={p.id}
                        className="inv-gold-dust absolute rounded-full"
                        style={
                          {
                            left: p.left,
                            top: p.top,
                            width: p.size,
                            height: p.size,
                            backgroundColor: gold,
                            '--dust-dur': p.dur,
                            '--dust-delay': p.delay,
                          } as CSSProperties
                        }
                      />
                    ))}
                </motion.div>

                {/* Komposisi Aman-Wajah dengan Stagger Seremonial (~2.2s bloom) */}
                <motion.div
                  exit={{ opacity: 0, scale: 0.96 }}
                  transition={{
                    duration: reducedMotion ? REDUCED_MOTION_DURATION : CURTAIN_OPEN_DURATION * 0.65,
                    ease: CEREMONIAL_EASE,
                  }}
                  className="relative z-20 flex h-full flex-col justify-between px-8 pb-[max(2rem,env(safe-area-inset-bottom))] pt-[max(2.35rem,env(safe-area-inset-top))] text-center"
                >
                  {/* Atas: Eyebrow + Nama Mempelai + Tanggal di Kanopi Atas (bebas wajah) */}
                  <div
                    className="flex flex-col items-center"
                    style={{ textShadow: '0 2px 14px rgb(0 0 0 / 0.65)' }}
                  >
                    <motion.span
                      initial={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 16 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{
                        duration: reducedMotion ? REDUCED_MOTION_DURATION : COVER_ITEM_DURATION,
                        delay: reducedMotion ? 0 : COVER_STAGGER.eyebrow,
                        ease: CEREMONIAL_EASE,
                      }}
                      className="inline-flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.28em]"
                      style={{ color: gold }}
                    >
                      <Crown size={12} aria-hidden />
                      <span>{config.cover.eyebrow}</span>
                    </motion.span>

                    <motion.div
                      initial={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 22 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{
                        duration: reducedMotion ? REDUCED_MOTION_DURATION : COVER_ITEM_DURATION,
                        delay: reducedMotion ? 0 : COVER_STAGGER.title,
                        ease: CEREMONIAL_EASE,
                      }}
                    >
                      {couplePair ? (
                        <h1
                          className={`inv-display mt-2 font-normal leading-[1.04] text-[#F5EFE4] ${
                            isLongCoverTitle
                              ? previewInStudio
                                ? 'text-[1.95rem]'
                                : 'text-[2.25rem]'
                              : previewInStudio
                                ? 'text-[2.4rem]'
                                : 'text-[2.85rem]'
                          }`}
                        >
                          {couplePair[0]}{' '}
                          <span className="italic font-light" style={{ color: gold }}>
                            &amp;
                          </span>{' '}
                          {couplePair[1]}
                        </h1>
                      ) : (
                        <h1
                          className={`inv-display mt-2 font-normal leading-tight text-[#F5EFE4] ${
                            previewInStudio ? 'text-[2rem]' : 'text-[2.4rem]'
                          }`}
                        >
                          {config.cover.title}
                        </h1>
                      )}
                    </motion.div>

                    <motion.div
                      initial={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 16 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{
                        duration: reducedMotion ? REDUCED_MOTION_DURATION : COVER_ITEM_DURATION,
                        delay: reducedMotion ? 0 : COVER_STAGGER.date,
                        ease: CEREMONIAL_EASE,
                      }}
                      className="mt-2.5 flex items-center justify-center gap-2.5"
                    >
                      <span
                        aria-hidden
                        className="h-px w-7"
                        style={{ backgroundColor: gold, opacity: 0.6 }}
                      />
                      <p
                        className="text-[10.5px] font-semibold uppercase tracking-[0.24em]"
                        style={{ color: gold }}
                      >
                        {config.cover.dateLabel}
                      </p>
                      <span
                        aria-hidden
                        className="h-px w-7"
                        style={{ backgroundColor: gold, opacity: 0.6 }}
                      />
                    </motion.div>
                  </div>

                  {/* Bawah: Lencana Musik Opsional + Kartu Tamu + Tombol Buka Undangan */}
                  <div className="flex flex-col items-center space-y-3">
                    {audio.hasAudio && (
                      <motion.div
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        transition={{
                          duration: reducedMotion ? REDUCED_MOTION_DURATION : COVER_ITEM_DURATION,
                          delay: reducedMotion ? 0 : COVER_STAGGER.music,
                          ease: CEREMONIAL_EASE,
                        }}
                      >
                        <CoverMusicBadge
                          title={config.music.title}
                          hasAudio={audio.hasAudio}
                          playing={audio.playing}
                          onToggle={audio.toggle}
                          tokens={tokens}
                        />
                      </motion.div>
                    )}

                    <motion.div
                      initial={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 18 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{
                        duration: reducedMotion ? REDUCED_MOTION_DURATION : COVER_ITEM_DURATION,
                        delay: reducedMotion ? 0 : COVER_STAGGER.guestCard,
                        ease: CEREMONIAL_EASE,
                      }}
                      className="w-full max-w-[272px] rounded-2xl border px-4 py-2.5"
                      style={{
                        backgroundColor: 'rgb(14 17 16 / 0.88)',
                        borderColor: tokens.borderColor,
                      }}
                    >
                      <p
                        className="text-[9.5px] font-bold uppercase tracking-[0.22em]"
                        style={{ color: gold }}
                      >
                        Kepada Yth. Tamu Kehormatan
                      </p>
                      <p className="mt-0.5 text-sm font-semibold text-[#F5EFE4] [overflow-wrap:anywhere]">
                        {guestLabel}
                      </p>
                    </motion.div>

                    <motion.button
                      type="button"
                      onClick={handleOpenCurtain}
                      initial={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 18 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{
                        duration: reducedMotion ? REDUCED_MOTION_DURATION : COVER_ITEM_DURATION,
                        delay: reducedMotion ? 0 : COVER_STAGGER.cta,
                        ease: CEREMONIAL_EASE,
                      }}
                      className="inv-press inline-flex min-h-[46px] min-w-[220px] items-center justify-center rounded-full border px-8 text-[11px] font-bold uppercase tracking-[0.18em] shadow-soft"
                      style={{
                        backgroundColor: gold,
                        borderColor: gold,
                        color: '#090B0A',
                      }}
                    >
                      {config.cover.openButtonLabel}
                    </motion.button>
                  </div>
                </motion.div>
              </motion.div>
            )}
          </AnimatePresence>

          {/* ==================== OPENED 2.5D PARALLAX STAGE ==================== */}
          {isOpened && (
            <div className="relative z-10">
              <KeratonInteriorHero
                config={config}
                heroUrl={heroUrl}
                gold={gold}
                couplePair={couplePair}
                isLongCoverTitle={isLongCoverTitle}
                heroScrimGradient={heroScrimGradient}
                previewInStudio={previewInStudio}
                isDesktopStage={isDesktopStage}
                editMode={editMode}
                reducedMotion={reducedMotion}
                selected={editMode && selectedTarget === 'cover'}
                onSelect={() => onSelectTarget?.('cover')}
                scrollContainerRef={scrollContainerRef}
              />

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

            {/* Luxury Footer */}
            <footer className="relative px-6 pb-[max(3.5rem,calc(env(safe-area-inset-bottom)+2.5rem))] pt-12 text-center">
              <span className="inv-script text-4xl" style={{ color: gold }}>
                With Love
              </span>
              <p
                className="inv-display mt-1 text-3xl font-normal"
                style={{ color: tokens.inkColor }}
              >
                {config.cover.title}
              </p>
              <p className="mx-auto mt-2 max-w-[290px] text-xs leading-relaxed" style={{ color: tokens.mutedColor }}>
                Kehadiran dan doa restu Anda menyempurnakan malam penuh kebahagiaan kami.
              </p>
              <p
                className="mt-6 text-[9.5px] font-bold uppercase tracking-[0.28em]"
                style={{ color: gold, opacity: 0.6 }}
              >
                NERO KERATON ROYAL
              </p>
            </footer>

            {/* Optional 2.5D Bottom Ornament Drop-in */}
            {!failedAssets.bottomOrnament && (
              <img
                src={assetUrls.bottomOrnament}
                alt=""
                aria-hidden
                onLoad={() => markLoaded('bottomOrnament')}
                onError={() => markFailed('bottomOrnament')}
                className={`pointer-events-none mx-auto w-full object-contain ${
                  loadedAssets.bottomOrnament ? 'block' : 'hidden'
                }`}
              />
            )}
            </div>
          )}

          {!isDesktopStage && (
            <FloatingMusicPill
              opened={isOpened}
              tokens={tokens}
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
