/**
 * Adaptor penyimpanan media untuk Album Acara.
 *
 * Seluruh operasi unggah, URL publik, dan penghapusan blob diisolasi di berkas
 * ini agar perpindahan dari Supabase Storage ke S3 (mis. SumoPod S3 / R2)
 * cukup dilakukan di satu tempat tanpa menyentuh tabel maupun UI.
 *
 * Aturan path:
 * - Hanya menyimpan path relatif (`<event_id>/<photo_id>.<ext>`,
 *   `<event_id>/thumbs/<photo_id>.<ext>`, `<event_id>/cover.<ext>`).
 * - Tidak pernah menyimpan URL penuh ke database.
 */
import { getSupabase } from '../lib/supabase'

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
 * Membangun pasangan path relatif untuk gambar tampilan & thumbnail.
 * Selalu mengembalikan path relatif (tanpa slash awal dan tanpa domain/URL).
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
    storagePath: `${cleanEventId}/${cleanPhotoId}.${cleanExt}`,
    thumbPath: `${cleanEventId}/thumbs/${cleanPhotoId}.${cleanExt}`,
  }
}

/**
 * Membangun path relatif untuk foto sampul album acara.
 * Selalu mengembalikan path relatif (tanpa slash awal dan tanpa domain/URL).
 */
export function buildAlbumCoverPath(eventId: string, ext: AlbumImageExt): string {
  const cleanEventId = assertSegment(eventId, 'ID acara')
  const cleanExt = normalizeExt(ext)
  return `${cleanEventId}/cover.${cleanExt}`
}

/**
 * Membangun path relatif untuk foto latar Layar Sapa TV (`<event_id>/welcome/<id>.<ext>`).
 */
export function buildWelcomeBackdropPath(
  eventId: string,
  backdropId: string,
  ext: AlbumImageExt,
): string {
  const cleanEventId = assertSegment(eventId, 'ID acara')
  const cleanId = assertSegment(backdropId, 'ID latar')
  const cleanExt = normalizeExt(ext)
  return `${cleanEventId}/welcome/${cleanId}.${cleanExt}`
}

/**
 * Mengekstrak path relatif bucket `album-photos` dari URL publik Supabase Storage
 * atau mengembalikan nilai relatif apa adanya agar penghapusan blob tetap aman.
 */
export function extractAlbumStoragePath(urlOrPath: string): string | null {
  const clean = urlOrPath.trim()
  if (!clean) return null
  if (!/^https?:\/\//i.test(clean)) {
    return clean.startsWith('/') || clean.includes('..') ? null : clean
  }
  const marker = `/object/public/${ALBUM_STORAGE_BUCKET}/`
  const idx = clean.indexOf(marker)
  if (idx === -1) return null
  const tail = clean.slice(idx + marker.length).split(/[?#]/)[0]
  try {
    const decoded = decodeURIComponent(tail)
    return decoded && !decoded.startsWith('/') && !decoded.includes('..') ? decoded : null
  } catch {
    return tail && !tail.startsWith('/') && !tail.includes('..') ? tail : null
  }
}

/** Mengubah entri latar Layar Sapa (URL penuh atau path relatif) menjadi URL siap pakai. */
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
 * Implementasi bawaan berbasis Supabase Storage (`album-photos`).
 *
 * Titik tukar S3 / SumoPod:
 * Untuk berpindah ke SumoPod S3 / Cloudflare R2, buat `createS3AlbumStorage()`
 * yang mengimplementasikan `AlbumStorageAdapter` (mengunggah via presigned URL
 * dan menyusun `getPublicUrl` dari `VITE_ALBUM_CDN_BASE_URL`), lalu ganti ekspor
 * `albumStorage` di bawah.
 */
export function createSupabaseAlbumStorage(): AlbumStorageAdapter {
  return {
    async uploadPhotoPair(input: UploadPhotoPairInput): Promise<AlbumPhotoPaths> {
      const { storagePath, thumbPath } = buildAlbumPhotoPaths(
        input.eventId,
        input.photoId,
        input.ext,
      )
      const bucket = getSupabase().storage.from(ALBUM_STORAGE_BUCKET)
      const uploadOptions = {
        contentType: input.contentType,
        cacheControl: '31536000',
        upsert: false,
      }

      const displayUpload = await bucket.upload(storagePath, input.displayBlob, uploadOptions)
      if (displayUpload.error) {
        throw new Error('Gagal mengunggah foto ke penyimpanan. Silakan coba lagi.')
      }

      const thumbUpload = await bucket.upload(thumbPath, input.thumbBlob, uploadOptions)
      if (thumbUpload.error) {
        // Bersihkan blob utama agar tidak meninggalkan berkas yatim di storage.
        await bucket.remove([storagePath]).catch(() => undefined)
        throw new Error('Gagal mengunggah pratinjau foto. Silakan coba lagi.')
      }

      return { storagePath, thumbPath }
    },

    async uploadCover(input: UploadCoverInput): Promise<{ coverPath: string }> {
      const coverPath = buildAlbumCoverPath(input.eventId, input.ext)
      const bucket = getSupabase().storage.from(ALBUM_STORAGE_BUCKET)
      const { error } = await bucket.upload(coverPath, input.blob, {
        contentType: input.contentType,
        cacheControl: '3600',
        upsert: true,
      })
      if (error) {
        throw new Error('Gagal mengunggah foto sampul album. Silakan coba lagi.')
      }
      return { coverPath }
    },

    async uploadWelcomeBackdrop(
      input: UploadWelcomeBackdropInput,
    ): Promise<{ path: string; publicUrl: string }> {
      const path = buildWelcomeBackdropPath(input.eventId, input.backdropId, input.ext)
      const bucket = getSupabase().storage.from(ALBUM_STORAGE_BUCKET)
      const { error } = await bucket.upload(path, input.blob, {
        contentType: input.contentType,
        cacheControl: '31536000',
        upsert: false,
      })
      if (error) {
        throw new Error('Gagal mengunggah foto latar Layar Sapa TV. Silakan coba lagi.')
      }
      const { data } = bucket.getPublicUrl(path)
      return { path, publicUrl: data.publicUrl }
    },

    getPublicUrl(relativePath: string): string {
      const clean = relativePath.trim()
      if (!clean) return ''
      const safePath = assertSafeRelativePath(clean)
      const { data } = getSupabase().storage.from(ALBUM_STORAGE_BUCKET).getPublicUrl(safePath)
      return data.publicUrl
    },

    async deletePaths(relativePaths: string[]): Promise<void> {
      const uniquePaths = Array.from(
        new Set(
          relativePaths
            .map((p) => p.trim())
            .filter(Boolean)
            .map((p) => assertSafeRelativePath(p)),
        ),
      )
      if (uniquePaths.length === 0) return

      const { error } = await getSupabase()
        .storage.from(ALBUM_STORAGE_BUCKET)
        .remove(uniquePaths)
      if (error) {
        throw new Error('Gagal menghapus berkas foto dari penyimpanan.')
      }
    },
  }
}

export const albumStorage: AlbumStorageAdapter = createSupabaseAlbumStorage()
