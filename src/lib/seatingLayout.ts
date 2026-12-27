/**
 * Modul murni untuk:
 * 1. Penamaan otomatis massal (melanjutkan nomor meja & huruf baris kursi tanpa bentrok).
 * 2. Penempatan auto-grid bebas tumpang tindih di Denah (meja & baris kursi mandiri).
 * 3. Pengelompokan kursi mandiri per baris/seksi untuk tampilan Daftar Meja yang rapi.
 */
import {
  buildMixedChairUnits,
  computeSmartTableLayout,
  computeTableUnitBounds,
  DEFAULT_CHAIR_SIZE,
  defaultTableDimensions,
  FLOOR_SNAP,
  getChairFreeSlotCount,
  snapToGrid,
  sofaDimensionsForSeats,
  type MixedTableSeatingSpec,
  type TableChairUnitSpec,
} from '../data/geometry'
import type { Chair, ChairKind, TableShape } from '../data/types'

export interface RectBox {
  x: number
  y: number
  width: number
  height: number
}

const ID_NUMERIC_COLLATOR = new Intl.Collator('id', { numeric: true })

const snapUp8 = (v: number): number => Math.ceil(v / FLOOR_SNAP) * FLOOR_SNAP

const normalizeKey = (s: string): string => s.trim().replace(/\s+/g, ' ').toLowerCase()

const escapeRegex = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/* -------------------------- 1. Penamaan Massal -------------------------- */

/** Konversi indeks 0-based ke huruf baris bergaya abjad: 0 -> A, 25 -> Z, 26 -> AA. */
export function indexToRowLetter(index: number): string {
  let n = Math.max(0, Math.floor(index))
  let out = ''
  do {
    out = String.fromCharCode(65 + (n % 26)) + out
    n = Math.floor(n / 26) - 1
  } while (n >= 0)
  return out
}

/** Konversi huruf baris (A..Z, AA..) ke indeks 0-based; -1 bila tidak valid. */
export function rowLetterToIndex(letters: string): number {
  const clean = letters.trim().toUpperCase()
  if (!/^[A-Z]+$/.test(clean)) return -1
  let acc = 0
  for (let i = 0; i < clean.length; i++) {
    acc = acc * 26 + (clean.charCodeAt(i) - 64)
  }
  return acc - 1
}

/**
 * Hasilkan daftar nama meja untuk pembuatan tunggal maupun massal:
 * - `count === 1` dan nama diisi -> dipakai apa adanya.
 * - `count === 1` dan nama kosong -> sarankan nomor berikutnya dari `Meja N` tertinggi.
 * - `count > 1` -> `prefix` (bawaan `Meja`) dilanjutkan dari nomor tertinggi yang ada
 *   sehingga tidak pernah menabrak meja lama (mis. `Meja 1–4` + 6 -> `Meja 5 – Meja 10`).
 */
export function generateBulkTableNames(opts: {
  prefix: string
  count: number
  existingTableNames: string[]
}): string[] {
  const count = Math.max(1, Math.min(30, Math.round(opts.count || 1)))
  const trimmed = opts.prefix.trim().replace(/\s+/g, ' ')
  const used = new Set(opts.existingTableNames.map(normalizeKey).filter(Boolean))

  if (count === 1 && trimmed.length > 0) {
    return [trimmed]
  }

  const base = trimmed || 'Meja'
  const pattern = new RegExp(`^${escapeRegex(base)}\\s+(\\d+)$`, 'i')
  let maxNum = 0
  for (const name of opts.existingTableNames) {
    const m = pattern.exec(name.trim().replace(/\s+/g, ' '))
    if (m) {
      const num = Number(m[1])
      if (Number.isFinite(num) && num > maxNum) maxNum = num
    }
  }

  const out: string[] = []
  let nextNum = maxNum + 1
  while (out.length < count) {
    const candidate = `${base} ${nextNum}`
    const key = normalizeKey(candidate)
    nextNum++
    if (used.has(key)) continue
    used.add(key)
    out.push(candidate)
  }
  return out
}

export interface GeneratedChairRow {
  rowName: string
  chairLabels: string[]
}

/**
 * Hasilkan label kursi mandiri per baris (mis. `Baris A-1`..`Baris A-6`, `Baris B-1`..),
 * melanjutkan huruf baris tertinggi yang sudah ada agar tidak bertabrakan.
 * Untuk 1 kursi tunggal tanpa awalan khusus, gunakan format standar `K-N` / `KP-N`.
 */
export function generateChairRowLabels(opts: {
  prefix?: string
  rowCount: number
  chairsPerRow: number
  existingChairLabels: string[]
  chairKind?: ChairKind
}): GeneratedChairRow[] {
  const rowCount = Math.max(1, Math.min(20, Math.round(opts.rowCount || 1)))
  const chairsPerRow = Math.max(1, Math.min(30, Math.round(opts.chairsPerRow || 1)))
  const trimmedPrefix = (opts.prefix ?? '').trim().replace(/\s+/g, ' ')
  const used = new Set(opts.existingChairLabels.map(normalizeKey).filter(Boolean))

  // Kasus 1 kursi tunggal tanpa awalan baris -> selaras dengan `Denah` (`K-N` / `KP-N`).
  if (rowCount === 1 && chairsPerRow === 1 && trimmedPrefix === '') {
    const code = opts.chairKind === 'sofa' ? 'KP' : 'K'
    const pattern = new RegExp(`^${code}\\s*-\\s*(\\d+)$`, 'i')
    let maxNum = 0
    for (const lbl of opts.existingChairLabels) {
      const m = pattern.exec(lbl.trim())
      if (m) {
        const num = Number(m[1])
        if (Number.isFinite(num) && num > maxNum) maxNum = num
      }
    }
    let nextNum = maxNum + 1
    while (used.has(normalizeKey(`${code}-${nextNum}`))) nextNum++
    const label = `${code}-${nextNum}`
    return [{ rowName: code === 'KP' ? 'Kursi Panjang' : 'Kursi Biasa', chairLabels: [label] }]
  }

  const base = trimmedPrefix || 'Baris'
  const pattern = new RegExp(`^${escapeRegex(base)}\\s+([A-Za-z]+)\\s*-\\s*\\d+$`, 'i')
  let maxRowIdx = -1
  for (const lbl of opts.existingChairLabels) {
    const m = pattern.exec(lbl.trim().replace(/\s+/g, ' '))
    if (m) {
      const idx = rowLetterToIndex(m[1])
      if (idx > maxRowIdx) maxRowIdx = idx
    }
  }

  const rows: GeneratedChairRow[] = []
  let rowIdx = maxRowIdx + 1
  while (rows.length < rowCount) {
    const rowName = `${base} ${indexToRowLetter(rowIdx)}`
    rowIdx++
    const labels: string[] = []
    let collision = false
    for (let i = 1; i <= chairsPerRow; i++) {
      const lbl = `${rowName}-${i}`
      if (used.has(normalizeKey(lbl))) {
        collision = true
        break
      }
      labels.push(lbl)
    }
    if (collision) continue
    for (const lbl of labels) used.add(normalizeKey(lbl))
    rows.push({ rowName, chairLabels: labels })
  }
  return rows
}

/* --------------------- 2. Auto-Grid Bebas Tumpang Tindih --------------------- */

/** Cek tumpang tindih dua kotak dengan bantalan lorong opsional (`padX`, `padY`). */
export function boxesOverlap(a: RectBox, b: RectBox, padX = 0, padY = 0): boolean {
  return (
    a.x < b.x + b.width + padX &&
    a.x + a.width + padX > b.x &&
    a.y < b.y + b.height + padY &&
    a.y + a.height + padY > b.y
  )
}

/** Hitung kotak batas rotasi satu elemen (blok atau kursi mandiri). */
export function rotatedRectBounds(item: {
  x: number
  y: number
  width: number
  height: number
  rotation?: number
}): RectBox {
  const rad = ((item.rotation ?? 0) * Math.PI) / 180
  const cx = item.x + item.width / 2
  const cy = item.y + item.height / 2
  const hw = item.width / 2
  const hh = item.height / 2
  const cos = Math.abs(Math.cos(rad))
  const sin = Math.abs(Math.sin(rad))
  const extX = hw * cos + hh * sin
  const extY = hw * sin + hh * cos
  return {
    x: cx - extX,
    y: cy - extY,
    width: extX * 2,
    height: extY * 2,
  }
}

/**
 * Kumpulkan kotak batas seluruh penghalang pada lantai aktif:
 * blok (Pelaminan, Prasmanan, Area), kesatuan meja + kursi anaknya, dan kursi mandiri.
 */
export function collectFloorObstacles(params: {
  tables: { id: string; x: number; y: number; width: number; height: number; rotation?: number }[]
  chairs: { tableId: string | null; x: number; y: number; width: number; height: number; rotation?: number }[]
  blocks: { x: number; y: number; width: number; height: number; rotation?: number }[]
}): RectBox[] {
  const obstacles: RectBox[] = []
  for (const b of params.blocks) {
    obstacles.push(rotatedRectBounds(b))
  }
  const chairsByTable = new Map<string, { x: number; y: number; width: number; height: number; rotation?: number }[]>()
  for (const c of params.chairs) {
    if (c.tableId) {
      const list = chairsByTable.get(c.tableId)
      if (list) list.push(c)
      else chairsByTable.set(c.tableId, [c])
    } else {
      obstacles.push(rotatedRectBounds(c))
    }
  }
  for (const t of params.tables) {
    const children = chairsByTable.get(t.id) ?? []
    obstacles.push(computeTableUnitBounds(t, children, 0))
  }
  return obstacles
}

export interface AutoGridItemFootprint {
  width: number
  height: number
}

export interface AutoGridPlacementOptions {
  /** Kotak batas seluruh penghalang yang sudah ada di lantai aktif. */
  obstacles: RectBox[]
  /** Dimensi kotak batas tiap unit baru yang akan ditempatkan. */
  items: AutoGridItemFootprint[]
  /** Batas lantai opsional (bawaan kanvas 1120×700). */
  floorBounds?: { minX?: number; minY?: number; width?: number; height?: number }
  /** Margin tepi kanvas (bawaan 64px). */
  margin?: number
  /** Lebar lorong horizontal minimum antar item/penghalang (bawaan 40px). */
  aisleX?: number
  /** Tinggi lorong vertikal minimum antar baris/penghalang (bawaan 44px). */
  aisleY?: number
  /** Maksimum kolom per baris untuk penempatan grid meja (bawaan 4). */
  maxColumns?: number
  /**
   * Mode tumpuk vertikal (untuk baris kursi mandiri seperti `Baris A`..`Baris E`):
   * menjaga seluruh baris sejajar satu kolom rapi dengan jarak lorong merata.
   */
  stackVertically?: boolean
}

/**
 * Mesin penempatan auto-grid murni & deterministik untuk Denah:
 * - Memindai ruang terbuka baris demi baris sembari menghindari seluruh penghalang
 *   (Pelaminan, fasilitas, meja lama, kursi lama) dengan jarak lorong nyaman.
 * - Menyelaraskan baris dan kolom secara rapi pada kisi 8px.
 * - Jika lantai hampir penuh, meluas mulus ke jalur kosong di bawahnya tanpa bertumpuk.
 */
export function computeAutoGridPlacements(opts: AutoGridPlacementOptions): { x: number; y: number }[] {
  const { items } = opts
  if (items.length === 0) return []

  const margin = snapUp8(opts.margin ?? 64)
  const aisleX = snapUp8(opts.aisleX ?? 40)
  const aisleY = snapUp8(opts.aisleY ?? 44)
  const obsPadX = Math.max(24, Math.min(aisleX, 32))
  const obsPadY = Math.max(24, Math.min(aisleY, 32))

  const floorMinX = opts.floorBounds?.minX ?? 0
  const floorMinY = opts.floorBounds?.minY ?? 0
  const maxObsRight = opts.obstacles.reduce((m, o) => Math.max(m, o.x + o.width), floorMinX + 1120)
  const floorWidth = Math.max(1120, opts.floorBounds?.width ?? 1120, Math.min(1600, maxObsRight - floorMinX + margin))

  const cellW = snapUp8(Math.max(...items.map((it) => it.width)))
  const cellH = snapUp8(Math.max(...items.map((it) => it.height)))
  const usableW = Math.max(cellW, floorWidth - margin * 2)

  // Mode baris kursi bertumpuk vertikal: cari satu pita kolom terbuka tempat seluruh
  // blok baris bisa duduk utuh berurutan, atau susun baris-per-baris sejajar bila ruang sempit.
  if (opts.stackVertically) {
    const rowStepY = snapUp8(cellH + aisleY)
    const totalBlockH = Math.max(0, items.length - 1) * rowStepY + cellH
    const centerX = snapToGrid(floorMinX + Math.max(margin, (floorWidth - cellW) / 2))
    const leftX = snapToGrid(floorMinX + margin)
    const rightX = snapToGrid(floorMinX + Math.max(margin, floorWidth - margin - cellW))
    const candidateXs = Array.from(new Set([centerX, leftX, rightX]))

    // Hindari sejajar tipis di samping spanduk/pelaminan puncak bila ada blok lebar di bagian atas.
    let startY = snapUp8(floorMinY + margin)
    for (const o of opts.obstacles) {
      if (o.y <= floorMinY + margin + 120 && o.width >= 240 && o.width > o.height) {
        startY = Math.max(startY, snapUp8(o.y + o.height + aisleY))
      }
    }

    const fitsWholeBlock = (x: number, y: number): boolean => {
      const blockBox: RectBox = { x, y, width: cellW, height: totalBlockH }
      return !opts.obstacles.some((o) => boxesOverlap(blockBox, o, obsPadX, obsPadY))
    }

    // 1. Coba tempatkan seluruh tumpukan baris secara utuh & terpusat.
    let y = startY
    for (let iter = 0; iter < 80; iter++) {
      for (const cx of candidateXs) {
        if (fitsWholeBlock(cx, y)) {
          return items.map((it, idx) => ({
            x: snapToGrid(cx + (cellW - it.width) / 2),
            y: snapToGrid(y + idx * rowStepY),
          }))
        }
      }
      // Lompat tepat ke bawah penghalang terdekat yang memblokir pita ini.
      const probeBand: RectBox = { x: floorMinX, y, width: floorWidth, height: totalBlockH }
      let nextY = Infinity
      for (const o of opts.obstacles) {
        if (boxesOverlap(probeBand, o, obsPadX, obsPadY)) {
          const below = snapUp8(o.y + o.height + obsPadY)
          if (below > y && below < nextY) nextY = below
        }
      }
      y = Number.isFinite(nextY) ? nextY : y + rowStepY
    }

    // Cadangan pasti bebas tumpang tindih: tepat di bawah seluruh penghalang yang ada.
    const bottomY = opts.obstacles.reduce((m, o) => Math.max(m, o.y + o.height), floorMinY + margin)
    const safeY = snapUp8(bottomY + aisleY)
    return items.map((it, idx) => ({
      x: snapToGrid(centerX + (cellW - it.width) / 2),
      y: snapToGrid(safeY + idx * rowStepY),
    }))
  }

  // Mode grid meja: baris-demi-baris dengan kolom seragam & terpusat rapi.
  const stepX = snapUp8(cellW + aisleX)
  const stepY = snapUp8(cellH + aisleY)
  const maxColsCap = opts.maxColumns ?? 4
  const fitCols = Math.max(1, Math.floor((usableW + aisleX) / stepX) || 1)
  const cols = Math.max(1, Math.min(maxColsCap, fitCols))
  const gridTotalW = cols * cellW + (cols - 1) * aisleX
  const gridLeft = snapToGrid(floorMinX + Math.max(margin, (floorWidth - gridTotalW) / 2))
  const colXs = Array.from({ length: cols }, (_, c) => snapToGrid(gridLeft + c * stepX))

  let startY = snapUp8(floorMinY + margin)
  for (const o of opts.obstacles) {
    // Pelaminan / Panggung lebar di sisi atas kanvas: mulai grid tepat di bawahnya.
    if (o.y <= floorMinY + margin + 120 && o.width >= 240 && o.width > o.height) {
      startY = Math.max(startY, snapUp8(o.y + o.height + aisleY))
    }
  }

  const occupied: RectBox[] = [...opts.obstacles]
  const results: { x: number; y: number }[] = []

  let rowY = startY
  let guard = 0
  while (results.length < items.length && guard < 200) {
    guard++
    let placedInRow = 0
    let minBlockingBottom = Infinity

    for (let c = 0; c < cols && results.length < items.length; c++) {
      const item = items[results.length]
      const x = snapToGrid(colXs[c] + (cellW - item.width) / 2)
      const y = snapToGrid(rowY + (cellH - item.height) / 2)
      const candidate: RectBox = { x, y, width: item.width, height: item.height }

      let blocked = false
      for (const o of occupied) {
        if (boxesOverlap(candidate, o, obsPadX, obsPadY)) {
          blocked = true
          const below = snapUp8(o.y + o.height + obsPadY)
          if (below > rowY && below < minBlockingBottom) minBlockingBottom = below
        }
      }

      if (!blocked) {
        results.push({ x, y })
        occupied.push(candidate)
        placedInRow++
      }
    }

    if (placedInRow > 0) {
      rowY = snapUp8(rowY + stepY)
    } else if (Number.isFinite(minBlockingBottom) && minBlockingBottom > rowY) {
      rowY = minBlockingBottom
    } else {
      rowY = snapUp8(rowY + stepY)
    }
  }

  // Jaring pengaman bila masih tersisa item (mis. lantai ekstrem padat).
  if (results.length < items.length) {
    const maxBottom = occupied.reduce((m, o) => Math.max(m, o.y + o.height), startY)
    let fallbackY = snapUp8(maxBottom + aisleY)
    let col = 0
    while (results.length < items.length) {
      const item = items[results.length]
      const x = snapToGrid(colXs[col] + (cellW - item.width) / 2)
      const y = snapToGrid(fallbackY)
      results.push({ x, y })
      occupied.push({ x, y, width: item.width, height: item.height })
      col++
      if (col >= cols) {
        col = 0
        fallbackY = snapUp8(fallbackY + stepY)
      }
    }
  }

  return results
}

/* --------------- Pembangun Paket Meja & Baris Kursi untuk Denah --------------- */

export interface PlannedTableOnFloor {
  name: string
  shape: TableShape
  capacity: number
  x: number
  y: number
  width: number
  height: number
  chairs: {
    label: string
    kind: ChairKind
    seatCount: number
    x: number
    y: number
    width: number
    height: number
    rotation: number
  }[]
}

/**
 * Rencanakan satu atau banyak meja (termasuk kursi campuran) beserta koordinat
 * Denah yang bebas tumpang tindih dengan seluruh penghalang lantai aktif.
 */
export function planBulkTablesOnFloor(params: {
  names: string[]
  shape: TableShape
  mix: MixedTableSeatingSpec
  obstacles: RectBox[]
  floorBounds?: { minX?: number; minY?: number; width?: number; height?: number }
}): PlannedTableOnFloor[] {
  const { names, shape, mix, obstacles, floorBounds } = params
  if (names.length === 0) return []

  const units: TableChairUnitSpec[] = buildMixedChairUnits(mix)
  const totalSeats = units.reduce((sum, u) => sum + u.seatCount, 0)
  const dims = defaultTableDimensions(shape)

  const templateLayout = computeSmartTableLayout({
    tableX: 0,
    tableY: 0,
    tableWidth: dims.width,
    tableHeight: dims.height,
    shape,
    chairSizes: units.map((u) => ({ width: u.width, height: u.height })),
    allowShrinkToDefault: true,
  })
  const templateBounds = computeTableUnitBounds(
    {
      x: templateLayout.tableX,
      y: templateLayout.tableY,
      width: templateLayout.tableWidth,
      height: templateLayout.tableHeight,
      rotation: 0,
    },
    templateLayout.placements,
    0,
  )

  const slots = computeAutoGridPlacements({
    obstacles,
    items: names.map(() => ({
      width: Math.ceil(templateBounds.width),
      height: Math.ceil(templateBounds.height),
    })),
    floorBounds,
    aisleX: 40,
    aisleY: 44,
    maxColumns: shape === 'long' ? 3 : 4,
  })

  return names.map((name, idx) => {
    const slot = slots[idx]
    const dx = slot.x - templateBounds.x
    const dy = slot.y - templateBounds.y
    const tableX = snapToGrid(templateLayout.tableX + dx)
    const tableY = snapToGrid(templateLayout.tableY + dy)
    const finalDx = tableX - templateLayout.tableX
    const finalDy = tableY - templateLayout.tableY

    return {
      name,
      shape,
      capacity: totalSeats,
      x: tableX,
      y: tableY,
      width: templateLayout.tableWidth,
      height: templateLayout.tableHeight,
      chairs: templateLayout.placements.map((pl, cIdx) => {
        const u = units[cIdx]
        return {
          label: `${name}-${cIdx + 1}`,
          kind: u.kind,
          seatCount: u.seatCount,
          x: Math.round((pl.x + finalDx) * 10) / 10,
          y: Math.round((pl.y + finalDy) * 10) / 10,
          width: pl.width,
          height: pl.height,
          rotation: pl.rotation,
        }
      }),
    }
  })
}

export interface PlannedLooseChairOnFloor {
  label: string
  kind: ChairKind
  seatCount: number
  x: number
  y: number
  width: number
  height: number
  rotation: number
}

/**
 * Rencanakan satu atau banyak baris kursi mandiri (`Baris A`, `Baris B`, …) dengan
 * kursi sejajar horizontal rapi dalam tiap baris dan jarak lorong antar baris merata.
 */
export function planBulkChairRowsOnFloor(params: {
  rows: GeneratedChairRow[]
  chairKind: ChairKind
  seatCountPerChair: number
  obstacles: RectBox[]
  floorBounds?: { minX?: number; minY?: number; width?: number; height?: number }
}): PlannedLooseChairOnFloor[] {
  const { rows, chairKind, seatCountPerChair, obstacles, floorBounds } = params
  if (rows.length === 0) return []

  const seats = chairKind === 'sofa' ? Math.max(2, Math.min(12, Math.round(seatCountPerChair) || 3)) : 1
  const size = chairKind === 'sofa' ? sofaDimensionsForSeats(seats) : DEFAULT_CHAIR_SIZE
  const chairGapX = chairKind === 'sofa' ? 14 : 10
  const rowAisleY = chairKind === 'sofa' ? 32 : 24

  const footprints = rows.map((r) => ({
    width: r.chairLabels.length * size.width + Math.max(0, r.chairLabels.length - 1) * chairGapX,
    height: size.height,
  }))

  const rowSlots = computeAutoGridPlacements({
    obstacles,
    items: footprints,
    floorBounds,
    aisleX: 32,
    aisleY: rowAisleY,
    stackVertically: true,
  })

  const out: PlannedLooseChairOnFloor[] = []
  rows.forEach((row, rIdx) => {
    const origin = rowSlots[rIdx]
    row.chairLabels.forEach((label, cIdx) => {
      out.push({
        label,
        kind: chairKind,
        seatCount: seats,
        x: Math.round((origin.x + cIdx * (size.width + chairGapX)) * 10) / 10,
        y: Math.round(origin.y * 10) / 10,
        width: size.width,
        height: size.height,
        rotation: 0,
      })
    })
  })
  return out
}

/* ------------- 3. Pengelompokan Kursi Mandiri per Baris / Seksi ------------- */

export interface LooseChairRowGroup {
  key: string
  label: string
  chairs: Chair[]
  chairIds: Set<string>
  totalSeats: number
  occupiedSeats: number
  freeSeats: number
  seatMixSummary: string
}

/** Tentukan nama grup baris/seksi dari label kursi mandiri (mis. `Baris A-3` -> `Baris A`). */
export function resolveLooseChairGroupName(label: string, kind: ChairKind, seatCount: number): string {
  const clean = label.trim().replace(/\s+/g, ' ')
  const m = /^(.+?)\s*-\s*\d+$/.exec(clean)
  if (m) {
    const prefix = m[1].trim()
    if (/^k$/i.test(prefix)) return 'Kursi Biasa'
    if (/^kp$/i.test(prefix)) return 'Kursi Panjang'
    if (prefix.length > 0) return prefix
  }
  return kind === 'sofa' || seatCount >= 2 ? 'Kursi Panjang' : 'Kursi Biasa'
}

/**
 * Kelompokkan kursi mandiri (tanpa meja) berdasarkan baris/seksi agar 60–100 kursi
 * tetap ringkas, mudah dipindai, dan mudah dipilih untuk menempatkan tamu.
 */
export function groupLooseChairsByRow(looseChairs: Chair[]): LooseChairRowGroup[] {
  const byKey = new Map<string, { label: string; chairs: Chair[] }>()
  for (const ch of looseChairs) {
    const label = resolveLooseChairGroupName(ch.label, ch.kind, ch.seatCount)
    const key = normalizeKey(label)
    const bucket = byKey.get(key)
    if (bucket) bucket.chairs.push(ch)
    else byKey.set(key, { label, chairs: [ch] })
  }

  const priority = (label: string) => {
    if (label === 'Kursi Biasa') return 1
    if (label === 'Kursi Panjang') return 2
    return 0
  }

  return Array.from(byKey.entries())
    .map(([key, bucket]) => {
      const sorted = bucket.chairs.slice().sort((a, b) => ID_NUMERIC_COLLATOR.compare(a.label, b.label))
      let totalSeats = 0
      let freeSeats = 0
      let singleCount = 0
      const benchFreq = new Map<number, number>()
      for (const ch of sorted) {
        const sc = Math.max(1, ch.seatCount || 1)
        totalSeats += sc
        freeSeats += getChairFreeSlotCount(ch)
        if (ch.kind === 'sofa' || sc >= 2) {
          benchFreq.set(sc, (benchFreq.get(sc) ?? 0) + 1)
        } else {
          singleCount++
        }
      }
      const parts: string[] = []
      if (singleCount > 0) parts.push(`${singleCount} kursi`)
      for (const [sc, cnt] of Array.from(benchFreq.entries()).sort((a, b) => a[0] - b[0])) {
        parts.push(`${cnt}×${sc}D`)
      }
      return {
        key,
        label: bucket.label,
        chairs: sorted,
        chairIds: new Set(sorted.map((c) => c.id)),
        totalSeats,
        occupiedSeats: totalSeats - freeSeats,
        freeSeats,
        seatMixSummary: parts.join(' + ') || `${sorted.length} kursi`,
      }
    })
    .sort((a, b) => priority(a.label) - priority(b.label) || ID_NUMERIC_COLLATOR.compare(a.label, b.label))
}
