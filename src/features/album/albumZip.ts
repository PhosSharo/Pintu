/**
 * Pembuat arsip ZIP murni TypeScript (mode STORE, tanpa dependensi npm).
 *
 * - Dirancang untuk diimpor secara dinamis (`await import('./albumZip')`) HANYA
 *   saat tamu menekan tombol unduh ZIP, sehingga menambah 0 kB ke muatan awal `/a/:slug`.
 * - Menggunakan metode kompresi `0` (STORE) karena foto WebP/JPEG sudah terkompresi,
 *   menjaga penggunaan CPU dan RAM peramban tetap ringan.
 * - Menerapkan CRC-32 IEEE 802.3, Local File Header (`PK\x03\x04`), Central Directory
 *   (`PK\x01\x02`), dan End of Central Directory (`PK\x05\x06`) sesuai spesifikasi PKZIP.
 */
import type { AlbumPhoto } from './types'

const LOCAL_FILE_HEADER_SIG = 0x04034b50
const CENTRAL_DIR_HEADER_SIG = 0x02014b50
const EOCD_SIG = 0x06054b50
const ZIP_VERSION_20 = 20
const ZIP_FLAG_UTF8 = 0x0800
const ZIP_METHOD_STORE = 0

export const MOBILE_ZIP_SAFE_LIMIT = 30

// Tabel pencarian CRC-32 IEEE 802.3 (polinomial terbalik 0xEDB88320).
const CRC32_TABLE = new Uint32Array(256)
for (let i = 0; i < 256; i++) {
  let c = i
  for (let bit = 0; bit < 8; bit++) {
    c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  }
  CRC32_TABLE[i] = c >>> 0
}

/** Menghitung CRC-32 standar (unsigned 32-bit) untuk urutan byte. */
export function crc32(data: Uint8Array): number {
  let crc = 0xffffffff
  for (let i = 0; i < data.length; i++) {
    crc = CRC32_TABLE[(crc ^ data[i]) & 0xff] ^ (crc >>> 8)
  }
  return (crc ^ 0xffffffff) >>> 0
}

export interface ZipStoreEntry {
  name: string
  data: Uint8Array
  modifiedAt?: Date | string | null
}

/** Membersihkan teks bebas menjadi segmen nama berkas aman untuk ZIP lintas OS. */
export function sanitizeZipSegment(raw: string, fallback = 'tamu', maxLen = 40): string {
  const cleaned = raw
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, maxLen)
    .replace(/-+$/g, '')
  return cleaned || fallback
}

/** Menentukan ekstensi berkas gambar yang aman dari path atau tipe MIME. */
export function inferPhotoExtension(storagePath: string, contentType?: string | null): string {
  const mime = (contentType ?? '').toLowerCase()
  if (mime.includes('webp')) return 'webp'
  if (mime.includes('jpeg') || mime.includes('jpg')) return 'jpg'
  if (mime.includes('png')) return 'png'

  const match = storagePath.match(/\.([a-z0-9]+)(?:[?#].*)?$/i)
  const ext = match?.[1]?.toLowerCase()
  if (ext === 'jpeg') return 'jpg'
  if (ext === 'webp' || ext === 'jpg' || ext === 'png') return ext
  return 'webp'
}

/**
 * Membersihkan nama entri ZIP (tanpa slash/traversal) dan menjamin keunikan
 * case-insensitive dalam himpunan `usedNames`.
 */
export function dedupeZipFilename(rawName: string, usedNames: Set<string>): string {
  const leaf = rawName.replace(/[\\/]+/g, '-').replace(/^\.+/, '').trim()
  const safeLeaf = leaf || 'foto.webp'

  const dotIdx = safeLeaf.lastIndexOf('.')
  const hasExt = dotIdx > 0 && dotIdx < safeLeaf.length - 1
  const rawBase = hasExt ? safeLeaf.slice(0, dotIdx) : safeLeaf
  const rawExt = hasExt ? safeLeaf.slice(dotIdx + 1) : ''

  const cleanBase = sanitizeZipSegment(rawBase, 'foto', 72)
  const cleanExt = rawExt ? sanitizeZipSegment(rawExt, 'webp', 8) : ''

  let candidate = cleanExt ? `${cleanBase}.${cleanExt}` : cleanBase
  let suffix = 2
  while (usedNames.has(candidate.toLowerCase())) {
    candidate = cleanExt ? `${cleanBase}-${suffix}.${cleanExt}` : `${cleanBase}-${suffix}`
    suffix += 1
  }

  usedNames.add(candidate.toLowerCase())
  return candidate
}

/** Menyusun nama berkas foto yang rapi di dalam arsip ZIP (mis. `001-andi-pratama.webp`). */
export function buildZipPhotoEntryName(params: {
  index: number
  contributorName: string
  storagePath: string
  contentType?: string | null
}): string {
  const padIndex = String(Math.max(1, Math.floor(params.index))).padStart(3, '0')
  const safeAuthor = sanitizeZipSegment(params.contributorName, 'tamu', 36)
  const ext = inferPhotoExtension(params.storagePath, params.contentType)
  return `${padIndex}-${safeAuthor}.${ext}`
}

function encodeDosDateTime(input?: Date | string | null): { dosTime: number; dosDate: number } {
  const parsed =
    input instanceof Date
      ? input
      : typeof input === 'string' && input.trim()
        ? new Date(input)
        : new Date()
  const d = Number.isNaN(parsed.getTime()) ? new Date() : parsed

  const year = Math.max(1980, Math.min(2107, d.getFullYear()))
  const month = d.getMonth() + 1
  const day = d.getDate()
  const hours = d.getHours()
  const minutes = d.getMinutes()
  const seconds = Math.floor(d.getSeconds() / 2)

  const dosTime = ((hours & 0x1f) << 11) | ((minutes & 0x3f) << 5) | (seconds & 0x1f)
  const dosDate = (((year - 1980) & 0x7f) << 9) | ((month & 0x0f) << 5) | (day & 0x1f)
  return { dosTime, dosDate }
}

function toExactArrayBufferBytes(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  if (
    bytes.buffer instanceof ArrayBuffer &&
    bytes.byteOffset === 0 &&
    bytes.byteLength === bytes.buffer.byteLength
  ) {
    return bytes as Uint8Array<ArrayBuffer>
  }
  const copy = new Uint8Array(new ArrayBuffer(bytes.byteLength))
  copy.set(bytes)
  return copy
}

/**
 * Membangun arsip ZIP mode STORE (tanpa kompresi) sebagai `Uint8Array<ArrayBuffer>`.
 */
export function buildStoreZipBytes(entries: readonly ZipStoreEntry[]): Uint8Array<ArrayBuffer> {
  const encoder = new TextEncoder()
  const usedNames = new Set<string>()

  interface PreparedEntry {
    nameBytes: Uint8Array
    data: Uint8Array
    crc: number
    dosTime: number
    dosDate: number
    localHeaderOffset: number
  }

  const prepared: PreparedEntry[] = []
  let localSectionBytes = 0
  let centralDirBytes = 0

  for (const entry of entries) {
    const uniqueName = dedupeZipFilename(entry.name, usedNames)
    const nameBytes = encoder.encode(uniqueName)
    const crc = crc32(entry.data)
    const { dosTime, dosDate } = encodeDosDateTime(entry.modifiedAt)

    prepared.push({
      nameBytes,
      data: entry.data,
      crc,
      dosTime,
      dosDate,
      localHeaderOffset: localSectionBytes,
    })

    localSectionBytes += 30 + nameBytes.byteLength + entry.data.byteLength
    centralDirBytes += 46 + nameBytes.byteLength
  }

  const totalBytes = localSectionBytes + centralDirBytes + 22
  const buffer = new ArrayBuffer(totalBytes)
  const out = new Uint8Array(buffer)
  const view = new DataView(buffer)

  let offset = 0

  // 1. Local File Headers + payload data mentah (STORE)
  for (const item of prepared) {
    const size = item.data.byteLength
    view.setUint32(offset, LOCAL_FILE_HEADER_SIG, true)
    view.setUint16(offset + 4, ZIP_VERSION_20, true)
    view.setUint16(offset + 6, ZIP_FLAG_UTF8, true)
    view.setUint16(offset + 8, ZIP_METHOD_STORE, true)
    view.setUint16(offset + 10, item.dosTime, true)
    view.setUint16(offset + 12, item.dosDate, true)
    view.setUint32(offset + 14, item.crc, true)
    view.setUint32(offset + 18, size, true)
    view.setUint32(offset + 22, size, true)
    view.setUint16(offset + 26, item.nameBytes.byteLength, true)
    view.setUint16(offset + 28, 0, true)
    offset += 30

    out.set(item.nameBytes, offset)
    offset += item.nameBytes.byteLength

    out.set(item.data, offset)
    offset += size
  }

  const centralDirStart = offset

  // 2. Central Directory File Headers
  for (const item of prepared) {
    const size = item.data.byteLength
    view.setUint32(offset, CENTRAL_DIR_HEADER_SIG, true)
    view.setUint16(offset + 4, ZIP_VERSION_20, true)
    view.setUint16(offset + 6, ZIP_VERSION_20, true)
    view.setUint16(offset + 8, ZIP_FLAG_UTF8, true)
    view.setUint16(offset + 10, ZIP_METHOD_STORE, true)
    view.setUint16(offset + 12, item.dosTime, true)
    view.setUint16(offset + 14, item.dosDate, true)
    view.setUint32(offset + 16, item.crc, true)
    view.setUint32(offset + 20, size, true)
    view.setUint32(offset + 24, size, true)
    view.setUint16(offset + 28, item.nameBytes.byteLength, true)
    view.setUint16(offset + 30, 0, true)
    view.setUint16(offset + 32, 0, true)
    view.setUint16(offset + 34, 0, true)
    view.setUint16(offset + 36, 0, true)
    view.setUint32(offset + 38, 0, true)
    view.setUint32(offset + 42, item.localHeaderOffset, true)
    offset += 46

    out.set(item.nameBytes, offset)
    offset += item.nameBytes.byteLength
  }

  // 3. End of Central Directory Record (EOCD)
  view.setUint32(offset, EOCD_SIG, true)
  view.setUint16(offset + 4, 0, true)
  view.setUint16(offset + 6, 0, true)
  view.setUint16(offset + 8, prepared.length, true)
  view.setUint16(offset + 10, prepared.length, true)
  view.setUint32(offset + 12, centralDirBytes, true)
  view.setUint32(offset + 16, centralDirStart, true)
  view.setUint16(offset + 20, 0, true)

  return out
}

/** Membangun arsip ZIP mode STORE sebagai `Blob` siap unduh. */
export function createStoreZipBlob(entries: readonly ZipStoreEntry[]): Blob {
  const bytes = buildStoreZipBytes(entries)
  return new Blob([toExactArrayBufferBytes(bytes)], { type: 'application/zip' })
}

export interface ZipExportProgress {
  completed: number
  total: number
  failed: number
}

export interface ExportAlbumPhotosAsZipInput {
  photos: readonly AlbumPhoto[]
  resolvePhotoUrl: (photo: AlbumPhoto) => string | null
  zipFilename: string
  signal?: AbortSignal
  concurrency?: number
  onProgress?: (progress: ZipExportProgress) => void
}

export interface ExportAlbumPhotosAsZipResult {
  exportedCount: number
  failedCount: number
  zipFilename: string
}

function createAbortError(): DOMException {
  return new DOMException('Pengunduhan dibatalkan.', 'AbortError')
}

function triggerZipBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.rel = 'noopener'
  document.body.appendChild(link)
  link.click()
  link.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000)
}

/**
 * Mengunduh kumpulan foto dalam batch kecil (`concurrency = 3`), membungkusnya
 * menjadi arsip ZIP mode STORE, lalu memicu unduhan di peramban.
 */
export async function exportAlbumPhotosAsZip({
  photos,
  resolvePhotoUrl,
  zipFilename,
  signal,
  concurrency = 3,
  onProgress,
}: ExportAlbumPhotosAsZipInput): Promise<ExportAlbumPhotosAsZipResult> {
  const total = photos.length
  if (total === 0) {
    throw new Error('Tidak ada foto yang dapat diunduh.')
  }
  if (signal?.aborted) {
    throw createAbortError()
  }

  const workerCount = Math.max(1, Math.min(4, Math.floor(concurrency), total))
  const results: (ZipStoreEntry | null)[] = Array.from({ length: total }, () => null)

  let nextIdx = 0
  let completed = 0
  let failed = 0

  onProgress?.({ completed: 0, total, failed: 0 })

  const runWorker = async () => {
    while (true) {
      if (signal?.aborted) throw createAbortError()
      const current = nextIdx
      if (current >= total) return
      nextIdx += 1

      const photo = photos[current]
      const url = resolvePhotoUrl(photo)
      if (!url) {
        failed += 1
        completed += 1
        onProgress?.({ completed, total, failed })
        continue
      }

      try {
        const res = await fetch(url, {
          signal,
          mode: 'cors',
          credentials: 'omit',
        })
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`)
        }
        const arrBuf = await res.arrayBuffer()
        if (signal?.aborted) throw createAbortError()

        const contentType = res.headers.get('content-type')
        const entryName = buildZipPhotoEntryName({
          index: current + 1,
          contributorName: photo.participantName,
          storagePath: photo.storagePath,
          contentType,
        })

        results[current] = {
          name: entryName,
          data: new Uint8Array(arrBuf),
          modifiedAt: photo.createdAt,
        }
      } catch (err) {
        if (signal?.aborted || (err instanceof DOMException && err.name === 'AbortError')) {
          throw createAbortError()
        }
        failed += 1
      } finally {
        if (!signal?.aborted) {
          completed += 1
          onProgress?.({ completed, total, failed })
        }
      }
    }
  }

  await Promise.all(Array.from({ length: workerCount }, () => runWorker()))

  if (signal?.aborted) {
    throw createAbortError()
  }

  const validEntries = results.filter((entry): entry is ZipStoreEntry => entry !== null)
  if (validEntries.length === 0) {
    throw new Error('Gagal mengunduh berkas foto. Periksa jaringan lalu coba lagi.')
  }

  const cleanZipBase = sanitizeZipSegment(zipFilename.replace(/\.zip$/i, ''), 'album-acara', 64)
  const finalFilename = `${cleanZipBase}.zip`
  const blob = createStoreZipBlob(validEntries)
  triggerZipBlobDownload(blob, finalFilename)

  return {
    exportedCount: validEntries.length,
    failedCount: failed,
    zipFilename: finalFilename,
  }
}
