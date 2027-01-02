/**
 * Adaptor penyimpanan media 100% Cloudflare R2 (`media.neromoments.com`) untuk Album Acara
 * dan Foto Latar Layar Sapa TV.
 *
 * Seluruh unggahan melewati Edge Function `sign-media-upload` (presigned AWS SigV4 PUT
 * dengan pengikatan `Content-Length`, `Content-Type`, dan `Cache-Control: immutable`)
 * di bawah prefiks per-acara `events/{eventId}/...` — nol ketergantungan ke Supabase Storage.
 *
 * Aturan path:
 * - Selalu menyimpan key relatif di database (`events/<event_id>/album/<photo_id>.<ext>`,
 *   `events/<event_id>/album/thumbs/<photo_id>.<ext>`, `events/<event_id>/album/cover/...`).
 * - URL publik disusun langsung ke domain Cloudflare R2 (`https://media.neromoments.com/...`).
 */
import { resolveMediaPublicBaseUrl, signAndUploadToR2 } from '../lib/mediaStorage'

export const ALBUM_STORAGE_BUCKET = 'album-photos'

export type AlbumImageExt = 'webp' | 'jpg'

export interface AlbumPhotoPaths {
  storagePath: string
  thumbPath: string
}

export interface UploadPhotoPairInput {
  eventId: string
  photoId: string
  displayBlob: Blob
  thumbBlob: Blob
  ext: AlbumImageExt
  contentType: string
  /** Slug album & token perangkat tamu untuk otorisasi unggah R2 pada `sign-media-upload`. */
  albumSlug?: string
  deviceToken?: string
}

export interface UploadCoverInput {
  eventId: string
  blob: Blob
  ext: AlbumImageExt
  contentType: string
}

export interface UploadWelcomeBackdropInput {
  eventId: string
  backdropId: string
  blob: Blob
  ext: AlbumImageExt
  contentType: string
}

export interface AlbumStorageAdapter {
  uploadPhotoPair(input: UploadPhotoPairInput): Promise<AlbumPhotoPaths>
  uploadCover(input: UploadCoverInput): Promise<{ coverPath: string }>
  uploadWelcomeBackdrop(
    input: UploadWelcomeBackdropInput,
  ): Promise<{ path: string; publicUrl: string }>
  getPublicUrl(relativePath: string): string
  deletePaths(relativePaths: string[]): Promise<void>
}

const VALID_SEGMENT_RE = /^[A-Za-z0-9_-]+$/

function assertSegment(value: string, label: string): string {
  const clean = value.trim()
  if (!clean || !VALID_SEGMENT_RE.test(clean)) {
    throw new Error(`${label} tidak valid untuk path penyimpanan album.`)
  }
  return clean
}

function normalizeExt(ext: AlbumImageExt): AlbumImageExt {
  return ext === 'jpg' ? 'jpg' : 'webp'
}

function assertSafeRelativePath(path: string): string {
  const clean = path.trim()
  if (!clean) {
    throw new Error('Path penyimpanan tidak boleh kosong.')
  }
  if (/^https?:\/\//i.test(clean) || clean.startsWith('/') || clean.includes('..')) {
    throw new Error('Path penyimpanan harus berupa path relatif yang aman.')
  }
  return clean
}

/**
 * Membangun pasangan key relatif Cloudflare R2 untuk gambar tampilan & thumbnail:
 * - `events/<event_id>/album/<photo_id>.<ext>`
 * - `events/<event_id>/album/thumbs/<photo_id>.<ext>`
 */
export function buildAlbumPhotoPaths(
  eventId: string,
  photoId: string,
  ext: AlbumImageExt,
): AlbumPhotoPaths {
  const cleanEventId = assertSegment(eventId, 'ID acara')
  const cleanPhotoId = assertSegment(photoId, 'ID foto')
  const cleanExt = normalizeExt(ext)
  return {
    storagePath: `events/${cleanEventId}/album/${cleanPhotoId}.${cleanExt}`,
    thumbPath: `events/${cleanEventId}/album/thumbs/${cleanPhotoId}.${cleanExt}`,
  }
}

/**
 * Membangun key relatif Cloudflare R2 untuk foto sampul album acara:
 * `events/<event_id>/album/cover.<ext>` (atau `events/<event_id>/album/cover/<cover_id>.<ext>`).
 */
export function buildAlbumCoverPath(
  eventId: string,
  ext: AlbumImageExt,
  coverId?: string,
): string {
  const cleanEventId = assertSegment(eventId, 'ID acara')
  const cleanExt = normalizeExt(ext)
  if (coverId) {
    const cleanCoverId = assertSegment(coverId, 'ID sampul')
    return `events/${cleanEventId}/album/cover/${cleanCoverId}.${cleanExt}`
  }
  return `events/${cleanEventId}/album/cover.${cleanExt}`
}

/**
 * Membangun key relatif Cloudflare R2 untuk foto latar Layar Sapa TV:
 * `events/<event_id>/welcome/<backdrop_id>.<ext>`.
 */
export function buildWelcomeBackdropPath(
  eventId: string,
  backdropId: string,
  ext: AlbumImageExt,
): string {
  const cleanEventId = assertSegment(eventId, 'ID acara')
  const cleanId = assertSegment(backdropId, 'ID latar')
  const cleanExt = normalizeExt(ext)
  return `events/${cleanEventId}/welcome/${cleanId}.${cleanExt}`
}

/**
 * Mengekstrak key objek relatif dari URL publik Cloudflare R2 (`media.neromoments.com/...`),
 * URL legacy `/object/public/album-photos/...`, atau mengembalikan path relatif apa adanya.
 */
export function extractAlbumStoragePath(urlOrPath: string): string | null {
  const clean = urlOrPath.trim()
  if (!clean) return null
  if (!/^https?:\/\//i.test(clean)) {
    return clean.startsWith('/') || clean.includes('..') ? null : clean
  }

  const r2Base = `${resolveMediaPublicBaseUrl()}/`
  if (clean.startsWith(r2Base)) {
    const tail = clean.slice(r2Base.length).split(/[?#]/)[0]
    try {
      const decoded = decodeURIComponent(tail)
      return decoded && !decoded.startsWith('/') && !decoded.includes('..') ? decoded : null
    } catch {
      return tail && !tail.startsWith('/') && !tail.includes('..') ? tail : null
    }
  }

  const legacyMarker = `/object/public/${ALBUM_STORAGE_BUCKET}/`
  const idx = clean.indexOf(legacyMarker)
  if (idx !== -1) {
    const tail = clean.slice(idx + legacyMarker.length).split(/[?#]/)[0]
    try {
      const decoded = decodeURIComponent(tail)
      return decoded && !decoded.startsWith('/') && !decoded.includes('..') ? decoded : null
    } catch {
      return tail && !tail.startsWith('/') && !tail.includes('..') ? tail : null
    }
  }

  return null
}

/** Mengubah entri latar Layar Sapa (URL penuh atau key relatif) menjadi URL Cloudflare R2 siap pakai. */
export function resolveWelcomeBackdropUrl(urlOrPath: string): string {
  const clean = urlOrPath.trim()
  if (!clean) return ''
  if (/^https?:\/\//i.test(clean)) return clean
  try {
    return albumStorage.getPublicUrl(clean)
  } catch {
    return ''
  }
}

/**
 * Implementasi 100% Cloudflare R2 (`media.neromoments.com`) melalui Edge Function `sign-media-upload`.
 */
export function createR2AlbumStorage(): AlbumStorageAdapter {
  return {
    async uploadPhotoPair(input: UploadPhotoPairInput): Promise<AlbumPhotoPaths> {
      const expected = buildAlbumPhotoPaths(input.eventId, input.photoId, input.ext)

      const [displayRes, thumbRes] = await Promise.all([
        signAndUploadToR2({
          eventId: input.eventId,
          purpose: 'album_photo',
          blob: input.displayBlob,
          mimeType: input.contentType,
          photoId: input.photoId,
          albumSlug: input.albumSlug,
          deviceToken: input.deviceToken,
        }),
        signAndUploadToR2({
          eventId: input.eventId,
          purpose: 'album_thumb',
          blob: input.thumbBlob,
          mimeType: input.contentType,
          photoId: input.photoId,
          albumSlug: input.albumSlug,
          deviceToken: input.deviceToken,
        }),
      ])

      return {
        storagePath: displayRes.objectPath || expected.storagePath,
        thumbPath: thumbRes.objectPath || expected.thumbPath,
      }
    },

    async uploadCover(input: UploadCoverInput): Promise<{ coverPath: string }> {
      const uploaded = await signAndUploadToR2({
        eventId: input.eventId,
        purpose: 'album_cover',
        blob: input.blob,
        mimeType: input.contentType,
      })
      return { coverPath: uploaded.objectPath }
    },

    async uploadWelcomeBackdrop(
      input: UploadWelcomeBackdropInput,
    ): Promise<{ path: string; publicUrl: string }> {
      const uploaded = await signAndUploadToR2({
        eventId: input.eventId,
        purpose: 'welcome_backdrop',
        blob: input.blob,
        mimeType: input.contentType,
        photoId: input.backdropId,
      })
      return { path: uploaded.objectPath, publicUrl: uploaded.publicUrl }
    },

    getPublicUrl(relativePath: string): string {
      const clean = relativePath.trim()
      if (!clean) return ''
      if (/^https?:\/\//i.test(clean)) return clean
      const safePath = assertSafeRelativePath(clean)
      const encoded = safePath
        .split('/')
        .map((seg) => encodeURIComponent(seg))
        .join('/')
      return `${resolveMediaPublicBaseUrl()}/${encoded}`
    },

    async deletePaths(_relativePaths: string[]): Promise<void> {
      // Kredensial R2 hanya hidup di server (Edge Function `purge-event-media` membersihkan
      // seluruh prefix `events/{eventId}/` pada retensi acara); penghapusan baris DB langsung
      // menyembunyikan foto dari seluruh galeri tanpa pernah menyentuh Supabase Storage.
      void _relativePaths
    },
  }
}

export const albumStorage: AlbumStorageAdapter = createR2AlbumStorage()
