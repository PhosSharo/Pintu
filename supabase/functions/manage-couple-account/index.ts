// Edge Function: manage-couple-account
// Khusus Admin WO (`customer_admin`): membuat, memperbarui, mereset kata sandi,
// dan mengaktifkan/menonaktifkan akun login Portal Pengantin (`role = 'couple'`)
// yang terikat ketat pada SATU `event_id`.

import { createClient } from 'npm:@supabase/supabase-js@2'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/
const PHONE_ALLOWED_RE = /^[+\d\s().-]+$/
const CANONICAL_PHONE_RE = /^62\d{8,13}$/
const MIN_PASSWORD_LEN = 6

type Action = 'upsert' | 'reset_password' | 'set_active'

interface Payload {
  action?: Action
  event_id?: string
  identifier?: string
  password?: string
  display_name?: string
  active?: boolean
}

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

function parseCoupleIdentifier(
  raw: string,
  eventId: string,
): { authEmail: string; contactEmail: string | null; phone: string | null } | null {
  const trimmed = raw.trim()
  if (!trimmed) return null
  if (trimmed.includes('@')) {
    const cleanEmail = trimmed.toLowerCase()
    if (!EMAIL_RE.test(cleanEmail)) return null
    return { authEmail: cleanEmail, contactEmail: cleanEmail, phone: null }
  }
  const phone = normalizeIndonesianPhone(trimmed)
  if (!phone) return null
  const shortId = eventId.replace(/-/g, '').slice(0, 10)
  return {
    authEmail: `couple.${shortId}.${phone}@pintu.local`,
    contactEmail: null,
    phone,
  }
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  if (req.method !== 'POST') return json({ code: 'method_not_allowed', message: 'Metode tidak didukung.' }, 405)

  const supabaseUrl = Deno.env.get('SUPABASE_URL')
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  if (!supabaseUrl || !serviceKey) {
    return json({ code: 'server_error', message: 'Konfigurasi server belum lengkap.' }, 500)
  }

  const token = req.headers.get('Authorization')?.replace(/^Bearer\s+/i, '').trim()
  if (!token) {
    return json({ code: 'unauthorized', message: 'Sesi admin tidak ditemukan. Masuk kembali.' }, 401)
  }

  let body: Payload
  try {
    body = (await req.json()) as Payload
  } catch {
    return json({ code: 'invalid_format', message: 'Permintaan tidak valid.' }, 400)
  }

  const eventId = (body.event_id ?? '').trim()
  if (!UUID_RE.test(eventId)) {
    return json({ code: 'invalid_event', message: 'ID acara tidak valid.' }, 400)
  }

  const admin = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } })

  // 1. Verifikasi sesi pemanggil adalah `customer_admin` milik tenant acara ini.
  const { data: userData, error: userError } = await admin.auth.getUser(token)
  if (userError || !userData.user) {
    return json({ code: 'unauthorized', message: 'Sesi admin tidak valid. Masuk kembali.' }, 401)
  }

  const callerMeta = (userData.user.app_metadata ?? {}) as Record<string, unknown>
  const callerRole = callerMeta.role
  const callerTenantId = typeof callerMeta.tenant_id === 'string' ? callerMeta.tenant_id : ''

  if (callerRole !== 'customer_admin' || !callerTenantId) {
    return json({ code: 'forbidden', message: 'Hanya Admin acara yang dapat mengelola akun pengantin.' }, 403)
  }

  const { data: eventRow, error: eventError } = await admin
    .from('events')
    .select('id, tenant_id, name')
    .eq('id', eventId)
    .maybeSingle()

  if (eventError || !eventRow || eventRow.tenant_id !== callerTenantId) {
    return json({ code: 'not_found', message: 'Acara tidak ditemukan atau di luar wewenang Anda.' }, 404)
  }

  // Tolak mutasi bila instansi ditangguhkan (kecuali Mode Dukungan terbuka).
  const supportSessionId =
    typeof callerMeta.support_session_id === 'string' ? callerMeta.support_session_id : ''
  let hasOpenSupportSession = false
  if (supportSessionId && UUID_RE.test(supportSessionId)) {
    const { data: supportRow } = await admin
      .from('support_sessions')
      .select('id')
      .eq('id', supportSessionId)
      .eq('tenant_id', callerTenantId)
      .is('ended_at', null)
      .maybeSingle()
    hasOpenSupportSession = Boolean(supportRow)
  }
  if (!hasOpenSupportSession) {
    const { data: tenantRow } = await admin
      .from('tenants')
      .select('id, status')
      .eq('id', callerTenantId)
      .maybeSingle()
    if (!tenantRow || tenantRow.status !== 'active') {
      return json(
        { code: 'tenant_suspended', message: 'Akun instansi sedang tidak aktif. Hubungi penyedia layanan.' },
        403,
      )
    }
  }

  const { data: existing } = await admin
    .from('event_couple_accounts')
    .select('*')
    .eq('event_id', eventId)
    .maybeSingle()

  const action = body.action ?? 'upsert'

  // ------------------------------------------------------- set_active
  if (action === 'set_active') {
    if (!existing) {
      return json({ code: 'not_found', message: 'Akun pengantin belum dibuat untuk acara ini.' }, 404)
    }
    const nextActive = Boolean(body.active)
    const { error: authErr } = await admin.auth.admin.updateUserById(existing.auth_user_id, {
      ban_duration: nextActive ? 'none' : '876000h',
    })
    if (authErr) {
      return json({ code: 'update_failed', message: 'Gagal memperbarui status akun pengantin.' }, 500)
    }

    const { data: updated, error: dbErr } = await admin
      .from('event_couple_accounts')
      .update({ active: nextActive })
      .eq('id', existing.id)
      .select('id, event_id, contact_email, phone, display_name, active, updated_at')
      .single()

    if (dbErr) {
      return json({ code: 'update_failed', message: 'Gagal menyimpan status akun pengantin.' }, 500)
    }

    return json({ ok: true, account: updated })
  }

  // ------------------------------------------------------- reset_password
  if (action === 'reset_password') {
    if (!existing) {
      return json({ code: 'not_found', message: 'Akun pengantin belum dibuat untuk acara ini.' }, 404)
    }
    const password = body.password ?? ''
    if (password.length < MIN_PASSWORD_LEN) {
      return json(
        { code: 'weak_password', message: `Kata sandi minimal ${MIN_PASSWORD_LEN} karakter.` },
        400,
      )
    }
    const { error: authErr } = await admin.auth.admin.updateUserById(existing.auth_user_id, {
      password,
    })
    if (authErr) {
      return json({ code: 'update_failed', message: 'Gagal mereset kata sandi akun pengantin.' }, 500)
    }
    return json({
      ok: true,
      account: {
        id: existing.id,
        event_id: existing.event_id,
        contact_email: existing.contact_email,
        phone: existing.phone,
        display_name: existing.display_name,
        active: existing.active,
        updated_at: new Date().toISOString(),
      },
    })
  }

  // ------------------------------------------------------- upsert (create / update)
  const rawIdentifier = (body.identifier ?? '').trim()
  const parsed = parseCoupleIdentifier(rawIdentifier, eventId)
  if (!parsed) {
    return json(
      {
        code: 'invalid_identifier',
        message: 'Masukkan email atau nomor HP Indonesia yang valid (contoh: 081234567890).',
      },
      400,
    )
  }

  const password = body.password ?? ''
  const displayName = (body.display_name ?? '').trim().slice(0, 80) || String(eventRow.name ?? 'Pengantin').slice(0, 80)
  const desiredActive = body.active === undefined ? (existing ? Boolean(existing.active) : true) : Boolean(body.active)

  const coupleMeta: Record<string, string> = {
    role: 'couple',
    tenant_id: callerTenantId,
    event_id: eventId,
    staff_name: displayName,
    ...(parsed.phone ? { phone: parsed.phone } : {}),
  }

  if (existing) {
    if (password && password.length < MIN_PASSWORD_LEN) {
      return json(
        { code: 'weak_password', message: `Kata sandi minimal ${MIN_PASSWORD_LEN} karakter.` },
        400,
      )
    }

    const updatePayload: Record<string, unknown> = {
      email: parsed.authEmail,
      email_confirm: true,
      app_metadata: coupleMeta,
      ban_duration: desiredActive ? 'none' : '876000h',
    }
    if (password) updatePayload.password = password

    const { error: authErr } = await admin.auth.admin.updateUserById(existing.auth_user_id, updatePayload)
    if (authErr) {
      const duplicate = authErr.message?.toLowerCase().includes('already') || authErr.message?.toLowerCase().includes('exists')
      return json(
        {
          code: duplicate ? 'identifier_taken' : 'update_failed',
          message: duplicate
            ? 'Email atau nomor HP tersebut sudah dipakai akun lain. Gunakan identitas berbeda.'
            : 'Gagal memperbarui akun login pengantin.',
        },
        duplicate ? 409 : 500,
      )
    }

    const { data: updated, error: dbErr } = await admin
      .from('event_couple_accounts')
      .update({
        auth_email: parsed.authEmail,
        contact_email: parsed.contactEmail,
        phone: parsed.phone,
        display_name: displayName,
        active: desiredActive,
      })
      .eq('id', existing.id)
      .select('id, event_id, contact_email, phone, display_name, active, updated_at')
      .single()

    if (dbErr) {
      return json({ code: 'update_failed', message: 'Gagal menyimpan pembaruan akun pengantin.' }, 500)
    }

    return json({ ok: true, account: updated })
  }

  // Buat akun pengantin baru
  if (password.length < MIN_PASSWORD_LEN) {
    return json(
      { code: 'weak_password', message: `Kata sandi wajib diisi (minimal ${MIN_PASSWORD_LEN} karakter).` },
      400,
    )
  }

  const { data: created, error: createErr } = await admin.auth.admin.createUser({
    email: parsed.authEmail,
    password,
    email_confirm: true,
    app_metadata: coupleMeta,
  })

  if (createErr || !created.user) {
    const duplicate = createErr?.message?.toLowerCase().includes('already') || createErr?.message?.toLowerCase().includes('exists')
    return json(
      {
        code: duplicate ? 'identifier_taken' : 'create_failed',
        message: duplicate
          ? 'Email atau nomor HP ini sudah terdaftar pada akun lain. Gunakan email atau nomor HP lain.'
          : 'Gagal membuat akun login pengantin.',
      },
      duplicate ? 409 : 500,
    )
  }

  const { data: inserted, error: insertErr } = await admin
    .from('event_couple_accounts')
    .insert({
      tenant_id: callerTenantId,
      event_id: eventId,
      auth_user_id: created.user.id,
      auth_email: parsed.authEmail,
      contact_email: parsed.contactEmail,
      phone: parsed.phone,
      display_name: displayName,
      active: desiredActive,
    })
    .select('id, event_id, contact_email, phone, display_name, active, updated_at')
    .single()

  if (insertErr) {
    await admin.auth.admin.deleteUser(created.user.id)
    return json({ code: 'create_failed', message: 'Gagal menyimpan tautan akun pengantin.' }, 500)
  }

  return json({ ok: true, account: inserted })
})
