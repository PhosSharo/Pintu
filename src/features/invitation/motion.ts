/**
 * Token Gerak Seremonial Bersama untuk seluruh template Undangan Digital NERO
 * (`Ivory Editorial`, `Keraton Royal`, dan `Palembang Royal Papercut`).
 *
 * Dirancang agar pembukaan sampul, tirai "Buka Undangan", kemunculan tiap seksi,
 * dan gerak ambien latar terasa perlahan, berbobot, dan tenang — selalu GPU-composited
 * (`transform`, `opacity`) serta tunduk pada `<MotionConfig reducedMotion="user">`.
 */

/** Kurva deselerasi halus bergaya editorial mewah (tanpa hentakan tajam). */
export const CEREMONIAL_EASE = [0.16, 1, 0.3, 1] as const

/** Durasi pembukaan hero / sampul utama (detik) — responsif di HP sambil tetap anggun. */
export const COVER_ENTRANCE_DURATION = 0.72

/** Durasi per elemen teks & kartu di sampul agar mekar halus tanpa membuat tamu menunggu. */
export const COVER_ITEM_DURATION = 0.52

/** Stagger ringkas 0.06s melintasi eyebrow, nama mempelai, tanggal, kartu tamu, dan CTA (~0.8s total). */
export const COVER_STAGGER = {
  eyebrow: 0.04,
  title: 0.1,
  date: 0.16,
  music: 0.2,
  guestCard: 0.22,
  cta: 0.28,
} as const

/** Durasi serah-terima tirai saat tombol "Buka Undangan" ditekan (detik). */
export const CURTAIN_OPEN_DURATION = 0.62

/** Durasi kemunculan seksi saat bergulir masuk viewport (detik). */
export const SECTION_REVEAL_DURATION = 0.62

/** Pergeseran vertikal awal kemunculan seksi (px). */
export const SECTION_REVEAL_OFFSET_Y = 18

/** Konfigurasi viewport konsisten untuk seluruh `whileInView` pada template. */
export const SECTION_VIEWPORT = { once: true, amount: 0.15 } as const

/** Durasi napas perlahan Ken Burns pada foto hero (detik). */
export const AMBIENT_KEN_BURNS_DURATION = 28

/** Durasi pudar singkat tanpa gerak spasial untuk `prefers-reduced-motion: reduce`. */
export const REDUCED_MOTION_DURATION = 0.28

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
