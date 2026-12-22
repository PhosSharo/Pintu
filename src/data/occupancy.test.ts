import { describe, expect, it } from 'vitest'
import { buildGuests, indexOccupancyByChair, mapChair } from './queries'
import type { ChairOccupancy } from './types'

const EVENT = 'e1'
const ROOM = 'r1'
const TABLE = 'tbl1'

/** Kursi tunggal: satu dudukan di slot 0. */
const single = (id: string, tableId: string | null = TABLE) => ({
  id,
  event_id: EVENT,
  room_id: ROOM,
  table_id: tableId,
  label: id,
  kind: 'single',
  seat_count: 1,
  x: 0,
  y: 0,
  width: 28,
  height: 28,
  rotation: 0,
  locked: false,
  created_at: '',
  updated_at: '',
})

/** Kursi panjang: tiga dudukan. */
const longChair = (id: string, seats: number, tableId: string | null = TABLE) => ({
  ...single(id, tableId),
  kind: 'sofa',
  seat_count: seats,
  width: 96,
})

const occ = (chairId: string, slotIndex: number, guestId: string): ChairOccupancy => ({
  id: `${chairId}:${slotIndex}:${guestId}`,
  eventId: EVENT,
  chairId,
  slotIndex,
  guestId,
  seatedState: 'untracked',
  seatedUpdatedAt: null,
})

const guestRow = (id: string, name: string) => ({
  id,
  event_id: EVENT,
  title: null,
  name,
  people_invited: 1,
  category_id: null,
  table_id: TABLE,
  area_id: null,
  attendance_status: 'belum_hadir',
  note: '',
  is_walk_in: false,
  invite_token: `tok${id}`,
  phone_wa: null,
  wa_sent_at: null,
  rsvp_status: 'pending',
  rsvp_pax: null,
  rsvp_note: null,
  rsvp_at: null,
  souvenir_claimed: false,
  gift_note: null,
  created_at: '',
  updated_at: '',
})

describe('Pemetaan kursi ke tamu (satu kursi = satu dudukan sendiri)', () => {
  it('setiap kursi hanya mendapat dudukan miliknya sendiri, tanpa kebocoran', () => {
    const chairs = [single('c1'), single('c2'), single('c3')]
    const occupancy = [occ('c1', 0, 'g1'), occ('c2', 0, 'g2'), occ('c3', 0, 'g3')]
    const byChair = indexOccupancyByChair(occupancy)

    const mapped = chairs.map((c) => mapChair(c, byChair.get(c.id) ?? []))
    expect(mapped.map((c) => c.guestId)).toEqual(['g1', 'g2', 'g3'])
    expect(mapped.map((c) => c.slots[0].guestId)).toEqual(['g1', 'g2', 'g3'])
  })

  it('kursi kosong tetap kosong walau tamu lain duduk di kursi sebelah', () => {
    const chairs = [single('c1'), single('c2')]
    const byChair = indexOccupancyByChair([occ('c1', 0, 'g1')])
    const mapped = chairs.map((c) => mapChair(c, byChair.get(c.id) ?? []))
    expect(mapped[0].guestId).toBe('g1')
    expect(mapped[1].guestId).toBeNull()
    expect(mapped[1].slots.every((s) => s.guestId === null)).toBe(true)
  })

  it('menolak kebocoran bila pemanggil keliru memberi dudukan kursi lain', () => {
    // Regresi: sebelumnya seluruh dudukan acara diteruskan ke setiap kursi.
    const all = [occ('c1', 0, 'g1'), occ('c2', 0, 'g2')]
    const mapped = mapChair(single('c2'), all)
    expect(mapped.guestId).toBe('g2')
    expect(mapped.slots).toHaveLength(1)
  })

  it('kursi panjang memetakan beberapa tamu ke dudukan yang tepat', () => {
    const chair = longChair('sofa', 3)
    const occupancy = [occ('sofa', 0, 'g1'), occ('sofa', 2, 'g3')]
    const mapped = mapChair(chair, occupancy)
    expect(mapped.slots.map((s) => s.guestId)).toEqual(['g1', null, 'g3'])
    expect(mapped.guestId).toBe('g1')
  })

  it('tiga tamu berbeda di kursi berbeda pada satu meja tampil persis di kursinya masing-masing', () => {
    const rows = [guestRow('g1', 'Ani'), guestRow('g2', 'Budi'), guestRow('g3', 'Citra')]
    const occupancy = [occ('c1', 0, 'g1'), occ('c2', 0, 'g2'), occ('c3', 0, 'g3')]
    const chairRows = [single('c1'), single('c2'), single('c3'), single('c4')]
    const byChair = indexOccupancyByChair(occupancy)
    const chairs = chairRows.map((c) => mapChair(c, byChair.get(c.id) ?? []))
    const chairById = new Map(chairs.map((c) => [c.id, c]))

    const guests = buildGuests(rows, occupancy, chairById, new Map())
    const byId = new Map(guests.map((g) => [g.id, g]))
    expect(byId.get('g1')?.chairIds).toEqual(['c1'])
    expect(byId.get('g2')?.chairIds).toEqual(['c2'])
    expect(byId.get('g3')?.chairIds).toEqual(['c3'])

    // Setiap kursi milik tepat satu tamu, dan kursi keempat tetap kosong.
    const owners = chairs.map((c) => c.guestId)
    expect(owners).toEqual(['g1', 'g2', 'g3', null])
    expect(new Set(owners.filter(Boolean)).size).toBe(3)
  })

  it('tamu dengan beberapa kursi (roleplay rombongan) mengumpulkan seluruh kursinya', () => {
    const rows = [guestRow('g1', 'Rombongan')]
    const occupancy = [occ('c1', 0, 'g1'), occ('c2', 0, 'g1')]
    const byChair = indexOccupancyByChair(occupancy)
    const chairs = [single('c1'), single('c2')].map((c) => mapChair(c, byChair.get(c.id) ?? []))
    const chairById = new Map(chairs.map((c) => [c.id, c]))
    const guests = buildGuests(rows, occupancy, chairById, new Map())
    expect(guests[0].chairIds.sort()).toEqual(['c1', 'c2'])
    // Kedua kursi tetap menunjuk ke tamu yang sama (duduk di dua unit).
    expect(chairs.every((c) => c.guestId === 'g1')).toBe(true)
  })

  it('tamu di meja berbeda tidak saling menimpa', () => {
    const rows = [guestRow('g1', 'Ani'), guestRow('g2', 'Budi')]
    const occupancy = [occ('a1', 0, 'g1'), occ('b1', 0, 'g2')]
    const byChair = indexOccupancyByChair(occupancy)
    const chairs = [single('a1', 'tblA'), single('b1', 'tblB')].map((c) => mapChair(c, byChair.get(c.id) ?? []))
    expect(chairs[0].guestId).toBe('g1')
    expect(chairs[1].guestId).toBe('g2')
    const chairById = new Map(chairs.map((c) => [c.id, c]))
    const guests = buildGuests(rows, occupancy, chairById, new Map())
    expect(guests.find((g) => g.id === 'g1')?.chairIds).toEqual(['a1'])
    expect(guests.find((g) => g.id === 'g2')?.chairIds).toEqual(['b1'])
  })
})
