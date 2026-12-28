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
import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { AnimatePresence, MotionConfig, motion, useScroll, useTransform } from 'framer-motion'
import { ArrowDown, AtSign, Crown, Sparkles } from 'lucide-react'
import { fullName } from '../../../lib/guests'
import {
  resolveSpouseFullName,
  sanitizeAssetUrl,
  sanitizeExternalHttpUrl,
  TEMPLATE_SHOWCASE_MEDIA,
  type InvitationSectionId,
} from '../schema'
import {
  AlbumAcaraBlock,
  CountdownBlock,
  CoverMusicBadge,
  EditableSectionFrame,
  FloatingMusicPill,
  GiftBlock,
  InvitationGalleryGrid,
  LUXURY_EASE,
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
  { id: 'd1', left: '14%', top: '24%', size: 3, dur: '7.5s', delay: '0s' },
  { id: 'd2', left: '82%', top: '18%', size: 2.5, dur: '9s', delay: '1.2s' },
  { id: 'd3', left: '28%', top: '58%', size: 2, dur: '8.2s', delay: '2.4s' },
  { id: 'd4', left: '72%', top: '46%', size: 3.5, dur: '10s', delay: '0.8s' },
  { id: 'd5', left: '48%', top: '14%', size: 2, dur: '8.8s', delay: '3.1s' },
  { id: 'd6', left: '88%', top: '68%', size: 3, dur: '7.8s', delay: '1.8s' },
  { id: 'd7', left: '10%', top: '76%', size: 2.5, dur: '9.4s', delay: '2.9s' },
  { id: 'd8', left: '62%', top: '30%', size: 2, dur: '11s', delay: '0.4s' },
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

  // Deteksi progresif aset drop-in 2.5D (load/error hanya 1× saat mount)
  const [loadedAssets, setLoadedAssets] = useState<Record<string, boolean>>({})
  const [failedAssets, setFailedAssets] = useState<Record<string, boolean>>({})
  const [reducedMotion, setReducedMotion] = useState(false)

  const heroSectionRef = useRef<HTMLDivElement>(null)
  const audio = useInvitationAudio(config.music.audioUrl, config.music.enabled, audioController)

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)')
    setReducedMotion(mq.matches)
    const onChange = (e: MediaQueryListEvent) => setReducedMotion(e.matches)
    mq.addEventListener?.('change', onChange)
    return () => mq.removeEventListener?.('change', onChange)
  }, [])

  // Framer Motion scroll-linked 2.5D depth parallax pada Hero
  const { scrollYProgress: heroScrollProgress } = useScroll({
    target: heroSectionRef,
    container: scrollContainerRef,
    offset: ['start start', 'end start'],
  })
  const heroImageY = useTransform(heroScrollProgress, [0, 1], ['0%', '22%'])
  const heroImageScale = useTransform(heroScrollProgress, [0, 1], [1.02, 1.12])
  const heroTextOpacity = useTransform(heroScrollProgress, [0, 0.72], [1, 0.15])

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

  const fontClass = `inv-font-${config.style.fontPairing}`
  const heroUrl = sanitizeAssetUrl(config.cover.heroPhotoUrl) || SHOWCASE.hero
  const guestLabel = fullName(guest)
  const couplePair = splitCouplePair(config.cover.title)
  const visibleSections = useMemo(
    () => config.sections.filter((s) => s.visible),
    [config.sections],
  )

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
            <SpringReveal instant={editMode}>
              <div
                className="relative overflow-hidden rounded-[22px] border px-6 py-9 text-center shadow-soft"
                style={{
                  backgroundColor: '#111412',
                  borderColor: tokens.borderColor,
                }}
              >
                <GoldHairlineRule gold={gold} />
                <MaskedTextReveal instant={editMode} delay={0.08} className="mt-4">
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

      /* ---------------- COUPLE: Editorial Magazine Full-Width Overlapping Portraits ---------------- */
      case 'couple': {
        const bridePhoto = sanitizeAssetUrl(config.couple.bride.photoUrl) || SHOWCASE.bride
        const groomPhoto = sanitizeAssetUrl(config.couple.groom.photoUrl) || SHOWCASE.groom
        const pair = [
          {
            key: 'bride',
            scriptLabel: 'The Bride',
            person: config.couple.bride,
            photo: bridePhoto,
            objPos: 'object-[50%_30%]',
            offsetClass: 'pr-6',
          },
          {
            key: 'groom',
            scriptLabel: 'The Groom',
            person: config.couple.groom,
            photo: groomPhoto,
            objPos: 'object-[52%_20%]',
            offsetClass: 'pl-6',
          },
        ]

        return (
          <section className="px-5 py-12">
            <div className="mb-8 text-center">
              <span className="inv-script text-3xl" style={{ color: gold }}>
                Sang Mempelai
              </span>
              <p
                className="mx-auto mt-2 max-w-[310px] text-xs leading-relaxed"
                style={{ color: tokens.mutedColor }}
              >
                {config.couple.introNote}
              </p>
            </div>

            <div className="space-y-8">
              {pair.map(({ key, scriptLabel, person, photo, objPos, offsetClass }, idx) => {
                const igUrl = person.instagram
                  ? sanitizeExternalHttpUrl(
                      person.instagram.startsWith('http')
                        ? person.instagram
                        : `https://instagram.com/${formatIg(person.instagram)}`,
                    )
                  : null
                return (
                  <div key={key}>
                    <SpringReveal instant={editMode} delay={idx * 0.06} className={offsetClass}>
                      <article
                        className="relative overflow-hidden rounded-[20px] border"
                        style={{ borderColor: tokens.borderColor, backgroundColor: '#111412' }}
                      >
                        <div className="relative aspect-[3/4] w-full overflow-hidden">
                          <img
                            src={photo}
                            alt={person.fullName || person.shortName}
                            loading="lazy"
                            className={`h-full w-full object-cover ${objPos}`}
                          />
                          <div
                            aria-hidden
                            className="absolute inset-0"
                            style={{
                              background:
                                'linear-gradient(180deg, rgb(9 11 10 / 0.12) 0%, transparent 40%, rgb(9 11 10 / 0.94) 100%)',
                            }}
                          />
                          <div className="absolute inset-x-5 bottom-5">
                            <p className="inv-script text-3xl" style={{ color: gold }}>
                              {scriptLabel}
                            </p>
                            <h3
                              className="inv-display mt-0.5 text-3xl font-normal leading-tight"
                              style={{ color: tokens.inkColor }}
                            >
                              {resolveSpouseFullName(person)}
                            </h3>
                            <div
                              className="my-2.5 h-px w-12"
                              style={{ backgroundColor: gold, opacity: 0.6 }}
                            />
                            {person.parentNote && (
                              <p
                                className="text-xs leading-relaxed"
                                style={{ color: '#D6CEBF' }}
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
                                className="inv-press mt-2.5 inline-flex items-center gap-1 text-[11px] font-semibold"
                                style={{ color: gold }}
                              >
                                <AtSign size={11} aria-hidden />
                                <span>{formatIg(person.instagram)}</span>
                              </a>
                            )}
                          </div>
                        </div>
                      </article>
                    </SpringReveal>

                    {idx === 0 && (
                      <div className="my-5 flex items-center justify-center gap-4" aria-hidden>
                        <span className="h-px w-12" style={{ backgroundColor: gold, opacity: 0.3 }} />
                        <span className="inv-display text-4xl italic font-light" style={{ color: gold }}>
                          &amp;
                        </span>
                        <span className="h-px w-12" style={{ backgroundColor: gold, opacity: 0.3 }} />
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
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
                <SpringReveal instant={editMode}>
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
                <SpringReveal instant={editMode} delay={0.08}>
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
              <SpringReveal instant={editMode} delay={0.12} className="mt-6">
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
                  <SpringReveal key={item.id} instant={editMode} delay={idx * 0.05}>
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

      /* ---------------- GALLERY: Full-Bleed Feature + Staggered Luxury Portraits ---------------- */
      case 'gallery':
        return (
          <section className="px-5 py-12">
            <div className="mb-6 text-center">
              <p
                className="text-[10px] font-bold uppercase tracking-[0.28em]"
                style={{ color: gold }}
              >
                Galeri Eksklusif
              </p>
              <h2 className="inv-display mt-1 text-3xl font-normal" style={{ color: tokens.inkColor }}>
                {config.gallery.heading}
              </h2>
              {config.gallery.subtitle && (
                <p className="mt-1 text-xs" style={{ color: tokens.mutedColor }}>
                  {config.gallery.subtitle}
                </p>
              )}
            </div>
            <InvitationGalleryGrid
              photos={galleryPhotos}
              tokens={tokens}
              editMode={editMode}
              variant="royal"
            />
          </section>
        )

      /* ---------------- VIP GOLD BOARDING-PASS QR ---------------- */
      case 'qr':
        return (
          <section className="px-5 py-10">
            <SpringReveal instant={editMode}>
              <QrAccessCardBlock
                config={config}
                guest={guest}
                eventName={eventName}
                tokens={tokens}
                editMode={editMode}
              />
            </SpringReveal>
          </section>
        )

      /* ---------------- ALBUM ACARA SPOTLIGHT ---------------- */
      case 'album':
        return (
          <section className="px-5 py-4">
            <AlbumAcaraBlock
              config={config}
              albumHref={albumHref}
              tokens={tokens}
              editMode={editMode}
              bgPhotoUrl={SHOWCASE.secondary}
            />
          </section>
        )

      /* ---------------- COLLAPSIBLE E-GIFT DRAWER ---------------- */
      case 'gift':
        return (
          <section className="px-5 py-10">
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
          <section className="px-5 py-10">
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

          {/* ==================== CINEMATIC 2.5D OPENING COVER + 2-PANEL CURTAIN SPLIT ==================== */}
          <AnimatePresence>
            {!isOpened && (
              <motion.div
                key="keraton-curtain-stage"
                initial={{ opacity: 1 }}
                exit={{ opacity: 1 }}
                transition={{ duration: 0.95 }}
                className={`${
                  containedInStage
                    ? 'absolute inset-0 h-full w-full'
                    : 'fixed inset-0 mx-auto h-[100svh] w-full max-w-[460px]'
                } z-50 flex flex-col justify-between overflow-hidden bg-[#090B0A]`}
              >
                {/* Left Split Curtain Panel (carries left half of full-bleed photo + obsidian veil) */}
                <motion.div
                  aria-hidden
                  initial={{ x: '0%' }}
                  exit={{ x: '-105%' }}
                  transition={{ duration: 0.92, ease: [0.32, 0.72, 0, 1] }}
                  className="pointer-events-none absolute inset-y-0 left-0 w-1/2 overflow-hidden border-r"
                  style={{ borderColor: `color-mix(in srgb, ${gold} 42%, transparent)` }}
                >
                  <motion.img
                    src={heroUrl}
                    alt=""
                    initial={{ scale: 1.1 }}
                    animate={{ scale: 1.02 }}
                    transition={{ duration: 10, ease: 'easeOut' }}
                    className="h-full w-[200%] max-w-none object-cover object-[50%_36%]"
                  />
                  <div
                    className="absolute inset-0"
                    style={{
                      background:
                        'radial-gradient(ellipse 95% 65% at 100% 42%, transparent 18%, rgb(9 11 10 / 0.62) 85%), linear-gradient(180deg, rgb(9 11 10 / 0.62) 0%, rgb(9 11 10 / 0.14) 36%, rgb(9 11 10 / 0.94) 100%)',
                    }}
                  />
                </motion.div>

                {/* Right Split Curtain Panel (mirrors right half seamlessly) */}
                <motion.div
                  aria-hidden
                  initial={{ x: '0%' }}
                  exit={{ x: '105%' }}
                  transition={{ duration: 0.92, ease: [0.32, 0.72, 0, 1] }}
                  className="pointer-events-none absolute inset-y-0 right-0 w-1/2 overflow-hidden border-l"
                  style={{ borderColor: `color-mix(in srgb, ${gold} 42%, transparent)` }}
                >
                  <motion.img
                    src={heroUrl}
                    alt=""
                    initial={{ scale: 1.1 }}
                    animate={{ scale: 1.02 }}
                    transition={{ duration: 10, ease: 'easeOut' }}
                    className="h-full w-[200%] max-w-none -translate-x-1/2 object-cover object-[50%_36%]"
                  />
                  <div
                    className="absolute inset-0"
                    style={{
                      background:
                        'radial-gradient(ellipse 95% 65% at 0% 42%, transparent 18%, rgb(9 11 10 / 0.62) 85%), linear-gradient(180deg, rgb(9 11 10 / 0.62) 0%, rgb(9 11 10 / 0.14) 36%, rgb(9 11 10 / 0.94) 100%)',
                    }}
                  />
                </motion.div>

                {/* Architectural Gold Corner Framing & Floating Ambient Gold Dust */}
                <motion.div
                  aria-hidden
                  exit={{ opacity: 0 }}
                  transition={{ duration: 0.35 }}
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

                {/* Foreground Cover Copy (fades cleanly as curtains split) */}
                <motion.div
                  exit={{ opacity: 0, scale: 0.95 }}
                  transition={{ duration: 0.38, ease: LUXURY_EASE }}
                  className="relative z-20 flex h-full flex-col justify-between px-7 pb-[max(2.25rem,env(safe-area-inset-bottom))] pt-[max(2rem,env(safe-area-inset-top))] text-center"
                >
                  {/* Top Royal Crest + Date */}
                  <div className="flex flex-col items-center gap-2.5">
                    <span
                      className="inline-flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.28em]"
                      style={{ color: gold }}
                    >
                      <Crown size={12} aria-hidden />
                      <span>{config.cover.eyebrow}</span>
                    </span>
                    <CoverMusicBadge
                      title={config.music.title}
                      hasAudio={audio.hasAudio}
                      playing={audio.playing}
                      onToggle={audio.toggle}
                      tokens={tokens}
                    />
                  </div>

                  {/* Bottom Luxury Editorial Title, Vertical Gold Line, Guest Plaque, & Gold CTA */}
                  <div className="space-y-4">
                    <div>
                      {couplePair ? (
                        <h1 className="inv-display text-[3.15rem] font-normal leading-[0.95] text-[#F5EFE4]">
                          {couplePair[0]}{' '}
                          <span className="italic font-light" style={{ color: gold }}>
                            &amp;
                          </span>{' '}
                          {couplePair[1]}
                        </h1>
                      ) : (
                        <h1 className="inv-display text-5xl font-normal leading-tight text-[#F5EFE4]">
                          {config.cover.title}
                        </h1>
                      )}
                      <div className="my-3 flex flex-col items-center gap-2">
                        <span
                          aria-hidden
                          className="h-6 w-px"
                          style={{ backgroundColor: gold, opacity: 0.65 }}
                        />
                        <p
                          className="text-[11px] font-semibold uppercase tracking-[0.24em]"
                          style={{ color: gold }}
                        >
                          {config.cover.dateLabel}
                        </p>
                      </div>
                    </div>

                    <div
                      className="mx-auto max-w-[290px] rounded-2xl border px-4 py-3"
                      style={{
                        backgroundColor: 'rgb(14 17 16 / 0.86)',
                        borderColor: tokens.borderColor,
                      }}
                    >
                      <p
                        className="text-[9.5px] font-bold uppercase tracking-[0.22em]"
                        style={{ color: gold }}
                      >
                        Kepada Yth. Tamu Kehormatan
                      </p>
                      <p className="mt-1 text-base font-semibold text-[#F5EFE4] [overflow-wrap:anywhere]">
                        {guestLabel}
                      </p>
                    </div>

                    <button
                      type="button"
                      onClick={handleOpenCurtain}
                      className="inv-press inline-flex min-h-[50px] min-w-[230px] items-center justify-center gap-2 rounded-full border px-8 text-xs font-bold uppercase tracking-[0.18em] shadow-soft"
                      style={{
                        backgroundColor: gold,
                        borderColor: gold,
                        color: '#090B0A',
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

          {/* ==================== OPENED 2.5D PARALLAX STAGE ==================== */}
          <div className={`relative z-10 ${isOpened ? '' : 'hidden'}`}>
            {/* Scroll-Linked 2.5D Parallax Hero (`0.6x` depth glide) */}
            <div
              ref={heroSectionRef}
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
              className={`relative flex w-full flex-col justify-between overflow-hidden ${
                previewInStudio
                  ? 'h-[540px]'
                  : isDesktopStage
                    ? 'h-[calc(100dvh-36px)] min-h-[560px]'
                    : 'h-[90svh] min-h-[580px]'
              } ${editMode ? 'inv-edit-section cursor-pointer' : ''}`}
            >
              <motion.img
                src={heroUrl}
                alt={config.cover.title}
                style={
                  reducedMotion || editMode
                    ? undefined
                    : { y: heroImageY, scale: heroImageScale }
                }
                className="absolute inset-0 h-full w-full object-cover object-[50%_36%]"
              />
              <div
                aria-hidden
                className="absolute inset-0"
                style={{
                  background:
                    'radial-gradient(ellipse 90% 60% at 50% 40%, transparent 18%, rgb(9 11 10 / 0.58) 84%), linear-gradient(180deg, rgb(9 11 10 / 0.65) 0%, rgb(9 11 10 / 0.12) 38%, #090B0A 100%)',
                }}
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
                        } as React.CSSProperties
                      }
                    />
                  ))}
                </div>
              )}

              <div className="relative z-20 px-7 pt-8 text-center">
                <span
                  className="inline-flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.28em]"
                  style={{ color: gold }}
                >
                  <Crown size={12} aria-hidden />
                  <span>{config.cover.eyebrow}</span>
                </span>
              </div>

              <motion.div
                style={reducedMotion || editMode ? undefined : { opacity: heroTextOpacity }}
                className="relative z-20 px-7 pb-16 text-center"
              >
                {couplePair ? (
                  <h1 className="inv-display text-[3.1rem] font-normal leading-[0.95] text-[#F5EFE4]">
                    {couplePair[0]}{' '}
                    <span className="italic font-light" style={{ color: gold }}>
                      &amp;
                    </span>{' '}
                    {couplePair[1]}
                  </h1>
                ) : (
                  <h1 className="inv-display text-5xl font-normal leading-tight text-[#F5EFE4]">
                    {config.cover.title}
                  </h1>
                )}
                <GoldHairlineRule gold={gold} />
                <p
                  className="text-[11px] font-semibold uppercase tracking-[0.24em]"
                  style={{ color: gold }}
                >
                  {config.cover.dateLabel}
                </p>
                <p className="mx-auto mt-3 max-w-[300px] text-xs leading-relaxed text-[#D6CEBF]">
                  {config.cover.subtitle}
                </p>
                <span
                  aria-hidden
                  className="mt-5 inline-flex items-center gap-1 text-[9.5px] font-bold uppercase tracking-[0.24em] text-white/65"
                >
                  Gulir ke bawah <ArrowDown size={11} />
                </span>
              </motion.div>
            </div>

            {visibleSections.map((sec, idx) => (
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
            ))}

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
