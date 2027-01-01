import { describe, expect, it } from 'vitest'
import {
  resolveWaShareThumbnail,
  TEMPLATE_DEFAULT_PORTRAIT,
  toAbsoluteHttpsUrl,
} from './waShareThumbnail'
import { injectOgTags, isLinkPreviewCrawler, matchInvitationToken } from './waOgCrawler'

describe('resolveWaShareThumbnail', () => {
  const origin = 'https://adi-suci.bynero.com'

  it('memakai thumbnail kustom bila waShareThumbnailUrl terisi', () => {
    const resolved = resolveWaShareThumbnail(
      { waShareThumbnailUrl: 'https://cdn.example.com/wa-thumb.jpg' },
      { origin, templateId: 'ivory-editorial' },
    )
    expect(resolved.source).toBe('custom')
    expect(resolved.url).toBe('https://cdn.example.com/wa-thumb.jpg')
    expect(resolved.absoluteUrl).toBe('https://cdn.example.com/wa-thumb.jpg')
  })

  it('mengabaikan string kosong dan spasi pada thumbnail kustom', () => {
    const resolved = resolveWaShareThumbnail(
      { waShareThumbnailUrl: '   ', cover: { heroPhotoUrl: 'https://cdn.example.com/cover.jpg' } },
      { origin },
    )
    expect(resolved.source).toBe('default_portrait')
    expect(resolved.url).toBe('https://cdn.example.com/cover.jpg')
  })

  it('jatuh ke foto sampul/hero potret pasangan', () => {
    const resolved = resolveWaShareThumbnail(
      { cover: { heroPhotoUrl: '/media/couple-cover.webp' } },
      { origin, templateId: 'keraton-noir-25d' },
    )
    expect(resolved.source).toBe('default_portrait')
    expect(resolved.url).toBe('/media/couple-cover.webp')
    expect(resolved.absoluteUrl).toBe('https://adi-suci.bynero.com/media/couple-cover.webp')
  })

  it('jatuh ke foto potret bawaan tema bila sampul kosong', () => {
    const ivory = resolveWaShareThumbnail({}, { origin, templateId: 'ivory-editorial' })
    expect(ivory.source).toBe('default_portrait')
    expect(ivory.url).toBe(TEMPLATE_DEFAULT_PORTRAIT['ivory-editorial'])
    expect(ivory.absoluteUrl).toBe(
      `https://adi-suci.bynero.com${TEMPLATE_DEFAULT_PORTRAIT['ivory-editorial']}`,
    )

    const keraton = resolveWaShareThumbnail({}, { origin, templateId: 'keraton-noir-25d' })
    expect(keraton.url).toBe(TEMPLATE_DEFAULT_PORTRAIT['keraton-noir-25d'])

    const palembang = resolveWaShareThumbnail({}, { origin, templateId: 'palembang-papercut' })
    expect(palembang.url).toBe(TEMPLATE_DEFAULT_PORTRAIT['palembang-papercut'])
  })

  it('mengubah URL http publik menjadi https untuk metadata Open Graph', () => {
    expect(toAbsoluteHttpsUrl('http://cdn.example.com/a.jpg', origin)).toBe(
      'https://cdn.example.com/a.jpg',
    )
    expect(toAbsoluteHttpsUrl('/placeholder-bride-photo/potrait-2.webp', origin)).toBe(
      'https://adi-suci.bynero.com/placeholder-bride-photo/potrait-2.webp',
    )
    expect(toAbsoluteHttpsUrl('http://localhost:5173/x.jpg')).toBe('http://localhost:5173/x.jpg')
  })
})

describe('crawler User-Agent & rute undangan', () => {
  it('mengenali crawler pratinjau tautan', () => {
    expect(isLinkPreviewCrawler('WhatsApp/10.0.2.1')).toBe(true)
    expect(isLinkPreviewCrawler('facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)')).toBe(
      true,
    )
    expect(isLinkPreviewCrawler('Facebot')).toBe(true)
    expect(isLinkPreviewCrawler('TelegramBot (like TwitterBot)')).toBe(true)
    expect(isLinkPreviewCrawler('Twitterbot/1.0')).toBe(true)
    expect(isLinkPreviewCrawler('Mozilla/5.0 (compatible; Discordbot/2.0; +https://discordapp.com)')).toBe(
      true,
    )
    expect(isLinkPreviewCrawler('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)')).toBe(false)
    expect(isLinkPreviewCrawler('')).toBe(false)
  })

  it('mengekstrak token dari ketiga pola rute undangan', () => {
    expect(matchInvitationToken('/i/5cPbeE82')).toBe('5cPbeE82')
    expect(matchInvitationToken('/i/5cPbeE82?qr=1')).toBe('5cPbeE82')
    expect(matchInvitationToken('/budi-santoso/i/5cPbeE82')).toBe('5cPbeE82')
    expect(matchInvitationToken('/adi-suci/dewi-lestari/i/5cPbeE82/')).toBe('5cPbeE82')
    expect(matchInvitationToken('/a/album-slug/layar')).toBeNull()
    expect(matchInvitationToken('/admin')).toBeNull()
  })

  it('menyuntikkan og:image ke HTML statis', () => {
    const html = `<!doctype html><html><head><title>NERO</title></head><body></body></html>`
    const next = injectOgTags(html, {
      title: 'The Wedding of Adi & Suci',
      description: 'Sabtu, 20 Juni 2026 · Ballroom Mulia',
      image: 'https://adi-suci.bynero.com/wa.jpg',
      url: 'https://adi-suci.bynero.com/i/abc',
    })
    expect(next).toContain('<title>The Wedding of Adi &amp; Suci</title>')
    expect(next).toContain('property="og:image" content="https://adi-suci.bynero.com/wa.jpg"')
    expect(next).toContain('name="twitter:image"')
  })
})
