/**
 * Logika murni moderasi 2-langkah untuk Foto Album & Ucapan Tamu (Event Wishes).
 * Tidak menyentuh React atau jaringan sehingga mudah diuji secara deterministik.
 */
import type { EventWish, ModerationStatus } from '../data/types'
import type { AlbumPhoto } from '../features/album/types'

export const WISH_AUTHOR_MAX_LENGTH = 80
export const WISH_MESSAGE_MAX_LENGTH = 280

/**
 * Menyaring foto album yang layak tampil di galeri publik (`/a/:slug`) dan
 * dinding proyektor (`/a/:slug/layar`): HANYA foto `approved` yang tidak disembunyikan.
 */
export function filterPublicAlbumPhotos<
  T extends Pick<AlbumPhoto, 'moderationStatus' | 'isHidden'>,
>(photos: readonly T[]): T[] {
  return photos.filter((photo) => photo.moderationStatus === 'approved' && !photo.isHidden)
}

/**
 * Menyaring foto untuk tab `Foto Saya` milik pengunggah sendiri:
 * foto `pending` dan `approved` milik peserta tetap terlihat (agar tahu unggahan
 * berhasil), sedangkan foto `rejected` atau milik peserta lain dikecualikan.
 */
export function filterOwnAlbumPhotos<
  T extends Pick<AlbumPhoto, 'participantId' | 'moderationStatus' | 'isHidden'>,
>(photos: readonly T[], participantId: string | null): T[] {
  if (!participantId) return []
  return photos.filter(
    (photo) =>
      photo.participantId === participantId &&
      !photo.isHidden &&
      (photo.moderationStatus === 'pending' || photo.moderationStatus === 'approved'),
  )
}

/** Menandakan apakah sebuah foto masih menunggu persetujuan admin. */
export function isPhotoPendingApproval(
  photo: Pick<AlbumPhoto, 'moderationStatus'>,
): boolean {
  return photo.moderationStatus === 'pending'
}

/** Menyaring ucapan tamu untuk tampilan publik: HANYA berstatus `approved`. */
export function filterPublicWishes<T extends Pick<EventWish, 'moderationStatus'>>(
  wishes: readonly T[],
): T[] {
  return wishes.filter((wish) => wish.moderationStatus === 'approved')
}

/** Menyaring item moderasi (foto atau ucapan) berdasarkan tab status admin. */
export function filterByModerationStatus<
  T extends { moderationStatus: ModerationStatus },
>(items: readonly T[], status: ModerationStatus): T[] {
  return items.filter((item) => item.moderationStatus === status)
}

export interface PendingModerationSummary {
  pendingPhotos: number
  pendingWishes: number
  pendingTotal: number
}

/** Menghitung jumlah antrean moderasi tertunda untuk lencana sidebar & sub-tab admin. */
export function countPendingModeration(
  photos: readonly Pick<AlbumPhoto, 'moderationStatus'>[],
  wishes: readonly Pick<EventWish, 'moderationStatus'>[],
): PendingModerationSummary {
  let pendingPhotos = 0
  for (const photo of photos) {
    if (photo.moderationStatus === 'pending') pendingPhotos += 1
  }
  let pendingWishes = 0
  for (const wish of wishes) {
    if (wish.moderationStatus === 'pending') pendingWishes += 1
  }
  return {
    pendingPhotos,
    pendingWishes,
    pendingTotal: pendingPhotos + pendingWishes,
  }
}

export type WishValidationResult =
  | { ok: true; authorName: string; message: string }
  | { ok: false; field: 'authorName' | 'message'; error: string }

/** Memvalidasi input formulir Ucapan & Doa tamu sebelum dikirim ke RPC. */
export function validateWishInput(
  rawAuthorName: string,
  rawMessage: string,
): WishValidationResult {
  const authorName = rawAuthorName.trim()
  const message = rawMessage.trim()

  if (!authorName) {
    return { ok: false, field: 'authorName', error: 'Nama pengirim wajib diisi.' }
  }
  if (authorName.length > WISH_AUTHOR_MAX_LENGTH) {
    return {
      ok: false,
      field: 'authorName',
      error: `Nama maksimal ${WISH_AUTHOR_MAX_LENGTH} karakter.`,
    }
  }
  if (!message) {
    return { ok: false, field: 'message', error: 'Tuliskan ucapan atau doa terlebih dahulu.' }
  }
  if (message.length > WISH_MESSAGE_MAX_LENGTH) {
    return {
      ok: false,
      field: 'message',
      error: `Ucapan maksimal ${WISH_MESSAGE_MAX_LENGTH} karakter.`,
    }
  }
  return { ok: true, authorName, message }
}
