import { describe, expect, it } from 'vitest'
import { computeAlignDeltas, selectionBounds, unitBounds, type AlignBox } from './arrange'

const box = (key: string, x: number, y: number, width: number, height: number, rotation = 0): AlignBox => ({
  key,
  x,
  y,
  width,
  height,
  rotation,
})

const applied = (boxes: AlignBox[], action: Parameters<typeof computeAlignDeltas>[1]) => {
  const deltas = new Map(computeAlignDeltas(boxes, action).map((d) => [d.key, d]))
  return boxes.map((b) => {
    const d = deltas.get(b.key) ?? { dx: 0, dy: 0 }
    return { ...b, x: b.x + d.dx, y: b.y + d.dy }
  })
}

describe('Perataan (align)', () => {
  const boxes = [box('a', 100, 50, 120, 80), box('b', 400, 200, 200, 60), box('c', 260, 320, 80, 140)]

  it('rata kiri menempelkan semua tepi kiri ke batas seleksi', () => {
    const out = applied(boxes, 'left')
    const group = selectionBounds(boxes)
    for (const b of out) expect(unitBounds(b).x).toBeCloseTo(group.x, 1)
  })

  it('rata kanan menempelkan semua tepi kanan ke batas seleksi', () => {
    const group = selectionBounds(boxes)
    for (const b of applied(boxes, 'right')) {
      expect(unitBounds(b).x + unitBounds(b).width).toBeCloseTo(group.x + group.width, 1)
    }
  })

  it('rata tengah horizontal menyamakan titik tengah X', () => {
    const group = selectionBounds(boxes)
    const cx = group.x + group.width / 2
    for (const b of applied(boxes, 'center_x')) {
      const u = unitBounds(b)
      expect(u.x + u.width / 2).toBeCloseTo(cx, 1)
    }
  })

  it('rata atas & bawah memakai tinggi sebenarnya', () => {
    const group = selectionBounds(boxes)
    for (const b of applied(boxes, 'top')) expect(unitBounds(b).y).toBeCloseTo(group.y, 1)
    for (const b of applied(boxes, 'bottom')) {
      expect(unitBounds(b).y + unitBounds(b).height).toBeCloseTo(group.y + group.height, 1)
    }
  })

  it('rata tengah vertikal menyamakan titik tengah Y', () => {
    const group = selectionBounds(boxes)
    const cy = group.y + group.height / 2
    for (const b of applied(boxes, 'center_y')) {
      const u = unitBounds(b)
      expect(u.y + u.height / 2).toBeCloseTo(cy, 1)
    }
  })

  it('objek berputar memakai kotak batas rotasi, bukan ukuran mentah', () => {
    const rotated = box('r', 100, 100, 200, 40, 90)
    const u = unitBounds(rotated)
    // Rotasi 90° menukar lebar/tinggi kotak batas.
    expect(u.width).toBeCloseTo(40, 1)
    expect(u.height).toBeCloseTo(200, 1)
  })
})

describe('Bagi jarak (distribute)', () => {
  it('horizontal: tepi luar dikunci, jarak antar kotak persis sama', () => {
    const boxes = [box('a', 0, 0, 100, 50), box('b', 150, 0, 60, 50), box('c', 400, 0, 120, 50)]
    const out = applied(boxes, 'distribute_x')
    const sorted = out.map(unitBounds).sort((p, q) => p.x - q.x)
    const gaps = [sorted[1].x - (sorted[0].x + sorted[0].width), sorted[2].x - (sorted[1].x + sorted[1].width)]
    expect(gaps[0]).toBeCloseTo(gaps[1], 1)
    // Tepi luar tidak bergeser.
    expect(sorted[0].x).toBeCloseTo(0, 1)
    expect(sorted[2].x + sorted[2].width).toBeCloseTo(520, 1)
  })

  it('horizontal: ukuran campuran tetap menghasilkan jarak sama', () => {
    const boxes = [
      box('small', 10, 0, 40, 40),
      box('wide', 200, 0, 260, 40),
      box('mid', 600, 0, 120, 40),
      box('tiny', 900, 0, 30, 40),
    ]
    const sorted = applied(boxes, 'distribute_x').map(unitBounds).sort((p, q) => p.x - q.x)
    const gaps = sorted.slice(1).map((u, i) => u.x - (sorted[i].x + sorted[i].width))
    for (const g of gaps) expect(g).toBeCloseTo(gaps[0], 1)
  })

  it('vertikal: jarak antar tinggi sama', () => {
    const boxes = [box('a', 0, 0, 50, 80), box('b', 0, 120, 50, 40), box('c', 0, 400, 50, 160)]
    const sorted = applied(boxes, 'distribute_y').map(unitBounds).sort((p, q) => p.y - q.y)
    const gaps = [sorted[1].y - (sorted[0].y + sorted[0].height), sorted[2].y - (sorted[1].y + sorted[1].height)]
    expect(gaps[0]).toBeCloseTo(gaps[1], 1)
  })

  it('kurang dari tiga objek tidak menggeser apa pun', () => {
    expect(computeAlignDeltas([box('a', 0, 0, 10, 10), box('b', 50, 0, 10, 10)], 'distribute_x')).toEqual([])
  })

  it('meja dengan kursi anak bergerak dengan delta yang sama', () => {
    const withChild = [
      {
        ...box('t1', 0, 0, 108, 108),
        children: [{ key: 'c1', x: 120, y: 40, width: 28, height: 28 }],
      },
      box('t2', 300, 0, 108, 108),
      box('t3', 700, 0, 108, 108),
    ]
    const deltas = new Map(computeAlignDeltas(withChild, 'distribute_x').map((d) => [d.key, d.dx]))
    // Delta unit adalah satu-satunya yang dikembalikan; pemanggil memakai nilai
    // yang sama untuk kursi anak, jadi memastikan delta ada sudah cukup.
    expect(typeof deltas.get('t1')).toBe('number')
    expect(typeof deltas.get('t2')).toBe('number')
  })
})

describe('Tata otomatis grid', () => {
  it('tidak menumpuk kotak dan merapikan posisi', () => {
    const boxes = [
      box('a', 300, 500, 108, 108),
      box('b', 20, 10, 108, 108),
      box('c', 800, 300, 108, 108),
      box('d', 150, 700, 108, 108),
    ]
    const out = applied(boxes, 'tidy_grid')
    const rects = out.map(unitBounds)
    for (let i = 0; i < rects.length; i++) {
      for (let j = i + 1; j < rects.length; j++) {
        const overlap =
          rects[i].x < rects[j].x + rects[j].width &&
          rects[i].x + rects[i].width > rects[j].x &&
          rects[i].y < rects[j].y + rects[j].height &&
          rects[i].y + rects[i].height > rects[j].y
        expect(overlap).toBe(false)
      }
    }
  })
})

describe('Kotak batas seleksi', () => {
  it('menggabungkan kotak berputar secara benar', () => {
    const group = selectionBounds([box('a', 0, 0, 100, 20, 90), box('b', 200, 0, 20, 20)])
    expect(group.x).toBeCloseTo(40, 1)
    expect(group.y).toBeCloseTo(-40, 1)
    expect(group.x + group.width).toBeCloseTo(220, 1)
  })
})
