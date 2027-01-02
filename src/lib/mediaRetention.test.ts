import { describe, expect, it } from 'vitest'
import {
  buildEventR2ObjectKey,
  buildEventR2Prefix,
  buildPurgeRequestPlan,
  clampRetentionDays,
  clampWarningDays,
  classifyRetentionBucket,
  computeEventExpiresAt,
  computeExtendedExpiresAt,
  DEFAULT_MEDIA_RETENTION_POLICY,
  DEFAULT_RETENTION_DAYS,
  DEFAULT_WARNING_DAYS,
  evaluatePurgeEligibility,
  evaluateRetentionBanner,
  formatStorageBytes,
  matchesRetentionTab,
  resolveEffectiveRetentionDays,
  stripPurgedInvitationMedia,
  validatePurgeConfirmation,
  type RetentionEventLike,
} from './mediaRetention'

describe('mediaRetention · configurable retention calculation', () => {
  it('computes default 120-day expiration from event_date', () => {
    const expiresAt = computeEventExpiresAt({
      eventDate: '2027-01-01',
      createdAt: '2026-10-01T00:00:00.000Z',
    })
    expect(expiresAt).toBe('2027-05-01T00:00:00.000Z')
  })

  it('applies custom global default_retention_days when event has no per-event override', () => {
    const expires90 = computeEventExpiresAt({
      eventDate: '2027-01-01',
      defaultRetentionDays: 90,
    })
    const expires180 = computeEventExpiresAt({
      eventDate: '2027-01-01',
      defaultRetentionDays: 180,
    })
    expect(expires90).toBe('2027-04-01T00:00:00.000Z')
    expect(expires180).toBe('2027-06-30T00:00:00.000Z')
  })

  it('prefers per-event retention_days override over global default', () => {
    expect(resolveEffectiveRetentionDays(365, 120)).toBe(365)
    expect(resolveEffectiveRetentionDays(null, 180)).toBe(180)
    expect(resolveEffectiveRetentionDays(undefined, undefined)).toBe(DEFAULT_RETENTION_DAYS)

    const expiresAt = computeEventExpiresAt({
      eventDate: '2027-01-01',
      retentionDays: 30,
      defaultRetentionDays: 180,
    })
    expect(expiresAt).toBe('2027-01-31T00:00:00.000Z')
  })

  it('falls back to createdAt when event_date is null', () => {
    const expiresAt = computeEventExpiresAt({
      eventDate: null,
      createdAt: '2027-02-01T12:00:00.000Z',
      defaultRetentionDays: 120,
    })
    expect(expiresAt).toBe('2027-06-01T12:00:00.000Z')
  })

  it('clamps retention_days (7..3650) and retention_warning_days (1..90)', () => {
    expect(clampRetentionDays(2)).toBe(7)
    expect(clampRetentionDays(9999)).toBe(3650)
    expect(clampRetentionDays(null)).toBe(DEFAULT_RETENTION_DAYS)

    expect(clampWarningDays(0)).toBe(1)
    expect(clampWarningDays(120)).toBe(90)
    expect(clampWarningDays(undefined)).toBe(DEFAULT_WARNING_DAYS)
  })

  it('extends active future expiry from current expiresAt and expired events from now', () => {
    const now = new Date('2027-06-01T00:00:00.000Z')
    // Active future event: extends from existing expiresAt
    expect(computeExtendedExpiresAt('2027-06-15T00:00:00.000Z', 30, now)).toBe(
      '2027-07-15T00:00:00.000Z',
    )
    // Already-expired event: extends from `now` so +30 days grants full 30 days from today
    expect(computeExtendedExpiresAt('2027-05-01T00:00:00.000Z', 30, now)).toBe(
      '2027-07-01T00:00:00.000Z',
    )
  })
})

describe('mediaRetention · expires_at_manual preservation', () => {
  it('recomputes expires_at on event_date change when expires_at_manual is false', () => {
    const recomputed = computeEventExpiresAt({
      eventDate: '2027-03-10',
      defaultRetentionDays: 120,
      expiresAtManual: false,
      currentExpiresAt: '2027-05-01T00:00:00.000Z',
    })
    expect(recomputed).toBe('2027-07-08T00:00:00.000Z')
  })

  it('preserves manual expires_at when event_date or default_retention_days changes', () => {
    const manualDate = '2028-12-31T23:59:59.000Z'
    const preserved = computeEventExpiresAt({
      eventDate: '2027-03-10',
      defaultRetentionDays: 90,
      retentionDays: 30,
      expiresAtManual: true,
      currentExpiresAt: manualDate,
    })
    expect(preserved).toBe(manualDate)
  })
})

describe('mediaRetention · is_demo guard', () => {
  const demoEvent: RetentionEventLike = {
    id: 'evt-demo-1',
    name: 'Showcase Demo Wedding',
    slug: 'demo-showcase',
    date: '2025-01-01',
    status: 'aktif',
    expiresAt: '2025-05-01T00:00:00.000Z',
    isDemo: true,
    mediaPurgedAt: null,
  }

  it('blocks purging on demo events with demo_event_protected', () => {
    const check = evaluatePurgeEligibility(demoEvent)
    expect(check.allowed).toBe(false)
    expect(check.code).toBe('demo_event_protected')
  })

  it('allows purging on non-demo events', () => {
    const check = evaluatePurgeEligibility({ isDemo: false })
    expect(check.allowed).toBe(true)
  })

  it('exempts demo events from warning banners even when past expires_at', () => {
    const banner = evaluateRetentionBanner(
      demoEvent,
      { retentionWarningDays: 15 },
      new Date('2027-06-01T00:00:00.000Z'),
    )
    expect(banner.show).toBe(false)
    expect(banner.reason).toBe('demo_exempt')
  })

  it('classifies demo events exclusively into demo tab, never expired or expiring_soon', () => {
    const now = new Date('2027-06-01T00:00:00.000Z')
    expect(classifyRetentionBucket(demoEvent, 15, now)).toBe('demo')
    expect(matchesRetentionTab(demoEvent, 'demo', 15, now)).toBe(true)
    expect(matchesRetentionTab(demoEvent, 'all', 15, now)).toBe(true)
    expect(matchesRetentionTab(demoEvent, 'expired', 15, now)).toBe(false)
    expect(matchesRetentionTab(demoEvent, 'expiring_soon', 15, now)).toBe(false)
  })
})

describe('mediaRetention · dry_run mode & confirmation gating', () => {
  it('defaults purge request plan to dry_run: true', () => {
    expect(buildPurgeRequestPlan('11111111-1111-4111-8111-111111111111')).toEqual({
      event_id: '11111111-1111-4111-8111-111111111111',
      dry_run: true,
    })
    expect(buildPurgeRequestPlan('11111111-1111-4111-8111-111111111111', { dryRun: true })).toEqual({
      event_id: '11111111-1111-4111-8111-111111111111',
      dry_run: true,
    })
    expect(
      buildPurgeRequestPlan('11111111-1111-4111-8111-111111111111', { dryRun: false }),
    ).toEqual({
      event_id: '11111111-1111-4111-8111-111111111111',
      dry_run: false,
    })
  })

  it('validates purge confirmation via event slug or exact dry-run object count', () => {
    expect(
      validatePurgeConfirmation({ typed: 'budi-siti', eventSlug: 'budi-siti', dryRunObjectCount: 42 }),
    ).toBe(true)
    expect(
      validatePurgeConfirmation({ typed: 'BUDI-SITI', eventSlug: 'budi-siti', dryRunObjectCount: 42 }),
    ).toBe(true)
    expect(
      validatePurgeConfirmation({ typed: '42', eventSlug: 'budi-siti', dryRunObjectCount: 42 }),
    ).toBe(true)
    expect(
      validatePurgeConfirmation({ typed: '0', eventSlug: null, dryRunObjectCount: 0 }),
    ).toBe(true)
    expect(
      validatePurgeConfirmation({ typed: '41', eventSlug: 'budi-siti', dryRunObjectCount: 42 }),
    ).toBe(false)
    expect(
      validatePurgeConfirmation({ typed: '   ', eventSlug: 'budi-siti', dryRunObjectCount: 42 }),
    ).toBe(false)
  })

  it('strips uploaded media URLs from invitation_config while preserving textual event details', () => {
    const cleaned = stripPurgedInvitationMedia({
      version: 2,
      coupleNames: 'Budi & Siti',
      desktopBackdropUrl: 'https://media.example.com/events/e1/cover.webp',
      waShareThumbnailUrl: 'https://media.example.com/events/e1/wa.jpg',
      waShareThumbnailBytes: 98_000,
      cover: {
        title: 'Budi & Siti',
        heroPhotoUrl: 'https://media.example.com/events/e1/hero.webp',
        heroVideoUrl: 'https://media.example.com/events/e1/hero.mp4',
        heroMediaType: 'video',
      },
      couple: {
        bride: { fullName: 'Siti Aminah', photoUrl: 'https://media.example.com/events/e1/bride.webp' },
        groom: { fullName: 'Budi Santoso', photoUrl: 'https://media.example.com/events/e1/groom.webp' },
      },
      video: {
        sourceType: 'upload',
        embedUrl: 'https://youtube.com/watch?v=abc',
        uploadedUrl: 'https://media.example.com/events/e1/prewed.mp4',
        posterUrl: 'https://media.example.com/events/e1/poster.webp',
      },
      story: {
        items: [{ id: 's1', year: '2024', title: 'Pertemuan', photoUrl: 'https://media.example.com/events/e1/s1.webp' }],
      },
      gallery: {
        heading: 'Galeri',
        photos: [{ id: 'p1', url: 'https://media.example.com/events/e1/g1.webp', caption: 'Foto 1' }],
      },
      gift: {
        qrisImageUrl: 'https://media.example.com/events/e1/qris.webp',
        accounts: [{ id: 'b1', bankName: 'BCA', accountNumber: '123456', accountHolder: 'Budi' }],
      },
      music: {
        enabled: true,
        title: 'Lagu Kami',
        audioUrl: 'https://media.example.com/events/e1/song.mp3',
      },
    })

    expect(cleaned.mediaPurged).toBe(true)
    expect(cleaned.coupleNames).toBe('Budi & Siti')
    expect(cleaned.desktopBackdropUrl).toBe('')
    expect(cleaned.waShareThumbnailUrl).toBe('')
    expect(cleaned.waShareThumbnailBytes).toBeUndefined()
    expect((cleaned.cover as Record<string, unknown>).heroPhotoUrl).toBe('')
    expect((cleaned.cover as Record<string, unknown>).heroVideoUrl).toBe('')
    expect((cleaned.cover as Record<string, unknown>).heroMediaType).toBe('photo')
    expect((cleaned.cover as Record<string, unknown>).title).toBe('Budi & Siti')
    expect(((cleaned.couple as Record<string, Record<string, unknown>>).bride).photoUrl).toBe('')
    expect(((cleaned.couple as Record<string, Record<string, unknown>>).bride).fullName).toBe('Siti Aminah')
    expect((cleaned.video as Record<string, unknown>).uploadedUrl).toBe('')
    expect((cleaned.video as Record<string, unknown>).embedUrl).toBe('https://youtube.com/watch?v=abc')
    expect(((cleaned.story as { items: { photoUrl: string; title: string }[] }).items[0]).photoUrl).toBe('')
    expect(((cleaned.story as { items: { photoUrl: string; title: string }[] }).items[0]).title).toBe('Pertemuan')
    expect((cleaned.gallery as { photos: unknown[] }).photos).toEqual([])
    expect((cleaned.gift as Record<string, unknown>).qrisImageUrl).toBe('')
    expect((cleaned.music as Record<string, unknown>).enabled).toBe(false)
    expect((cleaned.music as Record<string, unknown>).audioUrl).toBe('')
  })
})

describe('mediaRetention · dynamic warning-window banner logic', () => {
  const baseEvent: RetentionEventLike = {
    id: 'evt-1',
    name: 'Resepsi Budi & Siti',
    slug: 'budi-siti',
    date: '2027-01-01',
    status: 'aktif',
    expiresAt: '2027-05-01T00:00:00.000Z',
    isDemo: false,
    mediaPurgedAt: null,
  }

  it('hides banner when outside default 15-day warning window', () => {
    const now = new Date('2027-04-10T00:00:00.000Z') // 21 days remaining
    const res = evaluateRetentionBanner(baseEvent, DEFAULT_MEDIA_RETENTION_POLICY, now)
    expect(res.show).toBe(false)
    expect(res.reason).toBe('outside_window')
    expect(res.daysRemaining).toBe(21)
  })

  it('shows banner dynamically when Superadmin raises retention_warning_days to 30', () => {
    const now = new Date('2027-04-10T00:00:00.000Z') // 21 days remaining
    const res = evaluateRetentionBanner(baseEvent, { retentionWarningDays: 30 }, now)
    expect(res.show).toBe(true)
    expect(res.reason).toBe('within_warning_window')
    expect(res.daysRemaining).toBe(21)
    expect(res.isExpired).toBe(false)
    expect(res.formattedExpiresAt).toContain('2027')
  })

  it('shows banner right on the warning boundary (15 days remaining)', () => {
    const now = new Date('2027-04-16T00:00:00.000Z') // 15 days remaining
    const res = evaluateRetentionBanner(baseEvent, { retentionWarningDays: 15 }, now)
    expect(res.show).toBe(true)
    expect(res.daysRemaining).toBe(15)
    expect(res.isExpired).toBe(false)
  })

  it('shows expired grace banner when active & unpurged event has passed expires_at', () => {
    const now = new Date('2027-05-05T00:00:00.000Z')
    const res = evaluateRetentionBanner(baseEvent, { retentionWarningDays: 15 }, now)
    expect(res.show).toBe(true)
    expect(res.reason).toBe('expired_grace')
    expect(res.isExpired).toBe(true)
    expect(res.daysRemaining).toBe(0)
  })

  it('hides banner when event is already purged or archived', () => {
    const now = new Date('2027-04-25T00:00:00.000Z')
    const purged = evaluateRetentionBanner(
      { ...baseEvent, mediaPurgedAt: '2027-04-24T10:00:00.000Z' },
      { retentionWarningDays: 15 },
      now,
    )
    expect(purged.show).toBe(false)
    expect(purged.reason).toBe('already_purged')

    const archived = evaluateRetentionBanner(
      { ...baseEvent, status: 'arsip' },
      { retentionWarningDays: 15 },
      now,
    )
    expect(archived.show).toBe(false)
    expect(archived.reason).toBe('event_archived')
  })
})

describe('mediaRetention · R2 prefix & formatting helpers', () => {
  it('scopes all R2 object keys deterministically under events/{event_id}/', () => {
    const eventId = '11111111-2222-4333-8444-555555555555'
    expect(buildEventR2Prefix(eventId)).toBe(`events/${eventId}/`)
    expect(buildEventR2ObjectKey(eventId, 'invitation/gallery', 'abc.webp')).toBe(
      `events/${eventId}/invitation/gallery/abc.webp`,
    )
  })

  it('formats storage sizes cleanly', () => {
    expect(formatStorageBytes(0)).toBe('0 B')
    expect(formatStorageBytes(512)).toBe('512 B')
    expect(formatStorageBytes(1536)).toBe('1,5 KB')
    expect(formatStorageBytes(12.5 * 1024 * 1024)).toBe('12,50 MB')
  })
})
