// Edge Function: admin-login
// Masuk Admin penyelenggara memakai Email ATAU Nomor HP Indonesia (tanpa SMS OTP).
//
// - Bila identifier adalah email: langsung verifikasi lewat `signInWithPassword`.
// - Bila identifier adalah nomor HP: normalisasi (`08...`/`+62...`/`62...` -> `62...`),
//   cari akun `customer_admin` di `public.admin_profiles` memakai `service_role`
//   (fallback `wa.<phone>@pintu.local`), lalu verifikasi kata sandi di server.
// - Pembatas percobaan per IP (`admin_login_attempts`) dan pesan galat generik
//   `"Email/Nomor HP atau kata sandi salah."` mencegah enumerasi akun.

import { createClient } from 'npm:@supabase/supabase-js@2'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

const MAX_ATTEMPTS = 12
const WINDOW_MINUTES = 10
const GENERIC_AUTH_ERROR = 'Email/Nomor HP atau kata sandi salah.'
const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/
const PHONE_ALLOWED_RE = /^[+\d\s().-]+$/
const CANONICAL_PHONE_RE = /^62\d{8,13}$/

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
}

function normalizeIndonesianPhone(raw: string): string | null {
  const trimmed = raw.trim()
  if (!trimmed || trimmed.includes('@') || !PHONE_ALLOWED_RE.test(trimmed)) return null
  let digits = trimmed.replace(/\D/g, '')
  if (!digits) return null
  if (digits.startsWith('0062')) digits = `62${digits.slice(4)}`
  else if (digits.startsWith('0')) digits = `62${digits.slice(1)}`
  else if (digits.startsWith('8') && digits.length >= 8 && digits.length <= 13) digits = `62${digits}`
  if (digits.startsWith('620')) digits = `62${digits.slice(2).replace(/^0+/, '')}`
  return CANONICAL_PHONE_RE.test(digits) ? digits : null
}

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
}

function clientIp(req: Request): string {
  const cfIp = req.headers.get('cf-connecting-ip')?.trim()
  if (cfIp) return cfIp
  const realIp = req.headers.get('x-real-ip')?.trim()
  if (realIp) return realIp
  const forwarded = req.headers.get('x-forwarded-for')
  if (forwarded) {
    const parts = forwarded.split(',').map((s) => s.trim()).filter(Boolean)
    if (parts.length > 0) return parts[parts.length - 1]
  }
  return 'unknown'
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  if (req.method !== 'POST') return json({ code: 'method_not_allowed', message: 'Metode tidak didukung.' }, 405)

  const supabaseUrl = Deno.env.get('SUPABASE_URL')
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY')
  if (!supabaseUrl || !serviceKey || !anonKey) {
    return json({ code: 'server_error', message: 'Konfigurasi server belum lengkap.' }, 500)
  }

  let body: { identifier?: string; password?: string }
  try {
    body = (await req.json()) as typeof body
  } catch {
    return json({ code: 'invalid_format', message: 'Permintaan tidak valid.' }, 400)
  }

  const rawIdentifier = (body.identifier ?? '').trim()
  const password = body.password ?? ''
  if (!rawIdentifier || !password) {
    return json({ code: 'invalid_credentials', message: GENERIC_AUTH_ERROR }, 401)
  }

  const admin = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } })
  const key = await sha256Hex(`admin-login::${clientIp(req)}`)
  const since = new Date(Date.now() - WINDOW_MINUTES * 60_000).toISOString()

  // Bersihkan catatan lama & periksa batas percobaan per IP.
  await admin.from('admin_login_attempts').delete().eq('attempt_key', key).lt('created_at', since)
  const { count: attempts } = await admin
    .from('admin_login_attempts')
    .select('id', { count: 'exact', head: true })
    .eq('attempt_key', key)
    .gte('created_at', since)

  if ((attempts ?? 0) >= MAX_ATTEMPTS) {
    return json(
      {
        code: 'rate_limited',
        message: 'Terlalu banyak percobaan masuk. Tunggu beberapa menit lalu coba lagi.',
      },
      429,
    )
  }

  const recordFailure = async () => {
    await admin.from('admin_login_attempts').insert({ attempt_key: key })
  }

  // Selesaikan identifier -> email autentikasi Supabase di sisi server.
  let targetEmail: string | null = null
  if (rawIdentifier.includes('@')) {
    const candidate = rawIdentifier.toLowerCase()
    if (EMAIL_RE.test(candidate)) targetEmail = candidate
  } else {
    const phone = normalizeIndonesianPhone(rawIdentifier)
    if (phone) {
      const { data: profile } = await admin
        .from('admin_profiles')
        .select('auth_email')
        .eq('phone', phone)
        .maybeSingle()

      targetEmail =
        typeof profile?.auth_email === 'string' && profile.auth_email.trim()
          ? profile.auth_email.trim().toLowerCase()
          : `wa.${phone}@pintu.local`
    }
  }

  if (!targetEmail) {
    await recordFailure()
    return json({ code: 'invalid_credentials', message: GENERIC_AUTH_ERROR }, 401)
  }

  const authClient = createClient(supabaseUrl, anonKey, { auth: { persistSession: false } })
  const { data: signed, error: signInError } = await authClient.auth.signInWithPassword({
    email: targetEmail,
    password,
  })

  if (signInError || !signed.session || !signed.user) {
    await recordFailure()
    return json({ code: 'invalid_credentials', message: GENERIC_AUTH_ERROR }, 401)
  }

  const meta = (signed.user.app_metadata ?? {}) as Record<string, unknown>
  if (meta.role !== 'customer_admin' || typeof meta.tenant_id !== 'string' || !meta.tenant_id) {
    await recordFailure()
    return json({ code: 'invalid_credentials', message: GENERIC_AUTH_ERROR }, 401)
  }

  const { data: tenant } = await admin
    .from('tenants')
    .select('id, status')
    .eq('id', meta.tenant_id)
    .maybeSingle()

  if (!tenant || tenant.status !== 'active') {
    return json(
      {
        code: 'tenant_suspended',
        message: 'Akun instansi sedang tidak aktif. Hubungi penyedia layanan.',
      },
      403,
    )
  }

  await admin.from('admin_login_attempts').delete().eq('attempt_key', key)

  return json({
    access_token: signed.session.access_token,
    refresh_token: signed.session.refresh_token,
  })
})
