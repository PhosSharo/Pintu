import { describe, expect, it, vi } from 'vitest'
import {
  buildCoupleInternalAuthEmail,
  buildCoupleWhatsappShareMessage,
  buildCoupleWhatsappUrl,
  formatIndonesianPhoneDisplay,
  isValidCouplePin,
  isValidIndonesianPhone,
  normalizeIndonesianPhone,
} from './phone'
import {
  COUPLE_GENERIC_LOGIN_ERROR,
  COUPLE_LOGIN_MAX_ATTEMPTS,
  couplePinLoginCore,
  provisionCoupleAccessCore,
  type AuthAdminPort,
  type CouplePinLoginPorts,
  type LoginEventRecord,
  type ProvisionEventRecord,
  type ProvisionStorePort,
} from './coupleAccess'

describe('Indonesian phone normalization & WhatsApp share helpers', () => {
  it('strips spaces, dashes, parentheses, dots, slashes and normalizes to canonical 62...', () => {
    expect(normalizeIndonesianPhone('0812-3456-7890')).toBe('6281234567890')
    expect(normalizeIndonesianPhone('+62 812 3456 7890')).toBe('6281234567890')
    expect(normalizeIndonesianPhone('(0812) 3456-7890')).toBe('6281234567890')
    expect(normalizeIndonesianPhone('0812–3456—7890')).toBe('6281234567890')
    expect(normalizeIndonesianPhone('+62 0812-3456-7890')).toBe('6281234567890')
    expect(normalizeIndonesianPhone('0062 812 3456 7890')).toBe('6281234567890')
    expect(normalizeIndonesianPhone('6281234567890')).toBe('6281234567890')
    expect(normalizeIndonesianPhone('81234567890')).toBe('6281234567890')
    // Boundary lengths: 10 digits and 15 digits
    expect(normalizeIndonesianPhone('081234567')).toBe('6281234567') // 10 digits total
    expect(normalizeIndonesianPhone('08123456789012')).toBe('628123456789012') // 15 digits total
  })

  it('rejects too-short (<10), too-long (>15), non-Indonesian, emails, and alphabetic strings', () => {
    expect(normalizeIndonesianPhone('')).toBeNull()
    expect(normalizeIndonesianPhone('   ')).toBeNull()
    expect(normalizeIndonesianPhone('08123456')).toBeNull() // 9 digits after 62 conversion
    expect(normalizeIndonesianPhone('081234567890123')).toBeNull() // 16 digits
    expect(normalizeIndonesianPhone('+1 (415) 555-0199')).toBeNull()
    expect(normalizeIndonesianPhone('bride@neromoments.com')).toBeNull()
    expect(normalizeIndonesianPhone('0812-abcd-7890')).toBeNull()
    expect(isValidIndonesianPhone('0812-3456-7890')).toBe(true)
    expect(isValidIndonesianPhone('abc')).toBe(false)
  })

  it('builds deterministic internal email, validates 6-digit PIN, and composes Bahasa Indonesia WA message', () => {
    const eventId = '11111111-2222-4333-8444-555555555555'
    expect(buildCoupleInternalAuthEmail(eventId)).toBe(
      `couple.${eventId}@internal.neromoments.com`,
    )
    expect(isValidCouplePin('482915')).toBe(true)
    expect(isValidCouplePin('12345')).toBe(false)
    expect(isValidCouplePin('12345a')).toBe(false)
    expect(formatIndonesianPhoneDisplay('6281234567890')).toBe('0812-3456-7890')

    const msg = buildCoupleWhatsappShareMessage({
      eventName: 'Budi & Siti',
      portalUrl: 'https://budi-siti.neromoments.com',
      phone: '6281234567890',
      pin: '482915',
    })
    expect(msg).toContain('https://budi-siti.neromoments.com')
    expect(msg).toContain('0812-3456-7890')
    expect(msg).toContain('482915')
    expect(msg).not.toContain('internal.neromoments.com')

    const waUrl = buildCoupleWhatsappUrl({
      eventName: 'Budi & Siti',
      portalUrl: 'https://budi-siti.neromoments.com',
      phone: '0812-3456-7890',
      pin: '482915',
    })
    expect(waUrl).toMatch(/^https:\/\/wa\.me\/6281234567890\?text=/)
  })
})

describe('provisionCoupleAccessCore · idempotent provisioning with zero duplicate users', () => {
  function makeHarness(initial?: Partial<ProvisionEventRecord>) {
    const authUsers = new Map<
      string,
      { id: string; email: string; password: string; appMetadata: Record<string, unknown>; banned: boolean }
    >()
    let nextUid = 1

    const eventState: ProvisionEventRecord = {
      id: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
      tenantId: '11111111-1111-4111-8111-111111111111',
      name: 'Budi & Siti',
      couplePhone: null,
      coupleUserId: null,
      mediaPurgedAt: null,
      active: true,
      ...initial,
    }

    const createUserSpy = vi.fn(async (input: Parameters<AuthAdminPort['createUser']>[0]) => {
      const id = `auth-user-${nextUid++}`
      authUsers.set(id, {
        id,
        email: input.email,
        password: input.password,
        appMetadata: input.appMetadata,
        banned: false,
      })
      return { userId: id }
    })

    const updateUserSpy = vi.fn(
      async (userId: string, input: Parameters<AuthAdminPort['updateUserById']>[1]) => {
        const existing = authUsers.get(userId)
        if (!existing) throw new Error('User not found')
        if (input.email) existing.email = input.email
        if (input.password) existing.password = input.password
        if (input.appMetadata) existing.appMetadata = input.appMetadata
        if (input.banned !== undefined) existing.banned = input.banned
      },
    )

    const authAdmin: AuthAdminPort = {
      async findUserIdByEmail(email: string) {
        for (const u of authUsers.values()) {
          if (u.email.toLowerCase() === email.toLowerCase()) return u.id
        }
        return null
      },
      createUser: createUserSpy,
      updateUserById: updateUserSpy,
    }

    const store: ProvisionStorePort = {
      async getEvent(eventId: string) {
        return eventId === eventState.id ? { ...eventState } : null
      },
      async saveCoupleLink(input) {
        eventState.couplePhone = input.couplePhone
        eventState.coupleUserId = input.coupleUserId
        eventState.active = input.active
      },
    }

    return { authUsers, eventState, authAdmin, store, createUserSpy, updateUserSpy }
  }

  it('creates exactly 1 auth user on first provision, updates phone on repeat call without creating duplicates, and resets PIN in-place', async () => {
    const h = makeHarness()
    let pinSeq = 0
    const pins = ['482915', '739204']
    const genPin = () => pins[pinSeq++]

    // 1. First provision
    const first = await provisionCoupleAccessCore({
      eventId: h.eventState.id,
      couplePhone: '0812-3456-7890',
      store: h.store,
      authAdmin: h.authAdmin,
      generatePin: genPin,
    })

    expect(first).toEqual({
      status: 200,
      ok: true,
      phone: '6281234567890',
      pin: '482915',
      created: true,
      reset: false,
      active: true,
    })
    expect(h.createUserSpy).toHaveBeenCalledTimes(1)
    expect(h.authUsers.size).toBe(1)
    expect(h.eventState.couplePhone).toBe('6281234567890')
    expect(h.eventState.coupleUserId).toBe('auth-user-1')
    expect(h.authUsers.get('auth-user-1')?.email).toBe(
      `couple.${h.eventState.id}@internal.neromoments.com`,
    )

    // 2. Repeat call changing phone number (resetPin omitted/false): MUST NOT create a second Auth user
    const second = await provisionCoupleAccessCore({
      eventId: h.eventState.id,
      couplePhone: '+62 819-9988-7766',
      store: h.store,
      authAdmin: h.authAdmin,
      generatePin: genPin,
    })

    expect(second).toEqual({
      status: 200,
      ok: true,
      phone: '6281999887766',
      created: false,
      reset: false,
      active: true,
    })
    expect(h.createUserSpy).toHaveBeenCalledTimes(1)
    expect(h.updateUserSpy).toHaveBeenCalledTimes(1)
    expect(h.authUsers.size).toBe(1)
    expect(h.eventState.couplePhone).toBe('6281999887766')
    // Password stays original PIN since resetPin was false
    expect(h.authUsers.get('auth-user-1')?.password).toBe('482915')

    // 3. Repeat call with resetPin: true -> updates password on the SAME Auth user
    const third = await provisionCoupleAccessCore({
      eventId: h.eventState.id,
      couplePhone: '0819 9988 7766',
      resetPin: true,
      store: h.store,
      authAdmin: h.authAdmin,
      generatePin: genPin,
    })

    expect(third).toEqual({
      status: 200,
      ok: true,
      phone: '6281999887766',
      pin: '739204',
      created: false,
      reset: true,
      active: true,
    })
    expect(h.createUserSpy).toHaveBeenCalledTimes(1)
    expect(h.authUsers.size).toBe(1)
    expect(h.authUsers.get('auth-user-1')?.password).toBe('739204')
  })

  it('recovers and reuses an orphaned auth user by deterministic email instead of creating a duplicate', async () => {
    const h = makeHarness({ coupleUserId: null })
    const internalEmail = buildCoupleInternalAuthEmail(h.eventState.id)
    h.authUsers.set('orphan-uid', {
      id: 'orphan-uid',
      email: internalEmail,
      password: 'old-password',
      appMetadata: { role: 'couple', event_id: h.eventState.id },
      banned: false,
    })

    const res = await provisionCoupleAccessCore({
      eventId: h.eventState.id,
      couplePhone: '0812-3456-7890',
      resetPin: true,
      store: h.store,
      authAdmin: h.authAdmin,
      generatePin: () => '654321',
    })

    expect(res.ok).toBe(true)
    expect(h.createUserSpy).not.toHaveBeenCalled()
    expect(h.authUsers.size).toBe(1)
    expect(h.eventState.coupleUserId).toBe('orphan-uid')
    expect(h.authUsers.get('orphan-uid')?.password).toBe('654321')
  })

  it('rejects invalid phone numbers and purged events', async () => {
    const h = makeHarness()
    const invalidPhone = await provisionCoupleAccessCore({
      eventId: h.eventState.id,
      couplePhone: 'bukan-nomor',
      store: h.store,
      authAdmin: h.authAdmin,
      generatePin: () => '123456',
    })
    expect(invalidPhone).toMatchObject({ status: 400, ok: false, code: 'invalid_phone' })
    expect(h.createUserSpy).not.toHaveBeenCalled()

    const purgedHarness = makeHarness({ mediaPurgedAt: '2027-01-01T00:00:00.000Z' })
    const purgedRes = await provisionCoupleAccessCore({
      eventId: purgedHarness.eventState.id,
      couplePhone: '0812-3456-7890',
      store: purgedHarness.store,
      authAdmin: purgedHarness.authAdmin,
      generatePin: () => '123456',
    })
    expect(purgedRes).toMatchObject({ status: 400, ok: false, code: 'event_purged' })
  })
})

describe('couplePinLoginCore · authentication & failed-login error handling', () => {
  function makeLoginHarness(eventOverride?: Partial<LoginEventRecord>) {
    const failures = new Map<string, number>()
    const validEvent: LoginEventRecord = {
      id: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
      status: 'aktif',
      tenantActive: true,
      mediaPurgedAt: null,
      couplePhone: '6281234567890',
      coupleUserId: 'couple-auth-1',
      coupleActive: true,
      ...eventOverride,
    }
    const validEmail = buildCoupleInternalAuthEmail(validEvent.id)
    const signInSpy = vi.fn(async (email: string, password: string) => {
      if (email === validEmail && password === '482915') {
        return {
          ok: true as const,
          accessToken: 'jwt-access-token',
          refreshToken: 'jwt-refresh-token',
          role: 'couple',
          eventId: validEvent.id,
        }
      }
      return { ok: false as const }
    })

    const ports: CouplePinLoginPorts = {
      async getAttemptCount(key) {
        return failures.get(key) ?? 0
      },
      async recordFailure(key) {
        failures.set(key, (failures.get(key) ?? 0) + 1)
      },
      async clearFailures(key) {
        failures.delete(key)
      },
      async findEventBySlug(slug) {
        return slug === 'budi-siti' ? validEvent : null
      },
      signInWithPassword: signInSpy,
    }

    return { ports, failures, signInSpy, validEmail }
  }

  it('signs in server-side using internal email and returns session tokens without exposing internal email', async () => {
    const h = makeLoginHarness()
    const res = await couplePinLoginCore({
      eventSlug: 'budi-siti',
      phone: '0812-3456-7890',
      pin: '482915',
      clientIp: '203.0.113.10',
      ports: h.ports,
    })

    expect(res).toEqual({
      status: 200,
      ok: true,
      session: {
        access_token: 'jwt-access-token',
        refresh_token: 'jwt-refresh-token',
      },
    })
    expect(h.signInSpy).toHaveBeenCalledWith(h.validEmail, '482915')
    expect(JSON.stringify(res)).not.toContain('internal.neromoments.com')
  })

  it('returns generic 401 "Nomor HP atau PIN salah." on wrong PIN, wrong phone, unknown slug, purged/archived event, or paused access', async () => {
    const cases: { label: string; override?: Partial<LoginEventRecord>; slug?: string; phone?: string; pin?: string }[] = [
      { label: 'wrong PIN', pin: '999999' },
      { label: 'wrong phone', phone: '0819-0000-1111' },
      { label: 'invalid phone format', phone: 'bukan-hp' },
      { label: 'unknown slug', slug: 'tidak-ada' },
      { label: 'purged event', override: { mediaPurgedAt: '2027-01-01T00:00:00.000Z' } },
      { label: 'archived event', override: { status: 'arsip' } },
      { label: 'paused couple account', override: { coupleActive: false } },
      { label: 'suspended tenant', override: { tenantActive: false } },
      { label: 'missing couple_user_id', override: { coupleUserId: null } },
    ]

    for (const c of cases) {
      const h = makeLoginHarness(c.override)
      const res = await couplePinLoginCore({
        eventSlug: c.slug ?? 'budi-siti',
        phone: c.phone ?? '0812-3456-7890',
        pin: c.pin ?? '482915',
        clientIp: '203.0.113.20',
        ports: h.ports,
      })
      expect(res, c.label).toEqual({
        status: 401,
        ok: false,
        code: 'invalid_credentials',
        message: COUPLE_GENERIC_LOGIN_ERROR,
      })
    }
  })

  it('enforces per-IP + event_slug brute-force rate limiting (HTTP 429)', async () => {
    const h = makeLoginHarness()
    const ip = '203.0.113.55'

    for (let i = 0; i < COUPLE_LOGIN_MAX_ATTEMPTS; i++) {
      const attempt = await couplePinLoginCore({
        eventSlug: 'budi-siti',
        phone: '0812-3456-7890',
        pin: '000000',
        clientIp: ip,
        ports: h.ports,
      })
      expect(attempt.status).toBe(401)
    }

    const blocked = await couplePinLoginCore({
      eventSlug: 'budi-siti',
      phone: '0812-3456-7890',
      pin: '482915', // Even valid credentials are blocked once rate-limited
      clientIp: ip,
      ports: h.ports,
    })
    expect(blocked.status).toBe(429)
    expect(blocked).toMatchObject({ ok: false, code: 'rate_limited' })
  })
})
