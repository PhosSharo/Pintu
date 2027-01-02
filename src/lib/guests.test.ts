import { describe, expect, it } from 'vitest'
import type { Chair, Guest } from '../data/types'
import {
  matchesGuestNameQuery,
  matchesTamuFilters,
  resolveSeatAlertTone,
  type TamuGuestFilters,
} from './guests'

function makeGuest(overrides: Partial<Guest> = {}): Guest {
  return {
    id: 'g-1',
    eventId: 'ev-1',
    title: 'Bapak',
    name: 'Andi Pratama',
    peopleInvited: 2,
    categoryId: 'cat-pria',
    category: 'Pihak Pria',
    categoryColor: '#2F6F55',
    tierId: 'tier-vip',
    tier: 'VIP',
    tierColor: '#5B2E8A',
    tierIsPriority: true,
    tableId: 'tbl-1',
    areaId: 'area-1',
    isVip: true,
    attendanceStatus: 'belum_hadir',
    note: '',
    isWalkIn: false,
    inviteToken: 'tok-1',
    phoneWa: '081234567890',
    sessionScope: 'all',
    waInviteStatus: 'unsent',
    waSentAt: null,
    rsvpStatus: 'pending',
    rsvpPax: null,
    rsvpNote: null,
    rsvpAt: null,
    souvenirClaimed: false,
    giftNote: null,
    createdAt: '2026-12-28T00:00:00Z',
    updatedAt: '2026-12-28T00:00:00Z',
    chairIds: [],
    seatedState: 'untracked',
    ...overrides,
  }
}

function makeChair(overrides: Partial<Chair> = {}): Chair {
  return {
    id: 'ch-1',
    eventId: 'ev-1',
    roomId: 'room-1',
    tableId: 'tbl-1',
    label: 'A-1',
    kind: 'single',
    seatCount: 1,
    locked: false,
    x: 0,
    y: 0,
    width: 40,
    height: 40,
    rotation: 0,
    createdAt: '2026-12-28T00:00:00Z',
    updatedAt: '2026-12-28T00:00:00Z',
    slots: [{ guestId: 'g-1', seatedState: 'duduk' }],
    guestId: 'g-1',
    seatedState: 'duduk',
    ...overrides,
  }
}

const BASE_FILTERS: TamuGuestFilters = {
  query: '',
  categoryId: 'all',
  tierId: 'all',
  areaId: null,
  attendance: 'all',
  seat: 'all',
  waStatus: 'all',
}

describe('matchesGuestNameQuery (pencarian khusus nama tamu)', () => {
  const agus = makeGuest({
    id: 'g-agus',
    title: 'Bpk.',
    name: 'Agus Setiawan',
    tier: 'VIP',
    category: 'Pihak Pria',
    note: 'Meja 1 kursi dekat pintu lansia',
    phoneWa: '081234567890',
  })

  it('mencocokkan nama dan gabungan gelar + nama secara bebas kapital, diakritik, dan spasi', () => {
    expect(matchesGuestNameQuery(agus, '')).toBe(true)
    expect(matchesGuestNameQuery(agus, '   ')).toBe(true)
    expect(matchesGuestNameQuery(agus, 'Agus')).toBe(true)
    expect(matchesGuestNameQuery(agus, '  agus  ')).toBe(true)
    expect(matchesGuestNameQuery(agus, 'Bpk. Agus')).toBe(true)
    expect(matchesGuestNameQuery(agus, 'bpk agus')).toBe(true)
    expect(matchesGuestNameQuery(agus, 'Bpk.Agus')).toBe(true)
    expect(matchesGuestNameQuery(agus, 'Setiawan Agus')).toBe(true)
    expect(matchesGuestNameQuery({ title: 'Bpk', name: 'Agus' }, 'Bpk. Agus')).toBe(true)
    expect(matchesGuestNameQuery({ salutation: 'Ibu', name: 'Réné Wijaya' }, 'ibu rene')).toBe(true)
  })

  it('tidak mencocokkan kategori/tipe (VIP/Reguler/Umum), meja, kursi, pihak, nomor HP, atau catatan', () => {
    expect(matchesGuestNameQuery(agus, 'VIP')).toBe(false)
    expect(matchesGuestNameQuery(agus, 'Reguler')).toBe(false)
    expect(matchesGuestNameQuery(agus, 'Umum')).toBe(false)
    expect(matchesGuestNameQuery(agus, 'Meja 1')).toBe(false)
    expect(matchesGuestNameQuery(agus, 'A-1')).toBe(false)
    expect(matchesGuestNameQuery(agus, 'Pihak Pria')).toBe(false)
    expect(matchesGuestNameQuery(agus, 'Pihak Wanita')).toBe(false)
    expect(matchesGuestNameQuery(agus, '081234567890')).toBe(false)
    expect(matchesGuestNameQuery(agus, 'dekat pintu')).toBe(false)
    expect(matchesGuestNameQuery(agus, 'lansia')).toBe(false)
  })
})

describe('matchesTamuFilters (komposisi filter Status WA dengan filter Tamu lain)', () => {
  const guests: Guest[] = [
    makeGuest({
      id: 'g-1',
      name: 'Andi Pratama',
      categoryId: 'cat-pria',
      tierId: 'tier-vip',
      tableId: 'tbl-1',
      attendanceStatus: 'hadir',
      waInviteStatus: 'sent_manual',
      waSentAt: '2026-12-28T08:00:00Z',
    }),
    makeGuest({
      id: 'g-2',
      name: 'Budi Santoso',
      categoryId: 'cat-pria',
      tierId: 'tier-vip',
      tableId: null,
      attendanceStatus: 'belum_hadir',
      waInviteStatus: 'unsent',
      waSentAt: null,
    }),
    makeGuest({
      id: 'g-3',
      name: 'Citra Dewi',
      categoryId: 'cat-wanita',
      tierId: 'tier-reg',
      tier: 'Reguler',
      tierIsPriority: false,
      tableId: 'tbl-2',
      attendanceStatus: 'belum_hadir',
      waInviteStatus: 'sent_manual',
      waSentAt: '2026-12-28T09:00:00Z',
    }),
    makeGuest({
      id: 'g-4',
      name: 'Dian Kusuma',
      categoryId: 'cat-wanita',
      tierId: 'tier-reg',
      tier: 'Reguler',
      tierIsPriority: false,
      tableId: null,
      attendanceStatus: 'tidak_hadir',
      waInviteStatus: 'unsent',
      waSentAt: null,
    }),
  ]

  const arrivedById = new Map<string, number>([['g-1', 2]])
  const tableNameById = new Map<string, string>([
    ['tbl-1', 'Meja 1'],
    ['tbl-2', 'Meja 2'],
  ])
  const chairsByGuest = new Map<string, Chair[]>([['g-1', [makeChair({ id: 'ch-1', guestId: 'g-1' })]]])

  const filterWith = (partial: Partial<TamuGuestFilters>) =>
    guests
      .filter((g) =>
        matchesTamuFilters(
          g,
          {
            tableName: g.tableId ? tableNameById.get(g.tableId) : undefined,
            guestChairs: chairsByGuest.get(g.id),
            arrivedCount: arrivedById.get(g.id) ?? 0,
          },
          { ...BASE_FILTERS, ...partial },
        ),
      )
      .map((g) => g.id)

  it('memfilter all, unsent, dan sent secara tepat', () => {
    expect(filterWith({ waStatus: 'all' })).toEqual(['g-1', 'g-2', 'g-3', 'g-4'])
    expect(filterWith({ waStatus: 'sent' })).toEqual(['g-1', 'g-3'])
    expect(filterWith({ waStatus: 'unsent' })).toEqual(['g-2', 'g-4'])
  })

  it('mengombinasikan Status WA dengan Tipe, Kategori, Kehadiran, Kursi, dan pencarian khusus nama', () => {
    expect(filterWith({ waStatus: 'sent', tierId: 'tier-vip', attendance: 'arrived' })).toEqual(['g-1'])
    expect(filterWith({ waStatus: 'sent', categoryId: 'cat-wanita', seat: 'assigned' })).toEqual(['g-3'])
    expect(filterWith({ waStatus: 'unsent', seat: 'unassigned', attendance: 'pending' })).toEqual(['g-2'])
    expect(filterWith({ waStatus: 'unsent', attendance: 'absent' })).toEqual(['g-4'])
    // Pencarian teks pada Tamu hanya mencocokkan nama/gelar tamu (bukan meja, kursi, tipe, kategori, atau catatan)
    expect(filterWith({ waStatus: 'sent', query: 'Citra' })).toEqual(['g-3'])
    expect(filterWith({ waStatus: 'sent', query: 'Bapak Andi' })).toEqual(['g-1'])
    expect(filterWith({ waStatus: 'sent', query: 'Meja 2' })).toEqual([])
    expect(filterWith({ waStatus: 'all', query: 'VIP' })).toEqual([])
    expect(filterWith({ waStatus: 'all', query: 'Pihak Pria' })).toEqual([])
    expect(filterWith({ waStatus: 'all', query: 'A-1' })).toEqual([])
    expect(filterWith({ waStatus: 'unsent', query: 'Andi' })).toEqual([])
  })
})

describe('resolveSeatAlertTone (kejujuran warna operasional indikator Kosong di Pintu)', () => {
  it('menghasilkan warning saat tamu Hadir tetapi kursi masih Kosong', () => {
    expect(
      resolveSeatAlertTone({ hasSeat: false, attendanceStatus: 'hadir', arrivedCount: 2 }),
    ).toBe('warning')
    expect(
      resolveSeatAlertTone({ hasSeat: false, attendanceStatus: 'belum_hadir', arrivedCount: 1 }),
    ).toBe('warning')
  })

  it('menghasilkan neutral saat tamu Belum Hadir atau Tidak Hadir dengan kursi Kosong', () => {
    expect(
      resolveSeatAlertTone({ hasSeat: false, attendanceStatus: 'belum_hadir', arrivedCount: 0 }),
    ).toBe('neutral')
    expect(
      resolveSeatAlertTone({ hasSeat: false, attendanceStatus: 'tidak_hadir', arrivedCount: 0 }),
    ).toBe('neutral')
  })

  it('menghasilkan assigned saat tamu sudah memiliki meja atau kursi', () => {
    expect(
      resolveSeatAlertTone({ hasSeat: true, attendanceStatus: 'hadir', arrivedCount: 2 }),
    ).toBe('assigned')
    expect(
      resolveSeatAlertTone({ hasSeat: true, attendanceStatus: 'belum_hadir', arrivedCount: 0 }),
    ).toBe('assigned')
    expect(
      resolveSeatAlertTone({ hasSeat: true, attendanceStatus: 'tidak_hadir', arrivedCount: 0 }),
    ).toBe('assigned')
  })
})
