import { describe, expect, it, vi } from 'vitest'
import { getPresetEntitlements } from '../../lib/entitlements'
import {
  applyBulkGuestSessionScope,
  formatGuestSessionLabel,
  normalizeGuestSessionScope,
} from '../../lib/guestSession'
import { filterAndOrderNotionGuestRows } from '../../lib/notionTableRows'
import { renderWaInviteMessage } from '../../lib/waInvite'
import {
  applyInvitationVariant,
  DEFAULT_INVITATION_ENTITLEMENTS,
  DEFAULT_INVITATION_VARIANT_ID,
  DEFAULT_PRELOADER_LABEL,
  DEFAULT_PRELOADER_STYLE,
  deriveCoupleInitials,
  hasMultipleActiveSessions,
  hydrateInvitationConfig,
  resolveCoupleDisplayNames,
  resolvePreloaderConfig,
  resolvePreloaderPhotoUrl,
  resolveSplitInvitationVariants,
  serializeInvitationConfig,
  STUDIO_SESSION_PREVIEW_OPTIONS,
  TEMPLATE_SHOWCASE_MEDIA,
  validateInvitationAgainstEntitlements,
} from './schema'
import {
  computePreloaderDisplayProgress,
  createPreloaderController,
  PRELOADER_MAX_TIMEOUT_MS,
  PRELOADER_MIN_DURATION_MS,
} from './preloaderEngine'
import {
  buildRevisionSnapshotPayload,
  DEFAULT_REVISION_LABEL,
  executeRestoreInvitationRevision,
  extractTemplateFromSnapshot,
  formatRevisionTimestamp,
  hasInvitationConfigChanged,
  MAX_INVITATION_REVISIONS,
  PRE_RESTORE_REVISION_LABEL,
  prependRevisionCapped,
  stripRevisionSnapshotMeta,
  type InvitationRevision,
} from './revisions'

describe('Editorial Preloader schema defaults, backward compatibility & tier availability', () => {
  it('defaults preloader to monogram + "wedding invitation" + null photoUrl for legacy/unset events', () => {
    const emptyHydrated = hydrateInvitationConfig({})
    expect(emptyHydrated.preloader).toEqual({
      style: DEFAULT_PRELOADER_STYLE,
      label: DEFAULT_PRELOADER_LABEL,
      photoUrl: null,
    })

    const legacyV1 = hydrateInvitationConfig({
      coupleNames: 'Nadia & Bagas',
      venueName: 'Hotel Kempinski Jakarta',
    })
    expect(legacyV1.preloader).toEqual({
      style: 'monogram',
      label: 'wedding invitation',
      photoUrl: null,
    })

    // Invalid style or unsafe photoUrl falls back safely
    expect(
      resolvePreloaderConfig({
        style: 'sparkle-invalid',
        label: '   ',
        photoUrl: 'javascript:alert(1)',
      }),
    ).toEqual({
      style: 'monogram',
      label: 'wedding invitation',
      photoUrl: null,
    })
  })

  it('round-trips preloader styles (monogram, photo, minimal, off) and resolves photo fallback', () => {
    for (const style of ['monogram', 'photo', 'minimal', 'off'] as const) {
      const hydrated = hydrateInvitationConfig({
        version: 2,
        cover: { heroPhotoUrl: 'https://cdn.example.com/cover.webp' },
        preloader: {
          style,
          label: 'undangan pernikahan',
          photoUrl: style === 'photo' ? 'https://cdn.example.com/preloader.webp' : null,
        },
      })
      const serialized = serializeInvitationConfig(hydrated)
      const rehydrated = hydrateInvitationConfig(serialized)

      expect(rehydrated.preloader?.style).toBe(style)
      expect(rehydrated.preloader?.label).toBe('undangan pernikahan')
      expect(rehydrated.preloader?.photoUrl).toBe(
        style === 'photo' ? 'https://cdn.example.com/preloader.webp' : null,
      )
    }

    // Photo resolution priority: preloader.photoUrl -> cover.heroPhotoUrl -> template showcase hero
    const customOverride = hydrateInvitationConfig({
      version: 2,
      cover: { heroPhotoUrl: 'https://cdn.example.com/cover.webp' },
      preloader: { style: 'photo', photoUrl: 'https://cdn.example.com/custom-pre.webp' },
    })
    expect(resolvePreloaderPhotoUrl(customOverride, 'ivory-editorial')).toBe(
      'https://cdn.example.com/custom-pre.webp',
    )

    const fallbackToCover = hydrateInvitationConfig({
      version: 2,
      cover: { heroPhotoUrl: 'https://cdn.example.com/cover.webp' },
      preloader: { style: 'photo', photoUrl: null },
    })
    expect(resolvePreloaderPhotoUrl(fallbackToCover, 'ivory-editorial')).toBe(
      'https://cdn.example.com/cover.webp',
    )

    const fallbackToShowcase = hydrateInvitationConfig({
      version: 2,
      preloader: { style: 'photo', photoUrl: null },
    })
    expect(resolvePreloaderPhotoUrl(fallbackToShowcase, 'keraton-noir-25d')).toBe(
      TEMPLATE_SHOWCASE_MEDIA['keraton-noir-25d'].hero,
    )
  })

  it('keeps preloader unlocked across all invitation package tiers (Lite, Signature, Exclusive, Full Suite)', () => {
    const cfg = hydrateInvitationConfig({
      version: 2,
      preloader: { style: 'photo', label: 'wedding invitation' },
    })

    for (const preset of [
      'invitation_lite',
      'invitation_signature',
      'invitation_exclusive',
      'full_suite',
    ] as const) {
      const res = validateInvitationAgainstEntitlements({
        templateId: 'ivory-editorial',
        config: cfg,
        entitlements: DEFAULT_INVITATION_ENTITLEMENTS,
        eventEntitlements: getPresetEntitlements(preset),
      })
      expect(res.ok).toBe(true)
    }
  })
})

describe('Couple initials derivation (A & R) & display names', () => {
  it('derives clean monogram initials from couple names, stripping ceremony prefixes and honorifics', () => {
    expect(deriveCoupleInitials('Adinda & Raka')).toBe('A & R')
    expect(deriveCoupleInitials('The Wedding of Akbar & Dinda')).toBe('A & D')
    expect(deriveCoupleInitials('Resepsi Pernikahan Shefa dan Adel')).toBe('S & A')
    expect(deriveCoupleInitials('dr. Kartika Sari & H. Bagas Pratama')).toBe('K & B')
    expect(deriveCoupleInitials('Nadia + Fajar')).toBe('N & F')
  })

  it('falls back to bride/groom profiles respecting brideFirst when cover title has no separator', () => {
    expect(
      deriveCoupleInitials({
        coverTitle: 'Walimatul Ursy',
        bride: { shortName: 'Adinda', fullName: 'Adinda Putri' },
        groom: { shortName: 'Raka', fullName: 'Raka Pratama' },
        brideFirst: true,
      }),
    ).toBe('A & R')

    expect(
      deriveCoupleInitials({
        coverTitle: '',
        bride: { shortName: 'Adinda', fullName: 'Adinda Putri' },
        groom: { shortName: 'Raka', fullName: 'Raka Pratama' },
        brideFirst: false,
      }),
    ).toBe('R & A')

    expect(
      resolveCoupleDisplayNames({
        coverTitle: 'The Wedding of Akbar & Dinda',
      }),
    ).toBe('Akbar & Dinda')
  })
})

describe('Preloader progress smoothness & 2.8s hard timeout safety net', () => {
  it('enforces minimum display duration (~500ms) on instant cached loads before reaching 100%', () => {
    const midCached = computePreloaderDisplayProgress({
      elapsedMs: 220,
      minDurationMs: PRELOADER_MIN_DURATION_MS,
      maxTimeoutMs: PRELOADER_MAX_TIMEOUT_MS,
      assetRatio: 1,
      assetsReady: true,
    })
    expect(midCached.percent).toBeGreaterThan(0)
    expect(midCached.percent).toBeLessThan(100)
    expect(midCached.readyToFinish).toBe(false)

    const readyAtMin = computePreloaderDisplayProgress({
      elapsedMs: PRELOADER_MIN_DURATION_MS,
      minDurationMs: PRELOADER_MIN_DURATION_MS,
      maxTimeoutMs: PRELOADER_MAX_TIMEOUT_MS,
      assetRatio: 1,
      assetsReady: true,
    })
    expect(readyAtMin).toEqual({ percent: 100, readyToFinish: true })
  })

  it('never traps guests when fonts or hero images stall — hard timeout forces 100% and finishes at 2.8s', () => {
    vi.useFakeTimers()
    let nowMs = 0
    const progressLog: number[] = []
    let finishCount = 0

    // Simulasikan font & gambar yang tidak pernah selesai (jaringan macet total)
    const neverResolving = () => new Promise<void>(() => undefined)

    const ctrl = createPreloaderController({
      imageUrls: ['https://slow-mobile.example.com/hero.webp'],
      externalReady: false,
      minDurationMs: PRELOADER_MIN_DURATION_MS,
      maxTimeoutMs: PRELOADER_MAX_TIMEOUT_MS,
      completeBeatMs: 0,
      waitForFonts: neverResolving,
      preloadImage: neverResolving,
      now: () => nowMs,
      scheduleFrame: (cb) =>
        setTimeout(() => {
          nowMs += 100
          cb()
        }, 100) as unknown as number,
      cancelFrame: (id) => clearTimeout(id as unknown as ReturnType<typeof setTimeout>),
      setTimeoutFn: (cb, ms) => setTimeout(cb, ms) as unknown as number,
      clearTimeoutFn: (id) => clearTimeout(id as unknown as ReturnType<typeof setTimeout>),
      onProgress: (p) => progressLog.push(p),
      onFinish: () => {
        finishCount += 1
      },
    })

    ctrl.start()

    // Sebelum 2.8s: masih berjalan, tidak selesai prematur, progres monoton meningkat
    vi.advanceTimersByTime(1500)
    expect(finishCount).toBe(0)
    expect(progressLog[progressLog.length - 1]).toBeLessThan(100)

    // Pada 2.8s hard timeout: wajib capai 100% dan memicu onFinish tepat sekali
    vi.advanceTimersByTime(1400)
    expect(progressLog[progressLog.length - 1]).toBe(100)
    expect(finishCount).toBe(1)

    // Verifikasi seluruh nilai progres monoton tidak pernah mundur
    for (let i = 1; i < progressLog.length; i++) {
      expect(progressLog[i]).toBeGreaterThanOrEqual(progressLog[i - 1])
    }

    ctrl.destroy()
    vi.useRealTimers()
  })

  it('completes cleanly right after minDurationMs when assets settle fast, and honors destroy()', async () => {
    vi.useFakeTimers()
    let nowMs = 0
    let latestPct = 0
    let finished = 0

    const ctrl = createPreloaderController({
      imageUrls: ['https://cdn.example.com/cached.webp'],
      externalReady: true,
      minDurationMs: 500,
      maxTimeoutMs: 2800,
      completeBeatMs: 0,
      waitForFonts: () => Promise.resolve(),
      preloadImage: () => Promise.resolve(),
      now: () => nowMs,
      scheduleFrame: (cb) =>
        setTimeout(() => {
          nowMs += 100
          cb()
        }, 100) as unknown as number,
      cancelFrame: (id) => clearTimeout(id as unknown as ReturnType<typeof setTimeout>),
      setTimeoutFn: (cb, ms) => setTimeout(cb, ms) as unknown as number,
      clearTimeoutFn: (id) => clearTimeout(id as unknown as ReturnType<typeof setTimeout>),
      onProgress: (p) => {
        latestPct = p
      },
      onFinish: () => {
        finished += 1
      },
    })

    ctrl.start()

    await vi.advanceTimersByTimeAsync(300)
    expect(finished).toBe(0)
    expect(latestPct).toBeLessThan(100)

    await vi.advanceTimersByTimeAsync(250)
    expect(latestPct).toBe(100)
    expect(finished).toBe(1)

    ctrl.destroy()

    // Verify destroy() prevents late onFinish callback even past hard timeout
    let destroyedFinish = 0
    const ctrl2 = createPreloaderController({
      imageUrls: ['https://slow.example.com/hero.webp'],
      minDurationMs: 500,
      maxTimeoutMs: 2800,
      completeBeatMs: 0,
      waitForFonts: () => new Promise<void>(() => undefined),
      preloadImage: () => new Promise<void>(() => undefined),
      now: () => nowMs,
      scheduleFrame: (cb) => setTimeout(cb, 100) as unknown as number,
      cancelFrame: (id) => clearTimeout(id as unknown as ReturnType<typeof setTimeout>),
      setTimeoutFn: (cb, ms) => setTimeout(cb, ms) as unknown as number,
      clearTimeoutFn: (id) => clearTimeout(id as unknown as ReturnType<typeof setTimeout>),
      onProgress: () => undefined,
      onFinish: () => {
        destroyedFinish += 1
      },
    })
    ctrl2.start()
    ctrl2.destroy()
    await vi.advanceTimersByTimeAsync(3500)
    expect(destroyedFinish).toBe(0)

    vi.useRealTimers()
  })
})

describe('Split Invitation (Pratinjau Sesi & session_scope end-to-end)', () => {
  it('removes hardcoded VIP pill and exposes Semua Sesi / Hanya Akad / Hanya Resepsi only when multiple sessions are active', () => {
    const base = hydrateInvitationConfig(
      {
        version: 2,
        schedules: {
          akad: {
            enabled: true,
            title: 'Akad Nikah',
            venueName: 'Masjid Istiqlal',
            address: 'Jakarta Pusat',
          },
          resepsi: {
            enabled: true,
            title: 'Resepsi',
            venueName: 'Hotel Mulia',
            address: 'Senayan, Jakarta',
          },
        },
      },
      { eventName: 'Adinda & Raka' },
    )

    expect(hasMultipleActiveSessions(base)).toBe(true)
    expect(STUDIO_SESSION_PREVIEW_OPTIONS.map((o) => o.label)).toEqual([
      'Semua Sesi',
      'Hanya Akad',
      'Hanya Resepsi',
    ])

    const variants = resolveSplitInvitationVariants(base)
    expect(variants.map((v) => v.id)).toEqual([
      DEFAULT_INVITATION_VARIANT_ID,
      'akad',
      'resepsi',
    ])
    expect(variants.some((v) => v.id === 'vip' || /vip/i.test(v.label))).toBe(false)
    expect(variants.some((v) => /kehormatan|prioritas vip/i.test(v.description))).toBe(false)
    expect(variants[0].label).toBe('Semua Sesi')

    // Single-session event hides Pratinjau Sesi dropdown
    const akadOnlyEvent = {
      ...base,
      schedules: {
        ...base.schedules,
        resepsi: { ...base.schedules.resepsi, enabled: false },
      },
    }
    expect(hasMultipleActiveSessions(akadOnlyEvent)).toBe(false)

    // Non-destructive schedule + calendar location filtering per guest sessionScope
    const akadView = applyInvitationVariant(base, { guestSessionScope: 'akad' })
    expect(akadView.schedules.akad.enabled).toBe(true)
    expect(akadView.schedules.resepsi.enabled).toBe(false)
    expect(akadView.countdown.calendarLocation).toContain('Masjid Istiqlal')
    expect(base.schedules.resepsi.enabled).toBe(true)

    const resepsiView = applyInvitationVariant(base, { guestSessionScope: 'resepsi' })
    expect(resepsiView.schedules.akad.enabled).toBe(false)
    expect(resepsiView.schedules.resepsi.enabled).toBe(true)
    expect(resepsiView.countdown.calendarLocation).toContain('Hotel Mulia')

    // Canonical 'all' and legacy 'keduanya' both show all enabled sessions
    const allView = applyInvitationVariant(base, { guestSessionScope: 'all' })
    expect(allView.schedules.akad.enabled).toBe(true)
    expect(allView.schedules.resepsi.enabled).toBe(true)

    const legacyView = applyInvitationVariant(base, { guestSessionScope: 'keduanya' })
    expect(legacyView.schedules.akad.enabled).toBe(true)
    expect(legacyView.schedules.resepsi.enabled).toBe(true)
  })

  it('filters guests by session_scope and performs bulk session updates safely', () => {
    expect(normalizeGuestSessionScope(undefined)).toBe('all')
    expect(normalizeGuestSessionScope('keduanya')).toBe('all')
    expect(normalizeGuestSessionScope('Akad Nikah')).toBe('akad')
    expect(normalizeGuestSessionScope('Hanya Resepsi')).toBe('resepsi')
    expect(formatGuestSessionLabel('all')).toBe('Semua')
    expect(formatGuestSessionLabel('akad')).toBe('Akad')
    expect(formatGuestSessionLabel('resepsi')).toBe('Resepsi')

    const rows = [
      { id: 'live:g1', name: 'Andi', title: '', category: 'Pihak Pria', tier: 'VIP', sessionScope: 'all' as const, phoneWa: '' },
      { id: 'live:g2', name: 'Budi', title: '', category: 'Pihak Pria', tier: 'Reguler', sessionScope: 'akad' as const, phoneWa: '' },
      { id: 'live:g3', name: 'Citra', title: '', category: 'Pihak Wanita', tier: 'Reguler', sessionScope: 'resepsi' as const, phoneWa: '' },
      { id: 'live:g4', name: 'Dewi', title: '', category: 'Pihak Wanita', tier: 'Reguler', sessionScope: 'all' as const, phoneWa: '', deleteMarked: true },
    ]

    expect(
      filterAndOrderNotionGuestRows(rows, { autoSort: true, sessionScopeFilter: '__all__' }).map((r) => r.id),
    ).toEqual(['live:g1', 'live:g2', 'live:g3', 'live:g4'])

    expect(
      filterAndOrderNotionGuestRows(rows, { autoSort: true, sessionScopeFilter: 'akad' }).map((r) => r.id),
    ).toEqual(['live:g2'])

    expect(
      filterAndOrderNotionGuestRows(rows, { autoSort: true, sessionScopeFilter: 'resepsi' }).map((r) => r.id),
    ).toEqual(['live:g3'])

    expect(
      filterAndOrderNotionGuestRows(rows, { autoSort: true, sessionScopeFilter: 'all' }).map((r) => r.id),
    ).toEqual(['live:g1', 'live:g4'])

    // Bulk session update updates selected live rows and skips delete-marked / unselected rows
    const bulk = applyBulkGuestSessionScope(rows, ['live:g1', 'live:g3', 'live:g4'], 'akad')
    expect(bulk.updatedCount).toBe(2)
    expect(bulk.rows.find((r) => r.id === 'live:g1')?.sessionScope).toBe('akad')
    expect(bulk.rows.find((r) => r.id === 'live:g2')?.sessionScope).toBe('akad')
    expect(bulk.rows.find((r) => r.id === 'live:g3')?.sessionScope).toBe('akad')
    expect(bulk.rows.find((r) => r.id === 'live:g4')?.sessionScope).toBe('all')
  })

  it('adapts WA invite messages for single-session guests without hardcoding "Akad & Resepsi"', () => {
    const template = 'Halo [nama tamu], kami mengundang Anda pada Akad & Resepsi ([sesi]) [nama acara].'

    const akadMsg = renderWaInviteMessage(
      template,
      { name: 'Budi', inviteToken: 'tok-akad', sessionScope: 'akad' },
      { name: 'Adinda & Raka' },
      'https://nero.example.com',
    )
    expect(akadMsg).toContain('Akad Nikah')
    expect(akadMsg).not.toMatch(/resepsi/i)

    const resepsiMsg = renderWaInviteMessage(
      template,
      { name: 'Citra', inviteToken: 'tok-res', sessionScope: 'resepsi' },
      { name: 'Adinda & Raka' },
      'https://nero.example.com',
    )
    expect(resepsiMsg).toContain('Resepsi')
    expect(resepsiMsg).not.toMatch(/akad/i)

    const allMsg = renderWaInviteMessage(
      template,
      { name: 'Andi', inviteToken: 'tok-all', sessionScope: 'all' },
      { name: 'Adinda & Raka' },
      'https://nero.example.com',
    )
    expect(allMsg).toContain('Akad & Resepsi')
  })
})

describe('Riwayat Versi (Version History) snapshot & 1-click restore logic', () => {
  it('detects actual config/template changes regardless of JSON key ordering', () => {
    const configA = { version: 2, coupleNames: 'Adinda & Raka', venueName: 'Mulia' }
    const configASameReordered = { venueName: 'Mulia', coupleNames: 'Adinda & Raka', version: 2 }
    const configB = { version: 2, coupleNames: 'Akbar & Dinda', venueName: 'Mulia' }

    expect(
      hasInvitationConfigChanged(
        { templateId: 'ivory-editorial', config: configA },
        { templateId: 'ivory-editorial', config: configASameReordered },
      ),
    ).toBe(false)

    expect(
      hasInvitationConfigChanged(
        { templateId: 'ivory-editorial', config: configA },
        { templateId: 'keraton-noir-25d', config: configASameReordered },
      ),
    ).toBe(true)

    expect(
      hasInvitationConfigChanged(
        { templateId: 'ivory-editorial', config: configA },
        { templateId: 'ivory-editorial', config: configB },
      ),
    ).toBe(true)
  })

  it('formats Indonesian revision timestamps cleanly (e.g. "19 Sep, 12.28") and caps in-memory list at 15', () => {
    const sampleDate = new Date(2026, 8, 19, 12, 28, 0) // 19 Sep 2026 12:28 local
    expect(formatRevisionTimestamp(sampleDate.toISOString())).toBe('19 Sep, 12.28')
    expect(formatRevisionTimestamp('invalid-date')).toBe('')

    const existing: InvitationRevision[] = Array.from({ length: MAX_INVITATION_REVISIONS }, (_, idx) => ({
      id: `rev-${idx + 1}`,
      eventId: 'ev-1',
      configSnapshot: { version: 2 },
      templateId: 'ivory-editorial',
      label: DEFAULT_REVISION_LABEL,
      createdBy: 'Admin',
      createdAt: new Date(2026, 8, 19, 12, idx).toISOString(),
    }))

    const newest: InvitationRevision = {
      id: 'rev-new',
      eventId: 'ev-1',
      configSnapshot: { version: 2, coupleNames: 'Baru' },
      templateId: 'keraton-noir-25d',
      label: DEFAULT_REVISION_LABEL,
      createdBy: 'Admin',
      createdAt: new Date(2026, 8, 19, 13, 0).toISOString(),
    }

    const updated = prependRevisionCapped(existing, newest)
    expect(updated).toHaveLength(MAX_INVITATION_REVISIONS)
    expect(updated[0].id).toBe('rev-new')
    expect(updated.some((r) => r.id === 'rev-15')).toBe(false)
  })

  it('saves current live config as "Sebelum pemulihan" BEFORE restoring & publishing the selected snapshot', async () => {
    const callOrder: string[] = []
    const liveConfig = { version: 2, coupleNames: 'Live Sekarang' }
    const oldSnapshotPayload = buildRevisionSnapshotPayload('keraton-noir-25d', {
      version: 2,
      coupleNames: 'Versi Lama',
    })

    const targetRevision: InvitationRevision = {
      id: 'rev-old',
      eventId: 'ev-1',
      configSnapshot: oldSnapshotPayload,
      templateId: extractTemplateFromSnapshot(oldSnapshotPayload, 'ivory-editorial'),
      label: DEFAULT_REVISION_LABEL,
      createdBy: 'WO Admin',
      createdAt: '2026-09-19T05:28:00.000Z',
    }

    const result = await executeRestoreInvitationRevision({
      eventId: 'ev-1',
      currentLiveTemplateId: 'ivory-editorial',
      currentLiveConfig: liveConfig,
      targetRevision,
      allowedTemplates: ['ivory-editorial', 'keraton-noir-25d'],
      createdBy: 'WO Admin',
      createSnapshot: async (params) => {
        callOrder.push(`snapshot:${params.label}:${params.config.coupleNames}`)
        return {
          ok: true,
          data: {
            id: 'rev-pre-restore',
            eventId: params.eventId,
            configSnapshot: buildRevisionSnapshotPayload(params.templateId, params.config),
            templateId: params.templateId,
            label: params.label,
            createdBy: params.createdBy ?? null,
            createdAt: '2026-09-19T06:00:00.000Z',
          },
        }
      },
      saveLive: async (params) => {
        callOrder.push(`saveLive:${params.invitationTemplate}:${params.invitationConfig.coupleNames}`)
        // Internal metadata key must be stripped before writing live config
        expect('_studioTemplateId' in params.invitationConfig).toBe(false)
        return {
          ok: true,
          data: {
            invitationTemplate: params.invitationTemplate,
            invitationConfig: params.invitationConfig,
            updatedAt: '2026-09-19T06:00:01.000Z',
          },
        }
      },
    })

    expect(result.ok).toBe(true)
    expect(callOrder).toEqual([
      `snapshot:${PRE_RESTORE_REVISION_LABEL}:Live Sekarang`,
      'saveLive:keraton-noir-25d:Versi Lama',
    ])
    if (result.ok) {
      expect(result.restoredTemplateId).toBe('keraton-noir-25d')
      expect(result.restoredConfig.coupleNames).toBe('Versi Lama')
      expect(result.preRestoreRevision?.label).toBe(PRE_RESTORE_REVISION_LABEL)
    }

    // Also verify stripRevisionSnapshotMeta cleans internal key
    expect(stripRevisionSnapshotMeta(oldSnapshotPayload)).toEqual({
      version: 2,
      coupleNames: 'Versi Lama',
    })
  })
})
