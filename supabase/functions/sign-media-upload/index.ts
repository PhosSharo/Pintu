// Edge Function: sign-media-upload
// Menandatangani URL PUT presigned AWS SigV4 (Web Crypto API, 100% Cloudflare R2)
// dengan pengikatan ketat `Content-Length`, `Content-Type`, dan
// `Cache-Control: public, max-age=31536000, immutable` di bawah `events/{eventId}/...`.
//
// Mendukung 3 pemanggil sah:
//   1. `customer_admin` / `superadmin` (JWT terverifikasi, milik tenant acara)
//   2. `couple` (JWT terverifikasi, terikat ketat pada `event_id` acara)
//   3. Tamu Album Acara valid (`purpose = 'album_photo' | 'album_thumb'` + `album_slug` + `device_token`)

import { createClient } from 'npm:@supabase/supabase-js@2'
import { countInvitationAssets, resolveEventEntitlements } from '../_shared/entitlements.ts'
import {
  CACHE_CONTROL_IMMUTABLE,
  DEFAULT_MEDIA_PUBLIC_BASE_URL,
  buildR2ObjectKey,
  createPresignedR2PutUrl,
  validateMediaUploadRequest,
  type MediaPurpose,
} from '../_shared/mediaUploadPolicy.ts'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Expose-Headers': 'Retry-After',
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const GUEST_ALBUM_DEVICE_MAX_PER_HOUR = 30
const GUEST_ALBUM_IP_MAX_PER_HOUR = 120
const GUEST_ALBUM_WINDOW_MS = 60 * 60 * 1000

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
}

function clientIp(req: Request): string {
  const cfIp = req.headers.get('cf-connecting-ip')?.trim()
  if (cfIp) return cfIp.toLowerCase()
  const realIp = req.headers.get('x-real-ip')?.trim()
  if (realIp) return realIp.toLowerCase()
  const forwarded = req.headers.get('x-forwarded-for')
  if (forwarded) {
    const parts = forwarded.split(',').map((s) => s.trim()).filter(Boolean)
    if (parts.length > 0) return parts[parts.length - 1].toLowerCase()
  }
  return ''
}

interface SignRequestPayload {
  event_id?: string
  purpose?: MediaPurpose
  mime_type?: string
  content_type?: string
  size_bytes?: number
  content_length?: number
  photo_id?: string
  current_gallery_count?: number
  album_slug?: string
  device_token?: string
}

function json(body: unknown, status = 200, extraHeaders?: Record<string, string>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json', ...extraHeaders },
  })
}

async function checkAndRecordRateLimit(
  admin: ReturnType<typeof createClient>,
  params: { bucketKey: string; scope: string; limit: number; windowMs: number },
): Promise<{ allowed: boolean; retryAfterSeconds: number }> {
  const since = new Date(Date.now() - params.windowMs).toISOString()
  const { count, error } = await admin
    .from('public_rate_limit_hits')
    .select('id', { count: 'exact', head: true })
    .eq('bucket_key', params.bucketKey)
    .gte('created_at', since)

  if (error) {
    // Jika tabel rate-limit belum dimigrasi, jangan matikan jalur unggah.
    return { allowed: true, retryAfterSeconds: 0 }
  }

  if ((count ?? 0) >= params.limit) {
    const { data: oldestRow } = await admin
      .from('public_rate_limit_hits')
      .select('created_at')
      .eq('bucket_key', params.bucketKey)
      .gte('created_at', since)
      .order('created_at', { ascending: true })
      .limit(1)
      .maybeSingle()

    const oldestMs =
      oldestRow && typeof oldestRow.created_at === 'string'
        ? Date.parse(oldestRow.created_at)
        : Number.NaN
    const retryAfterSeconds = Number.isFinite(oldestMs)
      ? Math.max(1, Math.min(Math.ceil(params.windowMs / 1000), Math.ceil((oldestMs + params.windowMs - Date.now()) / 1000)))
      : 60
    return { allowed: false, retryAfterSeconds }
  }

  await admin.from('public_rate_limit_hits').insert({
    bucket_key: params.bucketKey,
    scope: params.scope,
  })
  return { allowed: true, retryAfterSeconds: 0 }
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  if (req.method !== 'POST') {
    return json({ ok: false, code: 'method_not_allowed', message: 'Metode tidak didukung.' }, 405)
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL')
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  const anonKey = (Deno.env.get('SUPABASE_ANON_KEY') ?? '').trim()
  if (!supabaseUrl || !serviceKey) {
    return json({ ok: false, code: 'server_error', message: 'Konfigurasi server belum lengkap.' }, 500)
  }

  let body: SignRequestPayload
  try {
    body = (await req.json()) as SignRequestPayload
  } catch {
    return json({ ok: false, code: 'invalid_format', message: 'Permintaan tidak valid.' }, 400)
  }

  const validation = validateMediaUploadRequest({
    purpose: body.purpose,
    mimeType: body.mime_type ?? body.content_type,
    sizeBytes: body.size_bytes ?? body.content_length,
  })
  if (!validation.ok) {
    return json(
      { ok: false, code: validation.code, message: validation.message },
      validation.status,
    )
  }

  const { purpose, mimeType, ext, sizeBytes } = validation
  const admin = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } })

  // 1. Autentikasi pemanggil (Admin / Superadmin / Couple / Tamu Album)
  let eventId = (body.event_id ?? '').trim()
  let callerIsSuperadmin = false
  let callerSupportSessionId = ''
  const authHeader = req.headers.get('Authorization')?.replace(/^Bearer\s+/i, '').trim() ?? ''
  const isGuestAlbumPurpose = purpose === 'album_photo' || purpose === 'album_thumb'
  const isGuestAlbumCall =
    isGuestAlbumPurpose &&
    Boolean((body.album_slug ?? '').trim()) &&
    Boolean((body.device_token ?? '').trim()) &&
    (!authHeader || (Boolean(anonKey) && authHeader === anonKey))

  if (isGuestAlbumCall) {
    const albumSlug = (body.album_slug ?? '').trim().toLowerCase()
    const deviceToken = (body.device_token ?? '').trim()
    if (!albumSlug || !deviceToken) {
      return json({ ok: false, code: 'unauthorized', message: 'Sesi tamu album tidak valid.' }, 401)
    }

    // Batas laju server-side unggahan publik Album Acara: maks 30/jam per deviceToken
    // (terpisah untuk pasangan album_photo & album_thumb agar 30 foto penuh/jam lolos mulus)
    // serta batas aman NAT 120/jam per IP -> HTTP 429.
    const devBucket = `sign_${purpose}:dev:${await sha256Hex(`${albumSlug}:${deviceToken}`)}`
    const devRate = await checkAndRecordRateLimit(admin, {
      bucketKey: devBucket,
      scope: `sign_${purpose}_device`,
      limit: GUEST_ALBUM_DEVICE_MAX_PER_HOUR,
      windowMs: GUEST_ALBUM_WINDOW_MS,
    })
    if (!devRate.allowed) {
      return json(
        {
          ok: false,
          code: 'rate_limited',
          message:
            'Terlalu banyak permintaan unggah foto dari perangkat ini (maksimal 30 foto per jam). Tunggu beberapa menit lalu coba lagi.',
        },
        429,
        { 'Retry-After': String(devRate.retryAfterSeconds) },
      )
    }

    const reqIp = clientIp(req)
    if (reqIp) {
      const ipBucket = `sign_${purpose}:ip:${await sha256Hex(`${albumSlug}:${reqIp}`)}`
      const ipRate = await checkAndRecordRateLimit(admin, {
        bucketKey: ipBucket,
        scope: `sign_${purpose}_ip`,
        limit: GUEST_ALBUM_IP_MAX_PER_HOUR,
        windowMs: GUEST_ALBUM_WINDOW_MS,
      })
      if (!ipRate.allowed) {
        return json(
          {
            ok: false,
            code: 'rate_limited',
            message:
              'Terlalu banyak permintaan unggah foto dari jaringan ini. Silakan tunggu beberapa menit lalu coba lagi.',
          },
          429,
          { 'Retry-After': String(ipRate.retryAfterSeconds) },
        )
      }
    }

    const { data: albumCfg } = await admin
      .from('album_configs')
      .select('event_id, max_photos_per_guest')
      .eq('slug', albumSlug)
      .maybeSingle()

    if (!albumCfg) {
      return json({ ok: false, code: 'album_not_found', message: 'Album acara tidak ditemukan.' }, 404)
    }
    eventId = String(albumCfg.event_id)

    const { data: participant } = await admin
      .from('album_participants')
      .select('id')
      .eq('event_id', eventId)
      .eq('device_token', deviceToken)
      .maybeSingle()

    if (!participant) {
      return json(
        { ok: false, code: 'participant_not_found', message: 'Masukkan nama Anda di Album Acara terlebih dahulu.' },
        403,
      )
    }

    const { count: guestCount } = await admin
      .from('album_photos')
      .select('id', { count: 'exact', head: true })
      .eq('participant_id', participant.id)
      .neq('moderation_status', 'rejected')

    if ((guestCount ?? 0) >= Number(albumCfg.max_photos_per_guest ?? 5)) {
      return json(
        { ok: false, code: 'quota_full', message: 'Kuota unggah foto Anda di Album Acara sudah penuh.' },
        403,
      )
    }
  } else {
    if (!UUID_RE.test(eventId)) {
      return json({ ok: false, code: 'invalid_event', message: 'ID acara tidak valid.' }, 400)
    }
    if (!authHeader) {
      return json({ ok: false, code: 'unauthorized', message: 'Sesi login diperlukan untuk mengunggah media.' }, 401)
    }

    const { data: userData, error: userErr } = await admin.auth.getUser(authHeader)
    if (userErr || !userData.user) {
      return json({ ok: false, code: 'unauthorized', message: 'Sesi tidak valid. Silakan masuk kembali.' }, 401)
    }

    const user = userData.user
    const meta = (user.app_metadata ?? {}) as Record<string, unknown>
    const role = typeof meta.role === 'string' ? meta.role : ''
    const callerTenantId = typeof meta.tenant_id === 'string' ? meta.tenant_id : ''
    const callerEventId = typeof meta.event_id === 'string' ? meta.event_id : ''
    callerSupportSessionId = typeof meta.support_session_id === 'string' ? meta.support_session_id : ''

    const { data: superRow } = await admin
      .from('superadmins')
      .select('auth_user_id')
      .eq('auth_user_id', user.id)
      .eq('active', true)
      .maybeSingle()

    callerIsSuperadmin = Boolean(superRow)
    if (!callerIsSuperadmin) {
      if (role === 'couple') {
        if (callerEventId !== eventId || isGuestAlbumPurpose) {
          return json(
            { ok: false, code: 'forbidden', message: 'Anda tidak memiliki izin mengunggah media ke acara ini.' },
            403,
          )
        }
        const { data: coupleAcc } = await admin
          .from('event_couple_accounts')
          .select('active')
          .eq('event_id', eventId)
          .eq('auth_user_id', user.id)
          .maybeSingle()
        if (!coupleAcc || !coupleAcc.active) {
          return json(
            { ok: false, code: 'forbidden', message: 'Akses Portal Pengantin sedang dinonaktifkan.' },
            403,
          )
        }
      } else if (role === 'customer_admin') {
        const { data: evCheck } = await admin
          .from('events')
          .select('id, tenant_id')
          .eq('id', eventId)
          .maybeSingle()
        if (!evCheck || evCheck.tenant_id !== callerTenantId) {
          return json(
            { ok: false, code: 'forbidden', message: 'Acara ini berada di luar wewenang instansi Anda.' },
            403,
          )
        }
      } else {
        return json(
          { ok: false, code: 'forbidden', message: 'Hanya Admin atau Pengantin yang dapat mengunggah media studio.' },
          403,
        )
      }
    }
  }

  // 2. Muat acara + hak paket & kuota efektif
  const { data: eventRow, error: eventErr } = await admin
    .from('events')
    .select(
      'id, tenant_id, status, package_preset, entitlements, module_flags, invitation_config, max_invitation_photos, max_album_photos, invitation_video_mode',
    )
    .eq('id', eventId)
    .maybeSingle()

  if (eventErr || !eventRow) {
    return json({ ok: false, code: 'event_not_found', message: 'Acara tidak ditemukan.' }, 404)
  }

  const entitlements = resolveEventEntitlements({
    package_preset: eventRow.package_preset,
    entitlements: eventRow.entitlements,
  })

  const { data: tenantRow } = await admin
    .from('tenants')
    .select('status, max_invitation_photos, max_album_photos, invitation_video_mode')
    .eq('id', eventRow.tenant_id)
    .maybeSingle()

  if (!callerIsSuperadmin) {
    let hasOpenSupport = false
    if (callerSupportSessionId && UUID_RE.test(callerSupportSessionId)) {
      const { data: sup } = await admin
        .from('support_sessions')
        .select('id')
        .eq('id', callerSupportSessionId)
        .eq('tenant_id', eventRow.tenant_id)
        .is('ended_at', null)
        .maybeSingle()
      hasOpenSupport = Boolean(sup)
    }
    if (!hasOpenSupport && (!tenantRow || tenantRow.status !== 'active')) {
      return json(
        { ok: false, code: 'tenant_suspended', message: 'Layanan acara sedang tidak aktif.' },
        403,
      )
    }
  }

  const isAlbumGuestUpload = purpose === 'album_photo' || purpose === 'album_thumb'
  const isAlbumCoverUpload = purpose === 'album_cover'
  const isWelcomeBackdropUpload = purpose === 'welcome_backdrop'
  const isInvitationUpload = !isAlbumGuestUpload && !isAlbumCoverUpload && !isWelcomeBackdropUpload

  // Tegakkan entitlements modul di server tanpa memutus fitur paket apa pun:
  if (isAlbumGuestUpload || isAlbumCoverUpload) {
    if (!entitlements.album) {
      return json(
        {
          ok: false,
          code: 'module_disabled',
          message: 'Modul Live Wedding Album tidak aktif pada paket acara ini.',
        },
        403,
      )
    }
    if (isAlbumGuestUpload) {
      const flags = (eventRow.module_flags ?? {}) as Record<string, unknown>
      if (eventRow.status !== 'aktif' || flags.album !== true) {
        return json(
          { ok: false, code: 'album_inactive', message: 'Album Acara sedang tidak aktif.' },
          403,
        )
      }
    }
  }

  if (isWelcomeBackdropUpload) {
    if (!entitlements.welcome_screen && !entitlements.invitation) {
      return json(
        {
          ok: false,
          code: 'module_disabled',
          message: 'Fitur Layar Sapa / Foto Mempelai tidak aktif pada paket acara ini.',
        },
        403,
      )
    }
  }

  if (isInvitationUpload) {
    if (!entitlements.invitation) {
      return json(
        {
          ok: false,
          code: 'module_disabled',
          message: 'Modul Undangan Digital tidak aktif pada paket acara ini.',
        },
        403,
      )
    }
    if (purpose === 'invitation_qris' && !entitlements.digital_gift) {
      return json(
        {
          ok: false,
          code: 'module_disabled',
          message: 'Fitur Digital Gift tidak aktif pada paket acara ini.',
        },
        403,
      )
    }
  }

  const maxAlbumPhotos = Number(eventRow.max_album_photos ?? tenantRow?.max_album_photos ?? 150)

  // 3. Tegakkan kuota efektif di server (thumbnail OG WhatsApp <= 250 KB JPEG dikecualikan
  //    dari pemblokiran batas aset agar sampul baru selalu bisa menyiapkan OG image aman WA).
  if (isInvitationUpload && purpose !== 'invitation_og_thumbnail' && entitlements.max_assets !== null) {
    const storedAssets = countInvitationAssets(eventRow.invitation_config)
    const draftGallery = Math.max(
      0,
      Number.isFinite(Number(body.current_gallery_count)) ? Number(body.current_gallery_count) : 0,
    )
    const existingCfg = (eventRow.invitation_config ?? {}) as Record<string, unknown>
    const galleryObj = (existingCfg.gallery ?? {}) as Record<string, unknown>
    const storedGallery = Array.isArray(galleryObj.photos) ? galleryObj.photos.length : 0
    const effectiveAssetCount =
      purpose === 'invitation_gallery'
        ? storedAssets + Math.max(0, draftGallery - storedGallery)
        : storedAssets

    if (effectiveAssetCount >= entitlements.max_assets) {
      return json(
        {
          ok: false,
          code: 'invitation_photo_quota_full',
          message: `Batas aset undangan sudah tercapai (${entitlements.max_assets} aset). Hapus media lama atau upgrade paket.`,
        },
        403,
      )
    }
  }

  if (isAlbumGuestUpload) {
    const { count: albumCount } = await admin
      .from('album_photos')
      .select('id', { count: 'exact', head: true })
      .eq('event_id', eventId)
      .neq('moderation_status', 'rejected')

    if ((albumCount ?? 0) >= maxAlbumPhotos) {
      return json(
        {
          ok: false,
          code: 'album_quota_full',
          message: `Kuota penyimpanan Album Acara sudah penuh (${maxAlbumPhotos} foto).`,
        },
        403,
      )
    }
  }

  // 4. Susun key objek Cloudflare R2 deterministik di bawah `events/{eventId}/...`
  const requestedPhotoId = (body.photo_id ?? '').trim()
  let fileId: string
  if (isAlbumGuestUpload || isWelcomeBackdropUpload) {
    if (requestedPhotoId) {
      if (!UUID_RE.test(requestedPhotoId)) {
        return json({ ok: false, code: 'invalid_photo_id', message: 'ID berkas tidak valid.' }, 400)
      }
      fileId = requestedPhotoId
    } else {
      fileId = crypto.randomUUID()
    }
  } else {
    fileId = crypto.randomUUID()
  }

  const r2ObjectKey = buildR2ObjectKey({
    eventId,
    purpose,
    fileId,
    ext,
  })

  // 5. Wajib Cloudflare R2 (nol fallback ke Supabase Storage agar 100% media lewat R2)
  const s3Endpoint = (Deno.env.get('MEDIA_S3_ENDPOINT') ?? '').trim()
  const s3Bucket = (Deno.env.get('MEDIA_S3_BUCKET') ?? '').trim()
  const s3AccessKey = (Deno.env.get('MEDIA_S3_ACCESS_KEY_ID') ?? '').trim()
  const s3SecretKey = (Deno.env.get('MEDIA_S3_SECRET_ACCESS_KEY') ?? '').trim()
  const publicBaseUrl = (
    Deno.env.get('MEDIA_PUBLIC_BASE_URL') ?? DEFAULT_MEDIA_PUBLIC_BASE_URL
  ).trim()
  const s3Region = (Deno.env.get('MEDIA_S3_REGION') ?? 'auto').trim() || 'auto'

  if (!s3Endpoint || !s3Bucket || !s3AccessKey || !s3SecretKey) {
    return json(
      {
        ok: false,
        code: 'storage_not_configured',
        message: 'Penyimpanan media Cloudflare R2 belum dikonfigurasi pada server.',
      },
      503,
    )
  }

  try {
    const presigned = await createPresignedR2PutUrl({
      endpoint: s3Endpoint,
      bucket: s3Bucket,
      accessKeyId: s3AccessKey,
      secretAccessKey: s3SecretKey,
      region: s3Region,
      objectKey: r2ObjectKey,
      contentType: mimeType,
      contentLength: sizeBytes,
      cacheControl: CACHE_CONTROL_IMMUTABLE,
      expiresSeconds: 300,
    })

    const cleanBase = publicBaseUrl.replace(/\/+$/, '')
    return json({
      ok: true,
      mode: 's3_presigned',
      upload_url: presigned.uploadUrl,
      public_url: `${cleanBase}/${r2ObjectKey}`,
      object_path: r2ObjectKey,
      content_type: mimeType,
      content_length: sizeBytes,
      cache_control: presigned.cacheControl,
      required_headers: presigned.requiredHeaders,
      expires_in: 300,
    })
  } catch {
    return json(
      { ok: false, code: 'sign_failed', message: 'Gagal menyiapkan tautan unggah penyimpanan media.' },
      500,
    )
  }
})
