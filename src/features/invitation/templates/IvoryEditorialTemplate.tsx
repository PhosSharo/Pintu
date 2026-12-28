/**
 * Template Basic 1: Ivory Editorial (`ivory-editorial`)
 * Estetika: surat cetak editorial porselen hangat, garis bingkai ganda presisi,
 * potret lengkung klasik, serta ritme tipografi tenang ala majalah pernikahan.
 */
import { useMemo, useState } from 'react'
import { AtSign, Sparkles } from 'lucide-react'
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

function monogramOf(title: string): string {
  const parts = title
    .split(/\s*(?:&|\+|dan)\s*/i)
    .map((s) => s.trim())
    .filter(Boolean)
  if (parts.length >= 2) {
    return `${parts[0][0] ?? 'A'}${parts[1][0] ?? 'R'}`.toUpperCase()
  }
  return (title.replace(/[^A-Za-z]/g, '').slice(0, 2) || 'NR').toUpperCase()
}

function EditorialDivider({ color }: { color: string }) {
  return (
    <div className="my-2 flex items-center justify-center gap-3" aria-hidden>
      <span className="h-px w-10" style={{ backgroundColor: color, opacity: 0.35 }} />
      <span
        className="h-1.5 w-1.5 rotate-45"
        style={{ backgroundColor: color, opacity: 0.7 }}
      />
      <span className="h-px w-10" style={{ backgroundColor: color, opacity: 0.35 }} />
    </div>
  )
}

export default function IvoryEditorialTemplate(props: InvitationTemplateProps) {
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

  const accent = config.style.accentColor || '#8C6B42'
  const tokens: TemplateVisualTokens = useMemo(
    () => ({
      isDark: false,
      canvasBg: '#F7F4EE',
      surfaceBg: '#FFFDF9',
      elevatedBg: '#F4EFE6',
      inkColor: '#231F1C',
      mutedColor: '#6B6259',
      borderColor: '#E3DACB',
      accentColor: accent,
      accentTextOnSolid: '#FFFDF9',
      accentSoftBg: `color-mix(in srgb, ${accent} 12%, #FFFDF9)`,
      cardRadius: '20px',
      qrCardVariant: 'editorial',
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

  const handleOpenInvitation = () => {
    if (editMode) return
    setOpened(true)
    if (config.music.enabled && config.music.autoplayOnOpen) {
      audio.unlockAndPlay()
    }
  }

  const coverScrimBg =
    config.style.coverScrim === 'dramatic'
      ? 'linear-gradient(180deg, rgb(25 20 16 / 0.35) 0%, rgb(25 20 16 / 0.72) 100%)'
      : config.style.coverScrim === 'light'
        ? 'linear-gradient(180deg, rgb(247 244 238 / 0.15) 0%, rgb(247 244 238 / 0.85) 100%)'
        : 'linear-gradient(180deg, rgb(35 31 28 / 0.18) 0%, rgb(35 31 28 / 0.52) 100%)'

  const renderSectionContent = (id: InvitationSectionId) => {
    switch (id) {
      case 'quote':
        return (
          <section className="px-6 py-9 text-center">
            <EditorialDivider color={tokens.accentColor} />
            <blockquote
              className="inv-heading mt-4 text-[15px] italic leading-relaxed"
              style={{ color: tokens.inkColor }}
            >
              “{config.quote.text}”
            </blockquote>
            {config.quote.source && (
              <p
                className="mt-3 text-xs font-semibold tracking-[0.12em]"
                style={{ color: tokens.accentColor }}
              >
                — {config.quote.source}
              </p>
            )}
          </section>
        )

      case 'couple': {
        const bridePhoto = sanitizeAssetUrl(config.couple.bride.photoUrl)
        const groomPhoto = sanitizeAssetUrl(config.couple.groom.photoUrl)
        const people = [
          { key: 'bride', person: config.couple.bride, photo: bridePhoto },
          { key: 'groom', person: config.couple.groom, photo: groomPhoto },
        ]
        return (
          <section className="px-6 py-9 text-center">
            <p
              className="text-[11px] font-bold tracking-[0.18em]"
              style={{ color: tokens.accentColor }}
            >
              Mempelai
            </p>
            <p
              className="mx-auto mt-2 max-w-[320px] text-xs leading-relaxed"
              style={{ color: tokens.mutedColor }}
            >
              {config.couple.introNote}
            </p>

            <div className="mt-7 space-y-6">
              {people.map(({ key, person, photo }, idx) => {
                const igUrl = person.instagram
                  ? sanitizeExternalHttpUrl(
                      person.instagram.startsWith('http')
                        ? person.instagram
                        : `https://instagram.com/${person.instagram.replace(/^@/, '')}`,
                    )
                  : null
                return (
                  <div key={key}>
                    <div
                      className="mx-auto flex flex-col items-center rounded-[22px] border p-5"
                      style={{
                        backgroundColor: tokens.surfaceBg,
                        borderColor: tokens.borderColor,
                      }}
                    >
                      <div
                        className="h-44 w-36 overflow-hidden border p-1"
                        style={{
                          borderRadius: '999px 999px 14px 14px',
                          borderColor: tokens.accentColor,
                          backgroundColor: tokens.elevatedBg,
                        }}
                      >
                        {photo ? (
                          <img
                            src={photo}
                            alt={person.fullName || person.shortName}
                            loading="lazy"
                            className="h-full w-full object-cover"
                            style={{ borderRadius: '999px 999px 10px 10px' }}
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

                      <h3
                        className="inv-heading mt-4 text-2xl font-semibold"
                        style={{ color: tokens.inkColor }}
                      >
                        {person.fullName || person.shortName}
                      </h3>
                      {person.parentNote && (
                        <p
                          className="mt-1.5 max-w-[260px] text-xs leading-relaxed"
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
                          className="inv-press mt-3 inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] font-semibold"
                          style={{
                            borderColor: tokens.borderColor,
                            color: tokens.accentColor,
                            backgroundColor: tokens.accentSoftBg,
                          }}
                        >
                          <AtSign size={12} aria-hidden />
                          <span>{person.instagram.replace(/^@/, '').replace(/^https?:\/\/(www\.)?instagram\.com\//i, '').replace(/\/$/, '')}</span>
                        </a>
                      )}
                    </div>

                    {idx === 0 && (
                      <p
                        className="inv-heading my-3 text-3xl italic"
                        style={{ color: tokens.accentColor }}
                        aria-hidden
                      >
                        &amp;
                      </p>
                    )}
                  </div>
                )
              })}
            </div>
          </section>
        )
      }

      case 'countdown':
        return (
          <section className="px-6 py-8">
            <div
              className="rounded-[24px] border p-5 text-center"
              style={{
                backgroundColor: tokens.surfaceBg,
                borderColor: tokens.borderColor,
              }}
            >
              <h2
                className="inv-heading mb-4 text-xl font-semibold"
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
          <section className="px-6 py-8">
            <div className="mb-5 text-center">
              <p
                className="text-[11px] font-bold tracking-[0.18em]"
                style={{ color: tokens.accentColor }}
              >
                Rangkaian Acara
              </p>
              <h2
                className="inv-heading mt-1 text-2xl font-semibold"
                style={{ color: tokens.inkColor }}
              >
                Waktu &amp; Lokasi
              </h2>
            </div>

            <div className="space-y-3.5">
              {config.schedules.akad.enabled && (
                <ScheduleCard item={config.schedules.akad} tokens={tokens} editMode={editMode} />
              )}
              {config.schedules.resepsi.enabled && (
                <ScheduleCard item={config.schedules.resepsi} tokens={tokens} editMode={editMode} />
              )}
            </div>

            {config.schedules.dressCode && (
              <div
                className="mt-3.5 rounded-2xl border px-4 py-3 text-center"
                style={{
                  backgroundColor: tokens.accentSoftBg,
                  borderColor: tokens.borderColor,
                }}
              >
                <p
                  className="text-[11px] font-bold uppercase tracking-[0.14em]"
                  style={{ color: tokens.accentColor }}
                >
                  Dress Code
                </p>
                <p className="mt-0.5 text-xs font-semibold" style={{ color: tokens.inkColor }}>
                  {config.schedules.dressCode}
                </p>
              </div>
            )}
          </section>
        )
      }

      case 'video':
        return (
          <section className="px-6 py-8">
            <div className="mb-4 text-center">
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
          <section className="px-6 py-8">
            <div className="mb-5 text-center">
              <p
                className="text-[11px] font-bold tracking-[0.18em]"
                style={{ color: tokens.accentColor }}
              >
                Perjalanan
              </p>
              <h2 className="inv-heading mt-1 text-2xl font-semibold" style={{ color: tokens.inkColor }}>
                {config.story.heading}
              </h2>
            </div>

            <ol className="relative space-y-4 border-l pl-5" style={{ borderColor: tokens.borderColor }}>
              {config.story.items.map((item) => {
                const safePhoto = sanitizeAssetUrl(item.photoUrl)
                return (
                  <li key={item.id} className="relative">
                    <span
                      aria-hidden
                      className="absolute -left-[25px] top-1.5 h-2.5 w-2.5 rounded-full border-2"
                      style={{
                        backgroundColor: tokens.surfaceBg,
                        borderColor: tokens.accentColor,
                      }}
                    />
                    <div
                      className="rounded-2xl border p-4"
                      style={{
                        backgroundColor: tokens.surfaceBg,
                        borderColor: tokens.borderColor,
                      }}
                    >
                      {item.year && (
                        <span
                          className="inline-block rounded-full px-2.5 py-0.5 text-[11px] font-bold tabular-nums"
                          style={{
                            backgroundColor: tokens.accentSoftBg,
                            color: tokens.accentColor,
                          }}
                        >
                          {item.year}
                        </span>
                      )}
                      {item.title && (
                        <h3
                          className="inv-heading mt-2 text-base font-semibold"
                          style={{ color: tokens.inkColor }}
                        >
                          {item.title}
                        </h3>
                      )}
                      {item.narrative && (
                        <p
                          className="mt-1 text-xs leading-relaxed"
                          style={{ color: tokens.mutedColor }}
                        >
                          {item.narrative}
                        </p>
                      )}
                      {safePhoto && (
                        <img
                          src={safePhoto}
                          alt={item.title || 'Momen kisah cinta'}
                          loading="lazy"
                          className="mt-3 aspect-[16/10] w-full rounded-xl object-cover"
                        />
                      )}
                    </div>
                  </li>
                )
              })}
            </ol>
          </section>
        )

      case 'gallery':
        return (
          <section className="px-6 py-8">
            <div className="mb-4 text-center">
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
              variant="editorial"
            />
          </section>
        )

      case 'qr':
        return (
          <section className="px-6 py-8">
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
          <section className="px-6 py-4">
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
          <section className="px-6 py-8">
            <div className="mb-4 text-center">
              <h2 className="inv-heading text-2xl font-semibold" style={{ color: tokens.inkColor }}>
                {config.gift.heading}
              </h2>
            </div>
            <GiftBlock config={config} tokens={tokens} editMode={editMode} />
          </section>
        )

      case 'wishes':
        return (
          <section className="px-6 py-8">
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
      style={{ backgroundColor: previewInStudio ? tokens.canvasBg : '#EAE4D8', color: tokens.inkColor }}
    >
      <div
        className={`relative mx-auto min-h-[100dvh] w-full max-w-[460px] ${
          previewInStudio ? '' : 'border-x shadow-soft'
        }`}
        style={{ backgroundColor: tokens.canvasBg, borderColor: tokens.borderColor }}
      >
        {/* Sampul Pembuka (Gate penuh layar sebelum dibuka, atau header hero ketika mode Edit) */}
        {!isOpened && (
          <div
            className={`inv-cover-gate ${
              previewInStudio ? 'absolute inset-0 min-h-full' : 'fixed inset-0 min-h-[100dvh]'
            } z-50 mx-auto flex w-full max-w-[460px] flex-col justify-between overflow-hidden px-6 pb-[max(2.25rem,env(safe-area-inset-bottom))] pt-[max(2rem,env(safe-area-inset-top))] text-center`}
            data-opened={isOpened ? 'true' : 'false'}
            style={{ backgroundColor: tokens.canvasBg }}
          >
            {/* Bingkai garis ganda letterpress */}
            <div
              aria-hidden
              className="pointer-events-none absolute inset-3.5 rounded-[26px] border"
              style={{ borderColor: tokens.borderColor }}
            />
            <div
              aria-hidden
              className="pointer-events-none absolute inset-5 rounded-[20px] border"
              style={{ borderColor: tokens.accentColor, opacity: 0.25 }}
            />

            <div className="relative z-10 flex flex-col items-center pt-4">
              <p
                className="text-[11px] font-bold uppercase tracking-[0.26em]"
                style={{ color: tokens.accentColor }}
              >
                {config.cover.eyebrow}
              </p>
              <div className="mt-2">
                <CoverMusicBadge
                  title={config.music.title}
                  hasAudio={audio.hasAudio}
                  playing={audio.playing}
                  onToggle={audio.toggle}
                  tokens={tokens}
                />
              </div>
            </div>

            <div className="relative z-10 my-auto flex flex-col items-center py-4">
              {/* Potret lengkung editorial */}
              <div
                className="relative h-60 w-48 overflow-hidden border p-1.5 shadow-soft"
                style={{
                  borderRadius: '999px 999px 18px 18px',
                  borderColor: tokens.accentColor,
                  backgroundColor: tokens.surfaceBg,
                }}
              >
                {heroUrl ? (
                  <>
                    <img
                      src={heroUrl}
                      alt={config.cover.title}
                      className="h-full w-full object-cover"
                      style={{ borderRadius: '999px 999px 14px 14px' }}
                    />
                    <div
                      aria-hidden
                      className="absolute inset-1.5"
                      style={{
                        borderRadius: '999px 999px 14px 14px',
                        background: coverScrimBg,
                        opacity: 0.35,
                      }}
                    />
                  </>
                ) : (
                  <div
                    className="flex h-full w-full flex-col items-center justify-center"
                    style={{
                      borderRadius: '999px 999px 14px 14px',
                      backgroundColor: tokens.elevatedBg,
                    }}
                  >
                    <span
                      className="inv-heading text-5xl font-semibold tracking-tight"
                      style={{ color: tokens.accentColor }}
                    >
                      {monogramOf(config.cover.title)}
                    </span>
                    <Sparkles
                      size={16}
                      className="mt-2"
                      style={{ color: tokens.accentColor, opacity: 0.7 }}
                      aria-hidden
                    />
                  </div>
                )}
              </div>

              <h1
                className="inv-heading mt-6 text-4xl font-semibold leading-tight"
                style={{ color: tokens.inkColor }}
              >
                {config.cover.title}
              </h1>
              <p
                className="mt-2 text-xs font-semibold tracking-[0.14em]"
                style={{ color: tokens.mutedColor }}
              >
                {config.cover.dateLabel}
              </p>
            </div>

            <div className="relative z-10 space-y-3.5 pb-2">
              <div
                className="mx-auto max-w-[300px] rounded-2xl border px-4 py-3"
                style={{
                  backgroundColor: tokens.surfaceBg,
                  borderColor: tokens.borderColor,
                }}
              >
                <p className="text-[11px] font-medium" style={{ color: tokens.mutedColor }}>
                  Kepada Yth. Bapak/Ibu/Saudara/i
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
                onClick={handleOpenInvitation}
                className="inv-press inline-flex min-h-[50px] min-w-[210px] items-center justify-center rounded-full px-7 text-sm font-bold shadow-soft"
                style={{
                  backgroundColor: tokens.accentColor,
                  color: tokens.accentTextOnSolid,
                }}
              >
                {config.cover.openButtonLabel}
              </button>
            </div>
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
            className={`relative overflow-hidden border-b px-6 pb-10 pt-12 text-center ${
              editMode ? 'inv-edit-section cursor-pointer' : ''
            }`}
            style={{
              backgroundColor: tokens.surfaceBg,
              borderColor: tokens.borderColor,
            }}
          >
            <p
              className="text-[11px] font-bold uppercase tracking-[0.24em]"
              style={{ color: tokens.accentColor }}
            >
              {config.cover.eyebrow}
            </p>
            <h1
              className="inv-heading mt-3 text-4xl font-semibold leading-tight"
              style={{ color: tokens.inkColor }}
            >
              {config.cover.title}
            </h1>
            <p
              className="mt-2 text-xs font-semibold tracking-[0.12em]"
              style={{ color: tokens.mutedColor }}
            >
              {config.cover.dateLabel}
            </p>

            {heroUrl && (
              <div
                className="mx-auto mt-6 aspect-[4/5] max-w-[300px] overflow-hidden border p-1.5"
                style={{
                  borderRadius: '999px 999px 18px 18px',
                  borderColor: tokens.accentColor,
                  backgroundColor: tokens.canvasBg,
                }}
              >
                <img
                  src={heroUrl}
                  alt={config.cover.title}
                  className="h-full w-full object-cover"
                  style={{ borderRadius: '999px 999px 14px 14px' }}
                />
              </div>
            )}

            <p
              className="mx-auto mt-5 max-w-[310px] text-xs leading-relaxed"
              style={{ color: tokens.mutedColor }}
            >
              {config.cover.subtitle}
            </p>
          </div>

          {/* Seksi-seksi Terurut */}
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

          {/* Penutup */}
          <footer
            className="border-t px-6 py-10 text-center"
            style={{ borderColor: tokens.borderColor }}
          >
            <p className="text-xs leading-relaxed" style={{ color: tokens.mutedColor }}>
              Terima kasih atas doa restu dan kehadiran Anda di hari istimewa kami.
            </p>
            <p
              className="inv-heading mt-3 text-2xl font-semibold"
              style={{ color: tokens.inkColor }}
            >
              {config.cover.title}
            </p>
            <p
              className="mt-4 text-[10px] font-semibold tracking-[0.2em]"
              style={{ color: tokens.mutedColor, opacity: 0.7 }}
            >
              NERO DIGITAL INVITATION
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
