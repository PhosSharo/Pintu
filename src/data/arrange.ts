/**
 * Matematika perataan (align), bagi jarak (distribute), dan tata otomatis grid
 * untuk objek denah.
 *
 * Modul ini murni (tanpa React, tanpa jaringan) dan menjadi sumber tunggal
 * perhitungan tersebut, sehingga perilaku di kanvas dapat diuji langsung.
 *
 * Invarian yang dijaga:
 * - Setiap kotak memakai **kotak batas sebenarnya** (lebar, tinggi, dan rotasi),
 *   bukan titik asal tanpa rotasi. Meja yang diputar 90° bersikap sama adilnya
 *   dengan meja tegak.
 * - `distribute` mengunci tepi luar pertama & terakhir, lalu membagi **selisih
 *   jarak yang sama** antar kotak bersebelahan. Bila total lebar melebihi
 *   rentang seleksi (objek saling tumpang tindih), jarak menjadi sama di titik
 *   tengah agar hasil tetap simetris dan tidak pernah negatif secara acak.
 * - `align` selalu mengacu pada kotak batas gabungan seleksi.
 */

export type AlignAction =
  | 'left'
  | 'center_x'
  | 'right'
  | 'top'
  | 'center_y'
  | 'bottom'
  | 'distribute_x'
  | 'distribute_y'
  | 'tidy_grid'

export interface AlignBox {
  key: string
  x: number
  y: number
  width: number
  height: number
  rotation?: number
  /** Kursi anak yang ikut bergerak bersama meja (delta sama persis). */
  children?: { key: string; x: number; y: number; width: number; height: number; rotation?: number }[]
}

export interface AlignDelta {
  key: string
  dx: number
  dy: number
}

const round1 = (v: number) => Math.round(v * 10) / 10

/**
 * Kotak batas satu unit, memperhitungkan rotasi — **tanpa pembulatan**.
 *
 * `computeTableUnitBounds` di `geometry.ts` membulatkan ke 0,1 px karena dipakai
 * untuk menggambar bingkai seleksi. Untuk perataan, pembulatan itu merusak
 * "jarak persis sama": selisih 0,1 px per kotak menumpuk menjadi jarak timpang.
 */
export function unitBounds(box: AlignBox): { x: number; y: number; width: number; height: number } {
  const items = [box, ...(box.children ?? [])]
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const it of items) {
    const rad = ((it.rotation ?? 0) * Math.PI) / 180
    const cx = it.x + it.width / 2
    const cy = it.y + it.height / 2
    const hw = it.width / 2
    const hh = it.height / 2
    const extX = hw * Math.abs(Math.cos(rad)) + hh * Math.abs(Math.sin(rad))
    const extY = hw * Math.abs(Math.sin(rad)) + hh * Math.abs(Math.cos(rad))
    minX = Math.min(minX, cx - extX)
    minY = Math.min(minY, cy - extY)
    maxX = Math.max(maxX, cx + extX)
    maxY = Math.max(maxY, cy + extY)
  }
  if (!Number.isFinite(minX)) return { x: box.x, y: box.y, width: box.width, height: box.height }
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY }
}

/** Kotak batas seluruh seleksi. */
export function selectionBounds(boxes: AlignBox[]): { x: number; y: number; width: number; height: number } {
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const b of boxes) {
    const u = unitBounds(b)
    minX = Math.min(minX, u.x)
    minY = Math.min(minY, u.y)
    maxX = Math.max(maxX, u.x + u.width)
    maxY = Math.max(maxY, u.y + u.height)
  }
  if (!Number.isFinite(minX)) return { x: 0, y: 0, width: 0, height: 0 }
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY }
}

/**
 * Bagi jarak merata pada satu sumbu.
 *
 * Rentang dikunci oleh tepi luar kotak pertama & terakhir (setelah diurutkan).
 * Jarak antarkotak = (rentang − jumlah lebar kotak) / (n − 1). Bila hasilnya
 * negatif (kotak totalnya lebih lebar dari rentang awal), kita tetap memakai
 * jarak negatif itu secara konsisten — hasilnya adalah tumpang tindih simetris
 * yang seragam, bukan tumpang tindih acak.
 */
function distributeAxis(boxes: AlignBox[], axis: 'x' | 'y'): AlignDelta[] {
  if (boxes.length < 3) return []
  const withBounds = boxes.map((b) => ({ box: b, u: unitBounds(b) }))
  const pos = axis === 'x' ? 'x' : 'y'
  const size = axis === 'x' ? 'width' : 'height'
  const sorted = withBounds.slice().sort((a, b) => a.u[pos] - b.u[pos] || a.u[size] - b.u[size])

  const first = sorted[0]
  const last = sorted[sorted.length - 1]
  const spanStart = first.u[pos]
  const spanEnd = last.u[pos] + last.u[size]
  const occupied = sorted.reduce((sum, s) => sum + s.u[size], 0)
  const gap = (spanEnd - spanStart - occupied) / (sorted.length - 1)

  const deltas: AlignDelta[] = []
  let cursor = spanStart
  for (let i = 0; i < sorted.length; i++) {
    const s = sorted[i]
    // Jangan membulatkan kursor: jarak harus benar-benar sama. Nilai ini
    // disimpan sebagai double, jadi presisi penuh tidak merusak apa pun.
    const d = cursor - s.u[pos]
    deltas.push({
      key: s.box.key,
      dx: axis === 'x' ? d : 0,
      dy: axis === 'y' ? d : 0,
    })
    cursor += s.u[size] + gap
  }
  return deltas
}

/**
 * Hitung delta untuk satu aksi perataan. Mengembalikan daftar delta per kunci
 * unit (meja/objek) — pemanggil menerapkan delta yang sama ke kursi anak.
 */
export function computeAlignDeltas(boxes: AlignBox[], action: AlignAction): AlignDelta[] {
  if (boxes.length === 0) return []
  const group = selectionBounds(boxes)
  const centerX = group.x + group.width / 2
  const centerY = group.y + group.height / 2

  const deltas: AlignDelta[] = []

  if (action === 'distribute_x') return distributeAxis(boxes, 'x')
  if (action === 'distribute_y') return distributeAxis(boxes, 'y')

  if (action === 'tidy_grid') {
    const gap = 32
    const sorted = boxes.slice().sort((a, b) => {
      const ua = unitBounds(a)
      const ub = unitBounds(b)
      return ua.y - ub.y || ua.x - ub.x
    })
    const cols = Math.max(1, Math.ceil(Math.sqrt(sorted.length)))
    const colWidths = Array.from({ length: cols }, () => 0)
    const rowHeights: number[] = []
    sorted.forEach((b, i) => {
      const u = unitBounds(b)
      const c = i % cols
      const r = Math.floor(i / cols)
      colWidths[c] = Math.max(colWidths[c], u.width)
      rowHeights[r] = Math.max(rowHeights[r] ?? 0, u.height)
    })
    const colStart: number[] = []
    let cx = group.x
    for (let c = 0; c < cols; c++) {
      colStart.push(cx)
      cx += colWidths[c] + gap
    }
    const rowStart: number[] = []
    let cy = group.y
    for (let r = 0; r < rowHeights.length; r++) {
      rowStart.push(cy)
      cy += rowHeights[r] + gap
    }
    sorted.forEach((b, i) => {
      const u = unitBounds(b)
      const c = i % cols
      const r = Math.floor(i / cols)
      const targetX = colStart[c] + (colWidths[c] - u.width) / 2
      const targetY = rowStart[r] + (rowHeights[r] - u.height) / 2
      deltas.push({ key: b.key, dx: round1(targetX - u.x), dy: round1(targetY - u.y) })
    })
    return deltas
  }

  for (const b of boxes) {
    const u = unitBounds(b)
    let dx = 0
    let dy = 0
    switch (action) {
      case 'left':
        dx = group.x - u.x
        break
      case 'center_x':
        dx = centerX - (u.x + u.width / 2)
        break
      case 'right':
        dx = group.x + group.width - (u.x + u.width)
        break
      case 'top':
        dy = group.y - u.y
        break
      case 'center_y':
        dy = centerY - (u.y + u.height / 2)
        break
      case 'bottom':
        dy = group.y + group.height - (u.y + u.height)
        break
      default:
        break
    }
    deltas.push({ key: b.key, dx: round1(dx), dy: round1(dy) })
  }
  return deltas
}
