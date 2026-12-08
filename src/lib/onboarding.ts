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

export async function redeemActivationCode(input: {
  code: string
  email: string
  password: string
}): Promise<RedeemResult> {
  const { data, error } = await getSupabase().functions.invoke('redeem-activation', {
    body: input,
  })

  if (error) {
    let message = 'Kode aktivasi tidak dapat diproses. Periksa kembali lalu coba lagi.'
    const context = (error as { context?: { body?: unknown } }).context
    const body = context?.body
    if (body && typeof body === 'object' && typeof (body as Record<string, unknown>).message === 'string') {
      message = (body as Record<string, unknown>).message as string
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

/** Masuk sebagai admin dengan email + kata sandi setelah aktivasi selesai. */
export async function signInAdmin(email: string, password: string): Promise<{ ok: boolean; message?: string }> {
  const { error } = await getSupabase().auth.signInWithPassword({ email: email.trim(), password })
  if (!error) return { ok: true }
  const message = error.message.toLowerCase().includes('invalid')
    ? 'Email atau kata sandi salah.'
    : error.message
  return { ok: false, message }
}
