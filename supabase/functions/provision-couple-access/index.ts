// Edge Function: provision-couple-access (WO Admin / Superadmin only)
// Menyediakan & mengelola akses tunggal Portal Pengantin (Nomor HP + PIN 6 digit)
// per acara dengan email Auth internal deterministik:
//   `couple.${event_id}@internal.neromoments.com`
//
// Invarian kebersihan `auth.users`:
// - Maksimal 1 user Supabase Auth per `event_id` (tidak pernah menduplikasi user).
// - PIN acak 6 digit hanya dikembalikan sekali dalam respons JSON saat dibuat/direset,
//   dan tidak pernah disimpan dalam bentuk plaintext di database.

import { createClient } from 'npm:@supabase/supabase-js@2'
import {
  buildCoupleInternalAuthEmail,
  findAuthUserIdByEmail,
  generateCouplePin,
  normalizeIndonesianPhone,
} from '../_shared/phone.ts'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

interface ProvisionPayload {
  event_id?: string
  couple_phone?: string
  reset_pin?: boolean
  active?: boolean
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
  if (!supabaseUrl || !serviceKey) {
    return json({ ok: false, code: 'server_error', message: 'Konfigurasi server belum lengkap.' }, 500)
  }

  const token = req.headers.get('Authorization')?.replace(/^Bearer\s+/i, '').trim() ?? ''
  if (!token) {
    return json({ ok: false, code: 'unauthorized', message: 'Sesi login diperlukan.' }, 401)
  }

  let body: ProvisionPayload
  try {
    body = (await req.json()) as ProvisionPayload
  } catch {
    return json({ ok: false, code: 'invalid_format', message: 'Format permintaan tidak valid.' }, 400)
  }

  const eventId = (body.event_id ?? '').trim()
  if (!UUID_RE.test(eventId)) {
    return json({ ok: false, code: 'invalid_event', message: 'ID acara tidak valid.' }, 400)
  }

  const normalizedPhone = normalizeIndonesianPhone(body.couple_phone)
  if (!normalizedPhone) {
    return json(
      {
        ok: false,
        code: 'invalid_phone',
        message: 'Masukkan nomor HP / WhatsApp Indonesia yang valid (10–15 digit, contoh: 0812-3456-7890).',
      },
      400,
    )
  }

  const resetPin = body.reset_pin === true
  const admin = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } })

  // 1. Verifikasi JWT & hak kepemilikan acara (WO customer_admin atau Superadmin aktif)
  const { data: userData, error: userErr } = await admin.auth.getUser(token)
  if (userErr || !userData.user) {
    return json({ ok: false, code: 'unauthorized', message: 'Sesi tidak valid. Silakan masuk kembali.' }, 401)
  }

  const caller = userData.user
  const callerMeta = (caller.app_metadata ?? {}) as Record<string, unknown>
  const callerRole = typeof callerMeta.role === 'string' ? callerMeta.role : ''
  const callerTenantId = typeof callerMeta.tenant_id === 'string' ? callerMeta.tenant_id : ''

  const { data: superRow } = await admin
    .from('superadmins')
    .select('auth_user_id')
    .eq('auth_user_id', caller.id)
    .eq('active', true)
    .maybeSingle()

  const isSuperadmin = Boolean(superRow)
  if (!isSuperadmin && (callerRole !== 'customer_admin' || !callerTenantId)) {
    return json(
      { ok: false, code: 'forbidden', message: 'Hanya Admin WO atau Superadmin yang dapat mengatur akses pengantin.' },
      403,
    )
  }

  const { data: eventRow, error: eventErr } = await admin
    .from('events')
    .select('id, tenant_id, name, status, media_purged_at, invitation_config, couple_phone, couple_user_id')
    .eq('id', eventId)
    .maybeSingle()

  if (eventErr || !eventRow) {
    return json({ ok: false, code: 'not_found', message: 'Acara tidak ditemukan.' }, 404)
  }

  if (!isSuperadmin && eventRow.tenant_id !== callerTenantId) {
    return json(
      { ok: false, code: 'forbidden', message: 'Acara ini berada di luar wewenang instansi Anda.' },
      403,
    )
  }

  if (!isSuperadmin) {
    const supportSessionId =
      typeof callerMeta.support_session_id === 'string' ? callerMeta.support_session_id : ''
    let hasOpenSupport = false
    if (supportSessionId && UUID_RE.test(supportSessionId)) {
      const { data: sup } = await admin
        .from('support_sessions')
        .select('id')
        .eq('id', supportSessionId)
        .eq('tenant_id', eventRow.tenant_id)
        .is('ended_at', null)
        .maybeSingle()
      hasOpenSupport = Boolean(sup)
    }
    if (!hasOpenSupport) {
      const { data: tenantRow } = await admin
        .from('tenants')
        .select('id, status')
        .eq('id', eventRow.tenant_id)
        .maybeSingle()
      if (!tenantRow || tenantRow.status !== 'active') {
        return json(
          { ok: false, code: 'tenant_suspended', message: 'Akun instansi sedang tidak aktif.' },
          403,
        )
      }
    }
  }

  if (eventRow.media_purged_at) {
    return json(
      { ok: false, code: 'event_purged', message: 'Media acara ini sudah dihapus dan acara telah diarsipkan.' },
      400,
    )
  }

  // 2. Periksa apakah user Auth pengantin untuk `event_id` ini sudah ada
  const { data: existingAccount } = await admin
    .from('event_couple_accounts')
    .select('id, auth_user_id, auth_email, phone, display_name, active')
    .eq('event_id', eventId)
    .maybeSingle()

  const internalEmail = buildCoupleInternalAuthEmail(eventId)
  const invCfg = (eventRow.invitation_config ?? {}) as Record<string, unknown>
  const coupleNames =
    typeof invCfg.coupleNames === 'string' && invCfg.coupleNames.trim()
      ? invCfg.coupleNames.trim()
      : ''
  const displayName = (
    coupleNames ||
    existingAccount?.display_name ||
    String(eventRow.name ?? 'Pengantin')
  ).slice(0, 80)

  let coupleUserId: string | null =
    (typeof eventRow.couple_user_id === 'string' && eventRow.couple_user_id) ||
    (typeof existingAccount?.auth_user_id === 'string' && existingAccount.auth_user_id) ||
    null

  const desiredActive =
    body.active === undefined
      ? existingAccount
        ? Boolean(existingAccount.active)
        : true
      : Boolean(body.active)

  const appMetadata = {
    role: 'couple',
    event_id: eventId,
    tenant_id: eventRow.tenant_id,
    staff_name: displayName,
    phone: normalizedPhone,
  }

  // Bila belum tercatat di DB, cek apakah user deterministik sudah ada di `auth.users`
  // (mencegah duplikat pada retry / pemulihan kegagalan parsial).
  if (!coupleUserId) {
    const recoveredId = await findAuthUserIdByEmail(admin, internalEmail)
    if (recoveredId) {
      coupleUserId = recoveredId
    }
  }

  // 3A. Buat akun Auth pengantin baru (hanya jika belum ada user sama sekali)
  if (!coupleUserId) {
    const pin = generateCouplePin()
    const { data: created, error: createErr } = await admin.auth.admin.createUser({
      email: internalEmail,
      password: pin,
      email_confirm: true,
      app_metadata: appMetadata,
    })

    if (createErr || !created.user) {
      // Tangani race condition: bila user baru saja dibuat oleh request paralel, pakai ulang
      const racedId = await findAuthUserIdByEmail(admin, internalEmail)
      if (!racedId) {
        console.error('provision-couple-access createUser failed', createErr)
        return json({ ok: false, code: 'create_failed', message: 'Gagal membuat akses pengantin.' }, 500)
      }
      coupleUserId = racedId
      const { error: syncErr } = await admin.auth.admin.updateUserById(coupleUserId, {
        email: internalEmail,
        email_confirm: true,
        password: pin,
        app_metadata: appMetadata,
        ban_duration: desiredActive ? 'none' : '876000h',
      })
      if (syncErr) {
        console.error('provision-couple-access race sync failed', syncErr)
        return json({ ok: false, code: 'create_failed', message: 'Gagal menyinkronkan akses pengantin.' }, 500)
      }
    } else {
      coupleUserId = created.user.id
    }

    const { error: evUpdateErr } = await admin
      .from('events')
      .update({
        couple_phone: normalizedPhone,
        couple_user_id: coupleUserId,
        updated_at: new Date().toISOString(),
      })
      .eq('id', eventId)

    if (evUpdateErr) {
      console.error('provision-couple-access event update failed', evUpdateErr)
      return json({ ok: false, code: 'db_update_failed', message: 'Gagal menyimpan akses pengantin pada acara.' }, 500)
    }

    const { error: accUpsertErr } = await admin
      .from('event_couple_accounts')
      .upsert(
        {
          tenant_id: eventRow.tenant_id,
          event_id: eventId,
          auth_user_id: coupleUserId,
          auth_email: internalEmail,
          contact_email: null,
          phone: normalizedPhone,
          display_name: displayName,
          active: desiredActive,
        },
        { onConflict: 'event_id' },
      )

    if (accUpsertErr) {
      console.error('provision-couple-access account upsert failed', accUpsertErr)
      return json({ ok: false, code: 'db_update_failed', message: 'Gagal menyimpan tautan akun pengantin.' }, 500)
    }

    return json({
      ok: true,
      phone: normalizedPhone,
      pin,
      created: true,
      reset: false,
      active: desiredActive,
    })
  }

  // 3B. User Auth sudah ada -> JANGAN buat user duplikat; perbarui metadata/nomor (dan reset PIN bila diminta)
  const newPin = resetPin ? generateCouplePin() : null
  const updatePayload: Record<string, unknown> = {
    email: internalEmail,
    email_confirm: true,
    app_metadata: appMetadata,
    ban_duration: desiredActive ? 'none' : '876000h',
  }
  if (newPin) {
    updatePayload.password = newPin
  }

  const { error: updateAuthErr } = await admin.auth.admin.updateUserById(coupleUserId, updatePayload)
  if (updateAuthErr) {
    console.error('provision-couple-access updateUserById failed', updateAuthErr)
    return json(
      { ok: false, code: 'update_failed', message: 'Gagal memperbarui kredensial akses pengantin.' },
      500,
    )
  }

  const { error: evUpdateErr } = await admin
    .from('events')
    .update({
      couple_phone: normalizedPhone,
      couple_user_id: coupleUserId,
      updated_at: new Date().toISOString(),
    })
    .eq('id', eventId)

  if (evUpdateErr) {
    console.error('provision-couple-access event update failed', evUpdateErr)
    return json({ ok: false, code: 'db_update_failed', message: 'Gagal memperbarui nomor HP pengantin.' }, 500)
  }

  const { error: accUpsertErr } = await admin
    .from('event_couple_accounts')
    .upsert(
      {
        tenant_id: eventRow.tenant_id,
        event_id: eventId,
        auth_user_id: coupleUserId,
        auth_email: internalEmail,
        contact_email: null,
        phone: normalizedPhone,
        display_name: displayName,
        active: desiredActive,
      },
      { onConflict: 'event_id' },
    )

  if (accUpsertErr) {
    console.error('provision-couple-access account upsert failed', accUpsertErr)
    return json({ ok: false, code: 'db_update_failed', message: 'Gagal menyinkronkan akun pengantin.' }, 500)
  }

  if (newPin) {
    return json({
      ok: true,
      phone: normalizedPhone,
      pin: newPin,
      created: false,
      reset: true,
      active: desiredActive,
    })
  }

  return json({
    ok: true,
    phone: normalizedPhone,
    created: false,
    reset: false,
    active: desiredActive,
  })
})
