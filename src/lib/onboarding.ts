/**
 * Klien untuk alur aktivasi, masuk admin (Email atau Nomor HP), & profil nomor HP.
 *
 * - Kode lisensi divalidasi di Edge Function `redeem-activation` (terima 8 karakter
 *   `XXXX-XXXX` maupun kode lama 16/24 karakter).
 * - Masuk admin menerima Email (langsung ke Supabase Auth) atau Nomor HP Indonesia
 *   (diselesaikan aman di Edge Function `admin-login` tanpa biaya SMS OTP dan tanpa
 *   membocorkan apakah akun terdaftar).
 */
import { getSupabase } from './supabase'
import { parseEdgeFunctionError } from './edgeError'
import { normalizeIndonesianPhone, parseAdminIdentifier } from './adminIdentity'

export interface RedeemResult {
  ok: boolean
  message?: string
  tenantId?: string
  tenantName?: string
}

export interface AdminProfileInfo {
  email: string | null
  phone: string | null
  hasRealEmail: boolean
  isShadowPinSession: boolean
}

const REQUEST_TIMEOUT_MS = 12_000
const GENERIC_SIGN_IN_ERROR = 'Email/Nomor HP atau kata sandi salah.'

async function invokeWithTimeout<T>(promise: Promise<T>, timeoutMs = REQUEST_TIMEOUT_MS): Promise<T> {
  let timeoutId: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timeoutId = setTimeout(() => reject(new Error('timeout')), timeoutMs)
  })
  try {
    return await Promise.race([promise, timeout])
  } finally {
    if (timeoutId !== undefined) clearTimeout(timeoutId)
  }
}

export async function redeemActivationCode(input: {
  code: string
  identifier?: string
  email?: string
  password: string
}): Promise<RedeemResult> {
  const rawIdentifier = (input.identifier ?? input.email ?? '').trim()
  const parsed = parseAdminIdentifier(rawIdentifier)
  if (parsed.kind === 'invalid') {
    return { ok: false, message: 'Masukkan email atau nomor HP Indonesia yang valid.' }
  }

  let data: unknown
  let error: unknown
  try {
    const res = await invokeWithTimeout(
      getSupabase().functions.invoke('redeem-activation', {
        body: {
          code: input.code,
          identifier: parsed.kind === 'email' ? parsed.email : parsed.phone,
          ...(parsed.kind === 'email' ? { email: parsed.email } : {}),
          password: input.password,
        },
      }),
    )
    data = res.data
    error = res.error
  } catch (err) {
    const isTimeout = err instanceof Error && err.message === 'timeout'
    return {
      ok: false,
      message: isTimeout
        ? 'Server aktivasi tidak merespons tepat waktu. Periksa sambungan internet lalu coba lagi.'
        : 'Gagal menghubungi server aktivasi. Periksa sambungan internet lalu coba lagi.',
    }
  }

  if (error) {
    const parsedErr = await parseEdgeFunctionError(error)
    if (parsedErr.isNetworkError) {
      return {
        ok: false,
        message: 'Gagal menghubungi server aktivasi. Periksa sambungan internet lalu coba lagi.',
      }
    }
    return {
      ok: false,
      message: parsedErr.message ?? 'Kode lisensi tidak dapat diproses. Periksa kembali lalu coba lagi.',
    }
  }

  const payload = (data ?? {}) as { tenant_id?: string; tenant_name?: string }
  return {
    ok: true,
    tenantId: payload.tenant_id,
    tenantName: payload.tenant_name,
  }
}

/**
 * Masuk sebagai admin dengan Email ATAU Nomor HP Indonesia + kata sandi.
 * Tidak pernah membocorkan apakah akun terdaftar atau tidak.
 */
export async function signInAdmin(
  identifier: string,
  password: string,
): Promise<{ ok: boolean; message?: string }> {
  const parsed = parseAdminIdentifier(identifier)
  if (parsed.kind === 'invalid') {
    return { ok: false, message: 'Masukkan email atau nomor HP Indonesia yang valid.' }
  }
  if (!password) {
    return { ok: false, message: 'Kata sandi wajib diisi.' }
  }

  const supabase = getSupabase()

  if (parsed.kind === 'email') {
    const { data, error } = await supabase.auth.signInWithPassword({
      email: parsed.email,
      password,
    })
    if (error) {
      const msg = error.message.toLowerCase()
      return {
        ok: false,
        message: msg.includes('invalid') || msg.includes('credentials') ? GENERIC_SIGN_IN_ERROR : error.message,
      }
    }
    const role = (data.user?.app_metadata as Record<string, unknown> | undefined)?.role
    if (role !== 'customer_admin') {
      await supabase.auth.signOut()
      return { ok: false, message: GENERIC_SIGN_IN_ERROR }
    }
    return { ok: true }
  }

  // Identifier berupa Nomor HP: selesaikan & autentikasi aman di Edge Function `admin-login`.
  let data: unknown
  let error: unknown
  try {
    const res = await invokeWithTimeout(
      supabase.functions.invoke('admin-login', {
        body: { identifier: parsed.phone, password },
      }),
    )
    data = res.data
    error = res.error
  } catch (err) {
    const isTimeout = err instanceof Error && err.message === 'timeout'
    return {
      ok: false,
      message: isTimeout
        ? 'Server tidak merespons tepat waktu. Periksa sambungan internet lalu coba lagi.'
        : 'Gagal menghubungi server. Periksa sambungan internet lalu coba lagi.',
    }
  }

  if (error) {
    const parsedErr = await parseEdgeFunctionError(error)
    if (parsedErr.isNetworkError) {
      return { ok: false, message: 'Gagal menghubungi server. Periksa sambungan internet lalu coba lagi.' }
    }
    if (parsedErr.status === 404 && !parsedErr.code) {
      return {
        ok: false,
        message: 'Layanan masuk dengan nomor HP belum tersedia di server. Gunakan email atau hubungi pengelola.',
      }
    }
    return {
      ok: false,
      message: parsedErr.message ?? GENERIC_SIGN_IN_ERROR,
    }
  }

  const payload = (data ?? {}) as { access_token?: string; refresh_token?: string }
  if (!payload.access_token || !payload.refresh_token) {
    return { ok: false, message: 'Respons server tidak lengkap. Coba lagi.' }
  }

  const { error: sessionError } = await supabase.auth.setSession({
    access_token: payload.access_token,
    refresh_token: payload.refresh_token,
  })
  if (sessionError) {
    return { ok: false, message: sessionError.message }
  }

  return { ok: true }
}

/** Membaca email & nomor HP login akun admin yang sedang masuk. */
export async function getMyAdminProfile(): Promise<AdminProfileInfo | null> {
  try {
    const { data, error } = await getSupabase().rpc('get_my_admin_profile')
    if (error || !data || typeof data !== 'object') return null
    const row = data as Record<string, unknown>
    return {
      email: typeof row.email === 'string' && row.email.trim() ? row.email.trim() : null,
      phone: typeof row.phone === 'string' && row.phone.trim() ? row.phone.trim() : null,
      hasRealEmail: Boolean(row.has_real_email),
      isShadowPinSession: Boolean(row.is_shadow_pin_session),
    }
  } catch {
    return null
  }
}

/** Menyimpan atau mengosongkan Nomor HP login milik akun admin yang sedang masuk. */
export async function updateMyAdminPhone(rawPhone: string): Promise<{
  ok: boolean
  message?: string
  profile?: AdminProfileInfo
}> {
  const trimmed = rawPhone.trim()
  let payloadPhone = ''
  if (trimmed) {
    const normalized = normalizeIndonesianPhone(trimmed)
    if (!normalized) {
      return {
        ok: false,
        message: 'Format nomor HP tidak valid. Contoh: 081234567890 atau +6281234567890.',
      }
    }
    payloadPhone = normalized
  }

  try {
    const { data, error } = await getSupabase().rpc('update_my_admin_phone', {
      p_phone: payloadPhone,
    })
    if (error) {
      return { ok: false, message: error.message || 'Gagal menyimpan nomor HP.' }
    }
    const row = (data ?? {}) as Record<string, unknown>
    return {
      ok: true,
      profile: {
        email: typeof row.email === 'string' && row.email.trim() ? row.email.trim() : null,
        phone: typeof row.phone === 'string' && row.phone.trim() ? row.phone.trim() : null,
        hasRealEmail: Boolean(row.has_real_email),
        isShadowPinSession: Boolean(row.is_shadow_pin_session),
      },
    }
  } catch {
    return { ok: false, message: 'Gagal menghubungi server. Periksa sambungan lalu coba lagi.' }
  }
}
