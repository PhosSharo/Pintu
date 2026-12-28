import { describe, expect, it } from 'vitest'
import { mapAlbumError } from '../album/albumApi'
import {
  ALL_TEMPLATE_IDS,
  BASIC_TEMPLATE_IDS,
  buildGoogleMapsEmbedUrl,
  buildWeddingIcsContent,
  DEFAULT_SECTION_ORDER,
  formatTableBadgeLabel,
  getEffectiveTemplateId,
  getTemplateMeta,
  hydrateInvitationConfig,
  INVITATION_TEMPLATES,
  isTemplateAllowed,
  isValidTemplateId,
  parseGoogleMapsLocation,
  parseVideoEmbedUrl,
  resolveDesktopBackdropUrls,
  resolveSpouseFullName,
  resolveSpouseNickName,
  resolveTemplateId,
  sanitizeAssetUrl,
  sanitizeExternalHttpUrl,
  serializeInvitationConfig,
  TEMPLATE_SHOWCASE_MEDIA,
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
    expect(cfg.desktopBackdropUrl).toBe('')
    expect(cfg.cover.title).toBe('Resepsi Shefa & Adel')
    expect(cfg.cover.heroPhotoUrl).toBe('https://cdn.example.com/hero.webp')
    expect(cfg.couple.bride.shortName).toBe('Shefa')
    expect(cfg.couple.groom.shortName).toBe('Adel')
    expect(cfg.quote.text.length).toBeGreaterThan(20)
    expect(cfg.countdown.targetIso).toBe('2026-05-24T09:00:00+07:00')
    expect(cfg.sections.map((s) => s.id)).toEqual([...DEFAULT_SECTION_ORDER])
  })

  it('mempertahankan field v1 lama dan fallback aman untuk template legacy sage-botanika', () => {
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
      desktopBackdropUrl: 'https://cdn.example.com/landscape-hero.webp',
    }

    const hydrated = hydrateInvitationConfig(legacy, { templateId: 'sage-botanika' })
    expect(hydrated.style.accentColor).toBe(getTemplateMeta('ivory-editorial').defaultAccent)
    expect(hydrated.desktopBackdropUrl).toBe('https://cdn.example.com/landscape-hero.webp')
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

    // Serialisasi kembali harus menyelaraskan kunci v1 untuk Layar Sapa & WA + menyimpan desktopBackdropUrl
    const serialized = serializeInvitationConfig(hydrated)
    expect(serialized.version).toBe(2)
    expect(serialized.desktopBackdropUrl).toBe('https://cdn.example.com/landscape-hero.webp')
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

  it('menghidrasi fullName vs name/nickName secara terpisah dengan fallback mundur yang aman', () => {
    // 1. Default alami Indonesia saat JSON kosong & tanpa eventName
    const defaults = hydrateInvitationConfig({})
    expect(defaults.couple.bride.shortName).toBe('Adinda')
    expect(defaults.couple.bride.fullName).toBe('Adinda Putri Maharani, S.E.')
    expect(defaults.couple.groom.shortName).toBe('Raka')
    expect(defaults.couple.groom.fullName).toBe('Raka Pratama Wijaya, S.T.')
    expect(defaults.schedules.showMap).toBe(true)

    // 2. Payload eksplisit memakai alias `nickName` / `name` sekaligus `fullName`
    const custom = hydrateInvitationConfig({
      version: 2,
      couple: {
        bride: { nickName: 'Suci', fullName: 'Suci Rahmadhani, S.Ked.' },
        groom: { name: 'Adi', fullName: 'Adi Pratama, S.T.' },
      },
      schedules: {
        showMap: false,
      },
    })
    expect(custom.couple.bride.shortName).toBe('Suci')
    expect(custom.couple.bride.fullName).toBe('Suci Rahmadhani, S.Ked.')
    expect(custom.couple.groom.shortName).toBe('Adi')
    expect(custom.couple.groom.fullName).toBe('Adi Pratama, S.T.')
    expect(custom.schedules.showMap).toBe(false)

    // 3. Fallback mundur ketika `fullName` kosong (hanya mengisi `name` / `nickName`)
    const legacyCouple = hydrateInvitationConfig({
      version: 2,
      couple: {
        bride: { name: 'Suci', fullName: '' },
        groom: { nickName: 'Adi' },
      },
    })
    expect(legacyCouple.couple.bride.shortName).toBe('Suci')
    expect(legacyCouple.couple.bride.fullName).toBe('Suci')
    expect(legacyCouple.couple.groom.shortName).toBe('Adi')
    expect(legacyCouple.couple.groom.fullName).toBe('Adi')

    // 4. Helper resolusi nama lengkap & nama panggilan langsung
    expect(resolveSpouseFullName({ fullName: 'Adi Pratama, S.T.', name: 'Adi' })).toBe(
      'Adi Pratama, S.T.',
    )
    expect(resolveSpouseFullName({ fullName: '  ', name: 'Adi' })).toBe('Adi')
    expect(resolveSpouseFullName({ fullName: '', nickName: 'Suci' })).toBe('Suci')
    expect(resolveSpouseNickName({ nickName: 'Suci', fullName: 'Suci Rahmadhani, S.Ked.' })).toBe(
      'Suci',
    )
    expect(resolveSpouseNickName({ fullName: 'Adi Pratama, S.T.' })).toBe('Adi')

    // 5. Serialisasi mempertahankan `showMap` & `fullName` / `shortName`
    const serialized = serializeInvitationConfig(custom)
    const rehydrated = hydrateInvitationConfig(serialized)
    expect(rehydrated.schedules.showMap).toBe(false)
    expect(rehydrated.couple.groom.fullName).toBe('Adi Pratama, S.T.')
    expect(rehydrated.couple.groom.shortName).toBe('Adi')
  })
})

describe('Realignment Template Basic, fallback legacy sage-botanika, & entitlements', () => {
  const basicEntitlements: InvitationEntitlements = {
    allowedTemplates: [...BASIC_TEMPLATE_IDS],
    maxInvitationPhotos: 3,
    maxAlbumPhotos: 150,
    videoMode: 'embed',
  }

  const ivoryOnlyEntitlements: InvitationEntitlements = {
    allowedTemplates: ['ivory-editorial'],
    maxInvitationPhotos: 8,
    maxAlbumPhotos: 150,
    videoMode: 'embed',
  }

  const expandedEntitlements: InvitationEntitlements = {
    allowedTemplates: [...ALL_TEMPLATE_IDS],
    maxInvitationPhotos: 24,
    maxAlbumPhotos: 500,
    videoMode: 'embed_and_upload',
  }

  it('mengklasifikasikan ivory-editorial & keraton-noir-25d sebagai Basic serta palembang-papercut sebagai Premium 2.5D', () => {
    expect(INVITATION_TEMPLATES).toHaveLength(3)
    expect(BASIC_TEMPLATE_IDS).toEqual(['ivory-editorial', 'keraton-noir-25d'])
    expect(ALL_TEMPLATE_IDS).toEqual([
      'ivory-editorial',
      'keraton-noir-25d',
      'palembang-papercut',
    ])

    const ivory = getTemplateMeta('ivory-editorial')
    const keraton = getTemplateMeta('keraton-noir-25d')
    const palembang = getTemplateMeta('palembang-papercut')

    expect(ivory.name).toBe('Ivory Editorial')
    expect(ivory.tier).toBe('basic')
    expect(keraton.name).toBe('Keraton Royal')
    expect(keraton.tier).toBe('basic')
    expect(palembang.name).toBe('Palembang Royal Papercut')
    expect(palembang.tier).toBe('premium')
    expect(palembang.defaultAccent).toBe('#C9A25B')
    expect(palembang.accentPresets.map((p) => p.hex)).toEqual([
      '#C9A25B',
      '#5E1F22',
      '#8C6239',
      '#24473A',
    ])
    expect(isValidTemplateId('palembang-papercut')).toBe(true)

    expect(isTemplateAllowed('ivory-editorial', basicEntitlements.allowedTemplates)).toBe(true)
    expect(isTemplateAllowed('keraton-noir-25d', basicEntitlements.allowedTemplates)).toBe(true)
    expect(isTemplateAllowed('palembang-papercut', basicEntitlements.allowedTemplates)).toBe(false)
    expect(isTemplateAllowed('palembang-papercut', expandedEntitlements.allowedTemplates)).toBe(
      true,
    )
  })

  it('mengunci palembang-papercut pada Paket Basic dan membukanya pada Paket Premium', () => {
    const cfg = hydrateInvitationConfig({}, { templateId: 'palembang-papercut' })
    expect(cfg.style.accentColor).toBe('#C9A25B')

    const lockedOnBasic = validateInvitationAgainstEntitlements({
      templateId: 'palembang-papercut',
      config: cfg,
      entitlements: basicEntitlements,
    })
    expect(lockedOnBasic.ok).toBe(false)
    if (!lockedOnBasic.ok) expect(lockedOnBasic.code).toBe('TEMPLATE_LOCKED')

    expect(getEffectiveTemplateId('palembang-papercut', basicEntitlements.allowedTemplates)).toBe(
      'ivory-editorial',
    )

    const unlockedOnPremium = validateInvitationAgainstEntitlements({
      templateId: 'palembang-papercut',
      config: cfg,
      entitlements: expandedEntitlements,
    })
    expect(unlockedOnPremium.ok).toBe(true)
    expect(getEffectiveTemplateId('palembang-papercut', expandedEntitlements.allowedTemplates)).toBe(
      'palembang-papercut',
    )
  })

  it('memetakan template pensiun sage-botanika secara aman ke ivory-editorial tanpa galat', () => {
    expect(isValidTemplateId('sage-botanika')).toBe(false)
    expect(resolveTemplateId('sage-botanika')).toBe('ivory-editorial')
    expect(resolveTemplateId('unknown-legacy')).toBe('ivory-editorial')
    expect(getTemplateMeta('sage-botanika').id).toBe('ivory-editorial')

    expect(getEffectiveTemplateId('sage-botanika', basicEntitlements.allowedTemplates)).toBe(
      'ivory-editorial',
    )
    expect(getEffectiveTemplateId('sage-botanika', ['keraton-noir-25d', 'ivory-editorial'])).toBe(
      'ivory-editorial',
    )
    expect(getEffectiveTemplateId('keraton-noir-25d', ivoryOnlyEntitlements.allowedTemplates)).toBe(
      'ivory-editorial',
    )
    expect(getEffectiveTemplateId('keraton-noir-25d', basicEntitlements.allowedTemplates)).toBe(
      'keraton-noir-25d',
    )
  })

  it('menolak simpan template yang tidak termasuk daftar allowedTemplates instansi', () => {
    const cfg = hydrateInvitationConfig({}, { templateId: 'keraton-noir-25d' })
    const res = validateInvitationAgainstEntitlements({
      templateId: 'keraton-noir-25d',
      config: cfg,
      entitlements: ivoryOnlyEntitlements,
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
      entitlements: expandedEntitlements,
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
      entitlements: expandedEntitlements,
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

describe('Resolusi foto latar desktop / lanskap (resolveDesktopBackdropUrls)', () => {
  it('memprioritaskan desktopBackdropUrl eksplisit di atas galeri dan bawaan template', () => {
    const cfg = hydrateInvitationConfig({
      version: 2,
      desktopBackdropUrl: 'https://cdn.example.com/custom-landscape.webp',
      gallery: {
        photos: [
          { id: 'g1', url: 'https://cdn.example.com/gallery-1.webp', caption: '' },
          { id: 'g2', url: 'https://cdn.example.com/gallery-2.webp', caption: '' },
        ],
      },
    })

    expect(resolveDesktopBackdropUrls(cfg, 'ivory-editorial')).toEqual([
      'https://cdn.example.com/custom-landscape.webp',
    ])
  })

  it('jatuh ke foto galeri pasangan (dideduplikasi) saat desktopBackdropUrl kosong', () => {
    const cfg = hydrateInvitationConfig({
      version: 2,
      gallery: {
        photos: [
          { id: 'g1', url: 'https://cdn.example.com/gallery-1.webp', caption: '' },
          { id: 'g2', url: 'https://cdn.example.com/gallery-2.webp', caption: '' },
          { id: 'g3', url: 'https://cdn.example.com/gallery-1.webp', caption: 'duplikat' },
          { id: 'bad', url: 'javascript:alert(1)', caption: 'harus disaring' },
        ],
      },
    })

    expect(resolveDesktopBackdropUrls(cfg, 'keraton-noir-25d')).toEqual([
      'https://cdn.example.com/gallery-1.webp',
      'https://cdn.example.com/gallery-2.webp',
    ])
  })

  it('jatuh ke foto lanskap bawaan template (dan aman untuk legacy sage-botanika) saat galeri kosong', () => {
    const emptyCfg = hydrateInvitationConfig({})

    expect(resolveDesktopBackdropUrls(emptyCfg, 'ivory-editorial')).toEqual([
      TEMPLATE_SHOWCASE_MEDIA['ivory-editorial'].desktopBackdrop,
    ])
    expect(resolveDesktopBackdropUrls(emptyCfg, 'ivory-editorial')).toEqual([
      '/placeholder-bride-photo/lanscape-1.jpg',
    ])

    expect(resolveDesktopBackdropUrls(emptyCfg, 'keraton-noir-25d')).toEqual([
      TEMPLATE_SHOWCASE_MEDIA['keraton-noir-25d'].desktopBackdrop,
    ])
    expect(resolveDesktopBackdropUrls(emptyCfg, 'keraton-noir-25d')).toEqual([
      '/placeholder-bride-photo/lanscape-3.jpg',
    ])

    expect(resolveDesktopBackdropUrls(emptyCfg, 'sage-botanika')).toEqual([
      '/placeholder-bride-photo/lanscape-1.jpg',
    ])
  })

  it('memakai foto pasangan / galeri / fallback fotografi untuk palembang-papercut (tanpa ilustrasi panorama)', () => {
    const emptyCfg = hydrateInvitationConfig({})
    expect(resolveDesktopBackdropUrls(emptyCfg, 'palembang-papercut')).toEqual([
      '/placeholder-bride-photo/lanscape-3.jpg',
    ])
    expect(TEMPLATE_SHOWCASE_MEDIA['palembang-papercut'].desktopBackdrop).toBe(
      '/placeholder-bride-photo/lanscape-3.jpg',
    )
    expect(TEMPLATE_SHOWCASE_MEDIA['palembang-papercut'].hero).toBe(
      '/placeholder-bride-photo/potrait-4.jpg',
    )

    const withCoverOnly = hydrateInvitationConfig({
      version: 2,
      cover: { heroPhotoUrl: 'https://cdn.example.com/couple-hero.webp' },
    })
    expect(resolveDesktopBackdropUrls(withCoverOnly, 'palembang-papercut')).toEqual([
      'https://cdn.example.com/couple-hero.webp',
    ])

    const withGallery = hydrateInvitationConfig({
      version: 2,
      cover: { heroPhotoUrl: 'https://cdn.example.com/couple-hero.webp' },
      gallery: {
        photos: [
          { id: 'g1', url: 'https://cdn.example.com/gallery-1.webp', caption: '' },
          { id: 'g2', url: 'https://cdn.example.com/gallery-2.webp', caption: '' },
        ],
      },
    })
    expect(resolveDesktopBackdropUrls(withGallery, 'palembang-papercut')).toEqual([
      'https://cdn.example.com/gallery-1.webp',
      'https://cdn.example.com/gallery-2.webp',
    ])

    const withExplicitDesktop = hydrateInvitationConfig({
      version: 2,
      desktopBackdropUrl: 'https://cdn.example.com/custom-palembang-stage.webp',
      gallery: withGallery.gallery,
    })
    expect(resolveDesktopBackdropUrls(withExplicitDesktop, 'palembang-papercut')).toEqual([
      'https://cdn.example.com/custom-palembang-stage.webp',
    ])
  })
})

describe('formatTableBadgeLabel (anti duplikasi awalan "Meja")', () => {
  it('tidak menggandakan awalan Meja jika nama meja sudah diawali "Meja"', () => {
    expect(formatTableBadgeLabel('Meja 1')).toBe('Meja 1')
    expect(formatTableBadgeLabel('  meja VIP 2  ')).toBe('meja VIP 2')
    expect(formatTableBadgeLabel('MEJA A')).toBe('MEJA A')
  })

  it('menambahkan awalan "Meja " untuk kode meja singkat dan mengembalikan null bila kosong', () => {
    expect(formatTableBadgeLabel('VIP-01')).toBe('Meja VIP-01')
    expect(formatTableBadgeLabel('12')).toBe('Meja 12')
    expect(formatTableBadgeLabel('')).toBeNull()
    expect(formatTableBadgeLabel('   ')).toBeNull()
    expect(formatTableBadgeLabel(null)).toBeNull()
    expect(formatTableBadgeLabel(undefined)).toBeNull()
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

describe('Parser Peta Lokasi Google Maps (parseGoogleMapsLocation & buildGoogleMapsEmbedUrl)', () => {
  it('mengurai tautan maps.google.com/?q=..., @lat,lng, koordinat mentah, dan /place/...', () => {
    const fromQ = parseGoogleMapsLocation({
      mapsUrl: 'https://maps.google.com/?q=Hotel+Aryaduta+Palembang',
    })
    expect(fromQ).toEqual({
      query: 'Hotel Aryaduta Palembang',
      embedUrl: 'https://maps.google.com/maps?q=Hotel%20Aryaduta%20Palembang&z=15&output=embed',
      externalUrl: 'https://maps.google.com/?q=Hotel+Aryaduta+Palembang',
      source: 'query',
    })

    const fromAtCoords = parseGoogleMapsLocation({
      mapsUrl: 'https://www.google.com/maps/@-2.9760735,104.7429123,17z',
    })
    expect(fromAtCoords?.source).toBe('coords')
    expect(fromAtCoords?.embedUrl).toBe(
      'https://maps.google.com/maps?q=-2.9760735,104.7429123&z=15&output=embed',
    )

    const fromRawCoords = parseGoogleMapsLocation({
      mapsUrl: '@-6.2088, 106.8456',
    })
    expect(fromRawCoords).toEqual({
      query: '-6.2088,106.8456',
      embedUrl: 'https://maps.google.com/maps?q=-6.2088,106.8456&z=15&output=embed',
      externalUrl: 'https://www.google.com/maps/search/?api=1&query=-6.2088,106.8456',
      source: 'coords',
    })

    const fromPlaceWithPin = parseGoogleMapsLocation({
      mapsUrl:
        'https://www.google.com/maps/place/Hotel+Aryaduta+Palembang/@-2.9761,104.7429,17z/data=!3m1!4b1!4m6!3m5!1s0x0!8m2!3d-2.9759!4d104.7431',
    })
    expect(fromPlaceWithPin?.embedUrl).toBe(
      'https://maps.google.com/maps?q=-2.9759,104.7431&z=15&output=embed',
    )

    const fromPlaceOnly = parseGoogleMapsLocation({
      mapsUrl: 'https://www.google.com/maps/place/Grand+Ballroom+Hotel+Mulia/',
    })
    expect(fromPlaceOnly?.source).toBe('place')
    expect(fromPlaceOnly?.embedUrl).toBe(
      'https://maps.google.com/maps?q=Grand%20Ballroom%20Hotel%20Mulia&z=15&output=embed',
    )
  })

  it('jatuh ke venueName + address saat mapsUrl kosong atau shortlink goo.gl', () => {
    const fallbackOnly = parseGoogleMapsLocation({
      mapsUrl: '',
      venueName: 'Grand Ballroom The Zuri',
      address: 'Jl. Radial No. 1371, Palembang',
    })
    expect(fallbackOnly?.source).toBe('fallback')
    expect(fallbackOnly?.embedUrl).toBe(
      'https://maps.google.com/maps?q=Grand%20Ballroom%20The%20Zuri,%20Jl.%20Radial%20No.%201371,%20Palembang&z=15&output=embed',
    )

    const shortLink = parseGoogleMapsLocation({
      mapsUrl: 'https://maps.app.goo.gl/abc123',
      venueName: 'Hotel Kempinski Jakarta',
      address: 'Jl. M.H. Thamrin No. 1',
    })
    expect(shortLink?.source).toBe('fallback')
    expect(shortLink?.externalUrl).toBe('https://maps.app.goo.gl/abc123')
    expect(shortLink?.embedUrl).toContain('Hotel%20Kempinski%20Jakarta')
  })

  it('menolak skema berbahaya (javascript:, data:, file:) dan tidak pernah membocorkan URL tidak aman', () => {
    expect(buildGoogleMapsEmbedUrl({ mapsUrl: 'javascript:alert(1)' })).toBeNull()
    expect(buildGoogleMapsEmbedUrl({ mapsUrl: 'data:text/html,<script>alert(1)</script>' })).toBeNull()
    expect(buildGoogleMapsEmbedUrl({ mapsUrl: 'file:///etc/passwd' })).toBeNull()
    expect(buildGoogleMapsEmbedUrl({ mapsUrl: 'vbscript:msgbox(1)' })).toBeNull()

    const safeFallback = parseGoogleMapsLocation({
      mapsUrl: 'javascript:alert(1)',
      venueName: 'Balai Kartini',
      address: 'Jakarta Selatan',
    })
    expect(safeFallback?.source).toBe('fallback')
    expect(safeFallback?.embedUrl).toBe(
      'https://maps.google.com/maps?q=Balai%20Kartini,%20Jakarta%20Selatan&z=15&output=embed',
    )
    expect(safeFallback?.externalUrl).toBe(
      'https://www.google.com/maps/search/?api=1&query=Balai%20Kartini,%20Jakarta%20Selatan',
    )
  })
})
