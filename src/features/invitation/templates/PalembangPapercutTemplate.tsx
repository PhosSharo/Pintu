/**
 * Template Premium Flagship: Palembang Royal Papercut 2.5D (`palembang-papercut`)
 *
 * Panggung teater papercut 2.5D adat Palembang berlapis dengan seluruh 15 aset `.webp` asli:
 * - Sampul Pembuka (`100svh` / 390px Studio):
 *   1. `01-bg-parchment.webp` (kertas songket gading hangat bertekstur)
 *   2. `12-clouds-awan.webp` (awan larat bergeser pelan horizontal)
 *   3. `13-midground-ampera.webp` (menara Jembatan Ampera mengintip di balik lembah tengah Limas)
 *   4. `05-bottom-limas.webp` (siluet Rumah Limas; lembah atap tengah membingkai tombol Buka Undangan)
 *   5. `03-side-left.webp` & `04-side-right.webp` (bingkai ukiran samping 1:4 berulang vertikal mulus)
 *   6. `14-hanging-tassels.webp` (dibelah bersih kiri/kanan 50%, ayunan pendulum organik tak seragam)
 *   7. `02-top-arch.webp` (mahkota lengkung Aesan Gede di puncak panggung)
 *   8. `06-corner-flora-l.webp` & `07-corner-flora-r.webp` (rangkaian melati sudut bernapas lembut)
 *   9. `09-petal-sprites.webp` (sprite sheet 3×2 berasio sel 2:3 tanpa terpotong, 6 partikel lambat)
 *  10. `15-hero-hands-palembang.webp` (tangan pengantin Palembang berbusana songket & gelang kano)
 * - Koreografi buka panggung (`AnimatePresence`): bingkai kiri/kanan terbelah keluar, mahkota naik,
 *   Rumah Limas turun, musik terbuka, memperlihatkan panggung Maroon Songket (`10-bg-maroon-songket.webp`),
 *   pita paralaks 2.5D Musi & Limas (`useScroll` + `useTransform` terikat `scrollContainerRef`),
 *   dan irama seksi bergantian Parchment hangat ↔ Marun Songket yang dipisahkan `08-crest-divider.webp`.
 *
 * Nol `backdrop-filter: blur()`, nol `transition: all`, animasi GPU-composited (`transform`, `opacity`),
 * dan patuh penuh terhadap `<MotionConfig reducedMotion="user">`.
 */
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type RefObject,
} from 'react'
import { AnimatePresence, MotionConfig, motion, useScroll, useTransform } from 'framer-motion'
import {
  ArrowDown,
  AtSign,
  Calendar,
  Check,
  Download,
  MapPin,
  QrCode,
  Sparkles,
  Users,
} from 'lucide-react'
import { fullName } from '../../../lib/guests'
import { downloadQrPassCard, drawQrToCanvas } from '../../../lib/qrPassCard'
import {
  sanitizeAssetUrl,
  sanitizeExternalHttpUrl,
  TEMPLATE_SHOWCASE_MEDIA,
  type InvitationSectionId,
  type InvitationStudioConfig,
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
  MaskedTextReveal,
  splitCouplePair,
  SpringReveal,
  useInvitationAudio,
  VideoBlock,
  WishesBlock,
  type GalleryDisplayPhoto,
  type InvitationTemplateProps,
  type TemplateVisualTokens,
} from '../widgets'

const ASSET_BASE = '/templates/palembang-papercut'
const ASSETS = {
  bgParchment: `${ASSET_BASE}/01-bg-parchment.webp`,
  topArch: `${ASSET_BASE}/02-top-arch.webp`,
  sideLeft: `${ASSET_BASE}/03-side-left.webp`,
  sideRight: `${ASSET_BASE}/04-side-right.webp`,
  bottomLimas: `${ASSET_BASE}/05-bottom-limas.webp`,
  cornerFloraL: `${ASSET_BASE}/06-corner-flora-l.webp`,
  cornerFloraR: `${ASSET_BASE}/07-corner-flora-r.webp`,
  crestDivider: `${ASSET_BASE}/08-crest-divider.webp`,
  petalSprites: `${ASSET_BASE}/09-petal-sprites.webp`,
  bgMaroonSongket: `${ASSET_BASE}/10-bg-maroon-songket.webp`,
  cloudsAwan: `${ASSET_BASE}/12-clouds-awan.webp`,
  midgroundAmpera: `${ASSET_BASE}/13-midground-ampera.webp`,
  hangingTassels: `${ASSET_BASE}/14-hanging-tassels.webp`,
  heroHands: `${ASSET_BASE}/15-hero-hands-palembang.webp`,
} as const

const SHOWCASE = TEMPLATE_SHOWCASE_MEDIA['palembang-papercut']

/**
 * 6 elemen terpisah pada sprite sheet 3×2 (`09-petal-sprites.webp`, 2048×2048).
 * Rasio sel 1:1 dibagi 3×2 = 2:3 (`aspect-[2/3]`) sehingga `background-size: 300% 200%`
 * menampilkan setiap bunga melati, kuncup emas, bintang songket, dan daun ukir tanpa distorsi
 * maupun kebocoran piksel dari sel tetangga.
 */
interface PetalSpriteParticle {
  id: string
  bgPos: string
  left: string
  top: string
  widthPx: number
  dx: string
  rot: string
  dur: string
  delay: string
}

const COVER_PETALS: readonly PetalSpriteParticle[] = [
  { id: 'p-melati-1', bgPos: '0% 0%', left: '15%', top: '20%', widthPx: 26, dx: '14px', rot: '22deg', dur: '14.5s', delay: '0s' },
  { id: 'p-bud-r', bgPos: '100% 0%', left: '79%', top: '23%', widthPx: 22, dx: '-15px', rot: '-26deg', dur: '16.8s', delay: '-4.2s' },
  { id: 'p-melati-2', bgPos: '50% 0%', left: '22%', top: '52%', widthPx: 24, dx: '16px', rot: '18deg', dur: '15.4s', delay: '-8.6s' },
  { id: 'p-leaf', bgPos: '100% 100%', left: '75%', top: '48%', widthPx: 23, dx: '-12px', rot: '-30deg', dur: '17.6s', delay: '-2.1s' },
  { id: 'p-star', bgPos: '50% 100%', left: '49%', top: '17%', widthPx: 20, dx: '10px', rot: '34deg', dur: '18.2s', delay: '-11.4s' },
  { id: 'p-bud-l', bgPos: '0% 100%', left: '66%', top: '64%', widthPx: 21, dx: '-14px', rot: '-20deg', dur: '15.9s', delay: '-6.3s' },
] as const

const BAND_PETALS: readonly PetalSpriteParticle[] = [
  { id: 'b-melati-1', bgPos: '0% 0%', left: '14%', top: '16%', widthPx: 22, dx: '14px', rot: '20deg', dur: '14s', delay: '-1.5s' },
  { id: 'b-star', bgPos: '50% 100%', left: '80%', top: '18%', widthPx: 19, dx: '-12px', rot: '-28deg', dur: '16.5s', delay: '-6.8s' },
  { id: 'b-leaf', bgPos: '100% 100%', left: '48%', top: '12%', widthPx: 21, dx: '11px', rot: '26deg', dur: '15.2s', delay: '-9.4s' },
] as const

/* --------------------- Utilitas Warna & Kontras Palembang --------------------- */

function resolvePalembangPalette(accentHex: string) {
  const normalized = accentHex.trim().toLowerCase()
  const isZamrud = normalized === '#24473a'
  const isMarun = normalized === '#5e1f22'
  const isPerunggu = normalized === '#8c6239'

  // Pada permukaan Parchment hangat (#F2EBD9 / #FAF5E9), pastikan teks & tombol berkontras tinggi >= 4.5:1
  const lightAccentText = isZamrud
    ? '#24473A'
    : isMarun
      ? '#5E1F22'
      : isPerunggu
        ? '#7A512A'
        : '#8C6223'

  const primaryCtaBg = isZamrud
    ? '#24473A'
    : isPerunggu
      ? '#6E4623'
      : '#541B1E'

  // Pada permukaan Marun Songket gelap (#541B1E), selalu pakai emas sampanye bercahaya untuk kontras WCAG tinggi
  const darkGold = isZamrud ? '#DFC487' : '#E5C682'
  const borderGold = isZamrud ? '#B89B5E' : isPerunggu ? '#B58958' : '#C9A25B'

  return {
    maroonDeep: '#4A1619',
    maroonSurface: '#541B1E',
    parchmentBg: '#F2EBD9',
    parchmentCard: '#FAF5E9',
    parchmentElevated: '#EFE5CE',
    ivoryInk: '#FAF3E6',
    champagneMuted: '#E5CFAF',
    bodyInkOnLight: '#3A2320',
    mutedOnLight: '#6E4E43',
    lightAccentText,
    primaryCtaBg,
    darkGold,
    borderGold,
  }
}

/* -------------------------- Sub-Komponen Ornamen 2.5D -------------------------- */

function PalembangCrestDivider({
  className = '',
  widthClass = 'w-[224px]',
}: {
  className?: string
  widthClass?: string
}) {
  return (
    <div className={`flex justify-center ${className}`} aria-hidden>
      <img
        src={ASSETS.crestDivider}
        alt=""
        loading="lazy"
        className={`pointer-events-none aspect-[3/1] max-w-[82%] select-none object-contain ${widthClass}`}
      />
    </div>
  )
}

/**
 * Memisahkan `14-hanging-tassels.webp` (1408×2816, dua untai melati sejajar kiri & kanan)
 * secara bersih pada titik belah 50% menggunakan rasio 1:4 (`background-size: 200% 100%`)
 * sehingga tiap untai berayun organik dari puncak finial (`transform-origin: top center`)
 * dengan durasi & fase berbeda.
 */
function SplitHangingTassel({
  side,
  compact = false,
  reducedMotion = false,
  className = '',
}: {
  side: 'left' | 'right'
  compact?: boolean
  reducedMotion?: boolean
  className?: string
}) {
  const animClass = reducedMotion
    ? ''
    : side === 'left'
      ? 'inv-palembang-tassel-l'
      : 'inv-palembang-tassel-r'

  return (
    <div
      aria-hidden
      className={`pointer-events-none select-none ${
        compact ? 'h-[168px] w-[42px]' : 'h-[208px] w-[52px]'
      } ${animClass} ${className}`}
      style={{
        backgroundImage: `url('${ASSETS.hangingTassels}')`,
        backgroundSize: '200% 100%',
        backgroundPosition: side === 'left' ? '0% 0%' : '100% 0%',
        backgroundRepeat: 'no-repeat',
      }}
    />
  )
}

/**
 * Partikel kelopak melati & ornamen songket dari sprite sheet 3×2 `09-petal-sprites.webp`.
 * GPU-composited (`transform` + `opacity`), `pointer-events-none`, jumlah terbatas (3–6)
 * agar terasa puitis & seremonial.
 */
function FloatingPetalSprites({
  particles,
  reducedMotion,
}: {
  particles: readonly PetalSpriteParticle[]
  reducedMotion: boolean
}) {
  if (reducedMotion) return null
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden">
      {particles.map((p) => (
        <span
          key={p.id}
          className="inv-palembang-petal absolute block"
          style={
            {
              left: p.left,
              top: p.top,
              width: `${p.widthPx}px`,
              height: `${Math.round(p.widthPx * 1.5)}px`,
              backgroundImage: `url('${ASSETS.petalSprites}')`,
              backgroundSize: '300% 200%',
              backgroundPosition: p.bgPos,
              backgroundRepeat: 'no-repeat',
              '--petal-dx': p.dx,
              '--petal-rot': p.rot,
              '--petal-dur': p.dur,
              '--petal-delay': p.delay,
            } as CSSProperties
          }
        />
      ))}
    </div>
  )
}

/**
 * Pita Transisi Paralaks 2.5D Sungai Musi, Jembatan Ampera & Rumah Limas.
 * Dipasang hanya setelah sampul terbuka agar `useScroll` membaca geometri DOM aktif
 * secara akurat pada wadah gulir `scrollContainerRef` (ponsel Studio / desktop split-screen / window).
 */
function MusiLimasParallaxBand({
  scrollContainerRef,
  reducedMotion,
  editMode,
  dateLabel,
  borderGold,
  maroonDeep,
}: {
  scrollContainerRef?: RefObject<HTMLDivElement | null>
  reducedMotion: boolean
  editMode: boolean
  dateLabel: string
  borderGold: string
  maroonDeep: string
}) {
  const bandRef = useRef<HTMLElement>(null)
  const { scrollYProgress } = useScroll({
    target: bandRef,
    container: scrollContainerRef,
    offset: ['start end', 'end start'],
  })

  // Kecepatan paralaks bertingkat: awan (0.15x) < Ampera midground (0.25x) < Rumah Limas foreground (0.5x)
  const cloudsY = useTransform(scrollYProgress, [0, 1], [-12, 16])
  const amperaY = useTransform(scrollYProgress, [0, 1], [-22, 28])
  const limasY = useTransform(scrollYProgress, [0, 1], [34, -26])
  const disableParallax = reducedMotion || editMode

  return (
    <section
      ref={bandRef}
      aria-label="Panorama 2.5D Jembatan Ampera dan Rumah Limas Palembang"
      className="relative h-[268px] w-full overflow-hidden border-y sm:h-[296px]"
      style={{
        backgroundColor: '#EFE6D4',
        borderColor: `color-mix(in srgb, ${borderGold} 62%, transparent)`,
      }}
    >
      {/* Dasar Kertas Parchment Hangat */}
      <img
        src={ASSETS.bgParchment}
        alt=""
        aria-hidden
        loading="lazy"
        className="pointer-events-none absolute inset-0 h-full w-full object-cover"
      />

      {/* Lapisan 1: Awan Larat (geser horizontal lembut + paralaks 0.15x) */}
      <motion.div
        aria-hidden
        style={disableParallax ? undefined : { y: cloudsY }}
        className="pointer-events-none absolute inset-x-0 top-3 z-10 overflow-hidden"
      >
        <img
          src={ASSETS.cloudsAwan}
          alt=""
          loading="lazy"
          className={`-ml-[10%] w-[120%] max-w-none object-contain opacity-65 ${
            reducedMotion ? '' : 'inv-palembang-cloud-drift'
          }`}
        />
      </motion.div>

      {/* Tajuk Puitis di Langit Terang di Atas Menara Ampera */}
      <div className="pointer-events-none relative z-20 flex flex-col items-center pt-5 text-center">
        <p
          className="text-[9.5px] font-bold uppercase tracking-[0.28em]"
          style={{ color: '#7D4E24' }}
        >
          Bumi Sriwijaya · Palembang
        </p>
        {dateLabel && (
          <p
            className="inv-heading mt-0.5 text-sm font-medium italic"
            style={{ color: maroonDeep }}
          >
            {dateLabel}
          </p>
        )}
      </div>

      {/* Lapisan 2: Jembatan Ampera & Sungai Musi (Midground 0.25x) */}
      <motion.img
        src={ASSETS.midgroundAmpera}
        alt=""
        aria-hidden
        loading="lazy"
        style={disableParallax ? undefined : { y: amperaY }}
        className="pointer-events-none absolute -left-[4%] bottom-[26px] z-20 w-[108%] max-w-none object-contain opacity-90"
      />

      {/* Lapisan 3: Rumah Limas Palembang (Foreground 0.5x) */}
      <motion.img
        src={ASSETS.bottomLimas}
        alt=""
        aria-hidden
        loading="lazy"
        style={disableParallax ? undefined : { y: limasY }}
        className="pointer-events-none absolute -bottom-3 -left-[3%] z-30 w-[106%] max-w-none object-contain"
      />

      {/* Lapisan 4: Rangkaian Melati Sudut & Partikel Kelopak Lambat */}
      <img
        src={ASSETS.cornerFloraL}
        alt=""
        aria-hidden
        loading="lazy"
        className={`pointer-events-none absolute -bottom-2 -left-2 z-[35] w-[26%] max-w-[104px] object-contain opacity-95 ${
          reducedMotion ? '' : 'inv-palembang-flora-l'
        }`}
      />
      <img
        src={ASSETS.cornerFloraR}
        alt=""
        aria-hidden
        loading="lazy"
        className={`pointer-events-none absolute -bottom-2 -right-2 z-[35] w-[26%] max-w-[104px] object-contain opacity-95 ${
          reducedMotion ? '' : 'inv-palembang-flora-r'
        }`}
      />
      <div className="pointer-events-none absolute inset-0 z-[36]">
        <FloatingPetalSprites particles={BAND_PETALS} reducedMotion={reducedMotion} />
      </div>
    </section>
  )
}

/* --------------------- VIP Palembang QR Boarding Pass --------------------- */

function PalembangQrPassCard({
  config,
  guest,
  eventName,
  palette,
  editMode,
}: {
  config: InvitationStudioConfig
  guest: InvitationTemplateProps['guest']
  eventName: string
  palette: ReturnType<typeof resolvePalembangPalette>
  editMode: boolean
}) {
  const qrCanvasRef = useRef<HTMLCanvasElement>(null)
  const [downloaded, setDownloaded] = useState(false)
  const timerRef = useRef<number | null>(null)

  const displayPax = useMemo(() => {
    if (guest.rsvpStatus === 'attending' && guest.rsvpPax) return guest.rsvpPax
    return Math.max(1, guest.peopleInvited)
  }, [guest])

  useEffect(() => {
    const canvas = qrCanvasRef.current
    if (!canvas) return
    drawQrToCanvas(canvas, `pintu:${guest.inviteToken}`, {
      modulePx: 6,
      padModules: 2,
      dark: '#141414',
      light: '#FFFFFF',
    })
  }, [guest.inviteToken])

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current)
    }
  }, [])

  const coupleTitle = config.cover.title.trim() || eventName
  const guestDisplay = fullName(guest)

  const handleDownload = () => {
    if (editMode) return
    const primarySchedule = config.schedules.resepsi.enabled
      ? config.schedules.resepsi
      : config.schedules.akad
    downloadQrPassCard({
      inviteToken: guest.inviteToken,
      guestTitle: guest.title,
      guestName: guest.name,
      pax: displayPax,
      tableName: guest.tableName,
      coupleNames: coupleTitle,
      eventDate: config.cover.dateLabel || primarySchedule.dateLabel || undefined,
      venueName: primarySchedule.venueName || undefined,
    })
    setDownloaded(true)
    if (timerRef.current !== null) window.clearTimeout(timerRef.current)
    timerRef.current = window.setTimeout(() => setDownloaded(false), 3000)
  }

  return (
    <div
      className="relative overflow-hidden rounded-[20px] border-[1.5px] shadow-soft"
      style={{
        backgroundColor: palette.maroonSurface,
        borderColor: palette.borderGold,
      }}
    >
      {/* Dasar Tenun Songket Marun */}
      <img
        src={ASSETS.bgMaroonSongket}
        alt=""
        aria-hidden
        loading="lazy"
        className="pointer-events-none absolute inset-0 h-full w-full object-cover opacity-95"
      />
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            'radial-gradient(ellipse 88% 72% at 50% 48%, rgb(74 22 25 / 0.25) 0%, rgb(46 12 15 / 0.62) 100%)',
        }}
      />

      {/* Bingkai Garis Tipis Emas Bagian Dalam */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-2.5 rounded-[14px] border"
        style={{ borderColor: 'rgb(229 198 130 / 0.36)' }}
      />

      {/* Aksen Flora Sudut Bawah */}
      <img
        src={ASSETS.cornerFloraL}
        alt=""
        aria-hidden
        loading="lazy"
        className="pointer-events-none absolute -bottom-3 -left-3 w-[112px] object-contain opacity-40"
      />
      <img
        src={ASSETS.cornerFloraR}
        alt=""
        aria-hidden
        loading="lazy"
        className="pointer-events-none absolute -bottom-3 -right-3 w-[112px] object-contain opacity-40"
      />

      {/* Bilah Kepala VIP Pass */}
      <div
        className="relative z-10 flex items-center justify-between border-b px-5 py-3 text-[10px] font-bold uppercase tracking-[0.18em]"
        style={{
          borderColor: 'rgb(229 198 130 / 0.28)',
          backgroundColor: 'rgb(44 12 15 / 0.56)',
          color: palette.darkGold,
        }}
      >
        <span className="inline-flex items-center gap-1.5">
          <QrCode size={13} aria-hidden />
          <span>VIP Palembang QR Pass</span>
        </span>
        <span className="font-mono tracking-[0.14em] opacity-90">{guest.inviteToken}</span>
      </div>

      <div className="relative z-10 px-6 py-6 text-center">
        <PalembangCrestDivider widthClass="w-[186px]" className="mb-3" />

        <p
          className="text-[10px] font-bold uppercase tracking-[0.22em]"
          style={{ color: palette.darkGold }}
        >
          Tamu Kehormatan
        </p>
        <h3
          className="inv-display mt-1 text-2xl font-medium leading-snug"
          style={{ color: palette.ivoryInk }}
        >
          {guestDisplay}
        </h3>

        <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
          <span
            className="inline-flex items-center gap-1 rounded-full border px-3 py-0.5 text-xs font-semibold tabular-nums"
            style={{
              backgroundColor: 'rgb(44 12 15 / 0.65)',
              borderColor: 'rgb(229 198 130 / 0.35)',
              color: palette.ivoryInk,
            }}
          >
            <Users size={12} aria-hidden />
            {displayPax} orang
          </span>
          {guest.tableName && (
            <span
              className="inline-flex items-center rounded-full border px-3 py-0.5 text-xs font-bold"
              style={{
                backgroundColor: 'rgb(229 198 130 / 0.16)',
                borderColor: 'rgb(229 198 130 / 0.5)',
                color: palette.darkGold,
              }}
            >
              Meja {guest.tableName}
            </span>
          )}
        </div>

        {/* Garis Perforasi Tiket Emas */}
        <div className="my-5 flex items-center" aria-hidden>
          <span
            className="-ml-9 h-5 w-5 shrink-0 rounded-full border"
            style={{
              backgroundColor: palette.parchmentBg,
              borderColor: palette.borderGold,
            }}
          />
          <div
            className="mx-2 flex-1 border-t border-dashed"
            style={{ borderColor: 'rgb(229 198 130 / 0.48)' }}
          />
          <span
            className="-mr-9 h-5 w-5 shrink-0 rounded-full border"
            style={{
              backgroundColor: palette.parchmentBg,
              borderColor: palette.borderGold,
            }}
          />
        </div>

        {/* Inset QR Putih Murni Berkontras Maksimal (andal di ballroom redup) */}
        <div
          className="mx-auto inline-block rounded-2xl border-2 bg-white p-3.5 shadow-soft"
          style={{ borderColor: palette.darkGold }}
        >
          <canvas
            ref={qrCanvasRef}
            className="mx-auto block max-w-full rounded-sm"
            style={{ imageRendering: 'pixelated' }}
            aria-label="Kode QR kehadiran tamu"
          />
        </div>

        <p
          className="mt-3 font-mono text-xs font-bold tracking-[0.2em]"
          style={{ color: palette.darkGold }}
        >
          {guest.inviteToken}
        </p>
        <p
          className="mx-auto mt-1.5 max-w-[268px] text-xs leading-relaxed"
          style={{ color: palette.champagneMuted }}
        >
          {config.qr.note}
        </p>

        <button
          type="button"
          onClick={handleDownload}
          className="inv-press mt-5 inline-flex min-h-[46px] w-full items-center justify-center gap-2 rounded-full border px-4 text-xs font-bold uppercase tracking-[0.14em] shadow-soft"
          style={{
            backgroundColor: palette.darkGold,
            borderColor: '#F3DFAC',
            color: '#2E0F12',
          }}
        >
          {downloaded ? <Check size={15} aria-hidden /> : <Download size={15} aria-hidden />}
          <span>{downloaded ? 'Kartu QR Tersimpan (PNG)' : 'Unduh / Simpan QR'}</span>
        </button>
      </div>
    </div>
  )
}

/* --------------------- Kartu Jadwal Songket Palembang --------------------- */

function PalembangScheduleCard({
  item,
  label,
  palette,
  editMode,
}: {
  item: InvitationStudioConfig['schedules']['akad']
  label: string
  palette: ReturnType<typeof resolvePalembangPalette>
  editMode: boolean
}) {
  const safeMaps = sanitizeExternalHttpUrl(item.mapsUrl)
  return (
    <article
      className="relative overflow-hidden rounded-[18px] border p-5 shadow-soft"
      style={{
        backgroundColor: palette.parchmentCard,
        borderColor: `color-mix(in srgb, ${palette.borderGold} 65%, transparent)`,
      }}
    >
      {/* Garis ganda khas bingkai songket */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-1.5 rounded-[13px] border"
        style={{ borderColor: `color-mix(in srgb, ${palette.borderGold} 28%, transparent)` }}
      />

      <div className="relative z-10 text-center">
        <p
          className="text-[10px] font-bold uppercase tracking-[0.22em]"
          style={{ color: palette.lightAccentText }}
        >
          {label}
        </p>
        <h3
          className="inv-display mt-1 text-2xl font-medium"
          style={{ color: palette.maroonDeep }}
        >
          {item.title}
        </h3>

        <div className="my-3 flex items-center justify-center gap-2.5" aria-hidden>
          <span
            className="h-px w-10"
            style={{ backgroundColor: palette.borderGold, opacity: 0.55 }}
          />
          <span
            className="h-1.5 w-1.5 rotate-45"
            style={{ backgroundColor: palette.borderGold }}
          />
          <span
            className="h-px w-10"
            style={{ backgroundColor: palette.borderGold, opacity: 0.55 }}
          />
        </div>

        <div className="space-y-1.5 text-sm">
          {item.dateLabel && (
            <p
              className="flex items-center justify-center gap-1.5 font-semibold"
              style={{ color: palette.maroonDeep }}
            >
              <Calendar
                size={14}
                className="shrink-0"
                style={{ color: palette.lightAccentText }}
                aria-hidden
              />
              <span>{item.dateLabel}</span>
            </p>
          )}
          {item.timeLabel && (
            <p className="text-xs font-semibold" style={{ color: palette.mutedOnLight }}>
              {item.timeLabel}
            </p>
          )}
          {item.venueName && (
            <p
              className="flex items-center justify-center gap-1.5 pt-2 text-sm font-bold"
              style={{ color: palette.maroonDeep }}
            >
              <MapPin
                size={14}
                className="shrink-0"
                style={{ color: palette.lightAccentText }}
                aria-hidden
              />
              <span>{item.venueName}</span>
            </p>
          )}
          {item.address && (
            <p
              className="mx-auto max-w-[290px] text-xs leading-relaxed"
              style={{ color: palette.mutedOnLight }}
            >
              {item.address}
            </p>
          )}
        </div>

        {safeMaps && (
          <a
            href={editMode ? undefined : safeMaps}
            target="_blank"
            rel="noopener noreferrer"
            onClick={(e) => {
              if (editMode) e.preventDefault()
            }}
            className="inv-press mt-4 inline-flex min-h-[42px] w-full items-center justify-center gap-1.5 rounded-full border px-4 text-xs font-bold uppercase tracking-[0.14em]"
            style={{
              backgroundColor: palette.primaryCtaBg,
              borderColor: palette.borderGold,
              color: palette.ivoryInk,
            }}
          >
            <MapPin size={13} aria-hidden />
            <span>Buka Google Maps</span>
          </a>
        )}
      </div>
    </article>
  )
}

/* =========================== KOMPONEN UTAMA TEMPLATE =========================== */

export default function PalembangPapercutTemplate(props: InvitationTemplateProps) {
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
  const [reducedMotion, setReducedMotion] = useState(false)
  const [frozenCoverHeight, setFrozenCoverHeight] = useState<number | null>(null)
  const coverStageRef = useRef<HTMLDivElement>(null)

  const audio = useInvitationAudio(config.music.audioUrl, config.music.enabled, audioController)

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)')
    setReducedMotion(mq.matches)
    const onChange = (e: MediaQueryListEvent) => setReducedMotion(e.matches)
    mq.addEventListener?.('change', onChange)
    return () => mq.removeEventListener?.('change', onChange)
  }, [])

  const palette = useMemo(
    () => resolvePalembangPalette(config.style.accentColor || '#C9A25B'),
    [config.style.accentColor],
  )

  const parchmentTokens: TemplateVisualTokens = useMemo(
    () => ({
      isDark: false,
      canvasBg: palette.parchmentBg,
      surfaceBg: palette.parchmentCard,
      elevatedBg: palette.parchmentElevated,
      inkColor: palette.maroonDeep,
      mutedColor: palette.mutedOnLight,
      borderColor: `color-mix(in srgb, ${palette.borderGold} 58%, transparent)`,
      accentColor: palette.primaryCtaBg,
      accentTextOnSolid: palette.ivoryInk,
      accentSoftBg: `color-mix(in srgb, ${palette.borderGold} 18%, ${palette.parchmentCard})`,
      cardRadius: '16px',
    }),
    [palette],
  )

  const maroonTokens: TemplateVisualTokens = useMemo(
    () => ({
      isDark: true,
      canvasBg: palette.maroonSurface,
      surfaceBg: '#461518',
      elevatedBg: '#5C1E22',
      inkColor: palette.ivoryInk,
      mutedColor: palette.champagneMuted,
      borderColor: `color-mix(in srgb, ${palette.darkGold} 42%, transparent)`,
      accentColor: palette.darkGold,
      accentTextOnSolid: '#2E0F12',
      accentSoftBg: 'rgb(229 198 130 / 0.14)',
      cardRadius: '16px',
    }),
    [palette],
  )

  const fontClass = `inv-font-${config.style.fontPairing}`
  const customHeroPhoto = sanitizeAssetUrl(config.cover.heroPhotoUrl)
  const guestLabel = fullName(guest)
  const couplePair = splitCouplePair(config.cover.title)
  const visibleSections = useMemo(
    () => config.sections.filter((s) => s.visible),
    [config.sections],
  )
  const visibleIds = useMemo(() => visibleSections.map((s) => s.id), [visibleSections])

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

  const handleOpenStage = () => {
    if (editMode) return
    if (containedInStage) {
      const h = coverStageRef.current?.getBoundingClientRect().height
      if (h && h > 0) setFrozenCoverHeight(Math.round(h))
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

  /* -------------------- RENDER PER SEKSI EDITORIAL & ROYAL -------------------- */

  const renderSectionContent = (id: InvitationSectionId) => {
    switch (id) {
      /* ---------------- QUOTE: Warm Parchment Editorial Card ---------------- */
      case 'quote':
        return (
          <section className="px-5 py-10">
            <SpringReveal instant={editMode}>
              <div
                className="relative overflow-hidden rounded-[20px] border px-6 py-8 text-center shadow-soft"
                style={{
                  backgroundColor: palette.parchmentCard,
                  borderColor: parchmentTokens.borderColor,
                }}
              >
                <div
                  aria-hidden
                  className="pointer-events-none absolute inset-2 rounded-[14px] border"
                  style={{ borderColor: `color-mix(in srgb, ${palette.borderGold} 30%, transparent)` }}
                />
                <PalembangCrestDivider widthClass="w-[208px]" className="relative z-10" />
                <MaskedTextReveal instant={editMode} delay={0.08} className="relative z-10 mt-4">
                  <blockquote
                    className="inv-heading text-[19px] font-normal italic leading-[1.62]"
                    style={{ color: palette.maroonDeep }}
                  >
                    “{config.quote.text}”
                  </blockquote>
                </MaskedTextReveal>
                {config.quote.source && (
                  <p
                    className="relative z-10 mt-4 text-[10px] font-bold uppercase tracking-[0.22em]"
                    style={{ color: palette.lightAccentText }}
                  >
                    {config.quote.source}
                  </p>
                )}
              </div>
            </SpringReveal>
          </section>
        )

      /* ---------------- COUPLE: Arch-Framed Portraits + Corner Flora ---------------- */
      case 'couple': {
        const bridePhoto = sanitizeAssetUrl(config.couple.bride.photoUrl) || SHOWCASE.bride
        const groomPhoto = sanitizeAssetUrl(config.couple.groom.photoUrl) || SHOWCASE.groom
        const pair = [
          {
            key: 'bride',
            label: 'Mempelai Wanita',
            person: config.couple.bride,
            photo: bridePhoto,
            floraSrc: ASSETS.cornerFloraL,
            floraPos: '-bottom-2 -left-2',
          },
          {
            key: 'groom',
            label: 'Mempelai Pria',
            person: config.couple.groom,
            photo: groomPhoto,
            floraSrc: ASSETS.cornerFloraR,
            floraPos: '-bottom-2 -right-2',
          },
        ] as const

        return (
          <section className="px-5 py-10">
            <div className="mb-8 text-center">
              <p
                className="text-[10px] font-bold uppercase tracking-[0.24em]"
                style={{ color: palette.lightAccentText }}
              >
                Assalamu’alaikum Warahmatullahi Wabarakatuh
              </p>
              <h2
                className="inv-display mt-1.5 text-3xl font-medium"
                style={{ color: palette.maroonDeep }}
              >
                Kedua Mempelai
              </h2>
              <PalembangCrestDivider widthClass="w-[216px]" className="mt-2" />
              <p
                className="mx-auto mt-3 max-w-[310px] text-xs leading-relaxed"
                style={{ color: palette.mutedOnLight }}
              >
                {config.couple.introNote}
              </p>
            </div>

            <div className="space-y-8">
              {pair.map(({ key, label, person, photo, floraSrc, floraPos }, idx) => {
                const igUrl = person.instagram
                  ? sanitizeExternalHttpUrl(
                      person.instagram.startsWith('http')
                        ? person.instagram
                        : `https://instagram.com/${formatIg(person.instagram)}`,
                    )
                  : null

                return (
                  <div key={key}>
                    <SpringReveal instant={editMode} delay={idx * 0.08}>
                      <article
                        className="relative overflow-hidden rounded-[22px] border px-5 pb-7 pt-6 text-center shadow-soft"
                        style={{
                          backgroundColor: palette.parchmentCard,
                          borderColor: parchmentTokens.borderColor,
                        }}
                      >
                        <img
                          src={floraSrc}
                          alt=""
                          aria-hidden
                          loading="lazy"
                          className={`pointer-events-none absolute w-[88px] object-contain opacity-65 ${floraPos}`}
                        />

                        {/* Bingkai Lengkung Emas Ganda untuk Potret Mempelai */}
                        <div className="relative mx-auto w-[212px]">
                          <div
                            className="rounded-t-[999px] rounded-b-[16px] border-[1.5px] p-1.5"
                            style={{ borderColor: palette.borderGold }}
                          >
                            <div
                              className="overflow-hidden rounded-t-[999px] rounded-b-[12px] border"
                              style={{ borderColor: `color-mix(in srgb, ${palette.borderGold} 45%, transparent)` }}
                            >
                              <div className="aspect-[3/4] w-full overflow-hidden bg-[#E7DCC7]">
                                <img
                                  src={photo}
                                  alt={person.fullName || person.shortName}
                                  loading="lazy"
                                  className="h-full w-full object-cover object-top"
                                />
                              </div>
                            </div>
                          </div>
                        </div>

                        <p
                          className="relative z-10 mt-5 text-[10px] font-bold uppercase tracking-[0.22em]"
                          style={{ color: palette.lightAccentText }}
                        >
                          {label}
                        </p>
                        <h3
                          className="inv-display relative z-10 mt-1 text-3xl font-medium leading-tight"
                          style={{ color: palette.maroonDeep }}
                        >
                          {person.fullName || person.shortName}
                        </h3>
                        {person.parentNote && (
                          <p
                            className="relative z-10 mx-auto mt-2 max-w-[260px] text-xs leading-relaxed"
                            style={{ color: palette.mutedOnLight }}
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
                            className="inv-press relative z-10 mt-3 inline-flex items-center gap-1 rounded-full border px-3 py-1 text-[11px] font-bold"
                            style={{
                              backgroundColor: parchmentTokens.accentSoftBg,
                              borderColor: parchmentTokens.borderColor,
                              color: palette.maroonDeep,
                            }}
                          >
                            <AtSign size={11} aria-hidden />
                            <span>{formatIg(person.instagram)}</span>
                          </a>
                        )}
                      </article>
                    </SpringReveal>

                    {idx === 0 && (
                      <div className="my-5 flex items-center justify-center gap-4" aria-hidden>
                        <span
                          className="h-px w-12"
                          style={{ backgroundColor: palette.borderGold, opacity: 0.6 }}
                        />
                        <span
                          className="inv-script text-4xl"
                          style={{ color: palette.maroonDeep }}
                        >
                          &amp;
                        </span>
                        <span
                          className="h-px w-12"
                          style={{ backgroundColor: palette.borderGold, opacity: 0.6 }}
                        />
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          </section>
        )
      }

      /* ---------------- COUNTDOWN: Deep Maroon Songket Royal Band ---------------- */
      case 'countdown':
        return (
          <section
            className="relative my-3 overflow-hidden border-y"
            style={{
              backgroundColor: palette.maroonSurface,
              borderColor: palette.borderGold,
            }}
          >
            <img
              src={ASSETS.bgMaroonSongket}
              alt=""
              aria-hidden
              loading="lazy"
              className="pointer-events-none absolute inset-0 h-full w-full object-cover"
            />
            <div
              aria-hidden
              className="pointer-events-none absolute inset-0"
              style={{
                background:
                  'radial-gradient(ellipse 90% 75% at 50% 50%, rgb(84 27 30 / 0.25) 0%, rgb(42 12 14 / 0.65) 100%)',
              }}
            />
            <div
              aria-hidden
              className="pointer-events-none absolute inset-3 rounded-2xl border"
              style={{ borderColor: 'rgb(229 198 130 / 0.3)' }}
            />

            <div className="relative z-10 px-6 py-12 text-center">
              <PalembangCrestDivider widthClass="w-[196px]" className="mb-3" />
              <p
                className="text-[10px] font-bold uppercase tracking-[0.26em]"
                style={{ color: palette.darkGold }}
              >
                Menghitung Hari
              </p>
              <h2
                className="inv-display mb-6 mt-1 text-3xl font-normal"
                style={{ color: palette.ivoryInk }}
              >
                {config.countdown.heading}
              </h2>
              <div
                className="rounded-2xl border px-3 py-5"
                style={{
                  backgroundColor: 'rgb(44 12 15 / 0.56)',
                  borderColor: 'rgb(229 198 130 / 0.34)',
                }}
              >
                <CountdownBlock
                  config={config}
                  tokens={maroonTokens}
                  editMode={editMode}
                  variant="royal-obsidian"
                />
              </div>
            </div>
          </section>
        )

      /* ---------------- SCHEDULES: Warm Parchment Songket Cards ---------------- */
      case 'schedules': {
        const hasAny = config.schedules.akad.enabled || config.schedules.resepsi.enabled
        if (!hasAny && !editMode) return null
        return (
          <section className="px-5 py-11">
            <div className="mb-7 text-center">
              <p
                className="text-[10px] font-bold uppercase tracking-[0.24em]"
                style={{ color: palette.lightAccentText }}
              >
                Jadwal &amp; Lokasi
              </p>
              <h2
                className="inv-display mt-1 text-3xl font-medium"
                style={{ color: palette.maroonDeep }}
              >
                Rangkaian Acara
              </h2>
              <PalembangCrestDivider widthClass="w-[216px]" className="mt-2" />
            </div>

            <div className="space-y-4">
              {config.schedules.akad.enabled && (
                <SpringReveal instant={editMode}>
                  <PalembangScheduleCard
                    item={config.schedules.akad}
                    label="Rangkaian Pertama"
                    palette={palette}
                    editMode={editMode}
                  />
                </SpringReveal>
              )}
              {config.schedules.resepsi.enabled && (
                <SpringReveal instant={editMode} delay={0.08}>
                  <PalembangScheduleCard
                    item={config.schedules.resepsi}
                    label="Rangkaian Utama"
                    palette={palette}
                    editMode={editMode}
                  />
                </SpringReveal>
              )}
            </div>

            {config.schedules.dressCode && (
              <div
                className="mt-4 rounded-2xl border px-4 py-3.5 text-center"
                style={{
                  backgroundColor: palette.parchmentCard,
                  borderColor: parchmentTokens.borderColor,
                }}
              >
                <p
                  className="text-[10px] font-bold uppercase tracking-[0.2em]"
                  style={{ color: palette.lightAccentText }}
                >
                  Busana / Dress Code
                </p>
                <p className="mt-1 text-xs font-semibold" style={{ color: palette.maroonDeep }}>
                  {config.schedules.dressCode}
                </p>
              </div>
            )}
          </section>
        )
      }

      /* ---------------- VIDEO: Deep Maroon Songket Cinema Stage ---------------- */
      case 'video':
        return (
          <section
            className="relative my-3 overflow-hidden border-y px-5 py-11"
            style={{
              backgroundColor: palette.maroonSurface,
              borderColor: palette.borderGold,
            }}
          >
            <img
              src={ASSETS.bgMaroonSongket}
              alt=""
              aria-hidden
              loading="lazy"
              className="pointer-events-none absolute inset-0 h-full w-full object-cover"
            />
            <div
              aria-hidden
              className="pointer-events-none absolute inset-0"
              style={{
                background:
                  'linear-gradient(180deg, rgb(44 12 15 / 0.52) 0%, rgb(68 20 24 / 0.3) 50%, rgb(44 12 15 / 0.58) 100%)',
              }}
            />

            <div className="relative z-10">
              <div className="mb-5 text-center">
                <p
                  className="text-[10px] font-bold uppercase tracking-[0.26em]"
                  style={{ color: palette.darkGold }}
                >
                  Film Pernikahan
                </p>
                <h2
                  className="inv-display mt-1 text-3xl font-normal"
                  style={{ color: palette.ivoryInk }}
                >
                  {config.video.heading}
                </h2>
                {config.video.caption && (
                  <p
                    className="mx-auto mt-1.5 max-w-[300px] text-xs leading-relaxed"
                    style={{ color: palette.champagneMuted }}
                  >
                    {config.video.caption}
                  </p>
                )}
              </div>

              <div
                className="rounded-2xl border p-2 shadow-soft"
                style={{
                  borderColor: 'rgb(229 198 130 / 0.48)',
                  backgroundColor: 'rgb(34 10 12 / 0.72)',
                }}
              >
                <VideoBlock
                  config={config}
                  videoMode={videoMode}
                  tokens={maroonTokens}
                  editMode={editMode}
                  fallbackPoster={SHOWCASE.gallery[1]?.url}
                />
              </div>
            </div>
          </section>
        )

      /* ---------------- STORY: Warm Parchment Chapters ---------------- */
      case 'story':
        if (config.story.items.length === 0 && !editMode) return null
        return (
          <section className="px-5 py-11">
            <div className="mb-7 text-center">
              <p
                className="text-[10px] font-bold uppercase tracking-[0.24em]"
                style={{ color: palette.lightAccentText }}
              >
                Perjalanan Cinta
              </p>
              <h2
                className="inv-display mt-1 text-3xl font-medium"
                style={{ color: palette.maroonDeep }}
              >
                {config.story.heading}
              </h2>
              <PalembangCrestDivider widthClass="w-[210px]" className="mt-2" />
            </div>

            <div className="space-y-5">
              {config.story.items.map((item, idx) => {
                const photo =
                  sanitizeAssetUrl(item.photoUrl) ||
                  SHOWCASE.storyPhotos[idx % SHOWCASE.storyPhotos.length]
                return (
                  <SpringReveal key={item.id} instant={editMode} delay={idx * 0.05}>
                    <article
                      className="overflow-hidden rounded-[18px] border shadow-soft"
                      style={{
                        backgroundColor: palette.parchmentCard,
                        borderColor: parchmentTokens.borderColor,
                      }}
                    >
                      <div className="relative aspect-[16/10] w-full overflow-hidden">
                        <img
                          src={photo}
                          alt={item.title || 'Momen kisah'}
                          loading="lazy"
                          className="h-full w-full object-cover object-[50%_30%]"
                        />
                        {item.year && (
                          <span
                            className="absolute left-3 top-3 rounded-full border px-3 py-0.5 font-mono text-[10px] font-bold tracking-[0.16em] shadow-soft"
                            style={{
                              backgroundColor: palette.maroonSurface,
                              borderColor: palette.darkGold,
                              color: palette.darkGold,
                            }}
                          >
                            {item.year}
                          </span>
                        )}
                      </div>
                      <div className="p-5">
                        <h3
                          className="inv-display text-xl font-medium"
                          style={{ color: palette.maroonDeep }}
                        >
                          {item.title}
                        </h3>
                        {item.narrative && (
                          <p
                            className="mt-1.5 text-xs leading-relaxed"
                            style={{ color: palette.mutedOnLight }}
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

      /* ---------------- GALLERY: Warm Parchment Curated Grid ---------------- */
      case 'gallery':
        return (
          <section className="px-5 py-11">
            <div className="mb-6 text-center">
              <p
                className="text-[10px] font-bold uppercase tracking-[0.24em]"
                style={{ color: palette.lightAccentText }}
              >
                Momen Abadi
              </p>
              <h2
                className="inv-display mt-1 text-3xl font-medium"
                style={{ color: palette.maroonDeep }}
              >
                {config.gallery.heading}
              </h2>
              <PalembangCrestDivider widthClass="w-[210px]" className="mt-2" />
              {config.gallery.subtitle && (
                <p className="mt-2 text-xs" style={{ color: palette.mutedOnLight }}>
                  {config.gallery.subtitle}
                </p>
              )}
            </div>
            <InvitationGalleryGrid
              photos={galleryPhotos}
              tokens={parchmentTokens}
              editMode={editMode}
              variant="editorial"
            />
          </section>
        )

      /* ---------------- VIP PALEMBANG QR PASS (NERO NATIVE) ---------------- */
      case 'qr':
        return (
          <section className="px-5 py-10">
            <SpringReveal instant={editMode}>
              <PalembangQrPassCard
                config={config}
                guest={guest}
                eventName={eventName}
                palette={palette}
                editMode={editMode}
              />
            </SpringReveal>
          </section>
        )

      /* ---------------- ALBUM ACARA LIVE ---------------- */
      case 'album':
        return (
          <section className="px-5 py-4">
            <AlbumAcaraBlock
              config={config}
              albumHref={albumHref}
              tokens={parchmentTokens}
              editMode={editMode}
              bgPhotoUrl={SHOWCASE.gallery[1]?.url}
            />
          </section>
        )

      /* ---------------- AMPLOP DIGITAL (BANK COPY + QRIS) ---------------- */
      case 'gift':
        return (
          <section className="px-5 py-10">
            <div className="mb-4 text-center">
              <p
                className="text-[10px] font-bold uppercase tracking-[0.24em]"
                style={{ color: palette.lightAccentText }}
              >
                Amplop Digital
              </p>
              <h2
                className="inv-display mt-1 text-3xl font-medium"
                style={{ color: palette.maroonDeep }}
              >
                {config.gift.heading}
              </h2>
              <PalembangCrestDivider widthClass="w-[200px]" className="mt-2" />
            </div>
            <GiftBlock config={config} tokens={parchmentTokens} editMode={editMode} collapsible />
          </section>
        )

      /* ---------------- MODERATED UCAPAN & DOA ---------------- */
      case 'wishes':
        return (
          <section className="px-5 py-10">
            <WishesBlock
              config={config}
              guest={guest}
              wishes={wishes}
              wishesLoading={wishesLoading}
              onSubmitWish={onSubmitWish}
              tokens={parchmentTokens}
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
          backgroundColor: containedInStage ? palette.parchmentBg : '#2B1012',
          color: palette.bodyInkOnLight,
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
          style={{
            backgroundColor: palette.parchmentBg,
            backgroundImage: `url('${ASSETS.bgParchment}')`,
            backgroundSize: '100% auto',
            backgroundRepeat: 'repeat-y',
            backgroundPosition: 'top center',
            borderColor: `color-mix(in srgb, ${palette.borderGold} 48%, transparent)`,
          }}
        >
          {/* ==================== A. PANGGUNG SAMPUL 2.5D PALEMBANG ==================== */}
          <AnimatePresence>
            {!isOpened && (
              <motion.div
                ref={coverStageRef}
                key="palembang-cover-stage"
                initial={{ opacity: 1 }}
                exit={{ opacity: 1 }}
                transition={{ duration: 0.92 }}
                style={
                  containedInStage && frozenCoverHeight
                    ? { height: `${frozenCoverHeight}px` }
                    : undefined
                }
                className={`${
                  containedInStage
                    ? 'absolute inset-x-0 top-0 h-full w-full'
                    : 'fixed inset-0 mx-auto h-[100svh] w-full max-w-[460px]'
                } z-50 overflow-hidden`}
              >
                {/* Lapisan 1: Kertas Parchment Songket Full-Bleed (pudar halus membuka panggung Marun Songket di belakangnya) */}
                <motion.img
                  src={ASSETS.bgParchment}
                  alt=""
                  aria-hidden
                  initial={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: 0.58, delay: 0.14, ease: LUXURY_EASE }}
                  className="pointer-events-none absolute inset-0 z-0 h-full w-full object-cover"
                />

                {/* Lapisan 2: Awan Larat Mengalir Perlahan di Langit Atas-Tengah */}
                <motion.div
                  aria-hidden
                  exit={{ opacity: 0 }}
                  transition={{ duration: 0.45 }}
                  className="pointer-events-none absolute inset-x-0 top-[18%] z-[5] overflow-hidden"
                >
                  <img
                    src={ASSETS.cloudsAwan}
                    alt=""
                    className={`-ml-[12%] w-[124%] max-w-none object-contain opacity-55 ${
                      reducedMotion ? '' : 'inv-palembang-cloud-drift'
                    }`}
                  />
                </motion.div>

                {/* Lapisan 3: Midground Jembatan Ampera di Balik Lembah Tengah Rumah Limas */}
                <motion.img
                  src={ASSETS.midgroundAmpera}
                  alt=""
                  aria-hidden
                  exit={{ y: '24%', opacity: 0 }}
                  transition={{ duration: 0.72, ease: [0.32, 0.72, 0, 1] }}
                  className={`pointer-events-none absolute -left-[3%] z-[8] w-[106%] max-w-none object-contain opacity-45 ${
                    previewInStudio ? 'bottom-[46px]' : 'bottom-[56px]'
                  }`}
                />

                {/* Lapisan 4: Rumah Limas Palembang (Menempel Tepi Bawah, Lembah Tengah Membingkai CTA) */}
                <motion.img
                  src={ASSETS.bottomLimas}
                  alt=""
                  aria-hidden
                  exit={{ y: '48%', opacity: 0 }}
                  transition={{ duration: 0.84, ease: [0.32, 0.72, 0, 1] }}
                  className="pointer-events-none absolute -left-[2%] bottom-0 z-[12] w-[104%] max-w-none object-contain"
                />

                {/* Lapisan 5: Bingkai Samping Ukiran Kiri & Kanan (Terbelah Keluar saat Dibuka) */}
                <motion.div
                  aria-hidden
                  initial={{ x: '0%' }}
                  exit={{ x: '-105%' }}
                  transition={{ duration: 0.88, ease: [0.32, 0.72, 0, 1] }}
                  className="pointer-events-none absolute inset-y-0 left-0 z-[15]"
                  style={{
                    width: 'clamp(64px, 19%, 86px)',
                    backgroundImage: `url('${ASSETS.sideLeft}')`,
                    backgroundSize: '100% auto',
                    backgroundRepeat: 'repeat-y',
                    backgroundPosition: 'left top',
                  }}
                />
                <motion.div
                  aria-hidden
                  initial={{ x: '0%' }}
                  exit={{ x: '105%' }}
                  transition={{ duration: 0.88, ease: [0.32, 0.72, 0, 1] }}
                  className="pointer-events-none absolute inset-y-0 right-0 z-[15]"
                  style={{
                    width: 'clamp(64px, 19%, 86px)',
                    backgroundImage: `url('${ASSETS.sideRight}')`,
                    backgroundSize: '100% auto',
                    backgroundRepeat: 'repeat-y',
                    backgroundPosition: 'right top',
                  }}
                />

                {/* Lapisan 6: Untai Melati Gantung Kiri & Kanan (Dibelah dari 14-hanging-tassels.webp) */}
                <motion.div
                  aria-hidden
                  exit={{ y: '-34%', opacity: 0 }}
                  transition={{ duration: 0.72, ease: [0.32, 0.72, 0, 1] }}
                  className={`pointer-events-none absolute inset-x-0 z-[18] flex justify-between px-2.5 ${
                    previewInStudio ? 'top-[24px]' : 'top-[32px]'
                  }`}
                >
                  <SplitHangingTassel
                    side="left"
                    compact={previewInStudio}
                    reducedMotion={reducedMotion}
                  />
                  <SplitHangingTassel
                    side="right"
                    compact={previewInStudio}
                    reducedMotion={reducedMotion}
                  />
                </motion.div>

                {/* Lapisan 7: Mahkota Lengkung Aesan Gede di Puncak */}
                <motion.img
                  src={ASSETS.topArch}
                  alt=""
                  aria-hidden
                  exit={{ y: '-36%', opacity: 0 }}
                  transition={{ duration: 0.8, ease: [0.32, 0.72, 0, 1] }}
                  className="pointer-events-none absolute -left-[5%] -top-1.5 z-[22] w-[110%] max-w-none object-contain"
                />

                {/* Lapisan 8: Rangkaian Melati Sudut Bawah (Bernapas Lembut) */}
                <motion.img
                  src={ASSETS.cornerFloraL}
                  alt=""
                  aria-hidden
                  exit={{ y: '42%', opacity: 0 }}
                  transition={{ duration: 0.78, ease: [0.32, 0.72, 0, 1] }}
                  className={`pointer-events-none absolute -bottom-2 -left-2 z-[24] w-[33%] max-w-[144px] object-contain ${
                    reducedMotion ? '' : 'inv-palembang-flora-l'
                  }`}
                />
                <motion.img
                  src={ASSETS.cornerFloraR}
                  alt=""
                  aria-hidden
                  exit={{ y: '42%', opacity: 0 }}
                  transition={{ duration: 0.78, ease: [0.32, 0.72, 0, 1] }}
                  className={`pointer-events-none absolute -bottom-2 -right-2 z-[24] w-[33%] max-w-[144px] object-contain ${
                    reducedMotion ? '' : 'inv-palembang-flora-r'
                  }`}
                />

                {/* Lapisan 9: Partikel Kelopak Melati & Songket (Sprite 3×2) */}
                <div className="pointer-events-none absolute inset-0 z-[26]">
                  <FloatingPetalSprites particles={COVER_PETALS} reducedMotion={reducedMotion} />
                </div>

                {/* Lapisan 10: Zona Aman Tengah — Tangan Pengantin, Nama Mempelai, Tamu & CTA */}
                <motion.div
                  exit={{ opacity: 0, scale: 0.96 }}
                  transition={{ duration: 0.36, ease: LUXURY_EASE }}
                  className={`relative z-30 flex h-full flex-col items-center justify-between px-[46px] text-center ${
                    previewInStudio
                      ? 'pb-[94px] pt-[74px]'
                      : 'pb-[max(6.75rem,calc(env(safe-area-inset-bottom)+5.8rem))] pt-[max(5.5rem,calc(env(safe-area-inset-top)+4.5rem))]'
                  }`}
                >
                  {/* Fokus Atas-Tengah: Tangan Pengantin Palembang & Tajuk */}
                  <div className="flex w-full flex-col items-center">
                    <img
                      src={ASSETS.heroHands}
                      alt="Ilustrasi tangan pengantin adat Palembang"
                      className={`pointer-events-none select-none object-contain ${
                        previewInStudio ? 'w-[186px]' : 'w-[228px] max-w-[78%]'
                      } ${reducedMotion ? '' : 'inv-palembang-float'}`}
                    />

                    <div className="mt-1.5 flex flex-col items-center gap-1.5">
                      <p
                        className="text-[10px] font-bold uppercase tracking-[0.26em]"
                        style={{ color: palette.lightAccentText }}
                      >
                        {config.cover.eyebrow}
                      </p>
                      <CoverMusicBadge
                        title={config.music.title}
                        hasAudio={audio.hasAudio}
                        playing={audio.playing}
                        onToggle={audio.toggle}
                        tokens={parchmentTokens}
                      />
                    </div>

                    {couplePair ? (
                      <h1
                        className={`inv-display mt-2 font-medium leading-[1.02] ${
                          previewInStudio ? 'text-[2.15rem]' : 'text-[2.65rem]'
                        }`}
                        style={{ color: palette.maroonDeep }}
                      >
                        {couplePair[0]}{' '}
                        <span
                          className="italic font-normal"
                          style={{ color: palette.lightAccentText }}
                        >
                          &amp;
                        </span>{' '}
                        {couplePair[1]}
                      </h1>
                    ) : (
                      <h1
                        className={`inv-display mt-2 font-medium leading-tight ${
                          previewInStudio ? 'text-[2rem]' : 'text-[2.45rem]'
                        }`}
                        style={{ color: palette.maroonDeep }}
                      >
                        {config.cover.title}
                      </h1>
                    )}

                    <div className="mt-2 flex items-center justify-center gap-2.5">
                      <span
                        aria-hidden
                        className="h-px w-7"
                        style={{ backgroundColor: palette.borderGold }}
                      />
                      <p
                        className="text-[10.5px] font-bold uppercase tracking-[0.22em]"
                        style={{ color: palette.bodyInkOnLight }}
                      >
                        {config.cover.dateLabel}
                      </p>
                      <span
                        aria-hidden
                        className="h-px w-7"
                        style={{ backgroundColor: palette.borderGold }}
                      />
                    </div>
                  </div>

                  {/* Plakat Tamu + Tombol Buka Undangan tepat di lembah panggung Rumah Limas */}
                  <div className="flex w-full flex-col items-center gap-3">
                    <div
                      className="w-full max-w-[258px] rounded-2xl border px-4 py-2.5 shadow-soft"
                      style={{
                        backgroundColor: 'rgb(250 245 233 / 0.94)',
                        borderColor: `color-mix(in srgb, ${palette.borderGold} 75%, transparent)`,
                      }}
                    >
                      <p
                        className="text-[9px] font-bold uppercase tracking-[0.22em]"
                        style={{ color: palette.lightAccentText }}
                      >
                        Kepada Yth.
                      </p>
                      <p
                        className="mt-0.5 text-sm font-bold leading-snug [overflow-wrap:anywhere]"
                        style={{ color: palette.maroonDeep }}
                      >
                        {guestLabel}
                      </p>
                    </div>

                    <button
                      type="button"
                      onClick={handleOpenStage}
                      className="inv-press inline-flex min-h-[46px] min-w-[214px] items-center justify-center gap-2 rounded-full border-[1.5px] px-7 text-xs font-bold uppercase tracking-[0.16em] shadow-soft"
                      style={{
                        backgroundColor: palette.primaryCtaBg,
                        borderColor: palette.darkGold,
                        color: palette.ivoryInk,
                      }}
                    >
                      <Sparkles size={14} style={{ color: palette.darkGold }} aria-hidden />
                      <span>{config.cover.openButtonLabel}</span>
                    </button>
                  </div>
                </motion.div>
              </motion.div>
            )}
          </AnimatePresence>

          {/* ==================== B. ISI UNDANGAN BERGULIR (TERBUKA) ==================== */}
          {isOpened && (
            <div className="relative z-10 pb-28">
              {/* 1. Panggung Pembuka Marun Songket (Dramatic Reveal) */}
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
                className={`relative flex w-full flex-col justify-between overflow-hidden ${
                  previewInStudio ? 'min-h-[540px]' : 'min-h-[600px]'
                } ${editMode ? 'inv-edit-section cursor-pointer' : ''}`}
                style={{ backgroundColor: palette.maroonSurface }}
              >
                <img
                  src={ASSETS.bgMaroonSongket}
                  alt=""
                  aria-hidden
                  className="pointer-events-none absolute inset-0 h-full w-full object-cover"
                />
                <div
                  aria-hidden
                  className="pointer-events-none absolute inset-0"
                  style={{
                    background:
                      'radial-gradient(ellipse 92% 70% at 50% 48%, rgb(84 27 30 / 0.18) 0%, rgb(40 10 13 / 0.64) 100%)',
                  }}
                />

                {/* Mahkota Atas + Untai Melati Kiri/Kanan */}
                <div
                  aria-hidden
                  className={`pointer-events-none absolute inset-x-0 z-10 flex justify-between px-2 ${
                    previewInStudio ? 'top-[22px]' : 'top-[28px]'
                  }`}
                >
                  <SplitHangingTassel
                    side="left"
                    compact
                    reducedMotion={reducedMotion}
                  />
                  <SplitHangingTassel
                    side="right"
                    compact
                    reducedMotion={reducedMotion}
                  />
                </div>
                <img
                  src={ASSETS.topArch}
                  alt=""
                  aria-hidden
                  className="pointer-events-none absolute -left-[5%] -top-1.5 z-20 w-[110%] max-w-none object-contain"
                />

                <div className="pointer-events-none absolute inset-0 z-10">
                  <FloatingPetalSprites
                    particles={COVER_PETALS.slice(0, 4)}
                    reducedMotion={reducedMotion}
                  />
                </div>

                {/* Konten Hero di Zona Aman Tengah */}
                <div
                  className={`relative z-30 flex flex-1 flex-col items-center justify-center px-8 pb-10 text-center ${
                    previewInStudio ? 'pt-[118px]' : 'pt-[132px]'
                  }`}
                >
                  {customHeroPhoto ? (
                    <div className="relative mb-4 w-[188px]">
                      <div
                        className="rounded-t-[999px] rounded-b-[16px] border-[1.5px] p-1.5"
                        style={{ borderColor: palette.darkGold }}
                      >
                        <div className="aspect-[4/5] w-full overflow-hidden rounded-t-[999px] rounded-b-[12px] bg-[#3B1215]">
                          <img
                            src={customHeroPhoto}
                            alt={config.cover.title}
                            className="h-full w-full object-cover object-top"
                          />
                        </div>
                      </div>
                    </div>
                  ) : (
                    <img
                      src={ASSETS.heroHands}
                      alt="Ilustrasi tangan pengantin adat Palembang"
                      className={`pointer-events-none mb-2 w-[228px] max-w-[80%] select-none object-contain ${
                        reducedMotion ? '' : 'inv-palembang-float'
                      }`}
                    />
                  )}

                  <p
                    className="text-[10px] font-bold uppercase tracking-[0.28em]"
                    style={{ color: palette.darkGold }}
                  >
                    {config.cover.eyebrow}
                  </p>

                  {couplePair ? (
                    <h1
                      className="inv-display mt-2 text-[2.75rem] font-normal leading-[0.98]"
                      style={{ color: palette.ivoryInk }}
                    >
                      {couplePair[0]}{' '}
                      <span className="italic font-light" style={{ color: palette.darkGold }}>
                        &amp;
                      </span>{' '}
                      {couplePair[1]}
                    </h1>
                  ) : (
                    <h1
                      className="inv-display mt-2 text-4xl font-normal leading-tight"
                      style={{ color: palette.ivoryInk }}
                    >
                      {config.cover.title}
                    </h1>
                  )}

                  <PalembangCrestDivider widthClass="w-[210px]" className="my-3" />

                  <p
                    className="text-[11px] font-bold uppercase tracking-[0.24em]"
                    style={{ color: palette.darkGold }}
                  >
                    {config.cover.dateLabel}
                  </p>
                  <p
                    className="mx-auto mt-3 max-w-[292px] text-xs leading-relaxed"
                    style={{ color: palette.champagneMuted }}
                  >
                    {config.cover.subtitle}
                  </p>

                  <span
                    aria-hidden
                    className="mt-6 inline-flex items-center gap-1.5 text-[9.5px] font-bold uppercase tracking-[0.24em]"
                    style={{ color: 'rgb(250 243 230 / 0.72)' }}
                  >
                    Gulir ke bawah <ArrowDown size={11} />
                  </span>
                </div>
              </div>

              {/* 2. Pita Transisi Paralaks 2.5D Sungai Musi, Jembatan Ampera & Rumah Limas */}
              <MusiLimasParallaxBand
                scrollContainerRef={scrollContainerRef}
                reducedMotion={reducedMotion}
                editMode={editMode}
                dateLabel={config.cover.dateLabel}
                borderGold={palette.borderGold}
                maroonDeep={palette.maroonDeep}
              />

              {/* 3. Rangkaian Seksi Terkonfigurasi */}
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

              {/* 4. Penutup Kerajaan Palembang (Marun Songket + Siluet Rumah Limas) */}
              <footer
                className="relative mt-6 overflow-hidden border-t px-6 pb-24 pt-12 text-center"
                style={{
                  backgroundColor: palette.maroonSurface,
                  borderColor: palette.borderGold,
                }}
              >
                <img
                  src={ASSETS.bgMaroonSongket}
                  alt=""
                  aria-hidden
                  loading="lazy"
                  className="pointer-events-none absolute inset-0 h-full w-full object-cover"
                />
                <div
                  aria-hidden
                  className="pointer-events-none absolute inset-0"
                  style={{
                    background:
                      'linear-gradient(180deg, rgb(44 12 15 / 0.45) 0%, rgb(68 20 24 / 0.25) 55%, rgb(38 10 12 / 0.78) 100%)',
                  }}
                />

                <div className="relative z-10">
                  <PalembangCrestDivider widthClass="w-[196px]" className="mb-3" />
                  <span className="inv-script text-4xl" style={{ color: palette.darkGold }}>
                    Terima Kasih
                  </span>
                  <p
                    className="inv-display mt-1 text-3xl font-normal"
                    style={{ color: palette.ivoryInk }}
                  >
                    {config.cover.title}
                  </p>
                  <p
                    className="mx-auto mt-2 max-w-[290px] text-xs leading-relaxed"
                    style={{ color: palette.champagneMuted }}
                  >
                    Merupakan kebahagiaan dan kehormatan bagi kami atas kehadiran serta doa restu
                    Bapak/Ibu/Saudara/i.
                  </p>
                  <p
                    className="mt-6 text-[9.5px] font-bold uppercase tracking-[0.28em]"
                    style={{ color: palette.darkGold, opacity: 0.72 }}
                  >
                    NERO · PALEMBANG ROYAL PAPERCUT
                  </p>
                </div>

                {/* Siluet Rumah Limas lembut di tepi dasar penutup */}
                <img
                  src={ASSETS.bottomLimas}
                  alt=""
                  aria-hidden
                  loading="lazy"
                  className="pointer-events-none absolute -left-[2%] bottom-0 z-0 w-[104%] max-w-none object-contain opacity-35"
                />
              </footer>
            </div>
          )}

          {!isDesktopStage && (
            <FloatingInvitationChrome
              opened={isOpened}
              visibleSectionIds={visibleIds}
              tokens={parchmentTokens}
              hasAudio={audio.hasAudio}
              audioPlaying={audio.playing}
              musicTitle={config.music.title}
              onToggleAudio={audio.toggle}
              previewInStudio={previewInStudio}
              scrollContainerRef={scrollContainerRef}
            />
          )}
        </div>
      </div>
    </MotionConfig>
  )
}
