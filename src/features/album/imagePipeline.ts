/**
 * Pipeline pemrosesan gambar sisi klien untuk Album Acara (murni Canvas/Web API).
 *
 * - Tanpa dependensi npm tambahan.
 * - Menghormati orientasi EXIF secara otomatis (`createImageBitmap` dengan
 *   `imageOrientation: 'from-image'` + fallback `HTMLImageElement`).
 * - Memakai tabel pencarian (LUT 256 entri) agar pewarnaan film konsisten di
 *   semua peramban ponsel (termasuk iOS Safari) dan tetap cepat pada perangkat
 *   kelas menengah.
 * - Langsung membebaskan `ImageBitmap`, URL objek, dan buffer kanvas agar tidak
 *   memicu lonjakan memori saat unggah beruntun di Safari ponsel.
 */
import type { AlbumImageExt } from '../../data/albumStorage'
import type {
  AlbumFilmPreset,
  AlbumFilterId,
  ProcessedAlbumCover,
  ProcessedAlbumPhoto,
} from './types'

export const ALBUM_DISPLAY_MAX_EDGE = 1800
export const ALBUM_THUMB_MAX_EDGE = 400
export const ALBUM_COVER_MAX_EDGE = 1600

const DISPLAY_WEBP_QUALITY = 0.82
const DISPLAY_JPEG_QUALITY = 0.84
const THUMB_WEBP_QUALITY = 0.72
const THUMB_JPEG_QUALITY = 0.78
const COVER_WEBP_QUALITY = 0.84
const COVER_JPEG_QUALITY = 0.86

function clampByte(v: number): number {
  if (v <= 0) return 0
  if (v >= 255) return 255
  return Math.round(v)
}

function softSCurve(n: number, strength: number): number {
  return n - strength * Math.sin(2 * Math.PI * n)
}

// ------------------------------------------------------------------ LUT FILM
const WARM_R_LUT = new Uint8ClampedArray(256)
const WARM_G_LUT = new Uint8ClampedArray(256)
const WARM_B_LUT = new Uint8ClampedArray(256)

const MONO_LUT = new Uint8ClampedArray(256)

const NIGHT_TONE_LUT = new Uint8ClampedArray(256)
const NIGHT_R_OFFSET = new Int8Array(256)
const NIGHT_G_OFFSET = new Int8Array(256)
const NIGHT_B_OFFSET = new Int8Array(256)

for (let i = 0; i < 256; i++) {
  const n = i / 255
  const shadowWeight = (1 - n) * (1 - n)
  const highlightWeight = n * n

  // Hangat: bayangan terangkat lembut + sorotan keemasan tipis ala film Kodak
  const warmBase = softSCurve(n, 0.022) * 255 + 6.5 * shadowWeight
  WARM_R_LUT[i] = clampByte(warmBase + 6.5 * n + 2 * shadowWeight)
  WARM_G_LUT[i] = clampByte(warmBase + 2 * n + 1 * shadowWeight)
  WARM_B_LUT[i] = clampByte(warmBase - 7.5 * n + 2.5 * shadowWeight)

  // Monokrom: hitam putih editorial tajam dengan kontras midtone seimbang
  const monoVal = softSCurve(n, 0.042) * 255 + 4 * shadowWeight
  MONO_LUT[i] = clampByte(monoVal)

  // Malam: pemulihan bayangan halus + split-tone sejuk (bayangan) & tungsten (sorotan)
  const nightLift = n + 0.032 * shadowWeight * n * 4
  NIGHT_TONE_LUT[i] = clampByte(softSCurve(Math.min(1, nightLift), 0.024) * 255)
  NIGHT_R_OFFSET[i] = Math.round(-7 * shadowWeight + 8 * highlightWeight)
  NIGHT_G_OFFSET[i] = Math.round(-1 * shadowWeight + 3 * highlightWeight)
  NIGHT_B_OFFSET[i] = Math.round(9 * shadowWeight - 6 * highlightWeight)
}

function applyWarmGrade(ctx: CanvasRenderingContext2D, width: number, height: number): void {
  const imageData = ctx.getImageData(0, 0, width, height)
  const data = imageData.data
  for (let i = 0; i < data.length; i += 4) {
    data[i] = WARM_R_LUT[data[i]]
    data[i + 1] = WARM_G_LUT[data[i + 1]]
    data[i + 2] = WARM_B_LUT[data[i + 2]]
  }
  ctx.putImageData(imageData, 0, 0)
}

function applyMonoGrade(ctx: CanvasRenderingContext2D, width: number, height: number): void {
  const imageData = ctx.getImageData(0, 0, width, height)
  const data = imageData.data
  for (let i = 0; i < data.length; i += 4) {
    // Bobot luminans yang ramah terhadap warna kulit
    const luma = (84 * data[i] + 144 * data[i + 1] + 28 * data[i + 2]) >> 8
    const graded = MONO_LUT[luma]
    data[i] = graded
    data[i + 1] = graded
    data[i + 2] = graded
  }
  ctx.putImageData(imageData, 0, 0)
}

function applyNightGrade(ctx: CanvasRenderingContext2D, width: number, height: number): void {
  const imageData = ctx.getImageData(0, 0, width, height)
  const data = imageData.data
  for (let i = 0; i < data.length; i += 4) {
    const r = NIGHT_TONE_LUT[data[i]]
    const g = NIGHT_TONE_LUT[data[i + 1]]
    const b = NIGHT_TONE_LUT[data[i + 2]]
    const luma = (77 * r + 150 * g + 29 * b) >> 8
    data[i] = clampByte(r + NIGHT_R_OFFSET[luma])
    data[i + 1] = clampByte(g + NIGHT_G_OFFSET[luma])
    data[i + 2] = clampByte(b + NIGHT_B_OFFSET[luma])
  }
  ctx.putImageData(imageData, 0, 0)
}

/** 4 preset film editorial terkurasi untuk Album Acara. */
export const ALBUM_FILM_PRESETS: readonly AlbumFilmPreset[] = [
  {
    id: 'original',
    label: 'Asli',
    description: 'Warna natural apa adanya tanpa filter tambahan',
    cssFilter: 'none',
    applyCanvasGrade: () => undefined,
  },
  {
    id: 'warm',
    label: 'Hangat',
    description: 'Sorotan hangat lembut dengan bayangan ringan ala film klasik',
    cssFilter: 'contrast(1.04) saturate(1.08) sepia(0.14) brightness(1.02)',
    applyCanvasGrade: applyWarmGrade,
  },
  {
    id: 'mono',
    label: 'Monokrom',
    description: 'Hitam putih editorial bersih dengan kontras midtone seimbang',
    cssFilter: 'grayscale(1) contrast(1.12) brightness(1.02)',
    applyCanvasGrade: applyMonoGrade,
  },
  {
    id: 'night',
    label: 'Malam',
    description: 'Bayangan sejuk dan cahaya hangat yang pas untuk ruang resepsi malam',
    cssFilter: 'contrast(1.08) saturate(0.94) brightness(1.03) hue-rotate(-4deg)',
    applyCanvasGrade: applyNightGrade,
  },
] as const

const PRESET_BY_ID: Record<AlbumFilterId, AlbumFilmPreset> = {
  original: ALBUM_FILM_PRESETS[0],
  warm: ALBUM_FILM_PRESETS[1],
  mono: ALBUM_FILM_PRESETS[2],
  night: ALBUM_FILM_PRESETS[3],
}

export function getAlbumFilmPreset(filterId: AlbumFilterId): AlbumFilmPreset {
  return PRESET_BY_ID[filterId] ?? PRESET_BY_ID.original
}

/** Menghitung dimensi baru tanpa pernah memperbesar gambar asli. */
export function computeScaledDimensions(
  srcWidth: number,
  srcHeight: number,
  maxEdge: number,
): { width: number; height: number } {
  if (srcWidth <= 0 || srcHeight <= 0) {
    throw new Error('Dimensi gambar tidak valid.')
  }
  const longest = Math.max(srcWidth, srcHeight)
  if (longest <= maxEdge) {
    return { width: Math.round(srcWidth), height: Math.round(srcHeight) }
  }
  const scale = maxEdge / longest
  return {
    width: Math.max(1, Math.round(srcWidth * scale)),
    height: Math.max(1, Math.round(srcHeight * scale)),
  }
}

// ------------------------------------------------------------ UTILITAS CANVAS
interface DecodedSource {
  source: CanvasImageSource
  width: number
  height: number
  release: () => void
}

function isVideoElement(input: Blob | File | HTMLVideoElement): input is HTMLVideoElement {
  return typeof input === 'object' && input !== null && 'videoWidth' in input && 'videoHeight' in input
}

async function decodeImageElement(blob: Blob): Promise<DecodedSource> {
  const objectUrl = URL.createObjectURL(blob)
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

async function decodeSource(input: Blob | File | HTMLVideoElement): Promise<DecodedSource> {
  if (isVideoElement(input)) {
    const width = input.videoWidth
    const height = input.videoHeight
    if (width <= 0 || height <= 0) {
      throw new Error('Kamera belum siap. Tunggu sebentar lalu coba ambil foto lagi.')
    }
    return {
      source: input,
      width,
      height,
      release: () => undefined,
    }
  }

  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(input, { imageOrientation: 'from-image' })
      if (bitmap.width > 0 && bitmap.height > 0) {
        let released = false
        return {
          source: bitmap,
          width: bitmap.width,
          height: bitmap.height,
          release: () => {
            if (released) return
            released = true
            bitmap.close()
          },
        }
      }
      bitmap.close()
    } catch {
      // Lanjut ke fallback HTMLImageElement jika browser menolak opsi atau format.
    }
  }

  return decodeImageElement(input)
}

function createCanvas(width: number, height: number): {
  canvas: HTMLCanvasElement
  ctx: CanvasRenderingContext2D
} {
  if (typeof document === 'undefined') {
    throw new Error('Pemrosesan gambar hanya dapat dijalankan di peramban.')
  }
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) {
    canvas.width = 0
    canvas.height = 0
    throw new Error('Perangkat tidak mendukung pemrosesan kanvas 2D.')
  }
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  return { canvas, ctx }
}

function releaseCanvas(canvas: HTMLCanvasElement): void {
  canvas.width = 0
  canvas.height = 0
}

function canvasToBlob(
  canvas: HTMLCanvasElement,
  mimeType: 'image/webp' | 'image/jpeg',
  quality: number,
): Promise<Blob | null> {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), mimeType, quality)
  })
}

async function encodePreferredFormat(
  canvas: HTMLCanvasElement,
  webpQuality: number,
  jpegQuality: number,
  forcedFormat?: { ext: AlbumImageExt; contentType: 'image/webp' | 'image/jpeg' },
): Promise<{ blob: Blob; ext: AlbumImageExt; contentType: 'image/webp' | 'image/jpeg' }> {
  if (forcedFormat) {
    const quality = forcedFormat.ext === 'webp' ? webpQuality : jpegQuality
    const blob = await canvasToBlob(canvas, forcedFormat.contentType, quality)
    if (!blob) {
      throw new Error('Gagal mengompresi gambar di perangkat ini.')
    }
    return { blob, ext: forcedFormat.ext, contentType: forcedFormat.contentType }
  }

  const webpBlob = await canvasToBlob(canvas, 'image/webp', webpQuality)
  if (webpBlob && webpBlob.type === 'image/webp') {
    return { blob: webpBlob, ext: 'webp', contentType: 'image/webp' }
  }

  const jpegBlob = await canvasToBlob(canvas, 'image/jpeg', jpegQuality)
  if (!jpegBlob) {
    throw new Error('Gagal mengompresi gambar di perangkat ini.')
  }
  return { blob: jpegBlob, ext: 'jpg', contentType: 'image/jpeg' }
}

/**
 * Memproses foto dari kamera (`HTMLVideoElement`) atau galeri (`File`/`Blob`):
 * 1. Menghormati orientasi EXIF.
 * 2. Mengecilkan ke sisi terpanjang maks 1800px & membakar preset film editorial.
 * 3. Menghasilkan thumbnail maks 400px dari kanvas yang sudah diwarnai.
 * 4. Mengompresi ke WebP (otomatis jatuh ke JPEG bila browser belum mendukung WebP).
 */
export async function processAlbumPhoto(
  input: Blob | File | HTMLVideoElement,
  filterId: AlbumFilterId,
): Promise<ProcessedAlbumPhoto> {
  const preset = getAlbumFilmPreset(filterId)
  const decoded = await decodeSource(input)

  let displayCanvas: HTMLCanvasElement | null = null
  let thumbCanvas: HTMLCanvasElement | null = null

  try {
    const displaySize = computeScaledDimensions(
      decoded.width,
      decoded.height,
      ALBUM_DISPLAY_MAX_EDGE,
    )
    const display = createCanvas(displaySize.width, displaySize.height)
    displayCanvas = display.canvas
    display.ctx.drawImage(decoded.source, 0, 0, displaySize.width, displaySize.height)

    // Bebaskan sumber asli secepat mungkin sebelum proses piksel dan encoding.
    decoded.release()

    if (preset.id !== 'original') {
      preset.applyCanvasGrade(display.ctx, displaySize.width, displaySize.height)
    }

    const displayEncoded = await encodePreferredFormat(
      display.canvas,
      DISPLAY_WEBP_QUALITY,
      DISPLAY_JPEG_QUALITY,
    )

    const thumbSize = computeScaledDimensions(
      displaySize.width,
      displaySize.height,
      ALBUM_THUMB_MAX_EDGE,
    )
    const thumb = createCanvas(thumbSize.width, thumbSize.height)
    thumbCanvas = thumb.canvas
    thumb.ctx.drawImage(display.canvas, 0, 0, thumbSize.width, thumbSize.height)

    const thumbEncoded = await encodePreferredFormat(
      thumb.canvas,
      THUMB_WEBP_QUALITY,
      THUMB_JPEG_QUALITY,
      { ext: displayEncoded.ext, contentType: displayEncoded.contentType },
    )

    return {
      displayBlob: displayEncoded.blob,
      thumbBlob: thumbEncoded.blob,
      width: displaySize.width,
      height: displaySize.height,
      sizeBytes: displayEncoded.blob.size,
      ext: displayEncoded.ext,
      contentType: displayEncoded.contentType,
    }
  } finally {
    decoded.release()
    if (displayCanvas) releaseCanvas(displayCanvas)
    if (thumbCanvas) releaseCanvas(thumbCanvas)
  }
}

/**
 * Memproses foto sampul album untuk host (sisi terpanjang maks 1600px, WebP/JPEG).
 */
export async function processAlbumCover(file: File): Promise<ProcessedAlbumCover> {
  const decoded = await decodeSource(file)
  let coverCanvas: HTMLCanvasElement | null = null

  try {
    const coverSize = computeScaledDimensions(
      decoded.width,
      decoded.height,
      ALBUM_COVER_MAX_EDGE,
    )
    const cover = createCanvas(coverSize.width, coverSize.height)
    coverCanvas = cover.canvas
    cover.ctx.drawImage(decoded.source, 0, 0, coverSize.width, coverSize.height)

    decoded.release()

    const encoded = await encodePreferredFormat(
      cover.canvas,
      COVER_WEBP_QUALITY,
      COVER_JPEG_QUALITY,
    )

    return {
      blob: encoded.blob,
      width: coverSize.width,
      height: coverSize.height,
      sizeBytes: encoded.blob.size,
      ext: encoded.ext,
      contentType: encoded.contentType,
    }
  } finally {
    decoded.release()
    if (coverCanvas) releaseCanvas(coverCanvas)
  }
}
