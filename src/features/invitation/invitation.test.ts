import { describe, expect, it } from 'vitest'
import { mapAlbumError } from '../album/albumApi'
import {
  ALL_TEMPLATE_IDS,
  buildGoogleMapsEmbedUrl,
  buildTemplatePurchaseWaUrl,
  buildWeddingIcsContent,
  DEFAULT_INCLUDED_TEMPLATE_IDS,
  DEFAULT_SECTION_ORDER,
  DEFAULT_TEMPLATE_CATALOG,
  formatIdrPrice,
  formatTableBadgeLabel,
  getEffectiveTemplateId,
  getOrderedCouple,
  getTemplateMeta,
  hydrateInvitationConfig,
  INVITATION_TEMPLATES,
  isDummyGiftAccount,
  isTemplateAllowed,
  isValidTemplateId,
  parseGoogleMapsLocation,
  parseVideoEmbedUrl,
  resolveDesktopBackdropUrls,
  resolveLiveEventDisplay,
  resolveSpouseFullName,
  resolveSpouseNickName,
  resolveTemplateAccess,
  resolveHeroMediaType,
  resolveTemplateId,
  resolveWaShareThumbnail,
  sanitizeAssetUrl,
  sanitizeExternalHttpUrl,
  sanitizeHeroVideoUrl,
  serializeInvitationConfig,
  syncInvitationConfigWithEvent,
  TEMPLATE_SHOWCASE_MEDIA,
  validateInvitationAgainstEntitlements,
  type InvitationEntitlements,
  type InvitationTemplateRequest,
} from './schema'
import {
  PALEMBANG_ABOVE_FOLD_ASSETS,
  predecodeImageUrls,
} from './preloadTemplate'
import {
  AMBIENT_KEN_BURNS_DURATION,
  CEREMONIAL_EASE,
  CEREMONIAL_EASE_CSS,
  CEREMONIAL_OBSERVER_OPTIONS,
  CEREMONIAL_TIERS,
  computeStory3dPose,
  computeStoryDeckOffset,
  COVER_ENTRANCE_DURATION,
  COVER_SEQUENCE_MS,
  CURTAIN_OPEN_MS,
  PALEMBANG_LAYER_DEPTH_MS,
  PREDECODE_MAX_WAIT_MS,
  SECTION_BEAT_MS,
} from './motion'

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

  it('menghidrasi couple.brideFirst (default false) & couple.showPhotos (default true) secara backward-compatible', () => {
    // Default untuk data kosong / lama (pre-Phase 5.2)
    const defaults = hydrateInvitationConfig({})
    expect(defaults.couple.brideFirst).toBe(false)
    expect(defaults.couple.showPhotos).toBe(true)

    const defaultOrder = getOrderedCouple(defaults.couple)
    expect(defaultOrder[0].role).toBe('groom')
    expect(defaultOrder[0].defaultRoleLabel).toBe('Mempelai Pria')
    expect(defaultOrder[1].role).toBe('bride')
    expect(defaultOrder[1].defaultRoleLabel).toBe('Mempelai Wanita')

    // Eksplisit wanita duluan & sembunyikan foto profil
    const custom = hydrateInvitationConfig({
      version: 2,
      couple: {
        brideFirst: true,
        showPhotos: false,
        bride: { shortName: 'Tasya', fullName: 'Tasya Amalia, S.E.' },
        groom: { shortName: 'Bambang', fullName: 'Bambang Santoso, S.T.' },
      },
    })
    expect(custom.couple.brideFirst).toBe(true)
    expect(custom.couple.showPhotos).toBe(false)

    const brideFirstOrder = getOrderedCouple(custom.couple)
    expect(brideFirstOrder[0].role).toBe('bride')
    expect(brideFirstOrder[0].person.shortName).toBe('Tasya')
    expect(brideFirstOrder[1].role).toBe('groom')
    expect(brideFirstOrder[1].person.shortName).toBe('Bambang')

    // Round-trip serialisasi menjaga kedua flag tetap utuh
    const rehydrated = hydrateInvitationConfig(serializeInvitationConfig(custom))
    expect(rehydrated.couple.brideFirst).toBe(true)
    expect(rehydrated.couple.showPhotos).toBe(false)
  })
})

describe('Token Gerak Seremonial Bersama (motion.ts)', () => {
  it('menyediakan kurva eksponensial, 3 jenjang tempo, dan stagger seremonial 180–240ms', () => {
    expect(CEREMONIAL_EASE).toEqual([0.19, 1, 0.22, 1])
    expect(CEREMONIAL_EASE_CSS).toBe('cubic-bezier(0.19, 1, 0.22, 1)')
    expect(COVER_ENTRANCE_DURATION).toBe(1.5)
    expect(CURTAIN_OPEN_MS).toBeGreaterThanOrEqual(950)
    expect(PREDECODE_MAX_WAIT_MS).toBeLessThanOrEqual(400)
    expect(CEREMONIAL_OBSERVER_OPTIONS).toEqual({
      rootMargin: '0px 0px -10% 0px',
      threshold: 0.12,
    })
    expect(AMBIENT_KEN_BURNS_DURATION).toBe(28)

    // 3 jenjang tempo seremonial
    expect(CEREMONIAL_TIERS.ornament.durationMs).toBeGreaterThanOrEqual(1400)
    expect(CEREMONIAL_TIERS.ornament.durationMs).toBeLessThanOrEqual(1700)
    expect(CEREMONIAL_TIERS.ornament.offsetY).toBe(18)
    expect(CEREMONIAL_TIERS.ornament.scale).toBe(1.03)

    expect(CEREMONIAL_TIERS.heading.durationMs).toBeGreaterThanOrEqual(1150)
    expect(CEREMONIAL_TIERS.heading.durationMs).toBeLessThanOrEqual(1350)
    expect(CEREMONIAL_TIERS.heading.offsetY).toBe(16)

    expect(CEREMONIAL_TIERS.detail.durationMs).toBeGreaterThanOrEqual(950)
    expect(CEREMONIAL_TIERS.detail.durationMs).toBeLessThanOrEqual(1100)
    expect(CEREMONIAL_TIERS.detail.offsetY).toBe(12)

    // Urutan beat-by-beat sampul (180–240ms antar-ketukan)
    expect(COVER_SEQUENCE_MS.media).toEqual({ delayMs: 0, durationMs: 1500 })
    expect(COVER_SEQUENCE_MS.ornament).toEqual({ delayMs: 220, durationMs: 1400 })
    expect(COVER_SEQUENCE_MS.eyebrow).toEqual({ delayMs: 420, durationMs: 1050 })
    expect(COVER_SEQUENCE_MS.title).toEqual({ delayMs: 620, durationMs: 1300 })
    expect(COVER_SEQUENCE_MS.guestCard).toEqual({ delayMs: 860, durationMs: 1050 })
    expect(COVER_SEQUENCE_MS.cta).toEqual({ delayMs: 1080, durationMs: 1000 })

    // Kedalaman 3 lapis Palembang Royal Papercut tepat 180ms per lapis
    expect(
      PALEMBANG_LAYER_DEPTH_MS.middleMotif.delayMs - PALEMBANG_LAYER_DEPTH_MS.outerArch.delayMs,
    ).toBe(180)
    expect(
      PALEMBANG_LAYER_DEPTH_MS.innerFrame.delayMs - PALEMBANG_LAYER_DEPTH_MS.middleMotif.delayMs,
    ).toBe(180)

    // Ketukan modular seksi konten 160–220ms
    expect(SECTION_BEAT_MS.heading - SECTION_BEAT_MS.ornament).toBeGreaterThanOrEqual(160)
    expect(SECTION_BEAT_MS.heading - SECTION_BEAT_MS.ornament).toBeLessThanOrEqual(220)
    expect(SECTION_BEAT_MS.content - SECTION_BEAT_MS.heading).toBeGreaterThanOrEqual(160)
    expect(SECTION_BEAT_MS.content - SECTION_BEAT_MS.heading).toBeLessThanOrEqual(220)
  })

  it('menyediakan daftar aset di atas lipatan Palembang dan predecodeImageUrls yang aman tanpa blokir', async () => {
    expect(PALEMBANG_ABOVE_FOLD_ASSETS.length).toBeGreaterThanOrEqual(8)
    await expect(predecodeImageUrls([], 50)).resolves.toBeUndefined()
    await expect(predecodeImageUrls(['', null, undefined, 'javascript:alert(1)'], 50)).resolves.toBeUndefined()
  })
})

describe('Katalog Tema Per-Harga, Estetika, Fallback sage-botanika, & Entitlements', () => {
  const defaultIncludedEntitlements: InvitationEntitlements = {
    allowedTemplates: [...DEFAULT_INCLUDED_TEMPLATE_IDS],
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

  it('menandai estetika & harga bawaan: Ivory & Keraton termasuk, Palembang Rp 250.000', () => {
    expect(INVITATION_TEMPLATES).toHaveLength(3)
    expect(DEFAULT_INCLUDED_TEMPLATE_IDS).toEqual(['ivory-editorial', 'keraton-noir-25d'])
    expect(ALL_TEMPLATE_IDS).toEqual([
      'ivory-editorial',
      'keraton-noir-25d',
      'palembang-papercut',
    ])

    const ivory = getTemplateMeta('ivory-editorial')
    const keraton = getTemplateMeta('keraton-noir-25d')
    const palembang = getTemplateMeta('palembang-papercut')

    expect(ivory.name).toBe('Ivory Editorial')
    expect(ivory.craftTag).toBe('Editorial')
    expect(ivory.defaultPriceIdr).toBe(0)
    expect(ivory.defaultIncluded).toBe(true)

    expect(keraton.name).toBe('Keraton Royal')
    expect(keraton.craftTag).toBe('Obsidian Sinematik')
    expect(keraton.defaultPriceIdr).toBe(0)
    expect(keraton.defaultIncluded).toBe(true)

    expect(palembang.name).toBe('Palembang Royal Papercut')
    expect(palembang.craftTag).toBe('Adat Palembang 2.5D')
    expect(palembang.defaultPriceIdr).toBe(250000)
    expect(palembang.defaultIncluded).toBe(false)
    expect(palembang.defaultAccent).toBe('#C9A25B')
    expect(palembang.accentPresets.map((p) => p.hex)).toEqual([
      '#C9A25B',
      '#5E1F22',
      '#8C6239',
      '#24473A',
    ])
    expect(isValidTemplateId('palembang-papercut')).toBe(true)

    expect(isTemplateAllowed('ivory-editorial', defaultIncludedEntitlements.allowedTemplates)).toBe(
      true,
    )
    expect(isTemplateAllowed('keraton-noir-25d', defaultIncludedEntitlements.allowedTemplates)).toBe(
      true,
    )
    expect(
      isTemplateAllowed('palembang-papercut', defaultIncludedEntitlements.allowedTemplates),
    ).toBe(false)
    expect(isTemplateAllowed('palembang-papercut', expandedEntitlements.allowedTemplates)).toBe(
      true,
    )
  })

  it('mengunci publikasi palembang-papercut sebelum dibeli dan membukanya setelah disetujui', () => {
    const cfg = hydrateInvitationConfig({}, { templateId: 'palembang-papercut' })
    expect(cfg.style.accentColor).toBe('#C9A25B')

    const lockedDefault = validateInvitationAgainstEntitlements({
      templateId: 'palembang-papercut',
      config: cfg,
      entitlements: defaultIncludedEntitlements,
    })
    expect(lockedDefault.ok).toBe(false)
    if (!lockedDefault.ok) expect(lockedDefault.code).toBe('TEMPLATE_LOCKED')

    expect(
      getEffectiveTemplateId('palembang-papercut', defaultIncludedEntitlements.allowedTemplates),
    ).toBe('ivory-editorial')

    const unlockedAfterApproval = validateInvitationAgainstEntitlements({
      templateId: 'palembang-papercut',
      config: cfg,
      entitlements: expandedEntitlements,
    })
    expect(unlockedAfterApproval.ok).toBe(true)
    expect(getEffectiveTemplateId('palembang-papercut', expandedEntitlements.allowedTemplates)).toBe(
      'palembang-papercut',
    )
  })

  it('memetakan template pensiun sage-botanika secara aman ke ivory-editorial tanpa galat', () => {
    expect(isValidTemplateId('sage-botanika')).toBe(false)
    expect(resolveTemplateId('sage-botanika')).toBe('ivory-editorial')
    expect(resolveTemplateId('unknown-legacy')).toBe('ivory-editorial')
    expect(getTemplateMeta('sage-botanika').id).toBe('ivory-editorial')

    expect(getEffectiveTemplateId('sage-botanika', defaultIncludedEntitlements.allowedTemplates)).toBe(
      'ivory-editorial',
    )
    expect(getEffectiveTemplateId('sage-botanika', ['keraton-noir-25d', 'ivory-editorial'])).toBe(
      'ivory-editorial',
    )
    expect(getEffectiveTemplateId('keraton-noir-25d', ivoryOnlyEntitlements.allowedTemplates)).toBe(
      'ivory-editorial',
    )
    expect(
      getEffectiveTemplateId('keraton-noir-25d', defaultIncludedEntitlements.allowedTemplates),
    ).toBe('keraton-noir-25d')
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
      entitlements: defaultIncludedEntitlements,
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
      entitlements: defaultIncludedEntitlements,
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
      entitlements: { ...defaultIncludedEntitlements, videoMode: 'none' },
    })
    expect(blockedWhenNone.ok).toBe(false)
  })
})

describe('Sinkronisasi Langsung Nama & Tanggal Acara Admin -> Undangan Digital', () => {
  it('memperbarui tanggal sampul, hitung mundur (menjaga jam), dan jadwal saat events.date berubah', () => {
    // 1. Konfigurasi awal tersimpan saat tanggal acara 2026-05-24 pukul 10:30 WIB
    const initial = hydrateInvitationConfig(
      {
        version: 2,
        countdown: { targetIso: '2026-05-24T10:30:00+07:00' },
      },
      {
        eventName: 'Resepsi Rina & Dimas',
        eventDate: '2026-05-24',
      },
    )
    const savedV2 = serializeInvitationConfig(initial)
    expect(savedV2.eventDate).toContain('24 Mei 2026')

    // 2. Admin mengubah tanggal acara menjadi 2026-08-15 dan nama menjadi "Pernikahan Rina & Dimas"
    const synced = syncInvitationConfigWithEvent(savedV2, {
      prevEventName: 'Resepsi Rina & Dimas',
      prevEventDate: '2026-05-24',
      nextEventName: 'Pernikahan Rina & Dimas',
      nextEventDate: '2026-08-15',
    })

    const hydratedAfter = hydrateInvitationConfig(synced, {
      eventName: 'Pernikahan Rina & Dimas',
      eventDate: '2026-08-15',
    })

    expect(hydratedAfter.cover.title).toBe('Pernikahan Rina & Dimas')
    expect(hydratedAfter.cover.dateLabel).toBe('Sabtu, 15 Agustus 2026')
    expect(hydratedAfter.countdown.targetIso).toBe('2026-08-15T10:30:00+07:00')
    expect(hydratedAfter.countdown.calendarTitle).toBe('Pernikahan Pernikahan Rina & Dimas')
    expect(hydratedAfter.schedules.akad.dateLabel).toBe('Sabtu, 15 Agustus 2026')
    expect(hydratedAfter.schedules.resepsi.dateLabel).toBe('Sabtu, 15 Agustus 2026')
    expect(hydratedAfter.sync.syncedEventDate).toBe('2026-08-15')
    expect(hydratedAfter.sync.customCoverDate).toBe(false)
    expect(hydratedAfter.sync.customCoverTitle).toBe(false)

    // 3. Quick QR & Layar Sapa juga langsung menampilkan data live
    const liveDisplay = resolveLiveEventDisplay({
      eventName: 'Pernikahan Rina & Dimas',
      eventDate: '2026-08-15',
      invitationConfig: synced,
    })
    expect(liveDisplay.coupleNames).toBe('Pernikahan Rina & Dimas')
    expect(liveDisplay.eventDateLabel).toBe('Sabtu, 15 Agustus 2026')
  })

  it('menyinkronkan konfigurasi v1 lama (snapshot awal) secara otomatis saat tanggal/nama live berubah', () => {
    const staleV1 = {
      coupleNames: 'Acara Lama A & B',
      eventDate: 'Minggu, 24 Mei 2026',
      venueName: 'Hotel Aryaduta',
    }

    const hydratedLive = hydrateInvitationConfig(staleV1, {
      eventName: 'Resepsi Baru A & B',
      eventDate: '2026-10-10',
    })

    expect(hydratedLive.cover.title).toBe('Resepsi Baru A & B')
    expect(hydratedLive.cover.dateLabel).toBe('Sabtu, 10 Oktober 2026')
    expect(hydratedLive.countdown.targetIso).toBe('2026-10-10T09:00:00+07:00')
    expect(hydratedLive.schedules.akad.dateLabel).toBe('Sabtu, 10 Oktober 2026')
    expect(hydratedLive.schedules.resepsi.dateLabel).toBe('Sabtu, 10 Oktober 2026')
    expect(hydratedLive.schedules.resepsi.venueName).toBe('Hotel Aryaduta')
  })

  it('mempertahankan override manual pengguna ketika tanggal/nama acara diubah di Admin', () => {
    const customConfig = serializeInvitationConfig(
      hydrateInvitationConfig(
        {
          version: 2,
          cover: {
            title: 'The Wedding of Dinda & Raka',
            dateLabel: '14–15 Agustus 2026 (2 Hari)',
          },
          countdown: {
            targetIso: '2026-08-14T08:00:00+07:00',
          },
          sync: {
            syncedEventDate: '2026-08-15',
            syncedEventName: 'Resepsi Dinda & Raka',
            customCoverTitle: true,
            customCoverDate: true,
            customCountdownTarget: true,
            customAkadDate: false,
            customResepsiDate: false,
          },
        },
        {
          eventName: 'Resepsi Dinda & Raka',
          eventDate: '2026-08-15',
        },
      ),
    )

    const synced = syncInvitationConfigWithEvent(customConfig, {
      prevEventName: 'Resepsi Dinda & Raka',
      prevEventDate: '2026-08-15',
      nextEventName: 'Resepsi Keluarga Besar Dinda & Raka',
      nextEventDate: '2026-09-20',
    })

    const hydrated = hydrateInvitationConfig(synced, {
      eventName: 'Resepsi Keluarga Besar Dinda & Raka',
      eventDate: '2026-09-20',
    })

    // Override manual tetap utuh
    expect(hydrated.cover.title).toBe('The Wedding of Dinda & Raka')
    expect(hydrated.cover.dateLabel).toBe('14–15 Agustus 2026 (2 Hari)')
    expect(hydrated.countdown.targetIso).toBe('2026-08-14T08:00:00+07:00')
    // Jadwal yang tidak di-override tetap ikut tersinkron ke 20 September 2026
    expect(hydrated.schedules.akad.dateLabel).toBe('Minggu, 20 September 2026')
    expect(hydrated.schedules.resepsi.dateLabel).toBe('Minggu, 20 September 2026')
  })
})

describe('Katalog Harga Per-Tema, Status Permintaan Pembelian & Tautan WhatsApp', () => {
  const samplePendingReq: InvitationTemplateRequest = {
    id: 'req-1',
    tenantId: 'tn-1',
    eventId: 'ev-1',
    templateId: 'palembang-papercut',
    requestedPriceIdr: 250000,
    requesterRole: 'admin',
    requesterNote: 'Mohon aktivasi sebelum Jumat',
    status: 'pending',
    reviewedAt: null,
    createdAt: '2026-12-28T10:00:00.000Z',
  }

  it('memformat harga Rupiah dan menyelesaikan status included / owned / locked / pending', () => {
    expect(formatIdrPrice(0)).toBe('Termasuk')
    expect(formatIdrPrice(250000)).toBe('Rp 250.000')
    expect(formatIdrPrice(1250000)).toBe('Rp 1.250.000')

    // 1. Termasuk bawaan
    const ivoryIncluded = resolveTemplateAccess({
      templateId: 'ivory-editorial',
      allowedTemplates: DEFAULT_INCLUDED_TEMPLATE_IDS,
      catalog: DEFAULT_TEMPLATE_CATALOG,
    })
    expect(ivoryIncluded.status).toBe('included')
    expect(ivoryIncluded.unlocked).toBe(true)
    expect(ivoryIncluded.formattedPrice).toBe('Termasuk')

    // 2. Terkunci berbayar
    const palembangLocked = resolveTemplateAccess({
      templateId: 'palembang-papercut',
      allowedTemplates: DEFAULT_INCLUDED_TEMPLATE_IDS,
      catalog: DEFAULT_TEMPLATE_CATALOG,
      requests: [],
    })
    expect(palembangLocked.status).toBe('locked')
    expect(palembangLocked.unlocked).toBe(false)
    expect(palembangLocked.priceIdr).toBe(250000)
    expect(palembangLocked.formattedPrice).toBe('Rp 250.000')

    // 3. Menunggu persetujuan
    const palembangPending = resolveTemplateAccess({
      templateId: 'palembang-papercut',
      allowedTemplates: DEFAULT_INCLUDED_TEMPLATE_IDS,
      catalog: DEFAULT_TEMPLATE_CATALOG,
      requests: [samplePendingReq],
    })
    expect(palembangPending.status).toBe('pending')
    expect(palembangPending.unlocked).toBe(false)
    expect(palembangPending.latestRequest?.id).toBe('req-1')

    // 4. Dimiliki setelah Superadmin menyetujui
    const palembangOwned = resolveTemplateAccess({
      templateId: 'palembang-papercut',
      allowedTemplates: [...ALL_TEMPLATE_IDS],
      catalog: DEFAULT_TEMPLATE_CATALOG,
      requests: [{ ...samplePendingReq, status: 'approved' }],
    })
    expect(palembangOwned.status).toBe('owned')
    expect(palembangOwned.unlocked).toBe(true)

    // 5. Ditolak -> kembali ke locked agar bisa diajukan ulang
    const palembangRejected = resolveTemplateAccess({
      templateId: 'palembang-papercut',
      allowedTemplates: DEFAULT_INCLUDED_TEMPLATE_IDS,
      catalog: DEFAULT_TEMPLATE_CATALOG,
      requests: [{ ...samplePendingReq, status: 'rejected' }],
    })
    expect(palembangRejected.status).toBe('locked')
    expect(palembangRejected.latestRequest?.status).toBe('rejected')
  })

  it('menyusun tautan WhatsApp konfirmasi pembelian yang valid dan menolak nomor kosong', () => {
    const waUrl = buildTemplatePurchaseWaUrl({
      whatsappNumber: '0812-3456-7890',
      eventName: 'Resepsi Shefa & Adel',
      templateName: 'Palembang Royal Papercut',
      priceIdr: 250000,
      note: 'Aktifkan untuk acara bulan depan',
    })
    expect(waUrl).not.toBeNull()
    expect(waUrl).toMatch(/^https:\/\/wa\.me\/6281234567890\?text=/)
    const decoded = decodeURIComponent(waUrl!.split('?text=')[1])
    expect(decoded).toContain('Resepsi Shefa & Adel')
    expect(decoded).toContain('Palembang Royal Papercut')
    expect(decoded).toContain('Rp 250.000')
    expect(decoded).toContain('Aktifkan untuk acara bulan depan')

    expect(
      buildTemplatePurchaseWaUrl({
        whatsappNumber: '',
        eventName: 'Test',
        templateName: 'Palembang Royal Papercut',
        priceIdr: 250000,
      }),
    ).toBeNull()
    expect(
      buildTemplatePurchaseWaUrl({
        whatsappNumber: '12345',
        eventName: 'Test',
        templateName: 'Palembang Royal Papercut',
        priceIdr: 250000,
      }),
    ).toBeNull()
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
      '/placeholder-bride-photo/lanscape-1.webp',
    ])

    expect(resolveDesktopBackdropUrls(emptyCfg, 'keraton-noir-25d')).toEqual([
      TEMPLATE_SHOWCASE_MEDIA['keraton-noir-25d'].desktopBackdrop,
    ])
    expect(resolveDesktopBackdropUrls(emptyCfg, 'keraton-noir-25d')).toEqual([
      '/placeholder-bride-photo/lanscape-3.webp',
    ])

    expect(resolveDesktopBackdropUrls(emptyCfg, 'sage-botanika')).toEqual([
      '/placeholder-bride-photo/lanscape-1.webp',
    ])
  })

  it('memakai foto pasangan / galeri / fallback fotografi untuk palembang-papercut (tanpa ilustrasi panorama)', () => {
    const emptyCfg = hydrateInvitationConfig({})
    expect(resolveDesktopBackdropUrls(emptyCfg, 'palembang-papercut')).toEqual([
      '/placeholder-bride-photo/lanscape-3.webp',
    ])
    expect(TEMPLATE_SHOWCASE_MEDIA['palembang-papercut'].desktopBackdrop).toBe(
      '/placeholder-bride-photo/lanscape-3.webp',
    )
    expect(TEMPLATE_SHOWCASE_MEDIA['palembang-papercut'].hero).toBe(
      '/placeholder-bride-photo/potrait-4.webp',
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

describe('Video Latar Ambient Sampul (heroMediaType, heroVideoUrl & fallback poster)', () => {
  it('menghidrasi default backward-compatible: foto, URL kosong, putar di desktop aktif', () => {
    const cfg = hydrateInvitationConfig({}, { eventName: 'Rani & Dimas', eventDate: '2026-06-06' })
    expect(cfg.cover.heroMediaType).toBe('photo')
    expect(cfg.cover.heroVideoUrl).toBe('')
    expect(cfg.cover.useVideoOnDesktopStage).toBe(true)
  })

  it('mempertahankan heroMediaType video dan URL .mp4/.webm https yang valid', () => {
    const cfg = hydrateInvitationConfig(
      {
        version: 2,
        cover: {
          heroMediaType: 'video',
          heroVideoUrl: 'https://cdn.nero.id/hero/ambient.mp4',
          heroPhotoUrl: 'https://cdn.nero.id/hero/poster.webp',
          useVideoOnDesktopStage: false,
        },
      },
      { eventName: 'Rani & Dimas' },
    )
    expect(cfg.cover.heroMediaType).toBe('video')
    expect(cfg.cover.heroVideoUrl).toBe('https://cdn.nero.id/hero/ambient.mp4')
    expect(cfg.cover.useVideoOnDesktopStage).toBe(false)
    // Foto poster tetap dipertahankan sebagai frame instan & fallback video.
    expect(cfg.cover.heroPhotoUrl).toBe('https://cdn.nero.id/hero/poster.webp')
  })

  it('menyimpan KOSONG untuk tautan YouTube/Vimeo atau skema berbahaya saat diserialisasi', () => {
    const base = hydrateInvitationConfig({}, { eventName: 'Rani & Dimas' })
    const serialized = serializeInvitationConfig({
      ...base,
      cover: {
        ...base.cover,
        heroMediaType: 'video',
        heroVideoUrl: 'javascript:alert(1)//.mp4',
      },
    })
    const cover = serialized.cover as { heroVideoUrl?: string; heroMediaType?: string } | undefined
    expect(cover?.heroVideoUrl).toBe('')
    // Tautan YouTube (halaman, bukan berkas langsung) juga tidak boleh masuk ke <video>.
    expect(sanitizeHeroVideoUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ')).toBeNull()
  })

  it('menyaring URL video latar: izinkan https .mp4/.webm, tolak skema & ekstensi lain', () => {
    expect(sanitizeHeroVideoUrl('https://cdn.nero.id/clip.webm')).toBe('https://cdn.nero.id/clip.webm')
    expect(sanitizeHeroVideoUrl('https://cdn.nero.id/clip.mp4?sig=abc')).toBe(
      'https://cdn.nero.id/clip.mp4?sig=abc',
    )
    expect(sanitizeHeroVideoUrl('/templates/demo/hero.mp4')).toBe('/templates/demo/hero.mp4')
    expect(sanitizeHeroVideoUrl('http://cdn.nero.id/clip.mp4')).toBeNull()
    expect(sanitizeHeroVideoUrl('javascript:alert(1).mp4')).toBeNull()
    expect(sanitizeHeroVideoUrl('data:video/mp4;base64,AAAA.mp4')).toBeNull()
    expect(sanitizeHeroVideoUrl('https://cdn.nero.id/image.webp')).toBeNull()
    expect(sanitizeHeroVideoUrl('https://evil.example//clip.mp4')).not.toBeNull()
    expect(sanitizeHeroVideoUrl('//evil.example/clip.mp4')).toBeNull()
    expect(sanitizeHeroVideoUrl('')).toBeNull()
  })

  it('resolveHeroMediaType menjaga data lama: URL video valid tanpa mediaType menjadi video', () => {
    expect(resolveHeroMediaType(undefined, 'https://cdn.nero.id/clip.mp4')).toBe('video')
    expect(resolveHeroMediaType(undefined, 'https://cdn.nero.id/photo.webp')).toBe('photo')
    expect(resolveHeroMediaType('photo', 'https://cdn.nero.id/clip.mp4')).toBe('photo')
    expect(resolveHeroMediaType('video', '')).toBe('video')
    expect(resolveHeroMediaType('unknown', '')).toBe('photo')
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

describe('Palembang 3D Fanned Card-Stack Carousel Math', () => {
  it('menghitung offset melingkar simetris untuk 3 dan 5 kartu kisah', () => {
    expect([0, 1, 2].map((i) => computeStoryDeckOffset(i, 0, 3))).toEqual([0, 1, -1])
    expect([0, 1, 2].map((i) => computeStoryDeckOffset(i, 1, 3))).toEqual([-1, 0, 1])
    expect([0, 1, 2, 3, 4].map((i) => computeStoryDeckOffset(i, 0, 5))).toEqual([0, 1, 2, -2, -1])
    expect([0, 1].map((i) => computeStoryDeckOffset(i, 0, 2))).toEqual([0, 1])
  })

  it('menghasilkan pose kipas 3D berlapis (center tegak, ±1 dan ±2 miring menyembul) & aman reduced-motion', () => {
    const center = computeStory3dPose(0, false)
    expect(center).toEqual({
      x: '0%',
      y: 0,
      scale: 1,
      rotate: 0,
      rotateY: 0,
      opacity: 1,
      zIndex: 30,
      visible: true,
    })

    const left = computeStory3dPose(-1, false)
    const right = computeStory3dPose(1, false)
    expect(left.rotate).toBeLessThan(0)
    expect(right.rotate).toBeGreaterThan(0)
    expect(left.rotate).toBe(-right.rotate)
    expect(left.rotateY).toBe(-right.rotateY)
    expect(left.zIndex).toBe(20)
    expect(right.zIndex).toBe(20)
    expect(left.visible).toBe(true)

    const outer = computeStory3dPose(2, false)
    expect(outer.zIndex).toBe(10)
    expect(outer.visible).toBe(true)
    expect(outer.scale).toBeLessThan(right.scale)

    const hidden = computeStory3dPose(3, false)
    expect(hidden.visible).toBe(false)
    expect(hidden.opacity).toBe(0)

    const reducedNeighbor = computeStory3dPose(1, true)
    expect(reducedNeighbor.rotate).toBe(0)
    expect(reducedNeighbor.rotateY).toBe(0)
    expect(reducedNeighbor.y).toBe(0)
  })
})

describe('Default Tanda Kasih & Ucapan', () => {
  it('menyediakan rekening contoh yang jelas (1111111111 & 2222222222) dan menampilkan seksi gift & wishes secara bawaan', () => {
    const cfg = hydrateInvitationConfig({}, { eventName: 'Resepsi Adi & Suci' })
    const giftSec = cfg.sections.find((s) => s.id === 'gift')
    const wishesSec = cfg.sections.find((s) => s.id === 'wishes')
    expect(giftSec?.visible).toBe(true)
    expect(wishesSec?.visible).toBe(true)
    expect(cfg.gift.accounts).toHaveLength(2)
    expect(cfg.gift.accounts[0]?.accountNumber).toBe('1111111111')
    expect(cfg.gift.accounts[1]?.accountNumber).toBe('2222222222')
    expect(cfg.gift.accounts.every((a) => isDummyGiftAccount(a))).toBe(true)
    expect(isDummyGiftAccount({ id: 'real-1', accountNumber: '8823456789' })).toBe(false)
  })
})

describe('waShareThumbnailUrl schema', () => {
  it('menghidrasi dan serialisasi thumbnail kustom & ukuran byte tanpa merusak config lama', () => {
    const empty = hydrateInvitationConfig({})
    expect(empty.waShareThumbnailUrl).toBe('')
    expect(empty.waShareThumbnailBytes).toBeUndefined()
    const hydrated = hydrateInvitationConfig({
      waShareThumbnailUrl: 'https://cdn.example.com/wa-thumb.jpg',
      waShareThumbnailBytes: 142_300,
    })
    expect(hydrated.waShareThumbnailUrl).toBe('https://cdn.example.com/wa-thumb.jpg')
    expect(hydrated.waShareThumbnailBytes).toBe(142_300)
    const serialized = serializeInvitationConfig(hydrated)
    expect(serialized.waShareThumbnailUrl).toBe('https://cdn.example.com/wa-thumb.jpg')
    expect(serialized.waShareThumbnailBytes).toBe(142_300)
    const resolved = resolveWaShareThumbnail(serialized, {
      origin: 'https://adi-suci.bynero.com',
      templateId: 'ivory-editorial',
    })
    expect(resolved.source).toBe('custom')
    expect(resolved.absoluteUrl).toBe('https://cdn.example.com/wa-thumb.jpg')
  })
})
