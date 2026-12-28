import { describe, expect, it } from 'vitest'
import {
  DEFAULT_WA_INVITE_TEMPLATE,
  buildWhatsAppInviteUrl,
  isWaInviteSent,
  matchesWaStatusFilter,
  normalizeIndonesianPhone,
  renderWaInviteMessage,
} from './waInvite'

describe('Helper Undangan WhatsApp (waInvite)', () => {
  it('mengganti seluruh placeholder pada template bawaan dengan nilai tamu & acara', () => {
    const msg = renderWaInviteMessage(
      null,
      {
        title: 'Bapak',
        name: 'Andi Pratama',
        inviteToken: 'abc12345',
        tableName: 'VIP 1',
      },
      { name: 'Resepsi Raka & Nadia' },
      'https://nero.example.com',
    )

    expect(msg).toContain('Assalamualaikum Bapak Andi Pratama,')
    expect(msg).toContain('acara Resepsi Raka & Nadia.')
    expect(msg).toContain('https://nero.example.com/i/abc12345')
    expect(msg).toContain('https://nero.example.com/i/abc12345?qr=1')
    expect(msg).not.toContain('[nama tamu]')
    expect(msg).not.toContain('[link undangan]')
    expect(msg).not.toContain('[link qr]')
  })

  it('mendukung placeholder toleran spasi/underscore, huruf besar-kecil, alias [link], dan [meja]', () => {
    const custom = [
      'Halo [NAMA_TAMU] di [Nama_Acara]',
      'Undangan: [LINK_UNDANGAN] | Alias: [link]',
      'QR Cepat: [Link_QR]',
      'Meja Anda: [MEJA]',
    ].join('\n')

    const withTable = renderWaInviteMessage(
      custom,
      {
        title: null,
        name: 'Siti Rahma',
        inviteToken: 'xyz98765',
        tableName: 'Mawar 3',
      },
      { name: 'Pernikahan Bima & Ayu' },
      'https://nero.example.com/',
    )

    expect(withTable).toBe(
      [
        'Halo Siti Rahma di Pernikahan Bima & Ayu',
        'Undangan: https://nero.example.com/i/xyz98765 | Alias: https://nero.example.com/i/xyz98765',
        'QR Cepat: https://nero.example.com/i/xyz98765?qr=1',
        'Meja Anda: Mawar 3',
      ].join('\n'),
    )

    const withoutTable = renderWaInviteMessage(
      'Meja: [meja]',
      { name: 'Budi', inviteToken: 'tok11111', tableName: null },
      { name: 'Acara' },
      'https://nero.example.com',
    )
    expect(withoutTable).toBe('Meja: -')
  })

  it('kembali ke template bawaan saat template kosong atau hanya spasi', () => {
    const rendered = renderWaInviteMessage(
      '   \n  ',
      { title: 'Ibu', name: 'Dewi', inviteToken: 'tok22222' },
      { name: 'Resepsi NERO' },
      'https://nero.example.com',
    )
    expect(DEFAULT_WA_INVITE_TEMPLATE).toContain('[link qr]')
    expect(rendered).toContain('Assalamualaikum Ibu Dewi,')
    expect(rendered).toContain('https://nero.example.com/i/tok22222?qr=1')
  })

  it('menormalisasi berbagai format nomor HP Indonesia ke format 62...', () => {
    expect(normalizeIndonesianPhone('0812-3456-7890')).toBe('6281234567890')
    expect(normalizeIndonesianPhone('+62 812 3456 7890')).toBe('6281234567890')
    expect(normalizeIndonesianPhone('+62 0812-3456-7890')).toBe('6281234567890')
    expect(normalizeIndonesianPhone('6281234567890')).toBe('6281234567890')
    expect(normalizeIndonesianPhone('81234567890')).toBe('6281234567890')
    expect(normalizeIndonesianPhone('0062 812 3456 7890')).toBe('6281234567890')
    expect(normalizeIndonesianPhone('')).toBeNull()
    expect(normalizeIndonesianPhone('   ')).toBeNull()
    expect(normalizeIndonesianPhone(null)).toBeNull()
    expect(normalizeIndonesianPhone(undefined)).toBeNull()
    expect(normalizeIndonesianPhone('12345')).toBeNull()
  })

  it('membangun tautan wa.me lengkap dengan encoding aman dan fallback pemilih kontak saat nomor kosong', () => {
    const message = 'Halo Bapak Andi,\nLink QR: https://nero.example.com/i/abc12345?qr=1'

    const direct = buildWhatsAppInviteUrl('0812-3456-7890', message)
    expect(direct.phone).toBe('6281234567890')
    expect(direct.url).toBe(`https://wa.me/6281234567890?text=${encodeURIComponent(message)}`)
    expect(direct.url).toContain('%0A')
    expect(direct.url).toContain('%3Fqr%3D1')

    const fallback = buildWhatsAppInviteUrl('', message)
    expect(fallback.phone).toBeNull()
    expect(fallback.url).toBe(`https://wa.me/?text=${encodeURIComponent(message)}`)

    const invalidFallback = buildWhatsAppInviteUrl('abc', message)
    expect(invalidFallback.phone).toBeNull()
    expect(invalidFallback.url).toBe(`https://wa.me/?text=${encodeURIComponent(message)}`)
  })

  it('mengenali status terkirim WA dari waInviteStatus maupun waSentAt lama', () => {
    expect(isWaInviteSent({ waInviteStatus: 'sent_manual', waSentAt: null })).toBe(true)
    expect(isWaInviteSent({ waInviteStatus: 'sent_blast', waSentAt: null })).toBe(true)
    expect(isWaInviteSent({ waInviteStatus: 'unsent', waSentAt: '2026-12-28T07:00:00Z' })).toBe(true)
    expect(isWaInviteSent({ waInviteStatus: 'unsent', waSentAt: null })).toBe(false)
    expect(isWaInviteSent({ waInviteStatus: 'queued', waSentAt: null })).toBe(false)
    expect(isWaInviteSent({ waInviteStatus: 'failed', waSentAt: null })).toBe(false)
  })

  it('memfilter status WA (all, unsent, sent, failed) secara akurat', () => {
    const unsent = { waInviteStatus: 'unsent' as const, waSentAt: null }
    const sentManual = { waInviteStatus: 'sent_manual' as const, waSentAt: '2026-12-28T07:00:00Z' }
    const sentBlast = { waInviteStatus: 'sent_blast' as const, waSentAt: null }
    const legacySent = { waInviteStatus: 'unsent' as const, waSentAt: '2026-12-28T07:05:00Z' }
    const failed = { waInviteStatus: 'failed' as const, waSentAt: null }

    for (const g of [unsent, sentManual, sentBlast, legacySent, failed]) {
      expect(matchesWaStatusFilter(g, 'all')).toBe(true)
    }

    expect(matchesWaStatusFilter(unsent, 'unsent')).toBe(true)
    expect(matchesWaStatusFilter(failed, 'unsent')).toBe(true)
    expect(matchesWaStatusFilter(sentManual, 'unsent')).toBe(false)
    expect(matchesWaStatusFilter(sentBlast, 'unsent')).toBe(false)
    expect(matchesWaStatusFilter(legacySent, 'unsent')).toBe(false)

    expect(matchesWaStatusFilter(sentManual, 'sent')).toBe(true)
    expect(matchesWaStatusFilter(sentBlast, 'sent')).toBe(true)
    expect(matchesWaStatusFilter(legacySent, 'sent')).toBe(true)
    expect(matchesWaStatusFilter(unsent, 'sent')).toBe(false)
    expect(matchesWaStatusFilter(failed, 'sent')).toBe(false)

    expect(matchesWaStatusFilter(failed, 'failed')).toBe(true)
    expect(matchesWaStatusFilter(unsent, 'failed')).toBe(false)
    expect(matchesWaStatusFilter(sentManual, 'failed')).toBe(false)
  })
})
