// Edge Function: crew-login
// Menukar `Kode Acara` (event_code) menjadi sesi Supabase ASLI yang terkunci
// pada satu acara (`event_id`) untuk tablet kru WO (tidak membutuhkan staf PIN).
//
// Ramah multi-tablet:
// - Akun bayangan kru memakai kata sandi deterministik berbasis SHA-256(serviceKey, event_id)
//   yang tidak pernah dirotasi setiap kali tablet baru masuk, sehingga banyak tablet dapat
//   memakai `Kode Acara` yang sama secara bersamaan tanpa saling memutus sesi.
// - Untuk akun bayangan lama yang sempat dibuat dengan kata sandi acak, fungsi mencoba
//   `generateLink` + `verifyOtp` lebih dulu dan menyelaraskan kata sandi deterministik
//   sekali saja bila diperlukan.
// - Setiap galat menyertakan `code` terstruktur agar klien tidak pernah menyamarkan
//   galat server/otorisasi sebagai "Kode Acara tidak ditemukan".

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

async function deriveCrewShadowPassword(serviceKey: string, eventId: string): Promise<string> {
  // Panjang 54 karakter (aman di bawah batas 72 byte bcrypt) dan deterministik per acara.
  const digest = await sha256Hex(`${serviceKey}::pintu-crew-shadow::${eventId}`)
  return `pintu-${digest.slice(0, 48)}`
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
  if (req.method !== 'POST') return json({ code: 'method_not_allowed', message: 'Metode tidak didukung.' }, 405)

  const supabaseUrl = Deno.env.get('SUPABASE_URL')
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY')
  if (!supabaseUrl || !serviceKey || !anonKey) {
    return json({ code: 'server_error', message: 'Konfigurasi server belum lengkap.' }, 500)
  }

  let payload: Payload
  try {
    payload = (await req.json()) as Payload
  } catch {
    return json({ code: 'invalid_format', message: 'Permintaan tidak valid.' }, 400)
  }

  const eventCode = normalizeEventCode(payload.event_code ?? '')
  if (eventCode.length < 4) {
    return json(
      { code: 'invalid_format', message: 'Kode Acara minimal 4 karakter huruf atau angka.' },
      400,
    )
  }

  const admin = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } })
  const attemptKey = await sha256Hex(`crew::${clientIp(req)}`)

  // 1. Verifikasi Kode Acara di database (rate limit berjalan di sana; acara dengan 0 staf tetap sah).
  const { data: check, error: checkError } = await admin.schema('public').rpc('verify_event_code', {
    p_code: eventCode,
    p_attempt_key: attemptKey,
  })

  if (checkError) {
    console.error('verify_event_code failed', checkError)
    return json({ code: 'server_error', message: 'Gagal memeriksa Kode Acara di server. Coba lagi.' }, 500)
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

  if (result.status === 'invalid_format') {
    return json(
      { code: 'invalid_format', message: result.message ?? 'Kode Acara minimal 4 karakter huruf atau angka.' },
      400,
    )
  }
  if (result.status === 'locked') {
    return json(
      {
        code: 'rate_limited',
        message: result.message ?? 'Terlalu banyak percobaan salah. Tunggu sebentar lalu coba lagi.',
        locked_for_seconds: result.locked_for_seconds,
      },
      429,
    )
  }
  if (result.status === 'archived') {
    return json(
      {
        code: 'event_archived',
        message: result.message ?? 'Acara ini sudah diarsipkan dan tidak lagi menerima akses kru.',
      },
      403,
    )
  }
  if (result.status === 'suspended') {
    return json(
      {
        code: 'tenant_suspended',
        message: result.message ?? 'Akun penyelenggara sedang tidak aktif. Hubungi koordinator acara.',
      },
      403,
    )
  }
  if (result.status !== 'ok' || !result.event_id || !result.tenant_id) {
    // Kembalikan 404 + `code_not_found` (bukan 401) agar tidak pernah bertabrakan dengan 401 Invalid JWT.
    return json(
      {
        code: 'code_not_found',
        message: result.message ?? 'Kode Acara tidak ditemukan. Periksa kembali kode dari koordinator acara.',
      },
      404,
    )
  }

  // 2. Pastikan akun bayangan kru siap dengan klaim RLS ketat pada satu acara ini.
  const crewEmail = `kru.${result.event_id}@pintu.local`
  const appMetadata = {
    tenant_id: result.tenant_id,
    event_id: result.event_id,
    role: 'usher',
    staff_name: 'Kru Acara',
    auth_method: 'event_code',
  }
  const stablePassword = await deriveCrewShadowPassword(serviceKey, result.event_id)
  const authClient = createClient(supabaseUrl, anonKey, { auth: { persistSession: false } })

  // Jalur cepat multi-tablet: jika akun bayangan sudah memakai kata sandi deterministik,
  // langsung terbitkan sesi baru tanpa mengubah kata sandi (sesi tablet lain tetap hidup).
  let sessionData: { session: { access_token: string; refresh_token: string } | null; user?: { id: string } | null } | null = null
  let authUserId: string | null = null

  const directSignIn = await authClient.auth.signInWithPassword({
    email: crewEmail,
    password: stablePassword,
  })

  if (!directSignIn.error && directSignIn.data?.session) {
    sessionData = directSignIn.data
    authUserId = directSignIn.data.user?.id ?? null
  } else {
    // Buat akun bayangan bila belum ada, atau selaraskan akun bayangan lama.
    const { data: created, error: createError } = await admin.auth.admin.createUser({
      email: crewEmail,
      password: stablePassword,
      email_confirm: true,
      app_metadata: appMetadata,
    })

    if (!createError && created.user) {
      authUserId = created.user.id
      const freshSignIn = await authClient.auth.signInWithPassword({
        email: crewEmail,
        password: stablePassword,
      })
      if (!freshSignIn.error && freshSignIn.data?.session) {
        sessionData = freshSignIn.data
      }
    } else {
      const existingId = await findShadowUser(admin, crewEmail)
      if (!existingId) {
        console.error('crew shadow user lookup failed', createError)
        return json({ code: 'server_error', message: 'Gagal menyiapkan akses kru.' }, 500)
      }
      authUserId = existingId

      // Coba magiclink OTP lebih dulu untuk akun bayangan lama agar tidak memutus tablet lain.
      const { error: metaErr } = await admin.auth.admin.updateUserById(existingId, {
        app_metadata: appMetadata,
        email_confirm: true,
      })
      if (metaErr) {
        console.error('crew shadow metadata update failed', metaErr)
        return json({ code: 'server_error', message: 'Gagal menyiapkan akses kru.' }, 500)
      }

      const { data: linkData } = await admin.auth.admin.generateLink({
        type: 'magiclink',
        email: crewEmail,
      })
      const tokenHash = linkData?.properties?.hashed_token
      if (tokenHash) {
        const otpTry = await authClient.auth.verifyOtp({ token_hash: tokenHash, type: 'magiclink' })
        if (!otpTry.error && otpTry.data?.session) {
          sessionData = otpTry.data
        } else {
          const otpEmailTry = await authClient.auth.verifyOtp({ token_hash: tokenHash, type: 'email' })
          if (!otpEmailTry.error && otpEmailTry.data?.session) {
            sessionData = otpEmailTry.data
          }
        }
      }

      // Fallback final: selaraskan sekali ke kata sandi deterministik lalu masuk.
      if (!sessionData?.session) {
        const { error: syncErr } = await admin.auth.admin.updateUserById(existingId, {
          password: stablePassword,
          app_metadata: appMetadata,
          email_confirm: true,
        })
        if (syncErr) {
          console.error('crew shadow password sync failed', syncErr)
          return json({ code: 'server_error', message: 'Gagal mengaktifkan sesi kru.' }, 500)
        }
        const retrySignIn = await authClient.auth.signInWithPassword({
          email: crewEmail,
          password: stablePassword,
        })
        if (!retrySignIn.error && retrySignIn.data?.session) {
          sessionData = retrySignIn.data
        }
      }
    }
  }

  if (!sessionData?.session) {
    console.error('crew session creation failed', { eventId: result.event_id })
    return json({ code: 'server_error', message: 'Gagal mengaktifkan sesi tablet. Coba lagi.' }, 500)
  }

  // 3. Catat akses kru di audit log acara (non-blocking).
  try {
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
  } catch (auditErr) {
    console.error('crew_login audit insert failed', auditErr)
  }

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
