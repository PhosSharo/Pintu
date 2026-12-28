import { describe, expect, it } from 'vitest'
import { mapAlbumError } from '../album/albumApi'
import {
  ALL_TEMPLATE_IDS,
  BASIC_TEMPLATE_IDS,
  buildWeddingIcsContent,
  DEFAULT_SECTION_ORDER,
  getEffectiveTemplateId,
  hydrateInvitationConfig,
  INVITATION_TEMPLATES,
  isTemplateAllowed,
  parseVideoEmbedUrl,
  sanitizeAssetUrl,
  sanitizeExternalHttpUrl,
  serializeInvitationConfig,
  validateInvitationAgainstEntitlements,
  type InvitationEntitlements,
} from './schema'

describe('hydrateInvitationConfig & backward compatibility', () => {
  it('menghidrasi objek kosong {} menjadi undangan pernikahan Indonesia yang lengkap', () => {
    const cfg = hydrateInvitationConfig(
      {},
      {
        eventName: 'Resepsi Shefa & Adel',
        eventDate: '2026-05-24',
        welcomeBackdropUrls: ['https://cdn.example.com/hero.webp'],
      },
    )

    expect(cfg.version).toBe(2)
    expect(cfg.cover.title).toBe('Resepsi Shefa & Adel')
    expect(cfg.cover.heroPhotoUrl).toBe('https://cdn.example.com/hero.webp')
    expect(cfg.couple.bride.shortName).toBe('Shefa')
    expect(cfg.couple.groom.shortName).toBe('Adel')
    expect(cfg.quote.text.length).toBeGreaterThan(20)
    expect(cfg.countdown.targetIso).toBe('2026-05-24T09:00:00+07:00')
    expect(cfg.sections.map((s) => s.id)).toEqual([...DEFAULT_SECTION_ORDER])
  })

  it('mempertahankan dan memetakan seluruh field v1 lama ke struktur v2 + serialisasi sinkron', () => {
    const legacy = {
      coupleNames: 'Nadia & Bagas',
      eventDate: 'Sabtu, 12 Desember 2026',
      eventTime: '11.00 – 14.00 WIB',
      venueName: 'Hotel Kempinski Jakarta',
      venueAddress: 'Jl. M.H. Thamrin No. 1, Jakarta Pusat',
      mapsUrl: 'https://maps.app.goo.gl/abc123',
      dressCode: 'Formal Batik',
      welcomeNote: 'Dengan penuh rasa syukur kami mengundang Anda hadir.',
      giftBankInfo: 'Bank BCA · 1234567890 a.n. Nadia Putri',
    }

    const hydrated = hydrateInvitationConfig(legacy, { templateId: 'sage-botanika' })
    expect(hydrated.cover.title).toBe('Nadia & Bagas')
    expect(hydrated.cover.dateLabel).toBe('Sabtu, 12 Desember 2026')
    expect(hydrated.quote.text).toBe(legacy.welcomeNote)
    expect(hydrated.schedules.resepsi.venueName).toBe('Hotel Kempinski Jakarta')
    expect(hydrated.schedules.resepsi.mapsUrl).toBe('https://maps.app.goo.gl/abc123')
    expect(hydrated.schedules.dressCode).toBe('Formal Batik')
    expect(hydrated.gift.accounts).toHaveLength(1)
    expect(hydrated.gift.accounts[0]).toMatchObject({
      bankName: 'Bank BCA',
      accountNumber: '1234567890',
      accountHolder: 'Nadia Putri',
    })

    // Serialisasi kembali harus menyelaraskan kunci v1 untuk Layar Sapa & WA
    const serialized = serializeInvitationConfig(hydrated)
    expect(serialized.version).toBe(2)
    expect(serialized.coupleNames).toBe('Nadia & Bagas')
    expect(serialized.venueName).toBe('Hotel Kempinski Jakarta')
    expect(serialized.giftBankInfo).toBe('Bank BCA · 1234567890 · a.n. Nadia Putri')
  })

  it('menjaga urutan kustom v2 dan melengkapi seksi yang hilang tanpa duplikasi', () => {
    const hydrated = hydrateInvitationConfig({
      version: 2,
      sections: [
        { id: 'qr', visible: true },
        { id: 'schedules', visible: true },
        { id: 'quote', visible: false },
        { id: 'qr', visible: false }, // duplikat harus diabaikan
      ],
    })

    expect(hydrated.sections[0]).toEqual({ id: 'qr', visible: true })
    expect(hydrated.sections[1]).toEqual({ id: 'schedules', visible: true })
    expect(hydrated.sections[2]).toEqual({ id: 'quote', visible: false })
    expect(hydrated.sections).toHaveLength(DEFAULT_SECTION_ORDER.length)
    expect(new Set(hydrated.sections.map((s) => s.id)).size).toBe(DEFAULT_SECTION_ORDER.length)
  })
})

describe('Template entitlements, kuota foto, & aturan mode video', () => {
  const basicEntitlements: InvitationEntitlements = {
    allowedTemplates: [...BASIC_TEMPLATE_IDS],
    maxInvitationPhotos: 3,
    maxAlbumPhotos: 150,
    videoMode: 'embed',
  }

  const premiumEntitlements: InvitationEntitlements = {
    allowedTemplates: [...ALL_TEMPLATE_IDS],
    maxInvitationPhotos: 24,
    maxAlbumPhotos: 500,
    videoMode: 'embed_and_upload',
  }

  it('membedakan 2 template Basic dan 1 template Premium 2.5D', () => {
    expect(INVITATION_TEMPLATES).toHaveLength(3)
    expect(INVITATION_TEMPLATES.filter((t) => t.tier === 'basic')).toHaveLength(2)
    expect(INVITATION_TEMPLATES.filter((t) => t.tier === 'premium').map((t) => t.id)).toEqual([
      'keraton-noir-25d',
    ])

    expect(isTemplateAllowed('ivory-editorial', basicEntitlements.allowedTemplates)).toBe(true)
    expect(isTemplateAllowed('keraton-noir-25d', basicEntitlements.allowedTemplates)).toBe(false)
    expect(getEffectiveTemplateId('keraton-noir-25d', basicEntitlements.allowedTemplates)).toBe(
      'ivory-editorial',
    )
    expect(getEffectiveTemplateId('keraton-noir-25d', premiumEntitlements.allowedTemplates)).toBe(
      'keraton-noir-25d',
    )
  })

  it('menolak simpan template Premium saat paket hanya Basic (pratinjau tetap diizinkan)', () => {
    const cfg = hydrateInvitationConfig({}, { templateId: 'keraton-noir-25d' })
    const res = validateInvitationAgainstEntitlements({
      templateId: 'keraton-noir-25d',
      config: cfg,
      entitlements: basicEntitlements,
    })
    expect(res.ok).toBe(false)
    if (!res.ok) expect(res.code).toBe('TEMPLATE_LOCKED')
  })

  it('menegakkan batas maxInvitationPhotos pada galeri undangan', () => {
    const cfg = hydrateInvitationConfig({
      version: 2,
      gallery: {
        photos: [
          { id: '1', url: 'https://cdn.example.com/1.webp', caption: '' },
          { id: '2', url: 'https://cdn.example.com/2.webp', caption: '' },
          { id: '3', url: 'https://cdn.example.com/3.webp', caption: '' },
          { id: '4', url: 'https://cdn.example.com/4.webp', caption: '' },
        ],
      },
    })

    const blocked = validateInvitationAgainstEntitlements({
      templateId: 'ivory-editorial',
      config: cfg,
      entitlements: basicEntitlements,
    })
    expect(blocked.ok).toBe(false)
    if (!blocked.ok) expect(blocked.code).toBe('PHOTO_QUOTA_EXCEEDED')

    const allowed = validateInvitationAgainstEntitlements({
      templateId: 'keraton-noir-25d',
      config: cfg,
      entitlements: premiumEntitlements,
    })
    expect(allowed.ok).toBe(true)
  })

  it('menegakkan aturan invitation_video_mode (none / embed / embed_and_upload)', () => {
    const uploadCfg = hydrateInvitationConfig({
      version: 2,
      video: {
        sourceType: 'upload',
        uploadedUrl: 'https://cdn.example.com/prewed.mp4',
      },
    })

    const blockedUpload = validateInvitationAgainstEntitlements({
      templateId: 'ivory-editorial',
      config: uploadCfg,
      entitlements: basicEntitlements,
    })
    expect(blockedUpload.ok).toBe(false)
    if (!blockedUpload.ok) expect(blockedUpload.code).toBe('VIDEO_LOCKED')

    const allowedUpload = validateInvitationAgainstEntitlements({
      templateId: 'keraton-noir-25d',
      config: uploadCfg,
      entitlements: premiumEntitlements,
    })
    expect(allowedUpload.ok).toBe(true)

    const embedCfg = hydrateInvitationConfig({
      version: 2,
      sections: [{ id: 'video', visible: true }],
      video: {
        sourceType: 'embed',
        embedUrl: 'https://youtu.be/dQw4w9WgXcQ',
      },
    })
    const blockedWhenNone = validateInvitationAgainstEntitlements({
      templateId: 'ivory-editorial',
      config: embedCfg,
      entitlements: { ...basicEntitlements, videoMode: 'none' },
    })
    expect(blockedWhenNone.ok).toBe(false)
  })
})

describe('Sanitasi URL Embed Video (YouTube / Vimeo) & URL Eksternal', () => {
  it('mengubah tautan YouTube & Vimeo resmi menjadi URL embed ramah privasi', () => {
    const ytWatch = parseVideoEmbedUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=12s')
    expect(ytWatch).toEqual({
      provider: 'youtube',
      videoId: 'dQw4w9WgXcQ',
      embedUrl: 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?rel=0&modestbranding=1&autoplay=1',
      thumbnailUrl: 'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg',
      canonicalWatchUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    })

    const ytShort = parseVideoEmbedUrl('https://youtu.be/AbCdEf12345')
    expect(ytShort?.videoId).toBe('AbCdEf12345')
    expect(ytShort?.embedUrl).toContain('youtube-nocookie.com/embed/AbCdEf12345')

    const ytShorts = parseVideoEmbedUrl('https://youtube.com/shorts/ZyXwVu98765')
    expect(ytShorts?.videoId).toBe('ZyXwVu98765')

    const vimeo = parseVideoEmbedUrl('https://vimeo.com/76979871')
    expect(vimeo).toEqual({
      provider: 'vimeo',
      videoId: '76979871',
      embedUrl: 'https://player.vimeo.com/video/76979871?dnt=1&autoplay=1&title=0&byline=0&portrait=0',
      thumbnailUrl: null,
      canonicalWatchUrl: 'https://vimeo.com/76979871',
    })
  })

  it('menolak skema berbahaya, XSS, domain tidak tepercaya, dan ID video tidak valid', () => {
    expect(parseVideoEmbedUrl('javascript:alert(1)')).toBeNull()
    expect(parseVideoEmbedUrl('data:text/html,<script>alert(1)</script>')).toBeNull()
    expect(parseVideoEmbedUrl('https://evil.example/watch?v=dQw4w9WgXcQ')).toBeNull()
    expect(parseVideoEmbedUrl('https://youtube.com/watch?v=short')).toBeNull()
    expect(parseVideoEmbedUrl('https://vimeo.com/not-a-number')).toBeNull()
    expect(parseVideoEmbedUrl('')).toBeNull()

    expect(sanitizeExternalHttpUrl('javascript:alert(1)')).toBeNull()
    expect(sanitizeExternalHttpUrl('https://maps.app.goo.gl/test')).toBe(
      'https://maps.app.goo.gl/test',
    )
    expect(sanitizeAssetUrl('/templates/keraton-noir-25d/top-arch.webp')).toBe(
      '/templates/keraton-noir-25d/top-arch.webp',
    )
    expect(sanitizeAssetUrl('//evil.example/a.webp')).toBeNull()
    expect(sanitizeAssetUrl('/templates/../secret.env')).toBeNull()
  })
})

describe('buildWeddingIcsContent & pemetaan kuota album penuh', () => {
  it('menghasilkan berkas kalender RFC 5545 yang valid dengan karakter ter-escape', () => {
    const ics = buildWeddingIcsContent({
      title: 'Pernikahan Shefa, Adel; Keluarga',
      startIso: '2026-05-24T09:00:00+07:00',
      location: 'Hotel Mulia, Jakarta',
      description: 'Baris 1\nBaris 2',
    })
    expect(ics).toContain('BEGIN:VCALENDAR')
    expect(ics).toContain('DTSTART:20260524T020000Z')
    expect(ics).toContain('DTEND:20260524T050000Z')
    expect(ics).toContain('SUMMARY:Pernikahan Shefa\\, Adel\\; Keluarga')
    expect(ics).toContain('DESCRIPTION:Baris 1\\nBaris 2')
    expect(buildWeddingIcsContent({ title: 'Uji', startIso: 'bukan-tanggal' })).toBeNull()
  })

  it('memetakan kuota_album_acara_penuh ke pesan Bahasa Indonesia yang jelas', () => {
    const mapped = mapAlbumError('kuota_album_acara_penuh')
    expect(mapped.code).toBe('QUOTA_FULL')
    expect(mapped.message).toMatch(/Album Acara.*penuh/i)
  })
})
