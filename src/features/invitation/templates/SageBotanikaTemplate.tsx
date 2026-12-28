/**
 * Template Basic 2: Sage Botanika (`sage-botanika`)
 * Estetika: Sunlit Organic Garden / Modern Romance — krem matahari `#FBF9F4`,
 * eukaliptus lembut `#E8EFE9`, hutan botani `#1E352B`, emas terakota `#B58E63`,
 * jendela foto lengkung Romawi penuh cahaya (`potrait-1`), kaligrafi `Pinyon Script`,
 * foto tumpang tindih dengan kartu cerita (`potrait-3`, `lanscape-4`), dan filmstrip galeri.
 */
import { useMemo, useState } from 'react'
import { AnimatePresence, MotionConfig, motion } from 'framer-motion'
import { AtSign, Leaf } from 'lucide-react'
import { fullName } from '../../../lib/guests'
import {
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
  FloatingInvitationChrome,
  GiftBlock,
  InvitationGalleryGrid,
  LUXURY_EASE,
  QrAccessCardBlock,
  ScheduleCard,
  SpringReveal,
  useInvitationAudio,
  VideoBlock,
  WishesBlock,
  type GalleryDisplayPhoto,
  type InvitationTemplateProps,
  type TemplateVisualTokens,
} from '../widgets'

const SHOWCASE = TEMPLATE_SHOWCASE_MEDIA['sage-botanika']

function FineBotanicalBranch({ color, className = '' }: { color: string; className?: string }) {
  return (
    <svg viewBox="0 0 120 120" fill="none" className={className} aria-hidden>
      <path
        d="M14 108C36 82 64 50 104 16"
        stroke={color}
        strokeWidth="1"
        strokeLinecap="round"
        opacity="0.45"
      />
      <path
        d="M42 78C36 62 42 48 56 44C58 58 52 72 42 78Z"
        stroke={color}
        strokeWidth="1"
        opacity="0.35"
      />
      <path
        d="M68 52C76 38 90 32 102 36C96 50 82 56 68 52Z"
        stroke={color}
        strokeWidth="1"
        opacity="0.35"
      />
      <path
        d="M54 66C66 64 78 70 84 82C70 84 58 78 54 66Z"
        stroke={color}
        strokeWidth="1"
        opacity="0.28"
      />
    </svg>
  )
}

export default function SageBotanikaTemplate(props: InvitationTemplateProps) {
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
    forceOpened = false,
    selectedTarget,
    onSelectTarget,
    onMoveSection,
    onToggleSection,
  } = props

  const [opened, setOpened] = useState(Boolean(forceOpened || editMode))
  const isOpened = Boolean(forceOpened || editMode || opened)

  const audio = useInvitationAudio(config.music.audioUrl, config.music.enabled)

  const accent = config.style.accentColor || '#1E352B'
  const warmGold = '#B58E63'
  const tokens: TemplateVisualTokens = useMemo(
    () => ({
      isDark: false,
      canvasBg: '#FBF9F4',
      surfaceBg: '#FFFFFF',
      elevatedBg: '#E8EFE9',
      inkColor: '#1E352B',
      mutedColor: '#566A60',
      borderColor: '#D6E0D7',
      accentColor: accent,
      accentTextOnSolid: '#FBF9F4',
      accentSoftBg: `color-mix(in srgb, ${accent} 11%, #FBF9F4)`,
      cardRadius: '24px',
      qrCardVariant: 'botanical',
    }),
    [accent],
  )

  const fontClass = `inv-font-${config.style.fontPairing}`
  const heroUrl = sanitizeAssetUrl(config.cover.heroPhotoUrl) || SHOWCASE.hero
  const guestLabel = fullName(guest)
  const visibleSections = useMemo(
    () => config.sections.filter((s) => s.visible),
    [config.sections],
  )
  const visibleIds = useMemo(() => visibleSections.map((s) => s.id), [visibleSections])

  const galleryPhotos: GalleryDisplayPhoto[] = useMemo(() => {
    if (config.gallery.photos.length > 0) {
      return config.gallery.photos.map((p) => ({
        id: p.id,
        url: p.url,
        caption: p.caption,
      }))
    }
    return SHOWCASE.gallery.map((g) => ({ ...g }))
  }, [config.gallery.photos])

  const handleOpen = () => {
    if (editMode) return
    setOpened(true)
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
      /* ---------------- QUOTE: Soft Eucalyptus Organic Band ---------------- */
      case 'quote':
        return (
          <section className="px-5 py-8">
            <SpringReveal instant={editMode} mode="spring">
              <div
                className="relative overflow-hidden rounded-[28px] px-6 py-9 text-center"
                style={{ backgroundColor: '#E8EFE9' }}
              >
                <FineBotanicalBranch
                  color={warmGold}
                  className="pointer-events-none absolute -right-4 -top-4 h-28 w-28"
                />
                <span className="inv-script text-3xl" style={{ color: warmGold }}>
                  Love &amp; Blessing
                </span>
                <p
                  className="inv-heading mt-3 text-[19px] font-normal italic leading-[1.6]"
                  style={{ color: tokens.inkColor }}
                >
                  “{config.quote.text}”
                </p>
                {config.quote.source && (
                  <p
                    className="mt-4 text-[11px] font-bold uppercase tracking-[0.2em]"
                    style={{ color: warmGold }}
                  >
                    {config.quote.source}
                  </p>
                )}
              </div>
            </SpringReveal>
          </section>
        )

      /* ---------------- COUPLE: Sculpted Arch + Overlapping Nameplates ---------------- */
      case 'couple': {
        const bridePhoto = sanitizeAssetUrl(config.couple.bride.photoUrl) || SHOWCASE.bride
        const groomPhoto = sanitizeAssetUrl(config.couple.groom.photoUrl) || SHOWCASE.groom
        const pair = [
          {
            key: 'bride',
            scriptRole: 'The Bride',
            person: config.couple.bride,
            photo: bridePhoto,
            alignRight: false,
            objPos: 'object-[50%_20%]',
          },
          {
            key: 'groom',
            scriptRole: 'The Groom',
            person: config.couple.groom,
            photo: groomPhoto,
            alignRight: true,
            objPos: 'object-[50%_30%]',
          },
        ]

        return (
          <section className="px-5 py-10">
            <div className="mb-7 text-center">
              <p className="inv-script text-3xl" style={{ color: warmGold }}>
                Mempelai Berbahagia
              </p>
              <p
                className="mx-auto mt-2 max-w-[300px] text-xs leading-relaxed"
                style={{ color: tokens.mutedColor }}
              >
                {config.couple.introNote}
              </p>
            </div>

            <div className="space-y-8">
              {pair.map(({ key, scriptRole, person, photo, alignRight, objPos }) => {
                const igUrl = person.instagram
                  ? sanitizeExternalHttpUrl(
                      person.instagram.startsWith('http')
                        ? person.instagram
                        : `https://instagram.com/${formatIg(person.instagram)}`,
                    )
                  : null
                return (
                  <SpringReveal key={key} instant={editMode} mode="spring">
                    <div className="relative">
                      <div
                        className={`w-[78%] overflow-hidden border p-1.5 ${
                          alignRight ? 'ml-auto' : ''
                        }`}
                        style={{
                          borderRadius: '999px 999px 22px 22px',
                          borderColor: warmGold,
                          backgroundColor: tokens.surfaceBg,
                        }}
                      >
                        <div
                          className="aspect-[3/4] w-full overflow-hidden"
                          style={{ borderRadius: '999px 999px 17px 17px' }}
                        >
                          <img
                            src={photo}
                            alt={person.fullName || person.shortName}
                            loading="lazy"
                            className={`h-full w-full object-cover ${objPos}`}
                          />
                        </div>
                      </div>

                      {/* Overlapping warm-cream card tucked over lower portrait edge */}
                      <div
                        className={`relative z-10 -mt-12 w-[82%] rounded-[22px] border p-4 shadow-soft ${
                          alignRight ? 'mr-auto text-left' : 'ml-auto text-right'
                        }`}
                        style={{
                          backgroundColor: '#FBF9F4',
                          borderColor: tokens.borderColor,
                        }}
                      >
                        <span className="inv-script text-2xl" style={{ color: warmGold }}>
                          {scriptRole}
                        </span>
                        <h3
                          className="inv-heading mt-0.5 text-2xl font-medium leading-tight"
                          style={{ color: tokens.inkColor }}
                        >
                          {person.fullName || person.shortName}
                        </h3>
                        {person.parentNote && (
                          <p
                            className="mt-1 text-xs leading-relaxed"
                            style={{ color: tokens.mutedColor }}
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
                            className="inv-press mt-2 inline-flex items-center gap-1 text-[11px] font-bold"
                            style={{ color: tokens.accentColor }}
                          >
                            <AtSign size={11} aria-hidden />
                            <span>{formatIg(person.instagram)}</span>
                          </a>
                        )}
                      </div>
                    </div>
                  </SpringReveal>
                )
              })}
            </div>
          </section>
        )
      }

      /* ---------------- COUNTDOWN: Sunlit Botanical Keepsake Band ---------------- */
      case 'countdown':
        return (
          <section className="px-5 py-8">
            <SpringReveal instant={editMode} mode="spring">
              <div
                className="rounded-[28px] border px-5 py-8 text-center"
                style={{
                  backgroundColor: '#E8EFE9',
                  borderColor: tokens.borderColor,
                }}
              >
                <span className="inv-script text-3xl" style={{ color: warmGold }}>
                  Menghitung Hari
                </span>
                <h2
                  className="inv-heading mb-6 mt-1 text-2xl font-medium"
                  style={{ color: tokens.inkColor }}
                >
                  {config.countdown.heading}
                </h2>
                <CountdownBlock
                  config={config}
                  tokens={tokens}
                  editMode={editMode}
                  variant="botanical"
                />
              </div>
            </SpringReveal>
          </section>
        )

      /* ---------------- SCHEDULES: Overlapping Garden Photo + Cream Cards ---------------- */
      case 'schedules': {
        const hasAny = config.schedules.akad.enabled || config.schedules.resepsi.enabled
        if (!hasAny && !editMode) return null
        return (
          <section className="px-5 py-10">
            <SpringReveal instant={editMode} mode="spring">
              {/* Sunlit outdoor garden toast photo crowning the schedule */}
              <div className="relative aspect-[16/10] w-full overflow-hidden rounded-[26px]">
                <img
                  src={SHOWCASE.secondary}
                  alt="Suasana perayaan taman"
                  loading="lazy"
                  className="h-full w-full object-cover object-center"
                />
                <div
                  aria-hidden
                  className="absolute inset-0"
                  style={{
                    background:
                      'linear-gradient(180deg, rgb(30 53 43 / 0.12) 0%, rgb(30 53 43 / 0.72) 100%)',
                  }}
                />
                <div className="absolute bottom-11 left-5 right-5 text-white">
                  <span className="inv-script text-3xl text-[#E8D4B4]">Rangkaian Acara</span>
                  <h2 className="inv-heading text-2xl font-medium leading-tight text-white">
                    Akad &amp; Resepsi Taman
                  </h2>
                </div>
              </div>

              {/* Overlapping Schedule Cards */}
              <div className="relative z-10 -mt-8 space-y-3.5 px-2">
                {config.schedules.akad.enabled && (
                  <ScheduleCard item={config.schedules.akad} tokens={tokens} editMode={editMode} />
                )}
                {config.schedules.resepsi.enabled && (
                  <ScheduleCard
                    item={config.schedules.resepsi}
                    tokens={tokens}
                    editMode={editMode}
                  />
                )}
                {config.schedules.dressCode && (
                  <div
                    className="rounded-2xl border px-4 py-3 text-center"
                    style={{
                      backgroundColor: '#E8EFE9',
                      borderColor: tokens.borderColor,
                    }}
                  >
                    <p
                      className="text-[10px] font-bold uppercase tracking-[0.2em]"
                      style={{ color: warmGold }}
                    >
                      Dress Code
                    </p>
                    <p className="mt-0.5 text-xs font-semibold" style={{ color: tokens.inkColor }}>
                      {config.schedules.dressCode}
                    </p>
                  </div>
                )}
              </div>
            </SpringReveal>
          </section>
        )
      }

      /* ---------------- VIDEO ---------------- */
      case 'video':
        return (
          <section className="px-5 py-8">
            <div className="mb-4 text-center">
              <span className="inv-script text-3xl" style={{ color: warmGold }}>
                Our Film
              </span>
              <h2 className="inv-heading text-2xl font-medium" style={{ color: tokens.inkColor }}>
                {config.video.heading}
              </h2>
              {config.video.caption && (
                <p className="mt-1 text-xs leading-relaxed" style={{ color: tokens.mutedColor }}>
                  {config.video.caption}
                </p>
              )}
            </div>
            <VideoBlock
              config={config}
              videoMode={videoMode}
              tokens={tokens}
              editMode={editMode}
              fallbackPoster={SHOWCASE.secondary}
            />
          </section>
        )

      /* ---------------- STORY: Overlapping Arch/Capsule Photo + Story Cards ---------------- */
      case 'story':
        if (config.story.items.length === 0 && !editMode) return null
        return (
          <section className="px-5 py-10">
            <div className="mb-6 text-center">
              <span className="inv-script text-3xl" style={{ color: warmGold }}>
                Kisah Kami
              </span>
              <h2 className="inv-heading text-2xl font-medium" style={{ color: tokens.inkColor }}>
                {config.story.heading}
              </h2>
            </div>

            <div className="space-y-6">
              {config.story.items.map((item, idx) => {
                const photo =
                  sanitizeAssetUrl(item.photoUrl) ||
                  SHOWCASE.storyPhotos[idx % SHOWCASE.storyPhotos.length]
                return (
                  <SpringReveal key={item.id} instant={editMode} mode="spring" delay={idx * 0.05}>
                    <article className="relative">
                      <div className="aspect-[16/10] w-full overflow-hidden rounded-[24px]">
                        <img
                          src={photo}
                          alt={item.title || 'Momen kisah cinta'}
                          loading="lazy"
                          className="h-full w-full object-cover object-[50%_28%]"
                        />
                      </div>
                      <div
                        className="relative z-10 mx-3 -mt-7 rounded-[20px] border p-4 shadow-soft"
                        style={{
                          backgroundColor: tokens.surfaceBg,
                          borderColor: tokens.borderColor,
                        }}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <h3
                            className="inv-heading text-xl font-medium"
                            style={{ color: tokens.inkColor }}
                          >
                            {item.title}
                          </h3>
                          {item.year && (
                            <span
                              className="shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-bold tabular-nums"
                              style={{ backgroundColor: '#E8EFE9', color: tokens.inkColor }}
                            >
                              {item.year}
                            </span>
                          )}
                        </div>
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

      /* ---------------- GALLERY: Horizontal Snap Filmstrip + Mini Grid ---------------- */
      case 'gallery':
        return (
          <section className="px-5 py-10">
            <div className="mb-5 text-center">
              <span className="inv-script text-3xl" style={{ color: warmGold }}>
                Potret Bahagia
              </span>
              <h2 className="inv-heading text-2xl font-medium" style={{ color: tokens.inkColor }}>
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
              variant="filmstrip"
            />
          </section>
        )

      /* ---------------- QR PASS ---------------- */
      case 'qr':
        return (
          <section className="px-5 py-8">
            <QrAccessCardBlock
              config={config}
              guest={guest}
              eventName={eventName}
              tokens={tokens}
              editMode={editMode}
            />
          </section>
        )

      /* ---------------- ALBUM ACARA ---------------- */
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

      /* ---------------- E-GIFT ---------------- */
      case 'gift':
        return (
          <section className="px-5 py-10">
            <div className="mb-4 text-center">
              <span className="inv-script text-3xl" style={{ color: warmGold }}>
                Tanda Kasih
              </span>
              <h2 className="inv-heading text-2xl font-medium" style={{ color: tokens.inkColor }}>
                {config.gift.heading}
              </h2>
            </div>
            <GiftBlock config={config} tokens={tokens} editMode={editMode} />
          </section>
        )

      /* ---------------- WISHES ---------------- */
      case 'wishes':
        return (
          <section className="px-5 py-8">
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
        className={`${fontClass} inv-body min-h-[100dvh] w-full`}
        style={{
          backgroundColor: previewInStudio ? tokens.canvasBg : '#E4ECE5',
          color: tokens.inkColor,
        }}
      >
        <div
          className={`relative mx-auto min-h-[100dvh] w-full max-w-[460px] ${
            previewInStudio ? '' : 'border-x shadow-soft'
          }`}
          style={{ backgroundColor: tokens.canvasBg, borderColor: tokens.borderColor }}
        >
          {/* ==================== SUNLIT ROMAN ARCH COVER (100svh) ==================== */}
          <AnimatePresence>
            {!isOpened && (
              <motion.div
                key="sage-cover"
                initial={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: '-100%' }}
                transition={{ duration: 0.72, ease: LUXURY_EASE }}
                className={`${
                  previewInStudio ? 'absolute inset-0 h-[680px]' : 'fixed inset-0 h-[100svh]'
                } z-50 mx-auto flex w-full max-w-[460px] flex-col justify-between overflow-hidden px-5 pb-[max(1.75rem,env(safe-area-inset-bottom))] pt-[max(1.25rem,env(safe-area-inset-top))]`}
                style={{ backgroundColor: '#FBF9F4' }}
              >
                <FineBotanicalBranch
                  color={warmGold}
                  className="pointer-events-none absolute -right-5 -top-3 h-36 w-36"
                />
                <FineBotanicalBranch
                  color="#3B6650"
                  className="pointer-events-none absolute -bottom-6 -left-6 h-36 w-36 rotate-180"
                />

                {/* Top tiny music toggle + date */}
                <div className="relative z-10 flex items-center justify-between gap-2">
                  <span
                    className="inline-flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.22em]"
                    style={{ color: warmGold }}
                  >
                    <Leaf size={12} aria-hidden />
                    {config.cover.dateLabel}
                  </span>
                  <CoverMusicBadge
                    title={config.music.title}
                    hasAudio={audio.hasAudio}
                    playing={audio.playing}
                    onToggle={audio.toggle}
                    tokens={tokens}
                  />
                </div>

                {/* Tall Sculpted Roman Arch Photo Window (~68% screen height) */}
                <div className="relative z-10 my-2 flex min-h-0 flex-1 flex-col items-center justify-center">
                  <div
                    className="relative h-full max-h-[430px] w-full max-w-[340px] overflow-hidden border p-2 shadow-soft"
                    style={{
                      borderRadius: '999px 999px 22px 22px',
                      borderColor: warmGold,
                      backgroundColor: '#FFFFFF',
                    }}
                  >
                    <div
                      className="relative h-full w-full overflow-hidden"
                      style={{ borderRadius: '999px 999px 16px 16px' }}
                    >
                      <motion.img
                        src={heroUrl}
                        alt={config.cover.title}
                        initial={{ scale: 1.07 }}
                        animate={{ scale: 1.0 }}
                        transition={{ duration: 12, ease: 'easeOut' }}
                        className="h-full w-full object-cover object-[50%_20%]"
                      />
                      <div
                        aria-hidden
                        className="absolute inset-0"
                        style={{
                          background:
                            'linear-gradient(180deg, transparent 48%, rgb(22 39 31 / 0.78) 100%)',
                        }}
                      />

                      {/* Pinyon Script + Airy Cormorant Garamond straddling lower arch */}
                      <div className="absolute inset-x-4 bottom-5 text-center text-white">
                        <p className="inv-script text-3xl text-[#F2DEC0]">
                          {config.cover.eyebrow}
                        </p>
                        <h1 className="inv-heading mt-0.5 text-3xl font-normal tracking-[0.06em] text-white sm:text-4xl">
                          {config.cover.title}
                        </h1>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Guest Nameplate + Tactile Forest-Green Pill CTA */}
                <motion.div
                  initial={{ opacity: 0, y: 14 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.65, ease: LUXURY_EASE, delay: 0.18 }}
                  className="relative z-10 space-y-3 text-center"
                >
                  <div>
                    <p
                      className="text-[10px] font-semibold uppercase tracking-[0.2em]"
                      style={{ color: tokens.mutedColor }}
                    >
                      Kepada Yth.
                    </p>
                    <p
                      className="mt-0.5 text-base font-bold [overflow-wrap:anywhere]"
                      style={{ color: tokens.inkColor }}
                    >
                      {guestLabel}
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={handleOpen}
                    className="inv-press inline-flex min-h-[48px] min-w-[220px] items-center justify-center rounded-full px-7 text-xs font-bold uppercase tracking-[0.16em] shadow-soft"
                    style={{
                      backgroundColor: tokens.accentColor,
                      color: tokens.accentTextOnSolid,
                    }}
                  >
                    {config.cover.openButtonLabel}
                  </button>
                </motion.div>
              </motion.div>
            )}
          </AnimatePresence>

          {/* ==================== OPENED GARDEN INTERIOR ==================== */}
          <div className={isOpened ? 'pb-24' : 'hidden'}>
            {/* Sunlit Arch Hero */}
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
              className={`relative overflow-hidden px-5 pb-8 pt-7 text-center ${
                editMode ? 'inv-edit-section cursor-pointer' : ''
              }`}
            >
              <FineBotanicalBranch
                color={warmGold}
                className="pointer-events-none absolute -right-5 top-0 h-32 w-32"
              />
              <div
                className="relative mx-auto aspect-[3/4] max-w-[330px] overflow-hidden border p-2 shadow-soft"
                style={{
                  borderRadius: '999px 999px 22px 22px',
                  borderColor: warmGold,
                  backgroundColor: '#FFFFFF',
                }}
              >
                <div
                  className="relative h-full w-full overflow-hidden"
                  style={{ borderRadius: '999px 999px 16px 16px' }}
                >
                  <img
                    src={heroUrl}
                    alt={config.cover.title}
                    className="h-full w-full object-cover object-[50%_20%]"
                  />
                  <div
                    aria-hidden
                    className="absolute inset-0"
                    style={{
                      background:
                        'linear-gradient(180deg, transparent 52%, rgb(22 39 31 / 0.72) 100%)',
                    }}
                  />
                  <div className="absolute inset-x-4 bottom-5 text-white">
                    <p className="inv-script text-3xl text-[#F2DEC0]">{config.cover.eyebrow}</p>
                  </div>
                </div>
              </div>

              <h1
                className="inv-heading -mt-3 relative z-10 text-4xl font-normal tracking-[0.04em]"
                style={{ color: tokens.inkColor }}
              >
                {config.cover.title}
              </h1>
              <p
                className="mt-2 text-[11px] font-bold uppercase tracking-[0.22em]"
                style={{ color: warmGold }}
              >
                {config.cover.dateLabel}
              </p>
              <p
                className="mx-auto mt-3 max-w-[300px] text-xs leading-relaxed"
                style={{ color: tokens.mutedColor }}
              >
                {config.cover.subtitle}
              </p>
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

            <footer className="px-6 py-12 text-center">
              <span className="inv-script text-4xl" style={{ color: warmGold }}>
                Thank You
              </span>
              <p
                className="inv-heading mt-1 text-3xl font-normal"
                style={{ color: tokens.inkColor }}
              >
                {config.cover.title}
              </p>
              <p className="mt-2 text-xs" style={{ color: tokens.mutedColor }}>
                Sampai berjumpa di taman penuh kebahagiaan kami.
              </p>
            </footer>
          </div>

          <FloatingInvitationChrome
            opened={isOpened}
            visibleSectionIds={visibleIds}
            tokens={tokens}
            hasAudio={audio.hasAudio}
            audioPlaying={audio.playing}
            onToggleAudio={audio.toggle}
            previewInStudio={previewInStudio}
          />
        </div>
      </div>
    </MotionConfig>
  )
}
