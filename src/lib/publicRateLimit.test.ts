import { afterEach, describe, expect, it, vi } from 'vitest'
import { mapAlbumError } from '../features/album/albumApi'
import { parseEdgeFunctionError } from './edgeError'
import { submitPublicRsvp, submitPublicWishLite } from '../data/public-invitation'

describe('public endpoint HTTP 429 rate-limit handling', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('memetakan respons PT429 / 429 Album Acara ke kode RATE_LIMITED beserta pesan Bahasa Indonesia', () => {
    const rpc429 = mapAlbumError({
      code: 'PT429',
      hint: 'rate_limited',
      message:
        'Terlalu banyak unggahan foto dari perangkat ini (maksimal 30 foto per jam). Silakan tunggu beberapa menit lalu coba lagi.',
    })
    expect(rpc429).toEqual({
      code: 'RATE_LIMITED',
      message:
        'Terlalu banyak unggahan foto dari perangkat ini (maksimal 30 foto per jam). Silakan tunggu beberapa menit lalu coba lagi.',
    })

    const edge429 = mapAlbumError(
      new Error(
        'Terlalu banyak permintaan unggah foto dari perangkat ini (maksimal 30 foto per jam). Tunggu beberapa menit lalu coba lagi.',
      ),
    )
    expect(edge429.code).toBe('RATE_LIMITED')
  })

  it('mengurai respons HTTP 429 JSON dari Edge Function sign-media-upload', async () => {
    const response = new Response(
      JSON.stringify({
        ok: false,
        code: 'rate_limited',
        message: 'Terlalu banyak permintaan unggah foto (maksimal 30 foto per jam).',
      }),
      {
        status: 429,
        headers: { 'Content-Type': 'application/json', 'Retry-After': '120' },
      },
    )
    const parsed = await parseEdgeFunctionError({
      name: 'FunctionsHttpError',
      message: 'Edge Function returned a non-2xx status code',
      context: response,
    })
    expect(parsed).toEqual({
      status: 429,
      code: 'rate_limited',
      message: 'Terlalu banyak permintaan unggah foto (maksimal 30 foto per jam).',
      lockedForSeconds: undefined,
      isNetworkError: false,
    })
  })

  it('meneruskan pesan Bahasa Indonesia HTTP 429 pada submitPublicRsvp dan submitPublicWishLite', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            code: 'PT429',
            hint: 'rate_limited',
            message: 'Terlalu cepat memperbarui konfirmasi kehadiran. Tunggu beberapa detik lalu coba lagi.',
          }),
          { status: 429, headers: { 'Content-Type': 'application/json', 'Retry-After': '3' } },
        ),
      ),
    )

    const rsvpRes = await submitPublicRsvp({
      token: 'tok-abc',
      eventSlug: 'adi-suci',
      status: 'attending',
      pax: 2,
    })
    expect(rsvpRes).toEqual({
      ok: false,
      message: 'Terlalu cepat memperbarui konfirmasi kehadiran. Tunggu beberapa detik lalu coba lagi.',
    })

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            code: 'PT429',
            hint: 'rate_limited',
            message: 'Terlalu cepat mengirim ucapan. Tunggu beberapa detik sebelum mengirim ucapan lagi.',
          }),
          { status: 429, headers: { 'Content-Type': 'application/json', 'Retry-After': '15' } },
        ),
      ),
    )

    const wishRes = await submitPublicWishLite({
      inviteToken: 'tok-abc',
      eventSlug: 'adi-suci',
      authorName: 'Budi',
      message: 'Selamat menempuh hidup baru!',
    })
    expect(wishRes).toEqual({
      ok: false,
      message: 'Terlalu cepat mengirim ucapan. Tunggu beberapa detik sebelum mengirim ucapan lagi.',
    })
  })
})
