// Edge Function: redeem-activation
// Menukar "kode lisensi" menjadi akun admin acara.
//
// - Kode divalidasi & dibatasi di server; menerima kode ringkas 8 karakter
//   (`XXXX-XXXX`) maupun kode lama 16/24 karakter (menormalkan strip & spasi).
// - Menerima Email ATAU Nomor HP Indonesia (WhatsApp) tanpa biaya SMS OTP:
//   bila vendor mendaftar dengan nomor HP, sistem menyimpan nomor terkanonisasi
//   di `public.admin_profiles` dan membuat email internal `wa.<62...>@pintu.local`.
// - Akun dibuat dengan `email_confirm: true` supaya onboarding tidak menunggu mailer.

import { createClient } from 'npm:@supabase/supabase-js@2'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

const MAX_ATTEMPTS = 8
const WINDOW_MINUTES = 10
const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/
const PHONE_ALLOWED_RE = /^[+\d\s().-]+$/
const CANONICAL_PHONE_RE = /^62\d{8,13}$/

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
}

/** Normalisasi kode: buang pemisah & spasi, ubah ke huruf besar. */
function normalizeCode(raw: string): string {
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, '')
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

/** Kunci pembatas per IP agar tebakan kode lisensi 8 karakter tidak dapat dibanjiri. */
async function attemptKey(ip: string): Promise<string> {
  return sha256Hex(`redeem::${ip}`)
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
  if (req.method !== 'POST') return json({ message: 'Metode tidak didukung.' }, 405)

  const supabaseUrl = Deno.env.get('SUPABASE_URL')
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  if (!supabaseUrl || !serviceKey) return json({ message: 'Konfigurasi server belum lengkap.' }, 500)

  let body: { code?: string; identifier?: string; email?: string; password?: string }
  try {
    body = (await req.json()) as typeof body
  } catch {
    return json({ message: 'Permintaan tidak valid.' }, 400)
  }

  const code = normalizeCode(body.code ?? '')
  const rawIdentifier = (body.identifier ?? body.email ?? '').trim()
  const password = body.password ?? ''

  // Terima kode lisensi ringkas baru (8 karakter, XXXX-XXXX) maupun kode lama (16/24 karakter).
  if (code.length < 8 || code.length > 32) {
    return json({ message: 'Format kode lisensi tidak valid.' }, 400)
  }
  if (password.length < 8) return json({ message: 'Kata sandi minimal 8 karakter.' }, 400)

  let authEmail: string
  let phone: string | null = null

  if (rawIdentifier.includes('@')) {
    const cleanEmail = rawIdentifier.toLowerCase()
    if (!EMAIL_RE.test(cleanEmail)) {
      return json({ message: 'Alamat email tidak valid.' }, 400)
    }
    authEmail = cleanEmail
  } else {
    const normalizedPhone = normalizeIndonesianPhone(rawIdentifier)
    if (!normalizedPhone) {
      return json({ message: 'Masukkan alamat email atau nomor HP Indonesia yang valid.' }, 400)
    }
    phone = normalizedPhone
    authEmail = `wa.${normalizedPhone}@pintu.local`
  }

  const admin = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } })
  const key = await attemptKey(clientIp(req))

  // ----- Pembatasan percobaan (rate limit) -----
  const since = new Date(Date.now() - WINDOW_MINUTES * 60_000).toISOString()
  const { count: attempts } = await admin
    .from('activation_attempts')
    .select('id', { count: 'exact', head: true })
    .eq('attempt_key', key)
    .gte('created_at', since)

  if ((attempts ?? 0) >= MAX_ATTEMPTS) {
    return json(
      { message: 'Terlalu banyak percobaan. Tunggu beberapa menit lalu coba lagi.' },
      429,
    )
  }

  await admin.from('activation_attempts').insert({ attempt_key: key })

  // ----- Validasi kode -----
  const codeHash = await sha256Hex(code)
  const { data: row } = await admin
    .from('activation_codes')
    .select('id, tenant_id, max_redemptions, redemption_count, expires_at')
    .eq('code_hash', codeHash)
    .maybeSingle()

  if (!row) {
    return json({ message: 'Kode lisensi tidak dikenali atau sudah dipakai.' }, 404)
  }
  if (row.expires_at && new Date(row.expires_at).getTime() < Date.now()) {
    return json({ message: 'Kode lisensi sudah kedaluwarsa.' }, 410)
  }
  if (row.redemption_count >= row.max_redemptions) {
    return json({ message: 'Kode lisensi sudah pernah dipakai.' }, 409)
  }

  const { data: tenant } = await admin
    .from('tenants')
    .select('id, name, status, valid_until')
    .eq('id', row.tenant_id)
    .single()

  if (!tenant) return json({ message: 'Instansi tidak ditemukan.' }, 404)
  if (tenant.status !== 'active') return json({ message: 'Akun instansi sedang tidak aktif.' }, 403)
  if (tenant.valid_until && new Date(tenant.valid_until).getTime() < Date.now()) {
    return json({ message: 'Masa aktif akun telah berakhir.' }, 403)
  }

  // Pastikan nomor HP belum dipakai akun lain sebelum membuat akun Auth.
  if (phone) {
    const { data: existingPhone } = await admin
      .from('admin_profiles')
      .select('auth_user_id')
      .eq('phone', phone)
      .maybeSingle()

    if (existingPhone) {
      return json(
        { message: 'Nomor HP ini sudah terdaftar. Gunakan nomor lain atau masuk di tab Masuk.' },
        409,
      )
    }
  }

  // ----- Buat akun admin (email_confirm menyelesaikan onboarding tanpa email/SMS) -----
  const appMetadata: Record<string, string> = {
    tenant_id: tenant.id,
    role: 'customer_admin',
    ...(phone ? { phone } : {}),
  }

  const { data: created, error: createError } = await admin.auth.admin.createUser({
    email: authEmail,
    password,
    email_confirm: true,
    app_metadata: appMetadata,
  })

  if (createError || !created.user) {
    const alreadyExists = createError?.message?.toLowerCase().includes('already')
    return json(
      {
        message: alreadyExists
          ? phone
            ? 'Nomor HP ini sudah terdaftar. Gunakan nomor lain atau masuk di tab Masuk.'
            : 'Email ini sudah terdaftar. Gunakan email lain atau masuk di tab Masuk.'
          : 'Gagal membuat akun admin.',
      },
      alreadyExists ? 409 : 500,
    )
  }

  // Simpan profil admin agar login nomor HP berjalan O(1) dan unik.
  const { error: profileError } = await admin.from('admin_profiles').insert({
    auth_user_id: created.user.id,
    tenant_id: tenant.id,
    auth_email: authEmail,
    phone,
  })

  if (profileError) {
    await admin.auth.admin.deleteUser(created.user.id)
    const isDuplicate = profileError.code === '23505'
    return json(
      {
        message: isDuplicate
          ? 'Nomor HP ini sudah terdaftar pada akun lain.'
          : 'Gagal menyimpan profil akun admin.',
      },
      isDuplicate ? 409 : 500,
    )
  }

  // ----- Pakai kode sekarang juga (single-use atomik) -----
  const { data: redeemed } = await admin
    .from('activation_codes')
    .update({ redemption_count: row.redemption_count + 1 })
    .eq('id', row.id)
    .eq('redemption_count', row.redemption_count)
    .select('id')

  if (!redeemed || redeemed.length === 0) {
    // Kalah balapan dengan perangkat lain: hapus akun (cascade menghapus admin_profiles).
    await admin.auth.admin.deleteUser(created.user.id)
    return json({ message: 'Kode lisensi ini baru saja dipakai perangkat lain.' }, 409)
  }

  return json({
    tenant_name: tenant.name,
    tenant_id: tenant.id,
    email: authEmail,
    phone,
    identifier: phone ?? authEmail,
  })
})
