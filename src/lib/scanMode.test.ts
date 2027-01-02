import { describe, expect, it } from 'vitest'
import {
  SAME_TOKEN_COOLDOWN_MS,
  createSameTokenCooldown,
  formatScanSeatLocation,
  resolveEffectiveMirror,
  resolveEventCoverPhotoUrl,
  resolveScanTokenKey,
} from './scanMode'

describe('createSameTokenCooldown (jeda 2,5 detik token identik & preemption instan)', () => {
  it('mengabaikan token yang sama dalam 2,5 detik dan mengizinkannya kembali sesudahnya', () => {
    let clock = 10_000
    const cooldown = createSameTokenCooldown({ now: () => clock })

    expect(SAME_TOKEN_COOLDOWN_MS).toBe(2500)
    expect(cooldown.shouldIgnore('token:ABC123')).toBe(false)

    cooldown.record('token:ABC123')
    clock += 1200
    expect(cooldown.shouldIgnore('token:ABC123')).toBe(true)

    clock += 1299 // total 2499ms
    expect(cooldown.shouldIgnore('token:ABC123')).toBe(true)

    clock += 1 // tepat 2500ms
    expect(cooldown.shouldIgnore('token:ABC123')).toBe(false)
  })

  it('langsung meloloskan QR tamu berbeda (0ms preemption) tanpa menunggu cooldown tamu sebelumnya', () => {
    let clock = 50_000
    const cooldown = createSameTokenCooldown({ now: () => clock })

    cooldown.record('token:TAMU_A')
    clock += 200
    expect(cooldown.shouldIgnore('token:TAMU_B')).toBe(false)

    cooldown.record('token:TAMU_B')
    // Token baru kini memegang cooldown; token A tidak lagi memblokir
    expect(cooldown.shouldIgnore('token:TAMU_B')).toBe(true)
    expect(cooldown.shouldIgnore('token:TAMU_A')).toBe(false)
  })

  it('melepas cooldown saat dibersihkan secara spesifik atau menyeluruh', () => {
    let clock = 1_000
    const cooldown = createSameTokenCooldown({ now: () => clock })
    cooldown.record('token:UNDO_1')
    expect(cooldown.shouldIgnore('token:UNDO_1')).toBe(true)

    cooldown.clear('token:OTHER')
    expect(cooldown.shouldIgnore('token:UNDO_1')).toBe(true)

    cooldown.clear('token:UNDO_1')
    expect(cooldown.shouldIgnore('token:UNDO_1')).toBe(false)
  })
})

describe('resolveScanTokenKey', () => {
  it('menyatukan seluruh format QR sah milik tamu yang sama ke kunci cooldown tunggal', () => {
    const k1 = resolveScanTokenKey('https://adi-suci.neromoments.com/i/5cPbeE82?qr=1', 'adi-suci')
    const k2 = resolveScanTokenKey('https://adi-suci.neromoments.com/budi/i/5cPbeE82', 'adi-suci')
    const k3 = resolveScanTokenKey('PNT:5cPbeE82', 'adi-suci')
    const k4 = resolveScanTokenKey('5cPbeE82', 'adi-suci')

    expect(k1).toBe('token:5cPbeE82')
    expect(k2).toBe(k1)
    expect(k3).toBe(k1)
    expect(k4).toBe(k1)
  })

  it('memisahkan payload lintas-acara agar tetap terbaca sebagai kunci terpisah', () => {
    expect(
      resolveScanTokenKey('https://acara-lain.neromoments.com/i/5cPbeE82?qr=1', 'adi-suci'),
    ).toBe('mismatch:acara-lain:5cPbeE82')
  })
})

describe('resolveEffectiveMirror', () => {
  it('otomatis mencerminkan kamera depan dan normal pada kamera belakang bila tidak di-override', () => {
    expect(resolveEffectiveMirror('user', null)).toBe(true)
    expect(resolveEffectiveMirror('environment', null)).toBe(false)
    expect(resolveEffectiveMirror('user', false)).toBe(false)
    expect(resolveEffectiveMirror('environment', true)).toBe(true)
  })
})

describe('resolveEventCoverPhotoUrl', () => {
  it('memilih foto latar Layar Sapa lalu sampul undangan lalu thumbnail WA', () => {
    expect(
      resolveEventCoverPhotoUrl({
        welcomeBackdropUrls: ['https://media.neromoments.com/events/e1/welcome/bg.webp'],
        invitationConfig: {
          cover: { heroPhotoUrl: 'https://media.neromoments.com/hero.webp' },
          waShareThumbnailUrl: 'https://media.neromoments.com/wa.webp',
        },
      }),
    ).toBe('https://media.neromoments.com/events/e1/welcome/bg.webp')

    expect(
      resolveEventCoverPhotoUrl({
        welcomeBackdropUrls: [],
        invitationConfig: {
          cover: { heroPhotoUrl: 'https://media.neromoments.com/hero.webp' },
        },
      }),
    ).toBe('https://media.neromoments.com/hero.webp')

    expect(
      resolveEventCoverPhotoUrl({
        welcomeBackdropUrls: [],
        invitationConfig: {
          waShareThumbnailUrl: 'https://media.neromoments.com/wa.webp',
        },
      }),
    ).toBe('https://media.neromoments.com/wa.webp')

    expect(
      resolveEventCoverPhotoUrl({
        welcomeBackdropUrls: [],
        invitationConfig: {},
      }),
    ).toBeNull()
  })
})

describe('formatScanSeatLocation', () => {
  it('memformat meja, kursi bebas, ruangan/area, dan status belum ada kursi dengan rapi', () => {
    expect(
      formatScanSeatLocation({ tableName: '12', roomLabel: 'Ballroom Utama', areaLabel: 'VIP' }),
    ).toEqual({
      primary: 'Meja 12',
      secondary: 'Ballroom Utama · VIP',
      assigned: true,
    })

    expect(formatScanSeatLocation({ tableName: 'Meja VIP 1' })).toEqual({
      primary: 'Meja VIP 1',
      secondary: null,
      assigned: true,
    })

    expect(formatScanSeatLocation({ looseLabels: ['K1', 'K2'] })).toEqual({
      primary: 'K1, K2',
      secondary: null,
      assigned: true,
    })

    expect(formatScanSeatLocation({})).toEqual({
      primary: 'Kursi disiapkan petugas',
      secondary: null,
      assigned: false,
    })
  })
})
