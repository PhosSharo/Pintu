/**
 * PIN Admin — 6 angka opsional yang dapat dinyalakan/dimatikan dan dilihat
 * kembali oleh admin instansi (terlindungi ketat di server).
 *
 * - Saat OFF: admin maupun gerbang panel tidak meminta PIN.
 * - Saat ON: numpad 6 angka memverifikasi PIN di server lewat Edge Function
 *   `admin-pin-login` (5 percobaan / 30 detik cooldown).
 * - Nilai `pinDisplay` hanya dapat dibaca melalui RPC khusus `customer_admin`
 *   (`get_admin_pin_state`); layar petugas hanya menerima boolean aktif/tidak.
 */
import { getSupabase } from './supabase'
import { parseEdgeFunctionError } from './edgeError'
import { readClaims } from './session'
import { getPairedDevice } from '../data/device'

export interface AdminPinState {
  hasPin: boolean
  enabled: boolean
  /** PIN 6 angka yang tersimpan untuk ditampilkan ke admin; `null` untuk PIN lama hash-only. */
  pinDisplay: string | null
}

export interface AdminPinResult {
  ok: boolean
  message?: string
  /** Sisa detik bila PIN sedang dikunci. */
  lockedForSeconds?: number
  state?: AdminPinState
}

/** Batas tunggu fungsi; tablet di tenda bisa menggantung tanpa galat. */
const LOGIN_TIMEOUT_MS = 12_000

const PIN_PATTERN = /^\d{6}$/

/**
 * Keputusan gerbang PIN Admin:
 * - Hanya meminta PIN jika PIN sudah dibuat DAN saklarnya dalam keadaan aktif (`enabled`).
 * - Saat saklar mati (`enabled: false`), gerbang langsung lewat tanpa hambatan.
 */
export function resolveAdminPinGateAction(
  state: Pick<AdminPinState, 'hasPin' | 'enabled'> | null | undefined,
): 'prompt_pin' | 'direct_access' {
  if (!state || !state.hasPin || !state.enabled) return 'direct_access'
  return 'prompt_pin'
}

/**
 * Menentukan aksi saat admin menekan saklar On/Off PIN Admin:
 * - Menyalakan saat belum pernah punya PIN -> buka modal buat PIN dulu (`setup_required`).
 * - Menyalakan/mematikan saat PIN sudah ada -> langsung toggle di server (`toggle`).
 */
export function resolveAdminPinToggleAction(
  state: Pick<AdminPinState, 'hasPin' | 'enabled'>,
  nextEnabled: boolean,
): 'toggle' | 'setup_required' {
  if (nextEnabled && !state.hasPin) return 'setup_required'
  return 'toggle'
}

function parsePinState(raw: unknown): AdminPinState {
  const row = (raw ?? {}) as Record<string, unknown>
  const hasPin = Boolean(row.has_pin ?? row.is_set)
  const enabled = hasPin && Boolean(row.enabled ?? true)
  const pinDisplay =
    typeof row.pin_display === 'string' && /^\d{6}$/.test(row.pin_display.trim())
      ? row.pin_display.trim()
      : null
  return { hasPin, enabled, pinDisplay }
}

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
 * Apakah instansi memiliki PIN Admin yang sedang AKTIF.
 * - Bila `tenantId` diberikan (mis. tablet terpasang sebelum sesi staf mulai),
 *   memeriksa lewat RPC publik `tenant_admin_pin_enabled` (boolean saja).
 * - Bila tanpa argumen, memeriksa instansi dari JWT aktif lewat `admin_pin_is_set`.
 */
export async function isAdminPinSet(tenantId?: string | null): Promise<boolean> {
  const supabase = getSupabase()
  if (tenantId) {
    try {
      const { data, error } = await supabase.rpc('tenant_admin_pin_enabled', { p_tenant_id: tenantId })
      if (!error) return Boolean(data)
    } catch {
      /* fallback ke admin_pin_is_set bila migrasi belum diterapkan */
    }
  }
  try {
    const { data, error } = await supabase.rpc('admin_pin_is_set')
    if (error) return false
    return Boolean(data)
  } catch {
    return false
  }
}

/**
 * Status lengkap PIN Admin khusus sesi `customer_admin` (termasuk status
 * aktif/nonaktif dan `pinDisplay` untuk tombol tampilkan/salin).
 */
export async function getAdminPinState(): Promise<AdminPinState> {
  try {
    const { data, error } = await getSupabase().rpc('get_admin_pin_state')
    if (!error && data && typeof data === 'object') {
      return parsePinState(data)
    }
  } catch {
    /* fallback ke RPC lama bila migrasi belum diterapkan */
  }
  const active = await isAdminPinSet()
  return { hasPin: active, enabled: active, pinDisplay: null }
}

export async function setAdminPin(pin: string): Promise<AdminPinResult> {
  if (!PIN_PATTERN.test(pin)) return { ok: false, message: 'PIN Admin harus tepat 6 angka.' }
  try {
    const { data, error } = await getSupabase().rpc('set_admin_pin', { p_pin: pin })
    if (error) {
      return {
        ok: false,
        message: error.message?.includes('6 angka') ? error.message : 'Gagal menyimpan PIN Admin.',
      }
    }
    const state = data && typeof data === 'object' ? parsePinState({ ...data, pin_display: pin }) : {
      hasPin: true,
      enabled: true,
      pinDisplay: pin,
    }
    return { ok: true, state }
  } catch {
    return { ok: false, message: 'Gagal menghubungi server. Periksa sambungan lalu coba lagi.' }
  }
}

export async function setAdminPinEnabled(enabled: boolean): Promise<AdminPinResult> {
  try {
    const { data, error } = await getSupabase().rpc('set_admin_pin_enabled', { p_enabled: enabled })
    if (error) {
      return {
        ok: false,
        message: error.message || 'Gagal mengubah status PIN Admin.',
      }
    }
    return { ok: true, state: parsePinState(data) }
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
  let timeoutId: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timeoutId = setTimeout(() => {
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
  } finally {
    if (timeoutId !== undefined) clearTimeout(timeoutId)
  }

  if (error) {
    const parsed = await parseEdgeFunctionError(error)
    return {
      ok: false,
      message: parsed.message ?? 'PIN Admin tidak dikenali.',
      lockedForSeconds: parsed.lockedForSeconds,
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
  if (sessionError) return { ok: false, message: sessionError.message }

  return { ok: true }
}
