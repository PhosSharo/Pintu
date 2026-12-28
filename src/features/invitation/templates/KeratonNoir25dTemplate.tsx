/**
 * Template Premium: Keraton Royal 2.5D (`keraton-noir-25d`)
 * Panggung Teatrikal 2.5D Berlapis — Viding Studio Flagship Showcase.
 *
 * Arsitektur Lapisan 2.5D (drop-in otomatis dari `public/templates/keraton-noir-25d/`
 * atau override lewat `invitation_config.customAssets`, dengan arah seni bawaan mewah
 * yang langsung memukau tanpa aset eksternal):
 *   Layer 0: `bg-texture.webp`       — tekstur latar beludru zamrud + paralaks GPU
 *   Layer 1: `top-arch.webp`         — bingkai lengkung ukiran atas (tersemat)
 *   Layer 2: `side-left/right.webp`  — pilar samping kiri & kanan (tersemat)
 *   Layer 3: `bottom-ornament.webp`  — ornamen bawah latar depan + gerak paralaks GPU halus
 *   Layer 4: `motion-overlay.webm`   — lapisan gerak VP9-alpha opsional (otomatis tersembunyi
 *                                      bila berkas belum ada atau `prefers-reduced-motion`)
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { AtSign, Crown, Sparkles } from 'lucide-react'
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

const DEFAULT_ASSET_BASE = '/templates/keraton-noir-25d'

function monogramOf(title: string): string {
  const parts = title
    .split(/\s*(?:&|\+|dan)\s*/i)
    .map((s) => s.trim())
    .filter(Boolean)
  if (parts.length >= 2) {
    return `${parts[0][0] ?? 'A'} · ${parts[1][0] ?? 'R'}`.toUpperCase()
  }
  return (title.replace(/[^A-Za-z]/g, '').slice(0, 2) || 'NR').toUpperCase()
}

/** Ornamen lengkung Gunungan & Pendopo Keraton SVG presisi (fallback bawaan super mewah). */
function BuiltInTopArch({ gold }: { gold: string }) {
  return (
    <svg
      viewBox="0 0 460 128"
      fill="none"
      className="pointer-events-none w-full select-none"
      aria-hidden
    >
      {/* Garis lengkung luar berlapis */}
      <path
        d="M14 118V46C14 26 28 14 52 14H158C184 14 206 24 230 8C254 24 276 14 302 14H408C432 14 446 26 446 46V118"
        stroke={gold}
        strokeWidth="1.2"
        opacity="0.52"
      />
      <path
        d="M24 106V50C24 34 36 24 56 24H162C186 24 208 32 230 18C252 32 274 24 298 24H404C424 24 436 34 436 50V106"
        stroke={gold}
        strokeWidth="0.75"
        opacity="0.32"
      />
      {/* Puncak mahkota geometris */}
      <path
        d="M230 14L241 32L230 50L219 32L230 14Z"
        stroke={gold}
        strokeWidth="1.15"
        fill="#0D1512"
        opacity="0.88"
      />
      <circle cx="230" cy="32" r="3" fill={gold} opacity="0.9" />
      <path d="M188 32H214M246 32H272" stroke={gold} strokeWidth="0.9" opacity="0.55" />
      <circle cx="182" cy="32" r="2" fill={gold} opacity="0.65" />
      <circle cx="278" cy="32" r="2" fill={gold} opacity="0.65" />
      {/* Ornamen sudut kiri & kanan */}
      <path d="M24 44L38 30M24 56L50 30" stroke={gold} strokeWidth="0.8" opacity="0.4" />
      <path d="M436 44L422 30M436 56L410 30" stroke={gold} strokeWidth="0.8" opacity="0.4" />
    </svg>
  )
}

function BuiltInBottomOrnament({ gold }: { gold: string }) {
  return (
    <svg
      viewBox="0 0 460 88"
      fill="none"
      className="pointer-events-none w-full select-none"
      aria-hidden
    >
      <path
        d="M18 14V44C18 62 32 74 56 74H172C194 74 212 66 230 78C248 66 266 74 288 74H404C428 74 442 62 442 44V14"
        stroke={gold}
        strokeWidth="1.1"
        opacity="0.45"
      />
      <path
        d="M230 46L242 60L230 74L218 60L230 46Z"
        stroke={gold}
        strokeWidth="1"
        fill="#0D1512"
        opacity="0.82"
      />
      <circle cx="230" cy="60" r="2.5" fill={gold} opacity="0.85" />
      <path d="M120 60H210M250 60H340" stroke={gold} strokeWidth="0.7" opacity="0.35" />
    </svg>
  )
}

function RoyalFiligreeDivider({ gold }: { gold: string }) {
  return (
    <div className="my-2 flex items-center justify-center gap-2.5" aria-hidden>
      <span className="h-px w-12" style={{ backgroundColor: gold, opacity: 0.35 }} />
      <span
        className="h-2 w-2 rotate-45 border"
        style={{ borderColor: gold, backgroundColor: 'transparent', opacity: 0.85 }}
      />
      <span className="h-1 w-1 rounded-full" style={{ backgroundColor: gold }} />
      <span
        className="h-2 w-2 rotate-45 border"
        style={{ borderColor: gold, backgroundColor: 'transparent', opacity: 0.85 }}
      />
      <span className="h-px w-12" style={{ backgroundColor: gold, opacity: 0.35 }} />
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
    forceOpened = false,
    selectedTarget,
    onSelectTarget,
    onMoveSection,
    onToggleSection,
  } = props

  const [opened, setOpened] = useState(Boolean(forceOpened || editMode))
  const [curtainDismissed, setCurtainDismissed] = useState(Boolean(forceOpened || editMode))
  const isOpened = Boolean(forceOpened || editMode || opened)

  // Status deteksi aset drop-in (hanya berubah sekali saat load/error — nol re-render saat gulir)
  const [loadedAssets, setLoadedAssets] = useState<Record<string, boolean>>({})
  const [failedAssets, setFailedAssets] = useState<Record<string, boolean>>({})
  const [reducedMotion, setReducedMotion] = useState(false)

  // Ref untuk paralaks GPU langsung (tidak pernah memakai setState di scroll handler)
  const stageRef = useRef<HTMLDivElement>(null)
  const bgParallaxRef = useRef<HTMLDivElement>(null)
  const bottomParallaxRef = useRef<HTMLDivElement>(null)

  const audio = useInvitationAudio(config.music.audioUrl, config.music.enabled)

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)')
    setReducedMotion(mq.matches)
    const onChange = (e: MediaQueryListEvent) => setReducedMotion(e.matches)
    mq.addEventListener?.('change', onChange)
    return () => mq.removeEventListener?.('change', onChange)
  }, [])

  // Paralaks GPU ringan berbasis rAF (tulis langsung ke ref.style.transform)
  useEffect(() => {
    if (reducedMotion || previewInStudio || editMode || !isOpened) return
    let rafId = 0
    const applyParallax = () => {
      rafId = 0
      const y = window.scrollY || 0
      if (bgParallaxRef.current) {
        bgParallaxRef.current.style.transform = `translate3d(0, ${Math.min(90, y * 0.08).toFixed(1)}px, 0)`
      }
      if (bottomParallaxRef.current) {
        const offset = Math.sin(y * 0.008) * 5
        bottomParallaxRef.current.style.transform = `translate3d(0, ${offset.toFixed(1)}px, 0)`
      }
    }
    const onScroll = () => {
      if (!rafId) rafId = window.requestAnimationFrame(applyParallax)
    }
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      window.removeEventListener('scroll', onScroll)
      if (rafId) window.cancelAnimationFrame(rafId)
    }
  }, [reducedMotion, previewInStudio, editMode, isOpened])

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

  // Reset status kegagalan ketika URL aset kustom diperbarui di Studio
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

  const markAssetLoaded = (key: string) =>
    setLoadedAssets((prev) => (prev[key] ? prev : { ...prev, [key]: true }))
  const markAssetFailed = (key: string) =>
    setFailedAssets((prev) => (prev[key] ? prev : { ...prev, [key]: true }))

  const gold = config.style.accentColor || '#C9A45C'
  const tokens: TemplateVisualTokens = useMemo(
    () => ({
      isDark: true,
      canvasBg: '#0D1512',
      surfaceBg: '#131E1A',
      elevatedBg: '#182621',
      inkColor: '#F5EFE4',
      mutedColor: '#B8B0A0',
      borderColor: `color-mix(in srgb, ${gold} 30%, transparent)`,
      accentColor: gold,
      accentTextOnSolid: '#111613',
      accentSoftBg: `color-mix(in srgb, ${gold} 14%, #131E1A)`,
      cardRadius: '18px',
      qrCardVariant: 'royal-vip',
    }),
    [gold],
  )

  const fontClass = `inv-font-${config.style.fontPairing}`
  const heroUrl = sanitizeAssetUrl(config.cover.heroPhotoUrl)
  const guestLabel = fullName(guest)
  const visibleSections = useMemo(
    () => config.sections.filter((s) => s.visible),
    [config.sections],
  )
  const visibleIds = useMemo(() => visibleSections.map((s) => s.id), [visibleSections])

  const handleOpenCurtain = () => {
    if (editMode) return
    setOpened(true)
    if (config.music.enabled && config.music.autoplayOnOpen) {
      audio.unlockAndPlay()
    }
    window.setTimeout(() => setCurtainDismissed(true), reducedMotion ? 220 : 880)
  }

  const renderSectionContent = (id: InvitationSectionId) => {
    switch (id) {
      case 'quote':
        return (
          <section className="px-6 py-9 text-center">
            <RoyalFiligreeDivider gold={gold} />
            <blockquote
              className="inv-heading mt-4 text-[15px] italic leading-relaxed"
              style={{ color: tokens.inkColor }}
            >
              “{config.quote.text}”
            </blockquote>
            {config.quote.source && (
              <p
                className="mt-3 text-xs font-bold tracking-[0.16em]"
                style={{ color: gold }}
              >
                {config.quote.source}
              </p>
            )}
          </section>
        )

      case 'couple': {
        const bridePhoto = sanitizeAssetUrl(config.couple.bride.photoUrl)
        const groomPhoto = sanitizeAssetUrl(config.couple.groom.photoUrl)
        const pair = [
          { key: 'bride', person: config.couple.bride, photo: bridePhoto },
          { key: 'groom', person: config.couple.groom, photo: groomPhoto },
        ]
        return (
          <section className="px-6 py-9 text-center">
            <p className="text-[11px] font-bold uppercase tracking-[0.22em]" style={{ color: gold }}>
              Sang Mempelai
            </p>
            <p
              className="mx-auto mt-2 max-w-[310px] text-xs leading-relaxed"
              style={{ color: tokens.mutedColor }}
            >
              {config.couple.introNote}
            </p>

            <div className="mt-7 space-y-5">
              {pair.map(({ key, person, photo }, idx) => {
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
                      className="relative overflow-hidden rounded-[22px] border p-5"
                      style={{
                        backgroundColor: tokens.surfaceBg,
                        borderColor: tokens.borderColor,
                      }}
                    >
                      <div
                        className="mx-auto h-44 w-36 overflow-hidden border-2 p-1.5"
                        style={{
                          borderRadius: '999px 999px 14px 14px',
                          borderColor: gold,
                          backgroundColor: '#0D1512',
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
                            className="inv-heading flex h-full w-full items-center justify-center text-4xl font-semibold"
                            style={{ color: gold }}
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
                          className="mx-auto mt-1.5 max-w-[260px] text-xs leading-relaxed"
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
                            color: gold,
                            backgroundColor: tokens.accentSoftBg,
                          }}
                        >
                          <AtSign size={12} aria-hidden />
                          <span>{person.instagram.replace(/^@/, '').replace(/^https?:\/\/(www\.)?instagram\.com\//i, '').replace(/\/$/, '')}</span>
                        </a>
                      )}
                    </div>

                    {idx === 0 && (
                      <div className="my-3 flex items-center justify-center gap-3" aria-hidden>
                        <span className="h-px w-8" style={{ backgroundColor: gold, opacity: 0.4 }} />
                        <span className="inv-heading text-2xl italic" style={{ color: gold }}>
                          &amp;
                        </span>
                        <span className="h-px w-8" style={{ backgroundColor: gold, opacity: 0.4 }} />
                      </div>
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
              className="rounded-[22px] border p-5 text-center"
              style={{
                backgroundColor: tokens.surfaceBg,
                borderColor: tokens.borderColor,
              }}
            >
              <p className="text-[10px] font-bold uppercase tracking-[0.22em]" style={{ color: gold }}>
                Hitung Mundur
              </p>
              <h2
                className="inv-heading mb-4 mt-1 text-2xl font-semibold"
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
              <p className="text-[11px] font-bold uppercase tracking-[0.22em]" style={{ color: gold }}>
                Agenda Agung
              </p>
              <h2
                className="inv-heading mt-1 text-2xl font-semibold"
                style={{ color: tokens.inkColor }}
              >
                Rangkaian Acara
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
                <p className="text-[10px] font-bold uppercase tracking-[0.18em]" style={{ color: gold }}>
                  Busana / Dress Code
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
              <p className="text-[10px] font-bold uppercase tracking-[0.22em]" style={{ color: gold }}>
                Sinema Pernikahan
              </p>
              <h2 className="inv-heading mt-1 text-2xl font-semibold" style={{ color: tokens.inkColor }}>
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
              <p className="text-[10px] font-bold uppercase tracking-[0.22em]" style={{ color: gold }}>
                Babak Kisah
              </p>
              <h2 className="inv-heading mt-1 text-2xl font-semibold" style={{ color: tokens.inkColor }}>
                {config.story.heading}
              </h2>
            </div>

            <div className="space-y-4">
              {config.story.items.map((item) => {
                const safePhoto = sanitizeAssetUrl(item.photoUrl)
                return (
                  <article
                    key={item.id}
                    className="overflow-hidden rounded-[20px] border p-4"
                    style={{
                      backgroundColor: tokens.surfaceBg,
                      borderColor: tokens.borderColor,
                    }}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <h3
                        className="inv-heading text-base font-semibold"
                        style={{ color: tokens.inkColor }}
                      >
                        {item.title}
                      </h3>
                      {item.year && (
                        <span
                          className="shrink-0 rounded-full border px-2.5 py-0.5 text-[11px] font-bold tabular-nums"
                          style={{
                            borderColor: tokens.borderColor,
                            backgroundColor: tokens.accentSoftBg,
                            color: gold,
                          }}
                        >
                          {item.year}
                        </span>
                      )}
                    </div>
                    {item.narrative && (
                      <p
                        className="mt-2 text-xs leading-relaxed"
                        style={{ color: tokens.mutedColor }}
                      >
                        {item.narrative}
                      </p>
                    )}
                    {safePhoto && (
                      <img
                        src={safePhoto}
                        alt={item.title || 'Momen kisah'}
                        loading="lazy"
                        className="mt-3 aspect-[16/10] w-full rounded-xl object-cover"
                      />
                    )}
                  </article>
                )
              })}
            </div>
          </section>
        )

      case 'gallery':
        return (
          <section className="px-6 py-8">
            <div className="mb-4 text-center">
              <p className="text-[10px] font-bold uppercase tracking-[0.22em]" style={{ color: gold }}>
                Galeri Eksklusif
              </p>
              <h2 className="inv-heading mt-1 text-2xl font-semibold" style={{ color: tokens.inkColor }}>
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
              variant="royal"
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
              <p className="text-[10px] font-bold uppercase tracking-[0.22em]" style={{ color: gold }}>
                Amplop Digital
              </p>
              <h2 className="inv-heading mt-1 text-2xl font-semibold" style={{ color: tokens.inkColor }}>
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
      style={{
        backgroundColor: previewInStudio ? '#0D1512' : '#080D0B',
        color: tokens.inkColor,
      }}
    >
      <div
        ref={stageRef}
        className={`relative mx-auto min-h-[100dvh] w-full max-w-[460px] overflow-x-clip ${
          previewInStudio ? '' : 'border-x shadow-soft'
        }`}
        style={{
          backgroundColor: '#0D1512',
          borderColor: tokens.borderColor,
        }}
      >
        {/* ==================== LAYER 0: BACKGROUND TEXTURE (2.5D PARALLAX) ==================== */}
        <div
          ref={bgParallaxRef}
          aria-hidden
          className="pointer-events-none absolute -inset-y-12 inset-x-0 z-0"
          style={{
            backgroundImage:
              `radial-gradient(ellipse 85% 42% at 50% 8%, color-mix(in srgb, ${gold} 16%, transparent) 0%, transparent 72%),` +
              `radial-gradient(ellipse 70% 35% at 50% 92%, color-mix(in srgb, ${gold} 11%, transparent) 0%, transparent 72%),` +
              `repeating-linear-gradient(45deg, rgb(201 164 92 / 0.03) 0px, rgb(201 164 92 / 0.03) 1px, transparent 1px, transparent 22px)`,
          }}
        >
          {!failedAssets.bgTexture && (
            <img
              src={assetUrls.bgTexture}
              alt=""
              onLoad={() => markAssetLoaded('bgTexture')}
              onError={() => markAssetFailed('bgTexture')}
              className={`h-full w-full object-cover transition-opacity duration-500 ${
                loadedAssets.bgTexture ? 'opacity-35' : 'opacity-0'
              }`}
            />
          )}
        </div>

        {/* ==================== LAYER 1: PINNED TOP ARCH & SIDE PILASTERS ==================== */}
        <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 z-10">
          {!failedAssets.topArch && (
            <img
              src={assetUrls.topArch}
              alt=""
              onLoad={() => markAssetLoaded('topArch')}
              onError={() => markAssetFailed('topArch')}
              className={`w-full object-contain ${loadedAssets.topArch ? 'block' : 'hidden'}`}
            />
          )}
          {!loadedAssets.topArch && <BuiltInTopArch gold={gold} />}
        </div>

        {/* Pilaster Samping Kiri & Kanan */}
        <div aria-hidden className="pointer-events-none absolute inset-y-24 left-0 z-10 w-6">
          {!failedAssets.sideLeft && (
            <img
              src={assetUrls.sideLeft}
              alt=""
              onLoad={() => markAssetLoaded('sideLeft')}
              onError={() => markAssetFailed('sideLeft')}
              className={`h-full w-full object-cover object-left ${
                loadedAssets.sideLeft ? 'block' : 'hidden'
              }`}
            />
          )}
          {!loadedAssets.sideLeft && (
            <div
              className="mx-auto h-full w-px"
              style={{
                background: `linear-gradient(180deg, transparent 0%, ${gold} 18%, ${gold} 82%, transparent 100%)`,
                opacity: 0.28,
              }}
            />
          )}
        </div>

        <div aria-hidden className="pointer-events-none absolute inset-y-24 right-0 z-10 w-6">
          {!failedAssets.sideRight && (
            <img
              src={assetUrls.sideRight}
              alt=""
              onLoad={() => markAssetLoaded('sideRight')}
              onError={() => markAssetFailed('sideRight')}
              className={`h-full w-full object-cover object-right ${
                loadedAssets.sideRight ? 'block' : 'hidden'
              }`}
            />
          )}
          {!loadedAssets.sideRight && (
            <div
              className="mx-auto h-full w-px"
              style={{
                background: `linear-gradient(180deg, transparent 0%, ${gold} 18%, ${gold} 82%, transparent 100%)`,
                opacity: 0.28,
              }}
            />
          )}
        </div>

        {/* ==================== LAYER 4: OPTIONAL VP9-ALPHA MOTION OVERLAY ==================== */}
        {!reducedMotion && !failedAssets.motionOverlay && isOpened && (
          <video
            src={assetUrls.motionOverlay}
            autoPlay
            loop
            muted
            playsInline
            aria-hidden
            onCanPlay={() => markAssetLoaded('motionOverlay')}
            onError={() => markAssetFailed('motionOverlay')}
            className={`pointer-events-none ${
              previewInStudio ? 'absolute inset-0 h-full' : 'fixed inset-0 h-dvh'
            } z-20 mx-auto w-full max-w-[460px] object-cover ${
              loadedAssets.motionOverlay ? 'opacity-65' : 'opacity-0'
            }`}
          />
        )}

        {/* ==================== THEATRICAL DUAL-CURTAIN COVER REVEAL ==================== */}
        {!curtainDismissed && (
          <div
            className={`inv-curtain-wrap ${
              previewInStudio ? 'absolute inset-0 min-h-full' : 'fixed inset-0 min-h-[100dvh]'
            } z-50 mx-auto flex w-full max-w-[460px] flex-col justify-between overflow-hidden`}
            data-opened={isOpened ? 'true' : 'false'}
          >
            {/* Tirai Beludru Kiri */}
            <div
              aria-hidden
              className="inv-curtain-left absolute inset-y-0 left-0 w-1/2 border-r"
              style={{
                background:
                  'linear-gradient(90deg, #09100E 0%, #101D18 65%, #162620 100%)',
                borderColor: `color-mix(in srgb, ${gold} 45%, transparent)`,
              }}
            />
            {/* Tirai Beludru Kanan */}
            <div
              aria-hidden
              className="inv-curtain-right absolute inset-y-0 right-0 w-1/2 border-l"
              style={{
                background:
                  'linear-gradient(270deg, #09100E 0%, #101D18 65%, #162620 100%)',
                borderColor: `color-mix(in srgb, ${gold} 45%, transparent)`,
              }}
            />

            {/* Konten Mahkota Sampul */}
            <div
              className={`inv-curtain-crest relative z-10 flex ${
                previewInStudio ? 'min-h-full' : 'min-h-[100dvh]'
              } flex-col justify-between px-6 pb-[max(2.25rem,env(safe-area-inset-bottom))] pt-[max(2rem,env(safe-area-inset-top))] text-center`}
            >
              <div className="flex flex-col items-center gap-2.5 pt-2">
                <span
                  className="inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1 text-[10px] font-bold uppercase tracking-[0.22em]"
                  style={{
                    borderColor: tokens.borderColor,
                    backgroundColor: '#111B17',
                    color: gold,
                  }}
                >
                  <Crown size={12} aria-hidden />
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

              <div className="my-auto flex flex-col items-center py-4">
                <div
                  className="relative flex h-56 w-44 items-center justify-center overflow-hidden border-2 p-1.5 shadow-soft"
                  style={{
                    borderRadius: '999px 999px 16px 16px',
                    borderColor: gold,
                    backgroundColor: '#0E1714',
                  }}
                >
                  {heroUrl ? (
                    <>
                      <img
                        src={heroUrl}
                        alt={config.cover.title}
                        className="h-full w-full object-cover"
                        style={{ borderRadius: '999px 999px 12px 12px' }}
                      />
                      <div
                        aria-hidden
                        className="absolute inset-1.5"
                        style={{
                          borderRadius: '999px 999px 12px 12px',
                          background:
                            'linear-gradient(180deg, rgb(13 21 18 / 0.1) 0%, rgb(13 21 18 / 0.65) 100%)',
                        }}
                      />
                    </>
                  ) : (
                    <div className="flex flex-col items-center justify-center px-3">
                      <Sparkles size={18} style={{ color: gold }} aria-hidden />
                      <span
                        className="inv-heading mt-2 text-3xl font-semibold tracking-[0.12em]"
                        style={{ color: gold }}
                      >
                        {monogramOf(config.cover.title)}
                      </span>
                    </div>
                  )}
                </div>

                <h1
                  className="inv-heading mt-6 text-4xl font-semibold leading-tight"
                  style={{ color: tokens.inkColor }}
                >
                  {config.cover.title}
                </h1>
                <RoyalFiligreeDivider gold={gold} />
                <p
                  className="text-xs font-semibold tracking-[0.18em]"
                  style={{ color: gold }}
                >
                  {config.cover.dateLabel}
                </p>
              </div>

              <div className="space-y-4 pb-2">
                <div
                  className="mx-auto max-w-[300px] rounded-2xl border px-4 py-3"
                  style={{
                    backgroundColor: '#121D19',
                    borderColor: tokens.borderColor,
                  }}
                >
                  <p
                    className="text-[10px] font-bold uppercase tracking-[0.18em]"
                    style={{ color: gold }}
                  >
                    Kepada Yth. Tamu Kehormatan
                  </p>
                  <p
                    className="mt-1 text-base font-bold [overflow-wrap:anywhere]"
                    style={{ color: tokens.inkColor }}
                  >
                    {guestLabel}
                  </p>
                </div>

                <button
                  type="button"
                  onClick={handleOpenCurtain}
                  className="inv-press inline-flex min-h-[52px] min-w-[230px] items-center justify-center gap-2 rounded-full border px-8 text-sm font-bold shadow-soft"
                  style={{
                    backgroundColor: gold,
                    borderColor: gold,
                    color: '#111613',
                  }}
                >
                  <Sparkles size={16} aria-hidden />
                  <span>{config.cover.openButtonLabel}</span>
                </button>
              </div>
            </div>
          </div>
        )}

        {/* ==================== PANGGUNG UTAMA UNDANGAN ==================== */}
        <div className={`relative z-20 ${isOpened ? 'pb-28' : 'hidden'}`}>
          {/* Hero Lengkung Keraton */}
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
            className={`relative px-6 pb-10 pt-20 text-center ${
              editMode ? 'inv-edit-section cursor-pointer' : ''
            }`}
          >
            <p
              className="text-[10px] font-bold uppercase tracking-[0.26em]"
              style={{ color: gold }}
            >
              {config.cover.eyebrow}
            </p>
            <h1
              className="inv-heading mt-3 text-4xl font-semibold leading-tight"
              style={{ color: tokens.inkColor }}
            >
              {config.cover.title}
            </h1>
            <RoyalFiligreeDivider gold={gold} />
            <p
              className="text-xs font-semibold tracking-[0.18em]"
              style={{ color: gold }}
            >
              {config.cover.dateLabel}
            </p>

            {heroUrl && (
              <div
                className="mx-auto mt-6 aspect-[4/5] max-w-[290px] overflow-hidden border-2 p-1.5 shadow-soft"
                style={{
                  borderRadius: '999px 999px 18px 18px',
                  borderColor: gold,
                  backgroundColor: '#131E1A',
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

          {/* Penutup Agung */}
          <footer className="relative px-6 pb-8 pt-10 text-center">
            <RoyalFiligreeDivider gold={gold} />
            <p className="mt-3 text-xs leading-relaxed" style={{ color: tokens.mutedColor }}>
              Merupakan kehormatan besar menyambut kehadiran Anda di malam penuh kebahagiaan kami.
            </p>
            <p
              className="inv-heading mt-3 text-3xl font-semibold"
              style={{ color: tokens.inkColor }}
            >
              {config.cover.title}
            </p>
            <p
              className="mt-4 text-[10px] font-bold tracking-[0.24em]"
              style={{ color: gold, opacity: 0.7 }}
            >
              NERO ROYAL STUDIO · 2.5D STAGE
            </p>
          </footer>

          {/* ==================== LAYER 3: BOTTOM FOREGROUND ORNAMENT ==================== */}
          <div
            ref={bottomParallaxRef}
            aria-hidden
            className="inv-ornament-breathe pointer-events-none mx-auto w-full px-2"
          >
            {!failedAssets.bottomOrnament && (
              <img
                src={assetUrls.bottomOrnament}
                alt=""
                onLoad={() => markAssetLoaded('bottomOrnament')}
                onError={() => markAssetFailed('bottomOrnament')}
                className={`w-full object-contain ${
                  loadedAssets.bottomOrnament ? 'block' : 'hidden'
                }`}
              />
            )}
            {!loadedAssets.bottomOrnament && <BuiltInBottomOrnament gold={gold} />}
          </div>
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
