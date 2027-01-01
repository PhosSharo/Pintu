// Edge Function: couple-login
// Masuk Portal Pengantin memakai Email ATAU Nomor HP Indonesia + Kata Sandi,
// terikat ketat ke acara (`slug`) dan peran `couple`.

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
const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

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

  let body: { slug?: string; identifier?: string; password?: string }
  try {
    body = (await req.json()) as typeof body
  } catch {
    return json({ code: 'invalid_format', message: 'Permintaan tidak valid.' }, 400)
  }

  const slug = (body.slug ?? '').trim().toLowerCase()
  const rawIdentifier = (body.identifier ?? '').trim()
  const password = body.password ?? ''

  if (!slug || slug.length > 64 || !SLUG_RE.test(slug) || !rawIdentifier || !password) {
    return json({ code: 'invalid_credentials', message: GENERIC_AUTH_ERROR }, 401)
  }

  const admin = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } })
  const key = await sha256Hex(`couple-login::${slug}::${clientIp(req)}`)
  const since = new Date(Date.now() - WINDOW_MINUTES * 60_000).toISOString()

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

  // 1. Cari acara secara eksak dari `portal_slug` (fallback `slug`), tanpa wildcard ILIKE.
  let { data: eventRow } = await admin
    .from('events')
    .select('id, tenant_id, status')
    .eq('portal_slug', slug)
    .maybeSingle()

  if (!eventRow) {
    const bySlug = await admin
      .from('events')
      .select('id, tenant_id, status')
      .eq('slug', slug)
      .maybeSingle()
    eventRow = bySlug.data
  }

  if (!eventRow) {
    await recordFailure()
    return json({ code: 'invalid_credentials', message: GENERIC_AUTH_ERROR }, 401)
  }

  const { data: account } = await admin
    .from('event_couple_accounts')
    .select('id, event_id, tenant_id, auth_email, contact_email, phone, active')
    .eq('event_id', eventRow.id)
    .maybeSingle()

  if (!account) {
    await recordFailure()
    return json({ code: 'invalid_credentials', message: GENERIC_AUTH_ERROR }, 401)
  }

  // 2. Cocokkan identifier (Email atau Nomor HP Indonesia)
  let matchesIdentifier = false
  if (rawIdentifier.includes('@')) {
    const cleanEmail = rawIdentifier.toLowerCase()
    if (EMAIL_RE.test(cleanEmail)) {
      matchesIdentifier =
        cleanEmail === (account.contact_email ?? '').toLowerCase() ||
        cleanEmail === (account.auth_email ?? '').toLowerCase()
    }
  } else {
    const phone = normalizeIndonesianPhone(rawIdentifier)
    if (phone && account.phone) {
      matchesIdentifier = phone === account.phone
    }
  }

  if (!matchesIdentifier) {
    await recordFailure()
    return json({ code: 'invalid_credentials', message: GENERIC_AUTH_ERROR }, 401)
  }

  // 3. Verifikasi kata sandi terlebih dahulu sebelum memeriksa status aktif/tenant
  //    agar penyerang tidak dapat mengenumerasi email/HP akun pengantin yang valid.
  const authClient = createClient(supabaseUrl, anonKey, { auth: { persistSession: false } })
  const { data: signed, error: signInError } = await authClient.auth.signInWithPassword({
    email: account.auth_email,
    password,
  })

  if (signInError || !signed.session || !signed.user) {
    await recordFailure()
    return json({ code: 'invalid_credentials', message: GENERIC_AUTH_ERROR }, 401)
  }

  const meta = (signed.user.app_metadata ?? {}) as Record<string, unknown>
  if (meta.role !== 'couple' || meta.event_id !== eventRow.id) {
    await recordFailure()
    return json({ code: 'invalid_credentials', message: GENERIC_AUTH_ERROR }, 401)
  }

  if (!account.active) {
    return json(
      {
        code: 'couple_disabled',
        message: 'Akses Portal Pengantin sedang dinonaktifkan oleh Wedding Organizer Anda.',
      },
      403,
    )
  }

  const { data: tenant } = await admin
    .from('tenants')
    .select('id, status')
    .eq('id', eventRow.tenant_id)
    .maybeSingle()

  if (!tenant || tenant.status !== 'active') {
    return json(
      {
        code: 'tenant_suspended',
        message: 'Layanan acara ini sedang tidak aktif. Hubungi Wedding Organizer Anda.',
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
