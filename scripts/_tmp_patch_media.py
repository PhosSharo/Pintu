from pathlib import Path

p = Path("src/lib/mediaStorage.ts")
t = p.read_text(encoding="utf-8")

old_input = """  /** Callback progres 0..100. */
  onProgress?: (percent: number) => void
}
"""
new_input = """  /** Callback progres 0..100. */
  onProgress?: (percent: number) => void
  /** Lewati kompresi WebP Studio (mis. thumbnail JPEG WhatsApp yang sudah dikompres). */
  skipClientCompression?: boolean
}
"""
if old_input not in t:
    raise SystemExit("UploadMediaInput block not found")
t = t.replace(old_input, new_input, 1)

old_compress = '''export async function compressImageForMedia(
  file: File,
  opts?: { maxEdge?: number; quality?: number },
): Promise<{ blob: Blob; mimeType: 'image/webp' | 'image/jpeg'; width: number; height: number }> {
'''

new_compress = '''export const WA_THUMBNAIL_MAX_EDGE = 1080
export const WA_THUMBNAIL_MAX_BYTES = 220 * 1024
export const WA_THUMBNAIL_FILL = '#FAF8F5'
const WA_THUMBNAIL_QUALITIES = [0.84, 0.74, 0.65] as const

/**
 * Kompresi ringan khusus thumbnail pratinjau WhatsApp:
 * JPEG, sisi terpanjang maks 1080px, latar transparan diisi #FAF8F5, target <= 220 KB.
 */
export async function compressWaThumbnail(file: File): Promise<Blob> {
  const decoded = await decodeImageForCompression(file)
  let canvas: HTMLCanvasElement | null = null
  try {
    const scaled = computeScaledDimensions(decoded.width, decoded.height, WA_THUMBNAIL_MAX_EDGE)
    canvas = document.createElement('canvas')
    canvas.width = scaled.width
    canvas.height = scaled.height
    const ctx = canvas.getContext('2d')
    if (!ctx) {
      throw new Error('Perangkat tidak mendukung pemrosesan kanvas gambar.')
    }
    ctx.imageSmoothingEnabled = true
    ctx.imageSmoothingQuality = 'high'
    ctx.fillStyle = WA_THUMBNAIL_FILL
    ctx.fillRect(0, 0, scaled.width, scaled.height)
    ctx.drawImage(decoded.source, 0, 0, scaled.width, scaled.height)
    decoded.release()

    let chosen: Blob | null = null
    for (const quality of WA_THUMBNAIL_QUALITIES) {
      const blob = await canvasToBlobAsync(canvas, 'image/jpeg', quality)
      if (!blob) continue
      chosen = blob
      if (blob.size <= WA_THUMBNAIL_MAX_BYTES) break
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
'''

if old_compress not in t:
    raise SystemExit("compressImageForMedia not found")
t = t.replace(old_compress, new_compress, 1)

old_upload = """  if (isImageInput) {
    onProgress?.(12)
    const preset = resolveMediaImagePreset(purpose)
    const compressed = await compressImageForMedia(file, preset)
"""
new_upload = """  if (isImageInput && !input.skipClientCompression) {
    onProgress?.(12)
    const preset = resolveMediaImagePreset(purpose)
    const compressed = await compressImageForMedia(file, preset)
"""
if old_upload not in t:
    raise SystemExit("upload compress branch not found")
t = t.replace(old_upload, new_upload, 1)

p.write_text(t, encoding="utf-8")
print("mediaStorage.ts patched")
