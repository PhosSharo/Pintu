// Edge Function: sign-media-upload
// Menandatangani URL PUT presigned AWS SigV4 (Web Crypto API, nol dependensi eksternal)
// untuk Cloudflare R2 / MinIO S3 / AWS S3, atau mengembalikan `{ mode: 'supabase_fallback' }`
// ketika variabel lingkungan S3/R2 belum dikonfigurasi.
//
// Mendukung 3 pemanggil sah:
//   1. `customer_admin` / `superadmin` (JWT terverifikasi, milik tenant acara)
//   2. `couple` (JWT terverifikasi, terikat ketat pada `event_id` acara)
//   3. Tamu Album Acara valid (`purpose = 'album_photo'` + `album_slug` + `device_token`)

import { createClient } from 'npm:@supabase/supabase-js@2'
import { countInvitationAssets, resolveEventEntitlements } from '../_shared/entitlements.ts'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const ALLOWED_IMAGE_MIMES = new Set(['image/webp', 'image/jpeg', 'image/png'])
const ALLOWED_VIDEO_MIMES = new Set(['video/mp4', 'video/webm'])
const ALLOWED_AUDIO_MIMES = new Set(['audio/mpeg'])

const MAX_IMAGE_BYTES = 5 * 1024 * 1024 // 5 MB
const MAX_VIDEO_BYTES = 30 * 1024 * 1024 // 30 MB
const MAX_AUDIO_BYTES = 8 * 1024 * 1024 // 8 MB

type MediaPurpose =
  | 'invitation_cover'
  | 'invitation_couple'
  | 'invitation_gallery'
  | 'invitation_story'
  | 'invitation_qris'
  | 'invitation_asset'
  | 'invitation_video'
  | 'invitation_hero_video'
  | 'invitation_audio'
  | 'album_photo'

const VALID_PURPOSES = new Set<MediaPurpose>([
  'invitation_cover',
  'invitation_couple',
  'invitation_gallery',
  'invitation_story',
  'invitation_qris',
  'invitation_asset',
  'invitation_video',
  'invitation_hero_video',
  'invitation_audio',
  'album_photo',
])

// Video Latar sampul (ambient) menerima MP4/WebM dengan batas 12 MB (klien & server).
const MAX_HERO_VIDEO_BYTES = 12 * 1024 * 1024

interface SignRequestPayload {
  event_id?: string
  purpose?: MediaPurpose
  mime_type?: string
  size_bytes?: number
  current_gallery_count?: number
  album_slug?: string
  device_token?: string
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
}

function extFromMime(mime: string): string {
  switch (mime) {
    case 'image/webp':
      return 'webp'
    case 'image/jpeg':
      return 'jpg'
    case 'image/png':
      return 'png'
    case 'video/mp4':
      return 'mp4'
    case 'video/webm':
      return 'webm'
    case 'audio/mpeg':
      return 'mp3'
    default:
      return 'bin'
  }
}

function mediaCategoryOf(mime: string): 'image' | 'video' | 'audio' | null {
  if (ALLOWED_IMAGE_MIMES.has(mime)) return 'image'
  if (ALLOWED_VIDEO_MIMES.has(mime)) return 'video'
  if (ALLOWED_AUDIO_MIMES.has(mime)) return 'audio'
  return null
}

function maxBytesForCategory(cat: 'image' | 'video' | 'audio'): number {
  if (cat === 'video') return MAX_VIDEO_BYTES
  if (cat === 'audio') return MAX_AUDIO_BYTES
  return MAX_IMAGE_BYTES
}

function purposeFolder(purpose: MediaPurpose): string {
  switch (purpose) {
    case 'invitation_cover':
      return 'invitation/cover'
    case 'invitation_couple':
      return 'invitation/couple'
    case 'invitation_gallery':
      return 'invitation/gallery'
    case 'invitation_story':
      return 'invitation/story'
    case 'invitation_qris':
      return 'invitation/qris'
    case 'invitation_asset':
      return 'invitation/assets'
    case 'invitation_video':
      return 'invitation/video'
    case 'invitation_hero_video':
      return 'invitation/hero-video'
    case 'invitation_audio':
      return 'invitation/audio'
    case 'album_photo':
      return 'album'
  }
}

/* ------------------------ AWS SigV4 (Web Crypto API) ------------------------ */

const encoder = new TextEncoder()

function toHex(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer)
  let out = ''
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, '0')
  }
  return out
}

async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(input))
  return toHex(digest)
}

async function hmacRaw(key: ArrayBuffer | Uint8Array, data: string): Promise<ArrayBuffer> {
  const keyBuf = key instanceof Uint8Array ? key : new Uint8Array(key)
  const cryptoKey = await crypto.subtle.importKey(
    'raw',
    keyBuf,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  return crypto.subtle.sign('HMAC', cryptoKey, encoder.encode(data))
}

function rfc3986Encode(str: string): string {
  return encodeURIComponent(str).replace(
    /[!'()*]/g,
    (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`,
  )
}

function formatAmzDates(now: Date): { amzDate: string; dateStamp: string } {
  const pad = (n: number) => String(n).padStart(2, '0')
  const y = now.getUTCFullYear()
  const m = pad(now.getUTCMonth() + 1)
  const d = pad(now.getUTCDate())
  const hh = pad(now.getUTCHours())
  const mm = pad(now.getUTCMinutes())
  const ss = pad(now.getUTCSeconds())
  return {
    dateStamp: `${y}${m}${d}`,
    amzDate: `${y}${m}${d}T${hh}${mm}${ss}Z`,
  }
}

async function createPresignedPutUrl(params: {
  endpoint: string
  bucket: string
  accessKeyId: string
  secretAccessKey: string
  region: string
  objectKey: string
  contentType: string
  expiresSeconds?: number
}): Promise<string> {
  const expires = params.expiresSeconds ?? 300
  const endpointUrl = new URL(params.endpoint)
  const basePath = endpointUrl.pathname.replace(/\/+$/, '')
  const encodedKey = params.objectKey
    .split('/')
    .filter(Boolean)
    .map((seg) => rfc3986Encode(seg))
    .join('/')
  const canonicalUri = `${basePath}/${rfc3986Encode(params.bucket)}/${encodedKey}`

  const { amzDate, dateStamp } = formatAmzDates(new Date())
  const credentialScope = `${dateStamp}/${params.region}/s3/aws4_request`
  const signedHeaders = 'content-type;host'

  const queryEntries: [string, string][] = [
    ['X-Amz-Algorithm', 'AWS4-HMAC-SHA256'],
    ['X-Amz-Credential', `${params.accessKeyId}/${credentialScope}`],
    ['X-Amz-Date', amzDate],
    ['X-Amz-Expires', String(expires)],
    ['X-Amz-SignedHeaders', signedHeaders],
  ]

  const canonicalQuery = queryEntries
    .map(([k, v]) => `${rfc3986Encode(k)}=${rfc3986Encode(v)}`)
    .sort()
    .join('&')

  const canonicalHeaders = `content-type:${params.contentType}\nhost:${endpointUrl.host}\n`
  const canonicalRequest = [
    'PUT',
    canonicalUri,
    canonicalQuery,
    canonicalHeaders,
    signedHeaders,
    'UNSIGNED-PAYLOAD',
  ].join('\n')

  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    await sha256Hex(canonicalRequest),
  ].join('\n')

  const kDate = await hmacRaw(encoder.encode(`AWS4${params.secretAccessKey}`), dateStamp)
  const kRegion = await hmacRaw(kDate, params.region)
  const kService = await hmacRaw(kRegion, 's3')
  const kSigning = await hmacRaw(kService, 'aws4_request')
  const signature = toHex(await hmacRaw(kSigning, stringToSign))

  return `${endpointUrl.origin}${canonicalUri}?${canonicalQuery}&X-Amz-Signature=${signature}`
}

/* ------------------------------- Main Handler ------------------------------- */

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

  const purpose = body.purpose
  if (!purpose || !VALID_PURPOSES.has(purpose)) {
    return json({ ok: false, code: 'invalid_purpose', message: 'Tujuan unggah media tidak dikenali.' }, 400)
  }

  const mimeType = (body.mime_type ?? '').trim().toLowerCase()
  const category = mediaCategoryOf(mimeType)
  if (!category) {
    return json(
      {
        ok: false,
        code: 'unsupported_mime',
        message: 'Format berkas tidak didukung. Gunakan WebP, JPG, PNG, MP4, WebM, atau MP3.',
      },
      400,
    )
  }

  // Cocokkan tujuan dengan tipe media
  if (purpose === 'invitation_video' && category !== 'video') {
    return json(
      { ok: false, code: 'mime_mismatch', message: 'Unggahan video harus berformat MP4 atau WebM.' },
      400,
    )
  }
  if (purpose === 'invitation_hero_video' && category !== 'video') {
    return json(
      { ok: false, code: 'mime_mismatch', message: 'Video latar sampul harus berformat MP4 atau WebM.' },
      400,
    )
  }
  if (purpose === 'invitation_audio' && category !== 'audio') {
    return json(
      { ok: false, code: 'mime_mismatch', message: 'Unggahan musik latar harus berformat MP3.' },
      400,
    )
  }
  if (
    purpose !== 'invitation_video' &&
    purpose !== 'invitation_hero_video' &&
    purpose !== 'invitation_audio' &&
    purpose !== 'invitation_asset' &&
    category !== 'image'
  ) {
    return json(
      { ok: false, code: 'mime_mismatch', message: 'Berkas harus berupa gambar (WebP, JPG, atau PNG).' },
      400,
    )
  }
  if (purpose === 'invitation_asset' && category === 'audio') {
    return json(
      { ok: false, code: 'mime_mismatch', message: 'Aset visual template harus berupa gambar atau video WebM/MP4.' },
      400,
    )
  }

  const sizeBytes = Number(body.size_bytes ?? 0)
  const maxBytes =
    purpose === 'invitation_hero_video'
      ? Math.min(MAX_VIDEO_BYTES, MAX_HERO_VIDEO_BYTES)
      : maxBytesForCategory(category)
  if (!Number.isFinite(sizeBytes) || sizeBytes <= 0 || sizeBytes > maxBytes) {
    const limitMb = Math.round(maxBytes / (1024 * 1024))
    return json(
      {
        ok: false,
        code: 'file_too_large',
        message: `Ukuran berkas melebihi batas maksimal ${limitMb} MB.`,
      },
      400,
    )
  }

  const admin = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } })

  // 1. Autentikasi pemanggil (Admin / Superadmin / Couple / Tamu Album)
  let eventId = (body.event_id ?? '').trim()
  let callerIsSuperadmin = false
  let callerSupportSessionId = ''
  const authHeader = req.headers.get('Authorization')?.replace(/^Bearer\s+/i, '').trim() ?? ''
  const isGuestAlbumCall =
    purpose === 'album_photo' &&
    Boolean((body.album_slug ?? '').trim()) &&
    Boolean((body.device_token ?? '').trim()) &&
    (!authHeader || (Boolean(anonKey) && authHeader === anonKey))

  if (isGuestAlbumCall) {
    const albumSlug = (body.album_slug ?? '').trim().toLowerCase()
    const deviceToken = (body.device_token ?? '').trim()
    if (!albumSlug || !deviceToken) {
      return json({ ok: false, code: 'unauthorized', message: 'Sesi tamu album tidak valid.' }, 401)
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
        if (callerEventId !== eventId || purpose === 'album_photo') {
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

  const isAlbumUpload = purpose === 'album_photo'
  const isInvitationUpload = !isAlbumUpload

  // Tegakkan entitlements modul di server:
  // - Album upload ditolak (`403 module_disabled`) bila `entitlements.album === false`.
  // - Seluruh media/audio/video undangan ditolak (`403 module_disabled`) bila `entitlements.invitation === false`.
  // - Audio kustom & video SELALU diizinkan saat `entitlements.invitation === true`.
  if (isAlbumUpload) {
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
    const flags = (eventRow.module_flags ?? {}) as Record<string, unknown>
    if (eventRow.status !== 'aktif' || flags.album !== true) {
      return json(
        { ok: false, code: 'album_inactive', message: 'Album Acara sedang tidak aktif.' },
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

  // 3. Tegakkan kuota efektif di server
  if (isInvitationUpload && entitlements.max_assets !== null) {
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

  if (isAlbumUpload) {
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

  // 4. Susun object key deterministik & aman:
  //    - Cloudflare R2 / S3: selalu berada di bawah prefiks per-acara `events/{event_id}/...`
  //      agar pemindaian & penghapusan retensi (`purge-event-media`) bisa memakai prefix listing.
  //    - Fallback Supabase Storage (`invitation-media` / `album-photos`): memakai `{event_id}/...`
  //      agar selaras dengan kebijakan RLS bucket `split_part(name, '/', 1) = event_id`.
  const fileId = crypto.randomUUID()
  const ext = extFromMime(mimeType)
  const folder = purposeFolder(purpose)
  const supabaseObjectPath = `${eventId}/${folder}/${fileId}.${ext}`
  const r2ObjectKey = `events/${eventId}/${folder}/${fileId}.${ext}`

  // 5. Cek konfigurasi S3 / Cloudflare R2
  const s3Endpoint = (Deno.env.get('MEDIA_S3_ENDPOINT') ?? '').trim()
  const s3Bucket = (Deno.env.get('MEDIA_S3_BUCKET') ?? '').trim()
  const s3AccessKey = (Deno.env.get('MEDIA_S3_ACCESS_KEY_ID') ?? '').trim()
  const s3SecretKey = (Deno.env.get('MEDIA_S3_SECRET_ACCESS_KEY') ?? '').trim()
  const publicBaseUrl = (Deno.env.get('MEDIA_PUBLIC_BASE_URL') ?? '').trim()
  const s3Region = (Deno.env.get('MEDIA_S3_REGION') ?? 'auto').trim() || 'auto'

  if (!s3Endpoint || !s3Bucket || !s3AccessKey || !s3SecretKey || !publicBaseUrl) {
    return json({
      ok: true,
      mode: 'supabase_fallback',
      bucket: purpose === 'album_photo' ? 'album-photos' : 'invitation-media',
      object_path: supabaseObjectPath,
      max_bytes: maxBytes,
    })
  }

  try {
    const uploadUrl = await createPresignedPutUrl({
      endpoint: s3Endpoint,
      bucket: s3Bucket,
      accessKeyId: s3AccessKey,
      secretAccessKey: s3SecretKey,
      region: s3Region,
      objectKey: r2ObjectKey,
      contentType: mimeType,
      expiresSeconds: 300,
    })

    const cleanBase = publicBaseUrl.replace(/\/+$/, '')
    return json({
      ok: true,
      mode: 's3_presigned',
      upload_url: uploadUrl,
      public_url: `${cleanBase}/${r2ObjectKey}`,
      object_path: r2ObjectKey,
      content_type: mimeType,
      expires_in: 300,
    })
  } catch {
    return json(
      { ok: false, code: 'sign_failed', message: 'Gagal menyiapkan tautan unggah penyimpanan media.' },
      500,
    )
  }
})
