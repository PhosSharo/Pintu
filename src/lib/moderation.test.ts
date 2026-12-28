import { describe, expect, it } from 'vitest'
import type { EventWish } from '../data/types'
import type { AlbumPhoto } from '../features/album/types'
import {
  countPendingModeration,
  filterByModerationStatus,
  filterOwnAlbumPhotos,
  filterPublicAlbumPhotos,
  filterPublicWishes,
  isPhotoPendingApproval,
  validateWishInput,
  WISH_AUTHOR_MAX_LENGTH,
  WISH_MESSAGE_MAX_LENGTH,
} from './moderation'

function makePhoto(overrides: Partial<AlbumPhoto> & { id: string }): AlbumPhoto {
  return {
    eventId: 'ev-1',
    participantId: 'part-1',
    participantName: 'Andi Pratama',
    storagePath: `ev-1/${overrides.id}.webp`,
    thumbPath: `ev-1/thumbs/${overrides.id}.webp`,
    filterUsed: 'warm',
    width: 1200,
    height: 1600,
    sizeBytes: 210_000,
    isHidden: false,
    moderationStatus: 'pending',
    createdAt: '2026-12-28T10:00:00Z',
    ...overrides,
  }
}

function makeWish(overrides: Partial<EventWish> & { id: string }): EventWish {
  return {
    eventId: 'ev-1',
    guestId: 'g-1',
    authorName: 'Keluarga Budi',
    message: 'Selamat menempuh hidup baru, semoga sakinah mawaddah warahmah.',
    moderationStatus: 'pending',
    createdAt: '2026-12-28T10:00:00Z',
    moderatedAt: null,
    ...overrides,
  }
}

describe('moderasi 2-langkah Foto Album', () => {
  const photos: AlbumPhoto[] = [
    makePhoto({ id: 'p-pending-mine', participantId: 'part-a', moderationStatus: 'pending' }),
    makePhoto({ id: 'p-approved-mine', participantId: 'part-a', moderationStatus: 'approved' }),
    makePhoto({ id: 'p-rejected-mine', participantId: 'part-a', moderationStatus: 'rejected' }),
    makePhoto({ id: 'p-approved-hidden', participantId: 'part-b', moderationStatus: 'approved', isHidden: true }),
    makePhoto({ id: 'p-approved-other', participantId: 'part-b', moderationStatus: 'approved' }),
    makePhoto({ id: 'p-pending-other', participantId: 'part-b', moderationStatus: 'pending' }),
  ]

  it('mengecualikan foto pending, rejected, dan tersembunyi dari galeri publik & proyektor', () => {
    const publicFeed = filterPublicAlbumPhotos(photos)
    expect(publicFeed.map((p) => p.id)).toEqual(['p-approved-mine', 'p-approved-other'])
  })

  it('mempertahankan visibilitas foto pending milik pengunggah di Foto Saya dengan tanda Menunggu Persetujuan', () => {
    const ownPhotos = filterOwnAlbumPhotos(photos, 'part-a')
    expect(ownPhotos.map((p) => p.id)).toEqual(['p-pending-mine', 'p-approved-mine'])

    const pendingItem = ownPhotos.find((p) => p.id === 'p-pending-mine')!
    const approvedItem = ownPhotos.find((p) => p.id === 'p-approved-mine')!
    expect(isPhotoPendingApproval(pendingItem)).toBe(true)
    expect(isPhotoPendingApproval(approvedItem)).toBe(false)

    // Peserta tanpa ID tidak pernah melihat foto peserta lain
    expect(filterOwnAlbumPhotos(photos, null)).toEqual([])
  })
})

describe('moderasi 2-langkah Ucapan / Bubble Wishes', () => {
  const wishes: EventWish[] = [
    makeWish({ id: 'w-pending', moderationStatus: 'pending' }),
    makeWish({ id: 'w-approved-1', moderationStatus: 'approved' }),
    makeWish({ id: 'w-rejected', moderationStatus: 'rejected' }),
    makeWish({ id: 'w-approved-2', moderationStatus: 'approved' }),
  ]

  it('hanya meloloskan ucapan approved ke halaman publik, proyektor, dan Layar Sapa TV', () => {
    expect(filterPublicWishes(wishes).map((w) => w.id)).toEqual(['w-approved-1', 'w-approved-2'])
  })

  it('menyaring antrean admin menurut status dan menghitung total lencana pending', () => {
    expect(filterByModerationStatus(wishes, 'pending').map((w) => w.id)).toEqual(['w-pending'])
    expect(filterByModerationStatus(wishes, 'rejected').map((w) => w.id)).toEqual(['w-rejected'])

    const summary = countPendingModeration(
      [
        makePhoto({ id: 'p1', moderationStatus: 'pending' }),
        makePhoto({ id: 'p2', moderationStatus: 'pending' }),
        makePhoto({ id: 'p3', moderationStatus: 'approved' }),
      ],
      wishes,
    )
    expect(summary).toEqual({
      pendingPhotos: 2,
      pendingWishes: 1,
      pendingTotal: 3,
    })
  })

  it('memvalidasi panjang dan isi formulir Ucapan & Doa dalam Bahasa Indonesia', () => {
    expect(validateWishInput('   ', 'Selamat berbahagia!')).toEqual({
      ok: false,
      field: 'authorName',
      error: 'Nama pengirim wajib diisi.',
    })
    expect(validateWishInput('Budi', '   ')).toEqual({
      ok: false,
      field: 'message',
      error: 'Tuliskan ucapan atau doa terlebih dahulu.',
    })
    expect(validateWishInput('A'.repeat(WISH_AUTHOR_MAX_LENGTH + 1), 'Doa terbaik')).toEqual({
      ok: false,
      field: 'authorName',
      error: `Nama maksimal ${WISH_AUTHOR_MAX_LENGTH} karakter.`,
    })
    expect(validateWishInput('Budi', 'X'.repeat(WISH_MESSAGE_MAX_LENGTH + 1))).toEqual({
      ok: false,
      field: 'message',
      error: `Ucapan maksimal ${WISH_MESSAGE_MAX_LENGTH} karakter.`,
    })
    expect(validateWishInput('  Ibu Ratna  ', '  Semoga langgeng selalu!  ')).toEqual({
      ok: true,
      authorName: 'Ibu Ratna',
      message: 'Semoga langgeng selalu!',
    })
  })
})
