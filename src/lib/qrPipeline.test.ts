import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  buildCompactGuestQrPayload,
  buildGuestQrPayload,
  clampGuestHeadcount,
  createCheckInIdempotencyGuard,
  normalizePhoneTo628,
  parseGuestQrPayload,
  validateGuestWrite,
} from './qrPipeline'

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('buildGuestQrPayload (encoder QR kanonis)', () => {
  it('menghasilkan URL subdomain kanonis neromoments.com dengan eventSlug tertanam', () => {
    expect(
      buildGuestQrPayload({
        token: '5cPbeE82',
        eventSlug: 'adi-suci',
      }),
    ).toBe('https://adi-suci.neromoments.com/i/5cPbeE82?qr=1')

    expect(
      buildGuestQrPayload({
        token: '  TOK_9988  ',
        eventSlug: 'Zhaky & Paul',
      }),
    ).toBe('https://zhaky-paul.neromoments.com/i/TOK_9988?qr=1')
  })

  it('fallback bersih ke origin lokal saat rootDomain dinonaktifkan secara eksplisit', () => {
    expect(
      buildGuestQrPayload({
        token: '5cPbeE82',
        eventSlug: 'adi-suci',
        origin: 'http://localhost:5173',
        rootDomain: null,
      }),
    ).toBe('http://localhost:5173/adi-suci/tamu/i/5cPbeE82?qr=1')

    expect(
      buildGuestQrPayload({
        token: '5cPbeE82',
        eventSlug: null,
        origin: '',
        rootDomain: null,
      }),
    ).toBe('PNT:5cPbeE82')
  })

  it('buildCompactGuestQrPayload menghasilkan string minimal untuk modul QR tebal + tetap menjaga guard lintas-acara', () => {
    const compact = buildCompactGuestQrPayload({ token: '5cPbeE82', eventSlug: 'adi-suci' })
    expect(compact).toBe('NERO:adi-suci:5cPbeE82')
    expect(parseGuestQrPayload(compact, 'adi-suci')).toEqual({
      ok: true,
      token: '5cPbeE82',
      eventSlug: 'adi-suci',
      format: 'legacy_prefix',
    })
    expect(parseGuestQrPayload(compact, 'acara-lain')).toMatchObject({
      ok: false,
      reason: 'event_mismatch',
      eventSlug: 'adi-suci',
    })
    expect(buildCompactGuestQrPayload({ token: '5cPbeE82', eventSlug: null })).toBe('PNT:5cPbeE82')
  })
})

describe('parseGuestQrPayload (3 format QR + malformed + cross-event guard)', () => {
  it('Format 1: mengekstrak token dan eventSlug dari URL subdomain baru neromoments.com', () => {
    expect(
      parseGuestQrPayload(
        'https://adi-suci.neromoments.com/budi-santoso/i/5cPbeE82',
        'adi-suci',
      ),
    ).toEqual({
      ok: true,
      token: '5cPbeE82',
      eventSlug: 'adi-suci',
      guestSlug: 'budi-santoso',
      format: 'subdomain_url',
    })

    expect(
      parseGuestQrPayload(
        'https://adi-suci.neromoments.com/i/5cPbeE82?qr=1',
        'adi-suci',
      ),
    ).toEqual({
      ok: true,
      token: '5cPbeE82',
      eventSlug: 'adi-suci',
      format: 'subdomain_url',
    })
  })

  it('Format 2: mengekstrak token dari URL path lama (/tamu/i/{token} dan /{slug}/tamu/i/{token})', () => {
    expect(
      parseGuestQrPayload('https://neromoments.com/tamu/i/5cPbeE82', 'adi-suci'),
    ).toEqual({
      ok: true,
      token: '5cPbeE82',
      guestSlug: 'tamu',
      format: 'path_url',
    })

    expect(
      parseGuestQrPayload(
        'https://nero-app.pages.dev/adi-suci/tamu/i/5cPbeE82?qr=1',
        'adi-suci',
      ),
    ).toEqual({
      ok: true,
      token: '5cPbeE82',
      eventSlug: 'adi-suci',
      guestSlug: 'tamu',
      format: 'path_url',
    })

    expect(parseGuestQrPayload('/i/5cPbeE82?qr=1', 'adi-suci')).toEqual({
      ok: true,
      token: '5cPbeE82',
      format: 'path_url',
    })
  })

  it('Format 3: mengekstrak token mentah (trimmed & sanitized) serta awalan legacy PNT:/pintu:', () => {
    expect(parseGuestQrPayload('  5cPbeE82 \u200B ', 'adi-suci')).toEqual({
      ok: true,
      token: '5cPbeE82',
      format: 'raw_token',
    })

    expect(parseGuestQrPayload('PNT:5cPbeE82', 'adi-suci')).toEqual({
      ok: true,
      token: '5cPbeE82',
      format: 'legacy_prefix',
    })

    expect(parseGuestQrPayload('pintu:5cPbeE82', 'adi-suci')).toEqual({
      ok: true,
      token: '5cPbeE82',
      format: 'legacy_prefix',
    })
  })

  it('Penjaga Lintas-Acara: menolak QR dari acara lain dengan pesan Indonesia yang jelas', () => {
    const subMismatch = parseGuestQrPayload(
      'https://budi-ani.neromoments.com/siti-rahma/i/5cPbeE82',
      'adi-suci',
    )
    expect(subMismatch).toEqual({
      ok: false,
      reason: 'event_mismatch',
      token: '5cPbeE82',
      eventSlug: 'budi-ani',
      activeEventSlug: 'adi-suci',
      message: 'QR ini milik acara lain (budi-ani)',
    })

    const pathMismatch = parseGuestQrPayload(
      'https://nero-app.pages.dev/raka-nadia/tamu/i/TOK9988',
      'adi-suci',
    )
    expect(pathMismatch).toEqual({
      ok: false,
      reason: 'event_mismatch',
      token: 'TOK9988',
      eventSlug: 'raka-nadia',
      activeEventSlug: 'adi-suci',
      message: 'QR ini milik acara lain (raka-nadia)',
    })
  })

  it('menolak string kosong, URL non-undangan, dan payload cacat secara bersih', () => {
    expect(parseGuestQrPayload('', 'adi-suci').ok).toBe(false)
    expect(parseGuestQrPayload('   ', 'adi-suci')).toMatchObject({ ok: false, reason: 'empty' })
    expect(parseGuestQrPayload('https://google.com/search?q=nero', 'adi-suci')).toMatchObject({
      ok: false,
      reason: 'invalid',
    })
    expect(parseGuestQrPayload('https://adi-suci.neromoments.com/', 'adi-suci')).toMatchObject({
      ok: false,
      reason: 'invalid',
    })
    expect(parseGuestQrPayload('https://adi-suci.neromoments.com/a/adi-suci/layar', 'adi-suci')).toMatchObject({
      ok: false,
      reason: 'invalid',
    })
    expect(parseGuestQrPayload('nama tamu spasi', 'adi-suci')).toMatchObject({
      ok: false,
      reason: 'invalid',
    })
    expect(parseGuestQrPayload('<script>alert(1)</script>', 'adi-suci')).toMatchObject({
      ok: false,
      reason: 'invalid',
    })
    expect(parseGuestQrPayload('ab', 'adi-suci')).toMatchObject({
      ok: false,
      reason: 'invalid',
    })
  })
})

describe('createCheckInIdempotencyGuard (penjaga double-scan & race condition)', () => {
  it('memblokir scan paralel in-flight dan double-scan dalam 2 detik dengan pesan Sudah Check-in pada {jam}', () => {
    let clockMs = Date.parse('2026-12-28T07:15:00.000Z')
    const guard = createCheckInIdempotencyGuard({
      windowMs: 2000,
      now: () => clockMs,
      formatClock: (iso) => {
        const d = new Date(iso)
        return `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`
      },
    })

    // Scan #1 dimulai -> diizinkan
    expect(guard.tryBegin('guest-1')).toEqual({ allowed: true })

    // Scan #2 datang 150ms kemudian saat Scan #1 masih in-flight -> ditolak
    clockMs += 150
    const inFlightBlock = guard.tryBegin('guest-1')
    expect(inFlightBlock).toMatchObject({
      allowed: false,
      reason: 'in_flight',
      message: 'Sudah Check-in pada 07:15',
    })

    // Scan #1 selesai di server
    clockMs += 200
    guard.markCompleted('guest-1', '2026-12-28T07:15:00.000Z')

    // Scan #3 datang 900ms kemudian (masih dalam jendela 2000ms) -> ditolak tanpa menggandakan log
    clockMs += 900
    const cooldownBlock = guard.tryBegin('guest-1')
    expect(cooldownBlock).toMatchObject({
      allowed: false,
      reason: 'cooldown_duplicate',
      message: 'Sudah Check-in pada 07:15',
    })

    // Setelah >2000ms, tamu yang sudah hadir di DB tetap ditolak dengan jam check-in sebelumnya
    clockMs += 5000
    const alreadyBlock = guard.tryBegin('guest-1', {
      alreadyCheckedInAt: '2026-12-28T07:15:00.000Z',
    })
    expect(alreadyBlock).toMatchObject({
      allowed: false,
      reason: 'already_checked_in',
      message: 'Sudah Check-in pada 07:15',
    })

    // Setelah undoCheckIn (`release`), tamu dapat dipindai ulang seketika
    guard.release('guest-1')
    expect(guard.tryBegin('guest-1')).toEqual({ allowed: true })
  })

  it('melepas kunci bila check-in gagal karena error jaringan agar dapat dicoba lagi segera', () => {
    const guard = createCheckInIdempotencyGuard({ windowMs: 2000 })
    expect(guard.tryBegin('guest-net')).toEqual({ allowed: true })
    guard.markFailed('guest-net')
    expect(guard.tryBegin('guest-net')).toEqual({ allowed: true })
  })
})

describe('validateGuestWrite & higienisasi data tamu', () => {
  it('memangkas spasi, menormalkan nomor HP ke 628..., menjepit headcount >= 1, dan memvalidasi sessionScope & category', () => {
    expect(clampGuestHeadcount(0)).toBe(1)
    expect(clampGuestHeadcount(-5)).toBe(1)
    expect(clampGuestHeadcount(Number.NaN)).toBe(1)
    expect(clampGuestHeadcount(3.6)).toBe(4)

    expect(normalizePhoneTo628('0812-3456-7890')).toEqual({ ok: true, value: '6281234567890' })
    expect(normalizePhoneTo628('+62 812 3456 7890')).toEqual({ ok: true, value: '6281234567890' })
    expect(normalizePhoneTo628('81234567890')).toEqual({ ok: true, value: '6281234567890' })
    expect(normalizePhoneTo628('   ')).toEqual({ ok: true, value: null })
    expect(normalizePhoneTo628('021-5551234').ok).toBe(false)
    expect(normalizePhoneTo628('bukan-nomor').ok).toBe(false)

    const valid = validateGuestWrite(
      {
        title: '  Bpk.   ',
        name: '  Andi   Pratama \n ',
        peopleInvited: 0,
        categoryId: 'cat-pria',
        tierId: 'tier-vip',
        tableId: null,
        note: '  Kursi dekat panggung  ',
        phoneWa: '0812-9988-7766',
        sessionScope: 'Resepsi',
      },
      { validCategoryIds: ['cat-pria', 'cat-wanita'] },
    )
    expect(valid).toEqual({
      ok: true,
      data: {
        title: 'Bpk.',
        name: 'Andi Pratama',
        peopleInvited: 1,
        categoryId: 'cat-pria',
        category: null,
        tierId: 'tier-vip',
        tableId: null,
        areaId: null,
        note: 'Kursi dekat panggung',
        phoneWa: '6281299887766',
        sessionScope: 'resepsi',
      },
    })

    // Bawaan sessionScope adalah 'all', dan alias lama 'keduanya' ternormalisasi ke 'all'
    expect(validateGuestWrite({ name: 'Budi', peopleInvited: 2 })).toMatchObject({
      ok: true,
      data: { sessionScope: 'all' },
    })
    expect(
      validateGuestWrite({ name: 'Budi', peopleInvited: 2, sessionScope: 'keduanya' }),
    ).toMatchObject({
      ok: true,
      data: { sessionScope: 'all' },
    })

    // Menolak nama kosong, nomor HP invalid, sessionScope invalid, dan kategori tidak sah
    expect(validateGuestWrite({ name: '   ', peopleInvited: 2 })).toMatchObject({
      ok: false,
      code: 'INVALID_NAME',
    })
    expect(
      validateGuestWrite({ name: 'Budi', peopleInvited: 2, phoneWa: '12345' }),
    ).toMatchObject({
      ok: false,
      code: 'INVALID_PHONE',
    })
    expect(
      validateGuestWrite({ name: 'Budi', peopleInvited: 2, sessionScope: 'afterparty' }),
    ).toMatchObject({
      ok: false,
      code: 'INVALID_SESSION_SCOPE',
    })
    expect(
      validateGuestWrite(
        { name: 'Budi', peopleInvited: 2, categoryId: 'cat-asing' },
        { validCategoryIds: ['cat-pria'] },
      ),
    ).toMatchObject({
      ok: false,
      code: 'INVALID_CATEGORY',
    })
  })
})
