/**
 * Lapisan API bertipe untuk Album Acara:
 * - Pemanggil RPC publik (tamu tanpa sesi login)
 * - Helper terautentikasi host/admin acara (konfigurasi & moderasi)
 *
 * Seluruh pesan galat yang menghadap pengguna ditulis dalam Bahasa Indonesia.
 */
import { albumStorage, type AlbumStorageAdapter } from '../../data/albumStorage'
import type { ModerationStatus } from '../../data/types'
import { getSupabase } from '../../lib/supabase'
import { normalizeAlbumSlug } from './helpers'
import type {
  AlbumConfig,
  AlbumErrorCode,
  AlbumFilterId,
  AlbumParticipant,
  AlbumPhoto,
  AlbumPhotoPage,
  AlbumPhotoScope,
  AlbumResult,
  AlbumRevealMode,
  ProcessedAlbumPhoto,
  PublicAlbumInfo,
  UpsertHostAlbumConfigInput,
} from './types'

type Raw = Record<string, unknown>

const str = (v: unknown, fallback = ''): string => (typeof v === 'string' ? v : fallback)
const num = (v: unknown, fallback = 0): number =>
  typeof v === 'number' && Number.isFinite(v) ? v : Number(v ?? fallback) || fallback

export const DEFAULT_MAX_PHOTOS_PER_GUEST = 5
export const MAX_PHOTOS_PER_GUEST_LIMIT = 5

const mapRevealMode = (v: unknown): AlbumRevealMode =>
  v === 'live' ? 'live' : 'scheduled'

const mapFilterId = (_v: unknown): AlbumFilterId => 'original'

const mapModerationStatus = (v: unknown): ModerationStatus =>
  v === 'pending' || v === 'rejected' ? v : 'approved'

function mapConfigRow(raw: Raw): AlbumConfig {
  return {
    eventId: str(raw.event_id),
    slug: str(raw.slug),
    coverPath: typeof raw.cover_path === 'string' && raw.cover_path.trim() ? raw.cover_path.trim() : null,
    revealMode: mapRevealMode(raw.reveal_mode),
    revealAt: typeof raw.reveal_at === 'string' && raw.reveal_at.trim() ? raw.reveal_at : null,
    maxPhotosPerGuest: Math.max(
      1,
      Math.min(
        MAX_PHOTOS_PER_GUEST_LIMIT,
        Math.round(num(raw.max_photos_per_guest, DEFAULT_MAX_PHOTOS_PER_GUEST)),
      ),
    ),
    defaultFilter: mapFilterId(raw.default_filter),
    guestCanViewAll: raw.guest_can_view_all !== false,
    createdAt: str(raw.created_at),
    updatedAt: str(raw.updated_at),
  }
}

function mapParticipantRow(raw: Raw, fallbackPhotoCount = 0): AlbumParticipant {
  return {
    id: str(raw.id),
    eventId: str(raw.event_id),
    displayName: str(raw.display_name),
    guestId: typeof raw.guest_id === 'string' && raw.guest_id.trim() ? raw.guest_id : null,
    photoCount: Math.max(0, Math.floor(num(raw.photo_count, fallbackPhotoCount))),
    createdAt: str(raw.created_at),
  }
}

function mapPhotoRow(raw: Raw): AlbumPhoto {
  const joinedParticipant =
    raw.album_participants && typeof raw.album_participants === 'object'
      ? (raw.album_participants as Raw)
      : null
  const participantName =
    str(raw.participant_name) ||
    (joinedParticipant ? str(joinedParticipant.display_name) : '') ||
    'Tamu'

  return {
    id: str(raw.id),
    eventId: str(raw.event_id),
    participantId: str(raw.participant_id),
    participantName,
    storagePath: str(raw.storage_path),
    thumbPath: str(raw.thumb_path),
    filterUsed: mapFilterId(raw.filter_used),
    width: Math.max(1, Math.round(num(raw.width, 1))),
    height: Math.max(1, Math.round(num(raw.height, 1))),
    sizeBytes: Math.max(0, Math.round(num(raw.size_bytes, 0))),
    isHidden: Boolean(raw.is_hidden),
    moderationStatus: mapModerationStatus(raw.moderation_status),
    moderatedAt:
      typeof raw.moderated_at === 'string' && raw.moderated_at.trim() ? raw.moderated_at : null,
    isMine: typeof raw.is_mine === 'boolean' ? raw.is_mine : undefined,
    createdAt: str(raw.created_at),
  }
}

function createPhotoUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  const bytes = new Uint8Array(16)
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes)
  } else {
    for (let i = 0; i < 16; i++) bytes[i] = Math.floor(Math.random() * 256)
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

const RPC_ERROR_MAP: Record<string, { code: AlbumErrorCode; message: string }> = {
  album_tidak_ditemukan: {
    code: 'ALBUM_NOT_FOUND',
    message: 'Album acara tidak ditemukan.',
  },
  album_nonaktif: {
    code: 'ALBUM_INACTIVE',
    message: 'Album acara ini belum aktif atau sedang ditutup.',
  },
  module_disabled: {
    code: 'ALBUM_INACTIVE',
    message: 'Layanan Live Wedding Album tidak aktif pada paket acara ini.',
  },
  kuota_penuh: {
    code: 'QUOTA_FULL',
    message: 'Kuota unggah foto Anda untuk acara ini sudah penuh.',
  },
  kuota_album_acara_penuh: {
    code: 'QUOTA_FULL',
    message: 'Kuota penyimpanan foto untuk Album Acara ini sudah penuh. Hubungi panitia acara.',
  },
  nama_tidak_valid: {
    code: 'INVALID_NAME',
    message: 'Nama tampilan wajib diisi (maksimal 60 karakter).',
  },
  perangkat_tidak_valid: {
    code: 'INVALID_DEVICE',
    message: 'Sesi perangkat tidak valid. Muat ulang halaman lalu coba lagi.',
  },
  peserta_tidak_ditemukan: {
    code: 'PARTICIPANT_NOT_FOUND',
    message: 'Silakan masukkan nama Anda terlebih dahulu sebelum mengunggah foto.',
  },
  foto_tidak_ditemukan: {
    code: 'PHOTO_NOT_FOUND',
    message: 'Foto tidak ditemukan atau sudah dihapus.',
  },
  foto_sudah_ada: {
    code: 'DUPLICATE_PHOTO',
    message: 'Foto ini sudah tersimpan di album.',
  },
  id_foto_tidak_valid: {
    code: 'INVALID_INPUT',
    message: 'Identitas foto tidak valid.',
  },
  path_tidak_valid: {
    code: 'INVALID_INPUT',
    message: 'Lokasi penyimpanan foto tidak valid.',
  },
  filter_tidak_valid: {
    code: 'INVALID_INPUT',
    message: 'Pilihan filter tidak dikenali.',
  },
  dimensi_tidak_valid: {
    code: 'INVALID_INPUT',
    message: 'Ukuran gambar tidak valid.',
  },
  ukuran_terlalu_besar: {
    code: 'INVALID_INPUT',
    message: 'Ukuran berkas foto melebihi batas maksimal 5 MB.',
  },
  rate_limited: {
    code: 'RATE_LIMITED',
    message:
      'Terlalu banyak permintaan unggah foto (maksimal 30 foto per jam). Tunggu beberapa menit lalu coba lagi.',
  },
}

/** Memetakan kode galat RPC, Postgres, atau jaringan ke pesan Bahasa Indonesia. */
export function mapAlbumError(
  error: { code?: string | null; message?: string | null } | string | unknown,
): { code: AlbumErrorCode; message: string } {
  if (typeof error === 'string') {
    const known = RPC_ERROR_MAP[error]
    if (known) return known
    return { code: 'UNKNOWN', message: error || 'Terjadi kesalahan. Silakan coba lagi.' }
  }

  const errObj =
    error && typeof error === 'object'
      ? (error as { code?: string | null; hint?: string | null; status?: number | null; message?: string | null })
      : null
  const rawCode = (errObj?.code ?? '').trim()
  const rawHint = (errObj?.hint ?? '').trim()
  const rawMessage = (errObj?.message ?? '').trim()
  const lowerMsg = rawMessage.toLowerCase()

  if (
    rawCode === 'PT429' ||
    rawCode === 'rate_limited' ||
    rawHint === 'rate_limited' ||
    errObj?.status === 429 ||
    lowerMsg.includes('terlalu banyak permintaan unggah') ||
    lowerMsg.includes('terlalu banyak unggahan foto')
  ) {
    return {
      code: 'RATE_LIMITED',
      message:
        rawMessage ||
        'Terlalu banyak permintaan unggah foto (maksimal 30 foto per jam). Tunggu beberapa menit lalu coba lagi.',
    }
  }

  if (rawMessage && RPC_ERROR_MAP[rawMessage]) {
    return RPC_ERROR_MAP[rawMessage]
  }
  if (rawCode === '23505' || lowerMsg.includes('duplicate key')) {
    return {
      code: 'SLUG_TAKEN',
      message: 'Alamat tautan (slug) album sudah dipakai acara lain. Gunakan nama lain.',
    }
  }
  if (
    rawCode === '42501' ||
    lowerMsg.includes('row-level security') ||
    lowerMsg.includes('permission denied')
  ) {
    return {
      code: 'FORBIDDEN',
      message: 'Anda tidak memiliki izin untuk mengelola album acara ini.',
    }
  }
  if (
    lowerMsg.includes('failed to fetch') ||
    lowerMsg.includes('networkerror') ||
    lowerMsg.includes('network request failed') ||
    lowerMsg.includes('load failed') ||
    lowerMsg.includes('timeout')
  ) {
    return {
      code: 'NETWORK_ERROR',
      message: 'Koneksi terganggu. Periksa jaringan internet Anda lalu coba lagi.',
    }
  }
  if (lowerMsg.includes('vite_supabase') || lowerMsg.includes('supabase belum dikonfigurasi')) {
    return {
      code: 'NETWORK_ERROR',
      message: 'Layanan album sedang tidak tersedia saat ini. Silakan coba kembali beberapa saat lagi.',
    }
  }
  if (rawMessage.startsWith('Gagal mengunggah') || rawMessage.startsWith('Gagal menghapus berkas')) {
    return { code: 'STORAGE_ERROR', message: rawMessage }
  }

  return {
    code: 'UNKNOWN',
    message: rawMessage || 'Terjadi kesalahan saat memproses permintaan album.',
  }
}

function fail<T>(error: unknown): AlbumResult<T> {
  const mapped = mapAlbumError(error)
  return { ok: false, code: mapped.code, message: mapped.message }
}

// =============================================================================
//  RPC PUBLIK (TAMU)
// =============================================================================

export async function fetchPublicAlbum(params: {
  slug: string
  deviceToken?: string | null
  inviteToken?: string | null
}): Promise<AlbumResult<PublicAlbumInfo>> {
  const cleanSlug = normalizeAlbumSlug(params.slug)
  if (!cleanSlug) return fail('album_tidak_ditemukan')

  try {
    const { data, error } = await getSupabase().rpc('fetch_public_album', {
      p_slug: cleanSlug,
      p_device_token: params.deviceToken?.trim() || null,
      p_invite_token: params.inviteToken?.trim() || null,
    })

    if (error) return fail(error)
    if (!data || typeof data !== 'object') return fail('album_tidak_ditemukan')

    const root = data as Raw
    if (!root.ok) return fail(str(root.error, 'album_tidak_ditemukan'))

    const rawConfig = root.config as Raw | undefined
    const rawEvent = root.event as Raw | undefined
    if (!rawConfig || !rawEvent) return fail('album_tidak_ditemukan')

    const mappedConfig = mapConfigRow(rawConfig)
    // Penjaga isolasi slug: cocokkan terhadap slug album atau slug acara (untuk rute `{slug}.neromoments.com/album`).
    const validSlugs = [
      normalizeAlbumSlug(mappedConfig.slug),
      normalizeAlbumSlug(str(rawEvent.slug)),
      normalizeAlbumSlug(str(rawEvent.portal_slug)),
    ].filter(Boolean)
    if (!validSlugs.includes(cleanSlug)) {
      return fail('album_tidak_ditemukan')
    }

    const mappedEvent = {
      id: str(rawEvent.id),
      name: str(rawEvent.name),
      date: typeof rawEvent.date === 'string' && rawEvent.date.trim() ? rawEvent.date : null,
      coupleNames:
        typeof rawEvent.couple_names === 'string' && rawEvent.couple_names.trim()
          ? rawEvent.couple_names.trim()
          : null,
    }

    const rawParticipant =
      root.participant && typeof root.participant === 'object' ? (root.participant as Raw) : null
    const mappedParticipant = rawParticipant ? mapParticipantRow(rawParticipant) : null
    // Penjaga isolasi acara: jangan pernah terima peserta yang event_id-nya berbeda dari acara slug ini.
    const verifiedParticipant =
      mappedParticipant && mappedParticipant.eventId === mappedEvent.id ? mappedParticipant : null

    return {
      ok: true,
      data: {
        config: mappedConfig,
        event: mappedEvent,
        isRevealed: Boolean(root.is_revealed),
        totalPhotos: Math.max(0, Math.floor(num(root.total_photos, 0))),
        participantCount: Math.max(0, Math.floor(num(root.participant_count, 0))),
        participant: verifiedParticipant,
        prefillGuestName:
          typeof root.prefill_guest_name === 'string' && root.prefill_guest_name.trim()
            ? root.prefill_guest_name.trim()
            : null,
      },
    }
  } catch (err) {
    return fail(err)
  }
}

export async function joinPublicAlbum(params: {
  slug: string
  displayName: string
  deviceToken: string
  inviteToken?: string | null
}): Promise<AlbumResult<{ participant: AlbumParticipant; photoCount: number }>> {
  const cleanSlug = normalizeAlbumSlug(params.slug)
  const cleanName = params.displayName.trim()
  const cleanDevice = params.deviceToken.trim()

  if (!cleanSlug) return fail('album_tidak_ditemukan')
  if (!cleanName || cleanName.length > 60) return fail('nama_tidak_valid')
  if (!cleanDevice) return fail('perangkat_tidak_valid')

  try {
    const { data, error } = await getSupabase().rpc('join_public_album', {
      p_slug: cleanSlug,
      p_display_name: cleanName,
      p_device_token: cleanDevice,
      p_invite_token: params.inviteToken?.trim() || null,
    })

    if (error) return fail(error)
    if (!data || typeof data !== 'object') return fail('album_tidak_ditemukan')

    const root = data as Raw
    if (!root.ok) return fail(str(root.error, 'UNKNOWN'))

    const photoCount = Math.max(0, Math.floor(num(root.photo_count, 0)))
    const rawParticipant = root.participant as Raw | undefined
    if (!rawParticipant) return fail('peserta_tidak_ditemukan')

    return {
      ok: true,
      data: {
        participant: mapParticipantRow(rawParticipant, photoCount),
        photoCount,
      },
    }
  } catch (err) {
    return fail(err)
  }
}

export async function uploadAndRegisterAlbumPhoto(params: {
  slug: string
  eventId: string
  deviceToken: string
  filterUsed: AlbumFilterId
  processed: ProcessedAlbumPhoto
  storage?: AlbumStorageAdapter
}): Promise<AlbumResult<{ photo: AlbumPhoto; photoCount: number }>> {
  const cleanSlug = normalizeAlbumSlug(params.slug)
  const cleanDevice = params.deviceToken.trim()
  const storage = params.storage ?? albumStorage

  if (!cleanSlug) return fail('album_tidak_ditemukan')
  if (!cleanDevice) return fail('perangkat_tidak_valid')

  const photoId = createPhotoUuid()
  let uploadedPaths: { storagePath: string; thumbPath: string } | null = null

  try {
    uploadedPaths = await storage.uploadPhotoPair({
      eventId: params.eventId,
      photoId,
      displayBlob: params.processed.displayBlob,
      thumbBlob: params.processed.thumbBlob,
      ext: params.processed.ext,
      contentType: params.processed.contentType,
      albumSlug: cleanSlug,
      deviceToken: cleanDevice,
    })

    const { data, error } = await getSupabase().rpc('register_album_photo', {
      p_slug: cleanSlug,
      p_device_token: cleanDevice,
      p_photo_id: photoId,
      p_storage_path: uploadedPaths.storagePath,
      p_thumb_path: uploadedPaths.thumbPath,
      p_filter_used: params.filterUsed,
      p_width: params.processed.width,
      p_height: params.processed.height,
      p_size_bytes: params.processed.sizeBytes,
    })

    if (error) {
      await storage
        .deletePaths([uploadedPaths.storagePath, uploadedPaths.thumbPath])
        .catch(() => undefined)
      return fail(error)
    }

    if (!data || typeof data !== 'object') {
      await storage
        .deletePaths([uploadedPaths.storagePath, uploadedPaths.thumbPath])
        .catch(() => undefined)
      return fail('UNKNOWN')
    }

    const root = data as Raw
    if (!root.ok) {
      await storage
        .deletePaths([uploadedPaths.storagePath, uploadedPaths.thumbPath])
        .catch(() => undefined)
      return fail(str(root.error, 'UNKNOWN'))
    }

    const rawPhoto = root.photo as Raw | undefined
    if (!rawPhoto) return fail('UNKNOWN')

    return {
      ok: true,
      data: {
        photo: mapPhotoRow(rawPhoto),
        photoCount: Math.max(0, Math.floor(num(root.photo_count, 1))),
      },
    }
  } catch (err) {
    if (uploadedPaths) {
      await storage
        .deletePaths([uploadedPaths.storagePath, uploadedPaths.thumbPath])
        .catch(() => undefined)
    }
    return fail(err)
  }
}

export async function fetchPublicAlbumPhotos(params: {
  slug: string
  deviceToken?: string | null
  scope?: AlbumPhotoScope
  cursor?: string | null
  limit?: number
}): Promise<AlbumResult<AlbumPhotoPage>> {
  const cleanSlug = normalizeAlbumSlug(params.slug)
  if (!cleanSlug) return fail('album_tidak_ditemukan')

  try {
    const { data, error } = await getSupabase().rpc('fetch_public_album_photos', {
      p_slug: cleanSlug,
      p_device_token: params.deviceToken?.trim() || null,
      p_scope: params.scope ?? 'all',
      p_cursor: params.cursor ?? null,
      p_limit: params.limit ?? 24,
    })

    if (error) return fail(error)
    if (!data || typeof data !== 'object') return fail('album_tidak_ditemukan')

    const root = data as Raw
    if (!root.ok) return fail(str(root.error, 'album_tidak_ditemukan'))

    const rawItems = Array.isArray(root.items) ? (root.items as Raw[]) : []
    return {
      ok: true,
      data: {
        items: rawItems.map(mapPhotoRow),
        nextCursor:
          typeof root.next_cursor === 'string' && root.next_cursor.trim()
            ? root.next_cursor
            : null,
        hasMore: Boolean(root.has_more),
        isRevealed: Boolean(root.is_revealed),
      },
    }
  } catch (err) {
    return fail(err)
  }
}

export async function deleteOwnAlbumPhoto(params: {
  slug: string
  deviceToken: string
  photoId: string
  storage?: AlbumStorageAdapter
}): Promise<AlbumResult<{ photoId: string; photoCount: number }>> {
  const cleanSlug = normalizeAlbumSlug(params.slug)
  const cleanDevice = params.deviceToken.trim()
  const storage = params.storage ?? albumStorage

  if (!cleanSlug) return fail('album_tidak_ditemukan')
  if (!cleanDevice) return fail('perangkat_tidak_valid')

  try {
    const { data, error } = await getSupabase().rpc('delete_own_album_photo', {
      p_slug: cleanSlug,
      p_device_token: cleanDevice,
      p_photo_id: params.photoId,
    })

    if (error) return fail(error)
    if (!data || typeof data !== 'object') return fail('foto_tidak_ditemukan')

    const root = data as Raw
    if (!root.ok) return fail(str(root.error, 'foto_tidak_ditemukan'))

    const pathsToDelete = [str(root.storage_path), str(root.thumb_path)].filter(Boolean)
    if (pathsToDelete.length > 0) {
      await storage.deletePaths(pathsToDelete).catch(() => undefined)
    }

    return {
      ok: true,
      data: {
        photoId: str(root.photo_id, params.photoId),
        photoCount: Math.max(0, Math.floor(num(root.photo_count, 0))),
      },
    }
  } catch (err) {
    return fail(err)
  }
}

// =============================================================================
//  HELPER HOST / ADMIN ACARA (TERAUTENTIKASI)
// =============================================================================

export async function getHostAlbumConfig(eventId: string): Promise<AlbumResult<AlbumConfig | null>> {
  try {
    const { data, error } = await getSupabase()
      .from('album_configs')
      .select('*')
      .eq('event_id', eventId)
      .maybeSingle()

    if (error) return fail(error)
    return { ok: true, data: data ? mapConfigRow(data as Raw) : null }
  } catch (err) {
    return fail(err)
  }
}

export async function upsertHostAlbumConfig(
  input: UpsertHostAlbumConfigInput,
): Promise<AlbumResult<AlbumConfig>> {
  const slug = normalizeAlbumSlug(input.slug)
  if (!slug) {
    return {
      ok: false,
      code: 'INVALID_INPUT',
      message: 'Alamat tautan (slug) album wajib diisi menggunakan huruf atau angka.',
    }
  }

  const maxPhotos =
    input.maxPhotosPerGuest === undefined
      ? DEFAULT_MAX_PHOTOS_PER_GUEST
      : Math.max(1, Math.min(MAX_PHOTOS_PER_GUEST_LIMIT, Math.round(input.maxPhotosPerGuest)))

  const payload: Record<string, unknown> = {
    event_id: input.eventId,
    slug,
    reveal_mode: input.revealMode ?? 'scheduled',
    reveal_at: input.revealAt ?? null,
    max_photos_per_guest: maxPhotos,
    default_filter: 'original',
    guest_can_view_all: input.guestCanViewAll ?? true,
  }
  if (input.coverPath !== undefined) {
    payload.cover_path = input.coverPath
  }

  try {
    const { data, error } = await getSupabase()
      .from('album_configs')
      .upsert(payload, { onConflict: 'event_id' })
      .select('*')
      .single()

    if (error) return fail(error)
    return { ok: true, data: mapConfigRow(data as Raw) }
  } catch (err) {
    return fail(err)
  }
}

export interface HostAlbumPhotoCounts {
  total: number
  visible: number
  hidden: number
}

export async function getHostAlbumPhotoCounts(
  eventId: string,
): Promise<AlbumResult<HostAlbumPhotoCounts>> {
  try {
    const supabase = getSupabase()
    const [visibleRes, hiddenRes] = await Promise.all([
      supabase
        .from('album_photos')
        .select('id', { count: 'exact', head: true })
        .eq('event_id', eventId)
        .eq('is_hidden', false),
      supabase
        .from('album_photos')
        .select('id', { count: 'exact', head: true })
        .eq('event_id', eventId)
        .eq('is_hidden', true),
    ])

    if (visibleRes.error) return fail(visibleRes.error)
    if (hiddenRes.error) return fail(hiddenRes.error)

    const visible = Math.max(0, visibleRes.count ?? 0)
    const hidden = Math.max(0, hiddenRes.count ?? 0)
    return {
      ok: true,
      data: {
        total: visible + hidden,
        visible,
        hidden,
      },
    }
  } catch (err) {
    return fail(err)
  }
}

export async function listHostAlbumPhotos(params: {
  eventId: string
  includeHidden?: boolean
  visibility?: 'all' | 'visible' | 'hidden'
  cursor?: string | null
  limit?: number
}): Promise<AlbumResult<{ items: AlbumPhoto[]; nextCursor: string | null; hasMore: boolean }>> {
  const limit = Math.max(1, Math.min(100, Math.round(params.limit ?? 48)))

  try {
    let query = getSupabase()
      .from('album_photos')
      .select('*, album_participants(display_name)')
      .eq('event_id', params.eventId)
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .limit(limit + 1)

    const effectiveVisibility =
      params.visibility ?? (params.includeHidden === false ? 'visible' : 'all')
    if (effectiveVisibility === 'visible') {
      query = query.eq('is_hidden', false)
    } else if (effectiveVisibility === 'hidden') {
      query = query.eq('is_hidden', true)
    }
    if (params.cursor) {
      query = query.lt('created_at', params.cursor)
    }

    const { data, error } = await query
    if (error) return fail(error)

    const rows = (data ?? []) as Raw[]
    const hasMore = rows.length > limit
    const sliced = hasMore ? rows.slice(0, limit) : rows
    const items = sliced.map(mapPhotoRow)
    const nextCursor = hasMore && items.length > 0 ? items[items.length - 1].createdAt : null

    return { ok: true, data: { items, nextCursor, hasMore } }
  } catch (err) {
    return fail(err)
  }
}

export async function setAlbumPhotoHidden(
  photoId: string,
  isHidden: boolean,
): Promise<AlbumResult<{ id: string; isHidden: boolean }>> {
  try {
    const { data, error } = await getSupabase()
      .from('album_photos')
      .update({ is_hidden: isHidden })
      .eq('id', photoId)
      .select('id, event_id, is_hidden')
      .maybeSingle()

    if (error) return fail(error)
    if (!data) return fail('foto_tidak_ditemukan')

    const row = data as Raw
    const eventId = str(row.event_id)
    const id = str(row.id, photoId)
    const hidden = Boolean(row.is_hidden)
    if (eventId) {
      void broadcastAlbumPhotoChange(eventId, {
        action: hidden ? 'hidden' : 'shown',
        photoId: id,
      })
    }
    return {
      ok: true,
      data: {
        id,
        isHidden: hidden,
      },
    }
  } catch (err) {
    return fail(err)
  }
}

export async function deleteHostAlbumPhoto(
  photoId: string,
  storage: AlbumStorageAdapter = albumStorage,
): Promise<AlbumResult<{ id: string }>> {
  try {
    const { data, error } = await getSupabase()
      .from('album_photos')
      .delete()
      .eq('id', photoId)
      .select('id, event_id, storage_path, thumb_path')
      .maybeSingle()

    if (error) return fail(error)
    if (!data) return fail('foto_tidak_ditemukan')

    const row = data as Raw
    const id = str(row.id, photoId)
    const eventId = str(row.event_id)
    const paths = [str(row.storage_path), str(row.thumb_path)].filter(Boolean)
    if (paths.length > 0) {
      await storage.deletePaths(paths).catch(() => undefined)
    }
    if (eventId) {
      void broadcastAlbumPhotoChange(eventId, {
        action: 'deleted',
        photoId: id,
      })
    }

    return { ok: true, data: { id } }
  } catch (err) {
    return fail(err)
  }
}

export async function revealAlbumNow(eventId: string): Promise<AlbumResult<AlbumConfig>> {
  try {
    const { data, error } = await getSupabase()
      .from('album_configs')
      .update({
        reveal_mode: 'live',
        reveal_at: new Date().toISOString(),
      })
      .eq('event_id', eventId)
      .select('*')
      .maybeSingle()

    if (error) return fail(error)
    if (!data) return fail('album_tidak_ditemukan')

    return { ok: true, data: mapConfigRow(data as Raw) }
  } catch (err) {
    return fail(err)
  }
}

export async function moderateAlbumPhoto(
  photoId: string,
  status: ModerationStatus,
): Promise<AlbumResult<{ id: string; moderationStatus: ModerationStatus; moderatedAt: string | null }>> {
  try {
    const { data, error } = await getSupabase().rpc('moderate_album_photo', {
      p_photo_id: photoId,
      p_status: status,
    })

    if (error) return fail(error)
    if (!data || typeof data !== 'object') return fail('foto_tidak_ditemukan')

    const root = data as Raw
    if (!root.ok) return fail(str(root.error, 'UNKNOWN'))

    const id = str(root.id, photoId)
    const eventId = str(root.event_id)
    const moderationStatus = mapModerationStatus(root.moderation_status)
    if (eventId) {
      void broadcastAlbumPhotoChange(eventId, {
        action: moderationStatus,
        photoId: id,
      })
    }

    return {
      ok: true,
      data: {
        id,
        moderationStatus,
        moderatedAt:
          typeof root.moderated_at === 'string' && root.moderated_at.trim()
            ? root.moderated_at
            : null,
      },
    }
  } catch (err) {
    return fail(err)
  }
}

export async function bulkApproveAlbumPhotos(
  eventId: string,
): Promise<AlbumResult<{ approvedCount: number }>> {
  try {
    const { data, error } = await getSupabase().rpc('bulk_approve_album_photos', {
      p_event_id: eventId,
    })

    if (error) return fail(error)
    if (!data || typeof data !== 'object') return fail('UNKNOWN')

    const root = data as Raw
    if (!root.ok) return fail(str(root.error, 'UNKNOWN'))

    const approvedCount = Math.max(0, Math.floor(num(root.approved_count, 0)))
    if (approvedCount > 0) {
      void broadcastAlbumPhotoChange(eventId, { action: 'bulk_approved' })
    }

    return {
      ok: true,
      data: {
        approvedCount,
      },
    }
  } catch (err) {
    return fail(err)
  }
}

export interface AlbumPhotoBroadcastPayload {
  action: ModerationStatus | 'bulk_approved' | 'hidden' | 'shown' | 'deleted'
  photoId?: string
}

/**
 * Siaran sub-detik melalui Supabase Realtime Broadcast agar Layar Proyektor
 * (termasuk layar kiosk publik tanpa login admin) segera menjatuhkan Polaroid baru
 * begitu Admin menyetujui foto di Panel Moderasi.
 */
export async function broadcastAlbumPhotoChange(
  eventId: string,
  payload: AlbumPhotoBroadcastPayload,
): Promise<void> {
  if (!eventId) return
  try {
    const supabase = getSupabase()
    const channel = supabase.channel(`album-photos-live:${eventId}`)
    await new Promise<void>((resolve) => {
      const timeout = globalThis.setTimeout(resolve, 1200)
      channel.subscribe((status) => {
        if (status === 'SUBSCRIBED' || status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          globalThis.clearTimeout(timeout)
          resolve()
        }
      })
    })
    await channel.send({
      type: 'broadcast',
      event: 'album_photo_changed',
      payload,
    })
    void supabase.removeChannel(channel)
  } catch {
    // Abaikan kegagalan broadcast sementara; postgres_changes & poll tetap menjadi cadangan.
  }
}

export async function listModerationAlbumPhotos(
  eventId: string,
  limit = 200,
): Promise<AlbumResult<AlbumPhoto[]>> {
  try {
    const { data, error } = await getSupabase()
      .from('album_photos')
      .select('*, album_participants(display_name)')
      .eq('event_id', eventId)
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .limit(Math.max(1, Math.min(300, limit)))

    if (error) return fail(error)
    return { ok: true, data: ((data ?? []) as Raw[]).map(mapPhotoRow) }
  } catch (err) {
    return fail(err)
  }
}

export async function countPendingAlbumPhotos(eventId: string): Promise<number> {
  try {
    const { count, error } = await getSupabase()
      .from('album_photos')
      .select('id', { count: 'exact', head: true })
      .eq('event_id', eventId)
      .eq('moderation_status', 'pending')
    if (error) return 0
    return Math.max(0, count ?? 0)
  } catch {
    return 0
  }
}
