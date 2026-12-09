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

/** Batas tunggu fungsi login. Tanpa ini, tablet bisa "memutar" selamanya. */
const LOGIN_TIMEOUT_MS = 12_000

export async function loginStaffWithPin(params: { eventId: string; role: Role; pin: string }): Promise<StaffLoginResult> {
  if (!/^\d{4,6}$/.test(params.pin)) {
    return { ok: false, message: 'PIN harus terdiri dari 4 sampai 6 angka.' }
  }

  const supabase = getSupabase()

  // Jaringan tenda bisa menggantung tanpa galat. Tanpa batas waktu, layar
  // berhenti di "Memeriksa…" selamanya — itulah keluhan "gagal diam-diam".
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
      supabase.functions.invoke('staff-login', {
        body: { event_id: params.eventId, role: params.role, pin: params.pin },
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
