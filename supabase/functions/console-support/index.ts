// Edge Function: console-support
// Memulai & mengakhiri "Mode Dukungan" untuk superadmin.
//
// Alur "start":
//   1. Token pemanggil divalidasi dan dicocokkan dengan tabel `superadmins`
//      (bukan sekadar klaim JWT — kepemilikan baris adalah sumber kebenaran).
//   2. RPC `console_support_start` dijalankan SEBAGAI PENGGUNA sehingga
//      `auth.uid()` adalah superadmin asli (dipakai require_superadmin + audit).
//   3. Akun bayangan dengan klaim `support_session_id` dibuat lewat service_role.
//      Kuasa akun ini dibatasi RLS: hanya berlaku selama baris support_sessions
//      masih terbuka, dan setiap mutasinya dicatat ke `audit_logs`.
//
// Alur "end": RPC menutup sesi (token bayangan seketika kehilangan akses),
// lalu akun bayangan dihapus.
//
// `service_role` hanya hidup di lingkungan fungsi ini.

import { createClient } from 'npm:@supabase/supabase-js@2'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

interface Payload {
  action?: 'start' | 'end'
  event_id?: string
  reason?: string
  session_id?: string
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

  const token = req.headers.get('Authorization')?.replace(/^Bearer\s+/i, '').trim()
  if (!token) return json({ message: 'Sesi konsol tidak ditemukan. Masuk kembali.' }, 401)

  const admin = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } })

  // 1. Identitas pemanggil: token sah + baris superadmins yang aktif.
  const { data: userData, error: userError } = await admin.auth.getUser(token)
  if (userError || !userData.user) {
    return json({ message: 'Sesi konsol tidak valid. Masuk kembali.' }, 401)
  }

  const { data: superRow, error: superError } = await admin
    .from('superadmins')
    .select('auth_user_id, email, name, active')
    .eq('auth_user_id', userData.user.id)
    .maybeSingle()

  if (superError) {
    console.error('superadmin lookup failed', superError)
    return json({ message: 'Gagal memeriksa hak akses.' }, 500)
  }
  if (!superRow || !superRow.active) {
    return json({ message: 'Akses ditolak: hanya superadmin.' }, 403)
  }

  // Klien atas nama superadmin: RPC berjalan dengan auth.uid() = superadmin.
  const userClient = createClient(supabaseUrl, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${token}` } },
  })

  const action = payload.action === 'end' ? 'end' : 'start'

  if (action === 'start') {
    const eventId = (payload.event_id ?? '').trim()
    const reason = (payload.reason ?? '').trim()
    if (!eventId) return json({ message: 'Acara tidak valid.' }, 400)
    if (reason.length < 3) return json({ message: 'Alasan dukungan wajib diisi (minimal 3 karakter).' }, 400)

    // 2. Sesi dicatat oleh RPC (terminasuk audit_logs + console_audit_logs).
    const { data: started, error: startError } = await userClient.rpc('console_support_start', {
      p_event_id: eventId,
      p_reason: reason,
    })

    if (startError) {
      console.error('console_support_start failed', startError)
      const message = startError.message?.includes('Alasan')
        ? startError.message
        : 'Sesi dukungan tidak dapat dimulai.'
      return json({ message }, 400)
    }

    const session = started as {
      session_id: string
      tenant_id: string
      tenant_name: string
      event_id: string
      event_name: string
      reason: string
    }

    // 3. Akun bayangan terbatas untuk sesi ini.
    const shadowEmail = `dukungan.${session.session_id}@pintu.local`
    const shadowPassword = `pintu-${crypto.randomUUID()}-${crypto.randomUUID().slice(0, 8)}`
    const appMetadata = {
      tenant_id: session.tenant_id,
      event_id: session.event_id,
      role: 'customer_admin',
      staff_name: `Dukungan — ${superRow.name || superRow.email}`,
      support_session_id: session.session_id,
      support_superadmin_id: userData.user.id,
      support_reason: session.reason,
    }

    const { data: created, error: createError } = await admin.auth.admin.createUser({
      email: shadowEmail,
      password: shadowPassword,
      email_confirm: true,
      app_metadata: appMetadata,
    })

    if (createError || !created.user) {
      console.error('shadow user failed', createError)
      await userClient.rpc('console_support_end', { p_session_id: session.session_id })
      return json({ message: 'Sesi dukungan gagal disiapkan.' }, 500)
    }

    await admin
      .from('support_sessions')
      .update({ auth_user_id: created.user.id })
      .eq('id', session.session_id)

    const authClient = createClient(supabaseUrl, anonKey, { auth: { persistSession: false } })
    const { data: signedIn, error: signInError } = await authClient.auth.signInWithPassword({
      email: shadowEmail,
      password: shadowPassword,
    })

    if (signInError || !signedIn.session) {
      console.error('support signIn failed', signInError)
      await admin.auth.admin.deleteUser(created.user.id)
      await userClient.rpc('console_support_end', { p_session_id: session.session_id })
      return json({ message: 'Sesi dukungan gagal dibuat.' }, 500)
    }

    return json({
      session_id: session.session_id,
      tenant_id: session.tenant_id,
      tenant_name: session.tenant_name,
      event_id: session.event_id,
      event_name: session.event_name,
      reason: session.reason,
      started_at: new Date().toISOString(),
      superadmin_id: userData.user.id,
      superadmin_email: superRow.email,
      access_token: signedIn.session.access_token,
      refresh_token: signedIn.session.refresh_token,
    })
  }

  // ---------------------------------------------------------------- end
  const sessionId = (payload.session_id ?? '').trim()
  if (!sessionId) return json({ message: 'Sesi dukungan tidak valid.' }, 400)

  const { data: ended, error: endError } = await userClient.rpc('console_support_end', {
    p_session_id: sessionId,
  })

  if (endError) {
    console.error('console_support_end failed', endError)
    return json({ message: 'Sesi dukungan tidak dapat ditutup.' }, 400)
  }

  const { data: row } = await admin
    .from('support_sessions')
    .select('auth_user_id')
    .eq('id', sessionId)
    .maybeSingle()

  if (row?.auth_user_id) {
    const { error: deleteError } = await admin.auth.admin.deleteUser(row.auth_user_id)
    if (deleteError) console.error('shadow user cleanup failed', deleteError)
  }

  return json({ ...(ended as Record<string, unknown>), session_id: sessionId })
})
