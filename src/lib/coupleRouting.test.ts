import { describe, expect, it } from 'vitest'
import {
  buildCouplePortalUrls,
  couplePortalHref,
  isValidPortalSlug,
  normalizePortalSlug,
  resolveCouplePortalRoute,
} from './coupleRouting'

describe('resolveCouplePortalRoute', () => {
  it('mendeteksi subdomain kustom <slug>.neromoments.com dengan /, /bride, atau sub-path lain', () => {
    expect(
      resolveCouplePortalRoute({ hostname: 'zhaky-paul.neromoments.com', pathname: '/bride' }),
    ).toEqual({ isCouplePortal: true, slug: 'zhaky-paul', source: 'subdomain' })

    expect(
      resolveCouplePortalRoute({ hostname: 'zhaky-paul.neromoments.com', pathname: '/' }),
    ).toEqual({ isCouplePortal: true, slug: 'zhaky-paul', source: 'subdomain' })

    expect(
      resolveCouplePortalRoute({ hostname: 'Aruna-Bagas.NEROMOMENTS.COM', pathname: '/bride/ucapan' }),
    ).toEqual({ isCouplePortal: true, slug: 'aruna-bagas', source: 'subdomain' })
  })

  it('menolak subdomain tercadang (www, app, admin, api) serta domain puncak neromoments.com', () => {
    for (const host of [
      'www.neromoments.com',
      'app.neromoments.com',
      'admin.neromoments.com',
      'api.neromoments.com',
      'media.neromoments.com',
      'neromoments.com',
    ]) {
      expect(resolveCouplePortalRoute({ hostname: host, pathname: '/' })).toEqual({
        isCouplePortal: false,
        slug: null,
        source: null,
      })
    }
  })

  it('mendeteksi fallback path /bride/:slug pada Cloudflare Pages, Vercel, dan localhost', () => {
    expect(
      resolveCouplePortalRoute({ hostname: 'nero-app.pages.dev', pathname: '/bride/zhaky-paul' }),
    ).toEqual({ isCouplePortal: true, slug: 'zhaky-paul', source: 'path' })

    expect(
      resolveCouplePortalRoute({ hostname: 'pintu-tawny.vercel.app', pathname: '/bride/zhaky-paul' }),
    ).toEqual({ isCouplePortal: true, slug: 'zhaky-paul', source: 'path' })

    expect(
      resolveCouplePortalRoute({ hostname: 'localhost', pathname: '/bride/Zhaky-Paul/' }),
    ).toEqual({ isCouplePortal: true, slug: 'zhaky-paul', source: 'path' })

    expect(
      resolveCouplePortalRoute({ hostname: 'neromoments.com', pathname: '/bride/shefa-adel' }),
    ).toEqual({ isCouplePortal: true, slug: 'shefa-adel', source: 'path' })
  })

  it('mengembalikan false untuk rute non-portal seperti /, /admin, atau /bride tanpa slug', () => {
    expect(
      resolveCouplePortalRoute({ hostname: 'nero-app.pages.dev', pathname: '/' }),
    ).toEqual({ isCouplePortal: false, slug: null, source: null })

    expect(
      resolveCouplePortalRoute({ hostname: 'localhost', pathname: '/bride' }),
    ).toEqual({ isCouplePortal: false, slug: null, source: null })

    expect(
      resolveCouplePortalRoute({ hostname: 'localhost', pathname: '/admin' }),
    ).toEqual({ isCouplePortal: false, slug: null, source: null })
  })
})

describe('helper slug & URL Portal Pengantin', () => {
  it('menormalkan slug dan menolak kata tercadang atau terlalu pendek', () => {
    expect(normalizePortalSlug('  Zhaky & Paul 2026! ')).toBe('zhaky-paul-2026')
    expect(isValidPortalSlug('zhaky-paul')).toBe(true)
    expect(isValidPortalSlug('www')).toBe(false)
    expect(isValidPortalSlug('admin')).toBe(false)
    expect(isValidPortalSlug('media')).toBe(false)
    expect(isValidPortalSlug('a')).toBe(false)
  })

  it('membentuk pasangan URL subdomain kanonis & fallback path dengan benar', () => {
    expect(buildCouplePortalUrls('zhaky-paul', 'https://nero-app.pages.dev')).toEqual({
      slug: 'zhaky-paul',
      subdomainUrl: 'https://zhaky-paul.neromoments.com/',
      fallbackUrl: 'https://nero-app.pages.dev/bride/zhaky-paul',
      canonicalUrl: 'https://zhaky-paul.neromoments.com/',
    })
    expect(couplePortalHref('zhaky-paul', 'subdomain')).toBe('https://zhaky-paul.neromoments.com/')
    expect(couplePortalHref('zhaky-paul', 'path')).toBe('/bride/zhaky-paul')
  })
})
