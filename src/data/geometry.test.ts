import { describe, expect, it } from 'vitest'
import {
  canonicalizeChairGeometry,
  computeLooseChairPlacements,
  computeSmartTableLayout,
  DEFAULT_CHAIR_SIZE,
  DEFAULT_RECT_SIZE,
  ensureUnclippedBlockSize,
  flipAngle,
  getChairFreeSlotCount,
  getChairSlots,
  matchFacilityPreset,
  normalizeAngle,
  summarizeChairSlots,
} from './geometry'
import { planLooseSeating, planTableSeating } from './seating'
import { nextAvailableTableName, nextDuplicateTableName } from './floorplan'
import { mapError } from './mutations'

const makeChair = (over: Partial<Parameters<typeof getChairSlots>[0]> & { id?: string }) => ({
  id: over.id ?? 'c1',
  seatCount: over.seatCount ?? 1,
  slots: over.slots ?? [],
})

describe('Tata letak Denah', () => {
  it('tidak pernah menumpuk kursi panjang di sekeliling meja persegi dan memperbesar meja', () => {
    const layout = computeSmartTableLayout({
      tableX: 100,
      tableY: 100,
      tableWidth: DEFAULT_RECT_SIZE.width,
      tableHeight: DEFAULT_RECT_SIZE.height,
      shape: 'rect',
      chairSizes: Array.from({ length: 4 }, () => ({ width: 136, height: 32 })),
      allowShrinkToDefault: true,
    })
    expect(layout.tableWidth).toBeGreaterThan(DEFAULT_RECT_SIZE.width)
    expect(layout.placements).toHaveLength(4)

    const boxes = layout.placements
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i]
        const b = boxes[j]
        const overlapX = a.x < b.x + b.width && a.x + a.width > b.x
        const overlapY = a.y < b.y + b.height && a.y + a.height > b.y
        expect(overlapX && overlapY).toBe(false)
      }
    }
  })

  it('menyusun kursi mandiri rapi tanpa tumpang tindih dan mendukung rotasi', () => {
    const placed = computeLooseChairPlacements({ originX: 300, originY: 300, count: 5 })
    expect(placed).toHaveLength(5)
    const unique = new Set(placed.map((p) => `${p.x}:${p.y}`))
    expect(unique.size).toBe(5)
    for (const p of placed) {
      expect(p.width).toBe(DEFAULT_CHAIR_SIZE.width)
      expect(p.rotation).toBe(0)
    }
  })

  it('menormalkan sudut, membalik arah hadap, dan mengkanonikalisasi kursi panjang tegak', () => {
    expect(normalizeAngle(-90)).toBe(270)
    expect(normalizeAngle(720)).toBe(0)
    expect(flipAngle(90, 'horizontal')).toBe(270)
    expect(flipAngle(0, 'vertical')).toBe(180)
    expect(flipAngle(0, 'horizontal', true)).toBe(180)
    const canon = canonicalizeChairGeometry({ x: 10, y: 10, width: 32, height: 104, rotation: 0 })
    expect(canon.width).toBe(104)
    expect(canon.height).toBe(32)
    expect(canon.rotation).toBe(270)
  })

  it('melebarkan label fasilitas/area agar teks tidak terpotong', () => {
    const narrow = ensureUnclippedBlockSize({ label: 'Prasmanan Utama Keluarga', width: 80, height: 48 })
    expect(narrow.expanded).toBe(true)
    expect(narrow.width).toBeGreaterThan(80)
    expect(matchFacilityPreset('Pelaminan').kind).toBe('stage')
    expect(matchFacilityPreset('Area Keluarga')).toEqual({ isFacility: false, kind: 'label' })
  })

  it('membaca dudukan kursi panjang dan meringkas status duduk', () => {
    const chair = makeChair({
      seatCount: 3,
      slots: [
        { guestId: 'g1', seatedState: 'duduk' as const },
        { guestId: null, seatedState: 'untracked' as const },
        { guestId: 'g2', seatedState: 'untracked' as const },
      ],
    })
    expect(getChairSlots(chair)).toHaveLength(3)
    expect(getChairFreeSlotCount(chair)).toBe(1)
    expect(summarizeChairSlots(getChairSlots(chair))).toMatchObject({ guestId: 'g1', seatedState: 'duduk' })
  })
})

describe('Perencanaan penempatan kursi', () => {
  const chair = (
    id: string,
    tableId: string | null,
    slots: { guestId: string | null; seatedState: 'duduk' | 'untracked' | 'sedang_pergi' }[],
  ) => ({
    id,
    eventId: 'e1',
    roomId: 'r1',
    tableId,
    label: id,
    kind: slots.length > 1 ? ('sofa' as const) : ('single' as const),
    seatCount: slots.length,
    locked: false,
    x: 0,
    y: 0,
    width: 28,
    height: 28,
    rotation: 0,
    createdAt: '',
    updatedAt: '',
    slots,
    guestId: slots.find((s) => s.guestId)?.guestId ?? null,
    seatedState: 'untracked' as const,
    seatedUpdatedAt: undefined,
  })

  it('mengutamakan satu kursi panjang yang memuat seluruh rombongan', () => {
    const chairs = [
      chair('A', 't1', [{ guestId: null, seatedState: 'untracked' }]),
      chair('B', 't1', [
        { guestId: null, seatedState: 'untracked' },
        { guestId: null, seatedState: 'untracked' },
        { guestId: null, seatedState: 'untracked' },
      ]),
    ]
    const plan = planTableSeating(chairs, 'g1', 3)
    expect(plan.choices.map((c) => c.chairId)).toEqual(['B', 'B', 'B'])
    expect(plan.choices.map((c) => c.slotIndex)).toEqual([0, 1, 2])
  })

  it('memecah rombongan ke beberapa kursi tunggal bila perlu', () => {
    const chairs = [
      chair('A', 't1', [{ guestId: null, seatedState: 'untracked' }]),
      chair('B', 't1', [{ guestId: 'x', seatedState: 'duduk' }]),
      chair('C', 't1', [{ guestId: null, seatedState: 'untracked' }]),
    ]
    const plan = planTableSeating(chairs, 'g1', 2)
    expect(plan.choices.map((c) => c.chairId)).toEqual(['A', 'C'])
  })

  it('memilih kursi tanpa meja terdekat ketika rombongan tidak muat di satu kursi', () => {
    const chairs = [
      chair('L1', null, [{ guestId: null, seatedState: 'untracked' }]),
      chair('L2', null, [{ guestId: null, seatedState: 'untracked' }]),
    ]
    const plan = planLooseSeating(chairs, 'g1', 2)
    expect(plan.choices).toHaveLength(2)
    expect(new Set(plan.choices.map((c) => c.chairId)).size).toBe(2)
  })
})

describe('Penomoran meja otomatis', () => {
  it('memilih nomor bebas tanpa duplikat meski ada celah, spasi ganda, atau permintaan bersamaan', () => {
    const existing = [
      { name: 'Meja 1' },
      { name: 'meja   2 ' },
      { name: 'Meja 4' },
      { name: 'Meja 4' },
    ]
    expect(nextAvailableTableName(existing)).toBe('Meja 3')
    expect(nextAvailableTableName(existing, new Set(['meja 3']))).toBe('Meja 5')
  })

  it('menghindari label ganda saat menduplikasi meja bernomor maupun meja bernama khusus', () => {
    const existing = [{ name: 'Meja 1' }, { name: 'Meja 2' }, { name: 'VIP Keluarga' }, { name: 'VIP Keluarga (2)' }]
    expect(nextDuplicateTableName('Meja 2', existing)).toBe('Meja 3')
    expect(nextDuplicateTableName('VIP Keluarga', existing)).toBe('VIP Keluarga (3)')
  })
})

describe('Pemetaan galat database ke pesan pengguna', () => {
  it('menerjemahkan bentrokan kursi, kuota, kedaluwarsa, dan izin peran', () => {
    expect(mapError({ message: 'KURSI_TERISI' }).code).toBe('SEAT_TAKEN')
    expect(mapError({ message: 'KURSI_TERISI' }).message).toContain('Kursi sudah terisi')
    expect(mapError({ message: 'Batas jumlah acara (1) telah tercapai.' }).code).toBe('QUOTA')
    expect(mapError({ message: 'Masa aktif akun telah berakhir.' }).code).toBe('EXPIRED')
    expect(mapError({ message: 'new row violates row-level security policy', code: '42501' }).code).toBe('FORBIDDEN')
  })
})
