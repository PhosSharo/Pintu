import { describe, expect, it } from 'vitest'
import {
  buildCouplePortalUrls,
  couplePortalHref,
  isValidPortalSlug,
  normalizePortalSlug,
  resolveCouplePortalRoute,
} from './coupleRouting'

describe('resolveCouplePortalRoute', () => {
  it('mendeteksi subdomain kustom <slug>.nero.com dengan /bride, /, atau sub-path lain', () => {
    expect(
      resolveCouplePortalRoute({ hostname: 'zhaky-paul.nero.com', pathname: '/bride' }),
    ).toEqual({ isCouplePortal: true, slug: 'zhaky-paul', source: 'subdomain' })

    expect(
      resolveCouplePortalRoute({ hostname: 'zhaky-paul.nero.com', pathname: '/' }),
    ).toEqual({ isCouplePortal: true, slug: 'zhaky-paul', source: 'subdomain' })

    expect(
      resolveCouplePortalRoute({ hostname: 'Aruna-Bagas.NERO.COM', pathname: '/bride/ucapan' }),
    ).toEqual({ isCouplePortal: true, slug: 'aruna-bagas', source: 'subdomain' })
  })

  it('menolak subdomain tercadang (www, app, admin, api) serta domain puncak nero.com', () => {
    for (const host of ['www.nero.com', 'app.nero.com', 'admin.nero.com', 'api.nero.com', 'nero.com']) {
      expect(resolveCouplePortalRoute({ hostname: host, pathname: '/' })).toEqual({
        isCouplePortal: false,
        slug: null,
        source: null,
      })
    }
  })

  it('mendeteksi fallback path /bride/:slug pada Vercel dan localhost', () => {
    expect(
      resolveCouplePortalRoute({ hostname: 'pintu-tawny.vercel.app', pathname: '/bride/zhaky-paul' }),
    ).toEqual({ isCouplePortal: true, slug: 'zhaky-paul', source: 'path' })

    expect(
      resolveCouplePortalRoute({ hostname: 'localhost', pathname: '/bride/Zhaky-Paul/' }),
    ).toEqual({ isCouplePortal: true, slug: 'zhaky-paul', source: 'path' })

    expect(
      resolveCouplePortalRoute({ hostname: 'www.nero.com', pathname: '/bride/shefa-adel' }),
    ).toEqual({ isCouplePortal: true, slug: 'shefa-adel', source: 'path' })
  })

  it('mengembalikan false untuk rute non-portal seperti /, /admin, atau /bride tanpa slug', () => {
    expect(
      resolveCouplePortalRoute({ hostname: 'pintu-tawny.vercel.app', pathname: '/' }),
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
    expect(isValidPortalSlug('a')).toBe(false)
  })

  it('membentuk pasangan URL subdomain & fallback path dengan benar', () => {
    expect(buildCouplePortalUrls('zhaky-paul', 'https://pintu-tawny.vercel.app')).toEqual({
      slug: 'zhaky-paul',
      subdomainUrl: 'https://zhaky-paul.nero.com/bride',
      fallbackUrl: 'https://pintu-tawny.vercel.app/bride/zhaky-paul',
    })
    expect(couplePortalHref('zhaky-paul', 'subdomain')).toBe('https://zhaky-paul.nero.com/bride')
    expect(couplePortalHref('zhaky-paul', 'path')).toBe('/bride/zhaky-paul')
  })
})
