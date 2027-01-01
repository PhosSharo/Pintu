import { describe, expect, it } from 'vitest'
import { getTamuRowMoreActions, TAMU_ROW_MORE_LABELS } from './tamuRowMore'

describe('getTamuRowMoreActions (menu ⋯ kartu Tamu)', () => {
  it('menyertakan Tandai Terkirim WA saat tamu belum dikirim WA', () => {
    const ids = getTamuRowMoreActions({
      canEditGuests: true,
      hasInviteToken: true,
      waInviteStatus: 'unsent',
      waSentAt: null,
    })
    expect(ids).toEqual(['print_qr', 'download_qr', 'wa_mark_sent', 'edit', 'delete'])
    expect(ids.map((id) => TAMU_ROW_MORE_LABELS[id])).toEqual([
      'Cetak QR',
      'Unduh QR',
      'Tandai Terkirim WA',
      'Edit Tamu',
      'Hapus Tamu',
    ])
  })

  it('menyertakan Batalkan Status WA saat tamu sudah ditandai terkirim WA secara manual', () => {
    const ids = getTamuRowMoreActions({
      canEditGuests: true,
      hasInviteToken: true,
      waInviteStatus: 'sent_manual',
      waSentAt: '2026-12-28T09:00:00.000Z',
    })
    expect(ids).toEqual(['print_qr', 'download_qr', 'wa_unmark_sent', 'edit', 'delete'])
    expect(TAMU_ROW_MORE_LABELS.wa_unmark_sent).toBe('Batalkan Status WA')
  })

  it('tidak menampilkan toggle manual untuk log resmi Meta WA Blast (sent_blast)', () => {
    const ids = getTamuRowMoreActions({
      canEditGuests: true,
      hasInviteToken: true,
      waInviteStatus: 'sent_blast',
      waSentAt: '2026-12-28T09:00:00.000Z',
    })
    expect(ids).toEqual(['print_qr', 'download_qr', 'edit', 'delete'])
  })

  it('menghilangkan cetak/unduh QR tanpa token, tetap menjaga toggle WA, edit & hapus', () => {
    expect(
      getTamuRowMoreActions({
        canEditGuests: true,
        hasInviteToken: false,
        waInviteStatus: 'unsent',
        waSentAt: null,
      }),
    ).toEqual(['wa_mark_sent', 'edit', 'delete'])
  })

  it('kosong bila tidak boleh mengedit tamu', () => {
    expect(getTamuRowMoreActions({ canEditGuests: false, hasInviteToken: true })).toEqual([])
  })
})
