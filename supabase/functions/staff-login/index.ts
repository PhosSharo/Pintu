// Edge Function: staff-login
// Memverifikasi PIN staf di server lalu mengembalikan sesi Supabase ASLI milik
// akun bayangan staf. Dengan begitu RLS, Realtime, dan penyegaran token bekerja
// native — tidak ada JWT kustom di peramban.
//
// Rahasia (`service_role`) hanya hidup di lingkungan fungsi ini.

import { createClient } from 'npm:@supabase/supabase-js@2'
import { findAuthUserIdByEmail } from '../_shared/phone.ts'
import { resolveEventEntitlements } from '../_shared/entitlements.ts'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

interface Payload {
  event_id?: string
  role?: string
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
  if (req.method !== 'POST') return json({ message: 'Metode tidak didukung.' }, 405)

  const supabaseUrl = Deno.env.get('SUPABASE_URL')
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  if (!supabaseUrl || !serviceKey) {
    return json({ message: 'Konfigurasi server belum lengkap.' }, 500)
  }

  let payload: Payload
  try {
    payload = (await req.json()) as Payload
  } catch {
    return json({ message: 'Permintaan tidak valid.' }, 400)
  }

  const eventId = (payload.event_id ?? '').trim()
  const role = payload.role === 'usher' ? 'usher' : payload.role === 'registration' ? 'registration' : null
  const pin = (payload.pin ?? '').trim()

  if (!eventId || !role) return json({ message: 'Acara atau peran tidak valid.' }, 400)
  if (!/^\d{4,6}$/.test(pin)) return json({ message: 'PIN harus terdiri dari 4 sampai 6 angka.' }, 400)

  const admin = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } })

  // 1. Verifikasi PIN di database (pembatas percobaan berjalan di sana).
  const { data: check, error: checkError } = await admin.schema('public').rpc('verify_staff_pin', {
    p_event_id: eventId,
    p_role: role,
    p_pin: pin,
  })

  if (checkError) {
    console.error('verify_staff_pin failed', checkError)
    return json({ message: 'Gagal memverifikasi PIN. Coba lagi.' }, 500)
  }

  const result = check as {
    status?: string
    message?: string
    locked_for_seconds?: number
    staff_id?: string
    staff_name?: string
  }

  if (result.status === 'locked') {
    return json({ message: result.message, locked_for_seconds: result.locked_for_seconds }, 429)
  }
  if (result.status !== 'ok' || !result.staff_id) {
    return json({ message: result.message ?? 'PIN tidak dikenali.' }, 401)
  }

  // 2. Ambil data staf + acara untuk klaim token.
  const { data: staffRow, error: staffError } = await admin
    .from('staff_members')
    .select('id, name, role, event_id, tenant_id, auth_user_id')
    .eq('id', result.staff_id)
    .single()

  if (staffError || !staffRow) {
    console.error('staff lookup failed', staffError)
    return json({ message: 'Data staf tidak ditemukan.' }, 404)
  }

  const { data: eventRow, error: eventError } = await admin
    .from('events')
    .select('id, tenant_id, status, package_preset, entitlements')
    .eq('id', staffRow.event_id)
    .single()

  if (eventError || !eventRow) return json({ message: 'Acara tidak ditemukan.' }, 404)
  if (eventRow.status !== 'aktif') {
    return json({ message: 'Acara ini sudah diarsipkan dan tidak lagi menerima akses staf.' }, 403)
  }

  const entitlements = resolveEventEntitlements({
    package_preset: eventRow.package_preset,
    entitlements: eventRow.entitlements,
  })
  if (!entitlements.guestbook) {
    return json(
      {
        code: 'module_disabled',
        message: 'Modul Digital Guestbook belum aktif pada paket acara ini.',
      },
      403,
    )
  }

  // Instansi yang ditangguhkan (Milestone 3) tidak boleh membuat sesi staf baru.
  // Acara yang sudah berjalan tidak diubah: hanya login baru yang ditolak.
  const { data: tenantRow, error: tenantError } = await admin
    .from('tenants')
    .select('id, status, valid_until')
    .eq('id', eventRow.tenant_id)
    .single()

  if (tenantError || !tenantRow) return json({ message: 'Instansi tidak ditemukan.' }, 404)
  if (tenantRow.status !== 'active') {
    return json({ message: 'Akun instansi sedang ditangguhkan. Hubungi penyedia layanan.' }, 403)
  }

  // App metadata menentukan seluruh cakupan RLS sesi ini.
  const appMetadata = {
    tenant_id: staffRow.tenant_id,
    event_id: staffRow.event_id,
    staff_id: staffRow.id,
    role: staffRow.role,
    staff_name: staffRow.name,
  }

  // 3. Akun bayangan: SELALU pakai ulang 1 user Auth per slot staf (`staf.<staff_id>@pintu.local`)
  //    agar `auth.users` tetap bersih tanpa duplikat, termasuk saat login paralel.
  let authUserId: string | null = staffRow.auth_user_id ?? null
  const staffEmail = `staf.${staffRow.id}@pintu.local`
  // Kata sandi acak (<= 72 karakter, batas bcrypt) dibuat baru setiap login;
  // staf tidak pernah tahu nilainya karena masuk hanya dengan PIN.
  const strongPassword = `pintu-${crypto.randomUUID()}-${crypto.randomUUID().slice(0, 8)}`

  let reuseSucceeded = false
  if (authUserId) {
    const { error: updateError } = await admin.auth.admin.updateUserById(authUserId, {
      password: strongPassword,
      app_metadata: appMetadata,
      email_confirm: true,
    })
    if (!updateError) {
      reuseSucceeded = true
    } else {
      // Jika pointer `auth_user_id` basi (mis. user sempat dihapus), coba pulihkan lewat email deterministik.
      authUserId = null
    }
  }

  if (!reuseSucceeded) {
    const existingByEmail = await findAuthUserIdByEmail(admin, staffEmail)
    if (existingByEmail) {
      const { error: updateError } = await admin.auth.admin.updateUserById(existingByEmail, {
        password: strongPassword,
        app_metadata: appMetadata,
        email_confirm: true,
      })
      if (updateError) {
        console.error('staff shadow reuse failed', updateError)
        return json({ message: 'Gagal memperbarui akun staf.' }, 500)
      }
      authUserId = existingByEmail
    } else {
      const { data: created, error: createError } = await admin.auth.admin.createUser({
        email: staffEmail,
        password: strongPassword,
        email_confirm: true,
        app_metadata: appMetadata,
      })
      if (createError || !created.user) {
        // Race condition: login paralel baru saja membuat user dengan email yang sama.
        const racedUserId = await findAuthUserIdByEmail(admin, staffEmail)
        if (!racedUserId) {
          console.error('createUser failed', createError)
          return json({ message: 'Gagal menyiapkan akun staf.' }, 500)
        }
        const { error: raceUpdateErr } = await admin.auth.admin.updateUserById(racedUserId, {
          password: strongPassword,
          app_metadata: appMetadata,
          email_confirm: true,
        })
        if (raceUpdateErr) {
          console.error('staff race reuse failed', raceUpdateErr)
          return json({ message: 'Gagal menyiapkan akun staf.' }, 500)
        }
        authUserId = racedUserId
      } else {
        authUserId = created.user.id
      }
    }

    if (authUserId !== staffRow.auth_user_id) {
      await admin.from('staff_members').update({ auth_user_id: authUserId }).eq('id', staffRow.id)
    }
  }

  // 4. Buat sesi nyata dengan anon key (token berisi app_metadata terbaru).
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY')
  if (!anonKey) return json({ message: 'Konfigurasi server belum lengkap.' }, 500)

  const authClient = createClient(supabaseUrl, anonKey, { auth: { persistSession: false } })
  const { data: sessionData, error: signInError } = await authClient.auth.signInWithPassword({
    email: staffEmail,
    password: strongPassword,
  })

  if (signInError || !sessionData.session) {
    console.error('signIn failed', {
      message: signInError?.message,
      status: signInError?.status,
      code: (signInError as { code?: string } | null)?.code,
      email: staffEmail,
      hasSession: Boolean(sessionData.session),
    })
    return json({ message: 'Gagal membuat sesi staf.' }, 500)
  }

  // 5. Catat aktivitas masuk (aktor diisi trigger dari token).
  await admin.from('audit_logs').insert({
    tenant_id: staffRow.tenant_id,
    event_id: staffRow.event_id,
    actor_id: authUserId,
    actor_name: staffRow.name,
    actor_role: staffRow.role,
    action: 'staff_login',
    target_type: 'staff',
    target_id: staffRow.id,
    summary: `Masuk sebagai ${staffRow.name}`,
  })

  return json({
    access_token: sessionData.session.access_token,
    refresh_token: sessionData.session.refresh_token,
    staff_name: staffRow.name,
    role: staffRow.role,
  })
})
