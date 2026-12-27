import { describe, expect, it } from 'vitest'
import {
  buildMixedChairUnits,
  computeSmartTableLayout,
  computeTableUnitBounds,
  DEFAULT_LONG_SIZE,
  DEFAULT_RECT_SIZE,
  DEFAULT_ROUND_SIZE,
  deriveTableChairMixFromChairs,
  formatMixedCapacitySummary,
  resolveTableChairMix,
} from '../data/geometry'
import {
  boxesOverlap,
  collectFloorObstacles,
  computeAutoGridPlacements,
  generateBulkTableNames,
  generateChairRowLabels,
  groupLooseChairsByRow,
  indexToRowLetter,
  planBulkChairRowsOnFloor,
  planBulkTablesOnFloor,
  rotatedRectBounds,
  rowLetterToIndex,
  type RectBox,
} from './seatingLayout'
import type { Chair, TableShape } from '../data/types'

/** Uji tumpang tindih dua persegi panjang terotasi (SAT / Separating Axis Theorem). */
function rotatedBoxesIntersect(
  a: { x: number; y: number; width: number; height: number; rotation: number },
  b: { x: number; y: number; width: number; height: number; rotation: number },
): boolean {
  const corners = (r: { x: number; y: number; width: number; height: number; rotation: number }) => {
    const cx = r.x + r.width / 2
    const cy = r.y + r.height / 2
    const hw = r.width / 2
    const hh = r.height / 2
    const rad = (r.rotation * Math.PI) / 180
    const cos = Math.cos(rad)
    const sin = Math.sin(rad)
    return [
      { x: cx + -hw * cos - -hh * sin, y: cy + -hw * sin + -hh * cos },
      { x: cx + hw * cos - -hh * sin, y: cy + hw * sin + -hh * cos },
      { x: cx + hw * cos - hh * sin, y: cy + hw * sin + hh * cos },
      { x: cx + -hw * cos - hh * sin, y: cy + -hw * sin + hh * cos },
    ]
  }
  const polyA = corners(a)
  const polyB = corners(b)
  const axes = (poly: { x: number; y: number }[]) => [
    { x: -(poly[1].y - poly[0].y), y: poly[1].x - poly[0].x },
    { x: -(poly[2].y - poly[1].y), y: poly[2].x - poly[1].x },
  ]
  for (const axis of [...axes(polyA), ...axes(polyB)]) {
    const projA = polyA.map((p) => p.x * axis.x + p.y * axis.y)
    const projB = polyB.map((p) => p.x * axis.x + p.y * axis.y)
    const minA = Math.min(...projA)
    const maxA = Math.max(...projA)
    const minB = Math.min(...projB)
    const maxB = Math.max(...projB)
    if (maxA <= minB + 0.01 || maxB <= minA + 0.01) return false
  }
  return true
}

describe('Kursi campuran pada satu meja (kapasitas & tata letak perimeter)', () => {
  it('menghitung kapasitas campuran, Meja Saja (0+0), dan kompatibel dengan format lama', () => {
    expect(resolveTableChairMix({ singleChairCount: 4, benchCount: 2, benchSeatCount: 3 })).toEqual({
      singleChairCount: 4,
      benchCount: 2,
      benchSeatCount: 3,
      totalUnits: 6,
      totalSeats: 10,
    })
    expect(formatMixedCapacitySummary({ singleChairCount: 4, benchCount: 2, benchSeatCount: 3 })).toBe(
      '10 dudukan (4×1D + 2×3D)',
    )

    // Meja Saja (0 + 0)
    expect(resolveTableChairMix({ singleChairCount: 0, benchCount: 0, benchSeatCount: 3 })).toMatchObject({
      totalUnits: 0,
      totalSeats: 0,
    })
    expect(formatMixedCapacitySummary({ singleChairCount: 0, benchCount: 0 })).toBe('Meja saja (0 dudukan)')
    expect(buildMixedChairUnits({ singleChairCount: 0, benchCount: 0 })).toEqual([])

    // Kompatibilitas format lama (legacy chairKind/chairCount/capacity)
    expect(resolveTableChairMix({ chairKind: 'sofa', chairCount: 2, seatCountPerChair: 3 })).toMatchObject({
      singleChairCount: 0,
      benchCount: 2,
      benchSeatCount: 3,
      totalSeats: 6,
    })
    expect(resolveTableChairMix({ capacity: 8 })).toMatchObject({
      singleChairCount: 8,
      benchCount: 0,
      totalSeats: 8,
    })

    // Derivasi dari baris kursi anak yang tersimpan
    expect(
      deriveTableChairMixFromChairs([
        { kind: 'sofa', seatCount: 3 },
        { kind: 'sofa', seatCount: 3 },
        { kind: 'single', seatCount: 1 },
        { kind: 'single', seatCount: 1 },
      ]),
    ).toMatchObject({ singleChairCount: 2, benchCount: 2, benchSeatCount: 3, totalSeats: 8 })
  })

  it.each([
    ['round' as TableShape, DEFAULT_ROUND_SIZE],
    ['rect' as TableShape, DEFAULT_RECT_SIZE],
    ['long' as TableShape, DEFAULT_LONG_SIZE],
  ])('menata kursi campuran (2×3D + 4×1D) pada meja %s tanpa tumpang tindih', (shape, baseDims) => {
    const units = buildMixedChairUnits({ singleChairCount: 4, benchCount: 2, benchSeatCount: 3 })
    const layout = computeSmartTableLayout({
      tableX: 200,
      tableY: 200,
      tableWidth: baseDims.width,
      tableHeight: baseDims.height,
      shape,
      chairSizes: units.map((u) => ({ width: u.width, height: u.height })),
      allowShrinkToDefault: true,
    })

    expect(layout.placements).toHaveLength(6)

    // Tidak boleh ada dua kursi yang saling menimpa (termasuk rotasi)
    for (let i = 0; i < layout.placements.length; i++) {
      for (let j = i + 1; j < layout.placements.length; j++) {
        expect(rotatedBoxesIntersect(layout.placements[i], layout.placements[j])).toBe(false)
      }
    }

    // Tidak boleh ada kursi yang masuk ke dalam permukaan meja
    const tableRect = {
      x: layout.tableX,
      y: layout.tableY,
      width: layout.tableWidth,
      height: layout.tableHeight,
      rotation: 0,
    }
    for (const pl of layout.placements) {
      expect(rotatedBoxesIntersect(pl, tableRect)).toBe(false)
    }

    // Verifikasi posisi kursi panjang (indeks 0 & 1): sisi utama atas/bawah berseberangan
    const bench0 = layout.placements[0]
    const bench1 = layout.placements[1]
    const bench0Cy = bench0.y + bench0.height / 2
    const bench1Cy = bench1.y + bench1.height / 2
    const tableCy = layout.tableY + layout.tableHeight / 2
    expect(bench0Cy).toBeLessThan(tableCy)
    expect(bench1Cy).toBeGreaterThan(tableCy)
  })

  it('menghasilkan 0 kursi untuk Meja Saja (0 + 0) pada semua bentuk meja', () => {
    for (const shape of ['round', 'rect', 'long'] as const) {
      const layout = computeSmartTableLayout({
        tableX: 120,
        tableY: 160,
        tableWidth: 108,
        tableHeight: 108,
        shape,
        chairSizes: [],
        allowShrinkToDefault: true,
      })
      expect(layout.placements).toEqual([])
    }
  })
})

describe('Penamaan otomatis massal (meja & baris kursi mandiri)', () => {
  it('melanjutkan nomor tertinggi meja tanpa bentrok (Meja 1–4 + 6 -> Meja 5–10)', () => {
    const existing = ['Meja 1', 'Meja 2', 'Meja 3', 'Meja 4']
    expect(generateBulkTableNames({ prefix: 'Meja', count: 6, existingTableNames: existing })).toEqual([
      'Meja 5',
      'Meja 6',
      'Meja 7',
      'Meja 8',
      'Meja 9',
      'Meja 10',
    ])

    // Awalan khusus melanjutkan dari angka tertinggi awalan tsb
    expect(generateBulkTableNames({ prefix: 'VIP', count: 3, existingTableNames: ['VIP 1', 'VIP 2'] })).toEqual([
      'VIP 3',
      'VIP 4',
      'VIP 5',
    ])

    // Pembuatan tunggal: nama kosong sarankan nomor berikutnya; nama isi dipakai persis
    expect(generateBulkTableNames({ prefix: '', count: 1, existingTableNames: existing })).toEqual(['Meja 5'])
    expect(generateBulkTableNames({ prefix: 'Keluarga Inti', count: 1, existingTableNames: existing })).toEqual([
      'Keluarga Inti',
    ])
  })

  it('menghasilkan baris kursi berhuruf (Baris A..E) dan melanjutkan dari baris yang sudah ada', () => {
    expect(indexToRowLetter(0)).toBe('A')
    expect(indexToRowLetter(25)).toBe('Z')
    expect(indexToRowLetter(26)).toBe('AA')
    expect(rowLetterToIndex('AA')).toBe(26)

    const fresh = generateChairRowLabels({
      prefix: 'Baris',
      rowCount: 5,
      chairsPerRow: 6,
      existingChairLabels: [],
    })
    expect(fresh.map((r) => r.rowName)).toEqual(['Baris A', 'Baris B', 'Baris C', 'Baris D', 'Baris E'])
    expect(fresh[0].chairLabels).toEqual([
      'Baris A-1',
      'Baris A-2',
      'Baris A-3',
      'Baris A-4',
      'Baris A-5',
      'Baris A-6',
    ])

    const continued = generateChairRowLabels({
      prefix: 'Baris',
      rowCount: 2,
      chairsPerRow: 4,
      existingChairLabels: ['Baris A-1', 'Baris A-2', 'Baris B-1', 'Baris B-4'],
    })
    expect(continued.map((r) => r.rowName)).toEqual(['Baris C', 'Baris D'])

    // 1 kursi tunggal tanpa awalan khusus memakai format K-N / KP-N
    const single = generateChairRowLabels({
      prefix: '',
      rowCount: 1,
      chairsPerRow: 1,
      existingChairLabels: ['K-1', 'K-2'],
      chairKind: 'single',
    })
    expect(single[0].chairLabels).toEqual(['K-3'])
  })

  it('mengelompokkan 60 kursi mandiri (10 baris × 6) secara ringkas per baris', () => {
    const rows = generateChairRowLabels({ prefix: 'Baris', rowCount: 10, chairsPerRow: 6, existingChairLabels: [] })
    const chairs: Chair[] = rows.flatMap((row) =>
      row.chairLabels.map((label, idx) => ({
        id: `${row.rowName}-${idx}`,
        eventId: 'e1',
        roomId: 'r1',
        tableId: null,
        label,
        kind: 'single' as const,
        seatCount: 1,
        locked: false,
        x: 0,
        y: 0,
        width: 28,
        height: 28,
        rotation: 0,
        createdAt: '',
        updatedAt: '',
        slots: [{ guestId: null, seatedState: 'untracked' as const }],
        guestId: null,
        seatedState: 'untracked' as const,
      })),
    )

    const grouped = groupLooseChairsByRow(chairs)
    expect(grouped).toHaveLength(10)
    expect(grouped[0].label).toBe('Baris A')
    expect(grouped[0].totalSeats).toBe(6)
    expect(grouped[9].label).toBe('Baris J')
  })
})

describe('Penempatan auto-grid bebas tumpang tindih di Denah', () => {
  it('menghindari Pelaminan & meja lama serta menyusun grid rapi tanpa satu pun tumpang tindih', () => {
    const pelaminan: RectBox = { x: 360, y: 48, width: 400, height: 96 }
    const existingTables = [
      { id: 't1', x: 136, y: 192, width: 108, height: 108, rotation: 0 },
      { id: 't2', x: 360, y: 192, width: 108, height: 108, rotation: 0 },
    ]
    const obstacles = collectFloorObstacles({
      tables: existingTables,
      chairs: [],
      blocks: [pelaminan],
    })

    const planned = planBulkTablesOnFloor({
      names: ['Meja 3', 'Meja 4', 'Meja 5', 'Meja 6', 'Meja 7', 'Meja 8'],
      shape: 'round',
      mix: { singleChairCount: 4, benchCount: 2, benchSeatCount: 3 },
      obstacles,
    })

    expect(planned).toHaveLength(6)

    // Semua meja baru memiliki koordinat berbeda (tidak menumpuk di satu titik)
    const coordSet = new Set(planned.map((p) => `${p.x}:${p.y}`))
    expect(coordSet.size).toBe(6)

    const newUnitBoxes = planned.map((p) =>
      computeTableUnitBounds(
        { x: p.x, y: p.y, width: p.width, height: p.height, rotation: 0 },
        p.chairs,
        0,
      ),
    )

    // Zero overlap terhadap Pelaminan dan meja lama
    for (const box of newUnitBoxes) {
      for (const obs of obstacles) {
        expect(boxesOverlap(box, obs, 0, 0)).toBe(false)
      }
    }

    // Zero overlap antar sesama meja baru dalam batch
    for (let i = 0; i < newUnitBoxes.length; i++) {
      for (let j = i + 1; j < newUnitBoxes.length; j++) {
        expect(boxesOverlap(newUnitBoxes[i], newUnitBoxes[j], 0, 0)).toBe(false)
      }
    }
  })

  it('meluas ke jalur kosong di bawah saat lantai penuh tanpa tumpang tindih', () => {
    // Simulasikan lantai yang penuh hingga y = 760
    const denseObstacles: RectBox[] = []
    for (let row = 0; row < 3; row++) {
      for (let col = 0; col < 4; col++) {
        denseObstacles.push({
          x: 64 + col * 256,
          y: 160 + row * 220,
          width: 200,
          height: 180,
        })
      }
    }

    const slots = computeAutoGridPlacements({
      obstacles: denseObstacles,
      items: Array.from({ length: 4 }, () => ({ width: 184, height: 184 })),
    })

    expect(slots).toHaveLength(4)
    const placedBoxes: RectBox[] = slots.map((s) => ({ x: s.x, y: s.y, width: 184, height: 184 }))

    for (const box of placedBoxes) {
      for (const obs of denseObstacles) {
        expect(boxesOverlap(box, obs, 0, 0)).toBe(false)
      }
    }
    // Semua 4 meja baru meluas rapi sejajar pada satu baris baru di bawah penghalang
    const uniqueYs = new Set(slots.map((s) => s.y))
    expect(uniqueYs.size).toBe(1)
    expect(slots[0].y).toBeGreaterThan(740)
  })

  it('menjajarkan baris kursi mandiri (Baris A..E) horizontal merata & bertumpuk rapi dengan jarak lorong', () => {
    const pelaminan: RectBox = { x: 360, y: 48, width: 400, height: 96 }
    const rows = generateChairRowLabels({
      prefix: 'Baris',
      rowCount: 5,
      chairsPerRow: 6,
      existingChairLabels: [],
    })

    const chairs = planBulkChairRowsOnFloor({
      rows,
      chairKind: 'single',
      seatCountPerChair: 1,
      obstacles: [pelaminan],
    })

    expect(chairs).toHaveLength(30)

    // Setiap baris sejajar pada Y yang sama dengan jarak X seragam
    const ysPerRow: number[] = []
    for (let r = 0; r < 5; r++) {
      const slice = chairs.slice(r * 6, r * 6 + 6)
      const rowY = slice[0].y
      ysPerRow.push(rowY)
      for (const ch of slice) {
        expect(ch.y).toBe(rowY)
        expect(boxesOverlap(rotatedRectBounds(ch), pelaminan, 0, 0)).toBe(false)
      }
      const stepX = slice[1].x - slice[0].x
      expect(stepX).toBeGreaterThan(slice[0].width)
      for (let c = 1; c < slice.length; c++) {
        expect(slice[c].x - slice[c - 1].x).toBeCloseTo(stepX, 1)
      }
    }

    // Jarak antar baris konsisten & selalu memiliki ruang lorong
    const stepY = ysPerRow[1] - ysPerRow[0]
    expect(stepY).toBeGreaterThan(chairs[0].height)
    for (let r = 1; r < ysPerRow.length; r++) {
      expect(ysPerRow[r] - ysPerRow[r - 1]).toBe(stepY)
    }

    // Tidak ada kursi yang saling menimpa
    for (let i = 0; i < chairs.length; i++) {
      for (let j = i + 1; j < chairs.length; j++) {
        expect(boxesOverlap(rotatedRectBounds(chairs[i]), rotatedRectBounds(chairs[j]), 0, 0)).toBe(false)
      }
    }
  })
})
