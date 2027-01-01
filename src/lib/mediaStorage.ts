/**
 * Lapisan Penyimpanan Media Terpadu (S3 / Cloudflare R2 / MinIO + Fallback Supabase Storage).
 *
 * Alur unggah:
 * 1. Untuk gambar (selain aset PNG transparan jika diminta), otomatis mengompresi
 *    sisi klien menjadi `.webp` (sisi terpanjang maks 1600px, kualitas 0.82)
 *    dengan orientasi EXIF terjaga.
 * 2. Memanggil Edge Function `sign-media-upload` untuk validasi peran, MIME,
 *    ukuran, & kuota efektif acara.
 * 3. Jika server mengembalikan `mode: 's3_presigned'` (R2 / MinIO / S3): mengunggah
 *    langsung via HTTP PUT (XMLHttpRequest) dengan pelaporan progres nyata 0–100%.
 * 4. Jika server mengembalikan `mode: 'supabase_fallback'` (env S3 belum disetel):
 *    secara transparan mengunggah ke Supabase Storage bucket `invitation-media`
 *    (atau fallback aman ke `album-photos` untuk gambar bila bucket baru belum di-push).
 */
import { getSupabase } from './supabase'
import { parseEdgeFunctionError } from './edgeError'
import { computeScaledDimensions } from '../features/album/imagePipeline'

export type MediaPurpose =
  | 'invitation_cover'
  | 'invitation_couple'
  | 'invitation_gallery'
  | 'invitation_story'
  | 'invitation_qris'
  | 'invitation_asset'
  | 'invitation_video'
  | 'invitation_hero_video'
  | 'invitation_audio'
  | 'album_photo'

export const MEDIA_MAX_IMAGE_EDGE = 1600
export const MEDIA_IMAGE_WEBP_QUALITY = 0.82
export const MEDIA_IMAGE_JPEG_QUALITY = 0.84

/** Preset kompresi foto berbasis tujuan agar foto undangan ringan di HP namun tetap tajam di Retina. */
export function resolveMediaImagePreset(purpose: MediaPurpose): {
  maxEdge: number
  quality: number
} {
  switch (purpose) {
    case 'invitation_cover':
      return { maxEdge: 1280, quality: 0.78 }
    case 'invitation_couple':
    case 'invitation_story':
      return { maxEdge: 960, quality: 0.78 }
    case 'invitation_gallery':
      return { maxEdge: 1200, quality: 0.78 }
    case 'invitation_qris':
      return { maxEdge: 900, quality: 0.84 }
    default:
      return { maxEdge: MEDIA_MAX_IMAGE_EDGE, quality: MEDIA_IMAGE_WEBP_QUALITY }
  }
}

export const MEDIA_MAX_IMAGE_BYTES = 5 * 1024 * 1024
export const MEDIA_MAX_VIDEO_BYTES = 30 * 1024 * 1024
/** Video Latar sampul (ambient hero) sengaja dibatasi lebih kecil agar cepat dimuat. */
export const MEDIA_MAX_HERO_VIDEO_BYTES = 12 * 1024 * 1024
export const MEDIA_MAX_AUDIO_BYTES = 8 * 1024 * 1024

export const INVITATION_MEDIA_BUCKET = 'invitation-media'

export interface UploadMediaInput {
  eventId: string
  purpose: MediaPurpose
  file: File
  /** Batas ukuran khusus bila lebih ketat dari batas bawaan tujuan (mis. 12 MB untuk Video Latar). */
  maxBytesOverride?: number
  /** Jumlah foto galeri saat ini di draf Studio (untuk validasi kuota lebih awal). */
  currentGalleryCount?: number
  /** Khusus unggah foto tamu Album Acara bila memakai endpoint ini. */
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
  mode: 's3_presigned' | 'supabase_fallback'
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
  expires_in: number
}

interface SignResponseFallback {
  ok: true
  mode: 'supabase_fallback'
  bucket: string
  object_path: string
  max_bytes: number
}

interface SignResponseError {
  ok: false
  code?: string
  message?: string
}

type SignResponse = SignResponseS3 | SignResponseFallback | SignResponseError

function makeAssetId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}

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

/**
 * Mengompresi gambar ke `.webp` (maks 1600px sisi terpanjang, kualitas ~0.82)
 * dengan fallback aman ke JPEG bila peramban tidak mendukung encoding WebP.
 */
export const WA_THUMBNAIL_MAX_EDGE = 1080
export const WA_THUMBNAIL_MAX_BYTES = 220 * 1024
export const WA_THUMBNAIL_FILL = '#FAF8F5'
const WA_THUMBNAIL_QUALITIES = [0.84, 0.74, 0.65] as const
const WA_THUMBNAIL_FALLBACK_STEPS: readonly { maxEdge: number; quality: number }[] = [
  { maxEdge: 860, quality: 0.65 },
  { maxEdge: 720, quality: 0.62 },
  { maxEdge: 600, quality: 0.6 },
]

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
 * Kompresi ringan khusus thumbnail pratinjau WhatsApp:
 * JPEG, sisi terpanjang maks 1080px, latar transparan diisi #FAF8F5,
 * iterasi kualitas 0.84 -> 0.74 -> 0.65 (dengan penyesuaian skala cadangan) hingga <= 220 KB.
 */
export async function compressWaThumbnail(file: File): Promise<Blob> {
  const decoded = await decodeImageForCompression(file)
  let canvas: HTMLCanvasElement | null = null
  try {
    const scaled = computeScaledDimensions(decoded.width, decoded.height, WA_THUMBNAIL_MAX_EDGE)
    canvas = document.createElement('canvas')
    renderWaThumbnailToCanvas(canvas, decoded.source, scaled.width, scaled.height)

    let chosen: Blob | null = null
    for (const quality of WA_THUMBNAIL_QUALITIES) {
      const blob = await canvasToBlobAsync(canvas, 'image/jpeg', quality)
      if (!blob) continue
      chosen = blob
      if (blob.size <= WA_THUMBNAIL_MAX_BYTES) break
    }

    // Jika foto berdetail sangat padat masih > 220 KB pada 1080px q=0.65,
    // turunkan sisi terpanjang secara bertahap agar tetap di bawah ambang 220 KB WhatsApp.
    if (chosen && chosen.size > WA_THUMBNAIL_MAX_BYTES) {
      for (const step of WA_THUMBNAIL_FALLBACK_STEPS) {
        const nextScaled = computeScaledDimensions(decoded.width, decoded.height, step.maxEdge)
        renderWaThumbnailToCanvas(canvas, decoded.source, nextScaled.width, nextScaled.height)
        const blob = await canvasToBlobAsync(canvas, 'image/jpeg', step.quality)
        if (!blob) continue
        chosen = blob
        if (blob.size <= WA_THUMBNAIL_MAX_BYTES) break
      }
    }

    if (!chosen) {
      throw new Error('Gagal mengompresi thumbnail WhatsApp di peramban ini.')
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

export async function compressImageForMedia(
  file: File,
  opts?: { maxEdge?: number; quality?: number },
): Promise<{ blob: Blob; mimeType: 'image/webp' | 'image/jpeg'; width: number; height: number }> {
  const maxEdge = opts?.maxEdge ?? MEDIA_MAX_IMAGE_EDGE
  const quality = opts?.quality ?? MEDIA_IMAGE_WEBP_QUALITY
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

    const webp = await canvasToBlobAsync(canvas, 'image/webp', quality)
    if (webp && webp.type === 'image/webp') {
      return { blob: webp, mimeType: 'image/webp', width: scaled.width, height: scaled.height }
    }

    const jpeg = await canvasToBlobAsync(canvas, 'image/jpeg', MEDIA_IMAGE_JPEG_QUALITY)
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

function putWithProgress(
  url: string,
  blob: Blob,
  contentType: string,
  onProgress?: (percent: number) => void,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('PUT', url, true)
    xhr.setRequestHeader('Content-Type', contentType)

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

    xhr.send(blob)
  })
}

function detectNormalizedMime(file: File, purpose: MediaPurpose): string {
  const raw = (file.type || '').trim().toLowerCase()
  if (raw === 'image/jpg') return 'image/jpeg'
  if (raw === 'audio/mp3') return 'audio/mpeg'
  if (raw) return raw

  const lowerName = file.name.toLowerCase()
  if (lowerName.endsWith('.webp')) return 'image/webp'
  if (lowerName.endsWith('.png')) return 'image/png'
  if (lowerName.endsWith('.jpg') || lowerName.endsWith('.jpeg')) return 'image/jpeg'
  if (lowerName.endsWith('.mp4')) return 'video/mp4'
  if (lowerName.endsWith('.webm')) return 'video/webm'
  if (lowerName.endsWith('.mp3')) return 'audio/mpeg'

  if (purpose === 'invitation_video' || purpose === 'invitation_hero_video') return 'video/mp4'
  if (purpose === 'invitation_audio') return 'audio/mpeg'
  return 'image/webp'
}

function extOfMime(mime: string): string {
  if (mime === 'image/webp') return 'webp'
  if (mime === 'image/jpeg') return 'jpg'
  if (mime === 'image/png') return 'png'
  if (mime === 'video/mp4') return 'mp4'
  if (mime === 'video/webm') return 'webm'
  if (mime === 'audio/mpeg') return 'mp3'
  return 'bin'
}

function validateBeforeUpload(
  mime: string,
  sizeBytes: number,
  purpose: MediaPurpose,
  maxBytesOverride?: number,
): void {
  if (purpose === 'invitation_video' || purpose === 'invitation_hero_video') {
    if (mime !== 'video/mp4' && mime !== 'video/webm') {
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
    if (mime !== 'audio/mpeg') {
      throw new Error('Format musik latar harus MP3.')
    }
    if (sizeBytes > MEDIA_MAX_AUDIO_BYTES) {
      throw new Error('Ukuran berkas audio melebihi batas maksimal 8 MB.')
    }
    return
  }

  if (purpose === 'invitation_asset' && (mime === 'video/webm' || mime === 'video/mp4')) {
    if (sizeBytes > MEDIA_MAX_VIDEO_BYTES) {
      throw new Error('Ukuran video overlay melebihi batas maksimal 30 MB.')
    }
    return
  }

  if (mime !== 'image/webp' && mime !== 'image/jpeg' && mime !== 'image/png') {
    throw new Error('Format gambar harus JPG, PNG, atau WebP.')
  }
  if (sizeBytes > MEDIA_MAX_IMAGE_BYTES) {
    throw new Error('Ukuran gambar melebihi batas maksimal 5 MB setelah kompresi.')
  }
}

async function uploadViaSupabaseFallback(params: {
  bucket: string
  objectPath: string
  blob: Blob
  mimeType: string
  eventId: string
  onProgress?: (percent: number) => void
}): Promise<{ publicUrl: string; objectPath: string }> {
  const supabase = getSupabase()
  params.onProgress?.(45)

  const primary = supabase.storage.from(params.bucket)
  const { error } = await primary.upload(params.objectPath, params.blob, {
    contentType: params.mimeType,
    cacheControl: '31536000',
    upsert: false,
  })

  if (!error) {
    params.onProgress?.(100)
    const { data } = primary.getPublicUrl(params.objectPath)
    return { publicUrl: data.publicUrl, objectPath: params.objectPath }
  }

  // Fallback kompatibilitas bila migrasi bucket `invitation-media` belum di-push pada proyek lama
  // dan berkas berupa gambar WebP/JPEG -> simpan ke folder `welcome/` pada bucket `album-photos`.
  const isImageFallbackable =
    params.bucket === INVITATION_MEDIA_BUCKET &&
    (params.mimeType === 'image/webp' || params.mimeType === 'image/jpeg') &&
    /bucket not found|not found|row-level security/i.test(error.message ?? '')

  if (isImageFallbackable) {
    const ext = extOfMime(params.mimeType)
    const compatPath = `${params.eventId}/welcome/inv-${makeAssetId()}.${ext}`
    const compatBucket = supabase.storage.from('album-photos')
    const compatRes = await compatBucket.upload(compatPath, params.blob, {
      contentType: params.mimeType,
      cacheControl: '31536000',
      upsert: false,
    })
    if (!compatRes.error) {
      params.onProgress?.(100)
      const { data } = compatBucket.getPublicUrl(compatPath)
      return { publicUrl: data.publicUrl, objectPath: compatPath }
    }
  }

  throw new Error(error.message || 'Gagal mengunggah berkas ke penyimpanan media.')
}

/**
 * Mengunggah gambar, video, atau audio melalui jalur S3/R2-ready + fallback Supabase Storage.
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
    const compressed = await compressImageForMedia(file, preset)
    uploadBlob = compressed.blob
    mimeType = compressed.mimeType
    width = compressed.width
    height = compressed.height
    onProgress?.(25)
  }

  validateBeforeUpload(mimeType, uploadBlob.size, purpose, input.maxBytesOverride)

  const supabase = getSupabase()
  let signData: SignResponse | null = null
  let signFunctionMissing = false

  try {
    const { data, error } = await supabase.functions.invoke('sign-media-upload', {
      body: {
        event_id: eventId,
        purpose,
        mime_type: mimeType,
        size_bytes: uploadBlob.size,
        ...(input.currentGalleryCount !== undefined
          ? { current_gallery_count: input.currentGalleryCount }
          : {}),
        ...(input.albumSlug ? { album_slug: input.albumSlug } : {}),
        ...(input.deviceToken ? { device_token: input.deviceToken } : {}),
      },
    })

    if (error) {
      const parsed = await parseEdgeFunctionError(error)
      // Bila fungsi belum di-deploy (404 tanpa kode domain), izinkan fallback Supabase lokal
      if (parsed.status === 404 && !parsed.code) {
        signFunctionMissing = true
      } else {
        throw new Error(parsed.message ?? 'Gagal memverifikasi izin unggah media.')
      }
    } else if (data && typeof data === 'object') {
      signData = data as SignResponse
    }
  } catch (err) {
    if (err instanceof Error && !signFunctionMissing) {
      throw err
    }
  }

  if (signData && !signData.ok) {
    throw new Error(signData.message ?? 'Unggahan media ditolak oleh server.')
  }

  if (signData && signData.ok && signData.mode === 's3_presigned') {
    onProgress?.(30)
    await putWithProgress(signData.upload_url, uploadBlob, signData.content_type, onProgress)
    return {
      publicUrl: signData.public_url,
      objectPath: signData.object_path,
      mode: 's3_presigned',
      mimeType: signData.content_type,
      sizeBytes: uploadBlob.size,
      width,
      height,
    }
  }

  const bucket =
    signData && signData.ok && signData.mode === 'supabase_fallback'
      ? signData.bucket
      : INVITATION_MEDIA_BUCKET
  const objectPath =
    signData && signData.ok && signData.mode === 'supabase_fallback'
      ? signData.object_path
      : `${eventId}/invitation/${makeAssetId()}.${extOfMime(mimeType)}`

  const uploaded = await uploadViaSupabaseFallback({
    bucket,
    objectPath,
    blob: uploadBlob,
    mimeType,
    eventId,
    onProgress,
  })

  return {
    publicUrl: uploaded.publicUrl,
    objectPath: uploaded.objectPath,
    mode: 'supabase_fallback',
    mimeType,
    sizeBytes: uploadBlob.size,
    width,
    height,
  }
}
