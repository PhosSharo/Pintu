/**
 * Token Gerak Seremonial Khusus Undangan Digital Publik NERO (`/i/:token`)
 * (`Ivory Editorial`, `Keraton Royal`, dan `Palembang Royal Papercut`).
 *
 * Terpisah sepenuhnya dari token cepat dasbor operasional staf:
 * - Kurva eksponensial mewah `cubic-bezier(0.19, 1, 0.22, 1)` tanpa pantulan.
 * - Tiga jenjang tempo seremonial: Ornamen/Papercut (`1400–1700ms`), Tipografi Utama (`1150–1350ms`),
 *   dan Detail Pendukung (`950–1100ms`).
 * - Seluruh kemunculan dijalankan murni di compositor GPU (`translate3d`, `scale`, `rotate`, `opacity`)
 *   melalui satu `IntersectionObserver` ringan (`rootMargin: "0px 0px -10% 0px"`, `threshold: 0.12`).
 */

/** Kurva deselerasi eksponensial seremonial mewah (tanpa pantulan, tanpa hentakan cepat). */
export const CEREMONIAL_EASE = [0.19, 1, 0.22, 1] as const

/** Representasi string CSS kurva seremonial untuk transisi GPU murni. */
export const CEREMONIAL_EASE_CSS = 'cubic-bezier(0.19, 1, 0.22, 1)'

export type CeremonialTier = 'ornament' | 'heading' | 'detail'

/** Tiga jenjang tempo seremonial (ms + pergeseran GPU awal). */
export const CEREMONIAL_TIERS: Record<
  CeremonialTier,
  { durationMs: number; offsetY: number; scale: number }
> = {
  /** Ornamen / bingkai / lapisan papercut: 1400–1700ms, mekar perlahan dari scale 1.03 & +18px. */
  ornament: {
    durationMs: 1500,
    offsetY: 18,
    scale: 1.03,
  },
  /** Nama mempelai & judul seksi utama: 1150–1350ms, melayang halus 16px. */
  heading: {
    durationMs: 1250,
    offsetY: 16,
    scale: 1,
  },
  /** Tanggal, venue, tombol, kartu pendukung: 950–1100ms, melayang 12px. */
  detail: {
    durationMs: 1020,
    offsetY: 12,
    scale: 1,
  },
} as const

/** Koreografi ketukan pembukaan Sampul / Hero (ms), berjeda 180–240ms per ketukan. */
export const COVER_SEQUENCE_MS = {
  media: { delayMs: 0, durationMs: 1500 },
  ornament: { delayMs: 220, durationMs: 1400 },
  eyebrow: { delayMs: 420, durationMs: 1050 },
  title: { delayMs: 620, durationMs: 1300 },
  guestCard: { delayMs: 860, durationMs: 1050 },
  cta: { delayMs: 1080, durationMs: 1000 },
} as const

/** Stagger kedalaman 3 lapis Papercut Palembang (terpisah tepat 180ms tiap kedalaman). */
export const PALEMBANG_LAYER_DEPTH_MS = {
  /** Lapisan terluar: Mahkota Aesan Gede & siluet Rumah Limas. */
  outerArch: { delayMs: 180, durationMs: 1550 },
  /** Lapisan tengah: Ukiran tepi kiri/kanan & Awan Larat. */
  middleMotif: { delayMs: 360, durationMs: 1500 },
  /** Lapisan bingkai dalam: Untai melati & flora sudut bawah. */
  innerFrame: { delayMs: 540, durationMs: 1450 },
} as const

/** Ketukan modular di dalam setiap seksi konten (Mempelai, Acara, Galeri, Amplop, Ucapan). */
export const SECTION_BEAT_MS = {
  ornament: 0,
  heading: 180,
  content: 360,
  secondary: 540,
  action: 560,
  step: 180,
} as const

/** Batas tunggu maksimal pra-dekode aset hero/ornamen sebelum frame 1 (ms). */
export const PREDECODE_MAX_WAIT_MS = 400

/** Durasi serah-terima tirai saat tombol "Buka Undangan" ditekan (ms & detik). */
export const CURTAIN_OPEN_MS = 1100
export const CURTAIN_OPEN_DURATION = CURTAIN_OPEN_MS / 1000

/** Durasi pudar halus tanpa pergeseran untuk `prefers-reduced-motion: reduce`. */
export const REDUCED_MOTION_MS = 240
export const REDUCED_MOTION_DURATION = REDUCED_MOTION_MS / 1000

/** Durasi pembukaan hero / sampul utama (detik — untuk panggung desktop & util Framer Motion). */
export const COVER_ENTRANCE_DURATION = COVER_SEQUENCE_MS.media.durationMs / 1000

/** Durasi elemen teks/detail sampul (detik). */
export const COVER_ITEM_DURATION = COVER_SEQUENCE_MS.eyebrow.durationMs / 1000

/** Stagger sampul dalam detik (selaras dengan `COVER_SEQUENCE_MS`). */
export const COVER_STAGGER = {
  media: COVER_SEQUENCE_MS.media.delayMs / 1000,
  ornament: COVER_SEQUENCE_MS.ornament.delayMs / 1000,
  eyebrow: COVER_SEQUENCE_MS.eyebrow.delayMs / 1000,
  title: COVER_SEQUENCE_MS.title.delayMs / 1000,
  date: COVER_SEQUENCE_MS.guestCard.delayMs / 1000,
  music: 0.96,
  guestCard: COVER_SEQUENCE_MS.guestCard.delayMs / 1000,
  cta: COVER_SEQUENCE_MS.cta.delayMs / 1000,
} as const

/** Durasi bawaan kemunculan seksi saat bergulir masuk viewport (detik). */
export const SECTION_REVEAL_DURATION = CEREMONIAL_TIERS.detail.durationMs / 1000

/** Pergeseran vertikal awal kemunculan seksi (px). */
export const SECTION_REVEAL_OFFSET_Y = CEREMONIAL_TIERS.heading.offsetY

/** Opsi IntersectionObserver seragam untuk `<CeremonialReveal>` di seluruh 3 template. */
export const CEREMONIAL_OBSERVER_OPTIONS = {
  rootMargin: '0px 0px -10% 0px',
  threshold: 0.12,
} as const

/** Konfigurasi viewport konsisten untuk fallback Framer Motion. */
export const SECTION_VIEWPORT = { once: true, amount: 0.12 } as const

/** Durasi napas perlahan Ken Burns pada foto hero (detik). */
export const AMBIENT_KEN_BURNS_DURATION = 28

/**
 * Hitung jarak melingkar kartu pada dek karusel 3D Kisah Cinta terhadap indeks aktif.
 * - `0`: kartu aktif di tengah.
 * - `-1 / +1`: kartu samping kiri / kanan yang menyembul di belakang kartu utama.
 * - `-2 / +2`: kartu kedalaman kedua (untuk dek dengan 4+ babak).
 */
export function computeStoryDeckOffset(index: number, activeIndex: number, total: number): number {
  if (total <= 1) return 0
  if (total === 2) return index === activeIndex ? 0 : 1
  let diff = index - activeIndex
  const half = total / 2
  if (diff > half) diff -= total
  if (diff < -half) diff += total
  return diff
}

export interface Story3dCardPose {
  x: string
  y: number
  scale: number
  rotate: number
  rotateY: number
  opacity: number
  zIndex: number
  visible: boolean
}

/**
 * Hitung pose transformasi 3D (efek dek kartu kipas 3D bergaya editorial)
 * — 100% properti GPU-composited (`transform`, `opacity`).
 */
export function computeStory3dPose(offset: number, reducedMotion: boolean): Story3dCardPose {
  if (offset === 0) {
    return {
      x: '0%',
      y: 0,
      scale: 1,
      rotate: 0,
      rotateY: 0,
      opacity: 1,
      zIndex: 30,
      visible: true,
    }
  }

  const sign = offset < 0 ? -1 : 1
  const dist = Math.abs(offset)

  if (reducedMotion) {
    if (dist === 1) {
      return {
        x: `${sign * 34}%`,
        y: 0,
        scale: 0.92,
        rotate: 0,
        rotateY: 0,
        opacity: 0.55,
        zIndex: 20,
        visible: true,
      }
    }
    return {
      x: `${sign * 52}%`,
      y: 0,
      scale: 0.88,
      rotate: 0,
      rotateY: 0,
      opacity: 0,
      zIndex: 1,
      visible: false,
    }
  }

  if (dist === 1) {
    return {
      x: `${sign * 42}%`,
      y: 12,
      scale: 0.87,
      rotate: sign * 7.5,
      rotateY: sign * -16,
      opacity: 0.96,
      zIndex: 20,
      visible: true,
    }
  }

  if (dist === 2) {
    return {
      x: `${sign * 72}%`,
      y: 24,
      scale: 0.76,
      rotate: sign * 13.5,
      rotateY: sign * -24,
      opacity: 0.72,
      zIndex: 10,
      visible: true,
    }
  }

  return {
    x: `${sign * 88}%`,
    y: 30,
    scale: 0.68,
    rotate: sign * 16,
    rotateY: sign * -28,
    opacity: 0,
    zIndex: 1,
    visible: false,
  }
}
