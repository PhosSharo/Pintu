import type {
  AutoLayoutPreset,
  Chair,
  ChairKind,
  FloorBlockKind,
  FloorElementType,
  SeatSlot,
  SeatedState,
  TableShape,
} from './types'

/** Kisi magnet denah (8 piksel) agar objek selalu rapi. */
export const FLOOR_SNAP = 8
export const snapToGrid = (value: number): number => Math.round(value / FLOOR_SNAP) * FLOOR_SNAP

export const DEFAULT_ROUND_SIZE = { width: 108, height: 108 }
export const DEFAULT_RECT_SIZE = { width: 148, height: 92 }
export const DEFAULT_LONG_SIZE = { width: 260, height: 76 }
export const DEFAULT_CHAIR_SIZE = { width: 28, height: 28 }
export const DEFAULT_SOFA_SIZE = { width: 72, height: 32 }


const FACILITY_KEYWORDS: { pattern: RegExp; kind: FloorBlockKind }[] = [
  { pattern: /\b(pelaminan|panggung|stage|musik|entertainment|band|vip\s*stage)\b/i, kind: 'stage' },
  { pattern: /\b(prasmanan|buffet|katering|catering|pondokan|stall|makanan|minuman|bar|food)\b/i, kind: 'catering' },
  { pattern: /\b(pintu\s*masuk|pintu\s*keluar|entrance|exit|gerbang|gate|foyer|meja\s*tamu|registrasi)\b/i, kind: 'entrance' },
  { pattern: /\b(photo\s*booth|photobooth|toilet|mushola|musala|sound|operator|souvenir|suvenir)\b/i, kind: 'custom' },
]

/** Deteksi apakah sebuah label cocok dengan nama preset Fasilitas (case-insensitive). */
export function matchFacilityPreset(label: string): { isFacility: boolean; kind: FloorBlockKind } {
  const trimmed = label.trim()
  for (const rule of FACILITY_KEYWORDS) {
    if (rule.pattern.test(trimmed)) {
      return { isFacility: true, kind: rule.kind }
    }
  }
  return { isFacility: false, kind: 'label' }
}

/** Lebar minimum label agar teks satu baris tidak terpotong. */
export function measureBlockMinWidth(label: string, hasIcon = true): number {
  const lines = (label || 'Area').split('\n')
  const longest = lines.reduce((m, l) => Math.max(m, l.trim().length), 4)
  const raw = Math.ceil(longest * 10.4 + (hasIcon ? 64 : 40))
  return Math.max(128, Math.ceil(raw / 8) * 8)
}

export function ensureUnclippedBlockSize(block: {
  label: string
  width: number
  height: number
  elementType?: FloorElementType
}): { width: number; height: number; expanded: boolean } {
  const minW = measureBlockMinWidth(block.label, true)
  const lines = Math.max(1, (block.label || '').split('\n').length)
  const minH = Math.max(48, lines * 26 + 24)
  const nextW = Math.max(block.width, minW)
  const nextH = Math.max(block.height, minH)
  return { width: nextW, height: nextH, expanded: nextW !== block.width || nextH !== block.height }
}

/** Kotak batas gabungan meja + kursi anaknya sebagai satu kesatuan. */
export function computeTableUnitBounds(
  table: { x: number; y: number; width: number; height: number; rotation?: number },
  childChairs: { x: number; y: number; width: number; height: number; rotation?: number }[],
  pad = 6,
): { x: number; y: number; width: number; height: number } {
  const items = [table, ...childChairs]
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity

  for (const it of items) {
    const rot = ((it.rotation ?? 0) * Math.PI) / 180
    const cx = it.x + it.width / 2
    const cy = it.y + it.height / 2
    const hw = it.width / 2
    const hh = it.height / 2
    const cos = Math.abs(Math.cos(rot))
    const sin = Math.abs(Math.sin(rot))
    const extX = hw * cos + hh * sin
    const extY = hw * sin + hh * cos
    minX = Math.min(minX, cx - extX)
    minY = Math.min(minY, cy - extY)
    maxX = Math.max(maxX, cx + extX)
    maxY = Math.max(maxY, cy + extY)
  }

  if (pad === 0) {
    return {
      x: Math.round(minX * 10) / 10,
      y: Math.round(minY * 10) / 10,
      width: Math.round((maxX - minX) * 10) / 10,
      height: Math.round((maxY - minY) * 10) / 10,
    }
  }

  return {
    x: Math.round(minX - pad),
    y: Math.round(minY - pad),
    width: Math.round(maxX - minX + pad * 2),
    height: Math.round(maxY - minY + pad * 2),
  }
}

export function sofaDimensionsForSeats(seatCount: number): { width: number; height: number } {
  const n = Math.max(2, Math.min(12, Math.round(seatCount) || 2))
  return { width: Math.round((n * 30 + 12) / 8) * 8, height: DEFAULT_SOFA_SIZE.height }
}

export function defaultTableDimensions(shape: TableShape = 'round'): { width: number; height: number } {
  if (shape === 'long') return { ...DEFAULT_LONG_SIZE }
  if (shape === 'rect') return { ...DEFAULT_RECT_SIZE }
  return { ...DEFAULT_ROUND_SIZE }
}

export const normalizeAngle = (deg: number): number => {
  const r = deg % 360
  return r < 0 ? r + 360 : Math.round(r * 100) / 100
}

/** Putar titik mengelilingi pusat sebesar deltaDeg derajat. */
export function rotatePointAround(px: number, py: number, cx: number, cy: number, deltaDeg: number): { x: number; y: number } {
  const rad = (deltaDeg * Math.PI) / 180
  const cos = Math.cos(rad)
  const sin = Math.sin(rad)
  const dx = px - cx
  const dy = py - cy
  return { x: cx + dx * cos - dy * sin, y: cy + dx * sin + dy * cos }
}

export interface ChairPlacement {
  x: number
  y: number
  width: number
  height: number
  rotation: number
}

export interface SmartTableLayoutResult {
  tableX: number
  tableY: number
  tableWidth: number
  tableHeight: number
  placements: ChairPlacement[]
}

/** Normalisasi kursi panjang tegak menjadi mendatar dengan rotasi ekuivalen. */
export function canonicalizeChairGeometry(g: {
  x: number
  y: number
  width: number
  height: number
  rotation: number
}): ChairPlacement {
  if (g.height > g.width) {
    const cx = g.x + g.width / 2
    const cy = g.y + g.height / 2
    const nextW = g.height
    const nextH = g.width
    return {
      x: Math.round((cx - nextW / 2) * 10) / 10,
      y: Math.round((cy - nextH / 2) * 10) / 10,
      width: nextW,
      height: nextH,
      rotation: normalizeAngle(g.rotation + 270),
    }
  }
  return { x: g.x, y: g.y, width: g.width, height: g.height, rotation: normalizeAngle(g.rotation) }
}

/** Sudut hasil pencerminan (flip) horizontal / vertikal. */
export function flipAngle(deg: number, axis: 'horizontal' | 'vertical', fallback180IfUnchanged = false): number {
  const norm = normalizeAngle(deg)
  const mirrored = axis === 'horizontal' ? normalizeAngle(360 - norm) : normalizeAngle(180 - norm)
  if (fallback180IfUnchanged) {
    const diff = Math.abs(mirrored - norm)
    if (diff < 0.5 || Math.abs(diff - 360) < 0.5) return normalizeAngle(norm + 180)
  }
  return mirrored
}

/**
 * Mesin tata letak otomatis bebas tumpang tindih: menempatkan kursi biasa maupun
 * kursi panjang di sekeliling meja sekaligus memperlebar dimensi meja.
 */
export function computeSmartTableLayout(params: {
  tableX: number
  tableY: number
  tableWidth: number
  tableHeight: number
  tableRotation?: number
  shape: TableShape
  chairSizes: { width: number; height: number }[]
  preset?: AutoLayoutPreset
  allowShrinkToDefault?: boolean
}): SmartTableLayoutResult {
  const {
    tableX,
    tableY,
    tableWidth,
    tableHeight,
    tableRotation = 0,
    shape,
    chairSizes,
    preset = 'around',
    allowShrinkToDefault = false,
  } = params

  const count = chairSizes.length
  if (count === 0) return { tableX, tableY, tableWidth, tableHeight, placements: [] }

  const specs = chairSizes.map((s) => ({ span: Math.max(s.width, s.height), depth: Math.min(s.width, s.height) }))

  const origCx = tableX + tableWidth / 2
  const origCy = tableY + tableHeight / 2
  const baseDims = defaultTableDimensions(shape)
  const minW = allowShrinkToDefault ? baseDims.width : Math.max(baseDims.width, tableWidth)
  const minH = allowShrinkToDefault ? baseDims.height : Math.max(baseDims.height, tableHeight)

  const chairGap = 10
  const edgeOffset = 10
  const calcSpan = (list: { span: number; depth: number }[]) =>
    list.length === 0 ? 0 : list.reduce((acc, c) => acc + c.span, 0) + (list.length - 1) * chairGap

  let nextW = minW
  let nextH = minH

  interface LocalPlacement {
    cx: number
    cy: number
    w: number
    h: number
    rot: number
  }
  const localPlacements: LocalPlacement[] = []

  const finalize = (tcx: number, tcy: number) => ({
    tableX: Math.round((origCx - nextW / 2) / 8) * 8,
    tableY: Math.round((origCy - nextH / 2) / 8) * 8,
    tableWidth: nextW,
    tableHeight: nextH,
    placements: localPlacements.map((pt) => {
      const rotated = tableRotation ? rotatePointAround(pt.cx, pt.cy, tcx, tcy, tableRotation) : { x: pt.cx, y: pt.cy }
      return {
        x: Math.round((rotated.x - pt.w / 2) * 10) / 10,
        y: Math.round((rotated.y - pt.h / 2) * 10) / 10,
        width: pt.w,
        height: pt.h,
        rotation: normalizeAngle(pt.rot + tableRotation),
      }
    }),
  })

  if (preset === 'one_side') {
    const span = calcSpan(specs)
    nextW = Math.max(minW, Math.ceil((span + 24) / 8) * 8)
    if (shape === 'round') nextH = nextW
    const nextX = Math.round((origCx - nextW / 2) / 8) * 8
    const nextY = Math.round((origCy - nextH / 2) / 8) * 8
    const tcx = nextX + nextW / 2
    let cursor = tcx - span / 2
    for (const c of specs) {
      localPlacements.push({ cx: cursor + c.span / 2, cy: nextY - edgeOffset - c.depth / 2, w: c.span, h: c.depth, rot: 180 })
      cursor += c.span + chairGap
    }
    return finalize(tcx, nextY + nextH / 2)
  }

  if (preset === 'two_sides') {
    const topCount = Math.ceil(count / 2)
    const topList = specs.slice(0, topCount)
    const bottomList = specs.slice(topCount)
    const topSpan = calcSpan(topList)
    const bottomSpan = calcSpan(bottomList)
    const maxSpan = Math.max(topSpan, bottomSpan)
    nextW = Math.max(minW, Math.ceil((maxSpan + 24) / 8) * 8)
    if (shape === 'round') nextH = nextW
    const nextX = Math.round((origCx - nextW / 2) / 8) * 8
    const nextY = Math.round((origCy - nextH / 2) / 8) * 8
    const tcx = nextX + nextW / 2
    const tcy = nextY + nextH / 2

    let cursorTop = tcx - topSpan / 2
    for (const c of topList) {
      localPlacements.push({ cx: cursorTop + c.span / 2, cy: nextY - edgeOffset - c.depth / 2, w: c.span, h: c.depth, rot: 180 })
      cursorTop += c.span + chairGap
    }
    let cursorBottom = tcx + bottomSpan / 2
    for (const c of bottomList) {
      localPlacements.push({
        cx: cursorBottom - c.span / 2,
        cy: nextY + nextH + edgeOffset + c.depth / 2,
        w: c.span,
        h: c.depth,
        rot: 0,
      })
      cursorBottom -= c.span + chairGap
    }
    return finalize(tcx, tcy)
  }

  if (shape === 'round') {
    if (count === 1) {
      const c = specs[0]
      const diam = Math.max(minW, minH, Math.ceil((c.span + 16) / 8) * 8)
      nextW = diam
      nextH = diam
      const nextX = Math.round((origCx - nextW / 2) / 8) * 8
      const nextY = Math.round((origCy - nextH / 2) / 8) * 8
      const tcx = nextX + nextW / 2
      localPlacements.push({ cx: tcx, cy: nextY - edgeOffset - c.depth / 2, w: c.span, h: c.depth, rot: 180 })
      return finalize(tcx, nextY + nextH / 2)
    }

    if (count === 2) {
      const maxSpan = Math.max(specs[0].span, specs[1].span)
      const diam = Math.max(minW, minH, Math.ceil((maxSpan + 16) / 8) * 8)
      nextW = diam
      nextH = diam
      const nextX = Math.round((origCx - nextW / 2) / 8) * 8
      const nextY = Math.round((origCy - nextH / 2) / 8) * 8
      const tcx = nextX + nextW / 2
      const tcy = nextY + nextH / 2
      localPlacements.push(
        { cx: tcx, cy: nextY - edgeOffset - specs[0].depth / 2, w: specs[0].span, h: specs[0].depth, rot: 180 },
        { cx: tcx, cy: nextY + nextH + edgeOffset + specs[1].depth / 2, w: specs[1].span, h: specs[1].depth, rot: 0 },
      )
      return finalize(tcx, tcy)
    }

    let radius = Math.max(minW, minH) / 2
    const calcHalfAngles = (r: number) =>
      specs.map((c) => Math.atan2((c.span + chairGap) / 2, Math.max(24, r + edgeOffset)))

    let halfAngles = calcHalfAngles(radius)
    let totalNeededAngle = halfAngles.reduce((s, a) => s + a * 2, 0)
    while (totalNeededAngle > Math.PI * 2 * 0.96 && radius < 1200) {
      radius += 4
      halfAngles = calcHalfAngles(radius)
      totalNeededAngle = halfAngles.reduce((s, a) => s + a * 2, 0)
    }

    const isUniformWidth = specs.every((c) => c.span === specs[0].span && c.depth === specs[0].depth)
    const neededDiam = Math.ceil((radius * 2) / 8) * 8
    nextW = Math.max(minW, neededDiam)
    nextH = Math.max(minH, neededDiam)
    if (neededDiam > Math.min(minW, minH)) {
      const d = Math.max(nextW, nextH)
      nextW = d
      nextH = d
    }

    const nextX = Math.round((origCx - nextW / 2) / 8) * 8
    const nextY = Math.round((origCy - nextH / 2) / 8) * 8
    const tcx = nextX + nextW / 2
    const tcy = nextY + nextH / 2

    const finalR = Math.min(nextW, nextH) / 2
    const finalHalfAngles = calcHalfAngles(finalR)
    const finalTotal = finalHalfAngles.reduce((s, a) => s + a * 2, 0)
    const slackPerChair = Math.max(0, (Math.PI * 2 - finalTotal) / count)

    let angle = -Math.PI / 2
    for (let i = 0; i < count; i++) {
      const c = specs[i]
      if (isUniformWidth) {
        angle = -Math.PI / 2 + (2 * Math.PI * i) / count
      } else if (i > 0) {
        angle += finalHalfAngles[i - 1] + slackPerChair + finalHalfAngles[i]
      }
      const rx = nextW / 2 + c.depth / 2 + edgeOffset
      const ry = nextH / 2 + c.depth / 2 + edgeOffset
      localPlacements.push({
        cx: tcx + rx * Math.cos(angle),
        cy: tcy + ry * Math.sin(angle),
        w: c.span,
        h: c.depth,
        rot: normalizeAngle((angle * 180) / Math.PI - 90),
      })
    }
    return finalize(tcx, tcy)
  }

  // Persegi ('rect') atau Meja Panjang ('long')
  let topCount = 0
  let rightCount = 0
  let bottomCount = 0
  let leftCount = 0

  if (count === 1) {
    topCount = 1
  } else if (count === 2) {
    topCount = 1
    bottomCount = 1
  } else if (shape === 'long') {
    const hasLongChairs = specs.some((s) => s.span > 44)
    const allowEnds = hasLongChairs ? count >= 6 : count >= 8
    const sideEnds = allowEnds ? (count >= 16 ? 2 : 1) : 0
    const rem = Math.max(0, count - sideEnds * 2)
    topCount = Math.ceil(rem / 2)
    bottomCount = Math.floor(rem / 2)
    rightCount = sideEnds
    leftCount = count - topCount - bottomCount - rightCount
  } else if (count === 3) {
    topCount = 1
    rightCount = 1
    bottomCount = 1
  } else if (count === 4) {
    topCount = 1
    rightCount = 1
    bottomCount = 1
    leftCount = 1
  } else {
    const hasLongChairs = specs.some((s) => s.span > 44)
    const allowEnds = hasLongChairs ? count >= 4 : count >= 6
    const sideEnds = allowEnds ? (count >= 14 ? 2 : 1) : 0
    const rem = Math.max(0, count - sideEnds * 2)
    topCount = Math.ceil(rem / 2)
    bottomCount = Math.floor(rem / 2)
    rightCount = sideEnds
    leftCount = Math.max(0, count - topCount - bottomCount - rightCount)
  }

  const topList = specs.slice(0, topCount)
  const rightList = specs.slice(topCount, topCount + rightCount)
  const bottomList = specs.slice(topCount + rightCount, topCount + rightCount + bottomCount)
  const leftList = specs.slice(topCount + rightCount + bottomCount, topCount + rightCount + bottomCount + leftCount)

  const topSpan = calcSpan(topList)
  const bottomSpan = calcSpan(bottomList)
  const rightSpan = calcSpan(rightList)
  const leftSpan = calcSpan(leftList)

  const neededW = Math.max(topSpan, bottomSpan)
  const neededH = Math.max(rightSpan, leftSpan)
  nextW = Math.max(minW, neededW > 0 ? Math.ceil((neededW + 24) / 8) * 8 : minW)
  nextH = Math.max(minH, neededH > 0 ? Math.ceil((neededH + 24) / 8) * 8 : minH)

  const nextX = Math.round((origCx - nextW / 2) / 8) * 8
  const nextY = Math.round((origCy - nextH / 2) / 8) * 8
  const tcx = nextX + nextW / 2
  const tcy = nextY + nextH / 2

  let cursorTop = tcx - topSpan / 2
  for (const c of topList) {
    localPlacements.push({ cx: cursorTop + c.span / 2, cy: nextY - edgeOffset - c.depth / 2, w: c.span, h: c.depth, rot: 180 })
    cursorTop += c.span + chairGap
  }

  let cursorRight = tcy - rightSpan / 2
  for (const c of rightList) {
    localPlacements.push({
      cx: nextX + nextW + edgeOffset + c.depth / 2,
      cy: cursorRight + c.span / 2,
      w: c.span,
      h: c.depth,
      rot: 270,
    })
    cursorRight += c.span + chairGap
  }

  let cursorBottom = tcx + bottomSpan / 2
  for (const c of bottomList) {
    localPlacements.push({
      cx: cursorBottom - c.span / 2,
      cy: nextY + nextH + edgeOffset + c.depth / 2,
      w: c.span,
      h: c.depth,
      rot: 0,
    })
    cursorBottom -= c.span + chairGap
  }

  let cursorLeft = tcy + leftSpan / 2
  for (const c of leftList) {
    localPlacements.push({
      cx: nextX - edgeOffset - c.depth / 2,
      cy: cursorLeft - c.span / 2,
      w: c.span,
      h: c.depth,
      rot: 90,
    })
    cursorLeft -= c.span + chairGap
  }

  return finalize(tcx, tcy)
}

export function computeAroundTablePlacements(params: {
  tableX: number
  tableY: number
  tableWidth: number
  tableHeight: number
  tableRotation?: number
  shape: TableShape
  count: number
  chairWidth?: number
  chairHeight?: number
  preset?: AutoLayoutPreset
}): ChairPlacement[] {
  const { count, chairWidth = DEFAULT_CHAIR_SIZE.width, chairHeight = DEFAULT_CHAIR_SIZE.height, preset = 'around' } = params
  if (count <= 0) return []
  const chairSizes = Array.from({ length: count }, () => ({ width: chairWidth, height: chairHeight }))
  return computeSmartTableLayout({ ...params, preset, chairSizes }).placements
}

/** Susun kursi tanpa meja dalam baris grid rapi. */
export function computeLooseChairPlacements(params: {
  originX: number
  originY: number
  count: number
  columns?: number
  kind?: ChairKind
  seatCountPerChair?: number
  rotation?: number
}): ChairPlacement[] {
  const { originX, originY, count, kind = 'single', seatCountPerChair = 2, rotation = 0 } = params
  if (count <= 0) return []
  const size = kind === 'sofa' ? sofaDimensionsForSeats(seatCountPerChair) : DEFAULT_CHAIR_SIZE
  const cols = Math.max(1, params.columns ?? Math.min(count, kind === 'sofa' ? 3 : 6))
  const stepX = size.width + 12
  const stepY = size.height + 16
  const totalW = (Math.min(count, cols) - 1) * stepX + size.width
  const rows = Math.ceil(count / cols)
  const totalH = (rows - 1) * stepY + size.height
  const startX = originX - totalW / 2
  const startY = originY - totalH / 2
  const out: ChairPlacement[] = []
  for (let i = 0; i < count; i++) {
    const col = i % cols
    const row = Math.floor(i / cols)
    const cx = startX + col * stepX + size.width / 2
    const cy = startY + row * stepY + size.height / 2
    const rotated = rotation ? rotatePointAround(cx, cy, originX, originY, rotation) : { x: cx, y: cy }
    out.push({
      x: Math.round((rotated.x - size.width / 2) * 10) / 10,
      y: Math.round((rotated.y - size.height / 2) * 10) / 10,
      width: size.width,
      height: size.height,
      rotation: normalizeAngle(rotation),
    })
  }
  return out
}

/** Perpindahan kursi anak saat meja diputar. */
export function rotateChildChairWithTable(
  chair: Pick<Chair, 'x' | 'y' | 'width' | 'height' | 'rotation'>,
  tableCenterX: number,
  tableCenterY: number,
  deltaDeg: number,
): { x: number; y: number; rotation: number } {
  const ccx = chair.x + chair.width / 2
  const ccy = chair.y + chair.height / 2
  const next = rotatePointAround(ccx, ccy, tableCenterX, tableCenterY, deltaDeg)
  return {
    x: Math.round((next.x - chair.width / 2) * 10) / 10,
    y: Math.round((next.y - chair.height / 2) * 10) / 10,
    rotation: normalizeAngle(chair.rotation + deltaDeg),
  }
}

/* --------------------- Helper Slot Kursi Panjang / Sofa --------------------- */

export function getChairSeatCapacity(chair: Pick<Chair, 'seatCount'>): number {
  return Math.max(1, Math.round(chair.seatCount || 1))
}

export function createEmptyChairSlots(count: number): SeatSlot[] {
  const n = Math.max(1, Math.round(count) || 1)
  return Array.from({ length: n }, () => ({ guestId: null, seatedState: 'untracked' as const }))
}

export function getChairSlots(chair: Pick<Chair, 'seatCount' | 'slots'>, _legacyGuestSeatHint?: number): SeatSlot[] {
  const cap = getChairSeatCapacity(chair)
  const out: SeatSlot[] = []
  for (let i = 0; i < cap; i++) {
    const s = chair.slots?.[i]
    out.push(
      s
        ? {
            guestId: s.guestId ?? null,
            seatedState: s.guestId ? (s.seatedState ?? 'untracked') : 'untracked',
            seatedUpdatedAt: s.guestId ? s.seatedUpdatedAt : undefined,
          }
        : { guestId: null, seatedState: 'untracked' },
    )
  }
  return out
}

export function summarizeChairSlots(slots: SeatSlot[]): {
  guestId: string | null
  seatedState: SeatedState
  seatedUpdatedAt?: string
} {
  let firstGuestId: string | null = null
  let hasDuduk = false
  let hasPergi = false
  let latestTs: string | undefined
  for (const s of slots) {
    if (!s.guestId) continue
    if (!firstGuestId) firstGuestId = s.guestId
    if (s.seatedState === 'duduk') hasDuduk = true
    else if (s.seatedState === 'sedang_pergi') hasPergi = true
    if (s.seatedUpdatedAt && (!latestTs || s.seatedUpdatedAt > latestTs)) latestTs = s.seatedUpdatedAt
  }
  const seatedState: SeatedState = !firstGuestId ? 'untracked' : hasDuduk ? 'duduk' : hasPergi ? 'sedang_pergi' : 'untracked'
  return { guestId: firstGuestId, seatedState, seatedUpdatedAt: latestTs }
}

export function chairHasGuest(chair: Pick<Chair, 'seatCount' | 'slots'>, guestId: string): boolean {
  return getChairSlots(chair).some((s) => s.guestId === guestId)
}

export function countGuestSlotsOnChair(chair: Pick<Chair, 'seatCount' | 'slots'>, guestId: string): number {
  return getChairSlots(chair).filter((s) => s.guestId === guestId).length
}

export function getChairFreeSlotCount(chair: Pick<Chair, 'seatCount' | 'slots'>): number {
  return getChairSlots(chair).filter((s) => !s.guestId).length
}

export function getChairOccupiedSlotCount(chair: Pick<Chair, 'seatCount' | 'slots'>): number {
  return getChairSlots(chair).filter((s) => Boolean(s.guestId)).length
}
