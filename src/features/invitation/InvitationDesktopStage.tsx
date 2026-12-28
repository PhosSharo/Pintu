/**
 * Panggung Split-Screen Desktop & Tablet Lanskap (gaya Viding) untuk Undangan Digital NERO.
 *
 * Arsitektur:
 * - Full-Viewport Split (`h-[100dvh] w-full overflow-hidden flex flex-col`):
 *   - Kiri (~62%–68%): Panggung Fotografi Atmosferik terfiksasi (`desktopBackdropUrl` ->
 *     cross-fade foto galeri pasangan tiap 8 detik -> foto lanskap bawaan template),
 *     vignette arsitektural, tanda merek halus `NERO` di atas-tengah, & caption editorial
 *     tenang di kiri-bawah.
 *   - Kanan (`430px` / `xl:460px`): Kolom Undangan interaktif dengan gulir mandiri
 *     (`scrollContainerRef` diteruskan ke Framer Motion `useScroll` untuk paralaks 2.5D)
 *     plus bilah navigasi cepat menempel di dasar kolom kanan.
 * - Bilah Bawah Ramping (`h-9`, khusus desktop): footer tenang NERO + tombol Musik
 *   Putar/Jeda kanan-bawah dengan equalizer 3-batang GPU-composited.
 *
 * Tanpa `backdrop-filter: blur()`, tanpa `transition: all`, dan hormat `prefers-reduced-motion`.
 */
import { useEffect, useMemo, useState, type ReactNode, type RefObject } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { Pause, Play } from 'lucide-react'
import {
  resolveDesktopBackdropUrls,
  type InvitationSectionId,
  type InvitationStudioConfig,
  type InvitationTemplateId,
} from './schema'
import {
  FloatingInvitationChrome,
  LUXURY_EASE,
  MusicEqualizerBars,
  type InvitationAudioController,
  type TemplateVisualTokens,
} from './widgets'

export interface InvitationDesktopStageProps {
  templateId: InvitationTemplateId
  config: InvitationStudioConfig
  audio: InvitationAudioController
  isOpened: boolean
  editMode?: boolean
  previewInStudio?: boolean
  fillContainer?: boolean
  scrollContainerRef: RefObject<HTMLDivElement | null>
  children: ReactNode
}

export default function InvitationDesktopStage({
  templateId,
  config,
  audio,
  isOpened,
  editMode = false,
  previewInStudio = false,
  fillContainer = false,
  scrollContainerRef,
  children,
}: InvitationDesktopStageProps) {
  const backdropUrls = useMemo(
    () => resolveDesktopBackdropUrls(config, templateId),
    [config, templateId],
  )
  const [slideIdx, setSlideIdx] = useState(0)
  const [reducedMotion, setReducedMotion] = useState(false)

  useEffect(() => {
    setSlideIdx(0)
  }, [backdropUrls])

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)')
    setReducedMotion(mq.matches)
    const onChange = (e: MediaQueryListEvent) => setReducedMotion(e.matches)
    mq.addEventListener?.('change', onChange)
    return () => mq.removeEventListener?.('change', onChange)
  }, [])

  useEffect(() => {
    if (backdropUrls.length <= 1) return
    const timer = window.setInterval(() => {
      setSlideIdx((curr) => (curr + 1) % backdropUrls.length)
    }, 8000)
    return () => window.clearInterval(timer)
  }, [backdropUrls.length])

  const isRoyal = templateId === 'keraton-noir-25d'
  const isPalembang = templateId === 'palembang-papercut'
  const accent =
    config.style.accentColor || (isPalembang ? '#C9A25B' : isRoyal ? '#D8B779' : '#9E8356')
  const palembangGold = '#E0BF7B'
  const fontClass = `inv-font-${config.style.fontPairing}`

  const dockTokens: TemplateVisualTokens = useMemo(
    () =>
      isPalembang
        ? {
            isDark: false,
            canvasBg: '#F2EBD9',
            surfaceBg: '#FAF5E9',
            elevatedBg: '#EFE5CE',
            inkColor: '#4A1619',
            mutedColor: '#73564D',
            borderColor: 'rgb(201 162 91 / 0.55)',
            accentColor: '#541B1E',
            accentTextOnSolid: '#FAF3E6',
            accentSoftBg: 'rgb(201 162 91 / 0.16)',
            cardRadius: '14px',
            qrCardVariant: 'royal-vip',
          }
        : isRoyal
          ? {
              isDark: true,
              canvasBg: '#090B0A',
              surfaceBg: '#141715',
              elevatedBg: '#1B1F1C',
              inkColor: '#F5EFE4',
              mutedColor: '#B4AA99',
              borderColor: `color-mix(in srgb, ${accent} 32%, transparent)`,
              accentColor: accent,
              accentTextOnSolid: '#090B0A',
              accentSoftBg: `color-mix(in srgb, ${accent} 14%, #141715)`,
              cardRadius: '16px',
              qrCardVariant: 'royal-vip',
            }
          : {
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
            },
    [accent, isPalembang, isRoyal],
  )

  const visibleIds: InvitationSectionId[] = useMemo(
    () => config.sections.filter((s) => s.visible).map((s) => s.id),
    [config.sections],
  )

  const currentBackdrop = backdropUrls[slideIdx % backdropUrls.length] ?? backdropUrls[0]
  const isDefaultPalembangDiorama =
    isPalembang && currentBackdrop === '/templates/palembang-papercut/11-bg-desktop-panorama.webp'
  const songLabel = config.music.title.trim() || 'Musik Latar'

  return (
    <div
      className={`${fontClass} inv-body flex w-full flex-col overflow-hidden ${
        previewInStudio ? 'h-[640px]' : fillContainer ? 'h-full' : 'h-[100dvh]'
      }`}
      style={{ backgroundColor: isPalembang ? '#2B1012' : isRoyal ? '#070908' : '#151412' }}
    >
      {/* ==================== MAIN SPLIT ROW ==================== */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* LEFT ATMOSPHERIC PHOTOGRAPHY / PALEMBANG DIORAMA STAGE (~62%–68%) */}
        <aside
          aria-label="Latar fotografi undangan"
          className="relative flex-1 overflow-hidden"
          style={{ backgroundColor: isPalembang ? '#EFE6D4' : '#0E0F0E' }}
        >
          <AnimatePresence initial={false} mode="sync">
            <motion.img
              key={currentBackdrop}
              src={currentBackdrop}
              alt={config.cover.title}
              initial={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 1.04 }}
              animate={reducedMotion ? { opacity: 1 } : { opacity: 1, scale: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: reducedMotion ? 0.3 : 1.15, ease: LUXURY_EASE }}
              className={`absolute inset-0 h-full w-full object-cover object-center ${
                isDefaultPalembangDiorama && !reducedMotion
                  ? 'inv-palembang-panorama-breathe'
                  : ''
              }`}
            />
          </AnimatePresence>

          {/* Ambient drifting traditional clouds over the Palembang sky diorama */}
          {isDefaultPalembangDiorama && (
            <img
              src="/templates/palembang-papercut/12-clouds-awan.webp"
              alt=""
              aria-hidden
              className={`pointer-events-none absolute -left-[12%] top-[7%] w-[124%] max-w-none object-contain opacity-35 ${
                reducedMotion ? '' : 'inv-palembang-cloud-drift'
              }`}
            />
          )}

          {/* Subtle architectural vignette so photography/diorama breathes while copy stays WCAG-crisp */}
          <div
            aria-hidden
            className="pointer-events-none absolute inset-0"
            style={{
              background: isDefaultPalembangDiorama
                ? 'linear-gradient(180deg, rgb(64 24 26 / 0.24) 0%, rgb(64 24 26 / 0.02) 24%, rgb(58 20 23 / 0.04) 58%, rgb(48 15 18 / 0.84) 100%)'
                : 'linear-gradient(180deg, rgb(12 11 10 / 0.46) 0%, rgb(12 11 10 / 0.06) 28%, rgb(12 11 10 / 0.08) 56%, rgb(9 9 8 / 0.82) 100%)',
            }}
          />

          {/* Quiet recessed architectural hairline frame */}
          <div
            aria-hidden
            className={`pointer-events-none absolute border ${
              previewInStudio ? 'inset-3.5' : 'inset-5'
            }`}
            style={{
              borderColor: isPalembang
                ? 'rgb(201 162 91 / 0.52)'
                : isRoyal
                  ? `color-mix(in srgb, ${accent} 28%, transparent)`
                  : 'rgb(255 255 255 / 0.16)',
            }}
          />

          {/* Top-center subtle brand mark */}
          <div
            className={`pointer-events-none absolute inset-x-0 z-10 flex items-center justify-center gap-3 ${
              previewInStudio ? 'top-6' : 'top-8'
            }`}
          >
            <span
              className="h-px w-7"
              style={{
                backgroundColor: isDefaultPalembangDiorama
                  ? 'rgb(74 22 25 / 0.35)'
                  : 'rgb(255 255 255 / 0.3)',
              }}
              aria-hidden
            />
            <span
              className="text-[10px] font-bold uppercase tracking-[0.42em]"
              style={{
                color: isDefaultPalembangDiorama ? '#4A1619' : 'rgb(255 255 255 / 0.8)',
              }}
            >
              NERO
            </span>
            <span
              className="h-px w-7"
              style={{
                backgroundColor: isDefaultPalembangDiorama
                  ? 'rgb(74 22 25 / 0.35)'
                  : 'rgb(255 255 255 / 0.3)',
              }}
              aria-hidden
            />
          </div>

          {/* Bottom-left quiet editorial caption */}
          <div
            className={`pointer-events-none absolute z-10 max-w-md ${
              previewInStudio ? 'bottom-6 left-6 right-12' : 'bottom-9 left-9 right-20'
            }`}
          >
            {config.cover.eyebrow && (
              <p
                className="text-[10px] font-bold uppercase tracking-[0.28em]"
                style={{ color: isPalembang ? palembangGold : isRoyal ? accent : '#E6D6B8' }}
              >
                {config.cover.eyebrow}
              </p>
            )}
            <p
              className={`inv-display mt-1.5 font-normal leading-[1.04] text-[#FAF3E6] ${
                previewInStudio ? 'text-2xl' : 'text-3xl xl:text-4xl'
              }`}
            >
              {config.cover.title}
            </p>
            {config.cover.dateLabel && (
              <div className="mt-2.5 flex items-center gap-2.5">
                <span
                  aria-hidden
                  className="h-px w-7 shrink-0"
                  style={{ backgroundColor: isPalembang ? palembangGold : accent }}
                />
                <p className="text-[11px] font-semibold uppercase tracking-[0.22em] text-[#FAF3E6]/85">
                  {config.cover.dateLabel}
                </p>
              </div>
            )}
          </div>

          {/* Minimal slideshow indicator when cycling multiple gallery photos */}
          {backdropUrls.length > 1 && (
            <div
              aria-hidden
              className={`pointer-events-none absolute z-10 flex items-center gap-1.5 ${
                previewInStudio ? 'bottom-6 right-6' : 'bottom-9 right-9'
              }`}
            >
              {backdropUrls.slice(0, 8).map((url, idx) => {
                const active = idx === slideIdx % backdropUrls.length
                return (
                  <span
                    key={url}
                    className="h-1 rounded-full transition-[transform,opacity] duration-300"
                    style={{
                      width: active ? '18px' : '6px',
                      backgroundColor: active ? accent : 'rgb(255 255 255 / 0.45)',
                      opacity: active ? 1 : 0.65,
                    }}
                  />
                )
              })}
            </div>
          )}
        </aside>

        {/* RIGHT INVITATION COLUMN (Fixed 430px / xl:460px, independent scroll) */}
        <div
          className={`relative h-full shrink-0 overflow-hidden border-l ${
            previewInStudio ? 'w-[344px] 2xl:w-[390px]' : 'w-[430px] xl:w-[460px]'
          }`}
          style={{
            backgroundColor: isPalembang ? '#F2EBD9' : isRoyal ? '#090B0A' : '#F8F5F0',
            borderColor: isPalembang
              ? 'rgb(201 162 91 / 0.42)'
              : isRoyal
                ? `color-mix(in srgb, ${accent} 26%, transparent)`
                : 'rgb(255 255 255 / 0.14)',
          }}
        >
          <div
            ref={scrollContainerRef}
            className={`relative h-full w-full overflow-x-hidden [overscroll-behavior:contain] ${
              isOpened ? 'overflow-y-auto' : 'overflow-y-hidden'
            }`}
          >
            {children}
          </div>

          {/* Quick Jump Dock anchored inside right column (music lives in bottom bar) */}
          {!editMode && (
            <FloatingInvitationChrome
              opened={isOpened}
              visibleSectionIds={visibleIds}
              tokens={dockTokens}
              hasAudio={audio.hasAudio}
              audioPlaying={audio.playing}
              musicTitle={config.music.title}
              onToggleAudio={audio.toggle}
              previewInStudio={previewInStudio}
              isDesktopStage
              hideMusicPill
              scrollContainerRef={scrollContainerRef}
            />
          )}
        </div>
      </div>

      {/* ==================== SLIM DESKTOP BOTTOM BAR (h-9) ==================== */}
      <footer
        className="flex h-9 shrink-0 items-center justify-between gap-3 border-t px-4 sm:px-5"
        style={{
          backgroundColor: isPalembang ? '#3B1316' : isRoyal ? '#0A0C0B' : '#141311',
          borderColor: isPalembang ? 'rgb(201 162 91 / 0.3)' : 'rgb(255 255 255 / 0.1)',
          color: '#E7E0D5',
        }}
      >
        <p className="truncate text-[11px] font-medium tracking-wide text-white/75">
          Undangan Digital oleh{' '}
          <span className="font-bold tracking-[0.14em] text-white/95">NERO</span> · Hemat kertas
          untuk bumi yang lebih baik
        </p>

        {audio.hasAudio ? (
          <button
            type="button"
            onClick={audio.toggle}
            aria-label={
              audio.playing
                ? `Jeda musik latar: ${songLabel}`
                : `Putar musik latar: ${songLabel}`
            }
            title={`${audio.playing ? 'Jeda' : 'Putar'} · ${songLabel}`}
            className="inv-press inline-flex h-7 shrink-0 items-center gap-2 rounded-full border px-2.5 text-[11px] font-semibold"
            style={{
              backgroundColor: isPalembang ? '#501A1E' : '#1B1D1C',
              borderColor: audio.playing
                ? isPalembang
                  ? palembangGold
                  : accent
                : 'rgb(255 255 255 / 0.18)',
              color: '#FAF3E6',
            }}
          >
            <span
              className="flex h-4 w-4 items-center justify-center rounded-full"
              style={{
                backgroundColor: isPalembang ? palembangGold : accent,
                color: isPalembang ? '#2B0E11' : '#0E100F',
              }}
            >
              {audio.playing ? (
                <Pause size={9} fill="currentColor" aria-hidden />
              ) : (
                <Play size={9} className="translate-x-[0.5px]" fill="currentColor" aria-hidden />
              )}
            </span>
            <span className="hidden max-w-[160px] truncate text-[11px] text-white/85 sm:inline">
              {songLabel}
            </span>
            <MusicEqualizerBars
              playing={audio.playing}
              color={isPalembang ? palembangGold : accent}
              className="!h-2.5"
            />
          </button>
        ) : (
          <span className="shrink-0 text-[10px] font-semibold uppercase tracking-[0.2em] text-white/50">
            NERO Studio
          </span>
        )}
      </footer>
    </div>
  )
}
