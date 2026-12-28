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
export const ALBUM_WALL_MIN_ZOOM = 0.5
export const ALBUM_WALL_MAX_ZOOM = 2.2
export const ALBUM_WALL_ZOOM_STEP = 0.15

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

export interface PolaroidBreathingParams {
  /** Durasi satu siklus napas lambat dalam detik (7.2–11.8s). */
  durationSec: number
  /** Offset fase negatif deterministik dalam detik agar kartu tidak bergerak serempak. */
  delaySec: number
  /** Varian lintasan napas organik CSS (`0 | 1 | 2 | 3`). */
  variant: 0 | 1 | 2 | 3
}

export interface PolaroidCardState<T extends { id: string }> extends PolaroidWallSlot<T> {
  /** True jika pengguna sudah menyeret & meletakkan kartu secara manual. */
  isManuallyPlaced: boolean
  /** True saat foto baru saja tiba secara realtime (memicu animasi pendaratan & sorot hangat). */
  isNewArrival: boolean
  /** Nomor urut kedatangan agar animasi masuk hanya diputar satu kali per foto baru. */
  arrivalNonce: number
}

export interface ReconcilePolaroidCardsOptions {
  maxItems?: number
  /** Tandai foto baru yang belum dikenal sebagai `isNewArrival` dengan `zIndex` teratas. */
  markUnseenAsArrival?: boolean
  /** Daftar ID foto yang sudah pernah terlihat sebelumnya. */
  seenIds?: ReadonlySet<string>
  /** Counter nonce kedatangan berjalan. */
  nextArrivalNonce?: number
}

export interface ReconcilePolaroidCardsResult<T extends { id: string }> {
  cards: PolaroidCardState<T>[]
  arrivedIds: string[]
  nextArrivalNonce: number
}

export interface CanvasPanBounds {
  minX: number
  maxX: number
  minY: number
  maxY: number
}

export interface CanvasPanPoint {
  x: number
  y: number
}

export interface CanvasPanVelocity {
  /** Kecepatan horizontal dalam px/ms. */
  vx: number
  /** Kecepatan vertikal dalam px/ms. */
  vy: number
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

/** Parameter gerak napas organik (7.2–11.8 detik, offset fase negatif deterministik). */
export function computePolaroidBreathingParams(photoId: string): PolaroidBreathingParams {
  const s1 = nextXorShift32(hashPhotoId(`breathe:${photoId}`))
  const s2 = nextXorShift32(s1)
  const s3 = nextXorShift32(s2)

  const uDur = s1 / 0x100000000 // [0, 1)
  const uPhase = s2 / 0x100000000 // [0, 1)
  const durationSec = round2(7.2 + uDur * 4.6)
  const delaySec = round2(-uPhase * durationSec)
  const variant = (s3 % 4) as 0 | 1 | 2 | 3

  return { durationSec, delaySec, variant }
}

/** Menjepit posisi kartu Polaroid yang diseret pengguna ke dalam batas aman papan. */
export function clampPolaroidPosition(
  xPct: number,
  yPct: number,
): { xPct: number; yPct: number } {
  return {
    xPct: round2(clamp(Number.isFinite(xPct) ? xPct : 50, 7, 93)),
    yPct: round2(clamp(Number.isFinite(yPct) ? yPct : 50, 10, 90)),
  }
}

/** Menghitung kemiringan halus saat Polaroid dilepaskan di atas meja. */
export function computeDropSettleRotation(currentDeg: number, deltaXPx: number): number {
  const base = Number.isFinite(currentDeg) ? currentDeg : 0
  const nudge = Number.isFinite(deltaXPx) ? clamp(deltaXPx * 0.014, -2.4, 2.4) : 0
  return round2(clamp(base + nudge, -11, 11))
}

/** Menjepit tingkat perbesaran (zoom) kanvas proyektor ke rentang aman [0.5, 2.2]. */
export function clampCanvasZoom(zoom: number): number {
  const safe = Number.isFinite(zoom) ? zoom : 1
  return round2(clamp(safe, ALBUM_WALL_MIN_ZOOM, ALBUM_WALL_MAX_ZOOM))
}

/**
 * Menghitung batas aman geser (pan) kanvas meja Polaroid agar operator dapat
 * menggeser susunan foto ke segala arah tanpa kehilangan papan dari layar.
 * Saat diperbesar (`zoom > 1`), rentang geser meluas proporsional agar seluruh
 * Polaroid di tepi tetap dapat dijangkau.
 */
export function computeCanvasPanBounds(
  visibleWidth: number,
  stageHeight: number,
  zoom = 1,
): CanvasPanBounds {
  const safeW = Number.isFinite(visibleWidth) && visibleWidth > 0 ? visibleWidth : 1280
  const safeH = Number.isFinite(stageHeight) && stageHeight > 0 ? stageHeight : 720
  const safeZoom = clampCanvasZoom(zoom)
  const extraScale = Math.max(0, safeZoom - 1) * 0.55
  const maxX = Math.round(Math.max(240, safeW * (0.55 + extraScale)))
  const maxY = Math.round(Math.max(200, safeH * (0.55 + extraScale)))
  return {
    minX: -maxX,
    maxX,
    minY: -maxY,
    maxY,
  }
}

/**
 * Menghitung posisi pan baru ketika tingkat zoom berubah agar titik fokus
 * (mis. posisi kursor saat pinch-to-zoom) tetap tertahan mulus di layar.
 */
export function computeZoomedCanvasPan(
  currentPan: CanvasPanPoint,
  oldZoom: number,
  nextZoom: number,
  bounds: CanvasPanBounds,
  focalOffsetFromCenter: CanvasPanPoint = { x: 0, y: 0 },
): CanvasPanPoint {
  const safeOld = clampCanvasZoom(oldZoom)
  const safeNext = clampCanvasZoom(nextZoom)
  const ratio = safeNext / safeOld
  const fx = Number.isFinite(focalOffsetFromCenter.x) ? focalOffsetFromCenter.x : 0
  const fy = Number.isFinite(focalOffsetFromCenter.y) ? focalOffsetFromCenter.y : 0
  const nextX = fx * (1 - ratio) + currentPan.x * ratio
  const nextY = fy * (1 - ratio) + currentPan.y * ratio
  return clampCanvasPan(nextX, nextY, bounds)
}

/** Menjepit posisi geser kanvas ke dalam batas aman papan. */
export function clampCanvasPan(
  x: number,
  y: number,
  bounds: CanvasPanBounds,
): CanvasPanPoint {
  const safeX = Number.isFinite(x) ? x : 0
  const safeY = Number.isFinite(y) ? y : 0
  return {
    x: round2(clamp(safeX, bounds.minX, bounds.maxX)),
    y: round2(clamp(safeY, bounds.minY, bounds.maxY)),
  }
}

/**
 * Efek tahanan elastis (rubber-band) ketika pengguna menyeret kanvas melewati
 * batas tepi sehingga tepi terasa fisik, bukan berhenti kaku.
 */
export function applyCanvasRubberBand(
  x: number,
  y: number,
  bounds: CanvasPanBounds,
  resistance = 0.22,
): CanvasPanPoint {
  const r = clamp(Number.isFinite(resistance) ? resistance : 0.22, 0.05, 0.5)
  const elastic = (val: number, min: number, max: number): number => {
    if (!Number.isFinite(val)) return 0
    if (val < min) return round2(min - (min - val) * r)
    if (val > max) return round2(max + (val - max) * r)
    return round2(val)
  }
  return {
    x: elastic(x, bounds.minX, bounds.maxX),
    y: elastic(y, bounds.minY, bounds.maxY),
  }
}

/**
 * Menghitung posisi akhir kanvas saat dilepas dengan luncuran inersia lembut
 * berbasis kecepatan lepas (atau langsung jepit tanpa inersia bila `reducedMotion`).
 */
export function computeCanvasReleaseTarget(
  current: CanvasPanPoint,
  velocity: CanvasPanVelocity,
  bounds: CanvasPanBounds,
  reducedMotion = false,
): CanvasPanPoint {
  if (reducedMotion) {
    return clampCanvasPan(current.x, current.y, bounds)
  }
  const glideMs = 140
  const maxGlidePx = 320
  const vx = Number.isFinite(velocity.vx) ? velocity.vx : 0
  const vy = Number.isFinite(velocity.vy) ? velocity.vy : 0
  const dx = clamp(vx * glideMs, -maxGlidePx, maxGlidePx)
  const dy = clamp(vy * glideMs, -maxGlidePx, maxGlidePx)
  return clampCanvasPan(current.x + dx, current.y + dy, bounds)
}

function isSamePhotoSnapshot<T extends { id: string }>(a: T, b: T): boolean {
  if (a === b) return true
  if (a.id !== b.id) return false
  const recA = a as Record<string, unknown>
  const recB = b as Record<string, unknown>
  const keysA = Object.keys(recA)
  const keysB = Object.keys(recB)
  if (keysA.length !== keysB.length) return false
  for (let i = 0; i < keysA.length; i++) {
    const key = keysA[i]
    if (recA[key] !== recB[key]) return false
  }
  return true
}

function computeCellCoordinates(cellIndex: number, photoId: string): {
  xPct: number
  yPct: number
  rotationDeg: number
} {
  const col = cellIndex % ALBUM_WALL_COLS
  const row = Math.floor(cellIndex / ALBUM_WALL_COLS)
  const rowBrickShift = row % 2 === 1 ? 1.6 : -1.6
  const baseX = 11.5 + (col / (ALBUM_WALL_COLS - 1)) * 77 + rowBrickShift
  const baseY = 14 + (row / (ALBUM_WALL_ROWS - 1)) * 72
  const { jitterXPct, jitterYPct, rotationDeg } = computePolaroidPhotoJitter(photoId)
  return {
    xPct: round2(clamp(baseX + jitterXPct, 9.5, 90.5)),
    yPct: round2(clamp(baseY + jitterYPct, 13, 87)),
    rotationDeg,
  }
}

/**
 * Memilih titik pendaratan terbaik bagi foto baru yang tiba realtime:
 * mengutamakan area tengah/hero yang terbuka & berjarak nyaman dari kartu lain.
 */
function pickOpenHeroSlot(
  photoId: string,
  usedCells: ReadonlySet<number>,
  occupiedPoints: readonly { xPct: number; yPct: number }[],
): { cellIndex: number; xPct: number; yPct: number; rotationDeg: number } {
  const candidateCells = BALANCED_CELL_ORDER.filter((cell) => !usedCells.has(cell))
  const pool = candidateCells.length > 0 ? candidateCells : BALANCED_CELL_ORDER

  let bestCell = pool[0]
  let bestCoords = computeCellCoordinates(bestCell, photoId)
  let bestScore = -Infinity

  for (let idx = 0; idx < pool.length; idx++) {
    const cell = pool[idx]
    const coords = computeCellCoordinates(cell, photoId)
    let minDist = Infinity
    for (const pt of occupiedPoints) {
      const d = Math.hypot(coords.xPct - pt.xPct, coords.yPct - pt.yPct)
      if (d < minDist) minDist = d
    }
    const ringOrder = BALANCED_CELL_ORDER.indexOf(cell)
    const isHeroZone = ringOrder >= 0 && ringOrder < 16
    if (isHeroZone && minDist >= 15) {
      return { cellIndex: cell, ...coords }
    }
    // Bonus ringan untuk cincin tengah ketika papan padat.
    const score = (Number.isFinite(minDist) ? minDist : 50) + (isHeroZone ? 4 : 0) - idx * 0.15
    if (score > bestScore) {
      bestScore = score
      bestCell = cell
      bestCoords = coords
    }
  }

  return { cellIndex: bestCell, ...bestCoords }
}

/**
 * Menyelaraskan daftar foto masuk (initial / realtime / poll) terhadap state kartu hidup:
 * - Mempertahankan 100% posisi hasil seret (`xPct`, `yPct`, `rotationDeg`, `zIndex`, `isManuallyPlaced`)
 *   untuk seluruh kartu yang sudah ada di meja.
 * - Menempatkan foto yang baru disetujui admin ke area terbuka dengan `zIndex` paling atas
 *   dan tanda `isNewArrival: true` agar animasi pendaratan langsung menarik perhatian.
 */
export function reconcilePolaroidCards<T extends { id: string }>(
  prevCards: readonly PolaroidCardState<T>[],
  incomingPhotos: readonly T[],
  options?: ReconcilePolaroidCardsOptions,
): ReconcilePolaroidCardsResult<T> {
  const rawMax = options?.maxItems ?? ALBUM_WALL_MAX_PHOTOS
  const cap = clamp(
    Number.isFinite(rawMax) ? Math.floor(rawMax) : ALBUM_WALL_MAX_PHOTOS,
    1,
    ALBUM_WALL_MAX_PHOTOS,
  )
  const visible = incomingPhotos.slice(0, cap)
  let nonce = options?.nextArrivalNonce ?? 0

  if (visible.length === 0) {
    return { cards: [], arrivedIds: [], nextArrivalNonce: nonce }
  }

  if (prevCards.length === 0 && !options?.markUnseenAsArrival) {
    const baseSlots = computePolaroidWallLayout(visible, { maxItems: cap })
    return {
      cards: baseSlots.map((slot) => ({
        ...slot,
        isManuallyPlaced: false,
        isNewArrival: false,
        arrivalNonce: 0,
      })),
      arrivedIds: [],
      nextArrivalNonce: nonce,
    }
  }

  const prevById = new Map<string, PolaroidCardState<T>>()
  for (const card of prevCards) prevById.set(card.photo.id, card)

  const usedCells = new Set<number>()
  const occupiedPoints: { xPct: number; yPct: number }[] = []
  let topZ = visible.length

  const keptById = new Map<string, PolaroidCardState<T>>()
  let reusedAllRefs = prevCards.length === visible.length
  for (let i = 0; i < visible.length; i++) {
    const photo = visible[i]
    const existing = prevById.get(photo.id)
    if (!existing) {
      reusedAllRefs = false
      continue
    }
    const unchanged = isSamePhotoSnapshot(existing.photo, photo)
    const nextCard = unchanged ? existing : { ...existing, photo }
    if (!unchanged || prevCards[i] !== nextCard) {
      reusedAllRefs = false
    }
    keptById.set(photo.id, nextCard)
    if (!existing.isManuallyPlaced) usedCells.add(existing.cellIndex)
    occupiedPoints.push({ xPct: existing.xPct, yPct: existing.yPct })
    if (existing.zIndex > topZ) topZ = existing.zIndex
  }

  if (reusedAllRefs) {
    return {
      cards: prevCards as PolaroidCardState<T>[],
      arrivedIds: [],
      nextArrivalNonce: nonce,
    }
  }

  const arrivedIds: string[] = []
  const newById = new Map<string, PolaroidCardState<T>>()

  // Proses foto baru dari yang lebih lama ke terbaru agar foto paling baru selalu di zIndex puncak.
  for (let i = visible.length - 1; i >= 0; i--) {
    const photo = visible[i]
    if (keptById.has(photo.id)) continue

    const isUnseen = !options?.seenIds || !options.seenIds.has(photo.id)
    const isNewArrival = Boolean(options?.markUnseenAsArrival && isUnseen)
    const placed = pickOpenHeroSlot(photo.id, usedCells, occupiedPoints)
    usedCells.add(placed.cellIndex)
    occupiedPoints.push({ xPct: placed.xPct, yPct: placed.yPct })

    topZ += 1
    if (isNewArrival) {
      nonce += 1
      arrivedIds.push(photo.id)
    }

    newById.set(photo.id, {
      photo,
      cellIndex: placed.cellIndex,
      xPct: placed.xPct,
      yPct: placed.yPct,
      rotationDeg: placed.rotationDeg,
      zIndex: topZ,
      isManuallyPlaced: false,
      isNewArrival,
      arrivalNonce: isNewArrival ? nonce : 0,
    })
  }

  const cards = visible.map((photo) => keptById.get(photo.id) ?? newById.get(photo.id)!)
  return {
    cards,
    arrivedIds,
    nextArrivalNonce: nonce,
  }
}

/** Mengangkat satu kartu ke lapisan paling atas (dipanggil saat mulai diseret atau disentuh). */
export function bringPolaroidToFront<T extends { id: string }>(
  cards: readonly PolaroidCardState<T>[],
  photoId: string,
): PolaroidCardState<T>[] {
  if (cards.length === 0) return []
  const target = cards.find((c) => c.photo.id === photoId)
  if (!target) return [...cards]

  let maxZ = 0
  for (const card of cards) {
    if (card.zIndex > maxZ) maxZ = card.zIndex
  }
  if (target.zIndex === maxZ && cards.filter((c) => c.zIndex === maxZ).length === 1) {
    return [...cards]
  }

  // Padatkan z-index secara aman bila sudah tinggi agar tetap terkelola rapi.
  if (maxZ > 400) {
    const sortedIds = [...cards]
      .filter((c) => c.photo.id !== photoId)
      .sort((a, b) => a.zIndex - b.zIndex)
      .map((c) => c.photo.id)
    const rankById = new Map<string, number>()
    sortedIds.forEach((id, idx) => rankById.set(id, idx + 1))
    rankById.set(photoId, sortedIds.length + 1)
    return cards.map((card) => ({
      ...card,
      zIndex: rankById.get(card.photo.id) ?? card.zIndex,
    }))
  }

  const nextZ = maxZ + 1
  return cards.map((card) =>
    card.photo.id === photoId ? { ...card, zIndex: nextZ } : card,
  )
}

/** Menyimpan posisi baru sebuah kartu setelah pengguna menyeret & meletakkannya. */
export function movePolaroidCard<T extends { id: string }>(
  cards: readonly PolaroidCardState<T>[],
  photoId: string,
  next: { xPct: number; yPct: number; rotationDeg?: number },
): PolaroidCardState<T>[] {
  const clamped = clampPolaroidPosition(next.xPct, next.yPct)
  const promoted = bringPolaroidToFront(cards, photoId)
  return promoted.map((card) =>
    card.photo.id === photoId
      ? {
          ...card,
          xPct: clamped.xPct,
          yPct: clamped.yPct,
          rotationDeg:
            typeof next.rotationDeg === 'number' && Number.isFinite(next.rotationDeg)
              ? round2(clamp(next.rotationDeg, -14, 14))
              : card.rotationDeg,
          isManuallyPlaced: true,
          isNewArrival: false,
        }
      : card,
  )
}

/** Mengembalikan seluruh Polaroid ke tata letak seimbang & terpusat (aksi tombol `Rapikan`). */
export function tidyPolaroidCards<T extends { id: string }>(
  cards: readonly PolaroidCardState<T>[],
): PolaroidCardState<T>[] {
  if (cards.length === 0) return []
  const photos = cards.map((c) => c.photo)
  const fresh = computePolaroidWallLayout(photos, { maxItems: ALBUM_WALL_MAX_PHOTOS })
  return fresh.map((slot) => ({
    ...slot,
    isManuallyPlaced: false,
    isNewArrival: false,
    arrivalNonce: 0,
  }))
}

/** Membersihkan tanda kedatangan baru setelah animasi pendaratan & sorot selesai. */
export function clearPolaroidArrivalFlags<T extends { id: string }>(
  cards: readonly PolaroidCardState<T>[],
  photoIds: readonly string[],
): PolaroidCardState<T>[] {
  if (photoIds.length === 0) return [...cards]
  const idSet = new Set(photoIds)
  let changed = false
  const next = cards.map((card) => {
    if (card.isNewArrival && idSet.has(card.photo.id)) {
      changed = true
      return { ...card, isNewArrival: false }
    }
    return card
  })
  return changed ? next : [...cards]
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
