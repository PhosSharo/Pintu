// Edge Function: crew-login
// Menukar `Kode Acara` (event_code) menjadi sesi Supabase ASLI yang terkunci
// pada satu acara (`event_id`) untuk tablet kru WO.
//
// Ramah multi-tablet: sesi dibuat lewat `generateLink` + `verifyOtp` tanpa
// pernah mengubah kata sandi akun bayangan kru, sehingga banyak tablet dapat
// memakai Kode Acara yang sama secara bersamaan tanpa saling memutus sesi.

import { createClient } from 'npm:@supabase/supabase-js@2'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

interface Payload {
  event_code?: string
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
}

function normalizeEventCode(raw: string): string {
  return raw
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '')
    .slice(0, 24)
}

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
}

function clientIp(req: Request): string {
  return (
    req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    req.headers.get('cf-connecting-ip') ||
    'unknown'
  )
}

async function findShadowUser(
  admin: {
    auth: {
      admin: {
        listUsers: (opts: { page: number; perPage: number }) => Promise<{
          data: { users: { id: string; email?: string | null }[] } | null
          error: unknown
        }>
      }
    }
  },
  email: string,
): Promise<string | null> {
  const target = email.toLowerCase()
  for (let page = 1; page <= 20; page++) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 200 })
    if (error || !data) return null
    const hit = data.users.find((u) => (u.email ?? '').toLowerCase() === target)
    if (hit) return hit.id
    if (data.users.length < 200) return null
  }
  return null
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  if (req.method !== 'POST') return json({ message: 'Metode tidak didukung.' }, 405)

  const supabaseUrl = Deno.env.get('SUPABASE_URL')
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY')
  if (!supabaseUrl || !serviceKey || !anonKey) {
    return json({ message: 'Konfigurasi server belum lengkap.' }, 500)
  }

  let payload: Payload
  try {
    payload = (await req.json()) as Payload
  } catch {
    return json({ message: 'Permintaan tidak valid.' }, 400)
  }

  const eventCode = normalizeEventCode(payload.event_code ?? '')
  if (eventCode.length < 4) {
    return json({ message: 'Kode Acara minimal 4 karakter huruf atau angka.' }, 400)
  }

  const admin = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } })
  const attemptKey = await sha256Hex(`crew::${clientIp(req)}`)

  // 1. Verifikasi Kode Acara di database (rate limit berjalan di sana).
  const { data: check, error: checkError } = await admin.schema('public').rpc('verify_event_code', {
    p_code: eventCode,
    p_attempt_key: attemptKey,
  })

  if (checkError) {
    console.error('verify_event_code failed', checkError)
    return json({ message: 'Gagal memeriksa Kode Acara. Coba lagi.' }, 500)
  }

  const result = check as {
    status?: string
    message?: string
    locked_for_seconds?: number
    event_id?: string
    tenant_id?: string
    event_name?: string
    event_date?: string | null
    event_code?: string
  }

  if (result.status === 'locked') {
    return json({ message: result.message, locked_for_seconds: result.locked_for_seconds }, 429)
  }
  if (result.status === 'archived' || result.status === 'suspended') {
    return json({ message: result.message ?? 'Acara ini tidak dapat diakses.' }, 403)
  }
  if (result.status !== 'ok' || !result.event_id || !result.tenant_id) {
    return json({ message: result.message ?? 'Kode Acara tidak ditemukan.' }, 401)
  }

  // 2. Pastikan akun bayangan kru untuk acara ini tersedia dengan klaim RLS ketat.
  const crewEmail = `kru.${result.event_id}@pintu.local`
  const appMetadata = {
    tenant_id: result.tenant_id,
    event_id: result.event_id,
    role: 'usher',
    staff_name: 'Kru Acara',
    auth_method: 'event_code',
  }

  let authUserId: string | null = null
  const initialPassword = `pintu-${crypto.randomUUID()}-${crypto.randomUUID().slice(0, 8)}`
  const { data: created, error: createError } = await admin.auth.admin.createUser({
    email: crewEmail,
    password: initialPassword,
    email_confirm: true,
    app_metadata: appMetadata,
  })

  if (!createError && created.user) {
    authUserId = created.user.id
  } else {
    const existingId = await findShadowUser(admin, crewEmail)
    if (!existingId) {
      console.error('crew shadow user lookup failed', createError)
      return json({ message: 'Gagal menyiapkan akses kru.' }, 500)
    }
    authUserId = existingId
    // Perbarui metadata tanpa mengubah kata sandi agar tablet lain tetap aktif.
    const { error: updateErr } = await admin.auth.admin.updateUserById(existingId, {
      app_metadata: appMetadata,
      email_confirm: true,
    })
    if (updateErr) {
      console.error('crew shadow metadata update failed', updateErr)
      return json({ message: 'Gagal menyiapkan akses kru.' }, 500)
    }
  }

  // 3. Terbitkan sesi independen via magiclink OTP (multi-tablet friendly).
  const { data: linkData, error: linkError } = await admin.auth.admin.generateLink({
    type: 'magiclink',
    email: crewEmail,
  })

  const tokenHash = linkData?.properties?.hashed_token
  if (linkError || !tokenHash) {
    console.error('crew generateLink failed', linkError)
    return json({ message: 'Gagal membuat sesi kru. Coba lagi.' }, 500)
  }

  const authClient = createClient(supabaseUrl, anonKey, { auth: { persistSession: false } })
  let { data: sessionData, error: verifyError } = await authClient.auth.verifyOtp({
    token_hash: tokenHash,
    type: 'magiclink',
  })

  if (verifyError || !sessionData?.session) {
    const retry = await authClient.auth.verifyOtp({
      token_hash: tokenHash,
      type: 'email',
    })
    sessionData = retry.data
    verifyError = retry.error
  }

  if (verifyError || !sessionData?.session) {
    console.error('crew verifyOtp failed', verifyError)
    return json({ message: 'Gagal mengaktifkan sesi tablet. Coba lagi.' }, 500)
  }

  // 4. Catat akses kru di audit log acara.
  await admin.from('audit_logs').insert({
    tenant_id: result.tenant_id,
    event_id: result.event_id,
    actor_id: authUserId,
    actor_name: 'Kru Acara',
    actor_role: 'usher',
    action: 'crew_login',
    target_type: 'system',
    summary: `Tablet kru masuk dengan Kode Acara ${result.event_code ?? eventCode}`,
  })

  return json({
    access_token: sessionData.session.access_token,
    refresh_token: sessionData.session.refresh_token,
    event_id: result.event_id,
    tenant_id: result.tenant_id,
    event_name: result.event_name ?? '',
    event_date: result.event_date ?? null,
    event_code: result.event_code ?? eventCode,
  })
})
