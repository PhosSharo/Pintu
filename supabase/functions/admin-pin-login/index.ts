// Edge Function: admin-pin-login
// Menukar PIN Admin 6 angka menjadi sesi Supabase ASLI milik akun admin instansi.
//
// Alurnya sengaja meniru `staff-login`: PIN diverifikasi di server (hash bcrypt
// + pembatas percobaan di database), lalu kata sandi acak baru dipasang pada
// akun admin dan sesi nyata dibuat lewat `signInWithPassword`. Dengan begitu
// RLS, Realtime, dan penyegaran token tetap bekerja native.
//
// Yang TIDAK pernah dikirim ke klien: PIN, hash-nya, dan kata sandi akun.
// `service_role` hanya hidup di lingkungan fungsi ini.

import { createClient } from 'npm:@supabase/supabase-js@2'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

interface Payload {
  tenant_id?: string
  pin?: string
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
}

/** Cari akun bayangan lama berdasarkan emailnya (daftar pengguna Auth). */
async function findShadowUser(
  admin: { auth: { admin: { listUsers: (opts: { page: number; perPage: number }) => Promise<{ data: { users: { id: string; email?: string | null }[] } | null; error: unknown }> } } },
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

  const tenantId = (payload.tenant_id ?? '').trim()
  const pin = (payload.pin ?? '').trim()

  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(tenantId)) {
    return json({ message: 'Instansi tidak valid.' }, 400)
  }
  if (!/^\d{6}$/.test(pin)) return json({ message: 'PIN Admin harus tepat 6 angka.' }, 400)

  const admin = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } })

  // 1. Verifikasi PIN (pembatas 5 percobaan / 30 detik berjalan di database).
  const { data: check, error: checkError } = await admin.schema('public').rpc('verify_admin_pin', {
    p_tenant_id: tenantId,
    p_pin: pin,
  })

  if (checkError) {
    console.error('verify_admin_pin failed', checkError)
    return json({ message: 'Gagal memverifikasi PIN Admin. Coba lagi.' }, 500)
  }

  const result = check as {
    status?: string
    message?: string
    locked_for_seconds?: number
    attempts_left?: number
    session_user_id?: string | null
  }

  if (result.status === 'locked') {
    return json(
      { message: result.message, locked_for_seconds: result.locked_for_seconds },
      429,
    )
  }
  if (result.status !== 'ok') {
    return json({ message: result.message ?? 'PIN Admin tidak dikenali.' }, 401)
  }

  // 2. Instansi yang ditangguhkan tidak boleh membuat sesi admin baru.
  const { data: tenantRow, error: tenantError } = await admin
    .from('tenants')
    .select('id, name, status, valid_until')
    .eq('id', tenantId)
    .single()

  if (tenantError || !tenantRow) return json({ message: 'Instansi tidak ditemukan.' }, 404)
  if (tenantRow.status !== 'active') {
    return json({ message: 'Akun instansi sedang ditangguhkan. Hubungi penyedia layanan.' }, 403)
  }
  if (tenantRow.valid_until && new Date(tenantRow.valid_until).getTime() < Date.now()) {
    return json({ message: 'Masa aktif akun telah berakhir.' }, 403)
  }

  // 3. Akun bayangan admin: kata sandi akun asli tidak pernah disentuh, jadi
  //    masuk-lewat-email untuk memulihkan PIN tetap berfungsi.
  const shadowEmail = `admin.${tenantId}@pintu.local`
  const appMetadata = {
    tenant_id: tenantId,
    role: 'customer_admin',
    staff_name: 'Admin',
  }
  const password = `pintu-${crypto.randomUUID()}-${crypto.randomUUID().slice(0, 8)}`

  let sessionUserId = result.session_user_id ?? null

  if (!sessionUserId) {
    const { data: created, error: createError } = await admin.auth.admin.createUser({
      email: shadowEmail,
      password,
      email_confirm: true,
      app_metadata: appMetadata,
    })

    if (createError || !created.user) {
      // Akun bayangan bisa tertinggal dari versi sebelumnya (mis. baris PIN
      // sempat kehilangan tautan). Pakai lagi bila memang ada.
      const existing = await findShadowUser(admin, shadowEmail)
      if (!existing) {
        console.error('admin shadow user failed', createError)
        return json({ message: 'Gagal menyiapkan sesi admin.' }, 500)
      }
      const { error: reuseError } = await admin.auth.admin.updateUserById(existing, {
        password,
        email_confirm: true,
        app_metadata: appMetadata,
      })
      if (reuseError) {
        console.error('admin shadow user reuse failed', reuseError)
        return json({ message: 'Gagal menyiapkan sesi admin.' }, 500)
      }
      sessionUserId = existing
    } else {
      sessionUserId = created.user.id
    }

    await admin.from('admin_pins').update({ session_user_id: sessionUserId }).eq('tenant_id', tenantId)
  } else {
    const { error: updateError } = await admin.auth.admin.updateUserById(sessionUserId, {
      password,
      email_confirm: true,
      app_metadata: appMetadata,
    })
    if (updateError) {
      console.error('admin shadow user update failed', updateError)
      return json({ message: 'Gagal memperbarui sesi admin.' }, 500)
    }
  }

  // 4. Buat sesi nyata dengan anon key (token berisi app_metadata terbaru).
  const authClient = createClient(supabaseUrl, anonKey, { auth: { persistSession: false } })
  const { data: sessionData, error: signInError } = await authClient.auth.signInWithPassword({
    email: shadowEmail,
    password,
  })

  if (signInError || !sessionData.session) {
    console.error('admin signIn failed', signInError)
    return json({ message: 'Gagal membuat sesi admin.' }, 500)
  }

  // 5. Catat aktivitas di acara yang sedang dibuka, bila ada.
  const { data: eventRow } = await admin
    .from('events')
    .select('id')
    .eq('tenant_id', tenantId)
    .eq('status', 'aktif')
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()

  if (eventRow?.id) {
    await admin.from('audit_logs').insert({
      tenant_id: tenantId,
      event_id: eventRow.id,
      actor_id: sessionUserId,
      actor_name: 'Admin',
      actor_role: 'customer_admin',
      action: 'admin_pin_login',
      target_type: 'system',
      summary: 'Masuk Panel Admin dengan PIN',
    })
  }

  return json({
    access_token: sessionData.session.access_token,
    refresh_token: sessionData.session.refresh_token,
    tenant_name: tenantRow.name,
  })
})
