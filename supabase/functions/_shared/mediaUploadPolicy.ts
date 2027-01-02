// Shared pure validation, R2 key layout, and AWS SigV4 presigner for `sign-media-upload`.
// Zero runtime-specific dependencies (pure Web Crypto API): runs identically in Deno Edge
// Functions and Node/Vitest unit tests.

export const CACHE_CONTROL_IMMUTABLE = 'public, max-age=31536000, immutable'
export const DEFAULT_MEDIA_PUBLIC_BASE_URL = 'https://media.neromoments.com'

export const ALLOWED_IMAGE_MIMES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/avif',
])

export const ALLOWED_AUDIO_MIMES = new Set([
  'audio/mpeg',
  'audio/mp4',
  'audio/ogg',
])

export const ALLOWED_VIDEO_MIMES = new Set([
  'video/mp4',
  'video/webm',
])

export const MAX_IMAGE_BYTES = 5 * 1024 * 1024 // 5 MB
export const MAX_OG_THUMBNAIL_BYTES = 250 * 1024 // 250 KB (batas aman crawler WhatsApp og:image)
export const MAX_AUDIO_BYTES = 15 * 1024 * 1024 // 15 MB
export const MAX_VIDEO_BYTES = 50 * 1024 * 1024 // 50 MB
/** Video latar sampul ambient dijaga ringan agar cepat termuat di ponsel tamu. */
export const MAX_HERO_VIDEO_BYTES = 12 * 1024 * 1024 // 12 MB

export type MediaCategory = 'image' | 'audio' | 'video'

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

export const VALID_MEDIA_PURPOSES = new Set<MediaPurpose>([
  'invitation_cover',
  'invitation_og_thumbnail',
  'invitation_preloader',
  'invitation_couple',
  'invitation_gallery',
  'invitation_story',
  'invitation_qris',
  'invitation_asset',
  'invitation_video',
  'invitation_hero_video',
  'invitation_audio',
  'album_photo',
  'album_thumb',
  'album_cover',
  'welcome_backdrop',
])

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function normalizeMediaMime(raw: string | null | undefined): string {
  const clean = (raw ?? '').split(';')[0].trim().toLowerCase()
  if (clean === 'image/jpg') return 'image/jpeg'
  if (clean === 'audio/mp3') return 'audio/mpeg'
  if (clean === 'audio/m4a' || clean === 'audio/x-m4a') return 'audio/mp4'
  return clean
}

export function mediaCategoryOf(mime: string): MediaCategory | null {
  if (ALLOWED_IMAGE_MIMES.has(mime)) return 'image'
  if (ALLOWED_AUDIO_MIMES.has(mime)) return 'audio'
  if (ALLOWED_VIDEO_MIMES.has(mime)) return 'video'
  return null
}

export function extFromMediaMime(mime: string): string {
  switch (mime) {
    case 'image/webp':
      return 'webp'
    case 'image/jpeg':
      return 'jpg'
    case 'image/png':
      return 'png'
    case 'image/avif':
      return 'avif'
    case 'audio/mpeg':
      return 'mp3'
    case 'audio/mp4':
      return 'm4a'
    case 'audio/ogg':
      return 'ogg'
    case 'video/mp4':
      return 'mp4'
    case 'video/webm':
      return 'webm'
    default:
      return 'bin'
  }
}

export function maxBytesForPurposeAndCategory(
  purpose: MediaPurpose,
  category: MediaCategory,
): number {
  if (purpose === 'invitation_og_thumbnail') {
    return MAX_OG_THUMBNAIL_BYTES
  }
  if (purpose === 'invitation_hero_video') {
    return Math.min(MAX_VIDEO_BYTES, MAX_HERO_VIDEO_BYTES)
  }
  if (category === 'video') return MAX_VIDEO_BYTES
  if (category === 'audio') return MAX_AUDIO_BYTES
  return MAX_IMAGE_BYTES
}

export type MediaValidationResult =
  | {
      ok: true
      purpose: MediaPurpose
      mimeType: string
      category: MediaCategory
      ext: string
      sizeBytes: number
      maxBytes: number
    }
  | {
      ok: false
      status: 400
      code: string
      message: string
    }

export function validateMediaUploadRequest(input: {
  purpose?: string | null
  mimeType?: string | null
  sizeBytes?: unknown
}): MediaValidationResult {
  const rawPurpose = (input.purpose ?? '').trim() as MediaPurpose
  if (!rawPurpose || !VALID_MEDIA_PURPOSES.has(rawPurpose)) {
    return {
      ok: false,
      status: 400,
      code: 'invalid_purpose',
      message: 'Tujuan unggah media tidak dikenali.',
    }
  }

  const mimeType = normalizeMediaMime(input.mimeType)
  const category = mediaCategoryOf(mimeType)
  if (!category) {
    return {
      ok: false,
      status: 400,
      code: 'unsupported_mime',
      message:
        'Format berkas tidak didukung. Gunakan JPG, PNG, WebP, AVIF, MP3, M4A, OGG, MP4, atau WebM.',
    }
  }

  if (rawPurpose === 'invitation_og_thumbnail' && mimeType !== 'image/jpeg') {
    return {
      ok: false,
      status: 400,
      code: 'mime_mismatch',
      message: 'Thumbnail pratinjau WhatsApp (OG image) wajib berformat JPEG (.jpg).',
    }
  }
  if (rawPurpose === 'invitation_video' && category !== 'video') {
    return {
      ok: false,
      status: 400,
      code: 'mime_mismatch',
      message: 'Unggahan video harus berformat MP4 atau WebM.',
    }
  }
  if (rawPurpose === 'invitation_hero_video' && category !== 'video') {
    return {
      ok: false,
      status: 400,
      code: 'mime_mismatch',
      message: 'Video latar sampul harus berformat MP4 atau WebM.',
    }
  }
  if (rawPurpose === 'invitation_audio' && category !== 'audio') {
    return {
      ok: false,
      status: 400,
      code: 'mime_mismatch',
      message: 'Unggahan musik latar harus berformat MP3, M4A (MP4 audio), atau OGG.',
    }
  }
  if (rawPurpose === 'invitation_asset' && category === 'audio') {
    return {
      ok: false,
      status: 400,
      code: 'mime_mismatch',
      message: 'Aset visual template harus berupa gambar atau video WebM/MP4.',
    }
  }
  if (
    rawPurpose !== 'invitation_video' &&
    rawPurpose !== 'invitation_hero_video' &&
    rawPurpose !== 'invitation_audio' &&
    rawPurpose !== 'invitation_asset' &&
    category !== 'image'
  ) {
    return {
      ok: false,
      status: 400,
      code: 'mime_mismatch',
      message: 'Berkas harus berupa gambar (JPG, PNG, WebP, atau AVIF).',
    }
  }

  const rawSize = Number(input.sizeBytes)
  const maxBytes = maxBytesForPurposeAndCategory(rawPurpose, category)
  if (!Number.isFinite(rawSize) || !Number.isInteger(rawSize) || rawSize <= 0) {
    return {
      ok: false,
      status: 400,
      code: 'invalid_size',
      message: 'Ukuran berkas (Content-Length) wajib berupa angka bulat positif.',
    }
  }
  if (rawSize > maxBytes) {
    const limitLabel =
      maxBytes < 1024 * 1024
        ? `${Math.round(maxBytes / 1024)} KB`
        : `${Math.round(maxBytes / (1024 * 1024))} MB`
    return {
      ok: false,
      status: 400,
      code: 'file_too_large',
      message: `Ukuran berkas melebihi batas maksimal ${limitLabel}.`,
    }
  }

  return {
    ok: true,
    purpose: rawPurpose,
    mimeType,
    category,
    ext: extFromMediaMime(mimeType),
    sizeBytes: rawSize,
    maxBytes,
  }
}

export function purposeFolder(purpose: MediaPurpose): string {
  switch (purpose) {
    case 'invitation_cover':
      return 'invitation/cover'
    case 'invitation_og_thumbnail':
      return 'invitation/og'
    case 'invitation_preloader':
      return 'invitation/preloader'
    case 'invitation_couple':
      return 'invitation/couple'
    case 'invitation_gallery':
      return 'invitation/gallery'
    case 'invitation_story':
      return 'invitation/story'
    case 'invitation_qris':
      return 'invitation/qris'
    case 'invitation_asset':
      return 'invitation/assets'
    case 'invitation_video':
      return 'invitation/video'
    case 'invitation_hero_video':
      return 'invitation/hero-video'
    case 'invitation_audio':
      return 'invitation/audio'
    case 'album_photo':
      return 'album'
    case 'album_thumb':
      return 'album/thumbs'
    case 'album_cover':
      return 'album/cover'
    case 'welcome_backdrop':
      return 'welcome'
  }
}

/**
 * Membangun key objek R2 deterministik dan aman di bawah `events/{eventId}/...`.
 */
export function buildR2ObjectKey(params: {
  eventId: string
  purpose: MediaPurpose
  fileId: string
  ext: string
}): string {
  const cleanEventId = params.eventId.trim()
  const cleanFileId = params.fileId.trim()
  if (!UUID_RE.test(cleanEventId)) {
    throw new Error('ID acara tidak valid untuk key R2.')
  }
  if (!/^[A-Za-z0-9_-]{8,64}$/.test(cleanFileId)) {
    throw new Error('ID berkas tidak valid untuk key R2.')
  }
  const cleanExt = params.ext.trim().toLowerCase().replace(/[^a-z0-9]/g, '') || 'bin'
  return `events/${cleanEventId}/${purposeFolder(params.purpose)}/${cleanFileId}.${cleanExt}`
}

/* ------------------------ AWS SigV4 (Web Crypto API) ------------------------ */

const encoder = new TextEncoder()

function toHex(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer)
  let out = ''
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, '0')
  }
  return out
}

async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(input))
  return toHex(digest)
}

async function hmacRaw(key: ArrayBuffer | Uint8Array, data: string): Promise<ArrayBuffer> {
  const keyBytes = key instanceof Uint8Array ? new Uint8Array(key) : new Uint8Array(key)
  const cryptoKey = await crypto.subtle.importKey(
    'raw',
    keyBytes,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  return crypto.subtle.sign('HMAC', cryptoKey, encoder.encode(data))
}

function rfc3986Encode(str: string): string {
  return encodeURIComponent(str).replace(
    /[!'()*]/g,
    (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`,
  )
}

function formatAmzDates(now: Date): { amzDate: string; dateStamp: string } {
  const pad = (n: number) => String(n).padStart(2, '0')
  const y = now.getUTCFullYear()
  const m = pad(now.getUTCMonth() + 1)
  const d = pad(now.getUTCDate())
  const hh = pad(now.getUTCHours())
  const mm = pad(now.getUTCMinutes())
  const ss = pad(now.getUTCSeconds())
  return {
    dateStamp: `${y}${m}${d}`,
    amzDate: `${y}${m}${d}T${hh}${mm}${ss}Z`,
  }
}

export interface PresignedPutParams {
  endpoint: string
  bucket: string
  accessKeyId: string
  secretAccessKey: string
  region: string
  objectKey: string
  contentType: string
  contentLength: number
  cacheControl?: string
  expiresSeconds?: number
  now?: Date
}

export interface PresignedPutResult {
  uploadUrl: string
  signedHeaders: string
  cacheControl: string
  requiredHeaders: {
    'Content-Type': string
    'Cache-Control': string
  }
}

/**
 * Menandatangani presigned PUT URL AWS SigV4 untuk Cloudflare R2 sambil mengikat:
 * - `Cache-Control` (bawaan `public, max-age=31536000, immutable`)
 * - `Content-Length` (mencegah penyalahgunaan unggahan melebihi ukuran yang divalidasi)
 * - `Content-Type` (mengunci MIME yang divalidasi)
 * - `Host`
 */
export async function createPresignedR2PutUrl(
  params: PresignedPutParams,
): Promise<PresignedPutResult> {
  const expires = params.expiresSeconds ?? 300
  const cacheControl = (params.cacheControl ?? CACHE_CONTROL_IMMUTABLE).trim()
  const contentType = params.contentType.trim()
  const contentLength = Math.trunc(params.contentLength)
  if (!Number.isFinite(contentLength) || contentLength <= 0) {
    throw new Error('Content-Length tidak valid untuk presigned PUT.')
  }

  const endpointUrl = new URL(params.endpoint)
  const basePath = endpointUrl.pathname.replace(/\/+$/, '')
  const encodedKey = params.objectKey
    .split('/')
    .filter(Boolean)
    .map((seg) => rfc3986Encode(seg))
    .join('/')
  const canonicalUri = `${basePath}/${rfc3986Encode(params.bucket)}/${encodedKey}`

  const { amzDate, dateStamp } = formatAmzDates(params.now ?? new Date())
  const credentialScope = `${dateStamp}/${params.region}/s3/aws4_request`

  // Header bertanda tangan wajib huruf kecil & terurut alfabetis sesuai spesifikasi AWS SigV4.
  const signedHeaders = 'cache-control;content-length;content-type;host'

  const queryEntries: [string, string][] = [
    ['X-Amz-Algorithm', 'AWS4-HMAC-SHA256'],
    ['X-Amz-Credential', `${params.accessKeyId}/${credentialScope}`],
    ['X-Amz-Date', amzDate],
    ['X-Amz-Expires', String(expires)],
    ['X-Amz-SignedHeaders', signedHeaders],
  ]

  const canonicalQuery = queryEntries
    .map(([k, v]) => `${rfc3986Encode(k)}=${rfc3986Encode(v)}`)
    .sort()
    .join('&')

  const canonicalHeaders =
    `cache-control:${cacheControl}\n` +
    `content-length:${contentLength}\n` +
    `content-type:${contentType}\n` +
    `host:${endpointUrl.host}\n`

  const canonicalRequest = [
    'PUT',
    canonicalUri,
    canonicalQuery,
    canonicalHeaders,
    signedHeaders,
    'UNSIGNED-PAYLOAD',
  ].join('\n')

  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    await sha256Hex(canonicalRequest),
  ].join('\n')

  const kDate = await hmacRaw(encoder.encode(`AWS4${params.secretAccessKey}`), dateStamp)
  const kRegion = await hmacRaw(kDate, params.region)
  const kService = await hmacRaw(kRegion, 's3')
  const kSigning = await hmacRaw(kService, 'aws4_request')
  const signature = toHex(await hmacRaw(kSigning, stringToSign))

  return {
    uploadUrl: `${endpointUrl.origin}${canonicalUri}?${canonicalQuery}&X-Amz-Signature=${signature}`,
    signedHeaders,
    cacheControl,
    requiredHeaders: {
      'Content-Type': contentType,
      'Cache-Control': cacheControl,
    },
  }
}
