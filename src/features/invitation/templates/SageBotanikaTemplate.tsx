/**
 * Template Basic 2: Sage Botanika (`sage-botanika`)
 * Estetika: taman eukaliptus modern yang segar & asimetris, ilustrasi siluet
 * daun halus, tipografi organik lembut, dan kartu kisah bernapas lega.
 */
import { useMemo, useState } from 'react'
import { ArrowDownRight, AtSign, Leaf } from 'lucide-react'
import { fullName } from '../../../lib/guests'
import {
  sanitizeAssetUrl,
  sanitizeExternalHttpUrl,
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
  QrAccessCardBlock,
  RevealBlock,
  ScheduleCard,
  useInvitationAudio,
  VideoBlock,
  WishesBlock,
  type InvitationTemplateProps,
  type TemplateVisualTokens,
} from '../widgets'

function BotanicalSprig({ color, className = '' }: { color: string; className?: string }) {
  return (
    <svg
      viewBox="0 0 120 120"
      fill="none"
      className={className}
      aria-hidden
    >
      <path
        d="M16 106C36 82 64 52 102 18"
        stroke={color}
        strokeWidth="1.25"
        strokeLinecap="round"
        opacity="0.45"
      />
      <path
        d="M42 78C36 62 42 48 56 44C58 58 52 72 42 78Z"
        stroke={color}
        strokeWidth="1.2"
        opacity="0.38"
      />
      <path
        d="M66 54C74 40 88 34 100 38C94 52 80 58 66 54Z"
        stroke={color}
        strokeWidth="1.2"
        opacity="0.38"
      />
      <path
        d="M54 66C66 64 78 70 84 82C70 84 58 78 54 66Z"
        stroke={color}
        strokeWidth="1.2"
        opacity="0.32"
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

  const accent = config.style.accentColor || '#3E6B53'
  const tokens: TemplateVisualTokens = useMemo(
    () => ({
      isDark: false,
      canvasBg: '#EFF3EE',
      surfaceBg: '#FBFDFB',
      elevatedBg: '#E6EEE6',
      inkColor: '#1C2A22',
      mutedColor: '#53655B',
      borderColor: '#D4E0D6',
      accentColor: accent,
      accentTextOnSolid: '#FFFFFF',
      accentSoftBg: `color-mix(in srgb, ${accent} 13%, #FBFDFB)`,
      cardRadius: '22px',
      qrCardVariant: 'botanical',
    }),
    [accent],
  )

  const fontClass = `inv-font-${config.style.fontPairing}`
  const heroUrl = sanitizeAssetUrl(config.cover.heroPhotoUrl)
  const guestLabel = fullName(guest)
  const visibleSections = useMemo(
    () => config.sections.filter((s) => s.visible),
    [config.sections],
  )
  const visibleIds = useMemo(() => visibleSections.map((s) => s.id), [visibleSections])

  const handleOpen = () => {
    if (editMode) return
    setOpened(true)
    if (config.music.enabled && config.music.autoplayOnOpen) {
      audio.unlockAndPlay()
    }
  }

  const renderSectionContent = (id: InvitationSectionId) => {
    switch (id) {
      case 'quote':
        return (
          <section className="px-5 py-7">
            <div
              className="relative overflow-hidden rounded-[26px] border p-6"
              style={{
                backgroundColor: tokens.surfaceBg,
                borderColor: tokens.borderColor,
              }}
            >
              <BotanicalSprig
                color={tokens.accentColor}
                className="pointer-events-none absolute -right-4 -top-4 h-28 w-28"
              />
              <Leaf size={18} style={{ color: tokens.accentColor }} aria-hidden />
              <p
                className="inv-heading mt-3 text-[15px] leading-relaxed"
                style={{ color: tokens.inkColor }}
              >
                “{config.quote.text}”
              </p>
              {config.quote.source && (
                <p
                  className="mt-3 text-xs font-bold"
                  style={{ color: tokens.accentColor }}
                >
                  {config.quote.source}
                </p>
              )}
            </div>
          </section>
        )

      case 'couple': {
        const bridePhoto = sanitizeAssetUrl(config.couple.bride.photoUrl)
        const groomPhoto = sanitizeAssetUrl(config.couple.groom.photoUrl)
        const items = [
          { key: 'bride', role: 'Mempelai Wanita', person: config.couple.bride, photo: bridePhoto, flip: false },
          { key: 'groom', role: 'Mempelai Pria', person: config.couple.groom, photo: groomPhoto, flip: true },
        ]
        return (
          <section className="px-5 py-7">
            <div className="mb-5">
              <span
                className="inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[11px] font-bold"
                style={{ backgroundColor: tokens.accentSoftBg, color: tokens.accentColor }}
              >
                <Leaf size={12} aria-hidden /> Dua Hati Satu Langkah
              </span>
              <p className="mt-2.5 text-xs leading-relaxed" style={{ color: tokens.mutedColor }}>
                {config.couple.introNote}
              </p>
            </div>

            <div className="space-y-3.5">
              {items.map(({ key, role, person, photo, flip }) => {
                const igUrl = person.instagram
                  ? sanitizeExternalHttpUrl(
                      person.instagram.startsWith('http')
                        ? person.instagram
                        : `https://instagram.com/${person.instagram.replace(/^@/, '')}`,
                    )
                  : null
                return (
                  <article
                    key={key}
                    className={`flex items-center gap-4 rounded-[24px] border p-4 ${
                      flip ? 'flex-row-reverse text-right' : 'text-left'
                    }`}
                    style={{
                      backgroundColor: tokens.surfaceBg,
                      borderColor: tokens.borderColor,
                    }}
                  >
                    <div
                      className="h-28 w-24 shrink-0 overflow-hidden rounded-[18px] border"
                      style={{
                        borderColor: tokens.borderColor,
                        backgroundColor: tokens.elevatedBg,
                      }}
                    >
                      {photo ? (
                        <img
                          src={photo}
                          alt={person.fullName || person.shortName}
                          loading="lazy"
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        <div
                          className="inv-heading flex h-full w-full items-center justify-center text-3xl font-semibold"
                          style={{ color: tokens.accentColor }}
                        >
                          {(person.shortName || person.fullName || 'M')[0]?.toUpperCase()}
                        </div>
                      )}
                    </div>

                    <div className="min-w-0 flex-1">
                      <p
                        className="text-[10px] font-bold uppercase tracking-[0.14em]"
                        style={{ color: tokens.accentColor }}
                      >
                        {role}
                      </p>
                      <h3
                        className="inv-heading mt-1 text-xl font-semibold leading-snug"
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
                          <AtSign size={12} aria-hidden />
                          <span>{person.instagram.replace(/^@/, '').replace(/^https?:\/\/(www\.)?instagram\.com\//i, '').replace(/\/$/, '')}</span>
                        </a>
                      )}
                    </div>
                  </article>
                )
              })}
            </div>
          </section>
        )
      }

      case 'countdown':
        return (
          <section className="px-5 py-7">
            <div
              className="rounded-[26px] border p-5"
              style={{
                backgroundColor: tokens.surfaceBg,
                borderColor: tokens.borderColor,
              }}
            >
              <h2
                className="inv-heading mb-4 text-center text-xl font-semibold"
                style={{ color: tokens.inkColor }}
              >
                {config.countdown.heading}
              </h2>
              <CountdownBlock config={config} tokens={tokens} editMode={editMode} />
            </div>
          </section>
        )

      case 'schedules': {
        const hasAny = config.schedules.akad.enabled || config.schedules.resepsi.enabled
        if (!hasAny && !editMode) return null
        return (
          <section className="px-5 py-7">
            <div className="mb-4 flex items-end justify-between gap-2">
              <div>
                <p
                  className="text-[11px] font-bold uppercase tracking-[0.14em]"
                  style={{ color: tokens.accentColor }}
                >
                  Simpan Tanggalnya
                </p>
                <h2 className="inv-heading mt-0.5 text-2xl font-semibold" style={{ color: tokens.inkColor }}>
                  Rangkaian Acara
                </h2>
              </div>
              {config.schedules.dressCode && (
                <span
                  className="rounded-full px-3 py-1 text-[11px] font-bold"
                  style={{ backgroundColor: tokens.accentSoftBg, color: tokens.accentColor }}
                >
                  {config.schedules.dressCode}
                </span>
              )}
            </div>

            <div className="space-y-3">
              {config.schedules.akad.enabled && (
                <ScheduleCard item={config.schedules.akad} tokens={tokens} editMode={editMode} />
              )}
              {config.schedules.resepsi.enabled && (
                <ScheduleCard item={config.schedules.resepsi} tokens={tokens} editMode={editMode} />
              )}
            </div>
          </section>
        )
      }

      case 'video':
        return (
          <section className="px-5 py-7">
            <div className="mb-3.5">
              <h2 className="inv-heading text-2xl font-semibold" style={{ color: tokens.inkColor }}>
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
            />
          </section>
        )

      case 'story':
        if (config.story.items.length === 0 && !editMode) return null
        return (
          <section className="px-5 py-7">
            <h2 className="inv-heading mb-4 text-2xl font-semibold" style={{ color: tokens.inkColor }}>
              {config.story.heading}
            </h2>
            <div className="space-y-3">
              {config.story.items.map((item) => {
                const safePhoto = sanitizeAssetUrl(item.photoUrl)
                return (
                  <article
                    key={item.id}
                    className="overflow-hidden rounded-[22px] border"
                    style={{
                      backgroundColor: tokens.surfaceBg,
                      borderColor: tokens.borderColor,
                    }}
                  >
                    {safePhoto && (
                      <img
                        src={safePhoto}
                        alt={item.title || 'Momen kisah cinta'}
                        loading="lazy"
                        className="aspect-[16/9] w-full object-cover"
                      />
                    )}
                    <div className="p-4">
                      <div className="flex items-center justify-between gap-2">
                        <h3
                          className="inv-heading text-base font-semibold"
                          style={{ color: tokens.inkColor }}
                        >
                          {item.title}
                        </h3>
                        {item.year && (
                          <span
                            className="shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-bold tabular-nums"
                            style={{
                              backgroundColor: tokens.accentSoftBg,
                              color: tokens.accentColor,
                            }}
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
                )
              })}
            </div>
          </section>
        )

      case 'gallery':
        return (
          <section className="px-5 py-7">
            <div className="mb-4">
              <h2 className="inv-heading text-2xl font-semibold" style={{ color: tokens.inkColor }}>
                {config.gallery.heading}
              </h2>
              {config.gallery.subtitle && (
                <p className="mt-1 text-xs" style={{ color: tokens.mutedColor }}>
                  {config.gallery.subtitle}
                </p>
              )}
            </div>
            <InvitationGalleryGrid
              photos={config.gallery.photos}
              tokens={tokens}
              editMode={editMode}
              variant="staggered"
            />
          </section>
        )

      case 'qr':
        return (
          <section className="px-5 py-7">
            <QrAccessCardBlock
              config={config}
              guest={guest}
              eventName={eventName}
              tokens={tokens}
              editMode={editMode}
            />
          </section>
        )

      case 'album':
        return (
          <section className="px-5 py-4">
            <AlbumAcaraBlock
              config={config}
              albumHref={albumHref}
              tokens={tokens}
              editMode={editMode}
            />
          </section>
        )

      case 'gift':
        return (
          <section className="px-5 py-7">
            <h2 className="inv-heading mb-3 text-center text-2xl font-semibold" style={{ color: tokens.inkColor }}>
              {config.gift.heading}
            </h2>
            <GiftBlock config={config} tokens={tokens} editMode={editMode} />
          </section>
        )

      case 'wishes':
        return (
          <section className="px-5 py-7">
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
    <div
      className={`${fontClass} inv-body min-h-[100dvh] w-full`}
      style={{ backgroundColor: previewInStudio ? tokens.canvasBg : '#E2EAE1', color: tokens.inkColor }}
    >
      <div
        className={`relative mx-auto min-h-[100dvh] w-full max-w-[460px] ${
          previewInStudio ? '' : 'border-x shadow-soft'
        }`}
        style={{ backgroundColor: tokens.canvasBg, borderColor: tokens.borderColor }}
      >
        {/* Sampul Pembuka Botani Asimetris */}
        {!isOpened && (
          <div
            className={`inv-cover-gate ${
              previewInStudio ? 'absolute inset-0 min-h-full' : 'fixed inset-0 min-h-[100dvh]'
            } z-50 mx-auto flex w-full max-w-[460px] flex-col justify-between overflow-hidden px-5 pb-[max(2rem,env(safe-area-inset-bottom))] pt-[max(1.5rem,env(safe-area-inset-top))]`}
            data-opened={isOpened ? 'true' : 'false'}
            style={{ backgroundColor: tokens.canvasBg }}
          >
            <BotanicalSprig
              color={tokens.accentColor}
              className="pointer-events-none absolute -right-5 top-0 h-44 w-44"
            />
            <BotanicalSprig
              color={tokens.accentColor}
              className="pointer-events-none absolute -bottom-6 -left-6 h-44 w-44 rotate-180"
            />

            <div className="relative z-10 flex items-center justify-between gap-2">
              <span
                className="inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[11px] font-bold"
                style={{ backgroundColor: tokens.accentSoftBg, color: tokens.accentColor }}
              >
                <Leaf size={12} aria-hidden />
                {config.cover.eyebrow}
              </span>
              <CoverMusicBadge
                title={config.music.title}
                hasAudio={audio.hasAudio}
                playing={audio.playing}
                onToggle={audio.toggle}
                tokens={tokens}
              />
            </div>

            <div className="relative z-10 my-auto space-y-5 py-4">
              <div
                className="overflow-hidden rounded-[28px] border shadow-soft"
                style={{
                  borderColor: tokens.borderColor,
                  backgroundColor: tokens.surfaceBg,
                }}
              >
                {heroUrl ? (
                  <img
                    src={heroUrl}
                    alt={config.cover.title}
                    className="aspect-[4/4.2] w-full object-cover"
                  />
                ) : (
                  <div
                    className="flex aspect-[4/3.3] w-full flex-col items-center justify-center p-6 text-center"
                    style={{ backgroundColor: tokens.elevatedBg }}
                  >
                    <Leaf size={34} style={{ color: tokens.accentColor }} aria-hidden />
                    <p
                      className="inv-heading mt-3 text-3xl font-semibold"
                      style={{ color: tokens.inkColor }}
                    >
                      {config.cover.title}
                    </p>
                  </div>
                )}

                <div className="p-5 text-left">
                  <p
                    className="text-xs font-bold tracking-[0.08em]"
                    style={{ color: tokens.accentColor }}
                  >
                    {config.cover.dateLabel}
                  </p>
                  <h1
                    className="inv-heading mt-1 text-3xl font-semibold leading-tight"
                    style={{ color: tokens.inkColor }}
                  >
                    {config.cover.title}
                  </h1>
                </div>
              </div>

              <div
                className="flex items-center justify-between gap-3 rounded-2xl border px-4 py-3"
                style={{
                  backgroundColor: tokens.surfaceBg,
                  borderColor: tokens.borderColor,
                }}
              >
                <div className="min-w-0">
                  <p className="text-[11px] font-medium" style={{ color: tokens.mutedColor }}>
                    Undangan khusus untuk
                  </p>
                  <p
                    className="mt-0.5 truncate text-sm font-bold"
                    style={{ color: tokens.inkColor }}
                  >
                    {guestLabel}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleOpen}
                  className="inv-press inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-xl px-4 text-xs font-bold"
                  style={{
                    backgroundColor: tokens.accentColor,
                    color: tokens.accentTextOnSolid,
                  }}
                >
                  <span>{config.cover.openButtonLabel}</span>
                  <ArrowDownRight size={15} aria-hidden />
                </button>
              </div>
            </div>

            <p className="relative z-10 text-center text-[11px]" style={{ color: tokens.mutedColor }}>
              Ketuk “{config.cover.openButtonLabel}” untuk membuka undangan &amp; kartu QR
            </p>
          </div>
        )}

        {/* Isi Undangan */}
        <div className={isOpened ? 'pb-24' : 'hidden'}>
          {/* Hero Pembuka */}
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
            className={`relative overflow-hidden px-5 pb-6 pt-6 ${
              editMode ? 'inv-edit-section cursor-pointer' : ''
            }`}
          >
            <div
              className="relative overflow-hidden rounded-[28px] border"
              style={{
                backgroundColor: tokens.surfaceBg,
                borderColor: tokens.borderColor,
              }}
            >
              {heroUrl && (
                <img
                  src={heroUrl}
                  alt={config.cover.title}
                  className="aspect-[16/11] w-full object-cover"
                />
              )}
              <div className="relative p-6">
                <BotanicalSprig
                  color={tokens.accentColor}
                  className="pointer-events-none absolute -bottom-3 -right-3 h-28 w-28"
                />
                <span
                  className="inline-flex items-center gap-1 rounded-full px-3 py-1 text-[11px] font-bold"
                  style={{ backgroundColor: tokens.accentSoftBg, color: tokens.accentColor }}
                >
                  <Leaf size={12} aria-hidden />
                  {config.cover.eyebrow}
                </span>
                <h1
                  className="inv-heading mt-3 text-4xl font-semibold leading-tight"
                  style={{ color: tokens.inkColor }}
                >
                  {config.cover.title}
                </h1>
                <p className="mt-2 text-xs font-bold" style={{ color: tokens.accentColor }}>
                  {config.cover.dateLabel}
                </p>
                <p
                  className="mt-3 max-w-[310px] text-xs leading-relaxed"
                  style={{ color: tokens.mutedColor }}
                >
                  {config.cover.subtitle}
                </p>
              </div>
            </div>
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
              <RevealBlock instant={editMode || previewInStudio}>
                {renderSectionContent(sec.id)}
              </RevealBlock>
            </EditableSectionFrame>
          ))}

          <footer className="px-5 py-10 text-center">
            <Leaf size={18} className="mx-auto" style={{ color: tokens.accentColor }} aria-hidden />
            <p className="inv-heading mt-2 text-2xl font-semibold" style={{ color: tokens.inkColor }}>
              {config.cover.title}
            </p>
            <p className="mt-1.5 text-xs" style={{ color: tokens.mutedColor }}>
              Sampai berjumpa di hari bahagia kami.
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
  )
}
