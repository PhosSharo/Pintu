import { describe, expect, it } from 'vitest'
import { getTamuRowMoreActions, TAMU_ROW_MORE_LABELS } from './tamuRowMore'

describe('getTamuRowMoreActions (menu ⋯ baris Tamu)', () => {
  it('mengembalikan keempat aksi saat bisa mengedit dan token undangan ada', () => {
    const ids = getTamuRowMoreActions({ canEditGuests: true, hasInviteToken: true })
    expect(ids).toEqual(['print_qr', 'download_qr', 'edit', 'delete'])
    expect(ids.map((id) => TAMU_ROW_MORE_LABELS[id])).toEqual([
      'Cetak QR',
      'Unduh QR',
      'Edit Tamu',
      'Hapus Tamu',
    ])
  })

  it('menghilangkan cetak/unduh QR tanpa token, tetap edit & hapus', () => {
    expect(getTamuRowMoreActions({ canEditGuests: true, hasInviteToken: false })).toEqual([
      'edit',
      'delete',
    ])
  })

  it('kosong bila tidak boleh mengedit tamu', () => {
    expect(getTamuRowMoreActions({ canEditGuests: false, hasInviteToken: true })).toEqual([])
  })
})