/**
 * Helper murni tata letak dinding Polaroid proyektor (`/a/:slug/layar`):
 * - Penempatan grid terjitter deterministik (6 kolom × 5 baris, maksimal 30 Polaroid)
 *   yang memancarkan foto dari tengah ke tepi secara seimbang.
 * - Koordinat jitter `(x, y)` dan sudut putar `[-8deg, +8deg]` selalu diturunkan secara
 *   deterministik dari hash `photo.id`.
 * - Menjaga stabilitas posisi (`zero layout jump`) saat foto baru masuk lewat polling.
 * - Pembentuk URL deep-link per foto (`/a/<slug>?photo=<id>`) untuk QR unduh di Spotlight.
 */
import { normalizeAlbumSlug } from './slug'

export const ALBUM_WALL_MAX_PHOTOS = 30
export const ALBUM_WALL_COLS = 6
export const ALBUM_WALL_ROWS = 5

/**
 * Urutan sel dari pusat ke luar (6 kolom × 5 baris = 30 sel) agar 1–12 foto tampak
 * seimbang di tengah layar (tidak menumpuk di pojok kiri atas), sedangkan 25–30 foto
 * memenuhi seluruh papan secara organik dengan tumpang-tindih lembut ala papan Polaroid.
 */
const BALANCED_CELL_ORDER: readonly number[] = [
  // Cincin 1: fokus tengah (6 sel)
  14, 15, 8, 21, 9, 20,
  // Cincin 2: sebaran tengah-luar (10 sel)
  13, 16, 7, 22, 10, 19, 2, 27, 3, 26,
  // Cincin 3: sayap tepi (10 sel)
  12, 17, 6, 23, 11, 18, 1, 28, 4, 25,
  // Cincin 4: empat sudut (4 sel)
  0, 29, 5, 24,
]

export interface PolaroidWallSlot<T extends { id: string }> {
  photo: T
  cellIndex: number
  /** Persentase horizontal titik tengah kartu di papan (9.5–90.5). */
  xPct: number
  /** Persentase vertikal titik tengah kartu di papan (13–87). */
  yPct: number
  /** Sudut rotasi deterministik dalam derajat (-8 s.d. +8). */
  rotationDeg: number
  /** Urutan tumpukan: foto lebih baru berada lebih atas. */
  zIndex: number
}

export interface PolaroidWallLayoutOptions {
  /** Batas maksimal kartu Polaroid yang dirender (default 30, selalu dijepit <= 30). */
  maxItems?: number
  /**
   * Peta `photo.id -> cellIndex` dari siklus render sebelumnya agar foto lama tidak
   * pernah bergeser/melompat ketika foto baru tiba via polling (termasuk saat >= 30 foto).
   */
  previousCellById?: ReadonlyMap<string, number>
}

function round2(n: number): number {
  return Math.round(n * 100) / 100
}

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n))
}

/** Hash FNV-1a 32-bit deterministik dari ID foto. */
export function hashPhotoId(id: string): number {
  let h = 0x811c9dc5
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return h >>> 0
}

function nextXorShift32(state: number): number {
  let x = (state || 0x9e3779b9) >>> 0
  x ^= (x << 13) >>> 0
  x ^= x >>> 17
  x ^= (x << 5) >>> 0
  return x >>> 0
}

/** Menghasilkan jitter `(dx, dy)` dan rotasi `[-8, +8]` murni dari hash `photo.id`. */
export function computePolaroidPhotoJitter(photoId: string): {
  jitterXPct: number
  jitterYPct: number
  rotationDeg: number
} {
  const s1 = nextXorShift32(hashPhotoId(photoId))
  const s2 = nextXorShift32(s1)
  const s3 = nextXorShift32(s2)

  const uX = s1 / 0x100000000 // [0, 1)
  const uY = s2 / 0x100000000 // [0, 1)
  const uRot = s3 / 0x100000000 // [0, 1)

  const jitterXPct = (uX * 2 - 1) * 3.6
  const jitterYPct = (uY * 2 - 1) * 4.2
  const rotationDeg = round2((uRot * 2 - 1) * 8)

  return { jitterXPct, jitterYPct, rotationDeg }
}

/**
 * Menempatkan maksimal 30 foto Polaroid pada grid terjitter 6×5 secara deterministik.
 * - Masukan `photos` diasumsikan terurut terbaru di indeks 0.
 * - Foto yang sudah berada di papan mempertahankan sel lamanya (nol layout jump),
 *   sedangkan foto baru mengisi sel kosong berikutnya (atau mewarisi sel foto terlama
 *   yang keluar dari batas 30).
 */
export function computePolaroidWallLayout<T extends { id: string }>(
  photos: readonly T[],
  options?: PolaroidWallLayoutOptions,
): PolaroidWallSlot<T>[] {
  const rawMax = options?.maxItems ?? ALBUM_WALL_MAX_PHOTOS
  const cap = clamp(
    Number.isFinite(rawMax) ? Math.floor(rawMax) : ALBUM_WALL_MAX_PHOTOS,
    1,
    ALBUM_WALL_MAX_PHOTOS,
  )

  const visible = photos.slice(0, cap)
  if (visible.length === 0) return []

  const totalCells = ALBUM_WALL_COLS * ALBUM_WALL_ROWS
  const cellById = new Map<string, number>()
  const usedCells = new Set<number>()

  // 1. Pertahankan posisi sel foto yang sebelumnya sudah tampil di papan.
  const prevMap = options?.previousCellById
  if (prevMap && prevMap.size > 0) {
    for (const photo of visible) {
      const prevCell = prevMap.get(photo.id)
      if (
        prevCell !== undefined &&
        Number.isInteger(prevCell) &&
        prevCell >= 0 &&
        prevCell < totalCells &&
        !usedCells.has(prevCell)
      ) {
        cellById.set(photo.id, prevCell)
        usedCells.add(prevCell)
      }
    }
  }

  // 2. Tetapkan sel bagi foto baru dari yang paling lama ke terbaru agar urutan tetap stabil
  //    meski `previousCellById` tidak diberikan saat foto baru ditambahkan di indeks 0.
  let cursor = 0
  for (let i = visible.length - 1; i >= 0; i--) {
    const photo = visible[i]
    if (cellById.has(photo.id)) continue
    while (cursor < BALANCED_CELL_ORDER.length && usedCells.has(BALANCED_CELL_ORDER[cursor])) {
      cursor += 1
    }
    const chosenCell =
      cursor < BALANCED_CELL_ORDER.length ? BALANCED_CELL_ORDER[cursor] : i % totalCells
    cellById.set(photo.id, chosenCell)
    usedCells.add(chosenCell)
  }

  const count = visible.length
  return visible.map((photo, index) => {
    const cellIndex = cellById.get(photo.id) ?? 0
    const col = cellIndex % ALBUM_WALL_COLS
    const row = Math.floor(cellIndex / ALBUM_WALL_COLS)

    // Sebaran kolom 11.5%..88.5% dengan sedikit pergeseran bata antar baris agar tampak alami.
    const rowBrickShift = row % 2 === 1 ? 1.6 : -1.6
    const baseX = 11.5 + (col / (ALBUM_WALL_COLS - 1)) * 77 + rowBrickShift
    const baseY = 14 + (row / (ALBUM_WALL_ROWS - 1)) * 72

    const { jitterXPct, jitterYPct, rotationDeg } = computePolaroidPhotoJitter(photo.id)

    return {
      photo,
      cellIndex,
      xPct: round2(clamp(baseX + jitterXPct, 9.5, 90.5)),
      yPct: round2(clamp(baseY + jitterYPct, 13, 87)),
      rotationDeg,
      zIndex: count - index,
    }
  })
}

/** Menyusun URL publik utama Album Acara (`/a/<slug>` atau `https://<origin>/a/<slug>`). */
export function buildAlbumPublicUrl(slug: string, origin?: string | null): string {
  const cleanSlug = normalizeAlbumSlug(slug)
  if (!cleanSlug) return ''
  const cleanOrigin = (origin ?? '').trim().replace(/\/+$/, '')
  return cleanOrigin ? `${cleanOrigin}/a/${cleanSlug}` : `/a/${cleanSlug}`
}

/**
 * Menyusun URL deep-link langsung menuju foto tertentu di `/a/<slug>?photo=<id>`
 * untuk dipindai tamu dari layar proyektor/LED.
 */
export function buildAlbumPhotoDeepLinkUrl(
  slug: string,
  photoId: string,
  origin?: string | null,
): string {
  const base = buildAlbumPublicUrl(slug, origin)
  if (!base) return ''
  const cleanPhotoId = photoId.trim()
  if (!cleanPhotoId) return base
  return `${base}?photo=${encodeURIComponent(cleanPhotoId)}`
}
