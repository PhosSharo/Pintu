/**
 * Klien Supabase tunggal untuk seluruh aplikasi.
 *
 * Satu-satunya tempat yang membaca `import.meta.env`. Hanya kunci publik (anon /
 * publishable) yang boleh ada di sini; `service_role` tidak pernah dipakai di
 * aplikasi klien.
 */
import { createClient, type SupabaseClient } from '@supabase/supabase-js'

export const SUPABASE_URL: string = (import.meta.env.VITE_SUPABASE_URL ?? '').trim()
export const SUPABASE_ANON_KEY: string = (import.meta.env.VITE_SUPABASE_ANON_KEY ?? '').trim()
export const SUPABASE_AUTH_STORAGE_KEY = 'pintu:auth:v1'

export const isSupabaseConfigured = Boolean(SUPABASE_URL && SUPABASE_ANON_KEY)

let client: SupabaseClient | null = null

/** Klien dibuat malas agar aplikasi tetap dapat merender pesan konfigurasi yang ramah. */
export function getSupabase(): SupabaseClient {
  if (!isSupabaseConfigured) {
    throw new Error(
      'Supabase belum dikonfigurasi. Isi VITE_SUPABASE_URL dan VITE_SUPABASE_ANON_KEY pada berkas .env.local.',
    )
  }
  if (!client) {
    client = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: false,
        storageKey: SUPABASE_AUTH_STORAGE_KEY,
      },
      realtime: { params: { eventsPerSecond: 20 } },
    })
  }
  return client
}
