/**
 * Editorial Invitation Preloader (3 Gaya: Monogram, Foto & Tanggal, Minimal + Nonaktif).
 *
 * - Mewarisi warna latar, tinta, aksen, dan tipografi serif dari template aktif
 *   (`ivory-editorial`, `keraton-noir-25d`, `palembang-papercut`) sehingga terasa
 *   menyatu utuh dengan desain undangan.
 * - Melacak `document.fonts.ready` + pra-muat gambar sampul/hero dengan persentase
 *   halus `0%` -> `100%` via `requestAnimationFrame`, durasi minimum ~500ms, dan
 *   batas waktu maksimum 2.8s agar jaringan lambat tidak pernah menahan tamu.
 * - Keluar dengan transisi tirai GPU-only (`opacity` + `transform`) via Framer Motion
 *   dan mematuhi `prefers-reduced-motion`.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import {
  deriveCoupleInitials,
  resolveCoupleDisplayNames,
  resolvePreloaderConfig,
  resolvePreloaderPhotoUrl,
  resolveTemplateId,
  sanitizeAssetUrl,
  type InvitationStudioConfig,
  type InvitationTemplateId,
} from './schema'
import { PALEMBANG_ABOVE_FOLD_ASSETS } from './preloadTemplate'
import { CEREMONIAL_EASE } from './motion'
import {
  createPreloaderController,
  PRELOADER_MAX_TIMEOUT_MS,
  PRELOADER_MIN_DURATION_MS,
  PRELOADER_REDUCED_MIN_DURATION_MS,
  type PreloaderController,
} from './preloaderEngine'
import './invitation.css'

interface PreloaderThemeSurface {
  bg: string
  ink: string
  muted: string
  accent: string
  border: string
  track: string
  photoBg: string
  extraClass: string
  showCornerFrame: boolean
}

function resolvePreloaderSurface(
  templateId: InvitationTemplateId,
  accentColor: string,
): PreloaderThemeSurface {
  if (templateId === 'keraton-noir-25d') {
    const accent = accentColor || '#D8B779'
    return {
      bg: '#090B0A',
      ink: '#F5EFE4',
      muted: '#C5B89F',
      accent,
      border: 'rgba(216, 183, 121, 0.34)',
      track: 'rgba(216, 183, 121, 0.2)',
      photoBg: '#141715',
      extraClass: '',
      showCornerFrame: true,
    }
  }

  if (templateId === 'palembang-papercut') {
    return {
      bg: '#4A1619',
      ink: '#FAF4E8',
      muted: '#E5CFAF',
      accent: '#DFC079',
      border: 'rgba(223, 192, 121, 0.42)',
      track: 'rgba(223, 192, 121, 0.24)',
      photoBg: '#3A1114',
      extraClass: 'inv-palembang',
      showCornerFrame: true,
    }
  }

  const accent = accentColor || '#9E8356'
  return {
    bg: '#F8F5F0',
    ink: '#161513',
    muted: '#6A635A',
    accent,
    border: '#DDD5C8',
    track: 'rgba(22, 21, 19, 0.12)',
    photoBg: '#EFEAE0',
    extraClass: '',
    showCornerFrame: false,
  }
}

function splitAmpersandPair(text: string): [string, string] | null {
  const parts = text.split(/\s*&\s*/).map((s) => s.trim()).filter(Boolean)
  if (parts.length === 2) return [parts[0], parts[1]]
  return null
}

export interface InvitationPreloaderProps {
  templateId: InvitationTemplateId | string
  config: InvitationStudioConfig
  /** Set `false` selama chunk/aset eksternal masih diunduh; tetap dibatasi timeout keras 2.8s. */
  externalReady?: boolean
  /** True di dalam kanvas pratinjau NERO Studio (`absolute inset-0`), false pada layar publik penuh (`fixed inset-0`). */
  contained?: boolean
  /** Skala ukuran ringkas saat tampil di mockup ponsel Studio. */
  compact?: boolean
  /** Dipanggil tepat saat progres mencapai 100% dan tirai mulai memudar keluar. */
  onBeginExit?: () => void
  /** Dipanggil setelah animasi keluar tuntas dan komponen bersih dilepas. */
  onComplete?: () => void
}

export default function InvitationPreloader({
  templateId,
  config,
  externalReady = true,
  contained = false,
  compact = false,
  onBeginExit,
  onComplete,
}: InvitationPreloaderProps) {
  const resolvedTemplate = resolveTemplateId(templateId)
  const preloader = useMemo(() => resolvePreloaderConfig(config.preloader), [config.preloader])
  const reducedMotion = Boolean(useReducedMotion())

  const [visible, setVisible] = useState(preloader.style !== 'off')
  const [percent, setPercent] = useState(0)

  const controllerRef = useRef<PreloaderController | null>(null)
  const externalReadyRef = useRef(externalReady)
  const onBeginExitRef = useRef(onBeginExit)
  const onCompleteRef = useRef(onComplete)
  externalReadyRef.current = externalReady
  onBeginExitRef.current = onBeginExit
  onCompleteRef.current = onComplete

  const photoUrl = useMemo(
    () => resolvePreloaderPhotoUrl(config, resolvedTemplate),
    [config, resolvedTemplate],
  )

  const trackedImageUrls = useMemo(() => {
    const list: (string | null)[] = [photoUrl, sanitizeAssetUrl(config.cover.heroPhotoUrl)]
    if (resolvedTemplate === 'palembang-papercut') {
      list.push(PALEMBANG_ABOVE_FOLD_ASSETS[0], PALEMBANG_ABOVE_FOLD_ASSETS[1])
    }
    return list
  }, [photoUrl, config.cover.heroPhotoUrl, resolvedTemplate])

  const imageUrlKey = trackedImageUrls.filter(Boolean).join('|')

  // Jika gaya 'off', langsung selesaikan tanpa menampilkan tirai
  useEffect(() => {
    if (preloader.style === 'off') {
      setVisible(false)
      onBeginExitRef.current?.()
      onCompleteRef.current?.()
      return
    }

    setVisible(true)
    setPercent(0)

    const ctrl = createPreloaderController({
      imageUrls: imageUrlKey ? imageUrlKey.split('|') : [],
      externalReady: externalReadyRef.current,
      minDurationMs: reducedMotion ? PRELOADER_REDUCED_MIN_DURATION_MS : PRELOADER_MIN_DURATION_MS,
      maxTimeoutMs: PRELOADER_MAX_TIMEOUT_MS,
      onProgress: (nextPct) => setPercent(nextPct),
      onFinish: () => {
        onBeginExitRef.current?.()
        setVisible(false)
      },
    })
    controllerRef.current = ctrl
    ctrl.start()

    return () => {
      ctrl.destroy()
      controllerRef.current = null
    }
  }, [preloader.style, imageUrlKey, reducedMotion])

  useEffect(() => {
    controllerRef.current?.setExternalReady(externalReady)
  }, [externalReady])

  const surface = useMemo(
    () => resolvePreloaderSurface(resolvedTemplate, config.style.accentColor),
    [resolvedTemplate, config.style.accentColor],
  )

  const monogramText = useMemo(
    () =>
      deriveCoupleInitials({
        coverTitle: config.cover.title,
        bride: config.couple.bride,
        groom: config.couple.groom,
        brideFirst: config.couple.brideFirst,
      }),
    [config.cover.title, config.couple.bride, config.couple.groom, config.couple.brideFirst],
  )

  const coupleDisplayNames = useMemo(
    () =>
      resolveCoupleDisplayNames({
        coverTitle: config.cover.title,
        bride: config.couple.bride,
        groom: config.couple.groom,
        brideFirst: config.couple.brideFirst,
      }),
    [config.cover.title, config.couple.bride, config.couple.groom, config.couple.brideFirst],
  )

  const monogramPair = useMemo(() => splitAmpersandPair(monogramText), [monogramText])
  const couplePair = useMemo(() => splitAmpersandPair(coupleDisplayNames), [coupleDisplayNames])

  if (preloader.style === 'off') return null

  const fontClass = `inv-font-${config.style.fontPairing}`

  return (
    <AnimatePresence onExitComplete={() => onCompleteRef.current?.()}>
      {visible && (
        <motion.div
          key={`preloader-${preloader.style}`}
          role="status"
          aria-live="polite"
          aria-busy="true"
          aria-label={`Memuat undangan ${coupleDisplayNames}, ${percent} persen`}
          data-testid="invitation-preloader"
          data-preloader-style={preloader.style}
          initial={{ opacity: 1, transform: 'translate3d(0, 0%, 0)' }}
          animate={{ opacity: 1, transform: 'translate3d(0, 0%, 0)' }}
          exit={
            reducedMotion
              ? { opacity: 0 }
              : { opacity: 0, transform: 'translate3d(0, -100%, 0)' }
          }
          transition={{
            duration: reducedMotion ? 0.2 : 0.56,
            ease: reducedMotion ? 'easeOut' : CEREMONIAL_EASE,
          }}
          className={`inv-ceremonial-root ${fontClass} ${surface.extraClass} inv-body ${
            contained ? 'absolute inset-0 z-[70]' : 'fixed inset-0 z-[96] inv-full-viewport'
          } flex select-none flex-col items-center justify-center overflow-hidden px-7 pb-[env(safe-area-inset-bottom)] pt-[env(safe-area-inset-top)] text-center`}
          style={{
            backgroundColor: surface.bg,
            color: surface.ink,
          }}
        >
          {/* Bingkai tipis arsitektural untuk tema Keraton & Palembang */}
          {surface.showCornerFrame && (
            <div
              aria-hidden
              className={`pointer-events-none absolute border ${
                compact ? 'inset-3.5' : 'inset-5 sm:inset-7'
              }`}
              style={{ borderColor: surface.border, opacity: 0.65 }}
            />
          )}

          <motion.div
            initial={
              reducedMotion
                ? { opacity: 0 }
                : { opacity: 0, transform: 'translate3d(0, 8px, 0) scale(0.97)' }
            }
            animate={
              reducedMotion
                ? { opacity: 1 }
                : { opacity: 1, transform: 'translate3d(0, 0px, 0) scale(1)' }
            }
            transition={{
              duration: reducedMotion ? 0.18 : 0.34,
              ease: [0.23, 1, 0.32, 1],
            }}
            className="relative z-10 flex w-full max-w-[340px] flex-col items-center"
          >
            {/* ==================== STYLE 1: MONOGRAM ==================== */}
            {preloader.style === 'monogram' && (
              <>
                <p
                  className={`inv-display font-normal leading-none tracking-[0.04em] ${
                    compact ? 'text-[2.75rem]' : 'text-[3.25rem] sm:text-[4rem]'
                  }`}
                  style={{ color: surface.ink }}
                >
                  {monogramPair ? (
                    <>
                      <span>{monogramPair[0]}</span>
                      <span
                        className="mx-2 italic font-light"
                        style={{ color: surface.accent }}
                      >
                        &amp;
                      </span>
                      <span>{monogramPair[1]}</span>
                    </>
                  ) : (
                    monogramText
                  )}
                </p>

                <p
                  className="mt-3.5 text-[10.5px] font-medium lowercase tracking-[0.28em]"
                  style={{ color: surface.muted }}
                >
                  {preloader.label}
                </p>
              </>
            )}

            {/* ==================== STYLE 2: PHOTO & DATE ==================== */}
            {preloader.style === 'photo' && (
              <>
                <p
                  className={`inv-display font-normal leading-tight ${
                    compact ? 'text-[1.65rem]' : 'text-[1.95rem] sm:text-[2.35rem]'
                  }`}
                  style={{ color: surface.ink }}
                >
                  {couplePair ? (
                    <>
                      <span>{couplePair[0]}</span>
                      <span
                        className="mx-1.5 italic font-light"
                        style={{ color: surface.accent }}
                      >
                        &amp;
                      </span>
                      <span>{couplePair[1]}</span>
                    </>
                  ) : (
                    coupleDisplayNames
                  )}
                </p>

                <div
                  className={`mt-5 overflow-hidden rounded-[22px] border p-1.5 shadow-soft ${
                    compact ? 'h-36 w-36' : 'h-48 w-48 sm:h-52 sm:w-52'
                  }`}
                  style={{
                    borderColor: surface.border,
                    backgroundColor: surface.photoBg,
                  }}
                >
                  <img
                    src={photoUrl}
                    alt={coupleDisplayNames}
                    decoding="async"
                    className="h-full w-full rounded-[16px] object-cover object-[50%_28%]"
                  />
                </div>

                {config.cover.dateLabel && (
                  <p
                    className="mt-4 text-[10.5px] font-semibold uppercase tracking-[0.22em]"
                    style={{ color: surface.muted }}
                  >
                    {config.cover.dateLabel}
                  </p>
                )}
              </>
            )}

            {/* ==================== STYLE 3: MINIMAL ==================== */}
            {preloader.style === 'minimal' && (
              <>
                <p
                  className="text-[10.5px] font-medium lowercase tracking-[0.28em]"
                  style={{ color: surface.muted }}
                >
                  {preloader.label}
                </p>

                <p
                  className={`inv-display mt-3 font-normal leading-[1.12] ${
                    compact ? 'text-[1.95rem]' : 'text-[2.35rem] sm:text-[2.9rem]'
                  }`}
                  style={{ color: surface.ink }}
                >
                  {couplePair ? (
                    <>
                      <span>{couplePair[0]}</span>
                      <span
                        className="mx-1.5 italic font-light"
                        style={{ color: surface.accent }}
                      >
                        &amp;
                      </span>
                      <span>{couplePair[1]}</span>
                    </>
                  ) : (
                    coupleDisplayNames
                  )}
                </p>
              </>
            )}

            {/* Garis progres GPU + persentase langsung (0% -> 100%) */}
            <div className="mt-6 flex flex-col items-center gap-2.5">
              <div
                aria-hidden
                className="relative h-[1.5px] w-24 overflow-hidden rounded-full"
                style={{ backgroundColor: surface.track }}
              >
                <span
                  className="block h-full w-full origin-left rounded-full"
                  style={{
                    backgroundColor: surface.accent,
                    transform: `scaleX(${Math.max(0.02, percent / 100)})`,
                  }}
                />
              </div>
              <span
                className="font-mono text-[11px] font-semibold tracking-[0.18em] tabular-nums"
                style={{ color: surface.muted }}
              >
                {percent}%
              </span>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
