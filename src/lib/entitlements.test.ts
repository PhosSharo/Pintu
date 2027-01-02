import { describe, expect, it } from 'vitest'
import {
  BUILT_IN_PACKAGE_PRESETS,
  PACKAGE_PRESETS,
  PACKAGE_PRESET_META,
  canAccessThemeTier,
  canAddInvitationAsset,
  canUseAlbum,
  canUseDigitalGift,
  canUseGuestbook,
  canUseInvitation,
  canUseSeating,
  canUseWelcomeScreen,
  countInvitationAssets,
  detectMatchingPreset,
  formatCoupleActivePreview,
  getActiveModuleChips,
  getPresetEntitlements,
  getSuggestedRetentionDays,
  isGuestbookOnly,
  isInvitationOnly,
  normalizeEntitlements,
  remainingInvitationAssets,
  resolveEventEntitlements,
  resolveEventPackagePreset,
  summarizeEntitlements,
  type EventEntitlements,
} from './entitlements'
import {
  INVITATION_TEMPLATES,
  TEMPLATE_TIERS,
  canAccessTemplateByTier,
  getAllowedTemplatesForTier,
  hydrateInvitationConfig,
  validateInvitationAgainstEntitlements,
} from '../features/invitation/schema'
import { resolveDomainRoute } from './domainRouter'

describe('NERO Package Presets & Granular Entitlements', () => {
  describe('built-in package presets', () => {
    it('defines all 5 built-in presets with exact module flags, asset caps, and retention cycles', () => {
      expect(BUILT_IN_PACKAGE_PRESETS).toEqual([
        'invitation_lite',
        'invitation_signature',
        'invitation_exclusive',
        'guestbook_only',
        'full_suite',
      ])

      expect(PACKAGE_PRESETS.invitation_lite).toEqual({
        invitation: true,
        guestbook: false,
        album: false,
        theme_tier: 'standard',
        max_assets: 75,
        digital_gift: false,
        seating: false,
        welcome_screen: false,
      })
      expect(PACKAGE_PRESET_META.invitation_lite.suggestedRetentionDays).toBe(120)

      expect(PACKAGE_PRESETS.invitation_signature).toEqual({
        invitation: true,
        guestbook: false,
        album: false,
        theme_tier: 'signature',
        max_assets: 75,
        digital_gift: true,
        seating: false,
        welcome_screen: false,
      })
      expect(PACKAGE_PRESET_META.invitation_signature.suggestedRetentionDays).toBe(120)

      expect(PACKAGE_PRESETS.invitation_exclusive).toEqual({
        invitation: true,
        guestbook: false,
        album: true,
        theme_tier: 'exclusive',
        max_assets: null,
        digital_gift: true,
        seating: false,
        welcome_screen: false,
      })
      expect(PACKAGE_PRESET_META.invitation_exclusive.suggestedRetentionDays).toBe(365)

      expect(PACKAGE_PRESETS.guestbook_only).toEqual({
        invitation: false,
        guestbook: true,
        album: false,
        theme_tier: 'standard',
        max_assets: 0,
        digital_gift: false,
        seating: true,
        welcome_screen: true,
      })
      expect(PACKAGE_PRESET_META.guestbook_only.suggestedRetentionDays).toBe(120)

      expect(PACKAGE_PRESETS.full_suite).toEqual({
        invitation: true,
        guestbook: true,
        album: true,
        theme_tier: 'exclusive',
        max_assets: null,
        digital_gift: true,
        seating: true,
        welcome_screen: true,
      })
      expect(PACKAGE_PRESET_META.full_suite.suggestedRetentionDays).toBe(365)
    })

    it('returns suggested retention days for presets and custom entitlements', () => {
      expect(getSuggestedRetentionDays('invitation_lite')).toBe(120)
      expect(getSuggestedRetentionDays('invitation_signature')).toBe(120)
      expect(getSuggestedRetentionDays('guestbook_only')).toBe(120)
      expect(getSuggestedRetentionDays('invitation_exclusive')).toBe(365)
      expect(getSuggestedRetentionDays('full_suite')).toBe(365)

      expect(
        getSuggestedRetentionDays('custom', {
          ...getPresetEntitlements('invitation_lite'),
          digital_gift: true,
        }),
      ).toBe(120)
      expect(
        getSuggestedRetentionDays('custom', {
          ...getPresetEntitlements('invitation_signature'),
          album: true,
        }),
      ).toBe(365)
    })
  })

  describe('theme tier hierarchy & template registry tagging', () => {
    it('enforces exclusive >= signature >= standard', () => {
      expect(canAccessThemeTier('standard', 'standard')).toBe(true)
      expect(canAccessThemeTier('standard', 'signature')).toBe(false)
      expect(canAccessThemeTier('standard', 'exclusive')).toBe(false)

      expect(canAccessThemeTier('signature', 'standard')).toBe(true)
      expect(canAccessThemeTier('signature', 'signature')).toBe(true)
      expect(canAccessThemeTier('signature', 'exclusive')).toBe(false)

      expect(canAccessThemeTier('exclusive', 'standard')).toBe(true)
      expect(canAccessThemeTier('exclusive', 'signature')).toBe(true)
      expect(canAccessThemeTier('exclusive', 'exclusive')).toBe(true)
    })

    it('tags every template in the central registry and resolves allowed templates per tier', () => {
      for (const tpl of INVITATION_TEMPLATES) {
        expect(tpl.tier).toBe(TEMPLATE_TIERS[tpl.id])
      }

      expect(getAllowedTemplatesForTier('standard')).toEqual(['ivory-editorial'])
      expect(getAllowedTemplatesForTier('signature')).toEqual([
        'ivory-editorial',
        'keraton-noir-25d',
      ])
      expect(getAllowedTemplatesForTier('exclusive')).toEqual([
        'ivory-editorial',
        'keraton-noir-25d',
        'palembang-papercut',
      ])

      expect(canAccessTemplateByTier('standard', 'ivory-editorial')).toBe(true)
      expect(canAccessTemplateByTier('standard', 'keraton-noir-25d')).toBe(false)
      expect(canAccessTemplateByTier('signature', 'keraton-noir-25d')).toBe(true)
      expect(canAccessTemplateByTier('signature', 'palembang-papercut')).toBe(false)
      expect(canAccessTemplateByTier('exclusive', 'palembang-papercut')).toBe(true)
    })

    it('validates Studio saves against theme tier and max_assets while keeping video/music unlocked', () => {
      const liteEnt = getPresetEntitlements('invitation_lite')
      const baseCfg = hydrateInvitationConfig({}, { eventName: 'Raka & Adinda' })

      // Locked Signature theme rejected on Lite
      const lockedRes = validateInvitationAgainstEntitlements({
        templateId: 'keraton-noir-25d',
        config: baseCfg,
        entitlements: {
          allowedTemplates: ['ivory-editorial'],
          maxInvitationPhotos: 75,
          maxAlbumPhotos: 0,
          videoMode: 'embed_and_upload',
        },
        eventEntitlements: liteEnt,
      })
      expect(lockedRes.ok).toBe(false)

      // Video upload + Custom Music allowed on Lite when using Standard theme
      const mediaCfg = {
        ...baseCfg,
        video: {
          ...baseCfg.video,
          mode: 'upload' as const,
          uploadedUrl: 'https://cdn.neromoments.com/video/prewed.mp4',
        },
        music: {
          ...baseCfg.music,
          enabled: true,
          audioUrl: 'https://cdn.neromoments.com/audio/canon.mp3',
        },
      }
      const allowedMediaRes = validateInvitationAgainstEntitlements({
        templateId: 'ivory-editorial',
        config: mediaCfg,
        entitlements: {
          allowedTemplates: ['ivory-editorial'],
          maxInvitationPhotos: 75,
          maxAlbumPhotos: 0,
          videoMode: 'embed_and_upload',
        },
        eventEntitlements: liteEnt,
      })
      expect(allowedMediaRes.ok).toBe(true)

      // Over 75 assets blocked on Lite / Signature
      const overCapCfg = {
        ...baseCfg,
        gallery: {
          ...baseCfg.gallery,
          photos: Array.from({ length: 76 }, (_, idx) => ({
            id: `p-${idx}`,
            url: `https://cdn.neromoments.com/gallery/photo-${idx}.webp`,
            caption: '',
          })),
        },
      }
      const overCapLite = validateInvitationAgainstEntitlements({
        templateId: 'ivory-editorial',
        config: overCapCfg,
        entitlements: {
          allowedTemplates: ['ivory-editorial'],
          maxInvitationPhotos: 75,
          maxAlbumPhotos: 0,
          videoMode: 'embed_and_upload',
        },
        eventEntitlements: liteEnt,
      })
      expect(overCapLite.ok).toBe(false)

      // Unlimited assets allowed on Exclusive
      const exclusiveOk = validateInvitationAgainstEntitlements({
        templateId: 'palembang-papercut',
        config: overCapCfg,
        entitlements: {
          allowedTemplates: ['ivory-editorial', 'keraton-noir-25d', 'palembang-papercut'],
          maxInvitationPhotos: 9999,
          maxAlbumPhotos: 1000,
          videoMode: 'embed_and_upload',
        },
        eventEntitlements: getPresetEntitlements('invitation_exclusive'),
      })
      expect(exclusiveOk.ok).toBe(true)
    })
  })

  describe('custom add-on detection (detectMatchingPreset)', () => {
    it('detects every built-in preset cleanly', () => {
      for (const preset of BUILT_IN_PACKAGE_PRESETS) {
        expect(detectMatchingPreset(getPresetEntitlements(preset))).toBe(preset)
      }
    })

    it('switches to custom when toggling any add-on or limit and snaps back when reverted', () => {
      const litePlusGift: EventEntitlements = {
        ...getPresetEntitlements('invitation_lite'),
        digital_gift: true,
      }
      expect(detectMatchingPreset(litePlusGift)).toBe('custom')
      expect(detectMatchingPreset({ ...litePlusGift, digital_gift: false })).toBe('invitation_lite')

      const sigPlusAlbum: EventEntitlements = {
        ...getPresetEntitlements('invitation_signature'),
        album: true,
      }
      expect(detectMatchingPreset(sigPlusAlbum)).toBe('custom')

      const sigCustomCap: EventEntitlements = {
        ...getPresetEntitlements('invitation_signature'),
        max_assets: 120,
      }
      expect(detectMatchingPreset(sigCustomCap)).toBe('custom')

      const fullSuiteWithoutSeating: EventEntitlements = {
        ...getPresetEntitlements('full_suite'),
        seating: false,
      }
      expect(detectMatchingPreset(fullSuiteWithoutSeating)).toBe('custom')
      expect(detectMatchingPreset({ ...fullSuiteWithoutSeating, seating: true })).toBe('full_suite')

      const guestbookWithoutWelcome: EventEntitlements = {
        ...getPresetEntitlements('guestbook_only'),
        welcome_screen: false,
      }
      expect(detectMatchingPreset(guestbookWithoutWelcome)).toBe('custom')
    })

    it('normalizes inactive sub-capabilities when parent module is disabled', () => {
      const dirtyLite = normalizeEntitlements({
        ...getPresetEntitlements('invitation_lite'),
        seating: true,
        welcome_screen: true,
      })
      expect(dirtyLite.seating).toBe(false)
      expect(dirtyLite.welcome_screen).toBe(false)
      expect(detectMatchingPreset(dirtyLite)).toBe('invitation_lite')

      const dirtyGuestbook = normalizeEntitlements({
        ...getPresetEntitlements('guestbook_only'),
        theme_tier: 'exclusive',
        max_assets: 999,
        digital_gift: true,
      })
      expect(dirtyGuestbook.theme_tier).toBe('standard')
      expect(dirtyGuestbook.max_assets).toBe(0)
      expect(dirtyGuestbook.digital_gift).toBe(false)
      expect(detectMatchingPreset(dirtyGuestbook)).toBe('guestbook_only')
    })
  })

  describe('legacy / null fallback to full_suite', () => {
    it('safely defaults null, undefined, empty, and legacy rows to full_suite', () => {
      const expected = getPresetEntitlements('full_suite')
      expect(resolveEventEntitlements(null)).toEqual(expected)
      expect(resolveEventEntitlements(undefined)).toEqual(expected)
      expect(resolveEventEntitlements({})).toEqual(expected)
      expect(resolveEventEntitlements({ entitlements: {} })).toEqual(expected)
      expect(resolveEventEntitlements({ package_preset: null, entitlements: null })).toEqual(expected)
      expect(resolveEventEntitlements({ package_preset: 'legacy_unknown', entitlements: {} })).toEqual(
        expected,
      )
      expect(resolveEventPackagePreset(null)).toBe('full_suite')
      expect(resolveEventPackagePreset({})).toBe('full_suite')
    })

    it('supports snake_case and camelCase event sources and resolves preset when entitlements JSON is empty', () => {
      expect(
        resolveEventEntitlements({ package_preset: 'invitation_lite', entitlements: {} }),
      ).toEqual(getPresetEntitlements('invitation_lite'))

      expect(
        resolveEventEntitlements({ packagePreset: 'guestbook_only', entitlements: undefined }),
      ).toEqual(getPresetEntitlements('guestbook_only'))

      expect(
        resolveEventPackagePreset({
          packagePreset: 'invitation_signature',
          entitlements: {
            ...getPresetEntitlements('invitation_signature'),
            album: true,
          },
        }),
      ).toBe('custom')
    })
  })

  describe('invitation-only vs guestbook gating helpers & summaries', () => {
    it('correctly identifies invitation-only, guestbook-only, and granular feature permissions', () => {
      const lite = getPresetEntitlements('invitation_lite')
      const sig = getPresetEntitlements('invitation_signature')
      const exc = getPresetEntitlements('invitation_exclusive')
      const gb = getPresetEntitlements('guestbook_only')
      const full = getPresetEntitlements('full_suite')

      expect(isInvitationOnly(lite)).toBe(true)
      expect(isInvitationOnly(sig)).toBe(true)
      expect(isInvitationOnly(exc)).toBe(true)
      expect(isInvitationOnly(gb)).toBe(false)
      expect(isInvitationOnly(full)).toBe(false)

      expect(isGuestbookOnly(gb)).toBe(true)
      expect(isGuestbookOnly(lite)).toBe(false)
      expect(isGuestbookOnly(full)).toBe(false)

      expect(canUseInvitation(lite)).toBe(true)
      expect(canUseInvitation(gb)).toBe(false)
      expect(canUseGuestbook(lite)).toBe(false)
      expect(canUseGuestbook(gb)).toBe(true)

      expect(canUseDigitalGift(lite)).toBe(false)
      expect(canUseDigitalGift(sig)).toBe(true)
      expect(canUseDigitalGift(gb)).toBe(false)

      expect(canUseAlbum(lite)).toBe(false)
      expect(canUseAlbum(sig)).toBe(false)
      expect(canUseAlbum(exc)).toBe(true)
      expect(canUseAlbum(full)).toBe(true)

      expect(canUseSeating(lite)).toBe(false)
      expect(canUseSeating(gb)).toBe(true)
      expect(canUseSeating({ ...full, seating: false })).toBe(false)

      expect(canUseWelcomeScreen(lite)).toBe(false)
      expect(canUseWelcomeScreen(gb)).toBe(true)
      expect(canUseWelcomeScreen({ ...full, welcome_screen: false })).toBe(false)
    })

    it('enforces asset caps (75 on Lite/Signature, unlimited on Exclusive/Full Suite, 0 on Guestbook)', () => {
      const lite = getPresetEntitlements('invitation_lite')
      const exc = getPresetEntitlements('invitation_exclusive')
      const gb = getPresetEntitlements('guestbook_only')

      expect(canAddInvitationAsset(74, lite)).toBe(true)
      expect(canAddInvitationAsset(75, lite)).toBe(false)
      expect(remainingInvitationAssets(12, lite.max_assets)).toBe(63)
      expect(remainingInvitationAssets(90, lite.max_assets)).toBe(0)

      expect(canAddInvitationAsset(500, exc)).toBe(true)
      expect(remainingInvitationAssets(500, exc.max_assets)).toBeNull()

      expect(canAddInvitationAsset(0, gb)).toBe(false)
    })

    it('counts unique uploaded invitation assets while ignoring built-in placeholder photos', () => {
      const count = countInvitationAssets({
        cover: {
          heroPhotoUrl: 'https://cdn.neromoments.com/cover.webp',
          heroVideoUrl: 'https://cdn.neromoments.com/cover.mp4',
        },
        couple: {
          bride: { photoUrl: '/placeholder-bride-photo/bride.webp' },
          groom: { photoUrl: 'https://cdn.neromoments.com/groom.webp' },
        },
        gallery: {
          photos: [
            { id: '1', url: 'https://cdn.neromoments.com/g1.webp', caption: '' },
            { id: '2', url: 'https://cdn.neromoments.com/g1.webp', caption: '' }, // duplicate URL
            { id: '3', url: 'https://cdn.neromoments.com/g2.webp', caption: '' },
          ],
        },
        music: {
          audioUrl: 'https://cdn.neromoments.com/bgm.mp3',
        },
        video: {
          uploadedUrl: 'https://cdn.neromoments.com/film.mp4',
        },
        gift: {
          qrisImageUrl: 'https://cdn.neromoments.com/qris.png',
        },
      })
      // cover.webp + cover.mp4 + groom.webp + g1.webp + g2.webp + bgm.mp3 + film.mp4 + qris.png = 8
      expect(count).toBe(8)
    })

    it('produces compact Console UI module chips, summaries, and couple active preview text', () => {
      expect(getActiveModuleChips(getPresetEntitlements('invitation_lite'))).toEqual(['Undangan'])
      expect(getActiveModuleChips(getPresetEntitlements('invitation_exclusive'))).toEqual([
        'Undangan',
        'Album',
      ])
      expect(getActiveModuleChips(getPresetEntitlements('guestbook_only'))).toEqual(['Guestbook'])
      expect(getActiveModuleChips(getPresetEntitlements('full_suite'))).toEqual([
        'Undangan',
        'Guestbook',
        'Album',
      ])

      expect(summarizeEntitlements(getPresetEntitlements('invitation_signature'))).toEqual([
        'Undangan · Signature · 75 Aset',
        'Digital Gift',
      ])
      expect(summarizeEntitlements(getPresetEntitlements('guestbook_only'))).toEqual([
        'QR Check-in',
        'Seating',
        'Layar Sapa',
      ])

      const preview = formatCoupleActivePreview(getPresetEntitlements('invitation_exclusive'))
      expect(preview).toContain('Exclusive')
      expect(preview).toContain('Unlimited Aset')
      expect(preview).toContain('Digital Gift')
      expect(preview).toContain('Live Wedding Album')
      expect(preview).not.toContain('Guestbook')
    })

    it('routes direct /album and /welcome paths on event subdomains for route protection', () => {
      const albumRoute = resolveDomainRoute({
        hostname: 'raka-adinda.neromoments.com',
        pathname: '/album',
        rootDomain: 'neromoments.com',
      })
      expect(albumRoute).toEqual({
        kind: 'album',
        slug: 'raka-adinda',
        inviteToken: null,
        eventSlug: 'raka-adinda',
        source: 'subdomain',
      })

      const welcomeRoute = resolveDomainRoute({
        hostname: 'raka-adinda.neromoments.com',
        pathname: '/welcome',
        rootDomain: 'neromoments.com',
      })
      expect(welcomeRoute).toEqual({
        kind: 'sapa',
        eventId: null,
        eventSlug: 'raka-adinda',
        source: 'subdomain',
      })
    })
  })
})
