/**
 * Template Basic 2: Keraton Royal (`keraton-noir-25d`)
 * Sinematik Obsidian & Emas — tetap memakai ID internal `keraton-noir-25d` untuk kompatibilitas DB.
 *
 * Koreografi Seremonial 60fps:
 * - Pra-dekode gambar hero (cap 400ms) sebelum frame 1 koreografi sampul dimulai.
 * - Tirai teater 2-panel GPU CSS murni (`translate3d(-100%/+100%, 0, 0)`) tanpa scroll listener berat.
 * - Menunda mount seksi bawah lipatan sampai tirai selesai terbuka + `content-visibility: auto`.
 * - Satu `IntersectionObserver` bersama (`<CeremonialReveal>`) dengan ketukan modular 180–220ms.
 * - Mendukung penuh lapisan drop-in 2.5D `public/templates/keraton-noir-25d/*.webp` & `motion-overlay.webm`.
 */
import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { MotionConfig } from 'framer-motion'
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
  COVER_SEQUENCE_MS,
  CURTAIN_OPEN_MS,
  REDUCED_MOTION_MS,
  SECTION_BEAT_MS,
} from '../motion'
import {
  CeremonialReveal,
  useCurtainController,
  usePredecodedReady,
} from '../CeremonialReveal'
import {
  AlbumAcaraBlock,
  AmbientHeroMedia,
  CountdownBlock,
  CoverMusicBadge,
  EditableSectionFrame,
  FloatingMusicPill,
  GiftBlock,
  InvitationGalleryGrid,
  QrAccessCardBlock,
  ScheduleCard,
  splitCouplePair,
  StylizedVenueMap,
  useInvitationAudio,
  usePrefersReducedMotion,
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
      <span className="h-1.5 w-1.5 rotate-45" style={{ backgroundColor: gold, opacity: 0.9 }} />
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
  instantIntro,
  reducedMotion,
  selected,
  onSelect,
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
  instantIntro: boolean
  reducedMotion: boolean
  selected: boolean
  onSelect?: () => void
}) {
  return (
    <div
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
      <CeremonialReveal
        tier="ornament"
        trigger="mount"
        delayMs={0}
        durationMs={COVER_SEQUENCE_MS.media.durationMs}
        y={0}
        scale={1.03}
        instant={instantIntro}
        reducedMotion={reducedMotion}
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
      </CeremonialReveal>
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0"
        style={{ background: heroScrimGradient }}
      />
      <CeremonialReveal
        tier="ornament"
        trigger="mount"
        delayMs={220}
        durationMs={1400}
        y={0}
        scale={1.02}
        instant={instantIntro}
        reducedMotion={reducedMotion}
        className="pointer-events-none absolute inset-0 z-20"
      >
        <GoldCornerFrame gold={gold} />
      </CeremonialReveal>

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
      <CeremonialReveal
        tier="heading"
        trigger="mount"
        delayMs={380}
        durationMs={1250}
        instant={instantIntro}
        reducedMotion={reducedMotion}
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
      </CeremonialReveal>

      {/* Dasar Bawah: Hanya Pengantar Singkat & Petunjuk Gulir */}
      <CeremonialReveal
        tier="detail"
        trigger="mount"
        delayMs={620}
        durationMs={1050}
        instant={instantIntro}
        reducedMotion={reducedMotion}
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
      </CeremonialReveal>
    </div>
  )
}

export default function KeratonNoir25dTemplate(props: InvitationTemplateProps) {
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
  const [frozenCoverHeight, setFrozenCoverHeight] = useState<number | null>(null)
  const coverStageRef = useRef<HTMLDivElement>(null)

  // Deteksi progresif aset drop-in 2.5D (load/error hanya 1× saat mount)
  const [loadedAssets, setLoadedAssets] = useState<Record<string, boolean>>({})
  const [failedAssets, setFailedAssets] = useState<Record<string, boolean>>({})
  const reducedMotion = usePrefersReducedMotion()

  const audio = useInvitationAudio(config.music.audioUrl, config.music.enabled, audioController)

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
  const predecodeList = useMemo(() => [heroUrl], [heroUrl])
  const coverReady = usePredecodedReady(predecodeList, {
    skip: immediatelyOpened || previewInStudio || reducedMotion,
  })

  const curtain = useCurtainController({
    immediatelyOpened,
    reducedMotion,
    predecodeUrls: predecodeList,
    onUnlockAudio:
      config.music.enabled && config.music.autoplayOnOpen ? audio.unlockAndPlay : undefined,
    onOpenedChange,
  })

  const guestLabel = fullName(guest)
  const couplePair: [string, string] | null = useMemo(() => {
    const parsed = splitCouplePair(config.cover.title)
    if (parsed) return parsed
    const n1 = resolveSpouseNickName(orderedCouple[0].person)
    const n2 = resolveSpouseNickName(orderedCouple[1].person)
    return n1 && n2 ? [n1, n2] : null
  }, [config.cover.title, orderedCouple])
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
    curtain.openCover(() => {
      if (containedInStage && coverStageRef.current) {
        const h = coverStageRef.current.getBoundingClientRect().height
        if (h > 0) setFrozenCoverHeight(Math.round(h))
      }
    })
  }

  const formatIg = (raw: string) =>
    raw
      .replace(/^@/, '')
      .replace(/^https?:\/\/(www\.)?instagram\.com\//i, '')
      .replace(/\/$/, '')

  const curtainDurMs = reducedMotion ? REDUCED_MOTION_MS : CURTAIN_OPEN_MS

  const renderSectionContent = (id: InvitationSectionId) => {
    switch (id) {
      /* ---------------- QUOTE: Rising Luminous Band ---------------- */
      case 'quote':
        return (
          <section className="relative z-20 -mt-10 px-5 pb-8">
            <div
              className="relative overflow-hidden rounded-[22px] border px-6 py-9 text-center shadow-soft"
              style={{
                backgroundColor: '#111412',
                borderColor: tokens.borderColor,
              }}
            >
              <CeremonialReveal
                tier="ornament"
                y={8}
                scale={1}
                scaleX={0.82}
                origin="center"
                delayMs={SECTION_BEAT_MS.ornament}
                instant={editMode}
                reducedMotion={reducedMotion}
                scrollContainerRef={scrollContainerRef}
              >
                <GoldHairlineRule gold={gold} />
              </CeremonialReveal>
              <CeremonialReveal
                tier="heading"
                delayMs={SECTION_BEAT_MS.heading}
                instant={editMode}
                reducedMotion={reducedMotion}
                scrollContainerRef={scrollContainerRef}
                className="mt-4"
              >
                <blockquote
                  className="inv-heading text-[20px] font-light italic leading-[1.6]"
                  style={{ color: tokens.inkColor }}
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
                >
                  <p
                    className="mt-4 text-[10px] font-bold uppercase tracking-[0.24em]"
                    style={{ color: gold }}
                  >
                    {config.quote.source}
                  </p>
                </CeremonialReveal>
              )}
            </div>
          </section>
        )

      /* ---------------- COUPLE: Face-Safe Diagonal Obsidian Diptych ---------------- */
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
              <CeremonialReveal
                tier="heading"
                delayMs={SECTION_BEAT_MS.ornament}
                instant={editMode}
                reducedMotion={reducedMotion}
                scrollContainerRef={scrollContainerRef}
              >
                <span className="inv-script text-3xl" style={{ color: gold }}>
                  Sang Mempelai
                </span>
              </CeremonialReveal>
              <CeremonialReveal
                tier="ornament"
                y={6}
                scale={1}
                scaleX={0.8}
                origin="center"
                delayMs={SECTION_BEAT_MS.heading}
                instant={editMode}
                reducedMotion={reducedMotion}
                scrollContainerRef={scrollContainerRef}
              >
                <GoldHairlineRule gold={gold} />
              </CeremonialReveal>
              <CeremonialReveal
                tier="detail"
                delayMs={SECTION_BEAT_MS.content}
                instant={editMode}
                reducedMotion={reducedMotion}
                scrollContainerRef={scrollContainerRef}
              >
                <p
                  className="mx-auto mt-2 max-w-[306px] text-xs leading-relaxed"
                  style={{ color: tokens.mutedColor }}
                >
                  {config.couple.introNote}
                </p>
              </CeremonialReveal>
            </div>

            {showCouplePhotos ? (
              <div className="relative mx-auto max-w-[376px]">
                {/* BARIS ATAS: Kiri (56%) Potret Bersih · Kanan (44%) Bio Editorial */}
                <div className="relative z-10 grid grid-cols-[minmax(0,56fr)_minmax(0,44fr)] items-center gap-3.5">
                  <CeremonialReveal
                    tier="ornament"
                    y={16}
                    scale={1.03}
                    delayMs={SECTION_BEAT_MS.ornament}
                    instant={editMode}
                    reducedMotion={reducedMotion}
                    scrollContainerRef={scrollContainerRef}
                    className="relative"
                  >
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
                        decoding="async"
                        className="h-full w-full object-cover object-[50%_28%]"
                      />
                    </div>
                  </CeremonialReveal>

                  <CeremonialReveal
                    tier="detail"
                    delayMs={SECTION_BEAT_MS.heading}
                    instant={editMode}
                    reducedMotion={reducedMotion}
                    scrollContainerRef={scrollContainerRef}
                    className="pb-5 text-left"
                  >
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
                  </CeremonialReveal>
                </div>

                {/* BARIS BAWAH: Kiri (44%) Bio Rata Kanan · Kanan (56%) Potret Bersih + Ampersand Emas */}
                <div className="relative z-20 -mt-4 grid grid-cols-[minmax(0,44fr)_minmax(0,56fr)] items-center gap-3.5">
                  <div
                    aria-hidden
                    className="pointer-events-none absolute -top-[26px] left-1/2 z-30 -translate-x-1/2 select-none"
                  >
                    <CeremonialReveal
                      tier="ornament"
                      y={8}
                      scale={1.04}
                      delayMs={SECTION_BEAT_MS.heading}
                      instant={editMode}
                      reducedMotion={reducedMotion}
                      scrollContainerRef={scrollContainerRef}
                    >
                      <span
                        className="inv-heading block text-[60px] italic font-light leading-none"
                        style={{
                          color: gold,
                          textShadow: '0 6px 14px rgb(0 0 0 / 0.65)',
                        }}
                      >
                        &amp;
                      </span>
                    </CeremonialReveal>
                  </div>

                  <CeremonialReveal
                    tier="detail"
                    delayMs={SECTION_BEAT_MS.content}
                    instant={editMode}
                    reducedMotion={reducedMotion}
                    scrollContainerRef={scrollContainerRef}
                    className="pt-5 text-right"
                  >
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
                  </CeremonialReveal>

                  <CeremonialReveal
                    tier="ornament"
                    y={16}
                    scale={1.03}
                    delayMs={SECTION_BEAT_MS.heading}
                    instant={editMode}
                    reducedMotion={reducedMotion}
                    scrollContainerRef={scrollContainerRef}
                    className="relative"
                  >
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
                        decoding="async"
                        className="h-full w-full object-cover object-[50%_28%]"
                      />
                    </div>
                  </CeremonialReveal>
                </div>
              </div>
            ) : (
              <div className="mx-auto max-w-[340px] space-y-5 text-center">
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
                      <div className="my-4 flex items-center justify-center gap-4" aria-hidden>
                        <span
                          className="h-px w-10"
                          style={{ backgroundColor: gold, opacity: 0.35 }}
                        />
                        <span
                          className="inv-heading text-4xl italic font-light"
                          style={{ color: gold }}
                        >
                          &amp;
                        </span>
                        <span
                          className="h-px w-10"
                          style={{ backgroundColor: gold, opacity: 0.35 }}
                        />
                      </div>
                    )}
                    <CeremonialReveal
                      tier="detail"
                      delayMs={entry.delayMs}
                      instant={editMode}
                      reducedMotion={reducedMotion}
                      scrollContainerRef={scrollContainerRef}
                    >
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
                    </CeremonialReveal>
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
          <section
            className="relative my-4 overflow-hidden border-y"
            style={{ borderColor: tokens.borderColor }}
          >
            <img
              src={SHOWCASE.secondary}
              alt="Suasana resepsi keemasan"
              loading="lazy"
              decoding="async"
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
              <CeremonialReveal
                tier="detail"
                delayMs={SECTION_BEAT_MS.ornament}
                instant={editMode}
                reducedMotion={reducedMotion}
                scrollContainerRef={scrollContainerRef}
              >
                <p
                  className="text-[10px] font-bold uppercase tracking-[0.28em]"
                  style={{ color: gold }}
                >
                  Hitung Mundur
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
                  className="inv-display mb-7 mt-1.5 text-3xl font-normal"
                  style={{ color: tokens.inkColor }}
                >
                  {config.countdown.heading}
                </h2>
              </CeremonialReveal>
              <CeremonialReveal
                tier="detail"
                delayMs={SECTION_BEAT_MS.content}
                instant={editMode}
                reducedMotion={reducedMotion}
                scrollContainerRef={scrollContainerRef}
              >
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
              </CeremonialReveal>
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
              <CeremonialReveal
                tier="detail"
                delayMs={SECTION_BEAT_MS.ornament}
                instant={editMode}
                reducedMotion={reducedMotion}
                scrollContainerRef={scrollContainerRef}
              >
                <span className="inv-script text-3xl" style={{ color: gold }}>
                  Save the Date
                </span>
              </CeremonialReveal>
              <CeremonialReveal
                tier="heading"
                delayMs={SECTION_BEAT_MS.heading}
                instant={editMode}
                reducedMotion={reducedMotion}
                scrollContainerRef={scrollContainerRef}
              >
                <h2
                  className="inv-display mt-0.5 text-3xl font-normal"
                  style={{ color: tokens.inkColor }}
                >
                  Rangkaian Acara
                </h2>
              </CeremonialReveal>
              <CeremonialReveal
                tier="ornament"
                y={6}
                scale={1}
                scaleX={0.8}
                origin="center"
                delayMs={SECTION_BEAT_MS.content}
                instant={editMode}
                reducedMotion={reducedMotion}
                scrollContainerRef={scrollContainerRef}
              >
                <GoldHairlineRule gold={gold} />
              </CeremonialReveal>
            </div>

            <div className="space-y-4">
              {config.schedules.akad.enabled && (
                <CeremonialReveal
                  tier="detail"
                  delayMs={SECTION_BEAT_MS.ornament}
                  instant={editMode}
                  reducedMotion={reducedMotion}
                  scrollContainerRef={scrollContainerRef}
                >
                  <ScheduleCard
                    item={config.schedules.akad}
                    tokens={tokens}
                    editMode={editMode}
                    indexLabel="01 · AKAD"
                    hideMapsButton={config.schedules.showMap}
                  />
                </CeremonialReveal>
              )}
              {config.schedules.resepsi.enabled && (
                <CeremonialReveal
                  tier="detail"
                  delayMs={SECTION_BEAT_MS.heading}
                  instant={editMode}
                  reducedMotion={reducedMotion}
                  scrollContainerRef={scrollContainerRef}
                >
                  <ScheduleCard
                    item={config.schedules.resepsi}
                    tokens={tokens}
                    editMode={editMode}
                    indexLabel={config.schedules.akad.enabled ? '02 · RESEPSI' : '01 · RESEPSI'}
                    hideMapsButton={config.schedules.showMap}
                  />
                </CeremonialReveal>
              )}
            </div>

            {config.schedules.showMap && mapLocations.length > 0 && (
              <CeremonialReveal
                tier="detail"
                delayMs={SECTION_BEAT_MS.heading}
                instant={editMode}
                reducedMotion={reducedMotion}
                scrollContainerRef={scrollContainerRef}
                className="mt-6"
              >
                <StylizedVenueMap
                  locations={mapLocations}
                  variant="keraton"
                  tokens={tokens}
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
              </CeremonialReveal>
            )}
          </section>
        )
      }

      /* ---------------- VIDEO: Letterboxed Dark Cinema Stage ---------------- */
      case 'video':
        return (
          <section className="px-5 py-10">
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
                  style={{ color: gold }}
                >
                  Wedding Film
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
                  className="inv-display mt-1 text-3xl font-normal"
                  style={{ color: tokens.inkColor }}
                >
                  {config.video.heading}
                </h2>
                {config.video.caption && (
                  <p className="mt-1.5 text-xs leading-relaxed" style={{ color: tokens.mutedColor }}>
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
            </CeremonialReveal>
          </section>
        )

      /* ---------------- STORY: Cinematic Chapters ---------------- */
      case 'story':
        if (config.story.items.length === 0 && !editMode) return null
        return (
          <section className="px-5 py-12">
            <div className="mb-7 text-center">
              <CeremonialReveal
                tier="detail"
                delayMs={SECTION_BEAT_MS.ornament}
                instant={editMode}
                reducedMotion={reducedMotion}
                scrollContainerRef={scrollContainerRef}
              >
                <span className="inv-script text-3xl" style={{ color: gold }}>
                  Our Journey
                </span>
              </CeremonialReveal>
              <CeremonialReveal
                tier="heading"
                delayMs={SECTION_BEAT_MS.heading}
                instant={editMode}
                reducedMotion={reducedMotion}
                scrollContainerRef={scrollContainerRef}
              >
                <h2
                  className="inv-display mt-0.5 text-3xl font-normal"
                  style={{ color: tokens.inkColor }}
                >
                  {config.story.heading}
                </h2>
              </CeremonialReveal>
            </div>

            <div className="space-y-5">
              {config.story.items.map((item, idx) => {
                const photo =
                  sanitizeAssetUrl(item.photoUrl) ||
                  SHOWCASE.storyPhotos[idx % SHOWCASE.storyPhotos.length]
                return (
                  <CeremonialReveal
                    key={item.id}
                    tier="detail"
                    delayMs={Math.min(idx, 2) * SECTION_BEAT_MS.step}
                    instant={editMode}
                    reducedMotion={reducedMotion}
                    scrollContainerRef={scrollContainerRef}
                  >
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
                          decoding="async"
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
                  </CeremonialReveal>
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
              <CeremonialReveal
                tier="detail"
                delayMs={SECTION_BEAT_MS.ornament}
                instant={editMode}
                reducedMotion={reducedMotion}
                scrollContainerRef={scrollContainerRef}
              >
                <p
                  className="text-[10px] font-bold uppercase tracking-[0.28em]"
                  style={{ color: gold }}
                >
                  Galeri Eksklusif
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
                  className="inv-display mt-1 text-3xl font-normal"
                  style={{ color: tokens.inkColor }}
                >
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
              </CeremonialReveal>
            </div>
            <InvitationGalleryGrid
              photos={galleryPhotos}
              tokens={tokens}
              editMode={editMode}
              variant="royal"
              previewInStudio={previewInStudio}
              scrollContainerRef={scrollContainerRef}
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
            <CeremonialReveal
              tier="detail"
              delayMs={SECTION_BEAT_MS.ornament}
              instant={editMode}
              reducedMotion={reducedMotion}
              scrollContainerRef={scrollContainerRef}
            >
              <QrAccessCardBlock
                config={config}
                guest={guest}
                eventName={eventName}
                eventSlug={eventSlug}
                tokens={tokens}
                editMode={editMode}
                albumHref={canAlbum ? albumHref : null}
                showAlbumStub={canAlbum && mergeAlbumIntoQr && (Boolean(albumHref) || editMode)}
                showQrPass={canGuestbook}
                showTableBadge={canSeating}
                onSelectAlbumInStudio={() => onSelectTarget?.('album')}
                onSubmitRsvp={onSubmitRsvp}
              />
            </CeremonialReveal>
          </section>
        )

      /* ---------------- ALBUM ACARA SPOTLIGHT (Fallback Mandiri Jika QR Disembunyikan) ---------------- */
      case 'album':
        if (mergeAlbumIntoQr) return null
        if (!albumHref && !editMode) return null
        return (
          <section className="px-5 py-6">
            <CeremonialReveal
              tier="detail"
              delayMs={SECTION_BEAT_MS.ornament}
              instant={editMode}
              reducedMotion={reducedMotion}
              scrollContainerRef={scrollContainerRef}
            >
              <AlbumAcaraBlock
                config={config}
                albumHref={albumHref}
                tokens={tokens}
                editMode={editMode}
              />
            </CeremonialReveal>
          </section>
        )

      /* ---------------- COLLAPSIBLE E-GIFT DRAWER ---------------- */
      case 'gift':
        return (
          <section className="px-5 py-8">
            <div className="mb-4 text-center">
              <CeremonialReveal
                tier="detail"
                delayMs={SECTION_BEAT_MS.ornament}
                instant={editMode}
                reducedMotion={reducedMotion}
                scrollContainerRef={scrollContainerRef}
              >
                <span className="inv-script text-3xl" style={{ color: gold }}>
                  Wedding Gift
                </span>
              </CeremonialReveal>
              <CeremonialReveal
                tier="heading"
                delayMs={SECTION_BEAT_MS.heading}
                instant={editMode}
                reducedMotion={reducedMotion}
                scrollContainerRef={scrollContainerRef}
              >
                <h2
                  className="inv-display mt-0.5 text-3xl font-normal"
                  style={{ color: tokens.inkColor }}
                >
                  {config.gift.heading}
                </h2>
              </CeremonialReveal>
            </div>
            <CeremonialReveal
              tier="detail"
              delayMs={SECTION_BEAT_MS.content}
              instant={editMode}
              reducedMotion={reducedMotion}
              scrollContainerRef={scrollContainerRef}
            >
              <GiftBlock config={config} tokens={tokens} editMode={editMode} collapsible />
            </CeremonialReveal>
          </section>
        )

      /* ---------------- THREADED UCAPAN & DOA ---------------- */
      case 'wishes':
        return (
          <section className="px-5 pb-10 pt-7">
            <CeremonialReveal
              tier="detail"
              delayMs={SECTION_BEAT_MS.ornament}
              instant={editMode}
              reducedMotion={reducedMotion}
              scrollContainerRef={scrollContainerRef}
            >
              <WishesBlock
                config={config}
                guest={guest}
                wishes={wishes}
                wishesLoading={wishesLoading}
                onSubmitWish={onSubmitWish}
                tokens={tokens}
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
        className={`inv-ceremonial-root ${fontClass} inv-body w-full ${
          !curtain.isOpened && containedInStage
            ? 'h-full'
            : containedInStage
              ? 'min-h-full'
              : 'inv-min-full-viewport'
        }`}
        style={{
          backgroundColor: containedInStage ? '#090B0A' : '#050606',
          color: tokens.inkColor,
        }}
      >
        <div
          className={`relative mx-auto w-full overflow-x-clip ${
            !curtain.isOpened && containedInStage
              ? 'h-full max-w-none'
              : containedInStage
                ? 'min-h-full max-w-none'
                : 'inv-min-full-viewport max-w-[460px] border-x shadow-soft'
          }`}
          style={{ backgroundColor: '#090B0A', borderColor: tokens.borderColor }}
        >
          {/* ==================== OPTIONAL 2.5D DROP-IN LAYERS (PROGRESSIVE) ==================== */}
          {!failedAssets.bgTexture && (
            <img
              src={assetUrls.bgTexture}
              alt=""
              aria-hidden
              loading="lazy"
              decoding="async"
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
              loading="lazy"
              decoding="async"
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
              loading="lazy"
              decoding="async"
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
              loading="lazy"
              decoding="async"
              onLoad={() => markLoaded('sideRight')}
              onError={() => markFailed('sideRight')}
              className={`pointer-events-none absolute inset-y-0 right-0 z-20 w-7 object-cover object-right ${
                loadedAssets.sideRight ? 'block' : 'hidden'
              }`}
            />
          )}
          {!reducedMotion && !failedAssets.motionOverlay && curtain.sectionsMounted && (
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
                  : 'fixed inset-0 mx-auto inv-full-viewport w-full max-w-[460px]'
              } z-30 object-cover ${loadedAssets.motionOverlay ? 'opacity-60' : 'opacity-0'}`}
            />
          )}

          {/* ==================== CINEMATIC PRISTINE OPENING COVER (GPU CURTAIN) ==================== */}
          {curtain.coverMounted && (
            <div
              ref={coverStageRef}
              data-exiting={curtain.coverExiting ? 'true' : 'false'}
              style={{
                ...(containedInStage && frozenCoverHeight
                  ? { height: `${frozenCoverHeight}px` }
                  : {}),
                opacity: curtain.coverExiting ? 0 : 1,
                transitionDuration: `${curtainDurMs}ms`,
                pointerEvents: curtain.coverExiting ? 'none' : 'auto',
              }}
              className={`inv-curtain-layer ${
                containedInStage
                  ? 'absolute inset-x-0 top-0 h-full w-full'
                  : 'fixed inset-0 mx-auto inv-full-viewport w-full max-w-[460px]'
              } z-50 flex flex-col justify-between overflow-hidden bg-[#090B0A]`}
            >
              {/* Beat 1 (0ms, 1500ms): Full-bleed photography fades in gently after GPU pre-decode */}
              <div
                aria-hidden
                data-exiting={curtain.coverExiting ? 'true' : 'false'}
                style={{
                  opacity: curtain.coverExiting ? 0 : 1,
                  transform:
                    curtain.coverExiting && !reducedMotion
                      ? 'translate3d(0, 0, 0) scale(1.04)'
                      : 'translate3d(0, 0, 0) scale(1)',
                  transitionDuration: `${curtainDurMs}ms`,
                }}
                className="inv-curtain-layer pointer-events-none absolute inset-0"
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
                    mediaType={config.cover.heroMediaType}
                    videoUrl={config.cover.heroVideoUrl}
                    posterUrl={heroUrl}
                    decorative
                    reducedMotion={reducedMotion || curtain.coverExiting}
                    eager={previewInStudio}
                    className={reducedMotion || curtain.coverExiting ? '' : 'inv-ken-burns'}
                  />
                  <div className="absolute inset-0" style={{ background: coverScrimGradient }} />
                </CeremonialReveal>
              </div>

              {/* Theater side wings (GPU translate3d parting on Buka Undangan) */}
              <div
                aria-hidden
                data-exiting={curtain.coverExiting ? 'true' : 'false'}
                style={{
                  backgroundColor: 'rgb(9 11 10 / 0.55)',
                  borderColor: `color-mix(in srgb, ${gold} 36%, transparent)`,
                  transform:
                    curtain.coverExiting && !reducedMotion
                      ? 'translate3d(-100%, 0, 0)'
                      : 'translate3d(0, 0, 0)',
                  opacity: curtain.coverExiting ? 0 : 1,
                  transitionDuration: `${curtainDurMs}ms`,
                }}
                className="inv-curtain-layer pointer-events-none absolute inset-y-0 left-0 z-10 w-3 border-r"
              />
              <div
                aria-hidden
                data-exiting={curtain.coverExiting ? 'true' : 'false'}
                style={{
                  backgroundColor: 'rgb(9 11 10 / 0.55)',
                  borderColor: `color-mix(in srgb, ${gold} 36%, transparent)`,
                  transform:
                    curtain.coverExiting && !reducedMotion
                      ? 'translate3d(100%, 0, 0)'
                      : 'translate3d(0, 0, 0)',
                  opacity: curtain.coverExiting ? 0 : 1,
                  transitionDuration: `${curtainDurMs}ms`,
                }}
                className="inv-curtain-layer pointer-events-none absolute inset-y-0 right-0 z-10 w-3 border-l"
              />

              {/* Beat 2 (220ms, 1400ms): Architectural Gold Corner Frame & Ambient Gold Dust */}
              <div
                aria-hidden
                data-exiting={curtain.coverExiting ? 'true' : 'false'}
                style={{
                  opacity: curtain.coverExiting ? 0 : 1,
                  transitionDuration: `${Math.round(curtainDurMs * 0.65)}ms`,
                }}
                className="inv-curtain-layer pointer-events-none absolute inset-0 z-10"
              >
                <CeremonialReveal
                  tier="ornament"
                  trigger="mount"
                  ready={coverReady}
                  delayMs={COVER_SEQUENCE_MS.ornament.delayMs}
                  durationMs={COVER_SEQUENCE_MS.ornament.durationMs}
                  y={0}
                  scale={1.03}
                  instant={previewInStudio}
                  reducedMotion={reducedMotion}
                  className="absolute inset-0"
                >
                  <GoldCornerFrame gold={gold} />
                  {!reducedMotion &&
                    !curtain.coverExiting &&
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
                </CeremonialReveal>
              </div>

              {/* Beats 3–6: Eyebrow -> Couple Names -> Date & Guest Card -> CTA */}
              <div
                data-exiting={curtain.coverExiting ? 'true' : 'false'}
                style={{
                  opacity: curtain.coverExiting ? 0 : 1,
                  transform:
                    curtain.coverExiting && !reducedMotion
                      ? 'translate3d(0, 0, 0) scale(0.97)'
                      : 'translate3d(0, 0, 0) scale(1)',
                  transitionDuration: `${Math.round(curtainDurMs * 0.7)}ms`,
                }}
                className="inv-curtain-layer relative z-20 flex h-full flex-col justify-between px-8 pb-[max(2rem,env(safe-area-inset-bottom))] pt-[max(2.35rem,env(safe-area-inset-top))] text-center"
              >
                {/* Top Canopy */}
                <div
                  className="flex flex-col items-center"
                  style={{ textShadow: '0 2px 14px rgb(0 0 0 / 0.65)' }}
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
                    <span
                      className="inline-flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.28em]"
                      style={{ color: gold }}
                    >
                      <Crown size={12} aria-hidden />
                      <span>{config.cover.eyebrow}</span>
                    </span>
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
                  </CeremonialReveal>

                  <CeremonialReveal
                    tier="detail"
                    trigger="mount"
                    ready={coverReady}
                    delayMs={COVER_SEQUENCE_MS.guestCard.delayMs}
                    durationMs={COVER_SEQUENCE_MS.guestCard.durationMs}
                    instant={previewInStudio}
                    reducedMotion={reducedMotion}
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
                  </CeremonialReveal>
                </div>

                {/* Bottom Zone: Music Badge + Guest Card + CTA */}
                <div className="flex flex-col items-center space-y-3">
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
                    >
                      <CoverMusicBadge
                        title={config.music.title}
                        hasAudio={audio.hasAudio}
                        playing={audio.playing}
                        onToggle={audio.toggle}
                        tokens={tokens}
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
                    className="w-full max-w-[272px]"
                  >
                    <div
                      className="w-full rounded-2xl border px-4 py-2.5"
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
                      onClick={handleOpenCurtain}
                      className="inv-press inline-flex min-h-[46px] min-w-[220px] items-center justify-center rounded-full border px-8 text-[11px] font-bold uppercase tracking-[0.18em] shadow-soft"
                      style={{
                        backgroundColor: gold,
                        borderColor: gold,
                        color: '#090B0A',
                      }}
                    >
                      {config.cover.openButtonLabel}
                    </button>
                  </CeremonialReveal>
                </div>
              </div>
            </div>
          )}

          {/* ==================== OPENED ROYAL INTERIOR ==================== */}
          {curtain.isOpened && (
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
                instantIntro={immediatelyOpened || previewInStudio}
                reducedMotion={reducedMotion}
                selected={editMode && selectedTarget === 'cover'}
                onSelect={() => onSelectTarget?.('cover')}
              />

              {/* Below-the-fold sections mount AFTER cover curtain settles */}
              {curtain.sectionsMounted && (
                <>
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
                  <footer className="inv-section-cv relative px-6 pb-[max(3.5rem,calc(env(safe-area-inset-bottom)+2.5rem))] pt-12 text-center">
                    <CeremonialReveal
                      tier="detail"
                      delayMs={SECTION_BEAT_MS.ornament}
                      instant={editMode}
                      reducedMotion={reducedMotion}
                      scrollContainerRef={scrollContainerRef}
                    >
                      <span className="inv-script text-4xl" style={{ color: gold }}>
                        With Love
                      </span>
                    </CeremonialReveal>
                    <CeremonialReveal
                      tier="heading"
                      delayMs={SECTION_BEAT_MS.heading}
                      instant={editMode}
                      reducedMotion={reducedMotion}
                      scrollContainerRef={scrollContainerRef}
                    >
                      <p
                        className="inv-display mt-1 text-3xl font-normal"
                        style={{ color: tokens.inkColor }}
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
                        className="mx-auto mt-2 max-w-[290px] text-xs leading-relaxed"
                        style={{ color: tokens.mutedColor }}
                      >
                        Kehadiran dan doa restu Anda menyempurnakan malam penuh kebahagiaan kami.
                      </p>
                      <p
                        className="mt-6 text-[9.5px] font-bold uppercase tracking-[0.28em]"
                        style={{ color: gold, opacity: 0.6 }}
                      >
                        NERO KERATON ROYAL
                      </p>
                    </CeremonialReveal>
                  </footer>

                  {/* Optional 2.5D Bottom Ornament Drop-in */}
                  {!failedAssets.bottomOrnament && (
                    <img
                      src={assetUrls.bottomOrnament}
                      alt=""
                      aria-hidden
                      loading="lazy"
                      decoding="async"
                      onLoad={() => markLoaded('bottomOrnament')}
                      onError={() => markFailed('bottomOrnament')}
                      className={`pointer-events-none mx-auto w-full object-contain ${
                        loadedAssets.bottomOrnament ? 'block' : 'hidden'
                      }`}
                    />
                  )}
                </>
              )}
            </div>
          )}

          {!isDesktopStage && (
            <FloatingMusicPill
              opened={curtain.isOpened}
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
