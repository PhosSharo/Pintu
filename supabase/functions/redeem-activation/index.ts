// Edge Function: redeem-activation
// Menukar "kode aktivasi" menjadi akun admin acara.
//
// - Kode divalidasi & dibatasi di server; nilainya tidak pernah dikirim ke klien.
// - Akun dibuat dengan `email_confirm: true` supaya onboarding tidak menunggu mailer.
// - Pembatasan percobaan memakai tabel `activation_attempts` (lihat migrasi M2).

import { createClient } from 'npm:@supabase/supabase-js@2'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

const MAX_ATTEMPTS = 8
const WINDOW_MINUTES = 10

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
  return (
    req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    req.headers.get('cf-connecting-ip') ||
    'unknown'
  )
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  if (req.method !== 'POST') return json({ message: 'Metode tidak didukung.' }, 405)

  const supabaseUrl = Deno.env.get('SUPABASE_URL')
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  if (!supabaseUrl || !serviceKey) return json({ message: 'Konfigurasi server belum lengkap.' }, 500)

  let body: { code?: string; email?: string; password?: string }
  try {
    body = (await req.json()) as typeof body
  } catch {
    return json({ message: 'Permintaan tidak valid.' }, 400)
  }

  const code = normalizeCode(body.code ?? '')
  const email = (body.email ?? '').trim().toLowerCase()
  const password = body.password ?? ''

  // Terima kode lisensi ringkas baru (8 karakter, XXXX-XXXX) maupun kode lama (16/24 karakter).
  if (code.length < 8 || code.length > 32) {
    return json({ message: 'Format kode lisensi tidak valid.' }, 400)
  }
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return json({ message: 'Alamat email tidak valid.' }, 400)
  if (password.length < 8) return json({ message: 'Kata sandi minimal 8 karakter.' }, 400)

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
    return json({ message: 'Kode aktivasi tidak dikenali atau sudah dipakai.' }, 404)
  }
  if (row.expires_at && new Date(row.expires_at).getTime() < Date.now()) {
    return json({ message: 'Kode aktivasi sudah kedaluwarsa.' }, 410)
  }
  if (row.redemption_count >= row.max_redemptions) {
    return json({ message: 'Kode aktivasi sudah pernah dipakai.' }, 409)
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

  // ----- Buat akun admin (email_confirm menyelesaikan onboarding tanpa email) -----
  const { data: created, error: createError } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    app_metadata: { tenant_id: tenant.id, role: 'customer_admin' },
  })

  if (createError || !created.user) {
    const alreadyExists = createError?.message?.toLowerCase().includes('already')
    return json(
      {
        message: alreadyExists
          ? 'Email ini sudah terdaftar. Gunakan email lain atau masuk sebagai admin.'
          : 'Gagal membuat akun admin.',
      },
      alreadyExists ? 409 : 500,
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
    // Kalah balapan dengan perangkat lain: hapus akun agar tidak ada akun tanpa kode.
    await admin.auth.admin.deleteUser(created.user.id)
    return json({ message: 'Kode aktivasi ini baru saja dipakai perangkat lain.' }, 409)
  }

  return json({ tenant_name: tenant.name, tenant_id: tenant.id, email })
})
