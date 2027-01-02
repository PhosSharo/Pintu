import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { EventWish, Guest } from '../../data/types'
import CoupleWishesFeed from './CoupleWishesFeed'
import {
  countCoupleWishes,
  filterCoupleWishes,
  formatWishThreadTimestamp,
  hasCoupleReply,
  matchesCoupleWishFilter,
  resolveWishGuestTag,
} from './wishThread'

function makeWish(overrides: Partial<EventWish> & { id: string }): EventWish {
  return {
    eventId: 'evt-1',
    guestId: null,
    authorName: 'Tamu Undangan',
    message: 'Selamat menempuh hidup baru, semoga sakinah mawaddah warahmah.',
    moderationStatus: 'approved',
    moderatedAt: '2026-12-28T11:15:00.000Z',
    coupleReply: null,
    coupleRepliedAt: null,
    createdAt: '2026-12-28T11:13:00.000Z',
    ...overrides,
  }
}

function makeGuest(overrides: Partial<Guest> & { id: string; name: string }): Guest {
  return {
    eventId: 'evt-1',
    title: null,
    peopleInvited: 2,
    categoryId: null,
    category: 'Pihak Pria',
    tierId: null,
    tier: 'Reguler',
    tierIsPriority: false,
    tableId: null,
    areaId: null,
    isVip: false,
    attendanceStatus: 'belum_hadir',
    note: '',
    isWalkIn: false,
    inviteToken: 'tok-1',
    phoneWa: null,
    sessionScope: 'all',
    waInviteStatus: 'unsent',
    waSentAt: null,
    rsvpStatus: 'pending',
    rsvpPax: null,
    rsvpNote: null,
    rsvpAt: null,
    souvenirClaimed: false,
    giftNote: null,
    createdAt: '2026-12-28T08:00:00.000Z',
    updatedAt: '2026-12-28T08:00:00.000Z',
    chairIds: [],
    seatedState: 'untracked',
    ...overrides,
  }
}

describe('wishThread — predikat filter & helper feed Ucapan & Doa Tamu', () => {
  const wishes: EventWish[] = [
    makeWish({
      id: 'w-1',
      guestId: 'g-1',
      authorName: 'Budi Santoso',
      message: 'Barakallah, semoga langgeng sampai kakek nenek!',
      coupleReply: 'Aamiin, terima kasih banyak Mas Budi!',
      coupleRepliedAt: '2026-12-28T12:00:00.000Z',
    }),
    makeWish({
      id: 'w-2',
      guestId: 'g-2',
      authorName: 'Siti Rahma',
      message: 'Bahagia selalu untuk Adi & Suci.',
      coupleReply: null,
    }),
    makeWish({
      id: 'w-3',
      authorName: 'Hendra Wijaya',
      message: 'Mohon maaf belum bisa hadir, doa terbaik untuk kalian.',
      coupleReply: '   ', // spasi saja harus dianggap belum dibalas
    }),
  ]

  it('membedakan ucapan sudah dibalas vs belum dibalas (termasuk balasan spasi kosong)', () => {
    expect(hasCoupleReply(wishes[0])).toBe(true)
    expect(hasCoupleReply(wishes[1])).toBe(false)
    expect(hasCoupleReply(wishes[2])).toBe(false)

    expect(countCoupleWishes(wishes)).toEqual({
      all: 3,
      unreplied: 2,
      replied: 1,
    })
  })

  it('menyaring predikat all, unreplied, dan replied secara akurat', () => {
    expect(matchesCoupleWishFilter(wishes[0], 'all')).toBe(true)
    expect(matchesCoupleWishFilter(wishes[0], 'replied')).toBe(true)
    expect(matchesCoupleWishFilter(wishes[0], 'unreplied')).toBe(false)

    expect(matchesCoupleWishFilter(wishes[1], 'all')).toBe(true)
    expect(matchesCoupleWishFilter(wishes[1], 'unreplied')).toBe(true)
    expect(matchesCoupleWishFilter(wishes[1], 'replied')).toBe(false)

    expect(filterCoupleWishes(wishes, 'all', '').map((w) => w.id)).toEqual(['w-1', 'w-2', 'w-3'])
    expect(filterCoupleWishes(wishes, 'unreplied', '').map((w) => w.id)).toEqual(['w-2', 'w-3'])
    expect(filterCoupleWishes(wishes, 'replied', '').map((w) => w.id)).toEqual(['w-1'])
  })

  it('menggabungkan filter status balasan dengan pencarian nama, isi doa, dan balasan pengantin', () => {
    expect(filterCoupleWishes(wishes, 'all', 'siti').map((w) => w.id)).toEqual(['w-2'])
    expect(filterCoupleWishes(wishes, 'replied', 'aamiin').map((w) => w.id)).toEqual(['w-1'])
    expect(filterCoupleWishes(wishes, 'unreplied', 'aamiin')).toEqual([])
    expect(filterCoupleWishes(wishes, 'unreplied', 'doa terbaik').map((w) => w.id)).toEqual(['w-3'])
  })

  it('memformat stempel waktu ringkas dan meresolusi tag tamu opsional dengan aman', () => {
    const stamp = formatWishThreadTimestamp('2026-12-28T11:13:00.000Z')
    expect(stamp).toMatch(/^\d{1,2} [A-Z][a-z]{2} · \d{2}[.:]\d{2}$/)
    expect(formatWishThreadTimestamp(null)).toBe('')
    expect(formatWishThreadTimestamp('bukan-tanggal')).toBe('')

    const guestMap = new Map<string, Guest>([
      ['g-1', makeGuest({ id: 'g-1', name: 'Budi Santoso', attendanceStatus: 'hadir' })],
      ['g-2', makeGuest({ id: 'g-2', name: 'Siti Rahma', attendanceStatus: 'belum_hadir', category: 'Pihak Wanita' })],
    ])

    expect(resolveWishGuestTag(wishes[0], guestMap)).toEqual({ label: 'Hadir', tone: 'arrived' })
    expect(resolveWishGuestTag(wishes[1], guestMap)).toEqual({
      label: 'Pihak Wanita',
      tone: 'neutral',
    })
    expect(resolveWishGuestTag(wishes[2], guestMap)).toBeNull()
  })
})

describe('CoupleWishesFeed — render feed bergaya Threads / X dan status balasan', () => {
  it('merender pil filter dengan angka, garis penghubung thread pada ucapan berbalas, serta aksi Balas / Edit Balasan', () => {
    const wishes: EventWish[] = [
      makeWish({
        id: 'w-replied',
        guestId: 'g-1',
        authorName: 'Budi Santoso',
        message: 'Selamat berbahagia untuk kedua mempelai!',
        coupleReply: 'Terima kasih banyak atas doanya Mas Budi.',
        coupleRepliedAt: '2026-12-28T12:10:00.000Z',
      }),
      makeWish({
        id: 'w-unreplied',
        guestId: 'g-2',
        authorName: 'Siti Rahma',
        message: 'Semoga menjadi keluarga sakinah.',
        coupleReply: null,
      }),
    ]
    const guests: Guest[] = [
      makeGuest({ id: 'g-1', name: 'Budi Santoso', attendanceStatus: 'hadir' }),
      makeGuest({ id: 'g-2', name: 'Siti Rahma', category: 'Pihak Wanita' }),
    ]

    const html = renderToStaticMarkup(
      createElement(CoupleWishesFeed, {
        wishes,
        guests,
        coupleDisplayName: 'Adi & Suci',
        savingReplyId: null,
        onSaveReply: async () => true,
      }),
    )

    // Header terpusat & pil filter dengan hitungan
    expect(html).toContain('Ucapan &amp; Doa Tamu')
    expect(html).toContain('2 ucapan · tampil real-time')
    expect(html).toContain('Semua')
    expect(html).toContain('Belum Dibalas')
    expect(html).toContain('Sudah Dibalas')

    // Tag tamu & tombol aksi sunyi
    expect(html).toContain('Hadir')
    expect(html).toContain('Pihak Wanita')
    expect(html).toContain('Edit Balasan')
    expect(html).toContain('Balas')

    // Balasan terhubung pengantin dengan lencana Pengantin + Edit/Hapus
    expect(html).toContain('Adi &amp; Suci')
    expect(html).toContain('Pengantin')
    expect(html).toContain('Terima kasih banyak atas doanya Mas Budi.')
    expect(html).toContain('>Edit<')
    expect(html).toContain('>Hapus<')

    // Tepat 1 garis penghubung vertikal (hanya pada ucapan yang sudah dibalas saat komposer tertutup)
    const connectorMatches = html.match(/data-thread-connector="true"/g) ?? []
    expect(connectorMatches).toHaveLength(1)
  })

  it('merender keadaan kosong ramah saat belum ada ucapan', () => {
    const html = renderToStaticMarkup(
      createElement(CoupleWishesFeed, {
        wishes: [],
        guests: [],
        coupleDisplayName: 'Adi & Suci',
        savingReplyId: null,
        onSaveReply: async () => true,
      }),
    )

    expect(html).toContain('0 ucapan · tampil real-time')
    expect(html).toContain('Belum ada ucapan yang tampil')
    expect(html).not.toContain('data-thread-connector="true"')
  })
})
