// Edge Function: console-admin
// Pengelolaan instansi & akun Admin EO dari Konsol Developer (superadmin).
//
// Pola keamanan mengikuti `console-support`:
//   1. Token pemanggil divalidasi lewat `auth.getUser`, lalu dicocokkan dengan
//      baris AKTIF di tabel `superadmins` (bukan sekadar klaim JWT).
//   2. Aksi yang menyentuh data instansi dijalankan lewat RPC dengan token
//      SUPERADMIN asli, sehingga `require_superadmin()` dan atribusi audit
//      memakai `auth.uid()` yang sebenarnya — bukan service_role.
//   3. `service_role` hanya dipakai untuk hal yang memang mustahil dari SQL:
//      membuat, mengubah, dan menghapus akun di `auth.users`.
//
// Akun Admin EO tidak punya tabel keanggotaan terpisah: klaim
// `app_metadata.tenant_id` + `role: 'customer_admin'` ADALAH keanggotaannya
// (pola yang sama dengan `redeem-activation`), karena itu semua aksi di sini
// menulis klaim tersebut secara konsisten.

import { createClient } from 'npm:@supabase/supabase-js@2'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

type Action =
  | 'update_tenant'
  | 'delete_tenant'
  | 'list_eo_admins'
  | 'create_eo_admin'
  | 'update_eo_admin'
  | 'reset_eo_admin_password'
  | 'delete_eo_admin'

interface Payload {
  action?: Action
  tenant_id?: string
  user_id?: string
  name?: string
  email?: string
  password?: string
  max_events?: number
  valid_until?: string | null
}

interface AuthUser {
  id: string
  email?: string | null
  last_sign_in_at?: string | null
  created_at?: string
  app_metadata?: Record<string, unknown>
  user_metadata?: Record<string, unknown>
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/
const SHADOW_DOMAIN = '@pintu.local'
const MIN_PASSWORD = 8

/** Klaim penanda akun Admin EO; satu-satunya sumber keanggotaan. */
function adminMeta(tenantId: string, name: string): Record<string, string> {
  return { tenant_id: tenantId, role: 'customer_admin', staff_name: name }
}

/**
 * Seluruh pengguna Auth yang termasuk instansi ini (admin asli maupun akun
 * bayangan `admin.<tenant>@pintu.local`). Dibaca berhalaman sampai habis.
 */
async function listAuthUsers(
  admin: ReturnType<typeof createClient>,
): Promise<{ users: AuthUser[]; truncated: boolean }> {
  const perPage = 200
  const users: AuthUser[] = []
  for (let page = 1; page <= 50; page++) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage })
    if (error || !data) return { users, truncated: true }
    users.push(...data.users)
    if (data.users.length < perPage) return { users, truncated: false }
  }
  return { users, truncated: true }
}

function isShadowInternalEmail(email: string): boolean {
  const lower = email.toLowerCase()
  if (!lower.endsWith(SHADOW_DOMAIN)) return false
  // Akun berbasis nomor HP (`wa.62...@pintu.local`) adalah Admin EO asli, bukan akun bayangan PIN/kru.
  return !lower.startsWith('wa.')
}

function isEoAdmin(user: AuthUser): boolean {
  const meta = user.app_metadata ?? {}
  return (
    meta.role === 'customer_admin' &&
    typeof meta.tenant_id === 'string' &&
    meta.tenant_id.length > 0 &&
    !isShadowInternalEmail(user.email ?? '')
  )
}

function displayName(user: AuthUser): string {
  const meta = user.app_metadata ?? {}
  const fromClaim = typeof meta.staff_name === 'string' ? meta.staff_name.trim() : ''
  if (fromClaim) return fromClaim
  const fromProfile = user.user_metadata?.name
  return typeof fromProfile === 'string' ? fromProfile.trim() : ''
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
  const callerId = userData.user.id

  const { data: superRow, error: superError } = await admin
    .from('superadmins')
    .select('auth_user_id, email, name, active')
    .eq('auth_user_id', callerId)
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

  /** Nama instansi untuk pelabelan; sekaligus validasi keberadaan instansi. */
  const tenantName = async (tenantId: string): Promise<string | null> => {
    const { data } = await admin.from('tenants').select('name').eq('id', tenantId).maybeSingle()
    return (data as { name?: string } | null)?.name ?? null
  }

  const logAdminAction = async (
    action: string,
    summary: string,
    targetType: string,
    targetId: string | null,
    tenantId: string | null,
    detail: Record<string, unknown> = {},
  ) => {
    const { error } = await userClient.rpc('console_log_admin_action', {
      p_action: action,
      p_summary: summary,
      p_target_type: targetType,
      p_target_id: targetId,
      p_tenant_id: tenantId,
      p_detail: detail,
    })
    // Jejak audit tidak boleh menggagalkan aksi yang sudah berhasil.
    if (error) console.error('console_log_admin_action failed', error)
  }

  const action = payload.action

  // ------------------------------------------------------------ admin list
  if (action === 'list_eo_admins') {
    const filterTenant = (payload.tenant_id ?? '').trim()

    const { data: tenantRows } = await admin.from('tenants').select('id, name')
    const names = new Map(
      ((tenantRows ?? []) as { id: string; name: string }[]).map((t) => [t.id, t.name]),
    )

    const { data: superRows } = await admin.from('superadmins').select('auth_user_id')
    const superIds = new Set(((superRows ?? []) as { auth_user_id: string }[]).map((s) => s.auth_user_id))

    const { users, truncated } = await listAuthUsers(admin)
    const rows = users
      .filter((u) => isEoAdmin(u) && !superIds.has(u.id))
      .filter((u) => !filterTenant || u.app_metadata?.tenant_id === filterTenant)
      .map((u) => {
        const tenantId = String(u.app_metadata?.tenant_id ?? '')
        return {
          user_id: u.id,
          email: u.email ?? '',
          name: displayName(u),
          tenant_id: tenantId,
          tenant_name: names.get(tenantId) ?? '',
          last_sign_in_at: u.last_sign_in_at ?? null,
          created_at: u.created_at ?? null,
          is_self: u.id === callerId,
        }
      })
      .sort((a, b) => (a.name || a.email).localeCompare(b.name || b.email, 'id'))

    return json({ admins: rows, truncated })
  }

  // ---------------------------------------------------------- update tenant
  if (action === 'update_tenant') {
    const tenantId = (payload.tenant_id ?? '').trim()
    if (!UUID_RE.test(tenantId)) return json({ message: 'Instansi tidak valid.' }, 400)

    const { data: updated, error } = await userClient.rpc('console_update_tenant_details', {
      p_tenant_id: tenantId,
      p_name: payload.name ?? '',
      p_max_events: payload.max_events ?? 1,
      p_valid_until: payload.valid_until ?? null,
    })

    if (error) {
      console.error('console_update_tenant_details failed', error)
      return json({ message: error.message || 'Instansi tidak dapat diperbarui.' }, 400)
    }

    // RPC mengembalikan `tenant_id`; klien memakai bentuk `id` yang sama dengan
    // daftar instansi.
    const row = updated as {
      tenant_id: string
      name: string
      max_events: number
      valid_until: string | null
      updated_at: string
    }
    return json({
      tenant: {
        id: row.tenant_id,
        name: row.name,
        max_events: row.max_events,
        valid_until: row.valid_until,
        updated_at: row.updated_at,
      },
    })
  }

  // ---------------------------------------------------------- delete tenant
  if (action === 'delete_tenant') {
    const tenantId = (payload.tenant_id ?? '').trim()
    if (!UUID_RE.test(tenantId)) return json({ message: 'Instansi tidak valid.' }, 400)

    const name = await tenantName(tenantId)
    if (!name) return json({ message: 'Instansi tidak ditemukan.' }, 404)

    const { data: superRows } = await admin.from('superadmins').select('auth_user_id')
    const superIds = new Set(((superRows ?? []) as { auth_user_id: string }[]).map((s) => s.auth_user_id))

    // Akun auth milik instansi dikumpulkan SEBELUM datanya hilang.
    const { users } = await listAuthUsers(admin)
    const doomed = users.filter((u) => {
      const metaTenant = u.app_metadata?.tenant_id
      return metaTenant === tenantId && !superIds.has(u.id)
    })

    const { data: purged, error: purgeError } = await userClient.rpc('console_purge_tenant', {
      p_tenant_id: tenantId,
    })
    if (purgeError) {
      console.error('console_purge_tenant failed', purgeError)
      return json({ message: purgeError.message || 'Instansi tidak dapat dihapus.' }, 400)
    }

    let deletedAccounts = 0
    for (const u of doomed) {
      const { error } = await admin.auth.admin.deleteUser(u.id)
      if (error) console.error('deleteUser failed', u.id, error)
      else deletedAccounts += 1
    }

    const summary = purged as { events?: number; guests?: number } | null
    return json({
      ok: true,
      tenant_name: name,
      deleted_events: summary?.events ?? 0,
      deleted_guests: summary?.guests ?? 0,
      deleted_accounts: deletedAccounts,
      orphaned_accounts: doomed.length - deletedAccounts,
    })
  }

  // --------------------------------------------------------- create eo admin
  if (action === 'create_eo_admin') {
    const tenantId = (payload.tenant_id ?? '').trim()
    const name = (payload.name ?? '').trim()
    const email = (payload.email ?? '').trim().toLowerCase()
    const password = payload.password ?? ''

    if (!UUID_RE.test(tenantId)) return json({ message: 'Instansi tidak valid.' }, 400)
    if (name.length < 2 || name.length > 80) {
      return json({ message: 'Nama admin wajib diisi (2–80 karakter).' }, 400)
    }
    if (!EMAIL_RE.test(email)) return json({ message: 'Alamat email tidak valid.' }, 400)
    if (password.length < MIN_PASSWORD) {
      return json({ message: `Kata sandi minimal ${MIN_PASSWORD} karakter.` }, 400)
    }

    const tName = await tenantName(tenantId)
    if (!tName) return json({ message: 'Instansi tidak ditemukan.' }, 404)

    const { data: created, error: createError } = await admin.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      app_metadata: adminMeta(tenantId, name),
      user_metadata: { name },
    })

    if (createError || !created.user) {
      console.error('createUser failed', createError)
      const exists = createError?.message?.toLowerCase().includes('already')
      return json(
        {
          message: exists
            ? 'Email ini sudah terdaftar. Gunakan email lain.'
            : 'Akun Admin EO tidak dapat dibuat.',
        },
        exists ? 409 : 500,
      )
    }

    await logAdminAction(
      'create_eo_admin',
      `Menambah Admin EO ${name} (${email}) di ${tName}`,
      'user',
      created.user.id,
      tenantId,
      { email },
    )

    return json({
      admin: {
        user_id: created.user.id,
        email,
        name,
        tenant_id: tenantId,
        tenant_name: tName,
        last_sign_in_at: null,
        created_at: created.user.created_at ?? null,
        is_self: false,
      },
    })
  }

  // --------------------------------------------------------- update eo admin
  if (action === 'update_eo_admin') {
    const userId = (payload.user_id ?? '').trim()
    const name = (payload.name ?? '').trim()
    const tenantId = (payload.tenant_id ?? '').trim()

    if (!UUID_RE.test(userId)) return json({ message: 'Akun admin tidak valid.' }, 400)
    if (!UUID_RE.test(tenantId)) return json({ message: 'Instansi tidak valid.' }, 400)
    if (name.length < 2 || name.length > 80) {
      return json({ message: 'Nama admin wajib diisi (2–80 karakter).' }, 400)
    }

    const { data: superHit } = await admin
      .from('superadmins')
      .select('auth_user_id')
      .eq('auth_user_id', userId)
      .maybeSingle()
    if (superHit) return json({ message: 'Akun superadmin tidak dapat diubah dari sini.' }, 403)

    const tName = await tenantName(tenantId)
    if (!tName) return json({ message: 'Instansi tidak ditemukan.' }, 404)

    const { data: target, error: readError } = await admin.auth.admin.getUserById(userId)
    if (readError || !target?.user) return json({ message: 'Akun admin tidak ditemukan.' }, 404)
    if (!isEoAdmin(target.user)) {
      return json({ message: 'Akun ini bukan Admin EO.' }, 400)
    }

    const { error: updateError } = await admin.auth.admin.updateUserById(userId, {
      app_metadata: adminMeta(tenantId, name),
      user_metadata: { name },
    })
    if (updateError) {
      console.error('updateUserById failed', updateError)
      return json({ message: 'Akun Admin EO tidak dapat diperbarui.' }, 500)
    }

    await logAdminAction(
      'update_eo_admin',
      `Mengubah Admin EO ${name}${target.user.email ? ` (${target.user.email})` : ''} di ${tName}`,
      'user',
      userId,
      tenantId,
      { email: target.user.email ?? '' },
    )

    return json({
      admin: {
        user_id: userId,
        email: target.user.email ?? '',
        name,
        tenant_id: tenantId,
        tenant_name: tName,
        last_sign_in_at: target.user.last_sign_in_at ?? null,
        created_at: target.user.created_at ?? null,
        is_self: userId === callerId,
      },
    })
  }

  // ---------------------------------------------------- reset password
  if (action === 'reset_eo_admin_password') {
    const userId = (payload.user_id ?? '').trim()
    const password = payload.password ?? ''

    if (!UUID_RE.test(userId)) return json({ message: 'Akun admin tidak valid.' }, 400)
    if (password.length < MIN_PASSWORD) {
      return json({ message: `Kata sandi minimal ${MIN_PASSWORD} karakter.` }, 400)
    }

    const { data: superHit } = await admin
      .from('superadmins')
      .select('auth_user_id')
      .eq('auth_user_id', userId)
      .maybeSingle()
    if (superHit) return json({ message: 'Kata sandi superadmin tidak diubah dari sini.' }, 403)

    const { data: target, error: readError } = await admin.auth.admin.getUserById(userId)
    if (readError || !target?.user) return json({ message: 'Akun admin tidak ditemukan.' }, 404)
    if (!isEoAdmin(target.user)) {
      return json({ message: 'Akun ini bukan Admin EO.' }, 400)
    }

    const { error } = await admin.auth.admin.updateUserById(userId, { password })
    if (error) {
      console.error('password reset failed', error)
      return json({ message: 'Kata sandi tidak dapat diatur ulang.' }, 500)
    }

    const tenantId = String((target.user.app_metadata as { tenant_id?: unknown }).tenant_id ?? '')
    await logAdminAction(
      'reset_eo_admin_password',
      `Mengatur ulang kata sandi Admin EO ${target.user.email ?? userId}`,
      'user',
      userId,
      UUID_RE.test(tenantId) ? tenantId : null,
      { email: target.user.email ?? '' },
    )

    return json({ ok: true })
  }

  // --------------------------------------------------------- delete eo admin
  if (action === 'delete_eo_admin') {
    const userId = (payload.user_id ?? '').trim()
    if (!UUID_RE.test(userId)) return json({ message: 'Akun admin tidak valid.' }, 400)
    if (userId === callerId) return json({ message: 'Anda tidak dapat menghapus akun sendiri.' }, 403)

    const { data: superHit } = await admin
      .from('superadmins')
      .select('auth_user_id')
      .eq('auth_user_id', userId)
      .maybeSingle()
    if (superHit) return json({ message: 'Akun superadmin tidak dapat dihapus.' }, 403)

    const { data: target, error: readError } = await admin.auth.admin.getUserById(userId)
    if (readError || !target?.user) return json({ message: 'Akun admin tidak ditemukan.' }, 404)
    if (!isEoAdmin(target.user)) {
      return json({ message: 'Akun ini bukan Admin EO.' }, 400)
    }

    const tenantId = String((target.user.app_metadata as { tenant_id?: unknown }).tenant_id ?? '')
    const { error } = await admin.auth.admin.deleteUser(userId)
    if (error) {
      console.error('deleteUser failed', error)
      return json({ message: 'Akun Admin EO tidak dapat dihapus.' }, 500)
    }

    await logAdminAction(
      'delete_eo_admin',
      `Menghapus Admin EO ${displayName(target.user) || target.user.email || userId}`,
      'user',
      userId,
      UUID_RE.test(tenantId) ? tenantId : null,
      { email: target.user.email ?? '' },
    )

    return json({ ok: true })
  }

  return json({ message: 'Aksi tidak dikenal.' }, 400)
})
