/**
 * Lapisan Penyimpanan Media Terpadu 100% Cloudflare R2 (`media.neromoments.com`).
 *
 * Alur unggah:
 * 1. Untuk gambar, otomatis mengompresi sisi klien menjadi `.webp` / `.jpg`
 *    (sisi terpanjang maks 1920px, kualitas ~0.82 dengan penyesuaian lembut menuju
 *    ~300–400 KB, orientasi EXIF terjaga, serta fallback aman bila kompresi gagal
 *    dan berkas asli < 5 MB).
 * 2. Memanggil Edge Function `sign-media-upload` untuk validasi peran, MIME,
 *    ukuran (Content-Length), hak paket, & kuota efektif acara.
 * 3. Mengunggah langsung ke Cloudflare R2 via HTTP PUT presigned SigV4
 *    (`events/{eventId}/...`) dengan header `Content-Type` dan
 *    `Cache-Control: public, max-age=31536000, immutable` yang terikat pada tanda tangan.
 */
import { getSupabase } from './supabase'
import { parseEdgeFunctionError } from './edgeError'
import { computeScaledDimensions } from '../features/album/imagePipeline'

export type MediaPurpose =
  | 'invitation_cover'
  | 'invitation_og_thumbnail'
  | 'invitation_preloader'
  | 'invitation_couple'
  | 'invitation_gallery'
  | 'invitation_story'
  | 'invitation_qris'
  | 'invitation_asset'
  | 'invitation_video'
  | 'invitation_hero_video'
  | 'invitation_audio'
  | 'album_photo'
  | 'album_thumb'
  | 'album_cover'
  | 'welcome_backdrop'

export const MEDIA_PUBLIC_BASE_URL_DEFAULT = 'https://media.neromoments.com'
export const MEDIA_CACHE_CONTROL_IMMUTABLE = 'public, max-age=31536000, immutable'

export const MEDIA_MAX_IMAGE_EDGE = 1920
export const MEDIA_IMAGE_WEBP_QUALITY = 0.82
export const MEDIA_IMAGE_JPEG_QUALITY = 0.84
/** Ambang target ukuran gambar hasil kompresi (~300–400 KB). */
export const MEDIA_TARGET_IMAGE_BYTES = 420 * 1024

export const MEDIA_MAX_IMAGE_BYTES = 5 * 1024 * 1024 // 5 MB
export const MEDIA_MAX_AUDIO_BYTES = 15 * 1024 * 1024 // 15 MB
export const MEDIA_MAX_VIDEO_BYTES = 50 * 1024 * 1024 // 50 MB
/** Video Latar sampul (ambient hero) dibatasi 12 MB agar cepat dimuat di ponsel tamu. */
export const MEDIA_MAX_HERO_VIDEO_BYTES = 12 * 1024 * 1024

const ALLOWED_IMAGE_MIMES = new Set(['image/webp', 'image/jpeg', 'image/png', 'image/avif'])
const ALLOWED_AUDIO_MIMES = new Set(['audio/mpeg', 'audio/mp4', 'audio/ogg'])
const ALLOWED_VIDEO_MIMES = new Set(['video/mp4', 'video/webm'])

/** Mengembalikan base URL publik Cloudflare R2 tanpa slash akhir. */
export function resolveMediaPublicBaseUrl(): string {
  const configured =
    typeof import.meta !== 'undefined' && import.meta.env?.VITE_MEDIA_PUBLIC_BASE_URL
      ? String(import.meta.env.VITE_MEDIA_PUBLIC_BASE_URL).trim()
      : ''
  const base = configured || MEDIA_PUBLIC_BASE_URL_DEFAULT
  return base.replace(/\/+$/, '')
}

/** Preset kompresi foto berbasis tujuan (maks <= 1920px, kualitas ~0.82, tajam di Retina). */
export function resolveMediaImagePreset(purpose: MediaPurpose): {
  maxEdge: number
  quality: number
} {
  switch (purpose) {
    case 'invitation_cover':
    case 'invitation_preloader':
      return { maxEdge: 1600, quality: 0.82 }
    case 'invitation_couple':
    case 'invitation_story':
      return { maxEdge: 1200, quality: 0.82 }
    case 'invitation_gallery':
      return { maxEdge: 1600, quality: 0.82 }
    case 'invitation_qris':
      return { maxEdge: 1080, quality: 0.84 }
    default:
      return { maxEdge: MEDIA_MAX_IMAGE_EDGE, quality: MEDIA_IMAGE_WEBP_QUALITY }
  }
}

export interface UploadMediaInput {
  eventId: string
  purpose: MediaPurpose
  file: File
  /** ID UUID opsional untuk pasangan foto/thumb album atau backdrop Layar Sapa. */
  photoId?: string
  /** Batas ukuran khusus bila lebih ketat dari batas bawaan tujuan (mis. 12 MB untuk Video Latar). */
  maxBytesOverride?: number
  /** Jumlah foto galeri saat ini di draf Studio (untuk validasi kuota lebih awal). */
  currentGalleryCount?: number
  /** Khusus unggah foto tamu Album Acara. */
  albumSlug?: string
  deviceToken?: string
  /** Callback progres 0..100. */
  onProgress?: (percent: number) => void
  /** Lewati kompresi WebP Studio (mis. thumbnail JPEG WhatsApp yang sudah dikompres). */
  skipClientCompression?: boolean
}

export interface UploadedMediaResult {
  publicUrl: string
  objectPath: string
  mode: 's3_presigned'
  mimeType: string
  sizeBytes: number
  width?: number
  height?: number
}

interface SignResponseS3 {
  ok: true
  mode: 's3_presigned'
  upload_url: string
  public_url: string
  object_path: string
  content_type: string
  content_length?: number
  cache_control?: string
  required_headers?: Record<string, string>
  expires_in: number
}

interface SignResponseError {
  ok: false
  code?: string
  message?: string
}

type SignResponse = SignResponseS3 | SignResponseError

async function decodeImageForCompression(file: Blob): Promise<{
  source: CanvasImageSource
  width: number
  height: number
  release: () => void
}> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' })
      if (bitmap.width > 0 && bitmap.height > 0) {
        let closed = false
        return {
          source: bitmap,
          width: bitmap.width,
          height: bitmap.height,
          release: () => {
            if (closed) return
            closed = true
            bitmap.close()
          },
        }
      }
      bitmap.close()
    } catch {
      /* fallback ke HTMLImageElement */
    }
  }

  const objectUrl = URL.createObjectURL(file)
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image()
      el.decoding = 'async'
      el.onload = () => resolve(el)
      el.onerror = () => reject(new Error('Gagal membaca berkas gambar.'))
      el.src = objectUrl
    })
    const width = img.naturalWidth || img.width
    const height = img.naturalHeight || img.height
    if (width <= 0 || height <= 0) {
      URL.revokeObjectURL(objectUrl)
      throw new Error('Berkas gambar rusak atau kosong.')
    }
    let released = false
    return {
      source: img,
      width,
      height,
      release: () => {
        if (released) return
        released = true
        URL.revokeObjectURL(objectUrl)
      },
    }
  } catch (err) {
    URL.revokeObjectURL(objectUrl)
    throw err
  }
}

function canvasToBlobAsync(
  canvas: HTMLCanvasElement,
  mime: 'image/webp' | 'image/jpeg',
  quality: number,
): Promise<Blob | null> {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), mime, quality)
  })
}

export const WA_THUMBNAIL_MAX_WIDTH = 1200
export const WA_THUMBNAIL_MAX_HEIGHT = 630
export const WA_THUMBNAIL_MAX_EDGE = WA_THUMBNAIL_MAX_WIDTH
export const WA_THUMBNAIL_MAX_BYTES = 250 * 1024
export const WA_THUMBNAIL_TARGET_BYTES = 220 * 1024
export const WA_THUMBNAIL_FILL = '#FAF8F5'
const WA_THUMBNAIL_QUALITIES = [0.86, 0.78, 0.7, 0.62, 0.54] as const
const WA_THUMBNAIL_FALLBACK_STEPS: readonly {
  maxWidth: number
  maxHeight: number
  quality: number
}[] = [
  { maxWidth: 960, maxHeight: 504, quality: 0.65 },
  { maxWidth: 800, maxHeight: 420, quality: 0.62 },
  { maxWidth: 640, maxHeight: 336, quality: 0.58 },
  { maxWidth: 480, maxHeight: 252, quality: 0.52 },
]

/**
 * Menghitung dimensi aman thumbnail OG WhatsApp: menjaga rasio aspek tanpa upscaling,
 * dengan batas ketat lebar <= 1200px dan tinggi <= 630px.
 */
export function computeOgThumbnailDimensions(
  width: number,
  height: number,
  maxWidth = WA_THUMBNAIL_MAX_WIDTH,
  maxHeight = WA_THUMBNAIL_MAX_HEIGHT,
): { width: number; height: number } {
  const safeW = Math.max(1, Math.round(Number.isFinite(width) ? width : 1))
  const safeH = Math.max(1, Math.round(Number.isFinite(height) ? height : 1))
  const scale = Math.min(1, maxWidth / safeW, maxHeight / safeH)
  return {
    width: Math.max(1, Math.round(safeW * scale)),
    height: Math.max(1, Math.round(safeH * scale)),
  }
}

function renderWaThumbnailToCanvas(
  canvas: HTMLCanvasElement,
  source: CanvasImageSource,
  width: number,
  height: number,
): void {
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) {
    throw new Error('Perangkat tidak mendukung pemrosesan kanvas gambar.')
  }
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  ctx.fillStyle = WA_THUMBNAIL_FILL
  ctx.fillRect(0, 0, width, height)
  ctx.drawImage(source, 0, 0, width, height)
}

/**
 * Kompresi khusus thumbnail OG pratinjau WhatsApp:
 * selalu `image/jpeg` (tidak pernah `.webp`), maks 1200×630, latar transparan diisi #FAF8F5,
 * dan dikompresi bertahap hingga ukuran akhir <= 250 KB.
 */
export async function compressWaThumbnail(file: File): Promise<Blob> {
  const decoded = await decodeImageForCompression(file)
  let canvas: HTMLCanvasElement | null = null
  try {
    const scaled = computeOgThumbnailDimensions(
      decoded.width,
      decoded.height,
      WA_THUMBNAIL_MAX_WIDTH,
      WA_THUMBNAIL_MAX_HEIGHT,
    )
    canvas = document.createElement('canvas')
    renderWaThumbnailToCanvas(canvas, decoded.source, scaled.width, scaled.height)

    let chosen: Blob | null = null
    for (const quality of WA_THUMBNAIL_QUALITIES) {
      const blob = await canvasToBlobAsync(canvas, 'image/jpeg', quality)
      if (!blob) continue
      chosen = blob.type === 'image/jpeg' ? blob : new Blob([blob], { type: 'image/jpeg' })
      if (chosen.size <= WA_THUMBNAIL_TARGET_BYTES) break
    }

    if (!chosen || chosen.size > WA_THUMBNAIL_MAX_BYTES) {
      for (const step of WA_THUMBNAIL_FALLBACK_STEPS) {
        const nextScaled = computeOgThumbnailDimensions(
          decoded.width,
          decoded.height,
          step.maxWidth,
          step.maxHeight,
        )
        renderWaThumbnailToCanvas(canvas, decoded.source, nextScaled.width, nextScaled.height)
        const blob = await canvasToBlobAsync(canvas, 'image/jpeg', step.quality)
        if (!blob) continue
        chosen = blob.type === 'image/jpeg' ? blob : new Blob([blob], { type: 'image/jpeg' })
        if (chosen.size <= WA_THUMBNAIL_MAX_BYTES) break
      }
    }

    if (!chosen) {
      throw new Error('Gagal mengompresi thumbnail WhatsApp di peramban ini.')
    }
    if (chosen.size > WA_THUMBNAIL_MAX_BYTES) {
      throw new Error('Thumbnail pratinjau WhatsApp masih melebihi batas 250 KB. Pilih foto lain.')
    }
    return chosen
  } finally {
    decoded.release()
    if (canvas) {
      canvas.width = 0
      canvas.height = 0
    }
  }
}

/**
 * Mengompresi dan mengunggah thumbnail OG pratinjau WhatsApp (`image/jpeg`, maks 1200×630, <= 250 KB)
 * langsung ke Cloudflare R2 di bawah `events/{eventId}/invitation/og/...`.
 */
export async function uploadWaOgThumbnail(input: {
  eventId: string
  file: File
  onProgress?: (percent: number) => void
}): Promise<UploadedMediaResult> {
  input.onProgress?.(10)
  const blob = await compressWaThumbnail(input.file)
  input.onProgress?.(30)
  return signAndUploadToR2({
    eventId: input.eventId,
    purpose: 'invitation_og_thumbnail',
    blob,
    mimeType: 'image/jpeg',
    onProgress: input.onProgress,
  })
}

/**
 * Mengompresi gambar ke `.webp` / `.jpg` (maks <= 1920px sisi terpanjang, kualitas ~0.82
 * dengan langkah turun lembut menuju ~300–400 KB) serta menjaga orientasi EXIF.
 */
export async function compressImageForMedia(
  file: File,
  opts?: { maxEdge?: number; quality?: number; targetBytes?: number },
): Promise<{ blob: Blob; mimeType: 'image/webp' | 'image/jpeg'; width: number; height: number }> {
  const maxEdge = Math.min(MEDIA_MAX_IMAGE_EDGE, opts?.maxEdge ?? MEDIA_MAX_IMAGE_EDGE)
  const initialQuality = opts?.quality ?? MEDIA_IMAGE_WEBP_QUALITY
  const targetBytes = opts?.targetBytes ?? MEDIA_TARGET_IMAGE_BYTES
  const decoded = await decodeImageForCompression(file)

  let canvas: HTMLCanvasElement | null = null
  try {
    const scaled = computeScaledDimensions(decoded.width, decoded.height, maxEdge)
    canvas = document.createElement('canvas')
    canvas.width = scaled.width
    canvas.height = scaled.height
    const ctx = canvas.getContext('2d')
    if (!ctx) {
      throw new Error('Perangkat tidak mendukung pemrosesan kanvas gambar.')
    }
    ctx.imageSmoothingEnabled = true
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(decoded.source, 0, 0, scaled.width, scaled.height)
    decoded.release()

    const encodeWithTarget = async (
      mime: 'image/webp' | 'image/jpeg',
      startQuality: number,
    ): Promise<Blob | null> => {
      let best = await canvasToBlobAsync(canvas!, mime, startQuality)
      if (!best || best.type !== mime) return null
      if (best.size <= targetBytes) return best
      for (const nextQ of [0.74, 0.68]) {
        if (nextQ >= startQuality) continue
        const smaller = await canvasToBlobAsync(canvas!, mime, nextQ)
        if (smaller && smaller.type === mime && smaller.size < best.size) {
          best = smaller
        }
        if (best.size <= targetBytes) break
      }
      return best
    }

    const webp = await encodeWithTarget('image/webp', initialQuality)
    if (webp) {
      return { blob: webp, mimeType: 'image/webp', width: scaled.width, height: scaled.height }
    }

    const jpeg = await encodeWithTarget('image/jpeg', MEDIA_IMAGE_JPEG_QUALITY)
    if (!jpeg) {
      throw new Error('Gagal mengompresi gambar di peramban ini.')
    }
    return { blob: jpeg, mimeType: 'image/jpeg', width: scaled.width, height: scaled.height }
  } finally {
    decoded.release()
    if (canvas) {
      canvas.width = 0
      canvas.height = 0
    }
  }
}

export function putBlobToPresignedR2Url(
  url: string,
  blob: Blob,
  headers: { contentType: string; cacheControl?: string },
  onProgress?: (percent: number) => void,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('PUT', url, true)
    xhr.setRequestHeader('Content-Type', headers.contentType)
    xhr.setRequestHeader('Cache-Control', headers.cacheControl || MEDIA_CACHE_CONTROL_IMMUTABLE)

    xhr.upload.onprogress = (ev) => {
      if (ev.lengthComputable && ev.total > 0) {
        const pct = Math.max(10, Math.min(98, Math.round((ev.loaded / ev.total) * 90) + 10))
        onProgress?.(pct)
      }
    }

    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        onProgress?.(100)
        resolve()
      } else {
        reject(new Error(`Unggahan ditolak oleh server penyimpanan (${xhr.status}).`))
      }
    }

    xhr.onerror = () => {
      reject(new Error('Koneksi terputus saat mengunggah berkas ke penyimpanan media.'))
    }

    xhr.ontimeout = () => {
      reject(new Error('Waktu unggah habis. Periksa koneksi internet Anda lalu coba lagi.'))
    }

    // Peramban otomatis mengirim header Content-Length sesuai `blob.size`
    // yang diverifikasi Cloudflare R2 terhadap tanda tangan AWS SigV4.
    xhr.send(blob)
  })
}

function detectNormalizedMime(file: Pick<File, 'type' | 'name'>, purpose: MediaPurpose): string {
  const raw = (file.type || '').split(';')[0].trim().toLowerCase()
  if (raw === 'image/jpg') return 'image/jpeg'
  if (raw === 'audio/mp3') return 'audio/mpeg'
  if (raw === 'audio/m4a' || raw === 'audio/x-m4a') return 'audio/mp4'
  if (raw) return raw

  const lowerName = (file.name || '').toLowerCase()
  if (lowerName.endsWith('.webp')) return 'image/webp'
  if (lowerName.endsWith('.png')) return 'image/png'
  if (lowerName.endsWith('.avif')) return 'image/avif'
  if (lowerName.endsWith('.jpg') || lowerName.endsWith('.jpeg')) return 'image/jpeg'
  if (lowerName.endsWith('.mp4')) {
    return purpose === 'invitation_audio' ? 'audio/mp4' : 'video/mp4'
  }
  if (lowerName.endsWith('.webm')) return 'video/webm'
  if (lowerName.endsWith('.mp3')) return 'audio/mpeg'
  if (lowerName.endsWith('.m4a')) return 'audio/mp4'
  if (lowerName.endsWith('.ogg')) return 'audio/ogg'

  if (purpose === 'invitation_video' || purpose === 'invitation_hero_video') return 'video/mp4'
  if (purpose === 'invitation_audio') return 'audio/mpeg'
  return 'image/webp'
}

function validateBeforeUpload(
  mime: string,
  sizeBytes: number,
  purpose: MediaPurpose,
  maxBytesOverride?: number,
): void {
  if (purpose === 'invitation_video' || purpose === 'invitation_hero_video') {
    if (!ALLOWED_VIDEO_MIMES.has(mime)) {
      throw new Error('Format video harus MP4 atau WebM.')
    }
    const baseLimit =
      purpose === 'invitation_hero_video' ? MEDIA_MAX_HERO_VIDEO_BYTES : MEDIA_MAX_VIDEO_BYTES
    const limit = Math.min(baseLimit, maxBytesOverride ?? baseLimit)
    if (sizeBytes > limit) {
      throw new Error(
        `Ukuran video melebihi batas maksimal ${Math.round(limit / (1024 * 1024))} MB.`,
      )
    }
    return
  }

  if (purpose === 'invitation_audio') {
    if (!ALLOWED_AUDIO_MIMES.has(mime)) {
      throw new Error('Format musik latar harus MP3, M4A (MP4 audio), atau OGG.')
    }
    if (sizeBytes > MEDIA_MAX_AUDIO_BYTES) {
      throw new Error('Ukuran berkas audio melebihi batas maksimal 15 MB.')
    }
    return
  }

  if (purpose === 'invitation_asset' && ALLOWED_VIDEO_MIMES.has(mime)) {
    if (sizeBytes > MEDIA_MAX_VIDEO_BYTES) {
      throw new Error('Ukuran video overlay melebihi batas maksimal 50 MB.')
    }
    return
  }

  if (purpose === 'invitation_og_thumbnail') {
    if (mime !== 'image/jpeg') {
      throw new Error('Thumbnail pratinjau WhatsApp (OG image) wajib berformat JPEG (.jpg).')
    }
    if (sizeBytes > WA_THUMBNAIL_MAX_BYTES) {
      throw new Error('Ukuran thumbnail pratinjau WhatsApp melebihi batas maksimal 250 KB.')
    }
    return
  }

  if (!ALLOWED_IMAGE_MIMES.has(mime)) {
    throw new Error('Format gambar harus JPG, PNG, WebP, atau AVIF.')
  }
  if (sizeBytes > MEDIA_MAX_IMAGE_BYTES) {
    throw new Error('Ukuran gambar melebihi batas maksimal 5 MB setelah kompresi.')
  }
}

export interface SignAndUploadR2Input {
  eventId: string
  purpose: MediaPurpose
  blob: Blob
  mimeType: string
  photoId?: string
  currentGalleryCount?: number
  albumSlug?: string
  deviceToken?: string
  maxBytesOverride?: number
  onProgress?: (percent: number) => void
}

/**
 * Meminta presigned PUT URL Cloudflare R2 dari Edge Function `sign-media-upload`
 * dan mengunggah blob langsung ke R2 dengan header `Content-Type` + `Cache-Control`.
 */
export async function signAndUploadToR2(input: SignAndUploadR2Input): Promise<UploadedMediaResult> {
  const mimeType = input.mimeType.split(';')[0].trim().toLowerCase()
  validateBeforeUpload(mimeType, input.blob.size, input.purpose, input.maxBytesOverride)

  const supabase = getSupabase()
  const { data, error } = await supabase.functions.invoke('sign-media-upload', {
    body: {
      event_id: input.eventId,
      purpose: input.purpose,
      mime_type: mimeType,
      size_bytes: input.blob.size,
      ...(input.photoId ? { photo_id: input.photoId } : {}),
      ...(input.currentGalleryCount !== undefined
        ? { current_gallery_count: input.currentGalleryCount }
        : {}),
      ...(input.albumSlug ? { album_slug: input.albumSlug } : {}),
      ...(input.deviceToken ? { device_token: input.deviceToken } : {}),
    },
  })

  if (error) {
    const parsed = await parseEdgeFunctionError(error)
    throw new Error(parsed.message ?? 'Gagal memverifikasi izin unggah media ke Cloudflare R2.')
  }

  const signData = data && typeof data === 'object' ? (data as SignResponse) : null
  if (!signData || !signData.ok || signData.mode !== 's3_presigned') {
    const errMsg = signData && !signData.ok ? signData.message : undefined
    throw new Error(errMsg ?? 'Layanan penyimpanan media Cloudflare R2 tidak tersedia.')
  }

  input.onProgress?.(30)
  await putBlobToPresignedR2Url(
    signData.upload_url,
    input.blob,
    {
      contentType: signData.content_type || mimeType,
      cacheControl: signData.cache_control || MEDIA_CACHE_CONTROL_IMMUTABLE,
    },
    input.onProgress,
  )

  return {
    publicUrl: signData.public_url,
    objectPath: signData.object_path,
    mode: 's3_presigned',
    mimeType: signData.content_type || mimeType,
    sizeBytes: input.blob.size,
  }
}

/**
 * Mengunggah gambar, video, atau audio Studio 100% melalui Cloudflare R2 (`events/{eventId}/...`).
 */
export async function uploadStudioMedia(input: UploadMediaInput): Promise<UploadedMediaResult> {
  const { eventId, purpose, file, onProgress } = input
  onProgress?.(5)

  let uploadBlob: Blob = file
  let mimeType = detectNormalizedMime(file, purpose)
  let width: number | undefined
  let height: number | undefined

  const isImageInput =
    mimeType.startsWith('image/') &&
    purpose !== 'invitation_video' &&
    purpose !== 'invitation_hero_video' &&
    purpose !== 'invitation_audio'

  if (isImageInput && !input.skipClientCompression) {
    onProgress?.(12)
    const preset = resolveMediaImagePreset(purpose)
    try {
      const compressed = await compressImageForMedia(file, preset)
      uploadBlob = compressed.blob
      mimeType = compressed.mimeType
      width = compressed.width
      height = compressed.height
    } catch (err) {
      // Fallback aman bila kompresi kanvas gagal namun berkas asli <= 5 MB & MIME sah.
      if (ALLOWED_IMAGE_MIMES.has(mimeType) && file.size > 0 && file.size <= MEDIA_MAX_IMAGE_BYTES) {
        uploadBlob = file
      } else {
        throw err
      }
    }
    onProgress?.(25)
  }

  const uploaded = await signAndUploadToR2({
    eventId,
    purpose,
    blob: uploadBlob,
    mimeType,
    photoId: input.photoId,
    currentGalleryCount: input.currentGalleryCount,
    albumSlug: input.albumSlug,
    deviceToken: input.deviceToken,
    maxBytesOverride: input.maxBytesOverride,
    onProgress,
  })

  return {
    ...uploaded,
    width,
    height,
  }
}
