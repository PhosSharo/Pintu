/**
 * Inti logika murni & dapat diuji (dependency-injected) untuk:
 * 1. Provisioning akses pengantin idempoten (`provision-couple-access`)
 * 2. Login pengantin Nomor HP + PIN terproteksi rate-limit (`couple-pin-login`)
 * 3. Audit pemakaian ulang akun bayangan kru (`staff-login`)
 *
 * Selaras 1:1 dengan implementasi Edge Functions sehingga perilaku idempoten,
 * anti-duplikat `auth.users`, dan penanganan galat login dapat diuji ketat di Vitest.
 */
import {
  buildCoupleInternalAuthEmail,
  isValidCouplePin,
  normalizeIndonesianPhone,
} from './phone'

export const COUPLE_GENERIC_LOGIN_ERROR = 'Nomor HP atau PIN salah.'
export const COUPLE_LOGIN_MAX_ATTEMPTS = 10

export interface ProvisionEventRecord {
  id: string
  tenantId: string
  name: string
  couplePhone: string | null
  coupleUserId: string | null
  mediaPurgedAt: string | null
  active: boolean
}

export interface AuthAdminPort {
  findUserIdByEmail(email: string): Promise<string | null>
  createUser(input: {
    email: string
    password: string
    emailConfirm: boolean
    appMetadata: Record<string, unknown>
  }): Promise<{ userId: string }>
  updateUserById(
    userId: string,
    input: {
      email?: string
      password?: string
      emailConfirm?: boolean
      appMetadata?: Record<string, unknown>
      banned?: boolean
    },
  ): Promise<void>
}

export interface ProvisionStorePort {
  getEvent(eventId: string): Promise<ProvisionEventRecord | null>
  saveCoupleLink(input: {
    eventId: string
    couplePhone: string
    coupleUserId: string
    authEmail: string
    active: boolean
  }): Promise<void>
}

export type ProvisionCoreResult =
  | { status: 200; ok: true; phone: string; pin?: string; created: boolean; reset: boolean; active: boolean }
  | { status: 400 | 404; ok: false; code: string; message: string }

/**
 * Menjalankan alur provisioning akses pengantin secara deterministik & idempoten:
 * - Tidak pernah membuat user Auth duplikat untuk `event_id` yang sama.
 * - PIN hanya dikembalikan saat `created: true` atau `reset: true`, tidak pernah disimpan plaintext.
 */
export async function provisionCoupleAccessCore(params: {
  eventId: string
  couplePhone: string
  resetPin?: boolean
  active?: boolean
  store: ProvisionStorePort
  authAdmin: AuthAdminPort
  generatePin: () => string
}): Promise<ProvisionCoreResult> {
  const normalizedPhone = normalizeIndonesianPhone(params.couplePhone)
  if (!normalizedPhone) {
    return {
      status: 400,
      ok: false,
      code: 'invalid_phone',
      message: 'Masukkan nomor HP / WhatsApp Indonesia yang valid (10–15 digit).',
    }
  }

  const ev = await params.store.getEvent(params.eventId)
  if (!ev) {
    return { status: 404, ok: false, code: 'not_found', message: 'Acara tidak ditemukan.' }
  }
  if (ev.mediaPurgedAt) {
    return {
      status: 400,
      ok: false,
      code: 'event_purged',
      message: 'Media acara ini sudah dihapus dan acara telah diarsipkan.',
    }
  }

  const internalEmail = buildCoupleInternalAuthEmail(ev.id)
  const desiredActive = params.active === undefined ? ev.active : params.active
  const appMetadata = {
    role: 'couple',
    event_id: ev.id,
    tenant_id: ev.tenantId,
    phone: normalizedPhone,
  }

  let coupleUserId = ev.coupleUserId
  if (!coupleUserId) {
    coupleUserId = await params.authAdmin.findUserIdByEmail(internalEmail)
  }

  if (!coupleUserId) {
    const pin = params.generatePin()
    if (!isValidCouplePin(pin)) {
      throw new Error('Generator PIN harus menghasilkan tepat 6 digit angka.')
    }
    const created = await params.authAdmin.createUser({
      email: internalEmail,
      password: pin,
      emailConfirm: true,
      appMetadata,
    })
    coupleUserId = created.userId

    await params.store.saveCoupleLink({
      eventId: ev.id,
      couplePhone: normalizedPhone,
      coupleUserId,
      authEmail: internalEmail,
      active: desiredActive,
    })

    return {
      status: 200,
      ok: true,
      phone: normalizedPhone,
      pin,
      created: true,
      reset: false,
      active: desiredActive,
    }
  }

  const newPin = params.resetPin ? params.generatePin() : undefined
  await params.authAdmin.updateUserById(coupleUserId, {
    email: internalEmail,
    emailConfirm: true,
    appMetadata,
    banned: !desiredActive,
    ...(newPin ? { password: newPin } : {}),
  })

  await params.store.saveCoupleLink({
    eventId: ev.id,
    couplePhone: normalizedPhone,
    coupleUserId,
    authEmail: internalEmail,
    active: desiredActive,
  })

  return {
    status: 200,
    ok: true,
    phone: normalizedPhone,
    ...(newPin ? { pin: newPin } : {}),
    created: false,
    reset: Boolean(newPin),
    active: desiredActive,
  }
}

export interface LoginEventRecord {
  id: string
  status: 'aktif' | 'arsip'
  tenantActive: boolean
  mediaPurgedAt: string | null
  couplePhone: string | null
  coupleUserId: string | null
  coupleActive: boolean
}

export interface CouplePinLoginPorts {
  getAttemptCount(key: string): Promise<number>
  recordFailure(key: string): Promise<void>
  clearFailures(key: string): Promise<void>
  findEventBySlug(slug: string): Promise<LoginEventRecord | null>
  signInWithPassword(
    email: string,
    password: string,
  ): Promise<
    | { ok: true; accessToken: string; refreshToken: string; role: string; eventId: string }
    | { ok: false }
  >
}

export type CouplePinLoginCoreResult =
  | { status: 200; ok: true; session: { access_token: string; refresh_token: string } }
  | { status: 401; ok: false; code: 'invalid_credentials'; message: typeof COUPLE_GENERIC_LOGIN_ERROR }
  | { status: 429; ok: false; code: 'rate_limited'; message: string }

/**
 * Alur login pengantin (`couple-pin-login`):
 * - Rate limit per IP + `event_slug`.
 * - Setiap kegagalan mengembalikan HTTP 401 generik `"Nomor HP atau PIN salah."`
 *   tanpa membocorkan email internal maupun keberadaan nomor/acara.
 */
export async function couplePinLoginCore(params: {
  eventSlug: string
  phone: string
  pin: string
  clientIp: string
  ports: CouplePinLoginPorts
}): Promise<CouplePinLoginCoreResult> {
  const slug = params.eventSlug.trim().toLowerCase()
  if (!slug || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) {
    return {
      status: 401,
      ok: false,
      code: 'invalid_credentials',
      message: COUPLE_GENERIC_LOGIN_ERROR,
    }
  }

  const rateKey = `couple-pin-login::${slug}::${params.clientIp}`
  const attempts = await params.ports.getAttemptCount(rateKey)
  if (attempts >= COUPLE_LOGIN_MAX_ATTEMPTS) {
    return {
      status: 429,
      ok: false,
      code: 'rate_limited',
      message: 'Terlalu banyak percobaan masuk. Tunggu beberapa menit lalu coba lagi.',
    }
  }

  const fail = async (): Promise<CouplePinLoginCoreResult> => {
    await params.ports.recordFailure(rateKey)
    return {
      status: 401,
      ok: false,
      code: 'invalid_credentials',
      message: COUPLE_GENERIC_LOGIN_ERROR,
    }
  }

  const normalizedPhone = normalizeIndonesianPhone(params.phone)
  const cleanPin = params.pin.trim()
  if (!normalizedPhone || cleanPin.length < 6 || cleanPin.length > 72) {
    return fail()
  }

  const ev = await params.ports.findEventBySlug(slug)
  if (
    !ev ||
    ev.status !== 'aktif' ||
    !ev.tenantActive ||
    ev.mediaPurgedAt !== null ||
    !ev.coupleUserId ||
    !ev.couplePhone ||
    !ev.coupleActive ||
    ev.couplePhone !== normalizedPhone
  ) {
    return fail()
  }

  const internalEmail = buildCoupleInternalAuthEmail(ev.id)
  const signed = await params.ports.signInWithPassword(internalEmail, cleanPin)
  if (!signed.ok || signed.role !== 'couple' || signed.eventId !== ev.id) {
    return fail()
  }

  await params.ports.clearFailures(rateKey)
  return {
    status: 200,
    ok: true,
    session: {
      access_token: signed.accessToken,
      refresh_token: signed.refreshToken,
    },
  }
}
