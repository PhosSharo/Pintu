/**
 * Login berbasis PIN staf.
 *
 * Alur: PIN dikirim ke Edge Function `staff-login` yang memverifikasi hash di
 * server (dengan pembatas percobaan di database) lalu mengembalikan token
 * Supabase asli milik akun bayangan staf. Dengan begitu RLS, Realtime, dan
 * penyegaran token bekerja native tanpa JWT kustom di peramban.
 */
import { getSupabase } from './supabase'
import type { Role } from '../data/types'

export interface StaffLoginResult {
  ok: boolean
  message?: string
  /** Sisa detik bila PIN sedang dikunci. */
  lockedForSeconds?: number
}

export async function loginStaffWithPin(params: { eventId: string; role: Role; pin: string }): Promise<StaffLoginResult> {
  if (!/^\d{4,6}$/.test(params.pin)) {
    return { ok: false, message: 'PIN harus terdiri dari 4 sampai 6 angka.' }
  }

  const supabase = getSupabase()
  const { data, error } = await supabase.functions.invoke('staff-login', {
    body: { event_id: params.eventId, role: params.role, pin: params.pin },
  })

  if (error) {
    // Edge Function mengembalikan pesan ramah pada body galat bila tersedia.
    let message = 'Gagal masuk. Periksa kembali PIN Anda.'
    let lockedForSeconds: number | undefined
    const context = (error as { context?: { body?: unknown } }).context
    const body = context?.body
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
