import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  DEFAULT_ROOT_DOMAIN,
  RESERVED_SUBDOMAINS,
  extractEventSlugFromHost,
  getConfiguredRootDomain,
  isDevOrPreviewHostname,
  isValidDomainSlug,
  matchesExpectedEventSlug,
  maybeRedirectWwwToApex,
  normalizeDomainSlug,
  parseHostnameRole,
  resolveDomainRoute,
} from './domainRouter'
import { buildGuestInvitationUrl, buildGuestQrUrl } from './invitationUrl'
import { buildCouplePortalUrls } from './coupleRouting'
import {
  clearPrefetchedInvitation,
  fetchPublicInvitation,
} from '../data/public-invitation'

afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
  clearPrefetchedInvitation()
})

describe('domainRouter — root domain, www, event subdomain, localhost, dan invalid slugs', () => {
  it('merutekan root domain neromoments.com ke aplikasi utama Admin / WO / Operator', () => {
    expect(
      resolveDomainRoute({
        hostname: 'neromoments.com',
        pathname: '/',
        search: '',
        hash: '',
      }),
    ).toEqual({
      kind: 'main-app',
      hostname: 'neromoments.com',
      rootDomain: DEFAULT_ROOT_DOMAIN,
      isDevHost: false,
    })

    expect(
      resolveDomainRoute({
        hostname: 'neromoments.com',
        pathname: '/',
        hash: '#/admin',
      }),
    ).toMatchObject({ kind: 'main-app', hostname: 'neromoments.com' })

    // Subdomain aplikasi tercadang (app / admin) tetap ke main-app
    expect(
      resolveDomainRoute({ hostname: 'app.neromoments.com', pathname: '/' }).kind,
    ).toBe('main-app')
    expect(
      resolveDomainRoute({ hostname: 'admin.neromoments.com', pathname: '/' }).kind,
    ).toBe('main-app')
  })

  it('mengarahkan www.neromoments.com -> https://neromoments.com sambil menjaga path, query, dan hash', () => {
    const resolved = resolveDomainRoute({
      hostname: 'www.neromoments.com',
      pathname: '/admin',
      search: '?acara=ARMA26K7',
      hash: '#/pintu',
    })

    expect(resolved).toEqual({
      kind: 'redirect-apex',
      hostname: 'www.neromoments.com',
      rootDomain: 'neromoments.com',
      targetUrl: 'https://neromoments.com/admin?acara=ARMA26K7#/pintu',
    })

    expect(
      maybeRedirectWwwToApex({
        hostname: 'www.neromoments.com',
        pathname: '/',
      }),
    ).toBe(true)
    expect(
      maybeRedirectWwwToApex({
        hostname: 'neromoments.com',
        pathname: '/',
      }),
    ).toBe(false)
  })

  it('merutekan subdomain acara {eventSlug}.neromoments.com dengan ketat ke Portal Pengantin & Undangan Digital', () => {
    // `/` -> Portal Pengantin terisolasi khusus `{eventSlug}`
    expect(
      resolveDomainRoute({
        hostname: 'adi-suci.neromoments.com',
        pathname: '/',
      }),
    ).toEqual({
      kind: 'couple-portal',
      slug: 'adi-suci',
      eventSlug: 'adi-suci',
      source: 'subdomain',
    })

    // `/bride` pada subdomain tetap kompatibel ke Portal Pengantin
    expect(
      resolveDomainRoute({
        hostname: 'Adi-Suci.NEROMOMENTS.COM',
        pathname: '/bride',
      }),
    ).toEqual({
      kind: 'couple-portal',
      slug: 'adi-suci',
      eventSlug: 'adi-suci',
      source: 'subdomain',
    })

    // `/{guestSlug}/i/{token}` -> Undangan Digital terisolasi `{eventSlug}` + `{token}`
    expect(
      resolveDomainRoute({
        hostname: 'adi-suci.neromoments.com',
        pathname: '/budi-santoso/i/5cPbeE82',
      }),
    ).toEqual({
      kind: 'invitation',
      token: '5cPbeE82',
      eventSlug: 'adi-suci',
      guestSlug: 'budi-santoso',
      source: 'subdomain',
    })

    // `/i/{token}?qr=1` -> Undangan Digital / Kartu QR terisolasi `{eventSlug}` + `{token}`
    expect(
      resolveDomainRoute({
        hostname: 'adi-suci.neromoments.com',
        pathname: '/i/5cPbeE82',
        search: '?qr=1',
      }),
    ).toEqual({
      kind: 'invitation',
      token: '5cPbeE82',
      eventSlug: 'adi-suci',
      guestSlug: null,
      source: 'subdomain',
    })

    expect(extractEventSlugFromHost('adi-suci.neromoments.com')).toBe('adi-suci')
    expect(extractEventSlugFromHost('neromoments.com')).toBeNull()
    expect(extractEventSlugFromHost('www.neromoments.com')).toBeNull()
  })

  it('mendukung fallback pengembangan lokal (localhost & *.pages.dev) lewat path maupun query param', () => {
    expect(isDevOrPreviewHostname('localhost')).toBe(true)
    expect(isDevOrPreviewHostname('127.0.0.1')).toBe(true)
    expect(isDevOrPreviewHostname('nero-preview.pages.dev')).toBe(true)
    expect(isDevOrPreviewHostname('neromoments.com')).toBe(false)

    // Localhost default -> main-app
    expect(
      resolveDomainRoute({ hostname: 'localhost', pathname: '/' }),
    ).toMatchObject({ kind: 'main-app', isDevHost: true })

    // Localhost simulasi subdomain via query `?eventSlug=` & `?subdomain=`
    expect(
      resolveDomainRoute({
        hostname: 'localhost',
        pathname: '/',
        search: '?eventSlug=zhaky-paul',
      }),
    ).toEqual({
      kind: 'couple-portal',
      slug: 'zhaky-paul',
      eventSlug: 'zhaky-paul',
      source: 'query',
    })

    expect(
      resolveDomainRoute({
        hostname: 'nero-preview.pages.dev',
        pathname: '/budi-santoso/i/TOK9988',
        search: '?subdomain=zhaky-paul',
      }),
    ).toEqual({
      kind: 'invitation',
      token: 'TOK9988',
      eventSlug: 'zhaky-paul',
      guestSlug: 'budi-santoso',
      source: 'query',
    })

    // Localhost / pages.dev fallback berbasis path
    expect(
      resolveDomainRoute({
        hostname: 'nero-preview.pages.dev',
        pathname: '/bride/zhaky-paul',
      }),
    ).toEqual({
      kind: 'couple-portal',
      slug: 'zhaky-paul',
      eventSlug: 'zhaky-paul',
      source: 'path',
    })

    expect(
      resolveDomainRoute({
        hostname: 'localhost',
        pathname: '/zhaky-paul/budi-santoso/i/TOK9988',
      }),
    ).toEqual({
      kind: 'invitation',
      token: 'TOK9988',
      eventSlug: 'zhaky-paul',
      guestSlug: 'budi-santoso',
      source: 'path',
    })
  })

  it('menolak slug dan subdomain tidak valid secara eksplisit', () => {
    expect(isValidDomainSlug('adi-suci')).toBe(true)
    expect(isValidDomainSlug('a')).toBe(false)
    expect(isValidDomainSlug('bad--slug')).toBe(false)
    expect(isValidDomainSlug('-leading')).toBe(false)
    expect(isValidDomainSlug('trailing-')).toBe(false)
    expect(isValidDomainSlug('bad_slug')).toBe(false)
    expect(isValidDomainSlug('a.b')).toBe(false)
    expect(isValidDomainSlug('www')).toBe(false)
    expect(isValidDomainSlug('api')).toBe(false)
    expect(isValidDomainSlug('bride')).toBe(false)
    expect(isValidDomainSlug('media')).toBe(false)
    expect(RESERVED_SUBDOMAINS.has('media')).toBe(true)
    expect(normalizeDomainSlug('  Adi & Suci 2026! ')).toBe('adi-suci-2026')

    for (const badHost of [
      'a.neromoments.com',
      'bad--slug.neromoments.com',
      'sub.nested.neromoments.com',
      'bad_slug.neromoments.com',
      'api.neromoments.com',
      'media.neromoments.com',
      'static.neromoments.com',
    ]) {
      expect(parseHostnameRole(badHost).kind).toBe('invalid')
      expect(resolveDomainRoute({ hostname: badHost, pathname: '/' }).kind).toBe(
        'invalid-subdomain',
      )
    }

    // Query dev dengan slug invalid juga ditolak
    expect(
      resolveDomainRoute({
        hostname: 'localhost',
        pathname: '/',
        search: '?subdomain=bad--slug',
      }).kind,
    ).toBe('invalid-subdomain')
  })

  it('memblokir kebocoran token lintas-acara saat subdomain berbeda dengan event pemilik token', async () => {
    expect(
      matchesExpectedEventSlug({ slug: 'adi-suci', portalSlug: 'adi-suci' }, 'adi-suci'),
    ).toBe(true)
    expect(
      matchesExpectedEventSlug({ slug: 'budi-ani', portalSlug: 'budi-ani' }, 'adi-suci'),
    ).toBe(false)
    expect(
      matchesExpectedEventSlug({ name: 'Resepsi Budi & Ani', albumSlug: 'budi-ani' }, 'adi-suci'),
    ).toBe(false)

    vi.stubEnv('VITE_SUPABASE_URL', 'https://demo.supabase.co')
    vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'anon-key')
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          guest: {
            id: 'g-other',
            title: 'Bpk.',
            name: 'Tamu Acara Lain',
            people_invited: 2,
            invite_token: 'OTHER999',
            rsvp_status: 'pending',
            rsvp_pax: null,
            rsvp_note: null,
            rsvp_at: null,
            table_name: null,
          },
          event: {
            id: 'evt-other',
            name: 'Resepsi Budi & Ani',
            date: '2026-12-30',
            slug: 'budi-ani',
            portal_slug: 'budi-ani',
            invitation_template: 'ivory-editorial',
            invitation_config: null,
            invitation_video_mode: 'embed',
            max_invitation_photos: 8,
            welcome_backdrop_urls: [],
            album_slug: 'budi-ani',
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    )

    const leaked = await fetchPublicInvitation('OTHER999', { eventSlug: 'adi-suci' })
    expect(leaked).toEqual({ ok: false, reason: 'event_mismatch' })
  })

  it('menghasilkan URL kanonis https://{eventSlug}.neromoments.com/... secara bawaan lewat VITE_ROOT_DOMAIN', () => {
    expect(getConfiguredRootDomain()).toBe('neromoments.com')

    expect(
      buildGuestInvitationUrl({
        token: '5cPbeE82',
        eventSlug: 'adi-suci',
        guestName: 'Bpk./Ibu Budi Santoso',
        origin: 'http://localhost:5173',
      }),
    ).toBe('https://adi-suci.neromoments.com/budi-santoso/i/5cPbeE82')

    expect(
      buildGuestQrUrl({
        token: '5cPbeE82',
        eventSlug: 'adi-suci',
        origin: 'http://localhost:5173',
      }),
    ).toBe('https://adi-suci.neromoments.com/i/5cPbeE82?qr=1')

    expect(
      buildCouplePortalUrls('adi-suci', 'https://nero-preview.pages.dev'),
    ).toEqual({
      slug: 'adi-suci',
      subdomainUrl: 'https://adi-suci.neromoments.com/',
      fallbackUrl: 'https://nero-preview.pages.dev/bride/adi-suci',
      canonicalUrl: 'https://adi-suci.neromoments.com/',
    })
  })
})
