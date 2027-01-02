/**
 * Template Basic 1: Ivory Editorial (`ivory-editorial`)
 * Estetika: Vogue / Kinfolk Print Magazine — kertas hangat `#F8F5F0`, tinta obsidian `#161513`,
 * aksen sampanye `#9E8356`, fotografi editorial penuh layar, tata letak asimetris majalah,
 * pita hitung mundur kontras tinggi, dan tiket pameran QR.
 *
 * Koreografi Seremonial 60fps:
 * - Pra-dekode gambar hero (cap 400ms) sebelum frame 1 koreografi masuk sampul.
 * - Transisi CSS GPU murni (`translate3d`, `scale`, `opacity`, kurva `cubic-bezier(0.19, 1, 0.22, 1)`).
 * - Tirai "Buka Undangan" GPU murni sambil menunda mount seksi bawah lipatan sampai tirai tuntas.
 * - Satu `IntersectionObserver` ringan (`<CeremonialReveal>`) dengan ketukan modular 180–220ms.
 */
import { useMemo, useRef, useState, type CSSProperties } from 'react'
import { MotionConfig } from 'framer-motion'
import { ArrowDown, AtSign } from 'lucide-react'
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

const SHOWCASE = TEMPLATE_SHOWCASE_MEDIA['ivory-editorial']

export default function IvoryEditorialTemplate(props: InvitationTemplateProps) {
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
  const coverRef = useRef<HTMLDivElement>(null)

  const audio = useInvitationAudio(config.music.audioUrl, config.music.enabled, audioController)

  const accent = config.style.accentColor || '#9E8356'
  const tokens: TemplateVisualTokens = useMemo(
    () => ({
      isDark: false,
      canvasBg: '#F8F5F0',
      surfaceBg: '#FFFFFF',
      elevatedBg: '#F1ECE3',
      inkColor: '#161513',
      mutedColor: '#6A635A',
      borderColor: '#DDD5C8',
      accentColor: accent,
      accentTextOnSolid: '#F8F5F0',
      accentSoftBg: `color-mix(in srgb, ${accent} 11%, #FFFFFF)`,
      cardRadius: '6px',
      qrCardVariant: 'editorial',
    }),
    [accent],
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
  const couplePair = useMemo<[string, string] | null>(() => {
    const parsed = splitCouplePair(config.cover.title)
    if (parsed) return parsed
    const n1 = resolveSpouseNickName(orderedCouple[0].person)
    const n2 = resolveSpouseNickName(orderedCouple[1].person)
    return n1 && n2 ? [n1, n2] : null
  }, [config.cover.title, orderedCouple])
  const issueYear =
    config.cover.dateLabel.match(/\b(20\d{2})\b/)?.[1] ??
    config.countdown.targetIso.slice(0, 4) ??
    '2026'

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

  const galleryPhotos: GalleryDisplayPhoto[] = useMemo(() => {
    if (config.gallery.photos.length > 0) {
      return config.gallery.photos.map((p, idx) => ({
        id: p.id,
        url: p.url,
        caption: p.caption,
        aspect: idx % 3 === 1 ? 'landscape' : 'portrait',
      }))
    }
    return SHOWCASE.gallery.map((g) => ({ ...g }))
  }, [config.gallery.photos])

  const handleOpen = () => {
    if (editMode) return
    curtain.openCover(() => {
      if (containedInStage && coverRef.current) {
        const h = coverRef.current.getBoundingClientRect().height
        if (h > 0) setFrozenCoverHeight(Math.round(h))
      }
    })
  }

  const coverGradient =
    config.style.coverScrim === 'dramatic'
      ? 'linear-gradient(180deg, rgb(18 16 14 / 0.38) 0%, rgb(18 16 14 / 0.08) 36%, rgb(18 16 14 / 0.14) 54%, rgb(14 13 12 / 0.86) 100%)'
      : config.style.coverScrim === 'light'
        ? 'linear-gradient(180deg, rgb(22 21 19 / 0.22) 0%, rgb(22 21 19 / 0.03) 34%, rgb(22 21 19 / 0.08) 56%, rgb(18 16 14 / 0.68) 100%)'
        : 'linear-gradient(180deg, rgb(20 18 16 / 0.3) 0%, rgb(20 18 16 / 0.05) 35%, rgb(20 18 16 / 0.1) 55%, rgb(15 14 12 / 0.78) 100%)'

  const curtainExitStyle: CSSProperties = {
    ...(containedInStage && frozenCoverHeight ? { height: `${frozenCoverHeight}px` } : {}),
    opacity: curtain.coverExiting ? 0 : 1,
    transform: curtain.coverExiting
      ? reducedMotion
        ? 'translate3d(0, 0, 0)'
        : 'translate3d(0, -100%, 0)'
      : 'translate3d(0, 0, 0)',
    transitionDuration: `${reducedMotion ? REDUCED_MOTION_MS : CURTAIN_OPEN_MS}ms`,
    pointerEvents: curtain.coverExiting ? 'none' : 'auto',
  }

  const renderSectionContent = (id: InvitationSectionId) => {
    switch (id) {
      /* ---------------- QUOTE: Editorial Whitespace + Modular Beats ---------------- */
      case 'quote':
        return (
          <section className="px-7 py-14 text-center">
            <CeremonialReveal
              tier="detail"
              delayMs={SECTION_BEAT_MS.ornament}
              instant={editMode}
              reducedMotion={reducedMotion}
              scrollContainerRef={scrollContainerRef}
            >
              <p
                className="text-[10px] font-bold uppercase tracking-[0.26em]"
                style={{ color: tokens.accentColor }}
              >
                Prolog
              </p>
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
                className="inv-heading text-[21px] font-light italic leading-[1.55]"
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
                className="mt-5"
              >
                <div className="inline-flex items-center gap-3">
                  <span className="h-px w-8" style={{ backgroundColor: tokens.accentColor }} />
                  <span
                    className="text-[11px] font-bold uppercase tracking-[0.22em]"
                    style={{ color: tokens.accentColor }}
                  >
                    {config.quote.source}
                  </span>
                  <span className="h-px w-8" style={{ backgroundColor: tokens.accentColor }} />
                </div>
              </CeremonialReveal>
            )}
          </section>
        )

      /* ---------------- COUPLE: Asymmetric Staggered Magazine Spread ---------------- */
      case 'couple': {
        const [firstSpouse, secondSpouse] = orderedCouple
        const firstPhoto =
          sanitizeAssetUrl(firstSpouse.person.photoUrl) ||
          (firstSpouse.role === 'bride' ? SHOWCASE.bride : SHOWCASE.groom)
        const secondPhoto =
          sanitizeAssetUrl(secondSpouse.person.photoUrl) ||
          (secondSpouse.role === 'bride' ? SHOWCASE.bride : SHOWCASE.groom)
        const firstInitial = (
          firstSpouse.person.shortName ||
          firstSpouse.person.fullName ||
          'A'
        )[0]?.toUpperCase()
        const secondInitial = (
          secondSpouse.person.shortName ||
          secondSpouse.person.fullName ||
          'R'
        )[0]?.toUpperCase()

        const formatIg = (raw: string) =>
          raw
            .replace(/^@/, '')
            .replace(/^https?:\/\/(www\.)?instagram\.com\//i, '')
            .replace(/\/$/, '')

        const firstIg = firstSpouse.person.instagram
          ? sanitizeExternalHttpUrl(
              firstSpouse.person.instagram.startsWith('http')
                ? firstSpouse.person.instagram
                : `https://instagram.com/${formatIg(firstSpouse.person.instagram)}`,
            )
          : null

        const secondIg = secondSpouse.person.instagram
          ? sanitizeExternalHttpUrl(
              secondSpouse.person.instagram.startsWith('http')
                ? secondSpouse.person.instagram
                : `https://instagram.com/${formatIg(secondSpouse.person.instagram)}`,
            )
          : null

        return (
          <section className="border-t px-6 py-12" style={{ borderColor: tokens.borderColor }}>
            <CeremonialReveal
              tier="heading"
              delayMs={SECTION_BEAT_MS.ornament}
              instant={editMode}
              reducedMotion={reducedMotion}
              scrollContainerRef={scrollContainerRef}
              className="mb-8 flex items-end justify-between gap-4"
            >
              <div>
                <p
                  className="text-[10px] font-bold uppercase tracking-[0.26em]"
                  style={{ color: tokens.accentColor }}
                >
                  Profil Mempelai
                </p>
                <h2
                  className="inv-display mt-1 text-3xl font-normal leading-none"
                  style={{ color: tokens.inkColor }}
                >
                  Dua Insan
                </h2>
              </div>
              <span
                className="font-mono text-[10px] tracking-[0.2em]"
                style={{ color: tokens.mutedColor }}
              >
                01 — 02
              </span>
            </CeremonialReveal>

            <CeremonialReveal
              tier="detail"
              delayMs={SECTION_BEAT_MS.heading}
              instant={editMode}
              reducedMotion={reducedMotion}
              scrollContainerRef={scrollContainerRef}
            >
              <p className="mb-9 text-xs leading-relaxed" style={{ color: tokens.mutedColor }}>
                {config.couple.introNote}
              </p>
            </CeremonialReveal>

            {/* First spouse: left-anchored editorial spread */}
            <CeremonialReveal
              tier="detail"
              delayMs={SECTION_BEAT_MS.heading}
              instant={editMode}
              reducedMotion={reducedMotion}
              scrollContainerRef={scrollContainerRef}
              className="relative"
            >
              <span
                aria-hidden
                className={`inv-display pointer-events-none absolute -top-6 select-none text-[6.5rem] font-light leading-none ${
                  showCouplePhotos ? 'right-0' : 'left-1/2 -translate-x-1/2'
                }`}
                style={{ color: tokens.accentColor, opacity: 0.14 }}
              >
                {firstInitial}
              </span>
              <div
                className={
                  showCouplePhotos ? 'w-[82%]' : 'relative mx-auto max-w-[310px] py-3 text-center'
                }
              >
                {showCouplePhotos && (
                  <div
                    className="aspect-[3/4] w-full overflow-hidden border"
                    style={{ borderColor: tokens.borderColor, backgroundColor: tokens.elevatedBg }}
                  >
                    <img
                      src={firstPhoto}
                      alt={firstSpouse.person.fullName || firstSpouse.person.shortName}
                      loading="lazy"
                      decoding="async"
                      className="h-full w-full object-cover object-[58%_35%]"
                    />
                  </div>
                )}
                <div className={showCouplePhotos ? 'mt-4 pr-2' : 'pt-2'}>
                  <p
                    className="text-[10px] font-bold uppercase tracking-[0.22em]"
                    style={{ color: tokens.accentColor }}
                  >
                    {firstSpouse.defaultRoleLabel}
                  </p>
                  <h3
                    className="inv-display mt-1 text-3xl font-normal leading-tight"
                    style={{ color: tokens.inkColor }}
                  >
                    {resolveSpouseFullName(firstSpouse.person)}
                  </h3>
                  {firstSpouse.person.parentNote && (
                    <p
                      className="mt-1.5 text-xs leading-relaxed"
                      style={{ color: tokens.mutedColor }}
                    >
                      {firstSpouse.person.parentNote}
                    </p>
                  )}
                  {firstIg && (
                    <a
                      href={editMode ? undefined : firstIg}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={(e) => editMode && e.preventDefault()}
                      className="inv-press mt-2.5 inline-flex items-center gap-1 text-[11px] font-semibold underline underline-offset-4"
                      style={{ color: tokens.inkColor }}
                    >
                      <AtSign size={11} aria-hidden />
                      <span>{formatIg(firstSpouse.person.instagram)}</span>
                    </a>
                  )}
                </div>
              </div>
            </CeremonialReveal>

            {/* Editorial hairline & italic ampersand divider */}
            <CeremonialReveal
              tier="ornament"
              y={8}
              scale={1}
              scaleX={0.84}
              origin="center"
              instant={editMode}
              reducedMotion={reducedMotion}
              scrollContainerRef={scrollContainerRef}
              className="my-8 flex items-center gap-4"
            >
              <span className="h-px flex-1" style={{ backgroundColor: tokens.borderColor }} />
              <span
                className="inv-display text-4xl italic font-light"
                style={{ color: tokens.accentColor }}
              >
                &amp;
              </span>
              <span className="h-px flex-1" style={{ backgroundColor: tokens.borderColor }} />
            </CeremonialReveal>

            {/* Second spouse: right-anchored editorial spread */}
            <CeremonialReveal
              tier="detail"
              delayMs={SECTION_BEAT_MS.heading}
              instant={editMode}
              reducedMotion={reducedMotion}
              scrollContainerRef={scrollContainerRef}
              className="relative"
            >
              <span
                aria-hidden
                className={`inv-display pointer-events-none absolute -top-6 select-none text-[6.5rem] font-light leading-none ${
                  showCouplePhotos ? 'left-0' : 'left-1/2 -translate-x-1/2'
                }`}
                style={{ color: tokens.accentColor, opacity: 0.14 }}
              >
                {secondInitial}
              </span>
              <div
                className={
                  showCouplePhotos
                    ? 'ml-auto w-[82%] text-right'
                    : 'relative mx-auto max-w-[310px] py-3 text-center'
                }
              >
                {showCouplePhotos && (
                  <div
                    className="aspect-[3/4] w-full overflow-hidden border"
                    style={{ borderColor: tokens.borderColor, backgroundColor: tokens.elevatedBg }}
                  >
                    <img
                      src={secondPhoto}
                      alt={secondSpouse.person.fullName || secondSpouse.person.shortName}
                      loading="lazy"
                      decoding="async"
                      className="h-full w-full object-cover object-[62%_25%]"
                    />
                  </div>
                )}
                <div className={showCouplePhotos ? 'mt-4 pl-2' : 'pt-2'}>
                  <p
                    className="text-[10px] font-bold uppercase tracking-[0.22em]"
                    style={{ color: tokens.accentColor }}
                  >
                    {secondSpouse.defaultRoleLabel}
                  </p>
                  <h3
                    className="inv-display mt-1 text-3xl font-normal leading-tight"
                    style={{ color: tokens.inkColor }}
                  >
                    {resolveSpouseFullName(secondSpouse.person)}
                  </h3>
                  {secondSpouse.person.parentNote && (
                    <p
                      className="mt-1.5 text-xs leading-relaxed"
                      style={{ color: tokens.mutedColor }}
                    >
                      {secondSpouse.person.parentNote}
                    </p>
                  )}
                  {secondIg && (
                    <a
                      href={editMode ? undefined : secondIg}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={(e) => editMode && e.preventDefault()}
                      className="inv-press mt-2.5 inline-flex items-center gap-1 text-[11px] font-semibold underline underline-offset-4"
                      style={{ color: tokens.inkColor }}
                    >
                      <AtSign size={11} aria-hidden />
                      <span>{formatIg(secondSpouse.person.instagram)}</span>
                    </a>
                  )}
                </div>
              </div>
            </CeremonialReveal>
          </section>
        )
      }

      /* ---------------- COUNTDOWN: Full-Bleed Dark-Ink Contrast Band ---------------- */
      case 'countdown':
        return (
          <section
            className="px-6 py-12 text-center"
            style={{ backgroundColor: '#161513', color: '#F8F5F0' }}
          >
            <CeremonialReveal
              tier="detail"
              delayMs={SECTION_BEAT_MS.ornament}
              instant={editMode}
              reducedMotion={reducedMotion}
              scrollContainerRef={scrollContainerRef}
            >
              <p
                className="text-[10px] font-bold uppercase tracking-[0.26em]"
                style={{ color: tokens.accentColor }}
              >
                Simpan Tanggalnya
              </p>
            </CeremonialReveal>
            <CeremonialReveal
              tier="heading"
              delayMs={SECTION_BEAT_MS.heading}
              instant={editMode}
              reducedMotion={reducedMotion}
              scrollContainerRef={scrollContainerRef}
            >
              <h2 className="inv-display mb-7 mt-1.5 text-3xl font-normal text-[#F8F5F0]">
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
              <CountdownBlock
                config={config}
                tokens={tokens}
                editMode={editMode}
                variant="editorial-dark"
              />
            </CeremonialReveal>
          </section>
        )

      /* ---------------- SCHEDULES: Architectural Typographic Columns ---------------- */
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
          <section className="px-6 py-12">
            <CeremonialReveal
              tier="heading"
              delayMs={SECTION_BEAT_MS.ornament}
              instant={editMode}
              reducedMotion={reducedMotion}
              scrollContainerRef={scrollContainerRef}
              className="mb-7 flex items-end justify-between border-b pb-4"
              style={{ borderColor: '#161513' }}
            >
              <div>
                <p
                  className="text-[10px] font-bold uppercase tracking-[0.26em]"
                  style={{ color: tokens.accentColor }}
                >
                  Agenda Acara
                </p>
                <h2
                  className="inv-display mt-1 text-3xl font-normal"
                  style={{ color: tokens.inkColor }}
                >
                  Waktu &amp; Lokasi
                </h2>
              </div>
              <span
                className="font-mono text-[10px] tracking-[0.2em]"
                style={{ color: tokens.mutedColor }}
              >
                {issueYear}
              </span>
            </CeremonialReveal>

            <div className="space-y-4">
              {config.schedules.akad.enabled && (
                <CeremonialReveal
                  tier="detail"
                  delayMs={SECTION_BEAT_MS.heading}
                  instant={editMode}
                  reducedMotion={reducedMotion}
                  scrollContainerRef={scrollContainerRef}
                >
                  <ScheduleCard
                    item={config.schedules.akad}
                    tokens={tokens}
                    editMode={editMode}
                    indexLabel="01 / AKAD"
                    hideMapsButton={config.schedules.showMap}
                  />
                </CeremonialReveal>
              )}
              {config.schedules.resepsi.enabled && (
                <CeremonialReveal
                  tier="detail"
                  delayMs={SECTION_BEAT_MS.content}
                  instant={editMode}
                  reducedMotion={reducedMotion}
                  scrollContainerRef={scrollContainerRef}
                >
                  <ScheduleCard
                    item={config.schedules.resepsi}
                    tokens={tokens}
                    editMode={editMode}
                    indexLabel={config.schedules.akad.enabled ? '02 / RESEPSI' : '01 / RESEPSI'}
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
                  variant="ivory"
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
                className="mt-5 flex items-center justify-between gap-3 border-y py-3.5 text-xs"
                style={{ borderColor: tokens.borderColor }}
              >
                <span
                  className="text-[10px] font-bold uppercase tracking-[0.22em]"
                  style={{ color: tokens.accentColor }}
                >
                  Dress Code
                </span>
                <span className="text-right font-semibold" style={{ color: tokens.inkColor }}>
                  {config.schedules.dressCode}
                </span>
              </CeremonialReveal>
            )}
          </section>
        )
      }

      /* ---------------- VIDEO: Editorial Film Spread ---------------- */
      case 'video':
        return (
          <section className="px-6 py-10">
            <CeremonialReveal
              tier="heading"
              delayMs={SECTION_BEAT_MS.ornament}
              instant={editMode}
              reducedMotion={reducedMotion}
              scrollContainerRef={scrollContainerRef}
              className="mb-4 flex items-baseline justify-between gap-2"
            >
              <h2 className="inv-display text-2xl font-normal" style={{ color: tokens.inkColor }}>
                {config.video.heading}
              </h2>
              <span
                className="text-[10px] font-bold uppercase tracking-[0.2em]"
                style={{ color: tokens.accentColor }}
              >
                Film
              </span>
            </CeremonialReveal>
            {config.video.caption && (
              <CeremonialReveal
                tier="detail"
                delayMs={SECTION_BEAT_MS.heading}
                instant={editMode}
                reducedMotion={reducedMotion}
                scrollContainerRef={scrollContainerRef}
              >
                <p className="mb-4 text-xs leading-relaxed" style={{ color: tokens.mutedColor }}>
                  {config.video.caption}
                </p>
              </CeremonialReveal>
            )}
            <CeremonialReveal
              tier="detail"
              delayMs={SECTION_BEAT_MS.content}
              instant={editMode}
              reducedMotion={reducedMotion}
              scrollContainerRef={scrollContainerRef}
            >
              <VideoBlock
                config={config}
                videoMode={videoMode}
                tokens={tokens}
                editMode={editMode}
                fallbackPoster={SHOWCASE.secondary}
              />
            </CeremonialReveal>
          </section>
        )

      /* ---------------- STORY: Magazine Chapters with Editorial Photography ---------------- */
      case 'story':
        if (config.story.items.length === 0 && !editMode) return null
        return (
          <section className="border-t px-6 py-12" style={{ borderColor: tokens.borderColor }}>
            <CeremonialReveal
              tier="heading"
              delayMs={SECTION_BEAT_MS.ornament}
              instant={editMode}
              reducedMotion={reducedMotion}
              scrollContainerRef={scrollContainerRef}
              className="mb-8 text-center"
            >
              <p
                className="text-[10px] font-bold uppercase tracking-[0.26em]"
                style={{ color: tokens.accentColor }}
              >
                Catatan Perjalanan
              </p>
              <h2
                className="inv-display mt-1 text-3xl font-normal"
                style={{ color: tokens.inkColor }}
              >
                {config.story.heading}
              </h2>
            </CeremonialReveal>

            <div className="space-y-8">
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
                    <article className="space-y-3">
                      <div
                        className="aspect-[16/10] w-full overflow-hidden border"
                        style={{ borderColor: tokens.borderColor }}
                      >
                        <img
                          src={photo}
                          alt={item.title || `Babak ${idx + 1}`}
                          loading="lazy"
                          decoding="async"
                          className="h-full w-full object-cover object-center"
                        />
                      </div>
                      <div
                        className="flex items-baseline justify-between gap-3 border-b pb-2"
                        style={{ borderColor: tokens.borderColor }}
                      >
                        <h3
                          className="inv-display text-xl font-normal"
                          style={{ color: tokens.inkColor }}
                        >
                          {item.title}
                        </h3>
                        {item.year && (
                          <span
                            className="font-mono text-[11px] font-bold tracking-[0.16em]"
                            style={{ color: tokens.accentColor }}
                          >
                            {item.year}
                          </span>
                        )}
                      </div>
                      {item.narrative && (
                        <p className="text-xs leading-relaxed" style={{ color: tokens.mutedColor }}>
                          {item.narrative}
                        </p>
                      )}
                    </article>
                  </CeremonialReveal>
                )
              })}
            </div>
          </section>
        )

      /* ---------------- GALLERY: Razor-Sharp Borderless Flush Vogue Lookbook ---------------- */
      case 'gallery':
        return (
          <section className="px-5 py-12">
            <CeremonialReveal
              tier="heading"
              delayMs={SECTION_BEAT_MS.ornament}
              instant={editMode}
              reducedMotion={reducedMotion}
              scrollContainerRef={scrollContainerRef}
              className="mb-6 flex items-end justify-between gap-2 px-1"
            >
              <div>
                <p
                  className="text-[10px] font-bold uppercase tracking-[0.26em]"
                  style={{ color: tokens.accentColor }}
                >
                  Editorial Lookbook
                </p>
                <h2
                  className="inv-display mt-1 text-3xl font-normal"
                  style={{ color: tokens.inkColor }}
                >
                  {config.gallery.heading}
                </h2>
              </div>
              <span
                className="font-mono text-[10px] tracking-[0.18em]"
                style={{ color: tokens.mutedColor }}
              >
                {String(galleryPhotos.length).padStart(2, '0')} FOTO
              </span>
            </CeremonialReveal>
            <InvitationGalleryGrid
              photos={galleryPhotos}
              tokens={tokens}
              editMode={editMode}
              variant="editorial"
              previewInStudio={previewInStudio}
              scrollContainerRef={scrollContainerRef}
            />
          </section>
        )

      /* ---------------- QR PASS + UNIFIED ALBUM ACARA STUB: Exhibition Ticket ---------------- */
      case 'qr':
        return (
          <section className="px-6 py-10">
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

      /* ---------------- ALBUM ACARA (Fallback Mandiri Jika Seksi QR Disembunyikan) ---------------- */
      case 'album':
        if (mergeAlbumIntoQr) return null
        if (!albumHref && !editMode) return null
        return (
          <section className="px-6 py-6">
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

      /* ---------------- E-GIFT ---------------- */
      case 'gift':
        return (
          <section className="px-6 py-8">
            <CeremonialReveal
              tier="detail"
              delayMs={SECTION_BEAT_MS.ornament}
              instant={editMode}
              reducedMotion={reducedMotion}
              scrollContainerRef={scrollContainerRef}
              className="text-center"
            >
              <p
                className="text-[10px] font-bold uppercase tracking-[0.26em]"
                style={{ color: tokens.accentColor }}
              >
                Amplop Digital
              </p>
            </CeremonialReveal>
            <CeremonialReveal
              tier="heading"
              delayMs={SECTION_BEAT_MS.heading}
              instant={editMode}
              reducedMotion={reducedMotion}
              scrollContainerRef={scrollContainerRef}
              className="mb-5 text-center"
            >
              <h2
                className="inv-display mt-1 text-3xl font-normal"
                style={{ color: tokens.inkColor }}
              >
                {config.gift.heading}
              </h2>
            </CeremonialReveal>
            <CeremonialReveal
              tier="detail"
              delayMs={SECTION_BEAT_MS.content}
              instant={editMode}
              reducedMotion={reducedMotion}
              scrollContainerRef={scrollContainerRef}
            >
              <GiftBlock config={config} tokens={tokens} editMode={editMode} />
            </CeremonialReveal>
          </section>
        )

      /* ---------------- WISHES ---------------- */
      case 'wishes':
        return (
          <section className="px-6 pb-10 pt-7">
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
              : 'min-h-[100dvh]'
        }`}
        style={{
          backgroundColor: containedInStage ? tokens.canvasBg : '#EAE4DA',
          color: tokens.inkColor,
        }}
      >
        <div
          className={`relative mx-auto w-full ${
            !curtain.isOpened && containedInStage
              ? 'h-full max-w-none'
              : containedInStage
                ? 'min-h-full max-w-none'
                : 'min-h-[100dvh] max-w-[460px] sm:border-x sm:shadow-soft'
          }`}
          style={{ backgroundColor: tokens.canvasBg, borderColor: tokens.borderColor }}
        >
          {/* ==================== FULL-BLEED VOGUE MAGAZINE COVER (GPU CURTAIN) ==================== */}
          {curtain.coverMounted && (
            <div
              ref={coverRef}
              data-exiting={curtain.coverExiting ? 'true' : 'false'}
              style={curtainExitStyle}
              className={`inv-curtain-layer ${
                containedInStage
                  ? 'absolute inset-x-0 top-0 h-full w-full'
                  : 'fixed inset-0 mx-auto h-[100dvh] min-h-[100svh] w-full max-w-[460px]'
              } z-50 flex flex-col justify-between overflow-hidden bg-[#161513] text-[#F8F5F0]`}
            >
              {/* Beat 1 (0ms, 1500ms): Edge-to-edge editorial photograph fades in after GPU pre-decode */}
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
                  alt={config.cover.title}
                  reducedMotion={reducedMotion || curtain.coverExiting}
                  eager={previewInStudio}
                  className={reducedMotion || curtain.coverExiting ? '' : 'inv-ken-burns'}
                />
              </CeremonialReveal>
              <div
                aria-hidden
                className="absolute inset-0"
                style={{ background: coverGradient }}
              />

              {/* Beat 2 (220ms, 1400ms): Top Magazine Masthead */}
              <CeremonialReveal
                tier="ornament"
                trigger="mount"
                ready={coverReady}
                delayMs={COVER_SEQUENCE_MS.ornament.delayMs}
                durationMs={COVER_SEQUENCE_MS.ornament.durationMs}
                y={-14}
                scale={1}
                instant={previewInStudio}
                reducedMotion={reducedMotion}
                className="relative z-10 px-6 pt-[max(1.5rem,env(safe-area-inset-top))]"
              >
                <div className="flex items-center justify-between gap-3 border-b border-white/25 pb-2.5 text-[9.5px] font-bold uppercase tracking-[0.2em] text-white/90">
                  <span className="shrink-0">The Wedding Issue</span>
                  <span className="truncate text-right tracking-[0.16em]">
                    {config.cover.dateLabel}
                  </span>
                </div>
                <div className="mt-3 flex justify-end">
                  <CoverMusicBadge
                    title={config.music.title}
                    hasAudio={audio.hasAudio}
                    playing={audio.playing}
                    onToggle={audio.toggle}
                    tokens={{ ...tokens, isDark: true, borderColor: 'rgb(255 255 255 / 0.25)' }}
                  />
                </div>
              </CeremonialReveal>

              {/* Beats 3–6: Eyebrow -> Couple Names -> Guest Nameplate + Date -> CTA */}
              <div className="relative z-10 px-6 pb-[max(2rem,env(safe-area-inset-bottom))]">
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
                    style={{ color: '#E6D6B8' }}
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
                    <h1 className="inv-display mt-2 text-[3.1rem] font-normal leading-[0.94] text-[#F8F5F0]">
                      <span className="block">{couplePair[0]}</span>
                      <span className="block pl-7">
                        <span className="italic font-light text-[#DEC89F]">&amp;</span>{' '}
                        {couplePair[1]}
                      </span>
                    </h1>
                  ) : (
                    <h1 className="inv-display mt-2 text-5xl font-normal leading-[0.98] text-[#F8F5F0]">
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
                >
                  <p className="mt-3 text-[11px] font-semibold uppercase tracking-[0.22em] text-white/75">
                    {config.cover.dateLabel}
                  </p>
                </CeremonialReveal>

                <div className="mt-6 flex items-end justify-between gap-3 border-t border-white/25 pt-4">
                  <CeremonialReveal
                    tier="detail"
                    trigger="mount"
                    ready={coverReady}
                    delayMs={COVER_SEQUENCE_MS.guestCard.delayMs}
                    durationMs={COVER_SEQUENCE_MS.guestCard.durationMs}
                    instant={previewInStudio}
                    reducedMotion={reducedMotion}
                    className="min-w-0"
                  >
                    <p className="text-[10px] uppercase tracking-[0.2em] text-white/65">
                      Kepada Yth.
                    </p>
                    <p className="mt-0.5 truncate text-sm font-semibold text-white">
                      {guestLabel}
                    </p>
                  </CeremonialReveal>

                  <CeremonialReveal
                    tier="detail"
                    trigger="mount"
                    ready={coverReady}
                    delayMs={COVER_SEQUENCE_MS.cta.delayMs}
                    durationMs={COVER_SEQUENCE_MS.cta.durationMs}
                    instant={previewInStudio}
                    reducedMotion={reducedMotion}
                    className="shrink-0"
                  >
                    <button
                      type="button"
                      onClick={handleOpen}
                      className="inv-press inline-flex min-h-[44px] shrink-0 items-center justify-center rounded-full border border-white/80 bg-white px-5 text-[11px] font-bold uppercase tracking-[0.16em] text-[#161513]"
                    >
                      {config.cover.openButtonLabel}
                    </button>
                  </CeremonialReveal>
                </div>
              </div>
            </div>
          )}

          {/* ==================== OPENED MAGAZINE INTERIOR ==================== */}
          {curtain.isOpened && (
            <div>
              {/* Full-Bleed Editorial Hero (mounts behind exiting cover — zero blank flash) */}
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
                className={`relative flex w-full flex-col justify-between overflow-hidden bg-[#161513] text-[#F8F5F0] ${
                  previewInStudio
                    ? isDesktopStage
                      ? 'h-[688px]'
                      : 'h-[650px]'
                    : isDesktopStage
                      ? 'h-[calc(100dvh-36px)] min-h-[540px]'
                      : 'h-[100dvh] min-h-[100svh]'
                } ${editMode ? 'inv-edit-section cursor-pointer' : ''}`}
              >
                <div className="pointer-events-none absolute inset-0 overflow-hidden">
                  <AmbientHeroMedia
                    mediaType={config.cover.heroMediaType}
                    videoUrl={config.cover.heroVideoUrl}
                    posterUrl={heroUrl}
                    alt={config.cover.title}
                    reducedMotion={reducedMotion}
                    eager={previewInStudio}
                    className={reducedMotion ? '' : 'inv-ken-burns'}
                  />
                </div>
                <div
                  aria-hidden
                  className="pointer-events-none absolute inset-0"
                  style={{ background: coverGradient }}
                />

                <div className="relative z-10 px-6 pt-[max(1.5rem,env(safe-area-inset-top))]">
                  <div className="flex items-center justify-between gap-3 border-b border-white/25 pb-2.5 text-[9.5px] font-bold uppercase tracking-[0.2em] text-white/85">
                    <span className="shrink-0">The Wedding Issue</span>
                    <span className="truncate text-right tracking-[0.16em]">
                      {config.cover.dateLabel}
                    </span>
                  </div>
                </div>

                <div className="relative z-10 px-6 pb-[max(2rem,env(safe-area-inset-bottom))]">
                  <CeremonialReveal
                    tier="detail"
                    trigger="mount"
                    delayMs={240}
                    instant={immediatelyOpened || previewInStudio}
                    reducedMotion={reducedMotion}
                  >
                    <p
                      className="text-[10px] font-bold uppercase tracking-[0.28em]"
                      style={{ color: '#E6D6B8' }}
                    >
                      {config.cover.eyebrow}
                    </p>
                  </CeremonialReveal>
                  <CeremonialReveal
                    tier="heading"
                    trigger="mount"
                    delayMs={420}
                    instant={immediatelyOpened || previewInStudio}
                    reducedMotion={reducedMotion}
                  >
                    {couplePair ? (
                      <h1 className="inv-display mt-2 text-[3rem] font-normal leading-[0.94] text-[#F8F5F0]">
                        <span className="block">{couplePair[0]}</span>
                        <span className="block pl-7">
                          <span className="italic font-light text-[#DEC89F]">&amp;</span>{' '}
                          {couplePair[1]}
                        </span>
                      </h1>
                    ) : (
                      <h1 className="inv-display mt-2 text-5xl font-normal leading-[0.98] text-[#F8F5F0]">
                        {config.cover.title}
                      </h1>
                    )}
                  </CeremonialReveal>
                  <CeremonialReveal
                    tier="detail"
                    trigger="mount"
                    delayMs={640}
                    instant={immediatelyOpened || previewInStudio}
                    reducedMotion={reducedMotion}
                  >
                    <p className="mt-3 max-w-[300px] text-xs leading-relaxed text-white/80">
                      {config.cover.subtitle}
                    </p>
                    <div className="mt-5 flex items-center justify-between border-t border-white/25 pt-3 text-[10px] font-bold uppercase tracking-[0.22em] text-white/75">
                      <span>{config.cover.dateLabel}</span>
                      <span className="inline-flex items-center gap-1">
                        Gulir <ArrowDown size={11} aria-hidden />
                      </span>
                    </div>
                  </CeremonialReveal>
                </div>
              </div>

              {/* Below-the-fold sections mount AFTER cover exit finishes so curtain stays locked at 60fps */}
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

                  {/* Colophon Footer */}
                  <footer
                    className="inv-section-cv border-t px-6 pb-[max(3.5rem,calc(env(safe-area-inset-bottom)+2.5rem))] pt-12 text-center"
                    style={{ borderColor: tokens.borderColor }}
                  >
                    <CeremonialReveal
                      tier="detail"
                      delayMs={SECTION_BEAT_MS.ornament}
                      instant={editMode}
                      reducedMotion={reducedMotion}
                      scrollContainerRef={scrollContainerRef}
                    >
                      <p
                        className="text-[10px] font-bold uppercase tracking-[0.28em]"
                        style={{ color: tokens.accentColor }}
                      >
                        Terima Kasih
                      </p>
                    </CeremonialReveal>
                    <CeremonialReveal
                      tier="heading"
                      delayMs={SECTION_BEAT_MS.heading}
                      instant={editMode}
                      reducedMotion={reducedMotion}
                      scrollContainerRef={scrollContainerRef}
                    >
                      <p
                        className="inv-display mt-2 text-3xl font-normal"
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
                        className="mx-auto mt-2 max-w-[280px] text-xs leading-relaxed"
                        style={{ color: tokens.mutedColor }}
                      >
                        Merupakan kehormatan besar menyambut kehadiran dan doa restu Anda.
                      </p>
                      <p
                        className="mt-6 text-[9.5px] font-bold uppercase tracking-[0.28em]"
                        style={{ color: tokens.mutedColor, opacity: 0.6 }}
                      >
                        NERO EDITORIAL EDITION
                      </p>
                    </CeremonialReveal>
                  </footer>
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
