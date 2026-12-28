import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  buildEventSubdomainPreviewUrl,
  buildGuestInvitationUrl,
  buildGuestQrUrl,
  deriveRootDomainFromOrigin,
  generateEventSlug,
  isPreviewOrLocalHostname,
  isValidEventSlug,
  normalizeEventSlug,
  resolveEventVanitySlug,
  slugifySegment,
} from './invitationUrl'
import { extractInvitationRoute, parsePublicRoute } from './publicRoutes'
import { resolveCouplePortalRoute } from './coupleRouting'
import { renderWaInviteMessage } from './waInvite'

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('slugifySegment (nama tamu & segmen URL)', () => {
  it('membersihkan gelar, sapaan pembuka, dan tanda baca menjadi slug huruf kecil', () => {
    expect(slugifySegment('Bpk./Ibu Budi Santoso')).toBe('budi-santoso')
    expect(slugifySegment('Bapak / Ibu & Dr. H. Ahmad Fauzi')).toBe('ahmad-fauzi')
    expect(slugifySegment('Yth. Bpk./Ibu/Sdr/i Andi Pratama')).toBe('andi-pratama')
    expect(slugifySegment('Mr. & Mrs. John Doe')).toBe('john-doe')
    expect(slugifySegment('Ibu Siti Rahma (VIP)')).toBe('siti-rahma-vip')
    expect(slugifySegment('Rénée Ma’ruf')).toBe('renee-maruf')
  })

  it('tidak memotong nama valid yang diawali huruf mirip gelar (mis. I Wayan, Hendra)', () => {
    expect(slugifySegment('I Wayan Putra')).toBe('i-wayan-putra')
    expect(slugifySegment('Hendra Wijaya')).toBe('hendra-wijaya')
    expect(slugifySegment('Irwan Kusuma')).toBe('irwan-kusuma')
  })

  it('mengembalikan fallback "tamu" bila kosong, hanya tanda baca, atau hanya gelar', () => {
    expect(slugifySegment('')).toBe('tamu')
    expect(slugifySegment('   ')).toBe('tamu')
    expect(slugifySegment(null)).toBe('tamu')
    expect(slugifySegment(undefined)).toBe('tamu')
    expect(slugifySegment('!!! --- ...')).toBe('tamu')
    expect(slugifySegment('Bpk./Ibu')).toBe('tamu')
    expect(slugifySegment('   ', 'nama-tamu')).toBe('nama-tamu')
  })

  it('memangkas nama sangat panjang secara bersih tanpa tanda hubung di akhir', () => {
    const longSlug = slugifySegment('Bpk./Ibu ' + 'Abcdefghij '.repeat(10))
    expect(longSlug.length).toBeLessThanOrEqual(60)
    expect(longSlug.endsWith('-')).toBe(false)
  })
})

describe('generateEventSlug & resolveEventVanitySlug', () => {
  it('membuat slug pasangan bersih dari nama acara secara otomatis', () => {
    expect(generateEventSlug('Resepsi Adi & Suci')).toBe('adi-suci')
    expect(generateEventSlug('Resepsi Keluarga Aruna & Bagas')).toBe('aruna-bagas')
    expect(generateEventSlug('The Wedding of Zhaky & Paul')).toBe('zhaky-paul')
    expect(generateEventSlug('Acara Pernikahan Bima & Ayu')).toBe('bima-ayu')
    expect(generateEventSlug('!!!')).toBe('acara-pengantin')
  })

  it('memvalidasi slug dan menolak nama subdomain tercadang', () => {
    expect(normalizeEventSlug('  Zhaky & Paul! ')).toBe('zhaky-paul')
    expect(isValidEventSlug('zhaky-paul')).toBe(true)
    expect(isValidEventSlug('www')).toBe(false)
    expect(isValidEventSlug('admin')).toBe(false)
    expect(isValidEventSlug('app')).toBe(false)
    expect(isValidEventSlug('bride')).toBe(false)
    expect(isValidEventSlug('a')).toBe(false)
  })

  it('menyelesaikan slug acara berurutan dari events.slug -> portalSlug -> nama acara', () => {
    expect(
      resolveEventVanitySlug({
        slug: 'zhaky-paul',
        portalSlug: 'other-slug',
        name: 'Resepsi Adi & Suci',
      }),
    ).toBe('zhaky-paul')

    expect(
      resolveEventVanitySlug({
        slug: null,
        portalSlug: 'zhaky-paul',
        name: 'Resepsi Adi & Suci',
      }),
    ).toBe('zhaky-paul')

    expect(
      resolveEventVanitySlug({
        slug: null,
        portalSlug: null,
        name: 'Resepsi Adi & Suci',
      }),
    ).toBe('adi-suci')
  })
})

describe('buildGuestInvitationUrl & buildGuestQrUrl', () => {
  it('menghasilkan URL subdomain produksi saat VITE_PUBLIC_ROOT_DOMAIN disetel', () => {
    vi.stubEnv('VITE_PUBLIC_ROOT_DOMAIN', 'bynero.com')

    expect(
      buildGuestInvitationUrl({
        token: '5cPbeE82',
        eventSlug: 'zhaky-paul',
        guestName: 'Bpk./Ibu Budi Santoso',
        origin: 'http://localhost:5173',
      }),
    ).toBe('https://zhaky-paul.bynero.com/budi-santoso/i/5cPbeE82')

    expect(
      buildGuestInvitationUrl({
        token: '5cPbeE82',
        eventSlug: 'adi-suci',
        guestName: '',
        origin: 'https://pintu-tawny.vercel.app',
      }),
    ).toBe('https://adi-suci.bynero.com/tamu/i/5cPbeE82')

    // QR tetap ringkas (/i/:token?qr=1) pada subdomain produksi
    expect(
      buildGuestQrUrl({
        token: '5cPbeE82',
        eventSlug: 'zhaky-paul',
        origin: 'https://pintu-tawny.vercel.app',
      }),
    ).toBe('https://zhaky-paul.bynero.com/i/5cPbeE82?qr=1')
  })

  it('menghasilkan URL subdomain otomatis saat berjalan di domain kustom non-Vercel/non-localhost', () => {
    vi.stubEnv('VITE_PUBLIC_ROOT_DOMAIN', '')

    expect(
      buildGuestInvitationUrl({
        token: '5cPbeE82',
        eventSlug: 'zhaky-paul',
        guestName: 'Bpk./Ibu Budi Santoso',
        origin: 'https://bynero.com',
      }),
    ).toBe('https://zhaky-paul.bynero.com/budi-santoso/i/5cPbeE82')

    // Melepas subdomain tercadang (`app.`) maupun slug acara sendiri agar tidak ganda
    expect(
      buildGuestInvitationUrl({
        token: '5cPbeE82',
        eventSlug: 'zhaky-paul',
        guestName: 'Siti Rahma',
        origin: 'https://app.bynero.com',
      }),
    ).toBe('https://zhaky-paul.bynero.com/siti-rahma/i/5cPbeE82')

    expect(
      buildGuestInvitationUrl({
        token: '5cPbeE82',
        eventSlug: 'zhaky-paul',
        guestName: 'Siti Rahma',
        origin: 'https://zhaky-paul.bynero.com',
      }),
    ).toBe('https://zhaky-paul.bynero.com/siti-rahma/i/5cPbeE82')

    expect(deriveRootDomainFromOrigin('https://app.nero.co.id', 'zhaky-paul')).toBe('nero.co.id')
    expect(deriveRootDomainFromOrigin('https://nero.co.id', 'zhaky-paul')).toBe('nero.co.id')
  })

  it('otomatis fallback ke URL berbasis path pada localhost dan *.vercel.app', () => {
    vi.stubEnv('VITE_PUBLIC_ROOT_DOMAIN', '')

    expect(isPreviewOrLocalHostname('localhost')).toBe(true)
    expect(isPreviewOrLocalHostname('127.0.0.1')).toBe(true)
    expect(isPreviewOrLocalHostname('pintu-tawny.vercel.app')).toBe(true)
    expect(isPreviewOrLocalHostname('bynero.com')).toBe(false)

    expect(
      buildGuestInvitationUrl({
        token: '5cPbeE82',
        eventSlug: 'zhaky-paul',
        guestName: 'Bpk./Ibu Budi Santoso',
        origin: 'http://localhost:5173',
      }),
    ).toBe('http://localhost:5173/zhaky-paul/budi-santoso/i/5cPbeE82')

    expect(
      buildGuestInvitationUrl({
        token: '5cPbeE82',
        eventSlug: 'adi-suci',
        guestName: 'Ibu Dewi Lestari',
        origin: 'https://pintu-tawny.vercel.app',
      }),
    ).toBe('https://pintu-tawny.vercel.app/adi-suci/dewi-lestari/i/5cPbeE82')

    // Link QR tetap ringkas `${origin}/i/${token}?qr=1` agar kepadatan QR rendah
    expect(
      buildGuestQrUrl({
        token: '5cPbeE82',
        eventSlug: 'adi-suci',
        origin: 'https://pintu-tawny.vercel.app',
      }),
    ).toBe('https://pintu-tawny.vercel.app/i/5cPbeE82?qr=1')
  })

  it('fallback aman ke /i/:token bila event.slug kosong dan menyediakan pratinjau Admin', () => {
    expect(
      buildGuestInvitationUrl({
        token: '5cPbeE82',
        eventSlug: null,
        guestName: 'Budi Santoso',
        origin: 'http://localhost:5173',
        publicRootDomain: null,
      }),
    ).toBe('http://localhost:5173/i/5cPbeE82')

    expect(
      buildEventSubdomainPreviewUrl('adi-suci', {
        origin: 'http://localhost:5173',
        publicRootDomain: 'bynero.com',
      }),
    ).toBe('https://adi-suci.bynero.com/nama-tamu/i/5cPbeE82')
  })

  it('menyusun pesan WhatsApp memakai tautan vanity dan tautan QR ringkas', () => {
    vi.stubEnv('VITE_PUBLIC_ROOT_DOMAIN', '')

    const localMsg = renderWaInviteMessage(
      null,
      {
        title: 'Bpk./Ibu',
        name: 'Budi Santoso',
        inviteToken: '5cPbeE82',
      },
      { name: 'Resepsi Adi & Suci', slug: 'adi-suci' },
      'https://pintu-tawny.vercel.app',
    )
    expect(localMsg).toContain('https://pintu-tawny.vercel.app/adi-suci/budi-santoso/i/5cPbeE82')
    expect(localMsg).toContain('https://pintu-tawny.vercel.app/i/5cPbeE82?qr=1')

    const prodMsg = renderWaInviteMessage(
      null,
      {
        title: 'Bpk./Ibu',
        name: 'Budi Santoso',
        inviteToken: '5cPbeE82',
      },
      { name: 'Resepsi Adi & Suci', slug: 'adi-suci' },
      'https://pintu-tawny.vercel.app',
      'bynero.com',
    )
    expect(prodMsg).toContain('https://adi-suci.bynero.com/budi-santoso/i/5cPbeE82')
    expect(prodMsg).toContain('https://adi-suci.bynero.com/i/5cPbeE82?qr=1')
  })
})

describe('Universal Route Matcher (extractInvitationRoute & parsePublicRoute)', () => {
  it('mengekstrak token dari ketiga bentuk URL undangan (subdomain, path fallback, dan legacy)', () => {
    // 1. Production wildcard subdomain: https://<couple-slug>.<root-domain>/<guest-slug>/i/:token
    expect(
      extractInvitationRoute('https://zhaky-paul.bynero.com/budi-santoso/i/5cPbeE82'),
    ).toEqual({
      kind: 'invitation',
      token: '5cPbeE82',
      coupleSlug: null,
      guestSlug: 'budi-santoso',
      pattern: 'subdomain',
    })
    expect(parsePublicRoute('/budi-santoso/i/5cPbeE82', '')).toEqual({
      kind: 'invitation',
      token: '5cPbeE82',
    })

    // 2. Path-based vanity format (vercel.app / localhost): /<couple-slug>/<guest-slug>/i/:token
    expect(
      extractInvitationRoute('https://pintu-tawny.vercel.app/zhaky-paul/budi-santoso/i/5cPbeE82/'),
    ).toEqual({
      kind: 'invitation',
      token: '5cPbeE82',
      coupleSlug: 'zhaky-paul',
      guestSlug: 'budi-santoso',
      pattern: 'path',
    })
    expect(parsePublicRoute('/zhaky-paul/budi-santoso/i/5cPbeE82', '')).toEqual({
      kind: 'invitation',
      token: '5cPbeE82',
    })

    // 3. Legacy & compact QR format: /i/:token (?qr=1 tetap kompatibel penuh)
    expect(extractInvitationRoute('https://pintu-tawny.vercel.app/i/5cPbeE82?qr=1')).toEqual({
      kind: 'invitation',
      token: '5cPbeE82',
      coupleSlug: null,
      guestSlug: null,
      pattern: 'legacy',
    })
    expect(parsePublicRoute('/i/5cPbeE82', '?qr=1')).toEqual({
      kind: 'invitation',
      token: '5cPbeE82',
    })
  })

  it('tetap menyelesaikan token meskipun slug pasangan atau nama tamu diubah / salah ketik', () => {
    expect(parsePublicRoute('/slug-lama-typo/nama-salah-ketik/i/5cPbeE82', '')?.kind).toBe(
      'invitation',
    )
    expect(extractInvitationRoute('/typo-nama/i/5cPbeE82')?.token).toBe('5cPbeE82')
  })

  it('tidak bertabrakan dengan rute Album (/a/:slug, /a/:slug/layar), Layar Sapa, atau Portal Pengantin', () => {
    expect(parsePublicRoute('/a/adi-suci', '?invite=5cPbeE82')).toEqual({
      kind: 'album',
      slug: 'adi-suci',
      inviteToken: '5cPbeE82',
    })
    expect(parsePublicRoute('/a/adi-suci/layar', '')).toEqual({
      kind: 'album-wall',
      slug: 'adi-suci',
    })
    expect(parsePublicRoute('/a/i/layar', '')).toEqual({
      kind: 'album-wall',
      slug: 'i',
    })
    expect(parsePublicRoute('/sapa/evt-1', '')).toEqual({
      kind: 'sapa',
      eventId: 'evt-1',
    })
    expect(parsePublicRoute('/bride/zhaky-paul', '')).toBeNull()
    expect(parsePublicRoute('/', '')).toBeNull()

    // Pada subdomain Portal Pengantin (<slug>.nero.com), path undangan tetap didahulukan
    // di PublicShell karena `parsePublicRoute` dievaluasi sebelum `resolveCouplePortalRoute`.
    const inviteOnCoupleSubdomain = parsePublicRoute('/budi-santoso/i/5cPbeE82', '')
    expect(inviteOnCoupleSubdomain).toMatchObject({ kind: 'invitation', token: '5cPbeE82' })
    expect(
      resolveCouplePortalRoute({ hostname: 'zhaky-paul.nero.com', pathname: '/bride' }),
    ).toEqual({
      isCouplePortal: true,
      slug: 'zhaky-paul',
      source: 'subdomain',
    })
  })
})
