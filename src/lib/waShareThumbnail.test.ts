import { describe, expect, it } from 'vitest'
import {
  isWhatsappSafeOgImageUrl,
  resolveWaShareThumbnail,
  TEMPLATE_DEFAULT_PORTRAIT,
  toAbsoluteHttpsUrl,
} from './waShareThumbnail'
import { computeOgThumbnailDimensions, WA_THUMBNAIL_MAX_BYTES } from './mediaStorage'
import {
  formatInvitationOgTitle,
  inferOgImageType,
  injectOgTags,
  isLinkPreviewCrawler,
  matchInvitationToken,
} from './waOgCrawler'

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

  it('mengabaikan string kosong, spasi, dan skema tidak aman pada thumbnail kustom', () => {
    const blank = resolveWaShareThumbnail(
      { waShareThumbnailUrl: '   ', cover: { heroPhotoUrl: 'https://cdn.example.com/cover.jpg' } },
      { origin },
    )
    expect(blank.source).toBe('default_portrait')
    expect(blank.url).toBe('https://cdn.example.com/cover.jpg')

    const unsafe = resolveWaShareThumbnail(
      {
        waShareThumbnailUrl: 'javascript:alert(1)',
        cover: { heroPhotoUrl: 'https://cdn.example.com/cover.jpg' },
      },
      { origin },
    )
    expect(unsafe.source).toBe('default_portrait')
    expect(unsafe.url).toBe('https://cdn.example.com/cover.jpg')
  })

  it('jatuh ke foto sampul/hero potret pasangan lalu latar acara', () => {
    const hero = resolveWaShareThumbnail(
      { cover: { heroPhotoUrl: '/media/couple-cover.jpg' } },
      { origin, templateId: 'keraton-noir-25d' },
    )
    expect(hero.source).toBe('default_portrait')
    expect(hero.url).toBe('/media/couple-cover.jpg')
    expect(hero.absoluteUrl).toBe('https://adi-suci.bynero.com/media/couple-cover.jpg')

    const welcome = resolveWaShareThumbnail(
      {},
      {
        origin,
        templateId: 'keraton-noir-25d',
        welcomeBackdropUrls: ['https://cdn.example.com/welcome-1.jpg'],
      },
    )
    expect(welcome.source).toBe('default_portrait')
    expect(welcome.absoluteUrl).toBe('https://cdn.example.com/welcome-1.jpg')
  })

  it('jatuh ke foto potret JPEG bawaan tema bila sampul pasangan kosong', () => {
    const ivory = resolveWaShareThumbnail({}, { origin, templateId: 'ivory-editorial' })
    expect(ivory.source).toBe('default_portrait')
    expect(ivory.url).toBe(TEMPLATE_DEFAULT_PORTRAIT['ivory-editorial'])
    expect(ivory.url.endsWith('.jpg')).toBe(true)
    expect(ivory.absoluteUrl).toBe(
      `https://adi-suci.bynero.com${TEMPLATE_DEFAULT_PORTRAIT['ivory-editorial']}`,
    )

    const keraton = resolveWaShareThumbnail({}, { origin, templateId: 'keraton-noir-25d' })
    expect(keraton.url).toBe(TEMPLATE_DEFAULT_PORTRAIT['keraton-noir-25d'])
    expect(keraton.url.endsWith('.jpg')).toBe(true)

    const palembang = resolveWaShareThumbnail({}, { origin, templateId: 'palembang-papercut' })
    expect(palembang.url).toBe(TEMPLATE_DEFAULT_PORTRAIT['palembang-papercut'])
    expect(palembang.url.endsWith('.jpg')).toBe(true)
  })

  it('mengubah URL http publik, path lokal, dan protocol-relative menjadi HTTPS absolut untuk OG', () => {
    expect(toAbsoluteHttpsUrl('http://cdn.example.com/a.jpg', origin)).toBe(
      'https://cdn.example.com/a.jpg',
    )
    expect(toAbsoluteHttpsUrl('//cdn.example.com/b.jpg', origin)).toBe(
      'https://cdn.example.com/b.jpg',
    )
    expect(toAbsoluteHttpsUrl('/placeholder-bride-photo/potrait-2.jpg', origin)).toBe(
      'https://adi-suci.bynero.com/placeholder-bride-photo/potrait-2.jpg',
    )
    expect(toAbsoluteHttpsUrl('http://localhost:5173/x.jpg')).toBe('http://localhost:5173/x.jpg')
    expect(toAbsoluteHttpsUrl('data:image/png;base64,AAA', origin)).toBe('')
  })

  it('menolak URL .webp/.avif untuk og:image WhatsApp dan membatasi dimensi OG maks 1200x630 <= 250 KB', () => {
    expect(isWhatsappSafeOgImageUrl('https://media.neromoments.com/events/e1/invitation/og/a.jpg')).toBe(
      true,
    )
    expect(
      isWhatsappSafeOgImageUrl('https://media.neromoments.com/events/e1/invitation/cover/a.webp'),
    ).toBe(false)
    expect(
      isWhatsappSafeOgImageUrl('https://media.neromoments.com/events/e1/invitation/cover/a.avif?v=1'),
    ).toBe(false)

    const fallbackFromWebp = resolveWaShareThumbnail(
      {
        waShareThumbnailUrl: 'https://media.neromoments.com/events/e1/invitation/cover/hero.webp',
        cover: { heroPhotoUrl: 'https://media.neromoments.com/events/e1/invitation/cover/hero.webp' },
      },
      { origin, templateId: 'ivory-editorial' },
    )
    expect(fallbackFromWebp.url).toBe(TEMPLATE_DEFAULT_PORTRAIT['ivory-editorial'])
    expect(fallbackFromWebp.absoluteUrl.endsWith('.jpg')).toBe(true)

    expect(WA_THUMBNAIL_MAX_BYTES).toBe(250 * 1024)
    expect(computeOgThumbnailDimensions(2400, 1260)).toEqual({ width: 1200, height: 630 })
    expect(computeOgThumbnailDimensions(1600, 2400)).toEqual({ width: 420, height: 630 })
    expect(computeOgThumbnailDimensions(800, 500)).toEqual({ width: 800, height: 500 })
  })
})

describe('crawler User-Agent, judul OG, & injeksi meta HTML', () => {
  it('mengenali crawler pratinjau tautan dan mengabaikan peramban manusia', () => {
    expect(isLinkPreviewCrawler('WhatsApp/2.24.21.82 A')).toBe(true)
    expect(
      isLinkPreviewCrawler(
        'facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)',
      ),
    ).toBe(true)
    expect(isLinkPreviewCrawler('Facebot')).toBe(true)
    expect(isLinkPreviewCrawler('TelegramBot (like TwitterBot)')).toBe(true)
    expect(isLinkPreviewCrawler('Twitterbot/1.0')).toBe(true)
    expect(
      isLinkPreviewCrawler('Mozilla/5.0 (compatible; Discordbot/2.0; +https://discordapp.com)'),
    ).toBe(true)
    expect(isLinkPreviewCrawler('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)')).toBe(
      false,
    )
    expect(
      isLinkPreviewCrawler(
        'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/126.0.0.0 Mobile Safari/537.36',
      ),
    ).toBe(false)
    expect(isLinkPreviewCrawler('')).toBe(false)
  })

  it('mengekstrak token dari ketiga pola rute undangan tanpa mengenai rute non-undangan', () => {
    expect(matchInvitationToken('/i/5cPbeE82')).toBe('5cPbeE82')
    expect(matchInvitationToken('/i/5cPbeE82?qr=1')).toBe('5cPbeE82')
    expect(matchInvitationToken('/budi-santoso/i/5cPbeE82')).toBe('5cPbeE82')
    expect(matchInvitationToken('/adi-suci/dewi-lestari/i/5cPbeE82/')).toBe('5cPbeE82')
    expect(matchInvitationToken('/a/album-slug/layar')).toBeNull()
    expect(matchInvitationToken('/admin')).toBeNull()
  })

  it('memformat judul OG konsisten tanpa awalan acara ganda', () => {
    expect(formatInvitationOgTitle('Adi & Suci')).toBe('The Wedding of Adi & Suci')
    expect(formatInvitationOgTitle('Resepsi Adi & Suci')).toBe('The Wedding of Adi & Suci')
    expect(formatInvitationOgTitle('Pernikahan Adi & Suci')).toBe('The Wedding of Adi & Suci')
    expect(formatInvitationOgTitle('the wedding of Adi & Suci')).toBe('The Wedding of Adi & Suci')
    expect(formatInvitationOgTitle('')).toBe('Undangan Digital')
  })

  it('menyuntikkan meta Open Graph lengkap & mengganti tag lama tanpa duplikasi', () => {
    expect(inferOgImageType('https://cdn.example.com/wa-thumbnail-1.jpg?v=2')).toBe('image/jpeg')
    expect(inferOgImageType('https://cdn.example.com/a.png')).toBe('image/png')

    const html = `<!doctype html><html><head><title>NERO</title><meta property="og:image" content="https://old.example/old.jpg" /></head><body></body></html>`
    const next = injectOgTags(html, {
      title: 'The Wedding of Adi & Suci',
      description: 'Sabtu, 20 Juni 2026 · Ballroom Mulia',
      image: 'https://adi-suci.bynero.com/wa-thumbnail-1.jpg',
      url: 'https://adi-suci.bynero.com/i/abc',
    })
    expect(next).toContain('<title>The Wedding of Adi &amp; Suci</title>')
    expect(next).toContain(
      'property="og:image" content="https://adi-suci.bynero.com/wa-thumbnail-1.jpg"',
    )
    expect(next).toContain(
      'property="og:image:secure_url" content="https://adi-suci.bynero.com/wa-thumbnail-1.jpg"',
    )
    expect(next).toContain('property="og:image:type" content="image/jpeg"')
    expect(next).toContain('property="og:site_name" content="NERO"')
    expect(next).toContain('name="robots" content="noindex, nofollow"')
    expect(next).toContain('name="twitter:image"')
    expect(next).not.toContain('https://old.example/old.jpg')

    // Perlindungan XSS & injeksi pola `$&` / protokol berbahaya pada injeksi OG
    const hostile = injectOgTags(html, {
      title: `The Wedding of $& <script>alert('x')</script>`,
      description: `Bapak "A" & Ibu 'B'`,
      image: 'javascript:alert(1)',
      url: 'javascript:alert(2)',
    })
    expect(hostile).toContain('name="robots" content="noindex, nofollow"')
    expect(hostile).not.toContain('<script>')
    expect(hostile).not.toContain('javascript:')
    expect(hostile).toContain('&#39;x&#39;')
    expect(hostile).toContain('$&amp;')
  })
})
