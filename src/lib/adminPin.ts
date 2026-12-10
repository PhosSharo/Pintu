/**
 * PIN Admin — 6 angka, tanpa email/kata sandi di peramban tablet.
 *
 * PIN diverifikasi server-side lewat Edge Function `admin-pin-login` (pola yang
 * sama dengan `staff-login`): hash bcrypt tidak pernah meninggalkan database,
 * pembatas 5 percobaan / 30 detik disimpan di server, dan sesi Supabase asli
 * milik akun admin dipulihkan untuk tablet ini.
 *
 * Tidak ada satu pun `<input type="password">` di alur ini, jadi peramban tidak
 * punya apa pun untuk disimpan atau diisikan otomatis ke petugas berikutnya.
 */
import { getSupabase } from './supabase'
import { readClaims } from './session'
import { getPairedDevice } from '../data/device'

export interface AdminPinResult {
  ok: boolean
  message?: string
  /** Sisa detik bila PIN sedang dikunci. */
  lockedForSeconds?: number
}

/** Batas tunggu fungsi; tablet di tenda bisa menggantung tanpa galat. */
const LOGIN_TIMEOUT_MS = 12_000

const PIN_PATTERN = /^\d{6}$/

/**
 * Instansi tablet ini: dari sesi aktif bila ada, jika tidak dari acara yang
 * tersimpan di perangkat. Hanya ID non-rahasia yang dipakai untuk memilih PIN.
 */
export async function resolveTenantId(): Promise<string | null> {
  try {
    const { data } = await getSupabase().auth.getSession()
    const fromSession = readClaims(data.session).tenantId
    if (fromSession) return fromSession
  } catch {
    /* lanjut ke penanda perangkat */
  }
  return getPairedDevice()?.tenantId ?? null
}

/**
 * Apakah instansi dari sesi aktif sudah punya PIN Admin. Hanya boolean: hash,
 * waktu kunci, dan akun pemiliknya tidak pernah sampai ke klien.
 */
export async function isAdminPinSet(): Promise<boolean> {
  try {
    const { data, error } = await getSupabase().rpc('admin_pin_is_set')
    if (error) return false
    return Boolean(data)
  } catch {
    return false
  }
}

export async function setAdminPin(pin: string): Promise<AdminPinResult> {
  if (!PIN_PATTERN.test(pin)) return { ok: false, message: 'PIN Admin harus tepat 6 angka.' }
  try {
    const { error } = await getSupabase().rpc('set_admin_pin', { p_pin: pin })
    if (error) {
      return { ok: false, message: error.message?.includes('6 angka') ? error.message : 'Gagal menyimpan PIN Admin.' }
    }
    return { ok: true }
  } catch {
    return { ok: false, message: 'Gagal menghubungi server. Periksa sambungan lalu coba lagi.' }
  }
}

/** Verifikasi PIN Admin di server lalu pasang sesi admin di tablet ini. */
export async function loginAdminWithPin(params: {
  tenantId: string
  pin: string
}): Promise<AdminPinResult> {
  if (!PIN_PATTERN.test(params.pin)) return { ok: false, message: 'PIN Admin harus tepat 6 angka.' }

  const supabase = getSupabase()

  let timedOut = false
  const timeout = new Promise<never>((_, reject) => {
    setTimeout(() => {
      timedOut = true
      reject(new Error('timeout'))
    }, LOGIN_TIMEOUT_MS)
  })

  let data: unknown
  let error: unknown
  try {
    const res = await Promise.race([
      supabase.functions.invoke('admin-pin-login', {
        body: { tenant_id: params.tenantId, pin: params.pin },
      }),
      timeout,
    ])
    data = res.data
    error = res.error
  } catch {
    return {
      ok: false,
      message: timedOut
        ? 'Server tidak merespons. Periksa sambungan lalu coba lagi.'
        : 'Gagal menghubungi server. Periksa sambungan lalu coba lagi.',
    }
  }

  if (error) {
    let message = 'PIN Admin tidak dikenali.'
    let lockedForSeconds: number | undefined
    const body = (error as { context?: { body?: unknown } }).context?.body
    if (body && typeof body === 'object') {
      const record = body as Record<string, unknown>
      if (typeof record.message === 'string') message = record.message
      if (typeof record.locked_for_seconds === 'number') lockedForSeconds = record.locked_for_seconds
    }
    return { ok: false, message, lockedForSeconds }
  }

  const payload = (data ?? {}) as { access_token?: string; refresh_token?: string }
  if (!payload.access_token || !payload.refresh_token) {
    return { ok: false, message: 'Respons server tidak lengkap. Coba lagi.' }
  }

  const { error: sessionError } = await supabase.auth.setSession({
    access_token: payload.access_token,
    refresh_token: payload.refresh_token,
  })
  if (sessionError) return { ok: false, message: sessionError.message }

  return { ok: true }
}
