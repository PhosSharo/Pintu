/**
 * Helper murni tata letak & gerak organik dinding Polaroid proyektor (`/a/:slug/layar`):
 * - Penempatan grid terjitter deterministik (6 kolom × 5 baris, maksimal 30 Polaroid)
 *   yang memancarkan foto dari tengah ke tepi secara seimbang.
 * - PRNG deterministik (`hashString` + `createSeededRng`, tanpa `Math.random()`) untuk:
 *   - kemiringan tenang `[-4.5deg, +4.5deg]`,
 *   - lintasan apung organik `±6px`–`±14px` X/Y,
 *   - siklus napas asinkron `10s`–`18s` dengan fase negatif + skala `0.985`–`1.035`,
 *   - kocok posisi halus berbasis `shuffleEpoch` setiap ~18–22 detik (saat >= 4 foto),
 *   - pilihan sorotan fokus lembut (`scale(1.07–1.10)`) setiap ~9–11 detik.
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

export const POLAROID_RESTING_TILT_MAX_DEG = 4.5
export const POLAROID_DRIFT_MIN_PX = 6
export const POLAROID_DRIFT_MAX_PX = 14
export const POLAROID_BREATHE_DURATION_MIN_SEC = 10
export const POLAROID_BREATHE_DURATION_MAX_SEC = 18
export const POLAROID_BREATHE_SCALE_MIN = 0.985
export const POLAROID_BREATHE_SCALE_MAX = 1.035
export const POLAROID_SPOTLIGHT_SCALE_MIN = 1.07
export const POLAROID_SPOTLIGHT_SCALE_MAX = 1.1
export const POLAROID_SHUFFLE_MIN_PHOTOS = 4
export const POLAROID_SHUFFLE_INTERVAL_MIN_MS = 18_000
export const POLAROID_SHUFFLE_INTERVAL_MAX_MS = 22_000
export const POLAROID_SPOTLIGHT_CYCLE_MIN_MS = 9_000
export const POLAROID_SPOTLIGHT_CYCLE_MAX_MS = 11_000
export const POLAROID_SPOTLIGHT_HOLD_MS = 5_000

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
  /** Sudut rotasi deterministik dalam derajat (-4.5 s.d. +4.5). */
  rotationDeg: number
  /** Urutan tumpukan: foto lebih baru berada lebih atas. */
  zIndex: number
}

export interface PolaroidBreathingParams {
  /** Kemiringan tenang awal dalam derajat (-4.5 s.d. +4.5). */
  restingTiltDeg: number
  /** Jarak apung horizontal waypoint 1 dalam px (±6 s.d. ±14). */
  driftX1Px: number
  /** Jarak apung vertikal waypoint 1 dalam px (±6 s.d. ±14). */
  driftY1Px: number
  /** Jarak apung horizontal waypoint 2 dalam px (±6 s.d. ±14). */
  driftX2Px: number
  /** Jarak apung vertikal waypoint 2 dalam px (±6 s.d. ±14). */
  driftY2Px: number
  /** Napas rotasi halus di tengah siklus dalam derajat (-0.85 s.d. +0.85). */
  driftTiltDeg: number
  /** Skala hembusan lembut (0.985 s.d. 0.993). */
  scaleMin: number
  /** Skala tarikan lembut (1.018 s.d. 1.035). */
  scaleMax: number
  /** Skala zoom fokus sorotan halus (1.07 s.d. 1.10). */
  spotlightScale: number
  /** Durasi satu siklus napas lambat dalam detik (10.0–18.0s). */
  durationSec: number
  /** Offset fase negatif deterministik dalam detik agar kartu tidak bergerak serempak. */
  delaySec: number
  /** Varian lintasan napas organik CSS (`0 | 1 | 2 | 3`). */
  variant: 0 | 1 | 2 | 3
}

export type PolaroidMotionParams = PolaroidBreathingParams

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

function round3(n: number): number {
  return Math.round(n * 1000) / 1000
}

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n))
}

/** Hash FNV-1a 32-bit deterministik dari string sebarang (nol `Math.random()`). */
export function hashString(input: string): number {
  let h = 0x811c9dc5
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return h >>> 0
}

/** Alias kompatibilitas hash deterministik dari ID foto. */
export function hashPhotoId(id: string): number {
  return hashString(id)
}

/**
 * PRNG deterministik Mulberry32 berbasis seed string atau angka.
 * Mengembalikan generator angka semu seragam di rentang `[0, 1)`.
 */
export function createSeededRng(seed: string | number): () => number {
  let state = (typeof seed === 'number' ? seed : hashString(seed)) >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 0x100000000
  }
}

function signedDriftPx(rng: () => number, forcedSign?: -1 | 1): number {
  const sign = forcedSign ?? (rng() < 0.5 ? -1 : 1)
  const magnitude =
    POLAROID_DRIFT_MIN_PX + rng() * (POLAROID_DRIFT_MAX_PX - POLAROID_DRIFT_MIN_PX)
  return round2(sign * magnitude)
}

/** Menghasilkan jitter `(dx, dy)` dan kemiringan tenang `[-4.5, +4.5]` murni dari seed `photo.id`. */
export function computePolaroidPhotoJitter(photoId: string): {
  jitterXPct: number
  jitterYPct: number
  rotationDeg: number
} {
  const rng = createSeededRng(`jitter:${photoId}`)
  const uX = rng()
  const uY = rng()
  const uRot = rng()

  const jitterXPct = (uX * 2 - 1) * 3.6
  const jitterYPct = (uY * 2 - 1) * 4.2
  const rotationDeg = round2((uRot * 2 - 1) * POLAROID_RESTING_TILT_MAX_DEG)

  return { jitterXPct, jitterYPct, rotationDeg }
}

/**
 * Parameter gerak organik deterministik per foto:
 * - Kemiringan tenang: `-4.5deg` s.d. `+4.5deg`
 * - Lintasan apung X/Y: `±6px` s.d. `±14px`
 * - Siklus asinkron: `10s` s.d. `18s` dengan fase negatif `[-durationSec, 0]`
 * - Napas zoom: `scale(0.985)` s.d. `scale(1.035)`
 * - Zoom sorotan spotlight: `scale(1.07)` s.d. `scale(1.10)`
 */
export function computePolaroidBreathingParams(photoId: string): PolaroidBreathingParams {
  const { rotationDeg: restingTiltDeg } = computePolaroidPhotoJitter(photoId)
  const rng = createSeededRng(`polaroid-motion:${photoId}`)

  const driftX1Px = signedDriftPx(rng)
  const driftY1Px = signedDriftPx(rng)
  const driftX2Px = signedDriftPx(rng, driftX1Px > 0 ? -1 : 1)
  const driftY2Px = signedDriftPx(rng)
  const driftTiltDeg = round2((rng() * 2 - 1) * 0.85)

  const scaleMin = round3(POLAROID_BREATHE_SCALE_MIN + rng() * 0.008)
  const scaleMax = round3(1.018 + rng() * (POLAROID_BREATHE_SCALE_MAX - 1.018))
  const spotlightScale = round3(
    POLAROID_SPOTLIGHT_SCALE_MIN +
      rng() * (POLAROID_SPOTLIGHT_SCALE_MAX - POLAROID_SPOTLIGHT_SCALE_MIN),
  )

  const durationSec = round2(
    POLAROID_BREATHE_DURATION_MIN_SEC +
      rng() * (POLAROID_BREATHE_DURATION_MAX_SEC - POLAROID_BREATHE_DURATION_MIN_SEC),
  )
  const delaySec = round2(-rng() * durationSec)
  const variant = Math.floor(rng() * 4) as 0 | 1 | 2 | 3

  return {
    restingTiltDeg,
    driftX1Px,
    driftY1Px,
    driftX2Px,
    driftY2Px,
    driftTiltDeg,
    scaleMin,
    scaleMax,
    spotlightScale,
    durationSec,
    delaySec,
    variant,
  }
}

export const computePolaroidMotionParams = computePolaroidBreathingParams

/** Menghitung interval kocok posisi tenang (18–22 detik) secara deterministik untuk epoch tertentu. */
export function computePolaroidShuffleIntervalMs(
  seedScope: string,
  shuffleEpoch: number,
): number {
  const rng = createSeededRng(`${seedScope}:shuffle-interval:${shuffleEpoch}`)
  return Math.round(
    POLAROID_SHUFFLE_INTERVAL_MIN_MS +
      rng() * (POLAROID_SHUFFLE_INTERVAL_MAX_MS - POLAROID_SHUFFLE_INTERVAL_MIN_MS),
  )
}

/** Menghitung periode siklus sorotan fokus (9–11 detik) secara deterministik. */
export function computeAmbientSpotlightCycleMs(
  seedScope: string,
  cycleIndex: number,
): number {
  const rng = createSeededRng(`${seedScope}:spotlight-cycle:${cycleIndex}`)
  return Math.round(
    POLAROID_SPOTLIGHT_CYCLE_MIN_MS +
      rng() * (POLAROID_SPOTLIGHT_CYCLE_MAX_MS - POLAROID_SPOTLIGHT_CYCLE_MIN_MS),
  )
}

/**
 * Memilih satu `photo.id` secara deterministik untuk siklus sorotan zoom lembut.
 * Menghindari memilih foto yang sama dua kali berturut-turut bila tersedia >= 2 foto.
 */
export function pickAmbientSpotlightPhotoId(
  cards: readonly { photo: { id: string } }[],
  cycleIndex: number,
  previousPhotoId?: string | null,
  seedScope = 'wall',
): string | null {
  if (cards.length === 0) return null
  if (cards.length === 1) return cards[0].photo.id

  const filteredIds = cards
    .map((c) => c.photo.id)
    .filter((id) => id !== previousPhotoId)
    .sort()
  const pool =
    filteredIds.length > 0 ? filteredIds : cards.map((c) => c.photo.id).sort()
  const rng = createSeededRng(`${seedScope}:spotlight:${cycleIndex}:${pool.join(',')}`)
  const idx = Math.floor(rng() * pool.length)
  return pool[Math.min(pool.length - 1, idx)] ?? null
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

/**
 * Melakukan kocok ulang (shuffle) deterministik berbasis `shuffleEpoch` pada slot Polaroid
 * yang terlihat (hanya aktif bila tersedia >= 4 kartu yang tidak diletakkan manual).
 * - Mempertahankan urutan array/React key `photo.id` agar kartu meluncur halus ke slot baru.
 * - Menghasilkan permutasi bijectif valid dari `cellIndex` dan `zIndex` tanpa tumpang-tindih sel.
 */
export function shufflePolaroidCards<T extends { id: string }>(
  cards: readonly PolaroidCardState<T>[],
  shuffleEpoch: number,
  seedScope = 'wall',
): PolaroidCardState<T>[] {
  if (cards.length < POLAROID_SHUFFLE_MIN_PHOTOS) {
    return cards as PolaroidCardState<T>[]
  }

  const eligibleIndices: number[] = []
  for (let i = 0; i < cards.length; i++) {
    if (!cards[i].isManuallyPlaced) eligibleIndices.push(i)
  }

  if (eligibleIndices.length < POLAROID_SHUFFLE_MIN_PHOTOS) {
    return cards as PolaroidCardState<T>[]
  }

  const sortedEligibleIds = eligibleIndices.map((idx) => cards[idx].photo.id).sort()
  const rng = createSeededRng(`${seedScope}:shuffle:${shuffleEpoch}:${sortedEligibleIds.join(',')}`)

  const cellPool = eligibleIndices.map((idx) => cards[idx].cellIndex)
  const shuffledCells = [...cellPool]
  for (let i = shuffledCells.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1))
    const tmp = shuffledCells[i]
    shuffledCells[i] = shuffledCells[j]
    shuffledCells[j] = tmp
  }

  // Hindari permutasi identitas agar setiap epoch baru benar-benar menyegarkan komposisi dinding.
  const isIdentity = shuffledCells.every((cell, idx) => cell === cellPool[idx])
  if (isIdentity && shuffledCells.length >= 2) {
    const shift = 1 + Math.floor(rng() * (shuffledCells.length - 1))
    const rotated = shuffledCells.map((_, idx) => shuffledCells[(idx + shift) % shuffledCells.length])
    for (let i = 0; i < shuffledCells.length; i++) shuffledCells[i] = rotated[i]
  }

  const zPool = eligibleIndices.map((idx) => cards[idx].zIndex)
  const shuffledZ = [...zPool]
  for (let i = shuffledZ.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1))
    const tmp = shuffledZ[i]
    shuffledZ[i] = shuffledZ[j]
    shuffledZ[j] = tmp
  }

  const nextCards = [...cards]
  for (let k = 0; k < eligibleIndices.length; k++) {
    const cardIdx = eligibleIndices[k]
    const card = cards[cardIdx]
    const nextCell = shuffledCells[k]
    const coords = computeCellCoordinates(nextCell, card.photo.id)
    nextCards[cardIdx] = {
      ...card,
      cellIndex: nextCell,
      xPct: coords.xPct,
      yPct: coords.yPct,
      rotationDeg: coords.rotationDeg,
      zIndex: shuffledZ[k],
    }
  }

  return nextCards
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
