// Edge Function: crew-login (Pair-First Event Code Validation)
// Memvalidasi `Kode Acara` (event_code) untuk memasangkan tablet ke sebuah acara
// dan mengembalikan metadata pemasangan + jumlah petugas aktif per peran
// (`registration_staff_count`, `usher_staff_count`) serta `admin_pin_enabled`.
//
// Penting: fungsi ini TIDAK lagi menerbitkan sesi kru generik langsung ke `Pintu`.
// Setelah tablet terpasang, petugas wajib memilih peran (`Meja Registrasi` atau
// `Usher`) lalu masuk menggunakan PIN pribadi lewat `staff-login`, atau Admin
// masuk menggunakan PIN Admin / Email / Nomor HP.

import { createClient } from 'npm:@supabase/supabase-js@2'
import { resolveEventEntitlements } from '../_shared/entitlements.ts'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

interface Payload {
  event_code?: string
  mode?: string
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
  if (req.method !== 'POST') return json({ code: 'method_not_allowed', message: 'Metode tidak didukung.' }, 405)

  const supabaseUrl = Deno.env.get('SUPABASE_URL')
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  if (!supabaseUrl || !serviceKey) {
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

  // 1. Verifikasi Kode Acara di database (rate limit berjalan di sana; acara 0 staf tetap valid untuk pairing).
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
    registration_staff_count?: number
    usher_staff_count?: number
    admin_pin_enabled?: boolean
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
    return json(
      {
        code: 'code_not_found',
        message: result.message ?? 'Kode Acara tidak ditemukan. Periksa kembali kode dari koordinator acara.',
      },
      404,
    )
  }

  // 1b. Periksa entitlement Digital Guestbook sebelum mengizinkan pairing kru.
  const { data: eventEntRow } = await admin
    .from('events')
    .select('package_preset, entitlements')
    .eq('id', result.event_id)
    .maybeSingle()

  if (eventEntRow) {
    const entitlements = resolveEventEntitlements({
      package_preset: eventEntRow.package_preset,
      entitlements: eventEntRow.entitlements,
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
  }

  // 2. Pastikan jumlah petugas aktif & status PIN Admin selalu tersedia
  //    (termasuk sebelum migrasi SQL terbaru dijalankan).
  let regCount = typeof result.registration_staff_count === 'number' ? result.registration_staff_count : null
  let usherCount = typeof result.usher_staff_count === 'number' ? result.usher_staff_count : null
  let adminPinEnabled = typeof result.admin_pin_enabled === 'boolean' ? result.admin_pin_enabled : null

  if (regCount === null || usherCount === null) {
    const { data: counts } = await admin.schema('public').rpc('event_staff_counts', {
      p_event_id: result.event_id,
    })
    const row = (counts ?? {}) as { registration?: number; usher?: number }
    regCount = Math.max(0, Number(row.registration ?? 0) || 0)
    usherCount = Math.max(0, Number(row.usher ?? 0) || 0)
  }

  if (adminPinEnabled === null) {
    const { data: pinRow } = await admin
      .from('admin_pins')
      .select('enabled')
      .eq('tenant_id', result.tenant_id)
      .maybeSingle()
    adminPinEnabled = Boolean(pinRow && (pinRow.enabled ?? true))
  }

  return json({
    mode: 'pair',
    event_id: result.event_id,
    tenant_id: result.tenant_id,
    event_name: result.event_name ?? '',
    event_date: result.event_date ?? null,
    event_code: result.event_code ?? eventCode,
    registration_staff_count: regCount,
    usher_staff_count: usherCount,
    admin_pin_enabled: adminPinEnabled,
  })
})
