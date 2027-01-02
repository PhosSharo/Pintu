// Edge Function: couple-pin-login (Public, rate-limited)
// Masuk Portal Pengantin di `{slug}.neromoments.com` cukup dengan Nomor HP + PIN.
//
// Keamanan:
//   - Email internal `couple.${event.id}@internal.neromoments.com` hanya dipakai
//     di server untuk `signInWithPassword` (klien anon) dan tidak pernah dikirim ke browser.
//   - Rate limiting per IP + `event_slug` via tabel `admin_login_attempts`.
//   - Seluruh kegagalan autentikasi mengembalikan HTTP 401 generik `"Nomor HP atau PIN salah."`
//     agar penyerang tidak dapat mengenumerasi nomor HP maupun status acara.

import { createClient } from 'npm:@supabase/supabase-js@2'
import {
  buildCoupleInternalAuthEmail,
  clientIp,
  normalizeIndonesianPhone,
  sha256Hex,
} from '../_shared/phone.ts'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

const MAX_ATTEMPTS = 10
const WINDOW_MINUTES = 10
const GENERIC_AUTH_ERROR = 'Nomor HP atau PIN salah.'
const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

interface LoginPayload {
  event_slug?: string
  phone?: string
  pin?: string
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  if (req.method !== 'POST') {
    return json({ ok: false, code: 'method_not_allowed', message: 'Metode tidak didukung.' }, 405)
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL')
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY')
  if (!supabaseUrl || !serviceKey || !anonKey) {
    return json({ ok: false, code: 'server_error', message: 'Konfigurasi server belum lengkap.' }, 500)
  }

  let body: LoginPayload
  try {
    body = (await req.json()) as LoginPayload
  } catch {
    return json({ ok: false, code: 'invalid_credentials', message: GENERIC_AUTH_ERROR }, 401)
  }

  const eventSlug = (body.event_slug ?? '').trim().toLowerCase()
  const normalizedPhone = normalizeIndonesianPhone(body.phone)
  const pin = (body.pin ?? '').trim()

  if (!eventSlug || eventSlug.length > 64 || !SLUG_RE.test(eventSlug)) {
    return json({ ok: false, code: 'invalid_credentials', message: GENERIC_AUTH_ERROR }, 401)
  }

  const admin = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } })
  const attemptKey = await sha256Hex(`couple-pin-login::${eventSlug}::${clientIp(req)}`)
  const since = new Date(Date.now() - WINDOW_MINUTES * 60_000).toISOString()

  // 1. Pembatasan percobaan brute-force per IP + event_slug
  await admin.from('admin_login_attempts').delete().eq('attempt_key', attemptKey).lt('created_at', since)
  const { count: attempts } = await admin
    .from('admin_login_attempts')
    .select('id', { count: 'exact', head: true })
    .eq('attempt_key', attemptKey)
    .gte('created_at', since)

  if ((attempts ?? 0) >= MAX_ATTEMPTS) {
    return json(
      {
        ok: false,
        code: 'rate_limited',
        message: 'Terlalu banyak percobaan masuk. Tunggu beberapa menit lalu coba lagi.',
      },
      429,
    )
  }

  const failGeneric = async () => {
    await admin.from('admin_login_attempts').insert({ attempt_key: attemptKey })
    return json({ ok: false, code: 'invalid_credentials', message: GENERIC_AUTH_ERROR }, 401)
  }

  if (!normalizedPhone || !pin || pin.length < 6 || pin.length > 72) {
    return await failGeneric()
  }

  // 2. Cari acara aktif & belum dihapus medianya berdasarkan `portal_slug` (fallback `slug`)
  let { data: eventRow } = await admin
    .from('events')
    .select('id, tenant_id, status, media_purged_at, couple_phone, couple_user_id')
    .eq('portal_slug', eventSlug)
    .maybeSingle()

  if (!eventRow) {
    const bySlug = await admin
      .from('events')
      .select('id, tenant_id, status, media_purged_at, couple_phone, couple_user_id')
      .eq('slug', eventSlug)
      .maybeSingle()
    eventRow = bySlug.data
  }

  if (!eventRow || eventRow.status !== 'aktif' || eventRow.media_purged_at !== null) {
    return await failGeneric()
  }

  const { data: tenantRow } = await admin
    .from('tenants')
    .select('id, status')
    .eq('id', eventRow.tenant_id)
    .maybeSingle()

  if (!tenantRow || tenantRow.status !== 'active') {
    return await failGeneric()
  }

  const { data: accountRow } = await admin
    .from('event_couple_accounts')
    .select('auth_user_id, auth_email, phone, active')
    .eq('event_id', eventRow.id)
    .maybeSingle()

  const storedUserId = eventRow.couple_user_id ?? accountRow?.auth_user_id ?? null
  const storedPhone = eventRow.couple_phone ?? accountRow?.phone ?? null
  const isActive = accountRow ? Boolean(accountRow.active) : Boolean(storedUserId)

  if (!storedUserId || !storedPhone || !isActive || storedPhone !== normalizedPhone) {
    return await failGeneric()
  }

  // 3. Autentikasi server-side memakai anon client (email internal tidak pernah terekspos ke browser)
  const canonicalEmail = buildCoupleInternalAuthEmail(eventRow.id)
  const authEmail =
    accountRow?.auth_email && accountRow.auth_email.trim().toLowerCase() !== canonicalEmail
      ? accountRow.auth_email.trim().toLowerCase()
      : canonicalEmail

  const anonClient = createClient(supabaseUrl, anonKey, { auth: { persistSession: false } })
  const { data: signed, error: signInErr } = await anonClient.auth.signInWithPassword({
    email: authEmail,
    password: pin,
  })

  if (signInErr || !signed.session || !signed.user) {
    return await failGeneric()
  }

  const meta = (signed.user.app_metadata ?? {}) as Record<string, unknown>
  if (meta.role !== 'couple' || meta.event_id !== eventRow.id) {
    return await failGeneric()
  }

  // Bersihkan riwayat gagal setelah login berhasil
  await admin.from('admin_login_attempts').delete().eq('attempt_key', attemptKey)

  return json({
    ok: true,
    session: {
      access_token: signed.session.access_token,
      refresh_token: signed.session.refresh_token,
    },
  })
})
