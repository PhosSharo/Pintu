// Edge Function: purge-event-media (Superadmin-only)
// Memindai (dry_run: true) atau menghapus secara permanen (dry_run: false) seluruh
// media acara di Cloudflare R2 (`events/{event_id}/...` & legacy `{event_id}/...`)
// serta legacy Supabase Storage (`album-photos` & `invitation-media`).
//
// Keamanan:
//   1. Wajib JWT terautentikasi via Authorization: Bearer <token>.
//   2. Verifikasi ketat keanggotaan aktif pada tabel `public.superadmins`.
//   3. Hard guard HTTP 400 apabila `event.is_demo === true`.
//   4. Default `dry_run = true` agar tidak pernah menghapus tanpa niat eksplisit.

import { createClient } from 'npm:@supabase/supabase-js@2'
import { buildCoupleInternalAuthEmail } from '../_shared/phone.ts'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const R2_DELETE_BATCH_SIZE = 1000
const SUPABASE_DELETE_BATCH_SIZE = 100
const LEGACY_BUCKETS = ['album-photos', 'invitation-media'] as const
const SAMPLE_KEY_LIMIT = 15

interface PurgeRequestPayload {
  event_id?: string
  dry_run?: boolean
}

interface R2Config {
  endpoint: string
  bucket: string
  accessKeyId: string
  secretAccessKey: string
  region: string
}

interface R2ObjectEntry {
  key: string
  size: number
}

interface LegacySupabaseObjectEntry {
  bucket: (typeof LEGACY_BUCKETS)[number]
  path: string
  size: number
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
}

/* --------------------- AWS SigV4 & XML Helpers (Web Crypto) --------------------- */

const encoder = new TextEncoder()

function toHex(buffer: ArrayBuffer | Uint8Array): string {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer)
  let out = ''
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, '0')
  }
  return out
}

async function sha256Hex(input: string | Uint8Array): Promise<string> {
  const data = typeof input === 'string' ? encoder.encode(input) : input
  const digest = await crypto.subtle.digest('SHA-256', data)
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

/** Pure-JS RFC 1321 MD5 returning Base64 (required by S3/R2 `DeleteObjects` `Content-MD5`). */
const MD5_S = [
  7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
  5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
  4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
  6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21,
]
const MD5_K = Array.from({ length: 64 }, (_, i) =>
  Math.floor(Math.abs(Math.sin(i + 1)) * 0x100000000) >>> 0,
)

function md5Base64(input: Uint8Array): string {
  const origLen = input.length
  const bitLen = origLen * 8
  const paddedLen = (((origLen + 8) >> 6) + 1) << 6
  const buf = new Uint8Array(paddedLen)
  buf.set(input)
  buf[origLen] = 0x80
  const view = new DataView(buf.buffer)
  view.setUint32(paddedLen - 8, bitLen >>> 0, true)
  view.setUint32(paddedLen - 4, Math.floor(bitLen / 0x100000000) >>> 0, true)

  let a0 = 0x67452301
  let b0 = 0xefcdab89
  let c0 = 0x98badcfe
  let d0 = 0x10325476

  const M = new Uint32Array(16)
  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let j = 0; j < 16; j++) {
      M[j] = view.getUint32(offset + j * 4, true)
    }
    let A = a0
    let B = b0
    let C = c0
    let D = d0

    for (let i = 0; i < 64; i++) {
      let F: number
      let g: number
      if (i < 16) {
        F = (B & C) | (~B & D)
        g = i
      } else if (i < 32) {
        F = (D & B) | (~D & C)
        g = (5 * i + 1) % 16
      } else if (i < 48) {
        F = B ^ C ^ D
        g = (3 * i + 5) % 16
      } else {
        F = C ^ (B | ~D)
        g = (7 * i) % 16
      }
      const sum = (F + A + MD5_K[i] + M[g]) >>> 0
      const rot = MD5_S[i]
      const rotated = ((sum << rot) | (sum >>> (32 - rot))) >>> 0
      A = D
      D = C
      C = B
      B = (B + rotated) >>> 0
    }

    a0 = (a0 + A) >>> 0
    b0 = (b0 + B) >>> 0
    c0 = (c0 + C) >>> 0
    d0 = (d0 + D) >>> 0
  }

  const out = new Uint8Array(16)
  const outView = new DataView(out.buffer)
  outView.setUint32(0, a0, true)
  outView.setUint32(4, b0, true)
  outView.setUint32(8, c0, true)
  outView.setUint32(12, d0, true)

  let bin = ''
  for (let i = 0; i < out.length; i++) {
    bin += String.fromCharCode(out[i])
  }
  return btoa(bin)
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

function unescapeXml(value: string): string {
  return value
    .replace(/&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&gt;/g, '>')
    .replace(/&lt;/g, '<')
    .replace(/&amp;/g, '&')
}

async function signedS3Request(params: {
  cfg: R2Config
  method: 'GET' | 'POST'
  query: [string, string][]
  body?: Uint8Array
  extraHeaders?: Record<string, string>
}): Promise<Response> {
  const endpointUrl = new URL(params.cfg.endpoint)
  const basePath = endpointUrl.pathname.replace(/\/+$/, '')
  const canonicalUri = `${basePath}/${rfc3986Encode(params.cfg.bucket)}`

  const sortedQuery = params.query
    .map(([k, v]) => [rfc3986Encode(k), rfc3986Encode(v)] as const)
    .sort((a, b) => (a[0] === b[0] ? a[1].localeCompare(b[1]) : a[0].localeCompare(b[0])))
  const canonicalQuery = sortedQuery.map(([k, v]) => `${k}=${v}`).join('&')

  const bodyBytes = params.body ?? new Uint8Array(0)
  const payloadHash = await sha256Hex(bodyBytes)
  const { amzDate, dateStamp } = formatAmzDates(new Date())

  const headerMap = new Map<string, string>()
  headerMap.set('host', endpointUrl.host)
  headerMap.set('x-amz-content-sha256', payloadHash)
  headerMap.set('x-amz-date', amzDate)
  for (const [k, v] of Object.entries(params.extraHeaders ?? {})) {
    headerMap.set(k.toLowerCase(), v.trim())
  }

  const sortedHeaderKeys = Array.from(headerMap.keys()).sort()
  const canonicalHeaders = sortedHeaderKeys
    .map((k) => `${k}:${headerMap.get(k)}\n`)
    .join('')
  const signedHeaders = sortedHeaderKeys.join(';')

  const canonicalRequest = [
    params.method,
    canonicalUri,
    canonicalQuery,
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join('\n')

  const credentialScope = `${dateStamp}/${params.cfg.region}/s3/aws4_request`
  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    await sha256Hex(canonicalRequest),
  ].join('\n')

  const kDate = await hmacRaw(encoder.encode(`AWS4${params.cfg.secretAccessKey}`), dateStamp)
  const kRegion = await hmacRaw(kDate, params.cfg.region)
  const kService = await hmacRaw(kRegion, 's3')
  const kSigning = await hmacRaw(kService, 'aws4_request')
  const signature = toHex(await hmacRaw(kSigning, stringToSign))

  const authorization =
    `AWS4-HMAC-SHA256 Credential=${params.cfg.accessKeyId}/${credentialScope}, ` +
    `SignedHeaders=${signedHeaders}, Signature=${signature}`

  const fetchHeaders: Record<string, string> = {
    Authorization: authorization,
    'x-amz-date': amzDate,
    'x-amz-content-sha256': payloadHash,
    ...(params.extraHeaders ?? {}),
  }

  const url = `${endpointUrl.origin}${canonicalUri}${canonicalQuery ? `?${canonicalQuery}` : ''}`
  return fetch(url, {
    method: params.method,
    headers: fetchHeaders,
    body: params.method === 'POST' ? bodyBytes : undefined,
  })
}

function parseListObjectsXml(xml: string): {
  entries: R2ObjectEntry[]
  isTruncated: boolean
  nextContinuationToken: string | null
} {
  const entries: R2ObjectEntry[] = []
  const contentRe = /<Contents>([\s\S]*?)<\/Contents>/g
  let match: RegExpExecArray | null
  while ((match = contentRe.exec(xml)) !== null) {
    const block = match[1]
    const keyMatch = /<Key>([\s\S]*?)<\/Key>/.exec(block)
    if (!keyMatch) continue
    const sizeMatch = /<Size>(\d+)<\/Size>/.exec(block)
    const key = unescapeXml(keyMatch[1])
    const size = sizeMatch ? Number(sizeMatch[1]) || 0 : 0
    if (key) {
      entries.push({ key, size })
    }
  }

  const truncMatch = /<IsTruncated>(true|false)<\/IsTruncated>/i.exec(xml)
  const isTruncated = truncMatch ? truncMatch[1].toLowerCase() === 'true' : false
  const nextMatch = /<NextContinuationToken>([\s\S]*?)<\/NextContinuationToken>/.exec(xml)
  const nextContinuationToken = nextMatch ? unescapeXml(nextMatch[1]) : null

  return { entries, isTruncated, nextContinuationToken }
}

async function listR2Prefix(cfg: R2Config, prefix: string): Promise<R2ObjectEntry[]> {
  const collected: R2ObjectEntry[] = []
  let continuationToken: string | null = null
  const maxPages = 500

  for (let page = 0; page < maxPages; page++) {
    const query: [string, string][] = [
      ['list-type', '2'],
      ['max-keys', '1000'],
      ['prefix', prefix],
    ]
    if (continuationToken) {
      query.push(['continuation-token', continuationToken])
    }

    const res = await signedS3Request({ cfg, method: 'GET', query })
    const text = await res.text()
    if (!res.ok) {
      throw new Error(`R2 ListObjectsV2 gagal (${res.status}): ${text.slice(0, 200)}`)
    }

    const parsed = parseListObjectsXml(text)
    collected.push(...parsed.entries)
    if (!parsed.isTruncated || !parsed.nextContinuationToken) {
      break
    }
    continuationToken = parsed.nextContinuationToken
  }

  return collected
}

async function deleteR2ObjectsBatch(
  cfg: R2Config,
  keys: string[],
): Promise<{ failedKeys: string[] }> {
  const failedKeys: string[] = []

  for (let i = 0; i < keys.length; i += R2_DELETE_BATCH_SIZE) {
    const batch = keys.slice(i, i + R2_DELETE_BATCH_SIZE)
    const xmlBody =
      `<?xml version="1.0" encoding="UTF-8"?>` +
      `<Delete><Quiet>true</Quiet>` +
      batch.map((k) => `<Object><Key>${escapeXml(k)}</Key></Object>`).join('') +
      `</Delete>`

    const bodyBytes = encoder.encode(xmlBody)
    const contentMd5 = md5Base64(bodyBytes)

    const res = await signedS3Request({
      cfg,
      method: 'POST',
      query: [['delete', '']],
      body: bodyBytes,
      extraHeaders: {
        'Content-Type': 'application/xml',
        'Content-MD5': contentMd5,
      },
    })

    const text = await res.text()
    if (!res.ok) {
      throw new Error(`R2 DeleteObjects gagal (${res.status}): ${text.slice(0, 200)}`)
    }

    const errRe = /<Error>[\s\S]*?<Key>([\s\S]*?)<\/Key>[\s\S]*?<\/Error>/g
    let match: RegExpExecArray | null
    while ((match = errRe.exec(text)) !== null) {
      const failedKey = unescapeXml(match[1])
      if (failedKey) failedKeys.push(failedKey)
    }
  }

  return { failedKeys }
}

/* ------------------ Legacy Supabase Storage Discovery & Cleanup ------------------ */

function extractBucketPathFromUrl(
  urlOrPath: string,
  bucket: (typeof LEGACY_BUCKETS)[number],
): string | null {
  const clean = urlOrPath.trim()
  if (!clean) return null
  if (!/^https?:\/\//i.test(clean)) {
    return clean.startsWith('/') || clean.includes('..') ? null : clean
  }
  const marker = `/object/public/${bucket}/`
  const idx = clean.indexOf(marker)
  if (idx === -1) return null
  const tail = clean.slice(idx + marker.length).split(/[?#]/)[0]
  try {
    const decoded = decodeURIComponent(tail)
    return decoded && !decoded.startsWith('/') && !decoded.includes('..') ? decoded : null
  } catch {
    return tail && !tail.startsWith('/') && !tail.includes('..') ? tail : null
  }
}

async function listSupabaseFolderRecursive(
  admin: ReturnType<typeof createClient>,
  bucket: (typeof LEGACY_BUCKETS)[number],
  folderPrefix: string,
  depth = 0,
): Promise<{ path: string; size: number }[]> {
  if (depth > 8) return []
  const found: { path: string; size: number }[] = []
  const limit = 1000
  let offset = 0

  while (true) {
    const { data, error } = await admin.storage
      .from(bucket)
      .list(folderPrefix, { limit, offset })

    if (error || !data || data.length === 0) break

    for (const item of data) {
      if (!item.name || item.name === '.emptyFolderPlaceholder') continue
      const fullPath = folderPrefix ? `${folderPrefix}/${item.name}` : item.name
      // Virtual folders in Supabase Storage have `id === null`
      if (item.id === null) {
        const nested = await listSupabaseFolderRecursive(admin, bucket, fullPath, depth + 1)
        found.push(...nested)
      } else {
        const meta = (item.metadata ?? {}) as Record<string, unknown>
        const size = typeof meta.size === 'number' && Number.isFinite(meta.size) ? meta.size : 0
        found.push({ path: fullPath, size })
      }
    }

    if (data.length < limit) break
    offset += limit
  }

  return found
}

async function collectLegacySupabaseObjects(
  admin: ReturnType<typeof createClient>,
  eventId: string,
  welcomeBackdropUrls: string[],
): Promise<LegacySupabaseObjectEntry[]> {
  const byKey = new Map<string, LegacySupabaseObjectEntry>()
  const addEntry = (bucket: (typeof LEGACY_BUCKETS)[number], path: string, size = 0) => {
    const clean = path.replace(/^\/+/, '').trim()
    if (!clean || clean.includes('..')) return
    const mapKey = `${bucket}:${clean}`
    const existing = byKey.get(mapKey)
    if (!existing || (existing.size === 0 && size > 0)) {
      byKey.set(mapKey, { bucket, path: clean, size })
    }
  }

  // 1. Telusuri folder event di kedua bucket legacy Supabase Storage
  for (const bucket of LEGACY_BUCKETS) {
    for (const prefix of [eventId, `events/${eventId}`]) {
      const listed = await listSupabaseFolderRecursive(admin, bucket, prefix)
      for (const entry of listed) {
        addEntry(bucket, entry.path, entry.size)
      }
    }
  }

  // 2. Pastikan referensi path dari DB (`album_photos`, `album_configs`, `welcome_backdrop_urls`) tercakup
  const [{ data: photoRows }, { data: albumCfg }] = await Promise.all([
    admin
      .from('album_photos')
      .select('storage_path, thumb_path, size_bytes')
      .eq('event_id', eventId),
    admin.from('album_configs').select('cover_path').eq('event_id', eventId).maybeSingle(),
  ])

  for (const row of photoRows ?? []) {
    if (typeof row.storage_path === 'string' && row.storage_path.startsWith(`${eventId}/`)) {
      addEntry('album-photos', row.storage_path, Number(row.size_bytes ?? 0) || 0)
    }
    if (typeof row.thumb_path === 'string' && row.thumb_path.startsWith(`${eventId}/`)) {
      addEntry('album-photos', row.thumb_path, 0)
    }
  }

  if (
    albumCfg &&
    typeof albumCfg.cover_path === 'string' &&
    albumCfg.cover_path.startsWith(`${eventId}/`)
  ) {
    addEntry('album-photos', albumCfg.cover_path, 0)
  }

  for (const rawUrl of welcomeBackdropUrls) {
    for (const bucket of LEGACY_BUCKETS) {
      const extracted = extractBucketPathFromUrl(rawUrl, bucket)
      if (extracted && (extracted.startsWith(`${eventId}/`) || extracted.startsWith(`events/${eventId}/`))) {
        addEntry(bucket, extracted, 0)
      }
    }
  }

  return Array.from(byKey.values())
}

async function deleteLegacySupabaseObjects(
  admin: ReturnType<typeof createClient>,
  entries: LegacySupabaseObjectEntry[],
): Promise<{ deletedCount: number; failedKeys: string[] }> {
  let deletedCount = 0
  const failedKeys: string[] = []

  for (const bucket of LEGACY_BUCKETS) {
    const paths = entries.filter((e) => e.bucket === bucket).map((e) => e.path)
    for (let i = 0; i < paths.length; i += SUPABASE_DELETE_BATCH_SIZE) {
      const batch = paths.slice(i, i + SUPABASE_DELETE_BATCH_SIZE)
      const { error } = await admin.storage.from(bucket).remove(batch)
      if (error) {
        for (const p of batch) failedKeys.push(`supabase:${bucket}/${p}`)
      } else {
        deletedCount += batch.length
      }
    }
  }

  return { deletedCount, failedKeys }
}

/* --------------------- Sanitize Purged Media in invitation_config --------------------- */

function isRecord(v: unknown): v is Record<string, unknown> {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v)
}

/**
 * Menghapus referensi URL media yang diunggah dari `events.invitation_config`
 * sambil mempertahankan teks, jadwal, nama mempelai, rekening, dan pengaturan lain,
 * sehingga UI tidak pernah merender ikon gambar rusak setelah penghapusan media.
 */
function stripPurgedInvitationMedia(rawConfig: unknown): Record<string, unknown> {
  if (!isRecord(rawConfig)) {
    return { mediaPurged: true }
  }
  const next: Record<string, unknown> = { ...rawConfig, mediaPurged: true }

  if (typeof next.desktopBackdropUrl === 'string') next.desktopBackdropUrl = ''
  if (typeof next.waShareThumbnailUrl === 'string') next.waShareThumbnailUrl = ''
  if ('waShareThumbnailBytes' in next) delete next.waShareThumbnailBytes

  if (isRecord(next.cover)) {
    next.cover = {
      ...next.cover,
      heroPhotoUrl: '',
      heroVideoUrl: '',
      heroMediaType: 'photo',
    }
  }

  if (isRecord(next.couple)) {
    const coupleNext: Record<string, unknown> = { ...next.couple }
    if (isRecord(coupleNext.bride)) {
      coupleNext.bride = { ...coupleNext.bride, photoUrl: '' }
    }
    if (isRecord(coupleNext.groom)) {
      coupleNext.groom = { ...coupleNext.groom, photoUrl: '' }
    }
    next.couple = coupleNext
  }

  if (isRecord(next.video)) {
    next.video = {
      ...next.video,
      uploadedUrl: '',
      posterUrl: '',
      sourceType: 'embed',
    }
  }

  if (isRecord(next.story) && Array.isArray(next.story.items)) {
    next.story = {
      ...next.story,
      items: next.story.items.map((item) =>
        isRecord(item) ? { ...item, photoUrl: '' } : item,
      ),
    }
  }

  if (isRecord(next.gallery)) {
    next.gallery = {
      ...next.gallery,
      photos: [],
    }
  }

  if (isRecord(next.gift)) {
    next.gift = {
      ...next.gift,
      qrisImageUrl: '',
    }
  }

  if (isRecord(next.music)) {
    next.music = {
      ...next.music,
      enabled: false,
      audioUrl: '',
    }
  }

  if (isRecord(next.customAssets)) {
    next.customAssets = {
      bgTextureUrl: '',
      topArchUrl: '',
      sideLeftUrl: '',
      sideRightUrl: '',
      bottomOrnamentUrl: '',
      motionOverlayUrl: '',
    }
  }

  return next
}

/* -------------------- Ephemeral Auth Users Cleanup (Couple & Crew) -------------------- */

const EPHEMERAL_ROLES = new Set(['couple', 'registration', 'usher'])

async function collectEventEphemeralAuthUserIds(
  admin: ReturnType<typeof createClient>,
  eventId: string,
  eventCoupleUserId: string | null,
): Promise<string[]> {
  const userIds = new Set<string>()
  const staffIds = new Set<string>()

  if (eventCoupleUserId && UUID_RE.test(eventCoupleUserId)) {
    userIds.add(eventCoupleUserId)
  }

  const [{ data: coupleRows }, { data: staffRows }] = await Promise.all([
    admin.from('event_couple_accounts').select('auth_user_id').eq('event_id', eventId),
    admin.from('staff_members').select('id, auth_user_id').eq('event_id', eventId),
  ])

  for (const row of coupleRows ?? []) {
    if (typeof row.auth_user_id === 'string' && UUID_RE.test(row.auth_user_id)) {
      userIds.add(row.auth_user_id)
    }
  }

  for (const row of staffRows ?? []) {
    if (typeof row.id === 'string') staffIds.add(row.id.toLowerCase())
    if (typeof row.auth_user_id === 'string' && UUID_RE.test(row.auth_user_id)) {
      userIds.add(row.auth_user_id)
    }
  }

  // Pindai juga akun ephemeral yatim (`couple.<event_id>@...` & `staf.<staff_id>@pintu.local`)
  // sambil secara ketat menjaga agar akun `customer_admin` / `superadmin` tidak pernah tersentuh.
  const canonicalCoupleEmail = buildCoupleInternalAuthEmail(eventId)
  const legacyCouplePrefix = `couple.${eventId.replace(/-/g, '').slice(0, 10).toLowerCase()}.`

  for (let page = 1; page <= 50; page++) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 200 })
    if (error || !data) break
    for (const u of data.users) {
      const email = (u.email ?? '').trim().toLowerCase()
      const meta = (u.app_metadata ?? {}) as Record<string, unknown>
      const role = typeof meta.role === 'string' ? meta.role : ''
      const metaEventId = typeof meta.event_id === 'string' ? meta.event_id : ''

      // Jangan pernah sentuh akun WO Admin atau Superadmin
      if (role === 'customer_admin' || role === 'superadmin') continue

      const matchesCoupleEmail =
        email === canonicalCoupleEmail ||
        (email.startsWith(legacyCouplePrefix) && email.endsWith('@pintu.local'))
      const matchesStaffEmail =
        email.startsWith('staf.') &&
        email.endsWith('@pintu.local') &&
        staffIds.has(email.slice(5, -'@pintu.local'.length))
      const matchesEventRole = EPHEMERAL_ROLES.has(role) && metaEventId === eventId

      if (matchesCoupleEmail || matchesStaffEmail || matchesEventRole) {
        userIds.add(u.id)
      }
    }
    if (data.users.length < 200) break
  }

  return Array.from(userIds)
}

async function deleteEphemeralAuthUsers(
  admin: ReturnType<typeof createClient>,
  userIds: string[],
): Promise<{ deletedCount: number; failedIds: string[] }> {
  let deletedCount = 0
  const failedIds: string[] = []

  for (const uid of userIds) {
    const { error } = await admin.auth.admin.deleteUser(uid)
    if (!error) {
      deletedCount += 1
    } else if (/not found/i.test(error.message ?? '')) {
      // Sudah terhapus sebelumnya — aman diabaikan agar idempoten
      continue
    } else {
      failedIds.push(`auth:${uid}`)
    }
  }

  return { deletedCount, failedIds }
}

function getR2Config(): R2Config | null {
  const endpoint = (Deno.env.get('MEDIA_S3_ENDPOINT') ?? '').trim()
  const bucket = (Deno.env.get('MEDIA_S3_BUCKET') ?? '').trim()
  const accessKeyId = (Deno.env.get('MEDIA_S3_ACCESS_KEY_ID') ?? '').trim()
  const secretAccessKey = (Deno.env.get('MEDIA_S3_SECRET_ACCESS_KEY') ?? '').trim()
  const region = (Deno.env.get('MEDIA_S3_REGION') ?? 'auto').trim() || 'auto'

  if (!endpoint || !bucket || !accessKeyId || !secretAccessKey) {
    return null
  }
  return { endpoint, bucket, accessKeyId, secretAccessKey, region }
}

/* -------------------------------- Main Handler -------------------------------- */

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

  // 1. Wajib JWT terautentikasi + verifikasi ketat peran Superadmin di server
  const token = req.headers.get('Authorization')?.replace(/^Bearer\s+/i, '').trim() ?? ''
  if (!token) {
    return json({ ok: false, code: 'unauthorized', message: 'Sesi Superadmin diperlukan.' }, 401)
  }

  const admin = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } })
  const { data: userData, error: userErr } = await admin.auth.getUser(token)
  if (userErr || !userData.user) {
    return json({ ok: false, code: 'unauthorized', message: 'Sesi tidak valid. Silakan masuk kembali.' }, 401)
  }

  const { data: superRow, error: superErr } = await admin
    .from('superadmins')
    .select('auth_user_id, email, active')
    .eq('auth_user_id', userData.user.id)
    .eq('active', true)
    .maybeSingle()

  if (superErr || !superRow) {
    return json(
      { ok: false, code: 'forbidden', message: 'Akses ditolak. Hanya Superadmin aktif yang diizinkan.' },
      403,
    )
  }

  // 2. Validasi payload input (default `dry_run: true`)
  let body: PurgeRequestPayload
  try {
    body = (await req.json()) as PurgeRequestPayload
  } catch {
    return json({ ok: false, code: 'invalid_payload', message: 'Format permintaan tidak valid.' }, 400)
  }

  const eventId = (body.event_id ?? '').trim()
  const dryRun = body.dry_run !== false

  if (!UUID_RE.test(eventId)) {
    return json({ ok: false, code: 'invalid_event_id', message: 'ID acara tidak valid.' }, 400)
  }

  // 3. Muat data acara & tegakkan hard guard `is_demo === true`
  const { data: eventRow, error: eventErr } = await admin
    .from('events')
    .select(
      'id, tenant_id, name, slug, status, is_demo, expires_at, media_purged_at, welcome_backdrop_urls, invitation_config, couple_user_id',
    )
    .eq('id', eventId)
    .maybeSingle()

  if (eventErr || !eventRow) {
    return json({ ok: false, code: 'event_not_found', message: 'Acara tidak ditemukan.' }, 404)
  }

  if (eventRow.is_demo === true) {
    return json(
      {
        ok: false,
        code: 'demo_event_protected',
        message: 'Acara demo dilindungi secara permanen dan tidak dapat dihapus medianya.',
      },
      400,
    )
  }

  // 4. Pindai seluruh objek di Cloudflare R2 (`events/{event_id}/` + legacy `{event_id}/`)
  const r2Cfg = getR2Config()
  const r2ByKey = new Map<string, number>()

  if (r2Cfg) {
    try {
      const [canonicalList, legacyList] = await Promise.all([
        listR2Prefix(r2Cfg, `events/${eventId}/`),
        listR2Prefix(r2Cfg, `${eventId}/`),
      ])
      for (const entry of [...canonicalList, ...legacyList]) {
        r2ByKey.set(entry.key, entry.size)
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Gagal membaca daftar objek Cloudflare R2.'
      return json({ ok: false, code: 'r2_list_failed', message }, 502)
    }
  }

  const r2Keys = Array.from(r2ByKey.keys())
  let r2TotalBytes = 0
  for (const size of r2ByKey.values()) r2TotalBytes += size

  // 5. Pindai seluruh objek legacy Supabase Storage (`album-photos` & `invitation-media`)
  const welcomeBackdropUrls = Array.isArray(eventRow.welcome_backdrop_urls)
    ? eventRow.welcome_backdrop_urls.filter((u): u is string => typeof u === 'string')
    : []

  const legacyEntries = await collectLegacySupabaseObjects(admin, eventId, welcomeBackdropUrls)
  let legacyTotalBytes = 0
  for (const entry of legacyEntries) legacyTotalBytes += entry.size

  const totalObjectCount = r2Keys.length + legacyEntries.length
  const totalBytes = r2TotalBytes + legacyTotalBytes

  const sampleKeys: string[] = []
  for (const key of r2Keys) {
    if (sampleKeys.length >= SAMPLE_KEY_LIMIT) break
    sampleKeys.push(key)
  }
  for (const entry of legacyEntries) {
    if (sampleKeys.length >= SAMPLE_KEY_LIMIT) break
    sampleKeys.push(`supabase:${entry.bucket}/${entry.path}`)
  }

  // 5b. Kumpulkan user Auth ephemeral (`couple.<event_id>@...` & `staf.*`) milik acara ini
  const ephemeralAuthUserIds = await collectEventEphemeralAuthUserIds(
    admin,
    eventId,
    typeof eventRow.couple_user_id === 'string' ? eventRow.couple_user_id : null,
  )

  // 6. Mode Dry Run: kembalikan ringkasan tanpa menghapus apa pun
  if (dryRun) {
    return json({
      ok: true,
      dry_run: true,
      event_id: eventId,
      event_name: eventRow.name,
      object_count: totalObjectCount,
      total_bytes: totalBytes,
      sample_keys: sampleKeys,
      legacy_supabase_count: legacyEntries.length,
      legacy_supabase_bytes: legacyTotalBytes,
      r2_object_count: r2Keys.length,
      r2_total_bytes: r2TotalBytes,
      r2_configured: Boolean(r2Cfg),
      ephemeral_auth_users_count: ephemeralAuthUserIds.length,
    })
  }

  // 7. Mode Eksekusi (`dry_run: false`): hapus R2 batch (maks 1.000/batch) + legacy Supabase Storage
  const failedKeys: string[] = []
  let deletedR2Count = 0

  if (r2Cfg && r2Keys.length > 0) {
    try {
      const { failedKeys: r2Failed } = await deleteR2ObjectsBatch(r2Cfg, r2Keys)
      failedKeys.push(...r2Failed)
      deletedR2Count = Math.max(0, r2Keys.length - r2Failed.length)
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Gagal menghapus objek dari Cloudflare R2.'
      return json({ ok: false, code: 'r2_delete_failed', message }, 502)
    }
  }

  let deletedSupabaseCount = 0
  if (legacyEntries.length > 0) {
    const supaRes = await deleteLegacySupabaseObjects(admin, legacyEntries)
    deletedSupabaseCount = supaRes.deletedCount
    failedKeys.push(...supaRes.failedKeys)
  }

  // Jika seluruh berkas gagal dihapus, jangan tandai `media_purged_at` agar Superadmin bisa mengulang.
  if (totalObjectCount > 0 && deletedR2Count + deletedSupabaseCount === 0) {
    return json(
      {
        ok: false,
        code: 'purge_failed',
        message: 'Gagal menghapus seluruh berkas media dari penyimpanan. Silakan coba lagi.',
        failed_keys: failedKeys,
      },
      502,
    )
  }

  // 8. Bersihkan user Auth ephemeral (`couple.<event_id>@...` & `staf.*`), referensi media DB, & arsipkan acara
  let deletedAuthUsersCount = 0
  if (ephemeralAuthUserIds.length > 0) {
    const authRes = await deleteEphemeralAuthUsers(admin, ephemeralAuthUserIds)
    deletedAuthUsersCount = authRes.deletedCount
    failedKeys.push(...authRes.failedIds)
  }

  await admin.from('staff_members').update({ auth_user_id: null }).eq('event_id', eventId)
  await admin.from('event_couple_accounts').delete().eq('event_id', eventId)

  const purgedAt = new Date().toISOString()

  const { count: deletedAlbumRows } = await admin
    .from('album_photos')
    .delete({ count: 'exact' })
    .eq('event_id', eventId)

  await admin
    .from('album_configs')
    .update({ cover_path: null, updated_at: purgedAt })
    .eq('event_id', eventId)

  const sanitizedConfig = stripPurgedInvitationMedia(eventRow.invitation_config)

  const { error: updateErr } = await admin
    .from('events')
    .update({
      welcome_backdrop_urls: [],
      invitation_config: sanitizedConfig,
      couple_user_id: null,
      media_purged_at: purgedAt,
      status: 'arsip',
      updated_at: purgedAt,
    })
    .eq('id', eventId)

  if (updateErr) {
    return json(
      {
        ok: false,
        code: 'event_update_failed',
        message: 'Berkas media dihapus, namun gagal menandai status arsip pada acara.',
        deleted_r2_count: deletedR2Count,
        deleted_supabase_count: deletedSupabaseCount,
        failed_keys: failedKeys,
      },
      500,
    )
  }

  // 9. Catat jejak audit Superadmin
  const actorEmail =
    (typeof superRow.email === 'string' && superRow.email.trim()) ||
    userData.user.email ||
    'superadmin'
  const deletedTotalCount = deletedR2Count + deletedSupabaseCount

  await admin.from('console_audit_logs').insert({
    actor_id: userData.user.id,
    actor_email: actorEmail,
    action: 'purge_event_media',
    target_type: 'event',
    target_id: eventId,
    tenant_id: eventRow.tenant_id,
    event_id: eventId,
    summary: `Menghapus media acara ${eventRow.name} (${deletedTotalCount} berkas, ${(totalBytes / (1024 * 1024)).toFixed(2)} MB, ${deletedAuthUsersCount} akun akses sementara) dan mengarsipkan acara`,
    detail: {
      deleted_r2_count: deletedR2Count,
      deleted_r2_bytes: r2TotalBytes,
      deleted_supabase_count: deletedSupabaseCount,
      deleted_supabase_bytes: legacyTotalBytes,
      deleted_album_photo_rows: deletedAlbumRows ?? 0,
      deleted_auth_users_count: deletedAuthUsersCount,
      failed_keys: failedKeys,
      media_purged_at: purgedAt,
    },
  })

  return json({
    ok: true,
    dry_run: false,
    event_id: eventId,
    event_name: eventRow.name,
    deleted_r2_count: deletedR2Count,
    deleted_r2_bytes: r2TotalBytes,
    deleted_supabase_count: deletedSupabaseCount,
    deleted_supabase_bytes: legacyTotalBytes,
    deleted_total_count: deletedTotalCount,
    reclaimed_bytes: totalBytes,
    deleted_album_photo_rows: deletedAlbumRows ?? 0,
    deleted_auth_users_count: deletedAuthUsersCount,
    failed_keys: failedKeys,
    media_purged_at: purgedAt,
    status: 'arsip',
  })
})
