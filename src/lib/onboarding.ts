/**
 * Klien untuk alur aktivasi & onboarding.
 *
 * Kode aktivasi TIDAK PERNAH divalidasi di peramban: semuanya ditangani Edge
 * Function `redeem-activation` yang menyimpan kode sebagai hash, membatasi
 * percobaan, dan membuat akun admin dengan `email_confirm: true`.
 */
import { getSupabase } from './supabase'

export interface RedeemResult {
  ok: boolean
  message?: string
  tenantId?: string
  tenantName?: string
}

const REDEEM_TIMEOUT_MS = 12_000

export async function redeemActivationCode(input: {
  code: string
  email: string
  password: string
}): Promise<RedeemResult> {
  let timeoutId: ReturnType<typeof setTimeout> | undefined
  let timedOut = false
  const timeout = new Promise<never>((_, reject) => {
    timeoutId = setTimeout(() => {
      timedOut = true
      reject(new Error('timeout'))
    }, REDEEM_TIMEOUT_MS)
  })

  let data: unknown
  let error: unknown
  try {
    const res = await Promise.race([
      getSupabase().functions.invoke('redeem-activation', {
        body: input,
      }),
      timeout,
    ])
    data = res.data
    error = res.error
  } catch {
    return {
      ok: false,
      message: timedOut
        ? 'Server aktivasi tidak merespons tepat waktu. Periksa sambungan internet lalu coba lagi.'
        : 'Gagal menghubungi server aktivasi. Periksa sambungan internet lalu coba lagi.',
    }
  } finally {
    if (timeoutId !== undefined) clearTimeout(timeoutId)
  }

  if (error) {
    let message = 'Kode lisensi tidak dapat diproses. Periksa kembali lalu coba lagi.'
    const context = (error as { context?: { body?: unknown; json?: () => Promise<unknown> } }).context
    const body = context?.body
    if (body && typeof body === 'object' && typeof (body as Record<string, unknown>).message === 'string') {
      message = (body as Record<string, unknown>).message as string
    } else if (typeof context?.json === 'function') {
      try {
        const parsed = (await context.json()) as Record<string, unknown>
        if (typeof parsed.message === 'string') message = parsed.message
      } catch {
        /* pakai pesan bawaan */
      }
    }
    return { ok: false, message }
  }

  const payload = (data ?? {}) as { tenant_id?: string; tenant_name?: string }
  return {
    ok: true,
    tenantId: payload.tenant_id,
    tenantName: payload.tenant_name,
  }
}

/** Masuk sebagai admin dengan email + kata sandi. Menolak akun non-admin penyelenggara. */
export async function signInAdmin(email: string, password: string): Promise<{ ok: boolean; message?: string }> {
  const { data, error } = await getSupabase().auth.signInWithPassword({ email: email.trim(), password })
  if (error) {
    const message = error.message.toLowerCase().includes('invalid')
      ? 'Email atau kata sandi salah.'
      : error.message
    return { ok: false, message }
  }
  const role = (data.user?.app_metadata as Record<string, unknown> | undefined)?.role
  if (role !== 'customer_admin') {
    await getSupabase().auth.signOut()
    return { ok: false, message: 'Akun ini bukan akun admin penyelenggara.' }
  }
  return { ok: true }
}
