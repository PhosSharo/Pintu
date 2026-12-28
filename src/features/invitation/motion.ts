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

/** Durasi pembukaan hero / sampul utama (detik). */
export const COVER_ENTRANCE_DURATION = 1.65

/** Durasi per elemen teks & kartu di sampul agar mekar perlahan (~2.2s total dengan stagger). */
export const COVER_ITEM_DURATION = 1.15

/** Stagger seremonial 0.22s–0.28s melintasi eyebrow, nama mempelai, tanggal, kartu tamu, dan CTA. */
export const COVER_STAGGER = {
  eyebrow: 0.18,
  title: 0.44,
  date: 0.7,
  music: 0.88,
  guestCard: 0.96,
  cta: 1.2,
} as const

/** Durasi serah-terima tirai saat tombol "Buka Undangan" ditekan (detik). */
export const CURTAIN_OPEN_DURATION = 1.25

/** Durasi kemunculan seksi saat bergulir masuk viewport (detik). */
export const SECTION_REVEAL_DURATION = 1.25

/** Pergeseran vertikal awal kemunculan seksi (px). */
export const SECTION_REVEAL_OFFSET_Y = 28

/** Konfigurasi viewport konsisten untuk seluruh `whileInView` pada template. */
export const SECTION_VIEWPORT = { once: true, amount: 0.15 } as const

/** Durasi napas perlahan Ken Burns pada foto hero (detik). */
export const AMBIENT_KEN_BURNS_DURATION = 28

/** Durasi pudar singkat tanpa gerak spasial untuk `prefers-reduced-motion: reduce`. */
export const REDUCED_MOTION_DURATION = 0.28
